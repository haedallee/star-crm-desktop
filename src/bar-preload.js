// 제목 표시줄(프로그램 자체 화면)에서만 쓴다.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bar", {
  platform: process.platform,
  send: (action) => ipcRenderer.send("bar", String(action)),
  onState: (fn) => ipcRenderer.on("bar-state", (_e, s) => fn(s)),
});
