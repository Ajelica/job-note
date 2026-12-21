import { materials, S, commit, saveData, uid } from "../store.js";
import { esc, attr, when, toast, confirmAsk, emptyState } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { uiGet, uiSet } from "../ui/uistate.js";
import { createBridge, renderBridge, bridgeActions, bridgeState, refreshPrompt } from "../ui/bridge.js";
import { activeJd, coverWritten } from "../progress.js";
import { COVER_TEMPLATE } from "../seed.js";
import { parseJsonLoose } from "../lib/json.js";
import { stripWs } from "../lib/textnorm.js";
import { safeHref } from "../jobs/link.js";
import { companyFactsHTML, companyFactsText } from "../research/company.js";
import { COVERQ_ID } from "../research/questions.js";
import { countChars, keyHits } from "../lib/writing.js";

/** STAR 자동 추정 — 문장 속 신호어로 대강 봅니다 */
export function starCheck(text) {
  const t = String(text || "");
  return [
    { k: "S", label: "상황", ok: /(당시|상황|문제|배경|때\b|때,|했을 때|과정에서|불편|어려움)/.test(t) },
    { k: "T", label: "역할", ok: /(맡|역할|담당|목표|책임|제가 한|주도)/.test(t) },
    { k: "A", label: "행동", ok: /(분석|개선|제안|만들|정리|설계|조율|기획|시도|바꾸|도입|작성)/.test(t) },
    { k: "R", label: "결과", ok: /(\d+\s*(%|건|명|배|원|시간|분|회|점|위)|결과|성과|줄였|늘렸|향상|단축|달성)/.test(t) },
  ];
}

function counterHTML(c, limit) {
  const n = countChars(c.text);
  const over = limit && n.withSpace > limit;
  return `<div class="counter${over ? " counter-over" : ""}" id="cover-counter">
    <span>공백 포함 <b>${n.withSpace.toLocaleString()}</b>${limit ? ` / ${Number(limit).toLocaleString()}` : ""}</span>
    <span>공백 제외 <b>${n.noSpace.toLocaleString()}</b></span>
    <span>${n.bytes.toLocaleString()} byte</span>
    ${when(over, `<span style="color:var(--signal-ink)">${(n.withSpace - limit).toLocaleString()}자 넘침</span>`)}
  </div>`;
}

const REVIEW_SCHEMA = "jobkit-cover-review-v1";
function curIdx() {
  const idx = materials().cover.findIndex(c => c.id === uiGet("cover.id"));
  if (idx >= 0) return idx;
  uiSet("cover.id", materials().cover[0]?.id || "");
  return 0;
}
function reviewContext() {
  const c = materials().cover[curIdx()];
  const app = S.applications.find(a => "app:" + a.id === S.groupId) || null;
  const jd = activeJd() || (app?.jdId ? S.jds.find(j => j.id === app.jdId) : null) || null;
  const key = JSON.stringify([S.groupId, jd?.id || app?.id, c?.id, c?.q, c?.limit, c?.text]);
  const state = bridgeState("ai-cover");
  if (key !== state.reviewKey) {
    state.reviewKey = key;
    state.requestId = uid("review");
  }
  return { c, jd, app, requestId: state.requestId };
}

createBridge({
  id: "ai-cover",
  title: "AI 첨삭 받기",
  needsConsent: true,
  steps: [
    "프롬프트를 AI에 붙여넣습니다.",
    "응답을 붙여넣고 첨삭본을 확인합니다.",
  ],
  ctx: reviewContext,
  target: ctx => ctx.requestId,
  ready: ({ c }) => (c && String(c.text || "").trim().length >= 50 ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">50자 이상 작성해 주세요.</p>` }),
  buildPrompts: ({ c, jd, app, requestId }) => {
    const exps = S.experiences.slice(0, 8).map((e) => `- ${e.title}: ${e.summary || ""} ${e.result ? `(결과: ${String(e.result).split("\n").join(" / ")})` : ""}`).join("\n");
    const jdText = jd
      ? `${jd.company} · ${jd.title}\n주요업무: ${(jd.duties || []).join(" / ")}\n요구역량: ${(jd.requirements || []).filter((r) => !r.retired).map((r) => r.text).join(" / ")}\n키워드: ${(jd.keywords || []).join(", ")}`
      : app
        ? `${app.company || ""} · ${app.title || ""} (공고 본문 미연결)`
        : "(없음)";
    return [{ title: "첨삭 프롬프트", text: `당신은 신입 채용 자기소개서를 첨삭하는 코치입니다. 아래 [내 글] 을 첨삭해 JSON 하나만 출력하세요. 설명·코드펜스 없이.

규칙
1. issues 의 quote 에는 [내 글] 에서 문제가 되는 부분을 **글자 그대로** 복사하세요 (앱이 실제로 있는지 확인합니다).
2. [내 경험] 에 없는 경험·숫자를 새로 만들어 넣지 마세요. 부족하면 "여기에 ○○ 수치를 넣으세요" 처럼 빈칸으로 안내하세요.
3. rewrite 는 글자 제한 ${c.limit || "없음"}자(공백 포함) 안에서 다시 쓴 전체 글입니다.
4. starMissing 에는 STAR(상황 S·역할 T·행동 A·결과 R) 중 빠진 것의 글자(S/T/A/R)를 넣으세요.

requestId는 그대로 유지하세요.
{ "schema": "${REVIEW_SCHEMA}", "requestId": "${requestId}", "summary": "한두 문장 총평",
  "issues": [ { "quote": "", "problem": "", "suggestion": "" } ],
  "starMissing": [""], "rewrite": "" }

[문항] ${c.q} (글자 제한 ${c.limit || "없음"}자)

[선택한 공고]
${jdText}

[회사 조사 — 출처가 있는 사실만. 지원 동기에 쓸 때 이 밖의 사실은 만들지 마세요]
${(jd && companyFactsText(jd)) || "(없음)"}

[내 경험]
${exps || "(없음)"}

[내 글]
<<<
${c.text}
>>>` }];
  },
  validate(text, { c, requestId }) {
    const blocks = [];
    const warns = [];
    const p = parseJsonLoose(text);
    if (!p.ok) {
      blocks.push({ msg: `${esc(p.error)}${p.near ? `<br>문제 위치 근처: <code>${esc(p.near)}</code>` : ""}` });
      return { blocks, warns, data: null };
    }
    const o = p.value || {};
    if (o.schema !== REVIEW_SCHEMA) {
      blocks.push({ msg: `schema 가 <code>${esc(o.schema || "(없음)")}</code> 입니다. <code>${REVIEW_SCHEMA}</code> 이어야 합니다.` });
      return { blocks, warns, data: null };
    }
    if (!c || o.requestId !== requestId) {
      return { blocks: [{ msg: "현재 공고·문항·원문과 일치하지 않습니다. 새 프롬프트로 요청해 주세요." }], warns, data: null };
    }
    const mine = stripWs(c.text);
    const issues = [];
    let fake = 0;
    for (const it of Array.isArray(o.issues) ? o.issues : []) {
      const q = String(it && it.quote || "").trim();
      if (q && !mine.includes(stripWs(q))) { fake += 1; continue; }
      issues.push({ quote: q, problem: String(it.problem || ""), suggestion: String(it.suggestion || "") });
    }
    if (fake) warns.push(`내 글에 없는 문장을 인용한 지적 ${fake}개는 뺐습니다.`);
    const rewrite = String(o.rewrite || "").trim();
    const n = countChars(rewrite).withSpace;
    if (rewrite && c.limit && n > c.limit) warns.push(`첨삭본이 ${n}자로 제한(${c.limit}자)을 넘습니다.`);
    return { blocks, warns, data: { summary: String(o.summary || ""), issues, rewrite,
      starMissing: (Array.isArray(o.starMissing) ? o.starMissing : []).map(String).filter((x) => /^[STAR]$/.test(x)) } };
  },
  preview(d) {
    return `
      ${when(d.summary, `<p style="margin:0 0 8px"><b>총평</b> ${esc(d.summary)}</p>`)}
      ${when(d.starMissing.length, `<p class="hint" style="margin:0 0 8px">빠진 STAR: ${esc(d.starMissing.join(", "))}</p>`)}
      ${d.issues.map((it) => `<div style="border-top:1px solid var(--rule);padding:8px 0">
        ${when(it.quote, `<div class="hint">“${esc(it.quote)}”</div>`)}
        <div>${esc(it.problem)}</div>
        ${when(it.suggestion, `<div class="hint" style="color:var(--moss)">→ ${esc(it.suggestion)}</div>`)}
      </div>`).join("")}
      ${when(d.rewrite, `<details style="margin-top:8px"><summary class="hint" style="cursor:pointer">첨삭본 보기 (${countChars(d.rewrite).withSpace}자)</summary>
        <div style="white-space:pre-wrap;margin-top:6px;font-size:14px">${esc(d.rewrite)}</div></details>`)}`;
  },
  applyLabel: "첨삭본으로 바꾸기",
  apply(d, { c }) {
    if (!d.rewrite) { toast("응답에 첨삭본이 없습니다.", "info"); return false; }
    commit("자소서 첨삭 반영", () => { c.text = d.rewrite; });
    toast("첨삭본을 반영했습니다.", "good");
    return true;
  },
});

export function render() {
  if (!materials().cover.length) {
    return `<div class="view-head"><h1>자기소개서</h1></div>
      ${emptyState("문항이 없습니다", "",
        `<button type="button" class="btn btn-primary btn-sm" data-act="cover-add">문항 추가</button>
         <button type="button" class="btn btn-sm" data-act="cover-template">기본 6문항 채우기</button>`)}
      ${renderBridge(COVERQ_ID)}`;
  }
  const i = curIdx();
  const c = materials().cover[i];
  const jd = activeJd();
  const kws = jd?.keywords || [];

  return `
    <div class="view-head">
      <h1>자기소개서 <small class="hint" id="cover-total">${coverWritten()}/${materials().cover.length}문항</small></h1>
      <div class="view-actions" role="group" aria-label="문항 고르기">
        ${materials().cover.map((x, k) => {
          const q = x.q || "새 문항";
          return `<button type="button" class="chip chip-btn" data-act="cover-pick" data-i="${k}" aria-pressed="${k === i}"
            title="${attr(q)}">${questionLabel(x, k)}</button>`;
        }).join("")}
        <button type="button" class="btn btn-sm btn-ghost" data-act="cover-add">+ 문항</button>
      </div>
    </div>

    <div class="split-wide">
      <section class="panel">
        <div class="panel-body stack-s">
          <div class="fields">
            <div class="field field-wide"><label for="cv-q">문항</label>
              <input id="cv-q" type="text" value="${attr(c.q)}" data-bind="cover.${i}.q"></div>
            <div class="field"><label for="cv-limit">글자 제한 (공백 포함)</label>
              <input id="cv-limit" type="number" min="0" step="50" value="${attr(c.limit || "")}" data-bind="cover.${i}.limit"></div>
          </div>
          <div class="field field-wide">
            <label for="cv-text">내 글</label>
            <textarea id="cv-text" rows="16" data-bind="cover.${i}.text" class="writing-input">${esc(c.text)}</textarea>
            ${counterHTML(c, Number(c.limit) || 0)}
          </div>
          <div class="row">
            <button class="btn btn-sm" type="button" data-act="cover-copy">글 복사</button>
            <button class="btn btn-ghost btn-sm row-end" type="button" data-act="cover-del">문항 삭제</button>
          </div>
        </div>
      </section>

      <div class="stack-s">
        <section class="panel"><div class="panel-body stack-s">
          <div class="section-label" style="margin:0">STAR 확인 <span class="muted" style="text-transform:none;letter-spacing:0">· 자동 추정</span></div>
          <div class="row" id="cover-star">${starHTML(c.text)}</div>
        </div></section>

        ${when(kws.length, () => `<section class="panel"><div class="panel-body stack-s">
          <div class="section-label" style="margin:0">선택한 공고 키워드 · ${esc(jd.company)}</div>
          <div class="row" id="cover-keywords">${keywordHTML(c.text, kws)}</div>
        </div></section>`)}

        ${when(c.memo, `<section class="panel panel-quiet"><div class="panel-body">
          <div class="section-label">문항 메모</div><p style="margin:0;font-size:14px;white-space:pre-line">${esc(c.memo)}</p>
          ${when(c.source && safeHref(c.source.url), () => `<p class="hint" style="margin:6px 0 0">
            ${esc(c.source.company || "")} 문항 · <a href="${attr(safeHref(c.source.url))}" target="_blank" rel="noopener noreferrer">출처</a> · ${esc(c.source.asOf || "")}</p>`)}
          </div></section>`)}

        ${when(jd && jd.companyInfo && (jd.companyInfo.facts || []).length, () => `
          <details class="panel" data-ui-details="cover.coOpen" ${uiGet("cover.coOpen", /동기|지원/.test(c.q)) ? "open" : ""}>
            <summary class="panel-head"><h3>회사 조사 · ${esc(jd.company)}</h3></summary>
            <div class="panel-body">${companyFactsHTML(jd, { max: 6 })}</div>
          </details>`)}

        ${renderBridge("ai-cover", { collapsed: true })}
        ${renderBridge(COVERQ_ID, { collapsed: true })}
      </div>
    </div>`;
}

function questionLabel(c, i) {
  const q = c.q || "새 문항";
  const short = q.length > 18 ? q.slice(0, 17) + "…" : q;
  return `${i + 1}. ${esc(short)} <span class="muted">${countChars(c.text).withSpace}</span>`;
}

function starHTML(text) {
  return starCheck(text).map(s =>
    `<span class="chip ${s.ok ? "chip-moss" : "chip-outline"}">${s.ok ? "✓" : "·"} ${s.k} ${esc(s.label)}</span>`).join("");
}

function keywordHTML(text, keywords) {
  return keyHits(text, keywords).map(({ k, ok }) =>
    `<span class="chip ${ok ? "chip-moss" : ""}">${ok ? "✓ " : ""}${esc(k)}</span>`).join("");
}

export function updateField(root, el, changed) {
  if (!el.dataset.bind.startsWith("cover.")) return false;
  const i = curIdx(), cover = materials().cover, c = cover[i];
  if (!c || changed) return true;
  const button = root.querySelector('[data-act="cover-pick"][aria-pressed="true"]');
  if (button) {
    button.title = c.q || "새 문항";
    button.innerHTML = questionLabel(c, i);
  }
  const totalEl = root.querySelector("#cover-total");
  if (totalEl) totalEl.textContent = coverWritten() + "/" + cover.length + "문항";
  const counterEl = root.querySelector("#cover-counter");
  if (counterEl) counterEl.outerHTML = counterHTML(c, Number(c.limit) || 0);
  if (el.id === "cv-text") {
    const starEl = root.querySelector("#cover-star");
    if (starEl) starEl.innerHTML = starHTML(c.text);
    const keywords = root.querySelector("#cover-keywords");
    if (keywords) keywords.innerHTML = keywordHTML(c.text, activeJd()?.keywords || []);
  }
  // 원문이 바뀐 첨삭은 즉시 무효화한다. 클릭 중인 버튼이나 본문은 교체하지 않는다.
  refreshPrompt(root.querySelector("#ai-cover"));
  return true;
}

export const actions = {
  ...bridgeActions,
  "cover-pick": ({ dataset }) => { uiSet("cover.id", materials().cover[Number(dataset.i)]?.id); rerender(); },
  "cover-add": () => {
    materials().cover.push({ id: uid("cv"), q: "새 문항", limit: 700, text: "", memo: "" });
    saveData();
    uiSet("cover.id", materials().cover.at(-1).id);
    rerender();
    setTimeout(() => document.querySelector("#cv-q")?.select(), 30);
  },
  "cover-del": async () => {
    const i = curIdx();
    const c = materials().cover[i];
    if (!c) return;
    if (c.text.trim()) {
      const ok = await confirmAsk({ title: "문항을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    if (!materials().cover.includes(c)) return;
    commit("자소서 문항 지우기", () => { materials().cover.splice(materials().cover.indexOf(c), 1); });
    uiSet("cover.id", materials().cover[Math.max(0, i - 1)]?.id);
    rerender();
  },
  "cover-copy": async () => {
    const { copyWithToast } = await import("../ui/dom.js");
    const c = materials().cover[curIdx()];
    if (c) copyWithToast(c.text, "글을 복사했습니다.");
  },
  "cover-template": () => {
    commit("자소서 기본 문항", () => { materials().cover = COVER_TEMPLATE(); });
    rerender();
  },
};
