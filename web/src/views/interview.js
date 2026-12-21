import { materials, S, commit, saveData, uid } from "../store.js";
import { esc, attr, when, confirmAsk, emptyState } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { uiGet, uiSet } from "../ui/uistate.js";
import { activeJd } from "../progress.js";
import { QUESTION_SEEDS, REVERSE_QS } from "../seed.js";
import { countChars, keyHits, speakSeconds } from "../lib/writing.js";
import { renderBridge, bridgeActions } from "../ui/bridge.js";
import { IVQ_ID } from "../research/questions.js";
import { safeHref } from "../jobs/link.js";

const KINDS = ["직무", "경험", "기술", "인성"];

/** 웹에서 찾아 넣은 기출이면 회사·출처 표시 */
function sourceChip(q) {
  const h = q.source && safeHref(q.source.url);
  if (!h) return "";
  return `<a class="chip chip-slate" href="${attr(h)}" target="_blank" rel="noopener noreferrer"
    title="${attr(`${q.source.asOf || ""} AI가 찾은 기출 — 출처를 확인하세요`)}" style="text-decoration:none">기출${q.source.company ? ` · ${esc(q.source.company)}` : ""}</a>`;
}

function pickFrom(ids, n) {
  const pool = [...ids];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

function answerStats(q, extraKeys) {
  const hits = keyHits(q.answer, [...(q.keys || []), ...extraKeys]);
  return hits.map(h => `<span class="chip ${h.ok ? "chip-moss" : "chip-outline"}">${h.ok ? "✓ " : ""}${esc(h.k)}</span>`).join("") +
    `<span class="hint row-end">약 ${speakSeconds(q.answer)}초</span>`;
}

function qBlock(q, extraKeys) {
  const i = materials().interview.questions.indexOf(q);
  const p = `interview.questions.${i}`;
  return `
    <div class="entry">
      <div class="entry-head">
        <span class="chip">${esc(q.kind || "기타")}</span>
        <span class="entry-title" style="white-space:normal">${esc(q.q)}</span>
        ${sourceChip(q)}
      </div>
      <textarea id="iv-a-${attr(q.id)}" rows="4" data-bind="${p}.answer" class="writing-input"
        aria-label="${attr((q.q || "면접 질문") + " 답변")}" placeholder="답변">${esc(q.answer || "")}</textarea>
      <div class="row answer-stats">${answerStats(q, extraKeys)}</div>
      ${when(q.prevAnswer, () => `
        <details style="margin-top:6px"><summary class="hint" style="cursor:pointer">이전 답변</summary>
          <div class="hint" style="white-space:pre-wrap;margin-top:4px;color:var(--ink-2)">${esc(q.prevAnswer)}</div>
          <button type="button" class="btn btn-ghost btn-sm" data-act="iv-prev-restore" data-id="${attr(q.id)}" style="margin-top:4px">답변 복원</button>
        </details>`)}
    </div>`;
}

export function render() {
  const qs = materials().interview.questions;
  const picked = uiGet("iv.picked", []).map((id) => qs.find((q) => q.id === id)).filter(Boolean);
  const jd = activeJd();
  const jdKeys = materials().interview.keywords.map((k) => k.text);
  const useJd = uiGet("iv.useJd", true);
  const extra = useJd ? jdKeys.slice(0, 6) : [];
  const intro = materials().interview.intro || "";
  const introSecs = speakSeconds(intro);
  const kindF = uiGet("iv.kind", "");
  const coNews = ((jd && jd.companyInfo && jd.companyInfo.facts) || []).filter((f) => f.kind === "소식" || f.kind === "서비스").slice(0, 4);

  return `
    <div class="view-head">
      <h1>면접</h1>
    </div>

    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>1분 자기소개</h2>
          <span id="iv-duration" class="panel-hint ${introSecs > 70 ? "dday-soon" : ""}">약 ${introSecs}초</span></div>
        <div class="panel-body">
          <textarea id="iv-intro" rows="5" data-bind="interview.intro"
            aria-label="1분 자기소개" placeholder="1분 자기소개" class="writing-input">${esc(intro)}</textarea>
          <div class="counter" style="margin-top:6px" id="iv-intro-counter">
            <span>공백 포함 <b>${countChars(intro).withSpace}</b></span><span>공백 제외 <b>${countChars(intro).noSpace}</b></span>
          </div>
        </div>
      </section>

      <section class="panel panel-flush">
        <div class="panel-head"><h2>예상질문 뽑기</h2>
          <div class="row">
            ${[1, 3, 5].map((n) => `<button class="btn btn-sm${n === 3 ? " btn-primary" : ""}" type="button" data-act="iv-pick" data-n="${n}">${n}문항</button>`).join("")}
            ${when(qs.some((q) => q.source), `<button class="btn btn-sm" type="button" data-act="iv-pick" data-n="3" data-only="src">기출만 3문항</button>`)}
          </div>
        </div>
        <div class="panel-body">
          ${when(jdKeys.length, `<div style="padding:12px 16px 0">
            <label class="row check-label">
              <input type="checkbox" data-ui="iv.useJd" data-rerender="1" ${useJd ? "checked" : ""}>
              선택한 공고 키워드도 확인 (${esc(jdKeys.slice(0, 6).join(", "))})</label></div>`)}
          ${qs.length === 0
            ? emptyState("질문이 없습니다", "자주 나오는 15문항으로 채울 수 있습니다.",
                `<button class="btn btn-sm" type="button" data-act="iv-seed">기본 질문 채우기</button>`)
            : picked.length
              ? picked.map((q) => qBlock(q, extra)).join("")
              : `<p class="hint panel-empty">등록한 질문 ${qs.length}개</p>`}
        </div>
      </section>

      <details class="panel" ${uiGet("iv.allOpen", false) ? "open" : ""} data-ui-details="iv.allOpen">
        <summary class="panel-head">
          <h2>전체 질문 · 직접 추가</h2><span class="panel-hint">${qs.length}문항</span></summary>
        <div class="panel-body stack-s">
          <div class="row">${["", ...KINDS].map((k) => `<button type="button" class="chip chip-btn" data-act="iv-kind" data-k="${attr(k)}" aria-pressed="${k === kindF}">${esc(k || "전체")}</button>`).join("")}</div>
          <div class="rows">${qs.filter((q) => !kindF || q.kind === kindF).map((q) => {
            const i = qs.indexOf(q);
            const k = String(q.id || `i${i}`).replace(/[^A-Za-z0-9_-]/g, "_");
            return `
            <div class="row-item">
              <span class="chip">${esc(q.kind || "기타")}</span>
              <div class="row-item-main">
                <input type="text" id="iv-q-${k}" value="${attr(q.q)}" data-bind="interview.questions.${i}.q" aria-label="질문">
                <input type="text" id="iv-k-${k}" value="${attr((q.keys || []).join(", "))}" data-iv-keys="${i}" aria-label="핵심 키워드" placeholder="핵심 키워드, 쉼표로" class="sub-input">
              </div>
              <span class="row-item-side" data-status="${i}">${String(q.answer || "").trim().length >= 50 ? `<span class="chip chip-moss">답함</span>` : ""}</span>
              <button class="icon-btn icon-btn-danger" type="button" data-act="iv-del" data-i="${i}" title="삭제" aria-label="질문 삭제"><span aria-hidden="true">✕</span></button>
            </div>`;
          }).join("")}</div>
          <div class="row"><button class="btn btn-sm" type="button" data-act="iv-add">+ 질문 추가</button></div>
        </div>
      </details>

      ${renderBridge(IVQ_ID, { collapsed: true })}

      <div class="split">
        <section class="panel">
          <div class="panel-head"><h2>역질문</h2></div>
          <div class="panel-body">
            <textarea rows="6" data-bind="interview.reverseQs" data-lines="1" aria-label="역질문, 한 줄에 하나">${esc((materials().interview.reverseQs || []).join("\n"))}</textarea>
            ${when(!(materials().interview.reverseQs || []).length, `<button class="btn btn-sm" type="button" data-act="iv-rev-seed" style="margin-top:8px">예시 4개 넣기</button>`)}
            ${when(coNews.length, () => `<div class="hint" style="margin-top:10px">
              <b>${esc(jd?.company)}</b> 최근 소식 — 역질문 거리로 쓸 수 있습니다:<br>
              ${coNews.map((f) => `· ${esc(f.text)}${f.date ? ` (${esc(f.date)})` : ""}`).join("<br>")}</div>`)}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>공고에서 가져온 키워드</h2><span class="panel-hint">공고 담을 때 [면접 질문용 키워드로 저장]</span></div>
          <div class="panel-body">
            ${materials().interview.keywords.length
              ? `<div class="row">${materials().interview.keywords.map((k, i) => `<span class="chip">${esc(k.text)}
                  <button type="button" class="linkish" data-act="iv-kw-del" data-i="${i}" aria-label="빼기" style="text-decoration:none">×</button></span>`).join("")}</div>`
              : `<p class="hint compact-hint">저장한 키워드가 없습니다.</p>`}
          </div>
        </section>
      </div>
    </div>`;
}

export function updateField(root, el) {
  if (el.id === "iv-intro") {
    const n = countChars(el.value);
    const secs = speakSeconds(el.value);
    const duration = root.querySelector("#iv-duration");
    duration.textContent = "약 " + secs + "초";
    duration.classList.toggle("dday-soon", secs > 70);
    const [total, compact] = root.querySelectorAll("#iv-intro-counter b");
    total.textContent = n.withSpace;
    compact.textContent = n.noSpace;
    return true;
  }
  const answer = /^interview\.questions\.(\d+)\.answer$/.exec(el.dataset.bind);
  if (!answer) return false;
  const iv = materials().interview;
  const q = iv.questions[Number(answer[1])];
  if (!q) return true;
  const extra = uiGet("iv.useJd", true) ? iv.keywords.slice(0, 6).map(k => k.text) : [];
  if (el.nextElementSibling) el.nextElementSibling.innerHTML = answerStats(q, extra);
  const status = root.querySelector(`[data-status="${answer[1]}"]`);
  if (status) status.innerHTML = el.value.trim().length >= 50 ? '<span class="chip chip-moss">답함</span>' : "";
  return true;
}

let mounted = false;
export function mount() {
  if (mounted) return;
  mounted = true;
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.dataset || t.dataset.ivKeys === undefined) return;
    if (t.closest("[data-bound-group]")?.dataset.boundGroup !== S.groupId) return;
    const q = materials().interview.questions[Number(t.dataset.ivKeys)];
    if (!q) return;
    q.keys = t.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
    saveData();
    rerender();
  });
}

export const actions = {
  ...bridgeActions,
  "iv-pick": ({ dataset }) => {
    const n = Number(dataset.n) || 3;
    const questions = materials().interview.questions.filter(q => dataset.only !== "src" || q.source);
    uiSet("iv.picked", pickFrom(questions.map(q => q.id), n));
    rerender();
  },
  "iv-prev-restore": ({ dataset }) => {
    const q = materials().interview.questions.find((x) => x.id === dataset.id);
    if (!q || !q.prevAnswer) return;
    commit("면접 답변 되돌리기", () => { const now = q.answer; q.answer = q.prevAnswer; q.prevAnswer = now; });
    rerender();
  },
  "iv-kind": ({ dataset }) => { uiSet("iv.kind", dataset.k); rerender(); },
  "iv-seed": () => { commit("면접 기본 질문", () => { materials().interview.questions = QUESTION_SEEDS(); }); rerender(); },
  "iv-rev-seed": () => { materials().interview.reverseQs = REVERSE_QS(); saveData(); rerender(); },
  "iv-add": () => {
    materials().interview.questions.push({ id: uid("q"), kind: "직무", q: "새 질문", keys: [], answer: "" });
    uiSet("iv.allOpen", true);
    saveData();
    rerender();
  },
  "iv-del": async ({ dataset }) => {
    const q = materials().interview.questions[Number(dataset.i)];
    if (!q) return;
    if (String(q.answer || "").trim()) {
      const ok = await confirmAsk({ title: "작성한 답변이 있는 질문을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    const qs = materials().interview.questions;
    const idx = qs.indexOf(q);
    if (idx < 0) return;
    commit("면접 질문 삭제", () => { qs.splice(idx, 1); });
    rerender();
  },
  "iv-kw-del": ({ dataset }) => {
    materials().interview.keywords.splice(Number(dataset.i), 1);
    saveData();
    rerender();
  },
};
