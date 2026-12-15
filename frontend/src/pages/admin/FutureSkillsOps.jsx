import { useState, useEffect, useCallback, useMemo } from 'react';
import fetchClient from '@/utils/fetchClient';
import {
  Users, IndianRupee, Plus, Trash2, Pencil,
  Check, X, Loader2, CheckCircle2, UserCheck,
  GraduationCap, RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { format, parseISO } from 'date-fns';
import { useAuth } from '../../context/AuthContext';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const fmtINR = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const fmtShortDate = (s) => {
  try { return s ? format(parseISO(s), 'd MMM yyyy') : '—'; } catch { return s || '—'; }
};
const fmtColDate = (s) => {
  try { return s ? format(parseISO(s), 'd MMM') : '—'; } catch { return s || '—'; }
};

const ATT_OPTIONS = [
  { value: 'present', label: 'P', full: 'Present', cls: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'absent',  label: 'A', full: 'Absent',  cls: 'bg-rose-600 text-white border-rose-600' },
  { value: 'late',    label: 'L', full: 'Late',    cls: 'bg-amber-500 text-white border-amber-500' },
  { value: 'excused', label: 'E', full: 'Excused', cls: 'bg-slate-600 text-white border-slate-600' },
];

const OpModal = ({ title, onClose, children, maxWidth = 'max-w-2xl', testid }) => (
  <div
    className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
  >
    <div className={`bg-white rounded-2xl shadow-2xl w-full ${maxWidth} max-h-[90vh] overflow-y-auto`} data-testid={testid}>
      <div className="sticky top-0 bg-white border-b border-slate-100 p-4 flex items-center justify-between z-10">
        <div className="font-black text-[#1E3A5F]">{title}</div>
        <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg" data-testid="op-modal-close">
          <X className="w-5 h-5 text-slate-500" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </div>
  </div>
);

/**
 * Class Logs, Class-wise Educator Pay (Hr + Travel), and Student Attendance by Class Date.
 */
export const ClassesAttendancePanel = ({ getAuthHeaders }) => {
  const { user } = useAuth();
  const isCenterOwner = user?.role === 'fs_center_owner';

  const [viewMode, setViewMode] = useState('logs'); // 'logs' | 'matrix'
  const [centers, setCenters] = useState([]);
  const [batches, setBatches] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);

  const [centerId, setCenterId] = useState('all');
  const [batchId, setBatchId] = useState('all');
  const [month, setMonth] = useState('');
  const [educatorFilter, setEducatorFilter] = useState('');

  const [sessions, setSessions] = useState([]);
  const [summary, setSummary] = useState({});
  const [byEducator, setByEducator] = useState([]);
  const [loading, setLoading] = useState(false);

  const [matrixBatchId, setMatrixBatchId] = useState('');
  const [matrixData, setMatrixData] = useState(null);
  const [matrixLoading, setMatrixLoading] = useState(false);

  const [modal, setModal] = useState(null); // { mode: 'add' | 'edit', session?: ... }

  useEffect(() => {
    const headers = getAuthHeaders();
    Promise.all([
      fetchClient.get(`${API}/admin/future-skills/centers`, { headers }).catch(() => ({ data: { centers: [] } })),
      fetchClient.get(`${API}/admin/future-skills/batches`, { headers }).catch(() => ({ data: { batches: [] } })),
      fetchClient.get(`${API}/admin/future-skills/staff-options`, { headers }).catch(() => ({ data: { staff: [] } })),
    ]).then(([cRes, bRes, sRes]) => {
      setCenters(cRes.data?.centers || []);
      const loadedBatches = bRes.data?.batches || [];
      setBatches(loadedBatches);
      setStaffOptions(sRes.data?.staff || []);
      if (loadedBatches.length && !matrixBatchId) {
        const preferred = loadedBatches.find((b) => (b.student_count || 0) > 0) || loadedBatches[0];
        if (preferred) setMatrixBatchId(preferred.id);
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getAuthHeaders]);

  const loadClasses = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (centerId && centerId !== 'all') params.set('center_id', centerId);
      if (batchId && batchId !== 'all') params.set('batch_id', batchId);
      if (month) params.set('month', month);
      if (educatorFilter.trim()) params.set('educator', educatorFilter.trim());
      const r = await fetchClient.get(`${API}/admin/future-skills/classes?${params}`, { headers: getAuthHeaders() });
      setSessions(r.data?.sessions || []);
      setSummary(r.data?.summary || {});
      setByEducator(r.data?.by_educator || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load class sessions');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, centerId, batchId, month, educatorFilter]);

  useEffect(() => { loadClasses(); }, [loadClasses]);

  const loadMatrix = useCallback(async () => {
    const targetBatch = matrixBatchId || (batchId !== 'all' ? batchId : '');
    if (!targetBatch) { setMatrixData(null); return; }
    setMatrixLoading(true);
    try {
      const params = new URLSearchParams({ batch_id: targetBatch });
      if (month) params.set('month', month);
      const r = await fetchClient.get(`${API}/admin/future-skills/attendance-matrix?${params}`, { headers: getAuthHeaders() });
      setMatrixData(r.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load attendance sheet');
    } finally {
      setMatrixLoading(false);
    }
  }, [getAuthHeaders, matrixBatchId, batchId, month]);

  useEffect(() => {
    if (viewMode === 'matrix') loadMatrix();
  }, [viewMode, loadMatrix]);

  const visibleBatches = useMemo(() => {
    if (centerId && centerId !== 'all') return batches.filter((b) => b.center_id === centerId);
    return batches;
  }, [batches, centerId]);

  const handleDeleteSession = async (sess) => {
    if (!window.confirm(`Delete class on ${sess.class_date} (${sess.batch_name})? This also removes its linked educator expense entry.`)) return;
    try {
      await fetchClient.delete(`${API}/admin/future-skills/classes/session/${sess.id}`, { headers: getAuthHeaders() });
      toast.success('Class deleted');
      loadClasses();
      if (viewMode === 'matrix') loadMatrix();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Delete failed');
    }
  };

  return (
    <div className="space-y-4" data-testid="classes-attendance-panel">
      {/* Toolbar & Filters */}
      <div className="bg-white rounded-2xl border border-slate-100 p-3 flex flex-wrap items-center gap-2">
        {!isCenterOwner && (
          <select
            value={centerId}
            onChange={(e) => { setCenterId(e.target.value); setBatchId('all'); }}
            className="text-xs px-3 py-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
            data-testid="classes-center-filter"
          >
            <option value="all">All Centres</option>
            {centers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}

        <select
          value={viewMode === 'matrix' ? (matrixBatchId || '') : batchId}
          onChange={(e) => {
            if (viewMode === 'matrix') setMatrixBatchId(e.target.value);
            else setBatchId(e.target.value);
          }}
          className="text-xs px-3 py-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
          data-testid="classes-batch-filter"
        >
          {viewMode !== 'matrix' && <option value="all">All Batches</option>}
          {viewMode === 'matrix' && !matrixBatchId && <option value="">Select a Batch…</option>}
          {visibleBatches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}{b.center_name ? ` (${b.center_name})` : ''}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="text-xs px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
            data-testid="classes-month-filter"
          />
          {month && (
            <button
              type="button"
              onClick={() => setMonth('')}
              className="text-[11px] px-2 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
            >
              All
            </button>
          )}
        </div>

        {viewMode === 'logs' && (
          <input
            type="text"
            value={educatorFilter}
            onChange={(e) => setEducatorFilter(e.target.value)}
            placeholder="Filter educator…"
            className="text-xs px-3 py-2 rounded-lg border border-slate-200 bg-white w-40"
            data-testid="classes-educator-filter"
          />
        )}

        <div className="flex bg-slate-100 rounded-lg p-0.5 ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('logs')}
            className={`text-xs px-3 py-1.5 rounded-md font-bold ${viewMode === 'logs' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-600'}`}
            data-testid="classes-view-logs"
          >
            Class Logs &amp; Pay
          </button>
          <button
            type="button"
            onClick={() => setViewMode('matrix')}
            className={`text-xs px-3 py-1.5 rounded-md font-bold ${viewMode === 'matrix' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-600'}`}
            data-testid="classes-view-matrix"
          >
            Attendance Sheet
          </button>
        </div>

        <button
          type="button"
          onClick={() => setModal({ mode: 'add' })}
          className="text-xs px-3.5 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#0F1E33] text-white font-bold flex items-center gap-1.5"
          data-testid="log-class-btn"
        >
          <Plus className="w-3.5 h-3.5" /> Log Class &amp; Attendance
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border border-slate-100 p-3">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Classes Logged</div>
          <div className="text-xl font-black text-[#0F1E33] mt-0.5">{summary.total_classes || 0}</div>
          <div className="text-[11px] text-slate-500">{summary.total_hours || 0} total hrs</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 p-3">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Student Attendance</div>
          <div className="text-xl font-black text-emerald-700 mt-0.5">{summary.avg_attendance_pct ?? 0}%</div>
          <div className="text-[11px] text-slate-500">{summary.total_present || 0} / {summary.total_marked || 0} present</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 p-3">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Class Pay (Hours)</div>
          <div className="text-xl font-black text-[#1E3A5F] mt-0.5">{fmtINR(summary.total_teaching)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 p-3">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Travel Expense</div>
          <div className="text-xl font-black text-amber-700 mt-0.5">{fmtINR(summary.total_travel)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 p-3">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Total Educator Pay</div>
          <div className="text-xl font-black text-[#D63031] mt-0.5">{fmtINR(summary.total_pay)}</div>
        </div>
      </div>

      {/* Educator-wise payout roll-up */}
      {byEducator.length > 0 && viewMode === 'logs' && (
        <div className="bg-white rounded-2xl border border-slate-100 p-4">
          <div className="text-xs font-black text-[#1E3A5F] uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
            <IndianRupee className="w-3.5 h-3.5" /> Educator Payout Summary (Class-wise Hours + Travel)
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {byEducator.map((e) => (
              <div key={e.educator_name} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-xs">
                <div className="font-black text-[#0F1E33] truncate">{e.educator_name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{e.classes} class(es) · {e.hours} hr(s)</div>
                <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-200/70">
                  <span className="text-[11px] text-slate-600">{fmtINR(e.teaching_amount)} + {fmtINR(e.travel_expense)} travel</span>
                  <span className="font-black text-[#1E3A5F]">{fmtINR(e.total_pay)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Content */}
      {viewMode === 'logs' ? (
        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
          {loading && sessions.length === 0 ? (
            <div className="p-10 text-center text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline mr-2" /> Loading classes…</div>
          ) : sessions.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm" data-testid="classes-empty">
              No classes logged yet. Click &quot;Log Class &amp; Attendance&quot; to record class hours, educator travel, and student attendance.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-4 py-3 font-bold">Class Date</th>
                    <th className="text-left px-4 py-3 font-bold">Centre · Batch</th>
                    <th className="text-left px-4 py-3 font-bold">Educator</th>
                    <th className="text-left px-4 py-3 font-bold">Hours × Rate</th>
                    <th className="text-right px-4 py-3 font-bold">Travel</th>
                    <th className="text-right px-4 py-3 font-bold">Total Pay</th>
                    <th className="text-left px-4 py-3 font-bold">Attendance</th>
                    <th className="text-right px-4 py-3 font-bold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-t border-slate-100 hover:bg-slate-50/70" data-testid={`class-row-${s.id}`}>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-bold text-[#0F1E33] text-xs">{fmtShortDate(s.class_date)}</div>
                        {s.topic && <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{s.topic}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-semibold text-slate-800">{s.center_name || '—'}</div>
                        <div className="text-[11px] text-slate-500">{s.batch_name || '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-800">
                        {s.educator_name || <span className="text-slate-400">Unassigned</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        <span className="font-bold">{s.hours}h</span> × {fmtINR(s.hourly_rate)} = <span className="font-bold text-[#0F1E33]">{fmtINR(s.teaching_amount)}</span>
                      </td>
                      <td className="px-4 py-3 text-right text-xs font-semibold text-amber-700 whitespace-nowrap">{fmtINR(s.travel_expense)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="font-black text-[#1E3A5F] text-sm">{fmtINR(s.total_educator_pay)}</div>
                        {s.linked_expense_id && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">Synced to Expenses</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setModal({ mode: 'edit', session: s })}
                          className="text-xs px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold inline-flex items-center gap-1"
                        >
                          <UserCheck className="w-3 h-3" /> {s.present_count || 0}/{s.total_students || 0} Present
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setModal({ mode: 'edit', session: s })}
                          className="p-1.5 rounded hover:bg-slate-100 text-slate-500 hover:text-[#1E3A5F]"
                          title="Edit class & attendance"
                          data-testid={`class-edit-${s.id}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s)}
                          className="p-1.5 rounded hover:bg-rose-50 text-slate-500 hover:text-rose-600"
                          title="Delete class"
                          data-testid={`class-delete-${s.id}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <div className="font-black text-[#1E3A5F] text-sm flex items-center gap-2">
              <GraduationCap className="w-4 h-4" />
              Student Attendance Sheet by Class Date
              {matrixData?.batch?.name && <span className="text-xs font-semibold text-slate-500">· {matrixData.batch.name}</span>}
            </div>
            <button type="button" onClick={loadMatrix} className="text-xs text-slate-600 hover:text-[#1E3A5F] flex items-center gap-1 font-bold">
              <RefreshCw className={`w-3.5 h-3.5 ${matrixLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
          {matrixLoading ? (
            <div className="p-10 text-center text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline mr-2" /> Loading attendance sheet…</div>
          ) : !matrixBatchId ? (
            <div className="p-10 text-center text-slate-400 text-sm">Select a batch from the dropdown above to view attendance across class dates.</div>
          ) : !matrixData || (matrixData.columns?.length === 0 && matrixData.students?.length === 0) ? (
            <div className="p-10 text-center text-slate-400 text-sm">No classes or students logged for this batch yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-bold sticky left-0 bg-slate-50 z-10">Student</th>
                    <th className="text-left px-3 py-2.5 font-bold">Phone</th>
                    <th className="text-center px-3 py-2.5 font-bold">Summary</th>
                    {(matrixData.columns || []).map((col) => (
                      <th key={col.session_id} className="text-center px-3 py-2.5 font-bold whitespace-nowrap">
                        <div>{fmtColDate(col.class_date)}</div>
                        <div className="text-[9px] font-normal text-slate-400">{col.educator_name || ''}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(matrixData.students || []).map((st) => (
                    <tr key={st.student_id} className="border-t border-slate-100 hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-bold text-[#0F1E33] sticky left-0 bg-white z-10 whitespace-nowrap">{st.student_name}</td>
                      <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{st.parent_phone || '—'}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className="font-bold text-[#1E3A5F]">{st.present_count}/{st.total_classes}</span>
                        <span className="ml-1 text-[10px] text-slate-500">({st.attendance_pct}%)</span>
                      </td>
                      {(matrixData.columns || []).map((col) => {
                        const status = st.statuses?.[col.session_id] || '';
                        const opt = ATT_OPTIONS.find((o) => o.value === status);
                        return (
                          <td key={col.session_id} className="px-3 py-2.5 text-center">
                            {opt ? (
                              <span className={`inline-flex w-6 h-6 rounded-full items-center justify-center text-[10px] font-black border ${opt.cls}`} title={opt.full}>
                                {opt.label}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {modal && (
        <ClassSessionModal
          mode={modal.mode}
          session={modal.session}
          centers={centers}
          batches={batches}
          staffOptions={staffOptions}
          defaultCenterId={centerId !== 'all' ? centerId : (centers[0]?.id || '')}
          defaultBatchId={batchId !== 'all' ? batchId : ''}
          getAuthHeaders={getAuthHeaders}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            loadClasses();
            if (viewMode === 'matrix') loadMatrix();
          }}
        />
      )}
    </div>
  );
};


const ClassSessionModal = ({
  mode, session, centers, batches, staffOptions, defaultCenterId, defaultBatchId, getAuthHeaders, onClose, onSaved,
}) => {
  const isEdit = mode === 'edit';
  const today = new Date().toISOString().slice(0, 10);

  const [form, setForm] = useState({
    center_id: session?.center_id || defaultCenterId || '',
    batch_id: session?.batch_id || defaultBatchId || '',
    class_date: session?.class_date || today,
    hours: session?.hours ?? 1,
    hourly_rate: session?.hourly_rate ?? 700,
    travel_expense: session?.travel_expense ?? 200,
    educator_id: session?.educator_id || '',
    educator_name: session?.educator_name || '',
    topic: session?.topic || '',
    notes: session?.notes || '',
    sync_to_economics: session?.sync_to_economics ?? true,
  });
  const [attendance, setAttendance] = useState(session?.attendance || []);
  const [extraStudents, setExtraStudents] = useState([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [saving, setSaving] = useState(false);

  const availableBatches = form.center_id
    ? batches.filter((b) => b.center_id === form.center_id)
    : batches;

  const loadBatchRoster = useCallback(async (bid, keepExistingAttendance = false) => {
    if (!bid) { setAttendance([]); setExtraStudents([]); return; }
    setLoadingRoster(true);
    try {
      const r = await fetchClient.get(`${API}/admin/future-skills/batches/${bid}/students`, { headers: getAuthHeaders() });
      const batchStudents = r.data?.students || [];
      const otherCenter = r.data?.other_center_students || [];
      setExtraStudents(otherCenter);
      if (!keepExistingAttendance) {
        if (typeof r.data?.default_hours === 'number' && r.data.default_hours > 0) {
          setForm((prev) => ({ ...prev, hours: r.data.default_hours }));
        }
        setAttendance(batchStudents.map((s) => ({
          student_id: s.id,
          student_name: s.student_name || s.parent_name || 'Student',
          parent_phone: s.parent_phone || '',
          status: 'present',
          note: '',
        })));
      } else {
        // Merge any newly enrolled students in edit mode without overwriting existing marks
        setAttendance((prev) => {
          const byId = new Map(prev.map((a) => [a.student_id, a]));
          batchStudents.forEach((s) => {
            if (!byId.has(s.id)) {
              byId.set(s.id, {
                student_id: s.id,
                student_name: s.student_name || s.parent_name || 'Student',
                parent_phone: s.parent_phone || '',
                status: 'present',
                note: '',
              });
            }
          });
          return Array.from(byId.values());
        });
      }
    } catch {
      // ignore transient
    } finally {
      setLoadingRoster(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (isEdit && session?.batch_id) {
      loadBatchRoster(session.batch_id, true);
    } else if (!isEdit && form.batch_id) {
      loadBatchRoster(form.batch_id, false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const teachingCost = Math.round((Number(form.hours) || 0) * (Number(form.hourly_rate) || 0) * 100) / 100;
  const totalPay = Math.round((teachingCost + (Number(form.travel_expense) || 0)) * 100) / 100;

  const setStudentStatus = (sid, status) => {
    setAttendance((prev) => prev.map((a) => (a.student_id === sid ? { ...a, status } : a)));
  };

  const markAll = (status) => {
    setAttendance((prev) => prev.map((a) => ({ ...a, status })));
  };

  const addExtraStudent = (sid) => {
    const found = extraStudents.find((s) => s.id === sid);
    if (!found || attendance.some((a) => a.student_id === sid)) return;
    setAttendance((prev) => ([
      ...prev,
      {
        student_id: found.id,
        student_name: found.student_name || found.parent_name || 'Student',
        parent_phone: found.parent_phone || '',
        status: 'present',
        note: '',
      },
    ]));
  };

  const submit = async () => {
    if (!form.center_id) { toast.error('Select a centre'); return; }
    if (!form.batch_id) { toast.error('Select a batch'); return; }
    if (!form.class_date) { toast.error('Select a class date'); return; }
    if (!(Number(form.hours) > 0)) { toast.error('Enter class duration in hours'); return; }
    setSaving(true);
    try {
      const payload = {
        ...form,
        hours: Number(form.hours),
        hourly_rate: Number(form.hourly_rate) || 0,
        travel_expense: Number(form.travel_expense) || 0,
        attendance,
      };
      if (isEdit) {
        await fetchClient.patch(`${API}/admin/future-skills/classes/session/${session.id}`, payload, { headers: getAuthHeaders() });
        toast.success('Class & attendance updated');
      } else {
        await fetchClient.post(`${API}/admin/future-skills/classes`, payload, { headers: getAuthHeaders() });
        toast.success('Class & attendance logged');
      }
      onSaved();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const unaddedExtra = extraStudents.filter((s) => !attendance.some((a) => a.student_id === s.id));

  return (
    <OpModal title={isEdit ? `Edit Class — ${session.batch_name}` : 'Log Class, Educator Pay & Attendance'} onClose={onClose} testid="class-session-modal">
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Centre *</label>
            <select
              value={form.center_id}
              disabled={isEdit}
              onChange={(e) => {
                setForm({ ...form, center_id: e.target.value, batch_id: '' });
                setAttendance([]);
              }}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white disabled:bg-slate-50"
              data-testid="class-modal-center"
            >
              <option value="">Select centre…</option>
              {centers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Batch *</label>
            <select
              value={form.batch_id}
              disabled={isEdit}
              onChange={(e) => {
                const bid = e.target.value;
                setForm({ ...form, batch_id: bid });
                loadBatchRoster(bid, false);
              }}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white disabled:bg-slate-50"
              data-testid="class-modal-batch"
            >
              <option value="">Select batch…</option>
              {availableBatches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Class Date *</label>
            <input
              type="date"
              value={form.class_date}
              onChange={(e) => setForm({ ...form, class_date: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              data-testid="class-modal-date"
            />
          </div>
        </div>

        {/* Educator & Class-wise Hr + Travel Pay */}
        <div className="bg-blue-50/60 border border-blue-100 rounded-xl p-3 space-y-3">
          <div className="text-[11px] font-black uppercase tracking-wider text-[#1E3A5F] flex items-center gap-1.5">
            <IndianRupee className="w-3.5 h-3.5" /> Educator Payment (Hours × Rate + Travel)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Educator / Team Member</label>
              <select
                value={form.educator_id}
                onChange={(e) => {
                  const sid = e.target.value;
                  const match = staffOptions.find((x) => x.id === sid);
                  setForm({ ...form, educator_id: sid, educator_name: match ? match.name : form.educator_name });
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="class-modal-educator-select"
              >
                <option value="">Custom / Select staff…</option>
                {staffOptions.map((s) => <option key={`${s.kind}-${s.id}`} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Educator Name</label>
              <input
                type="text"
                value={form.educator_name}
                onChange={(e) => setForm({ ...form, educator_name: e.target.value })}
                placeholder="Type or picked above…"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="class-modal-educator-name"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Class Hours *</label>
              <input
                type="number"
                min="0.5"
                step="0.5"
                value={form.hours}
                onChange={(e) => setForm({ ...form, hours: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="class-modal-hours"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Rate / Hr (₹)</label>
              <input
                type="number"
                min="0"
                step="50"
                value={form.hourly_rate}
                onChange={(e) => setForm({ ...form, hourly_rate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="class-modal-rate"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Travel (₹)</label>
              <input
                type="number"
                min="0"
                step="50"
                value={form.travel_expense}
                onChange={(e) => setForm({ ...form, travel_expense: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="class-modal-travel"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-3 py-2 text-xs">
            <div className="text-slate-600">
              Formula: <b>{form.hours || 0} hr</b> × <b>{fmtINR(form.hourly_rate)}</b> ({fmtINR(teachingCost)}) + <b>{fmtINR(form.travel_expense)}</b> travel
            </div>
            <div className="text-sm font-black text-[#1E3A5F]" data-testid="class-modal-total">
              Total: {fmtINR(totalPay)}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={!!form.sync_to_economics}
              onChange={(e) => setForm({ ...form, sync_to_economics: e.target.checked })}
              data-testid="class-modal-sync-econ"
            />
            Sync educator payment ({fmtINR(totalPay)}) to Centre Economics / Expenses automatically
          </label>
        </div>

        {/* Topic */}
        <div>
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">Topic / Notes (optional)</label>
          <input
            type="text"
            value={form.topic}
            onChange={(e) => setForm({ ...form, topic: e.target.value })}
            placeholder="e.g. Line Follower Sensor Setup"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
            data-testid="class-modal-topic"
          />
        </div>

        {/* Student Attendance Roster */}
        <div className="border border-slate-200 rounded-xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-black text-[#1E3A5F] flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> Student Attendance ({attendance.filter((a) => a.status === 'present' || a.status === 'late').length}/{attendance.length} present)
            </div>
            {attendance.length > 0 && (
              <div className="flex gap-1.5">
                <button type="button" onClick={() => markAll('present')} className="text-[11px] px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold">
                  All Present
                </button>
                <button type="button" onClick={() => markAll('absent')} className="text-[11px] px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold">
                  All Absent
                </button>
              </div>
            )}
          </div>

          {loadingRoster ? (
            <div className="py-4 text-center text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin inline mr-1" /> Loading batch students…</div>
          ) : attendance.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">
              {form.batch_id ? 'No active customers assigned to this batch yet.' : 'Pick a batch above to load students.'}
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {attendance.map((a) => (
                <div key={a.student_id} className="py-2 flex items-center justify-between gap-2" data-testid={`att-row-${a.student_id}`}>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0F1E33] truncate">{a.student_name}</div>
                    {a.parent_phone && <div className="text-[10px] text-slate-500">{a.parent_phone}</div>}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {ATT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setStudentStatus(a.student_id, opt.value)}
                        title={opt.full}
                        className={`text-[11px] px-2.5 py-1 rounded-md font-bold border transition-colors ${
                          a.status === opt.value ? opt.cls : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                        data-testid={`att-${a.student_id}-${opt.value}`}
                      >
                        {opt.full}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {unaddedExtra.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <select
                defaultValue=""
                onChange={(e) => { if (e.target.value) { addExtraStudent(e.target.value); e.target.value = ''; } }}
                className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700"
              >
                <option value="">+ Add another centre student to this class…</option>
                {unaddedExtra.map((s) => (
                  <option key={s.id} value={s.id}>{s.student_name} ({s.parent_phone})</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="text-xs px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700">
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={saving}
            className="text-xs px-5 py-2.5 rounded-lg bg-[#1E3A5F] hover:bg-[#0F1E33] text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
            data-testid="class-modal-submit"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            {isEdit ? 'Save Changes' : 'Save Class & Attendance'}
          </button>
        </div>
      </div>
    </OpModal>
  );
};


/**
 * Inspect & clean duplicate Future Skills entries (Leads, Free Trials, or Active Customers).
 */
export const DuplicatesModal = ({ entity, onClose, onCleaned, getAuthHeaders }) => {
  const [groups, setGroups] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchClient.get(`${API}/admin/future-skills/duplicates?entity=${entity}`, { headers: getAuthHeaders() });
      const loadedGroups = r.data?.groups || [];
      setGroups(loadedGroups);
      const defaults = new Set();
      loadedGroups.forEach((g) => (g.duplicates || []).forEach((d) => defaults.add(d.id)));
      setSelectedIds(defaults);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load duplicates');
    } finally {
      setLoading(false);
    }
  }, [entity, getAuthHeaders]);

  useEffect(() => { load(); }, [load]);

  const toggleId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCleanup = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) { toast.error('Select at least one duplicate record to remove'); return; }
    if (!window.confirm(`Remove ${ids.length} duplicate record(s)? The primary record in each group will be kept.`)) return;
    setDeleting(true);
    try {
      const r = await fetchClient.post(
        `${API}/admin/future-skills/duplicates/cleanup`,
        { entity, delete_ids: ids },
        { headers: getAuthHeaders() },
      );
      toast.success(`Removed ${r.data?.deleted || ids.length} duplicate entry(s)`);
      onCleaned();
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Cleanup failed');
    } finally {
      setDeleting(false);
    }
  };

  const titleLabel = entity === 'leads' ? 'Leads' : entity === 'trials' ? 'Free Trials' : entity === 'renewals' ? 'Renewals & Overdues' : 'Active Customers';

  return (
    <OpModal title={`Duplicate Entries — ${titleLabel}`} onClose={onClose} maxWidth="max-w-3xl" testid="duplicates-modal">
      {loading ? (
        <div className="p-10 text-center text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline mr-2" /> Scanning for duplicates…</div>
      ) : groups.length === 0 ? (
        <div className="p-8 text-center text-emerald-700 text-sm font-semibold">
          <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-600" />
          No duplicate entries found in {titleLabel}.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-900">
            <div>
              Found <b>{groups.length}</b> duplicate group(s) with <b>{selectedIds.size}</b> extra entry(s) selected for removal.
            </div>
            <button
              type="button"
              onClick={handleCleanup}
              disabled={deleting || selectedIds.size === 0}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
              data-testid="cleanup-duplicates-submit"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Remove {selectedIds.size} Duplicate{selectedIds.size === 1 ? '' : 's'}
            </button>
          </div>

          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            {groups.map((g) => {
              const p = g.primary;
              const pName = p.student_name || p.name || p.parent_name || '—';
              const pPhone = p.parent_phone || p.phone || '—';
              return (
                <div key={g.key} className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                  <div className="bg-emerald-50/70 px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <span className="inline-block text-[10px] font-black px-2 py-0.5 rounded bg-emerald-600 text-white mr-2">KEEP PRIMARY</span>
                      <span className="font-bold text-[#0F1E33]">{pName}</span>
                      <span className="text-slate-600 ml-2">{pPhone}</span>
                      <span className="text-slate-400 ml-2 font-mono">{p[g.ref_field] || ''}</span>
                    </div>
                    <span className="text-[11px] font-bold text-slate-600">{g.count} matching records</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {(g.duplicates || []).map((d) => (
                      <label key={d.id} className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-rose-50/40 cursor-pointer">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(d.id)}
                            onChange={() => toggleId(d.id)}
                          />
                          <span className="font-mono text-[11px] text-slate-600">{d[g.ref_field] || d.id.slice(0, 8)}</span>
                          <span className="font-semibold text-slate-800 truncate">{d.student_name || d.name || d.parent_name || '—'}</span>
                          <span className="text-slate-500">{d.parent_phone || d.phone}</span>
                          {d.status && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{d.status}</span>}
                          {d.crm_status && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{d.crm_status}</span>}
                        </div>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap">{fmtShortDate(d.created_at)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </OpModal>
  );
};
