// 프로그램이 CRM 화면 위에 띄우는 알림·입력창에서만 쓴다.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("starCrm", {
  isDesktopApp: true,
  retry: (to) => ipcRenderer.send("retry", String(to || "")),
  overlay: (kind, value) => ipcRenderer.send("overlay", String(kind), String(value || "")),
  updateNow: () => ipcRenderer.send("update-now"),
  updateLater: () => ipcRenderer.send("update-later"),
});
