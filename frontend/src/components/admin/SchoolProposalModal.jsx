import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DollarSign,
  Eye,
  FileText,
  Layers,
  Mail,
  Plus,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import fetchClient from '@/utils/fetchClient';

const GRADES_OPTIONS = ['Jr. Kg', 'Sr. Kg', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

function formatOrdinalToday() {
  const now = new Date();
  const day = now.getDate();
  const mod100 = day % 100;
  let suffix = 'th';
  if (mod100 < 11 || mod100 > 13) {
    if (day % 10 === 1) suffix = 'st';
    else if (day % 10 === 2) suffix = 'nd';
    else if (day % 10 === 3) suffix = 'rd';
  }
  const month = now.toLocaleString('en-US', { month: 'long' });
  return `${day}${suffix} ${month} ${now.getFullYear()}`;
}

export default function SchoolProposalModal({
  open,
  school,
  initialData,
  onClose,
  API,
  getAuthHeaders,
  user,
  toast,
  onSent,
}) {
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [matchedIds, setMatchedIds] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activePreviewId, setActivePreviewId] = useState(null);

  const [previewBlobUrl, setPreviewBlobUrl] = useState('');
  const previewUrlRef = useRef('');
  const [loadingPdfPreview, setLoadingPdfPreview] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState('');

  const [activeLeftTab, setActiveLeftTab] = useState('offerings'); // 'offerings' | 'edit_pdf' | 'email'
  const [sending, setSending] = useState(false);

  // Editable PDF & Proposal state
  const [pdfForm, setPdfForm] = useState({
    school_name: '',
    date: '',
    contact_name: '',
    contact_email: '',
    contact_phone: '',
    include_custom_sheet: true,
    custom_title: '',
    grades_from: 'Jr. Kg',
    grades_to: '10th',
    training_type: 'both',
    program_type: 'lab_setup',
    lab_kit_count: 30,
    kit_ratio: '1:2',
    book_type: 'individual',
    model: 'compulsory',
    pricing_type: 'per_student',
    fixed_price: '',
    min_students: 800,
    grade_pricing: [{ grade: '', students: '', price_per_student: '' }],
    notes: '',
  });

  // Editable Email state
  const [toEmail, setToEmail] = useState('');
  const [additionalTo, setAdditionalTo] = useState('');
  const [ccEmails, setCcEmails] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [subject, setSubject] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [editingBody, setEditingBody] = useState(false);
  const [loadingEmailPreview, setLoadingEmailPreview] = useState(false);

  const revokePreviewUrl = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setPreviewBlobUrl('');
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const buildProposalPayload = (form) => ({
    school_name: form.school_name,
    date: form.date,
    contact_name: form.contact_name,
    contact_email: form.contact_email,
    contact_phone: form.contact_phone,
    include_custom_sheet: form.include_custom_sheet,
    custom_title: form.custom_title,
    grades_from: form.grades_from,
    grades_to: form.grades_to,
    training_type: form.training_type,
    program_type: form.program_type,
    lab_kit_count: Number(form.lab_kit_count) || 30,
    kit_ratio: form.kit_ratio || '1:2',
    book_type: form.book_type || 'individual',
    model: form.model || 'compulsory',
    pricing_type: form.pricing_type || 'per_student',
    fixed_price: form.fixed_price,
    min_students: Number(form.min_students) || 800,
    grade_pricing: form.grade_pricing || [],
    notes: form.notes || '',
  });

  const fetchPdfPreview = async (schoolObj, brochureId, formSnapshot) => {
    if (!schoolObj?.id || !brochureId) return;
    setLoadingPdfPreview(true);
    setPdfPreviewError('');
    try {
      const res = await fetchClient.post(
        `${API}/schools/${schoolObj.id}/brochures/${brochureId}/preview`,
        {
          school_name_override: formSnapshot.school_name,
          date_override: formSnapshot.date,
          proposal_details: buildProposalPayload(formSnapshot),
        },
        {
          headers: getAuthHeaders(),
          responseType: 'blob',
          timeout: 120000,
        }
      );
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const nextUrl = URL.createObjectURL(blob);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = nextUrl;
      setPreviewBlobUrl(nextUrl);
    } catch (err) {
      const msg = err?.response?.data?.detail || 'Failed to render PDF preview (make sure the PDF file is uploaded on the AWS server)';
      setPdfPreviewError(typeof msg === 'string' ? msg : 'Failed to render PDF preview');
    } finally {
      setLoadingPdfPreview(false);
    }
  };

  const refreshEmailPreview = async (schoolObj, ids, toAddr, note, formSnapshot) => {
    if (!schoolObj?.id) return;
    setLoadingEmailPreview(true);
    try {
      const res = await fetchClient.post(
        `${API}/schools/${schoolObj.id}/send-brochure-email`,
        {
          preview: true,
          brochure_ids: ids,
          to_email: toAddr || schoolObj.email || '',
          custom_message: note,
          school_name_override: formSnapshot.school_name,
          date_override: formSnapshot.date,
          proposal_details: buildProposalPayload(formSnapshot),
        },
        { headers: getAuthHeaders() }
      );
      if (res.data?.subject) setSubject(res.data.subject);
      if (res.data?.html) setBodyHtml(res.data.html);
    } catch (err) {
      console.warn('Email preview failed', err);
    } finally {
      setLoadingEmailPreview(false);
    }
  };

  // Initialize state when modal opens
  useEffect(() => {
    if (!open || !school?.id) {
      revokePreviewUrl();
      setCatalog([]);
      setMatchedIds([]);
      setSelectedIds([]);
      setActivePreviewId(null);
      setPdfPreviewError('');
      return;
    }

    const srcData = initialData || school.proposal_data || school.onboarding_data || {};
    const gpRaw = Array.isArray(srcData.grade_pricing) && srcData.grade_pricing.length > 0
      ? srcData.grade_pricing.map((g) => ({
          grade: g.grade || '',
          students: g.students || '',
          price_per_student: g.price_per_student || g.price || '',
        }))
      : [{ grade: '', students: '', price_per_student: '' }];

    const initialForm = {
      school_name: school.school_name || school.name || '',
      date: formatOrdinalToday(),
      contact_name: school.contact_name || '',
      contact_email: (school.email && !school.email.endsWith('@school.oll')) ? school.email : '',
      contact_phone: school.phone || '',
      include_custom_sheet: true,
      custom_title: '',
      grades_from: srcData.grades_from || 'Jr. Kg',
      grades_to: srcData.grades_to || '10th',
      training_type: srcData.training_type || 'both',
      program_type: srcData.program_type || srcData.kit_type || 'lab_setup',
      lab_kit_count: srcData.lab_kit_count || 30,
      kit_ratio: srcData.kit_ratio || '1:2',
      book_type: srcData.book_type === 'no_books' ? 'shared' : (srcData.book_type || 'individual'),
      model: srcData.model || 'compulsory',
      pricing_type: srcData.pricing_type || 'per_student',
      fixed_price: srcData.fixed_price || '',
      min_students: srcData.min_students || 800,
      grade_pricing: gpRaw,
      notes: srcData.notes || school.notes || '',
    };

    const meEmail = user?.email || '';
    const initialTo = (school.email && !school.email.endsWith('@school.oll')) ? school.email : '';

    setPdfForm(initialForm);
    setToEmail(initialTo);
    setAdditionalTo('');
    setCcEmails(meEmail);
    setReplyTo(meEmail);
    setSubject('');
    setCustomMessage('');
    setBodyHtml('');
    setEditingBody(false);
    setActiveLeftTab('offerings');

    const loadAll = async () => {
      setLoadingCatalog(true);
      try {
        const res = await fetchClient.get(`${API}/schools/${school.id}/brochures/resolve`, {
          headers: getAuthHeaders(),
        });
        const list = res.data?.brochures || [];
        const matched = res.data?.matched_brochure_ids || [];
        setCatalog(list);
        setMatchedIds(matched);

        const availableIds = new Set(list.filter((b) => b.available).map((b) => b.id));
        const initialSelected = matched.filter((id) => availableIds.has(id));
        const picked = initialSelected.length > 0 ? initialSelected : matched;
        setSelectedIds(picked);

        const firstPreview =
          picked.find((id) => availableIds.has(id)) ||
          list.find((b) => b.available)?.id ||
          picked[0] ||
          list[0]?.id ||
          null;
        setActivePreviewId(firstPreview);

        await refreshEmailPreview(school, picked, initialTo, '', initialForm);
        if (firstPreview) {
          await fetchPdfPreview(school, firstPreview, initialForm);
        }
      } catch (err) {
        toast?.error(err?.response?.data?.detail || 'Failed to load offering proposal PDFs');
      } finally {
        setLoadingCatalog(false);
      }
    };

    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, school?.id]);

  const selectedBrochures = useMemo(
    () => catalog.filter((b) => selectedIds.includes(b.id)),
    [catalog, selectedIds]
  );

  const totalSizeMb = useMemo(
    () => selectedBrochures.reduce((sum, b) => sum + (Number(b.size_mb) || 0), 0),
    [selectedBrochures]
  );

  const usesAwsLinkDelivery = totalSizeMb > 22;

  const activeBrochure = useMemo(
    () => catalog.find((b) => b.id === activePreviewId) || null,
    [catalog, activePreviewId]
  );

  const toggleBrochure = (id) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id];
    setSelectedIds(next);
    if (!selectedIds.includes(id)) {
      setActivePreviewId(id);
      fetchPdfPreview(school, id, pdfForm);
    }
    refreshEmailPreview(school, next, toEmail, customMessage, pdfForm);
  };

  const handleSelectForPreview = (id) => {
    setActivePreviewId(id);
    fetchPdfPreview(school, id, pdfForm);
  };

  const handleApplyAndRefreshPreview = async () => {
    await refreshEmailPreview(school, selectedIds, toEmail, customMessage, pdfForm);
    if (activePreviewId) {
      await fetchPdfPreview(school, activePreviewId, pdfForm);
    }
  };

  const handleSendMail = async () => {
    if (!toEmail || toEmail.endsWith('@school.oll') || !toEmail.includes('@')) {
      toast?.error('Please enter a valid recipient email address');
      setActiveLeftTab('email');
      return;
    }
    if (selectedIds.length === 0) {
      toast?.error('Please select at least one offering PDF to send');
      setActiveLeftTab('offerings');
      return;
    }

    setSending(true);
    try {
      const parseEmails = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);
      const res = await fetchClient.post(
        `${API}/schools/${school.id}/send-brochure-email`,
        {
          brochure_ids: selectedIds,
          to_email: toEmail.trim(),
          additional_to: parseEmails(additionalTo),
          cc: parseEmails(ccEmails),
          reply_to: replyTo.trim() || undefined,
          subject_override: subject.trim() || undefined,
          body_override: bodyHtml.trim() || undefined,
          custom_message: customMessage.trim() || undefined,
          school_name_override: pdfForm.school_name.trim(),
          date_override: pdfForm.date.trim(),
          proposal_details: buildProposalPayload(pdfForm),
          save_proposal_data: true,
        },
        { headers: getAuthHeaders(), timeout: 120000 }
      );
      toast?.success(res.data?.message || `Proposal sent to ${toEmail}!`);
      if (onSent) onSent();
      onClose();
    } catch (err) {
      toast?.error(err?.response?.data?.detail || 'Failed to send proposal email');
    } finally {
      setSending(false);
    }
  };

  if (!open || !school) return null;

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) onClose(); }}>
      <DialogContent className="max-w-7xl w-[95vw] h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 py-4 border-b bg-slate-50 shrink-0">
          <DialogTitle className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-amber-600" />
              <span>Generate &amp; Send Proposal — {pdfForm.school_name || school.school_name}</span>
            </div>
            <div className="flex items-center gap-2 text-xs font-normal">
              <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-medium">
                {selectedIds.length} PDF{selectedIds.length === 1 ? '' : 's'} selected · {totalSizeMb.toFixed(1)} MB
              </span>
              <span
                className={`px-2.5 py-1 rounded-full font-medium ${
                  usesAwsLinkDelivery
                    ? 'bg-indigo-100 text-indigo-800'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {usesAwsLinkDelivery ? 'AWS Server Link (>22 MB)' : 'Direct PDF Attachment'}
              </span>
            </div>
          </DialogTitle>
        </DialogHeader>

        {/* Main Two-Column Workspace */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Panel: Offering Selector + Full PDF Editor + Email Config */}
          <div className="lg:col-span-5 border-r flex flex-col min-h-0 bg-white">
            {/* Section Tabs */}
            <div className="grid grid-cols-3 border-b bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setActiveLeftTab('offerings')}
                className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                  activeLeftTab === 'offerings'
                    ? 'border-amber-500 text-amber-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
                data-testid="proposal-tab-offerings"
              >
                <Layers className="w-3.5 h-3.5" />
                Offerings ({selectedIds.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveLeftTab('edit_pdf')}
                className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                  activeLeftTab === 'edit_pdf'
                    ? 'border-amber-500 text-amber-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
                data-testid="proposal-tab-edit-pdf"
              >
                <DollarSign className="w-3.5 h-3.5" />
                Edit PDF &amp; Pricing
              </button>
              <button
                type="button"
                onClick={() => setActiveLeftTab('email')}
                className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                  activeLeftTab === 'email'
                    ? 'border-amber-500 text-amber-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
                data-testid="proposal-tab-email"
              >
                <Mail className="w-3.5 h-3.5" />
                Mail Details
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {activeLeftTab === 'offerings' && (
                <>
                  {school.selected_offerings?.length > 0 && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs">
                      <span className="font-semibold text-emerald-900">CRM Selected Offerings: </span>
                      <span className="text-emerald-800">{school.selected_offerings.join(', ')}</span>
                    </div>
                  )}

                  {loadingCatalog ? (
                    <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin" /> Loading offering PDFs from AWS server…
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-slate-500">
                        Check the proposal PDFs to mail. Click any row&apos;s Preview button to view &amp; edit it live.
                      </p>
                      {catalog.map((b) => {
                        const checked = selectedIds.includes(b.id);
                        const isMatched = matchedIds.includes(b.id);
                        const isActivePreview = activePreviewId === b.id;
                        return (
                          <div
                            key={b.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-all ${
                              isActivePreview
                                ? 'border-amber-500 bg-amber-50/60 ring-1 ring-amber-300'
                                : checked
                                ? 'border-emerald-400 bg-emerald-50/30'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <label className="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!b.available}
                                onChange={() => toggleBrochure(b.id)}
                                className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-slate-800 leading-snug break-words">
                                  {b.label}
                                </div>
                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                  {isMatched && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                                      CRM Matched
                                    </span>
                                  )}
                                  {b.available ? (
                                    <span className="text-[10px] text-slate-500">
                                      {b.size_mb ? `${b.size_mb} MB` : 'Ready'}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-red-600 font-medium">
                                      Not on AWS server yet
                                    </span>
                                  )}
                                </div>
                              </div>
                            </label>
                            <button
                              type="button"
                              onClick={() => handleSelectForPreview(b.id)}
                              disabled={!b.available}
                              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                                isActivePreview
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-800'
                              }`}
                            >
                              <Eye className="w-3 h-3" />
                              {isActivePreview ? 'Viewing' : 'View'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {activeLeftTab === 'edit_pdf' && (
                <div className="space-y-4 text-xs">
                  {/* Cover Sheet Toggle */}
                  <label className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-200 bg-amber-50/70 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfForm.include_custom_sheet}
                      onChange={(e) => setPdfForm((p) => ({ ...p, include_custom_sheet: e.target.checked }))}
                      className="mt-0.5 rounded border-amber-400 text-amber-600"
                    />
                    <div>
                      <div className="font-semibold text-amber-900">
                        Include Editable Program &amp; Fee Sheet (Page 1)
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        Embeds your edited School Name, Date, Email, Grade Details &amp; Pricing directly as Page 1 of every selected PDF.
                      </div>
                    </div>
                  </label>

                  {/* School & Contact Info */}
                  <div className="space-y-2.5 p-3 rounded-lg border bg-slate-50/70">
                    <h4 className="font-semibold text-slate-800 text-xs">School, Date &amp; Contact</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">School Name (stamped in PDF)</label>
                        <Input
                          value={pdfForm.school_name}
                          onChange={(e) => setPdfForm((p) => ({ ...p, school_name: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Proposal Date</label>
                        <Input
                          value={pdfForm.date}
                          onChange={(e) => setPdfForm((p) => ({ ...p, date: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Contact Person</label>
                        <Input
                          value={pdfForm.contact_name}
                          onChange={(e) => setPdfForm((p) => ({ ...p, contact_name: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Contact Email (shown in PDF)</label>
                        <Input
                          value={pdfForm.contact_email}
                          onChange={(e) => setPdfForm((p) => ({ ...p, contact_email: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Contact Phone</label>
                        <Input
                          value={pdfForm.contact_phone}
                          onChange={(e) => setPdfForm((p) => ({ ...p, contact_phone: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">Custom Proposal Title (optional)</label>
                        <Input
                          value={pdfForm.custom_title}
                          onChange={(e) => setPdfForm((p) => ({ ...p, custom_title: e.target.value }))}
                          placeholder={activeBrochure?.label || 'Uses selected offering title'}
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Grades & Program Configuration */}
                  <div className="space-y-2.5 p-3 rounded-lg border bg-slate-50/70">
                    <h4 className="font-semibold text-slate-800 text-xs">Grades &amp; Program Setup</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Grades From</label>
                        <select
                          value={pdfForm.grades_from}
                          onChange={(e) => setPdfForm((p) => ({ ...p, grades_from: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          {GRADES_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Grades To</label>
                        <select
                          value={pdfForm.grades_to}
                          onChange={(e) => setPdfForm((p) => ({ ...p, grades_to: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          {GRADES_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Training Type</label>
                        <select
                          value={pdfForm.training_type}
                          onChange={(e) => setPdfForm((p) => ({ ...p, training_type: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          <option value="both">Both (Teacher + Student)</option>
                          <option value="teacher_training">Teacher Training</option>
                          <option value="student_training">Student Training</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Model</label>
                        <select
                          value={pdfForm.model}
                          onChange={(e) => setPdfForm((p) => ({ ...p, model: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          <option value="compulsory">Compulsory</option>
                          <option value="optional">Optional</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Program Delivery</label>
                        <select
                          value={pdfForm.program_type}
                          onChange={(e) => setPdfForm((p) => ({ ...p, program_type: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          <option value="lab_setup">Lab Setup</option>
                          <option value="per_student">Per Student Kit</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Book Type</label>
                        <select
                          value={pdfForm.book_type}
                          onChange={(e) => setPdfForm((p) => ({ ...p, book_type: e.target.value }))}
                          className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                        >
                          <option value="individual">Individual Books</option>
                          <option value="shared">Shared / No Books</option>
                        </select>
                      </div>
                      {pdfForm.program_type === 'lab_setup' && (
                        <>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">No. of Lab Kits</label>
                            <Input
                              type="number"
                              value={pdfForm.lab_kit_count}
                              onChange={(e) => setPdfForm((p) => ({ ...p, lab_kit_count: e.target.value }))}
                              className="h-8 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">Kit Ratio</label>
                            <select
                              value={pdfForm.kit_ratio}
                              onChange={(e) => setPdfForm((p) => ({ ...p, kit_ratio: e.target.value }))}
                              className="w-full h-8 text-xs border border-slate-200 rounded-md px-2 bg-white"
                            >
                              <option value="1:1">1:1</option>
                              <option value="1:2">1:2</option>
                              <option value="1:3">1:3</option>
                            </select>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Fees & Grade Pricing */}
                  <div className="space-y-2.5 p-3 rounded-lg border border-emerald-200 bg-emerald-50/40">
                    <h4 className="font-semibold text-emerald-900 text-xs">Pricing &amp; Grade Fees</h4>
                    <div className="flex gap-4">
                      {[
                        { v: 'per_student', l: 'Per Student' },
                        { v: 'fixed', l: 'Fixed Price' },
                        { v: 'both', l: 'Both' },
                      ].map((opt) => (
                        <label key={opt.v} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="proposal_pricing_type"
                            value={opt.v}
                            checked={pdfForm.pricing_type === opt.v}
                            onChange={(e) => setPdfForm((p) => ({ ...p, pricing_type: e.target.value }))}
                          />
                          <span>{opt.l}</span>
                        </label>
                      ))}
                    </div>

                    {(pdfForm.pricing_type === 'fixed' || pdfForm.pricing_type === 'both') && (
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Fixed Annual Fee (₹)</label>
                        <Input
                          type="number"
                          value={pdfForm.fixed_price}
                          onChange={(e) => setPdfForm((p) => ({ ...p, fixed_price: e.target.value }))}
                          placeholder="e.g. 250000"
                          className="h-8 text-xs bg-white"
                        />
                      </div>
                    )}

                    {(pdfForm.pricing_type === 'per_student' || pdfForm.pricing_type === 'both') && (
                      <div className="space-y-2">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Minimum Students</label>
                          <Input
                            type="number"
                            value={pdfForm.min_students}
                            onChange={(e) => setPdfForm((p) => ({ ...p, min_students: e.target.value }))}
                            className="h-8 text-xs bg-white"
                          />
                        </div>
                        <div className="bg-white rounded border border-emerald-200 overflow-hidden">
                          <div className="grid grid-cols-12 gap-1.5 px-2 py-1.5 bg-emerald-100/80 text-[10px] font-semibold text-emerald-900">
                            <div className="col-span-5">Grade (e.g. 1-5)</div>
                            <div className="col-span-3">Students</div>
                            <div className="col-span-3">₹/Student</div>
                            <div className="col-span-1"></div>
                          </div>
                          {pdfForm.grade_pricing.map((gp, idx) => (
                            <div key={idx} className="grid grid-cols-12 gap-1.5 p-1.5 border-t items-center">
                              <Input
                                value={gp.grade}
                                onChange={(e) => {
                                  const next = [...pdfForm.grade_pricing];
                                  next[idx] = { ...next[idx], grade: e.target.value };
                                  setPdfForm((p) => ({ ...p, grade_pricing: next }));
                                }}
                                placeholder="1-5"
                                className="col-span-5 h-7 text-xs"
                              />
                              <Input
                                type="number"
                                value={gp.students || ''}
                                onChange={(e) => {
                                  const next = [...pdfForm.grade_pricing];
                                  next[idx] = { ...next[idx], students: e.target.value };
                                  setPdfForm((p) => ({ ...p, grade_pricing: next }));
                                }}
                                placeholder="Qty"
                                className="col-span-3 h-7 text-xs"
                              />
                              <Input
                                type="number"
                                value={gp.price_per_student}
                                onChange={(e) => {
                                  const next = [...pdfForm.grade_pricing];
                                  next[idx] = { ...next[idx], price_per_student: e.target.value };
                                  setPdfForm((p) => ({ ...p, grade_pricing: next }));
                                }}
                                placeholder="₹"
                                className="col-span-3 h-7 text-xs"
                              />
                              <div className="col-span-1 text-center">
                                {pdfForm.grade_pricing.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setPdfForm((p) => ({
                                      ...p,
                                      grade_pricing: p.grade_pricing.filter((_, i) => i !== idx),
                                    }))}
                                    className="text-red-500 hover:text-red-700"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                          <div className="p-1.5 border-t">
                            <button
                              type="button"
                              onClick={() => setPdfForm((p) => ({
                                ...p,
                                grade_pricing: [...p.grade_pricing, { grade: '', students: '', price_per_student: '' }],
                              }))}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-900"
                            >
                              <Plus className="w-3 h-3" /> Add Grade Row
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Special Notes / Terms (shown in PDF)</label>
                      <Textarea
                        value={pdfForm.notes}
                        onChange={(e) => setPdfForm((p) => ({ ...p, notes: e.target.value }))}
                        placeholder="Add custom pricing notes, deliverables, or payment terms..."
                        className="h-16 text-xs bg-white"
                      />
                    </div>
                  </div>

                  <Button
                    type="button"
                    onClick={handleApplyAndRefreshPreview}
                    disabled={loadingPdfPreview || !activePreviewId}
                    className="w-full bg-amber-500 hover:bg-amber-600 text-white"
                    size="sm"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loadingPdfPreview ? 'animate-spin' : ''}`} />
                    Apply Edits &amp; Refresh Live PDF Preview
                  </Button>
                </div>
              )}

              {activeLeftTab === 'email' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">To Email *</label>
                    <Input
                      type="email"
                      value={toEmail}
                      onChange={(e) => setToEmail(e.target.value)}
                      placeholder="principal@school.com"
                      className="h-8 text-xs"
                      data-testid="proposal-email-to"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Additional Recipients (comma-separated)</label>
                    <Input
                      value={additionalTo}
                      onChange={(e) => setAdditionalTo(e.target.value)}
                      placeholder="coordinator@school.com, director@school.com"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">CC</label>
                      <Input
                        value={ccEmails}
                        onChange={(e) => setCcEmails(e.target.value)}
                        placeholder="me@oll.co"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Reply-To</label>
                      <Input
                        value={replyTo}
                        onChange={(e) => setReplyTo(e.target.value)}
                        placeholder="info@oll.co"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject</label>
                    <Input
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder={loadingEmailPreview ? 'Generating subject…' : 'Email subject'}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Personal Message (optional)</label>
                    <Textarea
                      value={customMessage}
                      onChange={(e) => setCustomMessage(e.target.value)}
                      onBlur={() => refreshEmailPreview(school, selectedIds, toEmail, customMessage, pdfForm)}
                      placeholder="Add a personalized note for the school..."
                      className="h-16 text-xs"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-medium text-slate-700">Email Body</label>
                      <button
                        type="button"
                        onClick={() => setEditingBody((v) => !v)}
                        className="text-[11px] text-blue-600 hover:underline"
                      >
                        {editingBody ? 'Visual Preview' : 'Edit HTML'}
                      </button>
                    </div>
                    {editingBody ? (
                      <Textarea
                        value={bodyHtml}
                        onChange={(e) => setBodyHtml(e.target.value)}
                        className="h-44 text-[11px] font-mono"
                      />
                    ) : (
                      <div
                        className="border rounded-lg h-44 overflow-y-auto p-2.5 bg-slate-50 text-xs"
                        dangerouslySetInnerHTML={{
                          __html: bodyHtml || '<p class="text-slate-400">Email preview will load shortly…</p>',
                        }}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Live Inline PDF Preview */}
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-slate-100">
            <div className="px-4 py-2.5 border-b bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800 truncate">
                  Live PDF Preview: {activeBrochure?.label || 'Select an offering PDF'}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleApplyAndRefreshPreview}
                disabled={loadingPdfPreview || !activePreviewId}
                className="h-7 text-xs shrink-0"
              >
                <RefreshCw className={`w-3 h-3 mr-1 ${loadingPdfPreview ? 'animate-spin' : ''}`} />
                Refresh Preview
              </Button>
            </div>

            <div className="flex-1 min-h-0 p-3 relative">
              {loadingPdfPreview ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2 bg-white rounded-lg border">
                  <RefreshCw className="w-6 h-6 animate-spin text-amber-600" />
                  <p className="text-xs font-medium">Rendering editable proposal PDF from AWS server…</p>
                </div>
              ) : pdfPreviewError ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 bg-white rounded-lg border text-slate-600 gap-2">
                  <AlertCircle className="w-7 h-7 text-amber-500" />
                  <p className="text-sm font-semibold text-slate-800">Preview Unavailable</p>
                  <p className="text-xs max-w-md">{pdfPreviewError}</p>
                </div>
              ) : previewBlobUrl ? (
                <iframe
                  src={`${previewBlobUrl}#toolbar=0&navpanes=0`}
                  title="Proposal PDF Live Preview"
                  className="w-full h-full rounded-lg border bg-white shadow-sm"
                />
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400 bg-white rounded-lg border">
                  Select an offering PDF on the left to preview it here.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer: Cancel + Send Mail ONLY (no download) */}
        <div className="px-6 py-3.5 border-t bg-slate-50 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="text-xs text-slate-600 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Sending <strong>{selectedIds.length}</strong> customized PDF{selectedIds.length === 1 ? '' : 's'} to{' '}
              <strong>{toEmail || 'recipient (set in Mail Details)'}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSendMail}
              disabled={sending || selectedIds.length === 0}
              className="bg-blue-600 hover:bg-blue-700 text-white px-5"
              data-testid="proposal-send-mail-btn"
            >
              {sending ? (
                <><RefreshCw className="w-4 h-4 mr-1.5 animate-spin" /> Sending Mail…</>
              ) : (
                <><Send className="w-4 h-4 mr-1.5" /> Send Mail</>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
