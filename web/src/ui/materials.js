import { S, chooseGroup, commit, materials, saveData, todayStr, uid } from "../store.js";
import { groupOptions, jobKey, ownerKey, UNFILED, moveGroup, linkApplication, hasContent, transferOptions } from "../materials.js";
import { attr, esc, openModal, closeModal, when } from "./dom.js";
import { rerender } from "./app.js";
import { go } from "../router.js";
import { uiSet } from "./uistate.js";

function options(items, selected) {
  const names = new Map();
  const pair = item => JSON.stringify([item?.company, item?.title]);
  for (const { item } of items) names.set(pair(item), (names.get(pair(item)) || 0) + 1);
  return items.map(({ id, item }) => {
    const label = item ? [item.company || "회사명 없음", item.title || "직무 미입력"].join(" · ") : "미분류";
    const suffix = item && names.get(pair(item)) > 1
      ? " · " + (item.deadline?.iso || "미정") + " · " + id.slice(-5) : "";
    return `<option value="${attr(id)}" ${id === selected ? "selected" : ""}>${esc(label + suffix)}</option>`;
  }).join("");
}

export function groupSelector() {
  const groups = groupOptions(S);
  const app = S.applications.find(a => ownerKey(S, a) === S.groupId);
  return `<div class="group-select">
    <label for="material-group">지원 자료</label>
    <select id="material-group">${options(groups, S.groupId)}</select>
    ${when(S.groupId === UNFILED && groups.length > 1 && hasContent(materials()),
      '<button class="btn btn-sm" type="button" data-act="move-material">자료 연결</button>')}
    ${when(S.activeJdId && !app, '<button class="btn btn-sm" type="button" data-act="track-job">지원 현황에 추가</button>')}
    <div class="row"><a href="#/cover">자기소개서</a><a href="#/interview">면접</a>
      <a href="#/apply?docs" data-act="show-docs">제출 서류</a></div></div>`;
}

function select(id) {
  if (!chooseGroup(id)) return;
  saveData();
  rerender();
}

export function mountGroupSelector(root) {
  const selector = root.querySelector("#material-group");
  if (selector) selector.onchange = () => select(selector.value);
}

function chooseDestination(app) {
  const groups = groupOptions(S).filter(g => g.id !== UNFILED && (!app || g.id.startsWith("job:")));
  const original = S;
  const attachments = app ? [] : transferOptions(materials(UNFILED));
  openModal({
    title: app ? "공고 연결" : "미분류 자료 연결",
    bodyHTML: `<select aria-label="연결할 대상" id="material-target"><option value="">대상 선택</option>${options(groups)}</select>
      ${when(attachments.length, () => `
        <label class="row transfer-toggle"><input type="checkbox" data-all>전체 선택</label>
        <div class="transfer-list">${attachments.map(({ key, label, text }) => `
          <label><input type="checkbox" data-part value="${attr(key)}">
            <small>${esc(label)}</small><span>${esc(text)}</span></label>`).join("")}</div>`)}
      <div class="modal-actions"><button class="btn" type="button" data-close>취소</button>
        <button class="btn btn-primary" type="button" data-link disabled>연결</button></div>`,
    onMount(root) {
      const select = root.querySelector("select"), button = root.querySelector("[data-link]");
      const all = root.querySelector("[data-all]");
      const parts = [...root.querySelectorAll("[data-part]")];
      const checked = () => new Set(parts.filter(el => el.checked).map(el => el.value));
      root.querySelector('.modal').onchange = e => {
        if (e.target === all) parts.forEach(el => { el.checked = all.checked; });
        const count = checked().size;
        if (all) {
          all.checked = count === parts.length;
          all.indeterminate = count > 0 && count < parts.length;
        }
        button.disabled = !select.value || (!app && !count);
      };
      button.onclick = () => {
        const target = groups.find(g => g.id === select.value);
        const selected = checked();
        closeModal();
        if (original !== S || !target) return;
        commit("자료 연결", () => {
          if (app) linkApplication(S, app, target.item);
          else moveGroup(S, UNFILED, target.id, selected);
          chooseGroup(target.id);
        });
        rerender();
      };
    },
  });
}

export const materialActions = {
  "move-material": () => chooseDestination(),
  "app-link": ({ dataset }) => {
    const app = S.applications.find(a => a.id === dataset.id);
    if (app) chooseDestination(app);
  },
  "app-material": ({ dataset }) => {
    const app = S.applications.find(a => a.id === dataset.id);
    if (app) { select(ownerKey(S, app)); go("cover"); }
  },
  "job-material": ({ dataset }) => { select(jobKey(dataset.id)); go("cover"); },
  "show-docs": () => {
    uiSet("apply.filter", "all");
    if (location.hash === "#/apply?docs") document.querySelector("#submission-docs")?.scrollIntoView();
  },
  "track-job": () => {
    const j = S.jds.find(j => j.id === S.activeJdId);
    if (!j || S.applications.some(a => a.jdId === j.id)) return;
    commit("지원 현황에 추가", () => {
      S.applications.push({ id: uid("ap"), key: j.key, jdId: j.id, site: j.source?.site || "manual",
        company: j.company, title: j.title, url: j.url, deadline: { ...j.deadline },
        stage: "관심", result: "", memo: "", appliedAt: "", createdAt: todayStr(), updatedAt: todayStr() });
    });
    uiSet("apply.filter", "all");
    go("apply");
    rerender();
  },
};
