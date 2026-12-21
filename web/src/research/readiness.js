import { materials as groupMaterials } from "../store.js";
import { jobKey } from "../materials.js";
/* ============================================================
   research/readiness.js — ⑤ 내 준비 상태 평가
   ------------------------------------------------------------
   타겟 공고 요구역량 + 내 경험·자소서·면접 답변 → AI 가
   종합 점수 · 강점 · 부족한 것 · 다음에 할 일을 평가합니다. 웹 검색 없음.

   [지어낸 칭찬을 막습니다]
   강점마다 근거가 된 "내 경험 제목" 을 그대로 적게 하고, 실제로 없는 경험을
   근거로 든 강점은 버립니다. 부족한 것은 공고 요구역량 문장과 맞춰 봅니다.
   여러 AI 답을 이어 붙이면 점수는 평균, 부족한 것은 합칩니다.
   저장: jd.readiness = { overall, strengths:[{text, exp}], gaps:[{text, req, action, ais}], next:[], asOf, ais }
   ============================================================ */

import { S, commit, todayStr } from "../store.js";
import { esc, when, toast, meter } from "../ui/dom.js";
import { createBridge } from "../ui/bridge.js";
import { activeJd } from "../progress.js";
import { parseJsonMulti } from "../lib/json.js";
import { normKey, aiLabel } from "./common.js";
import { profileSummary, aiPreamble } from "./profile.js";

export const READY_SCHEMA = "jobkit-readiness-v1";
export const READY_ID = "ai-ready";

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

function materials(jd) {
  const selected = groupMaterials(jobKey(jd.id));
  const exps = S.experiences.filter((e) => e.title).map((e) =>
    `### ${e.title} (${[e.kind, e.period].filter(Boolean).join(" · ")})\n한 일: ${String(e.did || "").split("\n").join(" / ")}\n결과: ${String(e.result || "").split("\n").join(" / ")}`);
  const covers = (selected?.cover || []).filter((c) => String(c.text || "").trim().length >= 50)
    .map((c) => `### ${c.q} (${String(c.text).length}자)\n${String(c.text).slice(0, 600)}`);
  const answered = (selected?.interview.questions || []).filter((q) => String(q.answer || "").trim().length >= 30);
  const ivs = answered.slice(0, 6).map((q) => `- Q. ${q.q}\n  A. ${String(q.answer).slice(0, 300)}`);
  return { exps, covers, ivs, answeredN: answered.length };
}

export function buildReadinessPrompt(jd, today = todayStr()) {
  const m = materials(jd);
  const reqs = (jd.requirements || []).filter((r) => !r.retired).map((r) => `- ${r.text}${r.must ? " (필수)" : " (우대)"}`).join("\n");
  return `${aiPreamble({ web: false })}

## 할 일
채용 담당자의 눈으로 아래 [공고] 에 대해 나의 **지금 준비 상태**를 냉정하게 평가해 주세요. 웹 검색은 필요 없습니다.
- overall: 서류 통과 가능성 0~100
- strengths: 강점 2~4개. **exp 에 근거가 된 [내 경험] 의 제목을 글자 그대로** 적으세요. 없는 경험을 지어내면 앱이 버립니다.
- gaps: 부족한 것 3~5개. req 에 관련된 [공고] 요구역량 문장을 그대로, action 에 "이번 주에 할 수 있는 구체적인 일" 한 줄.
- next: 우선순위대로 다음 할 일 3개.
- 칭찬으로 채우지 말고, 근거 없는 추측은 하지 마세요.

## 공고
${jd.company} · ${jd.title}
주요업무: ${(jd.duties || []).join(" / ") || "(없음)"}
요구역량:
${reqs || "(없음)"}

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary({ withJd: false })}

## 내 경험
${m.exps.join("\n\n") || "(없음)"}

## 자기소개서 (쓴 문항만, 앞부분)
${m.covers.join("\n\n") || "(아직 없음)"}

## 면접 답변 (${m.answeredN}개 중 일부)
${m.ivs.join("\n") || "(아직 없음)"}

## 출력 형식
{
  "schema": "${READY_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${today}",
  "overall": 0,
  "strengths": [ { "text": "", "exp": "내 경험 제목 그대로" } ],
  "gaps": [ { "text": "", "req": "공고 요구역량 문장 그대로", "action": "" } ],
  "next": ["", "", ""]
}`;
}

export function validateReadiness(text, jd) {
  const blocks = [];
  const warns = [];
  const parsed = parseJsonMulti(text);
  const objs = parsed.values.filter((v) => v && v.schema === READY_SCHEMA);
  if (!objs.length) {
    const e = parsed.errors[0];
    blocks.push({ msg: e ? `${esc(e.error)}${e.near ? `<br>문제 위치 근처: <code>${esc(e.near)}</code>` : ""}`
      : `schema 가 <code>${READY_SCHEMA}</code> 인 답을 찾지 못했습니다.` });
    return { blocks, warns, data: null };
  }
  const expTitles = S.experiences.map((e) => e.title).filter(Boolean);
  const reqTexts = (jd.requirements || []).filter((r) => !r.retired).map((r) => r.text);
  const matchExp = (t) => expTitles.find((x) => normKey(x) === normKey(t) || (normKey(t).length >= 6 && normKey(x).includes(normKey(t))));
  const matchReq = (t) => reqTexts.find((x) => normKey(x) === normKey(t) || (normKey(t).length >= 4 && (normKey(x).includes(normKey(t)) || normKey(t).includes(normKey(x)))));

  const scores = [];
  const ais = [];
  const strengths = new Map();
  const gaps = new Map();
  const next = [];
  let fakeExp = 0;
  let asOf = "";
  for (const o of objs) {
    const ai = s(o.ai).toLowerCase() || `ai${ais.length + 1}`;
    ais.push(ai);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s(o.asOf)) && s(o.asOf) > asOf) asOf = s(o.asOf);
    const n = Number(o.overall);
    if (Number.isFinite(n)) scores.push(Math.max(0, Math.min(100, Math.round(n))));
    for (const st of list(o.strengths)) {
      const exp = matchExp(s(st && st.exp));
      if (!exp) { fakeExp += 1; continue; }
      const k = normKey(st.text).slice(0, 40);
      if (k && !strengths.has(k)) strengths.set(k, { text: s(st.text).slice(0, 160), exp });
    }
    for (const g of list(o.gaps)) {
      const t = s(g && g.text);
      if (!t) continue;
      const k = normKey(t).slice(0, 30);
      const prev = gaps.get(k);
      if (prev) { if (!prev.ais.includes(ai)) prev.ais.push(ai); continue; }
      gaps.set(k, { text: t.slice(0, 160), req: matchReq(s(g.req)) || "", action: s(g.action).slice(0, 160), ais: [ai] });
    }
    for (const x of list(o.next)) if (s(x) && next.length < 5 && !next.some((y) => normKey(y) === normKey(x))) next.push(s(x).slice(0, 160));
  }
  const overall = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const spread = scores.length > 1 ? Math.max(...scores) - Math.min(...scores) : 0;
  if (fakeExp) warns.push(`내 경험 목록에 없는 경험을 근거로 든 강점 ${fakeExp}개는 뺐습니다.`);
  if (spread >= 20) warns.push(`AI 마다 점수 차이가 큽니다 (${Math.min(...scores)}~${Math.max(...scores)}점). 평균을 씁니다.`);
  const noReq = [...gaps.values()].filter((g) => !g.req).length;
  if (noReq) warns.push(`공고 요구역량과 연결되지 않은 '부족한 것' ${noReq}개가 있습니다 — 일반적인 조언일 수 있습니다.`);
  if (overall === null && !gaps.size) {
    blocks.push({ msg: "점수도, 부족한 것도 없는 답입니다." });
    return { blocks, warns, data: null };
  }
  const gapList = [...gaps.values()].sort((a, b) => b.ais.length - a.ais.length);
  return { blocks, warns, data: { overall, spread, strengths: [...strengths.values()], gaps: gapList, next, asOf: asOf || todayStr(), ais } };
}

export function readinessHTML(r) {
  if (!r) return "";
  return `
    <div class="stack-s">
      ${when(r.overall !== null, () => meter(`서류 통과 가능성 (AI ${r.ais.map(aiLabel).join("·")} 평가)`, r.overall, 100))}
      ${when(r.gaps.length, `<div><div class="section-label">부족한 것</div>
        ${r.gaps.map((g) => `<div style="font-size:14px;margin-bottom:6px">· ${esc(g.text)}
          ${when(g.ais.length >= 2, `<span class="chip chip-moss" style="font-size:11px;padding:0 6px">교차</span>`)}
          ${when(g.req, `<div class="hint">공고: ${esc(g.req)}</div>`)}
          ${when(g.action, `<div class="hint" style="color:var(--moss)">→ ${esc(g.action)}</div>`)}</div>`).join("")}</div>`)}
      ${when(r.strengths.length, `<div><div class="section-label">강점</div>
        ${r.strengths.map((x) => `<div class="hint" style="color:var(--ink-2)">· ${esc(x.text)} <span class="muted">— ${esc(x.exp)}</span></div>`).join("")}</div>`)}
      ${when(r.next.length, `<div><div class="section-label">다음에 할 일</div><ol style="margin:0;font-size:14px">${r.next.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>`)}
      <p class="hint compact-hint">평가 날짜 ${esc(r.asOf)}</p>
    </div>`;
}

createBridge({
  id: READY_ID,
  title: "AI로 내 준비 상태 평가받기",
  needsConsent: true,     /* 자소서·면접 답변 원문이 들어갑니다 */
  steps: [
    "경험과 작성한 답변 일부가 프롬프트에 포함됩니다.",
    "AI 응답을 붙여넣고 평가를 확인합니다.",
  ],
  ctx: () => ({ jd: activeJd(), today: todayStr() }),
  ready: ({ jd }) => (jd && (jd.requirements || []).some((r) => !r.retired)
    ? { ok: true } : { ok: false, html: `<p class="hint compact-hint">선택한 공고에 요구역량을 추가해 주세요.</p>` }),
  buildPrompts: ({ jd, today }) => [{ title: `준비 상태 평가 — ${jd.company}`, text: buildReadinessPrompt(jd, today) }],
  validate: (text, { jd }) => validateReadiness(text, jd),
  preview: (r) => readinessHTML(r),
  applyLabel: "평가 저장",
  apply(r, { jd }) {
    commit("준비 상태 평가 저장", () => { jd.readiness = r; });
    toast("평가를 저장했습니다.", "good");
    return true;
  },
});
