/* ============================================================
   lib/privacy.js — 민감한 번호 가리기
   ------------------------------------------------------------
   개인정보 보호이기도 하지만, 정확도 기능이기도 합니다.
   이걸 안 하면 "990101-1234567" 이 휴대폰 번호로 뽑힙니다.

   가린 글자는 저장·프롬프트 양쪽에 그대로 쓰입니다 —
   원본 번호는 어디에도 남기지 않습니다.
   ============================================================ */

/* 주민등록번호 · 외국인등록번호 — 뒷자리 첫 숫자가 1~4 면 주민, 5~8 이면 외국인 */
const RRN = /(?<!\d)(\d{6})\s?[-–]\s?([1-8])\d{6}(?!\d)/g;
/* 하이픈 없이 붙여 쓴 13자리 — 앞 6자리가 올바른 생년월일일 때만 가립니다 (다른 긴 숫자를 지우지 않게) */
const RRN_PLAIN = /(?<!\d)(\d{6})([1-8])\d{6}(?!\d)/g;
/* 여권번호 — 예전: 영문1 + 숫자8 (M12345678)
             2021.12 차세대 여권부터: 영문1 + 숫자3 + 영문1 + 숫자4 (M123A4567) */
const PASSPORT = /(?<![A-Za-z0-9])([MSRODGmsrodg])(\d{8}|\d{3}[A-Za-z]\d{4})(?![A-Za-z0-9])/g;
const ACCOUNT  = /(?<!\d)(\d{2,6})-(\d{2,6})-(\d{2,8})(?!\d)/g;

/**
 * @returns {{text:string, redacted:string[], rrnFront:string}}
 *          rrnFront 는 주민번호 앞 6자리 + 성별자리 (생년월일 추정에만 씁니다)
 */
export function redactSensitive(raw) {
  let text = String(raw ?? "");
  const redacted = [];
  let rrnFront = "";

  const rrnLabel = (gender) => (Number(gender) >= 5 ? "외국인등록번호" : "주민등록번호");

  text = text.replace(RRN, (all, front, gender) => {
    if (!rrnFront) rrnFront = front + gender;
    redacted.push(rrnLabel(gender));
    return "●●●●●●-●●●●●●●";
  });

  text = text.replace(RRN_PLAIN, (all, front, gender) => {
    const mm = Number(front.slice(2, 4));
    const dd = Number(front.slice(4, 6));
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return all;
    if (!rrnFront) rrnFront = front + gender;
    redacted.push(rrnLabel(gender));
    return "●●●●●●●●●●●●●";
  });

  text = text.replace(PASSPORT, (all, letter, digits, offset, whole) => {
    const around = whole.slice(Math.max(0, offset - 12), offset + 20);
    if (!/여권|passport/i.test(around)) return all;
    redacted.push("여권번호");
    return `${letter}●●●●●●●●`;   /* 두 형식 모두 뒤 8자리 */
  });

  /* 계좌번호는 형태만으로는 전화번호·사업자번호와 구분이 안 됩니다.
     같은 줄에 '계좌'·'은행' 이 있을 때만 가립니다. */
  text = text.split("\n").map((line) => {
    if (!/계좌|은행|입금/.test(line)) return line;
    return line.replace(ACCOUNT, (all) => {
      redacted.push("계좌번호");
      return "●●●-●●●●-●●●●";
    });
  }).join("\n");

  return { text, redacted: [...new Set(redacted)], rrnFront };
}

/**
 * 주민번호 앞자리에서 생년월일을 추정합니다.
 * 성별 자리: 1·2 → 1900년대, 3·4 → 2000년대 (외국인등록번호 5·6 → 1900년대, 7·8 → 2000년대)
 * @returns {string|null} YYYY-MM-DD
 */
export function birthFromRrn(rrnFront) {
  const s = String(rrnFront || "");
  if (!/^\d{7}$/.test(s)) return null;
  const yy = Number(s.slice(0, 2));
  const mm = Number(s.slice(2, 4));
  const dd = Number(s.slice(4, 6));
  const g = Number(s[6]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const century = [1, 2, 5, 6].includes(g) ? 1900 : [3, 4, 7, 8].includes(g) ? 2000 : null;
  if (century === null) return null;
  const p2 = (n) => String(n).padStart(2, "0");
  return `${century + yy}-${p2(mm)}-${p2(dd)}`;
}
