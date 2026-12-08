import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, Calendar as CalendarIcon, Clock, X, Loader2 } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import { useAuth } from '../context/AuthContext';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Calendar } from './ui/calendar';
import { Button } from './ui/button';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const POLL_MS = 20000;
const IST = 'Asia/Kolkata';
const scheduleFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const MAINTENANCE_OWNER_EMAIL = 'yashlimbachiya900@gmail.com';

const parseTimeMs = (val) => {
  if (!val) return null;
  const s = String(val).trim();
  if (!s) return null;
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const dt = new Date(hasTz ? s : `${s.replace(' ', 'T')}+05:30`);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
};

const fmtWindow = (start, end) => {
  const sMs = parseTimeMs(start);
  const eMs = parseTimeMs(end);
  if (sMs === null && eMs === null) return '';
  const optsTime = { hour: '2-digit', minute: '2-digit', timeZone: IST };
  const optsDate = { ...optsTime, day: '2-digit', month: 'short' };
  if (sMs !== null && eMs !== null) {
    const sD = new Date(sMs);
    const eD = new Date(eMs);
    const sameDay = toDateParts(sD).date === toDateParts(eD).date;
    return `${sD.toLocaleString('en-IN', optsDate)} – ${eD.toLocaleString('en-IN', sameDay ? optsTime : optsDate)}`;
  }
  if (sMs !== null) return `From ${new Date(sMs).toLocaleString('en-IN', optsDate)}`;
  return `Until ${new Date(eMs).toLocaleString('en-IN', optsDate)}`;
};

const isBannerCurrentlyActive = (b, nowMs = Date.now()) => {
  if (!b || !b.enabled || !b.is_active) return false;
  const endMs = parseTimeMs(b.end_time);
  if (endMs !== null && nowMs >= endMs) return false;
  return true;
};

const toDateParts = (date) => {
  const parts = Object.fromEntries(scheduleFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

const splitDateTime = (value) => {
  const timeMs = parseTimeMs(value);
  return timeMs === null ? { date: '', time: '' } : toDateParts(new Date(timeMs));
};

const combineDateTime = (date, time, defaultTime) => date ? `${date}T${time || defaultTime}` : '';

const getBanner = (signal) => fetchClient.get(`${API}/site-banner`, {
  params: { _t: Date.now() },
  signal,
});

export default function MaintenanceBanner() {
  const [banner, setBanner] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dismissedAt, setDismissedAt] = useState(() => {
    try { return sessionStorage.getItem('oll_banner_dismissed_at') || ''; } catch { return ''; }
  });

  useEffect(() => {
    let request;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const res = await getBanner(controller.signal);
        if (!controller.signal.aborted) {
          setBanner(res.data);
          setNowMs(Date.now());
        }
      } catch {
        // Keep the last confirmed state until the next poll.
      }
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const onUpdated = (event) => {
      request?.abort();
      setBanner(event.detail);
      setNowMs(Date.now());
    };

    refresh();
    const pollId = setInterval(refresh, POLL_MS);
    const tickId = setInterval(() => setNowMs(Date.now()), 1000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('site-banner-updated', onUpdated);
    return () => {
      request?.abort();
      clearInterval(pollId);
      clearInterval(tickId);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('site-banner-updated', onUpdated);
    };
  }, []);

  if (!isBannerCurrentlyActive(banner, nowMs)) return null;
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
      className="sticky top-0 z-[1000] w-full bg-[#DC3545] text-white shadow-md border-b-2 border-[#B02A37]"
    >
      <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-white" />
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            {windowLabel && (
              <span className="inline-flex items-center gap-1 bg-[#B02A37] border border-white/20 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide whitespace-nowrap">
                <Clock className="w-3 h-3" />
                {windowLabel} IST
              </span>
            )}
            <span className="font-semibold leading-snug">{text}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1 rounded hover:bg-[#B02A37] text-white/90 hover:text-white flex-shrink-0"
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

const DateTimePickerField = ({ label, dateStr, timeStr, onDateChange, onTimeChange, testidPrefix }) => {
  const [calOpen, setCalOpen] = useState(false);
  const selectedDate = dateStr ? parseISO(dateStr) : undefined;

  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-semibold text-slate-600">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setCalOpen(!calOpen)}
          aria-expanded={calOpen}
          aria-controls={testidPrefix + "-calendar"}
          className="flex-1 h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-left text-xs font-medium text-slate-800 inline-flex items-center gap-2"
          aria-label={`${label} calendar`}
          data-testid={`${testidPrefix}-date-btn`}
        >
          <CalendarIcon className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
          <span className={selectedDate ? 'text-slate-900' : 'text-slate-400'}>
            {selectedDate ? format(selectedDate, 'dd MMM yyyy') : 'Pick date'}
          </span>
        </button>

        <div className="relative">
          <input
            type="time"
            value={timeStr}
            onChange={(e) => onTimeChange(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#DC3545]"
            aria-label={`${label} time`}
            disabled={!dateStr}
            data-testid={`${testidPrefix}-time`}
          />
        </div>
      </div>
      {calOpen && (
        <div id={testidPrefix + "-calendar"} className="w-fit rounded-lg border border-slate-200">
          <Calendar
            mode="single"
            selected={selectedDate}
            defaultMonth={selectedDate}
            classNames={{ day_selected: 'bg-[#DC3545] text-white hover:bg-[#BB2D3B] hover:text-white focus:bg-[#BB2D3B] focus:text-white' }}
            onSelect={(day) => {
              if (day) onDateChange(format(day, 'yyyy-MM-dd'));
              setCalOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
};

export function MaintenanceBannerControl() {
  const { user, getAuthHeaders } = useAuth();
  const canManage = (user?.email || '').trim().toLowerCase() === MAINTENANCE_OWNER_EMAIL;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [activeNow, setActiveNow] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');
  const [message, setMessage] = useState('');

  const applyServerState = useCallback((d) => {
    const data = d || {};
    const st = splitDateTime(data.start_time);
    const et = splitDateTime(data.end_time);
    setEnabled(Boolean(data.enabled));
    setActiveNow(isBannerCurrentlyActive(data));
    setStartDate(st.date);
    setStartTime(st.time);
    setEndDate(et.date);
    setEndTime(et.time);
    setMessage(data.message || '');
  }, []);

  useEffect(() => {
    if (!canManage) return undefined;
    let request;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const res = await getBanner(controller.signal);
        if (controller.signal.aborted) return;
        if (open) applyServerState(res.data);
        else setActiveNow(isBannerCurrentlyActive(res.data));
      } catch {
        if (open && !controller.signal.aborted) setLoadError(true);
      } finally {
        if (open && !controller.signal.aborted) setLoading(false);
      }
    };
    refresh();
    // Keep the saved status current while the dialog is closed.
    const pollId = open ? undefined : setInterval(refresh, POLL_MS);
    if (!open) window.addEventListener('focus', refresh);
    return () => {
      request?.abort();
      clearInterval(pollId);
      window.removeEventListener('focus', refresh);
    };
  }, [canManage, open, applyServerState]);

  if (!canManage) return null;

  const applyPreset = (mins) => {
    const now = new Date();
    const end = new Date(now.getTime() + mins * 60000);
    const s = toDateParts(now);
    const e = toDateParts(end);
    setEnabled(true);
    setStartDate(s.date);
    setStartTime(s.time);
    setEndDate(e.date);
    setEndTime(e.time);
    if (!message.trim()) {
      setMessage('Website is undergoing scheduled updates — please avoid using or submitting data during this window.');
    }
  };

  const clearTimes = () => {
    setStartDate('');
    setStartTime('');
    setEndDate('');
    setEndTime('');
  };

  const startMs = parseTimeMs(combineDateTime(startDate, startTime, '00:00'));
  const combinedEnd = combineDateTime(endDate, endTime, '23:59');
  const endMs = parseTimeMs(combinedEnd);
  const scheduleError = enabled && endMs !== null && (
    startMs !== null && endMs <= startMs
      ? 'End date and time must be after the start.'
      : endMs <= Date.now() && 'Choose a future end date and time or clear the schedule.'
  );

  const saveBanner = async (nextEnabled = enabled) => {
    setSaving(true);
    try {
      const payload = {
        enabled: Boolean(nextEnabled),
        message: message.trim(),
        start_time: combineDateTime(startDate, startTime, '00:00'),
        end_time: combineDateTime(endDate, endTime, '23:59'),
      };
      const res = await fetchClient.put(
        `${API}/admin/site-banner`,
        payload,
        { headers: getAuthHeaders() },
      );
      const d = res.data || {};
      applyServerState(d);
      window.dispatchEvent(new CustomEvent('site-banner-updated', { detail: d }));
      toast.success(d.enabled ? 'Maintenance warning saved' : 'Maintenance warning turned off');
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
        onClick={() => { setLoading(true); setLoadError(false); setOpen(true); }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
          activeNow
            ? 'bg-[#DC3545] text-white border-[#B02A37] hover:bg-[#BB2D3B]'
            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
        }`}
        title={activeNow ? "Banner Live" : "Maintenance"}
        data-testid="admin-maintenance-banner-btn"
      >
        <AlertTriangle className={`w-3.5 h-3.5 ${activeNow ? 'text-white' : 'text-slate-400'}`} />
        <span className="hidden sm:inline">{activeNow ? 'Banner Live' : 'Maintenance'}</span>
      </button>

      <Dialog open={open} onOpenChange={(nextOpen) => { if (!saving) setOpen(nextOpen); }}>
        <DialogContent className="z-[1050] max-h-[95dvh] max-w-lg overflow-y-auto" data-testid="admin-maintenance-banner-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <AlertTriangle className="w-5 h-5 text-[#DC3545]" />
              Live Maintenance Warning Banner
            </DialogTitle>
          </DialogHeader>
          {loading ? (
            <div className="py-8 flex items-center justify-center text-slate-500 text-sm">
              <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…
            </div>
          ) : loadError ? (
            <p role="alert" className="text-sm text-[#842029]">Could not load the banner settings. Close this dialog and try again.</p>
          ) : (
            <div className="space-y-4 text-sm">
              <p className="text-xs text-slate-500">
                Leave the start blank to show the banner immediately. Leave the end blank to keep it live until you turn it off.
              </p>

              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Enable Warning Banner</span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#DC3545]"
                  data-testid="admin-maintenance-enabled"
                />
              </label>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold text-slate-600">Quick presets</span>
                  {(startDate || endDate) && (
                    <button
                      type="button"
                      onClick={clearTimes}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline"
                    >
                      Clear dates/times
                    </button>
                  )}
                </div>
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

              <div className="space-y-3">
                <DateTimePickerField
                  label="Start Date & Time (IST)"
                  dateStr={startDate}
                  timeStr={startTime}
                  onDateChange={(d) => { setStartDate(d); if (!startTime) setStartTime('00:00'); }}
                  onTimeChange={(t) => setStartTime(t)}
                  testidPrefix="admin-maintenance-start"
                />
                <DateTimePickerField
                  label="End Date & Time (IST)"
                  dateStr={endDate}
                  timeStr={endTime}
                  onDateChange={(d) => { setEndDate(d); if (!endTime) setEndTime('23:59'); }}
                  onTimeChange={(t) => setEndTime(t)}
                  testidPrefix="admin-maintenance-end"
                />
              </div>

              {scheduleError && (
                <div className="text-xs text-[#842029] bg-[#F8D7DA] border border-[#F5C2C7] rounded-lg px-3 py-2">
                  {scheduleError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Warning Message</label>
                <textarea
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Scheduled update in progress — please avoid using or submitting data during this time."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#DC3545]"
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
                    className="text-[#DC3545] border-[#F5C2C7] hover:bg-[#F8D7DA]"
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
                    disabled={saving || Boolean(scheduleError)}
                    className="bg-[#DC3545] hover:bg-[#BB2D3B] text-white"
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
