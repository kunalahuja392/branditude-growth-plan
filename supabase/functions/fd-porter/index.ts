// Supabase Edge Function: Porter delivery for online food orders.
// Porter's API books 2-wheeler deliveries for PREPAID orders only (Porter riders don't collect cash).
// Key: the restaurant's own Porter key (fd_keys provider "porter") if saved, otherwise Branditude's PORTER_API_KEY.
// PORTER_ENV = "uat" uses Porter's test server. verify_jwt is off (Porter's webhook and the cron call it).
//
// Restaurant (Authorization: Bearer <token>, needs food_online / menu access):
//   { action:"quote",  order_id }  → { fare, eta_min }
//   { action:"book",   order_id }  → { porter_order, fare, tracking_url }
//   { action:"track",  order_id }  → latest status, rider, tracking link
//   { action:"cancel", order_id }
// Porter webhook: POST ?k=<internal_secrets.porter_webhook>  { order_id, status, ... }
// Cron (x-cron-secret): refreshes every live Porter delivery.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const env = (name: string) => { const all = Deno.env.toObject(); const k = Object.keys(all).find((x) => x.trim() === name); return k ? all[k].trim() : undefined; };
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const BASE = () => (env("PORTER_ENV") === "uat" ? "https://pfe-apigw-uat.porter.in" : "https://pfe-apigw.porter.in");
const secret = async (key: string) => (await admin.from("internal_secrets").select("value").eq("key", key).maybeSingle()).data?.value as string | undefined;

async function porterKey(business: string) {
  const { data } = await admin.from("fd_keys").select("key_secret").eq("business_id", business).eq("provider", "porter").maybeSingle();
  return data?.key_secret || env("PORTER_API_KEY") || null;
}
async function porter(key: string, method: string, path: string, body?: unknown) {
  // Porter documents get_quote as a GET with a JSON body, which fetch() can't send; their gateway also takes it as POST.
  if (method === "GET" && body) method = "POST";
  const r = await fetch(BASE() + path, { method, headers: { "x-api-key": key, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let j: any = null; try { j = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw new Error(j?.message || j?.error?.message || j?.error || `Porter said ${r.status}`);
  return j;
}
const phone10 = (p: string) => String(p || "").replace(/\D/g, "").slice(-10);
// Porter statuses → our order status
function mapStatus(s: string) {
  const v = String(s || "").toLowerCase();
  if (/(end|complete|deliver)/.test(v)) return "delivered";
  if (/(live|start|picked|in_transit|on_the_way)/.test(v)) return "out_for_delivery";
  if (/cancel/.test(v)) return "porter_cancelled";
  return "";
}
async function applyTrack(o: any, t: any) {
  const st = mapStatus(t?.status);
  const p: Record<string, unknown> = { porter_status: String(t?.status ?? "") };
  const pi = t?.partner_info; if (pi?.name) { p.rider_name = pi.name; p.rider_phone = pi?.mobile?.mobile_number ?? pi?.mobile?.number ?? ""; }
  if (t?.tracking_url) p.tracking_url = t.tracking_url;
  const fare = t?.fare_details?.actual_fare_details?.minor_amount ?? t?.fare_details?.estimated_fare_details?.minor_amount;
  if (fare) p.porter_fare = Number(fare) / 100;
  if (st === "delivered" || st === "out_for_delivery") p.status = st;
  await admin.rpc("fd_update_delivery", { p_order: o.id, p });
  return { ...p, mapped: st };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const url = new URL(req.url);
  let body: Record<string, any> = {};
  try { body = await req.json(); } catch { /* webhook may be empty */ }

  // Porter webhook
  if (url.searchParams.get("k")) {
    const want = await secret("porter_webhook");
    if (!want || url.searchParams.get("k") !== want) return json({ error: "Bad key" }, 401);
    const pid = body.order_id ?? body.data?.order_id; if (!pid) return json({ ok: true });
    const { data: o } = await admin.from("orders").select("*").eq("porter_order", pid).maybeSingle();
    if (!o) return json({ ok: true, skipped: true });
    await applyTrack(o, { ...body, ...(body.data || {}), status: body.status ?? body.event ?? body.data?.status });
    return json({ ok: true });
  }

  // Cron: refresh live deliveries
  if (body.action === "cron") {
    const want = await secret("cron_secret");
    if (!want || req.headers.get("x-cron-secret") !== want) return json({ error: "Bad key" }, 401);
    const { data: live } = await admin.from("orders").select("*").eq("source", "online").neq("porter_order", "").in("status", ["preparing", "ready", "out_for_delivery"]).limit(100);
    let n = 0;
    for (const o of live || []) { try { const k = await porterKey(o.business_id); if (k) { await applyTrack(o, await porter(k, "GET", `/v1/orders/${o.porter_order}`)); n++; } } catch { /* next one */ } }
    return json({ ok: true, refreshed: n });
  }

  // Restaurant actions
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  const { data: o } = await admin.from("orders").select("*").eq("id", body.order_id ?? "").eq("source", "online").maybeSingle();
  if (!o) return json({ error: "Order not found" }, 404);
  const { data: okMenu } = await admin.rpc("member_has_perm", { b: o.business_id, u: u.user.id, area: "menu" });
  if (!okMenu) return json({ error: "Not allowed" }, 403);
  const key = await porterKey(o.business_id);
  if (!key) return json({ error: "Porter isn't connected. Add your Porter API key in Online store → Delivery, or ask Branditude to switch on Porter." }, 503);
  const { data: s } = await admin.from("fd_settings").select("*").eq("business_id", o.business_id).single();
  const { data: b } = await admin.from("businesses").select("name,phone,city").eq("id", o.business_id).single();
  const a = o.address || {};
  if (s?.lat == null || a.lat == null) return json({ error: "Pin the restaurant's location (Online store → Delivery) and the customer's location to use Porter." }, 400);

  try {
    if (body.action === "quote") {
      const q = await porter(key, "GET", "/v1/get_quote", {
        pickup_details: { lat: s.lat, lng: s.lng }, drop_details: { lat: a.lat, lng: a.lng },
        customer: { name: o.customer_name || "Customer", mobile: { country_code: "+91", number: phone10(o.customer_phone) } } });
      const v = (q.vehicles || []).find((x: any) => /2\s*wheeler/i.test(x.type)) || (q.vehicles || [])[0];
      if (!v) return json({ error: "Porter can't deliver to this address right now." }, 400);
      return json({ fare: Number(v.fare?.minor_amount ?? 0) / 100, eta_min: v.eta?.value ?? null, vehicle: v.type });
    }
    if (body.action === "book") {
      if (o.porter_order) return json({ porter_order: o.porter_order, tracking_url: o.tracking_url, already: true });
      if (o.pay_mode === "cod") return json({ error: "Porter only takes prepaid orders. Use your own rider for cash orders." }, 400);
      if (!["preparing", "ready"].includes(o.status)) return json({ error: "Accept the order first." }, 400);
      const addr = (x: Record<string, any>) => x;
      const r = await porter(key, "POST", "/v1/orders/create", {
        request_id: "FD-" + o.id, delivery_instructions: { instructions_list: [{ type: "text", description: `Food order #${o.order_no} from ${b?.name}. Handle with care, keep upright.` }] },
        pickup_details: { address: addr({ apartment_address: "", street_address1: s.pickup_address || b?.name, street_address2: "", landmark: "", city: b?.city || "", state: "", pincode: s.pincode || "", country: "India",
          lat: s.lat, lng: s.lng, contact_details: { name: b?.name, phone_number: "+91" + phone10(s.pickup_phone || b?.phone) } }) },
        drop_details: { address: addr({ apartment_address: "", street_address1: a.line || "", street_address2: "", landmark: a.landmark || "", city: b?.city || "", state: "", pincode: a.pincode || "", country: "India",
          lat: a.lat, lng: a.lng, contact_details: { name: o.customer_name || "Customer", phone_number: "+91" + phone10(o.customer_phone) } }) } });
      const fare = r?.estimated_fare_details?.minor_amount;
      await admin.rpc("fd_update_delivery", { p_order: o.id, p: { porter_order: r.order_id, porter_status: "open", tracking_url: r.tracking_url ?? "", ...(fare ? { porter_fare: Number(fare) / 100 } : {}) } });
      return json({ porter_order: r.order_id, fare: fare ? Number(fare) / 100 : null, pickup_eta: r.estimated_pickup_time ?? null, tracking_url: r.tracking_url ?? "" });
    }
    if (body.action === "track") {
      if (!o.porter_order) return json({ error: "No Porter booking on this order." }, 400);
      return json(await applyTrack(o, await porter(key, "GET", `/v1/orders/${o.porter_order}`)));
    }
    if (body.action === "cancel") {
      if (!o.porter_order) return json({ error: "No Porter booking on this order." }, 400);
      await porter(key, "POST", `/v1/orders/${o.porter_order}/cancel`);
      await admin.rpc("fd_update_delivery", { p_order: o.id, p: { porter_order: "", porter_status: "cancelled", tracking_url: "", rider_name: "", rider_phone: "" } });
      return json({ ok: true });
    }
  } catch (e) { return json({ error: (e as Error).message }, 502); }
  return json({ error: "Invalid request" }, 400);
});
