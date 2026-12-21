/* ============================================================
   lib/json.js — AI 가 준 JSON 을 너그럽게 읽기
   ------------------------------------------------------------
   모델은 JSON 앞뒤에 설명을 붙이거나, ```json 코드펜스로 감싸거나,
   한글 입력기가 끼면 “둥근 따옴표” 를 내거나, 끝에 쉼표를 남깁니다.
   순서대로: 코드펜스 → BOM → 첫 { ~ 마지막 } → (그래도 안 되면)
   둥근 따옴표 → " · 끝쉼표 제거 → JSON.parse.
   둥근 따옴표 치환은 실패했을 때만 합니다 — 값 안의 “회사” 같은 글자를
   멀쩡한 JSON 에서까지 망가뜨리지 않게.
   ============================================================ */

function stripFences(s) {
  return String(s || "")
    .replace(/^\uFEFF/, "")
    .replace(/```(?:json|JSON)?\s*/g, "")
    .replace(/```/g, "");
}

function errorNear(text, err) {
  const m = String(err && err.message || "").match(/position (\d+)/);
  if (!m) return "";
  const at = Number(m[1]);
  return text.slice(Math.max(0, at - 20), at + 20);
}

/**
 * @returns {{ok:true, value:any} | {ok:false, error:string, near:string}}
 */
export function parseJsonLoose(input) {
  let s = stripFences(input).trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return { ok: false, error: "JSON 을 찾지 못했습니다. { 로 시작해 } 로 끝나는 부분이 있어야 합니다.", near: s.slice(0, 40) };
  s = s.slice(a, b + 1);

  try { return { ok: true, value: JSON.parse(s) }; } catch (e1) {
    const fixed = s
      .replace(/[“”„‟″]/g, '"')
      .replace(/,\s*([}\]])/g, "$1");
    try { return { ok: true, value: JSON.parse(fixed) }; } catch (e2) {
      return { ok: false, error: `JSON 형식이 깨져 있습니다 (${e2.message}).`, near: errorNear(fixed, e2) };
    }
  }
}

/**
 * 여러 JSON 객체가 이어 붙어 있을 때 (나눠 보낸 프롬프트의 답을 한 칸에 붙여넣은 경우)
 * 맨 바깥 { … } 를 하나씩 떼어 읽습니다.
 * @returns {{values:any[], errors:Array<{error:string, near:string}>}}
 */
export function parseJsonMulti(input) {
  const s = stripFences(input);
  const chunks = [];
  let depth = 0; let start = -1; let inStr = false; let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"' || ch === "”") inStr = false;
      continue;
    }
    if (ch === '"' || ch === "“") { inStr = true; continue; }
    if (ch === "{") { if (depth === 0) start = i; depth += 1; }
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) { chunks.push(s.slice(start, i + 1)); start = -1; }
      if (depth < 0) depth = 0;
    }
  }
  if (!chunks.length) {
    const one = parseJsonLoose(s);
    return one.ok ? { values: [one.value], errors: [] } : { values: [], errors: [one] };
  }
  const values = [];
  const errors = [];
  for (const c of chunks) {
    const r = parseJsonLoose(c);
    if (r.ok) values.push(r.value); else errors.push(r);
  }
  return { values, errors };
}
