import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { appTest, exampleData, seed, raw, saved } from "./browser.mjs";

async function legacyFile(page) {
  const picker = page.waitForEvent("filechooser");
  await page.click(".resume-heading [data-act=rs-pick-file]");
  const file = await picker;
  assert.equal(await file.element().getAttribute("id"), "file-input");
  const data = {
    resume: {
      education: [{ school: "선택하지 않은 대학교" }],
      certificates: [{ name: "자격검정 1급", grade: "1급", issuer: "발급기관", date: "2024.04" }],
    },
  };
  await file.setFiles({
    name: "data.js", mimeType: "text/javascript", buffer: Buffer.from("const SEED_DATA = " + JSON.stringify(data)),
  });
  await page.locator("[data-rv-apply]").waitFor();
}

appTest("구형 파일 가져오기 취소, 자격증만 반영, 미리보기와 Word의 등급 일치", async ({ page, open, state, click, redraw }) => {
  await open("resume");
  const data = await exampleData(page);
  data.resume.certificates = [];
  await seed(page, data);
  await page.fill("#me-name", "테스트");
  await saved(page);
  const before = await raw(page);
  assert.equal(JSON.parse(before[1]).fields.name.value, "테스트");
  await page.locator("#me-name").blur();
  await saved(page);
  assert.equal((await raw(page))[1], before[1], "포커스 이동만으로 내 정보를 다시 저장하지 않음");
  await legacyFile(page);
  await click(".modal [data-close]");
  assert.deepEqual(await raw(page), before);
  assert.deepEqual((await state()).resume, data.resume);

  await legacyFile(page);
  const choose = label => page.locator(".review-row").filter({ hasText: label }).locator("[data-rv-check]");
  await choose("학력").uncheck();
  await choose("자격증").check();
  await redraw(() => click("[data-rv-apply]"));
  const grade = page.locator("#rs-certificates-0-grade");
  assert.equal(await grade.inputValue(), "1급");
  await grade.fill("2급");
  const resume = (await state()).resume;
  assert.deepEqual(resume.education, data.resume.education);
  assert.deepEqual(resume.career, data.resume.career);
  assert.equal(resume.certificates.length, 1);
  const preview = await page.innerText("#resume-paper");
  const event = page.waitForEvent("download");
  await click("[data-act=rs-docx]");
  const file = await event;
  assert.match(file.suggestedFilename(), /\.docx$/);
  const xml = await page.evaluate(async bytes => {
    const { readZipEntry } = await import("/src/lib/zip.js");
    const raw = await readZipEntry(new Uint8Array(bytes).buffer, "word/document.xml");
    return new TextDecoder().decode(raw);
  }, Array.from(await readFile(await file.path())));
  assert.match(xml, /<w:cantSplit\/><w:tblHeader\/>/);
  assert.match(xml, /<w:keepNext\/>\s*<w:pBdr>/);
  for (const text of [preview, xml]) {
    assert.equal(text.match(/2급/g)?.length, 1);
    assert.doesNotMatch(text, /자격검정 1급|선택하지 않은 대학교/);
    assert.match(text, /자격검정/);
    assert.match(text, /발급기관/);
    assert.match(text, /테스트/);
  }
});

appTest("한글 조합 이벤트, 커서와 편집창 유지, 입력 직후 첫 클릭", async ({ page, open, click, redraw }) => {
  await open("resume", { example: true });
  const field = page.locator("#rs-education-0-school");
  await field.focus();
  const nodes = await page.evaluateHandle(() => [
    "#tabbar a", ".resume-edit", "#rs-education-0-school", "#resume-paper",
    "[data-preview-section=career] table", ".resume-heading",
  ].map(selector => document.querySelector(selector)));
  await field.evaluate(el => {
    el.setSelectionRange(2, 2);
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    el.setRangeText("한", 2, 2, "end");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "한" }));
  });
  assert.equal(await field.evaluate(el => el.selectionStart), 3);
  await field.evaluate(el => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "한" })));
  await page.keyboard.insertText("글");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await nodes.evaluate(nodes => nodes.map(el => el?.isConnected)), Array(6).fill(true));
  assert.deepEqual(await field.evaluate(el => [document.activeElement === el, el.selectionStart]), [true, 4]);
  assert.match(await page.textContent("[data-preview-section=education]"), /한글/);
  const rows = page.locator("#sec-education .entry");
  const before = await rows.count();
  await redraw(() => click('[data-act=rs-add][data-sec=education]'));
  assert.equal(await rows.count(), before + 1);
  assert.equal(await page.textContent("[data-total=resume]"), "11");
  await rows.last().locator("input").first().fill("추가한 학력");
  assert.equal(await page.textContent("[data-total=resume]"), "12");
  assert.equal(await page.textContent("#resume-count"), "12항목");
});

appTest("모바일 편집과 미리보기 전환 후 텍스트와 선택 범위 복원", async ({ page, open, click }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("resume", { example: true });
  const field = page.locator("#rs-certificates-0-grade");
  await field.fill("2급");
  await field.evaluate(el => el.setSelectionRange(1, 2));
  await click('button[data-pane="preview"]');
  assert.equal(await field.isVisible(), false);
  assert.match(await page.innerText("#resume-paper"), /2급/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await click('button[data-pane="edit"]');
  assert.deepEqual(await field.evaluate(el => [
    el.value, el === document.activeElement, el.selectionStart, el.selectionEnd,
  ]), ["2급", true, 1, 2]);
});

appTest("연속 가져오기 후 이전 작업이나 잠금 해제를 잘못 되돌리지 않음", async ({ page, open }) => {
  await open("resume");
  const result = await page.evaluate(async () => {
    const m = await import("/src/store.js"), me = await import("/src/me.js");
    const { commitApply, undoApply, canUndoApply } = await import("/src/import/apply.js");
    const add = name => commitApply({ rows: [
      { willApply: true, path: "resume.certificates", nextValue: { name }, matchIndex: -1 },
    ] }).undoToken;
    const first = add("첫 자격증"), second = add("둘째 자격증");
    m.undo();
    const stale = undoApply(second);
    const eligible = canUndoApply(first);
    const person = commitApply({ rows: [
      { willApply: true, path: "me.name", nextValue: "가져온 이름" },
    ] }).undoToken;
    me.pushMeHistory("잠금 해제 전");
    me.ME.locked = false;
    me.ME.fields.name.value = "나중에 바꾼 이름";
    const wrong = undoApply(person);
    return [stale, eligible, m.S.resume.certificates.map(c => c.name), wrong, me.ME.fields.name.value];
  });
  assert.deepEqual(result, [false, true, ["첫 자격증"], false, "나중에 바꾼 이름"]);
});
