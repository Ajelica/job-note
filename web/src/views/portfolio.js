/* ============================================================
   views/portfolio.js — 공개 화면
   ------------------------------------------------------------
   방문자에게 보이는 화면 + 공개용 파일(public-data.js) 내보내기.

   [공개 분리]
   공개 데이터는 buildPublicData() 한 곳에서만 만듭니다.
   화면 미리보기도, 내려받는 파일도 이 함수의 결과만 씁니다.
   → 미리보기에 안 보이는 건 파일에도 없습니다.
   들어가지 않는 것: 🔒내 정보 중 공개 체크 안 한 칸, 지원 현황, 자기소개서,
   면접 준비, 공고, 메모, 문서 원문.

   public-data.js 가 폴더에 있으면 방문자 화면은 그걸 읽고,
   없으면 이 브라우저에 저장된 내용으로 미리 봅니다.
   ============================================================ */

import { S, commit, saveData, uid, todayStr } from "../store.js";
import { ME, ME_FIELDS, meVal, meIsPublic, maskName } from "../me.js";
import { esc, attr, when, toast, download, confirmAsk, copyWithToast, emptyState } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { safeAssetPath } from "../lib/asset.js";
import { safeHref } from "../jobs/link.js";
import { SECTIONS, linesOf } from "../resume-schema.js";

/* ---------- 공개 파일 불러오기 (있으면) ---------- */

let fileData;            /* undefined = 아직 모름, null = 없음 */
let fileLoad = null;
/** 공개 화면을 처음 열 때만 찾아봅니다 (없으면 404 가 한 번 찍히는 건 정상) */
function loadPublicFile() {
  if (fileLoad) return fileLoad;
  fileLoad = import(new URL("../../public-data.js", import.meta.url).href)
    .then((m) => { fileData = m && m.default && m.default.kind === "jobkit-public" ? m.default : null; })
    .catch(() => { fileData = null; })
    .finally(() => { if (location.hash.startsWith("#/portfolio")) rerender(); });
  return fileLoad;
}

export const isVisitorLink = () => /[?&]public\b/.test(location.hash);

/** 방문자 링크에서 상단에 쓸 이름 — 공개 파일에 적힌 것만 (내 정보를 직접 읽지 않습니다) */
export function visitorSiteName() {
  if (!isVisitorLink()) return "";
  if (fileData) return fileData.siteName || (fileData.person && fileData.person.name) || "";
  if (fileData === null) return buildPublicData().siteName;
  return "";
}
export const isVisitorMode = () => isVisitorLink() || S.settings.publicPreview === true;

/* ---------- 공개 데이터 만들기 (유일한 관문) ---------- */

export function buildPublicData() {
  const pub = (k) => (meIsPublic(k) ? meVal(k).trim() : "");
  const rawName = pub("name");
  const maskedName = S.settings.publicMask ? maskName(rawName) : rawName;
  const person = {
    name: maskedName,
    job: pub("job"), pitch: pub("pitch"),
    school: pub("school"), major: pub("major"), grade: pub("grade"),
    email: pub("email"), phone: pub("phone"),
    photo: meIsPublic("photo") ? safeAssetPath(meVal("photo")) : "",
  };
  for (const k of Object.keys(person)) if (!person[k]) delete person[k];

  const links = ME.links.filter((l) => l.public && safeHref(l.url)).map((l) => ({ label: l.label || "링크", url: safeHref(l.url) }));

  const sec = (key, allowedKeys) => {
    const def = SECTIONS.find((s) => s.key === key);
    const allowed = new Set(allowedKeys);
    return (S.resume[key] || []).filter((r) => def.fields.some((f) => String(r[f.k] || "").trim()))
      .map((r) => {
        const o = {};
        for (const f of def.fields) {
          if (allowed.has(f.k) && String(r[f.k] || "").trim()) o[f.k] = String(r[f.k]).trim();
        }
        if (def.sub && allowed.has(def.sub.k) && String(r[def.sub.k] || "").trim()) o[def.sub.k] = String(r[def.sub.k]).trim();
        return o;
      });
  };

  const rawSiteName = (S.settings.siteName || "").trim();
  const siteName = S.settings.publicMask && rawName && rawSiteName === rawName
    ? (maskedName || "")
    : (rawSiteName || person.name || "");

  return {
    kind: "jobkit-public",
    v: 1,
    builtAt: todayStr(),
    siteName,
    person,
    links,
    experiences: S.experiences.filter((e) => e.title).map((e) => ({
      kind: e.kind || "", title: e.title, period: e.period || "", org: e.org || "",
      summary: e.summary || "", result: e.result || "" })),
    works: S.works.filter((w) => w.title).map((w) => ({
      title: w.title, kind: w.kind || "", summary: w.summary || "",
      url: safeHref(w.url) || "", image: safeAssetPath(w.image) })),
    education: meIsPublic("school") ? sec("education", ["period", "school", "major", "status"]) : [],
    career: sec("career", ["period", "company", "role", "type", "duties"]),
    certificates: sec("certificates", ["date", "name", "issuer"]),
    languages: sec("languages", ["test", "score", "date"]),
    awards: sec("awards", ["date", "title", "org"]),
    activities: sec("activities", ["category", "period", "title"]),
  };
}

/* ---------- 공개 화면 그리기 ---------- */

function listSection(title, rows, fmt, tag = "h2") {
  if (!rows || !rows.length) return "";
  return `<section class="pub-section"><${tag} class="section-label">${esc(title)}</${tag}>
    <div class="rows" style="border-top:0">${rows.map(fmt).join("")}</div></section>`;
}

export function renderPublic(d, { embedded = false } = {}) {
  const p = d.person || {};
  const nameTag = embedded ? "div" : "h1";
  const secTag = embedded ? "h3" : "h2";
  if (!p.name && !p.job && !(d.experiences || []).length) {
    return `<article class="pub"><${nameTag} class="pub-name">${esc(d.siteName || "포트폴리오")}</${nameTag}>${emptyState("아직 공개된 내용이 없습니다", "내 정보에서 '공개'로 체크한 항목과 경험·작업물이 여기에 나옵니다.")}</article>`;
  }
  const edu = [p.school, p.major, p.grade].filter(Boolean).join(" · ");
  const photo = safeAssetPath(p.photo);
  return `
    <article class="pub">
      <div class="row" style="gap:20px;align-items:flex-start;flex-wrap:nowrap">
        <div style="flex:1;min-width:0">
          <${nameTag} class="pub-name">${esc(p.name || d.siteName || "포트폴리오")}</${nameTag}>
          <div class="pub-role">${esc([p.job ? `${p.job} 지망` : "", edu].filter(Boolean).join(" · "))}</div>
        </div>
        ${when(photo, `<img src="${attr(photo)}" alt="${attr((p.name || "지원자") + " 프로필 사진")}" loading="lazy" data-pub-img width="96" height="128" style="object-fit:cover;border-radius:6px;border:1px solid var(--rule)">`)}
      </div>
      ${when(p.pitch, `<p class="pub-lede">${esc(p.pitch)}</p>`)}
      <div class="row" style="gap:14px">
        ${when(p.email, `<a href="mailto:${attr(p.email)}">${esc(p.email)}</a>`)}
        ${when(p.phone, `<span>${esc(p.phone)}</span>`)}
        ${(d.links || []).map((l) => { const h = safeHref(l.url); return h ? `<a href="${attr(h)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>` : ""; }).join("")}
      </div>

      ${listSection("경험", d.experiences, (e) => `
        <div class="row-item" style="display:block;padding:12px 0">
          <div class="row-item-title" style="font-size:16px">${esc(e.title)}</div>
          <div class="row-item-sub">${esc([e.kind, e.org, e.period].filter(Boolean).join(" · "))}</div>
          ${when(e.summary, `<p style="margin:6px 0 0">${esc(e.summary)}</p>`)}
          ${when(e.result, `<ul style="margin:6px 0 0">${linesOf(e.result).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`)}
        </div>`, secTag)}

      ${listSection("작업물", d.works, (w) => {
        const h = safeHref(w.url);
        const img = safeAssetPath(w.image);
        return `<div class="row-item" style="padding:12px 0">
          ${when(img, `<img src="${attr(img)}" alt="${attr(w.title ? w.title + " 이미지" : "작업물 이미지")}" loading="lazy" data-pub-img width="120" height="80" style="object-fit:cover;border-radius:6px;border:1px solid var(--rule)">`)}
          <div class="row-item-main">
            <div class="row-item-title" style="font-size:16px">${h ? `<a href="${attr(h)}" target="_blank" rel="noopener noreferrer">${esc(w.title)}</a>` : esc(w.title)}</div>
            <div class="row-item-sub">${esc(w.kind || "")}</div>
            ${when(w.summary, `<p style="margin:4px 0 0">${esc(w.summary)}</p>`)}
          </div></div>`;
      }, secTag)}

      ${listSection("학력", d.education, (r) => `<div class="row-item" style="padding:8px 0"><div class="row-item-main">
        <div class="row-item-title">${esc([r.school, r.major].filter(Boolean).join(" · "))}</div>
        <div class="row-item-sub">${esc([r.period, r.status].filter(Boolean).join(" · "))}</div></div></div>`, secTag)}
      ${listSection("경력", d.career, (r) => `<div class="row-item" style="display:block;padding:8px 0">
        <div class="row-item-title">${esc([r.company, r.role].filter(Boolean).join(" · "))}</div>
        <div class="row-item-sub">${esc([r.period, r.type].filter(Boolean).join(" · "))}</div>
        ${when(r.duties, `<ul style="margin:4px 0 0">${linesOf(r.duties).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`)}</div>`, secTag)}
      ${listSection("자격 · 어학", [...(d.certificates || []).map((c) => ({ t: c.name, s: [c.issuer, c.date].filter(Boolean).join(" · ") })),
        ...(d.languages || []).map((l) => ({ t: `${l.test} ${l.score || ""}`, s: l.date || "" }))],
        (x) => `<div class="row-item" style="padding:8px 0"><div class="row-item-main"><div class="row-item-title">${esc(x.t)}</div>
          <div class="row-item-sub">${esc(x.s)}</div></div></div>`, secTag)}
      ${listSection("수상 · 활동", [...(d.awards || []).map((a) => ({ t: a.title, s: [a.org, a.date].filter(Boolean).join(" · ") })),
        ...(d.activities || []).map((a) => ({ t: a.title, s: [a.category, a.period].filter(Boolean).join(" · ") }))],
        (x) => `<div class="row-item" style="padding:8px 0"><div class="row-item-main"><div class="row-item-title">${esc(x.t)}</div>
          <div class="row-item-sub">${esc(x.s)}</div></div></div>`, secTag)}
    </article>`;
}

/* ---------- 화면 ---------- */

function worksEditor() {
  return `
    <section class="panel panel-flush">
      <div class="panel-head"><h2>작업물</h2><span class="panel-hint">이미지는 assets/ 폴더에 넣고 경로를 적습니다</span>
        <button class="btn btn-sm" type="button" data-act="pf-work-add">+ 작업물</button></div>
      <div class="panel-body">
        ${S.works.length === 0 ? emptyState("작업물이 없습니다", "기획서·분석 리포트·디자인 시안처럼 보여 줄 수 있는 결과물을 적으세요.")
          : S.works.map((w, i) => `
          <div class="entry">
            <div class="entry-head"><span class="entry-num">${i + 1}</span><span class="entry-title">${esc(w.title || "새 작업물")}</span>
              <button class="icon-btn icon-btn-danger" type="button" data-act="pf-work-del" data-i="${i}" title="삭제" aria-label="작업물 삭제"><span aria-hidden="true">✕</span></button></div>
            <div class="fields">
              <div class="field"><label for="wk-${i}-t">제목</label><input id="wk-${i}-t" type="text" value="${attr(w.title)}" data-bind="works.${i}.title"></div>
              <div class="field"><label for="wk-${i}-k">종류</label><input id="wk-${i}-k" type="text" value="${attr(w.kind)}" data-bind="works.${i}.kind" placeholder="문서 · 분석 · 디자인"></div>
              <div class="field"><label for="wk-${i}-u">링크</label><input id="wk-${i}-u" type="url" value="${attr(w.url)}" data-bind="works.${i}.url" placeholder="https://"></div>
              <div class="field"><label for="wk-${i}-img">이미지 경로</label><input id="wk-${i}-img" type="text" value="${attr(w.image)}" data-bind="works.${i}.image" placeholder="assets/work1.png"></div>
              <div class="field field-wide"><label for="wk-${i}-s">한 줄 설명</label><input id="wk-${i}-s" type="text" value="${attr(w.summary)}" data-bind="works.${i}.summary"></div>
            </div>
            ${when(w.url && !safeHref(w.url), `<p class="hint" style="color:var(--signal-ink);margin:6px 0 0">http(s) 주소가 아니라 포트폴리오에서 링크로 걸지 않습니다.</p>`)}
            ${when(w.image && !safeAssetPath(w.image), `<p class="hint" style="color:var(--signal-ink);margin:6px 0 0">assets/ 같은 상대 경로만 씁니다 (한글·공백·다른 사이트 주소 안 됨).</p>`)}
          </div>`).join("")}
      </div>
    </section>`;
}

export function render() {
  loadPublicFile();
  const local = buildPublicData();

  /* 방문자 링크(#/portfolio?public) — 파일이 있으면 파일, 없으면 이 브라우저 것 */
  if (isVisitorLink()) {
    if (fileData === undefined) return `<div class="view-loading" role="status">불러오는 중…</div>`;
    return renderPublic(fileData || local);
  }
  if (S.settings.publicPreview) {
    return `${renderPublic(local)}
      <div class="visitor-bar"><span>방문자 시점 미리보기</span>
        <button class="btn btn-sm" type="button" data-act="pf-preview">작업 화면으로 돌아가기</button></div>`;
  }

  const hidden = ME_FIELDS.filter((f) => meVal(f.k).trim() && !meIsPublic(f.k)).map((f) => f.label);
  const differs = fileData && JSON.stringify({ ...fileData, builtAt: "" }) !== JSON.stringify({ ...local, builtAt: "" });

  return `
    <div class="view-head">
      <h1>포트폴리오</h1>
      <div class="view-actions">
        <button class="btn btn-primary" type="button" data-act="pf-export">공개용 파일 내보내기</button>
        <button class="btn" type="button" data-act="pf-preview">방문자 시점으로 보기</button>
        <button class="btn" type="button" data-act="pf-copy-url">방문자 링크 복사</button>
        <a class="btn btn-ghost" href="#/portfolio?public" target="_blank" rel="noopener">방문자 링크 열기 ↗</a>
        <button class="btn btn-ghost" type="button" data-act="pf-print">인쇄 · PDF</button>
        <label class="row check-label">
          <input type="checkbox" data-bind="settings.publicMask" ${S.settings.publicMask ? "checked" : ""}>
          이름 가리기 (${esc(maskName(meVal("name")) || "홍○○")})</label>
      </div>
    </div>

    <div class="stack">
      ${when(differs, `<p class="hint">공개 파일과 현재 내용이 다릅니다.</p>`)}

      ${when(hidden.length, `<p class="hint compact-hint">공개하지 않는 칸: ${esc(hidden.join(" · "))} —
        바꾸려면 <a href="#/resume">이력서 화면의 내 정보</a>에서 체크하세요.</p>`)}

      <section class="panel">
        <div class="panel-head"><h2>미리보기</h2><span class="panel-hint">내보내는 파일과 같은 내용</span></div>
        <div class="panel-body">${renderPublic(local, { embedded: true })}</div>
      </section>

      ${worksEditor()}

      <section class="panel"><div class="panel-body">
        <div class="field"><label for="pf-site">사이트 이름 (비우면 내 이름)</label>
          <input id="pf-site" type="text" value="${attr(S.settings.siteName)}" data-bind="settings.siteName" placeholder="${attr(meVal("name") || "취준 노트")}"></div>
      </div></section>
    </div>`;
}

/** 공개용 파일 글자 */
export function publicFileText(d = buildPublicData()) {
  return `/* 취준 노트 — 공개용 데이터 (${d.builtAt} 자동 생성)
   공개로 체크한 항목만 들어 있습니다. 연락처(공개 체크 안 한 것)·지원 현황·자기소개서·면접 준비는 들어가지 않습니다.
   index.html과 같은 폴더에 보관합니다. */
export default ${JSON.stringify(d, null, 2)};
`;
}

export function mount(root) {
  for (const img of root.querySelectorAll("img[data-pub-img]")) {
    img.addEventListener("error", () => { img.hidden = true; });
  }
}

export const actions = {
  "pf-export": () => {
    download("public-data.js", publicFileText(), "text/javascript");
    toast("공개용 파일을 저장했습니다.", "good");
  },
  "pf-preview": () => {
    S.settings.publicPreview = !S.settings.publicPreview;
    rerender();
    window.scrollTo(0, 0);
  },
  "pf-copy-url": () => copyWithToast(`${location.origin}${location.pathname}#/portfolio?public`, "방문자 링크를 복사했습니다."),
  "pf-print": () => window.print(),
  "pf-work-add": () => {
    S.works.push({ id: uid("wk"), title: "", kind: "", url: "", image: "", summary: "" });
    saveData();
    rerender();
    setTimeout(() => document.querySelector(`#wk-${S.works.length - 1}-t`)?.focus(), 30);
  },
  "pf-work-del": async ({ dataset }) => {
    const w = S.works[Number(dataset.i)];
    if (!w) return;
    if (w.title || w.summary || w.url || w.image) {
      const ok = await confirmAsk({ title: "작업물을 삭제하시겠습니까?", okText: "삭제", danger: true });
      if (!ok) return;
    }
    if (!S.works.includes(w)) return;
    commit("작업물 삭제", () => { S.works.splice(S.works.indexOf(w), 1); });
    rerender();
  },
};
