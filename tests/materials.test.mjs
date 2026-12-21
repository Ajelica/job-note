import assert from "node:assert/strict";
import { appTest, group, raw, saved } from "./browser.mjs";
import { twoJobs } from "./fixtures.mjs";

appTest("이전 백업 변환과 새 백업 복원, 미분류 원문 보존", async ({ open, page, state }) => {
  await open();
  const old = await twoJobs(page);
  const data = await state();
  assert.equal(data.v, 2);
  assert.deepEqual(JSON.parse((await raw(page))[0]), old);
  assert.deepEqual(group(data, "job:jd1").cover, [old.cover[1]]);
  assert.deepEqual(group(data, "job:jd2").interview.keywords, [old.interview.keywords[0]]);
  const rest = group(data, "unfiled");
  assert.deepEqual(rest.cover, old.cover.filter(c => !c.jdId));
  assert.deepEqual(rest.docs, old.docs);
  assert.deepEqual(rest.interview, { ...old.interview, keywords: [old.interview.keywords[1]] });
  const result = await page.evaluate(async legacy => {
    const m = await import("/src/store.js");
    const v1 = { kind: "jobkit-backup", v: 1, data: legacy };
    const converted = m.restoreBackup(v1).ok;
    const backup = m.makeBackup();
    m.materials().cover[0].text = "덮어쓸 글";
    const restored = m.restoreBackup(backup, { data: true, me: true }).ok;
    const original = JSON.parse(localStorage.getItem(m.DATA_KEY + ".before-v2"));
    return { converted, restored, original, version: backup.v };
  }, old);
  assert.deepEqual(result, { converted: true, restored: true, original: old, version: 2 });
  assert.deepEqual(await state(), data);
});

appTest("변환 원본을 보관할 공간이 없으면 구형 저장본 유지", async ({ open, page }) => {
  await open();
  const old = await twoJobs(page);
  const ok = await page.evaluate(async () => {
    const m = await import("/src/store.js"), write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith(".before-v2")) throw new DOMException("저장 실패", "QuotaExceededError");
      return write.call(this, key, value);
    };
    m.S.notes = "보존할 새 메모";
    try { return m.saveNow(); }
    finally { Storage.prototype.setItem = write; }
  });
  assert.equal(ok, false);
  assert.deepEqual(JSON.parse((await raw(page))[0]), old);
  assert.equal(await page.evaluate(async () => (await import("/src/store.js")).S.notes), "보존할 새 메모");
});

appTest("미분류 선택 이동 후 글을 수정하고 되돌리면 수정본 하나만 남음", async ({ open, page, redraw, state, click }) => {
  await open("cover");
  const old = await twoJobs(page);
  await click("[data-act=move-material]");
  assert.equal(await page.locator("[data-part]:checked").count(), 0);
  await page.selectOption("#material-target", "job:jd2");
  assert.equal(await page.isDisabled("[data-link]"), true);
  await page.check('[data-part][value="cover/0"]');
  await redraw(() => click("[data-link]"));
  assert.equal(await page.inputValue("#material-group"), "job:jd2");
  assert.equal(await page.inputValue("#cv-text"), old.cover[0].text);
  assert.equal(group(await state(), "unfiled").cover.length, old.cover.length - 2);
  await page.fill("#cv-text", "옮긴 뒤 수정");
  await redraw(() => click("#foot-note [data-act=undo]"));
  const data = await state();
  assert.equal(group(data, "unfiled").cover[0].text, "옮긴 뒤 수정");
  assert.equal(data.groups.flatMap(g => g.cover).length, old.cover.length);
  assert.equal(group(data, "job:jd2").cover.length, 0);
});

appTest("같은 회사의 두 공고에서 자소서·면접·서류와 AI 입력 분리", async ({ open, page, go, choose, click, redraw, reload, state }) => {
  await open("cover");
  await twoJobs(page);
  await choose("job:jd2");
  await redraw(() => click("[data-act=cover-template]"));
  for (const [id, title] of [["job:jd2", "개발"], ["job:jd1", "기획"]]) {
    if (id === "job:jd1") await choose(id);
    await page.fill("#cv-q", "지원 동기");
    await page.fill("#cv-text", (title + " 본문").repeat(15));
    const prompt = await page.inputValue("#ai-cover-p0");
    assert.ok(prompt.includes(title + " 본문"));
    assert.ok(!prompt.includes(title === "기획" ? "개발 본문" : "기획 본문"));
  }

  await go("interview");
  await page.fill("#iv-intro", "기획 자기소개");
  await redraw(() => click("[data-act=iv-seed]"));
  await redraw(() => click('[data-act=iv-pick][data-n="1"]'));
  await page.fill(".entry textarea", "기획 답변".repeat(9));
  await choose("job:jd2");
  assert.equal(await page.locator(".entry textarea").count(), 0);
  assert.equal(await page.inputValue("#iv-intro"), "");
  await page.fill("#iv-intro", "개발 자기소개");

  await go("apply");
  await choose("job:jd1");
  await redraw(() => click("[data-act=docs-template]"));
  await redraw(() => page.check("#doc-dc1"));
  await choose("job:jd2");
  await redraw(() => click("[data-act=docs-template]"));
  assert.equal(await page.isChecked("#doc-dc1"), false);
  await go("resume");
  await page.fill("#rs-education-0-school", "공통 학력");
  await saved(page);
  await reload("resume");
  await go("cover");
  assert.equal(await page.inputValue("#material-group"), "job:jd2");
  assert.equal(await page.inputValue("#cv-text"), "개발 본문".repeat(15));
  assert.doesNotMatch(await page.inputValue("#ai-cover-p0"), /기획 본문/);
  await choose("job:jd1");
  await go("resume");
  assert.equal(await page.inputValue("#rs-education-0-school"), "공통 학력");
  const data = await state();
  assert.equal(group(data, "job:jd1").docs[0].done, true);
  assert.equal(group(data, "job:jd2").docs[0].done, false);
  assert.equal(group(data, "job:jd1").interview.intro, "기획 자기소개");
  assert.equal(group(data, "job:jd2").interview.intro, "개발 자기소개");
  const [first, second] = await page.evaluate(async () => {
    const { S } = await import("/src/store.js");
    const { buildReadinessPrompt } = await import("/src/research/readiness.js");
    return S.jds.map(j => buildReadinessPrompt(j));
  });
  assert.match(first, /기획 본문/);
  assert.match(first, /기획 답변/);
  assert.match(second, /개발 본문/);
  assert.doesNotMatch(second, /기획 (본문|답변)/);
});

appTest("직접 추가한 지원의 공고 연결, 삭제, 같은 공고 재등록", async ({ open, go, page, click, redraw, state }) => {
  await open("apply");
  const old = await twoJobs(page);
  await click("[data-act=apply-add]");
  await page.fill("#ap-n-c", "같은 회사");
  await page.fill("#ap-n-t", "개발");
  await redraw(() => click("[data-ok]"));
  const id = (await state()).applications.at(-1).id;
  assert.equal(await page.inputValue("#material-group"), "app:" + id);
  await redraw(() => page.selectOption("#ap-" + id + "-stage", "서류"));
  await page.fill("#ap-" + id + "-memo", "개별 메모");
  await go("interview");
  await page.fill("#iv-intro", "직접 쓴 자기소개");
  await go("apply");
  await click(`[data-act=app-link][data-id="${id}"]`);
  await page.selectOption("#material-target", "job:jd2");
  await redraw(() => click("[data-link]"));
  assert.equal(group(await state(), "job:jd2").interview.intro, "직접 쓴 자기소개");
  await go("jd");
  await click('[data-act=jd-del][data-id="jd2"]');
  assert.equal(await page.textContent("#modal-title"), "공고를 삭제하시겠습니까?");
  assert.equal(await page.locator(".modal p").count(), 0);
  assert.deepEqual(await page.locator(".modal-actions button").allTextContents(), ["취소", "삭제"]);
  await redraw(() => click("[data-yes]"));
  const removed = await state();
  assert.equal(removed.applications.at(-1).jdId, "");
  assert.equal(group(removed, "app:" + id).interview.intro, "직접 쓴 자기소개");

  const jdId = await page.evaluate(async job => {
    const { upsertJobPosting } = await import("/src/jobs/apply-job.js");
    return upsertJobPosting(job).jdId;
  }, old.jds[1]);
  const after = await state();
  const app = after.applications.at(-1);
  assert.equal(after.applications.length, old.applications.length + 1);
  assert.deepEqual([app.id, app.jdId, app.stage, app.memo], [id, jdId, "서류", "개별 메모"]);
  assert.equal(group(after, "job:" + jdId).interview.intro, "직접 쓴 자기소개");
});

appTest("지원 현황에만 추가하거나 검색에서 가져와도 기존 공고 번호 유지", async ({ open, page }) => {
  await open();
  await twoJobs(page);
  const ids = await page.evaluate(async () => {
    const m = await import("/src/store.js");
    const { upsertJobPosting, addSearchResults } = await import("/src/jobs/apply-job.js");
    const job = m.S.jds[1];
    upsertJobPosting(job, { toJd: false });
    const added = m.S.applications.at(-1).jdId;
    m.commit("지원 삭제", () => m.S.applications.pop());
    addSearchResults([job]);
    return [added, m.S.applications.at(-1).jdId];
  });
  assert.deepEqual(ids, ["jd2", "jd2"]);
});

appTest("연결할 지원이 없는 공고 삭제와 되돌리기에서 같은 번호의 문항·서류 보존", async ({ open, page }) => {
  await open();
  await twoJobs(page);
  const result = await page.evaluate(async () => {
    const m = await import("/src/store.js");
    const { COVER_TEMPLATE, DOCS_TEMPLATE } = await import("/src/seed.js");
    const g = m.materials("job:jd2");
    g.cover = COVER_TEMPLATE();
    g.cover[0].text = "개발 본문";
    g.docs = DOCS_TEMPLATE();
    g.interview.intro = "개발 인사";
    m.commit("공고 삭제", () => m.removePosting("jd2"));
    const rest = m.materials("unfiled");
    const unique = new Set(rest.cover.map(row => row.id)).size === rest.cover.length;
    rest.cover.find(c => c.text === "개발 본문").text = "수정한 본문";
    rest.docs.at(-1).done = true;
    m.undo();
    const restored = m.materials("job:jd2");
    return [unique, restored.cover[0].text, restored.docs.at(-1).done, restored.interview.intro,
      m.materials("unfiled").interview.intro];
  });
  assert.deepEqual(result, [true, "수정한 본문", true, "개발 인사", "미분류 자기소개"]);
});
