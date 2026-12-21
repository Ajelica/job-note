/* ============================================================
   research/jobs.js — ① 공고 찾기 + 적합도 점수
   ------------------------------------------------------------
   1단계: 사람인 API(/api/saramin)로 실제 공고 목록을 먼저 가져옵니다.
   2단계: 확보한 실공고 목록을 AI에 넘겨 내 프로필 기준 점수와 이유만 받습니다.
   목록에 없는 가짜 회사/공고번호는 앱이 자동으로 버립니다.
   ============================================================ */

import { S, todayStr } from "../store.js";
import { meVal } from "../me.js";
import { esc, attr, when, toast } from "../ui/dom.js";
import { uiGet } from "../ui/uistate.js";
import { createBridge } from "../ui/bridge.js";
import { renderPickList, pickedItems } from "../ui/pick-list.js";
import { ddayHTML } from "../ui/dday.js";
import { parseJobLink } from "../jobs/link.js";
import { isDummyCompany, isFakeRecIdx } from "../jobs/company-guard.js";
import { deadlineToISO } from "../lib/dates.js";
import { addSearchResults } from "../jobs/apply-job.js";
import { validateResearch } from "./common.js";
import { profileSummary, aiPreamble } from "./profile.js";

export const JOB_SEARCH_SCHEMA = "jobkit-job-search-v2";
export const JOB_SEARCH_ID = "ai-jobsearch";

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const splitWords = (t) => String(t || "").split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);

export function searchCtx() {
  const fetched = uiGet("jd.s.fetched", []);
  return {
    keywords: splitWords(uiGet("jd.s.keyword", meVal("job") || "")),
    location: uiGet("jd.s.location", ""),
    career: uiGet("jd.s.career", "신입"),
    exclude: splitWords(uiGet("jd.s.exclude", "")),
    count: Math.min(30, Math.max(5, Number(uiGet("jd.s.count", 15)) || 15)),
    fetched: Array.isArray(fetched) ? fetched : [],
    today: todayStr(),
  };
}

export function buildJobSearchPrompt(c) {
  const fetched = Array.isArray(c.fetched) ? c.fetched : [];
  if (fetched.length > 0) {
    const compact = fetched.slice(0, 30).map((it) => ({
      recIdx: it.recIdx,
      title: it.title,
      company: it.company,
      location: it.location || "",
      career: it.career || "",
      deadlineText: it.deadlineText || "",
    }));
    return `${aiPreamble({ web: false, saramin: false })}

## 할 일
아래 [실제 공고 목록]에서만 골라 [내 프로필]에 비춰 0~100점으로 평가해 주세요.
⚠️ 목록에 없는 회사나 공고번호(recIdx)를 절대 새로 만들어 넣지 마세요.
1. [제외] 단어(${c.exclude.join(", ") || "없음"})가 제목·회사에 들어간 공고는 빼세요.
2. 최대 ${c.count}개를 골라 점수(0~100)와 이유를 적으세요:
   - 직무 일치 40 · 신입/경력 조건 25 · 지역 15 · 회사·고용형태 20
   - reasons에 근거 2줄 (예: "희망 직무 '백엔드 개발'과 제목 일치", "경력 3년 이상 요구 — 신입 불가").
3. 목록에 있는 recIdx · title · company · location · career · deadlineText 값을 그대로 유지하세요.

## 실제 공고 목록 (${compact.length}건)
${JSON.stringify(compact)}

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary()}

## 출력 형식
{
  "schema": "${JOB_SEARCH_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${c.today}",
  "error": "",
  "items": [
    { "recIdx": "목록의 recIdx 그대로", "url": "", "title": "", "company": "",
      "location": "", "career": "", "deadlineText": "",
      "score": 0, "reasons": ["", ""], "sources": [{ "url": "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=...", "quote": "목록의 공고 제목" }] }
  ]
}`;
  }

  return `${aiPreamble({ web: true, saramin: true })}

## 할 일
취업 준비생인 나에게 맞는 **실제 채용공고**를 찾아 점수를 매겨 주세요.
1. 아래 [검색 조건]의 키워드마다 한 번씩 검색합니다 (사람인 MCP가 있으면 search_saramin_jobs, 없으면 웹 검색).
   지역 코드가 필요하면 search_location_codes를 쓰세요.
2. 같은 공고는 하나로 합치고, [제외] 단어가 제목·회사에 들어간 공고는 빼세요.
3. 최대 ${c.count}개를 골라, [내 프로필]에 비춰 0~100점으로 평가하세요.
   - 직무 일치 40 · 신입/경력 조건 25 · 지역 15 · 회사·고용형태 20
   - reasons에 근거 2줄 (예: "희망 직무 '백엔드 개발'과 제목 일치", "경력 3년 이상 요구 — 신입 불가").
4. 검색 결과에 **실제로 존재하는 회사와 공고**만 넣으세요. 예시 회사나 임의의 숫자는 절대 만들지 마세요.
   사람인 MCP 결과에는 주요업무·자격요건이 없으니, 그 부분은 평가 근거로 쓰지 마세요.
5. 모든 공고에 공고 번호(recIdx) 또는 **공고 상세 페이지 주소(url)**가 있어야 합니다. 없으면 빼세요.
   검색 결과 목록 주소는 안 됩니다.

## 검색 조건
- 키워드: ${c.keywords.join(", ") || "(없음)"}
- 지역: ${c.location || "(상관없음)"}
- 경력: ${c.career || "(상관없음)"}
- 제외: ${c.exclude.join(", ") || "(없음)"}

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary()}

## 출력 형식
{
  "schema": "${JOB_SEARCH_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${c.today}",
  "error": "",
  "items": [
    { "recIdx": "사람인 공고번호 (없으면 빈칸)", "url": "공고 상세 주소", "title": "", "company": "",
      "location": "", "career": "신입 / 경력무관 등 카드 표시 그대로", "deadlineText": "D-7 등 카드 표시 그대로",
      "score": 0, "reasons": ["", ""], "sources": [{ "url": "공고 주소", "quote": "카드에 보인 제목이나 문구" }] }
  ]
}`;
}

/** 받은 항목 하나 → 앱 모양 */
export function normalizeJobItem(raw) {
  const id = s(raw.recIdx || raw.rec_idx).replace(/\D/g, "");
  let r = null;
  if (/^\d{5,10}$/.test(id)) r = parseJobLink(`https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=${id}`);
  else if (s(raw.url)) r = parseJobLink(s(raw.url));
  if (!r || !r.ok || !r.ref.id || r.ref.isSearchPage) return null;
  return {
    site: r.ref.site, siteLabel: r.ref.siteLabel, recIdx: r.ref.id, url: r.ref.canonicalUrl, refKey: r.ref.key,
    title: s(raw.title).slice(0, 120), company: s(raw.company).slice(0, 60), location: s(raw.location).slice(0, 40),
    career: s(raw.career).slice(0, 30), deadlineText: s(raw.deadlineText).slice(0, 30),
  };
}

export function validateJobSearch(text, c = {}) {
  const fetched = Array.isArray(c.fetched) ? c.fetched : [];
  const fetchedMap = new Map(fetched.map((it) => [String(it.recIdx), it]));
  const res = validateResearch(text, {
    schema: [JOB_SEARCH_SCHEMA, "jobkit-job-list-v1"],
    requireSources: fetched.length === 0,
    keyOf: (it) => it.refKey,
    normalize: (raw) => normalizeJobItem(raw),
    otherSchemas: {
      "jobkit-job-v1": "이건 공고 <b>한 건</b>용 JSON입니다. 위쪽 [어떻게 읽을까요] 칸에 붙여넣어 주세요.",
      "jobkit-resume-import-v1": "이건 <b>이력서</b>용 JSON입니다. 이력서 탭에 붙여넣어 주세요.",
    },
  });
  if (!res.data) return res;

  if (fetched.length > 0) {
    const beforeFetch = res.data.items.length;
    res.data.items = res.data.items.filter((it) => {
      const real = fetchedMap.get(String(it.recIdx));
      if (!real) return false;
      it.title = real.title || it.title;
      it.company = real.company || it.company;
      it.location = real.location || it.location;
      it.career = real.career || it.career;
      it.deadlineText = real.deadlineText || it.deadlineText;
      if (!it.sources.length) it.sources = [{ url: it.url, quote: it.title }];
      return true;
    });
    if (beforeFetch > res.data.items.length) {
      res.warns.push(`불러온 실제 공고 목록에 없는 가짜/예시 공고 ${beforeFetch - res.data.items.length}개를 제외했습니다.`);
    }
  } else {
    const beforeGuard = res.data.items.length;
    res.data.items = res.data.items.filter((it) => !isDummyCompany(it.company) && !isFakeRecIdx(it.recIdx));
    if (beforeGuard > res.data.items.length) {
      res.warns.push(`예시 회사명이나 가짜 공고번호로 의심되는 항목 ${beforeGuard - res.data.items.length}개를 제외했습니다.`);
    }
    if (res.data.items.some((it) => it.lowConf)) {
      res.warns.push("출처 링크/인용이 확인되지 않은 항목은 기본 체크에서 제외했습니다. 원문 링크를 눌러 실제 공고인지 확인해 주세요.");
    }
  }

  /* [제외] 단어는 앱에서도 한 번 더 거릅니다 */
  const ex = (c.exclude || []).map((w) => w.toLowerCase());
  const before = res.data.items.length;
  res.data.items = res.data.items.filter((it) => !ex.some((w) => `${it.title} ${it.company}`.toLowerCase().includes(w)));
  if (before > res.data.items.length) res.warns.push(`[제외] 단어가 들어간 공고 ${before - res.data.items.length}개를 뺐습니다.`);
  if (!res.data.items.length) { res.blocks.push({ msg: "남은 공고가 없습니다." }); res.data = null; }
  return res;
}

const existsApp = (it) => S.applications.some((a) => a.key === it.refKey);

createBridge({
  id: JOB_SEARCH_ID,
  title: "공고 찾기 + 적합도 점수 (AI)",
  steps: [
    "실제 공고 목록을 먼저 불러온 뒤 AI에 점수를 요청합니다.",
    "지원 현황에 추가할 공고를 고릅니다.",
  ],
  ctx: searchCtx,
  ready: (c) => (c.keywords.length ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">키워드를 하나 이상 적어주세요. 쉼표로 여러 개 (예: 백엔드 신입, Java 개발, Flutter).</p>` }),
  buildPrompts: (c) => [{ title: c.fetched.length ? `실공고 ${c.fetched.length}건 적합도 평가 프롬프트` : "공고 찾기 프롬프트", text: buildJobSearchPrompt(c) }],
  validate: (text, c) => validateJobSearch(text, c),
  preview(data) {
    return renderPickList(JOB_SEARCH_ID, data.items, {
      note: "점수는 <b>검색 카드 정보(제목·회사·근무지·경력) 기준</b>입니다. 주요업무·자격요건은 본문을 불러와 자세히 보세요.",
      title: (it) => it.title || "제목 없음",
      sub: (it) => `${esc([it.company, it.location, it.career].filter(Boolean).join(" · "))}
        ${ddayHTML({ text: it.deadlineText, ...deadlineToISO(it.deadlineText, todayStr(), it.asOf) })}`,
      extra: (it) => `<div class="row" style="margin-top:4px">
        <button type="button" class="btn btn-ghost btn-sm" data-act="jd-open-link" data-url="${attr(it.url)}">공고 본문 가져오기</button></div>`,
      exists: existsApp,
    });
  },
  applyLabel: "고른 공고 담기",
  apply(data) {
    const picked = pickedItems(JOB_SEARCH_ID, data.items, existsApp);
    if (!picked.length) { toast("담을 공고를 하나 이상 골라주세요.", "bad"); return false; }
    const today = todayStr();
    const r = addSearchResults(picked.map((it) => {
      const d = deadlineToISO(it.deadlineText, today, it.asOf);
      return {
        key: it.refKey, site: it.site, url: it.url, recIdx: it.recIdx, title: it.title, company: it.company,
        location: it.location, career: it.career,
        deadline: { text: it.deadlineText, iso: d.iso || "", kind: d.kind, asOf: it.asOf, uncertain: d.relative && d.basis !== "asOf" },
        fit: { score: it.score, reasons: it.reasons, ais: it.ais, cross: it.cross, asOf: it.asOf || today },
      };
    }));
    toast(`공고 ${r.added}건을 지원 현황에 담았습니다${r.updated ? ` · 이미 있던 ${r.updated}건은 점수·마감일만 갱신` : ""}.`, "good", 5200);
    return true;
  },
});

export { when };
