// Supabase Edge Function: read a purchase bill photo (already uploaded to the private "bills" bucket)
// and return the fields to pre-fill a "Money out" entry: supplier, date, bill no., GSTIN, total, GST rate, category.
//
// POST /functions/v1/bill-read   Authorization: Bearer <business user's token>
// Body: { business_id, path, categories?: string[] }      path = "<business_id>/YYYY-MM/<file>.jpg"
// Secret: ANTHROPIC_API_KEY (optional BILL_MODEL) — reads photos and PDFs; or GROQ_API_KEY (optional GROQ_VISION_MODEL) — photos only.
// Without either → 503 and the app just leaves the form for the owner to fill.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const DAILY_LIMIT = 60;

function b64(buf: ArrayBuffer) { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); }

const PROMPT = (cats: string[]) => `This is a photo or scan of a bill / invoice / receipt that an Indian small business PAID (a purchase or expense).
Read it and reply with ONLY a JSON object, no other text:
{"supplier": string, "date": "YYYY-MM-DD" or null, "bill_no": string, "gstin": string, "total": number, "gst_rate": number, "gst_amount": number, "items": string, "category": string, "igst": boolean}
- supplier: the seller's name printed on the bill (not the buyer).
- date: the bill date. Indian bills write dates as DD/MM/YYYY.
- bill_no: invoice / bill number, "" if none. gstin: the SELLER's 15-character GSTIN, "" if none.
- total: the final amount payable in rupees, including GST, as a number.
- gst_rate: the main GST rate in % (0, 5, 12, 18 or 28). Use 0 if the bill shows no GST. gst_amount: total GST (CGST+SGST or IGST), 0 if none. igst: true only if IGST is charged.
- items: up to 8 words describing what was bought.
- category: the best match from this list, copied exactly: ${JSON.stringify(cats.slice(0, 60))}. Use "" if nothing fits.
If a value is unreadable use "" or 0. Never guess a GSTIN.`;

async function readWith(bytes: ArrayBuffer, mime: string, cats: string[]): Promise<string | null> {
  const ak = Deno.env.get("ANTHROPIC_API_KEY");
  if (ak) {
    const block = mime === "application/pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } }
      : { type: "image", source: { type: "base64", media_type: mime, data: b64(bytes) } };
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": ak, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("BILL_MODEL") ?? Deno.env.get("AI_MODEL") ?? "claude-haiku-5-5", max_tokens: 600, temperature: 0,
        messages: [{ role: "user", content: [block, { type: "text", text: PROMPT(cats) }] }] }),
    });
    if (!r.ok) { console.error("anthropic", r.status, (await r.text()).slice(0, 300)); return null; }
    const j = await r.json(); return (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
  }
  const gk = Deno.env.get("GROQ_API_KEY");
  if (gk) {
    if (mime === "application/pdf") return "PDF";
    const models = [Deno.env.get("GROQ_VISION_MODEL"), "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"].filter(Boolean) as string[];
    for (const model of models) {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { Authorization: `Bearer ${gk}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, temperature: 0, max_tokens: 600, messages: [{ role: "user", content: [{ type: "text", text: PROMPT(cats) }, { type: "image_url", image_url: { url: `data:${mime};base64,${b64(bytes)}` } }] }] }),
      });
      if (!r.ok) { console.error("groq", model, r.status, (await r.text()).slice(0, 200)); continue; }
      const j = await r.json(); const t = String(j?.choices?.[0]?.message?.content ?? ""); if (t) return t;
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!Deno.env.get("ANTHROPIC_API_KEY") && !Deno.env.get("GROQ_API_KEY")) return json({ error: "Reading bills isn't switched on yet. Fill the details by hand.", fallback: true }, 503);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);

  let body: { business_id?: string; path?: string; categories?: string[] };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const { business_id, path } = body;
  if (!business_id || !path || !path.startsWith(business_id + "/") || path.includes("..")) return json({ error: "Invalid request" }, 400);

  const { data: okPerm } = await admin.rpc("member_has_perm", { b: business_id, u: u.user.id, area: "accounts" });
  if (!okPerm) return json({ error: "Your login can't add accounts entries. Ask the owner." }, 403);
  const { data: open } = await admin.rpc("biz_open", { b: business_id });
  if (!open) return json({ error: "Your plan isn't active." }, 403);

  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("business_id", business_id).eq("kind", "bill_read").gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) return json({ error: `You've read ${DAILY_LIMIT} bills today. Fill this one by hand.`, fallback: true }, 429);

  const { data: file, error } = await admin.storage.from("bills").download(path);
  if (error || !file) return json({ error: "Couldn't open the bill." }, 404);
  if (file.size > 5 * 1024 * 1024) return json({ error: "The bill is too big to read.", fallback: true }, 413);
  const mime = file.type || (path.endsWith(".pdf") ? "application/pdf" : path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg");

  const cats = (body.categories ?? []).filter((c) => typeof c === "string").map((c) => c.slice(0, 60));
  const out = await readWith(await file.arrayBuffer(), mime, cats);
  if (out === "PDF") return json({ error: "Only photos can be read right now. Take a photo of the bill, or fill it by hand.", fallback: true }, 415);
  if (!out) return json({ error: "Couldn't read this bill. Fill the details by hand.", fallback: true }, 502);
  await admin.from("ai_usage").insert({ business_id, kind: "bill_read" });

  const m = out.match(/\{[\s\S]*\}/); if (!m) return json({ error: "Couldn't read this bill. Fill the details by hand.", fallback: true }, 502);
  let j: Record<string, unknown>; try { j = JSON.parse(m[0]); } catch { return json({ error: "Couldn't read this bill. Fill the details by hand.", fallback: true }, 502); }
  const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
  const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  const rate = [0, 3, 5, 12, 18, 28, 40].includes(num(j.gst_rate)) ? num(j.gst_rate) : 0;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(j.date ?? "")) ? String(j.date) : null;
  const gstin = /^[0-9]{2}[A-Z0-9]{13}$/.test(str(j.gstin, 15).toUpperCase()) ? str(j.gstin, 15).toUpperCase() : "";
  return json({ supplier: str(j.supplier, 120), date, bill_no: str(j.bill_no, 40), gstin, total: num(j.total), gst_rate: rate, gst_amount: num(j.gst_amount),
    igst: j.igst === true, items: str(j.items, 120), category: cats.includes(str(j.category, 60)) ? str(j.category, 60) : "" });
});
