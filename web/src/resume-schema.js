/* ============================================================
   resume-schema.js — 이력서 항목 정의 (화면 · Word 파일 공용)
   ------------------------------------------------------------
   화면 입력칸과 내려받는 .docx 표가 같은 정의에서 나옵니다.
   → 화면에서 보이는 것 = 받는 파일

   cols.w 는 Word 표의 열 폭(twip)이고, 한 줄의 합이 9638 = A4 본문 폭입니다.
   ============================================================ */

export const GRAD_STATUS = ["재학", "휴학", "졸업예정", "졸업", "수료", "중퇴", "편입"];
export const WORK_TYPES = ["인턴", "체험형 인턴", "현장실습", "아르바이트", "계약직", "정규직", "파견직", "프리랜서"];

export const SECTIONS = [
  {
    key: "education",
    title: "학력",
    required: true,
    hint: "최근 학력순",
    fields: [
      { k: "period", label: "기간",       ph: "2022.03 ~ 2026.02" },
      { k: "school", label: "학교명",     ph: "한국대학교" },
      { k: "major",  label: "전공·학과",  ph: "컴퓨터공학과" },
      { k: "status", label: "구분",       type: "select", options: GRAD_STATUS },
      { k: "gpa",    label: "학점 (선택)", ph: "3.8 / 4.5" },
    ],
    cols: [
      { k: "period", label: "기간",   w: 1900 },
      { k: "school", label: "학교명", w: 2500 },
      { k: "major",  label: "전공",   w: 2600 },
      { k: "status", label: "구분",   w: 1200 },
      { k: "gpa",    label: "학점",   w: 1438 },
    ],
    titleOf: (r) => [r.school, r.major].filter(Boolean).join(" · ") || "새 학력",
    emptyText: "—",
  },
  {
    key: "career",
    title: "경력",
    hint: "경력이 없으면 ‘신입’으로 표시합니다.",
    fields: [
      { k: "period",  label: "기간",       ph: "2025.07 ~ 2025.08" },
      { k: "company", label: "회사·기관명", ph: "네이버, 카카오 등 회사·기관명" },
      { k: "role",    label: "부서·직위",   ph: "운영팀" },
      { k: "type",    label: "형태",        type: "select", options: WORK_TYPES },
    ],
    sub: {
      k: "duties",
      label: "한 일 — 한 줄에 하나씩. 숫자를 넣으면 강해집니다",
      ph: "주문 문의 응대 하루 평균 40건 처리\n반품 사유를 엑셀로 분류해 주간 보고서 작성",
    },
    cols: [
      { k: "period",  label: "기간",       w: 1900 },
      { k: "company", label: "회사·기관명", w: 2900 },
      { k: "role",    label: "부서·직위",   w: 2600 },
      { k: "type",    label: "형태",        w: 2238 },
    ],
    titleOf: (r) => [r.company, r.role].filter(Boolean).join(" · ") || "새 경력",
    emptyText: "신입 (경력 없음)",
  },
  {
    key: "certificates",
    title: "자격증",
    optional: true,
    hint: "최근 취득순",
    fields: [
      { k: "date",   label: "취득일",   ph: "2025.08" },
      { k: "name",   label: "자격증명", ph: "컴퓨터활용능력 1급" },
      { k: "issuer", label: "발행기관", ph: "대한상공회의소" },
      { k: "grade",  label: "등급 (선택)", ph: "1급" },
    ],
    cols: [
      { k: "date",   label: "취득일",   w: 1600 },
      { k: "name",   label: "자격증명", w: 3400 },
      { k: "issuer", label: "발행기관", w: 3238 },
      { k: "grade",  label: "등급", w: 1400 },
    ],
    titleOf: (r) => r.name || "새 자격증",
  },
  {
    key: "languages",
    title: "어학",
    optional: true,
    fields: [
      { k: "test",  label: "시험명",     ph: "TOEIC", list: "dl-langtests" },
      { k: "score", label: "점수·등급",  ph: "780" },
      { k: "date",  label: "취득일",     ph: "2025.11" },
    ],
    cols: [
      { k: "test",  label: "시험명",    w: 4000 },
      { k: "score", label: "점수·등급", w: 3038 },
      { k: "date",  label: "취득일",    w: 2600 },
    ],
    titleOf: (r) => [r.test, r.score].filter(Boolean).join(" ") || "새 어학 점수",
  },
  {
    key: "awards",
    title: "수상 · 장학",
    optional: true,
    fields: [
      { k: "date",  label: "수상일",   ph: "2026.06" },
      { k: "title", label: "수상명",   ph: "캡스톤디자인 경진대회 우수상" },
      { k: "org",   label: "수여기관", ph: "한국대학교" },
    ],
    sub: { k: "desc", label: "내용 (선택)", ph: "무엇으로 받았는지 한 줄로", single: true },
    cols: [
      { k: "date",  label: "수상일",   w: 1600 },
      { k: "title", label: "수상명",   w: 4400 },
      { k: "org",   label: "수여기관", w: 3638 },
    ],
    titleOf: (r) => r.title || "새 수상 내역",
  },
  {
    key: "activities",
    title: "활동 · 교육",
    optional: true,
    hint: "대외활동 · 교육 · 봉사 · 개인 프로젝트",
    fields: [
      { k: "category", label: "항목",       ph: "교육 이수" },
      { k: "period",   label: "기간 (선택)", ph: "2026.09" },
      { k: "title",    label: "제목",        ph: "생성형 AI 활용 실무 교육" },
    ],
    sub: { k: "content", label: "내용 (선택) — 한 줄에 하나씩", ph: "생성형 AI로 취업 준비 도구 제작·배포" },
    cols: [
      { k: "category", label: "항목", w: 1800 },
      { k: "period",   label: "기간", w: 1900 },
      { k: "title",    label: "내용", w: 5938 },
    ],
    titleOf: (r) => r.title || "새 활동",
  },
];

export const LANG_TESTS = ["TOEIC", "TOEIC Speaking", "OPIc", "TEPS", "TOEFL", "IELTS",
                           "HSK", "JLPT", "JPT", "DELE", "DELF", "FLEX"];

export const sectionOf = (key) => SECTIONS.find((s) => s.key === key) || null;

/** 새 빈 줄 하나 */
export function blankRow(section) {
  const row = {};
  for (const f of section.fields) row[f.k] = f.type === "select" ? f.options[0] : "";
  if (section.sub) row[section.sub.k] = "";
  return row;
}

/** 여러 줄 텍스트를 줄 배열로 */
export const linesOf = (v) => String(v || "").split("\n").map((s) => s.trim()).filter(Boolean);

export function personFields(head) {
  return [
    ["이름", head.name], ["희망 직무", head.job], ["연락처", head.phone],
    ["이메일", head.email], ["생년월일", head.birth], ["사는 곳", head.address],
  ].filter(([, value]) => String(value || "").trim());
}

export function detailLines({ sub }, row) {
  if (!sub) return [];
  const text = String(row[sub.k] || "").trim();
  return sub.single ? [text].filter(Boolean) : linesOf(text);
}

export function hasRowContent(section, row) {
  const defaults = blankRow(section);
  return Object.keys(defaults).some(k => String(row[k] ?? "").trim() && row[k] !== defaults[k]);
}

function printRow(section, row) {
  if (section.key !== "certificates" || !row.grade?.trim()) return row;
  const grade = row.grade.trim();
  const name = row.name.trim();
  // 일부 추출기는 등급을 자격증명 끝에도 남긴다. 원본은 편집용으로 유지한다.
  const base = /^\d+\s*급$/.test(grade) ? name.replace(/\s*\d+\s*급$/, "")
    : name.endsWith(" " + grade) ? name.slice(0, -grade.length).trim() : name;
  return { ...row, name: base || name, grade: base ? grade : "" };
}

// 입력 중의 미리보기와 Word 출력에 같은 행 필터와 등급 표기를 적용한다.
export function printableRows(resume, section) {
  return (resume[section.key] || []).filter(r => hasRowContent(section, r)).map(r => printRow(section, r));
}

export function resumeModel(resume, head) {
  return {
    head,
    sections: SECTIONS.map((s) => ({
      def: s,
      rows: printableRows(resume, s),
    })).filter((x) => x.rows.length > 0 || x.def.required),
  };
}
