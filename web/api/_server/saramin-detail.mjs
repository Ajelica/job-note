import { PlayError } from "./playmcp.mjs";

const DETAIL_CACHE = new Map();
const CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE = 100;
const MAX_HTML_BYTES = 1_048_576;

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml",
  "Accept-Language": "ko-KR,ko;q=0.9",
};

function decodeEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

async function fetchHtml(url, signal, stage) {
  const res = await fetch(url, { method: "GET", redirect: "error", signal, headers: HEADERS });
  if (res.status === 429) throw new PlayError("busy", stage, res.status);
  if (!res.ok) throw new PlayError("service", stage, res.status);
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_HTML_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf8");
}

function metaContent(html, prop) {
  const re1 = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${prop}["']`, "i");
  const m = html.match(re1) || html.match(re2);
  return decodeEntities(m ? m[1] : "").trim();
}

function parseOgMeta(html) {
  const ogTitle = metaContent(html, "og:title");
  const ogDesc = metaContent(html, "og:description");
  let company = "", title = "";
  const titleMatch = ogTitle.match(/^\[([^\]]+)\]\s*(.+?)(?:\s*-\s*사람인)?$/);
  if (titleMatch) {
    company = titleMatch[1].trim();
    title = titleMatch[2].trim();
  } else {
    title = ogTitle.replace(/\s*-\s*사람인$/, "").trim();
  }
  const tokens = ogDesc.split(",").map(s => s.trim()).filter(Boolean);
  if (!company && tokens[0]) company = tokens[0];
  let career = "", education = "", salaryText = "", deadlineText = "", deadlineIso = "", homepageUrl = "";
  for (const tok of tokens) {
    if (tok.startsWith("경력:")) career = tok.slice(3).trim();
    else if (tok.startsWith("학력:")) education = tok.slice(3).trim();
    else if (tok.startsWith("연봉:")) salaryText = tok.slice(3).trim();
    else if (tok.startsWith("마감일:")) {
      deadlineText = tok.slice(4).trim();
      const iso = deadlineText.match(/\d{4}-\d{2}-\d{2}/);
      if (iso) deadlineIso = iso[0];
    } else if (tok.startsWith("홈페이지:")) {
      homepageUrl = tok.slice(5).trim();
    }
  }
  const expired = /마감된\s*공고|접수가\s*마감|채용이\s*마감/.test(html);
  return { company, title, career, education, salaryText, deadlineText, deadlineIso, homepageUrl, expired };
}

function htmlToLines(html) {
  const body = html.match(/<div[^>]+class=["'][^"']*user_content[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?:<\/body>|<script|$)/i)?.[1] || html;
  const text = decodeEntities(
    body
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n")
      .replace(/<td[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  );
  return text.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function splitSections(lines) {
  const duties = [], must = [], prefer = [], process = [], locations = [];
  let bucket = "";
  for (const line of lines) {
    if (/^(?:\[?\s*(?:주요업무|담당업무|업무내용|직무내용)\s*\]?[:：]?)$/i.test(line)) { bucket = "duties"; continue; }
    if (/^(?:\[?\s*(?:자격요건|지원자격|필수자격|필수요건|지원조건)\s*\]?[:：]?)$/i.test(line)) { bucket = "must"; continue; }
    if (/^(?:\[?\s*(?:우대사항|우대조건|우대요건)\s*\]?[:：]?)$/i.test(line)) { bucket = "prefer"; continue; }
    if (/^(?:\[?\s*(?:전형절차|채용절차|전형방법|진행절차)\s*\]?[:：]?)$/i.test(line)) { bucket = "process"; continue; }
    if (/^(?:\[?\s*(?:근무지|근무지역|근무위치|근무장소)\s*\]?[:：]?)$/i.test(line)) { bucket = "loc"; continue; }
    if (/^(?:\[?\s*(?:복리후생|혜택|근무조건|접수방법|유의사항|기타사항)\s*\]?[:：]?)$/i.test(line)) { bucket = ""; continue; }

    const inline = line.match(/^[-•*]?\s*(주요업무|담당업무|자격요건|지원자격|우대사항|우대조건|전형절차|채용절차|근무지|근무지역)\s*[:：]\s*(.+)$/);
    const clean = (inline ? inline[2] : line).replace(/^[-•*·▪▸▶]\s*/, "").trim();
    if (!clean || clean.length < 2) continue;
    const target = inline
      ? (/업무/.test(inline[1]) ? "duties" : /자격/.test(inline[1]) ? "must" : /우대/.test(inline[1]) ? "prefer" : /절차/.test(inline[1]) ? "process" : "loc")
      : bucket;
    if (target === "duties" && duties.length < 20) duties.push(clean.slice(0, 160));
    else if (target === "must" && must.length < 20) must.push(clean.slice(0, 160));
    else if (target === "prefer" && prefer.length < 20) prefer.push(clean.slice(0, 160));
    else if (target === "process" && process.length < 10) process.push(clean.slice(0, 100));
    else if (target === "loc" && locations.length < 5) locations.push(clean.slice(0, 80));
  }
  return { duties, requirements: { must, prefer }, process, locations };
}

export function clearDetailCache() {
  DETAIL_CACHE.clear();
}

export async function fetchSaraminDetail(recIdx, signal) {
  const id = String(recIdx || "").trim();
  if (!/^\d{5,10}$/.test(id)) throw new PlayError("input", "detail");
  const hit = DETAIL_CACHE.get(id);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const viewUrl = `https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=${id}`;
  const detailUrl = `https://www.saramin.co.kr/zf_user/jobs/relay/view-detail?rec_idx=${id}&rec_seq=0`;

  const [viewHtml, detailHtml] = await Promise.all([
    fetchHtml(viewUrl, signal, "detail-view"),
    fetchHtml(detailUrl, signal, "detail-body").catch(() => ""),
  ]);

  const meta = parseOgMeta(viewHtml);
  const lines = detailHtml ? htmlToLines(detailHtml) : [];
  const rawText = lines.join("\n").slice(0, 15000);
  const hasContentsImage = /<img[^>]+contentsImage|pds\.saramin\.co\.kr/i.test(detailHtml);
  const isImageOnly = hasContentsImage && rawText.replace(/\s+/g, "").length < 80;
  const sections = splitSections(lines);

  const out = {
    recIdx: id,
    url: viewUrl,
    ...meta,
    ...sections,
    rawText,
    isImageOnly,
  };
  if (DETAIL_CACHE.size >= MAX_CACHE) DETAIL_CACHE.clear();
  DETAIL_CACHE.set(id, { expiresAt: Date.now() + CACHE_TTL_MS, value: out });
  return out;
}

export async function refreshSaraminDeadlines(recIds, signal) {
  const ids = [...new Set((Array.isArray(recIds) ? recIds : []).map(x => String(x || "").trim()).filter(x => /^\d{5,10}$/.test(x)))].slice(0, 10);
  const out = [];
  for (let i = 0; i < ids.length; i += 3) {
    const batch = ids.slice(i, i + 3);
    const results = await Promise.all(batch.map(async (id) => {
      try {
        const html = await fetchHtml(`https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=${id}`, signal, "refresh");
        const meta = parseOgMeta(html);
        return {
          recIdx: id,
          ok: true,
          deadlineIso: meta.deadlineIso,
          deadlineText: meta.deadlineText,
          expired: meta.expired,
          title: meta.title,
          company: meta.company,
        };
      } catch (e) {
        return { recIdx: id, ok: false, error: e instanceof PlayError ? e.code : "service" };
      }
    }));
    out.push(...results);
  }
  return out;
}
