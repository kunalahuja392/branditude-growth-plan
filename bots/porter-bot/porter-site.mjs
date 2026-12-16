// Everything that depends on Porter Enterprise's screens lives here, so a Porter redesign means editing only this file.
// Sign-in is mapped from pfe.porter.in/login (17 Dec 2026: email box + "Continue", then a code).
// The booking screens are mapped once the Branditude Porter Enterprise account is active: run `node map.mjs` (signed in)
// to print the booking form's fields, then fill in the BOOKING section below. Until then quote/book say so clearly,
// and fd-delivery simply skips Porter and uses the other partners.
export const BASE = "https://pfe.porter.in";

const signedInUrl = (u) => u.startsWith(BASE) && !/\/login/.test(u);

export async function status(page) {
  if (!page.url().startsWith(BASE)) await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  return { signedIn: signedInUrl(page.url()), note: "" };
}

export async function signinStart(page, login) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  if (signedInUrl(page.url())) return { signedIn: true, message: "Already signed in" };
  await page.locator("input[type=text], input[type=email]").first().fill(login);
  await page.locator("button[type=submit]").first().click();
  await page.waitForTimeout(2500);
  if (await page.locator("input[type=password]").count()) throw new Error("Porter asked for a password, not a code. Turn on code sign-in for this account with Porter, or use an account that signs in with a code.");
  const err = (await page.locator("[role=alert], .error, .MuiFormHelperText-root.Mui-error").allInnerTexts().catch(() => [])).join(" ").trim();
  if (err) throw new Error("Porter: " + err.slice(0, 200));
  return { signedIn: false, message: "Porter sent a code to the account's email/phone. Enter it in Admin." };
}

export async function signinCode(page, code) {
  const boxes = page.locator("input[autocomplete=one-time-code], input[inputmode=numeric], input[type=tel], input[type=number], input[type=text]");
  const n = await boxes.count();
  if (n === 0) throw new Error("Porter's code box wasn't found. Start the sign-in again.");
  if (n >= code.length && n <= 8) { for (let i = 0; i < code.length; i++) await boxes.nth(i).fill(code[i]); }   // one box per digit
  else await boxes.first().fill(code);
  const btn = page.locator("button[type=submit]"); if (await btn.count()) await btn.first().click();
  await page.waitForURL((u) => signedInUrl(String(u)), { timeout: 20000 }).catch(() => {});
  if (!signedInUrl(page.url())) throw new Error("Porter didn't accept the code. Start the sign-in again.");
  return { signedIn: true, message: "Signed in" };
}

export async function signout(page) {
  await page.context().clearCookies();
  await page.goto(`${BASE}/login`).catch(() => {});
}

// ---------------- BOOKING (to be mapped on the live account) ----------------
const NOT_MAPPED = "Porter booking screens aren't mapped yet (waiting for the Porter Enterprise account).";
export async function quote(page, trip) { throw new Error(NOT_MAPPED); }          // → { fare, eta_min }
export async function book(page, trip) { throw new Error(NOT_MAPPED); }           // → { trip_id, fare, tracking_url, status }
export async function track(page, { trip_id }) { throw new Error(NOT_MAPPED); }   // → { status, rider_name, rider_phone, tracking_url, fare }
export async function cancel(page, { trip_id }) { throw new Error(NOT_MAPPED); }  // → { cancelled: true }
