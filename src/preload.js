// 오프라인 안내 화면의 "다시 연결" 버튼에서만 쓴다.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("starCrm", {
  retry: (to) => ipcRenderer.send("retry", to),
  isDesktopApp: true,
});
