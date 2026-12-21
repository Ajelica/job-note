import { upgrade, groupFor, selectGroup, syncGroups, ensureGroup, moveGroup, trackMoves, reverseMoves, jobKey, appKey, UNFILED } from "./materials.js";
import { SAMPLE } from "./seed.js";
import { demo, storageChannel, writeBatch } from "./lib/storage.js";
import { validData, object } from "./lib/schema.js";
import { revert } from "./lib/history.js";
import { ME, decodeMe, setMe, meStore, meForBackup } from "./me.js";
export { uid } from "./lib/id.js";

export const DATA_KEY = "jobkit.data.v1";
const UNDO_DEPTH = 6;

/** 오늘 날짜 YYYY-MM-DD (그 지역 시간 기준) */
export function todayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 오늘부터 며칠 뒤인지. 없으면 null */
export function daysUntil(iso, today = todayStr()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return null;
  const a = new Date(`${today}T00:00:00`);
  const b = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(b.getTime())) return null;
  return Math.round((b - a) / 86400000);
}

export const clone = (v) => (typeof structuredClone === "function"
  ? structuredClone(v)
  : JSON.parse(JSON.stringify(v)));

/* ---------- 빈 데이터 ---------- */

export function blankData() {
  return upgrade({
    v: 1,
    settings: {
      siteName: "",
      theme: "auto",
      aiConsent: false,
      sampleLoaded: false,
      publicPreview: false,
      publicMask: false,
    },
    resume: {
      education: [], career: [], certificates: [],
      languages: [], awards: [], activities: [],
    },
    experiences: [],
    jds: [],
    activeJdId: "",
    applications: [],
    cover: [],
    interview: { questions: [], intro: "", reverseQs: [], keywords: [] },
    docs: [],
    works: [],
    notes: "",
  });
}

export function normalizeData(raw, example = false) {
  const next = raw.v === 1 ? upgrade(raw, example) : clone(raw);
  next.settings.publicPreview = false;
  return next;
}


/** 화면들이 직접 읽고 고치는 하나의 상태 객체. */
export let S = blankData();
export const materials = id => groupFor(S, id);
export const chooseGroup = id => selectGroup(S, id);
export function chooseJob(id) {
  if (!S.jds.some(j => j.id === id)) return false;
  ensureGroup(S, jobKey(id));
  return chooseGroup(jobKey(id));
}

const undoRing = [];
const listeners = new Set();

/** 상태가 바뀔 때 다시 그릴 함수를 등록합니다. */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function emit() { listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }

export const dataStore = storageChannel(DATA_KEY, "작업 자료");
export const dataIsDirty = dataStore.isDirty;
export function decodeData(raw) {
  if (!validData(raw)) throw new Error("작업 자료 형식이 맞지 않습니다.");
  const next = normalizeData(raw);
  if (!validData(next)) throw new Error("지원 자료를 변환하지 못했습니다.");
  return next;
}

export function loadData() {
  S = dataStore.read(decodeData, () => demo ? normalizeData(SAMPLE(), true) : blankData());
  resetUndo();
  return S;
}

export function saveData() { dataStore.schedule(saveNow); }
export function saveNow() { return dataStore.save(S); }
export function touch() { saveData(); emit(); }

function remember(label, before, after, meBefore, meAfter, moves) {
  undoRing.push({ id: Symbol(label), label, moves, before, after: clone(after), meBefore, meAfter: meAfter && clone(meAfter) });
  if (undoRing.length > UNDO_DEPTH) undoRing.shift();
}

export function commit(label, fn) {
  const before = clone(S);
  try {
    const moves = [];
    const out = trackMoves(S, moves, () => {
      const result = fn();
      syncGroups(S);
      return result;
    });
    remember(label, before, S, null, null, moves);
    touch();
    return out;
  } catch (e) {
    S = before;
    throw e;
  }
}

export function canUndo() { return undoRing.length > 0; }
export function resetUndo() { undoRing.length = 0; }
export const lastUndoId = () => undoRing.at(-1)?.id;
export function lastUndoLabel() { return undoRing.at(-1)?.label || ""; }

export function undo() {
  const last = undoRing.at(-1);
  if (!last) return null;
  const data = last.before && revert(last.before, reverseMoves(last.after, last.moves), reverseMoves(S, last.moves));
  const me = last.meBefore && revert(last.meBefore, last.meAfter, ME);
  if (!replaceSelected(data, me)) return null;
  undoRing.pop();
  emit();
  return last.label;
}

function replaceSelected(data, me, restoring = false) {
  const entries = [];
  if (data) {
    syncGroups(data);
    if (!validData(data)) return false;
    entries.push([dataStore, data]);
  }
  if (me) entries.push([meStore, me]);
  if (!writeBatch(entries, restoring)) return false;
  if (data) S = data;
  if (me) setMe(me);
  return true;
}

export function makeBackup({ includeMe = true } = {}) {
  return { kind: "jobkit-backup", v: 2, savedAt: new Date().toISOString(),
    data: clone(S), me: includeMe ? meForBackup() : null };
}

export function inspectBackup(parsed, { data = true, me = false } = {}) {
  if (!object(parsed) || parsed.kind !== "jobkit-backup" || ![1,2].includes(parsed.v) || parsed.data?.v !== parsed.v
    || !parsed.data || (!data && !me)) return { ok: false, msg: "지원하지 않는 백업입니다." };
  try {
    return { ok: true, data: data ? decodeData(parsed.data) : null, me: me ? decodeMe(parsed.me) : null };
  } catch (e) { return { ok: false, msg: e.message }; }
}

export function restoreBackup(parsed, scope) {
  const next = inspectBackup(parsed, scope);
  if (!next.ok) return next;
  const before = next.data && !dataStore.blocked() && clone(S);
  const meBefore = next.me && !meStore.blocked() && clone(ME);
  if (!replaceSelected(next.data, next.me, true)) return { ok: false, msg: "복원하지 못했습니다." };
  if (before || meBefore) remember("백업 복원", before, next.data, meBefore, next.me);
  else resetUndo();
  emit();
  return { ok: true, msg: "백업을 복원했습니다." };
}

// 공고 삭제와 예제 정리가 같은 연결 해제 규칙을 사용한다.
export function removePosting(id) {
  const job = S.jds.find(j => j.id === id);
  if (!job) return;
  S.jds = S.jds.filter(j => j.id !== id);
  const linked = S.applications.find(a => a.jdId === id);
  for (const a of S.applications) if (a.jdId === id) a.jdId = "";
  const removed = new Set(job.requirements.map(r => r.id));
  for (const j of S.jds) for (const r of j.requirements) removed.delete(r.id);
  for (const e of S.experiences) e.reqIds = e.reqIds.filter(r => !removed.has(r));
  moveGroup(S, jobKey(id), linked ? appKey(linked.id) : UNFILED);
}
