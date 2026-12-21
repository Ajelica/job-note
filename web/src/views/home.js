import { ownerKey, jobKey } from "../materials.js";
import { S, materials, chooseGroup, daysUntil, saveData } from "../store.js";
import { esc, attr, when, openModal, closeModal } from "../ui/dom.js";
import { activeJd, overview } from "../progress.js";
import { icon } from "../ui/icons.js";
import { uiSet } from "../ui/uistate.js";
import { renderBridge, bridgeActions } from "../ui/bridge.js";
import { READY_ID, readinessHTML } from "../research/readiness.js";

function summary(path, symbol, label, count, unit) {
  return `<a href="#/${path}" ${path === "apply" ? 'data-act="show-live"' : ""}>
    <span>${icon(symbol)}${label}</span><strong>${count}</strong> ${unit}</a>`;
}

function entries() {
  const jobs = new Map(S.jds.map(j => [j.id, j]));
  const rows = [];
  for (const app of S.applications) {
    const job = jobs.get(app.jdId);
    jobs.delete(app.jdId);
    if (!["종료","마감"].includes(app.stage)) rows.push({ app, job });
  }
  for (const job of jobs.values()) rows.push({ job });
  const order = row => {
    const days = daysUntil((row.app || row.job).deadline?.iso);
    return days === null ? Infinity : days < 0 ? 100000 - days : days;
  };
  return rows.sort((a,b) => order(a) - order(b));
}

function documentStatus(docs) {
  if (!docs.length) return "—";
  const done = docs.filter(d => d.done).length;
  return `<span class="doc-track"><i style="width:${100 * done / docs.length}%" class="${done === docs.length ? "complete" : ""}"></i></span> ${done}/${docs.length}`;
}

function docsFor(job, app) {
  return materials(job ? jobKey(job.id) : ownerKey(S, app)).docs;
}

function dueText(dl) {
  const d = dl || {};
  if (d.kind === "until_filled" || d.kind === "always") return d.text || "채용시 마감";
  return d.iso || d.text || "미정";
}

function dueHTML(dl) {
  const d = dl || {};
  if (d.kind === "until_filled" || d.kind === "always") return esc(d.text || "채용시 마감");
  const iso = d.iso;
  const n = daysUntil(iso);
  if (n === null) return esc(d.text || "미정");
  if (n < 0) return `<span class="dday-past">${esc(iso.slice(5).replace("-", "."))}</span> <span class="hint">${-n}일 지남</span>`;
  return `${esc(iso.slice(5).replace("-", "."))} <b class="${n <= 3 ? "urgent" : ""}">${n ? "D-" + n : "오늘 마감"}</b>`;
}

function rowHTML({ app, job }) {
  const { id, company, title } = job || app;
  const stage = app?.stage || "미지원";
  const name = String(company || "");
  const mark = [...(name || "?").replace(/^(?:\(주\)|㈜|주식회사)?\s*(?:샘플(?=.))?/, "")][0] || "?";
  const color = ["#C13A14", "#1F6B4F", "#3B4A5A", "#8A5A00", "#323437", "#5E4B3C"][[...name].reduce((n, c) => n + c.codePointAt(0), 0) % 6];
  return `<button class="job-grid job" type="button" data-act="open-entry" data-id="${attr(id)}" data-kind="${job ? "job" : "app"}">
    <span class="job-title"><span class="company-mark" style="background:${color}" aria-hidden="true">${esc(mark)}</span>
      <span><b>${esc(company || "회사명 없음")}</b><small>${esc(title || "직무 미입력")}</small></span></span>
    <span><span class="stage" data-stage="${attr(stage)}">${esc(stage)}</span></span>
    <span class="doc-status">${documentStatus(docsFor(job, app))}</span>
    <span class="due">${dueHTML((app || job).deadline)}</span>
    ${icon("right")}</button>`;
}

function openEntry({ dataset }) {
  const row = entries().find(({ app, job }) => (dataset.kind === "job" ? job : app)?.id === dataset.id);
  if (!row) return;
  const { job, app } = row;
  const { company, title } = job || app;
  openModal({
    title: [company, title].filter(Boolean).join(" · ") || "지원 상세",
    bodyHTML: `<p>${esc(app?.stage || "미지원")} · 마감 ${esc(dueText((app || job).deadline))}</p>
      <h3>제출 서류</h3>
      <div class="stack-s">${docsFor(job, app).map(d => `<span>${d.done ? "✓" : "○"} ${esc(d.name)}</span>`).join("") || "등록한 서류가 없습니다."}</div>
      ${when(app?.memo, `<p>${esc(app?.memo)}</p>`)}
      <div class="modal-actions">${when(job, '<a class="btn" href="#/jd">공고</a>')}
        <a class="btn btn-primary" href="#/apply">지원 현황</a></div>`,
    onMount(root) {
      root.querySelectorAll("a").forEach(a => a.onclick = () => {
        chooseGroup(job ? jobKey(job.id) : ownerKey(S, app)); saveData();
        uiSet("apply.filter", "all");
        if (a.getAttribute("href") === "#/jd") uiSet("jd.scrollEditor", true);
        closeModal();
      });
    },
  });
}

export const actions = {
  ...bridgeActions, "open-entry": openEntry,
  "show-live": () => uiSet("apply.filter", "live"),
  "show-all": () => uiSet("apply.filter", "all"),
};

export function render() {
  const rows = entries();
  const counts = overview();
  const jd = activeJd();
  const today = new Date().toLocaleDateString("ko-KR", { dateStyle: "full" });
  return `<div class="dashboard">
    <div class="dash-head"><div><h1>전체 현황</h1><span>${today}</span></div>
      <a class="btn btn-primary" href="#/jd">${icon("plus")}공고 추가</a></div>
    <section class="overview" aria-label="전체 현황">
      ${summary("jd","bookmark","저장한 공고", counts.jd, "건")}
      ${summary("apply","case","전형 진행 중", counts.apply, "건")}
      ${summary("resume","file","이력서", counts.resume, "항목")}
      ${summary("cover","pen","자기소개서", counts.written, "/ " + counts.total + " 문항")}
    </section>
    <section class="job-list">
      <div class="dash-head"><h2>지원 현황 <small>${rows.length}</small></h2>
        <a href="#/apply" data-act="show-all">전체 보기 ${icon("right")}</a></div>
      <div class="job-grid column-names"><span>회사 · 직무</span><span>단계</span><span class="doc-status">제출 서류</span><span class="due">마감일</span></div>
      ${rows.length ? rows.map(rowHTML).join("") : '<p class="empty-list">진행 중인 공고가 없습니다.</p>'}
    </section>
    <section class="home-more">
      <label for="home-notes">메모</label>
      <textarea id="home-notes" rows="3" data-bind="notes">${esc(S.notes)}</textarea>
      ${when(jd, () => `<h2>지원 준비도 · ${esc(jd.company)} ${esc(jd.title)}</h2>
        ${readinessHTML(jd.readiness)}${renderBridge(READY_ID, { collapsed: true })}`)}
    </section>
  </div>`;
}
