import { ME, ME_FIELDS, ME_GROUPS, meVal, meFilledCount,
         meMissing, saveMe, saveMeNow, pushMeHistory, undoMe, canUndoMe, wipeMe } from "../me.js";
import { uid } from "../store.js";
import { esc, attr, when, toast, confirmAsk, meter } from "./dom.js";
import { rerender } from "./app.js";

/* 이 패널은 상단 서랍과 이력서 화면에 동시에 뜰 수 있어 id 가 겹치지 않게 접두사를 나눕니다.
   (겹치면 라벨이 엉뚱한 칸을 가리키고, 다시 그린 뒤 포커스도 다른 칸으로 갑니다) */
const idp = (compact) => (compact ? "drw-me-" : "me-");

function statusHTML() {
  const { done, total } = meFilledCount();
  const missing = meMissing();
  return meter("채운 칸", done, total) + when(missing.length, `
    <div class="note note-signal">
      <div class="note-title">필수 항목 미입력 ${missing.length}개</div>
      <p style="margin:0">${esc(missing.join(" · "))}</p>
    </div>`);
}

export function updateMePanel(el) {
  // 서랍과 본문에 같은 항목이 있다. 입력 중인 칸은 그대로 둔다.
  for (const other of document.querySelectorAll(`[data-bind="${CSS.escape(el.dataset.bind)}"]`)) {
    if (el === other) continue;
    if (el.type === "checkbox") other.checked = el.checked;
    else other.value = el.value;
  }
  if (el.dataset.bind.split(".").length !== 2) return;
  for (const panel of document.querySelectorAll("[data-me-status]")) panel.innerHTML = statusHTML();
}

function fieldRow(f, pre) {
  const ro = ME.locked;
  const id = `${pre}${f.k}`;
  const val = meVal(f.k);
  const common = `id="${id}" data-bind="me.${f.k}" ${ro ? "readonly" : ""}
                  placeholder="${attr(f.ph || "")}" autocomplete="off"`;
  return `
    <div class="field${f.long ? " field-wide" : ""}">
      <label for="${id}">
        ${esc(f.label)}${when(f.required, ` <span class="req-mark" title="필수">*</span>`)}
      </label>
      ${f.long
        ? `<textarea rows="2" ${common}>${esc(val)}</textarea>`
        : `<input type="${attr(f.type || "text")}" value="${attr(val)}" ${common}>`}
      ${when(f.hint, `<span class="hint">${esc(f.hint)}</span>`)}
    </div>`;
}

function publicRow(f) {
  const on = Boolean(ME.fields[f.k] && ME.fields[f.k].public);
  return `
    <label class="chip chip-btn" style="cursor:pointer;gap:6px;font-weight:500">
      <input type="checkbox" data-bind="me.fields.${f.k}.public" ${on ? "checked" : ""}>
      ${esc(f.label)}
    </label>`;
}

function linkRow(l, i, pre) {
  const ro = ME.locked;
  return `
    <div class="row" style="gap:8px;align-items:flex-end;margin-bottom:8px">
      <div class="field" style="flex:0 0 130px">
        <label for="${pre}lk-l-${i}">이름</label>
        <input id="${pre}lk-l-${i}" type="text" value="${attr(l.label)}" placeholder="깃허브"
               data-bind="me.links.${i}.label" ${ro ? "readonly" : ""} autocomplete="off">
      </div>
      <div class="field" style="flex:1 1 220px">
        <label for="${pre}lk-u-${i}">주소</label>
        <input id="${pre}lk-u-${i}" type="url" value="${attr(l.url)}" placeholder="https://github.com/..."
               data-bind="me.links.${i}.url" ${ro ? "readonly" : ""} autocomplete="off">
      </div>
      <label class="chip chip-btn" style="cursor:pointer;gap:5px;font-weight:500;margin-bottom:5px">
        <input type="checkbox" data-bind="me.links.${i}.public" ${l.public ? "checked" : ""}>공개
      </label>
      ${when(!ro, `<button class="icon-btn icon-btn-danger" type="button" data-act="me-link-del"
                    data-i="${i}" title="삭제" aria-label="링크 삭제" style="margin-bottom:5px"><span aria-hidden="true">✕</span></button>`)}
    </div>`;
}

/**
 * @param {{compact?:boolean}} opts compact 면 공개 설정·지우기를 접어 둡니다 (상단 서랍용)
 */
export function renderMePanel({ compact = false } = {}) {
  const locked = ME.locked;
  const pre = idp(compact);

  return `
    <section class="panel" style="margin-top:${compact ? "16px" : "0"}">
      <div class="panel-head">
        <h2>내 정보</h2>
        <button class="btn btn-sm" type="button" data-act="me-lock">
          ${locked ? "잠금 해제" : "잠그기"}
        </button>
      </div>

      <div class="panel-body stack-s">
        <div class="stack-s" data-me-status>${statusHTML()}</div>

        ${ME_GROUPS.map((g) => {
          const fs = ME_FIELDS.filter((f) => f.group === g.key);
          if (!fs.length) return "";
          return `
            <div>
              <div class="section-label">${esc(g.title)}</div>
              ${when(g.hint, `<p class="hint field-hint">${esc(g.hint)}</p>`)}
              <div class="fields">${fs.map((f) => fieldRow(f, pre)).join("")}</div>
            </div>`;
        }).join("")}

        <div>
          <div class="section-label">링크</div>
          <p class="hint field-hint">깃허브 · 노션 · 블로그 · 포트폴리오 주소.</p>
          ${ME.links.length
            ? ME.links.map((l, i) => linkRow(l, i, pre)).join("")
            : `<p class="hint compact-hint">아직 없습니다.</p>`}
          ${when(!locked && ME.links.length < 10,
            `<button class="btn btn-sm" type="button" data-act="me-link-add">+ 링크 추가</button>`)}
        </div>

        ${when(!compact, `
          <div>
            <div class="section-label">포트폴리오에 내보낼 항목</div>
            <p class="hint field-hint">
              <a href="#/portfolio">포트폴리오</a>에서 확인
            </p>
            <div class="row">${ME_FIELDS.filter((f) => f.k !== "photo").map(publicRow).join("")}</div>
          </div>

          <div class="note note-slate">
            <div class="note-actions">
              ${when(canUndoMe(),
                `<button class="btn btn-sm" type="button" data-act="me-undo">직전 내용으로 되돌리기</button>`)}
              <button class="btn btn-sm btn-danger" type="button" data-act="me-wipe">내 정보 삭제</button>
            </div>
          </div>`)}

        ${when(compact, `
          <div class="row">
            <a class="btn btn-sm" href="#/resume">이력서 열기</a>
          </div>`)}
      </div>
    </section>`;
}

export const mePanelActions = {
  "me-lock": () => {
    if (ME.locked) {
      pushMeHistory("잠금 해제 전");
      ME.locked = false;
      saveMeNow();
      toast("잠금을 해제했습니다.", "info");
    } else {
      ME.locked = true;
      saveMeNow();
      toast("잠갔습니다.", "good");
    }
    rerender();
  },

  "me-link-add": () => {
    ME.links.push({ id: uid("lk"), label: "", url: "", public: true });
    saveMe();
    rerender();
  },

  "me-link-del": ({ dataset }) => {
    const i = Number(dataset.i);
    if (!Number.isInteger(i) || !ME.links[i]) return;
    ME.links.splice(i, 1);
    saveMe();
    rerender();
  },

  "me-undo": () => {
    if (undoMe()) { toast("직전 내용으로 되돌렸습니다.", "good"); rerender(); }
    else toast("되돌릴 게 없습니다.", "info");
  },

  "me-wipe": async () => {
    const name = meVal("name").trim();
    const ok = await confirmAsk({
      title: "내 정보를 삭제하시겠습니까?",
      okText: "삭제",
      danger: true,
      confirmWord: name || "삭제",
    });
    if (!ok) return;
    wipeMe();
    toast("내 정보를 삭제했습니다.", "good");
    rerender();
  },
};
