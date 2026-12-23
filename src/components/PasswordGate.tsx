import { memo, useState, type FormEvent, type PointerEvent } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Play, ShieldCheck } from 'lucide-react';
import type { AuthVerifyResponse, LicenseInfo } from '../types.ts';
import { AmberBorderRing, AmberRays, BotMascot } from './Graphics.tsx';

interface PasswordGateProps {
  onSuccess: (token: string, license?: LicenseInfo) => void;
  onHide: () => void;
  onDragStart: (e: PointerEvent<HTMLDivElement>) => void;
}

const DEVICE_ID_STORAGE_KEY = 'arx_device_id';

function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof window.crypto?.randomUUID === 'function'
        ? `arx-${window.crypto.randomUUID()}`
        : `arx-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `arx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function getDeviceName(): string {
  try {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android Browser';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS Safari';
    if (/Edg/i.test(ua)) return 'Edge Desktop';
    if (/Chrome/i.test(ua)) return 'Chrome Desktop';
    if (/Firefox/i.test(ua)) return 'Firefox Desktop';
    return 'Web Browser';
  } catch {
    return 'Web Browser';
  }
}

export const PasswordGate = memo(function PasswordGate({
  onSuccess,
  onHide,
  onDragStart,
}: PasswordGateProps) {
  const [licenseKey, setLicenseKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');
  const [shaking, setShaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const triggerError = (msg: string) => {
    setError(msg);
    setShaking(true);
    setTimeout(() => setShaking(false), 400);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = licenseKey.trim();
    if (!trimmed) {
      triggerError('Enter license key');
      return;
    }

    if (trimmed.length < 3) {
      triggerError('Invalid license key');
      return;
    }

    setSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const deviceName = getDeviceName();
      const response = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: trimmed, deviceId, deviceName }),
      });
      const data = (await response.json()) as AuthVerifyResponse;

      if (!response.ok || !data?.ok || !data?.token) {
        triggerError(data?.error || 'Invalid license key');
        return;
      }

      setError('');
      onSuccess(data.token, data.license);
    } catch {
      triggerError('Connection error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`gx-amber-shell relative w-[228px] select-none transition-transform duration-150 ${
        shaking ? 'animate-shake' : ''
      }`}
    >
      <AmberBorderRing />
      <div className="gx-amber-canvas relative overflow-hidden p-1.5 text-slate-900">
        <AmberRays />
        <div className="relative z-10">
          <div
            onPointerDown={onDragStart}
            className="flex items-start justify-between gap-1 cursor-grab active:cursor-grabbing touch-none"
            title="Drag to move"
          >
            <BotMascot sizeClass="w-[48px] h-[48px]" />
            <div className="flex-1 flex flex-col items-center min-w-0 pt-0.5">
              <div className="font-display text-[12px] leading-none font-extrabold tracking-widest uppercase italic text-[#091124]">
                ARX
              </div>
              <div className="font-display text-[15px] leading-[0.98] font-extrabold tracking-wide uppercase italic gx-brand-shuvo whitespace-nowrap">
                SHADOW AI
              </div>
              <div className="mt-1 flex items-center gap-1">
                <span className="gx-pill-live px-1.5 py-[1.5px] rounded-full text-[6.5px] font-display font-bold tracking-wide text-white flex items-center gap-0.5 whitespace-nowrap">
                  <Play className="w-2 h-2 fill-white" />
                  <span>WINGO LIVE</span>
                </span>
                <span className="gx-pill-open px-1.5 py-[1.5px] rounded-full text-[6.5px] font-display font-bold tracking-wide text-white flex items-center gap-0.5 whitespace-nowrap">
                  <Lock className="w-2 h-2" />
                  <span>KEY</span>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onHide}
              onPointerDown={(e) => e.stopPropagation()}
              className="gx-btn-hide px-1.5 py-0.5 rounded-full text-[7.5px] font-display font-extrabold tracking-wide uppercase italic flex items-center gap-0.5 cursor-pointer shrink-0"
              aria-label="Hide Signal Box"
            >
              <EyeOff className="w-2.5 h-2.5 text-purple-700" />
              <span>HIDE</span>
            </button>
          </div>

          <div className="mt-1.5 flex items-center justify-between rounded-full bg-white/95 border border-purple-300/80 px-1.5 py-0.5 shadow-sm">
            <div className="flex items-center gap-1">
              <span className="w-3.5 h-3.5 rounded-full bg-[#1a0b2e] flex items-center justify-center">
                <KeyRound className="w-2 h-2 text-purple-300" />
              </span>
              <span className="font-display text-[8.5px] font-extrabold tracking-wide uppercase text-slate-900">
                VIP KEY LOGIN
              </span>
            </div>
            <span className="font-mono-tabular text-[8px] font-extrabold text-purple-200 bg-[#120624] rounded-full px-1.5 py-[1.5px] leading-none">
              PAID
            </span>
          </div>

          <form onSubmit={handleSubmit} className="mt-1.5 space-y-1.5">
            <div className="relative flex items-center rounded-full bg-white/95 border border-purple-400 shadow-2xs focus-within:border-[#7c3aed] transition-colors">
              <div className="pl-2 pr-1 text-[#6d28d9]">
                <KeyRound className="w-3 h-3" />
              </div>
              <input
                type={showKey ? 'text' : 'password'}
                value={licenseKey}
                onChange={(e) => {
                  setLicenseKey(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Enter License Key..."
                aria-label="License key"
                autoComplete="off"
                spellCheck={false}
                className="w-full py-1 bg-transparent font-mono-tabular text-[9.5px] font-bold text-slate-900 placeholder:font-sans placeholder:font-semibold placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                className="w-5 h-5 mr-0.5 rounded-full bg-purple-100 flex items-center justify-center text-purple-900 hover:bg-purple-200 cursor-pointer"
                aria-label={showKey ? 'Hide license key' : 'Show license key'}
              >
                {showKey ? (
                  <EyeOff className="w-2.5 h-2.5" />
                ) : (
                  <Eye className="w-2.5 h-2.5" />
                )}
              </button>
            </div>

            {error && (
              <p
                role="alert"
                className="text-[9px] font-bold text-rose-700 bg-rose-100 border border-rose-300 rounded-md py-0.5 px-2 text-center"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="gx-btn-scan-orange relative overflow-hidden w-full h-7 rounded-full font-display text-[10.5px] font-extrabold tracking-wider text-white uppercase italic flex items-center justify-center gap-1.5 transition-transform active:scale-[0.97] cursor-pointer disabled:opacity-75"
            >
              <div className="animate-shimmer absolute inset-y-0 w-7 bg-gradient-to-r from-transparent via-white/35 to-transparent pointer-events-none" />
              <span className="w-3.5 h-3.5 rounded-full border border-white flex items-center justify-center relative z-10">
                <ArrowRight className="w-2 h-2 stroke-[2.8]" />
              </span>
              <span className="relative z-10">
                {submitting ? 'VERIFYING KEY...' : 'VERIFY & UNLOCK'}
              </span>
            </button>
          </form>

          <div className="mt-1.5 pt-1 border-t border-purple-400/50 flex items-center justify-center gap-1 text-[7px] font-display font-bold uppercase tracking-wide text-slate-800 whitespace-nowrap">
            <ShieldCheck className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
            <span>FIREBASE KEY AUTH · DEVICE LOCKED</span>
          </div>
        </div>
      </div>
    </div>
  );
});
