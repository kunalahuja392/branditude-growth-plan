// Supabase Edge Function: intern portal admin actions that need the service role.
//   POST { action: "import", rows: [{ name, email, phone, role, team, college, mentor_name, start_date, end_date, stipend, mail_name, password }] }
//     Caller must be a mentor / Branditude team login. Adds or updates each person in in_people (matched by email).
//     If a password is given and the email has no login yet, a login is created with it (email confirmed) and the
//     person must set their own password at first sign-in. Existing logins keep their password.
// verify_jwt is off; the user's token is checked here.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const emailOk = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const dateOk = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Sign in again" }, 401);
  const { data: ok } = await admin.rpc("in_mgr_of", { p_user: u.user.id });
  if (!ok) return json({ error: "Only mentors can add people" }, 403);
  let body: any; try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  if (body.action !== "import") return json({ error: "Unknown action" }, 400);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  if (!rows.length) return json({ error: "The sheet has no rows" }, 400);

  const out = [];
  for (const [i, r0] of rows.entries()) {
    const r = Object.fromEntries(Object.entries(r0 || {}).map(([k, v]) => [k, v == null ? "" : String(v).trim()]));
    const res: Record<string, unknown> = { row: i + 2, email: r.email, name: r.name };
    try {
      const email = r.email.toLowerCase();
      if (!r.name) throw new Error("Name is missing");
      if (!emailOk(email)) throw new Error("Email is not valid");
      for (const k of ["start_date", "end_date"]) if (r[k] && !dateOk(r[k])) throw new Error(`${k === "start_date" ? "Start" : "End"} date must be like 2026-12-16`);
      const role = /mentor/i.test(r.role) ? "mentor" : "intern";
      const person: Record<string, unknown> = { email, name: r.name.slice(0, 80), phone: r.phone.replace(/\D/g, ""), role, team: r.team.slice(0, 60), college: r.college.slice(0, 120),
        mentor_name: r.mentor_name.slice(0, 80), stipend: Number(String(r.stipend).replace(/[^\d.]/g, "")) || 0, status: "active" };
      if (r.start_date) person.start_date = r.start_date;
      if (r.end_date) person.end_date = r.end_date;
      if (r.mail_name) person.mail_name = r.mail_name.toLowerCase();
      // login
      let login = await admin.rpc("in_auth_user", { p_email: email }).then((x) => x.data as string | null);
      if (!login && r.password) {
        if (r.password.length < 8) throw new Error("Password must have at least 8 characters");
        const { data: c, error } = await admin.auth.admin.createUser({ email, password: r.password, email_confirm: true, user_metadata: { full_name: r.name } });
        if (error) throw new Error("Login not created: " + error.message);
        login = c.user.id; person.must_change_pw = true; res.login = "created";
      } else res.login = login ? "already had a login (password unchanged)" : "no password given: they sign in with an emailed link";
      const { data: ex } = await admin.from("in_people").select("id").ilike("email", email).maybeSingle();
      const q = ex ? admin.from("in_people").update(person).eq("id", ex.id) : admin.from("in_people").insert(person);
      const { error: e2 } = await q;
      if (e2) throw new Error(/mail/i.test(e2.message) ? "Portal email name is taken or not allowed" : e2.message);
      res.ok = true; res.action = ex ? "updated" : "added";
    } catch (e) { res.ok = false; res.error = (e as Error).message; }
    out.push(res);
  }
  return json({ ok: true, results: out, added: out.filter((x) => x.action === "added").length, updated: out.filter((x) => x.action === "updated").length, failed: out.filter((x) => !x.ok).length });
});
