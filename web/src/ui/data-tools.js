import { S, makeBackup, restoreBackup, dataStore, saveNow, dataIsDirty } from "../store.js";
import { meStore, saveMeNow, meIsDirty } from "../me.js";
import { demo, storageIssues } from "../lib/storage.js";
import { esc, attr, toast, openModal, closeModal, download } from "./dom.js";
import { rerender } from "./app.js";

export function storageNotice() {
  if (demo) return `<div class="note note-amber">예제 · 저장 안 됨
    <a class="linkish" href="./">내 노트로</a></div>`;
  return storageIssues().map(s => `<div role="alert" class="note note-signal">
    <b>${esc(s.label)}</b> · ${esc(s.error)}
    ${s.blocked ? `<button type="button" class="btn btn-sm" data-act="save-original" data-key="${attr(s.key)}">원본 내려받기</button>`
      : '<button type="button" class="btn btn-sm" data-act="retry-save">다시 저장</button>'}
    <button type="button" class="btn btn-sm" data-act="backup">백업</button></div>`).join("");
}

function retry() {
  if (dataIsDirty()) saveNow();
  if (meIsDirty()) saveMeNow();
  if (!storageIssues().length) toast("저장했습니다.", "good");
}

async function examples() {
  const { sampleItems, removeSamples } = await import("../samples.js");
  const items = sampleItems();
  const start = S;
  openModal({
    title: "예제 관리",
    bodyHTML: `<p><a class="btn" href="?example=1#/home" target="_blank" rel="noopener">새 탭에서 예제 열기 ↗</a></p>
      ${items.length ? `<h3>기존 예제 정리</h3>
        <p class="hint">선택한 항목만 삭제합니다.</p>
        <div class="stack-s">${items.map(({ key, group, label }) =>
          `<label class="row"><input type="checkbox" data-example value="${attr(key)}"><b>${group}</b> ${esc(label)}</label>`).join("")}</div>`
        : '<p>정리할 예제가 없습니다.</p>'}
      <div class="modal-actions">
        <button type="button" class="btn" data-close>${items.length ? "취소" : "닫기"}</button>
        ${items.length ? '<button type="button" class="btn btn-danger" data-remove disabled>선택 삭제</button>' : ""}
      </div>`,
    onMount(root) {
      const button = root.querySelector("[data-remove]");
      if (!button) return;
      const keys = () => [...root.querySelectorAll("[data-example]:checked")].map(x => x.value);
      root.addEventListener("change", () => {
        button.disabled = !keys().length;
        button.textContent = keys().length ? keys().length + "개 삭제" : "선택 삭제";
      });
      button.onclick = () => {
        const ok = S === start && removeSamples(keys());
        closeModal();
        if (!ok) toast("목록이 변경됐습니다. 다시 선택해 주세요.", "bad");
        rerender();
      };
    },
  });
}

function chooseRestore(parsed) {
  if (parsed?.kind !== "jobkit-backup" || ![1, 2].includes(parsed.v) || !parsed.data) {
    toast("지원하지 않는 백업입니다.", "bad");
    return;
  }
  openModal({
    title: "백업 복원",
    bodyHTML: `<p>선택한 자료를 백업으로 덮어씁니다.</p>
      <div class="stack-s">
        <label><input type="checkbox" data-data checked> 작업 자료</label>
        ${parsed.me != null ? '<label><input type="checkbox" data-me> 내 정보</label>' : ""}
      </div>
      <div class="modal-actions"><button type="button" class="btn" data-close>취소</button>
        <button type="button" class="btn btn-primary" data-restore>복원</button></div>`,
    onMount(root) {
      const button = root.querySelector("[data-restore]");
      const scope = () => ({ data: root.querySelector("[data-data]").checked,
        me: !!root.querySelector("[data-me]")?.checked });
      root.addEventListener("change", () => { button.disabled = !scope().data && !scope().me; });
      button.onclick = () => {
        const res = restoreBackup(parsed, scope());
        if (res.ok) { closeModal(); rerender(); }
        toast(res.msg, res.ok ? "good" : "bad");
      };
    },
  });
}

function backup() {
  openModal({
    title: "백업 · 복원",
    bodyHTML: `<div class="stack">
      <label><input type="checkbox" data-inc-me checked> 내 정보 포함</label>
      <div class="row">
        <button type="button" class="btn btn-primary" data-dl>백업 저장</button>
        <button type="button" class="btn" data-up>백업 불러오기</button>
        <input type="file" accept="application/json,.json" data-file hidden>
      </div></div>`,
    onMount(root) {
      const file = root.querySelector("[data-file]");
      root.querySelector("[data-dl]").onclick = () => {
        const obj = makeBackup({ includeMe: root.querySelector("[data-inc-me]").checked });
        download("취준노트-" + obj.savedAt.slice(0, 10) + ".json", JSON.stringify(obj, null, 2), "application/json");
      };
      root.querySelector("[data-up]").onclick = () => file.click();
      file.onchange = async () => {
        const f = file.files[0];
        if (!f) return;
        file.value = "";
        if (f.size > 5 * 1024 * 1024) {
          toast("백업 파일이 너무 큽니다 (5MB 이하).", "bad");
          return;
        }
        try {
          const parsed = JSON.parse(await f.text());
          if (file.isConnected) chooseRestore(parsed);
        } catch { toast("백업을 읽을 수 없습니다.", "bad"); }
      };
    },
  });
}

export const dataActions = {
  "reset-sample": examples,
  "backup": backup,
  "retry-save": retry,
  "save-original": ({ dataset }) => {
    const store = dataset.key === dataStore.key ? dataStore : meStore;
    const raw = store.original();
    if (raw !== null) download(store.key + ".json", raw, "application/json");
    else toast("원본을 읽을 수 없습니다.", "bad");
  },
};
