// 일반 자료, 내 정보, 선택한 공고의 자료를 같은 data-bind 경로로 편집한다.
import { S, materials, chooseJob, saveData } from "../store.js";
import { ME, saveMe, meIsLockedFor } from "../me.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** 경로로 값을 읽습니다. */
export function getPath(path) {
  const parts = String(path).split(".");
  if (parts.some((p) => FORBIDDEN_KEYS.has(p))) return undefined;
  let root = ["docs","cover","interview"].includes(parts[0]) ? materials() : S;
  if (parts[0] === "me") {
    parts.shift();
    if (parts.length === 1) return ME.fields[parts[0]]?.value;
    root = ME;
  }
  let cur = root;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = Array.isArray(cur) ? cur[Number(p)] : cur[p];
  }
  return cur;
}

/**
 * 경로에 값을 씁니다. 중간 경로가 없으면 만들지 않고 그냥 무시합니다
 * (엉뚱한 경로 오타가 데이터를 오염시키지 않게).
 * @returns {{ok:boolean, store:"data"|"me"|null}}
 */
export function setPath(path, value) {
  const parts = String(path).split(".");
  if (parts.some((p) => FORBIDDEN_KEYS.has(p))) return { ok: false, store: null };
  if (path === "activeJdId") return { ok: chooseJob(value), store: "data" };
  let store = "data";
  let root = ["docs","cover","interview"].includes(parts[0]) ? materials() : S;

  if (parts[0] === "me") {
    store = "me";
    parts.shift();
    /* 내 정보의 단일 칸은 { value, public } 구조입니다 */
    if (parts.length === 1) {
      const key = parts[0];
      if (!ME.fields[key]) return { ok: false, store: null };
      if (meIsLockedFor(key)) return { ok: false, store: null };
      ME.fields[key].value = String(value);
      return { ok: true, store: "me" };
    }
    root = ME;
  }

  const last = parts.pop();
  let cur = root;
  for (const p of parts) {
    if (cur === null || cur === undefined) return { ok: false, store: null };
    cur = Array.isArray(cur) ? cur[Number(p)] : cur[p];
  }
  if (cur === null || cur === undefined || typeof cur !== "object") return { ok: false, store: null };

  if (Array.isArray(cur)) cur[Number(last)] = value;
  else cur[last] = value;
  return { ok: true, store };
}

/** 입력 요소에서 값을 꺼냅니다.
 *  data-lines="1" 인 칸은 "한 줄 = 목록 한 칸" 으로 배열을 씁니다 (주요업무·키워드 등). */
function readEl(el) {
  if (el.dataset && el.dataset.lines === "1") {
    return String(el.value || "").split("\n").map((s) => s.trim()).filter(Boolean);
  }
  if (el.type === "checkbox") return el.checked;
  if (el.type === "number") {
    const n = Number(el.value);
    return Number.isFinite(n) ? n : 0;
  }
  return el.value;
}

export function installBindings(onField) {
  const write = (el) => {
    if (!el || !el.dataset || !el.dataset.bind) return null;
    if (el.readOnly || el.disabled || !el.isConnected) return null;
    // 영역을 교체하면서 이전 입력란의 change가 늦게 도착할 수 있다.
    const page = el.closest("[data-bound-group]");
    if (page && page.dataset.boundGroup !== S.groupId) return null;
    const value = readEl(el);
    // input에서 저장한 값이 blur 시점의 change로 다시 들어온다.
    if (getPath(el.dataset.bind) === value) return true;
    const res = setPath(el.dataset.bind, value);
    if (!res.ok) return null;
    if (res.store === "me") saveMe(); else saveData();
    return res;
  };

  for (const event of ["input", "change"]) {
    document.addEventListener(event, ({ target }) => {
      if (event === "input" && (target.tagName === "SELECT" || target.type === "checkbox")) return;
      if (write(target)) onField(target, event === "change");
    });
  }
}
