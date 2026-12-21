/* ============================================================
   views/dev.js — 점검 (숨은 화면, #/dev)
   ------------------------------------------------------------
   npm·테스트 프레임워크를 쓰지 않으므로 규칙 확인은 여기서 합니다.
   화면을 열 때마다 아래 단정문을 전부 돌려 초록/빨강으로 보여 줍니다.
   아래쪽에 파일을 떨어뜨리면 ZIP 목록 · 뽑은 원문 · 후보를 그대로 보여 줍니다.
   ============================================================ */

import { esc, attr, when } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { parsePeriod, deadlineToISO, parseSingleDate } from "../lib/dates.js";
import { redactSensitive, birthFromRrn } from "../lib/privacy.js";
import { normalizeText, readLabeledFields, splitLines } from "../lib/textnorm.js";
import { parseJsonLoose, parseJsonMulti } from "../lib/json.js";
import { hasDeflateRaw, listZipEntries } from "../lib/zip.js";
import { parseJobLink, safeHref, detailUrl } from "../jobs/link.js";
import { mergeRequirements, APP_PROTECTED } from "../jobs/apply-job.js";
import { validateJobImport } from "../jobs/bridge-job.js";
import { runExtractors, checkLangScore, parseGpa, normalizeMobile, isHeaderRow, addressScore } from "../import/extract.js";
import { planApply } from "../import/apply.js";
import { aiToCandidates, chunkText } from "../import/bridge-resume.js";
import { countChars } from "../lib/writing.js";
import { safeAssetPath } from "../lib/asset.js";
import { applyStats } from "../lib/applications.js";
import { itemsToLines } from "../import/pdftext.js";
import { blankMe } from "../me.js";
import { validateCoverQ, validateIvQ } from "../research/questions.js";
import { coreWords } from "../research/common.js";
import { normalizeJobItem, validateJobSearch } from "../research/jobs.js";
import { NEVER_IN_PROMPT, profileSummary } from "../research/profile.js";
import { validateReadiness } from "../research/readiness.js";

const T = "2026-09-18";

/** 추출 결과에서 한 경로의 값만 */
const pick = (text, path) => {
  const c = runExtractors(normalizeText(text), { today: T }).filter((x) => x.path === path);
  return c.map((x) => (typeof x.value === "string" ? x.value : x.display));
};
const conf = (text, path) => {
  const c = runExtractors(normalizeText(text), { today: T }).find((x) => x.path === path);
  return c ? c.confidence : null;
};
/* 붙여넣기 경로 공고 JSON — 본문에 실제로 있는 인용을 넣은 기본형 */
const PASTED = "[주요업무] 커머스 운영 데이터 분석 및 서비스 기획 [자격요건] SQL 활용 가능자 [접수] 2026.09.18 ~ 10.05";
const pasteJob = (extra) => validateJobImport(JSON.stringify({ schema: "jobkit-job-v1", company: "네이버", title: "기획",
  source: { readMethod: "paste", echo: { snippet: "커머스 운영 데이터 분석 및 서비스 기획" } }, ...extra }),
  { mode: "paste", ref: null, pasted: PASTED, today: T });
const key = (s) => { const r = parseJobLink(s); return r.ok ? r.ref.key : `✗${r.code}`; };

function fakeMe(values, locked) {
  const fields = {};
  for (const k of ["name", "birth", "phone", "email", "address", "school", "major", "grade", "gradAt", "job", "pitch", "photo"]) {
    fields[k] = { value: values[k] || "", public: false };
  }
  return { locked, fields };
}
const IDENT = ["name", "birth", "phone", "email", "address"];
const lockFn = (me) => (k) => me.locked && IDENT.includes(k) && Boolean(me.fields[k].value.trim());

const CASES = [
  /* ---- 기간 ---- */
  ["기간", "점 구분 기간", () => parsePeriod("2024.03 ~ 2027.02")?.endYM, "2027-02"],
  ["기간", "하이픈 기간 (일 자리 오인 금지)", () => parsePeriod("2024.03-2027.02")?.startYM, "2024-03"],
  ["기간", "현재까지", () => parsePeriod("2025.07 ~ 현재")?.ongoing, true],
  ["기간", "2자리 연도", () => parsePeriod("'24.03 ~ '25.02")?.startYM, "2024-03"],
  ["기간", "날짜 하나는 기간 아님", () => parsePeriod("2024.03.02"), null],
  ["기간", "한글 연월", () => parsePeriod("2023년 7월 ~ 2023년 12월")?.endYM, "2023-12"],
  ["기간", "열린 끝 물결", () => parsePeriod("2024.03 ~")?.ongoing, true],
  ["기간", "날짜 한 개 읽기", () => parseSingleDate("취득 2023.06.02")?.iso, "2023-06-02"],

  /* ---- 지원 현황 ---- */
  ["지원", "면접 뒤 종료·불합격도 서류 통과로 셈", () => { const st = applyStats([
    { stage: "종료", result: "불합격", reached: "1차 면접" }, { stage: "서류" }, { stage: "관심" }, { stage: "종료", result: "불합격" }]);
    return [st.applied, st.passed]; }, [3, 1]],

  /* ---- 마감일 ---- */
  ["마감일", "D-7 + 기준일", () => deadlineToISO("D-7", T, "2026-09-10").iso, "2026-09-17"],
  ["마감일", "D-7 기준일 없음 → 상대", () => deadlineToISO("D-7", T).relative, true],
  ["마감일", "채용시 마감", () => deadlineToISO("채용시 마감", T).kind, "until_filled"],
  ["마감일", "상시채용", () => deadlineToISO("상시 채용", T).kind, "until_filled"],
  ["마감일", "월/일(요일)", () => deadlineToISO("~ 10/2(목)", T).iso, "2026-10-02"],
  ["마감일", "해 넘어간 마감", () => deadlineToISO("1월 5일", T).iso, "2027-01-05"],
  ["마감일", "오늘 마감", () => deadlineToISO("오늘마감", T).iso, T],
  ["마감일", "연월일", () => deadlineToISO("2026.10.09 23:59", T).iso, "2026-10-09"],
  ["마감일", "접수기간 두 날짜 → 뒤 날짜가 마감", () => deadlineToISO("접수기간: 2026.09.18 ~ 2026.10.05 (18시 마감)", T).iso, "2026-10-05"],
  ["마감일", "월/일 두 개 → 뒤 날짜", () => deadlineToISO("9/18(금) ~ 10/5(월)", T).iso, "2026-10-05"],
  ["마감일", "뒤 날짜에 연도 없음 → 그래도 뒤 날짜", () => deadlineToISO("접수기간 2026.09.18 ~ 10.05", T).iso, "2026-10-05"],
  ["마감일", "한글 연월일 범위 → 뒤 날짜", () => deadlineToISO("2026년 9월 18일 ~ 10월 5일", T).iso, "2026-10-05"],
  ["마감일", "범위가 해를 넘김", () => deadlineToISO("2026.12.20 ~ 01.10", T).iso, "2027-01-10"],
  ["마감일", "없는 날짜(2/31)는 버림", () => deadlineToISO("2026.02.31", T).iso, null],
  ["마감일", "13월은 버림", () => deadlineToISO("2026.13.01", T).iso, null],
  ["링크", "사람인 본문만 보기 주소", () => detailUrl(parseJobLink("https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=54926770").ref),
    "https://www.saramin.co.kr/zf_user/jobs/relay/view-detail?rec_idx=54926770&rec_seq=0"],
  ["링크", "사람인 아니면 본문 주소 없음", () => detailUrl(parseJobLink("https://www.wanted.co.kr/wd/234567").ref), ""],
  ["브릿지", "캡처: 옮겨 적은 글에 없는 인용은 차단", () => validateJobImport(JSON.stringify({ schema: "jobkit-job-v1", company: "a", title: "b",
    source: { readMethod: "capture", transcript: "주요업무 백엔드 API 개발 자격요건 Java 경험", echo: { snippet: "연봉 5천만원 이상을 보장하는 회사입니다" } } }),
    { mode: "capture", ref: null, pasted: "", today: T }).blocks.length, 1],
  ["브릿지", "캡처: 늘 확인 체크를 받음", () => validateJobImport(JSON.stringify({ schema: "jobkit-job-v1", company: "a", title: "b",
    source: { readMethod: "capture", transcript: "주요업무 백엔드 API 개발 자격요건 Java 경험이 있는 분을 찾습니다 우대사항 Spring", echo: { snippet: "자격요건 Java 경험이 있는 분을 찾습니다" } } }),
    { mode: "capture", ref: null, pasted: "", today: T }).needAck, true],

  /* ---- 공고 링크 ---- */
  ["링크", "사람인 rec_idx", () => key("https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=50123456"), "saramin:50123456"],
  ["링크", "사람인 추적 파라미터만 다름 → 같은 키", () => key("https://www.saramin.co.kr/zf_user/jobs/relay/view?utm_source=x&rec_idx=50123456&view_type=list"), "saramin:50123456"],
  ["링크", "사람인 pop-view", () => key("https://www.saramin.co.kr/zf_user/jobs/relay/pop-view?rec_idx=41234567"), "saramin:41234567"],
  ["링크", "잡코리아", () => key("https://www.jobkorea.co.kr/Recruit/GI_Read/45678901?Oem_Code=C1"), "jobkorea:45678901"],
  ["링크", "원티드", () => key("https://www.wanted.co.kr/wd/234567"), "wanted:234567"],
  ["링크", "링크드인 목록 → id + 경고", () => { const r = parseJobLink("https://www.linkedin.com/jobs/search/?currentJobId=3912345678"); return [r.ref.key, Boolean(r.ref.warn)]; }, ["linkedin:3912345678", true]],
  ["링크", "javascript: 거부", () => key("javascript:alert(1)"), "✗BAD_SCHEME"],
  ["링크", "data: 거부", () => key("data:text/html,x"), "✗BAD_SCHEME"],
  ["링크", "접미사 위장 → other", () => parseJobLink("https://saramin.co.kr.evil.com/x?rec_idx=50123456").ref.site, "other"],
  ["링크", "앱 공유 문구", () => key("[사람인] ○○전자 채용 https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=50123456 확인"), "saramin:50123456"],
  ["링크", "검색 결과 페이지", () => parseJobLink("https://www.saramin.co.kr/zf_user/search?searchword=기획").ref.isSearchPage, true],
  ["링크", "고용24", () => key("https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=K1234567"), "worknet:K1234567"],
  ["링크", "그릴 때 한 번 더 (safeHref)", () => [safeHref("javascript:alert(1)"), safeHref("https://a.kr/x")], [null, "https://a.kr/x"]],

  /* ---- 추출기 ---- */
  ["추출", "이메일 하나", () => pick("연락 hong@hankuk.ac.kr", "me.email"), ["hong@hankuk.ac.kr"]],
  ["추출", "placeholder 이메일 거부", () => pick("예시 you@example.com", "me.email"), []],
  ["추출", "이메일 뒤 한글 붙음 거부", () => pick("hong@naver.com이메일", "me.email"), []],
  ["추출", "+82 휴대폰 정규화", () => pick("HP +82 10-2222-3333", "me.phone"), ["010-2222-3333"]],
  ["추출", "주민번호는 휴대폰이 아님", () => pick(redactSensitive("주민 990101-1234567").text, "me.phone"), []],
  ["추출", "표 셀 이름 0.95", () => conf("성명\t홍길동\t생년월일\t2001.03.15", "me.name"), 0.95],
  ["추출", "위 쪽 단독 이름은 0.5 + 자동 반영 금지", () => { const c = runExtractors("김한국\n이력서", { today: T }).find((x) => x.path === "me.name"); return [c.confidence, c.noAuto]; }, [0.5, true]],
  ["추출", "불용어는 이름 아님", () => pick("이력서\n자기소개서", "me.name"), []],
  ["추출", "머리행 아래 학력", () => pick("기간\t학교명\t전공\t구분\n2020.03 - 2024.02\t한국대학교\t컴퓨터소프트웨어학과\t졸업예정", "resume.education"),
    ["2020.03 ~ 2024.02 · 한국대학교 · 컴퓨터소프트웨어학과 · 졸업예정"]],
  ["추출", "머리행은 라벨-값이 아님 (전공≠구분)", () => pick("기간\t학교명\t전공\t구분\n2020.03 - 2024.02\t한국대학교\t소프트웨어학과\t졸업", "me.major"), ["소프트웨어학과"]],
  ["추출", "졸업예정이 졸업보다 먼저", () => runExtractors("한국대학교 경영학과 2023.03 ~ 2027.02 졸업예정", { today: T }).find((x) => x.path === "resume.education")?.value.status, "졸업예정"],
  ["추출", "재학중 → 재학", () => runExtractors("한국대학교 경영학과 2024.03 ~ 현재 재학중", { today: T }).find((x) => x.path === "resume.education")?.value.status, "재학"],
  ["추출", "수상 줄의 학교는 학력 아님", () => pick("2022.11 교내 공모전 최우수상 / 한국대학교", "resume.education"), []],
  ["추출", "학점 정상", () => parseGpa("3.82 / 4.5")?.display, "3.82 / 4.5"],
  ["추출", "학점 뒤바뀜 거부 + 후보", () => [parseGpa("4.5/3.8").error, parseGpa("4.5/3.8").alt], ["swapped", "3.8 / 4.5"]],
  ["추출", "학점 100점 만점", () => parseGpa("87/100")?.scale, 100],
  ["추출", "토익 850", () => checkLangScore("TOEIC", "850").ok, true],
  ["추출", "토익 1000 범위 밖", () => checkLangScore("TOEIC", "1000").ok, false],
  ["추출", "토익 853 (5점 단위 아님)", () => checkLangScore("TOEIC", "853").ok, false],
  ["추출", "토익과 토익 스피킹 구분", () => pick("토익 스피킹 IH", "resume.languages"), ["TOEIC Speaking · IH"]],
  ["추출", "OPIc IM2", () => checkLangScore("OPIc", "IM2").ok, true],
  ["추출", "IELTS 6.5 / 6.3", () => [checkLangScore("IELTS", "6.5").ok, checkLangScore("IELTS", "6.3").ok], [true, false]],
  ["추출", "TOEFL 121 범위 밖", () => checkLangScore("TOEFL", "121").ok, false],
  ["추출", "JLPT N2", () => checkLangScore("JLPT", "N2").ok, true],
  ["추출", "자격증 + 발행기관", () => pick("2022.05 컴퓨터활용능력 1급 (대한상공회의소)", "resume.certificates"), ["2022.05 · 컴퓨터활용능력 1급 · 대한상공회의소"]],
  ["추출", "자격증 이름의 닫는 괄호는 남김", () => pick("2025.03\tSQLD (SQL 개발자)\t한국데이터산업진흥원", "resume.certificates"), ["2025.03 · SQLD (SQL 개발자) · 한국데이터산업진흥원"]],
  ["추출", "경력 (날짜 숫자를 회사로 안 잡음)", () => pick("2023.07 ~ 2023.12 (주)한빛전자 마케팅팀 체험형 인턴", "resume.career"), ["2023.07 ~ 2023.12 · (주)한빛전자 · 마케팅팀 · 체험형 인턴"]],
  ["추출", "경력 불릿 → 담당업무", () => runExtractors("2023.07 ~ 2023.12 (주)한빛전자 마케팅팀 인턴\n- 콘텐츠 기획\n- 전환율 개선", { today: T }).find((x) => x.path === "resume.career")?.value.duties, "콘텐츠 기획\n전환율 개선"],
  ["추출", "장학금은 장학으로", () => runExtractors("2021.06 성적우수장학금", { today: T }).find((x) => x.path === "resume.awards")?.group, "장학"],
  ["추출", "주소 점수", () => addressScore("주소: (01234) 서울특별시 강남구 테헤란로 123, 101동") >= 4, true],
  ["추출", "머리행 판정", () => [isHeaderRow(["기간", "학교명", "전공"]), isHeaderRow(["성명", "홍길동", "생년월일", "2001.03.15"])], [true, false]],
  ["추출", "NFD 한글도 잡힘", () => pick("성명\t홍길동".normalize("NFD"), "me.name"), ["홍길동"]],

  /* ---- 개인정보 ---- */
  ["개인정보", "주민번호 가림", () => redactSensitive("990101-1234567").text, "●●●●●●-●●●●●●●"],
  ["개인정보", "주민번호 → 생년월일", () => birthFromRrn(redactSensitive("주민 000503-3123456").rrnFront), "2000-05-03"],
  ["개인정보", "외국인등록번호 가림 · 이름 구분", () => { const r = redactSensitive("990101-5234567"); return [r.text, r.redacted]; },
    ["●●●●●●-●●●●●●●", ["외국인등록번호"]]],
  ["개인정보", "외국인등록번호 → 생년월일", () => birthFromRrn(redactSensitive("외국인 010203-7123456").rrnFront), "2001-02-03"],
  ["개인정보", "붙여 쓴 13자리 주민번호 가림", () => redactSensitive("주민 9901011234567").text, "주민 ●●●●●●●●●●●●●"],
  ["개인정보", "생년월일 꼴이 아닌 13자리는 그대로", () => redactSensitive("8809999123456").text, "8809999123456"],
  ["개인정보", "차세대 여권번호(M123A4567) 가림", () => redactSensitive("여권번호 M123A4567").text, "여권번호 M●●●●●●●●"],
  ["개인정보", "여권 글자가 없으면 그대로", () => redactSensitive("모델명 M123A4567").text, "모델명 M123A4567"],
  ["개인정보", "계좌는 '은행' 줄에서만", () => [redactSensitive("국민은행 123-45-678901").text.includes("●"), redactSensitive("사업자 123-45-67890").text.includes("●")], [true, false]],

  /* ---- 가져오기 계약 ---- */
  ["반영", "잠긴 이름은 덮어쓰기 모드에서도 안 바뀜", () => {
    const me = fakeMe({ name: "김한국" }, true);
    const p = planApply({ data: { resume: {} }, me, isLockedFor: lockFn(me) },
      [{ id: "a", path: "me.name", value: "홍길동", confidence: 0.95, alternatives: [] }], { mode: "overwrite", checks: { a: true } });
    return [p.rows[0].state, p.rows[0].willApply];
  }, ["locked", false]],
  ["반영", "잠겨 있어도 빈 칸은 채움", () => {
    const me = fakeMe({}, true);
    const p = planApply({ data: { resume: {} }, me, isLockedFor: lockFn(me) },
      [{ id: "a", path: "me.phone", value: "010-1111-2222", confidence: 0.85, alternatives: [] }]);
    return [p.rows[0].state, p.rows[0].willApply];
  }, ["new", true]],
  ["반영", "다른 값은 기본 꺼짐", () => {
    const me = fakeMe({ major: "경영학과" }, false);
    const p = planApply({ data: { resume: {} }, me, isLockedFor: lockFn(me) },
      [{ id: "a", path: "me.major", value: "소프트웨어학과", confidence: 0.95, alternatives: [] }], { mode: "overwrite" });
    return [p.rows[0].state, p.rows[0].checked];
  }, ["conflict", false]],
  ["반영", "0.5 미만은 체크 꺼짐", () => {
    const me = fakeMe({}, false);
    const p = planApply({ data: { resume: {} }, me, isLockedFor: lockFn(me) },
      [{ id: "a", path: "me.email", value: "a@b.kr", confidence: 0.45, alternatives: [] }]);
    return p.rows[0].checked;
  }, false],
  ["반영", "같은 학교는 추가가 아니라 갱신", () => {
    const me = fakeMe({}, false);
    const p = planApply({ data: { resume: { education: [{ id: "e", school: "한국대학교", major: "", period: "" }] } }, me, isLockedFor: lockFn(me) },
      [{ id: "a", path: "resume.education", value: { school: "한국대학교", major: "경영학과", period: "", status: "", gpa: "" }, confidence: 0.9, alternatives: [] }]);
    return [p.rows[0].matchIndex, p.rows[0].fills];
  }, [0, ["major"]]],

  /* ---- AI 브릿지 ---- */
  ["브릿지", "코드펜스·끝쉼표·설명 붙은 JSON", () => parseJsonLoose("네!\n```json\n{\"a\":1,}\n```\n끝").value?.a, 1],
  ["브릿지", "둥근 따옴표", () => parseJsonLoose("{“a”: “b”}").value?.a, "b"],
  ["브릿지", "깨진 JSON → 위치 표시", () => Boolean(parseJsonLoose("{\"a\" \"b\"}").near), true],
  ["브릿지", "JSON 여러 개 이어 붙임", () => parseJsonMulti("{\"a\":1}\n\n{\"a\":2}").values.length, 2],
  ["브릿지", "원문에 없는 evidence 는 버림", () => {
    const r = aiToCandidates([{ schema: "jobkit-resume-import-v1", awards: [
      { title: "해커톤 대상", evidence: "2020 해커톤 대상" }, { title: "우수상", evidence: "2022.11 우수상" }] }], "수상\n2022.11 우수상");
    return [r.candidates.length, r.dropped["수상"]];
  }, [1, 1]],
  ["브릿지", "근거 없으면 0.45", () => aiToCandidates([{ schema: "jobkit-resume-import-v1", me: { job: { value: "기획", evidence: "" } } }], "x")
    .candidates[0].confidence, 0.45],
  ["브릿지", "12,000자 넘으면 나눔", () => chunkText("가".repeat(9000) + "\n\n" + "나".repeat(9000)).length, 2],
  ["브릿지", "공고: 다른 rec_idx 차단", () => validateJobImport(JSON.stringify({ schema: "jobkit-job-v1", company: "a", title: "b",
    source: { readMethod: "mcp", echo: { recIdx: "1" } } }), { mode: "mcp", ref: { id: "50123456", key: "saramin:50123456", canonicalUrl: "https://x" }, pasted: "", today: T }).blocks.length, 1],
  ["브릿지", "공고: 붙여넣기 인용 없음 차단", () => validateJobImport(JSON.stringify({ schema: "jobkit-job-v1", company: "a", title: "b",
    source: { readMethod: "paste", echo: { snippet: "없는 문장입니다 없는 문장입니다 없는 문장" } } }), { mode: "paste", ref: null, pasted: "본문", today: T }).blocks.length, 1],
  ["브릿지", "공고: 기간 표기여도 지난 공고로 안 봄", () => { const d = pasteJob({ deadline: { text: "접수기간 2026.09.18 ~ 10.05" } }).data;
    return [d.deadline.iso, d.expired]; }, ["2026-10-05", false]],
  ["브릿지", "공고: 표기를 못 읽으면 AI 의 iso 를 씀", () => pasteJob({ deadline: { text: "홈페이지 참고", iso: "2026-10-05" } }).data.deadline.iso, "2026-10-05"],
  ["브릿지", "공고: 본문에 있는 요구역량은 통과", () => pasteJob({ requirements: { must: ["SQL 활용 가능자"] } }).needAck, false],
  ["브릿지", "공고: 본문에 없는 요구역량 → 확인 체크", () => { const r = pasteJob({ requirements: { must: ["SQL 활용 가능자", "AWS 자격증 보유자"] } });
    return [r.needAck, r.warns.some((w) => w.includes("AWS"))]; }, [true, true]],
  ["브릿지", "공고: 이력서 JSON → 안내", () => validateJobImport("{\"schema\":\"jobkit-resume-import-v1\"}", { mode: "paste", pasted: "", today: T }).blocks[0].msg.includes("이력서"), true],

  /* ---- 공고 재가져오기 ---- */
  ["재가져오기", "요구역량 id 유지 + 연결된 건 보관", () => {
    const m = mergeRequirements([{ id: "r1", text: "SQL 활용" }, { id: "r2", text: "문서 작성" }],
      [{ text: "SQL 활용 능력", must: true }], new Set(["r2"]));
    return [m.reqs.map((r) => `${r.id}${r.retired ? "*" : ""}`), m.retired];
  }, [["r1", "r2*"], 1]],
  ["재가져오기", "지원 현황 보호 칸", () => [...APP_PROTECTED].sort(), ["appliedAt", "createdAt", "memo", "result", "stage"]],

  /* ---- 조사 브릿지 (AI 가 찾고 평가해서 골라 담기) ---- */
  ["조사", "출처 없는 항목은 버림", () => validateCoverQ(JSON.stringify({ schema: "jobkit-cover-questions-v1", ai: "claude", asOf: T,
    items: [{ q: "지원 동기를 적어 주세요", sources: [] }, { q: "입사 후 포부를 적어 주세요", sources: [{ url: "https://a.kr/1", quote: "입사 후 포부를 적어 주세요 (700자)" }] }] })).data.items.length, 1],
  ["조사", "javascript: 출처는 버림", () => validateCoverQ(JSON.stringify({ schema: "jobkit-cover-questions-v1", ai: "claude", asOf: T,
    items: [{ q: "지원 동기를 적어 주세요", sources: [{ url: "javascript:alert(1)", quote: "지원 동기를 적어 주세요" }] }] })).data, null],
  ["조사", "인용 없음 → 체크 꺼짐 표시", () => validateIvQ(JSON.stringify({ schema: "jobkit-interview-questions-v1", ai: "gemini", asOf: T,
    items: [{ q: "우리 회사 서비스를 써 봤나요?", sources: [{ url: "https://a.kr/2", quote: "" }] }] })).data.items[0].lowConf, true],
  ["조사", "두 AI 가 찾으면 교차 확인 + 점수 평균", () => {
    const one = (ai, sc) => JSON.stringify({ schema: "jobkit-interview-questions-v1", ai, asOf: T,
      items: [{ q: "왜 우리 회사인가요?", score: sc, sources: [{ url: `https://a.kr/${ai}`, quote: "면접에서 왜 우리 회사인가요 질문" }] }] });
    const r = validateIvQ(one("claude", 90) + "\n" + one("gemini", 70)).data.items;
    return [r.length, r[0].cross, r[0].score];
  }, [1, true, 80]],
  ["조사", "말투가 달라도 같은 질문이면 합침", () => {
    const one = (ai, q, sc) => JSON.stringify({ schema: "jobkit-interview-questions-v1", ai, asOf: T,
      items: [{ q, score: sc, sources: [{ url: `https://a.kr/${ai}`, quote: "면접 후기에 적힌 실제 질문입니다" }] }] });
    const r = validateIvQ(one("claude", "1분 동안 자기소개를 해 주세요.", 90) + "\n" + one("gemini", "1분 자기소개 부탁드립니다.", 80)).data.items;
    return [r.length, r[0].cross, r[0].score];
  }, [1, true, 85]],
  ["조사", "다른 질문은 안 합침", () => {
    const one = (ai, q) => JSON.stringify({ schema: "jobkit-interview-questions-v1", ai, asOf: T,
      items: [{ q, sources: [{ url: `https://a.kr/${ai}`, quote: "면접 후기에 적힌 실제 질문입니다" }] }] });
    return validateIvQ(one("claude", "팀 프로젝트에서 맡은 역할을 말해 주세요.") + "\n" + one("gemini", "프로젝트에서 겪은 갈등 경험을 말해 주세요.")).data.items.length;
  }, 2],
  ["조사", "핵심 낱말 뽑기", () => [...coreWords("1분 동안 자기소개를 해 주세요.")].sort(), ["1분", "자기소개"]],
  ["조사", "문항 요령이 너무 길면 자름", () => validateCoverQ(JSON.stringify({ schema: "jobkit-cover-questions-v1", ai: "claude", asOf: T,
    items: [{ q: "성장 과정을 적어 주세요", frequency: "high", tips: ["가".repeat(400)], sources: [{ url: "https://a.kr/3", quote: "성장 과정을 적어 주세요" }] }] }))
    .data.items.map((x) => [x.tips[0].length, x.score])[0], [121, 85]],
  ["조사", "공고: 번호 → 사람인 주소 · 검색 목록 주소는 버림", () => [normalizeJobItem({ recIdx: "54926770" })?.refKey,
    normalizeJobItem({ url: "https://www.saramin.co.kr/zf_user/search?searchword=x" })], ["saramin:54926770", null]],
  ["조사", "공고: [제외] 단어 한 번 더 거름", () => validateJobSearch(JSON.stringify({ schema: "jobkit-job-search-v2", ai: "claude", asOf: T,
    items: [{ recIdx: "54926771", title: "물류 운영", company: "쿠팡", sources: [{ url: "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=54926771", quote: "물류 운영 채용 공고" }] },
            { recIdx: "54926772", title: "백엔드 신입", company: "네이버", sources: [{ url: "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=54926772", quote: "백엔드 신입 채용 공고" }] }] }), { exclude: ["물류"] })
    .data.items.map((x) => x.recIdx), ["54926772"]],
  ["조사", "프롬프트용 프로필에 이름·연락처·주소·생일 없음", () => {
    const me = blankMe();
    const samples = {
      name: "시험이름", phone: "010-9999-8888", email: "t@t.kr", address: "서울 시험구", birth: "2000-01-01",
    };
    for (const k of NEVER_IN_PROMPT) Object.assign(me.fields[k], { value: samples[k] || "민감정보" });
    const p = profileSummary({ me });
    return NEVER_IN_PROMPT.map((k) => samples[k]).filter((x) => x && p.includes(x));
  }, []],
  ["조사", "평가: 없는 경험을 근거로 든 강점은 버림", () => {
    const jd = { requirements: [{ id: "x", text: "SQL 활용", must: true }] };
    const r = validateReadiness(JSON.stringify({ schema: "jobkit-readiness-v1", ai: "claude", asOf: T, overall: 60,
      strengths: [{ text: "대회 우승", exp: "존재하지 않는 경험 제목입니다" }], gaps: [{ text: "SQL 실무 경험 부족", req: "SQL 활용", action: "SQLD 문제 풀기" }] }), jd);
    return [r.data.strengths.length, r.data.gaps[0].req];
  }, [0, "SQL 활용"]],

  /* ---- 기타 ---- */
  ["기타", "글자수 공백 포함/제외", () => { const c = countChars("가 나\n다"); return [c.withSpace, c.noSpace]; }, [5, 3]],
  // 분량 추천을 없앴으므로 같은 자리에서 띄어쓰기 제외 글자 수를 확인한다.
  ["기타", "공백 제외 글자 수", () => countChars("가 나\n다").noSpace, 3],
  ["기타", "공개 이미지 경로", () => [safeAssetPath("assets/photo.jpg"), safeAssetPath("../x.png"), safeAssetPath("https://a/b.png")], ["assets/photo.jpg", "", ""]],
  ["기타", "PDF 한 글자씩 조각 → 붙이기", () => itemsToLines([..."이력서"].map((c, i) => ({ str: c, transform: [10, 0, 0, 10, 100 + i * 10, 700], width: 10, height: 10 }))), ["이력서"]],
  ["기타", "PDF 가짜 공백 조각이 칸 경계를 지우지 않음", () => itemsToLines([
    { str: "성명", transform: [9, 0, 0, 9, 90, 600], width: 18, height: 9 },
    { str: " ", transform: [0, 0, 0, 0, 108, 600], width: 56, height: 0 },
    { str: "홍길동", transform: [9, 0, 0, 9, 150, 600], width: 27, height: 9 }]), ["성명\t홍길동"]],
  ["기타", "휴대폰 정규화", () => normalizeMobile("010.1234.5678"), "010-1234-5678"],
  ["기타", "라벨 '사는 곳'", () => readLabeledFields(splitLines("사는 곳\t서울 강남구")).get("address")?.value, "서울 강남구"],
];

export function runAll() {
  return CASES.map(([group, name, fn, expect]) => {
    let got;
    let err = "";
    try { got = fn(); } catch (e) { err = e.message; got = undefined; }
    const ok = !err && JSON.stringify(got) === JSON.stringify(expect);
    return { group, name, got, expect, ok, err };
  });
}

/* ---------- 파일 점검 ---------- */

let inspect = null;

async function inspectFile(file) {
  const out = { name: file.name, size: file.size, entries: [], text: "", cands: [], warnings: [], error: "" };
  try {
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(512, buf.byteLength));
    if (head[0] === 0x50 && head[1] === 0x4b) {
      try { out.entries = listZipEntries(buf).map((e) => `${e.name} (${e.method === 8 ? "deflate" : "stored"}, ${e.size ?? e.uncompressedSize ?? "?"}B)`); }
      catch (e) { out.entries = [`ZIP 목록 실패: ${e.message}`]; }
    }
    const { extractTextFromFile } = await import("../import/index.js");
    const src = await extractTextFromFile(file);
    out.format = `${src.format} · ${src.label}`;
    out.text = src.text;
    out.warnings = src.warnings;
    out.cands = runExtractors(src.text, { rrnFront: src.meta.rrnFront, fallback: Boolean(src.meta.usedFallback) });
  } catch (e) {
    out.error = `${e.code || ""} ${e.message}`;
  }
  inspect = out;
  rerender();
}

export function render() {
  const res = runAll();
  const bad = res.filter((r) => !r.ok);
  const groups = [...new Set(res.map((r) => r.group))];

  return `
    <div class="view-head">
      <h1>점검</h1>
      <p class="lede">검사 ${res.length}개
        ${bad.length ? `<b style="color:var(--signal-ink)">실패 ${bad.length}개</b>` : `<b style="color:var(--moss)">모두 통과</b>`}
        · deflate-raw 지원: ${hasDeflateRaw() ? "예" : "아니오"}</p>
    </div>
    <div class="stack">
      <section class="panel panel-flush"><div class="panel-body"><div class="table-wrap">
        <table class="data" id="dev-table"><thead><tr><th></th><th>분류</th><th>검사 항목</th><th>결과</th></tr></thead><tbody>
          ${groups.map((g) => res.filter((r) => r.group === g).map((r) => `
            <tr data-ok="${r.ok ? 1 : 0}">
              <td class="tight">${r.ok ? `<span class="chip chip-moss">통과</span>` : `<span class="chip chip-signal">실패</span>`}</td>
              <td class="tight">${esc(r.group)}</td>
              <td>${esc(r.name)}</td>
              <td class="mono" style="font-size:12px;overflow-wrap:anywhere">${r.ok ? esc(JSON.stringify(r.got))
                : `받음 ${esc(r.err || JSON.stringify(r.got))}<br>기대 ${esc(JSON.stringify(r.expect))}`}</td>
            </tr>`).join("")).join("")}
        </tbody></table>
      </div></div></section>

      <section class="panel">
        <div class="panel-head"><h2>파일 넣어 보기</h2><span class="panel-hint">저장하지 않습니다</span></div>
        <div class="panel-body stack-s">
          <div class="drop" id="dev-drop"><div class="drop-title">파일을 끌어다 놓거나</div>
            <button class="btn btn-sm" type="button" data-act="dev-pick">파일 고르기</button>
            <input type="file" id="dev-file"></div>
          ${when(inspect, () => `
            <div class="hint">${esc(inspect.name)} · ${inspect.size.toLocaleString()}B · ${esc(inspect.format || "")}</div>
            ${when(inspect.error, `<div class="note note-signal"><p style="margin:0">${esc(inspect.error)}</p></div>`)}
            ${when(inspect.warnings.length, `<div class="note note-amber">${inspect.warnings.map((w) => `<p style="margin:0">${esc(w)}</p>`).join("")}</div>`)}
            ${when(inspect.entries.length, `<details><summary>ZIP 안 ${inspect.entries.length}개</summary><pre class="mono" style="font-size:12px">${esc(inspect.entries.join("\n"))}</pre></details>`)}
            ${when(inspect.text, `<details open><summary>뽑은 원문 ${inspect.text.length.toLocaleString()}자 (탭은 ⇥)</summary>
              <pre class="mono" style="font-size:12px;white-space:pre-wrap;max-height:320px;overflow:auto">${esc(inspect.text.slice(0, 20000).replace(/\t/g, " ⇥ "))}</pre></details>`)}
            ${when(inspect.cands.length, `<table class="data" style="font-size:13px"><thead><tr><th>신뢰도</th><th>경로</th><th>값</th><th>근거 줄</th></tr></thead><tbody>
              ${inspect.cands.map((c) => `<tr><td class="num tight">${c.confidence.toFixed(2)}${c.noAuto ? " 수동" : ""}</td><td class="tight mono">${esc(c.path)}</td>
                <td>${esc(typeof c.value === "string" ? c.value : c.display)}${c.note ? `<div class="hint">${esc(c.note)}</div>` : ""}</td>
                <td class="hint">${c.lineNo >= 0 ? c.lineNo + 1 : ""}</td></tr>`).join("")}</tbody></table>`)}
          `)}
        </div>
      </section>
    </div>`;
}

export function mount(root) {
  const zone = root.querySelector("#dev-drop");
  const input = root.querySelector("#dev-file");
  if (!zone || !input) return;
  input.addEventListener("change", () => { if (input.files[0]) inspectFile(input.files[0]); });
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.dataset.over = "1"; });
  zone.addEventListener("dragleave", () => { zone.dataset.over = "0"; });
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.dataset.over = "0";
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f) inspectFile(f);
  });
}

export const actions = {
  "dev-pick": () => document.querySelector("#dev-file")?.click(),
};

export { attr };
