// Business logo: upload (resized to a 512 px square-ish PNG/JPEG), save to businesses.logo_url via biz_set_logo.
// Used by Super admin → Businesses and by the owner's Business profile. Shown on the feedback page, loyalty card and QR menu.
import { sb, q } from "./sb.js";
import { esc, toast } from "./ui.js";

async function shrink(file) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That file isn't an image")); i.src = URL.createObjectURL(file); });
  const s = Math.min(1, 512 / Math.max(img.width, img.height)), w = Math.round(img.width * s), h = Math.round(img.height * s);
  const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(img, 0, 0, w, h);
  const png = /png|webp/i.test(file.type);   // keep transparency for PNG/WebP logos
  return await new Promise((ok) => c.toBlob(ok, png ? "image/png" : "image/jpeg", 0.9));
}

export function logoField(el, bizId, url, onChange) {
  const paint = (u) => {
    el.innerHTML = `<div class="row" style="gap:14px;align-items:center">
      <div style="width:72px;height:72px;border-radius:50%;background:#fff;border:1px solid var(--line);display:grid;place-items:center;overflow:hidden;flex:none">${u ? `<img src="${esc(u)}" alt="Logo" style="width:100%;height:100%;object-fit:cover">` : `<span class="small muted">No logo</span>`}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn sm" style="cursor:pointer">${u ? "Change logo" : "Upload logo"}<input type="file" accept="image/png,image/jpeg,image/webp" hidden></label>${u ? `<button type="button" class="btn sm ghost" data-logo-del>Remove</button>` : ""}</div></div>
      <p class="small muted" style="margin:6px 0 0">Square PNG or JPG works best. Shown on the feedback page, loyalty card and QR menu.</p>`;
    el.querySelector("input[type=file]").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const blob = await shrink(f), ext = blob.type === "image/png" ? "png" : "jpg", path = `${bizId}/logo-${Date.now()}.${ext}`;
        const { error } = await sb.storage.from("logos").upload(path, blob, { contentType: blob.type, upsert: false }); if (error) throw error;
        const pub = sb.storage.from("logos").getPublicUrl(path).data.publicUrl;
        await q(sb.rpc("biz_set_logo", { p_business: bizId, p_url: pub })); toast("Logo saved"); paint(pub); onChange?.(pub);
      } catch (err) { toast(err.message || "Couldn't upload the logo", "error"); }
    };
    const del = el.querySelector("[data-logo-del]"); if (del) del.onclick = async () => { try { await q(sb.rpc("biz_set_logo", { p_business: bizId, p_url: "" })); toast("Logo removed"); paint(""); onChange?.(""); } catch (err) { toast(err.message, "error"); } };
  };
  paint(url || "");
}
