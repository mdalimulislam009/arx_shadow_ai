import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateLicenseRecord,
  maskLicenseKey,
  parseExpiryTimestamp,
  sanitizeDeviceId,
  sanitizeLicenseKey,
} from './licenseLogic.ts';

test('sanitizeLicenseKey allows standard keys and blocks Firebase injection chars', () => {
  assert.equal(sanitizeLicenseKey('  ARX-1234-ABCD  '), 'ARX-1234-ABCD');
  assert.equal(sanitizeLicenseKey('ab'), null);
  assert.equal(sanitizeLicenseKey('bad/key'), null);
  assert.equal(sanitizeLicenseKey('bad.key'), null);
  assert.equal(sanitizeLicenseKey('bad$key'), null);
  assert.equal(sanitizeLicenseKey('bad#key'), null);
  assert.equal(sanitizeLicenseKey('bad[0]'), null);
});

test('sanitizeDeviceId and maskLicenseKey format values safely', () => {
  assert.equal(sanitizeDeviceId('dev-12345678'), 'dev-12345678');
  assert.equal(sanitizeDeviceId('x'), 'web-device-unknown');
  assert.equal(maskLicenseKey('ARX-1234-5678-9821'), 'ARX-••••9821');
});

test('parseExpiryTimestamp handles ms, seconds, and ISO date strings', () => {
  assert.equal(parseExpiryTimestamp(1766450000000), 1766450000000);
  assert.equal(parseExpiryTimestamp(1766450000), 1766450000000);
  assert.equal(parseExpiryTimestamp('2027-01-01T00:00:00Z'), Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(parseExpiryTimestamp(null), null);
});

test('evaluateLicenseRecord accepts active key and binds first device', () => {
  const now = 1_700_000_000_000;
  const res = evaluateLicenseRecord({
    node: 'keys',
    record: {
      status: 'active',
      expiresAt: now + 86_400_000,
      maxDevices: 1,
      durationLabel: '30 DAYS',
      uses: 0,
    },
    deviceId: 'device-aaa-111',
    deviceName: 'Chrome Desktop',
    nowMs: now,
  });

  assert.equal(res.valid, true);
  assert.equal(res.planLabel, '30 DAYS');
  assert.equal(res.shouldBindDevice, true);
  assert.equal(res.patchFields?.boundDeviceId, 'device-aaa-111');
  assert.equal(res.patchFields?.uses, 1);
});

test('evaluateLicenseRecord blocks expired, revoked, and other-device keys', () => {
  const now = 1_700_000_000_000;

  const expired = evaluateLicenseRecord({
    node: 'keys',
    record: { status: 'active', expiresAt: now - 1000 },
    deviceId: 'device-aaa-111',
    nowMs: now,
  });
  assert.equal(expired.valid, false);
  assert.match(expired.error ?? '', /expired/i);

  const revoked = evaluateLicenseRecord({
    node: 'vip_keys',
    record: { isRevoked: true, expiresAt: now + 10000 },
    deviceId: 'device-aaa-111',
    nowMs: now,
  });
  assert.equal(revoked.valid, false);
  assert.match(revoked.error ?? '', /revoked/i);

  const lockedOther = evaluateLicenseRecord({
    node: 'keys',
    record: {
      status: 'used',
      boundDeviceId: 'device-other-999',
      usedDevices: ['device-other-999'],
      maxDevices: 1,
      expiresAt: now + 10000,
    },
    deviceId: 'device-aaa-111',
    nowMs: now,
  });
  assert.equal(lockedOther.valid, false);
  assert.match(lockedOther.error ?? '', /another device/i);

  const sameDevice = evaluateLicenseRecord({
    node: 'keys',
    record: {
      status: 'used',
      boundDeviceId: 'device-aaa-111',
      usedDevices: ['device-aaa-111'],
      maxDevices: 1,
      expiresAt: now + 10000,
    },
    deviceId: 'device-aaa-111',
    nowMs: now,
  });
  assert.equal(sameDevice.valid, true);
});
