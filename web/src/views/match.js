import { S, commit, saveData, uid } from "../store.js";
import { esc, attr, when, toast, confirmAsk, emptyState, note, meter } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { uiGet, uiSet } from "../ui/uistate.js";
import { createBridge, renderBridge, bridgeActions } from "../ui/bridge.js";
import { activeJd, evidenceMap, evidenceRate } from "../progress.js";
import { parseJsonLoose } from "../lib/json.js";
import { stripWs } from "../lib/textnorm.js";

export const EXP_KINDS = ["프로젝트", "경력", "인턴", "현장실습", "아르바이트", "수업", "자격", "대외활동", "봉사", "기타"];

const EXP_SCHEMA = "jobkit-experience-v1";

createBridge({
  id: "ai-exp",
  title: "메모를 경험으로 정리하기 (AI)",
  steps: [
    "경험을 메모하고 프롬프트를 복사합니다.",
    "AI 응답에서 수치와 성과를 대조합니다.",
  ],
  ctx: () => ({ raw: uiGet("match.raw", ""), jd: activeJd() }),
  ready: ({ raw }) => (raw.replace(/\s/g, "").length >= 20 ? { ok: true }
    : { ok: false, html: `<p class="hint compact-hint">위 메모 칸에 20자 이상 적으면 프롬프트가 만들어집니다.</p>` }),
  buildPrompts: ({ raw, jd }) => {
    const reqs = jd ? (jd.requirements || []).filter((r) => !r.retired).map((r) => `- ${r.text}${r.must ? " (필수)" : ""}`).join("\n") : "(없음)";
    return [{ title: "프롬프트", text: `아래 [메모] 는 취업 준비생이 해 본 일을 적은 것입니다. 이력서·자기소개서에 쓸 "경험" 단위로 정리해 JSON 하나만 출력하세요. 설명·코드펜스 없이.

규칙
1. 메모에 없는 사실·숫자·성과를 절대 만들지 마세요. 숫자가 없으면 숫자 없이 쓰세요.
2. did(한 일)와 result(결과)는 한 줄에 하나, "~했습니다" 대신 "~함 / ~ 작성" 처럼 짧게.
3. reqs 에는 아래 [요구역량] 중 이 경험이 근거가 되는 것의 문장을 **그대로** 넣으세요. 억지로 붙이지 마세요.
4. kind 는 ${EXP_KINDS.join("|")} 중 하나.

형식:
{ "schema": "${EXP_SCHEMA}",
  "experiences": [ { "kind": "", "org": "", "period": "YYYY.MM ~ YYYY.MM", "title": "", "summary": "한 문장",
                     "did": [""], "result": [""], "reqs": [""] } ] }

[요구역량]
${reqs}

[메모]
<<<
${raw}
>>>` }];
  },
  validate(text, { raw, jd }) {
    const blocks = [];
    const warns = [];
    const p = parseJsonLoose(text);
    if (!p.ok) {
      blocks.push({ msg: `${esc(p.error)}${p.near ? `<br>문제 위치 근처: <code>${esc(p.near)}</code>` : ""}` });
      return { blocks, warns, data: null };
    }
    const o = p.value || {};
    if (o.schema !== EXP_SCHEMA) {
      blocks.push({ msg: `schema 가 <code>${esc(o.schema || "(없음)")}</code> 입니다. <code>${EXP_SCHEMA}</code> 이어야 합니다.` });
      return { blocks, warns, data: null };
    }
    const reqs = jd ? (jd.requirements || []).filter((r) => !r.retired) : [];
    const rawNums = new Set((raw.match(/\d+(?:\.\d+)?/g) || []));
    const invented = new Set();
    const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
    const exps = [];
    for (const e of Array.isArray(o.experiences) ? o.experiences : []) {
      if (!e || !String(e.title || "").trim()) continue;
      const did = list(e.did);
      const result = list(e.result);
      for (const line of [...did, ...result, String(e.summary || "")]) {
        for (const n of line.match(/\d+(?:\.\d+)?/g) || []) if (!rawNums.has(n)) invented.add(n);
      }
      const reqIds = list(e.reqs).map((t) => {
        const k = stripWs(t);
        const hit = reqs.find((r) => stripWs(r.text) === k) || reqs.find((r) => k && (stripWs(r.text).includes(k) || k.includes(stripWs(r.text))));
        return hit ? hit.id : null;
      }).filter(Boolean);
      exps.push({
        kind: EXP_KINDS.includes(e.kind) ? e.kind : "기타",
        org: String(e.org || "").trim(), period: String(e.period || "").trim(), title: String(e.title).trim(),
        summary: String(e.summary || "").trim(), did: did.join("\n"), result: result.join("\n"), reqIds: [...new Set(reqIds)],
      });
    }
    if (!exps.length) { blocks.push({ msg: "정리된 경험이 하나도 없습니다." }); return { blocks, warns, data: null }; }
    let needAck = false;
    if (invented.size) {
      warns.push(`메모에 없던 숫자가 들어 있습니다: <b>${esc([...invented].slice(0, 10).join(", "))}</b> — AI가 지어낸 성과일 수 있습니다. 반영 뒤 직접 고쳐 주세요.`);
      needAck = true;
    }
    return { blocks, warns, data: exps, needAck, ackText: "숫자를 확인했습니다" };
  },
  preview(exps) {
    return `<div class="rows">${exps.map((e) => `
      <div class="row-item"><div class="row-item-main">
        <div class="row-item-title">${esc(e.title)}</div>
        <div class="row-item-sub">${esc([e.kind, e.org, e.period].filter(Boolean).join(" · "))} · 연결 역량 ${e.reqIds.length}</div>
      </div></div>`).join("")}</div>`;
  },
  applyLabel: "경험으로 추가",
  apply(exps) {
    commit("AI로 경험 정리", () => {
      for (const e of exps) S.experiences.push({ id: uid("ex"), ...e });
    });
    uiSet("match.raw", "");
    toast(`경험 ${exps.length}건을 추가했습니다.`, "good");
    return true;
  },
});

function reqPanel(jd) {
  const map = evidenceMap(jd);
  const reqs = (jd.requirements || []).filter((r) => !r.retired);
  if (!reqs.length) {
    return `<section class="panel"><div class="panel-body">${emptyState("이 공고에 요구역량이 없습니다",
      "공고 화면에서 자격요건·우대사항을 한 줄씩 넣으세요.", `<a class="btn btn-sm" href="#/jd">공고 화면으로</a>`)}</div></section>`;
  }
  return `
    <section class="panel panel-flush">
      <div class="panel-head"><h2>요구역량별 근거</h2><span class="panel-hint">눌러서 펼치기</span></div>
      <div class="panel-body"><div class="rows">
        ${reqs.map((r) => {
          const exs = map.get(r.id) || [];
          const open = uiGet(`match.open.${r.id}`, false);
          return `
            <div class="row-item" style="display:block">
              <button type="button" class="linkish" style="text-decoration:none;display:flex;gap:10px;width:100%;align-items:baseline;color:var(--ink)"
                      data-act="match-open" data-id="${attr(r.id)}" aria-expanded="${open}">
                ${r.must ? `<span class="chip chip-signal">필수</span>` : `<span class="chip">우대</span>`}
                <span style="flex:1;text-align:left;font-weight:600">${esc(r.text || "(비어 있음)")}</span>
                <span class="${exs.length ? "" : "dday-soon"}" style="font-weight:700">근거 ${exs.length}</span>
              </button>
              ${when(open, `<div style="margin:8px 0 0 52px">
                ${exs.length ? exs.map((e) => `<div class="hint">· ${esc(e.title)} ${e.result ? `— ${esc(String(e.result).split("\n")[0])}` : ""}</div>`).join("")
                  : `<div class="hint">연결된 경험이 없습니다.</div>`}
              </div>`)}
            </div>`;
        }).join("")}
      </div></div>
    </section>`;
}

function expEntry(e, i, jd) {
  const p = `experiences.${i}`;
  const reqs = jd ? (jd.requirements || []).filter((r) => !r.retired) : [];
  return `
    <div class="entry">
      <div class="entry-head">
        <span class="entry-num">${i + 1}</span>
        <span class="entry-title">${esc(e.title || "새 경험")}</span>
        <button class="icon-btn icon-btn-danger" type="button" data-act="match-del" data-i="${i}" title="삭제" aria-label="경험 삭제"><span aria-hidden="true">✕</span></button>
      </div>
      <div class="fields">
        <div class="field"><label for="ex-${i}-kind">구분</label>
          <select id="ex-${i}-kind" data-bind="${p}.kind">${EXP_KINDS.map((k) => `<option${k === e.kind ? " selected" : ""}>${esc(k)}</option>`).join("")}</select></div>
        <div class="field"><label for="ex-${i}-org">기관·회사</label>
          <input id="ex-${i}-org" type="text" value="${attr(e.org)}" data-bind="${p}.org"></div>
        <div class="field"><label for="ex-${i}-period">기간</label>
          <input id="ex-${i}-period" type="text" value="${attr(e.period)}" data-bind="${p}.period" placeholder="2026.03 ~ 2026.06"></div>
        <div class="field field-wide"><label for="ex-${i}-title">제목</label>
          <input id="ex-${i}-title" type="text" value="${attr(e.title)}" data-bind="${p}.title" placeholder="교내 중고거래 앱 기획·운영 (팀 4인)"></div>
        <div class="field field-wide"><label for="ex-${i}-sum">한 줄 요약</label>
          <input id="ex-${i}-sum" type="text" value="${attr(e.summary)}" data-bind="${p}.summary"></div>
        <div class="field-wide split" style="gap:12px">
          <div class="field"><label for="ex-${i}-did">한 일 — 한 줄에 하나</label>
            <textarea id="ex-${i}-did" rows="4" data-bind="${p}.did">${esc(e.did)}</textarea></div>
          <div class="field"><label for="ex-${i}-res">결과 — 숫자로</label>
            <textarea id="ex-${i}-res" rows="4" data-bind="${p}.result" placeholder="성사율 34% → 46%">${esc(e.result)}</textarea></div>
        </div>
      </div>
      ${when(reqs.length, `
        <div style="margin-top:10px">
          <div class="hint" style="margin-bottom:4px">이 경험이 근거가 되는 역량 (눌러서 연결)</div>
          <div class="row">${reqs.map((r) => `
            <button type="button" class="req-tag" data-act="match-tag" data-i="${i}" data-req="${attr(r.id)}"
                    aria-pressed="${(e.reqIds || []).includes(r.id)}">${r.must ? "● " : ""}${esc(r.text)}</button>`).join("")}</div>
        </div>`)}
    </div>`;
}

export function render() {
  const jd = activeJd();
  const ev = evidenceRate(jd);
  return `
    <div class="view-head">
      <h1>역량 근거</h1>
      ${when(S.jds.length > 1 || (!jd && S.jds.length), `<div class="view-actions">
        <div class="field" style="min-width:280px"><label for="match-jd">기준 공고</label>
          <select id="match-jd" data-bind="activeJdId">${!jd ? '<option value="" disabled selected>공고 선택</option>' : ""}${S.jds.map((j) => `<option value="${attr(j.id)}"${j.id === S.activeJdId ? " selected" : ""}>${esc(`${j.company} · ${j.title}`)}</option>`).join("")}</select>
        </div></div>`)}
    </div>

    <div class="stack">
      ${jd ? `
        <section class="panel"><div class="panel-body stack-s">
          <div class="row"><b>${esc(jd.company)}</b><span class="muted">${esc(jd.title)}</span></div>
          ${meter("근거 확보율", ev.done, ev.total)}
          ${meter("필수 역량", ev.mustDone, ev.mustTotal)}
          ${when(ev.empties.some((r) => r.must), note("signal", "근거가 없는 필수 역량",
            `<p style="margin:0">${esc(ev.empties.filter((r) => r.must).map((r) => r.text).join(" · "))}</p>
              `))}
        </div></section>
        ${reqPanel(jd)}`
      : note("slate", "연결할 공고가 없습니다.", "",
          `<a class="btn btn-sm" href="#/jd">공고 추가</a>`)}

      <section class="panel panel-flush">
        <div class="panel-head"><h2>내 경험</h2><span class="panel-hint">${S.experiences.length}건</span>
          <button class="btn btn-sm" type="button" data-act="match-add">+ 경험 추가</button></div>
        <div class="panel-body">
          ${S.experiences.length
            ? S.experiences.map((e, i) => expEntry(e, i, jd)).join("")
            : emptyState("등록한 경험이 없습니다.", "")}
        </div>
      </section>

      <section class="panel"><div class="panel-body stack-s">
        <div class="field field-wide"><label for="match-raw">해 본 일 메모 (AI 정리용 — 저장하지 않습니다)</label>
          <textarea id="match-raw" rows="4" data-ui="match.raw" data-rerender="1" data-live="1"
            placeholder="작년 여름 편의점 알바 6개월, 발주 담당, 재고 엑셀 만들어서 폐기 줄임. 캡스톤에서 앱 기획…">${esc(uiGet("match.raw", ""))}</textarea></div>
        ${renderBridge("ai-exp", { collapsed: true })}
      </div></section>
    </div>`;
}

export const actions = {
  ...bridgeActions,

  "match-open": ({ dataset }) => {
    uiSet(`match.open.${dataset.id}`, !uiGet(`match.open.${dataset.id}`, false));
    rerender();
  },

  "match-tag": ({ dataset }) => {
    const e = S.experiences[Number(dataset.i)];
    if (!e) return;
    const set = new Set(e.reqIds || []);
    if (set.has(dataset.req)) set.delete(dataset.req); else set.add(dataset.req);
    e.reqIds = [...set];
    saveData();
    rerender();
  },

  "match-add": () => {
    S.experiences.push({ id: uid("ex"), kind: "프로젝트", org: "", period: "", title: "", summary: "", did: "", result: "", reqIds: [] });
    saveData();
    rerender();
    setTimeout(() => document.querySelector(`#ex-${S.experiences.length - 1}-title`)?.focus(), 30);
  },

  "match-del": async ({ dataset }) => {
    const i = Number(dataset.i);
    const e = S.experiences[i];
    if (!e) return;
    if (e.title || e.did || e.result) {
      const ok = await confirmAsk({ title: "경험을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    const idx = S.experiences.indexOf(e);
    if (idx < 0) return;
    commit("경험 삭제", () => { S.experiences.splice(idx, 1); });
    rerender();
  },
};
