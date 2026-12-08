import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, Clock, X, Loader2 } from 'lucide-react';
import fetchClient from '@/utils/fetchClient';
import { useAuth } from '../context/AuthContext';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const POLL_MS = 20000;

const parseTimeMs = (val) => {
  if (!val) return null;
  const s = String(val).trim();
  if (!s) return null;
  // Treat naive datetime-local string as IST (+05:30)
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const dt = new Date(hasTz ? s : `${s}+05:30`);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
};

const fmtWindow = (start, end) => {
  const sMs = parseTimeMs(start);
  const eMs = parseTimeMs(end);
  if (!sMs && !eMs) return '';
  const optsDate = { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' };
  const optsTime = { hour: '2-digit', minute: '2-digit' };
  if (sMs && eMs) {
    const sD = new Date(sMs);
    const eD = new Date(eMs);
    const sameDay = sD.toDateString() === eD.toDateString();
    return `${sD.toLocaleString('en-IN', optsDate)} – ${eD.toLocaleString('en-IN', sameDay ? optsTime : optsDate)}`;
  }
  if (sMs) return `From ${new Date(sMs).toLocaleString('en-IN', optsDate)}`;
  return `Until ${new Date(eMs).toLocaleString('en-IN', optsDate)}`;
};

export default function MaintenanceBanner() {
  const [banner, setBanner] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dismissedAt, setDismissedAt] = useState(() => {
    try { return sessionStorage.getItem('oll_banner_dismissed_at') || ''; } catch { return ''; }
  });

  const fetchBanner = useCallback(async () => {
    try {
      const res = await fetchClient.get(`${API}/site-banner`);
      setBanner(res.data || null);
      setNowMs(Date.now());
    } catch {
      // Non-fatal — keep previous state if network blips
    }
  }, []);

  useEffect(() => {
    fetchBanner();
    const pollId = setInterval(fetchBanner, POLL_MS);
    const tickId = setInterval(() => setNowMs(Date.now()), 15000);
    const onFocus = () => {
      if (document.visibilityState === 'visible') fetchBanner();
    };
    const onUpdated = () => fetchBanner();

    window.addEventListener('focus', fetchBanner);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('site-banner-updated', onUpdated);
    return () => {
      clearInterval(pollId);
      clearInterval(tickId);
      window.removeEventListener('focus', fetchBanner);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('site-banner-updated', onUpdated);
    };
  }, [fetchBanner]);

  if (!banner || !banner.enabled || !banner.is_active) return null;
  const endMs = parseTimeMs(banner.end_time);
  if (endMs && nowMs > endMs) return null;
  if (banner.updated_at && dismissedAt === banner.updated_at) return null;

  const windowLabel = fmtWindow(banner.start_time, banner.end_time);
  const text = banner.message?.trim()
    || 'Scheduled website update in progress — please avoid submitting or editing data during this time.';

  const handleDismiss = () => {
    const key = banner.updated_at || '1';
    setDismissedAt(key);
    try { sessionStorage.setItem('oll_banner_dismissed_at', key); } catch { /* ignore */ }
  };

  return (
    <div
      role="alert"
      data-testid="site-maintenance-banner"
      className="sticky top-0 z-[1000] w-full bg-gradient-to-r from-amber-500 via-orange-500 to-red-600 text-white shadow-md border-b border-amber-300/40"
    >
      <div className="max-w-7xl mx-auto px-4 py-2 flex items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-100" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
            {windowLabel && (
              <span className="inline-flex items-center gap-1 bg-black/20 px-2 py-0.5 rounded-full text-[11px] font-bold tracking-wide whitespace-nowrap">
                <Clock className="w-3 h-3" />
                {windowLabel} IST
              </span>
            )}
            <span className="font-medium leading-snug">{text}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1 rounded hover:bg-white/20 text-white/90 hover:text-white flex-shrink-0"
          title="Dismiss notice"
          aria-label="Dismiss maintenance warning"
          data-testid="site-maintenance-banner-dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

const toLocalInput = (d) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const MAINTENANCE_OWNER_EMAIL = 'yashlimbachiya900@gmail.com';

export function MaintenanceBannerControl() {
  const { user, getAuthHeaders } = useAuth();
  const canManage = (user?.email || '').trim().toLowerCase() === MAINTENANCE_OWNER_EMAIL;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [activeNow, setActiveNow] = useState(false);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [message, setMessage] = useState('');

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/site-banner`);
      const d = res.data || {};
      setEnabled(Boolean(d.enabled));
      setActiveNow(Boolean(d.is_active));
      setStartTime(d.start_time || '');
      setEndTime(d.end_time || '');
      setMessage(d.message || '');
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canManage) return undefined;
    loadConfig();
    const onUpdated = () => loadConfig();
    window.addEventListener('site-banner-updated', onUpdated);
    return () => window.removeEventListener('site-banner-updated', onUpdated);
  }, [canManage, loadConfig]);

  if (!canManage) return null;

  const applyPreset = (mins) => {
    const now = new Date();
    const end = new Date(now.getTime() + mins * 60000);
    setEnabled(true);
    setStartTime(toLocalInput(now));
    setEndTime(toLocalInput(end));
    if (!message.trim()) {
      setMessage('Website is undergoing scheduled updates — please avoid using or submitting data during this window.');
    }
  };

  const saveBanner = async (nextEnabled = enabled) => {
    setSaving(true);
    try {
      const res = await fetchClient.put(
        `${API}/admin/site-banner`,
        {
          enabled: nextEnabled,
          message: message.trim(),
          start_time: startTime,
          end_time: endTime,
        },
        { headers: getAuthHeaders() },
      );
      const d = res.data || {};
      setEnabled(Boolean(d.enabled));
      setActiveNow(Boolean(d.is_active));
      window.dispatchEvent(new Event('site-banner-updated'));
      toast.success(nextEnabled ? 'Maintenance warning is now live' : 'Maintenance warning turned off');
      setOpen(false);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to update maintenance banner');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { loadConfig(); setOpen(true); }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
          activeNow
            ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
        }`}
        title="Schedule or toggle live maintenance warning banner"
        data-testid="admin-maintenance-banner-btn"
      >
        <AlertTriangle className={`w-3.5 h-3.5 ${activeNow ? 'text-amber-600' : 'text-slate-400'}`} />
        <span className="hidden sm:inline">{activeNow ? 'Banner Live' : 'Maintenance'}</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md" data-testid="admin-maintenance-banner-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              Live Maintenance Warning Banner
            </DialogTitle>
          </DialogHeader>
          {loading ? (
            <div className="py-8 flex items-center justify-center text-slate-500 text-sm">
              <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <p className="text-xs text-slate-500">
                Appears automatically on all live pages within ~20 seconds without users needing to reload. Auto-hides after the end time.
              </p>

              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Enable Warning Banner</span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-amber-600"
                  data-testid="admin-maintenance-enabled"
                />
              </label>

              <div>
                <div className="text-xs font-semibold text-slate-600 mb-1.5">Quick presets</div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Next 30 min', mins: 30 },
                    { label: 'Next 1 hr', mins: 60 },
                    { label: 'Next 2 hrs', mins: 120 },
                  ].map((p) => (
                    <button
                      key={p.mins}
                      type="button"
                      onClick={() => applyPreset(p.mins)}
                      className="text-xs px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Start Time (IST)</label>
                  <Input
                    type="datetime-local"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    data-testid="admin-maintenance-start"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">End Time (IST)</label>
                  <Input
                    type="datetime-local"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    data-testid="admin-maintenance-end"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Warning Message</label>
                <textarea
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Scheduled update in progress — please avoid using or submitting data during this time."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500"
                  data-testid="admin-maintenance-message"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                {enabled ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => saveBanner(false)}
                    disabled={saving}
                    className="text-red-600 border-red-200 hover:bg-red-50"
                    data-testid="admin-maintenance-turnoff"
                  >
                    Turn Off
                  </Button>
                ) : <div />}
                <div className="flex items-center gap-2">
                  <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    onClick={() => saveBanner(enabled)}
                    disabled={saving}
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                    data-testid="admin-maintenance-save"
                  >
                    {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
                    Save Banner
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
