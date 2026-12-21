// PowerShell과 같은 주소에서 정적 파일과 API를 함께 제공한다.
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extname, resolve, sep } from "node:path";
import saramin from "./api/saramin.mjs";
import company from "./api/company.mjs";

const root = fileURLToPath(new URL("./", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".pdf": "application/pdf",
  ".wasm": "application/wasm",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const apiRoutes = {
  "/api/saramin": saramin,
  "/api/company": company,
};

export function createNoteServer() {
  return createServer(async (req, res) => {
    const stop = status => {
      if (res.writableEnded) return;
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    const port = req.socket?.address()?.port;
    if (!port) return stop(400);
    const host = req.headers.host;
    if (host !== "localhost:" + port && host !== "127.0.0.1:" + port) return stop(403);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, "http://" + host);
      if (url.origin !== "http://" + host) return stop(400);
      if (Object.hasOwn(apiRoutes, url.pathname)) {
        if (req.method !== "POST") return stop(405);
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > 8192) return stop(413);
          chunks.push(c);
        }
        const out = await apiRoutes[url.pathname].fetch(new Request(url, {
          method: "POST", headers: req.headers, body: Buffer.concat(chunks),
        }));
        for (const [k, v] of out.headers.entries()) {
          if (k.toLowerCase() !== "set-cookie") res.setHeader(k, v);
        }
        const cookies = out.headers.getSetCookie?.() || [];
        if (cookies.length) res.setHeader("Set-Cookie", cookies);
        res.writeHead(out.status);
        res.end(await out.text());
        return;
      }
      if (!["GET", "HEAD"].includes(req.method)) return stop(405);
      const path = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      if (!/^\/(index\.html$|public-data\.js$|robots\.txt$|favicon\.ico$|(?:src|styles|vendor|assets)\/)/.test(path)
        || path.includes("\\") || path.split("/").some(part => part === "..")) return stop(404);
      const file = resolve(root, "." + path);
      if (!file.startsWith(resolve(root) + sep)) return stop(403);
      const info = await stat(file);
      if (!info.isFile()) return stop(404);
      res.writeHead(200, {
        "Content-Type": types[extname(file)] || "application/octet-stream",
        "Content-Length": info.size, "Cache-Control": "no-cache",
      });
      if (req.method === "HEAD") res.end();
      else createReadStream(file).on("error", () => res.destroy()).pipe(res);
    } catch (e) {
      if (e?.code === "ENOENT") return stop(404);
      if (e instanceof URIError) return stop(400);
      console.error(JSON.stringify({
        level: "error",
        ts: new Date().toISOString(),
        route: String(req.url || "").slice(0, 120),
        code: e?.code || e?.name || "error",
      }));
      stop(500);
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.argv[2] || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("포트 번호를 확인해 주세요.");
  const server = createNoteServer();
  server.once("error", () => { console.error("포트 " + port + "을 열 수 없습니다."); process.exitCode = 1; });
  server.listen(port, "127.0.0.1", () => console.log("READY"));
}
