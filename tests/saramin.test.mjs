import assert from "node:assert/strict";
import { appTest } from "./browser.mjs";

const trigger = '[data-act="saramin-search"]';
const items = [
  { recIdx: "98765430", company: "테스트회사", title: "앱 개발", career: "신입", location: "서울", deadlineText: "D-5" },
  { recIdx: "98765431", company: "기존 회사", title: "서버 개발", deadlineText: "상시채용" },
  { recIdx: "98765432", company: "회사", title: '<img src=x onerror="alert(1)">', deadlineText: "2020-02-02" },
];

appTest("사람인 연결과 검색, 선택한 공고만 저장, 중복 방지와 기존 지원 연결", async ({ page, open, click, state, reload }) => {
  const requests = [];
  let connected = false;
  await page.route("**/api/saramin", async r => {
    const req = r.request();
    const obj = req.postDataJSON();
    requests.push(obj);
    assert.equal(req.method(), "POST");
    assert.equal(req.headers()["x-job-note"], "1");
    if (obj.action === "connect") connected = true;
    if (obj.action === "disconnect") connected = false;
    return r.fulfill({ json: obj.action === "search" ? { items } : { connected } });
  });
  await open("jd");
  await page.evaluate(async () => {
    const m = await import("/src/store.js");
    m.commit("이전 검색 결과", () => {
      m.S.applications.push({ id: "previous", key: "saramin:98765431", jdId: "", company: "기존 회사",
        title: "내가 고친 제목", stage: "1차 면접", memo: "기존 메모", appliedAt: "2026-03-01",
        deadline: { text: "", iso: "" }, url: "", result: "" });
      m.S.notes = "검색어에 포함되면 안 되는 문장";
    });
    m.materials("app:previous").interview.intro = "기존 지원서 내용";
    m.saveNow();
  });
  await click(trigger);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("일회용 연결 문구").fill("아래 문구를 연결하세요. oneTimeToken: test_ott_001\n추가 정보는 전송하지 않습니다.");
  await dialog.getByRole("button", { name: "연결", exact: true }).click();
  const search = dialog.getByLabel("검색어");
  await search.fill("개발");
  await search.press("Enter");
  await dialog.getByText("검색 결과 3건").waitFor();
  assert.deepEqual(requests, [{ action: "status" }, { action: "connect", code: "test_ott_001" }, { action: "search", keyword: "개발" }]);
  assert.equal(await dialog.locator("img").count(), 0);
  assert.equal((await state()).jds.length, 0);
  assert.equal(await dialog.locator("[data-add]").isEnabled(), false);
  await dialog.getByRole("checkbox", { name: /앱 개발/ }).check();
  await dialog.getByRole("checkbox", { name: /서버 개발/ }).check();
  await dialog.getByRole("button", { name: "2건 담기" }).click();
  await dialog.waitFor({ state: "hidden" });
  const added = await state();
  assert.equal(added.jds.length, 2);
  assert.equal(added.applications.length, 2);
  assert.equal(added.applications[1].stage, "관심");
  assert.equal(added.applications[0].stage, "1차 면접");
  assert.equal(added.applications[0].memo, "기존 메모");
  assert.equal(added.applications[0].title, "내가 고친 제목");
  assert.equal(added.applications[0].jdId, added.jds[1].id);
  assert.equal(added.groups.find(g => g.id === "job:" + added.jds[1].id).interview.intro, "기존 지원서 내용");
  assert.equal(added.jds[0].source.readMethod, "mcp");
  assert.match(added.jds[0].deadline.iso, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(added.activeJdId, added.jds[0].id);
  assert.doesNotMatch(JSON.stringify(added), /test_ott_001|onerror/);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("jobkit.data.v1")).jds.length === 2);
  await reload("jd");
  assert.deepEqual(await state(), added);

  await page.setViewportSize({ width: 360, height: 740 });
  await click(trigger);
  await search.fill("개발");
  await search.press("Enter");
  await dialog.getByText("검색 결과 3건").waitFor();
  assert.equal(await dialog.locator("input[type=checkbox]:disabled").count(), 2);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await dialog.getByRole("button", { name: "연결 해제" }).click();
  await dialog.getByLabel("일회용 연결 문구").waitFor();
  assert.equal(connected, false);
  assert.deepEqual(await state(), added);
});

appTest("사람인 예제 탭 차단, 결과 없음, 만료 후 재연결, 선택 취소", async ({ page, open, click, state }) => {
  await open("jd", { example: true });
  assert.equal(await page.locator(trigger).count(), 0);
  await open("jd");
  let step = 0;
  await page.route("**/api/saramin", r => {
    const { action } = r.request().postDataJSON();
    return r.fulfill({ json: action === "search" ? (++step === 1 ? { items: [] } : { error: "expired" }) : { connected: true } });
  });
  const original = await state();
  await click(trigger);
  const search = page.getByLabel("검색어", { exact: true });
  await search.fill("앱");
  await search.press("Enter");
  await page.getByText("검색 결과가 없습니다.", { exact: true }).waitFor();
  await search.press("Enter");
  await page.getByLabel("일회용 연결 문구").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await state(), original);
});

appTest("사람인 Open API 무로그인 검색, 필터, 출처 표기와 더 보기", async ({ page, open, click }) => {
  const requests = [];
  await page.route("**/api/saramin", async r => {
    const obj = r.request().postDataJSON();
    requests.push(obj);
    if (obj.action === "status") {
      return r.fulfill({ json: { connected: false, providers: { openApi: true, playmcp: false, detail: true }, defaultProvider: "openapi" } });
    }
    if (obj.action === "search") {
      return r.fulfill({
        json: {
          items: [{ recIdx: "55123456", company: "네이버", title: "백엔드 개발 신입", career: "신입", location: "서울", deadlineText: "D-7" }],
          source: "openapi",
          attribution: "사람인 제공",
          hasMore: true,
        },
      });
    }
    return r.fulfill({ json: { connected: false } });
  });
  await open("jd");
  await click(trigger);
  const dialog = page.getByRole("dialog");
  const search = dialog.getByLabel("검색어", { exact: true });
  await search.waitFor();
  assert.equal(await dialog.getByLabel("일회용 연결 문구").count(), 0);
  await dialog.getByLabel("지역").selectOption("서울");
  await dialog.getByLabel("경력").selectOption("신입");
  await dialog.getByLabel("정렬").selectOption("da");
  await search.fill("백엔드");
  await search.press("Enter");
  await dialog.getByText("검색 결과 1건").waitFor();
  assert.deepEqual(requests[1], { action: "search", keyword: "백엔드", location: "서울", career: "신입", sort: "da" });
  assert.match(await dialog.locator("[data-attribution]").textContent(), /출처: 사람인/);
  assert.equal(await dialog.locator("[data-more]").isVisible(), true);
});

appTest("사람인 URL 원클릭 상세 불러오기 (detail)", async ({ page, open, click, state }) => {
  await page.route("**/api/saramin", async r => {
    const obj = r.request().postDataJSON();
    assert.equal(obj.action, "detail");
    assert.equal(obj.recIdx, "54926770");
    return r.fulfill({
      json: {
        detail: {
          recIdx: "54926770",
          url: "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=54926770",
          company: "카카오",
          title: "백엔드 엔지니어",
          career: "신입",
          education: "학력무관",
          locations: ["경기 성남시"],
          salaryText: "회사내규에 따름",
          deadlineText: "~ 2030.12.31",
          deadlineIso: "2030-12-31",
          duties: ["결제 API 설계 및 운영"],
          requirements: { must: ["Java/Spring 개발 경험"], prefer: ["대용량 트래픽 처리"] },
          process: ["서류", "코딩테스트", "면접"],
          rawText: "카카오 백엔드 엔지니어 채용",
          isImageOnly: false,
        },
      },
    });
  });
  await open("jd");
  await page.fill("#jd-link", "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=54926770");
  await click('[data-act="jd-parse"]');
  await click('[data-act="jd-saramin-fetch"]');
  await page.waitForFunction(() => document.querySelector("#jd-e-company")?.value === "카카오");
  assert.equal(await page.inputValue("#jd-e-title"), "백엔드 엔지니어");
  assert.match(await page.inputValue("#jd-e-duties"), /결제 API 설계 및 운영/);
  assert.equal(await page.inputValue("#jd-r-0"), "Java/Spring 개발 경험");
  const saved = await state();
  assert.equal(saved.jds.length, 1);
  assert.equal(saved.jds[0].requirements.length, 2);
});

appTest("AI 공고 환각 필터링과 예시 회사명 차단", async ({ page, open }) => {
  await open("jd");
  const result = await page.evaluate(async () => {
    const { uiSet } = await import("/src/ui/uistate.js");
    const { validateJobSearch, searchCtx } = await import("/src/research/jobs.js");
    const { validateCompany } = await import("/src/research/company.js");

    uiSet("jd.s.fetched", [
      { recIdx: "54926770", company: "네이버", title: "백엔드 신입", location: "서울", career: "신입", deadlineText: "D-7" },
    ]);
    const aiJobs = JSON.stringify({
      schema: "jobkit-job-search-v2",
      ai: "claude",
      asOf: "2026-09-18",
      items: [
        { recIdx: "54926770", company: "네이버", title: "백엔드 신입", score: 88, reasons: ["직무 일치"] },
        { recIdx: "55999999", company: "가짜테크", title: "환각 공고", score: 95, reasons: ["목록에 없음"] },
      ],
    });
    const jobRes = validateJobSearch(aiJobs, searchCtx());

    const dummyCompany = JSON.stringify({
      schema: "jobkit-company-v1",
      ai: "claude",
      asOf: "2026-09-18",
      company: "(주)샘플커머스",
      summary: "샘플 요약",
      items: [
        { kind: "사업", text: "이커머스 플랫폼 운영", score: 80, sources: [{ url: "https://example.kr/a", quote: "이커머스 플랫폼 운영을 주력으로 합니다" }] },
      ],
    });
    const coRes = validateCompany(dummyCompany);
    return {
      keptRecIds: jobRes.data?.items.map(x => x.recIdx) || [],
      jobWarns: jobRes.warns,
      coData: coRes.data,
      coBlocks: coRes.blocks.length,
    };
  });
  assert.deepEqual(result.keptRecIds, ["54926770"]);
  assert.ok(result.jobWarns.some(w => w.includes("제외")));
  assert.equal(result.coData, null);
  assert.equal(result.coBlocks, 1);
});
