/* ============================================================
   jobs/bridge-job.js — 공고 3경로 브릿지
   ------------------------------------------------------------
   브라우저는 공고 페이지를 직접 못 읽습니다 (CORS + 봇 차단).
   CORS 프록시도 쓰지 않습니다 — 내가 보는 공고 주소가 전부 제3자 서버로 새고,
   "서버·키 없음" 원칙이 깨지고, 정작 사람인·잡코리아에선 막힙니다.

     mcp    — 사용자의 Claude 에 붙은 사람인 MCP 로 조회 (사람인 링크 기본값)
     browse — 사용자의 AI 가 그 주소를 직접 열어 읽음 (그 외 기본값)
     paste  — 공고 본문 붙여넣기. 네트워크·로그인·봇차단·환각에 모두 면역인 유일한 경로
              → 화면에서 "가장 확실한 방법" 으로 앞에 둡니다

   세 경로 모두 같은 스키마 → 같은 validateJobImport → 같은 upsertJobPosting.

   [mcp·browse 경로의 환각은 자동으로 탐지할 수 없습니다]
   그래서 모델에게 "인용 가능한 문장" 을 약속하게 하고, 반영 직전에
   값싼 사람 확인(☐ 확인했습니다)을 한 단계 둡니다. 자동화된 척하지 않습니다.
   ============================================================ */

import { esc } from "../ui/dom.js";
import { parseJsonLoose } from "../lib/json.js";
import { stripWs } from "../lib/textnorm.js";
import { deadlineToISO, isoToday, validYMD } from "../lib/dates.js";
import { parseJobLink, safeHref, detailUrl } from "./link.js";
import { isDummyCompany } from "./company-guard.js";
import { coreWords } from "../research/common.js";

export const JOB_SCHEMA = "jobkit-job-v1";

export const JOB_SCHEMA_TEXT = `{
  "schema": "${JOB_SCHEMA}",
  "source": { "site": "", "id": "", "url": "", "readMethod": "mcp|browse|paste|capture|none", "readAt": "YYYY-MM-DD",
              "transcript": "(캡처 이미지일 때만) 이미지 속 글자를 빠짐없이 그대로",
              "echo": { "recIdx": "", "pageTitle": "", "snippet": "공고 본문에서 그대로 복사한 30자 이상" } },
  "company": "", "title": "", "employmentType": "",
  "career": { "text": "공고에 적힌 그대로", "kind": "new|experienced|any|" },
  "education": { "text": "공고에 적힌 그대로", "minLevel": "any|highschool|associate|bachelor|master|" },
  "locations": [""], "salaryText": "",
  "deadline": { "text": "공고에 적힌 그대로 (D-7, 2026.10.02, 채용시 마감 등)", "iso": "", "kind": "date|until_filled|always|", "asOf": "YYYY-MM-DD" },
  "duties": [""],
  "requirements": { "must": [""], "prefer": [""] },
  "preferNote": "",
  "keywords": [""],
  "process": [""],
  "confidence": "high|medium|low",
  "notFound": ["찾지 못한 필드 이름"]
}`;

const COMMON_RULES = (today) => `규칙
1. JSON 하나만 출력하세요. 설명·인사말·코드펜스(\`\`\`) 없이.
2. 공고에 없는 값은 절대 추측하지 마세요. 빈 문자열("")이나 빈 목록([])으로 두고, 그 필드 이름을 "notFound" 에 넣으세요.
   특히 급여·학력·마감일은 없으면 비워 두는 것이 정답입니다.
3. career.text · education.text · deadline.text 에는 공고가 쓴 표현을 그대로 옮기세요 ("경력무관", "채용시 마감" 등).
4. requirements.must 는 자격요건(필수), prefer 는 우대사항. 한 줄에 하나, 공고 문장을 짧게 그대로.
5. keywords 는 공고에 실제로 나온 직무 용어 5~10개.
6. 오늘 날짜는 ${today} 입니다. source.readAt 과 deadline.asOf 에 넣으세요.
7. "confidence" — 공고를 제대로 읽었으면 "high", 일부만 읽었으면 "medium", 거의 못 읽었으면 "low".`;

/** 모드별 프롬프트 */
export function buildJobPrompt(mode, { ref, pasted = "", today = isoToday(), images = 0 }) {
  const detail = detailUrl(ref);
  if (mode === "capture") {
    return `이 대화에 **채용공고를 화면 캡처한 이미지**${images ? ` ${images}장` : ""}을 함께 올렸습니다 (위에서 아래 순서).
이미지를 읽어 아래 JSON 으로 정리해 주세요. 이미지 밖의 지식으로 채우지 마세요.
- **먼저** source.transcript 에 이미지 속 글자를 **빠짐없이, 고치지 말고 그대로** 옮겨 적으세요 (표는 한 줄에 한 칸씩).
  잘리거나 흐려서 못 읽은 곳은 [판독 불가] 라고 적으세요. 추측해서 채우지 마세요.
- 그다음 transcript 에 있는 내용만으로 나머지 칸을 채우세요.
- source.readMethod 는 "capture". source.echo.snippet 에 transcript 안의 문장 하나를 30자 이상 그대로 넣으세요.
- 이미지가 첨부되지 않았다면 readMethod 를 "none" 으로 두고 나머지를 모두 비우세요.

${COMMON_RULES(today)}

형식:
${JOB_SCHEMA_TEXT}
${ref ? `\n공고 주소: ${ref.canonicalUrl}` : ""}`;
  }
  if (mode === "mcp") {
    return `연결된 **사람인 MCP**(카카오 PlayMCP)로 사람인 공고 번호 rec_idx = ${ref.id} 를 조회해 아래 JSON 으로 정리해 주세요.
- 필요하면 search_saramin_jobs 로 찾고, 지역 코드가 필요하면 search_location_codes 를 쓰세요.
- 사람인 MCP 결과는 화면용 카드라서 제목·회사·근무지·경력·마감 표시(D-7 등)·공고번호만 있고
  **급여·학력·마감 날짜는 없을 수 있습니다.** 없으면 빈 문자열로 두고 notFound 에 필드 이름을 넣으세요. 절대 추측하지 마세요.
- source.readMethod 는 "mcp", source.echo.recIdx 에는 **도구가 실제로 반환한 공고번호**를 그대로 넣으세요.
- deadline.text 에는 MCP 가 보여 준 마감 표시를 그대로(D-7 등) 넣으세요.
- MCP 도구가 없거나 조회에 실패하면 readMethod 를 "none" 으로 두고 나머지를 모두 비우세요.
${detail ? `- 주요업무·자격요건·우대사항은 MCP 결과에 없습니다. **웹 열람이 되면** 공고 본문 주소 ${detail} 를 열어 읽고 채우세요
  (본문이 이미지로 되어 있으면 이미지를 열어 글자를 읽으세요). 그때 source.echo.snippet 에 본문 문장을 30자 이상 그대로 넣으세요.
  열 수 없으면 그 칸들은 비워 두고 notFound 에 넣으세요.
` : ""}
${COMMON_RULES(today)}

형식:
${JOB_SCHEMA_TEXT}

공고 주소: ${ref.canonicalUrl}`;
  }
  if (mode === "browse") {
    return `아래 URL 의 채용공고를 **직접 열어 읽고** 아래 JSON 으로 정리해 주세요.
- 페이지를 열 수 없거나 로그인이 필요하면 source.readMethod 를 "none" 으로 두고 나머지를 모두 비우세요.
  **URL 만 보고 추측해 채우지 마세요.**
- source.readMethod 는 "browse".
- source.echo.pageTitle 에 페이지 제목을 그대로, source.echo.snippet 에 공고 본문에서 그대로 복사한 30자 이상의 문장을 넣으세요.
- 본문이 **이미지**로 되어 있으면 이미지를 열어 글자를 읽으세요. 이미지를 읽을 수 없으면 그 내용은 비워 두세요.

${COMMON_RULES(today)}

형식:
${JOB_SCHEMA_TEXT}

${detail ? `URL: ${detail}
(사람인 공고의 **본문만** 보이는 주소입니다. 원래 공고 주소 ${ref.canonicalUrl} 는 로그인 창이 뜰 수 있어 이 주소를 먼저 여세요.
 source.url 에는 원래 공고 주소를 넣으세요.)` : `URL: ${ref ? ref.canonicalUrl : ""}`}`;
  }
  return `아래 [공고 본문] 에 적힌 내용만으로 JSON 을 만들어 주세요. 본문 밖의 지식으로 채우지 마세요.
- source.readMethod 는 "paste".
- source.echo.snippet 에 공고 본문에서 **그대로 복사한** 30자 이상의 문장을 넣으세요 (앱이 본문에 실제로 있는지 확인합니다).

${COMMON_RULES(today)}

형식:
${JOB_SCHEMA_TEXT}
${ref ? `\n공고 주소: ${ref.canonicalUrl}\n` : ""}
[공고 본문]
<<<
${pasted}
>>>`;
}

/* ---------- 검사 ---------- */

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(s).filter(Boolean);

const CAREER_KINDS = ["new", "experienced", "any"];
const EDU_LEVELS = ["any", "highschool", "associate", "bachelor", "master"];

const gotoPaste = `<button class="btn btn-sm" type="button" data-act="jd-mode" data-mode="paste">본문 붙여넣기로 가기 (가장 확실)</button>`;

/**
 * @param {string} text 사용자가 붙여넣은 AI 답
 * @param {{mode:"mcp"|"browse"|"paste", ref:object|null, pasted:string, today:string}} ctx
 */
export function validateJobImport(text, ctx) {
  const blocks = [];
  const warns = [];
  let needAck = false;
  const today = ctx.today || isoToday();

  const parsed = parseJsonLoose(text);
  if (!parsed.ok) {
    blocks.push({ msg: `${esc(parsed.error)}${parsed.near ? `<br>문제 위치 근처: <code>${esc(parsed.near)}</code>` : ""}` });
    return { blocks, warns, data: null };
  }
  const o = parsed.value || {};

  if (o.schema !== JOB_SCHEMA) {
    if (o.schema === "jobkit-resume-import-v1") {
      blocks.push({ msg: "이건 <b>이력서</b>용 JSON입니다. 이력서 탭의 [AI로 한 번 더 읽기]에 붙여넣어 주세요.",
        actionHTML: `<a class="btn btn-sm" href="#/resume">이력서 탭으로 가기</a>` });
    } else if (o.schema === "jobkit-job-list-v1") {
      blocks.push({ msg: "이건 <b>공고 목록</b>용 JSON입니다. 아래 [AI로 공고 찾기 + 점수] 칸에 붙여넣어 주세요." });
    } else {
      blocks.push({ msg: `schema가 <code>${esc(o.schema || "(없음)")}</code>입니다. <code>${JOB_SCHEMA}</code>이어야 합니다.
        프롬프트를 다시 복사해 새 대화에서 시도해 보세요.` });
    }
    return { blocks, warns, data: null };
  }

  const src = o.source && typeof o.source === "object" ? o.source : {};
  const echo = src.echo && typeof src.echo === "object" ? src.echo : {};
  const readMethod = s(src.readMethod) || ctx.mode;
  const notFound = list(o.notFound);
  const req = o.requirements && typeof o.requirements === "object" ? o.requirements : {};
  const must = list(req.must);
  const prefer = list(req.prefer);
  const duties = list(o.duties);
  const company = s(o.company);
  const title = s(o.title);

  /* 1) 못 읽었음 */
  if (readMethod === "none" || (!company && !title && !duties.length && !must.length)) {
    blocks.push({ msg: "AI 가 공고를 읽지 못했습니다 (MCP 나 웹 열람을 쓸 수 없었거나 페이지가 막혀 있습니다). "
      + "공고 페이지에서 본문을 복사해 붙여넣는 방법이 가장 확실합니다.", actionHTML: gotoPaste });
    return { blocks, warns, data: null };
  }

  /* 2) 로그인 벽 */
  const pageTitle = s(echo.pageTitle);
  if (/로그인|sign\s*in|log\s*in|회원가입/i.test(pageTitle) || notFound.length >= 5) {
    blocks.push({ msg: `로그인 화면을 읽은 것 같습니다${pageTitle ? ` (페이지 제목: “${esc(pageTitle)}”)` : ""}. `
      + "원티드·링크드인·잡플래닛은 로그인해야 본문이 보이는 경우가 많습니다. 로그인한 뒤 본문을 복사해 붙여넣어 주세요.",
      actionHTML: gotoPaste });
    return { blocks, warns, data: null };
  }

  /* 3) 다른 공고 — 사람인 번호 대조 */
  if (ctx.mode === "mcp" && ctx.ref && ctx.ref.id) {
    const got = s(echo.recIdx) || s(src.id);
    if (!got) {
      blocks.push({ msg: `AI 가 조회한 공고번호(echo.recIdx)를 내지 않았습니다. 링크의 번호는 <b>${esc(ctx.ref.id)}</b> 입니다. `
        + "MCP 로 실제로 조회했는지 확인할 수 없어 반영하지 않습니다.", actionHTML: gotoPaste });
      return { blocks, warns, data: null };
    }
    if (got.replace(/\D/g, "") !== String(ctx.ref.id)) {
      blocks.push({ msg: `다른 공고를 읽었습니다. 링크의 공고번호 <b>${esc(ctx.ref.id)}</b> ≠ AI 가 읽은 번호 <b>${esc(got)}</b>. `
        + "새 대화에서 다시 시도하거나 본문을 붙여넣어 주세요.", actionHTML: gotoPaste });
      return { blocks, warns, data: null };
    }
  }

  /* 4) 붙여넣기 경로에서만 가능한 완전 탐지 */
  const snippet = s(echo.snippet);
  if (ctx.mode === "paste") {
    if (!snippet) {
      blocks.push({ msg: "AI 가 본문에서 인용한 문장(echo.snippet)을 내지 않았습니다. 읽었는지 확인할 수 없어 반영하지 않습니다." });
      return { blocks, warns, data: null };
    }
    if (!stripWs(ctx.pasted).includes(stripWs(snippet))) {
      blocks.push({ msg: `AI 가 인용했다는 문장이 붙여넣은 본문에 없습니다 — 지어낸 내용일 수 있습니다.<br>“${esc(snippet.slice(0, 120))}”` });
      return { blocks, warns, data: null };
    }
  }

  /* 5) 캡처 이미지 경로 — 앱은 이미지를 못 읽으니, AI 가 옮겨 적은 글(transcript)과 스스로 맞는지만 봅니다.
        진짜 대조는 사람이 캡처와 나란히 보고 확인 체크로 합니다. */
  const transcript = s(src.transcript);
  if (ctx.mode === "capture") {
    if (!transcript) {
      warns.push("AI 가 이미지 속 글자를 옮겨 적지(transcript) 않았습니다. 이미지를 제대로 읽었는지 확인할 방법이 없습니다.");
    } else {
      if (snippet && !stripWs(transcript).includes(stripWs(snippet))) {
        blocks.push({ msg: "AI 가 인용한 문장이 자기가 옮겨 적은 글에 없습니다 — 이미지를 제대로 읽지 않았을 수 있습니다. 새 대화에서 다시 시도해 주세요." });
        return { blocks, warns, data: null };
      }
      if (stripWs(transcript).length < 80) warns.push(`옮겨 적은 글이 ${stripWs(transcript).length}자로 너무 짧습니다. 캡처가 잘렸는지 확인하세요.`);
      const unread = (transcript.match(/판독\s*불가/g) || []).length;
      if (unread) warns.push(`AI 가 읽지 못한 곳이 ${unread}군데 있습니다 ([판독 불가]). 그 부분은 캡처를 다시 하거나 직접 적어 주세요.`);
    }
  }

  /* 6) 붙여넣기 경로 — 인용 한 줄만이 아니라 요구역량·주요업무 줄도 본문과 대조합니다.
        AI 는 줄을 짧게 다듬으므로 글자 그대로가 아니라, 핵심 낱말의 절반 이상이 본문에 있는지 봅니다.
        못 찾은 줄이 있으면 경고 → 아래 규칙대로 확인 체크를 받습니다. */
  if (ctx.mode === "paste") {
    const body = stripWs(String(ctx.pasted || "").normalize("NFC")).toLowerCase();
    const missing = [...must, ...prefer, ...duties].filter((line) => {
      const words = [...coreWords(line)];
      if (!words.length) return false;
      return words.filter((w) => body.includes(w)).length / words.length < 0.5;
    });
    if (missing.length) {
      warns.push(`붙여넣은 본문에서 찾지 못한 줄이 ${missing.length}개 있습니다: `
        + `${missing.slice(0, 5).map((x) => `“${esc(x.slice(0, 40))}”`).join(", ")}${missing.length > 5 ? " 등" : ""}`
        + " — AI 가 지어냈거나 많이 바꿔 쓴 것일 수 있습니다.");
    }
  }

  /* ---- 경고 (확인 체크까지 [반영] 비활성) ---- */
  const conf = s(o.confidence).toLowerCase();
  if (conf === "low") warns.push("AI 스스로 공고를 거의 못 읽었다고 답했습니다 (confidence: low).");
  if (ctx.mode === "browse" && !notFound.length) {
    warns.push("웹으로 읽었는데 '못 찾은 항목' 이 하나도 없습니다. 급여·학력까지 전부 있는 공고는 드뭅니다 — 지어낸 값이 있는지 확인하세요.");
  }
  if (duties.length && duties.every((d) => d.length < 8)) warns.push("주요업무가 모두 아주 짧습니다. 공고를 제대로 읽었는지 확인하세요.");
  if (company && isDummyCompany(company)) {
    warns.push(`회사명(${esc(company)})이 예시/임시 이름 같습니다. 실제 회사명인지 확인해 주세요.`);
  }
  if (pageTitle && company && !stripWs(pageTitle).includes(stripWs(company).replace(/\(주\)|㈜|주식회사/g, ""))) {
    warns.push(`회사명(${esc(company)})이 페이지 제목(“${esc(pageTitle)}”)에 없습니다.`);
  }
  if (ctx.mode !== "paste") {
    if (ctx.mode === "browse" && !snippet) warns.push("AI 가 본문에서 인용한 문장을 내지 않았습니다.");
    needAck = true;       /* mcp·browse 는 자동 탐지가 불가능 → 늘 사람 확인 한 번 */
  } else if (warns.length) {
    needAck = true;
  }
  if (snippet && ctx.mode !== "paste") warns.push(`AI 가 공고에서 읽었다고 한 문장: “${esc(snippet.slice(0, 160))}”`);

  /* ---- 마감일 ---- */
  const dl = o.deadline && typeof o.deadline === "object" ? o.deadline : {};
  const dText = s(dl.text) || s(dl.iso);
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(s(dl.asOf)) ? s(dl.asOf) : (/^\d{4}-\d{2}-\d{2}$/.test(s(src.readAt)) ? s(src.readAt) : "");
  let d = deadlineToISO(dText, today, asOf);
  /* 공고 표기를 못 읽었는데 AI 가 날짜(iso)를 따로 줬으면 그걸 씁니다.
     둘 다 있는데 서로 다르면 공고 표기를 믿고 알려 드립니다. */
  const aiIso = /^\d{4}-\d{2}-\d{2}$/.test(s(dl.iso)) && validYMD(...s(dl.iso).split("-").map(Number)) ? s(dl.iso) : "";
  if (!d.iso && d.kind === "unknown" && aiIso) {
    d = { iso: aiIso, kind: "date", relative: false, basis: "absolute", warn: null };
  } else if (d.iso && aiIso && d.iso !== aiIso && d.kind === "date" && !d.relative) {
    warns.push(`AI 가 계산한 마감일(${esc(aiIso)})과 공고 표기로 읽은 마감일(${esc(d.iso)})이 다릅니다. 공고 표기를 따랐습니다 — 확인해 주세요.`);
  }
  const uncertain = d.relative && d.basis !== "asOf";
  const deadline = { text: dText, iso: d.iso || "", kind: d.kind === "unknown" ? (dText ? "unknown" : "") : d.kind,
                     asOf, uncertain: uncertain || d.warn === "PAST_DATE" };
  let expired = false;
  if (deadline.iso && deadline.iso < today) {
    expired = true;
    warns.push(`마감일(${esc(deadline.iso)})이 이미 지났습니다. 반영하면 지원 현황에 '마감' 단계로 기록만 합니다.`);
  }
  if (deadline.uncertain) warns.push("마감일이 'D-n' 처럼 상대 표시인데 기준 날짜가 없습니다. 지원 현황에 '확인 필요' 칩이 붙습니다.");

  /* ---- 링크 ---- */
  let url = ctx.ref ? ctx.ref.canonicalUrl : "";
  let key = ctx.ref ? ctx.ref.key : "";
  let site = ctx.ref ? ctx.ref.site : "paste";
  if (!url && s(src.url)) {
    const pr = parseJobLink(s(src.url));
    if (pr.ok) { url = pr.ref.canonicalUrl; key = pr.ref.key; site = pr.ref.site; }
  }
  if (!key) key = `paste:${stripWs(company + title).slice(0, 40)}`;

  const job = {
    key, site, url: safeHref(url) || "",
    company, title,
    employmentType: s(o.employmentType),
    career: { text: s(o.career && o.career.text), kind: CAREER_KINDS.includes(s(o.career && o.career.kind)) ? s(o.career.kind) : "" },
    education: { text: s(o.education && o.education.text),
                 minLevel: EDU_LEVELS.includes(s(o.education && o.education.minLevel)) ? s(o.education.minLevel) : "" },
    locations: list(o.locations).slice(0, 10),
    salaryText: s(o.salaryText),
    deadline,
    duties: duties.slice(0, 30),
    requirements: [...must.map((t) => ({ text: t, must: true })), ...prefer.map((t) => ({ text: t, must: false }))].slice(0, 40),
    preferNote: s(o.preferNote),
    keywords: list(o.keywords).slice(0, 20),
    process: list(o.process).slice(0, 10),
    source: { site, readMethod: readMethod === "none" ? ctx.mode : readMethod, readAt: s(src.readAt) || today,
              id: ctx.ref ? ctx.ref.id || "" : "" },
    notFound,
    expired,
    /* 미리보기에서 캡처와 대조할 때만 씁니다. upsertJobPosting 은 이 칸을 저장하지 않습니다 */
    transcript: ctx.mode === "capture" ? transcript.slice(0, 20000) : "",
  };
  if (!job.requirements.length && ctx.mode === "mcp") {
    warns.push("사람인 MCP 결과에는 자격요건이 없습니다. 요구역량을 채우려면 [본문 붙여넣기] 로 한 번 더 읽으세요 — 같은 공고로 합쳐집니다.");
  }

  return { blocks, warns, data: job, needAck, ackText: "공고 원문과 대조해 확인했습니다" };
}
