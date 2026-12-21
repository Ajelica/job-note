import { getCuratedCount, searchCompanies, findCompany, toCompanyFacts } from "./_server/company-db.mjs";
import { hasDartKey, searchDartCorps, fetchDartProfile } from "./_server/dart.mjs";
import { verifyPostJson, readJsonBody, checkRateLimit, logApiError } from "./_server/http.mjs";

export default {
  async fetch(request) {
    const started = Date.now();
    const url = new URL(request.url);
    const reply = (body, status = 200) => Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });

    const guard = verifyPostJson(request, url);
    if (!guard.ok) return reply({ error: guard.error }, guard.status);

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return reply({ error: parsed.error }, parsed.status);

    const data = parsed.data || {};
    const action = data.action;

    if (action === "status") {
      return reply({ dartEnabled: hasDartKey(), curatedCount: getCuratedCount() });
    }

    const rate = checkRateLimit(request, { bucket: `company:${action || "unknown"}`, limit: 40, windowMs: 60_000 });
    if (!rate.ok) {
      const res = reply({ error: "busy" }, 429);
      res.headers.set("Retry-After", String(rate.retryAfter));
      return res;
    }

    const signal = AbortSignal.timeout(15000);
    try {
      if (action === "search") {
        const q = typeof data.q === "string" ? data.q.trim().slice(0, 80) : "";
        const curated = searchCompanies(q, 10).map(c => ({
          corpCode: c.corpCode,
          name: c.name,
          industry: c.industry,
          tier: c.tier,
          homepage: c.homepage,
          careersUrl: c.careersUrl,
          source: "curated",
        }));
        if (!q || !hasDartKey()) return reply({ items: curated });
        const dartHits = await searchDartCorps(q, 8, signal).catch(() => []);
        const seen = new Set(curated.map(x => x.corpCode));
        const merged = [...curated, ...dartHits.filter(x => !seen.has(x.corpCode))].slice(0, 12);
        return reply({ items: merged });
      }

      if (action === "lookup") {
        const name = typeof data.name === "string" ? data.name.trim().slice(0, 80) : "";
        const corpCodeInput = typeof data.corpCode === "string" ? data.corpCode.trim() : "";
        if (!name && !/^\d{8}$/.test(corpCodeInput)) return reply({ error: "input" }, 400);

        const curated = findCompany(corpCodeInput || name);
        const base = curated ? toCompanyFacts(curated) : {
          corpCode: corpCodeInput, name, homepage: "", careersUrl: "", summary: "", facts: [], asOf: new Date().toISOString().slice(0, 10),
        };

        let corpCode = base.corpCode;
        if (!corpCode && hasDartKey() && name) {
          const hits = await searchDartCorps(name, 1, signal).catch(() => []);
          corpCode = hits[0]?.corpCode || "";
        }

        const dart = corpCode && hasDartKey() ? await fetchDartProfile(corpCode, signal).catch(() => null) : null;
        if (!curated && !dart) return reply({ found: false, verified: false, sources: [], facts: [] });

        const facts = [...(dart?.facts || []), ...base.facts];
        const sources = [...(curated ? ["curated"] : []), ...(dart ? ["dart"] : [])];
        return reply({
          found: true,
          verified: true,
          corpCode: dart?.corpCode || base.corpCode,
          name: base.name || dart?.name || name,
          homepage: base.homepage || dart?.homepage || "",
          careersUrl: base.careersUrl || "",
          summary: base.summary || (dart?.facts?.[0]?.text || ""),
          facts,
          asOf: dart?.asOf || base.asOf,
          sources,
        });
      }

      return reply({ error: "input" }, 400);
    } catch (e) {
      logApiError({
        route: "/api/company",
        action: String(action || ""),
        stage: "company",
        code: "service",
        status: 502,
        ms: Date.now() - started,
        detail: e?.message || "",
      });
      return reply({ error: "service" }, 502);
    }
  },
};
