import { useEffect, useState, useCallback } from 'react';
import fetchClient from '@/utils/fetchClient';
import {
  Mail, Send, Users, Trash2, Eye, RefreshCw, X, Plus,
  Calendar, CheckCircle, AlertCircle, Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import RichEmailEditor from '../../components/RichEmailEditor';
import SubjectField from '../../components/SubjectField';
import LoadingSpinner from '../../components/common/LoadingSpinner';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STARTER_TEMPLATES = [
  {
    label: 'Course update / class schedule',
    subject: 'Important update for your OLL class',
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1e293b">
  <h1 style="font-size:22px;font-weight:700;margin:0 0 12px 0">Hi {{first_name}},</h1>
  <p style="font-size:15px;line-height:1.6;margin:0 0 14px 0">A quick update about your child's OLL program:</p>
  <p style="font-size:15px;line-height:1.6;margin:0 0 14px 0"><strong>What changed:</strong> [write here]</p>
  <p style="font-size:15px;line-height:1.6;margin:0 0 14px 0"><strong>What you need to do:</strong> [write here]</p>
  <p style="font-size:15px;line-height:1.6;margin:24px 0 6px 0">Thanks,<br/>Team OLL</p>
</div>`
  },
  {
    label: 'Promotional / new program',
    subject: 'New at OLL — early access for you',
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1e293b">
  <h1 style="font-size:24px;font-weight:700;margin:0 0 12px 0">Hi {{first_name}},</h1>
  <p style="font-size:15px;line-height:1.6;margin:0 0 14px 0">Because your child is part of the OLL family, you get early access to our newest program:</p>
  <div style="background:#FEF3C7;border-radius:12px;padding:18px;margin:18px 0">
    <p style="margin:0;font-weight:700;font-size:18px;color:#92400E">[Program name]</p>
    <p style="margin:6px 0 0 0;font-size:14px;color:#78350F">[One-liner about the program]</p>
  </div>
  <a href="https://oll.co/" style="display:inline-block;background:#1E3A5F;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600;font-size:14px">Learn more →</a>
  <p style="font-size:15px;line-height:1.6;margin:24px 0 6px 0">Cheers,<br/>Team OLL</p>
</div>`
  },
  {
    label: 'Monthly newsletter',
    subject: 'OLL Monthly — what your child built this month',
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1e293b">
  <h1 style="font-size:22px;font-weight:700;margin:0 0 12px 0">Hi {{first_name}},</h1>
  <p style="font-size:15px;line-height:1.6;margin:0 0 14px 0">A quick recap of what kids across OLL built this month:</p>
  <ul style="font-size:15px;line-height:1.8;padding-left:18px;margin:0 0 14px 0">
    <li>[Highlight 1]</li>
    <li>[Highlight 2]</li>
    <li>[Highlight 3]</li>
  </ul>
  <p style="font-size:15px;line-height:1.6;margin:24px 0 6px 0">Until next month,<br/>Team OLL</p>
</div>`
  },
];

const STATUS_COLORS = {
  draft: 'bg-slate-100 text-slate-700',
  scheduled: 'bg-amber-100 text-amber-700',
  sending: 'bg-blue-100 text-blue-700',
  sent: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-rose-100 text-rose-700',
};

export default function AdminBroadcasts() {
  const { getAuthHeaders } = useAuth();
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const [selected, setSelected] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchClient.get(`${API}/admin/broadcasts`, { headers: getAuthHeaders() });
      setCampaigns(r.data.campaigns || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load');
    } finally { setLoading(false); }
  }, [getAuthHeaders]);

  useEffect(() => { load(); }, [load]);

  return (
    <AdminLayout title="Bulk Email Campaigns">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Bulk Email Campaigns</h1>
          <p className="text-sm text-slate-500 mt-1">Send marketing emails to paid students via Resend. Unsubscribes are tracked automatically.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-sm font-medium" data-testid="broadcasts-refresh">
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
          <button onClick={() => setShowComposer(true)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#152a47] text-white text-sm font-semibold" data-testid="broadcasts-new">
            <Plus className="w-4 h-4" /> New campaign
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl border border-slate-200">
          <LoadingSpinner text="Loading broadcast campaigns…" />
        </div>
      ) : campaigns.length === 0 ? (
        <div className="bg-white rounded-xl p-12 text-center border border-dashed border-slate-300">
          <Mail className="w-10 h-10 mx-auto text-slate-300 mb-3" />
          <h3 className="text-base font-semibold text-slate-700">No campaigns yet</h3>
          <p className="text-sm text-slate-500 mt-1">Create your first campaign to email paid students.</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="text-left py-3 px-4">Campaign</th>
                <th className="text-left py-3 px-4">Status</th>
                <th className="text-left py-3 px-4">Audience</th>
                <th className="text-left py-3 px-4">Sent / Opens</th>
                <th className="text-left py-3 px-4">Created</th>
                <th className="text-right py-3 px-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map(c => (
                <tr key={c.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{c.name}</div>
                    <div className="text-xs text-slate-500 truncate max-w-xs">{c.subject}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span className={`inline-block text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[c.status] || 'bg-slate-100'}`}>
                      {c.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {c.filters?.source} {c.filters?.course ? `· ${c.filters.course}` : ''} {c.filters?.city ? `· ${c.filters.city}` : ''}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {c.status === 'sent' ? `${c.stats?.sent || 0} sent` : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-500">{c.created_at?.slice(0, 10)}</td>
                  <td className="py-3 px-4 text-right">
                    <button onClick={() => setSelected(c.id)} className="text-slate-500 hover:text-slate-900 p-1" data-testid={`broadcast-view-${c.id}`} title="View">
                      <Eye className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showComposer && (
        <CampaignComposer
          onClose={() => setShowComposer(false)}
          onSent={() => { setShowComposer(false); load(); }}
          getAuthHeaders={getAuthHeaders}
        />
      )}

      {selected && (
        <CampaignDetail
          campaignId={selected}
          onClose={() => setSelected(null)}
          onChanged={load}
          getAuthHeaders={getAuthHeaders}
        />
      )}
    </AdminLayout>
  );
}

// ─────────────────────────────────────────────────────────────
// Audience source picker — declarative spec drives the UI
// ─────────────────────────────────────────────────────────────
const SOURCES = [
  // ── Send to STUDENTS ──
  { group: 'Students', type: 'b2c_students', label: 'B2C Students (Online learning)',
    stages: ['leads', 'demo', 'converted'], stageLabels: { leads: 'Leads', demo: 'Demo stage', converted: 'Converted' } },
  { group: 'Students', type: 'summer_camp', label: 'Summer Camp',
    stages: ['leads', 'converted'], stageLabels: { leads: 'Leads', converted: 'Converted' } },
  { group: 'Students', type: 'ai_foundations', label: 'AI Foundations Course',
    stages: ['leads', 'converted'], stageLabels: { leads: 'Leads', converted: 'Converted' } },
  { group: 'Students', type: 'internship', label: 'Internship / Summer Internship',
    stages: ['leads', 'converted'], stageLabels: { leads: 'Leads', converted: 'Converted' } },
  // ── School-paid students (parents who paid online for kids) ──
  { group: 'Students', type: 'school_payers', label: 'School students paid online',
    schoolPicker: true },
  { group: 'Students', type: 'csv_import', label: 'Import emails from CSV',
    csvImport: true },
  // ── Send to SCHOOLS ──
  { group: 'Schools', type: 'school_contacts', label: 'School contacts (principals, owners, etc.)',
    stages: ['new', 'meeting_done', 'converted', 'active', 'renewal_meeting', 'renewed'],
    stageLabels: { new: 'New leads', meeting_done: 'Meeting done', converted: 'Converted', active: 'Active', renewal_meeting: 'Renewal meeting', renewed: 'Renewed' },
    roles: ['all', 'principal', 'owner', 'accounts', 'teacher'],
    roleLabels: { all: 'All roles', principal: 'Principals', owner: 'Owners', accounts: 'Accounts', teacher: 'Teachers' } },
];

const AudienceSourceCard = ({ source, value, onChange, schoolList }) => {
  const toggle = (key, val) => {
    const arr = value[key] || [];
    if (arr.includes(val)) onChange({ ...value, [key]: arr.filter(x => x !== val) });
    else onChange({ ...value, [key]: [...arr, val] });
  };
  const enabled = value._enabled;

  return (
    <div className={`border rounded-lg p-3 ${enabled ? 'border-indigo-300 bg-indigo-50/30' : 'border-slate-200 bg-white'}`} data-testid={`source-${source.type}`}>
      <label className="flex items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={!!enabled} onChange={e => onChange({ ...value, _enabled: e.target.checked })}
          className="w-4 h-4" data-testid={`source-toggle-${source.type}`} />
        <span className="font-semibold text-sm text-slate-800">{source.label}</span>
      </label>

      {enabled && (
        <div className="mt-3 pl-6 space-y-2">
          {/* Stages */}
          {source.stages && (
            <div>
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block mb-1">Stages</span>
              <div className="flex flex-wrap gap-1.5">
                {source.stages.map(s => {
                  const active = (value.stages || []).includes(s);
                  return (
                    <button key={s} onClick={() => toggle('stages', s)} type="button"
                      className={`text-xs px-2.5 py-1 rounded-full border ${active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400'}`}
                      data-testid={`source-${source.type}-stage-${s}`}>
                      {source.stageLabels?.[s] || s}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Roles (school_contacts only) */}
          {source.roles && (
            <div>
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block mb-1">Roles</span>
              <div className="flex flex-wrap gap-1.5">
                {source.roles.map(r => {
                  const active = (value.roles || []).includes(r);
                  return (
                    <button key={r} onClick={() => toggle('roles', r)} type="button"
                      className={`text-xs px-2.5 py-1 rounded-full border ${active ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-300 hover:border-emerald-400'}`}
                      data-testid={`source-${source.type}-role-${r}`}>
                      {source.roleLabels?.[r] || r}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* School picker (school_payers only) */}
          {source.schoolPicker && (
            <div>
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block mb-1">Schools</span>
              <select
                multiple
                value={value.schools || ['all']}
                onChange={e => {
                  const selected = Array.from(e.target.selectedOptions).map(o => o.value);
                  onChange({ ...value, schools: selected.length ? selected : ['all'] });
                }}
                className="w-full text-xs px-2 py-1 border border-slate-300 rounded h-24"
                data-testid={`source-${source.type}-schools`}>
                <option value="all">All schools</option>
                {(schoolList || []).map(s => (
                  <option key={s.id} value={s.id}>{s.school_name} ({s.status})</option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-0.5">Hold Ctrl/Cmd to multi-select. Leave default to include all schools.</p>
            </div>
          )}

          {/* No additional filters at the moment — keep card simple */}
          {/* CSV upload */}
          {source.csvImport && (
            <div>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    const text = String(reader.result || '');
                    const lines = text.split(/\r?\n/).filter(l => l.trim());
                    if (lines.length === 0) return;
                    // Detect header — if first line has "email" word
                    let startIdx = 0;
                    const header = lines[0].toLowerCase();
                    const headerCells = header.split(',').map(s => s.trim());
                    const emailIdx = headerCells.findIndex(h => h.includes('email'));
                    const nameIdx = headerCells.findIndex(h => h.includes('name'));
                    if (emailIdx >= 0) startIdx = 1;
                    const recipients = [];
                    for (let i = startIdx; i < lines.length; i++) {
                      const cells = lines[i].split(',').map(s => s.trim().replace(/^"|"$/g, ''));
                      const email = emailIdx >= 0 ? cells[emailIdx] : cells[0];
                      const name = nameIdx >= 0 ? cells[nameIdx] : cells[1] || '';
                      if (email && email.includes('@')) {
                        recipients.push({ email: email.toLowerCase(), first_name: name.split(' ')[0] || '', name });
                      }
                    }
                    onChange({ ...value, recipients, _filename: file.name });
                  };
                  reader.readAsText(file);
                }}
                className="text-xs"
                data-testid={`source-${source.type}-file`}
              />
              {value._filename && (
                <p className="text-xs text-emerald-700 mt-1">
                  📄 <strong>{value._filename}</strong> — {(value.recipients || []).length} rows imported
                </p>
              )}
              <p className="text-[10px] text-slate-500 mt-1">Accepts <code>email,name</code> CSV. First row may be header.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
// ─────────────────────────────────────────────────────────────
// Campaign Composer (modal wizard) — uses the source picker above
// ─────────────────────────────────────────────────────────────
const CampaignComposer = ({ onClose, onSent, getAuthHeaders }) => {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    name: '', subject: '', html: STARTER_TEMPLATES[0].html,
    from_name: 'OLL', from_email: '', reply_to: '',
    schedule_type: 'now', schedule_dt: '',
    sample_email: '',
  });
  const [senders, setSenders] = useState([]);
  // Per-source state: { b2c_students: {_enabled, stages: []}, school_contacts: {...}, ... }
  const [sources, setSources] = useState({});
  const [preview, setPreview] = useState({ count: null, by_source: {}, sample: [], loading: false });
  const [recipients, setRecipients] = useState({ items: [], total: 0, loading: false });
  const [showRecipients, setShowRecipients] = useState(false);
  const [verification, setVerification] = useState({ loading: false, result: null });
  const [schoolList, setSchoolList] = useState([]);
  const [sending, setSending] = useState(false);

  const update = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Build the groups payload for the backend from per-source state
  const buildGroups = () => {
    const groups = [];
    for (const src of SOURCES) {
      const v = sources[src.type];
      if (!v || !v._enabled) continue;
      const g = { type: src.type };
      if (src.stages && (v.stages || []).length) g.stages = v.stages;
      if (src.roles && (v.roles || []).length) g.roles = v.roles;
      if (src.schoolPicker) g.schools = v.schools || ['all'];
      if (src.csvImport)    g.recipients = v.recipients || [];
      groups.push(g);
    }
    return groups;
  };

  const runPreview = async () => {
    const groups = buildGroups();
    if (groups.length === 0) {
      setPreview({ count: 0, by_source: {}, sample: [], loading: false });
      return;
    }
    setPreview(p => ({ ...p, loading: true }));
    try {
      const r = await fetchClient.post(`${API}/admin/broadcasts/audience/preview`, { groups }, { headers: getAuthHeaders() });
      setPreview({ ...r.data, loading: false });
    } catch (e) {
      toast.error('Preview failed: ' + (e.response?.data?.detail || e.message));
      setPreview(p => ({ ...p, loading: false }));
    }
  };

  const loadRecipients = async () => {
    const groups = buildGroups();
    setRecipients(r => ({ ...r, loading: true }));
    setShowRecipients(true);
    try {
      const r = await fetchClient.post(`${API}/admin/broadcasts/audience/recipients?page=1&page_size=500`, { groups }, { headers: getAuthHeaders() });
      setRecipients({ items: r.data.recipients || [], total: r.data.count || 0, loading: false });
    } catch (e) {
      toast.error('Failed to load recipients');
      setRecipients({ items: [], total: 0, loading: false });
    }
  };

  const verifyAudience = async () => {
    setVerification({ loading: true, result: null });
    try {
      const r = await fetchClient.post(`${API}/admin/broadcasts/audience/verify`, { groups: buildGroups() }, { headers: getAuthHeaders() });
      setVerification({ loading: false, result: r.data });
    } catch (e) {
      toast.error('Verify failed: ' + (e.response?.data?.detail || e.message));
      setVerification({ loading: false, result: null });
    }
  };

  // Load school list + senders once
  useEffect(() => {
    fetchClient.get(`${API}/admin/broadcasts/schools-list`, { headers: getAuthHeaders() })
      .then(r => setSchoolList(r.data.schools || []))
      .catch(() => { /* ignore */ });
    fetchClient.get(`${API}/admin/broadcasts/senders`, { headers: getAuthHeaders() })
      .then(r => {
        // Senders come as "Name <email>" — split into name and email parts so the
        // composer can use them as the email-address dropdown options.
        const list = (r.data.senders || []).map(s => {
          const m = s.match(/^(.*?)\s*<(.+?)>\s*$/);
          return m ? { name: m[1].trim(), email: m[2].trim() } : { name: '', email: s.trim() };
        });
        setSenders(list);
        setForm(f => ({ ...f, from_email: f.from_email || list[0]?.email || '' }));
      })
      .catch(() => { /* ignore */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Helpers — combine display name + email into the Resend "Name <email>" header
  const buildFromHeader = () => {
    const email = (form.from_email || '').trim();
    if (!email) return '';
    const name = (form.from_name || '').trim();
    return name ? `${name} <${email}>` : email;
  };
  const isValidOllEmail = (em) => /@oll\.co$/i.test((em || '').trim());

  useEffect(() => {
    if (step === 1) runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, step]);

  const applyTemplate = (t) => setForm(f => ({ ...f, subject: t.subject, html: t.html }));

  const sendSample = async () => {
    if (!form.sample_email || !form.sample_email.includes('@')) { toast.error('Enter a valid sample email'); return; }
    if (!form.subject || !form.html) { toast.error('Add subject and body first'); return; }
    if (!isValidOllEmail(form.from_email)) { toast.error('From email must end with @oll.co'); return; }
    try {
      await fetchClient.post(`${API}/admin/broadcasts/send-sample`, {
        recipient: form.sample_email.trim(),
        subject: form.subject,
        html: form.html,
        from_address: buildFromHeader() || undefined,
        reply_to: form.reply_to || undefined,
      }, { headers: getAuthHeaders() });
      toast.success(`Sample sent to ${form.sample_email}`);
    } catch (e) {
      toast.error('Sample failed: ' + (e.response?.data?.detail || e.message));
    }
  };

  const sendNow = async () => {
    if (!form.name || !form.subject || !form.html) { toast.error('Fill name, subject and body'); return; }
    if (!isValidOllEmail(form.from_email)) { toast.error('From email must end with @oll.co'); return; }
    setSending(true);
    try {
      const created = await fetchClient.post(`${API}/admin/broadcasts`, {
        name: form.name, subject: form.subject, html: form.html,
        from_address: buildFromHeader() || undefined,
        reply_to: form.reply_to || undefined,
        filters: { groups: buildGroups() },
      }, { headers: getAuthHeaders() });
      const id = created.data.id;
      const payload = form.schedule_type === 'now' ? {} : { scheduled_at: form.schedule_dt };
      const r = await fetchClient.post(`${API}/admin/broadcasts/${id}/send`, payload, { headers: getAuthHeaders() });
      toast.success(r.data.status === 'scheduled' ? `Scheduled for ${form.schedule_dt}` : `Sending to ${preview.count} contacts…`);
      onSent();
    } catch (e) {
      toast.error('Failed: ' + (e.response?.data?.detail || e.message));
    } finally { setSending(false); }
  };

  const studentSources = SOURCES.filter(s => s.group === 'Students');
  const schoolSources = SOURCES.filter(s => s.group === 'Schools');

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()} data-testid="composer-modal">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div>
            <h2 className="text-lg font-bold">New Campaign · Step {step} of 3</h2>
            <p className="text-xs text-slate-500">
              {step === 1 ? 'Pick audience' : step === 2 ? 'Compose email' : 'Schedule & send'}
            </p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded" data-testid="composer-close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {step === 1 && (
            <>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600 uppercase">Campaign name (internal)</span>
                <input value={form.name} onChange={e => update('name', e.target.value)}
                  placeholder="e.g. June 2026 — Robotics Camp launch"
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  data-testid="composer-name" />
              </label>

              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Send to Students</p>
                  <div className="space-y-2">
                    {studentSources.map(src => (
                      <AudienceSourceCard key={src.type} source={src}
                        value={sources[src.type] || {}}
                        onChange={v => setSources(s => ({ ...s, [src.type]: v }))}
                        schoolList={schoolList} />
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Send to Schools</p>
                  <div className="space-y-2">
                    {schoolSources.map(src => (
                      <AudienceSourceCard key={src.type} source={src}
                        value={sources[src.type] || {}}
                        onChange={v => setSources(s => ({ ...s, [src.type]: v }))}
                        schoolList={schoolList} />
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-gradient-to-br from-emerald-50 to-cyan-50 border border-emerald-200 rounded-xl p-4" data-testid="composer-preview">
                {preview.loading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Calculating audience…</div>
                ) : preview.count === null ? null : (
                  <>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-3xl font-bold text-emerald-700">{preview.count}</span>
                      <span className="text-sm text-emerald-700">unique contacts will receive this</span>
                      {preview.count > 0 && (
                        <div className="ml-auto flex gap-3">
                          <button onClick={verifyAudience} disabled={verification.loading} className="text-xs font-semibold text-indigo-700 hover:text-indigo-900 underline disabled:opacity-50" data-testid="composer-verify">
                            {verification.loading ? 'Verifying…' : 'Verify emails →'}
                          </button>
                          <button onClick={loadRecipients} className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 underline" data-testid="composer-view-recipients">
                            View full list →
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="text-xs text-emerald-700/70 mt-1 flex flex-wrap gap-x-3">
                      {Object.entries(preview.by_source || {}).map(([k, v]) => (
                        <span key={k}>{k}: <strong>{v}</strong></span>
                      ))}
                    </div>
                    {verification.result && (
                      <div className="mt-3 bg-white border border-indigo-200 rounded-lg p-3" data-testid="verify-result">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="text-xs text-slate-700">
                            ✅ <strong>{verification.result.valid_count}</strong> valid ·
                            ⚠️ <strong className="text-rose-700"> {verification.result.flagged_count}</strong> flagged
                            {Object.keys(verification.result.flagged_by_reason || {}).length > 0 && (
                              <span className="text-slate-500 ml-2">
                                ({Object.entries(verification.result.flagged_by_reason).map(([k, v]) => `${k.replace('_', ' ')}: ${v}`).join(', ')})
                              </span>
                            )}
                          </div>
                        </div>
                        {verification.result.flagged_sample?.length > 0 && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-slate-600">Show flagged emails</summary>
                            <ul className="mt-1 max-h-32 overflow-y-auto text-xs text-slate-500 space-y-0.5">
                              {verification.result.flagged_sample.map((f, i) => (
                                <li key={i}><code>{f.email}</code> <span className="text-rose-600">— {f.reason.replace('_', ' ')}</span></li>
                              ))}
                            </ul>
                          </details>
                        )}
                        <p className="text-[10px] text-slate-400 mt-1">Flagged emails will be skipped automatically on send.</p>
                      </div>
                    )}
                  </>
                )}
              </div>

              {showRecipients && (
                <div className="border border-slate-200 rounded-xl overflow-hidden" data-testid="recipients-list">
                  <div className="flex items-center justify-between bg-slate-50 px-4 py-2 border-b">
                    <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">Recipients ({recipients.total})</p>
                    <button onClick={() => setShowRecipients(false)} className="text-xs text-slate-500 hover:text-slate-900">Hide</button>
                  </div>
                  {recipients.loading ? (
                    <div className="p-6 text-center text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…</div>
                  ) : recipients.items.length === 0 ? (
                    <div className="p-6 text-center text-sm text-slate-500">No recipients matched these filters.</div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 sticky top-0">
                          <tr className="text-left text-slate-500 uppercase tracking-wide">
                            <th className="px-3 py-1.5">Name</th>
                            <th className="px-3 py-1.5">Email</th>
                            <th className="px-3 py-1.5">Source</th>
                            <th className="px-3 py-1.5">Stage / Role</th>
                            <th className="px-3 py-1.5">Context</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recipients.items.map((r, i) => (
                            <tr key={i} className="border-t border-slate-100 hover:bg-slate-50">
                              <td className="px-3 py-1.5 font-medium text-slate-800">{r.first_name} {r.last_name}</td>
                              <td className="px-3 py-1.5"><code className="text-[11px]">{r.email}</code></td>
                              <td className="px-3 py-1.5 text-slate-600">{r.source}</td>
                              <td className="px-3 py-1.5 text-slate-600">{r.role || r.stage || '—'}</td>
                              <td className="px-3 py-1.5 text-slate-500">{r.school || r.course || r.city || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex flex-wrap gap-2 mb-2">
                <span className="text-xs font-semibold text-slate-600 uppercase mr-1 self-center">Starter:</span>
                {STARTER_TEMPLATES.map((t, i) => (
                  <button key={i} onClick={() => applyTemplate(t)} className="text-xs px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded-full" data-testid={`composer-template-${i}`}>
                    {t.label}
                  </button>
                ))}
              </div>

              <label className="block">
                <span className="text-xs font-semibold text-slate-600 uppercase">Subject line</span>
                <div className="mt-1">
                  <SubjectField value={form.subject} onChange={v => update('subject', v)} data-testid="composer-subject" />
                </div>
              </label>

              <label className="block">
                <span className="text-xs font-semibold text-slate-600 uppercase">Email body</span>
                <div className="mt-1">
                  <RichEmailEditor value={form.html} onChange={(html) => update('html', html)} />
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Toolbar supports bold, lists, colors, links, buttons, images, YouTube. Click <code>{`{{·}}`}</code> to insert personalization tokens. The Code icon toggles raw HTML editing.
                </p>
              </label>

              {/* Send sample for testing */}
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3" data-testid="composer-sample">
                <p className="text-xs font-semibold text-amber-900 uppercase tracking-wide mb-1.5">Send a sample to test</p>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={form.sample_email}
                    onChange={e => update('sample_email', e.target.value)}
                    placeholder="your@email.com"
                    className="flex-1 px-3 py-1.5 border border-amber-300 rounded text-sm"
                    data-testid="composer-sample-email"
                  />
                  <button onClick={sendSample} className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded text-sm font-semibold" data-testid="composer-sample-send">
                    Send sample
                  </button>
                </div>
                <p className="text-xs text-amber-700/70 mt-1">Sample uses placeholders (Priya · OLL Demo School). Subject prefixed with <code>[SAMPLE]</code>.</p>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="bg-slate-50 rounded-xl p-4 space-y-2 text-sm">
                <div><span className="text-slate-500">To:</span> <strong>{preview.count}</strong> unique contacts</div>
                <div className="text-xs text-slate-500 ml-4">
                  {Object.entries(preview.by_source || {}).map(([k, v]) => <span key={k} className="mr-3">{k}: <strong>{v}</strong></span>)}
                </div>
                <div><span className="text-slate-500">Subject:</span> {form.subject}</div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600 uppercase">Display name (as seen in inbox)</span>
                      <input value={form.from_name} onChange={e => update('from_name', e.target.value)}
                        placeholder="e.g. Shreyaan from OLL"
                        className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" data-testid="composer-from-name" />
                    </label>
                  </div>
                  <div>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600 uppercase">From email</span>
                      <select value={senders.some(s => s.email === form.from_email) ? form.from_email : ''} onChange={e => update('from_email', e.target.value)}
                        className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" data-testid="composer-from-email-preset">
                        <option value="">Custom — type below</option>
                        {senders.map(s => <option key={s.email} value={s.email}>{s.email}</option>)}
                      </select>
                      <input value={form.from_email} onChange={e => update('from_email', e.target.value)}
                        placeholder="custom@oll.co"
                        className={`mt-1 w-full px-3 py-1.5 border rounded text-xs ${form.from_email && !isValidOllEmail(form.from_email) ? 'border-rose-400 bg-rose-50' : 'border-slate-200'}`}
                        data-testid="composer-from-email-custom" />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Preview: <code className="bg-slate-50 px-1 py-0.5 rounded">{buildFromHeader() || '—'}</code>
                      </p>
                      {form.from_email && !isValidOllEmail(form.from_email) && (
                        <p className="text-[11px] text-rose-600 mt-1">From email must end with <code>@oll.co</code></p>
                      )}
                    </label>
                  </div>
                </div>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600 uppercase">Reply-to</span>
                  <select value={senders.some(s => `${s.name} <${s.email}>` === form.reply_to || s.email === form.reply_to) ? form.reply_to : ''} onChange={e => update('reply_to', e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" data-testid="composer-reply-to">
                    <option value="">Same as From</option>
                    {senders.map(s => {
                      const full = s.name ? `${s.name} <${s.email}>` : s.email;
                      return <option key={s.email} value={full}>{full}</option>;
                    })}
                  </select>
                  <input value={form.reply_to || ''} onChange={e => update('reply_to', e.target.value)}
                    placeholder="…or paste a custom reply-to email"
                    className="mt-1 w-full px-3 py-1.5 border border-slate-200 rounded text-xs" data-testid="composer-reply-to-custom" />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className={`block border rounded-lg p-3 cursor-pointer ${form.schedule_type === 'now' ? 'border-[#1E3A5F] bg-[#1E3A5F]/5' : 'border-slate-200'}`}>
                  <input type="radio" name="schedule" checked={form.schedule_type === 'now'} onChange={() => update('schedule_type', 'now')} className="mr-2" />
                  <span className="font-medium text-sm">Send now</span>
                  <p className="text-xs text-slate-500 mt-1">Start sending immediately at ~4 emails/sec.</p>
                </label>
                <label className={`block border rounded-lg p-3 cursor-pointer ${form.schedule_type === 'later' ? 'border-[#1E3A5F] bg-[#1E3A5F]/5' : 'border-slate-200'}`}>
                  <input type="radio" name="schedule" checked={form.schedule_type === 'later'} onChange={() => update('schedule_type', 'later')} className="mr-2" />
                  <span className="font-medium text-sm">Schedule</span>
                  <p className="text-xs text-slate-500 mt-1">Pick a date &amp; time.</p>
                </label>
              </div>
              {form.schedule_type === 'later' && (
                <input type="datetime-local" value={form.schedule_dt} onChange={e => update('schedule_dt', e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
              )}

              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 flex gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>By sending, you confirm these recipients have a legitimate relationship with OLL. Every email carries a one-click unsubscribe link.</span>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-slate-50 sticky bottom-0">
          <button onClick={() => step > 1 ? setStep(step - 1) : onClose()} className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900">
            {step > 1 ? 'Back' : 'Cancel'}
          </button>
          {step < 3 ? (
            <button onClick={() => setStep(step + 1)} disabled={step === 1 && (!form.name || !preview.count)} className="px-5 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#152a47] text-white text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed" data-testid="composer-next">
              Next
            </button>
          ) : (
            <button onClick={sendNow} disabled={sending || (form.schedule_type === 'later' && !form.schedule_dt)} className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-40 inline-flex items-center gap-1.5" data-testid="composer-send">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {form.schedule_type === 'now' ? `Send to ${preview.count}` : 'Schedule send'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};


// ─────────────────────────────────────────────────────────────
// Campaign Detail (analytics)
// ─────────────────────────────────────────────────────────────
const CampaignDetail = ({ campaignId, onClose, onChanged, getAuthHeaders }) => {
  const [camp, setCamp] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchClient.get(`${API}/admin/broadcasts/${campaignId}`, { headers: getAuthHeaders() });
      setCamp(r.data);
    } catch (e) {
      toast.error('Load failed');
    } finally { setLoading(false); }
  }, [campaignId, getAuthHeaders]);

  useEffect(() => { load(); }, [load]);

  const remove = async () => {
    if (!window.confirm('Delete this campaign?')) return;
    try {
      await fetchClient.delete(`${API}/admin/broadcasts/${campaignId}`, { headers: getAuthHeaders() });
      toast.success('Deleted');
      onChanged();
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Delete failed');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()} data-testid="campaign-detail">
        {loading || !camp ? (
          <LoadingSpinner text="Loading campaign details…" />
        ) : (
          <>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold">{camp.name}</h2>
                <p className="text-xs text-slate-500 truncate">{camp.subject}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={load} className="p-1 hover:bg-slate-100 rounded" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
                {(camp.status === 'draft' || camp.status === 'failed') && (
                  <button onClick={remove} className="p-1 hover:bg-rose-100 rounded text-rose-600" title="Delete"><Trash2 className="w-4 h-4" /></button>
                )}
                <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded"><X className="w-5 h-5" /></button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Engagement insights — open/click/bounce/unsub rates */}
              {(() => {
                const s = camp.stats || {};
                const sent = s.sent || 0;
                const delivered = s.delivered || 0;
                const baseline = delivered || sent || 1;
                const pct = (n) => `${Math.round((n / baseline) * 100)}%`;
                const tiles = [
                  { label: 'Sent', value: sent, sub: 'attempted', color: 'slate' },
                  { label: 'Delivered', value: delivered, sub: sent ? `${Math.round(delivered / sent * 100)}% of sent` : '—', color: 'sky' },
                  { label: 'Opens', value: s.opened || 0, sub: pct(s.opened || 0) + ' open rate', color: 'emerald' },
                  { label: 'Clicks', value: s.clicked || 0, sub: pct(s.clicked || 0) + ' click rate', color: 'indigo' },
                  { label: 'Replied', value: s.replied || 0, sub: 'inbox tracked', color: 'fuchsia' },
                  { label: 'Bounced', value: s.bounced || 0, sub: pct(s.bounced || 0), color: 'rose' },
                  { label: 'Unsubscribed', value: s.unsubscribed || 0, sub: pct(s.unsubscribed || 0), color: 'amber' },
                  { label: 'Complaints', value: s.complained || 0, sub: pct(s.complained || 0), color: 'orange' },
                ];
                const colorMap = {
                  slate: 'bg-slate-50 border-slate-200 text-slate-900',
                  sky: 'bg-sky-50 border-sky-200 text-sky-900',
                  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900',
                  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-900',
                  fuchsia: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-900',
                  rose: 'bg-rose-50 border-rose-200 text-rose-900',
                  amber: 'bg-amber-50 border-amber-200 text-amber-900',
                  orange: 'bg-orange-50 border-orange-200 text-orange-900',
                };
                return (
                  <div>
                    <p className="text-xs font-semibold text-slate-600 uppercase mb-2 tracking-wide">Insights</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {tiles.map(t => (
                        <div key={t.label} className={`rounded-lg p-3 border ${colorMap[t.color]}`} data-testid={`stat-${t.label.toLowerCase()}`}>
                          <div className="text-2xl font-bold">{t.value}</div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{t.label}</div>
                          <div className="text-[10px] mt-0.5 opacity-60">{t.sub}</div>
                        </div>
                      ))}
                    </div>
                    {(!s.opened && !s.clicked && (s.sent || 0) > 0) && (
                      <div className="mt-3 bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800">
                        <strong>Opens &amp; clicks not yet showing?</strong> Configure Resend webhooks pointing to <code className="bg-amber-100 px-1 rounded">{process.env.REACT_APP_BACKEND_URL}/api/webhooks/resend</code> with events: <code>email.delivered, email.opened, email.clicked, email.bounced, email.complained</code>. <a href="https://resend.com/webhooks" target="_blank" rel="noopener noreferrer" className="underline font-semibold">Configure in Resend →</a>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 mt-2">
                      <strong>Replied</strong> is tracked manually by checking the reply-to inbox (<code>{camp.reply_to || camp.from_address}</code>). Resend doesn&apos;t deliver inbound emails by default — count is updated when you log a reply in the inbox.
                    </p>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-slate-500">Status:</span> <span className={`inline-block text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[camp.status] || 'bg-slate-100'}`}>{camp.status}</span></div>
                <div><span className="text-slate-500">From:</span> {camp.from_address}</div>
                {camp.reply_to && <div><span className="text-slate-500">Reply-to:</span> {camp.reply_to}</div>}
                <div><span className="text-slate-500">Created:</span> {camp.created_at?.slice(0, 19).replace('T', ' ')}</div>
                <div><span className="text-slate-500">Sent:</span> {camp.sent_at?.slice(0, 19).replace('T', ' ') || '—'}</div>
                <div className="col-span-2"><span className="text-slate-500">Filters:</span> {camp.filters?.source} {camp.filters?.course ? `· course=${camp.filters.course}` : ''} {camp.filters?.city ? `· city=${camp.filters.city}` : ''} {camp.filters?.grade ? `· grade=${camp.filters.grade}` : ''}</div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-600 uppercase mb-2">Email preview</p>
                <div className="border border-slate-200 rounded-lg p-4 bg-white max-h-72 overflow-auto">
                  <div dangerouslySetInnerHTML={{ __html: (camp.html || '').replaceAll('{{first_name}}', 'Priya').replaceAll('{{unsubscribe_url}}', '#') }} />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
