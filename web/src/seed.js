/** 오늘로부터 n일 뒤 (예제 마감일이 항상 살아있게) */
function inDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function COVER_TEMPLATE() {
  return oldCover().map(c => ({ ...c, q: c.q.replace(" (가장 중요)", ""), memo: "" }));
}

// 이전 버전의 예제를 찾을 때 문항 번호뿐 아니라 당시 메모와 원문도 비교한다.
function oldCover() {
  return [
    { id: "cv1", q: "지원 동기", limit: 700, text: "", memo: "회사 칭찬이 아니라 '내가 왜 이 회사를 골랐는지'를 설득합니다. 서비스를 직접 써 본 경험 + 공고의 주요업무 한 줄을 붙이면 구체해집니다." },
    { id: "cv2", q: "직무 역량 (가장 중요)", limit: 1000, text: "", memo: "하고 싶다는 의지가 아니라 이미 해 본 경험과 숫자로 증명합니다. 1000자면 머릿말 150~200자 + 역량 3개 각 250~300자." },
    { id: "cv3", q: "성장 과정", limit: 600, text: "", memo: "어릴 때 이야기가 아니라 '지금의 일하는 방식이 어디서 왔는지'를 씁니다." },
    { id: "cv4", q: "협업 · 갈등 해결", limit: 700, text: "", memo: "누가 잘못했는지가 아니라 내가 무엇을 조율했고 결과가 어떻게 바뀌었는지." },
    { id: "cv5", q: "도전 · 실패 경험", limit: 700, text: "", memo: "실패를 숨기지 않고, 무엇을 바꿨고 다음에 어떻게 달랐는지로 마무리합니다." },
    { id: "cv6", q: "입사 후 포부", limit: 600, text: "", memo: "'열심히'가 아니라 1년·3년에 무슨 역할을 맡고 싶은지 구체적으로." },
  ];
}

/** 제출 서류 기본 목록 */
export function DOCS_TEMPLATE() {
  return [
    { id: "dc1",  name: "증명사진 (3×4, 6개월 내 촬영)", where: "사진관 · 원본 파일도 같이 보관", done: false, memo: "" },
    { id: "dc2",  name: "졸업(예정)증명서",              where: "학교 증명서 발급 시스템", done: false, memo: "졸업예정증명서와 졸업증명서는 다릅니다" },
    { id: "dc3",  name: "성적증명서",                    where: "학교 증명서 발급 시스템", done: false, memo: "" },
    { id: "dc4",  name: "자격증 사본",                    where: "큐넷 · 대한상공회의소", done: false, memo: "" },
    { id: "dc5",  name: "어학 성적표",                    where: "시험 주관처 · 유효기간 2년 확인", done: false, memo: "" },
    { id: "dc6",  name: "경력·근로 증명서",               where: "이전 근무처 인사팀", done: false, memo: "아르바이트·인턴도 발급 가능하면 받아 두기" },
    { id: "dc7",  name: "신분증 사본",                    where: "직접 스캔", done: false, memo: "주민등록번호 뒷자리는 가려서 보관" },
    { id: "dc8",  name: "포트폴리오 PDF",                 where: "직접 제작 · 20MB 이하로", done: false, memo: "" },
    { id: "dc9",  name: "이메일 주소 점검",               where: "이름 기반 주소로 새로 만들기", done: false, memo: "별명·숫자 나열 주소는 바꾸는 게 좋습니다" },
    { id: "dc10", name: "주민등록초본",                   where: "정부24", done: false, memo: "합격 후 제출용" },
  ];
}

/** 면접 예상질문 씨앗 — 예제를 지워도 남깁니다. */
export function QUESTION_SEEDS() {
  return [
    { id: "q1",  kind: "직무", q: "지원한 직무가 하루하루 무슨 일을 하는 자리라고 생각하시나요?", keys: ["업무", "우선순위", "협업"], answer: "" },
    { id: "q2",  kind: "직무", q: "맡은 일의 성과를 무엇으로 측정하시겠습니까?",                 keys: ["지표", "기간", "비교"], answer: "" },
    { id: "q3",  kind: "직무", q: "요구사항이 계속 바뀌는 상황에서 어떻게 대응하셨나요?",         keys: ["우선순위", "합의", "기록"], answer: "" },
    { id: "q4",  kind: "경험", q: "본인이 주도해서 무언가를 개선한 사례를 말씀해 주세요.",         keys: ["원인", "행동", "수치"], answer: "" },
    { id: "q5",  kind: "경험", q: "팀 프로젝트에서 갈등이 있었던 경험과 해결 방법은?",             keys: ["역할", "조율", "결과"], answer: "" },
    { id: "q6",  kind: "경험", q: "가장 크게 실패한 경험과 그 뒤에 달라진 점은?",                 keys: ["원인", "변경", "재시도"], answer: "" },
    { id: "q7",  kind: "경험", q: "혼자 해결하기 어려운 문제를 어떻게 풀어 보셨나요?",             keys: ["도움", "학습", "결과"], answer: "" },
    { id: "q8",  kind: "기술", q: "학교에서 배운 것 중 실무에 바로 쓸 수 있는 건 무엇인가요?",     keys: ["도구", "근거", "한계"], answer: "" },
    { id: "q9",  kind: "기술", q: "생성형 AI를 실제 작업에 어떻게 써 보셨나요?",                  keys: ["도구", "검증", "생산성"], answer: "" },
    { id: "q10", kind: "기술", q: "데이터를 직접 다뤄 결론을 낸 경험이 있나요?",                   keys: ["수집", "집계", "해석"], answer: "" },
    { id: "q11", kind: "인성", q: "본인의 강점과 약점을 직무와 연결해 설명해 주세요.",             keys: ["근거", "보완", "직무"], answer: "" },
    { id: "q12", kind: "인성", q: "우리 회사에 지원한 이유는 무엇인가요?",                        keys: ["서비스", "도메인", "기여"], answer: "" },
    { id: "q13", kind: "인성", q: "입사 후 3년의 목표는 무엇인가요?",                             keys: ["역할", "성장", "구체성"], answer: "" },
    { id: "q14", kind: "인성", q: "함께 일하기 싫은 사람은 어떤 사람인가요?",                     keys: ["기준", "태도", "대응"], answer: "" },
    { id: "q15", kind: "인성", q: "마지막으로 하고 싶은 말이 있나요?",                            keys: ["요약", "의지", "한 문장"], answer: "" },
  ];
}

/** 회사에 되물을 질문 */
export function REVERSE_QS() {
  return [
    "입사 후 첫 3개월 동안 제가 맡게 될 일은 무엇인가요?",
    "이 팀에서 성과를 잘 내는 사람은 어떤 점이 다른가요?",
    "제가 지원한 자리에서 지금 가장 아쉬운 부분은 무엇인가요?",
    "신입이 배울 수 있는 구조(사수·리뷰·교육)가 어떻게 되어 있나요?",
  ];
}

/* ============================================================
   예제 전체 (기본값은 실재 한국 기업 기반, legacy: true는 v1 정리용)
   ============================================================ */

function legacySample() {
  return {
    v: 1,
    settings: { siteName: "", theme: "auto", aiConsent: false, sampleLoaded: true, publicPreview: false },
    resume: {
      education: [
        { id: "ed1", period: "2022.03 ~ 2026.02", school: "한국대학교 (샘플)", major: "컴퓨터공학과", status: "재학", gpa: "3.82 / 4.5" },
        { id: "ed2", period: "2019.03 ~ 2022.02", school: "샘플고등학교",       major: "인문계열",     status: "졸업", gpa: "" },
      ],
      career: [
        { id: "cr1", period: "2025.07 ~ 2025.08", company: "(주)샘플커머스", role: "운영팀", type: "현장실습",
          duties: "주문·반품 문의 응대 하루 평균 40건 처리\n반품 사유를 엑셀로 분류해 주간 보고서 4회 작성\n자주 나오는 문의 12개를 안내문으로 정리해 응대 시간 단축" },
        { id: "cr2", period: "2024.09 ~ 2025.02", company: "샘플카페",       role: "매장",   type: "아르바이트",
          duties: "발주표를 재고 기준으로 바꿔 품절 발생 월 6회 → 2회\n신입 3명 응대 매뉴얼 작성" },
      ],
      certificates: [
        { id: "ct1", date: "2025.08", name: "컴퓨터활용능력 1급", issuer: "대한상공회의소", grade: "" },
        { id: "ct2", date: "2026.03", name: "SQLD (SQL 개발자)",  issuer: "한국데이터산업진흥원", grade: "" },
      ],
      languages: [
        { id: "lg1", test: "TOEIC", score: "780", date: "2025.11" },
        { id: "lg2", test: "OPIc",  score: "IM2", date: "2026.02" },
      ],
      awards: [
        { id: "aw1", date: "2026.06", title: "학과 캡스톤디자인 경진대회 우수상", org: "한국대학교",
          desc: "교내 중고거래 앱 '한바퀴' 기획·운영" },
      ],
      activities: [
        { id: "ac1", category: "교육 이수", period: "2026.09", title: "생성형 AI 활용 실무 교육 (12시간)",
          content: "생성형 AI로 취업 준비 도구 직접 제작·배포" },
        { id: "ac2", category: "대외활동", period: "2025.03 ~ 2025.12", title: "학과 학생회 홍보부",
          content: "학과 행사 안내 게시물 18건 제작\n신입생 오리엔테이션 운영 보조" },
      ],
    },
    experiences: [
      {
        id: "ex1", kind: "프로젝트", org: "학과 캡스톤", period: "2026.03 ~ 2026.06",
        title: "교내 중고거래 앱 '한바퀴' 기획·운영 (팀 4인)",
        summary: "학내 중고거래 수요를 조사해 MVP를 기획하고 8주간 직접 운영했습니다.",
        did: "재학생 42명 설문 + 심층 인터뷰 6건으로 핵심 불편(거래 장소 조율)을 정의\n화면 정의서 14장 작성, 개발 2인·디자인 1인과 주 2회 스프린트 진행\n운영 중 문의를 분류해 다음 스프린트 우선순위를 정함",
        result: "운영 8주간 누적 게시글 310건, 거래 성사율 46%\n거래 장소 추천 기능 추가 후 성사율 34% → 46%",
        reqIds: ["r1", "r2", "r3"],
      },
      {
        id: "ex2", kind: "경력", org: "(주)샘플커머스", period: "2025.07 ~ 2025.08",
        title: "커머스 운영팀 현장실습",
        summary: "주문·반품 문의를 처리하면서 반복 원인을 찾아 안내문으로 정리했습니다.",
        did: "문의 유형을 12개로 분류해 응대 기준 문서 작성\n반품 사유를 엑셀 피벗으로 집계해 주간 보고",
        result: "반복 문의 응대 시간 평균 6분 → 3분\n보고서가 다음 분기 상품 설명 수정에 반영됨",
        reqIds: ["r1", "r5"],
      },
      {
        id: "ex3", kind: "수업", org: "한국대학교", period: "2025.09 ~ 2025.12",
        title: "데이터베이스 실무 (A0)",
        summary: "실제 주문 데이터로 조인·집계 쿼리를 작성하는 수업입니다.",
        did: "5개 테이블 조인으로 월별 재구매율 산출 과제 제출\n느린 쿼리를 인덱스로 개선하는 실습",
        result: "기말 프로젝트 조 1위 · 학점 A0",
        reqIds: ["r4"],
      },
      {
        id: "ex4", kind: "자격", org: "대한상공회의소", period: "2025.08",
        title: "컴퓨터활용능력 1급",
        summary: "엑셀 함수·피벗·매크로 실기 포함.",
        did: "", result: "", reqIds: ["r2"],
      },
    ],
    jds: [
      {
        id: "jd1",
        key: "sample:0",
        company: "(주)샘플커머스",
        title: "서비스기획 신입 (커머스 운영 도메인)",
        employmentType: "정규직",
        career: { text: "신입", kind: "new" },
        education: { text: "학력무관", minLevel: "any" },
        locations: ["서울 강남구"],
        salaryText: "",
        deadline: { text: `~ ${inDays(12).replace(/-/g, ".")}`, iso: inDays(12), kind: "date", asOf: "", uncertain: false },
        url: "",
        source: { site: "sample", readMethod: "paste", readAt: "" },
        duties: [
          "주문·반품 프로세스 개선 과제 정의 및 화면 정의서 작성",
          "운영 지표(전환율·이탈·CS 인입) 모니터링과 원인 분석",
          "개발·디자인·CS 유관부서 요구사항 조율",
        ],
        requirements: [
          { id: "r1", text: "데이터로 문제를 정의한 경험", must: true,  retired: false },
          { id: "r2", text: "기획 문서 작성 능력",          must: true,  retired: false },
          { id: "r3", text: "유관부서 협업 경험",            must: true,  retired: false },
          { id: "r4", text: "SQL 활용",                     must: false, retired: false },
          { id: "r5", text: "커머스 도메인 이해",            must: false, retired: false },
          { id: "r6", text: "생성형 AI 도구 활용 경험",      must: false, retired: false },
        ],
        preferNote: "커머스·물류 도메인 경험자 우대",
        keywords: ["구매 전환", "지표 분석", "요구사항 정의", "화면 정의서", "SQL", "CS 인입", "A/B 테스트"],
        process: ["서류전형", "직무 과제", "1차 실무면접", "2차 임원면접", "최종합격"],
        notes: "샘플 공고입니다. 실제 공고 링크를 붙여넣으면 이 자리에 자동으로 채워집니다.",
      },
    ],
    activeJdId: "jd1",
    applications: [
      { id: "ap1", key: "sample:0", jdId: "jd1", company: "(주)샘플커머스", title: "서비스기획 신입",
        url: "", site: "sample", deadline: { iso: inDays(12), text: "", kind: "date", uncertain: false },
        stage: "서류", result: "", memo: "직무 과제 대비: 화면 정의서 샘플 1장 준비", appliedAt: "", createdAt: "", updatedAt: "" },
      { id: "ap2", key: "sample:1", jdId: "", company: "샘플물류(주)", title: "MD 어시스턴트",
        url: "", site: "sample", deadline: { iso: inDays(2), text: "", kind: "date", uncertain: false },
        stage: "관심", result: "", memo: "마감 임박 — 자소서 2번 문항 재활용 가능", appliedAt: "", createdAt: "", updatedAt: "" },
      { id: "ap3", key: "sample:2", jdId: "", company: "샘플에듀", title: "운영 매니저",
        url: "", site: "sample", deadline: { iso: inDays(-6), text: "", kind: "date", uncertain: false },
        stage: "결과 대기", result: "", memo: "서류 합격 · 인적성 대기", appliedAt: inDays(-20), createdAt: "", updatedAt: "" },
      { id: "ap4", key: "sample:3", jdId: "", company: "샘플테크", title: "QA 신입",
        url: "", site: "sample", deadline: { iso: inDays(-30), text: "", kind: "date", uncertain: false },
        stage: "종료", result: "불합격", memo: "직무 경험 근거가 부족했음 — 02번 매칭 먼저 채우기", appliedAt: inDays(-45), createdAt: "", updatedAt: "" },
    ],
    cover: oldCover().map((c, i) => (i === 0
      ? { ...c, text: "샘플커머스의 반품 안내 화면을 이용자로서 여러 번 겪으면서, 반품 사유를 고르는 단계가 실제 사유와 맞지 않는다는 점이 계속 남았습니다. 현장실습에서 반품 문의 40건을 직접 응대하며 같은 문제를 안쪽에서 다시 봤고, 사유 분류를 12개로 정리해 안내문을 만들자 반복 문의 응대 시간이 6분에서 3분으로 줄었습니다. 이 경험이 제가 커머스 운영 기획을 하고 싶은 이유입니다. (← 샘플 글입니다. 지우고 직접 쓰세요.)" }
      : c)),
    interview: {
      questions: QUESTION_SEEDS(),
      intro: "안녕하세요. 커머스 운영에서 반복되는 문제를 데이터로 찾아 화면으로 옮기는 일을 해 온 한국대학교 컴퓨터공학과 OOO입니다. 캡스톤에서 중고거래 앱을 8주간 직접 운영하며 거래 성사율을 34%에서 46%로 올렸고, 현장실습에서는 반품 문의를 분류해 응대 시간을 절반으로 줄였습니다. (← 샘플 글입니다.)",
      reverseQs: REVERSE_QS(),
    },
    docs: DOCS_TEMPLATE().map((d, i) => (i < 3 ? { ...d, done: true } : d)),
    works: [
      { id: "wk1", title: "중고거래 앱 '한바퀴' 화면 정의서", kind: "문서", url: "", image: "",
        summary: "14장 분량. 예외 처리와 빈 화면까지 정의한 버전." },
      { id: "wk2", title: "반품 사유 분석 리포트", kind: "분석", url: "", image: "",
        summary: "8주 운영 데이터로 반품 사유 상위 5개와 개선안 정리." },
    ],
    notes: "샘플 데이터입니다. 위의 [샘플 지우고 시작하기] 를 누르면 전부 지워지고 빈 화면에서 시작합니다.\n내 정보는 샘플에 없으니 직접 채워주세요.",
  };
}

export function SAMPLE({ legacy = false } = {}) {
  if (legacy) return legacySample();
  return {
    v: 1,
    settings: { siteName: "", theme: "auto", aiConsent: false, sampleLoaded: true, publicPreview: false },

    resume: {
      education: [
        { id: "ed1", period: "2022.03 ~ 2026.02", school: "한국대학교", major: "컴퓨터공학과", status: "재학", gpa: "3.82 / 4.5" },
        { id: "ed2", period: "2019.03 ~ 2022.02", school: "중앙고등학교", major: "인문계열", status: "졸업", gpa: "" },
      ],
      career: [
        { id: "cr1", period: "2025.07 ~ 2025.08", company: "컬리", role: "커머스운영팀", type: "현장실습",
          duties: "주문·반품 문의 응대 하루 평균 40건 처리\n반품 사유를 엑셀로 분류해 주간 보고서 4회 작성\n자주 나오는 문의 12개를 안내문으로 정리해 응대 시간 단축" },
        { id: "cr2", period: "2024.09 ~ 2025.02", company: "스타벅스 코리아", role: "매장 파트너", type: "아르바이트",
          duties: "발주표를 재고 기준으로 바꿔 품절 발생 월 6회 → 2회\n신입 3명 응대 매뉴얼 작성" },
      ],
      certificates: [
        { id: "ct1", date: "2025.08", name: "컴퓨터활용능력 1급", issuer: "대한상공회의소", grade: "" },
        { id: "ct2", date: "2026.03", name: "SQLD (SQL 개발자)",  issuer: "한국데이터산업진흥원", grade: "" },
      ],
      languages: [
        { id: "lg1", test: "TOEIC", score: "780", date: "2025.11" },
        { id: "lg2", test: "OPIc",  score: "IM2", date: "2026.02" },
      ],
      awards: [
        { id: "aw1", date: "2026.06", title: "학과 캡스톤디자인 경진대회 우수상", org: "한국대학교",
          desc: "교내 중고거래 앱 '한바퀴' 기획·운영" },
      ],
      activities: [
        { id: "ac1", category: "교육 이수", period: "2026.09", title: "생성형 AI 활용 실무 교육 (12시간)",
          content: "생성형 AI로 취업 준비 도구 직접 제작·배포" },
        { id: "ac2", category: "대외활동", period: "2025.03 ~ 2025.12", title: "학과 학생회 홍보부",
          content: "학과 행사 안내 게시물 18건 제작\n신입생 오리엔테이션 운영 보조" },
      ],
    },

    experiences: [
      {
        id: "ex1", kind: "프로젝트", org: "학과 캡스톤", period: "2026.03 ~ 2026.06",
        title: "교내 중고거래 앱 '한바퀴' 기획·운영 (팀 4인)",
        summary: "학내 중고거래 수요를 조사해 MVP를 기획하고 8주간 직접 운영했습니다.",
        did: "재학생 42명 설문 + 심층 인터뷰 6건으로 핵심 불편(거래 장소 조율)을 정의\n화면 정의서 14장 작성, 개발 2인·디자인 1인과 주 2회 스프린트 진행\n운영 중 문의를 분류해 다음 스프린트 우선순위를 정함",
        result: "운영 8주간 누적 게시글 310건, 거래 성사율 46%\n거래 장소 추천 기능 추가 후 성사율 34% → 46%",
        reqIds: ["r1", "r2", "r3"],
      },
      {
        id: "ex2", kind: "경력", org: "컬리", period: "2025.07 ~ 2025.08",
        title: "커머스 운영팀 현장실습",
        summary: "주문·반품 문의를 처리하면서 반복 원인을 찾아 안내문으로 정리했습니다.",
        did: "문의 유형을 12개로 분류해 응대 기준 문서 작성\n반품 사유를 엑셀 피벗으로 집계해 주간 보고",
        result: "반복 문의 응대 시간 평균 6분 → 3분\n보고서가 다음 분기 상품 설명 수정에 반영됨",
        reqIds: ["r1", "r5"],
      },
      {
        id: "ex3", kind: "수업", org: "한국대학교", period: "2025.09 ~ 2025.12",
        title: "데이터베이스 실무 (A0)",
        summary: "실제 주문 데이터로 조인·집계 쿼리를 작성하는 수업입니다.",
        did: "5개 테이블 조인으로 월별 재구매율 산출 과제 제출\n느린 쿼리를 인덱스로 개선하는 실습",
        result: "기말 프로젝트 조 1위 · 학점 A0",
        reqIds: ["r4"],
      },
      {
        id: "ex4", kind: "자격", org: "대한상공회의소", period: "2025.08",
        title: "컴퓨터활용능력 1급",
        summary: "엑셀 함수·피벗·매크로 실기 포함.",
        did: "", result: "", reqIds: ["r2"],
      },
    ],

    jds: [
      {
        id: "jd1",
        key: "sample:0",
        company: "네이버",
        title: "서비스기획 신입 (커머스 플랫폼)",
        employmentType: "정규직",
        career: { text: "신입", kind: "new" },
        education: { text: "학력무관", minLevel: "any" },
        locations: ["경기 성남시 분당구"],
        salaryText: "",
        deadline: { text: `~ ${inDays(12).replace(/-/g, ".")}`, iso: inDays(12), kind: "date", asOf: "", uncertain: false },
        url: "https://recruit.navercorp.com",
        source: { site: "sample", readMethod: "paste", readAt: "" },
        companyInfo: {
          summary: "국내 최대 검색 포털 네이버와 클라우드·커머스·웹툰·AI(하이퍼클로바X)를 운영하는 기술 플랫폼 기업입니다.",
          facts: [
            { kind: "사업", text: "인터넷 플랫폼 · 검색 · AI 분야 기업 (대기업, 1999년 설립, 본사 경기도 성남시 분당구)", date: "", url: "https://www.navercorp.com", quote: "네이버 공식 기업 정보", ais: ["curated"], cross: false, score: 85 },
            { kind: "서비스", text: "주요 제품·서비스: 네이버 검색, 네이버페이, 네이버쇼핑, 네이버클라우드", date: "", url: "https://www.navercorp.com", quote: "네이버 주요 서비스", ais: ["curated"], cross: false, score: 85 },
          ],
          asOf: inDays(0),
          updatedAt: inDays(0),
        },
        duties: [
          "주문·반품 프로세스 개선 과제 정의 및 화면 정의서 작성",
          "운영 지표(전환율·이탈·CS 인입) 모니터링과 원인 분석",
          "개발·디자인·CS 유관부서 요구사항 조율",
        ],
        requirements: [
          { id: "r1", text: "데이터로 문제를 정의한 경험", must: true,  retired: false },
          { id: "r2", text: "기획 문서 작성 능력",          must: true,  retired: false },
          { id: "r3", text: "유관부서 협업 경험",            must: true,  retired: false },
          { id: "r4", text: "SQL 활용",                     must: false, retired: false },
          { id: "r5", text: "커머스 도메인 이해",            must: false, retired: false },
          { id: "r6", text: "생성형 AI 도구 활용 경험",      must: false, retired: false },
        ],
        preferNote: "커머스·플랫폼 도메인 경험자 우대",
        keywords: ["구매 전환", "지표 분석", "요구사항 정의", "화면 정의서", "SQL", "CS 인입", "A/B 테스트"],
        process: ["서류전형", "직무 과제", "1차 실무면접", "2차 임원면접", "최종합격"],
        notes: "예제 공고입니다. 실제 공고 링크를 붙여넣으면 이 자리에 자동으로 채워집니다.",
      },
    ],
    activeJdId: "jd1",

    applications: [
      { id: "ap1", key: "sample:0", jdId: "jd1", company: "네이버", title: "서비스기획 신입",
        url: "https://recruit.navercorp.com", site: "sample", deadline: { iso: inDays(12), text: "", kind: "date", uncertain: false },
        stage: "서류", result: "", memo: "직무 과제 대비: 화면 정의서 1장 준비", appliedAt: "", createdAt: "", updatedAt: "" },
      { id: "ap2", key: "sample:1", jdId: "", company: "우아한형제들", title: "프로덕트 매니저 어시스턴트",
        url: "https://career.woowahan.com", site: "sample", deadline: { iso: inDays(2), text: "", kind: "date", uncertain: false },
        stage: "관심", result: "", memo: "마감 임박 — 자소서 2번 문항 재활용 가능", appliedAt: "", createdAt: "", updatedAt: "" },
      { id: "ap3", key: "sample:2", jdId: "", company: "비바리퍼블리카(토스)", title: "운영 매니저",
        url: "https://toss.im/career", site: "sample", deadline: { iso: inDays(-6), text: "", kind: "date", uncertain: false },
        stage: "결과 대기", result: "", memo: "서류 합격 · 인적성 대기", appliedAt: inDays(-20), createdAt: "", updatedAt: "" },
      { id: "ap4", key: "sample:3", jdId: "", company: "카카오", title: "QA 신입",
        url: "https://careers.kakao.com", site: "sample", deadline: { iso: inDays(-30), text: "", kind: "date", uncertain: false },
        stage: "종료", result: "불합격", memo: "직무 경험 보완", appliedAt: inDays(-45), createdAt: "", updatedAt: "" },
    ],

    cover: COVER_TEMPLATE().map((c, i) => (i === 0
      ? { ...c, text: "네이버쇼핑의 반품 안내 화면을 이용자로서 여러 번 겪으면서, 반품 사유를 고르는 단계가 실제 사유와 맞지 않는다는 점이 계속 남았습니다. 현장실습에서 반품 문의 40건을 직접 응대하며 같은 문제를 안쪽에서 다시 봤고, 사유 분류를 12개로 정리해 안내문을 만들자 반복 문의 응대 시간이 6분에서 3분으로 줄었습니다. 이 경험이 제가 커머스 운영 기획을 하고 싶은 이유입니다." }
      : c)),

    interview: {
      questions: QUESTION_SEEDS(),
      intro: "안녕하세요. 커머스 운영에서 반복되는 문제를 데이터로 찾아 화면으로 옮기는 일을 해 온 한국대학교 컴퓨터공학과 지원자입니다. 캡스톤에서 중고거래 앱을 8주간 직접 운영하며 거래 성사율을 34%에서 46%로 올렸고, 현장실습에서는 반품 문의를 분류해 응대 시간을 절반으로 줄였습니다.",
      reverseQs: REVERSE_QS(),
    },

    docs: DOCS_TEMPLATE().map((d, i) => (i < 3 ? { ...d, done: true } : d)),

    works: [
      { id: "wk1", title: "중고거래 앱 '한바퀴' 화면 정의서", kind: "문서", url: "", image: "",
        summary: "14장 분량. 예외 처리와 빈 화면까지 정의한 버전." },
      { id: "wk2", title: "반품 사유 분석 리포트", kind: "분석", url: "", image: "",
        summary: "8주 운영 데이터로 반품 사유 상위 5개와 개선안 정리." },
    ],

    notes: "",
  };
}
