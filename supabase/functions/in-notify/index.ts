// Supabase Edge Function: WhatsApp messages of the intern portal, sent from Branditude's number (see migration 20261219000091).
//   POST {action:"cron"} with x-cron-secret (pg_cron "in-notify-5min"): queues reminders / summary / meeting messages (in_wa_tick) and sends them.
//   POST {action:"submit"} with a Branditude team login: submits the portal's templates (in_*) to Meta, with quick-reply buttons.
//   POST {action:"status"} with a team login or portal admin: refreshes the templates' approval status.
// Templates must be approved by Meta first; until then messages wait in the queue (up to 3 days) and go out once approved.
// Secrets: WA_TOKEN, WA_DEFAULT_PHONE_NUMBER_ID, WA_WABA_ID (optional WA_API_VERSION). verify_jwt is off; callers are checked here.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const V = () => Deno.env.get("WA_API_VERSION") ?? "v21.0";

async function refresh(admin: SupabaseClient, t: any) {
  const token = Deno.env.get("WA_TOKEN"), waba = Deno.env.get("WA_WABA_ID");
  if (!token || !waba) return t;
  try {
    const r = await fetch(`https://graph.facebook.com/${V()}/${waba}/message_templates?name=${encodeURIComponent(t.name)}&fields=name,status,rejected_reason`, { headers: { Authorization: `Bearer ${token}` } });
    const m = ((await r.json())?.data ?? []).find((x: { name: string }) => x.name === t.name); if (!m) return t;
    const st = String(m.status).toUpperCase();
    const upd = st === "APPROVED" ? { status: "approved", active: true, reject_reason: null } : st === "REJECTED" ? { status: "rejected", active: false, reject_reason: m.rejected_reason || "Rejected by Meta" } : { status: "submitted" };
    await admin.from("wa_templates").update(upd).eq("id", t.id); return { ...t, ...upd };
  } catch { return t; }
}

async function submit(admin: SupabaseClient, t: any) {
  const token = Deno.env.get("WA_TOKEN"), waba = Deno.env.get("WA_WABA_ID");
  if (!token || !waba) return { name: t.name, error: "WhatsApp is not set up (WA_TOKEN / WA_WABA_ID)" };
  const n = (t.body_preview.match(/\{\{\d+\}\}/g) ?? []).length;
  const comps: any[] = [{ type: "BODY", text: t.body_preview, ...(n ? { example: { body_text: [(t.sample ?? []).slice(0, n)] } } : {}) }];
  if ((t.buttons ?? []).length) comps.push({ type: "BUTTONS", buttons: t.buttons.map((b: string) => ({ type: "QUICK_REPLY", text: b })) });
  const r = await fetch(`https://graph.facebook.com/${V()}/${waba}/message_templates`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: t.name, language: t.language, category: t.category.toUpperCase(), components: comps }),
  });
  const j = await r.json();
  if (!r.ok) {
    const msg = j?.error?.error_user_msg || j?.error?.message || "Meta refused it";
    if (/already exists/i.test(msg)) { await refresh(admin, t); return { name: t.name, status: "already at Meta" }; }
    await admin.from("wa_templates").update({ status: "rejected", reject_reason: msg }).eq("id", t.id);
    return { name: t.name, error: msg };
  }
  const st = String(j.status || "PENDING").toUpperCase();
  await admin.from("wa_templates").update({ meta_id: j.id, status: st === "APPROVED" ? "approved" : "submitted", active: st === "APPROVED", reject_reason: null }).eq("id", t.id);
  return { name: t.name, status: st };
}

async function sendOne(admin: SupabaseClient, job: any, tpls: Map<string, any>) {
  const token = Deno.env.get("WA_TOKEN"), phoneId = Deno.env.get("WA_DEFAULT_PHONE_NUMBER_ID");
  const done = (status: string, err = "") => admin.rpc("in_wa_done", { p_id: job.id, p_status: status, p_error: err });
  if (!token || !phoneId) return done("waiting", "WhatsApp is not set up yet");
  let t = tpls.get(job.kind);
  if (!t) { const { data } = await admin.from("wa_templates").select("*").is("business_id", null).eq("name", job.kind).maybeSingle(); t = data; if (t && t.status !== "approved") t = await refresh(admin, t); if (t) tpls.set(job.kind, t); }
  if (!t) return done("failed", "Template missing");
  if (t.status === "rejected") return done("failed", `Meta rejected the template: ${t.reject_reason || ""}`);
  if (t.status !== "approved") return done("waiting", "Waiting for Meta to approve the message");
  const comps: any[] = [];
  if ((job.params ?? []).length) comps.push({ type: "body", parameters: job.params.map((x: unknown) => ({ type: "text", text: String(x ?? "—").replace(/\s+/g, " ").trim().slice(0, 900) || "—" })) });
  (job.buttons ?? []).forEach((p: string, i: number) => comps.push({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload: p }] }));
  try {
    const r = await fetch(`https://graph.facebook.com/${V()}/${phoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: job.to_phone, type: "template", template: { name: t.name, language: { code: t.language }, components: comps } }),
    });
    const j = await r.json();
    if (r.ok && j?.messages?.[0]?.id) return done("sent");
    return done(job.tries >= 3 ? "failed" : "waiting", j?.error?.error_data?.details || j?.error?.message || `HTTP ${r.status}`);
  } catch (e) { return done("waiting", String(e)); }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let body: any; try { body = await req.json(); } catch { body = {}; }

  if (body.action === "cron") {
    const { data: s } = await admin.from("internal_secrets").select("value").eq("key", "cron_secret").single();
    if (!s || req.headers.get("x-cron-secret") !== s.value) return json({ error: "Not allowed" }, 403);
    const { data: jobs, error } = await admin.rpc("in_wa_tick");
    if (error) return json({ error: error.message }, 500);
    const tpls = new Map<string, any>();
    for (const j of jobs ?? []) await sendOne(admin, j, tpls);
    return json({ handled: (jobs ?? []).length });
  }

  // the rest needs a Branditude team login (or a portal admin for "status")
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Sign in again" }, 401);
  const { data: prof } = await admin.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
  const team = ["super_admin", "team"].includes(prof?.role ?? "");
  const { data: mentor } = await admin.from("in_people").select("id").eq("user_id", u.user.id).eq("role", "mentor").eq("status", "active").maybeSingle();
  if (!team && !mentor) return json({ error: "Only the admin can do this" }, 403);
  const { data: list } = await admin.from("wa_templates").select("*").is("business_id", null).like("name", "in\\_%").order("name");

  if (body.action === "submit") {
    if (!team) return json({ error: "Only a Branditude team login can submit templates" }, 403);
    const out = [];
    for (const t of list ?? []) if (["pending", "rejected"].includes(t.status) || body.force) out.push(await submit(admin, t)); else out.push({ name: t.name, status: t.status });
    return json({ results: out });
  }
  if (body.action === "status") {
    const out = [];
    for (const t of list ?? []) { const x = t.status === "approved" ? t : await refresh(admin, t); out.push({ name: x.name, title: x.title, status: x.status, reason: x.reject_reason || "" }); }
    return json({ templates: out });
  }
  return json({ error: "Unknown action" }, 400);
});
