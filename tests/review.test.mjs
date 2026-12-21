import assert from "node:assert/strict";
import { appTest, group } from "./browser.mjs";
import { twoJobs } from "./fixtures.mjs";

const original = "고객 문의를 유형별로 정리했습니다. ".repeat(5);
const check = "#ai-cover [data-act=bridge-check]";
const apply = "#ai-cover [data-act=bridge-apply]";

async function token(page, id = "ai-cover") {
  const value = await page.inputValue("#" + id + "-p0");
  const match = /"requestId":\s*"([^"]+)"/.exec(value);
  assert.ok(match, "프롬프트에 요청 번호 필요");
  return match[1];
}

async function prepare({ open, page, click }) {
  await open("cover");
  await twoJobs(page);
  await page.fill("#cv-text", original);
  await click("#ai-cover summary");
  return JSON.stringify({
    schema: "jobkit-cover-review-v1", requestId: await token(page), rewrite: "기존 첨삭",
  });
}

appTest("문항 순서가 바뀌어도 처음 요청한 문항에만 첨삭 반영", async ctx => {
  const { page, click, redraw, state } = ctx;
  const response = await prepare(ctx);
  const before = group(await state(), "unfiled").cover;
  await page.fill("#ai-cover-in", response);
  await redraw(() => click(check));
  await page.evaluate(async () => {
    const { materials } = await import("/src/store.js");
    materials().cover.reverse();
  });
  await redraw(() => click(apply));
  const after = group(await state(), "unfiled").cover;
  for (const row of before) {
    assert.equal(after.find(c => c.id === row.id).text, row === before[0] ? "기존 첨삭" : row.text);
  }
});

appTest("검사한 AI 응답을 수정하면 다시 검사하기 전까지 반영 불가", async ctx => {
  const { page, click, redraw } = ctx;
  const response = await prepare(ctx);
  await page.fill("#ai-cover-in", response);
  await redraw(() => click(check));
  assert.equal(await page.isEnabled(apply), true);
  await redraw(() => page.fill("#ai-cover-in", response.replace("기존 첨삭", "수정 첨삭")));
  assert.equal(await page.locator(apply).count(), 0);
  assert.equal(await page.inputValue("#cv-text"), original);
  await redraw(() => click(check));
  await redraw(() => click(apply));
  assert.equal(await page.inputValue("#cv-text"), "수정 첨삭");
});

appTest("원문, 문항 또는 공고가 바뀐 뒤 이전 첨삭 응답 거절", async ctx => {
  const { page, click, redraw, choose } = ctx;
  const response = await prepare(ctx);
  const rejected = async () => {
    if (!await page.isVisible("#ai-cover-in")) await click("#ai-cover summary");
    await page.fill("#ai-cover-in", response);
    await redraw(() => click(check));
    assert.match(await page.innerText("#ai-cover"), /일치하지 않습니다/);
    assert.equal(await page.locator(apply).count(), 0);
  };
  await page.fill("#cv-text", original + "수정");
  await rejected();
  await redraw(() => click('[data-act=cover-pick][data-i="1"]'));
  await page.fill("#cv-text", original);
  await rejected();
  await choose("job:jd2");
  await redraw(() => click("[data-act=cover-template]"));
  await page.fill("#cv-text", original);
  await rejected();
  assert.equal(await page.inputValue("#cv-text"), original);
});

appTest("문항 추천은 현 공고의 중복만 거르고 다른 공고의 응답을 거절", async ({ open, page, choose, redraw, click, state }) => {
  await open("cover");
  await twoJobs(page);
  await choose("job:jd1");
  const q = await page.inputValue("#cv-q");
  const answer = async () => JSON.stringify({
    schema: "jobkit-cover-questions-v1", ai: "claude", requestId: await token(page, "ai-coverq"),
    items: [{ q, score: 85, sources: [{ url: "https://example.org/q", quote: q + " (700자)" }] }],
  });
  const submit = async response => {
    if (!await page.isVisible("#ai-coverq-in")) await click("#ai-coverq summary");
    await page.fill("#ai-coverq-in", response);
    await redraw(() => click("#ai-coverq [data-act=bridge-check]"));
  };
  const old = await answer();
  await submit(old);
  const pick = '#ai-coverq [data-ui^="pick."]';
  assert.equal(await page.isDisabled(pick), true);
  await choose("job:jd2");
  assert.equal(await page.inputValue("#ai-coverq-in"), "");
  await submit(old);
  assert.equal(await page.locator(pick).count(), 0);
  assert.match(await page.innerText("#ai-coverq"), /일치하지 않습니다/);
  await redraw(async () => page.fill("#ai-coverq-in", await answer()));
  await redraw(() => click("#ai-coverq [data-act=bridge-check]"));
  assert.equal(await page.isEnabled(pick), true);
  if (!await page.isChecked(pick)) await redraw(() => page.check(pick));
  await redraw(() => click("#ai-coverq [data-act=bridge-apply]"));
  assert.equal(group(await state(), "job:jd1").cover.length, 1);
  assert.equal(group(await state(), "job:jd2").cover[0].q, q);
});
