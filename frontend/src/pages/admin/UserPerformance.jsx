import { useState, useEffect } from 'react';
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
  BarChart3, TrendingUp, TrendingDown, Minus, Clock, CheckCircle2, AlertTriangle,
  Users as UsersIcon, IndianRupee, ArrowLeft, Sparkles, Wallet, PiggyBank, FileDown, Loader2,
  Phone, MapPin,
} from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SCOPE_TABS = [
  { key: 'week',    label: 'Week',    sub: 'days' },
  { key: 'month',   label: 'Month',   sub: 'weeks' },
  { key: 'quarter', label: 'Quarter', sub: 'months' },
  { key: 'year',    label: 'Year',    sub: 'quarters' },
];

const iconFor = (kpi) => {
  const cat = kpi.category || '';
  if (cat.includes('Support')) return kpi.id.includes('breach') ? AlertTriangle : Clock;
  if (cat.includes('B2B')) return IndianRupee;
  if (cat.includes('B2C')) return UsersIcon;
  if (cat.includes('Task')) return CheckCircle2;
  if (cat.includes('Social')) return TrendingUp;
  if (cat.includes('Future Skills')) return TrendingUp;
  if (cat.includes('Telecalling')) return Phone;
  return TrendingUp;
};

const formatValue = (val, unit) => {
  if (val === null || val === undefined) return '—';
  if (unit === '₹') return `₹${Number(val).toLocaleString('en-IN')}`;
  if (unit === '%') return `${val}%`;
  if (unit === 'hours') return `${val} hrs`;
  return Number(val).toLocaleString('en-IN');
};

const trendColor = (t) => (t > 0 ? 'text-green-600' : t < 0 ? 'text-red-600' : 'text-slate-400');
const TrendIcon = ({ t }) => (t > 0 ? <TrendingUp className="w-3.5 h-3.5" /> : t < 0 ? <TrendingDown className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />);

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
            {userId && (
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

        {/* KPI grouped by category (Tasks & Responsibilities on top, Support Center below) */}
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
                return (
                  <section key={cat} data-testid={`kpi-category-${cat.toLowerCase().replace(/\W+/g,'-')}`}>
                    <div className="flex items-center gap-2 mb-3 px-1">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.color }} />
                      <h2 className="text-base font-bold text-slate-900">{cat}</h2>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${theme.badge}`}>
                        {kpis.length} {kpis.length === 1 ? 'metric' : 'metrics'}
                      </span>
                    </div>
                    {cat === 'Support Center' && data.support_summary && (
                      <SupportCenterSummaryCard summary={data.support_summary} scopeSub={scopeSub} />
                    )}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {kpis.map(kpi => (
                        <KpiChartCard key={kpi.id} kpi={kpi} scopeSub={scopeSub} theme={theme} />
                      ))}
                    </div>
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

// ── Combined Support Center Assigned vs Resolved graph ───────────────────────
const SupportCenterSummaryCard = ({ summary, scopeSub }) => {
  const chartData = (summary?.series || []).map(pt => ({
    label: pt.label,
    sub: pt.sub,
    assigned: Number(pt.assigned || 0),
    resolved: Number(pt.resolved || 0),
    on_hold: Number(pt.on_hold || 0),
  }));
  const onHoldTickets = summary?.on_hold_tickets || [];
  const onHoldCount = summary?.on_hold_count ?? onHoldTickets.length;

  return (
    <Card className="p-5 bg-white mb-4 border-amber-200/70" data-testid="support-center-summary-card">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-4">
        <div>
          <p className="text-[10px] font-semibold text-amber-600 uppercase tracking-wider">Support Center Overview</p>
          <h3 className="text-base font-bold text-slate-900">Queries Assigned vs Resolved</h3>
          <p className="text-xs text-slate-500">Breakdown across all Support Center queries across {scopeSub}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-100 text-amber-800 font-semibold" data-testid="support-summary-assigned">
            Assigned: {summary.total_assigned ?? 0}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-800 font-semibold" data-testid="support-summary-resolved">
            Resolved: {summary.total_resolved ?? 0}
          </span>
          {typeof summary.all_time_assigned === 'number' && (
            <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-800 font-semibold" data-testid="support-summary-alltime">
              All-Time: {summary.all_time_resolved ?? 0}/{summary.all_time_assigned} Resolved
            </span>
          )}
          <span className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 font-semibold" data-testid="support-summary-on-hold">
            On Hold: {onHoldCount}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold" data-testid="support-summary-open">
            Open: {summary.total_open ?? 0}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-100 text-blue-800 font-semibold" data-testid="support-summary-rate">
            Rate: {summary.resolution_rate ?? 0}%
          </span>
        </div>
      </div>

      <div className="h-48" data-testid="support-center-summary-chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={32} />
            <Tooltip
              contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
              labelFormatter={(l, pl) => pl?.[0]?.payload?.sub || l}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
            <Bar dataKey="assigned" name="Assigned" fill="#f59e0b" radius={[4, 4, 0, 0]} />
            <Bar dataKey="resolved" name="Resolved" fill="#10b981" radius={[4, 4, 0, 0]} />
            <Bar dataKey="on_hold" name="On Hold" fill="#f97316" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Currently On Hold Queries List */}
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
              const heldSince = t.hold_started_at
                ? new Date(t.hold_started_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                : '—';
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
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] text-slate-500">Held since {heldSince}</span>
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
    </Card>
  );
};

// ── One KPI chart card ───────────────────────────────────────────────────────
const KpiChartCard = ({ kpi, scopeSub, theme }) => {
  const Icon = iconFor(kpi);
  const data = (kpi.series || []).map(pt => ({
    label: pt.label,
    sub: pt.sub,
    value: typeof pt.value === 'number' ? pt.value : Number(pt.value) || 0,
  }));
  const trend = kpi.trend || 0;
  const isPct = kpi.unit === '%';
  const isHrs = kpi.unit === 'hours';
  const isSnapshot = kpi.aggregation === 'snapshot' || kpi.aggregation === 'max';
  const display = kpi.display_value ?? kpi.total ?? 0;

  // Compute % change for the header pill
  const lastVal = data[data.length - 1]?.value ?? 0;
  const prevVal = data[data.length - 2]?.value ?? 0;
  let pctChange = 0;
  if (prevVal !== 0) pctChange = ((lastVal - prevVal) / Math.abs(prevVal)) * 100;
  else if (lastVal !== 0) pctChange = 100;

  const gradientId = `grad-${kpi.id}`;
  // Chart color uses the CATEGORY theme; trend pill still colors by direction
  const strokeColor = theme?.color || '#3b82f6';

  return (
    <Card className="p-5 bg-white" data-testid={`kpi-card-${kpi.id}`}>
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center"
            style={{ backgroundColor: strokeColor + '20' }}>
            <Icon className="w-4 h-4" style={{ color: strokeColor }} />
          </div>
          <div>
            <p className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">{kpi.category}</p>
            <p className="text-sm font-semibold text-slate-800">{kpi.label}</p>
          </div>
        </div>
        <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${trendColor(trend)} ${
          trend > 0 ? 'bg-green-50' : trend < 0 ? 'bg-red-50' : 'bg-slate-50'
        }`} data-testid={`kpi-trend-${kpi.id}`}>
          <TrendIcon t={trend} />
          {pctChange !== 0 ? `${pctChange > 0 ? '+' : ''}${pctChange.toFixed(1)}%` : '0%'}
        </div>
      </div>

      <div className="flex items-baseline gap-2 mb-3">
        <p className="text-3xl font-bold text-slate-900" data-testid={`kpi-value-${kpi.id}`}>
          {formatValue(display, kpi.unit)}
        </p>
        <p className="text-xs text-slate-400">
          {isSnapshot ? `peak across ${scopeSub}` : isPct || isHrs ? `avg across ${scopeSub}` : `total across ${scopeSub}`}
        </p>
      </div>

      <div className="h-32" data-testid={`kpi-chart-${kpi.id}`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity={0.35} />
                <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={30} />
            <Tooltip
              contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
              formatter={(v) => [formatValue(v, kpi.unit), kpi.label]}
              labelFormatter={(l, pl) => pl?.[0]?.payload?.sub || l}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={strokeColor}
              strokeWidth={2}
              fill={`url(#${gradientId})`}
              dot={{ r: 3, fill: strokeColor, strokeWidth: 0 }}
              activeDot={{ r: 5 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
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
