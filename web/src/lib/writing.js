import { stripWs } from "./textnorm.js";

export function countChars(text) {
  const s = String(text || "");
  return {
    withSpace: [...s.replace(/\r?\n/g, "\n")].length,
    noSpace: [...s.replace(/\s/g, "")].length,
    bytes: new TextEncoder().encode(s).length,
  };
}

// 공백 제외 분당 300자 기준의 예상 시간
export const speakSeconds = text => Math.round(countChars(text).noSpace / 5);

export function keyHits(answer, keys) {
  const flat = stripWs(answer).toLowerCase();
  return (keys || []).map((k) => ({ k, ok: flat.includes(stripWs(k).toLowerCase()) }));
}
