import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import { Card } from '../../components/ui/card';
import { generateTeamMemberReportPDF } from '../../utils/teamMemberReportPdf';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, Legend,
} from 'recharts';
import {
  TrendingUp, TrendingDown, Clock, AlertTriangle,
  ArrowLeft, Sparkles, Wallet, PiggyBank, FileDown, Loader2, MapPin, Pin, X,
} from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SCOPE_TABS = [
  { key: 'week',    label: 'Week',    sub: 'days' },
  { key: 'month',   label: 'Month',   sub: 'weeks' },
  { key: 'quarter', label: 'Quarter', sub: 'months' },
  { key: 'year',    label: 'Year',    sub: 'quarters' },
];

const formatValue = (val, unit) => {
  if (val === null || val === undefined) return '—';
  if (unit === '₹') return `₹${Number(val).toLocaleString('en-IN')}`;
  if (unit === '%') return `${val}%`;
  if (unit === 'hours') return `${val} hrs`;
  return Number(val).toLocaleString('en-IN');
};

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// ── Per-category theming (color used for chart stroke + gradient) ───────────
const CATEGORY_THEME = {
  'Tasks & Responsibilities': { color: '#3b82f6', badge: 'bg-blue-50 text-blue-700 border-blue-100' },       // blue
  'Support Center':           { color: '#f59e0b', badge: 'bg-amber-50 text-amber-700 border-amber-100' },     // amber
  'Sales — B2B':              { color: '#10b981', badge: 'bg-emerald-50 text-emerald-700 border-emerald-100' }, // emerald
  'Sales — B2C':              { color: '#06b6d4', badge: 'bg-cyan-50 text-cyan-700 border-cyan-100' },        // cyan
  'HR':                       { color: '#a855f7', badge: 'bg-purple-50 text-purple-700 border-purple-100' },   // purple
  'Educator HR':              { color: '#ec4899', badge: 'bg-pink-50 text-pink-700 border-pink-100' },        // pink
  'Growth Partners':          { color: '#f97316', badge: 'bg-orange-50 text-orange-700 border-orange-100' },   // orange
  'Social Media':             { color: '#db2777', badge: 'bg-pink-50 text-pink-700 border-pink-100' },        // pink
  'Future Skills':            { color: '#0284c7', badge: 'bg-sky-50 text-sky-700 border-sky-100' },           // sky-blue
  'Telecalling':              { color: '#6366f1', badge: 'bg-indigo-50 text-indigo-700 border-indigo-100' }, // indigo
  'Field Ops':                { color: '#0d9488', badge: 'bg-teal-50 text-teal-700 border-teal-100' },       // teal
};
const themeFor = (cat) => CATEGORY_THEME[cat] || { color: '#64748b', badge: 'bg-slate-50 text-slate-700 border-slate-100' };

const UserPerformance = ({ mode = 'admin', embedded = false }) => {
  // mode = 'admin' (view any user by :id) OR 'me' (view self, no :id in URL)
  const { id: routeUserId } = useParams();
  const navigate = useNavigate();
  const { user: authUser, getAuthHeaders } = useAuth();
  const selfMode = mode === 'me';
  const userId = selfMode ? (authUser?.id || '') : routeUserId;

  const [scope, setScope] = useState('month');
  const now = new Date();
  const [selMonth, setSelMonth] = useState(now.getMonth() + 1);   // 1..12
  const [selQuarter, setSelQuarter] = useState(Math.floor(now.getMonth() / 3) + 1);  // 1..4
  const [selYear, setSelYear] = useState(now.getFullYear());
  // For week scope — anchor is the Monday of the selected week (defaults = this Monday)
  const _thisMon = (() => { const d = new Date(); d.setDate(d.getDate() - d.getDay() + (d.getDay() === 0 ? -6 : 1)); return d; })();
  // Serialise using LOCAL date (not UTC) — `toISOString()` rolls back a day
  // for IST (UTC+5:30) at local midnight, breaking the week picker.
  const _toLocalISO = (dd) => `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
  const [selWeekRef, setSelWeekRef] = useState(_toLocalISO(_thisMon));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [allUsers, setAllUsers] = useState([]);

  // Compute the ref date (YYYY-MM-DD) from the current picker selection
  const buildRef = () => {
    if (scope === 'week') return selWeekRef;
    let m;
    if (scope === 'month') m = selMonth;
    else if (scope === 'quarter') m = (selQuarter - 1) * 3 + 1;
    else m = 1; // year
    return `${selYear}-${String(m).padStart(2, '0')}-01`;
  };

  // Map the UserPerformance scope to /team/member-report period naming
  const scopeToPeriod = (s) => ({ week: 'weekly', month: 'monthly', quarter: 'quarterly', year: 'yearly' }[s] || 'monthly');

  const handleDownloadPDF = async () => {
    if (!userId) return;
    setDownloading(true);
    try {
      const res = await fetchClient.get(
        `${API}/team/member-report/${userId}?period=${scopeToPeriod(scope)}&ref=${buildRef()}`,
        { headers: getAuthHeaders() },
      );
      await generateTeamMemberReportPDF(res.data);
      toast.success('Report downloaded');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to generate report');
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const run = async () => {
      if (!userId) return;
      setLoading(true);
      try {
        const ref = buildRef();
        const url = selfMode
          ? `${API}/me/performance/timeseries?scope=${scope}&ref=${ref}`
          : `${API}/users/${userId}/performance/timeseries?scope=${scope}&ref=${ref}`;
        const res = await fetchClient.get(url, { headers: getAuthHeaders(), signal: controller.signal });
        if (!cancelled) setData(res.data);
      } catch (err) {
        if (cancelled || fetchClient.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        toast.error(err?.response?.data?.detail || 'Failed to load performance');
        setData(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => { cancelled = true; controller.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, scope, selMonth, selQuarter, selYear, selWeekRef, selfMode]);

  // Load user switcher list (full list for admins/users-permitted; managed team for managers)
  useEffect(() => {
    if (selfMode) return;
    const isAdminOrUsers =
      authUser?.role === 'admin' ||
      authUser?.role === 'super_admin' ||
      authUser?.grants_full_access ||
      (authUser?.permissions || []).includes('users');
    if (isAdminOrUsers) {
      fetchClient.get(`${API}/team-users`, { headers: getAuthHeaders() })
        .then(res => setAllUsers(res.data || []))
        .catch(() => setAllUsers([]));
    } else {
      fetchClient.get(`${API}/team/my-team`, { headers: getAuthHeaders() })
        .then(res => setAllUsers(res.data?.members || []))
        .catch(() => setAllUsers([]));
    }
  }, [selfMode, authUser, getAuthHeaders]);

  const handleUserChange = (newUserId) => {
    if (newUserId && newUserId !== userId) navigate(`/admin/users/${newUserId}/performance`);
  };

  const scopeSub = SCOPE_TABS.find(t => t.key === scope)?.sub;
  const years = [];
  for (let y = now.getFullYear(); y >= now.getFullYear() - 4; y--) years.push(y);

  const body = (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5" data-testid="user-performance-page">
        {!selfMode && (
          <button
            onClick={() => navigate('/admin/users')}
            className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
            data-testid="back-to-users-btn"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Users
          </button>
        )}

        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 mb-1">
              <Sparkles className="w-4 h-4 text-blue-500" />
              <p className="text-xs font-semibold text-blue-600 uppercase tracking-wider">
                {selfMode ? 'My Performance' : 'Performance'}
              </p>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900" data-testid="performance-user-name">
              {data?.user?.name || (selfMode ? authUser?.name || 'You' : '—')}
            </h1>
            <p className="text-sm text-slate-500">
              {data?.user?.email || authUser?.email}{data?.user?.role_name ? ` · ${data.user.role_name}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {!selfMode && allUsers.length > 0 && (
              <select
                value={userId || ''}
                onChange={(e) => handleUserChange(e.target.value)}
                className="px-3 py-2 border rounded-lg text-sm bg-white"
                data-testid="user-switcher"
              >
                {allUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
          </div>
        </div>

        {/* Scope tabs + Ref picker */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="bg-white border border-slate-200 rounded-2xl p-1 inline-flex" data-testid="scope-tabs">
            {SCOPE_TABS.map(t => (
              <button
                key={t.key}
                onClick={() => setScope(t.key)}
                className={`px-4 sm:px-6 py-2 rounded-xl text-sm font-medium transition-all ${
                  scope === t.key
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                data-testid={`scope-tab-${t.key}`}
              >
                {t.label}
                <span className="hidden sm:inline text-[10px] ml-1.5 opacity-70">by {t.sub}</span>
              </button>
            ))}
          </div>

          {/* Ref picker — swaps based on scope */}
          <div className="flex items-center gap-2" data-testid="ref-picker">
            {scope === 'week' && (() => {
              // The selected date defines a week (Monday → Sunday).
              // We show a readable range + prev / next / this-week helpers.
              const d = new Date(selWeekRef + 'T00:00:00');
              const dow = d.getDay(); // 0=Sun..6=Sat
              const monOffset = (dow === 0 ? -6 : 1) - dow;
              const monday = new Date(d);
              monday.setDate(d.getDate() + monOffset);
              const sunday = new Date(monday);
              sunday.setDate(monday.getDate() + 6);
              const fmt = (dd) => dd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
              // LOCAL-DATE serialiser — `toISOString()` converts to UTC which
              // rolls dates back a day for IST (UTC+5:30), causing the right
              // arrow to appear to "skip" a week (actually jumping to the
              // Sunday of the same week).
              const toLocalISO = (dd) => {
                const y = dd.getFullYear();
                const m = String(dd.getMonth() + 1).padStart(2, '0');
                const day = String(dd.getDate()).padStart(2, '0');
                return `${y}-${m}-${day}`;
              };
              const shift = (deltaDays) => {
                const nd = new Date(monday);
                nd.setDate(monday.getDate() + deltaDays);
                setSelWeekRef(toLocalISO(nd));
              };
              const isThisWeek = (() => {
                const now = new Date(); const nowDow = now.getDay();
                const nowMon = new Date(now); nowMon.setDate(now.getDate() + ((nowDow === 0 ? -6 : 1) - nowDow));
                return monday.toDateString() === nowMon.toDateString();
              })();
              return (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1" data-testid="week-nav">
                  <button
                    type="button" onClick={() => shift(-7)}
                    className="w-8 h-8 rounded-md text-slate-600 hover:bg-slate-100 flex items-center justify-center"
                    aria-label="Previous week" data-testid="week-prev"
                  >‹</button>
                  <div className="px-2 py-1 min-w-[170px] text-center">
                    <div className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">
                      {isThisWeek ? 'This Week' : 'Week'}
                    </div>
                    <div className="text-xs font-semibold text-slate-800 leading-tight" data-testid="week-range-label">
                      {fmt(monday)} – {fmt(sunday)}
                    </div>
                  </div>
                  <button
                    type="button" onClick={() => shift(7)}
                    disabled={isThisWeek}
                    className="w-8 h-8 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent flex items-center justify-center"
                    aria-label="Next week" data-testid="week-next"
                  >›</button>
                  <input
                    type="date"
                    value={selWeekRef}
                    onChange={(e) => setSelWeekRef(e.target.value)}
                    className="w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
                    style={{ colorScheme: 'light' }}
                    data-testid="week-picker"
                    title="Pick any date in the target week"
                  />
                </div>
              );
            })()}
            {scope === 'month' && (
              <select
                value={selMonth}
                onChange={(e) => setSelMonth(Number(e.target.value))}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-300"
                data-testid="month-picker"
              >
                {MONTHS.map((m, i) => (
                  <option key={i} value={i + 1}>{m}</option>
                ))}
              </select>
            )}
            {scope === 'quarter' && (
              <select
                value={selQuarter}
                onChange={(e) => setSelQuarter(Number(e.target.value))}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-300"
                data-testid="quarter-picker"
              >
                {[1,2,3,4].map(q => (
                  <option key={q} value={q}>Q{q}</option>
                ))}
              </select>
            )}
            {scope !== 'week' && (
              <select
                value={selYear}
                onChange={(e) => setSelYear(Number(e.target.value))}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-300"
                data-testid="year-picker"
              >
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
          </div>

          {/* Field Visits + PDF Download */}
          <div className="ml-auto flex items-center gap-2">
            {userId && data?.has_field_access && (
              <button
                type="button"
                onClick={() => navigate(`/admin/field-reports?tab=reports&user_id=${userId}`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-700 text-sm font-medium rounded-lg shadow-sm"
                data-testid="performance-view-field-visits"
                title="View detailed field check-ins and school visits"
              >
                <MapPin className="w-4 h-4" />
                <span className="hidden sm:inline">Field Visits</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPDF}
              disabled={downloading || !userId}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-300 disabled:cursor-wait text-white text-sm font-medium rounded-lg shadow-sm"
              data-testid="performance-download-pdf"
              title="Download this performance report as PDF"
            >
              {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
              <span className="hidden sm:inline">Download PDF</span>
            </button>
          </div>
        </div>

        {/* Loading */}
        {loading && (
          <div data-testid="performance-loading">
            <LoadingSpinner text="Loading performance…" />
          </div>
        )}

        {/* Empty state */}
        {!loading && data && (data.kpis || []).length === 0 && (
          <Card className="p-8 text-center bg-amber-50 border-amber-200" data-testid="no-kpis-state">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
            <h3 className="font-semibold text-slate-900 mb-1">No KPIs configured</h3>
            <p className="text-sm text-slate-600">
              {selfMode
                ? "Your role doesn't have KPIs assigned yet. Please contact an admin."
                : "This user's role has no KPIs assigned yet."}
            </p>
          </Card>
        )}

        {/* KPI grouped by category — ONE overall graph per accessible section */}
        {!loading && data && (data.kpis || []).length > 0 && (() => {
          const groups = new Map();
          for (const kpi of data.kpis) {
            const cat = kpi.category || 'Other';
            if (!groups.has(cat)) groups.set(cat, []);
            groups.get(cat).push(kpi);
          }
          const catRank = (c) => (c === 'Tasks & Responsibilities' ? 0 : c === 'Support Center' ? 2 : 1);
          const orderedCategories = Array.from(groups.entries()).sort(([a], [b]) => catRank(a) - catRank(b));
          return (
            <div className="space-y-6" data-testid="kpi-groups">
              {orderedCategories.map(([cat, kpis]) => {
                const theme = themeFor(cat);
                const catSummary = data.category_summaries?.[cat] || null;
                return (
                  <section key={cat} data-testid={`kpi-category-${cat.toLowerCase().replace(/\W+/g,'-')}`}>
                    <div className="flex items-center gap-2 mb-3 px-1">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.color }} />
                      <h2 className="text-base font-bold text-slate-900">{cat}</h2>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${theme.badge}`}>
                        {kpis.length} {kpis.length === 1 ? 'metric' : 'metrics'}
                      </span>
                    </div>
                    <CategoryOverviewCard
                      cat={cat}
                      summary={catSummary}
                      fallbackKpis={kpis}
                      supportSummary={cat === 'Support Center' ? data.support_summary : null}
                      scopeSub={scopeSub}
                      theme={theme}
                    />
                  </section>
                );
              })}
            </div>
          );
        })()}

        {!loading && data && data.buckets && (
          <p className="text-xs text-slate-400 text-center pt-2">
            Showing {data.buckets.length} {scopeSub} · Trend compares the last {scopeSub.replace(/s$/, '')} against the previous one.
          </p>
        )}

        {/* Financial Growth (monthly salary + incentives) */}
        <FinancialGrowthSection userId={userId} selfMode={selfMode} />
      </div>
  );
  return embedded ? body : <AdminLayout>{body}</AdminLayout>;
};

const TAG_TONE = {
  blue:    'bg-blue-100 text-blue-800',
  violet:  'bg-violet-100 text-violet-800',
  emerald: 'bg-emerald-100 text-emerald-800',
  orange:  'bg-orange-100 text-orange-800',
  indigo:  'bg-indigo-100 text-indigo-800',
  amber:   'bg-amber-100 text-amber-800',
  red:     'bg-red-100 text-red-800',
  cyan:    'bg-cyan-100 text-cyan-800',
  purple:  'bg-purple-100 text-purple-800',
  pink:    'bg-pink-100 text-pink-800',
  teal:    'bg-teal-100 text-teal-800',
  slate:   'bg-slate-100 text-slate-700',
};

const PILL_TONE = {
  blue:    'bg-blue-50 border-blue-100 text-blue-800',
  violet:  'bg-violet-50 border-violet-100 text-violet-800',
  emerald: 'bg-emerald-50 border-emerald-100 text-emerald-800',
  orange:  'bg-orange-50 border-orange-200 text-orange-800',
  indigo:  'bg-indigo-50 border-indigo-100 text-indigo-800',
  amber:   'bg-amber-50 border-amber-100 text-amber-800',
  cyan:    'bg-cyan-50 border-cyan-100 text-cyan-800',
  slate:   'bg-slate-50 border-slate-200 text-slate-800',
};

const fmtPct = (num, den) => {
  const n = Number(num || 0);
  const d = Number(den || 0);
  if (!d || d <= 0) return '0%';
  const pct = (n / d) * 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
};

const getBucketMetricMeta = (row, sc, seriesConfig, periodTotals) => {
  const val = Number(row?.[sc.key] ?? 0);
  const k = String(sc.key || '').toLowerCase();

  // Paired denominators inside the same bucket
  const assigned = Number(row?.assigned ?? row?.tasks_assigned ?? 0);
  const carryOver = Number(row?.carry_over_completed ?? 0);
  const completedVal = Number(row?.completed ?? row?.tasks_completed ?? 0);
  const inProgressVal = Number(row?.in_progress ?? row?.tasks_in_progress ?? 0);
  const pendingVal = Number(row?.pending ?? row?.tasks_pending ?? 0);
  const pendingAppVal = Number(row?.pending_approval ?? row?.tasks_pending_approval ?? 0);
  const activeTaskPool = completedVal + inProgressVal + pendingVal + pendingAppVal;
  const isTaskRow =
    row?.in_progress !== undefined ||
    row?.pending !== undefined ||
    row?.pending_approval !== undefined ||
    row?.carry_over_completed !== undefined;

  const leadsTotal = Number(row?.new_leads ?? 0) + Number(row?.existing_leads ?? 0);
  const callsMade = Number(row?.calls_made ?? row?.made ?? 0);

  if (k === 'completed') {
    const workloadDen = carryOver > 0
      ? Math.max(assigned + carryOver, completedVal)
      : Math.max(assigned, completedVal);
    if (workloadDen > 0) {
      const basis = carryOver > 0 ? 'of workload (incl. prior)' : (completedVal > assigned && assigned > 0 ? 'of workload' : 'of assigned');
      return { count: val, pct: fmtPct(Math.min(val, workloadDen), workloadDen), basis };
    }
  }
  if ((k === 'in_progress' || k === 'pending' || k === 'pending_approval') && (activeTaskPool > 0 || assigned > 0)) {
    const den = Math.max(activeTaskPool, assigned, val);
    return { count: val, pct: fmtPct(val, den), basis: 'of active tasks' };
  }
  if (k === 'overdue' && (isTaskRow ? (activeTaskPool > 0 || assigned > 0) : assigned > 0)) {
    const den = isTaskRow ? Math.max(activeTaskPool, assigned, val) : Math.max(assigned, val);
    return { count: val, pct: fmtPct(val, den), basis: isTaskRow ? 'of active tasks' : 'of assigned' };
  }
  if ((k === 'resolved' || k === 'on_hold') && assigned > 0) {
    const den = Math.max(assigned, val);
    return { count: val, pct: fmtPct(val, den), basis: val > assigned ? 'of workload' : 'of assigned' };
  }
  if ((k === 'new_leads' || k === 'existing_leads' || k === 'onboarded' || k === 'conversions' || k === 'closed') && leadsTotal > 0) {
    return { count: val, pct: fmtPct(val, leadsTotal), basis: 'of leads' };
  }
  if ((k === 'calls_picked' || k === 'picked' || k === 'interested' || k === 'calls_interested') && callsMade > 0) {
    return { count: val, pct: fmtPct(val, callsMade), basis: 'of calls' };
  }

  // Fallback: share of that metric's total across the whole period
  const totalForKey = Number(periodTotals?.[sc.key] ?? 0);
  if (totalForKey > 0) {
    return { count: val, pct: fmtPct(val, totalForKey), basis: 'of total' };
  }
  const bucketSum = (seriesConfig || []).reduce((acc, s) => acc + Number(row?.[s.key] ?? 0), 0);
  return { count: val, pct: bucketSum > 0 ? fmtPct(val, bucketSum) : '0%', basis: '' };
};

const getPillPctSuffix = (pill, pills, sup, tasksSummary) => {
  const rawVal = String(pill?.value ?? '');
  if (!rawVal || rawVal.includes('%') || rawVal.includes('₹') || rawVal.includes('hrs') || rawVal.includes('d')) {
    return '';
  }
  const numVal = Number(rawVal.replace(/,/g, ''));
  if (!Number.isFinite(numVal)) return '';
  const k = String(pill.key || '').toLowerCase();

  const findPillNum = (...keys) => {
    for (const targetKey of keys) {
      const found = (pills || []).find((p) => p.key === targetKey);
      if (found) {
        const parsed = Number(String(found.value ?? '').replace(/,/g, ''));
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
    return 0;
  };

  if (k === 'tasks_completed') {
    if (tasksSummary && tasksSummary.workload_total > 0) {
      const priorNote = tasksSummary.carry_over_completed > 0
        ? `, incl. ${tasksSummary.carry_over_completed} prior`
        : '';
      return ` (${tasksSummary.completion_rate}%${priorNote})`;
    }
    const den = Math.max(findPillNum('tasks_assigned'), numVal);
    return den > 0 ? ` (${fmtPct(numVal, den)})` : '';
  }
  if (k === 'tasks_in_progress' || k === 'tasks_pending' || k === 'tasks_pending_approval' || k === 'tasks_overdue') {
    const activePool = tasksSummary
      ? Math.max(
          (tasksSummary.completed || 0) + (tasksSummary.in_progress || 0) + (tasksSummary.pending || 0) + (tasksSummary.pending_approval || 0),
          tasksSummary.assigned || 0,
          numVal
        )
      : Math.max(
          findPillNum('tasks_completed') + findPillNum('tasks_in_progress') + findPillNum('tasks_pending') + findPillNum('tasks_pending_approval'),
          findPillNum('tasks_assigned'),
          numVal
        );
    return activePool > 0 ? ` (${fmtPct(numVal, activePool)})` : '';
  }
  if (k === 'b2b_new_leads' || k === 'b2b_existing_leads' || k === 'b2b_schools_onboarded') {
    const den = findPillNum('b2b_new_leads') + findPillNum('b2b_existing_leads');
    return den > 0 ? ` (${fmtPct(numVal, den)})` : '';
  }
  if (k === 'gp_new_leads' || k === 'gp_existing_leads' || k === 'gp_conversions') {
    const den = findPillNum('gp_new_leads') + findPillNum('gp_existing_leads');
    return den > 0 ? ` (${fmtPct(numVal, den)})` : '';
  }
  if (k === 'b2c_new_leads' || k === 'b2c_existing_leads' || k === 'b2c_bookings_closed') {
    const den = findPillNum('b2c_new_leads') + findPillNum('b2c_existing_leads');
    return den > 0 ? ` (${fmtPct(numVal, den)})` : '';
  }
  if (sup && k === 'support_overdue_queries' && (sup.total_assigned ?? 0) > 0) {
    return ` (${fmtPct(numVal, Math.max(sup.total_assigned, numVal))})`;
  }
  return '';
};

// Match hover detail item against an active single-series chart filter
const filterDetailsByMetric = (details, activeSeriesFilter) => {
  if (!Array.isArray(details)) return [];
  if (!activeSeriesFilter || activeSeriesFilter === 'all') return details;
  const f = String(activeSeriesFilter).toLowerCase();
  return details.filter((d) => {
    if (Array.isArray(d?.metrics)) {
      return d.metrics.some((m) => String(m).toLowerCase() === f);
    }
    const tag = String(d?.tag || '').toLowerCase();
    const meta = String(d?.meta || '').toLowerCase();
    const title = String(d?.title || '').toLowerCase();
    if (f === 'assigned' || f === 'made' || f === 'calls_made' || f === 'visited' || f === 'reqs' || f === 'openings') {
      return (d?.dates || []).some((dt) => String(dt?.label || '').toLowerCase() === 'assigned') || tag.includes('assign') || tag.length > 0;
    }
    if (f === 'completed' || f === 'resolved' || f === 'converted' || f === 'onboarded' || f === 'closed' || f === 'fulfilled' || f === 'filled' || f === 'hired' || f === 'conversions') {
      return tag.includes('complet') || tag.includes('resolv') || tag.includes('closed') || tag.includes('convert') || tag.includes('onboard') || tag.includes('fulfill') || tag.includes('hired') || tag.includes('done');
    }
    if (f === 'in_progress') {
      return tag === 'in progress';
    }
    if (f === 'pending_approval') {
      return tag.includes('approval');
    }
    if (f === 'pending') {
      return (tag === 'pending' || tag === 'todo' || tag === 'open' || tag === 'new') && !tag.includes('approval');
    }
    if (f === 'overdue') {
      return tag.includes('overdue') || tag.includes('over deadline');
    }
    if (f === 'on_hold') {
      return tag.includes('hold');
    }
    if (f === 'ig_followers') return tag === 'ig' || title.includes('instagram');
    if (f === 'yt_subscribers') return tag === 'yt' || title.includes('youtube');
    if (f === 'interested' || f === 'calls_interested') return tag.includes('interest') || meta.includes('interest');
    if (f === 'picked' || f === 'calls_picked') return tag.includes('pick') || tag.includes('connect');
    if (f === 'meetings') return tag.includes('meeting');
    if (f === 'new_leads') return tag.includes('new');
    if (f === 'existing_leads') return !tag.includes('new');
    return tag.includes(f.replace(/_/g, ' ')) || meta.includes(f.replace(/_/g, ' '));
  });
};

// ── Scrollable interactive popover showing counts + percentages + tasks/tickets/leads ──
const InteractiveCategoryPopover = ({
  point,
  pinned,
  seriesConfig,
  visibleSeriesConfig,
  activeSeriesFilter = 'all',
  periodTotals,
  containerWidth,
  onMouseEnter,
  onMouseLeave,
  onUnpin,
}) => {
  if (!point?.row) return null;
  const row = point.row;
  const allDetails = Array.isArray(row.details) ? row.details : [];
  const details = filterDetailsByMetric(allDetails, activeSeriesFilter);
  const isFiltered = activeSeriesFilter && activeSeriesFilter !== 'all';
  const totalDetails = isFiltered ? details.length : (row.details_total ?? allDetails.length);
  const displaySeries = (visibleSeriesConfig && visibleSeriesConfig.length > 0) ? visibleSeriesConfig : (seriesConfig || []);
  const activeSeriesObj = isFiltered ? (seriesConfig || []).find((s) => s.key === activeSeriesFilter) : null;

  // Position near hovered dot without escaping container; flip left if past midpoint
  const rawX = Number(point.chartX ?? 160);
  const flipLeft = containerWidth > 0 && rawX > containerWidth * 0.52;
  const posStyle = flipLeft
    ? { right: Math.max(8, (containerWidth - rawX) + 10), top: 6 }
    : { left: Math.max(8, rawX + 10), top: 6 };

  return (
    <div
      style={posStyle}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      data-testid="chart-interactive-popover"
      className="absolute z-40 w-72 sm:w-80 bg-white border border-slate-200 rounded-xl shadow-2xl p-3 text-xs pointer-events-auto"
    >
      <div className="flex items-center justify-between gap-2 font-bold text-slate-900 mb-1.5 border-b border-slate-100 pb-1.5">
        <span className="truncate">{row.sub || row.label}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {pinned ? (
            <button
              type="button"
              onClick={onUnpin}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[10px] font-semibold"
              title="Unpin details"
            >
              <Pin className="w-2.5 h-2.5" />
              Pinned
              <X className="w-2.5 h-2.5" />
            </button>
          ) : (
            <span className="text-[10px] font-normal text-slate-400">Move here to scroll</span>
          )}
        </div>
      </div>

      {/* Count + Percentage breakdown for visible metric(s) in this dot */}
      <div className="space-y-1 mb-2">
        {displaySeries.map((sc) => {
          const meta = getBucketMetricMeta(row, sc, seriesConfig, periodTotals);
          return (
            <div key={sc.key} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-slate-700 min-w-0 truncate">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: sc.color }} />
                <span className="truncate">{sc.label}</span>
              </span>
              <span className="font-bold text-slate-900 whitespace-nowrap">
                {meta.count}
                <span className="ml-1 font-semibold text-slate-500">
                  ({meta.pct}{meta.basis ? ` ${meta.basis}` : ''})
                </span>
              </span>
            </div>
          );
        })}
      </div>

      {(allDetails.length > 0 || isFiltered) && (
        <div className="border-t border-slate-100 pt-2 mt-1.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <span>
              {activeSeriesObj ? `${activeSeriesObj.label} Details` : 'Details'} ({totalDetails})
            </span>
            {details.length > 3 && <span className="normal-case font-normal text-blue-600">Scroll ↓</span>}
          </div>
          {details.length === 0 ? (
            <div className="text-[11px] text-slate-400 py-2 text-center bg-slate-50 rounded-md">
              No {activeSeriesObj?.label?.toLowerCase() || 'matching'} items in this period
            </div>
          ) : (
            <div
              className="space-y-1.5 max-h-44 overflow-y-auto overscroll-contain pr-1"
              onWheel={(e) => e.stopPropagation()}
            >
              {details.map((d, idx) => (
                <div key={idx} className="bg-slate-50/90 rounded-md px-2 py-1.5 space-y-1 border border-slate-100">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 break-words leading-snug">{d.title}</div>
                      {d.meta && <div className="text-[10px] text-slate-500 break-words">{d.meta}</div>}
                    </div>
                    {d.tag && (
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${TAG_TONE[d.tag_tone] || TAG_TONE.slate}`}>
                        {d.tag}
                      </span>
                    )}
                  </div>
                  {Array.isArray(d.dates) && d.dates.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {d.dates.map((dtItem, di) => (
                        <span
                          key={di}
                          className="px-1.5 py-0.5 rounded bg-white border border-slate-200/80 text-[9px] text-slate-600"
                        >
                          <span className="font-semibold text-slate-700">{dtItem.label}:</span> {dtItem.value}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {!isFiltered && totalDetails > details.length && (
            <div className="text-[10px] text-slate-400 italic text-right">
              +{totalDetails - details.length} more
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ── ONE overall chart card per KPI category ─────────────────────────────────
const CategoryOverviewCard = ({ cat, summary, fallbackKpis, supportSummary, scopeSub, theme }) => {
  // Build fallback series if backend category_summaries is absent
  const palette = [theme?.color || '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];
  const effective = summary || (() => {
    const first = fallbackKpis?.[0];
    const series = (first?.series || []).map((pt, idx) => {
      const row = { label: pt.label, sub: pt.sub, details: [] };
      for (const k of fallbackKpis || []) {
        row[k.id] = Number(k.series?.[idx]?.value || 0);
      }
      return row;
    });
    return {
      title: `${cat} Overview`,
      subtitle: `Combined breakdown across ${scopeSub}`,
      series_config: (fallbackKpis || []).map((k, idx) => ({
        key: k.id,
        label: k.label,
        color: palette[idx % palette.length],
      })),
      summary_pills: (fallbackKpis || []).map((k) => ({
        key: k.id,
        label: k.label,
        value: formatValue(k.display_value ?? k.total ?? 0, k.unit),
        tone: 'slate',
      })),
      series,
    };
  })();

  const chartData = effective.series || [];
  const seriesConfig = effective.series_config || [];
  const sup = effective.support_summary || supportSummary;
  const tasksSummary = effective.tasks_summary || null;
  const onHoldTickets = sup?.on_hold_tickets || [];
  const onHoldCount = sup?.on_hold_count ?? onHoldTickets.length;
  const catSlug = cat.toLowerCase().replace(/\W+/g, '-');

  const chartWrapRef = useRef(null);
  const closeTimerRef = useRef(null);
  const isPopoverHoveredRef = useRef(false);
  const [hoverPoint, setHoverPoint] = useState(null);
  const [pinnedPoint, setPinnedPoint] = useState(null);
  const [activeSeriesFilter, setActiveSeriesFilter] = useState('all');

  const resolvedSeriesFilter =
    activeSeriesFilter !== 'all' && seriesConfig.some((sc) => sc.key === activeSeriesFilter)
      ? activeSeriesFilter
      : 'all';
  const visibleSeriesConfig =
    resolvedSeriesFilter === 'all'
      ? seriesConfig
      : seriesConfig.filter((sc) => sc.key === resolvedSeriesFilter);

  useEffect(() => {
    setHoverPoint(null);
    setPinnedPoint(null);
  }, [chartData]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const periodTotals = {};
  for (const sc of seriesConfig) {
    periodTotals[sc.key] = chartData.reduce((acc, r) => acc + Number(r?.[sc.key] ?? 0), 0);
  }

  const cancelClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      if (!isPopoverHoveredRef.current) {
        setHoverPoint(null);
      }
    }, 180);
  };

  // Recharts v3 emits activeTooltipIndex / activeLabel / activeCoordinate in chart mouse handlers (activePayload was removed in v3).
  const resolveChartPoint = (state) => {
    if (!state || !Array.isArray(chartData) || chartData.length === 0) return null;
    let row = state?.activePayload?.[0]?.payload || null;
    let rowIndex = row ? chartData.indexOf(row) : -1;

    if (!row) {
      const rawIdx = state?.activeTooltipIndex ?? state?.activeIndex;
      const parsedIdx = typeof rawIdx === 'number' ? rawIdx : (rawIdx != null && rawIdx !== '' ? Number(rawIdx) : NaN);
      if (Number.isInteger(parsedIdx) && parsedIdx >= 0 && parsedIdx < chartData.length) {
        row = chartData[parsedIdx];
        rowIndex = parsedIdx;
      } else if (state?.activeLabel != null) {
        rowIndex = chartData.findIndex(
          (r) => String(r?.label ?? '') === String(state.activeLabel) || String(r?.sub ?? '') === String(state.activeLabel)
        );
        if (rowIndex >= 0) row = chartData[rowIndex];
      }
    }

    if (!row) return null;
    const width = chartWrapRef.current?.clientWidth || 640;
    const fallbackX =
      rowIndex >= 0 && chartData.length > 1
        ? 44 + (rowIndex / (chartData.length - 1)) * Math.max(120, width - 64)
        : width * 0.45;
    const coordX = state?.activeCoordinate?.x != null ? Number(state.activeCoordinate.x) : NaN;
    const coordY = state?.activeCoordinate?.y != null ? Number(state.activeCoordinate.y) : NaN;
    return {
      row,
      chartX: Number.isFinite(coordX) ? coordX : fallbackX,
      chartY: Number.isFinite(coordY) ? coordY : 40,
    };
  };

  const activePoint = pinnedPoint || hoverPoint;
  const containerWidth = chartWrapRef.current?.clientWidth || 640;
  const fmtIstShort = (iso) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      });
    } catch {
      return '—';
    }
  };

  return (
    <Card className="p-5 bg-white" data-testid={`kpi-section-card-${catSlug}`}>
      <div className="flex items-start justify-between flex-wrap gap-3 mb-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: theme?.color || '#3b82f6' }}>
            {cat} Overview
          </p>
          <h3 className="text-base font-bold text-slate-900">{effective.title}</h3>
          <p className="text-xs text-slate-500">
            {effective.subtitle} across {scopeSub} · Hover or click dots to view &amp; scroll details
          </p>
        </div>

        {sup ? (
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-100 text-amber-800 font-semibold" data-testid="support-summary-assigned">
              Assigned: {sup.total_assigned ?? 0}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-800 font-semibold" data-testid="support-summary-resolved">
              Resolved: {sup.total_resolved ?? 0} ({sup.total_assigned > 0 ? fmtPct(sup.total_resolved, sup.total_assigned) : '0%'})
            </span>
            {typeof sup.all_time_assigned === 'number' && (
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-800 font-semibold" data-testid="support-summary-alltime">
                All-Time: {sup.all_time_resolved ?? 0}/{sup.all_time_assigned} Resolved ({fmtPct(sup.all_time_resolved, sup.all_time_assigned)})
              </span>
            )}
            <span className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 font-semibold" data-testid="support-summary-on-hold">
              On Hold: {onHoldCount}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold" data-testid="support-summary-open">
              Open: {sup.total_open ?? 0}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-100 text-blue-800 font-semibold" data-testid="support-summary-rate">
              Rate: {sup.resolution_rate ?? 0}%
            </span>
            <span
              className="px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-100 text-purple-800 font-semibold"
              data-testid="support-summary-avg-time"
              title="Average time between assigned date and resolved date"
            >
              Avg Assigned → Resolved: {sup.avg_resolution_hours ?? 0} hrs
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap text-xs">
            {(effective.summary_pills || []).map((p) => {
              const pctSuffix = getPillPctSuffix(p, effective.summary_pills, sup, tasksSummary);
              return (
                <span
                  key={p.key}
                  className={`px-2.5 py-1 rounded-lg border font-semibold ${PILL_TONE[p.tone] || PILL_TONE.slate}`}
                  data-testid={`summary-pill-${p.key}`}
                >
                  {p.label}: {p.value}{pctSuffix}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Support Center extra KPIs row (e.g. Overdue) */}
      {sup && (effective.summary_pills || []).some(p => p.key === 'support_overdue_queries') && (
        <div className="flex items-center gap-2 flex-wrap text-xs mb-3">
          {effective.summary_pills
            .filter(p => p.key === 'support_overdue_queries')
            .map((p) => (
              <span key={p.key} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-medium">
                {p.label}: <strong className="text-slate-900">{p.value}</strong>
              </span>
            ))}
        </div>
      )}

      {/* Interactive Line Filter — isolate a single series line & filter hover items */}
      {seriesConfig.length > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap mb-3" data-testid={`series-filter-${catSlug}`}>
          <span className="text-[11px] font-medium text-slate-400 mr-1">Filter line:</span>
          <button
            type="button"
            onClick={() => setActiveSeriesFilter('all')}
            data-testid={`series-filter-btn-${catSlug}-all`}
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              resolvedSeriesFilter === 'all'
                ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            All ({seriesConfig.length})
          </button>
          {seriesConfig.map((sc) => {
            const isSelected = resolvedSeriesFilter === sc.key;
            return (
              <button
                key={sc.key}
                type="button"
                onClick={() => setActiveSeriesFilter(isSelected ? 'all' : sc.key)}
                data-testid={`series-filter-btn-${catSlug}-${sc.key}`}
                style={isSelected ? { backgroundColor: sc.color, borderColor: sc.color } : undefined}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  isSelected
                    ? 'text-white shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isSelected ? '#ffffff' : sc.color }}
                />
                {sc.label}
              </button>
            );
          })}
        </div>
      )}

      <div
        ref={chartWrapRef}
        className="relative h-56"
        data-testid={`category-chart-${catSlug}`}
        onMouseLeave={scheduleClose}
      >
        {chartData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400 bg-slate-50/70 rounded-xl border border-dashed border-slate-200">
            No days have arrived yet in this selected period.
          </div>
        ) : (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            onMouseMove={(state) => {
              if (isPopoverHoveredRef.current || pinnedPoint) return;
              if (state?.isTooltipActive === false) {
                scheduleClose();
                return;
              }
              const pt = resolveChartPoint(state);
              if (!pt) {
                scheduleClose();
                return;
              }
              cancelClose();
              setHoverPoint(pt);
            }}
            onClick={(state) => {
              const pt = resolveChartPoint(state);
              if (!pt) return;
              setPinnedPoint((prev) => (prev?.row?.label === pt.row.label ? null : pt));
            }}
          >
            <defs>
              {visibleSeriesConfig.map((sc) => (
                <linearGradient key={`grad-${catSlug}-${sc.key}`} id={`grad-${catSlug}-${sc.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={sc.color} stopOpacity={sc.stackId ? 0.42 : 0.28} />
                  <stop offset="100%" stopColor={sc.color} stopOpacity={0.03} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={34} />
            <Tooltip content={() => null} cursor={{ stroke: '#cbd5e1', strokeWidth: 1, strokeDasharray: '3 3' }} />
            <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
            {visibleSeriesConfig.map((sc) => (
              <Area
                key={sc.key}
                type="monotone"
                dataKey={sc.key}
                name={sc.label}
                stroke={sc.color}
                strokeWidth={2.2}
                fill={`url(#grad-${catSlug}-${sc.key})`}
                stackId={sc.stackId || undefined}
                dot={{ r: 4, fill: sc.color, strokeWidth: 1.5, stroke: '#ffffff', style: { cursor: 'pointer' } }}
                activeDot={{ r: 6, fill: sc.color, strokeWidth: 2, stroke: '#ffffff', style: { cursor: 'pointer' } }}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
        )}

        {activePoint && (
          <InteractiveCategoryPopover
            point={activePoint}
            pinned={Boolean(pinnedPoint)}
            seriesConfig={seriesConfig}
            visibleSeriesConfig={visibleSeriesConfig}
            activeSeriesFilter={resolvedSeriesFilter}
            periodTotals={periodTotals}
            containerWidth={containerWidth}
            onMouseEnter={() => {
              cancelClose();
              isPopoverHoveredRef.current = true;
            }}
            onMouseLeave={() => {
              isPopoverHoveredRef.current = false;
              scheduleClose();
            }}
            onUnpin={() => {
              isPopoverHoveredRef.current = false;
              setPinnedPoint(null);
              setHoverPoint(null);
            }}
          />
        )}
      </div>

      {/* Currently On Hold Queries List (Support Center only) */}
      {sup && (
        <div className="mt-4 pt-4 border-t border-slate-100" data-testid="support-on-hold-section">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-orange-700 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Currently On Hold ({onHoldCount})
            </h4>
          </div>
          {onHoldTickets.length === 0 ? (
            <p className="text-xs text-slate-400 italic">No tickets currently on hold.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1" data-testid="support-on-hold-list">
              {onHoldTickets.map((t) => {
                const qLink = `/admin/support?tab=on_hold&search=${encodeURIComponent(t.ticket_number || t.id)}`;
                return (
                  <div
                    key={t.id || t.ticket_number}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg border border-orange-200/70 bg-orange-50/40 text-xs"
                    data-testid={`on-hold-ticket-${t.ticket_number || t.id}`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-orange-900 bg-orange-100 px-1.5 py-0.5 rounded">
                          #{t.ticket_number || '—'}
                        </span>
                        <span className="font-semibold text-slate-800">{t.name || 'Customer'}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 uppercase text-[10px] font-semibold">
                          {t.query_type}
                        </span>
                        <span className="text-[11px] font-medium text-orange-800">
                          Reason: {t.hold_reason}
                        </span>
                      </div>
                      {t.summary && (
                        <p className="text-slate-600 truncate max-w-2xl">{t.summary}</p>
                      )}
                      <div className="flex flex-wrap gap-2 text-[10px] text-slate-500 pt-0.5">
                        {t.raised_at && <span>Raised: <strong className="text-slate-700">{fmtIstShort(t.raised_at)}</strong></span>}
                        {t.assigned_at && <span>Assigned: <strong className="text-slate-700">{fmtIstShort(t.assigned_at)}</strong></span>}
                        {t.hold_started_at && <span>On Hold: <strong className="text-orange-800">{fmtIstShort(t.hold_started_at)}</strong></span>}
                        {t.resolved_at && <span>Resolved: <strong className="text-emerald-700">{fmtIstShort(t.resolved_at)}</strong></span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <a
                        href={qLink}
                        className="px-2.5 py-1 rounded-md bg-white border border-orange-300 text-orange-800 hover:bg-orange-100 font-semibold text-[11px] transition"
                      >
                        Open →
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Card>
  );
};


// ─── Financial Growth section ────────────────────────────────────────────
const FinancialGrowthSection = ({ userId, selfMode }) => {
  const { getAuthHeaders } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const load = async () => {
      if (!userId) return;
      setLoading(true);
      setForbidden(false);
      try {
        const url = selfMode
          ? `${API}/me/salaries/timeseries?months=12`
          : `${API}/users/${userId}/salaries/timeseries?months=12`;
        const res = await fetchClient.get(url, { headers: getAuthHeaders(), signal: controller.signal });
        if (!cancelled) setData(res.data);
      } catch (err) {
        if (cancelled || fetchClient.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        if (err?.response?.status === 403) {
          setForbidden(true);
        } else {
          setData({ records: [], summary: { total_base: 0, total_incentive: 0, total_deduction: 0, total_net: 0, growth_pct: null, records_count: 0 } });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; controller.abort(); };
  }, [userId, selfMode, getAuthHeaders]);

  if (forbidden) return null; // silently hide when user isn't allowed to see finance

  const records = data?.records || [];
  const summary = data?.summary || {};
  const chartData = records.map(r => ({
    month: (r.month || '').slice(2),  // "26-01"
    base: Number(r.base_salary || 0),
    incentive: Number(r.incentive || 0),
    deduction: Number(r.deduction || 0),
    net: Number(r.net_paid || 0),
  }));

  const fmt = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;
  const growthTone = (summary.growth_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600';

  return (
    <Card className="p-4 md:p-5 mt-6" data-testid="financial-growth-section">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Wallet className="w-4 h-4 text-emerald-600" />
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Financial Growth</span>
          </div>
          <h2 className="text-lg md:text-xl font-bold text-slate-900">Monthly compensation over time</h2>
          <p className="text-xs text-slate-500 mt-0.5">Base salary + incentive minus deductions, mirrored to the Expenses ledger.</p>
        </div>
        {summary.growth_pct !== null && summary.growth_pct !== undefined && (
          <div className={`flex items-center gap-1 text-sm font-semibold ${growthTone}`}>
            {summary.growth_pct >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
            {summary.growth_pct >= 0 ? '+' : ''}{summary.growth_pct}% growth
          </div>
        )}
      </div>

      {loading ? (
        <LoadingSpinner text="Loading compensation…" />
      ) : records.length === 0 ? (
        <div className="bg-slate-50 border border-dashed border-slate-200 rounded-lg p-6 text-center text-sm text-slate-500" data-testid="financial-growth-empty">
          <PiggyBank className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          No salary records yet. {selfMode ? 'Ask an admin to import your salary sheet.' : 'Import a salary sheet from Users & Roles → Import Salaries.'}
        </div>
      ) : (
        <>
          {/* Summary tiles */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 mb-4">
            <SumTile label="Total base" value={fmt(summary.total_base)} tone="bg-blue-50 text-blue-800 border-blue-100" testid="summary-base" />
            <SumTile label="Total incentive" value={fmt(summary.total_incentive)} tone="bg-emerald-50 text-emerald-800 border-emerald-100" testid="summary-incentive" />
            <SumTile label="Total deduction" value={fmt(summary.total_deduction)} tone="bg-red-50 text-red-800 border-red-100" testid="summary-deduction" />
            <SumTile label="Total net paid" value={fmt(summary.total_net)} tone="bg-slate-900 text-white border-slate-900" testid="summary-net" />
          </div>

          {/* Stacked bar chart */}
          <div className="h-56" data-testid="financial-growth-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 5, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={40} tickFormatter={(v) => v >= 1000 ? `${Math.round(v/1000)}k` : v} />
                <Tooltip
                  contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
                  formatter={(v, name) => [fmt(v), name]}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
                <Bar dataKey="base" stackId="pay" name="Base" fill="#3b82f6" radius={[0, 0, 0, 0]} />
                <Bar dataKey="incentive" stackId="pay" name="Incentive" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Monthly table */}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 uppercase tracking-wide">
                <tr>
                  <th className="text-left py-2 px-2 font-medium">Month</th>
                  <th className="text-right py-2 px-2 font-medium">Base</th>
                  <th className="text-right py-2 px-2 font-medium">Incentive</th>
                  <th className="text-right py-2 px-2 font-medium">Deduction</th>
                  <th className="text-right py-2 px-2 font-medium">Net paid</th>
                  <th className="text-left py-2 px-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...records].reverse().map(r => (
                  <tr key={r.id} data-testid={`salary-row-${r.id}`}>
                    <td className="py-1.5 px-2 font-medium text-slate-800">{r.month}</td>
                    <td className="py-1.5 px-2 text-right text-slate-700">{fmt(r.base_salary)}</td>
                    <td className="py-1.5 px-2 text-right text-emerald-700">{fmt(r.incentive)}</td>
                    <td className="py-1.5 px-2 text-right text-red-700">{fmt(r.deduction)}</td>
                    <td className="py-1.5 px-2 text-right font-semibold text-slate-900">{fmt(r.net_paid)}</td>
                    <td className="py-1.5 px-2 text-slate-500 truncate max-w-[200px]">{r.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
};

const SumTile = ({ label, value, tone, testid }) => (
  <div className={`rounded-xl border p-2.5 ${tone}`} data-testid={testid}>
    <div className="text-[10px] uppercase tracking-wide opacity-80">{label}</div>
    <div className="text-base md:text-lg font-bold mt-0.5">{value}</div>
  </div>
);

export default UserPerformance;
