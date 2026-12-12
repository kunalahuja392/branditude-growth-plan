// Supabase Edge Function: WhatsApp updates for online food orders, sent from the Branditude number.
// Called by the orders trigger (fd_order_notify) with header x-cron-secret: { order_id, event }
//   event: new_order (alert to the restaurant owner) | accepted | ready | out_for_delivery | delivered | rejected | cancelled (to the customer)
// Each message uses 1 utility credit of the restaurant (reserved first, refunded if WhatsApp refuses it), never twice for one
// order + event, never to numbers that replied STOP. verify_jwt is off. Secrets: WA_TOKEN, WA_DEFAULT_PHONE_NUMBER_ID (optional WA_API_VERSION).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const EVENTS = ["new_order", "accepted", "ready", "out_for_delivery", "delivered", "rejected", "cancelled"];

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: sec } = await admin.from("internal_secrets").select("value").eq("key", "cron_secret").maybeSingle();
  if (!sec?.value || req.headers.get("x-cron-secret") !== sec.value) return json({ error: "Bad key" }, 401);
  let body: { order_id?: string; event?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const { order_id, event } = body;
  if (!order_id || !EVENTS.includes(event ?? "")) return json({ error: "Invalid request" }, 400);

  const { data: o } = await admin.from("orders").select("id,business_id").eq("id", order_id).single();
  if (!o) return json({ error: "Order not found" }, 404);
  const log = (status: string, phone = "", error: string | null = null, credits = 0, wamid: string | null = null) =>
    admin.from("fd_wa_log").insert({ business_id: o.business_id, order_id, event, phone, status, error, credits, wa_message_id: wamid });
  const skip = async (why: string, phone = "") => { await log("skipped", phone, why); return json({ skipped: why }); };

  const waToken = Deno.env.get("WA_TOKEN"), defaultPhoneId = Deno.env.get("WA_DEFAULT_PHONE_NUMBER_ID"), v = Deno.env.get("WA_API_VERSION") ?? "v21.0";
  if (!waToken) return skip("WhatsApp is not set up");
  const { data: dup } = await admin.from("fd_wa_log").select("id").eq("order_id", order_id).eq("event", event).eq("status", "sent").limit(1);
  if (dup?.length) return json({ skipped: "Already sent" });
  const { data: m } = await admin.rpc("fd_wa_payload", { p_order: order_id, p_event: event });
  if (!m || m.skip) return skip(m?.skip ?? "Nothing to send");
  if (!/^\d{11,15}$/.test(m.phone || "")) return skip("No valid mobile number", m.phone);
  if ((await admin.from("wa_optout").select("phone").eq("phone", m.phone).maybeSingle()).data) return skip("Replied STOP", m.phone);
  const { data: tpl } = await admin.from("wa_templates").select("*").is("business_id", null).eq("name", m.template).eq("status", "approved").eq("active", true).maybeSingle();
  if (!tpl) return skip("Message is waiting for WhatsApp approval", m.phone);
  const { data: biz } = await admin.from("businesses").select("wa_phone_number_id").eq("id", o.business_id).single();

  const cost = tpl.credits_per_message, ref = `fd:${event}:${order_id}`;
  const { data: reserved } = await admin.rpc("wa_reserve", { p_business: o.business_id, p_credits: cost, p_ref: ref, p_kind: "utility" });
  if (!reserved) return skip("No utility credits left", m.phone);

  const first = String(m.name || "there").split(" ")[0] || "there";
  let status = "failed", err: string | null = null, wamid: string | null = null;
  try {
    const r = await fetch(`https://graph.facebook.com/${v}/${biz?.wa_phone_number_id || defaultPhoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${waToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: m.phone, type: "template",
        template: { name: tpl.name, language: { code: tpl.language }, components: [{ type: "body", parameters: [first, ...m.params].map((t: string) => ({ type: "text", text: String(t).slice(0, 500) })) }] } }),
    });
    const j = await r.json();
    if (r.ok && j?.messages?.[0]?.id) { status = "sent"; wamid = j.messages[0].id; } else err = j?.error?.error_data?.details || j?.error?.message || `HTTP ${r.status}`;
  } catch (e) { err = String(e); }
  if (status !== "sent") await admin.rpc("wa_refund", { p_business: o.business_id, p_credits: cost, p_ref: ref, p_kind: "utility" });
  await log(status, m.phone, err, status === "sent" ? cost : 0, wamid);
  return status === "sent" ? json({ ok: true }) : json({ error: err }, 502);
});
