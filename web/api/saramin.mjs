import { exchange, refreshSession, revokeToken, withSaramin, PlayError } from "./_server/playmcp.mjs";
import { hasOpenApi, searchOpenApi } from "./_server/saramin-open.mjs";
import { fetchSaraminDetail, refreshSaraminDeadlines } from "./_server/saramin-detail.mjs";
import { verifyPostJson, readJsonBody, checkRateLimit, cookieName, readCookie, buildCookie, logApiError } from "./_server/http.mjs";

const ACCESS_MAX_AGE = 43200;     // 12 hours
const REFRESH_MAX_AGE = 2592000;  // 30 days

// 요청별로 분리한다. 이 앱의 공통 계정이나 서버에 저장하는 인증 정보는 없다.
export default {
  async fetch(request) {
    const started = Date.now();
    const url = new URL(request.url);
    const secure = url.protocol === "https:";
    const atName = cookieName("jn-saramin", secure);
    const rtName = cookieName("jn-saramin-rt", secure);

    function reply(body, status = 200, cookies) {
      const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      if (cookies) {
        if (cookies.access !== undefined) {
          headers.append("Set-Cookie", buildCookie(atName, cookies.access, { secure, path: "/api/saramin", maxAge: ACCESS_MAX_AGE }));
        }
        if (cookies.refresh !== undefined) {
          headers.append("Set-Cookie", buildCookie(rtName, cookies.refresh, { secure, path: "/api/saramin", maxAge: REFRESH_MAX_AGE }));
        }
      }
      return Response.json(body, { status, headers });
    }

    const guard = verifyPostJson(request, url);
    if (!guard.ok) return reply({ error: guard.error }, guard.status);

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return reply({ error: parsed.error }, parsed.status);

    const data = parsed.data;
    const action = data?.action;
    const token = readCookie(request, atName);
    const refreshToken = readCookie(request, rtName);

    const openApi = hasOpenApi();
    const playmcp = Boolean(token || refreshToken);
    const defaultProvider = openApi ? "openapi" : playmcp ? "playmcp" : "none";

    if (action === "status") {
      return reply({
        connected: playmcp,
        providers: { openApi, playmcp, detail: true },
        defaultProvider,
      });
    }

    if (action === "disconnect") {
      if (token || refreshToken) await revokeToken(refreshToken || token, AbortSignal.timeout(2000));
      return reply({ connected: false }, 200, { access: "", refresh: "" });
    }

    const rate = checkRateLimit(request, { bucket: `saramin:${action || "unknown"}`, limit: 30, windowMs: 60_000 });
    if (!rate.ok) {
      const res = reply({ error: "busy" }, 429);
      res.headers.set("Retry-After", String(rate.retryAfter));
      return res;
    }

    const signal = AbortSignal.timeout(22000);
    try {
      if (action === "connect") {
        if (typeof data.code !== "string" || !/^[a-zA-Z0-9._~+/=-]{6,4096}$/.test(data.code)) {
          return reply({ error: "code" }, 400);
        }
        const pair = await exchange(data.code, signal);
        await withSaramin(pair.accessToken, "", signal);
        return reply({ connected: true }, 200, {
          access: pair.accessToken,
          refresh: pair.refreshToken,
        });
      }

      if (action === "detail") {
        const recIdx = String(data.recIdx || "").trim();
        if (!/^\d{5,10}$/.test(recIdx)) return reply({ error: "input" }, 400);
        const detail = await fetchSaraminDetail(recIdx, signal);
        return reply({ detail });
      }

      if (action === "refresh") {
        const recIds = Array.isArray(data.recIds) ? data.recIds : [];
        if (!recIds.length || recIds.length > 10) return reply({ error: "input" }, 400);
        const items = await refreshSaraminDeadlines(recIds, signal);
        return reply({ items });
      }

      if (action !== "search" || typeof data.keyword !== "string" ||
          !data.keyword.trim() || data.keyword.length > 100) {
        return reply({ error: "input" }, 400);
      }

      const keyword = data.keyword.trim();
      const provider = data.provider === "playmcp" || data.provider === "openapi" ? data.provider : "auto";
      if (provider === "openapi" || (provider === "auto" && openApi)) {
        const result = await searchOpenApi({
          keyword,
          location: data.location || "",
          career: data.career || "",
          jobType: data.jobType || "",
          sort: data.sort || "pd",
          page: data.page || 0,
        }, signal);
        return reply(result);
      }

      let curToken = token;
      let nextCookies;
      if (!curToken && refreshToken) {
        const renewed = await refreshSession(refreshToken, signal);
        curToken = renewed.accessToken;
        nextCookies = { access: renewed.accessToken, refresh: renewed.refreshToken };
      }
      if (!curToken) return reply({ error: "expired" }, 401);

      const query = {
        keyword,
        location: typeof data.location === "string" ? data.location.trim().slice(0, 30) : "",
        career: typeof data.career === "string" ? data.career.trim().slice(0, 20) : "",
        page: Number(data.page) || 0,
      };

      try {
        const items = await withSaramin(curToken, query, signal);
        return reply({ items, source: "playmcp", page: query.page, hasMore: items.length >= 20 }, 200, nextCookies);
      } catch (e) {
        if (e instanceof PlayError && e.code === "expired" && refreshToken) {
          const renewed = await refreshSession(refreshToken, signal);
          const items = await withSaramin(renewed.accessToken, query, signal);
          return reply(
            { items, source: "playmcp", page: query.page, hasMore: items.length >= 20 },
            200,
            { access: renewed.accessToken, refresh: renewed.refreshToken }
          );
        }
        throw e;
      }
    } catch (e) {
      const error = e instanceof PlayError ? e.code
        : e?.code === "service" ? "service"
        : signal.aborted ? "timeout" : "service";
      const status = error === "expired" ? 401 : error === "busy" ? 429 : error === "code" ? 400 : 502;
      logApiError({
        route: "/api/saramin",
        action: String(action || ""),
        stage: e instanceof PlayError ? e.stage : (e?.stage || ""),
        code: error,
        status,
        ms: Date.now() - started,
        detail: e instanceof PlayError && e.upstreamStatus ? `upstream=${e.upstreamStatus}` : (e?.message || ""),
      });
      if (error === "expired") return reply({ error }, 401, { access: "", refresh: "" });
      return reply({ error }, status);
    }
  },
};
