export const FLOW = ["관심", "서류", "인적성", "1차 면접", "임원 면접", "결과 대기"];
export const STAGES = [...FLOW, "마감", "종료"];
export const RESULTS = ["", "합격", "불합격", "보류"];
export const activeStage = app => FLOW.indexOf(app.stage) > 0;

// 종료 후에도 지원자가 거친 가장 높은 단계를 기준으로 서류 통과율을 구한다.
export function reachedIdx(a) {
  return Math.max(FLOW.indexOf(a.stage), FLOW.indexOf(a.reached || ""));
}

export function applyStats(apps) {
  const applied = apps.filter((a) => reachedIdx(a) >= 1 || a.stage === "종료");
  const passed = applied.filter((a) => reachedIdx(a) >= 2 || a.result === "합격");
  const offers = apps.filter((a) => a.result === "합격").length;
  return { total: apps.length, applied: applied.length, passed: passed.length, offers,
           rate: applied.length ? Math.round((passed.length / applied.length) * 100) : 0 };
}
