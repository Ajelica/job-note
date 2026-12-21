/* ============================================================
   import/extract.js — 한국어 이력서에서 값 찾기 (규칙 추출기)
   ------------------------------------------------------------
   추출기마다 같은 모양: (ctx) => ImportCandidate[]
   runExtractors(text, opts) 는 그걸 차례로 돌리고 겹친 걸 합칩니다.

   ImportCandidate
     { id, path, group, label, value, display, raw, sourceLine, lineNo,
       confidence, extractor, origin:"rule"|"ai", note?, alternatives?, noAuto? }
   path 는 저장소 경로입니다.
     me.email           → 내 정보 한 칸 (value 는 글자)
     resume.education   → 이력서 목록에 한 줄 (value 는 줄 객체)

   [신뢰도는 추출기별 감이 아니라 표로 고정합니다]
     표 셀에서 라벨 옆 / 표 머리행 아래 칸      0.95 / 0.90
     한 줄 안에서 "라벨: 값"                   0.90
     자기식별 패턴이 하나뿐 (이메일, 010-)      0.85
     같은 패턴이 여러 개                       0.60 + alternatives
     구조 추론 (학교명 줄에 기간도 있음)         0.70
     위치 추론 (문서 맨 위의 이름)              0.50  (자동 반영 금지)
     값이 범위 밖                             0.30 + note
     hwpx 2차 폴백으로 읽었으면                 전부 −0.15
   0.5 미만은 검토 화면에서 체크가 꺼진 채 나옵니다.
   ============================================================ */

import { splitLines, cellsOf, stripWs, readLabeledFields } from "../lib/textnorm.js";
import { parsePeriod, parseSingleDate, formatPeriod } from "../lib/dates.js";
import { birthFromRrn } from "../lib/privacy.js";

export const CONF = {
  CELL: 0.95, INLINE: 0.90, COLUMN: 0.90, UNIQUE: 0.85, MULTI: 0.60,
  STRUCT: 0.70, WEAK: 0.55, POSITION: 0.50, OUT_OF_RANGE: 0.30, FALLBACK_PENALTY: 0.15,
};

const HANGUL = /[가-힣]/;
const p2 = (n) => String(n).padStart(2, "0");

let seq = 0;
function cand(o) {
  seq += 1;
  return {
    id: `c${seq}`,
    origin: "rule",
    note: "",
    alternatives: [],
    noAuto: false,
    sourceLine: o.raw || "",
    ...o,
  };
}

/* ============================================================
   표 머리행 · 열 읽기
   ------------------------------------------------------------
   "기간<탭>학교명<탭>전공<탭>구분" 같은 줄은 라벨-값이 아니라 열 이름입니다.
   이걸 라벨-값으로 읽으면 전공의 값이 "구분" 이 됩니다.
   머리행을 찾아 그 아래 줄들을 열 이름으로 읽습니다.
   ============================================================ */

const COLS = {
  기간: "period", 재학기간: "period", 근무기간: "period", 재직기간: "period", 활동기간: "period",
  수학기간: "period", 입학졸업: "period", 입학졸업년월: "period", 교육기간: "period",
  학교명: "school", 학교: "school", 출신학교: "school", 학교명전공: "school",
  전공: "major", 학과: "major", 전공학과: "major", 학부: "major", 학과전공: "major", 전공계열: "major",
  구분: "kind", 졸업구분: "status", 졸업여부: "status", 학적: "status", 상태: "status", 학위: "status",
  학점: "gpa", 평점: "gpa", 평균학점: "gpa", 학점평균: "gpa", 학점선택: "gpa",
  회사명: "company", 회사: "company", 근무처: "company", 회사기관명: "company", 기관명: "company",
  직장명: "company", 근무지: "company",
  부서: "role", 직위: "role", 직급: "role", 부서직위: "role", 직책: "role", 담당: "role",
  담당업무: "duties", 업무내용: "duties", 주요업무: "duties",
  형태: "type", 고용형태: "type", 근무형태: "type",
  자격증: "cert", 자격증명: "cert", 자격명: "cert", 자격종목: "cert", 종목: "cert", 면허: "cert",
  발행기관: "issuer", 발급기관: "issuer", 시행처: "issuer", 시행기관: "issuer", 발행처: "issuer",
  취득일: "date", 취득일자: "date", 합격일: "date", 취득년월: "date", 일자: "date", 날짜: "date",
  수상일: "date", 수상일자: "date", 응시일: "date", 시험일: "date",
  시험: "test", 시험명: "test", 어학시험: "test", 언어: "test", 외국어: "test", 어학종류: "test",
  점수: "score", 등급: "score", 점수등급: "score",
  수상명: "award", 수상내역: "award", 수상: "award", 대회명: "award", 상훈명: "award",
  수여기관: "org", 주최: "org", 주관: "org", 주최기관: "org", 수여처: "org",
  항목: "category", 활동구분: "category", 분류: "category",
  활동명: "title", 내용: "title", 제목: "title",
};

const colKey = (cell) => COLS[String(cell || "").replace(/[^가-힣A-Za-z0-9]/g, "")] || null;

/** 모든 칸이 열 이름이면 머리행입니다 (값 칸엔 보통 숫자가 있습니다) */
export function isHeaderRow(cells) {
  const ne = cells.filter(Boolean);
  if (ne.length < 2) return false;
  if (ne.some((c) => /\d/.test(c))) return false;
  const hits = ne.filter((c) => colKey(c)).length;
  return hits >= 2 && hits >= Math.ceil(ne.length * 0.75);
}

const STATUS_RE = /(졸업예정|졸업유예|재학중|재학|휴학중|휴학|졸업|수료|중퇴|편입)/;   /* 긴 쪽이 먼저 */
const SCHOOL_RE = /([가-힣A-Za-z]+(?:대학교|대학원|대학|고등학교)(?:\s*\(?[가-힣]+캠퍼스\)?)?)/;
const BULLET_RE = /^\s*[-•·▪◦*‣]\s*/;

/** 칸 내용만 보고 확실히 알 수 있는 열 */
function guessKey(cell, keys) {
  const has = (k) => keys.includes(k);
  if ((has("period")) && parsePeriod(cell)) return "period";
  if (has("date") && /^\s*\d{4}[.\-/년]/.test(cell) && !parsePeriod(cell)) return "date";
  if (has("gpa") && parseGpa(cell)) return "gpa";
  if ((has("status") || has("kind")) && new RegExp(`^${STATUS_RE.source}$`).test(stripWs(cell))) {
    return has("status") ? "status" : "kind";
  }
  if (has("school") && SCHOOL_RE.test(cell)) return "school";
  if (has("issuer") && ISSUER_RE.test(cell)) return "issuer";
  return null;
}

/** 머리행 아래 한 줄을 열 이름에 맞춰 나눕니다. 빈 칸이 접혀 칸 수가 다를 때도 버팁니다. */
function mapRow(cells, keys) {
  const map = {};
  if (cells.length === keys.length) {
    cells.forEach((c, i) => { if (c) map[keys[i]] = c; });
    return map;
  }
  const rest = [];
  for (const c of cells) {
    if (!c) continue;
    const k = guessKey(c, keys);
    if (k && !map[k]) map[k] = c; else rest.push(c);
  }
  const free = keys.filter((k) => !map[k]);
  rest.forEach((c, i) => { if (free[i]) map[free[i]] = c; });
  return map;
}

function blockKind(keys) {
  const s = new Set(keys);
  if (s.has("school")) return "education";
  if (s.has("company")) return "career";
  if (s.has("cert")) return "certificates";
  if (s.has("test")) return "languages";
  if (s.has("award")) return "awards";
  if (s.has("category") || s.has("title")) return "activities";
  return "unknown";
}

/**
 * @returns {{blocks:Array<{kind:string, keys:string[], headerLineNo:number,
 *            rows:Array<{lineNo:number, raw:string, map:object, bullets:string[]}>}>,
 *            used:Set<number>}}
 */
export function tableBlocks(lines) {
  const blocks = [];
  const used = new Set();
  for (let i = 0; i < lines.length; i++) {
    const cells = cellsOf(lines[i]);
    if (!isHeaderRow(cells)) continue;
    const keys = cells.filter(Boolean).map((c) => colKey(c) || "etc");
    const block = { kind: blockKind(keys), keys, headerLineNo: i, rows: [] };
    used.add(i);
    let j = i + 1;
    for (; j < lines.length; j++) {
      const line = lines[j];
      if (!line.trim()) {
        /* 표 안에 빈 줄이 하나 끼는 문서가 있습니다 — 다음 줄도 표 모양이면 계속 */
        if (lines[j + 1] && cellsOf(lines[j + 1]).length >= 2 && !isHeaderRow(cellsOf(lines[j + 1]))) continue;
        break;
      }
      const c = cellsOf(line);
      if (isHeaderRow(c)) break;
      if (BULLET_RE.test(line) && block.rows.length) {
        /* 한 셀 안의 여러 문단은 "· 가 · 나" 한 줄로 옵니다 → 다시 나눕니다 */
        const parts = line.replace(BULLET_RE, "").split(/\s+[·•▪◦]\s+/).map((s) => s.trim()).filter(Boolean);
        block.rows[block.rows.length - 1].bullets.push(...parts);
        used.add(j);
        continue;
      }
      if (c.length < 2) break;
      block.rows.push({ lineNo: j, raw: line, map: mapRow(c, keys), bullets: [] });
      used.add(j);
    }
    blocks.push(block);
    i = j - 1;
  }
  return { blocks, used };
}

/* ============================================================
   공통 값 도구
   ============================================================ */

/** 목록 줄 한 줄을 검토 화면에 보여 줄 한 줄 글자로 */
const DISPLAY_FIELDS = {
  "resume.education":    ["period", "school", "major", "status", "gpa"],
  "resume.career":       ["period", "company", "role", "type"],
  "resume.certificates": ["date", "name", "issuer"],
  "resume.languages":    ["test", "score", "date"],
  "resume.awards":       ["date", "title", "org"],
  "resume.activities":   ["category", "period", "title"],
};
export function rowDisplay(path, row) {
  return (DISPLAY_FIELDS[path] || Object.keys(row || {}))
    .map((k) => String((row || {})[k] || "").trim()).filter(Boolean).join(" · ");
}

/** 날짜 덩어리를 전부 지웁니다 (회사명·역할을 뽑기 전에) */
const DATE_RUN = /(?<!\d)\d{2,4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2}\s*일?)?(?!\d)/g;

/** 기간 표기를 "2024.03 ~ 2027.02" 로 맞춥니다 */
const prettyPeriod = (s) => {
  const p = parsePeriod(s);
  return p ? formatPeriod(p) : String(s || "").trim();
};

/** 날짜 하나를 "2025.08" 로 */
function prettyDate(s) {
  const d = parseSingleDate(s);
  if (!d) return "";
  const [y, m] = d.iso.split("-");
  return m ? `${y}.${m}` : y;
}

/**
 * 학점. {score, scale, display} 또는 뒤바뀐 경우 {error, alt}.
 * "4.5/3.8" 같은 오타는 거부하고 뒤집은 값을 후보로 줍니다.
 */
export function parseGpa(s) {
  const m = String(s || "").match(/(\d{1,3}(?:\.\d{1,2})?)\s*\/\s*(\d{1,3}(?:\.\d{1,2})?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const SCALES = [4.0, 4.3, 4.5, 5.0, 100];
  if (!SCALES.includes(b)) {
    if (SCALES.includes(a) && b <= a) return { error: "swapped", alt: `${m[2]} / ${m[1]}`, raw: m[0] };
    return null;
  }
  if (a > b) {
    return { error: "swapped", alt: SCALES.includes(a) ? `${m[2]} / ${m[1]}` : "", raw: m[0] };
  }
  return { score: a, scale: b, display: `${m[1]} / ${m[2]}`, raw: m[0] };
}

/* ---------- 어학 시험별 점수 범위 ---------- */

const OPIC_LEVELS = ["AL", "IH", "IM3", "IM2", "IM1", "IM", "IL", "NH", "NM", "NL"];
const TOS_LEVELS = ["AL", "IH", "IM3", "IM2", "IM1", "IL", "NH"];

/**
 * @returns {{ok:boolean, value:string, note:string}}
 */
export function checkLangScore(test, raw) {
  const v = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  const n = Number(v);
  const bad = (why) => ({ ok: false, value: String(raw || "").trim(), note: `${test} 점수로는 ${why} — 확인이 필요합니다.` });
  switch (test) {
    case "TOEIC":
      if (!/^\d{1,4}$/.test(v)) return bad("숫자가 아닙니다");
      if (n < 10 || n > 990) return bad("10~990 범위를 벗어납니다");
      if (n % 5 !== 0) return bad("5점 단위가 아닙니다");
      return { ok: true, value: v, note: "" };
    case "TOEIC Speaking": {
      const lv = v.match(/^(?:LV\.?|LEVEL)(\d)$/);
      if (lv) return Number(lv[1]) >= 1 && Number(lv[1]) <= 8 ? { ok: true, value: `Lv.${lv[1]}`, note: "" } : bad("Lv1~8 이 아닙니다");
      if (TOS_LEVELS.includes(v)) return { ok: true, value: v, note: "" };
      if (/^\d{1,3}$/.test(v)) return n <= 200 ? { ok: true, value: v, note: "" } : bad("0~200 범위를 벗어납니다");
      return bad("알 수 없는 등급입니다");
    }
    case "OPIc":
      return OPIC_LEVELS.includes(v) ? { ok: true, value: v, note: "" } : bad("OPIc 등급(AL~NL)이 아닙니다");
    case "TEPS":
      if (!/^\d{1,4}$/.test(v)) return bad("숫자가 아닙니다");
      return n <= 990 ? { ok: true, value: v, note: n > 600 ? "구 TEPS(990점 만점) 점수 같습니다." : "" } : bad("990 을 넘습니다");
    case "TOEFL":
      if (!/^\d{1,4}$/.test(v)) return bad("숫자가 아닙니다");
      return n <= 120 ? { ok: true, value: v, note: "" } : bad("0~120 범위를 벗어납니다");
    case "IELTS":
      if (!/^\d(?:\.\d)?$/.test(v)) return bad("숫자가 아닙니다");
      return n <= 9 && (n * 2) % 1 === 0 ? { ok: true, value: v, note: "" } : bad("0~9, 0.5 단위가 아닙니다");
    case "HSK": {
      const m = v.match(/^([1-6])급?(?:\(?(\d{1,3})점?\)?)?$/);
      if (!m) return bad("1~6급이 아닙니다");
      if (m[2] && Number(m[2]) > 300) return bad("점수가 300 을 넘습니다");
      return { ok: true, value: m[2] ? `${m[1]}급 (${m[2]}점)` : `${m[1]}급`, note: "" };
    }
    case "JLPT":
      return /^N[1-5]$/.test(v) ? { ok: true, value: v, note: "" } : bad("N1~N5 가 아닙니다");
    case "JPT":
      if (!/^\d{1,4}$/.test(v)) return bad("숫자가 아닙니다");
      return n <= 990 ? { ok: true, value: v, note: "" } : bad("990 을 넘습니다");
    default:
      return { ok: true, value: String(raw || "").trim(), note: "" };
  }
}

/* 시험 이름 → 표준 이름. 토익과 토익 스피킹은 뒤를 봐서 구분합니다 (negative lookahead) */
const LANG_PATTERNS = [
  { test: "TOEIC Speaking", re: /(?:TOEIC\s*Speaking|TOEIC\s*SW|토익\s*스피킹|토스)\s*[:\-]?\s*((?:Lv\.?|Level)\s*\d|AL|IH|IM[1-3]|IL|NH|\d{1,4})/i },
  { test: "TOEIC",   re: /(?:TOEIC|토익)(?!\s*(?:Speaking|스피킹|SW|Writing|S\b|브릿지|Bridge))\s*[:\-]?\s*(\d{2,4})/i },
  { test: "OPIc",    re: /(?:OPIc|오픽)\s*[:\-]?\s*(AL|IH|IM\s*[1-3]|IM|IL|NH|NM|NL|[A-Z]{2}\d?)/i },
  { test: "TEPS",    re: /(?:TEPS|텝스)\s*[:\-]?\s*(\d{2,4})/i },
  { test: "TOEFL",   re: /(?:TOEFL|토플)(?:\s*i?BT)?\s*[:\-]?\s*(\d{1,4})/i },
  { test: "IELTS",   re: /(?:IELTS|아이엘츠)\s*[:\-]?\s*(\d{1,2}(?:\.\d)?)/i },
  { test: "HSK",     re: /(?:新?HSK|신\s*HSK)\s*[:\-]?\s*([1-6]\s*급?(?:\s*\(?\s*\d{1,3}\s*점?\s*\)?)?)/i },
  { test: "JLPT",    re: /JLPT\s*[:\-]?\s*(N\s*[1-5])/i },
  { test: "JPT",     re: /JPT\s*[:\-]?\s*(\d{2,4})/i },
];

/* ---------- 사전 ---------- */

const CERT_TERMS = ["빅데이터분석기사", "정보처리산업기사", "정보처리기능사", "정보처리기사", "사무자동화산업기사",
  "컴퓨터활용능력", "컴활", "워드프로세서", "전산회계", "사회복지사", "KBS한국어", "한국사능력검정", "한국사",
  "운전면허", "AWS Certified", "산업기사", "기능장", "기능사", "기사",
  "ITQ", "GTQ", "SQLD", "SQLP", "ADsP", "ADP", "FAT", "TAT"];
const CERT_RE = new RegExp(`(${CERT_TERMS.map((t) => t.replace(/\s/g, "\\s*")).join("|")})`);

const ISSUERS = ["한국산업인력공단", "대한상공회의소", "한국생산성본부", "한국정보통신진흥협회", "한국데이터산업진흥원",
  "국사편찬위원회", "도로교통공단", "한국콘텐츠진흥원", "Amazon Web Services", "Microsoft", "한국세무사회", "KBS"];
const ISSUER_RE = new RegExp(`(${ISSUERS.join("|")})`);

const AWARD_RE = /(대상|최우수상|우수상|장려상|금상|은상|동상|특별상|입상|[1-3]등|장학금|성적우수|공로상|인기상)/;
const SCHOLAR_RE = /(장학금|장학생|성적우수)/;
const ORG_RE = /([가-힣A-Za-z0-9()]+(?:대학교|학회|협회|재단|공단|위원회|진흥원|센터|부|청|시청|구청|도청|주식회사|㈜|\(주\)|그룹|협의회|연합회))/;

const COMPANY_RE = /(㈜|\(주\)|주식회사|\bInc\.?|\bCorp\.?|Co\.,?\s*Ltd\.?|그룹|은행|증권|전자|건설|테크)/i;
const WORKTYPE_RE = /(채용연계형\s*인턴|체험형\s*인턴|현장실습|아르바이트|계약직|정규직|파견직|프리랜서|인턴)/;

const NAME_STOP = new Set(["이력서", "자기소개서", "경력기술서", "지원서", "입사지원서", "학력사항", "경력사항",
  "인적사항", "자격사항", "대학교", "포트폴리오", "연락처", "기본정보", "자격증", "어학", "수상", "활동",
  "학력", "경력", "사진", "성명", "이름", "주소"]);

/* ============================================================
   추출기
   ============================================================ */

/* ---------- 이메일 ---------- */

const PLACEHOLDER_MAIL = /(example\.(com|org|net)|test\.com|email\.com|domain\.com|sample\.com|xxx|abc@abc|your(name)?@|@mail\.com$)/i;

function exEmail(ctx) {
  const lab = ctx.labels.get("email");
  const found = [];
  const re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  ctx.lines.forEach((line, lineNo) => {
    let m;
    while ((m = re.exec(line))) {
      const after = line[m.index + m[0].length] || "";
      if (HANGUL.test(after)) continue;                 /* 한글 줄바꿈 잔해 */
      if (PLACEHOLDER_MAIL.test(m[0])) continue;
      found.push({ v: m[0].toLowerCase(), lineNo, raw: line });
    }
  });
  const uniq = [...new Map(found.map((f) => [f.v, f])).values()];
  if (!uniq.length) return [];

  if (lab) {
    const inLab = uniq.find((u) => lab.value.toLowerCase().includes(u.v));
    if (inLab) {
      return [cand({ path: "me.email", group: "내 정보", label: "이메일", value: inLab.v, display: inLab.v,
        raw: lab.raw, lineNo: lab.lineNo, confidence: lab.via === "cell" ? CONF.CELL : CONF.INLINE, extractor: "email",
        alternatives: uniq.filter((u) => u !== inLab).map((u) => u.v) })];
    }
  }
  if (uniq.length === 1) {
    const u = uniq[0];
    return [cand({ path: "me.email", group: "내 정보", label: "이메일", value: u.v, display: u.v,
      raw: u.raw, lineNo: u.lineNo, confidence: CONF.UNIQUE, extractor: "email" })];
  }
  const sorted = [...uniq].sort((a, b) => Number(/\.ac\.kr$/.test(b.v)) - Number(/\.ac\.kr$/.test(a.v)));
  const best = sorted[0];
  return [cand({ path: "me.email", group: "내 정보", label: "이메일", value: best.v, display: best.v,
    raw: best.raw, lineNo: best.lineNo, confidence: CONF.MULTI, extractor: "email",
    alternatives: sorted.slice(1).map((u) => u.v),
    note: `이메일이 ${uniq.length}개 있습니다. 맞는 것을 골라주세요.` })];
}

/* ---------- 휴대폰 ---------- */

export function normalizeMobile(s) {
  const m = String(s || "").match(/(?<!\d)(?:\+?82[\s-]?\(?0?\)?|0)(1[016789])[\s.)-]*(\d{3,4})[\s.-]*(\d{4})(?!\d)/);
  if (!m) return null;
  return `0${m[1]}-${m[2]}-${m[3]}`;
}

function exPhone(ctx) {
  const lab = ctx.labels.get("phone");
  const found = [];
  const re = /(?<!\d)(?:\+?82[\s-]?\(?0?\)?|0)1[016789][\s.)-]*\d{3,4}[\s.-]*\d{4}(?!\d)/g;
  ctx.lines.forEach((line, lineNo) => {
    if (/생년|주민|계좌/.test(line)) return;
    let m;
    while ((m = re.exec(line))) {
      const v = normalizeMobile(m[0]);
      if (v) found.push({ v, lineNo, raw: line });
    }
  });
  const uniq = [...new Map(found.map((f) => [f.v, f])).values()];

  if (lab) {
    const v = normalizeMobile(lab.value);
    if (v) {
      return [cand({ path: "me.phone", group: "내 정보", label: "연락처", value: v, display: v, raw: lab.raw,
        lineNo: lab.lineNo, confidence: lab.via === "cell" ? CONF.CELL : CONF.INLINE, extractor: "phone",
        alternatives: uniq.filter((u) => u.v !== v).map((u) => u.v) })];
    }
  }
  if (!uniq.length) return [];
  const u = uniq[0];
  return [cand({ path: "me.phone", group: "내 정보", label: "연락처", value: u.v, display: u.v, raw: u.raw,
    lineNo: u.lineNo, confidence: uniq.length === 1 ? CONF.UNIQUE : CONF.MULTI, extractor: "phone",
    alternatives: uniq.slice(1).map((x) => x.v),
    note: uniq.length > 1 ? `휴대폰 번호가 ${uniq.length}개 있습니다.` : "" })];
}

/* ---------- 이름 ---------- */

function cleanName(s) {
  const v = String(s || "").replace(/\(.*?\)|（.*?）/g, "").replace(/[:：]/g, "").trim();
  const k = stripWs(v);
  if (/^[가-힣]{2,5}$/.test(k) && !NAME_STOP.has(k)) return k;
  if (/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(v)) return v.replace(/\s+/g, " ");
  return null;
}

function exName(ctx) {
  const lab = ctx.labels.get("name");
  if (lab) {
    const v = cleanName(lab.value);
    if (v) {
      return [cand({ path: "me.name", group: "내 정보", label: "이름", value: v, display: v, raw: lab.raw,
        lineNo: lab.lineNo, confidence: lab.via === "cell" ? CONF.CELL : CONF.INLINE, extractor: "name" })];
    }
    return [cand({ path: "me.name", group: "내 정보", label: "이름", value: lab.value, display: lab.value,
      raw: lab.raw, lineNo: lab.lineNo, confidence: CONF.OUT_OF_RANGE, extractor: "name",
      note: "이름 칸 옆 글자가 이름 모양이 아닙니다 — 확인이 필요합니다." })];
  }
  /* 문서 맨 위에 혼자 있는 2~4자 한글 — 자동 반영하지 않습니다 */
  for (let i = 0; i < Math.min(ctx.lines.length, 15); i++) {
    for (const c of cellsOf(ctx.lines[i])) {
      const k = stripWs(c);
      if (/^[가-힣]{2,4}$/.test(k) && !NAME_STOP.has(k)) {
        return [cand({ path: "me.name", group: "내 정보", label: "이름", value: k, display: k,
          raw: ctx.lines[i], lineNo: i, confidence: CONF.POSITION, extractor: "name", noAuto: true,
          note: "문서 위쪽에 혼자 있는 글자라 이름으로 추정했습니다. 맞으면 체크해 주세요." })];
      }
    }
  }
  return [];
}

/* ---------- 생년월일 ---------- */

function ageOf(iso, today) {
  const [y, m, d] = iso.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - y - ((tm < m || (tm === m && td < d)) ? 1 : 0);
}

function exBirth(ctx) {
  const out = [];
  const lab = ctx.labels.get("birth");
  const mk = (iso, conf, raw, lineNo, note = "") => {
    const age = ageOf(iso, ctx.today);
    if (age < 17 || age > 45) {
      conf = CONF.OUT_OF_RANGE;
      note = `만 ${age}세로 계산됩니다 — 확인이 필요합니다.`;
    }
    return cand({ path: "me.birth", group: "내 정보", label: "생년월일", value: iso, display: iso.replace(/-/g, "."),
      raw, lineNo, confidence: conf, extractor: "birth", note });
  };

  if (lab) {
    const d = parseSingleDate(lab.value);
    if (d && d.granularity === "ymd") out.push(mk(d.iso, lab.via === "cell" ? CONF.CELL : CONF.INLINE, lab.raw, lab.lineNo));
  }
  if (!out.length) {
    ctx.lines.forEach((line, lineNo) => {
      if (out.length || !/(출생|생\b|생\)|년생|\d일생)/.test(line)) return;
      const d = parseSingleDate(line);
      if (d && d.granularity === "ymd") out.push(mk(d.iso, CONF.STRUCT, line, lineNo));
    });
  }
  if (ctx.rrnFront) {
    const iso = birthFromRrn(ctx.rrnFront);
    if (iso) {
      if (!out.length) out.push(mk(iso, 0.6, "주민등록번호 (가려짐)", -1, "주민등록번호 앞자리에서 추정했습니다."));
      else if (out[0].value !== iso) out[0].alternatives.push(iso);
    }
  }
  return out;
}

/* ---------- 주소 ---------- */

const SIDO = /(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|충청|전라|경상)(특별시|광역시|특별자치시|특별자치도|도)?/;

export function addressScore(line) {
  let s = 0;
  if (SIDO.test(line)) s += 2;
  if (/[가-힣]+[시군구](?![가-힣])/.test(line)) s += 2;
  if (/[가-힣0-9]+(로|길)\s*\d+/.test(line)) s += 2;
  if (/\d+\s*(동|호)(?![가-힣])|[가-힣]+동(?![가-힣])/.test(line)) s += 1;
  if (/(?<!\d)\(?\d{5}\)?(?!\d)/.test(line)) s += 1;
  if (/^(주\s*소|현\s*주\s*소|거\s*주\s*지)\s*[:：\t]/.test(line.trim())) s += 3;
  return s;
}

function exAddress(ctx) {
  const lab = ctx.labels.get("address");
  if (lab && addressScore(lab.value) >= 2) {
    return [cand({ path: "me.address", group: "내 정보", label: "사는 곳", value: lab.value, display: lab.value,
      raw: lab.raw, lineNo: lab.lineNo, confidence: lab.via === "cell" ? CONF.CELL : CONF.INLINE, extractor: "address" })];
  }
  const hits = [];
  ctx.lines.forEach((line, lineNo) => {
    if (ctx.tableUsed.has(lineNo) || line.length > 120) return;
    /* 표 줄이면 칸마다 따로 봅니다 — 줄 전체를 주소로 잡지 않게 */
    for (const part of line.includes("\t") ? cellsOf(line) : [line]) {
      if (part.length > 90) continue;
      const s = addressScore(part);
      if (s >= 4) {
        const v = part.replace(/^(주\s*소|현\s*주\s*소|거\s*주\s*지)\s*[:：\t]\s*/, "").trim();
        hits.push({ v, s, lineNo, raw: line });
      }
    }
  });
  if (!hits.length) return [];
  hits.sort((a, b) => b.s - a.s);
  const h = hits[0];
  return [cand({ path: "me.address", group: "내 정보", label: "사는 곳", value: h.v, display: h.v, raw: h.raw,
    lineNo: h.lineNo, confidence: hits.length === 1 ? CONF.STRUCT : CONF.MULTI, extractor: "address",
    alternatives: hits.slice(1).map((x) => x.v) })];
}

/* ---------- 희망 직무 · 학교 (라벨이 있을 때만) ---------- */

function exLabeledMe(ctx) {
  const out = [];
  const pairs = [["job", "희망 직무"], ["school", "학교"], ["major", "학과·전공"]];
  for (const [k, label] of pairs) {
    const lab = ctx.labels.get(k);
    if (!lab || lab.value.length > 40) continue;
    out.push(cand({ path: `me.${k}`, group: "내 정보", label, value: lab.value, display: lab.value, raw: lab.raw,
      lineNo: lab.lineNo, confidence: lab.via === "cell" ? CONF.CELL : CONF.INLINE, extractor: "labeled" }));
  }
  return out;
}

/* ---------- 학력 ---------- */

function normStatus(s, period) {
  const m = String(s || "").match(STATUS_RE);
  let st = m ? m[1] : "";
  let note = "";
  if (st === "재학중") st = "재학";
  if (st === "휴학중") st = "휴학";
  if (st === "졸업유예") { st = "졸업예정"; note = "'졸업유예' 는 '졸업예정' 으로 넣었습니다."; }
  if (!st && period) {
    const p = parsePeriod(period);
    if (p && p.endYM) {
      const [y, mo] = p.endYM.split("-").map(Number);
      const now = new Date();
      const future = y > now.getFullYear() || (y === now.getFullYear() && (mo || 12) >= now.getMonth() + 1);
      st = future ? "재학" : "졸업";
      note = `구분이 적혀 있지 않아 기간으로 '${st}' 을(를) 추정했습니다.`;
    }
  }
  return { status: st, note };
}

function eduCand(row, conf, raw, lineNo, extra = {}) {
  const gp = parseGpa(row.gpa || "");
  let gpa = "";
  let note = extra.note || "";
  const alternatives = [];
  if (gp && gp.display) gpa = gp.display;
  else if (gp && gp.error) {
    note = `${note} 학점 '${gp.raw}' 은 앞뒤가 바뀐 것 같아 넣지 않았습니다${gp.alt ? ` (혹시 ${gp.alt}?)` : ""}.`.trim();
    if (gp.alt) alternatives.push(gp.alt);
    /* 학점만 거부하고 줄 자체의 신뢰도는 그대로 둡니다 */
  }
  const st = normStatus(row.status, row.period);
  if (st.note) note = `${note} ${st.note}`.trim();
  const value = {
    period: row.period ? prettyPeriod(row.period) : "",
    school: String(row.school || "").trim(),
    major: String(row.major || "").trim(),
    status: st.status,
    gpa,
  };
  return cand({ path: "resume.education", group: "학력", label: value.school || "학력",
    value, display: [value.period, value.school, value.major, value.status, value.gpa].filter(Boolean).join(" · "),
    raw, lineNo, confidence: conf, extractor: "education", note, alternatives });
}

function exEducation(ctx) {
  const out = [];
  for (const b of ctx.blocks.filter((x) => x.kind === "education")) {
    for (const r of b.rows) {
      const m = r.map;
      if (!m.school) continue;
      out.push(eduCand({ ...m, status: m.status || m.kind }, CONF.COLUMN, r.raw, r.lineNo));
    }
  }
  ctx.lines.forEach((line, lineNo) => {
    if (ctx.tableUsed.has(lineNo)) return;
    const sm = line.match(SCHOOL_RE);
    if (!sm || line.length > 100) return;
    if (/(입학|지원|합격|방문|강의|교수)/.test(line) && !parsePeriod(line)) return;
    /* "공모전 최우수상 / 한국대학교" 처럼 학교가 주최 기관으로 나온 줄은 학력이 아닙니다 */
    if (AWARD_RE.test(line) || CERT_RE.test(line) || /(주최|주관|수여|교육|과정|이수)/.test(line)) return;
    const cells = cellsOf(line);
    const near = [line, ctx.lines[lineNo - 1] || "", ctx.lines[lineNo + 1] || ""];
    const period = near.map((l) => (parsePeriod(l) ? l : "")).find(Boolean) || "";
    const majorCell = cells.length > 1
      ? cells.find((c) => c !== sm[1] && /(학과|학부|전공|계열)/.test(c) && !parsePeriod(c)) : "";
    const majorM = line.replace(sm[1], "").match(/([가-힣A-Za-z]+(?:학과|학부|전공|계열))/);
    const gpaM = parseGpa(line);
    const row = {
      school: sm[1],
      major: majorCell ? majorCell.replace(sm[1], "").trim() : (majorM ? majorM[1] : ""),
      period: period ? (parsePeriod(line) ? (cells.find((c) => parsePeriod(c)) || line) : period) : "",
      status: line,
      gpa: gpaM ? gpaM.raw : "",
    };
    out.push(eduCand(row, row.period ? CONF.STRUCT : CONF.WEAK, line, lineNo));
  });
  return out;
}

/* ---------- 학점 (라벨만 있고 학력 줄에 안 붙은 것) ---------- */

function exGpa(ctx) {
  const lab = ctx.labels.get("gpa");
  if (!lab) return [];
  const gp = parseGpa(lab.value);
  if (!gp) return [];
  return [{ gpaOnly: true, gp, raw: lab.raw, lineNo: lab.lineNo }];
}

/* ---------- 자격증 ---------- */

function certCand(row, conf, raw, lineNo) {
  const value = {
    date: row.date ? prettyDate(row.date) || row.date : "",
    name: String(row.name || "").trim(),
    issuer: String(row.issuer || "").trim(),
    grade: (String(row.name || "").match(/([1-3])\s*급/) || [])[1] ? `${String(row.name).match(/([1-3])\s*급/)[1]}급` : "",
  };
  return cand({ path: "resume.certificates", group: "자격증", label: value.name, value,
    display: [value.date, value.name, value.issuer].filter(Boolean).join(" · "),
    raw, lineNo, confidence: conf, extractor: "certificate" });
}

function exCertificates(ctx) {
  const out = [];
  for (const b of ctx.blocks.filter((x) => x.kind === "certificates")) {
    for (const r of b.rows) {
      if (!r.map.cert) continue;
      /* 자격증 표에 어학 점수를 같이 적는 사람이 많습니다 — 어학 추출기가 맡습니다 */
      if (LANG_PATTERNS.some((p) => p.re.test(r.map.cert))) continue;
      out.push(certCand({ name: r.map.cert, issuer: r.map.issuer, date: r.map.date }, CONF.COLUMN, r.raw, r.lineNo));
    }
  }
  ctx.lines.forEach((line, lineNo) => {
    if (ctx.tableUsed.has(lineNo) || line.length > 70) return;
    const m = line.match(CERT_RE);
    if (!m) return;
    if (LANG_PATTERNS.some((p) => p.re.test(line)) && !/자격/.test(line)) return;
    const segs = line.split(/\t|\s*[/|,]\s*|\s{2,}/).map((s) => s.trim()).filter(Boolean);
    let name = segs.find((s) => CERT_RE.test(s)) || m[1];
    name = name.replace(/(?<!\d)\d{4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2}\s*일?)?/g, "")
               .replace(ISSUER_RE, "").replace(/\(\s*\)/g, "")
               .replace(/[·:]+\s*$/g, "").replace(/^[-•·▪◦*]\s*/, "").trim();
    /* 짝이 안 맞는 괄호만 정리합니다 — "SQLD (SQL 개발자)" 의 닫는 괄호를 떼면 안 됩니다 */
    if (/\)+\s*$/.test(name) && !name.includes("(")) name = name.replace(/\)+\s*$/, "").trim();
    if (/\(\s*$/.test(name)) name = name.replace(/\(\s*$/, "").trim();
    if (!name || name.length > 40) return;
    const iss = line.match(ISSUER_RE);
    const date = parseSingleDate(line) ? line : "";
    out.push(certCand({ name, issuer: iss ? iss[1] : "", date }, date ? CONF.STRUCT : CONF.WEAK, line, lineNo));
  });
  return out;
}

/* ---------- 어학 ---------- */

function exLanguages(ctx) {
  const out = [];
  const langRows = new Set();
  for (const b of ctx.blocks.filter((x) => x.kind === "languages")) {
    for (const r of b.rows) langRows.add(r.lineNo);
  }
  ctx.lines.forEach((line, lineNo) => {
    for (const p of LANG_PATTERNS) {
      const m = line.match(p.re);
      if (!m) continue;
      const chk = checkLangScore(p.test, m[1]);
      const rest = line.slice(m.index + m[0].length);
      const date = prettyDate(rest) || (line.includes("\t") ? prettyDate(line) : "");
      const value = { test: p.test, score: chk.value, date };
      out.push(cand({ path: "resume.languages", group: "어학", label: `${p.test} ${chk.value}`, value,
        display: [p.test, chk.value, date].filter(Boolean).join(" · "), raw: line, lineNo,
        confidence: chk.ok ? (langRows.has(lineNo) ? CONF.COLUMN : CONF.UNIQUE) : CONF.OUT_OF_RANGE,
        extractor: "language", note: chk.note }));
      /* 토익과 토익 스피킹이 한 줄에 같이 있을 수 있어 break 하지 않습니다 */
    }
  });
  return out;
}

/* ---------- 수상 · 장학 ---------- */

function awardCand(row, conf, raw, lineNo) {
  const title = String(row.title || "").trim();
  const value = {
    date: row.date ? prettyDate(row.date) || row.date : "",
    title,
    org: String(row.org || "").trim(),
    desc: "",
  };
  return cand({ path: "resume.awards", group: SCHOLAR_RE.test(title) ? "장학" : "수상", label: title, value,
    display: [value.date, value.title, value.org].filter(Boolean).join(" · "),
    raw, lineNo, confidence: conf, extractor: "award" });
}

function exAwards(ctx) {
  const out = [];
  for (const b of ctx.blocks.filter((x) => x.kind === "awards")) {
    for (const r of b.rows) {
      if (!r.map.award) continue;
      out.push(awardCand({ title: r.map.award, org: r.map.org, date: r.map.date }, CONF.COLUMN, r.raw, r.lineNo));
    }
  }
  ctx.lines.forEach((line, lineNo) => {
    if (ctx.tableUsed.has(lineNo)) return;
    if (!AWARD_RE.test(line)) return;
    if (line.length > 70 && !line.includes("\t")) return;             /* 자기소개 문장 속 "우수상" 은 건너뜀 */
    if (CERT_RE.test(line) && !/상|장학/.test(line.replace(CERT_RE, ""))) return;
    const segs = line.split(/\t|\s*[/|,]\s*|\s{2,}/).map((s) => s.trim()).filter(Boolean);
    let title = segs.find((s) => AWARD_RE.test(s)) || line;
    title = title.replace(/(?<!\d)\d{4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2}\s*일?)?/g, "")
                 .replace(/^[-•·▪◦*]\s*/, "").replace(/[()]\s*$/, "").trim();
    const orgSeg = segs.find((s) => s !== title && ORG_RE.test(s) && !AWARD_RE.test(s));
    const orgM = line.match(/(?:주최|주관|수여)\s*[:：]?\s*([^\t/|,()]+)/);
    const org = orgM ? orgM[1].trim() : (orgSeg || "");
    const date = parseSingleDate(line) ? line : "";
    if (!title || title.length > 60) return;
    out.push(awardCand({ title, org, date }, date ? CONF.STRUCT : CONF.WEAK, line, lineNo));
  });
  return out;
}

/* ---------- 경력 ---------- */

function careerCand(row, conf, raw, lineNo) {
  const tm = String(row.type || row.all || "").match(WORKTYPE_RE);
  let type = tm ? tm[1].replace(/\s+/g, " ") : "";
  let note = "";
  if (/채용연계형/.test(type)) { type = "인턴"; note = "'채용연계형 인턴' 은 '인턴' 으로 넣었습니다."; }
  const value = {
    period: row.period ? prettyPeriod(row.period) : "",
    company: String(row.company || "").trim(),
    role: String(row.role || "").trim(),
    type,
    duties: (row.duties || []).join("\n"),
  };
  return cand({ path: "resume.career", group: "경력", label: value.company, value,
    display: [value.period, value.company, value.role, value.type].filter(Boolean).join(" · "),
    raw, lineNo, confidence: conf, extractor: "career", note });
}

const COMPANY_NAME_RE = /((?:㈜|\(주\)|주식회사)\s*[가-힣A-Za-z0-9&]+|[가-힣A-Za-z0-9&]+\s*(?:㈜|\(주\)|주식회사)|[가-힣A-Za-z0-9&]+(?:그룹|은행|증권|전자|건설|테크)|[A-Za-z0-9& ]+(?:Inc\.?|Corp\.?|Co\.,?\s*Ltd\.?))/i;

function exCareer(ctx) {
  const out = [];
  for (const b of ctx.blocks.filter((x) => x.kind === "career")) {
    for (const r of b.rows) {
      const m = r.map;
      if (!m.company) continue;
      const duties = [...(m.duties ? [m.duties] : []), ...r.bullets];
      out.push(careerCand({ ...m, type: m.type || m.kind, duties }, CONF.COLUMN, r.raw, r.lineNo));
    }
  }
  const compLab = ctx.labels.get("career");
  ctx.lines.forEach((line, lineNo) => {
    if (ctx.tableUsed.has(lineNo) || line.length > 100) return;
    if (SCHOOL_RE.test(line)) return;
    const period = parsePeriod(line);
    if (!period) return;
    /* 날짜를 먼저 지워야 "2023.12 (주)한빛" 에서 "12 (주)" 를 회사로 잡지 않습니다 */
    const body = line.replace(DATE_RUN, " ").replace(/현\s*재|재직\s*중/g, " ");
    const nameM = body.match(COMPANY_NAME_RE);
    const labeled = compLab && Math.abs(compLab.lineNo - lineNo) <= 1 ? compLab.value : "";
    if (!nameM && !labeled) return;
    const company = labeled || nameM[1].trim();
    const cells = cellsOf(line);
    let role = "";
    if (cells.length > 1) {
      role = cells.find((c) => c !== company && !parsePeriod(c) && !WORKTYPE_RE.test(c) && !c.includes(company)) || "";
    } else {
      role = body.replace(company, " ").replace(WORKTYPE_RE, " ")
                 .replace(/[~\-–|/()]+/g, " ").replace(/\s+/g, " ").trim();
    }
    const duties = [];
    for (let j = lineNo + 1; j < ctx.lines.length && BULLET_RE.test(ctx.lines[j]); j++) {
      duties.push(ctx.lines[j].replace(BULLET_RE, "").trim());
    }
    const periodText = cells.find((c) => parsePeriod(c)) || period.raw;
    out.push(careerCand({ period: periodText, company, role: role.slice(0, 30), all: line, duties },
      CONF.STRUCT, line, lineNo));
  });
  return out;
}

/* ---------- 활동 (표 머리행이 있을 때만) ---------- */

function exActivities(ctx) {
  const out = [];
  for (const b of ctx.blocks.filter((x) => x.kind === "activities")) {
    for (const r of b.rows) {
      const m = r.map;
      if (!m.title) continue;
      const value = { category: m.category || m.kind || "", period: m.period ? prettyPeriod(m.period) : "",
                      title: m.title, content: r.bullets.join("\n") };
      out.push(cand({ path: "resume.activities", group: "활동", label: value.title, value,
        display: [value.category, value.period, value.title].filter(Boolean).join(" · "),
        raw: r.raw, lineNo: r.lineNo, confidence: CONF.COLUMN, extractor: "activity" }));
    }
  }
  return out;
}

/* ============================================================
   목록 줄의 퍼지 키 — 같은 줄이면 "추가" 가 아니라 "갱신"
   ============================================================ */

const fk = (s) => stripWs(s).toLowerCase().replace(/\(샘플\)|[()㈜·.,]/g, "").replace(/주식회사|\(주\)/g, "");

export function rowKey(path, row) {
  const r = row || {};
  switch (path) {
    case "resume.education":    return fk(r.school);
    case "resume.career": {
      const p = parsePeriod(r.period || "");
      return `${fk(r.company)}|${p ? p.startYM : ""}`;
    }
    case "resume.certificates": return fk(r.name);
    case "resume.languages":    return `${fk(r.test)}|${fk(r.score)}`;
    case "resume.awards":       return fk(r.title);
    case "resume.activities":   return fk(r.title);
    default: return "";
  }
}

/* ============================================================
   전부 돌리기
   ============================================================ */

export const EXTRACTORS = [exName, exBirth, exPhone, exEmail, exAddress, exLabeledMe,
  exEducation, exGpa, exCertificates, exLanguages, exAwards, exCareer, exActivities];

/**
 * @param {string} text  normalizeText + redactSensitive 를 거친 글자
 * @param {{rrnFront?:string, fallback?:boolean, today?:string}} opts
 * @returns {Array} ImportCandidate[]
 */
export function runExtractors(text, { rrnFront = "", fallback = false, today = "" } = {}) {
  const lines = splitLines(text).map((l) => l.replace(/^\s+/, ""));
  const { blocks, used } = tableBlocks(lines);
  /* 머리행·표 줄은 라벨-값 읽기에서 뺍니다 */
  const labelLines = lines.map((l, i) => (used.has(i) ? "" : l));
  const d = new Date();
  const ctx = {
    lines, blocks, tableUsed: used,
    labels: readLabeledFields(labelLines),
    rrnFront, fallback,
    today: today || `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
  };

  let all = [];
  let gpaOnly = [];
  for (const ex of EXTRACTORS) {
    try {
      const got = ex(ctx);
      for (const c of got) (c.gpaOnly ? gpaOnly : all).push(c);
    } catch (e) {
      console.error(`추출기 ${ex.name} 실패`, e);
    }
  }

  /* 목록 줄 합치기 — 같은 키면 신뢰도 높은 쪽을 두고 빈 칸만 채웁니다 */
  const merged = [];
  const byKey = new Map();
  for (const c of all) {
    if (!c.path.startsWith("resume.")) { merged.push(c); continue; }
    const k = `${c.path}#${rowKey(c.path, c.value)}`;
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, c); merged.push(c); continue; }
    const [hi, lo] = prev.confidence >= c.confidence ? [prev, c] : [c, prev];
    for (const f of Object.keys(lo.value)) if (!hi.value[f] && lo.value[f]) hi.value[f] = lo.value[f];
    hi.display = rowDisplay(hi.path, hi.value);
    if (hi !== prev) merged[merged.indexOf(prev)] = hi;
    byKey.set(k, hi);
  }
  all = merged;

  /* 라벨로만 나온 학점은 첫 대학 줄에 붙입니다 */
  for (const g of gpaOnly) {
    if (!g.gp.display) continue;
    const edu = all.find((c) => c.path === "resume.education" && /대학/.test(c.value.school) && !c.value.gpa);
    if (edu) {
      edu.value.gpa = g.gp.display;
      edu.display = rowDisplay(edu.path, edu.value);
    }
  }

  /* 학교·전공 라벨이 없으면 가장 위의 대학 줄에서 내 정보 후보를 만듭니다 */
  const uni = all.find((c) => c.path === "resume.education" && /대학/.test(c.value.school));
  if (uni) {
    if (!all.some((c) => c.path === "me.school")) {
      all.push(cand({ path: "me.school", group: "내 정보", label: "학교", value: uni.value.school,
        display: uni.value.school, raw: uni.raw, lineNo: uni.lineNo,
        confidence: Math.min(uni.confidence, CONF.STRUCT), extractor: "education" }));
    }
    if (uni.value.major && !all.some((c) => c.path === "me.major")) {
      all.push(cand({ path: "me.major", group: "내 정보", label: "학과·전공", value: uni.value.major,
        display: uni.value.major, raw: uni.raw, lineNo: uni.lineNo,
        confidence: Math.min(uni.confidence, CONF.STRUCT), extractor: "education" }));
    }
  }

  if (fallback) {
    for (const c of all) {
      c.confidence = Math.max(0.1, Math.round((c.confidence - CONF.FALLBACK_PENALTY) * 100) / 100);
      c.note = `${c.note} 문서 구조를 정확히 못 읽어 신뢰도를 낮췄습니다.`.trim();
    }
  }

  const ORDER = ["내 정보", "학력", "경력", "자격증", "어학", "수상", "장학", "활동"];
  const ME_ORDER = ["me.name", "me.birth", "me.phone", "me.email", "me.address", "me.school", "me.major", "me.job"];
  return all.sort((a, b) => (ORDER.indexOf(a.group) - ORDER.indexOf(b.group))
    || (ME_ORDER.indexOf(a.path) - ME_ORDER.indexOf(b.path)) || (a.lineNo - b.lineNo));
}

export { LANG_PATTERNS, CERT_RE, AWARD_RE, prettyPeriod, prettyDate };
