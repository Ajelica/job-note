/* ============================================================
   import/index.js — 파일 하나 → 다듬은 글자
   ------------------------------------------------------------
   형식 알아내기 → 형식별 읽기 → 글자 다듬기(NFC 등) → 민감한 번호 가리기.

   [원문은 저장하지 않습니다]
   여기서 나온 text 는 메모리에만 둡니다. localStorage 는 5MB 정도라
   PDF 몇 개면 차고, 무엇보다 이력서 원문은 개인정보 덩어리입니다.
   JSON 백업에도 들어가지 않습니다.
   ============================================================ */

import { sniffFormat, GUIDANCE } from "./detect.js";
import { docxToText, hwpxToText, odtToText, htmlToText, bytesToText } from "./readers.js";
import { normalizeText } from "../lib/textnorm.js";
import { redactSensitive } from "../lib/privacy.js";
import { hasDeflateRaw, UNSUPPORTED_MSG } from "../lib/zip.js";

const MAX_BYTES = 20 * 1024 * 1024;

/** 화면이 안내 상자를 고를 수 있게 이름표를 붙인 오류 */
export class ImportError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "ImportError";
    this.code = code;
    Object.assign(this, extra);
  }
}

/**
 * @param {File} file
 * @param {{onProgress?:(done:number,total:number)=>void}} opts
 * @returns {Promise<{text:string, format:string, label:string, fileName:string,
 *   warnings:string[], meta:object, redacted:string[]}>}
 */
export async function extractTextFromFile(file, { onProgress } = {}) {
  if (!file) throw new ImportError("NO_FILE", "파일이 없습니다.");
  if (file.size > MAX_BYTES) {
    throw new ImportError("TOO_BIG", `파일이 너무 큽니다 (${Math.round(file.size / 1048576)}MB). 20MB 이하만 읽습니다.`);
  }
  if (file.size === 0) throw new ImportError("EMPTY", "빈 파일입니다.");

  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 512));
  const fmt = sniffFormat(head, buf, file.name);

  if (fmt.needsGuidance) {
    throw new ImportError("NEEDS_GUIDANCE", GUIDANCE[fmt.format] ? GUIDANCE[fmt.format].title : fmt.label,
      { format: fmt.format, label: fmt.label, guidance: GUIDANCE[fmt.format] || null });
  }

  if (["docx", "hwpx", "odt"].includes(fmt.format) && !hasDeflateRaw()) {
    throw new ImportError("NO_INFLATE", UNSUPPORTED_MSG, { format: fmt.format, label: fmt.label });
  }

  let raw;
  switch (fmt.format) {
    case "docx": raw = await docxToText(buf); break;
    case "hwpx": raw = await hwpxToText(buf); break;
    case "odt":  raw = await odtToText(buf); break;
    case "pdf": {
      const { pdfToText } = await import("./pdftext.js");   /* 큰 라이브러리라 PDF 일 때만 */
      raw = await pdfToText(buf, { onProgress });
      break;
    }
    case "html": {
      /* 한글에서 "인터넷 문서" 로 저장하면 CP949 인 경우가 많습니다 */
      const decoded = bytesToText(new Uint8Array(buf));
      raw = htmlToText(decoded.text);
      raw.warnings = [...decoded.warnings, ...raw.warnings];
      break;
    }
    default: raw = bytesToText(new Uint8Array(buf));
  }

  return finish(raw, { format: fmt.format, label: fmt.label, fileName: file.name });
}

/** 붙여넣은 글자도 파일과 같은 길을 지나게 합니다 */
export function extractTextFromString(str, label = "붙여넣은 글자") {
  return finish({ text: String(str || ""), warnings: [], meta: {} },
    { format: "paste", label, fileName: "" });
}

function finish(raw, { format, label, fileName }) {
  const norm = normalizeText(raw.text);
  const red = redactSensitive(norm);
  const warnings = [...(raw.warnings || [])];
  if (red.redacted.length) {
    warnings.push(`${red.redacted.join("·")}를 찾아 가렸습니다. 원래 번호는 어디에도 남기지 않습니다.`);
  }
  return {
    text: red.text,
    format,
    label,
    fileName,
    warnings,
    meta: { ...(raw.meta || {}), rrnFront: red.rrnFront, codes: (raw.meta && raw.meta.codes) || [] },
    redacted: red.redacted,
  };
}
