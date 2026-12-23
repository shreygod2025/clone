import React, { useState, useEffect, useMemo } from 'react';
import { AdminLayout } from './AdminDashboard';
import { ShopOrdersSection } from './AdminShopPanel';
import CustomInvoiceModal from './CustomInvoiceModal';
import { useAuth } from '../../context/AuthContext';
import { 
  DollarSign, Building2, GraduationCap, Upload, Download, Eye, 
  CheckCircle2, Clock, AlertCircle, Calendar, Search, Filter,
  FileText, Receipt, CreditCard, X, ExternalLink, ChevronDown, ChevronRight,
  Phone, Mail, User, Trash2, Wallet, BanknoteIcon, RefreshCw, BarChart3, FilePlus, ShoppingBag, MessageSquare, Edit3, Plus, ArrowUp, ArrowDown
} from 'lucide-react';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Textarea } from '../../components/ui/textarea';
import { toast } from 'sonner';
import { format, isPast, parseISO, differenceInDays } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import { generateInvoicePDF } from '../../utils/invoicePdfGenerator';
import SortFilterBar, { applySortFilter } from '../../components/SortFilterBar';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import TablePagination, { paginateList } from '../../components/common/TablePagination';
import { getCachedData, hasCachedData, invalidateCache } from '../../utils/apiCache';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Normalize gst_type values (support both old and new format)
const getGstLabel = (gst) => {
  if (!gst) return null;
  if (gst === 'book_gst_0' || gst === 'book_gst') return 'Book GST';
  if (gst === 'inclusive_18' || gst === 'inclusive') return 'Inclusive';
  if (gst === 'exclusive_18' || gst === 'exclusive') return 'Exclusive';
  return null;
};
const getGstColorClass = (gst) => {
  if (gst === 'book_gst_0' || gst === 'book_gst') return 'bg-blue-100 text-blue-700';
  if (gst === 'inclusive_18' || gst === 'inclusive') return 'bg-emerald-100 text-emerald-700';
  return 'bg-orange-100 text-orange-700';
};

// Helper function to get absolute URL for uploads
const safeDate = (v) => {
  if (!v) return '-';
  const d = parseISO(String(v).trim().replace(/\//g, '-'));
  return isNaN(d) ? String(v) : format(d, 'MMM d, yyyy');
};

const BACKEND_ORIGIN = (process.env.REACT_APP_BACKEND_URL || '').replace(/\/+$/, '');
const PROXY_TRUSTED_RE = /res\.cloudinary\.com|[^.]+\.emergent\.host|vendor-panel-6kjc\.onrender\.com/i;

const getAbsoluteUrl = (url) => {
  if (!url) return '';
  const clean = String(url).trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  if (clean.startsWith('/')) {
    return `${BACKEND_ORIGIN}${clean}`;
  }
  return clean;
};

const getAuthToken = () =>
  (typeof localStorage !== 'undefined' && localStorage.getItem('oll_token')) || '';

const getSchoolMouCandidates = (school) => {
  if (!school) return [];
  const docMous = (school.documents || [])
    .filter((d) => d && String(d.type || d.title || '').toUpperCase().includes('MOU'))
    .map((d) => d.url || d.path)
    .filter(Boolean);
  const rawList = [
    school.onboarding_workflow?.steps?.mou_signing?.data?.document_link,
    school.onboarding_data?.mou_url,
    ...docMous,
  ]
    .map((u) => (typeof u === 'string' ? u.trim() : ''))
    .filter(Boolean);
  const deduped = [...new Set(rawList)];
  // Prefer valid http(s) URLs (e.g. Cloudinary) ahead of legacy /api/files or /api/uploads paths
  const httpUrls = deduped.filter((u) => /^https?:\/\//i.test(u));
  const otherUrls = deduped.filter((u) => !/^https?:\/\//i.test(u));
  return [...httpUrls, ...otherUrls];
};

const sniffMimeAndExt = async (blob, headerContentType, urlPath = '') => {
  let ct = String(headerContentType || '').split(';')[0].trim().toLowerCase();
  const isGeneric = !ct || ['application/octet-stream', 'binary/octet-stream', 'application/x-download'].includes(ct);
  if (isGeneric) {
    try {
      const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) ct = 'application/pdf';
      else if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) ct = 'image/jpeg';
      else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) ct = 'image/png';
      else if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
               bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) ct = 'image/webp';
    } catch {
      // ignore sniff failure
    }
  }
  const cleanPath = String(urlPath || '').split('?')[0].toLowerCase();
  let extension = '';
  const contentTypeToExt = {
    'application/pdf': '.pdf',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/csv': '.csv',
    'text/plain': '.txt',
  };
  if (contentTypeToExt[ct]) extension = contentTypeToExt[ct];
  else if (ct.includes('pdf')) extension = '.pdf';
  else if (ct.includes('png')) extension = '.png';
  else if (ct.includes('jpeg') || ct.includes('jpg')) extension = '.jpg';
  else if (ct.includes('webp')) extension = '.webp';
  else if (ct.includes('word') || ct.includes('doc')) extension = '.docx';
  else if (ct.includes('excel') || ct.includes('spreadsheet') || ct.includes('sheet')) extension = '.xlsx';
  else if (ct.includes('csv')) extension = '.csv';
  if (!extension) {
    const extMatch = cleanPath.match(/\.([a-z0-9]{2,5})$/);
    if (extMatch) extension = `.${extMatch[1]}`;
    else extension = '.pdf';
  }
  const mimeType = Object.keys(contentTypeToExt).find((k) => contentTypeToExt[k] === extension) || ct || 'application/pdf';
  return { mimeType, extension };
};

const fetchOrderFileBlob = async (url, { filename = '' } = {}) => {
  const absoluteUrl = getAbsoluteUrl(url);
  if (!absoluteUrl) throw new Error('File link is missing');
  const isTrusted = PROXY_TRUSTED_RE.test(absoluteUrl);
  const jwt = getAuthToken();
  const fetchUrl = isTrusted
    ? `${API}/proxy/file?url=${encodeURIComponent(absoluteUrl)}${filename ? `&filename=${encodeURIComponent(filename)}` : ''}`
    : absoluteUrl;
  const headers = jwt && (isTrusted || absoluteUrl.startsWith(BACKEND_ORIGIN))
    ? { Authorization: `Bearer ${jwt}` }
    : {};

  const response = await fetch(fetchUrl, { headers });
  if (!response.ok) {
    let detail = '';
    try {
      const errJson = await response.json();
      detail = errJson?.detail || '';
    } catch {
      // ignore non-json error body
    }
    if (response.status === 404) {
      throw new Error(detail || 'Document not found on server (it may have been deleted or not uploaded)');
    }
    throw new Error(detail || `Failed to load document (HTTP ${response.status})`);
  }
  const rawBlob = await response.blob();
  const { mimeType, extension } = await sniffMimeAndExt(rawBlob, response.headers.get('content-type'), absoluteUrl);
  return {
    blob: new Blob([rawBlob], { type: mimeType }),
    mimeType,
    extension,
  };
};

const loadFirstAvailableFile = async (urlOrList, { filename = '' } = {}) => {
  const candidates = Array.isArray(urlOrList) ? urlOrList.filter(Boolean) : [urlOrList].filter(Boolean);
  if (!candidates.length) throw new Error('Document link not found');

  let lastErr = null;
  for (const candidate of candidates) {
    const abs = getAbsoluteUrl(candidate);
    const isManaged = PROXY_TRUSTED_RE.test(abs) || (BACKEND_ORIGIN && abs.startsWith(BACKEND_ORIGIN));
    if (!isManaged && /^https?:\/\//i.test(abs)) {
      return { directUrl: abs };
    }
    try {
      return await fetchOrderFileBlob(candidate, { filename });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not open document');
};

// Open file inline in a new tab using authenticated proxy + Blob URL
const openFileInline = async (urlOrList, title = 'Document') => {
  const candidates = Array.isArray(urlOrList) ? urlOrList.filter(Boolean) : [urlOrList].filter(Boolean);
  if (!candidates.length) {
    toast.error('Document link not found');
    return;
  }
  const win = window.open('', '_blank');
  if (win) {
    try {
      win.opener = null;
      win.document.title = title;
      win.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px;color:#334155;">Loading document…</p>';
    } catch {
      // ignore cross-context doc access issues
    }
  }
  try {
    const loaded = await loadFirstAvailableFile(candidates);
    if (loaded.directUrl) {
      if (win) win.location.replace(loaded.directUrl);
      else window.open(loaded.directUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const { blob, mimeType, extension } = loaded;
    const isInline = mimeType === 'application/pdf' || mimeType.startsWith('image/') || mimeType.startsWith('text/');
    const blobUrl = window.URL.createObjectURL(blob);
    if (isInline) {
      if (win) {
        win.location.replace(blobUrl);
      } else {
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
      }
    } else {
      if (win) {
        try { win.close(); } catch {}
      }
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `${title.replace(/[<>:"/\\|?*]/g, '_')}${extension}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  } catch (error) {
    if (win) {
      try { win.close(); } catch {}
    }
    toast.error(error?.message || 'Failed to open document');
  }
};

// Download file utility - authenticated proxy fetch + proper filename extension
const downloadFile = async (urlOrList, filename = 'Document') => {
  try {
    const loaded = await loadFirstAvailableFile(urlOrList, { filename });
    if (loaded.directUrl) {
      window.open(loaded.directUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const { blob, extension } = loaded;
    let cleanFilename = String(filename || 'Document').replace(/\.[^/.]+$/, '');
    cleanFilename = cleanFilename.replace(/[<>:"/\\|?*]/g, '_');
    cleanFilename = `${cleanFilename}${extension}`;

    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = cleanFilename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(blobUrl);
    }, 100);
  } catch (error) {
    console.error('Download error:', error);
    toast.error(error?.message || 'Failed to download document');
  }
};

const STATUS_COLORS = {
  pending: 'bg-yellow-100 text-yellow-700 border-yellow-200',
  paid: 'bg-green-100 text-green-700 border-green-200',
  overdue: 'bg-red-100 text-red-700 border-red-200',
  partial: 'bg-blue-100 text-blue-700 border-blue-200',
  cancelled: 'bg-slate-100 text-slate-700 border-slate-200',
};

const AdminOrders = () => {
  const { user, getAuthHeaders } = useAuth();
  // ── Sub-tab permission gating ──────────────────────────────────────
  // Admin/super_admin OR anyone with the parent "orders" perm sees every tab.
  // Otherwise only tabs whose sub-perm (orders.<tab>) is in the user's list.
  const perms = user?.permissions || [];
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const roleNameLower = (user?.role_name || '').toLowerCase();
  const designationLower = (user?.designation || '').toLowerCase();
  const departmentLower = (user?.department || '').toLowerCase();
  const isAccountant = Boolean(
    user?.is_accountant ||
    user?.user_type === 'accountant' ||
    (user?.role || '').toLowerCase().includes('account') ||
    roleNameLower.includes('account') ||
    roleNameLower.includes('finance') ||
    designationLower.includes('account') ||
    departmentLower.includes('account') ||
    (user?.email || '').toLowerCase().startsWith('accounts@')
  );
  const canManageCustomInvoices = isAdmin || isAccountant;
  const fullOrdersAccess = isAdmin || isAccountant || perms.includes('orders');
  const canSee = (subKey) => fullOrdersAccess || perms.includes(`orders.${subKey}`);
  const tabAccess = {
    school:           canSee('school'),
    student:          canSee('student'),
    'school-students': canSee('school_students'),
    'robotics-shop':  canSee('robotics_shop'),
  };
  const firstAllowedTab = ['school', 'student', 'school-students', 'robotics-shop'].find(k => tabAccess[k]) || 'school';
  const [activeTab, setActiveTab] = useState(firstAllowedTab);
  const [payments, setPayments] = useState(() => getCachedData(`/orders/${firstAllowedTab}-payments`) || []);
  const [schoolStudentPayments, setSchoolStudentPayments] = useState(() => getCachedData('/orders/school-student-payments')?.schools || []);
  const [schoolStudentStats, setSchoolStudentStats] = useState(() => getCachedData('/orders/school-student-payments')?.overall_stats || {});
  // Student Payments sub-tabs (Home Classes · Summer Camp · Future Skills)
  const [studentSubTab, setStudentSubTab] = useState('home');
  const [summerCampPayments, setSummerCampPayments] = useState(() => getCachedData('/orders/summer-camp-payments')?.payments || []);
  const [futureSkillsPayments, setFutureSkillsPayments] = useState(() => getCachedData('/orders/future-skills-payments')?.payments || []);
  const [loading, setLoading] = useState(() => !hasCachedData(`/orders/${firstAllowedTab}-payments`));
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  // Sort + date-range filter (Student Payments sub-tabs). Applied on top of search/status.
  const [studentSort, setStudentSort] = useState('');
  const [studentDateFrom, setStudentDateFrom] = useState('');
  const [studentDateTo, setStudentDateTo] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [expandedSchools, setExpandedSchools] = useState({}); // Track expanded schools
  
  // Modal states
  const [showPaymentModal, setShowPaymentModal] = useState(null);
  const [showCustomInvoiceModal, setShowCustomInvoiceModal] = useState(false);
  const [customInvoiceModalMode, setCustomInvoiceModalMode] = useState('create'); // 'create' | 'edit'
  const [invoiceOverrides, setInvoiceOverrides] = useState({
    invoice_name_override: '',
    invoice_bill_to: { name: '', address: '', gstin: '' },
    invoice_ship_to: { name: '', address: '' },
    invoice_place_of_supply: '',
  });
  const [showSchoolDetails, setShowSchoolDetails] = useState(null);
  const [manageTranchesModal, setManageTranchesModal] = useState(null); // { school_id, school_name, payment_mode, gst_type, tranches: [] }
  const [savingTranches, setSavingTranches] = useState(false);
  const [showStudentDetails, setShowStudentDetails] = useState(null);
  const [showViewModal, setShowViewModal] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [commentModal, setCommentModal] = useState(null); // { payment } — school payment comment editor
  const [commentDraft, setCommentDraft] = useState('');
  const [savingComment, setSavingComment] = useState(false);
  const [loadingSchoolDetails, setLoadingSchoolDetails] = useState(false);
  const [generatingInvoice, setGeneratingInvoice] = useState(null);
  const schoolDataCache = React.useRef({});
  const [uploadingInvoice, setUploadingInvoice] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  // Send Invoice Email states
  const [sendEmailModal, setSendEmailModal] = useState(null); // { payment, group }
  const [sendingEmail, setSendingEmail] = useState(null); // payment_id
  const [invoiceSentMap, setInvoiceSentMap] = useState({}); // { [payment_id]: { sent_at, count } }
  const [paymentUpdate, setPaymentUpdate] = useState({
    status: '',
    payment_date: '',
    transaction_id: '',
    notes: '',
    invoice_url: '',
    receipt_url: '',
    gst_type: '',
    payment_link: '',
    paid_amount: 0
  });

  useEffect(() => {
    if (activeTab === 'robotics-shop') {
      return;
    }
    if (activeTab === 'school-students') {
      fetchSchoolStudentPayments();
    } else if (activeTab === 'student' && studentSubTab === 'summer_camp') {
      fetchSummerCampPayments();
    } else if (activeTab === 'student' && studentSubTab === 'future_skills') {
      fetchFutureSkillsPayments();
    } else {
      fetchPayments();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, studentSubTab]);

  const fetchSummerCampPayments = async (options = {}) => {
    const force = options?.force === true;
    const reqOpts = force ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
    if (!hasCachedData('/orders/summer-camp-payments') || force) {
      setLoading(true);
    }
    try {
      const r = await fetchClient.get(`${API}/orders/summer-camp-payments`, reqOpts);
      setSummerCampPayments(r.data?.payments || []);
    } catch (e) {
      setSummerCampPayments([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchFutureSkillsPayments = async (options = {}) => {
    const force = options?.force === true;
    const reqOpts = force ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
    if (!hasCachedData('/orders/future-skills-payments') || force) {
      setLoading(true);
    }
    try {
      const r = await fetchClient.get(`${API}/orders/future-skills-payments`, reqOpts);
      setFutureSkillsPayments(r.data?.payments || []);
    } catch (e) {
      setFutureSkillsPayments([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchPayments = async (options = {}) => {
    const force = options?.force === true;
    const cacheKey = `/orders/${activeTab}-payments`;
    const reqOpts = force ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
    if (!hasCachedData(cacheKey) || force) {
      setLoading(true);
    }
    try {
      const response = await fetchClient.get(`${API}/orders/${activeTab}-payments`, reqOpts);
      const data = response.data;
      setPayments(data);
      // Read batched invoice statuses directly from payload (no N+1 HTTP calls)
      if (activeTab === 'school' && Array.isArray(data)) {
        const statusMap = {};
        data.forEach((p) => {
          if (p.invoice_saved) {
            statusMap[p.id] = {
              saved: true,
              invoice_no: p.invoice_no,
              sent_at: p.invoice_sent_at || null,
              email_type: null,
            };
          }
        });
        if (Object.keys(statusMap).length > 0) {
          setInvoiceSentMap(prev => ({ ...prev, ...statusMap }));
        }
      }
    } catch (error) {
      console.error('Error fetching payments:', error);
      setPayments([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchSchoolStudentPayments = async (options = {}) => {
    const force = options?.force === true;
    const reqOpts = force ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
    if (!hasCachedData('/orders/school-student-payments') || force) {
      setLoading(true);
    }
    try {
      // Use new aggregated endpoint
      const response = await fetchClient.get(`${API}/orders/school-student-payments`, reqOpts);
      
      const { schools, overall_stats } = response.data;
      
      // Set school summaries as stats
      const stats = {};
      schools.forEach(s => {
        stats[s.school_id] = s;
      });
      
      setSchoolStudentStats(stats);
      setSchoolStudentPayments(schools); // Use schools array directly for display
      
      // Store overall stats in a ref or separate state if needed
      console.log('Overall stats:', overall_stats);
    } catch (error) {
      console.error('Error fetching school student payments:', error);
      setSchoolStudentPayments([]);
      setSchoolStudentStats({});
    } finally {
      setLoading(false);
    }
  };
  
  // Export school payments to Excel
  const handleExportSchoolPayments = async (schoolId, schoolName) => {
    try {
      toast.loading(`Exporting ${schoolName}...`, { id: 'export' });
      
      const response = await fetchClient.get(`${API}/orders/school-student-payments/${schoolId}/export`, {
        headers: getAuthHeaders()
      });
      
      const { export_data, school_name } = response.data;
      
      if (!export_data || export_data.length === 0) {
        toast.dismiss('export');
        toast.error('No payment data to export');
        return;
      }
      
      // Create Excel file using xlsx
      const XLSX = await import('xlsx');
      const worksheet = XLSX.utils.json_to_sheet(export_data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Payments');
      
      // Auto-fit columns
      const maxWidth = 20;
      const colWidths = Object.keys(export_data[0] || {}).map(key => ({
        wch: Math.min(maxWidth, Math.max(key.length, ...export_data.map(row => String(row[key] || '').length)))
      }));
      worksheet['!cols'] = colWidths;
      
      // Generate filename
      const sanitizedName = school_name.replace(/[^a-zA-Z0-9]/g, '_');
      const filename = `${sanitizedName}_Payments_${format(new Date(), 'yyyy-MM-dd')}.xlsx`;
      
      XLSX.writeFile(workbook, filename);
      toast.dismiss('export');
      toast.success(`Exported ${export_data.length} records`);
    } catch (error) {
      console.error('Export error:', error);
      toast.dismiss('export');
      toast.error('Failed to export data');
    }
  };

  const handleFileUpload = async (file, type) => {
    if (!file) return;
    
    const setUploading = type === 'invoice' ? setUploadingInvoice : setUploadingReceipt;
    setUploading(true);
    
    try {
      const formData = new FormData();
      formData.append('file', file);
      
      const response = await fetchClient.post(`${API}/upload`, formData, {
        headers: { ...getAuthHeaders(), 'Content-Type': 'multipart/form-data' }
      });
      
      setPaymentUpdate(prev => ({
        ...prev,
        [type === 'invoice' ? 'invoice_url' : 'receipt_url']: response.data.url
      }));
      toast.success(`${type === 'invoice' ? 'Invoice' : 'Receipt'} uploaded successfully`);
    } catch (error) {
      toast.error(`Failed to upload ${type}`);
    } finally {
      setUploading(false);
    }
  };

  const handleUpdatePayment = async () => {
    if (!showPaymentModal) return;
    const isPaymentConfirm = ['paid', 'partial'].includes(paymentUpdate.status) && activeTab === 'school';
    try {
      await fetchClient.patch(`${API}/orders/${showPaymentModal.id}`, {
        ...paymentUpdate,
        type: activeTab
      }, { headers: getAuthHeaders() });

      // Persist the per-school invoice overrides (if changed) before regenerating
      if (showPaymentModal.school_id) {
        try {
          await fetchClient.patch(
            `${API}/schools/${showPaymentModal.school_id}/invoice-name-override`,
            {
              invoice_name_override: invoiceOverrides.invoice_name_override.trim(),
              invoice_bill_to: invoiceOverrides.invoice_bill_to,
              invoice_ship_to: invoiceOverrides.invoice_ship_to,
              invoice_place_of_supply: invoiceOverrides.invoice_place_of_supply,
            },
            { headers: getAuthHeaders() },
          );
          // Bust school detail cache so the override flows into PDFs straight away
          delete schoolDataCache.current[showPaymentModal.school_id];
        } catch (overrideErr) {
          console.warn('Invoice override save failed:', overrideErr);
        }
      }

      toast.success('Payment updated successfully');

      // Auto-send confirmation email if paid or partial
      if (isPaymentConfirm) {
        try {
      // Silently generate & save invoice (always regenerate on paid/partial to reflect updated balance)
          if (true) {
            let schoolData = schoolDataCache.current[showPaymentModal.school_id];
            if (!schoolData) {
              const r = await fetchClient.get(`${API}/orders/school-details/${showPaymentModal.school_id}`, { headers: getAuthHeaders() });
              schoolData = r.data;
              schoolDataCache.current[showPaymentModal.school_id] = schoolData;
            }
            const { invoiceNo, base64 } = await generateInvoicePDF(
              { ...showPaymentModal, status: paymentUpdate.status, paid_amount: paymentUpdate.paid_amount },
              schoolData,
              {
                skipDownload: true,
                nameOverride: schoolData?.invoice_name_override || '',
                billTo: schoolData?.invoice_bill_to?.name || schoolData?.invoice_bill_to?.address ? schoolData.invoice_bill_to : null,
                shipTo: schoolData?.invoice_ship_to?.name || schoolData?.invoice_ship_to?.address ? schoolData.invoice_ship_to : null,
                placeOfSupply: schoolData?.invoice_place_of_supply || null,
              },
            );
            await fetchClient.post(`${API}/orders/save-invoice-pdf`, {
              payment_id: showPaymentModal.id,
              school_id: showPaymentModal.school_id,
              tranche_index: showPaymentModal.tranche_index ?? 0,
              invoice_no: invoiceNo,
              pdf_base64: base64,
              amount: showPaymentModal.amount,
              due_date: showPaymentModal.due_date || '',
              status: paymentUpdate.status,
              tranche_info: showPaymentModal.tranche_info || `Tranche ${(showPaymentModal.tranche_index ?? 0) + 1}`,
            }, { headers: getAuthHeaders() });
            setInvoiceSentMap(prev => ({ ...prev, [showPaymentModal.id]: { ...prev[showPaymentModal.id], invoice_no: invoiceNo, saved: true } }));
          }
          // Send confirmation email
          const sentAmount = paymentUpdate.status === 'partial'
            ? (paymentUpdate.paid_amount || showPaymentModal.amount)
            : showPaymentModal.amount;
          const res = await fetchClient.post(`${API}/orders/send-invoice-email`, {
            school_id: showPaymentModal.school_id,
            payment_id: showPaymentModal.id,
            tranche_index: showPaymentModal.tranche_index,
            amount: sentAmount,
            due_date: showPaymentModal.due_date || '',
            status: paymentUpdate.status,
            tranche_info: showPaymentModal.tranche_info || `Tranche ${(showPaymentModal.tranche_index ?? 0) + 1}`,
          }, { headers: getAuthHeaders() });
          toast.success(`Confirmation email sent to ${res.data.sent_to.length} contact(s)`);
          setInvoiceSentMap(prev => ({ ...prev, [showPaymentModal.id]: { ...prev[showPaymentModal.id], sent_at: new Date().toISOString(), invoice_no: res.data.invoice_no } }));
        } catch (emailErr) {
          console.error('Confirmation email failed:', emailErr);
          toast.warning('Payment saved but confirmation email failed to send');
        }
      }

      setShowPaymentModal(null);
      setPaymentUpdate({ status: '', payment_date: '', transaction_id: '', notes: '', invoice_url: '', receipt_url: '', gst_type: '', paid_amount: 0 });
      fetchPayments();
    } catch (error) {
      toast.error('Failed to update payment');
    }
  };

  const openPaymentModal = (payment) => {
    setShowPaymentModal(payment);
    setPaymentUpdate({
      status: payment.status || 'pending',
      payment_date: payment.payment_date || '',
      transaction_id: payment.transaction_id || '',
      notes: payment.notes || '',
      invoice_url: payment.invoice_url || '',
      receipt_url: payment.receipt_url || '',
      gst_type: payment.gst_type || '',
      payment_link: payment.payment_link || '',
      paid_amount: payment.paid_amount || 0
    });
    // Pre-load the saved per-school overrides (Bill To / Ship To / Place of Supply)
    setInvoiceOverrides({
      invoice_name_override: '',
      invoice_bill_to: { name: '', address: '', gstin: '' },
      invoice_ship_to: { name: '', address: '' },
      invoice_place_of_supply: '',
    });
    if (payment.school_id) {
      fetchClient.get(`${API}/orders/school-details/${payment.school_id}`, { headers: getAuthHeaders() })
        .then(res => {
          const d = res.data || {};
          setInvoiceOverrides({
            invoice_name_override: d.invoice_name_override || '',
            invoice_bill_to: {
              name: d.invoice_bill_to?.name || '',
              address: d.invoice_bill_to?.address || '',
              gstin: d.invoice_bill_to?.gstin || '',
            },
            invoice_ship_to: {
              name: d.invoice_ship_to?.name || '',
              address: d.invoice_ship_to?.address || '',
            },
            invoice_place_of_supply: d.invoice_place_of_supply || '',
          });
        })
        .catch(() => {});
    }
  };

  const fetchSchoolDetails = async (schoolId) => {
    setLoadingSchoolDetails(true);
    try {
      // Use dedicated endpoint that doesn't have role-based filtering
      const response = await fetchClient.get(`${API}/orders/school-details/${schoolId}`, {
        headers: getAuthHeaders()
      });
      setShowSchoolDetails(response.data);
    } catch (error) {
      console.error('Failed to fetch school details:', error);
      toast.error(error.response?.data?.detail || 'Failed to fetch school details');
    } finally {
      setLoadingSchoolDetails(false);
    }
  };

  const getStatusBadge = (payment) => {
    let status = payment.status || 'pending';
    
    // Auto-mark overdue if due date has passed and not paid
    if (status === 'pending' && payment.due_date && isPast(parseISO(payment.due_date))) {
      status = 'overdue';
    }
    
    const daysOverdue = payment.due_date && status === 'overdue' 
      ? differenceInDays(new Date(), parseISO(payment.due_date))
      : 0;
    
    return (
      <div className="flex items-center gap-2">
        <span className={`px-2 py-1 rounded-full text-xs font-medium border ${STATUS_COLORS[status]}`}>
          {status === 'overdue' ? `Overdue (${daysOverdue}d)` : status.charAt(0).toUpperCase() + status.slice(1)}
        </span>
      </div>
    );
  };

  const filteredPayments = payments.filter(p => {
    const matchesSearch = searchQuery === '' || 
      p.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.school_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.contact_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.student_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.parent_name?.toLowerCase().includes(searchQuery.toLowerCase());
    
    let status = p.status || 'pending';
    if (status === 'pending' && p.due_date && isPast(parseISO(p.due_date))) {
      status = 'overdue';
    }
    
    const matchesStatus = statusFilter === 'all' || status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  // Route Student Payments table to the correct source based on the active sub-tab.
  const rawPayments = React.useMemo(() => {
    if (activeTab === 'student' && studentSubTab === 'summer_camp')   return summerCampPayments;
    if (activeTab === 'student' && studentSubTab === 'future_skills') return futureSkillsPayments;
    return payments;
  }, [activeTab, studentSubTab, payments, summerCampPayments, futureSkillsPayments]);

  const _filteredPayments = React.useMemo(() => {
    const src = rawPayments || [];
    // School tab needs to search by school + contact fields; student tab by
    // student + parent + email + phone. Prior version only searched student
    // fields, which broke school-name search on the School Payments tab.
    const searchFields = activeTab === 'school'
      ? ['school_name', 'contact_name', 'name', 'notes', 'admin_comment']
      : ['student_name', 'parent_name', 'email', 'phone', 'description'];
    return src.filter(p => {
      const searchLower = (searchQuery || '').toLowerCase();
      const matchesSearch = !searchLower || searchFields
        .map(f => p[f])
        .filter(Boolean)
        .some(x => String(x).toLowerCase().includes(searchLower));
      const status = p.status || 'pending';
      const matchesStatus = statusFilter === 'all' || status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [rawPayments, searchQuery, statusFilter, activeTab]);

  // Sort by due date (most recent first), then by status (overdue > pending > paid)
  const _sortedPayments = [..._filteredPayments].sort((a, b) => {
    const statusOrder = { overdue: 0, pending: 1, partial: 2, paid: 3, cancelled: 4 };
    
    let statusA = a.status || 'pending';
    let statusB = b.status || 'pending';
    if (statusA === 'pending' && a.due_date && isPast(parseISO(a.due_date))) statusA = 'overdue';
    if (statusB === 'pending' && b.due_date && isPast(parseISO(b.due_date))) statusB = 'overdue';
    
    // First by status
    if (statusOrder[statusA] !== statusOrder[statusB]) {
      return statusOrder[statusA] - statusOrder[statusB];
    }
    
    // Then by due date
    if (a.due_date && b.due_date) {
      return new Date(a.due_date) - new Date(b.due_date);
    }
    return 0;
  });

  // Apply user-controlled sort A→Z / date range on the Student Payments tab.
  // If no explicit sort is chosen, keep the status-priority order above.
  const sortedPayments = React.useMemo(() => {
    if (activeTab !== 'student') return _sortedPayments;
    return applySortFilter(_sortedPayments, studentSort, studentDateFrom, studentDateTo, {
      nameFields: ['student_name', 'parent_name', 'name', 'contact_name'],
      dateFields: ['created_at', 'paid_at', 'due_date', 'date'],
    });
  }, [_sortedPayments, activeTab, studentSort, studentDateFrom, studentDateTo]);

  // Group school payments by school_id for sub-row display
  const groupedSchoolPayments = useMemo(() => {
    if (activeTab !== 'school') return [];
    
    const groups = {};
    sortedPayments.forEach(payment => {
      const schoolId = payment.school_id;
      if (!schoolId) return;
      
      if (!groups[schoolId]) {
        groups[schoolId] = {
          school_id: schoolId,
          school_name: payment.school_name,
          contact_name: payment.contact_name,
          accounts_reminders_enabled: payment.accounts_reminders_enabled !== false,
          tranches: [],
          totalAmount: 0,
          paidAmount: 0,
          receivableAmount: 0,
          hasOverdue: false,
          hasPending: false,
        };
      }
      
      groups[schoolId].tranches.push(payment);
      groups[schoolId].totalAmount += payment.amount || 0;
      
      // Calculate paid and receivable amounts
      if (payment.status === 'paid') {
        groups[schoolId].paidAmount += payment.amount || 0;
      } else if (payment.status === 'partial') {
        // For partial payments, add the paid_amount to paidAmount and the rest to receivable
        const partialPaid = payment.paid_amount || 0;
        groups[schoolId].paidAmount += partialPaid;
        groups[schoolId].receivableAmount += (payment.amount || 0) - partialPaid;
      } else {
        // Pending or other status - full amount is receivable
        groups[schoolId].receivableAmount += payment.amount || 0;
      }
      
      let status = payment.status || 'pending';
      if (status === 'pending' && payment.due_date && isPast(parseISO(payment.due_date))) {
        groups[schoolId].hasOverdue = true;
      } else if (status === 'pending') {
        groups[schoolId].hasPending = true;
      }
    });
    
    // Sort groups by urgency (overdue first, then pending, then all paid)
    return Object.values(groups).sort((a, b) => {
      if (a.hasOverdue && !b.hasOverdue) return -1;
      if (!a.hasOverdue && b.hasOverdue) return 1;
      if (a.hasPending && !b.hasPending) return -1;
      if (!a.hasPending && b.hasPending) return 1;
      return 0;
    });
  }, [sortedPayments, activeTab]);

  // Reset pagination to page 1 when switching section, sub-tab, search, filters, or page size
  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, studentSubTab, searchQuery, statusFilter, studentSort, studentDateFrom, studentDateTo, pageSize]);

  const schoolStudentList = useMemo(() => {
    const all = Object.values(schoolStudentStats || {});
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return all;
    return all.filter((s) =>
      (s.school_name || '').toLowerCase().includes(q) ||
      (s.city || '').toLowerCase().includes(q)
    );
  }, [schoolStudentStats, searchQuery]);

  const { pageItems: paginatedSchoolGroups } = useMemo(
    () => paginateList(groupedSchoolPayments, currentPage, pageSize),
    [groupedSchoolPayments, currentPage, pageSize],
  );
  const { pageItems: paginatedStudentPayments } = useMemo(
    () => paginateList(sortedPayments, currentPage, pageSize),
    [sortedPayments, currentPage, pageSize],
  );
  const { pageItems: paginatedSchoolStudents } = useMemo(
    () => paginateList(schoolStudentList, currentPage, pageSize),
    [schoolStudentList, currentPage, pageSize],
  );

  // Toggle school expansion
  const toggleSchoolExpand = (schoolId) => {
    setExpandedSchools(prev => ({
      ...prev,
      [schoolId]: !prev[schoolId]
    }));
  };

  // Toggle per-school automated accounts/invoice reminder emails
  const handleToggleAccountsReminders = async (schoolId, currentEnabled) => {
    const next = !currentEnabled;
    // Optimistic update on local payments list so the UI reflects immediately
    setPayments(prev => prev.map(p => (
      p.school_id === schoolId ? { ...p, accounts_reminders_enabled: next } : p
    )));
    try {
      await fetchClient.patch(
        `${API}/schools/${schoolId}/accounts-reminders`,
        { enabled: next },
        { headers: getAuthHeaders() },
      );
      toast.success(next ? 'Automated reminders enabled' : 'Automated reminders paused');
    } catch (err) {
      // Revert on failure
      setPayments(prev => prev.map(p => (
        p.school_id === schoolId ? { ...p, accounts_reminders_enabled: currentEnabled } : p
      )));
      toast.error(err?.response?.data?.detail || 'Failed to update reminder setting');
    }
  };

  const stats = {
    total: payments.length,
    pending: payments.filter(p => (p.status || 'pending') === 'pending' && (!p.due_date || !isPast(parseISO(p.due_date)))).length,
    overdue: payments.filter(p => (p.status || 'pending') === 'pending' && p.due_date && isPast(parseISO(p.due_date))).length,
    paid: payments.filter(p => p.status === 'paid').length,
    totalAmount: payments.reduce((sum, p) => sum + (p.amount || 0), 0),
    collectedAmount: payments.filter(p => p.status === 'paid').reduce((sum, p) => sum + (p.amount || 0), 0),
    receivablesAmount: payments.filter(p => p.status !== 'paid').reduce((sum, p) => sum + (p.amount || 0), 0),
  };
  
  // Generate Invoice PDF for a school payment tranche
  const handleGenerateInvoice = async (payment) => {
    const paymentId = payment.id;
    setGeneratingInvoice(paymentId);
    try {
      let schoolData = schoolDataCache.current[payment.school_id];
      if (!schoolData) {
        const res = await fetchClient.get(`${API}/orders/school-details/${payment.school_id}`, {
          headers: getAuthHeaders()
        });
        schoolData = res.data;
        schoolDataCache.current[payment.school_id] = schoolData;
      }
      // Generate, download, and get base64 back
      const { invoiceNo, base64 } = await generateInvoicePDF(payment, schoolData, {
        nameOverride: schoolData?.invoice_name_override || '',
        billTo: schoolData?.invoice_bill_to?.name || schoolData?.invoice_bill_to?.address ? schoolData.invoice_bill_to : null,
        shipTo: schoolData?.invoice_ship_to?.name || schoolData?.invoice_ship_to?.address ? schoolData.invoice_ship_to : null,
        placeOfSupply: schoolData?.invoice_place_of_supply || null,
      });

      // Save to invoices collection so Send Email uses the same PDF
      try {
        await fetchClient.post(`${API}/orders/save-invoice-pdf`, {
          payment_id: payment.id,
          school_id: payment.school_id,
          tranche_index: payment.tranche_index ?? 0,
          invoice_no: invoiceNo,
          pdf_base64: base64,
          amount: payment.amount,
          due_date: payment.due_date || '',
          status: payment.status || 'pending',
          tranche_info: payment.tranche_info || `Tranche ${(payment.tranche_index ?? 0) + 1}`,
        }, { headers: getAuthHeaders() });
        setInvoiceSentMap(prev => ({ ...prev, [payment.id]: { invoice_no: invoiceNo, saved: true } }));
        toast.success(`Invoice ${invoiceNo} downloaded & saved`);
      } catch {
        // Save failed silently — download still succeeded
        toast.success('Invoice PDF downloaded');
      }
    } catch (error) {
      console.error('Invoice generation error:', error);
      toast.error('Failed to generate invoice');
    } finally {
      setGeneratingInvoice(null);
    }
  };

  // Email type helper (mirrors backend logic)
  const getEmailType = (payment) => {
    const status = payment.status || 'pending';
    if (status === 'paid') return 'confirmation';
    if (status === 'overdue') return 'overdue';
    if (status === 'pending' && payment.due_date && isPast(parseISO(payment.due_date))) return 'overdue';
    return 'invoice';
  };

  // ── Student invoice PDF ───────────────────────────────────────────────
  // Generates a PDF invoice for any student payment on the fly. If the
  // student is linked to a school we reuse the school's Bill To settings;
  // otherwise we synthesise a Bill To from the student's own name / contact
  // so the invoice is always downloadable regardless of upstream data.
  const handleDownloadStudentInvoice = async (payment) => {
    setGeneratingInvoice(payment.id);
    try {
      let schoolData = null;
      if (payment.school_id) {
        schoolData = schoolDataCache.current[payment.school_id];
        if (!schoolData) {
          try {
            const r = await fetchClient.get(`${API}/orders/school-details/${payment.school_id}`, { headers: getAuthHeaders() });
            schoolData = r.data;
            schoolDataCache.current[payment.school_id] = schoolData;
          } catch { /* fall through to individual */ }
        }
      }

      if (!schoolData) {
        schoolData = {
          name: payment.student_name || 'Student',
          onboarding_data: { gst_type: payment.gst_type || 'exclusive_18' },
          invoice_bill_to: {
            name: payment.student_name || 'Student',
            address: [payment.address, payment.city, payment.state].filter(Boolean).join(', '),
            gstin: '',
          },
        };
      }

      const { invoiceNo } = await generateInvoicePDF(
        payment,
        schoolData,
        {
          nameOverride: schoolData?.invoice_name_override || '',
          billTo: schoolData?.invoice_bill_to?.name || schoolData?.invoice_bill_to?.address ? schoolData.invoice_bill_to : null,
          shipTo: schoolData?.invoice_ship_to?.name || schoolData?.invoice_ship_to?.address ? schoolData.invoice_ship_to : null,
          placeOfSupply: schoolData?.invoice_place_of_supply || null,
        },
      );
      toast.success(`Invoice ${invoiceNo} downloaded`);
    } catch (err) {
      console.error('Student invoice generation error:', err);
      toast.error('Failed to generate invoice');
    } finally {
      setGeneratingInvoice(null);
    }
  };

  // Send Invoice Email handler
  const handleSendInvoiceEmail = async () => {
    if (!sendEmailModal) return;
    const { payment } = sendEmailModal;
    setSendingEmail(payment.id);
    try {
      // If no saved invoice yet, silently generate & save it (jsPDF format, no download)
      if (!invoiceSentMap[payment.id]?.saved) {
        let schoolData = schoolDataCache.current[payment.school_id];
        if (!schoolData) {
          const r = await fetchClient.get(`${API}/orders/school-details/${payment.school_id}`, { headers: getAuthHeaders() });
          schoolData = r.data;
          schoolDataCache.current[payment.school_id] = schoolData;
        }
        const { invoiceNo, base64 } = await generateInvoicePDF(payment, schoolData, {
          skipDownload: true,
          nameOverride: schoolData?.invoice_name_override || '',
          billTo: schoolData?.invoice_bill_to?.name || schoolData?.invoice_bill_to?.address ? schoolData.invoice_bill_to : null,
          shipTo: schoolData?.invoice_ship_to?.name || schoolData?.invoice_ship_to?.address ? schoolData.invoice_ship_to : null,
          placeOfSupply: schoolData?.invoice_place_of_supply || null,
        });
        await fetchClient.post(`${API}/orders/save-invoice-pdf`, {
          payment_id: payment.id,
          school_id: payment.school_id,
          tranche_index: payment.tranche_index ?? 0,
          invoice_no: invoiceNo,
          pdf_base64: base64,
          amount: payment.amount,
          due_date: payment.due_date || '',
          status: payment.status || 'pending',
          tranche_info: payment.tranche_info || `Tranche ${(payment.tranche_index ?? 0) + 1}`,
        }, { headers: getAuthHeaders() });
        setInvoiceSentMap(prev => ({ ...prev, [payment.id]: { ...prev[payment.id], invoice_no: invoiceNo, saved: true } }));
      }

      // Now send email — backend will use the saved jsPDF PDF from invoices collection
      const res = await fetchClient.post(`${API}/orders/send-invoice-email`, {
        school_id: payment.school_id,
        payment_id: payment.id,
        tranche_index: payment.tranche_index,
        amount: payment.amount,
        due_date: payment.due_date || '',
        status: payment.status || 'pending',
        tranche_info: payment.tranche_info || `Tranche ${(payment.tranche_index || 0) + 1}`,
      }, { headers: getAuthHeaders() });
      const { email_type, sent_to, invoice_no, is_resend } = res.data;
      toast.success(`Invoice #${invoice_no} emailed to ${sent_to.length} contact(s)`);
      setInvoiceSentMap(prev => ({ ...prev, [payment.id]: { ...prev[payment.id], sent_at: new Date().toISOString(), email_type, invoice_no } }));
      setSendEmailModal(null);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to send invoice email');
    } finally {
      setSendingEmail(null);
    }
  };

  // Delete payment handler
  const handleDeletePayment = async (payment) => {
    try {
      const endpoint = activeTab === 'school' 
        ? `${API}/orders/school-payments/${payment.id}`
        : `${API}/orders/student-payments/${payment.id}`;
      
      await fetchClient.delete(endpoint, { headers: getAuthHeaders() });
      toast.success('Payment record deleted');
      setDeleteConfirm(null);
      fetchPayments();
    } catch (error) {
      console.error('Delete error:', error);
      toast.error(error.response?.data?.detail || 'Failed to delete payment');
    }
  };

  // School payment admin-comment handler
  const openCommentModal = (payment) => {
    setCommentDraft(payment?.admin_comment || '');
    setCommentModal({ payment });
  };

  const handleSaveComment = async () => {
    if (!commentModal?.payment) return;
    setSavingComment(true);
    try {
      await fetchClient.patch(
        `${API}/orders/school-payments/${commentModal.payment.id}/comment`,
        { comment: commentDraft },
        { headers: getAuthHeaders() }
      );
      toast.success('Comment saved');
      setCommentModal(null);
      setCommentDraft('');
      fetchPayments();
    } catch (error) {
      console.error('Save comment error:', error);
      toast.error(error.response?.data?.detail || 'Failed to save comment');
    } finally {
      setSavingComment(false);
    }
  };

  // Payment sync state and handlers
  const [syncingPayment, setSyncingPayment] = useState(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncReport, setSyncReport] = useState(null);
  const [showSyncReport, setShowSyncReport] = useState(false);
  const [schedulerStatus, setSchedulerStatus] = useState(null);

  // Fetch scheduler status on mount
  useEffect(() => {
    const fetchSchedulerStatus = async () => {
      try {
        const response = await fetchClient.get(`${API}/payments/scheduler-status`, {
          headers: getAuthHeaders()
        });
        setSchedulerStatus(response.data);
      } catch (error) {
        console.error('Failed to fetch scheduler status:', error);
      }
    };
    fetchSchedulerStatus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync single payment with Cashfree
  const handleSyncPayment = async (orderId) => {
    setSyncingPayment(orderId);
    try {
      const response = await fetchClient.post(`${API}/payments/sync-single/${orderId}`, {}, {
        headers: getAuthHeaders()
      });
      
      const { old_status, new_status, synced, status_changed, transaction_id, error } = response.data;
      
      if (error) {
        toast.error(`Sync failed: ${error}`);
      } else if (status_changed) {
        toast.success(`Payment synced: ${old_status} → ${new_status}`);
        // Refresh data
        if (activeTab === 'school-students') {
          fetchSchoolStudentPayments();
        } else {
          fetchPayments();
        }
      } else {
        toast.info(`Status unchanged: ${new_status}`);
      }
    } catch (error) {
      console.error('Sync error:', error);
      toast.error(error.response?.data?.detail || 'Failed to sync payment');
    } finally {
      setSyncingPayment(null);
    }
  };

  // Sync all pending payments with Cashfree
  const handleSyncAllPayments = async (paymentType = 'all') => {
    setSyncingAll(true);
    const loadingToast = toast.loading('Syncing all pending payments with Cashfree...', { duration: 60000 });
    
    try {
      const response = await fetchClient.post(`${API}/payments/sync-all?payment_type=${paymentType}`, {}, {
        headers: getAuthHeaders()
      });
      
      const { summary, results } = response.data;
      
      toast.dismiss(loadingToast);
      
      if (summary.total_updated > 0) {
        toast.success(`Synced ${summary.total_updated} payments. Checked: ${summary.total_checked}, Errors: ${summary.total_errors}`);
        // Refresh data
        if (activeTab === 'school-students') {
          fetchSchoolStudentPayments();
        } else {
          fetchPayments();
        }
      } else if (summary.total_errors > 0) {
        toast.warning(`No updates found. ${summary.total_errors} errors occurred.`);
      } else {
        toast.info(`All ${summary.total_checked} payments are already in sync.`);
      }
      
      // Store detailed report
      setSyncReport(response.data);
      setShowSyncReport(true);
      
    } catch (error) {
      console.error('Bulk sync error:', error);
      toast.dismiss(loadingToast);
      toast.error(error.response?.data?.detail || 'Failed to sync payments');
    } finally {
      setSyncingAll(false);
    }
  };

  // Get payment status report
  const handleGetStatusReport = async () => {
    try {
      const response = await fetchClient.get(`${API}/payments/status-report`, {
        headers: getAuthHeaders()
      });
      setSyncReport(response.data);
      setShowSyncReport(true);
    } catch (error) {
      console.error('Status report error:', error);
      toast.error('Failed to get status report');
    }
  };

  const exportPaymentsToCSV = () => {
    const data = activeTab === 'school-students' ? schoolStudentPayments : sortedPayments;
    let headers, rows;
    if (activeTab === 'school') {
      headers = ['School Name', 'Contact', 'Amount (₹)', 'Status', 'Due Date', 'Payment Date', 'Payment Method'];
      rows = data.map(p => [
        p.school_name || p.name || '',
        p.contact_name || p.contact || '',
        p.amount || 0,
        p.status || '',
        p.due_date ? format(parseISO(p.due_date), 'dd MMM yyyy') : '',
        p.payment_date ? format(parseISO(p.payment_date), 'dd MMM yyyy') : '',
        p.payment_method || '',
      ]);
    } else if (activeTab === 'student') {
      headers = ['Student Name', 'Parent Name', 'Course', 'Amount (₹)', 'Status', 'Due Date'];
      rows = data.map(p => [
        p.student_name || p.name || '',
        p.parent_name || '',
        p.course_name || p.program || '',
        p.amount || 0,
        p.status || '',
        p.due_date ? format(parseISO(p.due_date), 'dd MMM yyyy') : '',
      ]);
    } else {
      headers = ['School', 'Student', 'Amount (₹)', 'Status', 'Date'];
      rows = data.map(p => [
        p.school_name || '',
        p.student_name || p.name || '',
        p.amount || 0,
        p.status || '',
        p.created_at ? format(new Date(p.created_at), 'dd MMM yyyy') : '',
      ]);
    }
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payments_${activeTab}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${data.length} records`);
  };

  return (
    <AdminLayout title="Orders & Payments">
      <div className="space-y-6">
        {/* Tabs */}
        <div className="flex gap-2 border-b border-slate-200">
          {tabAccess.school && <button
            onClick={() => setActiveTab('school')}
            className={`px-6 py-3 font-medium text-sm border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'school'
                ? 'border-orange-500 text-orange-600 bg-orange-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            }`}
            data-testid="school-payments-tab"
          >
            <Building2 className="w-4 h-4" />
            School Payments
          </button>}
          {tabAccess.student && <button
            onClick={() => setActiveTab('student')}
            className={`px-6 py-3 font-medium text-sm border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'student'
                ? 'border-orange-500 text-orange-600 bg-orange-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            }`}
            data-testid="student-payments-tab"
          >
            <GraduationCap className="w-4 h-4" />
            Student Payments
          </button>}
          {tabAccess['school-students'] && <button
            onClick={() => setActiveTab('school-students')}
            className={`px-6 py-3 font-medium text-sm border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'school-students'
                ? 'border-green-500 text-green-600 bg-green-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            }`}
            data-testid="school-student-payments-tab"
          >
            <CreditCard className="w-4 h-4" />
            School Student Payments (Online)
          </button>}
          {tabAccess['robotics-shop'] && <button
            onClick={() => setActiveTab('robotics-shop')}
            className={`px-6 py-3 font-medium text-sm border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'robotics-shop'
                ? 'border-red-500 text-red-600 bg-red-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            }`}
            data-testid="robotics-shop-orders-tab"
          >
            <ShoppingBag className="w-4 h-4" />
            Robotics Shop Orders
          </button>}
          <div className="ml-auto flex items-center pb-1">
            <Button
              variant="outline"
              onClick={exportPaymentsToCSV}
              className="text-green-700 border-green-300 hover:bg-green-50 text-sm h-8 px-3"
              data-testid="export-payments-csv-btn"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Export CSV
            </Button>
          </div>
        </div>

        {/* Payment Sync Panel - For managing Cashfree payment status sync */}
        <div className="bg-gradient-to-r from-indigo-50 via-purple-50 to-indigo-50 rounded-xl p-4 border border-indigo-200">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
                <RefreshCw className="w-5 h-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-indigo-900">Cashfree Payment Sync</h3>
                <p className="text-xs text-indigo-600">
                  {schedulerStatus?.running ? (
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
                      Auto-sync active (every {schedulerStatus.interval_minutes} min)
                      {schedulerStatus.next_run && (
                        <span className="text-slate-500 ml-1">
                          • Next: {new Date(schedulerStatus.next_run).toLocaleTimeString()}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 bg-slate-400 rounded-full"></span>
                      Auto-sync disabled
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleGetStatusReport}
                className="border-indigo-300 text-indigo-700 hover:bg-indigo-100"
                data-testid="payment-status-report-btn"
              >
                <BarChart3 className="w-4 h-4 mr-1" />
                Status Report
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleSyncAllPayments('student')}
                disabled={syncingAll}
                className="border-blue-300 text-blue-700 hover:bg-blue-100"
                data-testid="sync-student-payments-btn"
              >
                <RefreshCw className={`w-4 h-4 mr-1 ${syncingAll ? 'animate-spin' : ''}`} />
                Sync Student Payments
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleSyncAllPayments('school')}
                disabled={syncingAll}
                className="border-green-300 text-green-700 hover:bg-green-100"
                data-testid="sync-school-payments-btn"
              >
                <RefreshCw className={`w-4 h-4 mr-1 ${syncingAll ? 'animate-spin' : ''}`} />
                Sync School Payments
              </Button>
              <Button
                onClick={() => handleSyncAllPayments('all')}
                disabled={syncingAll}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
                data-testid="sync-all-payments-btn"
              >
                <RefreshCw className={`w-4 h-4 mr-1 ${syncingAll ? 'animate-spin' : ''}`} />
                {syncingAll ? 'Syncing...' : 'Sync All Payments'}
              </Button>
            </div>
          </div>
        </div>

        {/* Student Payments sub-tabs — Home Classes · Summer Camp · Future Skills */}
        {activeTab === 'student' && (
          <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-2" data-testid="student-payment-subtabs">
            {[
              { key: 'home',          label: 'Home Classes',   color: 'text-blue-600 border-blue-500 bg-blue-50/60' },
              { key: 'summer_camp',   label: 'Summer Camp',    color: 'text-amber-700 border-amber-500 bg-amber-50/60' },
              { key: 'future_skills', label: 'Future Skills',  color: 'text-indigo-700 border-indigo-500 bg-indigo-50/60' },
            ].map(st => (
              <button key={st.key}
                onClick={() => setStudentSubTab(st.key)}
                className={`px-4 py-2 text-xs font-semibold border-b-2 transition ${studentSubTab === st.key ? st.color : 'border-transparent text-slate-500 hover:text-slate-700'}`}
                data-testid={`student-sub-tab-${st.key}`}>
                {st.label}
              </button>
            ))}
          </div>
        )}

        {/* Main Content Area */}
        {activeTab === 'robotics-shop' ? (
          <div className="mt-6">
            <ShopOrdersSection />
          </div>
        ) : loading ? (
          <LoadingSpinner text="Loading orders & payments..." />
        ) : (
          <>
            {/* Stats Cards - Show different stats based on active tab */}
            {activeTab !== 'school-students' ? (
          /* Stats for School Payments and Student Payments tabs */
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-gradient-to-br from-slate-50 to-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">Total Orders</p>
                  <p className="text-3xl font-bold text-slate-800 mt-1">{stats.total}</p>
                </div>
                <div className="w-12 h-12 bg-slate-100 rounded-xl flex items-center justify-center">
                  <Receipt className="w-6 h-6 text-slate-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-amber-50 to-white rounded-2xl p-5 border border-amber-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-amber-500 uppercase tracking-wide">Pending</p>
                  <p className="text-3xl font-bold text-amber-600 mt-1">{stats.pending}</p>
                </div>
                <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center">
                  <Clock className="w-6 h-6 text-amber-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-red-50 to-white rounded-2xl p-5 border border-red-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-red-500 uppercase tracking-wide">Overdue</p>
                  <p className="text-3xl font-bold text-red-600 mt-1">{stats.overdue}</p>
                </div>
                <div className="w-12 h-12 bg-red-100 rounded-xl flex items-center justify-center">
                  <AlertCircle className="w-6 h-6 text-red-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-emerald-50 to-white rounded-2xl p-5 border border-emerald-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-emerald-500 uppercase tracking-wide">Paid</p>
                  <p className="text-3xl font-bold text-emerald-600 mt-1">{stats.paid}</p>
                </div>
                <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-blue-50 to-white rounded-2xl p-5 border border-blue-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-blue-500 uppercase tracking-wide">Collected</p>
                  <p className="text-2xl font-bold text-blue-600 mt-1">₹{stats.collectedAmount.toLocaleString()}</p>
                </div>
                <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center">
                  <DollarSign className="w-6 h-6 text-blue-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-purple-50 to-white rounded-2xl p-5 border border-purple-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-purple-500 uppercase tracking-wide">Receivables</p>
                  <p className="text-2xl font-bold text-purple-600 mt-1">₹{stats.receivablesAmount?.toLocaleString() || 0}</p>
                </div>
                <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
                  <Wallet className="w-6 h-6 text-purple-500" />
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Stats for School Student Payments (Online) tab - computed from schoolStudentStats */
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-gradient-to-br from-slate-50 to-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">Total Schools</p>
                  <p className="text-3xl font-bold text-slate-800 mt-1">{Object.keys(schoolStudentStats).length}</p>
                </div>
                <div className="w-12 h-12 bg-slate-100 rounded-xl flex items-center justify-center">
                  <Building2 className="w-6 h-6 text-slate-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-emerald-50 to-white rounded-2xl p-5 border border-emerald-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-emerald-500 uppercase tracking-wide">Total Collected</p>
                  <p className="text-2xl font-bold text-emerald-600 mt-1">
                    ₹{Object.values(schoolStudentStats).reduce((sum, s) => sum + (s.total_collected || 0), 0).toLocaleString()}
                  </p>
                </div>
                <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center">
                  <DollarSign className="w-6 h-6 text-emerald-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-blue-50 to-white rounded-2xl p-5 border border-blue-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-blue-500 uppercase tracking-wide">Students Paid</p>
                  <p className="text-3xl font-bold text-blue-600 mt-1">
                    {Object.values(schoolStudentStats).reduce((sum, s) => sum + (s.paid_count || 0), 0)}
                  </p>
                </div>
                <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center">
                  <GraduationCap className="w-6 h-6 text-blue-500" />
                </div>
              </div>
            </div>
            <div className="bg-gradient-to-br from-purple-50 to-white rounded-2xl p-5 border border-purple-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-purple-500 uppercase tracking-wide">Collection Rate</p>
                  <p className="text-3xl font-bold text-purple-600 mt-1">
                    {(() => {
                      const totalCollected = Object.values(schoolStudentStats).reduce((sum, s) => sum + (s.total_collected || 0), 0);
                      const totalExpected = Object.values(schoolStudentStats).reduce((sum, s) => sum + (s.total_expected || 0), 0);
                      return totalExpected > 0 ? Math.round((totalCollected / totalExpected) * 100) : 0;
                    })()}%
                  </p>
                </div>
                <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6 text-purple-500" />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap gap-4 items-center">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              placeholder={`Search ${activeTab === 'school' ? 'schools' : 'students'}...`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
              data-testid="payment-search"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 px-4 border border-slate-200 rounded-lg bg-white"
            data-testid="status-filter"
          >
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="overdue">Overdue</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
          </select>

          {/* Custom Invoice & Edit Invoice Buttons — admin or accountant */}
          {canManageCustomInvoices && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setCustomInvoiceModalMode('create');
                  setShowCustomInvoiceModal(true);
                }}
                data-testid="open-create-custom-invoice-btn"
                className="h-10 px-3.5 inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors font-semibold text-xs sm:text-sm"
                title="Create a custom invoice for a one-off customer"
              >
                <FilePlus className="w-4 h-4" />
                <span>Create Custom Invoice</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomInvoiceModalMode('edit');
                  setShowCustomInvoiceModal(true);
                }}
                data-testid="open-edit-custom-invoice-btn"
                className="h-10 px-3.5 inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 shadow-sm transition-colors font-semibold text-xs sm:text-sm"
                title="Look up and edit an existing invoice by number"
              >
                <Edit3 className="w-4 h-4 text-amber-700" />
                <span>Edit Invoice</span>
              </button>
            </div>
          )}
        </div>

        {/* Sort + date-range filter — Student Payments only (works across all sub-tabs) */}
        {activeTab === 'student' && (
          <div className="flex flex-wrap items-center gap-2 -mt-1" data-testid="student-payments-sort-filter">
            <span className="text-xs text-slate-500 font-semibold">Sort & Date:</span>
            <SortFilterBar
              sort={studentSort}
              onSortChange={setStudentSort}
              dateFrom={studentDateFrom}
              onDateFromChange={setStudentDateFrom}
              dateTo={studentDateTo}
              onDateToChange={setStudentDateTo}
              testIdPrefix="student-payments"
            />
          </div>
        )}

        {/* Payments Table - Only for school and student tabs */}
        {(activeTab === 'school' || activeTab === 'student') && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          {loading ? (
            <LoadingSpinner text="Loading payments..." />
          ) : sortedPayments.length === 0 ? (
            <div className="p-20 text-center">
              <div className="w-24 h-24 bg-gradient-to-br from-slate-100 to-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-inner">
                <Receipt className="w-12 h-12 text-slate-300" />
              </div>
              <p className="text-xl font-semibold text-slate-700">No payments found</p>
              <p className="text-sm text-slate-400 mt-3 max-w-md mx-auto leading-relaxed">
                {activeTab === 'school' 
                  ? 'School payments will appear here when schools are converted with payment tranches'
                  : 'Student payments will appear here when students book sessions'}
              </p>
            </div>
          ) : (
            <>
            <TablePagination
              position="top"
              totalItems={activeTab === 'school' ? groupedSchoolPayments.length : sortedPayments.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
              itemLabel={activeTab === 'school' ? 'schools' : 'payments'}
              testIdPrefix={activeTab === 'school' ? 'school-payments' : 'student-payments'}
            />
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-800 to-slate-700">
                    <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">
                      {activeTab === 'school' ? 'School' : 'Student'}
                    </th>
                    <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Amount</th>
                    {activeTab === 'student' && (
                      <>
                        <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Payment From</th>
                        <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Payment Mode</th>
                      </>
                    )}
                    <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Due Date</th>
                    <th className="text-left px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Status</th>
                    <th className="text-right px-6 py-4 text-xs font-semibold text-white uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeTab === 'school' ? (
                    /* Grouped School Payments with Expandable Sub-rows */
                    paginatedSchoolGroups.map((group) => (
                      <React.Fragment key={group.school_id}>
                        {/* School Parent Row */}
                        <tr 
                          className={`hover:bg-orange-50/50 transition-all duration-200 ${group.tranches.length > 1 ? 'bg-gradient-to-r from-orange-50/30 to-white' : ''} ${group.hasOverdue ? 'border-l-4 border-l-red-400' : group.hasPending ? 'border-l-4 border-l-amber-400' : ''}`}
                          onClick={() => group.tranches.length > 1 && toggleSchoolExpand(group.school_id)}
                        >
                          <td className="px-6 py-5">
                            <div className="flex items-center gap-4">
                              {group.tranches.length > 1 ? (
                                <button 
                                  className={`p-2 rounded-xl transition-all duration-200 ${expandedSchools[group.school_id] ? 'bg-orange-100 rotate-0' : 'bg-slate-100 hover:bg-orange-50'}`}
                                  onClick={(e) => { e.stopPropagation(); toggleSchoolExpand(group.school_id); }}
                                >
                                  {expandedSchools[group.school_id] ? (
                                    <ChevronDown className="w-5 h-5 text-orange-600" />
                                  ) : (
                                    <ChevronRight className="w-5 h-5 text-slate-500" />
                                  )}
                                </button>
                              ) : (
                                <div className="w-10 h-10 bg-gradient-to-br from-orange-100 to-orange-50 rounded-xl flex items-center justify-center">
                                  <Building2 className="w-5 h-5 text-orange-600" />
                                </div>
                              )}
                              <div>
                                <p className="font-semibold text-slate-800 text-base">{group.school_name}</p>
                                <div className="flex items-center gap-2 mt-1">
                                  <p className="text-sm text-slate-500">{group.contact_name}</p>
                                  {group.tranches.length > 1 && (
                                    <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                                      {group.tranches.length} tranches
                                    </span>
                                  )}
                                </div>
                                {/* Per-school automated invoice/payment reminder toggle */}
                                <div className="flex items-center gap-2 mt-2" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={group.accounts_reminders_enabled}
                                    onClick={() => handleToggleAccountsReminders(group.school_id, group.accounts_reminders_enabled)}
                                    data-testid={`toggle-accounts-reminders-${group.school_id}`}
                                    className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none ${group.accounts_reminders_enabled ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                    title={group.accounts_reminders_enabled ? 'Automated invoice/payment reminder emails are ON' : 'Automated reminders are PAUSED for this school'}
                                  >
                                    <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${group.accounts_reminders_enabled ? 'translate-x-5' : 'translate-x-1'}`} />
                                  </button>
                                  <span className={`text-[11px] font-medium ${group.accounts_reminders_enabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                                    {group.accounts_reminders_enabled ? 'Auto reminders ON' : 'Auto reminders OFF'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-5">
                            <div>
                              <p className="font-bold text-lg text-slate-800">₹{group.totalAmount.toLocaleString()}</p>
                              <div className="mt-1 space-y-0.5">
                                <p className="text-xs text-green-600 font-medium">
                                  Paid: ₹{group.paidAmount.toLocaleString()}
                                </p>
                                <p className="text-xs text-orange-600 font-medium">
                                  Receivable: ₹{group.receivableAmount.toLocaleString()}
                                </p>
                              </div>
                              {group.paidAmount > 0 && group.paidAmount < group.totalAmount && (
                                <div className="mt-1">
                                  <div className="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                    <div 
                                      className="h-full bg-green-500 rounded-full transition-all" 
                                      style={{ width: `${(group.paidAmount / group.totalAmount) * 100}%` }}
                                    />
                                  </div>
                                </div>
                              )}
                              {group.tranches[0]?.gst_type && group.tranches.length === 1 && getGstLabel(group.tranches[0].gst_type) && (
                                <span className={`mt-1 inline-block text-xs px-2 py-0.5 rounded-full font-medium ${getGstColorClass(group.tranches[0].gst_type)}`}>
                                  {getGstLabel(group.tranches[0].gst_type)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-5">
                            {group.tranches.length === 1 && group.tranches[0].due_date ? (
                              <div className="flex items-center gap-2">
                                <Calendar className={`w-4 h-4 ${isPast(parseISO(group.tranches[0].due_date)) && group.tranches[0].status !== 'paid' ? 'text-red-500' : 'text-slate-400'}`} />
                                <p className={`text-sm font-medium ${
                                  isPast(parseISO(group.tranches[0].due_date)) && group.tranches[0].status !== 'paid'
                                    ? 'text-red-600'
                                    : 'text-slate-700'
                                }`}>
                                  {safeDate(group.tranches[0].due_date)}
                                </p>
                              </div>
                            ) : group.tranches.length > 1 ? (
                              <span className="text-slate-500 text-sm italic">Multiple dates</span>
                            ) : (
                              <span className="text-slate-400 text-sm">Not set</span>
                            )}
                          </td>
                          <td className="px-6 py-5">
                            {group.tranches.length === 1 ? (
                              getStatusBadge(group.tranches[0])
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {group.hasOverdue && (
                                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700 flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3" />
                                    Overdue
                                  </span>
                                )}
                                {group.hasPending && !group.hasOverdue && (
                                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    Pending
                                  </span>
                                )}
                                {group.paidAmount === group.totalAmount && (
                                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-700 flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Paid
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-5">
                            <div className="flex items-center justify-end gap-2">
                              {/* Document indicators */}
                              {group.tranches.length === 1 && (group.tranches[0].invoice_url || group.tranches[0].receipt_url) && (
                                <div className="flex items-center gap-1 mr-2">
                                  {group.tranches[0].invoice_url && (
                                    <button onClick={() => downloadFile(group.tranches[0].invoice_url, `Invoice_${group.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche1`)} className="p-1.5 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors" title="Download Invoice">
                                      <FileText className="w-4 h-4 text-blue-600" />
                                    </button>
                                  )}
                                  {group.tranches[0].receipt_url && (
                                    <button onClick={() => downloadFile(group.tranches[0].receipt_url, `Receipt_${group.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche1`)} className="p-1.5 bg-green-50 rounded-lg hover:bg-green-100 transition-colors" title="Download Receipt">
                                      <Receipt className="w-4 h-4 text-green-600" />
                                    </button>
                                  )}
                                </div>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={(e) => { e.stopPropagation(); fetchSchoolDetails(group.school_id); }}
                                className="text-slate-600 hover:text-blue-600 hover:bg-blue-50"
                                data-testid={`view-details-${group.school_id}`}
                              >
                                <ExternalLink className="w-4 h-4" />
                              </Button>
                              {group.tranches.length === 1 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={(e) => { e.stopPropagation(); handleGenerateInvoice(group.tranches[0]); }}
                                  disabled={generatingInvoice === group.tranches[0].id}
                                  className={`${invoiceSentMap[group.tranches[0].id]?.saved ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-indigo-200 text-indigo-600 hover:bg-indigo-50 hover:border-indigo-300'}`}
                                  data-testid={`generate-invoice-${group.tranches[0].id}`}
                                  title={invoiceSentMap[group.tranches[0].id]?.saved ? `Saved: ${invoiceSentMap[group.tranches[0].id].invoice_no}` : 'Generate Invoice'}
                                >
                                  {invoiceSentMap[group.tranches[0].id]?.saved
                                    ? <><CheckCircle2 className="w-3.5 h-3.5 mr-1" />{generatingInvoice === group.tranches[0].id ? 'Saving...' : 'Invoice'}</>
                                    : <><FilePlus className="w-3.5 h-3.5 mr-1" />{generatingInvoice === group.tranches[0].id ? 'Generating...' : 'Invoice'}</>}
                                </Button>
                              )}
                              {group.tranches.length === 1 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={(e) => { e.stopPropagation(); setSendEmailModal({ payment: group.tranches[0], group }); }}
                                  className={`${invoiceSentMap[group.tranches[0].id]?.sent_at ? 'border-green-200 text-green-700 hover:bg-green-50' : 'border-teal-200 text-teal-600 hover:bg-teal-50 hover:border-teal-300'}`}
                                  data-testid={`send-invoice-email-${group.tranches[0].id}`}
                                >
                                  <Mail className="w-3.5 h-3.5 mr-1" />
                                  {invoiceSentMap[group.tranches[0].id]?.sent_at ? 'Resend' : 'Send Email'}
                                </Button>
                              )}
                              {group.tranches.length === 1 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={(e) => { e.stopPropagation(); openPaymentModal(group.tranches[0]); }}
                                  className="border-orange-200 text-orange-600 hover:bg-orange-50 hover:border-orange-300"
                                  data-testid={`update-payment-${group.tranches[0].id}`}
                                >
                                  Update
                                </Button>
                              )}
                              {group.tranches.length === 1 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={(e) => { e.stopPropagation(); openCommentModal(group.tranches[0]); }}
                                  className={`${group.tranches[0].admin_comment ? 'border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                                  data-testid={`comment-payment-${group.tranches[0].id}`}
                                  title={group.tranches[0].admin_comment ? `Comment: ${group.tranches[0].admin_comment}` : 'Add comment'}
                                >
                                  <MessageSquare className="w-3.5 h-3.5 mr-1" />
                                  {group.tranches[0].admin_comment ? 'Edit Comment' : 'Comment'}
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* Inline admin comment preview — visible without opening the modal */}
                        {group.tranches.length === 1 && group.tranches[0].admin_comment && (
                          <tr key={`${group.tranches[0].id}-comment`} className="bg-amber-50/40">
                            <td colSpan={6} className="px-6 py-2 border-t border-amber-100">
                              <div className="flex items-start gap-2 text-xs">
                                <MessageSquare className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-amber-600" />
                                <div className="flex-1">
                                  <span className="font-semibold text-amber-900">Admin note:</span>{' '}
                                  <span className="text-amber-800 whitespace-pre-wrap break-words">{group.tranches[0].admin_comment}</span>
                                  {group.tranches[0].admin_comment_updated_by && (
                                    <span className="ml-2 text-amber-600/70">
                                      — {group.tranches[0].admin_comment_updated_by}
                                      {group.tranches[0].admin_comment_updated_at && ` · ${new Date(group.tranches[0].admin_comment_updated_at).toLocaleDateString('en-IN', { day:'numeric', month:'short' })}`}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                        
                        {/* Tranche Sub-rows (only shown when expanded and has multiple tranches) */}
                        {expandedSchools[group.school_id] && group.tranches.length > 1 && group.tranches.map((payment, idx) => (
                          <React.Fragment key={payment.id}>
                          <tr className="bg-gradient-to-r from-slate-50 to-white hover:from-orange-50/30 hover:to-white transition-all duration-200 border-l-2 border-l-orange-200">
                            <td className="px-6 py-4 pl-16">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 bg-orange-100 rounded-lg flex items-center justify-center text-orange-600 font-semibold text-sm">
                                  {idx + 1}
                                </div>
                                <p className="text-sm font-medium text-slate-700">{payment.tranche_info || `Tranche ${idx + 1}`}</p>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <div>
                                <p className="font-semibold text-slate-800">₹{(payment.amount || 0).toLocaleString()}</p>
                                {payment.gst_amount > 0 && (
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    GST: ₹{(payment.gst_amount || 0).toLocaleString()}
                                  </p>
                                )}
                                {payment.gst_type && getGstLabel(payment.gst_type) && (
                                  <span className={`mt-1 inline-block text-xs px-2 py-0.5 rounded-full font-medium ${getGstColorClass(payment.gst_type)}`}>
                                    {getGstLabel(payment.gst_type)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              {payment.due_date ? (
                                <div className="flex items-center gap-2">
                                  <Calendar className={`w-4 h-4 ${isPast(parseISO(payment.due_date)) && payment.status !== 'paid' ? 'text-red-500' : 'text-slate-400'}`} />
                                  <p className={`text-sm ${
                                    isPast(parseISO(payment.due_date)) && payment.status !== 'paid' ? 'text-red-600 font-medium' : 'text-slate-600'
                                  }`}>
                                    {safeDate(payment.due_date)}
                                  </p>
                                </div>
                              ) : (
                                <span className="text-slate-400 text-sm">Not set</span>
                              )}
                            </td>
                            <td className="px-6 py-4">
                              {getStatusBadge(payment)}
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex items-center justify-end gap-2">
                                {payment.invoice_url && (
                                  <button onClick={() => downloadFile(payment.invoice_url, `Invoice_${group.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche${idx + 1}`)} className="p-1.5 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors" title="Download Invoice">
                                    <FileText className="w-4 h-4 text-blue-600" />
                                  </button>
                                )}
                                {payment.receipt_url && (
                                  <button onClick={() => downloadFile(payment.receipt_url, `Receipt_${group.school_name?.replace(/\s+/g, '_') || 'School'}_Tranche${idx + 1}`)} className="p-1.5 bg-green-50 rounded-lg hover:bg-green-100 transition-colors" title="Download Receipt">
                                    <Receipt className="w-4 h-4 text-green-600" />
                                  </button>
                                )}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleGenerateInvoice(payment)}
                                  disabled={generatingInvoice === payment.id}
                                  className={`${invoiceSentMap[payment.id]?.saved ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-indigo-200 text-indigo-600 hover:bg-indigo-50'}`}
                                  data-testid={`generate-invoice-${payment.id}`}
                                  title={invoiceSentMap[payment.id]?.saved ? `Saved: ${invoiceSentMap[payment.id].invoice_no}` : 'Generate Invoice'}
                                >
                                  {invoiceSentMap[payment.id]?.saved
                                    ? <><CheckCircle2 className="w-3.5 h-3.5 mr-1" />{generatingInvoice === payment.id ? '...' : 'Invoice'}</>
                                    : <><FilePlus className="w-3.5 h-3.5 mr-1" />{generatingInvoice === payment.id ? '...' : 'Invoice'}</>}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setSendEmailModal({ payment, group })}
                                  className={`${invoiceSentMap[payment.id]?.sent_at ? 'border-green-200 text-green-700 hover:bg-green-50' : 'border-teal-200 text-teal-600 hover:bg-teal-50'}`}
                                  data-testid={`send-invoice-email-${payment.id}`}
                                >
                                  <Mail className="w-3.5 h-3.5 mr-1" />
                                  {invoiceSentMap[payment.id]?.sent_at ? 'Resend' : 'Send Email'}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openPaymentModal(payment)}
                                  className="border-orange-200 text-orange-600 hover:bg-orange-50"
                                  data-testid={`update-payment-${payment.id}`}
                                >
                                  Update
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openCommentModal(payment)}
                                  className={`${payment.admin_comment ? 'border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                                  data-testid={`comment-payment-${payment.id}`}
                                  title={payment.admin_comment ? `Comment: ${payment.admin_comment}` : 'Add comment'}
                                >
                                  <MessageSquare className="w-3.5 h-3.5 mr-1" />
                                  {payment.admin_comment ? 'Edit' : 'Comment'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                          {/* Inline admin comment preview for this tranche */}
                          {payment.admin_comment && (
                            <tr key={`${payment.id}-comment`} className="bg-amber-50/40">
                              <td colSpan={6} className="px-6 py-2 pl-16 border-t border-amber-100">
                                <div className="flex items-start gap-2 text-xs">
                                  <MessageSquare className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-amber-600" />
                                  <div className="flex-1">
                                    <span className="font-semibold text-amber-900">Admin note:</span>{' '}
                                    <span className="text-amber-800 whitespace-pre-wrap break-words">{payment.admin_comment}</span>
                                    {payment.admin_comment_updated_by && (
                                      <span className="ml-2 text-amber-600/70">
                                        — {payment.admin_comment_updated_by}
                                        {payment.admin_comment_updated_at && ` · ${new Date(payment.admin_comment_updated_at).toLocaleDateString('en-IN', { day:'numeric', month:'short' })}`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                      </React.Fragment>
                    ))
                  ) : (
                    /* Student Payments - Redesigned */
                    paginatedStudentPayments.map((payment) => (
                    <tr key={payment.id} className={`hover:bg-orange-50/50 transition-all duration-200 ${
                      payment.status === 'pending' && payment.due_date && isPast(parseISO(payment.due_date)) 
                        ? 'border-l-4 border-l-red-400' 
                        : payment.status === 'pending' ? 'border-l-4 border-l-amber-400' : ''
                    }`}>
                      <td className="px-6 py-5">
                        <div className="flex items-center gap-4">
                          <div className="w-10 h-10 bg-gradient-to-br from-blue-100 to-blue-50 rounded-xl flex items-center justify-center">
                            <GraduationCap className="w-5 h-5 text-blue-600" />
                          </div>
                          <div>
                            <p className="font-semibold text-slate-800 text-base">
                              {payment.student_name}
                            </p>
                            <p className="text-sm text-slate-500">
                              {payment.phone && <span className="mr-2">{payment.phone}</span>}
                              {payment.batch_name && <span className="text-blue-600">• {payment.batch_name}</span>}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-5">
                        <div>
                          <p className="font-bold text-lg text-slate-800">₹{(payment.amount || 0).toLocaleString()}</p>
                          {payment.gst_amount > 0 && (
                            <p className="text-xs text-slate-500 mt-0.5">GST: ₹{(payment.gst_amount || 0).toLocaleString()}</p>
                          )}
                          {(payment.status === 'partial' || (payment.paid_amount > 0 && payment.paid_amount < (payment.amount || 0))) && (
                            <div className="mt-1 space-y-0.5">
                              <p className="text-xs text-green-600 font-medium">
                                Paid: ₹{(payment.paid_amount || 0).toLocaleString()}
                              </p>
                              <p className="text-xs text-orange-600 font-medium">
                                Receivable: ₹{Math.max(0, (payment.amount || 0) - (payment.paid_amount || 0)).toLocaleString()}
                              </p>
                              <div className="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-gradient-to-r from-green-400 to-green-500"
                                  style={{ width: `${Math.min(100, ((payment.paid_amount || 0) / (payment.amount || 1)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          )}
                          {payment.gst_type && getGstLabel(payment.gst_type) && (
                            <span className={`mt-1 inline-block text-xs px-2 py-0.5 rounded-full font-medium ${getGstColorClass(payment.gst_type)}`}>
                              {getGstLabel(payment.gst_type)}
                            </span>
                          )}
                        </div>
                      </td>
                      {/* Payment From */}
                      <td className="px-6 py-5">
                        <div className="flex items-center gap-2">
                          {payment.payment_from === 'school' ? (
                            <Building2 className="w-4 h-4 text-orange-500" />
                          ) : (
                            <User className="w-4 h-4 text-blue-500" />
                          )}
                          <span className={`text-sm font-medium capitalize ${
                            payment.payment_from === 'school' ? 'text-orange-700' : 'text-blue-700'
                          }`}>
                            {payment.payment_from || 'Individual'}
                          </span>
                        </div>
                      </td>
                      {/* Payment Mode */}
                      <td className="px-6 py-5">
                        <div className="flex items-center gap-2">
                          {payment.payment_mode === 'online' ? (
                            <CreditCard className="w-4 h-4 text-green-500" />
                          ) : payment.payment_mode === 'cash' ? (
                            <BanknoteIcon className="w-4 h-4 text-amber-500" />
                          ) : (
                            <Wallet className="w-4 h-4 text-slate-400" />
                          )}
                          <span className="text-sm font-medium text-slate-700 capitalize">
                            {payment.payment_mode || payment.payment_method || 'N/A'}
                          </span>
                        </div>
                        {payment.transaction_id && (
                          <p className="text-xs text-slate-400 mt-1 font-mono">{payment.transaction_id}</p>
                        )}
                      </td>
                      <td className="px-6 py-5">
                        {payment.due_date ? (
                          <div className="flex items-center gap-2">
                            <Calendar className={`w-4 h-4 ${isPast(parseISO(payment.due_date)) && payment.status !== 'paid' ? 'text-red-500' : 'text-slate-400'}`} />
                            <p className={`text-sm font-medium ${
                              isPast(parseISO(payment.due_date)) && payment.status !== 'paid'
                                ? 'text-red-600'
                                : 'text-slate-700'
                            }`}>
                              {safeDate(payment.due_date)}
                            </p>
                          </div>
                        ) : payment.payment_date ? (
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-green-500" />
                            <p className="text-sm font-medium text-green-700">
                              {safeDate(payment.payment_date)}
                            </p>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-sm">Not set</span>
                        )}
                      </td>
                      <td className="px-6 py-5">
                        {getStatusBadge(payment)}
                      </td>
                      <td className="px-6 py-5">
                        <div className="flex items-center justify-end gap-2">
                          {/* Document buttons */}
                          {payment.invoice_url && (
                            <button onClick={() => downloadFile(payment.invoice_url, `Invoice_${payment.student_name?.replace(/\s+/g, '_') || 'Student'}`)} className="p-1.5 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors" title="Download Invoice">
                              <FileText className="w-4 h-4 text-blue-600" />
                            </button>
                          )}
                          {payment.receipt_url && (
                            <button onClick={() => downloadFile(payment.receipt_url, `Receipt_${payment.student_name?.replace(/\s+/g, '_') || 'Student'}`)} className="p-1.5 bg-green-50 rounded-lg hover:bg-green-100 transition-colors" title="Download Receipt">
                              <Receipt className="w-4 h-4 text-green-600" />
                            </button>
                          )}
                          {/* Download PDF Invoice (always available) */}
                          <button
                            onClick={() => handleDownloadStudentInvoice(payment)}
                            disabled={generatingInvoice === payment.id}
                            className="p-1.5 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition-colors disabled:opacity-60"
                            title="Download PDF Invoice"
                            data-testid={`download-student-invoice-${payment.id}`}
                          >
                            <FileText className={`w-4 h-4 text-indigo-600 ${generatingInvoice === payment.id ? 'animate-pulse' : ''}`} />
                          </button>
                          {/* Sync Button - Only show for non-PAID payments */}
                          {payment.status !== 'paid' && payment.status !== 'PAID' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleSyncPayment(payment.id)}
                              disabled={syncingPayment === payment.id}
                              className="text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50"
                              title="Sync with Cashfree"
                              data-testid={`sync-payment-${payment.id}`}
                            >
                              <RefreshCw className={`w-4 h-4 ${syncingPayment === payment.id ? 'animate-spin' : ''}`} />
                            </Button>
                          )}
                          {/* View Button */}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowViewModal(payment)}
                            className="text-slate-600 hover:text-blue-600 hover:bg-blue-50"
                            data-testid={`view-student-${payment.id}`}
                          >
                            <Eye className="w-4 h-4" />
                          </Button>
                          {/* Update Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openPaymentModal(payment)}
                            className="border-orange-200 text-orange-600 hover:bg-orange-50 hover:border-orange-300"
                            data-testid={`update-payment-${payment.id}`}
                          >
                            Update
                          </Button>
                          {/* Delete Button */}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteConfirm(payment)}
                            className="text-red-500 hover:text-red-700 hover:bg-red-50"
                            data-testid={`delete-payment-${payment.id}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              totalItems={activeTab === 'school' ? groupedSchoolPayments.length : sortedPayments.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
              itemLabel={activeTab === 'school' ? 'schools' : 'payments'}
              testIdPrefix={activeTab === 'school' ? 'school-payments' : 'student-payments'}
            />
            </>
          )}
        </div>
        )}
        {/* School Student Payments (Online) Tab */}
        {activeTab === 'school-students' && (
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden mt-6">
            {loading ? (
              <LoadingSpinner text="Loading school student payments..." />
            ) : schoolStudentList.length === 0 ? (
              <div className="p-20 text-center">
                <div className="w-24 h-24 bg-gradient-to-br from-green-100 to-green-50 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-inner">
                  <CreditCard className="w-12 h-12 text-green-300" />
                </div>
                <p className="text-xl font-semibold text-slate-700">No online student payments yet</p>
                <p className="text-sm text-slate-400 mt-3 max-w-md mx-auto leading-relaxed">
                  When you convert schools with "Online (Student Payment via Cashfree)" mode, student payments will appear here.
                </p>
              </div>
            ) : (
              <>
              <TablePagination
                position="top"
                totalItems={schoolStudentList.length}
                currentPage={currentPage}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
                itemLabel="schools"
                testIdPrefix="school-student-payments"
              />
              <div className="p-6 space-y-6">
                {/* School-wise Summary Cards */}
                {paginatedSchoolStudents.map((schoolStat) => (
                  <div key={schoolStat.school_id} className="border border-slate-200 rounded-xl overflow-hidden" data-testid={`school-row-${schoolStat.school_id}`}>
                    {/* School Header */}
                    <div className="bg-gradient-to-r from-green-50 to-emerald-50 p-4 border-b border-green-100">
                      <div className="flex items-center justify-between flex-wrap gap-4">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 bg-green-100 rounded-xl flex items-center justify-center">
                            <Building2 className="w-6 h-6 text-green-600" />
                          </div>
                          <div>
                            <h3 className="font-semibold text-lg text-slate-800">{schoolStat.school_name}</h3>
                            <p className="text-sm text-slate-500">
                              {schoolStat.city && `${schoolStat.city} • `}
                              {schoolStat.paid_count || 0} / {schoolStat.total_students || 0} students paid
                              {schoolStat.pending_count > 0 && <span className="text-amber-600"> • {schoolStat.pending_count} pending</span>}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-2xl font-bold text-green-600">
                            ₹{(schoolStat.total_collected || 0).toLocaleString()}
                          </p>
                          <p className="text-xs text-slate-500">
                            of ₹{(schoolStat.total_expected || 0).toLocaleString()} ({schoolStat.collection_percentage || 0}%)
                          </p>
                        </div>
                      </div>
                      
                      {/* Progress Bar */}
                      <div className="mt-4">
                        <div className="w-full bg-slate-200 rounded-full h-2.5">
                          <div 
                            className="bg-green-500 h-2.5 rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(schoolStat.collection_percentage || 0, 100)}%` }}
                          ></div>
                        </div>
                      </div>
                      
                      {/* Grade Stats */}
                      {schoolStat.grade_stats && Object.keys(schoolStat.grade_stats).length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {Object.entries(schoolStat.grade_stats).map(([grade, data]) => (
                            <span key={grade} className="bg-white text-slate-700 px-3 py-1 rounded-full text-xs border border-slate-200">
                              Grade {grade}: <span className="text-green-600 font-medium">{data.paid}</span> paid
                              {data.pending > 0 && <span className="text-amber-600"> ({data.pending} pending)</span>}
                            </span>
                          ))}
                        </div>
                      )}
                      
                      {/* Actions */}
                      <div className="mt-4 flex flex-wrap gap-2">
                        <a 
                          href={`/admin/school-payments/${schoolStat.school_id}`}
                          className="inline-flex items-center gap-1.5 bg-white text-green-700 px-4 py-2 rounded-lg text-sm font-medium border border-green-200 hover:bg-green-50 transition-colors"
                          data-testid={`view-tracker-${schoolStat.school_id}`}
                        >
                          <Eye className="w-4 h-4" />
                          View Tracker
                        </a>
                        <button 
                          onClick={() => handleExportSchoolPayments(schoolStat.school_id, schoolStat.school_name)}
                          className="inline-flex items-center gap-1.5 bg-white text-blue-700 px-4 py-2 rounded-lg text-sm font-medium border border-blue-200 hover:bg-blue-50 transition-colors"
                          data-testid={`export-${schoolStat.school_id}`}
                        >
                          <Download className="w-4 h-4" />
                          Export Excel
                        </button>
                        <button 
                          onClick={() => {
                            navigator.clipboard.writeText(`${window.location.origin}/school-pay/${schoolStat.school_id}`);
                            toast.success('Payment link copied!');
                          }}
                          className="inline-flex items-center gap-1.5 bg-white text-slate-700 px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 hover:bg-slate-50 transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" />
                          Copy Payment Link
                        </button>
                        <button 
                          onClick={() => {
                            navigator.clipboard.writeText(`${window.location.origin}/school-payment-tracker-public/${schoolStat.school_id}`);
                            toast.success('Public tracker link copied!');
                          }}
                          className="inline-flex items-center gap-1.5 bg-white text-slate-700 px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 hover:bg-slate-50 transition-colors"
                        >
                          <Eye className="w-4 h-4" />
                          Copy Tracker Link
                        </button>
                      </div>
                    </div>
                    
                    {/* Recent Payments Preview */}
                    {schoolStat.recent_payments && schoolStat.recent_payments.length > 0 && (
                      <div className="p-4">
                        <p className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-3">Recent Payments</p>
                        <div className="space-y-2">
                          {schoolStat.recent_payments.map((payment, idx) => (
                            <div key={idx} className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-2">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 bg-green-100 rounded-lg flex items-center justify-center">
                                  <User className="w-4 h-4 text-green-600" />
                                </div>
                                <div>
                                  <p className="text-sm font-medium text-slate-800">{payment.student_name}</p>
                                  <p className="text-xs text-slate-500">Grade {payment.grade} {payment.division && `| ${payment.division}`}</p>
                                </div>
                              </div>
                              <div className="text-right">
                                <p className="text-sm font-semibold text-green-600">₹{(payment.amount || 0).toLocaleString()}</p>
                                <p className="text-xs text-slate-400 font-mono">{payment.transaction_id || '-'}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <TablePagination
                totalItems={schoolStudentList.length}
                currentPage={currentPage}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={(v) => { setPageSize(v); setCurrentPage(1); }}
                itemLabel="schools"
                testIdPrefix="school-student-payments"
              />
              </>
            )}
          </div>
        )}
          </>
        )}
      </div>

      {/* Payment Update Modal */}
      {/* Custom Invoice Modal */}
      <CustomInvoiceModal
        open={showCustomInvoiceModal}
        onClose={() => setShowCustomInvoiceModal(false)}
        currentUser={user}
        initialMode={customInvoiceModalMode}
      />

      <Dialog open={!!showPaymentModal} onOpenChange={() => setShowPaymentModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-green-600" />
              Update Payment - {showPaymentModal?.school_name || showPaymentModal?.student_name}
            </DialogTitle>
          </DialogHeader>

          {showPaymentModal && (
            <div className="space-y-4">
              {/* Payment Info */}
              <div className="bg-slate-50 rounded-lg p-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Amount</p>
                    <p className="font-bold text-lg text-slate-800">₹{(showPaymentModal.amount || 0).toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Due Date</p>
                    <p className="font-medium text-slate-800">
                      {showPaymentModal.due_date 
                        ? safeDate(showPaymentModal.due_date)
                        : 'Not set'}
                    </p>
                  </div>
                  {showPaymentModal.tranche_info && (
                    <div className="col-span-2">
                      <p className="text-xs text-slate-500">Tranche Info</p>
                      <p className="text-sm text-slate-700">{showPaymentModal.tranche_info}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Status */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Payment Status *</label>
                <select
                  value={paymentUpdate.status}
                  onChange={(e) => setPaymentUpdate(prev => ({ ...prev, status: e.target.value }))}
                  className="w-full h-10 px-4 border border-slate-200 rounded-lg"
                  data-testid="payment-status-select"
                >
                  <option value="pending">Pending</option>
                  <option value="partial">Partial Payment</option>
                  <option value="paid">Paid</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                {['paid', 'partial'].includes(paymentUpdate.status) && activeTab === 'school' && (
                  <p className="text-xs text-green-700 mt-1.5 flex items-center gap-1">
                    <Mail className="w-3 h-3" />
                    A payment confirmation email will be sent automatically to school contacts.
                  </p>
                )}
              </div>

              {/* GST Type */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">GST Type</label>
                <select
                  value={paymentUpdate.gst_type}
                  onChange={(e) => setPaymentUpdate(prev => ({ ...prev, gst_type: e.target.value }))}
                  className="w-full h-10 px-4 border border-slate-200 rounded-lg"
                  data-testid="gst-type-select"
                >
                  <option value="">Select GST Type</option>
                  <option value="book_gst">Book GST</option>
                  <option value="inclusive">Inclusive GST</option>
                  <option value="exclusive">Exclusive GST</option>
                </select>
              </div>

              {/* Invoice overrides (per school, persistent) */}
              {activeTab === 'school' && (
                <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3 space-y-3" data-testid="invoice-overrides-block">
                  <div>
                    <h4 className="text-sm font-semibold text-amber-900">Invoice overrides for {showPaymentModal?.school_name || 'this school'}</h4>
                    <p className="text-[11px] text-amber-700">
                      Optional. When set, every future invoice for this school uses these instead of the
                      school's default. Leave any field blank to fall back to the school's default.
                    </p>
                  </div>

                  {/* Bill To */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Bill To</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        type="text"
                        placeholder={`Name (default: ${showPaymentModal?.school_name || 'school name'})`}
                        value={invoiceOverrides.invoice_bill_to.name}
                        onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_bill_to: { ...prev.invoice_bill_to, name: e.target.value } }))}
                        className="bg-white"
                        data-testid="bill-to-name-input"
                      />
                      <Input
                        type="text"
                        placeholder="GSTIN (optional)"
                        value={invoiceOverrides.invoice_bill_to.gstin}
                        onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_bill_to: { ...prev.invoice_bill_to, gstin: e.target.value } }))}
                        className="bg-white"
                        data-testid="bill-to-gstin-input"
                      />
                    </div>
                    <textarea
                      placeholder="Address (full billing address)"
                      value={invoiceOverrides.invoice_bill_to.address}
                      onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_bill_to: { ...prev.invoice_bill_to, address: e.target.value } }))}
                      rows={2}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white resize-none"
                      data-testid="bill-to-address-input"
                    />
                  </div>

                  {/* Ship To */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Ship To (delivery address)</p>
                    <Input
                      type="text"
                      placeholder={`Name (default: ${showPaymentModal?.school_name || 'school name'})`}
                      value={invoiceOverrides.invoice_ship_to.name}
                      onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_ship_to: { ...prev.invoice_ship_to, name: e.target.value } }))}
                      className="bg-white"
                      data-testid="ship-to-name-input"
                    />
                    <textarea
                      placeholder="Address (full delivery address)"
                      value={invoiceOverrides.invoice_ship_to.address}
                      onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_ship_to: { ...prev.invoice_ship_to, address: e.target.value } }))}
                      rows={2}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white resize-none"
                      data-testid="ship-to-address-input"
                    />
                  </div>

                  {/* Place of Supply */}
                  <div>
                    <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1">Place of Supply</p>
                    <div className="flex items-center gap-2">
                      <select
                        value={invoiceOverrides.invoice_place_of_supply}
                        onChange={(e) => setInvoiceOverrides(prev => ({ ...prev, invoice_place_of_supply: e.target.value }))}
                        className="flex-1 h-10 px-3 border border-slate-200 rounded-md bg-white text-sm"
                        data-testid="place-of-supply-select"
                      >
                        <option value="">— Use school's default state —</option>
                        <option value="Andhra Pradesh">Andhra Pradesh</option>
                        <option value="Arunachal Pradesh">Arunachal Pradesh</option>
                        <option value="Assam">Assam</option>
                        <option value="Bihar">Bihar</option>
                        <option value="Chhattisgarh">Chhattisgarh</option>
                        <option value="Delhi">Delhi</option>
                        <option value="Goa">Goa</option>
                        <option value="Gujarat">Gujarat</option>
                        <option value="Haryana">Haryana</option>
                        <option value="Himachal Pradesh">Himachal Pradesh</option>
                        <option value="Jharkhand">Jharkhand</option>
                        <option value="Karnataka">Karnataka</option>
                        <option value="Kerala">Kerala</option>
                        <option value="Madhya Pradesh">Madhya Pradesh</option>
                        <option value="Maharashtra">Maharashtra</option>
                        <option value="Manipur">Manipur</option>
                        <option value="Meghalaya">Meghalaya</option>
                        <option value="Mizoram">Mizoram</option>
                        <option value="Nagaland">Nagaland</option>
                        <option value="Odisha">Odisha</option>
                        <option value="Punjab">Punjab</option>
                        <option value="Rajasthan">Rajasthan</option>
                        <option value="Sikkim">Sikkim</option>
                        <option value="Tamil Nadu">Tamil Nadu</option>
                        <option value="Telangana">Telangana</option>
                        <option value="Tripura">Tripura</option>
                        <option value="Uttar Pradesh">Uttar Pradesh</option>
                        <option value="Uttarakhand">Uttarakhand</option>
                        <option value="West Bengal">West Bengal</option>
                        <option value="Jammu and Kashmir">Jammu and Kashmir</option>
                        <option value="Ladakh">Ladakh</option>
                        <option value="Chandigarh">Chandigarh</option>
                        <option value="Puducherry">Puducherry</option>
                        <option value="Andaman and Nicobar">Andaman and Nicobar</option>
                        <option value="Lakshadweep">Lakshadweep</option>
                        <option value="Dadra and Nagar Haveli">Dadra and Nagar Haveli</option>
                      </select>
                    </div>
                    {invoiceOverrides.invoice_place_of_supply && invoiceOverrides.invoice_place_of_supply.toLowerCase() !== 'maharashtra' && (
                      <p className="text-[11px] text-purple-700 mt-1 font-medium">
                        → Inter-state · IGST 18% will apply on this invoice.
                      </p>
                    )}
                    {invoiceOverrides.invoice_place_of_supply.toLowerCase() === 'maharashtra' && (
                      <p className="text-[11px] text-emerald-700 mt-1 font-medium">
                        → Intra-state · CGST 9% + SGST 9% will apply on this invoice.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Payment Date */}
              {(paymentUpdate.status === 'paid' || paymentUpdate.status === 'partial') && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Payment Date</label>
                  <Input
                    type="date"
                    value={paymentUpdate.payment_date}
                    onChange={(e) => setPaymentUpdate(prev => ({ ...prev, payment_date: e.target.value }))}
                  />
                </div>
              )}

              {/* Partial Payment Amount */}
              {paymentUpdate.status === 'partial' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Amount Received <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">₹</span>
                    <Input
                      type="number"
                      placeholder="Enter amount received"
                      value={paymentUpdate.paid_amount || ''}
                      onChange={(e) => setPaymentUpdate(prev => ({ ...prev, paid_amount: parseFloat(e.target.value) || 0 }))}
                      className="pl-8"
                      data-testid="partial-amount-input"
                    />
                  </div>
                  {showPaymentModal?.amount && (
                    <p className="text-xs text-slate-500 mt-1">
                      Total Amount: ₹{showPaymentModal.amount.toLocaleString()} | 
                      Remaining: ₹{Math.max(0, (showPaymentModal.amount - (paymentUpdate.paid_amount || 0))).toLocaleString()}
                    </p>
                  )}
                </div>
              )}

              {/* Transaction ID */}
              {(paymentUpdate.status === 'paid' || paymentUpdate.status === 'partial') && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Transaction ID / Reference</label>
                  <Input
                    placeholder="Enter transaction reference"
                    value={paymentUpdate.transaction_id}
                    onChange={(e) => setPaymentUpdate(prev => ({ ...prev, transaction_id: e.target.value }))}
                  />
                </div>
              )}

              {/* Invoice Section */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Invoice</label>

                {/* System-generated invoice (if saved) */}
                {invoiceSentMap[showPaymentModal?.id]?.saved && (
                  <div className="mb-2 p-3 bg-indigo-50 rounded-lg border border-indigo-100 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                      <div>
                        <p className="text-sm font-medium text-indigo-700">
                          System Invoice #{invoiceSentMap[showPaymentModal.id].invoice_no}
                        </p>
                        {invoiceSentMap[showPaymentModal.id]?.sent_at && (
                          <p className="text-xs text-indigo-500">
                            Emailed {format(new Date(invoiceSentMap[showPaymentModal.id].sent_at), 'MMM d, h:mm a')}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleGenerateInvoice(showPaymentModal)}
                      disabled={generatingInvoice === showPaymentModal?.id}
                      className="text-xs border-indigo-200 text-indigo-600 hover:bg-indigo-50"
                    >
                      <Download className="w-3.5 h-3.5 mr-1" />
                      {generatingInvoice === showPaymentModal?.id ? 'Downloading...' : 'Download'}
                    </Button>
                  </div>
                )}

                {/* Manual invoice upload */}
                {paymentUpdate.invoice_url ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-green-600 flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4" /> Invoice uploaded
                    </span>
                    <button
                      type="button"
                      onClick={() => openFileInline(paymentUpdate.invoice_url, 'Invoice')}
                      className="text-xs text-blue-600 underline"
                    >
                      View
                    </button>
                    <button 
                      onClick={() => setPaymentUpdate(prev => ({ ...prev, invoice_url: '', clear_invoice: true }))}
                      className="text-xs text-red-600 underline"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      onChange={(e) => handleFileUpload(e.target.files[0], 'invoice')}
                      className="text-sm"
                      disabled={uploadingInvoice}
                    />
                    {uploadingInvoice && (
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                    )}
                  </div>
                )}
              </div>

              {/* Receipt Upload */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Payment Receipt</label>
                {paymentUpdate.receipt_url ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-green-600 flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4" /> Receipt uploaded
                    </span>
                    <button
                      type="button"
                      onClick={() => openFileInline(paymentUpdate.receipt_url, 'Receipt')}
                      className="text-xs text-blue-600 underline"
                    >
                      View
                    </button>
                    <button 
                      onClick={() => setPaymentUpdate(prev => ({ ...prev, receipt_url: '', clear_receipt: true }))}
                      className="text-xs text-red-600 underline"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      onChange={(e) => handleFileUpload(e.target.files[0], 'receipt')}
                      className="text-sm"
                      disabled={uploadingReceipt}
                    />
                    {uploadingReceipt && (
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-green-600"></div>
                    )}
                  </div>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Notes</label>
                <Textarea
                  placeholder="Add any notes about this payment..."
                  value={paymentUpdate.notes}
                  onChange={(e) => setPaymentUpdate(prev => ({ ...prev, notes: e.target.value }))}
                  className="min-h-[80px]"
                />
              </div>

              {/* Payment Link (for student payments with online mode) */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Payment Link</label>
                <Input
                  type="url"
                  placeholder="https://payment-gateway.com/pay/..."
                  value={paymentUpdate.payment_link}
                  onChange={(e) => setPaymentUpdate(prev => ({ ...prev, payment_link: e.target.value }))}
                />
                <p className="text-xs text-slate-500 mt-1">Optional: Add online payment link for parents</p>
              </div>

              {/* Actions */}
              <div className="flex gap-3 pt-4 border-t">
                <Button variant="outline" onClick={() => setShowPaymentModal(null)} className="flex-1">
                  Cancel
                </Button>
                <Button 
                  onClick={handleUpdatePayment} 
                  className="flex-1 bg-green-600 hover:bg-green-700"
                  disabled={uploadingInvoice || uploadingReceipt}
                  data-testid="save-payment-btn"
                >
                  <CheckCircle2 className="w-4 h-4 mr-1" />
                  {uploadingInvoice || uploadingReceipt ? 'Uploading...' : 'Save Payment'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* School Details Modal */}
      <Dialog open={!!showSchoolDetails} onOpenChange={() => setShowSchoolDetails(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-blue-600" />
              School Conversion Details - {showSchoolDetails?.school_name}
            </DialogTitle>
          </DialogHeader>

          {loadingSchoolDetails ? (
            <LoadingSpinner text="Loading school details..." size="sm" />
          ) : showSchoolDetails && (
            <div className="space-y-6">
              {/* Basic School Info */}
              <div className="bg-slate-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-slate-700 mb-3">School Information</h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">School Name</p>
                    <p className="font-medium">{showSchoolDetails.school_name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Contact Person</p>
                    <p className="font-medium">{showSchoolDetails.contact_name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Phone</p>
                    <p className="font-medium">{showSchoolDetails.phone}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Email</p>
                    <p className="font-medium">{showSchoolDetails.email || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Location</p>
                    <p className="font-medium">{showSchoolDetails.city || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Board</p>
                    <p className="font-medium">{showSchoolDetails.board || '-'}</p>
                  </div>
                </div>
              </div>

              {/* Onboarding Data */}
              {showSchoolDetails.onboarding_data && (
                <>
                  {/* Contract Details */}
                  <div className="bg-blue-50 rounded-lg p-4">
                    <h4 className="text-sm font-semibold text-blue-700 mb-3">Contract Details</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Total Students</p>
                        <p className="font-bold text-lg">{showSchoolDetails.onboarding_data.total_students || 0}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Total Amount</p>
                        <p className="font-bold text-lg text-green-600">
                          ₹{Number(showSchoolDetails.onboarding_data.total_amount || 0).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Contract Start</p>
                        <p className="font-medium">
                          {safeDate(showSchoolDetails.onboarding_data.contract_start)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Contract End</p>
                        <p className="font-medium">
                          {safeDate(showSchoolDetails.onboarding_data.contract_end)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Model</p>
                        <p className="font-medium capitalize">{showSchoolDetails.onboarding_data.model || '-'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Payment Mode</p>
                        <p className="font-medium capitalize">
                          {showSchoolDetails.onboarding_data.payment_mode?.replace(/_/g, ' ') || '-'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* MOU Document */}
                  {getSchoolMouCandidates(showSchoolDetails).length > 0 && (() => {
                    const mouCandidates = getSchoolMouCandidates(showSchoolDetails);
                    const mouTitle = `MOU_${showSchoolDetails.school_name?.replace(/\s+/g, '_') || 'School'}`;
                    return (
                      <div className="bg-amber-50 rounded-lg p-4">
                        <h4 className="text-sm font-semibold text-amber-700 mb-3 flex items-center gap-2">
                          <FileText className="w-4 h-4" />
                          MOU Document
                        </h4>
                        <div className="flex items-center gap-3 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openFileInline(mouCandidates, mouTitle)}
                            className="inline-flex items-center gap-2 px-4 py-2 bg-white text-amber-800 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors text-sm font-medium"
                          >
                            <Eye className="w-4 h-4" />
                            View MOU
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadFile(mouCandidates, mouTitle)}
                            className="inline-flex items-center gap-2 px-4 py-2 bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200 transition-colors text-sm font-medium"
                          >
                            <Download className="w-4 h-4" />
                            Download MOU
                          </button>
                          {showSchoolDetails.onboarding_workflow?.steps?.mou_signing?.completed && (
                            <span className="text-xs text-green-600 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              Signed
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Accounts Coordinator - Highlighted */}
                  {(() => {
                    const accountsCoordinator = showSchoolDetails.onboarding_data?.school_contacts?.find(
                      c => c.role === 'accounts_coordinator' || c.role === 'accountant' || c.role?.toLowerCase().includes('account')
                    );
                    if (!accountsCoordinator) return null;
                    return (
                      <div className="bg-cyan-50 rounded-lg p-4 border-2 border-cyan-200">
                        <h4 className="text-sm font-semibold text-cyan-700 mb-3 flex items-center gap-2">
                          <DollarSign className="w-4 h-4" />
                          Accounts Coordinator
                        </h4>
                        <div className="flex items-center gap-4 bg-white rounded-lg p-3">
                          <div className="w-10 h-10 rounded-full bg-cyan-100 flex items-center justify-center">
                            <User className="w-5 h-5 text-cyan-600" />
                          </div>
                          <div className="flex-1">
                            <p className="font-semibold text-slate-800">{accountsCoordinator.name}</p>
                            <div className="flex items-center gap-4 mt-1">
                              {accountsCoordinator.phone && (
                                <a href={`tel:${accountsCoordinator.phone}`} className="text-sm text-cyan-600 flex items-center gap-1 hover:underline">
                                  <Phone className="w-3 h-3" />
                                  {accountsCoordinator.phone}
                                </a>
                              )}
                              {accountsCoordinator.email && (
                                <a href={`mailto:${accountsCoordinator.email}`} className="text-sm text-cyan-600 flex items-center gap-1 hover:underline">
                                  <Mail className="w-3 h-3" />
                                  {accountsCoordinator.email}
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Grade-wise Pricing */}
                  {showSchoolDetails.onboarding_data.grade_pricing?.length > 0 && (
                    <div className="bg-purple-50 rounded-lg p-4">
                      <h4 className="text-sm font-semibold text-purple-700 mb-3">Grade-wise Pricing</h4>
                      <div className="space-y-2">
                        {showSchoolDetails.onboarding_data.grade_pricing.map((g, idx) => (
                          <div key={idx} className="flex items-center justify-between bg-white rounded-lg p-3">
                            <span className="font-medium">Grade {g.grade}</span>
                            <span className="text-slate-600">{g.students} students</span>
                            <span className="text-green-600">₹{g.price_per_student}/student</span>
                            <span className="font-bold">₹{((g.students || 0) * (g.price_per_student || 0)).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* School Contacts */}
                  {showSchoolDetails.onboarding_data.school_contacts?.length > 0 && (
                    <div className="bg-green-50 rounded-lg p-4">
                      <h4 className="text-sm font-semibold text-green-700 mb-3">School Team Contacts</h4>
                      <div className="space-y-2">
                        {showSchoolDetails.onboarding_data.school_contacts.map((c, idx) => (
                          <div key={idx} className="flex items-center gap-4 bg-white rounded-lg p-3">
                            <div className="flex-1">
                              <p className="font-medium">{c.name}</p>
                              <p className="text-sm text-slate-500 capitalize">{c.role?.replace(/_/g, ' ')}</p>
                            </div>
                            <p className="text-sm">{c.phone}</p>
                            {c.email && <p className="text-sm text-slate-500">{c.email}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Payment Tranches */}
                  {(() => {
                    const tranches = showSchoolDetails.onboarding_data?.payment_tranches || [];
                    const openManage = () => setManageTranchesModal({
                      school_id: showSchoolDetails.id,
                      school_name: showSchoolDetails.school_name,
                      payment_mode: showSchoolDetails.onboarding_data?.payment_mode || 'from_school',
                      gst_type: showSchoolDetails.onboarding_data?.gst_type || '',
                      tranches: tranches.map(t => ({
                        amount: t.amount || '',
                        percentage: t.percentage || '',
                        date: t.date || '',
                        notes: t.notes || '',
                        gst_type: t.gst_type || '',
                        status: t.status || '',
                        payment_mode: t.payment_mode || '',
                      })),
                    });
                    return (
                      <div className="bg-yellow-50 rounded-lg p-4">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="text-sm font-semibold text-yellow-700">Payment Tranches</h4>
                          <Button
                            variant="outline"
                            size="sm"
                            data-testid="open-manage-tranches"
                            onClick={openManage}
                            className="text-yellow-700 border-yellow-300 hover:bg-yellow-100"
                          >
                            <Edit3 className="w-3.5 h-3.5 mr-1" /> Manage Tranches
                          </Button>
                        </div>
                        {tranches.length === 0 ? (
                          <div className="text-center text-sm text-yellow-700/80 py-3">
                            No tranches yet — click <span className="font-semibold">Manage Tranches</span> to add the first one.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {tranches.map((t, idx) => (
                              <div key={idx} className="flex items-center justify-between bg-white rounded-lg p-3">
                                <span className="font-medium">Tranche {idx + 1}</span>
                                {t.percentage && <span className="text-slate-600">{t.percentage}%</span>}
                                <span className="font-bold">₹{Number(t.amount || 0).toLocaleString()}</span>
                                <span className="text-sm text-slate-500">
                                  {safeDate(t.date)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* MOU Document */}
                  {getSchoolMouCandidates(showSchoolDetails).length > 0 && (() => {
                    const mouCandidates = getSchoolMouCandidates(showSchoolDetails);
                    const mouTitle = `MOU_${showSchoolDetails.school_name?.replace(/\s+/g, '_') || 'School'}`;
                    return (
                      <div className="border-t pt-4">
                        <p className="text-sm font-medium text-slate-700 mb-2">MOU Document</p>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openFileInline(mouCandidates, mouTitle)}
                            className="text-blue-600 hover:underline flex items-center gap-1"
                          >
                            <FileText className="w-4 h-4" />
                            View MOU
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadFile(mouCandidates, `${mouTitle}.pdf`)}
                            className="text-green-600 hover:underline flex items-center gap-1"
                          >
                            <Download className="w-4 h-4" />
                            Download
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}

              {!showSchoolDetails.onboarding_data && (
                <div className="text-center py-8 text-slate-500">
                  <p>No conversion details available for this school.</p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* View Payment Modal (for Student Payments) */}
      <Dialog open={!!showViewModal} onOpenChange={() => setShowViewModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Eye className="w-5 h-5 text-blue-600" />
              Payment Details
            </DialogTitle>
          </DialogHeader>

          {showViewModal && (
            <div className="space-y-4">
              {/* Student Info */}
              <div className="bg-slate-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-slate-700 mb-3">Student Information</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Student Name</p>
                    <p className="font-medium text-slate-800">{showViewModal.student_name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Parent/Guardian</p>
                    <p className="font-medium text-slate-800">{showViewModal.parent_name || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Phone</p>
                    <p className="font-medium text-slate-800">{showViewModal.phone || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Email</p>
                    <p className="font-medium text-slate-800">{showViewModal.email || '-'}</p>
                  </div>
                  {showViewModal.batch_name && (
                    <div className="col-span-2">
                      <p className="text-xs text-slate-500">Batch</p>
                      <p className="font-medium text-slate-800">{showViewModal.batch_name}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Details */}
              <div className="bg-green-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-green-700 mb-3">Payment Details</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Amount</p>
                    <p className="font-bold text-lg text-green-600">₹{(showViewModal.amount || 0).toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Status</p>
                    {getStatusBadge(showViewModal)}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Payment From</p>
                    <div className="flex items-center gap-2 mt-1">
                      {showViewModal.payment_from === 'school' ? (
                        <Building2 className="w-4 h-4 text-orange-500" />
                      ) : (
                        <User className="w-4 h-4 text-blue-500" />
                      )}
                      <span className="font-medium capitalize">{showViewModal.payment_from || 'Individual'}</span>
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Payment Mode</p>
                    <div className="flex items-center gap-2 mt-1">
                      {showViewModal.payment_mode === 'online' ? (
                        <CreditCard className="w-4 h-4 text-green-500" />
                      ) : showViewModal.payment_mode === 'cash' ? (
                        <BanknoteIcon className="w-4 h-4 text-amber-500" />
                      ) : (
                        <Wallet className="w-4 h-4 text-slate-400" />
                      )}
                      <span className="font-medium capitalize">{showViewModal.payment_mode || showViewModal.payment_method || 'N/A'}</span>
                    </div>
                  </div>
                  {showViewModal.transaction_id && (
                    <div className="col-span-2">
                      <p className="text-xs text-slate-500">Transaction ID</p>
                      <p className="font-mono text-sm text-slate-700 bg-white px-2 py-1 rounded">{showViewModal.transaction_id}</p>
                    </div>
                  )}
                  {showViewModal.due_date && (
                    <div>
                      <p className="text-xs text-slate-500">Due Date</p>
                      <p className="font-medium">{safeDate(showViewModal.due_date)}</p>
                    </div>
                  )}
                  {showViewModal.payment_date && (
                    <div>
                      <p className="text-xs text-slate-500">Payment Date</p>
                      <p className="font-medium text-green-700">{safeDate(showViewModal.payment_date)}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* GST Info */}
              {showViewModal.gst_type && getGstLabel(showViewModal.gst_type) && (
                <div className="bg-blue-50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-blue-700 mb-3">GST Information</h4>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">GST Type</p>
                      <span className={`mt-1 inline-block text-xs px-2 py-0.5 rounded-full font-medium ${getGstColorClass(showViewModal.gst_type)}`}>
                        {getGstLabel(showViewModal.gst_type)}
                      </span>
                    </div>
                    {showViewModal.gst_amount > 0 && (
                      <div>
                        <p className="text-xs text-slate-500">GST Amount</p>
                        <p className="font-medium">₹{(showViewModal.gst_amount || 0).toLocaleString()}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Notes */}
              {showViewModal.notes && (
                <div className="bg-amber-50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-amber-700 mb-2">Notes</h4>
                  <p className="text-sm text-slate-700">{showViewModal.notes}</p>
                </div>
              )}

              {/* Documents */}
              {(showViewModal.invoice_url || showViewModal.receipt_url) && (
                <div className="border-t pt-4">
                  <p className="text-sm font-medium text-slate-700 mb-3">Documents</p>
                  <div className="flex items-center gap-3">
                    {showViewModal.invoice_url && (
                      <button 
                        onClick={() => downloadFile(showViewModal.invoice_url, `Invoice_${showViewModal.student_name?.replace(/\s+/g, '_') || 'Student'}`)}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 transition-colors text-sm font-medium"
                      >
                        <FileText className="w-4 h-4" />
                        Download Invoice
                      </button>
                    )}
                    {showViewModal.receipt_url && (
                      <button 
                        onClick={() => downloadFile(showViewModal.receipt_url, `Receipt_${showViewModal.student_name?.replace(/\s+/g, '_') || 'Student'}`)}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-green-50 text-green-700 rounded-lg hover:bg-green-100 transition-colors text-sm font-medium"
                      >
                        <Receipt className="w-4 h-4" />
                        Download Receipt
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Close button */}
              <div className="flex justify-end pt-4 border-t">
                <Button variant="outline" onClick={() => setShowViewModal(null)}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Send Invoice Email Confirmation Modal */}
      <Dialog open={!!sendEmailModal} onOpenChange={() => setSendEmailModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-teal-700">
              <Mail className="w-5 h-5" />
              Send Invoice Email
            </DialogTitle>
          </DialogHeader>
          {sendEmailModal && (() => {
            const { payment, group } = sendEmailModal;
            const emailType = getEmailType(payment);
            const emailTypeLabel = emailType === 'overdue' ? 'Overdue Notice' : emailType === 'confirmation' ? 'Payment Confirmation' : 'Invoice';
            const emailTypeBadge = emailType === 'overdue'
              ? 'bg-red-100 text-red-700 border-red-200'
              : emailType === 'confirmation'
              ? 'bg-green-100 text-green-700 border-green-200'
              : 'bg-blue-100 text-blue-700 border-blue-200';
            return (
              <div className="space-y-4">
                <div className="bg-slate-50 rounded-lg p-4 border border-slate-200 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500">School</span>
                    <span className="font-semibold text-slate-800">{group?.school_name || payment.school_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Tranche</span>
                    <span className="font-medium">{payment.tranche_info || `Tranche ${(payment.tranche_index || 0) + 1}`}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Amount</span>
                    <span className="font-semibold">₹{(payment.amount || 0).toLocaleString()}</span>
                  </div>
                  {payment.due_date && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Due Date</span>
                      <span className={isPast(parseISO(payment.due_date)) && payment.status !== 'paid' ? 'text-red-600 font-medium' : ''}>
                        {safeDate(payment.due_date)}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-lg border border-blue-100">
                  <Mail className="w-4 h-4 text-blue-600 flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-700">
                      Email type: <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold border ${emailTypeBadge}`}>{emailTypeLabel}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Invoice PDF will be generated &amp; attached. Sent to Accounts &amp; Principal contacts.
                    </p>
                    {invoiceSentMap[payment.id]?.saved && !invoiceSentMap[payment.id]?.sent_at && (
                      <p className="text-xs text-indigo-700 mt-1 font-medium flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Invoice already generated — same PDF will be sent.
                      </p>
                    )}
                    {invoiceSentMap[payment.id]?.sent_at && (
                      <p className="text-xs text-green-700 mt-1 font-medium">Previously sent — this will resend the same invoice.</p>
                    )}
                  </div>
                </div>
                <div className="flex gap-3 pt-1">
                  <Button variant="outline" onClick={() => setSendEmailModal(null)} className="flex-1">
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSendInvoiceEmail}
                    disabled={sendingEmail === payment.id}
                    className="flex-1 bg-teal-600 hover:bg-teal-700 text-white"
                    data-testid="confirm-send-invoice-email"
                  >
                    <Mail className="w-4 h-4 mr-1" />
                    {sendingEmail === payment.id ? 'Sending...' : 'Send Email'}
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>


      {/* School Payment Comment Modal */}
      <Dialog open={!!commentModal} onOpenChange={() => { if (!savingComment) { setCommentModal(null); setCommentDraft(''); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <MessageSquare className="w-5 h-5 text-amber-600" />
              Payment Comment
            </DialogTitle>
          </DialogHeader>
          {commentModal?.payment && (
            <div className="space-y-4">
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
                <p className="text-xs text-slate-500">School</p>
                <p className="text-sm font-medium text-slate-900">{commentModal.payment.school_name || '—'}</p>
                <div className="grid grid-cols-2 gap-3 mt-2 text-xs">
                  <div>
                    <span className="text-slate-500">Tranche:</span> <span className="font-medium text-slate-700">{commentModal.payment.tranche_info || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Amount:</span> <span className="font-medium text-slate-700">₹{(commentModal.payment.amount || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Comment</label>
                <Textarea
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder="e.g. School agreed to split into 2 tranches over email — see thread #3421. Follow up after Diwali."
                  rows={5}
                  maxLength={2000}
                  className="resize-none"
                  data-testid="payment-comment-textarea"
                />
                <div className="flex items-center justify-between mt-1">
                  <p className="text-xs text-slate-500">Visible to admins only. Not sent to the school.</p>
                  <p className="text-xs text-slate-400">{commentDraft.length}/2000</p>
                </div>
              </div>

              {commentModal.payment.admin_comment_updated_at && (
                <div className="text-xs text-slate-500 bg-blue-50 border border-blue-100 rounded p-2">
                  Last updated {new Date(commentModal.payment.admin_comment_updated_at).toLocaleString('en-IN')}
                  {commentModal.payment.admin_comment_updated_by ? ` by ${commentModal.payment.admin_comment_updated_by}` : ''}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <Button variant="outline" onClick={() => { setCommentModal(null); setCommentDraft(''); }} className="flex-1" disabled={savingComment}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSaveComment}
                  disabled={savingComment}
                  className="flex-1 bg-[#1E3A5F] hover:bg-[#15294a] text-white"
                  data-testid="save-payment-comment-btn"
                >
                  {savingComment ? 'Saving…' : (commentModal.payment.admin_comment ? 'Update Comment' : 'Save Comment')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Modal */}
      <Dialog open={!!deleteConfirm} onOpenChange={() => setDeleteConfirm(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="w-5 h-5" />
              Delete Payment Record
            </DialogTitle>
          </DialogHeader>

          {deleteConfirm && (
            <div className="space-y-4">
              <div className="bg-red-50 rounded-lg p-4 border border-red-100">
                <p className="text-sm text-red-800">
                  Are you sure you want to delete this payment record?
                </p>
                <div className="mt-3 space-y-1 text-sm">
                  <p><span className="text-slate-500">Student:</span> <span className="font-medium">{deleteConfirm.student_name}</span></p>
                  <p><span className="text-slate-500">Amount:</span> <span className="font-medium">₹{(deleteConfirm.amount || 0).toLocaleString()}</span></p>
                  <p><span className="text-slate-500">Status:</span> <span className="font-medium capitalize">{deleteConfirm.status || 'pending'}</span></p>
                </div>
              </div>
              <p className="text-xs text-slate-500">
                This action cannot be undone. The payment record will be permanently removed.
              </p>
              <div className="flex gap-3 pt-2">
                <Button variant="outline" onClick={() => setDeleteConfirm(null)} className="flex-1">
                  Cancel
                </Button>
                <Button 
                  onClick={() => handleDeletePayment(deleteConfirm)} 
                  className="flex-1 bg-red-600 hover:bg-red-700 text-white"
                  data-testid="confirm-delete-btn"
                >
                  <Trash2 className="w-4 h-4 mr-1" />
                  Delete
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Student Details Modal */}
      <Dialog open={!!showStudentDetails} onOpenChange={() => setShowStudentDetails(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-blue-600" />
              Student Payment Details - {showStudentDetails?.student_name}
            </DialogTitle>
          </DialogHeader>

          {showStudentDetails && (
            <div className="space-y-4">
              {/* Student Info */}
              <div className="bg-slate-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-slate-700 mb-3">Student Information</h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Student Name</p>
                    <p className="font-medium">{showStudentDetails.student_name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Parent/Guardian</p>
                    <p className="font-medium">{showStudentDetails.parent_name || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Phone</p>
                    <p className="font-medium">{showStudentDetails.phone}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Email</p>
                    <p className="font-medium">{showStudentDetails.email || '-'}</p>
                  </div>
                </div>
              </div>

              {/* Conversion Details */}
              {showStudentDetails.conversion_details && (
                <div className="bg-blue-50 rounded-lg p-4">
                  <h4 className="text-sm font-semibold text-blue-700 mb-3">Enrollment Details</h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-slate-500">Program/Skill</p>
                      <p className="font-medium">{showStudentDetails.conversion_details.skill || '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Age Group</p>
                      <p className="font-medium">{showStudentDetails.conversion_details.age_group || '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Learning Mode</p>
                      <p className="font-medium capitalize">{showStudentDetails.conversion_details.learning_mode?.replace(/_/g, ' ') || '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Center</p>
                      <p className="font-medium">{showStudentDetails.conversion_details.center || '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">City</p>
                      <p className="font-medium">{showStudentDetails.conversion_details.city || '-'}</p>
                    </div>
                    {showStudentDetails.conversion_details.demo_date && (
                      <div>
                        <p className="text-xs text-slate-500">Demo Date</p>
                        <p className="font-medium">{showStudentDetails.conversion_details.demo_date}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Payment Info */}
              <div className="bg-green-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-green-700 mb-3">Payment Details</h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Amount</p>
                    <p className="font-bold text-lg text-green-600">₹{(showStudentDetails.amount || 0).toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Status</p>
                    {getStatusBadge(showStudentDetails)}
                  </div>
                  {showStudentDetails.due_date && (
                    <div>
                      <p className="text-xs text-slate-500">Due Date</p>
                      <p className="font-medium">{safeDate(showStudentDetails.due_date)}</p>
                    </div>
                  )}
                  {showStudentDetails.payment_date && (
                    <div>
                      <p className="text-xs text-slate-500">Payment Date</p>
                      <p className="font-medium">{safeDate(showStudentDetails.payment_date)}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Documents */}
              {(showStudentDetails.invoice_url || showStudentDetails.receipt_url) && (
                <div className="border-t pt-4">
                  <p className="text-sm font-medium text-slate-700 mb-2">Documents</p>
                  <div className="flex items-center gap-4">
                    {showStudentDetails.invoice_url && (
                      <button 
                        onClick={() => downloadFile(showStudentDetails.invoice_url, `Invoice_${showStudentDetails.student_name?.replace(/\s+/g, '_') || 'Student'}`)}
                        className="text-blue-600 hover:underline flex items-center gap-1 text-sm"
                      >
                        <Download className="w-4 h-4" />
                        Download Invoice
                      </button>
                    )}
                    {showStudentDetails.receipt_url && (
                      <button 
                        onClick={() => downloadFile(showStudentDetails.receipt_url, `Receipt_${showStudentDetails.student_name?.replace(/\s+/g, '_') || 'Student'}`)}
                        className="text-green-600 hover:underline flex items-center gap-1 text-sm"
                      >
                        <Download className="w-4 h-4" />
                        Download Receipt
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Sync Report Modal */}
      <Dialog open={showSyncReport} onOpenChange={setShowSyncReport}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-indigo-600" />
              Payment Status Report
            </DialogTitle>
          </DialogHeader>
          {syncReport && (
            <div className="space-y-6 text-sm">
              {/* Summary if available */}
              {syncReport.summary && (
                <div className="bg-indigo-50 rounded-lg p-4">
                  <h4 className="font-semibold text-indigo-800 mb-3">Sync Summary</h4>
                  <div className="grid grid-cols-3 gap-4">
                    <div className="bg-white rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-slate-800">{syncReport.summary.total_checked}</p>
                      <p className="text-xs text-slate-500">Checked</p>
                    </div>
                    <div className="bg-white rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-green-600">{syncReport.summary.total_updated}</p>
                      <p className="text-xs text-slate-500">Updated</p>
                    </div>
                    <div className="bg-white rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-red-600">{syncReport.summary.total_errors}</p>
                      <p className="text-xs text-slate-500">Errors</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Status Report */}
              {syncReport.student_payments && (
                <div className="border rounded-lg p-4">
                  <h4 className="font-semibold text-blue-800 mb-3 flex items-center gap-2">
                    <GraduationCap className="w-4 h-4" />
                    Student Payments
                    <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                      {syncReport.student_payments.total} total
                    </span>
                  </h4>
                  <div className="grid grid-cols-4 gap-2 mb-3">
                    {Object.entries(syncReport.student_payments.by_status || {}).map(([status, count]) => (
                      <div key={status} className={`rounded-lg p-2 text-center ${
                        status === 'PAID' ? 'bg-green-100 text-green-800' :
                        status === 'PENDING' || status === 'ACTIVE' ? 'bg-amber-100 text-amber-800' :
                        'bg-slate-100 text-slate-800'
                      }`}>
                        <p className="font-bold">{count}</p>
                        <p className="text-xs">{status}</p>
                      </div>
                    ))}
                  </div>
                  {syncReport.student_payments.pending_list?.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs text-slate-500 mb-2">Pending Payments ({syncReport.student_payments.pending_list.length}):</p>
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {syncReport.student_payments.pending_list.map((p, i) => (
                          <div key={i} className="flex items-center justify-between bg-amber-50 rounded px-3 py-2">
                            <div>
                              <span className="font-medium">{p.student_name}</span>
                              <span className="text-xs text-slate-500 ml-2">₹{p.amount?.toLocaleString()}</span>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                handleSyncPayment(p.order_id);
                                setShowSyncReport(false);
                              }}
                              className="text-indigo-600 hover:bg-indigo-100"
                            >
                              <RefreshCw className="w-3 h-3 mr-1" />
                              Sync
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {syncReport.school_payments && (
                <div className="border rounded-lg p-4">
                  <h4 className="font-semibold text-green-800 mb-3 flex items-center gap-2">
                    <Building2 className="w-4 h-4" />
                    School Student Payments
                    <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">
                      {syncReport.school_payments.total} total
                    </span>
                  </h4>
                  <div className="grid grid-cols-4 gap-2 mb-3">
                    {Object.entries(syncReport.school_payments.by_status || {}).map(([status, count]) => (
                      <div key={status} className={`rounded-lg p-2 text-center ${
                        status === 'PAID' ? 'bg-green-100 text-green-800' :
                        status === 'PENDING' || status === 'ACTIVE' ? 'bg-amber-100 text-amber-800' :
                        'bg-slate-100 text-slate-800'
                      }`}>
                        <p className="font-bold">{count}</p>
                        <p className="text-xs">{status}</p>
                      </div>
                    ))}
                  </div>
                  {syncReport.school_payments.pending_list?.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs text-slate-500 mb-2">Pending Payments ({syncReport.school_payments.pending_list.length}):</p>
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {syncReport.school_payments.pending_list.map((p, i) => (
                          <div key={i} className="flex items-center justify-between bg-amber-50 rounded px-3 py-2">
                            <div>
                              <span className="font-medium">{p.student_name}</span>
                              <span className="text-xs text-slate-500 ml-2">₹{p.amount?.toLocaleString()}</span>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                handleSyncPayment(p.order_id);
                                setShowSyncReport(false);
                              }}
                              className="text-indigo-600 hover:bg-indigo-100"
                            >
                              <RefreshCw className="w-3 h-3 mr-1" />
                              Sync
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Sync Results Details */}
              {syncReport.results && (
                <div className="space-y-4">
                  {syncReport.results.student_payments?.details?.length > 0 && (
                    <div className="border rounded-lg p-4">
                      <h4 className="font-semibold text-green-800 mb-2">Updated Student Payments</h4>
                      <div className="space-y-2">
                        {syncReport.results.student_payments.details.map((d, i) => (
                          <div key={i} className="flex items-center justify-between bg-green-50 rounded px-3 py-2 text-sm">
                            <span className="font-medium">{d.student_name}</span>
                            <span className="text-slate-600">{d.old_status} → <span className="text-green-700 font-semibold">{d.new_status}</span></span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {syncReport.results.school_payments?.details?.length > 0 && (
                    <div className="border rounded-lg p-4">
                      <h4 className="font-semibold text-green-800 mb-2">Updated School Payments</h4>
                      <div className="space-y-2">
                        {syncReport.results.school_payments.details.map((d, i) => (
                          <div key={i} className="flex items-center justify-between bg-green-50 rounded px-3 py-2 text-sm">
                            <span className="font-medium">{d.student_name}</span>
                            <span className="text-slate-600">{d.old_status} → <span className="text-green-700 font-semibold">{d.new_status}</span></span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Manage Tranches Modal — Full CRUD for a school's payment tranches */}
      <Dialog open={!!manageTranchesModal} onOpenChange={(open) => !open && setManageTranchesModal(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="manage-tranches-modal">
          {manageTranchesModal && (
            <>
              <DialogHeader>
                <DialogTitle>Manage Payment Tranches · {manageTranchesModal.school_name}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-2">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">School Payment Mode</label>
                    <select
                      value={manageTranchesModal.payment_mode}
                      onChange={(e) => setManageTranchesModal({ ...manageTranchesModal, payment_mode: e.target.value })}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                      data-testid="tranches-payment-mode"
                    >
                      <option value="from_school">From School</option>
                      <option value="from_student">From Student</option>
                      <option value="from_distributor">From Distributor</option>
                      <option value="online">Online (No tranches)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">School GST Type (default)</label>
                    <select
                      value={manageTranchesModal.gst_type}
                      onChange={(e) => setManageTranchesModal({ ...manageTranchesModal, gst_type: e.target.value })}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                      data-testid="tranches-gst-type"
                    >
                      <option value="">-- Not set --</option>
                      <option value="exclusive_18">Exclusive 18% GST</option>
                      <option value="inclusive_18">Inclusive 18% GST</option>
                      <option value="none">No GST</option>
                    </select>
                  </div>
                </div>

                <div className="border rounded-lg overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2 grid grid-cols-12 gap-2 text-xs font-semibold text-slate-600">
                    <div className="col-span-1">#</div>
                    <div className="col-span-2">Amount (₹)</div>
                    <div className="col-span-1">%</div>
                    <div className="col-span-2">Due Date</div>
                    <div className="col-span-2">GST</div>
                    <div className="col-span-1">Status</div>
                    <div className="col-span-2">Notes</div>
                    <div className="col-span-1 text-right">Actions</div>
                  </div>
                  {manageTranchesModal.tranches.length === 0 && (
                    <div className="p-4 text-center text-sm text-slate-500">No tranches — click "Add Tranche" below.</div>
                  )}
                  {manageTranchesModal.tranches.map((t, idx) => (
                    <div key={idx} className="px-4 py-2 grid grid-cols-12 gap-2 items-center border-t border-slate-100">
                      <div className="col-span-1 text-sm font-semibold text-slate-700">{idx + 1}</div>
                      <div className="col-span-2">
                        <Input
                          type="number"
                          value={t.amount}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], amount: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          placeholder="0"
                          className="h-9"
                          data-testid={`tranche-${idx}-amount`}
                        />
                      </div>
                      <div className="col-span-1">
                        <Input
                          type="number"
                          value={t.percentage}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], percentage: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          placeholder="%"
                          className="h-9"
                          data-testid={`tranche-${idx}-percentage`}
                        />
                      </div>
                      <div className="col-span-2">
                        <Input
                          type="date"
                          value={t.date}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], date: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="h-9"
                          data-testid={`tranche-${idx}-date`}
                        />
                      </div>
                      <div className="col-span-2">
                        <select
                          value={t.gst_type}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], gst_type: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="w-full h-9 px-2 border border-slate-200 rounded-md text-sm"
                          data-testid={`tranche-${idx}-gst`}
                        >
                          <option value="">(default)</option>
                          <option value="exclusive_18">Excl. 18%</option>
                          <option value="inclusive_18">Incl. 18%</option>
                          <option value="none">No GST</option>
                        </select>
                      </div>
                      <div className="col-span-1">
                        <select
                          value={t.status}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], status: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="w-full h-9 px-2 border border-slate-200 rounded-md text-sm"
                          data-testid={`tranche-${idx}-status`}
                        >
                          <option value="">Pending</option>
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                          <option value="partial">Partial</option>
                        </select>
                      </div>
                      <div className="col-span-2">
                        <Input
                          value={t.notes}
                          onChange={(e) => {
                            const next = [...manageTranchesModal.tranches];
                            next[idx] = { ...next[idx], notes: e.target.value };
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          placeholder="Notes"
                          className="h-9"
                          data-testid={`tranche-${idx}-notes`}
                        />
                      </div>
                      <div className="col-span-1 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => {
                            if (idx === 0) return;
                            const next = [...manageTranchesModal.tranches];
                            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                          title="Move up"
                          data-testid={`tranche-${idx}-up`}
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === manageTranchesModal.tranches.length - 1}
                          onClick={() => {
                            if (idx === manageTranchesModal.tranches.length - 1) return;
                            const next = [...manageTranchesModal.tranches];
                            [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!confirm(`Remove tranche ${idx + 1}? Any paid amount tied to this position will be dropped.`)) return;
                            const next = manageTranchesModal.tranches.filter((_, i) => i !== idx);
                            setManageTranchesModal({ ...manageTranchesModal, tranches: next });
                          }}
                          className="p-1 rounded hover:bg-red-50 text-red-600"
                          title="Delete tranche"
                          data-testid={`tranche-${idx}-delete`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setManageTranchesModal({
                        ...manageTranchesModal,
                        tranches: [
                          ...manageTranchesModal.tranches,
                          { amount: '', percentage: '', date: '', notes: '', gst_type: '', status: '', payment_mode: '' },
                        ],
                      });
                    }}
                    data-testid="add-tranche-btn"
                  >
                    <Plus className="w-4 h-4 mr-1" /> Add Tranche
                  </Button>
                  <div className="text-sm font-semibold text-slate-700">
                    New Total: ₹{manageTranchesModal.tranches.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0).toLocaleString()}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t">
                  <Button variant="outline" onClick={() => setManageTranchesModal(null)}>Cancel</Button>
                  <Button
                    disabled={savingTranches}
                    onClick={async () => {
                      setSavingTranches(true);
                      try {
                        await fetchClient.patch(
                          `${API}/schools/${manageTranchesModal.school_id}/manage-tranches`,
                          {
                            payment_mode: manageTranchesModal.payment_mode,
                            gst_type: manageTranchesModal.gst_type,
                            payment_tranches: manageTranchesModal.tranches,
                          },
                          { headers: getAuthHeaders() }
                        );
                        toast.success('Tranches updated');
                        // Refresh school details and payments list
                        try {
                          const res = await fetchClient.get(`${API}/orders/school-details/${manageTranchesModal.school_id}`, { headers: getAuthHeaders() });
                          setShowSchoolDetails(res.data);
                        } catch (e) { /* non-fatal */ }
                        fetchPayments();
                        setManageTranchesModal(null);
                      } catch (err) {
                        toast.error(err.response?.data?.detail || 'Failed to update tranches');
                      } finally {
                        setSavingTranches(false);
                      }
                    }}
                    className="bg-yellow-600 hover:bg-yellow-700 text-white"
                    data-testid="save-tranches-btn"
                  >
                    {savingTranches ? 'Saving...' : 'Save Tranches'}
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
};

export default AdminOrders;
