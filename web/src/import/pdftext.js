/* ============================================================
   import/pdftext.js — PDF 에서 글자 뽑아내기
   ------------------------------------------------------------
   pdf.js(1.7MB)는 PDF 를 고른 순간에만 불러옵니다.
   .mjs 두 개는 vendor/pdfjs/ 에 두고(다른 주소의 워커는 브라우저가 막습니다),
   한국어 글꼴 표(cMap)와 표준 글꼴만 같은 버전 jsDelivr 에서 가져옵니다.
   cMap 이 없으면 한국어 PDF 는 빈 글자나 깨진 글자가 나옵니다.

   글자 인식(OCR)은 하지 않습니다. 스캔본이면 "직접 붙여넣기" 로 안내합니다.
   ============================================================ */

const PDFJS_VERSION = "4.10.38";   /* vendor 파일과 반드시 같은 버전 (@latest 금지) */
const CDN = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/`;

/* import() 의 상대 주소는 페이지가 아니라 "이 파일" 기준으로 풀립니다.
   그래서 "./vendor/..." 가 아니라 이 파일 위치에서 두 칸 올라가 찾습니다. */
const VENDOR = new URL(`../../vendor/pdfjs/${PDFJS_VERSION}/`, import.meta.url).href;

let _pdfjs = null;

async function loadPdfjs() {
  if (_pdfjs) return _pdfjs;
  const mod = await import(VENDOR + "pdf.min.mjs");
  mod.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.min.mjs";
  _pdfjs = mod;
  return _pdfjs;
}

/** 오류에 붙이는 이름표 — 화면이 이걸 보고 안내를 고릅니다 */
function fail(code, message, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

/**
 * @param {ArrayBuffer} arrayBuffer
 * @param {{maxPages?:number, onProgress?:(done:number,total:number)=>void}} opts
 * @returns {Promise<{text:string, warnings:string[],
 *   meta:{pages:number, pagesRead:number, charCount:number, pageStarts:number[], codes:string[]}}>}
 *   pageStarts — 각 쪽이 text 안에서 시작하는 위치 (긴 문서를 쪽 경계로 나눌 때 씁니다)
 */
export async function pdfToText(arrayBuffer, { maxPages = 30, onProgress } = {}) {
  let pdfjs;
  try {
    pdfjs = await loadPdfjs();
  } catch (e) {
    throw fail("PDF_LIB_LOAD", "PDF 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.", e);
  }

  const task = pdfjs.getDocument({
    data: arrayBuffer.slice(0),        /* getDocument 가 버퍼를 떼어가므로 복사본을 넘깁니다 */
    cMapUrl: CDN + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: CDN + "standard_fonts/",
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  });

  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy().catch(() => {});
    const name = e && e.name;
    if (name === "PasswordException") {
      throw fail("PDF_PASSWORD", "암호가 걸린 PDF입니다. 암호를 푼 뒤 다시 저장해서 올려주세요.", e);
    }
    if (name === "InvalidPDFException") {
      throw fail("PDF_INVALID", "PDF 파일이 손상됐습니다. 원본 프로그램에서 PDF 로 다시 저장해 주세요.", e);
    }
    throw fail("PDF_READ", "PDF 를 여는 중 문제가 생겼습니다: " + (e && e.message ? e.message : String(e)), e);
  }

  const warnings = [];
  const codes = [];
  const pages = doc.numPages;
  const pagesRead = Math.min(pages, maxPages);
  const parts = [];
  const pageStarts = [];

  try {
    let offset = 0;
    for (let n = 1; n <= pagesRead; n++) {
      const page = await doc.getPage(n);
      let pageText = "";
      try {
        const content = await page.getTextContent();
        pageText = itemsToLines(content.items).join("\n");
      } catch (e) {
        warnings.push(`${n}쪽을 읽지 못했습니다.`);
      } finally {
        page.cleanup();
      }
      if (parts.length) offset += 2;     /* 쪽 사이 빈 줄 "\n\n" */
      pageStarts.push(offset);
      parts.push(pageText);
      offset += pageText.length;
      if (onProgress) onProgress(n, pagesRead);
    }
  } finally {
    await doc.destroy();                 /* 안 하면 문서마다 워커가 남습니다 */
  }

  const text = parts.join("\n\n");

  if (pages > pagesRead) {
    warnings.push(`전체 ${pages}쪽 중 앞 ${pagesRead}쪽만 읽었습니다.`);
  }
  if (text.replace(/\s/g, "").length < 50) {
    codes.push("PDF_NO_TEXT");
    warnings.push("이 PDF 에는 글자 정보가 거의 없습니다. 스캔하거나 사진으로 만든 PDF 같습니다. "
      + "[글자로 붙여넣기] 로 내용을 직접 붙여넣어 주세요.");
  }

  return { text, warnings, meta: { pages, pagesRead, charCount: text.length, pageStarts, codes } };
}

/* ---------- 줄 복원 ---------- */

/**
 * pdf.js 의 글자 조각들을 사람이 읽는 줄로 다시 묶습니다.
 * PDF 에는 "줄" 이 없고 "이 좌표에 이 글자" 만 있습니다.
 *
 * - 같은 줄: 베이스라인(transform[5])이 가까운 조각끼리. 허용오차는 글자 크기에 비례
 *   (고정 ±2 는 8pt 표에서 두 줄을 합치고 20pt 제목에서 한 줄을 쪼갭니다)
 * - 줄 안 순서: 왼쪽(transform[4])부터
 * - 조각 사이 간격이 글자 크기의 1.6배보다 넓으면 탭(표의 칸 경계),
 *   0.3배보다 넓으면 공백, 아니면 그냥 붙입니다.
 *   한국어 PDF 는 글자 하나씩 조각이 나오는 일이 흔해서 "붙이기" 가 기본입니다
 *   (공백으로 이으면 "이 력 서" 가 됩니다).
 *
 * @param {Array<{str?:string, transform?:number[], width?:number, height?:number}>} items
 * @returns {string[]}
 */
export function itemsToLines(items) {
  const bits = [];
  for (const it of items || []) {
    if (!it || typeof it.str !== "string" || !it.transform) continue;   /* 표시용 구획 표지는 건너뜀 */
    if (it.str === "") continue;
    const [a, b, , d, x, y] = it.transform;
    /* 공백만 있는 조각은 pdf.js 가 끼워 넣은 가짜 공백인 경우가 많고, 너비가 다음 칸까지
       뻗어 있어(높이 0) 위치로 쓰면 칸 사이 간격이 0 이 됩니다 → 표시만 남기고 위치에는 안 씁니다 */
    const space = /^\s+$/.test(it.str);
    const size = space ? 0 : (it.height || Math.hypot(a, b) || Math.abs(d) || 10);
    bits.push({ str: it.str, x, y, w: it.width || 0, size, space });
  }
  if (!bits.length) return [];

  /* 위에서 아래로 (PDF 좌표는 아래가 0), 같은 높이면 왼쪽부터 */
  bits.sort((p, q) => (q.y - p.y) || (p.x - q.x));

  const lines = [];
  let cur = null;
  for (const bit of bits) {
    const tol = Math.max(1.5, Math.max(bit.size, cur ? cur.size : 0) * 0.4);
    if (bit.space && !(cur && Math.abs(cur.y - bit.y) <= tol)) continue;   /* 줄 첫머리 공백은 버림 */
    if (cur && Math.abs(cur.y - bit.y) <= tol) {
      cur.bits.push(bit);
      cur.size = Math.max(cur.size, bit.size);
    } else {
      cur = { y: bit.y, size: bit.size, bits: [bit] };
      lines.push(cur);
    }
  }

  return lines.map((line) => {
    line.bits.sort((p, q) => p.x - q.x);
    let out = "";
    let prev = null;           /* 마지막 "진짜 글자" 조각 */
    let sawSpace = false;      /* 그 뒤에 공백 조각이 있었는지 */
    for (const bit of line.bits) {
      if (bit.space) { sawSpace = true; continue; }
      if (prev) {
        const em = Math.max(prev.size, 1);
        /* 너비가 0 으로 오는 PDF 가 있어 글자 수로 대강 추정합니다 */
        const prevW = prev.w || prev.str.length * em * 0.5;
        const gap = bit.x - (prev.x + prevW);
        if (gap > em * 1.6) out += "\t";
        else if ((gap > em * 0.3 || sawSpace) && !/\s$/.test(out) && !/^\s/.test(bit.str)) out += " ";
      }
      out += bit.str;
      prev = bit;
      sawSpace = false;
    }
    /* 탭 양옆 공백·연속 공백 정리 (탭 자체는 표 구조라 남깁니다) */
    return out.replace(/ *\t[ \t]*/g, "\t").replace(/ {2,}/g, " ").trim();
  }).filter((s) => s !== "");
}
