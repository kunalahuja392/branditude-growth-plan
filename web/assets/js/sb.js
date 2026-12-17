import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// Tests can inject a fake client via window.__BGP_FAKE_SB__
export const sb = window.__BGP_FAKE_SB__ || createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
// Sign out that always works. After a tab sits open for hours the saved sign-in can expire or the
// auth lock can hang, and sb.auth.signOut() then errors or never finishes, so the button seemed dead.
// We try the server sign-out for up to 3 seconds, then clear the saved session ourselves either way.
export async function logout() {
  try { await Promise.race([sb.auth.signOut(), new Promise((r) => setTimeout(r, 3000))]); } catch {}
  try { await Promise.race([sb.auth.signOut({ scope: "local" }), new Promise((r) => setTimeout(r, 1000))]); } catch {}
  try { for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token/.test(k)) localStorage.removeItem(k); } catch {}
}
export const configured = !!window.__BGP_FAKE_SB__ || !SUPABASE_URL.includes("YOUR-PROJECT");

// Unwrap { data, error } and throw a readable error
export async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(friendly(error));
  return data;
}
export function friendly(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/JWT|token/i.test(m)) return "Your session has expired. Please sign in again.";
  if (/violates row-level security|permission denied/i.test(m)) return "You don't have permission to do that.";
  if (/duplicate key/i.test(m)) return "That already exists.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Can't reach the server. Check your internet connection.";
  if (/rate limit/i.test(m)) return "Too many sign-ups in the last hour. Please try again in a little while, or WhatsApp us and we'll set up your account.";
  return m;
}
