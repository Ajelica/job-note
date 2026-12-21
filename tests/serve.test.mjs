import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createNoteServer } from "../web/serve.mjs";
import saramin from "../web/api/saramin.mjs";

function rawRequest(port, { method = "GET", path = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test("로컬 서버 Host 검증, 경로 허용 목록, 보안 헤더, API 라우팅, 복수 Set-Cookie 및 500 복구", async t => {
  const srv = createNoteServer();
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  t.after(() => new Promise(r => srv.close(r)));
  const { port } = srv.address();
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;

  // a) 잘못된 Host 헤더 -> 403
  const badHost = await rawRequest(port, { path: "/", headers: { Host: `evil.example:${port}` } });
  assert.equal(badHost.status, 403);

  // b) 경로 이탈 및 내부 파일 차단 -> 404
  for (const blocked of [
    "/../package.json",
    "/src/../../package.json",
    "/api/_server/playmcp.mjs",
    "/serve.mjs",
    "/vercel.json",
  ]) {
    const res = await rawRequest(port, { path: blocked, headers: { Host: host } });
    assert.equal(res.status, 404, `expected 404 for ${blocked}`);
  }

  // c) 허용된 정적 경로 -> 200 + CSP / X-Frame-Options / X-Content-Type-Options
  for (const okPath of ["/", "/robots.txt", "/favicon.ico", "/src/main.js"]) {
    const res = await rawRequest(port, { path: okPath, headers: { Host: host } });
    assert.equal(res.status, 200, `expected 200 for ${okPath}`);
    assert.match(res.headers["content-security-policy"] || "", /default-src 'self'/);
    assert.equal(res.headers["x-frame-options"], "DENY");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
  }

  // d) /api/saramin > 8KB -> 413; 정상 status -> 200; /api/company status -> 200
  const jsonHeaders = { Host: host, Origin: origin, "X-Job-Note": "1", "Content-Type": "application/json" };
  const tooBig = await rawRequest(port, {
    method: "POST",
    path: "/api/saramin",
    headers: jsonHeaders,
    body: JSON.stringify({ action: "search", keyword: "a".repeat(9000) }),
  });
  assert.equal(tooBig.status, 413);

  const sStatus = await rawRequest(port, {
    method: "POST",
    path: "/api/saramin",
    headers: jsonHeaders,
    body: JSON.stringify({ action: "status" }),
  });
  assert.equal(sStatus.status, 200);
  assert.equal(typeof JSON.parse(sStatus.text).connected, "boolean");

  const cStatus = await rawRequest(port, {
    method: "POST",
    path: "/api/company",
    headers: jsonHeaders,
    body: JSON.stringify({ action: "status" }),
  });
  assert.equal(cStatus.status, 200);
  assert.ok(JSON.parse(cStatus.text).curatedCount >= 50);

  // e) 복수 Set-Cookie 헤더 유지 및 핸들러 예외 시 500 반환 후 서버 유지
  {
    const stub = t.mock.method(saramin, "fetch", async () => {
      const h = new Headers({ "Content-Type": "application/json" });
      h.append("Set-Cookie", "a=1; Path=/api/saramin; HttpOnly");
      h.append("Set-Cookie", "b=2; Path=/api/saramin; HttpOnly");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
    });
    const multi = await rawRequest(port, {
      method: "POST",
      path: "/api/saramin",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "status" }),
    });
    stub.mock.restore();
    assert.equal(multi.status, 200);
    assert.ok(Array.isArray(multi.headers["set-cookie"]));
    assert.equal(multi.headers["set-cookie"].length, 2);
    assert.match(multi.headers["set-cookie"][0], /^a=1;/);
    assert.match(multi.headers["set-cookie"][1], /^b=2;/);
  }

  {
    const errLog = t.mock.method(console, "error", () => {});
    const boom = t.mock.method(saramin, "fetch", async () => { throw new Error("boom"); });
    const crashed = await rawRequest(port, {
      method: "POST",
      path: "/api/saramin",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "status" }),
    });
    boom.mock.restore();
    errLog.mock.restore();
    assert.equal(crashed.status, 500);
    // 서버는 죽지 않고 후속 요청을 정상 처리한다.
    const alive = await rawRequest(port, { path: "/", headers: { Host: host } });
    assert.equal(alive.status, 200);
  }
});
