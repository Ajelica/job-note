import assert from "node:assert/strict";
import { appTest } from "./browser.mjs";

appTest("점검 화면과 같은 사례 실행", async ({ open, page, t }) => {
  await open("dev");
  const cases = await page.evaluate(async () => (await import("/src/views/dev.js")).runAll());
  assert.ok(cases.length >= 122, `기존 검사 122개 이상 필요, 실제 ${cases.length}개`);
  assert.equal(await page.locator("#dev-table tbody tr").count(), cases.length);
  for (const { group, name, ok, expect, got, err } of cases) {
    await t.test(group + " · " + name, () => {
      if (!ok) assert.fail(`기대값 ${JSON.stringify(expect)}\n실제 값 ${err || JSON.stringify(got)}`);
    });
  }
  assert.equal(await page.locator('#dev-table tr[data-ok="0"]').count(), 0);
});
