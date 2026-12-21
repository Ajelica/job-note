import { uid } from "./lib/id.js";
import { object, rows } from "./lib/schema.js";
import { storageChannel } from "./lib/storage.js";
import { revert } from "./lib/history.js";

export const ME_KEY = "jobkit.me.v1";
const HISTORY_DEPTH = 3;

/** 칸 정의 — 화면·공개 여부·가져오기가 모두 이 목록을 기준으로 움직입니다. */
export const ME_FIELDS = [
  { k: "name",    label: "이름",        ph: "홍길동",                 group: "신분", required: true,  pubDefault: true,  masked: "initial" },
  { k: "birth",   label: "생년월일",     ph: "2001-03-14",            group: "신분", type: "date",    pubDefault: false },
  { k: "phone",   label: "연락처",       ph: "010-1234-5678",         group: "신분", required: true,  pubDefault: false },
  { k: "email",   label: "이메일",       ph: "hong@example.com",      group: "신분", required: true,  pubDefault: true },
  { k: "address", label: "사는 곳",      ph: "서울특별시 강남구",        group: "신분", pubDefault: false,
    hint: "이력서에는 시·구까지만 적어도 됩니다" },

  { k: "school",  label: "학교",         ph: "한국대학교",             group: "학교", required: true, pubDefault: true },
  { k: "major",   label: "학과·전공",    ph: "컴퓨터공학과",            group: "학교", required: true, pubDefault: true },
  { k: "grade",   label: "학년·학적",    ph: "4학년 재학",             group: "학교", pubDefault: true },
  { k: "gradAt",  label: "졸업(예정)",   ph: "2026.02",               group: "학교", pubDefault: true },

  { k: "job",     label: "희망 직무",    ph: "서비스기획",             group: "목표", required: true, pubDefault: true },
  { k: "pitch",   label: "한 줄 소개",   ph: "데이터로 문제를 찾아 화면으로 옮기는 기획자를 지향합니다",
    group: "목표", long: true, pubDefault: true },
  { k: "photo",   label: "증명사진 파일", ph: "assets/photo.jpg",      group: "목표", pubDefault: true,
    hint: "assets 폴더에 넣은 사진 경로" },
];

/** 신분 정보 — 잠겨 있으면 가져오기가 절대 못 건드리는 칸들 */
export const IDENTITY_KEYS = ["name", "birth", "phone", "email", "address"];

export const ME_GROUPS = [
  { key: "신분", title: "인적 사항", hint: "" },
  { key: "학교", title: "학교", hint: "" },
  { key: "목표", title: "목표", hint: "" },
];

export function blankMe() {
  const fields = {};
  for (const f of ME_FIELDS) fields[f.k] = { value: "", public: f.pubDefault === true };
  return { v: 1, locked: false, fields, links: [], history: [], updatedAt: "" };
}

export function normalizeMe(raw) {
  const b = blankMe();
  const s = raw && typeof raw === "object" ? raw : {};
  const src = s.fields && typeof s.fields === "object" ? s.fields : {};

  for (const f of ME_FIELDS) {
    const cell = src[f.k] && typeof src[f.k] === "object" ? src[f.k] : {};
    b.fields[f.k] = {
      value: String(cell.value ?? ""),
      public: cell.public === undefined ? f.pubDefault === true : cell.public === true,
    };
  }

  b.locked = s.locked === true;
  b.links = (Array.isArray(s.links) ? s.links : [])
    .filter((l) => l && typeof l === "object")
    .map((l) => ({
      id: String(l.id || uid("lk")),
      label: String(l.label ?? "").trim(),
      url: String(l.url ?? ""),
      public: l.public !== false,
    }));
  b.history = (Array.isArray(s.history) ? s.history : []).slice(-HISTORY_DEPTH);
  b.updatedAt = String(s.updatedAt ?? "");
  return b;
}

export let ME = blankMe();

export const meStore = storageChannel(ME_KEY, "내 정보");
export function decodeMe(raw) {
  if (!object(raw) || raw.v !== 1 || typeof raw.locked !== "boolean" || !object(raw.fields)
    || !ME_FIELDS.every(({ k }) => {
      const cell = raw.fields[k];
      return object(cell) && typeof cell.value === "string" && typeof cell.public === "boolean";
    }) || !rows(raw.links, l => typeof l.label === "string" && typeof l.url === "string")
    || (raw.history !== undefined && (!Array.isArray(raw.history)
      || !raw.history.every(h => object(h) && typeof h.id === "string" && h.id
        && typeof h.snap === "string" && (h.after === undefined || typeof h.after === "string"))))) {
    throw new Error("내 정보 형식이 맞지 않습니다.");
  }
  return normalizeMe(raw);
}

export function setMe(next) { ME = next; wipeSnap = ""; }

export function loadMe() {
  setMe(meStore.read(decodeMe, blankMe));
  return ME;
}

export const meIsDirty = meStore.isDirty;
export function saveMe() { meStore.schedule(saveMeNow); }

export function saveMeNow() {
  ME.updatedAt = new Date().toISOString();
  return meStore.save(ME);
}

/** 지금 값을 되돌리기용으로 한 장 남깁니다 (직전 3개까지). */
export function pushMeHistory(label = "") {
  ME.history.push({ id: uid("snap"), label, at: Date.now(), snap: JSON.stringify({ fields: ME.fields, links: ME.links }) });
  while (ME.history.length > HISTORY_DEPTH) ME.history.shift();
}

/* [내 정보 지우기] 직전 값 — 저장소에도 백업에도 남기지 않고 메모리에만 둡니다.
   지운 뒤 새로고침하기 전까지만 되돌릴 수 있습니다 ("지웠다" 가 진짜 지운 게 되도록). */
let wipeSnap = "";

/** 되돌릴 게 있는지 (저장된 기록 또는 방금 지운 값) */
export const canUndoMe = () => ME.history.length > 0 || Boolean(wipeSnap);

export function undoMe() {
  const last = ME.history.pop();
  const raw = last ? last.snap : wipeSnap;
  if (!raw) return false;
  if (!last) wipeSnap = "";
  try {
    const snap = JSON.parse(raw);
    const fixed = normalizeMe({ fields: snap?.fields, links: snap?.links, locked: ME.locked });
    const afterParsed = last?.after ? JSON.parse(last.after) : null;
    const afterFixed = afterParsed ? normalizeMe({ fields: afterParsed?.fields, links: afterParsed?.links, locked: ME.locked }) : null;
    const restored = afterFixed
      ? normalizeMe({ ...revert({ fields: fixed.fields, links: fixed.links }, { fields: afterFixed.fields, links: afterFixed.links }, { fields: ME.fields, links: ME.links }), locked: ME.locked })
      : fixed;
    ME.fields = restored.fields;
    ME.links = restored.links;
    saveMeNow();
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

export const meVal = (k) => (ME.fields[k] ? ME.fields[k].value : "");
export const meIsPublic = (k) => Boolean(ME.fields[k] && ME.fields[k].public);

/** 채워야 하는데 아직 빈 칸들 */
export function meMissing() {
  return ME_FIELDS.filter((f) => f.required && !meVal(f.k).trim()).map((f) => f.label);
}

export function meFilledCount() {
  const total = ME_FIELDS.length;
  const done = ME_FIELDS.filter((f) => meVal(f.k).trim()).length;
  return { done, total };
}

/**
 * 가져오기가 이 칸을 건드릴 수 있는지.
 * 잠겨 있고 + 신분 정보이고 + 이미 값이 있으면 → 못 건드립니다.
 * 비어 있으면 잠겨 있어도 채울 수 있습니다 ("한 번 채우고, 다시는 안 덮임").
 */
export function meIsLockedFor(key) {
  if (!ME.locked) return false;
  if (!IDENTITY_KEYS.includes(key)) return false;
  return meVal(key).trim() !== "";
}

/** 상단 칩에 쓰는 한 줄 */
export function meSummary() {
  const name = meVal("name").trim();
  const school = meVal("school").trim();
  const major = meVal("major").trim();
  const job = meVal("job").trim();
  if (!name && !school && !job) return "";
  const bits = [];
  if (name) bits.push(name);
  const edu = [school, major].filter(Boolean).join(" ");
  if (edu) bits.push(edu);
  if (job) bits.push(`${job} 지망`);
  return bits.join(" · ");
}

/** 이름을 가린 형태 — 공개용에서 씁니다 (홍길동 → 홍○○) */
export function maskName(name) {
  const n = String(name || "").trim();
  if (n.length < 2) return n;
  return n[0] + "○".repeat(n.length - 1);
}

/**
 * 내 정보 전체 비우기 — 화면에서 두 단계 확인을 받은 뒤에만 부릅니다.
 * 저장된 되돌리기 기록(history)도 비웁니다. 직전 값은 메모리에만 남깁니다.
 */
export function wipeMe() {
  wipeSnap = JSON.stringify({ fields: ME.fields, links: ME.links });
  const keepLocked = ME.locked;
  const fresh = blankMe();
  ME.fields = fresh.fields;
  ME.links = [];
  ME.history = [];
  ME.locked = keepLocked;
  saveMeNow();
}

/** 백업 파일에 넣을 내 정보 — 되돌리기 기록(history)은 뺍니다 */
export function meForBackup() {
  return JSON.parse(JSON.stringify({
    v: 1, locked: ME.locked, fields: ME.fields, links: ME.links, updatedAt: ME.updatedAt,
  }));
}
