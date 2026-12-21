import { materials } from "../store.js";
/* ============================================================
   research/questions.js — ③ 기업별 자소서 문항 · ④ 면접 기출 질문 찾기
   ------------------------------------------------------------
   타겟 회사(없으면 희망 직무)로 AI 웹 검색 → 문항·질문 목록 + 출처.
   "나올 가능성 · 나에게 중요한 정도" 를 점수로 받아 고른 것만 넣습니다.

   [남의 자소서 본문은 받지 않습니다]
   합격 자소서 원문은 저작권·표절 위험이 있어 문항과 "쓰는 요령 요약" 만 받습니다.
   요령이 너무 길면(남의 글을 옮겨 온 것일 수 있음) 잘라 내고 알려 줍니다.
   ============================================================ */

import { S, commit, uid, todayStr } from "../store.js";
import { meVal } from "../me.js";
import { esc, toast } from "../ui/dom.js";
import { createBridge } from "../ui/bridge.js";
import { renderPickList, pickedItems } from "../ui/pick-list.js";
import { activeJd } from "../progress.js";
import { isDummyCompany } from "../jobs/company-guard.js";
import { validateResearch, normKey, coreWords, sameCore } from "./common.js";
import { profileSummary, aiPreamble } from "./profile.js";

export const COVERQ_SCHEMA = "jobkit-cover-questions-v1";
export const IVQ_SCHEMA = "jobkit-interview-questions-v1";
export const COVERQ_ID = "ai-coverq";
export const IVQ_ID = "ai-ivq";

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const FREQ_SCORE = { high: 85, mid: 65, low: 45 };
const TIP_MAX = 120;

/** 조사 대상 — 타겟 공고가 있으면 회사·직무, 없으면 희망 직무 */
export function targetOf() {
  const jd = activeJd() || S.applications.find(a => "app:" + a.id === S.groupId);
  const company = jd && s(jd.company) && !isDummyCompany(jd.company) ? s(jd.company) : "";
  const job = (jd && s(jd.title)) || meVal("job") || "";
  return { company, job, jd };
}

/** 이미 있는 문항·질문과 비슷한지 (한쪽이 다른 쪽을 품거나, 핵심 낱말이 같으면 같다고 봄) */
function similar(a, b) {
  const x = normKey(a); const y = normKey(b);
  if (!x || !y) return false;
  if (x === y || (x.length >= 8 && y.length >= 8 && (x.includes(y) || y.includes(x)))) return true;
  return sameCore(coreWords(a), coreWords(b));
}

/* ---------- ③ 자소서 문항 ---------- */

export function buildCoverQPrompt(t, today = todayStr()) {
  return `${aiPreamble({ web: true })}

## 할 일
${t.company ? `**${t.company}**` : "이 직무를 뽑는 회사들"}의 신입 공채·수시 채용 **자기소개서 문항**을 웹에서 찾아 주세요.
- 지원 직무: ${t.job || "(미정)"}
- 최근 3년 문항 우선. 회사 채용 페이지·공고·취업 포털의 기업별 문항 모음을 찾으세요.
${t.company ? "" : "- 특정 회사가 없으니, 이 직무 신입 채용에서 자주 나오는 문항 유형을 찾으세요.\n"}
규칙
- 문항(q)과 글자 제한(limit, 모르면 0)을 **원문 그대로** 적으세요.
- 문항마다 출처 주소와 그 페이지에서 옮긴 문장(quote)을 붙이세요. 출처 없는 문항은 앱이 버립니다.
- tips 에는 "이 문항에 무엇을 써야 하는지" 를 **당신의 말로 1~3줄, 한 줄 ${TIP_MAX}자 이내** 로 적으세요.
  ⚠️ 다른 사람의 합격 자기소개서 문장을 옮기지 마세요.
- frequency: 이 회사(직무)에서 자주 나오면 high, 가끔 mid, 드물면 low.
- score: [내 프로필] 로 이 문항을 얼마나 잘 쓸 수 있는지 0~100, reasons 에 쓸 만한 내 경험 이름.

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary({ withJd: false })}

## 출력 형식
{
  "schema": "${COVERQ_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${today}",
  "error": "",
  "company": "${t.company}",
  "items": [
    { "q": "문항 원문", "limit": 700, "year": "2025 하반기", "frequency": "high|mid|low",
      "tips": [""], "score": 0, "reasons": [""],
      "sources": [{ "url": "", "quote": "" }] }
  ]
}`;
}

export function validateCoverQ(text) {
  let cut = 0;
  const res = validateResearch(text, {
    schema: COVERQ_SCHEMA,
    keyOf: (it) => normKey(it.q).slice(0, 60),
    /* AI 마다 말투가 달라도 같은 문항이면 합칩니다 */
    coreOf: (it) => coreWords(it.q),
    normalize: (raw) => {
      const q = s(raw.q).replace(/\s+/g, " ");
      /* "지원 동기" 처럼 제목만 있는 문항도 흔합니다 — 2글자부터 받습니다 */
      if (q.length < 2 || q.length > 300) return null;
      const limit = Number(raw.limit);
      const tips = (Array.isArray(raw.tips) ? raw.tips : [raw.tips]).map(s).filter(Boolean).slice(0, 3).map((t) => {
        if (t.length > TIP_MAX) { cut += 1; return `${t.slice(0, TIP_MAX)}…`; }
        return t;
      });
      return { q, limit: Number.isFinite(limit) && limit > 0 && limit <= 5000 ? Math.round(limit) : 0,
               year: s(raw.year).slice(0, 20), frequency: ["high", "mid", "low"].includes(s(raw.frequency)) ? s(raw.frequency) : "",
               tips };
    },
  });
  if (res.data) {
    for (const it of res.data.items) if (it.score === null && it.frequency) it.score = FREQ_SCORE[it.frequency];
    if (cut) res.warns.push(`너무 긴 요령 ${cut}줄은 ${TIP_MAX}자로 잘랐습니다 (남의 자소서 문장을 옮겨 온 것일 수 있어서).`);
  }
  return res;
}

const coverExists = (it) => materials().cover.some((c) => similar(c.q, it.q));

createBridge({
  id: COVERQ_ID,
  title: "AI로 이 회사 자소서 문항 찾기",
  steps: [
    "웹 검색이 가능한 AI에 프롬프트를 보냅니다.",
    "출처를 확인하고 추가할 문항을 고릅니다.",
  ],
  ctx: () => ({ t: targetOf(), today: todayStr() }),
  ready: ({ t }) => (t.company || t.job ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">공고를 선택하거나 희망 직무를 입력해 주세요.</p>` }),
  buildPrompts: ({ t, today }) => [{ title: `자소서 문항 찾기 — ${t.company || t.job}`, text: buildCoverQPrompt(t, today) }],
  validate: (text) => validateCoverQ(text),
  preview(data) {
    return renderPickList(COVERQ_ID, data.items, {
      title: (it) => it.q,
      sub: (it) => esc([it.limit ? `${it.limit}자` : "글자 수 모름", it.year, it.frequency && `자주 나옴: ${({ high: "높음", mid: "보통", low: "낮음" })[it.frequency]}`].filter(Boolean).join(" · ")),
      extra: (it) => (it.tips.length ? `<div class="hint" style="color:var(--moss)">${it.tips.map((t) => `→ ${esc(t)}`).join("<br>")}</div>` : ""),
      exists: coverExists,
    });
  },
  applyLabel: "고른 문항 추가",
  apply(data, { t }) {
    const picked = pickedItems(COVERQ_ID, data.items, coverExists);
    if (!picked.length) { toast("추가할 문항을 하나 이상 골라주세요.", "bad"); return false; }
    commit("자소서 문항 찾아 넣기", () => {
      for (const it of picked) {
        materials().cover.push({
          id: uid("cv"), q: it.q, limit: it.limit || 700, text: "",
          memo: [...it.tips, it.reasons.length ? `쓸 만한 경험: ${it.reasons.join(", ")}` : ""].filter(Boolean).join("\n"),
          source: { company: t.company, url: it.sources[0].url, asOf: it.asOf || todayStr(), ais: it.ais },
        });
      }
    });
    toast(`자소서 문항 ${picked.length}개를 추가했습니다.`, "good");
    return true;
  },
});

/* ---------- ④ 면접 기출 ---------- */

const IV_KINDS = ["직무", "경험", "기술", "인성"];

export function buildIvQPrompt(t, today = todayStr()) {
  return `${aiPreamble({ web: true })}

## 할 일
${t.company ? `**${t.company}**` : "이 직무 신입 채용"}의 **면접에서 실제로 나온 질문**을 웹에서 찾아 주세요.
- 지원 직무: ${t.job || "(미정)"}
- 면접 후기(기업 리뷰·취업 커뮤니티·기사), 회사가 공개한 면접 안내를 찾으세요. 최근 3년 우선.
- 로그인해야 보이는 후기는 읽지 못하면 넣지 마세요. **지어내지 마세요.** 못 찾으면 items 를 비우고 error 에 적으세요.

규칙
- 질문(q)은 후기에 적힌 말투 그대로 한 문장으로.
- kind: ${IV_KINDS.join("|")} 중 하나. keys: 답에 꼭 들어가야 할 핵심 단어 2~4개.
- 질문마다 출처 주소와 그 페이지에서 옮긴 문장(quote)을 붙이세요. 출처 없는 질문은 앱이 버립니다.
- score: 이 질문이 나올 가능성 × [내 프로필] 로 답하기 어려운 정도를 합쳐 0~100 (높을수록 먼저 준비할 것).
  reasons 에 "왜 준비해야 하는지" 한 줄.

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary({ withJd: true })}

## 출력 형식
{
  "schema": "${IVQ_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${today}",
  "error": "",
  "company": "${t.company}",
  "items": [
    { "q": "", "kind": "직무", "keys": [""], "year": "", "score": 0, "reasons": [""],
      "sources": [{ "url": "", "quote": "" }] }
  ]
}`;
}

export function validateIvQ(text) {
  return validateResearch(text, {
    schema: IVQ_SCHEMA,
    keyOf: (it) => normKey(it.q).slice(0, 60),
    /* AI 마다 말투가 달라도 같은 질문이면 합칩니다 */
    coreOf: (it) => coreWords(it.q),
    normalize: (raw) => {
      const q = s(raw.q).replace(/\s+/g, " ");
      if (q.length < 6 || q.length > 250) return null;
      return { q, kind: IV_KINDS.includes(s(raw.kind)) ? s(raw.kind) : "직무",
               keys: (Array.isArray(raw.keys) ? raw.keys : []).map(s).filter(Boolean).slice(0, 5), year: s(raw.year).slice(0, 20) };
    },
  });
}

const ivExists = (it) => materials().interview.questions.some((q) => similar(q.q, it.q));

createBridge({
  id: IVQ_ID,
  title: "AI로 면접 기출 질문 찾기",
  steps: [
    "웹 검색이 가능한 AI에 프롬프트를 보냅니다.",
    "출처를 확인하고 추가할 질문을 고릅니다.",
  ],
  ctx: () => ({ t: targetOf(), today: todayStr() }),
  ready: ({ t }) => (t.company || t.job ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">공고를 선택하거나 희망 직무를 입력해 주세요.</p>` }),
  buildPrompts: ({ t, today }) => [{ title: `면접 기출 찾기 — ${t.company || t.job}`, text: buildIvQPrompt(t, today) }],
  validate: (text) => validateIvQ(text),
  preview(data) {
    return renderPickList(IVQ_ID, data.items, {
      title: (it) => it.q,
      sub: (it) => esc([it.kind, it.year, it.keys.length ? `핵심: ${it.keys.join(", ")}` : ""].filter(Boolean).join(" · ")),
      exists: ivExists,
    });
  },
  applyLabel: "고른 질문 추가",
  apply(data, { t }) {
    const picked = pickedItems(IVQ_ID, data.items, ivExists);
    if (!picked.length) { toast("추가할 질문을 하나 이상 골라주세요.", "bad"); return false; }
    commit("면접 기출 찾아 넣기", () => {
      for (const it of picked) {
        materials().interview.questions.push({
          id: uid("q"), kind: it.kind, q: it.q, keys: it.keys, answer: "",
          source: { company: t.company, url: it.sources[0].url, asOf: it.asOf || todayStr(), ais: it.ais, score: it.score },
        });
      }
    });
    toast(`면접 질문 ${picked.length}개를 추가했습니다.`, "good");
    return true;
  },
});
