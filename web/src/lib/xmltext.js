/* ============================================================
   lib/xmltext.js — XML·HTML 을 "줄과 탭이 살아있는 글자" 로
   ------------------------------------------------------------
   docx · hwpx · odt · html 이 같은 코드를 씁니다.

   [왜 localName 인가]
   태그 접두사(w: / hp:)나 네임스페이스 URI 로 찾으면, 만든 프로그램이
   다르거나 규격 개정판이 바뀌면 하나도 못 찾습니다. node.localName 은
   접두사·URI 와 무관하게 "p", "t", "tbl" 을 줍니다.

   [왜 탭이 중요한가]
   한국 이력서는 거의 다 표 한 덩어리입니다. 셀 경계에 탭, 행 경계에
   줄바꿈을 넣으면 "성명<탭>홍길동" 이 되고, 라벨-값 읽기가 거의
   확실하게 맞습니다. 탭을 공백으로 뭉개면 정확도가 절반으로 떨어집니다.
   ============================================================ */

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** 프로필 없이 쓰는 기본값 */
const EMPTY = new Set();

/**
 * @param {Node} root
 * @param {{
 *   textTags: Set<string>|null,   // null = 모든 텍스트 노드를 담습니다 (방어용 폴백)
 *   paraTags?: Set<string>, tableTags?: Set<string>,
 *   rowTags?: Set<string>, cellTags?: Set<string>,
 *   tabTags?: Set<string>, brTags?: Set<string>, pageTags?: Set<string>,
 *   skipTags?: Set<string>,
 *   onLink?: (node:Element) => string   // 링크를 만나면 붙일 글자
 * }} profile
 * @returns {string}
 */
export function xmlToBlockText(root, profile) {
  const P = {
    textTags: profile.textTags,
    paraTags: profile.paraTags || EMPTY,
    tableTags: profile.tableTags || EMPTY,
    rowTags: profile.rowTags || EMPTY,
    cellTags: profile.cellTags || EMPTY,
    tabTags: profile.tabTags || EMPTY,
    brTags: profile.brTags || EMPTY,
    pageTags: profile.pageTags || EMPTY,
    skipTags: profile.skipTags || EMPTY,
    onLink: profile.onLink || null,
    collapseWs: profile.collapseWs === true,
  };

  const out = [];
  /* 셀 안에 몇 겹 들어와 있는지. Word·한글은 셀마다 문단(<p>)이 있어서, 문단 끝을 늘
     줄바꿈으로 내면 "성명<탭>홍길동" 이 "성명\n<탭>홍길동" 으로 쪼개집니다.
     셀 안의 문단 끝은 공백으로 냅니다. */
  let cellDepth = 0;
  /* 재귀 대신 명시적 스택 — 수백 쪽 문서에서 스택이 넘치지 않게 */
  const stack = [{ node: root, phase: 0 }];

  while (stack.length) {
    const frame = stack[stack.length - 1];
    const node = frame.node;

    if (frame.phase === 0) {
      frame.phase = 1;

      if (node.nodeType === TEXT_NODE) {
        if (P.textTags === null) {
          const v = node.nodeValue || "";
          /* HTML 은 들여쓰기 공백·줄바꿈이 의미가 없습니다 */
          out.push(P.collapseWs ? v.replace(/\s+/g, " ") : v);
        }
        stack.pop();
        continue;
      }
      if (node.nodeType !== ELEMENT_NODE) { stack.pop(); continue; }

      const name = node.localName || node.nodeName;

      if (P.skipTags.has(name)) { stack.pop(); continue; }

      if (P.textTags && P.textTags.has(name)) {
        /* xml:space="preserve" 로 앞뒤 공백이 의미를 가질 수 있으니 그대로 담습니다 */
        out.push(node.textContent || "");
        stack.pop();
        continue;
      }

      if (P.tabTags.has(name))  { out.push("\t"); stack.pop(); continue; }
      if (P.brTags.has(name))   { out.push("\n"); stack.pop(); continue; }
      if (P.pageTags.has(name)) { out.push("\n\n"); stack.pop(); continue; }

      if (P.tableTags.has(name)) out.push("\n");
      if (P.cellTags.has(name)) cellDepth += 1;

      /* 자식들을 역순으로 넣어 문서 순서대로 처리되게 */
      const kids = node.childNodes;
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], phase: 0 });
      continue;
    }

    /* 닫는 쪽 */
    stack.pop();
    if (node.nodeType !== ELEMENT_NODE) continue;
    const name = node.localName || node.nodeName;

    if (P.cellTags.has(name))  { out.push("\t"); cellDepth = Math.max(0, cellDepth - 1); }
    if (P.rowTags.has(name))   out.push("\n");
    if (P.paraTags.has(name))  out.push(cellDepth > 0 ? " " : "\n");
    if (P.tableTags.has(name)) out.push("\n");
    if (P.onLink) {
      const extra = P.onLink(node);
      if (extra) out.push(extra);
    }
  }

  return tidy(out.join(""));
}

/** 탭·줄바꿈 정리. 탭 자체는 지우지 않습니다. */
export function tidy(s) {
  return String(s)
    .replace(/\r\n?/g, "\n")
    .replace(/ *\t */g, "\t")     /* 셀 안 문단 끝 공백이 탭 옆에 남은 것 */
    .replace(/\t{2,}/g, "\t")     /* 빈 셀이 줄줄이 나오면 탭 하나로 */
    .replace(/\t+\n/g, "\n")      /* 줄 끝의 탭은 버립니다 */
    .replace(/^[ \t]+/gm, "")     /* 줄 앞의 공백·빈 셀 탭 */
    .replace(/\n[ \t]+\n/g, "\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * XML 문자열을 파싱합니다. DOMParser 는 실패해도 예외를 던지지 않으므로
 * parsererror 노드를 직접 확인해야 합니다.
 * @returns {Document}
 */
export function parseXml(text) {
  const clean = String(text).replace(/^\uFEFF/, "");
  const doc = new DOMParser().parseFromString(clean, "application/xml");
  const bad = doc.getElementsByTagName("parsererror");
  if (bad.length || (doc.documentElement && doc.documentElement.nodeName === "parsererror")) {
    const why = bad.length ? String(bad[0].textContent || "").slice(0, 200) : "";
    throw new Error(`문서 안의 XML 을 읽지 못했습니다. ${why}`);
  }
  if (!doc.documentElement) throw new Error("문서 안이 비어 있습니다.");
  return doc;
}

export function parseHtml(text) {
  return new DOMParser().parseFromString(String(text), "text/html");
}

/* ---------- 형식별 프로필 ---------- */

export const DOCX_PROFILE = {
  textTags:  new Set(["t", "delText"]),
  paraTags:  new Set(["p"]),
  tableTags: new Set(["tbl"]),
  rowTags:   new Set(["tr"]),
  cellTags:  new Set(["tc"]),
  tabTags:   new Set(["tab"]),
  brTags:    new Set(["br", "cr"]),
  /* instrText: 필드 코드(PAGE, HYPERLINK "http://...") 가 본문에 섞이는 걸 막습니다
     del: 변경 추적으로 지운 글자가 되살아나는 걸 막습니다 */
  skipTags: new Set(["rPr", "pPr", "tblPr", "tcPr", "trPr", "sectPr", "numPr",
                     "instrText", "proofErr", "bookmarkStart", "bookmarkEnd",
                     "del", "commentReference", "commentRangeStart", "commentRangeEnd",
                     "footnoteReference", "endnoteReference", "fldChar",
                     "lastRenderedPageBreak", "tblGrid"]),
};

export const HWPX_PROFILE = {
  textTags:  new Set(["t"]),
  paraTags:  new Set(["p"]),
  tableTags: new Set(["tbl"]),
  rowTags:   new Set(["tr"]),
  cellTags:  new Set(["tc"]),
  tabTags:   new Set(["tab"]),
  brTags:    new Set(["lineBreak", "lineseg"]),
  skipTags:  new Set(["secPr", "charPr", "paraPr", "header", "footer",
                      "fieldBegin", "fieldEnd", "ctrl", "colPr", "linesegarray"]),
};

export const ODT_PROFILE = {
  textTags:  null,      /* ODT 는 텍스트가 여러 요소에 흩어져 있어 전부 모읍니다 */
  paraTags:  new Set(["p", "h", "list-item"]),
  tableTags: new Set(["table"]),
  rowTags:   new Set(["table-row"]),
  cellTags:  new Set(["table-cell"]),
  tabTags:   new Set(["tab"]),
  brTags:    new Set(["line-break"]),
  skipTags:  new Set(["automatic-styles", "styles", "font-face-decls",
                      "meta", "settings", "scripts", "annotation"]),
};

export const HTML_PROFILE = {
  textTags:  null,
  collapseWs: true,
  /* tr 은 rowTags 에만 둡니다 — 양쪽에 두면 표 행 사이에 빈 줄이 생깁니다 */
  paraTags:  new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "dt", "dd"]),
  tableTags: new Set(["table"]),
  rowTags:   new Set(["tr"]),
  cellTags:  new Set(["td", "th"]),
  brTags:    new Set(["br"]),
  skipTags:  new Set(["script", "style", "head", "noscript", "svg", "template", "iframe"]),
};
