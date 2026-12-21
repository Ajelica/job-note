import { clearResponses } from "./ui/bridge.js";
import { groupSelector, mountGroupSelector, materialActions } from "./ui/materials.js";
import { S, loadData, saveData, saveNow, onChange, dataIsDirty, DATA_KEY,
  canUndo, lastUndoLabel, undo, resetUndo } from "./store.js";
import { ME, ME_KEY, loadMe, saveMeNow, meIsDirty } from "./me.js";
import { demo } from "./lib/storage.js";
import { dataActions, storageNotice } from "./ui/data-tools.js";
import { ROUTES, currentRoute, currentPath, isKnownHash, onRoute } from "./router.js";
import { esc, when, toast, focusSig, $ } from "./ui/dom.js";
import { installBindings } from "./ui/bind.js";
import { installUiState, clearPicks, uiGet, uiSet } from "./ui/uistate.js";
import { setRender } from "./ui/app.js";
import { icon } from "./ui/icons.js";
import { renderMePanel, mePanelActions, updateMePanel } from "./ui/me-panel.js";
import { overview } from "./progress.js";
import { hasDeflateRaw, UNSUPPORTED_MSG } from "./lib/zip.js";

const THEME_LABEL = { auto: "화면 · 자동", light: "화면 · 밝게", dark: "화면 · 어둡게" };

function applyTheme() {
  const t = S.settings.theme || "auto";
  document.documentElement.dataset.theme = t;
  const button = $("#btn-theme");
  button.innerHTML = icon({ light: "sun", dark: "moon", auto: "monitor" }[t]);
  button.title = THEME_LABEL[t];
  button.setAttribute("aria-label", THEME_LABEL[t] + " · 테마 변경");
}

function cycleTheme() {
  const order = ["auto", "light", "dark"];
  const i = order.indexOf(S.settings.theme || "auto");
  S.settings.theme = order[(i + 1) % order.length];
  saveData();
  applyTheme();
}

function renderTopbar() {
  /* 방문자 링크에서는 공개 파일의 이름만 씁니다 (가명 설정이 새지 않게) */
  const route = currentRoute();
  const isVisitor = route.path === "portfolio" && (!route.mod || route.mod.isVisitorLink());
  const siteName = isVisitor
    ? (route.mod?.visitorSiteName() || "취준 노트")
    : ((S.settings.siteName || "").trim() || "취준 노트");
  $("#wordmark-text").textContent = siteName;
  if (isVisitor) {
    document.title = siteName && siteName !== "취준 노트" ? `${siteName} · 포트폴리오` : "포트폴리오";
  } else {
    document.title = route.path === "home" ? siteName : `${route.title} · ${siteName}`;
  }
  const robots = $("#meta-robots");
  if (robots) robots.content = isVisitor ? "index, follow" : "noindex";

  updateMeChip();
  applyTheme();
}

function updateMeChip() {
  const nameFromMe = ME.fields.name?.value.trim() || "";
  $("#me-chip-text").textContent = nameFromMe || "내 정보";
  $("#avatar").textContent = nameFromMe.slice(0, 1) || "나";
  $("#me-chip").title = ME.locked ? "내 정보 · 잠김" : "내 정보";
}

const symbols = { home: "home", jd: "bookmark", apply: "case", resume: "file",
  match: "layers", cover: "pen", interview: "chat" };

const countLabels = { jd: "저장", apply: "전형 진행 중", resume: "작성 항목", cover: "작성 문항" };
function updateCounts() {
  const counts = overview();
  const resume = $("#resume-count");
  if (resume && resume.textContent !== counts.resume + "항목") resume.textContent = counts.resume + "항목";
  for (const el of document.querySelectorAll("[data-total]")) {
    const key = el.dataset.total;
    const value = key === "cover" ? counts.written + "/" + counts.total : String(counts[key]);
    if (el.textContent !== value) el.textContent = value;
  }
}

function renderTabbar() {
  const bar = $("#tabbar");
  if (!bar.firstElementChild) {
    bar.innerHTML = ROUTES.map(r =>
      (r.path === "resume" ? '<span class="nav-title">지원 준비</span>' : "") +
      `<a class="tab" href="#/${r.path}">${icon(symbols[r.path])}${esc(r.label)}
        ${countLabels[r.path] ? `<span data-total="${r.path}" title="${countLabels[r.path]}"></span>` : ""}</a>`).join("");
    $("#menu-toggle").innerHTML = icon("menu");
  }
  const now = currentPath();
  if (bar.dataset.route !== now) {
    bar.querySelector("[aria-current]")?.removeAttribute("aria-current");
    bar.querySelector(`a[href="#/${now}"]`)?.setAttribute("aria-current", "page");
    bar.dataset.route = now;
  }
  updateCounts();
}

function setMenu(open) {
  $("#menu-toggle").setAttribute("aria-expanded", String(open));
  $("#topbar").classList.toggle("expanded", open);
  if (open) {
    setDrawer(false);
    $("#tabbar a[aria-current]")?.focus();
  }
}

function setDrawer(open) {
  const d = $("#me-drawer");
  if (!d || d.hidden === !open) return;
  d.hidden = !open;
  $("#me-chip").setAttribute("aria-expanded", String(open));
  renderMeDrawer();
}

function renderMeDrawer() {
  const drawer = $("#me-drawer");
  if (drawer.hidden) { drawer.innerHTML = ""; return; }
  const y = drawer.scrollTop;
  drawer.innerHTML = renderMePanel({ compact: true });
  drawer.scrollTop = y;
}

let mountedHash;
let lastGroup, lastData;

function renderMain() {
  const route = currentRoute();
  const main = $("#main");
  if (!route.mod) {
    main.removeAttribute("data-route");
    main.setAttribute("aria-busy", "true");
    main.innerHTML = '<div class="view-loading" role="status">화면을 불러오는 중…</div>';
    if (!route.loading) {
      route.loading = route.load().then(mod => {
        route.mod = mod;
        // 늦게 도착한 화면은 저장만 하고 현재 페이지를 교체하지 않는다.
        if (currentRoute() === route) render();
      }).catch(err => {
        if (currentRoute() !== route) return;
        main.removeAttribute("aria-busy");
        main.innerHTML = '<div class="note note-signal">화면을 열 수 없습니다. <button class="btn btn-sm" type="button" data-act="reload">새로고침</button></div>';
        console.error(err);
      }).finally(() => { route.loading = null; });
    }
    return;
  }
  const prevPreviewScroll = main.dataset.route === route.path
    ? (main.querySelector(".resume-preview")?.scrollTop || 0) : 0;
  main.removeAttribute("aria-busy");
  main.dataset.route = route.path;
  let html = "";
  try {
    if (S.groupId !== lastGroup || S !== lastData) {
      clearResponses();
      clearPicks();
      lastGroup = S.groupId;
      lastData = S;
    }
    html = route.mod.render();
    if (["cover","interview","apply"].includes(route.path)) html = groupSelector() + html;
  } catch (err) {
    console.error(err);
    html = `<div class="note note-signal"><div class="note-title">화면을 열 수 없습니다.</div>
      <p class="mono" style="font-size:13px">${esc(err && err.message)}</p></div>`;
  }
  main.innerHTML = html;
  main.dataset.boundGroup = S.groupId;
  mountGroupSelector(main);

  if (typeof route.mod.mount === "function") {
    try { route.mod.mount(main); } catch (err) { console.error(err); }
  }
  const nextPreview = main.querySelector(".resume-preview");
  if (nextPreview && prevPreviewScroll) nextPreview.scrollTop = prevPreviewScroll;

  const scrollJd = route.path === "jd" && uiGet("jd.scrollEditor", false);
  if (mountedHash !== location.hash) {
    mountedHash = location.hash;
    if (mountedHash === "#/apply?docs") $("#submission-docs")?.scrollIntoView();
    else if (scrollJd) {
      uiSet("jd.scrollEditor", false);
      $("#jd-editor")?.scrollIntoView({ behavior: "instant", block: "start" });
    } else window.scrollTo(0, 0);
  } else if (scrollJd) {
    uiSet("jd.scrollEditor", false);
    $("#jd-editor")?.scrollIntoView({ behavior: "instant", block: "start" });
  }
}

function renderNotice() {
  const slot = $("#notice-slot");
  const bits = [storageNotice()];

  /* file:// 로 열면 이 스크립트 자체가 안 돌아서 여기서는 안내할 수 없습니다.
     그 안내는 index.html 의 #main 안에 정적으로 들어 있습니다. */
  /* deflate-raw 는 생성자 유무가 아니라 포맷을 실제로 만들어 봐야 압니다 (Safari 16.0~16.3 함정) */
  /* 이력서 화면은 파일 넣는 칸 옆에 같은 안내가 따로 있습니다 */
  if (!hasDeflateRaw() && currentPath() !== "resume" && !noticeDismissed) {
    bits.push(`<div class="note note-amber"><div class="note-title">이 브라우저는 Word·한글 파일을 열지 못합니다</div>
      <p style="margin:0">${esc(UNSUPPORTED_MSG)} PDF·텍스트·웹문서(.html)·붙여넣기는 그대로 쓸 수 있습니다.</p>
      <div class="note-actions"><button class="btn btn-sm" type="button" data-act="notice-dismiss">닫기</button></div></div>`);
  }
  slot.innerHTML = bits.join("");
}

let renderQueued = false;
let renderPending = false;
let noticeDismissed = false;

/* ---------- 다시 그리기를 잠깐 미루는 때 ----------
   화면을 통째로 innerHTML 로 갈아 끼우므로, 아래 두 순간에 그리면 사용자의 동작이 사라집니다.
     ① 한글 조합 중 — 조합 중이던 칸이 새 칸으로 바뀌어 "홍" 이 "ㅎ호홍홍" 이 됩니다.
     ② 버튼을 누르는 중 — 칸에서 손을 떼는 순간(change) 다시 그리면, 누르던 버튼이
        새 버튼으로 바뀌어 첫 클릭이 사라집니다.
   이때는 "그려야 함" 표시만 해 두고, 조합이나 클릭이 끝나면 한 번에 그립니다. */
let composing = false;
let holding = false;
let holdTimer = null;

function releaseHold() {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  if (!holding) return;
  holding = false;
  if (renderPending) render();
}

function holdFor(ms) {
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = setTimeout(releaseHold, ms);
}

function installRenderGuards() {
  const doneComposing = () => {
    if (!composing) return;
    composing = false;
    if (renderPending) render();
  };
  document.addEventListener("compositionstart", () => { composing = true; }, true);
  document.addEventListener("compositionend", doneComposing, true);
  /* compositionend 를 못 받는 경우를 대비한 안전장치 — 조합이 아닌 입력·키가 오면 조합은 끝난 것 */
  document.addEventListener("input", (e) => { if (!e.isComposing) doneComposing(); }, true);
  document.addEventListener("keydown", (e) => { if (!e.isComposing && e.keyCode !== 229) doneComposing(); }, true);

  document.addEventListener("pointerdown", () => { holding = true; holdFor(2000); }, true);
  /* 끌기처럼 클릭이 따라오지 않는 경우에도 곧 풉니다 */
  document.addEventListener("pointerup", () => { if (holding) holdFor(100); }, true);
  document.addEventListener("pointercancel", releaseHold, true);
  /* 클릭은 화면의 동작 처리기(document 버블)가 다 돈 뒤에 풀어야 합니다 */
  document.addEventListener("click", () => { if (holding) setTimeout(releaseHold, 0); }, true);
  window.addEventListener("blur", releaseHold);
}

/** 다시 그리기 전후로 포커스·커서 위치·칸 안 스크롤을 지켜 줍니다 */
function keepFocus(fn) {
  const a = document.activeElement;
  /* id 가 있으면 id 로, 없으면 data-act 같은 표시로 다시 그린 뒤의 같은 요소를 찾습니다 */
  const sig = focusSig(a);
  const canSelect = a && typeof a.selectionStart === "number";
  const start = canSelect ? a.selectionStart : null;
  const end = canSelect ? a.selectionEnd : null;
  const scroll = a && a.tagName === "TEXTAREA" ? a.scrollTop : 0;

  fn();

  if (!sig || (a.isConnected && a === document.activeElement)) return;
  let next = null;
  try { next = document.querySelector(sig); } catch (e) { return; }
  if (!next || next === document.activeElement) return;
  try {
    next.focus({ preventScroll: true });
    if (start !== null && typeof next.setSelectionRange === "function") {
      next.setSelectionRange(start, end);
    }
    if (scroll) next.scrollTop = scroll;
  } catch (e) { /* 되돌릴 수 없으면 그냥 둡니다 */ }
}

function renderNow() {
  renderQueued = false;
  if (composing || holding) return;   /* renderPending 은 그대로 — 풀릴 때 그립니다 */
  renderPending = false;
  /* 방문자 화면이면 작업용 틀(탭·레일·내 정보 칩)을 숨깁니다 */
  const route = currentRoute();
  document.body.dataset.visitor = route.path === "portfolio" && (!route.mod || route.mod.isVisitorMode()) ? "1" : "0";
  keepFocus(() => {
    renderTopbar();
    renderTabbar();
    renderMeDrawer();
    renderNotice();
    renderMain();
    renderFoot();
  });
}

/**
 * 짧은 시간 안의 연속 호출을 한 번으로 묶습니다.
 * requestAnimationFrame 은 쓰지 않습니다 — 탭이 뒤에 있거나 창이 가려져 있으면
 * 아예 안 불려서 화면이 빈 채로 남습니다.
 */
function render() {
  renderPending = true;
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(renderNow, 0);
}

function onField(el, changed) {
  const path = el.dataset.bind;
  if (path.startsWith("me.")) {
    updateMePanel(el);
    if (path === "me.name") updateMeChip();
  }
  if (path.startsWith("resume.") || path.startsWith("cover.")) updateCounts();
  const root = $("#main"), route = currentRoute();
  if (root.dataset.route !== route.path || !route.mod) return;
  if (route.mod.updateField?.(root, el, changed)) return;
  if (changed && path !== "notes") render();
}

function actUndo() {
  const label = undo();
  if (label) { toast(`되돌렸습니다 — ${label}`, "good"); render(); }
  else toast("되돌릴 게 없습니다.", "info");
}

const GLOBAL_ACTIONS = {
  "theme": cycleTheme,
  "reload": () => location.reload(),
  ...dataActions,
  ...materialActions,
  "undo": actUndo,
  "notice-dismiss": () => { noticeDismissed = true; render(); },
  "toggle-menu": () => setMenu(!$("#topbar").classList.contains("expanded")),
  "me-toggle": () => {
    setMenu(false);
    if (currentPath() === "resume") {
      setDrawer(false);
      const inline = $("#me-name") || $("#main .panel");
      if (inline) {
        inline.scrollIntoView({ behavior: "smooth", block: "center" });
        inline.focus?.({ preventScroll: true });
      }
      return;
    }
    const d = $("#me-drawer");
    setDrawer(d.hidden);
    if (!d.hidden) {
      const first = d.querySelector("input:not([readonly]), textarea:not([readonly])");
      if (first) first.focus({ preventScroll: true });
    }
  },
  ...mePanelActions,
};

function installActions() {
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const name = el.dataset.act;

    /* 화면별 동작이 먼저, 없으면 공통 동작 */
    const route = currentRoute();
    if (el.closest("#main[data-route]") && $("#main").dataset.route !== route.path) return;
    const viewActions = route.mod?.actions || {};
    const fn = viewActions[name] || GLOBAL_ACTIONS[name];
    if (!fn) return;

    if (el.tagName !== "A" || !el.getAttribute("href")) e.preventDefault();
    Promise.resolve(fn({ el, dataset: el.dataset, event: e, render })).catch((err) => {
      console.error(err);
      toast("처리하지 못했습니다.", "bad");
    });
  });

  $("#btn-theme").dataset.act = "theme";
  $("#btn-backup").dataset.act = "backup";
  $("#btn-reset-sample").dataset.act = "reset-sample";
  $("#btn-reset-sample").hidden = demo;
  $("#me-chip").dataset.act = "me-toggle";
}

function renderFoot() {
  const el = $("#foot-note");
  const bits = [demo ? "예제" : "이 브라우저에 저장"];
  if (canUndo()) bits.push(`되돌릴 수 있음: ${lastUndoLabel()}`);
  el.innerHTML = `${esc(bits[0])}${when(bits[1],
    ` <button class="linkish" type="button" data-act="undo">되돌리기 (${esc(lastUndoLabel())})</button>`)}`;
}

function boot() {
  loadMe();
  loadData();
  window.addEventListener("jobkit-storage", renderNotice);
  applyTheme();

  setRender(render);
  installRenderGuards();
  installActions();
  // 해시 라우터가 본문 이동 링크를 홈으로 해석하지 않도록 한다.
  $(".skip-link").addEventListener("click", e => {
    e.preventDefault();
    $("#main").focus();
  });
  installBindings(onField);
  installUiState();
  onChange(() => { renderFoot(); });
  /* 화면을 옮기면 내 정보 서랍은 닫습니다 (이력서 화면에는 같은 패널이 본문에 있습니다) */
  onRoute(() => {
    setMenu(false);
    setDrawer(false);
    if (currentPath() !== "portfolio") S.settings.publicPreview = false;
    if (!isKnownHash()) {
      toast("없는 화면이라 홈으로 이동했습니다.", "info");
      location.replace("#/home");
      return;
    }
    render();
  });
  document.addEventListener("click", e => {
    if (!e.target.closest("#topbar") || e.target.closest(".tab, .wordmark")) setMenu(false);
    if (!e.target.closest("#me-chip, #me-drawer, #modal-root") && !$("#modal-root").childElementCount) setDrawer(false);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("#topbar").classList.contains("expanded")) {
      setMenu(false);
      $("#menu-toggle").focus();
      return;
    }
    if (e.key !== "Escape" || $("#me-drawer").hidden || $("#modal-root").childElementCount) return;
    setDrawer(false);
    $("#me-chip").focus();
  });

  if (!location.hash) location.replace("#/home");
  else if (!isKnownHash()) {
    toast("없는 화면이라 홈으로 이동했습니다.", "info");
    location.replace("#/home");
  }

  renderNow();   /* 첫 화면은 미루지 않고 바로 그립니다 */

  /* 창을 닫기 전에 미룬 저장을 마무리합니다.
     바뀐 게 없으면 쓰지 않습니다 — 안 그러면 저장소를 지운 뒤 새로고침할 때
     메모리에 있던 옛 값이 되살아납니다. */
  window.addEventListener("beforeunload", (e) => {
    if (dataIsDirty()) saveNow();
    if (meIsDirty()) saveMeNow();
    if (dataIsDirty() || meIsDirty()) { e.preventDefault(); e.returnValue = true; }
  });

  /* 다른 탭에서 바뀌면 다시 읽습니다. e.key 가 null 이면 저장소를 통째로 비운 것입니다. */
  window.addEventListener("storage", (e) => {
    if (demo || (e.key && e.key !== DATA_KEY && e.key !== ME_KEY)) return;
    if (!e.key || e.key === ME_KEY) {
      if (meIsDirty()) saveMeNow(); else loadMe();
    }
    if (!e.key || e.key === DATA_KEY) {
      if (dataIsDirty()) saveNow(); else loadData();
    }
    resetUndo();
    render();
  });
}

boot();
