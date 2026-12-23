import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStats,
  clampPosition,
  classifyBigSmall,
  evaluateOutcome,
  generateDeterministicDraw,
  generatePeriodSignal,
  getWingoPeriodInfo,
} from './wingoLogic.ts';

test('classifyBigSmall maps 0-4 to SMALL and 5-9 to BIG', () => {
  for (let n = 0; n <= 4; n++) {
    assert.equal(classifyBigSmall(n), 'SMALL');
  }
  for (let n = 5; n <= 9; n++) {
    assert.equal(classifyBigSmall(n), 'BIG');
  }
});

test('getWingoPeriodInfo produces sequential periods and valid countdown', () => {
  const ts = Date.UTC(2026, 11, 22, 10, 0, 12);
  const info = getWingoPeriodInfo(ts);
  assert.equal(info.latestIssueNumber.startsWith('20261222'), true);
  assert.equal(
    BigInt(info.upcomingPeriod) - BigInt(info.latestIssueNumber),
    1n
  );
  assert.ok(info.remainingSeconds >= 1 && info.remainingSeconds <= 30);
});

test('generatePeriodSignal is deterministic and returns numbers matching its type', () => {
  const history = [
    { issueNumber: '20261222100050003', number: '7' },
    { issueNumber: '20261222100050002', number: '8' },
    { issueNumber: '20261222100050001', number: '6' },
  ];
  const sig1 = generatePeriodSignal('20261222100050004', history);
  const sig2 = generatePeriodSignal('20261222100050004', history);
  assert.deepEqual(sig1, sig2);
  assert.equal(sig1.type, 'SMALL');
  assert.ok(sig1.num1 >= 0 && sig1.num1 <= 4);
  assert.ok(sig1.num2 >= 0 && sig1.num2 <= 4);
  assert.notEqual(sig1.num1, sig1.num2);
});

test('evaluateOutcome distinguishes JACKPOT, WIN, and LOSS', () => {
  const pred = {
    period: '20261222100050010',
    type: 'BIG' as const,
    num1: 7,
    num2: 9,
    confidence: '98.5',
  };
  assert.equal(evaluateOutcome(pred, '20261222100050010', 7).status, 'JACKPOT');
  assert.equal(evaluateOutcome(pred, '20261222100050010', 6).status, 'WIN');
  assert.equal(evaluateOutcome(pred, '20261222100050010', 2).status, 'LOSS');
});

test('calculateStats computes wins, losses, jackpots, and win rate', () => {
  const empty = calculateStats([]);
  assert.deepEqual(empty, {
    wins: 0,
    losses: 0,
    jackpots: 0,
    total: 0,
    winRate: 100,
  });

  const stats = calculateStats([
    {
      issueNumber: '1',
      predictedType: 'BIG',
      predictedNums: '7, 9',
      actualNum: 7,
      actualBS: 'BIG',
      status: 'JACKPOT',
    },
    {
      issueNumber: '2',
      predictedType: 'BIG',
      predictedNums: '6, 8',
      actualNum: 5,
      actualBS: 'BIG',
      status: 'WIN',
    },
    {
      issueNumber: '3',
      predictedType: 'SMALL',
      predictedNums: '1, 3',
      actualNum: 8,
      actualBS: 'BIG',
      status: 'LOSS',
    },
  ]);

  assert.deepEqual(stats, {
    wins: 2,
    losses: 1,
    jackpots: 1,
    total: 3,
    winRate: 67,
  });
});

test('generateDeterministicDraw stays within 0-9 and clampPosition stays in viewport', () => {
  const draw = generateDeterministicDraw('20261222100050123');
  const num = parseInt(draw.number, 10);
  assert.ok(num >= 0 && num <= 9);
  assert.equal(draw.issueNumber, '20261222100050123');

  const clamped = clampPosition(-50, 9999, 196, 235, 1440, 900, 8);
  assert.deepEqual(clamped, { x: 8, y: 657 });
});

test('resolveExactPeriodOutcomes grades only exact matching issueNumber once', async () => {
  const { resolveExactPeriodOutcomes } = await import('./wingoLogic.ts');
  const pending = new Map([
    [
      '20261223100051400',
      {
        period: '20261223100051400',
        type: 'BIG' as const,
        num1: 7,
        num2: 9,
        confidence: '64.2',
      },
    ],
    [
      '20261223100051401',
      {
        period: '20261223100051401',
        type: 'SMALL' as const,
        num1: 1,
        num2: 3,
        confidence: '61.5',
      },
    ],
  ]);
  const evaluated = new Set<string>();

  // Mismatched draw period must NOT grade either prediction
  const none = resolveExactPeriodOutcomes(
    pending,
    [{ issueNumber: '20261223100051399', number: '4' }],
    evaluated
  );
  assert.equal(none.length, 0);
  assert.equal(pending.size, 2);

  // Exact match for 1400 grades JACKPOT; 1401 stays pending
  const matched = resolveExactPeriodOutcomes(
    pending,
    [{ issueNumber: '20261223100051400', number: '7' }],
    evaluated
  );
  assert.equal(matched.length, 1);
  assert.equal(matched[0].issueNumber, '20261223100051400');
  assert.equal(matched[0].status, 'JACKPOT');
  assert.equal(pending.size, 1);
  assert.equal(pending.has('20261223100051401'), true);
});
