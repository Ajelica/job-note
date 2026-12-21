/* ============================================================
   research/common.js — 조사 결과 공통 검사 · 여러 AI 합치기
   ------------------------------------------------------------
   모든 조사(공고 · 회사 · 자소서 문항 · 면접 질문)는 같은 모양으로 받습니다.
     { schema, ai, asOf, error?, items:[{ …, score?, reasons?, sources:[{url, quote}] }] }

   [앱은 인터넷을 직접 못 봅니다]
   그래서 AI 가 "어디서 봤는지" 를 증거로 받습니다.
     출처 주소가 없거나 http(s) 가 아님 → 그 항목은 버림
     인용 문장이 없거나 너무 짧음     → 남기되 "확인 필요" (체크 꺼짐)

   [교차 확인]
   같은 프롬프트를 여러 AI 에 붙여 받은 답을 한 칸에 이어 붙이면,
   같은 항목을 합치고 2개 이상의 AI 가 찾은 것에 "교차 확인" 을 붙입니다.
   ============================================================ */

import { esc } from "../ui/dom.js";
import { parseJsonMulti } from "../lib/json.js";
import { safeHref } from "../jobs/link.js";
import { stripWs } from "../lib/textnorm.js";

export const AI_NAMES = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini" };
export const aiLabel = (a) => AI_NAMES[String(a || "").toLowerCase()] || (a ? String(a) : "AI");

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
/** 비교용 글자 — 공백·문장부호·대소문자 무시 */
export const normKey = (t) => stripWs(t).toLowerCase().replace(/[.,·!?'"“”‘’()\[\]{}:;~\-_/]/g, "");

/* ------------------------------------------------------------
   핵심 낱말 — AI 마다 말투가 달라도 같은 질문을 알아보기 위한 것
   ------------------------------------------------------------
   같은 면접 질문·자소서 문항을 Claude 는 "1분 동안 자기소개를 해 주세요",
   Gemini 는 "1분 자기소개 부탁드립니다" 라고 씁니다. 글자로 비교하면 딴 항목이 되어
   중복으로 쌓이고 "교차 확인" 도 못 붙습니다.
   그래서 말투·조사를 걷어내고 남은 낱말(여기서는 {1분, 자기소개})로 견줍니다.
   ------------------------------------------------------------ */

/** 말투·이음말 — 질문을 가르는 데 도움이 안 되는 낱말 */
const Q_STOP = new Set([
  "해", "하여", "해서", "하고", "하는", "한", "할", "함", "하기",
  "주세요", "주십시오", "주시기", "주시길", "바랍니다", "바람",
  "부탁드립니다", "부탁드려요", "부탁합니다", "부탁",
  "말해", "말씀", "말씀해", "이야기", "얘기",
  "설명", "설명해", "기술", "기술해", "서술", "서술해", "작성", "작성해", "적어", "알려",
  "대해", "대하여", "관해", "관하여", "관련", "통해", "위해",
  "어떻게", "어떤", "어떠한", "무엇", "무슨", "왜", "언제", "어디", "누구",
  "있나요", "있습니까", "있으신가요", "인가요", "입니까", "하나요", "하시나요", "하세요",
  "본인", "자신", "귀하", "지원자", "당신",
  "그리고", "또는", "및", "등", "것", "수", "정도", "동안", "가장", "제일", "각각",
  "있는", "없는", "되는", "같은", "다음", "아래", "위",
]);

/** 낱말 끝의 조사·어미를 한 번 걷어냅니다 (2글자 밑으로는 줄이지 않습니다) */
const stripTail = (w) => {
  const m = w.match(/^(.+?)(을|를|이|가|은|는|의|에서|에게|에|으로|로|과|와|도|만|이나|나|까지|부터|처럼|보다|이라고|라고|라는|이란|란|입니다|이었|였|했|합니다|하다)$/);
  return m && m[1].length >= 2 ? m[1] : w;
};

/**
 * 질문에서 핵심 낱말만 뽑습니다.
 * @param {string} t
 * @returns {Set<string>}
 */
export function coreWords(t) {
  const out = new Set();
  const src = String(t || "").normalize("NFC").toLowerCase();
  /* 숫자+단위("1분")는 한 덩어리로, 한글·영문은 각각 덩어리로 */
  for (const tok of src.match(/[0-9]+[가-힣a-z]*|[가-힣]+|[a-z][a-z0-9+#.]*/g) || []) {
    let w = /^[가-힣]/.test(tok) ? stripTail(tok) : tok;
    if (Q_STOP.has(w) || Q_STOP.has(tok)) continue;
    if (w.length < 2) continue;
    out.add(w);
  }
  return out;
}

/** 두 핵심 낱말 묶음이 같은 질문으로 볼 만한지 */
export function sameCore(a, b) {
  if (!a || !b || !a.size || !b.size) return false;
  let hit = 0;
  for (const w of a) if (b.has(w)) hit += 1;
  if (!hit) return false;
  const min = Math.min(a.size, b.size);
  /* 한쪽이 낱말 하나뿐이면, 그 낱말이 충분히 긴 말(자기소개 등)일 때만 */
  if (min === 1) return hit === 1 && [...a].concat([...b]).some((w) => b.has(w) && a.has(w) && w.length >= 4);
  return hit >= 2 && hit / min >= 0.75;
}

/** 출처 목록을 검사합니다. 통과한 것만 돌려줍니다 */
export function cleanSources(list) {
  const out = [];
  for (const src of Array.isArray(list) ? list : []) {
    const url = safeHref(src && (src.url || src.link));
    if (!url) continue;
    out.push({ url, quote: s(src.quote || src.snippet).slice(0, 300) });
  }
  return out;
}

const hasGoodQuote = (sources) => sources.some((x) => stripWs(x.quote).length >= 10);

/**
 * @param {string} text 붙여넣은 답 (JSON 여러 개 가능)
 * @param {{
 *   schema: string|string[],             받을 schema 이름
 *   keyOf: (item) => string,             같은 항목인지 가르는 키 ("" 이면 버림)
 *   normalize: (raw, ctx) => object|null, 항목 하나를 앱 모양으로 (null 이면 버림)
 *   requireSources?: boolean,            출처가 꼭 있어야 하는지 (기본 true)
 *   otherSchemas?: Object<string,string>  다른 schema 를 붙여넣었을 때 안내 HTML
 * }} spec
 * @returns {{blocks:Array, warns:string[], data:null|{items:Array, meta:object}}}
 */
export function validateResearch(text, spec) {
  const blocks = [];
  const warns = [];
  const want = Array.isArray(spec.schema) ? spec.schema : [spec.schema];
  const requireSources = spec.requireSources !== false;

  const parsed = parseJsonMulti(text);
  if (!parsed.values.length) {
    const e = parsed.errors[0] || { error: "JSON 을 찾지 못했습니다.", near: "" };
    blocks.push({ msg: `${esc(e.error)}${e.near ? `<br>문제 위치 근처: <code>${esc(e.near)}</code>` : ""}` });
    return { blocks, warns, data: null };
  }

  const merged = new Map();
  let dropNoSource = 0;
  let dropInvalid = 0;
  let asOfMissing = 0;
  const errors = [];
  const ais = new Set();
  let used = 0;

  for (const obj of parsed.values) {
    if (!obj || typeof obj !== "object") continue;
    if (!want.includes(obj.schema)) {
      const other = spec.otherSchemas && spec.otherSchemas[obj.schema];
      blocks.push({ msg: other || `schema 가 <code>${esc(obj.schema || "(없음)")}</code> 입니다. <code>${esc(want[0])}</code> 이어야 합니다. 프롬프트를 새 대화에 다시 붙여넣어 보세요.` });
      continue;
    }
    used += 1;
    const ai = s(obj.ai).toLowerCase() || `ai${used}`;
    ais.add(ai);
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(s(obj.asOf)) ? s(obj.asOf) : "";
    if (!asOf) asOfMissing += 1;
    if (s(obj.error)) errors.push(`${aiLabel(obj.ai)}: ${s(obj.error).slice(0, 160)}`);

    for (const raw of Array.isArray(obj.items) ? obj.items : []) {
      if (!raw || typeof raw !== "object") continue;
      const sources = cleanSources(raw.sources);
      if (requireSources && !sources.length) { dropNoSource += 1; continue; }
      const item = spec.normalize(raw, { ai, asOf });
      if (!item) { dropInvalid += 1; continue; }
      const key = spec.keyOf(item);
      if (!key) { dropInvalid += 1; continue; }

      const score = Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(100, Math.round(Number(raw.score)))) : null;
      const reasons = (Array.isArray(raw.reasons) ? raw.reasons : raw.reason ? [raw.reason] : [])
        .map(s).filter(Boolean).slice(0, 3);

      /* 글자가 똑같으면 바로, 아니면 핵심 낱말이 겹치는 항목을 찾습니다 */
      const core = spec.coreOf ? spec.coreOf(item) : null;
      let prev = merged.get(key);
      if (!prev && core && core.size) {
        for (const m of merged.values()) if (sameCore(core, m.core)) { prev = m; break; }
      }
      if (!prev) {
        merged.set(key, { key, core, item, ais: new Set([ai]), scores: score === null ? [] : [score],
                          reasons, sources, asOf });
      } else {
        prev.ais.add(ai);
        if (score !== null) prev.scores.push(score);
        for (const r of reasons) if (prev.reasons.length < 4 && !prev.reasons.includes(r)) prev.reasons.push(r);
        for (const x of sources) if (!prev.sources.some((y) => y.url === x.url)) prev.sources.push(x);
        /* 빈 칸은 다른 AI 의 값으로 채웁니다 */
        for (const [k, v] of Object.entries(item)) {
          if ((prev.item[k] === "" || prev.item[k] === null || prev.item[k] === undefined) && v) prev.item[k] = v;
        }
        if (!prev.asOf && asOf) prev.asOf = asOf;
      }
    }
  }

  if (!used) {
    if (!blocks.length) blocks.push({ msg: "받을 수 있는 JSON 이 없습니다." });
    return { blocks, warns, data: null };
  }
  blocks.length = 0;       /* 다른 schema 덩어리가 섞여 있어도 쓸 수 있는 덩어리가 있으면 진행 */

  const items = [...merged.values()].map((m) => {
    const avg = m.scores.length ? Math.round(m.scores.reduce((a, b) => a + b, 0) / m.scores.length) : null;
    const spread = m.scores.length > 1 ? Math.max(...m.scores) - Math.min(...m.scores) : 0;
    return {
      key: m.key, ...m.item,
      ais: [...m.ais], cross: m.ais.size >= 2,
      score: avg, spread, reasons: m.reasons, sources: m.sources, asOf: m.asOf,
      lowConf: requireSources ? !hasGoodQuote(m.sources) : false,
    };
  }).sort((a, b) => (b.cross - a.cross) || ((b.score ?? -1) - (a.score ?? -1)));

  if (errors.length) warns.push(`AI 가 알려 온 문제: ${esc(errors.join(" / "))}`);
  if (dropNoSource) warns.push(`출처 주소가 없거나 올바르지 않은 항목 ${dropNoSource}개는 뺐습니다 (확인할 방법이 없어서).`);
  if (dropInvalid) warns.push(`모양이 맞지 않는 항목 ${dropInvalid}개는 뺐습니다.`);
  if (asOfMissing) warns.push(`조사 날짜(asOf)가 없는 답이 ${asOfMissing}개 있습니다. 정보가 오래됐을 수 있습니다.`);
  const low = items.filter((x) => x.lowConf).length;
  if (low) warns.push(`출처에서 인용한 문장이 없거나 너무 짧은 항목 ${low}개는 체크가 꺼진 채로 나옵니다.`);
  if (ais.size >= 2) warns.push(`AI ${ais.size}개의 답을 합쳤습니다. 두 AI 이상이 찾은 항목에 "교차 확인" 이 붙습니다.`);

  if (!items.length) {
    blocks.push({ msg: errors.length ? `찾은 항목이 없습니다. ${esc(errors[0])}` : "쓸 수 있는 항목이 하나도 남지 않았습니다." });
    return { blocks, warns, data: null };
  }
  return { blocks, warns, data: { items, meta: { ais: [...ais] } } };
}
