// Supabase Edge Function: AI writing for a business's OWN Google content
// (profile description, Google posts, FAQ, replies to reviews) and keyword suggestions.
// Customer review suggestions live in the separate review-suggest function.
//
// POST /functions/v1/ai-content   Authorization: Bearer <business user's token>
// Body: { business_id, kind: "suggest_keywords"|"auto_keywords"|"description"|"post"|"faq"|"reply"|"complaint_reply"|"template"|"offer_ideas"|"combo"|"menu_tips", input?: {...} }
// combo / menu_tips: restaurant menu insights (team area "menu"): combo name + description as JSON, or 5 menu tips.
// auto_keywords: builds keywords from the business profile (about, services, city, locality) and SAVES them (every plan;
//   short "what customers like" words feed the review helper, local search phrases feed the SEO studio).
// Secret: GROQ_API_KEY (free; optional GROQ_MODEL) or ANTHROPIC_API_KEY (optional AI_MODEL). Without either → 503 and the app uses templates.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// AI provider: Groq (free tier) when GROQ_API_KEY is set (optional GROQ_MODEL), otherwise Anthropic (ANTHROPIC_API_KEY, optional AI_MODEL).
const aiOn = () => !!(Deno.env.get("GROQ_API_KEY") || Deno.env.get("ANTHROPIC_API_KEY"));
async function ai(prompt: string, maxTokens: number, temperature = 0.7): Promise<string | null> {
  try {
    const groq = Deno.env.get("GROQ_API_KEY");
    if (groq) {
      // models open to free Groq accounts; tries the next one if a model is missing or busy
      const models = [Deno.env.get("GROQ_MODEL"), "openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.1-8b-instant"].filter(Boolean) as string[];
      for (const model of models) {
        const oss = model.startsWith("openai/gpt-oss");
        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST", headers: { Authorization: `Bearer ${groq}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, max_tokens: maxTokens + (oss ? 1500 : 0), temperature, ...(oss ? { reasoning_effort: "low" } : {}), messages: [{ role: "user", content: prompt }] }),
        });
        if (!r.ok) { console.error("groq", model, r.status, (await r.text()).slice(0, 200)); if ([404, 429, 503, 400].includes(r.status)) continue; return null; }
        const j = await r.json(); const t = String(j?.choices?.[0]?.message?.content ?? "").trim();
        if (t) return t;
      }
      return null;
    }
    const key = Deno.env.get("ANTHROPIC_API_KEY"); if (!key) return null;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("AI_MODEL") ?? "claude-haiku-5-5", max_tokens: maxTokens, temperature, messages: [{ role: "user", content: prompt }] }),
    });
    if (!r.ok) return null;
    const j = await r.json(); return (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("").trim() || null;
  } catch (e) { console.error("ai", String(e)); return null; }
}
const DAILY_LIMIT = 40;

const RULES = `Rules:
- Write in simple, warm Indian English for local customers.
- Use the keywords only where they read naturally. Never list or repeat them, never stuff them.
- Do not invent facts, prices, awards, ratings, years in business, or claims like "No. 1" or "best in city".
- No hashtags, no emojis unless asked, no markdown.`;

function prompt(kind: string, b: Record<string, string>, kws: string[], input: Record<string, string>) {
  const ctx = `Business: ${b.name}\nCategory: ${b.category || "local business"}\nCity: ${b.city || "India"}${b.locality ? `\nLocality: ${b.locality}` : ""}${b.description ? `\nAbout (from the owner): ${b.description.slice(0, 1500)}` : ""}${b.services ? `\nServices & products: ${b.services.slice(0, 1000)}` : ""}\nKeywords the owner chose: ${kws.join("; ") || "(none)"}`;
  switch (kind) {
    case "auto_keywords":
      return `${ctx}\n\nCreate keywords for this business from the details above. Reply with ONLY JSON:\n{"liked":[...],"local":[...]}\n- "liked": 10 short things a happy customer could say they liked here: specific products, services and qualities that fit THIS business (e.g. "cold coffee", "hair spa", "friendly staff"). 1–4 words, lower case, NO place names, no "best", no "near me".\n- "local": 10 phrases real people in ${b.locality || b.city || "this area"} type into Google or ask AI assistants to find a business like this. Mix service + locality, service + city, a few "near me", and specific products. 2–6 words, lower case.\nOnly use services that fit the details given; don't invent unusual ones.`;
    case "complaint_reply":
      return `${ctx}\nUnhappy customer: ${input.name || "(name not given)"}, ${input.rating || "?"} stars, issues: ${input.tags || "(none)"}\nWhat they wrote: """${(input.text || "(nothing)").slice(0, 1500)}"""\n\nWrite a short WhatsApp message (max 400 characters) from the owner to this customer: thank them for telling us, apologise sincerely for the specific problem, say what we'll do about it in general terms, and invite them back or to call. No discounts or promises unless the owner adds them. No keywords. Warm, simple Indian English (or Hindi/Hinglish if they wrote in it). Reply with only the message.`;
    case "template":
      return `${ctx}\nIdea from the owner: ${input.idea || "(none)"}\nType: ${input.category === "utility" ? "update about the customer's account or order (WhatsApp UTILITY: no offers or promotion)" : "offer or promotion (WhatsApp MARKETING)"}\n\nWrite one WhatsApp message template body (max 550 characters) for this business. Start with "Hi [Customer name],". Put parts the owner fills in each time in square brackets with a short plain name, like [Offer] or [Valid till]; at most 3 of these. Don't start or end with a bracketed part; end with a short sentence. Mention ${b.name} once. Friendly, simple, at most 2 emojis, no ALL CAPS. Reply with only the message text.`;
    case "offer_ideas":
      return `${ctx}\nOccasion or goal from the owner: ${input.goal || "bring customers back"}\n\nSuggest 3 different coupon offers for this business. Reply with ONLY a JSON array of objects: [{"code":"SHORTCODE","title":"name for the owner","type":"percent" or "flat","value":number,"min_bill":number,"days":number of days it should run,"why":"one short sentence"}]. Codes: 4–12 capital letters/digits. Keep discounts realistic for a small Indian business (5–25% or ₹50–₹300).`;
    case "suggest_keywords":
      return `${ctx}\n\nSuggest 12 local search phrases real customers in ${b.city || "this city"} type into Google or ask AI assistants when looking for a business like this. Mix: service + city, "near me", specific products/services, occasions. Lower case, 2–6 words each. Reply with ONLY a JSON array of strings.`;
    case "description":
      return `${ctx}\nExtra details from the owner: ${input.details || "(none)"}\n\nWrite a Google Business Profile description (max 700 characters): what the business offers, who it is for, what makes it worth visiting, and an invitation to visit. Use 2–4 of the keywords naturally. ${RULES}`;
    case "post":
      return `${ctx}\nPost topic from the owner: ${input.topic || "a general update"}\n\nWrite a Google Business Profile post (max 900 characters) about this topic, ending with a clear call to action. Use 1–3 keywords naturally. ${RULES}`;
    case "faq":
      return `${ctx}\nExtra details from the owner: ${input.details || "(none)"}\n\nWrite 6 short FAQs customers ask about a business like this (location, timings, services, booking, parking, payments etc.). Where you don't know a fact, write a placeholder in square brackets like [timings]. Use keywords naturally in a few answers. Format each as "Q: ...\\nA: ..." separated by a blank line. ${RULES}`;
    case "combo":
      return `${ctx}\nCombo type: ${input.type === "clearance" ? "chef's special to use up stock before it spoils (don't say that to customers)" : input.type === "lift" ? "pairs a slower dish with a favourite" : "two things customers already order together"}\nItems: ${(input.items || "").slice(0, 200)}\nCombo price: Rs ${input.price || "?"}\n\nName this combo for the menu and write a one-line description that makes it tempting. Mention only the items listed. Reply with ONLY JSON: {"name": "max 40 characters", "description": "max 120 characters"}\n${RULES}`;
    case "menu_tips":
      return `${ctx}\nMenu sales data (JSON): ${(input.data || "{}").slice(0, 2500)}\n\nYou advise this restaurant owner. Give 5 short, specific tips based ONLY on this data: what to promote, what to pair or bundle, what to reprice, rename, re-photograph or remove, and how to use stock at risk. Use dish names from the data. One tip per line starting with "• ". Plain text, no markdown headings. Don't invent numbers that aren't in the data.\n${RULES}`;
    case "reply":
      return `${ctx}\nCustomer name: ${input.reviewer || "(not given)"}\nStars: ${input.stars || "?"}\nTheir review: """${(input.review || "").slice(0, 2000)}"""\n\nWrite the owner's public reply (max 450 characters). Thank them by first name if given. If 4–5 stars: warm thanks and mention something specific they liked; you may use ONE keyword if it fits naturally. If 1–3 stars: apologise sincerely, don't argue or reveal private details, invite them to contact the owner directly, and use NO keywords. ${RULES}`;
  }
  return "";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!aiOn()) return json({ error: "AI writing isn't switched on yet.", fallback: true }, 503);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);

  let body: { business_id?: string; kind?: string; input?: Record<string, string> };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const { business_id, kind } = body; const input = body.input ?? {};
  const AREA: Record<string, string> = { auto_keywords: "settings", complaint_reply: "reviews", template: "whatsapp", offer_ideas: "customers", combo: "menu", menu_tips: "menu" };
  const SEO_KINDS = ["suggest_keywords", "description", "post", "faq", "reply"];
  if (!business_id || ![...SEO_KINDS, ...Object.keys(AREA)].includes(kind ?? "")) return json({ error: "Invalid request" }, 400);

  const { data: m } = await admin.from("business_members").select("role").eq("business_id", business_id).eq("user_id", u.user.id).maybeSingle();
  if (!m) return json({ error: "Not allowed" }, 403);
  const { data: okPerm } = await admin.rpc("member_has_perm", { b: business_id, u: u.user.id, area: AREA[kind!] ?? "reviews" });
  if (!okPerm) return json({ error: "Your login isn't allowed to do this. Ask the owner." }, 403);
  const { data: open } = await admin.rpc("biz_open", { b: business_id });
  if (!open) return json({ error: "Your plan isn't active. Pay for your plan to use AI writing." }, 403);
  const mod = kind === "reply" ? ["seo", "google_replies"] : ["seo"];
  const ok = await Promise.all(mod.map((k) => admin.rpc("has_module", { b: business_id, m: k }).then((r) => !!r.data)));
  if (SEO_KINDS.includes(kind!) && !ok.some(Boolean)) return json({ error: "Keywords & SEO isn't in your plan. Add it from Plan & services.", module: "seo" }, 403);

  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("business_id", business_id).gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) return json({ error: `You've used today's ${DAILY_LIMIT} AI drafts. Try again tomorrow.` }, 429);

  const { data: b } = await admin.from("businesses").select("name, city, locality, description, services, categories(name)").eq("id", business_id).single();
  const { data: kw } = await admin.from("business_keywords").select("keyword").eq("business_id", business_id).limit(30);
  const biz = { name: b?.name ?? "", city: b?.city ?? "", locality: (b as any)?.locality ?? "", description: (b as any)?.description ?? "", services: (b as any)?.services ?? "", category: (b as any)?.categories?.name ?? "" };
  const text = prompt(kind!, biz, (kw ?? []).map((k) => k.keyword), input);

  const reply = await ai(text, 900);
  if (!reply) return json({ error: "AI is busy right now. Try again in a minute.", fallback: true }, 502);
  await admin.from("ai_usage").insert({ business_id, kind });

  if (kind === "auto_keywords") {
    let j: { liked?: string[]; local?: string[] } = {};
    try { j = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)); } catch { return json({ error: "AI reply unreadable. Try again.", fallback: true }, 502); }
    const ok2 = (s: unknown) => typeof s === "string" && s.trim().length >= 2 && s.trim().length <= 60;
    const have = new Set((kw ?? []).map((k) => k.keyword.toLowerCase())), room = Math.max(0, 30 - have.size), add: string[] = [];
    for (const raw of [...(j.liked ?? []), ...(j.local ?? [])]) {
      if (!ok2(raw) || add.length >= room) continue;
      const s = String(raw).trim().toLowerCase().replace(/\s+/g, " ");
      if (have.has(s)) continue; have.add(s); add.push(s);
    }
    for (const keyword of add) await admin.from("business_keywords").insert({ business_id, keyword, source: "ai" });   // one by one: a duplicate never blocks the rest
    return json({ added: add.length, liked: (j.liked ?? []).filter(ok2), local: (j.local ?? []).filter(ok2) });
  }
  if (kind === "offer_ideas") {
    try {
      const arr = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1));
      const ideas = (Array.isArray(arr) ? arr : []).slice(0, 3).map((o: any) => ({ code: String(o.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12), title: String(o.title ?? "").slice(0, 60),
        type: o.type === "flat" ? "flat" : "percent", value: Math.max(1, Math.min(o.type === "flat" ? 1000 : 50, Number(o.value) || 10)), min_bill: Math.max(0, Number(o.min_bill) || 0), days: Math.max(1, Math.min(90, Number(o.days) || 14)), why: String(o.why ?? "").slice(0, 160) })).filter((o: any) => o.code.length >= 4);
      return json({ ideas });
    } catch { return json({ error: "AI reply unreadable. Try again.", fallback: true }, 502); }
  }
  if (kind === "suggest_keywords") {
    let list: string[] = [];
    try { list = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1)); } catch { list = reply.split("\n").map((s) => s.replace(/^[-*\d.\s"]+|[",]+$/g, "").trim()).filter(Boolean); }
    return json({ keywords: list.filter((s) => typeof s === "string" && s.length >= 2 && s.length <= 80).slice(0, 15) });
  }
  return json({ text: reply });
});
