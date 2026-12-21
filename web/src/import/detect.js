/* ============================================================
   import/detect.js — 파일 종류 알아내기
   ------------------------------------------------------------
   확장자보다 파일 앞부분의 실제 바이트를 믿습니다.
   사람들이 .hwp 라고 부르는 파일이 사실 .hwpx 이거나,
   .docx 가 .doc 이라는 이름으로 오는 일이 흔합니다.
   ============================================================ */

import { listZipEntries } from "../lib/zip.js";

const starts = (bytes, sig) => sig.every((b, i) => bytes[i] === b);

/**
 * @param {Uint8Array} head 파일 앞부분 (512바이트 정도)
 * @param {ArrayBuffer|Uint8Array} full ZIP 안을 들여다볼 때만 씁니다
 * @param {string} fileName
 * @returns {{format:string, via:"magic"|"zip"|"ext", needsGuidance:boolean, label:string}}
 */
export function sniffFormat(head, full, fileName = "") {
  const ext = String(fileName).toLowerCase().match(/\.([a-z0-9]+)$/);
  const e = ext ? ext[1] : "";

  /* ZIP 계열 — docx · hwpx · odt */
  if (starts(head, [0x50, 0x4b, 0x03, 0x04])) {
    let names = [];
    try { names = listZipEntries(full).map((x) => x.name); } catch (err) { names = []; }
    const has = (re) => names.some((n) => re.test(n));

    if (has(/^word\/document\.xml$/i)) return ok("docx", "zip", "Word 문서");
    if (has(/^Contents\/(content\.hpf|section\d+\.xml)$/i) || has(/^Contents\/section/i)) {
      return ok("hwpx", "zip", "한글 문서 (hwpx)");
    }
    if (has(/^content\.xml$/i)) return ok("odt", "zip", "오픈도큐먼트 문서");
    return { format: "unknown-zip", via: "zip", needsGuidance: true, label: "알 수 없는 압축 파일" };
  }

  if (starts(head, [0x25, 0x50, 0x44, 0x46])) return ok("pdf", "magic", "PDF");

  /* OLE/CFB — 구형 .hwp 와 구형 .doc */
  if (starts(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const ascii = asciiOf(head);
    if (/HwpSummaryInformation|FileHeader|HWP Document File/i.test(ascii) || e === "hwp") {
      return { format: "hwp", via: "magic", needsGuidance: true, label: "구버전 한글 문서 (.hwp)" };
    }
    return { format: "doc", via: "magic", needsGuidance: true, label: "구버전 Word 문서 (.doc)" };
  }

  if (starts(head, [0x7b, 0x5c, 0x72, 0x74, 0x66])) {
    return { format: "rtf", via: "magic", needsGuidance: true, label: "RTF 문서" };
  }

  /* 이미지 — 스캔한 이력서 */
  if (starts(head, [0xff, 0xd8, 0xff]) || starts(head, [0x89, 0x50, 0x4e, 0x47])) {
    return { format: "image", via: "magic", needsGuidance: true, label: "이미지 파일" };
  }

  const text = asciiOf(head).replace(/^\s*\uFEFF?/, "").toLowerCase();
  if (/^<!doctype html|^<html|^<meta|^<\?xml[^>]*>\s*<html/.test(text) || e === "html" || e === "htm") {
    return ok("html", e === "html" || e === "htm" ? "ext" : "magic", "웹 문서");
  }

  if (e === "txt" || e === "md" || e === "csv") return ok("text", "ext", "텍스트 파일");
  return ok("text", "ext", "텍스트로 읽어보기");
}

function ok(format, via, label) {
  return { format, via, needsGuidance: false, label };
}

function asciiOf(bytes) {
  let s = "";
  for (let i = 0; i < Math.min(bytes.length, 512); i++) {
    const c = bytes[i];
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : " ";
  }
  return s;
}

/** 못 읽는 형식에 대한 안내 (화면에 그대로 씁니다) */
export const GUIDANCE = {
  hwp: {
    title: "구버전 한글 파일(.hwp)은 브라우저에서 바로 열 수 없습니다",
    steps: [
      "한글에서 이 파일을 엽니다",
      "파일 → 다른 이름으로 저장하기 (Alt+V)",
      "파일 형식을 <b>한글 문서 (*.hwpx)</b> 로 고르고 저장",
      "저장한 .hwpx 파일을 여기에 다시 올려주세요",
    ],
    extra: "hwpx 저장이 안 되면 <b>서식 있는 인터넷 문서(*.html)</b> 나 <b>텍스트 문서(*.txt)</b> 도 읽을 수 있습니다. "
         + "한글 프로그램이 없다면 한컴독스(hancomdocs.com)에 올린 뒤 .docx 로 내려받는 방법도 있습니다.",
  },
  doc: {
    title: "구버전 Word 파일(.doc)은 브라우저에서 바로 열 수 없습니다",
    steps: [
      "Word 에서 이 파일을 엽니다",
      "파일 → 다른 이름으로 저장",
      "파일 형식을 <b>Word 문서 (*.docx)</b> 로 고르고 저장",
      "저장한 .docx 파일을 여기에 다시 올려주세요",
    ],
    extra: "",
  },
  rtf: {
    title: "RTF 파일은 이 도구가 읽지 않습니다",
    steps: ["문서를 여는 프로그램에서 .docx 나 .txt 로 다시 저장해 주세요"],
    extra: "",
  },
  image: {
    title: "이미지에서 글자를 읽어내지는 않습니다",
    steps: [
      "원본 문서 파일(.docx · .hwpx · PDF)이 있으면 그걸 올려주세요",
      "없으면 아래 [글자로 붙여넣기] 에 내용을 직접 붙여넣으세요",
    ],
    extra: "사진을 쓰고 싶다면, 사진을 쓰시던 AI(Claude·ChatGPT·Gemini)에 직접 올려 글자로 옮긴 뒤 "
         + "그 글자를 붙여넣는 방법이 가장 정확합니다.",
  },
  "unknown-zip": {
    title: "압축 파일인데 안에 문서가 없습니다",
    steps: ["압축을 풀고 그 안의 문서 파일을 올려주세요"],
    extra: "",
  },
};
