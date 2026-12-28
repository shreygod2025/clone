import React, { useState } from 'react';
import { Play, RotateCcw, Video } from 'lucide-react';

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
 * Renders an instant poster + play trigger first so heavy MP4s only stream on interaction.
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
  const [playing, setPlaying] = useState(false);
  const [hasError, setHasError] = useState(false);

  const handlePlay = () => {
    setHasError(false);
    setPlaying(true);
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
          {playing && !hasError ? (
            <video
              src={videoUrl}
              poster={poster}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onError={() => setHasError(true)}
              aria-label={posterAlt || title}
              className="w-full h-full object-cover bg-black"
            />
          ) : (
            <button
              type="button"
              onClick={handlePlay}
              aria-label={`Play ${title || 'program'} video`}
              className="group relative w-full h-full block border-0 p-0 cursor-pointer bg-[#081C44] text-left"
            >
              {poster && (
                <img
                  src={poster}
                  alt={posterAlt}
                  fetchPriority="high"
                  decoding="sync"
                  className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/15" />

              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-4">
                <span className="w-16 h-16 rounded-full bg-[#DC2626] text-white flex items-center justify-center shadow-[0_12px_32px_rgba(220,38,38,0.55)] ring-4 ring-white/30 transition-transform duration-200 group-hover:scale-110">
                  {hasError ? <RotateCcw className="w-6 h-6" /> : <Play className="w-7 h-7 fill-white ml-0.5" />}
                </span>
                <span className="inline-flex items-center gap-1.5 bg-white/95 text-[#0A1F44] text-[11px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full shadow">
                  {hasError ? 'Tap to Retry Video' : 'Watch Program Video'}
                </span>
              </div>

              {overlayScript && !hasError && (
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
