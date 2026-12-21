import { test } from "node:test";
import assert from "node:assert/strict";
import api from "../web/api/company.mjs";
import { clearDartCache } from "../web/api/_server/dart.mjs";

const origin = "https://personal-note.example";
const endpoint = origin + "/api/company";

function call(data, extra = {}) {
  return api.fetch(new Request(endpoint, {
    method: "POST",
    body: JSON.stringify(data),
    headers: { origin, "X-Job-Note": "1", "Content-Type": "application/json", ...extra },
  }));
}

test("API 키 없이 큐레이션 기업 status, search, lookup 및 별칭 조회", async t => {
  const prev = process.env.DART_API_KEY;
  delete process.env.DART_API_KEY;
  clearDartCache();
  t.after(() => {
    if (prev === undefined) delete process.env.DART_API_KEY;
    else process.env.DART_API_KEY = prev;
    clearDartCache();
  });

  const statusRes = await call({ action: "status" });
  assert.equal(statusRes.status, 200);
  const st = await statusRes.json();
  assert.equal(st.dartEnabled, false);
  assert.ok(st.curatedCount >= 50);

  const searchRes = await call({ action: "search", q: "네이버" });
  assert.equal(searchRes.status, 200);
  const { items } = await searchRes.json();
  assert.ok(items.some(c => c.name === "네이버" && c.source === "curated"));

  const naverRes = await call({ action: "lookup", name: "네이버" });
  assert.equal(naverRes.status, 200);
  const naver = await naverRes.json();
  assert.equal(naver.found, true);
  assert.equal(naver.verified, true);
  assert.equal(naver.name, "네이버");
  assert.deepEqual(naver.sources, ["curated"]);
  assert.ok(naver.facts.length >= 2);

  // 별칭 "토스" -> "비바리퍼블리카"
  const tossRes = await call({ action: "lookup", name: "토스" });
  assert.equal(tossRes.status, 200);
  const toss = await tossRes.json();
  assert.equal(toss.found, true);
  assert.equal(toss.name, "비바리퍼블리카");
  assert.equal(toss.corpCode, "01105677");
});

test("DART_API_KEY 설정 시 company/empSttus/fnlttSinglAcnt 병합 조회", async t => {
  const prev = process.env.DART_API_KEY;
  process.env.DART_API_KEY = "test-dart-key";
  clearDartCache();
  t.after(() => {
    if (prev === undefined) delete process.env.DART_API_KEY;
    else process.env.DART_API_KEY = prev;
    clearDartCache();
  });

  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://opendart.fss.or.kr");
    assert.equal(u.searchParams.get("crtfc_key"), "test-dart-key");
    if (u.pathname.endsWith("/company.json")) {
      return Response.json({
        status: "000",
        corp_name: "네이버",
        corp_cls: "Y",
        ceo_nm: "최수연",
        est_dt: "19990602",
        hm_url: "www.navercorp.com",
        adres: "경기도 성남시 분당구 정자일로 95",
      });
    }
    if (u.pathname.endsWith("/empSttus.json")) {
      return Response.json({
        status: "000",
        list: [{ sm: "2,500" }, { sm: "1,800" }],
      });
    }
    if (u.pathname.endsWith("/fnlttSinglAcnt.json")) {
      return Response.json({
        status: "000",
        list: [
          { account_nm: "매출액", thstrm_amount: "9,670,600,000,000" },
          { account_nm: "영업이익", thstrm_amount: "1,488,800,000,000" },
        ],
      });
    }
    return new Response("", { status: 404 });
  });

  const st = await (await call({ action: "status" })).json();
  assert.equal(st.dartEnabled, true);

  const res = await call({ action: "lookup", name: "네이버" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.found, true);
  assert.equal(body.verified, true);
  assert.deepEqual(body.sources, ["curated", "dart"]);
  assert.ok(body.facts.some(f => f.ais?.includes("dart") && /공시 기업명: 네이버/.test(f.text)));
  assert.ok(body.facts.some(f => f.ais?.includes("dart") && /임직원 수: 약 4,300명/.test(f.text)));
  assert.ok(body.facts.some(f => f.ais?.includes("dart") && /연결 실적: 매출/.test(f.text)));
  assert.ok(body.facts.some(f => f.ais?.includes("curated")));
});
