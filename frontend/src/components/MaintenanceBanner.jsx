import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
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

const formatTime12h = (hhmm) => {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [hStr, mStr] = hhmm.split(':');
  let h = parseInt(hStr, 10);
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mStr} ${period}`;
};

const parse12hTo24h = (label) => {
  const m = String(label || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return '';
  let h = parseInt(m[1], 10);
  const mins = m[2];
  const period = m[3].toUpperCase();
  if (period === 'PM' && h < 12) h += 12;
  if (period === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${mins}`;
};

const extractWindowTimesFromMessage = (msg) => {
  const text = String(msg || '');
  const rangeMatch = text.match(/(?:from\s+|\()(\d{1,2}:\d{2}\s*[AP]M)\s*(?:to|[–-])\s*(\d{1,2}:\d{2}\s*[AP]M)\s*IST/i);
  if (rangeMatch) return { start: parse12hTo24h(rangeMatch[1]), end: parse12hTo24h(rangeMatch[2]) };
  const startMatch = text.match(/from\s+(\d{1,2}:\d{2}\s*[AP]M)\s*IST/i);
  if (startMatch) return { start: parse12hTo24h(startMatch[1]), end: '' };
  const endMatch = text.match(/until\s+(\d{1,2}:\d{2}\s*[AP]M)\s*IST/i);
  if (endMatch) return { start: '', end: parse12hTo24h(endMatch[1]) };
  return { start: '', end: '' };
};

const buildMaintenanceMessage = (mStart, mEnd) => {
  const s = formatTime12h(mStart);
  const e = formatTime12h(mEnd);
  if (s && e) {
    return `Scheduled website maintenance: Do not use the website from ${s} to ${e} IST. Please save your work and avoid modifying any data during this time.`;
  }
  if (s) {
    return `Scheduled website maintenance: Do not use the website from ${s} IST onwards. Please save your work and avoid modifying any data during this time.`;
  }
  if (e) {
    return `Scheduled website maintenance: Do not use the website until ${e} IST. Please save your work and avoid modifying any data during this time.`;
  }
  return 'Scheduled website maintenance: Do not use the website at this time. Please avoid modifying any data until maintenance is complete.';
};

const isBannerCurrentlyActive = (b, nowMs = Date.now()) => {
  if (!b || !b.enabled) return false;
  const startMs = parseTimeMs(b.start_time);
  const endMs = parseTimeMs(b.end_time);
  if (b.start_time && startMs === null) return false;
  if (b.end_time && endMs === null) return false;
  if (startMs !== null && nowMs < startMs) return false;
  if (endMs !== null && nowMs >= endMs) return false;
  if (startMs === null && endMs === null) return Boolean(b.is_active);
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
  const { pathname } = useLocation();
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const [banner, setBanner] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dismissedAt, setDismissedAt] = useState(() => {
    try { return sessionStorage.getItem('oll_banner_dismissed_at') || ''; } catch { return ''; }
  });

  useEffect(() => {
    if (!isAdminRoute) return undefined;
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
  }, [isAdminRoute]);

  if (!isAdminRoute) return null;
  if (!isBannerCurrentlyActive(banner, nowMs)) return null;
  if (banner.updated_at && dismissedAt === banner.updated_at) return null;

  const text = (banner.maintenance_start || banner.maintenance_end)
    ? buildMaintenanceMessage(banner.maintenance_start, banner.maintenance_end)
    : (banner.message?.trim() || buildMaintenanceMessage('', ''));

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
          <span className="font-semibold leading-snug">{text}</span>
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

const DateTimePickerField = ({ label, dateStr, timeStr, minDateStr, minTimeStr, onDateChange, onTimeChange, testidPrefix }) => {
  const [calOpen, setCalOpen] = useState(false);
  const selectedDate = dateStr ? parseISO(dateStr) : undefined;
  const minDay = minDateStr ? parseISO(minDateStr) : undefined;
  const activeMinTime = minDateStr && dateStr === minDateStr && minTimeStr ? minTimeStr : undefined;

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
            min={activeMinTime}
            onChange={(e) => onTimeChange(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#DC3545]"
            aria-label={`${label} time`}
            disabled={!dateStr}
            data-testid={`${testidPrefix}-time`}
          />
        </div>
      </div>
      {calOpen && (
        <div id={testidPrefix + "-calendar"} className="w-fit rounded-lg border border-slate-200 bg-white">
          <Calendar
            mode="single"
            selected={selectedDate}
            defaultMonth={selectedDate || minDay}
            fromDate={minDay}
            disabled={minDay ? { before: minDay } : undefined}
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
  const [maintStart, setMaintStart] = useState('');
  const [maintEnd, setMaintEnd] = useState('');
  const [serverStartValue, setServerStartValue] = useState('');

  const applyServerState = useCallback((d) => {
    const data = d || {};
    const endTimeMs = parseTimeMs(data.end_time);
    const isStaleDisabled = !data.enabled && endTimeMs !== null && endTimeMs <= Date.now();
    const st = isStaleDisabled ? { date: '', time: '' } : splitDateTime(data.start_time);
    const et = isStaleDisabled ? { date: '', time: '' } : splitDateTime(data.end_time);
    const parsedFromMsg = extractWindowTimesFromMessage(data.message);
    setEnabled(Boolean(data.enabled));
    setActiveNow(isBannerCurrentlyActive(data));
    setStartDate(st.date);
    setStartTime(st.time);
    setServerStartValue(combineDateTime(st.date, st.time, '00:00'));
    setEndDate(et.date);
    setEndTime(et.time);
    setMaintStart(data.maintenance_start || parsedFromMsg.start || st.time || '');
    setMaintEnd(data.maintenance_end || parsedFromMsg.end || et.time || '');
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
    if (!maintStart) setMaintStart(s.time);
    if (!maintEnd) setMaintEnd(e.time);
  };

  const clearTimes = () => {
    setStartDate('');
    setStartTime('');
    setEndDate('');
    setEndTime('');
  };

  const commonMessage = buildMaintenanceMessage(maintStart, maintEnd);

  const nowParts = toDateParts(new Date());
  const todayIstDate = nowParts.date;
  const nowIstTime = nowParts.time;
  const combinedStart = combineDateTime(startDate, startTime, '00:00');
  const startMs = parseTimeMs(combinedStart);
  const combinedEnd = combineDateTime(endDate, endTime, '23:59');
  const endMs = parseTimeMs(combinedEnd);
  const startEditedToPast = Boolean(
    enabled &&
    startMs !== null &&
    combinedStart !== serverStartValue &&
    startMs < Date.now() - 120000
  );
  const scheduleError = enabled && (
    startEditedToPast
      ? 'Start date and time cannot be in the past.'
      : endMs !== null && (
          startMs !== null && endMs <= startMs
            ? 'End date and time must be after the start.'
            : endMs <= Date.now() && 'Choose a future end date and time or clear the schedule.'
        )
  );
  const isScheduledForFuture = enabled && !scheduleError && startMs !== null && startMs > Date.now();

  const saveBanner = async (nextEnabled = enabled) => {
    setSaving(true);
    try {
      const payload = {
        enabled: Boolean(nextEnabled),
        message: commonMessage,
        start_time: combineDateTime(startDate, startTime, '00:00'),
        end_time: combineDateTime(endDate, endTime, '23:59'),
        maintenance_start: maintStart,
        maintenance_end: maintEnd,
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

              {/* Editable Maintenance Window Time (displayed inside the single common banner message) */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#DC3545]" />
                    Maintenance Window Time (IST)
                  </span>
                  {(maintStart || maintEnd) && (
                    <button
                      type="button"
                      onClick={() => { setMaintStart(''); setMaintEnd(''); }}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline"
                    >
                      Clear window
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Maintenance Start Time</label>
                    <input
                      type="time"
                      value={maintStart}
                      onChange={(e) => { setMaintStart(e.target.value); setEnabled(true); }}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#DC3545]"
                      data-testid="admin-maintenance-window-start"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Maintenance End Time</label>
                    <input
                      type="time"
                      value={maintEnd}
                      onChange={(e) => { setMaintEnd(e.target.value); setEnabled(true); }}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-[#DC3545]"
                      data-testid="admin-maintenance-window-end"
                    />
                  </div>
                </div>
                <div className="rounded-lg bg-[#DC3545] text-white px-3 py-2 text-xs font-semibold flex items-center gap-2" data-testid="admin-maintenance-message">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{commonMessage}</span>
                </div>
              </div>

              {/* Banner Visibility Schedule (only controls when banner shows/hides — NOT shown to users) */}
              <div className="rounded-xl border border-slate-200 p-3 space-y-3">
                <div>
                  <span className="block text-xs font-semibold text-slate-800">Banner Go-Live Schedule (Optional)</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Controls when the banner is visible on the site (not shown in the message). Leave start blank to show immediately; leave end blank until turned off.
                  </p>
                </div>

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
                    label="Banner Go-Live Date & Time (IST)"
                    dateStr={startDate}
                    timeStr={startTime}
                    minDateStr={todayIstDate}
                    minTimeStr={nowIstTime}
                    onDateChange={(d) => {
                      const nextNow = toDateParts(new Date());
                      setStartDate(d);
                      if (d === nextNow.date && (!startTime || startTime < nextNow.time)) {
                        setStartTime(nextNow.time);
                      } else if (!startTime) {
                        setStartTime('09:00');
                      }
                      if (endDate && endDate < d) {
                        setEndDate(d);
                      }
                      setEnabled(true);
                    }}
                    onTimeChange={(t) => {
                      setStartTime(t);
                      setEnabled(true);
                    }}
                    testidPrefix="admin-maintenance-start"
                  />
                  <DateTimePickerField
                    label="Banner Hide Date & Time (IST)"
                    dateStr={endDate}
                    timeStr={endTime}
                    minDateStr={startDate && startDate > todayIstDate ? startDate : todayIstDate}
                    minTimeStr={
                      (startDate && endDate === startDate && startTime && startTime > nowIstTime)
                        ? startTime
                        : nowIstTime
                    }
                    onDateChange={(d) => {
                      setEndDate(d);
                      if (!endTime) setEndTime('23:59');
                      setEnabled(true);
                    }}
                    onTimeChange={(t) => {
                      setEndTime(t);
                      setEnabled(true);
                    }}
                    testidPrefix="admin-maintenance-end"
                  />
                </div>
              </div>

              {!enabled && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Banner is currently OFF. Turn on <strong>Enable Warning Banner</strong> above or edit a time field to make it live when you save.
                </div>
              )}

              {isScheduledForFuture && (
                <div className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span>
                    Scheduled to go live at <strong>{formatTime12h(startTime || '00:00')} IST</strong> ({startDate}), not immediately.
                  </span>
                  <button
                    type="button"
                    onClick={() => { setStartDate(''); setStartTime(''); }}
                    className="text-[11px] font-semibold underline shrink-0"
                  >
                    Go live now
                  </button>
                </div>
              )}

              {scheduleError && (
                <div className="text-xs text-[#842029] bg-[#F8D7DA] border border-[#F5C2C7] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span>{scheduleError}</span>
                  {(startDate || endDate) && (
                    <button
                      type="button"
                      onClick={clearTimes}
                      className="text-[11px] font-semibold underline shrink-0"
                    >
                      Clear old schedule
                    </button>
                  )}
                </div>
              )}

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
                    {enabled ? (isScheduledForFuture ? 'Save Schedule' : 'Save & Go Live') : 'Save (Off)'}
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
