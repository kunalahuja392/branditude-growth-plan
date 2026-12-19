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
export async function connectBle() {
  if (!bleSupported()) throw new Error("This browser can't use Bluetooth. Use Chrome on Android or a computer, or the RawBT app.");
  wantOn = true;
  const d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  return link(d);
}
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
