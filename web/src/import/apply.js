/* ============================================================
   import/apply.js — "조용히 덮어쓰지 않는다" 계약
   ------------------------------------------------------------
   planApply  : 순수 함수. 저장소도 화면도 건드리지 않습니다.
                체크박스를 누를 때마다 다시 불러 그리므로
                "미리보기 = 실제로 쓰일 내용" 이 됩니다.
   commitApply: planApply 가 만든 계획 중 willApply 인 줄만 씁니다.

   행 상태
     new      — 빈 칸 / 새 줄. 신뢰도 0.5 이상이면 체크된 채로
     same     — 이미 같은 값. 접어서 개수만
     conflict — 이미 다른 값이 있음. 체크 꺼진 채로.
                [빈 칸만 채우기] 모드에선 바꾸지 않습니다
     locked   — 🔒 내 정보가 잠겨 있고 이미 값이 있는 신분 정보. 어떤 모드로도 못 바꿉니다

   🔒 판정은 me.js 의 meIsLockedFor 를 "가장 먼저" 봅니다.
   비어 있으면 잠겨 있어도 채울 수 있습니다 → "한 번 채우고, 다시는 안 덮임".
   ============================================================ */

import { S, commit, uid, undo, lastUndoId } from "../store.js";
import { ME, IDENTITY_KEYS, meIsLockedFor, saveMeNow, pushMeHistory, undoMe } from "../me.js";
import { sectionOf, blankRow } from "../resume-schema.js";
import { rowKey, rowDisplay, normalizeMobile } from "./extract.js";
import { stripWs } from "../lib/textnorm.js";

export const MODES = { FILL: "fill", OVERWRITE: "overwrite" };

/** 비교용 — 공백·대소문자·전화번호 구분자 차이는 같은 값으로 봅니다 */
function same(a, b, key = "") {
  if (key === "phone") {
    const x = normalizeMobile(a); const y = normalizeMobile(b);
    if (x && y) return x === y;
  }
  return stripWs(a).toLowerCase().replace(/[.\-/~]/g, "") === stripWs(b).toLowerCase().replace(/[.\-/~]/g, "");
}

/**
 * @param {{data:object, me:object, isLockedFor:(k:string)=>boolean}} state
 * @param {Array} candidates
 * @param {{mode?:"fill"|"overwrite", checks?:Object<string,boolean>, picks?:Object<string,string>}} opts
 *        checks — 사용자가 직접 누른 체크 (없으면 기본값)
 *        picks  — 사용자가 고른 다른 후보 값
 */
export function planApply(state, candidates, { mode = MODES.FILL, checks = {}, picks = {} } = {}) {
  const rows = [];

  for (const c of candidates) {
    const value = Object.prototype.hasOwnProperty.call(picks, c.id) ? picks[c.id] : c.value;
    const row = {
      id: c.id, candidate: c, path: c.path, group: c.group, label: c.label,
      currentValue: null, currentDisplay: "", nextValue: value,
      nextDisplay: typeof value === "string" ? value : rowDisplay(c.path, value),
      /* 문서가 제안하는 값 그대로 — 충돌 줄에서 "기존 → 새 값" 을 보여 줄 때 씁니다 */
      proposedDisplay: typeof value === "string" ? value : rowDisplay(c.path, value),
      state: "new", checked: false, disabled: false, willApply: false, reason: "",
      matchIndex: -1, fills: [], changes: [],
    };

    if (c.path.startsWith("me.")) {
      const key = c.path.slice(3);
      const cell = state.me.fields[key];
      const cur = cell ? String(cell.value || "") : "";
      row.currentValue = cur;
      row.currentDisplay = cur;

      /* 1) 잠금 — 가장 먼저 */
      if (state.isLockedFor(key) && !same(cur, value, key)) {
        row.state = "locked";
        row.disabled = true;
        row.reason = "'내 정보'에서 잠금을 해제한 뒤 변경할 수 있습니다";
      } else if (cur.trim() && same(cur, value, key)) {
        row.state = "same";
        row.disabled = true;
      } else if (!cur.trim()) {
        row.state = "new";
      } else {
        row.state = "conflict";
        if (mode === MODES.FILL) {
          row.disabled = true;
          row.reason = "[빈 칸만 채우기] 에서는 이미 적힌 값을 바꾸지 않습니다";
        }
      }
    } else {
      const secKey = c.path.split(".")[1];
      const list = (state.data.resume && state.data.resume[secKey]) || [];
      const key = rowKey(c.path, value);
      const idx = key ? list.findIndex((r) => rowKey(c.path, r) === key) : -1;
      row.matchIndex = idx;

      if (idx < 0) {
        row.state = "new";
        row.reason = "새 줄로 추가합니다";
      } else {
        const cur = list[idx];
        row.currentValue = cur;
        row.currentDisplay = rowDisplay(c.path, cur);
        for (const f of Object.keys(value)) {
          const nv = String(value[f] || "").trim();
          const ov = String(cur[f] || "").trim();
          if (!nv) continue;
          if (!ov) row.fills.push(f);
          else if (!same(ov, nv)) row.changes.push(f);
        }
        if (!row.fills.length && !row.changes.length) {
          row.state = "same";
          row.disabled = true;
        } else if (!row.changes.length) {
          row.state = "new";
          row.reason = `기존 줄의 빈 칸 ${row.fills.length}개를 채웁니다 (중복으로 추가하지 않습니다)`;
        } else {
          row.state = "conflict";
          row.reason = mode === MODES.FILL
            ? (row.fills.length
              ? `다른 값 ${row.changes.length}개는 그대로 두고 빈 칸 ${row.fills.length}개만 채웁니다`
              : "[빈 칸만 채우기] 에서는 이미 적힌 값을 바꾸지 않습니다")
            : `기존 줄의 ${row.changes.length}개 값을 바꿉니다`;
          if (mode === MODES.FILL && !row.fills.length) row.disabled = true;
        }
        /* 실제로 쓰일 값: 모드에 따라 */
        const merged = { ...cur };
        for (const f of row.fills) merged[f] = value[f];
        if (mode === MODES.OVERWRITE) for (const f of row.changes) merged[f] = value[f];
        row.nextValue = merged;
        row.nextDisplay = rowDisplay(c.path, merged);
      }
    }

    /* 기본 체크 */
    const defaultChecked = row.state === "new" && c.confidence >= 0.5 && !c.noAuto;
    row.checked = row.disabled ? false
      : (Object.prototype.hasOwnProperty.call(checks, c.id) ? checks[c.id] === true : defaultChecked);
    row.willApply = row.checked && !row.disabled && row.state !== "locked" && row.state !== "same";
    rows.push(row);
  }

  const count = (s) => rows.filter((r) => r.state === s).length;
  return {
    mode, rows,
    counts: { new: count("new"), same: count("same"), conflict: count("conflict"), locked: count("locked"),
              willApply: rows.filter((r) => r.willApply).length },
  };
}

/** 지금 저장소 상태로 계획을 세웁니다 (화면용 편의 함수) */
export function planNow(candidates, opts) {
  return planApply({ data: S, me: ME, isLockedFor: meIsLockedFor }, candidates, opts);
}

export function commitApply(plan) {
  const todo = plan.rows.filter((r) => r.willApply);
  const meRows = todo.filter((r) => r.path.startsWith("me."));
  const dataRows = todo.filter((r) => !r.path.startsWith("me."));

  let meCount = 0;
  let autoLocked = false;
  if (meRows.length) {
    pushMeHistory("문서에서 가져오기 전");
    let wroteIdentity = false;
    for (const r of meRows) {
      const key = r.path.slice(3);
      if (!ME.fields[key]) continue;
      if (meIsLockedFor(key)) continue;                         /* 마지막 방어선 — 계획이 틀려도 잠긴 칸은 안 씁니다 */
      if (plan.mode === MODES.FILL && String(ME.fields[key].value || "").trim()) continue;
      ME.fields[key].value = String(r.nextValue);
      meCount += 1;
      if (IDENTITY_KEYS.includes(key)) wroteIdentity = true;
    }
    /* 처음 채운 신분 정보는 바로 잠급니다 — 다음 가져오기가 조용히 바꾸지 못하게 */
    if (wroteIdentity && !ME.locked) { ME.locked = true; autoLocked = true; }
    ME.history.at(-1).after = JSON.stringify({ fields: ME.fields, links: ME.links });
    saveMeNow();
  }

  let dataCount = 0;
  if (dataRows.length) {
    commit("문서에서 가져오기", () => {
      for (const r of dataRows) {
        const sec = sectionOf(r.path.split(".")[1]);
        if (!sec) continue;
        const list = S.resume[sec.key];
        if (r.matchIndex >= 0 && list[r.matchIndex]) {
          const { id, ...rest } = r.nextValue;
          Object.assign(list[r.matchIndex], rest);
        } else {
          list.push({ id: uid("r"), ...blankRow(sec), ...r.nextValue });
        }
        dataCount += 1;
      }
    });
  }

  return { applied: meCount + dataCount, meCount, dataCount, autoLocked,
           undoToken: { data: dataCount ? lastUndoId() : null, me: meCount ? ME.history.at(-1).id : null, autoLocked } };
}

// 같은 이름의 가져오기를 여러 번 해도 이번 문서에서 바꾼 항목만 되돌린다.
export function canUndoApply(token) {
  return Boolean(token?.data || token?.me)
    && (!token.data || token.data === lastUndoId())
    && (!token.me || token.me === ME.history.at(-1)?.id);
}

export function undoApply(token) {
  if (!canUndoApply(token)) return false;
  if (token.data && !undo()) return false;
  if (token.me && !undoMe()) return false;
  if (token.autoLocked) { ME.locked = false; saveMeNow(); }
  return true;
}
