const DEFAULT_PASSWORD = "";
const SESSION_COOKIE_NAME = "pz_telemetry_session";
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const STATS_CACHE_URL = "https://telemetry-cache.internal/stats-v2";
const STATS_CACHE_TTL_SECONDS = 300;
const MAX_BODY_BYTES = 4096;
const DEDUPE_WINDOW_MS = 60 * 60 * 1000; // 1 hour

// Ephemeral per-isolate salt for privacy-preserving in-memory burst protection.
// Lazily initialized inside request handlers (Cloudflare Workers disallows crypto.getRandomValues in global scope).
// Never persisted to KV or logs.
let ephemeralSalt = null;
function getEphemeralSalt() {
  if (!ephemeralSalt) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    ephemeralSalt = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return ephemeralSalt;
}

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_NEW_PER_WINDOW = 10;
const MAX_TRACKED_KEYS = 1000;
const burstTracker = new Map();

const CANONICAL_TARGETS = ["Plex", "Jellyfin", "Emby", "Silo"];
const ALLOWED_ASSETS = ["posters", "seasons", "backgrounds", "titlecards"];
const ALLOWED_FEATURES = [
  "logo",
  "overlay",
  "resoverlay",
  "dynoverlay",
  "dynbackdrop",
  "animetafill",
  "uischeduler",
  "plexcleanup",
  "liboverrides",
  "webuiauth",
  "rawonly",
  "origtitle",
  "autoupdate"
];
const ALLOWED_INTEGRATIONS = ["discord", "apprise", "uptimekuma", "agregarr"];
const ALLOWED_FAV_PROVIDERS = new Set(["tmdb", "tvdb", "fanart", "plex"]);
const ALLOWED_RUN_MODES = new Set(["webui", "headless", "cli"]);
const ALLOWED_DELIVERY_MODES = new Set(["upload+folders", "upload", "folders", "flat"]);
const ALLOWED_PRIMARY_LANGS = new Set(["xx", "en", "de", "fr", "es", "it", "pt", "nl", "ja", "ko", "zh", "pl", "ru", "sv", "da", "no", "fi", "other"]);
const ALLOWED_RATING_SOURCES = ["imdb", "tmdb", "tomatoes", "tomatoesaudience", "mdblist", "omdb", "trakt", "mal"];
const ALLOWED_PARALLEL_BUCKETS = new Set(["1", "2-4", "5-8", "9+"]);

const SECURITY_HEADERS = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store"
};

export function _resetRateLimiterForTests() {
  burstTracker.clear();
}

function getSecurityHeaders(extra = {}) {
  return { ...SECURITY_HEADERS, ...extra };
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Bytes(input) {
  const encoded = new TextEncoder().encode(String(input));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
}

export async function timingSafeEqualStrings(a, b) {
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

async function getSessionSigningKey(password) {
  const secretBytes = await sha256Bytes(`pz-telemetry-session:${password}`);
  return crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function createSessionToken(password, nowMs = Date.now()) {
  const expMs = nowMs + SESSION_TTL_SECONDS * 1000;
  const expStr = String(expMs);
  const key = await getSessionSigningKey(password);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(expStr));
  return `${expStr}.${toHex(sig)}`;
}

async function verifySessionToken(token, password, nowMs = Date.now()) {
  if (!token || !password || typeof token !== "string") return false;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return false;
  const expStr = token.slice(0, dotIdx);
  const sigHex = token.slice(dotIdx + 1);
  if (!/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/i.test(sigHex)) return false;

  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return false;

  const sigBytes = new Uint8Array(sigHex.length / 2);
  for (let i = 0; i < sigBytes.length; i += 1) {
    sigBytes[i] = parseInt(sigHex.slice(i * 2, i * 2 + 2), 16);
  }

  try {
    const key = await getSessionSigningKey(password);
    return await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(expStr));
  } catch {
    return false;
  }
}

function parseCookies(headerValue) {
  const cookies = {};
  if (!headerValue) return cookies;
  for (const part of headerValue.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    cookies[name] = val;
  }
  return cookies;
}

function buildCookieHeader(value, url, maxAge = SESSION_TTL_SECONDS) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${maxAge}`
  ];
  if (url.protocol === "https:") {
    parts.push("Secure");
  }
  return parts.join("; ");
}

async function isAuthenticated(request, password) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const token = cookies[SESSION_COOKIE_NAME];
  return verifySessionToken(token, password);
}

function normalizeOs(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "docker") return "Docker";
  if (val === "windows") return "Windows";
  if (val === "linux") return "Linux";
  if (val === "macos" || val === "darwin") return "macOS";
  return "Unknown";
}

function normalizeDistribution(raw) {
  const val = String(raw || "").trim();
  if (!val) return "Unknown";
  const lower = val.toLowerCase();
  if (lower === "unknown") return "Unknown";
  if (lower === "notapplicable") return "NotApplicable";
  const cleaned = lower.replace(/[^a-z0-9._-]/g, "").slice(0, 32);
  return cleaned || "Unknown";
}

function normalizeArchitecture(raw) {
  const val = String(raw || "").trim();
  if (!val) return "Unknown";
  const lower = val.toLowerCase();
  if (lower === "unknown") return "Unknown";
  const cleaned = lower.replace(/[^a-z0-9_-]/g, "").slice(0, 16);
  return cleaned || "Unknown";
}

export function normalizeTarget(raw) {
  const text = String(raw || "").trim();
  if (!text) return "Unknown";
  const tokens = text
    .split(/[+,|/]/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  const selected = new Set();
  let sawNotConfigured = false;

  for (const token of tokens) {
    if (token === "plex") selected.add("Plex");
    else if (token === "jellyfin") selected.add("Jellyfin");
    else if (token === "emby") selected.add("Emby");
    else if (token === "silo") selected.add("Silo");
    else if (token === "notconfigured") sawNotConfigured = true;
  }

  if (selected.size > 0) {
    return CANONICAL_TARGETS.filter((t) => selected.has(t)).join("+");
  }
  if (sawNotConfigured) return "NotConfigured";
  return "Unknown";
}

function normalizeCountry(raw) {
  const val = String(raw || "").trim();
  if (/^[a-zA-Z]{2}$/.test(val)) return val.toUpperCase();
  return "Unknown";
}

function normalizeVersion(raw) {
  const val = String(raw || "").trim();
  if (!val || val.toLowerCase() === "unknown") return "Unknown";
  return val.replace(/[^a-zA-Z0-9.+-]/g, "").slice(0, 24) || "Unknown";
}

function normalizeTokenList(raw, allowedList) {
  if (raw === undefined || raw === null) return "";
  const text = String(raw).trim().toLowerCase();
  if (!text) return "";
  if (text === "none") return "none";
  const tokens = new Set(text.split(/[+,]/).map((s) => s.trim()).filter(Boolean));
  const matched = allowedList.filter((item) => tokens.has(item));
  if (matched.length > 0) return matched.join("+");
  return tokens.has("none") ? "none" : "";
}

function normalizeOptionalSignals(data) {
  const signals = {};

  if (data.runMode !== undefined) {
    const rm = String(data.runMode || "").trim().toLowerCase();
    if (ALLOWED_RUN_MODES.has(rm)) signals.rm = rm;
  }

  if (data.psVersion !== undefined) {
    const ps = String(data.psVersion || "").trim();
    if (/^\d+\.\d+$/.test(ps) && ps.length <= 10) signals.ps = ps;
  }

  if (data.assets !== undefined) {
    const as = normalizeTokenList(data.assets, ALLOWED_ASSETS);
    if (as) signals.as = as;
  }

  if (data.features !== undefined) {
    const ft = normalizeTokenList(data.features, ALLOWED_FEATURES);
    if (ft) signals.ft = ft;
  }

  if (data.providerMode !== undefined) {
    const pm = String(data.providerMode || "").trim().toLowerCase();
    if (pm === "advanced") signals.pm = "Advanced";
    else if (pm === "simple") signals.pm = "Simple";
  }

  if (data.favProvider !== undefined) {
    const fp = String(data.favProvider || "").trim().toLowerCase();
    if (ALLOWED_FAV_PROVIDERS.has(fp)) signals.fp = fp;
  }

  if (data.integrations !== undefined) {
    const ig = normalizeTokenList(data.integrations, ALLOWED_INTEGRATIONS);
    if (ig) signals.ig = ig;
  }

  if (data.deliveryMode !== undefined) {
    const dm = String(data.deliveryMode || "").trim().toLowerCase();
    if (ALLOWED_DELIVERY_MODES.has(dm)) signals.dm = dm;
  }

  if (data.primaryLang !== undefined) {
    const lg = String(data.primaryLang || "").trim().toLowerCase();
    if (ALLOWED_PRIMARY_LANGS.has(lg)) signals.lg = lg;
  }

  if (data.ratingSources !== undefined) {
    const rs = normalizeTokenList(data.ratingSources, ALLOWED_RATING_SOURCES);
    if (rs) signals.rs = rs;
  }

  if (data.parallelBucket !== undefined) {
    const pb = String(data.parallelBucket || "").trim();
    if (ALLOWED_PARALLEL_BUCKETS.has(pb)) signals.pb = pb;
  }

  if (data.firstSeenMonth !== undefined) {
    const fs = String(data.firstSeenMonth || "").trim();
    if (/^\d{4}-\d{2}$/.test(fs)) signals.fs = fs;
  }

  return signals;
}

async function checkNewInstanceBurst(request, nowMs = Date.now()) {
  const clientIp =
    request.headers.get("CF-Connecting-IP") ||
    (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim();

  if (!clientIp) return false;

  const keyBytes = await sha256Bytes(`${getEphemeralSalt()}:${clientIp}`);
  const bucketKey = toHex(keyBytes).slice(0, 24);
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;

  if (burstTracker.size >= MAX_TRACKED_KEYS && !burstTracker.has(bucketKey)) {
    for (const [k, timestamps] of burstTracker.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) burstTracker.delete(k);
      else burstTracker.set(k, fresh);
    }
    if (burstTracker.size >= MAX_TRACKED_KEYS) {
      const oldestKey = burstTracker.keys().next().value;
      if (oldestKey) burstTracker.delete(oldestKey);
    }
  }

  const existingTimestamps = (burstTracker.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (existingTimestamps.length >= MAX_NEW_PER_WINDOW) {
    burstTracker.set(bucketKey, existingTimestamps);
    return true;
  }

  existingTimestamps.push(nowMs);
  burstTracker.set(bucketKey, existingTimestamps);
  return false;
}

function getISOWeekKey(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function getLastNWeeks(count, nowMs = Date.now()) {
  const weeks = [];
  const d = new Date(nowMs);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (dayNum - 1));
  d.setUTCHours(12, 0, 0, 0);

  for (let i = count - 1; i >= 0; i -= 1) {
    const wkDate = new Date(d.getTime() - i * 7 * 86400000);
    weeks.push(getISOWeekKey(wkDate));
  }
  return weeks;
}

function parseTimestamp(val) {
  if (!val) return null;
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) ? ms : null;
}

function classifyActivityBucket(lastSeenMs, nowMs) {
  if (lastSeenMs === null) return "unknown";
  const ageMs = Math.max(0, nowMs - lastSeenMs);
  const dayMs = 86400000;
  if (ageMs <= 7 * dayMs) return "7d";
  if (ageMs <= 30 * dayMs) return "30d";
  if (ageMs <= 90 * dayMs) return "90d";
  return "older";
}

function incrementCounter(map, key, amount = 1) {
  if (!key) return;
  map[key] = (map[key] || 0) + amount;
}

function sortedCountObj(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([, a], [, b]) => b - a));
}

export async function buildStatsPayload(env, { bypassCache = false, nowMs = Date.now() } = {}) {
  const defaultCache = typeof caches !== "undefined" && caches.default ? caches.default : null;

  if (defaultCache && !bypassCache) {
    try {
      const cachedResp = await defaultCache.match(STATS_CACHE_URL);
      if (cachedResp) {
        const cachedData = await cachedResp.json();
        cachedData.summary.cached = true;
        return cachedData;
      }
    } catch {}
  }

  const bucketMap = new Map();
  const weekKeys = getLastNWeeks(16, nowMs);
  const weeklyMap = new Map(weekKeys.map((week) => [week, { week, active: 0, newInstalls: 0 }]));

  let total = 0;
  let active7d = 0;
  let active30d = 0;
  let active90d = 0;
  let verified = 0;
  let withLastSeen = 0;

  let featureReportedCount = 0;
  const featureDims = {
    runMode: { reported: 0, counts: {} },
    psVersion: { reported: 0, counts: {} },
    assets: { reported: 0, counts: {} },
    features: { reported: 0, counts: {} },
    providerMode: { reported: 0, counts: {} },
    favProvider: { reported: 0, counts: {} },
    integrations: { reported: 0, counts: {} },
    deliveryMode: { reported: 0, counts: {} },
    primaryLang: { reported: 0, counts: {} },
    ratingSources: { reported: 0, counts: {} },
    parallelBucket: { reported: 0, counts: {} }
  };

  let cursor = null;
  let isComplete = false;

  while (!isComplete) {
    const kvList = await env.TELEMETRY_KV.list({ prefix: "inst:", cursor });

    for (const key of kvList.keys) {
      const m = key.metadata;
      if (!m) continue;

      total += 1;
      const v = normalizeVersion(m.v);
      const o = normalizeOs(m.o);
      const d = normalizeDistribution(m.d);
      const a = normalizeArchitecture(m.a);
      const t = normalizeTarget(m.t);
      const c = normalizeCountry(m.c);
      const rm = m.rm && ALLOWED_RUN_MODES.has(String(m.rm).toLowerCase()) ? String(m.rm).toLowerCase() : "";

      const pings = Number(m.pings) >= 1 ? Number(m.pings) : 1;
      const ver = pings >= 2 ? 1 : 0;
      if (ver === 1) verified += 1;

      const lastSeenMs = parseTimestamp(m.lastSeen);
      const firstSeenMs = parseTimestamp(m.firstSeen) ?? lastSeenMs;
      const ab = classifyActivityBucket(lastSeenMs, nowMs);

      if (ab !== "unknown") withLastSeen += 1;
      if (ab === "7d") {
        active7d += 1;
        active30d += 1;
        active90d += 1;
      } else if (ab === "30d") {
        active30d += 1;
        active90d += 1;
      } else if (ab === "90d") {
        active90d += 1;
      }

      if (lastSeenMs !== null) {
        const activeWeek = getISOWeekKey(new Date(lastSeenMs));
        const wkBucket = weeklyMap.get(activeWeek);
        if (wkBucket) wkBucket.active += 1;
      }
      if (firstSeenMs !== null) {
        const firstWeek = getISOWeekKey(new Date(firstSeenMs));
        const wkBucket = weeklyMap.get(firstWeek);
        if (wkBucket) wkBucket.newInstalls += 1;
      }

      const bucketKey = `${v}|${o}|${d}|${a}|${t}|${c}|${rm}|${ab}|${ver}`;
      const existingBucket = bucketMap.get(bucketKey);
      if (existingBucket) {
        existingBucket.n += 1;
      } else {
        bucketMap.set(bucketKey, { v, o, d, a, t, c, rm, ab, ver, n: 1 });
      }

      let hasAnyFeatureSignal = false;
      if (rm) {
        hasAnyFeatureSignal = true;
        featureDims.runMode.reported += 1;
        incrementCounter(featureDims.runMode.counts, rm);
      }
      if (m.ps && /^\d+\.\d+$/.test(String(m.ps))) {
        hasAnyFeatureSignal = true;
        featureDims.psVersion.reported += 1;
        incrementCounter(featureDims.psVersion.counts, String(m.ps));
      }
      if (m.as) {
        const normAs = normalizeTokenList(m.as, ALLOWED_ASSETS);
        if (normAs) {
          hasAnyFeatureSignal = true;
          featureDims.assets.reported += 1;
          for (const tok of normAs.split("+")) incrementCounter(featureDims.assets.counts, tok);
        }
      }
      if (m.ft) {
        const normFt = normalizeTokenList(m.ft, ALLOWED_FEATURES);
        if (normFt) {
          hasAnyFeatureSignal = true;
          featureDims.features.reported += 1;
          for (const tok of normFt.split("+")) incrementCounter(featureDims.features.counts, tok);
        }
      }
      if (m.pm === "Simple" || m.pm === "Advanced") {
        hasAnyFeatureSignal = true;
        featureDims.providerMode.reported += 1;
        incrementCounter(featureDims.providerMode.counts, m.pm);
      }
      if (m.fp && ALLOWED_FAV_PROVIDERS.has(String(m.fp).toLowerCase())) {
        hasAnyFeatureSignal = true;
        featureDims.favProvider.reported += 1;
        incrementCounter(featureDims.favProvider.counts, String(m.fp).toLowerCase());
      }
      if (m.ig) {
        const normIg = normalizeTokenList(m.ig, ALLOWED_INTEGRATIONS);
        if (normIg) {
          hasAnyFeatureSignal = true;
          featureDims.integrations.reported += 1;
          for (const tok of normIg.split("+")) incrementCounter(featureDims.integrations.counts, tok);
        }
      }
      if (m.dm && ALLOWED_DELIVERY_MODES.has(String(m.dm).toLowerCase())) {
        hasAnyFeatureSignal = true;
        featureDims.deliveryMode.reported += 1;
        incrementCounter(featureDims.deliveryMode.counts, String(m.dm).toLowerCase());
      }
      if (m.lg && ALLOWED_PRIMARY_LANGS.has(String(m.lg).toLowerCase())) {
        hasAnyFeatureSignal = true;
        featureDims.primaryLang.reported += 1;
        incrementCounter(featureDims.primaryLang.counts, String(m.lg).toLowerCase());
      }
      if (m.rs) {
        const normRs = normalizeTokenList(m.rs, ALLOWED_RATING_SOURCES);
        if (normRs) {
          hasAnyFeatureSignal = true;
          featureDims.ratingSources.reported += 1;
          for (const tok of normRs.split("+")) incrementCounter(featureDims.ratingSources.counts, tok);
        }
      }
      if (m.pb && ALLOWED_PARALLEL_BUCKETS.has(String(m.pb))) {
        hasAnyFeatureSignal = true;
        featureDims.parallelBucket.reported += 1;
        incrementCounter(featureDims.parallelBucket.counts, String(m.pb));
      }
      if (hasAnyFeatureSignal) featureReportedCount += 1;
    }

    isComplete = kvList.list_complete;
    cursor = kvList.cursor;
  }

  const buckets = Array.from(bucketMap.values()).sort((x, y) => y.n - x.n);
  const featureAdoption = {
    reportedCount: featureReportedCount,
    runMode: { reported: featureDims.runMode.reported, counts: sortedCountObj(featureDims.runMode.counts) },
    psVersion: { reported: featureDims.psVersion.reported, counts: sortedCountObj(featureDims.psVersion.counts) },
    assets: { reported: featureDims.assets.reported, counts: sortedCountObj(featureDims.assets.counts) },
    features: { reported: featureDims.features.reported, counts: sortedCountObj(featureDims.features.counts) },
    providerMode: { reported: featureDims.providerMode.reported, counts: sortedCountObj(featureDims.providerMode.counts) },
    favProvider: { reported: featureDims.favProvider.reported, counts: sortedCountObj(featureDims.favProvider.counts) },
    integrations: { reported: featureDims.integrations.reported, counts: sortedCountObj(featureDims.integrations.counts) },
    deliveryMode: { reported: featureDims.deliveryMode.reported, counts: sortedCountObj(featureDims.deliveryMode.counts) },
    primaryLang: { reported: featureDims.primaryLang.reported, counts: sortedCountObj(featureDims.primaryLang.counts) },
    ratingSources: { reported: featureDims.ratingSources.reported, counts: sortedCountObj(featureDims.ratingSources.counts) },
    parallelBucket: { reported: featureDims.parallelBucket.reported, counts: sortedCountObj(featureDims.parallelBucket.counts) }
  };

  const payload = {
    summary: {
      total,
      active7d,
      active30d,
      active90d,
      verified,
      withLastSeen,
      generatedAt: new Date(nowMs).toISOString(),
      cached: false
    },
    buckets,
    weeklyTimeline: Array.from(weeklyMap.values()),
    featureAdoption
  };

  if (defaultCache) {
    try {
      const cacheResp = new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${STATS_CACHE_TTL_SECONDS}`
        }
      });
      await defaultCache.put(STATS_CACHE_URL, cacheResp);
    } catch {}
  }

  return payload;
}

function escapeHtmlText(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForInlineScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function metadataFieldsEqual(existing, next) {
  const keys = ["v", "o", "d", "a", "t", "c", "rm", "ps", "as", "ft", "pm", "fp", "ig", "dm", "lg", "rs", "pb", "fs"];
  for (const key of keys) {
    if ((existing?.[key] || "") !== (next?.[key] || "")) {
      return false;
    }
  }
  return true;
}

async function handleTelemetryPost(request, env) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ status: "payload_too_large" }), {
      status: 413,
      headers: { "Content-Type": "application/json" }
    });
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ status: "payload_too_large" }), {
      status: 413,
      headers: { "Content-Type": "application/json" }
    });
  }

  let data;
  try {
    data = JSON.parse(rawBody);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return new Response("Bad Request", { status: 400 });
  }

  const rawId = String(data.InstanceId || "").trim();
  const rawVersion = String(data.appVersion || "").trim();

  if (!/^[a-zA-Z0-9-]{8,64}$/.test(rawId)) {
    return new Response("Bad Request", { status: 400 });
  }
  if (!/^\d+\.\d+(?:\.\d+)?(?:[+-][a-zA-Z0-9.-]{1,16})?$/.test(rawVersion) || rawVersion.length > 24) {
    return new Response("Bad Request", { status: 400 });
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const kvKey = `inst:${rawId}`;

  let existingMeta = null;
  if (env.TELEMETRY_KV) {
    try {
      const existing = await env.TELEMETRY_KV.getWithMetadata(kvKey);
      if (existing && existing.metadata) {
        existingMeta = existing.metadata;
      }
    } catch {}
  }

  if (!existingMeta) {
    const rateLimited = await checkNewInstanceBurst(request, nowMs);
    if (rateLimited) {
      return new Response(JSON.stringify({ status: "rate_limited" }), {
        status: 429,
        headers: { "Content-Type": "application/json" }
      });
    }
  }

  const optionalSignals = normalizeOptionalSignals(data);
  const firstSeen = existingMeta?.firstSeen || existingMeta?.lastSeen || nowIso;
  const firstSeenMonth = optionalSignals.fs || existingMeta?.fs || firstSeen.slice(0, 7);

  const nextMetadata = {
    v: normalizeVersion(rawVersion),
    o: normalizeOs(data.os),
    d: normalizeDistribution(data.distribution),
    a: normalizeArchitecture(data.architecture),
    t: normalizeTarget(data.target),
    c: normalizeCountry(request.cf && request.cf.country),
    lastSeen: nowIso,
    firstSeen,
    pings: (Number(existingMeta?.pings) || 0) + 1
  };

  for (const [k, val] of Object.entries(optionalSignals)) {
    nextMetadata[k] = val;
  }
  if (/^\d{4}-\d{2}$/.test(firstSeenMonth)) {
    nextMetadata.fs = firstSeenMonth;
  }

  if (existingMeta) {
    const lastSeenMs = parseTimestamp(existingMeta.lastSeen);
    const isFresh = lastSeenMs !== null && nowMs - lastSeenMs < DEDUPE_WINDOW_MS;
    if (isFresh && metadataFieldsEqual(existingMeta, nextMetadata)) {
      return new Response(JSON.stringify({ status: "success", deduplicated: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  }

  if (env.TELEMETRY_KV) {
    await env.TELEMETRY_KV.put(kvKey, "", { metadata: nextMetadata });
  }

  return new Response(JSON.stringify({ status: "success" }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const password = env.DASHBOARD_PASSWORD || DEFAULT_PASSWORD;

    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }

    if (request.method === "POST" && url.pathname === "/login") {
      if (!password) {
        return new Response("Dashboard disabled. Configure DASHBOARD_PASSWORD in Worker secrets.", {
          status: 503,
          headers: getSecurityHeaders()
        });
      }

      let submittedPassword = "";
      try {
        const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
        if (contentType.includes("application/json")) {
          const body = await request.json();
          submittedPassword = String(body?.password || "");
        } else {
          const form = await request.formData();
          submittedPassword = String(form.get("password") || "");
        }
      } catch {
        submittedPassword = "";
      }

      if (await timingSafeEqualStrings(submittedPassword, password)) {
        const token = await createSessionToken(password);
        return new Response(null, {
          status: 302,
          headers: getSecurityHeaders({
            Location: "/",
            "Set-Cookie": buildCookieHeader(token, url)
          })
        });
      }

      return new Response(renderLoginPage("Invalid password."), {
        status: 401,
        headers: getSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" })
      });
    }

    if (request.method === "POST" && url.pathname === "/logout") {
      return new Response(null, {
        status: 302,
        headers: getSecurityHeaders({
          Location: "/",
          "Set-Cookie": buildCookieHeader("", url, 0)
        })
      });
    }

    if (request.method === "GET" && url.pathname === "/api/stats") {
      if (!password) {
        return new Response(JSON.stringify({ error: "Dashboard disabled." }), {
          status: 503,
          headers: getSecurityHeaders({ "Content-Type": "application/json" })
        });
      }

      if (!(await isAuthenticated(request, password))) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: getSecurityHeaders({ "Content-Type": "application/json" })
        });
      }

      if (!env.TELEMETRY_KV) {
        return new Response(JSON.stringify({ error: "TELEMETRY_KV namespace not bound." }), {
          status: 500,
          headers: getSecurityHeaders({ "Content-Type": "application/json" })
        });
      }

      const bypassCache = url.searchParams.get("refresh") === "1";
      const stats = await buildStatsPayload(env, { bypassCache });
      return new Response(JSON.stringify(stats), {
        status: 200,
        headers: getSecurityHeaders({ "Content-Type": "application/json" })
      });
    }

    if (request.method === "GET" && url.pathname === "/") {
      if (!password) {
        return new Response("Dashboard disabled. Configure DASHBOARD_PASSWORD in Worker secrets.", {
          status: 503,
          headers: getSecurityHeaders()
        });
      }

      const queryPass = url.searchParams.get("pass");
      if (queryPass !== null) {
        if (await timingSafeEqualStrings(queryPass, password)) {
          const token = await createSessionToken(password);
          return new Response(null, {
            status: 302,
            headers: getSecurityHeaders({
              Location: "/",
              "Set-Cookie": buildCookieHeader(token, url)
            })
          });
        }
        return new Response(renderLoginPage("Invalid password."), {
          status: 401,
          headers: getSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" })
        });
      }

      if (!(await isAuthenticated(request, password))) {
        return new Response(renderLoginPage(""), {
          status: 200,
          headers: getSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" })
        });
      }

      if (!env.TELEMETRY_KV) {
        return new Response("TELEMETRY_KV namespace not bound.", {
          status: 500,
          headers: getSecurityHeaders()
        });
      }

      const bypassCache = url.searchParams.get("refresh") === "1";
      const stats = await buildStatsPayload(env, { bypassCache });
      return new Response(renderDashboard(stats), {
        status: 200,
        headers: getSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" })
      });
    }

    if (request.method === "POST" && url.pathname === "/") {
      return handleTelemetryPost(request, env);
    }

    return new Response("Method Not Allowed", { status: 405, headers: getSecurityHeaders() });
  }
};

function renderLoginPage(errorMessage) {
  const errorBlock = errorMessage
    ? `<p class="error-msg" role="alert">${escapeHtmlText(errorMessage)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#101010">
  <meta name="referrer" content="no-referrer">
  <title>Posterizarr Telemetry · Sign In</title>
  <style>
    :root { color-scheme: dark; --ink: #101010; --surface: #181818; --raised: #202020; --line: #303030; --text: #f2f2f2; --muted: #a7a7a7; --orange: #ff880d; --orange-soft: #ffb36d; --danger: #ff6b6b; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--ink); color: var(--text); font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .card { width: min(420px, 100%); padding: 28px; border: 1px solid var(--line); border-top: 2px solid var(--orange); border-radius: 6px; background: var(--surface); }
    .eyebrow { margin: 0 0 8px; color: var(--orange-soft); font-size: 11px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 0 0 8px; font-size: 24px; font-weight: 650; letter-spacing: -.02em; }
    .desc { margin: 0 0 20px; color: var(--muted); font-size: 14px; line-height: 1.5; }
    label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 12px; font-weight: 600; }
    input[type="password"] { width: 100%; padding: 11px 12px; border: 1px solid var(--line); border-radius: 4px; background: var(--raised); color: var(--text); font-size: 14px; outline: none; }
    input[type="password"]:focus { border-color: var(--orange); }
    button { width: 100%; margin-top: 14px; padding: 11px 16px; border: 0; border-radius: 4px; background: var(--orange); color: #101010; font-size: 14px; font-weight: 700; cursor: pointer; }
    button:hover { background: var(--orange-soft); }
    .error-msg { margin: 0 0 14px; padding: 10px 12px; border: 1px solid #6b2929; border-radius: 4px; background: #291616; color: var(--danger); font-size: 13px; }
  </style>
</head>
<body>
  <main class="card">
    <p class="eyebrow">POSTERIZARR / TELEMETRY</p>
    <h1>Dashboard Sign In</h1>
    <p class="desc">Enter the configured worker password to view aggregated anonymous telemetry.</p>
    ${errorBlock}
    <form method="POST" action="/login">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      <button type="submit">Unlock Dashboard</button>
    </form>
  </main>
</body>
</html>`;
}

function renderDashboard(stats) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#101010">
  <meta name="referrer" content="no-referrer">
  <title>Posterizarr Telemetry</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
  <script type="text/javascript" src="https://www.gstatic.com/charts/loader.js"></script>
  <style>
    :root {
      color-scheme: dark;
      --ink: #101010;
      --surface: #181818;
      --raised: #202020;
      --line: #303030;
      --text: #f2f2f2;
      --muted: #a7a7a7;
      --subtle: #777;
      --orange: #ff880d;
      --orange-soft: #ffb36d;
      --rust: #b24c0c;
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: var(--ink); color: var(--text); font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .container { width: min(1240px, 100% - 40px); margin: 0 auto; padding: 36px 0 64px; }
    .page-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; padding-bottom: 22px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
    .eyebrow { margin: 0 0 8px; color: var(--orange-soft); font-size: 11px; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 0; color: var(--text); font-size: clamp(28px, 3.6vw, 40px); font-weight: 650; letter-spacing: -.035em; line-height: 1.08; }
    .intro { max-width: 640px; margin: 10px 0 0; color: var(--muted); font-size: 14px; line-height: 1.55; }
    .header-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
    .header-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
    .privacy-badge { padding: 7px 11px; border: 1px solid #4d321c; border-radius: 4px; background: #21180f; color: var(--orange-soft); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
    .updated-pill { color: var(--muted); font-size: 12px; }
    .btn { padding: 7px 12px; border: 1px solid var(--line); border-radius: 4px; background: var(--raised); color: var(--text); font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn:hover { border-color: var(--orange); color: var(--orange-soft); }
    .btn-primary { border-color: #6b3b13; background: #2a1a0d; color: var(--orange-soft); }
    .btn-primary:hover { background: #382210; }
    .action-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .action-row form { margin: 0; }

    .filter-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin: 18px 0 0; padding: 12px 14px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); }
    .filter-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pill-group { display: inline-flex; border: 1px solid var(--line); border-radius: 4px; overflow: hidden; background: var(--raised); }
    .pill-btn { padding: 6px 10px; border: 0; border-right: 1px solid var(--line); background: transparent; color: var(--muted); font-size: 12px; font-weight: 600; cursor: pointer; }
    .pill-btn:last-child { border-right: 0; }
    .pill-btn.active { background: var(--orange); color: #101010; }
    .filter-select { padding: 6px 9px; border: 1px solid var(--line); border-radius: 4px; background: var(--raised); color: var(--text); font-size: 12px; }
    .toggle-label { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; border: 1px solid var(--line); border-radius: 4px; background: var(--raised); color: var(--muted); font-size: 12px; cursor: pointer; user-select: none; }
    .toggle-label input { accent-color: var(--orange); }
    .chips-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border: 1px solid #4d321c; border-radius: 999px; background: #21180f; color: var(--orange-soft); font-size: 11px; font-weight: 600; cursor: pointer; }
    .chip span { opacity: .8; }

    .metric-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 18px 0; }
    .metric { min-width: 0; padding: 16px 17px; border: 1px solid var(--line); border-top: 2px solid var(--orange); border-radius: 4px; background: var(--surface); }
    .metric-label { display: block; color: var(--muted); font-size: 12px; }
    .metric-value { display: block; overflow: hidden; margin-top: 7px; color: var(--text); font-size: 22px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
    .metric-note { display: block; margin-top: 5px; color: var(--subtle); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .analytics-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .panel { min-width: 0; padding: 18px 20px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); }
    .panel-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
    .panel-heading h2 { margin: 0; color: var(--text); font-size: 16px; font-weight: 600; }
    .panel-heading .eyebrow { margin: 0 0 3px; color: var(--muted); font-size: 10px; }
    .chart-frame { position: relative; height: 220px; }

    .section-block { margin-top: 22px; }
    .section-header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
    .section-header h2 { margin: 0; font-size: 17px; font-weight: 600; }
    .section-sub { color: var(--muted); font-size: 12px; }
    .feature-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
    .feature-note { padding: 18px 20px; border: 1px dashed #3f3f3f; border-radius: 4px; background: var(--surface); color: var(--muted); font-size: 13px; }
    .panel-sub { margin: 3px 0 0; color: var(--muted); font-size: 12px; }
    .meter-list { display: flex; flex-direction: column; gap: 10px; }
    .meter-row { display: flex; flex-direction: column; gap: 5px; }
    .meter-row.is-zero { opacity: .55; }
    .meter-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12.5px; }
    .meter-label { color: var(--text); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meter-val { color: var(--muted); font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .meter-track { width: 100%; height: 7px; border-radius: 999px; background: #262626; overflow: hidden; }
    .meter-fill { height: 100%; border-radius: 999px; background: var(--rust); }
    .meter-fill.is-top { background: var(--orange); }
    .meter-subhead { margin: 12px 0 6px; padding-top: 10px; border-top: 1px solid #262626; color: var(--muted); font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    .meter-subhead:first-child { margin-top: 0; padding-top: 0; border-top: 0; }

    .map-panel { margin-top: 16px; }
    .map-container { height: 340px; }

    .table-panel { margin-top: 16px; }
    .table-controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .search-input { padding: 6px 10px; border: 1px solid var(--line); border-radius: 4px; background: var(--raised); color: var(--text); font-size: 12px; min-width: 190px; }
    .table-scroll { overflow-x: auto; margin-top: 8px; }
    .data-table { width: 100%; min-width: 680px; border-collapse: collapse; }
    .data-table th, .data-table td { padding: 10px 11px; border-bottom: 1px solid var(--line); text-align: left; font-size: 13px; }
    .data-table th { color: var(--muted); font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; cursor: pointer; user-select: none; white-space: nowrap; }
    .data-table th:hover { color: var(--orange-soft); }
    .data-table td.num, .data-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .data-table tbody tr:hover { background: #ffffff08; }
    .table-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; color: var(--muted); font-size: 12px; flex-wrap: wrap; }
    .empty-state { margin: 18px 0 0; padding: 24px; border: 1px dashed #484848; color: var(--muted); text-align: center; }
    [hidden] { display: none !important; }

    @media (max-width: 1020px) {
      .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 960px) {
      .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 760px) {
      .container { width: min(100% - 24px, 600px); padding: 24px 0 44px; }
      .page-header { align-items: flex-start; flex-direction: column; }
      .header-actions { align-items: flex-start; }
      .header-meta { justify-content: flex-start; }
      .analytics-grid, .feature-grid { grid-template-columns: 1fr; }
      .chart-frame { height: 200px; }
      .map-container { height: 260px; }
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="page-header">
      <div>
        <p class="eyebrow">POSTERIZARR / TELEMETRY</p>
        <h1>Usage overview</h1>
        <p class="intro">Aggregated installation signals help guide development. No file paths, library names, server addresses, or API keys are part of this dashboard.</p>
      </div>
      <div class="header-actions">
        <div class="header-meta">
          <span class="updated-pill" id="updatedMeta"></span>
          <div class="privacy-badge">Anonymous · Opt-out</div>
        </div>
        <div class="action-row">
          <button type="button" class="btn btn-primary" id="refreshBtn">Refresh</button>
          <button type="button" class="btn" id="exportCsvBtn">Export CSV</button>
          <form method="POST" action="/logout"><button type="submit" class="btn">Sign out</button></form>
        </div>
      </div>
    </header>

    <section class="filter-bar" aria-label="Telemetry filters">
      <div class="filter-group">
        <div class="pill-group" role="group" aria-label="Activity timeframe">
          <button type="button" class="pill-btn active" data-tf="all">All time</button>
          <button type="button" class="pill-btn" data-tf="90d">Active 90d</button>
          <button type="button" class="pill-btn" data-tf="30d">Active 30d</button>
          <button type="button" class="pill-btn" data-tf="7d">Active 7d</button>
        </div>
        <select class="filter-select" id="filterVersion" aria-label="Filter by version"></select>
        <select class="filter-select" id="filterOS" aria-label="Filter by operating system"></select>
        <select class="filter-select" id="filterTarget" aria-label="Filter by media server"></select>
        <select class="filter-select" id="filterCountry" aria-label="Filter by country"></select>
      </div>
      <div class="filter-group">
        <label class="toggle-label"><input type="checkbox" id="verifiedOnly"> Verified only (pings ≥ 2)</label>
        <button type="button" class="btn" id="clearFiltersBtn" hidden>Clear filters</button>
      </div>
    </section>
    <div class="chips-row" id="activeChips" hidden></div>

    <section class="metric-grid" aria-label="Telemetry summary">
      <article class="metric"><span class="metric-label">Unique installations</span><strong class="metric-value" id="totalCount">0</strong><span class="metric-note" id="totalNote">Deduplicated by random instance ID</span></article>
      <article class="metric"><span class="metric-label">Active (30d)</span><strong class="metric-value" id="active30Count">0</strong><span class="metric-note" id="active30Note">Reported within 30 days</span></article>
      <article class="metric"><span class="metric-label">Leading version</span><strong class="metric-value" id="topVersion">—</strong><span class="metric-note" id="topVersionNote">Top version in current view</span></article>
      <article class="metric"><span class="metric-label">Leading platform</span><strong class="metric-value" id="topOS">—</strong><span class="metric-note" id="topOSNote">Runtime environment</span></article>
      <article class="metric"><span class="metric-label">Leading media server</span><strong class="metric-value" id="topTarget">—</strong><span class="metric-note" id="topTargetNote">Configured target</span></article>
    </section>

    <p class="empty-state" id="emptyState" hidden>No telemetry records match the current filter.</p>

    <section class="analytics-grid" id="analyticsGrid" aria-label="Aggregated installation charts">
      <article class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">RELEASES</p><h2>App versions</h2></div>
          <div class="pill-group" role="group" aria-label="Version grouping">
            <button type="button" class="pill-btn active" data-vmode="exact">Exact</button>
            <button type="button" class="pill-btn" data-vmode="minor">Major.Minor</button>
          </div>
        </div>
        <div class="chart-frame"><canvas id="chartVersion"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><p class="eyebrow">TREND</p><h2>Activity &amp; adoption (16w)</h2></div></div>
        <div class="chart-frame"><canvas id="chartTimeline"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><p class="eyebrow">ENVIRONMENT</p><h2>Operating systems</h2></div></div>
        <div class="chart-frame"><canvas id="chartOS"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><p class="eyebrow">PLATFORM DETAILS</p><h2>System profiles</h2></div></div>
        <div class="chart-frame"><canvas id="chartPlatform"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><p class="eyebrow">MEDIA SERVERS</p><h2>Configured targets</h2></div></div>
        <div class="chart-frame"><canvas id="chartTarget"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><p class="eyebrow">REGIONS</p><h2>Country signals</h2></div></div>
        <div class="chart-frame"><canvas id="chartCountry"></canvas></div>
      </article>
    </section>

    <section class="section-block" id="featureSection">
      <div class="section-header">
        <div>
          <p class="eyebrow">PRODUCT SIGNALS</p>
          <h2>Feature &amp; runtime adoption</h2>
        </div>
        <span class="section-sub" id="featureReportedNote"></span>
      </div>
      <div class="feature-note" id="featureEmptyNote" hidden>Waiting for clients supporting extended anonymous product signals (run mode, PowerShell version, asset pipelines, overlays, providers).</div>
      <div class="feature-grid" id="featureGrid">
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">HOW IT RUNS</p><h2>Runtime</h2><p class="panel-sub">Launch mode &amp; PowerShell version</p></div></div>
          <div class="meter-list" id="metersRuntime"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">DELIVERY &amp; PERFORMANCE</p><h2>Workflow &amp; scale</h2><p class="panel-sub">Upload vs. Kometa folders &amp; job concurrency</p></div></div>
          <div class="meter-list" id="metersWorkflow"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">LOCALIZATION</p><h2>Artwork language</h2><p class="panel-sub">Primary poster language &amp; title preference</p></div></div>
          <div class="meter-list" id="metersLanguage"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">ARTWORK PIPELINES</p><h2>Enabled asset types</h2><p class="panel-sub">Multi-select per installation</p></div></div>
          <div class="meter-list" id="metersAssets"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">RENDERING &amp; OVERLAYS</p><h2>Visuals &amp; overlays</h2><p class="panel-sub">Active visual &amp; processing options</p></div></div>
          <div class="meter-list" id="metersVisuals"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">ECOSYSTEM MODULES</p><h2>Modules &amp; automation</h2><p class="panel-sub">Schedulers, cleanup, anime &amp; security</p></div></div>
          <div class="meter-list" id="metersModules"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">PROVIDERS</p><h2>Metadata providers</h2><p class="panel-sub">Primary source &amp; priority mode</p></div></div>
          <div class="meter-list" id="metersProviders"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">RATING SOURCES</p><h2>Dynamic overlay ratings</h2><p class="panel-sub">Among installations using Dynamic Overlays</p></div></div>
          <div class="meter-list" id="metersRatings"></div>
        </article>
        <article class="panel">
          <div class="panel-heading"><div><p class="eyebrow">INTEGRATIONS</p><h2>Notifications &amp; triggers</h2><p class="panel-sub">Enabled external webhooks</p></div></div>
          <div class="meter-list" id="metersIntegrations"></div>
        </article>
      </div>
    </section>

    <section class="panel map-panel" id="mapPanel">
      <div class="panel-heading"><div><p class="eyebrow">GLOBAL REACH</p><h2>Reported countries</h2></div></div>
      <div class="map-container"><div id="regions_div" style="width: 100%; height: 100%;"></div></div>
    </section>

    <section class="panel table-panel" id="tablePanel">
      <div class="panel-heading" style="flex-wrap: wrap;">
        <div><p class="eyebrow">DETAILS</p><h2>Aggregated records</h2></div>
        <div class="table-controls">
          <input type="search" class="search-input" id="tableSearch" placeholder="Search version, OS, target, country...">
          <label class="toggle-label"><input type="checkbox" id="hideSingles"> Hide count = 1</label>
          <select class="filter-select" id="pageSizeSelect" aria-label="Rows per page">
            <option value="50">50 rows</option>
            <option value="100">100 rows</option>
            <option value="all">All rows</option>
          </select>
        </div>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th data-sort="v">Version</th>
              <th data-sort="o">OS</th>
              <th data-sort="d">Distribution</th>
              <th data-sort="a">Architecture</th>
              <th data-sort="t">Target</th>
              <th data-sort="c">Country</th>
              <th data-sort="n" class="num">Count</th>
              <th data-sort="share" class="num">Share</th>
            </tr>
          </thead>
          <tbody id="dataTableBody"></tbody>
        </table>
      </div>
      <div class="table-footer">
        <span id="tableInfo"></span>
        <div class="action-row">
          <button type="button" class="btn" id="prevPageBtn">Previous</button>
          <button type="button" class="btn" id="nextPageBtn">Next</button>
        </div>
      </div>
    </section>
  </main>

  <script>
    let STATS = ${safeJsonForInlineScript(stats)};
    const charts = {};
    let geoChartReady = false;
    let resizeTimer = null;

    const state = {
      timeframe: 'all',
      version: '',
      os: '',
      target: '',
      country: '',
      verifiedOnly: false,
      versionMode: 'exact',
      search: '',
      hideSingles: false,
      pageSize: '50',
      page: 1,
      sortBy: 'n',
      sortDir: 'desc'
    };

    const escapeHtml = (value) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const regionNames = (() => {
      try {
        return new Intl.DisplayNames(['en'], { type: 'region' });
      } catch {
        return null;
      }
    })();

    const getCountryName = (code) => {
      if (!code || String(code).toLowerCase() === 'unknown') return 'Unknown';
      try {
        return (regionNames && regionNames.of(String(code).toUpperCase())) || code;
      } catch {
        return code;
      }
    };

    const majorGroup = (version) => {
      const m = String(version || '').match(/^(\\d+)\\./);
      return m ? m[1] + '.x' : 'Other';
    };

    const minorGroup = (version) => {
      const m = String(version || '').match(/^(\\d+\\.\\d+)/);
      return m ? m[1] + '.x' : String(version || 'Unknown');
    };

    const matchesTimeframe = (ab, tf) => {
      if (tf === 'all') return true;
      if (tf === '7d') return ab === '7d';
      if (tf === '30d') return ab === '7d' || ab === '30d';
      if (tf === '90d') return ab === '7d' || ab === '30d' || ab === '90d';
      return true;
    };

    function getFilteredBuckets() {
      return (STATS.buckets || []).filter((b) => {
        if (!matchesTimeframe(b.ab, state.timeframe)) return false;
        if (state.verifiedOnly && b.ver !== 1) return false;
        if (state.version) {
          if (state.version.startsWith('major:')) {
            if (majorGroup(b.v) !== state.version.slice(6)) return false;
          } else if (state.version.startsWith('minor:')) {
            if (minorGroup(b.v) !== state.version.slice(6)) return false;
          } else if (b.v !== state.version) {
            return false;
          }
        }
        if (state.os && b.o !== state.os) return false;
        if (state.target) {
          const parts = String(b.t || '').split('+');
          if (b.t !== state.target && !parts.includes(state.target)) return false;
        }
        if (state.country && b.c !== state.country) return false;
        return true;
      });
    }

    function aggregateField(buckets, getter) {
      const map = {};
      for (const b of buckets) {
        const key = getter(b) || 'Unknown';
        map[key] = (map[key] || 0) + b.n;
      }
      return Object.entries(map).sort((a, b) => b[1] - a[1]);
    }

    function aggregateTargets(buckets) {
      const map = {};
      for (const b of buckets) {
        const parts = String(b.t || 'Unknown').split('+');
        for (const p of parts) {
          map[p] = (map[p] || 0) + b.n;
        }
      }
      return Object.entries(map).sort((a, b) => b[1] - a[1]);
    }

    function withOtherTail(entries, limit) {
      if (entries.length <= limit) return entries;
      const head = entries.slice(0, limit);
      const otherSum = entries.slice(limit).reduce((acc, [, n]) => acc + n, 0);
      if (otherSum > 0) head.push(['Other', otherSum]);
      return head;
    }

    function fmtPct(count, denom) {
      if (!denom) return '0%';
      const pct = (count / denom) * 100;
      return (pct >= 10 ? pct.toFixed(1) : pct.toFixed(1)) + '%';
    }

    function renderFilterOptions() {
      const buckets = STATS.buckets || [];
      const versionCounts = {};
      const majorCounts = {};
      const osSet = new Set();
      const targetSet = new Set();
      const countryCounts = {};

      for (const b of buckets) {
        versionCounts[b.v] = (versionCounts[b.v] || 0) + b.n;
        const maj = majorGroup(b.v);
        majorCounts[maj] = (majorCounts[maj] || 0) + b.n;
        osSet.add(b.o);
        for (const t of String(b.t || 'Unknown').split('+')) targetSet.add(t);
        countryCounts[b.c] = (countryCounts[b.c] || 0) + b.n;
      }

      const vSel = document.getElementById('filterVersion');
      const vHtml = ['<option value="">All versions</option>'];
      Object.entries(majorCounts).sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true })).forEach(([maj, cnt]) => {
        vHtml.push('<option value="major:' + escapeHtml(maj) + '">' + escapeHtml(maj) + ' (' + cnt.toLocaleString() + ')</option>');
      });
      Object.entries(versionCounts).sort((a, b) => b[1] - a[1]).slice(0, 40).forEach(([ver, cnt]) => {
        vHtml.push('<option value="' + escapeHtml(ver) + '">' + escapeHtml(ver) + ' (' + cnt.toLocaleString() + ')</option>');
      });
      vSel.innerHTML = vHtml.join('');
      vSel.value = state.version;

      const osSel = document.getElementById('filterOS');
      osSel.innerHTML = '<option value="">All OS</option>' +
        Array.from(osSet).sort().map((o) => '<option value="' + escapeHtml(o) + '">' + escapeHtml(o) + '</option>').join('');
      osSel.value = state.os;

      const tSel = document.getElementById('filterTarget');
      tSel.innerHTML = '<option value="">All targets</option>' +
        Array.from(targetSet).sort().map((t) => '<option value="' + escapeHtml(t) + '">' + escapeHtml(t) + '</option>').join('');
      tSel.value = state.target;

      const cSel = document.getElementById('filterCountry');
      cSel.innerHTML = '<option value="">All countries</option>' +
        Object.entries(countryCounts).sort((a, b) => b[1] - a[1]).map(([code, cnt]) =>
          '<option value="' + escapeHtml(code) + '">' + escapeHtml(getCountryName(code)) + ' (' + cnt + ')</option>'
        ).join('');
      cSel.value = state.country;
    }

    function renderActiveChips() {
      const chips = [];
      if (state.timeframe !== 'all') chips.push({ key: 'timeframe', label: 'Window: ' + state.timeframe });
      if (state.version) chips.push({ key: 'version', label: 'Version: ' + state.version.replace(/^(major|minor):/, '') });
      if (state.os) chips.push({ key: 'os', label: 'OS: ' + state.os });
      if (state.target) chips.push({ key: 'target', label: 'Target: ' + state.target });
      if (state.country) chips.push({ key: 'country', label: 'Country: ' + getCountryName(state.country) });
      if (state.verifiedOnly) chips.push({ key: 'verifiedOnly', label: 'Verified (pings ≥ 2)' });

      const row = document.getElementById('activeChips');
      document.getElementById('clearFiltersBtn').hidden = chips.length === 0;
      if (chips.length === 0) {
        row.hidden = true;
        row.innerHTML = '';
        return;
      }
      row.hidden = false;
      row.innerHTML = chips.map((ch) =>
        '<button type="button" class="chip" data-clear="' + escapeHtml(ch.key) + '">' + escapeHtml(ch.label) + ' <span>×</span></button>'
      ).join('');
    }

    function drawBarChart(canvasId, entries, totalDenom, onBarClick, rawKeys) {
      if (typeof Chart === 'undefined') return;
      if (charts[canvasId]) {
        charts[canvasId].destroy();
      }
      const el = document.getElementById(canvasId);
      if (!el) return;

      charts[canvasId] = new Chart(el, {
        type: 'bar',
        data: {
          labels: entries.map(([label]) => label),
          datasets: [{
            label: 'Installations',
            data: entries.map(([, count]) => count),
            backgroundColor: entries.map(([label], idx) => {
              if (label === 'Other') return '#4b4b4b';
              return idx === 0 ? '#ff880d' : '#b24c0c';
            }),
            borderRadius: 3,
            borderSkipped: false,
            maxBarThickness: 22
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: 'y',
          animation: false,
          onClick: onBarClick ? (_, elements) => {
            if (!elements || !elements.length) return;
            const idx = elements[0].index;
            const key = rawKeys ? rawKeys[idx] : entries[idx]?.[0];
            if (key && key !== 'Other') onBarClick(key);
          } : undefined,
          plugins: {
            legend: { display: false },
            tooltip: {
              mode: 'nearest',
              intersect: true,
              callbacks: {
                label: (ctx) => {
                  const val = ctx.parsed.x || 0;
                  return ' ' + val.toLocaleString() + ' (' + fmtPct(val, totalDenom) + ')';
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, grid: { color: '#303030' }, border: { display: false }, ticks: { color: '#a7a7a7', precision: 0, maxTicksLimit: 5 } },
            y: { grid: { display: false }, border: { display: false }, ticks: { color: '#d8d8d8', autoSkip: false } }
          }
        }
      });
    }

    function drawTimelineChart() {
      if (typeof Chart === 'undefined') return;
      if (charts.chartTimeline) charts.chartTimeline.destroy();
      const el = document.getElementById('chartTimeline');
      const timeline = STATS.weeklyTimeline || [];
      if (!el || !timeline.length) return;

      charts.chartTimeline = new Chart(el, {
        type: 'bar',
        data: {
          labels: timeline.map((w) => w.week.replace(/^\\d{4}-/, '')),
          datasets: [
            {
              label: 'Active',
              data: timeline.map((w) => w.active),
              backgroundColor: '#ff880d',
              borderRadius: 2
            },
            {
              label: 'New',
              data: timeline.map((w) => w.newInstalls),
              backgroundColor: '#ffb36d',
              borderRadius: 2
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { labels: { color: '#cfcfcf', boxWidth: 10, font: { size: 11 } } }
          },
          scales: {
            x: { grid: { display: false }, border: { display: false }, ticks: { color: '#a7a7a7', maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
            y: { beginAtZero: true, grid: { color: '#303030' }, border: { display: false }, ticks: { color: '#a7a7a7', precision: 0, maxTicksLimit: 5 } }
          }
        }
      });
    }

    function renderMeterRows(items, denom) {
      if (!items.length) {
        return '<p class="panel-sub">No data reported yet.</p>';
      }
      const sorted = [...items].sort((a, b) => b.count - a.count);
      const maxCount = sorted[0]?.count || 0;
      return sorted.map((item) => {
        const pct = denom > 0 ? (item.count / denom) * 100 : 0;
        const barWidth = denom > 0 ? Math.min(100, Math.max(0, pct)) : 0;
        const isZero = item.count === 0;
        const isTop = !isZero && item.count === maxCount;
        return '<div class="meter-row' + (isZero ? ' is-zero' : '') + '">' +
          '<div class="meter-meta">' +
            '<span class="meter-label">' + escapeHtml(item.label) + '</span>' +
            '<span class="meter-val">' + fmtPct(item.count, denom) + ' · ' + item.count.toLocaleString() + ' / ' + denom.toLocaleString() + '</span>' +
          '</div>' +
          '<div class="meter-track"><div class="meter-fill' + (isTop ? ' is-top' : '') + '" style="width:' + barWidth.toFixed(1) + '%"></div></div>' +
        '</div>';
      }).join('');
    }

    function buildChecklistItems(dim, definitions) {
      const counts = dim?.counts || {};
      return definitions.map(([key, label]) => ({
        label,
        count: Number(counts[key] || 0)
      }));
    }

    function renderFeatureAdoption() {
      const fa = STATS.featureAdoption || { reportedCount: 0 };
      const noteEl = document.getElementById('featureReportedNote');
      const emptyEl = document.getElementById('featureEmptyNote');
      const gridEl = document.getElementById('featureGrid');

      noteEl.textContent = fa.reportedCount
        ? fa.reportedCount.toLocaleString() + ' installation(s) reporting extended signals'
        : 'Extended signals active for 4.x+ clients';

      if (!fa.reportedCount) {
        emptyEl.hidden = false;
        gridEl.hidden = true;
        return;
      }

      emptyEl.hidden = true;
      gridEl.hidden = false;

      // 1. Runtime: Launch mode + PowerShell version
      const runModeItems = buildChecklistItems(fa.runMode, [
        ['webui', 'Web UI'],
        ['headless', 'Docker (Headless / DISABLE_UI)'],
        ['cli', 'CLI / Script only']
      ]);
      const psItems = Object.entries(fa.psVersion?.counts || {}).map(([ver, count]) => ({
        label: 'PowerShell ' + ver,
        count: Number(count || 0)
      }));
      document.getElementById('metersRuntime').innerHTML =
        '<p class="meter-subhead">Launch mode</p>' +
        renderMeterRows(runModeItems, fa.runMode?.reported || fa.reportedCount) +
        '<p class="meter-subhead">PowerShell version</p>' +
        renderMeterRows(psItems, fa.psVersion?.reported || fa.reportedCount);

      // 2. Workflow & scale: Artwork delivery + ParallelJobs
      const deliveryItems = buildChecklistItems(fa.deliveryMode, [
        ['upload+folders', 'Direct Upload + Asset Folders'],
        ['upload', 'Direct Upload only'],
        ['folders', 'Asset Folders / Kometa'],
        ['flat', 'Flat folder']
      ]);
      const parallelItems = buildChecklistItems(fa.parallelBucket, [
        ['1', '1 job'],
        ['2-4', '2–4 jobs'],
        ['5-8', '5–8 jobs'],
        ['9+', '9+ jobs']
      ]);
      document.getElementById('metersWorkflow').innerHTML =
        '<p class="meter-subhead">Artwork delivery</p>' +
        renderMeterRows(deliveryItems, fa.deliveryMode?.reported || fa.reportedCount) +
        '<p class="meter-subhead">ParallelJobs</p>' +
        renderMeterRows(parallelItems, fa.parallelBucket?.reported || fa.reportedCount);

      // 3. Artwork language: Primary poster language + Use Original Title
      const langLabels = {
        xx: 'Textless (xx)',
        en: 'English (en)',
        de: 'German (de)',
        fr: 'French (fr)',
        es: 'Spanish (es)',
        it: 'Italian (it)',
        pt: 'Portuguese (pt)',
        nl: 'Dutch (nl)',
        ja: 'Japanese (ja)',
        ko: 'Korean (ko)',
        zh: 'Chinese (zh)',
        pl: 'Polish (pl)',
        ru: 'Russian (ru)',
        sv: 'Swedish (sv)',
        da: 'Danish (da)',
        no: 'Norwegian (no)',
        fi: 'Finnish (fi)',
        other: 'Other'
      };
      const langItems = Object.entries(fa.primaryLang?.counts || {}).map(([code, count]) => ({
        label: langLabels[code] || code,
        count: Number(count || 0)
      })).slice(0, 6);
      const origTitleItems = buildChecklistItems(fa.features, [
        ['origtitle', 'Use Original Title']
      ]);
      document.getElementById('metersLanguage').innerHTML =
        '<p class="meter-subhead">Primary poster language</p>' +
        renderMeterRows(langItems, fa.primaryLang?.reported || fa.reportedCount) +
        '<p class="meter-subhead">Title preference</p>' +
        renderMeterRows(origTitleItems, fa.features?.reported || fa.reportedCount);

      // 4. Enabled asset types
      const assetItems = buildChecklistItems(fa.assets, [
        ['posters', 'Movie & Show Posters'],
        ['seasons', 'Season Posters'],
        ['backgrounds', 'Backgrounds / Fanart'],
        ['titlecards', 'Episode Title Cards']
      ]);
      document.getElementById('metersAssets').innerHTML = renderMeterRows(assetItems, fa.assets?.reported || fa.reportedCount);

      // 5. Visuals & overlays
      const visualItems = buildChecklistItems(fa.features, [
        ['overlay', 'Static Overlays'],
        ['dynoverlay', 'Dynamic Overlays'],
        ['dynbackdrop', 'Dynamic Backdrops'],
        ['logo', 'Logos (Clearlogo / Clearart)'],
        ['resoverlay', 'Resolution / HDR Overlays'],
        ['rawonly', 'Raw Download Only (ImageProcessing off)']
      ]);
      document.getElementById('metersVisuals').innerHTML = renderMeterRows(visualItems, fa.features?.reported || fa.reportedCount);

      // 6. Modules & automation
      const moduleItems = buildChecklistItems(fa.features, [
        ['uischeduler', 'UI Scheduler'],
        ['plexcleanup', 'Plex Image Cleanup'],
        ['animetafill', 'AniMetaFill'],
        ['liboverrides', 'Per-Library Language Overrides'],
        ['webuiauth', 'Web UI Basic Auth'],
        ['autoupdate', 'Auto-Update']
      ]);
      document.getElementById('metersModules').innerHTML = renderMeterRows(moduleItems, fa.features?.reported || fa.reportedCount);

      // 7. Metadata providers
      const favProviderItems = buildChecklistItems(fa.favProvider, [
        ['tmdb', 'TMDB'],
        ['tvdb', 'TVDB'],
        ['fanart', 'Fanart.tv'],
        ['plex', 'Plex']
      ]);
      const providerModeItems = buildChecklistItems(fa.providerMode, [
        ['Simple', 'Simple (global order)'],
        ['Advanced', 'Advanced (per media type)']
      ]);
      document.getElementById('metersProviders').innerHTML =
        '<p class="meter-subhead">Favorite provider</p>' +
        renderMeterRows(favProviderItems, fa.favProvider?.reported || fa.reportedCount) +
        '<p class="meter-subhead">Priority mode</p>' +
        renderMeterRows(providerModeItems, fa.providerMode?.reported || fa.reportedCount);

      // 8. Dynamic overlay ratings
      const ratingReported = fa.ratingSources?.reported || 0;
      if (!ratingReported) {
        document.getElementById('metersRatings').innerHTML = '<p class="panel-sub">No Dynamic Overlays users reporting yet.</p>';
      } else {
        const ratingItems = buildChecklistItems(fa.ratingSources, [
          ['imdb', 'IMDb'],
          ['tmdb', 'TMDB'],
          ['tomatoes', 'Rotten Tomatoes (Critics)'],
          ['tomatoesaudience', 'Rotten Tomatoes (Audience)'],
          ['mdblist', 'MDBList'],
          ['omdb', 'OMDb'],
          ['trakt', 'Trakt'],
          ['mal', 'MyAnimeList']
        ]);
        document.getElementById('metersRatings').innerHTML = renderMeterRows(ratingItems, ratingReported);
      }

      // 9. Notifications & triggers
      const integrationItems = buildChecklistItems(fa.integrations, [
        ['discord', 'Discord Webhook'],
        ['apprise', 'Apprise'],
        ['uptimekuma', 'Uptime Kuma'],
        ['agregarr', 'Agregarr Trigger']
      ]);
      document.getElementById('metersIntegrations').innerHTML = renderMeterRows(integrationItems, fa.integrations?.reported || fa.reportedCount);
    }

    function drawRegionsMap(countryEntries, filteredTotal) {
      if (!geoChartReady || !window.google || !google.visualization) return;
      const panel = document.getElementById('mapPanel');
      const valid = countryEntries.filter(([code]) => code && code.toLowerCase() !== 'unknown');
      if (!valid.length) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;

      const dataTable = new google.visualization.DataTable();
      dataTable.addColumn('string', 'Country');
      dataTable.addColumn('number', 'Signal');
      dataTable.addColumn({ type: 'string', role: 'tooltip', p: { html: false } });

      for (const [code, count] of valid) {
        dataTable.addRow([
          code,
          Math.sqrt(count),
          getCountryName(code) + ': ' + count.toLocaleString() + ' (' + fmtPct(count, filteredTotal) + ')'
        ]);
      }

      const options = {
        backgroundColor: 'transparent',
        datalessRegionColor: '#252525',
        defaultColor: '#b24c0c',
        colorAxis: { colors: ['#ffd5ad', '#ff880d', '#9e3e06'] },
        legend: 'none',
        keepAspectRatio: true
      };

      const chart = new google.visualization.GeoChart(document.getElementById('regions_div'));
      chart.draw(dataTable, options);
    }

    function renderTable(filteredBuckets, filteredTotal) {
      const grouped = new Map();
      for (const b of filteredBuckets) {
        const key = b.v + '|' + b.o + '|' + b.d + '|' + b.a + '|' + b.t + '|' + b.c;
        const prev = grouped.get(key);
        if (prev) {
          prev.n += b.n;
        } else {
          grouped.set(key, { v: b.v, o: b.o, d: b.d, a: b.a, t: b.t, c: b.c, n: b.n });
        }
      }

      const query = state.search.trim().toLowerCase();
      let rows = Array.from(grouped.values()).filter((r) => {
        if (state.hideSingles && r.n <= 1) return false;
        if (!query) return true;
        const countryLabel = getCountryName(r.c).toLowerCase();
        return (
          r.v.toLowerCase().includes(query) ||
          r.o.toLowerCase().includes(query) ||
          r.d.toLowerCase().includes(query) ||
          r.a.toLowerCase().includes(query) ||
          r.t.toLowerCase().includes(query) ||
          r.c.toLowerCase().includes(query) ||
          countryLabel.includes(query)
        );
      });

      const dir = state.sortDir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        if (state.sortBy === 'n' || state.sortBy === 'share') return (a.n - b.n) * dir;
        const valA = state.sortBy === 'c' ? getCountryName(a.c) : String(a[state.sortBy] || '');
        const valB = state.sortBy === 'c' ? getCountryName(b.c) : String(b[state.sortBy] || '');
        return valA.localeCompare(valB, undefined, { numeric: true }) * dir;
      });

      const totalRows = rows.length;
      const limit = state.pageSize === 'all' ? Math.max(1, totalRows) : Number(state.pageSize);
      const maxPage = Math.max(1, Math.ceil(totalRows / limit));
      if (state.page > maxPage) state.page = maxPage;

      const start = (state.page - 1) * limit;
      const visible = state.pageSize === 'all' ? rows : rows.slice(start, start + limit);

      const tbody = document.getElementById('dataTableBody');
      tbody.innerHTML = visible.map((r) =>
        '<tr>' +
          '<td>' + escapeHtml(r.v) + '</td>' +
          '<td>' + escapeHtml(r.o) + '</td>' +
          '<td>' + escapeHtml(r.d) + '</td>' +
          '<td>' + escapeHtml(r.a) + '</td>' +
          '<td>' + escapeHtml(r.t) + '</td>' +
          '<td>' + escapeHtml(getCountryName(r.c)) + '</td>' +
          '<td class="num">' + r.n.toLocaleString() + '</td>' +
          '<td class="num">' + fmtPct(r.n, filteredTotal) + '</td>' +
        '</tr>'
      ).join('');

      document.getElementById('tableInfo').textContent = totalRows === 0
        ? '0 matching rows'
        : 'Showing ' + (start + 1) + '–' + (start + visible.length) + ' of ' + totalRows.toLocaleString() + ' grouped combinations';

      document.getElementById('prevPageBtn').disabled = state.page <= 1;
      document.getElementById('nextPageBtn').disabled = state.page >= maxPage;

      return rows;
    }

    let lastExportRows = [];
    let lastFilteredTotal = 0;

    function renderAll() {
      const summary = STATS.summary || {};
      const updatedStr = summary.generatedAt ? new Date(summary.generatedAt).toLocaleString() : '—';
      document.getElementById('updatedMeta').textContent = 'Updated ' + updatedStr + (summary.cached ? ' (cached)' : '');

      renderActiveChips();

      const filtered = getFilteredBuckets();
      const filteredTotal = filtered.reduce((acc, b) => acc + b.n, 0);
      lastFilteredTotal = filteredTotal;

      const allTotal = summary.total || 0;
      document.getElementById('totalCount').textContent = filteredTotal.toLocaleString();
      document.getElementById('totalNote').textContent = filteredTotal === allTotal
        ? 'Deduplicated by random instance ID'
        : fmtPct(filteredTotal, allTotal) + ' of ' + allTotal.toLocaleString() + ' all-time';

      const active30 = summary.active30d || 0;
      document.getElementById('active30Count').textContent = active30.toLocaleString();
      document.getElementById('active30Note').textContent = (summary.withLastSeen || 0) > 0
        ? fmtPct(active30, allTotal) + ' of all-time · ' + (summary.active7d || 0).toLocaleString() + ' in 7d'
        : 'Waiting for heartbeat timestamps';

      const hasData = filteredTotal > 0;
      document.getElementById('emptyState').hidden = hasData;
      document.getElementById('analyticsGrid').hidden = !hasData;
      document.getElementById('tablePanel').hidden = !hasData;

      const versionEntries = aggregateField(filtered, (b) => state.versionMode === 'minor' ? minorGroup(b.v) : b.v);
      const osEntries = aggregateField(filtered, (b) => b.o);
      const platformEntries = aggregateField(filtered, (b) => {
        const parts = [b.o, b.d, b.a].filter((x) => x && x !== 'Unknown' && x !== 'NotApplicable');
        return parts.join(' / ') || 'Unknown';
      });
      const targetEntries = aggregateTargets(filtered);
      const countryEntries = aggregateField(filtered, (b) => b.c);

      const topV = versionEntries[0];
      const topO = osEntries[0];
      const topT = targetEntries[0];

      document.getElementById('topVersion').textContent = topV ? topV[0] : '—';
      document.getElementById('topVersionNote').textContent = topV ? topV[1].toLocaleString() + ' (' + fmtPct(topV[1], filteredTotal) + ')' : 'No data';

      document.getElementById('topOS').textContent = topO ? topO[0] : '—';
      document.getElementById('topOSNote').textContent = topO ? topO[1].toLocaleString() + ' (' + fmtPct(topO[1], filteredTotal) + ')' : 'No data';

      document.getElementById('topTarget').textContent = topT ? topT[0] : '—';
      document.getElementById('topTargetNote').textContent = topT ? topT[1].toLocaleString() + ' (' + fmtPct(topT[1], filteredTotal) + ')' : 'No data';

      if (hasData) {
        drawBarChart('chartVersion', withOtherTail(versionEntries, 8), filteredTotal, (key) => {
          const val = state.versionMode === 'minor' ? 'minor:' + key : key;
          state.version = state.version === val ? '' : val;
          state.page = 1;
          document.getElementById('filterVersion').value = state.version;
          renderAll();
        });

        drawTimelineChart();

        drawBarChart('chartOS', withOtherTail(osEntries, 8), filteredTotal, (key) => {
          state.os = state.os === key ? '' : key;
          state.page = 1;
          document.getElementById('filterOS').value = state.os;
          renderAll();
        });

        drawBarChart('chartPlatform', withOtherTail(platformEntries, 8), filteredTotal);

        drawBarChart('chartTarget', withOtherTail(targetEntries, 8), filteredTotal, (key) => {
          state.target = state.target === key ? '' : key;
          state.page = 1;
          document.getElementById('filterTarget').value = state.target;
          renderAll();
        });

        const topCountries = withOtherTail(countryEntries, 10);
        const countryDisplay = topCountries.map(([code, cnt]) => [code === 'Other' ? 'Other' : getCountryName(code), cnt]);
        const countryRawKeys = topCountries.map(([code]) => code);
        drawBarChart('chartCountry', countryDisplay, filteredTotal, (code) => {
          state.country = state.country === code ? '' : code;
          state.page = 1;
          document.getElementById('filterCountry').value = state.country;
          renderAll();
        }, countryRawKeys);

        drawRegionsMap(countryEntries, filteredTotal);
        lastExportRows = renderTable(filtered, filteredTotal);
      } else {
        document.getElementById('mapPanel').hidden = true;
        lastExportRows = [];
      }

      renderFeatureAdoption();
    }

    // Event wiring
    document.querySelectorAll('[data-tf]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-tf]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.timeframe = btn.dataset.tf;
        state.page = 1;
        renderAll();
      });
    });

    document.querySelectorAll('[data-vmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-vmode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.versionMode = btn.dataset.vmode;
        renderAll();
      });
    });

    document.getElementById('filterVersion').addEventListener('change', (e) => { state.version = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('filterOS').addEventListener('change', (e) => { state.os = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('filterTarget').addEventListener('change', (e) => { state.target = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('filterCountry').addEventListener('change', (e) => { state.country = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('verifiedOnly').addEventListener('change', (e) => { state.verifiedOnly = e.target.checked; state.page = 1; renderAll(); });

    document.getElementById('clearFiltersBtn').addEventListener('click', () => {
      state.timeframe = 'all';
      state.version = '';
      state.os = '';
      state.target = '';
      state.country = '';
      state.verifiedOnly = false;
      state.page = 1;
      document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('active', b.dataset.tf === 'all'));
      document.getElementById('filterVersion').value = '';
      document.getElementById('filterOS').value = '';
      document.getElementById('filterTarget').value = '';
      document.getElementById('filterCountry').value = '';
      document.getElementById('verifiedOnly').checked = false;
      renderAll();
    });

    document.getElementById('activeChips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear]');
      if (!btn) return;
      const key = btn.dataset.clear;
      if (key === 'timeframe') {
        state.timeframe = 'all';
        document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('active', b.dataset.tf === 'all'));
      } else if (key === 'verifiedOnly') {
        state.verifiedOnly = false;
        document.getElementById('verifiedOnly').checked = false;
      } else {
        state[key] = '';
        const mapId = { version: 'filterVersion', os: 'filterOS', target: 'filterTarget', country: 'filterCountry' }[key];
        if (mapId) document.getElementById(mapId).value = '';
      }
      state.page = 1;
      renderAll();
    });

    document.getElementById('tableSearch').addEventListener('input', (e) => { state.search = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('hideSingles').addEventListener('change', (e) => { state.hideSingles = e.target.checked; state.page = 1; renderAll(); });
    document.getElementById('pageSizeSelect').addEventListener('change', (e) => { state.pageSize = e.target.value; state.page = 1; renderAll(); });
    document.getElementById('prevPageBtn').addEventListener('click', () => { if (state.page > 1) { state.page -= 1; renderAll(); } });
    document.getElementById('nextPageBtn').addEventListener('click', () => { state.page += 1; renderAll(); });

    document.querySelectorAll('.data-table th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (state.sortBy === col) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortBy = col;
          state.sortDir = col === 'n' || col === 'share' ? 'desc' : 'asc';
        }
        renderAll();
      });
    });

    document.getElementById('refreshBtn').addEventListener('click', async () => {
      const btn = document.getElementById('refreshBtn');
      btn.disabled = true;
      btn.textContent = 'Refreshing...';
      try {
        const resp = await fetch('/api/stats?refresh=1');
        if (resp.ok) {
          STATS = await resp.json();
          renderFilterOptions();
          renderAll();
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Refresh';
      }
    });

    document.getElementById('exportCsvBtn').addEventListener('click', () => {
      const csvCell = (val) => {
        let s = String(val ?? '');
        if (/^[=+\\-@]/.test(s)) s = "'" + s;
        return '"' + s.replace(/"/g, '""') + '"';
      };
      const lines = [['Version', 'OS', 'Distribution', 'Architecture', 'Target', 'Country', 'Count', 'Share'].map(csvCell).join(',')];
      for (const r of lastExportRows) {
        lines.push([r.v, r.o, r.d, r.a, r.t, getCountryName(r.c), r.n, fmtPct(r.n, lastFilteredTotal)].map(csvCell).join(','));
      }
      const blob = new Blob([lines.join('\\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'posterizarr-telemetry.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

    renderFilterOptions();
    renderAll();

    if (window.google && google.charts) {
      google.charts.load('current', { packages: ['geochart'] });
      google.charts.setOnLoadCallback(() => {
        geoChartReady = true;
        renderAll();
      });
    } else {
      document.getElementById('mapPanel').hidden = true;
    }

    window.addEventListener('resize', () => {
      if (!geoChartReady) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderAll(), 180);
    });
  </script>
</body>
</html>`;
}