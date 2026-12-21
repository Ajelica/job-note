import crypto from "node:crypto";

const RATE_BUCKETS = new Map();
const MAX_RATE_KEYS = 2000;

/**
 * Verifies same-origin JSON POST request with custom header guard.
 * @param {Request} request
 * @param {URL} url
 */
export function verifyPostJson(request, url) {
  if (request.method !== "POST") return { ok: false, status: 405, error: "method" };
  const secure = url.protocol === "https:";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!secure && !loopback)
      || request.headers.get("origin") !== url.origin
      || request.headers.get("x-job-note") !== "1"
      || request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return { ok: false, status: 403, error: "origin" };
  }
  return { ok: true, secure };
}

/**
 * Streams a JSON body with a strict byte cap even when Content-Length is omitted.
 * @param {Request} request
 * @param {number} maxBytes
 */
export async function readJsonBody(request, maxBytes = 8192) {
  const cl = Number(request.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) {
    return { ok: false, status: 413, error: "input" };
  }
  const reader = request.body?.getReader();
  if (!reader) {
    try {
      const text = await request.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) return { ok: false, status: 413, error: "input" };
      return { ok: true, data: JSON.parse(text) };
    } catch {
      return { ok: false, status: 400, error: "input" };
    }
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: "input" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "input" };
  }
  try {
    const text = Buffer.concat(chunks).toString("utf8");
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "input" };
  }
}

/**
 * Lightweight in-memory per-IP sliding-window rate limiter.
 * @param {Request} request
 * @param {{ bucket: string, limit?: number, windowMs?: number }} opts
 */
export function checkRateLimit(request, { bucket, limit = 30, windowMs = 60_000 }) {
  const rawIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "";
  if (!rawIp) return { ok: true };
  const now = Date.now();
  const key = `${bucket}:${rawIp}`;
  if (RATE_BUCKETS.size >= MAX_RATE_KEYS && !RATE_BUCKETS.has(key)) {
    for (const [k, ts] of RATE_BUCKETS) {
      if (!ts.length || now - ts[ts.length - 1] >= windowMs) RATE_BUCKETS.delete(k);
    }
    if (RATE_BUCKETS.size >= MAX_RATE_KEYS) RATE_BUCKETS.clear();
  }
  const list = (RATE_BUCKETS.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) {
    RATE_BUCKETS.set(key, list);
    return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - list[0])) / 1000)) };
  }
  list.push(now);
  RATE_BUCKETS.set(key, list);
  return { ok: true };
}

function cookieKey() {
  const secret = process.env.SESSION_SECRET || "";
  if (secret.length < 16) return null;
  return crypto.createHash("sha256").update(secret).digest();
}

function sealValue(value) {
  const key = cookieKey();
  if (!key || !value) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${ct.toString("base64url")}`;
}

function unsealValue(raw) {
  if (!raw) return "";
  if (!raw.startsWith("v1.")) return raw;
  const key = cookieKey();
  if (!key) return "";
  const parts = raw.split(".");
  if (parts.length !== 4) return "";
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ct = Buffer.from(parts[3], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function cookieName(base, secure) {
  return secure ? `__Secure-${base}` : base;
}

/**
 * Reads and unseals a named cookie, rejecting control characters or oversized values.
 * @param {Request} request
 * @param {string} name
 */
export function readCookie(request, name) {
  const stored = request.headers.get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(name + "="));
  if (!stored) return "";
  try {
    const decoded = decodeURIComponent(stored.slice(name.length + 1));
    const value = unsealValue(decoded);
    if (!value || /[\s\x00-\x1f\x7f]/.test(value) || value.length > 3600) return "";
    return value;
  } catch {
    return "";
  }
}

/**
 * Builds a Set-Cookie header enforcing the 3800-byte safety headroom below browser 4KB limits.
 */
export function buildCookie(name, value, { secure, path = "/api/saramin", maxAge = 604800 } = {}) {
  const sealed = value ? sealValue(value) : "";
  const flags = `Path=${path}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=${value ? maxAge : 0}`;
  const header = `${name}=${encodeURIComponent(sealed)}; ${flags}`;
  if (Buffer.byteLength(header, "utf8") > 3800) {
    const err = new Error("cookie_too_large");
    err.code = "service";
    err.stage = "cookie";
    throw err;
  }
  return header;
}

/**
 * Emits a sanitized single-line JSON error log without secrets, tokens, or OTT codes.
 */
export function logApiError({ route, action = "", stage = "", code = "", status = 500, ms = 0, detail = "" }) {
  try {
    console.error(JSON.stringify({
      level: "error",
      ts: new Date().toISOString(),
      route,
      action,
      stage,
      code,
      status,
      ms,
      detail: String(detail || "").slice(0, 120),
    }));
  } catch { /* ignore logging failure */ }
}
