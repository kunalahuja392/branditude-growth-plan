// Supabase Edge Function: read a vendor's purchase bill for Inventory (AI vendor invoice scanner).
// POST /functions/v1/inv-scan   Authorization: Bearer <business user's token>
// Body: { business_id, image: "data:image/jpeg;base64,..." }  (photo resized in the browser, max ~3 MB)
// Returns { vendor, bill_no, date, gst, total, items: [{ name, qty, unit, rate }] } for the user to check before saving.
// Needs team area "menu". Uses GROQ_API_KEY (vision models) or ANTHROPIC_API_KEY. 60 reads per business per day (ai_usage kind 'inv_scan').
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const DAILY_LIMIT = 60;
const PROMPT = `This is a photo of a purchase bill / invoice an Indian restaurant got from a vendor (vegetables, dairy, meat, groceries, packaging…).
Reply with ONLY a JSON object, no other text:
{"vendor": string, "bill_no": string, "date": "YYYY-MM-DD" or null, "gst": number, "total": number, "items": [{"name": string, "qty": number, "unit": string, "rate": number}]}
- vendor: the seller's name printed on the bill.
- date: bill date; Indian bills write DD/MM/YYYY.
- gst: total GST in rupees (CGST+SGST or IGST), 0 if none. total: final amount payable.
- items: every line item. name in plain English (e.g. "Paneer", "Tomato"). qty as a number. unit one of kg, g, l, ml, pcs, pack, dozen, box, bottle, tray. rate = price per unit before GST.
If something is unreadable use "" or 0. Don't invent lines.`;

async function read(dataUrl: string): Promise<string | null> {
  const ak = Deno.env.get("ANTHROPIC_API_KEY");
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return null;
  if (ak) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": ak, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("BILL_MODEL") ?? Deno.env.get("AI_MODEL") ?? "claude-haiku-5-5", max_tokens: 1500, temperature: 0,
        messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }, { type: "text", text: PROMPT }] }] }),
    });
    if (!r.ok) { console.error("anthropic", r.status, (await r.text()).slice(0, 300)); return null; }
    const j = await r.json(); return (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
  }
  const gk = Deno.env.get("GROQ_API_KEY"); if (!gk) return null;
  const models = [Deno.env.get("GROQ_VISION_MODEL"), "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"].filter(Boolean) as string[];
  for (const model of models) {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${gk}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 1500, messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url: dataUrl } }] }] }),
    });
    if (!r.ok) { console.error("groq", model, r.status, (await r.text()).slice(0, 200)); continue; }
    const j = await r.json(); const t = String(j?.choices?.[0]?.message?.content ?? ""); if (t) return t;
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!Deno.env.get("ANTHROPIC_API_KEY") && !Deno.env.get("GROQ_API_KEY")) return json({ error: "Reading bills isn't switched on yet. Fill the lines by hand.", fallback: true }, 503);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  let body: { business_id?: string; image?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const { business_id, image } = body;
  if (!business_id || typeof image !== "string" || image.length > 4_200_000) return json({ error: "The photo is too big or missing." }, 400);
  const { data: okPerm } = await admin.rpc("member_has_perm", { b: business_id, u: u.user.id, area: "menu" });
  if (!okPerm) return json({ error: "Your login can't add purchases. Ask the owner." }, 403);
  const { data: open } = await admin.rpc("biz_open", { b: business_id });
  if (!open) return json({ error: "Your plan isn't active." }, 403);
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("business_id", business_id).eq("kind", "inv_scan").gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) return json({ error: `You've read ${DAILY_LIMIT} bills today. Fill this one by hand.`, fallback: true }, 429);

  const out = await read(image);
  if (!out) return json({ error: "Couldn't read this bill. Fill the lines by hand.", fallback: true }, 502);
  await admin.from("ai_usage").insert({ business_id, kind: "inv_scan" });
  const mm = out.match(/\{[\s\S]*\}/); if (!mm) return json({ error: "Couldn't read this bill. Fill the lines by hand.", fallback: true }, 502);
  let j: any; try { j = JSON.parse(mm[0]); } catch { return json({ error: "Couldn't read this bill. Fill the lines by hand.", fallback: true }, 502); }
  const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return isFinite(n) ? Math.round(n * 1000) / 1000 : 0; };
  const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  const UNITS = ["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "bottle", "tray"];
  const items = (Array.isArray(j.items) ? j.items : []).slice(0, 40).map((x: any) => ({ name: str(x?.name, 60), qty: num(x?.qty), unit: UNITS.includes(str(x?.unit, 10).toLowerCase()) ? str(x?.unit, 10).toLowerCase() : "", rate: num(x?.rate) }))
    .filter((x: any) => x.name);
  return json({ vendor: str(j.vendor, 80), bill_no: str(j.bill_no, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(String(j.date ?? "")) ? String(j.date) : null, gst: num(j.gst), total: num(j.total), items });
});
