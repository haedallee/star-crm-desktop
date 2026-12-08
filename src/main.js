// 스타리뷰 CRM PC 프로그램
// CRM 웹사이트를 독립 창으로 띄운다. 사이트를 고치면 여기에도 바로 반영되고,
// 프로그램 자체의 새 버전은 GitHub 릴리스에서 자동으로 받아 설치한다.
const { app, BrowserWindow, Menu, shell, dialog, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

const CRM_URL = "https://crm.starreview.co.kr";
const CRM_HOST = new URL(CRM_URL).host;
const APP_NAME = "스타리뷰 CRM";

let win = null;
let manualUpdateCheck = false;

// 같은 PC에서 두 번 실행하면 새 창 대신 기존 창을 앞으로
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("kr.co.starreview.crm");

// ---- 창 크기·위치·확대 비율 기억 ----
const stateFile = () => path.join(app.getPath("userData"), "window.json");
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf8"));
  } catch {
    return { width: 1360, height: 860, zoom: 0 };
  }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  const state = { ...b, maximized: win.isMaximized(), zoom: win.webContents.getZoomLevel() };
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(state));
  } catch {}
}

const isCrm = (url) => {
  try {
    return new URL(url).host === CRM_HOST;
  } catch {
    return false;
  }
};

function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    x: s.x,
    y: s.y,
    width: s.width || 1360,
    height: s.height || 860,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: "#f7f6f3",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (s.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  const wc = win.webContents;
  wc.on("did-finish-load", () => wc.setZoomLevel(s.zoom || 0));

  // CRM 밖으로 나가는 링크(인플루언서 사이트 등)는 평소 쓰는 브라우저로 연다
  wc.setWindowOpenHandler(({ url }) => {
    if (isCrm(url)) {
      wc.loadURL(url);
    } else if (/^https?:|^mailto:|^tel:/.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (!isCrm(url) && !url.startsWith("file:")) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  // 인터넷이 끊기면 안내 화면
  wc.on("did-fail-load", (_e, code, _desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3: 사용자가 이동을 취소함
    win.loadFile(path.join(__dirname, "offline.html"), { query: { to: isCrm(url) ? url : CRM_URL } });
  });

  // 오른쪽 클릭: 복사·붙여넣기
  wc.on("context-menu", (_e, p) => {
    const items = [];
    if (p.linkURL) {
      items.push({ label: "링크 주소 복사", click: () => require("electron").clipboard.writeText(p.linkURL) });
      items.push({ type: "separator" });
    }
    if (p.isEditable) {
      items.push(
        { label: "실행 취소", role: "undo", enabled: p.editFlags.canUndo },
        { type: "separator" },
        { label: "잘라내기", role: "cut", enabled: p.editFlags.canCut },
        { label: "복사", role: "copy", enabled: p.editFlags.canCopy },
        { label: "붙여넣기", role: "paste", enabled: p.editFlags.canPaste },
        { label: "모두 선택", role: "selectAll" }
      );
    } else if (p.selectionText) {
      items.push({ label: "복사", role: "copy" });
    } else {
      items.push(
        { label: "뒤로", enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: "새로고침", click: () => wc.reload() }
      );
    }
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  ["resize", "move", "close"].forEach((ev) => win.on(ev, saveState));
  wc.on("zoom-changed", () => setTimeout(saveState, 50));
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    win.setTitle(title && title !== APP_NAME ? `${title}` : APP_NAME);
  });
  win.on("closed", () => (win = null));

  win.loadURL(CRM_URL);
}

ipcMain.on("retry", (_e, to) => {
  if (win) win.loadURL(isCrm(to) ? to : CRM_URL);
});

// ---- 메뉴 ----
function buildMenu() {
  const go = (fn) => () => win && fn(win.webContents);
  const zoom = (d) => go((wc) => wc.setZoomLevel(d === 0 ? 0 : wc.getZoomLevel() + d));
  const mac = process.platform === "darwin";
  const template = [
    ...(mac ? [{ label: APP_NAME, submenu: [{ role: "about", label: `${APP_NAME} 정보` }, { type: "separator" }, { role: "hide", label: "가리기" }, { role: "quit", label: "종료" }] }] : []),
    {
      label: "파일",
      submenu: [
        { label: "처음 화면", accelerator: "CmdOrCtrl+H", click: go((wc) => wc.loadURL(CRM_URL)) },
        { label: "새로고침", accelerator: "F5", click: go((wc) => wc.reload()) },
        { label: "새로고침", accelerator: "CmdOrCtrl+R", visible: false, click: go((wc) => wc.reload()) },
        { label: "인쇄", accelerator: "CmdOrCtrl+P", click: go((wc) => wc.print()) },
        { type: "separator" },
        mac ? { role: "close", label: "창 닫기" } : { role: "quit", label: "종료" },
      ],
    },
    {
      label: "편집",
      submenu: [
        { role: "undo", label: "실행 취소" },
        { role: "redo", label: "다시 실행" },
        { type: "separator" },
        { role: "cut", label: "잘라내기" },
        { role: "copy", label: "복사" },
        { role: "paste", label: "붙여넣기" },
        { role: "selectAll", label: "모두 선택" },
        { type: "separator" },
        { label: "찾기", accelerator: "CmdOrCtrl+F", click: go((wc) => wc.executeJavaScript("window.find && window.find(prompt('찾을 말') || '')").catch(() => {})) },
      ],
    },
    {
      label: "보기",
      submenu: [
        { label: "글자 크게", accelerator: "CmdOrCtrl+=", click: zoom(0.5) },
        { label: "글자 크게", accelerator: "CmdOrCtrl+Plus", visible: false, click: zoom(0.5) },
        { label: "글자 작게", accelerator: "CmdOrCtrl+-", click: zoom(-0.5) },
        { label: "원래 크기", accelerator: "CmdOrCtrl+0", click: zoom(0) },
        { type: "separator" },
        { role: "togglefullscreen", label: "전체 화면" },
      ],
    },
    {
      label: "이동",
      submenu: [
        { label: "뒤로", accelerator: mac ? "Cmd+[" : "Alt+Left", click: go((wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack()) },
        { label: "앞으로", accelerator: mac ? "Cmd+]" : "Alt+Right", click: go((wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward()) },
        { type: "separator" },
        { label: "브라우저에서 열기", click: go((wc) => shell.openExternal(isCrm(wc.getURL()) ? wc.getURL() : CRM_URL)) },
      ],
    },
    {
      label: "도움말",
      submenu: [
        { label: "업데이트 확인", click: () => checkForUpdates(true) },
        { label: `버전 ${app.getVersion()}`, enabled: false },
        { type: "separator" },
        { label: "개발자 도구", accelerator: "CmdOrCtrl+Shift+I", click: go((wc) => wc.toggleDevTools()) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- 자동 업데이트 ----
let autoUpdater = null;
function setupUpdater() {
  if (!app.isPackaged) return;
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", async (info) => {
    const { response } = await dialog.showMessageBox(win, {
      type: "info",
      buttons: ["지금 다시 시작", "나중에"],
      defaultId: 0,
      cancelId: 1,
      title: "새 버전",
      message: `${APP_NAME} 새 버전(${info.version})이 준비됐어요.`,
      detail: "지금 다시 시작하면 바로 적용돼요. '나중에'를 누르면 프로그램을 닫을 때 적용돼요.",
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on("update-not-available", () => {
    if (manualUpdateCheck) dialog.showMessageBox(win, { type: "info", message: "최신 버전을 쓰고 있어요.", detail: `버전 ${app.getVersion()}` });
    manualUpdateCheck = false;
  });
  autoUpdater.on("error", (err) => {
    if (manualUpdateCheck) dialog.showMessageBox(win, { type: "warning", message: "업데이트를 확인하지 못했어요.", detail: String(err && err.message ? err.message : err) });
    manualUpdateCheck = false;
  });
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), 4 * 60 * 60 * 1000);
}
function checkForUpdates(manual) {
  if (!autoUpdater) {
    if (manual) dialog.showMessageBox(win, { type: "info", message: "설치된 프로그램에서만 업데이트를 확인할 수 있어요." });
    return;
  }
  manualUpdateCheck = manual;
  autoUpdater.checkForUpdates().catch(() => {});
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  setupUpdater();
  app.on("activate", () => {
    if (!win) createWindow();
    else win.show();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
