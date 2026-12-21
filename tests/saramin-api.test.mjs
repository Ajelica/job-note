import { test } from "node:test";
import assert from "node:assert/strict";
import api from "../web/api/saramin.mjs";
import { searchArguments, clearToolCache } from "../web/api/_server/playmcp.mjs";
import { searchCards } from "../web/api/_server/saramin-data.mjs";
import { clearOpenApiCache } from "../web/api/_server/saramin-open.mjs";
import { clearDetailCache } from "../web/api/_server/saramin-detail.mjs";

const origin = "https://personal-note.example";
const endpoint = origin + "/api/saramin";
const code = "test-ott-only";
const session = "test-access-session";
const refresh = "test-refresh-session";

function call(data, cookie = "", extra = {}) {
  return api.fetch(new Request(endpoint, {
    method: "POST", body: JSON.stringify(data),
    headers: { origin, "X-Job-Note": "1", "Content-Type": "application/json", cookie, ...extra },
  }));
}

function cookiePair(response) {
  return response.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
}

const tool = {
  name: "SaraminMcp-search_saramin_jobs",
  inputSchema: { type: "object", properties: { request: { type: "object", properties: {
    keywords: { type: "array", items: { type: "string" } }, pageSize: { type: "integer", maximum: 15 },
  } } } },
};

function fixture(t, mode = "") {
  clearToolCache();
  clearOpenApiCache();
  clearDetailCache();
  const prevOpen = process.env.SARAMIN_ACCESS_KEY;
  const prevSecret = process.env.SESSION_SECRET;
  delete process.env.SARAMIN_ACCESS_KEY;
  delete process.env.SESSION_SECRET;
  t.after(() => {
    if (prevOpen === undefined) delete process.env.SARAMIN_ACCESS_KEY;
    else process.env.SARAMIN_ACCESS_KEY = prevOpen;
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    clearToolCache();
    clearOpenApiCache();
    clearDetailCache();
  });

  const log = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    assert.equal(opts.redirect, "error");
    if (opts.method === "DELETE") {
      log.push({ url, method: "DELETE", headers: opts.headers });
      return new Response(null, { status: 204 });
    }
    if (url === "https://playauth.kakao.com/playmcp/oauth2/revoke") {
      log.push({ url, body: opts.body, headers: opts.headers });
      return new Response(null, { status: 200 });
    }
    const body = typeof opts.body === "string" && opts.body.startsWith("{") ? JSON.parse(opts.body) : opts.body;
    log.push({ url, body, headers: opts.headers });
    if (url === "https://playmcp.kakao.com/api/v1/auths/otts:exchange") {
      assert.deepEqual(body, { tokenValue: code });
      if (mode === "code") return new Response("private error", { status: 400 });
      if (mode === "oversized-token") {
        return Response.json({ accessToken: { tokenValue: "a+".repeat(1500) }, refreshToken: { tokenValue: refresh } });
      }
      return Response.json({ accessToken: { tokenValue: session }, refreshToken: { tokenValue: refresh } });
    }
    assert.equal(url, "https://playmcp.kakao.com/mcp");
    assert.equal(opts.headers.Authorization, "Bearer " + session);
    if (mode === "expired") return new Response("", { status: 401 });
    if (mode === "busy") return new Response("", { status: 429 });
    const { id, method } = body;
    const rpc = result => Response.json({ jsonrpc: "2.0", id, result }, { headers: { "Mcp-Session-Id": "test-mcp-session" } });
    if (method === "initialize") return rpc({ protocolVersion: "2025-06-18" });
    assert.equal(opts.headers["Mcp-Session-Id"], "test-mcp-session");
    if (method === "notifications/initialized") {
      assert.equal(id, undefined);
      return new Response(null, { status: 202 });
    }
    if (method === "tools/list") {
      if (!body.params.cursor) return rpc({ tools: [{ name: "Other-search_saramin_jobs" }], nextCursor: "2" });
      return rpc({ tools: mode === "missing" ? [] : [tool] });
    }
    assert.equal(method, "tools/call");
    assert.deepEqual(body.params, { name: tool.name, arguments: { request: { keywords: ["개발"], pageSize: 15 } } });
    const result = { content: [{ type: "text", text: JSON.stringify({ jobs: [
      { rec_idx: "51515151", title: "앱 개발", companyName: "테스트", internal: "never forward" },
    ] }) }] };
    const packet = "event: message\r\ndata: " + JSON.stringify({ jsonrpc: "2.0", id, result }) + "\r\n\r\n";
    const data = new TextEncoder().encode(packet);
    return new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode(": ping\n\ndata: {\"method\":\"notifications/message\"}\n\n"));
      c.enqueue(data.slice(0, -21)); c.enqueue(data.slice(-21));
      // 메시지가 도착한 뒤에도 스트림은 열려 있을 수 있다.
    } }), { headers: { "Content-Type": "text/event-stream" } });
  });
  return log;
}

test("PlayMCP 일회용 코드와 세션 분리, 검색 도구만 호출, SSE 처리", async t => {
  const log = fixture(t);
  const first = await call({ action: "connect", code });
  assert.deepEqual(await first.json(), { connected: true });
  assert.equal(first.status, 200);
  const setCookies = first.headers.getSetCookie();
  assert.equal(setCookies.length, 2);
  assert.match(setCookies[0], /^__Secure-jn-saramin=.*HttpOnly; SameSite=Strict; Secure; Max-Age=43200$/);
  assert.match(setCookies[1], /^__Secure-jn-saramin-rt=.*HttpOnly; SameSite=Strict; Secure; Max-Age=2592000$/);
  assert.doesNotMatch(setCookies.join("; "), /test-ott-only/);
  assert.match(first.headers.get("cache-control"), /no-store/);
  const cookie = cookiePair(first);
  const st0 = await (await call({ action: "status" })).json();
  assert.equal(st0.connected, false);
  assert.equal(st0.defaultProvider, "none");
  const st1 = await (await call({ action: "status" }, cookie)).json();
  assert.equal(st1.connected, true);
  assert.equal(st1.defaultProvider, "playmcp");
  const found = await call({ action: "search", keyword: " 개발 ", resume: "private", name: "other" }, cookie);
  assert.equal(found.status, 200);
  const json = await found.json();
  assert.equal(json.items[0].title, "앱 개발");
  assert.equal(json.source, "playmcp");
  assert.doesNotMatch(JSON.stringify(json), /test-access|never forward/);
  assert.equal(log.filter(r => r.body?.method === "tools/call").length, 1);
  assert.doesNotMatch(JSON.stringify(log), /private/);
  const disconnected = await call({ action: "disconnect" }, cookie);
  const cleared = disconnected.headers.getSetCookie();
  assert.equal(cleared.length, 2);
  for (const c of cleared) assert.match(c, /Max-Age=0/);
});

test("다른 출처 요청과 임의 명령, 인증 없는 검색은 외부 전송 전에 차단", async t => {
  const log = fixture(t);
  assert.equal((await api.fetch(new Request(endpoint))).status, 405);
  assert.equal((await call({ action: "connect", code }, "", { origin: "https://untrusted.example" })).status, 403);
  assert.equal((await call({ action: "tools/call" })).status, 400);
  assert.equal((await call({ action: "connect", code: "bad code" })).status, 400);
  assert.equal((await call({ action: "search", keyword: " " })).status, 400);
  assert.equal((await call({ action: "search", keyword: "개발" })).status, 401);
  assert.deepEqual(log, []);
});

for (const error of ["missing", "expired", "busy", "code"]) {
  test("PlayMCP 오류 응답에 인증 정보 제외 · " + error, async t => {
    fixture(t, error);
    const logged = [];
    t.mock.method(console, "error", msg => logged.push(String(msg)));
    const response = await call({ action: "connect", code });
    assert.deepEqual(await response.json(), { error });
    assert.doesNotMatch(response.headers.get("set-cookie") || "", /test-access/);
    assert.ok(logged.length >= 1);
    const joined = logged.join("\n");
    assert.doesNotMatch(joined, /test-ott-only|test-access-session|test-refresh-session/);
    const rec = JSON.parse(logged[0]);
    assert.equal(rec.route, "/api/saramin");
    assert.equal(rec.code, error);
  });
}

test("Saramin Open API 검색, 정규화, 15분 캐시 및 출처 표기", async t => {
  clearOpenApiCache();
  const prev = process.env.SARAMIN_ACCESS_KEY;
  process.env.SARAMIN_ACCESS_KEY = "test-saramin-key";
  t.after(() => {
    if (prev === undefined) delete process.env.SARAMIN_ACCESS_KEY;
    else process.env.SARAMIN_ACCESS_KEY = prev;
    clearOpenApiCache();
  });

  let fetchCalls = 0;
  let capturedUrl = null;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    fetchCalls += 1;
    capturedUrl = new URL(url);
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    return Response.json({
      "job-search": {
        total: "25",
        jobs: {
          job: [
            {
              id: "54926770",
              active: 1,
              company: { detail: { name: "네이버" } },
              position: {
                title: "백엔드 신입 개발자",
                location: { name: "서울 &gt; 강남구" },
                "experience-level": { name: "신입" },
                "required-education-level": { name: "대학교졸업(4년)" },
                "job-type": { name: "정규직" },
              },
              salary: { name: "회사내규에 따름" },
              "close-type": { name: "접수마감일" },
              "expiration-timestamp": "1800000000",
              keyword: "Java, Spring, SQL",
            },
          ],
        },
      },
    });
  });

  const statusRes = await (await call({ action: "status" })).json();
  assert.equal(statusRes.providers.openApi, true);
  assert.equal(statusRes.defaultProvider, "openapi");

  const reqBody = { action: "search", keyword: "백엔드", location: "서울", career: "신입", jobType: "1", sort: "pd", page: 0 };
  const first = await call(reqBody);
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.source, "openapi");
  assert.equal(body.attribution, "사람인 제공");
  assert.equal(body.total, 25);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].recIdx, "54926770");
  assert.equal(body.items[0].company, "네이버");
  assert.equal(body.items[0].location, "서울 > 강남구");
  assert.deepEqual(body.items[0].keywords, ["Java", "Spring", "SQL"]);
  assert.equal(capturedUrl.origin + capturedUrl.pathname, "https://oapi.saramin.co.kr/job-search");
  assert.equal(capturedUrl.searchParams.get("access-key"), "test-saramin-key");
  assert.equal(capturedUrl.searchParams.get("keywords"), "백엔드 신입");
  assert.equal(capturedUrl.searchParams.get("loc_mcd"), "101000");
  assert.equal(capturedUrl.searchParams.get("job_type"), "1");
  assert.equal(capturedUrl.searchParams.get("sort"), "pd");

  // 15분 캐시 히트: 동일 요청은 외부 fetch를 다시 호출하지 않는다.
  const second = await call(reqBody);
  assert.equal(second.status, 200);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(await second.json(), body);
});

test("PlayMCP 401 만료 시 refresh_token 자동 갱신 후 재시도 성공 및 쿠키 갱신", async t => {
  clearToolCache();
  const prevOpen = process.env.SARAMIN_ACCESS_KEY;
  delete process.env.SARAMIN_ACCESS_KEY;
  t.after(() => {
    if (prevOpen === undefined) delete process.env.SARAMIN_ACCESS_KEY;
    else process.env.SARAMIN_ACCESS_KEY = prevOpen;
    clearToolCache();
  });

  let mcpAttempts = 0;
  let refreshCalled = false;
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    if (opts.method === "DELETE") return new Response(null, { status: 204 });
    if (url === "https://playauth.kakao.com/playmcp/oauth2/token") {
      refreshCalled = true;
      const params = new URLSearchParams(opts.body);
      assert.equal(params.get("grant_type"), "refresh_token");
      assert.equal(params.get("refresh_token"), "old-rt-token");
      assert.ok(params.get("client_id"));
      return Response.json({
        access_token: "renewed-at-token",
        refresh_token: "renewed-rt-token",
        expires_in: 43200,
      });
    }
    assert.equal(url, "https://playmcp.kakao.com/mcp");
    if (opts.headers.Authorization === "Bearer expired-at-token") {
      mcpAttempts += 1;
      return new Response("", { status: 401 });
    }
    assert.equal(opts.headers.Authorization, "Bearer renewed-at-token");
    const { id, method } = JSON.parse(opts.body);
    const rpc = result => Response.json({ jsonrpc: "2.0", id, result }, { headers: { "Mcp-Session-Id": "refreshed-sess" } });
    if (method === "initialize") return rpc({ protocolVersion: "2025-06-18" });
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    if (method === "tools/list") return rpc({ tools: [tool] });
    return rpc({ content: [{ type: "text", text: JSON.stringify({ jobs: [
      { rec_idx: "61616161", title: "백엔드 개발", companyName: "카카오" },
    ] }) }] });
  });

  const cookie = "__Secure-jn-saramin=expired-at-token; __Secure-jn-saramin-rt=old-rt-token";
  const res = await call({ action: "search", keyword: "개발" }, cookie);
  assert.equal(res.status, 200);
  assert.equal(mcpAttempts, 1);
  assert.equal(refreshCalled, true);
  const data = await res.json();
  assert.equal(data.items[0].recIdx, "61616161");
  const cookies = res.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.match(cookies[0], /^__Secure-jn-saramin=renewed-at-token;/);
  assert.match(cookies[1], /^__Secure-jn-saramin-rt=renewed-rt-token;/);
});

test("detail 공고 본문 파싱, 이미지 전용 감지, SSRF 차단 및 refresh 배치 갱신", async t => {
  clearDetailCache();
  t.after(() => clearDetailCache());

  let fetchCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    fetchCalls += 1;
    if (url.includes("view?rec_idx=51515151")) {
      return new Response(`<html><head>
        <meta property="og:title" content="[네이버] 백엔드 개발자 - 사람인">
        <meta property="og:description" content="네이버, 경력: 신입, 학력: 대졸, 마감일: 2027-05-01">
      </head><body></body></html>`);
    }
    if (url.includes("view-detail?rec_idx=51515151")) {
      return new Response(`<div class="user_content">
        <p>[주요업무]</p><p>- 대규모 API 서버 설계</p><p>- 검색 파이프라인 개선</p>
        <p>[자격요건]</p><p>- Java 및 Spring 경험</p>
        <p>[우대사항]</p><p>- 분산 시스템 이해</p>
      </div>`);
    }
    if (url.includes("view?rec_idx=51515152")) {
      return new Response(`<html><head>
        <meta property="og:title" content="[카카오] 서비스 기획 - 사람인">
        <meta property="og:description" content="카카오, 경력: 무관, 마감일: 2027-06-15">
      </head><body>마감된 공고입니다</body></html>`);
    }
    if (url.includes("view-detail?rec_idx=51515152")) {
      return new Response(`<div class="user_content"><img class="contentsImage" src="https://pds.saramin.co.kr/a.png"></div>`);
    }
    return new Response("not found", { status: 404 });
  });

  // SSRF / 비숫자 recIdx는 외부 fetch 전에 400 차단
  for (const bad of ["../etc/passwd", "https://evil.example/?rec_idx=123456", "123", "51515151&x=1"]) {
    const res = await call({ action: "detail", recIdx: bad });
    assert.equal(res.status, 400);
  }
  assert.equal(fetchCalls, 0);

  // 텍스트 공고 파싱
  const textRes = await call({ action: "detail", recIdx: "51515151" });
  assert.equal(textRes.status, 200);
  const { detail } = await textRes.json();
  assert.equal(detail.company, "네이버");
  assert.equal(detail.title, "백엔드 개발자");
  assert.equal(detail.deadlineIso, "2027-05-01");
  assert.equal(detail.isImageOnly, false);
  assert.deepEqual(detail.duties, ["대규모 API 서버 설계", "검색 파이프라인 개선"]);
  assert.deepEqual(detail.requirements.must, ["Java 및 Spring 경험"]);
  assert.deepEqual(detail.requirements.prefer, ["분산 시스템 이해"]);

  // 이미지 전용 공고 감지
  const imgRes = await call({ action: "detail", recIdx: "51515152" });
  assert.equal(imgRes.status, 200);
  const imgData = await imgRes.json();
  assert.equal(imgData.detail.isImageOnly, true);

  // refresh 배치 마감일 갱신
  const refRes = await call({ action: "refresh", recIds: ["51515151", "51515152"] });
  assert.equal(refRes.status, 200);
  const refBody = await refRes.json();
  assert.equal(refBody.items.length, 2);
  assert.equal(refBody.items[0].deadlineIso, "2027-05-01");
  assert.equal(refBody.items[0].expired, false);
  assert.equal(refBody.items[1].deadlineIso, "2027-06-15");
  assert.equal(refBody.items[1].expired, true);
});

test("보안·신뢰성: 청크 >8KB 차단, 3800B 초과 쿠키 차단, SESSION_SECRET 암호화·변조 거부", async t => {
  // 1) Content-Length 없는 스트리밍 청크 본문 > 8192B -> 413
  const bigStream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('{"action":"search","keyword":"'));
      c.enqueue(new TextEncoder().encode("a".repeat(9000)));
      c.enqueue(new TextEncoder().encode('"}'));
      c.close();
    },
  });
  const bigRes = await api.fetch(new Request(endpoint, {
    method: "POST",
    headers: { origin, "X-Job-Note": "1", "Content-Type": "application/json" },
    body: bigStream,
    duplex: "half",
  }));
  assert.equal(bigRes.status, 413);

  // 2) URL 인코딩 후 3800B 초과 쿠키 -> 502 service, Set-Cookie 미발행
  fixture(t, "oversized-token");
  t.mock.method(console, "error", () => {});
  const hugeRes = await call({ action: "connect", code });
  assert.equal(hugeRes.status, 502);
  assert.deepEqual(await hugeRes.json(), { error: "service" });
  assert.equal(hugeRes.headers.getSetCookie().length, 0);

  // 3) SESSION_SECRET 설정 시 AES-256-GCM 암호화 왕복 + 변조 거부
  fixture(t);
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";
  const encRes = await call({ action: "connect", code });
  assert.equal(encRes.status, 200);
  const encCookies = encRes.headers.getSetCookie();
  assert.match(encCookies[0], /^__Secure-jn-saramin=v1\./);
  assert.doesNotMatch(encCookies.join("; "), /test-access-session|test-refresh-session/);
  const pair = cookiePair(encRes);
  assert.equal((await (await call({ action: "status" }, pair)).json()).connected, true);
  // 암호문 끝 글자 변조 -> 복호화 실패 -> 미연결 처리
  const tampered = encCookies[0].split(";")[0].slice(0, -2) + "XX";
  assert.equal((await (await call({ action: "status" }, tampered)).json()).connected, false);
});

test("검색 조건은 도구가 정한 필드명과 형식에 맞추고 빈 스키마에 request 래핑 금지", () => {
  assert.deepEqual(searchArguments({ properties: { request: { $ref: "#/$defs/Query" } }, $defs: {
    Query: { properties: { searchKeyword: { type: "string" }, page: { minimum: 0 } }, required: ["page"] },
  } }, "Java"), { request: { searchKeyword: "Java", page: 0 } });
  assert.deepEqual(searchArguments({}, "Java"), { keyword: "Java" });
  assert.deepEqual(searchArguments({ properties: { keyword: { type: "string" } } }, "Java"), { keyword: "Java" });
  assert.throws(() => searchArguments({ properties: { email: {} } }, "x"), /schema/);
});

test("공고 번호 중복 제거, 외부 주소와 번호 불일치 제외, 빈 결과와 형식 오류 구별", () => {
  const one = { recIdx: "51234567", title: "서버", company: "검색", deadline: "20271231" };
  const list = searchCards({
    structuredContent: { data: { jobs: [one, { ...one, recIdx: 123456, url: "https://saramin.co.kr.evil.example/?rec_idx=123456" },
      { ...one, recIdx: 222222, url: "https://www.saramin.co.kr/?rec_idx=333333" }] } },
    content: [{ type: "text", text: JSON.stringify([one]) },
      { type: "text", text: "공고명: 기획\n회사명: 회사\n링크: https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=87654321" }],
  });
  assert.deepEqual(list.map(i => i.recIdx), ["51234567", "87654321"]);
  assert.equal(list[0].deadlineText, "2027-12-31");
  assert.deepEqual(searchCards({ structuredContent: { jobs: [] } }), []);
  assert.equal(searchCards({ content: [{ type: "text", text: "알 수 없는 응답" }] }), null);
});
