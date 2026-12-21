/* ============================================================
   lib/textnorm.js — 뽑아낸 글자 다듬기 · 라벨-값 읽기
   ------------------------------------------------------------
   [NFC 가 없으면 전부 실패합니다]
   맥에서 만든 파일과 일부 HWPX 는 한글을 풀어쓴 형태(NFD)로 줍니다.
   'ㅎ'+'ㅏ'+'ㄴ' 처럼요. 그러면 [가-힣] 정규식이 아무것도 못 잡습니다.
   normalize("NFC") 한 줄이 "추출기가 동작한다 / 0건이다" 를 가릅니다.
   ============================================================ */

/** 전각 영숫자·기호를 반각으로 (HWP 문서에 ０１０－１２３４ 가 흔합니다) */
export function toHalfWidth(s) {
  return String(s).replace(/[！-～]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

export const stripWs = (s) => String(s ?? "").replace(/\s+/g, "");

/**
 * 문서에서 뽑은 글자를 규칙 추출기가 다룰 수 있는 모양으로 만듭니다.
 * 탭은 절대 건드리지 않습니다 (표 구조가 거기 담겨 있습니다).
 */
export function normalizeText(raw) {
  let s = String(raw ?? "");

  s = s.replace(/\r\n?/g, "\n");
  s = s.normalize("NFC");                       /* ← 이 줄이 핵심입니다 */

  s = s
    .replace(/[\u00A0\u2007\u202F\u3000]/g, " ")      /* 안 꺾이는 공백들 */
    .replace(/[\u200B\u200C\u200D\uFEFF\u00AD]/g, "") /* 보이지 않는 글자 */
    .replace(/[\u2028\u2029]/g, "\n");   /* 줄 구분 문자 — 날것으로 쓰면 정규식 안에서 줄바꿈이 되어 파일 전체가 안 읽힙니다 */

  s = toHalfWidth(s);

  s = s
    .replace(/[‐‑‒–—―﹣－]/g, "-")  /* 대시 변종 */
    .replace(/[∼〜～]/g, "~")                                 /* 물결 변종 */
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”‟]/g, '"');

  /* 줄 안의 연속 공백만 축약하고 줄 끝 공백을 없앱니다. 탭은 그대로. */
  s = s.split("\n").map((line) => line.replace(/ {2,}/g, " ").replace(/[ ]+$/, "")).join("\n");

  return s.replace(/\n{3,}/g, "\n\n").trim();
}

export const splitLines = (text) => String(text ?? "").split("\n");

/** 한 줄을 셀로 나눕니다 (표에서 온 줄이면 탭이 열 경계입니다) */
export const cellsOf = (line) => String(line ?? "").split("\t").map((c) => c.trim());

/* ---------- 라벨-값 읽기 ---------- */

/**
 * 라벨 사전. 값은 표준 키입니다.
 * 라벨 안의 공백은 지운 뒤 비교하므로 "성 명" 도 "성명" 으로 맞습니다.
 */
const LABELS = {
  이름: "name", 성명: "name", 한글성명: "name", 성함: "name", name: "name", 지원자명: "name",
  생년월일: "birth", 생일: "birth", 생년: "birth", birth: "birth", 출생년월일: "birth",
  연락처: "phone", 휴대폰: "phone", 휴대전화: "phone", 핸드폰: "phone", 전화번호: "phone",
  전화: "phone", 모바일: "phone", phone: "phone", tel: "phone", mobile: "phone", hp: "phone",
  이메일: "email", "e-mail": "email", email: "email", 메일: "email", 이메일주소: "email",
  주소: "address", 현주소: "address", 거주지: "address", address: "address", 사는곳: "address",
  학교: "school", 학교명: "school", 출신학교: "school", 대학: "school", 대학교: "school",
  최종학력: "school", school: "school",
  전공: "major", 학과: "major", 학부: "major", 전공학과: "major", major: "major",
  학년: "grade", 학적: "grade",
  학점: "gpa", 평점: "gpa", 성적: "gpa", gpa: "gpa", 학점평균: "gpa",
  졸업: "gradAt", 졸업일: "gradAt", 졸업년월: "gradAt", 졸업예정일: "gradAt",
  지원분야: "job", 희망직무: "job", 희망분야: "job", 지원직무: "job", 직무: "job", 지망: "job",
  자격증: "certificate", 자격사항: "certificate", 면허: "certificate",
  어학: "language", 어학점수: "language", 어학사항: "language", 외국어: "language",
  경력: "career", 경력사항: "career", 근무처: "career", 회사명: "career", 근무기간: "period",
  기간: "period", 재직기간: "period",
  수상: "award", 수상내역: "award", 수상경력: "award",
  발행기관: "issuer", 발급기관: "issuer", 시행처: "issuer", 주관: "issuer", 주최: "issuer",
};

const labelKey = (cell) => {
  const k = stripWs(cell).replace(/[:：·\-]+$/, "").toLowerCase();
  return LABELS[k] || null;
};

/**
 * 표에서 온 줄과 "라벨: 값" 줄에서 값을 뽑습니다.
 *
 * 셀 병합 때문에 열이 밀릴 수 있으므로 짝수 번째 셀만 라벨로 보지 않고
 * 모든 셀을 사전과 맞춰 봅니다. 값은 그 뒤의 첫 비어있지 않은 셀입니다.
 *
 * @returns {Map<string, {value:string, lineNo:number, via:"cell"|"inline"|"next", raw:string}>}
 */
export function readLabeledFields(lines) {
  const out = new Map();
  const put = (key, value, lineNo, via, raw) => {
    const v = String(value || "").trim();
    if (!key || !v) return;
    if (out.has(key)) return;              /* 먼저 나온 값이 보통 맞습니다 */
    out.set(key, { value: v, lineNo, via, raw });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;

    const cells = cellsOf(line);

    if (cells.length >= 2) {
      for (let c = 0; c < cells.length; c++) {
        const key = labelKey(cells[c]);
        if (!key) continue;
        /* 뒤쪽에서 값이 있는 첫 셀 */
        let v = "";
        for (let d = c + 1; d < cells.length; d++) {
          if (cells[d] && !labelKey(cells[d])) { v = cells[d]; break; }
          if (cells[d]) break;             /* 라벨이 연달아 오면 그만 */
        }
        if (v) put(key, v, i, "cell", line);
        else if (lines[i + 1] && cellsOf(lines[i + 1])[c]) {
          put(key, cellsOf(lines[i + 1])[c], i, "next", line);
        }
      }
      continue;
    }

    /* 탭이 없는 줄 — "라벨 : 값" 꼴 */
    const m = line.match(/^\s*([가-힣A-Za-z\- ]{1,12})\s*[:：]\s*(.+)$/);
    if (m) put(labelKey(m[1]), m[2], i, "inline", line);
  }

  return out;
}

/** 여러 줄 텍스트를 의미 있는 줄 배열로 */
export const meaningfulLines = (text) =>
  splitLines(text).map((l) => l.trim()).filter((l) => l.length > 0);
