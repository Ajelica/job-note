/* ============================================================
   ui/dday.js — 마감일 한 칸 그리기 (공고 · 지원 현황 · 홈 공용)
   ------------------------------------------------------------
   'D-7' 을 기준 날짜 없이 옮겨 온 마감일은 uncertain:true 입니다.
   그런 날짜는 "확인 필요" 칩 없이 쓰지 않습니다.
   ============================================================ */

import { daysUntil } from "../store.js";
import { esc, when } from "./dom.js";

export function ddayText(n) {
  if (n === null || n === undefined) return "";
  if (n === 0) return "오늘 마감";
  if (n < 0) return `${-n}일 지남`;
  return `D-${n}`;
}

/** @param {{iso?:string, text?:string, kind?:string, uncertain?:boolean}} dl */
export function ddayHTML(dl) {
  const d = dl || {};
  if (d.kind === "until_filled" || d.kind === "always") {
    return `<span class="dday dday-none">${esc(d.text || "채용시 마감")}</span>`;
  }
  const n = daysUntil(d.iso);
  if (n === null) {
    return d.text ? `<span class="dday dday-none">${esc(d.text)}</span>` : `<span class="dday dday-none">마감일 없음</span>`;
  }
  const cls = n < 0 ? "dday dday-past" : n <= 3 ? "dday dday-soon" : "dday";
  return `<span class="${cls}" title="${esc(d.iso)}">${esc(ddayText(n))}</span>${when(d.uncertain,
    ` <span class="chip chip-amber" title="D-n 표시를 기준 날짜 없이 옮겨 와 날짜가 하루 이틀 어긋날 수 있습니다">확인 필요</span>`)}`;
}
