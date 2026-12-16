// Helper for mapping Porter's screens: opens the signed-in profile and prints every field and button on the page
// you navigate to (nothing is clicked or booked). Usage: HEADLESS=0 node map.mjs [url]
import { chromium } from "playwright";
const ctx = await chromium.launchPersistentContext(process.env.PROFILE_DIR || "./profile", { headless: process.env.HEADLESS !== "0" });
const page = ctx.pages()[0] || await ctx.newPage();
await page.goto(process.argv[2] || "https://pfe.porter.in", { waitUntil: "networkidle" });
const els = await page.$$eval("input, select, textarea, button, a[href], [role=button], [role=tab]", (xs) => xs.map((e) => ({
  tag: e.tagName.toLowerCase(), type: e.type || "", name: e.name || "", id: e.id || "", ph: e.placeholder || "",
  text: (e.innerText || e.value || e.getAttribute("aria-label") || "").trim().slice(0, 60), href: e.getAttribute("href") || "" })));
console.log(page.url()); console.table(els);
await ctx.close();
