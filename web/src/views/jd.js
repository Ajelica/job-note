import { removePosting, chooseJob } from "../store.js";
/* ============================================================
   views/jd.js — 공고 · 직무분석
   ------------------------------------------------------------
   맨 위: 공고 링크 붙여넣는 칸 (사람인 URL은 서버에서 바로 불러오기 지원)
   그 아래: 본문 붙여넣기 / 캡처 / 수동 MCP / AI 링크 열기 브릿지
   그다음: 담은 공고 목록 · 선택한 공고 편집 · 실공고 불러오기 + AI 적합도 점수
   ============================================================ */

import { S, commit, saveData, uid, todayStr } from "../store.js";
import { esc, attr, when, toast, confirmAsk, emptyState, note } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { uiGet, uiSet } from "../ui/uistate.js";
import { createBridge, renderBridge, bridgeActions, resetBridge } from "../ui/bridge.js";
import { ddayHTML } from "../ui/dday.js";
import { parseJobLink, safeHref, RIGHT_SHAPE, SITES, detailUrl } from "../jobs/link.js";
import { buildJobPrompt, validateJobImport } from "../jobs/bridge-job.js";
import { upsertJobPosting } from "../jobs/apply-job.js";
import { JOB_SEARCH_ID } from "../research/jobs.js";
import { COMPANY_ID, companyFactsHTML } from "../research/company.js";
import { isDummyCompany } from "../jobs/company-guard.js";
import { meVal } from "../me.js";
import { evidenceMap } from "../progress.js";
import { demo } from "../lib/storage.js";

const MODE_LABEL = {
  paste:   { t: "본문 붙여넣기", d: "공고에서 복사한 본문을 사용합니다." },
  capture: { t: "캡처 이미지", d: "AI에 공고 이미지와 프롬프트를 함께 보냅니다." },
  mcp:     { t: "사람인 MCP (수동)", d: "외부 Claude에 사람인 MCP가 연결된 경우에만 씁니다." },
  browse:  { t: "AI로 링크 열기", d: "웹 검색을 지원하는 AI가 필요합니다." },
};

const ref = () => uiGet("jd.ref", null);

/* 캡처 이미지 — 메모리에만 둡니다 (저장·백업 안 함). AI 결과와 나란히 대조하는 용도 */
const capImages = [];
const CAP_MAX = 8;

function addCapture(file) {
  if (!file || !/^image\//.test(file.type)) return false;
  if (file.size > 15 * 1024 * 1024) { toast("이미지가 너무 큽니다 (15MB 이하).", "bad"); return false; }
  if (capImages.length >= CAP_MAX) { toast(`캡처는 ${CAP_MAX}장까지 붙일 수 있습니다.`, "bad"); return false; }
  capImages.push({ url: URL.createObjectURL(file), name: file.name || `캡처 ${capImages.length + 1}` });
  return true;
}

function clearCaptures() {
  for (const c of capImages) URL.revokeObjectURL(c.url);
  capImages.length = 0;
}

function capturesHTML({ big = false } = {}) {
  if (!capImages.length) return "";
  return `<div class="row" style="gap:8px;align-items:flex-start">${capImages.map((c, i) => `
    <figure style="margin:0;position:relative;${big ? "width:100%" : "width:96px"}">
      <img src="${attr(c.url)}" alt="공고 캡처 ${i + 1}" style="width:100%;border:1px solid var(--rule);border-radius:6px;display:block">
      ${when(!big, `<button type="button" class="icon-btn icon-btn-danger" data-act="jd-cap-del" data-i="${i}" aria-label="캡처 이미지 삭제" title="삭제"
          style="position:absolute;top:2px;right:2px;background:var(--surface)"><span aria-hidden="true">✕</span></button>`)}
    </figure>`).join("")}</div>`;
}
function mode() {
  const m = uiGet("jd.mode", "");
  if (m) return m;
  const r = ref();
  if (r && r.site === "saramin" && r.id) return "paste";
  if (r && !r.isSearchPage) return "browse";
  return "paste";
}

function parseLinkNow() {
  const raw = uiGet("jd.link", "");
  if (!raw.trim()) { uiSet("jd.ref", null); uiSet("jd.err", ""); return; }
  const r = parseJobLink(raw);
  if (r.ok) {
    uiSet("jd.ref", r.ref);
    uiSet("jd.err", "");
    uiSet("jd.fromText", r.fromText);
    uiSet("jd.mode", "");
  } else {
    uiSet("jd.ref", null);
    uiSet("jd.err", r.msg);
  }
  resetBridge("ai-job");
}

createBridge({
  id: "ai-job",
  title: "AI로 공고 읽기",
  steps: [
    "프롬프트를 복사해 AI에 붙여넣습니다.",
    "응답을 붙여넣고 공고와 대조합니다.",
  ],
  ctx: () => ({ mode: mode(), ref: ref(), pasted: uiGet("jd.pasted", ""), today: todayStr(), images: capImages.length }),
  ready: ({ mode: m, ref: r, pasted }) => {
    if (r && r.isSearchPage) {
      return { ok: false, html: note("signal", "검색 결과 목록 주소입니다",
        `<p style="margin:0">공고 상세 페이지 주소를 붙여넣어 주세요.
          ${RIGHT_SHAPE[r.site] ? `<br>올바른 모양: <code>${esc(RIGHT_SHAPE[r.site])}</code>` : ""}</p>`) };
    }
    if (m === "paste") {
      return pasted.replace(/\s/g, "").length >= 50 ? { ok: true }
        : { ok: false, html: `<p class="hint compact-hint">공고 본문을 50자 이상 입력해 주세요.</p>` };
    }
    if (m === "capture") return { ok: true };
    if (!r) return { ok: false, html: `<p class="hint compact-hint">공고 주소를 입력해 주세요.</p>` };
    if (m === "mcp" && !(r.site === "saramin" && r.id)) {
      return { ok: false, html: `<p class="hint compact-hint">사람인 MCP는 공고번호(rec_idx)가 있는 사람인 링크에서만 씁니다.</p>` };
    }
    return { ok: true };
  },
  buildPrompts: (c) => [{ title: `프롬프트 — ${MODE_LABEL[c.mode].t}`, text: buildJobPrompt(c.mode, c) }],
  validate: (text, c) => validateJobImport(text, c),
  preview(job) {
    const opts = { toJd: uiGet("jd.opt.toJd", true), toApply: uiGet("jd.opt.toApply", true), toKeywords: uiGet("jd.opt.toKeywords", false) };
    const exists = S.jds.some((j) => j.key === job.key) || S.applications.some((a) => a.key === job.key);
    const must = job.requirements.filter((r) => r.must);
    const pref = job.requirements.filter((r) => !r.must);
    const compare = mode() === "capture" && (job.transcript || capImages.length) ? `
      <div class="${capImages.length && job.transcript ? "split" : ""}" style="gap:12px">
        ${when(capImages.length, () => `<div><div class="section-label">내 캡처</div>
          <div style="max-height:420px;overflow:auto;border:1px solid var(--rule);border-radius:6px;padding:6px">${capturesHTML({ big: true })}</div></div>`)}
        ${when(job.transcript, () => `<div><div class="section-label">AI가 옮겨 적은 글 — 캡처와 대조</div>
          <div style="max-height:420px;overflow:auto;white-space:pre-wrap;font-size:13px;border:1px solid var(--rule);border-radius:6px;padding:8px;background:var(--surface)">${esc(job.transcript)}</div></div>`)}
      </div>` : "";
    return `
      <div class="stack-s">
        ${compare}
        <div>
          <div class="hint">${esc(job.source.readMethod)} · ${esc(job.site)}${job.source.id ? ` · ${esc(job.source.id)}` : ""}</div>
          <div style="font-weight:700;font-size:17px">${esc(job.title || "제목 없음")}</div>
          <div>${esc(job.company || "회사명 없음")} ${when(job.locations.length, ` · ${esc(job.locations.join(", "))}`)}</div>
          <div class="row" style="margin-top:4px">
            ${ddayHTML(job.deadline)}
            ${when(job.career.text, `<span class="chip">${esc(job.career.text)}</span>`)}
            ${when(job.education.text, `<span class="chip">${esc(job.education.text)}</span>`)}
            ${when(job.employmentType, `<span class="chip">${esc(job.employmentType)}</span>`)}
            ${when(job.salaryText, `<span class="chip">${esc(job.salaryText)}</span>`)}
          </div>
        </div>
        ${when(job.duties.length, `<div><div class="section-label">주요업무 ${job.duties.length}</div>
          <ul style="margin:0">${job.duties.slice(0, 6).map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>`)}
        ${when(job.requirements.length, `<div><div class="section-label">요구역량 필수 ${must.length} · 우대 ${pref.length}</div>
          <div class="row">${job.requirements.slice(0, 12).map((r) => `<span class="chip ${r.must ? "chip-signal" : ""}">${esc(r.text)}</span>`).join("")}</div></div>`)}
        ${when(job.notFound.length, `<p class="hint compact-hint">못 찾은 항목: ${esc(job.notFound.join(", "))} — 비워 둡니다.</p>`)}
        ${when(exists, `<p class="hint compact-hint">이미 담긴 공고입니다. 반영하면 <b>단계·메모는 그대로</b> 두고 공고 내용과 마감일만 새로 고칩니다.</p>`)}
        <div class="row" style="gap:14px">
          <label class="row check-label"><input type="checkbox" data-ui="jd.opt.toJd" ${opts.toJd ? "checked" : ""}> 공고 목록에 추가</label>
          <label class="row check-label"><input type="checkbox" data-ui="jd.opt.toApply" ${opts.toApply ? "checked" : ""}> 지원 현황에 추가</label>
          <label class="row check-label"><input type="checkbox" data-ui="jd.opt.toKeywords" ${opts.toKeywords ? "checked" : ""}> 면접 질문용 키워드로 저장</label>
        </div>
      </div>`;
  },
  applyLabel: "공고 담기",
  apply(job) {
    const opts = { toJd: uiGet("jd.opt.toJd", true), toApply: uiGet("jd.opt.toApply", true), toKeywords: uiGet("jd.opt.toKeywords", false) };
    if (!opts.toJd && !opts.toApply) { toast("담을 곳을 하나 이상 골라주세요.", "bad"); return false; }
    const res = upsertJobPosting(job, opts);
    toast(res.messages.join(" "), "good", 6000);
    uiSet("jd.link", ""); uiSet("jd.ref", null); uiSet("jd.pasted", ""); uiSet("jd.mode", "");
    clearCaptures();
    return true;
  },
});

function linkPanel() {
  const r = ref();
  const err = uiGet("jd.err", "");
  const known = r ? S.jds.find((j) => j.key === r.key) : null;
  const fetching = uiGet("jd.saraminFetching", false);
  return `
    <section class="panel">
      <div class="panel-head"><h2>공고 링크 붙여넣기</h2>
        <span class="panel-hint">사람인 · 잡코리아 · 원티드 · 링크드인 · 잡플래닛 · 인크루트 · 캐치 · 고용24 · 회사 채용 페이지</span></div>
      <div class="panel-body stack-s">
        <div class="row" style="flex-wrap:nowrap">
          <input id="jd-link" type="url" inputmode="url" autocomplete="off" data-ui="jd.link"
                 aria-label="공고 링크" value="${attr(uiGet("jd.link", ""))}"
                 placeholder="https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=…"
                 style="font-size:15px;padding:10px 12px">
          <button class="btn btn-primary" type="button" data-act="jd-parse">확인</button>
        </div>
        <p class="hint compact-hint">앱 공유 문구("[사람인] 네이버 채용 https://…")를 통째로 붙여넣어도 됩니다.</p>
        ${when(err, note("signal", "", `<p style="margin:0">${esc(err)}</p>`))}
        ${when(r, () => `
          <div class="row-item" style="border:1px solid var(--rule);border-radius:var(--r-control)">
            <div class="row-item-main">
              <div class="row-item-title">${esc(r.siteLabel)} ${r.id ? `· 공고번호 ${esc(r.id)}` : "· 공고번호 없음"}
                ${when(uiGet("jd.fromText", false), `<span class="chip chip-slate">문구에서 주소를 찾았습니다</span>`)}</div>
              <div class="row-item-sub mono" style="overflow-wrap:anywhere">${esc(r.canonicalUrl)}</div>
              ${when(r.warn, `<div class="hint" style="color:var(--amber)">${esc(r.warn)}</div>`)}
              ${when(known, `<div class="hint">이미 저장한 공고입니다.</div>`)}
            </div>
            <div class="row-item-side row">
              ${when(r.site === "saramin" && r.id && !demo, `<button class="btn btn-primary btn-sm" type="button" data-act="jd-saramin-fetch"${fetching ? " disabled" : ""}>${fetching ? "불러오는 중…" : "사람인에서 바로 불러오기"}</button>`)}
              ${when(detailUrl(r), () => `<a class="btn btn-sm" href="${attr(detailUrl(r))}" target="_blank" rel="noopener noreferrer"
                  title="공고 본문">본문만 열기</a>`)}
              <button class="btn btn-ghost btn-sm" type="button" data-act="jd-link-clear">삭제</button></div>
          </div>`)}
      </div>
    </section>`;
}

function modePanel() {
  const m = mode();
  const r = ref();
  const order = ["paste", "capture", "mcp", "browse"];
  const det = detailUrl(r);
  return `
    <section class="panel">
      <div class="panel-head"><h2>어떻게 읽을까요</h2>
      </div>
      <div class="panel-body stack-s">
        <div class="modes" role="group" aria-label="읽는 방법">
          ${order.map((k) => `<button class="mode${k === "paste" ? " mode-best" : ""}" type="button"
              data-act="jd-mode" data-mode="${k}" aria-pressed="${k === m}"
              ${k === "mcp" && !(r && r.site === "saramin" && r.id) ? `title="사람인 링크일 때 씁니다"` : ""}>${esc(MODE_LABEL[k].t)}</button>`).join("")}
        </div>
        <p class="hint compact-hint">${esc(MODE_LABEL[m].d)}</p>
        ${when(m === "paste", `
          <div class="field field-wide">
            <label for="jd-pasted">공고 본문</label>
            <textarea id="jd-pasted" rows="7" data-ui="jd.pasted" data-rerender="1" data-live="1"
              placeholder="[회사 소개] … [주요업무] … [자격요건] … [우대사항] … [마감일] …">${esc(uiGet("jd.pasted", ""))}</textarea>
          </div>
          <div class="row hint">
            ${det ? `<a href="${attr(det)}" target="_blank" rel="noopener noreferrer">본문만 열기</a>` : ""}
            <button type="button" class="linkish" data-act="jd-mode" data-mode="capture">이미지로 가져오기</button>
          </div>`)}
        ${when(m === "capture", () => `
          <div class="hint">화면 캡처 <kbd>Win</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd></div>
          <div class="drop" id="cap-zone" tabindex="0" style="padding:14px">
            <div class="drop-title" style="font-size:14px">대조할 이미지 붙여넣기 <kbd>Ctrl</kbd> + <kbd>V</kbd></div>
            <div class="drop-formats">저장 안 됨 · 최대 ${CAP_MAX}장</div>
            ${when(capImages.length, () => `<div style="margin-top:10px">${capturesHTML()}</div>
              <button type="button" class="linkish" data-act="jd-cap-clear" style="margin-top:6px">캡처 모두 삭제</button>`)}
          </div>`)}
        ${renderBridge("ai-job")}
        <p class="hint compact-hint">
          공고 원문과 AI가 인용한 문장을 대조해 주세요.
        </p>
      </div>
    </section>`;
}

function listPanel() {
  const active = S.activeJdId;
  const hasSaramin = S.jds.some(j => j.site === "saramin" && /^\d{5,10}$/.test(String(j.source?.id || "")));
  return `
    <section class="panel panel-flush">
      <div class="panel-head"><h2>담은 공고</h2><span class="panel-hint">${S.jds.length}건</span>
        ${when(hasSaramin && !demo, `<button class="btn btn-sm" type="button" data-act="jd-saramin-refresh">마감일 갱신</button>`)}
        <button class="btn btn-sm" type="button" data-act="jd-add-blank">+ 직접 적기</button></div>
      <div class="panel-body">
        ${S.jds.length === 0
          ? emptyState("저장한 공고가 없습니다.", "")
          : `<div class="rows">${S.jds.map((j) => {
              const reqs = (j.requirements || []).filter((r) => !r.retired);
              const href = safeHref(j.url);
              return `
                <div class="row-item">
                  <div class="row-item-main">
                    <div class="row-item-title">${j.id === active ? `<span class="chip chip-signal">선택됨</span> ` : ""}${esc(j.title || "제목 없음")}</div>
                    <div class="row-item-sub">${esc(j.company || "회사명 없음")} · 요구역량 ${reqs.length}
                      ${href ? ` · <a href="${attr(href)}" target="_blank" rel="noopener noreferrer">원문</a>` : (j.url ? ` · ${esc(j.url)}` : "")}</div>
                  </div>
                  <div class="row-item-side row">
                    ${ddayHTML(j.deadline)}
                    ${when(j.id !== active, `<button class="btn btn-sm" type="button" data-act="jd-target" data-id="${attr(j.id)}">선택</button>`)}
                    <button type="button" class="btn btn-sm" data-act="job-material" data-id="${attr(j.id)}">지원 자료</button>
                    <button class="icon-btn icon-btn-danger" type="button" data-act="jd-del" data-id="${attr(j.id)}" aria-label="공고 삭제" title="삭제"><span aria-hidden="true">✕</span></button>
                  </div>
                </div>`;
            }).join("")}</div>`}
      </div>
    </section>`;
}

function editorPanel() {
  const i = S.jds.findIndex((j) => j.id === S.activeJdId);
  if (i < 0) return "";
  const j = S.jds[i];
  const ev = evidenceMap(j);
  const p = `jds.${i}`;
  const reqs = j.requirements || [];
  const companySuggestions = uiGet("jd.companyHits", []);
  const coLooking = uiGet("jd.coLookupBusy", false);
  return `
    <section class="panel" id="jd-editor">
      <div class="panel-head"><h2>선택한 공고 — 직무 분석</h2>
        <span class="panel-hint">고치면 바로 저장됩니다</span></div>
      <div class="panel-body stack">
        <div class="fields">
          <div class="field"><label for="jd-e-company">회사</label>
            <input id="jd-e-company" type="text" list="dl-companies" value="${attr(j.company)}" data-bind="${p}.company">
            <datalist id="dl-companies">
              ${(Array.isArray(companySuggestions) ? companySuggestions : []).map(c => `<option value="${attr(c.name)}">${esc(c.industry || "")}</option>`).join("")}
            </datalist>
          </div>
          <div class="field"><label for="jd-e-title">공고 제목·직무</label>
            <input id="jd-e-title" type="text" value="${attr(j.title)}" data-bind="${p}.title"></div>
          <div class="field"><label for="jd-e-deadline">마감일</label>
            <input id="jd-e-deadline" type="date" value="${attr(j.deadline && j.deadline.iso || "")}" data-act-change="jd-deadline" data-i="${i}">
            <span class="hint">${ddayHTML(j.deadline)} ${when(j.deadline && j.deadline.text, ` · 공고 표기: ${esc(j.deadline.text)}`)}</span></div>
          <div class="field"><label for="jd-e-url">공고 주소</label>
            <input id="jd-e-url" type="url" value="${attr(j.url || "")}" data-act-change="jd-url" data-i="${i}"></div>
        </div>
        ${when(j.career && j.career.text || j.education && j.education.text || (j.locations || []).length, `
          <div class="row">
            ${when(j.career && j.career.text, `<span class="chip">경력 · ${esc(j.career.text)}</span>`)}
            ${when(j.education && j.education.text, `<span class="chip">학력 · ${esc(j.education.text)}</span>`)}
            ${when((j.locations || []).length, `<span class="chip">근무지 · ${esc(j.locations.join(", "))}</span>`)}
            ${when(j.salaryText, `<span class="chip">${esc(j.salaryText)}</span>`)}
          </div>`)}

        <div class="field field-wide"><label for="jd-e-duties">주요업무 — 한 줄에 하나</label>
          <textarea id="jd-e-duties" rows="4" data-bind="${p}.duties" data-lines="1">${esc((j.duties || []).join("\n"))}</textarea></div>

        <div>
          <div class="row" style="margin-bottom:6px">
            <div class="section-label" style="margin:0 auto 0 0">요구역량 — 필수 체크 · 근거 개수는 [역량 근거]에서 채웁니다</div>
            <button class="btn btn-sm" type="button" data-act="jd-req-add" data-i="${i}">+ 요구역량</button>
          </div>
          ${reqs.length === 0 ? `<p class="hint">등록한 요구역량이 없습니다.</p>` : `
          <div class="table-wrap"><table class="data responsive"><thead><tr>
            <th>요구역량</th><th class="tight">필수</th><th class="tight num">근거</th><th class="tight"></th></tr></thead><tbody>
            ${reqs.map((r, k) => `
              <tr${r.retired ? ` style="opacity:.55"` : ""}>
                <td data-label="요구역량">
                  <input type="text" id="jd-r-${k}" aria-label="요구역량 내용" value="${attr(r.text)}" data-bind="${p}.requirements.${k}.text">
                  ${when(r.retired, `<span class="chip" style="margin-top:4px">공고에서 없어짐 · 보관 중</span>`)}
                </td>
                <td data-label="필수" class="tight"><input type="checkbox" data-bind="${p}.requirements.${k}.must" ${r.must ? "checked" : ""} aria-label="필수"></td>
                <td data-label="근거" class="tight num">${(ev.get(r.id) || []).length}</td>
                <td class="tight">
                  ${r.retired
                    ? `<button class="btn btn-ghost btn-sm" type="button" data-act="jd-req-restore" data-i="${i}" data-k="${k}">되살리기</button>`
                    : `<button class="icon-btn icon-btn-danger" type="button" data-act="jd-req-del" data-i="${i}" data-k="${k}" aria-label="요구역량 삭제" title="삭제"><span aria-hidden="true">✕</span></button>`}
                </td>
              </tr>`).join("")}
          </tbody></table></div>`}
        </div>

        <div class="split">
          <div class="field"><label for="jd-e-kw">키워드 — 한 줄에 하나 (자소서·면접에서 씁니다)</label>
            <textarea id="jd-e-kw" rows="4" data-bind="${p}.keywords" data-lines="1">${esc((j.keywords || []).join("\n"))}</textarea></div>
          <div class="field"><label for="jd-e-proc">전형 절차 — 한 줄에 하나</label>
            <textarea id="jd-e-proc" rows="4" data-bind="${p}.process" data-lines="1">${esc((j.process || []).join("\n"))}</textarea></div>
        </div>
        <div class="field field-wide"><label for="jd-e-notes">메모</label>
          <textarea id="jd-e-notes" rows="2" data-bind="${p}.notes">${esc(j.notes || "")}</textarea></div>

        <div>
          <div class="row" style="margin-bottom:6px">
            <div class="section-label" style="margin:0 auto 0 0">회사 조사 — 자소서 지원 동기 · 면접에 씁니다</div>
            ${when(!demo && j.company && !isDummyCompany(j.company), `<button class="btn btn-sm" type="button" data-act="co-lookup"${coLooking ? " disabled" : ""}>${coLooking ? "조회 중…" : "공식 기업정보 바로 불러오기"}</button>`)}
          </div>
          ${companyFactsHTML(j, { editable: true }) || `<p class="hint" style="margin:0 0 8px">조사 기록이 없습니다.</p>`}
          <div style="margin-top:8px">${renderBridge(COMPANY_ID, { collapsed: true })}</div>
        </div>
      </div>
    </section>`;
}

function searchPanel() {
  const fetched = uiGet("jd.s.fetched", []);
  const fetching = uiGet("jd.s.fetching", false);
  const count = Array.isArray(fetched) ? fetched.length : 0;
  return `
    <details class="panel" ${uiGet("jd.searchOpen", false) ? "open" : ""} data-ui-details="jd.searchOpen">
      <summary class="panel-head"><h2>AI로 공고 찾기 + 점수</h2>
        <span class="panel-hint">실제 공고 불러오기 → 내 이력 기준 적합도 점수 → 골라 담기</span></summary>
      <div class="panel-body stack-s">
        <div class="fields">
          <div class="field field-wide"><label for="jd-s-kw">키워드 — 쉼표로 여러 개</label>
            <input id="jd-s-kw" type="text" data-ui="jd.s.keyword" data-rerender="1" value="${attr(uiGet("jd.s.keyword", meVal("job") || ""))}" placeholder="백엔드 신입, Java 개발, Flutter 앱"></div>
          <div class="field"><label for="jd-s-loc">지역</label>
            <input id="jd-s-loc" type="text" data-ui="jd.s.location" data-rerender="1" value="${attr(uiGet("jd.s.location", ""))}" placeholder="서울"></div>
          <div class="field"><label for="jd-s-car">경력</label>
            <input id="jd-s-car" type="text" data-ui="jd.s.career" data-rerender="1" value="${attr(uiGet("jd.s.career", "신입"))}"></div>
          <div class="field"><label for="jd-s-ex">제외할 말 — 쉼표로</label>
            <input id="jd-s-ex" type="text" data-ui="jd.s.exclude" data-rerender="1" value="${attr(uiGet("jd.s.exclude", ""))}" placeholder="파견, 영업"></div>
          <div class="field"><label for="jd-s-n">최대 개수</label>
            <input id="jd-s-n" type="number" min="5" max="30" step="5" data-ui="jd.s.count" data-rerender="1" value="${attr(uiGet("jd.s.count", 15))}"></div>
        </div>
        ${when(!demo, `<div class="row">
          <button class="btn btn-sm" type="button" data-act="jd-fetch-jobs"${fetching ? " disabled" : ""}>${fetching ? "불러오는 중…" : "1단계: 실제 공고 불러오기"}</button>
          ${count ? `<span class="chip chip-moss">실공고 ${count}건 확보됨</span>
            <button class="linkish" type="button" data-act="jd-clear-fetched">목록 비우기</button>` : `<span class="hint">먼저 사람인 실공고를 불러오면 AI가 목록 밖 가상 회사를 만들지 못합니다.</span>`}
        </div>`)}
        <p class="hint compact-hint">프롬프트에는 내 희망 직무·학력·경험 요약이 들어갑니다. <b>이름·연락처·주소는 넣지 않습니다.</b></p>
        ${renderBridge(JOB_SEARCH_ID)}
      </div>
    </details>`;
}

export function render() {
  return `
    <div class="view-head jd-heading">
      <h1>공고</h1>
      ${demo
        ? '<span class="hint">예제 탭에서는 사람인 검색이 비활성화됩니다</span>'
        : '<button type="button" class="btn btn-primary" data-act="saramin-search">사람인 검색</button>'}
    </div>
    <div class="stack">
      ${linkPanel()}
      ${modePanel()}
      ${listPanel()}
      ${editorPanel()}
      ${searchPanel()}
    </div>`;
}

let mounted = false;
let coTimer = null;
export function mount(root) {
  const input = root.querySelector("#jd-link");
  if (input) {
    input.addEventListener("paste", () => setTimeout(() => { uiSet("jd.link", input.value); parseLinkNow(); rerender(); }, 0));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { uiSet("jd.link", input.value); parseLinkNow(); rerender(); } });
  }
  const coInput = root.querySelector("#jd-e-company");
  if (coInput && !demo) {
    coInput.addEventListener("input", () => {
      clearTimeout(coTimer);
      const q = coInput.value.trim();
      if (q.length < 1) return;
      coTimer = setTimeout(async () => {
        try {
          const res = await fetch("/api/company", {
            method: "POST", credentials: "same-origin", redirect: "error",
            headers: { "Content-Type": "application/json", "X-Job-Note": "1" },
            body: JSON.stringify({ action: "search", q }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && Array.isArray(data?.items)) {
            uiSet("jd.companyHits", data.items);
            const dl = document.querySelector("#dl-companies");
            if (dl) dl.innerHTML = data.items.map(c => `<option value="${attr(c.name)}">${esc(c.industry || "")}</option>`).join("");
          }
        } catch { /* ignore autocomplete network error */ }
      }, 220);
    });
  }
  const zone = root.querySelector("#cap-zone");
  if (zone) {
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.dataset.over = "1"; });
    zone.addEventListener("dragleave", () => { zone.dataset.over = "0"; });
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.dataset.over = "0";
      let n = 0;
      for (const f of (e.dataTransfer && e.dataTransfer.files) || []) if (addCapture(f)) n += 1;
      if (n) rerender(); else toast("이미지 파일만 붙일 수 있습니다.", "bad");
    });
  }
  if (mounted) return;
  mounted = true;
  document.addEventListener("paste", (e) => {
    if (!location.hash.startsWith("#/jd") || mode() !== "capture") return;
    const files = [...((e.clipboardData && e.clipboardData.items) || [])]
      .filter((it) => it.kind === "file" && /^image\//.test(it.type)).map((it) => it.getAsFile());
    if (!files.length) return;
    e.preventDefault();
    let n = 0;
    for (const f of files) if (addCapture(f)) n += 1;
    if (n) { toast(`캡처 ${n}장을 붙였습니다.`, "good", 1800); rerender(); }
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.actChange) return;
    const j = S.jds[Number(t.dataset.i)];
    if (!j) return;
    if (t.dataset.actChange === "jd-deadline") {
      j.deadline = { ...(j.deadline || {}), iso: t.value, kind: t.value ? "date" : "", uncertain: false };
      const app = S.applications.find((a) => a.jdId === j.id);
      if (app) app.deadline = { ...j.deadline };
    } else if (t.dataset.actChange === "jd-url") {
      const v = t.value.trim();
      if (v && !safeHref(v)) { toast("http:// 나 https://로 시작하는 주소만 저장합니다.", "bad"); t.value = j.url || ""; return; }
      j.url = v;
    }
    saveData();
    rerender();
  });
}

export const actions = {
  ...bridgeActions,
  "saramin-search": async () => {
    const { openSaramin } = await import("../jobs/saramin.js");
    if (!demo && document.querySelector('#main[data-route="jd"]')) openSaramin();
  },

  "jd-saramin-fetch": async () => {
    const r = ref();
    if (!r || r.site !== "saramin" || !r.id) return;
    uiSet("jd.saraminFetching", true);
    rerender();
    try {
      const { fetchSaraminDetailClient } = await import("../jobs/saramin.js");
      const job = await fetchSaraminDetailClient(r.id);
      const res = upsertJobPosting(job, { toJd: true, toApply: true, toKeywords: false });
      if (job.isImageOnly) {
        if (job.rawText) uiSet("jd.pasted", job.rawText);
        uiSet("jd.mode", "capture");
        toast("기본 정보(회사·제목·마감일)는 불러왔습니다. 본문이 이미지이므로 캡처로 추가해 주세요.", "info", 6000);
      } else {
        uiSet("jd.link", ""); uiSet("jd.ref", null); uiSet("jd.pasted", ""); uiSet("jd.mode", "");
        toast(res.messages.join(" "), "good", 5200);
      }
    } catch {
      toast("사람인 공고 상세를 바로 불러오지 못했습니다. 본문을 붙여넣어 주세요.", "bad");
    } finally {
      uiSet("jd.saraminFetching", false);
      rerender();
    }
  },

  "jd-saramin-refresh": async () => {
    const { refreshSavedSaramin } = await import("../jobs/saramin.js");
    await refreshSavedSaramin();
  },

  "jd-fetch-jobs": async () => {
    const rawKw = uiGet("jd.s.keyword", meVal("job") || "");
    const firstKw = String(rawKw || "").split(/[,，\n]/).map(s => s.trim()).find(Boolean);
    if (!firstKw) { toast("먼저 키워드를 입력해 주세요.", "bad"); return; }
    uiSet("jd.s.fetching", true);
    rerender();
    try {
      const { searchSaraminForResearch } = await import("../jobs/saramin.js");
      const items = await searchSaraminForResearch({
        keyword: firstKw,
        location: uiGet("jd.s.location", ""),
        career: uiGet("jd.s.career", "신입"),
      });
      uiSet("jd.s.fetched", items);
      resetBridge(JOB_SEARCH_ID);
      toast(items.length ? `실제 공고 ${items.length}건을 불러왔습니다.` : "조건에 맞는 공고가 없습니다.", items.length ? "good" : "info");
    } catch (e) {
      toast(e?.message === "expired"
        ? "사람인 검색 연결이 필요합니다. 오른쪽 위 [사람인 검색]에서 연결하거나 Open API 키를 설정해 주세요."
        : "실제 공고를 불러오지 못했습니다.", "bad", 5000);
    } finally {
      uiSet("jd.s.fetching", false);
      rerender();
    }
  },

  "jd-clear-fetched": () => {
    uiSet("jd.s.fetched", []);
    resetBridge(JOB_SEARCH_ID);
    rerender();
  },

  "co-lookup": async () => {
    const j = S.jds.find((x) => x.id === S.activeJdId);
    if (!j || !j.company || isDummyCompany(j.company)) return;
    uiSet("jd.coLookupBusy", true);
    rerender();
    try {
      const res = await fetch("/api/company", {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json", "X-Job-Note": "1" },
        body: JSON.stringify({ action: "lookup", name: j.company }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.found) {
        toast("등록된 공식 기업정보를 찾지 못했습니다. 아래 AI 회사 조사를 이용해 주세요.", "info");
        return;
      }
      commit("공식 기업정보 불러오기", () => {
        const info = j.companyInfo || { summary: "", facts: [], asOf: "", updatedAt: "" };
        const existing = new Set((info.facts || []).map(f => `${f.kind}|${f.text}`));
        for (const f of data.facts || []) {
          if (!existing.has(`${f.kind}|${f.text}`)) info.facts.push(f);
        }
        if (data.summary && !info.summary) info.summary = data.summary;
        info.asOf = data.asOf || todayStr();
        info.updatedAt = todayStr();
        j.companyInfo = info;
      });
      resetBridge(COMPANY_ID);
      toast(`${data.name} 공식 정보 ${(data.facts || []).length}건을 반영했습니다.`, "good");
    } catch {
      toast("기업정보 조회 중 오류가 발생했습니다.", "bad");
    } finally {
      uiSet("jd.coLookupBusy", false);
      rerender();
    }
  },

  "jd-parse": () => {
    const el = document.querySelector("#jd-link");
    if (el) uiSet("jd.link", el.value);
    parseLinkNow();
    rerender();
  },

  "jd-cap-del": ({ dataset }) => {
    const [c] = capImages.splice(Number(dataset.i), 1);
    if (c) URL.revokeObjectURL(c.url);
    rerender();
  },

  "jd-cap-clear": () => { clearCaptures(); rerender(); },

  "co-fact-del": ({ dataset }) => {
    const j = S.jds.find((x) => x.id === S.activeJdId);
    if (!j || !j.companyInfo) return;
    commit("회사 조사 한 줄 삭제", () => { j.companyInfo.facts.splice(Number(dataset.i), 1); });
    rerender();
  },

  "jd-open-link": ({ dataset }) => {
    uiSet("jd.link", dataset.url || "");
    parseLinkNow();
    uiSet("jd.mode", "paste");
    rerender();
    setTimeout(() => {
      window.scrollTo({ top: 0 });
      document.querySelector("#jd-pasted")?.focus();
      toast("상단 [사람인에서 바로 불러오기] 또는 본문 붙여넣기를 이용해 주세요.", "info", 5200);
    }, 40);
  },

  "jd-link-clear": () => {
    uiSet("jd.link", ""); uiSet("jd.ref", null); uiSet("jd.err", ""); uiSet("jd.mode", "");
    resetBridge("ai-job");
    rerender();
  },

  "jd-mode": ({ dataset }) => {
    uiSet("jd.mode", dataset.mode);
    resetBridge("ai-job", { keepResponse: false });
    rerender();
    if (dataset.mode === "paste") setTimeout(() => document.querySelector("#jd-pasted")?.focus(), 30);
  },

  "jd-target": ({ dataset }) => {
    chooseJob(dataset.id);
    saveData();
    rerender();
  },

  "jd-del": async ({ dataset }) => {
    const j = S.jds.find((x) => x.id === dataset.id);
    if (!j) return;
    const ok = await confirmAsk({ title: "공고를 삭제하시겠습니까?", okText: "삭제", danger: true });
    if (!ok) return;
    if (!S.jds.includes(j)) return;
    commit("공고 삭제", () => removePosting(j.id));
    rerender();
  },

  "jd-add-blank": () => {
    commit("공고 직접 적기", () => {
      const jd = { id: uid("jd"), key: `manual:${uid("m")}`, company: "", title: "", employmentType: "",
        career: { text: "", kind: "" }, education: { text: "", minLevel: "" }, locations: [], salaryText: "",
        deadline: { text: "", iso: "", kind: "", asOf: "", uncertain: false }, url: "",
        source: { site: "manual", readMethod: "manual", readAt: todayStr() },
        duties: [], requirements: [], preferNote: "", keywords: [], process: [], notes: "" };
      S.jds.push(jd);
      chooseJob(jd.id);
    });
    rerender();
    setTimeout(() => document.querySelector("#jd-e-company")?.focus(), 30);
  },

  "jd-req-add": ({ dataset }) => {
    const j = S.jds[Number(dataset.i)];
    if (!j) return;
    j.requirements = j.requirements || [];
    j.requirements.push({ id: uid("rq"), text: "", must: true, retired: false });
    saveData();
    rerender();
    setTimeout(() => document.querySelector(`#jd-r-${j.requirements.length - 1}`)?.focus(), 30);
  },

  "jd-req-del": async ({ dataset }) => {
    const j = S.jds[Number(dataset.i)];
    const r = j && j.requirements[Number(dataset.k)];
    if (!r) return;
    const linked = S.experiences.filter((e) => (e.reqIds || []).includes(r.id)).length;
    if (linked) {
      const ok = await confirmAsk({ title: "요구역량을 삭제하시겠습니까?", text: `경험 ${linked}건과의 연결이 해제됩니다.`, okText: "삭제", danger: true });
      if (!ok) return;
    }
    const idx = j.requirements.indexOf(r);
    if (idx < 0) return;
    commit("요구역량 삭제", () => {
      j.requirements.splice(idx, 1);
      for (const e of S.experiences) e.reqIds = (e.reqIds || []).filter((x) => x !== r.id);
    });
    rerender();
  },

  "jd-req-restore": ({ dataset }) => {
    const r = S.jds[Number(dataset.i)]?.requirements[Number(dataset.k)];
    if (!r) return;
    r.retired = false;
    saveData();
    rerender();
  },
};

export { SITES };
