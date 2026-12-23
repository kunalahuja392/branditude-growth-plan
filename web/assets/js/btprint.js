// Receipt printers for KOTs and bills. Chosen per device (saved in this browser):
//   "none"      – no printer: bills and KOTs are saved, nothing is printed                [default until a printer is chosen]
//   "browser"   – normal print window (any printer the phone/PC can print to)
//   "bluetooth" – Bluetooth Low Energy thermal printer, straight from Chrome (Android / Windows / Mac Chrome; not iPhone)
//   "usb"       – thermal printer on a USB cable, straight from Chrome (WebUSB; remembered after reload, reconnects when plugged back in)
//   "network"   – Wi-Fi / LAN printer: added to the computer's printers by its IP, printed through the print window (silent with --kiosk-printing)
//   "rawbt"     – any Bluetooth thermal printer through the free RawBT app on Android (works with older "classic" Bluetooth printers)
// KOTs and bills are sent as plain ESC/POS text, 32 characters wide (58 mm) or 48 (80 mm).

const KEY = "bgp_printer";
const SERVICES = [0x18f0, 0xff00, 0xffe0, 0xae30, "e7810a71-73ae-499d-8c15-faa9aef0c3f2", "49535343-fe7d-4ae5-8fa9-9fafd205e455", "000018f0-0000-1000-8000-00805f9b34fb"];
let dev = null, ch = null;

export const printerCfg = () => { try { return { mode: "none", width: 32, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { mode: "none", width: 32 }; } };
export const savePrinterCfg = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };
export const bleSupported = () => !!navigator.bluetooth;
export const printerName = () => (printerCfg().mode === "usb" ? usbDev?.productName || printerCfg().usbName : dev?.name) || printerCfg().name || "";
export const usbSupported = () => !!navigator.usb;
export const usbConnected = () => !!(usbDev?.opened && usbOut);
export const bleConnected = () => !!(ch && dev?.gatt?.connected);

// ---------- ESC/POS text ----------
const ESC = 0x1b, GS = 0x1d;
const plain = (s) => String(s ?? "").replace(/₹/g, "Rs.").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/×/g, "x").replace(/→/g, "->").normalize("NFKD").replace(/[^\x0a\x20-\x7e]/g, "");
const wrap = (s, w) => { const out = []; let line = ""; for (const word of plain(s).split(" ")) { if ((line + " " + word).trim().length > w) { if (line) out.push(line); line = word.slice(0, w); } else line = (line + " " + word).trim(); } if (line) out.push(line); return out.length ? out : [""]; };
// lines: [{text, bold?, big?, center?} | {left, right, bold?} | {rule:true} | {qr: text, size?}]
export function escpos(lines, width = 32) {
  const bytes = [ESC, 0x40]; const push = (s) => { for (const c of plain(s)) bytes.push(c.charCodeAt(0)); };
  for (const l of lines) {
    if (l.rule) { push("-".repeat(width)); bytes.push(0x0a); continue; }
    if (l.qr) { // native ESC/POS QR (model 2, size 6, error level M), centred
      const d = [...new TextEncoder().encode(String(l.qr))].slice(0, 700), n = d.length + 3;
      bytes.push(ESC, 0x61, 1, GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00, GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, l.size || 6, GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31,
        GS, 0x28, 0x6b, n & 0xff, n >> 8, 0x31, 0x50, 0x30, ...d, GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, 0x0a, ESC, 0x61, 0); continue; }
    bytes.push(ESC, 0x61, l.center ? 1 : 0, ESC, 0x45, l.bold ? 1 : 0, GS, 0x21, l.big ? 0x11 : 0x00);
    const w = l.big ? Math.floor(width / 2) : width;
    if (l.raster) { const { w, h, data } = l.raster, xb = w / 8;   // GS v 0: centred bitmap (logo)
      bytes.push(ESC, 0x61, 1, GS, 0x76, 0x30, 0, xb & 0xff, xb >> 8, h & 0xff, h >> 8); for (const b of data) bytes.push(b); bytes.push(0x0a, ESC, 0x61, 0); continue; }
    if (l.raw != null) { for (const t of String(l.raw).split("\n")) { push(t.slice(0, w)); bytes.push(0x0a); } continue; }   // pre-laid-out columns
    if (l.left != null) { const r = plain(l.right ?? ""), left = wrap(l.left, w - r.length - 1); left.forEach((t, i) => { push(i === left.length - 1 ? t.padEnd(w - r.length) + r : t); bytes.push(0x0a); }); }
    else for (const t of wrap(l.text, w)) { push(t); bytes.push(0x0a); }
  }
  bytes.push(ESC, 0x45, 0, GS, 0x21, 0, ESC, 0x61, 0, 0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00); // feed + cut (printers without a cutter ignore it)
  return new Uint8Array(bytes);
}

// ---------- Bluetooth Low Energy ----------
async function findWritable(server) {
  for (const svc of await server.getPrimaryServices()) for (const c of await svc.getCharacteristics()) if (c.properties.writeWithoutResponse || c.properties.write) return c;
  throw new Error("This printer doesn't accept print jobs over Bluetooth Low Energy. Use the RawBT app instead.");
}
// Stay connected: reconnect by itself when the printer drops, after a page reload (Chrome remembers the printer), and before each print.
let retry = null, wantOn = false;
function watch(d) {
  if (d.__bgpWatch) return; d.__bgpWatch = true;
  d.addEventListener("gattserverdisconnected", () => { ch = null; schedule(1500); dispatchEvent(new CustomEvent("bgp-printer", { detail: { connected: false } })); });
}
async function link(d) {
  watch(d); dev = d;
  ch = await findWritable(await d.gatt.connect());
  savePrinterCfg({ ...printerCfg(), mode: "bluetooth", name: d.name || "Bluetooth printer", id: d.id });
  dispatchEvent(new CustomEvent("bgp-printer", { detail: { connected: true, name: d.name } }));
  return d.name || "Bluetooth printer";
}
function schedule(ms = 4000) {
  if (!wantOn || retry) return;
  retry = setTimeout(async () => { retry = null; if (dev?.gatt?.connected && ch) return;
    try { if (dev) await link(dev); else await restoreBle(); } catch { schedule(Math.min(ms * 2, 30000)); } }, ms);
}
// quick = reconnect the saved printer: the chooser lists only that printer, so it's one pick
export async function connectBle(quick = false) {
  if (!bleSupported()) throw new Error("This browser can't use Bluetooth. Use Chrome on Android or a computer, or the RawBT app.");
  wantOn = true;
  const name = printerCfg().name;
  if (!quick && window.bgpDesktop?.forgetPrinter) await window.bgpDesktop.forgetPrinter("bt").catch(() => {});   // Windows app: choosing again = new printer
  const opts = quick && name && name !== "Bluetooth printer" ? { filters: [{ name }], optionalServices: SERVICES } : { acceptAllDevices: true, optionalServices: SERVICES };
  let d;
  try { d = await navigator.bluetooth.requestDevice(opts); }
  catch (e) { if (opts.filters && e.name === "NotFoundError" && !/cancel/i.test(e.message || "")) d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES }); else throw e; }
  return link(d);
}
// Chrome can reconnect a Bluetooth printer by itself after a restart only when it can list remembered devices.
// On most computers/phones that needs one Chrome setting (see bleAutoTip). USB printers are always remembered.
export const bleAutoOk = () => !!(navigator.bluetooth?.getDevices || window.bgpDesktop);
export const isDesktopApp = () => !!window.bgpDesktop;
export const onWindows = () => /Windows/i.test(navigator.userAgent);
export const DESKTOP_URL = "https://github.com/kunalahuja392/branditude-growth-plan/releases/download/pos-desktop/Branditude-POS-Setup.exe";
// The Windows app calls this on start and every 20 s, as if the owner tapped: reconnects the saved printer with no chooser.
if (typeof window !== "undefined") window.__bgpAutoPrinter = async () => {
  const m = printerCfg().mode;
  if (m === "bluetooth" && !bleConnected()) { if (!(await restoreBle().catch(() => false)) || !bleConnected()) await connectBle(true).catch(() => {}); }
  if (m === "usb" && !usbConnected()) await restoreUsb().catch(() => {});
  return m === "bluetooth" ? bleConnected() : m === "usb" ? usbConnected() : true;
};
export const BLE_FLAG = "chrome://flags/#enable-web-bluetooth-new-permissions-backend";
// after a reload: find the printer this browser already has permission for and connect without asking again
export async function restoreBle() {
  const c = printerCfg(); if (c.mode !== "bluetooth" || !bleSupported()) return false;
  wantOn = true;
  if (dev) { if (!dev.gatt.connected || !ch) await link(dev); return true; }
  if (!navigator.bluetooth.getDevices) return false;
  const list = await navigator.bluetooth.getDevices();
  const d = list.find((x) => (c.id && x.id === c.id)) || list.find((x) => c.name && x.name === c.name) || (list.length === 1 ? list[0] : null);
  if (!d) return false;
  try { await link(d); return true; }
  catch { // the printer may be asleep: wait for it to show up, then connect
    try { if (d.watchAdvertisements) { d.addEventListener("advertisementreceived", () => link(d).catch(() => schedule()), { once: true }); await d.watchAdvertisements(); } } catch {}
    schedule(); return false; }
}
if (typeof window !== "undefined" && printerCfg().mode === "bluetooth") {
  setTimeout(() => restoreBle().catch(() => schedule()), 800);
  setInterval(() => { if (wantOn && !(dev?.gatt?.connected && ch)) schedule(500); }, 20000);   // keep-alive check
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wantOn && !(dev?.gatt?.connected && ch)) schedule(300); });
}
async function sendBle(data) {
  if (!dev) await restoreBle().catch(() => {});
  if (!dev) throw new Error("Connect the printer first (Printer → Connect).");
  if (!ch || !dev.gatt.connected) { try { ch = await findWritable(await dev.gatt.connect()); } catch (e) { schedule(); throw new Error("The printer is off or out of range. It reconnects by itself when it's back."); } }
  for (let i = 0; i < data.length; i += 180) { const part = data.slice(i, i + 180); if (ch.properties.writeWithoutResponse) await ch.writeValueWithoutResponse(part); else await ch.writeValue(part); await new Promise((r) => setTimeout(r, 25)); }
}
// ---------- USB cable (WebUSB) ----------
let usbDev = null, usbOut = null, usbIf = null;
async function usbOpen(d) {
  if (!d.opened) await d.open();
  if (!d.configuration) await d.selectConfiguration(1);
  for (const itf of d.configuration.interfaces) for (const alt of itf.alternates) {
    const ep = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
    if (ep) { try { if (!itf.claimed) await d.claimInterface(itf.interfaceNumber); } catch (e) { throw new Error("Windows is using this printer with its own driver, so Chrome can't reach it directly. Use \"Wi-Fi / LAN or Windows printer\" (print window) instead, or install the WinUSB driver for it."); }
      usbDev = d; usbOut = ep.endpointNumber; usbIf = itf.interfaceNumber;
      savePrinterCfg({ ...printerCfg(), mode: "usb", usbName: d.productName || "USB printer", usbVid: d.vendorId, usbPid: d.productId, usbSn: d.serialNumber || "" });
      dispatchEvent(new CustomEvent("bgp-printer", { detail: { connected: true, name: d.productName } })); return d.productName || "USB printer"; } }
  throw new Error("This USB device doesn't look like a printer.");
}
export async function connectUsb() {
  if (!usbSupported()) throw new Error("This browser can't use USB printers. Use Chrome on a computer or Android.");
  if (window.bgpDesktop?.forgetPrinter) await window.bgpDesktop.forgetPrinter("usb").catch(() => {});
  return usbOpen(await navigator.usb.requestDevice({ filters: [] }));
}
// after a reload or when the cable is plugged back in: Chrome remembers USB printers, so this needs no tap
export async function restoreUsb() {
  const c = printerCfg(); if (c.mode !== "usb" || !usbSupported()) return false;
  if (usbConnected()) return true;
  const list = await navigator.usb.getDevices();
  const d = list.find((x) => x.vendorId === c.usbVid && x.productId === c.usbPid && (!c.usbSn || x.serialNumber === c.usbSn)) || list.find((x) => x.vendorId === c.usbVid && x.productId === c.usbPid);
  if (!d) return false;
  await usbOpen(d); return true;
}
async function sendUsb(data) {
  if (!usbConnected() && !(await restoreUsb().catch(() => false))) throw new Error("USB printer not found. Check the cable and that the printer is on.");
  for (let i = 0; i < data.length; i += 4096) await usbDev.transferOut(usbOut, data.slice(i, i + 4096));
}
if (typeof navigator !== "undefined" && navigator.usb) {
  navigator.usb.addEventListener("disconnect", (e) => { if (e.device === usbDev) { usbDev = null; usbOut = null; dispatchEvent(new CustomEvent("bgp-printer", { detail: { connected: false } })); } });
  navigator.usb.addEventListener("connect", () => { if (printerCfg().mode === "usb") restoreUsb().catch(() => {}); });
  if (printerCfg().mode === "usb") setTimeout(() => restoreUsb().catch(() => {}), 600);
}
// ---------- RawBT (Android app) ----------
function sendRawBT(data) { let s = ""; data.forEach((b) => (s += String.fromCharCode(b))); location.href = "rawbt:base64," + btoa(s); }

// Print lines on the chosen printer. fallbackHtml() is used for the normal print window.
export async function printReceipt(lines, fallbackHtml) {
  const c = printerCfg();
  if (c.mode === "none") return { skipped: "No printer set up on this device" };
  if (c.mode === "bluetooth") { if (!bleConnected() && !dev && !(await restoreBle().catch(() => false))) return { skipped: "Bluetooth printer not connected. It reconnects by itself when it's on and nearby." }; return sendBle(escpos(lines, c.width)); }
  if (c.mode === "usb") return sendUsb(escpos(lines, c.width));
  if (c.mode === "rawbt") return sendRawBT(escpos(lines, c.width));
  return fallbackHtml();   // "browser" and "network": the computer's printer through the print window
}

// Logo for thermal printers: the image is turned into black dots (dithered) as wide as the paper allows. Cached per logo.
const rasterCache = {};
export async function logoRaster(url, width = 32) {
  const maxW = width >= 48 ? 512 : 352, key = url + "|" + maxW; if (rasterCache[key] !== undefined) return rasterCache[key];
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = no; i.src = url; });
    let w = Math.min(maxW, img.width), h = Math.round((img.height * w) / img.width); if (h > 240) { h = 240; w = Math.round((img.width * h) / img.height); }
    w = Math.max(8, Math.floor(w / 8) * 8);
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255; lum[i] = 255 - a * (255 - (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2])); lum[i] = lum[i] < 170 ? 0 : lum[i] > 248 ? 255 : lum[i] * 0.55; }   // dark = solid black, light shading = dots
    const data = new Uint8Array((w / 8) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, old = lum[i], v = old < 128 ? 0 : 255, err = old - v;
      if (v === 0) data[y * (w / 8) + (x >> 3)] |= 0x80 >> (x & 7);
      if (x + 1 < w) lum[i + 1] += (err * 7) / 16; if (y + 1 < h) { if (x > 0) lum[i + w - 1] += (err * 3) / 16; lum[i + w] += (err * 5) / 16; if (x + 1 < w) lum[i + w + 1] += err / 16; } }
    return (rasterCache[key] = { w, h, data });
  } catch { return (rasterCache[key] = null); }
}
