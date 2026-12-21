/* ============================================================
   jobs/company-guard.js — 더미·예시 회사명 / 가짜 공고번호 가드
   ============================================================ */

export const CORP_PREFIX_RE = /^\s*(?:\(주\)|㈜|주식회사)\s*|\s*(?:\(주\)|㈜|주식회사)\s*$/g;

const DUMMY_COMPANY_RE = /^(?:\(주\)|㈜|주식회사)?\s*(?:샘플|예시|테스트|가상|더미|임시|oo|○○|xx|example|sample|test|dummy|abc)/i;

export function stripCorpPrefix(name) {
  return String(name || "").replace(CORP_PREFIX_RE, "").trim();
}

export function isDummyCompany(name) {
  const s = String(name || "").trim();
  if (!s) return false;
  if (DUMMY_COMPANY_RE.test(s)) return true;
  if (/샘플/.test(s)) return true;
  return false;
}

export function isFakeRecIdx(id) {
  const s = String(id || "").replace(/\D/g, "");
  if (!s) return false;
  if (/^(?:50123456|12345678|87654321|98765432|11111111|22222222)$/.test(s)) return true;
  if (/^(\d)\1{4,}$/.test(s)) return true;
  return false;
}
