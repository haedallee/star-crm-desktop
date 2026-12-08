// CRM 화면 위에 잠깐 띄우는 요소(업데이트 알림, 빠른 검색, 화면에서 찾기).
// 사이트 코드는 건드리지 않고, 프로그램이 화면 위에 덧붙인다.
const FONT = `'Pretendard Variable',Pretendard,-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif`;

const bannerScript = (version) => `(() => {
  if (document.getElementById("sr-update")) return;
  const v = ${JSON.stringify(String(version))};
  const b = document.createElement("div");
  b.id = "sr-update";
  b.setAttribute("role", "status");
  b.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:12px;background:#00463c;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.25);font:14px/1.45 ${FONT};letter-spacing:-0.01em;max-width:460px";
  b.innerHTML = '<div style="flex:1"><div style="font-weight:700;margin-bottom:2px">새 버전 ' + v.replace(/[^0-9a-zA-Z.\\-]/g, "") + '이 준비됐어요</div><div style="color:rgba(255,255,255,.7);font-size:13px">누르면 잠깐 닫혔다가 새 버전으로 다시 열려요</div></div>'
    + '<button id="sr-later" style="border:0;background:transparent;color:rgba(255,255,255,.7);font:inherit;cursor:pointer;padding:8px 6px">나중에</button>'
    + '<button id="sr-now" style="border:0;border-radius:8px;background:#e6f5c8;color:#00463c;font:inherit;font-weight:700;cursor:pointer;padding:9px 14px;white-space:nowrap">지금 업데이트</button>';
  document.body.appendChild(b);
  b.querySelector("#sr-now").onclick = () => window.starCrm && window.starCrm.updateNow();
  b.querySelector("#sr-later").onclick = () => window.starCrm && window.starCrm.updateLater();
})();`;

const removeBannerScript = `(() => { const b = document.getElementById("sr-update"); if (b) b.remove(); })();`;

const overlayScript = (kind) => {
  const k = kind === "find" ? "find" : "search";
  return `(() => {
  const old = document.getElementById("sr-overlay");
  if (old) { const i = old.querySelector("input"); i.focus(); i.select(); if (old.dataset.kind === ${JSON.stringify(k)}) return; old.remove(); window.starCrm.overlay("find-close"); }
  const find = ${JSON.stringify(k)} === "find";
  const o = document.createElement("div");
  o.id = "sr-overlay";
  o.dataset.kind = ${JSON.stringify(k)};
  o.style.cssText = find
    ? "position:fixed;top:12px;right:20px;z-index:2147483647;display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:#fff;border:1px solid #dfe3dd;box-shadow:0 8px 24px rgba(0,0,0,.15);font:14px ${FONT}"
    : "position:fixed;top:18%;left:50%;transform:translateX(-50%);z-index:2147483647;width:min(520px,90vw);padding:14px;border-radius:14px;background:#fff;border:1px solid #dfe3dd;box-shadow:0 20px 50px rgba(0,0,0,.25);font:14px ${FONT}";
  o.innerHTML = find
    ? '<input placeholder="화면에서 찾기" style="width:220px;border:1px solid #dfe3dd;border-radius:6px;padding:7px 9px;font:inherit;outline:none"><span id="sr-count" style="color:#5f6b66;font-size:12.5px;min-width:44px"></span><button data-a="prev" title="이전 (Shift+Enter)" style="border:0;background:none;cursor:pointer;font-size:15px">↑</button><button data-a="next" title="다음 (Enter)" style="border:0;background:none;cursor:pointer;font-size:15px">↓</button><button data-a="close" title="닫기 (Esc)" style="border:0;background:none;cursor:pointer;color:#5f6b66;font-size:15px">✕</button>'
    : '<div style="font-weight:700;margin:0 2px 8px">업체 빠른 검색</div><input placeholder="업체명이나 그룹을 입력하고 Enter" style="box-sizing:border-box;width:100%;border:1px solid #00463c;border-radius:8px;padding:10px 12px;font:inherit;font-size:15px;outline:none"><div style="color:#5f6b66;font-size:12.5px;margin:8px 2px 0">업체관리에서 찾아요 · Esc로 닫기</div>';
  document.body.appendChild(o);
  const input = o.querySelector("input");
  const close = () => { o.remove(); if (find) window.starCrm.overlay("find-close"); };
  window.__srFindCount = (a, n) => { const c = document.getElementById("sr-count"); if (c) c.textContent = input.value ? (n ? a + "/" + n : "없음") : ""; };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (find) window.starCrm.overlay(e.shiftKey ? "find-prev" : "find", input.value);
      else { window.starCrm.overlay("search", input.value); o.remove(); }
    }
  });
  if (find) {
    input.addEventListener("input", () => window.starCrm.overlay("find", input.value));
    o.querySelectorAll("button").forEach((b) => b.onclick = () => {
      if (b.dataset.a === "close") close();
      else window.starCrm.overlay(b.dataset.a === "prev" ? "find-prev" : "find", input.value);
    });
  } else {
    setTimeout(() => document.addEventListener("mousedown", function h(e) { if (!o.contains(e.target)) { o.remove(); document.removeEventListener("mousedown", h); } }), 0);
  }
  input.focus();
})();`;
};

module.exports = { bannerScript, removeBannerScript, overlayScript };
