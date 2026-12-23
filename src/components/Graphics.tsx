import { memo, useState } from 'react';
import type { SignalType } from '../types.ts';

export const LOGO_IMAGE_URL =
  'https://i.ibb.co.com/MygXnkkh/file-000000000fbc8208b723c2450ce95058.png';

type LogoStatus = 'idle' | 'loaded' | 'failed';
let cachedLogoStatus: LogoStatus = 'idle';

export const AmberBorderRing = memo(function AmberBorderRing() {
  return (
    <div className="gx-amber-ring-clip" aria-hidden="true">
      <div className="gx-amber-ring-spin" />
    </div>
  );
});

export const CrownSvg = memo(function CrownSvg({
  className = 'w-7 h-4',
}: {
  className?: string;
}) {
  return (
    <svg viewBox="0 0 68 42" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="crownGoldMain" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="45%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>
      <path
        d="M8 33 L4 11 L21 22 L34 5 L47 22 L64 11 L60 33 Z"
        fill="url(#crownGoldMain)"
        stroke="#78350f"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <rect
        x="8"
        y="32"
        width="52"
        height="5.5"
        rx="2.5"
        fill="url(#crownGoldMain)"
        stroke="#78350f"
        strokeWidth="1.1"
      />
      <circle cx="34" cy="4.5" r="3.2" fill="#fde047" stroke="#78350f" strokeWidth="0.9" />
      <circle cx="4.5" cy="10.5" r="2.5" fill="#fde047" stroke="#78350f" strokeWidth="0.8" />
      <circle cx="63.5" cy="10.5" r="2.5" fill="#fde047" stroke="#78350f" strokeWidth="0.8" />
      <circle cx="34" cy="23" r="3.1" fill="#0ea5e9" stroke="#78350f" strokeWidth="0.8" />
    </svg>
  );
});

export const BotMascot = memo(function BotMascot({
  sizeClass = 'w-[54px] h-[56px]',
}: {
  sizeClass?: string;
}) {
  const [logoStatus, setLogoStatus] = useState<LogoStatus>(cachedLogoStatus);
  const imgLoaded = logoStatus === 'loaded';
  const imgFailed = logoStatus === 'failed';

  return (
    <div
      className={`relative ${sizeClass} shrink-0 select-none pointer-events-none flex items-center justify-center`}
    >
      {!imgFailed && (
        <img
          src={LOGO_IMAGE_URL}
          alt="ARX SHADOW AI Logo"
          referrerPolicy="no-referrer"
          decoding="async"
          draggable={false}
          onLoad={() => {
            cachedLogoStatus = 'loaded';
            setLogoStatus('loaded');
          }}
          onError={() => {
            cachedLogoStatus = 'failed';
            setLogoStatus('failed');
          }}
          className={
            imgLoaded
              ? 'w-full h-full rounded-full object-cover border-2 border-purple-400 shadow-[0_3px_8px_rgba(88,28,135,0.42)]'
              : 'absolute inset-0 w-full h-full rounded-full object-cover opacity-0 pointer-events-none'
          }
        />
      )}
      {(!imgLoaded || imgFailed) && (
      <svg
        viewBox="0 0 96 100"
        className="w-full h-full drop-shadow-[0_3px_8px_rgba(120,53,15,0.38)]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="botWhiteShell" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="60%" stopColor="#f1f5f9" />
            <stop offset="100%" stopColor="#cbd5e1" />
          </linearGradient>
          <linearGradient id="botBlueCrest" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="45%" stopColor="#0284c7" />
            <stop offset="100%" stopColor="#1e3a8a" />
          </linearGradient>
          <linearGradient id="botVisor" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="50%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#020617" />
          </linearGradient>
          <linearGradient id="botCrownGold" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#fef9c3" />
            <stop offset="40%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#b45309" />
          </linearGradient>
          <radialGradient id="botEyeGlow" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="45%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#0284c7" />
          </radialGradient>
        </defs>
        <path
          d="M27 25 L23 8 L37 17 L48 3 L59 17 L73 8 L69 25 Z"
          fill="url(#botCrownGold)"
          stroke="#78350f"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <rect
          x="27"
          y="22.5"
          width="42"
          height="5.5"
          rx="2.5"
          fill="url(#botCrownGold)"
          stroke="#78350f"
          strokeWidth="1.4"
        />
        <circle cx="48" cy="3.5" r="2.8" fill="#fef08a" stroke="#78350f" strokeWidth="1" />
        <circle cx="23" cy="8" r="2.4" fill="#fef08a" stroke="#78350f" strokeWidth="0.9" />
        <circle cx="73" cy="8" r="2.4" fill="#fef08a" stroke="#78350f" strokeWidth="0.9" />
        <circle cx="48" cy="17.5" r="2.7" fill="#ef4444" stroke="#78350f" strokeWidth="0.8" />
        <circle cx="35" cy="25" r="1.6" fill="#0ea5e9" />
        <circle cx="61" cy="25" r="1.6" fill="#0ea5e9" />
        <rect
          x="11"
          y="38"
          width="10"
          height="22"
          rx="5"
          fill="url(#botBlueCrest)"
          stroke="#0f172a"
          strokeWidth="2"
        />
        <rect
          x="75"
          y="38"
          width="10"
          height="22"
          rx="5"
          fill="url(#botBlueCrest)"
          stroke="#0f172a"
          strokeWidth="2"
        />
        <rect x="13" y="44" width="3" height="10" rx="1.5" fill="#7dd3fc" />
        <rect x="80" y="44" width="3" height="10" rx="1.5" fill="#7dd3fc" />
        <rect
          x="19"
          y="27"
          width="58"
          height="45"
          rx="22"
          fill="url(#botWhiteShell)"
          stroke="#0f172a"
          strokeWidth="2.2"
        />
        <path
          d="M23 41 C24 27, 72 27, 73 41 C63 35, 33 35, 23 41 Z"
          fill="url(#botBlueCrest)"
          stroke="#0f172a"
          strokeWidth="1.5"
        />
        <path d="M36 30 L60 30 L56 34.5 L40 34.5 Z" fill="#bae6fd" opacity="0.7" />
        <rect
          x="24"
          y="38"
          width="48"
          height="27"
          rx="13"
          fill="url(#botVisor)"
          stroke="#334155"
          strokeWidth="1.8"
        />
        <ellipse
          cx="38"
          cy="51"
          rx="6.2"
          ry="4.8"
          transform="rotate(-10 38 51)"
          fill="url(#botEyeGlow)"
        />
        <ellipse
          cx="58"
          cy="51"
          rx="6.2"
          ry="4.8"
          transform="rotate(10 58 51)"
          fill="url(#botEyeGlow)"
        />
        <circle cx="39.5" cy="49.5" r="1.6" fill="#ffffff" />
        <circle cx="56.5" cy="49.5" r="1.6" fill="#ffffff" />
        <path
          d="M22 77 C22 69, 74 69, 74 77 L81 95 L15 95 Z"
          fill="url(#botWhiteShell)"
          stroke="#0f172a"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M31 73 L48 80 L65 73 L61 81 L48 87 L35 81 Z"
          fill="url(#botCrownGold)"
          stroke="#78350f"
          strokeWidth="1.2"
        />
        <path d="M34 83 L48 88 L62 83 L57 95 L39 95 Z" fill="#1e293b" />
        <polygon
          points="48,86 52,90 48,94 44,90"
          fill="#38bdf8"
          stroke="#ffffff"
          strokeWidth="0.8"
        />
      </svg>
      )}
    </div>
  );
});

export const AmberRays = memo(function AmberRays() {
  return (
    <svg
      className="absolute inset-0 w-full h-full pointer-events-none opacity-65"
      viewBox="0 0 232 280"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="amberRayA" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#a855f7" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="amberRayB" x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#c084fc" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#e9d5ff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points="-10,36 165,-15 190,10 -10,78" fill="url(#amberRayA)" />
      <polygon points="55,295 245,155 255,198 98,295" fill="url(#amberRayB)" />
      <polygon points="180,0 245,0 245,115" fill="url(#amberRayB)" />
    </svg>
  );
});

export const SignalLogoSpinner = memo(function SignalLogoSpinner({
  type,
  isScanning,
  sizeClass = 'w-11 h-11',
}: {
  type?: SignalType;
  isScanning: boolean;
  sizeClass?: string;
}) {
  const [logoStatus, setLogoStatus] = useState<LogoStatus>(cachedLogoStatus);
  const imgLoaded = logoStatus === 'loaded';
  const imgFailed = logoStatus === 'failed';
  const ringColor =
    type === 'BIG' ? '#e879f9' : type === 'SMALL' ? '#38bdf8' : '#c084fc';

  return (
    <div className={`relative ${sizeClass} shrink-0 flex items-center justify-center`}>
      <svg
        viewBox="0 0 60 60"
        className={`absolute inset-0 w-full h-full ${isScanning ? 'animate-spin' : 'animate-spin-slow'}`}
        aria-hidden="true"
      >
        <circle
          cx="30"
          cy="30"
          r="27"
          fill="none"
          stroke={ringColor}
          strokeWidth="3"
          strokeDasharray="13 5 7 5"
          strokeLinecap="round"
        />
      </svg>
      <div className="relative w-[80%] h-[80%] rounded-full overflow-hidden border-2 border-purple-300 bg-gradient-to-b from-[#2e1065] via-[#120426] to-[#000000] shadow-[0_2px_10px_rgba(0,0,0,0.65),inset_0_1px_2px_rgba(233,213,255,0.45)] flex items-center justify-center">
        {(!imgLoaded || imgFailed) && (
          <div className="w-full h-full p-1.5 flex items-center justify-center">
            <CrownSvg className="w-full h-full drop-shadow-[0_1px_4px_rgba(251,191,36,0.75)]" />
          </div>
        )}
        {!imgFailed && (
          <img
            src={LOGO_IMAGE_URL}
            alt="ARX SHADOW AI Signal Logo"
            referrerPolicy="no-referrer"
            decoding="async"
            draggable={false}
            onLoad={() => {
              cachedLogoStatus = 'loaded';
              setLogoStatus('loaded');
            }}
            onError={() => {
              cachedLogoStatus = 'failed';
              setLogoStatus('failed');
            }}
            className={
              imgLoaded
                ? 'w-full h-full object-cover'
                : 'absolute inset-0 w-full h-full object-cover opacity-0 pointer-events-none'
            }
          />
        )}
      </div>
    </div>
  );
});
