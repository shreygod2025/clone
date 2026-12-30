import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AdminLayout } from './AdminDashboard';
import LinkLmsSchoolModal from './LinkLmsSchoolModal';
import { useAuth } from '../../context/AuthContext';
import { Search, Eye, Building2, Phone, MapPin, Plus, MessageSquare, Calendar, Archive, CalendarClock, CalendarDays, CheckCircle2, CheckCircle, Video, Users, User, Mail, Layers, DollarSign, UserPlus, Send, Clock, Edit, Save, RefreshCw, RefreshCcw, X, Upload, Download, FileSpreadsheet, AlertCircle, Gift, FileText, Receipt, Paperclip, History, Ticket, FileCheck, ChevronDown, ChevronUp, Mic, MicOff, Play, Pause, Trash2, Package, ExternalLink, CreditCard, BarChart3, FileSignature, GraduationCap, Link, Sparkles } from 'lucide-react';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Textarea } from '../../components/ui/textarea';
import { Calendar as CalendarComponent } from '../../components/ui/calendar';
import { toast } from 'sonner';
import { format, addDays, startOfDay } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import PhoneInput from '../../components/PhoneInput';
import Papa from 'papaparse';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { generateProposalDocument } from '../../utils/proposalPdfGenerator';
import SchoolProposalModal from '../../components/admin/SchoolProposalModal';
import SchoolAIInsightsModal from '../../components/admin/SchoolAIInsightsModal';
import { generateMOUDocument } from '../../utils/mouPdfGenerator';
import BulkEmailModal from '../../components/BulkEmailModal';
import { generateParentCircularDocument } from '../../utils/parentCircularGenerator';
import { SchoolMapPicker } from '../../components/SchoolMapPicker';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { getCachedData, hasCachedData, invalidateCache } from '../../utils/apiCache';
import {
  SCHOOL_STAGE_META,
  OFFERING_REQUEST_STATUS_META,
  hasPendingNewOffering,
  getSiblingGroups,
  resolveOfferingTitle,
  getCombinedInquiryOfferings,
  inquiryMatchesOfferingFilter,
  autoCombineSameStageInquiries,
} from '../../utils/schoolOfferingHelpers';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'
];

const TICKET_SOURCE_OPTIONS = [
  { value: 'school_crm', label: 'School CRM' },
  { value: 'phone_call', label: 'Phone Call' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'school_visit', label: 'School Visit' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'referral', label: 'Referral' },
  { value: 'other', label: 'Other' },
];

// Helper to safely extract error message from API errors
const getErrorMessage = (error, fallback = 'An error occurred') => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail[0]?.msg || fallback;
  }
  if (typeof detail === 'object' && detail !== null) {
    return detail.msg || detail.message || fallback;
  }
  return error?.message || fallback;
};

const STATUS_SECTIONS = [
  { value: 'new', label: 'New Leads', color: 'bg-blue-500' },
  { value: 'meeting_done', label: 'Meeting Done', color: 'bg-purple-500' },
  { value: 'converted', label: 'Converted', color: 'bg-orange-500' },
  { value: 'active', label: 'Active Schools', color: 'bg-green-500' },
  { value: 'renewal_meeting', label: 'Renewal Meeting', color: 'bg-teal-500' },
  { value: 'renewed', label: 'Renewed', color: 'bg-emerald-500' },
  { value: 'lost', label: 'Lost', color: 'bg-red-500' },
  { value: 'archived', label: 'Archived', color: 'bg-slate-400' },
];

// Lost sub-statuses for granular tracking
const LOST_SUB_STATUSES = [
  { value: 'lost_lead', label: 'Lost Leads', color: 'bg-red-400' },
  { value: 'lost_customer', label: 'Lost Customers', color: 'bg-red-600' },
];

// Ticket query types with FAQ auto-fill
const TICKET_QUERIES = [
  { type: 'kit_delivery', label: 'Kit Delivery Issue', faq: 'We have not received the kit delivery yet / items are missing or damaged. Please help resolve this.' },
  { type: 'payment_query', label: 'Payment Query', faq: 'We have a question regarding payment / invoice / receipt. Please clarify.' },
  { type: 'teacher_training', label: 'Teacher Training', faq: 'We need assistance with teacher training scheduling / materials / additional sessions.' },
  { type: 'technical_support', label: 'Technical Support', faq: 'We are facing technical issues with the equipment / software. Please provide support.' },
  { type: 'curriculum_query', label: 'Curriculum Query', faq: 'We have questions about the curriculum content / lesson plans / assessments.' },
  { type: 'schedule_change', label: 'Schedule Change', faq: 'We need to change the class schedule / timing. Please help update.' },
  { type: 'contract_renewal', label: 'Contract/Renewal', faq: 'We have questions regarding contract terms / renewal options / pricing.' },
  { type: 'feedback_complaint', label: 'Feedback/Complaint', faq: 'We have feedback / concerns about the service that need to be addressed.' },
  { type: 'other', label: 'Other', faq: '' },
];

// Related To sub-categories for school tickets
const TICKET_RELATED_TO_OPTIONS = {
  kit_delivery: [
    { value: 'not_received', label: 'Kit Not Received' },
    { value: 'items_missing', label: 'Items Missing' },
    { value: 'items_damaged', label: 'Items Damaged' },
    { value: 'wrong_items', label: 'Wrong Items Delivered' },
    { value: 'delivery_delay', label: 'Delivery Delay' },
    { value: 'other', label: 'Other' },
  ],
  payment_query: [
    { value: 'invoice_request', label: 'Invoice Request' },
    { value: 'receipt_request', label: 'Receipt Request' },
    { value: 'payment_pending', label: 'Payment Pending' },
    { value: 'payment_failed', label: 'Payment Failed' },
    { value: 'refund_request', label: 'Refund Request' },
    { value: 'emi_query', label: 'EMI / Installment Query' },
    { value: 'other', label: 'Other' },
  ],
  teacher_training: [
    { value: 'training_schedule', label: 'Training Schedule' },
    { value: 'training_materials', label: 'Training Materials' },
    { value: 'additional_session', label: 'Additional Session Needed' },
    { value: 'trainer_feedback', label: 'Trainer Feedback' },
    { value: 'certification', label: 'Certification Query' },
    { value: 'other', label: 'Other' },
  ],
  technical_support: [
    { value: 'equipment_issue', label: 'Equipment Not Working' },
    { value: 'software_bug', label: 'Software Bug / Error' },
    { value: 'login_issue', label: 'Login / Access Issue' },
    { value: 'connectivity', label: 'Connectivity Issue' },
    { value: 'setup_help', label: 'Setup Assistance Needed' },
    { value: 'other', label: 'Other' },
  ],
  curriculum_query: [
    { value: 'lesson_plan', label: 'Lesson Plan Query' },
    { value: 'content_query', label: 'Content Query' },
    { value: 'assessment_help', label: 'Assessment Help' },
    { value: 'grade_alignment', label: 'Grade Alignment' },
    { value: 'additional_resources', label: 'Additional Resources' },
    { value: 'other', label: 'Other' },
  ],
  schedule_change: [
    { value: 'timing_change', label: 'Change Class Timing' },
    { value: 'day_change', label: 'Change Class Day' },
    { value: 'batch_change', label: 'Batch Change' },
    { value: 'temporary_pause', label: 'Temporary Pause' },
    { value: 'resume_classes', label: 'Resume Classes' },
    { value: 'other', label: 'Other' },
  ],
  contract_renewal: [
    { value: 'renewal_query', label: 'Renewal Query' },
    { value: 'pricing_discussion', label: 'Pricing Discussion' },
    { value: 'contract_terms', label: 'Contract Terms' },
    { value: 'upgrade_package', label: 'Upgrade Package' },
    { value: 'cancellation', label: 'Cancellation Request' },
    { value: 'other', label: 'Other' },
  ],
  feedback_complaint: [
    { value: 'positive_feedback', label: 'Positive Feedback' },
    { value: 'service_complaint', label: 'Service Complaint' },
    { value: 'quality_concern', label: 'Quality Concern' },
    { value: 'suggestion', label: 'Suggestion' },
    { value: 'escalation', label: 'Escalation' },
    { value: 'other', label: 'Other' },
  ],
  other: [
    { value: 'general_query', label: 'General Query' },
    { value: 'information_request', label: 'Information Request' },
    { value: 'other', label: 'Other' },
  ],
};

import CitySearch from '../../components/CitySearch';
// Convert a Grades-From/Grades-To pair into the shorthand admins type into
// the "Grade (e.g. 1-5)" text field of the grade_pricing table. Keeps Jr./Sr.
// KG labels compact (Jr.KG / Sr.KG) and strips ordinal suffixes (1st → 1) so
// the shorthand stays scannable ("Jr.KG - 10", "1 - 5").
const GRADE_SHORTHAND = {
  'Jr. Kg': 'Jr.KG',
  'Sr. Kg': 'Sr.KG',
  '1st': '1', '2nd': '2', '3rd': '3', '4th': '4', '5th': '5',
  '6th': '6', '7th': '7', '8th': '8', '9th': '9', '10th': '10',
};
const gradeRangeShorthand = (from, to) => {
  if (!from && !to) return '';
  const f = GRADE_SHORTHAND[from] ?? from;
  const t = GRADE_SHORTHAND[to] ?? to;
  if (f && t && f !== t) return `${f}-${t}`;
  return f || t || '';
};

const BOARDS = ['CBSE', 'ICSE', 'IGCSE', 'State Board', 'IB', 'Not Affiliated'];

// Approx. student-count tiers requested by ops. Midpoint is used to compute a
// live "approx lead value" when the admin picks a Per-Student pricing mode.
const STUDENT_COUNT_TIERS = [
  { value: '100-300',   label: '100 – 300',   midpoint: 200  },
  { value: '300-500',   label: '300 – 500',   midpoint: 400  },
  { value: '500-800',   label: '500 – 800',   midpoint: 650  },
  { value: '800-1000',  label: '800 – 1000',  midpoint: 900  },
  { value: '1000-1500', label: '1000 – 1500', midpoint: 1250 },
  { value: '1500+',     label: '1500+',       midpoint: 1750 },
  { value: 'other',     label: 'Other (enter exact)', midpoint: 0 },
];

// Primary contact role options — matches the roles used inside school_contacts[]
// with the addition of "Computer Teacher" requested by ops (Feb 2026).
const PRIMARY_CONTACT_ROLES = [
  { value: 'principal', label: 'Principal' },
  { value: 'director', label: 'Director' },
  { value: 'trustee_owner', label: 'Trustee / Owner' },
  { value: 'vice_principal', label: 'Vice Principal' },
  { value: 'coordinator', label: 'Coordinator' },
  { value: 'primary_coordinator', label: 'Primary Coordinator' },
  { value: 'secondary_coordinator', label: 'Secondary Coordinator' },
  { value: 'computer_teacher', label: 'Computer Teacher' },
  { value: 'teacher', label: 'Teacher' },
  { value: 'head_of_department', label: 'Head of Department' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'admin', label: 'Admin' },
  { value: 'other', label: 'Other' },
];

const splitPhoneParts = (rawPhone, fallbackCode = '+91') => {
  const s = String(rawPhone || '').trim();
  if (!s) return { country_code: fallbackCode, phone_number: '' };
  const m = s.match(/^(\+\d{1,3})[\s-]*(.+)$/);
  if (m) return { country_code: m[1], phone_number: m[2].trim() };
  return { country_code: fallbackCode, phone_number: s };
};

const combineContactPhone = (contact, omitPlus91 = false) => {
  const num = String(contact?.phone_number || '').trim();
  const cc = String(contact?.country_code || '+91').trim() || '+91';
  if (!num) return String(contact?.phone || '').trim();
  if (num.startsWith('+')) return num;
  if (omitPlus91 && cc === '+91') return num;
  return `${cc}${num}`;
};

const digitsTail10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);

/**
 * Build a unified editable contacts array from stored school_contacts lists + top-level primary contact fields,
 * deduplicating overlapping entries and guaranteeing a single `is_primary: true` selection when non-empty.
 */
const buildEditableContacts = (inquiry = {}, candidateLists = []) => {
  const pickedList = candidateLists.find((lst) => Array.isArray(lst) && lst.length > 0) || [];
  const normalized = [];
  const seenKeys = new Set();

  const pushUnique = (raw, forcePrimary = false) => {
    const { country_code, phone_number } = raw?.phone_number !== undefined
      ? { country_code: raw.country_code || '+91', phone_number: String(raw.phone_number || '').trim() }
      : splitPhoneParts(raw?.phone || '', raw?.country_code || '+91');
    const name = String(raw?.name || '').trim();
    const email = String(raw?.email || '').trim();
    const role = String(raw?.role || '').trim();
    if (!name && !phone_number && !email && normalized.length > 0) return;

    const pKey = digitsTail10(phone_number);
    const eKey = email && !email.endsWith('@school.oll') ? email.toLowerCase() : '';
    const dedupKey = pKey ? `p:${pKey}` : (eKey ? `e:${eKey}` : (name ? `n:${name.toLowerCase()}` : ''));
    if (dedupKey && seenKeys.has(dedupKey)) {
      if (forcePrimary || raw?.is_primary) {
        const idx = normalized.findIndex((item) => {
          const ip = digitsTail10(item.phone_number);
          const ie = item.email && !item.email.endsWith('@school.oll') ? item.email.toLowerCase() : '';
          return (pKey && ip === pKey) || (eKey && ie === eKey) || (name && item.name.toLowerCase() === name.toLowerCase());
        });
        if (idx >= 0) normalized[idx] = { ...normalized[idx], is_primary: true, role: normalized[idx].role || role };
      }
      return;
    }
    if (dedupKey) seenKeys.add(dedupKey);
    normalized.push({
      name,
      role,
      phone_number,
      country_code: country_code || '+91',
      email: email.endsWith('@school.oll') ? '' : email,
      is_primary: Boolean(forcePrimary || raw?.is_primary),
    });
  };

  pickedList.forEach((c) => pushUnique(c || {}));

  const topName = String(inquiry?.contact_name || '').trim();
  const topPhone = String(inquiry?.phone || '').trim();
  const topEmail = String(inquiry?.email || '').trim();
  if (topName || topPhone) {
    pushUnique({
      name: topName,
      role: inquiry?.contact_role || '',
      phone: topPhone,
      email: topEmail,
      is_primary: true,
    }, true);
  }

  if (normalized.length === 0) {
    return [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }];
  }

  const firstPrimaryIdx = normalized.findIndex((c) => c.is_primary);
  const activeIdx = firstPrimaryIdx >= 0 ? firstPrimaryIdx : 0;
  return normalized.map((c, idx) => ({ ...c, is_primary: idx === activeIdx }));
};

/**
 * Normalize contacts for API submission and derive top-level primary contact fields for backward compatibility.
 */
const extractPrimaryAndContacts = (contacts = [], { omitPlus91ForTopLevel = false } = {}) => {
  const filled = (contacts || []).filter((c) =>
    String(c?.name || '').trim() ||
    String(c?.phone_number || c?.phone || '').trim() ||
    String(c?.email || '').trim()
  );
  if (filled.length === 0) {
    return {
      primaryContact: null,
      primaryFields: { contact_name: '', contact_role: '', phone: '', email: '' },
      formattedContacts: [],
    };
  }
  const primaryIdx = Math.max(0, filled.findIndex((c) => c?.is_primary));
  const formattedContacts = filled.map((c, idx) => {
    const phoneCombined = combineContactPhone(c, false);
    return {
      name: String(c?.name || '').trim(),
      role: String(c?.role || '').trim(),
      phone: phoneCombined,
      phone_number: String(c?.phone_number || splitPhoneParts(c?.phone).phone_number || '').trim(),
      country_code: String(c?.country_code || splitPhoneParts(c?.phone).country_code || '+91').trim() || '+91',
      email: String(c?.email || '').trim(),
      is_primary: idx === primaryIdx,
    };
  });
  const primary = formattedContacts[primaryIdx];
  const topPhone = omitPlus91ForTopLevel
    ? combineContactPhone(primary, true)
    : primary.phone;
  return {
    primaryContact: primary,
    primaryFields: {
      contact_name: primary.name,
      contact_role: primary.role,
      phone: topPhone,
      email: primary.email,
    },
    formattedContacts,
  };
};

/**
 * Unified School Contacts editor with single Primary Contact radio selection.
 */
const SchoolContactsEditor = ({
  contacts = [],
  onChange,
  title = 'School Contacts',
  containerClass = 'bg-slate-50 rounded-lg p-4',
  cardClass = 'bg-white border border-slate-200 p-3 rounded-lg space-y-2',
  testidPrefix = 'school-contact',
  requireRole = false,
  onFieldSearch,
  renderPhoneOverlay,
  renderEmailOverlay,
}) => {
  const safeContacts = Array.isArray(contacts) && contacts.length > 0
    ? contacts
    : [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }];
  const hasPrimary = safeContacts.some((c) => c?.is_primary);

  const updateRow = (idx, patch) => {
    const next = safeContacts.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    if (!next.some((c) => c?.is_primary) && next[0]) next[0] = { ...next[0], is_primary: true };
    onChange(next);
  };

  const setPrimary = (idx) => {
    onChange(safeContacts.map((c, i) => ({ ...c, is_primary: i === idx })));
  };

  const addContact = () => {
    onChange([
      ...safeContacts,
      { name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: safeContacts.length === 0 },
    ]);
  };

  const removeContact = (idx) => {
    if (safeContacts.length <= 1) return;
    const filtered = safeContacts.filter((_, i) => i !== idx);
    if (!filtered.some((c) => c?.is_primary) && filtered[0]) {
      filtered[0] = { ...filtered[0], is_primary: true };
    }
    onChange(filtered);
  };

  return (
    <div className={containerClass}>
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-slate-600" />
          <label className="text-sm font-semibold text-slate-800">{title}</label>
          <span className="text-[11px] text-slate-500">(Select one as Primary Contact)</span>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={addContact} className="text-blue-600 h-7 text-xs">
          <Plus className="w-3.5 h-3.5 mr-1" /> Add Contact
        </Button>
      </div>
      <div className="space-y-3">
        {safeContacts.map((contact, idx) => {
          const isPrimary = hasPrimary ? Boolean(contact?.is_primary) : idx === 0;
          return (
            <div
              key={idx}
              className={`${cardClass} ${isPrimary ? 'ring-1 ring-blue-300 border-blue-300' : ''}`}
            >
              <div className="flex items-center justify-between gap-2 pb-1">
                <button
                  type="button"
                  onClick={() => setPrimary(idx)}
                  data-testid={`${testidPrefix}-primary-${idx}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    isPrimary
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${isPrimary ? 'bg-white' : 'bg-slate-400'}`} />
                  {isPrimary ? 'Primary Contact' : 'Set as Primary'}
                </button>
                {safeContacts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeContact(idx)}
                    className="text-xs text-red-500 hover:text-red-700"
                    data-testid={`${testidPrefix}-remove-${idx}`}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input
                  placeholder={isPrimary ? 'Name *' : 'Name'}
                  value={contact?.name || ''}
                  onChange={(e) => updateRow(idx, { name: e.target.value })}
                  className="h-9 text-sm"
                  data-testid={`${testidPrefix}-name-${idx}`}
                />
                <select
                  value={contact?.role || ''}
                  onChange={(e) => updateRow(idx, { role: e.target.value })}
                  className="h-9 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                  data-testid={`${testidPrefix}-role-${idx}`}
                >
                  <option value="">{requireRole ? 'Select Role *' : 'Select Role'}</option>
                  {PRIMARY_CONTACT_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="relative">
                  <PhoneInput
                    value={contact?.phone_number !== undefined ? (contact.phone_number || '') : splitPhoneParts(contact?.phone).phone_number}
                    onChange={(val) => {
                      updateRow(idx, { phone_number: val });
                      if (onFieldSearch) onFieldSearch(val, 'phone', idx);
                    }}
                    countryCode={contact?.country_code || '+91'}
                    onCountryCodeChange={(code) => updateRow(idx, { country_code: code })}
                    placeholder={isPrimary ? 'Phone *' : 'Phone'}
                    data-testid={`${testidPrefix}-phone-${idx}`}
                  />
                  {renderPhoneOverlay && renderPhoneOverlay(idx)}
                </div>
                <div className="relative">
                  <Input
                    type="email"
                    placeholder="Email"
                    value={contact?.email || ''}
                    onChange={(e) => {
                      updateRow(idx, { email: e.target.value });
                      if (onFieldSearch) onFieldSearch(e.target.value, 'email', idx);
                    }}
                    onFocus={() => {
                      if (onFieldSearch && (contact?.email || '').length >= 3) onFieldSearch(contact.email, 'email', idx);
                    }}
                    className="h-9 text-sm"
                    data-testid={`${testidPrefix}-email-${idx}`}
                  />
                  {renderEmailOverlay && renderEmailOverlay(idx)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
const TIME_SLOTS = [
  '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', 
  '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', 
  '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00'
];

// Searchable assignee filter — dropdown with a live typeahead so admins can
// find the right teammate quickly even with 40+ active users. Kept minimal on
// purpose: no external combobox library, just a controlled div + input.
const SchoolLogoUploader = ({ value, filename, schoolName, onChange }) => {
  const { getAuthHeaders } = useAuth();
  const [uploading, setUploading] = React.useState(false);
  const inputRef = React.useRef(null);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Logo must be under 5 MB');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetchClient.post(`${API}/upload?type=images`, fd, {
        headers: { ...getAuthHeaders(), 'Content-Type': 'multipart/form-data' },
      });
      const url = res.data?.url || res.data?.cloudinary_url;
      if (!url) throw new Error('Upload failed');
      onChange(url, file.name);
      toast.success('Logo uploaded');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Upload failed');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const removeLogo = () => onChange(null, null);

  const downloadLogo = async () => {
    if (!value) return;
    try {
      const res = await fetch(value);
      const blob = await res.blob();
      const link = document.createElement('a');
      const cleanName = (schoolName || 'school').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const ext = filename?.split('.').pop() || (blob.type.split('/')[1] || 'png');
      link.href = URL.createObjectURL(blob);
      link.download = `${cleanName || 'school'}-logo.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);
    } catch {
      // Fallback: open in new tab (Cloudinary allows anonymous access)
      window.open(value, '_blank');
    }
  };

  return (
    <div className="mt-1 flex items-start gap-3">
      <div className="w-24 h-24 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden flex-shrink-0" data-testid="school-logo-preview">
        {value ? (
          <img src={value} alt="School logo" className="w-full h-full object-contain" />
        ) : (
          <span className="text-[10px] text-slate-400 text-center px-2">No logo yet</span>
        )}
      </div>
      <div className="flex-1 space-y-2">
        <input
          type="file"
          ref={inputRef}
          onChange={handleFile}
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
          data-testid="school-logo-file-input"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            data-testid="school-logo-upload-btn"
          >
            <Upload className="w-3.5 h-3.5 mr-1" /> {uploading ? 'Uploading…' : (value ? 'Replace' : 'Upload Logo')}
          </Button>
          {value && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={downloadLogo}
                data-testid="school-logo-download-btn"
              >
                <Download className="w-3.5 h-3.5 mr-1" /> Download
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={removeLogo}
                className="text-rose-600 hover:text-rose-700"
                data-testid="school-logo-remove-btn"
              >
                <X className="w-3.5 h-3.5 mr-1" /> Remove
              </Button>
            </>
          )}
        </div>
        <p className="text-[11px] text-slate-500">PNG, JPG, WEBP or SVG · max 5 MB · square logos look best.</p>
      </div>
    </div>
  );
};

const AssigneeSearchFilter = ({ value, onChange, teamUsers }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const wrapperRef = React.useRef(null);
  React.useEffect(() => {
    const handler = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);
  const activeUsers = (teamUsers || []).filter(u => u.is_active);
  const filtered = q
    ? activeUsers.filter(u =>
        (u.name || '').toLowerCase().includes(q.toLowerCase()) ||
        (u.email || '').toLowerCase().includes(q.toLowerCase()) ||
        (u.role || '').toLowerCase().includes(q.toLowerCase())
      )
    : activeUsers;
  const currentLabel =
    value === 'all' ? 'All people'
    : value === 'unassigned' ? 'Unassigned'
    : (activeUsers.find(u => u.id === value)?.name || 'Select…');
  return (
    <div ref={wrapperRef} className="relative flex-1 sm:flex-none">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="h-10 px-4 border border-slate-200 rounded-lg bg-white text-sm min-w-[180px] flex items-center justify-between gap-2"
        data-testid="school-assignee-filter"
      >
        <span className="truncate">{currentLabel}</span>
        <svg className={`w-3 h-3 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd"/></svg>
      </button>
      {open && (
        <div className="absolute z-50 top-full mt-1 left-0 min-w-[240px] bg-white border border-slate-200 rounded-lg shadow-lg max-h-72 overflow-hidden flex flex-col">
          <input
            autoFocus
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search team member…"
            className="border-b border-slate-100 px-3 py-2 text-sm focus:outline-none"
            data-testid="school-assignee-filter-search"
          />
          <div className="overflow-y-auto flex-1">
            <button type="button" onClick={() => { onChange('all'); setOpen(false); }} className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-50 ${value === 'all' ? 'bg-blue-50 text-blue-700 font-medium' : ''}`}>
              All people
            </button>
            <button type="button" onClick={() => { onChange('unassigned'); setOpen(false); }} className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-50 ${value === 'unassigned' ? 'bg-blue-50 text-blue-700 font-medium' : ''}`}>
              Unassigned
            </button>
            {filtered.length === 0 && (
              <div className="px-3 py-4 text-xs text-slate-400 text-center">No match for "{q}"</div>
            )}
            {filtered.map(u => (
              <button
                key={u.id}
                type="button"
                onClick={() => { onChange(u.id); setOpen(false); }}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-50 ${value === u.id ? 'bg-blue-50 text-blue-700 font-medium' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span>{u.name}</span>
                  {u.role === 'growth_partner' && (
                    <span className="text-[10px] uppercase text-purple-600 bg-purple-50 rounded px-1.5 py-0.5">GP</span>
                  )}
                </div>
                {u.city && <div className="text-[11px] text-slate-400">{u.city}</div>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// Reusable Add-on Product / Service editor (Item, Quantity, Price, Total Cost)
const AdditionalServicesEditor = ({
  services = [],
  onChange,
  title = 'Add-on Product / Service',
  testidPrefix = 'addon-svc',
}) => {
  const rows = services?.length > 0 ? services : [{ item: '', qty: '', price: '' }];
  const addOnTotal = rows.reduce((sum, s) => {
    const unitPrice = parseFloat(s?.price) || 0;
    if (unitPrice <= 0) return sum;
    const hasQty = s?.qty !== '' && s?.qty !== null && s?.qty !== undefined;
    const qty = hasQty ? (parseFloat(s.qty) || 0) : 1;
    return sum + (qty * unitPrice);
  }, 0);

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2" data-testid={`${testidPrefix}-section`}>
      <div className="flex items-center justify-between">
        <label className="text-sm font-semibold text-slate-800">{title}</label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange([...rows, { item: '', qty: '', price: '' }])}
          className="text-blue-600 h-7 text-xs"
          data-testid={`${testidPrefix}-add-row`}
        >
          <Plus className="w-3.5 h-3.5 mr-1" /> Add Row
        </Button>
      </div>
      <div className="grid grid-cols-12 gap-2 text-[11px] font-semibold text-slate-500 px-0.5">
        <div className="col-span-5">Item / Service</div>
        <div className="col-span-2">Qty</div>
        <div className="col-span-2">Price (₹)</div>
        <div className="col-span-2 text-right">Total Cost</div>
        <div className="col-span-1" />
      </div>
      <div className="space-y-2">
        {rows.map((svc, idx) => {
          const unitPrice = parseFloat(svc?.price) || 0;
          const hasQty = svc?.qty !== '' && svc?.qty !== null && svc?.qty !== undefined;
          const qty = hasQty ? (parseFloat(svc.qty) || 0) : 1;
          const rowTotal = unitPrice > 0 ? qty * unitPrice : 0;
          return (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <Input
                placeholder="Item / Product / Service"
                value={svc?.item || ''}
                onChange={(e) => onChange(rows.map((s, i) => (i === idx ? { ...s, item: e.target.value } : s)))}
                className="col-span-5 h-9 text-sm bg-white"
                data-testid={`${testidPrefix}-item-${idx}`}
              />
              <Input
                placeholder="Qty"
                type="number"
                min="0"
                value={svc?.qty ?? ''}
                onChange={(e) => onChange(rows.map((s, i) => (i === idx ? { ...s, qty: e.target.value } : s)))}
                className="col-span-2 h-9 text-sm bg-white"
                data-testid={`${testidPrefix}-qty-${idx}`}
              />
              <Input
                placeholder="Price"
                type="number"
                min="0"
                value={svc?.price ?? ''}
                onChange={(e) => onChange(rows.map((s, i) => (i === idx ? { ...s, price: e.target.value } : s)))}
                className="col-span-2 h-9 text-sm bg-white"
                data-testid={`${testidPrefix}-price-${idx}`}
              />
              <div className="col-span-2 text-xs font-semibold text-slate-700 text-right pr-1" data-testid={`${testidPrefix}-row-total-${idx}`}>
                ₹{rowTotal.toLocaleString()}
              </div>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChange(rows.filter((_, i) => i !== idx))}
                  className="col-span-1 text-red-400 hover:text-red-600 text-xs text-center"
                  title="Remove row"
                >
                  ✕
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex justify-between items-center pt-1.5 border-t border-slate-200 text-xs">
        <span className="font-medium text-slate-600">Add-on Product / Service Total Cost:</span>
        <span className="font-bold text-slate-800" data-testid={`${testidPrefix}-total`}>₹{addOnTotal.toLocaleString()}</span>
      </div>
    </div>
  );
};

// Reusable Book Samples Given? + Quantity selector
const BookSamplesField = ({
  given = '',
  qty = '',
  onChangeGiven,
  onChangeQty,
  testidPrefix = 'school-book-samples',
}) => (
  <div className="grid grid-cols-2 gap-3" data-testid={`${testidPrefix}-wrap`}>
    <div>
      <label className="block text-xs font-semibold text-slate-700 mb-1">Book Samples Given?</label>
      <div className="inline-flex gap-2">
        {['yes', 'no'].map((opt) => {
          const active = given === opt;
          return (
            <button
              key={opt}
              type="button"
              onClick={() => {
                const next = active ? '' : opt;
                onChangeGiven(next);
                if (next !== 'yes') onChangeQty('');
              }}
              className={`px-3.5 h-9 rounded-lg border text-xs font-semibold uppercase transition ${
                active
                  ? opt === 'yes'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
              data-testid={`${testidPrefix}-${opt}`}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
    {given === 'yes' && (
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Book Sample Quantity</label>
        <Input
          type="number"
          min="1"
          placeholder="e.g. 5"
          value={qty ?? ''}
          onChange={(e) => onChangeQty(e.target.value)}
          className="h-9 text-sm bg-white"
          data-testid={`${testidPrefix}-qty`}
        />
      </div>
    )}
  </div>
);

// Helper function to get absolute URL for uploads
const getAbsoluteUrl = (url) => {
  if (!url) return '';
  // If already absolute, return as is
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  // If relative path starting with /api/files or /api/uploads, prepend the API base
  if (url.startsWith('/api/files') || url.startsWith('/api/uploads')) {
    const baseUrl = process.env.REACT_APP_BACKEND_URL || '';
    return `${baseUrl}${url}`;
  }
  // For other relative paths, also prepend API base
  if (url.startsWith('/')) {
    const baseUrl = process.env.REACT_APP_BACKEND_URL || '';
    return `${baseUrl}${url}`;
  }
  return url;
};

// Build a backend-proxied URL for an uploaded file. The proxy fetches the underlying
// (Cloudinary) file and re-streams it with the correct Content-Type and filename —
// fixing browser previews & downloads that break when Cloudinary serves raw files
// without a file extension (application/octet-stream).
const getProxyUrl = (url, { download = false, name } = {}) => {
  if (!url) return '';
  const baseUrl = process.env.REACT_APP_BACKEND_URL || '';
  const params = new URLSearchParams({ url });
  if (download) params.set('download', '1');
  if (name) params.set('name', name);
  return `${baseUrl}/api/files/proxy?${params.toString()}`;
};

// Download file utility - forces download with proper filename via backend proxy.
const downloadFile = async (url, filename) => {
  try {
    if (!url) {
      toast.error('No file URL available');
      return;
    }
    const link = document.createElement('a');
    link.href = getProxyUrl(url, { download: true, name: filename });
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => document.body.removeChild(link), 200);
  } catch (err) {
    console.error('Download error:', err);
    toast.error('Failed to download file');
  }
};

// Extract filename from URL or generate a proper one
const getFilenameFromUrl = (url, prefix = 'document', extension = 'pdf') => {
  if (!url) return `${prefix}.${extension}`;
  
  // Try to extract filename from URL
  try {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    const parts = pathname.split('/');
    const lastPart = parts[parts.length - 1];
    
    // If the URL has a recognizable filename with extension, use it
    if (lastPart && lastPart.includes('.')) {
      // Clean up Cloudinary URLs that might have transformations
      const cleanName = lastPart.split('?')[0];
      return cleanName;
    }
  } catch (e) {
    // URL parsing failed, use fallback
  }
  
  // Generate a clean filename with timestamp
  const timestamp = new Date().toISOString().split('T')[0];
  return `${prefix}_${timestamp}.${extension}`;
};

// LMS Setup Section Component
const LMSSetupSection = ({ step, schoolId, onUpdate, authToken }) => {
  const [students, setStudents] = useState(step.data?.students_list || []);
  const [uploading, setUploading] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [uploadedFileUrl, setUploadedFileUrl] = useState(step.data?.file_url || '');
  const [uploadedFileName, setUploadedFileName] = useState(step.data?.file_name || '');
  const fileInputRef = useRef(null);

  // Try to match column by common name variations (case-insensitive)
  const _col = (row, ...keys) => {
    const rowKeys = Object.keys(row);
    for (const k of keys) {
      const found = rowKeys.find(rk => rk.trim().toLowerCase() === k.toLowerCase());
      if (found && row[found]) return String(row[found]).trim();
    }
    return '';
  };

  const parseRows = (rows) => rows
    .map(row => ({
      name:     _col(row, 'Name', 'Student Name', 'Full Name', 'StudentName', 'student_name'),
      username: _col(row, 'Username', 'User Name', 'UserName', 'Login', 'Login ID', 'Email', 'user_id', 'UserID'),
      password: _col(row, 'Password', 'Pass', 'Pwd', 'password'),
      class:    _col(row, 'Class', 'Grade', 'Section', 'Standard', 'class'),
    }))
    .filter(r => r.name || r.username);   // at least one identifier present

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isXLSX = file.name.endsWith('.xlsx') || file.name.endsWith('.xls');
    const isCSV  = file.name.endsWith('.csv');

    if (!isXLSX && !isCSV) {
      toast.error('Please upload a CSV or Excel (.xlsx) file');
      return;
    }

    // ── Upload raw file to cloud storage first ────────────────────────────
    try {
      const formData = new FormData();
      formData.append('file', file);
      const uploadRes = await fetchClient.post(`${API}/upload`, formData, {
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'multipart/form-data' }
      });
      const url = uploadRes.data?.url || uploadRes.data?.secure_url || '';
      setUploadedFileUrl(url);
      setUploadedFileName(file.name);
    } catch {
      // non-fatal — still parse and save student data
    }

    // ── Parse file ────────────────────────────────────────────────────────
    if (isXLSX) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const wb    = XLSX.read(ev.target.result, { type: 'array' });
          const ws    = wb.Sheets[wb.SheetNames[0]];
          const rows  = XLSX.utils.sheet_to_json(ws, { defval: '' });
          const parsed = parseRows(rows);
          if (parsed.length === 0) {
            toast.error('No student data found. Expected columns: Name, Username, Password (see sample template).');
            return;
          }
          setStudents(parsed);
          setShowPreview(true);
          toast.success(`Parsed ${parsed.length} students from Excel`);
        } catch (err) {
          toast.error('Could not read Excel file. Please use the sample template.');
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          const parsed = parseRows(results.data);
          if (parsed.length === 0) {
            toast.error('No valid student data found. Please check the file format.');
            return;
          }
          setStudents(parsed);
          setShowPreview(true);
          toast.success(`Parsed ${parsed.length} students`);
        },
        error: (err) => toast.error(`Error parsing file: ${err.message}`),
      });
    }
  };

  const handleSaveStudents = async () => {
    if (students.length === 0) { toast.error('No students to upload'); return; }
    setUploading(true);
    try {
      await fetchClient.post(`${API}/schools/${schoolId}/lms-students`, {
        students,
        file_url: uploadedFileUrl,
        file_name: uploadedFileName,
      }, { headers: { Authorization: `Bearer ${authToken}` } });
      toast.success(`Successfully uploaded ${students.length} student credentials`);
      onUpdate({ data: { students_list: students, students_uploaded: students.length, file_url: uploadedFileUrl, file_name: uploadedFileName } });
      setShowPreview(false);
    } catch {
      toast.error('Failed to upload student credentials');
    } finally {
      setUploading(false);
    }
  };
  
  return (
    <div className="space-y-4">
      <div className="bg-blue-50 rounded-lg p-4 border border-blue-200">
        <h4 className="font-medium text-blue-800 mb-2 flex items-center gap-2">
          <Users className="w-4 h-4" />
          Upload Student Credentials
        </h4>
        <p className="text-sm text-blue-700 mb-3">
          Upload a CSV or Excel (.xlsx) file. Accepted columns: Name, Username, Password, Class (any order/case).
        </p>

        <div className="flex flex-wrap gap-2 mb-3">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept=".csv,.xlsx,.xls"
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5"
          >
            <Upload className="w-4 h-4" />
            Upload File
          </Button>
        </div>

        {/* Existing Data — show uploaded count + download link */}
        {step.data?.students_uploaded > 0 && !showPreview && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-green-700">
                <CheckCircle className="w-4 h-4" />
                <span className="text-sm font-medium">{step.data.students_uploaded} students uploaded</span>
              </div>
              {(uploadedFileUrl || step.data?.file_url) && (
                <a
                  href={uploadedFileUrl || step.data.file_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-green-300 text-green-700 rounded-lg text-xs hover:bg-green-50 transition-colors font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download File
                </a>
              )}
            </div>
            {step.data?.upload_date && (
              <p className="text-xs text-green-600 mt-1">
                Uploaded on {format(new Date(step.data.upload_date), 'MMM d, yyyy h:mm a')}
                {(step.data?.file_name || uploadedFileName) && ` · ${step.data.file_name || uploadedFileName}`}
              </p>
            )}
          </div>
        )}
      </div>
      
      {/* Preview Table */}
      {showPreview && students.length > 0 && (
        <div className="border rounded-lg overflow-hidden">
          <div className="bg-slate-50 px-4 py-2 border-b flex items-center justify-between">
            <span className="font-medium text-sm">{students.length} Students to Upload</span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => { setShowPreview(false); setStudents([]); }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleSaveStudents}
                disabled={uploading}
                className="bg-green-600 hover:bg-green-700"
              >
                {uploading ? 'Uploading...' : 'Save & Upload'}
              </Button>
            </div>
          </div>
          <div className="max-h-60 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Name</th>
                  <th className="text-left px-3 py-2 font-medium">Username</th>
                  <th className="text-left px-3 py-2 font-medium">Password</th>
                  <th className="text-left px-3 py-2 font-medium">Class</th>
                </tr>
              </thead>
              <tbody>
                {students.slice(0, 50).map((student, idx) => (
                  <tr key={idx} className="border-t hover:bg-slate-50">
                    <td className="px-3 py-2">{student.name}</td>
                    <td className="px-3 py-2 font-mono text-xs">{student.username}</td>
                    <td className="px-3 py-2 font-mono text-xs">{student.password}</td>
                    <td className="px-3 py-2">{student.class || '-'}</td>
                  </tr>
                ))}
                {students.length > 50 && (
                  <tr className="border-t bg-slate-50">
                    <td colSpan={4} className="px-3 py-2 text-center text-slate-500 text-xs">
                      ... and {students.length - 50} more students
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const SCHOOL_CRM_OFFERINGS = [
  {
    id: 'Robotics Foundations',
    title: 'Robotics Foundations',
    subOptions: [
      { id: 'Robotics Foundations - Individual Kit+Book', title: 'Individual Kit+Book' },
      { id: 'Robotics Foundations - Individual Kit with Teacher', title: 'Individual Kit with Teacher' },
      { id: 'Robotics Foundations - Package Lab + Book', title: 'Package Lab + Book' },
      { id: 'Robotics Foundations - Lab + Book with Teacher', title: 'Lab + Book with Teacher' },
      { id: 'Robotics Foundations - Only Lab Kit', title: 'Only Lab Kit' },
    ],
  },
  { id: 'Future Skills - ICT Books', title: 'Future Skills - ICT Books' },
  { id: 'Entrepreneurship & Financial Literacy Bootcamp', title: 'Entrepreneurship & Financial Literacy Bootcamp' },
  { id: 'Atal', title: 'Atal' },
  {
    id: 'After school',
    title: 'After school',
    subOptions: [
      { id: 'After school - School Managed Robo Club', title: 'School Managed - Robo Club' },
      { id: 'After school - OLL Managed Robo Club', title: 'OLL Managed - Robo Club' },
    ],
  },
  { id: 'Advance Robotics', title: 'Advance Robotics' },
  { id: 'Grade 9&10 ICSE', title: 'Grade 9&10 ICSE' },
  { id: 'Computational Thinking & AI', title: 'Computational Thinking & AI' },
  { id: 'Composite', title: 'Composite' },
];

const LEGACY_OFFERING_ALIASES = {
  'cbse ct & ai (grades 3–8)': 'Computational Thinking & AI',
  'cbse ct & ai (grades 3-8)': 'Computational Thinking & AI',
  'robotics-lab-setup': 'Robotics Foundations - Package Lab + Book',
  'robotics lab setup': 'Robotics Foundations - Package Lab + Book',
  'atal tinkering lab': 'Atal',
  'atal tinkering lab (atl)': 'Atal',
};

const normalizeOfferingsList = (...sources) => {
  const seen = new Set();
  const out = [];
  const pushItem = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return;
    const mapped = LEGACY_OFFERING_ALIASES[val.toLowerCase()] || val;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  };
  for (const src of sources) {
    if (Array.isArray(src)) src.forEach(pushItem);
    else if (typeof src === 'string') src.split(',').forEach(pushItem);
  }
  return out;
};

const ALL_OFFERING_IDS = new Set(
  SCHOOL_CRM_OFFERINGS.flatMap((o) => [o.id, ...(o.subOptions || []).map((s) => s.id)])
);

const OfferingsMultiSelector = ({ selected = [], onChange, maxHeightClass = 'max-h-[280px]' }) => {
  const customOfferings = (selected || []).filter((id) => !ALL_OFFERING_IDS.has(id));
  return (
    <div className={`space-y-2.5 ${maxHeightClass} overflow-y-auto pr-1`}>
      {customOfferings.length > 0 && (
        <div className="flex flex-wrap gap-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200">
          {customOfferings.map((c) => (
            <label
              key={c}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-amber-300 text-xs font-medium text-amber-900 cursor-pointer"
            >
              <input
                type="checkbox"
                checked
                onChange={() => onChange(selected.filter((x) => x !== c))}
                className="w-3.5 h-3.5 rounded border-slate-300"
              />
              <span>{c}</span>
            </label>
          ))}
        </div>
      )}
      {SCHOOL_CRM_OFFERINGS.map((offering) => {
        const isSelected = selected.includes(offering.id);
        const subIds = (offering.subOptions || []).map((s) => s.id);
        const hasSelectedSub = subIds.some((sid) => selected.includes(sid));
        const parentActive = isSelected || hasSelectedSub;

        return (
          <div
            key={offering.id}
            className={`rounded-lg border transition-all ${
              parentActive
                ? 'border-[#1E3A5F] bg-blue-50/70'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <label className="flex items-start gap-3 p-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={parentActive}
                onChange={() => {
                  if (parentActive) {
                    onChange(selected.filter((id) => id !== offering.id && !subIds.includes(id)));
                  } else {
                    onChange([...selected, offering.id]);
                  }
                }}
                className="mt-0.5 w-4 h-4 rounded border-slate-300"
              />
              <div className="flex-1">
                <p className="text-sm font-medium text-slate-800">{offering.title}</p>
                {offering.subOptions && (
                  <span className="text-[11px] text-slate-500">
                    Select to choose from {offering.subOptions.length} sub-options
                  </span>
                )}
              </div>
            </label>

            {offering.subOptions && parentActive && (
              <div className="pl-9 pr-3 pb-2.5 pt-1 space-y-1.5 border-t border-blue-100/80">
                {offering.subOptions.map((sub) => {
                  const subChecked = selected.includes(sub.id);
                  return (
                    <label
                      key={sub.id}
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer transition ${
                        subChecked
                          ? 'border-[#1E3A5F] bg-white font-semibold text-[#1E3A5F]'
                          : 'border-slate-200 bg-white/70 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={subChecked}
                        onChange={() => {
                          if (subChecked) {
                            onChange(selected.filter((id) => id !== sub.id));
                          } else {
                            const next = selected.includes(offering.id)
                              ? [...selected, sub.id]
                              : [...selected, offering.id, sub.id];
                            onChange(next);
                          }
                        }}
                        className="w-3.5 h-3.5 rounded border-slate-300"
                      />
                      <span>{sub.title}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const renderOfferingSelectOptions = () =>
  SCHOOL_CRM_OFFERINGS.map((offering) =>
    offering.subOptions ? (
      <optgroup key={offering.id} label={offering.title}>
        <option value={offering.id}>{offering.title} (General)</option>
        {offering.subOptions.map((sub) => (
          <option key={sub.id} value={sub.id}>
            {sub.title}
          </option>
        ))}
      </optgroup>
    ) : (
      <option key={offering.id} value={offering.id}>
        {offering.title}
      </option>
    )
  );

const AdminSchoolCRM = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { getAuthHeaders, user } = useAuth();
  const isSchoolManagerOrAdmin = useMemo(() => {
    if (!user) return false;
    const role = (user.role || '').trim().toLowerCase();
    const roleName = (user.role_name || '').trim().toLowerCase();
    const desig = (user.designation || '').trim().toLowerCase();
    const email = (user.email || '').trim().toLowerCase();
    const perms = user.permissions || [];
    if (['admin', 'super_admin', 'superadmin'].includes(role) || user.grants_full_access || user.is_manager) return true;
    if (perms.includes('schools.view_all')) return true;
    if (['info@skillba.org', 'komalmulay@gmail.com', 'komal@skillba.org', 'growth@oll.co', 'parul.mittal1311@gmail.com'].includes(email)) return true;
    const mgrKeys = [
      'growth_partner_manager', 'gp_manager', 'gp manager', 'growth partner manager',
      'sales_head', 'sales head', 'operations_head', 'operations head',
      'sales_manager', 'sales manager', 'operations_manager', 'operations manager',
      'general_manager', 'general manager',
    ];
    return mgrKeys.some((k) => role.includes(k) || roleName.includes(k) || desig.includes(k));
  }, [user]);
  const cachedSchoolsInit = getCachedData('/schools/inquiries');
  const [inquiries, setInquiries] = useState(() =>
    Array.isArray(cachedSchoolsInit) ? cachedSchoolsInit : (cachedSchoolsInit?.inquiries || [])
  );
  const [teamUsers, setTeamUsers] = useState(() => getCachedData('/team-users') || []);
  const [loading, setLoading] = useState(!cachedSchoolsInit);
  const [searchQuery, setSearchQuery] = useState('');
  // Search across ALL stages by default — the previous stage-scoped behaviour
  // hid legitimate matches sitting in a different pipeline stage. Users still
  // get a "Search this stage only" toggle to scope back down.
  const [searchAllStatuses, setSearchAllStatuses] = useState(true);
  const VALID_TABS = ['dashboard', 'leads', 'contacts'];
  const urlTab = searchParams.get('tab');
  const urlSection = searchParams.get('section');
  const [activeTab, setActiveTabState] = useState(() =>
    VALID_TABS.includes(urlTab) ? urlTab : 'dashboard'
  );
  const [activeSection, setActiveSectionState] = useState(() => urlSection || 'new');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [offeringFilter, setOfferingFilter] = useState('all');
  const [newOfferingsOnly, setNewOfferingsOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState('all'); // 'all' | 'telecalling' | 'field_visit'
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [sortMode, setSortMode] = useState('default'); // 'default' | 'date_desc' | 'date_asc' | 'name_asc' | 'name_desc'
  const [visibleSchoolCount, setVisibleSchoolCount] = useState(30);

  useEffect(() => {
    const nextTab = searchParams.get('tab');
    const nextSection = searchParams.get('section');
    const deepSchoolId = searchParams.get('school_id') || searchParams.get('view');
    if (deepSchoolId) {
      setActiveTabState('leads');
    } else {
      setActiveTabState(VALID_TABS.includes(nextTab) ? nextTab : 'dashboard');
    }
    if (nextSection) setActiveSectionState(nextSection);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Open School View Modal automatically when navigated with ?school_id=<id> or ?view=<id> (e.g. from Telecalling CRM link)
  useEffect(() => {
    const deepSchoolId = searchParams.get('school_id') || searchParams.get('view');
    if (!deepSchoolId || !inquiries?.length) return;
    const target = inquiries.find((i) => i.id === deepSchoolId);
    if (target) {
      setActiveTabState('leads');
      if (target.status) setActiveSectionState(target.status);
      setViewInquiry(target);
      const next = new URLSearchParams(searchParams);
      next.delete('school_id');
      next.delete('view');
      next.set('tab', 'leads');
      if (target.status && target.status !== 'new') next.set('section', target.status);
      setSearchParams(next, { replace: true });
    }
  }, [inquiries, searchParams, setSearchParams]);

  const setActiveTab = (tabId) => {
    setActiveTabState(tabId);
    const next = new URLSearchParams(searchParams);
    if (tabId === 'dashboard') {
      next.delete('tab');
      next.delete('section');
    } else {
      next.set('tab', tabId);
      if (tabId !== 'leads') next.delete('section');
      else if (activeSection && activeSection !== 'new') next.set('section', activeSection);
    }
    setSearchParams(next, { replace: true });
  };

  const setActiveSection = (sectionVal) => {
    setActiveSectionState(sectionVal);
    if (activeTab === 'leads') {
      const next = new URLSearchParams(searchParams);
      next.set('tab', 'leads');
      if (sectionVal && sectionVal !== 'new') next.set('section', sectionVal);
      else next.delete('section');
      setSearchParams(next, { replace: true });
    }
  };

  useEffect(() => {
    setVisibleSchoolCount(30);
  }, [activeSection, searchQuery, assigneeFilter, cityFilter, offeringFilter, newOfferingsOnly, sourceFilter, sortMode]);
  
  // Contacts Management State
  const [allContacts, setAllContacts] = useState([]);
  const [contactSearchQuery, setContactSearchQuery] = useState('');
  // Email modal state
  const [emailModal, setEmailModal] = useState(null); // { mode, ...props }
  // Contacts bulk selection
  const [contactBulkSelected, setContactBulkSelected] = useState([]);
  const [showEditContactModal, setShowEditContactModal] = useState(null);
  const [editContactData, setEditContactData] = useState({
    name: '', phone: '', email: '', role: '', school_id: '', school_name: '',
    birthday: '', anniversary: '', notes: ''
  });
  
  // Modal states
  const [viewInquiry, setViewInquiry] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showRescheduleModal, setShowRescheduleModal] = useState(null);
  const [showConvertModal, setShowConvertModal] = useState(null);
  const [showAssignModal, setShowAssignModal] = useState(null);
  const [showCommentModal, setShowCommentModal] = useState(null);
  const [showFollowupModal, setShowFollowupModal] = useState(null);
  const [showOnboardModal, setShowOnboardModal] = useState(null);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  // Inquiry history modal — lists all upsell/repeat inquiries for a given school
  // (matched by phone + school_name) so admins can see the timeline in one place.
  const [historyModal, setHistoryModal] = useState(null);
  const [showAddOfferingModal, setShowAddOfferingModal] = useState(null);
  const [addOfferingState, setAddOfferingState] = useState({
    selected_offerings: [],
    custom_offering: '',
    mode: 'same_stage',
    notes: '',
    quoted_price: '',
    submitting: false,
  });
  const autoMergeSyncRef = useRef(false);
  const [expandedOfferingCards, setExpandedOfferingCards] = useState({});
  // LMS sync state — feeds the "Sync LMS" button + last-synced pill
  const [lmsSyncing, setLmsSyncing] = useState(false);
  const [lmsSyncStatus, setLmsSyncStatus] = useState(null); // { last_sync_at, last_created, last_linked, last_total }
  // Manual LMS-link picker modal
  const [showLinkLmsModal, setShowLinkLmsModal] = useState(null); // holds the CRM school object
  const [showEditOnboardingModal, setShowEditOnboardingModal] = useState(null);
  const [showAddMeetingModal, setShowAddMeetingModal] = useState(null);
  const [showOnboardingWorkflowModal, setShowOnboardingWorkflowModal] = useState(null);
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [hasUnsavedWorkflowChanges, setHasUnsavedWorkflowChanges] = useState(false);
  const dirtyWorkflowStepsRef = useRef({});
  const [showMeetingDoneModal, setShowMeetingDoneModal] = useState(null);
  const [showLostReasonModal, setShowLostReasonModal] = useState(null);
  const [lostReason, setLostReason] = useState('');
  const [lostLeadValue, setLostLeadValue] = useState('');
  const [lostTargetStatus, setLostTargetStatus] = useState('lost'); // 'lost_lead' or 'lost_customer'
  const [showEditLeadModal, setShowEditLeadModal] = useState(null);
  const [showProposalModal, setShowProposalModal] = useState(null); // { school, initialData }
  const [aiInsightsSchool, setAiInsightsSchool] = useState(null);
  const [lastProposalPDF, setLastProposalPDF] = useState(null); // { base64, filename, schoolId }
  const [expandedFollowups, setExpandedFollowups] = useState(new Set()); // Set of school IDs with expanded followup section
  const [editingFollowupDate, setEditingFollowupDate] = useState(null); // { schoolId, taskId }
  const [editLeadData, setEditLeadData] = useState({
    offering: '',
    selected_offerings: [],
    training_type: '', // teacher_training, student_training
    grades_from: '',
    grades_to: '',
    program_type: 'lab_setup', // lab_setup or per_student
    student_count: '',
    student_count_label: '',
    lab_kit_count: 30,
    kit_ratio: '1:2', // 1 kit per 2 students
    min_students: 800,
    grade_pricing: [{ grade: '', price_per_student: '' }],
    additional_services: [{ item: '', qty: '', price: '' }],
    book_samples_given: '',
    book_samples_qty: '',
    book_type: 'individual', // individual or shared
    course_type: 'only_robotics', // only_robotics or robotics_coding_ai
    model: 'in_timetable', // in_timetable or after_school
    pricing_type: 'per_student', // per_student, fixed, both
    fixed_price: '',
    notes: '',
    school_contacts: [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }],
  });
  const [showRenewalMeetingModal, setShowRenewalMeetingModal] = useState(null);
  const [renewalMeetingData, setRenewalMeetingData] = useState({ date: null, time: '', type: 'offline', notes: '', link: '', address: '' });
  const [showRenewalConvertModal, setShowRenewalConvertModal] = useState(null);
  // Extra Students — quick-add batches that generate a pending payment tranche.
  // Shared between the Onboard (converted/active edit) and Renewal Convert
  // (renewal_meeting/renewed) modals. Each entry: { grade, students,
  // price_per_student, notes, date, increment_existing }.
  const [extraStudentsEntries, setExtraStudentsEntries] = useState([]);
  const [savingExtraStudents, setSavingExtraStudents] = useState(false);
  const [schoolPoData, setSchoolPoData] = useState(null);  // PO data from ProcureWay
  const [loadingPoData, setLoadingPoData] = useState(false);
  const [syncingExpenses, setSyncingExpenses] = useState(false);
  const [showRaisePODialog, setShowRaisePODialog] = useState(false);
  const [poTargetSchool, setPoTargetSchool] = useState(null);
  const [poPreviewProducts, setPoPreviewProducts] = useState([]);
  const [poVendorCatalog, setPoVendorCatalog] = useState([]);
  const [loadingPoPreview, setLoadingPoPreview] = useState(false);
  const [poPreviewLoaded, setPoPreviewLoaded] = useState(false);
  const [newPoProduct, setNewPoProduct] = useState({ product_id: '', product_name: '', quantity: '' });
  const [poDeliveryDate, setPoDeliveryDate] = useState('');
  const [poMeta, setPoMeta] = useState({ delivery_address: '', contact_person: '', contact_number: '', notes: '' });
  const [raisingPO, setRaisingPO] = useState(false);
  const [renewalConvertData, setRenewalConvertData] = useState({
    offering: '',
    model: '',
    book_type: '',
    kit_type: '',
    lab_kit_count: '', // Number of lab kits (when kit_type is lab_setup)
    course_type: '', // only_robotics, robotics_coding_ai
    training_type: '',
    pricing_type: 'per_student', // 'per_student', 'fixed', 'both'
    fixed_price: '',
    grade_pricing: [{ grade: '', price_per_student: '' }],
    total_students: 0,
    total_amount: 0,
    school_contacts: [{ name: '', phone_number: '', country_code: '+91', email: '', role: '', is_primary: true }],
    payment_mode: 'from_school',
    payment_method: '',
    payment_tranches: [{ amount: '', percentage: '', date: '', notes: '' }],
    distributor_name: '',
    distributor_address: '',
    distributor_gstin: '',
    distributor_contact_email: '',
    distributor_contact_number: '',
    deadline_date: '', // Deadline for online payments
    contract_start: '',
    contract_end: '',
    mou_url: '',
    parent_circular_url: '',
    payment_link: '',
    // School share fields
    school_share_type: 'none', // 'none', 'percentage', 'amount'
    school_share_calc: 'lumpsum', // 'per_student', 'lumpsum'
    school_share_value: '',
    school_share_amount: 0,
    // GP share fields
    gp_share_type: 'none', // 'none', 'percentage', 'amount'
    gp_share_calc: 'lumpsum', // 'per_student', 'lumpsum'
    gp_share_value: '',
    gp_share_amount: 0,
    address: '', // School address
    state: '' // School state for GST determination
  });
  const [uploadingRenewalMOU, setUploadingRenewalMOU] = useState(false);
  const [meetingDoneData, setMeetingDoneData] = useState({ 
    notes: '', 
    quoted_price: '',
    followup_type: '', // 'message' or 'meeting'
    followup_date: null, 
    followup_time: '',
    sendFollowupEmail: true,
  });
  const [newMeetingData, setNewMeetingData] = useState({ date: null, time: '', type: 'offline', notes: '' });
  const [newComment, setNewComment] = useState('');
  
  // Relationship Manager & Ticket states
  const [showAssignRMModal, setShowAssignRMModal] = useState(null);
  const [relationshipManagers, setRelationshipManagers] = useState([]);
  const [showRaiseTicketModal, setShowRaiseTicketModal] = useState(null);
  const [ticketData, setTicketData] = useState({ 
    query_type: '', related_to: '', subject: '', description: '', priority: 'medium', 
    contact_name: '', contact_phone: '', contact_email: '', source: 'school_crm',
    user_type: 'school' // school, teacher, student
  });
  
  // Ticket Attachments & Voice Note
  const [ticketAttachments, setTicketAttachments] = useState([]);
  const [ticketRecording, setTicketRecording] = useState(false);
  const [ticketAudioBlob, setTicketAudioBlob] = useState(null);
  const [ticketAudioUrl, setTicketAudioUrl] = useState(null);
  const [ticketRecordTime, setTicketRecordTime] = useState(0);
  const [ticketUploading, setTicketUploading] = useState(false);
  const ticketMediaRecorderRef = useRef(null);
  const ticketAudioChunksRef = useRef([]);
  const ticketRecordingIntervalRef = useRef(null);
  const ticketAudioPlayerRef = useRef(null);
  const ticketFileInputRef = useRef(null);
  
  // Document upload states
  const [showDocumentsModal, setShowDocumentsModal] = useState(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [deletingDocIdx, setDeletingDocIdx] = useState(null);
  const uploadingDocRef = useRef(false);
  const deletingDocRef = useRef(false);
  const uploadingWorkflowMouRef = useRef(false);

  // Send School Sample (Vendor Panel) states
  const [showSendSampleModal, setShowSendSampleModal] = useState(null);
  const [sendSampleData, setSendSampleData] = useState({
    delivery_address: '',
    contact_number: '',
    contact_person: '',
    delivery_date: '',
    quantity: 1,
    notes: ''
  });
  const [sendingSample, setSendingSample] = useState(false);
  
  // View/Edit states
  const [editMode, setEditMode] = useState(false);
  const [editData, setEditData] = useState({ school_name: '', contact_name: '', phone: '', email: '', meeting_date: '', meeting_time: '', notes: '', school_contacts: [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }] });
  const [viewComment, setViewComment] = useState('');
  
  // School History states
  const [schoolHistory, setSchoolHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [showHistoryTab, setShowHistoryTab] = useState(false);
  
  // Bulk Import states
  const [bulkImportData, setBulkImportData] = useState([]);
  const [bulkImportFile, setBulkImportFile] = useState(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkImportErrors, setBulkImportErrors] = useState([]);
  
  // Autocomplete states
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState([]);
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteField, setAutocompleteField] = useState('');
  const [autocompleteContactIdx, setAutocompleteContactIdx] = useState(0);
  
  // Form states
  const [rescheduleData, setRescheduleData] = useState({ date: null, time: '', meeting_type: 'offline', reason: '' });
  const [convertData, setConvertData] = useState({ 
    amount: '', 
    model: '', 
    book_type: '', 
    kit_type: '', 
    lab_kit_count: '', // Number of lab kits (when kit_type is lab_setup)
    course_type: '', // only_robotics, robotics_coding_ai
    training_type: '',
    programs: [],
    address: '',
    state: ''
  });
  const [followupData, setFollowupData] = useState({ 
    followup_type: '', // 'message' or 'meeting'
    date: null, 
    time: '',
    comment: '', 
    auto_email: false,
    mode: '', // 'online' or 'offline' (for meeting only)
    meeting_link: '', // if online
    address: '' // if offline
  });
  const [meetingDoneEmailState, setMeetingDoneEmailState] = useState({
    selectedTemplate: null, // 'next_steps' | 'confirmation' | 'custom'
    subject: '',
    body_html: '',
    sending: false,
    sent: false
  });
  const [showTimetableBuilder, setShowTimetableBuilder] = useState(null); // schoolId when open
  const [timetableFormLocal, setTimetableFormLocal] = useState({
    session_mode: 'offline', start_date: '', end_date: '',
    days_of_week: [], time_slots: {}, sessions_per_week: '', timetable_status: 'active', notes: '', educator_id: ''
  });
  const [checkinEducators, setCheckinEducators] = useState([]);
  const [checkinEducatorsLoading, setCheckinEducatorsLoading] = useState(false);
  const [savingTimetable, setSavingTimetable] = useState(false);
  const [showSessionsModal, setShowSessionsModal] = useState(null);
  const [sessionsData, setSessionsData] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsMeta, setSessionsMeta] = useState({});
  const [sessionsFilter, setSessionsFilter] = useState({ status: '', start_date: '', end_date: '' });
  const [editingSession, setEditingSession] = useState(null);
  const [sessionEditForm, setSessionEditForm] = useState({});
  // Full edit session modal
  const [showEditSessionModal, setShowEditSessionModal] = useState(null); // session object
  const [editSessionFullForm, setEditSessionFullForm] = useState({});
  // Standalone timetable editor
  const [showStandaloneTimetableModal, setShowStandaloneTimetableModal] = useState(null); // school object
  const [standaloneTimetableLoading, setStandaloneTimetableLoading] = useState(false);
  const [allSchoolTimetables, setAllSchoolTimetables] = useState([]); // array of timetables for the current school
  const [activeTimetableId, setActiveTimetableId] = useState(null);   // id being edited (null = new)
  // Contact Management Filters
  const [contactCityFilter, setContactCityFilter] = useState('all');
  const [contactRoleFilter, setContactRoleFilter] = useState('all');
  const [contactStageFilter, setContactStageFilter] = useState('all');
  const [onboardData, setOnboardData] = useState({
    offering: '', // Select from offerings
    model: '',
    book_type: '', // individual_books, no_books
    kit_type: '', // lab_setup, individual, no_kit
    lab_kit_count: '', // Number of lab kits (when kit_type is lab_setup)
    course_type: '', // only_robotics, robotics_coding_ai
    training_type: '', // student_training, teacher_training
    pricing_type: 'per_student', // 'per_student', 'fixed', 'both'
    fixed_price: '',
    grade_pricing: [{ grade: '', price_per_student: '' }],
    total_students: 0,
    total_amount: 0,
    school_contacts: [{ name: '', phone_number: '', country_code: '+91', email: '', role: '', is_primary: true }],
    // Payment details
    payment_mode: 'from_school', // from_school, from_student, online
    payment_method: '', // cheque, neft, online, cash
    payment_tranches: [{ amount: '', percentage: '', date: '', notes: '' }],
    distributor_name: '',
    distributor_address: '',
    distributor_gstin: '',
    distributor_contact_email: '',
    distributor_contact_number: '',
    deadline_date: '', // Deadline for online payments
    contract_start: '',
    contract_end: '',
    mou_url: '', // MOU document upload
    parent_circular_url: '', // Parent circular URL (for from_student payment mode)
    payment_link: '', // Payment link (for online payment method)
    is_draft: false,
    // School Share and GP Share fields
    school_share_type: 'none', // 'none', 'percentage', 'amount'
    school_share_calc: 'lumpsum', // 'per_student', 'lumpsum'
    school_share_value: '',
    school_share_amount: 0,
    gp_share_type: 'none', // 'none', 'percentage', 'amount'
    gp_share_calc: 'lumpsum', // 'per_student', 'lumpsum'
    gp_share_value: '',
    gp_share_amount: 0,
  });
  const [editOnboardData, setEditOnboardData] = useState(null);
  const [offerings, setOfferings] = useState([]);
  const [uploadingMOU, setUploadingMOU] = useState(false);
  const [generatingMOU, setGeneratingMOU] = useState(false);
  const [generatingEditMOU, setGeneratingEditMOU] = useState(false);
  const [generatingParentCircular, setGeneratingParentCircular] = useState(false);
  const lastOnboardInquiryId = useRef(null);
  // Email modal states
  const [showEmailModal, setShowEmailModal] = useState(null); // school inquiry object
  const [emailModalType, setEmailModalType] = useState('introduction');
  const [emailModalTaskId, setEmailModalTaskId] = useState(null);
  const [emailModalCustomMsg, setEmailModalCustomMsg] = useState('');
  const [emailModalToEmail, setEmailModalToEmail] = useState('');
  // Preview + editable-recipient fields (Feb 2026).
  const [emailModalAdditionalTo, setEmailModalAdditionalTo] = useState('');
  const [emailModalCc, setEmailModalCc] = useState('');
  const [emailModalReplyTo, setEmailModalReplyTo] = useState('');
  const [emailModalSubject, setEmailModalSubject] = useState('');
  const [emailModalBodyHtml, setEmailModalBodyHtml] = useState('');
  const [emailModalPreviewLoading, setEmailModalPreviewLoading] = useState(false);
  const [emailModalEditingBody, setEmailModalEditingBody] = useState(false);
  const [emailModalSending, setEmailModalSending] = useState(false);
  // Offering Brochure email states
  const [brochureCatalog, setBrochureCatalog] = useState([]);
  const [emailModalBrochureIds, setEmailModalBrochureIds] = useState([]);
  const [emailModalMatchedBrochureIds, setEmailModalMatchedBrochureIds] = useState([]);
  const [emailModalBrochuresLoading, setEmailModalBrochuresLoading] = useState(false);
  const [previewingBrochureId, setPreviewingBrochureId] = useState(null);

  const [newLead, setNewLead] = useState({
    school_name: '',
    contact_name: '',
    contact_role: '',
    phone: '',
    countryCode: '+91',
    email: '',
    location: '',
    address: '',
    board: '',
    student_count: '',
    student_count_tier: '',   // '100-300' | '300-500' | ... | '1500+' | 'other'
    meeting_type: 'offline',
    meeting_date: null,
    meeting_time: '',
    source: 'manual',
    referred_by: '',
    notes: '',
    quoted_price: '',
    quoted_price_mode: 'fixed', // 'fixed' | 'per_student'
    selected_offerings: [],
    book_samples_given: '',
    book_samples_qty: '',
    assign_option: 'self',   // 'self' | 'admin' | 'gp'
    assigned_gp_id: '',      // used when assign_option === 'gp'
    is_upsell: false,        // set to true when picked from existing-school autocomplete
    parent_inquiry_id: '',   // links this upsell to the original school inquiry
    sendIntroEmail: false,
    school_contacts: [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }]
  });

  useEffect(() => {
    const cachedAvailable = hasCachedData('/schools/inquiries');
    fetchInquiries({ background: cachedAvailable }); // if cached, revalidate silently in background!
    // Load core metadata first, then secondary lookups to avoid Render 429 burst limits
    Promise.allSettled([
      fetchTeamUsers(),
      fetchOfferings(),
    ]).finally(() => {
      setTimeout(() => {
        Promise.allSettled([
          fetchRelationshipManagers(),
          fetchLmsSyncStatus(),
        ]);
      }, 150);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Extract deduplicated contacts from all schools for Contact Management tab
  useEffect(() => {
    const contacts = [];
    inquiries.forEach((school) => {
      const storedList =
        (Array.isArray(school.onboarding_data?.school_contacts) && school.onboarding_data.school_contacts.length > 0
          ? school.onboarding_data.school_contacts
          : school.school_contacts) || [];
      const seenKeys = new Set();
      let hasPrimaryFlag = storedList.some((c) => c?.is_primary);
      const topDigits = digitsTail10(school.phone);

      storedList.forEach((c, idx) => {
        const phoneStr = c?.phone || combineContactPhone(c);
        if (!c?.name && !phoneStr) return;
        const pKey = digitsTail10(phoneStr);
        const eKey = c?.email && !c.email.endsWith('@school.oll') ? c.email.toLowerCase() : '';
        const key = pKey ? `p:${pKey}` : (eKey ? `e:${eKey}` : `n:${(c?.name || '').toLowerCase()}`);
        if (seenKeys.has(key)) return;
        seenKeys.add(key);

        const matchesTopPrimary = !hasPrimaryFlag && (
          (topDigits && pKey === topDigits) ||
          (school.contact_name && (c?.name || '').trim().toLowerCase() === school.contact_name.trim().toLowerCase()) ||
          idx === 0
        );
        const isPrimary = Boolean(c?.is_primary || matchesTopPrimary);
        if (isPrimary) hasPrimaryFlag = true;

        contacts.push({
          id: `${school.id}-contact-${idx}`,
          name: c?.name || '',
          phone: phoneStr,
          email: c?.email || '',
          role: c?.role || (isPrimary ? 'Primary Contact' : 'Additional Contact'),
          is_primary: isPrimary,
          school_id: school.id,
          school_name: school.school_name,
          school_status: school.status,
          birthday: c?.birthday || (isPrimary ? school.contact_birthday || '' : ''),
          anniversary: c?.anniversary || (isPrimary ? school.contact_anniversary || '' : ''),
          notes: c?.notes || (isPrimary ? school.contact_notes || '' : ''),
        });
      });

      const primaryKey = topDigits ? `p:${topDigits}` : (school.contact_name ? `n:${school.contact_name.trim().toLowerCase()}` : '');
      if (school.contact_name && school.phone && (!primaryKey || !seenKeys.has(primaryKey))) {
        contacts.push({
          id: `${school.id}-primary`,
          name: school.contact_name,
          phone: school.phone,
          email: school.email || '',
          role: school.contact_role || 'Primary Contact',
          is_primary: true,
          school_id: school.id,
          school_name: school.school_name,
          school_status: school.status,
          birthday: school.contact_birthday || '',
          anniversary: school.contact_anniversary || '',
          notes: school.contact_notes || '',
        });
      }
    });
    setAllContacts(contacts);
  }, [inquiries]);

  // Fetch school history when viewing a school
  useEffect(() => {
    const fetchSchoolHistory = async () => {
      if (!viewInquiry?.id) {
        setSchoolHistory([]);
        return;
      }
      setLoadingHistory(true);
      try {
        const response = await fetchClient.get(`${API}/schools/${viewInquiry.id}/history`, {
          headers: getAuthHeaders()
        });
        setSchoolHistory(response.data?.history || []);
      } catch (error) {
        console.error('Failed to fetch school history:', error);
        setSchoolHistory([]);
      } finally {
        setLoadingHistory(false);
      }
    };
    fetchSchoolHistory();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewInquiry?.id]);

  // Auto-fetch full onboarding workflow & PO data when onboarding workflow modal opens
  useEffect(() => {
    const loadWorkflowAndPoData = async () => {
      if (!showOnboardingWorkflowModal?.id) {
        setSchoolPoData(null);
        dirtyWorkflowStepsRef.current = {};
        setHasUnsavedWorkflowChanges(false);
        return;
      }
      const schoolId = showOnboardingWorkflowModal.id;
      dirtyWorkflowStepsRef.current = {};
      setHasUnsavedWorkflowChanges(false);
      setLoadingPoData(true);
      try {
        const [wfRes, poRes] = await Promise.all([
          fetchClient.get(`${API}/schools/${schoolId}/onboarding`, { headers: getAuthHeaders() }),
          fetchClient.get(`${API}/schools/${schoolId}/onboarding-po-info`, { headers: getAuthHeaders() }).catch(() => ({ data: null })),
        ]);
        const freshWorkflow = wfRes.data?.workflow;
        const freshPo = poRes?.data;
        setSchoolPoData(freshPo);

        let latestWorkflow = freshWorkflow;
        // If we have PO data with delivery info, auto-update the kit_delivery step if empty
        if (freshPo?.has_po && (freshPo?.delivery_date || freshPo?.tracking_link)) {
          const kitDeliveryStep = freshWorkflow?.steps?.kit_delivery;
          if (kitDeliveryStep && !kitDeliveryStep?.data?.po_number) {
            await fetchClient.patch(`${API}/schools/${schoolId}/onboarding-step/kit_delivery`, {
              data: {
                delivery_date: freshPo.delivery_date || kitDeliveryStep?.data?.delivery_date || '',
                dispatch_date: freshPo.dispatch_date || kitDeliveryStep?.data?.dispatch_date || '',
                tracking_link: freshPo.tracking_link || freshPo.public_tracking_url || kitDeliveryStep?.data?.tracking_link || '',
                po_number: freshPo.po_number,
                po_status: freshPo.po_status,
                vendor_name: freshPo.vendor_name
              }
            }, { headers: getAuthHeaders() });
            const refreshed = await fetchClient.get(`${API}/schools/${schoolId}/onboarding`, { headers: getAuthHeaders() });
            latestWorkflow = refreshed.data?.workflow || freshWorkflow;
          }
        }

        if (latestWorkflow) {
          setShowOnboardingWorkflowModal(prev => (prev && prev.id === schoolId ? {
            ...prev,
            onboarding_workflow: latestWorkflow,
            po_requests: wfRes.data?.po_requests || prev.po_requests || [],
            onboarding_data: wfRes.data?.onboarding_data || prev.onboarding_data,
          } : prev));
        }
      } catch (error) {
        console.error('Failed to fetch onboarding workflow / PO data:', error);
        setSchoolPoData(null);
      } finally {
        setLoadingPoData(false);
      }
    };
    loadWorkflowAndPoData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showOnboardingWorkflowModal?.id]);

  // Get this week's data for dashboard
  const getThisWeekData = () => {
    const today = new Date();
    const startOfWeek = new Date(today);
    startOfWeek.setDate(today.getDate() - today.getDay());
    startOfWeek.setHours(0, 0, 0, 0);
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);
    endOfWeek.setHours(23, 59, 59, 999);

    // For followups, use next 7 days from today
    const startOfToday = new Date(today);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfNext7Days = new Date(today);
    endOfNext7Days.setDate(today.getDate() + 7);
    endOfNext7Days.setHours(23, 59, 59, 999);

    // Regular meetings (from new leads)
    const regularMeetings = inquiries.filter(i => {
      if (!i.meeting_date) return false;
      const meetingDate = new Date(i.meeting_date);
      return meetingDate >= startOfWeek && meetingDate <= endOfWeek;
    });

    // Renewal meetings (from renewal_meeting status schools)
    const renewalMeetings = inquiries.filter(i => {
      if (!i.renewal_meeting_date || i.status !== 'renewal_meeting') return false;
      const meetingDate = new Date(i.renewal_meeting_date);
      return meetingDate >= startOfWeek && meetingDate <= endOfWeek;
    }).map(i => ({
      ...i,
      meeting_date: i.renewal_meeting_date,
      meeting_time: i.renewal_meeting_time,
      meeting_type: i.renewal_meeting_type,
      is_renewal_meeting: true
    }));

    // Combine and sort all meetings
    const meetings = [...regularMeetings, ...renewalMeetings]
      .sort((a, b) => new Date(a.meeting_date) - new Date(b.meeting_date));

    // Legacy followups (from followup_date field) - use next 7 days
    // Only include new leads and meeting_done; exclude converted/active/archived etc.
    const followupStatuses = ['new', 'meeting_done'];
    const legacyFollowups = inquiries.filter(i => {
      if (!i.followup_date) return false;
      if (!followupStatuses.includes(i.status)) return false;
      const followupDate = new Date(i.followup_date);
      return followupDate >= startOfToday && followupDate <= endOfNext7Days;
    }).map(i => ({
      ...i,
      type: 'legacy',
      task_label: 'Scheduled Followup'
    }));

    // Scheduled followup tasks (from followup_tasks array) - use next 7 days
    const scheduledFollowups = [];
    const taskLabels = { followup_1: 'F1: OLL Program', followup_2: 'F2: Partner Schools', followup_3: 'F3: Admissions +15%', followup_4: 'F4: Last Note' };
    inquiries.forEach(i => {
      // Only include new leads and meeting_done
      if (!followupStatuses.includes(i.status)) return;
      if (i.followup_tasks && Array.isArray(i.followup_tasks)) {
        i.followup_tasks.forEach(task => {
          if (task.status === 'pending') {
            const taskDate = new Date(task.scheduled_date);
            if (taskDate >= startOfToday && taskDate <= endOfNext7Days) {
              scheduledFollowups.push({
                ...i,
                followup_date: task.scheduled_date,
                type: 'scheduled_task',
                task_id: task.id,
                task_label: taskLabels[task.email_type] || task.email_type,
                email_type: task.email_type
              });
            }
          }
        });
      }
    });

    // Combine all followups
    const followups = [...legacyFollowups, ...scheduledFollowups]
      .sort((a, b) => new Date(a.followup_date) - new Date(b.followup_date));

    // Additional meetings (stored in meetings array)
    const additionalMeetings = [];
    inquiries.forEach(i => {
      if (i.meetings && Array.isArray(i.meetings)) {
        i.meetings.forEach(m => {
          const mDate = new Date(m.date);
          if (mDate >= startOfWeek && mDate <= endOfWeek) {
            additionalMeetings.push({
              ...m,
              school_id: i.id,
              school_name: i.school_name,
              contact_name: i.contact_name,
              phone: i.phone
            });
          }
        });
      }
    });

    return { meetings, followups, additionalMeetings };
  };

  const fetchTeamUsers = async () => {
    try {
      const response = await fetchClient.get(`${API}/team-users`, {
        headers: getAuthHeaders()
      });
      setTeamUsers(response.data || []);
    } catch (error) {
      console.error('Failed to fetch team users:', error);
    }
  };

  const fetchOfferings = async () => {
    try {
      const response = await fetchClient.get(`${API}/school-offerings`);
      const list = Array.isArray(response.data) ? response.data : [];
      setOfferings(list);
      try { sessionStorage.setItem('oll_school_offerings', JSON.stringify(list)); } catch { /* noop */ }
    } catch (error) {
      try {
        const cached = JSON.parse(sessionStorage.getItem('oll_school_offerings') || '[]');
        if (Array.isArray(cached) && cached.length > 0) {
          setOfferings(cached);
          return;
        }
      } catch { /* noop */ }
      console.error('Failed to fetch offerings:', error);
    }
  };

  const normalizeModelDisplay = (val) => {
    const raw = String(val || '').trim().toLowerCase();
    if (!raw) return '';
    if (['compulsory', 'in_timetable', 'in timetable'].includes(raw)) return 'In Timetable';
    if (['optional', 'after_school', 'after school'].includes(raw)) return 'After School';
    return String(val || '').replace(/_/g, ' ');
  };

  const normalizeEditModel = (val) => {
    const raw = String(val || '').trim().toLowerCase();
    if (['optional', 'after_school', 'after school'].includes(raw)) return 'after_school';
    return 'in_timetable';
  };

  const calcAdditionalServicesTotal = (services) => {
    if (!Array.isArray(services)) return 0;
    return services.reduce((sum, s) => {
      const price = parseFloat(s?.price);
      if (!price || Number.isNaN(price) || price <= 0) return sum;
      const hasQty = s?.qty !== '' && s?.qty !== null && s?.qty !== undefined;
      const qty = hasQty ? (parseFloat(s.qty) || 0) : 1;
      return sum + (qty * price);
    }, 0);
  };

  const KIT_RATIO_OPTIONS = [
    { value: '1:1', label: '1:1 (1 Kit per Student)' },
    { value: '1:2', label: '1:2 (1 Kit per 2 Students)' },
    { value: '1:3', label: '1:3 (1 Kit per 3 Students)' },
    { value: '1:4', label: '1:4 (1 Kit per 4 Students)' },
    { value: '1:5', label: '1:5 (1 Kit per 5 Students)' },
  ];

  const parseKitRatioDenom = (ratio) => {
    const m = String(ratio || '1:2').match(/1\s*:\s*(\d+)/);
    return m ? Math.max(1, parseInt(m[1], 10)) : 2;
  };

  const calcKitsFromStudents = (students, ratio) => {
    const count = parseInt(students, 10) || 0;
    if (count <= 0) return '';
    return Math.ceil(count / parseKitRatioDenom(ratio));
  };

  const calcOnboardingPricing = (data) => {
    if (!data) return { totalStudents: 0, programBase: 0, additionalCost: 0, subtotal: 0, gstAmt: 0, grandTotal: 0 };
    const grades = data.grade_pricing || [];
    const totalStudents = grades.reduce((sum, g) => sum + (parseInt(g.students, 10) || 0), 0);
    let programBase = 0;
    if (data.pricing_type === 'per_student' || data.pricing_type === 'both' || !data.pricing_type) {
      programBase += grades.reduce((sum, g) => sum + ((parseInt(g.students, 10) || 0) * (parseFloat(g.price_per_student) || 0)), 0);
    }
    if (data.pricing_type === 'fixed' || data.pricing_type === 'both') {
      programBase += parseFloat(data.fixed_price) || 0;
    }
    const additionalCost = calcAdditionalServicesTotal(data.additional_services);
    const subtotal = programBase + additionalCost;
    const gstAmt = data.gst_type === 'exclusive_18' ? Math.round(subtotal * 0.18) : 0;
    const grandTotal = subtotal + gstAmt;
    return { totalStudents, programBase, additionalCost, subtotal, gstAmt, grandTotal };
  };

  // Helper to open conversion modal with pre-populated data from inquiry
  const openConversionModal = (inquiry) => {
    // If reopening the same inquiry (e.g. user closed without saving), keep in-memory state
    if (lastOnboardInquiryId.current === inquiry.id && showOnboardModal === null) {
      setShowOnboardModal(inquiry);
      return;
    }
    lastOnboardInquiryId.current = inquiry.id;
    // Pre-populate onboardData with existing inquiry data
    // Check both onboarding_data and proposal_data for saved values
    const existingOnboardData = inquiry.onboarding_data || {};
    const proposalData = inquiry.proposal_data || {};
    
    // Map book_type values from proposal_data format to onboarding format
    const mapBookType = (val) => {
      if (!val) return '';
      if (val === 'individual') return 'individual_books';
      if (val === 'shared') return 'no_books';
      return val; // Already in correct format
    };
    
    // Map model values from proposal_data/legacy format to onboarding format
    const mapModel = (val) => {
      if (!val) return '';
      return normalizeModelDisplay(val);
    };
    
    // Map kit_type from program_type
    const mapKitType = (programType) => {
      if (programType === 'lab_setup') return 'lab_setup';
      if (programType === 'per_student') return 'individual';
      return '';
    };
    
    setOnboardData({
      offering: existingOnboardData.offering || proposalData.offering || inquiry.selected_offerings?.[0] || '',
      model: existingOnboardData.model || mapModel(proposalData.model) || '',
      book_type: existingOnboardData.book_type || mapBookType(proposalData.book_type) || '',
      kit_type: existingOnboardData.kit_type || mapKitType(proposalData.program_type) || '',
      lab_kit_count: existingOnboardData.lab_kit_count || proposalData.lab_kit_count || '',
      kit_ratio: existingOnboardData.kit_ratio || proposalData.kit_ratio || '1:2',
      course_type: existingOnboardData.course_type || proposalData.course_type || '',
      training_type: existingOnboardData.training_type || proposalData.training_type || '',
      pricing_type: existingOnboardData.pricing_type || proposalData.pricing_type || 'per_student',
      fixed_price: existingOnboardData.fixed_price || proposalData.fixed_price || '',
      grade_pricing: existingOnboardData.grade_pricing?.length > 0 
        ? existingOnboardData.grade_pricing 
        : (proposalData.grade_pricing?.length > 0 ? proposalData.grade_pricing.map(gp => ({
            grade: gp.grade || '',
            students: gp.students || '',
            price_per_student: gp.price_per_student || ''
          })) : [{ grade: '', students: '', price_per_student: '' }]),
      total_students: existingOnboardData.total_students || 0,
      total_amount: existingOnboardData.total_amount || inquiry.quoted_price || 0,
      school_contacts: buildEditableContacts(inquiry, [
        existingOnboardData.school_contacts,
        inquiry.school_contacts,
        proposalData.school_contacts,
      ]),
      // Cascade fallback: onboarding_data.school_address → proposal_data.school_address →
      // top-level inquiry.address (full postal address saved by Add Lead) → inquiry.location (city only).
      school_address: existingOnboardData.school_address || proposalData.school_address || inquiry.address || inquiry.location || '',
      additional_services: existingOnboardData.additional_services?.length > 0
        ? existingOnboardData.additional_services
        : (proposalData.additional_services?.length > 0
            ? proposalData.additional_services
            : [{ item: '', qty: '', price: '' }]),
      gst_type: existingOnboardData.gst_type || '',
      payment_mode: existingOnboardData.payment_mode || 'from_school',
      payment_method: existingOnboardData.payment_method || '',
      payment_tranches: existingOnboardData.payment_tranches?.length > 0 
        ? existingOnboardData.payment_tranches 
        : [{ amount: '', percentage: '', date: '', notes: '' }],
      distributor_name: existingOnboardData.distributor_name || '',
      distributor_address: existingOnboardData.distributor_address || '',
      distributor_gstin: existingOnboardData.distributor_gstin || '',
      distributor_contact_email: existingOnboardData.distributor_contact_email || '',
      distributor_contact_number: existingOnboardData.distributor_contact_number || '',
      deadline_date: existingOnboardData.deadline_date || '',
      contract_start: existingOnboardData.contract_start || '',
      contract_end: existingOnboardData.contract_end || '',
      mou_url: existingOnboardData.mou_url || '',
      parent_circular_url: existingOnboardData.parent_circular_url || '',
      payment_link: existingOnboardData.payment_link || '',
      is_draft: false,
      school_share_type: existingOnboardData.school_share_type || 'none',
      school_share_calc: existingOnboardData.school_share_calc || 'lumpsum',
      school_share_value: existingOnboardData.school_share_value || '',
      school_share_amount: existingOnboardData.school_share_amount || 0,
      gp_share_type: existingOnboardData.gp_share_type || 'none',
      gp_share_calc: existingOnboardData.gp_share_calc || 'lumpsum',
      gp_share_value: existingOnboardData.gp_share_value || '',
      gp_share_amount: existingOnboardData.gp_share_amount || 0,
      // Store school identity fields in onboardData as fallback for PDF generation
      _school_name: inquiry.school_name || inquiry.name || '',
      _school_id: inquiry.id,
    });
    setShowOnboardModal(inquiry);
  };

  const resolveNumericStudentCount = (rawCount, tier) => {
    const rawStr = String(rawCount || '').trim();
    if (/^\d+$/.test(rawStr)) return { numeric: rawStr, label: '' };
    const tierKey = rawStr || String(tier || '').trim();
    if (!tierKey) return { numeric: '', label: '' };
    const preset = STUDENT_COUNT_TIERS.find((t) => t.value === tierKey);
    if (preset && preset.midpoint) return { numeric: String(preset.midpoint), label: tierKey };
    const rangeMatch = tierKey.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      const mid = Math.round((parseInt(rangeMatch[1], 10) + parseInt(rangeMatch[2], 10)) / 2);
      return { numeric: String(mid), label: tierKey };
    }
    const plusMatch = tierKey.match(/^(\d+)\s*\+$/);
    if (plusMatch) {
      return { numeric: plusMatch[1], label: tierKey };
    }
    return { numeric: '', label: tierKey };
  };

  // Helper to open Edit Lead / Edit Proposal modal with full pre-populated data from the school record
  const openEditLeadModal = (inquiry) => {
    const pd = inquiry.proposal_data || {};
    const ob = inquiry.onboarding_data || {};
    const existingData = Object.keys(pd).length > 0 ? pd : ob;

    const mergedOfferings = normalizeOfferingsList(
      pd.selected_offerings,
      inquiry.selected_offerings,
      pd.offering,
      ob.selected_offerings,
      ob.offering,
      inquiry.programs_interested
    );
    const primaryOffering = mergedOfferings[0] || existingData.offering || '';

    const gradesFrom = existingData.grades_from || inquiry.grades_from || 'Jr. Kg';
    const gradesTo = existingData.grades_to || inquiry.grades_to || '10th';

    const quotedVal = inquiry.quoted_price !== undefined && inquiry.quoted_price !== null && String(inquiry.quoted_price).trim() !== ''
      ? String(inquiry.quoted_price).trim()
      : '';
    const inferredPricingType = existingData.pricing_type
      || (quotedVal ? (inquiry.quoted_price_mode === 'per_student' ? 'per_student' : 'fixed') : 'per_student');
    const initialFixedPrice = existingData.fixed_price !== undefined && existingData.fixed_price !== ''
      ? String(existingData.fixed_price)
      : (quotedVal && inferredPricingType !== 'per_student' ? quotedVal : '');

    // Ensure grade_pricing has proper structure and pre-fills quoted per-student price if saved on lead
    let gradePricing = existingData.grade_pricing;
    if (!gradePricing || !Array.isArray(gradePricing) || gradePricing.length === 0) {
      if (quotedVal && inquiry.quoted_price_mode === 'per_student') {
        gradePricing = [{ grade: gradeRangeShorthand(gradesFrom, gradesTo) || '1-10', price_per_student: quotedVal }];
      } else {
        gradePricing = [{ grade: '', price_per_student: '' }];
      }
    }

    const rawStudentSrc = existingData.student_count || existingData.total_students || inquiry.student_count || inquiry.total_students || inquiry.school_size || '';
    const { numeric: initialStudents, label: studentLabel } = resolveNumericStudentCount(rawStudentSrc, inquiry.student_count_tier);
    const initialRatio = existingData.kit_ratio || '1:2';
    const initialKitCount = existingData.lab_kit_count || (initialStudents ? calcKitsFromStudents(initialStudents, initialRatio) : 30);

    const inferredProgramType = existingData.program_type
      || (existingData.kit_type === 'student_kit' ? 'per_student' : '')
      || (mergedOfferings.some((o) => /individual kit/i.test(o)) ? 'per_student' : 'lab_setup');
    const inferredTrainingType = (existingData.training_type && existingData.training_type !== 'both')
      ? existingData.training_type
      : (mergedOfferings.some((o) => /with teacher/i.test(o)) ? 'student_training' : 'teacher_training');
    const inferredCourseType = existingData.course_type
      || (mergedOfferings.some((o) => /coding|ict|ct\s*&\s*ai|computational/i.test(o)) ? 'robotics_coding_ai' : 'only_robotics');
    const inferredModel = normalizeEditModel(
      existingData.model || inquiry.model || (mergedOfferings.some((o) => /after school/i.test(o)) ? 'after_school' : '')
    );

    const rawContacts = buildEditableContacts(inquiry, [
      inquiry.school_contacts,
      pd.school_contacts,
      ob.school_contacts,
    ]);

    setEditLeadData({
      offering: primaryOffering,
      selected_offerings: mergedOfferings,
      training_type: inferredTrainingType,
      grades_from: gradesFrom,
      grades_to: gradesTo,
      program_type: inferredProgramType,
      student_count: initialStudents,
      student_count_label: studentLabel,
      lab_kit_count: initialKitCount,
      kit_ratio: initialRatio,
      min_students: existingData.min_students ?? 800,
      grade_pricing: gradePricing,
      additional_services: existingData.additional_services?.length > 0
        ? existingData.additional_services
        : [{ item: '', qty: '', price: '' }],
      book_samples_given: inquiry.book_samples_given || existingData.book_samples_given || '',
      book_samples_qty: inquiry.book_samples_qty ?? existingData.book_samples_qty ?? '',
      book_type: existingData.book_type || 'individual',
      course_type: inferredCourseType,
      model: inferredModel,
      pricing_type: inferredPricingType,
      fixed_price: initialFixedPrice,
      notes: existingData.notes || inquiry.notes || inquiry.followup_comment || '',
      school_contacts: rawContacts,
    });
    setShowEditLeadModal(inquiry);
  };

  // Helper to open the interactive Offering Proposal Studio modal
  const openGenerateProposalModal = (school, overrideData = null) => {
    if (!school) return;
    setShowProposalModal({
      school,
      initialData: overrideData || school.proposal_data || school.onboarding_data || {},
    });
  };

  // Save Edit Lead data and optionally continue to Meeting Done
  // Silently save proposal data without closing the modal
  const autoSaveProposalData = async (schoolId, data) => {
    if (!schoolId || !data) return;
    try {
      const selOfferings = normalizeOfferingsList(data.selected_offerings, data.offering);
      const payload = {
        proposal_data: { ...data, offering: selOfferings[0] || data.offering || '', selected_offerings: selOfferings },
      };
      if (selOfferings.length > 0) payload.selected_offerings = selOfferings;
      if (data.notes !== undefined) payload.notes = data.notes;
      await fetchClient.patch(`${API}/schools/inquiry/${schoolId}`, payload, { headers: getAuthHeaders() });
    } catch (err) {
      console.warn('Auto-save failed:', err);
    }
  };

  const handleUpdateFollowupDate = async (schoolId, taskId, newDate) => {
    try {
      await fetchClient.patch(`${API}/schools/${schoolId}/followup-task/${taskId}`, {
        scheduled_date: format(newDate, 'yyyy-MM-dd')
      }, { headers: getAuthHeaders() });
      setEditingFollowupDate(null);
      fetchInquiries();
      toast.success('Followup date updated');
    } catch {
      toast.error('Failed to update date');
    }
  };

  const handleUpdateFollowupStatus = async (schoolId, taskId, newStatus) => {
    try {
      await fetchClient.patch(`${API}/schools/${schoolId}/followup-task/${taskId}`, {
        status: newStatus
      }, { headers: getAuthHeaders() });
      fetchInquiries();
      toast.success(`Followup marked as ${newStatus}`);
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleSendFollowupEmail = async (inquiry, task) => {
    const toEmail = inquiry.email;
    if (!toEmail || toEmail.endsWith('@school.oll')) {
      toast.error('No valid email for this school. Please add an email first.');
      return;
    }
    // Open email modal pre-filled with the followup type
    setShowEmailModal(inquiry);
    setEmailModalType(task.email_type);
    setEmailModalToEmail(toEmail);
    setEmailModalCustomMsg('');
    // Store task_id so the endpoint can mark it as sent
    setEmailModalTaskId(task.id);
  };

  const refreshBrochureEmailPreview = async (schoolObj, selectedIds, toAddr, customNote = '') => {
    if (!schoolObj?.id) return;
    setEmailModalPreviewLoading(true);
    try {
      const res = await fetchClient.post(
        `${API}/schools/${schoolObj.id}/send-brochure-email`,
        {
          preview: true,
          brochure_ids: selectedIds,
          to_email: toAddr || schoolObj.email || '',
          custom_message: customNote,
        },
        { headers: getAuthHeaders() }
      );
      if (res.data?.subject) setEmailModalSubject(res.data.subject);
      if (res.data?.html) setEmailModalBodyHtml(res.data.html);
    } catch (err) {
      console.warn('Brochure preview fetch failed', err);
    } finally {
      setEmailModalPreviewLoading(false);
    }
  };

  const handlePreviewBrochurePdf = async (brochureId) => {
    if (!showEmailModal?.id || !brochureId) return;
    setPreviewingBrochureId(brochureId);
    try {
      const res = await fetchClient.get(
        `${API}/schools/${showEmailModal.id}/brochures/${brochureId}/preview`,
        { headers: getAuthHeaders(), responseType: 'blob', timeout: 120000 }
      );
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to generate personalized brochure preview');
    } finally {
      setPreviewingBrochureId(null);
    }
  };

  // Reset editable-recipient state when the email modal opens or the type
  // changes, and pull a fresh preview from the backend so admin can review
  // the exact subject + body before hitting Send.
  useEffect(() => {
    if (!showEmailModal) {
      setEmailModalAdditionalTo('');
      setEmailModalCc('');
      setEmailModalReplyTo('');
      setEmailModalSubject('');
      setEmailModalBodyHtml('');
      setEmailModalEditingBody(false);
      setEmailModalBrochureIds([]);
      setEmailModalMatchedBrochureIds([]);
      setEmailModalBrochuresLoading(false);
      return;
    }
    const meEmail = user?.email || '';
    // Default: CC and Reply-To both point to the admin sending the email so
    // any school reply lands in their inbox (and their manager can see the
    // outbound thread in cc).
    setEmailModalCc(meEmail);
    setEmailModalReplyTo(meEmail);
    setEmailModalAdditionalTo('');
    setEmailModalSubject('');
    setEmailModalBodyHtml('');
    setEmailModalEditingBody(false);

    if (emailModalType === 'brochure') {
      const loadBrochuresAndPreview = async () => {
        setEmailModalBrochuresLoading(true);
        try {
          const res = await fetchClient.get(
            `${API}/schools/${showEmailModal.id}/brochures/resolve`,
            { headers: getAuthHeaders() }
          );
          const catalog = res.data?.brochures || [];
          const matched = res.data?.matched_brochure_ids || [];
          setBrochureCatalog(catalog);
          setEmailModalMatchedBrochureIds(matched);
          setEmailModalBrochureIds(matched);
          await refreshBrochureEmailPreview(showEmailModal, matched, emailModalToEmail, emailModalCustomMsg);
        } catch (err) {
          console.warn('Failed to resolve school brochures', err);
        } finally {
          setEmailModalBrochuresLoading(false);
        }
      };
      loadBrochuresAndPreview();
      return;
    }

    // Fetch preview (best-effort — if the endpoint errors we just leave the
    // fields blank and let the caller send the default template).
    const fetchPreview = async () => {
      if (!emailModalToEmail || emailModalToEmail.endsWith('@school.oll')) return;
      setEmailModalPreviewLoading(true);
      try {
        const res = await fetchClient.post(
          `${API}/schools/${showEmailModal.id}/send-crm-email`,
          {
            preview: true,
            email_type: emailModalType,
            to_email: emailModalToEmail,
            custom_message: emailModalCustomMsg,
            meeting_date: showEmailModal.meeting_date,
            meeting_time: showEmailModal.meeting_time,
            meeting_mode: showEmailModal.meeting_type,
          },
          { headers: getAuthHeaders() }
        );
        if (res.data?.subject) setEmailModalSubject(res.data.subject);
        if (res.data?.html) setEmailModalBodyHtml(res.data.html);
      } catch (err) {
        // Non-fatal — admin can still send with the default template.
        console.warn('Preview fetch failed', err);
      } finally {
        setEmailModalPreviewLoading(false);
      }
    };
    fetchPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showEmailModal?.id, emailModalType]);

  const buildMeetingDoneTemplate = (type, schoolName = 'your school', contactName = 'there') => {
    const BASE_STYLE = `font-family:'Segoe UI',Arial,sans-serif;background:#f4f6f9;margin:0;padding:0`;
    const WRAP = `max-width:600px;margin:30px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.08)`;
    const FOOTER = `<div style="padding:14px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center">OLL · skills@oll.co · www.oll.co</div>`;
    const STEP = (n, color, title, desc) =>
      `<div style="display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-bottom:1px solid #f1f5f9"><div style="min-width:28px;height:28px;background:${color};border-radius:50%;color:#fff;font-size:12px;font-weight:700;text-align:center;line-height:28px;flex-shrink:0">${n}</div><div><p style="margin:0;font-size:14px;font-weight:600;color:#1e293b">${title}</p><p style="margin:4px 0 0;font-size:13px;color:#64748b">${desc}</p></div></div>`;

    if (type === 'next_steps') {
      return {
        subject: `Next Steps — OLL Program for ${schoolName}`,
        body_html: `<!DOCTYPE html><html><body style="${BASE_STYLE}"><div style="${WRAP}">
<div style="background:linear-gradient(135deg,#1E3A5F,#2d5a8e);padding:28px 32px;color:#fff"><h1 style="margin:0;font-size:22px">Your Next Steps with OLL</h1><p style="margin:6px 0 0;opacity:.8;font-size:13px">OLL · Skill Education</p></div>
<div style="padding:28px 32px">
<p style="color:#334155;font-size:15px">Dear ${contactName},</p>
<p style="color:#475569;font-size:14px;line-height:1.7">Thank you for the productive discussion! We are thrilled about the opportunity to partner with <strong>${schoolName}</strong> on the OLL Skill Program.</p>
<p style="color:#1E3A5F;font-size:14px;font-weight:600;margin-top:20px">Here are the next steps to get started:</p>
<div style="margin:16px 0">
${STEP(1,'#1E3A5F','Review &amp; Sign the MOU / Contract','Our team will share the agreement document within 24 hours for your review and signature.')}
${STEP(2,'#1E3A5F','Initial Payment','An invoice will be raised for the first tranche upon contract signing.')}
${STEP(3,'#1E3A5F','Curriculum Kit Delivery','OLL kits and learning materials will be dispatched to your school within 7–10 working days.')}
${STEP(4,'#1E3A5F','Educator Assignment &amp; Training','A certified OLL educator will be assigned and a training session conducted for your staff.')}
<div style="display:flex;align-items:flex-start;gap:12px;padding:10px 0"><div style="min-width:28px;height:28px;background:#059669;border-radius:50%;color:#fff;font-size:12px;font-weight:700;text-align:center;line-height:28px;flex-shrink:0">5</div><div><p style="margin:0;font-size:14px;font-weight:600;color:#1e293b">Program Launch!</p><p style="margin:4px 0 0;font-size:13px;color:#64748b">Your students start their OLL skill journey. We will provide continuous support and monthly progress reports.</p></div></div>
</div>
<div style="margin-top:24px;padding:16px;background:#f0f9ff;border-radius:8px;border-left:4px solid #1E3A5F"><p style="margin:0;color:#1E3A5F;font-size:13px">Ready to move forward? Reply to this email or call <strong>+91 98921 50714</strong> to confirm.</p></div>
<p style="color:#475569;font-size:14px;margin-top:24px">Warm regards,<br><strong>The OLL Team</strong></p>
</div>
${FOOTER}</div></body></html>`
      };
    }
    if (type === 'confirmation') {
      return {
        subject: `Action Required — Confirm OLL Program for ${schoolName}`,
        body_html: `<!DOCTYPE html><html><body style="${BASE_STYLE}"><div style="${WRAP}">
<div style="background:linear-gradient(135deg,#6d28d9,#7c3aed);padding:28px 32px;color:#fff"><h1 style="margin:0;font-size:22px">Confirm Your OLL Program</h1><p style="margin:6px 0 0;opacity:.8;font-size:13px">OLL · Skill Education</p></div>
<div style="padding:28px 32px">
<p style="color:#334155;font-size:15px">Dear ${contactName},</p>
<p style="color:#475569;font-size:14px;line-height:1.7">We hope you are doing well! We are following up on our recent discussion about bringing the OLL Skill Program to <strong>${schoolName}</strong>.</p>
<div style="background:#fef3c7;border-radius:10px;padding:18px;margin:20px 0;border-left:4px solid #d97706"><p style="margin:0;font-size:14px;color:#92400e;font-weight:600">A quick reminder — your enrollment slot is being held!</p><p style="margin:8px 0 0;font-size:13px;color:#78350f">To secure your school's place in the upcoming batch, please confirm your enrollment at your earliest convenience.</p></div>
<p style="color:#1E3A5F;font-size:14px;font-weight:600">What you'll get upon confirmation:</p>
<ul style="color:#475569;font-size:14px;line-height:2;margin:8px 0 20px 0">
  <li>Dedicated Relationship Manager for ${schoolName}</li>
  <li>Priority slot for educator assignment</li>
  <li>Access to OLL curriculum materials before program start</li>
  <li>Flexible payment schedule tailored to your needs</li>
</ul>
<div style="text-align:center;margin:20px 0"><a href="mailto:skills@oll.co?subject=Confirming OLL Program - ${schoolName}" style="background:#7c3aed;color:#fff;text-decoration:none;padding:12px 32px;border-radius:8px;font-size:14px;font-weight:600;display:inline-block">Confirm Enrollment →</a></div>
<p style="color:#475569;font-size:14px">Or simply reply to this email or call us at <strong>+91 98921 50714</strong>.</p>
<p style="color:#475569;font-size:14px;margin-top:24px">Warm regards,<br><strong>The OLL Team</strong></p>
</div>
${FOOTER}</div></body></html>`
      };
    }
    // custom
    return { subject: '', body_html: '' };
  };

  const handleSendMeetingDoneEmail = async () => {
    if (!meetingDoneEmailState.subject.trim()) { toast.error('Please enter an email subject'); return; }
    if (!meetingDoneEmailState.body_html.trim()) { toast.error('Please select a template or enter email body'); return; }
    setMeetingDoneEmailState(prev => ({ ...prev, sending: true }));
    try {
      await fetchClient.post(
        `${API}/schools/${showFollowupModal.id}/send-meeting-followup`,
        { subject: meetingDoneEmailState.subject, body_html: meetingDoneEmailState.body_html },
        { headers: getAuthHeaders() }
      );
      toast.success('Follow-up email sent successfully!');
      setMeetingDoneEmailState({ selectedTemplate: null, subject: '', body_html: '', sending: false, sent: true });
    } catch (err) {
      toast.error('Failed to send email. Please try again.');
      setMeetingDoneEmailState(prev => ({ ...prev, sending: false }));
    }
  };

  const handleSaveEditLead = async (moveToMeetingDone = false) => {    if (!showEditLeadModal) return;
    
    try {
      // Save proposal data to inquiry
      const parsedSamplesQty = editLeadData.book_samples_given === 'yes' && editLeadData.book_samples_qty !== ''
        ? parseInt(editLeadData.book_samples_qty, 10) || 0
        : null;
      const selOfferings = normalizeOfferingsList(editLeadData.selected_offerings, editLeadData.offering);
      const primaryOffering = selOfferings[0] || '';
      const cleanProposalData = {
        ...editLeadData,
        offering: primaryOffering,
        selected_offerings: selOfferings,
      };
      const { primaryFields, formattedContacts } = extractPrimaryAndContacts(editLeadData.school_contacts);
      const updateData = {
        proposal_data: { ...cleanProposalData, school_contacts: formattedContacts },
        selected_offerings: selOfferings,
        notes: editLeadData.notes || '',
        school_contacts: formattedContacts,
        ...(primaryFields.contact_name ? { contact_name: primaryFields.contact_name } : {}),
        ...(primaryFields.contact_role !== undefined ? { contact_role: primaryFields.contact_role } : {}),
        ...(primaryFields.phone ? { phone: primaryFields.phone } : {}),
        ...(primaryFields.email ? { email: primaryFields.email } : {}),
        book_samples_given: editLeadData.book_samples_given || '',
        book_samples_qty: parsedSamplesQty,
      };
      if (editLeadData.student_count !== '' && editLeadData.student_count !== undefined) {
        updateData.student_count = String(editLeadData.student_count);
      }
      if (editLeadData.pricing_type === 'fixed' && editLeadData.fixed_price !== '') {
        updateData.quoted_price = editLeadData.fixed_price;
        updateData.quoted_price_mode = 'fixed';
      }
      
      // Also prepare onboarding_data for continuity when moving pre-conversion lead to Meeting Done
      const canMoveToMeetingDone = moveToMeetingDone && ['new', 'meeting_done'].includes(showEditLeadModal?.status || 'new');
      if (canMoveToMeetingDone) {
        updateData.onboarding_data = {
          offering: primaryOffering,
          selected_offerings: selOfferings,
          training_type: editLeadData.training_type,
          pricing_type: editLeadData.pricing_type,
          fixed_price: editLeadData.fixed_price,
          grade_pricing: editLeadData.grade_pricing.filter(gp => gp.grade),
          additional_services: editLeadData.additional_services || [],
          lab_kit_count: editLeadData.lab_kit_count || 30,
          kit_type: editLeadData.program_type === 'lab_setup' ? 'lab_setup' : 'student_kit',
          book_type: editLeadData.book_type,
          course_type: editLeadData.course_type,
          model: editLeadData.model,
          grades_from: editLeadData.grades_from,
          grades_to: editLeadData.grades_to,
          min_students: editLeadData.min_students,
          kit_ratio: editLeadData.kit_ratio,
          program_type: editLeadData.program_type,
        };
        updateData.status = 'meeting_done';
      }
      
      await fetchClient.patch(`${API}/schools/inquiry/${showEditLeadModal.id}`, updateData, {
        headers: getAuthHeaders()
      });
      
      toast.success(canMoveToMeetingDone ? 'Lead updated & moved to Meeting Done!' : 'Proposal & school details saved!');
      setShowEditLeadModal(null);
      fetchInquiries();
    } catch (error) {
      console.error('Failed to save lead:', error);
      toast.error('Failed to save lead details');
    }
  };

  // Autocomplete search for existing records
  const searchAutocomplete = async (query, field) => {
    if (!query || query.length < 3) {
      setAutocompleteSuggestions([]);
      setShowAutocomplete(false);
      return;
    }
    try {
      const response = await fetchClient.get(`${API}/data-center/autocomplete?q=${encodeURIComponent(query)}&data_type=schools`, {
        headers: getAuthHeaders()
      });
      setAutocompleteSuggestions(response.data || []);
      setAutocompleteField(field);
      setShowAutocomplete(response.data && response.data.length > 0);
    } catch (error) {
      console.error('Autocomplete error:', error);
    }
  };

  const handleAutocompleteFill = (suggestion) => {
    // When admin picks an existing school from the autocomplete, the intent is
    // usually an UPSELL — retain the existing school context (name, contact,
    // phone, address, board, city) and let the admin only pick a new
    // offering + meeting + quoted price. We stamp is_upsell so downstream
    // logic (badge on card, history rollup) can tell the two apart, and we
    // capture the parent inquiry_id so the backend can link records.
    setNewLead(prev => ({
      ...prev,
      school_name: suggestion.school_name || '',
      contact_name: suggestion.contact_name || '',
      contact_role: suggestion.contact_role || prev.contact_role || '',
      phone: suggestion.phone || '',
      email: suggestion.email || '',
      location: suggestion.location || '',
      address: suggestion.address || prev.address || '',
      board: suggestion.board || '',
      student_count: suggestion.student_count || prev.student_count || '',
      student_count_tier: suggestion.student_count_tier || prev.student_count_tier || '',
      meeting_type: suggestion.meeting_type || 'offline',
      is_upsell: true,
      parent_inquiry_id: suggestion.id || '',
      school_contacts: buildEditableContacts(suggestion, [suggestion.school_contacts]),
    }));
    setShowAutocomplete(false);
    const stageLabel = (SCHOOL_STAGE_META[suggestion.status]?.label) || suggestion.status || 'CRM';
    toast.info(`Existing school (${stageLabel}) — saving will directly update this school record.`);
  };

  // Triggered from any school card (New Leads, Meeting Done, Converted, Active, Renewal)
  // to directly update & manage new offerings on that existing school card.
  const openAddNewOfferingModal = (inquiry) => {
    setAddOfferingState({
      selected_offerings: [],
      custom_offering: '',
      mode: 'same_stage',
      notes: '',
      quoted_price: '',
      submitting: false,
    });
    setShowAddOfferingModal(inquiry);
  };

  const handleUpdateOfferingRequest = async (inquiryId, reqId, patchPayload) => {
    try {
      const res = await fetchClient.patch(
        `${API}/schools/inquiry/${inquiryId}/offering-requests/${reqId}`,
        patchPayload,
        { headers: getAuthHeaders() }
      );
      if (res?.data?.inquiry) {
        const updatedInq = res.data.inquiry;
        setShowAddOfferingModal((prev) => (prev?.id === inquiryId ? updatedInq : prev));
        setViewInquiry((prev) => (prev?.id === inquiryId ? updatedInq : prev));
        patchInquiryLocally(inquiryId, updatedInq);
      }
      toast.success(patchPayload.acknowledge_all_new ? 'Marked all new offerings as reviewed' : 'Offering status updated');
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to update offering status');
    }
  };

  const handleDeleteOfferingRequest = async (inquiryId, reqId) => {
    try {
      const res = await fetchClient.delete(
        `${API}/schools/inquiry/${inquiryId}/offering-requests/${reqId}`,
        { headers: getAuthHeaders() }
      );
      if (res?.data?.inquiry) {
        const updatedInq = res.data.inquiry;
        setShowAddOfferingModal((prev) => (prev?.id === inquiryId ? updatedInq : prev));
        setViewInquiry((prev) => (prev?.id === inquiryId ? updatedInq : prev));
        patchInquiryLocally(inquiryId, updatedInq);
      }
      toast.success('Offering request removed');
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to remove offering request');
    }
  };

  const handleAddOfferingSubmit = async (e) => {
    e?.preventDefault?.();
    if (!showAddOfferingModal) return;
    const custom = (addOfferingState.custom_offering || '').trim();
    const selList = Array.from(new Set([
      ...(addOfferingState.selected_offerings || []),
      ...(custom ? [custom] : []),
    ])).filter(Boolean);
    if (selList.length === 0) {
      toast.error('Please select or enter at least one new offering.');
      return;
    }
    setAddOfferingState((prev) => ({ ...prev, submitting: true }));
    try {
      const res = await fetchClient.post(
        `${API}/schools/inquiry/${showAddOfferingModal.id}/add-offering`,
        {
          selected_offerings: selList,
          mode: 'same_stage',
          notes: addOfferingState.notes || '',
          quoted_price: addOfferingState.quoted_price || null,
        },
        { headers: getAuthHeaders() }
      );
      toast.success('School updated with newly selected offering(s)!');
      if (res?.data?.inquiry) {
        setShowAddOfferingModal(res.data.inquiry);
      } else {
        setShowAddOfferingModal(null);
      }
      setAddOfferingState({
        selected_offerings: [],
        custom_offering: '',
        mode: 'same_stage',
        notes: '',
        quoted_price: '',
        submitting: false,
      });
      await fetchInquiries({ background: true, force: true });
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to update offering');
      setAddOfferingState((prev) => ({ ...prev, submitting: false }));
    }
  };

  // Deduplicate concurrent inquiry refetches — 39 call sites in this file
  // means a single Save can trigger 3-4 fetches in quick succession from
  // chained handlers. Merging them into one keeps the CRM snappy.
  // Default is background=true so post-save refreshes don't flash the
  // "loading…" state over the whole grid; the initial mount passes
  // background=false explicitly to still show the first-load spinner.
  const inquiriesInFlightRef = useRef(null);
  const fetchInquiries = async ({ background = true, force = false } = {}) => {
    if (!force && inquiriesInFlightRef.current) return inquiriesInFlightRef.current;
    if (!background) setLoading(true);
    const p = (async () => {
      try {
        const response = await fetchClient.get(`${API}/schools/inquiries`, {
          headers: getAuthHeaders(),
          ...(force ? { skipCache: true } : {}),
        });
        const cleanRows = (response.data || []).filter((i) => i && !i.merged_into && i.status !== 'merged');
        const { consolidated, pendingServerMerges } = autoCombineSameStageInquiries(cleanRows);
        setInquiries(consolidated);

        if (pendingServerMerges.length > 0 && !autoMergeSyncRef.current) {
          autoMergeSyncRef.current = true;
          (async () => {
            let persistedAny = false;
            for (const grp of pendingServerMerges) {
              for (const srcId of grp.sourceIds || []) {
                try {
                  await fetchClient.post(
                    `${API}/schools/inquiry/${grp.targetId}/merge`,
                    { source_id: srcId },
                    { headers: getAuthHeaders() }
                  );
                  persistedAny = true;
                } catch (_) {
                  // Ignore if already consolidated or server endpoint not yet deployed
                }
              }
            }
            if (persistedAny) {
              try {
                const refreshed = await fetchClient.get(`${API}/schools/inquiries`, {
                  headers: getAuthHeaders(),
                  skipCache: true,
                });
                const { consolidated: nextList } = autoCombineSameStageInquiries(refreshed.data || []);
                setInquiries(nextList);
              } catch (_) {}
            }
            autoMergeSyncRef.current = false;
          })();
        }
      } catch (error) {
        if (!background) toast.error('Failed to fetch inquiries');
      } finally {
        if (!background) setLoading(false);
        if (inquiriesInFlightRef.current === p) {
          inquiriesInFlightRef.current = null;
        }
      }
    })();
    inquiriesInFlightRef.current = p;
    return p;
  };

  // Optimistic patch — updates the specific inquiry in local state so the
  // card reflects the change immediately, then triggers a background refresh
  // to catch server-computed derived fields (activity_log, followup_tasks…).
  // Call sites can pass `null` for patch to just trigger the background sync.
  const patchInquiryLocally = (id, patch) => {
    if (patch && id) {
      setInquiries((prev) => {
        const mapped = prev.map((i) => (i.id === id ? { ...i, ...patch } : i));
        return autoCombineSameStageInquiries(mapped).consolidated;
      });
    }
    // Fire-and-forget background refetch — no loading flicker.
    fetchInquiries({ background: true });
  };

  const handleStatusChange = async (inquiry, newStatus, additionalData = {}) => {
    try {
      await fetchClient.patch(`${API}/schools/inquiry/${inquiry.id}`, { 
        status: newStatus,
        ...additionalData
      }, {
        headers: getAuthHeaders()
      });
      toast.success(`Status updated successfully`);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to update status');
    }
  };

  const handleMeetingDone = async (inquiry) => {
    // Open the meeting done modal instead of directly changing status
    setShowMeetingDoneModal(inquiry);
    setMeetingDoneData({ 
      notes: '', 
      quoted_price: inquiry.quoted_price || '', 
      followup_type: '', 
      followup_date: null, 
      followup_time: '' 
    });
  };

  const submitMeetingDone = async () => {
    if (!meetingDoneData.notes.trim()) {
      toast.error('Please enter meeting notes/minutes');
      return;
    }
    if (meetingDoneData.followup_type && (!meetingDoneData.followup_date || !meetingDoneData.followup_time)) {
      toast.error('Please select followup date and time');
      return;
    }
    try {
      // Update status to meeting_done with notes
      const updateData = {
        status: 'meeting_done',
        notes: showMeetingDoneModal.notes 
          ? `${showMeetingDoneModal.notes}\n\n--- Meeting Notes (${format(new Date(), 'dd MMM yyyy')}) ---\n${meetingDoneData.notes}`
          : `--- Meeting Notes (${format(new Date(), 'dd MMM yyyy')}) ---\n${meetingDoneData.notes}`,
        quoted_price: meetingDoneData.quoted_price || showMeetingDoneModal.quoted_price
      };
      
      // If followup is requested, add followup data but keep status as meeting_done
      if (meetingDoneData.followup_type) {
        updateData.followup_type = meetingDoneData.followup_type;
        updateData.followup_date = format(meetingDoneData.followup_date, 'yyyy-MM-dd');
        updateData.followup_time = meetingDoneData.followup_time;
        
        if (meetingDoneData.followup_type === 'meeting') {
          updateData.meeting_date = format(meetingDoneData.followup_date, 'yyyy-MM-dd');
          updateData.meeting_time = meetingDoneData.followup_time;
        }
        // Status remains 'meeting_done' - no status change to 'followup'
      }
      
      await fetchClient.patch(`${API}/schools/inquiry/${showMeetingDoneModal.id}`, updateData, {
        headers: getAuthHeaders()
      });
      
      const successMsg = meetingDoneData.followup_type === 'meeting' 
        ? 'Meeting completed & follow-up meeting scheduled!' 
        : meetingDoneData.followup_type === 'message'
          ? 'Meeting completed & follow-up message scheduled!'
          : 'Meeting marked as done!';
      toast.success(successMsg);
      // Capture school before clearing state
      const schoolForEmail = showMeetingDoneModal;
      const notesForEmail = meetingDoneData.notes;
      const shouldEmail = meetingDoneData.sendFollowupEmail;
      setShowMeetingDoneModal(null);
      setMeetingDoneData({ notes: '', quoted_price: '', followup_type: '', followup_date: null, followup_time: '', sendFollowupEmail: true });
      fetchInquiries();
      // Send followup email silently in background if checkbox was checked
      if (shouldEmail && schoolForEmail?.id) {
        fetchClient.post(`${API}/schools/${schoolForEmail.id}/send-meeting-followup`, {
          notes: notesForEmail,
          next_steps: '',
        }, { headers: getAuthHeaders() })
          .then(() => toast.success('Meeting followup email sent to school'))
          .catch(() => toast.error('Meeting followup email failed to send'));
      }
    } catch (error) {
      toast.error('Failed to update meeting status');
    }
  };

  const handleReschedule = async () => {
    if (!rescheduleData.date || !rescheduleData.time) {
      toast.error('Please select date and time');
      return;
    }
    try {
      const isFirstSchedule = !showRescheduleModal?.meeting_date;
      const formattedDate = format(rescheduleData.date, 'dd MMM yyyy');

      await fetchClient.patch(`${API}/schools/inquiry/${showRescheduleModal.id}`, {
        meeting_date: format(rescheduleData.date, 'yyyy-MM-dd'),
        meeting_time: rescheduleData.time,
        meeting_type: rescheduleData.meeting_type,
        notes: showRescheduleModal.notes 
          ? `${showRescheduleModal.notes}\n\n${isFirstSchedule ? 'Meeting Scheduled' : 'Meeting Rescheduled'} (${rescheduleData.meeting_type}): ${rescheduleData.reason}` 
          : `${isFirstSchedule ? 'Meeting Scheduled' : 'Meeting Rescheduled'} (${rescheduleData.meeting_type}): ${rescheduleData.reason}`
      }, {
        headers: getAuthHeaders()
      });

      // Auto-send meeting email if school has a valid email
      const schoolEmail = showRescheduleModal?.email;
      if (schoolEmail && !schoolEmail.endsWith('@school.oll')) {
        try {
          const emailType = isFirstSchedule ? 'meeting_confirmation' : 'meeting_reschedule';
          await fetchClient.post(`${API}/schools/${showRescheduleModal.id}/send-crm-email`, {
            email_type: emailType,
            to_email: schoolEmail,
            meeting_date: formattedDate,
            meeting_time: rescheduleData.time,
            meeting_mode: rescheduleData.meeting_type,
            meeting_link: rescheduleData.meeting_type === 'online' ? rescheduleData.link || '' : ''
          }, { headers: getAuthHeaders() });
          toast.success(isFirstSchedule ? 'Meeting scheduled & confirmation email sent!' : 'Meeting rescheduled & email sent!');
        } catch {
          toast.success(isFirstSchedule ? 'Meeting scheduled!' : 'Meeting rescheduled!');
        }
      } else {
        toast.success(isFirstSchedule ? 'Meeting scheduled successfully' : 'Meeting rescheduled successfully');
      }

      setShowRescheduleModal(null);
      setRescheduleData({ date: null, time: '', meeting_type: 'offline', reason: '' });
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to save meeting');
    }
  };

  const handleConvert = async () => {
    if (!convertData.amount) {
      toast.error('Please enter the deal amount');
      return;
    }
    if (!convertData.model) {
      toast.error('Please select a model/type');
      return;
    }
    try {
      // First update the school status and basic onboarding info
      await fetchClient.patch(`${API}/schools/inquiry/${showConvertModal.id}`, {
        status: 'converted',
        conversion_amount: convertData.amount,
        address: convertData.address,
        state: convertData.state,
        initial_onboard_data: {
          model: convertData.model,
          book_type: convertData.book_type,
          kit_type: convertData.kit_type,
          lab_kit_count: convertData.kit_type === 'lab_setup' ? convertData.lab_kit_count : '',
          course_type: convertData.course_type,
          training_type: convertData.training_type,
          programs: convertData.programs
        },
        notes: showConvertModal.notes 
          ? `${showConvertModal.notes}\n\nConverted: ₹${convertData.amount} | Model: ${convertData.model}` 
          : `Converted: ₹${convertData.amount} | Model: ${convertData.model}`
      }, {
        headers: getAuthHeaders()
      });
      
      // Auto-initialize the onboarding workflow
      try {
        const response = await fetchClient.post(`${API}/schools/${showConvertModal.id}/init-onboarding`, {}, {
          headers: getAuthHeaders()
        });
        const trackingUrl = `${window.location.origin}/track/${response.data.tracking_token}`;
        navigator.clipboard.writeText(trackingUrl);
        toast.success('School converted! Tracking link copied to clipboard.');
      } catch (initError) {
        console.log('Onboarding init skipped:', initError);
        toast.success('School converted successfully!');
      }
      
      setShowConvertModal(null);
      setConvertData({ amount: '', model: '', book_type: '', kit_type: '', lab_kit_count: '', course_type: '', training_type: '', programs: [], address: '', state: '' });
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to convert');
    }
  };

  const handleArchive = async (inquiry) => {
    await handleStatusChange(inquiry, 'archived');
  };

  // Lost Reason Modal handlers
  const openLostReasonModal = (inquiry, targetStatus = 'lost_customer') => {
    // Determine default target based on current inquiry status
    // If inquiry is 'new' or 'meeting_done', default to 'lost_lead'
    // If inquiry is 'active', 'converted', 'renewal_meeting', 'renewed', default to 'lost_customer'
    const defaultTarget = ['new', 'meeting_done'].includes(inquiry.status) ? 'lost_lead' : 'lost_customer';
    setShowLostReasonModal(inquiry);
    setLostReason('');
    setLostLeadValue('');
    setLostTargetStatus(targetStatus || defaultTarget);
  };

  const submitLostReason = async () => {
    if (!lostReason.trim()) {
      toast.error('Please enter a reason for marking as lost');
      return;
    }
    try {
      const lostLabel = lostTargetStatus === 'lost_lead' ? 'Lost Lead' : 'Lost Customer';
      const updatePayload = { 
        status: lostTargetStatus,
        lost_reason: lostReason,
        notes: showLostReasonModal.notes 
          ? `${showLostReasonModal.notes}\n\n--- ${lostLabel} Reason (${format(new Date(), 'dd MMM yyyy')}) ---\n${lostReason}`
          : `--- ${lostLabel} Reason (${format(new Date(), 'dd MMM yyyy')}) ---\n${lostReason}`
      };
      if (lostLeadValue && !isNaN(parseFloat(lostLeadValue))) {
        updatePayload.lead_value = parseFloat(lostLeadValue);
      }
      await fetchClient.patch(`${API}/schools/inquiry/${showLostReasonModal.id}`, updatePayload, {
        headers: getAuthHeaders()
      });
      toast.success(`School marked as ${lostLabel.toLowerCase()}`);
      setShowLostReasonModal(null);
      setLostReason('');
      setLostLeadValue('');
      setLostTargetStatus('lost');
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to update status');
    }
  };

  // Renewal Meeting Modal handlers
  const openRenewalMeetingModal = (inquiry) => {
    setShowRenewalMeetingModal(inquiry);
    setRenewalMeetingData({ date: null, time: '', type: 'offline', notes: '', link: '', address: '' });
  };

  const submitRenewalMeeting = async () => {
    if (!renewalMeetingData.date || !renewalMeetingData.time) {
      toast.error('Please select date and time for the renewal meeting');
      return;
    }
    if (renewalMeetingData.type === 'online' && !renewalMeetingData.link) {
      toast.error('Please enter the meeting link');
      return;
    }
    if (renewalMeetingData.type === 'offline' && !renewalMeetingData.address) {
      toast.error('Please enter the meeting address');
      return;
    }
    try {
      await fetchClient.patch(`${API}/schools/inquiry/${showRenewalMeetingModal.id}`, { 
        status: 'renewal_meeting',
        renewal_meeting_date: format(renewalMeetingData.date, 'yyyy-MM-dd'),
        renewal_meeting_time: renewalMeetingData.time,
        renewal_meeting_type: renewalMeetingData.type,
        renewal_meeting_link: renewalMeetingData.type === 'online' ? renewalMeetingData.link : '',
        renewal_meeting_address: renewalMeetingData.type === 'offline' ? renewalMeetingData.address : '',
        notes: showRenewalMeetingModal.notes 
          ? `${showRenewalMeetingModal.notes}\n\n--- Renewal Meeting Scheduled (${format(new Date(), 'dd MMM yyyy')}) ---\n${renewalMeetingData.notes || 'Meeting scheduled'}`
          : `--- Renewal Meeting Scheduled (${format(new Date(), 'dd MMM yyyy')}) ---\n${renewalMeetingData.notes || 'Meeting scheduled'}`
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Renewal meeting scheduled');
      setShowRenewalMeetingModal(null);
      setRenewalMeetingData({ date: null, time: '', type: 'offline', notes: '', link: '', address: '' });
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to schedule renewal meeting');
    }
  };

  // Renewal Conversion Modal handlers
  const openRenewalConvertModal = (inquiry) => {
    // Pre-fill with existing onboarding data
    const existingData = inquiry.onboarding_data || inquiry.proposal_data || {};
    setShowRenewalConvertModal(inquiry);
    setRenewalConvertData({
      offering: existingData.offering || '',
      model: normalizeModelDisplay(existingData.model || inquiry.model || ''),
      book_type: existingData.book_type || '',
      kit_type: existingData.kit_type || '',
      lab_kit_count: existingData.lab_kit_count || '',
      kit_ratio: existingData.kit_ratio || '1:2',
      course_type: existingData.course_type || '',
      gst_type: existingData.gst_type || '',
      training_type: existingData.training_type || '',
      pricing_type: existingData.pricing_type || 'per_student',
      fixed_price: existingData.fixed_price || '',
      grade_pricing: existingData.grade_pricing?.length > 0 
        ? existingData.grade_pricing 
        : [{ grade: '', students: '', price_per_student: '' }],
      additional_services: existingData.additional_services?.length > 0
        ? existingData.additional_services
        : [{ item: '', qty: '', price: '' }],
      total_students: existingData.total_students || 0,
      total_amount: existingData.total_amount || inquiry.conversion_amount || 0,
      school_contacts: buildEditableContacts(inquiry, [
        existingData.school_contacts,
        inquiry.school_contacts,
      ]),
      payment_mode: existingData.payment_mode || 'from_school',
      payment_method: existingData.payment_method || '',
      payment_tranches: existingData.payment_tranches?.length > 0
        ? existingData.payment_tranches
        : [{ amount: '', percentage: '', date: '', notes: '' }],
      distributor_name: existingData.distributor_name || '',
      distributor_address: existingData.distributor_address || '',
      distributor_gstin: existingData.distributor_gstin || '',
      distributor_contact_email: existingData.distributor_contact_email || '',
      distributor_contact_number: existingData.distributor_contact_number || '',
      deadline_date: existingData.deadline_date || '',
      contract_start: '',
      contract_end: '',
      mou_url: '',
      address: inquiry.address || existingData.address || '',
      state: inquiry.state || existingData.state || '',
      latitude: inquiry.latitude || existingData.latitude || null,
      longitude: inquiry.longitude || existingData.longitude || null,
      geofence_radius: inquiry.geofence_radius || existingData.geofence_radius || 500,
      parent_circular_url: existingData.parent_circular_url || '',
      payment_link: existingData.payment_link || '',
      payment_link_disabled: existingData.payment_link_disabled || false,
      disabled_grades: existingData.disabled_grades || [],
      school_share_type: existingData.school_share_type || 'none',
      school_share_calc: existingData.school_share_calc || 'lumpsum',
      school_share_value: existingData.school_share_value || '',
      school_share_amount: existingData.school_share_amount || 0,
      gp_share_type: existingData.gp_share_type || 'none',
      gp_share_calc: existingData.gp_share_calc || 'lumpsum',
      gp_share_value: existingData.gp_share_value || '',
      gp_share_amount: existingData.gp_share_amount || 0,
      // Store school identity for PDF generation fallback
      _school_name: inquiry.school_name || inquiry.name || '',
      _school_id: inquiry.id,
    });
  };

  const handleRenewalConvert = async () => {
    // Calculate totals based on pricing type, additional services & GST
    const { totalStudents, grandTotal } = calcOnboardingPricing(renewalConvertData);
    const totalAmount = grandTotal;
    
    if (totalAmount === 0 && !renewalConvertData.total_amount) {
      toast.error('Please add pricing details');
      return;
    }
    
    try {
      // Format contract dates
      const contractStart = renewalConvertData.contract_start 
        ? (typeof renewalConvertData.contract_start === 'string' 
            ? renewalConvertData.contract_start 
            : format(renewalConvertData.contract_start, 'yyyy-MM-dd'))
        : '';
      const contractEnd = renewalConvertData.contract_end 
        ? (typeof renewalConvertData.contract_end === 'string' 
            ? renewalConvertData.contract_end 
            : format(renewalConvertData.contract_end, 'yyyy-MM-dd'))
        : '';
      
      // Format school contacts
      const { primaryFields, formattedContacts } = extractPrimaryAndContacts(renewalConvertData.school_contacts);
      
      // Format payment tranches — recalculate amounts from percentages if total changes
      const _effectiveAmountForTranches = totalAmount > 0 ? totalAmount : (renewalConvertData.total_amount || 0);
      const formattedTranches = renewalConvertData.payment_tranches
        .filter(t => t.amount || t.percentage)
        .map(t => {
          const pct = parseFloat(t.percentage) || 0;
          const recalcAmount = pct > 0 && _effectiveAmountForTranches > 0
            ? String(Math.round(_effectiveAmountForTranches * pct / 100))
            : String(t.amount || '');
          return {
            percentage: String(t.percentage || ''),
            amount: recalcAmount,
            date: String(t.date || ''),
            notes: String(t.notes || '')
          };
        });
      
      const finalAmount = _effectiveAmountForTranches;
      
      // Calculate school share
      let schoolShareAmount = 0;
      if (renewalConvertData.school_share_type !== 'none' && renewalConvertData.school_share_value) {
        const shareValue = parseFloat(renewalConvertData.school_share_value) || 0;
        if (renewalConvertData.school_share_type === 'percentage') {
          if (renewalConvertData.school_share_calc === 'per_student') {
            schoolShareAmount = (shareValue / 100) * totalAmount;
          } else {
            schoolShareAmount = (shareValue / 100) * finalAmount;
          }
        } else {
          if (renewalConvertData.school_share_calc === 'per_student') {
            schoolShareAmount = shareValue * totalStudents;
          } else {
            schoolShareAmount = shareValue;
          }
        }
      }
      
      // Calculate GP share
      let gpShareAmount = 0;
      if (renewalConvertData.gp_share_type !== 'none' && renewalConvertData.gp_share_value) {
        const shareValue = parseFloat(renewalConvertData.gp_share_value) || 0;
        if (renewalConvertData.gp_share_type === 'percentage') {
          if (renewalConvertData.gp_share_calc === 'per_student') {
            gpShareAmount = (shareValue / 100) * totalAmount;
          } else {
            gpShareAmount = (shareValue / 100) * finalAmount;
          }
        } else {
          if (renewalConvertData.gp_share_calc === 'per_student') {
            gpShareAmount = shareValue * totalStudents;
          } else {
            gpShareAmount = shareValue;
          }
        }
      }
      
      // Update school with renewal data
      await fetchClient.patch(`${API}/schools/inquiry/${showRenewalConvertModal.id}`, {
        status: 'renewed',
        conversion_amount: String(finalAmount),
        ...(formattedContacts.length > 0 ? {
          school_contacts: formattedContacts,
          ...(primaryFields.contact_name ? { contact_name: primaryFields.contact_name } : {}),
          ...(primaryFields.contact_role !== undefined ? { contact_role: primaryFields.contact_role } : {}),
          ...(primaryFields.phone ? { phone: primaryFields.phone } : {}),
          ...(primaryFields.email !== undefined ? { email: primaryFields.email } : {}),
        } : {}),
        address: renewalConvertData.address,
        state: renewalConvertData.state || '',
        latitude: renewalConvertData.latitude || null,
        longitude: renewalConvertData.longitude || null,
        geofence_radius: renewalConvertData.geofence_radius || 500,
        onboarding_data: {
          ...(showRenewalConvertModal.onboarding_data || {}),
          offering: renewalConvertData.offering,
          model: renewalConvertData.model,
          kit_type: renewalConvertData.kit_type,
          lab_kit_count: renewalConvertData.kit_type === 'lab_setup' ? renewalConvertData.lab_kit_count : '',
          kit_ratio: renewalConvertData.kit_type === 'lab_setup' ? (renewalConvertData.kit_ratio || '1:2') : '',
          course_type: renewalConvertData.course_type,
          book_type: renewalConvertData.book_type,
          training_type: renewalConvertData.training_type,
          pricing_type: renewalConvertData.pricing_type,
          fixed_price: renewalConvertData.fixed_price,
          total_students: totalStudents > 0 ? totalStudents : renewalConvertData.total_students,
          total_amount: finalAmount,
          grade_pricing: renewalConvertData.grade_pricing.filter(g => g.grade),
          additional_services: renewalConvertData.additional_services || [],
          contract_start: contractStart,
          contract_end: contractEnd,
          mou_url: renewalConvertData.mou_url,
          school_contacts: formattedContacts,
          payment_mode: renewalConvertData.payment_mode,
          payment_method: renewalConvertData.payment_mode === 'online' ? 'student' : renewalConvertData.payment_method,
          payment_tranches: renewalConvertData.payment_mode === 'online' ? [] : formattedTranches,
          distributor_name: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_name || '') : '',
          distributor_address: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_address || '') : '',
          distributor_gstin: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_gstin || '') : '',
          distributor_contact_email: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_contact_email || '') : '',
          distributor_contact_number: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_contact_number || '') : '',
          gst_type: renewalConvertData.gst_type || '',
          state: renewalConvertData.state || '',
          deadline_date: renewalConvertData.deadline_date,
          parent_circular_url: renewalConvertData.parent_circular_url,
          payment_link: renewalConvertData.payment_link,
          payment_link_disabled: renewalConvertData.payment_link_disabled || false,
          disabled_grades: renewalConvertData.disabled_grades || [],
          renewal_date: new Date().toISOString(),
          // Share details
          school_share_type: renewalConvertData.school_share_type,
          school_share_calc: renewalConvertData.school_share_calc,
          school_share_value: renewalConvertData.school_share_value,
          school_share_amount: schoolShareAmount,
          gp_share_type: renewalConvertData.gp_share_type,
          gp_share_calc: renewalConvertData.gp_share_calc,
          gp_share_value: renewalConvertData.gp_share_value,
          gp_share_amount: gpShareAmount
        },
        notes: showRenewalConvertModal.notes 
          ? `${showRenewalConvertModal.notes}\n\n--- Renewed (${format(new Date(), 'dd MMM yyyy')}) ---\nAmount: ₹${Number(finalAmount).toLocaleString()}`
          : `--- Renewed (${format(new Date(), 'dd MMM yyyy')}) ---\nAmount: ₹${Number(finalAmount).toLocaleString()}`
      }, {
        headers: getAuthHeaders()
      });
      
      // Initialize re-onboarding workflow
      try {
        const response = await fetchClient.post(`${API}/schools/${showRenewalConvertModal.id}/init-onboarding`, {
          is_renewal: true
        }, {
          headers: getAuthHeaders()
        });
        const trackingUrl = `${window.location.origin}/track/${response.data.tracking_token}`;
        navigator.clipboard.writeText(trackingUrl);
        toast.success('School renewed! Tracking link copied to clipboard.');
      } catch (initError) {
        console.log('Renewal onboarding init skipped:', initError);
        toast.success('School renewed successfully!');
      }
      
      setShowRenewalConvertModal(null);
      setRenewalConvertData({
        offering: '', model: '', book_type: '', kit_type: '', lab_kit_count: '', course_type: '', training_type: '',
        pricing_type: 'per_student', fixed_price: '',
        grade_pricing: [{ grade: '', price_per_student: '' }],
        total_students: 0, total_amount: 0,
        school_contacts: [{ name: '', phone_number: '', country_code: '+91', email: '', role: '', is_primary: true }],
        payment_mode: 'from_school', payment_method: '',
        payment_tranches: [{ amount: '', percentage: '', date: '', notes: '' }],
        deadline_date: '',
        contract_start: '', contract_end: '', mou_url: '',
        parent_circular_url: '', payment_link: '',
        payment_link_disabled: false, disabled_grades: [],
        school_share_type: 'none', school_share_calc: 'lumpsum', school_share_value: '', school_share_amount: 0,
        gp_share_type: 'none', gp_share_calc: 'lumpsum', gp_share_value: '', gp_share_amount: 0,
        address: ''
      });
      fetchInquiries();
    } catch (error) {
      console.error('Renewal error:', error.response?.data || error.message);
      const errDetail = error.response?.data?.detail;
      const errMsg = Array.isArray(errDetail) 
        ? errDetail.map(e => e.msg || e.message || JSON.stringify(e)).join(', ')
        : (typeof errDetail === 'string' ? errDetail : null);
      toast.error(errMsg || 'Failed to renew school. Please check all fields and try again.');
    }
  };

  // Save Renewal as Draft - saves all renewal data without changing status
  const handleRenewalSaveDraft = async () => {
    try {
      const { totalStudents, grandTotal: totalAmount } = calcOnboardingPricing(renewalConvertData);

      const contractStart = renewalConvertData.contract_start 
        ? (typeof renewalConvertData.contract_start === 'string' 
            ? renewalConvertData.contract_start 
            : format(renewalConvertData.contract_start, 'yyyy-MM-dd'))
        : '';
      const contractEnd = renewalConvertData.contract_end 
        ? (typeof renewalConvertData.contract_end === 'string'
            ? renewalConvertData.contract_end 
            : format(renewalConvertData.contract_end, 'yyyy-MM-dd'))
        : '';

      const { primaryFields, formattedContacts } = extractPrimaryAndContacts(renewalConvertData.school_contacts);

      const _draftEffectiveAmount = totalAmount > 0 ? totalAmount : (renewalConvertData.total_amount || 0);
      const formattedTranches = renewalConvertData.payment_tranches
        .filter(t => t.amount || t.percentage)
        .map(t => {
          const pct = parseFloat(t.percentage) || 0;
          const recalcAmount = pct > 0 && _draftEffectiveAmount > 0
            ? String(Math.round(_draftEffectiveAmount * pct / 100))
            : String(t.amount || '');
          return {
            percentage: String(t.percentage || ''),
            amount: recalcAmount,
            date: String(t.date || ''),
            notes: String(t.notes || '')
          };
        });

      const finalAmount = _draftEffectiveAmount;

      await fetchClient.patch(`${API}/schools/inquiry/${showRenewalConvertModal.id}`, {
        address: renewalConvertData.address,
        state: renewalConvertData.state || '',
        ...(formattedContacts.length > 0 ? {
          school_contacts: formattedContacts,
          ...(primaryFields.contact_name ? { contact_name: primaryFields.contact_name } : {}),
          ...(primaryFields.contact_role !== undefined ? { contact_role: primaryFields.contact_role } : {}),
          ...(primaryFields.phone ? { phone: primaryFields.phone } : {}),
          ...(primaryFields.email !== undefined ? { email: primaryFields.email } : {}),
        } : {}),
        latitude: renewalConvertData.latitude || null,
        longitude: renewalConvertData.longitude || null,
        geofence_radius: renewalConvertData.geofence_radius || 500,
        onboarding_data: {
          ...(showRenewalConvertModal.onboarding_data || {}),
          offering: renewalConvertData.offering,
          model: renewalConvertData.model,
          kit_type: renewalConvertData.kit_type,
          lab_kit_count: renewalConvertData.kit_type === 'lab_setup' ? renewalConvertData.lab_kit_count : '',
          kit_ratio: renewalConvertData.kit_type === 'lab_setup' ? (renewalConvertData.kit_ratio || '1:2') : '',
          course_type: renewalConvertData.course_type,
          book_type: renewalConvertData.book_type,
          training_type: renewalConvertData.training_type,
          pricing_type: renewalConvertData.pricing_type,
          fixed_price: renewalConvertData.fixed_price,
          total_students: totalStudents > 0 ? totalStudents : renewalConvertData.total_students,
          total_amount: finalAmount,
          grade_pricing: renewalConvertData.grade_pricing.filter(g => g.grade),
          additional_services: renewalConvertData.additional_services || [],
          contract_start: contractStart,
          contract_end: contractEnd,
          mou_url: renewalConvertData.mou_url,
          school_contacts: formattedContacts,
          payment_mode: renewalConvertData.payment_mode,
          payment_method: renewalConvertData.payment_mode === 'online' ? 'student' : renewalConvertData.payment_method,
          payment_tranches: renewalConvertData.payment_mode === 'online' ? [] : formattedTranches,
          distributor_name: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_name || '') : '',
          distributor_address: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_address || '') : '',
          distributor_gstin: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_gstin || '') : '',
          distributor_contact_email: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_contact_email || '') : '',
          distributor_contact_number: renewalConvertData.payment_mode === 'from_distributor' ? (renewalConvertData.distributor_contact_number || '') : '',
          gst_type: renewalConvertData.gst_type || '',
          state: renewalConvertData.state || '',
          deadline_date: renewalConvertData.deadline_date,
          parent_circular_url: renewalConvertData.parent_circular_url,
          payment_link: renewalConvertData.payment_link,
          draft_renewal: true,
          draft_saved_at: new Date().toISOString(),
          school_share_type: renewalConvertData.school_share_type,
          school_share_calc: renewalConvertData.school_share_calc,
          school_share_value: renewalConvertData.school_share_value,
          gp_share_type: renewalConvertData.gp_share_type,
          gp_share_calc: renewalConvertData.gp_share_calc,
          gp_share_value: renewalConvertData.gp_share_value,
        },
        notes: showRenewalConvertModal.notes 
          ? `${showRenewalConvertModal.notes}\n\n--- Renewal Draft Saved (${format(new Date(), 'dd MMM yyyy')}) ---`
          : `--- Renewal Draft Saved (${format(new Date(), 'dd MMM yyyy')}) ---`
      }, {
        headers: getAuthHeaders()
      });

      toast.success('Renewal draft saved successfully!');
      setShowRenewalConvertModal(null);
      fetchInquiries();
    } catch (error) {
      console.error('Draft save error:', error.response?.data || error.message);
      toast.error('Failed to save draft');
    }
  };

  // Renewal modal helper functions
  const addRenewalGradePricing = () => {
    setRenewalConvertData(prev => ({
      ...prev,
      grade_pricing: [...prev.grade_pricing, { grade: '', students: '', price_per_student: '' }]
    }));
  };

  const updateRenewalGradePricing = (index, field, value) => {
    setRenewalConvertData(prev => ({
      ...prev,
      grade_pricing: prev.grade_pricing.map((g, i) => i === index ? { ...g, [field]: value } : g)
    }));
  };

  const removeRenewalGradePricing = (index) => {
    if (renewalConvertData.grade_pricing.length > 1) {
      setRenewalConvertData(prev => ({
        ...prev,
        grade_pricing: prev.grade_pricing.filter((_, i) => i !== index)
      }));
    }
  };

  const addRenewalPaymentTranche = () => {
    setRenewalConvertData(prev => ({
      ...prev,
      payment_tranches: [...prev.payment_tranches, { amount: '', percentage: '', date: '', notes: '' }]
    }));
  };

  const updateRenewalPaymentTranche = (index, field, value) => {
    const { grandTotal } = calcOnboardingPricing(renewalConvertData);
    const totalAmount = grandTotal > 0 ? grandTotal : (parseFloat(renewalConvertData.total_amount) || 0);
    
    setRenewalConvertData(prev => {
      const newTranches = prev.payment_tranches.map((t, i) => {
        if (i !== index) return t;
        const updated = { ...t, [field]: value };
        
        // Auto-calculate based on input
        if (field === 'percentage' && value && totalAmount > 0) {
          updated.amount = Math.round((parseFloat(value) / 100) * totalAmount).toString();
        } else if (field === 'amount' && value && totalAmount > 0) {
          updated.percentage = ((parseFloat(value) / totalAmount) * 100).toFixed(1);
        }
        
        return updated;
      });
      return { ...prev, payment_tranches: newTranches };
    });
  };

  const removeRenewalPaymentTranche = (index) => {
    if (renewalConvertData.payment_tranches.length > 1) {
      setRenewalConvertData(prev => ({
        ...prev,
        payment_tranches: prev.payment_tranches.filter((_, i) => i !== index)
      }));
    }
  };

  const handleRenewalMOUUpload = async (file) => {
    if (!file) return;
    setUploadingRenewalMOU(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await fetchClient.post(`${API}/upload`, formData, {
        headers: getAuthHeaders()
      });
      setRenewalConvertData(prev => ({ ...prev, mou_url: response.data.url }));
      toast.success('MOU uploaded successfully');
    } catch (error) {
      console.error('MOU upload error:', error);
      toast.error(getErrorMessage(error, 'Failed to upload MOU'));
    } finally {
      setUploadingRenewalMOU(false);
    }
  };

  // Fetch Relationship Managers
  const fetchRelationshipManagers = async () => {
    try {
      const res = await fetchClient.get(`${API}/schools/relationship-managers`, { headers: getAuthHeaders() });
      setRelationshipManagers(res.data || []);
    } catch (error) {
      console.error('Failed to fetch RMs:', error);
    }
  };

  // Assign Relationship Manager
  const handleAssignRM = async (rmId, rmName) => {
    if (!showAssignRMModal) return;
    const targetSchoolId = showAssignRMModal.id;
    try {
      await fetchClient.post(`${API}/schools/${targetSchoolId}/assign-rm`, {
        rm_id: rmId,
        rm_name: rmName
      }, { headers: getAuthHeaders() });
      toast.success('Relationship Manager assigned');
      setShowAssignRMModal(null);
      fetchInquiries();
      if (showOnboardingWorkflowModal?.id === targetSchoolId) {
        const updatedRes = await fetchClient.get(`${API}/schools/${targetSchoolId}/onboarding`, {
          headers: getAuthHeaders()
        });
        setShowOnboardingWorkflowModal(prev => (prev && prev.id === targetSchoolId ? {
          ...prev,
          relationship_manager_id: rmId,
          relationship_manager_name: rmName,
          onboarding_workflow: updatedRes.data?.workflow || prev.onboarding_workflow,
        } : prev));
      }
    } catch (error) {
      toast.error('Failed to assign RM');
    }
  };

  // Ticket voice recording functions
  const startTicketRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ticketMediaRecorderRef.current = new MediaRecorder(stream);
      ticketAudioChunksRef.current = [];
      
      ticketMediaRecorderRef.current.ondataavailable = (event) => {
        ticketAudioChunksRef.current.push(event.data);
      };
      
      ticketMediaRecorderRef.current.onstop = () => {
        const blob = new Blob(ticketAudioChunksRef.current, { type: 'audio/webm' });
        setTicketAudioBlob(blob);
        setTicketAudioUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach(track => track.stop());
      };
      
      ticketMediaRecorderRef.current.start();
      setTicketRecording(true);
      setTicketRecordTime(0);
      ticketRecordingIntervalRef.current = setInterval(() => {
        setTicketRecordTime(prev => prev + 1);
      }, 1000);
    } catch (error) {
      toast.error('Failed to access microphone');
    }
  };

  const stopTicketRecording = () => {
    if (ticketMediaRecorderRef.current && ticketRecording) {
      ticketMediaRecorderRef.current.stop();
      setTicketRecording(false);
      clearInterval(ticketRecordingIntervalRef.current);
    }
  };

  const handleTicketFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    
    setTicketUploading(true);
    try {
      for (const file of files) {
        const formData = new FormData();
        formData.append('file', file);
        
        const response = await fetchClient.post(`${API}/upload`, formData, {
          headers: getAuthHeaders()
        });
        
        setTicketAttachments(prev => [...prev, {
          name: file.name,
          url: response.data.url,
          type: file.type,
          isVoiceNote: false
        }]);
      }
      toast.success('File uploaded');
    } catch (error) {
      toast.error('Failed to upload file');
    } finally {
      setTicketUploading(false);
      if (ticketFileInputRef.current) ticketFileInputRef.current.value = '';
    }
  };

  // Delete lead handler
  const handleDeleteLead = async (inquiry) => {
    if (!window.confirm(`Are you sure you want to delete the lead for "${inquiry.school_name}"? This action cannot be undone.`)) {
      return;
    }
    try {
      await fetchClient.delete(`${API}/schools/inquiry/${inquiry.id}`, {
        headers: getAuthHeaders()
      });
      toast.success('Lead deleted successfully');
      fetchInquiries();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to delete lead');
    }
  };

  // Delete contact handler
  const handleDeleteContact = async (inquiryId, contactIndex, contactName) => {
    if (!window.confirm(`Are you sure you want to delete the contact "${contactName}"?`)) {
      return;
    }
    try {
      await fetchClient.delete(`${API}/schools/inquiry/${inquiryId}/contacts/${contactIndex}`, {
        headers: getAuthHeaders()
      });
      toast.success('Contact deleted successfully');
      fetchInquiries();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to delete contact');
    }
  };

  // Raise Ticket on behalf of school
  const handleRaiseTicket = async () => {
    if (!showRaiseTicketModal || !ticketData.subject || !ticketData.query_type) {
      toast.error('Please select query type and enter subject');
      return;
    }
    try {
      // Upload voice note if exists
      let allAttachments = [...ticketAttachments];
      if (ticketAudioBlob) {
        const formData = new FormData();
        formData.append('file', ticketAudioBlob, 'voice-note.webm');
        const uploadResponse = await fetchClient.post(`${API}/upload`, formData, {
          headers: getAuthHeaders()
        });
        allAttachments.push({
          name: 'Voice Note',
          url: uploadResponse.data.url,
          type: 'audio/webm',
          isVoiceNote: true
        });
      }
      
      await fetchClient.post(`${API}/schools/${showRaiseTicketModal.id}/raise-ticket`, {
        query_type: ticketData.query_type,
        related_to: ticketData.related_to,
        subject: ticketData.subject,
        description: ticketData.description,
        priority: ticketData.priority,
        source: ticketData.source,
        user_type: ticketData.user_type,
        contact_name: ticketData.contact_name || showRaiseTicketModal.contact_name,
        contact_phone: ticketData.contact_phone || showRaiseTicketModal.phone,
        contact_email: ticketData.contact_email || showRaiseTicketModal.email,
        attachments: allAttachments
      }, { headers: getAuthHeaders() });
      toast.success('Ticket raised successfully');
      setShowRaiseTicketModal(null);
      setTicketData({ query_type: '', related_to: '', subject: '', description: '', priority: 'medium', contact_name: '', contact_phone: '', contact_email: '', source: 'school_crm', user_type: 'school' });
      setTicketAttachments([]);
      setTicketAudioBlob(null);
      setTicketAudioUrl(null);
      setTicketRecordTime(0);
    } catch (error) {
      toast.error('Failed to raise ticket');
    }
  };

  // Document upload handler (atomic add-document + in-flight ref lock prevents duplicate uploads)
  const handleDocumentUpload = async (file, docType) => {
    if (!file || !showDocumentsModal || uploadingDocRef.current) return;
    const schoolId = showDocumentsModal.id;
    uploadingDocRef.current = true;
    setUploadingDoc(true);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const uploadType = String(docType || '').trim().toLowerCase() === 'mou' ? 'mou' : 'general';
      const uploadRes = await fetchClient.post(`${API}/upload?type=${uploadType}`, formData, {
        headers: getAuthHeaders()
      });

      const fileUrl = uploadRes.data?.url;
      if (!fileUrl) throw new Error('Upload returned no URL');

      const newDoc = {
        type: docType,
        url: fileUrl,
        name: file.name,
        uploaded_at: new Date().toISOString(),
        uploaded_by: user?.name || user?.email || 'Admin'
      };

      const addRes = await fetchClient.post(`${API}/schools/${schoolId}/add-document`, newDoc, {
        headers: getAuthHeaders()
      });
      const updatedDocs = Array.isArray(addRes.data?.documents)
        ? addRes.data.documents
        : [...(showDocumentsModal.documents || []), newDoc];

      invalidateCache('schools');
      setShowDocumentsModal(prev => (prev && prev.id === schoolId ? { ...prev, documents: updatedDocs } : prev));
      setInquiries(prev => prev.map(inq => (
        inq.id === schoolId
          ? {
              ...inq,
              documents: updatedDocs,
              ...(uploadType === 'mou' && !inq.onboarding_data?.mou_url
                ? { onboarding_data: { ...(inq.onboarding_data || {}), mou_url: fileUrl } }
                : {}),
            }
          : inq
      )));
      toast.success(`${docType} uploaded successfully`);
      fetchInquiries({ background: true, force: true });
    } catch (error) {
      console.error('Document upload error:', error);
      toast.error(error?.response?.data?.detail || 'Failed to upload document');
    } finally {
      uploadingDocRef.current = false;
      setUploadingDoc(false);
    }
  };

  const deleteDocument = async (docIndex) => {
    if (!showDocumentsModal || deletingDocRef.current) return;
    const schoolId = showDocumentsModal.id;
    const existingDocs = showDocumentsModal.documents || [];
    const targetDoc = existingDocs[docIndex];
    if (!targetDoc) return;

    deletingDocRef.current = true;
    setDeletingDocIdx(docIndex);
    try {
      const delRes = await fetchClient.delete(`${API}/schools/${schoolId}/documents`, {
        headers: getAuthHeaders(),
        params: {
          index: docIndex,
          url: targetDoc.url || undefined,
          uploaded_at: targetDoc.uploaded_at || undefined,
          name: targetDoc.name || undefined,
        },
      });
      const updatedDocs = Array.isArray(delRes.data?.documents)
        ? delRes.data.documents
        : existingDocs.filter((_, idx) => idx !== docIndex);
      const nextMouUrl = delRes.data?.mou_url;

      invalidateCache('schools');
      setShowDocumentsModal(prev => (prev && prev.id === schoolId ? { ...prev, documents: updatedDocs } : prev));
      setInquiries(prev => prev.map(inq => (
        inq.id === schoolId
          ? {
              ...inq,
              documents: updatedDocs,
              ...(nextMouUrl !== undefined
                ? { onboarding_data: { ...(inq.onboarding_data || {}), mou_url: nextMouUrl } }
                : {}),
            }
          : inq
      )));
      toast.success('Document removed');
      fetchInquiries({ background: true, force: true });
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to remove document');
    } finally {
      deletingDocRef.current = false;
      setDeletingDocIdx(null);
    }
  };

  const generateMOUPDF = async (overrideSchool = null, overrideData = null) => {
    const school = overrideSchool || showOnboardModal;
    const data = overrideData || onboardData;
    if (!school) return;
    setGeneratingMOU(true);
    try {
      await generateMOUDocument(school, data, { API, getAuthHeaders, user, toast, fetchInquiries, setOnboardData });
    } catch (err) {
      console.error('MOU generation error:', err);
      toast.error('Failed to generate MOU: ' + (err.message || 'Unknown error'));
    } finally {
      setGeneratingMOU(false);
    }
  };

  // Generate MOU from the Edit School popup (showEditOnboardingModal)
  const generateEditMOUPDF = async () => {
    const school = showEditOnboardingModal;
    if (!school) return;
    setGeneratingEditMOU(true);
    try {
      // Pass setEditOnboardData as setOnboardData so the URL is saved into the edit modal state
      await generateMOUDocument(school, editOnboardData, {
        API, getAuthHeaders, user, toast, fetchInquiries,
        setOnboardData: setEditOnboardData,
      });
    } catch (err) {
      console.error('Edit MOU generation error:', err);
      toast.error('Failed to generate MOU: ' + (err.message || 'Unknown error'));
    } finally {
      setGeneratingEditMOU(false);
    }
  };

  // ═══ GENERATE PARENT CIRCULAR DOC ═══════════════════════════════════════════
  const generateParentCircularPDF = async (schoolOverride = null, dataOverride = null, setDataFunc = null) => {
    const school = schoolOverride || showOnboardModal;
    const data = dataOverride || onboardData;
    const setData = setDataFunc || setOnboardData;
    if (!school) return;
    setGeneratingParentCircular(true);
    try {
      await generateParentCircularDocument(school, data, { API, getAuthHeaders, user, toast, fetchInquiries, setData });
    } catch (err) {
      console.error('Parent Circular generation error:', err);
      toast.error('Failed to generate Parent Circular: ' + (err.message || 'Unknown error'));
    } finally {
      setGeneratingParentCircular(false);
    }
  };

  const handleOnboardSchool = async (saveAsDraft = false) => {
    if (!showOnboardModal) return;
    
    try {
      // Calculate totals based on pricing type, additional services & GST
      const { totalStudents, subtotal, grandTotal } = calcOnboardingPricing(onboardData);
      const totalAmount = grandTotal > 0 ? grandTotal : (parseFloat(onboardData.total_amount) || 0);
      const shareBaseAmount = subtotal > 0 ? subtotal : totalAmount;
      
      // Convert dates to strings - ensure they are proper string format
      const contractStart = onboardData.contract_start 
        ? (typeof onboardData.contract_start === 'string' 
            ? onboardData.contract_start 
            : (onboardData.contract_start instanceof Date 
                ? format(onboardData.contract_start, 'yyyy-MM-dd')
                : String(onboardData.contract_start)))
        : '';
      const contractEnd = onboardData.contract_end 
        ? (typeof onboardData.contract_end === 'string' 
            ? onboardData.contract_end 
            : (onboardData.contract_end instanceof Date 
                ? format(onboardData.contract_end, 'yyyy-MM-dd')
                : String(onboardData.contract_end)))
        : '';
      
      // Format school contacts - combine country code with phone number & mark primary
      const { primaryFields, formattedContacts } = extractPrimaryAndContacts(onboardData.school_contacts);
      
      // Format payment tranches - ensure all values are strings/numbers
      // For online payments, tranches are not used
      const formattedTranches = onboardData.payment_mode === 'online' ? [] : onboardData.payment_tranches
        .filter(t => t.amount || t.percentage)
        .map(t => ({
          percentage: String(t.percentage || ''),
          amount: String(t.amount || ''),
          date: String(t.date || ''),
          notes: String(t.notes || '')
        }));
      
      await fetchClient.post(`${API}/schools/onboard`, {
        school_id: showOnboardModal.id,
        offering: String(onboardData.offering || ''),
        model: String(onboardData.model || ''),
        book_type: String(onboardData.book_type || ''),
        kit_type: String(onboardData.kit_type || ''),
        lab_kit_count: onboardData.kit_type === 'lab_setup' ? String(onboardData.lab_kit_count || '') : '',
        kit_ratio: onboardData.kit_type === 'lab_setup' ? String(onboardData.kit_ratio || '1:2') : '',
        course_type: String(onboardData.course_type || ''),
        training_type: String(onboardData.training_type || ''),
        pricing_type: String(onboardData.pricing_type || 'per_student'),
        fixed_price: String(onboardData.fixed_price || ''),
        grade_pricing: onboardData.grade_pricing.filter(g => g.grade && g.students),
        total_students: totalStudents,
        total_amount: totalAmount,
        school_contacts: formattedContacts,
        ...(primaryFields.contact_name ? { contact_name: primaryFields.contact_name } : {}),
        ...(primaryFields.contact_role !== undefined ? { contact_role: primaryFields.contact_role } : {}),
        ...(primaryFields.phone ? { phone: primaryFields.phone } : {}),
        ...(primaryFields.email !== undefined ? { email: primaryFields.email } : {}),
        payment_mode: String(onboardData.payment_mode || ''),
        payment_method: onboardData.payment_mode === 'online' ? 'student' : String(onboardData.payment_method || ''),
        payment_tranches: formattedTranches,
        distributor_name: onboardData.payment_mode === 'from_distributor' ? String(onboardData.distributor_name || '') : '',
        distributor_address: onboardData.payment_mode === 'from_distributor' ? String(onboardData.distributor_address || '') : '',
        distributor_gstin: onboardData.payment_mode === 'from_distributor' ? String(onboardData.distributor_gstin || '') : '',
        distributor_contact_email: onboardData.payment_mode === 'from_distributor' ? String(onboardData.distributor_contact_email || '') : '',
        distributor_contact_number: onboardData.payment_mode === 'from_distributor' ? String(onboardData.distributor_contact_number || '') : '',
        gst_type: String(onboardData.gst_type || ''),
        school_address: String(onboardData.school_address || ''),
        latitude: onboardData.latitude || null,
        longitude: onboardData.longitude || null,
        geofence_radius: onboardData.geofence_radius || 500,
        additional_services: onboardData.additional_services || [],
        deadline_date: String(onboardData.deadline_date || ''),
        contract_start: contractStart,
        contract_end: contractEnd,
        mou_url: String(onboardData.mou_url || ''),
        is_draft: saveAsDraft,
        // School Share and GP Share
        school_share_type: String(onboardData.school_share_type || 'none'),
        school_share_calc: String(onboardData.school_share_calc || 'lumpsum'),
        school_share_value: String(onboardData.school_share_value || ''),
        school_share_amount: (() => {
          if (onboardData.school_share_type === 'none' || !onboardData.school_share_value) return 0;
          const shareValue = parseFloat(onboardData.school_share_value) || 0;
          if (onboardData.school_share_type === 'percentage') {
            return (shareValue / 100) * shareBaseAmount;
          } else {
            if (onboardData.school_share_calc === 'per_student') {
              return shareValue * totalStudents;
            }
            return shareValue;
          }
        })(),
        gp_share_type: String(onboardData.gp_share_type || 'none'),
        gp_share_calc: String(onboardData.gp_share_calc || 'lumpsum'),
        gp_share_value: String(onboardData.gp_share_value || ''),
        gp_share_amount: (() => {
          if (onboardData.gp_share_type === 'none' || !onboardData.gp_share_value) return 0;
          const shareValue = parseFloat(onboardData.gp_share_value) || 0;
          if (onboardData.gp_share_type === 'percentage') {
            return (shareValue / 100) * shareBaseAmount;
          } else {
            if (onboardData.gp_share_calc === 'per_student') {
              return shareValue * totalStudents;
            }
            return shareValue;
          }
        })(),
      }, { headers: getAuthHeaders() });
      
      // Update school status based on save mode
      if (!saveAsDraft) {
        // Set status to converted and include location data at root level
        await fetchClient.patch(`${API}/schools/inquiry/${showOnboardModal.id}`, {
          status: 'converted',
          conversion_amount: String(totalAmount),
          latitude: onboardData.latitude || null,
          longitude: onboardData.longitude || null,
          geofence_radius: onboardData.geofence_radius || 500,
          address: onboardData.school_address || '',
        }, { headers: getAuthHeaders() });
        
        // Auto-initialize the onboarding workflow
        try {
          const response = await fetchClient.post(`${API}/schools/${showOnboardModal.id}/init-onboarding`, {}, {
            headers: getAuthHeaders()
          });
          const trackingUrl = `${window.location.origin}/track/${response.data.tracking_token}`;
          navigator.clipboard.writeText(trackingUrl);
          toast.success('School converted! Tracking link copied to clipboard.');
        } catch (initError) {
          console.log('Onboarding init skipped:', initError);
          toast.success('School marked as Converted!');
        }
      } else {
        toast.success('Draft saved! You can continue later.');
      }
      
      setShowOnboardModal(null);
      lastOnboardInquiryId.current = null;
      setOnboardData({
        offering: '', model: '', book_type: '', kit_type: '', lab_kit_count: '', course_type: '', training_type: '',
        pricing_type: 'per_student', fixed_price: '',
        grade_pricing: [{ grade: '', price_per_student: '' }],
        total_students: 0, total_amount: 0, school_contacts: [{ name: '', phone_number: '', country_code: '+91', email: '', role: '', is_primary: true }],
        payment_mode: 'from_school', payment_method: '', payment_tranches: [{ amount: '', percentage: '', date: '', notes: '' }],
        deadline_date: '',
        contract_start: '', contract_end: '', mou_url: '', is_draft: false,
        school_share_type: 'none', school_share_calc: 'lumpsum', school_share_value: '', school_share_amount: 0,
        gp_share_type: 'none', gp_share_calc: 'lumpsum', gp_share_value: '', gp_share_amount: 0,
      });
      fetchInquiries();
    } catch (error) {
      console.error('Onboard error:', error);
      toast.error(getErrorMessage(error, 'Failed to save conversion details'));
    }
  };

  const addGradePricing = () => {
    setOnboardData(prev => ({
      ...prev,
      grade_pricing: [...prev.grade_pricing, { grade: '', students: '', price_per_student: '' }]
    }));
  };

  // Extra Students helpers — used by both Onboard and Renewal Convert modals.
  const addExtraStudentEntry = (defaultGrade = '', defaultPrice = '') => {
    setExtraStudentsEntries(prev => [
      ...prev,
      {
        grade: defaultGrade || '',
        students: '',
        price_per_student: defaultPrice || '',
        notes: '',
        date: format(new Date(), 'yyyy-MM-dd'),
        increment_existing: false,
      },
    ]);
  };
  const updateExtraStudentEntry = (idx, field, value) => {
    setExtraStudentsEntries(prev => prev.map((e, i) => i === idx ? { ...e, [field]: value } : e));
  };
  const removeExtraStudentEntry = (idx) => {
    setExtraStudentsEntries(prev => prev.filter((_, i) => i !== idx));
  };
  const submitExtraStudents = async (schoolId) => {
    const valid = extraStudentsEntries
      .filter(e => e.grade && Number(e.students) > 0 && Number(e.price_per_student) > 0)
      .map(e => ({
        grade: e.grade,
        students: Number(e.students),
        price_per_student: Number(e.price_per_student),
        notes: e.notes || '',
        date: e.date || '',
        increment_existing: !!e.increment_existing,
      }));
    if (!valid.length) return { added: 0 };
    setSavingExtraStudents(true);
    try {
      const res = await fetchClient.post(
        `${API}/schools/${schoolId}/extra-students`,
        { entries: valid },
        { headers: getAuthHeaders() }
      );
      toast.success(`Added ${res.data?.added_tranches?.length || valid.length} extra-student tranche(s)`);
      setExtraStudentsEntries([]);
      return { added: valid.length };
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to add extra students');
      throw err;
    } finally {
      setSavingExtraStudents(false);
    }
  };

  const updateGradePricing = (index, field, value) => {
    setOnboardData(prev => ({
      ...prev,
      grade_pricing: prev.grade_pricing.map((g, i) => i === index ? { ...g, [field]: value } : g)
    }));
  };

  // Payment tranche helpers
  const addPaymentTranche = () => {
    setOnboardData(prev => ({
      ...prev,
      payment_tranches: [...prev.payment_tranches, { amount: '', percentage: '', date: '', notes: '' }]
    }));
  };

  const updatePaymentTranche = (index, field, value) => {
    const { grandTotal } = calcOnboardingPricing(onboardData);
    const totalAmount = grandTotal > 0 ? grandTotal : (parseFloat(onboardData.total_amount) || 0);
    
    setOnboardData(prev => {
      const newTranches = prev.payment_tranches.map((t, i) => {
        if (i !== index) return t;
        const updated = { ...t, [field]: value };
        
        // Auto-calculate based on input
        if (field === 'percentage' && value && totalAmount > 0) {
          updated.amount = Math.round((parseFloat(value) / 100) * totalAmount).toString();
        } else if (field === 'amount' && value && totalAmount > 0) {
          updated.percentage = ((parseFloat(value) / totalAmount) * 100).toFixed(1);
        }
        
        return updated;
      });
      return { ...prev, payment_tranches: newTranches };
    });
  };

  const removePaymentTranche = (index) => {
    if (onboardData.payment_tranches.length > 1) {
      setOnboardData(prev => ({
        ...prev,
        payment_tranches: prev.payment_tranches.filter((_, i) => i !== index)
      }));
    }
  };

  // MOU file upload handler
  const handleMOUUpload = async (file) => {
    if (!file) return;
    setUploadingMOU(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('type', 'mou');
      const response = await fetchClient.post(`${API}/upload?type=mou`, formData, {
        headers: getAuthHeaders()
      });
      setOnboardData(prev => ({ ...prev, mou_url: response.data.url }));
      toast.success('MOU uploaded successfully');
    } catch (error) {
      console.error('MOU upload error:', error);
      toast.error(getErrorMessage(error, 'Failed to upload MOU'));
    } finally {
      setUploadingMOU(false);
    }
  };

  // Calculate onboarding progress for drafts
  const calculateOnboardingProgress = (inquiry) => {
    if (!inquiry.onboarding_id || inquiry.onboarding_status !== 'draft') return null;
    let progress = 0;
    const steps = [];
    
    // Check which fields are filled (we'd need to fetch onboarding data, but for now use inquiry data)
    if (inquiry.model) { progress += 15; steps.push('Model selected'); }
    if (inquiry.total_students > 0) { progress += 20; steps.push('Students added'); }
    // Basic progress based on onboarding started
    if (inquiry.onboarding_id) { progress += 25; steps.push('Onboarding started'); }
    
    return { progress: Math.min(progress, 100), steps };
  };

  const handleAddLead = async () => {
    const { primaryContact, primaryFields, formattedContacts } = extractPrimaryAndContacts(
      newLead.school_contacts,
      { omitPlus91ForTopLevel: true }
    );
    const effectiveName = primaryFields.contact_name || newLead.contact_name;
    const effectivePhone = primaryFields.phone || (newLead.countryCode === '+91' ? newLead.phone : `${newLead.countryCode}${newLead.phone}`);
    const effectiveEmail = primaryFields.email || newLead.email || '';
    const effectiveRole = primaryFields.contact_role || newLead.contact_role || '';

    if (!newLead.school_name || !effectiveName || !effectivePhone) {
      toast.error('School name, primary contact name and phone are required');
      return;
    }
    if (newLead.source === 'referral' && !newLead.referred_by) {
      toast.error('Please enter who referred this lead');
      return;
    }
    // Clean phone for fallback email generation - remove spaces and special chars
    const cleanPhone = String(effectivePhone).replace(/[^0-9]/g, '');
    // Resolve assignee: 'self' → me, 'admin' → let backend auto-assign, 'gp' → chosen GP
    let assign_option = newLead.assign_option;
    let explicit_assigned_to = '';
    if (newLead.assign_option === 'gp') {
      if (!newLead.assigned_gp_id) {
        toast.error('Please pick a Growth Partner to assign this lead to');
        return;
      }
      explicit_assigned_to = newLead.assigned_gp_id;
      assign_option = 'admin'; // route through admin path but with explicit assignee
    }
    try {
      const response = await fetchClient.post(`${API}/schools/inquiry`, {
        school_name: newLead.school_name,
        contact_name: effectiveName,
        contact_role: effectiveRole,
        email: effectiveEmail || `${cleanPhone}@school.oll`,
        phone: effectivePhone,
        location: newLead.location,
        address: newLead.address || '',
        school_size: newLead.student_count || '',
        student_count: newLead.student_count || '',
        student_count_tier: newLead.student_count_tier || '',
        fee_range: '',
        board: newLead.board,
        meeting_type: newLead.meeting_type,
        meeting_date: newLead.meeting_date ? format(newLead.meeting_date, 'yyyy-MM-dd') : null,
        meeting_time: newLead.meeting_time,
        programs_interested: [],
        support_needed: [],
        source: newLead.source,
        referred_by: newLead.referred_by,
        notes: newLead.notes,
        quoted_price: newLead.quoted_price,
        quoted_price_mode: newLead.quoted_price_mode || 'fixed',
        is_upsell: !!newLead.is_upsell,
        parent_inquiry_id: newLead.parent_inquiry_id || '',
        selected_offerings: newLead.selected_offerings,
        book_samples_given: newLead.book_samples_given || '',
        book_samples_qty: newLead.book_samples_given === 'yes' && newLead.book_samples_qty !== ''
          ? parseInt(newLead.book_samples_qty, 10) || 0
          : null,
        assign_option,
        assigned_to: explicit_assigned_to,
        added_by: user?.id || user?.email,
        added_by_name: user?.name || 'Admin',
        school_contacts: formattedContacts.length > 0 ? formattedContacts : (primaryContact ? [primaryContact] : []),
      }, {
        headers: getAuthHeaders()
      });

      const savedInq = response?.data || {};
      const wasExistingUpdated = Boolean(newLead.is_upsell || inquiries.some((x) => x.id === savedInq.id));
      const destStage = savedInq.status || 'new';
      const destStageLabel = (SCHOOL_STAGE_META[destStage]?.label) || destStage;

      // Send introduction email if checkbox is checked and email is valid
      if (newLead.sendIntroEmail && effectiveEmail && !effectiveEmail.endsWith('@school.oll')) {
        const createdId = savedInq.id;
        if (createdId) {
          try {
            await fetchClient.post(`${API}/schools/${createdId}/send-crm-email`, {
              email_type: 'introduction',
              to_email: effectiveEmail
            }, { headers: getAuthHeaders() });
            toast.success(
              wasExistingUpdated
                ? `Updated "${savedInq.school_name || newLead.school_name}" (${destStageLabel}) & sent intro email!`
                : 'Lead added & introduction email sent!'
            );
          } catch (emailErr) {
            toast.success(
              wasExistingUpdated
                ? `Updated "${savedInq.school_name || newLead.school_name}" in ${destStageLabel}`
                : 'Lead added successfully'
            );
            toast.error('Could not send intro email: ' + (emailErr?.response?.data?.detail || 'Email error'));
          }
        } else {
          toast.success('Lead added successfully');
        }
      } else {
        toast.success(
          wasExistingUpdated
            ? `Updated existing school "${savedInq.school_name || newLead.school_name}" in ${destStageLabel} with new offering(s)!`
            : 'Lead added successfully'
        );
      }

      setShowAddForm(false);
      setNewLead({
        school_name: '',
        contact_name: '',
        contact_role: '',
        phone: '',
        countryCode: '+91',
        email: '',
        location: '',
        address: '',
        board: '',
        student_count: '',
        student_count_tier: '',
        meeting_type: 'offline',
        meeting_date: null,
        meeting_time: '',
        source: 'manual',
        referred_by: '',
        notes: '',
        quoted_price: '',
        quoted_price_mode: 'fixed',
        selected_offerings: [],
        book_samples_given: '',
        book_samples_qty: '',
        assign_option: 'self',
        assigned_gp_id: '',
        is_upsell: false,
        parent_inquiry_id: '',
        sendIntroEmail: false,
        school_contacts: [{ name: '', role: '', phone_number: '', country_code: '+91', email: '', is_primary: true }]
      });
      if (wasExistingUpdated) {
        setActiveTab('leads');
        setActiveSection(['lost', 'lost_lead', 'lost_customer'].includes(destStage) ? 'lost' : destStage);
      }
      fetchInquiries({ background: true, force: true });
    } catch (error) {
      console.error('Add lead error:', error?.response?.data || error);
      toast.error(error?.response?.data?.detail || 'Failed to add lead');
    }
  };

  const handleAddComment = async () => {
    if (!newComment.trim()) {
      toast.error('Please enter a comment');
      return;
    }
    try {
      await fetchClient.post(`${API}/schools/comment/${showCommentModal.id}`, 
        { text: newComment },
        { headers: getAuthHeaders() }
      );
      toast.success('Comment added');
      setNewComment('');
      setShowCommentModal(null);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to add comment');
    }
  };

  const handleSaveEdit = async () => {
    if (!viewInquiry) return;
    try {
      const { primaryFields, formattedContacts } = extractPrimaryAndContacts(
        editData.school_contacts,
        { omitPlus91ForTopLevel: true }
      );
      await fetchClient.patch(`${API}/schools/inquiry/${viewInquiry.id}`, {
        school_name: editData.school_name,
        contact_name: primaryFields.contact_name || editData.contact_name,
        contact_role: primaryFields.contact_role || viewInquiry.contact_role || '',
        phone: primaryFields.phone || editData.phone,
        email: primaryFields.email || editData.email,
        ...(formattedContacts.length > 0 ? {
          school_contacts: formattedContacts,
          ...(viewInquiry.onboarding_data ? { onboarding_data: { ...viewInquiry.onboarding_data, school_contacts: formattedContacts } } : {}),
        } : {}),
        meeting_date: editData.meeting_date || null,
        meeting_time: editData.meeting_time || null,
        notes: editData.notes
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Lead updated successfully');
      setEditMode(false);
      setViewInquiry(null);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to update lead');
    }
  };

  const handleAddViewComment = async () => {
    if (!viewComment.trim() || !viewInquiry) return;
    try {
      await fetchClient.post(`${API}/schools/comment/${viewInquiry.id}`, 
        { text: viewComment },
        { headers: getAuthHeaders() }
      );
      toast.success('Comment added');
      setViewComment('');
      // Refresh the viewInquiry data
      const response = await fetchClient.get(`${API}/schools/inquiries`, { headers: getAuthHeaders() });
      const updatedInquiry = response.data.find(i => i.id === viewInquiry.id);
      if (updatedInquiry) setViewInquiry(updatedInquiry);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to add comment');
    }
  };

  // Add additional meeting (followup meeting)
  const handleAddMeeting = async () => {
    if (!newMeetingData.date || !newMeetingData.time) {
      toast.error('Please select date and time');
      return;
    }
    try {
      const meetingEntry = {
        id: `meeting-${Date.now()}`,
        date: format(newMeetingData.date, 'yyyy-MM-dd'),
        time: newMeetingData.time,
        type: newMeetingData.type,
        notes: newMeetingData.notes,
        created_at: new Date().toISOString(),
        status: 'scheduled'
      };
      
      const existingMeetings = showAddMeetingModal.meetings || [];
      await fetchClient.patch(`${API}/schools/inquiry/${showAddMeetingModal.id}`, {
        meetings: [...existingMeetings, meetingEntry]
      }, { headers: getAuthHeaders() });
      
      toast.success('Followup meeting added');
      setShowAddMeetingModal(null);
      setNewMeetingData({ date: null, time: '', type: 'offline', notes: '' });
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to add meeting');
    }
  };

  // Update contact details
  const handleUpdateContact = async () => {
    if (!editContactData.name || !editContactData.phone) {
      toast.error('Name and phone are required');
      return;
    }
    try {
      // Update the contact in the school's data
      const school = inquiries.find(i => i.id === editContactData.school_id);
      if (!school) {
        toast.error('School not found');
        return;
      }

      const isPrimary = showEditContactModal.id.endsWith('-primary');
      
      if (isPrimary) {
        await fetchClient.patch(`${API}/schools/inquiry/${editContactData.school_id}`, {
          contact_name: editContactData.name,
          phone: editContactData.phone,
          email: editContactData.email,
          contact_birthday: editContactData.birthday,
          contact_anniversary: editContactData.anniversary,
          contact_notes: editContactData.notes
        }, { headers: getAuthHeaders() });
      } else {
        const hasOnboardingContacts = Array.isArray(school.onboarding_data?.school_contacts) && school.onboarding_data.school_contacts.length > 0;
        const contacts = [...(hasOnboardingContacts ? school.onboarding_data.school_contacts : (school.school_contacts || []))];
        const contactIdx = parseInt(showEditContactModal.id.split('-contact-')[1], 10);
        if (contacts[contactIdx]) {
          contacts[contactIdx] = {
            ...contacts[contactIdx],
            name: editContactData.name,
            phone: editContactData.phone,
            email: editContactData.email,
            role: editContactData.role,
            birthday: editContactData.birthday,
            anniversary: editContactData.anniversary,
            notes: editContactData.notes
          };
          const patchBody = {
            school_contacts: contacts,
            ...(school.onboarding_data ? { onboarding_data: { ...school.onboarding_data, school_contacts: contacts } } : {}),
            ...(contacts[contactIdx]?.is_primary || showEditContactModal.is_primary ? {
              contact_name: editContactData.name,
              contact_role: editContactData.role,
              phone: editContactData.phone,
              email: editContactData.email,
              contact_birthday: editContactData.birthday,
              contact_anniversary: editContactData.anniversary,
              contact_notes: editContactData.notes,
            } : {}),
          };
          await fetchClient.patch(`${API}/schools/inquiry/${editContactData.school_id}`, patchBody, { headers: getAuthHeaders() });
        }
      }
      
      toast.success('Contact updated');
      setShowEditContactModal(null);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to update contact');
    }
  };

  // Initialize onboarding workflow for a converted school
  const handleInitOnboarding = async (school) => {
    try {
      const response = await fetchClient.post(`${API}/schools/${school.id}/init-onboarding`, {}, {
        headers: getAuthHeaders()
      });
      toast.success('Onboarding workflow started!');
      // Copy tracking link
      const trackingUrl = `${window.location.origin}/track/${response.data.tracking_token}`;
      navigator.clipboard.writeText(trackingUrl);
      toast.success('Tracking link copied to clipboard!');
      fetchInquiries();
      // Open the workflow modal
      const updatedSchool = { ...school, onboarding_workflow: response.data.school.onboarding_workflow };
      setShowOnboardingWorkflowModal(updatedSchool);
    } catch (error) {
      toast.error('Failed to initialize onboarding');
    }
  };

  // Update an onboarding step
  // ── Checkin API handlers ──────────────────────────────────────────────────
  const fetchCheckinEducators = async () => {
    if (checkinEducators.length > 0) return; // already loaded
    setCheckinEducatorsLoading(true);
    try {
      const res = await fetchClient.get(`${API}/schools/checkin/educators`, { headers: getAuthHeaders() });
      setCheckinEducators(res.data.educators || []);
    } catch (err) {
      const status = err?.response?.status;
      const detail = err?.response?.data?.detail;
      if (status === 401 || status === 403) {
        toast.error('Session expired — please sign in again to load educators');
      } else if (status === 502) {
        toast.error(`Checkin API unreachable${detail ? ` (${detail})` : ''}`);
      } else {
        toast.error(detail || 'Could not load educators from checkin system');
      }
    } finally {
      setCheckinEducatorsLoading(false);
    }
  };

  const saveTimetableToCheckin = async (schoolId) => {
    if (!timetableFormLocal.start_date || !timetableFormLocal.end_date || !(timetableFormLocal.days_of_week || []).length) {
      toast.error('Please fill Start Date, End Date, and select at least one day');
      return;
    }
    if (!timetableFormLocal.educator_id) {
      toast.error('Please select an educator');
      return;
    }
    setSavingTimetable(true);
    try {
      // Include the active timetable id so the backend UPDATES that one
      // instead of always creating a new record.
      const body = { ...timetableFormLocal };
      if (activeTimetableId) body.timetable_id = activeTimetableId;
      const res = await fetchClient.post(`${API}/schools/${schoolId}/timetable`, body, { headers: getAuthHeaders() });
      const timetableId = res.data.timetable_id;
      // Also save locally to onboarding step (only when called from onboarding workflow).
      // Persist form data even if CheckIn didn't accept the write, so admin's
      // work is preserved and will sync when a write-capable key is set.
      if (showOnboardingWorkflowModal) {
        await handleUpdateOnboardingStep(schoolId, 'timetable_finalization', {
          data: {
            ...timetableFormLocal,
            timetable_created: !!timetableId,
            checkin_timetable_id: timetableId || null,
            sync_warning: res.data.warning || null,
          }
        });
      }
      if (res.data.warning) {
        toast.warning(res.data.warning, { duration: 8000 });
      } else {
        toast.success(`Timetable ${timetableId ? (activeTimetableId ? 'updated' : 'created') : 'saved locally'}`);
      }
      // Refresh the timetable list so newly-created ids show up as tabs
      try {
        const refresh = await fetchClient.get(`${API}/schools/${schoolId}/timetable`, { headers: getAuthHeaders() });
        setAllSchoolTimetables(refresh.data.timetables || []);
        setActiveTimetableId(timetableId);
      } catch (e) { /* ignore */ }
      setShowTimetableBuilder(null);
      // Keep the standalone modal open so admin can add another timetable
      // (don't auto-close — they may want to add an assistant educator next).
      // Refresh sessions if sessions modal is open
      if (showSessionsModal) fetchSchoolSessions(showSessionsModal, sessionsFilter);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to save timetable');
    } finally {
      setSavingTimetable(false);
    }
  };

  const fetchSchoolSessions = async (school, filters = {}) => {
    setSessionsLoading(true);
    try {
      // Always ensure educators are loaded BEFORE sessions so name lookup works immediately
      let eduList = checkinEducators;
      if (eduList.length === 0) {
        try {
          setCheckinEducatorsLoading(true);
          const eduRes = await fetchClient.get(`${API}/schools/checkin/educators`, { headers: getAuthHeaders() });
          eduList = eduRes.data.educators || [];
          setCheckinEducators(eduList);
        } catch {
          // non-critical — fall back to UUID
        } finally {
          setCheckinEducatorsLoading(false);
        }
      }

      const params = new URLSearchParams({ per_page: 30, ...filters });
      Object.keys(filters).forEach(k => { if (!filters[k]) params.delete(k); });
      const res = await fetchClient.get(`${API}/schools/${school.id}/checkin-sessions?${params}`, { headers: getAuthHeaders() });
      setSessionsData(res.data.sessions || []);
      setSessionsMeta(res.data.meta || {});
    } catch {
      toast.error('Failed to load sessions');
      setSessionsData([]);
    } finally {
      setSessionsLoading(false);
    }
  };

  const updateSession = async (sessionId) => {
    try {
      await fetchClient.put(`${API}/schools/${showSessionsModal.id}/checkin-sessions/${sessionId}`, sessionEditForm, { headers: getAuthHeaders() });
      toast.success('Session updated');
      setEditingSession(null);
      setSessionEditForm({});
      fetchSchoolSessions(showSessionsModal, sessionsFilter);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to update session');
    }
  };

  const updateSessionFull = async () => {
    if (!showEditSessionModal) return;
    try {
      await fetchClient.put(`${API}/schools/${showSessionsModal.id}/checkin-sessions/${showEditSessionModal.id}`, editSessionFullForm, { headers: getAuthHeaders() });
      toast.success('Session updated');
      setShowEditSessionModal(null);
      setEditSessionFullForm({});
      fetchSchoolSessions(showSessionsModal, sessionsFilter);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to update session');
    }
  };

  // Day name short↔full conversion for timetable
  const FULL_TO_SHORT = { monday:'Mon', tuesday:'Tue', wednesday:'Wed', thursday:'Thu', friday:'Fri', saturday:'Sat', sunday:'Sun' };

  // Hydrate the form fields from a checkin-API timetable record (or reset to blank)
  const _hydrateTimetableForm = (t) => {
    if (!t) {
      setTimetableFormLocal({ session_mode: 'offline', start_date: '', end_date: '', days_of_week: [], time_slots: {}, sessions_per_week: '', timetable_status: 'active', notes: '', educator_id: '' });
      setActiveTimetableId(null);
      return;
    }
    const shortDays = (t.days_of_week || []).map(d => FULL_TO_SHORT[d] || d);
    const mappedSlots = {};
    for (const [fullDay, slots] of Object.entries(t.time_slots || {})) {
      const shortDay = FULL_TO_SHORT[fullDay] || fullDay;
      mappedSlots[shortDay] = (slots || []).map(s => ({ start: s.start_time || '', end: s.end_time || '' }));
    }
    setTimetableFormLocal({
      educator_id: t.educator_id || '',
      session_mode: t.mode || 'offline',
      start_date: t.start_date || '',
      end_date: t.end_date || '',
      days_of_week: shortDays,
      time_slots: mappedSlots,
      sessions_per_week: '',
      timetable_status: t.is_active === false ? 'inactive' : 'active',
      notes: '',
    });
    setActiveTimetableId(t.id || null);
  };

  const openStandaloneTimetableEditor = async (school) => {
    setStandaloneTimetableLoading(true);
    // Ensure educators are loaded — but never block the modal on this.
    // If the CheckIn API is unreachable (preview / read-only), surface a
    // clear warning instead of leaving the admin staring at an empty dropdown.
    let educatorError = null;
    if (checkinEducators.length === 0) {
      try {
        setCheckinEducatorsLoading(true);
        const eduRes = await fetchClient.get(`${API}/schools/checkin/educators`, {
          headers: getAuthHeaders(),
          timeout: 8000,
        });
        setCheckinEducators(eduRes.data.educators || []);
      } catch (e) {
        educatorError = e?.response?.data?.detail || 'CheckIn API unreachable — educator list unavailable';
      } finally { setCheckinEducatorsLoading(false); }
    }
    try {
      const res = await fetchClient.get(`${API}/schools/${school.id}/timetable`, {
        headers: getAuthHeaders(), timeout: 8000,
      });
      const list = res.data.timetables || (res.data.timetable ? [res.data.timetable] : []);
      setAllSchoolTimetables(list);
      _hydrateTimetableForm(list[0] || null);
    } catch {
      setAllSchoolTimetables([]);
      _hydrateTimetableForm(null);
    } finally {
      setStandaloneTimetableLoading(false);
    }
    if (educatorError) {
      toast.warning(`Educator list couldn't load — you can still enter timetable details, but the CheckIn link may be delayed. (${educatorError})`, { duration: 6000 });
    }
    setShowStandaloneTimetableModal(school);
  };

  const switchTimetable = (timetableId) => {
    const t = allSchoolTimetables.find(x => x.id === timetableId);
    _hydrateTimetableForm(t || null);
  };

  const startNewTimetable = () => {
    _hydrateTimetableForm(null);
  };

  const duplicateCurrentTimetable = () => {
    // Keep all form fields except educator_id; new save will create a new record
    setActiveTimetableId(null);
    setTimetableFormLocal(p => ({ ...p, educator_id: '' }));
    toast.success('Form duplicated — pick a different educator and save');
  };

  const deleteTimetable = async (timetableId) => {
    if (!showStandaloneTimetableModal) return;
    if (!window.confirm('Remove this timetable from the school?')) return;
    try {
      await fetchClient.delete(`${API}/schools/${showStandaloneTimetableModal.id}/timetable/${timetableId}`, { headers: getAuthHeaders() });
      toast.success('Timetable removed');
      const next = allSchoolTimetables.filter(t => t.id !== timetableId);
      setAllSchoolTimetables(next);
      if (activeTimetableId === timetableId) _hydrateTimetableForm(next[0] || null);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not delete');
    }
  };
  // ─────────────────────────────────────────────────────────────────────────

  // Debounce buffer for onboarding-step field edits.
  // Every keystroke used to PATCH + refetch inquiries + toast → made the whole
  // modal feel like it was reloading. Now we update the visible modal state
  // instantly and only hit the API 700 ms after the user stops typing.
  const stepDebounceTimersRef = useRef({});

  const ONBOARDING_STEP_DEFAULTS = {
    mou_signing: { title: 'MOU Signing', description: 'Memorandum of Understanding signed' },
    payment_collection: { title: 'Payment Collection', description: 'Initial payment received from school' },
    rm_allocation: { title: 'RM Allocation', description: 'Relationship Manager assigned to manage school execution' },
    whatsapp_group: { title: 'WhatsApp Group Creation', description: 'Official school communication WhatsApp group created' },
    kit_delivery: { title: 'Kit Delivery & Tracking', description: 'Kits dispatched and delivered to school' },
    book_delivery: { title: 'Book Delivery', description: 'Books dispatched and delivered to school' },
    book_allocation: { title: 'Book Distribution', description: 'Books distributed to students and teachers' },
    distribution_checking: { title: 'Kit Distribution', description: 'Kits distributed to students and verified' },
    lab_setup: { title: 'Lab Setup', description: 'School lab installed and configured' },
    lab_refilling: { title: 'Kits Checking & Refilling', description: 'Existing lab kits inspected and refilled for renewal' },
    technical_check: { title: 'Technical Check', description: 'All technical requirements verified' },
    teacher_training: { title: 'Teacher Training', description: 'Teachers trained and certified' },
    teacher_allocation: { title: 'Teacher Allocation', description: 'OLL educator allocated to the school for student training' },
    teacher_approval: { title: 'Teacher Approval from School', description: 'School principal/contact approves the allocated educator' },
    timetable_finalization: { title: 'Timetable Creation', description: 'Class timetable created and confirmed by school' },
    calendar_making: { title: 'Calendar Making', description: 'Academic calendar finalized with all events' },
    lms_setup: { title: 'LMS Setup', description: 'Student credentials uploaded to LMS' },
    school_confirmation: { title: 'School Finalization', description: 'Final confirmation received from school' },
  };

  const handleUpdateOnboardingStep = async (schoolId, stepKey, patch, { silent = false } = {}) => {
    try {
      await fetchClient.patch(`${API}/schools/${schoolId}/onboarding-step/${stepKey}`, patch, {
        headers: getAuthHeaders()
      });
      if (!silent) {
        toast.success('Step updated');
        fetchInquiries();
        const response = await fetchClient.get(`${API}/schools/${schoolId}/onboarding`, {
          headers: getAuthHeaders()
        });
        setShowOnboardingWorkflowModal(prev => (prev ? {
          ...prev,
          onboarding_workflow: response.data.workflow
        } : prev));
      }
    } catch (error) {
      if (!silent) toast.error('Failed to update step');
    }
  };

  // Merge a single field into the modal's step data optimistically, mark step dirty,
  // and debounce a silent PATCH while also allowing explicit Save Changes.
  const handleStepFieldChange = (schoolId, stepKey, field, value) => {
    setShowOnboardingWorkflowModal(prev => {
      if (!prev?.onboarding_workflow?.steps?.[stepKey]) return prev;
      const nextSteps = { ...prev.onboarding_workflow.steps };
      nextSteps[stepKey] = {
        ...nextSteps[stepKey],
        data: { ...(nextSteps[stepKey].data || {}), [field]: value },
      };
      return {
        ...prev,
        onboarding_workflow: { ...prev.onboarding_workflow, steps: nextSteps },
      };
    });

    dirtyWorkflowStepsRef.current[stepKey] = true;
    setHasUnsavedWorkflowChanges(true);

    const timerKey = `${schoolId}::${stepKey}::${field}`;
    if (stepDebounceTimersRef.current[timerKey]) {
      clearTimeout(stepDebounceTimersRef.current[timerKey]);
    }
    stepDebounceTimersRef.current[timerKey] = setTimeout(async () => {
      await handleUpdateOnboardingStep(schoolId, stepKey, { data: { [field]: value } }, { silent: true });
      delete stepDebounceTimersRef.current[timerKey];
      // Clear dirty indicator once no timers are pending for this step
      const stillPending = Object.keys(stepDebounceTimersRef.current).some(k => k.startsWith(`${schoolId}::`));
      if (!stillPending) {
        dirtyWorkflowStepsRef.current = {};
        setHasUnsavedWorkflowChanges(false);
      }
    }, 700);
  };

  // Explicit Save Changes action inside Converted Onboarding Workflow modal
  const handleSaveOnboardingWorkflow = async () => {
    const school = showOnboardingWorkflowModal;
    if (!school?.id) return;
    const schoolId = school.id;

    // Clear all pending debounce timers for this school so we flush cleanly
    Object.keys(stepDebounceTimersRef.current).forEach((timerKey) => {
      if (timerKey.startsWith(`${schoolId}::`)) {
        clearTimeout(stepDebounceTimersRef.current[timerKey]);
        delete stepDebounceTimersRef.current[timerKey];
      }
    });

    const steps = school.onboarding_workflow?.steps || {};
    const dirtyKeys = Object.keys(dirtyWorkflowStepsRef.current).filter((k) => steps[k]);
    const keysToSave = dirtyKeys.length > 0 ? dirtyKeys : Object.keys(steps).filter((k) => steps[k]?.data);

    setSavingWorkflow(true);
    try {
      for (const stepKey of keysToSave) {
        const stepObj = steps[stepKey];
        if (!stepObj) continue;
        await fetchClient.patch(
          `${API}/schools/${schoolId}/onboarding-step/${stepKey}`,
          { data: stepObj.data || {} },
          { headers: getAuthHeaders() }
        );
      }
      const response = await fetchClient.get(`${API}/schools/${schoolId}/onboarding`, {
        headers: getAuthHeaders()
      });
      setShowOnboardingWorkflowModal(prev => (prev && prev.id === schoolId ? {
        ...prev,
        onboarding_workflow: response.data.workflow,
        po_requests: response.data.po_requests || prev.po_requests || [],
        onboarding_data: response.data.onboarding_data || prev.onboarding_data,
      } : prev));
      dirtyWorkflowStepsRef.current = {};
      setHasUnsavedWorkflowChanges(false);
      fetchInquiries();
      toast.success('Onboarding changes saved!');
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to save onboarding changes');
    } finally {
      setSavingWorkflow(false);
    }
  };

  const handleRegenerateWorkflow = async (schoolId) => {
    if (!window.confirm('Regenerate workflow steps based on current program details?\n\nThis will add/remove steps to match the school\'s kit type and training type, while preserving completed step data.')) return;
    try {
      const response = await fetchClient.post(`${API}/schools/${schoolId}/regenerate-workflow`, {}, {
        headers: getAuthHeaders()
      });
      toast.success(response.data.message || 'Workflow regenerated');
      fetchInquiries();
      if (showOnboardingWorkflowModal) {
        setShowOnboardingWorkflowModal({
          ...showOnboardingWorkflowModal,
          onboarding_workflow: response.data.workflow
        });
      }
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to regenerate workflow');
    }
  };

  // Add a query during onboarding
  const handleAddOnboardingQuery = async (schoolId, queryData) => {
    try {
      await fetchClient.post(`${API}/schools/${schoolId}/onboarding-query`, queryData, {
        headers: getAuthHeaders()
      });
      toast.success('Query added');
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to add query');
    }
  };

  // Fetch PO data from ProcureWay
  const fetchSchoolPoData = async (schoolId) => {
    setLoadingPoData(true);
    try {
      const response = await fetchClient.get(`${API}/schools/${schoolId}/onboarding-po-info`, {
        headers: getAuthHeaders()
      });
      setSchoolPoData(response.data);
      
      // If we got PO data, update the kit_delivery step with it
      if (response.data?.has_po && response.data?.delivery_date) {
        await handleUpdateOnboardingStep(schoolId, 'kit_delivery', {
          data: {
            delivery_date: response.data.delivery_date,
            dispatch_date: response.data.dispatch_date || '',
            tracking_link: response.data.tracking_link || response.data.public_tracking_url || '',
            po_number: response.data.po_number,
            po_status: response.data.po_status,
            vendor_name: response.data.vendor_name
          }
        });
        toast.success('PO data fetched and synced');
      } else {
        toast.info(response.data?.message || 'No active POs found for this school');
      }
    } catch (error) {
      toast.error('Failed to fetch PO data');
      setSchoolPoData(null);
    } finally {
      setLoadingPoData(false);
    }
  };

  // Sync expenses from PO
  const syncExpensesFromPO = async (schoolId, poNumber = null) => {
    setSyncingExpenses(true);
    try {
      const payload = poNumber ? { po_number: poNumber } : {};
      const response = await fetchClient.post(`${API}/schools/${schoolId}/sync-po-expenses`, payload, {
        headers: getAuthHeaders()
      });
      
      if (response.data?.expenses_created?.length > 0) {
        toast.success(`Created ${response.data.expenses_created.length} expense(s) from PO data`);
      } else {
        toast.info('No new expenses to sync (already exists or no amounts)');
      }
    } catch (error) {
      toast.error('Failed to sync expenses');
    } finally {
      setSyncingExpenses(false);
    }
  };

  // Open Generate PO dialog for any Converted/Onboarding school and immediately load individual products
  const openGeneratePOModal = async (school) => {
    const target = school || showOnboardingWorkflowModal;
    if (!target?.id) return;
    const defaultDate = format(addDays(new Date(), 7), 'yyyy-MM-dd');
    setPoTargetSchool(target);
    setPoDeliveryDate(defaultDate);
    setPoPreviewProducts([]);
    setPoVendorCatalog([]);
    setPoPreviewLoaded(false);
    setNewPoProduct({ product_id: '', product_name: '', quantity: '' });
    setPoMeta({
      delivery_address: target.address || target.onboarding_data?.school_address || target.location || target.city || '',
      contact_person: target.contact_name || target.school_name || '',
      contact_number: target.phone || target.contact_phone || '',
      notes: '',
    });
    setShowRaisePODialog(true);
    setLoadingPoPreview(true);
    try {
      const res = await fetchClient.post(`${API}/schools/${target.id}/po-preview`, {}, { headers: getAuthHeaders() });
      const items = (res.data?.products || []).map((p, i) => ({ ...p, selected: true, _id: i }));
      setPoPreviewProducts(items);
      setPoVendorCatalog(res.data?.vendor_catalog || []);
      if (res.data?.defaults) {
        setPoMeta(prev => ({
          ...prev,
          delivery_address: prev.delivery_address || res.data.defaults.delivery_address || '',
          contact_person: prev.contact_person || res.data.defaults.contact_person || '',
          contact_number: prev.contact_number || res.data.defaults.contact_number || '',
        }));
      }
      setPoPreviewLoaded(true);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to load individual products');
    } finally {
      setLoadingPoPreview(false);
    }
  };

  const handlePoPreview = async () => {
    const targetId = (poTargetSchool || showOnboardingWorkflowModal)?.id;
    if (!targetId) return;
    setLoadingPoPreview(true);
    try {
      const res = await fetchClient.post(`${API}/schools/${targetId}/po-preview`, {}, { headers: getAuthHeaders() });
      setPoPreviewProducts((res.data?.products || []).map((p, i) => ({ ...p, selected: true, _id: i })));
      setPoVendorCatalog(res.data?.vendor_catalog || []);
      setPoPreviewLoaded(true);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to load product preview');
    } finally {
      setLoadingPoPreview(false);
    }
  };

  const handleRaisePO = async () => {
    const target = poTargetSchool || showOnboardingWorkflowModal;
    if (!target?.id) return;
    if (!poDeliveryDate) {
      toast.error('Please select a delivery date');
      return;
    }
    const selectedProducts = poPreviewProducts
      .filter(p => p.selected !== false && (p.product_name || '').trim() && (parseInt(p.quantity, 10) || 0) > 0)
      .map(({ product_id, product_name, quantity, item_type }) => ({
        ...(product_id ? { product_id } : {}),
        product_name: product_name.trim(),
        quantity: parseInt(quantity, 10) || 1,
        ...(item_type ? { item_type } : {}),
      }));
    if (poPreviewLoaded && selectedProducts.length === 0) {
      toast.error('Select at least one product to send to the Vendor Panel');
      return;
    }
    setRaisingPO(true);
    try {
      const res = await fetchClient.post(`${API}/schools/${target.id}/raise-po`, {
        delivery_date: poDeliveryDate,
        delivery_address: poMeta.delivery_address?.trim() || undefined,
        contact_person: poMeta.contact_person?.trim() || undefined,
        contact_number: poMeta.contact_number?.trim() || undefined,
        notes: poMeta.notes?.trim() || undefined,
        products: poPreviewLoaded ? selectedProducts : undefined,
      }, { headers: getAuthHeaders() });
      toast.success(res.data?.message || 'PO generated and sent to Vendor Panel!');
      setShowRaisePODialog(false);
      setPoTargetSchool(null);
      setPoDeliveryDate('');
      setPoPreviewProducts([]);
      setPoVendorCatalog([]);
      setPoPreviewLoaded(false);
      setNewPoProduct({ product_id: '', product_name: '', quantity: '' });
      fetchInquiries();
      if (showOnboardingWorkflowModal?.id === target.id) {
        const updated = await fetchClient.get(`${API}/schools/${target.id}/onboarding`, { headers: getAuthHeaders() });
        if (updated.data) {
          setShowOnboardingWorkflowModal(prev => ({
            ...prev,
            onboarding_workflow: updated.data.workflow,
            po_requests: updated.data.po_requests || [],
            onboarding_data: updated.data.onboarding_data || prev.onboarding_data,
          }));
        }
      }
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to generate PO');
    } finally {
      setRaisingPO(false);
    }
  };

  // Send School Sample Request to Vendor Panel
  const openSendSampleModal = (inquiry) => {
    if (!inquiry) return;
    const defaultDelivery = format(addDays(new Date(), 5), 'yyyy-MM-dd');
    setShowSendSampleModal(inquiry);
    setSendSampleData({
      delivery_address: inquiry.address || inquiry.onboarding_data?.school_address || inquiry.location || '',
      contact_number: inquiry.phone || inquiry.contact_phone || '',
      contact_person: inquiry.contact_name || inquiry.school_name || '',
      delivery_date: defaultDelivery,
      quantity: Math.max(1, parseInt(inquiry.book_samples_qty, 10) || 1),
      notes: ''
    });
  };

  const handleSendSchoolSample = async () => {
    if (!showSendSampleModal) return;
    if (!sendSampleData.delivery_address.trim()) {
      toast.error('Please enter the delivery address');
      return;
    }
    if (!sendSampleData.contact_number.trim()) {
      toast.error('Please enter the phone number');
      return;
    }

    setSendingSample(true);
    try {
      const res = await fetchClient.post(
        `${API}/schools/${showSendSampleModal.id}/send-sample`,
        {
          delivery_address: sendSampleData.delivery_address.trim(),
          contact_number: sendSampleData.contact_number.trim(),
          contact_person: sendSampleData.contact_person.trim() || showSendSampleModal.contact_name || showSendSampleModal.school_name,
          delivery_date: sendSampleData.delivery_date || format(addDays(new Date(), 5), 'yyyy-MM-dd'),
          quantity: Math.max(1, parseInt(sendSampleData.quantity, 10) || 1),
          notes: sendSampleData.notes.trim()
        },
        { headers: getAuthHeaders() }
      );
      toast.success(res.data?.message || 'Book sample request sent to Vendor Panel!');
      if (viewInquiry?.id === showSendSampleModal.id && res.data?.sample_request) {
        setViewInquiry(prev => prev ? {
          ...prev,
          book_samples_given: 'yes',
          sample_requests: [...(prev.sample_requests || []), res.data.sample_request]
        } : prev);
      }
      setShowSendSampleModal(null);
      fetchInquiries();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to send school sample request');
    } finally {
      setSendingSample(false);
    }
  };

  const handleAddFollowup = async () => {
    if (!followupData.followup_type) {
      toast.error('Please select a followup type');
      return;
    }
    if (!followupData.date) {
      toast.error('Please select a followup date');
      return;
    }
    // Only require time for meetings
    if (followupData.followup_type === 'meeting' && !followupData.time) {
      toast.error('Please select a followup time');
      return;
    }
    // Validate mode for meetings
    if (followupData.followup_type === 'meeting' && !followupData.mode) {
      toast.error('Please select meeting mode (online/offline)');
      return;
    }
    // Validate meeting link for online meetings
    if (followupData.followup_type === 'meeting' && followupData.mode === 'online' && !followupData.meeting_link) {
      toast.error('Please enter meeting link');
      return;
    }
    // Validate address for offline meetings
    if (followupData.followup_type === 'meeting' && followupData.mode === 'offline' && !followupData.address) {
      toast.error('Please enter meeting address');
      return;
    }
    try {
      const updateData = {
        followup_type: followupData.followup_type,
        followup_date: format(followupData.date, 'yyyy-MM-dd'),
        followup_time: followupData.followup_type === 'meeting' ? followupData.time : '',
        followup_comment: followupData.comment,
        followup_auto_email: followupData.auto_email
        // Note: Status is NOT changed - school stays in current section
      };
      
      // If it's a meeting, also set meeting details
      if (followupData.followup_type === 'meeting') {
        updateData.meeting_date = format(followupData.date, 'yyyy-MM-dd');
        updateData.meeting_time = followupData.time;
        updateData.meeting_mode = followupData.mode;
        updateData.meeting_link = followupData.mode === 'online' ? followupData.meeting_link : '';
        updateData.meeting_address = followupData.mode === 'offline' ? followupData.address : '';
      }
      
      await fetchClient.patch(`${API}/schools/inquiry/${showFollowupModal.id}`, updateData, {
        headers: getAuthHeaders()
      });
      
      // If auto_email is enabled, schedule the email
      if (followupData.auto_email && showFollowupModal.email) {
        try {
          await fetchClient.post(`${API}/schools/schedule-followup-email`, {
            school_id: showFollowupModal.id,
            school_name: showFollowupModal.school_name,
            contact_name: showFollowupModal.contact_name,
            email: showFollowupModal.email,
            followup_date: format(followupData.date, 'yyyy-MM-dd'),
            followup_comment: followupData.comment,
            programs_interested: showFollowupModal.programs_interested || []
          }, { headers: getAuthHeaders() });
          toast.success(`${followupData.followup_type === 'meeting' ? 'Meeting' : 'Message'} followup scheduled with auto-email!`);
        } catch (emailError) {
          console.error('Failed to schedule email:', emailError);
          toast.success(`${followupData.followup_type === 'meeting' ? 'Meeting' : 'Message'} followup scheduled (email scheduling failed)`);
        }
      } else {
        toast.success(`${followupData.followup_type === 'meeting' ? 'Meeting' : 'Message'} followup scheduled`);
      }
      
      setShowFollowupModal(null);
      setFollowupData({ followup_type: '', date: null, time: '', comment: '', auto_email: false, mode: '', meeting_link: '', address: '' });
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to add followup');
    }
  };

  const handleAssignLead = async (userId) => {
    if (!showAssignModal) return;
    try {
      await fetchClient.patch(`${API}/schools/inquiry/${showAssignModal.id}`, {
        assigned_to: userId
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Lead assigned successfully');
      setShowAssignModal(null);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to assign lead');
    }
  };

  // Download CSV template for bulk import
  const handleDownloadTemplate = async () => {
    try {
      const response = await fetchClient.get(`${API}/schools/bulk-import/template`, {
        headers: getAuthHeaders()
      });
      const { columns, sample, instructions } = response.data;
      
      // Create CSV content (quote cells containing commas, quotes, or newlines)
      const escapeCsv = (val) => {
        const s = String(val ?? '');
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      let csv = columns.map(escapeCsv).join(',') + '\n';
      csv += columns.map(col => escapeCsv(sample[col] || '')).join(',') + '\n';
      csv += '\n# Instructions:\n';
      Object.entries(instructions).forEach(([key, value]) => {
        csv += `# ${key}: ${value}\n`;
      });
      
      // Download
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'school_import_template.csv';
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Template downloaded');
    } catch (error) {
      toast.error('Failed to download template');
    }
  };

  // Normalize rows from CSV or Excel (.xlsx/.xls) files
  const normalizeBulkRows = (rows) => {
    const normalized = (rows || []).map((rawRow) => {
      const row = {};
      Object.entries(rawRow || {}).forEach(([k, v]) => {
        const cleanKey = String(k || '').trim().toLowerCase().replace(/\s+/g, '_');
        if (cleanKey) row[cleanKey] = v == null ? '' : String(v).trim();
      });
      if (!row.school_name) {
        row.school_name = row.school || row.name || row.institution_name || '';
      }
      if (!row.contact_name) {
        row.contact_name = row.contact || row.contact_person || row.principal_name || '';
      }
      if (!row.phone) {
        row.phone = row.phone_number || row.mobile || row.contact_number || '';
      }
      if (!row.email && row.email_id) {
        row.email = row.email_id;
      }
      if (!row.location) {
        row.location = row.city || row.address || '';
      }
      if (!row.notes && (row.comments || row.comment)) {
        row.notes = row.comments || row.comment;
      }
      return row;
    }).filter((row) => {
      const name = (row.school_name || '').trim();
      return name && !name.startsWith('#');
    });

    if (normalized.length === 0) {
      toast.error('No valid school data found in file (ensure a School Name column is present)');
      return;
    }

    setBulkImportData(normalized);
    toast.success(`Parsed ${normalized.length} schools from file`);
  };

  // Parse CSV/Excel file using SheetJS (.xlsx/.xls) or PapaParse (.csv)
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    
    setBulkImportFile(file);
    setBulkImportErrors([]);
    setBulkImportData([]);

    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const data = new Uint8Array(evt.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const firstSheet = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheet];
          const rows = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
          normalizeBulkRows(rows);
        } catch (err) {
          console.error('Excel parse error:', err);
          toast.error('Failed to parse Excel file');
        }
      };
      reader.onerror = () => toast.error('Failed to read Excel file');
      reader.readAsArrayBuffer(file);
      return;
    }
    
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (header) => header.trim().toLowerCase().replace(/\s+/g, '_'),
      complete: (results) => {
        if (results.errors.length > 0) {
          console.warn('CSV parsing warnings:', results.errors);
        }
        normalizeBulkRows(results.data);
      },
      error: (error) => {
        console.error('CSV parse error:', error);
        toast.error('Failed to parse CSV file');
      }
    });
  };

  // Submit bulk import
  const handleBulkImport = async () => {
    if (bulkImportData.length === 0) {
      toast.error('No data to import');
      return;
    }
    
    setBulkImporting(true);
    try {
      const response = await fetchClient.post(`${API}/schools/bulk-import`, {
        schools: bulkImportData
      }, {
        headers: getAuthHeaders()
      });
      
      const { imported = 0, updated = 0, skipped = 0, errors = [] } = response.data || {};
      setBulkImportErrors(errors || []);
      
      if (imported > 0 || updated > 0) {
        const parts = [];
        if (imported > 0) parts.push(`${imported} new imported`);
        if (updated > 0) parts.push(`${updated} updated`);
        toast.success(`Bulk import complete: ${parts.join(', ')}`);
        fetchInquiries();
      }
      if (skipped > 0) {
        toast.warning(`${skipped} schools skipped (duplicates or errors)`);
      }
      
      if ((errors || []).length === 0) {
        setShowBulkImportModal(false);
        setBulkImportData([]);
        setBulkImportFile(null);
      }
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to import schools');
    } finally {
      setBulkImporting(false);
    }
  };

  // ── LMS sync ────────────────────────────────────────────────────────────
  const fetchLmsSyncStatus = async () => {
    try {
      const res = await fetchClient.get(`${API}/lms/sync-status`, { headers: getAuthHeaders() });
      setLmsSyncStatus(res.data || null);
    } catch (err) {
      // Non-fatal — the button still works if this call fails
    }
  };

  const handleLmsSync = async () => {
    if (lmsSyncing) return;
    setLmsSyncing(true);
    const toastId = toast.loading('Syncing schools from LMS…');
    try {
      const res = await fetchClient.post(`${API}/lms/import-schools`, {}, { headers: getAuthHeaders() });
      const { created = 0, linked = 0, total_lms_schools = 0 } = res.data || {};
      toast.success(
        `LMS sync complete · ${created} new · ${linked} linked · ${total_lms_schools} total`,
        { id: toastId }
      );
      fetchInquiries();
      fetchLmsSyncStatus();
    } catch (err) {
      const msg = err?.response?.data?.detail || 'LMS sync failed. Check API key or try again.';
      toast.error(msg, { id: toastId });
    } finally {
      setLmsSyncing(false);
    }
  };

  // Fetch onboarding data for editing
  const handleEditOnboarding = async (school) => {
    // First check if school has onboarding_data directly (for renewed/converted schools)
    const existingOnboardData = school.onboarding_data;
    
    if (existingOnboardData && Object.keys(existingOnboardData).length > 0) {
      // Use the onboarding_data from the school record directly
      // Mark this as a direct onboarding_data edit (not a separate onboarding record)
      setEditOnboardData({
        school_id: school.id,
        is_direct_onboarding_data: true, // Flag to indicate this is embedded in school record
        school_name: school.school_name,
        contact_name: school.contact_name,
        phone: school.phone,
        email: school.email,
        location: school.location,
        board: school.board,
        address: school.address || '',
        logo_url: school.logo_url || '',
        logo_filename: school.logo_filename || '',
        school_address: existingOnboardData.school_address || school.address || school.location || '',
        offering: existingOnboardData.offering || '',
        model: normalizeModelDisplay(existingOnboardData.model || school.model || ''),
        book_type: existingOnboardData.book_type || '',
        kit_type: existingOnboardData.kit_type || '',
        lab_kit_count: existingOnboardData.lab_kit_count || '',
        kit_ratio: existingOnboardData.kit_ratio || '1:2',
        course_type: existingOnboardData.course_type || '',
        training_type: existingOnboardData.training_type || '',
        pricing_type: existingOnboardData.pricing_type || 'per_student',
        fixed_price: existingOnboardData.fixed_price || '',
        grade_pricing: existingOnboardData.grade_pricing || [],
        additional_services: existingOnboardData.additional_services?.length > 0
          ? existingOnboardData.additional_services
          : [{ item: '', qty: '', price: '' }],
        total_students: existingOnboardData.total_students || school.total_students || 0,
        total_amount: existingOnboardData.total_amount || 0,
        school_contacts: buildEditableContacts(school, [existingOnboardData.school_contacts, school.school_contacts]),
        payment_mode: existingOnboardData.payment_mode || 'from_school',
        payment_method: existingOnboardData.payment_method || '',
        payment_tranches: existingOnboardData.payment_tranches || [],
        distributor_name: existingOnboardData.distributor_name || '',
        distributor_address: existingOnboardData.distributor_address || '',
        distributor_gstin: existingOnboardData.distributor_gstin || '',
        distributor_contact_email: existingOnboardData.distributor_contact_email || '',
        distributor_contact_number: existingOnboardData.distributor_contact_number || '',
        deadline_date: existingOnboardData.deadline_date || '',
        contract_start: existingOnboardData.contract_start || '',
        contract_end: existingOnboardData.contract_end || '',
        mou_url: existingOnboardData.mou_url || '',
        parent_circular_url: existingOnboardData.parent_circular_url || '',
        payment_link: existingOnboardData.payment_link || '',
        payment_link_disabled: existingOnboardData.payment_link_disabled || false,
        disabled_grades: existingOnboardData.disabled_grades || [],
        // Share fields
        school_share_type: existingOnboardData.school_share_type || 'none',
        school_share_calc: existingOnboardData.school_share_calc || 'lumpsum',
        school_share_value: existingOnboardData.school_share_value || '',
        school_share_amount: existingOnboardData.school_share_amount || 0,
        gp_share_type: existingOnboardData.gp_share_type || 'none',
        gp_share_calc: existingOnboardData.gp_share_calc || 'lumpsum',
        gp_share_value: existingOnboardData.gp_share_value || '',
        gp_share_amount: existingOnboardData.gp_share_amount || 0,
        gst_type: existingOnboardData.gst_type || '',
        state: existingOnboardData.state || school.state || '',
      });
      setShowEditOnboardingModal(school);
      return;
    }
    
    // Fallback: try to fetch from separate onboarding endpoint
    try {
      const response = await fetchClient.get(`${API}/schools/onboarding/${school.id}`, {
        headers: getAuthHeaders()
      });
      setEditOnboardData({
        ...response.data,
        school_id: school.id,
        school_name: school.school_name,
        contact_name: school.contact_name,
        phone: school.phone,
        email: school.email,
        location: school.location,
        board: school.board,
        address: school.address || '',
        logo_url: school.logo_url || response.data.logo_url || '',
        logo_filename: school.logo_filename || response.data.logo_filename || '',
        school_address: response.data.school_address || school.address || school.location || '',
        school_contacts: buildEditableContacts(school, [response.data.school_contacts, school.school_contacts]),
        // Ensure share fields exist
        model: normalizeModelDisplay(response.data.model || school.model || ''),
        additional_services: response.data.additional_services?.length > 0
          ? response.data.additional_services
          : [{ item: '', qty: '', price: '' }],
        pricing_type: response.data.pricing_type || 'per_student',
        fixed_price: response.data.fixed_price || '',
        deadline_date: response.data.deadline_date || '',
        payment_link_disabled: response.data.payment_link_disabled || false,
        disabled_grades: response.data.disabled_grades || [],
        school_share_type: response.data.school_share_type || 'none',
        school_share_calc: response.data.school_share_calc || 'lumpsum',
        school_share_value: response.data.school_share_value || '',
        school_share_amount: response.data.school_share_amount || 0,
        gp_share_type: response.data.gp_share_type || 'none',
        gp_share_calc: response.data.gp_share_calc || 'lumpsum',
        gp_share_value: response.data.gp_share_value || '',
        gp_share_amount: response.data.gp_share_amount || 0,
        gst_type: response.data.gst_type || '',
        state: response.data.state || school.state || '',
      });
      setShowEditOnboardingModal(school);
    } catch (error) {
      // If no onboarding record, create one from school data
      setEditOnboardData({
        school_id: school.id,
        school_name: school.school_name,
        contact_name: school.contact_name,
        phone: school.phone,
        email: school.email,
        location: school.location,
        board: school.board,
        address: school.address || '',
        logo_url: school.logo_url || '',
        logo_filename: school.logo_filename || '',
        offering: '',
        model: normalizeModelDisplay(school.model || ''),
        book_type: '',
        kit_type: '',
        lab_kit_count: '',
        course_type: '',
        training_type: '',
        pricing_type: 'per_student',
        fixed_price: '',
        grade_pricing: [],
        additional_services: [{ item: '', qty: '', price: '' }],
        total_students: school.total_students || 0,
        total_amount: 0,
        school_contacts: buildEditableContacts(school, [school.school_contacts]),
        payment_mode: 'from_school',
        payment_method: '',
        payment_tranches: [],
        deadline_date: '',
        contract_start: '',
        contract_end: '',
        school_share_type: 'none',
        school_share_calc: 'lumpsum',
        school_share_value: '',
        school_share_amount: 0,
        gp_share_type: 'none',
        gp_share_calc: 'lumpsum',
        gp_share_value: '',
        gp_share_amount: 0,
        gst_type: '',
        state: school.state || '',
      });
      setShowEditOnboardingModal(school);
    }
  };

  // Save edited onboarding data
  const handleSaveEditOnboarding = async () => {
    if (!editOnboardData) return;
    
    try {
      // Recalculate total_students and total_amount from grade_pricing, fixed_price & additional_services
      const gradePricing = editOnboardData.grade_pricing || [];
      const {
        totalStudents: calculatedTotalStudents,
        subtotal: baseSubtotal,
        grandTotal: calculatedTotalAmount,
      } = calcOnboardingPricing(editOnboardData);

      // Recalculate school_share_amount on BASE (pre-GST) amount
      const calcShareAmount = (shareType, shareCalc, shareValue, totalStudents, totalAmount) => {
        if (!shareType || shareType === 'none' || !shareValue) return 0;
        const val = parseFloat(shareValue) || 0;
        if (shareType === 'percentage') {
          const base = shareCalc === 'per_student' ? totalStudents : totalAmount;
          return shareCalc === 'per_student' ? val * base : (val / 100) * base;
        }
        return shareCalc === 'per_student' ? val * totalStudents : val;
      };

      const calculatedSchoolShareAmount = calcShareAmount(
        editOnboardData.school_share_type, editOnboardData.school_share_calc,
        editOnboardData.school_share_value, calculatedTotalStudents, baseSubtotal
      );
      const calculatedGpShareAmount = calcShareAmount(
        editOnboardData.gp_share_type, editOnboardData.gp_share_calc,
        editOnboardData.gp_share_value, calculatedTotalStudents, baseSubtotal
      );
      
      const { primaryFields: editPrimaryFields, formattedContacts: editFormattedContacts } = extractPrimaryAndContacts(editOnboardData.school_contacts);

      // Build the onboarding data object with recalculated values
      const onboardingData = {
        offering: editOnboardData.offering,
        model: editOnboardData.model,
        book_type: editOnboardData.book_type,
        kit_type: editOnboardData.kit_type,
        lab_kit_count: editOnboardData.kit_type === 'lab_setup' ? editOnboardData.lab_kit_count : '',
        kit_ratio: editOnboardData.kit_type === 'lab_setup' ? (editOnboardData.kit_ratio || '1:2') : '',
        course_type: editOnboardData.course_type,
        training_type: editOnboardData.training_type,
        pricing_type: editOnboardData.pricing_type,
        fixed_price: editOnboardData.fixed_price,
        grade_pricing: gradePricing,
        additional_services: editOnboardData.additional_services || [],
        total_students: calculatedTotalStudents,
        total_amount: calculatedTotalAmount,
        school_contacts: editFormattedContacts,
        payment_mode: editOnboardData.payment_mode,
        payment_method: editOnboardData.payment_mode === 'online' ? 'student' : editOnboardData.payment_method,
        payment_tranches: editOnboardData.payment_mode === 'online' ? [] : (editOnboardData.payment_tranches || []).map(t => {
          const pct = parseFloat(t.percentage) || 0;
          // Recalculate tranche amount from percentage if total_amount changed
          if (pct > 0 && calculatedTotalAmount > 0) {
            return { ...t, amount: String(Math.round(calculatedTotalAmount * pct / 100)) };
          }
          return t;
        }),
        distributor_name: editOnboardData.payment_mode === 'from_distributor' ? (editOnboardData.distributor_name || '') : '',
        distributor_address: editOnboardData.payment_mode === 'from_distributor' ? (editOnboardData.distributor_address || '') : '',
        distributor_gstin: editOnboardData.payment_mode === 'from_distributor' ? (editOnboardData.distributor_gstin || '') : '',
        distributor_contact_email: editOnboardData.payment_mode === 'from_distributor' ? (editOnboardData.distributor_contact_email || '') : '',
        distributor_contact_number: editOnboardData.payment_mode === 'from_distributor' ? (editOnboardData.distributor_contact_number || '') : '',
        deadline_date: editOnboardData.deadline_date,
        contract_start: editOnboardData.contract_start,
        contract_end: editOnboardData.contract_end,
        mou_url: editOnboardData.mou_url,
        parent_circular_url: editOnboardData.parent_circular_url,
        payment_link: editOnboardData.payment_link,
        payment_link_disabled: editOnboardData.payment_link_disabled || false,
        disabled_grades: editOnboardData.disabled_grades || [],
        school_share_type: editOnboardData.school_share_type,
        school_share_calc: editOnboardData.school_share_calc,
        school_share_value: editOnboardData.school_share_value,
        school_share_amount: calculatedSchoolShareAmount,
        gp_share_type: editOnboardData.gp_share_type,
        gp_share_calc: editOnboardData.gp_share_calc,
        gp_share_value: editOnboardData.gp_share_value,
        gp_share_amount: calculatedGpShareAmount,
        gst_type: editOnboardData.gst_type || '',
        state: editOnboardData.state || '',
        school_address: editOnboardData.school_address || '',
      };

      // Update school inquiry basic info AND onboarding_data for renewed/converted schools
      // Also update conversion_amount to keep it in sync with total_amount
      await fetchClient.patch(`${API}/schools/inquiry/${editOnboardData.school_id}`, {
        school_name: editOnboardData.school_name,
        contact_name: editPrimaryFields.contact_name || editOnboardData.contact_name,
        contact_role: editPrimaryFields.contact_role || editOnboardData.contact_role || '',
        phone: editPrimaryFields.phone || editOnboardData.phone,
        email: editPrimaryFields.email !== undefined ? editPrimaryFields.email : editOnboardData.email,
        school_contacts: editFormattedContacts,
        location: editOnboardData.location,
        board: editOnboardData.board,
        address: editOnboardData.address,
        state: editOnboardData.state || '',
        latitude: editOnboardData.latitude || null,
        longitude: editOnboardData.longitude || null,
        geofence_radius: editOnboardData.geofence_radius || 500,
        model: editOnboardData.model,
        logo_url: editOnboardData.logo_url || null,
        logo_filename: editOnboardData.logo_filename || null,
        total_students: calculatedTotalStudents,
        // Keep conversion_amount in sync with total_amount for display purposes
        conversion_amount: calculatedTotalAmount ? String(calculatedTotalAmount) : undefined,
        // Always update onboarding_data on the school record for renewed/converted schools
        onboarding_data: onboardingData,
      }, {
        headers: getAuthHeaders()
      });
      
      // Also update separate onboarding record if it exists (for backward compatibility)
      if (editOnboardData.id && !editOnboardData.is_direct_onboarding_data) {
        await fetchClient.put(`${API}/schools/onboarding/${editOnboardData.id}`, onboardingData, {
          headers: getAuthHeaders()
        });
      }
      
      toast.success('School details updated successfully');
      setShowEditOnboardingModal(null);
      setEditOnboardData(null);
      fetchInquiries();
    } catch (error) {
      toast.error('Failed to update school details');
    }
  };

  const getAssignedUserName = (userId) => {
    if (!userId) return null;
    const teamUser = teamUsers.find(u => u.id === userId);
    return teamUser?.name || null;
  };

  const parseAiChatSource = (inq) => {
    const rawSource = (inq?.source || '').trim();
    const match = rawSource.match(/^ai[\s_]*chat(?:\s*-\s*(.+))?$/i);
    if (!match) return { isAiChat: false, creatorName: '' };
    return {
      isAiChat: true,
      creatorName: (inq?.added_by_name || match[1] || getAssignedUserName(inq?.added_by) || '').trim(),
    };
  };

  const getLeadOriginType = (inq) => {
    const src = (inq?.source || '').trim().toLowerCase();
    if (src === 'telecalling' || inq?.telecalling_contact_id) return 'telecalling';
    if (['field_visit', 'field_report', 'field visit'].includes(src) || inq?.field_visit_id || inq?.field_report_id) {
      return 'field_visit';
    }
    return src || 'website';
  };

  const filteredInquiries = inquiries.filter(inq => {
    if (!inq || inq.merged_into || inq.status === 'merged') return false;
    const matchesSearch = inq.school_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inq.contact_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inq.phone?.includes(searchQuery);
    
    // If searching all statuses and there's a search query, ignore section filter
    let matchesSection = false;
    if (searchAllStatuses && searchQuery.trim()) {
      matchesSection = true;
    } else if (activeSection === 'lost') {
      // "Lost" tab shows both lost_lead and lost_customer (and legacy 'lost')
      matchesSection = ['lost', 'lost_lead', 'lost_customer'].includes(inq.status);
    } else {
      matchesSection = inq.status === activeSection;
    }
    
    // Assignee filter — match if the user is EITHER the assignee OR the RM,
    // so RMs see their schools even when the assigned_to field belongs to someone else.
    // Broadened Feb 2026 to also match by name/email because older records
    // sometimes store the assignee as an email string rather than a user id
    // (auto-imports, migration artefacts) — the plain-id check missed those.
    let matchesAssignee = true;
    if (assigneeFilter !== 'all') {
      if (assigneeFilter === 'unassigned') {
        matchesAssignee = !inq.assigned_to && !inq.relationship_manager_id;
      } else {
        const selectedUser = teamUsers.find(u => u.id === assigneeFilter);
        const selectedEmail = (selectedUser?.email || '').toLowerCase();
        const selectedName = (selectedUser?.name || '').toLowerCase();
        const assignedTo = (inq.assigned_to || '').toLowerCase();
        const assignedName = (inq.assigned_to_name || '').toLowerCase();
        const rmId = (inq.relationship_manager_id || '').toLowerCase();
        const rmName = (inq.relationship_manager_name || '').toLowerCase();
        const filterLower = assigneeFilter.toLowerCase();
        matchesAssignee =
          inq.assigned_to === assigneeFilter ||
          inq.relationship_manager_id === assigneeFilter ||
          (!!selectedEmail && (assignedTo === selectedEmail || rmId === selectedEmail)) ||
          (!!selectedName && (assignedName === selectedName || rmName === selectedName)) ||
          assignedTo === filterLower ||
          rmId === filterLower;
      }
    }

    // City filter (case-insensitive substring match against inquiry.location)
    let matchesCity = true;
    if (cityFilter !== 'all') {
      matchesCity = (inq.location || '').trim().toLowerCase() === cityFilter.toLowerCase();
    }

    // Offering filter — checks selected_offerings, support_needed, programs_interested,
    // and merged offering_requests (matching both raw IDs and resolved titles).
    const matchesOffering = inquiryMatchesOfferingFilter(inq, offeringFilter, offerings);
    const matchesNewOfferingsOnly = !newOfferingsOnly || hasPendingNewOffering(inq);

    // Lead origin filter (Telecalling / Field Visit)
    let matchesSource = true;
    if (sourceFilter !== 'all') {
      matchesSource = getLeadOriginType(inq) === sourceFilter;
    }

    return matchesSearch && matchesSection && matchesAssignee && matchesCity && matchesOffering && matchesNewOfferingsOnly && matchesSource;
  });

  // Apply sort — kept outside the filter so re-runs on filter/search stay cheap.
  const sortedInquiries = [...filteredInquiries].sort((a, b) => {
    const aDate = new Date(a.created_at || 0).getTime();
    const bDate = new Date(b.created_at || 0).getTime();
    switch (sortMode) {
      case 'date_desc': return bDate - aDate;
      case 'date_asc':  return aDate - bDate;
      case 'name_asc':  return (a.school_name || '').localeCompare(b.school_name || '');
      case 'name_desc': return (b.school_name || '').localeCompare(a.school_name || '');
      default:          return bDate - aDate; // default: newest first
    }
  });

  // Count function that groups lost statuses under 'lost' tab
  const getCount = (status) => {
    if (status === 'lost') {
      return inquiries.filter(i => ['lost', 'lost_lead', 'lost_customer'].includes(i.status)).length;
    }
    return inquiries.filter(i => i.status === status).length;
  };

  const exportSchoolsToCSV = () => {
    const headers = ['School Name', 'Contact Name', 'Phone', 'City', 'Board', 'Status', 'Source', 'Assigned To', 'Lead Value (₹)', 'Created At'];
    const rows = filteredInquiries.map(inq => {
      const assignedUser = teamUsers.find(u => u.id === inq.assigned_to);
      return [
        inq.school_name || '',
        inq.contact_name || '',
        inq.phone || '',
        inq.city || '',
        inq.board || '',
        inq.status || '',
        inq.source || '',
        assignedUser?.name || inq.assigned_to || '',
        inq.lead_value || 0,
        inq.created_at ? new Date(inq.created_at).toLocaleDateString('en-IN') : '',
      ];
    });
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `schools_${activeSection}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredInquiries.length} schools`);
  };

  // Helper function to render a school card
  const renderSchoolCard = (inquiry) => (
    <div 
      key={inquiry.id} 
      className={`bg-white rounded-xl border ${inquiry.is_viewer ? 'border-slate-200 ring-1 ring-slate-100' : 'border-slate-100'} p-4 hover:shadow-md transition-shadow`}
      data-testid={`school-card-${inquiry.id}`}
    >
      <div className="flex items-start justify-between mb-2">
        <div className="min-w-0 flex-1 pr-2">
          <h3 className="font-semibold text-[#1E3A5F] break-words">{inquiry.school_name}</h3>
          <p className="text-sm text-slate-500">{inquiry.contact_name}</p>
          {/* Source badge on separate line */}
          {(() => {
            const { isAiChat, creatorName } = parseAiChatSource(inquiry);
            const assignedPerson = inquiry.assigned_to
              ? (inquiry.assigned_to_name || getAssignedUserName(inquiry.assigned_to) || 'Team')
              : '';
            const showAiCreator = isAiChat && creatorName &&
              creatorName.toLowerCase() !== assignedPerson.toLowerCase();

            return (
              <>
                <div className="flex flex-wrap gap-1 mt-1">
                  <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                    inquiry.source === 'website' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {isAiChat ? 'AI Chat' : (inquiry.source || 'website')}
                  </span>
                  {inquiry.meeting_type && (
                    <span className={`px-2 py-0.5 rounded text-xs font-medium flex items-center gap-1 ${
                      inquiry.meeting_type === 'online' ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'
                    }`}>
                      {inquiry.meeting_type === 'online' ? <Video className="w-3 h-3" /> : <Users className="w-3 h-3" />}
                      {inquiry.meeting_type === 'online' ? 'Online' : 'Offline'}
                    </span>
                  )}
                  {inquiry.book_samples_given === 'yes' && (
                    <span className="px-2 py-0.5 rounded text-xs font-medium bg-sky-100 text-sky-700" data-testid={`school-book-samples-badge-${inquiry.id}`}>
                      Book Samples: {inquiry.book_samples_qty || 1}
                    </span>
                  )}
                  {inquiry.book_samples_given === 'no' && (
                    <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-500">
                      No Book Samples
                    </span>
                  )}
                  {/* Show lost status badge */}
                  {['lost_lead', 'lost_customer', 'lost'].includes(inquiry.status) && (
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                      inquiry.status === 'lost_lead' ? 'bg-red-100 text-red-600' : 'bg-red-200 text-red-700'
                    }`}>
                      {inquiry.status === 'lost_lead' ? 'Lost Lead' : 'Lost Customer'}
                    </span>
                  )}
                </div>
                {showAiCreator && (
                  <p className="text-xs text-purple-600 mt-1 flex items-center gap-1" data-testid={`school-ai-creator-${inquiry.id}`}>
                    <User className="w-3 h-3 flex-shrink-0" />
                    <span>{creatorName}</span>
                  </p>
                )}
                {inquiry.assigned_to && (
                  <p className="text-xs text-indigo-600 mt-1 flex items-center gap-1">
                    <UserPlus className="w-3 h-3 flex-shrink-0" />
                    <span>{assignedPerson}</span>
                  </p>
                )}
              </>
            );
          })()}
          {inquiry.is_viewer && (
            <span className="inline-block mt-1 px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-600">
              Viewer Only
            </span>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          {/* Show status badge when searching all statuses — clickable so a
              user can jump to the stage that owns this school. */}
          {searchAllStatuses && searchQuery.trim() && (() => {
            const section = STATUS_SECTIONS.find(s => s.value === inquiry.status);
            const isLostLead = inquiry.status === 'lost_lead';
            const isLostCustomer = inquiry.status === 'lost_customer';
            const targetSection = section?.value || (isLostLead || isLostCustomer || inquiry.status === 'lost' ? 'lost' : null);
            const badgeColor = section?.color || (isLostLead ? 'bg-red-400' : isLostCustomer ? 'bg-red-600' : 'bg-slate-100');
            const label = section?.label || (isLostLead ? 'Lost Lead' : isLostCustomer ? 'Lost Customer' : inquiry.status);
            return (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (targetSection && targetSection !== activeSection) {
                    setActiveSection(targetSection);
                    setSearchAllStatuses(false);
                  }
                }}
                title={targetSection && targetSection !== activeSection ? `Go to ${label} stage` : label}
                className={`px-2 py-1 rounded text-xs font-medium ${badgeColor} text-white hover:brightness-110 transition`}
                data-testid={`school-stage-jump-${inquiry.id || ''}`}
              >
                {label} {targetSection && targetSection !== activeSection ? '→' : ''}
              </button>
            );
          })()}
        </div>
      </div>

      <div className="space-y-0.5 text-sm text-slate-600 mb-2">
        <p className="flex items-center gap-1 text-xs">
          <Phone className="w-3 h-3 text-slate-400" /> {inquiry.phone}
        </p>
        {inquiry.location && (
          <p className="flex items-center gap-1 text-xs truncate">
            <MapPin className="w-3 h-3 text-slate-400 flex-shrink-0" /> <span className="truncate">{inquiry.location}</span>
          </p>
        )}
        {inquiry.board && (
          <p className="text-xs"><span className="text-slate-400">Board:</span> {inquiry.board}</p>
        )}
        {inquiry.meeting_date && (
          <p className="flex items-center gap-1 text-[#D63031] font-medium text-xs">
            <Calendar className="w-3 h-3" />
            {inquiry.meeting_date} {inquiry.meeting_time && `${inquiry.meeting_time}`}
          </p>
        )}
        {inquiry.created_at && (
          <p className="text-[10px] text-slate-400 flex items-center gap-2 flex-wrap">
            <span>Added {format(new Date(inquiry.created_at), 'dd MMM yyyy')}</span>
            {(() => {
              const { siblings, allRelated } = getSiblingGroups(inquiry, inquiries);
              const reqCount = (inquiry.offering_requests || []).length;
              if (siblings.length === 0 && reqCount <= 1) return null;
              return (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setHistoryModal(inquiry); }}
                  className="text-blue-600 hover:underline flex items-center gap-0.5 font-medium"
                  data-testid={`view-history-${inquiry.id}`}
                >
                  <History className="w-3 h-3" />{' '}
                  {siblings.length > 0
                    ? `View all stages & offerings (${allRelated.length})`
                    : `Offering updates (${reqCount})`}
                </button>
              );
            })()}
          </p>
        )}
        {(() => {
          const { otherStageSiblings } = getSiblingGroups(inquiry, inquiries);
          const hasNewReq = hasPendingNewOffering(inquiry);
          const reqCount = (inquiry.offering_requests || []).length;
          if (!hasNewReq && otherStageSiblings.length === 0 && reqCount <= 1) {
            return null;
          }
          const latestNewReq = (inquiry.offering_requests || []).slice().reverse().find((r) => r?.status === 'new_request');
          const latestLabels = latestNewReq
            ? [...(latestNewReq.offerings || []), ...(latestNewReq.support_needed || [])]
                .map((id) => resolveOfferingTitle(id, offerings, SCHOOL_CRM_OFFERINGS))
                .filter(Boolean)
            : [];
          return (
            <div className="flex flex-col gap-1 mt-1" data-testid={`school-stage-links-${inquiry.id}`}>
              {hasNewReq && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openAddNewOfferingModal(inquiry); }}
                  className="text-[10px] text-amber-800 bg-amber-100 border border-amber-300 rounded px-1.5 py-0.5 inline-flex items-center gap-1 w-fit font-semibold hover:bg-amber-200 max-w-full"
                  title="Click to review or manage newly selected offerings"
                  data-testid={`new-offering-badge-${inquiry.id}`}
                >
                  <Sparkles className="w-2.5 h-2.5 shrink-0 text-amber-700" />
                  <span className="truncate">
                    New Offering Selected{latestLabels.length > 0 ? `: ${latestLabels[0]}${latestLabels.length > 1 ? ` +${latestLabels.length - 1}` : ''}` : ''} · Manage
                  </span>
                </button>
              )}
              {otherStageSiblings.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {otherStageSiblings.slice(0, 3).map((sib) => {
                    const meta = SCHOOL_STAGE_META[sib.status] || { label: sib.status, color: 'bg-slate-600', tab: sib.status };
                    const sibOfferings = getCombinedInquiryOfferings(sib, offerings, SCHOOL_CRM_OFFERINGS).filter((x) => x.kind !== 'program');
                    const previewLabel = sibOfferings.length > 0 ? ` · ${sibOfferings[0].label}${sibOfferings.length > 1 ? ` +${sibOfferings.length - 1}` : ''}` : '';
                    return (
                      <button
                        key={sib.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveTab('leads');
                          setActiveSection(meta.tab || sib.status);
                          setSearchQuery(sib.school_name || inquiry.school_name || '');
                        }}
                        title={`Jump to ${meta.label}${previewLabel}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[10px] text-indigo-800 font-medium max-w-full"
                        data-testid={`cross-stage-link-${sib.id}`}
                      >
                        <Layers className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">Also in {meta.label}{previewLabel}</span>
                      </button>
                    );
                  })}
                  {otherStageSiblings.length > 3 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setHistoryModal(inquiry); }}
                      className="px-1.5 py-0.5 rounded bg-indigo-50 text-[10px] text-indigo-700 font-medium"
                    >
                      +{otherStageSiblings.length - 3} more stages
                    </button>
                  )}
                </div>
              )}
              {reqCount > 1 && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openAddNewOfferingModal(inquiry); }}
                  className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 inline-flex items-center gap-1 w-fit font-medium hover:bg-emerald-100"
                  data-testid={`offering-updates-badge-${inquiry.id}`}
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  {reqCount} Offering Requests Combined · Manage
                </button>
              )}
            </div>
          );
        })()}
        {inquiry.is_upsell && (
          <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 inline-flex items-center gap-1 mt-0.5" data-testid={`upsell-badge-${inquiry.id}`}>
            <RefreshCcw className="w-3 h-3" /> Upsell / Repeat customer
          </p>
        )}
        {(inquiry.conversion_amount || inquiry.onboarding_data?.total_amount) && (
          <p className="text-green-600 font-medium text-xs">
            ₹{Number(inquiry.conversion_amount || inquiry.onboarding_data?.total_amount).toLocaleString()}
          </p>
        )}
        {inquiry.quoted_price && !inquiry.conversion_amount && !inquiry.onboarding_data?.total_amount && (
          <p className="text-blue-600 font-medium text-xs">
            Quoted: ₹{Number(inquiry.quoted_price).toLocaleString()}
          </p>
        )}
      </div>

      {/* Lost Reason - Show for lost items */}
      {['lost_lead', 'lost_customer', 'lost'].includes(inquiry.status) && inquiry.lost_reason && (
        <div className="bg-red-50 border border-red-100 rounded-lg p-2 mb-2">
          <p className="text-xs text-red-600 font-medium mb-0.5 flex items-center gap-1">
            <X className="w-3 h-3" /> Lost Reason
          </p>
          <p className="text-xs text-red-700">
            {inquiry.lost_reason.startsWith('custom:') ? inquiry.lost_reason.replace('custom:', '') : inquiry.lost_reason}
          </p>
          {inquiry.lead_value > 0 && (
            <p className="text-xs text-red-600 font-semibold mt-1">
              Lead Value: ₹{Number(inquiry.lead_value).toLocaleString('en-IN')}
            </p>
          )}
        </div>
      )}

      {/* Unified Offerings (Selected Offerings + Support Needed + Programs) */}
      {(() => {
        const allItems = getCombinedInquiryOfferings(inquiry, offerings, SCHOOL_CRM_OFFERINGS);
        const specificItems = allItems.filter((x) => x.kind !== 'program');
        const programItems = allItems.filter((x) => x.kind === 'program');
        const isExpanded = !!expandedOfferingCards[inquiry.id];
        const visibleSpecific = isExpanded ? specificItems : specificItems.slice(0, 4);
        const hiddenCount = specificItems.length - visibleSpecific.length;

        if (specificItems.length === 0 && programItems.length === 0) return null;

        return (
          <div className="space-y-1 mb-2" data-testid={`card-offerings-${inquiry.id}`}>
            {specificItems.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {visibleSpecific.map((item, idx) => (
                  <span
                    key={`${item.kind}-${idx}-${item.raw}`}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      item.kind === 'selected'
                        ? 'bg-purple-100 text-purple-700'
                        : 'bg-green-100 text-green-700'
                    }`}
                  >
                    {item.label}
                  </span>
                ))}
                {(hiddenCount > 0 || isExpanded) && specificItems.length > 4 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedOfferingCards((prev) => ({ ...prev, [inquiry.id]: !isExpanded }));
                    }}
                    className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 rounded text-[10px] text-slate-700 font-semibold"
                    data-testid={`toggle-offerings-${inquiry.id}`}
                  >
                    {isExpanded ? 'Show less' : `+${hiddenCount} more`}
                  </button>
                )}
              </div>
            )}
            {programItems.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {programItems.slice(0, 4).map((p, idx) => (
                  <span key={`prog-${idx}-${p.raw}`} className="px-1.5 py-0.5 bg-[#1E3A5F]/10 rounded text-[10px] text-[#1E3A5F] capitalize">
                    {p.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Notes & Comments synced outside on card */}
      {(inquiry.notes || inquiry.comments?.length > 0) && (
        <div className="bg-slate-50 border border-slate-100 rounded-lg p-2 mb-2">
          <p className="text-xs text-slate-500 font-medium mb-0.5 flex items-center gap-1">
            <MessageSquare className="w-3 h-3" /> Latest Note / Comment
          </p>
          <p className="text-xs text-slate-700 line-clamp-2">
            {inquiry.notes
              ? (inquiry.notes.split('\n\n').pop()?.split('\n').slice(0, 2).join('\n') || inquiry.notes.slice(-150))
              : inquiry.comments[inquiry.comments.length - 1]?.text}
          </p>
        </div>
      )}

      {/* Relationship Manager - Show for converted/active schools */}
      {['converted', 'active', 'renewed'].includes(inquiry.status) && inquiry.relationship_manager_name && (
        <div className="bg-indigo-50/50 rounded px-2 py-1 mb-2">
          <p className="text-[10px] text-indigo-700 flex items-center gap-1">
            <User className="w-2.5 h-2.5" />
            <span className="font-medium">RM:</span> {inquiry.relationship_manager_name}
          </p>
        </div>
      )}

      {/* Referred By - Show for referral leads */}
      {inquiry.referred_by && (
        <div className="bg-green-50/50 rounded px-2 py-1 mb-2">
          <p className="text-[10px] text-green-700 flex items-center gap-1">
            <Users className="w-2.5 h-2.5" />
            <span className="font-medium">Ref:</span> {inquiry.referred_by}
          </p>
        </div>
      )}

      {/* Followup shown outside - only for non-converted */}
      {inquiry.status !== 'converted' && inquiry.followup_date && (
        <div className="bg-cyan-50/50 rounded px-2 py-1 mb-2">
          <p className="text-[10px] text-cyan-700 font-medium flex items-center gap-1">
            <Clock className="w-2.5 h-2.5" /> Followup: {inquiry.followup_date}
          </p>
        </div>
      )}

      {/* Scheduled Followup Tasks - show for new/lead status */}
      {(inquiry.status === 'new' || inquiry.status === 'lead') && inquiry.followup_tasks?.length > 0 && (() => {
        const pendingTasks = inquiry.followup_tasks.filter(t => t.status === 'pending');
        const completedCount = inquiry.followup_tasks.filter(t => t.status === 'completed' || t.status === 'sent').length;
        const nextTask = pendingTasks.sort((a, b) => new Date(a.scheduled_date) - new Date(b.scheduled_date))[0];
        if (!nextTask) return null;
        return (
          <div className="bg-blue-50/50 rounded px-2 py-1 mb-2">
            <p className="text-[10px] text-blue-700 font-medium flex items-center gap-1">
              <Mail className="w-2.5 h-2.5" /> 
              Next: {format(new Date(nextTask.scheduled_date), 'dd MMM')}
              <span className="ml-auto text-blue-500">({completedCount}/{inquiry.followup_tasks.length})</span>
            </p>
          </div>
        );
      })()}

      {/* Draft Progress Bar - Show if onboarding is in draft state */}
      {inquiry.onboarding_status === 'draft' && inquiry.onboarding_id && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 mb-2">
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] text-amber-700 font-medium flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" /> Draft
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="h-5 text-[10px] text-amber-700 hover:bg-amber-100 px-1"
              onClick={() => openConversionModal(inquiry)}
            >
              Continue →
            </Button>
          </div>
          <div className="w-full bg-amber-200 rounded-full h-1.5">
            <div 
              className="bg-amber-500 h-1.5 rounded-full transition-all" 
              style={{ width: `${inquiry.total_students ? 60 : 25}%` }}
            />
          </div>
        </div>
      )}

      {/* Onboarding Progress - Show for converted and renewed schools with onboarding_workflow */}
      {inquiry.onboarding_workflow && ['converted', 'renewed'].includes(inquiry.status) && (
        <div className={`${inquiry.status === 'renewed' ? 'bg-emerald-50 border-emerald-200' : 'bg-purple-50 border-purple-200'} border rounded-lg p-2 mb-2`}>
          <div className="flex items-center justify-between mb-1">
            <p className={`text-[10px] font-medium flex items-center gap-1 ${inquiry.status === 'renewed' ? 'text-emerald-700' : 'text-purple-700'}`}>
              <CheckCircle2 className="w-2.5 h-2.5" />
              {inquiry.status === 'renewed' ? 'Re-Onboarding' : 'Onboarding'}
            </p>
            <button
              onClick={() => setShowOnboardingWorkflowModal(inquiry)}
              className={`text-[10px] font-medium ${inquiry.status === 'renewed' ? 'text-emerald-600 hover:text-emerald-800' : 'text-purple-600 hover:text-purple-800'}`}
            >
              View →
            </button>
          </div>
          {/* Progress Bar */}
          <div className={`w-full ${inquiry.status === 'renewed' ? 'bg-emerald-200' : 'bg-purple-200'} rounded-full h-1.5 mb-1`}>
            <div 
              className={`${inquiry.status === 'renewed' ? 'bg-emerald-500' : 'bg-purple-500'} h-1.5 rounded-full transition-all`}
              style={{ 
                width: `${(Object.values(inquiry.onboarding_workflow.steps || {}).filter(s => s.completed).length / Math.max(Object.keys(inquiry.onboarding_workflow.steps || {}).length, 1) * 100).toFixed(0)}%` 
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className={inquiry.status === 'renewed' ? 'text-emerald-600' : 'text-purple-600'}>
              {Object.values(inquiry.onboarding_workflow.steps || {}).filter(s => s.completed).length}/{Object.keys(inquiry.onboarding_workflow.steps || {}).length}
            </span>
            {inquiry.onboarding_workflow.tracking_token && (
              <button
                onClick={() => {
                  const url = `${window.location.origin}/track/${inquiry.onboarding_workflow.tracking_token}`;
                  navigator.clipboard.writeText(url);
                  toast.success('Link copied!');
                }}
                className={`flex items-center gap-0.5 ${inquiry.status === 'renewed' ? 'text-emerald-500 hover:text-emerald-700' : 'text-purple-500 hover:text-purple-700'}`}
              >
                <Gift className="w-2.5 h-2.5" /> Copy link
              </button>
            )}
          </div>
        </div>
      )}

      {/* View Button */}
      <div className="flex gap-1.5 mb-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 h-7 text-xs"
          onClick={() => setViewInquiry(inquiry)}
          data-testid={`view-school-${inquiry.id}`}
        >
          <Eye className="w-3 h-3 mr-1" /> View
        </Button>
        {/* Add Meeting button for relevant statuses */}
        {['meeting_done', 'converted', 'active', 'renewed'].includes(inquiry.status) && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2"
            onClick={() => setShowAddMeetingModal(inquiry)}
            data-testid={`add-meeting-${inquiry.id}`}
          >
            <Plus className="w-3 h-3" />
          </Button>
        )}
      </div>

      {/* Action Buttons based on status */}
      {renderActionButtons(inquiry)}
    </div>
  );

  // Render action buttons based on status
  const renderActionButtons = (inquiry) => {
    // Action buttons with names and icons
    const baseButtons = (
      <>
        <button
          onClick={() => {
            setShowEmailModal(inquiry);
            setEmailModalType('introduction');
            setEmailModalToEmail(inquiry.email || '');
            setEmailModalCustomMsg('');
          }}
          className="text-xs px-2.5 py-1.5 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-700 flex items-center gap-1 font-medium"
          data-testid={`send-mail-${inquiry.id}`}
        >
          <Mail className="w-3 h-3" />
          Mail
        </button>
        <button
          onClick={() => {
            setShowEmailModal(inquiry);
            setEmailModalType('brochure');
            setEmailModalToEmail(inquiry.email || '');
            setEmailModalCustomMsg('');
          }}
          className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-700 flex items-center gap-1 font-medium"
          title="Send personalized offering brochure PDF(s) with school name"
          data-testid={`send-brochure-${inquiry.id}`}
        >
          <FileText className="w-3 h-3" />
          Brochure
        </button>
        <button
          onClick={() => openSendSampleModal(inquiry)}
          className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
          title="Send school book sample request to Vendor Panel"
          data-testid={`send-sample-${inquiry.id}`}
        >
          <Package className="w-3 h-3" />
          Send Sample{inquiry.sample_requests?.length > 0 ? ` (${inquiry.sample_requests.length})` : ''}
        </button>
        {isSchoolManagerOrAdmin && (
          <button
            onClick={() => setShowAssignModal(inquiry)}
            className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
            data-testid={`assign-${inquiry.id}`}
          >
            <UserPlus className="w-3 h-3" />
            {inquiry.assigned_to ? 'Reassign' : 'Assign'}
          </button>
        )}
        <button
          onClick={() => setShowCommentModal(inquiry)}
          className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 font-medium"
          data-testid={`comment-${inquiry.id}`}
        >
          <MessageSquare className="w-3 h-3" />
          Note
        </button>
        <button
          onClick={() => handleDeleteLead(inquiry)}
          className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
          data-testid={`delete-lead-${inquiry.id}`}
        >
          <Trash2 className="w-3 h-3" />
          Delete
        </button>
      </>
    );

    // Documents button
    const documentsButton = (
      <button
        onClick={() => setShowDocumentsModal(inquiry)}
        className="text-xs px-2.5 py-1.5 rounded-lg bg-cyan-100 hover:bg-cyan-200 text-cyan-700 flex items-center gap-1 font-medium"
        data-testid={`documents-${inquiry.id}`}
      >
        <Paperclip className="w-3 h-3" />
        Docs {inquiry.documents?.length > 0 && `(${inquiry.documents.length})`}
      </button>
    );

    // Reports button — opens the per-school Reports page (sessions + attendance)
    // Enabled when the school has either a linked CheckIn timetable OR an LMS
    // school link. If only LMS is available, it routes to the LMS report page
    // as a graceful fallback.
    const hasLinkedTimetable = !!(inquiry.checkin_timetable_id
      || (inquiry.checkin_timetable_ids && inquiry.checkin_timetable_ids.length > 0));
    const hasLmsLink = !!inquiry.lms_school_id;
    const hasAnyReport = hasLinkedTimetable || hasLmsLink;
    const reportsPath = hasLinkedTimetable
      ? `/admin/schools/${inquiry.id}/reports`
      : `/admin/schools/${inquiry.id}/lms-report`;
    const reportsTitle = hasLinkedTimetable
      ? 'Session & attendance reports'
      : (hasLmsLink ? 'LMS class-wise track sheet' : 'Link a timetable or LMS to enable reports');
    const returnSearch = activeSection && activeSection !== 'new'
      ? `?tab=leads&section=${encodeURIComponent(activeSection)}`
      : '?tab=leads';
    const reportsButton = (
      <button
        onClick={() => navigate(reportsPath, { state: { returnSearch } })}
        disabled={!hasAnyReport}
        title={reportsTitle}
        className={`text-xs px-2.5 py-1.5 rounded-lg flex items-center gap-1 font-medium ${
          hasAnyReport
            ? 'bg-fuchsia-100 hover:bg-fuchsia-200 text-fuchsia-700'
            : 'bg-slate-100 text-slate-400 cursor-not-allowed'
        }`}
        data-testid={`reports-${inquiry.id}`}
      >
        <BarChart3 className="w-3 h-3" />
        Reports
      </button>
    );

    // Dedicated LMS Reports button — only shown when BOTH CheckIn and LMS are
    // linked, so users can jump directly to LMS while the primary Reports
    // button still routes to CheckIn. When only LMS is linked, the Reports
    // button itself opens the LMS report, so this dedicated shortcut is hidden.
    const lmsReportsButton = (hasLmsLink && hasLinkedTimetable) ? (
      <button
        onClick={() => navigate(`/admin/schools/${inquiry.id}/lms-report`, { state: { returnSearch } })}
        title="LMS class-wise track sheet + teachers"
        className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
        data-testid={`lms-report-${inquiry.id}`}
      >
        <GraduationCap className="w-3 h-3" />
        LMS
      </button>
    ) : null;

    // Link/Sync LMS school — opens the manual-link picker modal. Label
    // reflects whether an LMS school is already linked.
    const linkLmsButton = (
      <button
        onClick={() => setShowLinkLmsModal(inquiry)}
        title={hasLmsLink ? 'Change the LMS school this record is linked to' : 'Manually link an LMS school to this record'}
        className={`text-xs px-2.5 py-1.5 rounded-lg flex items-center gap-1 font-medium ${
          hasLmsLink
            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
        }`}
        data-testid={`link-lms-${inquiry.id}`}
      >
        <Link className="w-3 h-3" />
        {hasLmsLink ? 'LMS linked' : 'Sync LMS'}
      </button>
    );

    // Followup button
    const followupButton = inquiry.status !== 'converted' && (
      <button
        onClick={() => {
          setShowFollowupModal(inquiry);
          setFollowupData({ 
            date: inquiry.followup_date ? new Date(inquiry.followup_date) : null, 
            comment: inquiry.followup_comment || '' 
          });
        }}
        className="text-xs px-2.5 py-1.5 rounded-lg bg-teal-100 hover:bg-teal-200 text-teal-700 flex items-center gap-1 font-medium"
        data-testid={`followup-${inquiry.id}`}
      >
        <Clock className="w-3 h-3" />
        Followup
      </button>
    );

    // Raise Ticket button - available across ALL stages
    const raiseTicketButton = (
      <button
        onClick={() => {
          setShowRaiseTicketModal(inquiry);
          setTicketData({
            query_type: '',
            related_to: '',
            subject: '',
            description: '',
            priority: 'medium',
            source: 'school_crm',
            user_type: 'school',
            contact_name: inquiry.contact_name,
            contact_phone: inquiry.phone,
            contact_email: inquiry.email
          });
          setTicketAttachments([]);
          setTicketAudioBlob(null);
          setTicketAudioUrl(null);
        }}
        className="text-xs px-2.5 py-1.5 rounded-lg bg-orange-100 hover:bg-orange-200 text-orange-700 flex items-center gap-1 font-medium"
        data-testid={`raise-ticket-${inquiry.id}`}
      >
        <Ticket className="w-3 h-3" />
        Ticket
      </button>
    );

    // Change Stage (rollback) dropdown - move back one step
    const stageRollbackMap = {
      'meeting_done': [{ value: 'new', label: 'New Lead' }],
      'converted': [{ value: 'meeting_done', label: 'Meeting Done' }],
      'active': [{ value: 'converted', label: 'Converted' }],
      'renewal_meeting': [{ value: 'active', label: 'Active' }],
      'renewed': [{ value: 'active', label: 'Active' }, { value: 'renewal_meeting', label: 'Renewal Meeting' }],
    };
    const rollbackOptions = stageRollbackMap[inquiry.status] || [];
    const changeStageButton = rollbackOptions.length > 0 && (
      <div className="relative group/stage">
        <button
          className="text-xs px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 flex items-center gap-1 font-medium"
          data-testid={`change-stage-${inquiry.id}`}
        >
          <History className="w-3 h-3" />
          Move Back
          {rollbackOptions.length > 1 && <ChevronDown className="w-3 h-3" />}
        </button>
        <div className="absolute z-50 hidden group-hover/stage:block top-full left-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg min-w-[160px]">
          {rollbackOptions.map((opt) => (
            <button
              key={opt.value}
              onClick={() => {
                if (window.confirm(`Move "${inquiry.school_name}" back to ${opt.label}?`)) {
                  handleStatusChange(inquiry, opt.value, {
                    notes: inquiry.notes 
                      ? `${inquiry.notes}\n\n--- Moved back to ${opt.label} (${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}) ---`
                      : `--- Moved back to ${opt.label} (${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}) ---`
                  });
                }
              }}
              className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50 flex items-center gap-2"
              data-testid={`move-to-${opt.value}-${inquiry.id}`}
            >
              <RefreshCcw className="w-4 h-4 text-gray-500" />
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    );

    switch (inquiry.status) {
      case 'new':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => setAiInsightsSchool(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white flex items-center gap-1 font-medium shadow-sm"
              data-testid={`ai-insights-${inquiry.id}`}
            >
              <Sparkles className="w-3 h-3" />
              AI Insights
            </button>
            <button
              onClick={() => openEditLeadModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 font-medium"
              data-testid={`edit-lead-${inquiry.id}`}
            >
              <Edit className="w-3 h-3" />
              Edit Proposal
            </button>
            <button
              onClick={() => openAddNewOfferingModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
              title="Add new offering to this school"
              data-testid={`add-offering-${inquiry.id}`}
            >
              <Plus className="w-3 h-3" />
              Add Offering
            </button>
            <button
              onClick={() => handleMeetingDone(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-500 hover:bg-purple-600 text-white flex items-center gap-1 font-medium"
              data-testid={`meeting-done-${inquiry.id}`}
            >
              <CheckCircle2 className="w-3 h-3" />
              Meeting Done
            </button>
            <button
              onClick={() => {
                setShowRescheduleModal(inquiry);
                setRescheduleData({ date: null, time: '', meeting_type: inquiry.meeting_type || 'offline', reason: '' });
              }}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1 font-medium"
              data-testid={`reschedule-${inquiry.id}`}
            >
              <CalendarClock className="w-3 h-3" />
              {inquiry.meeting_date ? 'Reschedule' : 'Schedule Meeting'}
            </button>
            {raiseTicketButton}
            {followupButton}
            {documentsButton}
            {baseButtons}
            <button
              onClick={() => openLostReasonModal(inquiry, 'lost_lead')}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
              data-testid={`lost-lead-${inquiry.id}`}
            >
              <X className="w-3 h-3" />
              Lost Lead
            </button>
            <button
              onClick={() => handleArchive(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center gap-1 font-medium"
              data-testid={`archive-${inquiry.id}`}
            >
              <Archive className="w-3 h-3" />
              Archive
            </button>
          </div>
        );
      
      case 'meeting_done':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => setAiInsightsSchool(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white flex items-center gap-1 font-medium shadow-sm"
              data-testid={`ai-insights-${inquiry.id}`}
            >
              <Sparkles className="w-3 h-3" />
              AI Insights
            </button>
            <button
              onClick={() => openEditLeadModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 font-medium"
              data-testid={`edit-lead-${inquiry.id}`}
            >
              <Edit className="w-3 h-3" />
              Edit Proposal
            </button>
            <button
              onClick={() => openAddNewOfferingModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
              title="Add new offering to this school"
              data-testid={`add-offering-${inquiry.id}`}
            >
              <Plus className="w-3 h-3" />
              Add Offering
            </button>
            <button
              onClick={() => openConversionModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-green-500 hover:bg-green-600 text-white flex items-center gap-1 font-medium"
              data-testid={`convert-${inquiry.id}`}
            >
              <CheckCircle2 className="w-3 h-3" />
              Convert
            </button>
            {changeStageButton}
            {raiseTicketButton}
            {followupButton}
            {documentsButton}
            {baseButtons}
            <button
              onClick={() => openLostReasonModal(inquiry, 'lost_lead')}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
              data-testid={`lost-lead-${inquiry.id}`}
            >
              <X className="w-3 h-3" />
              Lost Lead
            </button>
            <button
              onClick={() => handleArchive(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center gap-1 font-medium"
              data-testid={`archive-${inquiry.id}`}
            >
              <Archive className="w-3 h-3" />
              Archive
            </button>
          </div>
        );
      
      case 'converted':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => handleEditOnboarding(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1 font-medium"
              data-testid={`edit-${inquiry.id}`}
            >
              <Edit className="w-3 h-3" />
              Edit
            </button>
            <button
              onClick={() => openEditLeadModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 font-medium"
              data-testid={`edit-proposal-${inquiry.id}`}
            >
              <FileText className="w-3 h-3" />
              Edit Proposal
            </button>
            <button
              onClick={() => openAddNewOfferingModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
              title="Add new offerings as a fresh Upsell lead in New Leads"
              data-testid={`add-offering-${inquiry.id}`}
            >
              <Plus className="w-3 h-3" />
              Add Offering
            </button>
            <button
              onClick={() => setShowAssignRMModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
              data-testid={`assign-rm-${inquiry.id}`}
            >
              <UserPlus className="w-3 h-3" />
              {inquiry.relationship_manager_name ? 'Change RM' : 'Assign RM'}
            </button>
            <button
              onClick={() => openGeneratePOModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-800 flex items-center gap-1 font-medium"
              title="Preview individual products and send PO to Vendor Panel"
              data-testid={`generate-po-${inquiry.id}`}
            >
              <Package className="w-3 h-3" />
              Generate PO
            </button>
            {changeStageButton}
            {raiseTicketButton}
            {documentsButton}
            {reportsButton}
            {lmsReportsButton}
            {linkLmsButton}
            {baseButtons}
          </div>
        );
      
      case 'active':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => handleEditOnboarding(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1 font-medium"
              data-testid={`edit-${inquiry.id}`}
            >
              <Edit className="w-3 h-3" />
              Edit
            </button>
            <button
              onClick={() => openEditLeadModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 font-medium"
              data-testid={`edit-proposal-${inquiry.id}`}
            >
              <FileText className="w-3 h-3" />
              Edit Proposal
            </button>
            <button
              onClick={() => openAddNewOfferingModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
              title="Add new offerings as a fresh Upsell lead in New Leads"
              data-testid={`add-offering-${inquiry.id}`}
            >
              <Plus className="w-3 h-3" />
              Add Offering
            </button>
            <button
              onClick={() => {
                setShowSessionsModal(inquiry);
                setSessionsData([]);
                setSessionsFilter({ status: '', start_date: '', end_date: '' });
                fetchSchoolSessions(inquiry);
              }}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-700 flex items-center gap-1 font-medium"
              data-testid={`sessions-${inquiry.id}`}
            >
              <CalendarDays className="w-3 h-3" />
              Sessions
            </button>
            {reportsButton}
            {lmsReportsButton}
            {linkLmsButton}
            <button
              onClick={() => setShowAssignRMModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
              data-testid={`assign-rm-${inquiry.id}`}
            >
              <UserPlus className="w-3 h-3" />
              {inquiry.relationship_manager_name ? 'Change RM' : 'Assign RM'}
            </button>
            <button
              onClick={() => openGeneratePOModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-800 flex items-center gap-1 font-medium"
              title="Preview individual products and send PO to Vendor Panel"
              data-testid={`generate-po-${inquiry.id}`}
            >
              <Package className="w-3 h-3" />
              Generate PO
            </button>
            <div className="relative group">
              <button
                className="text-xs px-2.5 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-600 text-white flex items-center gap-1 font-medium"
                data-testid={`renewal-${inquiry.id}`}
              >
                <Calendar className="w-3 h-3" />
                Renewal
                <ChevronDown className="w-3 h-3" />
              </button>
              <div className="absolute z-50 hidden group-hover:block top-full left-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg min-w-[160px]">
                <button
                  onClick={() => openRenewalMeetingModal(inquiry)}
                  className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50 flex items-center gap-2"
                >
                  <Calendar className="w-4 h-4 text-teal-600" />
                  Schedule Meeting
                </button>
                <button
                  onClick={() => openRenewalConvertModal(inquiry)}
                  className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50 flex items-center gap-2 border-t"
                >
                  <CheckCircle className="w-4 h-4 text-emerald-600" />
                  Direct Renewal (Skip Meeting)
                </button>
              </div>
            </div>
            {changeStageButton}
            {raiseTicketButton}
            <button
              onClick={() => openLostReasonModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
              data-testid={`lost-${inquiry.id}`}
            >
              <X className="w-3 h-3" />
              Lost
            </button>
            {documentsButton}
            {baseButtons}
          </div>
        );
      
      case 'renewal_meeting':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => openRenewalConvertModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center gap-1 font-medium"
              data-testid={`renew-convert-${inquiry.id}`}
            >
              <CheckCircle className="w-3 h-3" />
              Renewed
            </button>
            {changeStageButton}
            {raiseTicketButton}
            <button
              onClick={() => setShowFollowupModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-700 flex items-center gap-1 font-medium"
              data-testid={`followup-${inquiry.id}`}
            >
              <Clock className="w-3 h-3" />
              Followup
            </button>
            {documentsButton}
            <button
              onClick={() => openLostReasonModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
              data-testid={`lost-${inquiry.id}`}
            >
              <X className="w-3 h-3" />
              Lost
            </button>
            {baseButtons}
          </div>
        );
      
      case 'renewed':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => handleEditOnboarding(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1 font-medium"
              data-testid={`edit-${inquiry.id}`}
            >
              <Edit className="w-3 h-3" />
              Edit
            </button>
            <button
              onClick={() => openEditLeadModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 font-medium"
              data-testid={`edit-proposal-${inquiry.id}`}
            >
              <FileText className="w-3 h-3" />
              Edit Proposal
            </button>
            <button
              onClick={() => openAddNewOfferingModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 flex items-center gap-1 font-medium"
              title="Add new offerings as a fresh Upsell lead in New Leads"
              data-testid={`add-offering-${inquiry.id}`}
            >
              <Plus className="w-3 h-3" />
              Add Offering
            </button>
            <button
              onClick={() => setShowAssignRMModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
              data-testid={`assign-rm-${inquiry.id}`}
            >
              <UserPlus className="w-3 h-3" />
              {inquiry.relationship_manager_name ? 'Change RM' : 'Assign RM'}
            </button>
            <button
              onClick={() => openGeneratePOModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-800 flex items-center gap-1 font-medium"
              title="Preview individual products and send PO to Vendor Panel"
              data-testid={`generate-po-${inquiry.id}`}
            >
              <Package className="w-3 h-3" />
              Generate PO
            </button>
            {changeStageButton}
            {raiseTicketButton}
            <button
              onClick={() => openLostReasonModal(inquiry)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1 font-medium"
              data-testid={`lost-${inquiry.id}`}
            >
              <X className="w-3 h-3" />
              Lost
            </button>
            {documentsButton}
            {reportsButton}
            {lmsReportsButton}
            {linkLmsButton}
            {baseButtons}
          </div>
        );
      
      case 'lost':
      case 'lost_lead':
      case 'lost_customer':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => handleStatusChange(inquiry, inquiry.status === 'lost_lead' ? 'new' : 'active')}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-green-500 hover:bg-green-600 text-white flex items-center gap-1 font-medium"
              data-testid={`reactivate-${inquiry.id}`}
            >
              <RefreshCw className="w-3 h-3" />
              {inquiry.status === 'lost_lead' ? 'Restore to Lead' : 'Reactivate'}
            </button>
            {raiseTicketButton}
            {documentsButton}
            {baseButtons}
          </div>
        );
      
      case 'archived':
        return (
          <div className="flex gap-1.5 flex-wrap items-center">
            <button
              onClick={() => handleStatusChange(inquiry, 'new')}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white flex items-center gap-1 font-medium"
              data-testid={`unarchive-${inquiry.id}`}
            >
              <RefreshCw className="w-3 h-3" />
              Unarchive
            </button>
            {raiseTicketButton}{followupButton}{documentsButton}{baseButtons}
          </div>
        );
      
      default:
        return null;
    }
  };

  return (
    <AdminLayout title="School CRM">
      {/* Main Tab Navigation */}
      <div className="flex flex-wrap items-center gap-4 mb-6 border-b border-slate-200">
        {[
          { id: 'dashboard', label: 'Dashboard', icon: CalendarClock },
          { id: 'leads', label: 'Leads & Schools', icon: Building2 },
          { id: 'contacts', label: 'Contact Management', icon: Users },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-all ${
              activeTab === tab.id
                ? 'border-[#1E3A5F] text-[#1E3A5F]'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
            data-testid={`tab-${tab.id}`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
        <a
          href="/admin/schools/onboarding-tracker"
          className="ml-auto inline-flex items-center gap-2 px-4 py-2 mb-2 text-xs font-bold uppercase tracking-wider bg-[#1E3A5F] hover:bg-[#162a44] text-white rounded-full transition-colors"
          data-testid="open-onboarding-tracker"
        >
          <CalendarClock className="w-3.5 h-3.5" />
          Onboarding Tracker
        </a>
      </div>

      {/* Dashboard Tab */}
      {activeTab === 'dashboard' && (
        loading ? (
          <LoadingSpinner text="Loading School CRM dashboard..." />
        ) : (
        <div className="space-y-6">
          {/* Quick Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-blue-50 rounded-xl p-4">
              <div className="text-2xl font-bold text-blue-700">{getThisWeekData().meetings.length}</div>
              <div className="text-sm text-blue-600">Meetings This Week</div>
            </div>
            <div className="bg-cyan-50 rounded-xl p-4">
              <div className="text-2xl font-bold text-cyan-700">{getThisWeekData().followups.length}</div>
              <div className="text-sm text-cyan-600">Followups (7 Days)</div>
            </div>
            <div className="bg-green-50 rounded-xl p-4">
              <div className="text-2xl font-bold text-green-700">{inquiries.filter(i => i.status === 'active').length}</div>
              <div className="text-sm text-green-600">Active Schools</div>
            </div>
            <div className="bg-purple-50 rounded-xl p-4">
              <div className="text-2xl font-bold text-purple-700">{inquiries.filter(i => i.status === 'new').length}</div>
              <div className="text-sm text-purple-600">New Leads</div>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            {/* This Week's Meetings */}
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <h3 className="font-semibold text-[#1E3A5F] mb-4 flex items-center gap-2">
                <Calendar className="w-5 h-5" />
                This Week&apos;s Meetings
              </h3>
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {getThisWeekData().meetings.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-4">No meetings scheduled this week</p>
                ) : (
                  getThisWeekData().meetings.map((meeting, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg hover:bg-slate-100 transition-colors">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-sm text-[#1E3A5F]">{meeting.school_name}</p>
                          {meeting.is_renewal_meeting && (
                            <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 flex items-center gap-1">
                              <RefreshCw className="w-3 h-3" />
                              Renewal
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">{meeting.contact_name} • {meeting.phone}</p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className={`text-xs px-2 py-0.5 rounded ${meeting.meeting_type === 'online' ? 'bg-blue-100 text-blue-700' : 'bg-orange-100 text-orange-700'}`}>
                            {meeting.meeting_type === 'online' ? 'Online' : 'Offline'}
                          </span>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium text-[#D63031]">{format(new Date(meeting.meeting_date), 'EEE, MMM d')}</p>
                        <p className="text-xs text-slate-500">{meeting.meeting_time}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Followup Schedule */}
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <h3 className="font-semibold text-[#1E3A5F] mb-4 flex items-center gap-2">
                <Clock className="w-5 h-5" />
                Upcoming Followups (7 Days)
              </h3>
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {getThisWeekData().followups.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-4">No followups scheduled this week</p>
                ) : (
                  getThisWeekData().followups.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg hover:bg-slate-100 transition-colors">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-sm text-[#1E3A5F]">{item.school_name}</p>
                          {item.task_label && (
                            <span className="text-xs px-2 py-0.5 rounded bg-blue-100 text-blue-700 font-medium">
                              {item.task_label}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">{item.contact_name}</p>
                        {item.followup_comment && (
                          <p className="text-xs text-slate-400 mt-1 truncate max-w-xs">{item.followup_comment}</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium text-cyan-600">{format(new Date(item.followup_date), 'EEE, MMM d')}</p>
                        <span className={`text-xs px-2 py-0.5 rounded ${STATUS_SECTIONS.find(s => s.value === item.status)?.color || 'bg-slate-100'} text-white`}>
                          {STATUS_SECTIONS.find(s => s.value === item.status)?.label || item.status}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
        )
      )}

      {/* Leads Tab */}
      {activeTab === 'leads' && (
        <>
          {/* Header Actions */}
          <div className="flex flex-col gap-4 mb-6">
            <div className="relative flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                <Input
                  placeholder="Search by school name, contact or phone..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                  data-testid="school-search"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={!searchAllStatuses}
                  onChange={(e) => setSearchAllStatuses(!e.target.checked)}
                  className="rounded border-slate-300"
                />
                Search this stage only
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {isSchoolManagerOrAdmin && (
                <AssigneeSearchFilter
                  value={assigneeFilter}
                  onChange={setAssigneeFilter}
                  teamUsers={teamUsers}
                />
              )}
              {/* City filter — derived from inquiries so admin only sees cities in play. */}
              {(() => {
                const cities = Array.from(new Set(inquiries.map(i => (i.location || '').trim()).filter(Boolean))).sort();
                return (
                  <select
                    value={cityFilter}
                    onChange={(e) => setCityFilter(e.target.value)}
                    className="h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm"
                    data-testid="school-city-filter"
                  >
                    <option value="all">All Cities</option>
                    {cities.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                );
              })()}
              {/* Offering filter — sourced from the offerings collection. */}
              <select
                value={offeringFilter}
                onChange={(e) => setOfferingFilter(e.target.value)}
                className="h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm"
                data-testid="school-offering-filter"
              >
                <option value="all">All Offerings</option>
                {renderOfferingSelectOptions()}
              </select>
              {/* Lead origin filter buttons (All / Telecalling / Field Visit) */}
              <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5 h-10" data-testid="school-source-filter">
                {[
                  { value: 'all', label: 'All Leads', Icon: Layers },
                  { value: 'telecalling', label: 'Telecalling', Icon: Phone },
                  { value: 'field_visit', label: 'Field Visit', Icon: MapPin },
                ].map(({ value, label, Icon }) => {
                  const active = sourceFilter === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setSourceFilter(active && value !== 'all' ? 'all' : value)}
                      className={`px-3 h-9 rounded-md text-xs font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'bg-white shadow text-[#1E3A5F]'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      data-testid={`school-source-filter-${value}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>
              {(() => {
                const newOfferingCount = inquiries.filter(hasPendingNewOffering).length;
                return (
                  <button
                    type="button"
                    onClick={() => setNewOfferingsOnly((v) => !v)}
                    className={`h-10 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                      newOfferingsOnly
                        ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                        : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    }`}
                    data-testid="school-new-offerings-filter"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    New Offerings {newOfferingCount > 0 ? `(${newOfferingCount})` : ''}
                  </button>
                );
              })()}
              <Button
                onClick={() => setShowBulkImportModal(true)}
                variant="outline"
                className="flex items-center gap-2 flex-1 sm:flex-none justify-center"
                data-testid="bulk-import-btn"
              >
                <FileSpreadsheet className="w-4 h-4" /> <span className="hidden sm:inline">Bulk</span> Import
              </Button>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value)}
                className="h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm"
                data-testid="school-sort-select"
                title="Sort schools"
              >
                <option value="default">Newest first</option>
                <option value="date_desc">Date added ↓ (newest)</option>
                <option value="date_asc">Date added ↑ (oldest)</option>
                <option value="name_asc">Name A → Z</option>
                <option value="name_desc">Name Z → A</option>
              </select>
              <div className="flex bg-slate-100 rounded-lg p-0.5" data-testid="school-view-toggle">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`px-3 h-9 rounded-md text-xs font-medium ${viewMode === 'grid' ? 'bg-white shadow text-slate-800' : 'text-slate-500'}`}
                  data-testid="school-view-grid"
                >
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`px-3 h-9 rounded-md text-xs font-medium ${viewMode === 'list' ? 'bg-white shadow text-slate-800' : 'text-slate-500'}`}
                  data-testid="school-view-list"
                >
                  List
                </button>
              </div>
              <Button
                onClick={handleLmsSync}
                disabled={lmsSyncing}
                variant="outline"
                className="flex items-center gap-2 flex-1 sm:flex-none justify-center border-indigo-300 text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
                data-testid="lms-sync-btn"
                title={
                  lmsSyncStatus?.last_sync_at
                    ? `Last synced ${new Date(lmsSyncStatus.last_sync_at).toLocaleString()} · daily 6 PM IST`
                    : 'Sync schools from LMS · runs daily at 6 PM IST'
                }
              >
                <GraduationCap className={`w-4 h-4 ${lmsSyncing ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{lmsSyncing ? 'Syncing…' : 'Sync LMS'}</span>
                <span className="sm:hidden">{lmsSyncing ? '…' : 'LMS'}</span>
              </Button>
              <Button
                variant="outline"
                onClick={exportSchoolsToCSV}
                className="flex items-center gap-2 flex-1 sm:flex-none justify-center border-green-300 text-green-700 hover:bg-green-50"
                data-testid="export-schools-csv-btn"
              >
                <Download className="w-4 h-4" /> <span className="hidden sm:inline">Export</span> CSV
              </Button>
              <Button
                onClick={() => setShowAddForm(true)}
                className="btn-primary flex items-center gap-2 flex-1 sm:flex-none justify-center"
                data-testid="add-school-lead-btn"
              >
                <Plus className="w-4 h-4" /> <span className="hidden sm:inline">Add</span> Lead
              </Button>
            </div>
          </div>

          {/* Section Tabs */}
          <div className="flex gap-2 mb-6 overflow-x-auto pb-2">
            {STATUS_SECTIONS.map(section => (
              <button
                key={section.value}
                onClick={() => setActiveSection(section.value)}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all flex items-center gap-2 ${
                  activeSection === section.value
                    ? 'bg-[#1E3A5F] text-white'
                    : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                }`}
                data-testid={`section-${section.value}`}
              >
                <span className={`w-2 h-2 rounded-full ${section.color}`} />
                {section.label}
                <span className={`px-2 py-0.5 rounded-full text-xs ${
                  activeSection === section.value ? 'bg-white/20' : 'bg-slate-100'
                }`}>
                  {getCount(section.value)}
                </span>
              </button>
            ))}
          </div>

      {/* Lead Cards */}
      {loading ? (
        <LoadingSpinner text="Loading school inquiries..." />
      ) : filteredInquiries.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-slate-100">
          <Building2 className="w-12 h-12 text-slate-300 mx-auto mb-4" />
          <p className="text-slate-500">
            {searchQuery.trim() && !searchAllStatuses 
              ? `No results for "${searchQuery}" in this section`
              : 'No leads in this section'}
          </p>
          {searchQuery.trim() && !searchAllStatuses && (
            <button 
              onClick={() => setSearchAllStatuses(true)}
              className="mt-3 text-sm text-blue-600 hover:text-blue-800 underline"
            >
              Search in all statuses →
            </button>
          )}
        </div>
      ) : activeSection === 'lost' ? (
        /* Lost Section - Divided into Lost Leads and Lost Customers */
        <div className="space-y-8">
          {/* Lost Leads Subsection */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <span className="w-3 h-3 rounded-full bg-red-400"></span>
              <h3 className="text-lg font-semibold text-slate-800">Lost Leads</h3>
              <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700">
                {filteredInquiries.filter(i => i.status === 'lost_lead').length}
              </span>
            </div>
            {filteredInquiries.filter(i => i.status === 'lost_lead').length === 0 ? (
              <div className="text-center py-6 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                <p className="text-sm text-slate-500">No lost leads</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredInquiries.filter(i => i.status === 'lost_lead').map((inquiry) => renderSchoolCard(inquiry))}
              </div>
            )}
          </div>

          {/* Lost Customers Subsection */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <span className="w-3 h-3 rounded-full bg-red-600"></span>
              <h3 className="text-lg font-semibold text-slate-800">Lost Customers</h3>
              <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700">
                {filteredInquiries.filter(i => i.status === 'lost_customer' || i.status === 'lost').length}
              </span>
            </div>
            {filteredInquiries.filter(i => i.status === 'lost_customer' || i.status === 'lost').length === 0 ? (
              <div className="text-center py-6 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                <p className="text-sm text-slate-500">No lost customers</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredInquiries.filter(i => i.status === 'lost_customer' || i.status === 'lost').map((inquiry) => renderSchoolCard(inquiry))}
              </div>
            )}
          </div>
        </div>
      ) : viewMode === 'list' ? (
        <div className="overflow-x-auto border border-slate-200 rounded-lg" data-testid="school-list-view">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2">School</th>
                <th className="text-left px-3 py-2">Contact</th>
                <th className="text-left px-3 py-2 hidden md:table-cell">Phone</th>
                <th className="text-left px-3 py-2 hidden lg:table-cell">City</th>
                <th className="text-left px-3 py-2 hidden lg:table-cell">Board</th>
                <th className="text-left px-3 py-2 hidden md:table-cell">Assignee</th>
                <th className="text-left px-3 py-2">Date Added</th>
                <th className="text-right px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedInquiries.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No schools match the current filters</td></tr>
              )}
              {sortedInquiries.map((inq) => {
                const assignee = teamUsers.find(u => u.id === inq.assigned_to);
                return (
                  <tr key={inq.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-medium text-slate-800">{inq.school_name}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {inq.contact_name}
                      {inq.contact_role && (
                        <span className="text-[10px] uppercase text-slate-400 ml-1">· {String(inq.contact_role).replace(/_/g,' ')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 hidden md:table-cell">{inq.phone}</td>
                    <td className="px-3 py-2 text-slate-600 hidden lg:table-cell">{inq.location}</td>
                    <td className="px-3 py-2 text-slate-600 hidden lg:table-cell">{inq.board}</td>
                    <td className="px-3 py-2 text-slate-600 hidden md:table-cell">
                      {assignee?.name || inq.assigned_to_name || <span className="text-slate-400">Unassigned</span>}
                    </td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                      {inq.created_at ? format(new Date(inq.created_at), 'dd MMM yyyy') : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openSendSampleModal(inq)}
                          data-testid={`school-list-send-sample-btn-${inq.id}`}
                          title="Send School Sample"
                          className="text-amber-700 border-amber-200 hover:bg-amber-50"
                        >
                          <Package className="w-3.5 h-3.5 mr-1" />
                          Sample
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditLeadModal(inq)}
                          data-testid={`school-list-view-btn-${inq.id}`}
                          title="Edit lead"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sortedInquiries.slice(0, visibleSchoolCount).map((inquiry) => renderSchoolCard(inquiry))}
          </div>
          {sortedInquiries.length > visibleSchoolCount && (
            <div className="flex justify-center items-center gap-3 pt-6 pb-2">
              <Button
                variant="outline"
                onClick={() => setVisibleSchoolCount(prev => prev + 30)}
                className="text-sm font-medium border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                Load More ({sortedInquiries.length - visibleSchoolCount} remaining)
              </Button>
              <Button
                variant="ghost"
                onClick={() => setVisibleSchoolCount(sortedInquiries.length)}
                className="text-sm text-slate-500 hover:text-slate-800"
              >
                Show All ({sortedInquiries.length})
              </Button>
            </div>
          )}
        </>
      )}
        </>
      )}

      {/* Contacts Tab */}
      {activeTab === 'contacts' && (
        <div className="space-y-4">
          {/* Search and Filters */}
          <div className="flex flex-col md:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <Input
                placeholder="Search contacts by name, phone, school..."
                value={contactSearchQuery}
                onChange={(e) => setContactSearchQuery(e.target.value)}
                className="pl-10"
                data-testid="contact-search"
              />
            </div>
            <select
              value={contactCityFilter}
              onChange={(e) => setContactCityFilter(e.target.value)}
              className="h-10 px-4 border border-slate-200 rounded-lg bg-white"
              data-testid="contact-city-filter"
            >
              <option value="all">All Cities</option>
              {/* Cities loaded dynamically - replace with CitySearch if needed */}
            </select>
            <select
              value={contactRoleFilter}
              onChange={(e) => setContactRoleFilter(e.target.value)}
              className="h-10 px-4 border border-slate-200 rounded-lg bg-white"
              data-testid="contact-role-filter"
            >
              <option value="all">All Roles</option>
              <option value="principal">Principal</option>
              <option value="vice_principal">Vice Principal</option>
              <option value="trustee_owner">Trustee/Owner</option>
              <option value="director">Director</option>
              <option value="coordinator">Coordinator</option>
              <option value="primary_coordinator">Primary Coordinator</option>
              <option value="secondary_coordinator">Secondary Coordinator</option>
              <option value="computer_teacher">Computer Teacher</option>
              <option value="teacher">Teacher</option>
              <option value="head_of_department">Head of Department</option>
              <option value="accounts">Accounts</option>
              <option value="admin">Admin</option>
              <option value="other">Other</option>
              <option value="Primary Contact">Primary Contact</option>
            </select>
            <select
              value={contactStageFilter}
              onChange={(e) => setContactStageFilter(e.target.value)}
              className="h-10 px-4 border border-slate-200 rounded-lg bg-white"
              data-testid="contact-stage-filter"
            >
              <option value="all">All Stages</option>
              {STATUS_SECTIONS.map(s => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </div>

          {/* Contacts Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            {/* Bulk email toolbar */}
            {contactBulkSelected.length > 0 && (
              <div className="flex items-center justify-between px-4 py-2.5 bg-blue-50 border-b border-blue-200">
                <span className="text-sm font-medium text-blue-800">{contactBulkSelected.length} contact{contactBulkSelected.length > 1 ? 's' : ''} selected</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setContactBulkSelected([])}
                    className="text-xs text-slate-500 hover:text-slate-700">Clear</button>
                  <button
                    onClick={() => setEmailModal({
                      mode: 'bulk',
                      initialSubject: '',
                      initialBody: '<p>Dear {{name}},</p>\n\n<p>Write your message here...</p>\n\n<p>Best regards,<br>The OLL Team</p>',
                      recipients: contactBulkSelected,
                    })}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1E3A5F] text-white text-sm rounded-lg hover:bg-[#162d4a] transition-colors"
                    data-testid="bulk-email-contacts-btn"
                  >
                    <Mail className="w-4 h-4" /> Compose & Send
                  </button>
                </div>
              </div>
            )}
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <input type="checkbox"
                      className="w-4 h-4 rounded accent-[#1E3A5F] cursor-pointer"
                      checked={contactBulkSelected.length > 0 && contactBulkSelected.length === allContacts.filter(c => c.email).length}
                      onChange={e => setContactBulkSelected(e.target.checked
                        ? allContacts.filter(c => c.email).map(c => ({ email: c.email, name: c.name, school_name: c.school_name }))
                        : [])}
                      data-testid="select-all-contacts"
                    />
                  </th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-slate-600">Contact</th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-slate-600">School</th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-slate-600">Role</th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-slate-600">Birthday</th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allContacts
                  .filter(c => {
                    // Text search filter
                    const searchMatch = c.name.toLowerCase().includes(contactSearchQuery.toLowerCase()) ||
                      c.phone.includes(contactSearchQuery) ||
                      c.school_name?.toLowerCase().includes(contactSearchQuery.toLowerCase());
                    if (!searchMatch) return false;
                    
                    // City filter
                    if (contactCityFilter !== 'all') {
                      const school = inquiries.find(i => i.id === c.school_id);
                      if (school?.location !== contactCityFilter) return false;
                    }
                    
                    // Role filter
                    if (contactRoleFilter !== 'all' && c.role !== contactRoleFilter) return false;
                    
                    // Stage filter
                    if (contactStageFilter !== 'all' && c.school_status !== contactStageFilter) return false;
                    
                    return true;
                  })
                  .map((contact) => (
                    <tr key={contact.id} className={`hover:bg-slate-50 ${contactBulkSelected.some(s => s.email === contact.email) ? 'bg-blue-50/40' : ''}`}>
                      <td className="px-4 py-3 w-10">
                        <input type="checkbox"
                          className="w-4 h-4 rounded accent-[#1E3A5F] cursor-pointer"
                          disabled={!contact.email}
                          checked={contactBulkSelected.some(s => s.email === contact.email)}
                          onChange={e => setContactBulkSelected(prev =>
                            e.target.checked
                              ? [...prev, { email: contact.email, name: contact.name, school_name: contact.school_name }]
                              : prev.filter(s => s.email !== contact.email)
                          )}
                          data-testid={`select-contact-${contact.id}`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div>
                          <p className="font-medium text-[#1E3A5F]">{contact.name}</p>
                          <p className="text-xs text-slate-500">{contact.phone}</p>
                          {contact.email && <p className="text-xs text-slate-400">{contact.email}</p>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-sm">{contact.school_name}</p>
                        <span className={`text-xs px-2 py-0.5 rounded ${STATUS_SECTIONS.find(s => s.value === contact.school_status)?.color || 'bg-slate-100'} text-white`}>
                          {STATUS_SECTIONS.find(s => s.value === contact.school_status)?.label || contact.school_status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-600">{contact.role}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">
                        {contact.birthday || '-'}
                        {contact.anniversary && <p className="text-xs text-slate-400">Anniversary: {contact.anniversary}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setShowEditContactModal(contact);
                            setEditContactData({
                              name: contact.name,
                              phone: contact.phone,
                              email: contact.email || '',
                              role: contact.role,
                              school_id: contact.school_id,
                              school_name: contact.school_name,
                              birthday: contact.birthday || '',
                              anniversary: contact.anniversary || '',
                              notes: contact.notes || ''
                            });
                          }}
                          data-testid={`edit-contact-${contact.id}`}
                        >
                          <Edit className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {allContacts.length === 0 && (
              <div className="text-center py-12">
                <Users className="w-12 h-12 text-slate-300 mx-auto mb-4" />
                <p className="text-slate-500">No contacts found</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* View/Edit Details Dialog */}
      <Dialog open={!!viewInquiry} onOpenChange={() => { setViewInquiry(null); setEditMode(false); setShowHistoryTab(false); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#1E3A5F]" />
                {editMode ? 'Edit Lead' : viewInquiry?.school_name}
                {!editMode && ['new', 'meeting_done'].includes(viewInquiry?.status) && (
                  <button
                    type="button"
                    onClick={() => setAiInsightsSchool(viewInquiry)}
                    className="ml-2 text-xs px-2.5 py-1 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white flex items-center gap-1 font-medium shadow-sm"
                  >
                    <Sparkles className="w-3 h-3" />
                    AI Insights
                  </button>
                )}
              </div>
              {!editMode && (
                <Button variant="outline" size="sm" onClick={() => {
                  setEditMode(true);
                  setEditData({
                    school_name: viewInquiry?.school_name || '',
                    contact_name: viewInquiry?.contact_name || '',
                    phone: viewInquiry?.phone || '',
                    email: viewInquiry?.email || '',
                    meeting_date: viewInquiry?.meeting_date || '',
                    meeting_time: viewInquiry?.meeting_time || '',
                    notes: viewInquiry?.notes || '',
                    school_contacts: buildEditableContacts(viewInquiry, [
                      viewInquiry?.onboarding_data?.school_contacts,
                      viewInquiry?.school_contacts,
                    ]),
                  });
                }}>
                  <Edit className="w-4 h-4 mr-1" /> Edit
                </Button>
              )}
            </DialogTitle>
          </DialogHeader>
          {viewInquiry && (
            <div className="space-y-4">
              {editMode ? (
                /* Edit Mode */
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">School Name</label>
                    <Input
                      value={editData.school_name}
                      onChange={(e) => setEditData({...editData, school_name: e.target.value})}
                      placeholder="School name"
                    />
                  </div>
                  <SchoolContactsEditor
                    contacts={editData.school_contacts}
                    onChange={(nextContacts) => setEditData(prev => ({ ...prev, school_contacts: nextContacts }))}
                    testidPrefix="quick-edit-contact"
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Meeting Date</label>
                      <Input
                        type="date"
                        value={editData.meeting_date}
                        onChange={(e) => setEditData({...editData, meeting_date: e.target.value})}
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Meeting Time</label>
                      <select
                        value={editData.meeting_time}
                        onChange={(e) => setEditData({...editData, meeting_time: e.target.value})}
                        className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                      >
                        <option value="">Select time</option>
                        {TIME_SLOTS.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Notes</label>
                    <Textarea
                      value={editData.notes}
                      onChange={(e) => setEditData({...editData, notes: e.target.value})}
                      placeholder="Internal notes..."
                      className="min-h-[80px]"
                    />
                  </div>
                  <div className="flex gap-3 pt-2">
                    <Button variant="outline" onClick={() => setEditMode(false)} className="flex-1">Cancel</Button>
                    <Button onClick={handleSaveEdit} className="flex-1 bg-[#1E3A5F] hover:bg-[#152c4a]">
                      <Save className="w-4 h-4 mr-1" /> Save Changes
                    </Button>
                  </div>
                </div>
              ) : (
                /* View Mode */
                <>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Contact Person</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <User className="w-4 h-4" /> {viewInquiry.contact_name}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Phone</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <Phone className="w-4 h-4" /> {viewInquiry.phone}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Email</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <Mail className="w-4 h-4" /> {viewInquiry.email || 'N/A'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Location</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <MapPin className="w-4 h-4" /> {viewInquiry.location || 'N/A'}
                      </p>
                    </div>
                    {viewInquiry.address && (
                      <div className="bg-slate-50 rounded-lg p-3 col-span-2" data-testid="school-details-address">
                        <p className="text-xs text-slate-500 mb-1">School Address</p>
                        <p className="font-medium text-[#1E3A5F] flex items-start gap-1 whitespace-pre-wrap">
                          <MapPin className="w-4 h-4 mt-0.5 shrink-0" /> {viewInquiry.address}
                        </p>
                      </div>
                    )}
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Board</p>
                      <p className="font-medium text-[#1E3A5F]">{viewInquiry.board || 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">School Size</p>
                      <p className="font-medium text-[#1E3A5F]">{viewInquiry.school_size || 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Fee Range</p>
                      <p className="font-medium text-[#1E3A5F]">{viewInquiry.fee_range || 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Meeting Type</p>
                      <p className={`font-medium flex items-center gap-1 ${viewInquiry.meeting_type === 'online' ? 'text-green-600' : 'text-orange-600'}`}>
                        {viewInquiry.meeting_type === 'online' ? <Video className="w-4 h-4" /> : <Users className="w-4 h-4" />}
                        {viewInquiry.meeting_type === 'online' ? 'Online Meeting' : 'Offline Meeting'}
                      </p>
                    </div>
                    {viewInquiry.book_samples_given && (
                      <div className="bg-slate-50 rounded-lg p-3">
                        <p className="text-xs text-slate-500 mb-1">Book Samples Given</p>
                        <p className="font-medium text-[#1E3A5F]">
                          {viewInquiry.book_samples_given === 'yes'
                            ? `Yes (${viewInquiry.book_samples_qty || 1})`
                            : 'No'}
                        </p>
                      </div>
                    )}
                    {viewInquiry.sample_requests?.length > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 col-span-2" data-testid="school-view-sample-requests">
                        <div className="flex items-center justify-between mb-1.5">
                          <p className="text-xs font-semibold text-amber-800">Vendor Panel Sample Requests ({viewInquiry.sample_requests.length})</p>
                          <button
                            type="button"
                            onClick={() => openSendSampleModal(viewInquiry)}
                            className="text-xs text-amber-800 underline hover:text-amber-900 font-medium"
                          >
                            + Send Another Sample
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {viewInquiry.sample_requests.map((sr, i) => (
                            <div key={sr.id || i} className="text-xs bg-white/80 rounded p-2 border border-amber-100 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-slate-800">{sr.po_number || 'Sample Request'}</span>
                                <span className="text-slate-600 ml-2">Qty: {sr.quantity || 1} · Ph: {sr.contact_number}</span>
                                <p className="text-[11px] text-slate-500 truncate max-w-sm">{sr.delivery_address}</p>
                              </div>
                              {sr.tracking_url && (
                                <a
                                  href={sr.tracking_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-indigo-600 hover:underline inline-flex items-center gap-1 shrink-0 font-medium"
                                >
                                  Track <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {viewInquiry.programs_interested?.length > 0 && (
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-2">Programs Interested</p>
                      <div className="flex flex-wrap gap-1">
                        {viewInquiry.programs_interested.map((p, idx) => (
                          <span key={idx} className="px-2 py-1 bg-[#1E3A5F]/10 rounded text-xs text-[#1E3A5F] capitalize font-medium">
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Selected Offerings */}
                  {viewInquiry.selected_offerings?.length > 0 && (
                    <div className="bg-purple-50 rounded-lg p-3">
                      <p className="text-xs text-purple-600 font-medium mb-2">Selected Offerings ({viewInquiry.selected_offerings.length})</p>
                      <div className="flex flex-wrap gap-1">
                        {viewInquiry.selected_offerings.map((offeringId, idx) => (
                          <span key={idx} className="px-2 py-1 bg-purple-100 rounded text-xs text-purple-700 font-medium">
                            {resolveOfferingTitle(offeringId, offerings, SCHOOL_CRM_OFFERINGS)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Support Needed (from SchoolFunnel) */}
                  {viewInquiry.support_needed?.length > 0 && (
                    <div className="bg-green-50 rounded-lg p-3">
                      <p className="text-xs text-green-600 font-medium mb-2">Website Offerings / Support Needed ({viewInquiry.support_needed.length})</p>
                      <div className="flex flex-wrap gap-1">
                        {viewInquiry.support_needed.map((supportId, idx) => (
                          <span key={idx} className="px-2 py-1 bg-green-100 rounded text-xs text-green-700 font-medium">
                            {resolveOfferingTitle(supportId, offerings, SCHOOL_CRM_OFFERINGS)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Offering Requests History & Sibling Stages */}
                  {(() => {
                    const { otherStageSiblings } = getSiblingGroups(viewInquiry, inquiries);
                    const reqs = viewInquiry.offering_requests || [];
                    if (reqs.length === 0 && otherStageSiblings.length === 0) return null;
                    return (
                      <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3 space-y-2.5" data-testid="view-inquiry-offering-tracker">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-indigo-900">School Offerings &amp; Stage Activity</p>
                          <button
                            type="button"
                            onClick={() => { const cur = viewInquiry; setViewInquiry(null); openAddNewOfferingModal(cur); }}
                            className="text-xs px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-600 text-white font-medium"
                          >
                            + Add / Manage Offerings
                          </button>
                        </div>
                        {otherStageSiblings.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-medium text-indigo-700">Other Stages for This School:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {otherStageSiblings.map((sib) => {
                                const meta = SCHOOL_STAGE_META[sib.status] || { label: sib.status, tab: sib.status };
                                const labels = getCombinedInquiryOfferings(sib, offerings, SCHOOL_CRM_OFFERINGS).filter((x) => x.kind !== 'program').map((x) => x.label);
                                return (
                                  <button
                                    key={sib.id}
                                    type="button"
                                    onClick={() => {
                                      setViewInquiry(null);
                                      setActiveTab('leads');
                                      setActiveSection(meta.tab || sib.status);
                                      setSearchQuery(sib.school_name || viewInquiry.school_name || '');
                                    }}
                                    className="text-left px-2 py-1 rounded bg-white border border-indigo-200 hover:bg-indigo-100 text-[11px] text-indigo-900"
                                  >
                                    <strong>{meta.label}</strong>: {labels.join(', ') || 'No offering listed'} →
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {reqs.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[11px] font-medium text-indigo-700">Offering Request Timeline ({reqs.length}):</p>
                            {reqs.map((r, rIdx) => {
                              const labels = [...(r.offerings || []), ...(r.support_needed || [])].map((id) => resolveOfferingTitle(id, offerings, SCHOOL_CRM_OFFERINGS));
                              return (
                                <div key={r.id || rIdx} className="bg-white rounded p-2 border border-indigo-100 text-xs">
                                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                                    <span>#{rIdx + 1} · {r.source || 'website'}</span>
                                    <span>{r.requested_at ? format(new Date(r.requested_at), 'dd MMM yyyy · h:mm a') : '—'}</span>
                                  </div>
                                  <div className="font-medium text-slate-800 mt-0.5">{labels.join(', ') || (r.programs_interested || []).join(', ') || 'Inquiry'}</div>
                                  {r.notes && <div className="text-[11px] text-slate-500 mt-0.5">{r.notes}</div>}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {viewInquiry.meeting_date && (
                    <div className="bg-blue-50 rounded-lg p-3">
                      <p className="text-xs text-blue-500 mb-1">Meeting Scheduled</p>
                      <p className="font-medium text-blue-700 flex items-center gap-1">
                        <Calendar className="w-4 h-4" /> 
                        {viewInquiry.meeting_date} {viewInquiry.meeting_time && `at ${viewInquiry.meeting_time}`}
                      </p>
                    </div>
                  )}

                  {(viewInquiry.conversion_amount || viewInquiry.onboarding_data?.total_amount) && (
                    <div className="bg-green-50 rounded-lg p-3">
                      <p className="text-xs text-green-500 mb-1">Conversion Details</p>
                      <p className="font-medium text-green-700">
                        Deal Amount: ₹{Number(viewInquiry.conversion_amount || viewInquiry.onboarding_data?.total_amount).toLocaleString()}
                      </p>
                    </div>
                  )}

                  {/* Onboarding Details - Show for converted/active/renewed */}
                  {viewInquiry.onboarding_data && ['converted', 'active', 'renewed'].includes(viewInquiry.status) && (
                    <div className={`${viewInquiry.status === 'renewed' ? 'bg-emerald-50' : 'bg-purple-50'} rounded-lg p-4 space-y-3`}>
                      <p className={`text-sm font-semibold ${viewInquiry.status === 'renewed' ? 'text-emerald-800 border-emerald-200' : 'text-purple-800 border-purple-200'} border-b pb-2`}>
                        {viewInquiry.status === 'renewed' ? 'Renewal Details' : 'Onboarding Details'}
                      </p>
                      
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        {viewInquiry.onboarding_data.model && (
                          <div>
                            <p className="text-xs text-purple-600">Partnership Model</p>
                            <p className="font-medium text-purple-800 capitalize">{normalizeModelDisplay(viewInquiry.onboarding_data.model)}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.kit_type && (
                          <div>
                            <p className="text-xs text-purple-600">Kit Type</p>
                            <p className="font-medium text-purple-800 capitalize">{viewInquiry.onboarding_data.kit_type.replace(/_/g, ' ')}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.book_type && (
                          <div>
                            <p className="text-xs text-purple-600">Book Type</p>
                            <p className="font-medium text-purple-800 capitalize">{viewInquiry.onboarding_data.book_type.replace(/_/g, ' ')}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.training_type && (
                          <div>
                            <p className="text-xs text-purple-600">Training Type</p>
                            <p className="font-medium text-purple-800 capitalize">
                              {['student_training', 'oll_teacher_training'].includes(viewInquiry.onboarding_data.training_type)
                                ? 'OLL Teacher Training'
                                : viewInquiry.onboarding_data.training_type.replace(/_/g, ' ')}
                            </p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.total_students > 0 && (
                          <div>
                            <p className="text-xs text-purple-600">Total Students</p>
                            <p className="font-medium text-purple-800">{viewInquiry.onboarding_data.total_students}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.total_amount > 0 && (
                          <div>
                            <p className="text-xs text-purple-600">Total Amount</p>
                            <p className="font-medium text-purple-800">₹{viewInquiry.onboarding_data.total_amount?.toLocaleString()}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.payment_mode && (
                          <div>
                            <p className="text-xs text-purple-600">Payment Mode</p>
                            <p className="font-medium text-purple-800 capitalize">{viewInquiry.onboarding_data.payment_mode.replace(/_/g, ' ')}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.payment_method && viewInquiry.onboarding_data.payment_mode !== 'online' && (
                          <div>
                            <p className="text-xs text-purple-600">Payment Method</p>
                            <p className="font-medium text-purple-800 capitalize">{viewInquiry.onboarding_data.payment_method}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.payment_mode === 'online' && viewInquiry.onboarding_data.payment_method === 'student' && (
                          <div className="col-span-2">
                            <p className="text-xs text-purple-600 mb-1">Student Payment Links</p>
                            <div className="flex flex-col gap-1">
                              <a 
                                href={`/school-pay/${viewInquiry.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-sm text-green-700 bg-green-100 px-2 py-1 rounded inline-flex items-center gap-1 hover:bg-green-200 transition-colors w-fit"
                              >
                                <CreditCard className="w-3 h-3" />
                                Fee Payment Page
                              </a>
                              <a 
                                href={`/admin/school-payments/${viewInquiry.id}`}
                                className="text-sm text-blue-700 bg-blue-100 px-2 py-1 rounded inline-flex items-center gap-1 hover:bg-blue-200 transition-colors w-fit"
                              >
                                <BarChart3 className="w-3 h-3" />
                                Payment Tracker
                              </a>
                            </div>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.contract_start && (
                          <div>
                            <p className="text-xs text-purple-600">Contract Start</p>
                            <p className="font-medium text-purple-800">{viewInquiry.onboarding_data.contract_start}</p>
                          </div>
                        )}
                        {viewInquiry.onboarding_data.contract_end && (
                          <div>
                            <p className="text-xs text-purple-600">Contract End</p>
                            <p className="font-medium text-purple-800">{viewInquiry.onboarding_data.contract_end}</p>
                          </div>
                        )}
                      </div>

                      {/* Grade-wise Pricing */}
                      {viewInquiry.onboarding_data.grade_pricing?.length > 0 && (
                        <div className="border-t border-purple-200 pt-3">
                          <p className="text-xs text-purple-600 mb-2">Grade-wise Pricing</p>
                          <div className="space-y-1">
                            {viewInquiry.onboarding_data.grade_pricing.map((gp, idx) => (
                              <div key={idx} className="flex justify-between text-sm text-purple-800 bg-white/50 px-2 py-1 rounded">
                                <span>Grade {gp.grade}: {gp.students} students</span>
                                <span className="font-medium">₹{gp.price_per_student}/student</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* School Contacts */}
                      {((viewInquiry.school_contacts?.length > 0 ? viewInquiry.school_contacts : viewInquiry.onboarding_data?.school_contacts) || []).length > 0 && (
                        <div className="border-t border-purple-200 pt-3">
                          <p className="text-xs text-purple-600 mb-2">School Team Contacts</p>
                          <div className="space-y-1">
                            {(viewInquiry.school_contacts?.length > 0 ? viewInquiry.school_contacts : viewInquiry.onboarding_data?.school_contacts).map((c, idx) => (
                              <div key={idx} className="text-sm text-purple-800 bg-white/50 px-2 py-1 rounded flex items-center gap-2 flex-wrap">
                                {c.is_primary && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">Primary</span>}
                                <span className="font-medium">{c.name}</span>
                                {c.role && <span className="text-purple-600">({c.role})</span>}
                                <span>{c.phone_number || c.phone}</span>
                                {c.email && <span className="text-purple-500">{c.email}</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* MOU Document */}
                      {viewInquiry.onboarding_data.mou_url && (
                        <div className="border-t border-purple-200 pt-3">
                          <p className="text-xs text-purple-600 mb-2">MOU Document</p>
                          <div className="flex items-center gap-2">
                            <a 
                              href={getProxyUrl(viewInquiry.onboarding_data.mou_url, { name: `MOU_${viewInquiry.school_name?.replace(/\s+/g, '_') || 'School'}.pdf` })} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800 bg-white/50 px-3 py-2 rounded border border-blue-200"
                            >
                              <Eye className="w-4 h-4" />
                              View MOU
                            </a>
                            <button 
                              onClick={() => downloadFile(viewInquiry.onboarding_data.mou_url, `MOU_${viewInquiry.school_name?.replace(/\s+/g, '_') || 'School'}.pdf`)}
                              className="inline-flex items-center gap-2 text-sm text-green-600 hover:text-green-800 bg-white/50 px-3 py-2 rounded border border-green-200"
                            >
                              <Download className="w-4 h-4" />
                              Download MOU
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Tracking Link */}
                      {viewInquiry.onboarding_workflow?.tracking_token && (
                        <div className="border-t border-purple-200 pt-3">
                          <p className="text-xs text-purple-600 mb-2">Public Tracking Link</p>
                          <button
                            onClick={() => {
                              const url = `${window.location.origin}/track/${viewInquiry.onboarding_workflow.tracking_token}`;
                              navigator.clipboard.writeText(url);
                              toast.success('Tracking link copied!');
                            }}
                            className="text-sm text-purple-600 hover:text-purple-800 flex items-center gap-2 bg-white/50 px-3 py-2 rounded"
                          >
                            <Gift className="w-4 h-4" />
                            Copy Tracking Link
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Unified Notes & Comments Section */}
                  <div className="border-t pt-4">
                    <h4 className="font-semibold text-[#1E3A5F] mb-3 flex items-center gap-2">
                      <MessageSquare className="w-4 h-4" />
                      Notes & Comments ({viewInquiry.comments?.length || 0})
                    </h4>

                    {viewInquiry.notes && (
                      <div className="bg-amber-50 rounded-lg p-3 mb-3">
                        <p className="text-xs text-amber-600 font-medium mb-1">Notes</p>
                        <p className="text-sm text-amber-900 whitespace-pre-line">{viewInquiry.notes}</p>
                      </div>
                    )}
                    
                    {viewInquiry.comments?.length > 0 && (
                      <div className="space-y-2 max-h-[150px] overflow-y-auto mb-3">
                        {viewInquiry.comments.map((comment, idx) => (
                          <div key={idx} className="bg-slate-50 rounded-lg p-3">
                            <p className="text-sm text-slate-700">{comment.text}</p>
                            <div className="flex items-center gap-2 mt-2 text-xs text-slate-500">
                              <User className="w-3 h-3" />
                              <span>{comment.author}</span>
                              <span>•</span>
                              <span>{comment.created_at ? new Date(comment.created_at).toLocaleString() : '-'}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add Note / Comment */}
                    <div className="flex gap-2">
                      <Input
                        value={viewComment}
                        onChange={(e) => setViewComment(e.target.value)}
                        placeholder="Add a note or comment..."
                        className="flex-1"
                        onKeyDown={(e) => e.key === 'Enter' && handleAddViewComment()}
                      />
                      <Button onClick={handleAddViewComment} size="sm" className="bg-[#1E3A5F]">
                        <Send className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>

                  {/* School History Section */}
                  <div className="border-t pt-4">
                    <button
                      onClick={() => setShowHistoryTab(!showHistoryTab)}
                      className="w-full flex items-center justify-between text-left font-semibold text-[#1E3A5F] mb-3"
                      data-testid="school-history-toggle"
                    >
                      <div className="flex items-center gap-2">
                        <History className="w-4 h-4" />
                        Activity History ({schoolHistory.length})
                      </div>
                      {showHistoryTab ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                    
                    {showHistoryTab && (
                      <div className="space-y-2 max-h-[250px] overflow-y-auto" data-testid="school-history-timeline">
                        {loadingHistory ? (
                          <LoadingSpinner text="Loading history..." size="sm" />
                        ) : schoolHistory.length === 0 ? (
                          <p className="text-sm text-slate-500 text-center py-4">No history available</p>
                        ) : (
                          schoolHistory.map((item, idx) => (
                            <div key={idx} className={`p-3 rounded-lg text-sm ${
                              item.type === 'created' ? 'bg-blue-50 border-l-4 border-blue-400' :
                              item.type === 'status_change' ? 'bg-amber-50 border-l-4 border-amber-400' :
                              item.type === 'meeting_scheduled' ? 'bg-purple-50 border-l-4 border-purple-400' :
                              item.type === 'followup' ? 'bg-orange-50 border-l-4 border-orange-400' :
                              item.type === 'converted' ? 'bg-green-50 border-l-4 border-green-500' :
                              item.type === 'onboarding_step' ? 'bg-teal-50 border-l-4 border-teal-400' :
                              item.type === 'ticket' ? 'bg-red-50 border-l-4 border-red-400' :
                              item.type === 'note' ? 'bg-slate-50 border-l-4 border-slate-300' :
                              'bg-slate-50 border-l-4 border-slate-300'
                            }`}>
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5">
                                  {item.type === 'created' && <Plus className="w-4 h-4 text-blue-500" />}
                                  {item.type === 'status_change' && <RefreshCw className="w-4 h-4 text-amber-500" />}
                                  {item.type === 'meeting_scheduled' && <Calendar className="w-4 h-4 text-purple-500" />}
                                  {item.type === 'followup' && <Clock className="w-4 h-4 text-orange-500" />}
                                  {item.type === 'converted' && <CheckCircle className="w-4 h-4 text-green-500" />}
                                  {item.type === 'onboarding_step' && <FileCheck className="w-4 h-4 text-teal-500" />}
                                  {item.type === 'ticket' && <Ticket className="w-4 h-4 text-red-500" />}
                                  {item.type === 'note' && <FileText className="w-4 h-4 text-slate-500" />}
                                </span>
                                <div className="flex-1">
                                  <p className="text-slate-700">{item.description}</p>
                                  {/* Show added by name for tickets */}
                                  {item.type === 'ticket' && item.details?.raised_by_name && (
                                    <p className="text-xs text-slate-500 mt-0.5">
                                      Added by: <span className="font-medium">{item.details.raised_by_name}</span>
                                      {item.details.user_type && (
                                        <span className="ml-2 px-1.5 py-0.5 bg-slate-200 rounded text-xs capitalize">{item.details.user_type}</span>
                                      )}
                                    </p>
                                  )}
                                  <p className="text-xs text-slate-400 mt-1">
                                    {item.date ? new Date(item.date).toLocaleString() : 'No date'}
                                  </p>
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-4 border-t">
                    <p className="text-xs text-slate-400">
                      Status: <span className="font-medium text-[#1E3A5F] capitalize">{viewInquiry.status?.replace('_', ' ')}</span>
                      {viewInquiry.assigned_to && (
                        <span className="ml-2">| Assigned: {getAssignedUserName(viewInquiry.assigned_to)}</span>
                      )}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reschedule Meeting Modal */}
      <Dialog open={!!showRescheduleModal} onOpenChange={() => setShowRescheduleModal(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {showRescheduleModal?.meeting_date ? 'Reschedule Meeting' : 'Schedule Meeting'} — {showRescheduleModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Meeting Type Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Type</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`flex-1 p-3 rounded-lg border-2 flex items-center justify-center gap-2 font-medium transition-all ${
                    rescheduleData.meeting_type === 'offline' 
                      ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  onClick={() => setRescheduleData({...rescheduleData, meeting_type: 'offline'})}
                >
                  <Users className="w-4 h-4" />
                  Offline
                </button>
                <button
                  type="button"
                  className={`flex-1 p-3 rounded-lg border-2 flex items-center justify-center gap-2 font-medium transition-all ${
                    rescheduleData.meeting_type === 'online' 
                      ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  onClick={() => setRescheduleData({...rescheduleData, meeting_type: 'online'})}
                >
                  <Video className="w-4 h-4" />
                  Online
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select New Date</label>
              <div className="flex justify-center">
                <CalendarComponent
                  mode="single"
                  selected={rescheduleData.date}
                  onSelect={(date) => setRescheduleData({...rescheduleData, date})}
                  disabled={(date) => date < startOfDay(new Date()) || date > addDays(new Date(), 30) || date.getDay() === 0}
                  className="rounded-xl border border-slate-200"
                />
              </div>
            </div>
            
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Time</label>
              <div className="grid grid-cols-4 gap-2">
                {TIME_SLOTS.map(time => (
                  <button
                    key={time}
                    type="button"
                    className={`p-2 rounded-lg border text-sm font-medium transition-all ${
                      rescheduleData.time === time 
                        ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                    onClick={() => setRescheduleData({...rescheduleData, time})}
                  >
                    {time}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                {showRescheduleModal?.meeting_date ? 'Reason for Rescheduling' : 'Notes (optional)'}
              </label>
              <Textarea
                placeholder={showRescheduleModal?.meeting_date ? 'Enter reason...' : 'Any notes about this meeting...'}
                value={rescheduleData.reason}
                onChange={(e) => setRescheduleData({...rescheduleData, reason: e.target.value})}
                className="min-h-[80px]"
              />
            </div>

            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowRescheduleModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleReschedule} className="btn-primary flex-1">
                {showRescheduleModal?.meeting_date ? 'Reschedule Meeting' : 'Schedule Meeting'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Meeting Done Modal */}
      <Dialog open={!!showMeetingDoneModal} onOpenChange={() => setShowMeetingDoneModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              Meeting Completed - {showMeetingDoneModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Meeting Notes/Minutes */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Notes / Minutes *</label>
              <Textarea
                placeholder="Enter key discussion points, outcomes, and action items..."
                value={meetingDoneData.notes}
                onChange={(e) => setMeetingDoneData({...meetingDoneData, notes: e.target.value})}
                className="min-h-[120px]"
                data-testid="meeting-notes"
              />
            </div>

            {/* Quoted Price */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Quoted Price (₹)</label>
              <Input
                type="number"
                placeholder="Enter quoted price discussed in meeting"
                value={meetingDoneData.quoted_price}
                onChange={(e) => setMeetingDoneData({...meetingDoneData, quoted_price: e.target.value})}
                data-testid="meeting-quoted-price"
              />
              {showMeetingDoneModal?.quoted_price && (
                <p className="text-xs text-slate-500 mt-1">Previous: ₹{Number(showMeetingDoneModal.quoted_price).toLocaleString()}</p>
              )}
            </div>

            {/* Follow-up Type Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-3">Schedule Follow-up</label>
              <div className="grid grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setMeetingDoneData({...meetingDoneData, followup_type: '', followup_date: null, followup_time: ''})}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    !meetingDoneData.followup_type 
                      ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F]' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <span className="block text-sm font-medium">No Follow-up</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMeetingDoneData({...meetingDoneData, followup_type: 'message'})}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    meetingDoneData.followup_type === 'message' 
                      ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F]' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <MessageSquare className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">Message</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMeetingDoneData({...meetingDoneData, followup_type: 'meeting'})}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    meetingDoneData.followup_type === 'meeting' 
                      ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F]' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Calendar className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">Meeting</span>
                </button>
              </div>
            </div>

            {/* Followup Date & Time (shown when followup type is selected) */}
            {meetingDoneData.followup_type && (
              <div className="space-y-4 p-4 bg-blue-50 rounded-lg border border-blue-100">
                <p className="text-sm font-medium text-blue-800">
                  {meetingDoneData.followup_type === 'meeting' ? 'Follow-up Meeting Details' : 'Follow-up Message Schedule'}
                </p>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Select Date</label>
                  <div className="flex justify-center">
                    <CalendarComponent
                      mode="single"
                      selected={meetingDoneData.followup_date}
                      onSelect={(date) => setMeetingDoneData({...meetingDoneData, followup_date: date})}
                      disabled={(date) => date < startOfDay(new Date()) || date > addDays(new Date(), 60) || date.getDay() === 0}
                      className="rounded-xl border border-slate-200 bg-white"
                    />
                  </div>
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Select Time</label>
                  <div className="grid grid-cols-4 gap-2">
                    {TIME_SLOTS.map(time => (
                      <button
                        key={time}
                        type="button"
                        className={`p-2 rounded-lg border text-sm font-medium transition-all ${
                          meetingDoneData.followup_time === time 
                            ? 'border-blue-500 bg-blue-100 text-blue-700' 
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                        onClick={() => setMeetingDoneData({...meetingDoneData, followup_time: time})}
                      >
                        {time}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Send followup email option */}
            <div className="flex items-center gap-3 px-3 py-2.5 bg-blue-50 rounded-lg border border-blue-100">
              <input
                type="checkbox"
                id="sendFollowupEmail"
                checked={meetingDoneData.sendFollowupEmail}
                onChange={e => setMeetingDoneData({...meetingDoneData, sendFollowupEmail: e.target.checked})}
                className="w-4 h-4 rounded accent-[#1E3A5F] cursor-pointer shrink-0"
                data-testid="send-followup-email-checkbox"
              />
              <label htmlFor="sendFollowupEmail" className="text-sm text-blue-800 cursor-pointer select-none">
                <span className="font-medium">Send meeting followup email to school</span>
                <span className="text-blue-600 text-xs block">Sends a thank-you email with meeting notes to the school contact</span>
              </label>
            </div>

            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowMeetingDoneModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={submitMeetingDone} className="btn-primary flex-1" data-testid="submit-meeting-done">
                {meetingDoneData.followup_type === 'meeting' 
                  ? 'Complete & Schedule Meeting' 
                  : meetingDoneData.followup_type === 'message'
                    ? 'Complete & Schedule Message'
                    : 'Mark as Done'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Documents Modal */}
      <Dialog open={!!showDocumentsModal} onOpenChange={() => setShowDocumentsModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Paperclip className="w-5 h-5 text-cyan-600" />
              Documents - {showDocumentsModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Document Type Selection & Upload */}
            <div className="bg-slate-50 rounded-lg p-4">
              <p className="text-sm font-medium text-slate-700 mb-3">Upload New Document</p>
              <div className="grid grid-cols-2 gap-2">
                {['Proposal', 'MOU', 'Brochure', 'Invoice', 'Parent Circular', 'Quote', 'Contract', 'Other'].map((docType) => (
                  <label key={docType} className="relative cursor-pointer">
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleDocumentUpload(file, docType);
                        e.target.value = '';
                      }}
                      disabled={uploadingDoc}
                    />
                    <div className={`p-3 rounded-lg border text-center transition-all ${
                      uploadingDoc ? 'opacity-50 cursor-not-allowed' : 'hover:border-cyan-400 hover:bg-cyan-50'
                    } border-slate-200`}>
                      <Upload className="w-4 h-4 mx-auto mb-1 text-slate-500" />
                      <span className="text-xs font-medium text-slate-600">{docType}</span>
                    </div>
                  </label>
                ))}
              </div>
              {uploadingDoc && (
                <p className="text-sm text-cyan-600 mt-2 text-center">Uploading...</p>
              )}
            </div>

            {/* Existing Documents */}
            <div>
              <p className="text-sm font-medium text-slate-700 mb-3">Uploaded Documents ({showDocumentsModal?.documents?.length || 0})</p>
              {showDocumentsModal?.documents?.length > 0 ? (
                <div className="space-y-2">
                  {showDocumentsModal.documents.map((doc, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-lg">
                      <div className="flex items-center gap-3">
                        <FileText className="w-5 h-5 text-cyan-600" />
                        <div>
                          <p className="text-sm font-medium text-slate-800">{doc.type}</p>
                          <p className="text-xs text-slate-500 truncate max-w-[200px]">{doc.name}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={getProxyUrl(doc.url, { name: doc.name })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-cyan-100 text-cyan-700 rounded hover:bg-cyan-200"
                        >
                          View
                        </a>
                        <button
                          onClick={() => downloadFile(doc.url, `${doc.type}_${showDocumentsModal?.school_name?.replace(/\s+/g, '_') || 'School'}.pdf`)}
                          className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded hover:bg-green-200"
                        >
                          Download
                        </button>
                        <button
                          onClick={() => deleteDocument(idx)}
                          disabled={deletingDocIdx !== null}
                          className="text-xs px-2 py-1 bg-red-100 text-red-600 rounded hover:bg-red-200 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {deletingDocIdx === idx ? 'Removing...' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400 text-center py-4">No documents uploaded yet</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Lead Details Modal */}
      <Dialog open={!!showEditLeadModal} onOpenChange={() => setShowEditLeadModal(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit className="w-5 h-5 text-amber-600" />
              Edit Proposal - {showEditLeadModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-6">
            {/* Existing School Lead Snapshot */}
            {showEditLeadModal && (
              <div className="rounded-lg bg-blue-50/80 border border-blue-200 p-3 text-xs text-slate-700 grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="edit-proposal-school-summary">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold block">Location / Board</span>
                  <span className="font-medium text-slate-900">
                    {[showEditLeadModal.location || showEditLeadModal.address, showEditLeadModal.board].filter(Boolean).join(' · ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold block">Primary Contact</span>
                  <span className="font-medium text-slate-900 truncate block">
                    {showEditLeadModal.contact_name || showEditLeadModal.school_contacts?.[0]?.name || '—'}
                    {(showEditLeadModal.phone || showEditLeadModal.school_contacts?.[0]?.phone) ? ` · ${showEditLeadModal.phone || showEditLeadModal.school_contacts?.[0]?.phone}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold block">Quoted / Students</span>
                  <span className="font-medium text-slate-900">
                    {showEditLeadModal.quoted_price ? `₹${Number(showEditLeadModal.quoted_price).toLocaleString('en-IN')}` : '—'}
                    {(showEditLeadModal.student_count || showEditLeadModal.school_size) ? ` · ${showEditLeadModal.student_count || showEditLeadModal.school_size} stds` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold block">Status / Source</span>
                  <span className="font-medium text-slate-900 capitalize">
                    {(showEditLeadModal.status || 'new').replace(/_/g, ' ')}
                    {showEditLeadModal.source ? ` · ${showEditLeadModal.source.replace(/_/g, ' ')}` : ''}
                  </span>
                </div>
              </div>
            )}

            {/* Program Details Section */}
            <div className="bg-slate-50 rounded-lg p-4">
              <h3 className="text-sm font-semibold text-slate-800 mb-3 flex items-center gap-2">
                <Layers className="w-4 h-4" /> Program Details
              </h3>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Selected Offerings {(editLeadData.selected_offerings || []).length > 0 && (
                      <span className="text-[#1E3A5F] font-semibold">({editLeadData.selected_offerings.length} selected)</span>
                    )}
                  </label>
                  {(editLeadData.selected_offerings || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {editLeadData.selected_offerings.map((off) => (
                        <span
                          key={off}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-100 text-[#1E3A5F] text-xs font-medium"
                        >
                          {off}
                          <button
                            type="button"
                            onClick={() => {
                              const next = (editLeadData.selected_offerings || []).filter((x) => x !== off);
                              setEditLeadData((prev) => ({
                                ...prev,
                                selected_offerings: next,
                                offering: next[0] || '',
                              }));
                            }}
                            className="hover:text-red-600 ml-0.5"
                            title="Remove offering"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <OfferingsMultiSelector
                    selected={editLeadData.selected_offerings || []}
                    onChange={(nextList) => {
                      const clean = normalizeOfferingsList(nextList);
                      setEditLeadData((prev) => ({
                        ...prev,
                        selected_offerings: clean,
                        offering: clean[0] || '',
                      }));
                    }}
                    maxHeightClass="max-h-[210px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Training Type</label>
                  <select
                    value={editLeadData.training_type}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, training_type: e.target.value }))}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    <option value="teacher_training">Teacher Training</option>
                    <option value="student_training">OLL Teacher Training</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Grades From</label>
                  <select
                    value={editLeadData.grades_from}
                    onChange={(e) => setEditLeadData(prev => {
                      const from = e.target.value;
                      // Auto-populate the first empty Grade row so admins don't
                      // have to retype "Jr.KG-10" when they've already picked
                      // the from/to dropdowns above. Only touch a truly empty
                      // row so we don't clobber a hand-edited value.
                      const shorthand = gradeRangeShorthand(from, prev.grades_to);
                      const gp = [...(prev.grade_pricing || [])];
                      if (shorthand && gp.length > 0 && !gp[0].grade) {
                        gp[0] = { ...gp[0], grade: shorthand };
                      }
                      return { ...prev, grades_from: from, grade_pricing: gp };
                    })}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    {['Jr. Kg', 'Sr. Kg', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'].map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Grades To</label>
                  <select
                    value={editLeadData.grades_to}
                    onChange={(e) => setEditLeadData(prev => {
                      const to = e.target.value;
                      const shorthand = gradeRangeShorthand(prev.grades_from, to);
                      const gp = [...(prev.grade_pricing || [])];
                      if (shorthand && gp.length > 0 && !gp[0].grade) {
                        gp[0] = { ...gp[0], grade: shorthand };
                      }
                      return { ...prev, grades_to: to, grade_pricing: gp };
                    })}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    {['Jr. Kg', 'Sr. Kg', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'].map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Program Type</label>
                  <select
                    value={editLeadData.program_type}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, program_type: e.target.value }))}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    <option value="lab_setup">Lab Setup</option>
                    <option value="per_student">Per Student Kit</option>
                  </select>
                </div>
                {editLeadData.program_type === 'lab_setup' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Student Count (for Kit Ratio)
                        {editLeadData.student_count_label && (
                          <span className="ml-1.5 text-[10px] text-indigo-600 font-normal">
                            (tier: {editLeadData.student_count_label})
                          </span>
                        )}
                      </label>
                      <Input
                        type="number"
                        min="0"
                        placeholder="e.g. 120"
                        value={editLeadData.student_count ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEditLeadData(prev => {
                            const computed = calcKitsFromStudents(val, prev.kit_ratio);
                            return {
                              ...prev,
                              student_count: val,
                              lab_kit_count: computed !== '' ? computed : prev.lab_kit_count,
                            };
                          });
                        }}
                        className="h-9 text-sm"
                        data-testid="edit-lead-student-count"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Kit Ratio (Kit:Students)</label>
                      <select
                        value={editLeadData.kit_ratio}
                        onChange={(e) => {
                          const nextRatio = e.target.value;
                          setEditLeadData(prev => {
                            const computed = calcKitsFromStudents(prev.student_count, nextRatio);
                            return {
                              ...prev,
                              kit_ratio: nextRatio,
                              lab_kit_count: computed !== '' ? computed : prev.lab_kit_count,
                            };
                          });
                        }}
                        className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                        data-testid="edit-lead-kit-ratio"
                      >
                        {KIT_RATIO_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-slate-600 mb-1">No. of Lab Kits</label>
                      <Input
                        type="number"
                        min="1"
                        placeholder="e.g. 30"
                        value={editLeadData.lab_kit_count ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setEditLeadData(prev => ({
                            ...prev,
                            lab_kit_count: raw === '' ? '' : Math.max(0, parseInt(raw, 10) || 0),
                          }));
                        }}
                        className="h-9 text-sm"
                        data-testid="edit-lead-lab-kit-count"
                      />
                      {(parseInt(editLeadData.student_count, 10) || 0) > 0 && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          Recommended for {editLeadData.student_count} students @ {editLeadData.kit_ratio}:{' '}
                          <span className="font-semibold text-indigo-700">
                            {calcKitsFromStudents(editLeadData.student_count, editLeadData.kit_ratio)} kits
                          </span>
                          {(parseInt(editLeadData.lab_kit_count, 10) || 0) > 0 && (
                            <> · Effective ratio: 1:{Math.max(1, Math.round((parseInt(editLeadData.student_count, 10) || 0) / (parseInt(editLeadData.lab_kit_count, 10) || 1)))}</>
                          )}
                        </p>
                      )}
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Course Type</label>
                  <select
                    value={editLeadData.course_type}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, course_type: e.target.value }))}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    <option value="only_robotics">Only Robotics & AI</option>
                    <option value="robotics_coding_ai">Robotics, Coding & AI</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Model</label>
                  <select
                    value={normalizeEditModel(editLeadData.model)}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, model: e.target.value }))}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    <option value="in_timetable">In Timetable</option>
                    <option value="after_school">After School</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Book Type</label>
                  <select
                    value={editLeadData.book_type}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, book_type: e.target.value }))}
                    className="w-full h-9 text-sm border border-slate-200 rounded-lg px-3"
                  >
                    <option value="individual">Individual Books (per child)</option>
                    <option value="shared">Shared / No Books</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Fees Structure Section (like conversion popup) */}
            <div className="bg-green-50 rounded-lg p-4">
              <h3 className="text-sm font-semibold text-green-800 mb-3 flex items-center gap-2">
                <DollarSign className="w-4 h-4" /> Fees Structure
              </h3>
              
              {/* Pricing Type Selection */}
              <div className="mb-4 p-3 bg-amber-50 rounded-lg border border-amber-200">
                <label className="block text-sm font-medium text-amber-800 mb-2 flex items-center gap-2">
                  <DollarSign className="w-4 h-4" /> Pricing Type*
                </label>
                <div className="flex gap-6">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="pricing_type"
                      value="per_student"
                      checked={editLeadData.pricing_type === 'per_student'}
                      onChange={(e) => setEditLeadData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="text-sm text-slate-700">Per Student</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="pricing_type"
                      value="fixed"
                      checked={editLeadData.pricing_type === 'fixed'}
                      onChange={(e) => setEditLeadData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="text-sm text-slate-700">Fixed Price</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="pricing_type"
                      value="both"
                      checked={editLeadData.pricing_type === 'both'}
                      onChange={(e) => setEditLeadData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="text-sm text-slate-700">Both</span>
                  </label>
                </div>
              </div>
              
              {/* Fixed Price Input - shown for fixed or both */}
              {(editLeadData.pricing_type === 'fixed' || editLeadData.pricing_type === 'both') && (
                <div className="mb-4">
                  <label className="block text-xs font-medium text-green-700 mb-1">Fixed Price (₹/year)</label>
                  <Input
                    type="number"
                    value={editLeadData.fixed_price}
                    onChange={(e) => setEditLeadData(prev => ({ ...prev, fixed_price: e.target.value }))}
                    placeholder="Enter fixed total price"
                    className="h-9 text-sm"
                  />
                </div>
              )}

              {/* Minimum Students - only show for per_student or both */}
              {(editLeadData.pricing_type === 'per_student' || editLeadData.pricing_type === 'both') && (
                <div className="mb-4">
                  <label className="block text-xs font-medium text-green-700 mb-1">Minimum Students Required</label>
                  <Input
                    type="number"
                    min="0"
                    value={editLeadData.min_students ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setEditLeadData(prev => ({
                        ...prev,
                        min_students: raw === '' ? '' : Math.max(0, parseInt(raw, 10) || 0),
                      }));
                    }}
                    className="h-9 text-sm"
                  />
                </div>
              )}

              {/* Grade-wise Pricing Table - only show for per_student or both */}
              {(editLeadData.pricing_type === 'per_student' || editLeadData.pricing_type === 'both') && (
              <div className="bg-white rounded-lg border border-green-200 overflow-hidden">
                <div className="grid grid-cols-12 gap-2 p-2 bg-green-100 text-xs font-semibold text-green-800">
                  <div className="col-span-6">Grade (e.g. 1-5)</div>
                  <div className="col-span-5">Price/Student (₹)</div>
                  <div className="col-span-1"></div>
                </div>
                {editLeadData.grade_pricing.map((gp, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 p-2 border-t border-green-100 items-center">
                    <div className="col-span-6">
                      <Input
                        type="text"
                        placeholder="Grade (e.g. 1-5)"
                        value={gp.grade}
                        onChange={(e) => {
                          const newGrades = [...editLeadData.grade_pricing];
                          newGrades[idx] = { ...newGrades[idx], grade: e.target.value };
                          setEditLeadData(prev => ({ ...prev, grade_pricing: newGrades }));
                        }}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="col-span-5">
                      <Input
                        type="number"
                        placeholder="Price per student"
                        value={gp.price_per_student}
                        onChange={(e) => {
                          const newGrades = [...editLeadData.grade_pricing];
                          newGrades[idx] = { ...newGrades[idx], price_per_student: e.target.value };
                          setEditLeadData(prev => ({ ...prev, grade_pricing: newGrades }));
                        }}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="col-span-1 flex justify-center">
                      {editLeadData.grade_pricing.length > 1 && (
                        <button
                          onClick={() => {
                            const newGrades = editLeadData.grade_pricing.filter((_, i) => i !== idx);
                            setEditLeadData(prev => ({ ...prev, grade_pricing: newGrades }));
                          }}
                          className="text-red-500 hover:text-red-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                <div className="p-2 border-t border-green-100">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditLeadData(prev => ({
                      ...prev,
                      grade_pricing: [...prev.grade_pricing, { grade: '', price_per_student: '' }]
                    }))}
                    className="text-green-600 hover:text-green-700 text-xs"
                  >
                    <Plus className="w-3 h-3 mr-1" /> Add Grade
                  </Button>
                </div>
              </div>
              )}
            </div>

            {/* Add-on Product / Service Section */}
            <AdditionalServicesEditor
              services={editLeadData.additional_services}
              onChange={(rows) => setEditLeadData(prev => ({ ...prev, additional_services: rows }))}
              title="Add-on Product / Service"
              testidPrefix="edit-lead-addons"
            />

            {/* School Contacts (unified with Primary Contact selection) */}
            <SchoolContactsEditor
              contacts={editLeadData.school_contacts}
              onChange={(nextContacts) => setEditLeadData(prev => ({ ...prev, school_contacts: nextContacts }))}
              testidPrefix="edit-contact"
            />

            {/* Book Samples Given */}
            <BookSamplesField
              given={editLeadData.book_samples_given || ''}
              qty={editLeadData.book_samples_qty ?? ''}
              onChangeGiven={(val) => setEditLeadData(prev => ({ ...prev, book_samples_given: val }))}
              onChangeQty={(val) => setEditLeadData(prev => ({ ...prev, book_samples_qty: val }))}
              testidPrefix="edit-lead-book-samples"
            />

            {/* Notes Section */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Notes</label>
              <Textarea
                value={editLeadData.notes}
                onChange={(e) => setEditLeadData(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="Add any notes about this lead..."
                className="h-20"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex gap-3 pt-4 border-t flex-wrap">
              <Button
                variant="outline"
                onClick={() => handleSaveEditLead(false)}
                className="flex-1"
              >
                <Save className="w-4 h-4 mr-1" /> Save Details
              </Button>
              <Button
                onClick={async () => {
                  if (showEditLeadModal?.id) {
                    await autoSaveProposalData(showEditLeadModal.id, editLeadData);
                  }
                  const updatedSchool = showEditLeadModal
                    ? {
                        ...showEditLeadModal,
                        selected_offerings: normalizeOfferingsList(editLeadData.selected_offerings, editLeadData.offering),
                        notes: editLeadData.notes,
                        proposal_data: { ...editLeadData },
                      }
                    : showEditLeadModal;
                  openGenerateProposalModal(updatedSchool, { ...editLeadData });
                }}
                className="flex-1 bg-amber-500 hover:bg-amber-600 text-white"
                data-testid="edit-lead-generate-proposal-btn"
              >
                <FileText className="w-4 h-4 mr-1" /> Generate Proposal
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  // Auto-save proposal data before opening email modal
                  if (showEditLeadModal?.id) {
                    await autoSaveProposalData(showEditLeadModal.id, editLeadData);
                  }
                  setShowEmailModal(showEditLeadModal);
                  setEmailModalType('proposal');
                  setEmailModalToEmail(showEditLeadModal?.email || '');
                  setEmailModalCustomMsg('');
                }}
                className="flex-1 border-blue-500 text-blue-600 hover:bg-blue-50"
                data-testid="send-proposal-email-btn"
              >
                <Mail className="w-4 h-4 mr-1" /> Send Proposal Email
                {lastProposalPDF?.schoolId === showEditLeadModal?.id && (
                  <span className="ml-1 text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded">+ PDF</span>
                )}
              </Button>
              {!['converted', 'active', 'renewal_meeting', 'renewed'].includes(showEditLeadModal?.status) && (
                <Button
                  onClick={() => handleSaveEditLead(true)}
                  className="flex-1 bg-purple-500 hover:bg-purple-600 text-white"
                >
                  <CheckCircle2 className="w-4 h-4 mr-1" /> Save & Move to Meeting Done
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Lost Reason Modal */}
      <Dialog open={!!showLostReasonModal} onOpenChange={() => setShowLostReasonModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <X className="w-5 h-5 text-red-600" />
              Mark as {lostTargetStatus === 'lost_lead' ? 'Lost Lead' : 'Lost Customer'} - {showLostReasonModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Lost Type Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Mark as *</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLostTargetStatus('lost_lead')}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    lostTargetStatus === 'lost_lead' 
                      ? 'border-red-400 bg-red-50 text-red-700 ring-1 ring-red-400' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                  data-testid="lost-type-lead"
                >
                  <span className="block text-sm font-medium">Lost Lead</span>
                  <span className="block text-xs text-slate-500 mt-1">Before conversion</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLostTargetStatus('lost_customer')}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    lostTargetStatus === 'lost_customer' 
                      ? 'border-red-600 bg-red-50 text-red-700 ring-1 ring-red-600' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                  data-testid="lost-type-customer"
                >
                  <span className="block text-sm font-medium">Lost Customer</span>
                  <span className="block text-xs text-slate-500 mt-1">After conversion</span>
                </button>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Reason for Lost *</label>
              <select
                value={lostReason.startsWith('custom:') ? 'other' : lostReason}
                onChange={(e) => {
                  if (e.target.value === 'other') {
                    setLostReason('custom:');
                  } else {
                    setLostReason(e.target.value);
                  }
                }}
                className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white mb-2"
                data-testid="lost-reason-select"
              >
                <option value="">Select a reason...</option>
                <option value="Budget constraints">Budget constraints</option>
                <option value="Chose competitor">Chose competitor</option>
                <option value="Program not suitable">Program not suitable</option>
                <option value="Decision postponed">Decision postponed</option>
                <option value="No response">No response / Not reachable</option>
                <option value="Management change">Management change</option>
                {lostTargetStatus === 'lost_customer' && (
                  <>
                    <option value="Service dissatisfaction">Service dissatisfaction</option>
                    <option value="Contract not renewed">Contract not renewed</option>
                    <option value="School closed/merged">School closed/merged</option>
                  </>
                )}
                <option value="other">Other (specify)</option>
              </select>
              {lostReason.startsWith('custom:') && (
                <Textarea
                  placeholder="Please specify the reason..."
                  value={lostReason.replace('custom:', '')}
                  onChange={(e) => setLostReason('custom:' + e.target.value)}
                  className="min-h-[80px]"
                  data-testid="lost-reason-custom"
                />
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Lead Value (₹) <span className="text-slate-400 font-normal">— optional</span>
              </label>
              <input
                type="number"
                min="0"
                placeholder="e.g. 150000"
                value={lostLeadValue}
                onChange={(e) => setLostLeadValue(e.target.value)}
                className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white text-sm"
                data-testid="lost-lead-value"
              />
              <p className="text-xs text-slate-400 mt-1">This value will be included in lost pipeline reports.</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowLostReasonModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button 
                onClick={submitLostReason} 
                className="flex-1 bg-red-600 hover:bg-red-700"
                data-testid="lost-submit"
              >
                Mark as {lostTargetStatus === 'lost_lead' ? 'Lost Lead' : 'Lost Customer'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Renewal Meeting Modal */}
      <Dialog open={!!showRenewalMeetingModal} onOpenChange={() => setShowRenewalMeetingModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-teal-600" />
              Schedule Renewal Meeting - {showRenewalMeetingModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Meeting Type */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-3">Meeting Type</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setRenewalMeetingData({...renewalMeetingData, type: 'offline'})}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    renewalMeetingData.type === 'offline' 
                      ? 'border-teal-500 bg-teal-50 text-teal-700' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <MapPin className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">In-Person</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRenewalMeetingData({...renewalMeetingData, type: 'online'})}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    renewalMeetingData.type === 'online' 
                      ? 'border-teal-500 bg-teal-50 text-teal-700' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Video className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">Online</span>
                </button>
              </div>
            </div>

            {/* Date Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Date *</label>
              <div className="flex justify-center">
                <CalendarComponent
                  mode="single"
                  selected={renewalMeetingData.date}
                  onSelect={(date) => setRenewalMeetingData({...renewalMeetingData, date})}
                  disabled={(date) => date < startOfDay(new Date()) || date > addDays(new Date(), 60) || date.getDay() === 0}
                  className="rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>

            {/* Time Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Time *</label>
              <div className="grid grid-cols-4 gap-2">
                {TIME_SLOTS.map(time => (
                  <button
                    key={time}
                    type="button"
                    onClick={() => setRenewalMeetingData({...renewalMeetingData, time})}
                    className={`p-2 rounded-lg border text-sm font-medium transition-all ${
                      renewalMeetingData.time === time 
                        ? 'border-teal-500 bg-teal-50 text-teal-700' 
                        : 'border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {time}
                  </button>
                ))}
              </div>
            </div>

            {/* Meeting Link (Online) */}
            {renewalMeetingData.type === 'online' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Link *</label>
                <Input
                  type="url"
                  placeholder="Enter meeting link (Zoom, Google Meet, etc.)"
                  value={renewalMeetingData.link}
                  onChange={(e) => setRenewalMeetingData({...renewalMeetingData, link: e.target.value})}
                  data-testid="renewal-meeting-link"
                />
              </div>
            )}

            {/* Meeting Address (Offline) */}
            {renewalMeetingData.type === 'offline' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Address *</label>
                <Textarea
                  placeholder="Enter meeting location / address"
                  value={renewalMeetingData.address}
                  onChange={(e) => setRenewalMeetingData({...renewalMeetingData, address: e.target.value})}
                  className="min-h-[60px]"
                  data-testid="renewal-meeting-address"
                />
              </div>
            )}

            {/* Notes */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Notes (Optional)</label>
              <Textarea
                placeholder="Any additional notes for this meeting..."
                value={renewalMeetingData.notes}
                onChange={(e) => setRenewalMeetingData({...renewalMeetingData, notes: e.target.value})}
                className="min-h-[60px]"
                data-testid="renewal-meeting-notes"
              />
            </div>

            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowRenewalMeetingModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button 
                onClick={submitRenewalMeeting} 
                className="flex-1 bg-teal-600 hover:bg-teal-700"
                data-testid="renewal-meeting-submit"
              >
                <Calendar className="w-4 h-4 mr-2" />
                Schedule Meeting
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Renewal Convert Modal */}
      <Dialog open={!!showRenewalConvertModal} onOpenChange={() => { setShowRenewalConvertModal(null); setExtraStudentsEntries([]); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" preventClose>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="w-5 h-5 text-emerald-600" />
              Renew School - {showRenewalConvertModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4">
            {/* Previous Contract Info */}
            {showRenewalConvertModal?.onboarding_data && (
              <div className="bg-blue-50 rounded-lg p-4 border border-blue-100">
                <h4 className="font-medium text-blue-800 mb-2">Previous Contract Details</h4>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <span className="text-blue-600 block">Last Amount:</span>
                    <span className="font-medium">₹{Number(showRenewalConvertModal.onboarding_data.total_amount || showRenewalConvertModal.conversion_amount || 0).toLocaleString()}</span>
                  </div>
                  <div>
                    <span className="text-blue-600 block">Model:</span>
                    <span className="font-medium">{showRenewalConvertModal.onboarding_data.model || '-'}</span>
                  </div>
                  <div>
                    <span className="text-blue-600 block">Students:</span>
                    <span className="font-medium">{showRenewalConvertModal.onboarding_data.total_students || '-'}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Offering Selection */}
            <div>
              <label className="text-sm font-medium text-slate-700">Select Offering *</label>
              <select
                value={renewalConvertData.offering}
                onChange={(e) => setRenewalConvertData(prev => ({ ...prev, offering: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                data-testid="renewal-offering"
              >
                <option value="">Select from offerings</option>
                {renderOfferingSelectOptions()}
              </select>
            </div>
            
            {/* Book Type, Kit Type, Training Type */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-sm font-medium text-slate-700">Book Type</label>
                <select
                  value={renewalConvertData.book_type}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, book_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="renewal-book-type"
                >
                  <option value="">Select book type</option>
                  <option value="individual_books">Individual Books</option>
                  <option value="no_books">No Books</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Kit Type *</label>
                <select
                  value={renewalConvertData.kit_type}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, kit_type: e.target.value, lab_kit_count: e.target.value !== 'lab_setup' ? '' : prev.lab_kit_count }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="renewal-kit-type"
                >
                  <option value="">Select kit type</option>
                  <option value="lab_setup">Lab Kit</option>
                  <option value="individual">Individual Kit</option>
                  <option value="no_kit">No Kit</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Training Type *</label>
                <select
                  value={renewalConvertData.training_type}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, training_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="renewal-training-type"
                >
                  <option value="">Select training type</option>
                  <option value="student_training">OLL Teacher Training</option>
                  <option value="teacher_training">Teacher Training</option>
                </select>
              </div>
            </div>

            {/* Course Type, Model & Lab Kit Count */}
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="text-sm font-medium text-slate-700">Course Type</label>
                <select
                  value={renewalConvertData.course_type || ''}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, course_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="renewal-course-type"
                >
                  <option value="">Select course type</option>
                  <option value="only_robotics">Only Robotics</option>
                  <option value="robotics_coding_ai">Robotics, Coding & AI</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Model</label>
                <select
                  value={renewalConvertData.model || ''}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, model: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="renewal-model"
                >
                  <option value="">Select model</option>
                  <option value="In Timetable">In Timetable</option>
                  <option value="After School">After School</option>
                </select>
              </div>
              {renewalConvertData.kit_type === 'lab_setup' && (
                <>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Kit Ratio</label>
                    <select
                      value={renewalConvertData.kit_ratio || '1:2'}
                      onChange={(e) => {
                        const nextRatio = e.target.value;
                        setRenewalConvertData(prev => {
                          const students = calcOnboardingPricing(prev).totalStudents || parseInt(showRenewalConvertModal?.student_count, 10) || 0;
                          const computed = calcKitsFromStudents(students, nextRatio);
                          return {
                            ...prev,
                            kit_ratio: nextRatio,
                            lab_kit_count: computed !== '' ? String(computed) : prev.lab_kit_count,
                          };
                        });
                      }}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                      data-testid="renewal-kit-ratio"
                    >
                      {KIT_RATIO_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">No. of Lab Kits *</label>
                    <Input
                      type="number"
                      min="1"
                      placeholder="Enter number of lab kits"
                      value={renewalConvertData.lab_kit_count || ''}
                      onChange={(e) => setRenewalConvertData(prev => ({ ...prev, lab_kit_count: e.target.value }))}
                      className="h-10"
                      data-testid="renewal-lab-kit-count"
                    />
                  </div>
                </>
              )}
            </div>

            {/* School Address */}
            <div>
              <label className="text-sm font-medium text-slate-700">School Address</label>
              <div className="mt-1">
                <SchoolMapPicker
                  value={{
                    address: renewalConvertData.address || '',
                    latitude: renewalConvertData.latitude,
                    longitude: renewalConvertData.longitude,
                    geofence_radius: renewalConvertData.geofence_radius || 500,
                  }}
                  onChange={(loc) => setRenewalConvertData(prev => ({
                    ...prev,
                    address: loc.address,
                    latitude: loc.latitude,
                    longitude: loc.longitude,
                    geofence_radius: loc.geofence_radius,
                  }))}
                />
              </div>
            </div>

            {/* State */}
            <div>
              <label className="text-sm font-medium text-slate-700">State <span className="text-red-500">*</span> <span className="text-xs text-slate-400 font-normal">(determines CGST/SGST vs IGST on invoices)</span></label>
              <select
                value={renewalConvertData.state || ''}
                onChange={(e) => setRenewalConvertData(prev => ({ ...prev, state: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white mt-1"
                data-testid="renewal-state"
              >
                <option value="">Select state</option>
                {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            {/* MOU Upload */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <label className="text-sm font-medium text-blue-800 flex items-center gap-2">
                <Upload className="w-4 h-4" />
                MOU Document (Optional)
              </label>
              <div className="mt-2">
                {renewalConvertData.mou_url ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-green-700 flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4" />
                      MOU uploaded
                    </span>
                    <a 
                      href={getProxyUrl(renewalConvertData.mou_url)} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="text-xs text-blue-600 underline"
                    >
                      View
                    </a>
                    <button 
                      onClick={() => setRenewalConvertData(prev => ({ ...prev, mou_url: '' }))}
                      className="text-xs text-red-600 underline"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept=".pdf,.doc,.docx,image/*"
                      onChange={(e) => handleRenewalMOUUpload(e.target.files[0])}
                      className="text-sm"
                      disabled={uploadingRenewalMOU}
                      data-testid="renewal-mou-upload"
                    />
                    {uploadingRenewalMOU && (
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Pricing Type Selection */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
              <label className="text-sm font-medium text-amber-800 mb-2 block">Pricing Type *</label>
              <div className="flex gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="pricing_type"
                    value="per_student"
                    checked={renewalConvertData.pricing_type === 'per_student'}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm">Per Student</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="pricing_type"
                    value="fixed"
                    checked={renewalConvertData.pricing_type === 'fixed'}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm">Fixed Price</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="pricing_type"
                    value="both"
                    checked={renewalConvertData.pricing_type === 'both'}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm">Both</span>
                </label>
              </div>
            </div>

            {/* Fixed Price Input - Show if fixed or both */}
            {(renewalConvertData.pricing_type === 'fixed' || renewalConvertData.pricing_type === 'both') && (
              <div>
                <label className="text-sm font-medium text-slate-700">Fixed Price Amount (₹)</label>
                <Input
                  type="number"
                  placeholder="Enter fixed price"
                  value={renewalConvertData.fixed_price}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, fixed_price: e.target.value }))}
                  className="mt-1"
                />
              </div>
            )}

            {/* Grade-wise Pricing - Show if per_student or both */}
            {(renewalConvertData.pricing_type === 'per_student' || renewalConvertData.pricing_type === 'both') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-slate-700">Grade-wise Student Count & Pricing</label>
                  <Button variant="ghost" size="sm" onClick={addRenewalGradePricing} className="text-blue-600">
                    <Plus className="w-4 h-4 mr-1" /> Add Grade
                  </Button>
                </div>
                <div className="space-y-2">
                  {renewalConvertData.grade_pricing.map((gp, idx) => (
                    <div key={idx} className="grid grid-cols-5 gap-2 items-center">
                      <Input
                        placeholder="Grade (e.g., 1-5)"
                        value={gp.grade}
                        onChange={(e) => updateRenewalGradePricing(idx, 'grade', e.target.value)}
                      />
                      <Input
                        type="number"
                        placeholder="No. of students"
                        value={gp.students}
                        onChange={(e) => updateRenewalGradePricing(idx, 'students', e.target.value)}
                      />
                      <Input
                        type="number"
                        placeholder="Price/student"
                        value={gp.price_per_student}
                        onChange={(e) => updateRenewalGradePricing(idx, 'price_per_student', e.target.value)}
                      />
                      <div className="flex items-center justify-center text-sm text-slate-600">
                        ₹{((parseInt(gp.students) || 0) * (parseFloat(gp.price_per_student) || 0)).toLocaleString()}
                      </div>
                      {renewalConvertData.grade_pricing.length > 1 && (
                        <Button variant="ghost" size="sm" onClick={() => removeRenewalGradePricing(idx)} className="text-red-500">
                          <X className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="mt-2 p-2 bg-green-50 rounded-lg text-sm">
                  <span className="font-medium">Per-Student Total: </span>
                  {renewalConvertData.grade_pricing.reduce((sum, g) => sum + (parseInt(g.students) || 0), 0)} students • 
                  ₹{renewalConvertData.grade_pricing.reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0).toLocaleString()}
                </div>
              </div>
            )}

            {/* Extra Students — for renewal_meeting/renewed schools */}
            {showRenewalConvertModal?.id && ['renewal_meeting', 'renewed'].includes(showRenewalConvertModal?.status) && (
              <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-4 space-y-3" data-testid="extra-students-renewal-section">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-sm font-semibold text-amber-800">Add Extra Students (mid-contract)</label>
                    <p className="text-xs text-amber-700/80 mt-0.5">Adds a new pending payment tranche in the Orders section for the delta.</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => addExtraStudentEntry()} className="border-amber-300 text-amber-700 hover:bg-amber-100">
                    <Plus className="w-4 h-4 mr-1" /> Add Batch
                  </Button>
                </div>
                {extraStudentsEntries.length === 0 && (
                  <div className="text-center text-xs text-amber-700/60 py-2">No extra-student batches queued.</div>
                )}
                {extraStudentsEntries.map((e, idx) => {
                  const amount = (Number(e.students) || 0) * (Number(e.price_per_student) || 0);
                  const existingGrades = (renewalConvertData.grade_pricing || []).map(g => g.grade).filter(Boolean);
                  return (
                    <div key={idx} className="bg-white rounded-lg p-3 border border-amber-100">
                      <div className="grid grid-cols-6 gap-2 items-center">
                        <div className="col-span-2">
                          <label className="block text-xs text-slate-500 mb-1">Grade</label>
                          <Input
                            list={`grade-suggest-r-${idx}`}
                            placeholder="Grade 3"
                            value={e.grade}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'grade', ev.target.value)}
                            className="h-9"
                          />
                          <datalist id={`grade-suggest-r-${idx}`}>
                            {existingGrades.map((g) => <option key={g} value={g} />)}
                          </datalist>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Students</label>
                          <Input
                            type="number"
                            value={e.students}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'students', ev.target.value)}
                            placeholder="10"
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">₹ / student</label>
                          <Input
                            type="number"
                            value={e.price_per_student}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'price_per_student', ev.target.value)}
                            placeholder="1000"
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Due date</label>
                          <Input
                            type="date"
                            value={e.date}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'date', ev.target.value)}
                            className="h-9"
                          />
                        </div>
                        <div className="text-right">
                          <Button variant="ghost" size="sm" onClick={() => removeExtraStudentEntry(idx)} className="text-red-500">
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-6 gap-2 mt-2 items-center">
                        <div className="col-span-4">
                          <Input
                            value={e.notes}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'notes', ev.target.value)}
                            placeholder="Notes (optional)"
                            className="h-9"
                          />
                        </div>
                        <label className="col-span-2 flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!e.increment_existing}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'increment_existing', ev.target.checked)}
                          />
                          Bump existing grade row
                        </label>
                      </div>
                      <div className="mt-2 text-sm font-semibold text-amber-800 text-right">
                        Tranche amount: ₹{amount.toLocaleString()}
                      </div>
                    </div>
                  );
                })}
                {extraStudentsEntries.length > 0 && (
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-amber-200">
                    <Button variant="outline" size="sm" onClick={() => setExtraStudentsEntries([])} disabled={savingExtraStudents}>
                      Clear
                    </Button>
                    <Button
                      size="sm"
                      className="bg-amber-600 hover:bg-amber-700 text-white"
                      disabled={savingExtraStudents}
                      data-testid="save-extra-students-renewal-btn"
                      onClick={async () => {
                        try {
                          await submitExtraStudents(showRenewalConvertModal.id);
                          try {
                            const r = await fetchClient.get(`${API}/schools/inquiry/${showRenewalConvertModal.id}`, { headers: getAuthHeaders() });
                            const od = r.data?.onboarding_data || {};
                            setRenewalConvertData(prev => ({
                              ...prev,
                              grade_pricing: od.grade_pricing || prev.grade_pricing,
                              payment_tranches: od.payment_tranches || prev.payment_tranches,
                              total_students: od.total_students ?? prev.total_students,
                              total_amount: od.total_amount ?? prev.total_amount,
                            }));
                          } catch (_) { /* non-fatal */ }
                          fetchInquiries();
                        } catch (e) { /* toast already shown */ }
                      }}
                    >
                      {savingExtraStudents ? 'Saving…' : 'Save Extra Students'}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <AdditionalServicesEditor
              services={renewalConvertData.additional_services}
              onChange={(rows) => setRenewalConvertData(prev => ({ ...prev, additional_services: rows }))}
              title="Add-on Product / Service"
              testidPrefix="renewal-addons"
            />

            {/* Grand Total */}
            <div className="p-3 bg-emerald-100 rounded-lg border border-emerald-200">
              <span className="font-semibold text-emerald-800">Grand Total: ₹</span>
              <span className="font-bold text-emerald-900 text-lg">
                {calcOnboardingPricing(renewalConvertData).grandTotal.toLocaleString()}
              </span>
            </div>

            {/* School Share */}
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
              <label className="text-sm font-medium text-purple-800 mb-2 block">School Share (Revenue Sharing)</label>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Type</label>
                  <select
                    value={renewalConvertData.school_share_type}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, school_share_type: e.target.value }))}
                    className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="none">None</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="amount">Fixed Amount (₹)</option>
                  </select>
                </div>
                {renewalConvertData.school_share_type !== 'none' && (
                  <>
                    <div>
                      <label className="text-xs text-slate-500">Calculation</label>
                      <select
                        value={renewalConvertData.school_share_calc}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, school_share_calc: e.target.value }))}
                        className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                      >
                        <option value="lumpsum">Lumpsum</option>
                        <option value="per_student">Per Student</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-slate-500">
                        {renewalConvertData.school_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                      </label>
                      <Input
                        type="number"
                        placeholder={renewalConvertData.school_share_type === 'percentage' ? '10' : '5000'}
                        value={renewalConvertData.school_share_value}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, school_share_value: e.target.value }))}
                        className="h-9"
                      />
                    </div>
                  </>
                )}
              </div>
              {renewalConvertData.school_share_type !== 'none' && renewalConvertData.school_share_value && (
                <div className="mt-2 p-2 bg-purple-100 rounded text-sm">
                  <span className="font-medium text-purple-800">Calculated School Share: ₹</span>
                  <span className="font-bold text-purple-900">
                    {(() => {
                      const totalStudents = renewalConvertData.grade_pricing.reduce((sum, g) => sum + (parseInt(g.students) || 0), 0);
                      let grandTotal = 0;
                      if (renewalConvertData.pricing_type === 'per_student' || renewalConvertData.pricing_type === 'both') {
                        grandTotal += renewalConvertData.grade_pricing.reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0);
                      }
                      if (renewalConvertData.pricing_type === 'fixed' || renewalConvertData.pricing_type === 'both') {
                        grandTotal += parseFloat(renewalConvertData.fixed_price) || 0;
                      }
                      const shareValue = parseFloat(renewalConvertData.school_share_value) || 0;
                      if (renewalConvertData.school_share_type === 'percentage') {
                        return ((shareValue / 100) * grandTotal).toLocaleString();
                      } else {
                        if (renewalConvertData.school_share_calc === 'per_student') {
                          return (shareValue * totalStudents).toLocaleString();
                        }
                        return shareValue.toLocaleString();
                      }
                    })()}
                  </span>
                </div>
              )}
            </div>

            {/* GP Share */}
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <label className="text-sm font-medium text-orange-800 mb-2 block">Growth Partner (GP) Share</label>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Type</label>
                  <select
                    value={renewalConvertData.gp_share_type}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, gp_share_type: e.target.value }))}
                    className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="none">None</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="amount">Fixed Amount (₹)</option>
                  </select>
                </div>
                {renewalConvertData.gp_share_type !== 'none' && (
                  <>
                    <div>
                      <label className="text-xs text-slate-500">Calculation</label>
                      <select
                        value={renewalConvertData.gp_share_calc}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, gp_share_calc: e.target.value }))}
                        className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                      >
                        <option value="lumpsum">Lumpsum</option>
                        <option value="per_student">Per Student</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-slate-500">
                        {renewalConvertData.gp_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                      </label>
                      <Input
                        type="number"
                        placeholder={renewalConvertData.gp_share_type === 'percentage' ? '5' : '2000'}
                        value={renewalConvertData.gp_share_value}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, gp_share_value: e.target.value }))}
                        className="h-9"
                      />
                    </div>
                  </>
                )}
              </div>
              {renewalConvertData.gp_share_type !== 'none' && renewalConvertData.gp_share_value && (
                <div className="mt-2 p-2 bg-orange-100 rounded text-sm">
                  <span className="font-medium text-orange-800">Calculated GP Share: ₹</span>
                  <span className="font-bold text-orange-900">
                    {(() => {
                      const totalStudents = renewalConvertData.grade_pricing.reduce((sum, g) => sum + (parseInt(g.students) || 0), 0);
                      let grandTotal = 0;
                      if (renewalConvertData.pricing_type === 'per_student' || renewalConvertData.pricing_type === 'both') {
                        grandTotal += renewalConvertData.grade_pricing.reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0);
                      }
                      if (renewalConvertData.pricing_type === 'fixed' || renewalConvertData.pricing_type === 'both') {
                        grandTotal += parseFloat(renewalConvertData.fixed_price) || 0;
                      }
                      const shareValue = parseFloat(renewalConvertData.gp_share_value) || 0;
                      if (renewalConvertData.gp_share_type === 'percentage') {
                        return ((shareValue / 100) * grandTotal).toLocaleString();
                      } else {
                        if (renewalConvertData.gp_share_calc === 'per_student') {
                          return (shareValue * totalStudents).toLocaleString();
                        }
                        return shareValue.toLocaleString();
                      }
                    })()}
                  </span>
                </div>
              )}
            </div>

            {/* School Contacts (unified with Primary Contact selection) */}
            <SchoolContactsEditor
              contacts={renewalConvertData.school_contacts}
              onChange={(nextContacts) => setRenewalConvertData(prev => ({ ...prev, school_contacts: nextContacts }))}
              testidPrefix="renewal-contact"
              requireRole
            />

            {/* Payment Details */}
            <div className="bg-slate-50 p-4 rounded-lg space-y-4">
              <p className="text-sm font-semibold text-slate-700">Payment Details</p>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-slate-700">Payment Mode (Who pays?)</label>
                  <select
                    value={renewalConvertData.payment_mode}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, payment_mode: e.target.value, payment_method: e.target.value === 'online' ? 'student' : prev.payment_method }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                    data-testid="renewal-payment-mode"
                  >
                    <option value="from_school">From School</option>
                    <option value="from_student">From Student (Offline)</option>
                    <option value="from_distributor">From Distributor</option>
                    <option value="online">Online (Student Payment via Cashfree)</option>
                  </select>
                </div>
                {renewalConvertData.payment_mode !== 'online' && (
                <div>
                  <label className="text-sm font-medium text-slate-700">Payment Method</label>
                  <select
                    value={renewalConvertData.payment_method}
                    onChange={(e) => setRenewalConvertData(prev => ({ ...prev, payment_method: e.target.value }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                    data-testid="renewal-payment-method"
                  >
                    <option value="">Select method</option>
                    <option value="cheque">Cheque</option>
                    <option value="neft">NEFT/RTGS</option>
                    <option value="online">Online</option>
                    <option value="cash">Cash</option>
                  </select>
                </div>
                )}
              </div>

              {/* GST Type */}
              <div>
                <label className="text-sm font-medium text-slate-700">GST Type</label>
                <select
                  value={renewalConvertData.gst_type || ''}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, gst_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                  data-testid="renewal-gst-type"
                >
                  <option value="">Select GST type</option>
                  <option value="inclusive_18">GST Inclusive @ 18%</option>
                  <option value="exclusive_18">GST Exclusive @ 18%</option>
                  <option value="book_gst_0">Book GST = 0%</option>
                </select>
              </div>

              {/* Distributor Details (only when From Distributor is selected) */}
              {renewalConvertData.payment_mode === 'from_distributor' && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-3">
                  <p className="text-sm font-medium text-amber-800">Distributor Details</p>
                  <p className="text-xs text-amber-600">Invoice will be raised in the distributor's name.</p>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor Name *</label>
                    <Input
                      placeholder="e.g. ABC Distributors Pvt Ltd"
                      value={renewalConvertData.distributor_name || ''}
                      onChange={(e) => setRenewalConvertData(prev => ({ ...prev, distributor_name: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor Address *</label>
                    <Input
                      placeholder="Full address of distributor"
                      value={renewalConvertData.distributor_address || ''}
                      onChange={(e) => setRenewalConvertData(prev => ({ ...prev, distributor_address: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor GSTIN</label>
                    <Input
                      placeholder="e.g. 27XXXXX1234X1ZX"
                      value={renewalConvertData.distributor_gstin || ''}
                      onChange={(e) => setRenewalConvertData(prev => ({ ...prev, distributor_gstin: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Contact Email</label>
                      <Input
                        type="email"
                        placeholder="accounts@distributor.com"
                        value={renewalConvertData.distributor_contact_email || ''}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, distributor_contact_email: e.target.value }))}
                        className="mt-1"
                        data-testid="renewal-distributor-contact-email"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">Used for automated invoice & payment reminder emails</p>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Contact Number</label>
                      <Input
                        type="tel"
                        placeholder="+91 98XXXXXXXX"
                        value={renewalConvertData.distributor_contact_number || ''}
                        onChange={(e) => setRenewalConvertData(prev => ({ ...prev, distributor_contact_number: e.target.value }))}
                        className="mt-1"
                        data-testid="renewal-distributor-contact-number"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Online Student Payment Info */}
              {renewalConvertData.payment_mode === 'online' && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                  <p className="text-sm font-medium text-green-800 mb-1">Online Student Fee Collection</p>
                  <p className="text-xs text-green-700 mb-2">
                    A payment link will be generated where students can pay their fees online via UPI, Cards, or Net Banking.
                  </p>
                  <p className="text-xs text-green-600">
                    Payment link: <span className="font-mono">/school-pay/{`{school_id}`}</span>
                  </p>
                  
                  {/* Deadline Date for Online Payments */}
                  <div className="mt-3 pt-3 border-t border-green-200">
                    <label className="text-sm font-medium text-green-800">Payment Deadline (Optional)</label>
                    <p className="text-xs text-green-600 mb-2">Set a deadline for students to complete their payments</p>
                    <Input
                      type="date"
                      value={renewalConvertData.deadline_date || ''}
                      onChange={(e) => setRenewalConvertData(prev => ({ ...prev, deadline_date: e.target.value }))}
                      className="bg-white"
                    />
                  </div>

                  {/* Deactivate full link */}
                  <div className="mt-3 pt-3 border-t border-green-200">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-red-700">Deactivate Payment Link</p>
                        <p className="text-xs text-red-500">Students will see "Payment link has been closed"</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRenewalConvertData(prev => ({ ...prev, payment_link_disabled: !prev.payment_link_disabled }))}
                        className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none ${renewalConvertData.payment_link_disabled ? 'bg-red-500' : 'bg-gray-200'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${renewalConvertData.payment_link_disabled ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  </div>

                  {/* Grade-level closure */}
                  {renewalConvertData.grade_pricing?.filter(g => g.grade).length > 0 && !renewalConvertData.payment_link_disabled && (
                    <div className="mt-3 pt-3 border-t border-green-200">
                      <p className="text-sm font-medium text-amber-700 mb-1">Close for Specific Grades</p>
                      <p className="text-xs text-amber-600 mb-2">Checked grades will show "Registration Closed" on the payment page</p>
                      <div className="flex flex-wrap gap-2">
                        {renewalConvertData.grade_pricing.filter(g => g.grade).map(gp => {
                          const key = String(gp.grade);
                          const isClosed = (renewalConvertData.disabled_grades || []).includes(key);
                          return (
                            <label key={key} className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer text-xs font-medium ${isClosed ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}>
                              <input
                                type="checkbox"
                                checked={isClosed}
                                onChange={() => setRenewalConvertData(prev => {
                                  const grades = prev.disabled_grades || [];
                                  return { ...prev, disabled_grades: isClosed ? grades.filter(g => g !== key) : [...grades, key] };
                                })}
                                className="rounded w-3 h-3"
                              />
                              Grade {gp.grade}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              
              {/* Payment Tranches - Only show for non-online payment modes */}
              {renewalConvertData.payment_mode !== 'online' && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-slate-700">Payment Tranches</label>
                  <Button variant="ghost" size="sm" onClick={addRenewalPaymentTranche} className="text-blue-600">
                    <Plus className="w-4 h-4 mr-1" /> Add Tranche
                  </Button>
                </div>
                <p className="text-xs text-slate-500 mb-2">Enter % or amount - the other will auto-calculate</p>
                <div className="space-y-2">
                  {renewalConvertData.payment_tranches.map((tranche, idx) => (
                    <div key={idx} className="grid grid-cols-5 gap-2 items-center">
                      <div className="relative">
                        <Input
                          type="number"
                          placeholder="%"
                          value={tranche.percentage}
                          onChange={(e) => updateRenewalPaymentTranche(idx, 'percentage', e.target.value)}
                          className="pr-6"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-sm">%</span>
                      </div>
                      <div className="relative">
                        <Input
                          type="number"
                          placeholder="Amount"
                          value={tranche.amount}
                          onChange={(e) => updateRenewalPaymentTranche(idx, 'amount', e.target.value)}
                          className="pl-6"
                        />
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-sm">₹</span>
                      </div>
                      <Input
                        type="date"
                        value={tranche.date}
                        onChange={(e) => updateRenewalPaymentTranche(idx, 'date', e.target.value)}
                        className="text-sm"
                      />
                      <Input
                        placeholder="Notes"
                        value={tranche.notes}
                        onChange={(e) => updateRenewalPaymentTranche(idx, 'notes', e.target.value)}
                      />
                      {renewalConvertData.payment_tranches.length > 1 && (
                        <Button variant="ghost" size="sm" onClick={() => removeRenewalPaymentTranche(idx)} className="text-red-500">
                          <X className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              )}
            </div>
            
            {/* Contract Dates */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-slate-700">Contract Start</label>
                <Input
                  type="date"
                  value={renewalConvertData.contract_start}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, contract_start: e.target.value }))}
                  data-testid="renewal-contract-start"
                />
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Contract End</label>
                <Input
                  type="date"
                  value={renewalConvertData.contract_end}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, contract_end: e.target.value }))}
                  data-testid="renewal-contract-end"
                />
              </div>
            </div>

            {/* Parent Circular (shown when payment_mode is 'online' - OLL Collects Online via Cashfree) */}
            {renewalConvertData.payment_mode === 'online' && (
              <div className="bg-yellow-50 rounded-lg p-4 border border-yellow-200">
                <label className="text-sm font-medium text-yellow-800 mb-2 block">Parent Circular</label>
                <p className="text-xs text-yellow-600 mb-3">Generate or upload a circular to be shared with parents for online fee collection</p>
                {renewalConvertData.parent_circular_url ? (
                  <div className="flex items-center gap-2 p-2 bg-white rounded border border-yellow-200">
                    <FileText className="w-4 h-4 text-yellow-600" />
                    <a href={renewalConvertData.parent_circular_url} target="_blank" rel="noopener noreferrer" className="text-sm text-yellow-700 hover:underline flex-1 truncate">
                      View Parent Circular
                    </a>
                    <Button variant="ghost" size="sm" onClick={() => setRenewalConvertData(prev => ({ ...prev, parent_circular_url: '' }))} className="text-red-500">
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => generateParentCircularPDF(showRenewalConvertModal, renewalConvertData, setRenewalConvertData)}
                      disabled={generatingParentCircular}
                      className="flex-1 border-yellow-500 text-yellow-700 hover:bg-yellow-100"
                      data-testid="renewal-generate-parent-circular-btn"
                    >
                      {generatingParentCircular ? (
                        <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Generating...</>
                      ) : (
                        <><FileText className="w-4 h-4 mr-1" /> Generate Circular</>
                      )}
                    </Button>
                    <div className="flex-1 relative">
                      <Input
                        type="file"
                        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                        className="cursor-pointer"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            const formData = new FormData();
                            formData.append('file', file);
                            try {
                              const res = await fetchClient.post(`${API}/upload`, formData, {
                                headers: getAuthHeaders()
                              });
                              setRenewalConvertData(prev => ({ ...prev, parent_circular_url: res.data.url }));
                              toast.success('Parent circular uploaded');
                            } catch {
                              toast.error('Failed to upload');
                            }
                          }
                        }}
                        data-testid="renewal-parent-circular"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Payment Link (shown when payment_mode is from_student AND payment_method is online) */}
            {renewalConvertData.payment_mode === 'from_student' && renewalConvertData.payment_method === 'online' && (
              <div className="bg-green-50 rounded-lg p-4 border border-green-200">
                <label className="text-sm font-medium text-green-800 mb-2 block">Payment Link</label>
                <p className="text-xs text-green-600 mb-2">Add payment link for parents to make online payments</p>
                <Input
                  type="url"
                  placeholder="https://payment-gateway.com/pay/..."
                  value={renewalConvertData.payment_link}
                  onChange={(e) => setRenewalConvertData(prev => ({ ...prev, payment_link: e.target.value }))}
                  data-testid="renewal-payment-link"
                />
              </div>
            )}

            {/* Document Generation Section */}
            <div className="bg-slate-50 rounded-lg p-4 border border-slate-200">
              <h4 className="font-medium text-slate-800 mb-3 flex items-center gap-2">
                <FileText className="w-4 h-4" /> Generate Documents
              </h4>
              <div className="flex flex-wrap gap-2">
                {/* Generate Proposal Button */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openGenerateProposalModal(showRenewalConvertModal, { ...renewalConvertData })}
                  className="text-blue-600 border-blue-200 hover:bg-blue-50"
                  data-testid="renewal-generate-proposal"
                >
                  <FileText className="w-4 h-4 mr-1" /> Generate Proposal
                </Button>
                
                {/* Generate MOU Button */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => generateMOUPDF(showRenewalConvertModal, renewalConvertData)}
                  disabled={generatingMOU}
                  className="text-purple-600 border-purple-200 hover:bg-purple-50"
                  data-testid="renewal-generate-mou"
                >
                  <FileSignature className="w-4 h-4 mr-1" /> {generatingMOU ? 'Generating...' : 'Generate MOU'}
                </Button>
                
                {/* Generate Parent Circular - only when payment from student (online via Cashfree) */}
                {renewalConvertData.payment_mode === 'from_student' && renewalConvertData.payment_method === 'online' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => generateParentCircularPDF(showRenewalConvertModal, renewalConvertData, setRenewalConvertData)}
                    className="text-green-600 border-green-200 hover:bg-green-50"
                    data-testid="renewal-generate-parent-circular"
                  >
                    <Mail className="w-4 h-4 mr-1" /> Generate Parent Circular
                  </Button>
                )}
              </div>
            </div>

            <div className="flex gap-3 pt-2 flex-wrap">
              <Button variant="outline" onClick={() => setShowRenewalConvertModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={() => generateMOUPDF(showRenewalConvertModal, renewalConvertData)}
                disabled={generatingMOU}
                className="flex-1 border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#1E3A5F]/10"
                data-testid="renewal-generate-mou-footer"
              >
                {generatingMOU ? (
                  <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Generating...</>
                ) : (
                  <><FileText className="w-4 h-4 mr-1" /> Generate MOU</>
                )}
              </Button>
              <Button 
                variant="outline"
                onClick={handleRenewalSaveDraft} 
                className="flex-1 border-amber-300 text-amber-700 hover:bg-amber-50"
                data-testid="renewal-save-draft"
              >
                <Save className="w-4 h-4 mr-2" />
                Save as Draft
              </Button>
              <Button 
                onClick={handleRenewalConvert} 
                className="flex-1 bg-emerald-600 hover:bg-emerald-700"
                data-testid="renewal-convert-submit"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                Complete Renewal
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Convert Modal */}
      <Dialog open={!!showConvertModal} onOpenChange={() => setShowConvertModal(null)}>
        <DialogContent className="max-w-lg" preventClose>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              Convert School - {showConvertModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Deal Amount */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Deal Amount (₹) *</label>
              <Input
                type="number"
                placeholder="Enter deal amount"
                value={convertData.amount}
                onChange={(e) => setConvertData({...convertData, amount: e.target.value})}
                data-testid="convert-amount"
              />
            </div>

            {/* Model Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Partnership Model *</label>
              <select
                value={convertData.model}
                onChange={(e) => setConvertData({...convertData, model: e.target.value})}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                data-testid="convert-model"
              >
                <option value="">Select model</option>
                <option value="robotics_lab">Robotics Lab Setup</option>
                <option value="stem_curriculum">STEM Curriculum Integration</option>
                <option value="after_school">After School Program</option>
                <option value="teacher_training">Teacher Training Only</option>
                <option value="full_partnership">Full School Partnership</option>
              </select>
            </div>

            {/* Quick Setup Options */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Kit Type</label>
                <select
                  value={convertData.kit_type}
                  onChange={(e) => setConvertData({...convertData, kit_type: e.target.value, lab_kit_count: e.target.value !== 'lab_setup' ? '' : convertData.lab_kit_count})}
                  className="w-full h-9 px-2 text-sm border border-slate-200 rounded-lg"
                >
                  <option value="">Select</option>
                  <option value="lab_setup">Lab Kit</option>
                  <option value="individual">Individual Kit</option>
                  <option value="no_kit">No Kit</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Book Type</label>
                <select
                  value={convertData.book_type}
                  onChange={(e) => setConvertData({...convertData, book_type: e.target.value})}
                  className="w-full h-9 px-2 text-sm border border-slate-200 rounded-lg"
                >
                  <option value="">Select</option>
                  <option value="individual_books">Individual Books</option>
                  <option value="no_books">No Books</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Training</label>
                <select
                  value={convertData.training_type}
                  onChange={(e) => setConvertData({...convertData, training_type: e.target.value})}
                  className="w-full h-9 px-2 text-sm border border-slate-200 rounded-lg"
                >
                  <option value="">Select</option>
                  <option value="student_training">OLL Teacher Training</option>
                  <option value="teacher_training">Teacher Training</option>
                </select>
              </div>
            </div>

            {/* Course Type & Lab Kit Count */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Course Type</label>
                <select
                  value={convertData.course_type}
                  onChange={(e) => setConvertData({...convertData, course_type: e.target.value})}
                  className="w-full h-9 px-2 text-sm border border-slate-200 rounded-lg"
                  data-testid="convert-course-type"
                >
                  <option value="">Select</option>
                  <option value="only_robotics">Only Robotics</option>
                  <option value="robotics_coding_ai">Robotics, Coding & AI</option>
                </select>
              </div>
              {convertData.kit_type === 'lab_setup' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">No. of Lab Kits *</label>
                  <Input
                    type="number"
                    min="1"
                    placeholder="Enter number of lab kits"
                    value={convertData.lab_kit_count}
                    onChange={(e) => setConvertData({...convertData, lab_kit_count: e.target.value})}
                    className="h-9"
                    data-testid="convert-lab-kit-count"
                  />
                </div>
              )}
            </div>

            {/* School Address */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">School Address</label>
              <Textarea
                placeholder="Enter full school address"
                value={convertData.address}
                onChange={(e) => setConvertData({...convertData, address: e.target.value})}
                rows={2}
                data-testid="convert-address"
              />
            </div>

            {/* State */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">State <span className="text-red-500">*</span> <span className="text-xs text-slate-400 font-normal">(determines CGST/SGST vs IGST on invoices)</span></label>
              <select
                value={convertData.state}
                onChange={(e) => setConvertData({...convertData, state: e.target.value})}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                data-testid="convert-state"
              >
                <option value="">Select state</option>
                {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            {/* Programs from Inquiry */}
            {convertData.programs?.length > 0 && (
              <div className="bg-slate-50 p-3 rounded-lg">
                <p className="text-xs text-slate-500 mb-2">Programs Interested:</p>
                <div className="flex flex-wrap gap-1">
                  {convertData.programs.map((p, i) => (
                    <span key={i} className="px-2 py-0.5 bg-[#1E3A5F]/10 rounded text-xs text-[#1E3A5F] capitalize">{p}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-700">
              <p className="font-medium mb-1">What happens next?</p>
              <ul className="text-xs space-y-1 text-green-600">
                <li>• School moves to Converted status</li>
                <li>• Onboarding workflow is auto-initialized</li>
                <li>• Public tracking link is created & copied</li>
              </ul>
            </div>

            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowConvertModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleConvert} className="btn-primary flex-1" data-testid="convert-submit">
                <CheckCircle2 className="w-4 h-4 mr-1" />
                Convert & Start Onboarding
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Lead Dialog */}
      <Dialog open={showAddForm} onOpenChange={setShowAddForm}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Add New School Lead</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 overflow-y-auto pr-2 flex-1">
            {/* Auto-fill hint */}
            <div className="bg-blue-50 text-blue-700 text-xs p-2 rounded-lg">
              💡 Type at least 3 characters in School Name, Phone, or Email to auto-fill from existing records
            </div>

            {/* Upsell banner — surfaced when admin picked from autocomplete */}
            {newLead.is_upsell && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-3" data-testid="upsell-banner">
                <RefreshCcw className="w-5 h-5 text-amber-600 mt-0.5" />
                <div className="flex-1">
                  <p className="text-sm font-semibold text-amber-800">Existing school selected — this will update it directly (no duplicate card)</p>
                  <p className="text-xs text-amber-700">School details are pre-filled from the existing record. Select new offerings, contact, notes, or quoted price to append directly.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setNewLead({ ...newLead, is_upsell: false, parent_inquiry_id: '' })}
                  className="text-amber-700 text-xs underline"
                  data-testid="clear-upsell-banner"
                >
                  Clear link
                </button>
              </div>
            )}
            
            <div className="relative">
              <label className="block text-sm font-medium text-slate-700 mb-2">School Name *</label>
              <Input
                placeholder="School name"
                value={newLead.school_name}
                onChange={(e) => {
                  setNewLead({...newLead, school_name: e.target.value});
                  searchAutocomplete(e.target.value, 'school_name');
                }}
                onFocus={() => newLead.school_name.length >= 3 && searchAutocomplete(newLead.school_name, 'school_name')}
                onBlur={() => setTimeout(() => setShowAutocomplete(false), 200)}
                data-testid="new-school-name"
              />
              {/* Autocomplete dropdown */}
              {showAutocomplete && autocompleteField === 'school_name' && (
                <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                  {autocompleteSuggestions.map((s, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleAutocompleteFill(s)}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b last:border-b-0"
                    >
                      <p className="font-medium text-sm">{s.school_name || s.name}</p>
                      <p className="text-xs text-slate-500">{s.phone} • {s.location || 'No location'}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">City</label>
                <CitySearch
                  value={newLead.location}
                  onChange={(city) => setNewLead({...newLead, location: city})}
                  placeholder="Search city..."
                  data-testid="new-school-city"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Board</label>
                <select
                  value={newLead.board}
                  onChange={(e) => setNewLead({...newLead, board: e.target.value})}
                  className="w-full h-10 px-4 border border-slate-200 rounded-lg"
                  data-testid="new-school-board"
                >
                  <option value="">Select board</option>
                  {BOARDS.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Est. Students</label>
                <select
                  value={newLead.student_count_tier}
                  onChange={(e) => {
                    const tier = e.target.value;
                    const tierMeta = STUDENT_COUNT_TIERS.find(t => t.value === tier);
                    setNewLead({
                      ...newLead,
                      student_count_tier: tier,
                      // For fixed tiers, snap the exact count to the midpoint so
                      // downstream logic (approx lead value, kit sizing) has a
                      // number to work with. When admin picks "other", we clear
                      // the number so they can type the precise value.
                      student_count: tier && tier !== 'other' ? String(tierMeta?.midpoint || '') : '',
                    });
                  }}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                  data-testid="new-school-students-tier"
                >
                  <option value="">Select tier</option>
                  {STUDENT_COUNT_TIERS.map(t => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                {newLead.student_count_tier === 'other' && (
                  <Input
                    type="number"
                    placeholder="Exact student count"
                    value={newLead.student_count}
                    onChange={(e) => setNewLead({ ...newLead, student_count: e.target.value })}
                    className="mt-2"
                    data-testid="new-school-students"
                  />
                )}
              </div>
            </div>

            {/* School Address — with Locate Me (browser geolocation) */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">School Address</label>
              <div className="flex gap-2">
                <Textarea
                  placeholder="Full postal address (optional)"
                  value={newLead.address}
                  onChange={(e) => setNewLead({...newLead, address: e.target.value})}
                  className="min-h-[60px] flex-1"
                  data-testid="new-school-address"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-fit self-start whitespace-nowrap"
                  data-testid="locate-me-btn"
                  onClick={() => {
                    if (!navigator.geolocation) {
                      toast.error('Geolocation not supported by this browser');
                      return;
                    }
                    toast.info('Fetching your location…');
                    navigator.geolocation.getCurrentPosition(
                      async (pos) => {
                        const { latitude, longitude } = pos.coords;
                        try {
                          // Reverse-geocode via OpenStreetMap (no API key needed).
                          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&addressdetails=1`, {
                            headers: { 'Accept-Language': 'en' },
                          });
                          const j = await res.json();
                          const line = j?.display_name || `${latitude},${longitude}`;
                          setNewLead((prev) => ({ ...prev, address: line, location: prev.location || j?.address?.city || j?.address?.town || j?.address?.village || '' }));
                          toast.success('Address filled from your location');
                        } catch (err) {
                          setNewLead((prev) => ({ ...prev, address: `${latitude}, ${longitude}` }));
                          toast.warning('Filled coordinates — reverse geocoding unavailable');
                        }
                      },
                      (err) => toast.error(err.message || 'Could not read location'),
                      { enableHighAccuracy: true, timeout: 10000 }
                    );
                  }}
                >
                  <MapPin className="w-4 h-4 mr-1" /> Locate Me
                </Button>
              </div>
            </div>
            
            {/* School Contacts (unified with Primary Contact selection + autocomplete) */}
            <SchoolContactsEditor
              contacts={newLead.school_contacts}
              onChange={(nextContacts) => {
                const { primaryFields } = extractPrimaryAndContacts(nextContacts, { omitPlus91ForTopLevel: true });
                setNewLead(prev => ({
                  ...prev,
                  school_contacts: nextContacts,
                  contact_name: primaryFields.contact_name,
                  contact_role: primaryFields.contact_role,
                  phone: primaryFields.phone,
                  email: primaryFields.email,
                }));
              }}
              testidPrefix="new-contact"
              onFieldSearch={(val, field, idx) => {
                setAutocompleteContactIdx(idx);
                searchAutocomplete(val, field);
              }}
              renderPhoneOverlay={(idx) =>
                showAutocomplete && autocompleteField === 'phone' && autocompleteContactIdx === idx ? (
                  <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {autocompleteSuggestions.map((s, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleAutocompleteFill(s)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b last:border-b-0"
                      >
                        <p className="font-medium text-sm">{s.school_name || s.name}</p>
                        <p className="text-xs text-slate-500">{s.phone} • {s.location || 'No location'}</p>
                      </button>
                    ))}
                  </div>
                ) : null
              }
              renderEmailOverlay={(idx) =>
                showAutocomplete && autocompleteField === 'email' && autocompleteContactIdx === idx ? (
                  <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {autocompleteSuggestions.map((s, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleAutocompleteFill(s)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b last:border-b-0"
                      >
                        <p className="font-medium text-sm">{s.school_name || s.name}</p>
                        <p className="text-xs text-slate-500">{s.phone} • {s.location || 'No location'}</p>
                      </button>
                    ))}
                  </div>
                ) : null
              }
            />

            {/* Meeting Type */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Preferred Meeting Type</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`flex-1 p-3 rounded-lg border-2 flex items-center justify-center gap-2 font-medium transition-all ${
                    newLead.meeting_type === 'offline' 
                      ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  onClick={() => setNewLead({...newLead, meeting_type: 'offline'})}
                >
                  <Users className="w-4 h-4" />
                  Offline Meeting
                </button>
                <button
                  type="button"
                  className={`flex-1 p-3 rounded-lg border-2 flex items-center justify-center gap-2 font-medium transition-all ${
                    newLead.meeting_type === 'online' 
                      ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  onClick={() => setNewLead({...newLead, meeting_type: 'online'})}
                >
                  <Video className="w-4 h-4" />
                  Online Meeting
                </button>
              </div>
            </div>

            {/* Meeting Date & Time */}
            <div className="border-t pt-4 mt-4">
              <h4 className="font-medium text-slate-900 mb-3">Meeting Scheduling</h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Date</label>
                  <p className="text-xs text-slate-500 mb-1">Past dates allowed for historic entries</p>
                  <div className="border rounded-lg p-2">
                    <CalendarComponent
                      mode="single"
                      selected={newLead.meeting_date}
                      onSelect={(date) => setNewLead({...newLead, meeting_date: date})}
                      className="rounded-md"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Time</label>
                  <div className="grid grid-cols-2 gap-2">
                    {TIME_SLOTS.map(time => (
                      <button
                        key={time}
                        type="button"
                        className={`p-2 rounded-lg border text-sm ${
                          newLead.meeting_time === time 
                            ? 'border-[#D63031] bg-red-50 text-[#D63031]' 
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                        onClick={() => setNewLead({...newLead, meeting_time: time})}
                      >
                        {time}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Offerings Selection */}
            <div className="border-t pt-4 mt-4">
              <h4 className="font-medium text-slate-900 mb-3">Offerings Interested In</h4>
              <OfferingsMultiSelector
                selected={newLead.selected_offerings || []}
                onChange={(nextList) => setNewLead({ ...newLead, selected_offerings: nextList })}
                maxHeightClass="max-h-[280px]"
              />
            </div>

            {/* Quoted Price — Per Student × approx count OR Fixed contract value */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Quoted Price (₹)</label>
              <div className="flex flex-wrap gap-2 mb-2">
                <label className="flex items-center gap-1 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="quoted_price_mode"
                    checked={newLead.quoted_price_mode === 'fixed'}
                    onChange={() => setNewLead({ ...newLead, quoted_price_mode: 'fixed' })}
                    data-testid="quoted-price-mode-fixed"
                  />
                  Fixed contract value
                </label>
                <label className="flex items-center gap-1 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="quoted_price_mode"
                    checked={newLead.quoted_price_mode === 'per_student'}
                    onChange={() => setNewLead({ ...newLead, quoted_price_mode: 'per_student' })}
                    data-testid="quoted-price-mode-per-student"
                  />
                  Per student × count
                </label>
              </div>
              <Input
                type="number"
                placeholder={newLead.quoted_price_mode === 'per_student' ? 'Price per student (₹)' : 'Total quoted price (₹)'}
                value={newLead.quoted_price}
                onChange={(e) => setNewLead({...newLead, quoted_price: e.target.value})}
                data-testid="new-school-quoted-price"
              />
              {/* Live approx lead value */}
              {(() => {
                const price = parseFloat(newLead.quoted_price) || 0;
                if (!price) return null;
                if (newLead.quoted_price_mode === 'per_student') {
                  const count = parseInt(newLead.student_count) || 0;
                  const tier = STUDENT_COUNT_TIERS.find(t => t.value === newLead.student_count_tier);
                  const used = count || tier?.midpoint || 0;
                  if (!used) return <p className="text-xs text-amber-600 mt-1">Pick a student-count tier above to compute lead value</p>;
                  const total = price * used;
                  return (
                    <p className="text-xs text-emerald-700 mt-1">
                      Approx lead value: <span className="font-bold">₹{total.toLocaleString()}</span> ({used} students × ₹{price.toLocaleString()})
                    </p>
                  );
                }
                return (
                  <p className="text-xs text-slate-500 mt-1">Total contract value: ₹{price.toLocaleString()}</p>
                );
              })()}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Source</label>
              <select
                value={newLead.source}
                onChange={(e) => setNewLead({...newLead, source: e.target.value, referred_by: e.target.value === 'referral' ? newLead.referred_by : ''})}
                className="w-full h-10 px-4 border border-slate-200 rounded-lg"
                data-testid="new-school-source"
              >
                <option value="manual">Manual Entry</option>
                <option value="referral">Referral</option>
                <option value="event">Event / Conference</option>
                <option value="cold_call">Cold Call</option>
                <option value="website">Website</option>
                <option value="other">Other</option>
              </select>
            </div>
            {newLead.source === 'referral' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Referred By *</label>
                <Input
                  placeholder="Name of person who referred"
                  value={newLead.referred_by || ''}
                  onChange={(e) => setNewLead({...newLead, referred_by: e.target.value})}
                  data-testid="new-school-referred-by"
                />
              </div>
            )}
            <BookSamplesField
              given={newLead.book_samples_given || ''}
              qty={newLead.book_samples_qty ?? ''}
              onChangeGiven={(val) => setNewLead(prev => ({ ...prev, book_samples_given: val }))}
              onChangeQty={(val) => setNewLead(prev => ({ ...prev, book_samples_qty: val }))}
              testidPrefix="new-lead-book-samples"
            />
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Notes</label>
              <Textarea
                placeholder="Additional notes..."
                value={newLead.notes}
                onChange={(e) => setNewLead({...newLead, notes: e.target.value})}
                className="min-h-[80px]"
                data-testid="new-school-notes"
              />
            </div>
            
            {/* Assignment Option */}
            <div className="bg-blue-50 rounded-lg p-4">
              <label className="block text-sm font-medium text-slate-700 mb-3">Lead Assignment</label>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="assign_option"
                    value="self"
                    checked={newLead.assign_option === 'self'}
                    onChange={(e) => setNewLead({...newLead, assign_option: e.target.value})}
                    className="w-4 h-4 text-blue-600"
                    data-testid="assign-self"
                  />
                  <span className="text-sm text-slate-700">Assign to me</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="assign_option"
                    value="admin"
                    checked={newLead.assign_option === 'admin'}
                    onChange={(e) => setNewLead({...newLead, assign_option: e.target.value})}
                    className="w-4 h-4 text-blue-600"
                    data-testid="assign-admin"
                  />
                  <span className="text-sm text-slate-700">Let admin assign</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="assign_option"
                    value="gp"
                    checked={newLead.assign_option === 'gp'}
                    onChange={(e) => {
                      // Auto-pick the GP whose city matches the school's city
                      // so the coordinator doesn't have to hunt through the list.
                      const gps = (teamUsers || []).filter(u => u.is_active && (u.role || '').toLowerCase() === 'growth_partner');
                      const cityLower = (newLead.location || '').trim().toLowerCase();
                      const cityMatch = cityLower
                        ? gps.find(g => (g.city || '').trim().toLowerCase() === cityLower)
                        : null;
                      setNewLead({
                        ...newLead,
                        assign_option: e.target.value,
                        assigned_gp_id: cityMatch ? cityMatch.id : newLead.assigned_gp_id,
                      });
                    }}
                    className="w-4 h-4 text-blue-600"
                    data-testid="assign-gp"
                  />
                  <span className="text-sm text-slate-700">Assign to GP</span>
                </label>
              </div>
              {newLead.assign_option === 'gp' && (() => {
                const gps = (teamUsers || []).filter(u => u.is_active && (u.role || '').toLowerCase() === 'growth_partner');
                const cityLower = (newLead.location || '').trim().toLowerCase();
                const cityMatch = cityLower ? gps.find(g => (g.city || '').trim().toLowerCase() === cityLower) : null;
                return (
                  <div className="mt-3 space-y-1">
                    <label className="block text-xs font-medium text-slate-600">Growth Partner</label>
                    <select
                      value={newLead.assigned_gp_id}
                      onChange={(e) => setNewLead({...newLead, assigned_gp_id: e.target.value})}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                      data-testid="assign-gp-select"
                    >
                      <option value="">— Select a Growth Partner —</option>
                      {gps.length === 0 && <option value="" disabled>No active Growth Partners in the team</option>}
                      {gps.map(gp => (
                        <option key={gp.id} value={gp.id}>
                          {gp.name}{gp.city ? ` · ${gp.city}` : ''}
                        </option>
                      ))}
                    </select>
                    {cityMatch && newLead.assigned_gp_id === cityMatch.id && (
                      <p className="text-xs text-emerald-700">✓ Auto-picked {cityMatch.name} (matches school city {cityMatch.city})</p>
                    )}
                    {cityLower && !cityMatch && (
                      <p className="text-xs text-amber-700">No GP registered for {newLead.location}. Pick manually above.</p>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Send Introduction Email Checkbox */}
            <div className={`rounded-lg p-3 border ${newLead.sendIntroEmail ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 border-slate-200'}`}>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newLead.sendIntroEmail}
                  onChange={(e) => setNewLead({...newLead, sendIntroEmail: e.target.checked})}
                  className="w-4 h-4 text-blue-600 rounded"
                  data-testid="send-intro-email-checkbox"
                />
                <div>
                  <span className="text-sm font-medium text-slate-800">Send introduction email</span>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {newLead.email && !newLead.email.endsWith('@school.oll')
                      ? `Will send to ${newLead.email}`
                      : 'Add a valid email above to enable this'}
                  </p>
                </div>
                <Mail className="w-4 h-4 text-blue-500 ml-auto" />
              </label>
            </div>
            
            <div className="flex gap-3 pt-4 border-t">
              <Button variant="outline" onClick={() => setShowAddForm(false)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleAddLead} className="btn-primary flex-1" data-testid="save-new-school">
                Add Lead
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Send Mail Modal */}
      <Dialog open={!!showEmailModal} onOpenChange={() => setShowEmailModal(null)}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="w-5 h-5 text-blue-600" />
              Send Email — {showEmailModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Email type selector */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Email Type</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: 'brochure', label: 'Offering Brochure PDF', color: 'emerald' },
                  { value: 'introduction', label: 'Introduction', color: 'blue' },
                  { value: 'meeting_confirmation', label: 'Meeting Confirm', color: 'green' },
                  { value: 'proposal', label: 'Proposal', color: 'amber' },
                  { value: 'mou', label: 'MOU / Agreement', color: 'purple' },
                  { value: 'followup', label: 'General Follow-up', color: 'slate' },
                  { value: 'followup_1', label: 'F1: OLL Program', color: 'sky' },
                  { value: 'followup_2', label: 'F2: Partner Schools', color: 'sky' },
                  { value: 'followup_3', label: 'F3: Admissions +15%', color: 'sky' },
                  { value: 'followup_4', label: 'F4: Last Note', color: 'sky' },
                ].map(({ value, label, color }) => (
                  <button
                    key={value}
                    onClick={() => setEmailModalType(value)}
                    className={`text-sm px-3 py-2 rounded-lg border-2 font-medium transition-all ${
                      emailModalType === value
                        ? `bg-${color}-100 border-${color}-500 text-${color}-700`
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                    data-testid={`email-type-${value}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Offering Brochure Selector (personalized with School Name) */}
            {emailModalType === 'brochure' && (() => {
              const selectedBrochures = brochureCatalog.filter(b => emailModalBrochureIds.includes(b.id));
              const totalMb = selectedBrochures.reduce((sum, b) => sum + (Number(b.size_mb) || 0), 0);
              const overLimit = totalMb > 24;
              return (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-emerald-900">
                        Personalized Offering Brochures
                      </p>
                      <p className="text-[11px] text-emerald-700">
                        <strong>{showEmailModal?.school_name}</strong> is automatically stamped inside each brochure PDF.
                      </p>
                    </div>
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${
                      overLimit ? 'bg-red-100 text-red-700' : 'bg-white text-emerald-700 border border-emerald-200'
                    }`}>
                      {emailModalBrochureIds.length} selected · {totalMb.toFixed(1)} MB
                    </span>
                  </div>

                  {showEmailModal?.selected_offerings?.length > 0 && (
                    <div className="text-[11px] text-slate-600 bg-white/80 rounded-lg px-2.5 py-1.5 border border-emerald-100">
                      <span className="font-medium text-slate-700">Lead&apos;s selected offerings:</span>{' '}
                      {showEmailModal.selected_offerings.join(', ')}
                    </div>
                  )}

                  {emailModalBrochuresLoading ? (
                    <div className="py-4 text-center text-xs text-slate-500">Loading offering brochures…</div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {brochureCatalog.map((b) => {
                        const checked = emailModalBrochureIds.includes(b.id);
                        const isMatched = emailModalMatchedBrochureIds.includes(b.id);
                        return (
                          <div
                            key={b.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                              checked
                                ? 'bg-white border-emerald-400 shadow-sm'
                                : 'bg-white/60 border-slate-200 hover:bg-white'
                            }`}
                          >
                            <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!b.available}
                                onChange={() => {
                                  const next = checked
                                    ? emailModalBrochureIds.filter(id => id !== b.id)
                                    : [...emailModalBrochureIds, b.id];
                                  setEmailModalBrochureIds(next);
                                  refreshBrochureEmailPreview(showEmailModal, next, emailModalToEmail, emailModalCustomMsg);
                                }}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                              />
                              <span className="truncate font-medium text-slate-800">{b.label}</span>
                              {isMatched && (
                                <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                                  Matched
                                </span>
                              )}
                              <span className="shrink-0 text-[10px] text-slate-400">
                                {b.size_mb ? `${b.size_mb} MB` : ''}
                              </span>
                            </label>
                            <button
                              type="button"
                              onClick={() => handlePreviewBrochurePdf(b.id)}
                              disabled={!b.available || previewingBrochureId === b.id}
                              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-800 disabled:opacity-50"
                              title={`Preview personalized PDF for ${showEmailModal?.school_name}`}
                            >
                              {previewingBrochureId === b.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                              Preview
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {overLimit && (
                    <p className="text-[11px] text-red-600 font-medium">
                      Total size exceeds 24 MB email attachment limit — please uncheck one or more brochures and send in batches.
                    </p>
                  )}
                </div>
              );
            })()}

            {/* To Email */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">To</label>
              <Input
                value={emailModalToEmail}
                onChange={(e) => setEmailModalToEmail(e.target.value)}
                placeholder="recipient@school.com"
                type="email"
                data-testid="email-modal-to"
              />
              {(!emailModalToEmail || emailModalToEmail.endsWith('@school.oll')) && (
                <p className="text-xs text-amber-600 mt-1">Please enter a valid email address</p>
              )}
            </div>

            {/* Additional recipients / CC / Reply-To */}
            <div className="grid grid-cols-1 gap-2 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Additional recipients (comma-separated)</label>
                <Input
                  value={emailModalAdditionalTo}
                  onChange={(e) => setEmailModalAdditionalTo(e.target.value)}
                  placeholder="colleague@school.com, principal@school.com"
                  data-testid="email-modal-additional-to"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">CC</label>
                  <Input
                    value={emailModalCc}
                    onChange={(e) => setEmailModalCc(e.target.value)}
                    placeholder="me@oll.co, boss@oll.co"
                    data-testid="email-modal-cc"
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">Auto-set to you — edit or add more</p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Reply-To</label>
                  <Input
                    value={emailModalReplyTo}
                    onChange={(e) => setEmailModalReplyTo(e.target.value)}
                    placeholder="me@oll.co"
                    data-testid="email-modal-reply-to"
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">Replies come to you (defaults to info@oll.co if empty)</p>
                </div>
              </div>
            </div>

            {/* Subject */}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Subject</label>
              <Input
                value={emailModalSubject}
                onChange={(e) => setEmailModalSubject(e.target.value)}
                placeholder={emailModalPreviewLoading ? 'Loading preview…' : 'Subject line'}
                data-testid="email-modal-subject"
              />
            </div>

            {/* Custom message (for followup or brochure) */}
            {(emailModalType === 'followup' || emailModalType === 'brochure') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Custom Message (optional)</label>
                <Textarea
                  value={emailModalCustomMsg}
                  onChange={(e) => setEmailModalCustomMsg(e.target.value)}
                  onBlur={() => {
                    if (emailModalType === 'brochure' && showEmailModal) {
                      refreshBrochureEmailPreview(showEmailModal, emailModalBrochureIds, emailModalToEmail, emailModalCustomMsg);
                    }
                  }}
                  placeholder="Add a personal note to include in the email..."
                  className="h-20"
                  data-testid="email-modal-custom-msg"
                />
              </div>
            )}

            {/* Body preview + edit toggle */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-600">Email Body Preview</label>
                <button
                  type="button"
                  onClick={() => setEmailModalEditingBody(v => !v)}
                  className="text-xs text-blue-600 hover:underline"
                  data-testid="email-modal-toggle-edit-body"
                >
                  {emailModalEditingBody ? 'Preview' : 'Edit HTML'}
                </button>
              </div>
              {emailModalPreviewLoading ? (
                <div className="border border-slate-200 rounded-lg h-40 flex items-center justify-center text-xs text-slate-400">
                  Loading preview…
                </div>
              ) : emailModalEditingBody ? (
                <Textarea
                  value={emailModalBodyHtml}
                  onChange={(e) => setEmailModalBodyHtml(e.target.value)}
                  className="h-56 text-xs font-mono"
                  data-testid="email-modal-body-editor"
                />
              ) : (
                <div
                  className="border border-slate-200 rounded-lg max-h-56 overflow-y-auto bg-white p-3 text-sm"
                  data-testid="email-modal-body-preview"
                  dangerouslySetInnerHTML={{ __html: emailModalBodyHtml || '<p class="text-slate-400">Preview will appear here…</p>' }}
                />
              )}
            </div>

            <div className="bg-blue-50 rounded-lg p-3 text-xs text-blue-700">
              <strong>From:</strong> OLL Team &nbsp;|&nbsp; <strong>Reply-to:</strong> {emailModalReplyTo || 'info@oll.co'}
              {emailModalType === 'brochure' && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  {emailModalBrochureIds.length > 0
                    ? `✓ ${emailModalBrochureIds.length} personalized brochure PDF${emailModalBrochureIds.length > 1 ? 's' : ''} will be attached`
                    : 'Select at least 1 brochure above'}
                </span>
              )}
              {emailModalType === 'proposal' && (
                lastProposalPDF?.schoolId === showEmailModal?.id
                  ? <span className="ml-2 text-green-700 font-semibold">&#10003; Proposal PDF will be attached (cached)</span>
                  : <span className="ml-2 text-blue-600">PDF will be auto-generated &amp; attached on send</span>
              )}
              {emailModalType === 'mou' && (
                <span className="ml-2 text-blue-600">MOU PDF will be auto-generated &amp; attached on send</span>
              )}
            </div>

            <div className="flex gap-3 pt-2 border-t">
              <Button variant="outline" onClick={() => setShowEmailModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  if (!emailModalToEmail || emailModalToEmail.endsWith('@school.oll')) {
                    toast.error('Please enter a valid email address');
                    return;
                  }
                  if (emailModalType === 'brochure' && emailModalBrochureIds.length === 0) {
                    toast.error('Please select at least one offering brochure to attach');
                    return;
                  }
                  setEmailModalSending(true);
                  try {
                    const parseEmails = (s) => (s || '').split(',').map(x => x.trim()).filter(Boolean);

                    // Personalized Offering Brochure email flow (PDFs generated & stamped server-side)
                    if (emailModalType === 'brochure') {
                      const res = await fetchClient.post(`${API}/schools/${showEmailModal.id}/send-brochure-email`, {
                        brochure_ids: emailModalBrochureIds,
                        to_email: emailModalToEmail,
                        custom_message: emailModalCustomMsg || undefined,
                        additional_to: parseEmails(emailModalAdditionalTo),
                        cc: parseEmails(emailModalCc),
                        reply_to: emailModalReplyTo || undefined,
                        subject_override: emailModalSubject || undefined,
                        body_override: emailModalBodyHtml || undefined,
                      }, { headers: getAuthHeaders(), timeout: 120000 });
                      toast.success(res.data?.message || `Personalized brochure email sent to ${emailModalToEmail}!`);
                      setShowEmailModal(null);
                      setEmailModalTaskId(null);
                      fetchInquiries();
                      return;
                    }

                    let pdfAttachment = {};

                    // Auto-generate and attach Proposal PDF
                    if (emailModalType === 'proposal') {
                      const proposalData = showEmailModal.proposal_data || showEmailModal.onboarding_data || {};
                      if (lastProposalPDF?.schoolId === showEmailModal?.id) {
                        // Already generated in this session — use cached
                        pdfAttachment = { pdf_base64: lastProposalPDF.base64, pdf_filename: lastProposalPDF.filename };
                      } else {
                        // Auto-generate silently (no download, no upload)
                        const result = await generateProposalDocument(showEmailModal, proposalData, {
                          API, getAuthHeaders, user, toast: () => {}, noDownload: true
                        });
                        if (result?.base64) {
                          pdfAttachment = { pdf_base64: result.base64, pdf_filename: result.filename };
                        }
                      }
                    }

                    // Auto-generate and attach MOU PDF
                    if (emailModalType === 'mou') {
                      const mouData = showEmailModal.onboarding_data || showEmailModal.proposal_data || {};
                      const result = await generateMOUDocument(showEmailModal, mouData, {
                        API, getAuthHeaders, user, toast: () => {}, noDownload: true
                      });
                      if (result?.base64) {
                        pdfAttachment = { pdf_base64: result.base64, pdf_filename: result.filename };
                      }
                    }

                    await fetchClient.post(`${API}/schools/${showEmailModal.id}/send-crm-email`, {
                      email_type: emailModalType,
                      to_email: emailModalToEmail,
                      custom_message: emailModalCustomMsg,
                      meeting_date: showEmailModal.meeting_date,
                      meeting_time: showEmailModal.meeting_time,
                      meeting_mode: showEmailModal.meeting_type,
                      task_id: emailModalTaskId || undefined,
                      // Preview + editable field overrides.
                      additional_to: parseEmails(emailModalAdditionalTo),
                      cc: parseEmails(emailModalCc),
                      reply_to: emailModalReplyTo || undefined,
                      subject_override: emailModalSubject || undefined,
                      body_override: emailModalBodyHtml || undefined,
                      ...pdfAttachment,
                    }, { headers: getAuthHeaders() });
                    const attached = Object.keys(pdfAttachment).length > 0;
                    toast.success(`Email sent to ${emailModalToEmail}${attached ? ' with PDF attached!' : ''}`);
                    setShowEmailModal(null);
                    setEmailModalTaskId(null);
                    fetchInquiries();
                  } catch (err) {
                    toast.error(err?.response?.data?.detail || 'Failed to send email');
                  } finally {
                    setEmailModalSending(false);
                  }
                }}
                disabled={
                  emailModalSending ||
                  !emailModalToEmail ||
                  emailModalToEmail.endsWith('@school.oll') ||
                  (emailModalType === 'brochure' && emailModalBrochureIds.length === 0)
                }
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white"
                data-testid="send-email-confirm-btn"
              >
                {emailModalSending ? (
                  <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Sending...</>
                ) : (
                  <><Send className="w-4 h-4 mr-1" /> Send Email</>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Interactive Offering Proposal Studio Modal (Generate Proposal -> View, Edit & Send Mail) */}
      <SchoolProposalModal
        open={!!showProposalModal}
        school={showProposalModal?.school || null}
        initialData={showProposalModal?.initialData || null}
        onClose={() => setShowProposalModal(null)}
        API={API}
        getAuthHeaders={getAuthHeaders}
        user={user}
        toast={toast}
        onSent={() => fetchInquiries()}
        onEditLead={(s) => {
          setShowProposalModal(null);
          openEditLeadModal(s);
        }}
      />

      {/* AI Insights Modal (Leads & Meeting Done) */}
      <SchoolAIInsightsModal
        school={aiInsightsSchool}
        onClose={() => setAiInsightsSchool(null)}
        API={API}
        getAuthHeaders={getAuthHeaders}
        onSchoolUpdated={(updated) => {
          if (updated) {
            setAiInsightsSchool(updated);
            if (viewInquiry?.id === updated.id) {
              setViewInquiry(updated);
            }
          }
          fetchInquiries({ background: true, force: true });
        }}
        onUseInProposal={(targetSchool, recs) => {
          const recTitles = (recs || []).map((r) => r.title).filter(Boolean);
          const existingSel = Array.isArray(targetSchool.selected_offerings) ? targetSchool.selected_offerings : [];
          const mergedSel = Array.from(new Set([...existingSel, ...recTitles]));
          setAiInsightsSchool(null);
          openEditLeadModal({
            ...targetSchool,
            selected_offerings: mergedSel,
            proposal_data: {
              ...(targetSchool.proposal_data || {}),
              selected_offerings: mergedSel,
              offering: targetSchool.proposal_data?.offering || recTitles[0] || '',
            },
          });
        }}
      />

      {/* Comment Modal */}
      <Dialog open={!!showCommentModal} onOpenChange={() => setShowCommentModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Notes & Comments - {showCommentModal?.school_name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {showCommentModal?.notes && (
              <div className="bg-amber-50 rounded-lg p-3">
                <p className="text-xs text-amber-600 font-medium mb-1">Notes</p>
                <p className="text-sm text-amber-900 whitespace-pre-line">{showCommentModal.notes}</p>
              </div>
            )}
            {showCommentModal?.comments?.length > 0 && (
              <div className="max-h-[200px] overflow-y-auto space-y-2">
                <h4 className="text-sm font-medium text-slate-700">Previous Comments & Notes</h4>
                {showCommentModal.comments.map((comment, idx) => (
                  <div key={idx} className="bg-slate-50 rounded-lg p-3">
                    <p className="text-sm text-slate-700">{comment.text}</p>
                    <div className="flex items-center gap-2 mt-2 text-xs text-slate-500">
                      <span>{comment.author}</span>
                      <span>•</span>
                      <span>{comment.created_at ? format(new Date(comment.created_at), 'MMM d, yyyy h:mm a') : '-'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Add a note / comment (synced everywhere)..."
              className="min-h-[100px]"
              data-testid="school-comment-input"
            />
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowCommentModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleAddComment} className="flex-1 bg-[#D63031] hover:bg-[#b52828]" data-testid="submit-school-comment">
                <Send className="w-4 h-4 mr-2" />
                Save Note / Comment
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Assign Lead Modal */}
      <Dialog open={!!showAssignModal} onOpenChange={() => setShowAssignModal(null)}>
        <DialogContent className="max-w-md max-h-[90vh]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-indigo-600" />
              {showAssignModal?.assigned_to ? 'Reassign Lead' : 'Assign Lead'} - {showAssignModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {showAssignModal?.assigned_to && (
              <div className="bg-indigo-50 rounded-lg p-3">
                <p className="text-sm text-indigo-700">
                  Currently assigned to: <strong>{getAssignedUserName(showAssignModal.assigned_to) || 'Unknown'}</strong>
                </p>
              </div>
            )}
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Select Team Member</p>
              <div className="max-h-64 overflow-y-auto space-y-2">
                {teamUsers.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4 text-center">No team members found.</p>
                ) : (
                  teamUsers.filter(u => u.is_active).map(teamUser => (
                    <button
                      key={teamUser.id}
                      onClick={() => handleAssignLead(teamUser.id)}
                      className={`w-full p-3 rounded-lg border text-left transition-all hover:border-indigo-300 hover:bg-indigo-50 ${
                        showAssignModal?.assigned_to === teamUser.id 
                          ? 'border-indigo-500 bg-indigo-50' 
                          : 'border-slate-200'
                      }`}
                      data-testid={`school-assign-to-${teamUser.id}`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium text-slate-900">{teamUser.name}</p>
                          <p className="text-xs text-slate-500">{teamUser.email}</p>
                        </div>
                        {showAssignModal?.assigned_to === teamUser.id && (
                          <span className="text-xs px-2 py-1 bg-indigo-100 text-indigo-700 rounded">Current</span>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowAssignModal(null)} className="flex-1">
                Cancel
              </Button>
              {showAssignModal?.assigned_to && (
                <Button 
                  variant="outline" 
                  onClick={() => handleAssignLead('')}
                  className="flex-1 text-red-600 border-red-200 hover:bg-red-50"
                >
                  Unassign
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Followup Modal */}
      <Dialog open={!!showFollowupModal} onOpenChange={() => { setShowFollowupModal(null); setMeetingDoneEmailState({ selectedTemplate: null, subject: '', body_html: '', sending: false, sent: false }); }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-cyan-600" />
              Schedule Followup - {showFollowupModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Scheduled Followup Emails Section */}
            {(showFollowupModal?.status === 'new' || showFollowupModal?.status === 'lead') && showFollowupModal?.followup_tasks?.length > 0 && (
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                <h4 className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-blue-600" />
                  Scheduled Followup Emails ({showFollowupModal.followup_tasks.filter(t => t.status === 'completed').length}/{showFollowupModal.followup_tasks.length} completed)
                </h4>
                <div className="space-y-2">
                  {showFollowupModal.followup_tasks.map((task) => {
                    const labels = { followup_1: 'F1: OLL Program', followup_2: 'F2: Partner Schools', followup_3: 'F3: Admissions +15%', followup_4: 'F4: Last Note' };
                    return (
                      <div key={task.id} className="flex items-center gap-2 bg-white rounded-lg px-3 py-2 border border-slate-100">
                        <span className="text-xs font-semibold text-slate-700 flex-1 truncate">{labels[task.email_type] || task.email_type}</span>
                        <Popover>
                          <PopoverTrigger asChild>
                            <button className="text-xs text-slate-500 hover:text-blue-600 flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-50">
                              <CalendarClock className="w-3 h-3" />
                              {format(new Date(task.scheduled_date), 'dd MMM')}
                            </button>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="end">
                            <CalendarComponent 
                              mode="single" 
                              selected={new Date(task.scheduled_date)} 
                              onSelect={(d) => { if(d) handleUpdateFollowupDate(showFollowupModal.id, task.id, d); }} 
                            />
                          </PopoverContent>
                        </Popover>
                        <select
                          value={task.status === 'sent' ? 'completed' : task.status}
                          onChange={(e) => handleUpdateFollowupStatus(showFollowupModal.id, task.id, e.target.value)}
                          className="text-xs px-2 py-1 rounded border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                          data-testid={`followup-status-${task.id}`}
                        >
                          <option value="pending">Pending</option>
                          <option value="completed">Completed</option>
                        </select>
                        <button
                          className="text-xs px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-50"
                          disabled={task.status === 'sent' || task.status === 'completed'}
                          onClick={() => handleSendFollowupEmail(showFollowupModal, task)}
                          data-testid={`send-followup-${task.id}`}
                        >
                          {task.status === 'sent' || task.status === 'completed' ? 'Sent' : 'Send'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Meeting Done Follow-up Email Templates */}
            {showFollowupModal?.status === 'meeting_done' && (
              <div className="bg-purple-50 rounded-lg p-3 border border-purple-200">
                <h4 className="text-sm font-semibold text-purple-800 mb-3 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-purple-600" />
                  Send Follow-up Email
                  {meetingDoneEmailState.sent && (
                    <span className="ml-auto text-xs font-medium text-green-700 bg-green-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> Sent
                    </span>
                  )}
                </h4>

                {!meetingDoneEmailState.selectedTemplate ? (
                  /* Template picker */
                  <div className="space-y-2">
                    {[
                      { key: 'next_steps', label: 'Next Steps for Your School', desc: 'Outlines the 5-step onboarding roadmap after the meeting', color: 'border-blue-200 hover:border-blue-400 hover:bg-blue-50' },
                      { key: 'confirmation', label: 'Confirmation Reminder', desc: 'Gentle nudge to confirm enrollment — with urgency cue', color: 'border-violet-200 hover:border-violet-400 hover:bg-violet-50' },
                      { key: 'custom', label: 'Custom Message', desc: 'Write your own subject and email body', color: 'border-slate-200 hover:border-slate-400 hover:bg-slate-50' },
                    ].map(({ key, label, desc, color }) => (
                      <button
                        key={key}
                        data-testid={`email-template-${key}`}
                        onClick={() => {
                          const tpl = buildMeetingDoneTemplate(key, showFollowupModal.school_name, showFollowupModal.contact_name);
                          setMeetingDoneEmailState(prev => ({ ...prev, selectedTemplate: key, subject: tpl.subject, body_html: tpl.body_html, sent: false }));
                        }}
                        className={`w-full text-left px-3 py-2.5 rounded-lg border bg-white transition-all ${color}`}
                      >
                        <p className="text-sm font-semibold text-slate-800">{label}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{desc}</p>
                      </button>
                    ))}
                  </div>
                ) : (
                  /* Edit & Send view */
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                      <Input
                        value={meetingDoneEmailState.subject}
                        onChange={(e) => setMeetingDoneEmailState(prev => ({ ...prev, subject: e.target.value }))}
                        placeholder="Email subject"
                        data-testid="followup-email-subject"
                        className="text-sm"
                      />
                    </div>
                    {meetingDoneEmailState.selectedTemplate === 'custom' ? (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Email Body (HTML)</label>
                        <Textarea
                          value={meetingDoneEmailState.body_html}
                          onChange={(e) => setMeetingDoneEmailState(prev => ({ ...prev, body_html: e.target.value }))}
                          placeholder="Write your email body here..."
                          className="min-h-[100px] text-sm font-mono"
                          data-testid="followup-email-body"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Preview</label>
                        <div className="bg-white rounded-lg border border-slate-200 p-3 max-h-[140px] overflow-y-auto text-xs text-slate-600 leading-relaxed">
                          <div dangerouslySetInnerHTML={{ __html: meetingDoneEmailState.body_html }} />
                        </div>
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setMeetingDoneEmailState(prev => ({ ...prev, selectedTemplate: null, subject: '', body_html: '' }))}
                        className="text-xs"
                        data-testid="followup-email-back"
                      >
                        <X className="w-3 h-3 mr-1" /> Back
                      </Button>
                      <Button
                        size="sm"
                        onClick={handleSendMeetingDoneEmail}
                        disabled={meetingDoneEmailState.sending}
                        className="flex-1 bg-purple-600 hover:bg-purple-700 text-xs"
                        data-testid="followup-email-send"
                      >
                        <Send className="w-3 h-3 mr-1" />
                        {meetingDoneEmailState.sending ? 'Sending...' : 'Send Email'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {showFollowupModal?.followup_date && (
              <div className="bg-cyan-50 rounded-lg p-3">
                <p className="text-sm text-cyan-700">
                  Current followup: <strong>{showFollowupModal.followup_date}</strong>
                  {showFollowupModal.followup_type && (
                    <span className="ml-2 px-2 py-0.5 bg-cyan-100 rounded text-xs">
                      {showFollowupModal.followup_type === 'meeting' ? 'Meeting' : 'Message'}
                    </span>
                  )}
                </p>
                {showFollowupModal.followup_comment && (
                  <p className="text-xs text-cyan-600 mt-1">{showFollowupModal.followup_comment}</p>
                )}
              </div>
            )}

            {/* Followup Type Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-3">Followup Type</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setFollowupData(prev => ({...prev, followup_type: 'message', time: '', mode: '', meeting_link: '', address: ''}))}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    followupData.followup_type === 'message' 
                      ? 'border-cyan-500 bg-cyan-50 text-cyan-700' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <MessageSquare className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">Message</span>
                  <span className="block text-xs text-slate-500">Call/WhatsApp/Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFollowupData(prev => ({...prev, followup_type: 'meeting'}))}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    followupData.followup_type === 'meeting' 
                      ? 'border-cyan-500 bg-cyan-50 text-cyan-700' 
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Calendar className="w-5 h-5 mx-auto mb-1" />
                  <span className="block text-sm font-medium">Meeting</span>
                  <span className="block text-xs text-slate-500">Online/In-person</span>
                </button>
              </div>
            </div>

            {/* Date Selector - shown for both */}
            {followupData.followup_type && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Date</label>
              <div className="flex justify-center">
                <CalendarComponent
                  mode="single"
                  selected={followupData.date}
                  onSelect={(date) => setFollowupData(prev => ({...prev, date}))}
                  disabled={(date) => date < startOfDay(new Date())}
                  className="rounded-xl border border-slate-200"
                />
              </div>
            </div>
            )}

            {/* Meeting Mode - only for meetings */}
            {followupData.followup_type === 'meeting' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Mode</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFollowupData(prev => ({...prev, mode: 'online', address: ''}))}
                    className={`p-3 rounded-lg border text-center transition-all ${
                      followupData.mode === 'online' 
                        ? 'border-green-500 bg-green-50 text-green-700' 
                        : 'border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <Video className="w-5 h-5 mx-auto mb-1" />
                    <span className="block text-sm font-medium">Online</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFollowupData(prev => ({...prev, mode: 'offline', meeting_link: ''}))}
                    className={`p-3 rounded-lg border text-center transition-all ${
                      followupData.mode === 'offline' 
                        ? 'border-green-500 bg-green-50 text-green-700' 
                        : 'border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <MapPin className="w-5 h-5 mx-auto mb-1" />
                    <span className="block text-sm font-medium">In-Person</span>
                  </button>
                </div>
              </div>
            )}

            {/* Meeting Link - for online meetings */}
            {followupData.followup_type === 'meeting' && followupData.mode === 'online' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Link *</label>
                <Input
                  value={followupData.meeting_link}
                  onChange={(e) => setFollowupData(prev => ({...prev, meeting_link: e.target.value}))}
                  placeholder="Enter meeting link (Zoom, Google Meet, etc.)"
                  data-testid="meeting-link-input"
                />
              </div>
            )}

            {/* Address - for offline meetings */}
            {followupData.followup_type === 'meeting' && followupData.mode === 'offline' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Address *</label>
                <Textarea
                  value={followupData.address}
                  onChange={(e) => setFollowupData(prev => ({...prev, address: e.target.value}))}
                  placeholder="Enter meeting location/address"
                  className="min-h-[60px]"
                  data-testid="meeting-address-input"
                />
              </div>
            )}

            {/* Time Selector - only for meetings */}
            {followupData.followup_type === 'meeting' && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Time</label>
              <div className="grid grid-cols-4 gap-2">
                {TIME_SLOTS.map(time => (
                  <button
                    key={time}
                    type="button"
                    className={`p-2 rounded-lg border text-sm font-medium transition-all ${
                      followupData.time === time 
                        ? 'border-cyan-500 bg-cyan-100 text-cyan-700' 
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                    onClick={() => setFollowupData(prev => ({...prev, time}))}
                  >
                    {time}
                  </button>
                ))}
              </div>
            </div>
            )}

            {/* Note - shown for both */}
            {followupData.followup_type && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Followup Note</label>
              <Textarea
                value={followupData.comment}
                onChange={(e) => setFollowupData(prev => ({...prev, comment: e.target.value}))}
                placeholder="Add a note for this followup..."
                className="min-h-[80px]"
                data-testid="followup-comment"
              />
            </div>
            )}
            
            {/* Auto Email Checkbox - shown for both */}
            {followupData.followup_type && (
            <div className="flex items-start gap-3 p-3 bg-blue-50 rounded-lg border border-blue-100">
              <input
                type="checkbox"
                id="auto_email_followup"
                checked={followupData.auto_email}
                onChange={(e) => setFollowupData(prev => ({...prev, auto_email: e.target.checked}))}
                className="mt-0.5 h-5 w-5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                data-testid="auto-email-checkbox"
              />
              <label htmlFor="auto_email_followup" className="cursor-pointer">
                <span className="text-sm font-medium text-slate-700 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-blue-600" />
                  Send AI-generated followup email
                </span>
                <span className="text-xs text-slate-500 block mt-0.5">
                  Personalized email will be sent at 9 AM on {followupData.date ? format(followupData.date, 'MMM d, yyyy') : 'the followup date'}
                </span>
                {!showFollowupModal?.email && (
                  <span className="text-xs text-orange-600 block mt-1">
                    ⚠️ No email address on file for this school
                  </span>
                )}
              </label>
            </div>
            )}
            
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => { setShowFollowupModal(null); setMeetingDoneEmailState({ selectedTemplate: null, subject: '', body_html: '', sending: false, sent: false }); }} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleAddFollowup} className="flex-1 bg-cyan-600 hover:bg-cyan-700" data-testid="submit-followup">
                <Clock className="w-4 h-4 mr-2" />
                Set Followup
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* School Onboarding Modal */}
      <Dialog open={!!showOnboardModal} onOpenChange={() => { setShowOnboardModal(null); setExtraStudentsEntries([]); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-green-600" />
              Conversion Details: {showOnboardModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4">
            {/* Reference Data from Previous Stages */}
            {(showOnboardModal?.quoted_price || showOnboardModal?.notes || showOnboardModal?.selected_offerings?.length > 0) && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                <h4 className="text-sm font-medium text-blue-800 mb-2">Reference from Previous Stages</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                  {showOnboardModal?.quoted_price && (
                    <div>
                      <p className="text-blue-600 text-xs">Quoted Price</p>
                      <p className="font-medium">₹{Number(showOnboardModal.quoted_price).toLocaleString()}</p>
                    </div>
                  )}
                  {showOnboardModal?.selected_offerings?.length > 0 && (
                    <div>
                      <p className="text-blue-600 text-xs">Selected Offerings</p>
                      <p className="font-medium">{showOnboardModal.selected_offerings.join(', ')}</p>
                    </div>
                  )}
                  {showOnboardModal?.meeting_date && (
                    <div>
                      <p className="text-blue-600 text-xs">Last Meeting</p>
                      <p className="font-medium">{format(new Date(showOnboardModal.meeting_date), 'dd MMM yyyy')}</p>
                    </div>
                  )}
                </div>
                {showOnboardModal?.notes && (
                  <details className="mt-2">
                    <summary className="text-xs text-blue-600 cursor-pointer hover:underline">View Meeting Notes</summary>
                    <p className="text-xs text-slate-600 mt-1 whitespace-pre-wrap max-h-32 overflow-y-auto bg-white p-2 rounded border">
                      {showOnboardModal.notes}
                    </p>
                  </details>
                )}
              </div>
            )}

            {/* Offering Selection */}
            <div>
              <label className="text-sm font-medium text-slate-700">Select Offering *</label>
              <select
                value={onboardData.offering}
                onChange={(e) => setOnboardData(prev => ({ ...prev, offering: e.target.value }))}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
              >
                <option value="">Select from offerings</option>
                {renderOfferingSelectOptions()}
              </select>
            </div>
            
            {/* New Fields: Book Type, Kit Type, Training Type */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-sm font-medium text-slate-700">Book Type</label>
                <select
                  value={onboardData.book_type}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, book_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                >
                  <option value="">Select book type</option>
                  <option value="individual_books">Individual Books</option>
                  <option value="no_books">No Books</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Kit Type *</label>
                <select
                  value={onboardData.kit_type}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, kit_type: e.target.value, lab_kit_count: e.target.value !== 'lab_setup' ? '' : prev.lab_kit_count }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                >
                  <option value="">Select kit type</option>
                  <option value="lab_setup">Lab Kit</option>
                  <option value="individual">Individual Kit</option>
                  <option value="no_kit">No Kit</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Training Type *</label>
                <select
                  value={onboardData.training_type}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, training_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                >
                  <option value="">Select training type</option>
                  <option value="student_training">OLL Teacher Training</option>
                  <option value="teacher_training">Teacher Training</option>
                </select>
              </div>
            </div>

            {/* Course Type, Model & Lab Kit Count */}
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="text-sm font-medium text-slate-700">Course Type</label>
                <select
                  value={onboardData.course_type || ''}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, course_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="onboard-course-type"
                >
                  <option value="">Select course type</option>
                  <option value="only_robotics">Only Robotics</option>
                  <option value="robotics_coding_ai">Robotics, Coding & AI</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Model</label>
                <select
                  value={onboardData.model || ''}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, model: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="onboard-model"
                >
                  <option value="">Select model</option>
                  <option value="In Timetable">In Timetable</option>
                  <option value="After School">After School</option>
                </select>
              </div>
              {onboardData.kit_type === 'lab_setup' && (
                <>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Kit Ratio</label>
                    <select
                      value={onboardData.kit_ratio || '1:2'}
                      onChange={(e) => {
                        const nextRatio = e.target.value;
                        setOnboardData(prev => {
                          const students = calcOnboardingPricing(prev).totalStudents || parseInt(showOnboardModal?.student_count, 10) || 0;
                          const computed = calcKitsFromStudents(students, nextRatio);
                          return {
                            ...prev,
                            kit_ratio: nextRatio,
                            lab_kit_count: computed !== '' ? String(computed) : prev.lab_kit_count,
                          };
                        });
                      }}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                      data-testid="onboard-kit-ratio"
                    >
                      {KIT_RATIO_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">No. of Lab Kits *</label>
                    <Input
                      type="number"
                      min="1"
                      placeholder="Enter number of lab kits"
                      value={onboardData.lab_kit_count || ''}
                      onChange={(e) => setOnboardData(prev => ({ ...prev, lab_kit_count: e.target.value }))}
                      className="h-10"
                      data-testid="onboard-lab-kit-count"
                    />
                  </div>
                </>
              )}
            </div>

            {/* MOU Upload */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <label className="text-sm font-medium text-blue-800 flex items-center gap-2">
                <Upload className="w-4 h-4" />
                MOU Document (Optional)
              </label>
              <div className="mt-2">
                {onboardData.mou_url ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-green-700 flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4" />
                      MOU uploaded
                    </span>
                    <a 
                      href={getProxyUrl(onboardData.mou_url)} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="text-xs text-blue-600 underline"
                    >
                      View
                    </a>
                    <button 
                      onClick={() => setOnboardData(prev => ({ ...prev, mou_url: '' }))}
                      className="text-xs text-red-600 underline"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept=".pdf,.doc,.docx,image/*"
                      onChange={(e) => handleMOUUpload(e.target.files[0])}
                      className="text-sm"
                      disabled={uploadingMOU}
                    />
                    {uploadingMOU && (
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Pricing Type Selection */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
              <label className="text-sm font-medium text-amber-800 flex items-center gap-2 mb-3">
                <DollarSign className="w-4 h-4" />
                Pricing Type *
              </label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="onboard_pricing_type"
                    value="per_student"
                    checked={onboardData.pricing_type === 'per_student'}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm text-slate-700">Per Student</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="onboard_pricing_type"
                    value="fixed"
                    checked={onboardData.pricing_type === 'fixed'}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm text-slate-700">Fixed Price</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="onboard_pricing_type"
                    value="both"
                    checked={onboardData.pricing_type === 'both'}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-sm text-slate-700">Both</span>
                </label>
              </div>
            </div>

            {/* Fixed Price Input */}
            {(onboardData.pricing_type === 'fixed' || onboardData.pricing_type === 'both') && (
              <div>
                <label className="text-sm font-medium text-slate-700">Fixed Price Amount (₹)</label>
                <Input
                  type="number"
                  placeholder="Enter fixed price amount"
                  value={onboardData.fixed_price}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, fixed_price: e.target.value }))}
                  className="mt-1"
                />
              </div>
            )}

            {/* Grade-wise Pricing */}
            {(onboardData.pricing_type === 'per_student' || onboardData.pricing_type === 'both') && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-medium text-slate-700">Grade-wise Student Count & Pricing</label>
                <Button variant="ghost" size="sm" onClick={addGradePricing} className="text-blue-600">
                  <Plus className="w-4 h-4 mr-1" /> Add Grade
                </Button>
              </div>
              <div className="space-y-2">
                {onboardData.grade_pricing.map((gp, idx) => (
                  <div key={idx} className="grid grid-cols-4 gap-2">
                    <Input
                      placeholder="Grade (e.g., 1-5)"
                      value={gp.grade}
                      onChange={(e) => updateGradePricing(idx, 'grade', e.target.value)}
                    />
                    <Input
                      type="number"
                      placeholder="No. of students"
                      value={gp.students}
                      onChange={(e) => updateGradePricing(idx, 'students', e.target.value)}
                    />
                    <Input
                      type="number"
                      placeholder="Price/student"
                      value={gp.price_per_student}
                      onChange={(e) => updateGradePricing(idx, 'price_per_student', e.target.value)}
                    />
                    <div className="flex items-center justify-center text-sm text-slate-600">
                      ₹{((parseInt(gp.students) || 0) * (parseFloat(gp.price_per_student) || 0)).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-2 p-2 bg-green-50 rounded-lg text-sm">
                <span className="font-medium">Per-Student Total: </span>
                {onboardData.grade_pricing.reduce((sum, g) => sum + (parseInt(g.students) || 0), 0)} students • 
                ₹{onboardData.grade_pricing.reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0).toLocaleString()}
              </div>
            </div>
            )}

            {/* Extra Students — only shown when we have a live school (converted/active/renewed) */}
            {showOnboardModal?.id && ['converted', 'active', 'renewed', 'renewal_meeting'].includes(showOnboardModal?.status) && (
              <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-4 space-y-3" data-testid="extra-students-section">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-sm font-semibold text-amber-800">Add Extra Students (mid-contract)</label>
                    <p className="text-xs text-amber-700/80 mt-0.5">Adds a new pending payment tranche in the Orders section for the delta. Doesn't touch the tranches you already have above.</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => addExtraStudentEntry()} className="border-amber-300 text-amber-700 hover:bg-amber-100" data-testid="add-extra-students-btn">
                    <Plus className="w-4 h-4 mr-1" /> Add Batch
                  </Button>
                </div>
                {extraStudentsEntries.length === 0 && (
                  <div className="text-center text-xs text-amber-700/60 py-2">No extra-student batches queued. Click "Add Batch" to append one.</div>
                )}
                {extraStudentsEntries.map((e, idx) => {
                  const amount = (Number(e.students) || 0) * (Number(e.price_per_student) || 0);
                  const existingGrades = (onboardData.grade_pricing || []).map(g => g.grade).filter(Boolean);
                  return (
                    <div key={idx} className="bg-white rounded-lg p-3 border border-amber-100">
                      <div className="grid grid-cols-6 gap-2 items-center">
                        <div className="col-span-2">
                          <label className="block text-xs text-slate-500 mb-1">Grade</label>
                          <Input
                            list={`grade-suggest-${idx}`}
                            placeholder="Grade 3"
                            value={e.grade}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'grade', ev.target.value)}
                            className="h-9"
                            data-testid={`extra-students-${idx}-grade`}
                          />
                          <datalist id={`grade-suggest-${idx}`}>
                            {existingGrades.map((g) => <option key={g} value={g} />)}
                          </datalist>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Students</label>
                          <Input
                            type="number"
                            value={e.students}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'students', ev.target.value)}
                            placeholder="10"
                            className="h-9"
                            data-testid={`extra-students-${idx}-count`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">₹ / student</label>
                          <Input
                            type="number"
                            value={e.price_per_student}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'price_per_student', ev.target.value)}
                            placeholder="1000"
                            className="h-9"
                            data-testid={`extra-students-${idx}-price`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Due date</label>
                          <Input
                            type="date"
                            value={e.date}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'date', ev.target.value)}
                            className="h-9"
                          />
                        </div>
                        <div className="text-right">
                          <Button variant="ghost" size="sm" onClick={() => removeExtraStudentEntry(idx)} className="text-red-500">
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-6 gap-2 mt-2 items-center">
                        <div className="col-span-4">
                          <Input
                            value={e.notes}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'notes', ev.target.value)}
                            placeholder="Notes (optional)"
                            className="h-9"
                          />
                        </div>
                        <label className="col-span-2 flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!e.increment_existing}
                            onChange={(ev) => updateExtraStudentEntry(idx, 'increment_existing', ev.target.checked)}
                          />
                          Bump existing grade row (else adds as "(Extra)")
                        </label>
                      </div>
                      <div className="mt-2 text-sm font-semibold text-amber-800 text-right">
                        Tranche amount: ₹{amount.toLocaleString()}
                      </div>
                    </div>
                  );
                })}
                {extraStudentsEntries.length > 0 && (
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-amber-200">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setExtraStudentsEntries([])}
                      disabled={savingExtraStudents}
                    >
                      Clear
                    </Button>
                    <Button
                      size="sm"
                      className="bg-amber-600 hover:bg-amber-700 text-white"
                      disabled={savingExtraStudents}
                      onClick={async () => {
                        try {
                          await submitExtraStudents(showOnboardModal.id);
                          fetchInquiries();
                        } catch (e) { /* toast already shown */ }
                      }}
                      data-testid="save-extra-students-btn"
                    >
                      {savingExtraStudents ? 'Saving…' : 'Save Extra Students'}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Grand Total */}
            <div className="bg-green-100 border border-green-300 rounded-lg p-3" data-testid="onboard-grand-total-box">
              {(() => {
                const { programBase, additionalCost, subtotal, gstAmt, grandTotal } = calcOnboardingPricing(onboardData);
                return (
                  <div className="space-y-1">
                    {additionalCost > 0 && (
                      <>
                        <div className="flex justify-between items-center text-sm text-green-800">
                          <span>Program Cost:</span>
                          <span>₹{programBase.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between items-center text-sm text-green-800">
                          <span>Additional Services / Components:</span>
                          <span>+ ₹{additionalCost.toLocaleString()}</span>
                        </div>
                      </>
                    )}
                    <div className={`flex justify-between items-center ${additionalCost > 0 ? 'border-t border-green-300 pt-1' : ''}`}>
                      <span className="font-semibold text-green-800">{gstAmt > 0 ? 'Subtotal:' : 'Grand Total:'}</span>
                      <span className="font-bold text-lg text-green-800">₹{subtotal.toLocaleString()}</span>
                    </div>
                    {gstAmt > 0 && (
                      <>
                        <div className="flex justify-between items-center text-sm text-green-700 mt-1">
                          <span>+ GST @ 18% (Exclusive):</span>
                          <span>₹{gstAmt.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between items-center border-t border-green-300 mt-1 pt-1">
                          <span className="font-bold text-green-800">Grand Total (incl. GST):</span>
                          <span className="font-bold text-lg text-green-800">₹{grandTotal.toLocaleString()}</span>
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* School Share */}
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
              <label className="text-sm font-medium text-purple-800 mb-2 block">School Share (Revenue Sharing)</label>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Type</label>
                  <select
                    value={onboardData.school_share_type}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, school_share_type: e.target.value }))}
                    className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="none">None</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="amount">Fixed Amount (₹)</option>
                  </select>
                </div>
                {onboardData.school_share_type !== 'none' && (
                  <>
                    <div>
                      <label className="text-xs text-slate-500">Calculation</label>
                      <select
                        value={onboardData.school_share_calc}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, school_share_calc: e.target.value }))}
                        className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                      >
                        <option value="lumpsum">Lumpsum</option>
                        <option value="per_student">Per Student</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-slate-500">
                        {onboardData.school_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                      </label>
                      <Input
                        type="number"
                        placeholder={onboardData.school_share_type === 'percentage' ? '10' : '5000'}
                        value={onboardData.school_share_value}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, school_share_value: e.target.value }))}
                        className="h-9"
                      />
                    </div>
                  </>
                )}
              </div>
              {onboardData.school_share_type !== 'none' && onboardData.school_share_value && (
                <div className="mt-2 p-2 bg-purple-100 rounded text-sm">
                  <span className="font-medium text-purple-800">Calculated School Share: ₹</span>
                  <span className="font-bold text-purple-900">
                    {(() => {
                      const { totalStudents, subtotal: grandTotal } = calcOnboardingPricing(onboardData);
                      const shareValue = parseFloat(onboardData.school_share_value) || 0;
                      if (onboardData.school_share_type === 'percentage') {
                        return ((shareValue / 100) * grandTotal).toLocaleString();
                      } else {
                        if (onboardData.school_share_calc === 'per_student') {
                          return (shareValue * totalStudents).toLocaleString();
                        }
                        return shareValue.toLocaleString();
                      }
                    })()}
                  </span>
                </div>
              )}
            </div>

            {/* GP Share */}
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <label className="text-sm font-medium text-orange-800 mb-2 block">Growth Partner (GP) Share</label>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Type</label>
                  <select
                    value={onboardData.gp_share_type}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, gp_share_type: e.target.value }))}
                    className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                  >
                    <option value="none">None</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="amount">Fixed Amount (₹)</option>
                  </select>
                </div>
                {onboardData.gp_share_type !== 'none' && (
                  <>
                    <div>
                      <label className="text-xs text-slate-500">Calculation</label>
                      <select
                        value={onboardData.gp_share_calc}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, gp_share_calc: e.target.value }))}
                        className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                      >
                        <option value="lumpsum">Lumpsum</option>
                        <option value="per_student">Per Student</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-slate-500">
                        {onboardData.gp_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                      </label>
                      <Input
                        type="number"
                        placeholder={onboardData.gp_share_type === 'percentage' ? '5' : '2000'}
                        value={onboardData.gp_share_value}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, gp_share_value: e.target.value }))}
                        className="h-9"
                      />
                    </div>
                  </>
                )}
              </div>
              {onboardData.gp_share_type !== 'none' && onboardData.gp_share_value && (
                <div className="mt-2 p-2 bg-orange-100 rounded text-sm">
                  <span className="font-medium text-orange-800">Calculated GP Share: ₹</span>
                  <span className="font-bold text-orange-900">
                    {(() => {
                      const { totalStudents, subtotal: grandTotal } = calcOnboardingPricing(onboardData);
                      const shareValue = parseFloat(onboardData.gp_share_value) || 0;
                      if (onboardData.gp_share_type === 'percentage') {
                        return ((shareValue / 100) * grandTotal).toLocaleString();
                      } else {
                        if (onboardData.gp_share_calc === 'per_student') {
                          return (shareValue * totalStudents).toLocaleString();
                        }
                        return shareValue.toLocaleString();
                      }
                    })()}
                  </span>
                </div>
              )}
            </div>

            {/* School Contacts (unified with Primary Contact selection) */}
            <SchoolContactsEditor
              contacts={onboardData.school_contacts}
              onChange={(nextContacts) => setOnboardData(prev => ({ ...prev, school_contacts: nextContacts }))}
              testidPrefix="onboard-contact"
              requireRole
            />


            {/* School Address */}
            <div>
              <label className="text-sm font-medium text-slate-700">School Address</label>
              <div className="mt-1">
                <SchoolMapPicker
                  value={{
                    address: onboardData.school_address || '',
                    latitude: onboardData.latitude,
                    longitude: onboardData.longitude,
                    geofence_radius: onboardData.geofence_radius || 500,
                  }}
                  onChange={(loc) => setOnboardData(prev => ({
                    ...prev,
                    school_address: loc.address,
                    latitude: loc.latitude,
                    longitude: loc.longitude,
                    geofence_radius: loc.geofence_radius,
                  }))}
                />
              </div>
            </div>

            {/* Add-on Product / Service (Additional Services / Components) */}
            <div>
              <AdditionalServicesEditor
                services={onboardData.additional_services}
                onChange={(rows) => setOnboardData(prev => ({ ...prev, additional_services: rows }))}
                title="Add-on Product / Service"
                testidPrefix="onboard-addons"
              />
              {(() => {
                const { programBase, additionalCost, subtotal, gstAmt, grandTotal } = calcOnboardingPricing(onboardData);
                return (
                  <div className="mt-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-1" data-testid="onboard-final-price-summary">
                    <div className="flex justify-between text-slate-700">
                      <span>Program Price:</span>
                      <span className="font-medium">₹{programBase.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Additional Cost Total:</span>
                      <span className="font-medium">+ ₹{additionalCost.toLocaleString()}</span>
                    </div>
                    {gstAmt > 0 && (
                      <>
                        <div className="flex justify-between text-slate-700 border-t border-emerald-200 pt-1">
                          <span>Subtotal:</span>
                          <span className="font-medium">₹{subtotal.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-orange-700">
                          <span>GST @ 18% (Exclusive):</span>
                          <span className="font-medium">+ ₹{gstAmt.toLocaleString()}</span>
                        </div>
                      </>
                    )}
                    <div className="flex justify-between items-center border-t border-emerald-300 pt-1.5 text-sm font-bold text-emerald-900">
                      <span>Final Calculated Price:</span>
                      <span data-testid="onboard-final-calculated-price">₹{grandTotal.toLocaleString()}</span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Payment Details */}
            <div className="bg-slate-50 p-4 rounded-lg space-y-4">
              <p className="text-sm font-semibold text-slate-700">Payment Details</p>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-slate-700">Payment Mode (Who pays?)</label>
                  <select
                    value={onboardData.payment_mode}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, payment_mode: e.target.value, payment_method: e.target.value === 'online' ? 'student' : prev.payment_method }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="from_school">From School</option>
                    <option value="from_student">From Student (Offline)</option>
                    <option value="from_distributor">From Distributor</option>
                    <option value="online">Online (Student Payment via Cashfree)</option>
                  </select>
                </div>
                {onboardData.payment_mode !== 'online' && (
                <div>
                  <label className="text-sm font-medium text-slate-700">Payment Method</label>
                  <select
                    value={onboardData.payment_method}
                    onChange={(e) => setOnboardData(prev => ({ ...prev, payment_method: e.target.value }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Select method</option>
                    <option value="cheque">Cheque</option>
                    <option value="neft">NEFT/RTGS</option>
                    <option value="online">Online</option>
                    <option value="cash">Cash</option>
                  </select>
                </div>
                )}
              </div>
              
              {/* GST Type */}
              <div>
                <label className="text-sm font-medium text-slate-700">GST Type</label>
                <select
                  value={onboardData.gst_type || ''}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, gst_type: e.target.value }))}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                  data-testid="onboard-gst-type"
                >
                  <option value="">Select GST type</option>
                  <option value="inclusive_18">GST Inclusive @ 18%</option>
                  <option value="exclusive_18">GST Exclusive @ 18%</option>
                  <option value="book_gst_0">Book GST = 0%</option>
                </select>
              </div>

              {/* Distributor Details (only when From Distributor is selected) */}
              {onboardData.payment_mode === 'from_distributor' && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-3">
                  <p className="text-sm font-medium text-amber-800">Distributor Details</p>
                  <p className="text-xs text-amber-600">Invoice will be raised in the distributor's name.</p>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor Name *</label>
                    <Input
                      placeholder="e.g. ABC Distributors Pvt Ltd"
                      value={onboardData.distributor_name || ''}
                      onChange={(e) => setOnboardData(prev => ({ ...prev, distributor_name: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor Address *</label>
                    <Input
                      placeholder="Full address of distributor"
                      value={onboardData.distributor_address || ''}
                      onChange={(e) => setOnboardData(prev => ({ ...prev, distributor_address: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Distributor GSTIN</label>
                    <Input
                      placeholder="e.g. 27XXXXX1234X1ZX"
                      value={onboardData.distributor_gstin || ''}
                      onChange={(e) => setOnboardData(prev => ({ ...prev, distributor_gstin: e.target.value }))}
                      className="mt-1"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Contact Email</label>
                      <Input
                        type="email"
                        placeholder="accounts@distributor.com"
                        value={onboardData.distributor_contact_email || ''}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, distributor_contact_email: e.target.value }))}
                        className="mt-1"
                        data-testid="onboard-distributor-contact-email"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">Used for automated invoice & payment reminder emails</p>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Contact Number</label>
                      <Input
                        type="tel"
                        placeholder="+91 98XXXXXXXX"
                        value={onboardData.distributor_contact_number || ''}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, distributor_contact_number: e.target.value }))}
                        className="mt-1"
                        data-testid="onboard-distributor-contact-number"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Online Student Payment Info */}
              {onboardData.payment_mode === 'online' && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                  <p className="text-sm font-medium text-green-800 mb-1">Online Student Fee Collection</p>
                  <p className="text-xs text-green-700 mb-2">
                    A payment link will be generated where students can pay their fees online via UPI, Cards, or Net Banking.
                  </p>
                  <p className="text-xs text-green-600">
                    Payment link: <span className="font-mono">/school-pay/{`{school_id}`}</span>
                  </p>
                  
                  {/* Deadline Date for Online Payments */}
                  <div className="mt-3 pt-3 border-t border-green-200">
                    <label className="text-sm font-medium text-green-800">Payment Deadline (Optional)</label>
                    <p className="text-xs text-green-600 mb-2">Set a deadline for students to complete their payments</p>
                    <Input
                      type="date"
                      value={onboardData.deadline_date || ''}
                      onChange={(e) => setOnboardData(prev => ({ ...prev, deadline_date: e.target.value }))}
                      className="bg-white"
                    />
                  </div>
                </div>
              )}
              
              {/* Payment Tranches - Only show for non-online payment modes */}
              {onboardData.payment_mode !== 'online' && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-slate-700">Payment Tranches</label>
                  <Button variant="ghost" size="sm" onClick={addPaymentTranche} className="text-blue-600">
                    <Plus className="w-4 h-4 mr-1" /> Add Tranche
                  </Button>
                </div>
                <p className="text-xs text-slate-500 mb-2">Enter % or amount - the other will auto-calculate</p>
                <div className="space-y-2">
                  {onboardData.payment_tranches.map((tranche, idx) => (
                    <div key={idx} className="grid grid-cols-5 gap-2 items-center">
                      <div className="relative">
                        <Input
                          type="number"
                          placeholder="%"
                          value={tranche.percentage}
                          onChange={(e) => updatePaymentTranche(idx, 'percentage', e.target.value)}
                          className="pr-6"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-sm">%</span>
                      </div>
                      <div className="relative">
                        <Input
                          type="number"
                          placeholder="Amount"
                          value={tranche.amount}
                          onChange={(e) => updatePaymentTranche(idx, 'amount', e.target.value)}
                          className="pl-6"
                        />
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-sm">₹</span>
                      </div>
                      <Input
                        type="date"
                        value={tranche.date}
                        onChange={(e) => updatePaymentTranche(idx, 'date', e.target.value)}
                        className="text-sm"
                      />
                      <Input
                        placeholder="Notes"
                        value={tranche.notes}
                        onChange={(e) => updatePaymentTranche(idx, 'notes', e.target.value)}
                      />
                      {onboardData.payment_tranches.length > 1 && (
                        <Button variant="ghost" size="sm" onClick={() => removePaymentTranche(idx)} className="text-red-500">
                          <X className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              )}
            </div>
            
            {/* Contract Dates */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-slate-700">Contract Start</label>
                <Input
                  type="date"
                  value={onboardData.contract_start}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, contract_start: e.target.value }))}
                />
              </div>
              <div>
                <label className="text-sm font-medium text-slate-700">Contract End</label>
                <Input
                  type="date"
                  value={onboardData.contract_end}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, contract_end: e.target.value }))}
                />
              </div>
            </div>

            {/* Parent Circular (shown when payment_mode is 'online' - OLL Collects Online via Cashfree) */}
            {onboardData.payment_mode === 'online' && (
              <div className="bg-yellow-50 rounded-lg p-4 border border-yellow-200">
                <label className="text-sm font-medium text-yellow-800 mb-2 block">Parent Circular</label>
                <p className="text-xs text-yellow-600 mb-3">Generate or upload a circular to be shared with parents for online fee collection</p>
                {onboardData.parent_circular_url ? (
                  <div className="flex items-center gap-2 p-2 bg-white rounded border border-yellow-200">
                    <FileText className="w-4 h-4 text-yellow-600" />
                    <a href={onboardData.parent_circular_url} target="_blank" rel="noopener noreferrer" className="text-sm text-yellow-700 hover:underline flex-1 truncate">
                      View Parent Circular
                    </a>
                    <Button variant="ghost" size="sm" onClick={() => setOnboardData(prev => ({ ...prev, parent_circular_url: '' }))} className="text-red-500">
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => generateParentCircularPDF()}
                      disabled={generatingParentCircular}
                      className="flex-1 border-yellow-500 text-yellow-700 hover:bg-yellow-100"
                      data-testid="generate-parent-circular-btn"
                    >
                      {generatingParentCircular ? (
                        <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Generating...</>
                      ) : (
                        <><FileText className="w-4 h-4 mr-1" /> Generate Circular</>
                      )}
                    </Button>
                    <div className="flex-1 relative">
                      <Input
                        type="file"
                        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                        className="cursor-pointer"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            const formData = new FormData();
                            formData.append('file', file);
                            try {
                              const res = await fetchClient.post(`${API}/upload`, formData, {
                                headers: getAuthHeaders()
                              });
                              setOnboardData(prev => ({ ...prev, parent_circular_url: res.data.url }));
                              toast.success('Parent circular uploaded');
                            } catch {
                              toast.error('Failed to upload');
                            }
                          }
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Payment Link (shown when payment_mode is from_student AND payment_method is online) */}
            {onboardData.payment_mode === 'from_student' && onboardData.payment_method === 'online' && (
              <div className="bg-green-50 rounded-lg p-4 border border-green-200">
                <label className="text-sm font-medium text-green-800 mb-2 block">Payment Link</label>
                <p className="text-xs text-green-600 mb-2">Add payment link for parents to make online payments</p>
                <Input
                  type="url"
                  placeholder="https://payment-gateway.com/pay/..."
                  value={onboardData.payment_link}
                  onChange={(e) => setOnboardData(prev => ({ ...prev, payment_link: e.target.value }))}
                />
              </div>
            )}

            <div className="flex gap-3 pt-2 flex-wrap">
              <Button variant="outline" onClick={() => setShowOnboardModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={() => generateMOUPDF()}
                disabled={generatingMOU}
                className="flex-1 border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#1E3A5F]/10"
                data-testid="generate-mou-btn"
              >
                {generatingMOU ? (
                  <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Generating...</>
                ) : (
                  <><FileText className="w-4 h-4 mr-1" /> Generate MOU</>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setShowEmailModal(showOnboardModal);
                  setEmailModalType('mou');
                  setEmailModalToEmail(showOnboardModal?.email || '');
                  setEmailModalCustomMsg('');
                }}
                className="flex-1 border-blue-500 text-blue-600 hover:bg-blue-50"
                data-testid="send-mou-email-btn"
              >
                <Mail className="w-4 h-4 mr-1" /> Send MOU Email
              </Button>
              <Button variant="outline" onClick={() => handleOnboardSchool(true)} className="flex-1 border-blue-500 text-blue-600 hover:bg-blue-50">
                Save as Draft
              </Button>
              <Button onClick={() => handleOnboardSchool(false)} className="flex-1 bg-green-600 hover:bg-green-700">
                <CheckCircle2 className="w-4 h-4 mr-1" />
                Mark as Converted
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk Import Modal */}
      <Dialog open={showBulkImportModal} onOpenChange={setShowBulkImportModal}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5" />
              Bulk Import Schools
            </DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4">
            {/* Download Template */}
            <div className="bg-blue-50 rounded-lg p-4 border border-blue-100">
              <h4 className="font-medium text-blue-800 mb-2">Step 1: Download Template</h4>
              <p className="text-sm text-blue-600 mb-3">
                Download the CSV template with all required columns and sample data.
              </p>
              <Button 
                variant="outline" 
                onClick={handleDownloadTemplate}
                className="flex items-center gap-2"
                data-testid="download-template-btn"
              >
                <Download className="w-4 h-4" />
                Download CSV Template
              </Button>
            </div>

            {/* Upload File */}
            <div className="bg-slate-50 rounded-lg p-4 border border-slate-200">
              <h4 className="font-medium text-slate-800 mb-2">Step 2: Upload Your File</h4>
              <p className="text-sm text-slate-600 mb-3">
                Upload CSV or Excel file with your school data. Schools will be added directly to Active Schools.
              </p>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={handleFileUpload}
                className="block w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                data-testid="bulk-import-file"
              />
              {bulkImportFile && (
                <p className="text-sm text-green-600 mt-2">
                  ✓ File loaded: {bulkImportFile.name}
                </p>
              )}
            </div>

            {/* Preview */}
            {bulkImportData.length > 0 && (
              <div className="bg-green-50 rounded-lg p-4 border border-green-100">
                <h4 className="font-medium text-green-800 mb-2">Step 3: Review & Import</h4>
                <p className="text-sm text-green-600 mb-3">
                  Found <strong>{bulkImportData.length} schools</strong> ready to import.
                </p>
                <div className="max-h-40 overflow-y-auto bg-white rounded border p-2 mb-3">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left p-1">School Name</th>
                        <th className="text-left p-1">Contact</th>
                        <th className="text-left p-1">Phone</th>
                        <th className="text-left p-1">Location</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bulkImportData.slice(0, 10).map((school, idx) => (
                        <tr key={idx} className="border-b last:border-0">
                          <td className="p-1">{school.school_name}</td>
                          <td className="p-1">{school.contact_name}</td>
                          <td className="p-1">{school.phone}</td>
                          <td className="p-1">{school.location}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {bulkImportData.length > 10 && (
                    <p className="text-xs text-slate-500 mt-2 text-center">
                      ... and {bulkImportData.length - 10} more
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Errors */}
            {bulkImportErrors.length > 0 && (
              <div className="bg-red-50 rounded-lg p-4 border border-red-100">
                <h4 className="font-medium text-red-800 mb-2 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  Import Errors
                </h4>
                <div className="max-h-32 overflow-y-auto text-sm text-red-600">
                  {bulkImportErrors.map((err, idx) => (
                    <p key={idx}>Row {err.row}: {err.error}</p>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <Button 
                variant="outline" 
                onClick={() => {
                  setShowBulkImportModal(false);
                  setBulkImportData([]);
                  setBulkImportFile(null);
                  setBulkImportErrors([]);
                }} 
                className="flex-1"
              >
                Cancel
              </Button>
              <Button 
                onClick={handleBulkImport}
                disabled={bulkImportData.length === 0 || bulkImporting}
                className="flex-1 bg-green-600 hover:bg-green-700"
                data-testid="import-schools-btn"
              >
                {bulkImporting ? (
                  <>
                    <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 mr-2" />
                    Import {bulkImportData.length} Schools
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Onboarding Modal */}
      <Dialog open={!!showEditOnboardingModal} onOpenChange={() => { setShowEditOnboardingModal(null); setEditOnboardData(null); setExtraStudentsEntries([]); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit className="w-5 h-5" />
              Edit School: {showEditOnboardingModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          
          {editOnboardData && (
            <div className="space-y-4">
              {/* Basic Info */}
              <div className="bg-slate-50 rounded-lg p-4">
                <h4 className="font-medium text-slate-800 mb-3">School Information</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-700">School Name *</label>
                    <Input
                      value={editOnboardData.school_name || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, school_name: e.target.value }))}
                      data-testid="edit-school-name"
                    />
                  </div>

                  <div>
                    <label className="text-sm font-medium text-slate-700">Location</label>
                    <CitySearch
                      value={editOnboardData.location || ''}
                      onChange={(city) => setEditOnboardData(prev => ({ ...prev, location: city }))}
                      placeholder="Search city..."
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Board</label>
                    <select
                      value={editOnboardData.board || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, board: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg"
                    >
                      <option value="">Select Board</option>
                      {BOARDS.map(board => (
                        <option key={board} value={board}>{board}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {/* School Address */}
                <div className="mt-3">
                  <label className="text-sm font-medium text-slate-700">School Address</label>
                  <div className="mt-1">
                    <SchoolMapPicker
                      value={{
                        address: editOnboardData.address || '',
                        latitude: editOnboardData.latitude,
                        longitude: editOnboardData.longitude,
                        geofence_radius: editOnboardData.geofence_radius || 500,
                      }}
                      onChange={(loc) => setEditOnboardData(prev => ({
                        ...prev,
                        address: loc.address,
                        latitude: loc.latitude,
                        longitude: loc.longitude,
                        geofence_radius: loc.geofence_radius,
                      }))}
                    />
                  </div>
                </div>
                {/* School Logo */}
                <div className="mt-3">
                  <label className="text-sm font-medium text-slate-700">School Logo</label>
                  <SchoolLogoUploader
                    value={editOnboardData.logo_url}
                    filename={editOnboardData.logo_filename}
                    schoolName={editOnboardData.school_name}
                    onChange={(url, filename) => setEditOnboardData(prev => ({ ...prev, logo_url: url, logo_filename: filename }))}
                  />
                </div>
              </div>

              {/* Offering Details */}
              <div className="bg-blue-50 rounded-lg p-4">
                <h4 className="font-medium text-blue-800 mb-3">Program Details</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Offering</label>
                    <select
                      value={editOnboardData.offering || ''}
                      onChange={(e) => {
                        setEditOnboardData(prev => ({ 
                          ...prev, 
                          offering: e.target.value,
                        }));
                      }}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Offering</option>
                      {renderOfferingSelectOptions()}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Model</label>
                    <select
                      value={normalizeModelDisplay(editOnboardData.model) || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, model: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                      data-testid="edit-onboard-model"
                    >
                      <option value="">Select Model</option>
                      <option value="In Timetable">In Timetable</option>
                      <option value="After School">After School</option>
                      {editOnboardData.model && !['In Timetable', 'After School', 'Compulsory', 'Optional', 'compulsory', 'optional', 'in_timetable', 'after_school'].includes(editOnboardData.model) && (
                        <option value={editOnboardData.model}>{editOnboardData.model}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Book Type</label>
                    <select
                      value={editOnboardData.book_type || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, book_type: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Book Type</option>
                      <option value="individual_books">Individual Books</option>
                      <option value="no_books">No Books</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Kit Type</label>
                    <select
                      value={editOnboardData.kit_type || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, kit_type: e.target.value, lab_kit_count: e.target.value !== 'lab_setup' ? '' : prev.lab_kit_count }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Kit Type</option>
                      <option value="lab_setup">Lab Kit</option>
                      <option value="individual">Individual Kit</option>
                      <option value="no_kit">No Kit</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Training Type</label>
                    <select
                      value={editOnboardData.training_type || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, training_type: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Training Type</option>
                      <option value="student_training">OLL Teacher Training</option>
                      <option value="teacher_training">Teacher Training</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Course Type</label>
                    <select
                      value={editOnboardData.course_type || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, course_type: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                      data-testid="edit-course-type"
                    >
                      <option value="">Select Course Type</option>
                      <option value="only_robotics">Only Robotics</option>
                      <option value="robotics_coding_ai">Robotics, Coding & AI</option>
                    </select>
                  </div>
                  {editOnboardData.kit_type === 'lab_setup' && (
                    <>
                      <div>
                        <label className="text-sm font-medium text-slate-700">Kit Ratio</label>
                        <select
                          value={editOnboardData.kit_ratio || '1:2'}
                          onChange={(e) => {
                            const nextRatio = e.target.value;
                            setEditOnboardData(prev => {
                              const students = calcOnboardingPricing(prev).totalStudents || parseInt(showEditOnboardingModal?.student_count, 10) || 0;
                              const computed = calcKitsFromStudents(students, nextRatio);
                              return {
                                ...prev,
                                kit_ratio: nextRatio,
                                lab_kit_count: computed !== '' ? String(computed) : prev.lab_kit_count,
                              };
                            });
                          }}
                          className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                          data-testid="edit-kit-ratio"
                        >
                          {KIT_RATIO_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700">No. of Lab Kits</label>
                        <Input
                          type="number"
                          min="1"
                          placeholder="Enter number of lab kits"
                          value={editOnboardData.lab_kit_count || ''}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, lab_kit_count: e.target.value }))}
                          data-testid="edit-lab-kit-count"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* MOU Upload / Generate */}
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <label className="text-sm font-medium text-blue-800 flex items-center gap-2">
                  <Upload className="w-4 h-4" />
                  MOU Document
                </label>
                <div className="mt-2">
                  {editOnboardData.mou_url ? (
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-green-700 flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        MOU uploaded
                      </span>
                      <a 
                        href={getProxyUrl(editOnboardData.mou_url)} 
                        target="_blank" 
                        rel="noopener noreferrer"
                        className="text-xs text-blue-600 underline"
                      >
                        View
                      </a>
                      <button 
                        onClick={() => setEditOnboardData(prev => ({ ...prev, mou_url: '' }))}
                        className="text-xs text-red-600 underline"
                      >
                        Remove
                      </button>
                      <button
                        onClick={generateEditMOUPDF}
                        disabled={generatingEditMOU}
                        className="text-xs text-blue-700 underline"
                      >
                        {generatingEditMOU ? 'Regenerating...' : 'Regenerate'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* Primary: Generate button */}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={generateEditMOUPDF}
                        disabled={generatingEditMOU}
                        className="border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#1E3A5F]/10 w-full"
                        data-testid="edit-generate-mou-btn"
                      >
                        {generatingEditMOU ? (
                          <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Generating MOU...</>
                        ) : (
                          <><FileText className="w-4 h-4 mr-1" /> Generate MOU</>
                        )}
                      </Button>
                      {/* Alternative: Upload existing */}
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500">or upload existing:</span>
                        <Input
                          type="file"
                          accept=".pdf,.doc,.docx,image/*"
                          onChange={async (e) => {
                            const file = e.target.files[0];
                            if (!file) return;
                            const formData = new FormData();
                            formData.append('file', file);
                            try {
                              const response = await fetchClient.post(`${API}/upload?type=mou`, formData, {
                                headers: getAuthHeaders()
                              });
                              const url = response.data?.url;
                              if (!url) throw new Error('No URL returned from server');
                              setEditOnboardData(prev => ({ ...prev, mou_url: url }));
                              toast.success('MOU uploaded successfully');
                            } catch (error) {
                              console.error('MOU upload error:', error);
                              toast.error(error?.response?.data?.detail || error?.message || 'Failed to upload MOU');
                            }
                          }}
                          className="text-sm"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Pricing Type Selection */}
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                <label className="text-sm font-medium text-amber-800 mb-2 block">Pricing Type</label>
                <div className="flex gap-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="edit_pricing_type"
                      value="per_student"
                      checked={editOnboardData.pricing_type === 'per_student'}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-amber-600"
                    />
                    <span className="text-sm">Per Student</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="edit_pricing_type"
                      value="fixed"
                      checked={editOnboardData.pricing_type === 'fixed'}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-amber-600"
                    />
                    <span className="text-sm">Fixed Price</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="edit_pricing_type"
                      value="both"
                      checked={editOnboardData.pricing_type === 'both'}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, pricing_type: e.target.value }))}
                      className="w-4 h-4 text-amber-600"
                    />
                    <span className="text-sm">Both</span>
                  </label>
                </div>
              </div>

              {/* Fixed Price Input */}
              {(editOnboardData.pricing_type === 'fixed' || editOnboardData.pricing_type === 'both') && (
                <div>
                  <label className="text-sm font-medium text-slate-700">Fixed Price Amount (₹)</label>
                  <Input
                    type="number"
                    placeholder="Enter fixed price"
                    value={editOnboardData.fixed_price || ''}
                    onChange={(e) => setEditOnboardData(prev => ({ ...prev, fixed_price: e.target.value }))}
                    className="mt-1"
                  />
                </div>
              )}

              {/* Grade-wise Pricing - Show if per_student or both */}
              {(editOnboardData.pricing_type === 'per_student' || editOnboardData.pricing_type === 'both') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-slate-700">Grade-wise Student Count & Pricing</label>
                  <Button variant="ghost" size="sm" onClick={() => setEditOnboardData(prev => ({
                    ...prev,
                    grade_pricing: [...(prev.grade_pricing || []), { grade: '', students: '', price_per_student: '' }]
                  }))} className="text-blue-600">
                    <Plus className="w-4 h-4 mr-1" /> Add Grade
                  </Button>
                </div>
                <div className="space-y-2">
                  {(editOnboardData.grade_pricing || []).map((gp, idx) => (
                    <div key={idx} className="grid grid-cols-4 gap-2">
                      <Input
                        placeholder="Grade (e.g., 1-5)"
                        value={gp.grade || ''}
                        onChange={(e) => {
                          const newGrades = [...(editOnboardData.grade_pricing || [])];
                          newGrades[idx] = { ...newGrades[idx], grade: e.target.value };
                          setEditOnboardData(prev => ({ ...prev, grade_pricing: newGrades }));
                        }}
                      />
                      <Input
                        type="number"
                        placeholder="No. of students"
                        value={gp.students || ''}
                        onChange={(e) => {
                          const newGrades = [...(editOnboardData.grade_pricing || [])];
                          newGrades[idx] = { ...newGrades[idx], students: e.target.value };
                          setEditOnboardData(prev => ({ ...prev, grade_pricing: newGrades }));
                        }}
                      />
                      <Input
                        type="number"
                        placeholder="Price/student"
                        value={gp.price_per_student || ''}
                        onChange={(e) => {
                          const newGrades = [...(editOnboardData.grade_pricing || [])];
                          newGrades[idx] = { ...newGrades[idx], price_per_student: e.target.value };
                          setEditOnboardData(prev => ({ ...prev, grade_pricing: newGrades }));
                        }}
                      />
                      <div className="flex items-center justify-center text-sm text-slate-600">
                        ₹{((parseInt(gp.students) || 0) * (parseFloat(gp.price_per_student) || 0)).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
                {(editOnboardData.grade_pricing || []).length > 0 && (
                  <div className="mt-2 p-2 bg-green-50 rounded-lg text-sm">
                    <span className="font-medium">Per-Student Total: </span>
                    {(editOnboardData.grade_pricing || []).reduce((sum, g) => sum + (parseInt(g.students) || 0), 0)} students • 
                    ₹{(editOnboardData.grade_pricing || []).reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0).toLocaleString()}
                  </div>
                )}
              </div>
              )}

              {/* Extra Students — mid-contract batch add for converted/active/renewed schools */}
              {showEditOnboardingModal?.id && ['converted', 'active', 'renewed', 'renewal_meeting'].includes(showEditOnboardingModal?.status) && (
                <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-4 space-y-3" data-testid="extra-students-section">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="text-sm font-semibold text-amber-800">Add Extra Students (mid-contract)</label>
                      <p className="text-xs text-amber-700/80 mt-0.5">Adds a new pending payment tranche in the Orders section for the delta. Doesn't touch the tranches you already have.</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => addExtraStudentEntry()} className="border-amber-300 text-amber-700 hover:bg-amber-100" data-testid="add-extra-students-btn">
                      <Plus className="w-4 h-4 mr-1" /> Add Batch
                    </Button>
                  </div>
                  {extraStudentsEntries.length === 0 && (
                    <div className="text-center text-xs text-amber-700/60 py-2">No extra-student batches queued.</div>
                  )}
                  {extraStudentsEntries.map((e, idx) => {
                    const amount = (Number(e.students) || 0) * (Number(e.price_per_student) || 0);
                    const existingGrades = (editOnboardData.grade_pricing || []).map(g => g.grade).filter(Boolean);
                    return (
                      <div key={idx} className="bg-white rounded-lg p-3 border border-amber-100">
                        <div className="grid grid-cols-6 gap-2 items-center">
                          <div className="col-span-2">
                            <label className="block text-xs text-slate-500 mb-1">Grade</label>
                            <Input
                              list={`grade-suggest-e-${idx}`}
                              placeholder="Grade 3"
                              value={e.grade}
                              onChange={(ev) => updateExtraStudentEntry(idx, 'grade', ev.target.value)}
                              className="h-9"
                              data-testid={`extra-students-${idx}-grade`}
                            />
                            <datalist id={`grade-suggest-e-${idx}`}>
                              {existingGrades.map((g) => <option key={g} value={g} />)}
                            </datalist>
                          </div>
                          <div>
                            <label className="block text-xs text-slate-500 mb-1">Students</label>
                            <Input type="number" value={e.students} onChange={(ev) => updateExtraStudentEntry(idx, 'students', ev.target.value)} placeholder="10" className="h-9" data-testid={`extra-students-${idx}-count`} />
                          </div>
                          <div>
                            <label className="block text-xs text-slate-500 mb-1">₹ / student</label>
                            <Input type="number" value={e.price_per_student} onChange={(ev) => updateExtraStudentEntry(idx, 'price_per_student', ev.target.value)} placeholder="1000" className="h-9" data-testid={`extra-students-${idx}-price`} />
                          </div>
                          <div>
                            <label className="block text-xs text-slate-500 mb-1">Due date</label>
                            <Input type="date" value={e.date} onChange={(ev) => updateExtraStudentEntry(idx, 'date', ev.target.value)} className="h-9" />
                          </div>
                          <div className="text-right">
                            <Button variant="ghost" size="sm" onClick={() => removeExtraStudentEntry(idx)} className="text-red-500">
                              <X className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                        <div className="grid grid-cols-6 gap-2 mt-2 items-center">
                          <div className="col-span-4">
                            <Input value={e.notes} onChange={(ev) => updateExtraStudentEntry(idx, 'notes', ev.target.value)} placeholder="Notes (optional)" className="h-9" />
                          </div>
                          <label className="col-span-2 flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                            <input type="checkbox" checked={!!e.increment_existing} onChange={(ev) => updateExtraStudentEntry(idx, 'increment_existing', ev.target.checked)} />
                            Bump existing grade row
                          </label>
                        </div>
                        <div className="mt-2 text-sm font-semibold text-amber-800 text-right">
                          Tranche amount: ₹{amount.toLocaleString()}
                        </div>
                      </div>
                    );
                  })}
                  {extraStudentsEntries.length > 0 && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-amber-200">
                      <Button variant="outline" size="sm" onClick={() => setExtraStudentsEntries([])} disabled={savingExtraStudents}>Clear</Button>
                      <Button
                        size="sm"
                        className="bg-amber-600 hover:bg-amber-700 text-white"
                        disabled={savingExtraStudents}
                        onClick={async () => {
                          try {
                            await submitExtraStudents(showEditOnboardingModal.id);
                            // Refetch this school and merge into editOnboardData so
                            // the modal's grade_pricing / totals reflect the newly
                            // appended (Extra) row and the admin doesn't overwrite
                            // it on the next Save.
                            try {
                              const r = await fetchClient.get(`${API}/schools/inquiry/${showEditOnboardingModal.id}`, { headers: getAuthHeaders() });
                              const od = r.data?.onboarding_data || {};
                              setEditOnboardData(prev => prev ? {
                                ...prev,
                                grade_pricing: od.grade_pricing || prev.grade_pricing,
                                payment_tranches: od.payment_tranches || prev.payment_tranches,
                                total_students: od.total_students ?? prev.total_students,
                                total_amount: od.total_amount ?? prev.total_amount,
                              } : prev);
                            } catch (_) { /* non-fatal */ }
                            fetchInquiries();
                          } catch (e) { /* toast already shown */ }
                        }}
                        data-testid="save-extra-students-btn"
                      >
                        {savingExtraStudents ? 'Saving…' : 'Save Extra Students'}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Add-on Product / Service */}
              <AdditionalServicesEditor
                services={editOnboardData.additional_services}
                onChange={(rows) => setEditOnboardData(prev => ({ ...prev, additional_services: rows }))}
                title="Add-on Product / Service"
                testidPrefix="edit-onboard-addons"
              />

              {/* Grand Total with GST */}
              <div className="p-3 bg-emerald-100 rounded-lg border border-emerald-200 space-y-1">
                {(() => {
                  const { programBase, additionalCost, subtotal, gstAmt, grandTotal } = calcOnboardingPricing(editOnboardData);
                  const isExclusive = editOnboardData.gst_type === 'exclusive_18';
                  return (
                    <>
                      {additionalCost > 0 && (
                        <>
                          <div className="flex justify-between text-sm text-emerald-700">
                            <span>Program Amount:</span>
                            <span>₹{programBase.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between text-sm text-emerald-700">
                            <span>Additional Services:</span>
                            <span>+ ₹{additionalCost.toLocaleString()}</span>
                          </div>
                        </>
                      )}
                      {isExclusive && (
                        <>
                          <div className="flex justify-between text-sm text-emerald-700">
                            <span>Base Amount:</span>
                            <span>₹{subtotal.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between text-sm text-orange-700">
                            <span>GST @ 18% (Exclusive):</span>
                            <span>+ ₹{gstAmt.toLocaleString()}</span>
                          </div>
                          <div className="border-t border-emerald-300 pt-1 flex justify-between">
                            <span className="font-semibold text-emerald-800">Grand Total (incl. GST):</span>
                            <span className="font-bold text-emerald-900 text-lg">₹{grandTotal.toLocaleString()}</span>
                          </div>
                        </>
                      )}
                      {!isExclusive && (
                        <div className="flex justify-between">
                          <span className="font-semibold text-emerald-800">Grand Total:</span>
                          <span className="font-bold text-emerald-900 text-lg">₹{subtotal.toLocaleString()}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* School Share */}
              <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
                <label className="text-sm font-medium text-purple-800 mb-2 block">School Share (Revenue Sharing)</label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs text-slate-500">Type</label>
                    <select
                      value={editOnboardData.school_share_type || 'none'}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, school_share_type: e.target.value }))}
                      className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                    >
                      <option value="none">None</option>
                      <option value="percentage">Percentage (%)</option>
                      <option value="amount">Fixed Amount (₹)</option>
                    </select>
                  </div>
                  {editOnboardData.school_share_type !== 'none' && (
                    <>
                      <div>
                        <label className="text-xs text-slate-500">Calculation</label>
                        <select
                          value={editOnboardData.school_share_calc || 'lumpsum'}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, school_share_calc: e.target.value }))}
                          className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                        >
                          <option value="lumpsum">Lumpsum</option>
                          <option value="per_student">Per Student</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-slate-500">
                          {editOnboardData.school_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                        </label>
                        <Input
                          type="number"
                          placeholder={editOnboardData.school_share_type === 'percentage' ? '10' : '5000'}
                          value={editOnboardData.school_share_value || ''}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, school_share_value: e.target.value }))}
                          className="h-9"
                        />
                      </div>
                    </>
                  )}
                </div>
                {editOnboardData.school_share_type !== 'none' && editOnboardData.school_share_value && (
                  <div className="mt-2 p-2 bg-purple-100 rounded text-sm">
                    <span className="font-medium text-purple-800">Calculated School Share: ₹</span>
                    <span className="font-bold text-purple-900">
                      {(() => {
                        const totalStudents = (editOnboardData.grade_pricing || []).reduce((sum, g) => sum + (parseInt(g.students) || 0), 0);
                        let grandTotal = 0;
                        if (editOnboardData.pricing_type === 'per_student' || editOnboardData.pricing_type === 'both') {
                          grandTotal += (editOnboardData.grade_pricing || []).reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0);
                        }
                        if (editOnboardData.pricing_type === 'fixed' || editOnboardData.pricing_type === 'both') {
                          grandTotal += parseFloat(editOnboardData.fixed_price) || 0;
                        }
                        const shareValue = parseFloat(editOnboardData.school_share_value) || 0;
                        if (editOnboardData.school_share_type === 'percentage') {
                          return ((shareValue / 100) * grandTotal).toLocaleString();
                        } else {
                          if (editOnboardData.school_share_calc === 'per_student') {
                            return (shareValue * totalStudents).toLocaleString();
                          }
                          return shareValue.toLocaleString();
                        }
                      })()}
                    </span>
                  </div>
                )}
              </div>

              {/* GP Share */}
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
                <label className="text-sm font-medium text-orange-800 mb-2 block">Growth Partner (GP) Share</label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs text-slate-500">Type</label>
                    <select
                      value={editOnboardData.gp_share_type || 'none'}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, gp_share_type: e.target.value }))}
                      className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                    >
                      <option value="none">None</option>
                      <option value="percentage">Percentage (%)</option>
                      <option value="amount">Fixed Amount (₹)</option>
                    </select>
                  </div>
                  {editOnboardData.gp_share_type !== 'none' && (
                    <>
                      <div>
                        <label className="text-xs text-slate-500">Calculation</label>
                        <select
                          value={editOnboardData.gp_share_calc || 'lumpsum'}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, gp_share_calc: e.target.value }))}
                          className="w-full h-9 px-2 border border-slate-200 rounded-lg text-sm"
                        >
                          <option value="lumpsum">Lumpsum</option>
                          <option value="per_student">Per Student</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-slate-500">
                          {editOnboardData.gp_share_type === 'percentage' ? 'Percentage' : 'Amount'}
                        </label>
                        <Input
                          type="number"
                          placeholder={editOnboardData.gp_share_type === 'percentage' ? '5' : '2000'}
                          value={editOnboardData.gp_share_value || ''}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, gp_share_value: e.target.value }))}
                          className="h-9"
                        />
                      </div>
                    </>
                  )}
                </div>
                {editOnboardData.gp_share_type !== 'none' && editOnboardData.gp_share_value && (
                  <div className="mt-2 p-2 bg-orange-100 rounded text-sm">
                    <span className="font-medium text-orange-800">Calculated GP Share: ₹</span>
                    <span className="font-bold text-orange-900">
                      {(() => {
                        const totalStudents = (editOnboardData.grade_pricing || []).reduce((sum, g) => sum + (parseInt(g.students) || 0), 0);
                        let grandTotal = 0;
                        if (editOnboardData.pricing_type === 'per_student' || editOnboardData.pricing_type === 'both') {
                          grandTotal += (editOnboardData.grade_pricing || []).reduce((sum, g) => sum + ((parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0)), 0);
                        }
                        if (editOnboardData.pricing_type === 'fixed' || editOnboardData.pricing_type === 'both') {
                          grandTotal += parseFloat(editOnboardData.fixed_price) || 0;
                        }
                        const shareValue = parseFloat(editOnboardData.gp_share_value) || 0;
                        if (editOnboardData.gp_share_type === 'percentage') {
                          return ((shareValue / 100) * grandTotal).toLocaleString();
                        } else {
                          if (editOnboardData.gp_share_calc === 'per_student') {
                            return (shareValue * totalStudents).toLocaleString();
                          }
                          return shareValue.toLocaleString();
                        }
                      })()}
                    </span>
                  </div>
                )}
              </div>

              {/* School Contacts (unified with Primary Contact selection) */}
              <SchoolContactsEditor
                contacts={editOnboardData.school_contacts}
                onChange={(nextContacts) => setEditOnboardData(prev => ({ ...prev, school_contacts: nextContacts }))}
                testidPrefix="edit-onboard-contact"
                requireRole
              />

              {/* Total Students - Summary */}
              <div className="bg-slate-100 rounded-lg p-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Total Students</label>
                    <Input
                      type="number"
                      value={editOnboardData.total_students || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, total_students: parseInt(e.target.value) || 0 }))}
                    />
                  </div>
                </div>
              </div>

              {/* Payment Details */}
              <div className="bg-green-50 rounded-lg p-4">
                <h4 className="font-medium text-green-800 mb-3">Payment Details</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Payment Mode</label>
                    <select
                      value={editOnboardData.payment_mode || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ 
                        ...prev, 
                        payment_mode: e.target.value,
                        payment_method: e.target.value === 'online' ? 'student' : prev.payment_method
                      }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="from_school">From School</option>
                      <option value="from_student">From Student (Offline)</option>
                      <option value="from_distributor">From Distributor</option>
                      <option value="online">Online (Student Payment via Cashfree)</option>
                    </select>
                  </div>
                  {editOnboardData.payment_mode !== 'online' && (
                  <div>
                    <label className="text-sm font-medium text-slate-700">Payment Method</label>
                    <select
                      value={editOnboardData.payment_method || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, payment_method: e.target.value }))}
                      className="w-full h-10 px-4 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Select Method</option>
                      <option value="cheque">Cheque</option>
                      <option value="neft">NEFT/RTGS</option>
                      <option value="online">Online</option>
                      <option value="cash">Cash</option>
                    </select>
                  </div>
                  )}
                </div>
                
                {/* GST Type */}
                <div>
                  <label className="text-sm font-medium text-slate-700">GST Type</label>
                  <select
                    value={editOnboardData.gst_type || ''}
                    onChange={(e) => setEditOnboardData(prev => ({ ...prev, gst_type: e.target.value }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                    data-testid="edit-onboard-gst-type"
                  >
                    <option value="">Select GST type</option>
                    <option value="inclusive_18">GST Inclusive @ 18%</option>
                    <option value="exclusive_18">GST Exclusive @ 18%</option>
                    <option value="book_gst_0">Book GST = 0%</option>
                  </select>
                </div>

                {/* Distributor Details */}
                {editOnboardData.payment_mode === 'from_distributor' && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-3">
                    <p className="text-sm font-medium text-amber-800">Distributor Details</p>
                    <p className="text-xs text-amber-600">Invoice will be raised in the distributor's name.</p>
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Name *</label>
                      <Input
                        placeholder="e.g. ABC Distributors Pvt Ltd"
                        value={editOnboardData.distributor_name || ''}
                        onChange={(e) => setEditOnboardData(prev => ({ ...prev, distributor_name: e.target.value }))}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor Address *</label>
                      <Input
                        placeholder="Full address of distributor"
                        value={editOnboardData.distributor_address || ''}
                        onChange={(e) => setEditOnboardData(prev => ({ ...prev, distributor_address: e.target.value }))}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700">Distributor GSTIN</label>
                      <Input
                        placeholder="e.g. 27XXXXX1234X1ZX"
                        value={editOnboardData.distributor_gstin || ''}
                        onChange={(e) => setEditOnboardData(prev => ({ ...prev, distributor_gstin: e.target.value }))}
                        className="mt-1"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-medium text-slate-700">Distributor Contact Email</label>
                        <Input
                          type="email"
                          placeholder="accounts@distributor.com"
                          value={editOnboardData.distributor_contact_email || ''}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, distributor_contact_email: e.target.value }))}
                          className="mt-1"
                          data-testid="edit-distributor-contact-email"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">Used for automated invoice & payment reminder emails</p>
                      </div>
                      <div>
                        <label className="text-xs font-medium text-slate-700">Distributor Contact Number</label>
                        <Input
                          type="tel"
                          placeholder="+91 98XXXXXXXX"
                          value={editOnboardData.distributor_contact_number || ''}
                          onChange={(e) => setEditOnboardData(prev => ({ ...prev, distributor_contact_number: e.target.value }))}
                          className="mt-1"
                          data-testid="edit-distributor-contact-number"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* State */}
                <div>
                  <label className="text-sm font-medium text-slate-700">State <span className="text-xs text-slate-400 font-normal">(for IGST vs CGST/SGST)</span></label>
                  <select
                    value={editOnboardData.state || ''}
                    onChange={(e) => setEditOnboardData(prev => ({ ...prev, state: e.target.value }))}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white"
                    data-testid="edit-onboard-state"
                  >
                    <option value="">Select state</option>
                    {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>

                {/* Online Student Payment Info */}
                {editOnboardData.payment_mode === 'online' && (
                  <div className="bg-green-100 border border-green-300 rounded-lg p-3 mt-3">
                    <p className="text-sm font-medium text-green-800 mb-1">Online Student Fee Collection</p>
                    <p className="text-xs text-green-700">
                      Students will pay their fees online via UPI, Cards, or Net Banking.
                    </p>
                    {showEditOnboardingModal?.id && (
                      <div className="mt-2 flex gap-2">
                        <a 
                          href={`/school-pay/${showEditOnboardingModal.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-green-600 text-white rounded hover:bg-green-700 flex items-center gap-1"
                        >
                          <ExternalLink className="w-3 h-3" /> Payment Link
                        </a>
                        <a 
                          href={`/admin/school-payments/${showEditOnboardingModal.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 flex items-center gap-1"
                        >
                          <BarChart3 className="w-3 h-3" /> Payment Tracker
                        </a>
                      </div>
                    )}

                    {/* Deactivate full link */}
                    <div className="mt-3 pt-3 border-t border-green-200">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-red-700">Deactivate Payment Link</p>
                          <p className="text-xs text-red-500">Students will see "Payment link has been closed"</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditOnboardData(prev => ({ ...prev, payment_link_disabled: !prev.payment_link_disabled }))}
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none ${editOnboardData?.payment_link_disabled ? 'bg-red-500' : 'bg-gray-200'}`}
                        >
                          <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${editOnboardData?.payment_link_disabled ? 'translate-x-6' : 'translate-x-1'}`} />
                        </button>
                      </div>
                    </div>

                    {/* Grade-level closure */}
                    {editOnboardData?.grade_pricing?.filter(g => g.grade).length > 0 && !editOnboardData?.payment_link_disabled && (
                      <div className="mt-3 pt-3 border-t border-green-200">
                        <p className="text-sm font-medium text-amber-700 mb-1">Close for Specific Grades</p>
                        <p className="text-xs text-amber-600 mb-2">Checked grades will show "Registration Closed" on the payment page</p>
                        <div className="flex flex-wrap gap-2">
                          {editOnboardData.grade_pricing.filter(g => g.grade).map(gp => {
                            const key = String(gp.grade);
                            const isClosed = (editOnboardData.disabled_grades || []).includes(key);
                            return (
                              <label key={key} className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer text-xs font-medium ${isClosed ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}>
                                <input
                                  type="checkbox"
                                  checked={isClosed}
                                  onChange={() => setEditOnboardData(prev => {
                                    const grades = prev.disabled_grades || [];
                                    return { ...prev, disabled_grades: isClosed ? grades.filter(g => g !== key) : [...grades, key] };
                                  })}
                                  className="rounded w-3 h-3"
                                />
                                Grade {gp.grade}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Contract Dates */}
              <div className="bg-amber-50 rounded-lg p-4">
                <h4 className="font-medium text-amber-800 mb-3">Contract Period</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Contract Start</label>
                    <Input
                      type="date"
                      value={editOnboardData.contract_start || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, contract_start: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Contract End</label>
                    <Input
                      type="date"
                      value={editOnboardData.contract_end || ''}
                      onChange={(e) => setEditOnboardData(prev => ({ ...prev, contract_end: e.target.value }))}
                    />
                  </div>
                </div>
              </div>

              {/* Payment Tranches */}
              {/* Payment Tranches - Only show for non-online payment modes */}
              {editOnboardData.payment_mode !== 'online' && (
              <div className="bg-purple-50 rounded-lg p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="font-medium text-purple-800">Payment Tranches</h4>
                  <Button variant="ghost" size="sm" onClick={() => setEditOnboardData(prev => ({
                    ...prev,
                    payment_tranches: [...(prev.payment_tranches || []), { 
                      percentage: '', 
                      amount: '', 
                      date: '', 
                      status: 'pending' 
                    }]
                  }))} className="text-purple-600">
                    <Plus className="w-4 h-4 mr-1" /> Add Tranche
                  </Button>
                </div>
                <div className="space-y-3">
                  {(editOnboardData.payment_tranches || []).map((tranche, idx) => (
                    <div key={idx} className="bg-white p-3 rounded-lg border border-purple-200">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-sm font-medium text-purple-800">Tranche {idx + 1}</span>
                        <button 
                          onClick={() => {
                            const newTranches = [...(editOnboardData.payment_tranches || [])];
                            newTranches.splice(idx, 1);
                            setEditOnboardData(prev => ({ ...prev, payment_tranches: newTranches }));
                          }}
                          className="text-red-500 hover:text-red-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        <Input
                          type="number"
                          placeholder="%"
                          value={tranche.percentage || ''}
                          onChange={(e) => {
                            const newTranches = [...(editOnboardData.payment_tranches || [])];
                            newTranches[idx] = { ...newTranches[idx], percentage: e.target.value };
                            // Auto-calculate amount from grade pricing grand total
                            // Auto-calculate amount: base × GST multiplier × percentage%
                            const editGradeBase = editOnboardData.pricing_type === 'fixed'
                              ? parseFloat(editOnboardData.fixed_price || 0)
                              : (editOnboardData.grade_pricing || []).reduce((s, g) => s + (parseInt(g.students || 0) * parseFloat(g.price_per_student || 0)), 0);
                            const editGSTMul = editOnboardData.gst_type === 'exclusive_18' ? 1.18 : 1;
                            const editGradeTotal = Math.round(editGradeBase * editGSTMul);
                            if (editGradeTotal > 0 && e.target.value) {
                              newTranches[idx].amount = Math.round((editGradeTotal * parseFloat(e.target.value)) / 100);
                            }
                            setEditOnboardData(prev => ({ ...prev, payment_tranches: newTranches }));
                          }}
                          className="text-sm"
                        />
                        <Input
                          type="number"
                          placeholder="Amount (₹)"
                          value={tranche.amount || ''}
                          onChange={(e) => {
                            const newTranches = [...(editOnboardData.payment_tranches || [])];
                            newTranches[idx] = { ...newTranches[idx], amount: e.target.value };
                            setEditOnboardData(prev => ({ ...prev, payment_tranches: newTranches }));
                          }}
                          className="text-sm"
                        />
                        <Input
                          type="date"
                          value={tranche.date || ''}
                          onChange={(e) => {
                            const newTranches = [...(editOnboardData.payment_tranches || [])];
                            newTranches[idx] = { ...newTranches[idx], date: e.target.value };
                            setEditOnboardData(prev => ({ ...prev, payment_tranches: newTranches }));
                          }}
                          className="text-sm"
                        />
                        <select
                          value={tranche.status || 'pending'}
                          onChange={(e) => {
                            const newTranches = [...(editOnboardData.payment_tranches || [])];
                            newTranches[idx] = { ...newTranches[idx], status: e.target.value };
                            setEditOnboardData(prev => ({ ...prev, payment_tranches: newTranches }));
                          }}
                          className="h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                        >
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                          <option value="overdue">Overdue</option>
                        </select>
                      </div>
                    </div>
                  ))}
                  {(editOnboardData.payment_tranches || []).length === 0 && (
                    <p className="text-sm text-slate-500 text-center py-2">No payment tranches added</p>
                  )}
                </div>
              </div>
              )}

              {/* Deadline Date - Only show for online payment mode */}
              {editOnboardData.payment_mode === 'online' && (
                <div className="bg-green-50 rounded-lg p-4">
                  <h4 className="font-medium text-green-800 mb-3">Payment Deadline (Optional)</h4>
                  <p className="text-xs text-green-600 mb-2">Set a deadline for students to complete their payments</p>
                  <Input
                    type="date"
                    value={editOnboardData.deadline_date || ''}
                    onChange={(e) => setEditOnboardData(prev => ({ ...prev, deadline_date: e.target.value }))}
                    className="bg-white"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2 flex-wrap">
                <Button 
                  variant="outline" 
                  onClick={() => { setShowEditOnboardingModal(null); setEditOnboardData(null); }} 
                  className="flex-1"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    const targetSchool = showEditOnboardingModal;
                    setShowEditOnboardingModal(null);
                    setEditOnboardData(null);
                    if (targetSchool) openEditLeadModal(targetSchool);
                  }}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-white"
                  data-testid="edit-school-open-proposal-btn"
                >
                  <FileText className="w-4 h-4 mr-2" />
                  Edit Proposal
                </Button>
                <Button 
                  onClick={handleSaveEditOnboarding}
                  className="flex-1 bg-green-600 hover:bg-green-700"
                  data-testid="save-edit-school-btn"
                >
                  <Save className="w-4 h-4 mr-2" />
                  Save Changes
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Add Meeting Modal */}
      <Dialog open={!!showAddMeetingModal} onOpenChange={() => setShowAddMeetingModal(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Followup Meeting - {showAddMeetingModal?.school_name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Meeting Type</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewMeetingData({ ...newMeetingData, type: 'offline' })}
                  className={`flex-1 py-2 px-4 rounded-lg border text-sm font-medium transition-all ${
                    newMeetingData.type === 'offline'
                      ? 'bg-orange-100 border-orange-300 text-orange-700'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Offline
                </button>
                <button
                  type="button"
                  onClick={() => setNewMeetingData({ ...newMeetingData, type: 'online' })}
                  className={`flex-1 py-2 px-4 rounded-lg border text-sm font-medium transition-all ${
                    newMeetingData.type === 'online'
                      ? 'bg-blue-100 border-blue-300 text-blue-700'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Online
                </button>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Date</label>
              <CalendarComponent
                mode="single"
                selected={newMeetingData.date}
                onSelect={(date) => setNewMeetingData({ ...newMeetingData, date })}
                disabled={(date) => date < startOfDay(new Date())}
                className="rounded-lg border"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Select Time</label>
              <div className="grid grid-cols-4 gap-2">
                {TIME_SLOTS.map(time => (
                  <button
                    key={time}
                    type="button"
                    onClick={() => setNewMeetingData({ ...newMeetingData, time })}
                    className={`py-2 px-3 rounded-lg border text-sm ${
                      newMeetingData.time === time
                        ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {time}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Notes</label>
              <Textarea
                value={newMeetingData.notes}
                onChange={(e) => setNewMeetingData({ ...newMeetingData, notes: e.target.value })}
                placeholder="Meeting agenda or notes..."
                className="min-h-[80px]"
              />
            </div>
            <Button onClick={handleAddMeeting} className="w-full btn-primary">
              <Plus className="w-4 h-4 mr-2" /> Add Meeting
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Contact Modal */}
      <Dialog open={!!showEditContactModal} onOpenChange={() => setShowEditContactModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Contact - {showEditContactModal?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Name *</label>
                <Input
                  value={editContactData.name}
                  onChange={(e) => setEditContactData({ ...editContactData, name: e.target.value })}
                  placeholder="Contact name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Phone *</label>
                <Input
                  value={editContactData.phone}
                  onChange={(e) => setEditContactData({ ...editContactData, phone: e.target.value })}
                  placeholder="Phone number"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
              <Input
                type="email"
                value={editContactData.email}
                onChange={(e) => setEditContactData({ ...editContactData, email: e.target.value })}
                placeholder="Email address"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Role</label>
              <Input
                value={editContactData.role}
                onChange={(e) => setEditContactData({ ...editContactData, role: e.target.value })}
                placeholder="e.g., Principal, Coordinator"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">School</label>
              <Input
                value={editContactData.school_name}
                disabled
                className="bg-slate-50"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Birthday</label>
                <Input
                  type="date"
                  value={editContactData.birthday}
                  onChange={(e) => setEditContactData({ ...editContactData, birthday: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Anniversary</label>
                <Input
                  type="date"
                  value={editContactData.anniversary}
                  onChange={(e) => setEditContactData({ ...editContactData, anniversary: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Notes</label>
              <Textarea
                value={editContactData.notes}
                onChange={(e) => setEditContactData({ ...editContactData, notes: e.target.value })}
                placeholder="Additional notes about this contact..."
                className="min-h-[80px]"
              />
            </div>
            <Button onClick={handleUpdateContact} className="w-full btn-primary">
              <Save className="w-4 h-4 mr-2" /> Save Contact
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Onboarding Workflow Modal */}
      <Dialog open={!!showOnboardingWorkflowModal} onOpenChange={() => setShowOnboardingWorkflowModal(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span>Onboarding Workflow - {showOnboardingWorkflowModal?.school_name}</span>
              <div className="flex items-center gap-2">
                {/* Export to Excel button for online payment mode */}
                {showOnboardingWorkflowModal?.onboarding_data?.payment_mode === 'online' && showOnboardingWorkflowModal?.onboarding_data?.payment_method === 'student' && (
                  <button
                    onClick={async () => {
                      try {
                        const token = localStorage.getItem('oll_token');
                        const response = await fetchClient.get(`${API}/api/school-payment/tracker/${showOnboardingWorkflowModal.id}`, {
                          headers: { Authorization: `Bearer ${token}` }
                        });
                        
                        const payments = response.data.payments || [];
                        const stats = response.data.stats || {};
                        
                        if (payments.length === 0) {
                          toast.error('No payment data to export');
                          return;
                        }
                        
                        // Prepare data for Excel
                        const data = payments.map(p => ({
                          'Date': p.paid_at ? format(new Date(p.paid_at), 'MMM d, yyyy h:mm a') : '-',
                          'Student Name': p.student_name || '',
                          'Phone': p.phone || '',
                          'Grade': p.grade || '',
                          'Division': p.division || '-',
                          'Amount': p.amount || 0,
                          'Status': p.status || 'pending',
                          'Transaction ID': p.transaction_id || '-'
                        }));

                        // Create workbook
                        const wb = XLSX.utils.book_new();
                        
                        // Summary data
                        const summaryData = [
                          ['School Payment Report'],
                          ['School:', showOnboardingWorkflowModal?.school_name || 'School'],
                          ['Generated:', new Date().toLocaleString()],
                          ['Total Collected:', `₹${(stats.total_collected || 0).toLocaleString('en-IN')}`],
                          ['Students Paid:', stats.paid_count || 0],
                          ['Collection %:', `${stats.collection_percentage || 0}%`],
                          [''],
                        ];

                        const ws = XLSX.utils.aoa_to_sheet(summaryData);
                        XLSX.utils.sheet_add_json(ws, data, { origin: 'A8' });

                        ws['!cols'] = [
                          { wch: 20 }, { wch: 25 }, { wch: 15 }, { wch: 10 },
                          { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 20 }
                        ];

                        XLSX.utils.book_append_sheet(wb, ws, 'Payments');
                        XLSX.writeFile(wb, `${showOnboardingWorkflowModal?.school_name || 'School'}_Payments_${new Date().toISOString().split('T')[0]}.xlsx`);
                        toast.success('Excel file exported!');
                      } catch (err) {
                        console.error('Export error:', err);
                        toast.error('Failed to export data');
                      }
                    }}
                    className="text-xs px-3 py-1.5 bg-green-100 text-green-700 rounded-lg hover:bg-green-200 flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export Excel
                  </button>
                )}
                {showOnboardingWorkflowModal?.onboarding_workflow?.tracking_token && (
                  <button
                    onClick={() => {
                      const url = `${window.location.origin}/track/${showOnboardingWorkflowModal.onboarding_workflow.tracking_token}`;
                      navigator.clipboard.writeText(url);
                      toast.success('Tracking link copied!');
                    }}
                    className="text-xs px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg hover:bg-blue-200"
                  >
                    Copy Tracking Link
                  </button>
                )}
                <button
                  onClick={() => handleRegenerateWorkflow(showOnboardingWorkflowModal.id)}
                  className="text-xs px-3 py-1.5 bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200 flex items-center gap-1"
                  title="Re-sync steps based on current program details (kit type & training type)"
                >
                  <RefreshCw className="w-3 h-3" /> Sync Steps
                </button>
              </div>
            </DialogTitle>
          </DialogHeader>
          
          {showOnboardingWorkflowModal?.onboarding_workflow && (
            <div className="space-y-6">
              {/* Progress Bar */}
              <div className="bg-slate-100 rounded-full h-3 overflow-hidden">
                <div 
                  className="h-full bg-gradient-to-r from-green-500 to-emerald-500 transition-all"
                  style={{ 
                    width: `${Object.values(showOnboardingWorkflowModal.onboarding_workflow.steps || {}).filter(s => s.completed).length / Math.max(Object.keys(showOnboardingWorkflowModal.onboarding_workflow.steps || {}).length, 1) * 100}%` 
                  }}
                />
              </div>
              
              {/* Steps Grid */}
              <div className="space-y-4">
                {Object.entries(showOnboardingWorkflowModal.onboarding_workflow.steps || {}).map(([key, step]) => {
                  // For student_training schools, the teacher_training step is renamed
                  const trainingType = showOnboardingWorkflowModal.onboarding_data?.training_type;
                  const isStudentTraining = ['student_training', 'oll_teacher_training'].includes(trainingType);
                  const stepDefault = ONBOARDING_STEP_DEFAULTS[key] || {};
                  const rawStepTitle = (key === 'book_allocation' && step.title === 'Book Allocation')
                    ? 'Book Distribution'
                    : step.title;
                  const displayTitle = (key === 'teacher_training' && isStudentTraining)
                    ? 'Teacher Allocation and School Approval'
                    : (rawStepTitle || stepDefault.title || key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
                  const displayDesc = (key === 'teacher_training' && isStudentTraining)
                    ? 'School allocates teachers and provides formal approval for program execution'
                    : (step.description || stepDefault.description || '');
                  return (
                  <div 
                    key={key}
                    className={`border rounded-xl p-4 ${step.completed ? 'bg-green-50 border-green-200' : 'bg-white border-slate-200'}`}
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex items-start gap-3">
                        <button
                          onClick={() => handleUpdateOnboardingStep(
                            showOnboardingWorkflowModal.id,
                            key,
                            { completed: !step.completed }
                          )}
                          className={`mt-0.5 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
                            step.completed 
                              ? 'bg-green-500 border-green-500 text-white' 
                              : 'border-slate-300 hover:border-green-400'
                          }`}
                        >
                          {step.completed && <CheckCircle2 className="w-4 h-4" />}
                        </button>
                        <div>
                          <h4 className={`font-semibold text-sm ${step.completed ? 'text-green-900' : 'text-slate-900'}`}>
                            {displayTitle}
                          </h4>
                          {displayDesc && <p className="text-sm text-slate-600">{displayDesc}</p>}
                          {step.completed_date && (
                            <p className="text-xs text-green-700 mt-1">
                              Completed: {format(new Date(step.completed_date), 'MMM d, yyyy h:mm a')}
                            </p>
                          )}
                        </div>
                      </div>
                      {/* Send step email */}
                      <button
                        onClick={() => setEmailModal({
                          mode: 'onboarding_step',
                          schoolId: showOnboardingWorkflowModal.id,
                          stepKey: key,
                          stepTitle: displayTitle,
                          initialSubject: '',
                          initialBody: '',
                          recipients: (showOnboardingWorkflowModal.onboarding_data?.school_contacts || [])
                            .filter(c => c.email).map(c => ({ email: c.email, name: c.name })),
                        })}
                        className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 border border-blue-200 rounded px-2 py-1 hover:bg-blue-50 transition-colors shrink-0"
                        title="Send email notification for this step"
                      >
                        <Mail className="w-3.5 h-3.5" /> Email
                      </button>
                    </div>
                    
                    {/* Step-specific fields */}
                    <div className="mt-4 pl-9 space-y-3">
                      {/* Payment Collection */}
                      {key === 'payment_collection' && (
                        <div className="space-y-3">
                          {/* Online Student Payment Links - Show if payment_mode is online */}
                          {showOnboardingWorkflowModal?.onboarding_data?.payment_mode === 'online' && showOnboardingWorkflowModal?.onboarding_data?.payment_method === 'student' && (
                            <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                              <p className="text-sm font-medium text-green-800 mb-2">Online Student Fee Collection</p>
                              <div className="flex flex-wrap gap-2">
                                <a 
                                  href={`/school-pay/${showOnboardingWorkflowModal.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white text-xs rounded-lg hover:bg-green-700 transition-colors"
                                >
                                  <CreditCard className="w-3.5 h-3.5" /> Student Payment Link
                                </a>
                                <a 
                                  href={`/admin/school-payments/${showOnboardingWorkflowModal.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs rounded-lg hover:bg-blue-700 transition-colors"
                                >
                                  <BarChart3 className="w-3.5 h-3.5" /> Payment Tracker
                                </a>
                                <button
                                  onClick={() => {
                                    const url = `${window.location.origin}/school-pay/${showOnboardingWorkflowModal.id}`;
                                    navigator.clipboard.writeText(url);
                                    toast.success('Payment link copied!');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-600 text-white text-xs rounded-lg hover:bg-slate-700 transition-colors"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" /> Copy Link
                                </button>
                              </div>
                              {showOnboardingWorkflowModal?.onboarding_data?.deadline_date && (
                                <p className="text-xs text-green-700 mt-2">
                                  Deadline: {format(new Date(showOnboardingWorkflowModal.onboarding_data.deadline_date), 'MMM d, yyyy')}
                                </p>
                              )}
                            </div>
                          )}
                          
                          {/* Show Payment Tranches from onboarding_data */}
                          {showOnboardingWorkflowModal?.onboarding_data?.payment_mode !== 'online' && showOnboardingWorkflowModal?.onboarding_data?.payment_tranches?.length > 0 ? (
                            <div className="space-y-2">
                              <label className="text-xs text-slate-500 font-medium">Payment Tranches</label>
                              {showOnboardingWorkflowModal.onboarding_data.payment_tranches.map((tranche, idx) => {
                                const tranchePayment = showOnboardingWorkflowModal.payments?.find(p => p.tranche_index === idx);
                                return (
                                  <div key={idx} className="bg-white border rounded-lg p-3">
                                    <div className="flex items-center justify-between mb-2">
                                      <span className="font-medium text-slate-700">Tranche {idx + 1}</span>
                                      <span className={`px-2 py-0.5 rounded-full text-xs ${
                                        tranchePayment?.status === 'paid' 
                                          ? 'bg-green-100 text-green-700' 
                                          : 'bg-yellow-100 text-yellow-700'
                                      }`}>
                                        {tranchePayment?.status || 'pending'}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-2 text-sm">
                                      {tranche.percentage && (
                                        <div>
                                          <span className="text-slate-500">%:</span>
                                          <span className="ml-1 font-medium">{tranche.percentage}%</span>
                                        </div>
                                      )}
                                      <div>
                                        <span className="text-slate-500">Amount:</span>
                                        <span className="ml-1 font-medium text-green-600">₹{(tranche.amount || 0).toLocaleString()}</span>
                                      </div>
                                      <div>
                                        <span className="text-slate-500">Due:</span>
                                        <span className="ml-1 font-medium">
                                          {tranche.date ? format(new Date(tranche.date), 'MMM d, yyyy') : '-'}
                                        </span>
                                      </div>
                                    </div>
                                    {/* Download buttons + Email actions */}
                                    <div className="flex items-center gap-3 mt-2 pt-2 border-t flex-wrap">
                                      {tranchePayment?.invoice_url ? (
                                        <button 
                                          onClick={() => downloadFile(tranchePayment.invoice_url, `Invoice_${showOnboardingWorkflowModal.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche${idx + 1}.pdf`)}
                                          className="text-blue-600 text-xs flex items-center gap-1 hover:underline"
                                        >
                                          <Download className="w-3 h-3" /> Invoice
                                        </button>
                                      ) : (
                                        <span className="text-slate-400 text-xs">No invoice</span>
                                      )}
                                      {tranchePayment?.receipt_url ? (
                                        <button 
                                          onClick={() => downloadFile(tranchePayment.receipt_url, `Receipt_${showOnboardingWorkflowModal.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche${idx + 1}.pdf`)}
                                          className="text-green-600 text-xs flex items-center gap-1 hover:underline"
                                        >
                                          <Download className="w-3 h-3" /> Receipt
                                        </button>
                                      ) : (
                                        <span className="text-slate-400 text-xs">No receipt</span>
                                      )}
                                      <div className="flex items-center gap-1.5 ml-auto">
                                        <button
                                          onClick={() => setEmailModal({
                                            mode: 'payment', paymentType: 'invoice',
                                            schoolId: showOnboardingWorkflowModal.id,
                                            tranche: { ...tranche, label: `Tranche ${idx+1}`, due_date: tranche.date },
                                            trancheIndex: idx,
                                            initialSubject: `Invoice — ${showOnboardingWorkflowModal.school_name} Tranche ${idx+1}`,
                                            initialBody: '',
                                            recipients: (showOnboardingWorkflowModal.onboarding_data?.school_contacts || []).filter(c=>c.email).map(c=>({email:c.email,name:c.name})),
                                          })}
                                          className="text-blue-600 text-xs flex items-center gap-1 border border-blue-200 rounded px-2 py-0.5 hover:bg-blue-50"
                                          title="Send invoice email with PDF"
                                        ><Mail className="w-3 h-3" /> Invoice</button>
                                        <button
                                          onClick={() => setEmailModal({
                                            mode: 'payment', paymentType: 'reminder',
                                            schoolId: showOnboardingWorkflowModal.id,
                                            tranche: { ...tranche, label: `Tranche ${idx+1}`, due_date: tranche.date },
                                            trancheIndex: idx,
                                            initialSubject: `Payment Reminder — ${showOnboardingWorkflowModal.school_name} Tranche ${idx+1}`,
                                            initialBody: '',
                                            recipients: (showOnboardingWorkflowModal.onboarding_data?.school_contacts || []).filter(c=>c.email).map(c=>({email:c.email,name:c.name})),
                                          })}
                                          className="text-amber-600 text-xs flex items-center gap-1 border border-amber-200 rounded px-2 py-0.5 hover:bg-amber-50"
                                          title="Send gentle payment reminder"
                                        ><Mail className="w-3 h-3" /> Reminder</button>
                                        <button
                                          onClick={() => setEmailModal({
                                            mode: 'payment', paymentType: 'overdue',
                                            schoolId: showOnboardingWorkflowModal.id,
                                            tranche: { ...tranche, label: `Tranche ${idx+1}`, due_date: tranche.date },
                                            trancheIndex: idx,
                                            initialSubject: `Overdue Notice — ${showOnboardingWorkflowModal.school_name} Tranche ${idx+1}`,
                                            initialBody: '',
                                            recipients: (showOnboardingWorkflowModal.onboarding_data?.school_contacts || []).filter(c=>c.email).map(c=>({email:c.email,name:c.name})),
                                          })}
                                          className="text-red-600 text-xs flex items-center gap-1 border border-red-200 rounded px-2 py-0.5 hover:bg-red-50"
                                          title="Send overdue payment notice"
                                        ><Mail className="w-3 h-3" /> Overdue</button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : showOnboardingWorkflowModal?.onboarding_data?.payment_mode !== 'online' && (
                            <div className="text-sm text-slate-500 bg-slate-50 p-3 rounded-lg">
                              No payment tranches defined. Set up tranches when converting the school.
                            </div>
                          )}
                          
                          <p className="text-xs text-blue-600 mt-2">
                            <a href="/admin/orders" className="hover:underline">
                              → Manage payments in Orders → School Payments
                            </a>
                          </p>
                          
                          {/* Raise PO Request Button - shown when payment step is complete or at least one payment received */}
                          {(() => {
                            const paymentStep = showOnboardingWorkflowModal?.onboarding_workflow?.steps?.payment_collection;
                            const hasPaidTranche = showOnboardingWorkflowModal?.payments?.some(p => p.status === 'paid');
                            const canRaisePO = paymentStep?.completed || hasPaidTranche;
                            const existingPOs = showOnboardingWorkflowModal?.po_requests || [];
                            return canRaisePO ? (
                              <div className="mt-3 pt-3 border-t border-slate-200">
                                {existingPOs.length > 0 && (
                                  <div className="mb-2 space-y-1">
                                    {existingPOs.map((po, i) => (
                                      <div key={i} className="text-xs bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 flex items-center justify-between">
                                        <span className="text-blue-700 font-medium">{po.po_number} ({po.products?.length} items)</span>
                                        <div className="flex items-center gap-2">
                                          <span className="text-blue-500">{po.status}</span>
                                          {po.tracking_url && (
                                            <a href={po.tracking_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Track</a>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <button
                                  onClick={() => openGeneratePOModal(showOnboardingWorkflowModal)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-xs rounded-lg hover:bg-indigo-700 transition-colors font-medium"
                                  data-testid="raise-po-btn"
                                >
                                  <Package className="w-3.5 h-3.5" />
                                  Generate PO
                                </button>
                              </div>
                            ) : null;
                          })()}
                        </div>
                      )}
                      
                      {/* WhatsApp Group Creation */}
                      {key === 'whatsapp_group' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">WhatsApp Group Name</label>
                              <Input
                                value={step.data?.group_name || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'group_name', e.target.value,
                                )}
                                placeholder={`e.g. OLL x ${showOnboardingWorkflowModal.school_name || 'School'}`}
                                className="h-9"
                                data-testid="whatsapp-group-name"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Created Date</label>
                              <Input
                                type="date"
                                value={step.data?.created_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'created_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-slate-600 font-medium">Group Invite Link</label>
                            <div className="flex gap-2">
                              <Input
                                value={step.data?.group_link || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'group_link', e.target.value,
                                )}
                                placeholder="https://chat.whatsapp.com/..."
                                className="h-9 flex-1"
                                data-testid="whatsapp-group-link"
                              />
                              {step.data?.group_link && (
                                <a
                                  href={step.data.group_link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-center h-9 px-3 bg-emerald-50 text-emerald-700 rounded-lg hover:bg-emerald-100 text-xs font-medium shrink-0"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 mr-1" /> Open
                                </a>
                              )}
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-slate-600 font-medium">Members Added / Notes</label>
                            <Input
                              value={step.data?.members_added || ''}
                              onChange={(e) => handleStepFieldChange(
                                showOnboardingWorkflowModal.id, key,
                                'members_added', e.target.value,
                              )}
                              placeholder="Principal, Coordinator, RM, Educator..."
                              className="h-9"
                            />
                          </div>
                        </div>
                      )}

                      {/* RM Allocation */}
                      {key === 'rm_allocation' && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50/70 border border-indigo-200 rounded-lg p-3">
                            <div>
                              <p className="text-xs font-semibold text-indigo-900">
                                Assigned Relationship Manager
                              </p>
                              <p className="text-sm font-medium text-slate-800 mt-0.5">
                                {step.data?.rm_name || showOnboardingWorkflowModal?.relationship_manager_name || 'No RM assigned yet'}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setShowAssignRMModal(showOnboardingWorkflowModal)}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs"
                              data-testid="onboarding-assign-rm-btn"
                            >
                              <UserPlus className="w-3.5 h-3.5 mr-1.5" />
                              {(step.data?.rm_name || showOnboardingWorkflowModal?.relationship_manager_name) ? 'Change RM' : 'Assign RM'}
                            </Button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Allocation Date</label>
                              <Input
                                type="date"
                                value={step.data?.allocation_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'allocation_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Notes</label>
                              <Input
                                value={step.data?.notes || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'notes', e.target.value,
                                )}
                                placeholder="RM allocation notes..."
                                className="h-9"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Kit Delivery */}
                      {key === 'kit_delivery' && (
                        <div className="space-y-3">
                          {/* Fetch from ProcureWay button */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => fetchSchoolPoData(showOnboardingWorkflowModal.id)}
                              disabled={loadingPoData}
                              className="text-xs"
                            >
                              {loadingPoData ? (
                                <>
                                  <RefreshCcw className="w-3 h-3 animate-spin mr-1" />
                                  Fetching...
                                </>
                              ) : (
                                <>
                                  <RefreshCcw className="w-3 h-3 mr-1" />
                                  Fetch from ProcureWay
                                </>
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => syncExpensesFromPO(showOnboardingWorkflowModal.id)}
                              disabled={syncingExpenses}
                              className="text-xs text-green-600 border-green-200 hover:bg-green-50"
                            >
                              {syncingExpenses ? (
                                <>
                                  <RefreshCcw className="w-3 h-3 animate-spin mr-1" />
                                  Syncing...
                                </>
                              ) : (
                                <>
                                  <DollarSign className="w-3 h-3 mr-1" />
                                  Sync Expenses
                                </>
                              )}
                            </Button>
                          </div>
                          
                          {/* Show PO info if available */}
                          {step.data?.po_number && (
                            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm">
                              <div className="flex items-center gap-2 text-blue-700 font-medium mb-2">
                                <Package className="w-4 h-4" />
                                PO: {step.data.po_number}
                                {step.data.po_status && (
                                  <span className={`text-xs px-2 py-0.5 rounded-full ${
                                    step.data.po_status === 'dispatched' ? 'bg-green-100 text-green-700' :
                                    step.data.po_status === 'sent' ? 'bg-yellow-100 text-yellow-700' :
                                    'bg-slate-100 text-slate-700'
                                  }`}>
                                    {step.data.po_status}
                                  </span>
                                )}
                              </div>
                              {step.data.vendor_name && (
                                <p className="text-xs text-slate-600">Vendor: {step.data.vendor_name}</p>
                              )}
                            </div>
                          )}

                          {/* Show all raised PO requests */}
                          {showOnboardingWorkflowModal?.po_requests?.length > 0 && (
                            <div className="space-y-2">
                              <p className="text-xs font-semibold text-slate-600">Raised PO Requests</p>
                              {showOnboardingWorkflowModal.po_requests.map((po, poIdx) => (
                                <div key={poIdx} className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-sm">
                                  <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-2">
                                      <Package className="w-4 h-4 text-indigo-600" />
                                      <span className="font-semibold text-indigo-700">{po.po_number}</span>
                                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                                        po.status === 'delivered' || po.status === 'closed' ? 'bg-green-100 text-green-700' :
                                        po.status === 'dispatched' ? 'bg-blue-100 text-blue-700' :
                                        po.status === 'confirmed' ? 'bg-teal-100 text-teal-700' :
                                        po.status === 'sent' ? 'bg-yellow-100 text-yellow-700' :
                                        'bg-slate-100 text-slate-600'
                                      }`}>
                                        {po.status || 'request'}
                                      </span>
                                    </div>
                                    {po.tracking_url && (
                                      <a href={po.tracking_url} target="_blank" rel="noopener noreferrer"
                                        className="text-xs text-indigo-600 hover:underline flex items-center gap-1">
                                        <ExternalLink className="w-3 h-3" /> Track
                                      </a>
                                    )}
                                  </div>
                                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600">
                                    <p>Delivery Date: <span className="font-medium text-slate-800">
                                      {po.delivery_date ? new Date(po.delivery_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                                    </span></p>
                                    <p>Raised: <span className="font-medium text-slate-800">
                                      {po.raised_at ? new Date(po.raised_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                                    </span></p>
                                    <p>Products: <span className="font-medium text-slate-800">{po.products?.length || 0} items</span></p>
                                    <p>By: <span className="font-medium text-slate-800">{po.raised_by || '-'}</span></p>
                                  </div>
                                  {po.products?.length > 0 && (
                                    <div className="mt-2 pt-2 border-t border-indigo-100">
                                      <div className="flex flex-wrap gap-1">
                                        {po.products.map((prod, pIdx) => (
                                          <span key={pIdx} className="text-xs bg-white border border-indigo-100 rounded px-2 py-0.5 text-slate-700">
                                            {prod.product_name} x{prod.quantity}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-500">Dispatch Date</label>
                              <Input
                                type="date"
                                value={step.data?.dispatch_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'dispatch_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Delivery Date</label>
                              <Input
                                type="date"
                                value={step.data?.delivery_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'delivery_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-slate-500">Tracking Link</label>
                            <div className="flex gap-2">
                              <Input
                                value={step.data?.tracking_link || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'tracking_link', e.target.value,
                                )}
                                placeholder="Enter tracking URL"
                                className="h-9 flex-1"
                              />
                              {step.data?.tracking_link && (
                                <a
                                  href={step.data.tracking_link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-center h-9 px-3 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100"
                                >
                                  <ExternalLink className="w-4 h-4" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Book Delivery */}
                      {key === 'book_delivery' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Dispatch Date</label>
                              <Input
                                type="date"
                                value={step.data?.dispatch_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'dispatch_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Delivery Date</label>
                              <Input
                                type="date"
                                value={step.data?.delivery_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'delivery_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Total Books Count</label>
                              <Input
                                type="number"
                                min="0"
                                value={step.data?.books_count ?? ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'books_count', e.target.value,
                                )}
                                placeholder="e.g. 250"
                                className="h-9"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Tracking Link</label>
                              <div className="flex gap-2">
                                <Input
                                  value={step.data?.tracking_link || ''}
                                  onChange={(e) => handleStepFieldChange(
                                    showOnboardingWorkflowModal.id, key,
                                    'tracking_link', e.target.value,
                                  )}
                                  placeholder="Book shipment tracking URL"
                                  className="h-9 flex-1"
                                />
                                {step.data?.tracking_link && (
                                  <a
                                    href={step.data.tracking_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center justify-center h-9 px-3 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100"
                                  >
                                    <ExternalLink className="w-4 h-4" />
                                  </a>
                                )}
                              </div>
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Notes</label>
                              <Input
                                value={step.data?.notes || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'notes', e.target.value,
                                )}
                                placeholder="Courier / delivery notes..."
                                className="h-9"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Book Distribution */}
                      {key === 'book_allocation' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Distribution Date</label>
                              <Input
                                type="date"
                                value={step.data?.allocation_date || step.data?.distribution_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'allocation_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Books Distributed</label>
                              <Input
                                type="number"
                                min="0"
                                value={step.data?.books_allocated ?? step.data?.books_distributed ?? ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'books_allocated', e.target.value,
                                )}
                                placeholder="e.g. 240"
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Grades / Classes Covered</label>
                              <Input
                                value={step.data?.grades_covered || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'grades_covered', e.target.value,
                                )}
                                placeholder="e.g. Grades 1 to 8"
                                className="h-9"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-slate-600 font-medium">Notes</label>
                            <Input
                              value={step.data?.notes || ''}
                              onChange={(e) => handleStepFieldChange(
                                showOnboardingWorkflowModal.id, key,
                                'notes', e.target.value,
                              )}
                              placeholder="Student/teacher book distribution remarks..."
                              className="h-9"
                            />
                          </div>
                        </div>
                      )}
                      
                      {/* Technical Check - Checklist */}
                      {key === 'technical_check' && step.data?.checklist && (
                        <div className="space-y-2">
                          {step.data.checklist.map((item, idx) => (
                            <label key={idx} className="flex items-center gap-2 text-sm cursor-pointer">
                              <input
                                type="checkbox"
                                checked={item.checked}
                                onChange={() => {
                                  const newChecklist = [...step.data.checklist];
                                  newChecklist[idx].checked = !newChecklist[idx].checked;
                                  handleUpdateOnboardingStep(
                                    showOnboardingWorkflowModal.id, key,
                                    { data: { checklist: newChecklist } }
                                  );
                                }}
                                className="h-4 w-4 rounded border-slate-300"
                              />
                              <span className={item.checked ? 'text-green-700' : 'text-slate-600'}>
                                {item.item}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      
                      {/* Teacher Training */}
                      {key === 'teacher_training' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-500">Training Date</label>
                              <Input
                                type="date"
                                value={step.data?.training_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'training_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Teachers Count</label>
                              <Input
                                type="number"
                                value={step.data?.teachers_count || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'teachers_count', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                          </div>
                          {step.data?.checklist && (
                            <div className="space-y-2">
                              {step.data.checklist.map((item, idx) => (
                                <label key={idx} className="flex items-center gap-2 text-sm cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={item.checked}
                                    onChange={() => {
                                      const newChecklist = [...step.data.checklist];
                                      newChecklist[idx].checked = !newChecklist[idx].checked;
                                      handleUpdateOnboardingStep(
                                        showOnboardingWorkflowModal.id, key,
                                        { data: { checklist: newChecklist } }
                                      );
                                    }}
                                    className="h-4 w-4 rounded border-slate-300"
                                  />
                                  <span className={item.checked ? 'text-green-700' : 'text-slate-600'}>
                                    {item.item}
                                  </span>
                                </label>
                              ))}
                            </div>
                          )}

                          {/* Training Timetable — opens the standalone timetable
                              editor which syncs directly to the CheckIn API.
                              This is available for teacher-training schools
                              too, so the trainer's sessions can be tracked. */}
                          <div className="pt-2 border-t border-slate-100">
                            <div className="flex items-center justify-between mb-1.5">
                              <div>
                                <p className="text-xs font-semibold text-slate-700">Training Timetable</p>
                                <p className="text-[11px] text-slate-500">Schedule training sessions and sync them to CheckIn</p>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openStandaloneTimetableEditor(showOnboardingWorkflowModal)}
                                className="text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                                data-testid="teacher-training-timetable-btn"
                              >
                                <CalendarDays className="w-3.5 h-3.5 mr-1.5" />
                                {(showOnboardingWorkflowModal.checkin_timetable_ids?.length || showOnboardingWorkflowModal.checkin_timetable_id) ? 'Manage Timetable' : 'Add Timetable'}
                              </Button>
                            </div>
                            {(showOnboardingWorkflowModal.checkin_timetable_ids?.length || showOnboardingWorkflowModal.checkin_timetable_id) ? (
                              <p className="text-[11px] text-emerald-700">
                                ✓ Linked to CheckIn ({(showOnboardingWorkflowModal.checkin_timetable_ids?.length) || 1} timetable{(showOnboardingWorkflowModal.checkin_timetable_ids?.length || 0) > 1 ? 's' : ''})
                              </p>
                            ) : (
                              <p className="text-[11px] text-slate-400">No timetable linked yet.</p>
                            )}
                          </div>
                        </div>
                      )}
                      
                      {/* Calendar Making */}
                      {key === 'calendar_making' && (() => {
                        const events = Array.isArray(step.data?.events) ? step.data.events : [];
                        const EVENT_TYPES = [
                          { value: 'holiday',     label: 'Holiday',     color: 'bg-red-100 text-red-700 border-red-200' },
                          { value: 'workshop',    label: 'Workshop',    color: 'bg-purple-100 text-purple-700 border-purple-200' },
                          { value: 'exhibition',  label: 'Exhibition',  color: 'bg-amber-100 text-amber-700 border-amber-200' },
                          { value: 'competition', label: 'Competition', color: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
                          { value: 'exam',        label: 'Exam',        color: 'bg-blue-100 text-blue-700 border-blue-200' },
                          { value: 'ptm_meeting', label: 'PTM Meeting', color: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
                        ];
                        const typeMeta = (t) => EVENT_TYPES.find(e => e.value === t) || EVENT_TYPES[0];
                        const commit = (nextEvents) => handleStepFieldChange(
                          showOnboardingWorkflowModal.id, key, 'events', nextEvents,
                        );
                        const addEvent = () => {
                          const draft = {
                            id: `evt_${Date.now()}`,
                            type: 'holiday',
                            reason: '',
                            date_mode: 'single', // 'single' | 'multiple'
                            dates: [],           // array of ISO date strings YYYY-MM-DD
                            notes: '',
                          };
                          commit([...(events || []), draft]);
                        };
                        const updateEvent = (idx, patch) => {
                          const next = events.map((e, i) => i === idx ? { ...e, ...patch } : e);
                          commit(next);
                        };
                        const removeEvent = (idx) => commit(events.filter((_, i) => i !== idx));
                        const calFile = step.data?.calendar_file || null; // { url, name, type, size }
                        const setCalFile = (val) => handleStepFieldChange(
                          showOnboardingWorkflowModal.id, key, 'calendar_file', val,
                        );
                        const handleCalendarFileUpload = async (file) => {
                          if (!file) return;
                          const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'application/pdf'];
                          if (!allowed.includes(file.type)) {
                            toast.error('Only PNG, JPG/JPEG or PDF files are allowed');
                            return;
                          }
                          if (file.size > 15 * 1024 * 1024) {
                            toast.error('File too large — max 15 MB');
                            return;
                          }
                          const fd = new FormData();
                          fd.append('file', file);
                          try {
                            const res = await fetchClient.post(`${API}/upload`, fd, { headers: getAuthHeaders() });
                            setCalFile({
                              url: res.data.url,
                              name: file.name,
                              type: file.type,
                              size: file.size,
                              uploaded_at: new Date().toISOString(),
                            });
                            toast.success('Academic calendar uploaded');
                          } catch (err) {
                            toast.error('Failed to upload calendar file');
                          }
                        };
                        return (
                          <div className="space-y-3">
                            {/* Academic calendar file upload */}
                            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3" data-testid="cal-file-upload-block">
                              <div className="flex items-center justify-between mb-2">
                                <div>
                                  <p className="text-xs font-semibold text-slate-700">School Academic Calendar</p>
                                  <p className="text-[11px] text-slate-500">Upload the school's official academic calendar (PNG, JPG/JPEG or PDF · max 15 MB)</p>
                                </div>
                                {calFile && (
                                  <button
                                    type="button"
                                    onClick={() => setCalFile(null)}
                                    className="text-[11px] text-red-600 hover:text-red-700 hover:underline"
                                    data-testid="cal-file-remove-btn"
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                              {!calFile ? (
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="file"
                                    accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
                                    onChange={(e) => handleCalendarFileUpload(e.target.files?.[0])}
                                    className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 cursor-pointer"
                                    data-testid="cal-file-input"
                                  />
                                </label>
                              ) : (
                                <div className="rounded-md border border-emerald-200 bg-white p-2 flex items-start gap-3" data-testid="cal-file-preview">
                                  {calFile.type === 'application/pdf' ? (
                                    <div className="w-14 h-16 rounded bg-red-50 border border-red-100 flex items-center justify-center flex-shrink-0">
                                      <FileText className="w-6 h-6 text-red-600" />
                                    </div>
                                  ) : (
                                    <a href={calFile.url} target="_blank" rel="noreferrer" className="flex-shrink-0">
                                      <img
                                        src={calFile.url}
                                        alt={calFile.name || 'Academic calendar preview'}
                                        className="w-14 h-16 object-cover rounded border border-slate-200 hover:opacity-90"
                                      />
                                    </a>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-semibold text-slate-800 truncate" title={calFile.name}>{calFile.name || 'Academic Calendar'}</p>
                                    <p className="text-[10px] text-slate-500 mt-0.5">
                                      {calFile.type === 'application/pdf' ? 'PDF' : 'Image'} · {calFile.size ? `${(calFile.size / 1024).toFixed(0)} KB` : '—'}
                                      {calFile.uploaded_at ? ` · ${format(new Date(calFile.uploaded_at), 'd MMM yyyy')}` : ''}
                                    </p>
                                    <div className="mt-1.5 flex gap-2">
                                      <a
                                        href={calFile.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                                        data-testid="cal-file-view-btn"
                                      >
                                        <Eye className="w-3 h-3" /> View / Download
                                      </a>
                                      <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer">
                                        <RefreshCw className="w-3 h-3" /> Replace
                                        <input
                                          type="file"
                                          accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
                                          onChange={(e) => handleCalendarFileUpload(e.target.files?.[0])}
                                          className="hidden"
                                          data-testid="cal-file-replace-input"
                                        />
                                      </label>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between">
                              <p className="text-xs text-slate-500">
                                Add holidays, workshops, exhibitions, competitions and exams for the school year.
                              </p>
                              <Button
                                type="button" size="sm" variant="outline"
                                onClick={addEvent}
                                className="text-xs border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                data-testid="cal-add-event-btn"
                              >
                                <Plus className="w-3 h-3 mr-1" /> Add Event
                              </Button>
                            </div>

                            {events.length === 0 ? (
                              <div className="text-xs text-slate-400 text-center py-6 border border-dashed rounded-lg">
                                No events added yet. Click "Add Event" to start.
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {events.map((evt, idx) => {
                                  const meta = typeMeta(evt.type);
                                  const dates = Array.isArray(evt.dates) ? evt.dates : [];
                                  return (
                                    <div key={evt.id || idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2" data-testid={`cal-event-row-${idx}`}>
                                      <div className="flex gap-2 items-start">
                                        {/* Event Type */}
                                        <div className="flex-1 min-w-0">
                                          <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Event Type</label>
                                          <select
                                            value={evt.type || 'holiday'}
                                            onChange={(e) => updateEvent(idx, { type: e.target.value })}
                                            className={`w-full mt-0.5 h-8 px-2 rounded border text-xs font-medium ${meta.color}`}
                                            data-testid={`cal-event-type-${idx}`}
                                          >
                                            {EVENT_TYPES.map(t => (
                                              <option key={t.value} value={t.value}>{t.label}</option>
                                            ))}
                                          </select>
                                        </div>
                                        {/* Date Mode */}
                                        <div className="w-40">
                                          <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Date Mode</label>
                                          <div className="mt-0.5 flex bg-slate-100 rounded p-0.5">
                                            {['single', 'multiple'].map(m => (
                                              <button
                                                key={m}
                                                type="button"
                                                onClick={() => updateEvent(idx, { date_mode: m, dates: [] })}
                                                className={`flex-1 text-[11px] py-1 rounded font-semibold transition ${evt.date_mode === m ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
                                                data-testid={`cal-event-mode-${m}-${idx}`}
                                              >
                                                {m === 'single' ? 'Single' : 'Multi'}
                                              </button>
                                            ))}
                                          </div>
                                        </div>
                                        {/* Remove */}
                                        <button
                                          type="button"
                                          onClick={() => removeEvent(idx)}
                                          className="mt-4 p-1 text-slate-400 hover:text-red-600"
                                          data-testid={`cal-event-remove-${idx}`}
                                          title="Remove event"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>

                                      {/* Date picker */}
                                      <div>
                                        <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold block mb-1">
                                          {evt.date_mode === 'multiple' ? 'Pick Dates' : 'Pick Date'}
                                        </label>
                                        {(() => {
                                          const parseYmd = (s) => {
                                            const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
                                            return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
                                          };
                                          return (
                                        <div className="flex items-center gap-2">
                                          <Popover>
                                            <PopoverTrigger asChild>
                                              <Button
                                                type="button" variant="outline" size="sm"
                                                className="flex-1 justify-start text-xs h-8 font-normal"
                                                data-testid={`cal-event-datepicker-${idx}`}
                                              >
                                                <Calendar className="w-3 h-3 mr-1.5" />
                                                {dates.length === 0
                                                  ? <span className="text-slate-400">Select date{evt.date_mode === 'multiple' ? 's' : ''}...</span>
                                                  : dates.length <= 3
                                                    ? dates.map(d => {
                                                        const parsed = parseYmd(d);
                                                        return parsed ? format(parsed, 'MMM d') : d;
                                                      }).join(', ')
                                                    : `${dates.length} dates selected`}
                                              </Button>
                                            </PopoverTrigger>
                                            <PopoverContent portal={false} align="start" className="p-0 w-auto z-[120] bg-white shadow-xl border border-slate-200">
                                              <CalendarComponent
                                                mode={evt.date_mode === 'multiple' ? 'multiple' : 'single'}
                                                selected={evt.date_mode === 'multiple'
                                                  ? dates.map(parseYmd).filter(Boolean)
                                                  : (dates[0] ? parseYmd(dates[0]) : undefined)}
                                                onSelect={(v) => {
                                                  if (!v) return updateEvent(idx, { dates: [] });
                                                  const list = Array.isArray(v) ? v : [v];
                                                  const iso = list
                                                    .filter(Boolean)
                                                    .map(d => format(d, 'yyyy-MM-dd'));
                                                  updateEvent(idx, { dates: iso });
                                                }}
                                              />
                                            </PopoverContent>
                                          </Popover>
                                          {evt.date_mode !== 'multiple' && (
                                            <input
                                              type="date"
                                              value={dates[0] || ''}
                                              onChange={(e) => {
                                                const v = e.target.value;
                                                updateEvent(idx, { dates: v ? [v] : [] });
                                              }}
                                              className="h-8 px-2 rounded border border-slate-200 text-xs text-slate-700 bg-white"
                                              data-testid={`cal-event-date-input-${idx}`}
                                              title="Direct date entry"
                                            />
                                          )}
                                        </div>
                                          );
                                        })()}
                                        {dates.length > 0 && (
                                          <div className="mt-1 flex flex-wrap gap-1">
                                            {dates.slice(0, 8).map(d => (
                                              <span key={d} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                                {format(new Date(d), 'd MMM yyyy')}
                                              </span>
                                            ))}
                                            {dates.length > 8 && (
                                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">+{dates.length - 8} more</span>
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      {/* PTM Meeting Timing (and optional timing for meetings) */}
                                      {evt.type === 'ptm_meeting' && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                          <div>
                                            <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold block mb-0.5">Start Time</label>
                                            <Input
                                              type="time"
                                              value={evt.start_time || ''}
                                              onChange={(e) => updateEvent(idx, { start_time: e.target.value })}
                                              className="h-8 text-xs"
                                              data-testid={`cal-event-start-time-${idx}`}
                                            />
                                          </div>
                                          <div>
                                            <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold block mb-0.5">End Time</label>
                                            <Input
                                              type="time"
                                              value={evt.end_time || ''}
                                              onChange={(e) => updateEvent(idx, { end_time: e.target.value })}
                                              className="h-8 text-xs"
                                              data-testid={`cal-event-end-time-${idx}`}
                                            />
                                          </div>
                                        </div>
                                      )}

                                      {/* Reason / Title */}
                                      <div>
                                        <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold block mb-0.5">
                                          {evt.type === 'holiday' ? 'Reason' : 'Title'}
                                        </label>
                                        <Input
                                          value={evt.reason || ''}
                                          onChange={(e) => updateEvent(idx, { reason: e.target.value })}
                                          placeholder={
                                            evt.type === 'holiday'     ? 'e.g. Diwali, Independence Day' :
                                            evt.type === 'workshop'    ? 'e.g. Robotics Workshop' :
                                            evt.type === 'exhibition'  ? 'e.g. Annual Science Expo' :
                                            evt.type === 'competition' ? 'e.g. Techathon Round 1' :
                                            evt.type === 'ptm_meeting' ? 'e.g. Term 1 PTM / Parent-Teacher Meeting' :
                                                                         'e.g. Term End Exams'
                                          }
                                          className="h-8 text-xs"
                                          data-testid={`cal-event-reason-${idx}`}
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Overall notes */}
                            <div>
                              <label className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold block mb-0.5">Notes (optional)</label>
                              <Textarea
                                value={step.data?.notes || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'notes', e.target.value,
                                )}
                                placeholder="Any additional calendar notes..."
                                className="min-h-[50px] text-xs"
                                data-testid="cal-overall-notes"
                              />
                            </div>
                          </div>
                        );
                      })()}
                      
                      {/* Timetable */}
                      {key === 'timetable_finalization' && (
                        <div className="space-y-3">
                          {/* Summary if already created */}
                          {step.data?.timetable_created && showTimetableBuilder !== showOnboardingWorkflowModal.id && (
                            <div className="p-3 bg-indigo-50 rounded-lg border border-indigo-100">
                              <p className="text-xs font-semibold text-indigo-700 mb-1">Timetable Created</p>
                              <div className="text-xs text-indigo-600 space-y-0.5">
                                {step.data?.days_of_week?.length > 0 && <p>Days: {step.data.days_of_week.join(', ')}</p>}
                                {step.data?.start_date && <p>Period: {step.data.start_date} → {step.data.end_date || '—'}</p>}
                                {step.data?.session_mode && <p>Mode: {step.data.session_mode === 'online' ? 'Online' : 'Offline'}</p>}
                                {step.data?.sessions_per_week && <p>Sessions/week: {step.data.sessions_per_week}</p>}
                              </div>
                            </div>
                          )}

                          {/* Create / Edit button */}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (showTimetableBuilder === showOnboardingWorkflowModal.id) {
                                setShowTimetableBuilder(null);
                              } else {
                                // Pre-fill from saved step data
                                setTimetableFormLocal({
                                  session_mode: step.data?.session_mode || 'offline',
                                  start_date: step.data?.start_date || '',
                                  end_date: step.data?.end_date || '',
                                  days_of_week: step.data?.days_of_week || [],
                                  time_slots: step.data?.time_slots || {},
                                  sessions_per_week: step.data?.sessions_per_week || '',
                                  timetable_status: step.data?.timetable_status || 'active',
                                  notes: step.data?.notes || '',
                                  educator_id: step.data?.educator_id || '',
                                });
                                setShowTimetableBuilder(showOnboardingWorkflowModal.id);
                                fetchCheckinEducators();
                              }
                            }}
                            className={`text-xs ${step.data?.timetable_created ? 'border-indigo-200 text-indigo-600 hover:bg-indigo-50' : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'}`}
                            data-testid="create-timetable-btn"
                          >
                            <CalendarDays className="w-3.5 h-3.5 mr-1.5" />
                            {showTimetableBuilder === showOnboardingWorkflowModal.id ? 'Close' : step.data?.timetable_created ? 'Edit Timetable' : 'Create Timetable'}
                          </Button>

                          {/* Timetable Builder Form */}
                          {showTimetableBuilder === showOnboardingWorkflowModal.id && (
                            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 space-y-3">
                              <p className="text-xs font-semibold text-slate-700">Timetable Configuration</p>

                              {/* Educator selector */}
                              <div>
                                <label className="text-xs text-slate-500 mb-1 block">Educator *</label>
                                <select
                                  value={timetableFormLocal.educator_id}
                                  onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, educator_id: e.target.value }))}
                                  className="w-full h-8 px-2 border border-slate-200 rounded-lg text-xs bg-white"
                                >
                                  <option value="">{checkinEducatorsLoading ? 'Loading educators...' : '— Select Educator —'}</option>
                                  {checkinEducators.map(e => (
                                    <option key={e.id} value={e.id}>{e.full_name || e.email}</option>
                                  ))}
                                </select>
                              </div>

                              {/* School + Mode */}
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">School</label>
                                  <Input value={showOnboardingWorkflowModal.school_name || ''} readOnly className="h-8 text-xs bg-slate-100 text-slate-600" />
                                </div>
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">Session Mode</label>
                                  <select
                                    value={timetableFormLocal.session_mode}
                                    onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, session_mode: e.target.value }))}
                                    className="w-full h-8 px-2 border border-slate-200 rounded-lg text-xs"
                                  >
                                    <option value="offline">Offline</option>
                                    <option value="online">Online</option>
                                  </select>
                                </div>
                              </div>

                              {/* Start / End Date */}
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">Start Date *</label>
                                  <Input type="date" value={timetableFormLocal.start_date} onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, start_date: e.target.value }))} className="h-8 text-xs" />
                                </div>
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">End Date *</label>
                                  <Input type="date" value={timetableFormLocal.end_date} onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, end_date: e.target.value }))} className="h-8 text-xs" />
                                </div>
                              </div>

                              {/* Days of Week */}
                              <div>
                                <label className="text-xs text-slate-500 mb-1.5 block">Days of Week *</label>
                                <div className="flex flex-wrap gap-1.5">
                                  {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => (
                                    <button
                                      key={day}
                                      type="button"
                                      onClick={() => {
                                        const days = timetableFormLocal.days_of_week || [];
                                        const newDays = days.includes(day) ? days.filter(d => d !== day) : [...days, day];
                                        // Initialize empty slot for new day
                                        const slots = { ...timetableFormLocal.time_slots };
                                        if (!days.includes(day)) slots[day] = slots[day] || [{ start: '', end: '' }];
                                        setTimetableFormLocal(prev => ({ ...prev, days_of_week: newDays, time_slots: slots }));
                                      }}
                                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${(timetableFormLocal.days_of_week||[]).includes(day) ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-600 hover:border-indigo-300 bg-white'}`}
                                    >
                                      {day}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {/* Time Slots per Day */}
                              {(timetableFormLocal.days_of_week||[]).length > 0 && (
                                <div className="space-y-2">
                                  {(timetableFormLocal.days_of_week||[]).map(day => (
                                    <div key={day} className="bg-white rounded-lg border border-slate-200 p-2">
                                      <div className="flex items-center justify-between mb-1.5">
                                        <span className="text-xs font-medium text-slate-700">{day}</span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const slots = [...(timetableFormLocal.time_slots?.[day] || [])];
                                            setTimetableFormLocal(prev => ({ ...prev, time_slots: { ...prev.time_slots, [day]: [...slots, { start: '', end: '' }] } }));
                                          }}
                                          className="text-xs text-indigo-600 hover:text-indigo-700"
                                        >+ Add Slot</button>
                                      </div>
                                      {(timetableFormLocal.time_slots?.[day] || [{ start: '', end: '' }]).map((slot, i) => (
                                        <div key={i} className="flex gap-1.5 items-center mb-1">
                                          <Input type="time" value={slot.start}
                                            onChange={(e) => { const s = [...(timetableFormLocal.time_slots?.[day]||[])]; s[i]={...s[i],start:e.target.value}; setTimetableFormLocal(prev => ({...prev,time_slots:{...prev.time_slots,[day]:s}})); }}
                                            className="h-7 flex-1 text-xs" placeholder="Start" />
                                          <span className="text-slate-400 text-xs">–</span>
                                          <Input type="time" value={slot.end}
                                            onChange={(e) => { const s = [...(timetableFormLocal.time_slots?.[day]||[])]; s[i]={...s[i],end:e.target.value}; setTimetableFormLocal(prev => ({...prev,time_slots:{...prev.time_slots,[day]:s}})); }}
                                            className="h-7 flex-1 text-xs" placeholder="End" />
                                          {(timetableFormLocal.time_slots?.[day]||[]).length > 1 && (
                                            <button type="button"
                                              onClick={() => { const s = (timetableFormLocal.time_slots?.[day]||[]).filter((_,si)=>si!==i); setTimetableFormLocal(prev=>({...prev,time_slots:{...prev.time_slots,[day]:s}})); }}
                                              className="text-red-400 hover:text-red-600"><X className="w-3 h-3" /></button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Sessions / Status */}
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">Sessions per Week</label>
                                  <Input type="number" value={timetableFormLocal.sessions_per_week}
                                    onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, sessions_per_week: e.target.value }))}
                                    placeholder="e.g., 2" className="h-8 text-xs" />
                                </div>
                                <div>
                                  <label className="text-xs text-slate-500 mb-1 block">Status</label>
                                  <select value={timetableFormLocal.timetable_status}
                                    onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, timetable_status: e.target.value }))}
                                    className="w-full h-8 px-2 border border-slate-200 rounded-lg text-xs">
                                    <option value="active">Active</option>
                                    <option value="draft">Draft</option>
                                  </select>
                                </div>
                              </div>

                              <Textarea value={timetableFormLocal.notes}
                                onChange={(e) => setTimetableFormLocal(prev => ({ ...prev, notes: e.target.value }))}
                                placeholder="Additional notes..." className="min-h-[50px] text-xs" />

                              <div className="flex gap-2 pt-1">
                                <Button type="button" variant="outline" size="sm" onClick={() => setShowTimetableBuilder(null)} className="text-xs">Cancel</Button>
                                <Button type="button" size="sm"
                                  onClick={() => saveTimetableToCheckin(showOnboardingWorkflowModal.id)}
                                  disabled={savingTimetable}
                                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-xs"
                                  data-testid="save-timetable-btn">
                                  {savingTimetable ? (
                                    <><span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin mr-1" />Saving...</>
                                  ) : (
                                    <><CalendarDays className="w-3.5 h-3.5 mr-1" />Save Timetable to Checkin</>
                                  )}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      
                      {/* MOU Signing */}
                      {key === 'mou_signing' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-600 font-medium">MOU Date</label>
                              <Input
                                type="date"
                                value={step.data?.mou_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'mou_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-600 font-medium">Document Link</label>
                              <div className="flex items-center gap-2">
                                <Input
                                  value={step.data?.document_link || showOnboardingWorkflowModal?.onboarding_data?.mou_url || ''}
                                  onChange={(e) => handleStepFieldChange(
                                    showOnboardingWorkflowModal.id, key,
                                    'document_link', e.target.value,
                                  )}
                                  placeholder="MOU document URL"
                                  className="h-9 flex-1"
                                />
                                {(step.data?.document_link || showOnboardingWorkflowModal?.onboarding_data?.mou_url) && (
                                  <a
                                    href={getProxyUrl(step.data?.document_link || showOnboardingWorkflowModal?.onboarding_data?.mou_url)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 h-9 inline-flex items-center rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 shrink-0"
                                  >
                                    View
                                  </a>
                                )}
                                <label className="px-2.5 h-9 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer shrink-0">
                                  <Upload className="w-3.5 h-3.5" /> Upload
                                  <input
                                    type="file"
                                    accept=".pdf,.doc,.docx,image/*"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!file || uploadingWorkflowMouRef.current) return;
                                      uploadingWorkflowMouRef.current = true;
                                      const schoolId = showOnboardingWorkflowModal.id;
                                      const formData = new FormData();
                                      formData.append('file', file);
                                      try {
                                        const uploadRes = await fetchClient.post(`${API}/upload?type=mou`, formData, {
                                          headers: getAuthHeaders(),
                                        });
                                        const url = uploadRes.data?.url;
                                        if (!url) throw new Error('No URL returned');
                                        await fetchClient.post(`${API}/schools/${schoolId}/add-document`, {
                                          type: 'MOU',
                                          url,
                                          name: file.name,
                                        }, { headers: getAuthHeaders() });
                                        const today = new Date().toISOString().slice(0, 10);
                                        await handleUpdateOnboardingStep(schoolId, 'mou_signing', {
                                          completed: true,
                                          data: {
                                            document_link: url,
                                            signed_by_school: true,
                                            signed_by_oll: true,
                                            mou_date: step.data?.mou_date || today,
                                          },
                                        });
                                        invalidateCache('schools');
                                        fetchInquiries({ background: true, force: true });
                                        toast.success('MOU uploaded & marked completed');
                                      } catch (err) {
                                        toast.error(err?.response?.data?.detail || err?.message || 'Failed to upload MOU');
                                      } finally {
                                        uploadingWorkflowMouRef.current = false;
                                      }
                                    }}
                                  />
                                </label>
                              </div>
                            </div>
                          </div>
                          <div className="flex gap-4">
                            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={!!step.data?.signed_by_school}
                                onChange={(e) => handleUpdateOnboardingStep(
                                  showOnboardingWorkflowModal.id, key,
                                  { data: { signed_by_school: e.target.checked } }
                                )}
                                className="h-4 w-4 rounded"
                              />
                              Signed by School
                            </label>
                            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={!!step.data?.signed_by_oll}
                                onChange={(e) => handleUpdateOnboardingStep(
                                  showOnboardingWorkflowModal.id, key,
                                  { data: { signed_by_oll: e.target.checked } }
                                )}
                                className="h-4 w-4 rounded"
                              />
                              Signed by OLL
                            </label>
                          </div>
                        </div>
                      )}
                      
                      {/* School Confirmation */}
                      {key === 'school_confirmation' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-500">Confirmation Date</label>
                              <Input
                                type="date"
                                value={step.data?.confirmation_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'confirmation_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Confirmed By</label>
                              <Input
                                value={step.data?.confirmed_by || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'confirmed_by', e.target.value,
                                )}
                                placeholder="Name of confirming person"
                                className="h-9"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-slate-500">Feedback</label>
                            <Textarea
                              value={step.data?.feedback || ''}
                              onChange={(e) => handleStepFieldChange(
                                showOnboardingWorkflowModal.id, key,
                                'feedback', e.target.value,
                              )}
                              placeholder="School feedback or notes..."
                              className="min-h-[60px]"
                            />
                          </div>
                        </div>
                      )}
                      
                      {/* Distribution - Query Section */}
                      {key === 'distribution_checking' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs text-slate-500">Distribution Date</label>
                              <Input
                                type="date"
                                value={step.data?.distribution_date || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'distribution_date', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-slate-500">Students Count</label>
                              <Input
                                type="number"
                                value={step.data?.students_count || ''}
                                onChange={(e) => handleStepFieldChange(
                                  showOnboardingWorkflowModal.id, key,
                                  'students_count', e.target.value,
                                )}
                                className="h-9"
                              />
                            </div>
                          </div>
                          {step.data?.queries?.length > 0 && (
                            <div className="mt-2">
                              <p className="text-xs text-slate-500 mb-2">Queries:</p>
                              {step.data.queries.map((q, idx) => (
                                <div key={idx} className="text-xs bg-slate-100 p-2 rounded mb-1">
                                  <span className="font-medium">{q.type || 'Query'}:</span> {typeof q.description === 'string' ? q.description : JSON.stringify(q.description)}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      
                      {/* LMS Setup */}
                      {key === 'lms_setup' && (
                        <LMSSetupSection 
                          step={step}
                          schoolId={showOnboardingWorkflowModal.id}
                          onUpdate={(data) => handleUpdateOnboardingStep(showOnboardingWorkflowModal.id, key, data)}
                          authToken={getAuthHeaders()?.Authorization?.replace('Bearer ', '') || ''}
                        />
                      )}
                    </div>
                  </div>
                );})}
              </div>
              
              {/* Timeline */}
              <div className="border-t pt-4">
                <h4 className="font-medium text-slate-700 mb-3">Activity Timeline</h4>
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {(showOnboardingWorkflowModal.onboarding_workflow.timeline || []).slice().reverse().map((item, idx) => (
                    <div key={idx} className="flex items-start gap-2 text-sm">
                      <div className="w-2 h-2 rounded-full bg-[#1E3A5F] mt-1.5" />
                      <div>
                        <p className="text-slate-700">{typeof item.action === 'string' ? item.action : 'Activity'}</p>
                        <p className="text-xs text-slate-400">
                          {format(new Date(item.date), 'MMM d, h:mm a')} • {item.by}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sticky Footer with Save Changes */}
              <div className="sticky bottom-0 bg-white border-t border-slate-200 pt-3 pb-1 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  {hasUnsavedWorkflowChanges ? 'Unsaved changes — click Save Changes to apply' : 'All changes synced'}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowOnboardingWorkflowModal(null)}
                    disabled={savingWorkflow}
                  >
                    Close
                  </Button>
                  <Button
                    type="button"
                    onClick={handleSaveOnboardingWorkflow}
                    disabled={savingWorkflow}
                    className="bg-[#1E3A5F] hover:bg-[#152c4a] text-white"
                    data-testid="save-onboarding-workflow-btn"
                  >
                    {savingWorkflow ? (
                      <><RefreshCw className="w-4 h-4 mr-1.5 animate-spin" /> Saving...</>
                    ) : (
                      <><Save className="w-4 h-4 mr-1.5" /> Save Changes</>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Generate PO — Individual Products to Vendor Panel Dialog */}
      <Dialog open={showRaisePODialog} onOpenChange={(open) => {
        setShowRaisePODialog(open);
        if (!open) {
          setPoTargetSchool(null);
          setPoPreviewProducts([]);
          setPoVendorCatalog([]);
          setPoPreviewLoaded(false);
          setNewPoProduct({ product_id: '', product_name: '', quantity: '' });
        }
      }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="w-5 h-5 text-indigo-600" />
              Generate PO — Send Individual Products to Vendor Panel
            </DialogTitle>
          </DialogHeader>

          {(() => {
            const activePoSchool = poTargetSchool || showOnboardingWorkflowModal;
            const selectedCount = poPreviewProducts.filter(p => p.selected !== false && (p.product_name || '').trim()).length;
            const allSelected = poPreviewProducts.length > 0 && selectedCount === poPreviewProducts.length;
            const hasKits = poPreviewProducts.some(p => p.item_type === 'kit' || p.item_type === 'lab_kit');
            const hasBooks = poPreviewProducts.some(p => p.item_type === 'book');
            return (
              <div className="space-y-4">
                {/* School summary */}
                <div className="bg-slate-50 p-3 rounded-lg text-sm">
                  <p className="font-semibold text-slate-800">{activePoSchool?.school_name}</p>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
                    <span>Course: {activePoSchool?.onboarding_data?.course_type === 'robotics_coding_ai' ? 'Robotics, Coding & AI' : 'Only Robotics'}</span>
                    <span>Kit: {activePoSchool?.onboarding_data?.kit_type === 'lab_setup' ? `Lab Setup (${activePoSchool?.onboarding_data?.lab_kit_count || 0} kits)` : 'Individual'}</span>
                    <span>Books: {activePoSchool?.onboarding_data?.book_type === 'individual_books' ? 'Individual Books' : 'No Books'}</span>
                    <span>Students: {activePoSchool?.onboarding_data?.total_students || activePoSchool?.total_students || '-'}</span>
                  </div>
                </div>

                {/* Delivery details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-slate-600">Delivery Date *</label>
                    <Input
                      type="date"
                      value={poDeliveryDate}
                      onChange={(e) => setPoDeliveryDate(e.target.value)}
                      min={new Date().toISOString().split('T')[0]}
                      className="h-9 mt-1"
                      data-testid="po-delivery-date"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600">Contact Person</label>
                    <Input
                      value={poMeta.contact_person}
                      onChange={(e) => setPoMeta(prev => ({ ...prev, contact_person: e.target.value }))}
                      placeholder="School contact name"
                      className="h-9 mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600">Contact Number</label>
                    <Input
                      value={poMeta.contact_number}
                      onChange={(e) => setPoMeta(prev => ({ ...prev, contact_number: e.target.value }))}
                      placeholder="Phone number"
                      className="h-9 mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600">Delivery Address</label>
                    <Input
                      value={poMeta.delivery_address}
                      onChange={(e) => setPoMeta(prev => ({ ...prev, delivery_address: e.target.value }))}
                      placeholder="Delivery address"
                      className="h-9 mt-1"
                    />
                  </div>
                </div>

                {/* Individual Products Table */}
                {loadingPoPreview ? (
                  <div className="py-8 text-center text-sm text-slate-500 flex items-center justify-center gap-2 border border-dashed rounded-lg">
                    <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" /> Loading individual products &amp; Vendor Panel catalog...
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-700">
                          Individual Products to Send to Vendor Panel ({selectedCount}/{poPreviewProducts.length} selected)
                        </p>
                        <p className="text-[11px] text-slate-500">Select or adjust individual products and quantities before sending to Vendor Panel.</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {poPreviewProducts.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setPoPreviewProducts(prev => prev.map(p => ({ ...p, selected: !allSelected })))}
                            className="text-[11px] px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                          >
                            {allSelected ? 'Deselect All' : 'Select All'}
                          </button>
                        )}
                        {hasKits && hasBooks && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPoPreviewProducts(prev => prev.map(p => ({ ...p, selected: p.item_type === 'kit' || p.item_type === 'lab_kit' })))}
                              className="text-[11px] px-2 py-1 rounded border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 font-medium text-indigo-700"
                            >
                              Only Kits
                            </button>
                            <button
                              type="button"
                              onClick={() => setPoPreviewProducts(prev => prev.map(p => ({ ...p, selected: p.item_type === 'book' })))}
                              className="text-[11px] px-2 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 font-medium text-emerald-700"
                            >
                              Only Books
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={handlePoPreview}
                          className="text-[11px] px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 font-medium text-slate-600"
                        >
                          Reload Auto-Items
                        </button>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-100 text-slate-700 text-xs">
                          <tr>
                            <th className="w-10 px-2 py-2 text-center">Send</th>
                            <th className="text-left px-3 py-2 font-medium">Individual Product</th>
                            <th className="text-left px-2 py-2 font-medium w-28">Type</th>
                            <th className="text-center px-3 py-2 font-medium w-24">Qty</th>
                            <th className="w-10"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {poPreviewProducts.length === 0 && (
                            <tr><td colSpan={5} className="text-center py-4 text-slate-400 text-xs">No auto-detected products from onboarding data. Add individual products below.</td></tr>
                          )}
                          {poPreviewProducts.map((p, idx) => (
                            <tr key={p._id ?? idx} className={`border-t border-slate-100 ${p.selected === false ? 'opacity-50 bg-slate-50' : ''}`}>
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={p.selected !== false}
                                  onChange={(e) => setPoPreviewProducts(prev => prev.map((x, i) => i === idx ? { ...x, selected: e.target.checked } : x))}
                                  className="h-4 w-4 rounded border-slate-300"
                                  data-testid={`po-product-select-${idx}`}
                                />
                              </td>
                              <td className="px-3 py-1.5 space-y-1">
                                <Input
                                  value={p.product_name}
                                  onChange={(e) => setPoPreviewProducts(prev => prev.map((x, i) => i === idx ? { ...x, product_name: e.target.value } : x))}
                                  className="h-8 text-sm"
                                  data-testid={`po-product-name-${idx}`}
                                />
                                {poVendorCatalog.length > 0 && (
                                  <select
                                    value={p.product_id || ''}
                                    onChange={(e) => {
                                      const picked = poVendorCatalog.find(c => String(c.id) === e.target.value);
                                      if (!picked) {
                                        setPoPreviewProducts(prev => prev.map((x, i) => i === idx ? { ...x, product_id: undefined, matched: false } : x));
                                      } else {
                                        setPoPreviewProducts(prev => prev.map((x, i) => i === idx ? { ...x, product_id: picked.id, product_name: picked.name, sku: picked.sku || '', matched: true } : x));
                                      }
                                    }}
                                    className="w-full h-7 px-2 rounded border border-slate-200 text-[11px] bg-white text-slate-600"
                                  >
                                    <option value="">{p.matched ? 'Vendor Panel Match' : 'Custom item — optionally link Vendor Catalog product...'}</option>
                                    {poVendorCatalog.map(vc => (
                                      <option key={vc.id} value={vc.id}>{vc.name}{vc.sku ? ` (${vc.sku})` : ''}</option>
                                    ))}
                                  </select>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-xs">
                                <div className="flex flex-col gap-0.5">
                                  <span className={`inline-block w-fit px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    p.item_type === 'book' ? 'bg-emerald-100 text-emerald-700' :
                                    p.item_type === 'lab_kit' ? 'bg-amber-100 text-amber-700' :
                                    p.item_type === 'kit' ? 'bg-indigo-100 text-indigo-700' :
                                    'bg-slate-100 text-slate-600'
                                  }`}>
                                    {p.item_type === 'book' ? 'Book' : p.item_type === 'lab_kit' ? 'Lab Kit' : p.item_type === 'kit' ? 'Kit' : 'Custom'}
                                    {p.grade ? ` · ${p.grade}` : ''}
                                  </span>
                                  <span className={`text-[10px] ${p.product_id ? 'text-green-600' : 'text-amber-600'}`}>
                                    {p.product_id ? '✓ Vendor ID' : 'Custom name'}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-1.5">
                                <Input
                                  type="number"
                                  min="1"
                                  value={p.quantity}
                                  onChange={(e) => setPoPreviewProducts(prev => prev.map((x, i) => i === idx ? { ...x, quantity: parseInt(e.target.value, 10) || 1 } : x))}
                                  className="h-8 text-sm text-center"
                                  data-testid={`po-product-qty-${idx}`}
                                />
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => setPoPreviewProducts(prev => prev.filter((_, i) => i !== idx))}
                                  className="text-red-500 hover:text-red-700"
                                  data-testid={`po-delete-product-${idx}`}
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Add individual product from Vendor Panel catalog or custom */}
                    <div className="bg-green-50 border border-green-200 rounded-lg p-2.5 space-y-2">
                      {poVendorCatalog.length > 0 && (
                        <select
                          value={newPoProduct.product_id || ''}
                          onChange={(e) => {
                            const picked = poVendorCatalog.find(c => String(c.id) === e.target.value);
                            if (picked) {
                              setNewPoProduct(prev => ({
                                ...prev,
                                product_id: picked.id,
                                product_name: picked.name,
                              }));
                            } else {
                              setNewPoProduct(prev => ({ ...prev, product_id: '', product_name: '' }));
                            }
                          }}
                          className="w-full h-8 px-2 rounded border border-green-200 bg-white text-xs text-slate-700"
                          data-testid="po-vendor-catalog-select"
                        >
                          <option value="">+ Pick a product from Vendor Panel catalog (or type custom name below)...</option>
                          {poVendorCatalog.map(vc => (
                            <option key={vc.id} value={vc.id}>{vc.name}{vc.sku ? ` (${vc.sku})` : ''}</option>
                          ))}
                        </select>
                      )}
                      <div className="flex items-center gap-2">
                        <Input
                          placeholder="Product name"
                          value={newPoProduct.product_name}
                          onChange={(e) => setNewPoProduct(prev => ({ ...prev, product_name: e.target.value }))}
                          className="h-8 text-sm flex-1 bg-white"
                          data-testid="po-new-product-name"
                        />
                        <Input
                          type="number"
                          min="1"
                          placeholder="Qty"
                          value={newPoProduct.quantity}
                          onChange={(e) => setNewPoProduct(prev => ({ ...prev, quantity: e.target.value }))}
                          className="h-8 text-sm w-20 text-center bg-white"
                          data-testid="po-new-product-qty"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 border-green-600 text-green-700 hover:bg-green-100 whitespace-nowrap bg-white"
                          onClick={() => {
                            if (!newPoProduct.product_name.trim() || !newPoProduct.quantity) return;
                            const nameLow = newPoProduct.product_name.toLowerCase();
                            const guessedType = nameLow.includes('book') ? 'book' : nameLow.includes('lab') ? 'lab_kit' : 'custom';
                            setPoPreviewProducts(prev => [...prev, {
                              ...(newPoProduct.product_id ? { product_id: newPoProduct.product_id, matched: true } : { matched: false }),
                              product_name: newPoProduct.product_name.trim(),
                              item_type: guessedType,
                              quantity: parseInt(newPoProduct.quantity, 10) || 1,
                              selected: true,
                              _id: Date.now(),
                            }]);
                            setNewPoProduct({ product_id: '', product_name: '', quantity: '' });
                          }}
                          data-testid="po-add-product-btn"
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" /> Add
                        </Button>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-medium text-slate-600">Notes for Vendor Panel (optional)</label>
                      <Input
                        value={poMeta.notes}
                        onChange={(e) => setPoMeta(prev => ({ ...prev, notes: e.target.value }))}
                        placeholder="Special instructions or packing notes..."
                        className="h-8 text-xs mt-1"
                      />
                    </div>

                    <div className="flex gap-3 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setShowRaisePODialog(false)}
                        className="flex-1"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        onClick={handleRaisePO}
                        disabled={raisingPO || selectedCount === 0 || !poDeliveryDate}
                        className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white"
                        data-testid="confirm-raise-po"
                      >
                        {raisingPO ? (
                          <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Sending to Vendor Panel...</>
                        ) : (
                          <><Send className="w-4 h-4 mr-1" /> Send PO ({selectedCount} {selectedCount === 1 ? 'product' : 'products'}) to Vendor Panel</>
                        )}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Send School Sample Dialog */}
      <Dialog open={!!showSendSampleModal} onOpenChange={(open) => { if (!open) setShowSendSampleModal(null); }}>
        <DialogContent className="max-w-md" data-testid="send-school-sample-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-600" />
              Send School Sample (Vendor Panel)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
              <p className="font-semibold text-sm text-amber-950">{showSendSampleModal?.school_name}</p>
              <p className="mt-0.5 text-amber-800">
                Sends a book sample dispatch request directly to the Vendor Panel with the delivery address and phone number below.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Delivery Address *</label>
              <Textarea
                value={sendSampleData.delivery_address}
                onChange={(e) => setSendSampleData(prev => ({ ...prev, delivery_address: e.target.value }))}
                placeholder="Enter full school delivery address (building, street, city, pincode)..."
                rows={3}
                data-testid="send-sample-address"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Phone Number *</label>
                <Input
                  value={sendSampleData.contact_number}
                  onChange={(e) => setSendSampleData(prev => ({ ...prev, contact_number: e.target.value }))}
                  placeholder="e.g. 9876543210"
                  data-testid="send-sample-phone"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Contact Person</label>
                <Input
                  value={sendSampleData.contact_person}
                  onChange={(e) => setSendSampleData(prev => ({ ...prev, contact_person: e.target.value }))}
                  placeholder="Principal / Coordinator"
                  data-testid="send-sample-contact-person"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Expected Delivery Date</label>
                <Input
                  type="date"
                  value={sendSampleData.delivery_date}
                  onChange={(e) => setSendSampleData(prev => ({ ...prev, delivery_date: e.target.value }))}
                  min={new Date().toISOString().split('T')[0]}
                  data-testid="send-sample-date"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Sample Quantity</label>
                <Input
                  type="number"
                  min="1"
                  value={sendSampleData.quantity}
                  onChange={(e) => setSendSampleData(prev => ({ ...prev, quantity: e.target.value }))}
                  data-testid="send-sample-qty"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Message / Book Details (Optional)</label>
              <Textarea
                value={sendSampleData.notes}
                onChange={(e) => setSendSampleData(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="e.g. Send Grade 1–8 Robotics & AI sample books"
                rows={2}
                data-testid="send-sample-notes"
              />
            </div>

            {showSendSampleModal?.sample_requests?.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1 max-h-28 overflow-y-auto">
                <p className="text-[11px] font-semibold text-slate-600 uppercase">Previous Sample Requests</p>
                {showSendSampleModal.sample_requests.map((sr, idx) => (
                  <div key={sr.id || idx} className="text-xs flex items-center justify-between gap-2 text-slate-700">
                    <span>{sr.po_number || 'Request'} · Qty {sr.quantity || 1} ({sr.contact_number})</span>
                    {sr.tracking_url && (
                      <a href={sr.tracking_url} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline inline-flex items-center gap-0.5">
                        Track <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-3 pt-2 border-t">
              <Button variant="outline" onClick={() => setShowSendSampleModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button
                onClick={handleSendSchoolSample}
                disabled={sendingSample}
                className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
                data-testid="send-sample-submit"
              >
                {sendingSample ? (
                  <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Sending...</>
                ) : (
                  <><Send className="w-4 h-4 mr-1" /> Send to Vendor Panel</>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Assign Relationship Manager Modal */}
      <Dialog open={!!showAssignRMModal} onOpenChange={() => setShowAssignRMModal(null)}>
        <DialogContent className="max-w-md max-h-[90vh]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-indigo-600" />
              Assign Relationship Manager
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-slate-50 p-3 rounded-lg">
              <p className="font-medium text-slate-800">{showAssignRMModal?.school_name}</p>
              {showAssignRMModal?.relationship_manager_name && (
                <p className="text-sm text-indigo-600 mt-1">
                  Current RM: {showAssignRMModal.relationship_manager_name}
                </p>
              )}
            </div>
            
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Select Relationship Manager</p>
              <div className="max-h-64 overflow-y-auto space-y-2">
                {relationshipManagers.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4 text-center">
                    No Relationship Managers found. Create users with &quot;Relationship Manager&quot; role.
                  </p>
                ) : (
                  relationshipManagers.map(rm => (
                    <button
                      key={rm.id}
                      onClick={() => handleAssignRM(rm.id, rm.name)}
                      className={`w-full p-3 rounded-lg border text-left transition-all hover:border-indigo-300 hover:bg-indigo-50 ${
                        showAssignRMModal?.relationship_manager_id === rm.id
                          ? 'border-indigo-500 bg-indigo-50'
                          : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium text-slate-900">{rm.name}</p>
                          <p className="text-xs text-slate-500">{rm.email}</p>
                          {rm.city && <p className="text-xs text-slate-400">{rm.city}</p>}
                        </div>
                        {showAssignRMModal?.relationship_manager_id === rm.id && (
                          <span className="text-xs px-2 py-1 bg-indigo-100 text-indigo-700 rounded">Current</span>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
            
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowAssignRMModal(null)} className="flex-1">
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Raise Ticket Modal */}
      <Dialog open={!!showRaiseTicketModal} onOpenChange={() => setShowRaiseTicketModal(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-orange-600" />
              Raise Ticket - {showRaiseTicketModal?.school_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 overflow-y-auto flex-1 pr-2">
            {/* User Type Selector - FIRST */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <label className="block text-sm font-medium text-[#1E3A5F] mb-3">Who is raising this query? *</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: 'school', label: 'School', icon: Building2 },
                  { value: 'teacher', label: 'Teacher', icon: User },
                  { value: 'student', label: 'Student', icon: Users }
                ].map((type) => (
                  <button
                    key={type.value}
                    type="button"
                    onClick={() => setTicketData({ ...ticketData, user_type: type.value })}
                    className={`p-3 rounded-lg border text-center transition-all ${
                      ticketData.user_type === type.value
                        ? 'border-[#1E3A5F] bg-white text-[#1E3A5F] shadow-sm'
                        : 'border-blue-200 bg-blue-50/50 text-slate-600 hover:border-blue-300 hover:bg-white'
                    }`}
                    data-testid={`ticket-user-type-${type.value}`}
                  >
                    <type.icon className="w-5 h-5 mx-auto mb-1" />
                    <span className="block text-sm font-medium">{type.label}</span>
                  </button>
                ))}
              </div>
            </div>
            
            {/* Contact Info Section - Name comes after User Type */}
            <div className="bg-slate-50 p-4 rounded-lg">
              <p className="text-sm font-medium text-slate-700 mb-3">Contact who raised this issue</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Contact Name</label>
                  <Input
                    value={ticketData.contact_name}
                    onChange={(e) => setTicketData({ ...ticketData, contact_name: e.target.value })}
                    placeholder="Contact name"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Phone</label>
                  <Input
                    value={ticketData.contact_phone}
                    onChange={(e) => setTicketData({ ...ticketData, contact_phone: e.target.value })}
                    placeholder="Phone number"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs text-slate-500 mb-1">Email</label>
                  <Input
                    value={ticketData.contact_email}
                    onChange={(e) => setTicketData({ ...ticketData, contact_email: e.target.value })}
                    placeholder="Email address"
                  />
                </div>
              </div>
            </div>
            
            {/* Query Type Selector with FAQs */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Query Type *</label>
              <div className="space-y-2 max-h-48 overflow-y-auto border border-slate-200 rounded-lg p-3">
                {TICKET_QUERIES.map((query) => (
                  <button
                    key={query.type}
                    onClick={() => {
                      const relatedOptions = TICKET_RELATED_TO_OPTIONS[query.type] || TICKET_RELATED_TO_OPTIONS.other;
                      setTicketData({ 
                        ...ticketData, 
                        query_type: query.type,
                        related_to: relatedOptions[0]?.value || 'other',
                        subject: query.label,
                        description: query.faq 
                      });
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                      ticketData.query_type === query.type
                        ? 'bg-orange-100 text-orange-800 border border-orange-300'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-transparent'
                    }`}
                    data-testid={`query-type-${query.type}`}
                  >
                    {query.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Related To (Sub-category) Selector */}
            {ticketData.query_type && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Related To (Sub-category)</label>
                <select
                  value={ticketData.related_to}
                  onChange={(e) => setTicketData({ ...ticketData, related_to: e.target.value })}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="ticket-related-to"
                >
                  {(TICKET_RELATED_TO_OPTIONS[ticketData.query_type] || TICKET_RELATED_TO_OPTIONS.other).map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Subject *</label>
              <Input
                placeholder="Brief description of the issue"
                value={ticketData.subject}
                onChange={(e) => setTicketData({ ...ticketData, subject: e.target.value })}
                data-testid="ticket-subject"
              />
            </div>
            
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Description</label>
              <Textarea
                placeholder="Detailed description of the issue..."
                value={ticketData.description}
                onChange={(e) => setTicketData({ ...ticketData, description: e.target.value })}
                className="min-h-[100px]"
                data-testid="ticket-description"
              />
            </div>
            
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Priority</label>
              <select
                value={ticketData.priority}
                onChange={(e) => setTicketData({ ...ticketData, priority: e.target.value })}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                data-testid="ticket-priority"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            
            {/* Source Selector */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Source</label>
              <select
                value={ticketData.source}
                onChange={(e) => setTicketData({ ...ticketData, source: e.target.value })}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                data-testid="ticket-source"
              >
                {TICKET_SOURCE_OPTIONS.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
            
            {/* Attachments & Voice Note */}
            <div className="border rounded-lg p-3 space-y-3">
              <label className="block text-sm font-medium text-slate-700">Attachments & Voice Note</label>
              
              {/* File Upload & Voice Record Buttons */}
              <div className="flex gap-2">
                <input
                  type="file"
                  ref={ticketFileInputRef}
                  onChange={handleTicketFileUpload}
                  multiple
                  className="hidden"
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => ticketFileInputRef.current?.click()}
                  disabled={ticketUploading}
                  className="flex items-center gap-1"
                >
                  {ticketUploading ? (
                    <div className="w-4 h-4 border-2 border-slate-300 border-t-slate-600 rounded-full animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  Upload File
                </Button>
                
                {/* Voice Recording */}
                {!ticketAudioUrl ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={ticketRecording ? stopTicketRecording : startTicketRecording}
                    className={`flex items-center gap-1 ${ticketRecording ? 'bg-red-50 border-red-300 text-red-600' : ''}`}
                  >
                    {ticketRecording ? (
                      <>
                        <MicOff className="w-4 h-4" />
                        Stop ({ticketRecordTime}s)
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4" />
                        Record Voice
                      </>
                    )}
                  </Button>
                ) : (
                  <div className="flex items-center gap-2 bg-purple-50 px-3 py-1 rounded-lg">
                    <audio ref={ticketAudioPlayerRef} src={ticketAudioUrl} />
                    <Button 
                      type="button" 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => {
                        if (ticketAudioPlayerRef.current) {
                          ticketAudioPlayerRef.current.paused 
                            ? ticketAudioPlayerRef.current.play() 
                            : ticketAudioPlayerRef.current.pause();
                        }
                      }} 
                      className="p-1"
                    >
                      <Play className="w-4 h-4" />
                    </Button>
                    <span className="text-xs text-purple-600">Voice Note ({ticketRecordTime}s)</span>
                    <Button 
                      type="button" 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => {
                        setTicketAudioBlob(null);
                        setTicketAudioUrl(null);
                        setTicketRecordTime(0);
                      }} 
                      className="p-1 text-red-500"
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                )}
              </div>
              
              {/* Uploaded Files List */}
              {ticketAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {ticketAttachments.map((att, idx) => (
                    <div key={idx} className="flex items-center gap-1 bg-blue-50 px-2 py-1 rounded text-xs">
                      <FileText className="w-3 h-3 text-blue-600" />
                      <span className="text-blue-700 max-w-[150px] truncate">{att.name}</span>
                      <button 
                        type="button" 
                        onClick={() => setTicketAttachments(prev => prev.filter((_, i) => i !== idx))} 
                        className="text-red-500 hover:text-red-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            
            <div className="flex gap-3 pt-2 sticky bottom-0 bg-white border-t mt-4 -mx-6 px-6 pb-2">
              <Button variant="outline" onClick={() => {
                setShowRaiseTicketModal(null);
                setTicketAttachments([]);
                setTicketAudioBlob(null);
                setTicketAudioUrl(null);
              }} className="flex-1">
                Cancel
              </Button>
              <Button 
                onClick={handleRaiseTicket} 
                disabled={!ticketData.query_type || !ticketData.subject}
                className="flex-1 bg-orange-600 hover:bg-orange-700"
              >
                <AlertCircle className="w-4 h-4 mr-2" />
                Raise Ticket
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {/* Global Email Compose Modal */}
      {emailModal && (
        <BulkEmailModal
          open={!!emailModal}
          onClose={() => setEmailModal(null)}
          mode={emailModal.mode}
          initialSubject={emailModal.initialSubject || ''}
          initialBody={emailModal.initialBody || ''}
          recipients={emailModal.recipients || []}
          schoolId={emailModal.schoolId}
          stepKey={emailModal.stepKey}
          stepTitle={emailModal.stepTitle}
          tranche={emailModal.tranche}
          trancheIndex={emailModal.trancheIndex || 0}
          paymentType={emailModal.paymentType || 'invoice'}
          notes={emailModal.notes || ''}
          nextSteps={emailModal.nextSteps || ''}
          onSent={() => setEmailModal(null)}
        />
      )}
      {/* ── Sessions Modal ────────────────────────────────────────────────── */}
      {showSessionsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-t-2xl">
              <div>
                <h2 className="text-lg font-bold">{showSessionsModal.school_name}</h2>
                <p className="text-xs text-purple-200">Check-in Sessions</p>
              </div>
              <button onClick={() => { setShowSessionsModal(null); setEditingSession(null); }} className="p-2 hover:bg-white/20 rounded-full">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filters */}
            <div className="px-5 py-3 border-b bg-slate-50 flex flex-wrap gap-3 items-end">
              <div>
                <label className="text-xs text-slate-500 block mb-1">Status</label>
                <select className="h-8 px-2 border border-slate-200 rounded-lg text-xs bg-white"
                  value={sessionsFilter.status}
                  onChange={e => { const f = {...sessionsFilter, status: e.target.value}; setSessionsFilter(f); fetchSchoolSessions(showSessionsModal, f); }}>
                  <option value="">All</option>
                  {['scheduled','ontime','late','absent','holiday','cancelled','paused'].map(s => (
                    <option key={s} value={s}>{s.charAt(0).toUpperCase()+s.slice(1)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-500 block mb-1">From</label>
                <input type="date" className="h-8 px-2 border border-slate-200 rounded-lg text-xs bg-white"
                  value={sessionsFilter.start_date}
                  onChange={e => { const f = {...sessionsFilter, start_date: e.target.value}; setSessionsFilter(f); fetchSchoolSessions(showSessionsModal, f); }} />
              </div>
              <div>
                <label className="text-xs text-slate-500 block mb-1">To</label>
                <input type="date" className="h-8 px-2 border border-slate-200 rounded-lg text-xs bg-white"
                  value={sessionsFilter.end_date}
                  onChange={e => { const f = {...sessionsFilter, end_date: e.target.value}; setSessionsFilter(f); fetchSchoolSessions(showSessionsModal, f); }} />
              </div>
              <button onClick={() => fetchSchoolSessions(showSessionsModal, sessionsFilter)}
                className="h-8 px-3 bg-purple-600 text-white text-xs rounded-lg hover:bg-purple-700 flex items-center gap-1 ml-auto">
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>

            {/* Sessions Table */}
            <div className="overflow-y-auto flex-1 px-4 py-3">
              {sessionsLoading ? (
                <div className="flex flex-col items-center justify-center h-32 gap-2 text-slate-400 text-sm">
                  <div className="w-5 h-5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
                  <span>Loading sessions...</span>
                </div>
              ) : sessionsData.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-32 text-slate-400">
                  <CalendarDays className="w-10 h-10 mb-2 opacity-40" />
                  <p className="text-sm">No sessions found</p>
                  <p className="text-xs mt-1">Create a timetable first in the onboarding workflow</p>
                </div>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-200">
                      <th className="text-left py-2 pr-3 font-medium">Date</th>
                      <th className="text-left py-2 pr-3 font-medium">Time</th>
                      <th className="text-left py-2 pr-3 font-medium">Educator</th>
                      <th className="text-left py-2 pr-3 font-medium">Mode</th>
                      <th className="text-left py-2 pr-3 font-medium">Status</th>
                      <th className="text-left py-2 pr-3 font-medium">Completed</th>
                      <th className="text-left py-2 font-medium">Edit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionsData.map(session => {
                      const statusColors = {
                        scheduled: 'bg-blue-100 text-blue-700',
                        ontime:    'bg-green-100 text-green-700',
                        late:      'bg-yellow-100 text-yellow-700',
                        absent:    'bg-red-100 text-red-700',
                        holiday:   'bg-purple-100 text-purple-700',
                        cancelled: 'bg-slate-100 text-slate-600',
                        paused:    'bg-orange-100 text-orange-700',
                      };
                      const isEditing = editingSession === session.id;
                      return (
                        <tr key={session.id} className={`border-b border-slate-100 hover:bg-slate-50 ${isEditing ? 'bg-blue-50' : ''}`}>
                          <td className="py-2 pr-3">{session.session_date || '—'}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            {session.start_time?.slice(0,5)} – {session.end_time?.slice(0,5)}
                          </td>
                          <td className="py-2 pr-3">
                            {checkinEducators.find(e => e.id === session.educator_id)?.full_name
                              || (session.educator_id ? session.educator_id.toString().slice(0,8) + '...' : '—')}
                          </td>
                          <td className="py-2 pr-3 capitalize">{session.mode || '—'}</td>
                          <td className="py-2 pr-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusColors[session.status] || 'bg-slate-100 text-slate-600'}`}>
                              {session.status || 'scheduled'}
                            </span>
                          </td>
                          <td className="py-2 pr-3">
                            <span className={session.iscompleted ? 'text-green-600 font-semibold' : 'text-slate-400'}>
                              {session.iscompleted ? 'Yes' : 'No'}
                            </span>
                          </td>
                          <td className="py-2">
                            <button onClick={() => {
                              setShowEditSessionModal(session);
                              setEditSessionFullForm({
                                session_date: session.session_date || '',
                                start_time: session.start_time?.slice(0,5) || '',
                                end_time: session.end_time?.slice(0,5) || '',
                                status: session.status || 'scheduled',
                                mode: session.mode || 'offline',
                                educator_id: session.educator_id || '',
                                notes: '',
                              });
                            }}
                              className="text-[10px] px-2 py-1 bg-slate-100 text-slate-600 rounded hover:bg-slate-200 flex items-center gap-1">
                              <Edit className="w-2.5 h-2.5" /> Edit
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer with timetable edit link */}
            <div className="px-5 py-3 border-t bg-slate-50 flex items-center justify-between">
              <p className="text-xs text-slate-400">
                {sessionsMeta.total ? `${sessionsMeta.total} session(s) total` : `${sessionsData.length} session(s) shown`}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    const school = inquiries.find(i => i.id === showSessionsModal.id);
                    if (school) {
                      openStandaloneTimetableEditor(school);
                    }
                  }}
                  className="text-xs px-3 py-1.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 flex items-center gap-1"
                >
                  <Edit className="w-3 h-3" /> Edit Timetable
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ─────────────────────────────────────────────────────────────────── */}

      {/* ── Edit Session Full Modal ────────────────────────────────────────── */}
      {/* Portalled — parent may be a Radix Dialog whose focus-trap would kill clicks. */}
      {showEditSessionModal && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md">
            <div className="px-5 py-4 border-b flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Edit Session</h3>
              <button onClick={() => setShowEditSessionModal(null)} className="text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              {/* Section 1: Session Details */}
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Session Details</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="text-xs text-slate-500 mb-1 block">Date *</label>
                  <Input type="date" value={editSessionFullForm.session_date || ''}
                    onChange={e => setEditSessionFullForm(p => ({...p, session_date: e.target.value}))}
                    className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">Start Time *</label>
                  <Input type="time" value={editSessionFullForm.start_time || ''}
                    onChange={e => setEditSessionFullForm(p => ({...p, start_time: e.target.value}))}
                    className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">End Time *</label>
                  <Input type="time" value={editSessionFullForm.end_time || ''}
                    onChange={e => setEditSessionFullForm(p => ({...p, end_time: e.target.value}))}
                    className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">Status *</label>
                  <select className="w-full h-8 px-2 border border-input rounded-md text-xs bg-background"
                    value={editSessionFullForm.status || 'scheduled'}
                    onChange={e => setEditSessionFullForm(p => ({...p, status: e.target.value}))}>
                    {['scheduled','ontime','late','absent','holiday','cancelled','paused'].map(s => (
                      <option key={s} value={s} className="capitalize">{s.charAt(0).toUpperCase()+s.slice(1)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">Mode *</label>
                  <select className="w-full h-8 px-2 border border-input rounded-md text-xs bg-background"
                    value={editSessionFullForm.mode || 'offline'}
                    onChange={e => setEditSessionFullForm(p => ({...p, mode: e.target.value}))}>
                    <option value="offline">Offline</option>
                    <option value="online">Online</option>
                  </select>
                </div>
              </div>

              {/* Section 2: Staff */}
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mt-1">Staff & Location</p>
              <div>
                <label className="text-xs text-slate-500 mb-1 block">Educator *</label>
                <select className="w-full h-8 px-2 border border-input rounded-md text-xs bg-background"
                  value={editSessionFullForm.educator_id || ''}
                  onChange={e => setEditSessionFullForm(p => ({...p, educator_id: e.target.value}))}>
                  <option value="">{checkinEducatorsLoading ? 'Loading...' : '— Select Educator —'}</option>
                  {checkinEducators.map(e => (
                    <option key={e.id} value={e.id}>{e.full_name || e.email}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-500 mb-1 block">School</label>
                <Input value={showSessionsModal?.school_name || ''} readOnly className="h-8 text-xs bg-slate-50 text-slate-500" />
              </div>
              <div>
                <label className="text-xs text-slate-500 mb-1 block">Reason for Modification (admin only)</label>
                <textarea
                  value={editSessionFullForm.notes || ''}
                  onChange={e => setEditSessionFullForm(p => ({...p, notes: e.target.value}))}
                  className="w-full text-xs border border-input rounded-md px-3 py-2 min-h-[60px] bg-background resize-none"
                  placeholder="Optional reason for this change..."
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t flex justify-end gap-2">
              <button onClick={() => setShowEditSessionModal(null)}
                className="text-xs px-4 py-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={updateSessionFull}
                className="text-xs px-4 py-1.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700">
                Update Session
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* ── Standalone Timetable Editor Modal ──────────────────────────────── */}
      {/* Rendered via portal because it can open ON TOP of a Radix <Dialog>
          (Edit School / Onboarding Workflow), whose focus trap otherwise
          swallows every click inside this modal. */}
      {showStandaloneTimetableModal && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg my-6">
            <div className="px-5 py-4 border-b flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-slate-800">{activeTimetableId ? 'Edit Timetable' : 'New Timetable'}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{showStandaloneTimetableModal.school_name}</p>
              </div>
              <button onClick={() => setShowStandaloneTimetableModal(null)} className="text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
            </div>

            {/* Existing timetables tab bar — lets admin switch between multiple educators */}
            {allSchoolTimetables.length > 0 && (
              <div className="px-5 py-2.5 border-b bg-slate-50 flex items-center gap-2 flex-wrap" data-testid="timetable-tabs">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Timetables:</span>
                {allSchoolTimetables.map((t, idx) => {
                  const edu = checkinEducators.find(e => e.id === t.educator_id);
                  const label = edu?.full_name || edu?.email || `Educator ${idx + 1}`;
                  const isActive = activeTimetableId === t.id;
                  return (
                    <div key={t.id} className={`group inline-flex items-center gap-1 rounded-full text-xs border ${isActive ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'}`}>
                      <button onClick={() => switchTimetable(t.id)} className="pl-3 pr-1.5 py-1 font-medium" data-testid={`timetable-tab-${idx}`}>
                        {label}
                      </button>
                      <button onClick={() => deleteTimetable(t.id)} className={`pr-2 py-1 ${isActive ? 'text-white/80 hover:text-white' : 'text-slate-300 hover:text-rose-500'}`} title="Remove" data-testid={`timetable-delete-${idx}`}>
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
                <button onClick={startNewTimetable} className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border-2 border-dashed ${!activeTimetableId ? 'border-indigo-500 text-indigo-700 bg-indigo-50' : 'border-slate-300 text-slate-500 hover:border-indigo-400 hover:text-indigo-600'}`} data-testid="timetable-new">
                  + Add another
                </button>
                {activeTimetableId && (
                  <button onClick={duplicateCurrentTimetable} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-slate-600 hover:text-indigo-700 border border-slate-200 hover:border-indigo-300 bg-white" data-testid="timetable-duplicate">
                    Duplicate
                  </button>
                )}
              </div>
            )}

            {standaloneTimetableLoading ? (
              <div className="flex flex-col items-center justify-center py-12 gap-2 text-slate-400 text-sm">
                <div className="w-5 h-5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
                <span>Loading timetable...</span>
              </div>
            ) : (
              <div className="p-5 space-y-4 overflow-y-auto max-h-[70vh]">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Basic Information</p>

                {/* Educator */}
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">Educator *</label>
                  <select className="w-full h-8 px-2 border border-input rounded-md text-xs bg-background"
                    value={timetableFormLocal.educator_id}
                    onChange={e => setTimetableFormLocal(p => ({...p, educator_id: e.target.value}))}>
                    <option value="">{checkinEducatorsLoading ? 'Loading educators...' : '— Select Educator —'}</option>
                    {checkinEducators.map(e => (
                      <option key={e.id} value={e.id}>{e.full_name || e.email}</option>
                    ))}
                  </select>
                </div>

                {/* School + Mode */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-500 mb-1 block">School Name</label>
                    <Input value={showStandaloneTimetableModal.school_name || ''} readOnly className="h-8 text-xs bg-slate-50 text-slate-500" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 mb-1 block">Session Mode</label>
                    <select className="w-full h-8 px-2 border border-input rounded-md text-xs bg-background"
                      value={timetableFormLocal.session_mode}
                      onChange={e => setTimetableFormLocal(p => ({...p, session_mode: e.target.value}))}>
                      <option value="offline">Offline</option>
                      <option value="online">Online</option>
                    </select>
                  </div>
                </div>

                {/* Start / End Date */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-500 mb-1 block">Start Date *</label>
                    <Input type="date" value={timetableFormLocal.start_date}
                      onChange={e => setTimetableFormLocal(p => ({...p, start_date: e.target.value}))}
                      className="h-8 text-xs" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 mb-1 block">End Date *</label>
                    <Input type="date" value={timetableFormLocal.end_date}
                      onChange={e => setTimetableFormLocal(p => ({...p, end_date: e.target.value}))}
                      className="h-8 text-xs" />
                    <p className="text-[10px] text-slate-400 mt-0.5">Sessions auto-created until this date.</p>
                  </div>
                </div>

                {/* Timetable Status */}
                <div className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                  <div>
                    <p className="text-xs font-medium text-slate-700">Timetable Status</p>
                    <p className="text-[10px] text-slate-400">Active timetables generate sessions automatically.</p>
                  </div>
                  <button type="button"
                    onClick={() => setTimetableFormLocal(p => ({...p, timetable_status: p.timetable_status === 'active' ? 'inactive' : 'active'}))}
                    className={`relative inline-flex h-5 w-9 rounded-full transition-colors ${timetableFormLocal.timetable_status === 'active' ? 'bg-green-500' : 'bg-slate-300'}`}>
                    <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform mt-0.5 ${timetableFormLocal.timetable_status === 'active' ? 'translate-x-4' : 'translate-x-0.5'}`} />
                  </button>
                </div>

                {/* Days of Week */}
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Schedule Configuration</p>
                <div>
                  <label className="text-xs text-slate-500 mb-1.5 block">Days of Week *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => (
                      <button key={day} type="button"
                        onClick={() => {
                          const days = timetableFormLocal.days_of_week || [];
                          const newDays = days.includes(day) ? days.filter(d => d !== day) : [...days, day];
                          const slots = { ...timetableFormLocal.time_slots };
                          if (!days.includes(day)) slots[day] = slots[day] || [{ start: '', end: '' }];
                          setTimetableFormLocal(p => ({...p, days_of_week: newDays, time_slots: slots}));
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${(timetableFormLocal.days_of_week||[]).includes(day) ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-600 hover:border-indigo-300 bg-white'}`}>
                        {day}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Time Slots */}
                {(timetableFormLocal.days_of_week||[]).length > 0 && (
                  <div className="space-y-2">
                    <label className="text-xs text-slate-500 block">Time Slots &amp; Payment Configuration</label>
                    {(timetableFormLocal.days_of_week||[]).map(day => (
                      <div key={day} className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-medium text-slate-700">{day}</span>
                          <button type="button"
                            onClick={() => { const s=[...(timetableFormLocal.time_slots?.[day]||[])]; setTimetableFormLocal(p=>({...p,time_slots:{...p.time_slots,[day]:[...s,{start:'',end:''}]}})); }}
                            className="text-xs text-indigo-600 hover:text-indigo-700">+ Add Slot</button>
                        </div>
                        {(timetableFormLocal.time_slots?.[day]||[{start:'',end:''}]).map((slot,i)=>(
                          <div key={i} className="flex gap-2 items-center mb-1.5">
                            <Input type="time" value={slot.start}
                              onChange={e=>{const s=[...(timetableFormLocal.time_slots?.[day]||[])];s[i]={...s[i],start:e.target.value};setTimetableFormLocal(p=>({...p,time_slots:{...p.time_slots,[day]:s}}));}}
                              className="h-7 flex-1 text-xs" />
                            <span className="text-slate-400 text-xs">–</span>
                            <Input type="time" value={slot.end}
                              onChange={e=>{const s=[...(timetableFormLocal.time_slots?.[day]||[])];s[i]={...s[i],end:e.target.value};setTimetableFormLocal(p=>({...p,time_slots:{...p.time_slots,[day]:s}}));}}
                              className="h-7 flex-1 text-xs" />
                            {(timetableFormLocal.time_slots?.[day]||[]).length > 1 && (
                              <button type="button"
                                onClick={()=>{const s=(timetableFormLocal.time_slots?.[day]||[]).filter((_,si)=>si!==i);setTimetableFormLocal(p=>({...p,time_slots:{...p.time_slots,[day]:s}}));}}
                                className="text-red-400 hover:text-red-600"><X className="w-3 h-3"/></button>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="px-5 py-3 border-t flex justify-end gap-2">
              <button onClick={() => setShowStandaloneTimetableModal(null)}
                className="text-xs px-4 py-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                disabled={savingTimetable}
                onClick={() => saveTimetableToCheckin(showStandaloneTimetableModal.id)}
                className="text-xs px-4 py-1.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                data-testid="timetable-save">
                {savingTimetable ? 'Saving...' : (activeTimetableId ? 'Update Timetable' : 'Create Timetable')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Manual LMS-link picker */}
      <LinkLmsSchoolModal
        open={!!showLinkLmsModal}
        crmSchool={showLinkLmsModal}
        onClose={() => setShowLinkLmsModal(null)}
        onLinked={() => fetchInquiries()}
      />

      {/* Unified School Stages & Offerings History Modal */}
      <Dialog open={!!historyModal} onOpenChange={(open) => !open && setHistoryModal(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col" data-testid="history-modal">
          {historyModal && (() => {
            const anchor = historyModal;
            const { allRelated } = getSiblingGroups(anchor, inquiries);
            const sortedStages = [...allRelated];

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center justify-between gap-2 pr-6">
                    <span>All Offerings &amp; Stages · {anchor.school_name}</span>
                    <button
                      type="button"
                      onClick={() => { setHistoryModal(null); openAddNewOfferingModal(anchor); }}
                      className="text-xs px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold"
                      data-testid="history-add-offering-btn"
                    >
                      + Add Offering
                    </button>
                  </DialogTitle>
                  <p className="text-xs text-slate-500 mt-1">
                    {sortedStages.length} stage record(s) linked by phone ({anchor.phone || '—'}) / school name
                  </p>
                </DialogHeader>

                <div className="overflow-y-auto pr-2 space-y-3">
                  {sortedStages.map((s, idx) => {
                    const meta = SCHOOL_STAGE_META[s.status] || { label: s.status, color: 'bg-slate-600', tab: s.status };
                    const combinedOfferings = getCombinedInquiryOfferings(s, offerings, SCHOOL_CRM_OFFERINGS);
                    const specificItems = combinedOfferings.filter((x) => x.kind !== 'program');
                    const programItems = combinedOfferings.filter((x) => x.kind === 'program');
                    const reqHistory = s.offering_requests || [];

                    return (
                      <div
                        key={s.id}
                        className={`border rounded-xl p-3.5 space-y-2 ${s.id === anchor.id ? 'border-blue-400 bg-blue-50/40' : 'border-slate-200 bg-white'}`}
                        data-testid={`history-item-${s.id}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-800">{s.school_name}</span>
                              <span className="text-[11px] text-slate-400">#{idx + 1} · {s.created_at ? format(new Date(s.created_at), 'dd MMM yyyy · h:mm a') : '—'}</span>
                              {s.is_upsell && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">Upsell</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {s.contact_name} · {s.phone} {s.location ? `· ${s.location}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${meta.color} text-white uppercase whitespace-nowrap`}>
                              {meta.label}
                            </span>
                            {s.id !== anchor.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHistoryModal(null);
                                  setActiveTab('leads');
                                  setActiveSection(meta.tab || s.status);
                                  setSearchQuery(s.school_name || '');
                                }}
                                className="text-[11px] px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 font-medium"
                              >
                                Open Stage →
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {specificItems.length > 0 ? specificItems.map((item, i) => (
                            <span
                              key={i}
                              className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                item.kind === 'selected' ? 'bg-purple-100 text-purple-800' : 'bg-green-100 text-green-800'
                              }`}
                            >
                              {item.label}
                            </span>
                          )) : (
                            <span className="text-xs text-slate-400 italic">No specific offering selected</span>
                          )}
                          {programItems.map((p, i) => (
                            <span key={`p-${i}`} className="px-2 py-0.5 rounded text-[11px] bg-slate-100 text-slate-700 capitalize">
                              {p.label}
                            </span>
                          ))}
                        </div>

                        {reqHistory.length > 1 && (
                          <div className="bg-slate-50 rounded-lg p-2 space-y-1 border border-slate-200/80">
                            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Offering Updates ({reqHistory.length})</p>
                            {reqHistory.map((req, rIdx) => {
                              const rLabels = [...(req.offerings || []), ...(req.support_needed || [])].map((id) => resolveOfferingTitle(id, offerings, SCHOOL_CRM_OFFERINGS));
                              return (
                                <div key={req.id || rIdx} className="text-[11px] text-slate-700 flex items-center justify-between gap-2">
                                  <span className="truncate">• {rLabels.join(', ') || (req.programs_interested || []).join(', ') || 'Request'}</span>
                                  <span className="text-[10px] text-slate-400 shrink-0">
                                    {req.requested_at ? format(new Date(req.requested_at), 'dd MMM') : ''}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                          {s.quoted_price && <span>Quoted: ₹{Number(s.quoted_price).toLocaleString()}</span>}
                          {(s.conversion_amount || s.onboarding_data?.total_amount) && (
                            <span className="text-green-700 font-medium">
                              Deal: ₹{Number(s.conversion_amount || s.onboarding_data?.total_amount).toLocaleString()}
                            </span>
                          )}
                          {s.assigned_to_name && <span>Assignee: {s.assigned_to_name}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-end pt-2 border-t">
                  <Button variant="outline" onClick={() => setHistoryModal(null)}>Close</Button>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Unified Offerings Manager Modal (Updates Existing School Directly Across Any Stage) */}
      <Dialog open={!!showAddOfferingModal} onOpenChange={(open) => !open && setShowAddOfferingModal(null)}>
        <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col" data-testid="add-offering-modal">
          {showAddOfferingModal && (() => {
            const target = showAddOfferingModal;
            const curMeta = SCHOOL_STAGE_META[target.status] || { label: target.status };
            const currentItems = getCombinedInquiryOfferings(target, offerings, SCHOOL_CRM_OFFERINGS).filter((x) => x.kind !== 'program');
            const reqList = Array.isArray(target.offering_requests) ? [...target.offering_requests].reverse() : [];
            const hasNew = hasPendingNewOffering(target);

            return (
              <>
                <DialogHeader>
                  <div className="flex items-start justify-between gap-2 pr-6">
                    <div>
                      <DialogTitle>Manage Offerings &amp; New Requests · {target.school_name}</DialogTitle>
                      <p className="text-xs text-slate-500 mt-1">
                        Current Stage: <strong>{curMeta.label}</strong> · Updates save directly on this school record without duplicates
                      </p>
                    </div>
                    {hasNew && reqList[0]?.id && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleUpdateOfferingRequest(target.id, reqList[0].id, { acknowledge_all_new: true })}
                        className="text-xs shrink-0 border-amber-300 text-amber-800 hover:bg-amber-50"
                        data-testid="acknowledge-all-new-btn"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        Mark New Reviewed
                      </Button>
                    )}
                  </div>
                </DialogHeader>

                <div className="space-y-4 overflow-y-auto pr-1 flex-1">
                  {/* Track & Manage Each Offering Request */}
                  {reqList.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Selected Offering Requests ({reqList.length})
                      </p>
                      <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1">
                        {reqList.map((r, rIdx) => {
                          const reqStatus = r.status || (r.is_upsell ? 'new_request' : (target.status || 'new'));
                          const stMeta = OFFERING_REQUEST_STATUS_META[reqStatus] || { label: reqStatus, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
                          const rLabels = [...(r.offerings || []), ...(r.support_needed || [])]
                            .map((id) => resolveOfferingTitle(id, offerings, SCHOOL_CRM_OFFERINGS))
                            .filter(Boolean);
                          return (
                            <div
                              key={r.id || rIdx}
                              className={`rounded-lg border p-2.5 text-xs space-y-1.5 ${
                                reqStatus === 'new_request' ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'
                              }`}
                              data-testid={`offering-request-row-${r.id || rIdx}`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {reqStatus === 'new_request' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold">NEW</span>
                                  )}
                                  <span className="text-[10px] text-slate-500">
                                    {r.requested_at ? format(new Date(r.requested_at), 'dd MMM yyyy') : 'Initial'} · {r.source || 'website'}
                                    {r.stage ? ` (at ${SCHOOL_STAGE_META[r.stage]?.label || r.stage})` : ''}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {r.id && (
                                    <>
                                      <select
                                        value={reqStatus}
                                        onChange={(e) => handleUpdateOfferingRequest(target.id, r.id, { status: e.target.value })}
                                        className={`h-7 px-2 rounded border text-[11px] font-medium ${stMeta.badge}`}
                                        data-testid={`offering-request-status-${r.id}`}
                                      >
                                        {Object.entries(OFFERING_REQUEST_STATUS_META).map(([k, v]) => (
                                          <option key={k} value={k}>{v.label}</option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteOfferingRequest(target.id, r.id)}
                                        className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50"
                                        title="Remove offering request"
                                        data-testid={`delete-offering-request-${r.id}`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {rLabels.length > 0 ? rLabels.map((lbl, li) => (
                                  <span key={li} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-800">
                                    {lbl}
                                  </span>
                                )) : (
                                  <span className="text-slate-500 italic">{(r.programs_interested || []).join(', ') || 'General inquiry'}</span>
                                )}
                              </div>
                              {(r.quoted_price || r.notes) && (
                                <p className="text-[11px] text-slate-600">
                                  {r.quoted_price ? `Quoted: ₹${Number(r.quoted_price).toLocaleString()} ` : ''}
                                  {r.notes ? `· ${r.notes}` : ''}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {reqList.length === 0 && currentItems.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="text-[11px] font-semibold text-slate-600 mb-1.5">Active Offerings on This School:</p>
                      <div className="flex flex-wrap gap-1">
                        {currentItems.map((it, i) => (
                          <span key={i} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-xs text-slate-700">
                            {it.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Add Additional New Offerings Directly to This School */}
                  <form onSubmit={handleAddOfferingSubmit} className="space-y-3 border-t pt-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-2">
                        Add New Offering to This School {addOfferingState.selected_offerings.length > 0 && `(${addOfferingState.selected_offerings.length})`}
                      </label>
                      <OfferingsMultiSelector
                        selected={addOfferingState.selected_offerings}
                        onChange={(nextList) => setAddOfferingState((prev) => ({ ...prev, selected_offerings: nextList }))}
                        maxHeightClass="max-h-[200px]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Or Enter Custom Offering (optional)</label>
                      <Input
                        placeholder="e.g. Robotics Competition Prep / Summer Camp"
                        value={addOfferingState.custom_offering}
                        onChange={(e) => setAddOfferingState((prev) => ({ ...prev, custom_offering: e.target.value }))}
                        data-testid="add-offering-custom-input"
                      />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Quoted Price (₹, optional)</label>
                        <Input
                          type="number"
                          placeholder="e.g. 150000"
                          value={addOfferingState.quoted_price}
                          onChange={(e) => setAddOfferingState((prev) => ({ ...prev, quoted_price: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Notes (optional)</label>
                        <Input
                          placeholder="Context about new offering request..."
                          value={addOfferingState.notes}
                          onChange={(e) => setAddOfferingState((prev) => ({ ...prev, notes: e.target.value }))}
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-2 border-t">
                      <Button type="button" variant="outline" onClick={() => setShowAddOfferingModal(null)}>
                        Close
                      </Button>
                      <Button
                        type="submit"
                        disabled={addOfferingState.submitting}
                        className="bg-[#1E3A5F] hover:bg-[#152a45] text-white"
                        data-testid="submit-add-offering-btn"
                      >
                        {addOfferingState.submitting ? 'Updating...' : 'Add & Update School Offerings'}
                      </Button>
                    </div>
                  </form>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* ─────────────────────────────────────────────────────────────────── */}
    </AdminLayout>
  );
};

export default AdminSchoolCRM;
