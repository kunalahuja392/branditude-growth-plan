// Branditude POS for Windows.
// Opens the POS (scale.branditudeglobal.com) in its own window and keeps the receipt printer connected:
//  • Bluetooth / USB printer: chosen once, remembered on this computer, reconnected by itself after every restart
//    and whenever it comes back on, with no chooser and no tap.
//  • Windows printer (Wi-Fi / LAN / USB with a driver): KOTs and bills go straight to the default printer, no print window.
//  • Starts with Windows, one copy only.
const { app, BrowserWindow, session, dialog, shell, ipcMain } = require("electron");
const fs = require("fs"), path = require("path");

const ORIGIN = "https://scale.branditudeglobal.com";
const START = ORIGIN + "/app.html#pos";
app.commandLine.appendSwitch("enable-features", "WebBluetoothNewPermissionsBackend");   // lets the page list remembered printers
app.commandLine.appendSwitch("kiosk-printing");                                          // print window → default printer, silently

if (!app.requestSingleInstanceLock()) app.quit();

const CFG = () => path.join(app.getPath("userData"), "printer.json");
const cfg = () => { try { return JSON.parse(fs.readFileSync(CFG(), "utf8")); } catch { return {}; } };
const saveCfg = (c) => { try { fs.writeFileSync(CFG(), JSON.stringify(c)); } catch {} };
const ours = (u) => { try { return new URL(u).origin === ORIGIN; } catch { return false; } };

let win = null;

function pick(title, items) {   // items: [{label, value}]
  if (!items.length) return null;
  const r = dialog.showMessageBoxSync(win, { type: "question", title, message: title, buttons: [...items.slice(0, 10).map((i) => i.label), "Cancel"], cancelId: Math.min(items.length, 10), noLink: true });
  return r < Math.min(items.length, 10) ? items[r].value : null;
}

function setupSession(ses) {
  ses.setPermissionCheckHandler((wc, perm, origin) => ours(origin || wc?.getURL() || ""));
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc.getURL())));
  ses.setDevicePermissionHandler((d) => ours(d.origin));   // Chrome-style "remember this printer"

  // USB printer: the saved one is picked by itself; otherwise a short list
  ses.on("select-usb-device", (e, details, cb) => {
    e.preventDefault();
    const c = cfg(), list = details.deviceList || [];
    const saved = list.find((d) => c.usb && d.vendorId === c.usb.vid && d.productId === c.usb.pid);
    if (saved) return cb(saved.deviceId);
    const id = list.length === 1 ? list[0].deviceId : pick("Choose the receipt printer (USB)", list.map((d) => ({ label: d.productName || `USB ${d.vendorId}:${d.productId}`, value: d.deviceId })));
    const d = list.find((x) => x.deviceId === id);
    if (d) saveCfg({ ...c, usb: { vid: d.vendorId, pid: d.productId, name: d.productName } });
    cb(id || undefined);
  });

  // Bluetooth pairing PIN: most thermal printers use 0000
  ses.setBluetoothPairingHandler?.((details, cb) => {
    if (details.pairingKind === "providePin") return cb({ confirmed: true, pin: "0000" });
    cb({ confirmed: true });
  });
}

function setupBluetooth(wc) {
  // Chrome would show a device chooser; here the saved printer is picked by itself, or the owner picks once.
  let pending = null;
  const finish = () => {
    const p = pending; pending = null; if (!p) return;
    if (p.auto) return p.cb("");   // automatic reconnect never opens a chooser: try again later
    const id = pick("Choose the receipt printer (Bluetooth)", p.list.filter((d) => d.deviceName).map((d) => ({ label: d.deviceName, value: d.deviceId })));
    const d = p.list.find((x) => x.deviceId === id);
    if (d) saveCfg({ ...cfg(), bt: { id: d.deviceId, name: d.deviceName } });
    p.cb(id || "");
  };
  wc.on("select-bluetooth-device", (e, list, cb) => {
    e.preventDefault();
    if (!pending) pending = { auto: !!wc.__auto, t: setTimeout(finish, wc.__auto ? 9000 : 5000) };
    pending.list = list; pending.cb = cb;   // the list grows while Chrome scans
    const c = cfg();
    const saved = list.find((d) => c.bt && (d.deviceId === c.bt.id || (c.bt.name && d.deviceName === c.bt.name)));
    if (saved) { clearTimeout(pending.t); pending = null; saveCfg({ ...c, bt: { id: saved.deviceId, name: saved.deviceName } }); cb(saved.deviceId); }
  });
}

// Reconnect the saved printer: runs as if the owner tapped (needed for Bluetooth), with no chooser.
async function autoPrinter() {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents; if (!ours(wc.getURL())) return;
  const c = cfg(); if (!c.bt && !c.usb) return;
  wc.__auto = true;
  try { await wc.executeJavaScript("window.__bgpAutoPrinter ? window.__bgpAutoPrinter() : null", true); } catch {}
  wc.__auto = false;
}

function createWindow() {
  win = new BrowserWindow({ width: 1366, height: 820, show: false, autoHideMenuBar: true, title: "Branditude POS",
    webPreferences: { partition: "persist:pos", preload: path.join(__dirname, "preload.js"), contextIsolation: true, backgroundThrottling: false } });
  setupSession(win.webContents.session); setupBluetooth(win.webContents);
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.loadURL(START);

  // links to other sites open in the normal browser; bill/KOT print windows stay hidden and close after printing
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || ours(url)) return { action: "allow", overrideBrowserWindowOptions: { show: false, webPreferences: { partition: "persist:pos" } } };
    shell.openExternal(url); return { action: "deny" };
  });
  win.webContents.on("did-create-window", (child) => { setTimeout(() => { if (!child.isDestroyed()) child.close(); }, 20000); });
  win.webContents.on("will-navigate", (e, url) => { if (!ours(url) && !/accounts\.google\.com|supabase\.co|razorpay|cashfree/.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on("did-finish-load", () => setTimeout(autoPrinter, 2500));
  win.webContents.on("render-process-gone", () => setTimeout(() => win && !win.isDestroyed() && win.reload(), 2000));
  win.on("closed", () => (win = null));
}

ipcMain.handle("forget-printer", (e, kind) => { const c = cfg(); if (kind) delete c[kind]; else { delete c.bt; delete c.usb; } saveCfg(c); return true; });

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  try { app.setLoginItemSettings({ openAtLogin: true }); } catch {}
  createWindow();
  setInterval(autoPrinter, 20000);   // keep-alive: printer off/on, out of range, cable out/in
});
app.on("window-all-closed", () => app.quit());
