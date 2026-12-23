import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChevronsRight,
  Clock,
  EyeOff,
  Lock,
  LockOpen,
  LogOut,
  Play,
  Settings,
  ShieldCheck,
  Trophy,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { HistoryLogEntry, LicenseInfo, SignalPrediction, WingoFeedSource } from '../types.ts';
import { calculateStats } from '../utils/wingoLogic.ts';
import { AmberBorderRing, AmberRays, BotMascot, SignalLogoSpinner } from './Graphics.tsx';

interface SignalBoxProps {
  nextPeriod: string;
  remainingSeconds: number;
  currentPrediction: SignalPrediction | null;
  latestOutcome: HistoryLogEntry | null;
  showOutcomeBanner: boolean;
  isLocked: boolean;
  isScanning: boolean;
  historyLogs: HistoryLogEntry[];
  apiConnected: boolean;
  feedSource?: WingoFeedSource;
  licenseInfo?: LicenseInfo | null;
  onGetSignal: () => void;
  onHide: () => void;
  onLogout: () => void;
  onDragStart: (e: PointerEvent<HTMLDivElement>) => void;
}

export const SignalBox = memo(function SignalBox({
  nextPeriod,
  remainingSeconds,
  currentPrediction,
  latestOutcome,
  showOutcomeBanner,
  isLocked,
  historyLogs,
  apiConnected,
  feedSource = 'sync',
  licenseInfo,
  onGetSignal,
  onHide,
  onLogout,
  onDragStart,
}: SignalBoxProps) {
  const [showAdmin, setShowAdmin] = useState(false);
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  const periodTail5 = nextPeriod ? nextPeriod.slice(-5) : '-----';
  const periodTail4 = nextPeriod ? `#${nextPeriod.slice(-4)}` : '#----';
  const isUrgent = remainingSeconds <= 5;
  const isPythonMl = currentPrediction?.engine === 'python-ml';
  const mlDetails = currentPrediction?.mlDetails ?? null;
  const confidence = currentPrediction?.confidence ?? '--.-';
  const activeType = isLocked && currentPrediction ? currentPrediction.type : null;

  const { wins, losses, jackpots, winRate } = useMemo(
    () => calculateStats(historyLogs),
    [historyLogs]
  );

  // High-refresh GPU-composited countdown bar (zero React re-renders, zero layout/paint)
  useEffect(() => {
    if (showAdmin) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const updateBar = () => {
      const el = progressBarRef.current;
      if (!el) return;
      const msInCycle = Date.now() % 30000;
      const scale = Math.max(0, Math.min(1, (30000 - msInCycle) / 30000));
      el.style.transform = `scaleX(${scale})`;
    };

    updateBar();
    if (reducedMotion) return;

    let rafId = 0;
    const loop = () => {
      if (!document.hidden) {
        updateBar();
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [showAdmin]);

  return (
    <div className="gx-amber-shell relative w-[196px] select-none">
      <AmberBorderRing />
      <div className="gx-amber-canvas relative overflow-hidden p-1 text-slate-900">
        <AmberRays />
        <div className="relative z-10">
          <div
            onPointerDown={onDragStart}
            className="flex items-start justify-between gap-1 cursor-grab active:cursor-grabbing touch-none"
            title="Drag to move"
          >
            <BotMascot sizeClass="w-[34px] h-[34px]" />
            <div className="flex-1 flex flex-col items-center min-w-0">
              <div className="font-display text-[10px] leading-none font-extrabold tracking-widest uppercase italic text-[#091124] truncate">
                ARX
              </div>
              <div className="font-display text-[13px] leading-[0.98] font-extrabold tracking-wide uppercase italic gx-brand-shuvo whitespace-nowrap">
                SHADOW AI
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className="gx-pill-live px-1.5 py-[1.5px] rounded-full text-[6.5px] font-display font-bold tracking-wide text-white flex items-center gap-0.5 whitespace-nowrap">
                  <Play className="w-2 h-2 fill-white" />
                  <span>
                    {!apiConnected
                      ? 'OFFLINE'
                      : feedSource === 'sync'
                        ? 'SYNC MODE'
                        : 'REAL LIVE'}
                  </span>
                </span>
                <span className="gx-pill-open px-1.5 py-[1.5px] rounded-full text-[6.5px] font-display font-bold tracking-wide text-white flex items-center gap-0.5 whitespace-nowrap">
                  {isLocked ? (
                    <Lock className="w-2 h-2" />
                  ) : (
                    <LockOpen className="w-2 h-2" />
                  )}
                  <span>{isLocked ? 'LOCK' : 'OPEN'}</span>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAdmin((prev) => !prev)}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-900/75 hover:text-slate-950 transition-colors cursor-pointer shrink-0"
              aria-label="Win Loss Admin Panel"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>

          {showAdmin ? (
            <div className="mt-1.5 rounded-xl bg-[#160829]/95 border border-purple-400/70 p-2 text-white shadow-lg">
              <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-white/10">
                <span className="font-display text-[9px] font-extrabold tracking-wider uppercase text-purple-300">
                  WIN LOSS ADMIN PANEL
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onLogout}
                    className="px-1.5 py-0.5 rounded bg-rose-600 text-[8px] font-bold text-white flex items-center gap-0.5 cursor-pointer"
                    title="Lock Password Gate"
                  >
                    <LogOut className="w-2.5 h-2.5" />
                    <span>Lock</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAdmin(false)}
                    className="w-4 h-4 rounded bg-slate-800 text-white flex items-center justify-center cursor-pointer"
                    aria-label="Close Admin Panel"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>

              {licenseInfo && (
                <div className="mb-1.5 rounded-md bg-emerald-950/55 border border-emerald-400/40 px-1.5 py-1 flex items-center justify-between gap-1 text-[7.5px] font-mono-tabular">
                  <div className="min-w-0">
                    <div className="text-emerald-300 font-bold truncate">
                      {licenseInfo.keyMasked}
                    </div>
                    <div className="text-emerald-100/75 truncate">
                      {licenseInfo.planLabel}
                    </div>
                  </div>
                  <div className="text-right shrink-0 text-emerald-200 font-semibold">
                    {licenseInfo.expiresAt
                      ? new Date(licenseInfo.expiresAt).toLocaleDateString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                        })
                      : 'LIFETIME'}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-1 mb-1.5 text-center">
                <div className="rounded-md bg-emerald-950/80 border border-emerald-500/45 py-1">
                  <div className="text-[7px] font-display text-emerald-300 uppercase">
                    WINS
                  </div>
                  <div className="font-mono-tabular text-xs font-extrabold text-emerald-400">
                    {wins}
                  </div>
                </div>
                <div className="rounded-md bg-rose-950/80 border border-rose-500/45 py-1">
                  <div className="text-[7px] font-display text-rose-300 uppercase">
                    LOSS
                  </div>
                  <div className="font-mono-tabular text-xs font-extrabold text-rose-400">
                    {losses}
                  </div>
                </div>
                <div className="rounded-md bg-purple-950/80 border border-purple-500/45 py-1">
                  <div className="text-[7px] font-display text-purple-300 uppercase">
                    RATE ({jackpots}J)
                  </div>
                  <div className="font-mono-tabular text-xs font-extrabold text-purple-300">
                    {winRate}%
                  </div>
                </div>
              </div>

              {mlDetails && (
                <div className="mb-1.5 rounded-md bg-purple-950/60 border border-purple-400/40 p-1.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-display text-[7px] font-bold uppercase tracking-wider text-purple-200">
                      PY-ML v2 ({mlDetails.sampleSize}N)
                    </span>
                    <span className="font-mono-tabular text-[7px] font-bold text-fuchsia-300">
                      P(B){Math.round(mlDetails.pBig * 100)}%
                      {mlDetails.backtestTotal ? ` · BT ${mlDetails.backtestRate}%` : ''}
                    </span>
                  </div>
                  <div className="space-y-0.5 text-[7.5px] font-mono-tabular">
                    {mlDetails.models.map((m) => (
                      <div key={m.name} className="flex items-center justify-between gap-2 text-purple-100/90">
                        <span className="font-semibold text-purple-100 whitespace-nowrap">{m.name}</span>
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <span className="text-purple-300/75">w:{Math.round(m.weight * 100)}%</span>
                          <span
                            className={
                              m.pBig >= 0.5 ? 'text-fuchsia-300 font-bold w-7 text-right' : 'text-cyan-300 font-bold w-7 text-right'
                            }
                          >
                            {Math.round(m.pBig * 100)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="cyber-scroll max-h-[118px] overflow-y-auto">
                {historyLogs.length === 0 ? (
                  <div className="py-4 text-center text-[9px] text-purple-100/80">
                    No completed periods recorded yet.
                  </div>
                ) : (
                  <table className="w-full text-[8.5px] border-collapse">
                    <thead>
                      <tr className="text-purple-300 border-b border-white/15">
                        <th className="py-1 text-left">PRD</th>
                        <th className="py-1 text-center">PRED</th>
                        <th className="py-1 text-center">ACT</th>
                        <th className="py-1 text-right">STAT</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono-tabular">
                      {historyLogs.map((row) => (
                        <tr key={row.issueNumber} className="border-b border-white/10">
                          <td className="py-1 text-left">
                            {row.issueNumber.slice(-3)}
                          </td>
                          <td
                            className={`py-1 text-center font-bold ${
                              row.predictedType === 'BIG'
                                ? 'text-purple-300'
                                : 'text-cyan-300'
                            }`}
                          >
                            {row.predictedType}
                          </td>
                          <td className="py-1 text-center">
                            {row.actualNum}({row.actualBS[0]})
                          </td>
                          <td className="py-1 text-right font-bold">
                            {row.status === 'JACKPOT' && (
                              <span className="text-fuchsia-300">JPT</span>
                            )}
                            {row.status === 'WIN' && (
                              <span className="text-emerald-400">WIN</span>
                            )}
                            {row.status === 'LOSS' && (
                              <span className="text-rose-400">LOSS</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mt-1.5 flex items-center justify-between rounded-full bg-white/95 border border-purple-300/80 px-1.5 py-0.5 shadow-sm">
                <div className="flex items-center gap-1">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#1a0b2e] flex items-center justify-center">
                    <Lock className="w-2 h-2 text-purple-300" />
                  </span>
                  <span className="font-display text-[8.5px] font-extrabold tracking-wide uppercase text-slate-900">
                    {isLocked ? 'SIGNAL LOCKED' : 'AUTO LOCK'}
                  </span>
                </div>
                <span className="font-mono-tabular text-[8.5px] font-extrabold text-purple-200 bg-[#120624] rounded-full px-1.5 py-[1.5px] leading-none">
                  {periodTail4}
                </span>
              </div>

              {latestOutcome ? (
                <div
                  className={`${
                    showOutcomeBanner ? 'animate-outcome' : ''
                  } mt-1 rounded-full px-1.5 py-[2.5px] flex items-center justify-between text-white ${
                    latestOutcome.status === 'JACKPOT'
                      ? 'gx-outcome-jackpot'
                      : latestOutcome.status === 'WIN'
                        ? 'gx-outcome-win'
                        : 'gx-outcome-loss'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    {latestOutcome.status === 'JACKPOT' ? (
                      <Trophy className="w-3 h-3 text-white shrink-0" />
                    ) : latestOutcome.status === 'WIN' ? (
                      <CheckCircle2 className="w-3 h-3 text-white shrink-0" />
                    ) : (
                      <XCircle className="w-3 h-3 text-white shrink-0" />
                    )}
                    <span className="font-display text-[9.5px] font-extrabold tracking-wider uppercase">
                      {latestOutcome.status === 'JACKPOT'
                        ? 'JACKPOT!'
                        : latestOutcome.status === 'WIN'
                          ? 'WIN!'
                          : 'LOSS!'}
                    </span>
                  </div>
                  <span className="font-mono-tabular text-[8px] font-extrabold bg-[#160829]/85 rounded-full px-1.5 py-[1.5px] leading-none flex items-center gap-1">
                    <span>
                      #{latestOutcome.issueNumber.slice(-3)} · {latestOutcome.actualNum}
                    </span>
                    <span
                      className={
                        latestOutcome.actualBS === 'BIG'
                          ? 'text-fuchsia-300'
                          : 'text-cyan-300'
                      }
                    >
                      {latestOutcome.actualBS}
                    </span>
                  </span>
                </div>
              ) : (
                <div className="mt-1 rounded-full px-2 py-[2.5px] flex items-center justify-between text-white gx-outcome-wait">
                  <span className="font-display text-[8px] font-extrabold tracking-wider uppercase">
                    WINGO 30S LIVE
                  </span>
                  <span className="font-mono-tabular text-[7.5px] font-bold bg-[#160829]/75 rounded-full px-1.5 py-[1px]">
                    {isPythonMl ? 'PYTHON ML' : 'AUTO SIGNAL'}
                  </span>
                </div>
              )}

              <div
                className={`mt-1 relative overflow-hidden rounded-lg px-1.5 py-0.5 flex items-center gap-1 transition-colors ${
                  activeType === 'BIG'
                    ? 'gx-banner-big'
                    : activeType === 'SMALL'
                      ? 'gx-banner-small'
                      : 'gx-banner-scan'
                }`}
              >
                <div className="animate-shimmer absolute inset-y-0 w-9 bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
                <SignalLogoSpinner
                  type={activeType ?? undefined}
                  isScanning={false}
                  sizeClass="w-8 h-8 relative z-10"
                />
                <ChevronsRight className="w-3 h-3 text-white shrink-0 relative z-10" />
                <div className="flex-1 text-center leading-none relative z-10 min-w-0">
                  <div className="text-[6px] font-display font-bold tracking-widest uppercase text-purple-100/95">
                    {isPythonMl ? 'PY-ML v2 30S' : 'LIVE 30S'}
                  </div>
                  <div className="font-display text-[17px] leading-tight font-extrabold tracking-wider uppercase text-white drop-shadow-[0_2px_3px_rgba(0,0,0,0.65)]">
                    {activeType ?? 'READY'}
                  </div>
                  <div className="font-mono-tabular text-[6.5px] font-bold text-purple-100 tracking-tight truncate">
                    {isLocked && currentPrediction
                      ? `NO.[${currentPrediction.num1},${currentPrediction.num2}] · #${(currentPrediction.period || nextPeriod || periodTail5).slice(-4)}`
                      : `PRD #${(nextPeriod || '----').slice(-4)}`}
                  </div>
                </div>
              </div>

              <div className="mt-1 flex items-center justify-between rounded-lg bg-white/90 border border-purple-300/80 px-1.5 py-0.5 shadow-2xs">
                <div className="flex items-center gap-0.5">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <span
                      key={idx}
                      className={`w-2 h-2 rounded-xs skew-x-[-16deg] ${
                        idx < 4
                          ? 'bg-gradient-to-b from-[#c084fc] to-[#7c3aed]'
                          : 'bg-gradient-to-b from-[#581c87] to-[#2e1065]'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  {latestOutcome && (
                    <span
                      className={`font-display text-[6.5px] font-extrabold uppercase px-1 py-[1px] rounded-full whitespace-nowrap ${
                        latestOutcome.status === 'LOSS'
                          ? 'bg-rose-600 text-white'
                          : latestOutcome.status === 'JACKPOT'
                            ? 'bg-fuchsia-600 text-white'
                            : 'bg-[#7c3aed] text-white'
                      }`}
                    >
                      {latestOutcome.status === 'JACKPOT'
                        ? 'JPT'
                        : latestOutcome.status}
                    </span>
                  )}
                  <div className="font-display text-[8.5px] font-extrabold tracking-wide whitespace-nowrap">
                    <span className="text-slate-900">WIN: </span>
                    <span className="font-mono-tabular text-emerald-600">
                      {confidence}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-1 flex items-center justify-between gap-0.5 text-[6.5px] font-display font-extrabold tracking-tight text-slate-900">
                <span className="flex items-center gap-0.5 whitespace-nowrap">
                  <Zap className="w-2.5 h-2.5 fill-purple-500 text-purple-700" />
                  <span>{isPythonMl ? 'PY-ML' : 'SYNC'}</span>
                </span>
                <span className="text-purple-700/60">|</span>
                <span className="flex items-center gap-0.5 whitespace-nowrap">
                  <ShieldCheck className="w-2.5 h-2.5 text-emerald-600" />
                  <span>{mlDetails ? `${mlDetails.sampleSize} DRAWS` : 'READY'}</span>
                </span>
                <span className="bg-white border border-purple-300 rounded-full px-1.5 py-[1.5px] shadow-2xs flex items-center gap-0.5 font-mono-tabular text-[7px] font-extrabold whitespace-nowrap text-slate-900">
                  <Clock
                    className={`w-2.5 h-2.5 ${
                      isUrgent ? 'text-rose-600' : 'text-purple-600'
                    }`}
                  />
                  <span className={isUrgent ? 'text-rose-600' : 'text-slate-900'}>
                    {remainingSeconds}s LEFT
                  </span>
                </span>
              </div>

              <div className="mt-1 grid grid-cols-12 gap-1">
                <button
                  type="button"
                  onClick={onHide}
                  className="col-span-5 gx-btn-hide h-6 rounded-full font-display text-[9px] font-extrabold tracking-wider uppercase italic flex items-center justify-center gap-0.5 transition-transform active:scale-[0.96] cursor-pointer"
                >
                  <EyeOff className="w-2.5 h-2.5 text-purple-700" />
                  <span>HIDE</span>
                </button>
                <button
                  type="button"
                  onClick={onGetSignal}
                  disabled={isLocked}
                  className={`col-span-7 relative overflow-hidden h-6 rounded-full font-display text-[9px] font-extrabold tracking-wider uppercase italic flex items-center justify-center gap-0.5 transition-transform ${
                    isLocked
                      ? 'gx-btn-locked cursor-not-allowed'
                      : 'gx-btn-scan-orange active:scale-[0.96] cursor-pointer'
                  }`}
                >
                  <div className="animate-shimmer absolute inset-y-0 w-7 bg-gradient-to-r from-transparent via-white/35 to-transparent pointer-events-none" />
                  {isLocked ? (
                    <>
                      <Lock className="w-2.5 h-2.5 text-purple-200 relative z-10" />
                      <span className="relative z-10">LOCKED</span>
                    </>
                  ) : (
                    <>
                      <BarChart3 className="w-2.5 h-2.5 relative z-10" />
                      <span className="relative z-10">ANALYZER</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mt-1 flex items-center justify-between gap-1">
                <div className="gx-timer-pod flex-1 px-1.5 py-0.5 text-center">
                  <div className="flex items-center justify-between text-[5.5px] font-display font-bold tracking-widest uppercase text-purple-200">
                    <span>TIMER</span>
                    <span>30S</span>
                  </div>
                  <div
                    className={`font-mono-tabular text-[11px] leading-tight font-extrabold ${
                      isUrgent ? 'text-rose-400' : 'text-purple-300'
                    }`}
                  >
                    00:{remainingSeconds < 10 ? '0' : ''}
                    {remainingSeconds}
                  </div>
                  <div className="mt-0.5 w-full h-1 bg-purple-950 rounded-full overflow-hidden">
                    <div
                      ref={progressBarRef}
                      className={`h-full w-full origin-left will-change-transform rounded-full ${
                        isUrgent
                          ? 'bg-gradient-to-r from-rose-500 to-fuchsia-400'
                          : 'bg-gradient-to-r from-fuchsia-300 to-purple-500'
                      }`}
                      style={{ transform: `scaleX(${remainingSeconds / 30})` }}
                    />
                  </div>
                </div>

                <div className="gx-timer-pod flex-1 px-1.5 py-0.5 text-center">
                  <div className="flex items-center justify-between text-[5.5px] font-display font-bold tracking-widest uppercase text-purple-200">
                    <span>PERIOD</span>
                    <span className="text-fuchsia-300">LIVE</span>
                  </div>
                  <div className="font-mono-tabular text-[11px] leading-tight font-extrabold text-purple-300">
                    {periodTail5}
                  </div>
                  <div className="mt-0.5 text-[5.5px] font-mono-tabular text-purple-100/80 tracking-wider">
                    WINGO 30S
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
});
