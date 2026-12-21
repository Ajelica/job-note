/* ============================================================
   ui/uistate.js — 저장하지 않는 화면 상태
   ------------------------------------------------------------
   붙여넣는 중인 공고 링크, 공고 본문, 검색 조건처럼
   "다시 그려져도 남아야 하지만 저장할 필요는 없는" 값.
   data-bind 처럼 data-ui="jd.link" 만 적으면 연결됩니다.
   ============================================================ */

import { rerender } from "./app.js";

const UI = new Map();

export function clearPicks() {
  for (const key of UI.keys()) {
    if (/^(pick|cover|iv)\./.test(key)) UI.delete(key);
  }
}

export function uiGet(key, fallback = "") {
  return UI.has(key) ? UI.get(key) : fallback;
}
export function uiSet(key, value) { UI.set(key, value); }

const readEl = (el) => (el.type === "checkbox" ? el.checked : el.value);

let installed = false;
let liveTimer = null;
export function installUiState() {
  if (installed) return;
  installed = true;
  document.addEventListener("input", (e) => {
    const k = e.target && e.target.dataset && e.target.dataset.ui;
    if (!k) return;
    UI.set(k, readEl(e.target));
    /* data-live="1" — 칸을 떠나지 않아도 잠시 뒤 다시 그립니다.
       공고 본문·경험 메모처럼 "붙여넣으면 바로 프롬프트가 생겨야" 하는 칸에 붙입니다. */
    if (e.target.dataset.live === "1") {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(rerender, 300);
    }
  });
  document.addEventListener("change", (e) => {
    const k = e.target && e.target.dataset && e.target.dataset.ui;
    if (!k) return;
    UI.set(k, readEl(e.target));
    if (e.target.dataset.rerender === "1") rerender();
  });
  /* <details data-ui-details="키"> 의 열림 상태 — 다시 그려도 열린 채로 */
  document.addEventListener("toggle", (e) => {
    const k = e.target && e.target.dataset && e.target.dataset.uiDetails;
    if (k) UI.set(k, e.target.open);
  }, true);
}
