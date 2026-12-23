import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AdminLayout } from './AdminDashboard';
import { 
  Wallet, Plus, Search, Building2, Calendar, Edit, Trash2, 
  ChevronDown, ChevronUp, FileText, Download, Filter, X,
  DollarSign, TrendingUp, BarChart3, RefreshCw, CheckSquare,
  Upload, Paperclip, ChevronRight, TrendingDown, BookOpen,
  Package, Truck, Award, Users, BarChart2, Briefcase, Handshake,
  IndianRupee, Layers, CreditCard, Loader2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import MonthlyFixedExpensesTab from './expenses/MonthlyFixedExpensesTab';
import B2CPnLTab from './expenses/B2CPnLTab';
import ProjectsPnLTab from './expenses/ProjectsPnLTab';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { getCachedData, hasCachedData, invalidateCache } from '../../utils/apiCache';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Normalize old ProcureWay/preview URLs to the current vendor host
const VENDOR_HOST = 'https://vendor-panel-1rt3.vercel.app';
const VENDOR_API_HOST = 'https://vendor-panel-6kjc.onrender.com';
const normalizeVendorUrl = (url) => {
  if (!url) return url;
  const OLD = /https?:\/\/(?:[^/]*\.(?:stage-)?preview\.emergentagent\.com|vendorplus-4\.emergent\.host)/g;
  return url
    .replace(new RegExp(`${OLD.source}(?=/api/)`, 'g'), VENDOR_API_HOST)
    .replace(OLD, VENDOR_HOST);
};

// Route all vendor/Cloudinary file URLs through backend proxy (handles auth headers).
// Browser-tab opens (window.open / <a href>) drop the Authorization header, so
// we also append the JWT as a `token` query param — the backend accepts either.
// Omit `filename` when viewing inline so /proxy/file serves Content-Disposition: inline.
const isViewableFileUrl = (url) => Boolean(
  url && url !== 'null' && (url.startsWith('http') || url.startsWith('data:') || url.startsWith('/'))
);

const proxyFileUrl = (url, filename = '') => {
  if (!url) return url;
  if (url.startsWith('data:') || url.startsWith('blob:')) return url;
  const normalized = normalizeVendorUrl(url);
  const jwtToken = (typeof localStorage !== 'undefined' && localStorage.getItem('oll_token')) || '';
  const tokenParam = jwtToken ? `&token=${encodeURIComponent(jwtToken)}` : '';
  const fnParam = filename ? `&filename=${encodeURIComponent(filename)}` : '';
  return `${API}/proxy/file?url=${encodeURIComponent(normalized)}${fnParam}${tokenParam}`;
};

const openExpenseFile = (e, url) => {
  if (!url || !url.startsWith('data:')) return; // let normal <a href={proxyFileUrl(url)} target="_blank"> handle HTTP URLs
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

const normHeaderKey = (raw) => String(raw ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const parseImportNum = (val) => {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val).trim().replace(/^(?:rs\.?|inr)\s*/i, '').replace(/[₹$,\s%]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
};

const MONTHS_MAP = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const parseImportDate = (val) => {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  }
  if (typeof val === 'number' && val >= 20000 && val <= 80000) {
    const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yr}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const dMonY = s.match(/^(\d{1,2})[\s-]+([a-zA-Z]{3,9})[\s-,]+(\d{2,4})$/);
  if (dMonY) {
    const mo = MONTHS_MAP[dMonY[2].slice(0, 3).toLowerCase()];
    if (mo) {
      const yr = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
      return `${yr}-${String(mo).padStart(2, '0')}-${dMonY[1].padStart(2, '0')}`;
    }
  }
  return '';
};

const parseImportMonth = (val, fallbackDate) => {
  if (val !== null && val !== undefined && val !== '') {
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}`;
    }
    const s = String(val).trim();
    const ym = s.match(/^(\d{4})[-/](\d{1,2})$/);
    if (ym) return `${ym[1]}-${ym[2].padStart(2, '0')}`;
    const monY = s.match(/^([a-zA-Z]{3,9})[\s-]+(\d{4})$/);
    if (monY) {
      const mo = MONTHS_MAP[monY[1].slice(0, 3).toLowerCase()];
      if (mo) return `${monY[2]}-${String(mo).padStart(2, '0')}`;
    }
    const d = parseImportDate(val);
    if (d) return d.slice(0, 7);
  }
  return fallbackDate ? fallbackDate.slice(0, 7) : '';
};

const CLIENT_CATEGORY_ALIASES = [
  [['kit', 'kits', 'roboticskit'], 'kit_cost'],
  [['educator', 'teacher'], 'teacher_cost'],
  [['logistics', 'shipping', 'delivery', 'courier', 'freight', 'porter'], 'logistics_cost'],
  [['book', 'books', 'workbook', 'manual'], 'books_cost'],
  [['gpshare', 'growthpartner'], 'gp_share'],
  [['schoolshare', 'revshare', 'revenueshare'], 'school_share'],
  [['printing', 'certification', 'certificate'], 'printing_certification'],
  [['renewalcommissionteam', 'teamrenewal'], 'renewal_commission_team'],
  [['renewalcommissionteacher', 'teacherrenewal'], 'renewal_commission_teachers'],
  [['marketing', 'promo', 'ads', 'advertisement'], 'marketing_cost'],
  [['software', 'saas', 'subscription', 'license'], 'software_subscription'],
  [['technology', 'tech', 'hosting', 'server', 'cloud'], 'technology_cost'],
  [['office', 'utility', 'utilities', 'stationery', 'admin'], 'office_expense'],
  [['rent', 'lease', 'facility'], 'rent'],
  [['welfare', 'meal', 'meals', 'food', 'snack', 'teamactivity'], 'employee_welfare'],
  [['teamexpense', 'teammember', 'travel', 'conveyance', 'reimbursement'], 'team_expense'],
  [['salary', 'salaries', 'payroll', 'stipend', 'incentive'], 'salary'],
  [['other', 'misc', 'miscellaneous'], 'other'],
];

const resolveCategoryClient = (raw, categoriesList) => {
  const norm = normHeaderKey(raw);
  const direct = categoriesList.find((c) => normHeaderKey(c.id) === norm || normHeaderKey(c.name) === norm);
  if (direct) return direct;
  if (norm) {
    for (const [kws, catId] of CLIENT_CATEGORY_ALIASES) {
      if (kws.some((kw) => norm.includes(kw))) {
        return categoriesList.find((c) => c.id === catId) || { id: catId, name: catId };
      }
    }
  }
  return categoriesList.find((c) => c.id === 'other') || { id: 'other', name: 'Other Expenses' };
};

const EXPENSE_IMPORT_HEADERS = [
  'Expense Date', 'School Name', 'Project Name', 'Category',
  'Vendor Name', 'Description', 'Subtotal', 'GST %', 'GST Amount',
  'GST Type', 'Total Amount', 'Payment Status', 'Payment Mode',
  'Payment Date', 'Payment Month', 'Expected Payment Date',
  'Invoice Number', 'Allocation Type', 'Notes',
];

const AdminExpenses = () => {
  const { user, getAuthHeaders } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialProjectId = searchParams.get('project_id') || '';
  const initialSchoolId = searchParams.get('school_id') || '';
  const initialCategory = searchParams.get('category') || '';
  const hasInitialUrlFilters = Boolean(initialProjectId || initialSchoolId || initialCategory);
  // Sub-tab permission gating
  const perms = user?.permissions || [];
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const fullExpensesAccess = isAdmin || perms.includes('expenses');
  const canSeeExpensesList = fullExpensesAccess || perms.includes('expenses.list');
  const canSeePnl = fullExpensesAccess || perms.includes('expenses.pnl');
  const defaultTab = canSeeExpensesList ? 'expenses' : (canSeePnl ? 'pnl' : 'expenses');
  const [activeTab, setActiveTab] = useState(defaultTab); // 'expenses' | 'pnl'
  const [pnlData, setPnlData] = useState(() => getCachedData('/school-expenses/pnl-summary') || null);
  const [pnlLoading, setPnlLoading] = useState(false);
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);
  const initialExpensesCache = hasInitialUrlFilters
    ? null
    : getCachedData('/school-expenses', { paginated: true, page: 1, limit: PAGE_SIZE });
  const initialExpensesList = Array.isArray(initialExpensesCache)
    ? initialExpensesCache
    : (initialExpensesCache?.items || initialExpensesCache?.expenses || []);
  const [loading, setLoading] = useState(!initialExpensesCache);
  const [tableFetching, setTableFetching] = useState(false);
  const hasLoadedOnceRef = useRef(Boolean(initialExpensesCache));
  const fetchAbortRef = useRef(null);
  const searchMountedRef = useRef(false);
  const [expenses, setExpenses] = useState(initialExpensesList);
  const [totalExpenses, setTotalExpenses] = useState(
    initialExpensesCache?.total ?? initialExpensesList.length
  );
  const [totalPages, setTotalPages] = useState(
    initialExpensesCache?.total_pages ?? 1
  );
  const [summary, setSummary] = useState(() => (
    hasInitialUrlFilters
      ? { grand_total: 0, schools: [] }
      : (getCachedData('/school-expenses/summary') || { grand_total: 0, schools: [] })
  ));
  const [categories, setCategories] = useState(() => getCachedData('/school-expenses/categories') || []);
  const [schools, setSchools] = useState(() => {
    const cached = getCachedData('/schools/names');
    return cached?.inquiries || (Array.isArray(cached) ? cached : []);
  });
  const [showAddModal, setShowAddModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importParsed, setImportParsed] = useState(null);
  const [importingExpenses, setImportingExpenses] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [importResult, setImportResult] = useState(null);
  const importFileInputRef = useRef(null);
  const [editingExpense, setEditingExpense] = useState(null);
  const [filters, setFilters] = useState({
    school_id: initialSchoolId,
    project_id: initialProjectId,
    category: initialCategory,
    start_date: '',
    end_date: ''
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [schoolSearch, setSchoolSearch] = useState('');
  const [showSchoolDropdown, setShowSchoolDropdown] = useState(false);
  const [invoiceUploading, setInvoiceUploading] = useState(false);
  const schoolDropdownRef = useRef(null);

  const [expenseForm, setExpenseForm] = useState({
    school_id: '',
    project_id: '',
    category: '',
    amount: '',
    gst_input_mode: 'none',
    gst_treatment: 'exclusive',
    gst_rate: '',
    gst_amount: '',
    gst_type: 'GST',
    description: '',
    expense_date: format(new Date(), 'yyyy-MM-dd'),
    invoice_number: '',
    vendor_name: '',
    payment_status: 'pending',
    payment_mode: '',
    notes: '',
    expense_breakup_type: '',
    expense_breakup_value: '',
    expected_payment_date: '',
    payment_date: '',
    payment_month: format(new Date(), 'yyyy-MM'),
    partial_amount_paid: '',
    partial_payment_date: '',
    invoice_file_url: '',
    // Allocation (2026-08-04): B2B (school) · B2C (program + batch) · Project · Office
    allocation_type: '',
    allocation_ref_id: '',
    allocation_ref_label: '',
    allocation_program: '',
  });

  // Cache batch/center lookups for the B2C allocation flow (Future Skills batches)
  const [fsBatchesForAlloc, setFsBatchesForAlloc] = useState([]);
  useEffect(() => {
    if (expenseForm.allocation_type === 'b2c' && expenseForm.allocation_program === 'future_skills' && fsBatchesForAlloc.length === 0) {
      fetchClient.get(`${API}/future-skills/batches`)
        .then(r => setFsBatchesForAlloc(r.data?.batches || []))
        .catch(() => {});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenseForm.allocation_type, expenseForm.allocation_program]);

  // Project mapping (2026-07-22): active projects fed into the form dropdown
  // and used to render the linked-project chip on each expense row.
  const [projects, setProjects] = useState(() => getCachedData('/projects?slim=true') || getCachedData('/projects?status=active') || []);

  // Debounce search text before querying server-side pagination
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Sync URL query params (?project_id=..., ?school_id=..., ?category=...) into filters
  useEffect(() => {
    const urlProj = searchParams.get('project_id') || '';
    const urlSchool = searchParams.get('school_id') || '';
    const urlCat = searchParams.get('category') || '';
    setFilters((prev) => {
      if (prev.project_id === urlProj && prev.school_id === urlSchool && prev.category === urlCat) {
        return prev;
      }
      return {
        ...prev,
        project_id: urlProj,
        school_id: urlSchool,
        category: urlCat,
      };
    });
  }, [searchParams]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [filters]);

  const updateProjectFilter = (nextProjectId) => {
    setFilters((prev) => ({ ...prev, project_id: nextProjectId }));
    const next = new URLSearchParams(searchParams);
    if (nextProjectId) next.set('project_id', nextProjectId);
    else next.delete('project_id');
    setSearchParams(next, { replace: true });
  };

  const clearAllFilters = () => {
    setFilters({ school_id: '', project_id: '', category: '', start_date: '', end_date: '' });
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const lookupsLoadedRef = useRef(false);

  const fetchLookups = useCallback(async (force = false) => {
    if (lookupsLoadedRef.current && !force) return;
    lookupsLoadedRef.current = true;
    const headers = getAuthHeaders();
    const reqOpts = force ? { headers, skipCache: true } : { headers };
    try {
      const [catRes, schoolsRes, projectsRes] = await Promise.all([
        fetchClient.get(`${API}/school-expenses/categories`, reqOpts).catch(err => {
          console.warn('Failed to fetch categories:', err);
          return { data: [] };
        }),
        fetchClient.get(`${API}/schools/names`, reqOpts).catch(err => {
          console.warn('Failed to fetch schools list:', err);
          return { data: [] };
        }),
        fetchClient.get(`${API}/projects?slim=true`, reqOpts).catch(() => ({ data: [] })),
      ]);
      setCategories(Array.isArray(catRes.data) ? catRes.data : []);
      const schoolsList = schoolsRes.data?.inquiries || schoolsRes.data || [];
      setSchools(Array.isArray(schoolsList) ? schoolsList : []);
      const projectsList = Array.isArray(projectsRes.data) ? projectsRes.data : [];
      setProjects(projectsList);
    } catch {
      // handled per-request above
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    fetchLookups(false);
  }, [fetchLookups]);

  useEffect(() => {
    fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, page, debouncedSearch]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (schoolDropdownRef.current && !schoolDropdownRef.current.contains(e.target)) {
        setShowSchoolDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchData = async (options = {}) => {
    const force = options?.force === true;
    if (force) {
      fetchLookups(true);
    }
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    try {
      // Build expense query params (paginated: 50 rows per page)
      const params = new URLSearchParams();
      params.append('paginated', 'true');
      params.append('page', String(page));
      params.append('limit', String(PAGE_SIZE));
      if (filters.school_id) params.append('school_id', filters.school_id);
      if (filters.project_id) params.append('project_id', filters.project_id);
      if (filters.category) params.append('category', filters.category);
      if (filters.start_date) params.append('start_date', filters.start_date);
      if (filters.end_date) params.append('end_date', filters.end_date);
      if (debouncedSearch) params.append('search', debouncedSearch);
      const expUrl = `${API}/school-expenses?${params.toString()}`;
      const summaryParams = new URLSearchParams();
      if (filters.school_id) summaryParams.append('school_id', filters.school_id);
      if (filters.project_id) summaryParams.append('project_id', filters.project_id);
      if (filters.category) summaryParams.append('category', filters.category);
      if (filters.start_date) summaryParams.append('start_date', filters.start_date);
      if (filters.end_date) summaryParams.append('end_date', filters.end_date);
      if (debouncedSearch) summaryParams.append('search', debouncedSearch);
      const summaryQuery = summaryParams.toString() ? `?${summaryParams.toString()}` : '';

      // Only show full-page blocking spinner on initial empty load; keep filters/table mounted while searching
      if (!hasLoadedOnceRef.current && (!hasCachedData(expUrl) || force)) {
        setLoading(true);
      } else {
        setTableFetching(true);
      }
      const headers = getAuthHeaders();
      const reqOpts = force
        ? { headers, skipCache: true, signal: controller.signal }
        : { headers, signal: controller.signal };

      // Fetch only paginated expenses + matching summary here so table renders immediately
      const [expRes, summaryRes] = await Promise.all([
        fetchClient.get(expUrl, reqOpts),
        fetchClient.get(`${API}/school-expenses/summary${summaryQuery}`, reqOpts).catch(err => {
          if (fetchClient.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
            throw err;
          }
          console.warn('Failed to fetch summary:', err);
          return { data: { grand_total: 0, schools: [] } };
        }),
      ]);

      if (controller.signal.aborted) return;

      const rawExp = expRes.data;
      const expenseData = Array.isArray(rawExp) ? rawExp : (rawExp?.items || rawExp?.expenses || []);
      setExpenses(expenseData);
      setTotalExpenses(Array.isArray(rawExp) ? expenseData.length : (rawExp?.total ?? expenseData.length));
      setTotalPages(Array.isArray(rawExp) ? 1 : (rawExp?.total_pages ?? 1));
      setSelectedIds([]);
      setSummary(summaryRes.data || { grand_total: 0, schools: [] });
      hasLoadedOnceRef.current = true;

    } catch (error) {
      if (fetchClient.isCancel(error) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') {
        return;
      }
      console.error('Failed to fetch expenses:', error);
      const detail = error.response?.data?.detail || error.message || '';
      toast.error(detail ? `Failed to load expenses: ${detail}` : 'Failed to load expenses');
    } finally {
      if (fetchAbortRef.current === controller) {
        setLoading(false);
        setTableFetching(false);
      }
    }
  };

  const fetchPnl = useCallback(async (force = false) => {
    if (!hasCachedData('/school-expenses/pnl-summary') || force) {
      setPnlLoading(true);
    }
    try {
      const reqOpts = force ? { headers: getAuthHeaders(), skipCache: true } : { headers: getAuthHeaders() };
      const res = await fetchClient.get(`${API}/school-expenses/pnl-summary`, reqOpts);
      setPnlData(res.data);
    } catch (e) {
      toast.error('Failed to load P&L data');
    } finally {
      setPnlLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (activeTab === 'pnl') fetchPnl(false);
  }, [activeTab, fetchPnl]);

  const computeExpenseGst = (formObj = expenseForm) => {
    const rawAmt = parseFloat(formObj.amount) || 0;
    const mode = formObj.gst_input_mode || 'none';
    const treatment = formObj.gst_treatment || 'exclusive';
    let base = rawAmt;
    let gstVal = 0;
    let rateVal = 0;
    let grandTotal = Math.round(rawAmt * 100) / 100;

    if (mode === 'percentage') {
      rateVal = parseFloat(formObj.gst_rate) || 0;
      if (treatment === 'inclusive') {
        grandTotal = Math.round(rawAmt * 100) / 100;
        base = rateVal > 0 ? Math.round((rawAmt / (1 + rateVal / 100)) * 100) / 100 : grandTotal;
        gstVal = Math.round((grandTotal - base) * 100) / 100;
      } else {
        base = Math.round(rawAmt * 100) / 100;
        gstVal = Math.round(base * rateVal) / 100;
        grandTotal = Math.round((base + gstVal) * 100) / 100;
      }
    } else if (mode === 'amount') {
      const enteredGst = Math.max(0, parseFloat(formObj.gst_amount) || 0);
      if (treatment === 'inclusive') {
        grandTotal = Math.round(rawAmt * 100) / 100;
        gstVal = Math.min(grandTotal, Math.round(enteredGst * 100) / 100);
        base = Math.round((grandTotal - gstVal) * 100) / 100;
      } else {
        base = Math.round(rawAmt * 100) / 100;
        gstVal = Math.round(enteredGst * 100) / 100;
        grandTotal = Math.round((base + gstVal) * 100) / 100;
      }
      rateVal = base > 0 ? Math.round((gstVal / base) * 10000) / 100 : 0;
    }
    return { base, gstVal, rateVal, grandTotal };
  };

  const handleSubmit = async () => {
    if (!expenseForm.category || !expenseForm.amount) {
      toast.error('Please fill in required fields');
      return;
    }
    
    try {
      const headers = getAuthHeaders();
      const { base, gstVal, rateVal, grandTotal } = computeExpenseGst();
      const payload = {
        ...expenseForm,
        amount: base,
        subtotal: base,
        gst_amount: gstVal,
        gst_rate: rateVal,
        gst_type: gstVal > 0 ? (expenseForm.gst_type || 'GST') : 'None',
        grand_total: grandTotal,
      };
      
      if (editingExpense) {
        await fetchClient.patch(`${API}/school-expenses/${editingExpense.id}`, payload, { headers });
        toast.success('Expense updated successfully');
      } else {
        await fetchClient.post(`${API}/school-expenses`, payload, { headers });
        toast.success('Expense added successfully');
      }
      
      setShowAddModal(false);
      setEditingExpense(null);
      resetForm();
      fetchData();
    } catch (error) {
      toast.error('Failed to save expense');
    }
  };

  const handleDelete = async (expenseId) => {
    if (!confirm('Are you sure you want to delete this expense? This cannot be undone.')) return;
    try {
      await fetchClient.delete(`${API}/school-expenses/${expenseId}`, { headers: getAuthHeaders() });
      toast.success('Expense deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete expense');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!confirm(`Delete ${selectedIds.length} selected expense(s)? This cannot be undone.`)) return;
    try {
      await fetchClient.post(`${API}/school-expenses/bulk-delete`, { ids: selectedIds }, { headers: getAuthHeaders() });
      toast.success(`Deleted ${selectedIds.length} expense(s)`);
      setSelectedIds([]);
      fetchData();
    } catch (error) {
      toast.error('Failed to delete selected expenses');
    }
  };

  const toggleSelect = (id) => setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  const toggleSelectAll = () => setSelectedIds(prev => prev.length === filteredExpenses.length ? [] : filteredExpenses.map(e => e.id));

  const handleCleanDuplicates = async () => {
    if (!confirm('This will remove duplicate auto-synced expenses (keeping one per school/PO/category). Manually added expenses will not be affected. Continue?')) return;
    try {
      const res = await fetchClient.post(`${API}/expenses/cleanup-duplicates`, {}, { headers: getAuthHeaders() });
      toast.success(res.data.message);
      fetchData();
    } catch (error) {
      toast.error('Failed to clean duplicates');
    }
  };

  const [syncingPos, setSyncingPos] = useState(false);
  const handleSyncFromPOs = async () => {
    if (syncingPos) return;
    if (!confirm('Pull the latest kit & logistics costs from delivered POs into Expenses?\n\nThis runs the same sync the nightly cron uses — it will create any missing kit_cost / logistics_cost rows for schools whose POs were delivered but never auto-recorded.')) return;
    setSyncingPos(true);
    const t = toast.loading('Syncing costs from POs…');
    try {
      const res = await fetchClient.post(`${API}/admin/sync-po-costs`, {}, { headers: getAuthHeaders(), timeout: 180_000 });
      const r = res.data?.results || {};
      const skipped = (r.skipped_pos || []).length;
      toast.success(
        `Sync complete — ${r.expenses_created || 0} new cost row${r.expenses_created === 1 ? '' : 's'} created across ${r.schools_processed || 0} schools.` +
        (skipped ? `\n${skipped} PO${skipped === 1 ? '' : 's'} skipped due to name mismatch — see browser console for details.` : ''),
        { id: t, duration: 8000 }
      );
      if (skipped) {
        console.warn('[PO sync] Skipped POs (name mismatch):', r.skipped_pos);
      }
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Sync failed', { id: t });
    } finally {
      setSyncingPos(false);
    }
  };

  const resetForm = () => {
    setExpenseForm({
      school_id: '',
      project_id: '',
      category: '',
      amount: '',
      gst_input_mode: 'none',
      gst_treatment: 'exclusive',
      gst_rate: '',
      gst_amount: '',
      gst_type: 'GST',
      description: '',
      expense_date: format(new Date(), 'yyyy-MM-dd'),
      invoice_number: '',
      vendor_name: '',
      payment_status: 'pending',
      payment_mode: '',
      notes: '',
      expense_breakup_type: '',
      expense_breakup_value: '',
      expected_payment_date: '',
      payment_date: '',
      payment_month: format(new Date(), 'yyyy-MM'),
      partial_amount_paid: '',
      partial_payment_date: '',
      invoice_file_url: ''
    });
    setSchoolSearch('');
  };

  const openEditModal = (expense) => {
    setEditingExpense(expense);
    const existingGst = Number(expense.gst_amount || 0);
    const existingRate = Number(expense.gst_rate || 0);
    const existingGrand = Number(expense.grand_total || expense.total_amount || 0);
    const existingSub = Number(expense.subtotal || 0);
    const baseAmt = existingSub > 0
      ? existingSub
      : (existingGrand > 0 && existingGst > 0 && existingGrand >= existingGst
        ? Math.max(0, existingGrand - existingGst)
        : expense.amount);
    const gstMode = existingRate > 0 ? 'percentage' : existingGst > 0 ? 'amount' : 'none';
    setExpenseForm({
      school_id: expense.school_id,
      project_id: expense.project_id || '',
      category: expense.category,
      amount: baseAmt,
      gst_input_mode: gstMode,
      gst_treatment: 'exclusive',
      gst_rate: existingRate > 0 ? String(existingRate) : '',
      gst_amount: existingGst > 0 ? String(existingGst) : '',
      gst_type: expense.gst_type && expense.gst_type !== 'None' ? expense.gst_type : 'GST',
      description: expense.description || '',
      expense_date: expense.expense_date || '',
      invoice_number: expense.invoice_number || '',
      vendor_name: expense.vendor_name || '',
      payment_status: expense.payment_status || 'pending',
      payment_mode: expense.payment_mode || '',
      notes: expense.notes || '',
      expense_breakup_type: expense.expense_breakup_type || '',
      expense_breakup_value: expense.expense_breakup_value || '',
      expected_payment_date: expense.expected_payment_date || '',
      payment_date: expense.payment_date || '',
      payment_month: expense.payment_month || (expense.payment_date || expense.expense_date || '').slice(0, 7),
      partial_amount_paid: expense.partial_amount_paid || '',
      partial_payment_date: expense.partial_payment_date || '',
      invoice_file_url: expense.invoice_file_url || ''
    });
    setSchoolSearch(expense.school_name || '');
    setShowAddModal(true);
  };

  const handleInvoiceUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setInvoiceUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetchClient.post(`${API}/upload?type=invoice`, formData, {
        headers: { ...getAuthHeaders(), 'Content-Type': 'multipart/form-data' }
      });
      setExpenseForm(prev => ({ ...prev, invoice_file_url: res.data.url }));
      toast.success('Invoice uploaded successfully');
    } catch (err) {
      toast.error('Failed to upload invoice');
    } finally {
      setInvoiceUploading(false);
    }
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(amount || 0);
  };

  const getCategoryColor = (categoryId) => {
    const colors = {
      kit_cost: 'bg-blue-100 text-blue-700',
      teacher_cost: 'bg-purple-100 text-purple-700',
      logistics_cost: 'bg-orange-100 text-orange-700',
      books_cost: 'bg-green-100 text-green-700',
      gp_share: 'bg-teal-100 text-teal-700',
      school_share: 'bg-indigo-100 text-indigo-700',
      printing_certification: 'bg-pink-100 text-pink-700',
      payment_gateway: 'bg-fuchsia-100 text-fuchsia-700',
      renewal_commission_team: 'bg-amber-100 text-amber-700',
      renewal_commission_teachers: 'bg-cyan-100 text-cyan-700',
      marketing_cost: 'bg-red-100 text-red-700',
      technology_cost: 'bg-violet-100 text-violet-700',
      office_expense: 'bg-stone-100 text-stone-700',
      rent: 'bg-yellow-100 text-yellow-700',
      employee_welfare: 'bg-emerald-100 text-emerald-700',
      other: 'bg-slate-100 text-slate-700'
    };
    return colors[categoryId] || colors.other;
  };

  const filteredExpenses = expenses.filter(exp => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      exp.school_name?.toLowerCase().includes(query) ||
      exp.project_name?.toLowerCase().includes(query) ||
      exp.category_name?.toLowerCase().includes(query) ||
      exp.description?.toLowerCase().includes(query) ||
      exp.vendor_name?.toLowerCase().includes(query)
    );
  });

  const exportExpensesToCSV = () => {
    const headers = ['Date', 'School', 'Project', 'PO Number', 'Category', 'Description', 'Vendor', 'Subtotal', 'GST', 'Total', 'Status'];
    const rows = filteredExpenses.map(exp => [
      exp.expense_date ? format(new Date(exp.expense_date), 'dd MMM yyyy') : '',
      exp.school_name || '',
      exp.project_name || '',
      exp.po_number || '',
      exp.category_name || '',
      exp.description || '',
      exp.vendor_name || '',
      exp.subtotal ?? exp.amount ?? 0,
      exp.gst_amount || 0,
      exp.grand_total || exp.total_amount || exp.total || exp.amount || 0,
      exp.status || '',
    ]);
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expenses_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredExpenses.length} expenses`);
  };

  const resetImportState = () => {
    setImportFile(null);
    setImportParsed(null);
    setImportProgress('');
    setImportResult(null);
    if (importFileInputRef.current) importFileInputRef.current.value = '';
  };

  const downloadExpenseTemplate = (fmtType = 'xlsx') => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const monthStr = todayStr.slice(0, 7);
    const rows = [
      EXPENSE_IMPORT_HEADERS,
      [todayStr, 'General', '', 'Office Expense', 'Amazon Business', 'Whiteboard markers & stationery', 2500, 18, 450, 'GST', 2950, 'paid', 'upi', todayStr, monthStr, '', 'INV-2026-001', 'office', 'Bought for Mumbai office'],
      [todayStr, '', '', 'Logistics Cost', 'Porter Logistics', 'Kit delivery to school', 1200, 0, 0, 'None', 1200, 'pending', 'bank_transfer', '', monthStr, todayStr, 'INV-2026-002', 'b2b', ''],
    ];
    if (fmtType === 'csv') {
      const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'expenses_import_template.csv';
      a.click();
      URL.revokeObjectURL(url);
      toast.success('CSV template downloaded');
      return;
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = EXPENSE_IMPORT_HEADERS.map((h) => ({ wch: Math.max(15, h.length + 3) }));
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    const refRows = [
      ['Category ID', 'Category Name', 'Description'],
      ...categories.map((c) => [c.id, c.name, c.description || '']),
      [],
      ['Field', 'Allowed Values'],
      ['Payment Status', 'pending, partial, paid'],
      ['Payment Mode', 'cash, bank_transfer, upi, cheque, card'],
      ['GST Type', 'GST, IGST, CGST+SGST, None'],
      ['Allocation Type', 'b2b, b2c, project, office'],
    ];
    const wsRef = XLSX.utils.aoa_to_sheet(refRows);
    XLSX.utils.book_append_sheet(wb, wsRef, 'Reference Values');
    XLSX.writeFile(wb, 'expenses_import_template.xlsx');
    toast.success('Excel template downloaded');
  };

  const handleImportFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' })
        .filter((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));

      if (rawRows.length < 2) {
        toast.error('File must have a header row and at least one expense row');
        return;
      }

      const headerKeywords = new Set(['date', 'expensedate', 'school', 'schoolname', 'project', 'category', 'amount', 'subtotal', 'total', 'totalamount', 'grandtotal', 'vendor', 'description', 'status']);
      let headerIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < Math.min(10, rawRows.length); i++) {
        const sc = rawRows[i].reduce((acc, c) => acc + (headerKeywords.has(normHeaderKey(c)) ? 1 : 0), 0);
        if (sc > bestScore) {
          bestScore = sc;
          headerIdx = i;
        }
      }

      const headersNorm = rawRows[headerIdx].map(normHeaderKey);
      const dataRows = rawRows.slice(headerIdx + 1);

      const aliases = {
        expense_date: ['expensedate', 'date', 'billdate', 'invoicedate', 'txndate'],
        school_name: ['schoolname', 'school'],
        school_id: ['schoolid'],
        project_name: ['projectname', 'project'],
        project_id: ['projectid'],
        category: ['category', 'categoryname', 'expensecategory', 'head', 'type'],
        vendor_name: ['vendorname', 'vendor', 'supplier', 'party', 'payee'],
        description: ['description', 'details', 'particulars', 'narration', 'item'],
        amount: ['subtotal', 'baseamount', 'amount', 'base', 'price', 'cost'],
        gst_rate: ['gst', 'gstrate', 'gstpercentage', 'gstpercent', 'taxrate'],
        gst_amount: ['gstamount', 'gstamt', 'taxamount', 'tax'],
        gst_type: ['gsttype', 'taxtype'],
        grand_total: ['totalamount', 'grandtotal', 'total', 'netamount', 'finalamount'],
        payment_status: ['paymentstatus', 'status'],
        payment_mode: ['paymentmode', 'mode', 'paymode'],
        payment_date: ['paymentdate', 'dateofpayment', 'paiddate'],
        payment_month: ['paymentmonth', 'whichmonth', 'month'],
        expected_payment_date: ['expectedpaymentdate', 'duedate'],
        invoice_number: ['invoicenumber', 'invoiceno', 'billno', 'billnumber'],
        po_number: ['ponumber', 'pono'],
        allocation_type: ['allocationtype', 'allocation', 'spentagainst'],
        notes: ['notes', 'remark', 'remarks', 'comment', 'comments'],
      };

      const colMap = {};
      headersNorm.forEach((hk, idx) => {
        if (!hk) return;
        for (const [field, al] of Object.entries(aliases)) {
          if (colMap[field] === undefined && al.includes(hk)) {
            colMap[field] = idx;
            break;
          }
        }
      });
      headersNorm.forEach((hk, idx) => {
        if (hk === 'gst' && colMap.gst_amount === undefined) {
          colMap.gst_amount = idx;
          if (colMap.gst_rate === idx) delete colMap.gst_rate;
        }
      });

      if (colMap.amount === undefined && colMap.grand_total === undefined) {
        toast.error('Could not find an Amount, Subtotal, or Total column in this spreadsheet');
        return;
      }

      const schoolByName = new Map(schools.map((s) => [String(s.school_name || '').trim().toLowerCase(), s]));
      const projByName = new Map(projects.map((p) => [String(p.name || '').trim().toLowerCase(), p]));
      const todayFallback = format(new Date(), 'yyyy-MM-dd');

      const parsedRows = [];
      let totalImportAmount = 0;

      dataRows.forEach((row, idx) => {
        const rowNum = headerIdx + idx + 2;
        const getVal = (f) => (colMap[f] !== undefined ? row[colMap[f]] : '');
        const firstTxt = String(getVal('expense_date') || getVal('school_name') || getVal('category') || '').trim().toLowerCase();
        if (['total', 'grand total', 'subtotal'].includes(firstTxt)) return;

        let baseAmt = parseImportNum(getVal('amount'));
        let gstRate = parseImportNum(getVal('gst_rate'));
        let gstAmt = parseImportNum(getVal('gst_amount'));
        const explicitTotal = parseImportNum(getVal('grand_total'));

        if (baseAmt <= 0 && explicitTotal <= 0) {
          parsedRows.push({ rowNum, valid: false, error: 'Missing or zero amount', rawDesc: String(getVal('description') || getVal('vendor_name') || '') });
          return;
        }

        if (baseAmt <= 0 && explicitTotal > 0) {
          if (gstAmt > 0 && explicitTotal >= gstAmt) baseAmt = Math.round((explicitTotal - gstAmt) * 100) / 100;
          else if (gstRate > 0) {
            baseAmt = Math.round((explicitTotal / (1 + gstRate / 100)) * 100) / 100;
            gstAmt = Math.round((explicitTotal - baseAmt) * 100) / 100;
          } else baseAmt = explicitTotal;
        }
        if (gstRate > 0 && gstAmt === 0) gstAmt = Math.round(baseAmt * gstRate) / 100;
        else if (gstAmt > 0 && gstRate === 0 && baseAmt > 0) gstRate = Math.round((gstAmt / baseAmt) * 10000) / 100;
        else if (gstAmt === 0 && gstRate === 0 && explicitTotal > baseAmt && baseAmt > 0) {
          gstAmt = Math.round((explicitTotal - baseAmt) * 100) / 100;
          gstRate = Math.round((gstAmt / baseAmt) * 10000) / 100;
        }

        const grandTotal = explicitTotal || Math.round((baseAmt + gstAmt) * 100) / 100;
        const rawSchool = String(getVal('school_name') || '').trim();
        const schoolHit = rawSchool && !['general', 'na', 'n/a', '-'].includes(rawSchool.toLowerCase())
          ? schoolByName.get(rawSchool.toLowerCase())
          : null;
        const rawProj = String(getVal('project_name') || '').trim();
        const projHit = rawProj ? projByName.get(rawProj.toLowerCase()) : null;
        const catObj = resolveCategoryClient(getVal('category'), categories);

        const expDate = parseImportDate(getVal('expense_date')) || todayFallback;
        const payDate = parseImportDate(getVal('payment_date'));
        const expPayDate = parseImportDate(getVal('expected_payment_date'));
        const payMonth = parseImportMonth(getVal('payment_month'), payDate || expDate);

        let payStatus = String(getVal('payment_status') || 'pending').trim().toLowerCase();
        if (!['pending', 'partial', 'paid'].includes(payStatus)) {
          payStatus = payStatus.includes('paid') ? 'paid' : payStatus.includes('part') ? 'partial' : 'pending';
        }
        const rawMode = String(getVal('payment_mode') || '').trim().toLowerCase().replace(/\s+/g, '_');
        const gstMode = gstRate > 0 ? 'percentage' : gstAmt > 0 ? 'amount' : 'none';
        const gstTypeVal = String(getVal('gst_type') || '').trim() || (gstAmt > 0 ? 'GST' : 'None');
        const allocType = String(getVal('allocation_type') || '').trim().toLowerCase() || (schoolHit ? 'b2b' : projHit ? 'project' : '');

        totalImportAmount += grandTotal;
        parsedRows.push({
          rowNum,
          valid: true,
          displaySchool: schoolHit?.school_name || rawSchool || 'General',
          displayProject: projHit?.name || rawProj || '—',
          displayCategory: catObj.name,
          displayVendor: String(getVal('vendor_name') || '').trim() || '—',
          displayDesc: String(getVal('description') || '').trim() || '—',
          payload: {
            school_id: schoolHit?.id || String(getVal('school_id') || '').trim(),
            school_name: schoolHit?.school_name || rawSchool || 'General',
            project_id: projHit?.id || String(getVal('project_id') || '').trim(),
            category: catObj.id,
            amount: baseAmt,
            subtotal: baseAmt,
            gst_input_mode: gstMode,
            gst_rate: gstRate,
            gst_amount: gstAmt,
            gst_type: gstTypeVal,
            grand_total: grandTotal,
            description: String(getVal('description') || '').trim(),
            expense_date: expDate,
            invoice_number: String(getVal('invoice_number') || '').trim(),
            vendor_name: String(getVal('vendor_name') || '').trim(),
            po_number: String(getVal('po_number') || '').trim(),
            payment_status: payStatus,
            payment_mode: rawMode,
            payment_date: payDate,
            payment_month: payMonth,
            expected_payment_date: expPayDate,
            allocation_type: allocType,
            notes: String(getVal('notes') || '').trim(),
          },
        });
      });

      // If user picked legacy .xls, prepare an .xlsx file for openpyxl on backend
      let uploadFileObj = file;
      if (file.name.toLowerCase().endsWith('.xls')) {
        const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
        uploadFileObj = new File([xlsxBytes], file.name.replace(/\.xls$/i, '.xlsx'), {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
      }

      setImportFile(uploadFileObj);
      setImportParsed({
        fileName: file.name,
        rows: parsedRows,
        validRows: parsedRows.filter((r) => r.valid),
        invalidRows: parsedRows.filter((r) => !r.valid),
        totalAmount: Math.round(totalImportAmount * 100) / 100,
      });
    } catch (err) {
      console.error('Failed to read spreadsheet:', err);
      toast.error('Could not parse file. Please upload a valid .xlsx, .xls, or .csv file.');
    }
  };

  const handleImportSubmit = async () => {
    if (!importParsed?.validRows?.length || !importFile) return;
    setImportingExpenses(true);
    setImportProgress('Uploading & validating spreadsheet…');
    try {
      const headers = getAuthHeaders();
      const formData = new FormData();
      formData.append('file', importFile);

      let resData = null;
      try {
        const res = await fetchClient.post(`${API}/school-expenses/bulk-import`, formData, {
          headers: { ...headers, 'Content-Type': 'multipart/form-data' },
          timeout: 120000,
        });
        resData = res.data;
      } catch (bulkErr) {
        // Fallback when backend hasn't deployed /school-expenses/bulk-import yet
        if (bulkErr?.response?.status === 404) {
          const validRows = importParsed.validRows;
          let imported = 0;
          const rowErrors = [...importParsed.invalidRows.map((r) => ({ row: r.rowNum, reason: r.error }))];
          const BATCH = 5;
          for (let i = 0; i < validRows.length; i += BATCH) {
            const slice = validRows.slice(i, i + BATCH);
            setImportProgress(`Importing ${Math.min(i + slice.length, validRows.length)} of ${validRows.length}…`);
            const results = await Promise.allSettled(
              slice.map((item) => fetchClient.post(`${API}/school-expenses`, item.payload, { headers }))
            );
            results.forEach((r, idx) => {
              if (r.status === 'fulfilled') imported += 1;
              else rowErrors.push({ row: slice[idx].rowNum, reason: r.reason?.response?.data?.detail || 'Save failed' });
            });
          }
          resData = {
            imported,
            skipped: rowErrors.length,
            errors: rowErrors,
            message: `Imported ${imported} expense(s)` + (rowErrors.length ? `, skipped ${rowErrors.length}` : ''),
          };
        } else {
          throw bulkErr;
        }
      }

      setImportResult(resData);
      toast.success(resData?.message || `Imported ${resData?.imported || 0} expense(s)`);
      invalidateCache('/school-expenses');
      invalidateCache('/school-expenses/summary');
      fetchData({ force: true });
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to import expenses');
    } finally {
      setImportingExpenses(false);
      setImportProgress('');
    }
  };

  return (
    <AdminLayout title="Expenses">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#1E3A5F] flex items-center gap-2">
              <Wallet className="w-7 h-7" />
              School Expenses
            </h1>
            <p className="text-slate-600 text-sm mt-1">Track and manage expenses for each school</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {activeTab === 'expenses' && <>
            <Button
              variant="outline"
              onClick={exportExpensesToCSV}
              className="text-green-700 border-green-300 hover:bg-green-50"
              data-testid="export-expenses-csv-btn"
              title="Export current view to CSV"
            >
              <Download className="w-4 h-4 mr-2" />
              Export CSV
            </Button>
            <Button
              variant="outline"
              onClick={() => { resetImportState(); setShowImportModal(true); }}
              className="text-blue-700 border-blue-300 hover:bg-blue-50"
              data-testid="import-expenses-btn"
              title="Import expenses from Excel (.xlsx/.xls) or CSV"
            >
              <Upload className="w-4 h-4 mr-2" />
              Import Excel/CSV
            </Button>
            <Button
              variant="outline"
              onClick={handleCleanDuplicates}
              className="text-amber-600 border-amber-300 hover:bg-amber-50"
              title="Remove duplicate auto-synced entries"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Clean Duplicates
            </Button>
            <Button
              variant="outline"
              onClick={handleSyncFromPOs}
              disabled={syncingPos}
              className="text-indigo-700 border-indigo-300 hover:bg-indigo-50"
              data-testid="sync-po-costs-btn"
              title="Pull kit & logistics costs from delivered POs into Expenses"
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${syncingPos ? 'animate-spin' : ''}`} />
              {syncingPos ? 'Syncing…' : 'Sync Costs from POs'}
            </Button>
            <Button 
              onClick={() => { resetForm(); setEditingExpense(null); setShowAddModal(true); }}
              className="bg-[#1E3A5F] hover:bg-[#2a4a6f]"
            >
              <Plus className="w-4 h-4 mr-2" />
              Add Expense
            </Button>
            </>}
            {activeTab === 'pnl' && (
              <Button variant="outline" onClick={fetchPnl} className="text-blue-700 border-blue-300 hover:bg-blue-50">
                <RefreshCw className="w-4 h-4 mr-2" />
                Refresh
              </Button>
            )}
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl w-fit">
          {canSeeExpensesList && <button
            onClick={() => setActiveTab('expenses')}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all ${activeTab === 'expenses' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            data-testid="tab-expenses"
          >
            <span className="flex items-center gap-2"><FileText className="w-4 h-4" />All Expenses</span>
          </button>}
          {canSeePnl && <button
            onClick={() => setActiveTab('pnl')}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all ${activeTab === 'pnl' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            data-testid="tab-pnl"
          >
            <span className="flex items-center gap-2"><BarChart2 className="w-4 h-4" />School P&amp;L Sheet</span>
          </button>}
          {fullExpensesAccess && <button
            onClick={() => setActiveTab('monthly-fixed')}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all ${activeTab === 'monthly-fixed' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            data-testid="tab-monthly-fixed"
          >
            <span className="flex items-center gap-2"><IndianRupee className="w-4 h-4" />Monthly Fixed Expenses</span>
          </button>}
          {fullExpensesAccess && <button
            onClick={() => setActiveTab('b2c-pnl')}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all ${activeTab === 'b2c-pnl' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            data-testid="tab-b2c-pnl"
          >
            <span className="flex items-center gap-2"><TrendingUp className="w-4 h-4" />B2C P&amp;L</span>
          </button>}
          {fullExpensesAccess && <button
            onClick={() => setActiveTab('projects-pnl')}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all ${activeTab === 'projects-pnl' ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            data-testid="tab-projects-pnl"
          >
            <span className="flex items-center gap-2"><Layers className="w-4 h-4" />Projects P&amp;L</span>
          </button>}
        </div>

        {activeTab === 'monthly-fixed' ? (
          <MonthlyFixedExpensesTab />
        ) : activeTab === 'b2c-pnl' ? (
          <B2CPnLTab />
        ) : activeTab === 'projects-pnl' ? (
          <ProjectsPnLTab />
        ) : activeTab === 'pnl' ? (
          <PnLSheet data={pnlData} loading={pnlLoading} getAuthHeaders={getAuthHeaders} onRefresh={fetchPnl} />
        ) : loading ? (
          <LoadingSpinner text="Loading expenses..." />
        ) : (<>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-[#1E3A5F] to-[#2a5a8f] rounded-xl p-5 text-white">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-lg">
              <DollarSign className="w-6 h-6" />
            </div>
            <div>
              <p className="text-white/80 text-sm">Total Expenses</p>
              <p className="text-2xl font-bold" data-testid="expenses-grand-total">{formatCurrency(summary.grand_total)}</p>
              {(summary.gst_total > 0) && (
                <p className="text-[11px] text-white/75 mt-0.5">
                  Subtotal {formatCurrency(summary.base_total)} + GST {formatCurrency(summary.gst_total)}
                </p>
              )}
            </div>
          </div>
        </div>
        
        <div className="bg-white rounded-xl p-5 shadow-sm border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100 rounded-lg">
              <Building2 className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <p className="text-slate-600 text-sm">Schools with Expenses</p>
              <p className="text-2xl font-bold text-slate-800">{summary.schools?.length || 0}</p>
            </div>
          </div>
        </div>
        
        <div className="bg-white rounded-xl p-5 shadow-sm border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-green-100 rounded-lg">
              <BarChart3 className="w-6 h-6 text-green-600" />
            </div>
            <div>
              <p className="text-slate-600 text-sm">Total Entries</p>
              <p className="text-2xl font-bold text-slate-800">{totalExpenses}</p>
            </div>
          </div>
        </div>
        
        <div className="bg-white rounded-xl p-5 shadow-sm border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-purple-100 rounded-lg">
              <TrendingUp className="w-6 h-6 text-purple-600" />
            </div>
            <div>
              <p className="text-slate-600 text-sm">Avg per School</p>
              <p className="text-2xl font-bold text-slate-800">
                {formatCurrency(summary.schools?.length ? summary.grand_total / summary.schools.length : 0)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl p-4 shadow-sm border">
        <div className="flex flex-wrap gap-4 items-center">
          <div className="flex-1 min-w-[200px]">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input
                placeholder="Search expenses..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>
          
          <select
            value={filters.school_id}
            onChange={(e) => setFilters({...filters, school_id: e.target.value})}
            className="h-10 px-3 border border-slate-200 rounded-lg min-w-[180px]"
          >
            <option value="">All Schools</option>
            {schools.map(school => (
              <option key={school.id} value={school.id}>{school.school_name}</option>
            ))}
          </select>

          <select
            value={filters.project_id}
            onChange={(e) => updateProjectFilter(e.target.value)}
            className="h-10 px-3 border border-slate-200 rounded-lg min-w-[180px]"
            data-testid="expense-filter-project"
          >
            <option value="">All Projects</option>
            <option value="__none__" disabled>—</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <select
            value={filters.category}
            onChange={(e) => setFilters({...filters, category: e.target.value})}
            className="h-10 px-3 border border-slate-200 rounded-lg min-w-[160px]"
          >
            <option value="">All Categories</option>
            {categories.map(cat => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
          
          <Input
            type="date"
            value={filters.start_date}
            onChange={(e) => setFilters({...filters, start_date: e.target.value})}
            className="w-[150px]"
            placeholder="Start Date"
          />
          
          <Input
            type="date"
            value={filters.end_date}
            onChange={(e) => setFilters({...filters, end_date: e.target.value})}
            className="w-[150px]"
            placeholder="End Date"
          />
          
          <Button variant="outline" onClick={clearAllFilters}>
            <X className="w-4 h-4 mr-1" />
            Clear
          </Button>
          
          <Button variant="outline" onClick={fetchData}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Recent Expenses Table */}
      <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
        <div className="p-4 border-b bg-slate-50 flex justify-between items-center">
          <h2 className="font-semibold text-slate-800 flex items-center gap-2">
            <FileText className="w-5 h-5" />
            All Expense Entries
          </h2>
          <div className="flex items-center gap-3">
            {tableFetching && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Searching...
              </span>
            )}
            {selectedIds.length > 0 && (
              <button
                onClick={handleBulkDelete}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700 transition-colors font-medium"
                data-testid="bulk-delete-btn"
              >
                <Trash2 className="w-4 h-4" />
                Delete {selectedIds.length} selected
              </button>
            )}
            <span className="text-sm text-slate-500">{filteredExpenses.length} entries</span>
          </div>
        </div>
        {totalExpenses > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-100 bg-slate-50/70 text-sm" data-testid="expenses-pagination-top">
            <span className="text-slate-600">
              Showing <strong>{Math.min((page - 1) * PAGE_SIZE + 1, totalExpenses)}</strong>–<strong>{Math.min(page * PAGE_SIZE, totalExpenses)}</strong> of <strong>{totalExpenses}</strong> expenses
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading || tableFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                data-testid="expenses-top-prev-page"
              >
                Previous
              </Button>
              <span className="text-xs font-medium text-slate-700 px-2">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading || tableFetching}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                data-testid="expenses-top-next-page"
              >
                Next
              </Button>
            </div>
          </div>
        )}
        
        <div className={`overflow-x-auto ${tableFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
          <table className="w-full min-w-[900px]">
            <thead className="bg-slate-50 border-b">
              <tr>
                <th className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={filteredExpenses.length > 0 && selectedIds.length === filteredExpenses.length}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded border-slate-300 accent-[#1E3A5F] cursor-pointer"
                    data-testid="select-all-expenses"
                  />
                </th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Date</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">School</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Project</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Category</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Description</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Vendor</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Subtotal</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">GST</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Total</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-slate-600">Files</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-slate-600">Status</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filteredExpenses.map((expense) => (
                <tr key={expense.id} className={`hover:bg-slate-50/50 transition-colors ${selectedIds.includes(expense.id) ? 'bg-red-50/40' : ''}`}>
                  <td className="px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(expense.id)}
                      onChange={() => toggleSelect(expense.id)}
                      className="w-4 h-4 rounded border-slate-300 accent-[#1E3A5F] cursor-pointer"
                      data-testid={`select-expense-${expense.id}`}
                    />
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {expense.expense_date ? format(new Date(expense.expense_date), 'dd MMM yyyy') : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-800 text-sm">{expense.school_name}</p>
                    {expense.po_number && (
                      <p className="text-xs text-slate-500">PO: {expense.po_number}</p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {expense.project_name ? (
                      <span
                        className="inline-block text-xs px-2 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 whitespace-nowrap"
                        data-testid={`expense-project-chip-${expense.id}`}
                        title={expense.project_name}
                      >
                        {expense.project_name}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-1 rounded-full whitespace-nowrap ${getCategoryColor(expense.category)}`}>
                      {expense.category_name}
                    </span>
                    {expense.auto_synced && (
                      <span className="ml-1 text-xs text-green-600">⚡</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600 max-w-[220px]">
                    <span className="whitespace-normal break-words leading-snug">{expense.description || '-'}</span>
                    {expense.expense_breakup_type && (
                      <p className="text-xs text-slate-400 mt-0.5">
                        Breakup: {expense.expense_breakup_type === 'per_student' ? `₹${expense.expense_breakup_value}/student` :
                          expense.expense_breakup_type === 'lumpsum' ? `Lumpsum ₹${expense.expense_breakup_value}` :
                          `${expense.expense_breakup_value}%`}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {expense.vendor_name || '-'}
                  </td>
                  <td className="px-4 py-3 text-right text-sm text-slate-700">
                    {expense.subtotal ? formatCurrency(expense.subtotal) : formatCurrency(expense.amount)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {expense.gst_amount > 0 ? (
                      <div>
                        <p className="text-sm font-medium text-slate-700">{formatCurrency(expense.gst_amount)}</p>
                        <p className="text-xs text-slate-500">{expense.gst_type} @ {expense.gst_rate}%</p>
                      </div>
                    ) : (
                      <span className="text-sm text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-800">
                    {expense.grand_total ? formatCurrency(expense.grand_total) : formatCurrency(expense.amount)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-center gap-1 flex-wrap">
                      {isViewableFileUrl(expense.po_pdf_url) && (
                        <a
                          href={proxyFileUrl(expense.po_pdf_url)}
                          onClick={(e) => openExpenseFile(e, expense.po_pdf_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-blue-50 text-blue-600 rounded hover:bg-blue-100"
                          title="View PO"
                        >
                          PO
                        </a>
                      )}
                      {isViewableFileUrl(expense.invoice_file_url) && (
                        <a
                          href={proxyFileUrl(expense.invoice_file_url)}
                          onClick={(e) => openExpenseFile(e, expense.invoice_file_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-green-50 text-green-600 rounded hover:bg-green-100"
                          title="View Invoice"
                        >
                          INV
                        </a>
                      )}
                      {isViewableFileUrl(expense.logistics_bill_url) && (
                        <a
                          href={proxyFileUrl(expense.logistics_bill_url)}
                          onClick={(e) => openExpenseFile(e, expense.logistics_bill_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-amber-50 text-amber-600 rounded hover:bg-amber-100"
                          title="View Logistics Bill"
                        >
                          LB
                        </a>
                      )}
                      {isViewableFileUrl(expense.delivery_proof_url) && (
                        <a
                          href={proxyFileUrl(expense.delivery_proof_url)}
                          onClick={(e) => openExpenseFile(e, expense.delivery_proof_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs px-2 py-1 bg-purple-50 text-purple-600 rounded hover:bg-purple-100"
                          title="View Delivery Proof"
                        >
                          DP
                        </a>
                      )}
                      {!isViewableFileUrl(expense.po_pdf_url) && 
                       !isViewableFileUrl(expense.invoice_file_url) && 
                       !isViewableFileUrl(expense.logistics_bill_url) && 
                       !isViewableFileUrl(expense.delivery_proof_url) && (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className={`text-xs px-2 py-1 rounded-full ${
                      expense.payment_status === 'paid' ? 'bg-green-100 text-green-700' :
                      expense.payment_status === 'partial' ? 'bg-amber-100 text-amber-700' :
                      'bg-slate-100 text-slate-700'
                    }`}>
                      {expense.payment_status || 'pending'}
                    </span>
                    {expense.payment_status === 'partial' && expense.partial_amount_paid && (
                      <p className="text-xs text-amber-600 mt-0.5">Paid: {formatCurrency(expense.partial_amount_paid)}</p>
                    )}
                    {expense.expected_payment_date && expense.payment_status !== 'paid' && (
                      <p className="text-xs text-slate-400 mt-0.5">Due: {format(new Date(expense.expected_payment_date), 'dd MMM yy')}</p>
                    )}
                    {expense.payment_date && (
                      <p className="text-xs text-emerald-700 mt-0.5">Paid: {format(new Date(expense.payment_date), 'dd MMM yy')}</p>
                    )}
                    {expense.payment_month && (
                      <p className="text-[11px] text-indigo-600 mt-0.5">Month: {expense.payment_month}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <button 
                        onClick={() => openEditModal(expense)}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                        title="Edit expense"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button 
                        onClick={() => handleDelete(expense.id)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500 hover:text-red-700"
                        title="Delete expense"
                        data-testid={`delete-expense-${expense.id}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredExpenses.length === 0 && (
                <tr>
                  <td colSpan="12" className="px-4 py-8 text-center text-slate-500">
                    No expenses found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {totalExpenses > 0 && (
          <div className="flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3 border-t border-slate-100 bg-slate-50/70 text-sm" data-testid="expenses-pagination-bottom">
            <span className="text-slate-600 sm:justify-self-start">
              Showing <strong>{Math.min((page - 1) * PAGE_SIZE + 1, totalExpenses)}</strong>–<strong>{Math.min(page * PAGE_SIZE, totalExpenses)}</strong> of <strong>{totalExpenses}</strong> expenses
            </span>
            <div className="flex items-center gap-2 sm:justify-self-center">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading || tableFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                data-testid="expenses-prev-page"
              >
                Previous
              </Button>
              <span className="text-xs font-medium text-slate-700 px-2">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading || tableFetching}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                data-testid="expenses-next-page"
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Expense Modal */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-[#1E3A5F]" />
              {editingExpense ? 'Edit Expense' : 'Add New Expense'}
            </DialogTitle>
          </DialogHeader>
          
          <div className="space-y-4 overflow-y-auto flex-1 pr-2">
            {/* Allocation Type — spent against: B2B, B2C, Project or Office */}
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3" data-testid="expense-allocation">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">Spent Against</label>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { key: 'b2b',     label: 'B2B (School)' },
                  { key: 'b2c',     label: 'B2C (Batches)' },
                  { key: 'project', label: 'Project' },
                  { key: 'office',  label: 'Office' },
                ].map(a => (
                  <button key={a.key} type="button"
                    onClick={() => setExpenseForm({ ...expenseForm, allocation_type: a.key, allocation_ref_id: '', allocation_ref_label: '', allocation_program: '' })}
                    className={`px-2 py-2 rounded-lg text-xs font-semibold border-2 transition ${expenseForm.allocation_type === a.key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'}`}
                    data-testid={`expense-alloc-${a.key}`}>
                    {a.label}
                  </button>
                ))}
              </div>
              {expenseForm.allocation_type === 'b2c' && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <select value={expenseForm.allocation_program}
                    onChange={(e) => setExpenseForm({ ...expenseForm, allocation_program: e.target.value, allocation_ref_id: '', allocation_ref_label: '' })}
                    className="w-full h-9 px-2 border border-slate-200 rounded-md text-sm bg-white"
                    data-testid="expense-alloc-program">
                    <option value="">Select program…</option>
                    <option value="future_skills">Future Skills</option>
                    <option value="student_crm">Student CRM</option>
                    <option value="summer_camp">Summer Camp</option>
                  </select>
                  {expenseForm.allocation_program === 'future_skills' && (
                    <select value={expenseForm.allocation_ref_id}
                      onChange={(e) => {
                        const b = fsBatchesForAlloc.find(x => x.id === e.target.value);
                        setExpenseForm({ ...expenseForm, allocation_ref_id: e.target.value, allocation_ref_label: b ? `${b.name} · ${b.center_name || ''}` : '' });
                      }}
                      className="w-full h-9 px-2 border border-slate-200 rounded-md text-sm bg-white"
                      data-testid="expense-alloc-fs-batch">
                      <option value="">Select FS batch…</option>
                      {fsBatchesForAlloc.map(b => (
                        <option key={b.id} value={b.id}>{b.name} · {b.center_name || 'no centre'}</option>
                      ))}
                    </select>
                  )}
                  {(expenseForm.allocation_program === 'student_crm' || expenseForm.allocation_program === 'summer_camp') && (
                    <input type="text" placeholder={expenseForm.allocation_program === 'student_crm' ? 'Cohort / skill batch name' : 'Camp week / cohort name'}
                      value={expenseForm.allocation_ref_label}
                      onChange={(e) => setExpenseForm({ ...expenseForm, allocation_ref_label: e.target.value })}
                      className="w-full h-9 px-2 border border-slate-200 rounded-md text-sm"
                      data-testid="expense-alloc-cohort-name" />
                  )}
                </div>
              )}
            </div>

            {/* School Selection - Searchable */}
            <div ref={schoolDropdownRef} className="relative">
              <label className="block text-sm font-medium text-slate-700 mb-1">School <span className="text-slate-400 font-normal">(optional)</span></label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={schoolSearch}
                  onChange={(e) => {
                    setSchoolSearch(e.target.value);
                    setShowSchoolDropdown(true);
                    if (!e.target.value) setExpenseForm(prev => ({ ...prev, school_id: '' }));
                  }}
                  onFocus={() => setShowSchoolDropdown(true)}
                  placeholder="Search and select school..."
                  className="w-full h-10 pl-9 pr-8 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/30"
                  data-testid="school-search-input"
                />
                {schoolSearch && (
                  <button
                    type="button"
                    onClick={() => { setSchoolSearch(''); setExpenseForm(prev => ({ ...prev, school_id: '' })); }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {showSchoolDropdown && (
                <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                  {schools
                    .filter(s => s.school_name?.toLowerCase().includes(schoolSearch.toLowerCase()))
                    .slice(0, 20)
                    .map(school => (
                      <button
                        key={school.id}
                        type="button"
                        onClick={() => {
                          setExpenseForm(prev => ({ ...prev, school_id: school.id }));
                          setSchoolSearch(school.school_name);
                          setShowSchoolDropdown(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-50 transition-colors ${expenseForm.school_id === school.id ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-700'}`}
                      >
                        {school.school_name}
                      </button>
                    ))
                  }
                  {schools.filter(s => s.school_name?.toLowerCase().includes(schoolSearch.toLowerCase())).length === 0 && (
                    <p className="px-3 py-2 text-sm text-slate-400">No schools found</p>
                  )}
                </div>
              )}
            </div>

            {/* Project Selection — optional. Empty = general expense. */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Project <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <select
                value={expenseForm.project_id}
                onChange={(e) => setExpenseForm({ ...expenseForm, project_id: e.target.value })}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/30"
                data-testid="expense-project-select"
              >
                <option value="">— No project (general expense) —</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              {expenseForm.project_id && (
                <p className="text-[11px] text-slate-500 mt-1">
                  This expense will appear on the linked project&apos;s Expenses tab.
                </p>
              )}
            </div>

            {/* Category Selection */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Expense Category *</label>
              <select
                value={expenseForm.category}
                onChange={(e) => setExpenseForm({...expenseForm, category: e.target.value})}
                className="w-full h-10 px-3 border border-slate-200 rounded-lg"
              >
                <option value="">Select Category</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            
            {/* Amount and Date */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  {expenseForm.gst_input_mode !== 'none' && expenseForm.gst_treatment === 'inclusive'
                    ? 'Total Amount (Incl. GST) (₹) *'
                    : 'Base Amount (Excl. GST) (₹) *'}
                </label>
                <Input
                  type="number"
                  value={expenseForm.amount}
                  onChange={(e) => setExpenseForm({...expenseForm, amount: e.target.value})}
                  placeholder="0"
                  data-testid="expense-amount-input"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Expense Date *</label>
                <Input
                  type="date"
                  value={expenseForm.expense_date}
                  onChange={(e) => setExpenseForm({...expenseForm, expense_date: e.target.value})}
                />
              </div>
            </div>

            {/* GST Option (% or Amount) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5" data-testid="expense-gst-section">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-sm font-medium text-slate-700">GST (Optional)</label>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  {[
                    { key: 'none', label: 'No GST' },
                    { key: 'percentage', label: 'GST %' },
                    { key: 'amount', label: 'GST Amount (₹)' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setExpenseForm({
                        ...expenseForm,
                        gst_input_mode: opt.key,
                        ...(opt.key === 'none' ? { gst_rate: '', gst_amount: '', gst_treatment: 'exclusive' } : {}),
                      })}
                      data-testid={`expense-gst-mode-${opt.key}`}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        expenseForm.gst_input_mode === opt.key
                          ? 'bg-[#1E3A5F] text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {expenseForm.gst_input_mode !== 'none' && (
                <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-slate-200/70">
                  <span className="text-xs font-medium text-slate-600">GST Calculation:</span>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                    {[
                      { key: 'exclusive', label: 'Exclusive (Base + GST)' },
                      { key: 'inclusive', label: 'Inclusive (Total incl. GST)' },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setExpenseForm({ ...expenseForm, gst_treatment: opt.key })}
                        data-testid={`expense-gst-treatment-${opt.key}`}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                          (expenseForm.gst_treatment || 'exclusive') === opt.key
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {expenseForm.gst_input_mode === 'percentage' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">GST Percentage (%)</label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={expenseForm.gst_rate}
                        onChange={(e) => setExpenseForm({ ...expenseForm, gst_rate: e.target.value })}
                        placeholder="e.g. 18"
                        data-testid="expense-gst-rate-input"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">GST Type</label>
                      <select
                        value={expenseForm.gst_type || 'GST'}
                        onChange={(e) => setExpenseForm({ ...expenseForm, gst_type: e.target.value })}
                        className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm"
                        data-testid="expense-gst-type-select"
                      >
                        <option value="GST">GST</option>
                        <option value="IGST">IGST</option>
                        <option value="CGST+SGST">CGST + SGST</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] text-slate-500">Quick %:</span>
                    {['5', '12', '18', '28'].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setExpenseForm({ ...expenseForm, gst_rate: pct })}
                        className={`text-[11px] px-2 py-0.5 rounded border ${
                          String(expenseForm.gst_rate) === pct
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {expenseForm.gst_input_mode === 'amount' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">GST Amount (₹)</label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={expenseForm.gst_amount}
                      onChange={(e) => setExpenseForm({ ...expenseForm, gst_amount: e.target.value })}
                      placeholder="0"
                      data-testid="expense-gst-amount-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">GST Type</label>
                    <select
                      value={expenseForm.gst_type || 'GST'}
                      onChange={(e) => setExpenseForm({ ...expenseForm, gst_type: e.target.value })}
                      className="w-full h-10 px-3 border border-slate-200 rounded-lg bg-white text-sm"
                      data-testid="expense-gst-type-select"
                    >
                      <option value="GST">GST</option>
                      <option value="IGST">IGST</option>
                      <option value="CGST+SGST">CGST + SGST</option>
                    </select>
                  </div>
                </div>
              )}

              {expenseForm.gst_input_mode !== 'none' && (() => {
                const { base, gstVal, rateVal, grandTotal } = computeExpenseGst();
                return (
                  <div className="flex items-center justify-between text-xs bg-white border border-slate-200 rounded-md px-3 py-2 text-slate-600" data-testid="expense-gst-preview">
                    <span>Base: <strong>{formatCurrency(base)}</strong></span>
                    <span>GST{rateVal > 0 ? ` (${rateVal}%)` : ''}: <strong>{formatCurrency(gstVal)}</strong></span>
                    <span className="text-[#1E3A5F]">Total: <strong>{formatCurrency(grandTotal)}</strong></span>
                  </div>
                );
              })()}
            </div>

            {/* Expected Payment Date */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Expected Payment Date</label>
              <Input
                type="date"
                value={expenseForm.expected_payment_date}
                onChange={(e) => setExpenseForm({...expenseForm, expected_payment_date: e.target.value})}
                data-testid="expected-payment-date-input"
              />
            </div>
            
            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
              <Textarea
                value={expenseForm.description}
                onChange={(e) => setExpenseForm({...expenseForm, description: e.target.value})}
                placeholder="Full description of the expense"
                rows={2}
              />
            </div>

            {/* Expense Breakup */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Expense Breakup</label>
              <div className="flex gap-2">
                <select
                  value={expenseForm.expense_breakup_type}
                  onChange={(e) => setExpenseForm({...expenseForm, expense_breakup_type: e.target.value})}
                  className="h-10 px-3 border border-slate-200 rounded-lg text-sm flex-1"
                  data-testid="breakup-type-select"
                >
                  <option value="">Select Type</option>
                  <option value="per_student">Amount per Student</option>
                  <option value="lumpsum">Lumpsum</option>
                  <option value="percentage">Percentage (%)</option>
                </select>
                {expenseForm.expense_breakup_type && (
                  <Input
                    type="number"
                    value={expenseForm.expense_breakup_value}
                    onChange={(e) => setExpenseForm({...expenseForm, expense_breakup_value: e.target.value})}
                    placeholder={expenseForm.expense_breakup_type === 'percentage' ? '0%' : '₹0'}
                    className="w-28"
                    data-testid="breakup-value-input"
                  />
                )}
              </div>
            </div>
            
            {/* Vendor and Invoice */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Vendor Name</label>
                <Input
                  value={expenseForm.vendor_name}
                  onChange={(e) => setExpenseForm({...expenseForm, vendor_name: e.target.value})}
                  placeholder="Vendor/Supplier name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Invoice Number (max 16)</label>
                <Input
                  maxLength={16}
                  value={expenseForm.invoice_number}
                  onChange={(e) => setExpenseForm({...expenseForm, invoice_number: e.target.value.slice(0, 16)})}
                  placeholder="INV-001"
                />
              </div>
            </div>
            
            {/* Payment Status and Mode */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Payment Status</label>
                <select
                  value={expenseForm.payment_status}
                  onChange={(e) => setExpenseForm({...expenseForm, payment_status: e.target.value})}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                  data-testid="payment-status-select"
                >
                  <option value="pending">Pending</option>
                  <option value="partial">Partial</option>
                  <option value="paid">Paid</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Payment Mode</label>
                <select
                  value={expenseForm.payment_mode}
                  onChange={(e) => setExpenseForm({...expenseForm, payment_mode: e.target.value})}
                  className="w-full h-10 px-3 border border-slate-200 rounded-lg"
                >
                  <option value="">Select Mode</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="upi">UPI</option>
                  <option value="cheque">Cheque</option>
                  <option value="card">Card</option>
                </select>
              </div>
            </div>

            {/* Date of Payment and Which Month Payment */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Date of Payment</label>
                <Input
                  type="date"
                  value={expenseForm.payment_date}
                  onChange={(e) => {
                    const pd = e.target.value;
                    const prevAuto = (expenseForm.payment_date || expenseForm.expense_date || '').slice(0, 7);
                    const nextMonth = (!expenseForm.payment_month || expenseForm.payment_month === prevAuto) && pd
                      ? pd.slice(0, 7)
                      : expenseForm.payment_month;
                    setExpenseForm({ ...expenseForm, payment_date: pd, payment_month: nextMonth });
                  }}
                  data-testid="payment-date-input"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Payment Month (Which Month)</label>
                <Input
                  type="month"
                  value={expenseForm.payment_month}
                  onChange={(e) => setExpenseForm({ ...expenseForm, payment_month: e.target.value })}
                  data-testid="payment-month-input"
                />
              </div>
            </div>

            {/* Partial Payment Details - shown only when status is 'partial' */}
            {expenseForm.payment_status === 'partial' && (
              <div className="grid grid-cols-2 gap-4 p-3 bg-amber-50 rounded-lg border border-amber-200">
                <div>
                  <label className="block text-sm font-medium text-amber-700 mb-1">Partial Amount Paid (₹)</label>
                  <Input
                    type="number"
                    value={expenseForm.partial_amount_paid}
                    onChange={(e) => setExpenseForm({...expenseForm, partial_amount_paid: e.target.value})}
                    placeholder="0"
                    data-testid="partial-amount-input"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-amber-700 mb-1">Date Paid</label>
                  <Input
                    type="date"
                    value={expenseForm.partial_payment_date}
                    onChange={(e) => setExpenseForm({...expenseForm, partial_payment_date: e.target.value})}
                    data-testid="partial-payment-date-input"
                  />
                </div>
              </div>
            )}

            {/* Invoice Upload */}
            {(
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Upload Invoice Document</label>
                <div className="space-y-2">
                  {expenseForm.invoice_file_url ? (
                    <div className="flex items-center gap-2 p-2 bg-green-50 border border-green-200 rounded-lg">
                      <Paperclip className="w-4 h-4 text-green-600 flex-shrink-0" />
                      <a href={proxyFileUrl(expenseForm.invoice_file_url)} onClick={(e) => openExpenseFile(e, expenseForm.invoice_file_url)} target="_blank" rel="noopener noreferrer"
                         className="text-sm text-green-700 hover:underline truncate flex-1" data-testid="edit-view-invoice-link">
                        View Invoice
                      </a>
                      <button
                        type="button"
                        onClick={() => setExpenseForm(prev => ({ ...prev, invoice_file_url: '' }))}
                        className="text-slate-400 hover:text-red-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <label className="flex items-center gap-2 px-3 py-2 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 transition-colors">
                      <Upload className="w-4 h-4 text-slate-400" />
                      <span className="text-sm text-slate-500">
                        {invoiceUploading ? 'Uploading...' : 'Click to upload (PDF, image, max 10MB)'}
                      </span>
                      <input
                        type="file"
                        className="hidden"
                        accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                        onChange={handleInvoiceUpload}
                        disabled={invoiceUploading}
                        data-testid="invoice-file-input"
                      />
                    </label>
                  )}
                </div>
              </div>
            )}
            
            {/* Notes */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Additional Notes</label>
              <Textarea
                value={expenseForm.notes}
                onChange={(e) => setExpenseForm({...expenseForm, notes: e.target.value})}
                placeholder="Any additional notes..."
                rows={2}
              />
            </div>
          </div>
          
          <div className="flex gap-3 pt-4 border-t mt-4">
            <Button variant="outline" onClick={() => setShowAddModal(false)} className="flex-1">
              Cancel
            </Button>
            <Button onClick={handleSubmit} className="flex-1 bg-[#1E3A5F]">
              {editingExpense ? 'Update Expense' : 'Add Expense'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Import Expenses (Excel / CSV) Modal */}
      <Dialog open={showImportModal} onOpenChange={(open) => { if (!importingExpenses) { setShowImportModal(open); if (!open) resetImportState(); } }}>
        <DialogContent className="max-w-3xl max-h-[88vh] flex flex-col" data-testid="import-expenses-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="w-5 h-5 text-blue-600" />
              Import Expenses (Excel / CSV)
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 overflow-y-auto flex-1 pr-1">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-blue-50 border border-blue-200">
              <div className="text-xs text-blue-900">
                <p className="font-semibold">Upload `.xlsx`, `.xls`, or `.csv`</p>
                <p className="text-blue-700 mt-0.5">Works with the sample template or files exported from Export CSV.</p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => downloadExpenseTemplate('xlsx')}
                  className="h-8 text-xs bg-white text-blue-700 border-blue-300 hover:bg-blue-100"
                  data-testid="download-expense-xlsx-template"
                >
                  <Download className="w-3.5 h-3.5 mr-1" /> Excel Template
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => downloadExpenseTemplate('csv')}
                  className="h-8 text-xs bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  data-testid="download-expense-csv-template"
                >
                  <Download className="w-3.5 h-3.5 mr-1" /> CSV Sample
                </Button>
              </div>
            </div>

            {!importParsed ? (
              <label className="flex flex-col items-center justify-center gap-2 p-8 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-slate-50/70 transition-colors">
                <Upload className="w-8 h-8 text-slate-400" />
                <span className="text-sm font-medium text-slate-700">Click to select Excel (.xlsx, .xls) or CSV file</span>
                <span className="text-xs text-slate-400">Columns: Expense Date, School Name, Project Name, Category, Vendor, Description, Subtotal, GST % / Amount, Total, Payment Status</span>
                <input
                  ref={importFileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleImportFileSelect}
                  className="hidden"
                  data-testid="import-expenses-file-input"
                />
              </label>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-sm">
                    <FileText className="w-4 h-4 text-blue-600" />
                    <span className="font-semibold text-slate-800">{importParsed.fileName}</span>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={resetImportState} disabled={importingExpenses} className="h-7 text-xs text-slate-600">
                    <X className="w-3.5 h-3.5 mr-1" /> Choose another file
                  </Button>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                    <p className="text-[11px] uppercase font-semibold text-emerald-700">Ready to Import</p>
                    <p className="text-lg font-bold text-emerald-800">{importParsed.validRows.length} rows</p>
                  </div>
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
                    <p className="text-[11px] uppercase font-semibold text-blue-700">Total Amount</p>
                    <p className="text-lg font-bold text-blue-800">{formatCurrency(importParsed.totalAmount)}</p>
                  </div>
                  <div className={`p-3 rounded-lg border ${importParsed.invalidRows.length ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                    <p className={`text-[11px] uppercase font-semibold ${importParsed.invalidRows.length ? 'text-amber-700' : 'text-slate-500'}`}>Skipped / Issues</p>
                    <p className={`text-lg font-bold ${importParsed.invalidRows.length ? 'text-amber-800' : 'text-slate-700'}`}>{importParsed.invalidRows.length} rows</p>
                  </div>
                </div>

                {importResult && (
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900" data-testid="import-expenses-result">
                    <p className="font-semibold">{importResult.message}</p>
                    {importResult.errors?.length > 0 && (
                      <ul className="mt-1 list-disc list-inside text-amber-800">
                        {importResult.errors.slice(0, 5).map((er, i) => (
                          <li key={i}>Row {er.row}: {er.reason}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="border rounded-xl overflow-hidden">
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100 sticky top-0 text-[11px] uppercase text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2">#</th>
                          <th className="px-2.5 py-2">Date</th>
                          <th className="px-2.5 py-2">School / Project</th>
                          <th className="px-2.5 py-2">Category</th>
                          <th className="px-2.5 py-2">Vendor / Desc</th>
                          <th className="px-2.5 py-2 text-right">Subtotal</th>
                          <th className="px-2.5 py-2 text-right">GST</th>
                          <th className="px-2.5 py-2 text-right">Total</th>
                          <th className="px-2.5 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {importParsed.rows.slice(0, 100).map((r) => (
                          <tr key={r.rowNum} className={r.valid ? 'bg-white' : 'bg-amber-50/70 text-amber-800'}>
                            <td className="px-2.5 py-1.5 font-mono text-[11px]">{r.rowNum}</td>
                            {r.valid ? (
                              <>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">{r.payload.expense_date}</td>
                                <td className="px-2.5 py-1.5">
                                  <div className="font-medium text-slate-800">{r.displaySchool}</div>
                                  {r.displayProject !== '—' && <div className="text-[10px] text-indigo-600">{r.displayProject}</div>}
                                </td>
                                <td className="px-2.5 py-1.5">{r.displayCategory}</td>
                                <td className="px-2.5 py-1.5 max-w-[180px] truncate" title={`${r.displayVendor} · ${r.displayDesc}`}>
                                  {r.displayVendor !== '—' ? r.displayVendor : r.displayDesc}
                                </td>
                                <td className="px-2.5 py-1.5 text-right">{formatCurrency(r.payload.subtotal)}</td>
                                <td className="px-2.5 py-1.5 text-right">{r.payload.gst_amount > 0 ? formatCurrency(r.payload.gst_amount) : '-'}</td>
                                <td className="px-2.5 py-1.5 text-right font-semibold">{formatCurrency(r.payload.grand_total)}</td>
                                <td className="px-2.5 py-1.5 capitalize">{r.payload.payment_status}</td>
                              </>
                            ) : (
                              <td colSpan={8} className="px-2.5 py-1.5 text-amber-700 font-medium">
                                Skipped — {r.error} {r.rawDesc ? `(${r.rawDesc})` : ''}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {importParsed.rows.length > 100 && (
                    <div className="px-3 py-1.5 bg-slate-50 border-t text-[11px] text-slate-500">
                      Showing first 100 of {importParsed.rows.length} rows.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-4 border-t mt-2">
            <span className="text-xs text-slate-500">{importProgress}</span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={importingExpenses}
                onClick={() => { setShowImportModal(false); resetImportState(); }}
              >
                {importResult ? 'Close' : 'Cancel'}
              </Button>
              {!importResult && (
                <Button
                  type="button"
                  disabled={!importParsed?.validRows?.length || importingExpenses}
                  onClick={handleImportSubmit}
                  className="bg-[#1E3A5F] hover:bg-[#2a4a6f]"
                  data-testid="confirm-import-expenses-btn"
                >
                  <Upload className="w-4 h-4 mr-2" />
                  {importingExpenses ? 'Importing…' : `Import ${importParsed?.validRows?.length || 0} Expense(s)`}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
      </>) /* end expenses tab */}
      </div>
    </AdminLayout>
  );
};

// ─── P&L Sheet Component ──────────────────────────────────────────────────────
const fmt  = (v) => v == null ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const pct  = (v) => (v == null || v === 0) ? '' : `${v}%`;

const statusBadge = (s) => {
  const map = { 'Paid': 'bg-green-100 text-green-700', 'Partially Paid': 'bg-yellow-100 text-yellow-700', 'Pending': 'bg-red-100 text-red-600' };
  return <span className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${map[s] || 'bg-slate-100 text-slate-600'}`}>{s}</span>;
};

const CostCell = ({ amount, p }) => (
  <td className="px-3 py-2.5 text-right border-l border-slate-100">
    <div className="text-slate-700 font-medium">{fmt(amount)}</div>
    {amount > 0 && <div className="text-[10px] text-slate-400">{pct(p)}</div>}
  </td>
);

const PnLSheet = ({ data, loading, getAuthHeaders, onRefresh }) => {
  const [search, setSearch]           = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [showSyncModal, setShowSyncModal] = useState(false);

  if (loading) return (
    <div className="flex items-center justify-center py-24">
      <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[#1E3A5F]" />
    </div>
  );
  if (!data) return (
    <div className="text-center py-24 text-slate-400">Click "Refresh" to load the P&L sheet.</div>
  );

  const { rows, totals, cost_keys, checkin_sync } = data;
  const STATUS_OPTIONS = ['All', 'Paid', 'Partially Paid', 'Pending'];
  const filtered = rows.filter(r => {
    const ok1 = !search || r.school_name.toLowerCase().includes(search.toLowerCase());
    const ok2 = statusFilter === 'All' || r.payment_status === statusFilter;
    return ok1 && ok2;
  });

  const COST_ICONS = {
    kit_cost:               <Package className="w-3 h-3" />,
    logistics_cost:         <Truck className="w-3 h-3" />,
    books_cost:             <BookOpen className="w-3 h-3" />,
    printing_certification: <Award className="w-3 h-3" />,
    teacher_cost:           <Users className="w-3 h-3" />,
    school_share:           <Briefcase className="w-3 h-3" />,
    gp_share:               <Handshake className="w-3 h-3" />,
    payment_gateway:        <CreditCard className="w-3 h-3" />,
  };

  const rowBg = (i) => i % 2 === 0 ? 'bg-white' : 'bg-slate-50';

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Net Revenue',   val: totals.net_revenue,  sub: null,               color: 'from-[#1E3A5F] to-[#2a5a8f]' },
          { label: 'Total Received',val: totals.received,     sub: null,               color: 'from-green-700 to-green-500' },
          { label: 'Total Costs',   val: totals.total_costs,  sub: `${totals.misc_pct ?? 0}% misc`, color: 'from-orange-600 to-orange-400' },
          { label: 'Gross Profit',  val: totals.gross_profit, sub: pct(totals.gp_pct), color: totals.gross_profit >= 0 ? 'from-emerald-700 to-emerald-500' : 'from-red-700 to-red-500' },
        ].map(c => (
          <div key={c.label} className={`bg-gradient-to-br ${c.color} rounded-xl p-4 text-white`}>
            <p className="text-white/70 text-xs font-medium mb-1">{c.label}</p>
            <p className="text-xl font-bold">{fmt(c.val)}</p>
            {c.sub && <p className="text-white/60 text-xs mt-0.5">{c.sub} of Net Rev</p>}
          </div>
        ))}
      </div>

      {/* Search + Status Filter */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search school..."
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            data-testid="pnl-search"
          />
        </div>
        <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
          {STATUS_OPTIONS.map(s => (
            <button key={s} onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${statusFilter === s ? 'bg-white text-[#1E3A5F] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
              {s}
            </button>
          ))}
        </div>
        {checkin_sync && (
            <button
              onClick={() => setShowSyncModal(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 whitespace-nowrap"
              data-testid="pnl-checkin-sync-btn"
              title="CheckIn Educator Earnings synced into Teacher Cost"
            >
              <Users className="w-3.5 h-3.5" />
              CheckIn: {fmt(checkin_sync.total_teacher_cost)} · {checkin_sync.matched_schools} schools
              {checkin_sync.unmatched?.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-200 text-amber-900">
                  {checkin_sync.unmatched.length} unmatched
                </span>
              )}
            </button>
        )}
            <button
              onClick={async () => {
                if (!window.confirm('Materialize every educator\'s monthly salary from CheckIn into the Expenses ledger?\n\n• One line item per (educator × school × month)\n• Dated the 7th of the following month\n• Backfill from April 2026\n• Safe to re-run — existing rows are updated, not duplicated')) return;
                try {
                  const r = await fetchClient.post(`${API}/school-expenses/import-educator-salaries?since_month=2026-04`, {}, { headers: getAuthHeaders() });
                  toast.success(`Materialized ${r.data.inserted} new + updated ${r.data.updated} (₹${(r.data.total_amount).toLocaleString('en-IN')}) — expense_date set to 7th of each following month.`);
                  onRefresh();
                } catch (e) {
                  toast.error(e?.response?.data?.detail || 'Materialize failed');
                }
              }}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 whitespace-nowrap"
              data-testid="pnl-materialize-salaries-btn"
              title="Create school_expenses line items — one per (educator × school × month), dated 7th of next month. Cron runs monthly on the 7th automatically."
            >
              <Users className="w-3.5 h-3.5" />
              Sync Expenses (Educator Salaries)
            </button>
      </div>

      {showSyncModal && checkin_sync && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowSyncModal(false)}>
          <div className="bg-white rounded-xl max-w-2xl w-full max-h-[80vh] overflow-hidden shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4 border-b flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-slate-900">CheckIn Sync — Educator Earnings</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {fmt(checkin_sync.total_teacher_cost)} across {checkin_sync.matched_schools} matched schools
                  {' · '}{checkin_sync.educators} educators
                </div>
              </div>
              <button onClick={() => setShowSyncModal(false)} className="p-1.5 rounded hover:bg-slate-100" data-testid="close-sync-modal">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto max-h-[65vh]">
              {checkin_sync.unmatched?.length > 0 ? (
                <>
                  <div className="text-xs font-semibold text-amber-700 mb-2">
                    Unmatched Earnings ({checkin_sync.unmatched.length}) — not counted in P&L
                  </div>
                  <div className="border rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-3 py-2 text-left">Educator</th>
                          <th className="px-3 py-2 text-left">CheckIn School</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2 text-left">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {checkin_sync.unmatched.map((u, i) => (
                          <tr key={i} className="border-t">
                            <td className="px-3 py-2 text-slate-700">{u.educator_name || <span className="text-slate-400 italic">unknown</span>}</td>
                            <td className="px-3 py-2 text-slate-700">{u.school_name || <span className="text-slate-400 italic">no timetable</span>}</td>
                            <td className="px-3 py-2 text-right font-medium">{fmt(u.amount)}</td>
                            <td className="px-3 py-2">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                u.reason === 'no_timetable' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                              }`}>
                                {u.reason === 'no_timetable' ? 'No timetable' : 'School not in CRM'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-3">
                    Tip: Fix "No timetable" earnings by linking the educator's timetable in the CheckIn Panel. Fix "School not in CRM" by onboarding the school in the School Inquiries page (make sure the name matches exactly).
                  </p>
                </>
              ) : (
                <div className="text-center text-slate-400 py-8">All CheckIn earnings matched to schools ✓</div>
              )}
            </div>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border p-12 text-center text-slate-400">
          {rows.length === 0 ? 'No school payment data found.' : 'No schools match your search or filter.'}
        </div>
      ) : (
        <div className="bg-white rounded-xl border overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 1700 }}>
              <thead>
                <tr className="bg-[#1E3A5F] text-white text-xs">
                  <th rowSpan={2} className="px-4 py-3 text-left sticky left-0 bg-[#1E3A5F] z-20 min-w-[190px] border-r border-white/20">School</th>
                  <th colSpan={5} className="px-2 py-2 text-center border-l border-white/20 bg-[#1e4a8f]">Revenue</th>
                  <th colSpan={3} className="px-2 py-2 text-center border-l border-white/20 bg-[#0f5a3f]">Collections</th>
                  <th colSpan={cost_keys.length + 1} className="px-2 py-2 text-center border-l border-white/20 bg-[#7c3d12]">Costs (% of Net Rev)</th>
                  <th colSpan={2} className="px-2 py-2 text-center border-l border-white/20 bg-[#1a5e3a]">Profit</th>
                </tr>
                <tr className="bg-slate-100 text-slate-600 text-xs border-b">
                  <th className="px-3 py-2 text-right border-l whitespace-nowrap">Students</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Price/Student</th>
                  <th className="px-3 py-2 text-right font-semibold text-blue-900 whitespace-nowrap">Total Revenue</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">GST</th>
                  <th className="px-3 py-2 text-right font-semibold text-[#1E3A5F] whitespace-nowrap">Net Revenue</th>
                  <th className="px-3 py-2 text-center border-l whitespace-nowrap">Status</th>
                  <th className="px-3 py-2 text-right text-green-700 whitespace-nowrap">Received</th>
                  <th className="px-3 py-2 text-right text-red-600 whitespace-nowrap">Receivable</th>
                  {cost_keys.map(([k, label]) => (
                    <th key={k} className="px-3 py-2 text-right border-l text-orange-700 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">{COST_ICONS[k]}{label}</div>
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right border-l text-slate-500 whitespace-nowrap">Misc</th>
                  <th className="px-3 py-2 text-right border-l font-semibold text-emerald-700 whitespace-nowrap">Gross Profit</th>
                  <th className="px-3 py-2 text-right text-emerald-700 whitespace-nowrap">% Rev</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row, i) => (
                  <tr key={row.school_id} className={`border-b border-slate-100 hover:bg-blue-50/40 transition-colors ${rowBg(i)}`}>
                    {/* Sticky school name — explicit solid bg prevents transparency overlap */}
                    <td className={`px-4 py-2.5 font-medium text-slate-800 sticky left-0 z-10 border-r border-slate-200 ${rowBg(i)}`}>
                      {row.school_name}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600 border-l">
                      {row.student_count || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{row.price_per_student ? fmt(row.price_per_student) : '—'}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-blue-800">{fmt(row.total_revenue)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-500">{row.gst > 0 ? fmt(row.gst) : <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-[#1E3A5F]">{fmt(row.net_revenue)}</td>
                    <td className="px-3 py-2.5 text-center border-l">{statusBadge(row.payment_status)}</td>
                    <td className="px-3 py-2.5 text-right text-green-700 font-medium">
                      {fmt(row.received)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {row.receivable > 0 ? <span className="text-red-600">{fmt(row.receivable)}</span> : <span className="text-green-600 font-medium text-xs">✓ Cleared</span>}
                    </td>
                    {cost_keys.map(([k]) => {
                      const c = row.costs?.[k] || {};
                      return <CostCell key={k} amount={c.amount || 0} p={c.pct || 0} />;
                    })}
                    <CostCell amount={row.misc_cost} p={row.misc_pct} />
                    <td className={`px-3 py-2.5 text-right font-bold border-l ${row.gross_profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {fmt(row.gross_profit)}
                    </td>
                    <td className={`px-3 py-2.5 text-right text-xs font-semibold ${row.gp_pct >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                      {pct(row.gp_pct)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#1E3A5F] text-white font-bold text-sm">
                  <td className="px-4 py-3 sticky left-0 bg-[#1E3A5F] z-10 border-r border-white/20">TOTAL ({filtered.length})</td>
                  <td className="px-3 py-3 text-right border-l">{totals.student_count}</td>
                  <td className="px-3 py-3 text-right text-white/50">—</td>
                  <td className="px-3 py-3 text-right">{fmt(totals.total_revenue)}</td>
                  <td className="px-3 py-3 text-right">{fmt(totals.gst)}</td>
                  <td className="px-3 py-3 text-right">{fmt(totals.net_revenue)}</td>
                  <td className="px-3 py-3 border-l"></td>
                  <td className="px-3 py-3 text-right text-green-300">{fmt(totals.received)}</td>
                  <td className="px-3 py-3 text-right text-red-300">{fmt(totals.receivable)}</td>
                  {cost_keys.map(([k]) => (
                    <td key={k} className="px-3 py-3 text-right border-l">
                      <div>{fmt(totals[k])}</div>
                      <div className="text-white/55 text-[10px]">{pct(totals[`${k}_pct`])}</div>
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right border-l">
                    <div>{fmt(totals.misc_cost)}</div>
                    <div className="text-white/55 text-[10px]">{pct(totals.misc_pct)}</div>
                  </td>
                  <td className="px-3 py-3 text-right border-l text-green-300">{fmt(totals.gross_profit)}</td>
                  <td className="px-3 py-3 text-right text-green-300">{pct(totals.gp_pct)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t text-xs text-slate-400">
            Total Revenue = Net Rev + GST &nbsp;|&nbsp; Price/Student = Net Revenue ÷ Students &nbsp;|&nbsp; % in costs = % of school's Net Revenue &nbsp;|&nbsp; Misc = all unlisted expense categories
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminExpenses;
