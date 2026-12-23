export type LicenseNodeName =
  | 'keys'
  | 'vip_keys'
  | 'licenses'
  | 'access_keys'
  | 'accessKeys';

export interface EvaluatedLicenseResult {
  valid: boolean;
  error?: string;
  expiresAt: number | null;
  planLabel: string;
  shouldBindDevice: boolean;
  patchFields?: Record<string, unknown>;
}

const INVALID_FIREBASE_KEY_CHARS = /[.#$[\]/\u0000-\u001F\u007F]/;

export function sanitizeLicenseKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 128) return null;
  if (INVALID_FIREBASE_KEY_CHARS.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeDeviceId(raw: unknown): string {
  if (typeof raw !== 'string') return 'web-device-unknown';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 8) return 'web-device-unknown';
  return cleaned.slice(0, 80);
}

export function sanitizeDeviceName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Web Browser';
  const cleaned = raw.trim().replace(/[\u0000-\u001F\u007F]/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'Web Browser';
}

export function maskLicenseKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 2)}••${trimmed.slice(-1)}`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function parseExpiryTimestamp(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Support seconds timestamps as well as milliseconds
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) {
        return n < 1_000_000_000_000 ? n * 1000 : n;
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

const BLOCKED_STATUSES = new Set([
  'revoked',
  'disabled',
  'banned',
  'blocked',
  'suspended',
  'expired',
  'inactive',
  'deleted',
]);

export function evaluateLicenseRecord(params: {
  node: LicenseNodeName;
  record: Record<string, unknown>;
  deviceId: string;
  deviceName?: string;
  nowMs?: number;
  isRevalidation?: boolean;
}): EvaluatedLicenseResult {
  const { node, record, deviceId } = params;
  const deviceName = sanitizeDeviceName(params.deviceName);
  const nowMs = params.nowMs ?? Date.now();
  const isRevalidation = Boolean(params.isRevalidation);

  // 1. Check revoked / active flags across schemas
  if (record.isRevoked === true || record.revoked === true) {
    return {
      valid: false,
      error: 'Key revoked by admin',
      expiresAt: null,
      planLabel: 'VIP',
      shouldBindDevice: false,
    };
  }

  if (record.isActive === false || record.active === false) {
    return {
      valid: false,
      error: 'Key is disabled',
      expiresAt: null,
      planLabel: 'VIP',
      shouldBindDevice: false,
    };
  }

  if (typeof record.status === 'string') {
    const statusLower = record.status.trim().toLowerCase();
    if (BLOCKED_STATUSES.has(statusLower)) {
      return {
        valid: false,
        error:
          statusLower === 'expired'
            ? 'Key has expired'
            : `Key ${statusLower} by admin`,
        expiresAt: null,
        planLabel: 'VIP',
        shouldBindDevice: false,
      };
    }
  }

  // 2. Check expiration timestamp across all known field names
  const expiresAt =
    parseExpiryTimestamp(record.expiresAt) ??
    parseExpiryTimestamp(record.expiry) ??
    parseExpiryTimestamp(record.expiryDate);

  if (expiresAt !== null && nowMs > expiresAt) {
    return {
      valid: false,
      error: 'Key has expired',
      expiresAt,
      planLabel: 'VIP',
      shouldBindDevice: false,
    };
  }

  // 3. Determine plan / duration label
  const rawPlan =
    (typeof record.durationLabel === 'string' && record.durationLabel.trim()) ||
    (typeof record.duration === 'string' && record.duration.trim()) ||
    (typeof record.plan === 'string' && record.plan.trim()) ||
    (typeof record.label === 'string' && record.label.trim()) ||
    (typeof record.notes === 'string' && record.notes.trim()) ||
    'VIP';
  const planLabel = rawPlan.slice(0, 24).toUpperCase();

  // 4. Device binding check (primary `keys` node supports maxDevices + boundDeviceId + usedDevices)
  if (node === 'keys') {
    const rawMax = Number(record.maxDevices);
    const maxDevices =
      Number.isFinite(rawMax) && rawMax >= 1 ? Math.floor(rawMax) : 1;

    const boundDeviceId =
      typeof record.boundDeviceId === 'string' ? record.boundDeviceId.trim() : '';
    const usedByDeviceId =
      typeof record.usedByDeviceId === 'string'
        ? record.usedByDeviceId.trim()
        : '';
    const usedDevices = normalizeStringList(record.usedDevices);

    const knownDevices = new Set<string>(usedDevices);
    if (boundDeviceId) knownDevices.add(boundDeviceId);
    if (usedByDeviceId) knownDevices.add(usedByDeviceId);

    const isKnownDevice = knownDevices.has(deviceId);
    if (!isKnownDevice && knownDevices.size >= maxDevices) {
      return {
        valid: false,
        error: 'Key locked to another device',
        expiresAt,
        planLabel,
        shouldBindDevice: false,
      };
    }

    const updatedDevices = Array.from(new Set([...knownDevices, deviceId]));
    const prevUses = Number(record.uses);
    const nextUses =
      Number.isFinite(prevUses) && prevUses >= 0
        ? Math.floor(prevUses) + (isRevalidation ? 0 : 1)
        : 1;

    const prevRecords = Array.isArray(record.usedDeviceRecords)
      ? (record.usedDeviceRecords as Array<Record<string, unknown>>)
      : [];
    const filteredRecords = prevRecords.filter(
      (entry) => !(entry && typeof entry === 'object' && entry.deviceId === deviceId)
    );
    const nextRecords = [
      ...filteredRecords,
      {
        deviceId,
        deviceName,
        lastSeenAt: nowMs,
      },
    ].slice(-Math.max(maxDevices, 5));

    return {
      valid: true,
      expiresAt,
      planLabel,
      shouldBindDevice: !isRevalidation,
      patchFields: {
        boundDeviceId: boundDeviceId || deviceId,
        boundDeviceName:
          typeof record.boundDeviceName === 'string' && record.boundDeviceName.trim()
            ? record.boundDeviceName
            : deviceName,
        usedByDeviceId: deviceId,
        usedDevices: updatedDevices,
        usedDeviceRecords: nextRecords,
        lastLoginAt: nowMs,
        lastUsed: nowMs,
        uses: nextUses,
      },
    };
  }

  return {
    valid: true,
    expiresAt,
    planLabel,
    shouldBindDevice: false,
  };
}
