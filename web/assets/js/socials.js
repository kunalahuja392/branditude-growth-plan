// Social links shown on the review QR page ("Follow us") and edited in Business profile.
import { esc } from "./ui.js";

const I = (d, extra = "") => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;
export const SOCIALS = [
  { key: "instagram", label: "Instagram", color: "#d6249f", ph: "https://www.instagram.com/yourpage", host: /instagram\.com/,
    icon: I('<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6" fill="currentColor"/>') },
  { key: "facebook", label: "Facebook", color: "#1877f2", ph: "https://www.facebook.com/yourpage", host: /facebook\.com|fb\.com|fb\.me/,
    icon: I('<path d="M16 3h-2.5A4.5 4.5 0 0 0 9 7.5V10H7v4h2v7h4v-7h3l1-4h-4V7.5a.5.5 0 0 1 .5-.5H16z"/>') },
  { key: "youtube", label: "YouTube", color: "#ff0000", ph: "https://www.youtube.com/@yourchannel", host: /youtube\.com|youtu\.be/,
    icon: I('<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/>') },
  { key: "x", label: "X (Twitter)", color: "#111", ph: "https://x.com/yourhandle", host: /x\.com|twitter\.com/, icon: I('<path d="M4 4l16 16M20 4L4 20"/>') },
  { key: "linkedin", label: "LinkedIn", color: "#0a66c2", ph: "https://www.linkedin.com/company/…", host: /linkedin\.com/,
    icon: I('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/>') },
  { key: "zomato", label: "Zomato", color: "#e23744", ph: "https://www.zomato.com/…", host: /zomato\.com|zoma\.to/, icon: I('<path d="M5 7h10l-9 10h11"/>') },
  { key: "swiggy", label: "Swiggy", color: "#fc8019", ph: "https://www.swiggy.com/…", host: /swiggy\.com/, icon: I('<path d="M12 21s-6-6.2-6-11a6 6 0 0 1 12 0c0 4.8-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>') },
  { key: "website", label: "Website", color: "#334155", ph: "https://yourwebsite.com", host: /./,
    icon: I('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>') },
];
const WA_ICON = I('<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z" fill="currentColor" stroke-width="1"/>');

export const cleanUrl = (u) => { u = String(u || "").trim(); if (!u) return ""; if (!/^https?:\/\//i.test(u)) u = "https://" + u.replace(/^\/+/, ""); try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
export const waLink = (s) => { const n = String(s?.whatsapp || "").replace(/\D/g, ""); return n.length >= 10 ? `https://wa.me/${n}${s.whatsapp_text ? `?text=${encodeURIComponent(s.whatsapp_text)}` : ""}` : ""; };

// "Follow us" block for the public pages
export function socialStrip(s, bizName = "") {
  s = s || {}; const links = SOCIALS.filter((x) => cleanUrl(s[x.key])), wa = waLink(s);
  if (!links.length && !wa) return "";
  return `<div class="soc"><p class="soc-h">Stay connected with ${esc(bizName || "us")}</p>
    ${wa ? `<a class="soc-wa" href="${esc(wa)}" target="_blank" rel="noopener">${WA_ICON}<span>Message us on WhatsApp</span></a>` : ""}
    ${links.length ? `<div class="soc-row">${links.map((x) => `<a class="soc-b" href="${esc(cleanUrl(s[x.key]))}" target="_blank" rel="noopener" style="--c:${x.color}" aria-label="${esc(x.label)}">${x.icon}<span>${x.key === "x" ? "X" : x.label}</span></a>`).join("")}</div>` : ""}</div>`;
}
export const SOCIAL_CSS = `.soc{width:100%;max-width:440px;margin:14px auto 0;text-align:center}
.soc-h{margin:0 0 10px;font-size:13px;font-weight:600;color:#6b6457}
.soc-wa{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;box-sizing:border-box;padding:13px 16px;border-radius:14px;background:#1fae5b;color:#fff;font-weight:700;font-size:15px;text-decoration:none;margin-bottom:10px}
.soc-wa:focus-visible,.soc-b:focus-visible{outline:3px solid #1d2433;outline-offset:2px}
.soc-row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.soc-b{display:inline-flex;align-items:center;gap:7px;padding:10px 14px;border-radius:999px;background:#fff;border:1.5px solid color-mix(in srgb,var(--c) 35%,#fff);color:var(--c);font-weight:700;font-size:14px;text-decoration:none}
.soc-b span{color:#1d2433}`;
