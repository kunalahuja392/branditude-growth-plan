// Supabase Edge Function: intern portal email (name@team.branditudeglobal.com) through Brevo.
// verify_jwt is off: Brevo's inbound webhook has no login; it carries ?k=<internal_secrets.in_mail_hook>. Portal calls carry the user's token.
//
//   POST ?k=<hook>                     Brevo inbound parsing → store in each recipient's inbox (attachments copied to bucket "in-mail")
//   POST { action: "status" }          → { ready, address }
//   POST { action: "send", to[], cc[], subject, text, in_reply_to?, attachments?[{path,name,type}] } → { ok, id }
//   POST { action: "setup" }           (super admin) create the Brevo inbound webhook for team.branditudeglobal.com
// Needs the BREVO_API_KEY secret (set by the owner in Supabase → Edge Functions → Secrets).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DOMAIN = "team.branditudeglobal.com";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const KEY = Deno.env.get("BREVO_API_KEY") || "";
const brevo = (path: string, init: RequestInit = {}) => fetch("https://api.brevo.com/v3" + path, { ...init, headers: { "api-key": KEY, accept: "application/json", "content-type": "application/json", ...(init.headers || {}) } });
const emailOk = (e: string) => /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(e);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const safeName = (n: string) => (n || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 80);

async function hookSecret() {
  const { data } = await admin.from("internal_secrets").select("value").eq("key", "in_mail_hook").maybeSingle();
  return data?.value || "";
}

async function inbound(body: any) {
  let stored = 0;
  for (const item of body?.items || []) {
    const { data: owners } = await admin.rpc("in_mail_owners", { p: item });
    const files: Record<string, unknown[]> = {};
    for (const a of item.Attachments || []) {
      if (!a.DownloadToken || (a.ContentLength || 0) > 15e6 || !KEY) continue;
      const r = await brevo(`/inbound/attachments/${encodeURIComponent(a.DownloadToken)}`, { headers: { accept: "*/*" } });
      if (!r.ok) continue;
      const blob = new Uint8Array(await r.arrayBuffer());
      for (const pid of owners || []) {
        const path = `${pid}/${crypto.randomUUID()}-${safeName(a.Name)}`;
        const { error } = await admin.storage.from("in-mail").upload(path, blob, { contentType: a.ContentType || "application/octet-stream" });
        if (!error) (files[pid] = files[pid] || []).push({ name: a.Name, type: a.ContentType, size: a.ContentLength, path });
      }
    }
    const { data, error } = await admin.rpc("in_mail_ingest", { p: item, p_files: files });
    if (error) console.error("ingest", error.message); else stored += data || 0;
  }
  return stored;
}

async function me(req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data } = await admin.auth.getUser(jwt);
  if (!data?.user) return null;
  const { data: p } = await admin.from("in_people").select("id,name,mail_name,status").eq("user_id", data.user.id).eq("status", "active").maybeSingle();
  return { user: data.user, person: p };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const url = new URL(req.url);

  // ---- Brevo inbound webhook
  if (url.searchParams.has("k")) {
    const k = await hookSecret();
    if (!k || url.searchParams.get("k") !== k) return json({ error: "Not allowed" }, 401);
    try { return json({ ok: true, stored: await inbound(await req.json()) }); } catch (e) { console.error(e); return json({ ok: false }, 200); }
  }

  let body: any; try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const who = await me(req);
  if (!who) return json({ error: "Sign in again" }, 401);

  if (body.action === "status") return json({ ready: !!KEY, address: who.person?.mail_name ? `${who.person.mail_name}@${DOMAIN}` : null });

  if (body.action === "setup") {
    const { data: isAdmin } = await admin.from("profiles").select("role").eq("id", who.user.id).maybeSingle();
    if (isAdmin?.role !== "super_admin") return json({ error: "Only the owner can do this" }, 403);
    if (!KEY) return json({ error: "Add the BREVO_API_KEY secret first" }, 503);
    const hook = `${Deno.env.get("SUPABASE_URL")}/functions/v1/in-mail?k=${await hookSecret()}`;
    const list = await (await brevo("/webhooks?type=inbound")).json().catch(() => ({}));
    const have = (list.webhooks || []).find((w: any) => w.domain === DOMAIN);
    if (have) return json({ ok: true, already: true, id: have.id });
    const r = await brevo("/webhooks", { method: "POST", body: JSON.stringify({ type: "inbound", events: ["inboundEmailProcessed"], url: hook, domain: DOMAIN, description: "Branditude intern portal mail" }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? json({ ok: true, id: j.id }) : json({ error: j.message || "Brevo refused the webhook" }, 502);
  }

  if (body.action === "send") {
    const p = who.person;
    if (!p?.mail_name) return json({ error: "You don't have a portal email address yet" }, 403);
    if (!KEY) return json({ error: "Email is still being set up. Try again later." }, 503);
    const list = (v: unknown) => (Array.isArray(v) ? v : String(v || "").split(/[,;\s]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
    const to = list(body.to), cc = list(body.cc);
    if (!to.length) return json({ error: "Add who it's for" }, 400);
    const bad = [...to, ...cc].find((e) => !emailOk(e)); if (bad) return json({ error: `Check this address: ${bad}` }, 400);
    if (to.length + cc.length > 20) return json({ error: "Up to 20 people per email" }, 400);
    const subject = String(body.subject || "").trim().slice(0, 250) || "(no subject)";
    const text = String(body.text || "").slice(0, 50000);
    if (!text.trim()) return json({ error: "Write a message" }, 400);
    const { data: n } = await admin.rpc("in_mail_sent_today", { p_person: p.id });
    if ((n || 0) >= 100) return json({ error: "You've sent 100 emails today. Try again tomorrow." }, 429);
    // attachments: only from the sender's own folder
    const att = [];
    let total = 0;
    for (const a of (body.attachments || []).slice(0, 10)) {
      if (!String(a.path || "").startsWith(p.id + "/")) return json({ error: "Bad attachment" }, 400);
      const { data: f } = await admin.storage.from("in-mail").download(a.path);
      if (!f) continue;
      const buf = new Uint8Array(await f.arrayBuffer()); total += buf.length;
      if (total > 10e6) return json({ error: "Attachments can be up to 10 MB in total" }, 400);
      let bin = ""; for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode(...buf.subarray(i, i + 32768));
      att.push({ name: safeName(a.name), content: btoa(bin) });
    }
    const from = `${p.mail_name}@${DOMAIN}`;
    const html = `<div style="font:14px/1.6 Arial,sans-serif;color:#16203a">${esc(text).replace(/\n/g, "<br>")}<br><br>—<br>${esc(p.name)}<br>Branditude Global · <a href="https://www.branditudeglobal.com">branditudeglobal.com</a></div>`;
    const payload: Record<string, unknown> = { sender: { name: `${p.name} · Branditude`, email: from }, replyTo: { email: from, name: p.name },
      to: to.map((email) => ({ email })), subject, htmlContent: html, textContent: `${text}\n\n—\n${p.name}\nBranditude Global` };
    if (cc.length) payload.cc = cc.map((email) => ({ email }));
    if (att.length) payload.attachment = att;
    if (body.in_reply_to) payload.headers = { "In-Reply-To": String(body.in_reply_to).slice(0, 300), References: String(body.in_reply_to).slice(0, 300) };
    const r = await brevo("/smtp/email", { method: "POST", body: JSON.stringify(payload) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: j.message || "The email could not be sent" }, 502);
    const { data: id } = await admin.rpc("in_mail_sent", { p_person: p.id, p: { message_id: j.messageId || crypto.randomUUID(), in_reply_to: body.in_reply_to || "", from_addr: from, from_name: p.name,
      to: to.map((Address) => ({ Address })), cc: cc.map((Address) => ({ Address })), subject, text, attachments: (body.attachments || []).slice(0, 10) } });
    return json({ ok: true, id });
  }
  return json({ error: "Unknown action" }, 400);
});
