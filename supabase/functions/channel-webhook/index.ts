// Supabase Edge Function: Zomato / Swiggy order relay (official partner APIs).
// POST /functions/v1/channel-webhook?ch=zomato|swiggy|boh[&event=order|cancel|status]   (boh = Back of House Co)
// Header x-api-key must equal the CHANNEL_WEBHOOK_KEY secret (we give this header to the platform in its vendor form).
// Each call is stored in channel_inbox and linked to a business by the platform's outlet id (channel_links); the POS shows new
// orders for staff to accept or reject. verify_jwt is off: the platforms call it directly.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { parseOrder } from "./parse.js";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
function same(a: string, b: string) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

Deno.serve(async (req: Request) => {
  const url = new URL(req.url), ch = url.searchParams.get("ch") ?? "";
  if (req.method === "GET") return json({ status: "ok", service: "branditude-channel-webhook" });
  if (req.method !== "POST") return json({ status: "failed", message: "Use POST" }, 405);
  if (!["zomato", "swiggy", "boh"].includes(ch)) return json({ status: "failed", message: "Unknown channel" }, 400);
  const key = Deno.env.get("CHANNEL_WEBHOOK_KEY") ?? "";
  if (key.length < 24) return json({ status: "failed", message: "Not configured" }, 503);
  if (!same(req.headers.get("x-api-key") ?? "", key)) return json({ status: "failed", message: "Unauthorized" }, 401);
  const raw = await req.text();
  if (raw.length > 512_000) return json({ status: "failed", message: "Too large" }, 413);
  let body: unknown; try { body = JSON.parse(raw); } catch { return json({ status: "failed", message: "Bad JSON" }, 400); }
  const p = parseOrder(body, url.searchParams.get("event") ?? "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await admin.rpc("channel_inbox_add", { p_channel: ch, p_event: p.event, p_outlet: p.outlet, p_order: p.order, p_customer: p.customer,
    p_total: p.total, p_items: p.items, p_note: p.note, p_payload: body });
  if (error) { console.error("channel_inbox_add", error.message); return json({ status: "failed", message: "Could not store" }, 500); }
  return json({ status: "success", message: data?.duplicate ? "Already received" : "Received", order_id: p.order });
});
