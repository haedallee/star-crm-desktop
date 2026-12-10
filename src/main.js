// 스타리뷰 CRM PC 프로그램
// CRM 웹사이트를 독립 창으로 띄운다. 사이트를 고치면 여기에도 바로 반영되고,
// 프로그램 자체의 새 버전은 GitHub 릴리스에서 자동으로 받아 둔 뒤 제목 표시줄과 화면 알림으로 알려 준다.
//
// 창 구조: 기본 제목 표시줄·메뉴 줄 대신, 위쪽 40px은 프로그램 자체 제목 표시줄(bar.html),
// 그 아래는 CRM 화면이다. 윈도우의 최소화·최대화·닫기 버튼은 제목 표시줄 오른쪽에 얹는다.
const { app, BaseWindow, WebContentsView, Menu, Tray, shell, dialog, ipcMain, clipboard, globalShortcut, nativeImage, session } = require("electron");
const path = require("path");
const fs = require("fs");
const { overlayScript, bannerScript, removeBannerScript } = require("./inject");

// 개발할 때만 STAR_CRM_URL로 다른 주소를 띄워 볼 수 있다(설치본은 항상 실제 CRM).
const CRM_URL = (!app.isPackaged && process.env.STAR_CRM_URL) || "https://crm.starreview.co.kr";
const CRM_HOST = new URL(CRM_URL).host;
const APP_NAME = "스타리뷰 CRM";
const SUMMON_KEY = "CommandOrControl+Alt+C"; // 어디서든 CRM 창 불러오기
const mac = process.platform === "darwin";
const BAR_H = 40;
const BRAND = "#00463c"; // CRM 메뉴 띠와 같은 짙은 초록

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
let pendingUpdate = !app.isPackaged && process.env.SR_TEST_UPDATE ? { version: process.env.SR_TEST_UPDATE } : null;
let manualUpdateCheck = false;
let updateStatus = ""; // "checking" | "downloading" | "latest" | "error"
let downloadPercent = 0;

// 예상 못 한 오류로 오류 창이 뜨지 않게 기록만 남긴다
process.on("uncaughtException", (err) => {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "error.log"), `${new Date().toISOString()} ${(err && err.stack) || err}\n`);
  } catch {}
});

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

// ---- 창 목록 ----
const entries = new Map(); // win.id -> { win, bar, crm }
const byContents = new Map(); // webContents.id -> entry
const alive = (e) => e && !e.win.isDestroyed() && !e.crm.webContents.isDestroyed();
const focusedEntry = () => {
  const f = BaseWindow.getFocusedWindow();
  const e = (f && !f.isDestroyed() && entries.get(f.id)) || (mainWin && !mainWin.isDestroyed() && entries.get(mainWin.id));
  return alive(e) ? e : null;
};
const allEntries = () => [...entries.values()].filter(alive);
const crmWc = () => focusedEntry() && focusedEntry().crm.webContents;

function sendBarState(e) {
  if (!e || e.win.isDestroyed() || e.bar.webContents.isDestroyed() || e.crm.webContents.isDestroyed()) return;
  const wc = e.crm.webContents;
  const t = wc.getTitle();
  e.bar.webContents.send("bar-state", {
    title: t && t !== APP_NAME && !t.startsWith("http") ? t.replace(/\s*[|·-]\s*스타리뷰 CRM$/, "") : "",
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    update: pendingUpdate ? pendingUpdate.version : "",
  });
}

function layout(e) {
  if (e.win.isDestroyed()) return;
  const { width, height } = e.win.getContentBounds();
  const top = e.win.isFullScreen() ? 0 : BAR_H;
  e.bar.setBounds({ x: 0, y: 0, width, height: top });
  e.crm.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
}

function createWindow(url = CRM_URL, isMain = true) {
  const s = isMain ? readJson("window.json", { width: 1360, height: 860, zoom: 0 }) : { width: 1200, height: 820, zoom: 0 };
  const win = new BaseWindow({
    x: isMain ? s.x : undefined,
    y: isMain ? s.y : undefined,
    width: s.width || 1360,
    height: s.height || 860,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: BRAND,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    alwaysOnTop: settings.alwaysOnTop,
    show: false,
    titleBarStyle: "hidden",
    ...(mac
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarOverlay: { color: BRAND, symbolColor: "#ffffff", height: BAR_H } }),
  });
  if (!mac) win.setMenuBarVisibility(false);

  const bar = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, "bar-preload.js"), contextIsolation: true, sandbox: true },
  });
  bar.setBackgroundColor(BRAND);
  const crm = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false, // 알림 영역에 숨겨 둬도 느려지지 않게: 다시 열면 바로 반응
    },
  });
  crm.setBackgroundColor("#f1f3ef");
  win.contentView.addChildView(crm);
  win.contentView.addChildView(bar);

  // id는 창이 닫힌 뒤에는 읽을 수 없으니 미리 잡아 둔다
  const ids = { win: win.id, bar: bar.webContents.id, crm: crm.webContents.id };
  const e = { win, bar, crm };
  entries.set(ids.win, e);
  byContents.set(ids.bar, e);
  byContents.set(ids.crm, e);

  layout(e);
  ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"].forEach((ev) => win.on(ev, () => layout(e)));
  if (isMain && s.maximized) win.maximize();

  bar.webContents.loadFile(path.join(__dirname, "bar.html"));
  bar.webContents.on("did-finish-load", () => sendBarState(e));

  const wc = crm.webContents;
  let shown = false;
  const show = () => {
    if (shown) return;
    shown = true;
    win.show();
    wc.focus();
  };
  // 속도: 사진·글꼴까지 다 받을 때(did-finish-load)까지 기다리지 않고 화면 뼈대가 오면 바로 창을 띄움
  wc.once("dom-ready", show);
  wc.once("did-fail-load", show);
  setTimeout(() => !win.isDestroyed() && show(), 1500); // 느린 인터넷에서도 창은 먼저 보이게

  wc.on("did-finish-load", () => {
    if (isMain) wc.setZoomLevel(s.zoom || 0);
    if (pendingUpdate) wc.executeJavaScript(bannerScript(pendingUpdate.version)).catch(() => {});
  });
  ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"].forEach((ev) =>
    wc.on(ev, () => {
      if (win.isDestroyed()) return;
      sendBarState(e);
      const t = wc.getTitle();
      win.setTitle(t && t !== APP_NAME ? `${t} - ${APP_NAME}` : APP_NAME);
    })
  );

  wc.setWindowOpenHandler(({ url: u }) => {
    if (isCrm(u)) createWindow(u, false); // CRM 안의 "새 탭" 링크는 새 창으로
    else if (/^https?:|^mailto:|^tel:/.test(u)) shell.openExternal(u);
    return { action: "deny" };
  });
  wc.on("will-navigate", (ev, u) => {
    if (!isCrm(u) && !u.startsWith("file:")) {
      ev.preventDefault();
      shell.openExternal(u);
    }
  });
  wc.on("did-fail-load", (_ev, code, _d, u, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    wc.loadFile(path.join(__dirname, "offline.html"), { query: { to: isCrm(u) ? u : CRM_URL } });
  });
  wc.on("found-in-page", (_ev, r) => {
    if (r.finalUpdate) wc.executeJavaScript(`window.__srFindCount && window.__srFindCount(${r.activeMatchOrdinal}, ${r.matches})`).catch(() => {});
  });
  wc.on("context-menu", (_ev, p) => contextMenu(e, p));
  if (!mac) {
    wc.on("before-input-event", (ev, input) => shortcut(ev, input));
    bar.webContents.on("before-input-event", (ev, input) => shortcut(ev, input));
  }

  if (isMain) {
    mainWin = win;
    const save = () => {
      if (win.isDestroyed()) return;
      writeJson("window.json", { ...win.getNormalBounds(), maximized: win.isMaximized(), zoom: wc.isDestroyed() ? s.zoom || 0 : wc.getZoomLevel() });
    };
    ["resize", "move"].forEach((ev) => win.on(ev, save));
    wc.on("zoom-changed", () => setTimeout(() => !wc.isDestroyed() && save(), 50));
    win.on("close", (ev) => {
      save();
      if (settings.keepInTray && !quitting) {
        ev.preventDefault();
        win.hide();
      }
    });
  }
  win.on("closed", () => {
    entries.delete(ids.win);
    byContents.delete(ids.bar);
    byContents.delete(ids.crm);
    if (win === mainWin) mainWin = null;
    for (const v of [bar, crm]) {
      try {
        if (!v.webContents.isDestroyed()) v.webContents.close();
      } catch {}
    }
    if (!mac && !settings.keepInTray && entries.size === 0) app.quit();
  });

  wc.loadURL(url);
  return win;
}

function contextMenu(e, p) {
  const wc = e.crm.webContents;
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
      { label: "이 화면 링크 복사", click: () => copyLink(wc) }
    );
  }
  Menu.buildFromTemplate(items).popup({ window: e.win });
}

function showMain() {
  if (!mainWin || mainWin.isDestroyed()) return createWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  const e = entries.get(mainWin.id);
  if (e) e.crm.webContents.focus();
}
function go(p) {
  const e = focusedEntry();
  if (!e) return createWindow(CRM_URL + p);
  e.win.show();
  e.crm.webContents.loadURL(CRM_URL + p);
  e.crm.webContents.focus();
}
function copyLink(wc) {
  const u = wc && wc.getURL();
  clipboard.writeText(isCrm(u) ? u : CRM_URL);
}
function overlay(kind) {
  const e = focusedEntry();
  if (!e) return;
  e.win.show();
  e.win.focus();
  e.crm.webContents.focus();
  e.crm.webContents.executeJavaScript(overlayScript(kind)).catch(() => {});
}
function zoom(d) {
  const wc = crmWc();
  if (wc) wc.setZoomLevel(d === 0 ? 0 : wc.getZoomLevel() + d);
}
function back() {
  const wc = crmWc();
  if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
}
function forward() {
  const wc = crmWc();
  if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
}
function newWindow() {
  const wc = crmWc();
  createWindow(wc && isCrm(wc.getURL()) ? wc.getURL() : CRM_URL, false);
}

// ---- 단축키 (윈도우: 메뉴 줄이 없으니 직접 받는다. 맥은 위쪽 메뉴 막대가 처리) ----
function shortcut(ev, i) {
  if (i.type !== "keyDown") return;
  const k = i.key.toLowerCase();
  const c = i.control || i.meta;
  let run = null;
  if (c && !i.shift && !i.alt) {
    if (k === "k") run = () => overlay("search");
    else if (k === "f") run = () => overlay("find");
    else if (k === "n") run = newWindow;
    else if (k === "p") run = () => crmWc() && crmWc().print();
    else if (k === "r") run = () => crmWc() && crmWc().reload();
    else if (k === "w") run = () => focusedEntry() && focusedEntry().win.close();
    else if (k === "=" || k === "+") run = () => zoom(0.5);
    else if (k === "-") run = () => zoom(-0.5);
    else if (k === "0") run = () => zoom(0);
    else if (/^[1-8]$/.test(k)) run = () => go(PAGES[Number(k) - 1].path);
  } else if (c && i.shift && !i.alt) {
    if (k === "c") run = () => copyLink(crmWc());
    else if (k === "i") run = () => crmWc() && crmWc().toggleDevTools();
    else if (k === "+" || k === "=") run = () => zoom(0.5);
  } else if (i.alt && !c && !i.shift) {
    if (k === "arrowleft") run = back;
    else if (k === "arrowright") run = forward;
  } else if (!c && !i.alt && !i.shift) {
    if (k === "f5") run = () => crmWc() && crmWc().reload();
    else if (k === "f11") run = () => focusedEntry() && focusedEntry().win.setFullScreen(!focusedEntry().win.isFullScreen());
  }
  if (run) {
    ev.preventDefault();
    run();
  }
}

// ---- 제목 표시줄 버튼 ----
ipcMain.on("bar", (ev, action) => {
  const e = byContents.get(ev.sender.id);
  if (!e) return;
  const wc = e.crm.webContents;
  if (action === "back") wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack();
  else if (action === "forward") wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward();
  else if (action === "reload") wc.reload();
  else if (action === "home") wc.loadURL(CRM_URL);
  else if (action === "search") overlay("search");
  else if (action === "update") installUpdate();
  else if (action === "newwin") createWindow(isCrm(wc.getURL()) ? wc.getURL() : CRM_URL, false);
  else if (action === "logo") {
    Menu.buildFromTemplate(logoMenu()).popup({ window: e.win, x: mac ? 76 : 6, y: BAR_H });
  } else if (action === "menu") {
    const { width } = e.win.getContentBounds();
    Menu.buildFromTemplate(menuTemplate(false)).popup({ window: e.win, x: width - (mac ? 40 : 190), y: BAR_H });
  }
  if (!["menu", "logo", "search"].includes(action)) wc.focus();
});

// CRM 화면 위에 띄운 입력창·알림에서 오는 값
ipcMain.on("overlay", (ev, kind, value) => {
  const wc = ev.sender;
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
ipcMain.on("retry", (ev, to) => ev.sender.loadURL(isCrm(to) ? to : CRM_URL));
ipcMain.on("update-now", () => installUpdate());
ipcMain.on("update-later", () => {
  allEntries().forEach((e) => e.crm.webContents.executeJavaScript(removeBannerScript).catch(() => {}));
});

// ---- 메뉴 (윈도우: ☰ 버튼, 맥: 위쪽 메뉴 막대) ----
function menuTemplate(forAppMenu) {
  // 윈도우 ☰ 메뉴에서는 단축키를 글자로만 보여 준다(실제 처리는 shortcut()).
  const acc = (a) => (forAppMenu ? { accelerator: a } : { accelerator: a, registerAccelerator: false });
  return [
    {
      label: "바로가기",
      submenu: [
        { label: "업체 빠른 검색…", ...acc("CmdOrCtrl+K"), click: () => overlay("search") },
        { type: "separator" },
        ...PAGES.map((p, i) => ({ label: p.label, ...acc(`CmdOrCtrl+${i + 1}`), click: () => go(p.path) })),
      ],
    },
    {
      label: "화면",
      submenu: [
        { label: "새로고침", ...acc(mac ? "Cmd+R" : "F5"), click: () => crmWc() && crmWc().reload() },
        { label: "화면에서 찾기…", ...acc("CmdOrCtrl+F"), click: () => overlay("find") },
        { label: "이 화면 링크 복사", ...acc("CmdOrCtrl+Shift+C"), click: () => copyLink(crmWc()) },
        { label: "인쇄 / PDF로 저장", ...acc("CmdOrCtrl+P"), click: () => crmWc() && crmWc().print() },
        { label: "브라우저에서 열기", click: () => crmWc() && shell.openExternal(isCrm(crmWc().getURL()) ? crmWc().getURL() : CRM_URL) },
        { type: "separator" },
        { label: "글자 크게", ...acc("CmdOrCtrl+="), click: () => zoom(0.5) },
        { label: "글자 작게", ...acc("CmdOrCtrl+-"), click: () => zoom(-0.5) },
        { label: "글자 원래 크기", ...acc("CmdOrCtrl+0"), click: () => zoom(0) },
      ],
    },
    {
      label: "창",
      submenu: [
        { label: "새 창 (같은 화면)", ...acc("CmdOrCtrl+N"), click: newWindow },
        {
          label: "항상 맨 위에 두기",
          type: "checkbox",
          checked: settings.alwaysOnTop,
          click: (item) => {
            settings.alwaysOnTop = item.checked;
            saveSettings();
            allEntries().forEach((e) => e.win.setAlwaysOnTop(item.checked));
            if (mac) Menu.setApplicationMenu(Menu.buildFromTemplate(appMenu()));
          },
        },
        { label: "전체 화면", ...acc(mac ? "Ctrl+Cmd+F" : "F11"), click: () => focusedEntry() && focusedEntry().win.setFullScreen(!focusedEntry().win.isFullScreen()) },
        { type: "separator" },
        { label: "창 닫기", ...acc("CmdOrCtrl+W"), click: () => focusedEntry() && focusedEntry().win.close() },
        ...(mac ? [] : [{ label: "프로그램 종료", click: () => ((quitting = true), app.quit()) }]),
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
          label: mac ? "창을 닫아도 메뉴 막대에 남기기" : "창을 닫아도 알림 영역에 남기기",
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
        { label: "개발자 도구", ...acc(`${mac ? "Cmd+Alt" : "Ctrl+Shift"}+I`), click: () => crmWc() && crmWc().toggleDevTools() },
      ],
    },
  ];
}

// 별 로고 메뉴 (맥의 사과 메뉴처럼): 버전·업데이트·설정
function logoMenu() {
  const settingsMenu = menuTemplate(false).find((m) => m.label === "설정").submenu;
  let update;
  if (pendingUpdate) update = { label: `새 버전 ${pendingUpdate.version} 지금 업데이트`, click: () => installUpdate() };
  else if (updateStatus === "downloading") update = { label: `새 버전 받는 중… ${downloadPercent}%`, enabled: false };
  else if (updateStatus === "checking") update = { label: "업데이트 확인 중…", enabled: false };
  else update = { label: updateStatus === "latest" ? "업데이트 확인 (최신 버전이에요)" : "업데이트 확인", click: () => checkForUpdates(true) };
  return [
    { label: `스타리뷰 CRM  ·  버전 ${app.getVersion()}`, enabled: false },
    { type: "separator" },
    update,
    { type: "separator" },
    ...settingsMenu,
    { label: "단축키 보기", click: showShortcuts },
    { type: "separator" },
    { label: "프로그램 종료", click: () => ((quitting = true), app.quit()) },
  ];
}

// 맥 위쪽 메뉴 막대: 앱 이름 메뉴와 편집 메뉴(⌘C/⌘V가 동작하려면 필요)를 더한다.
function appMenu() {
  const t = menuTemplate(true);
  t.unshift(
    { label: APP_NAME, submenu: [{ role: "about", label: `${APP_NAME} 정보` }, { type: "separator" }, { role: "hide", label: "가리기" }, { role: "quit", label: "종료" }] },
    { label: "편집", submenu: [{ role: "undo", label: "실행 취소" }, { role: "redo", label: "다시 실행" }, { type: "separator" }, { role: "cut", label: "잘라내기" }, { role: "copy", label: "복사" }, { role: "paste", label: "붙여넣기" }, { role: "selectAll", label: "모두 선택" }] }
  );
  t.splice(3, 0, { label: "이동", submenu: [{ label: "뒤로", accelerator: "Cmd+[", click: back }, { label: "앞으로", accelerator: "Cmd+]", click: forward }] });
  return t;
}
function refreshMenus() {
  if (mac) Menu.setApplicationMenu(Menu.buildFromTemplate(appMenu()));
  else Menu.setApplicationMenu(null);
  if (tray) tray.refreshMenu();
  allEntries().forEach(sendBarState);
}

function showShortcuts() {
  const c = mac ? "⌘" : "Ctrl+";
  const e = focusedEntry();
  dialog.showMessageBox(e ? e.win : undefined, {
    type: "info",
    title: "단축키",
    message: "자주 쓰는 단축키",
    detail: [
      `${c}K  업체 빠른 검색`,
      `${c}1 ~ ${c}8  홈 · 업체DB · 업체관리 · 계약관리 · 업무시트 · 업체 계정 · 받을 돈 · 직원 계정`,
      `${c}F  화면에서 찾기`,
      `${c}N  지금 화면을 새 창으로`,
      `${c}${mac ? "⇧" : "Shift+"}C  이 화면 링크 복사 (직원에게 보내기)`,
      `${c}P  인쇄 / PDF로 저장`,
      `${mac ? "⌘⌥C" : "Ctrl+Alt+C"}  어디서든 CRM 불러오기`,
      `${mac ? "⌘R" : "F5"}  새로고침`,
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
      { label: "업체 빠른 검색…", click: () => (showMain(), overlay("search")) },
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
  autoUpdater.on("checking-for-update", () => (updateStatus = "checking"));
  autoUpdater.on("download-progress", (p) => {
    updateStatus = "downloading";
    downloadPercent = Math.round(p.percent || 0);
  });
  autoUpdater.on("update-downloaded", (info) => {
    updateStatus = "";
    pendingUpdate = { version: info.version };
    manualUpdateCheck = false;
    refreshMenus();
    allEntries().forEach((e) => e.crm.webContents.executeJavaScript(bannerScript(info.version)).catch(() => {}));
  });
  const box = (o) => {
    const e = focusedEntry();
    dialog.showMessageBox(e ? e.win : undefined, o);
  };
  autoUpdater.on("update-available", (info) => {
    updateStatus = "downloading";
    if (manualUpdateCheck) box({ type: "info", message: `새 버전 ${info.version}을 받는 중이에요.`, detail: "다 받으면 위쪽에 '업데이트' 버튼이 생겨요." });
  });
  autoUpdater.on("update-not-available", () => {
    updateStatus = "latest";
    if (manualUpdateCheck) box({ type: "info", message: "최신 버전을 쓰고 있어요.", detail: `현재 버전 ${app.getVersion()}` });
    manualUpdateCheck = false;
  });
  autoUpdater.on("error", (err) => {
    updateStatus = "error";
    if (manualUpdateCheck) box({ type: "warning", message: "업데이트를 확인하지 못했어요.", detail: String((err && err.message) || err) });
    manualUpdateCheck = false;
  });
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), 60 * 60 * 1000); // 1시간마다
}
function checkForUpdates(manual) {
  if (!autoUpdater) {
    if (manual) dialog.showMessageBox({ type: "info", message: "설치된 프로그램에서만 업데이트를 확인할 수 있어요." });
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
  // 속도: 창을 만드는 동안 CRM 서버와 미리 연결해 둠
  try {
    session.defaultSession.preconnect({ url: CRM_URL, numSockets: 4 });
  } catch {}
  refreshMenus();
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
