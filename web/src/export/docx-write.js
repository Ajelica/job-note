// 이력서 미리보기와 같은 항목을 OOXML 표로 쓴다.
import { makeZip } from "../lib/zip.js";
import { SECTIONS, personFields, detailLines } from "../resume-schema.js";

const A4_BODY_TWIP = 9638;

/** XML 안에 들어갈 글자 다듬기 */
function x(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");   /* XML 에 못 넣는 제어문자 (탭·줄바꿈은 남김) */
}

/* ---------- 조각 ---------- */

/** 글 한 줄 */
function p(text, { bold = false, size = 20, align = "", spaceBefore = 0, spaceAfter = 40,
                   color = "", indent = 0, keepNext = false } = {}) {
  const runs = String(text ?? "").split("\n").map((line, i) => `
    <w:r><w:rPr>
      ${bold ? "<w:b/>" : ""}${color ? `<w:color w:val="${color}"/>` : ""}
      <w:sz w:val="${size}"/><w:szCs w:val="${size}"/>
    </w:rPr>${i > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`).join("");

  return `<w:p><w:pPr>
      ${keepNext ? "<w:keepNext/>" : ""}
      <w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}" w:line="264" w:lineRule="auto"/>
      ${indent ? `<w:ind w:left="${indent}"/>` : ""}
      ${align ? `<w:jc w:val="${align}"/>` : ""}
    </w:pPr>${runs || "<w:r><w:t/></w:r>"}</w:p>`;
}

/** 섹션 제목 + 아래 밑줄 */
function sectionTitle(text) {
  return `<w:p><w:pPr><w:keepNext/>
      <w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="17181A"/></w:pBdr>
      <w:spacing w:before="280" w:after="100"/>
    </w:pPr>
    <w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${x(text)}</w:t></w:r>
  </w:p>`;
}

function cell(width, contentXml, { shade = "", vAlign = "center", span = 0 } = {}) {
  return `<w:tc><w:tcPr>
      <w:tcW w:w="${width}" w:type="dxa"/>
      ${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}
      ${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ""}
      <w:vAlign w:val="${vAlign}"/>
    </w:tcPr>${contentXml}</w:tc>`;
}

/**
 * @param {string} rowsXml
 * @param {number[]} widths 열 폭(twip). w:tblGrid 는 OOXML 에서 필수 칸이고,
 *        칸 합치기(gridSpan)가 있는 표는 Word 가 이걸 보고 열 폭을 정합니다.
 */
function table(rowsXml, widths) {
  return `<w:tbl><w:tblPr>
      <w:tblW w:w="${A4_BODY_TWIP}" w:type="dxa"/>
      <w:tblBorders>
        <w:top    w:val="single" w:sz="4" w:space="0" w:color="D2CFC7"/>
        <w:left   w:val="none"   w:sz="0" w:space="0" w:color="auto"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="D2CFC7"/>
        <w:right  w:val="none"   w:sz="0" w:space="0" w:color="auto"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E6E4DF"/>
        <w:insideV w:val="none"  w:sz="0" w:space="0" w:color="auto"/>
      </w:tblBorders>
      <w:tblCellMar>
        <w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/>
        <w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/>
      </w:tblCellMar>
      <w:tblLayout w:type="fixed"/>
    </w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rowsXml}</w:tbl>`;
}

/* ---------- 본문 ---------- */

function headBlock(head) {
  const pairs = personFields(head);

  const w1 = 1700, w2 = Math.floor(A4_BODY_TWIP / 2) - w1;
  const rows = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i], b = pairs[i + 1];
    rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>
      ${cell(w1, p(a[0], { bold: true, size: 18, color: "5A5D63", spaceAfter: 0 }), { shade: "F5F3EF" })}
      ${cell(w2, p(a[1], { size: 19, spaceAfter: 0 }))}
      ${cell(w1, b ? p(b[0], { bold: true, size: 18, color: "5A5D63", spaceAfter: 0 }) : p(""), { shade: "F5F3EF" })}
      ${cell(w2, b ? p(b[1], { size: 19, spaceAfter: 0 }) : p(""))}
    </w:tr>`);
  }
  return table(rows.join(""), [w1, w2, w1, w2]);
}

function sectionBlock(def, rows) {
  const out = [sectionTitle(def.title)];

  if (!rows.length) {
    out.push(p(def.emptyText || "—", { size: 19, color: "8C9098" }));
    return out.join("");
  }

  const cols = def.cols;
  const totalW = cols.reduce((n, c) => n + c.w, 0);
  const scale = A4_BODY_TWIP / totalW;
  const widths = cols.map((c) => Math.round(c.w * scale));

  const trs = [`<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${cols.map((c, i) =>
    cell(widths[i], p(c.label, { bold: true, size: 17, color: "5A5D63", spaceAfter: 0, keepNext: true }),
      { shade: "F5F3EF" })).join("")}</w:tr>`];

  for (const [index, row] of rows.entries()) {
    const lines = detailLines(def, row);
    // 짧은 표는 함께 넘기고, 경력은 설명 첫 줄까지만 앞의 행과 묶는다.
    const keepNext = lines.length > 0 || (!def.sub && rows.length <= 3 && index < rows.length - 1);
    trs.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cols.map((c, i) =>
      cell(widths[i], p(row[c.k] || "", { size: 19, spaceAfter: 0, keepNext }))).join("")}</w:tr>`);
    if (lines.length) {
      const body = lines.map(line =>
        p(`· ${line}`, { size: 18, spaceAfter: 20, indent: 100 })).join("");
      trs.push(`<w:tr>${cell(A4_BODY_TWIP, body, { vAlign: "top", span: cols.length })}</w:tr>`);
    }
  }
  return out.join("") + table(trs.join(""), widths);
}

function signBlock(name) {
  const d = new Date();
  const day = `${d.getFullYear()}년 ${String(d.getMonth() + 1).padStart(2, "0")}월 ${String(d.getDate()).padStart(2, "0")}일`;
  return [
    p("위 기재 사항은 사실과 다름없음을 확인합니다.", { size: 18, align: "center", spaceBefore: 420, spaceAfter: 80, keepNext: true }),
    p(day, { size: 18, align: "center", spaceAfter: 80, keepNext: true }),
    p(`성명  ${name || ""}          (인)`, { size: 19, align: "center", spaceAfter: 0 }),
  ].join("");
}

function documentXml(model) {
  const body = [
    p("이 력 서", { bold: true, size: 40, align: "center", spaceAfter: 160, keepNext: true }),
    sectionTitle("인적사항"),
    headBlock(model.head),
    ...model.sections.map((s) => sectionBlock(s.def, s.rows)),
    signBlock(model.head.name),
  ].join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"
               w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr>
    <w:rFonts w:ascii="맑은 고딕" w:eastAsia="맑은 고딕" w:hAnsi="맑은 고딕" w:cs="맑은 고딕"/>
    <w:sz w:val="20"/><w:szCs w:val="20"/><w:color w:val="17181A"/>
  </w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/><w:qFormat/>
  </w:style>
</w:styles>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml"
    ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml"
    ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml"
    ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
    Target="word/document.xml"/>
  <Relationship Id="rId2"
    Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"
    Target="docProps/core.xml"/>
</Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"
    Target="styles.xml"/>
</Relationships>`;

function coreXml(name) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties
  xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>이력서</dc:title>
  <dc:creator>${x(name || "")}</dc:creator>
  <cp:lastModifiedBy>${x(name || "")}</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

/* ---------- 내보내기 ---------- */

/**
 * 이력서 Blob 을 만듭니다.
 * @param {object} model resumeModel() 결과
 */
export function buildResumeDocx(model) {
  return makeZip([
    { name: "[Content_Types].xml", data: CONTENT_TYPES },
    { name: "_rels/.rels",         data: ROOT_RELS },
    { name: "docProps/core.xml",   data: coreXml(model.head.name) },
    { name: "word/document.xml",   data: documentXml(model) },
    { name: "word/styles.xml",     data: STYLES_XML },
    { name: "word/_rels/document.xml.rels", data: DOC_RELS },
  ], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

/** 파일 이름 — 한글 이름은 그대로 두고 경로에 못 쓰는 글자만 뺍니다 */
export function resumeFileName(name) {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const safe = String(name || "이력서").replace(/[\\/:*?"<>|]/g, "").trim() || "이력서";
  return `${safe}_이력서_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.docx`;
}

export { SECTIONS };
