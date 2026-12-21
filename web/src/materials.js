import { uid } from "./lib/id.js";

export const UNFILED = "unfiled";
export const jobKey = id => "job:" + id;
export const appKey = id => "app:" + id;
export const emptyGroup = id => ({
  id, cover: [], docs: [], interview: { questions: [], keywords: [], intro: "", reverseQs: [] },
});

export function ownerKey(data, app) {
  return data.jds.some(j => j.id === app.jdId) ? jobKey(app.jdId) : appKey(app.id);
}

export function groupFor(data, id = data.groupId) {
  return data.groups.find(group => group.id === id);
}

export function ensureGroup(data, id) {
  let group = groupFor(data, id);
  if (!group) { group = emptyGroup(id); data.groups.push(group); }
  return group;
}

export function selectGroup(data, id) {
  if (!groupFor(data, id)) return false;
  data.groupId = id;
  data.activeJdId = data.jds.find(j => jobKey(j.id) === id)?.id || "";
  return true;
}

export function groupOptions(data) {
  const linked = new Set(data.jds.map(job => job.id));
  return [
    ...data.jds.map(job => ({ id: jobKey(job.id), item: job })),
    ...data.applications.filter(app => !linked.has(app.jdId)).map(app => ({ id: appKey(app.id), item: app })),
    { id: UNFILED, item: null },
  ];
}

export const hasContent = ({cover, docs, interview: iv}) =>
  Boolean(cover.length || docs.length || iv.questions.length || iv.intro || iv.reverseQs.length || iv.keywords.length);

// 문항 번호는 공고 안에서만 유일하다. 다른 공고의 기본 문항과 번호가 같아도 본문을 합치지 않는다.
function appendRows(rows, additions) {
  const ids = new Set(rows.map(r => r.id));
  for (const row of additions) {
    const next = ids.has(row.id) ? { ...row, id: uid("row") } : row;
    rows.push(next);
    ids.add(next.id);
  }
}

const fields = [
  ["cover", "자기소개서", row => row.q],
  ["docs", "제출 서류", row => row.name],
  ["questions", "면접", row => row.q],
  ["keywords", "키워드", row => row.text],
  ["reverseQs", "역질문", value => value],
];

function container(group, key) {
  return key === "cover" || key === "docs" ? group : group.interview;
}

export function transferOptions(source) {
  const options = [];
  for (const [key, label, title] of fields) {
    container(source, key)[key].forEach((row, i) =>
      options.push({ key: key + "/" + i, label, text: title(row) || "(제목 없음)" }));
  }
  if (source.interview.intro) {
    options.push({ key: "intro", label: "자기소개", text: source.interview.intro.slice(0, 60) });
  }
  return options;
}

const journals = new WeakMap();

export function trackMoves(data, moves, fn) {
  journals.set(data, moves);
  try { return fn(); }
  finally { journals.delete(data); }
}

// 이동 뒤 고친 글은 원래 위치로 돌려놓고 나머지 변경을 되돌린다.
// 두 공고의 기본 문항 번호가 같은 경우까지 구분하려면 이동 전후 번호가 모두 필요하다.
export function reverseMoves(snapshot, moves) {
  if (!moves?.length) return snapshot;
  const data = structuredClone(snapshot);
  for (const move of moves.slice().reverse()) {
    const target = groupFor(data, move.to);
    if (!target) continue;
    const source = ensureGroup(data, move.from);
    for (const { key, items, start } of move.lists) {
      const dest = container(target, key)[key];
      const src = container(source, key)[key];
      for (const { index, id, nextId, jdId } of items) {
        const pos = nextId ? dest.findIndex(row => row.id === nextId) : start;
        if (pos < 0 || pos >= dest.length) continue;
        const [row] = dest.splice(pos, 1);
        if (id) row.id = id;
        if (key === "keywords") row.jdId = jdId;
        src.splice(index, 0, row);
      }
    }
    if (move.intro !== undefined) {
      const prefix = move.intro ? move.intro + "\n\n" : "";
      const text = target.interview.intro;
      if (text.startsWith(prefix)) {
        source.interview.intro = text.slice(prefix.length);
        target.interview.intro = move.intro;
      } else if (text.endsWith("\n\n" + move.appended)) {
        target.interview.intro = text.slice(0, -move.appended.length - 2);
        source.interview.intro = move.appended;
      } else {
        // 합친 본문의 경계까지 바뀐 경우 사용자가 쓴 글을 통째로 보존한다.
        source.interview.intro = text;
        target.interview.intro = move.intro;
      }
    }
  }
  return data;
}

export function moveGroup(data, from, to, selected = null) {
  const source = groupFor(data, from);
  if (!source || from === to) return;
  const target = ensureGroup(data, to);
  const move = { from, to, lists: [] };
  journals.get(data)?.push(move);
  const jdId = data.jds.find(j => jobKey(j.id) === to)?.id || "";
  for (const [key] of fields) {
    const src = container(source, key);
    const dest = container(target, key)[key];
    const additions = [], items = [], start = dest.length;
    src[key] = src[key].filter((row, index) => {
      if (selected && !selected.has(key + "/" + index)) return true;
      additions.push(row);
      items.push({ index, id: row.id, jdId: row.jdId });
      return false;
    });
    if (key === "keywords") dest.push(...additions.map(k => ({ ...k, jdId })));
    else if (key === "reverseQs") dest.push(...additions);
    else appendRows(dest, additions);
    if (items.length) {
      items.forEach((item, i) => { item.nextId = dest[start + i].id; });
      move.lists.push({ key, items, start });
    }
  }
  if (!selected || selected.has("intro")) {
    const a = target.interview, b = source.interview;
    if (b.intro) { move.intro = a.intro; move.appended = b.intro; }
    a.intro = [a.intro, b.intro].filter(Boolean).join("\n\n");
    b.intro = "";
  }
  if (from !== UNFILED && !hasContent(source)) data.groups = data.groups.filter(g => g !== source);
  if (data.groupId === from) selectGroup(data, to);
}

// 공고 번호만으로 귀속을 확인한다. 제목, 회사명, 마지막으로 본 공고는 근거로 쓰지 않는다.
export function upgrade(old, example = false) {
  const { cover, docs, interview, ...data } = structuredClone(old);
  Object.assign(data, { v: 2, groups: [], groupId: UNFILED });
  for (const { id } of groupOptions(data)) ensureGroup(data, id);
  const fallback = example && data.activeJdId ? jobKey(data.activeJdId) : UNFILED;
  const target = row => {
    const id = row.jdId || row.source?.jdId;
    return (id && groupFor(data, jobKey(id))) || groupFor(data, fallback);
  };
  for (const c of cover) target(c).cover.push(c);
  for (const d of docs) target(d).docs.push(d);
  for (const q of interview.questions) target(q).interview.questions.push(q);
  for (const k of interview.keywords || []) target(k).interview.keywords.push(k);
  const iv = target(interview).interview;
  iv.intro = interview.intro;
  iv.reverseQs = interview.reverseQs;
  const preferred = groupFor(data, jobKey(data.activeJdId));
  selectGroup(data, hasContent(groupFor(data, UNFILED)) ? UNFILED : preferred?.id || UNFILED);
  return data;
}

export function syncGroups(data) {
  const owners = new Set(groupOptions(data).map(o => o.id));
  for (const id of owners) ensureGroup(data, id);
  for (const g of data.groups.slice()) {
    if (!owners.has(g.id)) moveGroup(data, g.id, UNFILED);
  }
  if (!selectGroup(data, data.groupId)) selectGroup(data, UNFILED);
}

export function linkApplication(data, app, job) {
  if (!app || !job || app.jdId && data.jds.some(j => j.id === app.jdId)) return false;
  const from = appKey(app.id);
  app.jdId = job.id;
  if (job.key) app.key = job.key;
  moveGroup(data, from, jobKey(job.id));
  return true;
}
