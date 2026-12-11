// Supabase Edge Function: online payment for food-delivery orders (customer pays the restaurant).
// verify_jwt is off because the gateways' webhooks call it; customer calls are checked here.
//
// Which account takes the money (orders.gateway, fixed when the order is placed):
//   branditude_razorpay / branditude_cashfree → Branditude's account; we keep 4% (orders.platform_fee) and pay the rest out (fd_payouts)
//   own_razorpay / own_cashfree               → the restaurant's own keys from fd_keys; nothing for us
//
// Customer (Authorization: Bearer <token>, or the order token):
//   { action:"start",  order_id, token, return_url } → razorpay: { provider:"razorpay", key_id, order_id, amount, name, prefill }
//                                                      cashfree: { provider:"cashfree", mode, payment_session_id }
//   { action:"verify", order_id, token, razorpay_order_id?, razorpay_payment_id?, razorpay_signature? } → { ok, status }
// Owner/staff: { action:"refund", order_id } refunds a paid order that was rejected or cancelled (pay_status refund_due)
// Webhooks: Razorpay (X-Razorpay-Signature, payment.captured / order.paid, notes.fd_order)
//           Cashfree (x-webhook-signature + x-webhook-timestamp, PAYMENT_SUCCESS_WEBHOOK, order_tags.fd_order)
// Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET (shared with the plans function)
//          CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENV ("production" | "sandbox", default production)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const env = (name: string) => { const all = Deno.env.toObject(); const k = Object.keys(all).find((x) => x.trim() === name); return k ? all[k].trim() : undefined; };
async function hmac(secret: string, msg: string, enc: "hex" | "b64" = "hex") {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
  return enc === "hex" ? [...sig].map((b) => b.toString(16).padStart(2, "0")).join("") : btoa(String.fromCharCode(...sig));
}
function same(a: string, b: string) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

type Keys = { provider: "razorpay" | "cashfree"; id: string; secret: string; env: string };
async function keysFor(o: Record<string, any>): Promise<Keys | null> {
  const [owner, provider] = String(o.gateway).split("_") as [string, "razorpay" | "cashfree"];
  if (owner === "branditude") {
    if (provider === "cashfree") { const id = env("CASHFREE_APP_ID"), s = env("CASHFREE_SECRET_KEY"); return id && s ? { provider, id, secret: s, env: env("CASHFREE_ENV") || "production" } : null; }
    const id = env("RAZORPAY_KEY_ID"), s = env("RAZORPAY_KEY_SECRET"); return id && s ? { provider: "razorpay", id, secret: s, env: "" } : null;
  }
  const { data } = await admin.from("fd_keys").select("*").eq("business_id", o.business_id).eq("provider", provider).maybeSingle();
  if (!data?.key_secret) return null;
  return { provider, id: data.key_id, secret: data.key_secret, env: data.extra === "sandbox" ? "sandbox" : "production" };
}
const cfBase = (k: Keys) => (k.env === "sandbox" ? "https://sandbox.cashfree.com/pg" : "https://api.cashfree.com/pg");
const cfHeaders = (k: Keys) => ({ "x-client-id": k.id, "x-client-secret": k.secret, "x-api-version": "2023-08-01", "Content-Type": "application/json" });
const rzpAuth = (k: Keys) => "Basic " + btoa(`${k.id}:${k.secret}`);

async function markPaid(orderId: string, gwOrder: string, gwPay: string, paise: number) {
  const { data, error } = await admin.rpc("fd_mark_paid", { p_order: orderId, p_gw_order: gwOrder, p_gw_payment: gwPay, p_paise: paise });
  if (error) throw new Error(error.message);
  return data;
}

// Ask the gateway whether this order is paid (used by verify and as a fallback when the webhook is late)
async function checkPaid(o: Record<string, any>, k: Keys): Promise<{ paid: boolean; pay?: string; paise?: number }> {
  if (!o.gw_order) return { paid: false };
  if (k.provider === "razorpay") {
    const r = await fetch(`https://api.razorpay.com/v1/orders/${o.gw_order}/payments`, { headers: { Authorization: rzpAuth(k) } });
    const j = await r.json(); const p = (j.items || []).find((x: any) => x.status === "captured");
    return p ? { paid: true, pay: p.id, paise: p.amount } : { paid: false };
  }
  const r = await fetch(`${cfBase(k)}/orders/${o.gw_order}`, { headers: cfHeaders(k) });
  const j = await r.json();
  return j.order_status === "PAID" ? { paid: true, pay: j.cf_order_id ? String(j.cf_order_id) : o.gw_order, paise: Math.round(Number(j.order_amount) * 100) } : { paid: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const raw = await req.text();

  // ---- Razorpay webhook (Branditude's account) ----
  const rzSig = req.headers.get("x-razorpay-signature");
  if (rzSig && !req.headers.get("authorization")?.startsWith("Bearer ey")) {
    const sec = env("RAZORPAY_WEBHOOK_SECRET");
    if (!sec || !same(await hmac(sec, raw), rzSig)) return json({ error: "Bad signature" }, 401);
    const ev = JSON.parse(raw);
    if (!["payment.captured", "order.paid"].includes(ev.event)) return json({ ok: true, ignored: ev.event });
    const p = ev.payload?.payment?.entity, o = ev.payload?.order?.entity;
    const fd = p?.notes?.fd_order ?? o?.notes?.fd_order;
    if (!fd) return json({ ok: true, skipped: "not a food order" });
    try { await markPaid(fd, p?.order_id ?? o?.id, p?.id, p?.amount ?? o?.amount_paid); } catch (e) { return json({ error: String((e as Error).message) }, 400); }
    return json({ ok: true });
  }
  // ---- Cashfree webhook (Branditude's account) ----
  const cfSig = req.headers.get("x-webhook-signature"), cfTs = req.headers.get("x-webhook-timestamp");
  if (cfSig && cfTs) {
    const sec = env("CASHFREE_SECRET_KEY");
    if (!sec || !same(await hmac(sec, cfTs + raw, "b64"), cfSig)) return json({ error: "Bad signature" }, 401);
    const ev = JSON.parse(raw);
    if (ev.type !== "PAYMENT_SUCCESS_WEBHOOK") return json({ ok: true, ignored: ev.type });
    const ord = ev.data?.order, pay = ev.data?.payment;
    const fd = ord?.order_tags?.fd_order;
    if (!fd) return json({ ok: true, skipped: "not a food order" });
    try { await markPaid(fd, ord.order_id, String(pay?.cf_payment_id ?? ""), Math.round(Number(pay?.payment_amount ?? ord.order_amount) * 100)); } catch (e) { return json({ error: String((e as Error).message) }, 400); }
    return json({ ok: true });
  }

  let body: Record<string, any>;
  try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "Invalid request" }, 400); }
  if (body.action === "status") return json({ razorpay: !!(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET")), cashfree: !!(env("CASHFREE_APP_ID") && env("CASHFREE_SECRET_KEY")) });

  const { data: o } = await admin.from("orders").select("*, businesses(name)").eq("id", body.order_id ?? "").eq("source", "online").maybeSingle();
  if (!o) return json({ error: "Order not found" }, 404);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = jwt.startsWith("ey") ? await admin.auth.getUser(jwt) : { data: null };
  const uid = u?.user?.id;
  const isCustomer = (uid && uid === o.customer_user) || (body.token && body.token === o.token);

  // ---- Restaurant: refund a rejected / cancelled paid order ----
  if (body.action === "refund") {
    if (!uid) return json({ error: "Please sign in again." }, 401);
    const { data: okAdmin } = await admin.rpc("member_has_perm", { b: o.business_id, u: uid, area: "settings" });
    if (!okAdmin) return json({ error: "Only the owner can refund." }, 403);
    if (o.pay_status !== "refund_due") return json({ error: "Nothing to refund on this order." }, 400);
    const k = await keysFor(o); if (!k) return json({ error: "Gateway keys are missing." }, 503);
    const paise = Math.round(Number(o.total) * 100);
    let ok = false, msg = "";
    if (k.provider === "razorpay") {
      const r = await fetch(`https://api.razorpay.com/v1/payments/${o.gw_payment}/refund`, { method: "POST", headers: { Authorization: rzpAuth(k), "Content-Type": "application/json" }, body: JSON.stringify({ amount: paise, notes: { fd_order: o.id } }) });
      const j = await r.json(); ok = r.ok; msg = j?.error?.description || "";
    } else {
      const r = await fetch(`${cfBase(k)}/orders/${o.gw_order}/refunds`, { method: "POST", headers: cfHeaders(k), body: JSON.stringify({ refund_amount: Number(o.total), refund_id: "R" + o.id.replace(/-/g, "").slice(0, 20), refund_note: "Order " + o.status }) });
      const j = await r.json(); ok = r.ok; msg = j?.message || "";
    }
    if (!ok) return json({ error: msg || "The gateway didn't accept the refund. Try again or refund from the gateway dashboard." }, 502);
    await admin.rpc("fd_update_delivery", { p_order: o.id, p: { pay_status: "refunded" } });
    return json({ ok: true });
  }

  if (!isCustomer) return json({ error: "Not allowed" }, 403);
  if (o.pay_mode !== "online") return json({ error: "This order is cash." }, 400);
  const k = await keysFor(o);
  if (!k) return json({ error: "Online payment isn't set up for this restaurant yet. Choose cash or try later." }, 503);
  const paise = Math.round(Number(o.total) * 100);

  if (body.action === "start") {
    if (o.pay_status === "paid") return json({ paid: true });
    if (o.status !== "pending_payment") return json({ error: "This order can't be paid any more. Please place it again." }, 400);
    const prefill = { name: o.customer_name, contact: "+" + o.customer_phone };
    if (k.provider === "razorpay") {
      let gw = o.gw_order;
      if (!gw) {
        const r = await fetch("https://api.razorpay.com/v1/orders", { method: "POST", headers: { Authorization: rzpAuth(k), "Content-Type": "application/json" },
          body: JSON.stringify({ amount: paise, currency: "INR", receipt: "FD-" + o.id.slice(0, 8).toUpperCase(), notes: { fd_order: o.id, business_id: o.business_id } }) });
        const j = await r.json(); if (!r.ok) return json({ error: j?.error?.description || "Couldn't start the payment. Try again." }, 502);
        gw = j.id; await admin.rpc("fd_update_delivery", { p_order: o.id, p: { gw_order: gw } });
      }
      return json({ provider: "razorpay", key_id: k.id, order_id: gw, amount: paise, currency: "INR", name: o.businesses?.name || "Order", description: "Order #" + o.order_no, prefill });
    }
    // Cashfree: one order id per attempt (Cashfree won't reuse a session after it expires)
    const cfId = "FD" + o.id.replace(/-/g, "").slice(0, 16) + Date.now().toString(36);
    const ret = String(body.return_url || "").slice(0, 400);
    const r = await fetch(`${cfBase(k)}/orders`, { method: "POST", headers: cfHeaders(k), body: JSON.stringify({
      order_id: cfId, order_amount: Number(o.total), order_currency: "INR",
      customer_details: { customer_id: (o.customer_user || o.customer_phone).toString().replace(/-/g, "").slice(0, 40), customer_phone: String(o.customer_phone).slice(-10), customer_name: o.customer_name || "Customer" },
      order_meta: ret ? { return_url: ret } : undefined, order_note: "Order #" + o.order_no, order_tags: { fd_order: o.id } }) });
    const j = await r.json(); if (!r.ok) return json({ error: j?.message || "Couldn't start the payment. Try again." }, 502);
    await admin.rpc("fd_update_delivery", { p_order: o.id, p: { gw_order: cfId } });
    return json({ provider: "cashfree", mode: k.env === "sandbox" ? "sandbox" : "production", payment_session_id: j.payment_session_id });
  }

  if (body.action === "verify") {
    if (o.pay_status === "paid") return json({ ok: true, status: o.status });
    try {
      if (k.provider === "razorpay" && body.razorpay_signature) {
        const ok = same(await hmac(k.secret, `${body.razorpay_order_id}|${body.razorpay_payment_id}`), String(body.razorpay_signature));
        if (!ok) return json({ error: "We couldn't verify this payment. If money was taken, it will be confirmed automatically or refunded." }, 400);
        await markPaid(o.id, body.razorpay_order_id, body.razorpay_payment_id, paise);
        return json({ ok: true, status: "new" });
      }
      const c = await checkPaid(o, k);
      if (!c.paid) return json({ ok: false, status: o.status });
      await markPaid(o.id, o.gw_order, c.pay!, c.paise!);
      return json({ ok: true, status: "new" });
    } catch (e) { return json({ error: (e as Error).message }, 400); }
  }
  return json({ error: "Invalid request" }, 400);
});
