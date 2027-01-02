// Offline harness for supabase/functions/razorpay: mocks Deno, Supabase and Razorpay's API. Test values only.
import ts from "/opt/node-tools/node_modules/typescript/lib/typescript.js";
import fs from "fs"; import crypto from "crypto";
let src = fs.readFileSync("/home/claude/bgp2/supabase/functions/razorpay/index.ts", "utf8").replace(/import \{ createClient \} from "[^"]+";/, "const { createClient } = globalThis.__stub;");
fs.writeFileSync("/tmp/rzh/fn.mjs", ts.transpileModule(src, { compilerOptions: { target: "es2022", module: "esnext" } }).outputText);
const ENV = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "x", RAZORPAY_KEY_ID: "rzp_test_BGP", RAZORPAY_KEY_SECRET: "bgp_secret", RAZORPAY_WEBHOOK_SECRET: "bgp_wh" };
const DB = {
  businesses: { B_MOS: { partner_id: "P_MOS", name: "Mos Client", email: "", phone: "" }, B_DIR: { partner_id: null, name: "Direct Shop", email: "", phone: "" }, B_OFF: { partner_id: "P_OFF", name: "Off Client" } },
  partners: { P_MOS: { id: "P_MOS", name: "MY OWN SERVICES", phone: "919800000000", upi_id: "mos@upi", enabled: true, key_id: "rzp_test_MOS", secret: "mos_secret", webhook_secret: "mos_wh" },
              P_OFF: { id: "P_OFF", name: "MY OWN SERVICES", phone: "919800000000", upi_id: "mos@upi", enabled: false, key_id: "", secret: null, webhook_secret: null } },
  payments: { PAY_M: { id: "PAY_M", business_id: "B_MOS", status: "pending", total: 143.84, description: "credits", meta: {} }, PAY_D: { id: "PAY_D", business_id: "B_DIR", status: "pending", total: 189.9, description: "credits", meta: {} }, PAY_O: { id: "PAY_O", business_id: "B_OFF", status: "pending", total: 100, description: "plan", meta: {} } },
  calls: [],
};
const q = (table) => { const f = {}; const api = { select: () => api, eq: (k, v) => { f[k] = v; return api; }, maybeSingle: async () => {
    if (table === "payments") { const p = DB.payments[f.id]; return { data: p ? { ...p, businesses: DB.businesses[p.business_id] } : null }; }
    if (table === "businesses") return { data: DB.businesses[f.id] ?? null };
    if (table === "business_members") return { data: { role: "owner" } }; return { data: null }; },
  update: (v) => ({ eq: async (k, id) => { Object.assign(DB.payments[id], v); DB.calls.push(["update", id, v]); return {}; } }) }; return api; };
globalThis.__stub = { createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "U", email: "o@x" } } }) }, from: q,
  rpc: async (fn, a) => { DB.calls.push([fn, a]);
    if (fn === "member_has_perm") return { data: true };
    if (fn === "partner_rzp_keys") return { data: DB.partners[a.p_partner] ?? null };
    if (fn === "razorpay_paid_acct") { const p = DB.payments[a.p_payment]; if ((p.meta.rzp_account || "branditude") !== a.p_account) return { error: { message: "Account does not match" } }; p.status = "confirmed"; return { data: { ok: true } }; }
    if (fn === "partner_refund") return { data: null }; return { data: null }; } }) };
let orderN = 0;
globalThis.fetch = async (url, o) => { const auth = Buffer.from(o.headers.Authorization.split(" ")[1], "base64").toString(); DB.calls.push(["razorpay", auth.split(":")[0]]);
  return { ok: true, json: async () => ({ id: "order_" + (++orderN) + "_" + auth.split(":")[0] }) }; };
let handler; globalThis.Deno = { env: { toObject: () => ENV, get: (k) => ENV[k] }, serve: (h) => (handler = h) };
await import("/tmp/rzh/fn.mjs");
const call = async (body, headers = { Authorization: "Bearer eyTEST" }, url = "https://x/functions/v1/razorpay") => { const r = await handler(new Request(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) })); return [r.status, await r.json()]; };
const hm = (s, m) => crypto.createHmac("sha256", s).update(m).digest("hex");
const out = (k, v) => console.log(k.padEnd(44), JSON.stringify(v));
// 1 MOS client order -> MOS key, MOS name
let [s1, o1] = await call({ action: "order", payment_id: "PAY_M" }); out("1 MOS client order", [s1, o1.key_id, o1.name, o1.order_id, DB.payments.PAY_M.meta.rzp_account, DB.payments.PAY_M.pay_account]);
// 2 direct shop -> Branditude key
let [s2, o2] = await call({ action: "order", payment_id: "PAY_D" }); out("2 direct shop order", [s2, o2.key_id, o2.name]);
// 3 MOS not switched on -> contact MOS, no fallback
let [s3, o3] = await call({ action: "order", payment_id: "PAY_O" }); out("3 MOS not switched on", [s3, o3.error, o3.partner_contact?.name, !!o3.key_id]);
// 4 verify with Branditude secret on MOS order -> refused; with MOS secret -> ok
let [s4] = await call({ action: "verify", payment_id: "PAY_M", razorpay_order_id: o1.order_id, razorpay_payment_id: "pay_1", razorpay_signature: hm("bgp_secret", `${o1.order_id}|pay_1`) }); out("4a verify MOS order signed by our secret", s4);
let [s5, o5] = await call({ action: "verify", payment_id: "PAY_M", razorpay_order_id: o1.order_id, razorpay_payment_id: "pay_1", razorpay_signature: hm("mos_secret", `${o1.order_id}|pay_1`) }); out("4b verify MOS order signed by MOS secret", [s5, o5, DB.payments.PAY_M.status]);
// 5 webhooks: MOS event at our webhook -> not applied; at MOS webhook with MOS secret -> applied
DB.payments.PAY_D.status = "pending";
const ev = (pid, oid) => JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_w", order_id: oid, amount: 18990, notes: { payment_id: pid } } } } });
let b = ev("PAY_D", o2.order_id);
let [s6] = await call(b, { "x-razorpay-signature": hm("mos_wh", b) }, "https://x/functions/v1/razorpay?partner=P_MOS"); out("5a direct payment via MOS webhook", [s6, DB.payments.PAY_D.status]);
let [s7] = await call(b, { "x-razorpay-signature": hm("bgp_wh", b) }); out("5b direct payment via our webhook", [s7, DB.payments.PAY_D.status]);
let [s8] = await call(b, { "x-razorpay-signature": hm("bgp_wh", b) }, "https://x/functions/v1/razorpay?partner=P_MOS"); out("5c MOS webhook with our secret", s8);
// 6 refund on MOS account
const rb = JSON.stringify({ event: "refund.processed", payload: { payment: { entity: { id: "pay_1", amount_refunded: 5000, notes: { payment_id: "PAY_M" } } } } });
let [s9, o9] = await call(rb, { "x-razorpay-signature": hm("mos_wh", rb) }, "https://x/functions/v1/razorpay?partner=P_MOS"); out("6 refund via MOS webhook", [s9, DB.calls.filter((c) => c[0] === "partner_refund").map((c) => c[1])]);
// 7 renewal for MOS client (a new pending payment) also goes to MOS
DB.payments.PAY_R = { id: "PAY_R", business_id: "B_MOS", status: "pending", total: 199, description: "renewal", meta: {} };
let [s10, o10] = await call({ action: "order", payment_id: "PAY_R" }); out("7 MOS renewal order", [s10, o10.key_id, o10.name]);
// 8 order started on our account before the client became MOS's -> re-made on MOS account
DB.payments.PAY_X = { id: "PAY_X", business_id: "B_MOS", status: "pending", total: 50, description: "old", meta: { rzp_order: "order_old", rzp_paise: 5000 } };
let [s11, o11] = await call({ action: "order", payment_id: "PAY_X" }); out("8 old order re-made on MOS account", [s11, o11.key_id, o11.order_id]);
console.log("Razorpay keys used:", DB.calls.filter((c) => c[0] === "razorpay").map((c) => c[1]).join(", "));
