// Razorpay online payment for a pending Branditude payment (UPI, cards, netbanking, wallets).
// The razorpay edge function creates the order and verifies the signature; the payment is then confirmed automatically.
export const rzpOn = (settings) => !!settings?.razorpay?.enabled;

let loading = null;
const loadScript = () => (window.Razorpay ? Promise.resolve() : (loading ||= new Promise((res, rej) => {
  const s = document.createElement("script"); s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.onload = res; s.onerror = () => { loading = null; rej(new Error("Couldn't load the payment window. Check your internet and try again.")); }; document.head.append(s);
})));

async function call(sb, body) {
  const { data, error } = await sb.functions.invoke("razorpay", { body });
  if (error) { let m = error.message, pc = null; try { const j = await error.context.json(); m = j.error || m; pc = j.partner_contact || null; } catch {} const e = new Error(m); e.partner = pc; throw e; }
  return data;
}

// Clients of a partner (e.g. MY OWN SERVICES) pay into the partner's own account. When that isn't switched on yet,
// the server says so and the client is shown how to reach the partner (no fallback to another account).
const escH = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function partnerBox(pc) {
  return new Promise((resolve) => {
    const d = document.createElement("div");
    d.className = "modal-back"; d.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px";
    const ph = String(pc.phone || "").replace(/\D/g, "");
    d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" style="max-width:420px;background:#fff;border-radius:14px;padding:20px">
      <h2 style="margin-top:0">Please contact ${escH(pc.name)} to pay</h2>
      <p>Your account is with <b>${escH(pc.name)}</b>, so payments go to them. They'll help you pay, and your order will wait until then.</p>
      ${pc.upi_id ? `<p class="small">UPI: <b>${escH(pc.upi_id)}</b></p>` : ""}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        ${ph ? `<a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/${ph}">WhatsApp ${escH(pc.name)}</a><a class="btn" href="tel:+${ph}">Call</a>` : ""}
        <button class="btn ghost" data-x>Close</button></div></div>`;
    d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-x]")) { d.remove(); resolve("partner"); } });
    document.body.appendChild(d);
  });
}

// Resolves "paid" or "closed" (customer closed the window). Throws with a readable message on failure.
export async function payOnline(sb, paymentId) {
  let o;
  try { [o] = await Promise.all([call(sb, { action: "order", payment_id: paymentId }), loadScript()]); }
  catch (e) { if (e.partner) return partnerBox(e.partner); throw e; }
  return new Promise((resolve, reject) => {
    const rz = new window.Razorpay({
      key: o.key_id, order_id: o.order_id, amount: o.amount, currency: o.currency, name: o.name, description: o.description, prefill: o.prefill,
      theme: { color: "#f07a1a" },
      handler: async (r) => { try { await call(sb, { action: "verify", payment_id: paymentId, ...r }); resolve("paid"); } catch (e) { reject(e); } },
      modal: { ondismiss: () => resolve("closed") },
    });
    rz.on("payment.failed", (r) => reject(new Error(r?.error?.description || "The payment didn't go through. No money was taken, or it will be refunded.")));
    rz.open();
  });
}
