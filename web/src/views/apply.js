import { ownerKey, appKey } from "../materials.js";
import { liveApplications } from "../progress.js";
import { activeStage, STAGES, FLOW, RESULTS, reachedIdx, applyStats } from "../lib/applications.js";
import { S, materials, commit, saveData, uid, daysUntil, todayStr } from "../store.js";
import { esc, attr, when, confirmAsk, emptyState, meter } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { uiGet, uiSet } from "../ui/uistate.js";
import { ddayHTML } from "../ui/dday.js";
import { safeHref } from "../jobs/link.js";
import { DOCS_TEMPLATE } from "../seed.js";

function filtered() {
  const f = uiGet("apply.filter", "all");
  const list = S.applications.map((a, i) => ({ a, i }));
  const keep = f === "all" ? list
    : f === "done" ? list.filter(({ a }) => ["마감", "종료"].includes(a.stage))
    : list.filter(({ a }) => f === "interest" ? a.stage === "관심" : activeStage(a));
  /* 마감 가까운 순, 날짜 없는 건 뒤로 */
  return keep.sort((x, y) => {
    const dx = daysUntil(x.a.deadline && x.a.deadline.iso);
    const dy = daysUntil(y.a.deadline && y.a.deadline.iso);
    if (dx === null && dy === null) return 0;
    if (dx === null) return 1;
    if (dy === null) return -1;
    return dx - dy;
  });
}

function rowHTML({ a, i }) {
  const p = `applications.${i}`;
  const href = safeHref(a.url);
  /* 다시 그린 뒤에도 포커스가 같은 칸으로 돌아오게 항목마다 고정 id (정렬 순서가 바뀌어도 따라감) */
  const k = String(a.id || `i${i}`).replace(/[^A-Za-z0-9_-]/g, "_");
  const far = reachedIdx(a);
  return `
    <tr>
      <td data-label="회사 · 직무">
        <div style="font-weight:600">${href ? `<a href="${attr(href)}" target="_blank" rel="noopener noreferrer">${esc(a.company || "회사명 없음")}</a>` : esc(a.company || "회사명 없음")}</div>
        <div class="hint">${esc(a.title || "")}</div>
        <button type="button" class="linkish" data-act="app-material" data-id="${attr(a.id)}">지원 자료</button>
        ${when(ownerKey(S, a) === appKey(a.id) && S.jds.length,
          `<button type="button" class="linkish" data-act="app-link" data-id="${attr(a.id)}">공고 연결</button>`)}
        ${when(a.fit && a.fit.score !== null && a.fit.score !== undefined, () => `
          <span class="chip ${a.fit.score >= 80 ? "chip-moss" : a.fit.score >= 60 ? "chip-slate" : ""}" style="margin-top:4px"
                title="${attr([`AI 적합도 (${a.fit.asOf || ""}, 검색 카드 기준)`, ...(a.fit.reasons || [])].join("\n"))}">적합도 ${a.fit.score}${a.fit.cross ? " · 교차 확인" : ""}</span>`)}
      </td>
      <td data-label="단계">
        <select id="ap-${k}-stage" data-bind="${p}.stage" aria-label="단계">${STAGES.map((s) => `<option${s === a.stage ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>
        ${when(a.stage === "종료", `<select id="ap-${k}-result" data-bind="${p}.result" aria-label="결과" class="sub-input">
          ${RESULTS.map((r) => `<option value="${attr(r)}"${r === a.result ? " selected" : ""}>${esc(r || "결과 선택")}</option>`).join("")}</select>`)}
        ${when(["종료", "마감"].includes(a.stage) && far >= 1, `<div class="hint" style="margin-top:2px">어디까지: ${esc(FLOW[far])}</div>`)}
      </td>
      <td data-label="마감" style="min-width:150px">
        <div>${ddayHTML(a.deadline)}</div>
        <input type="date" id="ap-${k}-dl" value="${attr(a.deadline && a.deadline.iso || "")}" data-apply-deadline="${i}" aria-label="마감일" class="sub-input">
      </td>
      <td data-label="지원일" style="min-width:140px"><input type="date" id="ap-${k}-at" value="${attr(a.appliedAt || "")}" data-bind="${p}.appliedAt" aria-label="지원일"></td>
      <td data-label="메모"><input type="text" id="ap-${k}-memo" value="${attr(a.memo || "")}" data-bind="${p}.memo" aria-label="메모" placeholder="면접 일정 · 쓴 자소서 버전"></td>
      <td class="tight"><button class="icon-btn icon-btn-danger" type="button" data-act="apply-del" data-i="${i}" title="삭제" aria-label="지원 기록 삭제"><span aria-hidden="true">✕</span></button></td>
    </tr>`;
}

export function render() {
  const st = applyStats(S.applications);
  const f = uiGet("apply.filter", "all");
  const rows = filtered();
  const docsDone = materials().docs.filter((d) => d.done).length;

  return `
    <div class="view-head">
      <h1>지원 현황</h1>
    </div>

    <div class="stack">
      <section class="panel"><div class="panel-body">
        <div class="figures">
          <div class="figure"><div class="figure-num">${st.total}</div><div class="figure-label">담은 곳</div></div>
          <div class="figure"><div class="figure-num">${st.applied}</div><div class="figure-label">지원한 곳</div></div>
          <div class="figure"><div class="figure-num">${st.passed}</div><div class="figure-label">서류 통과 이상</div></div>
          <div class="figure"><div class="figure-num">${st.rate}<small>%</small></div><div class="figure-label">서류 통과율</div></div>
          <div class="figure"><div class="figure-num">${st.offers}</div><div class="figure-label">최종 합격</div></div>
        </div>
      </div></section>

      <section class="panel panel-flush">
        <div class="panel-head"><h2>지원 목록</h2>
          <div class="row">
            ${[["all", "전체"], ["interest", "관심"], ["live", `전형 진행 중 ${liveApplications().length}`], ["done", "마감 · 종료"]].map(([k, t]) =>
              `<button type="button" class="chip chip-btn" data-act="apply-filter" data-f="${k}" aria-pressed="${k === f}">${t}</button>`).join("")}
          </div>
          <button class="btn btn-sm" type="button" data-act="apply-add">+ 직접 추가</button>
        </div>
        <div class="panel-body">
          ${rows.length === 0 ? emptyState("지원 기록이 없습니다", "",
              `<a class="btn btn-sm" href="#/jd">공고 담으러 가기</a>`)
            : `<div class="table-wrap"><table class="data responsive">
                <thead><tr><th>회사 · 직무</th><th>단계</th><th>마감</th><th>지원일</th><th>메모</th><th></th></tr></thead>
                <tbody>${rows.map(rowHTML).join("")}</tbody></table></div>`}
        </div>
      </section>

      <section class="panel panel-flush" id="submission-docs">
        <div class="panel-head"><h2>제출 서류</h2><span class="panel-hint">${docsDone} / ${materials().docs.length}</span>
          <button class="btn btn-sm" type="button" data-act="docs-add">+ 항목</button></div>
        <div class="panel-body">
          <div style="padding:12px 16px 4px">${meter("준비 완료", docsDone, materials().docs.length)}</div>
          ${materials().docs.length === 0 ? emptyState("제출 서류 목록이 비었습니다", "자주 필요한 10가지로 채울 수 있습니다.",
              `<button class="btn btn-sm" type="button" data-act="docs-template">기본 목록 채우기</button>`)
            : `<div class="rows">${materials().docs.map((d, i) => { const k = String(d.id || `i${i}`).replace(/[^A-Za-z0-9_-]/g, "_"); return `
              <div class="row-item">
                <input type="checkbox" id="doc-${k}" data-bind="docs.${i}.done" aria-label="${attr(d.name)} 준비 완료" data-rerender="1" ${d.done ? "checked" : ""}>
                <div class="row-item-main">
                  <input type="text" id="doc-${k}-name" class="plain-input row-item-title${d.done ? " is-done" : ""}" value="${attr(d.name)}"
                         data-bind="docs.${i}.name" aria-label="제출 서류 이름">
                  <input type="text" id="doc-${k}-where" class="plain-input row-item-sub" value="${attr(d.where || "")}"
                         data-bind="docs.${i}.where" placeholder="어디서 받는지" aria-label="받는 곳">
                  ${when(d.memo, `<div class="row-item-sub">${esc(d.memo)}</div>`)}
                </div>
                <button class="icon-btn icon-btn-danger" type="button" data-act="docs-del" data-i="${i}" title="삭제" aria-label="제출 서류 삭제"><span aria-hidden="true">✕</span></button>
              </div>`; }).join("")}</div>`}
        </div>
      </section>
    </div>`;
}

let mounted = false;
export function mount() {
  if (mounted) return;
  mounted = true;
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;

    /* 단계를 바꿀 때마다 '가 본 가장 먼 단계' 를 남깁니다 (bind.js 가 stage 를 먼저 씁니다) */
    const sm = /^applications\.(\d+)\.stage$/.exec(t.dataset.bind || "");
    if (sm) {
      const a = S.applications[Number(sm[1])];
      if (a && FLOW.indexOf(a.stage) > FLOW.indexOf(a.reached || "")) { a.reached = a.stage; saveData(); }
      return;
    }

    if (t.dataset.applyDeadline === undefined) return;
    const a = S.applications[Number(t.dataset.applyDeadline)];
    if (!a) return;
    /* 직접 고른 날짜는 확실한 날짜입니다 → '확인 필요' 칩을 뗍니다 */
    a.deadline = { ...(a.deadline || {}), iso: t.value, kind: t.value ? "date" : "", uncertain: false };
    a.updatedAt = todayStr();
    /* 연결된 공고의 마감일도 같이 고칩니다 (공고 → 지원 현황 방향은 jd.js 가 합니다) */
    const jd = S.jds.find((j) => j.id === a.jdId);
    if (jd) jd.deadline = { ...(jd.deadline || {}), iso: a.deadline.iso, kind: a.deadline.kind, uncertain: false };
    saveData();
    rerender();
  });
}

export const actions = {
  "apply-filter": ({ dataset }) => { uiSet("apply.filter", dataset.f); rerender(); },
  "apply-add": async () => {
    const { openModal, closeModal } = await import("../ui/dom.js");
    openModal({
      title: "지원 직접 추가",
      bodyHTML: `
        <form data-apply-form novalidate>
          <div class="fields">
            <div class="field"><label for="ap-n-c">회사</label><input id="ap-n-c" type="text"></div>
            <div class="field"><label for="ap-n-t">직무</label><input id="ap-n-t" type="text"></div>
            <div class="field"><label for="ap-n-d">마감일</label><input id="ap-n-d" type="date"></div>
          </div>
          <p class="form-error" role="alert" data-err hidden></p>
          <div class="modal-actions"><button class="btn" type="button" data-close>취소</button>
            <button class="btn btn-primary" type="submit" data-ok>추가</button></div>
        </form>`,
      onMount(root) {
        const form = root.querySelector("[data-apply-form]");
        const err = root.querySelector("[data-err]");
        form.addEventListener("input", () => { err.hidden = true; err.textContent = ""; });
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          const company = root.querySelector("#ap-n-c").value.trim();
          const title = root.querySelector("#ap-n-t").value.trim();
          const iso = root.querySelector("#ap-n-d").value;
          if (!company && !title) {
            err.textContent = "회사 또는 직무를 하나 이상 입력해 주세요.";
            err.hidden = false;
            root.querySelector("#ap-n-c").focus();
            return;
          }
          commit("지원 추가", () => {
            S.applications.push({ id: uid("ap"), key: `manual:${uid("m")}`, jdId: "", site: "manual", company, title, url: "",
              deadline: { iso, text: "", kind: iso ? "date" : "", uncertain: false },
              stage: "관심", result: "", memo: "", appliedAt: "", createdAt: todayStr(), updatedAt: todayStr() });
            S.groupId = appKey(S.applications.at(-1).id);
          });
          uiSet("apply.filter", "all");
          closeModal();
          rerender();
        });
      },
    });
  },
  "apply-del": async ({ dataset }) => {
    const a = S.applications[Number(dataset.i)];
    if (!a) return;
    const ok = await confirmAsk({ title: "지원 기록을 삭제하시겠습니까?", okText: "삭제", danger: true });
    if (!ok || !S.applications.includes(a)) return;
    commit("지원 기록 삭제", () => { S.applications.splice(S.applications.indexOf(a), 1); });
    rerender();
  },
  "docs-add": () => {
    materials().docs.push({ id: uid("dc"), name: "새 제출 서류", where: "", done: false, memo: "" });
    saveData();
    rerender();
  },
  "docs-del": async ({ dataset }) => {
    const doc = materials().docs[Number(dataset.i)];
    if (!doc) return;
    if (String(doc.name || "").trim() && doc.name !== "새 제출 서류") {
      const ok = await confirmAsk({ title: "제출 서류 항목을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    const list = materials().docs;
    if (!list.includes(doc)) return;
    commit("제출 서류 삭제", () => { list.splice(list.indexOf(doc), 1); });
    rerender();
  },
  "docs-template": () => {
    commit("제출 서류 기본 목록", () => { materials().docs = DOCS_TEMPLATE(); });
    rerender();
  },
};
