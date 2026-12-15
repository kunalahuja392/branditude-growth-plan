// Supabase Edge Function: parents pay school / coaching fees online from their link (p.html?t=<token>).
// The money goes straight to the school's own Razorpay account (keys saved in Settings → stored in fd_keys, never sent to the browser).
// verify_jwt is off: parents are not signed in; every call carries the student's link token instead.
//
//   { action:"start",  token, amount?, months? } → { key_id, order_id, amount (paise), name, prefill }   months = pay that many months ahead (reward credited)
//   { action:"verify", token, razorpay_order_id, razorpay_payment_id, razorpay_signature } → { ok, receipt_no } | { pending:true }
//   { action:"check",  token }            → books any paid order of this student that was not booked yet (closed tab, slow network)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function hmacHex(secret: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a: string, b: string) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

async function keys(business: string) {
  const { data } = await admin.from("fd_keys").select("key_id,key_secret").eq("business_id", business).eq("provider", "razorpay").maybeSingle();
  return data?.key_secret ? { id: data.key_id as string, secret: data.key_secret as string } : null;
}
const auth = (k: { id: string; secret: string }) => "Basic " + btoa(`${k.id}:${k.secret}`);

// Ask Razorpay whether the order has a captured payment, and book it
async function book(order: string, k: { id: string; secret: string }) {
  const r = await fetch(`https://api.razorpay.com/v1/orders/${order}/payments`, { headers: { Authorization: auth(k) } });
  const j = await r.json();
  const p = (j.items || []).find((x: any) => x.status === "captured");
  if (!p) return { pending: true };
  const { data, error } = await admin.rpc("sc_online_paid", { p_gw_order: order, p_gw_payment: p.id, p_paise: p.amount });
  if (error) throw new Error(error.message);
  return data;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const token = String(body.token || "");
  if (token.length < 16) return json({ error: "Link not found" }, 404);

  const months = body.action === "start" ? Math.max(0, Math.min(12, parseInt(body.months) || 0)) : 0;
  const { data: st, error: e1 } = await admin.rpc("sc_online_start", { p_token: token, p_months: months });
  if (e1) return json({ error: e1.message }, 400);
  const k = await keys(st.business_id);
  if (!k) return json({ error: "Online payment is not set up for this school yet." }, 503);

  try {
    if (body.action === "start") {
      const due = Number(st.due) || 0;
      const want = body.amount && !months ? Math.min(Number(body.amount), due) : due;
      if (!(want >= 1)) return json({ error: "Nothing is due right now." }, 400);
      const paise = Math.round(want * 100);
      const r = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST", headers: { Authorization: auth(k), "Content-Type": "application/json" },
        body: JSON.stringify({ amount: paise, currency: "INR", receipt: `fee-${String(st.student_id).slice(0, 8)}-${Date.now()}`, notes: { sc_student: st.student_id, school: st.school } }),
      });
      const o = await r.json();
      if (!r.ok) return json({ error: o?.error?.description || "Payment could not start. Try again." }, 502);
      const { error } = await admin.from("sc_online").insert({ gw_order: o.id, business_id: st.business_id, student_id: st.student_id, amount: want, months });
      if (error) return json({ error: error.message }, 500);
      return json({ key_id: k.id, order_id: o.id, amount: paise, name: st.school, description: months ? `Fees for ${st.name} · ${months} months in advance` : `Fees for ${st.name}`, prefill: { name: st.name, contact: st.phone } });
    }

    if (body.action === "verify") {
      const { data: o } = await admin.from("sc_online").select("*").eq("gw_order", String(body.razorpay_order_id || "")).maybeSingle();
      if (!o || o.student_id !== st.student_id) return json({ error: "Order not found" }, 404);
      const sig = await hmacHex(k.secret, `${o.gw_order}|${body.razorpay_payment_id}`);
      if (!same(sig, String(body.razorpay_signature || ""))) return json({ error: "Payment could not be verified." }, 400);
      return json(await book(o.gw_order, k));
    }

    if (body.action === "check") {
      const since = new Date(Date.now() - 3 * 864e5).toISOString();
      const { data: open } = await admin.from("sc_online").select("gw_order").eq("student_id", st.student_id).eq("status", "created").gte("created_at", since).limit(5);
      const done = [];
      for (const o of open || []) { const r = await book(o.gw_order, k); if (!r.pending) done.push(r); }
      return json({ ok: true, booked: done.length });
    }
  } catch (e) { return json({ error: String((e as Error).message) }, 500); }
  return json({ error: "Unknown action" }, 400);
});
