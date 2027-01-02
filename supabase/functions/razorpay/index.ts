// Supabase Edge Function: Razorpay online payments for Branditude payments (plans, add-ons, credits, services).
// verify_jwt is off because Razorpay's webhook calls it; user calls are checked here.
//
// Signed-in business user (Authorization: Bearer <token>):
//   { action:"order",  payment_id }  → { key_id, order_id, amount, currency, name, description, prefill }
//   { action:"verify", payment_id, razorpay_order_id, razorpay_payment_id, razorpay_signature } → { ok }
// Razorpay webhook (events payment.captured / order.paid), header X-Razorpay-Signature. Also confirms food-delivery orders (notes.fd_order → fd_mark_paid).
// Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET (webhook only).
// Partners (2 Jan 2027, e.g. MOS): a client whose business has partner_id ALWAYS pays into that partner's Razorpay.
// The account is chosen here from the client's record (businesses.partner_id), never from the page. Partner keys come
// from Vault via partner_rzp_keys (service role only). No fallback to Branditude's account: if the partner's Razorpay
// isn't switched on, the client is asked to contact the partner and the order waits.
// Partner webhook URL: …/functions/v1/razorpay?partner=<partner uuid>, checked with that partner's webhook secret.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function hmacHex(secret: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Read a secret by name, ignoring stray spaces in the saved name or value.
const env = (name: string) => { const all = Deno.env.toObject(); const k = Object.keys(all).find((x) => x.trim() === name); return k ? all[k].trim() : undefined; };
function same(a: string, b: string) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const keyId = env("RAZORPAY_KEY_ID"), keySecret = env("RAZORPAY_KEY_SECRET");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const raw = await req.text();

  // 1. Webhook from Razorpay
  const whSig = req.headers.get("x-razorpay-signature");
  if (whSig && !req.headers.get("authorization")?.startsWith("Bearer ey")) {
    const partnerQ = new URL(req.url).searchParams.get("partner");
    let whSecret = env("RAZORPAY_WEBHOOK_SECRET"), account = "branditude";
    if (partnerQ) { const { data: pk } = await admin.rpc("partner_rzp_keys", { p_partner: partnerQ }); whSecret = pk?.webhook_secret || undefined; account = partnerQ; }
    if (!whSecret || !same(await hmacHex(whSecret, raw), whSig)) return json({ error: "Bad signature" }, 401);
    const ev = JSON.parse(raw);
    // Refunds on a partner's account go into the partner ledger
    if (["refund.processed", "payment.refunded"].includes(ev.event)) {
      const rp = ev.payload?.payment?.entity, bgpR = rp?.notes?.payment_id;
      if (bgpR) await admin.rpc("partner_refund", { p_payment: bgpR, p_amount: Number(rp.amount_refunded ?? 0) / 100, p_account: account });
      return json({ ok: true, refund: true });
    }
    if (!["payment.captured", "order.paid"].includes(ev.event)) return json({ ok: true, ignored: ev.event });
    const p = ev.payload?.payment?.entity; const o = ev.payload?.order?.entity;
    const orderId = p?.order_id ?? o?.id, payId = p?.id, paise = p?.amount ?? o?.amount_paid;
    // Food-delivery orders paid through Branditude's Razorpay (same webhook, so no second webhook is needed)
    const fd = p?.notes?.fd_order ?? o?.notes?.fd_order;
    if (fd && account === "branditude") {
      const { error: fe } = await admin.rpc("fd_mark_paid", { p_order: fd, p_gw_order: orderId, p_gw_payment: payId, p_paise: paise });
      if (fe && !/Order does not match/.test(fe.message)) return json({ error: fe.message }, 400);
      return json({ ok: true, food: true });
    }
    const bgp = p?.notes?.payment_id ?? o?.notes?.payment_id;
    if (!orderId || !payId || !bgp) return json({ ok: true, skipped: "no notes" });
    const { error } = await admin.rpc("razorpay_paid_acct", { p_payment: bgp, p_order: orderId, p_rzp_payment: payId, p_paise: paise, p_account: account });
    if (error && !/not pending|Account does not match/.test(error.message)) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  // Setup check for the admin Settings page (only says whether the secrets exist)
  // also asks Razorpay (read-only) whether the key pair is accepted, so a wrong or old secret shows up here
  try { if (JSON.parse(raw || "{}").action === "status") {
    let valid: boolean | null = null, mode: string | null = null;
    if (keyId && keySecret) {
      mode = keyId.startsWith("rzp_live_") ? "live" : keyId.startsWith("rzp_test_") ? "test" : "unknown";
      try { const r = await fetch("https://api.razorpay.com/v1/orders?count=1", { headers: { Authorization: "Basic " + btoa(`${keyId}:${keySecret}`) } }); valid = r.ok; } catch { valid = null; }
    }
    return json({ keys: !!(keyId && keySecret), valid, mode, webhook: !!env("RAZORPAY_WEBHOOK_SECRET") });
  } } catch { /* not JSON */ }

  // 2. Signed-in user
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  let body: Record<string, string>;
  try { body = JSON.parse(raw); } catch { return json({ error: "Invalid request" }, 400); }
  const { data: pay } = await admin.from("payments").select("*, businesses(name,email,phone)").eq("id", body.payment_id ?? "").maybeSingle();
  if (!pay) return json({ error: "Payment not found" }, 404);
  const { data: m } = await admin.from("business_members").select("role").eq("business_id", pay.business_id).eq("user_id", u.user.id).maybeSingle();
  if (!m) return json({ error: "Not allowed" }, 403);
  const { data: okPerm } = await admin.rpc("member_has_perm", { b: pay.business_id, u: u.user.id, area: "settings" });
  if (!okPerm) return json({ error: "Only the owner or an admin can make payments." }, 403);

  // Which Razorpay account takes this client's money: the partner's if the client belongs to one, else Branditude's
  const { data: bz } = await admin.from("businesses").select("partner_id").eq("id", pay.business_id).maybeSingle();
  let acct = { account: "branditude", key_id: keyId, secret: keySecret, name: "Branditude" };
  if (bz?.partner_id) {
    const { data: pk } = await admin.rpc("partner_rzp_keys", { p_partner: bz.partner_id });
    if (!pk?.enabled || !pk?.key_id || !pk?.secret) {
      return json({ error: `Please contact ${pk?.name || "your partner"} to pay.`, partner_contact: { name: pk?.name || "", phone: pk?.phone || "", upi_id: pk?.upi_id || "" } }, 409);
    }
    acct = { account: bz.partner_id, key_id: pk.key_id, secret: pk.secret, name: pk.name };
  } else if (!keyId || !keySecret) return json({ error: "Online payment isn't switched on yet.", setup: true }, 503);

  if (body.action === "order") {
    if (pay.status !== "pending") return json({ error: "This payment is already " + pay.status + "." }, 400);
    const paise = Math.round(Number(pay.total) * 100);
    if (paise < 100) return json({ error: "Amount too small for online payment." }, 400);
    let orderId = pay.meta?.rzp_order as string | undefined;
    if (!orderId || pay.meta?.rzp_paise !== paise || (pay.meta?.rzp_account || "branditude") !== acct.account) {
      const r = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST", headers: { Authorization: "Basic " + btoa(`${acct.key_id}:${acct.secret}`), "Content-Type": "application/json" },
        body: JSON.stringify({ amount: paise, currency: "INR", receipt: "BGP-" + pay.id.slice(0, 8).toUpperCase(), notes: { payment_id: pay.id, business_id: pay.business_id } }),
      });
      const o = await r.json();
      if (!r.ok) return json({ error: o?.error?.description || "Couldn't start the payment. Try again." }, 502);
      orderId = o.id;
      await admin.from("payments").update({ meta: { ...pay.meta, rzp_order: orderId, rzp_paise: paise, rzp_account: acct.account },
        partner_id: bz?.partner_id ?? null, pay_account: acct.account === "branditude" ? "branditude" : "partner" }).eq("id", pay.id);
    }
    const b = pay.businesses ?? {};
    return json({ key_id: acct.key_id, order_id: orderId, amount: paise, currency: "INR", name: acct.name, description: pay.description,
      prefill: { name: b.name ?? "", email: b.email ?? u.user.email ?? "", contact: b.phone ? "+" + b.phone : "" } });
  }

  if (body.action === "verify") {
    if ((pay.meta?.rzp_account || "branditude") !== acct.account) return json({ error: "This payment was started on another account. Please try again." }, 400);
    const ok = same(await hmacHex(acct.secret!, `${body.razorpay_order_id}|${body.razorpay_payment_id}`), String(body.razorpay_signature ?? ""));
    if (!ok) return json({ error: "We couldn't verify this payment. If money was taken, it will be confirmed automatically or refunded." }, 400);
    const { data, error } = await admin.rpc("razorpay_paid_acct", { p_payment: pay.id, p_order: body.razorpay_order_id, p_rzp_payment: body.razorpay_payment_id, p_paise: Math.round(Number(pay.total) * 100), p_account: acct.account });
    if (error) return json({ error: error.message }, 400);
    return json(data);
  }
  return json({ error: "Invalid request" }, 400);
});
