/* ============================================================
   lib/dates.js — 기간 읽기 · 마감일 읽기
   ------------------------------------------------------------
   [기간은 거대 정규식 하나로 하지 않습니다]
   2단계로 합니다.
     ① 문자열 안의 날짜 같은 덩어리를 전부 토큰으로 뽑는다
     ② 토큰 개수와 사이 구분자로 시작-끝을 짝짓는다
   이렇게 하면 "2024.03.02"(날짜 하나 → 기간 아님)와
   "2024.03-2027.02"(기간)를 구분할 수 있습니다.
   '-' 로 split 하는 단순한 방법은 이걸 자주 틀립니다.
   ============================================================ */

const NOW_WORDS = /^(현\s*재|재직\s*중|재학\s*중|진행\s*중|근무\s*중|now|present|current|ing|~)$/i;

const p2 = (n) => String(n).padStart(2, "0");

/** 2자리 연도를 4자리로. '24 → 2024, '99 → 1999 */
function fullYear(y) {
  const n = Number(y);
  if (y.length === 4) return n;
  const nowYY = new Date().getFullYear() % 100;
  return n <= nowYY + 6 ? 2000 + n : 1900 + n;
}

/**
 * 문자열에서 날짜 같은 덩어리를 순서대로 뽑습니다.
 * @returns {Array<{kind:"date"|"open", y?:number, m?:number, d?:number, at:number, raw:string}>}
 */
export function dateTokens(s) {
  const text = String(s || "");
  const out = [];

  /* 1) 연.월.일 / 연.월
     일(日) 자리에 (?!\d) 를 붙이는 게 핵심입니다. 없으면
     "2024.03-2027.02" 에서 '-2027' 의 앞 두 자리를 일로 먹어버려
     2024.03.20 이라는 엉뚱한 날짜가 됩니다. */
  const re = /(?<![\d])(?:'|’)?(\d{4}|\d{2})\s*[.\-/년]\s*(\d{1,2})(?!\d)\s*(?:[.\-/월]\s*(\d{1,2})(?!\d)\s*일?)?/g;
  let m;
  while ((m = re.exec(text))) {
    const y = fullYear(m[1]);
    const mo = Number(m[2]);
    if (y < 1950 || y > 2100 || mo < 1 || mo > 12) continue;
    const d = m[3] === undefined ? undefined : Number(m[3]);
    if (d !== undefined && (d < 1 || d > 31)) continue;
    out.push({ kind: "date", y, m: mo, d, at: m.index, raw: m[0] });
  }

  /* 2) 연도만 (앞에서 이미 잡힌 자리는 건너뜁니다) */
  const reY = /(\d{4})\s*년(?!\s*\d)/g;
  while ((m = reY.exec(text))) {
    if (out.some((t) => m.index >= t.at && m.index < t.at + t.raw.length)) continue;
    const y = Number(m[1]);
    if (y < 1950 || y > 2100) continue;
    out.push({ kind: "date", y, m: undefined, at: m.index, raw: m[0] });
  }

  /* 3) '현재' 같은 열린 끝 */
  const reOpen = /(현\s*재|재직\s*중|재학\s*중|진행\s*중|근무\s*중|now|present|current)/gi;
  while ((m = reOpen.exec(text))) {
    out.push({ kind: "open", at: m.index, raw: m[0] });
  }

  return out.sort((a, b) => a.at - b.at);
}

const SEP = /[~\-–—]|\s(?:to|부터|까지)\s|\bto\b/i;

/**
 * "2024.03 ~ 2027.02" 같은 기간을 읽습니다. 기간이 아니면 null.
 * @returns {{startYM:string, endYM:string|null, ongoing:boolean,
 *            granularity:"y"|"ym"|"ymd", raw:string, confidence:number}|null}
 */
export function parsePeriod(s) {
  const text = String(s || "").trim();
  if (!text) return null;

  const toks = dateTokens(text);
  const dates = toks.filter((t) => t.kind === "date");
  const opens = toks.filter((t) => t.kind === "open");

  const ym = (t) => (t.m === undefined ? `${t.y}` : `${t.y}-${p2(t.m)}`);
  const gran = (t) => (t.m === undefined ? "y" : t.d === undefined ? "ym" : "ymd");

  /* 날짜 2개 + 사이에 구분자 → 시작·끝 */
  if (dates.length >= 2) {
    const a = dates[0];
    const b = dates[dates.length - 1];
    const between = text.slice(a.at + a.raw.length, b.at);
    if (!SEP.test(between) && dates.length === 2) return null;   /* 그냥 두 날짜가 나열된 것 */
    return {
      startYM: ym(a), endYM: ym(b), ongoing: false,
      granularity: gran(a), raw: text,
      confidence: dates.length === 2 ? 0.9 : 0.5,
    };
  }

  /* 날짜 1개 + '현재' → 진행 중 */
  if (dates.length === 1 && opens.length >= 1) {
    return {
      startYM: ym(dates[0]), endYM: null, ongoing: true,
      granularity: gran(dates[0]), raw: text, confidence: 0.85,
    };
  }

  /* 날짜 1개 + 뒤에 구분자만 남음 ("2024.03 ~") */
  if (dates.length === 1) {
    const tail = text.slice(dates[0].at + dates[0].raw.length).trim();
    if (tail && (NOW_WORDS.test(tail) || /^[~\-–—]$/.test(tail))) {
      return {
        startYM: ym(dates[0]), endYM: null, ongoing: true,
        granularity: gran(dates[0]), raw: text, confidence: 0.7,
      };
    }
    return null;   /* 날짜 하나뿐 → 기간이 아닙니다 (parseSingleDate 가 맡습니다) */
  }

  return null;
}

/**
 * 날짜 하나를 읽습니다.
 * @returns {{iso:string, granularity:"y"|"ym"|"ymd", raw:string, confidence:number}|null}
 */
export function parseSingleDate(s) {
  const toks = dateTokens(String(s || "")).filter((t) => t.kind === "date");
  if (!toks.length) return null;
  const t = toks[0];
  const iso = t.m === undefined ? `${t.y}`
            : t.d === undefined ? `${t.y}-${p2(t.m)}`
            : `${t.y}-${p2(t.m)}-${p2(t.d)}`;
  return {
    iso,
    granularity: t.m === undefined ? "y" : t.d === undefined ? "ym" : "ymd",
    raw: t.raw,
    confidence: toks.length === 1 ? 0.85 : 0.6,
  };
}

/** 사람이 보기 좋은 기간 표기 */
export function formatPeriod(p) {
  if (!p) return "";
  const pretty = (v) => String(v || "").replace(/-/g, ".");
  if (p.ongoing) return `${pretty(p.startYM)} ~ 현재`;
  return `${pretty(p.startYM)} ~ ${pretty(p.endYM)}`;
}

/* ============================================================
   마감일
   ============================================================ */

/** 달력에 실제로 있는 날짜인지 (2026-02-31 · 13월 거부) */
export function validYMD(y, m, d) {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

/**
 * 공고의 마감 표시를 날짜로 바꿉니다.
 *
 * [D-n 문제] "D-7" 은 AI 가 공고를 본 시점 기준입니다. 반영하는 날과
 * 다르면 어긋납니다. 그래서 asOf(AI 가 본 날짜)를 받아 그걸 기준으로 셉니다.
 * asOf 가 없으면 오늘로 세지만 relative=true 로 표시해서
 * 화면이 "확인 필요" 칩을 달 수 있게 합니다.
 *
 * @param {string} text  "D-7" · "오늘 마감" · "2026.10.02" · "채용시 마감" · "~ 10/2(목)"
 * @param {string} today YYYY-MM-DD
 * @param {string} [asOf] YYYY-MM-DD
 * @returns {{iso:string|null, kind:"date"|"until_filled"|"always"|"unknown",
 *            relative:boolean, basis:"asOf"|"today"|"absolute"|null, warn:string|null}}
 */
export function deadlineToISO(text, today, asOf = "") {
  const t = String(text || "").trim();
  const basisDate = /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : today;
  const basis = basisDate === asOf && asOf ? "asOf" : "today";
  const none = { iso: null, kind: "unknown", relative: false, basis: null, warn: null };
  if (!t) return none;

  const flat = t.replace(/\s/g, "");

  /* 상시·수시·채용시 마감 — 날짜가 없습니다 */
  if (/(상시|수시|계속)(채용|모집)|채용시마감|충원시마감|인재풀|채용시까지/.test(flat)) {
    return { iso: null, kind: "until_filled", relative: false, basis: null, warn: null };
  }

  if (/^(오늘마감|금일마감|D-?DAY|D-?0)$/i.test(flat) || /오늘마감|금일마감/.test(flat)) {
    return { iso: basisDate, kind: "date", relative: true, basis, warn: null };
  }
  if (/내일마감/.test(flat)) {
    return { iso: addDays(basisDate, 1), kind: "date", relative: true, basis, warn: null };
  }
  if (/모레마감/.test(flat)) {
    return { iso: addDays(basisDate, 2), kind: "date", relative: true, basis, warn: null };
  }

  let m = flat.match(/D-(\d{1,3})/i);
  if (m) {
    return { iso: addDays(basisDate, Number(m[1])), kind: "date", relative: true, basis, warn: null };
  }

  /* 날짜 — "연.월.일" 과 "월.일" 을 글에 나온 순서대로 한꺼번에 모읍니다.
     날짜가 둘 이상이면 **마지막** 날짜가 마감일입니다.
       "접수기간 2026.09.18 ~ 2026.10.05"  → 10/05
       "접수기간 2026.09.18 ~ 10.05"       → 10/05 (뒤 날짜에 연도가 없어도)
     예전에는 연도가 있는 날짜만 먼저 찾아서, 뒤 날짜에 연도가 빠지면 **시작일**을 마감일로 잡았습니다
     → 아직 열린 공고가 "이미 마감" 으로 기록됐습니다.
     연도가 빠진 마지막 날짜는 앞 날짜의 연도를 이어받고, 앞 날짜보다 이르면 해를 넘긴 것으로 봅니다. */
  const toks = [...t.matchAll(/(?<!\d)(?:(\d{4})\s*[.\-/년]\s*)?(\d{1,2})\s*[.\-/월]\s*(\d{1,2})(?!\d)\s*일?/g)]
    .map((x) => ({ y: x[1] ? Number(x[1]) : null, mo: Number(x[2]), d: Number(x[3]) }))
    .filter((x) => x.mo >= 1 && x.mo <= 12 && x.d >= 1 && x.d <= 31);
  if (toks.length) {
    const last = toks[toks.length - 1];
    let y = last.y;
    let warn = null;
    if (y === null) {
      const prev = toks.slice(0, -1).reverse().find((x) => x.y !== null);
      if (prev) {
        y = prev.y + (last.mo * 100 + last.d < prev.mo * 100 + prev.d ? 1 : 0);
      } else {
        /* 연도가 아예 없으면 기준 날짜 근처로 — "~ 10/2(목)" · "1월 5일" */
        y = Number(basisDate.slice(0, 4));
        const diff = Math.round((new Date(y, last.mo - 1, last.d) - new Date(`${basisDate}T00:00:00`)) / 86400000);
        if (diff < -30) y += 1;                               /* 해가 넘어간 마감 */
        else if (diff > 300) { y -= 1; warn = "PAST_DATE"; }
      }
    }
    if (!validYMD(y, last.mo, last.d)) return none;          /* 2026.02.31 같은 없는 날짜 */
    return { iso: `${y}-${p2(last.mo)}-${p2(last.d)}`, kind: "date", relative: false, basis: "absolute", warn };
  }

  /* "15일 마감" — 이번 달, 지났으면 다음 달 */
  m = flat.match(/^(\d{1,2})일마감$/);
  if (m) {
    const dd = Number(m[1]);
    if (dd < 1 || dd > 31) return none;
    let ty = Number(basisDate.slice(0, 4));
    let tm = Number(basisDate.slice(5, 7));
    if (!validYMD(ty, tm, dd)) return none;
    let iso = `${ty}-${p2(tm)}-${p2(dd)}`;
    if (iso < basisDate) {
      tm = tm === 12 ? 1 : tm + 1;
      ty = tm === 1 ? ty + 1 : ty;
      if (!validYMD(ty, tm, dd)) return none;
      iso = `${ty}-${p2(tm)}-${p2(dd)}`;
    }
    return { iso, kind: "date", relative: false, basis: "absolute", warn: null };
  }

  return none;
}

/** 오늘 날짜 문자열 (store.js 와 같은 규칙) */
export function isoToday(d = new Date()) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
