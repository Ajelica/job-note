import crypto from "node:crypto";
import { searchCards } from "./saramin-data.mjs";

const gateway = "https://playmcp.kakao.com/mcp";
const exchangeUrl = "https://playmcp.kakao.com/api/v1/auths/otts:exchange";
const tokenUrl = "https://playauth.kakao.com/playmcp/oauth2/token";
const revokeUrl = "https://playauth.kakao.com/playmcp/oauth2/revoke";
const clientId = "HElMUWdVoroTsrXxezeTSemg8gXzzCKWARb5MJux8gY";
const protocol = "2025-06-18";
const saramin = /^(?:saramin(?:mcp)?[-_.:]+)?search_saramin_jobs$/i;
const locationTool = /^(?:saramin(?:mcp)?[-_.:]+)?search_location_codes$/i;

const TOOL_CACHE = new Map();
const TOOL_TTL_MS = 10 * 60_000;

export class PlayError extends Error {
  constructor(code, stage = "", upstreamStatus = 0) {
    super(code);
    this.code = code;
    this.stage = stage;
    this.upstreamStatus = upstreamStatus;
  }
}

function validToken(t) {
  return typeof t === "string" && t.length > 0 && t.length <= 3600 && !/[\s\x00-\x1f\x7f]/.test(t);
}

/**
 * Exchanges a 10-minute PlayMCP one-time token for access & refresh tokens.
 */
export async function exchange(code, signal) {
  const res = await fetch(exchangeUrl, {
    method: "POST", redirect: "error", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tokenValue: code }),
  });
  if (res.status === 429) throw new PlayError("busy", "exchange", res.status);
  if (!res.ok) throw new PlayError(res.status >= 500 ? "service" : "code", "exchange", res.status);
  const body = await res.json().catch(() => { throw new PlayError("format", "exchange", res.status); });
  const accessToken = body?.accessToken?.tokenValue || "";
  const refreshToken = body?.refreshToken?.tokenValue || "";
  if (!validToken(accessToken)) throw new PlayError("service", "exchange", res.status);
  return {
    accessToken,
    refreshToken: validToken(refreshToken) ? refreshToken : "",
    accessExpiresAt: body?.accessToken?.expiresAt || "",
    refreshExpiresAt: body?.refreshToken?.expiresAt || "",
  };
}

/**
 * Refreshes an expired PlayMCP access token using Kakao's OAuth2 token endpoint.
 */
export async function refreshSession(refreshToken, signal) {
  if (!validToken(refreshToken)) throw new PlayError("expired", "refresh", 401);
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
  const res = await fetch(tokenUrl, {
    method: "POST", redirect: "error", signal,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new PlayError("expired", "refresh", res.status);
  if (res.status === 429) throw new PlayError("busy", "refresh", res.status);
  if (!res.ok) throw new PlayError("service", "refresh", res.status);
  const body = await res.json().catch(() => { throw new PlayError("format", "refresh", res.status); });
  const accessToken = body?.access_token || "";
  const nextRefresh = body?.refresh_token || refreshToken;
  if (!validToken(accessToken)) throw new PlayError("expired", "refresh", res.status);
  return {
    accessToken,
    refreshToken: validToken(nextRefresh) ? nextRefresh : refreshToken,
    expiresIn: Number(body?.expires_in) || 43200,
  };
}

export async function revokeToken(token, signal) {
  if (!validToken(token)) return;
  try {
    const form = new URLSearchParams({ token, client_id: clientId });
    await fetch(revokeUrl, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
  } catch { /* best-effort revocation */ }
}

async function rpcResult(res, id) {
  const sse = res.headers.get("content-type")?.includes("text/event-stream");
  const reader = res.body?.getReader();
  if (!reader) throw new PlayError("service", "rpc", res.status);
  const decoder = new TextDecoder();
  let raw = "", bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      bytes += value?.byteLength || 0;
      if (bytes > 3000000) throw new PlayError("format", "rpc", res.status);
      raw += decoder.decode(value, { stream: !done });
      if (!sse && done) {
        let msg;
        try { msg = JSON.parse(raw); } catch { throw new PlayError("format", "rpc", res.status); }
        if (msg?.id === id) return msg;
        break;
      }
      if (sse) {
        const parts = raw.split(/\r?\n\r?\n/);
        raw = done ? "" : parts.pop();
        for (const part of parts) {
          const data = part.split(/\r?\n/).filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).trimStart()).join("\n");
          if (!data || data === "[DONE]") continue;
          let msg;
          try { msg = JSON.parse(data); } catch { continue; }
          if (msg?.id === id) return msg;
        }
      }
      if (done) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  throw new PlayError("service", "rpc", res.status);
}

// 도구의 실제 입력 형식을 읽어 검색어와 선택 조건(지역·경력·페이지)을 보낸다.
export function searchArguments(schema = {}, opts = {}) {
  const query = typeof opts === "string" ? { keyword: opts } : (opts || {});
  const keyword = String(query.keyword || "").trim();
  const resolve = node => {
    if (node?.$ref?.startsWith("#/")) {
      node = node.$ref.slice(2).split("/").reduce((s, k) => s?.[k], schema);
    }
    return node?.anyOf?.find(s => s.type !== "null") || node || {};
  };
  const outer = schema.properties || {};
  const nested = !!outer.request;
  const spec = nested ? resolve(outer.request) : schema;
  const props = spec.properties || {};
  const names = Object.keys(props);
  const find = (...options) => options.map(name => names.find(k => k.toLowerCase().replaceAll("_", "") === name)).find(Boolean);
  const key = find("keyword", "keywords", "searchkeyword", "searchkeywords", "query", "searchword", "searchtext", "q", "jobkeyword", "keywordlist")
    || names.find(k => /키워드|검색어/.test(props[k]?.description || "") && /keyword|query|search/i.test(k));
  if (names.length && !key) throw new PlayError("schema", "args");
  const asValue = (k, v) => resolve(props[k]).type === "array" ? [v] : v;
  const args = { [key || "keyword"]: asValue(key, keyword) };
  const size = find("pagesize", "size", "limit", "count", "display", "perpage");
  if (size) {
    const type = resolve(props[size]);
    const n = Math.min(20, type.maximum || 20);
    args[size] = type.type === "string" ? String(n) : n;
  }
  if (query.locationCode) {
    const locKey = find("locmcd", "loccd", "locationcode", "locationcodes", "loccode", "regioncode", "region", "location");
    if (locKey) args[locKey] = asValue(locKey, String(query.locationCode));
  }
  if (query.career) {
    const carKey = find("career", "experience", "experiencelevel", "explevel", "careertype");
    if (carKey) args[carKey] = asValue(carKey, String(query.career));
  }
  const pageKey = find("page", "pageno", "pagenumber", "start", "offset");
  if (pageKey && Number(query.page) > 0) {
    const pType = resolve(props[pageKey]);
    const val = pageKey.toLowerCase() === "start" || pageKey.toLowerCase() === "offset"
      ? Number(query.page) * 20
      : Number(query.page) + (pType.minimum ?? 1);
    args[pageKey] = pType.type === "string" ? String(val) : val;
  }
  for (const name of spec.required || []) {
    if (Object.hasOwn(args, name)) continue;
    const p = resolve(props[name]);
    if (p.default != null) args[name] = p.default;
    else if (/^page(?:no|number|index)?$/i.test(name)) args[name] = p.minimum ?? 1;
    else throw new PlayError("schema", "args");
  }
  return nested ? { request: args } : args;
}

function extractLocationCode(result, query) {
  const q = String(query || "").trim();
  if (/^\d{5,6}$/.test(q)) return q;
  const rows = [];
  function walk(v, depth = 0) {
    if (depth > 7 || !v) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === "object") {
      const code = v.code || v.loc_mcd || v.locMcd || v.locationCode || v.locCode;
      const name = v.name || v.locName || v.locationName || v.label || "";
      if (code && /^\d{5,6}$/.test(String(code))) rows.push({ code: String(code), name: String(name) });
      for (const part of Object.values(v)) walk(part, depth + 1);
      return;
    }
    if (typeof v === "string") {
      const body = v.trim();
      if (/^[{[]/.test(body)) { try { walk(JSON.parse(body), depth + 1); return; } catch {} }
      const m = body.match(/(\d{6})/);
      if (m) rows.push({ code: m[1], name: body });
    }
  }
  walk(result?.structuredContent);
  for (const p of result?.content || []) if (p.type === "text") walk(p.text);
  const exact = rows.find(r => r.name.includes(q));
  return (exact || rows[0])?.code || "";
}

export function clearToolCache() {
  TOOL_CACHE.clear();
}

export async function withSaramin(token, queryInput, signal) {
  const query = typeof queryInput === "string"
    ? { keyword: queryInput }
    : (queryInput || { keyword: "" });
  let session = "", version = "", seq = 0;

  async function call(method, params) {
    const notify = method === "notifications/initialized";
    const id = notify ? undefined : ++seq;
    const headers = {
      Authorization: "Bearer " + token, "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (session) headers["Mcp-Session-Id"] = session;
    if (version) headers["MCP-Protocol-Version"] = version;
    const res = await fetch(gateway, {
      method: "POST", headers, redirect: "error", signal,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (res.status === 401 || res.status === 403) throw new PlayError("expired", method, res.status);
    if (res.status === 429) throw new PlayError("busy", method, res.status);
    if (!res.ok) throw new PlayError("service", method, res.status);
    if (notify) { await res.body?.cancel(); return; }
    session = res.headers.get("mcp-session-id") || session;
    const msg = await rpcResult(res, id);
    if (msg.error || !msg.result || msg.result.isError) {
      throw new PlayError(method === "tools/call" ? "search" : "service", method, res.status);
    }
    return msg.result;
  }

  try {
    const init = await call("initialize", {
      protocolVersion: protocol, capabilities: {}, clientInfo: { name: "job-note", version: "1.0" },
    });
    version = init.protocolVersion || protocol;
    await call("notifications/initialized", {});

    const cacheKey = crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
    let cached = query.keyword ? TOOL_CACHE.get(cacheKey) : null;
    if (!cached || cached.expiresAt <= Date.now()) {
      let cursor;
      let searchTool = null;
      let locTool = null;
      for (let page = 0; page < 10; page++) {
        const list = await call("tools/list", cursor ? { cursor } : {});
        for (const t of list.tools || []) {
          if (!searchTool && saramin.test(t.name)) searchTool = { name: t.name, inputSchema: t.inputSchema || {} };
          if (!locTool && locationTool.test(t.name)) locTool = { name: t.name, inputSchema: t.inputSchema || {} };
        }
        if (searchTool && (locTool || !list.nextCursor)) break;
        if (!list.nextCursor || list.nextCursor === cursor) break;
        cursor = list.nextCursor;
      }
      if (!searchTool) throw new PlayError("missing", "tools/list");
      cached = { searchTool, locTool, expiresAt: Date.now() + TOOL_TTL_MS };
      if (TOOL_CACHE.size >= 200) TOOL_CACHE.clear();
      TOOL_CACHE.set(cacheKey, cached);
    }

    if (!query.keyword) return [];

    let locationCode = query.locationCode || "";
    if (!locationCode && query.location && cached.locTool) {
      try {
        const locProps = cached.locTool.inputSchema?.properties || {};
        const locKey = Object.keys(locProps)[0] || "keyword";
        const locRes = await call("tools/call", { name: cached.locTool.name, arguments: { [locKey]: query.location } });
        locationCode = extractLocationCode(locRes, query.location);
      } catch { /* fallback without location code */ }
    }

    const args = searchArguments(cached.searchTool.inputSchema, { ...query, locationCode });
    const result = await call("tools/call", { name: cached.searchTool.name, arguments: args });
    const cards = searchCards(result);
    if (!cards) throw new PlayError("format", "tools/call");
    return cards;
  } finally {
    if (session) {
      fetch(gateway, {
        method: "DELETE",
        redirect: "error",
        signal: AbortSignal.timeout(2000),
        headers: { Authorization: "Bearer " + token, "Mcp-Session-Id": session },
      }).catch(() => {});
    }
  }
}
