/* ============================================================
   import/bridge-resume.js — 이력서 AI 브릿지
   ------------------------------------------------------------
   규칙 추출기가 놓친 것을 사용자의 AI 로 한 번 더 읽습니다.

   [핵심은 evidence]
   값마다 "원문에서 그대로 복사한 한 줄" 을 같이 내라고 시키고,
   받은 뒤 stripWs(원문).includes(stripWs(evidence)) 로 실제로 있는지 봅니다.
   없으면 AI 가 지어낸 것 → 그 후보는 버리고 알려 줍니다.
   근거를 안 냈으면 신뢰도 0.45 → 검토 화면에서 체크가 꺼진 채 나옵니다.

   AI 결과도 규칙 결과와 "똑같은 후보 모양" 으로 만듭니다.
   그래서 같은 검토 화면 · 같은 🔒 보호 · 같은 기본값을 그대로 물려받습니다.
   ============================================================ */

import { esc } from "../ui/dom.js";
import { createBridge } from "../ui/bridge.js";
import { openReview } from "../ui/review.js";
import { stripWs, splitLines } from "../lib/textnorm.js";
import { parseJsonMulti } from "../lib/json.js";
import { parseSingleDate } from "../lib/dates.js";
import { getLastImport, replaceCandidates } from "./session.js";
import { checkLangScore, normalizeMobile, parseGpa, prettyPeriod, prettyDate, rowDisplay } from "./extract.js";
import { GRAD_STATUS, WORK_TYPES } from "../resume-schema.js";

export const RESUME_SCHEMA = "jobkit-resume-import-v1";
const CHUNK = 12000;

const SCHEMA_TEXT = `{
  "schema": "${RESUME_SCHEMA}",
  "part": "1/1",
  "me": {
    "name":    { "value": "", "evidence": "" },
    "birth":   { "value": "YYYY-MM-DD", "evidence": "" },
    "phone":   { "value": "", "evidence": "" },
    "email":   { "value": "", "evidence": "" },
    "address": { "value": "", "evidence": "" },
    "school":  { "value": "", "evidence": "" },
    "major":   { "value": "", "evidence": "" },
    "job":     { "value": "", "evidence": "" }
  },
  "education":    [ { "period": "YYYY.MM ~ YYYY.MM", "school": "", "major": "", "status": "재학|휴학|졸업예정|졸업|수료|중퇴|편입", "gpa": "3.8 / 4.5", "evidence": "" } ],
  "career":       [ { "period": "", "company": "", "role": "", "type": "인턴|체험형 인턴|현장실습|아르바이트|계약직|정규직|파견직|프리랜서", "duties": [""], "evidence": "" } ],
  "certificates": [ { "date": "YYYY.MM", "name": "", "issuer": "", "evidence": "" } ],
  "languages":    [ { "test": "TOEIC", "score": "", "date": "YYYY.MM", "evidence": "" } ],
  "awards":       [ { "date": "YYYY.MM", "title": "", "org": "", "desc": "", "evidence": "" } ],
  "activities":   [ { "category": "", "period": "", "title": "", "content": "", "evidence": "" } ]
}`;

/** 긴 원문을 빈 줄(쪽·문단 경계)에서 나눕니다 */
export function chunkText(text, size = CHUNK) {
  if (text.length <= size) return [text];
  const paras = text.split(/\n{2,}/);
  const out = [];
  let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > size) { out.push(cur); cur = ""; }
    if (p.length > size) {
      /* 빈 줄 없이 아주 긴 덩어리 — 줄 단위로 자릅니다 */
      for (const line of p.split("\n")) {
        if (cur && cur.length + line.length + 1 > size) { out.push(cur); cur = ""; }
        cur += (cur ? "\n" : "") + line;
      }
    } else {
      cur += (cur ? "\n\n" : "") + p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function promptFor(part, i, n) {
  return `당신은 한국어 이력서에서 정보를 옮겨 적는 도우미입니다.
아래 [원문 ${i}/${n}] 에서 항목을 찾아 JSON 하나만 출력하세요. 설명·인사말·코드펜스(\`\`\`) 없이 JSON 만.

규칙
1. 원문에 없는 내용은 절대 만들지 마세요. 없으면 빈 문자열("")이나 빈 목록([])으로 두세요.
2. 모든 값에 "evidence" 를 붙이세요. 그 값이 나온 원문 한 줄을 **글자 그대로** 복사합니다.
   고치거나 요약하거나 띄어쓰기를 바꾸지 마세요. evidence 가 원문에 없으면 그 항목은 버려집니다.
3. 날짜는 "YYYY.MM", 기간은 "YYYY.MM ~ YYYY.MM" (진행 중이면 "YYYY.MM ~ 현재"), 생년월일은 "YYYY-MM-DD".
4. ●(가려진 글자)는 추측하지 마세요.
5. 이 원문은 전체의 ${i}/${n} 부분입니다. 이 부분에 있는 것만 적고, "part" 에 "${i}/${n}" 을 넣으세요.
6. status 와 type 은 형식에 적힌 보기 중 하나만 쓰세요. 맞는 게 없으면 "".

출력 형식 (키 이름을 바꾸지 마세요):
${SCHEMA_TEXT}

[원문 ${i}/${n}]
<<<
${part}
>>>`;
}

/* ---------- 받은 JSON → 후보 ---------- */

let seq = 0;
const LIST_GROUP = { education: "학력", career: "경력", certificates: "자격증", languages: "어학", awards: "수상", activities: "활동" };
const ME_LABEL = { name: "이름", birth: "생년월일", phone: "연락처", email: "이메일", address: "사는 곳",
                   school: "학교", major: "학과·전공", job: "희망 직무" };
const LANG_CANON = [
  [/toeic\s*speaking|토익\s*스피킹|토스/i, "TOEIC Speaking"], [/toeic|토익/i, "TOEIC"], [/opic|오픽/i, "OPIc"],
  [/teps|텝스/i, "TEPS"], [/toefl|토플/i, "TOEFL"], [/ielts/i, "IELTS"], [/hsk/i, "HSK"], [/jlpt/i, "JLPT"], [/jpt/i, "JPT"],
];

const str = (v) => (v === null || v === undefined ? "" : String(Array.isArray(v) ? v.join("\n") : v)).trim();

/**
 * @returns {{candidates:Array, dropped:Object<string,number>, noEvidence:number, errors:string[]}}
 */
export function aiToCandidates(values, sourceText) {
  const flat = stripWs(sourceText);
  const lines = splitLines(sourceText);
  const dropped = {};
  let noEvidence = 0;
  let skipped = 0;          /* 꼭 필요한 칸이 비어 못 쓴 줄 (AI 가 키 이름을 바꿔 쓰면 생깁니다) */
  const errors = [];
  const candidates = [];

  /** evidence 검사 — 있으면 원문 줄 번호, 없으면 -1, 안 냈으면 null */
  const check = (ev) => {
    const e = stripWs(ev);
    if (!e) return null;
    if (!flat.includes(e)) return -1;
    const idx = lines.findIndex((l) => stripWs(l).includes(e) || e.includes(stripWs(l)) && stripWs(l).length > 4);
    return idx;
  };

  const push = (o, ev, groupName) => {
    const at = check(ev);
    if (at === -1) { dropped[groupName] = (dropped[groupName] || 0) + 1; return; }
    seq += 1;
    const conf = at === null ? 0.45 : 0.85;
    if (at === null) noEvidence += 1;
    candidates.push({
      id: `ai${seq}`, origin: "ai", extractor: "ai", alternatives: [], noAuto: false,
      raw: str(ev), sourceLine: str(ev), lineNo: at === null ? -1 : at,
      ...o,
      confidence: Math.min(conf, o.confidence ?? 1),
      note: [o.note, at === null ? "AI가 근거 문장을 내지 않았습니다 — 확인이 필요합니다." : ""].filter(Boolean).join(" "),
    });
  };

  for (const obj of values) {
    if (!obj || typeof obj !== "object") continue;
    if (obj.schema !== RESUME_SCHEMA) {
      errors.push(obj.schema ? `schema가 "${obj.schema}"입니다 (필요: ${RESUME_SCHEMA}).` : "schema 칸이 없습니다.");
      continue;
    }

    const me = obj.me && typeof obj.me === "object" ? obj.me : {};
    for (const k of Object.keys(ME_LABEL)) {
      const cell = me[k];
      if (!cell) continue;
      let v = str(typeof cell === "object" ? cell.value : cell);
      const ev = typeof cell === "object" ? cell.evidence : "";
      if (!v) continue;
      let note = "";
      let confidence = 1;
      if (k === "phone") { const n = normalizeMobile(v); if (n) v = n; else { note = "휴대폰 번호 모양이 아닙니다."; confidence = 0.3; } }
      if (k === "email" && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v)) { note = "이메일 모양이 아닙니다."; confidence = 0.3; }
      if (k === "birth") {
        const d = parseSingleDate(v);
        if (d && d.granularity === "ymd") v = d.iso; else { note = "생년월일을 날짜로 읽지 못했습니다."; confidence = 0.3; }
      }
      push({ path: `me.${k}`, group: "내 정보", label: ME_LABEL[k], value: v, display: v, note, confidence }, ev, "내 정보");
    }

    for (const [sec, groupName] of Object.entries(LIST_GROUP)) {
      const list = Array.isArray(obj[sec]) ? obj[sec] : [];
      for (const it of list) {
        if (!it || typeof it !== "object") continue;
        let value;
        let note = "";
        let confidence = 1;
        if (sec === "education") {
          const gp = parseGpa(str(it.gpa));
          if (str(it.gpa) && !(gp && gp.display)) note = `학점 '${str(it.gpa)}'은 읽지 못해 넣지 않았습니다.`;
          value = { period: prettyPeriod(str(it.period)), school: str(it.school), major: str(it.major),
                    status: GRAD_STATUS.includes(str(it.status)) ? str(it.status) : "", gpa: gp && gp.display ? gp.display : "" };
          if (!value.school) { skipped += 1; continue; }
        } else if (sec === "career") {
          value = { period: prettyPeriod(str(it.period)), company: str(it.company), role: str(it.role),
                    type: WORK_TYPES.includes(str(it.type)) ? str(it.type) : "", duties: str(it.duties) };
          if (!value.company) { skipped += 1; continue; }
        } else if (sec === "certificates") {
          value = { date: prettyDate(str(it.date)) || str(it.date), name: str(it.name), issuer: str(it.issuer), grade: "" };
          if (!value.name) { skipped += 1; continue; }
        } else if (sec === "languages") {
          const canon = (LANG_CANON.find(([re]) => re.test(str(it.test))) || [])[1] || str(it.test);
          const chk = checkLangScore(canon, str(it.score));
          value = { test: canon, score: chk.value, date: prettyDate(str(it.date)) || str(it.date) };
          if (!chk.ok) { note = chk.note; confidence = 0.3; }
          if (!value.test) { skipped += 1; continue; }
        } else if (sec === "awards") {
          value = { date: prettyDate(str(it.date)) || str(it.date), title: str(it.title), org: str(it.org), desc: str(it.desc) };
          if (!value.title) { skipped += 1; continue; }
        } else {
          value = { category: str(it.category), period: str(it.period) ? prettyPeriod(str(it.period)) : "",
                    title: str(it.title), content: str(it.content) };
          if (!value.title) { skipped += 1; continue; }
        }
        const path = `resume.${sec}`;
        push({ path, group: groupName, label: groupName, value, display: rowDisplay(path, value), note, confidence },
          it.evidence, groupName);
      }
    }
  }
  return { candidates, dropped, noEvidence, skipped, errors };
}

/* ---------- 브릿지 정의 ---------- */

export const RESUME_BRIDGE_ID = "ai-resume";

createBridge({
  id: RESUME_BRIDGE_ID,
  title: "AI로 한 번 더 읽기",
  needsConsent: true,
  steps: [
    "프롬프트를 AI에 보냅니다.",
    "응답을 붙여넣고 가져올 항목을 고릅니다.",
  ],
  help: "API 키가 필요 없습니다 — 앱은 AI를 직접 부르지 않습니다.",
  ctx: () => ({ last: getLastImport() }),
  ready: ({ last }) => (last
    ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">먼저 위에서 파일을 넣거나 [텍스트 붙여넣기]를 하면 여기에 프롬프트가 만들어집니다.</p>` }),
  buildPrompts: ({ last }) => {
    const parts = chunkText(last.source.text);
    return parts.map((p, i) => ({
      title: parts.length > 1 ? `프롬프트 (${i + 1}/${parts.length})` : "프롬프트",
      text: promptFor(p, i + 1, parts.length),
    }));
  },
  validate(text, { last }) {
    const blocks = [];
    const warns = [];
    const parsed = parseJsonMulti(text);
    if (!parsed.values.length) {
      const e = parsed.errors[0] || { error: "JSON을 찾지 못했습니다.", near: "" };
      blocks.push({ msg: `${esc(e.error)}${e.near ? `<br>문제 위치 근처: <code>${esc(e.near)}</code>` : ""}` });
      return { blocks, warns, data: null };
    }
    const other = parsed.values.find((v) => v && v.schema === "jobkit-job-v1");
    if (other) {
      blocks.push({ msg: "이건 <b>공고</b>용 JSON입니다. 공고 탭에서 붙여넣어 주세요.",
        actionHTML: `<a class="btn btn-sm" href="#/jd">공고 탭으로 가기</a>` });
      return { blocks, warns, data: null };
    }
    const res = aiToCandidates(parsed.values, last.source.text);
    for (const e of res.errors) blocks.push({ msg: esc(e) });
    if (blocks.length && !res.candidates.length) return { blocks, warns, data: null };
    blocks.length = 0;

    const dropN = Object.values(res.dropped).reduce((a, b) => a + b, 0);
    if (dropN) {
      warns.push(`AI가 원문에 없는 내용을 ${dropN}개 만들어냈습니다. 해당 항목은 제외했습니다. (${
        esc(Object.entries(res.dropped).map(([g, n]) => `${g} ${n}개`).join(", "))})`);
    }
    if (res.noEvidence) warns.push(`근거 문장이 없는 값 ${res.noEvidence}개는 체크가 꺼진 채로 나옵니다.`);
    if (res.skipped) warns.push(`꼭 필요한 칸(학교명·회사명·자격증명 등)이 비어 있어 못 읽은 줄이 ${res.skipped}개 있습니다. AI가 칸 이름을 바꿔 썼을 수 있습니다 — 새 대화에서 프롬프트를 다시 붙여넣어 보세요.`);
    if (parsed.errors.length) warns.push(`읽지 못한 JSON 덩어리가 ${parsed.errors.length}개 있습니다.`);
    if (!res.candidates.length) {
      blocks.push({ msg: "반영할 값이 하나도 남지 않았습니다." });
      return { blocks, warns, data: null };
    }
    return { blocks, warns, data: res.candidates };
  },
  preview(cands) {
    const by = {};
    for (const c of cands) by[c.group] = (by[c.group] || 0) + 1;
    return `<p style="margin:0">근거를 확인한 값 <b>${cands.filter((c) => c.confidence >= 0.5).length}개</b>,
      확인이 필요한 값 ${cands.filter((c) => c.confidence < 0.5).length}개 —
      ${esc(Object.entries(by).map(([g, n]) => `${g} ${n}`).join(" · "))}</p>`;
  },
  applyLabel: "검토 화면 열기",
  apply(cands, { last }) {
    replaceCandidates(cands);
    openReview({ source: last.source, candidates: cands, title: "AI가 찾은 내용 확인" });
    return false;          /* 검토 화면에서 취소할 수 있으니 붙여넣은 답은 남겨 둡니다 */
  },
});
