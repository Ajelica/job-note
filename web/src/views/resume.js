import { resumeCount } from "../progress.js";
import { S, saveData, commit, uid } from "../store.js";
import { ME, meVal } from "../me.js";
import { esc, attr, when, toast, download, confirmAsk, emptyState, note } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { renderMePanel } from "../ui/me-panel.js";
import { SECTIONS, LANG_TESTS, sectionOf, blankRow, personFields, detailLines, printableRows, resumeModel } from "../resume-schema.js";
import { buildResumeDocx, resumeFileName } from "../export/docx-write.js";
import { hasDeflateRaw, UNSUPPORTED_MSG } from "../lib/zip.js";
import { renderBridge, bridgeActions } from "../ui/bridge.js";
import { RESUME_BRIDGE_ID } from "../import/bridge-resume.js";
import { getLastImport, clearLastImport } from "../import/session.js";
import { openReview, canUndoImport, undoLastImport } from "../ui/review.js";

function headFromMe() {
  return {
    name: meVal("name"),
    job: meVal("job"),
    phone: meVal("phone"),
    email: meVal("email"),
    birth: meVal("birth"),
    address: meVal("address"),
    school: meVal("school"),
    major: meVal("major"),
  };
}

function fieldInput(sec, row, i, f) {
  const path = `resume.${sec.key}.${i}.${f.k}`;
  const id = `rs-${sec.key}-${i}-${f.k}`;
  const val = row[f.k] === undefined ? "" : row[f.k];

  if (f.type === "select") {
    return `
      <div class="field">
        <label for="${id}">${esc(f.label)}</label>
        <select id="${id}" data-bind="${attr(path)}">
          ${f.options.map((o) => `<option value="${attr(o)}"${o === val ? " selected" : ""}>${esc(o)}</option>`).join("")}
        </select>
      </div>`;
  }
  return `
    <div class="field">
      <label for="${id}">${esc(f.label)}</label>
      <input id="${id}" type="text" value="${attr(val)}" placeholder="${attr(f.ph || "")}"
             data-bind="${attr(path)}" autocomplete="off"
             ${f.list ? `list="${attr(f.list)}"` : ""}>
    </div>`;
}

function entryBlock(sec, row, i, total) {
  const sub = sec.sub;
  return `
    <div class="entry">
      <div class="entry-head">
        <span class="entry-num">${i + 1}</span>
        <span class="entry-title">${esc(sec.titleOf ? sec.titleOf(row) : "")}</span>
        ${when(i > 0, `<button class="icon-btn" type="button" data-act="rs-move"
            data-sec="${attr(sec.key)}" data-i="${i}" data-dir="-1" title="위로" aria-label="위로 이동"><span aria-hidden="true">↑</span></button>`)}
        ${when(i < total - 1, `<button class="icon-btn" type="button" data-act="rs-move"
            data-sec="${attr(sec.key)}" data-i="${i}" data-dir="1" title="아래로" aria-label="아래로 이동"><span aria-hidden="true">↓</span></button>`)}
        <button class="icon-btn icon-btn-danger" type="button" data-act="rs-del"
                data-sec="${attr(sec.key)}" data-i="${i}" title="삭제" aria-label="항목 삭제"><span aria-hidden="true">✕</span></button>
      </div>
      <div class="fields">${sec.fields.map((f) => fieldInput(sec, row, i, f)).join("")}</div>
      ${when(sub, () => `
        <div class="field field-wide" style="margin-top:12px">
          <label for="rs-${sec.key}-${i}-${sub.k}">${esc(sub.label)}</label>
          <textarea id="rs-${sec.key}-${i}-${sub.k}" rows="${sub.single ? 2 : 3}"
                    placeholder="${attr(sub.ph || "")}"
                    data-bind="resume.${attr(sec.key)}.${i}.${attr(sub.k)}">${esc(row[sub.k] || "")}</textarea>
        </div>`)}
    </div>`;
}

function sectionPanel(sec) {
  const rows = S.resume[sec.key] || [];
  return `
    <section class="panel panel-flush" id="sec-${attr(sec.key)}">
      <div class="panel-head">
        <h2>${esc(sec.title)}
          ${sec.required ? `<span class="req-mark" title="필수">*</span>`
                         : `<span class="chip" style="vertical-align:3px">선택</span>`}
        </h2>
        <span class="panel-hint">${rows.length}줄</span>
        ${when(sec.key === "career" && rows.length > 0,
          `<button class="btn btn-sm" type="button" data-act="rs-to-exp">→ 역량 근거로 보내기</button>`)}
        <button class="btn btn-sm" type="button" data-act="rs-add" data-sec="${attr(sec.key)}">+ 추가</button>
      </div>
      ${when(sec.hint, `<p class="hint" style="padding:8px 16px 0;margin:0">${esc(sec.hint)}</p>`)}
      <div class="panel-body">
        ${rows.length
          ? rows.map((r, i) => entryBlock(sec, r, i, rows.length)).join("")
          : emptyState(`${sec.title} 내역이 없습니다.`, "",
              `<button class="btn btn-sm" type="button" data-act="rs-add" data-sec="${attr(sec.key)}">+ 추가</button>`)}
      </div>
    </section>`;
}

function personHTML(h) {
  const pairs = personFields(h);
  return `
    <div class="section-label">인적사항</div>
  ${pairs.length
    ? `<table class="data"><tbody>
        ${Array.from({ length: Math.ceil(pairs.length / 2) }, (_, i) => {
          const a = pairs[i * 2], b = pairs[i * 2 + 1];
          return `<tr>
            <th>${esc(a[0])}</th><td>${esc(a[1])}</td>
            <th>${b ? esc(b[0]) : ""}</th><td>${b ? esc(b[1]) : ""}</td>
          </tr>`;
        }).join("")}
      </tbody></table>`
    : `<p class="hint">미입력</p>`}`;
}

function previewSection(def) {
  const rows = printableRows(S.resume, def);
  if (!rows.length && !def.required) return "";
  return `
    <div class="section-label">${esc(def.title)}</div>
    ${rows.length === 0
      ? `<p class="hint" style="margin:6px 0 0">${esc(def.emptyText || "—")}</p>`
      : `<table class="data"><thead><tr>
          ${def.cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}
        </tr></thead><tbody>
          ${rows.map((r) => {
            const lines = detailLines(def, r);
            return `<tr>${def.cols.map((c) => `<td>${esc(r[c.k] || "")}</td>`).join("")}</tr>
              ${when(lines.length, `<tr><td colspan="${def.cols.length}" style="padding-top:0">
                ${lines.map((l) => `<div style="color:var(--ink-2)">· ${esc(l)}</div>`).join("")}
              </td></tr>`)}`;
          }).join("")}
        </tbody></table>`}`;
}

function previewHTML() {
  const h = headFromMe();
  const d = new Date();
  const day = `${d.getFullYear()}년 ${String(d.getMonth() + 1).padStart(2, "0")}월 ${String(d.getDate()).padStart(2, "0")}일`;
  return `
    <div class="resume-sheet">
      <div class="sheet-title">이 력 서</div>
      <div data-preview-person>${personHTML(h)}</div>
      ${SECTIONS.map(def => `<div data-preview-section="${def.key}">${previewSection(def)}</div>`).join("")}
      <div class="sheet-signature">
        <div>위 기재 사항은 사실과 다름없음을 확인합니다.</div>
        <div>${esc(day)}</div>
        <div>성명 <span data-signature>${esc(h.name || "________")}</span> (인)</div>
      </div>
    </div>`;
}

export function updateField(root, el) {
  const [area, key, index] = el.dataset.bind.split(".");
  if (area === "me") {
    if (key !== "links" && key !== "fields") {
      const h = headFromMe();
      root.querySelector("[data-preview-person]").innerHTML = personHTML(h);
      if (key === "name") root.querySelector("[data-signature]").textContent = h.name || "________";
    }
    return true;
  }
  if (area !== "resume") return false;
  const def = sectionOf(key);
  const title = el.closest(".entry").querySelector(".entry-title");
  const label = def.titleOf?.(S.resume[key][index]) || "";
  if (title.textContent !== label) title.textContent = label;
  root.querySelector(`[data-preview-section="${key}"]`).innerHTML = previewSection(def);
  return true;
}

function importPanel() {
  const zipOk = hasDeflateRaw();
  return `
    <section class="panel" id="import-panel">
      <div class="panel-head">
        <h2>파일 가져오기</h2>
      </div>
      <div class="panel-body stack-s">
        <div class="drop" id="drop-zone">
          <div class="drop-title">파일을 여기로 끌어다 놓거나</div>
          <div class="row" style="justify-content:center;margin-top:10px">
            <button class="btn btn-primary" type="button" data-act="rs-pick-file">파일 고르기</button>
            <button class="btn" type="button" data-act="rs-paste-text">텍스트 붙여넣기</button>
          </div>
          <div class="drop-formats">
            Word(.docx) · 한글(.hwpx) · PDF · 텍스트(.txt/.md) · 웹문서(.html) · ODT
            · 이전 앱의 <b>data.js</b>
          </div>
          <input type="file" id="file-input"
                 accept=".docx,.hwpx,.pdf,.txt,.md,.html,.htm,.odt,.doc,.hwp,.js,.json">
        </div>

        ${when(!zipOk, note("amber", "이 브라우저는 Word·한글 파일을 못 엽니다",
          `<p style="margin:0">${esc(UNSUPPORTED_MSG)}</p>`))}

        ${lastImportRow()}
        ${renderBridge(RESUME_BRIDGE_ID, { collapsed: true })}
      </div>
    </section>`;
}

function lastImportRow() {
  const last = getLastImport();
  if (!last && !canUndoImport()) return "";
  return `
    <div class="row-item" style="border:1px solid var(--rule);border-radius:var(--r-control)">
      <div class="row-item-main">
        ${last ? `
          <div class="row-item-title">방금 읽은 문서 · ${esc(last.source.fileName || last.source.label)}</div>
          <div class="row-item-sub">글자 ${last.source.text.length.toLocaleString()}자 · 찾은 값 ${last.candidates.length}개 ·
            원문은 저장하지 않아 새로고침하면 사라집니다</div>`
        : `<div class="row-item-title">문서에서 가져온 내용을 반영했습니다</div>`}
      </div>
      <div class="row-item-side row">
        ${when(last, `<button class="btn btn-sm" type="button" data-act="rs-review">검토 다시 열기</button>
          <button class="btn btn-ghost btn-sm" type="button" data-act="rs-forget">원문 지우기</button>`)}
        ${when(canUndoImport(), `<button class="btn btn-ghost btn-sm" type="button" data-act="rs-undo-import">가져오기 되돌리기</button>`)}
      </div>
    </div>`;
}

let pane = "edit";
let editPosition = null;

export function render() {
  return `<div class="view-head resume-heading">
      <h1>이력서 <small id="resume-count" class="hint">${resumeCount()}항목</small></h1>
      <div class="row">
        <button class="btn" type="button" data-act="rs-pick-file">파일 가져오기</button>
        <button class="btn btn-primary" type="button" data-act="rs-docx">Word로 저장</button>
      </div>
    </div>
    <datalist id="dl-langtests">${LANG_TESTS.map(t => `<option value="${attr(t)}"></option>`).join("")}</datalist>
    <div class="resume-layout" data-pane="${pane}">
      <div class="resume-tabs" role="group" aria-label="이력서 보기">
        <button class="btn" type="button" data-act="rs-pane" data-pane="edit" aria-pressed="${pane === "edit"}">편집</button>
        <button class="btn" type="button" data-act="rs-pane" data-pane="preview" aria-pressed="${pane === "preview"}">미리보기</button>
      </div>
      <div class="stack resume-edit">
        ${importPanel()}
        ${renderMePanel({ compact: false })}
        ${SECTIONS.map(sectionPanel).join("")}
      </div>
      <section class="resume-preview" aria-label="미리보기">
        <h2>미리보기</h2><div id="resume-paper">${previewHTML()}</div>
      </section>
    </div>`;
}

function switchPane({ dataset }) {
  const layout = document.querySelector(".resume-layout");
  if (dataset.pane === pane) return;
  pane = dataset.pane;
  layout.dataset.pane = pane;
  for (const btn of layout.querySelectorAll(".resume-tabs button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.pane === pane));
  }
  if (pane === "preview") {
    layout.scrollIntoView();
  } else if (editPosition) {
    const el = document.getElementById(editPosition.id);
    if (el) {
      el.focus({ preventScroll: true });
      if (editPosition.start != null) el.setSelectionRange(editPosition.start, editPosition.end);
    }
    window.scrollTo(0, editPosition.y);
  }
}

export function mount(root) {
  root.querySelector(".resume-edit").addEventListener("focusout", ({ target }) => {
    if (!target.matches("input,textarea,select")) return;
    editPosition = { id: target.id, start: target.selectionStart, end: target.selectionEnd, y: scrollY };
  });
  const zone = root.querySelector("#drop-zone");
  const input = root.querySelector("#file-input");
  if (!zone || !input) return;

  input.addEventListener("change", () => {
    const f = input.files && input.files[0];
    if (f) handleFile(f);
    input.value = "";
  });

  ["dragenter", "dragover"].forEach((ev) =>
    zone.addEventListener(ev, (e) => { e.preventDefault(); zone.dataset.over = "1"; }));
  ["dragleave", "drop"].forEach((ev) =>
    zone.addEventListener(ev, () => { zone.dataset.over = "0"; }));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });
}

async function handleFile(file) {
  toast(`${file.name} 읽는 중…`, "info", 2000);
  try {
    const mod = await import("../import/run.js");
    await mod.runImportFromFile(file);
  } catch (err) {
    console.error(err);
    toast(`파일을 읽지 못했습니다 — ${err && err.message ? err.message : "알 수 없는 오류"}`, "bad");
  }
}

export const actions = {
  "rs-pane": switchPane,
  ...bridgeActions,

  "rs-review": () => {
    const last = getLastImport();
    if (last) openReview({ source: last.source, candidates: last.candidates });
  },

  "rs-forget": () => {
    clearLastImport();
    toast("읽어 둔 원문을 메모리에서 지웠습니다.", "good");
    rerender();
  },

  "rs-undo-import": () => {
    if (undoLastImport()) { toast("직전 가져오기를 되돌렸습니다.", "good"); rerender(); }
  },

  "rs-add": ({ dataset }) => {
    const sec = sectionOf(dataset.sec);
    if (!sec) return;
    S.resume[sec.key].push({ id: uid("r"), ...blankRow(sec) });
    saveData();
    rerender();
    setTimeout(() => {
      const el = document.querySelector(`#sec-${sec.key} .entry:last-child input`);
      if (el) el.focus();
    }, 30);
  },

  "rs-del": async ({ dataset }) => {
    const sec = sectionOf(dataset.sec);
    const i = Number(dataset.i);
    if (!sec || !S.resume[sec.key][i]) return;
    const row = S.resume[sec.key][i];
    const hasContent = sec.fields.some((f) => String(row[f.k] || "").trim())
                    || (sec.sub && String(row[sec.sub.k] || "").trim());
    if (hasContent) {
      const ok = await confirmAsk({ title: "이 항목을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    const list = S.resume[sec.key];
    const idx = list.indexOf(row);
    if (idx < 0) return;
    commit(`${sec.title} 항목 삭제`, () => { list.splice(idx, 1); });
    rerender();
  },

  "rs-move": ({ dataset }) => {
    const sec = sectionOf(dataset.sec);
    const i = Number(dataset.i);
    const dir = Number(dataset.dir);
    const list = sec && S.resume[sec.key];
    if (!list || !list[i] || !list[i + dir]) return;
    [list[i], list[i + dir]] = [list[i + dir], list[i]];
    saveData();
    rerender();
  },

  "rs-docx": () => {
    const model = resumeModel(S.resume, headFromMe());
    if (!model.head.name) {
      toast("내 정보에 이름을 입력해 주세요.", "bad");
      return;
    }
    try {
      const blob = buildResumeDocx(model);
      download(resumeFileName(model.head.name), blob,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      toast("Word 파일을 저장했습니다.", "good");
    } catch (err) {
      console.error(err);
      toast("Word 파일을 만들지 못했습니다.", "bad");
    }
  },

  "rs-to-exp": () => {
    const rows = S.resume.career || [];
    if (!rows.length) return;
    let added = 0;
    commit("경력을 역량 근거로 보내기", () => {
      for (const r of rows) {
        const title = [r.company, r.role].filter(Boolean).join(" · ");
        if (!title) continue;
        if (S.experiences.some((e) => e.title === title && e.period === r.period)) continue;
        S.experiences.push({
          id: uid("ex"),
          kind: r.type === "정규직" || r.type === "계약직" ? "경력" : (r.type || "경력"),
          org: r.company || "", period: r.period || "", title,
          summary: "", did: r.duties || "", result: "", reqIds: [],
        });
        added += 1;
      }
    });
    toast(added
      ? `경력 ${added}건을 역량 근거에 추가했습니다.`
      : "이미 다 보냈습니다.", added ? "good" : "info");
    rerender();
  },

  "rs-pick-file": () => {
    const el = document.querySelector("#file-input");
    if (el) el.click();
  },

  "rs-paste-text": async () => {
    const mod = await import("../import/run.js");
    mod.openPasteImport();
  },
};
