import { useEffect, useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';

const DEFAULT_OLL_LOGO =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

/**
 * Shared responsive floating glacial-blue pill navbar for all school landing pages.
 * Renders all links inline on desktop and collapses overflowing items into a
 * slide-over sidebar drawer on mobile/tablet so nothing clips off-screen.
 */
export default function SchoolPillNav({
  logoSrc = DEFAULT_OLL_LOGO,
  logoAlt = 'OLL',
  subtitle = null,
  links = [],
  primaryCta = null,
  navTestId = 'school-nav',
  accentColor = '#DC2626',
  primaryBg = null,
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const closeAndRun = (cb) => {
    setMenuOpen(false);
    if (typeof cb === 'function') cb();
  };

  const primaryStyle = primaryBg
    ? { background: primaryBg, color: '#ffffff' }
    : { background: accentColor, color: '#ffffff' };

  const renderDesktopAction = (item) => {
    const Icon = item.icon;
    const cls = `oll-nav-link ${item.variant === 'outline' ? 'outline-pill' : ''}`;
    if (item.href) {
      return (
        <a
          key={item.label}
          href={item.href}
          onClick={item.onClick}
          data-testid={item.testid}
          className={`hidden lg:inline-flex ${cls}`}
        >
          {Icon && <Icon size={15} />}
          <span>{item.label}</span>
        </a>
      );
    }
    return (
      <button
        key={item.label}
        type="button"
        onClick={item.onClick}
        data-testid={item.testid}
        className={`hidden lg:inline-flex ${cls}`}
      >
        {Icon && <Icon size={15} />}
        <span>{item.label}</span>
      </button>
    );
  };

  const renderSidebarAction = (item) => {
    const Icon = item.icon;
    const cls =
      'w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-2xl text-left text-sm font-bold text-[#0A1F44] bg-slate-50 hover:bg-sky-50 border border-slate-200 transition-colors cursor-pointer no-underline';
    if (item.href) {
      return (
        <a
          key={item.label}
          href={item.href}
          onClick={(e) => {
            setMenuOpen(false);
            if (item.onClick) item.onClick(e);
          }}
          data-testid={item.testid ? `${item.testid}-drawer` : undefined}
          className={cls}
        >
          <span className="flex items-center gap-2.5">
            {Icon && <Icon size={17} style={{ color: accentColor }} />}
            <span>{item.label}</span>
          </span>
          <ArrowRight size={15} className="text-slate-400" />
        </a>
      );
    }
    return (
      <button
        key={item.label}
        type="button"
        onClick={() => closeAndRun(item.onClick)}
        data-testid={item.testid ? `${item.testid}-drawer` : undefined}
        className={cls}
      >
        <span className="flex items-center gap-2.5">
          {Icon && <Icon size={17} style={{ color: accentColor }} />}
          <span>{item.label}</span>
        </span>
        <ArrowRight size={15} className="text-slate-400" />
      </button>
    );
  };

  const renderPrimaryCta = (isDrawer = false) => {
    if (!primaryCta) return null;
    const baseCls = isDrawer
      ? 'w-full inline-flex items-center justify-center gap-2 rounded-full px-5 py-3.5 text-sm font-bold shadow-lg border-none cursor-pointer no-underline'
      : 'oll-nav-cta-btn inline-flex items-center gap-1.5 rounded-full font-bold border-none cursor-pointer no-underline transition-transform hover:-translate-y-0.5';
    if (primaryCta.href) {
      return (
        <a
          href={primaryCta.href}
          onClick={() => {
            if (isDrawer) setMenuOpen(false);
            if (primaryCta.onClick) primaryCta.onClick();
          }}
          style={primaryStyle}
          className={baseCls}
          data-testid={isDrawer && primaryCta.testid ? `${primaryCta.testid}-drawer` : primaryCta.testid}
        >
          <span>{primaryCta.label}</span>
          <ArrowRight size={15} />
        </a>
      );
    }
    return (
      <button
        type="button"
        onClick={() => (isDrawer ? closeAndRun(primaryCta.onClick) : primaryCta.onClick?.())}
        style={primaryStyle}
        className={baseCls}
        data-testid={isDrawer && primaryCta.testid ? `${primaryCta.testid}-drawer` : primaryCta.testid}
      >
        <span>{primaryCta.label}</span>
        <ArrowRight size={15} />
      </button>
    );
  };

  return (
    <>
      <nav className="oll-floating-nav" data-testid={navTestId} aria-label="Primary">
        <div className="oll-nav-pill">
          <a href="/" className="oll-nav-brand">
            <img src={logoSrc} alt={logoAlt} />
            {subtitle && <span className="oll-nav-sub">{subtitle}</span>}
          </a>

          <div className="oll-nav-actions">
            {links.map(renderDesktopAction)}
            <span className="hidden sm:inline-flex">{renderPrimaryCta(false)}</span>
            {links.length > 0 || primaryCta ? (
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label="Open menu"
                aria-expanded={menuOpen}
                data-testid={`${navTestId}-menu-toggle`}
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-white/80 hover:bg-white text-[#0A1F44] border border-slate-300/80 shadow-sm cursor-pointer transition-colors"
              >
                <Menu size={20} />
              </button>
            ) : null}
          </div>
        </div>
      </nav>

      {menuOpen && (
        <div
          className="fixed inset-0 z-[120] lg:hidden flex justify-end bg-[#0A1F44]/60 backdrop-blur-sm"
          onClick={() => setMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          data-testid={`${navTestId}-drawer`}
        >
          <div
            className="w-[min(86vw,340px)] h-full bg-white shadow-2xl flex flex-col justify-between p-5 overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <a href="/" className="flex items-center gap-2.5 min-w-0" onClick={() => setMenuOpen(false)}>
                  <img src={logoSrc} alt={logoAlt} className="h-9 w-auto object-contain" />
                </a>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Close menu"
                  data-testid={`${navTestId}-drawer-close`}
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-[#0A1F44] flex items-center justify-center border-none cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {subtitle && (
                <div className="mt-4 px-3.5 py-2.5 rounded-xl bg-sky-50 border border-sky-200/80 text-xs font-bold uppercase tracking-wider text-[#0A1F44] leading-snug">
                  {subtitle}
                </div>
              )}

              <div className="mt-5 flex flex-col gap-2.5">
                {links.map(renderSidebarAction)}
              </div>
            </div>

            <div className="pt-5 mt-6 border-t border-slate-200 space-y-2.5">
              {renderPrimaryCta(true)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
