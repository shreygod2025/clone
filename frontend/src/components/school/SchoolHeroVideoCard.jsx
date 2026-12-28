import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Video, Volume2, VolumeX } from 'lucide-react';

const MEDIA_BASE = process.env.REACT_APP_BACKEND_URL || 'https://api.oll.co';

/**
 * Resolve a public media path served via backend `/api/public/media/{assetKey}` -> R2.
 */
export function getPublicMediaUrl(assetKey) {
  const cleanKey = String(assetKey || '').replace(/^\/+/, '');
  return `${MEDIA_BASE}/api/public/media/${cleanKey}`;
}

/**
 * Reusable 16:9 hero video showcase card for school landing pages.
 * Autoplays muted immediately (browser-compliant) with a clear Unmute toggle and native controls.
 */
export default function SchoolHeroVideoCard({
  videoUrl,
  poster,
  posterAlt = 'Program introduction video',
  badge,
  badgeIcon: BadgeIcon = Video,
  topRightText = 'Program Video',
  eyebrow,
  title,
  subtitle,
  highlight,
  caption,
  overlayScript,
  className = '',
  containerTestId,
  videoTestId,
  glowStyle,
}) {
  const videoRef = useRef(null);
  const [isMuted, setIsMuted] = useState(true);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || hasError) return;
    el.muted = true;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  }, [videoUrl, hasError]);

  const toggleMute = () => {
    const el = videoRef.current;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (el) {
      el.muted = nextMuted;
      if (el.paused) {
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    }
  };

  const handleRetry = () => {
    setHasError(false);
  };

  return (
    <div className={`relative ${className}`} data-testid={containerTestId}>
      <div
        className="absolute -inset-4 rounded-[36px] opacity-30 blur-2xl pointer-events-none icse-anim-spin"
        style={
          glowStyle || {
            background: 'conic-gradient(from 0deg, #DC2626, #2563EB, #8B5CF6, #059669, #DC2626)',
          }
        }
      />

      <div className="relative bg-white rounded-[30px] p-4 sm:p-5 border border-white/20 shadow-2xl icse-anim-float">
        {(badge || topRightText) && (
          <div className="flex items-center justify-between gap-2 mb-3">
            {badge ? (
              <span className="inline-flex items-center gap-1.5 bg-[#0A1F44] text-white px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest">
                <BadgeIcon className="w-3.5 h-3.5 text-[#FCA5A5] flex-shrink-0" />
                <span>{badge}</span>
              </span>
            ) : (
              <span />
            )}
            {topRightText && (
              <span className="text-[11px] font-black uppercase tracking-widest text-slate-400">
                {topRightText}
              </span>
            )}
          </div>
        )}

        <div
          className="relative rounded-2xl overflow-hidden w-full aspect-video bg-[#081C44]"
          data-testid={videoTestId}
        >
          {!hasError ? (
            <>
              <video
                ref={videoRef}
                src={videoUrl}
                poster={poster}
                autoPlay
                muted={isMuted}
                loop
                controls
                playsInline
                preload="auto"
                onError={() => setHasError(true)}
                aria-label={posterAlt || title}
                className="w-full h-full object-cover bg-black"
              />
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#0A1F44]/85 hover:bg-[#DC2626] text-white text-[11px] font-bold uppercase tracking-wider px-3 py-1.5 shadow-lg backdrop-blur-sm border border-white/20 cursor-pointer transition-colors"
              >
                {isMuted ? (
                  <>
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Tap for Sound</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Sound On</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleRetry}
              aria-label={`Retry loading ${title || 'program'} video`}
              className="group relative w-full h-full block border-0 p-0 cursor-pointer bg-[#081C44] text-left"
            >
              {poster && (
                <img
                  src={poster}
                  alt={posterAlt}
                  className="w-full h-full object-cover object-top"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-black/20" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-4">
                <span className="w-14 h-14 rounded-full bg-[#DC2626] text-white flex items-center justify-center shadow-xl ring-4 ring-white/30">
                  <RotateCcw className="w-6 h-6" />
                </span>
                <span className="inline-flex items-center gap-1.5 bg-white/95 text-[#0A1F44] text-[11px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full shadow">
                  Tap to Retry Video
                </span>
              </div>
              {overlayScript && (
                <div className="absolute bottom-3 left-3 right-3 text-white pointer-events-none">
                  <div className="icse-script text-[#FCA5A5] text-lg sm:text-xl leading-none">
                    {overlayScript}
                  </div>
                </div>
              )}
            </button>
          )}
        </div>

        {(eyebrow || title || subtitle || highlight || caption) && (
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
            <div className="min-w-0">
              {eyebrow && (
                <div className="text-[10px] font-black uppercase tracking-widest text-[#DC2626]">
                  {eyebrow}
                </div>
              )}
              {title && <div className="text-[#0A1F44] font-black text-base truncate">{title}</div>}
              {subtitle && <div className="text-xs text-slate-500 truncate italic">{subtitle}</div>}
            </div>
            {(highlight || caption) && (
              <div className="text-right flex-shrink-0">
                {highlight && (
                  <span className="inline-block bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase px-2.5 py-1 rounded-full">
                    {highlight}
                  </span>
                )}
                {caption && (
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">
                    {caption}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
