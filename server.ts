import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import {
  generateDeterministicDraw,
  generatePeriodSignal,
  getWingoPeriodInfo,
} from './src/utils/wingoLogic.ts';
import {
  evaluateLicenseRecord,
  maskLicenseKey,
  sanitizeDeviceId,
  sanitizeDeviceName,
  sanitizeLicenseKey,
  type LicenseNodeName,
} from './src/utils/licenseLogic.ts';
import type {
  LicenseInfo,
  SignalPrediction,
  WingoDrawItem,
  WingoFeedSource,
} from './src/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));

// Security headers (keep iframe embedding allowed for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// --- Paid Key Authentication via Firebase Realtime Database ---
const DEFAULT_FIREBASE_RTDB_URL =
  'https://abirhackadmin-default-rtdb.firebaseio.com';
const FIREBASE_RTDB_URL = (() => {
  const candidate =
    process.env.FIREBASE_DATABASE_URL?.trim() || DEFAULT_FIREBASE_RTDB_URL;
  try {
    const parsed = new URL(candidate);
    const hostOk =
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.firebaseio.com') ||
        parsed.hostname.endsWith('.firebasedatabase.app'));
    if (hostOk) {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // Fall back to default URL
  }
  return DEFAULT_FIREBASE_RTDB_URL;
})();
const FIREBASE_AUTH_TOKEN = process.env.FIREBASE_AUTH_TOKEN?.trim() || '';
const FIREBASE_TIMEOUT_MS = 4500;
const LICENSE_REVALIDATE_TTL_MS = 30_000;

const DIRECT_KEY_NODES: LicenseNodeName[] = [
  'keys',
  'vip_keys',
  'licenses',
  'access_keys',
];
const SCAN_KEY_NODES: LicenseNodeName[] = ['keys', 'accessKeys'];

// In-memory signing secret fallback (never hardcoded, never written to disk)
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

const revokedTokenIds = new Set<string>();
const sessionRevalidateCache = new Map<
  string,
  { checkedAt: number; valid: boolean; error?: string }
>();

interface SessionPayload {
  jti: string;
  keyNode: LicenseNodeName;
  recordId: string;
  deviceId: string;
  keyMasked: string;
  planLabel: string;
  keyExpiresAt: number | null;
  iat: number;
  exp: number;
}

function buildFirebaseUrl(nodePath: string): string {
  const cleanPath = nodePath.replace(/^\/+/, '');
  const base = `${FIREBASE_RTDB_URL}/${cleanPath}.json`;
  if (!FIREBASE_AUTH_TOKEN) return base;
  return `${base}?auth=${encodeURIComponent(FIREBASE_AUTH_TOKEN)}`;
}

async function firebaseGetJson(nodePath: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIREBASE_TIMEOUT_MS);
  try {
    const res = await fetch(buildFirebaseUrl(nodePath), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function firebasePatchJson(
  nodePath: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIREBASE_TIMEOUT_MS);
  try {
    const res = await fetch(buildFirebaseUrl(nodePath), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupLicenseInFirebase(licenseKey: string): Promise<{
  node: LicenseNodeName;
  recordId: string;
  record: Record<string, unknown>;
} | null> {
  const encodedKey = encodeURIComponent(licenseKey);

  // 1. Direct path lookup on primary nodes (fastest O(1))
  for (const node of DIRECT_KEY_NODES) {
    const data = await firebaseGetJson(`${node}/${encodedKey}`);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return {
        node,
        recordId: licenseKey,
        record: data as Record<string, unknown>,
      };
    }
  }

  // 2. Fallback scan for push-ID records storing the key inside a `.key` field
  for (const node of SCAN_KEY_NODES) {
    const collection = await firebaseGetJson(node);
    if (!collection || typeof collection !== 'object' || Array.isArray(collection)) {
      continue;
    }
    const entries = Object.entries(collection as Record<string, unknown>);
    for (const [recordId, value] of entries) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const rec = value as Record<string, unknown>;
      const storedKey =
        typeof rec.key === 'string' ? rec.key.trim() : '';
      if (storedKey === licenseKey) {
        return { node, recordId, record: rec };
      }
    }
  }

  return null;
}

function createSessionToken(payload: {
  keyNode: LicenseNodeName;
  recordId: string;
  deviceId: string;
  keyMasked: string;
  planLabel: string;
  keyExpiresAt: number | null;
}): string {
  const now = Date.now();
  const maxSessionExp = now + SESSION_TTL_MS;
  const effectiveExp =
    payload.keyExpiresAt !== null && payload.keyExpiresAt < maxSessionExp
      ? payload.keyExpiresAt
      : maxSessionExp;

  const fullPayload: SessionPayload = {
    jti: crypto.randomBytes(12).toString('hex'),
    keyNode: payload.keyNode,
    recordId: payload.recordId,
    deviceId: payload.deviceId,
    keyMasked: payload.keyMasked,
    planLabel: payload.planLabel,
    keyExpiresAt: payload.keyExpiresAt,
    iat: now,
    exp: effectiveExp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(fullPayload)).toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function parseAndVerifySessionToken(
  token: string | null | undefined
): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    if (
      !parsed.jti ||
      !parsed.exp ||
      !parsed.keyNode ||
      !parsed.recordId ||
      !parsed.deviceId
    ) {
      return null;
    }
    if (revokedTokenIds.has(parsed.jti)) return null;
    const now = Date.now();
    if (now > parsed.exp) return null;
    if (parsed.keyExpiresAt !== null && parsed.keyExpiresAt !== undefined && now > parsed.keyExpiresAt) {
      return null;
    }
    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

async function verifySessionWithFirebase(
  token: string | null | undefined,
  forceRefresh = false
): Promise<{ valid: boolean; session?: SessionPayload; license?: LicenseInfo; error?: string }> {
  const session = parseAndVerifySessionToken(token);
  if (!session) {
    return { valid: false, error: 'Session expired' };
  }

  const now = Date.now();
  const cached = sessionRevalidateCache.get(session.jti);
  if (!forceRefresh && cached && now - cached.checkedAt < LICENSE_REVALIDATE_TTL_MS) {
    if (!cached.valid) return { valid: false, error: cached.error || 'Key disabled' };
    return {
      valid: true,
      session,
      license: {
        keyMasked: session.keyMasked,
        planLabel: session.planLabel,
        expiresAt: session.keyExpiresAt,
        node: session.keyNode,
      },
    };
  }

  try {
    const record = await firebaseGetJson(
      `${session.keyNode}/${encodeURIComponent(session.recordId)}`
    );
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      revokedTokenIds.add(session.jti);
      sessionRevalidateCache.set(session.jti, {
        checkedAt: now,
        valid: false,
        error: 'Key removed by admin',
      });
      return { valid: false, error: 'Key removed by admin' };
    }

    const evaluation = evaluateLicenseRecord({
      node: session.keyNode,
      record: record as Record<string, unknown>,
      deviceId: session.deviceId,
      nowMs: now,
      isRevalidation: true,
    });

    if (!evaluation.valid) {
      revokedTokenIds.add(session.jti);
      sessionRevalidateCache.set(session.jti, {
        checkedAt: now,
        valid: false,
        error: evaluation.error,
      });
      return { valid: false, error: evaluation.error };
    }

    sessionRevalidateCache.set(session.jti, { checkedAt: now, valid: true });
    return {
      valid: true,
      session,
      license: {
        keyMasked: session.keyMasked,
        planLabel: evaluation.planLabel,
        expiresAt: evaluation.expiresAt,
        node: session.keyNode,
      },
    };
  } catch {
    // On transient Firebase outage, keep signed session valid until next check
    return {
      valid: true,
      session,
      license: {
        keyMasked: session.keyMasked,
        planLabel: session.planLabel,
        expiresAt: session.keyExpiresAt,
        node: session.keyNode,
      },
    };
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

// Simple in-memory rate limiter for auth endpoints
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 20) return false;
  entry.count += 1;
  return true;
}

app.get('/api/auth/status', (_req, res) => {
  res.json({
    configured: true,
    mode: 'key',
    provider: 'firebase-rtdb',
  });
});

app.post('/api/auth/verify', async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ ok: false, error: 'Too many attempts. Try again soon.' });
    return;
  }

  const rawKey = req.body?.key ?? req.body?.password;
  const safeKey = sanitizeLicenseKey(rawKey);
  if (!safeKey) {
    res.status(400).json({ ok: false, error: 'Enter a valid license key' });
    return;
  }

  const deviceId = sanitizeDeviceId(req.body?.deviceId);
  const deviceName = sanitizeDeviceName(req.body?.deviceName);

  try {
    const match = await lookupLicenseInFirebase(safeKey);
    if (!match) {
      res.status(401).json({ ok: false, error: 'Invalid license key' });
      return;
    }

    const evaluation = evaluateLicenseRecord({
      node: match.node,
      record: match.record,
      deviceId,
      deviceName,
      nowMs: Date.now(),
      isRevalidation: false,
    });

    if (!evaluation.valid) {
      res.status(403).json({ ok: false, error: evaluation.error || 'Key not active' });
      return;
    }

    // Best-effort device binding & usage telemetry update back to admin Firebase RTDB
    if (match.node === 'keys' && evaluation.patchFields) {
      await firebasePatchJson(
        `${match.node}/${encodeURIComponent(match.recordId)}`,
        evaluation.patchFields
      );
    }

    const keyMasked = maskLicenseKey(safeKey);
    const token = createSessionToken({
      keyNode: match.node,
      recordId: match.recordId,
      deviceId,
      keyMasked,
      planLabel: evaluation.planLabel,
      keyExpiresAt: evaluation.expiresAt,
    });

    res.json({
      ok: true,
      token,
      license: {
        keyMasked,
        planLabel: evaluation.planLabel,
        expiresAt: evaluation.expiresAt,
        node: match.node,
      },
    });
  } catch {
    res.status(503).json({ ok: false, error: 'Firebase auth server unreachable' });
  }
});

app.get('/api/auth/session', async (req, res) => {
  const token = extractBearerToken(req);
  const result = await verifySessionWithFirebase(token, true);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    valid: result.valid,
    license: result.license,
    error: result.error,
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    const parts = token.split('.');
    if (parts.length === 2) {
      try {
        const parsed = JSON.parse(
          Buffer.from(parts[0], 'base64url').toString('utf8')
        ) as { jti?: string };
        if (parsed.jti) {
          revokedTokenIds.add(parsed.jti);
          sessionRevalidateCache.delete(parsed.jti);
        }
      } catch {
        // Ignore malformed token on logout
      }
    }
  }
  res.json({ ok: true });
});

// --- Wingo 30S Live Feed & Python ML Signal Engine ---
const WINGO_HISTORY_SIZE = 50;
const WINGO_BASE_URL =
  process.env.WINGO_API_URL?.trim() ||
  'https://draw.ar-lottery01.com/WinGo/WinGo_30S/GetHistoryIssuePage.json';
const WINGO_HISTORY_URLS = [
  `${WINGO_BASE_URL}?pageSize=${WINGO_HISTORY_SIZE}&pageNo=1`,
  WINGO_BASE_URL,
];

const ML_ENGINE_SCRIPT = path.resolve(__dirname, 'ml_engine', 'predict.py');
const ML_ENGINE_TIMEOUT_MS = 3000;
const PYTHON_BIN = process.env.PYTHON_BIN?.trim() || 'python3';

let cachedFeed: {
  fetchedAt: number;
  source: WingoFeedSource;
  list: WingoDrawItem[];
} | null = null;

let lastClientLiveFeed: {
  receivedAt: number;
  list: WingoDrawItem[];
} | null = null;

let cachedMlSignal: {
  cacheKey: string;
  signal: SignalPrediction;
} | null = null;

function sanitizeDrawList(rawList: unknown): WingoDrawItem[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const cleaned: WingoDrawItem[] = [];
  for (const item of rawList.slice(0, WINGO_HISTORY_SIZE)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as {
      issueNumber?: unknown;
      number?: unknown;
      color?: unknown;
      colour?: unknown;
      premium?: unknown;
    };
    const issueNumber = String(obj.issueNumber ?? '').trim();
    const numStr = String(obj.number ?? '').trim();
    if (!/^\d{5,30}$/.test(issueNumber) || !/^[0-9]$/.test(numStr)) continue;
    if (seen.has(issueNumber)) continue;
    seen.add(issueNumber);
    const rawColor =
      typeof obj.color === 'string'
        ? obj.color.trim().slice(0, 24)
        : typeof obj.colour === 'string'
          ? obj.colour.trim().slice(0, 24)
          : undefined;
    const rawPremium =
      typeof obj.premium === 'string' || typeof obj.premium === 'number'
        ? String(obj.premium).trim().slice(0, 24)
        : undefined;
    const draw: WingoDrawItem = { issueNumber, number: numStr };
    if (rawColor) draw.color = rawColor;
    if (rawPremium) draw.premium = rawPremium;
    cleaned.push(draw);
  }
  cleaned.sort((a, b) => (BigInt(b.issueNumber) > BigInt(a.issueNumber) ? 1 : -1));
  return cleaned;
}

function isValidSignalPrediction(value: unknown): value is SignalPrediction {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.period !== 'string' || !/^\d+$/.test(v.period)) return false;
  if (v.type !== 'BIG' && v.type !== 'SMALL') return false;
  if (typeof v.num1 !== 'number' || !Number.isInteger(v.num1) || v.num1 < 0 || v.num1 > 9) {
    return false;
  }
  if (typeof v.num2 !== 'number' || !Number.isInteger(v.num2) || v.num2 < 0 || v.num2 > 9) {
    return false;
  }
  if (v.num1 === v.num2) return false;
  if (typeof v.confidence !== 'string') return false;
  return true;
}

function runPythonMlEngine(
  upcomingPeriod: string,
  history: WingoDrawItem[]
): Promise<SignalPrediction> {
  const safePeriod = /^\d+$/.test(upcomingPeriod) ? upcomingPeriod : '0';
  const safeHistory = history
    .slice(0, WINGO_HISTORY_SIZE)
    .filter(
      (item) =>
        /^\d+$/.test(item.issueNumber) && /^[0-9]$/.test(item.number)
    )
    .map((item) => ({
      issueNumber: item.issueNumber,
      number: item.number,
      ...(item.color ? { color: item.color } : {}),
      ...(item.premium ? { premium: item.premium } : {}),
    }));

  const cacheKey = `${safePeriod}:${safeHistory[0]?.issueNumber ?? ''}:${safeHistory.length}:${safeHistory[0]?.number ?? ''}`;
  if (cachedMlSignal && cachedMlSignal.cacheKey === cacheKey) {
    return Promise.resolve(cachedMlSignal.signal);
  }

  return new Promise((resolve) => {
    const fallback = (): SignalPrediction => ({
      ...generatePeriodSignal(safePeriod, safeHistory),
      engine: 'fallback-ts',
    });

    if (!fs.existsSync(ML_ENGINE_SCRIPT)) {
      resolve(fallback());
      return;
    }

    let settled = false;
    let stdout = '';
    let stderr = '';
    let child: ReturnType<typeof spawn>;

    try {
      child = spawn(PYTHON_BIN, [ML_ENGINE_SCRIPT], {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      resolve(fallback());
      return;
    }

    const finish = (result: SignalPrediction) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(result);
    };

    const timeoutId = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore kill failures
      }
      finish(fallback());
    }, ML_ENGINE_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 64_000) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4_000) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', () => {
      finish(fallback());
    });

    child.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        if (stderr.trim()) {
          console.error('Python ML engine failed:', stderr.trim());
        }
        finish(fallback());
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as unknown;
        if (isValidSignalPrediction(parsed)) {
          const normalized: SignalPrediction = {
            ...parsed,
            engine: 'python-ml',
          };
          cachedMlSignal = { cacheKey, signal: normalized };
          finish(normalized);
          return;
        }
      } catch {
        // Fall through to fallback signal
      }
      finish(fallback());
    });

    try {
      const inputJson = JSON.stringify({
        upcomingPeriod: safePeriod,
        history: safeHistory,
      });
      child.stdin?.write(inputJson);
      child.stdin?.end();
    } catch {
      finish(fallback());
    }
  });
}

function buildFallbackHistory(latestIssueNumber: string): WingoDrawItem[] {
  const list: WingoDrawItem[] = [];
  const base = BigInt(latestIssueNumber);
  for (let i = 0; i < WINGO_HISTORY_SIZE; i++) {
    const issue = (base - BigInt(i)).toString();
    list.push(generateDeterministicDraw(issue));
  }
  return list;
}

async function fetchWingoHistory(): Promise<{
  list: WingoDrawItem[];
  source: WingoFeedSource;
  upcomingPeriod: string;
}> {
  const periodInfo = getWingoPeriodInfo();
  const now = Date.now();

  if (cachedFeed && now - cachedFeed.fetchedAt < 1500) {
    const latestFromCache = cachedFeed.list[0]?.issueNumber;
    const upcomingPeriod =
      cachedFeed.source !== 'sync' && latestFromCache
        ? (BigInt(latestFromCache) + 1n).toString()
        : periodInfo.upcomingPeriod;
    return {
      list: cachedFeed.list,
      source: cachedFeed.source,
      upcomingPeriod,
    };
  }

  for (const url of WINGO_HISTORY_URLS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: 'https://draw.ar-lottery01.com/',
          Origin: 'https://draw.ar-lottery01.com',
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        },
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const json = (await response.json()) as {
          code?: number;
          data?: {
            list?: Array<{ issueNumber?: string | number; number?: string | number }>;
          };
        };
        if (json?.code === 0) {
          const cleanList = sanitizeDrawList(json?.data?.list);
          if (cleanList.length > 0) {
            cachedFeed = {
              fetchedAt: now,
              source: 'live',
              list: cleanList,
            };
            return {
              list: cleanList,
              source: 'live',
              upcomingPeriod: (BigInt(cleanList[0].issueNumber) + 1n).toString(),
            };
          }
        }
      }
    } catch {
      // Try next URL variant or fall back
    }
  }

  // If a real client browser recently supplied verified live draws, prefer those over synthetic sync
  if (lastClientLiveFeed && now - lastClientLiveFeed.receivedAt < 45_000) {
    const cleanList = lastClientLiveFeed.list;
    cachedFeed = {
      fetchedAt: now,
      source: 'live-client',
      list: cleanList,
    };
    return {
      list: cleanList,
      source: 'live-client',
      upcomingPeriod: (BigInt(cleanList[0].issueNumber) + 1n).toString(),
    };
  }

  const fallbackList = buildFallbackHistory(periodInfo.latestIssueNumber);
  cachedFeed = {
    fetchedAt: now,
    source: 'sync',
    list: fallbackList,
  };
  return {
    list: fallbackList,
    source: 'sync',
    upcomingPeriod: periodInfo.upcomingPeriod,
  };
}

app.get('/api/wingo', async (req, res) => {
  const token = extractBearerToken(req);
  let isAuthenticated = false;
  if (token) {
    const sessionCheck = await verifySessionWithFirebase(token, false);
    if (!sessionCheck.valid) {
      res.json({ code: 0, sessionExpired: true });
      return;
    }
    isAuthenticated = true;
  }

  const { list, source, upcomingPeriod } = await fetchWingoHistory();
  const latest = list[0];
  const signal = isAuthenticated
    ? await runPythonMlEngine(upcomingPeriod, list)
    : null;

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    code: 0,
    latest,
    recentDraws: list.slice(0, 15),
    upcomingPeriod,
    signal,
    source,
  });
});

// Allows authenticated clients whose IP can directly reach ar-lottery01.com
// to send verified live history into the Python ML engine.
app.post('/api/wingo/predict', async (req, res) => {
  const token = extractBearerToken(req);
  const sessionCheck = await verifySessionWithFirebase(token, false);
  if (!sessionCheck.valid) {
    res.status(401).json({ code: 0, sessionExpired: true });
    return;
  }

  const cleanList = sanitizeDrawList(req.body?.history);
  if (cleanList.length === 0) {
    res.status(400).json({ code: 1, error: 'Invalid history payload' });
    return;
  }

  const now = Date.now();
  lastClientLiveFeed = {
    receivedAt: now,
    list: cleanList,
  };
  cachedFeed = {
    fetchedAt: now,
    source: 'live-client',
    list: cleanList,
  };

  const latest = cleanList[0];
  const upcomingPeriod = (BigInt(latest.issueNumber) + 1n).toString();
  const signal = await runPythonMlEngine(upcomingPeriod, cleanList);

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    code: 0,
    latest,
    recentDraws: cleanList.slice(0, 15),
    upcomingPeriod,
    signal,
    source: 'live-client',
  });
});

// Mount Vite middleware in dev or serve static dist in production
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
