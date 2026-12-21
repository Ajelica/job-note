/* ============================================================
   ui/pick-list.js — 점수순 "골라 담기" 목록 (조사 결과 공용)
   ------------------------------------------------------------
   AI 가 찾은 것을 조용히 넣지 않습니다. 목록에서 체크한 것만 담습니다.
   기본 체크: 이미 있는 것 X · 인용 없는 것 X · 점수 60 미만 X.
   체크 상태는 저장하지 않는 화면 상태(uistate)에 둡니다.
   ============================================================ */

import { esc, attr, when } from "./dom.js";
import { uiGet } from "./uistate.js";
import { aiLabel } from "../research/common.js";
import { safeHref } from "../jobs/link.js";

const stateKey = (id, key) => `pick.${id}.${key}`;

export function defaultPicked(item, exists) {
  if (exists) return false;
  if (item.lowConf) return false;
  if (item.score !== null && item.score !== undefined && item.score < 60) return false;
  return true;
}

/** 지금 체크된 항목들 */
export function pickedItems(id, items, exists = () => false) {
  return items.filter((it) => !exists(it) && uiGet(stateKey(id, it.key), defaultPicked(it, exists(it))) === true);
}

function scoreChip(it) {
  if (it.score === null || it.score === undefined) return "";
  const cls = it.score >= 80 ? "chip-moss" : it.score >= 60 ? "chip-slate" : "";
  return `<span class="chip ${cls}" title="AI 가 매긴 점수${it.spread >= 25 ? " · AI 마다 차이가 큽니다" : ""}">${it.score}점${it.spread >= 25 ? " ±" : ""}</span>`;
}

/**
 * @param {string} id  브릿지 id
 * @param {Array} items validateResearch 의 items
 * @param {{
 *   title:(it)=>string, sub?:(it)=>string, extra?:(it)=>string,
 *   exists?:(it)=>boolean, note?:string, emptyText?:string
 * }} o
 */
export function renderPickList(id, items, o) {
  const exists = o.exists || (() => false);
  const fresh = items.filter((it) => !exists(it));
  const dup = items.length - fresh.length;
  const picked = pickedItems(id, items, exists).length;

  return `
    <div class="stack-s">
      ${when(o.note, `<p class="hint" style="margin:0">${o.note}</p>`)}
      <div class="rows" style="border-top:1px solid var(--rule)">
        ${items.map((it) => {
          const ex = exists(it);
          const on = !ex && uiGet(stateKey(id, it.key), defaultPicked(it, ex)) === true;
          const cid = `pk-${id}-${it.key}`.replace(/[^A-Za-z0-9_-]/g, "_");
          return `
            <div class="row-item" style="align-items:flex-start${ex ? ";opacity:.55" : ""}">
              <input type="checkbox" id="${attr(cid)}" data-ui="${attr(stateKey(id, it.key))}" data-rerender="1"
                     ${on ? "checked" : ""} ${ex ? "disabled" : ""} style="margin-top:4px">
              <div class="row-item-main">
                <label for="${attr(cid)}" class="row-item-title" style="color:var(--ink)">${esc(o.title(it))}</label>
                ${when(o.sub, () => `<div class="row-item-sub">${o.sub(it)}</div>`)}
                ${when(it.reasons && it.reasons.length, `<div class="hint" style="margin-top:2px">${it.reasons.map((r) => `· ${esc(r)}`).join("<br>")}</div>`)}
                ${when(o.extra, () => o.extra(it))}
                ${when(it.sources && it.sources.length, `<div class="hint" style="margin-top:4px">출처:
                  ${it.sources.slice(0, 3).map((x, i) => {
                    const href = safeHref(x.url);
                    return href
                      ? `<a href="${attr(href)}" target="_blank" rel="noopener noreferrer" title="${attr(x.quote || "인용 없음")}">${i + 1}</a>`
                      : `<span title="${attr(x.quote || "인용 없음")}">${i + 1}</span>`;
                  }).join(" ")}
                  ${when(it.sources[0] && it.sources[0].quote, ` — “${esc(it.sources[0].quote.slice(0, 90))}”`)}</div>`)}
              </div>
              <div class="row-item-side row" style="justify-content:flex-end;max-width:180px">
                ${scoreChip(it)}
                ${when(it.cross, `<span class="chip chip-moss" title="${attr(it.ais.map(aiLabel).join(" · "))}">교차 확인</span>`)}
                ${when(!it.cross && it.ais && it.ais.length, `<span class="chip">${esc(aiLabel(it.ais[0]))}</span>`)}
                ${when(it.lowConf, `<span class="chip chip-amber">인용 짧음</span>`)}
                ${when(!it.asOf, `<span class="chip chip-amber">날짜 확인 필요</span>`)}
                ${when(ex, `<span class="chip">이미 있음</span>`)}
              </div>
            </div>`;
        }).join("") || `<div class="empty">${esc(o.emptyText || "항목이 없습니다")}</div>`}
      </div>
      <p class="hint" style="margin:0">새 항목 ${fresh.length}개 중 <b>${picked}개</b> 골랐습니다${dup ? ` · 이미 있는 ${dup}개는 건너뜁니다` : ""}.
        AI 점수는 참고용입니다 — 출처를 눌러 한 번씩 확인해 보세요.</p>
    </div>`;
}
