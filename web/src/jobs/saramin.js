import { S, todayStr } from "../store.js";
import { meVal } from "../me.js";
import { esc, attr, when, toast, openModal, closeModal } from "../ui/dom.js";
import { rerender } from "../ui/app.js";
import { deadlineToISO } from "../lib/dates.js";
import { parseJobLink } from "./link.js";
import { alreadySaved, addPostings, upsertJobPosting } from "./apply-job.js";

const messages = {
  input: "검색어를 확인해 주세요.",
  code: "연결 문구가 올바르지 않거나 만료됐습니다. 새로 발급해 주세요.",
  missing: "PlayMCP 도구함에 사람인을 추가해 주세요.",
  expired: "연결이 만료됐습니다. 다시 연결해 주세요.",
  schema: "사람인 검색 조건이 변경됐습니다.",
  format: "사람인 검색 결과를 읽을 수 없습니다.",
  search: "사람인에서 검색을 처리하지 못했습니다.",
  busy: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
  timeout: "검색 시간이 초과됐습니다.",
  service: "사람인 검색 서버에 연결할 수 없습니다.",
  server: "검색 서버가 없습니다. 로컬에서는 Node.js 22 이상으로 실행해 주세요.",
  origin: "현재 주소에서는 연결할 수 없습니다.",
};

const LOC_OPTIONS = ["", "서울", "경기", "인천", "부산", "대구", "대전", "광주", "울산", "세종"];

function classifyCareer(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (/무관/.test(t)) return "any";
  if (/신입/.test(t) && !/경력/.test(t)) return "new";
  if (/경력/.test(t)) return /신입/.test(t) ? "any" : "experienced";
  return "";
}

function classifyEducation(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (/무관/.test(t)) return "any";
  if (/석사|박사|대학원/.test(t)) return "master";
  if (/대졸|학사|4년/.test(t)) return "bachelor";
  if (/초대졸|전문학사|2,3년|2년/.test(t)) return "associate";
  if (/고졸/.test(t)) return "highschool";
  return "";
}

// 연결 문구에 포함된 명령이나 URL은 읽지 않는다.
function oneTimeCode(text) {
  const raw = text.trim();
  const value = raw.match(/\boneTimeToken["'*\x60\s]*[:=]\s*["'\x60<]*([a-zA-Z0-9._~+/=-]{6,4096})/i)?.[1] || raw;
  return /^[a-zA-Z0-9._~+/=-]{6,4096}$/.test(value) ? value : "";
}

function posting(item, now, sourceProvider = "mcp") {
  if (!item || !/^\d{5,10}$/.test(String(item.recIdx || "")) || !item.title) return null;
  const { ref } = parseJobLink("https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=" + item.recIdx);
  if (!ref) return null;
  const text = item.deadlineText || "";
  const d = deadlineToISO(text, now, now);
  const career = item.career || "";
  const education = item.education || "";
  return {
    key: ref.key, site: "saramin", url: ref.canonicalUrl,
    title: item.title, company: item.company || "", employmentType: item.employmentType || "",
    career: { text: career, kind: classifyCareer(career) },
    education: { text: education, minLevel: classifyEducation(education) },
    locations: item.location ? [item.location] : [],
    salaryText: item.salary || "",
    deadline: { text, iso: d.iso || "", kind: d.kind, asOf: now, uncertain: d.warn === "PAST_DATE" },
    expired: item.active === false || Boolean(d.iso && d.iso < now),
    source: { site: "saramin", readMethod: sourceProvider === "openapi" ? "openapi" : "mcp", id: ref.id, readAt: now },
    requirements: [], duties: [], process: [], keywords: Array.isArray(item.keywords) ? item.keywords : [], preferNote: "",
  };
}

function resultRow(job, i) {
  const saved = alreadySaved(job.key);
  const applied = !saved && S.applications.some(a => a.key === job.key);
  const meta = [job.company, ...job.locations, job.career.text, job.salaryText, job.deadline.iso || job.deadline.text].filter(Boolean);
  return `<div class="saramin-row">
    <label><input type="checkbox" value="${i}" ${saved ? "disabled" : ""}>
      <span><b>${esc(job.title)}</b>
        <small>${esc(meta.join(" · "))}</small>
        ${saved ? "<small>담은 공고</small>" : applied ? "<small>기존 지원에 연결</small>" : ""}
      </span>
    </label>
    <a href="${attr(job.url)}" target="_blank" rel="noopener noreferrer">원문 ↗</a>
  </div>`;
}

async function callSaraminApi(payload, signal) {
  const res = await fetch("/api/saramin", {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json", "X-Job-Note": "1" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({ error: "server" }));
  return { ok: res.ok, status: res.status, data };
}

/**
 * Fetches full public details of a single Saramin posting via /api/saramin (no login needed).
 */
export async function fetchSaraminDetailClient(recIdx, signal) {
  const { ok, data } = await callSaraminApi({ action: "detail", recIdx }, signal);
  if (!ok || data.error || !data.detail) throw new Error(data.error || "service");
  const det = data.detail;
  const now = todayStr();
  const { ref } = parseJobLink(`https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=${det.recIdx}`);
  const dText = det.deadlineIso || det.deadlineText || "";
  const d = deadlineToISO(dText, now, now);
  const must = Array.isArray(det.requirements?.must) ? det.requirements.must : [];
  const prefer = Array.isArray(det.requirements?.prefer) ? det.requirements.prefer : [];
  const job = {
    key: ref ? ref.key : `saramin:${det.recIdx}`,
    site: "saramin",
    url: ref ? ref.canonicalUrl : det.url,
    company: det.company || "",
    title: det.title || "",
    employmentType: "",
    career: { text: det.career || "", kind: classifyCareer(det.career) },
    education: { text: det.education || "", minLevel: classifyEducation(det.education) },
    locations: Array.isArray(det.locations) ? det.locations : [],
    salaryText: det.salaryText || "",
    deadline: { text: det.deadlineText || det.deadlineIso || "", iso: d.iso || det.deadlineIso || "", kind: d.kind || (det.deadlineIso ? "date" : ""), asOf: now, uncertain: d.warn === "PAST_DATE" },
    duties: Array.isArray(det.duties) ? det.duties : [],
    requirements: [...must.map(t => ({ text: t, must: true })), ...prefer.map(t => ({ text: t, must: false }))],
    preferNote: "",
    keywords: [],
    process: Array.isArray(det.process) ? det.process : [],
    source: { site: "saramin", readMethod: "saramin-detail", readAt: now, id: det.recIdx },
    notFound: [],
    expired: Boolean(det.expired || (det.deadlineIso && det.deadlineIso < now)),
    rawText: det.rawText || "",
    isImageOnly: Boolean(det.isImageOnly),
  };
  return job;
}

/**
 * Refreshes deadlines for saved Saramin JDs & applications (up to 10 items per call).
 */
export async function refreshSavedSaramin() {
  const recIds = [...new Set(
    S.jds.filter(j => j.site === "saramin" && /^\d{5,10}$/.test(String(j.source?.id || "")))
      .map(j => String(j.source.id))
  )].slice(0, 10);
  if (!recIds.length) {
    toast("갱신할 사람인 공고가 없습니다.", "info");
    return 0;
  }
  const { ok, data } = await callSaraminApi({ action: "refresh", recIds });
  if (!ok || data.error || !Array.isArray(data.items)) {
    toast(messages[data.error] || messages.service, "bad");
    return 0;
  }
  const now = todayStr();
  let updated = 0;
  for (const r of data.items) {
    if (!r.ok) continue;
    const key = `saramin:${r.recIdx}`;
    const d = deadlineToISO(r.deadlineIso || r.deadlineText || "", now, now);
    const dl = { text: r.deadlineText || r.deadlineIso || "", iso: d.iso || r.deadlineIso || "", kind: d.kind || (r.deadlineIso ? "date" : ""), asOf: now, uncertain: false };
    for (const j of S.jds) {
      if (j.key === key || j.source?.id === r.recIdx) {
        if (dl.iso || dl.text) { j.deadline = { ...dl }; updated += 1; }
      }
    }
    for (const a of S.applications) {
      if (a.key === key) {
        if (dl.iso || dl.text) a.deadline = { ...dl };
        if (r.expired && a.stage === "관심") a.stage = "마감";
      }
    }
  }
  if (updated) {
    const { saveData } = await import("../store.js");
    saveData();
    rerender();
    toast(`사람인 공고 ${updated}건의 마감일을 갱신했습니다.`, "good");
  } else {
    toast("변경된 마감일이 없습니다.", "info");
  }
  return updated;
}

/**
 * Fetches live Saramin postings for AI evaluation in research/jobs.js.
 */
export async function searchSaraminForResearch({ keyword, location = "", career = "" }, signal) {
  const payload = { action: "search", keyword };
  if (location) payload.location = location;
  if (career) payload.career = career;
  const { ok, data } = await callSaraminApi(payload, signal);
  if (!ok || data.error) throw new Error(data.error || "service");
  return Array.isArray(data.items) ? data.items : [];
}

export function openSaramin() {
  const controller = new AbortController();
  openModal({
    title: "사람인 검색",
    bodyHTML: `<div class="saramin">
      <div class="saramin-content"></div>
      <p role="status" class="hint" aria-live="polite">연결 확인 중…</p>
      <div class="saramin-results" hidden></div>
      <div class="saramin-foot row" hidden style="justify-content:space-between;margin-top:8px">
        <span class="hint" data-attribution></span>
        <button type="button" class="btn btn-sm" data-more hidden>더 보기</button>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn" data-close>닫기</button>
        <button type="button" class="btn btn-primary" data-add hidden disabled>공고 담기</button>
      </div>
    </div>`,
    onClose: () => controller.abort(),
    onMount(root) {
      const box = root.querySelector(".saramin-content");
      const status = root.querySelector('[role="status"]');
      const results = root.querySelector(".saramin-results");
      const foot = root.querySelector(".saramin-foot");
      const attrEl = root.querySelector("[data-attribution]");
      const moreBtn = root.querySelector("[data-more]");
      const add = root.querySelector("[data-add]");
      let jobs = [], keyword = meVal("job") || "", location = "", career = "", sort = "pd", page = 0;
      let busy = false, providers = { openApi: false, playmcp: false }, forcePlaymcp = false;

      function renderControls(connected) {
        const canSearch = (providers.openApi && !forcePlaymcp) || connected;
        const activeProvider = providers.openApi && !forcePlaymcp ? "openapi" : "playmcp";
        box.innerHTML = canSearch ? `
          <form class="saramin-form">
            <input type="search" aria-label="검색어" placeholder="직무, 회사명" maxlength="100" required value="${attr(keyword)}">
            <button class="btn btn-primary">검색</button>
          </form>
          <div class="row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">
            <select aria-label="지역" data-filter="location" style="width:auto;min-width:84px">
              ${LOC_OPTIONS.map(l => `<option value="${attr(l)}"${l === location ? " selected" : ""}>${esc(l || "전국")}</option>`).join("")}
            </select>
            <select aria-label="경력" data-filter="career" style="width:auto;min-width:84px">
              ${[["", "경력 전체"], ["신입", "신입"], ["경력", "경력"], ["경력무관", "경력무관"]].map(([v, t]) =>
                `<option value="${attr(v)}"${v === career ? " selected" : ""}>${esc(t)}</option>`).join("")}
            </select>
            ${when(activeProvider === "openapi", `
              <select aria-label="정렬" data-filter="sort" style="width:auto;min-width:88px">
                ${[["pd", "최신순"], ["da", "마감임박순"], ["rc", "인기순"]].map(([v, t]) =>
                  `<option value="${attr(v)}"${v === sort ? " selected" : ""}>${esc(t)}</option>`).join("")}
              </select>`)}
          </div>
          <div class="saramin-account">
            <span>${activeProvider === "openapi" ? "사람인 공개 검색" : "PlayMCP 연결됨"}</span>
            <span class="row" style="gap:10px">
              ${when(providers.openApi && providers.playmcp, `<button type="button" class="linkish" data-switch-provider>${forcePlaymcp ? "공개 검색으로" : "PlayMCP로 검색"}</button>`)}
              ${when(activeProvider === "playmcp", `<button type="button" class="linkish" data-disconnect>연결 해제</button>`)}
              ${when(activeProvider === "openapi" && !providers.playmcp, `<button type="button" class="linkish" data-show-playmcp>내 PlayMCP 연결</button>`)}
            </span>
          </div>` : `
          <p><a href="https://playmcp.kakao.com/mcp/119" target="_blank" rel="noopener noreferrer">사람인</a>을 추가한 뒤
            <a href="https://playmcp.kakao.com/toolbox" target="_blank" rel="noopener noreferrer">PlayMCP 도구함</a>에서
            <b>OpenClaw와 연결</b>을 누르세요.</p>
          <form class="saramin-form">
            <input type="password" aria-label="일회용 연결 문구" placeholder="연결 문구 붙여넣기" autocomplete="off" required spellcheck="false">
            <button class="btn btn-primary">연결</button>
          </form>
          <p class="hint">한 번 연결하면 최대 30일간 자동 유지됩니다. 연결 없이도 공고 화면에서 사람인 주소를 붙여넣으면 바로 불러올 수 있습니다.</p>
          ${when(providers.openApi, `<button type="button" class="linkish" data-switch-provider>공개 검색으로 돌아가기</button>`)}`;

        const input = box.querySelector("input");
        if (!canSearch && input) {
          input.addEventListener("paste", event => {
            const code = oneTimeCode(event.clipboardData?.getData("text/plain") || "");
            if (!code) return;
            event.preventDefault();
            input.value = code;
          });
        }
        input?.focus();
        box.querySelector("[data-disconnect]")?.addEventListener("click", () => run("disconnect"));
        box.querySelector("[data-show-playmcp]")?.addEventListener("click", () => {
          forcePlaymcp = true;
          renderControls(false);
        });
        box.querySelector("[data-switch-provider]")?.addEventListener("click", () => {
          forcePlaymcp = !forcePlaymcp;
          renderControls(providers.playmcp);
        });
        box.querySelectorAll("[data-filter]").forEach(sel => {
          sel.addEventListener("change", () => {
            if (sel.dataset.filter === "location") location = sel.value;
            else if (sel.dataset.filter === "career") career = sel.value;
            else if (sel.dataset.filter === "sort") sort = sel.value;
          });
        });
        box.querySelector("form").onsubmit = e => {
          e.preventDefault();
          if (busy || !input.value.trim()) return;
          if (canSearch) {
            keyword = input.value.trim();
            page = 0;
            const payload = { keyword };
            if (forcePlaymcp) payload.provider = "playmcp";
            if (location) payload.location = location;
            if (career) payload.career = career;
            if (activeProvider === "openapi" && sort !== "pd") payload.sort = sort;
            run("search", payload);
          } else {
            const code = oneTimeCode(input.value);
            input.value = "";
            if (code) run("connect", { code });
            else status.textContent = messages.code;
          }
        };
      }

      const selected = () => [...results.querySelectorAll("input:checked:not(:disabled)")].map(el => jobs[Number(el.value)]);
      results.onchange = () => {
        const count = selected().length;
        add.disabled = !count;
        add.textContent = count ? count + "건 담기" : "공고 담기";
      };
      add.onclick = () => {
        const count = addPostings(selected());
        closeModal();
        rerender();
        toast(count ? "공고 " + count + "건을 담았습니다." : "이미 담은 공고입니다.", "good");
      };
      moreBtn.onclick = () => {
        if (busy || !keyword) return;
        page += 1;
        const payload = { keyword, page };
        if (forcePlaymcp) payload.provider = "playmcp";
        if (location) payload.location = location;
        if (career) payload.career = career;
        if (providers.openApi && !forcePlaymcp && sort !== "pd") payload.sort = sort;
        run("search", payload, { append: true });
      };

      async function run(action, fields = {}, { append = false } = {}) {
        if (busy) return;
        busy = true;
        status.classList.remove("saramin-error");
        status.textContent = action === "search" ? "검색 중…" : "연결 확인 중…";
        box.querySelectorAll("input, select, button").forEach(el => { el.disabled = true; });
        if (!append) {
          add.hidden = results.hidden = foot.hidden = moreBtn.hidden = true;
          results.replaceChildren();
          jobs = [];
        }
        try {
          const { ok, data } = await callSaraminApi({ action, ...fields }, controller.signal);
          if (!root.isConnected) return;
          if (!ok || data.error) {
            if (data.error === "expired") {
              providers.playmcp = false;
              renderControls(false);
            }
            throw new Error(data.error || "service");
          }
          if (action !== "search") {
            providers = data.providers || { openApi: false, playmcp: Boolean(data.connected) };
            if (action === "connect") {
              providers.playmcp = true;
              forcePlaymcp = !providers.openApi ? false : forcePlaymcp;
            }
            if (action === "disconnect") {
              providers.playmcp = false;
              forcePlaymcp = false;
            }
            renderControls(Boolean(data.connected));
            status.textContent = "";
            return;
          }
          const now = todayStr();
          const rawItems = Array.isArray(data.items) ? data.items : [];
          const incoming = rawItems.map(item => posting(item, now, data.source || "mcp")).filter(Boolean);
          jobs = append ? [...jobs, ...incoming] : incoming;
          status.textContent = jobs.length ? "검색 결과 " + jobs.length + "건" : "검색 결과가 없습니다.";
          if (jobs.length) {
            results.innerHTML = jobs.map(resultRow).join("");
            if (!append) results.scrollTop = 0;
            results.hidden = add.hidden = false;
            const showAttribution = Boolean(data.attribution);
            attrEl.textContent = showAttribution ? `출처: ${data.attribution}` : "";
            moreBtn.hidden = !data.hasMore;
            foot.hidden = !showAttribution && !data.hasMore;
            results.onchange();
          }
        } catch (e) {
          if (controller.signal.aborted) return;
          status.classList.add("saramin-error");
          status.textContent = Object.hasOwn(messages, e.message) ? messages[e.message] : messages.service;
        } finally {
          busy = false;
          box.querySelectorAll("input, select, button").forEach(el => { el.disabled = false; });
          if (root.isConnected && action === "search") box.querySelector("input")?.focus();
        }
      }
      run("status");
    },
  });
}

export { upsertJobPosting };
