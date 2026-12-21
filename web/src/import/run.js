/* ============================================================
   import/run.js — 문서 넣기 흐름 묶기
   ------------------------------------------------------------
   파일 → 글자 → 후보 → 검토 화면 → (사용자가 고른 것만) 반영.
   이력서 화면의 드롭존·[텍스트 붙여넣기]가 이 두 함수를 부릅니다.
   ============================================================ */

import { esc, toast, openModal, closeModal } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { openReview } from "../ui/review.js";
import { bridgeState } from "../ui/bridge.js";
import { extractTextFromFile, extractTextFromString } from "./index.js";
import { runExtractors } from "./extract.js";
import { setLastImport } from "./session.js";

/** 검토 화면의 [AI로 한 번 더 읽기] — 이력서 화면의 AI 브릿지로 보냅니다 */
function goToAiBridge() {
  bridgeState("ai-resume").open = true;
  if (location.hash !== "#/resume") location.hash = "#/resume";
  rerender();
  setTimeout(() => {
    const el = document.getElementById("ai-resume");
    if (el) { el.scrollIntoView({ block: "start" }); el.querySelector("details, textarea, button")?.focus?.(); }
  }, 60);
}

function afterExtract(src) {
  const candidates = runExtractors(src.text, {
    rrnFront: src.meta.rrnFront,
    fallback: Boolean(src.meta.usedFallback),
  });
  setLastImport(src, candidates);
  rerender();

  if ((src.meta.codes || []).includes("PDF_NO_TEXT")) {
    noTextModal(src);
    return;
  }
  openReview({ source: src, candidates, onAi: goToAiBridge });
}

/** 이전 스캐폴드 data.js — 문서가 아니라 데이터라 따로 읽습니다 */
async function runLegacy(file, text) {
  const { parseLegacy } = await import("./legacy.js");
  const r = parseLegacy(text, file.name);
  if (!r.ok) { problemModal("이전 데이터 파일을 읽지 못했습니다", r.error); return; }
  const warnings = [`공고와 지원 현황은 가져오지 않습니다.`];
  if (r.summary.pseudonym) warnings.push("가명으로 바꾼 파일입니다. 가명·예시 값(이름·연락처)은 건너뜁니다.");
  openReview({
    source: { text, fileName: file.name, label: "이전 앱 데이터", warnings },
    candidates: r.candidates,
    extras: r.extras,
    title: "이전 앱 데이터 가져오기",
  });
}

/** 파일 하나를 읽어 검토 화면까지 */
export async function runImportFromFile(file) {
  if (/\.(js|json)$/i.test(file.name) && file.size < 2 * 1024 * 1024) {
    const text = await file.text();
    const { looksLegacy } = await import("./legacy.js");
    if (looksLegacy(text)) { await runLegacy(file, text); return; }
  }
  let src;
  try {
    src = await extractTextFromFile(file, {
      onProgress: (d, t) => { if (t > 3 && d === Math.ceil(t / 2)) toast(`PDF ${t}쪽 중 ${d}쪽 읽는 중…`, "info", 1600); },
    });
  } catch (err) {
    if (err && err.code === "NEEDS_GUIDANCE") { guidanceModal(err); return; }
    if (err && /^PDF_/.test(err.code || "")) { problemModal("PDF를 읽지 못했습니다", err.message); return; }
    throw err;                       /* 그 밖의 오류는 화면이 토스트로 알립니다 */
  }
  afterExtract(src);
}

/** 붙여넣기 창 */
export function openPasteImport() {
  openModal({
    title: "텍스트 붙여넣기",
    bodyHTML: `
      <p class="hint-block">이력서 내용을 통째로 복사해 붙여넣으세요. 표가 있던 문서라면 Word·한글에서
        전체 선택(Ctrl+A) → 복사(Ctrl+C) 하면 칸 구분이 그대로 살아옵니다.</p>
      <div class="field" style="margin-top:12px">
        <label for="paste-src">붙여넣을 내용</label>
        <textarea id="paste-src" rows="12" class="bridge-io" placeholder="성명  홍길동&#10;연락처  010-1234-5678&#10;…"></textarea>
      </div>
      <p class="hint" style="margin-top:8px">주민등록번호·계좌번호는 읽자마자 가립니다. 이 글자는 저장하지 않습니다.</p>
      <div class="modal-actions">
        <button class="btn" type="button" data-close>취소</button>
        <button class="btn btn-primary" type="button" data-go>읽기</button>
      </div>`,
    onMount(root) {
      root.querySelector("[data-go]").addEventListener("click", () => {
        const text = root.querySelector("#paste-src").value;
        if (text.replace(/\s/g, "").length < 10) { toast("내용이 너무 짧습니다.", "bad"); return; }
        closeModal();
        afterExtract(extractTextFromString(text));
      });
    },
  });
}

/* ---------- 안내 창 ---------- */

function guidanceModal(err) {
  const g = err.guidance;
  openModal({
    title: g ? g.title : `${err.label}은(는) 읽지 않습니다`,
    /* GUIDANCE 문구는 앱 안에 적힌 고정 글이라 <b> 를 그대로 씁니다 */
    bodyHTML: `
      ${g ? `<ol>${g.steps.map((s) => `<li>${s}</li>`).join("")}</ol>
        ${g.extra ? `<p class="hint-block">${g.extra}</p>` : ""}` : ""}
      <div class="modal-actions">
        <button class="btn" type="button" data-close>닫기</button>
        <button class="btn btn-primary" type="button" data-paste>텍스트 붙여넣기</button>
      </div>`,
    onMount(root) {
      root.querySelector("[data-paste]").addEventListener("click", () => openPasteImport());
    },
  });
}

function problemModal(title, message) {
  openModal({
    title,
    bodyHTML: `
      <p>${esc(message)}</p>
      <p class="hint-block">원본 파일을 다시 저장해 보거나, 내용을 복사해서 [텍스트 붙여넣기]로 넣을 수 있습니다.</p>
      <div class="modal-actions">
        <button class="btn" type="button" data-close>닫기</button>
        <button class="btn btn-primary" type="button" data-paste>텍스트 붙여넣기</button>
      </div>`,
    onMount(root) {
      root.querySelector("[data-paste]").addEventListener("click", () => openPasteImport());
    },
  });
}

function noTextModal(src) {
  openModal({
    title: "글자가 없는 PDF입니다",
    bodyHTML: `
      <p>${esc(src.fileName)}에서 글자를 거의 찾지 못했습니다. 스캔하거나 사진으로 만든 PDF 같습니다.
        이 도구는 사진 속 글자를 읽지 않습니다(OCR 없음).</p>
      <ol>
        <li>원본 문서(.docx · .hwpx)가 있으면 그걸 올려주세요.</li>
        <li>없으면 쓰던 AI(Claude·ChatGPT·Gemini)에 이 PDF를 직접 올리고
          "글자만 그대로 옮겨 적어줘"라고 한 뒤, 받은 글자를 붙여넣으세요.</li>
      </ol>
      <div class="modal-actions">
        <button class="btn" type="button" data-close>닫기</button>
        <button class="btn btn-primary" type="button" data-paste>텍스트 붙여넣기</button>
      </div>`,
    onMount(root) {
      root.querySelector("[data-paste]").addEventListener("click", () => openPasteImport());
    },
  });
}
