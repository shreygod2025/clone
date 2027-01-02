import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import { Card } from '../../components/ui/card';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { invalidateCache } from '../../utils/apiCache';
import TaskCreateModal from '../../components/tasks/TaskCreateModal';
import TaskDetailModal from '../../components/tasks/TaskDetailModal';
import { TaskCard } from './AdminTasks';
import UserPicker from '../../components/UserPicker';
import ProjectEarnings from '../../components/projects/ProjectEarnings';
import {
  ArrowLeft, Plus, Trash2, Users as UsersIcon, Calendar, CheckCircle2,
  Circle, Clock, Pin, ExternalLink, Edit2, StickyNote, Link2, X, ListChecks,
  Wallet, Paperclip, FileText, IndianRupee, BookOpen, LayoutGrid, Target,
} from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const VENDOR_API_HOST = 'https://vendor-panel-6kjc.onrender.com';
const VENDOR_HOST = 'https://vendorplus.oll.co';

const normalizeVendorUrl = (url) => {
  if (!url) return url;
  const OLD = /https?:\/\/(?:[^/]*\.(?:stage-)?preview\.emergentagent\.com|vendorplus-4\.emergent\.host)/g;
  return String(url)
    .replace(new RegExp(`${OLD.source}(?=/api/)`, 'g'), VENDOR_API_HOST)
    .replace(OLD, VENDOR_HOST);
};

const needsFileProxy = (url) => /res\.cloudinary\.com|[^.]+\.emergent\.host|vendor-panel-6kjc\.onrender\.com/i.test(url || '');

const resolveExpenseFileUrl = (url) => {
  if (!url) return '';
  const raw = String(url).trim();
  if (!raw || raw === 'null' || raw === 'undefined') return '';
  if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
  if (!/^https?:\/\//i.test(raw) && !raw.startsWith('/')) return '';
  const normalized = normalizeVendorUrl(raw);
  if (!needsFileProxy(normalized)) return normalized;
  const jwtToken = (typeof localStorage !== 'undefined' && localStorage.getItem('oll_token')) || '';
  const tokenParam = jwtToken ? `&token=${encodeURIComponent(jwtToken)}` : '';
  // Omit `filename` so /proxy/file serves Content-Disposition: inline (opens in new tab instead of downloading).
  return `${API}/proxy/file?url=${encodeURIComponent(normalized)}${tokenParam}`;
};

const openExpenseAttachment = (e, url) => {
  if (!url || !url.startsWith('data:')) return;
  e.preventDefault();
  try {
    const [meta, base64] = url.split(',', 2);
    const mimeMatch = (meta || '').match(/data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/pdf';
    const binary = atob(base64 || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
};

const collectExpenseAttachments = (e) => {
  const out = [];
  const seen = new Set();
  const pushItem = (rawUrl, label) => {
    const clean = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!clean || clean === 'null' || clean === 'undefined') return;
    if (!/^https?:\/\//i.test(clean) && !clean.startsWith('/') && !clean.startsWith('data:')) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    out.push({
      url: resolveExpenseFileUrl(clean),
      label: label || 'File',
    });
  };

  if (Array.isArray(e?.attachments)) {
    e.attachments.forEach((att, idx) => {
      if (typeof att === 'string') {
        pushItem(att, `File ${idx + 1}`);
      } else if (att && typeof att === 'object') {
        const u = att.url || att.file_url || att.path || '';
        const name = att.name || att.original_name || att.filename || '';
        const shortLabel = att.type === 'po_file' ? 'PO' : att.type === 'invoice' ? 'INV' : (name || `File ${idx + 1}`);
        pushItem(u, shortLabel);
      }
    });
  }

  pushItem(e?.po_pdf_url, 'PO');
  pushItem(e?.invoice_file_url, 'INV');
  pushItem(e?.logistics_bill_url, 'LB');
  pushItem(e?.delivery_proof_url, 'DP');
  return out;
};

const PROJECT_TABS = [
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'tasks', label: 'Tasks', icon: ListChecks },
  { key: 'milestones', label: 'Milestones', icon: Target },
  { key: 'kb', label: 'Knowledge Base', icon: BookOpen },
  { key: 'earnings', label: 'Earnings', icon: IndianRupee },
  { key: 'expenses', label: 'Expenses', icon: Wallet },
];

const TASK_FILTER_TABS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'pending_approval', label: 'Pending Approval' },
  { key: 'completed', label: 'Completed' },
];

const STATUS_META = {
  active:    { label: 'Active',    color: 'bg-blue-100 text-blue-700' },
  on_hold:   { label: 'On Hold',   color: 'bg-amber-100 text-amber-700' },
  completed: { label: 'Completed', color: 'bg-green-100 text-green-700' },
  archived:  { label: 'Archived',  color: 'bg-slate-100 text-slate-700' },
};

const MS_STATUS = {
  pending:      { label: 'Pending',     icon: Circle,       color: 'text-slate-500' },
  in_progress:  { label: 'In Progress', icon: Clock,        color: 'text-blue-600' },
  completed:    { label: 'Completed',   icon: CheckCircle2, color: 'text-green-600' },
};

const AdminProjectDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, getAuthHeaders } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const currentUserId = user?.id;

  const initialTab = PROJECT_TABS.some(t => t.key === searchParams.get('tab')) ? searchParams.get('tab') : 'overview';
  const [activeTab, setActiveTab] = useState(initialTab);
  const [taskStatusFilter, setTaskStatusFilter] = useState('all');

  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const loadCountRef = useRef(false);
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [detailTask, setDetailTask] = useState(null);
  const [subTaskParent, setSubTaskParent] = useState(null);
  const [expandedIds, setExpandedIds] = useState(new Set());

  const [tasks, setTasks] = useState([]);
  const [milestones, setMilestones] = useState([]);
  const [kb, setKb] = useState([]);
  const [expenses, setExpenses] = useState({ count: 0, total: 0, base_total: 0, gst_total: 0, grand_total: 0, expenses: [] });
  const [showEditProject, setShowEditProject] = useState(false);

  const switchTab = (tabKey) => {
    setActiveTab(tabKey);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tabKey);
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(async ({ background = false, skipCache = false } = {}) => {
    if (!background && !loadCountRef.current) setLoading(true);
    try {
      const reqOpts = skipCache ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
      const [p, t, ms, k, ex] = await Promise.all([
        fetchClient.get(`${API}/projects/${id}`, reqOpts),
        fetchClient.get(`${API}/tasks?filter=all&project_id=${id}`, reqOpts),
        fetchClient.get(`${API}/projects/${id}/milestones`, reqOpts),
        fetchClient.get(`${API}/projects/${id}/kb`, reqOpts),
        // Best-effort — projects without any expenses just return count/total=0.
        fetchClient.get(`${API}/school-expenses/project/${id}`, { headers: getAuthHeaders(), skipCache: true })
          .catch(() => ({ data: { count: 0, total: 0, expenses: [] } })),
      ]);
      setProject(p.data);
      setTasks(t.data || []);
      setMilestones(ms.data || []);
      setKb(k.data || []);
      setExpenses(ex.data || { count: 0, total: 0, expenses: [] });
      loadCountRef.current = true;
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Failed to load project');
    } finally { setLoading(false); }
  }, [id, getAuthHeaders]);

  useEffect(() => { loadCountRef.current = false; load(); }, [load]);

  const deleteTaskFn = async (task) => {
    if (!window.confirm(`Delete task "${task.title}"?`)) return;
    try {
      await fetchClient.delete(`${API}/tasks/${task.id}`, { headers: getAuthHeaders() });
      toast.success('Deleted');
      load();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const openAddSubtask = (parent) => { setSubTaskParent(parent); setShowTaskModal(true); };
  const toggleExpand = (tid) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(tid)) next.delete(tid); else next.add(tid);
      return next;
    });
  };

  if (loading || !project) {
    return (
      <AdminLayout>
        <LoadingSpinner text="Loading project details…" />
      </AdminLayout>
    );
  }

  const S = STATUS_META[project.status] || STATUS_META.active;
  const pct = project.task_count ? Math.round((project.task_done / project.task_count) * 100) : 0;
  const canEdit = isAdmin || currentUserId === project.lead_id || currentUserId === project.created_by;

  return (
    <AdminLayout>
      <div className="w-full max-w-7xl mx-auto space-y-5" data-testid="admin-project-detail-page">
        <button onClick={() => navigate('/admin/projects')}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
          data-testid="back-to-projects-btn">
          <ArrowLeft className="w-4 h-4" /> Back to Projects
        </button>

        <div className="bg-white rounded-2xl p-4 sm:p-6 border shadow-sm">
          <div className="flex items-start gap-4 mb-4">
            <div className="w-4 h-4 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: project.color }} />
            <div className="flex-1 min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900" data-testid="project-name">{project.name}</h1>
              {project.description && <p className="text-sm text-slate-600 mt-1">{project.description}</p>}
              <div className="flex items-center gap-3 mt-3 flex-wrap text-xs">
                <span className={`px-2 py-0.5 rounded-full font-medium ${S.color}`}>{S.label}</span>
                <span className="text-slate-500">Lead: <strong className="text-slate-800">{project.lead_name || '—'}</strong></span>
                <span className="text-slate-500 inline-flex items-center gap-1"><UsersIcon className="w-3 h-3" /> {(project.members || []).length} members</span>
                <span className="text-slate-500">Tasks: <strong>{project.task_done}/{project.task_count}</strong></span>
                {project.start_date && <span className="text-slate-500 hidden sm:inline">Start: {project.start_date}</span>}
                {project.end_date && <span className="text-slate-500 hidden sm:inline">End: {project.end_date}</span>}
              </div>
            </div>
            {canEdit && (
              <button
                onClick={() => setShowEditProject(true)}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium shrink-0"
                data-testid="edit-project-btn"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit
              </button>
            )}
          </div>
          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: project.color }} />
          </div>
        </div>

        {/* Top Section Tabs (Overview | Tasks | Milestones | Knowledge Base | Earnings | Expenses) */}
        <div
          className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl border shadow-sm overflow-x-auto"
          data-testid="project-detail-tabs"
        >
          {PROJECT_TABS.map(({ key, label, icon: Icon }) => {
            const count =
              key === 'tasks' ? tasks.length :
              key === 'milestones' ? milestones.length :
              key === 'kb' ? kb.length :
              key === 'expenses' ? expenses.count :
              null;
            const isActive = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => switchTab(key)}
                data-testid={`project-tab-${key}`}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-[#1E3A5F] text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
                {count !== null && (
                  <span
                    className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Active Section */}
        {activeTab === 'overview' && (
          <section data-testid="project-section-overview">
            <OverviewTab project={project} milestones={milestones} tasks={tasks} kb={kb} />
          </section>
        )}

        {activeTab === 'tasks' && (
          <section data-testid="project-section-tasks" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex flex-wrap items-center gap-1.5" data-testid="project-task-filter-tabs">
                {TASK_FILTER_TABS.map(({ key, label }) => {
                  const count = key === 'all' ? tasks.length : tasks.filter(t => t.status === key).length;
                  const active = taskStatusFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTaskStatusFilter(key)}
                      data-testid={`project-tasks-filter-${key}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{label}</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[11px] ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                onClick={() => { setSubTaskParent(null); setShowTaskModal(true); }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-sm font-medium shadow-sm shadow-blue-500/20"
                data-testid="project-add-task-btn"
              >
                <Plus className="w-4 h-4" /> Add Task
              </button>
            </div>
            <ProjectTasksList
              tasks={taskStatusFilter === 'all' ? tasks : tasks.filter(t => t.status === taskStatusFilter)}
              totalTaskCount={tasks.length}
              activeFilterLabel={TASK_FILTER_TABS.find(f => f.key === taskStatusFilter)?.label || 'All'}
              expandedIds={expandedIds}
              toggleExpand={toggleExpand}
              onDelete={deleteTaskFn}
              onReload={load}
              onAddSubtask={openAddSubtask}
              onOpen={setDetailTask}
              onEdit={setEditingTask}
              getAuthHeaders={getAuthHeaders}
              currentUserId={currentUserId}
              isAdmin={isAdmin}
            />
          </section>
        )}

        {activeTab === 'milestones' && (
          <section data-testid="project-section-milestones">
            <MilestonesTab milestones={milestones} projectId={id} onRefresh={load} getAuthHeaders={getAuthHeaders} />
          </section>
        )}

        {activeTab === 'kb' && (
          <section data-testid="project-section-kb">
            <KbTab entries={kb} projectId={id} onRefresh={load} getAuthHeaders={getAuthHeaders} />
          </section>
        )}

        {activeTab === 'earnings' && (
          <section data-testid="project-section-earnings">
            <ProjectEarnings projectId={id} getAuthHeaders={getAuthHeaders} />
          </section>
        )}

        {activeTab === 'expenses' && (
          <section data-testid="project-section-expenses">
            <ProjectExpensesTab
              expenses={expenses}
              projectId={id}
              projectName={project?.name || ''}
              onRefresh={load}
              getAuthHeaders={getAuthHeaders}
            />
          </section>
        )}

        {/* Inline task-create modal (no redirect) */}
        <TaskCreateModal
          open={showTaskModal}
          onClose={() => { setShowTaskModal(false); setSubTaskParent(null); }}
          onCreated={() => load()}
          currentUser={user}
          defaultProjectId={id}
          parentTask={subTaskParent}
        />

        {/* Edit Project modal */}
        {showEditProject && (
          <EditProjectModal
            project={project}
            onClose={() => setShowEditProject(false)}
            onSaved={() => { setShowEditProject(false); load(); }}
            getAuthHeaders={getAuthHeaders}
            currentUser={user}
          />
        )}

        {/* Edit modal */}
        <TaskCreateModal
          open={!!editingTask}
          onClose={() => setEditingTask(null)}
          onCreated={() => load()}
          currentUser={user}
          existingTask={editingTask}
        />

        {/* Detail modal */}
        {detailTask && (
          <TaskDetailModal
            task={detailTask}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            onClose={() => { setDetailTask(null); load(); }}
            onStatus={(s) => { if (s === '__reload__') load(); }}
            onEdit={(t) => { setDetailTask(null); setEditingTask(t || detailTask); }}
            getAuthHeaders={getAuthHeaders}
          />
        )}
      </div>
    </AdminLayout>
  );
};

// ── Project tasks list (uses shared TaskCard) ────────────────────────────────
const ProjectTasksList = ({ tasks, totalTaskCount, activeFilterLabel, expandedIds, toggleExpand, onDelete, onReload, onAddSubtask, onOpen, onEdit, getAuthHeaders, currentUserId, isAdmin }) => {
  if (tasks.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl py-12 text-center">
        <div className="w-10 h-10 rounded-full bg-slate-100 mx-auto flex items-center justify-center mb-2">
          <ListChecks className="w-5 h-5 text-slate-400" />
        </div>
        <p className="text-sm text-slate-500">
          {totalTaskCount === 0 ? 'No tasks yet.' : `No ${activeFilterLabel.toLowerCase()} tasks.`}
        </p>
      </div>
    );
  }
  return (
    <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
      {tasks.map(t => (
        <TaskCard
          key={t.id}
          task={t}
          expanded={expandedIds.has(t.id)}
          onToggle={() => toggleExpand(t.id)}
          onOpen={(target) => onOpen(target?.id ? target : t)}
          onDelete={() => onDelete(t)}
          onStatus={(s) => { if (s === '__reload__') onReload(); }}
          onAddSubtask={() => onAddSubtask(t)}
          onEdit={() => onEdit(t)}
          getAuthHeaders={getAuthHeaders}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
        />
      ))}
    </div>
  );
};

// ── Project expenses ─────────────────────────────────────────────────────────
const _splitExpenseAmounts = (e) => {
  const rawAmt = Number(e?.amount || 0);
  const sub = Number(e?.subtotal || 0);
  const gst = Number(e?.gst_amount || 0);
  const grand = Number(e?.grand_total || e?.total_amount || 0);
  const amount = sub || (grand > 0 && gst > 0 && grand >= gst ? Math.max(0, grand - gst) : rawAmt);
  const total = grand > 0 ? grand : amount + gst;
  return { amount, gstAmount: gst, total };
};
const _formatINR = (n) => {
  const v = Number(n) || 0;
  try {
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v);
  } catch {
    return v.toFixed(2);
  }
};

const _formatDate = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
};

const _statusPill = (status) => {
  const map = {
    paid:    'bg-green-50 text-green-700 border-green-100',
    pending: 'bg-amber-50 text-amber-700 border-amber-100',
    partial: 'bg-blue-50 text-blue-700 border-blue-100',
    overdue: 'bg-red-50 text-red-700 border-red-100',
    rejected: 'bg-slate-50 text-slate-500 border-slate-100',
  };
  const cls = map[(status || '').toLowerCase()] || 'bg-slate-50 text-slate-600 border-slate-100';
  return <span className={`inline-block text-[10px] font-medium px-1.5 py-0.5 rounded border ${cls}`}>{status || '—'}</span>;
};

const _todayIST = () => {
  try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); }
  catch { return new Date().toISOString().slice(0, 10); }
};

const ProjectAddExpenseModal = ({ open, onClose, projectId, projectName, onSaved, getAuthHeaders }) => {
  const [categories, setCategories] = useState([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState({
    category: 'other',
    expense_date: _todayIST(),
    vendor_name: '',
    description: '',
    invoice_number: '',
    amount: '',
    gst_input_mode: 'none',
    gst_treatment: 'exclusive',
    gst_rate: '18',
    gst_amount: '',
    gst_type: 'GST',
    payment_status: 'pending',
    payment_mode: '',
    invoice_file_url: '',
  });

  useEffect(() => {
    if (!open) return;
    setForm({
      category: 'other',
      expense_date: _todayIST(),
      vendor_name: '',
      description: '',
      invoice_number: '',
      amount: '',
      gst_input_mode: 'none',
      gst_treatment: 'exclusive',
      gst_rate: '18',
      gst_amount: '',
      gst_type: 'GST',
      payment_status: 'pending',
      payment_mode: '',
      invoice_file_url: '',
    });
    fetchClient.get(`${API}/school-expenses/categories`, { headers: getAuthHeaders() })
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : [];
        setCategories(list);
        if (list.length > 0) {
          setForm((prev) => ({ ...prev, category: list.find((c) => c.id === prev.category)?.id || list[0].id }));
        }
      })
      .catch(() => {});
  }, [open, getAuthHeaders]);

  if (!open) return null;

  const rawAmt = Math.max(0, parseFloat(form.amount) || 0);
  const gstMode = form.gst_input_mode || 'none';
  const gstTreatment = form.gst_treatment || 'exclusive';
  let baseAmt = Math.round(rawAmt * 100) / 100;
  let gstAmt = 0;
  let gstRate = 0;
  let totalAmt = Math.round(rawAmt * 100) / 100;

  if (gstMode === 'percent') {
    gstRate = parseFloat(form.gst_rate) || 0;
    if (gstTreatment === 'inclusive') {
      totalAmt = Math.round(rawAmt * 100) / 100;
      baseAmt = gstRate > 0 ? Math.round((rawAmt / (1 + gstRate / 100)) * 100) / 100 : totalAmt;
      gstAmt = Math.round((totalAmt - baseAmt) * 100) / 100;
    } else {
      gstAmt = Math.round(baseAmt * gstRate) / 100;
      totalAmt = Math.round((baseAmt + gstAmt) * 100) / 100;
    }
  } else if (gstMode === 'amount') {
    const enteredGst = Math.max(0, parseFloat(form.gst_amount) || 0);
    if (gstTreatment === 'inclusive') {
      totalAmt = Math.round(rawAmt * 100) / 100;
      gstAmt = Math.min(totalAmt, Math.round(enteredGst * 100) / 100);
      baseAmt = Math.round((totalAmt - gstAmt) * 100) / 100;
    } else {
      gstAmt = Math.round(enteredGst * 100) / 100;
      totalAmt = Math.round((baseAmt + gstAmt) * 100) / 100;
    }
    gstRate = baseAmt > 0 ? Math.round((gstAmt / baseAmt) * 10000) / 100 : 0;
  }

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetchClient.post(`${API}/upload?type=invoices`, fd, {
        headers: { ...getAuthHeaders(), 'Content-Type': 'multipart/form-data' },
      });
      setForm((prev) => ({ ...prev, invoice_file_url: res.data.url }));
      toast.success('Invoice uploaded');
    } catch {
      toast.error('Invoice upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!baseAmt || baseAmt <= 0) {
      toast.error('Enter a valid amount (without GST)');
      return;
    }
    setSaving(true);
    try {
      await fetchClient.post(`${API}/school-expenses`, {
        project_id: projectId,
        allocation_type: 'project',
        allocation_ref_id: projectId,
        allocation_ref_label: projectName || '',
        category: form.category || 'other',
        expense_date: form.expense_date || _todayIST(),
        vendor_name: form.vendor_name.trim(),
        description: form.description.trim(),
        invoice_number: form.invoice_number.trim(),
        amount: baseAmt,
        subtotal: baseAmt,
        gst_rate: gstRate,
        gst_amount: Math.round(gstAmt * 100) / 100,
        gst_type: gstAmt > 0 ? (form.gst_type || 'GST') : '',
        gst_treatment: gstTreatment,
        grand_total: totalAmt,
        total_amount: totalAmt,
        payment_status: form.payment_status,
        payment_mode: form.payment_mode.trim(),
        invoice_file_url: form.invoice_file_url || '',
      }, { headers: getAuthHeaders() });
      invalidateCache('/school-expenses');
      toast.success('Project expense added');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to add expense');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/50 flex items-center justify-center p-4" onClick={onClose} data-testid="project-add-expense-modal">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#1E3A5F]" /> Add Project Expense
            </h3>
            {projectName && <p className="text-xs text-slate-500 mt-0.5">Linked to: {projectName}</p>}
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="project-expense-category"
              >
                {categories.length === 0 ? <option value="other">Other Expenses</option> : categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Expense Date *</label>
              <input
                type="date"
                required
                value={form.expense_date}
                onChange={(e) => setForm((prev) => ({ ...prev, expense_date: e.target.value }))}
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                data-testid="project-expense-date"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor / Payee</label>
              <input
                type="text"
                value={form.vendor_name}
                onChange={(e) => setForm((prev) => ({ ...prev, vendor_name: e.target.value }))}
                placeholder="e.g. Robokits India"
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                data-testid="project-expense-vendor"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Invoice No.</label>
              <input
                type="text"
                value={form.invoice_number}
                onChange={(e) => setForm((prev) => ({ ...prev, invoice_number: e.target.value }))}
                placeholder="Optional"
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                data-testid="project-expense-invoice-no"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Description</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="What was this expense for?"
              className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
              data-testid="project-expense-description"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {form.gst_input_mode !== 'none' && form.gst_treatment === 'inclusive'
                  ? 'Total Amount (Incl. GST) ₹ *'
                  : 'Amount (Excl. GST) ₹ *'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.amount}
                onChange={(e) => setForm((prev) => ({ ...prev, amount: e.target.value }))}
                placeholder="0.00"
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                data-testid="project-expense-amount"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">GST Mode</label>
              <select
                value={form.gst_input_mode}
                onChange={(e) => setForm((prev) => ({ ...prev, gst_input_mode: e.target.value }))}
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm bg-white"
                data-testid="project-expense-gst-mode"
              >
                <option value="none">No GST</option>
                <option value="percent">GST %</option>
                <option value="amount">GST ₹ Amount</option>
              </select>
            </div>
          </div>

          {form.gst_input_mode !== 'none' && (
            <>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <span className="font-semibold text-slate-600">GST Calculation:</span>
              <div className="inline-flex rounded border border-slate-200 bg-white p-0.5">
                {[
                  { key: 'exclusive', label: 'Exclusive (Base + GST)' },
                  { key: 'inclusive', label: 'Inclusive (Total incl. GST)' },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, gst_treatment: opt.key }))}
                    className={`px-2 py-0.5 rounded font-medium ${
                      (form.gst_treatment || 'exclusive') === opt.key
                        ? 'bg-[#1E3A5F] text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                    data-testid={`project-expense-gst-treatment-${opt.key}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {form.gst_input_mode === 'percent' ? 'GST Rate (%)' : 'GST Amount (₹)'}
                </label>
                {form.gst_input_mode === 'percent' ? (
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="28"
                    value={form.gst_rate}
                    onChange={(e) => setForm((prev) => ({ ...prev, gst_rate: e.target.value }))}
                    className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                ) : (
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.gst_amount}
                    onChange={(e) => setForm((prev) => ({ ...prev, gst_amount: e.target.value }))}
                    className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">GST Type</label>
                <select
                  value={form.gst_type}
                  onChange={(e) => setForm((prev) => ({ ...prev, gst_type: e.target.value }))}
                  className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="GST">CGST + SGST / IGST</option>
                  <option value="CGST_SGST">CGST + SGST</option>
                  <option value="IGST">IGST</option>
                </select>
              </div>
            </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Payment Status</label>
              <select
                value={form.payment_status}
                onChange={(e) => setForm((prev) => ({ ...prev, payment_status: e.target.value }))}
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm bg-white"
              >
                <option value="pending">Pending</option>
                <option value="paid">Paid</option>
                <option value="partial">Partial</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Payment Mode</label>
              <input
                type="text"
                value={form.payment_mode}
                onChange={(e) => setForm((prev) => ({ ...prev, payment_mode: e.target.value }))}
                placeholder="UPI / Bank / Cash"
                className="w-full h-9 px-2.5 border border-slate-200 rounded-lg text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Invoice File (optional)</label>
            {form.invoice_file_url ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs">
                <a
                  href={resolveExpenseFileUrl(form.invoice_file_url)}
                  onClick={(e) => openExpenseAttachment(e, form.invoice_file_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-700 font-medium hover:underline truncate"
                >
                  View uploaded invoice
                </a>
                <button type="button" onClick={() => setForm((prev) => ({ ...prev, invoice_file_url: '' }))} className="text-slate-400 hover:text-red-500">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={handleUpload}
                disabled={uploading}
                className="text-xs text-slate-600"
              />
            )}
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between text-xs text-slate-600">
            <span>Cost (excl. GST): <strong>₹{_formatINR(baseAmt)}</strong></span>
            <span>GST: <strong>₹{_formatINR(gstAmt)}</strong></span>
            <span>Incl. GST: <strong>₹{_formatINR(totalAmt)}</strong></span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium">
              Cancel
            </button>
            <button type="submit" disabled={saving || uploading} className="px-4 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#152a45] text-white text-xs font-semibold disabled:opacity-50" data-testid="project-expense-submit">
              {saving ? 'Saving…' : 'Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const ProjectExpensesTab = ({ expenses, projectId, projectName, onRefresh, getAuthHeaders }) => {
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const items = expenses?.expenses || [];
  const count = expenses?.count || 0;

  const handleDeleteExpense = async (expense) => {
    if (!expense?.id || deletingId) return;
    const label = expense.description || expense.category_name || expense.category || 'this expense';
    if (!window.confirm(`Are you sure you want to delete "${label}"? This cannot be undone.`)) return;
    setDeletingId(expense.id);
    try {
      await fetchClient.delete(`${API}/school-expenses/${expense.id}`, { headers: getAuthHeaders() });
      invalidateCache('/school-expenses');
      toast.success('Expense deleted');
      await onRefresh?.({ background: true, skipCache: true });
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to delete expense');
    } finally {
      setDeletingId(null);
    }
  };
  const sums = items.reduce(
    (acc, e) => {
      const s = _splitExpenseAmounts(e);
      acc.amount += s.amount;
      acc.gstAmount += s.gstAmount;
      acc.total += s.total;
      return acc;
    },
    { amount: 0, gstAmount: 0, total: 0 }
  );

  return (
    <Card className="p-4" data-testid="project-expenses-card">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <div className="text-xs text-slate-500 uppercase tracking-wide">Total Project Cost (Excl. GST)</div>
          <div className="text-2xl font-bold text-slate-900 flex items-center gap-1" data-testid="project-expenses-total">
            <IndianRupee className="w-5 h-5 text-slate-400" />{_formatINR(sums.amount)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            Without GST ₹{_formatINR(sums.amount)} · GST ₹{_formatINR(sums.gstAmount)} · Incl. GST ₹{_formatINR(sums.total)} · {count} entr{count === 1 ? 'y' : 'ies'} linked
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowAddExpense(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] hover:bg-[#152a45] text-white text-xs font-semibold shadow-xs"
            data-testid="project-add-expense-btn"
          >
            <Plus className="w-3.5 h-3.5" /> Add Expense
          </button>
          <Link
            to={`/admin/expenses?project_id=${encodeURIComponent(projectId)}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
            data-testid="project-expenses-open-full"
          >
            <Wallet className="w-3.5 h-3.5" /> Open in Expenses
          </Link>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="text-center py-8 text-slate-400 text-sm border border-dashed border-slate-200 rounded-lg">
          No expenses linked to this project yet. Click{' '}
          <button
            type="button"
            onClick={() => setShowAddExpense(true)}
            className="text-indigo-600 font-semibold hover:underline mx-1"
          >
            + Add Expense
          </button>
          to record one directly here.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs table-auto">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-left text-[11px] font-semibold text-slate-600">
                <th className="px-2 py-2 whitespace-nowrap">Date</th>
                <th className="px-2 py-2">Category</th>
                <th className="px-2 py-2">Description</th>
                <th className="px-2 py-2">Vendor</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Amount</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">GST Amt</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Total</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">Status</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">Files</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => {
                const attachments = collectExpenseAttachments(e);
                const { amount, gstAmount, total } = _splitExpenseAmounts(e);
                return (
                  <tr
                    key={e.id}
                    className="border-b border-slate-100 hover:bg-slate-50/60"
                    data-testid={`project-expense-row-${e.id}`}
                  >
                    <td className="px-2 py-2 whitespace-nowrap text-slate-700">{_formatDate(e.expense_date)}</td>
                    <td className="px-2 py-2 max-w-[115px] leading-tight">
                      <span className="text-xs text-slate-700 break-words">{e.category_name || e.category || '—'}</span>
                    </td>
                    <td className="px-2 py-2 text-slate-600 max-w-[210px]">
                      <div className="line-clamp-2 break-words leading-snug">{e.description || '—'}</div>
                    </td>
                    <td className="px-2 py-2 max-w-[115px] text-slate-700 break-words leading-tight">{e.vendor_name || '—'}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-right font-medium text-slate-800">
                      ₹{_formatINR(amount)}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-right text-slate-600">
                      {gstAmount > 0 ? (
                        <div>
                          <div className="font-medium text-slate-700">₹{_formatINR(gstAmount)}</div>
                          {(e.gst_type || e.gst_rate > 0) && (
                            <div className="text-[10px] text-slate-400">
                              {[e.gst_type, e.gst_rate > 0 ? `${e.gst_rate}%` : ''].filter(Boolean).join(' @ ')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">₹0</span>
                      )}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-right font-semibold text-slate-900">
                      ₹{_formatINR(total)}
                    </td>
                    <td className="px-2 py-2 text-center whitespace-nowrap">{_statusPill(e.payment_status)}</td>
                    <td className="px-2 py-2 text-center whitespace-nowrap">
                      {attachments.length === 0 ? (
                        <span className="text-xs text-slate-300">—</span>
                      ) : (
                        <div className="inline-flex items-center gap-1 justify-center flex-wrap">
                          {attachments.slice(0, 3).map((att, i) => (
                            <a
                              key={i}
                              href={att.url}
                              onClick={(ev) => openExpenseAttachment(ev, att.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[10px] font-medium"
                              title={`Open ${att.label} in new tab`}
                              data-testid={`project-expense-attach-${e.id}-${i}`}
                            >
                              <Paperclip className="w-3 h-3" />
                              <span className="max-w-[44px] truncate">{att.label}</span>
                            </a>
                          ))}
                          {attachments.length > 3 && (
                            <span className="text-[10px] text-slate-500">+{attachments.length - 3}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleDeleteExpense(e)}
                        disabled={deletingId === e.id}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
                        title="Delete expense"
                        data-testid={`project-expense-delete-${e.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200">
              <tr>
                <td colSpan={4} className="px-2 py-2 text-right text-xs font-semibold text-slate-600">Total</td>
                <td className="px-2 py-2 text-right font-bold text-slate-800 whitespace-nowrap">₹{_formatINR(sums.amount)}</td>
                <td className="px-2 py-2 text-right font-bold text-slate-700 whitespace-nowrap">₹{_formatINR(sums.gstAmount)}</td>
                <td className="px-2 py-2 text-right font-bold text-slate-900 whitespace-nowrap">₹{_formatINR(sums.total)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <ProjectAddExpenseModal
        open={showAddExpense}
        onClose={() => setShowAddExpense(false)}
        projectId={projectId}
        projectName={projectName}
        onSaved={() => onRefresh?.({ background: true, skipCache: true })}
        getAuthHeaders={getAuthHeaders}
      />
    </Card>
  );
};

// ── Overview ─────────────────────────────────────────────────────────────────
const OverviewTab = ({ project, milestones, tasks, kb }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
    <Card className="p-5">
      <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
        <UsersIcon className="w-4 h-4" /> Team
      </h3>
      <div className="space-y-1.5">
        {(project.members || []).length === 0 && <p className="text-xs text-slate-400 italic">No members yet.</p>}
        {(project.members || []).map(m => (
          <div key={m.id} className="text-sm text-slate-700">
            {m.name} <span className="text-xs text-slate-400">· {m.email}</span>
          </div>
        ))}
      </div>
    </Card>
    <Card className="p-5">
      <h3 className="text-sm font-semibold text-slate-900 mb-3">Latest Activity</h3>
      <div className="text-xs text-slate-500 space-y-1">
        <p><strong className="text-slate-800">{tasks.length}</strong> tasks · <strong className="text-slate-800">{milestones.length}</strong> milestones · <strong className="text-slate-800">{kb.length}</strong> KB entries</p>
        <p>Created: {new Date(project.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
      </div>
    </Card>
  </div>
);

// ── Milestones tab ───────────────────────────────────────────────────────────
const MilestonesTab = ({ milestones, projectId, onRefresh, getAuthHeaders }) => {
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', due_date: '', status: 'pending' });

  const create = async () => {
    if (!form.title.trim()) return toast.error('Title required');
    try {
      await fetchClient.post(`${API}/projects/${projectId}/milestones`, form, { headers: getAuthHeaders() });
      toast.success('Milestone added');
      setCreating(false);
      setForm({ title: '', description: '', due_date: '', status: 'pending' });
      onRefresh();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const updateStatus = async (ms, status) => {
    try {
      await fetchClient.patch(`${API}/projects/milestones/${ms.id}`, { status }, { headers: getAuthHeaders() });
      onRefresh();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const remove = async (ms) => {
    if (!window.confirm('Delete milestone?')) return;
    try {
      await fetchClient.delete(`${API}/projects/milestones/${ms.id}`, { headers: getAuthHeaders() });
      toast.success('Deleted');
      onRefresh();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-slate-900">Milestones ({milestones.length})</h3>
        <button onClick={() => setCreating(v => !v)}
          className="text-xs text-blue-600 hover:underline"
          data-testid="milestone-add-btn">
          + Add milestone
        </button>
      </div>
      {creating && (
        <div className="border rounded-lg p-3 mb-3 bg-slate-50" data-testid="milestone-form">
          <input type="text" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })}
            placeholder="Milestone title" className="w-full px-3 py-1.5 border rounded text-sm mb-2"
            data-testid="milestone-title-input" />
          <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
            placeholder="Description (optional)" className="w-full px-3 py-1.5 border rounded text-sm mb-2 min-h-[50px]" />
          <div className="flex gap-2 items-center">
            <input type="date" value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })}
              className="px-3 py-1.5 border rounded text-sm" />
            <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}
              className="px-3 py-1.5 border rounded text-sm">
              {Object.entries(MS_STATUS).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}
            </select>
            <div className="flex-1" />
            <button onClick={() => setCreating(false)} className="px-3 py-1.5 border rounded text-sm">Cancel</button>
            <button onClick={create} className="px-3 py-1.5 bg-slate-900 text-white rounded text-sm"
              data-testid="milestone-save-btn">Save</button>
          </div>
        </div>
      )}
      {milestones.length === 0 ? (
        <p className="text-xs text-slate-400 italic text-center py-6">No milestones yet.</p>
      ) : (
        <div className="space-y-2">
          {milestones.map(ms => {
            const S = MS_STATUS[ms.status] || MS_STATUS.pending;
            const next = ms.status === 'pending' ? 'in_progress' : ms.status === 'in_progress' ? 'completed' : 'pending';
            const nextLabel = ms.status === 'pending' ? 'Start' : ms.status === 'in_progress' ? 'Complete' : 'Reopen';
            return (
              <div key={ms.id} className="flex items-center gap-3 border rounded-lg p-3" data-testid={`milestone-${ms.id}`}>
                <S.icon className={`w-5 h-5 ${S.color}`} />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm text-slate-900">{ms.title}</p>
                  {ms.description && <p className="text-xs text-slate-500 mt-0.5">{ms.description}</p>}
                  {ms.due_date && <p className="text-[10px] text-slate-400 mt-1">Due {new Date(ms.due_date).toLocaleDateString('en-IN')}</p>}
                </div>
                <button onClick={() => updateStatus(ms, next)} className="text-xs text-blue-600 hover:underline"
                  data-testid={`milestone-advance-${ms.id}`}>{nextLabel}</button>
                <button onClick={() => remove(ms)} className="p-1 text-slate-400 hover:text-red-600">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

// ── KB tab ───────────────────────────────────────────────────────────────────
const KbTab = ({ entries, projectId, onRefresh, getAuthHeaders }) => {
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ type: 'note', title: '', content: '', url: '', is_pinned: false });

  const create = async () => {
    if (!form.title.trim()) return toast.error('Title required');
    try {
      await fetchClient.post(`${API}/projects/${projectId}/kb`, form, { headers: getAuthHeaders() });
      toast.success('Added');
      setCreating(false);
      setForm({ type: 'note', title: '', content: '', url: '', is_pinned: false });
      onRefresh();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const togglePin = async (entry) => {
    try {
      await fetchClient.patch(`${API}/projects/kb/${entry.id}`, { is_pinned: !entry.is_pinned }, { headers: getAuthHeaders() });
      onRefresh();
    } catch { /* noop */ }
  };

  const remove = async (entry) => {
    if (!window.confirm('Delete this entry?')) return;
    try {
      await fetchClient.delete(`${API}/projects/kb/${entry.id}`, { headers: getAuthHeaders() });
      toast.success('Deleted');
      onRefresh();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-slate-900">Knowledge Base ({entries.length})</h3>
        <button onClick={() => setCreating(v => !v)}
          className="text-xs text-blue-600 hover:underline"
          data-testid="kb-add-btn">
          + Add entry
        </button>
      </div>
      {creating && (
        <div className="border rounded-lg p-3 mb-3 bg-slate-50" data-testid="kb-form">
          <div className="flex gap-2 mb-2">
            <button onClick={() => setForm({ ...form, type: 'note' })}
              className={`flex-1 py-2 rounded text-sm font-medium ${form.type === 'note' ? 'bg-slate-900 text-white' : 'bg-white border'}`}>
              <StickyNote className="w-4 h-4 inline mr-1" /> Note
            </button>
            <button onClick={() => setForm({ ...form, type: 'link' })}
              className={`flex-1 py-2 rounded text-sm font-medium ${form.type === 'link' ? 'bg-slate-900 text-white' : 'bg-white border'}`}>
              <Link2 className="w-4 h-4 inline mr-1" /> Link
            </button>
          </div>
          <input type="text" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })}
            placeholder="Title" className="w-full px-3 py-1.5 border rounded text-sm mb-2"
            data-testid="kb-title-input" />
          {form.type === 'note' ? (
            <textarea value={form.content} onChange={e => setForm({ ...form, content: e.target.value })}
              placeholder="Write a note…" className="w-full px-3 py-1.5 border rounded text-sm mb-2 min-h-[100px]" />
          ) : (
            <input type="url" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })}
              placeholder="https://…" className="w-full px-3 py-1.5 border rounded text-sm mb-2" />
          )}
          <label className="flex items-center gap-2 text-xs text-slate-600 mb-2">
            <input type="checkbox" checked={form.is_pinned} onChange={e => setForm({ ...form, is_pinned: e.target.checked })} />
            Pin to top
          </label>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setCreating(false)} className="px-3 py-1.5 border rounded text-sm">Cancel</button>
            <button onClick={create} className="px-3 py-1.5 bg-slate-900 text-white rounded text-sm"
              data-testid="kb-save-btn">Save</button>
          </div>
        </div>
      )}
      {entries.length === 0 ? (
        <p className="text-xs text-slate-400 italic text-center py-6">No entries yet.</p>
      ) : (
        <div className="space-y-2">
          {entries.map(e => (
            <div key={e.id} className={`border rounded-lg p-3 ${e.is_pinned ? 'bg-amber-50/40 border-amber-200' : 'bg-white'}`}
              data-testid={`kb-entry-${e.id}`}>
              <div className="flex items-start justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  {e.type === 'note' ? <StickyNote className="w-4 h-4 text-slate-500" /> : <Link2 className="w-4 h-4 text-blue-500" />}
                  <h4 className="font-medium text-slate-900 text-sm truncate">{e.title}</h4>
                  {e.is_pinned && <Pin className="w-3 h-3 text-amber-500" />}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => togglePin(e)} className="p-1 text-slate-400 hover:text-amber-600"
                    title={e.is_pinned ? 'Unpin' : 'Pin'}>
                    <Pin className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => remove(e)} className="p-1 text-slate-400 hover:text-red-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {e.type === 'note' && e.content && (
                <p className="text-xs text-slate-600 whitespace-pre-wrap">{e.content}</p>
              )}
              {e.type === 'link' && e.url && (
                <a href={e.url} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
                  {e.url} <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <p className="text-[10px] text-slate-400 mt-1">By {e.created_by_name} · {new Date(e.created_at).toLocaleDateString('en-IN')}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

export default AdminProjectDetail;


// ─── Edit Project modal ─────────────────────────────────────────────────────
const PROJECT_COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#EF4444', '#0EA5E9', '#6366F1'];
const PROJECT_STATUSES = [
  { v: 'active', l: 'Active' },
  { v: 'on_hold', l: 'On Hold' },
  { v: 'completed', l: 'Completed' },
  { v: 'archived', l: 'Archived' },
];

const EditProjectModal = ({ project, onClose, onSaved, getAuthHeaders, currentUser }) => {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({
    name: project.name || '',
    description: project.description || '',
    color: project.color || PROJECT_COLORS[0],
    status: project.status || 'active',
    lead_id: project.lead_id || '',
    member_ids: project.member_ids || [],
    start_date: project.start_date || '',
    end_date: project.end_date || '',
  });
  const [saving, setSaving] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');

  useEffect(() => {
    fetchClient.get(`${API}/team-users`, { headers: getAuthHeaders() })
      .then(r => setUsers(r.data || []))
      .catch(() => setUsers([]));
  }, [getAuthHeaders]);

  const toggleMember = (id) => {
    setForm(f => ({
      ...f,
      member_ids: f.member_ids.includes(id)
        ? f.member_ids.filter(x => x !== id)
        : [...f.member_ids, id],
    }));
  };

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('Project name is required'); return; }
    setSaving(true);
    try {
      await fetchClient.patch(`${API}/projects/${project.id}`, {
        name: form.name.trim(),
        description: form.description,
        color: form.color,
        status: form.status,
        lead_id: form.lead_id,
        member_ids: form.member_ids,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
      }, { headers: getAuthHeaders() });
      toast.success('Project updated');
      onSaved?.();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Failed to update project');
    } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${project.name}"? All tasks under this project keep their data but lose the project link.`)) return;
    setSaving(true);
    try {
      await fetchClient.delete(`${API}/projects/${project.id}`, { headers: getAuthHeaders() });
      toast.success('Project deleted');
      window.location.href = '/admin/projects';
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Failed to delete');
      setSaving(false);
    }
  };

  const filteredUsers = memberSearch
    ? users.filter(u =>
        (u.name || '').toLowerCase().includes(memberSearch.toLowerCase()) ||
        (u.email || '').toLowerCase().includes(memberSearch.toLowerCase())
      )
    : users;

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-start md:items-center justify-center p-0 md:p-6 overflow-y-auto"
      onClick={onClose}
      data-testid="edit-project-modal"
    >
      <div
        className="bg-white w-full md:max-w-lg md:rounded-2xl shadow-2xl overflow-hidden my-0 md:my-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Edit Project</h2>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded" data-testid="edit-project-close">
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>
        <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
          <input
            type="text"
            value={form.name}
            onChange={e => setForm({ ...form, name: e.target.value })}
            placeholder="Project name"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
            data-testid="edit-project-name"
          />
          <textarea
            value={form.description}
            onChange={e => setForm({ ...form, description: e.target.value })}
            placeholder="Description"
            rows={3}
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
            data-testid="edit-project-description"
          />

          <div>
            <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase mb-1.5">Color</p>
            <div className="flex gap-2">
              {PROJECT_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setForm({ ...form, color: c })}
                  className={`w-7 h-7 rounded-full border-2 transition-all ${form.color === c ? 'ring-2 ring-offset-2 ring-slate-900 border-white' : 'border-white'}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase mb-1.5">Lead</p>
              <UserPicker
                users={users}
                value={form.lead_id}
                onChange={id => setForm({ ...form, lead_id: id })}
                currentUser={currentUser}
                placeholder="Select project lead"
                testid="edit-project-lead-picker"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase mb-1.5">Status</p>
              <select
                value={form.status}
                onChange={e => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                data-testid="edit-project-status"
              >
                {PROJECT_STATUSES.map(s => <option key={s.v} value={s.v}>{s.l}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase mb-1.5">Start date</p>
              <input
                type="date"
                value={form.start_date}
                onChange={e => setForm({ ...form, start_date: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                data-testid="edit-project-start-date"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase mb-1.5">End date</p>
              <input
                type="date"
                value={form.end_date}
                onChange={e => setForm({ ...form, end_date: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                data-testid="edit-project-end-date"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-semibold text-slate-500 tracking-wider uppercase">
                Members <span className="text-slate-400">({form.member_ids.length})</span>
              </p>
              <input
                type="text"
                value={memberSearch}
                onChange={e => setMemberSearch(e.target.value)}
                placeholder="Search…"
                className="text-xs px-2 py-1 border border-slate-200 rounded"
                data-testid="edit-project-member-search"
              />
            </div>
            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <div className="text-center py-4 text-xs text-slate-400">No users found</div>
              ) : filteredUsers.map(u => (
                <label
                  key={u.id}
                  className={`flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 ${form.member_ids.includes(u.id) ? 'bg-blue-50/60' : ''}`}
                  data-testid={`edit-project-member-${u.id}`}
                >
                  <input
                    type="checkbox"
                    checked={form.member_ids.includes(u.id)}
                    onChange={() => toggleMember(u.id)}
                    className="accent-blue-600"
                  />
                  <span className="flex-1 min-w-0">
                    <div className="font-medium text-slate-800 truncate">{u.name}</div>
                    {u.email && <div className="text-[10px] text-slate-400 truncate">{u.email}</div>}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-100 flex items-center justify-between gap-2">
          <button
            onClick={handleDelete}
            disabled={saving}
            className="text-xs px-3 py-2 text-red-600 hover:bg-red-50 rounded-lg flex items-center gap-1"
            data-testid="edit-project-delete"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              disabled={saving}
              className="text-sm px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
              data-testid="edit-project-cancel"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="text-sm px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
              data-testid="edit-project-save"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
