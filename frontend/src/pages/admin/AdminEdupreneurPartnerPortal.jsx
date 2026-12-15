import React, { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import {
  Building2, Plus, BookOpen, CheckCircle2, Phone, ExternalLink, Award,
  GraduationCap, TrendingUp, MessageCircle, FileText
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

export default function AdminEdupreneurPartnerPortal() {
  const { getAuthHeaders } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('dashboard'); // dashboard | pipeline | products | academy
  const [showAddSchool, setShowAddSchool] = useState(false);
  const [schoolForm, setSchoolForm] = useState({
    school_name: '', contact_name: '', phone: '', email: '', location: '', board: 'CBSE', student_count: '', segment: 'fs_primary_1_5', notes: '',
  });

  const loadPortal = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/partner/dashboard`, { headers: getAuthHeaders(), skipCache: true });
      setData(res.data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to load Partner Dashboard');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  const handleAddSchool = async (e) => {
    e.preventDefault();
    try {
      await fetchClient.post(`${API}/edupreneur-crm/partner/schools`, schoolForm, { headers: getAuthHeaders() });
      toast.success('Future Skills school lead added to your pipeline');
      setShowAddSchool(false);
      setSchoolForm({ school_name: '', contact_name: '', phone: '', email: '', location: '', board: 'CBSE', student_count: '', segment: 'fs_primary_1_5', notes: '' });
      loadPortal();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to add school');
    }
  };

  const handleSchoolStatus = async (schoolId, updates) => {
    try {
      await fetchClient.patch(`${API}/edupreneur-crm/partner/schools/${schoolId}`, updates, { headers: getAuthHeaders() });
      toast.success('School pipeline updated');
      loadPortal();
    } catch (err) {
      toast.error('Failed to update school');
    }
  };

  const handleCompleteModule = async (modId) => {
    try {
      await fetchClient.post(`${API}/edupreneur-crm/partner/academy/progress`, null, {
        headers: getAuthHeaders(),
        params: { module_id: modId },
      });
      toast.success(`Module ${modId} marked complete`);
      loadPortal();
    } catch {
      toast.error('Could not update module progress');
    }
  };

  const metrics = data?.metrics || {};
  const partner = data?.partner || {};
  const resources = data?.resources || {};

  return (
    <AdminLayout>
      <div className="p-4 md:p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
              Active Edupreneur Partner · Future Skills Division Only
            </span>
            <h1 className="text-2xl font-bold text-[#1E3A5F] mt-1">{partner.name || 'Edupreneur Partner Dashboard'}</h1>
            <p className="text-sm text-slate-500">Your school pipeline, Future Skills brochures, quotations, performance &amp; support</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              ['dashboard', 'My Performance'],
              ['pipeline', 'My School Pipeline'],
              ['products', 'Future Skills & Brochures'],
              ['academy', `Academy (${partner.modules_completed || 0}/12)`],
            ].map(([id, label]) => (
              <Button key={id} variant={tab === id ? 'default' : 'outline'} onClick={() => setTab(id)} className={tab === id ? 'bg-[#1E3A5F] text-white' : ''}>
                {label}
              </Button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-slate-500">Loading your partner dashboard...</div>
        ) : (
          <>
            {tab === 'dashboard' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                  {[
                    ['Total School Leads', metrics.total_school_leads ?? 0],
                    ['Schools Contacted', metrics.schools_contacted ?? 0],
                    ['Meetings Scheduled', metrics.meetings_scheduled ?? 0],
                    ['Meetings Completed', metrics.meetings_completed ?? 0],
                    ['Product Demos', metrics.product_demonstrations ?? 0],
                    ['Proposals Submitted', metrics.proposals_submitted ?? 0],
                    ['Orders Confirmed', metrics.orders_confirmed ?? 0],
                    ['Students Enrolled', metrics.students_enrolled ?? 0],
                    ['Gross Business', `₹${metrics.gross_business_generated ?? 0}`],
                    ['Pending Collections', `₹${metrics.pending_collections ?? 0}`],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                      <div className="text-xs text-slate-500 font-medium">{k}</div>
                      <div className="text-2xl font-bold text-[#0A1F44] mt-1">{v}</div>
                    </div>
                  ))}
                </div>

                {/* Support & WhatsApp Group */}
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                    <h3 className="font-bold text-[#1E3A5F] flex items-center gap-2"><Phone className="w-4 h-4 text-[#D63031]" /> OLL Partner Support Contact</h3>
                    <div className="text-sm text-slate-700">{resources.support_contact_name} · {resources.support_contact_phone} · {resources.support_contact_email}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-[#1E3A5F] flex items-center gap-2"><MessageCircle className="w-4 h-4 text-emerald-600" /> Edupreneur WhatsApp Community</h3>
                      <div className="text-xs text-slate-500 mt-1">Updates, product releases &amp; monthly reviews</div>
                    </div>
                    {resources.whatsapp_group_link && (
                      <a href={resources.whatsapp_group_link} target="_blank" rel="noreferrer" className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1">
                        Join Group <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'pipeline' && (
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h2 className="font-bold text-lg text-[#1E3A5F]">My Future Skills School Leads</h2>
                  <Button onClick={() => setShowAddSchool(true)} className="bg-[#D63031] text-white"><Plus className="w-4 h-4 mr-1.5" /> Add School Lead</Button>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="p-3 text-left">School</th>
                        <th className="p-3 text-left">Contact</th>
                        <th className="p-3 text-left">Program (Future Skills)</th>
                        <th className="p-3 text-left">Stage</th>
                        <th className="p-3 text-right">Update Stage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data?.schools || []).length === 0 ? (
                        <tr><td colSpan={5} className="p-8 text-center text-slate-500">No school leads added yet. Start by adding your top 5 target schools!</td></tr>
                      ) : (
                        data.schools.map((s) => (
                          <tr key={s.id}>
                            <td className="p-3 font-semibold text-[#1E3A5F]">{s.school_name}<div className="text-xs text-slate-400">{s.location} · {s.board}</div></td>
                            <td className="p-3 text-xs">{s.contact_name}<div className="text-slate-500">{s.phone}</div></td>
                            <td className="p-3 text-xs">{(s.programs_interested || []).join(', ')}</td>
                            <td className="p-3"><span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold">{s.status}</span></td>
                            <td className="p-3 text-right space-x-1">
                              <Button size="sm" variant="outline" onClick={() => handleSchoolStatus(s.id, { status: 'meeting_done', demo_completed: true })}>Meeting &amp; Demo</Button>
                              <Button size="sm" variant="outline" onClick={() => handleSchoolStatus(s.id, { proposal_submitted: true, quoted_price: 275000 })}>Proposal</Button>
                              <Button size="sm" className="bg-emerald-600 text-white" onClick={() => handleSchoolStatus(s.id, { status: 'converted', conversion_amount: s.quoted_price || 275000, students_enrolled: 400 })}>Order</Button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'products' && (
              <div className="space-y-4">
                <div className="grid md:grid-cols-2 gap-5">
                  {(data?.future_skills_products || []).map((p) => (
                    <div key={p.code} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-2">
                      <h3 className="font-bold text-lg text-[#1E3A5F]">{p.name}</h3>
                      <div className="text-sm text-slate-600">OLL Procurement Price: <strong>₹{p.oll_price_per_student}</strong> | Suggested School Price: <strong>₹{p.suggested_school_price}</strong> | Gross Diff: <strong className="text-emerald-700">₹{p.gross_difference_per_student}/student</strong></div>
                      <div className="text-xs text-slate-500">Inclusions: {p.inclusions.join(' · ')}</div>
                    </div>
                  ))}
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap gap-3">
                  {resources.brochure_url && (
                    <a href={resources.brochure_url} target="_blank" rel="noreferrer" className="px-4 py-2 rounded-lg bg-[#1E3A5F] text-white text-xs font-bold inline-flex items-center gap-1.5">
                      <FileText className="w-4 h-4" /> Future Skills Brochures &amp; Curriculum
                    </a>
                  )}
                  {resources.presentation_url && (
                    <a href={resources.presentation_url} target="_blank" rel="noreferrer" className="px-4 py-2 rounded-lg border border-slate-300 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4" /> School Presentations
                    </a>
                  )}
                </div>
              </div>
            )}

            {tab === 'academy' && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(data?.academy_modules || []).map((m) => {
                  const done = (partner.completed_modules || []).includes(m.id);
                  return (
                    <div key={m.id} className={`rounded-2xl border p-4 bg-white ${done ? 'border-emerald-300' : 'border-slate-200'}`}>
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-xs font-bold text-[#D63031]">Module {m.id}</span>
                        {done && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                      </div>
                      <h4 className="font-bold text-sm text-[#1E3A5F]">{m.title}</h4>
                      <p className="text-xs text-slate-600 mt-1 mb-3">{m.summary}</p>
                      {!done && (
                        <Button size="sm" variant="outline" onClick={() => handleCompleteModule(m.id)}>Mark Completed</Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <Dialog open={showAddSchool} onOpenChange={setShowAddSchool}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Future Skills School Lead</DialogTitle></DialogHeader>
          <form onSubmit={handleAddSchool} className="space-y-3">
            <Input required placeholder="School Name *" value={schoolForm.school_name} onChange={(e) => setSchoolForm({ ...schoolForm, school_name: e.target.value })} />
            <Input required placeholder="Contact Person Name *" value={schoolForm.contact_name} onChange={(e) => setSchoolForm({ ...schoolForm, contact_name: e.target.value })} />
            <Input required placeholder="Phone *" value={schoolForm.phone} onChange={(e) => setSchoolForm({ ...schoolForm, phone: e.target.value })} />
            <Input placeholder="City / Location *" required value={schoolForm.location} onChange={(e) => setSchoolForm({ ...schoolForm, location: e.target.value })} />
            <select
              value={schoolForm.segment}
              onChange={(e) => setSchoolForm({ ...schoolForm, segment: e.target.value })}
              className="w-full h-10 rounded-md border border-slate-200 px-3 text-sm bg-white"
            >
              <option value="fs_primary_1_5">Future Skills — Primary (Grades 1–5)</option>
              <option value="fs_secondary_6_8">Future Skills — Secondary (Grades 6–8)</option>
            </select>
            <Button type="submit" className="w-full bg-[#D63031] text-white">Add School Lead</Button>
          </form>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
