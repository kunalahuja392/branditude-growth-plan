// Supabase Edge Function: daily WhatsApp report to the business owner (see migration 20261218000087_owner_daily_report).
//   POST {action:"cron"} with x-cron-secret: sends every report that is due now (pg_cron "owner-report-15min").
//   POST {action:"send_now", business_id} with the owner's login: sends today's report right away (test button).
// Sent from Branditude's WhatsApp number with the approved template "daily_report". No credits are charged.
// Secrets: WA_TOKEN, WA_DEFAULT_PHONE_NUMBER_ID (optional WA_API_VERSION). verify_jwt is off; callers are checked here.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Ask Meta for the template's current status and save it (so the report starts by itself once Meta approves it)
async function refreshStatus(admin: SupabaseClient, t: any) {
  const token = Deno.env.get("WA_TOKEN"), waba = Deno.env.get("WA_WABA_ID"), v = Deno.env.get("WA_API_VERSION") ?? "v21.0";
  if (!token || !waba) return t;
  try {
    const r = await fetch(`https://graph.facebook.com/${v}/${waba}/message_templates?name=${encodeURIComponent(t.name)}&fields=name,status,rejected_reason`, { headers: { Authorization: `Bearer ${token}` } });
    const m = ((await r.json())?.data ?? []).find((x: { name: string }) => x.name === t.name); if (!m) return t;
    const st = String(m.status).toUpperCase();
    const upd = st === "APPROVED" ? { status: "approved", active: true, reject_reason: null } : st === "REJECTED" ? { status: "rejected", active: false, reject_reason: m.rejected_reason || "Rejected by Meta" } : null;
    if (!upd) return t;
    await admin.from("wa_templates").update(upd).eq("id", t.id); return { ...t, ...upd };
  } catch { return t; }
}

async function sendOne(admin: SupabaseClient, b: string, day: string, manual = false): Promise<{ ok?: true; error?: string }> {
  const token = Deno.env.get("WA_TOKEN"), phoneId = Deno.env.get("WA_DEFAULT_PHONE_NUMBER_ID"), v = Deno.env.get("WA_API_VERSION") ?? "v21.0";
  // a test send from the app doesn't count as the day's report, so the scheduled one still goes out
  const done = async (status: string, err: string | null) => { await admin.rpc("owner_report_done", { b, d: day, p_status: manual && status === "sent" ? "test sent" : status, p_error: err }); return status === "sent" ? { ok: true as const } : { error: err ?? status }; };
  if (!token || !phoneId) return done("failed", "WhatsApp is not set up yet");
  let { data: tpl } = await admin.from("wa_templates").select("*").is("business_id", null).eq("name", "daily_report").maybeSingle();
  if (tpl && tpl.status !== "approved") tpl = await refreshStatus(admin, tpl);   // Meta may have approved it since we last looked
  if (!tpl || tpl.status !== "approved") return done("waiting", tpl?.status === "rejected" ? `Meta rejected the report message: ${tpl.reject_reason || "no reason given"}` : "The report message is waiting for WhatsApp (Meta) approval");
  const { data: m, error } = await admin.rpc("owner_report_payload", { b, d: day });
  if (error || !m) return done("failed", error?.message ?? "No data");
  if (!/^\d{11,15}$/.test(m.phone || "")) return done("failed", "No valid WhatsApp number");
  const first = String(m.name || "there").split(" ")[0] || "there";
  try {
    const r = await fetch(`https://graph.facebook.com/${v}/${phoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: m.phone, type: "template",
        template: { name: tpl.name, language: { code: tpl.language }, components: [{ type: "body", parameters: [first, ...m.params].map((t: unknown) => ({ type: "text", text: String(t ?? "—").replace(/\s+/g, " ").slice(0, 300) || "—" })) }] } }),
    });
    const j = await r.json();
    if (r.ok && j?.messages?.[0]?.id) return done("sent", null);
    return done("failed", j?.error?.error_data?.details || j?.error?.message || `HTTP ${r.status}`);
  } catch (e) { return done("failed", String(e)); }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let body: any; try { body = await req.json(); } catch { body = {}; }
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

  if (body.action === "cron") {
    const { data: s } = await admin.from("internal_secrets").select("value").eq("key", "cron_secret").single();
    if (!s || req.headers.get("x-cron-secret") !== s.value) return json({ error: "Not allowed" }, 403);
    const { data: jobs } = await admin.rpc("owner_report_jobs");
    const out = { sent: 0, waiting: 0, failed: 0 };
    for (const j of (jobs ?? []).slice(0, 200) as { business_id: string; day: string }[]) {
      const r = await sendOne(admin, j.business_id, j.day);
      if (r.ok) out.sent++; else if (/approval/.test(r.error ?? "")) out.waiting++; else out.failed++;
    }
    return json(out);
  }

  if (body.action === "send_now") {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return json({ error: "Sign in again" }, 401);
    const b = String(body.business_id || "");
    const { data: prof } = await admin.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
    const { data: mem } = await admin.from("business_members").select("role").eq("business_id", b).eq("user_id", u.user.id).in("role", ["owner", "admin"]).maybeSingle();
    if (!mem && !["super_admin", "team"].includes(prof?.role ?? "")) return json({ error: "Only the owner can do this" }, 403);
    const r = await sendOne(admin, b, today, true);
    return r.ok ? json({ ok: true }) : json({ error: r.error }, 400);
  }
  return json({ error: "Unknown action" }, 400);
});
