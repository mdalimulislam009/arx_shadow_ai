import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { ExternalLink, RotateCw } from 'lucide-react';
import type {
  AuthSessionResponse,
  HistoryLogEntry,
  LicenseInfo,
  OutcomeStatus,
  SignalPrediction,
  WingoApiResponse,
  WingoDrawItem,
  WingoFeedSource,
} from './types.ts';
import {
  clampPosition,
  getRemainingSeconds,
  resolveExactPeriodOutcomes,
} from './utils/wingoLogic.ts';
import { AmberBorderRing, BotMascot } from './components/Graphics.tsx';
import { PasswordGate } from './components/PasswordGate.tsx';
import { SignalBox } from './components/SignalBox.tsx';

const GAME_URL = 'https://neoxclub20.com/register?inviteCode=FG98KTN&from=web';
const WINGO_REAL_API_URL =
  'https://draw.ar-lottery01.com/WinGo/WinGo_30S/GetHistoryIssuePage.json';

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
  const [feedSource, setFeedSource] = useState<WingoFeedSource>('sync');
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
  const pendingPredictionsRef = useRef<Map<string, SignalPrediction>>(new Map());
  const evaluatedIssuesRef = useRef<Set<string>>(new Set());
  const isLockedRef = useRef(false);
  const tokenRef = useRef<string | null>(token);
  const outcomeTimerRef = useRef<number | null>(null);
  const isFetchingRef = useRef(false);
  const clientApiNextTryRef = useRef(0);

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
    const centerX = Math.max(8, Math.round((window.innerWidth - 196) / 2));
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
    const getViewportSize = () => ({
      w: window.visualViewport?.width ?? window.innerWidth,
      h: window.visualViewport?.height ?? window.innerHeight,
    });
    const onResize = () => {
      const { w: viewW, h: viewH } = getViewportSize();
      setPanelPos((prev) => {
        if (!prev) return prev;
        const w = panelRef.current?.offsetWidth ?? 196;
        const h = panelRef.current?.offsetHeight ?? 235;
        const next = clampPosition(prev.x, prev.y, w, h, viewW, viewH);
        panelPosRef.current = next;
        return next;
      });
      setBubblePos((prev) => {
        const next = clampPosition(prev.x, prev.y, 64, 68, viewW, viewH);
        bubblePosRef.current = next;
        return next;
      });
    };
    const onBlur = () => {
      dragCleanupRef.current?.();
      bubbleDragCleanupRef.current?.();
      if (iframeRef.current) {
        iframeRef.current.style.pointerEvents = 'auto';
      }
    };
    window.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
    };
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
    if (!evaluatedIssuesRef.current.has(sig.period)) {
      pendingPredictionsRef.current.set(sig.period, sig);
      // Keep pending map bounded
      if (pendingPredictionsRef.current.size > 12) {
        const oldestKey = pendingPredictionsRef.current.keys().next().value;
        if (oldestKey) pendingPredictionsRef.current.delete(oldestKey);
      }
    }
    isLockedRef.current = true;
    setCurrentPrediction(sig);
    setIsLocked(true);
  }, []);

  const pollWingo = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      let data: WingoApiResponse | null = null;
      const now = Date.now();

      // Try browser-direct fetch of the real ar-lottery01.com API when authenticated
      // (mobile/residential IPs succeed even if cloud server IP hits Cloudflare 403)
      if (tokenRef.current && now >= clientApiNextTryRef.current) {
        try {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 2500);
          const realRes = await fetch(
            `${WINGO_REAL_API_URL}?pageSize=50&pageNo=1&ts=${now}`,
            {
              signal: controller.signal,
              cache: 'no-store',
              headers: { Accept: 'application/json' },
            }
          );
          window.clearTimeout(timer);

          if (realRes.ok) {
            const realJson = (await realRes.json()) as {
              code?: number;
              data?: {
                list?: Array<{
                  issueNumber?: string | number;
                  number?: string | number;
                  colour?: string;
                  color?: string;
                  premium?: string | number;
                }>;
              };
            };
            const rawList = realJson?.data?.list;
            if (realJson?.code === 0 && Array.isArray(rawList) && rawList.length > 0) {
              const history: WingoDrawItem[] = rawList
                .slice(0, 50)
                .map((item) => {
                  const draw: WingoDrawItem = {
                    issueNumber: String(item.issueNumber ?? '').trim(),
                    number: String(item.number ?? '').trim(),
                  };
                  const col = item.color ?? item.colour;
                  if (typeof col === 'string' && col.trim()) {
                    draw.color = col.trim().slice(0, 24);
                  }
                  if (item.premium !== undefined && item.premium !== null) {
                    draw.premium = String(item.premium).trim().slice(0, 24);
                  }
                  return draw;
                })
                .filter(
                  (item) =>
                    /^\d{5,30}$/.test(item.issueNumber) && /^[0-9]$/.test(item.number)
                );

              if (history.length > 0) {
                const relayRes = await fetch('/api/wingo/predict', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${tokenRef.current}`,
                  },
                  body: JSON.stringify({ history }),
                });
                if (relayRes.ok || relayRes.status === 401) {
                  data = (await relayRes.json()) as WingoApiResponse;
                  clientApiNextTryRef.current = now + 2000;
                }
              }
            }
          } else {
            clientApiNextTryRef.current = now + 30_000;
          }
        } catch {
          // Back off on CORS / network failure and fall back to server polling
          clientApiNextTryRef.current = now + 30_000;
        }
      }

      if (!data) {
        const headers: Record<string, string> = {};
        if (tokenRef.current) {
          headers.Authorization = `Bearer ${tokenRef.current}`;
        }
        const res = await fetch('/api/wingo', { headers, cache: 'no-store' });
        if (!res.ok) {
          setApiConnected(false);
          return;
        }
        data = (await res.json()) as WingoApiResponse;
      }

      if (data?.sessionExpired) {
        tokenRef.current = null;
        isLockedRef.current = false;
        currentPredictionRef.current = null;
        pendingPredictionsRef.current.clear();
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
      if (data.source) {
        setFeedSource(data.source);
      }
      const latestIssue = String(data.latest.issueNumber);
      const upcoming = String(data.upcomingPeriod ?? '');
      const incomingSignal = data.signal ?? null;
      latestSignalRef.current = incomingSignal;

      // Exact-period WIN / JACKPOT / LOSS grading strictly against API JSON draws
      const drawsPool: WingoDrawItem[] = Array.isArray(data.recentDraws) && data.recentDraws.length > 0
        ? data.recentDraws
        : [data.latest];
      const newOutcomes = resolveExactPeriodOutcomes(
        pendingPredictionsRef.current,
        drawsPool,
        evaluatedIssuesRef.current
      );
      if (newOutcomes.length > 0) {
        const newestOutcome = newOutcomes[newOutcomes.length - 1];
        setHistoryLogs((prev) => [...newOutcomes.reverse(), ...prev].slice(0, 30));
        setLatestOutcome(newestOutcome);
        setShowOutcomeBanner(true);
        if (outcomeTimerRef.current !== null) {
          window.clearTimeout(outcomeTimerRef.current);
        }
        outcomeTimerRef.current = window.setTimeout(() => {
          setShowOutcomeBanner(false);
          outcomeTimerRef.current = null;
        }, 5000);
        playOutcomeChime(newestOutcome.status);
      }

      if (lastIssueRef.current !== latestIssue) {
        if (tokenRef.current && incomingSignal) {
          lockSignal(incomingSignal);
        } else if (lastIssueRef.current !== null) {
          isLockedRef.current = false;
          currentPredictionRef.current = null;
          setIsLocked(false);
          setCurrentPrediction(null);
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
    const width = el.offsetWidth || 196;
    const height = el.offsetHeight || 235;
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

  const [iframeKey, setIframeKey] = useState(0);
  const handleReloadGame = useCallback(() => {
    if (iframeRef.current) {
      iframeRef.current.style.pointerEvents = 'auto';
    }
    setIframeKey((prev) => prev + 1);
  }, []);

  return (
    <div className="fixed inset-0 flex flex-col w-full h-dvh overflow-hidden bg-[#02040b] pb-[env(safe-area-inset-bottom)]">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 20% 18%, rgba(168, 85, 247, 0.24), transparent 44%), radial-gradient(circle at 82% 22%, rgba(124, 58, 237, 0.22), transparent 44%), #02040b',
        }}
      />
      <main className="relative z-0 flex-1 min-h-0 w-full overflow-hidden">
        <iframe
          key={iframeKey}
          ref={iframeRef}
          src={GAME_URL}
          title="NEOXCLUB Registration & Game"
          scrolling="yes"
          className="block w-full h-full border-0 pointer-events-auto touch-auto bg-[#0b0714]"
          allow="clipboard-read; clipboard-write; fullscreen; autoplay"
        />
      </main>
      <footer className="relative z-20 h-9 shrink-0 px-3 bg-[#090414]/95 border-t border-purple-500/35 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleReloadGame}
          className="min-h-[26px] px-2.5 py-1 rounded-full bg-purple-950/80 border border-purple-400/40 text-[10px] font-display font-bold tracking-wide text-purple-100 hover:bg-purple-900/80 flex items-center gap-1 cursor-pointer active:scale-95 transition-transform"
          aria-label="Reload game frame"
        >
          <RotateCw className="w-3 h-3 text-purple-300" />
          <span>RELOAD</span>
        </button>
        <a
          href={GAME_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[26px] px-2.5 py-1 rounded-full gx-btn-hide text-[10px] font-display font-extrabold tracking-wide flex items-center gap-1 transition-transform active:scale-95 whitespace-nowrap"
        >
          <ExternalLink className="w-3 h-3 text-purple-700" />
          <span>OPEN NEOXCLUB</span>
        </a>
      </footer>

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
              feedSource={feedSource}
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
          <div className="relative w-14 h-14 rounded-full p-[2.5px] gx-amber-shell gx-amber-shell-round shadow-[0_0_24px_rgba(168,85,247,0.7)] transition-transform group-active:scale-95">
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
