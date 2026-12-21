import { S, commit, removePosting } from "./store.js";
import { SAMPLE } from "./seed.js";

const labels = { education: "학력", career: "경력", certificates: "자격증", languages: "어학",
  awards: "수상", activities: "활동", experiences: "경험", works: "작업물", jds: "공고",
  applications: "지원 기록", docs: "제출 서류", questions: "면접", cover: "자기소개서" };

// 예제를 열었던 날짜에 따라 마감일과 지원일이 달라진다.
function unchanged(row, seed, key) {
  if (!seed) return false;
  if (key === "jds" || key === "applications") {
    const iso = row.deadline?.iso;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    seed.deadline.iso = iso;
    if (key === "jds") seed.deadline.text = "~ " + iso.replace(/-/g, ".");
    if (seed.appliedAt) {
      const date = new Date(iso + "T00:00:00Z");
      if (!Number.isFinite(date.getTime())) return false;
      date.setUTCDate(date.getUTCDate() - (row.id === "ap3" ? 14 : 15));
      seed.appliedAt = date.toISOString().slice(0, 10);
    }
  }
  return JSON.stringify(row) === JSON.stringify(seed);
}

export function sampleItems() {
  const seeds = [SAMPLE({ legacy: true }), SAMPLE()];
  const items = [];
  const seen = new Set();
  function list(owner, key, examplesList, prefix = "") {
    for (const row of owner[key]) {
      const k = prefix + key + "/" + row.id;
      if (seen.has(k)) continue;
      if (!examplesList.some(examples => unchanged(row, examples.find(r => r.id === row.id), key))) continue;
      seen.add(k);
      const label = [row.company, row.title || row.q || row.school || row.name || row.test, row.role]
        .filter(Boolean).join(" · ");
      items.push({ group: labels[key], label, key: k,
        remove: () => {
          if (key === "jds") removePosting(row.id);
          else owner[key] = owner[key].filter(r => r !== row);
        } });
    }
  }
  for (const k of Object.keys(seeds[0].resume)) list(S.resume, k, seeds.map(s => s.resume[k]));
  for (const k of ["applications", "experiences", "works"]) list(S, k, seeds.map(s => s[k]));
  if (S.notes && seeds.some(s => s.notes && S.notes === s.notes)) {
    items.push({ group: "메모", label: S.notes.slice(0, 40), key: "notes", remove: () => { S.notes = ""; } });
  }
  for (const g of S.groups) {
    if (!S.settings.sampleLoaded) continue;
    const prefix = g.id + "/";
    for (const key of ["cover", "docs"]) list(g, key, seeds.map(s => s[key]), prefix);
    list(g.interview, "questions", seeds.map(s => s.interview.questions), prefix);
    for (const [key, group] of [["intro", "면접 자기소개"], ["reverseQs", "역질문"]]) {
      if (seeds.some(s => JSON.stringify(g.interview[key]) === JSON.stringify(s.interview[key]))) {
        items.push({ group, key: prefix + key, label: String(g.interview[key]).slice(0, 60),
          remove: () => { g.interview[key] = key === "intro" ? "" : []; } });
      }
    }
  }
  list(S, "jds", seeds.map(s => s.jds));
  return items;
}

export function removeSamples(keys) {
  const picked = sampleItems().filter(item => keys.includes(item.key));
  if (!picked.length || picked.length !== keys.length) return false;
  commit("예제 정리", () => {
    for (const item of picked) item.remove();
    S.settings.sampleLoaded = sampleItems().length > 0;
  });
  return true;
}
