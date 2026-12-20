// White-label Growth Plan attendance & salary module, mountable anywhere (interns portal, a client's own site via embed.html).
// Uses the same staff.js screens as the Growth Plan app, without the Growth Plan header, menu or branding.
import { sb, q } from "./sb.js";
import { registerStaff } from "./staff.js";
import { esc } from "./ui.js";

export async function mountAttendance(el, bizId, { title = "Attendance", tabs = true } = {}) {
  const [biz] = await q(sb.from("businesses").select("*").eq("id", bizId));
  if (!biz) { el.innerHTML = `<div class="card empty">You don't have access to this attendance module.</div>`; return; }
  const VIEWS = {}, after = {};
  let cur = "staff";
  const head = (t, p, actions = "") => `<div class="page-head"><div><h1 style="font-size:22px">${t === "Staff & attendance" ? esc(title) : t}</h1>${p ? `<p>${p}</p>` : ""}</div><div class="row">${actions}</div></div>`;
  const kpi = (label, value, sub = "") => `<div class="card kpi"><div class="label">${label}</div><div class="value num">${value}</div><div class="sub">${sub}</div></div>`;
  const render = async () => {
    el.innerHTML = `${tabs ? `<div class="seg" role="group" aria-label="Attendance or salary" style="margin-bottom:12px">${[["staff", "Attendance"], ["salary", "Salary / stipend"]].map(([k, l]) => `<button type="button" data-emb="${k}" aria-pressed="${cur === k}">${l}</button>`).join("")}</div>` : ""}<div id="emb-body">${VIEWS[cur]()}</div>`;
    el.querySelectorAll("[data-emb]").forEach((b) => (b.onclick = () => { cur = b.dataset.emb; render(); }));
    await after[cur]();
  };
  const api = { VIEWS, after, head, kpi, can: () => true, hasMod: () => true, reload: render, render, softRender: render,
    ctx: () => ({ D: { biz, me: { role: "owner" } }, BID: bizId, canWrite: true }), isRoute: (r) => cur === r };
  registerStaff(api);
  await render();
  return { show: (r) => { cur = r; return render(); } };
}
