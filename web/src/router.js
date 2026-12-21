// 메뉴를 그릴 때는 화면별 코드와 점검 사례를 불러오지 않는다.
function route(path, label, title = label) {
  return { path, label, title, load: () => import(`./views/${path}.js`) };
}

export const ROUTES = [
  route("home", "홈"),
  route("jd", "공고", "공고 · 직무분석"),
  route("apply", "지원 현황", "지원 현황 · 제출 서류"),
  route("resume", "이력서"),
  route("cover", "자기소개서"),
  route("match", "역량 근거"),
  route("interview", "면접", "면접 준비"),
];

export const EXTRA_ROUTES = [route("portfolio", "포트폴리오"), route("dev", "점검")];

const ALL = [...ROUTES, ...EXTRA_ROUTES];
export const DEFAULT_PATH = "home";

/** 지금 주소의 화면 이름 */
export function currentPath() {
  const raw = String(location.hash || "").replace(/^#\/?/, "").split(/[?#]/)[0].trim();
  return ALL.some((r) => r.path === raw) ? raw : DEFAULT_PATH;
}

export function isKnownHash() {
  const raw = String(location.hash || "").replace(/^#\/?/, "").split(/[?#]/)[0].trim();
  return !raw || ALL.some((r) => r.path === raw);
}

export function currentRoute() {
  const p = currentPath();
  return ALL.find((r) => r.path === p) || ALL[0];
}

export function routeOf(path) {
  return ALL.find((r) => r.path === path) || null;
}

/** 주소를 바꿉니다. 같은 곳이면 아무 일도 하지 않습니다. */
export function go(path) {
  const next = `#/${path}`;
  if (location.hash === next) return;
  location.hash = next;
}

/** 주소가 바뀌면 fn 을 부릅니다. */
export function onRoute(fn) {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
}
