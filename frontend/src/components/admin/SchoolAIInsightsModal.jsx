import React, { useState, useEffect, useCallback } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Sparkles, RefreshCw, Globe, Building2, Users, ShieldAlert,
  BookOpen, Lightbulb, ExternalLink, Save, FileText, Plus,
  Trash2, CheckCircle2, AlertTriangle, Loader2, ChevronDown, ChevronUp
} from 'lucide-react';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';

const PEOPLE_GROUPS = [
  { key: 'trustee_director', label: 'Trustee / Director' },
  { key: 'principal', label: 'Principal' },
  { key: 'coordinator', label: 'Coordinator' },
  { key: 'computer_teacher', label: 'Computer / Robotics Teacher' },
];

const priorityBadgeClass = (priority) => {
  const p = String(priority || '').toLowerCase();
  if (p === 'high') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (p === 'medium') return 'bg-blue-100 text-blue-800 border-blue-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
};

export default function SchoolAIInsightsModal({
  school,
  onClose,
  API,
  getAuthHeaders,
  onSchoolUpdated,
  onUseInProposal,
}) {
  const apiBase = API || `${process.env.REACT_APP_BACKEND_URL}/api`;

  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savingToLead, setSavingToLead] = useState(false);

  const [insights, setInsights] = useState(null);
  const [fieldVisitsCount, setFieldVisitsCount] = useState(0);
  const [battlecards, setBattlecards] = useState([]);

  const [website, setWebsite] = useState('');
  const [vendorHint, setVendorHint] = useState('');
  const [useWebSearch, setUseWebSearch] = useState(true);

  const [showBattlecardEditor, setShowBattlecardEditor] = useState(false);
  const [savingBattlecard, setSavingBattlecard] = useState(false);
  const [newCard, setNewCard] = useState({
    vendor_name: '',
    category: 'Robotics & STEM',
    aliases: '',
    weaknesses: '',
    oll_counter_pitch: '',
  });

  const generateInsights = useCallback(async ({
    forceRefresh = false,
    siteOverride,
    vendorOverride,
    webSearchOverride,
  } = {}) => {
    if (!school?.id) return;
    setGenerating(true);
    try {
      const payload = {
        website: (siteOverride !== undefined ? siteOverride : website).trim(),
        existing_vendor_hint: (vendorOverride !== undefined ? vendorOverride : vendorHint).trim(),
        force_refresh: forceRefresh,
        use_web_search: webSearchOverride !== undefined ? webSearchOverride : useWebSearch,
      };
      const res = await fetchClient.post(
        `${apiBase}/schools/inquiry/${school.id}/ai-insights`,
        payload,
        { headers: getAuthHeaders(), timeout: 60000 }
      );
      const data = res.data?.ai_insights || null;
      setInsights(data);
      if (data?.school_profile?.website && !website) {
        setWebsite(data.school_profile.website);
      }
      if (data?.existing_vendor?.vendor_name && !vendorHint) {
        setVendorHint(data.existing_vendor.vendor_name);
      }
      if (forceRefresh) {
        toast.success('AI Insights refreshed');
      }
    } catch (err) {
      const msg = err?.response?.data?.detail || 'Failed to generate AI Insights';
      toast.error(typeof msg === 'string' ? msg : 'Failed to generate AI Insights');
    } finally {
      setGenerating(false);
    }
  }, [school?.id, apiBase, getAuthHeaders, website, vendorHint, useWebSearch]);

  useEffect(() => {
    if (!school?.id) return;
    let cancelled = false;

    const initialSite = school.website || '';
    setWebsite(initialSite);
    setVendorHint('');
    setInsights(null);
    setShowBattlecardEditor(false);

    const loadCached = async () => {
      setLoading(true);
      try {
        const res = await fetchClient.get(
          `${apiBase}/schools/inquiry/${school.id}/ai-insights`,
          { headers: getAuthHeaders() }
        );
        if (cancelled) return;
        const cached = res.data?.ai_insights || null;
        setInsights(cached);
        setFieldVisitsCount(res.data?.field_visits_count || 0);
        setBattlecards(res.data?.vendor_battlecards || []);

        if (cached?.school_profile?.website) {
          setWebsite(cached.school_profile.website);
        }
        if (cached?.existing_vendor?.vendor_name) {
          setVendorHint(cached.existing_vendor.vendor_name);
        }

        if (!cached) {
          setLoading(false);
          await generateInsights({
            forceRefresh: false,
            siteOverride: initialSite,
            vendorOverride: '',
            webSearchOverride: true,
          });
          return;
        }
      } catch (err) {
        if (!cancelled) {
          toast.error('Could not load saved AI Insights');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadCached();
    return () => {
      cancelled = true;
    };
  }, [school?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveBattlecard = async (e) => {
    e.preventDefault();
    if (!newCard.vendor_name.trim()) {
      toast.error('Vendor name is required');
      return;
    }
    setSavingBattlecard(true);
    try {
      const payload = {
        vendor_name: newCard.vendor_name.trim(),
        category: newCard.category.trim() || 'Robotics & STEM',
        aliases: newCard.aliases
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        weaknesses: newCard.weaknesses
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        oll_counter_pitch: newCard.oll_counter_pitch.trim(),
      };
      const res = await fetchClient.post(
        `${apiBase}/schools/vendor-battlecards`,
        payload,
        { headers: getAuthHeaders() }
      );
      const saved = res.data?.battlecard;
      if (saved) {
        setBattlecards((prev) => {
          const filtered = prev.filter((b) => b.id !== saved.id);
          return [saved, ...filtered];
        });
      }
      setNewCard({
        vendor_name: '',
        category: 'Robotics & STEM',
        aliases: '',
        weaknesses: '',
        oll_counter_pitch: '',
      });
      toast.success('Vendor battlecard saved');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to save battlecard');
    } finally {
      setSavingBattlecard(false);
    }
  };

  const handleDeleteBattlecard = async (cardId) => {
    try {
      await fetchClient.delete(
        `${apiBase}/schools/vendor-battlecards/${cardId}`,
        { headers: getAuthHeaders() }
      );
      setBattlecards((prev) => prev.filter((b) => b.id !== cardId));
      toast.success('Battlecard removed');
    } catch (err) {
      toast.error('Failed to delete battlecard');
    }
  };

  const handleSaveToLead = async () => {
    if (!school?.id || !insights) return;
    setSavingToLead(true);
    try {
      const profile = insights.school_profile || {};
      const people = insights.key_people || {};

      const existingContacts = Array.isArray(school.school_contacts)
        ? school.school_contacts.map((c) => ({ ...c }))
        : [];
      const seenKeys = new Set(
        existingContacts.map((c) => `${(c.name || '').trim().toLowerCase()}|${(c.role || '').trim().toLowerCase()}`)
      );

      let addedContacts = 0;
      for (const grp of PEOPLE_GROUPS) {
        const list = Array.isArray(people[grp.key]) ? people[grp.key] : [];
        for (const person of list) {
          const pName = (person?.name || '').trim();
          if (!pName || /^not (publicly )?found/i.test(pName) || pName.toLowerCase() === 'unknown') continue;
          const pRole = (person?.role || grp.label).trim();
          const dedupKey = `${pName.toLowerCase()}|${pRole.toLowerCase()}`;
          const nameOnlyMatch = existingContacts.some(
            (c) => (c.name || '').trim().toLowerCase() === pName.toLowerCase()
          );
          if (seenKeys.has(dedupKey) || nameOnlyMatch) continue;
          seenKeys.add(dedupKey);

          const rawContact = (person?.contact_if_public || '').trim();
          const emailMatch = rawContact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
          const digitsOnly = rawContact.replace(/\D/g, '');
          const phoneVal = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : '';

          existingContacts.push({
            name: pName,
            role: pRole,
            phone_number: phoneVal,
            country_code: '+91',
            email: emailMatch ? emailMatch[0] : '',
            is_primary: existingContacts.length === 0,
            notes: person?.background_history || '',
          });
          addedContacts += 1;
        }
      }

      const patchPayload = {};
      if (profile.board && (!school.board || school.board === 'Other')) {
        patchPayload.board = profile.board;
      }
      if (profile.student_count && !school.student_count) {
        patchPayload.student_count = String(profile.student_count);
      }
      const discoveredSite = (profile.website || website || '').trim();
      if (discoveredSite && discoveredSite !== (school.website || '')) {
        patchPayload.website = discoveredSite;
      }
      if (addedContacts > 0) {
        patchPayload.school_contacts = existingContacts;
      }

      if (Object.keys(patchPayload).length === 0) {
        toast.info('Lead already has all discovered profile info & contacts');
        setSavingToLead(false);
        return;
      }

      const res = await fetchClient.patch(
        `${apiBase}/schools/inquiry/${school.id}`,
        patchPayload,
        { headers: getAuthHeaders() }
      );
      toast.success(
        addedContacts > 0
          ? `Lead updated (+${addedContacts} contact${addedContacts > 1 ? 's' : ''})`
          : 'Discovered school details saved to lead'
      );
      if (onSchoolUpdated) {
        onSchoolUpdated(res.data?.inquiry || { ...school, ...patchPayload });
      }
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to save info to lead');
    } finally {
      setSavingToLead(false);
    }
  };

  if (!school) return null;

  const profile = insights?.school_profile || {};
  const keyPeople = insights?.key_people || {};
  const vendor = insights?.existing_vendor || {};
  const recs = Array.isArray(insights?.recommended_offerings) ? insights.recommended_offerings : [];
  const highlights = Array.isArray(insights?.public_highlights) ? insights.public_highlights : [];
  const strategy = Array.isArray(insights?.meeting_strategy) ? insights.meeting_strategy : [];
  const sources = Array.isArray(insights?.sources) ? insights.sources : [];

  return (
    <Dialog open={!!school} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col overflow-hidden p-0">
        {/* Header */}
        <DialogHeader className="px-6 pt-5 pb-3 border-b bg-gradient-to-r from-indigo-50 via-purple-50 to-white">
          <DialogTitle className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-lg font-bold text-slate-900 truncate">{school.school_name}</span>
                  {school.location && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                      {school.location}
                    </span>
                  )}
                  {fieldVisitsCount > 0 && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-teal-100 text-teal-700 font-medium">
                      {fieldVisitsCount} Field Visit{fieldVisitsCount > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500 flex-wrap">
                  <span>AI School Intelligence</span>
                  {insights && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-medium">
                      {insights.mode_label && !/gemini|groq|flash/i.test(insights.mode_label)
                        ? insights.mode_label
                        : 'Web + CRM Intelligence'}
                    </span>
                  )}
                  {insights?.generated_at && (
                    <span>Updated {new Date(insights.generated_at).toLocaleString()}</span>
                  )}
                </div>
              </div>
            </div>
          </DialogTitle>

          {/* Search & Refresh Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-3">
            <div className="md:col-span-4 relative">
              <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <Input
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="School website (optional, e.g. dps.edu.in)"
                className="pl-8 h-8 text-xs bg-white"
              />
            </div>
            <div className="md:col-span-4">
              <Input
                value={vendorHint}
                onChange={(e) => setVendorHint(e.target.value)}
                placeholder="Existing vendor hint (e.g. Robokidz, Tinkerly)"
                className="h-8 text-xs bg-white"
              />
            </div>
            <div className="md:col-span-4 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useWebSearch}
                  onChange={(e) => setUseWebSearch(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Public Web Search
              </label>
              <Button
                size="sm"
                onClick={() => generateInsights({ forceRefresh: true })}
                disabled={generating || loading}
                className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {generating ? (
                  <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Researching...</>
                ) : (
                  <><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh Insights</>
                )}
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 bg-slate-50/60">
          {(loading || (generating && !insights)) && (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mb-3" />
              <p className="text-sm font-semibold text-slate-800">
                Researching {school.school_name}...
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md">
                Checking public web records, school leadership pages, field visit notes, vendor battlecards, and OLL offerings.
              </p>
            </div>
          )}

          {!loading && insights && (
            <>
              {insights.notice && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{insights.notice}</span>
                </div>
              )}

              {/* 1. School Snapshot & History */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    School Profile & Public History
                    {profile.operational_status && (
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                        /active/i.test(profile.operational_status)
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        {profile.operational_status}
                      </span>
                    )}
                  </h3>
                  {profile.website && (
                    <a
                      href={profile.website.startsWith('http') ? profile.website : `https://${profile.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-indigo-600 hover:underline flex items-center gap-1"
                    >
                      <Globe className="w-3 h-3" />
                      {profile.website.replace(/^https?:\/\//, '')}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 mb-3">
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Board</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5">{profile.board || school.board || '—'}</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Student Count</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5">{profile.student_count || school.student_count || '—'}</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Grades</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5">{profile.grades_offered || '—'}</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Established</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5">{profile.established_year || '—'}</p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">UDISE / Affiliation</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5 truncate" title={profile.udise_code || profile.affiliation_no || ''}>
                      {profile.udise_code || profile.affiliation_no || '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Managing Trust / Society</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5 truncate" title={profile.managing_trust_or_society || ''}>
                      {profile.managing_trust_or_society || '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Est. Monthly Fee</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5 truncate" title={profile.fees_note || ''}>
                      {profile.fees_note || school.fee_range || '—'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Public Contact</p>
                    <p className="text-xs font-semibold text-slate-800 mt-0.5 truncate" title={[...(profile.phone_numbers || []), profile.email].filter(Boolean).join(', ')}>
                      {[...(profile.phone_numbers || []), profile.email].filter(Boolean)[0] || '—'}
                    </p>
                  </div>
                </div>

                {profile.address && (
                  <p className="text-xs text-slate-600 mb-2">
                    <span className="font-semibold text-slate-700">Address: </span>
                    {profile.address}
                  </p>
                )}

                {profile.summary_history && (
                  <p className="text-xs text-slate-700 leading-relaxed bg-indigo-50/40 rounded-lg p-3 border border-indigo-100">
                    {profile.summary_history}
                  </p>
                )}
              </div>

              {/* 2. Key Leadership & Contacts */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
                  <Users className="w-4 h-4 text-purple-600" />
                  Key Decision Makers & History
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {PEOPLE_GROUPS.map((grp) => {
                    const list = Array.isArray(keyPeople[grp.key]) ? keyPeople[grp.key] : [];
                    return (
                      <div key={grp.key} className="rounded-lg border border-slate-200 p-3 bg-slate-50/60">
                        <p className="text-xs font-bold text-slate-700 mb-2">{grp.label}</p>
                        {list.length === 0 ? (
                          <p className="text-xs text-slate-400 italic">No public data found yet</p>
                        ) : (
                          <div className="space-y-2">
                            {list.map((p, idx) => (
                              <div key={idx} className="bg-white rounded-md p-2.5 border border-slate-100 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-900">{p.name}</span>
                                  {p.role && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 font-medium">
                                      {p.role}
                                    </span>
                                  )}
                                </div>
                                {p.background_history && (
                                  <p className="text-slate-600 mt-1 leading-relaxed">{p.background_history}</p>
                                )}
                                <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-400">
                                  {p.contact_if_public && (
                                    <span className="text-slate-600 font-medium">Contact: {p.contact_if_public}</span>
                                  )}
                                  {p.source && <span>Source: {p.source}</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3. Existing Vendor & Weaknesses + Battlecard Manager */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                    Existing Vendor & Counter-Pitch
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowBattlecardEditor((v) => !v)}
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium flex items-center gap-1"
                  >
                    {showBattlecardEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    Vendor Battlecards ({battlecards.length})
                  </button>
                </div>

                <div className="rounded-lg border border-rose-100 bg-rose-50/40 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-700">Detected Vendor:</span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-white border border-rose-200 text-rose-800">
                      {vendor.vendor_name || 'None detected yet'}
                    </span>
                    {vendor.category && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                        {vendor.category}
                      </span>
                    )}
                    {vendor.confidence && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 capitalize">
                        Confidence: {vendor.confidence}
                      </span>
                    )}
                  </div>

                  {vendor.evidence && (
                    <p className="text-xs text-slate-600">
                      <span className="font-semibold text-slate-700">Evidence: </span>
                      {vendor.evidence}
                    </p>
                  )}

                  {Array.isArray(vendor.weaknesses) && vendor.weaknesses.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-rose-800 mb-1">Known Weaknesses / Gaps:</p>
                      <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-700">
                        {vendor.weaknesses.map((w, i) => <li key={i}>{w}</li>)}
                      </ul>
                    </div>
                  )}

                  {vendor.counter_pitch && (
                    <div className="bg-white rounded-md p-2.5 border border-emerald-200 text-xs">
                      <span className="font-bold text-emerald-700">OLL Counter-Pitch: </span>
                      <span className="text-slate-700">{vendor.counter_pitch}</span>
                    </div>
                  )}
                </div>

                {showBattlecardEditor && (
                  <div className="mt-3 pt-3 border-t border-slate-200 space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {battlecards.map((b) => (
                        <span
                          key={b.id}
                          className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700"
                        >
                          <span className="font-medium">{b.vendor_name}</span>
                          {!b.is_default && (
                            <button
                              type="button"
                              onClick={() => handleDeleteBattlecard(b.id)}
                              className="text-rose-500 hover:text-rose-700"
                              title="Delete battlecard"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>

                    <form onSubmit={handleSaveBattlecard} className="bg-slate-50 rounded-lg p-3 border border-slate-200 space-y-2">
                      <p className="text-xs font-bold text-slate-700">Add / Update Custom Vendor Battlecard</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          value={newCard.vendor_name}
                          onChange={(e) => setNewCard((p) => ({ ...p, vendor_name: e.target.value }))}
                          placeholder="Vendor name *"
                          className="h-8 text-xs bg-white"
                        />
                        <Input
                          value={newCard.category}
                          onChange={(e) => setNewCard((p) => ({ ...p, category: e.target.value }))}
                          placeholder="Category (e.g. Robotics & AI)"
                          className="h-8 text-xs bg-white"
                        />
                        <Input
                          value={newCard.aliases}
                          onChange={(e) => setNewCard((p) => ({ ...p, aliases: e.target.value }))}
                          placeholder="Aliases (comma-separated)"
                          className="h-8 text-xs bg-white"
                        />
                      </div>
                      <textarea
                        value={newCard.weaknesses}
                        onChange={(e) => setNewCard((p) => ({ ...p, weaknesses: e.target.value }))}
                        placeholder="Known weaknesses (one per line)"
                        rows={2}
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          value={newCard.oll_counter_pitch}
                          onChange={(e) => setNewCard((p) => ({ ...p, oll_counter_pitch: e.target.value }))}
                          placeholder="How OLL beats them (counter-pitch)"
                          className="h-8 text-xs bg-white flex-1"
                        />
                        <Button type="submit" size="sm" disabled={savingBattlecard} className="h-8 text-xs">
                          <Plus className="w-3.5 h-3.5 mr-1" />
                          {savingBattlecard ? 'Saving...' : 'Save Battlecard'}
                        </Button>
                      </div>
                    </form>
                  </div>
                )}
              </div>

              {/* 4. Recommended OLL Offerings */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
                  <BookOpen className="w-4 h-4 text-emerald-600" />
                  Recommended OLL Offerings ({recs.length})
                </h3>
                {recs.length === 0 ? (
                  <p className="text-xs text-slate-500">No offerings matched yet. Click Refresh Insights to re-analyze.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {recs.map((rec, idx) => (
                      <div key={rec.offering_id || idx} className="rounded-lg border border-slate-200 p-3 bg-emerald-50/20">
                        <div className="flex items-start justify-between gap-2 mb-1.5">
                          <div>
                            <p className="text-xs font-bold text-slate-900">{rec.title}</p>
                            {rec.category && (
                              <span className="text-[10px] text-slate-500 font-medium">{rec.category}</span>
                            )}
                          </div>
                          {rec.priority && (
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold capitalize ${priorityBadgeClass(rec.priority)}`}>
                              {rec.priority}
                            </span>
                          )}
                        </div>
                        {rec.why_it_fits && (
                          <p className="text-xs text-slate-700 mb-1.5">
                            <span className="font-semibold">Why it fits: </span>
                            {rec.why_it_fits}
                          </p>
                        )}
                        {rec.pitch_angle && (
                          <p className="text-xs text-emerald-800 bg-white rounded p-2 border border-emerald-100">
                            <span className="font-semibold">Pitch angle: </span>
                            {rec.pitch_angle}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Meeting Strategy & Public Highlights */}
              {(strategy.length > 0 || highlights.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {strategy.length > 0 && (
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
                        <Lightbulb className="w-4 h-4 text-amber-500" />
                        Meeting Strategy
                      </h3>
                      <ul className="space-y-1.5 text-xs text-slate-700">
                        {strategy.map((item, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {highlights.length > 0 && (
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
                        <Sparkles className="w-4 h-4 text-blue-600" />
                        Public Highlights
                      </h3>
                      <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700">
                        {highlights.map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* 6. Sources */}
              {sources.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-sm">
                  <p className="text-xs font-bold text-slate-700 mb-1.5">Sources Used</p>
                  <div className="flex flex-wrap gap-2">
                    {sources.map((src, i) => (
                      src.url ? (
                        <a
                          key={i}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-indigo-50 text-indigo-700 flex items-center gap-1 border border-slate-200"
                        >
                          <span className="max-w-[220px] truncate">{src.title || src.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ) : (
                        <span key={i} className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
                          {src.title}
                        </span>
                      )
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500">
            Cached in database — zero API tokens used on repeat opens.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveToLead}
              disabled={!insights || savingToLead}
              className="text-xs"
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              {savingToLead ? 'Saving...' : 'Save Info & Contacts to Lead'}
            </Button>
            {onUseInProposal && (
              <Button
                size="sm"
                onClick={() => onUseInProposal(school, recs)}
                disabled={!insights || recs.length === 0}
                className="text-xs bg-amber-500 hover:bg-amber-600 text-white"
              >
                <FileText className="w-3.5 h-3.5 mr-1.5" />
                Use Recommendations in Proposal
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onClose} className="text-xs">
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
