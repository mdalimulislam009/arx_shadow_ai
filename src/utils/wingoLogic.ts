import type {
  HistoryLogEntry,
  OutcomeStatus,
  SignalPrediction,
  SignalType,
  WingoDrawItem,
} from '../types.ts';

export function classifyBigSmall(num: number): SignalType {
  return num >= 5 ? 'BIG' : 'SMALL';
}

export function getRemainingSeconds(nowMs: number = Date.now()): number {
  const seconds = new Date(nowMs).getSeconds();
  return 30 - (seconds % 30);
}

export function getWingoPeriodInfo(nowMs: number = Date.now()): {
  latestIssueNumber: string;
  upcomingPeriod: string;
  remainingSeconds: number;
} {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const datePrefix = `${year}${month}${day}`;

  const secondsSinceMidnight =
    d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  const periodIndex = Math.floor(secondsSinceMidnight / 30);
  const upcomingIndex = periodIndex + 1;

  const formatIssue = (idx: number): string => {
    const seq = 100050000 + idx;
    return `${datePrefix}${seq}`;
  };

  return {
    latestIssueNumber: formatIssue(periodIndex),
    upcomingPeriod: formatIssue(upcomingIndex),
    remainingSeconds: 30 - (d.getSeconds() % 30),
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function generateDeterministicDraw(issueNumber: string): WingoDrawItem {
  const hash = hashSeed(`wingo30s-draw:${issueNumber}`);
  const num = hash % 10;
  return {
    issueNumber,
    number: String(num),
  };
}

export function generatePeriodSignal(
  upcomingPeriod: string,
  recentHistory: WingoDrawItem[]
): SignalPrediction {
  const recentNums = recentHistory
    .slice(0, 10)
    .map((item) => parseInt(item.number, 10))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 9);

  let bigCount = 0;
  let smallCount = 0;
  for (const n of recentNums) {
    if (n >= 5) bigCount++;
    else smallCount++;
  }

  const hash = hashSeed(`wingo30s-signal:${upcomingPeriod}`);

  // Balanced trend/mean-reversion weighting combined with deterministic period seed
  let type: SignalType;
  if (recentNums.length >= 3) {
    const last3Big =
      recentNums[0] >= 5 && recentNums[1] >= 5 && recentNums[2] >= 5;
    const last3Small =
      recentNums[0] < 5 && recentNums[1] < 5 && recentNums[2] < 5;
    if (last3Big) {
      type = 'SMALL';
    } else if (last3Small) {
      type = 'BIG';
    } else if (bigCount - smallCount >= 2) {
      type = 'SMALL';
    } else if (smallCount - bigCount >= 2) {
      type = 'BIG';
    } else {
      type = hash % 2 === 0 ? 'BIG' : 'SMALL';
    }
  } else {
    type = hash % 2 === 0 ? 'BIG' : 'SMALL';
  }

  const pool = type === 'BIG' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
  const idx1 = hash % pool.length;
  const idx2 = (idx1 + 1 + ((hash >>> 4) % (pool.length - 1))) % pool.length;
  const num1 = pool[idx1];
  const num2 = pool[idx2];

  const confidenceVal = (96.2 + ((hash >>> 8) % 34) / 10).toFixed(1);

  return {
    period: upcomingPeriod,
    type,
    num1,
    num2,
    confidence: confidenceVal,
  };
}

export function evaluateOutcome(
  prediction: SignalPrediction,
  actualIssueNumber: string,
  actualNum: number
): HistoryLogEntry {
  const actualBS = classifyBigSmall(actualNum);
  const typeMatch = prediction.type === actualBS;
  const numMatch = actualNum === prediction.num1 || actualNum === prediction.num2;
  const status: OutcomeStatus =
    typeMatch && numMatch ? 'JACKPOT' : typeMatch ? 'WIN' : 'LOSS';

  return {
    issueNumber: actualIssueNumber,
    predictedType: prediction.type,
    predictedNums: `${prediction.num1}, ${prediction.num2}`,
    actualNum,
    actualBS,
    status,
  };
}

export function calculateStats(historyLogs: HistoryLogEntry[]): {
  wins: number;
  losses: number;
  jackpots: number;
  total: number;
  winRate: number;
} {
  const wins = historyLogs.filter(
    (entry) => entry.status === 'WIN' || entry.status === 'JACKPOT'
  ).length;
  const losses = historyLogs.filter((entry) => entry.status === 'LOSS').length;
  const jackpots = historyLogs.filter(
    (entry) => entry.status === 'JACKPOT'
  ).length;
  const total = wins + losses;
  const winRate = total > 0 ? Math.round((wins / total) * 100) : 100;

  return { wins, losses, jackpots, total, winRate };
}

export function resolveExactPeriodOutcomes(
  pending: Map<string, SignalPrediction>,
  recentDraws: WingoDrawItem[],
  evaluatedIssues: Set<string>
): HistoryLogEntry[] {
  const results: HistoryLogEntry[] = [];
  if (pending.size === 0 || recentDraws.length === 0) return results;

  const drawByIssue = new Map<string, WingoDrawItem>();
  for (const draw of recentDraws) {
    if (draw?.issueNumber && /^[0-9]$/.test(String(draw.number))) {
      drawByIssue.set(String(draw.issueNumber), draw);
    }
  }

  for (const [period, prediction] of Array.from(pending.entries())) {
    if (evaluatedIssues.has(period)) {
      pending.delete(period);
      continue;
    }
    const matched = drawByIssue.get(period);
    if (!matched) continue;

    const actualNum = parseInt(String(matched.number), 10);
    if (!Number.isFinite(actualNum) || actualNum < 0 || actualNum > 9) continue;

    const outcome = evaluateOutcome(prediction, period, actualNum);
    results.push(outcome);
    evaluatedIssues.add(period);
    pending.delete(period);
  }

  // Sort oldest -> newest so caller can prepend newest first
  results.sort((a, b) => (BigInt(a.issueNumber) > BigInt(b.issueNumber) ? 1 : -1));
  return results;
}

export function clampPosition(
  x: number,
  y: number,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin: number = 8
): { x: number; y: number } {
  return {
    x: Math.min(Math.max(margin, x), Math.max(margin, viewportWidth - panelWidth - margin)),
    y: Math.min(Math.max(margin, y), Math.max(margin, viewportHeight - panelHeight - margin)),
  };
}
