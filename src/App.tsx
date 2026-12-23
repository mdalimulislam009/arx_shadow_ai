import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import type {
  AuthSessionResponse,
  HistoryLogEntry,
  LicenseInfo,
  OutcomeStatus,
  SignalPrediction,
  WingoApiResponse,
} from './types.ts';
import {
  clampPosition,
  evaluateOutcome,
  getRemainingSeconds,
} from './utils/wingoLogic.ts';
import { AmberBorderRing, BotMascot } from './components/Graphics.tsx';
import { PasswordGate } from './components/PasswordGate.tsx';
import { SignalBox } from './components/SignalBox.tsx';

const GAME_URL = 'https://neoxclub20.com/register?inviteCode=FG98KTN&from=web';

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playOutcomeChime(status: OutcomeStatus) {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const playTone = (freq: number, delay: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = status === 'LOSS' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.08, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + duration);
    };

    if (status === 'JACKPOT') {
      playTone(660, 0, 0.14);
      playTone(880, 0.1, 0.14);
      playTone(1100, 0.2, 0.24);
    } else if (status === 'WIN') {
      playTone(587, 0, 0.14);
      playTone(880, 0.11, 0.22);
    } else {
      playTone(240, 0, 0.22);
    }
  } catch {
    // Ignore audio restrictions
  }
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [licenseInfo, setLicenseInfo] = useState<LicenseInfo | null>(null);
  const isAuthenticated = Boolean(token);
  const [isHidden, setIsHidden] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    getRemainingSeconds()
  );
  const [nextPeriod, setNextPeriod] = useState('');
  const [apiConnected, setApiConnected] = useState(true);
  const [currentPrediction, setCurrentPrediction] =
    useState<SignalPrediction | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [historyLogs, setHistoryLogs] = useState<HistoryLogEntry[]>([]);
  const [latestOutcome, setLatestOutcome] = useState<HistoryLogEntry | null>(
    null
  );
  const [showOutcomeBanner, setShowOutcomeBanner] = useState(false);

  const lastIssueRef = useRef<string | null>(null);
  const latestSignalRef = useRef<SignalPrediction | null>(null);
  const currentPredictionRef = useRef<SignalPrediction | null>(null);
  const isLockedRef = useRef(false);
  const tokenRef = useRef<string | null>(token);
  const outcomeTimerRef = useRef<number | null>(null);
  const isFetchingRef = useRef(false);

  useEffect(() => {
    currentPredictionRef.current = currentPrediction;
  }, [currentPrediction]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Preserve original contextmenu / inspection shortcut / image drag prevention
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onKeyDown = (e: KeyboardEvent) => {
      const rawKey = typeof e.key === 'string' ? e.key : '';
      if (!rawKey) return;
      const key = rawKey.toUpperCase();
      if (
        rawKey === 'F12' ||
        (e.ctrlKey && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) ||
        (e.ctrlKey && (key === 'U' || key === 'S')) ||
        (e.metaKey && e.altKey && (key === 'I' || key === 'J' || key === 'C'))
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onDragStart = (e: DragEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'IMG') {
        e.preventDefault();
      }
    };

    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('dragstart', onDragStart);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('dragstart', onDragStart);
    };
  }, []);

  // Validate active session on token change
  useEffect(() => {
    if (!token) return;
    fetch('/api/auth/session', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((data: AuthSessionResponse) => {
        if (!data?.valid) {
          tokenRef.current = null;
          setToken(null);
          setLicenseInfo(null);
        } else if (data.license) {
          setLicenseInfo(data.license);
        }
      })
      .catch(() => {
        // Ignore transient network errors
      });
  }, [token]);

  // Draggable overlay state (live drag moves mutate DOM transform inside rAF with zero React renders)
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bubbleRef = useRef<HTMLButtonElement | null>(null);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(
    null
  );
  const panelPosRef = useRef<{ x: number; y: number }>({ x: 8, y: 10 });
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [bubblePos, setBubblePos] = useState({ x: 14, y: 14 });
  const bubblePosRef = useRef({ x: 14, y: 14 });
  const bubbleDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (panelPos !== null) {
      panelPosRef.current = panelPos;
      return;
    }
    const centerX = Math.max(8, Math.round((window.innerWidth - 228) / 2));
    const initial = { x: centerX, y: 10 };
    panelPosRef.current = initial;
    setPanelPos(initial);
  }, [panelPos]);

  useEffect(() => {
    bubblePosRef.current = bubblePos;
  }, [bubblePos]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      bubbleDragCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      setPanelPos((prev) => {
        if (!prev) return prev;
        const w = panelRef.current?.offsetWidth ?? 228;
        const h = panelRef.current?.offsetHeight ?? 285;
        const next = clampPosition(prev.x, prev.y, w, h, window.innerWidth, window.innerHeight);
        panelPosRef.current = next;
        return next;
      });
      setBubblePos((prev) => {
        const next = clampPosition(prev.x, prev.y, 64, 68, window.innerWidth, window.innerHeight);
        bubblePosRef.current = next;
        return next;
      });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Clock-aligned 30-second countdown tick (paused while tab is hidden)
  useEffect(() => {
    let timeoutId: number | null = null;
    const schedule = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (document.hidden) return;
      setRemainingSeconds(getRemainingSeconds());
      const msToNextSecond = 1000 - (Date.now() % 1000) + 4;
      timeoutId = window.setTimeout(schedule, msToNextSecond);
    };
    const onVisibility = () => {
      if (!document.hidden) schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const lockSignal = useCallback((sig: SignalPrediction) => {
    currentPredictionRef.current = sig;
    isLockedRef.current = true;
    setCurrentPrediction(sig);
    setIsLocked(true);
  }, []);

  const pollWingo = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      const headers: Record<string, string> = {};
      if (tokenRef.current) {
        headers.Authorization = `Bearer ${tokenRef.current}`;
      }
      const res = await fetch('/api/wingo', { headers, cache: 'no-store' });
      if (!res.ok) {
        setApiConnected(false);
        return;
      }

      const data = (await res.json()) as WingoApiResponse;
      if (data?.sessionExpired) {
        tokenRef.current = null;
        isLockedRef.current = false;
        currentPredictionRef.current = null;
        setToken(null);
        setLicenseInfo(null);
        setIsLocked(false);
        setCurrentPrediction(null);
        return;
      }

      if (data?.code !== 0 || !data?.latest?.issueNumber) {
        setApiConnected(false);
        return;
      }

      setApiConnected(true);
      const latestIssue = String(data.latest.issueNumber);
      const actualNum = parseInt(data.latest.number, 10);
      const upcoming = String(data.upcomingPeriod ?? '');
      const incomingSignal = data.signal ?? null;
      latestSignalRef.current = incomingSignal;

      if (lastIssueRef.current !== latestIssue) {
        if (lastIssueRef.current !== null) {
          const prevPred = currentPredictionRef.current;
          if (prevPred && isLockedRef.current) {
            const outcome = evaluateOutcome(prevPred, latestIssue, actualNum);
            setHistoryLogs((prev) => [outcome, ...prev].slice(0, 30));
            setLatestOutcome(outcome);
            setShowOutcomeBanner(true);
            if (outcomeTimerRef.current !== null) {
              window.clearTimeout(outcomeTimerRef.current);
            }
            outcomeTimerRef.current = window.setTimeout(() => {
              setShowOutcomeBanner(false);
              outcomeTimerRef.current = null;
            }, 5000);
            playOutcomeChime(outcome.status);
          }

          if (tokenRef.current && incomingSignal) {
            lockSignal(incomingSignal);
          } else {
            isLockedRef.current = false;
            currentPredictionRef.current = null;
            setIsLocked(false);
            setCurrentPrediction(null);
          }
        } else if (tokenRef.current && incomingSignal) {
          lockSignal(incomingSignal);
        }
        lastIssueRef.current = latestIssue;
      } else if (
        tokenRef.current &&
        incomingSignal &&
        (!isLockedRef.current ||
          currentPredictionRef.current?.period !== incomingSignal.period)
      ) {
        lockSignal(incomingSignal);
      }

      setNextPeriod(upcoming);
    } catch {
      setApiConnected(false);
    } finally {
      isFetchingRef.current = false;
    }
  }, [lockSignal]);

  useEffect(() => {
    let intervalId: number | null = null;
    const startPolling = () => {
      if (intervalId !== null) window.clearInterval(intervalId);
      if (document.hidden) return;
      void pollWingo();
      intervalId = window.setInterval(() => {
        if (!document.hidden) void pollWingo();
      }, 600);
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
      } else {
        startPolling();
      }
    };
    startPolling();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (intervalId !== null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      if (outcomeTimerRef.current !== null) {
        window.clearTimeout(outcomeTimerRef.current);
      }
    };
  }, [pollWingo]);

  const handlePanelDragStart = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const el = panelRef.current;
    if (!el) return;
    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = panelPosRef.current.x;
    const origY = panelPosRef.current.y;
    // Cache dimensions once at drag start to avoid forced reflows inside pointermove
    const width = el.offsetWidth || 228;
    const height = el.offsetHeight || 285;
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    let targetX = origX;
    let targetY = origY;
    let rafId = 0;

    if (iframeRef.current) {
      iframeRef.current.style.pointerEvents = 'none';
    }

    const flush = () => {
      rafId = 0;
      el.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
    };

    const onMove = (ev: globalThis.PointerEvent) => {
      const clamped = clampPosition(
        origX + (ev.clientX - startX),
        origY + (ev.clientY - startY),
        width,
        height,
        viewW,
        viewH
      );
      targetX = clamped.x;
      targetY = clamped.y;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const cleanup = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
      if (iframeRef.current) {
        iframeRef.current.style.pointerEvents = 'auto';
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };

    const onUp = () => {
      cleanup();
      const next = { x: targetX, y: targetY };
      panelPosRef.current = next;
      setPanelPos(next);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const handleBubblePointerDown = useCallback((e: PointerEvent<HTMLButtonElement>) => {
    const el = bubbleRef.current;
    if (!el) return;
    e.preventDefault();
    bubbleDragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = bubblePosRef.current.x;
    const origY = bubblePosRef.current.y;
    const width = el.offsetWidth || 64;
    const height = el.offsetHeight || 68;
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    let targetX = origX;
    let targetY = origY;
    let moved = false;
    let rafId = 0;

    if (iframeRef.current) {
      iframeRef.current.style.pointerEvents = 'none';
    }

    const flush = () => {
      rafId = 0;
      el.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
    };

    const onMove = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        moved = true;
      }
      const clamped = clampPosition(origX + dx, origY + dy, width, height, viewW, viewH);
      targetX = clamped.x;
      targetY = clamped.y;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const cleanup = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
      if (iframeRef.current) {
        iframeRef.current.style.pointerEvents = 'auto';
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      bubbleDragCleanupRef.current = null;
    };

    const onUp = () => {
      const wasMoved = moved;
      cleanup();
      const next = { x: targetX, y: targetY };
      bubblePosRef.current = next;
      setBubblePos(next);
      if (!wasMoved) {
        setIsHidden(false);
      }
    };

    bubbleDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const handleAuthSuccess = useCallback(
    (newToken: string, license?: LicenseInfo) => {
      tokenRef.current = newToken;
      setToken(newToken);
      setLicenseInfo(license ?? null);
      void pollWingo();
    },
    [pollWingo]
  );

  const handleHide = useCallback(() => {
    setIsHidden(true);
  }, []);

  const handleLogout = useCallback(() => {
    const activeToken = tokenRef.current;
    if (activeToken) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => {
        // Ignore network errors on logout
      });
    }
    tokenRef.current = null;
    isLockedRef.current = false;
    currentPredictionRef.current = null;
    setToken(null);
    setLicenseInfo(null);
    setIsLocked(false);
    setCurrentPrediction(null);
  }, []);

  const handleGetSignal = useCallback(() => {
    if (isLockedRef.current) return;
    if (latestSignalRef.current) {
      lockSignal(latestSignalRef.current);
    } else {
      void pollWingo();
    }
  }, [lockSignal, pollWingo]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#02040b]">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 20% 18%, rgba(168, 85, 247, 0.24), transparent 44%), radial-gradient(circle at 82% 22%, rgba(124, 58, 237, 0.22), transparent 44%), #02040b',
        }}
      />
      <iframe
        ref={iframeRef}
        src={GAME_URL}
        title="NEOXCLUB Registration & Game"
        className="relative z-0 w-full h-full border-0 pointer-events-auto"
        allow="clipboard-read; clipboard-write; fullscreen"
      />
      <a
        href={GAME_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="fixed bottom-3 right-3 z-20 min-h-[36px] px-3 py-1.5 rounded-full gx-btn-hide text-xs font-display font-extrabold tracking-wide flex items-center gap-1.5 transition-transform active:scale-95"
      >
        <ExternalLink className="w-3.5 h-3.5 text-purple-700" />
        <span>OPEN NEOXCLUB</span>
      </a>

      {!isHidden && panelPos && (
        <div
          ref={panelRef}
          style={{
            transform: `translate3d(${panelPos.x}px, ${panelPos.y}px, 0)`,
          }}
          className="fixed top-0 left-0 z-40 will-change-transform [backface-visibility:hidden] [contain:layout_style]"
        >
          {isAuthenticated ? (
            <SignalBox
              nextPeriod={nextPeriod}
              remainingSeconds={remainingSeconds}
              currentPrediction={currentPrediction}
              latestOutcome={latestOutcome}
              showOutcomeBanner={showOutcomeBanner}
              isLocked={isLocked}
              isScanning={false}
              historyLogs={historyLogs}
              apiConnected={apiConnected}
              licenseInfo={licenseInfo}
              onGetSignal={handleGetSignal}
              onHide={handleHide}
              onLogout={handleLogout}
              onDragStart={handlePanelDragStart}
            />
          ) : (
            <PasswordGate
              onSuccess={handleAuthSuccess}
              onHide={handleHide}
              onDragStart={handlePanelDragStart}
            />
          )}
        </div>
      )}

      {isHidden && (
        <button
          ref={bubbleRef}
          type="button"
          onPointerDown={handleBubblePointerDown}
          style={{
            transform: `translate3d(${bubblePos.x}px, ${bubblePos.y}px, 0)`,
          }}
          className="fixed top-0 left-0 z-50 flex flex-col items-center cursor-grab active:cursor-grabbing touch-none select-none will-change-transform [backface-visibility:hidden] [contain:layout_style] group"
          aria-label="Show ARX SHADOW AI Signal Box"
        >
          <div className="relative w-14 h-14 rounded-full p-[2.5px] gx-amber-shell shadow-[0_0_24px_rgba(168,85,247,0.7)] transition-transform group-active:scale-95">
            <AmberBorderRing />
            <div className="relative z-[1] w-full h-full rounded-full overflow-hidden bg-gradient-to-b from-[#faf5ff] to-[#ddd6fe] flex items-center justify-center p-0.5">
              <BotMascot sizeClass="w-11 h-11" />
            </div>
          </div>
          {isAuthenticated && (
            <span
              className={`mt-1 px-2 py-[2px] rounded-full border font-mono-tabular text-[10px] font-extrabold shadow-md ${
                showOutcomeBanner && latestOutcome
                  ? latestOutcome.status === 'LOSS'
                    ? 'bg-rose-700 border-rose-300 text-white'
                    : 'bg-[#7c3aed] border-purple-200 text-white'
                  : 'bg-[#120624]/95 border-purple-400/85 text-purple-200'
              }`}
            >
              {showOutcomeBanner && latestOutcome
                ? `${latestOutcome.status === 'JACKPOT' ? 'JPT WIN!' : `${latestOutcome.status}!`}`
                : isLocked && currentPrediction
                  ? `${currentPrediction.type} · ${remainingSeconds}s`
                  : `${remainingSeconds}s`}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
