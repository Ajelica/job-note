import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright-core";

const web = fileURLToPath(new URL("../web/", import.meta.url));
const origin = "http://localhost:18797";
let browser;

before(async () => {
  const failures = [];
  for (const channel of ["chrome", "msedge"]) {
    try {
      browser = await chromium.launch({ channel, headless: true });
      return;
    } catch (err) { failures.push(err.message); }
  }
  throw new Error("Chrome 또는 Edge를 실행할 수 없습니다.\n" + failures.join("\n"));
});

after(async () => { await browser?.close(); });

// 실제 브라우저 프로필, 실행 중인 서버, 외부 사이트에 접근하지 않는다.
export function appTest(name, run) {
  test(name, { timeout: 45000 }, async t => {
    const context = await browser.newContext({ locale: "ko-KR", viewport: { width: 1280, height: 720 } });
    t.after(() => context.close());
    context.setDefaultTimeout(6000);
    const errors = [], requests = [];
    context.on("page", page => {
      page.on("pageerror", e => errors.push(e.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const file = resolve(web, "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
      if (url.origin !== origin || !file.startsWith(resolve(web) + sep)) {
        errors.push("예상하지 않은 요청 " + url.pathname);
        return route.abort();
      }
      requests.push(url.pathname);
      return route.fulfill({ path: file });
    });

    const page = await context.newPage();
    const ready = path => page.locator(`#main[data-route="${path}"] h1`).waitFor();
    const open = async (path = "home", { example = false } = {}) => {
      await page.goto(origin + "/" + (example ? "?example=1" : "") + "#/" + path);
      await ready(path);
    };
    const go = async path => {
      await page.evaluate(path => { location.hash = "#/" + path; }, path);
      await ready(path);
    };
    const reload = async path => {
      await page.reload();
      await ready(path);
    };
    const redraw = async fn => {
      const old = await page.locator("#main > *").first().elementHandle();
      await fn();
      await page.waitForFunction(node => !node.isConnected, old);
      await old.dispose();
    };
    const choose = id => redraw(() => page.selectOption("#material-group", id));
    const state = () => page.evaluate(async () => (await import("/src/store.js")).S);
    const click = selector => page.locator(selector).click();
    await run({ t, page, open, go, ready, reload, redraw, choose, state, click, requests });
    assert.deepEqual(errors, [], "브라우저 오류");
  });
}

export const group = (data, id) => data.groups.find(g => g.id === id);
export const raw = page => page.evaluate(() => [
  localStorage.getItem("jobkit.data.v1"), localStorage.getItem("jobkit.me.v1"),
]);

export async function exampleData(page) {
  return page.evaluate(async () => (await import("/src/seed.js")).SAMPLE({ legacy: true }));
}

export async function seed(page, data) {
  await page.evaluate(data => {
    localStorage.setItem("jobkit.data.v1", JSON.stringify(data));
  }, data);
  await page.reload();
  await page.locator("#main[data-route] h1").waitFor();
}

// 비동기 판정은 반환된 Promise가 아니라 그 결과가 true일 때까지 기다린다.
export async function until(page, predicate, label) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (await page.evaluate(predicate)) return;
    await pause(30);
  }
  assert.fail(label + " · 기대값 true, 실제 값 false");
}

export async function saved(page) {
  await until(page, async () => {
    const data = await import("/src/store.js"), me = await import("/src/me.js");
    return !data.dataIsDirty() && !me.meIsDirty();
  }, "저장 완료");
}
