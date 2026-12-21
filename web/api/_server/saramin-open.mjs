import { normalizeOpenApiJob } from "./saramin-data.mjs";
import { PlayError } from "./playmcp.mjs";

const OPEN_API_URL = "https://oapi.saramin.co.kr/job-search";
const CACHE = new Map();
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE = 200;

export const LOC_CODES = {
  "": "",
  "전국": "",
  "서울": "101000",
  "경기": "102000",
  "인천": "108000",
  "부산": "106000",
  "대구": "104000",
  "대전": "105000",
  "광주": "103000",
  "울산": "107000",
  "세종": "118000",
};

export const SORT_OPTIONS = new Set(["pd", "rc", "da", "ud"]);
export const JOB_TYPES = new Set(["", "1", "2", "4"]);

export function hasOpenApi() {
  return Boolean(process.env.SARAMIN_ACCESS_KEY?.trim());
}

export function clearOpenApiCache() {
  CACHE.clear();
}

export async function searchOpenApi({
  keyword = "",
  location = "",
  career = "",
  jobType = "",
  sort = "pd",
  page = 0,
  count = 20,
} = {}, signal) {
  const accessKey = process.env.SARAMIN_ACCESS_KEY?.trim() || "";
  if (!accessKey) throw new PlayError("missing", "openapi");

  const kw = String(keyword || "").trim();
  const locCode = LOC_CODES[String(location || "").trim()] ?? (/^\d{6}$/.test(String(location || "").trim()) ? String(location).trim() : "");
  const pageNum = Math.max(0, Math.min(20, Math.floor(Number(page) || 0)));
  const pageSize = Math.max(1, Math.min(20, Math.floor(Number(count) || 20)));
  const sortCode = SORT_OPTIONS.has(sort) ? sort : "pd";
  const typeCode = JOB_TYPES.has(String(jobType || "")) ? String(jobType || "") : "";
  const careerWord = career === "신입" ? "신입" : career === "경력" ? "경력" : "";
  const queryKeywords = [kw, careerWord].filter(Boolean).join(" ").trim();
  if (!queryKeywords) throw new PlayError("input", "openapi");

  const cacheKey = JSON.stringify([queryKeywords, locCode, typeCode, sortCode, pageNum, pageSize]);
  const hit = CACHE.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }

  const url = new URL(OPEN_API_URL);
  url.searchParams.set("access-key", accessKey);
  url.searchParams.set("keywords", queryKeywords);
  if (locCode) url.searchParams.set("loc_mcd", locCode);
  if (typeCode) url.searchParams.set("job_type", typeCode);
  url.searchParams.set("sort", sortCode);
  url.searchParams.set("start", String(pageNum));
  url.searchParams.set("count", String(pageSize));

  const res = await fetch(url.href, {
    method: "GET",
    redirect: "error",
    signal,
    headers: { Accept: "application/json" },
  });
  if (res.status === 429) throw new PlayError("busy", "openapi", res.status);
  if (res.status === 401 || res.status === 403) throw new PlayError("service", "openapi", res.status);
  if (!res.ok) throw new PlayError("service", "openapi", res.status);

  const body = await res.json().catch(() => { throw new PlayError("format", "openapi", res.status); });
  if (body?.code && body.code !== 0) {
    throw new PlayError(body.code === 4 ? "busy" : "service", "openapi", res.status);
  }
  const root = body?.["job-search"];
  if (!root || typeof root !== "object") throw new PlayError("format", "openapi", res.status);

  const rawList = Array.isArray(root.jobs?.job) ? root.jobs.job : (root.jobs?.job ? [root.jobs.job] : []);
  const items = rawList.map(normalizeOpenApiJob).filter(Boolean);
  const total = Number(root.total) || items.length;
  const hasMore = (pageNum + 1) * pageSize < total && items.length >= pageSize;
  const out = {
    items,
    total,
    page: pageNum,
    hasMore,
    source: "openapi",
    attribution: "사람인 제공",
  };

  if (CACHE.size >= MAX_CACHE) CACHE.clear();
  CACHE.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: out });
  return out;
}
