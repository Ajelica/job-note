/* ============================================================
   research/company.js — ② 회사 조사
   ------------------------------------------------------------
   타겟 공고의 회사를 AI 웹 검색으로 조사합니다 (사람인 MCP 기업 정보에는
   회사명·로고·공고 목록뿐이라 쓸 수 없었습니다 — 2026-09-18 확인).

   항목 하나 = 사실 한 줄 + 출처 주소 + 그 페이지에서 인용한 문장.
   AI 가 "자소서 지원 동기에 쓸모 있는 정도" 를 점수로 매기고, 고른 것만 저장합니다.
   저장: jd.companyInfo = { summary, facts:[{kind, text, date, url, quote, ais, cross, score}], asOf, updatedAt }
   (jd.company 는 이미 회사 "이름" 이라 다른 이름을 씁니다)
   ============================================================ */

import { commit, todayStr } from "../store.js";
import { esc, attr, when, toast } from "../ui/dom.js";
import { createBridge } from "../ui/bridge.js";
import { renderPickList, pickedItems } from "../ui/pick-list.js";
import { activeJd } from "../progress.js";
import { parseJobLink, safeHref } from "../jobs/link.js";
import { isDummyCompany, stripCorpPrefix } from "../jobs/company-guard.js";
import { parseJsonMulti } from "../lib/json.js";
import { validateResearch, normKey } from "./common.js";
import { profileSummary, aiPreamble } from "./profile.js";

export const COMPANY_SCHEMA = "jobkit-company-v1";
export const COMPANY_ID = "ai-company";
export const FACT_KINDS = ["사업", "서비스", "소식", "인재상", "규모", "기타"];

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();

export function buildCompanyPrompt(jd, today = todayStr()) {
  const existing = companyFactsText(jd, 6);
  return `${aiPreamble({ web: true })}

## 할 일
아래 회사를 웹에서 조사해, 자기소개서 [지원 동기]·면접에 쓸 수 있는 사실을 정리해 주세요.
- 회사: ${jd.company}
- 내가 지원하는 공고: ${jd.title || "(제목 없음)"}
${existing ? `\n## 이미 확인된 공식 정보 (중복 작성하지 말고, 최근 소식·인재상·사업 연결점 위주로 보완)\n${existing}\n` : ""}
찾을 것 (있는 것만):
1. 사업 — 무엇으로 돈을 버는지, 주력 사업
2. 서비스 — 대표 제품·서비스 이름
3. 소식 — 최근 1년 안의 뉴스·발표 2~4개 (date에 날짜)
4. 인재상 — 회사가 직접 밝힌 인재상·핵심가치 (회사 채용 페이지 우선)
5. 규모 — 설립 연도·직원 수 등 (공식 자료나 공시 기준)

규칙
- 항목마다 **출처 주소(url)**와 그 페이지에서 **글자 그대로 옮긴 문장(quote, 20자 이상)**을 붙이세요.
  출처가 없는 항목은 앱이 버립니다. 회사 공식 사이트·언론 기사 우선, 개인 블로그는 피하세요.
- 같은 이름의 다른 회사와 헷갈리지 마세요. 확실하지 않으면 빼세요.
- score는 [내 프로필]의 지원 동기에 연결하기 좋은 정도 0~100, reasons에 "어떻게 연결할지" 한 줄.
- 연봉·복지 소문, 익명 리뷰의 평판은 넣지 마세요.

## 내 프로필 (이름·연락처는 넣지 않았습니다)
${profileSummary({ withJd: false })}

## 출력 형식
{
  "schema": "${COMPANY_SCHEMA}",
  "ai": "claude|chatgpt|gemini|기타",
  "asOf": "${today}",
  "error": "",
  "company": "${jd.company}",
  "summary": "회사를 두세 문장으로 (출처가 있는 사실만으로)",
  "items": [
    { "kind": "${FACT_KINDS.join("|")}", "text": "사실 한 줄", "date": "YYYY-MM-DD (소식만)",
      "score": 0, "reasons": ["지원 동기와 어떻게 이어지는지"],
      "sources": [{ "url": "", "quote": "그 페이지의 문장 그대로" }] }
  ]
}`;
}

export function validateCompany(text) {
  const res = validateResearch(text, {
    schema: COMPANY_SCHEMA,
    keyOf: (it) => `${it.kind}|${normKey(it.text).slice(0, 40)}`,
    normalize: (raw) => {
      const t = s(raw.text).slice(0, 200);
      if (t.length < 4) return null;
      return { kind: FACT_KINDS.includes(s(raw.kind)) ? s(raw.kind) : "기타", text: t,
               date: /^\d{4}-\d{2}(-\d{2})?$/.test(s(raw.date)) ? s(raw.date) : "" };
    },
  });
  if (!res.data) return res;

  /* 같은 출처 주소를 서로 다른 AI 가 인용했으면 그것도 교차 확인으로 봅니다
     (AI 마다 문장을 다르게 써서 글자로는 잘 안 겹치기 때문) */
  const urlAis = new Map();
  for (const it of res.data.items) for (const x of it.sources) {
    if (!urlAis.has(x.url)) urlAis.set(x.url, new Set());
    for (const a of it.ais) urlAis.get(x.url).add(a);
  }
  for (const it of res.data.items) {
    if (!it.cross && it.sources.some((x) => (urlAis.get(x.url) || new Set()).size >= 2)) it.cross = true;
  }

  /* 소식은 같은 기사 주소면 같은 소식입니다 — AI 마다 문장만 달라 두 줄로 겹치는 걸 하나로 */
  const byUrl = new Map();
  res.data.items = res.data.items.filter((it) => {
    if (it.kind !== "소식" || !it.sources[0]) return true;
    const k = it.sources[0].url;
    const prev = byUrl.get(k);
    if (!prev) { byUrl.set(k, it); return true; }
    prev.ais = [...new Set([...prev.ais, ...it.ais])];
    prev.cross = prev.ais.length >= 2 || prev.cross;
    if (prev.score !== null && it.score !== null) prev.score = Math.round((prev.score + it.score) / 2);
    for (const r of it.reasons) if (prev.reasons.length < 4 && !prev.reasons.includes(r)) prev.reasons.push(r);
    if (prev.lowConf && !it.lowConf) { prev.lowConf = false; prev.sources = it.sources; }
    return false;
  });

  const summaries = parseJsonMulti(text).values.filter((v) => v && v.schema === COMPANY_SCHEMA && s(v.summary)).map((v) => s(v.summary));
  res.data.summary = summaries[0] ? summaries[0].slice(0, 400) : "";
  const names = parseJsonMulti(text).values.map((v) => v && s(v.company)).filter(Boolean);
  if (names.some((n) => isDummyCompany(n))) {
    res.blocks.push({ msg: "실제 회사가 아닌 예시/임시 회사명입니다. 실재하는 회사로 다시 조사해 주세요." });
    res.data = null;
    return res;
  }
  const jd = activeJd();
  if (jd && names.length && !names.some((n) => normKey(n).includes(normKey(stripCorpPrefix(jd.company))))) {
    res.warns.push(`AI가 조사했다는 회사 이름(${esc(names[0])})이 공고의 회사(${esc(jd.company)})와 다릅니다. 같은 회사인지 확인하세요.`);
    res.needAck = true;
    res.ackText = "같은 회사가 맞는지 확인했습니다";
  }
  return res;
}

createBridge({
  id: COMPANY_ID,
  title: "AI로 회사 조사하기",
  steps: [
    "웹 검색이 가능한 AI에 프롬프트를 보냅니다.",
    "출처를 확인하고 저장할 항목을 고릅니다.",
  ],
  ctx: () => ({ jd: activeJd(), today: todayStr() }),
  ready: ({ jd }) => {
    if (!jd || !s(jd.company)) return { ok: false, html: `<p class="hint compact-hint">공고에 회사명을 입력해 주세요.</p>` };
    if (isDummyCompany(jd.company)) return { ok: false, html: `<p class="hint compact-hint">예시 회사명("${esc(jd.company)}")은 조사할 수 없습니다. 실제 회사명을 입력해 주세요.</p>` };
    return { ok: true };
  },
  buildPrompts: ({ jd, today }) => [{ title: `회사 조사 프롬프트 — ${jd.company}`, text: buildCompanyPrompt(jd, today) }],
  validate: (text) => validateCompany(text),
  preview(data, { jd }) {
    const have = new Set(((jd.companyInfo && jd.companyInfo.facts) || []).map((f) => normKey(f.text)));
    return `${when(data.summary, `<p style="margin:0 0 8px"><b>요약</b> ${esc(data.summary)} <span class="chip">AI 요약</span></p>`)}
      ${renderPickList(COMPANY_ID, data.items, {
        title: (it) => it.text,
        sub: (it) => esc([it.kind, it.date].filter(Boolean).join(" · ")),
        exists: (it) => have.has(normKey(it.text)),
      })}`;
  },
  applyLabel: "고른 사실 저장",
  apply(data, { jd }) {
    const have = new Set(((jd.companyInfo && jd.companyInfo.facts) || []).map((f) => normKey(f.text)));
    const picked = pickedItems(COMPANY_ID, data.items, (it) => have.has(normKey(it.text)));
    if (!picked.length) { toast("저장할 사실을 하나 이상 골라주세요.", "bad"); return false; }
    commit("회사 조사 저장", () => {
      const info = jd.companyInfo || { summary: "", facts: [], asOf: "", updatedAt: "" };
      for (const it of picked) {
        info.facts.push({ kind: it.kind, text: it.text, date: it.date, url: it.sources[0].url,
                          quote: it.sources[0].quote, ais: it.ais, cross: it.cross, score: it.score });
      }
      if (data.summary) info.summary = data.summary;
      info.asOf = picked.map((x) => x.asOf).filter(Boolean).sort().pop() || todayStr();
      info.updatedAt = todayStr();
      jd.companyInfo = info;
    });
    toast(`회사 사실 ${picked.length}개를 저장했습니다. 자기소개서 화면에서 볼 수 있습니다.`, "good");
    return true;
  },
});

/** 저장된 회사 조사 보기 (공고 편집 · 자기소개서 · 면접 화면 공용) */
export function companyFactsHTML(jd, { editable = false, max = 20 } = {}) {
  const info = jd && jd.companyInfo;
  if (!info || !(info.facts || []).length) return "";
  const byKind = FACT_KINDS.map((k) => [k, info.facts.map((f, i) => ({ f, i })).filter((x) => x.f.kind === k)]).filter(([, l]) => l.length);
  return `
    <div class="stack-s">
      ${when(info.summary, `<p style="margin:0;font-size:14px">${esc(info.summary)}</p>`)}
      ${byKind.map(([k, list]) => `
        <div><div class="section-label" style="margin-bottom:2px">${esc(k)}</div>
          ${list.slice(0, max).map(({ f, i }) => {
            const href = safeHref(f.url);
            return `
            <div class="hint" style="color:var(--ink-2);font-size:13px;margin-bottom:3px">· ${esc(f.text)}
              ${href ? `<a href="${attr(href)}" target="_blank" rel="noopener noreferrer" title="${attr(f.quote || "")}">출처</a>` : ""}
              ${when(f.cross, `<span class="chip chip-moss" style="font-size:11px;padding:0 6px">교차</span>`)}
              ${when(editable, `<button type="button" class="linkish" data-act="co-fact-del" data-i="${i}" aria-label="사실 삭제" title="삭제" style="text-decoration:none">×</button>`)}
            </div>`;
          }).join("")}
        </div>`).join("")}
      <p class="hint compact-hint">조사 날짜 ${esc(info.asOf || "")}</p>
    </div>`;
}

/** 첨삭·면접 프롬프트에 넣을 회사 사실 몇 줄 */
export function companyFactsText(jd, max = 8) {
  const f = (jd && jd.companyInfo && jd.companyInfo.facts) || [];
  return f.slice(0, max).map((x) => `- [${x.kind}] ${x.text}`).join("\n");
}
