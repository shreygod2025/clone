import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit,
  Eye,
  FileText,
  Layers,
  Mail,
  RefreshCw,
  Send,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import fetchClient from '@/utils/fetchClient';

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
  onClose,
  API,
  getAuthHeaders,
  user,
  toast,
  onSent,
  onEditLead,
}) {
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [matchedIds, setMatchedIds] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activePreviewId, setActivePreviewId] = useState(null);

  const [previewBlobUrl, setPreviewBlobUrl] = useState('');
  const previewUrlRef = useRef('');
  const previewAbortRef = useRef(null);
  const previewBlobCacheRef = useRef(new Map());
  const [previewMeta, setPreviewMeta] = useState({ mode: 'fast', totalPages: 0 });
  const [loadingPdfPreview, setLoadingPdfPreview] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState('');

  const [activeLeftTab, setActiveLeftTab] = useState('offerings'); // 'offerings' | 'edit_pdf' | 'email'
  const [sending, setSending] = useState(false);

  // Editable in-PDF fields (replaces school name & date inside the brochure PDF pages)
  const [pdfSchoolName, setPdfSchoolName] = useState('');
  const [pdfDate, setPdfDate] = useState('');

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
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    previewBlobCacheRef.current.forEach((entry) => {
      if (entry?.url) URL.revokeObjectURL(entry.url);
    });
    previewBlobCacheRef.current.clear();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setPreviewBlobUrl('');
    setPreviewMeta({ mode: 'fast', totalPages: 0 });
  };

  useEffect(() => {
    return () => {
      if (previewAbortRef.current) {
        previewAbortRef.current.abort();
      }
      previewBlobCacheRef.current.forEach((entry) => {
        if (entry?.url) URL.revokeObjectURL(entry.url);
      });
      previewBlobCacheRef.current.clear();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const fetchPdfPreview = async (schoolObj, brochureId, nameVal, dateVal, mode = 'fast') => {
    if (!schoolObj?.id || !brochureId) return;
    const cacheKey = `${schoolObj.id}|${brochureId}|${(nameVal || '').trim()}|${(dateVal || '').trim()}|${mode}`;
    const cached = previewBlobCacheRef.current.get(cacheKey);
    if (cached?.url) {
      previewUrlRef.current = cached.url;
      setPreviewBlobUrl(cached.url);
      setPreviewMeta({ mode: cached.mode, totalPages: cached.totalPages });
      setPdfPreviewError('');
      setLoadingPdfPreview(false);
      return;
    }

    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
    }
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setLoadingPdfPreview(true);
    setPdfPreviewError('');
    try {
      const res = await fetchClient.post(
        `${API}/schools/${schoolObj.id}/brochures/${brochureId}/preview`,
        {
          school_name_override: nameVal,
          date_override: dateVal,
          preview_mode: mode,
        },
        {
          headers: getAuthHeaders(),
          responseType: 'blob',
          timeout: 120000,
          signal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      const totalPages = Number(res.headers?.['x-total-pages'] || res.headers?.['X-Total-Pages'] || 0);
      const actualMode = (res.headers?.['x-preview-mode'] || res.headers?.['X-Preview-Mode'] || mode).toLowerCase();
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const nextUrl = URL.createObjectURL(blob);
      previewBlobCacheRef.current.set(cacheKey, { url: nextUrl, mode: actualMode, totalPages });
      previewUrlRef.current = nextUrl;
      setPreviewBlobUrl(nextUrl);
      setPreviewMeta({ mode: actualMode, totalPages });
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      const msg =
        err?.response?.data?.detail ||
        'Failed to render PDF preview (make sure the PDF file is uploaded on the AWS server)';
      setPdfPreviewError(typeof msg === 'string' ? msg : 'Failed to render PDF preview');
    } finally {
      if (previewAbortRef.current === controller) {
        setLoadingPdfPreview(false);
      }
    }
  };

  const refreshEmailPreview = async (schoolObj, ids, toAddr, note, nameVal, dateVal) => {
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
          school_name_override: nameVal,
          date_override: dateVal,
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

    const initName = school.school_name || school.name || '';
    const initDate = formatOrdinalToday();
    const meEmail = user?.email || '';
    const initialTo = school.email && !school.email.endsWith('@school.oll') ? school.email : '';

    setPdfSchoolName(initName);
    setPdfDate(initDate);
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
          picked[0] ||
          null;
        setActivePreviewId(firstPreview);

        // Use server-bundled email preview to avoid an extra blocking round-trip before PDF preview
        const initPreview = res.data?.initial_email_preview;
        if (initPreview?.subject) setSubject(initPreview.subject);
        if (initPreview?.html) setBodyHtml(initPreview.html);

        const tasks = [];
        if (!initPreview?.html) {
          tasks.push(refreshEmailPreview(school, picked, initialTo, '', initName, initDate));
        }
        if (firstPreview) {
          tasks.push(fetchPdfPreview(school, firstPreview, initName, initDate, 'fast'));
        }
        await Promise.all(tasks);
      } catch (err) {
        toast?.error(err?.response?.data?.detail || 'Failed to load offering proposal PDFs');
      } finally {
        setLoadingCatalog(false);
      }
    };

    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, school?.id]);

  const visibleCatalog = useMemo(
    () => catalog.filter((b) => matchedIds.includes(b.id)),
    [catalog, matchedIds]
  );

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
      fetchPdfPreview(school, id, pdfSchoolName, pdfDate);
    }
    refreshEmailPreview(school, next, toEmail, customMessage, pdfSchoolName, pdfDate);
  };

  const handleSelectForPreview = (id) => {
    setActivePreviewId(id);
    fetchPdfPreview(school, id, pdfSchoolName, pdfDate, 'fast');
  };

  const handleApplyAndRefreshPreview = async (mode = 'fast') => {
    const safeMode = mode === 'full' ? 'full' : 'fast';
    const tasks = [refreshEmailPreview(school, selectedIds, toEmail, customMessage, pdfSchoolName, pdfDate)];
    if (activePreviewId) {
      tasks.push(fetchPdfPreview(school, activePreviewId, pdfSchoolName, pdfDate, safeMode));
    }
    await Promise.all(tasks);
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
          school_name_override: pdfSchoolName.trim(),
          date_override: pdfDate.trim(),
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
              <span>Generate &amp; Send Proposal — {pdfSchoolName || school.school_name}</span>
            </div>
            <div className="flex items-center gap-2 text-xs font-normal">
              {onEditLead && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onEditLead(school)}
                  className="h-7 text-xs border-slate-300 text-slate-700 hover:bg-slate-100"
                  data-testid="proposal-edit-lead-btn"
                >
                  <Edit className="w-3 h-3 mr-1" /> Edit Lead &amp; Pricing
                </Button>
              )}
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
          {/* Left Panel: Offering Selector + Edit PDF Fields + Mail Config */}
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
                <Edit className="w-3.5 h-3.5" />
                Edit PDF Text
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
                  ) : visibleCatalog.length === 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-2">
                      <p className="font-semibold">No offerings selected for this lead</p>
                      <p className="text-amber-800">
                        Only offerings selected when adding or editing this lead appear here. Select offerings on the lead first.
                      </p>
                      {onEditLead && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onEditLead(school)}
                          className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                          data-testid="proposal-empty-edit-lead-btn"
                        >
                          <Edit className="w-3 h-3 mr-1" /> Edit Lead &amp; Select Offerings
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-slate-500">
                        Showing only this lead&apos;s selected offering PDF(s). Click View on any row to preview &amp; edit the school name / date inside it.
                      </p>
                      {visibleCatalog.map((b) => {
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
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-[11px] text-amber-900">
                    Edits below replace the <strong>School Name</strong> and <strong>Proposal Date</strong> directly inside the offering PDF pages (no extra cover page is added).
                  </div>

                  <div className="space-y-3 p-3 rounded-lg border bg-slate-50/70">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        School Name (inside PDF)
                      </label>
                      <Input
                        value={pdfSchoolName}
                        onChange={(e) => setPdfSchoolName(e.target.value)}
                        placeholder="Enter school name to write inside the PDF"
                        className="h-9 text-xs bg-white"
                        data-testid="proposal-pdf-school-name"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Proposal Date (inside PDF)
                      </label>
                      <Input
                        value={pdfDate}
                        onChange={(e) => setPdfDate(e.target.value)}
                        placeholder="e.g. 5th December 2026"
                        className="h-9 text-xs bg-white"
                        data-testid="proposal-pdf-date"
                      />
                    </div>
                  </div>

                  <Button
                    type="button"
                    onClick={() => handleApplyAndRefreshPreview(previewMeta.mode)}
                    disabled={loadingPdfPreview || !activePreviewId}
                    className="w-full bg-amber-500 hover:bg-amber-600 text-white"
                    size="sm"
                    data-testid="proposal-refresh-preview-btn"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loadingPdfPreview ? 'animate-spin' : ''}`} />
                    Update PDF &amp; Refresh Live Preview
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
                      onBlur={() => refreshEmailPreview(school, selectedIds, toEmail, customMessage, pdfSchoolName, pdfDate)}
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
                {previewMeta.mode === 'fast' && previewMeta.totalPages > 3 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium shrink-0">
                    Fast Preview · Full {previewMeta.totalPages}p sent on Mail
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {previewMeta.mode === 'fast' && previewMeta.totalPages > 3 && activePreviewId && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fetchPdfPreview(school, activePreviewId, pdfSchoolName, pdfDate, 'full')}
                    disabled={loadingPdfPreview}
                    className="h-7 text-xs border-amber-300 text-amber-800 hover:bg-amber-50"
                  >
                    Load All {previewMeta.totalPages} Pages
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleApplyAndRefreshPreview(previewMeta.mode)}
                  disabled={loadingPdfPreview || !activePreviewId}
                  className="h-7 text-xs shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 mr-1 ${loadingPdfPreview ? 'animate-spin' : ''}`} />
                  Refresh Preview
                </Button>
              </div>
            </div>

            <div className="flex-1 min-h-0 p-3 relative">
              {loadingPdfPreview ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2 bg-white rounded-lg border">
                  <RefreshCw className="w-6 h-6 animate-spin text-amber-600" />
                  <p className="text-xs font-medium">Rendering PDF from AWS server…</p>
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

        {/* Footer: Cancel + Send Mail ONLY */}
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
