/* ============================================================
   jobs/link.js — 공고 링크 읽기
   ------------------------------------------------------------
   [이건 겉치레가 아니라 저장형 XSS 경계입니다]
   여기서 통과한 주소는 나중에 <a href> 로 그려집니다.
   http(s) 만 받고 javascript: · data: · file: · blob: 은 거부합니다.
   그릴 때도 safeHref() 로 한 번 더 검사합니다.

   [호스트 비교는 접미사 일치]
   includes 로 비교하면 saramin.co.kr.evil.com 이 사람인이 됩니다.
   h === d || h.endsWith("." + d) 로만 맞춥니다.

   [key]
   `${site}:${id}` — 쿼리를 뺀 값이라 같은 공고를 어디서 복사해 와도 하나로 모입니다.
   ============================================================ */

export const SITES = [
  { site: "saramin",   label: "사람인",   hosts: ["saramin.co.kr"] },
  { site: "jobkorea",  label: "잡코리아", hosts: ["jobkorea.co.kr"] },
  { site: "wanted",    label: "원티드",   hosts: ["wanted.co.kr"] },
  { site: "linkedin",  label: "링크드인", hosts: ["linkedin.com"] },
  { site: "jobplanet", label: "잡플래닛", hosts: ["jobplanet.co.kr"] },
  { site: "incruit",   label: "인크루트", hosts: ["incruit.com"] },
  { site: "catch",     label: "캐치",     hosts: ["catch.co.kr"] },
  { site: "worknet",   label: "고용24",   hosts: ["work24.go.kr", "work.go.kr"] },
];

const TRACKING = /^(utm_.*|t_ref|t_ref_content|t_ref_area|view_type|ref|referer|trk|trackingId|refId|gclid|fbclid)$/i;

/** 문자열 해시 (id 가 없는 주소의 key 용) */
export function djb2(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

export const hostMatches = (h, d) => h === d || h.endsWith(`.${d}`);

/** 그릴 때 쓰는 마지막 관문. 통과 못 하면 null → 링크 없이 글자로만 */
export function safeHref(url) {
  try {
    const u = new URL(String(url || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch (e) {
    return null;
  }
}

/**
 * 붙여넣은 글자에서 첫 주소를 뽑습니다.
 * 모바일 앱 공유 문구("[사람인] 네이버 채용 https://…")도 처리합니다.
 * @returns {{url:string, fromText:boolean}|null}
 */
export function pickUrl(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  if (/^https?:\/\/\S+$/i.test(s)) return { url: s, fromText: false };
  const m = s.match(/https?:\/\/[^\s<>"'`]+/i);
  if (m) return { url: m[0].replace(/[)\].,>]+$/, ""), fromText: true };
  /* 앞에 프로토콜 없이 붙여넣은 경우 */
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(s)) return { url: `https://${s}`, fromText: false };
  return null;
}

/**
 * @returns {{ok:true, ref:JobLinkRef, fromText:boolean} | {ok:false, code:string, msg:string}}
 * JobLinkRef { site, siteLabel, id, idKind, canonicalUrl, raw, key, isSearchPage, confidence, warn? }
 */
export function parseJobLink(input) {
  const raw = String(input || "").trim();
  if (!raw) return { ok: false, code: "EMPTY", msg: "주소를 붙여넣어 주세요." };

  if (/^\s*(javascript|data|file|blob|vbscript):/i.test(raw)) {
    return { ok: false, code: "BAD_SCHEME", msg: "http:// 나 https:// 로 시작하는 공고 주소만 받습니다." };
  }

  const picked = pickUrl(raw);
  if (!picked) return { ok: false, code: "NO_URL", msg: "주소를 찾지 못했습니다. 공고 페이지의 주소창에서 복사해 주세요." };

  let u;
  try { u = new URL(picked.url); } catch (e) {
    return { ok: false, code: "BAD_URL", msg: "주소 모양이 아닙니다." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, code: "BAD_SCHEME", msg: "http:// 나 https:// 로 시작하는 공고 주소만 받습니다." };
  }
  if (u.username || u.password) {
    return { ok: false, code: "BAD_URL", msg: "주소에 로그인 정보가 들어 있습니다. 공고 주소만 붙여넣어 주세요." };
  }

  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  const def = SITES.find((s) => s.hosts.some((d) => hostMatches(h, d)));
  const q = u.searchParams;
  let id = null;
  let idKind = "";
  let warn = "";
  let confidence = 0.95;

  switch (def && def.site) {
    case "saramin":
      id = q.get("rec_idx");
      if (!id) { const m = u.href.match(/\brec_idx[=/](\d{5,10})/); if (m) id = m[1]; }
      idKind = "rec_idx";
      break;
    case "jobkorea": {
      const m = u.pathname.match(/\/Recruit\/GI_Read\/(\d{5,9})/i);
      if (m) id = m[1];
      idKind = "GI_No";
      break;
    }
    case "wanted": {
      const m = u.pathname.match(/\/wd\/(\d{3,9})/);
      if (m) id = m[1];
      idKind = "wd";
      break;
    }
    case "linkedin": {
      const m = u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,12})/);
      if (m) id = m[1];
      else if (q.get("currentJobId") && /^\d{6,12}$/.test(q.get("currentJobId"))) {
        id = q.get("currentJobId");
        warn = "목록 화면 주소입니다. 공고 번호는 찾았지만, 공고를 눌러 연 뒤의 주소가 더 확실합니다.";
        confidence = 0.7;
      }
      idKind = "jobId";
      break;
    }
    case "jobplanet": {
      const m = u.pathname.match(/\/job_postings\/(\d+)/);
      if (m) id = m[1];
      idKind = "job_posting";
      break;
    }
    case "incruit":
      id = q.get("job");
      idKind = "job";
      break;
    case "catch": {
      const m = u.pathname.match(/\/NCS\/RecruitInfoDetails\/(\d+)/i);
      if (m) id = m[1];
      idKind = "recruit";
      break;
    }
    case "worknet":
      id = q.get("wantedAuthNo");
      idKind = "wantedAuthNo";
      break;
    default:
      break;
  }
  if (id && !/^[A-Za-z0-9_-]{1,40}$/.test(id)) id = null;

  /* 추적 파라미터를 떼고 다시 조립 */
  const clean = new URL(u.origin + u.pathname);
  for (const [k, v] of q) if (!TRACKING.test(k)) clean.searchParams.append(k, v);
  const canonicalUrl = clean.href;

  const site = def ? def.site : "other";
  const siteLabel = def ? def.label : h.replace(/^www\./, "");
  const isSearchPage = !id && /(search|list|joblist|wdlist|jobs\/collections|zf_user\/search)/i.test(u.pathname + u.search);
  const key = id ? `${site}:${id}` : `other:${djb2(h + u.pathname).toString(36)}`;
  if (!id && def) confidence = 0.5;
  if (!def) confidence = 0.6;

  return {
    ok: true,
    fromText: picked.fromText,
    ref: { site, siteLabel, id, idKind, canonicalUrl, raw, key, isSearchPage, confidence, warn },
  };
}

/**
 * 사람인 공고 "본문만" 보이는 주소.
 * 사람인 공고 화면은 본문을 안쪽 칸(iframe)에 따로 띄우는데, 바깥 화면이 복사·드래그를 막는 경우가 많습니다.
 * 본문 주소를 직접 열면 로그인 없이 열리고 글자로 되어 있었습니다 (2026-09-18, 공고 3건 확인).
 * AI 에게 "링크 열기" 를 시킬 때도 이 주소를 주는 게 낫습니다 (바깥 화면은 로그인 창이 뜸).
 */
export function detailUrl(ref) {
  if (!ref || ref.site !== "saramin" || !/^\d{5,10}$/.test(String(ref.id || ""))) return "";
  return `https://www.saramin.co.kr/zf_user/jobs/relay/view-detail?rec_idx=${ref.id}&rec_seq=0`;
}

/** 검색 결과 주소를 넣었을 때 사이트별 올바른 주소 모양 */
export const RIGHT_SHAPE = {
  saramin:   "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=50123456",
  jobkorea:  "https://www.jobkorea.co.kr/Recruit/GI_Read/45678901",
  wanted:    "https://www.wanted.co.kr/wd/234567",
  linkedin:  "https://www.linkedin.com/jobs/view/3912345678",
  jobplanet: "https://www.jobplanet.co.kr/job_postings/1234567",
  incruit:   "https://job.incruit.com/jobdb_info/jobpost.asp?job=2409180001234",
  catch:     "https://www.catch.co.kr/NCS/RecruitInfoDetails/345678",
  worknet:   "https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=K123456789",
};
