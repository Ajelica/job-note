/** 상대 경로 이미지만 (assets/photo.jpg). 다른 사이트 주소·javascript: 는 받지 않습니다 */
export function safeAssetPath(p) {
  const s = String(p || "").trim();
  if (!s || s.includes("..") || s.includes(":") || s.startsWith("/") || !/^[A-Za-z0-9_./-]+$/.test(s)) return "";
  return s;
}
