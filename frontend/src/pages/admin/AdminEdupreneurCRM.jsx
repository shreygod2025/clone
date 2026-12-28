import React, { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import {
  Users, Plus, Search, Upload, RefreshCw, MessageSquare, CreditCard,
  CheckCircle2, Award, BarChart3, Settings, ShieldCheck, Trophy, Clock,
  ExternalLink, Copy, Send, Zap, Eye, XCircle, Sparkles, Calendar, Link2, Pencil
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { formatWebinarDate, formatWebinarTime } from '../../utils/webinarFormat';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STAGE_TABS = [
  { value: 'all', label: 'All Leads', subtitle: 'Entire funnel', color: 'bg-slate-800', badge: 'bg-slate-100 text-slate-700' },
  { value: 'new_lead', label: "01 · Registered (Didn't Pay)", subtitle: 'Lead registered, payment pending', color: 'bg-amber-600', badge: 'bg-amber-50 text-amber-800 border border-amber-200' },
  { value: 'seminar_paid', label: '02 · Payment Done', subtitle: 'Webinar fee paid', color: 'bg-indigo-600', badge: 'bg-indigo-50 text-indigo-800 border border-indigo-200' },
  { value: 'attended', label: '03 · Attended', subtitle: 'Attended live webinar', color: 'bg-purple-600', badge: 'bg-purple-50 text-purple-800 border border-purple-200' },
  { value: 'converted', label: '04 · Converted (Onboarding)', subtitle: 'Selected & ₹5,000 onboarding', color: 'bg-orange-600', badge: 'bg-orange-50 text-orange-800 border border-orange-200' },
  { value: 'active', label: '05 · Active', subtitle: 'Certified & Partner CRM live', color: 'bg-emerald-600', badge: 'bg-emerald-50 text-emerald-800 border border-emerald-200' },
  { value: 'lost', label: '06 · Lost', subtitle: 'Not suitable / dropped', color: 'bg-red-600', badge: 'bg-red-50 text-red-700 border border-red-200' },
];
const STAGE_META = Object.fromEntries(STAGE_TABS.map((s) => [s.value, s]));

export default function AdminEdupreneurCRM() {
  const { getAuthHeaders } = useAuth();
  const [mainTab, setMainTab] = useState('pipeline'); // pipeline | reports | settings
  const [stageFilter, setStageFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [leads, setLeads] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);

  const [selectedLead, setSelectedLead] = useState(null);
  const [leadDetail, setLeadDetail] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [settings, setSettings] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', phone: '', email: '', city: '', profession: '', campaign: '', ad_set: '', ad_name: '', source: 'manual' });
  const [savingSettings, setSavingSettings] = useState(false);
  const [runningAuto, setRunningAuto] = useState(false);
  const [showWebinarModal, setShowWebinarModal] = useState(false);
  const [stageDraft, setStageDraft] = useState('');

  const [manualTxn, setManualTxn] = useState({ kind: 'seminar', transaction_id: '', amount: '' });
  const [lmsDraft, setLmsDraft] = useState({ modules_completed: 0, assessment_score: 0, training_started: false, sales_training_completed: false });

  const seminarFee = settings?.seminar_fee ?? 49;

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/leads`, {
        headers: getAuthHeaders(),
        params: { stage: stageFilter === 'all' ? undefined : stageFilter, search: search.trim() || undefined },
        skipCache: true,
      });
      setLeads(res.data?.leads || []);
      setCounts(res.data?.counts || {});
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to load Edupreneur CRM leads');
    } finally {
      setLoading(false);
    }
  }, [stageFilter, search, getAuthHeaders]);

  const loadAnalytics = useCallback(async () => {
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/analytics`, { headers: getAuthHeaders(), skipCache: true });
      setAnalytics(res.data);
    } catch {}
  }, [getAuthHeaders]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/settings`, { headers: getAuthHeaders(), skipCache: true });
      setSettings(res.data);
    } catch {}
  }, [getAuthHeaders]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (mainTab === 'reports') loadAnalytics();
    if (mainTab === 'settings') {
      loadSettings();
      loadAnalytics();
    }
  }, [mainTab, loadAnalytics, loadSettings]);

  const openDetail = async (lead) => {
    setSelectedLead(lead);
    setStageDraft(lead.stage || 'new_lead');
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/leads/${lead.id}`, { headers: getAuthHeaders(), skipCache: true });
      const ld = res.data?.lead;
      setLeadDetail(res.data);
      setSelectedLead(ld);
      setStageDraft(ld.stage || 'new_lead');
      setLmsDraft({
        modules_completed: ld.modules_completed || 0,
        assessment_score: ld.assessment_score || 0,
        training_started: Boolean(ld.training_started),
        sales_training_completed: Boolean(ld.sales_training_completed),
      });
    } catch {
      toast.error('Failed to load lead detail');
    }
  };

  const handleAddLead = async (e) => {
    e.preventDefault();
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/leads`, addForm, { headers: getAuthHeaders() });
      toast.success(res.data?.duplicate ? 'Existing mobile matched (duplicate prevented)' : 'Lead created & Welcome WhatsApp queued');
      setShowAddModal(false);
      setAddForm({ name: '', phone: '', email: '', city: '', profession: '', campaign: '', ad_set: '', ad_name: '', source: 'manual' });
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to add lead');
    }
  };

  const handleRecordPayment = async (kind) => {
    if (!selectedLead || !manualTxn.transaction_id.trim()) {
      toast.error('Enter transaction ID');
      return;
    }
    try {
      await fetchClient.post(
        `${API}/edupreneur-crm/leads/${selectedLead.id}/record-payment`,
        {
          kind,
          transaction_id: manualTxn.transaction_id.trim(),
          amount: manualTxn.amount ? Number(manualTxn.amount) : undefined,
        },
        { headers: getAuthHeaders() }
      );
      toast.success(`${kind === 'seminar' ? `₹${manualTxn.amount || seminarFee} Webinar` : `₹${manualTxn.amount || settings?.onboarding_fee || 5000} Onboarding`} payment recorded!`);
      setManualTxn({ kind, transaction_id: '', amount: '' });
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to record payment');
    }
  };

  const handleAttendance = async (statusVal) => {
    try {
      await fetchClient.post(
        `${API}/edupreneur-crm/leads/${selectedLead.id}/attendance`,
        { attendance_status: statusVal, attendance_duration_mins: statusVal === 'attended' ? 55 : 0 },
        { headers: getAuthHeaders() }
      );
      toast.success(`Attendance marked: ${statusVal}`);
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to update attendance');
    }
  };

  const handleSelectCandidate = async (selectionStatus) => {
    try {
      const res = await fetchClient.post(
        `${API}/edupreneur-crm/leads/${selectedLead.id}/select`,
        { selection_status: selectionStatus, send_payment_link: selectionStatus === 'selected' },
        { headers: getAuthHeaders() }
      );
      toast.success(selectionStatus === 'selected' ? 'Candidate selected & ₹5,000 payment link sent!' : 'Updated selection status');
      if (res.data?.payment_link) {
        navigator.clipboard?.writeText(res.data.payment_link).catch(() => {});
      }
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to update selection');
    }
  };

  const handleLmsProvision = async () => {
    try {
      await fetchClient.post(`${API}/edupreneur-crm/leads/${selectedLead.id}/lms/provision`, {}, { headers: getAuthHeaders() });
      toast.success('LMS Account created & enrolled in 12 Sales Training modules');
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'LMS provision failed');
    }
  };

  const handleLmsSync = async () => {
    try {
      await fetchClient.post(`${API}/edupreneur-crm/leads/${selectedLead.id}/lms/sync`, lmsDraft, { headers: getAuthHeaders() });
      toast.success('LMS training progress synced');
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'LMS sync failed');
    }
  };

  const handleActivate = async () => {
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/leads/${selectedLead.id}/activate`, {}, { headers: getAuthHeaders() });
      const creds = res.data?.partner_credentials;
      toast.success(`Edupreneur Activated! Partner login: ${creds?.email} ${creds?.temp_password ? `(Pass: ${creds.temp_password})` : ''}`, { duration: 10000 });
      openDetail(selectedLead);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Activation failed');
    }
  };

  const handleSendWhatsApp = async (eventKey) => {
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/leads/${selectedLead.id}/send-whatsapp`, null, {
        headers: getAuthHeaders(),
        params: { event_key: eventKey },
      });
      toast.success(res.data?.skipped ? `Skipped (${res.data.skipped})` : `WhatsApp [${eventKey}] triggered`);
      openDetail(selectedLead);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'WhatsApp trigger failed');
    }
  };

  const handleAttendanceUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/attendance/import`, fd, { headers: getAuthHeaders() });
      toast.success(`Attendance imported: ${res.data.updated} updated, ${res.data.unmatched} unmatched`);
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Attendance import failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetchClient.put(`${API}/edupreneur-crm/settings`, settings, { headers: getAuthHeaders() });
      if (res.data) setSettings(res.data);
      setShowWebinarModal(false);
      toast.success('Edupreneur webinar & CRM settings saved — reflected on landing page');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleStageUpdate = async (newStage) => {
    if (!selectedLead || !newStage || newStage === selectedLead.stage) return;
    try {
      await fetchClient.patch(
        `${API}/edupreneur-crm/leads/${selectedLead.id}`,
        { stage: newStage },
        { headers: getAuthHeaders() }
      );
      toast.success(`Stage updated to ${STAGE_META[newStage]?.label || newStage}`);
      openDetail({ ...selectedLead, stage: newStage });
      loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to update stage');
      setStageDraft(selectedLead.stage);
    }
  };

  const handleRunAutomations = async () => {
    setRunningAuto(true);
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/automations/run`, {}, { headers: getAuthHeaders() });
      toast.success(`Automations executed: ${JSON.stringify(res.data)}`);
    } catch (err) {
      toast.error('Automation run failed');
    } finally {
      setRunningAuto(false);
    }
  };

  return (
    <AdminLayout>
      <div className="p-4 md:p-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#1E3A5F] flex items-center gap-2">
              <Sparkles className="w-6 h-6 text-[#D63031]" /> OLL Edupreneur CRM
            </h1>
            <p className="text-sm text-slate-500">
              6-stage recruitment-to-activation pipeline · Meta Ads · WhatsApp Automation · Cashfree · LMS &amp; Partner Portal
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'pipeline', label: 'Pipeline (6 Stages)', icon: Users },
              { id: 'reports', label: 'Management Reports & Leaderboard', icon: BarChart3 },
              { id: 'settings', label: 'Automations & Settings', icon: Settings },
            ].map((t) => (
              <Button
                key={t.id}
                variant={mainTab === t.id ? 'default' : 'outline'}
                onClick={() => setMainTab(t.id)}
                className={mainTab === t.id ? 'bg-[#1E3A5F] text-white' : ''}
              >
                <t.icon className="w-4 h-4 mr-1.5" /> {t.label}
              </Button>
            ))}
          </div>
        </div>

        {/* PIPELINE TAB */}
        {mainTab === 'pipeline' && (
          <div className="space-y-4">
            {/* Active Webinar Schedule & Fee Summary Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-red-50 text-[#D63031] font-bold border border-red-200">
                    Webinar Fee: ₹{seminarFee}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Calendar className="w-4 h-4 text-[#1E3A5F]" />
                  <strong>Date:</strong>{' '}
                  <span>{settings?.webinar_date ? formatWebinarDate(settings.webinar_date, settings.webinar_scheduled_at) : 'Not set'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Clock className="w-4 h-4 text-[#1E3A5F]" />
                  <strong>Time:</strong>{' '}
                  <span>{settings?.webinar_time ? formatWebinarTime(settings.webinar_time, settings.webinar_scheduled_at) : 'Not set'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-700 max-w-md truncate">
                  <Link2 className="w-4 h-4 text-[#1E3A5F] shrink-0" />
                  <strong>Link:</strong>{' '}
                  {settings?.webinar_join_link ? (
                    <a href={settings.webinar_join_link} target="_blank" rel="noreferrer" className="text-blue-600 underline truncate">
                      {settings.webinar_join_link}
                    </a>
                  ) : (
                    <span>Not set</span>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowWebinarModal(true)}
                className="shrink-0 border-[#1E3A5F]/30 text-[#1E3A5F] hover:bg-slate-50"
                data-testid="edit-webinar-schedule-btn"
              >
                <Pencil className="w-3.5 h-3.5 mr-1.5" /> Set Webinar Date, Time &amp; Link
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-md">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, city, campaign..." className="pl-9" />
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5 mr-1.5 text-indigo-600" /> Import Attendance CSV/XLSX
                  <input type="file" accept=".csv,.xlsx,.xlsm" onChange={handleAttendanceUpload} className="hidden" />
                </label>
                <Button variant="outline" onClick={loadLeads}><RefreshCw className="w-4 h-4 mr-1.5" /> Refresh</Button>
                <Button onClick={() => setShowAddModal(true)} className="bg-[#D63031] hover:bg-[#b52828] text-white">
                  <Plus className="w-4 h-4 mr-1.5" /> Add Edupreneur Lead
                </Button>
              </div>
            </div>

            {/* 6 Exact Stages */}
            <div className="flex gap-2 overflow-x-auto pb-2">
              {STAGE_TABS.map((st) => (
                <button
                  key={st.value}
                  onClick={() => setStageFilter(st.value)}
                  title={st.subtitle}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition text-left ${
                    stageFilter === st.value ? `${st.color} text-white` : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span>{st.label}</span>
                  <span className={`ml-2 px-1.5 py-0.5 rounded-full text-[11px] ${stageFilter === st.value ? 'bg-white/20' : 'bg-slate-100'}`}>
                    {counts[st.value] ?? 0}
                  </span>
                </button>
              ))}
            </div>

            {/* Table */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="p-3 text-left">Candidate</th>
                    <th className="p-3 text-left">City / Profession</th>
                    <th className="p-3 text-left">CRM Stage</th>
                    <th className="p-3 text-left">Webinar Payment &amp; Att.</th>
                    <th className="p-3 text-left">Onboarding / LMS</th>
                    <th className="p-3 text-left">Source / Campaign</th>
                    <th className="p-3 text-left">Owner</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr><td colSpan={8} className="p-8 text-center text-slate-500">Loading Edupreneur leads...</td></tr>
                  ) : leads.length === 0 ? (
                    <tr><td colSpan={8} className="p-8 text-center text-slate-500">No Edupreneur leads in this stage yet.</td></tr>
                  ) : (
                    leads.map((l) => {
                      const meta = STAGE_META[l.stage] || { label: l.stage, badge: 'bg-slate-100 text-slate-700' };
                      return (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="p-3">
                          <div className="font-semibold text-[#1E3A5F]">{l.name}</div>
                          <div className="text-xs text-slate-500">{l.phone} {l.email ? `· ${l.email}` : ''}</div>
                        </td>
                        <td className="p-3 text-xs text-slate-600">
                          <div>{l.city || '—'}</div>
                          <div className="text-slate-400">{l.profession || l.applicant_category || '—'}</div>
                        </td>
                        <td className="p-3">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold inline-block ${meta.badge}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="p-3 text-xs">
                          <div>
                            {l.seminar_paid_at ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                                ₹{l.seminar_amount || seminarFee} Payment Done
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold">
                                Registered · Payment Pending (₹{seminarFee})
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 mt-1">Att: {l.attendance_status || 'pending'} · Sel: {l.selection_status || 'pending'}</div>
                        </td>
                        <td className="p-3 text-xs">
                          <div>{l.onboarding_paid_at ? `₹${l.onboarding_amount} Paid` : 'Not paid'}</div>
                          <div className="text-slate-500">LMS: {l.modules_completed || 0}/12 · {l.assessment_score || 0}%</div>
                        </td>
                        <td className="p-3 text-xs text-slate-600">
                          <div>{l.source || '—'}</div>
                          {l.campaign && <div className="text-slate-400">{l.campaign}</div>}
                        </td>
                        <td className="p-3 text-xs text-slate-600">{l.assigned_to_name || '—'}</td>
                        <td className="p-3 text-right">
                          <Button size="sm" variant="outline" onClick={() => openDetail(l)}>
                            <Eye className="w-3.5 h-3.5 mr-1" /> Manage
                          </Button>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* REPORTS & LEADERBOARD TAB */}
        {mainTab === 'reports' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {[
                ['Total Registered', analytics?.management_kpis?.total_edupreneurs_registered ?? 0],
                ['Seminar Collections', `₹${analytics?.management_kpis?.seminar_payments_collected ?? 0}`],
                ['Seminar Attendance %', `${analytics?.management_kpis?.seminar_attendance_pct ?? 0}%`],
                ['₹5k Onboarding Collected', `₹${analytics?.management_kpis?.onboarding_collections_5000 ?? 0}`],
                ['Converted / Active', `${analytics?.management_kpis?.converted_edupreneurs ?? 0} / ${analytics?.management_kpis?.active_edupreneurs ?? 0}`],
                ['Training Completion %', `${analytics?.management_kpis?.training_completion_pct ?? 0}%`],
              ].map(([label, val]) => (
                <div key={label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div className="text-xs text-slate-500 font-medium">{label}</div>
                  <div className="text-2xl font-bold text-[#0A1F44] mt-1">{val}</div>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-sm">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="font-bold text-[#1E3A5F] flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-500" /> Monthly Edupreneur Leaderboard &amp; School Acquisition
                </h2>
                <span className="text-xs text-slate-500">Ranked by verified orders, revenue &amp; school activity</span>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="p-3 text-left">#</th>
                    <th className="p-3 text-left">Edupreneur</th>
                    <th className="p-3 text-left">School Leads</th>
                    <th className="p-3 text-left">Meetings</th>
                    <th className="p-3 text-left">Demos</th>
                    <th className="p-3 text-left">Proposals</th>
                    <th className="p-3 text-left">Orders</th>
                    <th className="p-3 text-left">Students</th>
                    <th className="p-3 text-left">Gross Business</th>
                    <th className="p-3 text-left">Pending Coll.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(analytics?.leaderboard || []).length === 0 ? (
                    <tr><td colSpan={10} className="p-6 text-center text-slate-500">No converted/active Edupreneurs yet.</td></tr>
                  ) : (
                    analytics.leaderboard.map((row, idx) => (
                      <tr key={row.lead_id}>
                        <td className="p-3 font-bold text-[#D63031]">{idx + 1}</td>
                        <td className="p-3 font-semibold text-[#1E3A5F]">{row.name} <span className="text-xs text-slate-400">({row.city || '—'})</span></td>
                        <td className="p-3">{row.total_school_leads}</td>
                        <td className="p-3">{row.meetings_completed}/{row.meetings_scheduled}</td>
                        <td className="p-3">{row.product_demonstrations}</td>
                        <td className="p-3">{row.proposals_submitted}</td>
                        <td className="p-3 font-bold text-emerald-700">{row.orders_confirmed}</td>
                        <td className="p-3">{row.students_enrolled}</td>
                        <td className="p-3 font-semibold">₹{row.gross_business_generated}</td>
                        <td className="p-3 text-amber-700">₹{row.pending_collections}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SETTINGS & 14 AUTOMATIONS TAB */}
        {mainTab === 'settings' && settings && (
          <div className="grid lg:grid-cols-12 gap-6">
            <form onSubmit={handleSaveSettings} className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-[#1E3A5F]">Funnel, Webinar, Meta &amp; Partner Config</h2>
                <Button type="button" variant="outline" size="sm" onClick={handleRunAutomations} disabled={runningAuto}>
                  <Zap className="w-3.5 h-3.5 mr-1 text-amber-600" /> {runningAuto ? 'Running...' : 'Run 14 Automations Now'}
                </Button>
              </div>
              <div className="grid md:grid-cols-2 gap-3 text-xs">
                <div className="md:col-span-2">
                  <label className="font-semibold block mb-1">Webinar Title</label>
                  <Input value={settings.webinar_title || ''} onChange={(e) => setSettings({ ...settings, webinar_title: e.target.value })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Webinar Fee (₹)</label>
                  <Input type="number" value={settings.seminar_fee ?? 49} onChange={(e) => setSettings({ ...settings, seminar_fee: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Onboarding Fee (₹)</label>
                  <Input type="number" value={settings.onboarding_fee ?? 5000} onChange={(e) => setSettings({ ...settings, onboarding_fee: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Webinar Date (reflected on landing page)</label>
                  <Input type="date" value={settings.webinar_date || ''} onChange={(e) => setSettings({ ...settings, webinar_date: e.target.value })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Webinar Time (IST — reflected on landing page)</label>
                  <Input type="time" value={settings.webinar_time || ''} onChange={(e) => setSettings({ ...settings, webinar_time: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <label className="font-semibold block mb-1">Webinar Joining Link</label>
                  <Input type="url" placeholder="https://meet.google.com/..." value={settings.webinar_join_link || ''} onChange={(e) => setSettings({ ...settings, webinar_join_link: e.target.value })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Meta Webhook Verify Token</label>
                  <Input value={settings.meta_verify_token || ''} onChange={(e) => setSettings({ ...settings, meta_verify_token: e.target.value })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">OLL Support Contact Phone</label>
                  <Input value={settings.support_contact_phone || ''} onChange={(e) => setSettings({ ...settings, support_contact_phone: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <label className="font-semibold block mb-1">Meta Lead Ads Webhook Endpoint (Copy to Meta App)</label>
                  <Input readOnly value={`${API}/edupreneur-crm/webhooks/meta-leads`} />
                </div>
                <div className="md:col-span-2">
                  <label className="font-semibold block mb-1">Edupreneur WhatsApp Group Link</label>
                  <Input value={settings.edupreneur_whatsapp_group_link || ''} onChange={(e) => setSettings({ ...settings, edupreneur_whatsapp_group_link: e.target.value })} />
                </div>
              </div>
              <Button type="submit" disabled={savingSettings} className="bg-[#1E3A5F] text-white">
                {savingSettings ? 'Saving...' : 'Save Edupreneur Settings'}
              </Button>
            </form>

            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6">
              <h2 className="font-bold text-[#1E3A5F] mb-3">Complete 14-Automation Map</h2>
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {(analytics?.automation_map || []).map((a) => (
                  <div key={a.no} className="flex items-start justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100 text-xs">
                    <div>
                      <span className="font-bold text-[#D63031] mr-1.5">#{a.no}</span>
                      <strong className="text-[#0A1F44]">{a.name}</strong>
                      <div className="text-slate-500 mt-0.5">{a.trigger}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">Active</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Add Lead Modal */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Edupreneur Lead</DialogTitle></DialogHeader>
          <form onSubmit={handleAddLead} className="space-y-3">
            <Input required placeholder="Full Name *" value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} />
            <Input required placeholder="10-digit Mobile *" value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} />
            <Input type="email" placeholder="Email" value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="City" value={addForm.city} onChange={(e) => setAddForm({ ...addForm, city: e.target.value })} />
              <Input placeholder="Profession" value={addForm.profession} onChange={(e) => setAddForm({ ...addForm, profession: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input placeholder="Campaign" value={addForm.campaign} onChange={(e) => setAddForm({ ...addForm, campaign: e.target.value })} />
              <Input placeholder="Ad Set" value={addForm.ad_set} onChange={(e) => setAddForm({ ...addForm, ad_set: e.target.value })} />
              <Input placeholder="Ad Name" value={addForm.ad_name} onChange={(e) => setAddForm({ ...addForm, ad_name: e.target.value })} />
            </div>
            <Button type="submit" className="w-full bg-[#D63031] text-white">Create Lead &amp; Trigger Welcome WhatsApp</Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Lead 360 Management Modal */}
      <Dialog open={Boolean(selectedLead)} onOpenChange={(o) => !o && setSelectedLead(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          {selectedLead && (
            <div className="space-y-5">
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <span>{selectedLead.name} — <span className="text-indigo-700">{STAGE_META[selectedLead.stage]?.label || selectedLead.stage}</span></span>
                  <div className="flex items-center gap-2 text-xs font-normal">
                    <select
                      value={stageDraft || selectedLead.stage}
                      onChange={(e) => setStageDraft(e.target.value)}
                      className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700"
                    >
                      {STAGE_TABS.filter((s) => s.value !== 'all').map((s) => (
                        <option key={s.value} value={s.value}>{s.label}</option>
                      ))}
                    </select>
                    <Button size="sm" variant="outline" onClick={() => handleStageUpdate(stageDraft)} disabled={!stageDraft || stageDraft === selectedLead.stage}>
                      Update Stage
                    </Button>
                  </div>
                </DialogTitle>
              </DialogHeader>

              <div className="grid md:grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div><strong>Mobile:</strong> {selectedLead.phone} | <strong>Email:</strong> {selectedLead.email || '—'}</div>
                <div><strong>City:</strong> {selectedLead.city || '—'} | <strong>Profession:</strong> {selectedLead.profession || '—'}</div>
                <div><strong>Meta Campaign:</strong> {selectedLead.campaign || '—'} / {selectedLead.ad_set || '—'} / {selectedLead.ad_name || '—'}</div>
                <div><strong>Schools Connected:</strong> {selectedLead.schools_connected || '—'} | <strong>Consent WA:</strong> {selectedLead.whatsapp_opt_out ? 'Opted Out' : 'Active'}</div>
              </div>

              {/* Stage 2: Webinar Payment & Attendance */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <h3 className="font-bold text-sm text-[#1E3A5F]">02 &amp; 03 · Webinar Payment (₹{selectedLead.seminar_paid_at ? (selectedLead.seminar_amount || seminarFee) : seminarFee}) &amp; Attendance</h3>
                <div className="flex flex-wrap gap-2 items-center">
                  {selectedLead.seminar_paid_at ? (
                    <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">Paid (Txn: {selectedLead.seminar_transaction_id})</span>
                  ) : (
                    <>
                      <Input className="w-48 h-8 text-xs" placeholder={`Txn ID for ₹${seminarFee} Webinar`} value={manualTxn.transaction_id} onChange={(e) => setManualTxn({ kind: 'seminar', transaction_id: e.target.value, amount: String(seminarFee) })} />
                      <Button size="sm" onClick={() => handleRecordPayment('seminar')}>Mark ₹{seminarFee} Paid</Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" onClick={() => handleAttendance('attended')}>Mark Attended</Button>
                  <Button size="sm" variant="outline" onClick={() => handleAttendance('no_show')}>Mark No Show</Button>
                </div>
              </div>

              {/* Stage 4: Selection & ₹5,000 Onboarding Payment */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <h3 className="font-bold text-sm text-[#1E3A5F]">04 · Post-Seminar Selection &amp; ₹{selectedLead.onboarding_amount || 5000} Onboarding</h3>
                <div className="flex flex-wrap gap-2 items-center">
                  <Button size="sm" className="bg-emerald-600 text-white" onClick={() => handleSelectCandidate('selected')}>Select &amp; Send ₹5,000 Link</Button>
                  <Button size="sm" variant="outline" onClick={() => handleSelectCandidate('not_selected')}>Not Suitable (Lost)</Button>
                  {selectedLead.onboarding_paid_at ? (
                    <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">₹{selectedLead.onboarding_amount} Paid</span>
                  ) : selectedLead.selection_status === 'selected' && (
                    <>
                      <Input className="w-48 h-8 text-xs" placeholder="Txn ID for ₹5,000" value={manualTxn.transaction_id} onChange={(e) => setManualTxn({ kind: 'onboarding', transaction_id: e.target.value, amount: String(selectedLead.onboarding_amount || 5000) })} />
                      <Button size="sm" onClick={() => handleRecordPayment('onboarding')}>Record ₹5,000 Paid</Button>
                    </>
                  )}
                </div>
              </div>

              {/* Stage 5: LMS 7-Field Tracking & Strict Activation */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-sm text-[#1E3A5F]">05 · LMS Sales Training &amp; Strict Activation</h3>
                  <Button size="sm" variant="outline" onClick={handleLmsProvision}>Create LMS Account</Button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  <div><span className="text-slate-500">LMS Account:</span> <strong>{selectedLead.lms_account_created ? 'Yes' : 'No'}</strong></div>
                  <div><span className="text-slate-500">Credentials Sent:</span> <strong>{selectedLead.login_credentials_sent ? 'Yes' : 'No'}</strong></div>
                  <div><span className="text-slate-500">Training Started:</span> <strong>{selectedLead.training_started ? 'Yes' : 'No'}</strong></div>
                  <div><span className="text-slate-500">Activation Approved:</span> <strong>{selectedLead.activation_approved ? 'Yes' : 'No'}</strong></div>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  <Input type="number" className="w-28 h-8 text-xs" placeholder="Modules (0-12)" value={lmsDraft.modules_completed} onChange={(e) => setLmsDraft({ ...lmsDraft, modules_completed: Number(e.target.value) })} />
                  <Input type="number" className="w-28 h-8 text-xs" placeholder="Score %" value={lmsDraft.assessment_score} onChange={(e) => setLmsDraft({ ...lmsDraft, assessment_score: Number(e.target.value) })} />
                  <label className="text-xs flex items-center gap-1">
                    <input type="checkbox" checked={lmsDraft.sales_training_completed} onChange={(e) => setLmsDraft({ ...lmsDraft, sales_training_completed: e.target.checked })} />
                    Sales Training Completed
                  </label>
                  <Button size="sm" variant="outline" onClick={handleLmsSync}>Sync LMS</Button>
                  <Button size="sm" className="bg-[#D63031] text-white" onClick={handleActivate} disabled={selectedLead.stage === 'active'}>
                    {selectedLead.stage === 'active' ? 'Active Edupreneur' : 'Approve & Activate Partner CRM'}
                  </Button>
                </div>
              </div>

              {/* WhatsApp Trigger & Activity History */}
              <div className="grid md:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-600">Quick WhatsApp Actions</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {['welcome', 'followup_1d', 'seminar_confirmed', 'post_seminar_assessment', 'onboarding_selected', 'activated_welcome'].map((ev) => (
                      <Button key={ev} size="sm" variant="outline" className="text-[11px] h-7" onClick={() => handleSendWhatsApp(ev)}>
                        <Send className="w-3 h-3 mr-1" /> {ev}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-xl p-4 space-y-2 max-h-48 overflow-y-auto">
                  <h4 className="font-bold text-xs uppercase text-slate-600">Activity History</h4>
                  {(leadDetail?.lead?.activity_history || []).slice().reverse().map((act) => (
                    <div key={act.id} className="text-xs border-b border-slate-100 pb-1">
                      <span className="font-semibold text-[#1E3A5F]">{act.event_type}</span>: {act.message}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Quick Webinar Date, Time, Link & Fee Modal */}
      <Dialog open={showWebinarModal} onOpenChange={setShowWebinarModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>Configure Live Webinar Schedule &amp; Fee</DialogTitle></DialogHeader>
          {settings && (
            <form onSubmit={handleSaveSettings} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold block mb-1">Webinar Title</label>
                <Input value={settings.webinar_title || ''} onChange={(e) => setSettings({ ...settings, webinar_title: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Webinar Date</label>
                  <Input type="date" value={settings.webinar_date || ''} onChange={(e) => setSettings({ ...settings, webinar_date: e.target.value })} />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Webinar Time (IST)</label>
                  <Input type="time" value={settings.webinar_time || ''} onChange={(e) => setSettings({ ...settings, webinar_time: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="font-semibold block mb-1">Webinar Joining Link</label>
                <Input type="url" required placeholder="https://meet.google.com/..." value={settings.webinar_join_link || ''} onChange={(e) => setSettings({ ...settings, webinar_join_link: e.target.value })} />
              </div>
              <div>
                <label className="font-semibold block mb-1">Webinar Fee (₹)</label>
                <Input type="number" min={1} value={settings.seminar_fee ?? 49} onChange={(e) => setSettings({ ...settings, seminar_fee: Number(e.target.value) })} />
              </div>
              <Button type="submit" disabled={savingSettings} className="w-full bg-[#1E3A5F] text-white">
                {savingSettings ? 'Saving...' : 'Save & Reflect on Front-end'}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
