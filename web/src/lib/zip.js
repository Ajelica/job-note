/* ============================================================
   lib/zip.js — 외부 라이브러리 없는 ZIP 읽기 / 쓰기
   ------------------------------------------------------------
   .docx · .hwpx · .odt 는 모두 XML 파일 몇 개를 ZIP 으로 묶은 것입니다.
   읽기는 브라우저의 DecompressionStream, 쓰기는 무압축(stored)으로 합니다.

   [지원 하한] DecompressionStream 생성자는 오래전부터 있지만
   'deflate-raw' 포맷은 나중에 추가됐습니다 →
   Chrome/Edge 103, Firefox 113, Safari 16.4.
   Safari 16.0~16.3 은 생성자는 있고 'deflate-raw' 에서 TypeError 를 던집니다.
   그래서 생성자 유무가 아니라 포맷을 try/catch 로 확인합니다.

   [데이터 디스크립터] 로컬 헤더의 크기 칸이 0 인 ZIP(스트리밍으로 만든 파일)이
   있습니다. 중앙 디렉터리에는 항상 올바른 크기가 있으므로, 로컬 헤더에서는
   이름·extra 길이만 읽고 크기는 중앙 디렉터리 값을 씁니다.
   그러면 데이터 디스크립터를 아예 다룰 필요가 없습니다.
   ============================================================ */

const SIG_EOCD   = 0x06054b50;
const SIG_CD     = 0x02014b50;
const SIG_LOCAL  = 0x04034b50;
const SIG_Z64_LOC = 0x07064b50;
const SIG_Z64_EOCD = 0x06064b50;

const MAX_ENTRY  = 48 * 1024 * 1024;
const MAX_TOTAL  = 128 * 1024 * 1024;

export class ZipError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = "ZipError";
    this.code = code;
    Object.assign(this, extra);
  }
}

/* ---------- 지원 확인 ---------- */

let _rawOk = null;

/** 이 브라우저가 deflate-raw 압축 해제를 할 수 있는지 */
export function hasDeflateRaw() {
  if (_rawOk !== null) return _rawOk;
  try {
    // eslint-disable-next-line no-new
    new DecompressionStream("deflate-raw");
    _rawOk = true;
  } catch (e) {
    _rawOk = false;
  }
  return _rawOk;
}

export const UNSUPPORTED_MSG =
  "이 브라우저에서는 .docx / .hwpx 파일의 압축을 풀 수 없습니다. " +
  "Chrome·Edge 103, Safari 16.4, Firefox 113 이상이 필요합니다. " +
  "브라우저를 업데이트하시거나, 문서를 텍스트 파일(.txt)로 저장해서 올려 주세요.";

/* ---------- 압축 해제 ---------- */

/**
 * deflate-raw 로 압축된 바이트를 풉니다.
 *
 * write() 를 await 하면 안 됩니다 — 읽는 쪽이 비워줄 때까지 resolve 되지 않아서
 * 조금만 큰 항목에서도 그대로 멈춰버립니다.
 */
export async function inflateRaw(bytes, maxBytes = MAX_ENTRY) {
  if (!hasDeflateRaw()) throw new ZipError("NO_INFLATE", UNSUPPORTED_MSG);

  const limit = Math.min(MAX_ENTRY, Math.max(0, maxBytes));
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});

  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total > limit) {
      try { await reader.cancel(); } catch (e) { /* 무시 */ }
      throw new ZipError("TOO_BIG", "압축을 푼 내용이 너무 큽니다.");
    }
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/* ---------- 목록 읽기 ---------- */

function findEocd(dv, len) {
  const from = Math.max(0, len - 65557);
  for (let i = len - 22; i >= from; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) return i;   /* 뒤에서부터 → 마지막 매치 */
  }
  return -1;
}

/**
 * ZIP 안의 항목 목록. 압축을 풀지 않으므로 빠릅니다.
 * @returns {Array<{name,method,compressedSize,uncompressedSize,localOffset,flags,isDir}>}
 */
export function listZipEntries(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const len = bytes.byteLength;
  if (len < 22) throw new ZipError("NOT_ZIP", "ZIP 파일이 아닙니다 (너무 작습니다).");

  const dv = new DataView(bytes.buffer, bytes.byteOffset, len);
  if (dv.getUint32(0, true) !== SIG_LOCAL) {
    throw new ZipError("NOT_ZIP", "ZIP 파일이 아닙니다.");
  }

  const eocd = findEocd(dv, len);
  if (eocd < 0) throw new ZipError("NO_EOCD", "ZIP 파일 끝부분이 손상됐습니다.");

  let count = dv.getUint16(eocd + 10, true);
  let cdOffset = dv.getUint32(eocd + 16, true);

  /* ZIP64 — 항목 수나 오프셋이 32비트를 넘을 때 */
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === SIG_Z64_LOC) {
    const z64At = Number(dv.getBigUint64(eocd - 20 + 8, true));
    if (z64At >= 0 && z64At + 56 <= len && dv.getUint32(z64At, true) === SIG_Z64_EOCD) {
      count = Number(dv.getBigUint64(z64At + 32, true));
      cdOffset = Number(dv.getBigUint64(z64At + 48, true));
    }
  }

  const dec = new TextDecoder("utf-8");
  const out = [];
  let pos = cdOffset;

  for (let i = 0; i < count; i++) {
    if (pos + 46 > len || dv.getUint32(pos, true) !== SIG_CD) break;  /* 잘린 파일 대비 */

    const flags   = dv.getUint16(pos + 8, true);
    const method  = dv.getUint16(pos + 10, true);
    let compSize   = dv.getUint32(pos + 20, true);
    let uncompSize = dv.getUint32(pos + 24, true);
    const nameLen  = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const cmtLen   = dv.getUint16(pos + 32, true);
    let localOffset = dv.getUint32(pos + 42, true);

    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen))
      .replace(/\\/g, "/").replace(/^\.\//, "");

    /* ZIP64 확장 필드 — 센티넬(0xFFFFFFFF)이었던 칸만, 정해진 순서대로 읽습니다 */
    if (uncompSize === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
      let ex = pos + 46 + nameLen;
      const exEnd = Math.min(len, ex + extraLen);
      while (ex + 4 <= exEnd) {
        const hid = dv.getUint16(ex, true);
        const hlen = dv.getUint16(ex + 2, true);
        const fieldEnd = Math.min(exEnd, ex + 4 + hlen);
        let at = ex + 4;
        if (hid === 0x0001) {
          const readU64 = () => {
            if (at + 8 > fieldEnd) throw new ZipError("BAD_ZIP64", "ZIP64 헤더가 손상됐습니다.");
            const v = Number(dv.getBigUint64(at, true));
            at += 8;
            return v;
          };
          if (uncompSize === 0xffffffff) uncompSize = readU64();
          if (compSize === 0xffffffff)   compSize   = readU64();
          if (localOffset === 0xffffffff) localOffset = readU64();
          break;
        }
        ex += 4 + hlen;
      }
    }

    out.push({
      name, method, compressedSize: compSize, uncompressedSize: uncompSize,
      localOffset, flags, isDir: name.endsWith("/"),
    });

    pos += 46 + nameLen + extraLen + cmtLen;
  }

  if (!out.length) throw new ZipError("EMPTY", "ZIP 안에 파일이 없습니다.");
  return out;
}

/** 항목 하나의 바이트를 꺼냅니다. */
async function readEntry(bytes, dv, meta, maxBytes = MAX_ENTRY) {
  if (meta.flags & 0x0001 || meta.flags & 0x0040) {
    throw new ZipError("ENCRYPTED", "암호가 걸린 파일입니다. 암호를 풀고 다시 저장해 주세요.");
  }
  const limit = Math.min(MAX_ENTRY, Math.max(0, maxBytes));
  if (meta.uncompressedSize > limit) {
    throw new ZipError("TOO_BIG", "파일 안의 항목이 너무 큽니다.");
  }

  const lo = meta.localOffset;
  if (lo < 0 || lo + 30 > bytes.byteLength || dv.getUint32(lo, true) !== SIG_LOCAL) {
    throw new ZipError("BAD_LOCAL", "파일 안쪽 구조가 손상됐습니다.");
  }
  /* 로컬 헤더에서는 이름·extra 길이만 씁니다 (크기는 중앙 디렉터리 값) */
  const nameLen = dv.getUint16(lo + 26, true);
  const extraLen = dv.getUint16(lo + 28, true);
  const start = lo + 30 + nameLen + extraLen;
  if (meta.compressedSize < 0 || start + meta.compressedSize > bytes.byteLength) {
    throw new ZipError("BAD_LOCAL", "파일 안쪽 구조가 손상됐습니다.");
  }
  const raw = bytes.subarray(start, start + meta.compressedSize);

  if (meta.method === 0) {
    if (raw.byteLength > limit) throw new ZipError("TOO_BIG", "파일 안의 항목이 너무 큽니다.");
    return raw.slice();
  }
  if (meta.method === 8) return inflateRaw(raw, limit);
  throw new ZipError("UNSUPPORTED_METHOD",
    `이 파일은 이 도구가 다루지 않는 압축 방식(${meta.method})으로 묶여 있습니다.`);
}

/**
 * ZIP 안의 파일들을 읽습니다.
 * @param {ArrayBuffer|Uint8Array} buf
 * @param {{include?:(name:string)=>boolean}} opts
 *        include 로 필요한 것만 고르면 이미지 같은 큰 항목을 건너뜁니다.
 * @returns {Promise<Map<string, Uint8Array>>}
 */
export async function readZipEntries(buf, { include } = {}) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metas = listZipEntries(bytes);

  const out = new Map();
  let total = 0;
  for (const m of metas) {
    if (m.isDir || (m.uncompressedSize === 0 && m.compressedSize === 0)) continue;
    if (include && !include(m.name)) continue;
    const budget = MAX_TOTAL - total;
    if (budget <= 0) throw new ZipError("TOO_BIG", "파일 전체 내용이 너무 큽니다.");
    const data = await readEntry(bytes, dv, m, Math.min(MAX_ENTRY, budget));
    total += data.byteLength;
    if (total > MAX_TOTAL) throw new ZipError("TOO_BIG", "파일 전체 내용이 너무 큽니다.");
    out.set(m.name, data);
  }
  return out;
}

/** 하나만 꺼냅니다. 없으면 null. */
export async function readZipEntry(buf, name) {
  const map = await readZipEntries(buf, { include: (n) => n === name });
  return map.get(name) || null;
}

/** 안의 XML·텍스트를 문자열로 */
export function decodeUtf8(bytes) {
  return new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
}

/* ============================================================
   쓰기 — 무압축(stored) ZIP 만들기
   ------------------------------------------------------------
   .docx 는 무압축으로 묶어도 Word·한글·구글 문서가 모두 엽니다.
   이력서 한 장은 수십 KB 라서 압축 이득이 필요 없습니다.
   ============================================================ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** DOS 날짜·시간 2바이트씩 */
function dosTime(d = new Date()) {
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}

/**
 * 파일 목록을 ZIP 한 덩어리(Blob)로 묶습니다.
 * @param {Array<{name:string, data:string|Uint8Array}>} files
 * @param {string} mime
 */
export function makeZip(files, mime = "application/zip") {
  const enc = new TextEncoder();
  const { time, date } = dosTime();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(local.buffer);
    ldv.setUint32(0, SIG_LOCAL, true);
    ldv.setUint16(4, 20, true);          /* 필요 버전 2.0 */
    ldv.setUint16(6, 0x0800, true);      /* 이름이 UTF-8 */
    ldv.setUint16(8, 0, true);           /* 무압축 */
    ldv.setUint16(10, time, true);
    ldv.setUint16(12, date, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, data.length, true);
    ldv.setUint32(22, data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    parts.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, SIG_CD, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, time, true);
    cdv.setUint16(14, date, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + data.length;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, SIG_EOCD, true);
  edv.setUint16(8, central.length, true);
  edv.setUint16(10, central.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);

  return new Blob([...parts, ...central, eocd], { type: mime });
}
