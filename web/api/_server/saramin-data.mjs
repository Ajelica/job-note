// 사람인 검색에 필요한 필드만 고른다. 도구 설명이나 반환된 링크를 실행하지 않는다.
const plain = value => value != null && typeof value === "object" && !Array.isArray(value);
const norm = key => key.toLowerCase().replace(/[_\s-]/g, "");

export function classifyCareer(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (/무관/.test(t)) return "any";
  if (/신입/.test(t) && !/경력/.test(t)) return "new";
  if (/경력/.test(t)) return /신입/.test(t) ? "any" : "experienced";
  return "";
}

export function classifyEducation(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (/무관/.test(t)) return "any";
  if (/석사|박사|대학원/.test(t)) return "master";
  if (/대졸|학사|4년/.test(t)) return "bachelor";
  if (/초대졸|전문학사|2,3년|2년/.test(t)) return "associate";
  if (/고졸/.test(t)) return "highschool";
  return "";
}

function field(row, names) {
  if (!plain(row)) return "";
  const fields = new Map(Object.entries(row).map(([k, v]) => [norm(k), v]));
  for (const name of names) {
    let v = fields.get(norm(name));
    if (plain(v)) v = v.name ?? v.text ?? v.value ?? v.label ?? v.detail?.name;
    if (Array.isArray(v)) v = v.slice(0, 8).map(i => plain(i) ? i.name : i).filter(i => typeof i === "string").join(", ");
    if (typeof v !== "string" && typeof v !== "number") continue;
    const text = String(v).replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 500);
  }
  return "";
}

function deadline(text) {
  if (/^\d{10}(?:\d{3})?$/.test(text)) {
    const raw = Number(text);
    const ms = text.length === 10 ? raw * 1000 : raw;
    if (ms >= 1_000_000_000_000 && ms <= 4_102_444_800_000) {
      const date = new Date(ms + 9 * 3600000);
      return date.toISOString().slice(0, 10);
    }
  }
  return text.replace(/^(\d{4})(\d{2})(\d{2})(?:\d{6})?$/, "$1-$2-$3")
    .replace(/^(\d{4}-\d{2}-\d{2})[T ].*$/, "$1").slice(0, 60);
}

function card(row) {
  const read = (...names) => field(row, names) || field(row.position, names);
  const title = read("title", "recTitle", "jobTitle", "recruitTitle", "postingTitle", "recruitmentTitle", "공고명", "공고제목", "채용공고명", "제목");
  if (!title) return null;
  const company = read("companyName", "company", "compName", "corpName", "companyNm", "회사명", "기업명", "회사");
  let id = read("recIdx", "recId", "recruitIdx", "recruitId", "jobId", "postingId", "공고번호");
  const link = read("url", "recUrl", "jobUrl", "recruitUrl", "link", "postingUrl", "detailUrl", "공고링크", "공고URL", "링크");
  if (link) {
    try {
      const url = new URL(link, "https://www.saramin.co.kr/");
      if (!/^https?:$/.test(url.protocol) || !/(^|\.)saramin\.co\.kr$/.test(url.hostname)) return null;
      const linked = url.searchParams.get("rec_idx") || url.searchParams.get("recIdx");
      if (id && linked && id !== linked) return null;
      id ||= linked;
    } catch { return null; }
  }
  if (!id && company) id = read("id");
  if (!/^\d{5,10}$/.test(id)) return null;
  return {
    recIdx: id, title: title.slice(0, 180), company: company.slice(0, 90),
    location: read("location", "locationName", "workLocation", "workArea", "locName", "region", "근무지역", "근무지", "지역").slice(0, 120),
    career: read("career", "experience", "experienceLevel", "careerName", "careerText", "경력", "경력조건").slice(0, 80),
    education: read("education", "educationLevel", "requiredEducationLevel", "학력").slice(0, 80),
    employmentType: read("employmentType", "jobType", "workType", "고용형태", "근무형태").slice(0, 60),
    salary: read("salary", "salaryText", "급여", "연봉").slice(0, 60),
    deadlineText: deadline(read("deadlineText", "deadline", "expirationDate", "expirationTimestamp",
      "endDate", "closingDate", "closeDate", "expiryDate", "마감일", "마감", "접수마감일")),
  };
}

/**
 * Normalizes a job object from Saramin's official Open API (oapi.saramin.co.kr).
 */
export function normalizeOpenApiJob(job) {
  if (!plain(job)) return null;
  const id = String(job.id || "").replace(/\D/g, "");
  if (!/^\d{5,10}$/.test(id)) return null;
  const pos = plain(job.position) ? job.position : {};
  const title = String(pos.title || "").replace(/\s+/g, " ").trim().slice(0, 180);
  if (!title) return null;
  const companyName = String(job.company?.detail?.name || job.company?.name || "").replace(/\s+/g, " ").trim().slice(0, 90);
  const loc = String(pos.location?.name || "").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().slice(0, 120);
  const exp = String(pos["experience-level"]?.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const edu = String(pos["required-education-level"]?.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const emp = String(pos["job-type"]?.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const sal = String(job.salary?.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const closeName = String(job["close-type"]?.name || "").trim();
  const expTs = job["expiration-timestamp"] ? String(job["expiration-timestamp"]).trim() : "";
  let deadlineText = "";
  if (closeName && /채용시|상시/.test(closeName)) deadlineText = closeName;
  else if (expTs) deadlineText = deadline(expTs);
  else deadlineText = closeName;

  return {
    recIdx: id,
    title,
    company: companyName,
    location: loc,
    career: exp,
    education: edu,
    employmentType: emp,
    salary: sal,
    deadlineText: deadlineText.slice(0, 60),
    active: job.active !== 0 && job.active !== "0",
    keywords: String(job.keyword || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 12),
  };
}

// MCP는 구조화된 결과와 TextContent(JSON, 텍스트)를 함께 보낼 수 있다.
export function searchCards(result) {
  const rows = new Map();
  let empty = false;
  function visit(value, depth = 0) {
    if (depth > 9 || rows.size >= 30) return;
    if (Array.isArray(value)) {
      if (!value.length && depth <= 1) empty = true;
      for (const part of value.slice(0, 100)) visit(part, depth + 1);
    } else if (plain(value)) {
      const job = card(value);
      if (job) { if (!rows.has(job.recIdx)) rows.set(job.recIdx, job); return; }
      for (const [key, part] of Object.entries(value)) {
        if (/^(total|totalCount|count|totalElements)$/i.test(key) && (part === 0 || part === "0")) empty = true;
        if (/^(items|jobs|results|recruits|postings|list|data|content)$/i.test(key) && Array.isArray(part) && !part.length) empty = true;
        if (typeof part === "object" || /^(text|content|result|data|message)$/i.test(key)) visit(part, depth + 1);
      }
    } else if (typeof value === "string") {
      const body = value.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "");
      if (/^[{[]/.test(body)) {
        try { visit(JSON.parse(body), depth + 1); return; } catch { /* 일반 텍스트 */ }
      }
      if (/(?:공고|결과).{0,20}(?:없|0건)|no (?:jobs|results|postings)/i.test(body)) empty = true;
      for (const block of body.split(/\n\s*\n|\n(?=\s*(?:#{1,4}\s+|\d+[.)]\s+))/).slice(0, 60)) {
        const obj = {};
        for (const line of block.split("\n")) {
          const pair = line.replace(/\*/g, "").match(/^\s*[-•]?\s*([\w가-힣 ]{1,24})\s*[:：]\s*(.+)$/);
          if (pair) obj[pair[1].trim()] = pair[2].trim();
        }
        const md = block.match(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/);
        const href = block.match(/https?:\/\/[^\s)<>]+rec_idx=\d+[^\s)<>]*/)?.[0];
        if (href) obj.url = href;
        if (md && md[2] === href && !/^(링크|보기|원문|상세|공고 보기)$/.test(md[1])) obj.recTitle = md[1];
        const parsed = card(obj);
        if (parsed && !rows.has(parsed.recIdx)) rows.set(parsed.recIdx, parsed);
      }
    }
  }
  visit(result.structuredContent);
  for (const part of result.content || []) if (part.type === "text") visit(part.text);
  if (!rows.size && !empty) return null;
  return [...rows.values()].slice(0, 30);
}
