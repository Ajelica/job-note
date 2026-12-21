import { materials } from "../store.js";
/* ============================================================
   import/legacy.js — 이전 스캐폴드 data.js 가져오기
   ------------------------------------------------------------
   이전 스캐폴드에서 [내보내기] 한 data.js ( const SEED_DATA = {…} ) 를 읽어
   이 앱의 모양으로 옮깁니다. 공고(jd)와 지원 현황(applications)은 가져오지 않습니다.

   내 정보·이력서 칸은 문서 가져오기와 "같은 후보 모양" 으로 만들어
   같은 검토 화면 · 같은 🔒 보호를 그대로 받습니다.
   경험·작업물·면접 질문은 검토 화면의 [함께 가져올 것] 체크로 붙입니다.
   ============================================================ */

import { S, uid } from "../store.js";
import { parseJsonLoose } from "../lib/json.js";
import { stripWs } from "../lib/textnorm.js";
import { prettyPeriod, prettyDate, rowDisplay, normalizeMobile, parseGpa } from "./extract.js";
import { GRAD_STATUS, WORK_TYPES } from "../resume-schema.js";

/** 이 글자가 스캐폴드 data.js 인지 */
export function looksLegacy(text) {
  return /SEED_DATA\s*=/.test(text) || (/"resume"\s*:/.test(text) && /"experiences"\s*:/.test(text) && /"profile"\s*:/.test(text));
}

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const lines = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(s).filter(Boolean);
/** 가명·예시 값은 가져오지 않습니다 */
const isPlaceholder = (v) => /가명|example\.com|sample@|010-0000-0000/i.test(v);
/** AI 가 남긴 "(정량 수치는 … 미기재 …)" 같은 메모 줄은 뺍니다 */
const isMetaNote = (l) => /^\(.*(미기재|보완 가능|기재)\)?$/.test(l);

let seq = 0;
function cand(o) {
  seq += 1;
  return { id: `lg${seq}`, origin: "rule", extractor: "legacy", alternatives: [], noAuto: false,
           lineNo: -1, raw: "data.js", sourceLine: "data.js", note: "", confidence: 0.95, ...o };
}

/**
 * @returns {{ok:true, candidates:Array, extras:Array, summary:object} | {ok:false, error:string}}
 */
export function parseLegacy(text, fileName = "data.js") {
  const p = parseJsonLoose(String(text).replace(/^[\s\S]*?SEED_DATA\s*=\s*/, ""));
  if (!p.ok) return { ok: false, error: `${fileName} 를 읽지 못했습니다 — ${p.error}` };
  const d = p.value || {};
  const prof = d.profile || {};
  const res = d.resume || {};
  const basic = res.basic || {};
  const src = fileName;
  const candidates = [];
  const pushMe = (k, label, v, note = "") => {
    const val = s(v);
    if (!val || isPlaceholder(val)) return;
    candidates.push(cand({ path: `me.${k}`, group: "내 정보", label, value: val, display: val, note, raw: src, sourceLine: src }));
  };

  /* ---- 내 정보 ---- */
  pushMe("name", "이름", basic.name || prof.name);
  const phone = normalizeMobile(basic.phone) || s(basic.phone);
  pushMe("phone", "연락처", phone);
  pushMe("email", "이메일", basic.email || prof.contact);
  pushMe("school", "학교", prof.school);
  pushMe("major", "학과·전공", prof.major);
  const edu0 = (res.education || [])[0] || {};
  pushMe("grade", "학년·학적", [s(prof.grade), s(edu0.status)].filter(Boolean).join(" "));
  const p0 = s(edu0.period).split(/[–~\-—]/);
  if (p0[1] && /\d{4}/.test(p0[1])) pushMe("gradAt", "졸업(예정)", p0[1].trim());
  pushMe("pitch", "한 줄 소개", prof.headline);
  pushMe("job", "희망 직무", basic.desiredJob);

  /* ---- 이력서 ---- */
  const pushRow = (sec, group, value) => {
    const path = `resume.${sec}`;
    candidates.push(cand({ path, group, label: group, value, display: rowDisplay(path, value) }));
  };
  for (const e of res.education || []) {
    const gp = parseGpa(s(e.gpa));
    pushRow("education", "학력", { period: prettyPeriod(s(e.period)), school: s(e.school), major: s(e.major),
      status: GRAD_STATUS.includes(s(e.status)) ? s(e.status) : "", gpa: gp && gp.display ? gp.display : "" });
  }
  for (const c of res.career || []) {
    if (!s(c.company) || isPlaceholder(c.company)) continue;
    pushRow("career", "경력", { period: prettyPeriod(s(c.period).replace(/진행\s*중/, "").trim()), company: s(c.company),
      role: s(c.role), type: WORK_TYPES.includes(s(c.type)) ? s(c.type) : "", duties: lines(c.duties).join("\n") });
  }
  for (const c of res.certificates || []) {
    if (!s(c.name)) continue;
    pushRow("certificates", "자격증", { date: prettyDate(s(c.date)) || s(c.date), name: s(c.name), issuer: s(c.issuer), grade: s(c.grade) });
  }
  for (const l of res.languages || []) {
    if (!s(l.test || l.name)) continue;
    pushRow("languages", "어학", { test: s(l.test || l.name), score: s(l.score), date: prettyDate(s(l.date)) || s(l.date) });
  }
  for (const a of res.awards || []) {
    if (!s(a.title)) continue;
    pushRow("awards", "수상", { date: prettyDate(s(a.date)) || s(a.date), title: s(a.title), org: s(a.org), desc: s(a.desc) });
  }
  for (const x of res.extra || []) {
    if (!s(x.title)) continue;
    pushRow("activities", "활동", { category: s(x.category), period: s(x.period), title: s(x.title), content: lines(x.content).join("\n") });
  }

  /* ---- 함께 가져올 것 (검토 화면의 체크 한 줄씩) ---- */
  const exps = (d.experiences || []).filter((e) => s(e.title)).map((e) => ({
    kind: s(e.type) || "기타", org: isPlaceholder(s(e.org)) ? "" : s(e.org), period: s(e.period), title: s(e.title),
    summary: s(e.summary), did: lines(e.actions).join("\n"),
    result: lines(e.results).filter((l) => !isMetaNote(l)).join("\n"),
    reqIds: [],          /* 이전 공고의 요구역량 번호라 이 앱에선 의미가 없습니다 */
  }));
  const works = (d.portfolio || []).filter((w) => s(w.title)).map((w) => ({
    title: s(w.title), kind: "", url: /^https?:\/\//.test(s(w.url)) && !isPlaceholder(s(w.url)) ? s(w.url) : "",
    image: "", summary: s(w.desc) }));
  const qs = ((d.interview && d.interview.questions) || []).filter((q) => s(q.question)).map((q) => ({
    kind: s(q.category) || "직무", q: s(q.question), keys: lines(q.keywords).slice(0, 8), answer: s(q.answer) }));

  const has = (list, key, v) => list.some((x) => stripWs(x[key]) === stripWs(v));
  const sameQ = (q) => materials().interview.questions.find((x) => stripWs(x.q) === stripWs(q.q));
  const extras = [
    {
      key: "experiences", label: "경험", total: exps.length,
      fresh: () => exps.filter((e) => !has(S.experiences, "title", e.title)),
      apply: (items) => { for (const e of items) S.experiences.push({ id: uid("ex"), ...e }); },
    },
    {
      key: "works", label: "작업물 (공개 화면)", total: works.length,
      fresh: () => works.filter((w) => !has(S.works, "title", w.title)),
      apply: (items) => { for (const w of items) S.works.push({ id: uid("wk"), ...w }); },
    },
    {
      key: "questions", label: "면접 질문·내 답변", total: qs.length,
      fresh: () => qs.filter((q) => !has(materials().interview.questions, "q", q.q)),
      apply: (items) => { for (const q of items) materials().interview.questions.push({ id: uid("q"), ...q }); },
    },
    /* 이미 있는 질문 — 답변이 비어 있으면 채우기 (기본 켜짐) */
    {
      key: "answers-fill", label: "이미 있는 질문의 빈 답변 채우기", total: 0, verb: "채우기",
      fresh: () => qs.filter((q) => q.answer && sameQ(q) && !s(sameQ(q).answer)),
      apply: (items) => { for (const q of items) sameQ(q).answer = q.answer; },
    },
    /* 이미 있는 질문 — 다른 답변이 적혀 있으면 바꾸기 (기본 꺼짐, 원래 답은 prevAnswer 에 남김) */
    {
      key: "answers-replace", label: "이미 적은 답변을 이 파일의 답변으로 바꾸기 (원래 답은 따로 남깁니다)", total: 0, defaultOn: false, verb: "바꾸기",
      fresh: () => qs.filter((q) => { const o = sameQ(q); return q.answer && o && s(o.answer) && stripWs(o.answer) !== stripWs(q.answer); }),
      apply: (items) => {
        /* 여러 번 바꿔도 "원래 답변" 은 맨 처음 것 하나만 남깁니다 */
        for (const q of items) { const o = sameQ(q); if (!s(o.prevAnswer)) o.prevAnswer = o.answer; o.answer = q.answer; }
      },
    },
  ].map((x) => ({ ...x, total: x.total || x.fresh().length })).filter((x) => x.total > 0);

  const text2 = JSON.stringify(d.profile || {}) + JSON.stringify(res);
  return {
    ok: true, candidates, extras,
    summary: { pseudonym: /가명/.test(text2), skipped: ["공고(jd)", "지원 현황"] },
  };
}
