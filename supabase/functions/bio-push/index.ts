// Supabase Edge Function: biometric attendance (early access). verify_jwt is off: every call carries the device key
// made in Staff & attendance → Biometric (shown once to the owner, stored hashed).
//
// 1. JSON, for attendance software or a small connector on the school's PC:
//      POST { key, serial?, punches: [{ code: "101", at: "2026-12-16T09:04:00+05:30" }, …] }
//      (or header x-device-key instead of key)  → { received, new, attendance, unknown_codes }
// 2. eSSL / ZKTeco "ADMS" push (iclock protocol), through a relay that forwards /iclock/cdata here with ?key=…:
//      GET  ?SN=…&options=all&key=…          → handshake text
//      POST ?SN=…&table=ATTLOG&key=…  body: "PIN\tYYYY-MM-DD HH:MM:SS\tstatus\tverify…" lines (device clock = IST) → "OK: n"
//      GET  /getrequest?SN=…                   → "OK" (no commands)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-key", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const text = (b: string, s = 200) => new Response(b, { status: s, headers: { ...cors, "Content-Type": "text/plain" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function push(key: string, punches: unknown[], serial = "") {
  const { data, error } = await admin.rpc("bio_push", { p_key: key, p: punches, p_serial: serial || null });
  if (error) throw new Error(error.message);
  return data;
}

// "101\t2026-12-16 09:04:12\t0\t1\t0\t0" → { code, at } (device time is IST)
function parseAttlog(body: string) {
  const out: { code: string; at: string }[] = [];
  for (const line of body.split(/\r?\n/)) {
    const f = line.trim().split(/\t+/);
    if (f.length < 2) continue;
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(:\d{2})?)$/.exec(f[1].trim());
    if (!f[0] || !m) continue;
    out.push({ code: f[0].trim(), at: `${m[1]}T${m[2].length === 5 ? m[2] + ":00" : m[2]}+05:30` });
  }
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || req.headers.get("x-device-key") || "";
  const sn = url.searchParams.get("SN") || "";

  try {
    // ---- ADMS (iclock) ----
    if (sn) {
      if (!key) return text("Missing key", 401);
      if (url.pathname.endsWith("/getrequest") || url.pathname.endsWith("/devicecmd")) return text("OK");
      if (req.method === "GET") {
        await push(key, [], sn);   // checks the key, records the serial
        return text(`GET OPTION FROM: ${sn}\nATTLOGStamp=None\nOPERLOGStamp=9999\nATTPHOTOStamp=None\nErrorDelay=30\nDelay=10\nTransTimes=00:00;14:05\nTransInterval=1\nTransFlag=1000000000\nTimeZone=5.5\nRealtime=1\nEncrypt=0\n`);
      }
      const table = url.searchParams.get("table") || "";
      const body = await req.text();
      if (table !== "ATTLOG") return text("OK: 0");
      const punches = parseAttlog(body);
      await push(key, punches, sn);
      return text(`OK: ${punches.length}`);
    }

    // ---- JSON ----
    if (req.method !== "POST") return json({ error: "Use POST" }, 405);
    let b: Record<string, any>;
    try { b = await req.json(); } catch { return json({ error: "Send JSON" }, 400); }
    const k = String(b.key || key);
    if (!k) return json({ error: "Missing device key" }, 401);
    if (!Array.isArray(b.punches)) return json({ error: "punches must be a list of { code, at }" }, 400);
    return json(await push(k, b.punches.slice(0, 5000), String(b.serial || "")));
  } catch (e) {
    const m = String((e as Error).message);
    return sn ? text("ERROR: " + m, /key/i.test(m) ? 401 : 400) : json({ error: m }, /key/i.test(m) ? 401 : 400);
  }
});
