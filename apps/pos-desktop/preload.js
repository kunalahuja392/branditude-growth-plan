// Tells the POS page it is running inside the Windows app (so it hides the Chrome-only setup tips).
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bgpDesktop", {
  isDesktop: true,
  version: process.env.npm_package_version || "1",
  forgetPrinter: (kind) => ipcRenderer.invoke("forget-printer", kind),
});
