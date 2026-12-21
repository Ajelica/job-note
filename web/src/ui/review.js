/* ============================================================
   ui/review.js — 가져온 값 검토 화면
   ------------------------------------------------------------
   누를 때마다 planApply 를 다시 불러 그립니다.
   화면에 보이는 체크 상태 = [반영하기] 를 눌렀을 때 실제로 쓰이는 것.
   ============================================================ */

import { ME } from "../me.js";
import { S, commit } from "../store.js";
import { esc, attr, when, toast, openModal, closeModal, focusSig, focusBySig } from "./dom.js";
import { rerender } from "./app.js";
import { planNow, commitApply, canUndoApply, undoApply, MODES } from "../import/apply.js";

let lastUndo = null;

/** 직전 가져오기를 되돌릴 수 있는지 */
export const canUndoImport = () => canUndoApply(lastUndo);

export function undoLastImport() {
  if (!undoApply(lastUndo)) return false;
  lastUndo = null;
  return true;
}

const GROUP_ORDER = ["내 정보", "학력", "경력", "자격증", "어학", "수상", "장학", "활동"];

function confChip(c) {
  if (c.confidence < 0.5 || c.noAuto) return `<span class="chip chip-amber">확인 필요</span>`;
  return `<span class="review-conf" title="신뢰도">${Math.round(c.confidence * 100)}%</span>`;
}

function stateChip(r) {
  if (r.state === "locked") return `<span class="chip">🔒 잠김</span>`;
  if (r.state === "conflict") return `<span class="chip chip-signal">다른 값 있음</span>`;
  if (r.state === "new" && r.matchIndex >= 0) return `<span class="chip chip-slate">빈 칸 채움</span>`;
  if (r.state === "new") return `<span class="chip chip-moss">새로</span>`;
  return "";
}

function rowHTML(r, picks) {
  const c = r.candidate;
  const alts = typeof c.value === "string" ? [c.value, ...c.alternatives].filter((v, i, a) => v && a.indexOf(v) === i) : [];
  const chosen = Object.prototype.hasOwnProperty.call(picks, c.id) ? picks[c.id] : c.value;
  const valueHTML = r.state === "conflict" || r.state === "locked"
    ? `<span class="hint">기존:</span> <span class="review-old">${esc(r.currentDisplay)}</span>
       → <span class="hint">새 값:</span> <b>${esc(r.proposedDisplay)}</b>`
    : `<b>${esc(r.nextDisplay)}</b>`;
  const cid = `rv-${c.id}`;

  return `
    <div class="review-row" data-state="${attr(r.state)}">
      <input type="checkbox" id="${attr(cid)}" data-rv-check="${attr(c.id)}"
             ${r.checked ? "checked" : ""} ${r.disabled ? "disabled" : ""}>
      <label class="review-label" for="${attr(cid)}">${esc(c.path.startsWith("me.") ? c.label : c.group)}</label>
      <div class="review-value">
        ${valueHTML} ${stateChip(r)}
        ${when(alts.length > 1, `<div class="row" style="gap:4px;margin-top:4px">
          <span class="hint">다른 후보:</span>
          ${alts.map((a) => `<button type="button" class="chip chip-btn" data-rv-pick="${attr(c.id)}" data-val="${attr(a)}"
              aria-pressed="${a === chosen}">${esc(a)}</button>`).join("")}</div>`)}
        ${when(c.note, `<div class="hint" style="color:var(--amber)">${esc(c.note)}</div>`)}
        ${when(r.reason, `<div class="hint">${esc(r.reason)}</div>`)}
        ${when(c.origin === "ai", `<span class="chip chip-slate" style="margin-top:4px">AI</span>`)}
        ${when(c.sourceLine, `<span class="review-src" title="${attr(c.sourceLine)}">원문 ${c.lineNo >= 0 ? `${c.lineNo + 1}줄` : ""}: ${esc(String(c.sourceLine).replace(/\t/g, "  ·  "))}</span>`)}
      </div>
      ${confChip(c)}
    </div>`;
}

function bodyHTML(st) {
  const plan = planNow(st.candidates, { mode: st.mode, checks: st.checks, picks: st.picks });
  const src = st.source;
  const groups = GROUP_ORDER.filter((g) => plan.rows.some((r) => r.group === g));

  return `
    <div class="review-top stack-s">
      <div class="hint">
        ${esc(src.fileName || src.label)} · ${esc(src.label)} · 글자 ${src.text.length.toLocaleString()}자 ·
        찾은 값 ${plan.rows.length}개
      </div>
      ${when(src.warnings && src.warnings.length, `<div class="note note-amber">
        ${src.warnings.map((w) => `<p style="margin:0">${esc(w)}</p>`).join("")}</div>`)}
      ${when(ME.locked, `<div class="note note-slate"><p style="margin:0">
        🔒 내 정보가 잠겨 있습니다. 이미 채운 이름·연락처 등은 어떤 모드로도 바뀌지 않고, 빈 칸만 채울 수 있습니다.</p></div>`)}
      ${when(st.extras && st.extras.length, () => `
        <div class="note note-slate">
          <div class="note-title">함께 가져올 것</div>
          ${st.extras.map((x) => {
            const n = x.fresh().length;
            return `<label class="row" style="gap:8px;font-size:14px;color:var(--ink)">
              <input type="checkbox" data-rv-extra="${attr(x.key)}" ${st.extraOn[x.key] && n ? "checked" : ""} ${n ? "" : "disabled"}>
              <span>${esc(x.label)} <b>${n}</b>건 ${esc(x.verb || "새로 추가")}${x.total > n ? ` <span class="muted">(이미 있는 ${x.total - n}건은 건너뜀)</span>` : ""}</span></label>`;
          }).join("")}
        </div>`)}
      <div class="row" role="radiogroup" aria-label="반영 방식">
        <label class="row" style="gap:6px;font-size:14px;color:var(--ink)">
          <input type="radio" name="rv-mode" value="${MODES.FILL}" data-rv-mode ${st.mode === MODES.FILL ? "checked" : ""}>
          <span><b>빈 칸만 채우기</b> (안전)</span></label>
        <label class="row" style="gap:6px;font-size:14px;color:var(--ink)">
          <input type="radio" name="rv-mode" value="${MODES.OVERWRITE}" data-rv-mode ${st.mode === MODES.OVERWRITE ? "checked" : ""}>
          <span>선택한 항목 덮어쓰기</span></label>
      </div>
    </div>

    <div class="review-list">
      ${plan.rows.length === 0 && st.extras && st.extras.length ? `<div class="empty">
          <div class="empty-title">위의 [함께 가져올 것] 만 있는 파일입니다</div>
          <div>체크한 항목만 반영합니다.</div></div>`
        : plan.rows.length === 0 ? `<div class="empty">
          <div class="empty-title">자동으로 찾은 값이 없습니다</div>
          <div>표가 아니거나 형식이 특이한 문서일 수 있습니다. 아래 [AI로 한 번 더 읽기] 를 써 보세요.</div></div>`
        : groups.map((g) => {
          const rows = plan.rows.filter((r) => r.group === g);
          const shown = rows.filter((r) => r.state !== "same");
          const sames = rows.filter((r) => r.state === "same");
          return `
            <div class="review-group">
              <div class="review-group-head">${esc(g)} <span class="muted">${rows.length}</span></div>
              ${shown.map((r) => rowHTML(r, st.picks)).join("")}
              ${when(sames.length, `
                <div class="review-row" data-state="same">
                  <span></span><span class="review-label">같음</span>
                  <div class="review-value">이미 같은 값 (${sames.length}개)
                    <button type="button" class="linkish" data-rv-same>${st.showSame ? "접기" : "펼치기"}</button>
                    ${when(st.showSame, sames.map((r) => `<div class="hint">${esc(r.nextDisplay)}</div>`).join(""))}
                  </div><span></span>
                </div>`)}
            </div>`;
        }).join("")}
    </div>

    <details class="review-raw">
      <summary>읽어낸 원문 보기 (이 창을 닫으면 메모리에서도 곧 사라집니다)</summary>
      <textarea readonly rows="10" class="bridge-io">${esc(src.text)}</textarea>
    </details>

    <div class="review-foot">
      <span class="hint">체크한 ${plan.counts.willApply}개만 반영합니다.
        ${when(plan.counts.conflict, `다른 값이 있는 ${plan.counts.conflict}개는 기본으로 꺼져 있습니다.`)}
        ${when(plan.counts.locked, `잠긴 ${plan.counts.locked}개는 바뀌지 않습니다.`)}</span>
      <span class="row-end row">
        ${when(st.onAi, `<button class="btn btn-sm" type="button" data-rv-ai>AI로 한 번 더 읽기</button>`)}
        <button class="btn" type="button" data-close>취소</button>
        <button class="btn btn-primary" type="button" data-rv-apply ${plan.counts.willApply || st.extraCount() ? "" : "disabled"}>
          ${plan.counts.willApply + st.extraCount()}개 반영하기</button>
      </span>
    </div>`;
}

/**
 * @param {{source:object, candidates:Array, title?:string, onAi?:()=>void}} opts
 */
export function openReview({ source, candidates, title = "찾은 내용 확인", onAi = null, extras = [] }) {
  const data = S, group = S.groupId, personal = ME;
  const st = { source, candidates, mode: MODES.FILL, checks: {}, picks: {}, showSame: false, onAi,
               extras, extraOn: Object.fromEntries(extras.map((x) => [x.key, x.defaultOn !== false])) };
  st.extraCount = () => extras.filter((x) => st.extraOn[x.key]).reduce((n, x) => n + x.fresh().length, 0);

  openModal({
    title,
    wide: true,
    bodyHTML: `<div data-review></div>`,
    onMount(root) {
      const box = root.querySelector("[data-review]");
      const draw = () => {
        const top = box.querySelector(".review-list");
        const scroll = top ? top.scrollTop : 0;
        const sig = box.contains(document.activeElement) ? focusSig(document.activeElement) : "";
        box.innerHTML = bodyHTML(st);
        const next = box.querySelector(".review-list");
        if (next) next.scrollTop = scroll;
        /* 체크하자마자 다시 그려도 키보드 포커스가 같은 칸에 남게 */
        if (sig) focusBySig(sig, box);
      };
      draw();

      box.addEventListener("change", (e) => {
        const t = e.target;
        if (t.dataset.rvCheck) { st.checks[t.dataset.rvCheck] = t.checked; draw(); }
        else if (t.dataset.rvExtra) { st.extraOn[t.dataset.rvExtra] = t.checked; draw(); }
        else if (t.dataset.rvMode !== undefined) { st.mode = t.value; draw(); }
      });
      box.addEventListener("click", (e) => {
        const pick = e.target.closest("[data-rv-pick]");
        if (pick) { st.picks[pick.dataset.rvPick] = pick.dataset.val; draw(); return; }
        if (e.target.closest("[data-rv-same]")) { st.showSame = !st.showSame; draw(); return; }
        if (e.target.closest("[data-rv-ai]")) { closeModal(); if (st.onAi) st.onAi(); return; }
        if (e.target.closest("[data-rv-apply]")) {
          if (S !== data || S.groupId !== group || ME !== personal) {
            closeModal();
            toast("자료가 변경됐습니다. 다시 확인해 주세요.", "bad");
            return;
          }
          const plan = planNow(st.candidates, { mode: st.mode, checks: st.checks, picks: st.picks });
          const res = commitApply(plan);
          lastUndo = res.undoToken;
          const extraBits = [];
          const todo = extras.filter((x) => st.extraOn[x.key]).map((x) => ({ x, items: x.fresh() })).filter((t) => t.items.length);
          if (todo.length) {
            commit("이전 데이터 함께 가져오기", () => { for (const t of todo) t.x.apply(t.items); });
            for (const t of todo) extraBits.push(`${t.x.label} ${t.items.length}건`);
            lastUndo = null;       /* 되돌리기 링 맨 위가 바뀌었으니 [가져오기 되돌리기] 는 끕니다 (아래 [되돌리기] 로 한 단계씩) */
          }
          closeModal();
          rerender();
          const bits = [];
          if (res.meCount) bits.push(`내 정보 ${res.meCount}칸`);
          if (res.dataCount) bits.push(`이력서 ${res.dataCount}줄`);
          bits.push(...extraBits);
          toast(`${bits.join(" · ")} 반영했습니다.${res.autoLocked ? " 내 정보는 바로 잠갔습니다 🔒" : ""}`, "good", 5200);
        }
      });
    },
  });
}
