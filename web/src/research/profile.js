/* ============================================================
   research/profile.js — 프롬프트에 넣을 "내 프로필 요약"
   ------------------------------------------------------------
   AI 가 공고·회사·질문을 "나에게 맞는지" 평가하려면 내 이력을 알아야 합니다.
   그래도 이름 · 연락처 · 이메일 · 주소 · 생년월일은 절대 넣지 않습니다.
   (평가에 필요 없고, 여러 AI 에 붙여넣는 글이라서)
   ============================================================ */

import { S } from "../store.js";
import { meVal } from "../me.js";
import { activeJd } from "../progress.js";

/** 프롬프트에서 절대 나오면 안 되는 칸 — #/dev 단정문이 이걸로 확인합니다 */
export const NEVER_IN_PROMPT = ["name", "phone", "email", "address", "birth"];

const firstLine = (s) => String(s || "").split("\n").map((x) => x.trim()).find(Boolean) || "";

/**
 * @param {{withJd?:boolean, maxExp?:number, me?:object|null}} opts
 * @returns {string}
 */
export function profileSummary({ withJd = true, maxExp = 8, me = null } = {}) {
  const val = (k) => (me ? me.fields?.[k]?.value || "" : meVal(k));
  const out = [];
  const edu = [val("school"), val("major"), val("grade"), val("gradAt") ? `${val("gradAt")} 졸업(예정)` : ""]
    .filter(Boolean).join(" · ");
  out.push(`- 희망 직무: ${val("job") || "(미정)"}`);
  if (edu) out.push(`- 학력: ${edu}`);
  if (val("pitch")) out.push(`- 한 줄 소개: ${val("pitch")}`);

  const r = S.resume;
  const certs = (r.certificates || []).map((c) => c.name).filter(Boolean);
  const langs = (r.languages || []).map((l) => [l.test, l.score].filter(Boolean).join(" ")).filter(Boolean);
  const career = (r.career || []).map((c) => [c.company, c.role, c.type, c.period].filter(Boolean).join(" · ")).filter(Boolean);
  if (career.length) out.push(`- 경력: ${career.join(" / ")}`);
  if (certs.length) out.push(`- 자격증: ${certs.join(", ")}`);
  if (langs.length) out.push(`- 어학: ${langs.join(", ")}`);

  const exps = S.experiences.filter((e) => e.title).slice(0, maxExp);
  if (exps.length) {
    out.push("- 경험:");
    for (const e of exps) {
      const res = firstLine(e.result);
      out.push(`  · [${e.kind || "기타"}] ${e.title}${res ? ` — ${res}` : ""}`);
    }
  }

  if (withJd) {
    const jd = activeJd();
    if (jd && (jd.company || jd.title)) {
      const reqs = (jd.requirements || []).filter((q) => !q.retired).map((q) => `${q.text}${q.must ? "(필수)" : ""}`);
      out.push(`- 지금 목표 공고: ${[jd.company, jd.title].filter(Boolean).join(" · ")}`);
      if (reqs.length) out.push(`  요구역량: ${reqs.join(" / ")}`);
    }
  }
  return out.join("\n");
}

/** 프롬프트 맨 앞에 붙이는 공통 안내 — 어느 AI 에 붙여도 되게 */
export function aiPreamble({ web = true, saramin = false } = {}) {
  const lines = [];
  if (web) lines.push("이 작업은 **웹 검색**이 필요합니다. 웹 검색(검색·브라우징) 기능을 켜고 실행하세요.");
  if (saramin) lines.push("사람인 MCP 도구(search_saramin_jobs · search_location_codes)가 연결돼 있으면 그걸 먼저 쓰세요.");
  if (web) lines.push('검색을 할 수 없다면 추측하지 말고 items 를 빈 목록 [] 으로, "error" 에 이유를 적으세요.');
  lines.push('응답 JSON 의 "ai" 칸에 당신이 누구인지 적으세요 (claude · chatgpt · gemini · 기타 중 하나).');
  lines.push("JSON 하나만 출력하세요. 설명·인사말·코드펜스(```) 없이.");
  return lines.join("\n");
}
