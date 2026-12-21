/* ============================================================
   import/readers.js — 형식별로 글자 뽑아내기
   ------------------------------------------------------------
   docx · hwpx · odt · html · txt. PDF 는 pdftext.js 에 따로 있습니다
   (필요할 때만 큰 라이브러리를 불러오기 위해).
   ============================================================ */

import { readZipEntries, decodeUtf8 } from "../lib/zip.js";
import { parseXml, parseHtml, xmlToBlockText,
         DOCX_PROFILE, HWPX_PROFILE, ODT_PROFILE, HTML_PROFILE } from "../lib/xmltext.js";
import { stripWs } from "../lib/textnorm.js";

/* ---------- docx ---------- */

export async function docxToText(buf) {
  const map = await readZipEntries(buf, {
    include: (n) => n === "word/document.xml" || n === "word/_rels/document.xml.rels",
  });

  const body = map.get("word/document.xml");
  if (!body) throw new Error("Word 문서 안에 본문(word/document.xml)이 없습니다.");

  /* 링크 주소 표 — 한국 이력서의 깃허브·노션 주소는 대개 글자에 링크만 걸려 있어서
     주소가 본문에 안 나옵니다. rels 에서 꺼내 글자 옆에 붙입니다. */
  const rels = new Map();
  const relBytes = map.get("word/_rels/document.xml.rels");
  if (relBytes) {
    try {
      const rdoc = parseXml(decodeUtf8(relBytes));
      for (const el of rdoc.getElementsByTagName("*")) {
        if ((el.localName || "") !== "Relationship") continue;
        const id = el.getAttribute("Id");
        const target = el.getAttribute("Target") || "";
        if (id && /^https?:\/\//i.test(target)) rels.set(id, target);
      }
    } catch (e) { /* 링크 표가 깨져도 본문은 읽습니다 */ }
  }

  const doc = parseXml(decodeUtf8(body));
  const seen = new Set();
  const text = xmlToBlockText(doc.documentElement, {
    ...DOCX_PROFILE,
    onLink(node) {
      if ((node.localName || "") !== "hyperlink") return "";
      let id = "";
      for (const a of node.attributes) if (a.localName === "id") { id = a.value; break; }
      const url = rels.get(id);
      if (!url || seen.has(url)) return "";
      seen.add(url);
      return ` <${url}>`;
    },
  });

  return {
    text,
    warnings: [],
    meta: { links: [...seen], paragraphs: doc.getElementsByTagName("*").length },
  };
}

/* ---------- hwpx ---------- */

export async function hwpxToText(buf) {
  const map = await readZipEntries(buf, {
    include: (n) => /^Contents\//i.test(n) || /^Preview\/PrvText\.txt$/i.test(n),
  });

  /* 섹션 순서는 content.hpf(OPF)의 spine 이 정답입니다 */
  let order = [];
  const hpf = map.get("Contents/content.hpf");
  if (hpf) {
    try {
      const doc = parseXml(decodeUtf8(hpf));
      const href = new Map();
      for (const el of doc.getElementsByTagName("*")) {
        const n = el.localName || "";
        if (n === "item") {
          const id = el.getAttribute("id");
          const h = el.getAttribute("href") || "";
          if (id && /section\d+\.xml$/i.test(h)) href.set(id, h.replace(/^\.?\//, ""));
        }
      }
      for (const el of doc.getElementsByTagName("*")) {
        if ((el.localName || "") !== "itemref") continue;
        const ref = el.getAttribute("idref");
        const h = href.get(ref);
        if (h) order.push(h.startsWith("Contents/") ? h : `Contents/${h}`);
      }
    } catch (e) { order = []; }
  }

  if (!order.length) {
    /* 폴백 — 이름으로 찾고 숫자 순으로 정렬 (section10 이 section2 앞에 오면 안 됩니다) */
    order = [...map.keys()]
      .filter((n) => /^Contents\/section(\d+)\.xml$/i.test(n))
      .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
  }
  if (!order.length) throw new Error("한글 문서 안에 본문 섹션이 없습니다.");

  const warnings = [];
  const render = (profile) => order.map((name) => {
    const bytes = map.get(name);
    if (!bytes) return "";
    try {
      const doc = parseXml(decodeUtf8(bytes));
      return xmlToBlockText(doc.documentElement, profile);
    } catch (e) {
      warnings.push(`섹션 ${name} 을 읽지 못했습니다.`);
      return "";
    }
  }).join("\n\n");

  let text = render(HWPX_PROFILE);
  let usedFallback = false;

  /* 네임스페이스 개정판·서드파티 변환기 때문에 요소 이름이 다를 수 있습니다.
     거의 아무것도 못 뽑았으면 "문서 순서대로 모든 텍스트 노드" 로 다시 합니다. */
  if (stripWs(text).length < 40) {
    text = render({ ...HWPX_PROFILE, textTags: null });
    usedFallback = true;
    warnings.push("한글 문서의 구조를 정확히 읽지 못해 글자만 순서대로 모았습니다. 표 모양이 흐트러질 수 있습니다.");
  }

  /* 첫 쪽 미리보기와 비교해 너무 짧으면 알려 줍니다 */
  const prv = map.get("Preview/PrvText.txt");
  if (prv) {
    try {
      const preview = decodeUtf8(prv);
      if (stripWs(text).length < stripWs(preview).length * 0.5) {
        warnings.push("문서에서 뽑은 글자가 미리보기보다 적습니다. 빠진 내용이 있을 수 있습니다.");
      }
    } catch (e) { /* 무시 */ }
  }

  return { text, warnings, meta: { sections: order, usedFallback } };
}

/* ---------- odt ---------- */

export async function odtToText(buf) {
  const map = await readZipEntries(buf, { include: (n) => n === "content.xml" });
  const bytes = map.get("content.xml");
  if (!bytes) throw new Error("문서 안에 본문(content.xml)이 없습니다.");
  const doc = parseXml(decodeUtf8(bytes));
  return { text: xmlToBlockText(doc.documentElement, ODT_PROFILE), warnings: [], meta: {} };
}

/* ---------- html ---------- */

export function htmlToText(str) {
  const doc = parseHtml(str);
  const root = doc.body || doc.documentElement;
  const text = xmlToBlockText(root, HTML_PROFILE);
  return { text, warnings: [], meta: {} };
}

/* ---------- 텍스트 ---------- */

/**
 * UTF-8 로 먼저 시도하고, 깨지면 CP949(euc-kr)로 다시 읽습니다.
 * 한국에서 만든 .txt 는 CP949 인 경우가 여전히 많습니다.
 */
export function bytesToText(bytes) {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), warnings: [], meta: { encoding: "utf-8" } };
  } catch (e) {
    try {
      const text = new TextDecoder("euc-kr").decode(bytes);
      return { text, warnings: [], meta: { encoding: "euc-kr" } };
    } catch (e2) {
      return {
        text: new TextDecoder("utf-8").decode(bytes),
        warnings: ["글자 인코딩을 알 수 없어 일부가 깨졌을 수 있습니다."],
        meta: { encoding: "unknown" },
      };
    }
  }
}
