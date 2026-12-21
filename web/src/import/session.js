/* ============================================================
   import/session.js — 방금 읽은 문서 (메모리에만)
   ------------------------------------------------------------
   원문은 localStorage 에도, 백업에도 들어가지 않습니다.
   새로고침하면 사라지는 게 정상입니다.
   ============================================================ */

let last = null;   /* { source, candidates, at } */

export function setLastImport(source, candidates) {
  last = { source, candidates, at: Date.now() };
}

export function getLastImport() { return last; }

/** AI 결과로 후보를 바꿔 끼웁니다 (원문은 그대로) */
export function replaceCandidates(candidates) {
  if (last) last.candidates = candidates;
}

export function clearLastImport() { last = null; }
