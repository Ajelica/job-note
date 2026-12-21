import { linkApplication, jobKey, ensureGroup } from "../materials.js";
import { S, chooseJob, commit, uid, todayStr } from "../store.js";
import { stripWs } from "../lib/textnorm.js";

export const APP_PROTECTED = Object.freeze(["stage", "memo", "appliedAt", "result", "createdAt"]);
export const APP_REFRESH = Object.freeze(["title", "company", "deadline", "url"]);

const norm = (t) => stripWs(t).toLowerCase().replace(/[.,·()\-]/g, "");

// 경험에서 참조하는 요구역량 번호를 유지한다.
export function mergeRequirements(oldReqs, incoming, linkedIds = new Set()) {
  const olds = (oldReqs || []).map((r) => ({ ...r }));
  const used = new Set();
  const out = [];

  for (const inc of incoming) {
    const n = norm(inc.text);
    let hit = olds.find((o) => !used.has(o.id) && norm(o.text) === n);
    if (!hit) hit = olds.find((o) => !used.has(o.id) && n.length >= 4 && norm(o.text).length >= 4
                                 && (norm(o.text).includes(n) || n.includes(norm(o.text))));
    if (hit) {
      used.add(hit.id);
      out.push({ ...hit, text: inc.text, must: inc.must, retired: false });
    } else {
      out.push({ id: uid("rq"), text: inc.text, must: inc.must, retired: false });
    }
  }

  let retired = 0;
  let removed = 0;
  for (const o of olds) {
    if (used.has(o.id)) continue;
    if (linkedIds.has(o.id)) { out.push({ ...o, retired: true }); retired += 1; }
    else removed += 1;
  }
  return { reqs: out, retired, removed };
}

// 사이트 공고 번호가 같아도 다른 공고에 이미 연결된 지원은 건드리지 않는다.
function findApplication(job, key) {
  const linked = job && S.applications.find(a => a.jdId === job.id);
  if (linked) return linked;
  const app = key && S.applications.find(a => a.key === key && !S.jds.some(j => j.id === a.jdId));
  if (job && app) linkApplication(S, app, job);
  return app;
}

/**
 * @param {object} job validateJobImport 가 만든 공고
 * @param {{toJd?:boolean, toApply?:boolean, toKeywords?:boolean}} opts
 * @returns {{jdId:string, createdJd:boolean, createdApp:boolean, updatedApp:boolean,
 *            retired:number, removed:number, messages:string[]}}
 */
export function upsertJobPosting(job, opts) {
  return commit("공고 담기", () => writePosting(job, opts));
}

export function alreadySaved(key) {
  return S.jds.some(j => j.key === key) ||
    S.applications.some(a => a.key === key && S.jds.some(j => j.id === a.jdId));
}

// 검색 카드에는 본문이 없다. 이미 쓴 공고를 덮어쓰지 않고, 기존 지원에는 공고만 연결한다.
export function addPostings(jobs) {
  const keys = new Set();
  const fresh = jobs.filter(job => {
    if (!job.key || keys.has(job.key) || alreadySaved(job.key)) return false;
    keys.add(job.key);
    return true;
  });
  if (!fresh.length) return 0;
  return commit("사람인 공고 담기", () => {
    const ids = fresh.map(job => writePosting(job, {
      toApply: !S.applications.some(a => a.key === job.key),
    }).jdId);
    chooseJob(ids[0]);
    return ids.length;
  });
}

function writePosting(job, { toJd = true, toApply = true, toKeywords = false } = {}) {
  const res = { jdId: "", createdJd: false, createdApp: false, updatedApp: false, retired: 0, removed: 0, messages: [] };

  const now = todayStr();

  let jd = S.jds.find(j => j.key && j.key === job.key);
  if (toJd) {
    const linked = new Set(S.experiences.flatMap((e) => e.reqIds || []));
    const body = {
      key: job.key, company: job.company, title: job.title, employmentType: job.employmentType,
      career: job.career, education: job.education, locations: job.locations, salaryText: job.salaryText,
      deadline: job.deadline, url: job.url, source: job.source,
      duties: job.duties, preferNote: job.preferNote, keywords: job.keywords, process: job.process,
      notFound: job.notFound || [],
    };
    if (jd) {
      const m = mergeRequirements(jd.requirements, job.requirements, linked);
      /* 비어 온 값으로 기존 값을 지우지 않습니다 (MCP 는 요구역량·업무가 없는 게 보통) */
      for (const [k, v] of Object.entries(body)) {
        const empty = v === "" || (Array.isArray(v) && !v.length) || (v && typeof v === "object" && !Array.isArray(v) && "text" in v && !v.text && !v.iso);
        if (!empty) jd[k] = v;
      }
      if (job.requirements.length) {
        jd.requirements = m.reqs;
        res.retired = m.retired;
        res.removed = m.removed;
      }
    } else {
      const m = mergeRequirements([], job.requirements);
      jd = { id: uid("jd"), ...body, requirements: m.reqs, notes: "" };
      S.jds.push(jd);
      res.createdJd = true;
    }
    res.jdId = jd.id;
    const group = ensureGroup(S, jobKey(jd.id));
    if (res.createdJd || !S.activeJdId) chooseJob(jd.id);

    if (toKeywords) {
      const have = new Set(group.interview.keywords.map((k) => `${k.jdId}|${norm(k.text)}`));
      for (const t of job.keywords) {
        if (!have.has(`${jd.id}|${norm(t)}`)) group.interview.keywords.push({ text: t, jdId: jd.id });
      }
    }
  }

  const app = findApplication(jd, job.key);
  if (toApply) {
    const fresh = { title: job.title, company: job.company, deadline: job.deadline, url: job.url };
    if (app) {
      for (const k of APP_REFRESH) {
        const v = fresh[k];
        const empty = !v || (typeof v === "object" && !v.iso && !v.text);
        if (!empty) app[k] = v;
      }
      app.updatedAt = now;
      res.updatedApp = true;
    } else {
      S.applications.push({
        id: uid("ap"), key: job.key, jdId: jd?.id || "", site: job.site,
        ...fresh,
        stage: job.expired ? "마감" : "관심", result: "", memo: "", appliedAt: "",
        createdAt: now, updatedAt: now,
      });
      res.createdApp = true;
    }
  }

  if (res.createdJd) res.messages.push("공고를 저장했습니다.");
  else if (res.jdId) res.messages.push("공고를 갱신했습니다.");
  if (res.createdApp) res.messages.push("지원 현황에 추가했습니다.");
  else if (res.updatedApp) res.messages.push("지원 현황을 갱신했습니다.");
  if (res.retired) res.messages.push(`삭제된 요건 ${res.retired}개는 경험과 연결돼 있어 보관했습니다.`);
  return res;
}

/** 사람인 검색 목록을 지원 현황 '관심' 으로 (이미 있는 건 마감일만 갱신) */
export function addSearchResults(items) {
  let added = 0;
  let updated = 0;
  commit("사람인 검색 결과 담기", () => {
    const now = todayStr();
    for (const it of items) {
      const jd = S.jds.find(j => j.key && j.key === it.key);
      const app = findApplication(jd, it.key);
      if (app) {
        if (it.deadline && (it.deadline.iso || it.deadline.text)) app.deadline = it.deadline;
        if (!app.url) app.url = it.url;
        if (it.fit) app.fit = it.fit;
        app.updatedAt = now;
        updated += 1;
        continue;
      }
      S.applications.push({
        id: uid("ap"), key: it.key, jdId: jd?.id || "", site: it.site || "saramin", title: it.title, company: it.company,
        url: it.url, deadline: it.deadline, stage: "관심", result: "",
        memo: [it.location, it.career].filter(Boolean).join(" · "), appliedAt: "", createdAt: now, updatedAt: now,
        ...(it.fit ? { fit: it.fit } : {}),
      });
      added += 1;
    }
  });
  return { added, updated };
}
