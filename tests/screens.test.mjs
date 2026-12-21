import assert from "node:assert/strict";
import { appTest, exampleData, seed, until } from "./browser.mjs";
import { twoJobs } from "./fixtures.mjs";

const totals = page => page.locator(".overview strong").allTextContents();
const menu = page => page.locator("#tabbar [data-total]").allTextContents();

appTest("빈 홈과 예제 홈, 메뉴와 전체 현황의 집계 기준", async ({ open, go, page, redraw, click }) => {
  await open();
  assert.deepEqual(await totals(page), ["0", "0", "0", "0"]);
  assert.equal(await page.locator(".empty-list").count(), 1);
  await open("home", { example: true });
  assert.deepEqual(await menu(page), ["1", "2", "11", "1/6"]);
  assert.deepEqual(await totals(page), ["1", "2", "11", "1"]);
  await click('.overview [href="#/apply"]');
  await page.waitForSelector('[data-f="live"][aria-pressed="true"]');
  assert.equal(await page.locator("table.data tbody tr").count(), 2);
  await redraw(() => click('[data-f="all"]'));
  await redraw(() => page.selectOption("#ap-ap2-stage", "서류"));
  assert.deepEqual(await menu(page), ["1", "3", "11", "1/6"]);
  await go("cover");
  await page.fill("#cv-text", "");
  assert.equal(await page.textContent("#cover-total"), "0/6문항");
  assert.equal(await page.textContent("[data-total=cover]"), "0/6");
  await page.fill("#cv-text", "초");
  assert.equal(await page.textContent("#cover-total"), "1/6문항");
  await go("home");
  assert.deepEqual(await totals(page), ["1", "3", "11", "1"]);
});

appTest("모든 공고와 직접 등록한 지원을 집계하되 공통 이력서는 한 번만 계산", async ({ page, open, go, click, choose, redraw }) => {
  await open("cover");
  await twoJobs(page);
  await choose("job:jd2");
  await redraw(() => click("[data-act=cover-template]"));
  await page.fill("#cv-text", "개발 초안");
  await go("apply");
  await click("[data-act=apply-add]");
  await page.fill("#ap-n-c", "직접 등록");
  await redraw(() => click("[data-ok]"));
  await go("home");
  assert.deepEqual(await totals(page), ["2", "2", "11", "3"]);
  assert.deepEqual(await menu(page), ["2", "2", "11", "3/12"]);
  assert.equal(await page.locator(".job-list .job").count(), 5);
  assert.equal(await page.locator(".job-list .job").filter({ hasText: "직접 등록" }).count(), 1);
});

appTest("홈에서 점검·문서 변환 코드 제외, 느린 요청과 뒤로·앞으로 이동", async ({ open, ready, page, requests, click }) => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route("**/src/views/resume.js", async route => {
    await hold;
    await route.fallback();
  });
  await open("home", { example: true });
  assert.deepEqual(requests.filter(path => path.includes("/views/")), ["/src/views/home.js"]);
  assert.deepEqual(requests.filter(path => /\/(import|export)\//.test(path)), []);
  const pending = page.waitForRequest("**/src/views/resume.js");
  await click('#tabbar [href="#/resume"]');
  await pending;
  await click('#tabbar [href="#/cover"]');
  await ready("cover");
  release();
  await until(page, async () => Boolean((await import("/src/router.js")).routeOf("resume").mod), "이력서 로딩");
  assert.equal(await page.locator("#main").getAttribute("data-route"), "cover");
  await page.goBack();
  await ready("resume");
  await page.goForward();
  await ready("cover");
  await click("[data-act=show-docs]");
  await ready("apply");
  assert.ok(await page.locator("#submission-docs").evaluate(el => el.getBoundingClientRect().top < innerHeight));
});

appTest("주소로 직접 열기와 본문 바로가기, 모바일 메뉴와 서류 상세", async ({ page, open, click, ready }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("interview", { example: true });
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "main");
  assert.equal(new URL(page.url()).hash, "#/interview");
  await click("#menu-toggle");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#tabbar"), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), "menu-toggle");
  await click("#menu-toggle");
  await click('#tabbar [href="#/home"]');
  await ready("home");
  assert.equal(await page.isVisible("#tabbar"), false);
  await click('.job[data-id="jd1"]');
  assert.equal(await page.locator(".modal .stack-s span").count(), 10);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".modal").count(), 0);
});

for (const [width, height] of [[1280, 720], [390, 844]]) {
  appTest(`${width}×${height} 긴 회사명, 마감일, 밝고 어두운 테마와 키보드 초점`, async ({ page, open, go, click, redraw, state }) => {
    await page.setViewportSize({ width, height });
    await open();
    const data = await exampleData(page);
    data.jds[0].company = data.applications[0].company = "가나다라마바사".repeat(30);
    data.jds[0].title = "SoftwareEngineering".repeat(15);
    data.settings.theme = "light";
    await seed(page, data);
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await click("#btn-theme");
      assert.equal(await page.getAttribute("html", "data-theme"), theme);
      await page.locator(".dash-head .btn").first().focus();
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => {
        const el = document.activeElement;
        return [el.closest(".overview") !== null, getComputedStyle(el).outlineStyle];
      });
      assert.deepEqual(focus, [true, "solid"]);
    }
    for (const path of ["home", "resume", "cover", "jd", "match", "interview", "apply"]) {
      await go(path);
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(extra, 0, path + " 화면 가로 넘침");
    }
    const date = page.locator("#ap-ap1-dl");
    const box = await date.boundingBox();
    assert.ok(box.width > 80 && box.x >= 0 && box.x + box.width <= width);
    await redraw(() => date.fill("2030-05-06"));
    const updated = await state();
    assert.equal(updated.applications[0].deadline.iso, "2030-05-06");
    assert.equal(updated.jds[0].deadline.iso, "2030-05-06");
  });
}

appTest("역량 근거의 공고 선택을 자소서와 면접에도 적용", async ({ page, open, go, redraw }) => {
  await open("match");
  await twoJobs(page);
  await redraw(() => page.selectOption("#match-jd", "jd1"));
  await go("cover");
  assert.equal(await page.inputValue("#material-group"), "job:jd1");
  assert.equal(await page.inputValue("#cv-text"), "번호가 일치하는 글");
  await go("match");
  await redraw(() => page.selectOption("#match-jd", "jd2"));
  await go("interview");
  assert.equal(await page.inputValue("#material-group"), "job:jd2");
  assert.equal(await page.inputValue("#iv-intro"), "");
});

appTest("10개 화면 접근성·제목·메타·가로 넘침과 잘못된 해시 리다이렉트", async ({ page, open }) => {
  const routes = [
    ["home", "취준 노트", "noindex"],
    ["jd", "공고 · 직무분석", "noindex"],
    ["apply", "지원 현황 · 제출 서류", "noindex"],
    ["resume", "이력서", "noindex"],
    ["cover", "자기소개서", "noindex"],
    ["match", "역량 근거", "noindex"],
    ["interview", "면접 준비", "noindex"],
    ["portfolio", "포트폴리오", "noindex"],
    ["portfolio?public", "포트폴리오", "index, follow"],
    ["dev", "점검", "noindex"],
  ];
  await open("home", { example: true });
  const origin = new URL(page.url()).origin;

  for (const [w, h] of [[1280, 720], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [path, expectedTitle, expectedRobots] of routes) {
      const targetUrl = path === "portfolio?public" ? `${origin}/#/${path}` : `${origin}/?example=1#/${path}`;
      await page.goto(targetUrl);
      const routeName = path.split("?")[0];
      await page.locator(`#main[data-route="${routeName}"] h1`).waitFor();
      const info = await page.evaluate(() => {
        const visible = el => el.offsetParent !== null;
        const h1Count = [...document.querySelectorAll("h1")].filter(visible).length;
        const unlabelled = [...document.querySelectorAll("input,select,textarea")]
          .filter(el => visible(el) && !el.disabled)
          .filter(el => {
            const hasFor = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            return !hasFor && !el.closest("label") && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby");
          })
          .map(el => el.tagName + "#" + el.id);
        const badIcons = [...document.querySelectorAll("button")]
          .filter(visible)
          .filter(el => {
            const txt = el.textContent.trim();
            const hasAria = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
            return (!txt || /^[✕×↑↓+—-]+$/.test(txt)) && !hasAria;
          })
          .map(el => el.dataset.act || el.textContent);
        const missingType = [...document.querySelectorAll("button")]
          .filter(el => visible(el) && !el.closest("form") && !el.hasAttribute("type"))
          .map(el => el.dataset.act || el.textContent.trim());
        return {
          title: document.title,
          robots: document.getElementById("meta-robots")?.content,
          h1Count,
          unlabelled,
          badIcons,
          missingType,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.equal(info.h1Count, 1, `${w}x${h} ${path} h1`);
      assert.deepEqual(info.unlabelled, [], `${w}x${h} ${path} unlabeled`);
      assert.deepEqual(info.badIcons, [], `${w}x${h} ${path} icon buttons`);
      assert.deepEqual(info.missingType, [], `${w}x${h} ${path} buttons without type`);
      assert.equal(info.overflow, 0, `${w}x${h} ${path} overflow`);
      assert.ok(info.title.includes(expectedTitle), `${path} title "${info.title}" should include "${expectedTitle}"`);
      assert.equal(info.robots, expectedRobots, `${path} robots`);
    }
  }

  await page.goto(`${origin}/?example=1#/unknown-route-xyz`);
  await page.locator('#main[data-route="home"] h1').waitFor();
  assert.equal(new URL(page.url()).hash, "#/home");
});

appTest("포트폴리오 방문자 링크·미리보기 초기화와 인쇄 미디어 스타일", async ({ page, open, go, click }) => {
  await open("portfolio", { example: true });
  assert.equal(await page.locator('[data-act="pf-copy-url"]').isVisible(), true);
  assert.equal(await page.locator('a[href="#/portfolio?public"]').isVisible(), true);
  await click('[data-act="pf-preview"]');
  await page.locator(".visitor-bar").waitFor();
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".visitor-bar")).display), "none");
  await page.emulateMedia({ media: "screen" });
  await go("home");
  await go("portfolio");
  assert.equal(await page.locator(".visitor-bar").count(), 0);

  const origin = new URL(page.url()).origin;
  await page.goto(`${origin}/#/portfolio?public`);
  await page.locator('#main[data-route="portfolio"] h1.pub-name').waitFor();
  await page.emulateMedia({ media: "print" });
  const pubPrint = await page.evaluate(() => ({
    sidebar: getComputedStyle(document.querySelector(".sidebar")).display,
    foot: getComputedStyle(document.querySelector(".foot")).display,
    pub: getComputedStyle(document.querySelector(".pub")).display,
  }));
  assert.equal(pubPrint.sidebar, "none");
  assert.equal(pubPrint.foot, "none");
  assert.notEqual(pubPrint.pub, "none");

  await page.emulateMedia({ media: "screen" });
  await open("resume", { example: true });
  await page.emulateMedia({ media: "print" });
  const resumePrint = await page.evaluate(() => ({
    sidebar: getComputedStyle(document.querySelector(".sidebar")).display,
    foot: getComputedStyle(document.querySelector(".foot")).display,
    edit: getComputedStyle(document.querySelector(".resume-edit")).display,
    paper: getComputedStyle(document.querySelector("#resume-paper")).display,
  }));
  assert.equal(resumePrint.sidebar, "none");
  assert.equal(resumePrint.foot, "none");
  assert.equal(resumePrint.edit, "none");
  assert.notEqual(resumePrint.paper, "none");
});

appTest("지원 추가 검증, 홈→공고 스크롤·마감 표기, 이력서 순서 변경과 명암 대비", async ({ page, open, go, click, redraw, state }) => {
  // 1. apply-add empty validation & Enter submit
  await open("apply", { example: true });
  await click('[data-act="apply-add"]');
  await click("[data-ok]");
  assert.equal(await page.locator(".modal [role=alert]").isVisible(), true);
  assert.equal(await page.locator(".modal").count(), 1);
  await page.fill("#ap-n-c", "엔터추가기업");
  await redraw(() => page.keyboard.press("Enter"));
  assert.equal(await page.locator(".modal").count(), 0);
  assert.ok((await state()).applications.some(a => a.company === "엔터추가기업"));

  // 2. Home deadlines (until_filled & expired) and Home -> JD editor scroll
  await open("home");
  const data = await exampleData(page);
  data.jds[0].deadline = { kind: "until_filled", text: "채용시 마감", iso: "" };
  data.applications[0].deadline = { kind: "until_filled", text: "채용시 마감", iso: "" };
  data.applications[1].deadline = { kind: "date", text: "2020.01.01", iso: "2020-01-01" };
  await seed(page, data);
  assert.match(await page.locator('.job[data-id="jd1"] .due').textContent(), /채용시 마감/);
  assert.match(await page.locator('.job[data-id="ap2"] .due').textContent(), /일 지남/);
  assert.equal(await page.locator('.job[data-id="ap2"] .dday-past').count(), 1);

  await click('.job[data-id="jd1"]');
  await click('.modal a[href="#/jd"]');
  await page.locator('#main[data-route="jd"] #jd-editor').waitFor();
  const editorTop = await page.locator("#jd-editor").evaluate(el => el.getBoundingClientRect().top);
  assert.ok(editorTop < 720, `jd-editor should be scrolled into view, got top=${editorTop}`);

  // 3. Resume ↑/↓ reorder
  await go("resume");
  const beforeOrder = (await state()).resume.education.map(e => e.school);
  assert.ok(beforeOrder.length >= 2);
  await redraw(() => click('#sec-education .entry:first-child [data-act="rs-move"][data-dir="1"]'));
  const afterDown = (await state()).resume.education.map(e => e.school);
  assert.equal(afterDown[0], beforeOrder[1]);
  assert.equal(afterDown[1], beforeOrder[0]);
  await redraw(() => click('#sec-education .entry:nth-child(2) [data-act="rs-move"][data-dir="-1"]'));
  assert.deepEqual((await state()).resume.education.map(e => e.school), beforeOrder);

  // 4. Light & dark WCAG AA contrast (>= 4.5:1)
  for (const theme of ["light", "dark"]) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    const ratios = await page.evaluate(() => {
      const parseRgb = str => str.match(/\d+/g).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => {
        const [lr, lg, lb] = [r, g, b].map(v => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      };
      const cr = (fg, bg) => {
        const l1 = lum(parseRgb(fg)), l2 = lum(parseRgb(bg));
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const probe = (cls, bgVar, fgVar) => {
        const el = document.createElement("div");
        if (cls) el.className = cls;
        if (bgVar) el.style.backgroundColor = `var(${bgVar})`;
        if (fgVar) el.style.color = `var(${fgVar})`;
        document.body.appendChild(el);
        const cs = getComputedStyle(el);
        const res = cr(cs.color, cs.backgroundColor);
        el.remove();
        return res;
      };
      return {
        toastBad: probe("toast toast-bad"),
        toastGood: probe("toast toast-good"),
        ink3OnSurface2: probe("", "--surface-2", "--ink-3"),
        saraminError: probe("saramin-error", "--surface"),
      };
    });
    for (const [k, v] of Object.entries(ratios)) {
      assert.ok(v >= 4.5, `${theme} ${k} contrast ${v.toFixed(2)} < 4.5`);
    }
  }
});

appTest("buildPublicData는 미노출 민감 필드를 제외하고 publicMask 시 siteName을 가린다", async ({ page, open }) => {
  await open("portfolio", { example: true });
  const pub = await page.evaluate(async () => {
    const { ME, saveMeNow } = await import("/src/me.js");
    const { S, saveNow } = await import("/src/store.js");
    const { buildPublicData } = await import("/src/views/portfolio.js");
    ME.fields.name = { value: "홍길동", public: true };
    ME.fields.birth = { value: "2000-01-01", public: true };
    ME.fields.address = { value: "서울특별시 강남구", public: true };
    ME.fields.gradAt = { value: "2026.02", public: true };
    ME.fields.school = { value: "한국대학교", public: true };
    saveMeNow();
    S.settings.siteName = "홍길동";
    S.settings.publicMask = true;
    S.resume.certificates = [{ id: "ct", date: "2025.08", name: "SQLD", issuer: "한국데이터산업진흥원", grade: "1급" }];
    saveNow();
    return buildPublicData();
  });
  assert.equal(pub.person.name, "홍○○");
  assert.equal(pub.siteName, "홍○○");
  assert.equal("birth" in pub.person, false);
  assert.equal("address" in pub.person, false);
  assert.equal("gradAt" in pub.person, false);
  assert.equal("gpa" in pub.education[0], false);
  assert.equal("grade" in pub.certificates[0], false);
  assert.equal("desc" in pub.awards[0], false);
  assert.equal("content" in pub.activities[0], false);
});
