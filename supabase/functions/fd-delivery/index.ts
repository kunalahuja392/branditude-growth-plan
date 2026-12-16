// Supabase Edge Function: delivery partners for online food orders (replaces fd-porter: Porter stopped its API for food).
// Asks every connected partner for a price and pickup time, then books "the fastest at a reasonable rate":
// among the quotes that cost at most 25% + ₹15 more than the cheapest, the one with the shortest pickup time
// (cheapest wins a tie, or when partners don't give a time). A restaurant can also fix one partner (fd_settings.partner_pick).
// Prepaid orders only: partner riders don't collect cash for the restaurant.
//
// Partners (each uses the restaurant's own keys from fd_keys if saved, else Branditude's account from secrets):
//   borzo      BORZO_TOKEN, BORZO_CALLBACK_SECRET, BORZO_ENV=test|prod            (API 1.8, fully documented)
//   shadowfax  SHADOWFAX_TOKEN, SHADOWFAX_CLIENT_CODE, SHADOWFAX_ENV=staging|prod  (hyperlocal marketplace API)
//   shiprocket SHIPROCKET_QUICK_* — Shiprocket shares its Quick API only after access is approved; not connected yet
//   porter     Branditude's Porter account, booked by the Porter robot (bots/porter-bot) through fd_porter_jobs, with Porter's OK
//
// Robot (header x-bot-key = internal_secrets.porter_bot_key): { bot:"claim", state, phone?, wallet?, note? } → next job or null
//                                                            { bot:"done", job_id, result?, error? }
// Staff (super admin page): { action:"porter_bot" } status · { action:"porter_signin", login (email) } · { action:"porter_otp", otp } · { action:"porter_signout" }
//
// Restaurant (Authorization: Bearer <token>, needs food_online / menu access):
//   { action:"quotes", order_id } → { quotes:[{ partner, name, ok, fare, eta_min, error }], best }
//   { action:"book", order_id, partner? }   (no partner = best)       → { partner, partner_order, fare, tracking_url }
//   { action:"track", order_id } · { action:"cancel", order_id }
// Webhooks: ?p=borzo (X-DV-Signature) · ?p=shadowfax&k=<internal_secrets.delivery_webhook> · cron (x-cron-secret) refreshes live deliveries.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const env = (n: string) => { const all = Deno.env.toObject(); const k = Object.keys(all).find((x) => x.trim() === n); return k ? all[k].trim() : undefined; };
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const secret = async (key: string) => (await admin.from("internal_secrets").select("value").eq("key", key).maybeSingle()).data?.value as string | undefined;
const phone10 = (p: string) => String(p || "").replace(/\D/g, "").slice(-10);
const NAMES: Record<string, string> = { porter: "Porter", borzo: "Borzo", shadowfax: "Shadowfax", shiprocket: "Shiprocket Quick" };
async function hmacHex(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function http(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
  let j: any = null; try { j = await r.json(); } catch { /* empty */ }
  return { ok: r.ok, status: r.status, j };
}

type Ctx = { o: any; s: any; b: any };
type Quote = { partner: string; name: string; ok: boolean; fare?: number; eta_min?: number | null; error?: string };
type Booked = { partner_order: string; fare?: number | null; tracking_url?: string; status?: string };
type Track = { status?: string; mapped?: "out_for_delivery" | "delivered" | "cancelled" | ""; rider_name?: string; rider_phone?: string; tracking_url?: string; fare?: number };
interface Partner {
  creds(business: string): Promise<Record<string, string> | null>;
  quote(c: Ctx, k: Record<string, string>): Promise<Quote>;
  book(c: Ctx, k: Record<string, string>): Promise<Booked>;
  track(c: Ctx, k: Record<string, string>): Promise<Track>;
  cancel(c: Ctx, k: Record<string, string>): Promise<void>;
}
async function ownKey(business: string, provider: string) {
  const { data } = await admin.from("fd_keys").select("*").eq("business_id", business).eq("provider", provider).maybeSingle();
  return data?.key_secret ? data : null;
}

// ---------------- Borzo (API 1.8) ----------------
const borzoBase = (k: Record<string, string>) => (k.env === "prod" ? "https://robot-in.borzodelivery.com/api/business/1.8" : "https://robotapitest-in.borzodelivery.com/api/business/1.8");
function borzoBody(c: Ctx) {
  const a = c.o.address || {};
  const pt = (address: string, lat: number, lng: number, name: string, phone: string, note: string, client?: string) =>
    ({ address, latitude: String(lat), longitude: String(lng), contact_person: { phone: "91" + phone10(phone), name }, note, ...(client ? { client_order_id: client } : {}) });
  return { matter: `Food order #${c.o.order_no} from ${c.b.name}`, vehicle_type_id: 8, total_weight_kg: 2, payment_method: "balance",
    points: [pt(c.s.pickup_address || c.b.name, c.s.lat, c.s.lng, c.b.name, c.s.pickup_phone || c.b.phone, "Restaurant pickup. Keep the food upright."),
             pt([a.line, a.landmark].filter(Boolean).join(", "), a.lat, a.lng, c.o.customer_name || "Customer", c.o.customer_phone, c.o.note || "", "FD-" + c.o.id)] };
}
const borzo: Partner = {
  async creds(business) {
    const own = await ownKey(business, "borzo");
    if (own) return { token: own.key_secret, env: own.extra === "test" ? "test" : "prod" };
    return env("BORZO_TOKEN") ? { token: env("BORZO_TOKEN")!, env: env("BORZO_ENV") === "prod" ? "prod" : "test" } : null;
  },
  async quote(c, k) {
    const r = await http(`${borzoBase(k)}/calculate-order`, { method: "POST", headers: { "X-DV-Auth-Token": k.token, "Content-Type": "application/json" }, body: JSON.stringify(borzoBody(c)) });
    if (!r.j?.is_successful) return { partner: "borzo", name: "Borzo", ok: false, error: Object.keys(r.j?.parameter_warnings || r.j?.errors || {}).join(", ") || `HTTP ${r.status}` };
    // Borzo gives no pickup time when quoting; its bikes usually reach in ~15 min in served cities
    return { partner: "borzo", name: "Borzo", ok: true, fare: Number(r.j.order.payment_amount), eta_min: null };
  },
  async book(c, k) {
    const r = await http(`${borzoBase(k)}/create-order`, { method: "POST", headers: { "X-DV-Auth-Token": k.token, "Content-Type": "application/json" }, body: JSON.stringify(borzoBody(c)) });
    if (!r.j?.is_successful) throw new Error("Borzo: " + (Object.keys(r.j?.parameter_warnings || r.j?.errors || {}).join(", ") || `HTTP ${r.status}`));
    const o = r.j.order;
    return { partner_order: String(o.order_id), fare: Number(o.payment_amount), tracking_url: o.points?.[1]?.tracking_url || "", status: o.status };
  },
  async track(c, k) {
    const r = await http(`${borzoBase(k)}/orders?order_id=${encodeURIComponent(c.o.porter_order)}`, { headers: { "X-DV-Auth-Token": k.token } });
    const o = r.j?.orders?.[0]; if (!o) return {};
    return borzoTrack(o);
  },
  async cancel(c, k) {
    const r = await http(`${borzoBase(k)}/cancel-order`, { method: "POST", headers: { "X-DV-Auth-Token": k.token, "Content-Type": "application/json" }, body: JSON.stringify({ order_id: Number(c.o.porter_order) }) });
    if (!r.j?.is_successful) throw new Error("Borzo couldn't cancel this order (the rider may already have picked it up).");
  },
};
function borzoTrack(o: any): Track {
  const st = String(o.status || ""), cr = o.courier || {};
  const picked = (o.points || [])[0]?.courier_visit_datetime;
  return { status: st, mapped: st === "completed" ? "delivered" : st === "canceled" ? "cancelled" : st === "active" && picked ? "out_for_delivery" : "",
    rider_name: [cr.name, cr.surname].filter(Boolean).join(" "), rider_phone: cr.phone || "", tracking_url: (o.points || [])[1]?.tracking_url || "", fare: o.payment_amount ? Number(o.payment_amount) : undefined };
}

// ---------------- Shadowfax (hyperlocal marketplace) ----------------
const sfxBase = (k: Record<string, string>) => (k.env === "prod" ? "https://api.shadowfax.in" : "https://hlbackend.staging.shadowfax.in");
const num = (...v: unknown[]) => { for (const x of v) { const n = Number(x); if (x != null && x !== "" && Number.isFinite(n)) return n; } return undefined; };
const shadowfax: Partner = {
  async creds(business) {
    const own = await ownKey(business, "shadowfax");
    if (own) return { token: own.key_secret, client: own.key_id, env: own.extra === "staging" ? "staging" : "prod" };
    return env("SHADOWFAX_TOKEN") ? { token: env("SHADOWFAX_TOKEN")!, client: env("SHADOWFAX_CLIENT_CODE") || "", env: env("SHADOWFAX_ENV") === "prod" ? "prod" : "staging" } : null;
  },
  async quote(c, k) {
    const a = c.o.address || {};
    const r = await http(`${sfxBase(k)}/api/v1/order-serviceability/`, { method: "PUT", headers: { Authorization: `Token ${k.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_latitude: String(c.s.lat), pickup_longitude: String(c.s.lng), drop_latitude: String(a.lat), drop_longitude: String(a.lng), paid: "true", order_value: Number(c.o.total) }) });
    const d = r.j?.data ?? r.j ?? {};
    const okS = r.ok && (d.is_serviceable ?? d.serviceable ?? true) !== false;
    if (!okS) return { partner: "shadowfax", name: "Shadowfax", ok: false, error: d.message || r.j?.message || `HTTP ${r.status}` };
    const fare = num(d.total_amount, d.delivery_cost, d.delivery_charge, d.price, d.amount, d.rate);
    const eta = num(d.pickup_eta, d.rider_pickup_eta, d.eta, d.pickup_eta_in_minutes);
    return fare != null ? { partner: "shadowfax", name: "Shadowfax", ok: true, fare, eta_min: eta ?? null } : { partner: "shadowfax", name: "Shadowfax", ok: false, error: "No price returned" };
  },
  async book(c, k) {
    const a = c.o.address || {};
    const { data: items } = await admin.from("order_items").select("item_id,name,price,qty").eq("order_id", c.o.id);
    const r = await http(`${sfxBase(k)}/api/v2/orders/`, { method: "POST", headers: { Authorization: `Token ${k.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ client_code: k.client, order_details: { order_value: Number(c.o.total), paid: "true", client_order_id: "FD-" + c.o.id },
        pickup_details: { city: c.b.city || "", contact_number: phone10(c.s.pickup_phone || c.b.phone), name: c.b.name, address: c.s.pickup_address || c.b.name, latitude: Number(c.s.lat), longitude: Number(c.s.lng) },
        drop_details: { city: c.b.city || "", contact_number: phone10(c.o.customer_phone), name: c.o.customer_name || "Customer", address: [a.line, a.landmark].filter(Boolean).join(", "), latitude: Number(a.lat), longitude: Number(a.lng) },
        order_items: (items || []).map((i: any) => ({ id: String(i.item_id || ""), name: i.name, price: Number(i.price), quantity: i.qty })) }) });
    const d = r.j?.data ?? r.j ?? {};
    const id = d.sfx_order_id ?? d.order_id ?? d.id;
    if (!r.ok || !id) throw new Error("Shadowfax: " + (d.message || r.j?.message || `HTTP ${r.status}`));
    return { partner_order: String(id), fare: num(d.total_amount, d.delivery_cost) ?? null, tracking_url: d.track_url || d.tracking_url || "", status: d.status || "ACCEPTED" };
  },
  async track(c, k) {
    const r = await http(`${sfxBase(k)}/api/v2/orders/${encodeURIComponent(c.o.porter_order)}/status/`, { headers: { Authorization: `Token ${k.token}` } });
    return sfxTrack(r.j?.data ?? r.j ?? {});
  },
  async cancel(c, k) {
    const r = await http(`${sfxBase(k)}/api/v2/orders/${encodeURIComponent(c.o.porter_order)}/cancel/`, { method: "PUT", headers: { Authorization: `Token ${k.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Cancelled by restaurant" }) });
    if (!r.ok) throw new Error("Shadowfax couldn't cancel this order (the rider may already have picked it up).");
  },
};
function sfxTrack(d: any): Track {
  const st = String(d.status ?? d.order_status ?? "").toUpperCase();
  return { status: st, mapped: st === "DELIVERED" ? "delivered" : /CANCEL/.test(st) ? "cancelled" : ["DISPATCHED", "ARRIVED_CUSTOMER_DOORSTEP"].includes(st) ? "out_for_delivery" : "",
    rider_name: d.rider_name || d.rider_details?.name || "", rider_phone: d.rider_contact || d.rider_phone || d.rider_details?.contact_number || "", tracking_url: d.track_url || d.tracking_url || "" };
}

// ---------------- Porter (robot) ----------------
async function job(action: string, order_id: string | null, payload: Record<string, unknown>, waitMs: number) {
  const { data: j, error } = await admin.from("fd_porter_jobs").insert({ action, order_id, payload }).select("id").single();
  if (error) throw new Error(error.message);
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1200));
    const { data: x } = await admin.from("fd_porter_jobs").select("status,result,error").eq("id", j.id).single();
    if (x?.status === "done") return x.result as Record<string, any>;
    if (x?.status === "failed") throw new Error(x.error || "Porter robot failed");
  }
  await admin.from("fd_porter_jobs").update({ status: "failed", error: "Timed out", done_at: new Date().toISOString() }).eq("id", j.id).in("status", ["queued", "working"]);
  throw new Error("Porter robot didn't answer in time");
}
function porterTrip(c: Ctx) {
  const a = c.o.address || {};
  return { order_no: c.o.order_no, restaurant: c.b.name, city: c.b.city || "",
    pickup: { address: c.s.pickup_address || c.b.name, lat: c.s.lat, lng: c.s.lng, name: c.b.name, phone: phone10(c.s.pickup_phone || c.b.phone) },
    drop: { address: [a.line, a.landmark].filter(Boolean).join(", "), lat: a.lat, lng: a.lng, name: c.o.customer_name || "Customer", phone: phone10(c.o.customer_phone) },
    note: `Food order #${c.o.order_no} (prepaid, don't collect cash)` };
}
const porter: Partner = {
  async creds() {
    const { data } = await admin.from("fd_porter_bot").select("state,last_seen").eq("id", 1).single();
    return data?.state === "ready" && data.last_seen && Date.now() - new Date(data.last_seen).getTime() < 120000 ? { bot: "1" } : null;
  },
  async quote(c) {
    const r = await job("quote", c.o.id, porterTrip(c), 30000);
    return r.fare != null ? { partner: "porter", name: "Porter", ok: true, fare: Number(r.fare), eta_min: r.eta_min != null ? Number(r.eta_min) : null } : { partner: "porter", name: "Porter", ok: false, error: r.message || "No fare shown" };
  },
  async book(c) {
    const r = await job("book", c.o.id, porterTrip(c), 75000);
    if (!r.trip_id) throw new Error("Porter: " + (r.message || "booking not confirmed"));
    return { partner_order: String(r.trip_id), fare: r.fare != null ? Number(r.fare) : null, tracking_url: r.tracking_url || "", status: r.status || "booked" };
  },
  async track(c) {
    const r = await job("track", c.o.id, { trip_id: c.o.porter_order }, 30000);
    const st = String(r.status || "").toLowerCase();
    return { status: r.status, rider_name: r.rider_name, rider_phone: r.rider_phone, tracking_url: r.tracking_url, fare: r.fare != null ? Number(r.fare) : undefined,
      mapped: /deliver|complet|end/.test(st) ? "delivered" : /cancel/.test(st) ? "cancelled" : /picked|transit|ongoing|started/.test(st) ? "out_for_delivery" : "" };
  },
  async cancel(c) {
    const r = await job("cancel", c.o.id, { trip_id: c.o.porter_order }, 45000);
    if (!r.cancelled) throw new Error("Porter couldn't cancel this trip" + (r.message ? ": " + r.message : "") + ".");
  },
};

// ---------------- Shiprocket Quick ----------------
const shiprocket: Partner = {
  async creds() { return null; },   // connected once Shiprocket approves API access and shares the Quick API
  async quote() { return { partner: "shiprocket", name: NAMES.shiprocket, ok: false, error: "Not connected yet" }; },
  async book() { throw new Error("Shiprocket Quick isn't connected yet."); },
  async track() { return {}; },
  async cancel() { throw new Error("Shiprocket Quick isn't connected yet."); },
};
const PARTNERS: Record<string, Partner> = { porter, borzo, shadowfax, shiprocket };

// fastest at a reasonable rate
function pickBest(qs: Quote[]): Quote | null {
  const ok = qs.filter((q) => q.ok && q.fare != null); if (!ok.length) return null;
  const cheapest = Math.min(...ok.map((q) => q.fare!));
  const fair = ok.filter((q) => q.fare! <= cheapest * 1.25 + 15);
  return fair.sort((a, b) => (a.eta_min ?? 999) - (b.eta_min ?? 999) || a.fare! - b.fare!)[0];
}
async function applyTrack(o: any, t: Track) {
  const p: Record<string, unknown> = {};
  if (t.status) p.porter_status = t.status;
  if (t.rider_name) p.rider_name = t.rider_name;
  if (t.rider_phone) p.rider_phone = t.rider_phone;
  if (t.tracking_url) p.tracking_url = t.tracking_url;
  if (t.fare != null) p.porter_fare = t.fare;
  if (t.mapped === "out_for_delivery" || t.mapped === "delivered") p.status = t.mapped;
  if (t.mapped === "cancelled") Object.assign(p, { porter_order: "", porter_status: "cancelled by partner", delivery_partner: "", tracking_url: "" });
  if (Object.keys(p).length) await admin.rpc("fd_update_delivery", { p_order: o.id, p });
  return p;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const url = new URL(req.url), raw = await req.text();
  let body: Record<string, any> = {}; try { body = JSON.parse(raw || "{}"); } catch { /* webhook may not be JSON */ }

  // ---- partner webhooks ----
  const p = url.searchParams.get("p");
  if (p === "borzo") {
    const sec = env("BORZO_CALLBACK_SECRET");
    if (!sec || (req.headers.get("x-dv-signature") || "") !== await hmacHex(sec, raw)) return json({ error: "Bad signature" }, 401);
    const bo = body.order; if (!bo?.order_id) return json({ ok: true });
    const { data: o } = await admin.from("orders").select("*").eq("delivery_partner", "borzo").eq("porter_order", String(bo.order_id)).maybeSingle();
    if (o) await applyTrack(o, borzoTrack(bo));
    return json({ ok: true });
  }
  if (p === "shadowfax") {
    if (url.searchParams.get("k") !== await secret("delivery_webhook")) return json({ error: "Bad key" }, 401);
    const d = body.data ?? body; const id = d.sfx_order_id ?? d.order_id; if (!id) return json({ ok: true });
    const { data: o } = await admin.from("orders").select("*").eq("delivery_partner", "shadowfax").eq("porter_order", String(id)).maybeSingle();
    if (o) await applyTrack(o, sfxTrack(d));
    return json({ ok: true });
  }

  // ---- Porter robot ----
  if (body.bot) {
    const key = await secret("porter_bot_key");
    if (!key || req.headers.get("x-bot-key") !== key) return json({ error: "Bad key" }, 401);
    if (body.bot === "claim") {
      const st = ["offline", "signed_out", "awaiting_otp", "ready", "broken"].includes(body.state) ? body.state : "broken";
      await admin.from("fd_porter_bot").update({ state: st, last_seen: new Date().toISOString(), updated_at: new Date().toISOString(),
        ...(body.wallet != null ? { wallet: Number(body.wallet) } : {}), ...(typeof body.note === "string" ? { note: body.note.slice(0, 300) } : {}) }).eq("id", 1);
      const { data: q } = await admin.from("fd_porter_jobs").select("id").eq("status", "queued").gt("created_at", new Date(Date.now() - 90000).toISOString()).order("created_at").limit(1);
      if (!q?.length) return json({ job: null });
      const { data: j } = await admin.from("fd_porter_jobs").update({ status: "working", claimed_at: new Date().toISOString() }).eq("id", q[0].id).eq("status", "queued").select("id,action,payload,order_id").maybeSingle();
      if (j?.action === "signin_otp") await admin.from("fd_porter_jobs").update({ payload: {} }).eq("id", j.id);   // the code leaves the database as soon as it is handed over
      return json({ job: j ?? null });
    }
    if (body.bot === "done") {
      await admin.from("fd_porter_jobs").update({ status: body.error ? "failed" : "done", result: body.result ?? {}, error: String(body.error || "").slice(0, 300), done_at: new Date().toISOString() }).eq("id", body.job_id).eq("status", "working");
      return json({ ok: true });
    }
    return json({ error: "Invalid request" }, 400);
  }

  // ---- cron: refresh live partner deliveries ----
  if (body.action === "cron") {
    if (req.headers.get("x-cron-secret") !== await secret("cron_secret")) return json({ error: "Bad key" }, 401);
    const { data: live } = await admin.from("orders").select("*").eq("source", "online").neq("porter_order", "").neq("delivery_partner", "").in("status", ["preparing", "ready", "out_for_delivery"]).limit(100);
    let n = 0;
    for (const o of live || []) {
      try { const P = PARTNERS[o.delivery_partner]; const k = P && await P.creds(o.business_id); if (!k) continue;
        const [{ data: s }, { data: b }] = await Promise.all([admin.from("fd_settings").select("*").eq("business_id", o.business_id).single(), admin.from("businesses").select("name,phone,city").eq("id", o.business_id).single()]);
        await applyTrack(o, await P.track({ o, s, b }, k)); n++; } catch { /* next */ }
    }
    return json({ ok: true, refreshed: n });
  }

  // ---- restaurant actions ----
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  if (String(body.action || "").startsWith("porter_")) {
    const { data: staff } = await admin.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
    if (staff?.role !== "super_admin") return json({ error: "Only Branditude admins can manage the Porter robot." }, 403);
    try {
      if (body.action === "porter_bot") { const { data } = await admin.from("fd_porter_bot").select("*").eq("id", 1).single(); return json(data); }
      if (body.action === "porter_signin") {
        const login = String(body.login || "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(login)) return json({ error: "Enter the email address of the Porter Enterprise account." }, 400);
        await admin.from("fd_porter_bot").update({ phone: login }).eq("id", 1);
        return json(await job("signin_start", null, { login }, 45000));
      }
      if (body.action === "porter_otp") {
        const otp = String(body.otp || "").replace(/\D/g, ""); if (otp.length < 4 || otp.length > 8) return json({ error: "Enter the code Porter sent." }, 400);
        return json(await job("signin_otp", null, { otp }, 45000));
      }
      if (body.action === "porter_signout") return json(await job("signout", null, {}, 30000));
    } catch (e) { return json({ error: (e as Error).message }, 502); }
    return json({ error: "Invalid request" }, 400);
  }
  const { data: o } = await admin.from("orders").select("*").eq("id", body.order_id ?? "").eq("source", "online").maybeSingle();
  if (!o) return json({ error: "Order not found" }, 404);
  const { data: okMenu } = await admin.rpc("member_has_perm", { b: o.business_id, u: u.user.id, area: "menu" });
  if (!okMenu) return json({ error: "Not allowed" }, 403);
  const [{ data: s }, { data: b }] = await Promise.all([admin.from("fd_settings").select("*").eq("business_id", o.business_id).single(), admin.from("businesses").select("name,phone,city").eq("id", o.business_id).single()]);
  const c: Ctx = { o, s, b }, a = o.address || {};
  try {
    if (body.action === "track" || body.action === "cancel") {
      const P = PARTNERS[o.delivery_partner]; if (!o.porter_order || !P) return json({ error: "No delivery partner booked on this order." }, 400);
      const k = await P.creds(o.business_id); if (!k) return json({ error: `${NAMES[o.delivery_partner]} isn't connected any more.` }, 503);
      if (body.action === "track") return json(await applyTrack(o, await P.track(c, k)));
      await P.cancel(c, k);
      await admin.rpc("fd_update_delivery", { p_order: o.id, p: { porter_order: "", porter_status: "cancelled", delivery_partner: "", tracking_url: "", rider_name: "", rider_phone: "" } });
      return json({ ok: true });
    }
    if (body.action !== "quotes" && body.action !== "book") return json({ error: "Invalid request" }, 400);
    if (o.kind !== "delivery") return json({ error: "This is a pickup order." }, 400);
    if (o.pay_mode === "cod") return json({ error: "Delivery partners take prepaid orders only. Send cash orders with your own rider." }, 400);
    if (s?.lat == null || a.lat == null) return json({ error: "Pin the restaurant's location (Online store → Delivery) to book a delivery partner." }, 400);
    if (body.action === "book" && o.porter_order) return json({ partner: o.delivery_partner, partner_order: o.porter_order, tracking_url: o.tracking_url, already: true });
    if (body.action === "book" && !["preparing", "ready"].includes(o.status)) return json({ error: "Accept the order first." }, 400);

    const names = body.partner ? [body.partner] : s.partner_pick !== "auto" ? [s.partner_pick] : Object.keys(PARTNERS);
    const quotes: Quote[] = await Promise.all(names.map(async (n) => {
      const P = PARTNERS[n]; if (!P) return { partner: n, name: n, ok: false, error: "Unknown partner" };
      const k = await P.creds(o.business_id); if (!k) return { partner: n, name: NAMES[n], ok: false, error: "Not connected yet" };
      try { return await P.quote(c, k); } catch (e) { return { partner: n, name: NAMES[n], ok: false, error: (e as Error).message.slice(0, 120) }; }
    }));
    const best = pickBest(quotes);
    if (body.action === "quotes") return json({ quotes, best: best?.partner ?? null });
    if (!best) return json({ error: "No delivery partner can take this order right now: " + quotes.map((q) => `${q.name}: ${q.error}`).join("; ") + ". Send it with your own rider." }, 400);
    const P = PARTNERS[best.partner], k = (await P.creds(o.business_id))!;
    const bk = await P.book(c, k);
    await admin.rpc("fd_update_delivery", { p_order: o.id, p: { delivery_partner: best.partner, porter_order: bk.partner_order, porter_status: bk.status || "booked", tracking_url: bk.tracking_url || "", porter_fare: bk.fare ?? best.fare ?? null } });
    return json({ partner: best.partner, name: best.name, partner_order: bk.partner_order, fare: bk.fare ?? best.fare, tracking_url: bk.tracking_url || "", quotes });
  } catch (e) { return json({ error: (e as Error).message }, 502); }
});
