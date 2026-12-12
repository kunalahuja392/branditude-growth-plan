// Supabase Edge Function: builds each restaurant's own Android / iOS app (food-delivery "Online Ordering + Apps" plan).
// No tokens to set up: the GitHub workflow .github/workflows/restaurant-app.yml runs every 10 minutes, proves who it is
// with GitHub's own OIDC token (only that workflow, on main of kunalahuja392/branditude-growth-plan, is accepted),
// claims the next queued build here, builds it and reports back. verify_jwt is off (GitHub + cron call it).
//
// Android signing: the first build of a restaurant makes its upload key (random passwords) and hands it back here;
// it is kept in the private storage bucket "app-keys" (service role only) and reused for every later version.
//
//   GitHub (Authorization: Bearer <GitHub OIDC token, audience "fd-app-build">):
//     { action:"claim" }  → { build: null } or { build:{ id, platform, subdomain, app_name, app_id, color, logo_url, store_url, version } }
//     { action:"key", build_id } → { keystore: { b64, store_pass, key_pass, alias } | null }  (Android, build in progress only)
//     { action:"done", build_id, status:"built"|"failed", run_url, artifact_url, note?, keystore?: {...} }
//   staff (Supabase login): { action:"dispatch"|"rebuild"|"update", build_id, ... }
//   cron (x-cron-secret): marks builds stuck in "building" for over 90 minutes as failed

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "https://esm.sh/jose@5.9.6";

const REPO = "kunalahuja392/branditude-growth-plan";
const WORKFLOW = `${REPO}/.github/workflows/restaurant-app.yml@refs/heads/main`;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
const now = () => new Date().toISOString();

async function fromGitHub(req: Request) {
  const tok = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!tok) return false;
  try {
    const { payload } = await jwtVerify(tok, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "fd-app-build" });
    return payload.repository === REPO && payload.ref === "refs/heads/main" && payload.workflow_ref === WORKFLOW;
  } catch { return false; }
}
const keyPath = (business: string) => `${business}/android-upload.json`;
async function getKey(business: string) {
  const { data } = await admin.storage.from("app-keys").download(keyPath(business));
  if (!data) return null;
  try { return JSON.parse(await data.text()); } catch { return null; }
}
async function storeUrl(subdomain: string) {
  const { data: site } = await admin.from("settings").select("value").eq("key", "food").single();
  const base = String(site?.value?.site_url || "https://fooddeliveryapp.branditudeglobal.com").replace(/\/$/, "");
  return site?.value?.wildcard ? `https://${subdomain}.${base.replace(/^https?:\/\//, "")}` : `${base}/r/${subdomain}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: Record<string, any> = {};
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }

  // ---- GitHub workflow ----
  if (body.action === "claim" || body.action === "done" || body.action === "key") {
    if (!(await fromGitHub(req))) return json({ error: "Only the restaurant-app workflow may call this" }, 401);
    if (body.action === "claim") {
      const { data: q } = await admin.from("fd_app_builds").select("*").eq("status", "queued").order("created_at").limit(1);
      const x = q?.[0]; if (!x) return json({ build: null });
      const { data: s } = await admin.from("fd_settings").select("*").eq("business_id", x.business_id).single();
      const { data: b } = await admin.from("businesses").select("name").eq("id", x.business_id).single();
      const { data: claimed } = await admin.from("fd_app_builds").update({ status: "building", note: "", updated_at: now() }).eq("id", x.id).eq("status", "queued").select("id");
      if (!claimed?.length) return json({ build: null });   // another run took it
      const build = { id: x.id, platform: x.platform, subdomain: s.subdomain, app_name: (s.app_name || b?.name || "Order").slice(0, 30),
        app_id: "in.branditude.r" + s.subdomain.replace(/[^a-z0-9]/g, ""), color: s.color, logo_url: s.logo_url || "", store_url: await storeUrl(s.subdomain), version: String(x.version) };
      return json({ build });
    }
    if (body.action === "key") {   // only for a build that is being built right now
      const { data: x } = await admin.from("fd_app_builds").select("business_id,platform,status").eq("id", body.build_id).single();
      if (!x || x.status !== "building" || x.platform !== "android") return json({ keystore: null });
      return json({ keystore: await getKey(x.business_id) });
    }
    const { data: x } = await admin.from("fd_app_builds").select("*").eq("id", body.build_id).single();
    if (!x) return json({ error: "Unknown build" }, 404);
    const k = body.keystore;
    if (x.platform === "android" && k?.b64 && k?.store_pass && !(await getKey(x.business_id))) {
      const { error } = await admin.storage.from("app-keys").upload(keyPath(x.business_id), new Blob([JSON.stringify({ b64: k.b64, store_pass: k.store_pass, key_pass: k.key_pass || k.store_pass, alias: k.alias || "upload", made: now() })], { type: "application/json" }), { upsert: false });
      if (error) return json({ error: "Couldn't keep the signing key: " + error.message }, 500);
    }
    await admin.from("fd_app_builds").update({ status: body.status === "built" ? "built" : "failed", run_url: String(body.run_url || ""), artifact_url: String(body.artifact_url || ""),
      note: String(body.note || "").slice(0, 300), updated_at: now() }).eq("id", x.id);
    return json({ ok: true });
  }

  // ---- cron: free builds stuck in "building" ----
  if (body.action === "cron") {
    const { data: sec } = await admin.from("internal_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    if (!sec?.value || req.headers.get("x-cron-secret") !== sec.value) return json({ error: "Bad key" }, 401);
    const cut = new Date(Date.now() - 90 * 60e3).toISOString();
    const { data } = await admin.from("fd_app_builds").update({ status: "failed", note: "Build took too long; press Build now to retry", updated_at: now() }).eq("status", "building").lt("updated_at", cut).select("id");
    return json({ ok: true, timed_out: data?.length ?? 0 });
  }

  // ---- Branditude team ----
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  const { data: p } = await admin.from("profiles").select("role").eq("id", u.user.id).single();
  if (!["super_admin", "team"].includes(p?.role)) return json({ error: "Not allowed" }, 403);
  if (body.action === "dispatch") {   // retry: back in the queue, GitHub picks it up within 10 minutes
    await admin.from("fd_app_builds").update({ status: "queued", note: "", updated_at: now() }).eq("id", body.build_id);
    return json({ ok: true, queued: true });
  }
  if (body.action === "rebuild") {    // new version (after a logo / name change)
    const { data: last } = await admin.from("fd_app_builds").select("*").eq("id", body.build_id).single();
    const { data: n } = await admin.from("fd_app_builds").insert({ business_id: last.business_id, platform: last.platform, version: last.version + 1 }).select("id").single();
    return json({ ok: true, build_id: n!.id, queued: true });
  }
  if (body.action === "update") {
    if (!["queued", "building", "built", "submitted", "live", "failed"].includes(body.status)) return json({ error: "Unknown status" }, 400);
    const { data: x } = await admin.from("fd_app_builds").update({ status: body.status, store_url: body.store_url ?? undefined, note: body.note ?? undefined, updated_at: now() })
      .eq("id", body.build_id).select("business_id,platform,store_url").single();
    if (body.status === "live" && x?.store_url) await admin.from("fd_settings").update(x.platform === "android" ? { play_url: x.store_url } : { appstore_url: x.store_url }).eq("business_id", x.business_id);
    return json({ ok: true });
  }
  return json({ error: "Invalid request" }, 400);
});
