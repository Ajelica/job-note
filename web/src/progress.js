import { activeStage } from "./lib/applications.js";
import { S, materials } from "./store.js";
import { SECTIONS, hasRowContent } from "./resume-schema.js";

/** 지금 보고 있는 타겟 공고 */
export function activeJd() {
  if (!S.jds.length) return null;
  return S.jds.find((j) => j.id === S.activeJdId) || null;
}

/** 요구역량별 근거 개수 */
export function evidenceMap(jd = activeJd()) {
  const map = new Map();
  if (!jd) return map;
  for (const r of jd.requirements || []) {
    if (r.retired) continue;
    map.set(r.id, []);
  }
  for (const ex of S.experiences) {
    for (const rid of ex.reqIds || []) {
      if (map.has(rid)) map.get(rid).push(ex);
    }
  }
  return map;
}

/** 근거 확보율 — 필수 역량을 따로 셉니다 */
export function evidenceRate(jd = activeJd()) {
  const map = evidenceMap(jd);
  const reqs = (jd && jd.requirements || []).filter((r) => !r.retired);
  const covered = reqs.filter((r) => (map.get(r.id) || []).length > 0);
  const musts = reqs.filter((r) => r.must);
  const mustCovered = musts.filter((r) => (map.get(r.id) || []).length > 0);
  return {
    total: reqs.length,
    done: covered.length,
    mustTotal: musts.length,
    mustDone: mustCovered.length,
    pct: reqs.length ? Math.round((covered.length / reqs.length) * 100) : 0,
    empties: reqs.filter((r) => (map.get(r.id) || []).length === 0),
  };
}

export const liveApplications = () => S.applications.filter(activeStage);
export const coverWritten = (rows = materials().cover) => rows.filter(c => c.text.trim()).length;
export function resumeCount() {
  return SECTIONS.reduce((n, section) => n + S.resume[section.key].filter(row => hasRowContent(section, row)).length, 0);
}

export function overview() {
  let written = 0, total = 0;
  for (const group of S.groups) {
    written += coverWritten(group.cover);
    total += group.cover.length;
  }
  return { jd: S.jds.length, apply: liveApplications().length, resume: resumeCount(), written, total };
}
