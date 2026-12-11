// Writes capacitor.config.json and the icon source for one restaurant's app from the workflow inputs (env IN = JSON).
import { writeFileSync, mkdirSync } from "node:fs";

const inp = JSON.parse(process.env.IN || "{}");
const appId = String(inp.app_id || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,}$/.test(appId)) throw new Error("Bad app id: " + appId);
const url = new URL(inp.store_url);
url.searchParams.set("app", "1"); // the site knows it runs inside the app (hides "install app" banners)

writeFileSync("capacitor.config.json", JSON.stringify({
  appId, appName: String(inp.app_name || "Order").slice(0, 30), webDir: "www",
  server: { url: url.href, cleartext: false, allowNavigation: ["*.branditudeglobal.com", "*.supabase.co", "*.razorpay.com", "*.cashfree.com", "porter.in", "*.porter.in"] },
  android: { backgroundColor: inp.color || "#e23744" },
  ios: { contentInset: "always", backgroundColor: inp.color || "#e23744" },
  plugins: { SplashScreen: { launchShowDuration: 800, backgroundColor: inp.color || "#e23744", showSpinner: false } },
}, null, 2));
writeFileSync("www/index.html", `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${inp.app_name}</title>
<body style="margin:0;display:grid;place-items:center;height:100vh;font-family:system-ui;background:${inp.color}"><p style="color:#fff">Opening…</p>
<script>location.replace(${JSON.stringify(url.href)})</script>`);
writeFileSync("app.json", JSON.stringify({ version: String(inp.version || "1"), appId }));

// Icon: the restaurant's logo if it downloads, otherwise a plain coloured square with the first letter
mkdirSync("assets", { recursive: true });
let ok = false;
if (inp.logo_url) {
  try { const r = await fetch(inp.logo_url); if (r.ok) { writeFileSync("assets/icon.png", Buffer.from(await r.arrayBuffer())); ok = true; } } catch { /* fall back */ }
}
if (!ok) {
  const letter = String(inp.app_name || "R").trim()[0].toUpperCase().replace(/[<&>]/g, "");
  writeFileSync("assets/icon.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${inp.color || "#e23744"}"/><text x="512" y="660" font-size="560" font-family="Arial, sans-serif" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`);
}
console.log("Prepared", appId, url.href);
