/** HTML 특수문자 막기. 화면에 값을 넣을 때는 항상 이걸 씁니다. */
export function esc(v) {
  if (v === null || v === undefined) return "";
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 속성 값용 — esc 와 같지만 의도를 드러내려고 이름을 따로 둡니다. */
export const attr = esc;

/** 조건부 조각 */
export const when = (cond, html) => (cond ? (typeof html === "function" ? html() : html) : "");

/** 클래스 이름 조립 — { a:true, b:false } 또는 문자열 */
export function cls(...xs) {
  const out = [];
  for (const x of xs) {
    if (!x) continue;
    if (typeof x === "string") out.push(x);
    else if (typeof x === "object") for (const k in x) if (x[k]) out.push(k);
  }
  return out.join(" ");
}

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/**
 * 다시 그린 뒤에도 "같은 요소" 를 찾을 수 있는 선택자.
 * id 가 있으면 id, 없으면 data-act 와 그 대상(data-i 등), 라디오는 name+value.
 * 화면 전체를 innerHTML 로 갈아 끼우므로 포커스를 되돌릴 때 씁니다.
 */
export function focusSig(el) {
  if (!el || el === document.body || !el.tagName) return "";
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.type === "radio" && el.name) return `input[name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`;
  const ds = el.dataset || {};
  const lead = ["act", "bridge", "rvCheck", "rvPick", "bind", "ui"].find((k) => ds[k] !== undefined);
  if (!lead) return "";
  const attrOf = (k) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
  let sel = `[${attrOf(lead)}="${CSS.escape(ds[lead])}"]`;
  for (const k of ["i", "id", "sec", "bridge", "part", "mode", "f", "k", "dir", "val"]) {
    if (k !== lead && ds[k] !== undefined) sel += `[${attrOf(k)}="${CSS.escape(ds[k])}"]`;
  }
  return sel;
}

/** focusSig 로 찾은 요소에 포커스 (화면이 움직이지 않게) */
export function focusBySig(sig, root = document) {
  if (!sig) return false;
  let el = null;
  try { el = root.querySelector(sig); } catch (e) { return false; }
  if (!el || typeof el.focus !== "function") return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

let toastSeq = 0;

/**
 * 짧은 알림.
 * @param {string} text
 * @param {"info"|"good"|"bad"} kind
 * @param {number} ms
 */
export function toast(text, kind = "info", ms = 3600) {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;
  const id = `t${++toastSeq}`;
  const el = document.createElement("div");
  el.className = `toast${kind === "good" ? " toast-good" : kind === "bad" ? " toast-bad" : ""}`;
  el.id = id;
  el.textContent = text;
  stack.appendChild(el);
  const life = kind === "bad" ? Math.max(ms, 5200) : ms;
  setTimeout(() => { el.remove(); }, life);
}

let modalCleanup = null;
let modalOnClose = null;
let modalReturn = "";     /* 모달을 열기 전 포커스가 있던 요소 (focusSig) */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), '
  + 'select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * 모달을 닫습니다. 열 때 받은 onClose 를 부르고, 열기 전에 있던 곳으로 포커스를 돌려 놓습니다.
 * @param {{restore?:boolean}} opts restore=false 면 포커스를 되돌리지 않습니다 (다른 모달로 바꿀 때)
 */
export function closeModal({ restore = true } = {}) {
  const root = document.getElementById("modal-root");
  const wasOpen = Boolean(root && root.childElementCount);
  if (root) root.innerHTML = "";
  if (modalCleanup) { modalCleanup(); modalCleanup = null; }
  const cb = modalOnClose;
  modalOnClose = null;
  if (cb) cb();
  if (restore && wasOpen && !(root && root.childElementCount)) {
    focusBySig(modalReturn);
    modalReturn = "";
  }
}

/**
 * 모달을 엽니다. bodyHTML 안의 [data-close] 를 누르거나, 바깥을 누르거나, Esc 를 누르면 닫힙니다.
 * 열려 있는 동안 Tab 은 모달 안에서만 돕니다.
 * @param {{title:string, bodyHTML:string, onMount?:(root:HTMLElement)=>void, wide?:boolean, onClose?:()=>void}} opts
 *        wide — 검토 표처럼 넓어야 하는 내용
 *        onClose — 어떤 방법으로 닫히든 한 번 불립니다
 */
export function openModal({ title, bodyHTML, onMount, wide = false, onClose = null }) {
  const root = document.getElementById("modal-root");
  if (!root) return;
  /* 모달 위에 모달을 열 때(백업 → 확인)는 처음 모달을 연 버튼을 기억해 둡니다 */
  const active = document.activeElement;
  const back = active && root.contains(active) ? modalReturn : focusSig(active);
  closeModal({ restore: false });
  modalReturn = back;
  modalOnClose = onClose;

  root.innerHTML = `
    <div class="modal-scrim" data-scrim>
      <div class="modal${wide ? " modal-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">
        <h2 id="modal-title">${esc(title)}</h2>
        ${bodyHTML}
      </div>
    </div>`;

  const scrim = root.querySelector("[data-scrim]");
  const box = root.querySelector(".modal");
  const onClick = (e) => {
    if (e.target === scrim || e.target.closest("[data-close]")) closeModal();
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeModal(); return; }
    if (e.key !== "Tab" || !box.isConnected) return;
    const items = [...box.querySelectorAll(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
    if (!items.length) { e.preventDefault(); box.focus(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  scrim.addEventListener("click", onClick);
  document.addEventListener("keydown", onKey);
  modalCleanup = () => document.removeEventListener("keydown", onKey);

  const focusable = root.querySelector("input:not([type=hidden]):not([hidden]), textarea, button:not([data-scrim])");
  (focusable || box).focus();
  // 창을 닫을 때 이 창의 이벤트 처리기도 함께 사라져야 한다.
  if (onMount) onMount(scrim);
}

/**
 * 예/아니오 확인. Promise<boolean>.
 * @param {{title:string, text:string, okText?:string, danger?:boolean, confirmWord?:string}} opts
 */
export function confirmAsk({ title, text, okText = "계속", danger = false, confirmWord = "" }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; closeModal(); resolve(v); } };

    openModal({
      title,
      onClose: () => done(false),     /* Esc · 바깥 클릭 · 다른 모달로 바뀜 → "아니오" 로 끝냅니다 */
      bodyHTML: `
        ${when(text, `<p style="white-space:pre-line">${esc(text)}</p>`)}
        ${when(confirmWord, `
          <div class="field" style="margin-top:16px">
            <label for="cw">계속하려면 <b>${esc(confirmWord)}</b> 를 그대로 입력하세요</label>
            <input id="cw" type="text" autocomplete="off" data-cw>
          </div>`)}
        <div class="modal-actions">
          <button class="btn" type="button" data-no>취소</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="button" data-yes
                  ${confirmWord ? "disabled" : ""}>${esc(okText)}</button>
        </div>`,
      onMount(root) {
        const yes = root.querySelector("[data-yes]");
        const cw = root.querySelector("[data-cw]");
        if (cw) {
          cw.addEventListener("input", () => { yes.disabled = cw.value.trim() !== confirmWord; });
        }
        yes.addEventListener("click", () => done(true));
        root.querySelector("[data-no]").addEventListener("click", () => done(false));
      },
    });
  });
}

/**
 * 파일 하나를 내려받습니다. (Blob → <a download>)
 * showSaveFilePicker 는 크로미움 전용이라 쓰지 않습니다.
 */
export function download(filename, data, mime = "application/octet-stream") {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * 글자를 복사합니다. 실패하면 단계적으로 내려갑니다.
 * navigator.clipboard 는 https(또는 localhost)에서만 동작하므로
 * file:// 로 열었을 때를 대비해 execCommand 폴백을 둡니다.
 * @returns {Promise<"api"|"legacy"|"manual">}
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return "api";
    }
  } catch (e) { /* 아래로 */ }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-1000px;left:0;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    if (ok) return "legacy";
  } catch (e) { /* 아래로 */ }

  return "manual";
}

/** 복사 버튼에 붙이는 표준 처리 — 결과에 맞는 안내까지 냅니다. */
export async function copyWithToast(text, label = "복사했습니다") {
  const how = await copyText(text);
  if (how === "manual") toast("복사가 막혔습니다. 칸을 클릭한 뒤 Ctrl+A → Ctrl+C 로 복사해 주세요.", "bad");
  else toast(label, "good", 2200);
  return how;
}

/** 빈 화면 안내 */
export function emptyState(title, text, actionHTML = "") {
  return `
    <div class="empty">
      <div class="empty-title">${esc(title)}</div>
      ${when(text, `<div>${esc(text)}</div>`)}
      ${when(actionHTML, `<div class="view-actions" style="justify-content:center">${actionHTML}</div>`)}
    </div>`;
}

/** 안내 상자 */
export function note(kind, title, bodyHTML, actionsHTML = "") {
  return `
    <div class="note note-${attr(kind)}">
      ${when(title, `<div class="note-title">${esc(title)}</div>`)}
      <div>${bodyHTML}</div>
      ${when(actionsHTML, `<div class="note-actions">${actionsHTML}</div>`)}
    </div>`;
}

/** 진행 막대 */
export function meter(label, done, total) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return `
    <div>
      <div class="meter-label"><span>${esc(label)}</span><b>${done} / ${total} · ${pct}%</b></div>
      <div class="meter"><div class="meter-fill${pct >= 100 ? " ok" : ""}" style="width:${pct}%"></div></div>
    </div>`;
}
