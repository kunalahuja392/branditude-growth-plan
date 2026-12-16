// Porter robot: asks fd-delivery for work every 2 seconds, does it on Porter Enterprise (pfe.porter.in) in a real
// browser that stays signed in to the Branditude account, and reports back. No Porter password or OTP is stored here:
// an admin starts the sign-in from Branditude Admin → Food delivery → Porter robot and types the code Porter sends;
// the code goes straight to the robot (the server wipes it from the database the moment it is handed over).
//
// Env: BOT_KEY (internal_secrets.porter_bot_key)   FD_URL (default: the Branditude fd-delivery function)
//      PROFILE_DIR (browser profile, keep it on a disk that survives restarts)   HEADLESS=0 to watch it work
import { chromium } from "playwright";
import * as site from "./porter-site.mjs";

const FD_URL = process.env.FD_URL || "https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-delivery";
const BOT_KEY = process.env.BOT_KEY;
if (!BOT_KEY) { console.error("Set BOT_KEY (from internal_secrets.porter_bot_key)."); process.exit(1); }

const ctx = await chromium.launchPersistentContext(process.env.PROFILE_DIR || "./profile", {
  headless: process.env.HEADLESS !== "0", viewport: { width: 1280, height: 860 }, locale: "en-IN", timezoneId: "Asia/Kolkata",
});
const page = ctx.pages()[0] || await ctx.newPage();
page.setDefaultTimeout(20000);

let state = "signed_out", note = "", wallet = null, lastCheck = 0;
const call = async (body) => {
  const r = await fetch(FD_URL, { method: "POST", headers: { "Content-Type": "application/json", "x-bot-key": BOT_KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`fd-delivery ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
};
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function refreshState() {
  try { const s = await site.status(page); state = s.signedIn ? "ready" : state === "awaiting_otp" ? "awaiting_otp" : "signed_out"; wallet = s.wallet ?? wallet; note = s.note || ""; }
  catch (e) { state = "broken"; note = String(e.message || e).slice(0, 200); }
  lastCheck = Date.now();
}

const HANDLERS = {
  async signin_start(p) { const r = await site.signinStart(page, p.login); state = r.signedIn ? "ready" : "awaiting_otp"; return r; },
  async signin_otp(p) { const r = await site.signinCode(page, p.otp); state = r.signedIn ? "ready" : "signed_out"; return r; },
  async signout() { await site.signout(page); state = "signed_out"; return { ok: true }; },
  quote: (p) => site.quote(page, p),
  book: (p) => site.book(page, p),
  track: (p) => site.track(page, p),
  cancel: (p) => site.cancel(page, p),
};

await refreshState();
log("Porter robot started:", state, note);
for (;;) {
  try {
    if (Date.now() - lastCheck > 5 * 60000 && state !== "awaiting_otp") await refreshState();   // still signed in?
    const { job } = await call({ bot: "claim", state, wallet, note });
    if (!job) { await new Promise((r) => setTimeout(r, 2000)); continue; }
    log("job", job.action, job.order_id || "");
    try {
      if (state !== "ready" && !job.action.startsWith("sign")) throw new Error("The Porter robot is signed out. Sign in again from Admin → Food delivery.");
      const result = await HANDLERS[job.action](job.payload || {});
      await call({ bot: "done", job_id: job.id, result });
    } catch (e) {
      log("job failed", job.action, e.message);
      if (/sign(ed)? ?out|log ?in/i.test(e.message) && !job.action.startsWith("sign")) state = "signed_out";
      await call({ bot: "done", job_id: job.id, error: String(e.message || e).slice(0, 280) });
      await page.screenshot({ path: `${process.env.PROFILE_DIR || "."}/last-error.png` }).catch(() => {});
    }
  } catch (e) { log("loop", e.message); await new Promise((r) => setTimeout(r, 5000)); }
}
