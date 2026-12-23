export type SignalType = 'BIG' | 'SMALL';

export type OutcomeStatus = 'WIN' | 'LOSS' | 'JACKPOT';

export type PredictionEngine = 'python-ml' | 'fallback-ts';

export interface MlModelVote {
  name: string;
  pBig: number;
  weight: number;
  accuracy: number;
}

export interface MlDetails {
  modelName: string;
  pBig: number;
  probability: number;
  sampleSize: number;
  streak: number;
  bigRatio: number;
  backtestWins?: number;
  backtestTotal?: number;
  backtestRate?: number;
  models: MlModelVote[];
}

export interface SignalPrediction {
  period: string;
  type: SignalType;
  num1: number;
  num2: number;
  confidence: string;
  engine?: PredictionEngine;
  mlDetails?: MlDetails;
}

export interface HistoryLogEntry {
  issueNumber: string;
  predictedType: SignalType;
  predictedNums: string;
  actualNum: number;
  actualBS: SignalType;
  status: OutcomeStatus;
}

export interface WingoDrawItem {
  issueNumber: string;
  number: string;
  color?: string;
  premium?: string;
}

export type WingoFeedSource = 'live' | 'live-client' | 'sync';

export interface WingoApiResponse {
  code: number;
  latest?: WingoDrawItem;
  recentDraws?: WingoDrawItem[];
  upcomingPeriod?: string;
  signal?: SignalPrediction | null;
  sessionExpired?: boolean;
  source?: WingoFeedSource;
}

export interface LicenseInfo {
  keyMasked: string;
  planLabel: string;
  expiresAt: number | null;
  node?: string;
}

export interface AuthStatusResponse {
  configured: boolean;
  mode: 'key';
  provider?: string;
}

export interface AuthVerifyResponse {
  ok: boolean;
  token?: string;
  license?: LicenseInfo;
  error?: string;
}

export interface AuthSessionResponse {
  valid: boolean;
  license?: LicenseInfo;
  error?: string;
}
