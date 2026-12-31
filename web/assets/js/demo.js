// Helpers for the no-login demo pages. No database, no sign-in, no messages: everything stays in the open page and is gone on reload.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (d) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: d });
const m0 = money(0), m2 = money(2);
export const inr = (n) => m0.format(Math.round(+n || 0)), inr2 = (n) => m2.format(+n || 0);
export const SHOP = "Pocket Moon Café", AREA = "Demo café";
export const mark = (t) => `<span class="fmark fm-${t}" title="${{ veg: "Veg", nonveg: "Non-veg", egg: "Egg" }[t]}"></span>`;
export const mins = (t) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? "just now" : `${m} min ago`; };

let tt;
export function toast(msg) {
  $(".toast")?.remove(); const t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.appendChild(t);
  clearTimeout(tt); tt = setTimeout(() => t.remove(), 2600);
}
export function modal(html) {
  const b = document.createElement("div"); b.className = "modal-back"; b.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  b.onclick = (e) => { if (e.target === b || e.target.closest("[data-close]")) b.remove(); };
  document.body.appendChild(b); return b;
}
// Top bar: "Demo" label, the screens you can switch between, and a restart button. views: [[key, label]…]
export function bar(views, onShow) {
  const el = document.createElement("div"); el.className = "dm-bar";
  el.innerHTML = `<span class="dm-tag">Demo</span><div class="dm-sw" role="group" aria-label="Choose a screen">${views.map(([k, l]) => `<button type="button" data-view="${k}">${l}<i hidden></i></button>`).join("")}</div><button type="button" class="dm-re" aria-label="Start again" title="Start again">↻</button>`;
  document.body.prepend(el);
  const show = (k) => {
    el.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === k));
    document.querySelectorAll(".dm-view").forEach((v) => (v.hidden = v.id !== "v-" + k));
    window.scrollTo(0, 0); onShow(k);
  };
  el.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => show(b.dataset.view)));
  $(".dm-re", el).onclick = () => location.reload();
  const badge = (k, n) => { const i = $(`[data-view="${k}"] i`, el); i.hidden = !n; i.textContent = n || ""; };
  return { show, badge };
}

// One made-up menu for the QR menu and POS demos
export const CATS = [["c1", "Coffee"], ["c2", "Snacks"], ["c3", "Meals"], ["c4", "Desserts"]];
export const MENU = [
  ["cold", "c1", "Cold coffee", 130, "veg", "🧋", "#e9dccb", "Thick and creamy, with ice cream", { best: 1, opt: 1 }],
  ["capp", "c1", "Cappuccino", 120, "veg", "☕", "#f0e2d0", "Double shot, silky foam"],
  ["lemon", "c1", "Mint lemonade", 90, "veg", "🍋", "#e6f4dc", "Fresh lemon, mint and soda"],
  ["sand", "c2", "Grilled paneer sandwich", 160, "veg", "🥪", "#fff1d6", "With green chutney and cheese", { best: 1 }],
  ["fries", "c2", "Peri peri fries", 110, "veg", "🍟", "#fde8e9", "Crispy, spicy, made to share"],
  ["momo", "c2", "Chicken momos", 150, "nonveg", "🥟", "#f3ece2", "8 pieces, steamed, red chutney"],
  ["pizza", "c3", "Farmhouse pizza", 260, "veg", "🍕", "#fde3d0", "Capsicum, corn, onion and olives", { best: 1 }],
  ["burger", "c3", "Crispy chicken burger", 190, "nonveg", "🍔", "#ffe9c9", "With slaw and house sauce"],
  ["pasta", "c3", "White sauce pasta", 210, "veg", "🍝", "#f7efdf", "Penne, mushroom and herbs"],
  ["omel", "c3", "Masala omelette", 100, "egg", "🍳", "#fff3c9", "Two eggs, onion, chilli, toast"],
  ["brown", "c4", "Brownie with ice cream", 170, "veg", "🍫", "#ead9cf", "Warm brownie, vanilla scoop"],
  ["cheese", "c4", "Blueberry cheesecake", 180, "veg", "🍰", "#e7e3f6", "Baked, chilled, one big slice"],
].map(([id, cat, name, price, type, pic, bg, desc, x = {}]) => ({ id, cat, name, price, type, pic, bg, desc, best: !!x.best, opt: !!x.opt, on: true }));
export const item = (id) => MENU.find((i) => i.id === id);
