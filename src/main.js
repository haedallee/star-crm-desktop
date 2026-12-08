// 스타리뷰 CRM PC 프로그램
// CRM 웹사이트를 독립 창으로 띄운다. 사이트를 고치면 여기에도 바로 반영되고,
// 프로그램 자체의 새 버전은 GitHub 릴리스에서 자동으로 받아 둔 뒤 화면 위 알림으로 알려 준다.
const { app, BrowserWindow, Menu, Tray, shell, dialog, ipcMain, clipboard, globalShortcut, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const { overlayScript, bannerScript, removeBannerScript } = require("./inject");

// 개발할 때만 STAR_CRM_URL로 다른 주소를 띄워 볼 수 있다(설치본은 항상 실제 CRM).
const CRM_URL = (!app.isPackaged && process.env.STAR_CRM_URL) || "https://crm.starreview.co.kr";
const CRM_HOST = new URL(CRM_URL).host;
const APP_NAME = "스타리뷰 CRM";
const SUMMON_KEY = "CommandOrControl+Alt+C"; // 어디서든 CRM 창 불러오기
const mac = process.platform === "darwin";

const PAGES = [
  { path: "/", label: "홈" },
  { path: "/companies", label: "업체DB" },
  { path: "/clients", label: "업체관리" },
  { path: "/contracts", label: "계약관리" },
  { path: "/tasks", label: "업무시트" },
  { path: "/accounts", label: "업체 계정" },
  { path: "/money", label: "받을 돈" },
  { path: "/staff", label: "직원 계정" },
];

let mainWin = null;
let tray = null;
let quitting = false;
let pendingUpdate = !app.isPackaged && process.env.SR_TEST_UPDATE ? { version: process.env.SR_TEST_UPDATE } : null; // 받아 둔 새 버전 정보
let manualUpdateCheck = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMain);
}
app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("kr.co.starreview.crm");

// ---- 저장해 두는 값 ----
const file = (n) => path.join(app.getPath("userData"), n);
const readJson = (n, d) => {
  try {
    return { ...d, ...JSON.parse(fs.readFileSync(file(n), "utf8")) };
  } catch {
    return d;
  }
};
const writeJson = (n, v) => {
  try {
    fs.writeFileSync(file(n), JSON.stringify(v));
  } catch {}
};
let settings = readJson("settings.json", { keepInTray: false, alwaysOnTop: false });
const saveSettings = () => writeJson("settings.json", settings);

const isCrm = (url) => {
  try {
    return new URL(url).host === CRM_HOST;
  } catch {
    return false;
  }
};
const focused = () => BrowserWindow.getFocusedWindow() || mainWin;
const allWins = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());

// ---- 창 ----
function createWindow(url = CRM_URL, isMain = true) {
  const s = isMain ? readJson("window.json", { width: 1360, height: 860, zoom: 0 }) : { width: 1200, height: 820, zoom: 0 };
  const win = new BrowserWindow({
    x: isMain ? s.x : undefined,
    y: isMain ? s.y : undefined,
    width: s.width || 1360,
    height: s.height || 860,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: "#f7f6f3",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    alwaysOnTop: settings.alwaysOnTop,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (isMain && s.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  const wc = win.webContents;
  wc.on("did-finish-load", () => {
    if (isMain) wc.setZoomLevel(s.zoom || 0);
    if (pendingUpdate) wc.executeJavaScript(bannerScript(pendingUpdate.version)).catch(() => {});
  });

  wc.setWindowOpenHandler(({ url: u }) => {
    if (isCrm(u)) createWindow(u, false); // CRM 안의 "새 탭" 링크는 새 창으로
    else if (/^https?:|^mailto:|^tel:/.test(u)) shell.openExternal(u);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, u) => {
    if (!isCrm(u) && !u.startsWith("file:")) {
      e.preventDefault();
      shell.openExternal(u);
    }
  });
  wc.on("did-fail-load", (_e, code, _d, u, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    win.loadFile(path.join(__dirname, "offline.html"), { query: { to: isCrm(u) ? u : CRM_URL } });
  });
  wc.on("found-in-page", (_e, r) => {
    if (r.finalUpdate) wc.executeJavaScript(`window.__srFindCount && window.__srFindCount(${r.activeMatchOrdinal}, ${r.matches})`).catch(() => {});
  });

  wc.on("context-menu", (_e, p) => {
    const items = [];
    if (p.linkURL && isCrm(p.linkURL)) items.push({ label: "새 창으로 열기", click: () => createWindow(p.linkURL, false) });
    if (p.linkURL) items.push({ label: "링크 주소 복사", click: () => clipboard.writeText(p.linkURL) }, { type: "separator" });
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
        { label: "새로고침", click: () => wc.reload() },
        { label: "이 화면 링크 복사", click: () => copyLink(win) }
      );
    }
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    win.setTitle(title || APP_NAME);
  });

  if (isMain) {
    mainWin = win;
    const save = () => {
      if (win.isDestroyed()) return;
      writeJson("window.json", { ...win.getNormalBounds(), maximized: win.isMaximized(), zoom: wc.getZoomLevel() });
    };
    ["resize", "move"].forEach((ev) => win.on(ev, save));
    wc.on("zoom-changed", () => setTimeout(save, 50));
    win.on("close", (e) => {
      save();
      if (settings.keepInTray && !quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    win.on("closed", () => (mainWin = null));
  }
  win.loadURL(url);
  return win;
}

function showMain() {
  if (!mainWin) return createWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}
function go(p) {
  const w = focused();
  if (!w) return createWindow(CRM_URL + p);
  w.show();
  w.webContents.loadURL(CRM_URL + p);
}
function copyLink(w) {
  const u = w && w.webContents.getURL();
  clipboard.writeText(isCrm(u) ? u : CRM_URL);
}
function overlay(kind) {
  const w = focused();
  if (!w) return;
  w.show();
  w.focus();
  w.webContents.executeJavaScript(overlayScript(kind)).catch(() => {});
}

// 화면 위에 띄운 입력창에서 오는 값
ipcMain.on("overlay", (e, kind, value) => {
  const wc = e.sender;
  const v = String(value || "").trim();
  if (kind === "search") {
    if (v) wc.loadURL(`${CRM_URL}/clients?q=${encodeURIComponent(v)}`);
  } else if (kind === "find") {
    if (v) wc.findInPage(v.slice(0, 200), { findNext: true });
    else wc.stopFindInPage("clearSelection");
  } else if (kind === "find-prev") {
    if (v) wc.findInPage(v.slice(0, 200), { forward: false, findNext: true });
  } else if (kind === "find-close") {
    wc.stopFindInPage("clearSelection");
  }
});
ipcMain.on("retry", (e, to) => e.sender.loadURL(isCrm(to) ? to : CRM_URL));
ipcMain.on("update-now", () => installUpdate());
ipcMain.on("update-later", () => {
  allWins().forEach((w) => w.webContents.executeJavaScript(removeBannerScript).catch(() => {}));
});

// ---- 메뉴 ----
function buildMenu() {
  const zoom = (d) => () => {
    const wc = focused() && focused().webContents;
    if (wc) wc.setZoomLevel(d === 0 ? 0 : wc.getZoomLevel() + d);
  };
  const onWc = (fn) => () => focused() && fn(focused().webContents, focused());
  const template = [
    ...(mac ? [{ label: APP_NAME, submenu: [{ role: "about", label: `${APP_NAME} 정보` }, { type: "separator" }, { role: "hide", label: "가리기" }, { role: "quit", label: "종료" }] }] : []),
    {
      label: "바로가기",
      submenu: [
        { label: "업체 빠른 검색…", accelerator: "CmdOrCtrl+K", click: () => overlay("search") },
        { type: "separator" },
        ...PAGES.map((p, i) => ({ label: p.label, accelerator: `CmdOrCtrl+${i + 1}`, click: () => go(p.path) })),
        { type: "separator" },
        { label: "인플루언서 관리자 열기", click: onWc((wc) => wc.executeJavaScript(`(document.querySelector('a[href*="inf"][target=_blank]')||{}).href||""`).then((u) => u && shell.openExternal(u))) },
      ],
    },
    // 맥은 편집 메뉴가 있어야 Cmd+C/V가 동작한다
    ...(mac ? [{ label: "편집", submenu: [{ role: "undo", label: "실행 취소" }, { role: "redo", label: "다시 실행" }, { type: "separator" }, { role: "cut", label: "잘라내기" }, { role: "copy", label: "복사" }, { role: "paste", label: "붙여넣기" }, { role: "selectAll", label: "모두 선택" }] }] : []),
    {
      label: "화면",
      submenu: [
        { label: "새로고침", accelerator: "F5", click: onWc((wc) => wc.reload()) },
        { label: "새로고침", accelerator: "CmdOrCtrl+R", visible: false, click: onWc((wc) => wc.reload()) },
        { label: "뒤로", accelerator: mac ? "Cmd+[" : "Alt+Left", click: onWc((wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack()) },
        { label: "앞으로", accelerator: mac ? "Cmd+]" : "Alt+Right", click: onWc((wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward()) },
        { type: "separator" },
        { label: "화면에서 찾기…", accelerator: "CmdOrCtrl+F", click: () => overlay("find") },
        { label: "이 화면 링크 복사", accelerator: "CmdOrCtrl+Shift+C", click: onWc((_wc, w) => copyLink(w)) },
        { label: "인쇄 / PDF로 저장", accelerator: "CmdOrCtrl+P", click: onWc((wc) => wc.print()) },
        { label: "브라우저에서 열기", click: onWc((wc) => shell.openExternal(isCrm(wc.getURL()) ? wc.getURL() : CRM_URL)) },
        { type: "separator" },
        { label: "글자 크게", accelerator: "CmdOrCtrl+=", click: zoom(0.5) },
        { label: "글자 크게", accelerator: "CmdOrCtrl+Plus", visible: false, click: zoom(0.5) },
        { label: "글자 작게", accelerator: "CmdOrCtrl+-", click: zoom(-0.5) },
        { label: "글자 원래 크기", accelerator: "CmdOrCtrl+0", click: zoom(0) },
      ],
    },
    {
      label: "창",
      submenu: [
        { label: "새 창 (같은 화면)", accelerator: "CmdOrCtrl+N", click: onWc((wc) => createWindow(isCrm(wc.getURL()) ? wc.getURL() : CRM_URL, false)) },
        {
          label: "항상 맨 위에 두기",
          type: "checkbox",
          checked: settings.alwaysOnTop,
          click: (item) => {
            settings.alwaysOnTop = item.checked;
            saveSettings();
            allWins().forEach((w) => w.setAlwaysOnTop(item.checked));
          },
        },
        { role: "togglefullscreen", label: "전체 화면" },
        { role: "minimize", label: "최소화" },
        { type: "separator" },
        { role: "close", label: "창 닫기" },
        ...(mac ? [] : [{ role: "quit", label: "프로그램 종료" }]),
      ],
    },
    {
      label: "설정",
      submenu: [
        {
          label: "컴퓨터 켜면 자동으로 실행",
          type: "checkbox",
          checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
        },
        {
          label: mac ? "창을 닫아도 메뉴 막대에 남기기" : "창을 닫아도 작업 표시줄 알림 영역에 남기기",
          type: "checkbox",
          checked: settings.keepInTray,
          click: (item) => {
            settings.keepInTray = item.checked;
            saveSettings();
          },
        },
        { type: "separator" },
        { label: `어디서든 CRM 불러오기: ${mac ? "⌘⌥C" : "Ctrl+Alt+C"}`, enabled: false },
      ],
    },
    {
      label: "도움말",
      submenu: [
        pendingUpdate
          ? { label: `새 버전 ${pendingUpdate.version} 설치하고 다시 시작`, click: () => installUpdate() }
          : { label: "업데이트 확인", click: () => checkForUpdates(true) },
        { label: `현재 버전 ${app.getVersion()}`, enabled: false },
        { type: "separator" },
        { label: "단축키 보기", click: showShortcuts },
        { label: "개발자 도구", accelerator: "CmdOrCtrl+Shift+I", click: onWc((wc) => wc.toggleDevTools()) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function showShortcuts() {
  const c = mac ? "⌘" : "Ctrl+";
  dialog.showMessageBox(focused(), {
    type: "info",
    title: "단축키",
    message: "자주 쓰는 단축키",
    detail: [
      `${c}K  업체 빠른 검색`,
      `${c}1 ~ ${c}8  홈 · 업체DB · 업체관리 · 계약관리 · 업무시트 · 업체 계정 · 받을 돈 · 직원 계정`,
      `${c}F  화면에서 찾기`,
      `${c}N  지금 화면을 새 창으로`,
      `${c}Shift+C  이 화면 링크 복사 (직원에게 보내기)`,
      `${c}P  인쇄 / PDF로 저장`,
      `${mac ? "⌘⌥C" : "Ctrl+Alt+C"}  어디서든 CRM 불러오기`,
      `F5  새로고침`,
    ].join("\n"),
  });
}

// ---- 트레이(알림 영역) ----
function setupTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.png")).resize({ width: mac ? 18 : 16, height: mac ? 18 : 16 });
  tray = new Tray(img);
  tray.setToolTip(APP_NAME);
  const menu = () =>
    Menu.buildFromTemplate([
      { label: "CRM 열기", click: showMain },
      { label: "업체 빠른 검색…", click: () => overlay("search") },
      { type: "separator" },
      ...PAGES.slice(1, 5).map((p) => ({ label: p.label, click: () => (showMain(), go(p.path)) })),
      { type: "separator" },
      ...(pendingUpdate ? [{ label: `새 버전 ${pendingUpdate.version} 설치`, click: () => installUpdate() }] : []),
      { label: "종료", click: () => ((quitting = true), app.quit()) },
    ]);
  tray.on("click", showMain);
  tray.on("right-click", () => tray.popUpContextMenu(menu()));
  if (mac) tray.setContextMenu(menu());
  tray.refreshMenu = () => mac && tray.setContextMenu(menu());
}

// ---- 자동 업데이트 ----
let autoUpdater = null;
function setupUpdater() {
  if (!app.isPackaged) return;
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", (info) => {
    pendingUpdate = { version: info.version };
    buildMenu();
    tray && tray.refreshMenu();
    allWins().forEach((w) => w.webContents.executeJavaScript(bannerScript(info.version)).catch(() => {}));
    if (manualUpdateCheck) manualUpdateCheck = false;
  });
  autoUpdater.on("update-available", (info) => {
    if (manualUpdateCheck) dialog.showMessageBox(focused(), { type: "info", message: `새 버전 ${info.version}을 받는 중이에요.`, detail: "다 받으면 화면 위에 '지금 업데이트' 버튼이 떠요." });
  });
  autoUpdater.on("update-not-available", () => {
    if (manualUpdateCheck) dialog.showMessageBox(focused(), { type: "info", message: "최신 버전을 쓰고 있어요.", detail: `현재 버전 ${app.getVersion()}` });
    manualUpdateCheck = false;
  });
  autoUpdater.on("error", (err) => {
    if (manualUpdateCheck) dialog.showMessageBox(focused(), { type: "warning", message: "업데이트를 확인하지 못했어요.", detail: String((err && err.message) || err) });
    manualUpdateCheck = false;
  });
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), 60 * 60 * 1000); // 1시간마다
}
function checkForUpdates(manual) {
  if (!autoUpdater) {
    if (manual) dialog.showMessageBox(focused(), { type: "info", message: "설치된 프로그램에서만 업데이트를 확인할 수 있어요." });
    return;
  }
  if (pendingUpdate) {
    if (manual) installUpdate();
    return;
  }
  manualUpdateCheck = manual;
  autoUpdater.checkForUpdates().catch(() => {});
}
function installUpdate() {
  if (!autoUpdater || !pendingUpdate) return;
  quitting = true;
  autoUpdater.quitAndInstall(false, true);
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  setupTray();
  setupUpdater();
  if (process.platform !== "linux") {
    try {
      globalShortcut.register(SUMMON_KEY, showMain);
    } catch {}
  }
  app.on("activate", showMain);
});
app.on("before-quit", () => (quitting = true));
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => {
  if (!mac && !settings.keepInTray) app.quit();
});
