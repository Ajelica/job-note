import zlib from "node:zlib";

const DART_BASE = "https://opendart.fss.or.kr/api";
const CORP_TTL_MS = 24 * 3600_000;
const PROFILE_TTL_MS = 24 * 3600_000;
const MAX_CORPCODE_BYTES = 30 * 1024 * 1024;

let CORP_CACHE = { expiresAt: 0, list: [] };
const PROFILE_CACHE = new Map();

export function hasDartKey() {
  return Boolean(process.env.DART_API_KEY?.trim());
}

export function clearDartCache() {
  CORP_CACHE = { expiresAt: 0, list: [] };
  PROFILE_CACHE.clear();
}

function inflateFirstZipEntry(buf) {
  const bytes = Buffer.from(buf);
  const sig = bytes.readUInt32LE(0);
  if (sig !== 0x04034b50) throw new Error("not_zip");
  const method = bytes.readUInt16LE(8);
  const nameLen = bytes.readUInt16LE(26);
  const extraLen = bytes.readUInt16LE(28);
  const compSize = bytes.readUInt32LE(18);
  const start = 30 + nameLen + extraLen;
  const end = compSize > 0 ? start + compSize : bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), start);
  const slice = bytes.subarray(start, end > start ? end : bytes.length);
  if (method === 0) return slice.subarray(0, MAX_CORPCODE_BYTES).toString("utf8");
  if (method === 8) {
    const out = zlib.inflateRawSync(slice, { maxOutputLength: MAX_CORPCODE_BYTES });
    return out.toString("utf8");
  }
  throw new Error("unsupported_zip_method");
}

function parseCorpCodeXml(xml) {
  const list = [];
  const blockRe = /<list>([\s\S]*?)<\/list>/g;
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    const b = m[1];
    const corpCode = b.match(/<corp_code>(\d{8})<\/corp_code>/)?.[1] || "";
    const corpName = b.match(/<corp_name>([^<]+)<\/corp_name>/)?.[1]?.trim() || "";
    const stockCode = b.match(/<stock_code>([^<]*)<\/stock_code>/)?.[1]?.trim() || "";
    if (corpCode && corpName) list.push({ corpCode, corpName, stockCode });
  }
  return list;
}

async function loadCorpCodes(apiKey, signal) {
  if (CORP_CACHE.expiresAt > Date.now() && CORP_CACHE.list.length) return CORP_CACHE.list;
  const url = `${DART_BASE}/corpCode.xml?crtfc_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { method: "GET", redirect: "error", signal });
  if (!res.ok) throw new Error(`dart_corpcode_${res.status}`);
  const arr = await res.arrayBuffer();
  const xml = inflateFirstZipEntry(arr);
  const list = parseCorpCodeXml(xml);
  CORP_CACHE = { expiresAt: Date.now() + CORP_TTL_MS, list };
  return list;
}

export async function searchDartCorps(query, limit = 8, signal) {
  const apiKey = process.env.DART_API_KEY?.trim() || "";
  if (!apiKey) return [];
  const q = String(query || "").trim().toLowerCase().replace(/\(주\)|㈜|주식회사/g, "").replace(/\s+/g, "");
  if (!q) return [];
  const list = await loadCorpCodes(apiKey, signal);
  const hits = [];
  for (const c of list) {
    const normName = c.corpName.toLowerCase().replace(/\(주\)|㈜|주식회사/g, "").replace(/\s+/g, "");
    if (normName === q) hits.push({ rank: 100, c });
    else if (normName.startsWith(q)) hits.push({ rank: 80, c });
    else if (normName.includes(q)) hits.push({ rank: 60, c });
  }
  hits.sort((a, b) => b.rank - a.rank || (b.c.stockCode ? 1 : 0) - (a.c.stockCode ? 1 : 0));
  return hits.slice(0, limit).map(({ c }) => ({
    corpCode: c.corpCode,
    name: c.corpName,
    industry: c.stockCode ? `상장사 (${c.stockCode})` : "공시 법인",
    tier: c.stockCode ? "상장법인" : "외감/공시법인",
    homepage: "",
    careersUrl: "",
    source: "dart",
  }));
}

async function dartJson(path, params, signal) {
  const url = new URL(`${DART_BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.href, { method: "GET", redirect: "error", signal });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.status === "000" ? data : null;
}

function formatWon(amountStr) {
  const n = Number(String(amountStr || "").replace(/,/g, ""));
  if (!Number.isFinite(n) || n === 0) return "";
  const jo = Math.floor(Math.abs(n) / 1e12);
  const eok = Math.round((Math.abs(n) % 1e12) / 1e8);
  const sign = n < 0 ? "-" : "";
  if (jo >= 1) return `${sign}${jo}조 ${eok ? `${eok.toLocaleString()}억` : ""}원`.trim();
  if (Math.abs(n) >= 1e8) return `${sign}${Math.round(Math.abs(n) / 1e8).toLocaleString()}억 원`;
  return `${sign}${Math.round(Math.abs(n) / 1e4).toLocaleString()}만 원`;
}

export async function fetchDartProfile(corpCode, signal) {
  const apiKey = process.env.DART_API_KEY?.trim() || "";
  if (!apiKey || !/^\d{8}$/.test(String(corpCode || ""))) return null;
  const hit = PROFILE_CACHE.get(corpCode);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const y = new Date().getFullYear() - 1;
  const [comp, emp1, emp2, fin1, fin2] = await Promise.all([
    dartJson("company.json", { crtfc_key: apiKey, corp_code: corpCode }, signal),
    dartJson("empSttus.json", { crtfc_key: apiKey, corp_code: corpCode, bsns_year: String(y), reprt_code: "11011" }, signal),
    dartJson("empSttus.json", { crtfc_key: apiKey, corp_code: corpCode, bsns_year: String(y - 1), reprt_code: "11011" }, signal),
    dartJson("fnlttSinglAcnt.json", { crtfc_key: apiKey, corp_code: corpCode, bsns_year: String(y), reprt_code: "11011", fs_div: "CFS" }, signal),
    dartJson("fnlttSinglAcnt.json", { crtfc_key: apiKey, corp_code: corpCode, bsns_year: String(y - 1), reprt_code: "11011", fs_div: "CFS" }, signal),
  ]);
  if (!comp) return null;

  const today = new Date().toISOString().slice(0, 10);
  const dartUrl = `https://dart.fss.or.kr/dsab007/main.do?option=corp&textCrpNm=${encodeURIComponent(comp.corp_name)}`;
  const hmUrl = comp.hm_url ? (/^https?:\/\//i.test(comp.hm_url) ? comp.hm_url : `https://${comp.hm_url}`) : "";
  const facts = [];

  const clsMap = { Y: "유가증권(코스피)", K: "코스닥", N: "코넥스", E: "기타법인" };
  const est = comp.est_dt && /^\d{8}$/.test(comp.est_dt) ? `${comp.est_dt.slice(0, 4)}-${comp.est_dt.slice(4, 6)}-${comp.est_dt.slice(6, 8)}` : "";
  facts.push({
    kind: "규모",
    text: `공시 기업명: ${comp.corp_name} (${clsMap[comp.corp_cls] || "법인"}${comp.ceo_nm ? `, 대표 ${comp.ceo_nm}` : ""}${est ? `, 설립 ${est}` : ""})`,
    date: "", url: dartUrl, quote: `${comp.corp_name} DART 기업개황 공시`, ais: ["dart"], cross: true, score: 90,
  });

  if (hmUrl) {
    facts.push({
      kind: "기타", text: `공식 홈페이지: ${hmUrl}${comp.adres ? ` · 본사 ${comp.adres}` : ""}`,
      date: "", url: hmUrl, quote: `${comp.corp_name} 공식 홈페이지`, ais: ["dart"], cross: true, score: 85,
    });
  }

  const empList = emp1?.list || emp2?.list || [];
  const empYear = emp1?.list ? y : y - 1;
  let totalEmp = 0;
  for (const row of empList) {
    const sm = Number(String(row.sm || "").replace(/,/g, ""));
    if (Number.isFinite(sm)) totalEmp += sm;
  }
  if (totalEmp > 0) {
    facts.push({
      kind: "규모",
      text: `임직원 수: 약 ${totalEmp.toLocaleString()}명 (${empYear}년 사업보고서 기준)`,
      date: "", url: dartUrl, quote: `${comp.corp_name} ${empYear}년 직원 현황 공시`, ais: ["dart"], cross: true, score: 88,
    });
  }

  const finList = fin1?.list || fin2?.list || [];
  const finYear = fin1?.list ? y : y - 1;
  const rev = finList.find(r => /^(매출액|영업수익)$/.test(String(r.account_nm || "").trim()));
  const op = finList.find(r => /^영업이익/.test(String(r.account_nm || "").trim()));
  if (rev?.thstrm_amount) {
    const revStr = formatWon(rev.thstrm_amount);
    const opStr = op?.thstrm_amount ? formatWon(op.thstrm_amount) : "";
    facts.push({
      kind: "사업",
      text: `${finYear}년 연결 실적: 매출 ${revStr}${opStr ? `, 영업이익 ${opStr}` : ""}`,
      date: "", url: dartUrl, quote: `${comp.corp_name} ${finYear}년 재무제표 공시`, ais: ["dart"], cross: true, score: 90,
    });
  }

  const out = { corpCode, name: comp.corp_name, homepage: hmUrl, facts, asOf: today };
  if (PROFILE_CACHE.size >= 200) PROFILE_CACHE.clear();
  PROFILE_CACHE.set(corpCode, { expiresAt: Date.now() + PROFILE_TTL_MS, value: out });
  return out;
}
