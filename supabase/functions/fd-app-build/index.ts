// Supabase Edge Function: builds each restaurant's own Android / iOS app (food-delivery "Online Ordering + Apps" plan).
// Paying the setup queues two rows in fd_app_builds; this function starts the GitHub workflow
// .github/workflows/restaurant-app.yml for each queued build, and the workflow reports back here when done.
// verify_jwt is off (cron + GitHub call it).
//
//   cron (x-cron-secret)                         → dispatches every queued build
//   staff: { action:"dispatch", build_id }       → (re)builds one app now
//   staff: { action:"update", build_id, status, store_url?, note? } → mark submitted / live / failed by hand
//   GitHub: { action:"done", build_id, status:"built"|"failed", run_url, artifact_url } with header x-build-secret
// Secrets: GH_DISPATCH_TOKEN (fine-grained token, Actions: read & write on the repo), FD_BUILD_SECRET (same value as the GitHub secret)
//          GH_REPO (default kunalahuja392/branditude-growth-plan)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret, x-build-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const env = (name: string) => { const all = Deno.env.toObject(); const k = Object.keys(all).find((x) => x.trim() === name); return k ? all[k].trim() : undefined; };
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function dispatch(buildId: string) {
  const token = env("GH_DISPATCH_TOKEN");
  if (!token) throw new Error("GH_DISPATCH_TOKEN isn't set, so apps can't be built automatically yet.");
  const { data: x } = await admin.from("fd_app_builds").select("*, businesses(name)").eq("id", buildId).single();
  const { data: s } = await admin.from("fd_settings").select("*").eq("business_id", x.business_id).single();
  const { data: site } = await admin.from("settings").select("value").eq("key", "food").single();
  const base = String(site?.value?.site_url || "https://fooddeliveryapp.branditudeglobal.com").replace(/\/$/, "");
  const url = site?.value?.wildcard ? `https://${s.subdomain}.${base.replace(/^https?:\/\//, "")}` : `${base}/r/${s.subdomain}`;
  const repo = env("GH_REPO") || "kunalahuja392/branditude-growth-plan";
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/restaurant-app.yml/dispatches`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ ref: "main", inputs: {
      build_id: x.id, platform: x.platform, subdomain: s.subdomain, app_name: (s.app_name || x.businesses?.name || "Order").slice(0, 30),
      app_id: "in.branditude.r" + s.subdomain.replace(/[^a-z0-9]/g, ""), color: s.color, logo_url: s.logo_url || "", store_url: url, version: String(x.version) } }),
  });
  if (!r.ok) throw new Error(`GitHub refused the build (${r.status}): ${(await r.text()).slice(0, 200)}`);
  await admin.from("fd_app_builds").update({ status: "building", note: "", updated_at: new Date().toISOString() }).eq("id", x.id);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: Record<string, any> = {};
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }

  if (body.action === "cron") {
    const { data: sec } = await admin.from("internal_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    if (!sec?.value || req.headers.get("x-cron-secret") !== sec.value) return json({ error: "Bad key" }, 401);
    if (!env("GH_DISPATCH_TOKEN")) return json({ ok: true, skipped: "no token" });
    const { data: q } = await admin.from("fd_app_builds").select("id").eq("status", "queued").limit(5);
    const out: string[] = [];
    for (const b of q || []) { try { await dispatch(b.id); out.push(b.id); } catch (e) { await admin.from("fd_app_builds").update({ note: (e as Error).message.slice(0, 300) }).eq("id", b.id); } }
    return json({ ok: true, dispatched: out });
  }

  if (body.action === "done") {
    const want = env("FD_BUILD_SECRET");
    if (!want || req.headers.get("x-build-secret") !== want) return json({ error: "Bad key" }, 401);
    await admin.from("fd_app_builds").update({ status: body.status === "built" ? "built" : "failed", run_url: String(body.run_url || ""), artifact_url: String(body.artifact_url || ""),
      note: String(body.note || "").slice(0, 300), updated_at: new Date().toISOString() }).eq("id", body.build_id);
    return json({ ok: true });
  }

  // Branditude team only
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Please sign in again." }, 401);
  const { data: p } = await admin.from("profiles").select("role").eq("id", u.user.id).single();
  if (!["super_admin", "team"].includes(p?.role)) return json({ error: "Not allowed" }, 403);
  try {
    if (body.action === "dispatch") { await dispatch(body.build_id); return json({ ok: true }); }
    if (body.action === "update") {
      const ok = ["queued", "building", "built", "submitted", "live", "failed"].includes(body.status);
      if (!ok) return json({ error: "Unknown status" }, 400);
      const { data: x } = await admin.from("fd_app_builds").update({ status: body.status, store_url: body.store_url ?? undefined, note: body.note ?? undefined, updated_at: new Date().toISOString() })
        .eq("id", body.build_id).select("business_id,platform,store_url").single();
      if (body.status === "live" && x?.store_url) await admin.from("fd_settings").update(x.platform === "android" ? { play_url: x.store_url } : { appstore_url: x.store_url }).eq("business_id", x.business_id);
      return json({ ok: true });
    }
    if (body.action === "rebuild") {   // new version for a restaurant (after a logo / name change)
      const { data: last } = await admin.from("fd_app_builds").select("*").eq("id", body.build_id).single();
      const { data: n } = await admin.from("fd_app_builds").insert({ business_id: last.business_id, platform: last.platform, version: last.version + 1 }).select("id").single();
      await dispatch(n!.id); return json({ ok: true, build_id: n!.id });
    }
  } catch (e) { return json({ error: (e as Error).message }, 400); }
  return json({ error: "Invalid request" }, 400);
});
