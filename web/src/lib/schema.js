import { groupOptions, jobKey } from "../materials.js";
import { safeHref } from "../jobs/link.js";
export const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const string = v => typeof v === "string";
const strings = list => Array.isArray(list) && list.every(string);
const fields = (row, names) => names.every(k => string(row[k]));

function validCompanyInfo(info) {
  if (info === undefined) return true;
  return object(info) && string(info.summary) && string(info.asOf)
    && Array.isArray(info.facts)
    && info.facts.every(f => object(f) && fields(f, ["kind", "text"])
      && (f.url === undefined || f.url === "" || Boolean(safeHref(f.url))));
}

function validReadiness(r) {
  if (r === undefined) return true;
  return object(r) && (r.overall === null || Number.isFinite(r.overall))
    && Array.isArray(r.strengths) && r.strengths.every(x => object(x) && fields(x, ["text", "exp"]))
    && Array.isArray(r.gaps) && r.gaps.every(g => object(g) && string(g.text) && strings(g.ais))
    && strings(r.next) && strings(r.ais) && string(r.asOf);
}

function validSource(src) {
  if (src === undefined) return true;
  return object(src)
    && (src.site === undefined || string(src.site))
    && (src.readMethod === undefined || string(src.readMethod));
}

function validFit(fit) {
  if (fit === undefined) return true;
  return object(fit)
    && (fit.score === null || fit.score === undefined || Number.isFinite(fit.score))
    && (fit.reasons === undefined || strings(fit.reasons));
}

export function rows(list, valid) {
  return Array.isArray(list) && list.every(r => object(r) && string(r.id) && r.id && valid(r))
    && new Set(list.map(r => r.id)).size === list.length;
}

export function validMaterials({ cover, interview: iv, docs }) {
  return rows(cover, r => fields(r, ["q","text"]) && Number.isFinite(r.limit))
    && object(iv) && string(iv.intro) && strings(iv.reverseQs)
    && rows(iv.questions, r => fields(r, ["q","answer"]) && strings(r.keys))
    && (iv.keywords === undefined || (Array.isArray(iv.keywords) && iv.keywords.every(r => object(r) && fields(r, ["text","jdId"]))))
    && rows(docs, r => string(r.name) && typeof r.done === "boolean");
}

export function validData(s) {
  const sections = { education: "school", career: "company", certificates: "name", languages: "test", awards: "title", activities: "title" };
  return object(s) && [1, 2].includes(s.v) && object(s.settings) && string(s.settings.siteName)
    && ["auto","light","dark"].includes(s.settings.theme)
    && object(s.resume) && Object.entries(sections).every(([k, required]) =>
      rows(s.resume[k], r => string(r[required]) && Object.values(r).every(string)))
    && rows(s.experiences, r => string(r.title) && strings(r.reqIds))
    && rows(s.works, r => string(r.title)) && string(s.notes) && string(s.activeJdId)
    && rows(s.jds, j => fields(j, ["company","title"]) && object(j.deadline) && string(j.deadline.iso) && object(j.career) && object(j.education)
      && rows(j.requirements, r => string(r.text)) && strings(j.keywords) && strings(j.duties)
      && strings(j.locations) && strings(j.process)
      && validCompanyInfo(j.companyInfo) && validReadiness(j.readiness) && validSource(j.source))
    && rows(s.applications, a => fields(a, ["company","title","stage","jdId"]) && object(a.deadline) && string(a.deadline.iso) && validFit(a.fit))
    && (s.v === 1 ? !("groups" in s) && validMaterials(s) : validGroups(s));
}

function validGroups(s) {
  if ("cover" in s || "docs" in s || "interview" in s) return false;
  if (!rows(s.groups, g => validMaterials(g) && Array.isArray(g.interview.keywords))) return false;
  const ids = new Set(s.groups.map(g => g.id));
  const owners = groupOptions(s);
  return ids.size === owners.length && owners.every(o => ids.has(o.id)) && ids.has(s.groupId)
    && s.activeJdId === (s.jds.find(j => jobKey(j.id) === s.groupId)?.id || "");
}
