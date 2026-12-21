/* ============================================================
   ui/bridge.js — AI 브릿지 (공용)
   ------------------------------------------------------------
   이 앱은 AI 를 직접 부르지 않습니다. API 키 입력칸도 없습니다.
     ① 앱이 프롬프트를 만들어 준다 → [복사]
     ② 쓰던 AI(Claude·ChatGPT·Gemini)에 붙여넣는다
     ③ 받은 JSON 을 다시 붙여넣는다 → [확인하기]
     ④ 앱이 모양을 검사하고 미리 보여 준다 → [반영하기]

   화면은 자주 다시 그려지므로, 붙여넣은 글자·검사 결과는
   이 파일의 메모리(state)에 둡니다. 저장소에는 넣지 않습니다.

   createBridge({
     id, title, steps[], help?,
     needsConsent?  — 개인정보가 프롬프트에 들어가면 true
     ctx()          — 지금 화면의 맥락 (공고 링크, 원문 등)
     ready?(ctx)    — 프롬프트를 보여 줄 수 있는지. 아니면 {ok:false, html}
     buildPrompts(ctx) → [{title, text}]
     validate(text, ctx) → {blocks:[{msg, actionHTML?}], warns:[string], data, needAck?, ackText?}
     preview(data, ctx) → HTML
     apply(data, ctx) → void
     applyLabel?
   })
   ============================================================ */

import { S, uid } from "../store.js";
import { parseJsonMulti } from "../lib/json.js";
import { esc, attr, when, copyWithToast, toast } from "./dom.js";
import { rerender } from "./app.js";

const TARGET_BY_ID = {
  "ai-ready": () => S.groupId,
  "ai-company": () => S.groupId,
  "ai-ivq": () => S.groupId,
  "ai-coverq": () => S.groupId,
  "ai-job": (ctx) => JSON.stringify([ctx?.mode || "", ctx?.ref?.key || "", ctx?.pasted?.length || 0, ctx?.images || 0]),
  "ai-jobsearch": (ctx) => JSON.stringify([ctx?.keywords || [], ctx?.location || "", ctx?.career || "", ctx?.exclude || []]),
  "ai-exp": (ctx) => JSON.stringify([ctx?.jd?.id || "", ctx?.raw?.length || 0]),
  "ai-resume": (ctx) => String(ctx?.last?.at || ""),
};
const DEFS = new Map();
const STATE = new Map();

const st = (id) => {
  if (!STATE.has(id)) STATE.set(id, { response: "", result: null, ack: false, open: false });
  return STATE.get(id);
};

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  /* 응답 칸은 data-bind 가 아니라 여기서 받습니다 (저장소에 안 넣으려고) */
  document.addEventListener("input", (e) => {
    const id = e.target && e.target.dataset && e.target.dataset.bridgeIn;
    if (!id) return;
    const s = st(id);
    s.response = e.target.value;
    if (s.result) { resetBridge(id, { keepResponse: true }); rerender(); }
  });
  document.addEventListener("change", (e) => {
    const id = e.target && e.target.dataset && e.target.dataset.bridgeAck;
    if (!id) return;
    st(id).ack = e.target.checked;
    rerender();
  });
  document.addEventListener("toggle", (e) => {
    const id = e.target && e.target.dataset && e.target.dataset.bridgeDetails;
    if (id) st(id).open = e.target.open;
  }, true);
}

export function createBridge(def) {
  install();
  if (Object.hasOwn(TARGET_BY_ID, def.id)) {
    const { buildPrompts, validate } = def;
    const token = () => (st(def.id).requestId ??= uid("request"));
    def.target = def.target || TARGET_BY_ID[def.id];
    def.buildPrompts = (ctx) => buildPrompts(ctx).map((p) => ({
      ...p, text: p.text + '\n응답 JSON의 최상위에 "requestId": "' + token() + '" 필드를 그대로 포함하세요.',
    }));
    def.validate = (text, ctx) => {
      const parsed = parseJsonMulti(text);
      if (parsed.values.length && parsed.values.some((v) => v?.requestId !== token())) {
        return { blocks: [{ msg: "현재 요청과 일치하지 않습니다." }], warns: [], data: null };
      }
      return validate(text, ctx);
    };
  }
  DEFS.set(def.id, def);
  return def.id;
}

/** 다른 경로(모드)로 바꿀 때처럼 결과를 지웁니다 */
export function resetBridge(id, { keepResponse = false } = {}) {
  const s = st(id);
  s.result = null;
  s.checked = null;
  s.ack = false;
  if (!keepResponse) {
    s.response = "";
    if (Object.hasOwn(TARGET_BY_ID, id)) delete s.requestId;
  }
}

export function clearResponses() { STATE.clear(); }

export function bridgeState(id) { return st(id); }

// 글을 쓰는 동안 프롬프트가 계속 한 개인 경우 입력창과 접힘 상태를 유지한다.
export function refreshPrompt(el) {
  const def = DEFS.get(el.id);
  const ctx = def.ctx();
  const state = st(el.id);
  const ready = def.ready(ctx).ok;
  const output = el.querySelector("textarea[readonly]");
  if (!ready && !el.querySelector("textarea,input")) return;
  if (ready && output && !state.result && !state.response && (!def.needsConsent || S.settings.aiConsent)) {
    const [prompt] = def.buildPrompts(ctx);
    state.target = def.target(ctx);
    output.value = prompt.text;
    el.querySelector("label .muted").textContent = "· " + prompt.text.length.toLocaleString() + "자";
    return;
  }
  if (ready && !S.settings.aiConsent && el.querySelector("input")) return;
  el.outerHTML = renderBridge(el.id, { collapsed: true });
}

function consentHTML() {
  return `
    <div class="note note-amber">
      <label class="row" style="gap:8px;align-items:flex-start;color:var(--ink);font-size:14px">
        <input type="checkbox" data-bind="settings.aiConsent" style="margin-top:3px">
        <span>개인정보가 포함될 수 있는 내용을 외부 AI에 전달하는 데 동의합니다.</span>
      </label>
    </div>`;
}

/**
 * 브릿지 한 덩어리를 그립니다.
 * @param {string} id
 * @param {{collapsed?:boolean}} opts collapsed 면 <details> 로 접어 둡니다
 */
export function renderBridge(id, { collapsed = false } = {}) {
  const def = DEFS.get(id);
  if (!def) return "";
  const s = st(id);
  const ctx = def.ctx ? def.ctx() : {};
  if (def.target && s.target !== def.target(ctx)) {
    resetBridge(id);
    s.target = def.target(ctx);
  }
  const ready = def.ready ? def.ready(ctx) : { ok: true };
  const needConsent = def.needsConsent && !S.settings.aiConsent;

  let prompts = [];
  let promptErr = "";
  if (ready.ok && !needConsent) {
    try { prompts = def.buildPrompts(ctx) || []; } catch (e) { console.error(e); promptErr = e.message; }
  }

  const r = s.result;
  const canApply = r && !r.blocks.length && (!r.needAck || s.ack);

  const inner = `
    <div class="bridge-body">
      <ol class="bridge-steps">${def.steps.map((t) => `<li>${t}</li>`).join("")}</ol>

      ${!ready.ok ? ready.html
        : needConsent ? consentHTML()
        : promptErr ? `<div class="note note-signal"><p style="margin:0">${esc(promptErr)}</p></div>`
        : prompts.map((p, i) => `
          <div class="field field-wide">
            <div class="row">
              <label for="${attr(id)}-p${i}" style="margin-right:auto">${esc(p.title || "프롬프트")}
                <span class="muted">· ${p.text.length.toLocaleString()}자</span></label>
              <button class="btn btn-sm" type="button" data-act="bridge-copy"
                      data-bridge="${attr(id)}" data-part="${i}">프롬프트 복사${prompts.length > 1 ? ` (${i + 1}/${prompts.length})` : ""}</button>
            </div>
            <textarea id="${attr(id)}-p${i}" class="bridge-io" rows="5" readonly>${esc(p.text)}</textarea>
          </div>`).join("")}

      ${when(ready.ok && !needConsent, `
        <div class="field field-wide">
          <label for="${attr(id)}-in">AI 응답 (JSON)${prompts.length > 1 ? " · 여러 개는 이어서 입력" : ""}</label>
          <textarea id="${attr(id)}-in" class="bridge-io" rows="6" data-bridge-in="${attr(id)}"
            placeholder='{ "schema": "…" }'>${esc(s.response)}</textarea>
        </div>
        <div class="row">
          <button class="btn" type="button" data-act="bridge-check" data-bridge="${attr(id)}">확인하기</button>
          ${when(s.response || r, `<button class="btn btn-ghost btn-sm" type="button" data-act="bridge-clear"
            data-bridge="${attr(id)}">지우기</button>`)}
          ${when(def.help, `<span class="hint row-end">${def.help}</span>`)}
        </div>`)}

      ${when(r, () => `
        ${r.blocks.map((b) => `
          <div class="note note-signal">
            <div class="note-title">반영할 수 없습니다</div>
            <p style="margin:0">${b.msg}</p>
            ${when(b.actionHTML, `<div class="note-actions">${b.actionHTML}</div>`)}
          </div>`).join("")}
        ${when(r.warns.length, `
          <div class="note note-amber">
            <div class="note-title">확인해 주세요</div>
            ${r.warns.map((w) => `<p style="margin:0 0 4px">${w}</p>`).join("")}
            ${when(r.needAck, `
              <label class="row" style="gap:8px;margin-top:8px;color:var(--ink);font-size:14px">
                <input type="checkbox" data-bridge-ack="${attr(id)}" ${s.ack ? "checked" : ""}>
                <span>${esc(r.ackText || "원문과 대조해 확인했습니다")}</span>
              </label>`)}
          </div>`)}
        ${when(!r.blocks.length && r.data, () => `
          <div class="panel" style="background:var(--surface)">
            <div class="panel-body">${def.preview ? def.preview(r.data, ctx) : ""}</div>
          </div>
          <div class="row">
            <button class="btn btn-primary" type="button" data-act="bridge-apply" data-bridge="${attr(id)}"
              ${canApply ? "" : "disabled"}>${esc(def.applyLabel || "반영하기")}</button>
            ${when(r.needAck && !s.ack, `<span class="hint">위의 확인 칸을 체크해야 반영할 수 있습니다.</span>`)}
          </div>`)}
      `)}
    </div>`;

  if (collapsed) {
    return `
      <details class="bridge" id="${attr(id)}" data-bridge-details="${attr(id)}" ${s.open || r ? "open" : ""}>
        <summary class="bridge-head"><h3>${esc(def.title)}</h3><span class="hint">열기</span></summary>
        ${inner}
      </details>`;
  }
  return `
    <section class="bridge" id="${attr(id)}">
      <div class="bridge-head"><h3>${esc(def.title)}</h3></div>
      ${inner}
    </section>`;
}

/* ---------- 동작 (화면의 actions 에 펼쳐 넣습니다) ---------- */

export const bridgeActions = {
  "bridge-copy": async ({ dataset }) => {
    const def = DEFS.get(dataset.bridge);
    if (!def) return;
    const prompts = def.buildPrompts(def.ctx ? def.ctx() : {});
    const p = prompts[Number(dataset.part) || 0];
    if (p) await copyWithToast(p.text, "프롬프트를 복사했습니다.");
  },

  "bridge-check": ({ dataset }) => {
    const id = dataset.bridge;
    const def = DEFS.get(id);
    if (!def) return;
    const s = st(id);
    const box = document.querySelector(`[data-bridge-in="${CSS.escape(id)}"]`);
    if (box) s.response = box.value;
    if (!s.response.trim()) { toast("응답을 붙여넣어 주세요.", "bad"); return; }
    try {
      const ctx = def.ctx ? def.ctx() : {};
      s.checked = { text: s.response, target: def.target?.(ctx) };
      s.result = def.validate(s.response, ctx);
    } catch (e) {
      console.error(e);
      s.result = { blocks: [{ msg: esc(`검사 중 문제가 생겼습니다: ${e.message}`) }], warns: [], data: null };
    }
    s.ack = false;
    rerender();
  },

  "bridge-clear": ({ dataset }) => {
    resetBridge(dataset.bridge);
    rerender();
  },

  "bridge-apply": async ({ dataset }) => {
    const id = dataset.bridge;
    const def = DEFS.get(id);
    const s = st(id);
    if (!def || !s.result || s.result.blocks.length) return;
    if (s.result.needAck && !s.ack) return;
    const ctx = def.ctx ? def.ctx() : {};
    const box = document.querySelector(`[data-bridge-in="${CSS.escape(id)}"]`);
    if (s.checked?.text !== (box?.value ?? s.response) || s.checked.target !== def.target?.(ctx)
      || (def.needsConsent && !S.settings.aiConsent)) {
      resetBridge(id);
      toast("대상이나 응답이 바뀌었습니다. 다시 확인해 주세요.", "bad");
      rerender();
      return;
    }
    const out = await def.apply(s.result.data, ctx);
    if (out !== false) resetBridge(id);
    rerender();
  },
};
