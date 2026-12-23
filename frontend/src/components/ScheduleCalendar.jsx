import React, { useState, useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Phone,
  MapPin,
  User,
  Video,
  Users,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  List,
  LayoutGrid,
  Columns,
  Square,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 14 }, (_, i) => i + 8); // 08:00 - 21:00

/**
 * Parse ISO or `YYYY-MM-DD HH:MM` / `YYYY-MM-DD` strings into `{ date, hasTime, dateKey, hour, timeLabel }`.
 */
function parseEventDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const hasTime = s.includes('T') || /\d{2}:\d{2}/.test(s);
  const normalized = s.length === 10 ? `${s}T09:00:00` : s.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const dateKey = `${y}-${m}-${day}`;
  const hour = d.getHours();
  const timeLabel = hasTime
    ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    : 'All day';
  return { date: d, hasTime, dateKey, hour, timeLabel };
}

function toDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfWeek(d) {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  res.setDate(res.getDate() - res.getDay());
  return res;
}

function formatHourLabel(h) {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function getEventTone(ev, isOverdue) {
  if (ev.completed) {
    return {
      pill: 'bg-slate-100 text-slate-500 border-l-[3px] border-slate-400 line-through opacity-75 hover:opacity-100',
      badge: 'bg-slate-100 text-slate-600 border-slate-200',
      dot: 'bg-slate-400',
    };
  }
  if (isOverdue) {
    return {
      pill: 'bg-rose-50 text-rose-900 border-l-[3px] border-rose-500 hover:bg-rose-100',
      badge: 'bg-rose-100 text-rose-700 border-rose-200',
      dot: 'bg-rose-500',
    };
  }
  if (ev.event_type === 'demo' || ev.event_type === 'meeting') {
    return {
      pill: 'bg-purple-50 text-purple-900 border-l-[3px] border-purple-600 hover:bg-purple-100',
      badge: 'bg-purple-100 text-purple-700 border-purple-200',
      dot: 'bg-purple-600',
    };
  }
  return {
    pill: 'bg-teal-50 text-teal-900 border-l-[3px] border-teal-600 hover:bg-teal-100',
    badge: 'bg-teal-100 text-teal-700 border-teal-200',
    dot: 'bg-teal-600',
  };
}

export default function ScheduleCalendar({
  events = [],
  loading = false,
  onRefresh,
  assignees = [],
  assigneeFilter = 'all',
  onAssigneeFilterChange,
  demoLabel = 'Demos',
  emptyHint = 'Schedule a demo or follow-up to see it here automatically.',
  renderEventActions,
  statusOptions = [],
  onStatusChange,
  onMarkDemoDone,
  onMarkFollowupDone,
  testidPrefix = 'schedule-cal',
}) {
  const [viewMode, setViewMode] = useState('month'); // 'month' | 'week' | 'day' | 'agenda'
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'demo_meeting' | 'followup' | 'overdue' | 'today'
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [actionBusy, setActionBusy] = useState(''); // '' | 'status' | 'demo' | 'followup'

  const todayKey = toDateKey(new Date());

  // Normalize and annotate all valid events
  const parsedEvents = useMemo(() => {
    const nowTs = Date.now();
    const out = [];
    for (const ev of events || []) {
      const parsed = parseEventDate(ev.start_at);
      if (!parsed) continue;
      if (assigneeFilter && assigneeFilter !== 'all') {
        if (assigneeFilter === 'unassigned') {
          if (ev.assigned_to) continue;
        } else if (ev.assigned_to !== assigneeFilter) {
          continue;
        }
      }
      const isOverdue = !ev.completed && (
        parsed.hasTime
          ? parsed.date.getTime() < nowTs
          : parsed.dateKey < todayKey
      );
      out.push({
        ...ev,
        _parsed: parsed,
        _isOverdue: isOverdue,
        _isToday: parsed.dateKey === todayKey,
      });
    }
    out.sort((a, b) => a._parsed.date.getTime() - b._parsed.date.getTime());
    return out;
  }, [events, assigneeFilter, todayKey]);

  const counts = useMemo(() => {
    let demoMeeting = 0;
    let followup = 0;
    let overdue = 0;
    let today = 0;
    for (const ev of parsedEvents) {
      if (ev.event_type === 'demo' || ev.event_type === 'meeting') demoMeeting += 1;
      else followup += 1;
      if (ev._isOverdue) overdue += 1;
      if (ev._isToday) today += 1;
    }
    return {
      all: parsedEvents.length,
      demo_meeting: demoMeeting,
      followup,
      overdue,
      today,
    };
  }, [parsedEvents]);

  const visibleEvents = useMemo(() => {
    if (typeFilter === 'all') return parsedEvents;
    if (typeFilter === 'demo_meeting') {
      return parsedEvents.filter((e) => e.event_type === 'demo' || e.event_type === 'meeting');
    }
    if (typeFilter === 'followup') {
      return parsedEvents.filter((e) => e.event_type !== 'demo' && e.event_type !== 'meeting');
    }
    if (typeFilter === 'overdue') return parsedEvents.filter((e) => e._isOverdue);
    if (typeFilter === 'today') return parsedEvents.filter((e) => e._isToday);
    return parsedEvents;
  }, [parsedEvents, typeFilter]);

  const eventsByDay = useMemo(() => {
    const map = {};
    for (const ev of visibleEvents) {
      const k = ev._parsed.dateKey;
      if (!map[k]) map[k] = [];
      map[k].push(ev);
    }
    return map;
  }, [visibleEvents]);

  // Navigation helpers
  const goToday = () => setCursorDate(new Date());

  const stepPeriod = (dir) => {
    setCursorDate((prev) => {
      const d = new Date(prev);
      if (viewMode === 'month') {
        d.setMonth(d.getMonth() + dir);
      } else if (viewMode === 'week') {
        d.setDate(d.getDate() + dir * 7);
      } else {
        d.setDate(d.getDate() + dir);
      }
      return d;
    });
  };

  const periodTitle = useMemo(() => {
    if (viewMode === 'month' || viewMode === 'agenda') {
      return cursorDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    }
    if (viewMode === 'week') {
      const start = startOfWeek(cursorDate);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      const sFmt = start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      const eFmt = end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      return `${sFmt} – ${eFmt}`;
    }
    return cursorDate.toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }, [cursorDate, viewMode]);

  // Build 42-day Month Grid (6 rows x 7 cols)
  const monthGrid = useMemo(() => {
    const y = cursorDate.getFullYear();
    const m = cursorDate.getMonth();
    const first = new Date(y, m, 1);
    const gridStart = new Date(y, m, 1 - first.getDay());
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      cells.push({
        date: d,
        dateKey: toDateKey(d),
        inMonth: d.getMonth() === m,
      });
    }
    return cells;
  }, [cursorDate]);

  // Build 7-day Week Array
  const weekDays = useMemo(() => {
    const start = startOfWeek(cursorDate);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { date: d, dateKey: toDateKey(d) };
    });
  }, [cursorDate]);

  // Grouped Agenda sections
  const agendaGroups = useMemo(() => {
    const refNow = new Date();
    const tomorrow = new Date(refNow);
    tomorrow.setDate(refNow.getDate() + 1);
    const tomorrowKey = toDateKey(tomorrow);
    const weekLater = new Date(refNow);
    weekLater.setDate(refNow.getDate() + 7);
    const weekLaterKey = toDateKey(weekLater);

    const groups = {
      overdue: [],
      today: [],
      tomorrow: [],
      upcomingWeek: [],
      later: [],
    };
    for (const ev of visibleEvents) {
      if (ev._isOverdue) groups.overdue.push(ev);
      else if (ev._isToday) groups.today.push(ev);
      else if (ev._parsed.dateKey === tomorrowKey) groups.tomorrow.push(ev);
      else if (ev._parsed.dateKey <= weekLaterKey) groups.upcomingWeek.push(ev);
      else groups.later.push(ev);
    }
    return groups;
  }, [visibleEvents]);

  const renderEventChip = (ev, compact = true) => {
    const tone = getEventTone(ev, ev._isOverdue);
    return (
      <button
        key={ev.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setSelectedEvent(ev);
        }}
        className={`w-full text-left rounded px-1.5 py-0.5 text-[11px] font-medium transition flex items-center gap-1 truncate shadow-2xs ${tone.pill}`}
        title={`${ev._parsed.timeLabel} · ${ev.title}${ev.assigned_to_name ? ` (${ev.assigned_to_name})` : ''}`}
        data-testid={`${testidPrefix}-event-${ev.id}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} />
        <span className="font-bold shrink-0 text-[10px] opacity-80">
          {ev._parsed.hasTime ? ev._parsed.timeLabel.replace(' AM', 'a').replace(' PM', 'p') : 'All day'}
        </span>
        <span className="truncate">{ev.name || ev.title}</span>
        {!compact && ev.mode && (
          <span className="ml-auto text-[9px] font-bold uppercase px-1 rounded bg-white/70 shrink-0">
            {String(ev.mode).includes('online') ? 'Online' : 'Offline'}
          </span>
        )}
      </button>
    );
  };

  const activeDayKey = toDateKey(cursorDate);
  const activeDayEvents = eventsByDay[activeDayKey] || [];

  return (
    <div className="space-y-3" data-testid={`${testidPrefix}-root`}>
      {/* ── Google Calendar Style Top Header Bar ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Today + Prev/Next + Active Period */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 mr-1">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700">
                <CalendarIcon className="w-4 h-4" />
              </div>
              <span className="text-sm font-bold text-slate-800 hidden sm:inline">Task Calendar</span>
            </div>

            <button
              type="button"
              onClick={goToday}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shadow-2xs transition"
              data-testid={`${testidPrefix}-today-btn`}
            >
              Today
            </button>

            <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                className="p-1.5 hover:bg-slate-100 text-slate-600 transition"
                aria-label="Previous period"
                data-testid={`${testidPrefix}-prev-btn`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => stepPeriod(1)}
                className="p-1.5 hover:bg-slate-100 text-slate-600 transition border-l border-slate-200"
                aria-label="Next period"
                data-testid={`${testidPrefix}-next-btn`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <h2 className="text-base sm:text-lg font-bold text-slate-900 ml-1" data-testid={`${testidPrefix}-title`}>
              {periodTitle}
            </h2>
          </div>

          {/* Right: Assignee Filter + View Switcher + Refresh */}
          <div className="flex items-center gap-2 flex-wrap">
            {assignees.length > 0 && onAssigneeFilterChange && (
              <select
                value={assigneeFilter}
                onChange={(e) => onAssigneeFilterChange(e.target.value)}
                className="h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 font-medium"
                data-testid={`${testidPrefix}-assignee-filter`}
              >
                <option value="all">All People</option>
                {assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || a.email}
                  </option>
                ))}
              </select>
            )}

            <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200">
              {[
                { id: 'month', label: 'Month', icon: LayoutGrid },
                { id: 'week', label: 'Week', icon: Columns },
                { id: 'day', label: 'Day', icon: Square },
                { id: 'agenda', label: 'Upcoming', icon: List },
              ].map((v) => {
                const Icon = v.icon;
                const active = viewMode === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewMode(v.id)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md flex items-center gap-1 transition ${
                      active ? 'bg-white text-[#1E3A5F] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    data-testid={`${testidPrefix}-view-${v.id}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{v.label}</span>
                  </button>
                );
              })}
            </div>

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                className="h-8 px-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1 transition"
                title="Refresh calendar events"
                data-testid={`${testidPrefix}-refresh-btn`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Sync</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary / Filter Chips + Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'all', label: 'All Scheduled', count: counts.all, tone: 'bg-slate-100 text-slate-800 border-slate-200', activeTone: 'bg-[#1E3A5F] text-white border-[#1E3A5F]' },
              { id: 'demo_meeting', label: demoLabel, count: counts.demo_meeting, dot: 'bg-purple-600', tone: 'bg-purple-50 text-purple-800 border-purple-200', activeTone: 'bg-purple-700 text-white border-purple-700' },
              { id: 'followup', label: 'Follow-ups', count: counts.followup, dot: 'bg-teal-600', tone: 'bg-teal-50 text-teal-800 border-teal-200', activeTone: 'bg-teal-700 text-white border-teal-700' },
              { id: 'today', label: 'Due Today', count: counts.today, dot: 'bg-blue-600', tone: 'bg-blue-50 text-blue-800 border-blue-200', activeTone: 'bg-blue-700 text-white border-blue-700' },
              { id: 'overdue', label: 'Overdue', count: counts.overdue, dot: 'bg-rose-500', tone: 'bg-rose-50 text-rose-800 border-rose-200', activeTone: 'bg-rose-600 text-white border-rose-600' },
            ].map((chip) => {
              const active = typeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setTypeFilter(chip.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border flex items-center gap-1.5 transition ${
                    active ? chip.activeTone : chip.tone
                  }`}
                  data-testid={`${testidPrefix}-filter-${chip.id}`}
                >
                  {chip.dot && <span className={`w-2 h-2 rounded-full ${active ? 'bg-white' : chip.dot}`} />}
                  <span>{chip.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${active ? 'bg-white/20 text-white' : 'bg-white/80 text-slate-700'}`}>
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-400">
            Click any scheduled task to view contact info, call, or update status
          </p>
        </div>
      </div>

      {/* ── Main Calendar Body ── */}
      {loading && parsedEvents.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-16 text-center text-sm text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
          Loading scheduled demos &amp; follow-ups...
        </div>
      ) : viewMode === 'month' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                className="py-2 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500 border-r last:border-r-0 border-slate-200"
              >
                {wd}
              </div>
            ))}
          </div>

          {/* 6x7 Day Cells */}
          <div className="grid grid-cols-7">
            {monthGrid.map((cell) => {
              const dayEvents = eventsByDay[cell.dateKey] || [];
              const isToday = cell.dateKey === todayKey;
              const visibleSlice = dayEvents.slice(0, 3);
              const extraCount = dayEvents.length - visibleSlice.length;

              return (
                <div
                  key={cell.dateKey}
                  onClick={() => {
                    setCursorDate(cell.date);
                    if (dayEvents.length > 0) setViewMode('day');
                  }}
                  className={`min-h-[112px] sm:min-h-[126px] border-r border-b border-slate-200 p-1.5 flex flex-col gap-1 transition cursor-pointer ${
                    cell.inMonth ? 'bg-white hover:bg-slate-50/70' : 'bg-slate-50/60 text-slate-400 hover:bg-slate-100/60'
                  }`}
                  data-testid={`${testidPrefix}-day-${cell.dateKey}`}
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                        isToday
                          ? 'bg-blue-600 text-white shadow-xs'
                          : cell.inMonth
                          ? 'text-slate-800'
                          : 'text-slate-400'
                      }`}
                    >
                      {cell.date.getDate()}
                    </span>
                    {dayEvents.length > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400">
                        {dayEvents.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1 flex-1 overflow-hidden">
                    {visibleSlice.map((ev) => renderEventChip(ev, true))}
                    {extraCount > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCursorDate(cell.date);
                          setViewMode('day');
                        }}
                        className="w-full text-left px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-50 rounded transition"
                      >
                        +{extraCount} more
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : viewMode === 'week' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm overflow-x-auto">
          <div className="min-w-[820px]">
            {/* Week Header */}
            <div className="grid grid-cols-[64px_repeat(7,1fr)] border-b border-slate-200 bg-slate-50 sticky top-0 z-10">
              <div className="p-2 text-[10px] font-bold uppercase text-slate-400 text-center border-r border-slate-200">
                Time
              </div>
              {weekDays.map((wd) => {
                const isToday = wd.dateKey === todayKey;
                const count = (eventsByDay[wd.dateKey] || []).length;
                return (
                  <button
                    key={wd.dateKey}
                    type="button"
                    onClick={() => {
                      setCursorDate(wd.date);
                      setViewMode('day');
                    }}
                    className="py-2 px-1 text-center border-r last:border-r-0 border-slate-200 hover:bg-slate-100 transition"
                  >
                    <div className={`text-[10px] font-bold uppercase ${isToday ? 'text-blue-600' : 'text-slate-500'}`}>
                      {WEEKDAYS[wd.date.getDay()]}
                    </div>
                    <div className="mt-0.5 flex items-center justify-center gap-1">
                      <span
                        className={`w-7 h-7 rounded-full text-sm font-bold flex items-center justify-center ${
                          isToday ? 'bg-blue-600 text-white' : 'text-slate-800'
                        }`}
                      >
                        {wd.date.getDate()}
                      </span>
                      {count > 0 && (
                        <span className="text-[10px] font-bold px-1.5 rounded-full bg-indigo-100 text-indigo-700">
                          {count}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* All-day / Early (<8am) / Late (>9pm) strip */}
            <div className="grid grid-cols-[64px_repeat(7,1fr)] border-b border-slate-200 bg-slate-50/40">
              <div className="p-2 text-[10px] font-semibold text-slate-400 text-right border-r border-slate-200">
                Anytime
              </div>
              {weekDays.map((wd) => {
                const offHourEvents = (eventsByDay[wd.dateKey] || []).filter(
                  (e) => !e._parsed.hasTime || e._parsed.hour < 8 || e._parsed.hour > 21
                );
                return (
                  <div key={wd.dateKey} className="p-1 border-r last:border-r-0 border-slate-200 space-y-1 min-h-[32px]">
                    {offHourEvents.map((ev) => renderEventChip(ev, true))}
                  </div>
                );
              })}
            </div>

            {/* Hourly Rows */}
            <div className="max-h-[64vh] overflow-y-auto">
              {HOURS.map((h) => (
                <div key={h} className="grid grid-cols-[64px_repeat(7,1fr)] border-b last:border-b-0 border-slate-100 min-h-[54px]">
                  <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 text-right border-r border-slate-200 bg-slate-50/30">
                    {formatHourLabel(h)}
                  </div>
                  {weekDays.map((wd) => {
                    const slotEvents = (eventsByDay[wd.dateKey] || []).filter(
                      (e) => e._parsed.hasTime && e._parsed.hour === h
                    );
                    return (
                      <div key={wd.dateKey} className="p-1 border-r last:border-r-0 border-slate-100 space-y-1">
                        {slotEvents.map((ev) => renderEventChip(ev, true))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : viewMode === 'day' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">
              {activeDayEvents.length} scheduled {activeDayEvents.length === 1 ? 'task' : 'tasks'} on this day
            </span>
            {activeDayKey === todayKey && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                Today
              </span>
            )}
          </div>

          {activeDayEvents.length === 0 ? (
            <div className="py-14 text-center text-slate-400 text-sm">
              <CalendarIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
              No demos or follow-ups scheduled for this date.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {/* Anytime / Outside 08-21 */}
              {activeDayEvents.some((e) => !e._parsed.hasTime || e._parsed.hour < 8 || e._parsed.hour > 21) && (
                <div className="grid grid-cols-[84px_1fr] bg-slate-50/40">
                  <div className="p-3 text-xs font-semibold text-slate-500 text-right border-r border-slate-200">
                    Other / All day
                  </div>
                  <div className="p-2.5 space-y-2">
                    {activeDayEvents
                      .filter((e) => !e._parsed.hasTime || e._parsed.hour < 8 || e._parsed.hour > 21)
                      .map((ev) => renderEventChip(ev, false))}
                  </div>
                </div>
              )}

              {HOURS.map((h) => {
                const slotEvents = activeDayEvents.filter(
                  (e) => e._parsed.hasTime && e._parsed.hour === h
                );
                return (
                  <div key={h} className="grid grid-cols-[84px_1fr] min-h-[52px]">
                    <div className="p-2.5 text-xs font-semibold text-slate-400 text-right border-r border-slate-200 bg-slate-50/30">
                      {formatHourLabel(h)}
                    </div>
                    <div className="p-2 space-y-1.5">
                      {slotEvents.map((ev) => renderEventChip(ev, false))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* ── Agenda / Upcoming Tasks View ── */
        <div className="space-y-3">
          {visibleEvents.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl py-16 text-center text-slate-500 text-sm">
              <CalendarIcon className="w-9 h-9 mx-auto mb-2 text-slate-300" />
              <p className="font-semibold text-slate-700">No upcoming tasks found</p>
              <p className="text-xs text-slate-400 mt-1">{emptyHint}</p>
            </div>
          ) : (
            [
              { key: 'overdue', title: 'Overdue Tasks', items: agendaGroups.overdue, headerTone: 'bg-rose-50 text-rose-800 border-rose-200' },
              { key: 'today', title: 'Today', items: agendaGroups.today, headerTone: 'bg-blue-50 text-blue-900 border-blue-200' },
              { key: 'tomorrow', title: 'Tomorrow', items: agendaGroups.tomorrow, headerTone: 'bg-indigo-50 text-indigo-900 border-indigo-200' },
              { key: 'upcomingWeek', title: 'Next 7 Days', items: agendaGroups.upcomingWeek, headerTone: 'bg-slate-50 text-slate-800 border-slate-200' },
              { key: 'later', title: 'Later', items: agendaGroups.later, headerTone: 'bg-slate-50 text-slate-700 border-slate-200' },
            ]
              .filter((g) => g.items.length > 0)
              .map((group) => (
                <div key={group.key} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <div className={`px-4 py-2 border-b text-xs font-bold uppercase tracking-wider flex items-center justify-between ${group.headerTone}`}>
                    <span>{group.title}</span>
                    <span>{group.items.length}</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {group.items.map((ev) => {
                      const tone = getEventTone(ev, ev._isOverdue);
                      return (
                        <div
                          key={ev.id}
                          onClick={() => setSelectedEvent(ev)}
                          className="px-4 py-3 hover:bg-slate-50 transition cursor-pointer flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${tone.dot}`} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-slate-900 truncate">{ev.name || ev.title}</span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${tone.badge}`}>
                                  {ev.event_label || (ev.event_type === 'followup' ? 'Follow-up' : 'Demo')}
                                </span>
                                {ev.mode && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                    {String(ev.mode).includes('online') ? 'Online' : 'Offline'}
                                  </span>
                                )}
                                {ev._isOverdue && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 flex items-center gap-0.5">
                                    <AlertCircle className="w-2.5 h-2.5" /> Overdue
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                                {ev.phone && (
                                  <span className="flex items-center gap-1 font-mono text-slate-700">
                                    <Phone className="w-3 h-3 text-slate-400" /> {ev.phone}
                                  </span>
                                )}
                                {(ev.school_name || ev.city) && (
                                  <span className="flex items-center gap-1">
                                    <MapPin className="w-3 h-3 text-slate-400" />
                                    {[ev.school_name, ev.city].filter(Boolean).join(' · ')}
                                  </span>
                                )}
                                {ev.assigned_to_name && (
                                  <span className="flex items-center gap-1">
                                    <User className="w-3 h-3 text-slate-400" /> {ev.assigned_to_name}
                                  </span>
                                )}
                              </div>
                              {ev.notes && (
                                <p className="text-xs text-slate-600 mt-1 line-clamp-1">{ev.notes}</p>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-bold text-slate-800">
                              {ev._parsed.date.toLocaleDateString('en-IN', {
                                weekday: 'short',
                                day: '2-digit',
                                month: 'short',
                              })}
                            </div>
                            <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-end gap-1">
                              <Clock className="w-3 h-3" /> {ev._parsed.timeLabel}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
          )}
        </div>
      )}

      {/* ── Event Detail Modal ── */}
      <Dialog open={!!selectedEvent} onOpenChange={() => setSelectedEvent(null)}>
        <DialogContent className="max-w-md" data-testid={`${testidPrefix}-event-modal`}>
          {selectedEvent && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-slate-900">
                  <span
                    className={`w-3 h-3 rounded-full shrink-0 ${
                      getEventTone(selectedEvent, selectedEvent._isOverdue).dot
                    }`}
                  />
                  <span className="truncate">{selectedEvent.title}</span>
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-3 pt-1 text-xs">
                <div className="flex items-center justify-between flex-wrap gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Scheduled Date &amp; Time</div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-indigo-600" />
                      {selectedEvent._parsed.date.toLocaleDateString('en-IN', {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}{' '}
                      · {selectedEvent._parsed.timeLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        getEventTone(selectedEvent, selectedEvent._isOverdue).badge
                      }`}
                    >
                      {selectedEvent.event_label || selectedEvent.event_type}
                    </span>
                    {selectedEvent._isOverdue && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                        Overdue
                      </span>
                    )}
                    {selectedEvent.completed && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 flex items-center gap-0.5">
                        <CheckCircle2 className="w-3 h-3" /> Done
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 bg-white border border-slate-200 rounded-xl p-3">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Contact</div>
                    <div className="font-bold text-slate-800">{selectedEvent.name || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Phone</div>
                    {selectedEvent.phone ? (
                      <a href={`tel:${selectedEvent.phone}`} className="font-mono font-bold text-indigo-700 hover:underline">
                        {selectedEvent.phone}
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>
                  {(selectedEvent.school_name || selectedEvent.city) && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-slate-400">
                        {selectedEvent.school_name ? 'School / City' : 'City'}
                      </div>
                      <div className="font-semibold text-slate-700">
                        {[selectedEvent.school_name, selectedEvent.city].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Assigned To</div>
                    <div className="font-semibold text-slate-700">{selectedEvent.assigned_to_name || 'Unassigned'}</div>
                  </div>
                  {selectedEvent.mode && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-slate-400">Mode</div>
                      <div className="font-semibold text-slate-700 flex items-center gap-1">
                        {String(selectedEvent.mode).includes('online') ? (
                          <><Video className="w-3 h-3 text-emerald-600" /> Online</>
                        ) : (
                          <><Users className="w-3 h-3 text-orange-600" /> Offline</>
                        )}
                      </div>
                    </div>
                  )}
                  {(selectedEvent.status || (statusOptions.length > 0 && onStatusChange)) && (
                    <div className={statusOptions.length > 0 && onStatusChange ? 'col-span-2 pt-1 border-t border-slate-100' : ''}>
                      <div className="text-[10px] font-semibold uppercase text-slate-400 mb-1">Lead Stage / Status</div>
                      {statusOptions.length > 0 && onStatusChange ? (
                        <select
                          value={selectedEvent.status || 'new'}
                          disabled={!!actionBusy}
                          onChange={async (e) => {
                            const nextStatus = e.target.value;
                            if (!nextStatus || nextStatus === selectedEvent.status) return;
                            setActionBusy('status');
                            try {
                              await onStatusChange(selectedEvent, nextStatus);
                              setSelectedEvent((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      status: nextStatus,
                                      completed:
                                        prev.completed ||
                                        nextStatus === 'converted' ||
                                        ((prev.event_type === 'demo' || prev.event_type === 'meeting') &&
                                          ['demo_done', 'meeting_done'].includes(nextStatus)) ||
                                        (prev.event_type === 'followup' && nextStatus === 'followup_done'),
                                    }
                                  : null
                              );
                            } finally {
                              setActionBusy('');
                            }
                          }}
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                          data-testid={`${testidPrefix}-modal-status-select`}
                        >
                          {!statusOptions.some((o) => o.value === (selectedEvent.status || '')) && selectedEvent.status && (
                            <option value={selectedEvent.status}>
                              {String(selectedEvent.status).replace(/_/g, ' ')}
                            </option>
                          )}
                          {statusOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="font-semibold text-slate-700 capitalize">
                          {String(selectedEvent.status).replace(/_/g, ' ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {selectedEvent.link && (
                  <div className="bg-purple-50/70 border border-purple-100 rounded-xl p-2.5">
                    <div className="text-[10px] font-bold uppercase text-purple-700 mb-0.5">
                      {String(selectedEvent.mode).includes('online') ? 'Meeting Link' : 'Location / Address'}
                    </div>
                    {String(selectedEvent.link).startsWith('http') || String(selectedEvent.mode).includes('online') ? (
                      <a
                        href={String(selectedEvent.link).startsWith('http') ? selectedEvent.link : `https://${selectedEvent.link}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-purple-800 font-semibold hover:underline flex items-center gap-1 break-all"
                      >
                        {selectedEvent.link} <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <p className="text-slate-800 font-medium">{selectedEvent.link}</p>
                    )}
                  </div>
                )}

                {selectedEvent.notes && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-400 mb-0.5">Notes</div>
                    <p className="text-slate-700 whitespace-pre-line">{selectedEvent.notes}</p>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t flex-wrap">
                  {(selectedEvent.event_type === 'demo' || selectedEvent.event_type === 'meeting') &&
                    !selectedEvent.completed &&
                    onMarkDemoDone && (
                      <Button
                        size="sm"
                        disabled={!!actionBusy}
                        onClick={async () => {
                          setActionBusy('demo');
                          try {
                            const updated = await onMarkDemoDone(selectedEvent, () => setSelectedEvent(null));
                            if (updated !== false) {
                              setSelectedEvent((prev) =>
                                prev ? { ...prev, completed: true, status: 'demo_done' } : null
                              );
                            }
                          } finally {
                            setActionBusy('');
                          }
                        }}
                        className="bg-purple-600 hover:bg-purple-700 text-white text-xs"
                        data-testid={`${testidPrefix}-mark-demo-done`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        {actionBusy === 'demo' ? 'Saving...' : 'Demo Done'}
                      </Button>
                    )}
                  {selectedEvent.event_type === 'followup' &&
                    !selectedEvent.completed &&
                    onMarkFollowupDone && (
                      <Button
                        size="sm"
                        disabled={!!actionBusy}
                        onClick={async () => {
                          setActionBusy('followup');
                          try {
                            const updated = await onMarkFollowupDone(selectedEvent, () => setSelectedEvent(null));
                            if (updated !== false) {
                              setSelectedEvent((prev) =>
                                prev ? { ...prev, completed: true, status: 'followup_done' } : null
                              );
                            }
                          } finally {
                            setActionBusy('');
                          }
                        }}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                        data-testid={`${testidPrefix}-mark-followup-done`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        {actionBusy === 'followup' ? 'Saving...' : 'Follow-up Done'}
                      </Button>
                    )}
                  {renderEventActions && renderEventActions(selectedEvent, () => setSelectedEvent(null))}
                  <Button variant="outline" size="sm" onClick={() => setSelectedEvent(null)}>
                    Close
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
