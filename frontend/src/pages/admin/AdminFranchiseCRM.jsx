import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import { useFranchiseCRM } from '../../context/FranchiseCRMContext';
import { useNavigate } from 'react-router-dom';
import {
  Building2, Users, Phone, Video, Calendar, Clock, CheckCircle2,
  AlertCircle, Search, Filter, Plus, ChevronLeft, ChevronRight, UserCheck,
  UserPlus, MessageSquare, BarChart3, ArrowUpDown, RefreshCw,
  ExternalLink, Eye, Check, X, Shield, Star, Award, TrendingUp,
  MapPin, Mail, Briefcase, FileText, ChevronDown, Send, ArrowRight,
  Edit, Trash2, CalendarClock, Upload, Download, LayoutGrid, List,
  Ticket, Paperclip, Archive, History, RefreshCcw,
  ClipboardList, CheckSquare, Tag, Globe, Sparkles, Headphones, Bell
} from 'lucide-react';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog';
import { Textarea } from '../../components/ui/textarea';
import { toast } from 'sonner';
import FranchiseNewLeadsTable, { InlineBudgetCell } from './FranchiseNewLeadsTable';
import ScheduleCalendar from '../../components/ScheduleCalendar';
import CitySearch from '../../components/CitySearch';

const STAGES = [
  { value: 'all', label: 'All Leads', dotColor: 'bg-slate-400' },
  { value: 'new', label: 'New Leads', dotColor: 'bg-blue-500' },
  { value: 'demo_scheduled', label: 'Demo Scheduled', dotColor: 'bg-amber-500' },
  { value: 'follow_up', label: 'Follow Up', dotColor: 'bg-teal-500' },
  { value: 'converted', label: 'Converted', dotColor: 'bg-emerald-500' },
  { value: 'lost', label: 'Lost', dotColor: 'bg-rose-500' },
  { value: 'archived', label: 'Archived', dotColor: 'bg-slate-500' },
];

const FRANCHISE_CALENDAR_STATUS_OPTIONS = [
  { value: 'new', label: 'New Leads' },
  { value: 'demo_scheduled', label: 'Demo Scheduled' },
  { value: 'demo_done', label: 'Demo Done' },
  { value: 'follow_up', label: 'Follow Up' },
  { value: 'followup_done', label: 'Follow-up Done' },
  { value: 'converted', label: 'Converted' },
  { value: 'lost', label: 'Lost' },
  { value: 'archived', label: 'Archived' },
];

const getMonthOptions = () => {
  const opts = [];
  const now = new Date();
  for (let i = 0; i < 18; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    opts.push({ value: val, label });
  }
  return opts;
};

const computeDateRange = (preset, monthVal, customFrom, customTo) => {
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = new Date();
  if (preset === 'today') {
    const t = fmt(now);
    return { dateFrom: t, dateTo: t };
  }
  if (preset === 'week') {
    const day = now.getDay();
    const diffToMon = (day + 6) % 7;
    const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMon);
    return { dateFrom: fmt(mon), dateTo: fmt(now) };
  }
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { dateFrom: fmt(start), dateTo: fmt(end) };
  }
  if (preset === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { dateFrom: fmt(start), dateTo: fmt(end) };
  }
  if (preset === 'month' && monthVal) {
    const [y, m] = monthVal.split('-').map(Number);
    if (y && m) {
      return { dateFrom: fmt(new Date(y, m - 1, 1)), dateTo: fmt(new Date(y, m, 0)) };
    }
  }
  if (preset === 'custom') {
    return { dateFrom: customFrom || '', dateTo: customTo || '' };
  }
  return { dateFrom: '', dateTo: '' };
};

const INVESTMENT_BUDGET_OPTIONS = [
  '₹50,000',
  '₹1,00,000',
  '₹1,50,000',
  '₹2,00,000',
  '₹2,50,000',
  '₹3,00,000',
];

export default function AdminFranchiseCRM() {
  const { user } = useAuth();
  const {
    leads,
    loading,
    totalLeads,
    totalAllLeads,
    statusCounts,
    stageCounts,
    assignees,
    loadingAssignees,
    reportsData,
    reportsLoading,
    calendarEvents,
    calendarLoading,
    fetchLeads: fetchLeadsFromContext,
    fetchAssignees: fetchAssigneesFromContext,
    fetchReports: fetchReportsFromContext,
    fetchCalendarEvents,
    downloadSampleTemplate: downloadSampleTemplateBlob,
    createLead,
    updateLead,
    deleteLead,
    assignLead,
    bulkAssignLeads,
    logDemo,
    scheduleDemo,
    scheduleFollowup,
    createTicket,
    addComment,
    updateLeadStatus,
    importExcelLeads,
  } = useFranchiseCRM();
  const navigate = useNavigate();

  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const isGPManager = user?.role === 'growth_partner_manager' || 
                      user?.role_id === '8741cb57-bbae-4cb1-9241-c90a9b54cd6d' ||
                      user?.role_id === '9891080a-1b08-4a84-a447-1fb34e58bf1b' ||
                      ['growth@oll.co', 'parul.mittal1311@gmail.com', 'info@skillba.org'].includes((user?.email || '').toLowerCase()) ||
                      (user?.username || '').toLowerCase() === 'komalmulay' ||
                      (user?.name || '').toLowerCase().includes('komal') ||
                      (user?.role || '').toLowerCase().includes('gp_manager') ||
                      (user?.role || '').toLowerCase().includes('gp manager') ||
                      (user?.role || '').toLowerCase().includes('growth partner manager') ||
                      (user?.designation || '').toLowerCase().includes('gp manager') ||
                      (user?.designation || '').toLowerCase().includes('growth partner manager') ||
                      (user?.permissions || []).includes('franchise_crm');
  const hasAccess = isAdmin || isGPManager;
  const isManager = hasAccess || Boolean(user?.is_manager);
  const isDummyAccount = (user?.email || '').trim().toLowerCase() === 'dummy@oll.co';

  // Sub-navigation tabs: 'leads' | 'dashboard' | 'calendar' | 'reports'
  const [activeSubTab, setActiveSubTab] = useState('leads');
  const [calendarAssignee, setCalendarAssignee] = useState('all');

  // View mode: 'grid' | 'list'
  const [viewMode, setViewMode] = useState('grid');

  // Syncing state
  const [syncingTelecalling, setSyncingTelecalling] = useState(false);

  // Filter & Search state
  const [search, setSearch] = useState('');
  const [selectedStage, setSelectedStage] = useState('new');
  const [selectedAssignee, setSelectedAssignee] = useState('all');
  const [selectedCity, setSelectedCity] = useState('all');
  const [selectedOffering, setSelectedOffering] = useState('all');
  const [sortBy, setSortBy] = useState('newest'); // 'newest' | 'oldest' | 'name_asc' | 'budget_desc'
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Date / Month Filter state (shared across Dashboard, Leads & Reports)
  const monthOptions = useMemo(() => getMonthOptions(), []);
  const [datePreset, setDatePreset] = useState('all'); // 'all' | 'today' | 'week' | 'this_month' | 'last_month' | 'month' | 'custom'
  const [selectedMonth, setSelectedMonth] = useState(() => getMonthOptions()[0]?.value || '');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [reportUserFilter, setReportUserFilter] = useState('all');

  const { dateFrom, dateTo } = useMemo(
    () => computeDateRange(datePreset, selectedMonth, customDateFrom, customDateTo),
    [datePreset, selectedMonth, customDateFrom, customDateTo],
  );

  // Multi-select for bulk assign
  const [selectedLeadIds, setSelectedLeadIds] = useState([]);

  // Modals state
  const [showAddLeadModal, setShowAddLeadModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(null); // lead doc or 'bulk'
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [assignmentNote, setAssignmentNote] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);

  // Edit / Proposal Modal
  const [showEditLeadModal, setShowEditLeadModal] = useState(null);
  const [editLeadForm, setEditLeadForm] = useState({
    name: '', phone: '', email: '', city: '', state: '', occupation: '',
    has_space: 'looking', investment_budget: '₹2,50,000', status: 'new',
    proposal_amount: '', notes: '',
    demo_session_scheduled: false, scheduled_demo_at: '', demo_type: 'offline', demo_link: '',
  });
  const [isCustomEditBudget, setIsCustomEditBudget] = useState(false);
  const [savingEditLead, setSavingEditLead] = useState(false);

  // Meeting Done Modal
  const [showMeetingDoneModal, setShowMeetingDoneModal] = useState(null);
  const [meetingDoneData, setMeetingDoneData] = useState({
    outcome: 'completed', notes: '', interest_level: 'high'
  });
  const [savingMeetingDone, setSavingMeetingDone] = useState(false);

  // Schedule Meeting / Demo Modal
  const [showScheduleMeetingModal, setShowScheduleMeetingModal] = useState(null);
  const [scheduleMeetingData, setScheduleMeetingData] = useState({
    date: '', time: '', type: 'online_meet', link: '', agenda: 'Franchise Model Discussion & Discovery'
  });
  const [savingScheduleMeeting, setSavingScheduleMeeting] = useState(false);

  // Ticket Modal
  const [showTicketModal, setShowTicketModal] = useState(null);
  const [ticketData, setTicketData] = useState({
    subject: '', description: '', priority: 'medium'
  });
  const [savingTicket, setSavingTicket] = useState(false);

  // Followup Modal
  const [showFollowupModal, setShowFollowupModal] = useState(null);
  const [followupTime, setFollowupTime] = useState('');
  const [followupNotes, setFollowupNotes] = useState('');
  const [savingFollowup, setSavingFollowup] = useState(false);

  // Docs Modal
  const [showDocsModal, setShowDocsModal] = useState(null);

  // Mail Modal
  const [showMailModal, setShowMailModal] = useState(null);
  const [mailData, setMailData] = useState({
    to: '', subject: 'OLL Franchise Partnership Introduction', body: '', template: 'intro'
  });
  const [sendingMail, setSendingMail] = useState(false);

  // Note Modal
  const [showNoteModal, setShowNoteModal] = useState(null);
  const [newComment, setNewComment] = useState('');
  const [savingComment, setSavingComment] = useState(false);

  // Lost Lead Modal
  const [showLostModal, setShowLostModal] = useState(null);
  const [lostReason, setLostReason] = useState('Not interested');
  const [lostNotes, setLostNotes] = useState('');
  const [savingLost, setSavingLost] = useState(false);

  // Delete Lead Modal
  const [showDeleteModal, setShowDeleteModal] = useState(null);
  const [deletingLead, setDeletingLead] = useState(false);

  // Excel Import Modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importAssignMode, setImportAssignMode] = useState('unassigned');
  const [importAssignedTo, setImportAssignedTo] = useState('');
  const [importAutoPool, setImportAutoPool] = useState([]);
  const [importBatchName, setImportBatchName] = useState('');
  const [uploadingImport, setUploadingImport] = useState(false);

  // Lead Details Drawer
  const [activeLeadDetails, setActiveLeadDetails] = useState(null);

  // Add Lead Form
  const [newLeadForm, setNewLeadForm] = useState({
    name: '', phone: '', email: '', city: '', state: 'Maharashtra',
    occupation: '', has_space: 'looking', investment_budget: '₹2,50,000',
    source: 'manual', details: '', assigned_to: '',
    demo_session_scheduled: false, scheduled_demo_at: '', demo_type: 'offline', demo_link: '',
    followup_scheduled: false, next_followup_at: '', followup_notes: '',
  });
  const [isCustomNewBudget, setIsCustomNewBudget] = useState(false);
  const [savingNewLead, setSavingNewLead] = useState(false);

  // Debounce search so typing doesn't fire a network request on every keystroke
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Fetch leads via FranchiseCRMContext
  const fetchLeads = useCallback(async (opts = {}) => {
    try {
      await fetchLeadsFromContext({
        search: debouncedSearch || undefined,
        stage: selectedStage,
        assignee: selectedAssignee,
        city: selectedCity,
        offering: selectedOffering,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        limit: 500,
        ...opts,
      });
    } catch (err) {
      console.error('Failed to load franchise leads:', err);
      toast.error(err?.message || 'Failed to load franchise leads');
    }
  }, [fetchLeadsFromContext, debouncedSearch, selectedStage, selectedAssignee, selectedCity, selectedOffering, dateFrom, dateTo]);

  // Fetch assignees via FranchiseCRMContext
  const fetchAssignees = useCallback(async () => {
    try {
      await fetchAssigneesFromContext();
    } catch (err) {
      console.error('Failed to load franchise assignees:', err);
    }
  }, [fetchAssigneesFromContext]);

  const loadReports = useCallback(async () => {
    if (!isManager) return;
    try {
      await fetchReportsFromContext({
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        allTime: !dateFrom && !dateTo,
        userId: reportUserFilter,
      });
    } catch (err) {
      toast.error(err?.message || 'Failed to load Franchise reports');
    }
  }, [isManager, fetchReportsFromContext, dateFrom, dateTo, reportUserFilter]);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  useEffect(() => {
    fetchAssignees();
  }, [fetchAssignees]);

  const loadCalendar = useCallback(async () => {
    try {
      await fetchCalendarEvents({ assignedTo: calendarAssignee });
    } catch (err) {
      toast.error(err?.message || 'Failed to load Franchise calendar');
    }
  }, [fetchCalendarEvents, calendarAssignee]);

  useEffect(() => {
    if (activeSubTab === 'reports') {
      loadReports();
    }
  }, [activeSubTab, loadReports]);

  useEffect(() => {
    if (activeSubTab === 'calendar') {
      loadCalendar();
    }
  }, [activeSubTab, loadCalendar, leads]);

  // Normalized stage counts (uses server `stage_counts` with safe fallback from `statusCounts`)
  const resolvedStageCounts = useMemo(() => {
    const newCnt = stageCounts?.new ?? (
      (statusCounts.new || 0) + (statusCounts.interested || 0) + (statusCounts.no_answer || 0) + (statusCounts[''] || 0)
    );
    const demoCnt = stageCounts?.demo_scheduled ?? (
      (statusCounts.demo_scheduled || 0) + (statusCounts.call_scheduled || 0)
    );
    const followUpCnt = stageCounts?.follow_up ?? (
      (statusCounts.follow_up || 0) + (statusCounts.followup || 0) + (statusCounts.demo_completed || 0) + (statusCounts.meeting_done || 0)
    );
    const convertedCnt = stageCounts?.converted ?? (
      (statusCounts.converted || 0) + (statusCounts.won || 0) + (statusCounts.active || 0)
    );
    const lostCnt = stageCounts?.lost ?? (
      (statusCounts.lost || 0) + (statusCounts.lost_lead || 0) + (statusCounts.not_interested || 0)
    );
    const archivedCnt = stageCounts?.archived ?? (statusCounts.archived || 0);
    const sumFromStatus = Object.values(statusCounts || {}).reduce((s, n) => s + Number(n || 0), 0);
    const allCnt = stageCounts?.all ?? (totalAllLeads || sumFromStatus || totalLeads || 0);
    return {
      all: allCnt,
      new: newCnt,
      demo_scheduled: demoCnt,
      follow_up: followUpCnt,
      converted: convertedCnt,
      lost: lostCnt,
      archived: archivedCnt,
    };
  }, [stageCounts, statusCounts, totalAllLeads, totalLeads]);

  const handleExportReportsCSV = () => {
    const execs = reportsData?.executives || [];
    if (!execs.length) {
      toast.info('No report rows to export');
      return;
    }
    const headers = ['Name', 'Email', 'Role', 'Assigned Leads', 'Calls Scheduled', 'Calls Completed', 'Demos Scheduled', 'Demos Completed', 'Follow-ups Done', 'Conversions', 'Conversion Rate (%)'];
    const rows = execs.map((e) => [
      e.name, e.email, e.role, e.assigned_leads, e.calls_scheduled, e.calls_completed,
      e.demos_scheduled, e.demos_completed, e.followups_done, e.conversions, e.conversion_rate,
    ]);
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `franchise-report-${dateFrom || 'all'}-${dateTo || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Unique cities list for dropdown
  const uniqueCities = useMemo(() => {
    const s = new Set();
    leads.forEach(l => {
      if (l.city && l.city.trim()) s.add(l.city.trim());
    });
    return Array.from(s).sort();
  }, [leads]);

  // Filtered and sorted leads
  const filteredLeads = useMemo(() => {
    let result = [...leads];

    // Stage filtering helper
    if (selectedStage !== 'all') {
      if (selectedStage === 'demo_scheduled' || selectedStage === 'call_scheduled') {
        result = result.filter(l => ['demo_scheduled', 'call_scheduled'].includes(l.status) || Boolean(l.scheduled_demo_at));
      } else if (selectedStage === 'converted') {
        result = result.filter(l => ['converted', 'won', 'active'].includes(l.status));
      } else if (selectedStage === 'follow_up') {
        result = result.filter(l => ['follow_up', 'followup', 'demo_completed', 'meeting_done'].includes(l.status));
      } else if (selectedStage === 'lost') {
        result = result.filter(l => ['lost', 'lost_lead', 'not_interested'].includes(l.status));
      } else if (selectedStage === 'archived') {
        result = result.filter(l => l.status === 'archived');
      } else if (selectedStage === 'new') {
        result = result.filter(l => ['new', 'interested', 'no_answer'].includes(l.status || 'new'));
      } else {
        result = result.filter(l => l.status === selectedStage);
      }
    }

    // City filter
    if (selectedCity !== 'all') {
      result = result.filter(l => (l.city || '').toLowerCase() === selectedCity.toLowerCase());
    }

    // Offering / Investment budget filter
    if (selectedOffering !== 'all') {
      result = result.filter(l => (l.investment_budget || '').includes(selectedOffering) || (l.has_space || '') === selectedOffering);
    }

    // Assignee filter
    if (selectedAssignee === 'unassigned') {
      result = result.filter(l => !l.assigned_to);
    } else if (selectedAssignee !== 'all') {
      result = result.filter(l => l.assigned_to === selectedAssignee);
    }

    // Search query
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter(l =>
        (l.name || '').toLowerCase().includes(q) ||
        (l.phone || '').toLowerCase().includes(q) ||
        (l.email || '').toLowerCase().includes(q) ||
        (l.city || '').toLowerCase().includes(q) ||
        (l.notes || '').toLowerCase().includes(q)
      );
    }

    // Sort
    if (sortBy === 'newest') {
      result.sort((a, b) => (new Date(b.created_at || 0) - new Date(a.created_at || 0)) || ((a.import_row_index ?? 0) - (b.import_row_index ?? 0)));
    } else if (sortBy === 'oldest') {
      result.sort((a, b) => (new Date(a.created_at || 0) - new Date(b.created_at || 0)) || ((a.import_row_index ?? 0) - (b.import_row_index ?? 0)));
    } else if (sortBy === 'name_asc') {
      result.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }

    return result;
  }, [leads, selectedStage, selectedCity, selectedOffering, selectedAssignee, search, sortBy]);

  // Pagination helpers (reset to page 1 when filters/page size change)
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedStage, selectedCity, selectedOffering, selectedAssignee, debouncedSearch, sortBy, dateFrom, dateTo, pageSize]);

  const numericPageSize = pageSize === 'all' ? (filteredLeads.length || 1) : Number(pageSize);
  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / numericPageSize));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const pageOffset = pageSize === 'all' ? 0 : (currentPage - 1) * numericPageSize;
  const paginatedLeads = useMemo(() => {
    if (pageSize === 'all') return filteredLeads;
    return filteredLeads.slice(pageOffset, pageOffset + numericPageSize);
  }, [filteredLeads, pageSize, pageOffset, numericPageSize]);

  // Export CSV
  const handleExportCSV = () => {
    if (filteredLeads.length === 0) {
      toast.error('No leads to export');
      return;
    }
    const headers = ['Name', 'Phone', 'Email', 'City', 'State', 'Occupation', 'Space', 'Budget', 'Status', 'Assigned To', 'Created At'];
    const rows = filteredLeads.map(l => [
      `"${(l.name || '').replace(/"/g, '""')}"`,
      `"${l.phone || ''}"`,
      `"${l.email || ''}"`,
      `"${l.city || ''}"`,
      `"${l.state || ''}"`,
      `"${l.occupation || ''}"`,
      `"${l.has_space || ''}"`,
      `"${l.investment_budget || ''}"`,
      `"${l.status || ''}"`,
      `"${l.assigned_to_name || ''}"`,
      `"${l.created_at || ''}"`,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `franchise-leads-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Exported ${filteredLeads.length} leads to CSV`);
  };

  // Sync Telecalling
  const handleSyncTelecalling = async () => {
    setSyncingTelecalling(true);
    try {
      await fetchLeads({ force: true, forceSync: true });
      toast.success('Synchronized with Telecalling & database!');
    } catch {
      toast.error('Sync failed');
    } finally {
      setSyncingTelecalling(false);
    }
  };

  // Open Edit Modal
  const openEditModal = (lead) => {
    const isOnline = lead.demo_type === 'online' || lead.demo_type === 'online_meet';
    const budget = lead.investment_budget || '₹2,50,000';
    setIsCustomEditBudget(!INVESTMENT_BUDGET_OPTIONS.includes(budget));
    setEditLeadForm({
      id: lead.id,
      name: lead.name || '',
      phone: lead.phone || '',
      email: lead.email || '',
      city: lead.city || '',
      state: lead.state || '',
      occupation: lead.occupation || '',
      has_space: lead.has_space || 'looking',
      investment_budget: budget,
      status: lead.status || 'new',
      proposal_amount: lead.proposal_amount || '',
      notes: lead.notes || '',
      demo_session_scheduled: !!lead.scheduled_demo_at,
      scheduled_demo_at: lead.scheduled_demo_at ? (lead.scheduled_demo_at.length > 16 ? lead.scheduled_demo_at.slice(0, 16) : lead.scheduled_demo_at) : '',
      demo_type: isOnline ? 'online' : 'offline',
      demo_link: lead.demo_link || '',
    });
    setShowEditLeadModal(lead);
  };

  // Submit Edit Modal
  const handleSaveEditLead = async (e) => {
    e.preventDefault();
    if (!showEditLeadModal) return;
    setSavingEditLead(true);
    try {
      const payload = {
        ...editLeadForm,
        scheduled_demo_at: editLeadForm.demo_session_scheduled && editLeadForm.scheduled_demo_at ? editLeadForm.scheduled_demo_at : null,
        demo_type: editLeadForm.demo_type || 'offline',
        demo_link: editLeadForm.demo_link || '',
      };
      await updateLead(showEditLeadModal.id, payload);
      toast.success('Franchise lead updated successfully');
      setShowEditLeadModal(null);
      await fetchLeads({ force: true });
      if (activeLeadDetails?.id === showEditLeadModal.id) {
        setActiveLeadDetails(prev => ({ ...prev, ...payload }));
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to update lead');
    } finally {
      setSavingEditLead(false);
    }
  };

  // Meeting / Demo Done
  const openMeetingDoneModal = (lead) => {
    setShowMeetingDoneModal(lead);
    setMeetingDoneData({ outcome: 'completed', notes: '', interest_level: 'high' });
  };

  const handleMeetingDoneSubmit = async () => {
    if (!showMeetingDoneModal) return;
    setSavingMeetingDone(true);
    try {
      await logDemo(showMeetingDoneModal.id, {
        demo_status: meetingDoneData.outcome,
        demo_notes: meetingDoneData.notes,
        interest_level: meetingDoneData.interest_level,
      });
      toast.success(
        meetingDoneData.outcome === 'completed'
          ? 'Demo completed — lead moved to Follow Up!'
          : 'Demo outcome logged!'
      );
      setShowMeetingDoneModal(null);
      await fetchLeads({ force: true });
    } catch (err) {
      toast.error(err?.message || 'Failed to log meeting');
    } finally {
      setSavingMeetingDone(false);
    }
  };

  // Schedule Meeting / Demo
  const openScheduleMeetingModal = (lead) => {
    const isOnline = lead?.demo_type === 'online' || lead?.demo_type === 'online_meet';
    setShowScheduleMeetingModal(lead);
    setScheduleMeetingData({
      date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      time: '11:00',
      type: isOnline ? 'online' : 'offline',
      link: isOnline ? (lead?.demo_link || 'https://meet.google.com/oll-franchise') : (lead?.demo_link || ''),
      agenda: 'Franchise Business Discussion & Lab Setup',
      assigned_to: lead?.assigned_to || '',
    });
  };

  const handleScheduleMeetingSubmit = async () => {
    if (!showScheduleMeetingModal || !scheduleMeetingData.date) {
      toast.error('Please pick a date');
      return;
    }
    setSavingScheduleMeeting(true);
    try {
      const isoTime = `${scheduleMeetingData.date}T${scheduleMeetingData.time || '10:00'}:00`;
      await scheduleDemo(showScheduleMeetingModal.id, {
        scheduled_demo_at: isoTime,
        demo_type: scheduleMeetingData.type,
        demo_link: scheduleMeetingData.link,
        demo_notes: scheduleMeetingData.agenda,
        assigned_to: scheduleMeetingData.assigned_to || undefined,
      });
      toast.success('Meeting scheduled & assigned executive notified in Support Center!');
      setShowScheduleMeetingModal(null);
      await fetchLeads({ force: true });
    } catch (err) {
      toast.error(err?.message || 'Failed to schedule meeting');
    } finally {
      setSavingScheduleMeeting(false);
    }
  };

  // Toggle Demo Mode (Online vs Offline)
  const handleToggleDemoMode = async (lead) => {
    const isCurrentlyOnline = lead.demo_type === 'online' || lead.demo_type === 'online_meet';
    const newDemoType = isCurrentlyOnline ? 'offline' : 'online';
    try {
      await updateLead(lead.id, { demo_type: newDemoType });
      toast.success(`Demo mode updated to ${newDemoType === 'online' ? 'Online Video Meet' : 'Offline Center Visit'}`);
      fetchLeads();
    } catch {
      toast.error('Failed to update demo mode');
    }
  };

  // Inline patch handler for New Leads Telecalling-style table
  const handleInlinePatchLead = useCallback(async (leadId, patch) => {
    try {
      await updateLead(leadId, patch);
      if (patch.status) {
        const stageLabels = {
          new: 'New Leads',
          interested: 'Interested (New Leads)',
          not_interested: 'Not Interested',
          no_answer: 'No Answer (New Leads)',
          follow_up: 'Follow Up',
          demo_scheduled: 'Demo Scheduled',
          converted: 'Converted',
          lost: 'Lost',
          archived: 'Archived',
        };
        toast.success(`Moved to ${stageLabels[patch.status] || patch.status.replace(/_/g, ' ')}`);
      } else if (patch.lead_interested !== undefined) {
        toast.success(patch.lead_interested === 'yes' ? 'Marked as Interested' : 'Interest updated');
      } else if (patch.next_followup_at) {
        toast.success('Follow-up scheduled & moved to Follow Up');
      } else if (patch.investment_budget !== undefined) {
        toast.success('Budget updated');
      }
      await fetchLeads({ force: true });
    } catch (err) {
      toast.error(err?.message || 'Failed to update lead');
    }
  }, [updateLead, fetchLeads]);

  // Raise Ticket
  const openTicketModal = (lead) => {
    setShowTicketModal(lead);
    setTicketData({
      subject: `Support required for ${lead.name}`,
      description: '',
      priority: 'medium',
    });
  };

  const handleTicketSubmit = async () => {
    if (!showTicketModal || !ticketData.subject.trim()) {
      toast.error('Subject is required');
      return;
    }
    setSavingTicket(true);
    try {
      await createTicket(showTicketModal.id, ticketData);
      toast.success('Support ticket raised successfully!');
      setShowTicketModal(null);
    } catch (err) {
      toast.error(err?.message || 'Failed to raise ticket');
    } finally {
      setSavingTicket(false);
    }
  };

  // Followup Modal
  const openFollowupModal = (lead) => {
    setShowFollowupModal(lead);
    setFollowupTime(new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 16));
    setFollowupNotes('');
  };

  const handleFollowupSubmit = async () => {
    if (!showFollowupModal || !followupTime) {
      toast.error('Please select follow-up date and time');
      return;
    }
    setSavingFollowup(true);
    try {
      await scheduleFollowup(showFollowupModal.id, {
        next_followup_at: followupTime,
        followup_notes: followupNotes.trim() || 'Follow-up discussion',
      });
      toast.success('Follow-up scheduled — moved to Follow Up');
      setShowFollowupModal(null);
      await fetchLeads({ force: true });
    } catch (err) {
      toast.error(err?.message || 'Failed to schedule follow-up');
    } finally {
      setSavingFollowup(false);
    }
  };

  // Mail Modal
  const openMailModal = (lead) => {
    setShowMailModal(lead);
    setMailData({
      to: lead.email || '',
      subject: `OLL Franchise Opportunity - ${lead.name}`,
      body: `Hi ${lead.name},\n\nThank you for your interest in partnering with OLL Robotics & AI Learning Centers. We are excited to share our franchise brochure and investment model.\n\nBest regards,\nOLL Growth Team`,
      template: 'intro',
    });
  };

  const handleMailSubmit = async () => {
    if (!showMailModal || !mailData.to) {
      toast.error('Email address is required');
      return;
    }
    setSendingMail(true);
    try {
      // Record email log as comment
      await addComment(showMailModal.id, {
        text: `✉️ Email sent to ${mailData.to}: "${mailData.subject}"`,
      });
      toast.success(`Email dispatched to ${mailData.to}`);
      setShowMailModal(null);
      fetchLeads();
    } catch {
      toast.error('Failed to send email');
    } finally {
      setSendingMail(false);
    }
  };

  // Quick Note Modal
  const openNoteModal = (lead) => {
    setShowNoteModal(lead);
    setNewComment('');
  };

  const handleNoteSubmit = async () => {
    if (!showNoteModal || !newComment.trim()) {
      toast.error('Note content is required');
      return;
    }
    setSavingComment(true);
    try {
      await addComment(showNoteModal.id, { text: newComment.trim() });
      toast.success('Note added');
      setShowNoteModal(null);
      fetchLeads();
      if (activeLeadDetails?.id === showNoteModal.id) {
        setActiveLeadDetails(prev => ({
          ...prev,
          comments: [...(prev.comments || []), { user_name: user?.name, text: newComment.trim(), created_at: new Date().toISOString() }]
        }));
      }
    } catch {
      toast.error('Failed to add note');
    } finally {
      setSavingComment(false);
    }
  };

  // Lost Lead Modal
  const openLostModal = (lead) => {
    setShowLostModal(lead);
    setLostReason('Not interested');
    setLostNotes('');
  };

  const handleConfirmLost = async () => {
    if (!showLostModal) return;
    setSavingLost(true);
    try {
      await updateLeadStatus(showLostModal.id, {
        status: 'lost',
        notes: lostNotes.trim(),
        lost_reason: lostReason,
      });
      toast.success('Lead marked as Lost');
      setShowLostModal(null);
      await fetchLeads({ force: true });
    } catch {
      toast.error('Failed to mark lead as lost');
    } finally {
      setSavingLost(false);
    }
  };

  // Mark Lead Converted
  const handleMarkConverted = async (lead) => {
    if (!lead || ['converted', 'won', 'active'].includes(lead.status)) return;
    if (!window.confirm(`Mark franchise lead "${lead.name}" as Converted?`)) return;
    try {
      await updateLeadStatus(lead.id, { status: 'converted', notes: 'Franchise partner converted' });
      toast.success(`${lead.name} marked as Converted!`);
      if (activeLeadDetails?.id === lead.id) {
        setActiveLeadDetails((prev) => (prev ? { ...prev, status: 'converted', scheduled_demo_at: null } : null));
      }
      await fetchLeads({ force: true });
    } catch {
      toast.error('Failed to mark lead as converted');
    }
  };

  // Archive Lead
  const handleArchiveLead = async (lead) => {
    if (!window.confirm(`Archive franchise lead "${lead.name}"?`)) return;
    try {
      await updateLeadStatus(lead.id, { status: 'archived', notes: 'Lead archived' });
      toast.success('Lead archived');
      await fetchLeads({ force: true });
    } catch {
      toast.error('Failed to archive lead');
    }
  };

  // Delete Lead
  const openDeleteModal = (lead) => {
    setShowDeleteModal(lead);
  };

  const handleConfirmDelete = async () => {
    if (!showDeleteModal) return;
    setDeletingLead(true);
    try {
      await deleteLead(showDeleteModal.id);
      toast.success('Lead permanently deleted');
      setShowDeleteModal(null);
      fetchLeads();
    } catch {
      toast.error('Failed to delete lead');
    } finally {
      setDeletingLead(false);
    }
  };

  // Assign Modal
  const openAssignModal = (lead) => {
    setShowAssignModal(lead);
    setSelectedAssigneeId(lead?.assigned_to || '');
    setAssignmentNote('');
  };

  const handleConfirmAssign = async () => {
    if (!showAssignModal || !selectedAssigneeId) {
      toast.error('Please choose a team member');
      return;
    }
    setSavingAssign(true);
    try {
      if (showAssignModal === 'bulk') {
        await bulkAssignLeads({
          lead_ids: selectedLeadIds,
          assigned_to: selectedAssigneeId,
          notes: assignmentNote,
          assignment_note: assignmentNote,
        });
        toast.success(`Assigned ${selectedLeadIds.length} leads & added to Support Center queue`);
        setSelectedLeadIds([]);
      } else {
        await assignLead(showAssignModal.id, {
          assigned_to: selectedAssigneeId,
          notes: assignmentNote,
          assignment_note: assignmentNote,
        });
        toast.success('Lead assigned & dispatched to Support Center queue');
      }
      setShowAssignModal(null);
      fetchLeads();
      fetchAssignees();
    } catch {
      toast.error('Assignment failed');
    } finally {
      setSavingAssign(false);
    }
  };

  // Add Lead Modal Submit
  const handleAddLeadSubmit = async (e) => {
    e.preventDefault();
    if (!newLeadForm.name.trim() || !newLeadForm.phone.trim()) {
      toast.error('Name and phone are required');
      return;
    }
    setSavingNewLead(true);
    try {
      const payload = {
        ...newLeadForm,
        name: newLeadForm.name.trim(),
        phone: newLeadForm.phone.trim(),
        email: newLeadForm.email.trim(),
        city: newLeadForm.city.trim(),
        scheduled_demo_at: newLeadForm.demo_session_scheduled && newLeadForm.scheduled_demo_at ? newLeadForm.scheduled_demo_at : null,
        demo_type: newLeadForm.demo_type || 'offline',
        demo_link: newLeadForm.demo_link || '',
        next_followup_at: newLeadForm.followup_scheduled && newLeadForm.next_followup_at ? newLeadForm.next_followup_at : null,
      };
      await createLead(payload);
      toast.success('Franchise lead added successfully');
      setShowAddLeadModal(false);
      setNewLeadForm({
        name: '', phone: '', email: '', city: '', state: 'Maharashtra',
        occupation: '', has_space: 'looking', investment_budget: '₹2,50,000',
        source: 'manual', details: '', assigned_to: '',
        demo_session_scheduled: false, scheduled_demo_at: '', demo_type: 'offline', demo_link: '',
        followup_scheduled: false, next_followup_at: '', followup_notes: '',
      });
      setIsCustomNewBudget(false);
      fetchLeads();
    } catch (err) {
      toast.error(err?.message || 'Failed to create lead');
    } finally {
      setSavingNewLead(false);
    }
  };

  // Excel Import Submit
  const handleExcelImportSubmit = async () => {
    if (!importFile) {
      toast.error('Please select an Excel file (.xlsx) to import');
      return;
    }
    setUploadingImport(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      fd.append('assign_mode', importAssignMode);
      if (importAssignMode === 'single') fd.append('assigned_to', importAssignedTo);
      if (importAssignMode === 'auto') fd.append('auto_pool', importAutoPool.join(','));
      if (importBatchName.trim()) fd.append('batch_name', importBatchName.trim());

      const data = await importExcelLeads(fd);
      const upd = data?.updated ? `, ${data.updated} existing leads updated` : '';
      const dup = data?.duplicates ? `, ${data.duplicates} duplicates skipped` : '';
      toast.success(`Imported ${data?.inserted || 0} Franchise leads into "${data?.batch_name}"${upd}${dup}`);
      setShowImportModal(false);
      setImportFile(null);
      setImportBatchName('');
      setImportAssignedTo('');
      setImportAutoPool([]);
      await fetchLeads({ force: true });
      fetchAssignees();
    } catch (err) {
      toast.error(err?.message || 'Excel import failed');
    } finally {
      setUploadingImport(false);
    }
  };

  const downloadSampleTemplate = async () => {
    try {
      const blob = await downloadSampleTemplateBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'franchise-leads-template.xlsx';
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Sample Franchise template downloaded');
    } catch {
      toast.error('Failed to download template');
    }
  };

  if (!hasAccess) {
    return (
      <AdminLayout title="Franchise CRM">
        <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center">
          <div className="w-16 h-16 bg-rose-50 text-rose-500 rounded-full flex items-center justify-center mb-4 border border-rose-200">
            <Shield className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-slate-800 mb-2">Access Restricted</h2>
          <p className="text-sm text-slate-600 max-w-md mb-6">
            Only GP Managers and Administrators have access to Franchise CRM.
          </p>
          <button
            onClick={() => navigate('/admin/dashboard')}
            className="px-4 py-2 bg-[#1E3A5F] hover:bg-[#0F203E] text-white text-sm font-medium rounded-lg transition"
          >
            Back to Dashboard
          </button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout title="Franchise CRM">
      <div className="max-w-[1600px] mx-auto space-y-2.5 pb-6 px-1 sm:px-2">

        {/* ── Sub Navigation Tabs + Period Filter (Single Compact Row) ─ */}
        <div className="border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 pb-1">
          <div className="flex items-center gap-5 text-sm font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveSubTab('dashboard')}
              className={`pb-2 flex items-center gap-1.5 transition shrink-0 ${
                activeSubTab === 'dashboard'
                  ? 'text-slate-900 border-b-2 border-slate-900 font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <BarChart3 className="w-4 h-4" /> Dashboard
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('leads')}
              className={`pb-2 flex items-center gap-1.5 transition shrink-0 ${
                activeSubTab === 'leads'
                  ? 'text-slate-900 border-b-2 border-slate-900 font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-4 h-4" /> Leads & Franchises
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('calendar')}
              className={`pb-2 flex items-center gap-1.5 transition shrink-0 ${
                activeSubTab === 'calendar'
                  ? 'text-slate-900 border-b-2 border-slate-900 font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              data-testid="franchise-calendar-tab"
            >
              <Calendar className="w-4 h-4" /> Calendar
            </button>
            {isManager && (
              <button
                type="button"
                onClick={() => setActiveSubTab('reports')}
                className={`pb-2 flex items-center gap-1.5 transition shrink-0 ${
                  activeSubTab === 'reports'
                    ? 'text-slate-900 border-b-2 border-slate-900 font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                data-testid="franchise-reports-tab"
              >
                <FileText className="w-4 h-4" /> Reports
              </button>
            )}
          </div>

          {activeSubTab !== 'calendar' && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs pb-1.5" data-testid="franchise-date-filter-bar">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
                <Calendar className="w-3.5 h-3.5 text-slate-400" /> Period:
              </span>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value)}
                className="h-7 px-2 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none"
                data-testid="franchise-date-preset"
              >
                <option value="all">All Time</option>
                <option value="today">Today</option>
                <option value="week">This Week</option>
                <option value="this_month">This Month</option>
                <option value="last_month">Last Month</option>
                <option value="month">By Month</option>
                <option value="custom">Custom Range</option>
              </select>

              {datePreset === 'month' && (
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-7 px-2 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none"
                  data-testid="franchise-month-select"
                >
                  {monthOptions.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              )}

              {datePreset === 'custom' && (
                <div className="flex items-center gap-1 flex-wrap">
                  <input
                    type="date"
                    value={customDateFrom}
                    onChange={(e) => setCustomDateFrom(e.target.value)}
                    className="h-7 px-2 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium"
                    data-testid="franchise-date-from"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    value={customDateTo}
                    onChange={(e) => setCustomDateTo(e.target.value)}
                    className="h-7 px-2 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium"
                    data-testid="franchise-date-to"
                  />
                </div>
              )}

              {(dateFrom || dateTo) && (
                <>
                  <span className="text-[11px] text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full font-semibold">
                    {dateFrom || '…'} → {dateTo || '…'}
                  </span>
                  <button
                    type="button"
                    onClick={() => { setDatePreset('all'); setCustomDateFrom(''); setCustomDateTo(''); }}
                    className="text-[11px] text-slate-500 hover:text-slate-800 underline ml-0.5"
                    data-testid="franchise-date-clear"
                  >
                    Clear
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* ════════════════════ VIEW: DASHBOARD KPI SUMMARY ════════════════════ */}
        {activeSubTab === 'dashboard' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm cursor-pointer hover:border-slate-300" onClick={() => { setSelectedStage('all'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-slate-500 font-medium uppercase">Total Franchise Leads</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{resolvedStageCounts.all}</p>
              </div>
              <div className="p-4 bg-white rounded-xl border border-blue-200 bg-blue-50/20 shadow-sm cursor-pointer hover:border-blue-300" onClick={() => { setSelectedStage('new'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-blue-700 font-medium uppercase">New Leads</p>
                <p className="text-2xl font-bold text-blue-900 mt-1">{resolvedStageCounts.new}</p>
              </div>
              <div className="p-4 bg-white rounded-xl border border-teal-200 bg-teal-50/20 shadow-sm cursor-pointer hover:border-teal-300" onClick={() => { setSelectedStage('follow_up'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-teal-700 font-medium uppercase">Follow Up</p>
                <p className="text-2xl font-bold text-teal-900 mt-1">{resolvedStageCounts.follow_up}</p>
              </div>
              <div className="p-4 bg-white rounded-xl border border-emerald-200 bg-emerald-50/30 shadow-sm cursor-pointer hover:border-emerald-300" onClick={() => { setSelectedStage('converted'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-emerald-700 font-medium uppercase">Converted Partners</p>
                <p className="text-2xl font-bold text-emerald-800 mt-1">{resolvedStageCounts.converted}</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="p-4 bg-white rounded-xl border border-amber-200 bg-amber-50/20 shadow-sm cursor-pointer hover:border-amber-300" onClick={() => { setSelectedStage('demo_scheduled'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-amber-700 font-medium uppercase">Demo Scheduled</p>
                <p className="text-xl font-bold text-amber-900 mt-1">{resolvedStageCounts.demo_scheduled}</p>
              </div>
              <div className="p-4 bg-white rounded-xl border border-rose-200 bg-rose-50/20 shadow-sm cursor-pointer hover:border-rose-300" onClick={() => { setSelectedStage('lost'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-rose-700 font-medium uppercase">Lost</p>
                <p className="text-xl font-bold text-rose-900 mt-1">{resolvedStageCounts.lost}</p>
              </div>
              <div className="p-4 bg-white rounded-xl border border-slate-200 bg-slate-50/40 shadow-sm cursor-pointer hover:border-slate-300" onClick={() => { setSelectedStage('archived'); setActiveSubTab('leads'); }}>
                <p className="text-xs text-slate-600 font-medium uppercase">Archived</p>
                <p className="text-xl font-bold text-slate-800 mt-1">{resolvedStageCounts.archived}</p>
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════ VIEW: REPORTS ════════════════════ */}
        {activeSubTab === 'reports' && isManager && (
          <div className="space-y-4" data-testid="franchise-reports-view">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-600">Executive:</span>
                <select
                  value={reportUserFilter}
                  onChange={(e) => setReportUserFilter(e.target.value)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 font-medium"
                  data-testid="franchise-reports-user-filter"
                >
                  <option value="all">All Executives</option>
                  {assignees.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={loadReports} disabled={reportsLoading} className="h-8 text-xs">
                  <RefreshCw className={`w-3.5 h-3.5 mr-1 ${reportsLoading ? 'animate-spin' : ''}`} /> Refresh
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={handleExportReportsCSV} disabled={!(reportsData?.executives || []).length} className="h-8 text-xs" data-testid="franchise-reports-export-btn">
                  <Download className="w-3.5 h-3.5 mr-1" /> Export Report CSV
                </Button>
              </div>
            </div>

            {reportsLoading && !reportsData ? (
              <div className="py-16 text-center text-slate-400 text-sm bg-white rounded-xl border border-slate-200">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
                Loading Franchise Reports…
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                  {[
                    { label: 'Leads in Period', value: reportsData?.summary?.total_leads ?? 0, tone: 'border-slate-200 bg-white text-slate-900' },
                    { label: 'Assigned', value: reportsData?.summary?.total_leads_assigned ?? 0, tone: 'border-blue-200 bg-blue-50/40 text-blue-900' },
                    { label: 'Unassigned', value: reportsData?.summary?.unassigned_leads ?? 0, tone: 'border-amber-200 bg-amber-50/40 text-amber-900' },
                    { label: 'Calls Done', value: reportsData?.summary?.total_calls_completed ?? 0, tone: 'border-indigo-200 bg-indigo-50/40 text-indigo-900' },
                    { label: 'Demos Done', value: reportsData?.summary?.total_demos_completed ?? 0, tone: 'border-purple-200 bg-purple-50/40 text-purple-900' },
                    { label: 'Follow-ups', value: reportsData?.summary?.total_followups ?? 0, tone: 'border-teal-200 bg-teal-50/40 text-teal-900' },
                    { label: 'Converted', value: `${reportsData?.summary?.total_conversions ?? 0} (${reportsData?.summary?.overall_conversion_rate ?? 0}%)`, tone: 'border-emerald-200 bg-emerald-50/40 text-emerald-900' },
                  ].map((c) => (
                    <div key={c.label} className={`p-3 rounded-xl border shadow-xs ${c.tone}`}>
                      <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">{c.label}</div>
                      <div className="text-lg font-bold mt-1">{c.value}</div>
                    </div>
                  ))}
                </div>

                {/* Stage, City & Source Breakdowns */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">Stage Breakdown</h3>
                    <div className="space-y-2 text-xs">
                      {Object.entries(reportsData?.stage_breakdown || {}).map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between">
                          <span className="capitalize text-slate-700 font-medium">{k.replace('_', ' ')}</span>
                          <span className="font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-full">{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">Top Cities</h3>
                    {(reportsData?.city_breakdown || []).length === 0 ? (
                      <p className="text-xs text-slate-400">No leads in this period</p>
                    ) : (
                      <div className="space-y-2 text-xs max-h-48 overflow-y-auto">
                        {(reportsData?.city_breakdown || []).map((c) => (
                          <div key={c.city} className="flex items-center justify-between">
                            <span className="text-slate-700 truncate">{c.city}</span>
                            <span className="font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-full">{c.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">Lead Sources</h3>
                    {(reportsData?.source_breakdown || []).length === 0 ? (
                      <p className="text-xs text-slate-400">No leads in this period</p>
                    ) : (
                      <div className="space-y-2 text-xs max-h-48 overflow-y-auto">
                        {(reportsData?.source_breakdown || []).map((s) => (
                          <div key={s.source} className="flex items-center justify-between">
                            <span className="capitalize text-slate-700 truncate">{s.source.replace(/_/g, ' ')}</span>
                            <span className="font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-full">{s.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Executive Performance Table */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-800">Executive Performance</h3>
                    <span className="text-xs text-slate-500">{(reportsData?.executives || []).length} team member(s)</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-3 py-2.5 font-bold">Executive</th>
                          <th className="text-left px-3 py-2.5 font-bold">Role</th>
                          <th className="text-right px-3 py-2.5 font-bold">Assigned</th>
                          <th className="text-right px-3 py-2.5 font-bold">Calls</th>
                          <th className="text-right px-3 py-2.5 font-bold">Demos Sched</th>
                          <th className="text-right px-3 py-2.5 font-bold">Demos Done</th>
                          <th className="text-right px-3 py-2.5 font-bold">Follow-ups</th>
                          <th className="text-right px-3 py-2.5 font-bold">Converted</th>
                          <th className="text-right px-3 py-2.5 font-bold">Conv %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(reportsData?.executives || []).length === 0 ? (
                          <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">No executive activity in this period.</td></tr>
                        ) : (
                          (reportsData?.executives || []).map((ex) => (
                            <tr key={ex.user_id} className="hover:bg-slate-50">
                              <td className="px-3 py-2.5 font-semibold text-slate-800">
                                {ex.name}
                                {ex.email && <div className="text-[11px] font-normal text-slate-400">{ex.email}</div>}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">{ex.role}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{ex.assigned_leads}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums">{ex.calls_completed}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums">{ex.demos_scheduled}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums">{ex.demos_completed}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums">{ex.followups_done}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-emerald-700">{ex.conversions}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums">{ex.conversion_rate}%</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ════════════════════ VIEW: TASK CALENDAR (GOOGLE CALENDAR STYLE) ════════════════════ */}
        {activeSubTab === 'calendar' && (
          <ScheduleCalendar
            events={calendarEvents}
            loading={calendarLoading}
            onRefresh={loadCalendar}
            assignees={isManager ? assignees : []}
            assigneeFilter={calendarAssignee}
            onAssigneeFilterChange={setCalendarAssignee}
            demoLabel="Demos"
            emptyHint="Schedule a Demo or Follow-up from any lead card/table and it will appear here."
            testidPrefix="franchise-cal"
            statusOptions={FRANCHISE_CALENDAR_STATUS_OPTIONS}
            onStatusChange={async (ev, nextStatus) => {
              const targetId = ev.lead_id || ev.raw?.id;
              if (!targetId) return;
              try {
                await updateLeadStatus(targetId, { status: nextStatus, notes: 'Status updated from Franchise Calendar' });
                toast.success(`Status updated to ${nextStatus.replace(/_/g, ' ')} & synced`);
                await Promise.all([loadCalendar(), fetchLeads()]);
              } catch (err) {
                toast.error(err?.response?.data?.detail || err?.message || 'Failed to update status');
              }
            }}
            onMarkDemoDone={(ev, closeModal) => {
              const leadObj = ev.raw || { id: ev.lead_id, name: ev.name, phone: ev.phone, status: ev.status };
              closeModal();
              openMeetingDoneModal(leadObj);
              return false;
            }}
            onMarkFollowupDone={async (ev) => {
              const targetId = ev.lead_id || ev.raw?.id;
              if (!targetId) return false;
              try {
                await updateLeadStatus(targetId, { status: 'followup_done', notes: 'Follow-up marked done from calendar' });
                toast.success('Follow-up marked done & synced');
                await Promise.all([loadCalendar(), fetchLeads()]);
              } catch (err) {
                toast.error(err?.response?.data?.detail || err?.message || 'Failed to mark follow-up done');
                return false;
              }
            }}
            renderEventActions={(ev, closeModal) => {
              const leadObj = ev.raw || { id: ev.lead_id, name: ev.name, phone: ev.phone, status: ev.status };
              return (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      closeModal();
                      setActiveLeadDetails(leadObj);
                    }}
                    className="text-xs"
                  >
                    <Eye className="w-3.5 h-3.5 mr-1" /> Lead Details
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      closeModal();
                      openScheduleMeetingModal(leadObj);
                    }}
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs"
                  >
                    <CalendarClock className="w-3.5 h-3.5 mr-1" /> {leadObj.scheduled_demo_at ? 'Reschedule Demo' : 'Schedule Demo'}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      closeModal();
                      openFollowupModal(leadObj);
                    }}
                    className="bg-teal-600 hover:bg-teal-700 text-white text-xs"
                  >
                    <Clock className="w-3.5 h-3.5 mr-1" /> Schedule Follow-up
                  </Button>
                  {!['converted', 'won', 'active'].includes(leadObj.status) && (
                    <Button
                      size="sm"
                      onClick={() => {
                        closeModal();
                        handleMarkConverted(leadObj);
                      }}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Convert
                    </Button>
                  )}
                </>
              );
            }}
          />
        )}

        {/* ════════════════════ VIEW: LEADS & FRANCHISES (MAIN) ════════════════════ */}
        {activeSubTab === 'leads' && (
          <div className="space-y-2">

            {/* 1. Compact Search + Filters + Actions Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center bg-white rounded-lg border border-slate-200 shadow-xs px-2.5 h-8 flex-1 min-w-[210px]">
                <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
                <input
                  type="text"
                  placeholder="Search by franchise name, contact or phone..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full text-xs text-slate-800 placeholder-slate-400 bg-transparent focus:outline-none"
                  data-testid="lead-search-input"
                />
              </div>

              <select
                value={selectedAssignee}
                onChange={(e) => setSelectedAssignee(e.target.value)}
                className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 font-medium shadow-xs focus:outline-none"
              >
                <option value="all">All people</option>
                <option value="unassigned">Unassigned</option>
                {assignees.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>

              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 font-medium shadow-xs focus:outline-none"
              >
                <option value="all">All Cities</option>
                {uniqueCities.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={selectedOffering}
                onChange={(e) => setSelectedOffering(e.target.value)}
                className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 font-medium shadow-xs focus:outline-none"
              >
                <option value="all">All Offerings</option>
                <option value="₹2.5 Lakhs">₹2.5 Lakhs Center</option>
                <option value="₹5 Lakhs">₹5 Lakhs Center</option>
                <option value="looking">Looking for Space</option>
                <option value="yes">Has Space</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 font-medium shadow-xs focus:outline-none"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name_asc">Name A-Z</option>
              </select>

              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold shadow-xs flex items-center gap-1.5 transition"
                data-testid="bulk-import-btn"
              >
                <Upload className="w-3.5 h-3.5 text-slate-500" /> Bulk Import
              </button>

              <button
                type="button"
                onClick={handleExportCSV}
                className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold shadow-xs flex items-center gap-1.5 transition"
                data-testid="export-csv-btn"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" /> Export CSV
              </button>

              <button
                type="button"
                onClick={() => setShowAddLeadModal(true)}
                className="h-8 bg-[#D63031] hover:bg-red-700 text-white text-xs font-bold px-3 rounded-lg flex items-center gap-1 shadow-xs transition"
                data-testid="add-lead-btn"
              >
                <Plus className="w-3.5 h-3.5" /> Add Lead
              </button>
            </div>

            {/* 2. Stage Pills + Top-Right Pagination & View Switcher Row (just above table) */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 scrollbar-none flex-1 min-w-0">
                {STAGES.map((s) => {
                  const isActive = selectedStage === s.value;
                  const count = resolvedStageCounts[s.value] ?? 0;

                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => setSelectedStage(s.value)}
                      className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition border shadow-xs ${
                        isActive
                          ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${s.dotColor}`} />
                      <span>{s.label}</span>
                      <span className={`text-[11px] font-bold px-1.5 rounded-full ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                {selectedStage !== 'new' && (
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      className={`px-2.5 py-1 text-xs font-bold rounded-md flex items-center gap-1 transition ${
                        viewMode === 'grid'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Cards</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      className={`px-2.5 py-1 text-xs font-bold rounded-md flex items-center gap-1 transition ${
                        viewMode === 'list'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <List className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Table</span>
                    </button>
                  </div>
                )}

                {filteredLeads.length > 0 && (
                  <div
                    className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-xs text-xs"
                    data-testid="franchise-pagination"
                  >
                    <span className="text-[11px] text-slate-600 font-medium tabular-nums whitespace-nowrap">
                      {pageOffset + 1}–{Math.min(pageOffset + paginatedLeads.length, filteredLeads.length)} of{' '}
                      <span className="font-bold text-slate-800">{filteredLeads.length}</span>
                    </span>
                    <select
                      value={pageSize}
                      onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                      className="h-6 px-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded text-slate-700 font-semibold focus:outline-none"
                      aria-label="Rows per page"
                      data-testid="franchise-page-size"
                    >
                      <option value={25}>25 / page</option>
                      <option value={50}>50 / page</option>
                      <option value={100}>100 / page</option>
                      <option value="all">All</option>
                    </select>
                    {pageSize !== 'all' && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={currentPage <= 1}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                          aria-label="Previous page"
                          data-testid="franchise-page-prev"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[11px] font-semibold text-slate-700 px-1 tabular-nums whitespace-nowrap">
                          {currentPage} / {totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={currentPage >= totalPages}
                          onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                          className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                          aria-label="Next page"
                          data-testid="franchise-page-next"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 5. Main Content: Telecalling-style Table for New Leads, Grid or List for other stages */}
            {loading ? (
              <div className="py-20 text-center text-slate-400 text-sm">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
                Loading leads...
              </div>
            ) : filteredLeads.length === 0 ? (
              <div className="py-16 text-center bg-white rounded-2xl border border-slate-200 p-8">
                <AlertCircle className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">No leads found in this view</p>
                <p className="text-xs text-slate-400 mt-1">Try clearing filters or search query</p>
              </div>
            ) : selectedStage === 'new' ? (
              <FranchiseNewLeadsTable
                leads={paginatedLeads}
                pageOffset={pageOffset}
                isManager={isManager}
                showAddedBy={isDummyAccount}
                assignees={assignees}
                selectedLeadIds={selectedLeadIds}
                onToggleSelect={(id) =>
                  setSelectedLeadIds((prev) =>
                    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                  )
                }
                onToggleSelectAll={() => {
                  const allVisibleSelected = paginatedLeads.every((l) =>
                    selectedLeadIds.includes(l.id)
                  );
                  if (allVisibleSelected) {
                    const pageIds = new Set(paginatedLeads.map((l) => l.id));
                    setSelectedLeadIds((prev) => prev.filter((id) => !pageIds.has(id)));
                  } else {
                    setSelectedLeadIds((prev) => Array.from(new Set([...prev, ...paginatedLeads.map((l) => l.id)])));
                  }
                }}
                onInlinePatch={handleInlinePatchLead}
                onOpenDetails={setActiveLeadDetails}
                onOpenScheduleDemo={openScheduleMeetingModal}
                onOpenEdit={openEditModal}
                onOpenDelete={openDeleteModal}
              />
            ) : viewMode === 'grid' ? (
              /* ── Grid View Cards (3 Columns - Just Like School CRM Screenshot) ── */
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {paginatedLeads.map((lead) => (
                  <div
                    key={lead.id}
                    className="border border-slate-200/90 rounded-2xl bg-white p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between text-left"
                    data-testid={`lead-card-${lead.id}`}
                  >
                    <div>
                      {/* Title & Contact */}
                      <h3
                        onClick={() => setActiveLeadDetails(lead)}
                        className="font-bold text-slate-900 text-base leading-snug hover:text-indigo-600 cursor-pointer truncate"
                        title={lead.name}
                      >
                        {lead.name}
                      </h3>
                      <p className="text-xs text-slate-600 font-medium mt-0.5">{lead.occupation || 'Franchise Partner'}</p>

                      {/* Badges Row */}
                      <div className="flex items-center gap-1.5 flex-wrap my-2">
                        <span className="text-[10px] font-medium px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-100 rounded">
                          {lead.source || 'website'}
                        </span>
                        {(() => {
                          const isOnline = lead.demo_type === 'online' || lead.demo_type === 'online_meet';
                          return (
                            <span className={`text-[10px] font-medium px-2 py-0.5 rounded border flex items-center gap-1 ${
                              isOnline ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-orange-50 text-orange-700 border-orange-200'
                            }`}>
                              {isOnline ? <Video className="w-2.5 h-2.5" /> : <Users className="w-2.5 h-2.5" />}
                              {isOnline ? 'Online' : 'Offline'}
                            </span>
                          );
                        })()}
                        {lead.has_space === 'yes' && (
                          <span className="text-[10px] font-medium px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-100 rounded">
                            Space Ready
                          </span>
                        )}
                        <span className="text-[10px] font-medium px-2 py-0.5 bg-slate-100 text-slate-600 rounded ml-auto">
                          {lead.assigned_to_name ? `👤 ${lead.assigned_to_name}` : 'Viewer Only'}
                        </span>
                      </div>

                      {/* Lead Details */}
                      <div className="space-y-1 text-xs text-slate-600 my-2.5">
                        <p className="flex items-center gap-1.5 font-medium">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          <span>{lead.phone}</span>
                        </p>
                        {lead.city && (
                          <p className="flex items-center gap-1.5 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{lead.city}{lead.state ? `, ${lead.state}` : ''}</span>
                          </p>
                        )}
                        <p className="text-slate-500">
                          <span className="text-slate-400">Budget:</span> <span className="font-semibold text-slate-700">{lead.investment_budget || '₹2.5 Lakhs'}</span>
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Added {lead.created_at ? new Date(lead.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Recently'}
                        </p>
                      </div>

                      {/* Tag pill */}
                      <div className="my-2">
                        <span className="px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-100 rounded text-[10px] font-semibold">
                          Franchise Opportunity
                        </span>
                      </div>

                      {/* Scheduled Demo Banner */}
                      {lead.scheduled_demo_at && (
                        <div className="bg-purple-50/70 border border-purple-100 rounded-lg p-2 my-2 flex items-center justify-between text-xs">
                          <div className="flex items-center gap-1.5 text-purple-900 font-semibold text-[11px]">
                            <CalendarClock className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                            <span>
                              Demo: {new Date(lead.scheduled_demo_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                              {lead.scheduled_demo_at.includes('T') ? `, ${lead.scheduled_demo_at.slice(11, 16)}` : ''}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              lead.demo_type === 'online' || lead.demo_type === 'online_meet'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-orange-100 text-orange-800'
                            }`}>
                              {lead.demo_type === 'online' || lead.demo_type === 'online_meet' ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          {lead.demo_link && (lead.demo_type === 'online' || lead.demo_type === 'online_meet') && (
                            <a
                              href={lead.demo_link.startsWith('http') ? lead.demo_link : `https://${lead.demo_link}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] text-purple-700 hover:text-purple-900 underline flex items-center gap-0.5"
                            >
                              Link <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      )}

                      {/* Latest Note Box */}
                      {lead.notes && (
                        <div className="bg-slate-50 border border-slate-100 rounded-lg p-2.5 my-2">
                          <p className="text-[11px] text-slate-500 font-semibold mb-0.5 flex items-center gap-1">
                            <MessageSquare className="w-3 h-3 text-slate-400" /> Latest Note
                          </p>
                          <p className="text-xs text-slate-700 line-clamp-2">{lead.notes}</p>
                        </div>
                      )}

                      {/* Next follow-up / action */}
                      {lead.next_followup_at && (
                        <div className="bg-blue-50/60 rounded px-2.5 py-1 my-2 flex items-center justify-between text-[11px] font-semibold text-blue-800">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" /> Next: {new Date(lead.next_followup_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                          </span>
                          <span className="text-[10px] text-blue-500">(0/4)</span>
                        </div>
                      )}
                    </div>

                    {/* Bottom Action Section: Executive Assignment + Demo + Demo Done + Online/Offline + Lost Lead + View */}
                    <div className="pt-3 border-t border-slate-100 mt-2 space-y-2.5">
                      {/* Assigned to person name or not assigned button */}
                      <div className="flex items-center justify-between gap-2 bg-slate-50 p-2 rounded-xl border border-slate-100">
                        <span className="text-[11px] font-bold text-slate-500">Executive:</span>
                        {lead.assigned_to_name ? (
                          <button
                            type="button"
                            onClick={() => openAssignModal(lead)}
                            className="text-xs px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold border border-indigo-200 flex items-center gap-1.5 transition"
                            title="Click to reassign executive"
                          >
                            <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                            <span className="truncate max-w-[140px]">{lead.assigned_to_name}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openAssignModal(lead)}
                            className="text-xs px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold border border-amber-300 flex items-center gap-1.5 transition"
                            title="Click to assign executive"
                          >
                            <UserPlus className="w-3.5 h-3.5 text-amber-600" />
                            <span>Not Assigned</span>
                          </button>
                        )}
                      </div>

                      {/* Core Action Buttons: Demo, Follow Up, Convert, Lost Lead */}
                      <div className="grid grid-cols-2 gap-1.5">
                        {/* Demo / Schedule Demo */}
                        <button
                          type="button"
                          onClick={() => openScheduleMeetingModal(lead)}
                          className="text-xs py-2 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center gap-1.5 font-bold shadow-xs transition"
                          data-testid={`demo-btn-${lead.id}`}
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>{lead.scheduled_demo_at ? 'Reschedule' : 'Demo'}</span>
                        </button>

                        {/* Follow Up (logs completed demo & moves to Follow Up) */}
                        <button
                          type="button"
                          onClick={() => openMeetingDoneModal(lead)}
                          className={`text-xs py-2 px-2.5 rounded-lg flex items-center justify-center gap-1.5 font-bold shadow-xs transition ${
                            ['follow_up', 'followup', 'demo_completed'].includes(lead.status)
                              ? 'bg-teal-100 text-teal-800 border border-teal-200 hover:bg-teal-200'
                              : 'bg-teal-600 hover:bg-teal-700 text-white'
                          }`}
                          data-testid={`followup-btn-${lead.id}`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{['follow_up', 'followup', 'demo_completed'].includes(lead.status) ? 'Follow Up ✓' : 'Follow Up'}</span>
                        </button>

                        {/* Mark Converted */}
                        <button
                          type="button"
                          onClick={() => handleMarkConverted(lead)}
                          disabled={['converted', 'won', 'active'].includes(lead.status)}
                          className={`text-xs py-1.5 px-2.5 rounded-lg flex items-center justify-center gap-1.5 font-bold border transition ${
                            ['converted', 'won', 'active'].includes(lead.status)
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300 cursor-default'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                          }`}
                          data-testid={`convert-btn-${lead.id}`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{['converted', 'won', 'active'].includes(lead.status) ? 'Converted ✓' : 'Convert'}</span>
                        </button>

                        {/* Lost Lead */}
                        <button
                          type="button"
                          onClick={() => openLostModal(lead)}
                          className="text-xs py-1.5 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold border border-rose-200 flex items-center justify-center gap-1.5 transition"
                          data-testid={`lost-btn-${lead.id}`}
                        >
                          <X className="w-3.5 h-3.5 text-rose-600" />
                          <span>Lost Lead</span>
                        </button>
                      </div>

                      {/* Online / Offline Toggle + View Details */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleDemoMode(lead)}
                          className={`h-7 text-xs px-2.5 rounded-lg flex items-center justify-center gap-1.5 font-semibold border transition ${
                            lead.demo_type === 'online' || lead.demo_type === 'online_meet'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-orange-50 text-orange-800 border-orange-300 hover:bg-orange-100'
                          }`}
                          title="Click to toggle Online / Offline mode"
                        >
                          {lead.demo_type === 'online' || lead.demo_type === 'online_meet' ? (
                            <>
                              <Video className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Online Demo</span>
                            </>
                          ) : (
                            <>
                              <Users className="w-3.5 h-3.5 text-orange-600" />
                              <span>Offline Demo</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setActiveLeadDetails(lead)}
                          className="h-7 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-center gap-1.5 transition"
                          data-testid={`view-lead-btn-${lead.id}`}
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-500" />
                          <span>View Details</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* ── List View: Table Format ── */
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="py-3.5 px-4">Franchise Lead</th>
                        <th className="py-3.5 px-4">Contact</th>
                        <th className="py-3.5 px-4">Location & Space</th>
                        <th className="py-3.5 px-4">Budget</th>
                        <th className="py-3.5 px-4">Demo Mode</th>
                        <th className="py-3.5 px-4">Demo Schedule</th>
                        {isDummyAccount && <th className="py-3.5 px-4">Added By</th>}
                        <th className="py-3.5 px-4">Assigned To</th>
                        <th className="py-3.5 px-4">Stage</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedLeads.map((lead) => {
                        const isOnline = lead.demo_type === 'online' || lead.demo_type === 'online_meet';
                        return (
                          <tr key={lead.id} className="hover:bg-slate-50/80 transition">
                            {/* Franchise Lead */}
                            <td className="py-3 px-4">
                              <span
                                onClick={() => setActiveLeadDetails(lead)}
                                className="font-bold text-slate-900 hover:text-indigo-600 cursor-pointer text-sm block"
                              >
                                {lead.name}
                              </span>
                              <span className="text-[11px] text-slate-500">{lead.occupation || 'Franchise Partner'}</span>
                            </td>

                            {/* Contact */}
                            <td className="py-3 px-4 text-slate-700">
                              <div className="font-semibold flex items-center gap-1">
                                <Phone className="w-3 h-3 text-slate-400" />
                                <span>{lead.phone}</span>
                              </div>
                              {lead.email && <div className="text-[11px] text-slate-500 truncate max-w-[150px]">{lead.email}</div>}
                            </td>

                            {/* Location & Space */}
                            <td className="py-3 px-4 text-slate-700">
                              <div className="flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-slate-400" />
                                <span>{lead.city || 'India'}</span>
                              </div>
                              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                lead.has_space === 'yes' ? 'bg-purple-50 text-purple-700' : 'bg-slate-100 text-slate-600'
                              }`}>
                                {lead.has_space === 'yes' ? 'Space Ready' : 'Looking for Space'}
                              </span>
                            </td>

                            {/* Budget (inline editable) */}
                            <td className="py-3 px-4">
                              <InlineBudgetCell
                                leadId={lead.id}
                                value={lead.investment_budget || '₹2.5 Lakhs'}
                                onSave={handleInlinePatchLead}
                                testid={`franchise-list-budget-${lead.id}`}
                              />
                            </td>

                            {/* Demo Mode: Online / Offline Button */}
                            <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() => handleToggleDemoMode(lead)}
                                className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 border transition ${
                                  isOnline
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                    : 'bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100'
                                }`}
                                title="Click to toggle Online / Offline"
                              >
                                {isOnline ? (
                                  <>
                                    <Video className="w-3 h-3 text-emerald-600" /> Online
                                  </>
                                ) : (
                                  <>
                                    <Users className="w-3 h-3 text-orange-600" /> Offline
                                  </>
                                )}
                              </button>
                            </td>

                            {/* Demo Schedule */}
                            <td className="py-3 px-4">
                              {lead.scheduled_demo_at ? (
                                <div className="text-xs">
                                  <div className="font-semibold text-purple-900 flex items-center gap-1">
                                    <CalendarClock className="w-3 h-3 text-purple-600" />
                                    <span>{new Date(lead.scheduled_demo_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span>
                                  </div>
                                  <span className="text-[10px] text-slate-500">
                                    {lead.scheduled_demo_at.includes('T') ? lead.scheduled_demo_at.slice(11, 16) : ''}
                                  </span>
                                </div>
                              ) : ['follow_up', 'followup', 'demo_completed'].includes(lead.status) ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                                  Follow Up
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">Not Scheduled</span>
                              )}
                            </td>

                            {/* Added By (dummy account only) */}
                            {isDummyAccount && (
                              <td className="py-3 px-4" data-testid={`franchise-list-added-by-${lead.id}`}>
                                <span
                                  className="inline-block truncate max-w-[160px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[11px]"
                                  title={lead.added_by_display || lead.added_by_name || lead.created_by_name || '—'}
                                >
                                  {lead.added_by_display || lead.added_by_name || lead.created_by_name || '—'}
                                </span>
                              </td>
                            )}

                            {/* Assigned Executive */}
                            <td className="py-3 px-4">
                              {lead.assigned_to_name ? (
                                <button
                                  type="button"
                                  onClick={() => openAssignModal(lead)}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold border border-indigo-200 text-xs flex items-center gap-1 transition"
                                  title="Click to reassign"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  <span className="truncate max-w-[120px]">{lead.assigned_to_name}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openAssignModal(lead)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold border border-amber-300 text-xs flex items-center gap-1 transition"
                                  title="Click to assign executive"
                                >
                                  <UserPlus className="w-3 h-3 text-amber-600" />
                                  <span>Not Assigned</span>
                                </button>
                              )}
                            </td>

                            {/* Stage */}
                            <td className="py-3 px-4">
                              {(() => {
                                const st = lead.status || 'new';
                                const label =
                                  st === 'new' ? 'New Lead'
                                  : st === 'interested' ? 'Interested'
                                  : st === 'no_answer' ? 'No Answer'
                                  : ['demo_scheduled', 'call_scheduled'].includes(st) ? 'Demo Scheduled'
                                  : ['follow_up', 'followup', 'demo_completed', 'meeting_done'].includes(st) ? 'Follow Up'
                                  : ['converted', 'won', 'active'].includes(st) ? 'Converted'
                                  : st === 'not_interested' ? 'Not Interested'
                                  : ['lost', 'lost_lead'].includes(st) ? 'Lost'
                                  : st === 'archived' ? 'Archived'
                                  : st;
                                const tone =
                                  ['converted', 'won', 'active'].includes(st) ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ['follow_up', 'followup', 'demo_completed', 'meeting_done'].includes(st) ? 'bg-teal-50 text-teal-700 border-teal-200'
                                  : ['demo_scheduled', 'call_scheduled'].includes(st) ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : ['lost', 'lost_lead', 'not_interested'].includes(st) ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-blue-50 text-blue-700 border-blue-200';
                                return (
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${tone}`}>
                                    {label}
                                  </span>
                                );
                              })()}
                            </td>

                            {/* Actions: Demo, Follow Up, Convert, Lost Lead, View */}
                            <td className="py-3 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  size="sm"
                                  onClick={() => openScheduleMeetingModal(lead)}
                                  className="h-7 px-2.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
                                  title="Schedule Demo"
                                >
                                  <CalendarClock className="w-3 h-3 mr-1" /> Demo
                                </Button>
                                <Button
                                  size="sm"
                                  onClick={() => openMeetingDoneModal(lead)}
                                  className={`h-7 px-2.5 text-xs font-bold text-white ${
                                    ['follow_up', 'followup', 'demo_completed'].includes(lead.status)
                                      ? 'bg-teal-800 hover:bg-teal-900'
                                      : 'bg-teal-600 hover:bg-teal-700'
                                  }`}
                                  title="Complete Demo & Move to Follow Up"
                                >
                                  <CheckCircle2 className="w-3 h-3 mr-1" /> Follow Up
                                </Button>
                                {!['converted', 'won', 'active'].includes(lead.status) && (
                                  <Button
                                    size="sm"
                                    onClick={() => handleMarkConverted(lead)}
                                    className="h-7 px-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                                    title="Mark Lead as Converted"
                                  >
                                    <CheckCircle2 className="w-3 h-3 mr-1" /> Convert
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openLostModal(lead)}
                                  className="h-7 px-2 text-xs font-semibold text-rose-600 border-rose-200 hover:bg-rose-50"
                                  title="Mark Lost Lead"
                                >
                                  <X className="w-3 h-3 mr-0.5" /> Lost
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setActiveLeadDetails(lead)}
                                  className="h-7 px-2 text-xs text-slate-600 hover:bg-slate-100"
                                  title="View Details"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {filteredLeads.length > 0 && (
              <div
                className="mt-4 flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr] items-center gap-3 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-xs text-xs"
                data-testid="franchise-pagination-bottom"
              >
                <div className="flex items-center gap-2 sm:justify-self-start">
                  <span className="text-[11px] text-slate-600 font-medium tabular-nums whitespace-nowrap">
                    {pageOffset + 1}–{Math.min(pageOffset + paginatedLeads.length, filteredLeads.length)} of{' '}
                    <span className="font-bold text-slate-800">{filteredLeads.length}</span>
                  </span>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                    className="h-6 px-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded text-slate-700 font-semibold focus:outline-none"
                    aria-label="Rows per page"
                    data-testid="franchise-bottom-page-size"
                  >
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                    <option value="all">All</option>
                  </select>
                </div>
                {pageSize !== 'all' && (
                  <div className="flex items-center gap-1.5 sm:justify-self-center">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 font-medium"
                      aria-label="Previous page"
                      data-testid="franchise-bottom-page-prev"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Previous
                    </button>
                    <span className="text-[11px] font-semibold text-slate-700 px-2 tabular-nums whitespace-nowrap">
                      Page {currentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 font-medium"
                      aria-label="Next page"
                      data-testid="franchise-bottom-page-next"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ════════════════════ MODALS ════════════════════ */}

        {/* 1. Modal: Edit / Proposal */}
        <Dialog open={!!showEditLeadModal} onOpenChange={() => setShowEditLeadModal(null)}>
          <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Edit className="w-5 h-5 text-amber-600" /> Edit Franchise Lead & Proposal
              </DialogTitle>
            </DialogHeader>

            <form onSubmit={handleSaveEditLead} className="space-y-4 pt-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Lead Name *</label>
                  <Input
                    value={editLeadForm.name}
                    onChange={e => setEditLeadForm(f => ({ ...f, name: e.target.value }))}
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number *</label>
                  <Input
                    value={editLeadForm.phone}
                    onChange={e => setEditLeadForm(f => ({ ...f, phone: e.target.value }))}
                    className="h-8 text-xs"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <Input
                    value={editLeadForm.email}
                    onChange={e => setEditLeadForm(f => ({ ...f, email: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <CitySearch
                    value={editLeadForm.city || ''}
                    onChange={(city) => setEditLeadForm(f => ({ ...f, city }))}
                    placeholder="Select or search city..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Investment Budget</label>
                  <select
                    value={isCustomEditBudget ? '__custom__' : editLeadForm.investment_budget}
                    onChange={e => {
                      if (e.target.value === '__custom__') {
                        setIsCustomEditBudget(true);
                        if (INVESTMENT_BUDGET_OPTIONS.includes(editLeadForm.investment_budget)) {
                          setEditLeadForm(f => ({ ...f, investment_budget: '' }));
                        }
                      } else {
                        setIsCustomEditBudget(false);
                        setEditLeadForm(f => ({ ...f, investment_budget: e.target.value }));
                      }
                    }}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2 bg-white"
                  >
                    {INVESTMENT_BUDGET_OPTIONS.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                    <option value="__custom__">Custom (Write your own)</option>
                  </select>
                  {isCustomEditBudget && (
                    <Input
                      value={editLeadForm.investment_budget}
                      onChange={e => setEditLeadForm(f => ({ ...f, investment_budget: e.target.value }))}
                      placeholder="Enter budget (e.g. ₹75,000 or ₹4 Lakhs)"
                      className="h-8 text-xs mt-1.5"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Commercial Space</label>
                  <select
                    value={editLeadForm.has_space}
                    onChange={e => setEditLeadForm(f => ({ ...f, has_space: e.target.value }))}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                  >
                    <option value="looking">Looking for Space</option>
                    <option value="yes">Has Commercial Space</option>
                    <option value="no">No Space</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Lead Stage / Status</label>
                  <select
                    value={editLeadForm.status}
                    onChange={e => setEditLeadForm(f => ({ ...f, status: e.target.value }))}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2 bg-white"
                  >
                    <option value="new">New Lead</option>
                    <option value="interested">Interested (New Leads)</option>
                    <option value="not_interested">Not Interested</option>
                    <option value="no_answer">No Answer (New Leads)</option>
                    <option value="demo_scheduled">Demo Scheduled</option>
                    <option value="follow_up">Follow Up</option>
                    <option value="converted">Converted</option>
                    <option value="lost">Lost</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Proposal / Quote Amount (₹)</label>
                  <Input
                    placeholder="e.g. 2,50,000"
                    value={editLeadForm.proposal_amount}
                    onChange={e => setEditLeadForm(f => ({ ...f, proposal_amount: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Internal Notes & Proposal Details</label>
                <Textarea
                  rows={3}
                  value={editLeadForm.notes}
                  onChange={e => setEditLeadForm(f => ({ ...f, notes: e.target.value }))}
                  className="text-xs"
                />
              </div>

              {/* Demo Session Scheduled with Online/Offline Option */}
              <div className="p-3.5 bg-purple-50/60 border border-purple-100 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-bold text-purple-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editLeadForm.demo_session_scheduled}
                      onChange={e => setEditLeadForm(f => ({ ...f, demo_session_scheduled: e.target.checked }))}
                      className="rounded text-purple-600"
                    />
                    Is Demo / Presentation Session Scheduled?
                  </label>
                  {editLeadForm.demo_session_scheduled && (
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full">
                      {editLeadForm.demo_type === 'online' ? 'Online' : 'Offline'}
                    </span>
                  )}
                </div>

                {editLeadForm.demo_session_scheduled && (
                  <div className="space-y-3 pt-1 border-t border-purple-100">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Demo Mode: Online or Offline? *
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setEditLeadForm(f => ({ ...f, demo_type: 'online' }))}
                          className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                            editLeadForm.demo_type === 'online' || editLeadForm.demo_type === 'online_meet'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Video className="w-3.5 h-3.5" /> Online Demo
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditLeadForm(f => ({ ...f, demo_type: 'offline' }))}
                          className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                            editLeadForm.demo_type === 'offline' || editLeadForm.demo_type === 'offline_visit'
                              ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Users className="w-3.5 h-3.5" /> Offline Demo
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Scheduled Demo Date & Time</label>
                      <Input
                        type="datetime-local"
                        value={editLeadForm.scheduled_demo_at}
                        onChange={e => setEditLeadForm(f => ({ ...f, scheduled_demo_at: e.target.value }))}
                        className="h-8 text-xs"
                      />
                    </div>

                    {editLeadForm.demo_type === 'online' || editLeadForm.demo_type === 'online_meet' ? (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Online Meeting Link (Google Meet / Zoom)</label>
                        <Input
                          placeholder="https://meet.google.com/..."
                          value={editLeadForm.demo_link}
                          onChange={e => setEditLeadForm(f => ({ ...f, demo_link: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Offline Center / Meeting Location Address</label>
                        <Input
                          placeholder="e.g. Franchise Center, Bandra West, Mumbai"
                          value={editLeadForm.demo_link}
                          onChange={e => setEditLeadForm(f => ({ ...f, demo_link: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" type="button" onClick={() => setShowEditLeadModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" type="submit" disabled={savingEditLead} className="bg-amber-600 hover:bg-amber-700 text-white">
                  {savingEditLead ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* 2. Modal: Meeting Done */}
        <Dialog open={!!showMeetingDoneModal} onOpenChange={() => setShowMeetingDoneModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <CheckCircle2 className="w-5 h-5 text-purple-600" /> Log Franchise Demo Outcome
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <p className="text-xs text-slate-600">
                Log demo completion for <span className="font-bold text-slate-900">{showMeetingDoneModal?.name}</span>.
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Demo Outcome</label>
                <select
                  value={meetingDoneData.outcome}
                  onChange={e => setMeetingDoneData(d => ({ ...d, outcome: e.target.value }))}
                  className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                >
                  <option value="completed">Completed Successfully</option>
                  <option value="no_show">Client Did Not Show Up</option>
                  <option value="rescheduled">Needs Reschedule</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Partner Interest Level</label>
                <select
                  value={meetingDoneData.interest_level}
                  onChange={e => setMeetingDoneData(d => ({ ...d, interest_level: e.target.value }))}
                  className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                >
                  <option value="high">High - Ready to proceed</option>
                  <option value="medium">Medium - Thinking</option>
                  <option value="low">Low - Not interested right now</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Demo Notes & Discussion Points</label>
                <Textarea
                  rows={3}
                  placeholder="Key discussion points, objections, timeline..."
                  value={meetingDoneData.notes}
                  onChange={e => setMeetingDoneData(d => ({ ...d, notes: e.target.value }))}
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowMeetingDoneModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleMeetingDoneSubmit} disabled={savingMeetingDone} className="bg-teal-600 hover:bg-teal-700 text-white">
                  {savingMeetingDone ? 'Saving...' : 'Save & Move to Follow Up'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 3. Modal: Schedule Meeting */}
        <Dialog open={!!showScheduleMeetingModal} onOpenChange={() => setShowScheduleMeetingModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <CalendarClock className="w-5 h-5 text-blue-600" /> Schedule Franchise Demo
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date *</label>
                  <Input
                    type="date"
                    value={scheduleMeetingData.date}
                    onChange={e => setScheduleMeetingData(d => ({ ...d, date: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Time</label>
                  <Input
                    type="time"
                    value={scheduleMeetingData.time}
                    onChange={e => setScheduleMeetingData(d => ({ ...d, time: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Demo Mode: Online or Offline? *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScheduleMeetingData(d => ({ ...d, type: 'online' }))}
                    className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                      scheduleMeetingData.type === 'online' || scheduleMeetingData.type === 'online_meet'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Video className="w-3.5 h-3.5" /> Online Video Meet
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleMeetingData(d => ({ ...d, type: 'offline' }))}
                    className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                      scheduleMeetingData.type === 'offline' || scheduleMeetingData.type === 'offline_visit'
                        ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" /> Offline Center Visit
                  </button>
                </div>
              </div>

              {scheduleMeetingData.type === 'online' || scheduleMeetingData.type === 'online_meet' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Online Google Meet / Video Link</label>
                  <Input
                    value={scheduleMeetingData.link}
                    onChange={e => setScheduleMeetingData(d => ({ ...d, link: e.target.value }))}
                    placeholder="https://meet.google.com/..."
                    className="h-8 text-xs"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Offline Center / Meeting Location Address</label>
                  <Input
                    value={scheduleMeetingData.link}
                    onChange={e => setScheduleMeetingData(d => ({ ...d, link: e.target.value }))}
                    placeholder="e.g. Franchise Center, Main Market, Mumbai"
                    className="h-8 text-xs"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Assign Meeting / Call To</label>
                <select
                  value={scheduleMeetingData.assigned_to || ''}
                  onChange={e => setScheduleMeetingData(d => ({ ...d, assigned_to: e.target.value }))}
                  className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Keep current ({showScheduleMeetingModal?.assigned_to_name || 'Unassigned'})</option>
                  {assignees.map(a => (
                    <option key={a.id} value={a.id}>{a.name} ({a.role})</option>
                  ))}
                </select>
                <p className="text-[11px] text-blue-600 mt-1">
                  Assignee will automatically receive this call in their Support Center queue.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Agenda / Discussion Points</label>
                <Textarea
                  rows={2}
                  value={scheduleMeetingData.agenda}
                  onChange={e => setScheduleMeetingData(d => ({ ...d, agenda: e.target.value }))}
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowScheduleMeetingModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleScheduleMeetingSubmit} disabled={savingScheduleMeeting} className="bg-blue-600 hover:bg-blue-700 text-white">
                  {savingScheduleMeeting ? 'Scheduling...' : 'Confirm Demo'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 4. Modal: Ticket */}
        <Dialog open={!!showTicketModal} onOpenChange={() => setShowTicketModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Ticket className="w-5 h-5 text-orange-600" /> Raise Internal Support Ticket
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ticket Subject *</label>
                <Input
                  value={ticketData.subject}
                  onChange={e => setTicketData(d => ({ ...d, subject: e.target.value }))}
                  className="h-8 text-xs"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                <select
                  value={ticketData.priority}
                  onChange={e => setTicketData(d => ({ ...d, priority: e.target.value }))}
                  className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High - Urgent</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description & Issue Details</label>
                <Textarea
                  rows={3}
                  value={ticketData.description}
                  onChange={e => setTicketData(d => ({ ...d, description: e.target.value }))}
                  placeholder="Explain requirements, assistance needed..."
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowTicketModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleTicketSubmit} disabled={savingTicket} className="bg-orange-600 hover:bg-orange-700 text-white">
                  {savingTicket ? 'Raising...' : 'Raise Ticket'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 5. Modal: Followup */}
        <Dialog open={!!showFollowupModal} onOpenChange={() => setShowFollowupModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Clock className="w-5 h-5 text-teal-600" /> Schedule Next Follow-up
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Follow-up Date & Time *</label>
                <Input
                  type="datetime-local"
                  value={followupTime}
                  onChange={e => setFollowupTime(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Follow-up Notes / Agenda</label>
                <Textarea
                  rows={3}
                  value={followupNotes}
                  onChange={e => setFollowupNotes(e.target.value)}
                  placeholder="e.g. Call back after territory inspection with partner..."
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowFollowupModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleFollowupSubmit} disabled={savingFollowup} className="bg-teal-600 hover:bg-teal-700 text-white">
                  {savingFollowup ? 'Saving...' : 'Set Follow-up'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 6. Modal: Docs */}
        <Dialog open={!!showDocsModal} onOpenChange={() => setShowDocsModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Paperclip className="w-5 h-5 text-cyan-600" /> Documents & Attachments
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 pt-2 text-xs">
              <p className="text-slate-600">
                Documents for <span className="font-semibold text-slate-900">{showDocsModal?.name}</span>
              </p>
              <div className="border border-dashed border-slate-300 rounded-xl p-4 text-center text-slate-500">
                <Upload className="w-6 h-6 mx-auto text-slate-400 mb-1" />
                <p className="font-medium">Drag & drop partner KYC or MoU files</p>
                <p className="text-[10px] text-slate-400">PDF, JPG, PNG up to 10MB</p>
              </div>
              <div className="flex justify-end pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowDocsModal(null)}>
                  Close
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 7. Modal: Mail */}
        <Dialog open={!!showMailModal} onOpenChange={() => setShowMailModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Mail className="w-5 h-5 text-sky-600" /> Send Email to Franchise Partner
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">To</label>
                <Input
                  value={mailData.to}
                  onChange={e => setMailData(d => ({ ...d, to: e.target.value }))}
                  className="h-8 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
                <Input
                  value={mailData.subject}
                  onChange={e => setMailData(d => ({ ...d, subject: e.target.value }))}
                  className="h-8 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Body</label>
                <Textarea
                  rows={4}
                  value={mailData.body}
                  onChange={e => setMailData(d => ({ ...d, body: e.target.value }))}
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowMailModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleMailSubmit} disabled={sendingMail} className="bg-sky-600 hover:bg-sky-700 text-white">
                  {sendingMail ? 'Sending...' : 'Send Email'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 8. Modal: Add Note */}
        <Dialog open={!!showNoteModal} onOpenChange={() => setShowNoteModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <MessageSquare className="w-5 h-5 text-slate-700" /> Add Note / Comment
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 pt-2">
              <Textarea
                rows={4}
                placeholder="Write observation, update or call notes here..."
                value={newComment}
                onChange={e => setNewComment(e.target.value)}
                className="text-xs"
              />
              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowNoteModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleNoteSubmit} disabled={savingComment} className="bg-slate-800 hover:bg-slate-900 text-white">
                  {savingComment ? 'Saving...' : 'Add Note'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 9. Modal: Assign Executive */}
        <Dialog open={!!showAssignModal} onOpenChange={() => setShowAssignModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <UserPlus className="w-5 h-5 text-indigo-600" /> Assign Franchise Executive
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-100 flex items-start gap-2">
                <Headphones className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div className="text-[11px] text-indigo-900 leading-relaxed">
                  <strong>Support Center Queue:</strong> The selected executive will automatically receive a high-priority call ticket in their <strong>Support Center queue</strong> along with an in-app notification.
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Select Team Member</label>
                <select
                  value={selectedAssigneeId}
                  onChange={e => setSelectedAssigneeId(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Choose salesperson...</option>
                  {assignees.map(a => (
                    <option key={a.id} value={a.id}>{a.name} ({a.role})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Assignment Note</label>
                <Input
                  placeholder="Optional instruction for the salesperson..."
                  value={assignmentNote}
                  onChange={e => setAssignmentNote(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowAssignModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleConfirmAssign} disabled={savingAssign} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                  {savingAssign ? 'Assigning...' : 'Confirm Assignment'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 10. Modal: Lost Lead */}
        <Dialog open={!!showLostModal} onOpenChange={() => setShowLostModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <X className="w-5 h-5 text-red-600" /> Mark Lead as Lost
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Primary Lost Reason</label>
                <select
                  value={lostReason}
                  onChange={e => setLostReason(e.target.value)}
                  className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                >
                  <option value="Not interested">Not interested</option>
                  <option value="Investment budget too high">Investment budget too high</option>
                  <option value="Commercial space unavailable">Commercial space unavailable</option>
                  <option value="Competitor franchise chosen">Competitor franchise chosen</option>
                  <option value="No response after 5+ attempts">No response after 5+ attempts</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Detailed Explanation</label>
                <Textarea
                  rows={3}
                  value={lostNotes}
                  onChange={e => setLostNotes(e.target.value)}
                  placeholder="Any extra feedback from the lead..."
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowLostModal(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleConfirmLost} disabled={savingLost} className="bg-red-600 hover:bg-red-700 text-white">
                  {savingLost ? 'Marking Lost...' : 'Confirm Lost Lead'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 11. Modal: Delete Lead */}
        <Dialog open={!!showDeleteModal} onOpenChange={() => setShowDeleteModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900 text-base font-bold text-red-600">
                <Trash2 className="w-5 h-5 text-red-600" /> Delete Franchise Lead
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 text-xs mt-2">
              <p className="text-slate-600">
                Are you sure you want to permanently delete lead <span className="font-semibold text-slate-900">{showDeleteModal?.name}</span> ({showDeleteModal?.phone})?
              </p>
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800 text-[11px]">
                <strong>Warning:</strong> This cannot be undone.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" type="button" onClick={() => setShowDeleteModal(null)}>
                  Cancel
                </Button>
                <Button type="button" onClick={handleConfirmDelete} disabled={deletingLead} className="bg-red-600 hover:bg-red-700 text-white">
                  {deletingLead ? 'Deleting...' : 'Permanently Delete'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 12. Modal: Excel Import */}
        <Dialog open={showImportModal} onOpenChange={setShowImportModal}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Upload className="w-5 h-5 text-indigo-600" /> Import Franchise Leads (.xlsx)
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              <div className="flex items-center justify-between bg-indigo-50 border border-indigo-100 p-2.5 rounded-xl">
                <span className="text-xs text-indigo-900 font-medium">Download standard Excel template</span>
                <Button size="sm" variant="outline" onClick={downloadSampleTemplate} className="h-7 text-xs bg-white text-indigo-700 border-indigo-200">
                  <Download className="w-3.5 h-3.5 mr-1" /> Template
                </Button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Spreadsheet File (.xlsx, .csv, .xls) *</label>
                <input
                  type="file"
                  accept=".xlsx,.csv,.xls"
                  onChange={e => setImportFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer border border-slate-200 rounded-lg p-1.5"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Batch / Campaign Name</label>
                <Input
                  placeholder="e.g. Pune Franchise Drive 2026"
                  value={importBatchName}
                  onChange={e => setImportBatchName(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" onClick={() => setShowImportModal(false)}>Cancel</Button>
                <Button size="sm" onClick={handleExcelImportSubmit} disabled={uploadingImport || !importFile} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                  {uploadingImport ? <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" /> : <Upload className="w-3.5 h-3.5 mr-1" />}
                  Import Franchise Leads
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 13. Modal: Add Lead (with Demo date & scheduled or not) */}
        <Dialog open={showAddLeadModal} onOpenChange={setShowAddLeadModal}>
          <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <Plus className="w-5 h-5 text-red-600" /> Add New Franchise Lead
              </DialogTitle>
            </DialogHeader>

            <form onSubmit={handleAddLeadSubmit} className="space-y-4 pt-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                  <Input
                    required
                    value={newLeadForm.name}
                    onChange={e => setNewLeadForm(f => ({ ...f, name: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number *</label>
                  <Input
                    required
                    value={newLeadForm.phone}
                    onChange={e => setNewLeadForm(f => ({ ...f, phone: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <Input
                    type="email"
                    value={newLeadForm.email}
                    onChange={e => setNewLeadForm(f => ({ ...f, email: e.target.value }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <CitySearch
                    value={newLeadForm.city || ''}
                    onChange={(city) => setNewLeadForm(f => ({ ...f, city }))}
                    placeholder="Select or search city..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Investment Budget</label>
                  <select
                    value={isCustomNewBudget ? '__custom__' : newLeadForm.investment_budget}
                    onChange={e => {
                      if (e.target.value === '__custom__') {
                        setIsCustomNewBudget(true);
                        if (INVESTMENT_BUDGET_OPTIONS.includes(newLeadForm.investment_budget)) {
                          setNewLeadForm(f => ({ ...f, investment_budget: '' }));
                        }
                      } else {
                        setIsCustomNewBudget(false);
                        setNewLeadForm(f => ({ ...f, investment_budget: e.target.value }));
                      }
                    }}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2 bg-white"
                  >
                    {INVESTMENT_BUDGET_OPTIONS.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                    <option value="__custom__">Custom (Write your own)</option>
                  </select>
                  {isCustomNewBudget && (
                    <Input
                      value={newLeadForm.investment_budget}
                      onChange={e => setNewLeadForm(f => ({ ...f, investment_budget: e.target.value }))}
                      placeholder="Enter budget (e.g. ₹75,000 or ₹4 Lakhs)"
                      className="h-8 text-xs mt-1.5"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Commercial Space</label>
                  <select
                    value={newLeadForm.has_space}
                    onChange={e => setNewLeadForm(f => ({ ...f, has_space: e.target.value }))}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                  >
                    <option value="looking">Looking for Space</option>
                    <option value="yes">Has Commercial Space</option>
                    <option value="no">No Space</option>
                  </select>
                </div>
              </div>

              {/* Demo Session Scheduled or Not with Online/Offline Option */}
              <div className="p-3.5 bg-purple-50/60 border border-purple-100 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-bold text-purple-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newLeadForm.demo_session_scheduled}
                      onChange={e => setNewLeadForm(f => ({ ...f, demo_session_scheduled: e.target.checked }))}
                      className="rounded text-purple-600"
                    />
                    Is Demo / Presentation Session Scheduled?
                  </label>
                  {newLeadForm.demo_session_scheduled && (
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full">
                      {newLeadForm.demo_type === 'online' ? 'Online' : 'Offline'}
                    </span>
                  )}
                </div>

                {newLeadForm.demo_session_scheduled && (
                  <div className="space-y-3 pt-1 border-t border-purple-100">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Demo Mode: Online or Offline? *
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setNewLeadForm(f => ({ ...f, demo_type: 'online' }))}
                          className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                            newLeadForm.demo_type === 'online' || newLeadForm.demo_type === 'online_meet'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Video className="w-3.5 h-3.5" /> Online Demo
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewLeadForm(f => ({ ...f, demo_type: 'offline' }))}
                          className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                            newLeadForm.demo_type === 'offline' || newLeadForm.demo_type === 'offline_visit'
                              ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Users className="w-3.5 h-3.5" /> Offline Demo
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Scheduled Demo Date & Time</label>
                      <Input
                        type="datetime-local"
                        value={newLeadForm.scheduled_demo_at}
                        onChange={e => setNewLeadForm(f => ({ ...f, scheduled_demo_at: e.target.value }))}
                        className="h-8 text-xs"
                      />
                    </div>

                    {newLeadForm.demo_type === 'online' || newLeadForm.demo_type === 'online_meet' ? (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Online Meeting Link (Google Meet / Zoom)</label>
                        <Input
                          placeholder="https://meet.google.com/..."
                          value={newLeadForm.demo_link}
                          onChange={e => setNewLeadForm(f => ({ ...f, demo_link: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Offline Center / Meeting Location Address</label>
                        <Input
                          placeholder="e.g. Franchise Center, Main Market, Mumbai"
                          value={newLeadForm.demo_link}
                          onChange={e => setNewLeadForm(f => ({ ...f, demo_link: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Assign to Executive */}
              {isManager && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assign to Sales Executive</label>
                  <select
                    value={newLeadForm.assigned_to}
                    onChange={e => setNewLeadForm(f => ({ ...f, assigned_to: e.target.value }))}
                    className="w-full h-8 text-xs border border-slate-200 rounded px-2"
                  >
                    <option value="">Leave unassigned</option>
                    {assignees.map(a => (
                      <option key={a.id} value={a.id}>{a.name} ({a.role})</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Initial Notes</label>
                <Textarea
                  rows={2}
                  value={newLeadForm.details}
                  onChange={e => setNewLeadForm(f => ({ ...f, details: e.target.value }))}
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button variant="outline" size="sm" type="button" onClick={() => setShowAddLeadModal(false)}>
                  Cancel
                </Button>
                <Button size="sm" type="submit" disabled={savingNewLead} className="bg-[#D63031] hover:bg-red-700 text-white">
                  {savingNewLead ? 'Adding...' : 'Add Lead'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* 14. Lead Details Drawer (Slide-Over from Right) */}
        {activeLeadDetails && (
          <div className="fixed inset-0 z-50 bg-black/40 flex justify-end">
            <div className="w-full max-w-lg bg-white h-full shadow-2xl overflow-y-auto flex flex-col justify-between p-6">
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b pb-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{activeLeadDetails.name}</h2>
                    <p className="text-xs text-slate-500">{activeLeadDetails.occupation || 'Franchise Applicant'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveLeadDetails(null)}
                    className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl text-xs">
                  <div>
                    <p className="text-slate-400 font-medium">Phone</p>
                    <p className="font-semibold text-slate-800">{activeLeadDetails.phone}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Email</p>
                    <p className="font-semibold text-slate-800 truncate">{activeLeadDetails.email || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">City & State</p>
                    <p className="font-semibold text-slate-800">{activeLeadDetails.city || 'N/A'} {activeLeadDetails.state ? `(${activeLeadDetails.state})` : ''}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Investment Budget</p>
                    <p className="font-semibold text-slate-800">{activeLeadDetails.investment_budget || '₹2.5 Lakhs'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Stage</p>
                    <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                      {activeLeadDetails.status}
                    </span>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Assigned To</p>
                    <p className="font-semibold text-slate-800">{activeLeadDetails.assigned_to_name || 'Unassigned'}</p>
                  </div>
                </div>

                {/* Demo / Presentation Info */}
                <div className="bg-purple-50/70 border border-purple-100 p-3.5 rounded-xl text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-purple-900 flex items-center gap-1.5">
                      <CalendarClock className="w-4 h-4 text-purple-600" /> Demo / Presentation Details
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                      activeLeadDetails.demo_type === 'online' || activeLeadDetails.demo_type === 'online_meet'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-orange-100 text-orange-800'
                    }`}>
                      {activeLeadDetails.demo_type === 'online' || activeLeadDetails.demo_type === 'online_meet' ? (
                        <><Video className="w-3 h-3" /> Online Demo</>
                      ) : (
                        <><Users className="w-3 h-3" /> Offline Demo</>
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-slate-700">
                    <div>
                      <p className="text-[10px] text-slate-400 font-semibold uppercase">Scheduled Time</p>
                      <p className="font-semibold text-slate-900">
                        {activeLeadDetails.scheduled_demo_at
                          ? new Date(activeLeadDetails.scheduled_demo_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                          : 'Not scheduled yet'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 font-semibold uppercase">Demo Status</p>
                      <p className="font-semibold text-slate-900 capitalize">{activeLeadDetails.demo_status || 'none'}</p>
                    </div>
                  </div>
                  {activeLeadDetails.demo_link && (
                    <div className="pt-1 border-t border-purple-100/80">
                      <p className="text-[10px] text-slate-400 font-semibold uppercase">
                        {activeLeadDetails.demo_type === 'online' || activeLeadDetails.demo_type === 'online_meet' ? 'Meeting Link' : 'Location / Address'}
                      </p>
                      {activeLeadDetails.demo_type === 'online' || activeLeadDetails.demo_type === 'online_meet' ? (
                        <a
                          href={activeLeadDetails.demo_link.startsWith('http') ? activeLeadDetails.demo_link : `https://${activeLeadDetails.demo_link}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-purple-700 hover:underline flex items-center gap-1"
                        >
                          {activeLeadDetails.demo_link} <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <p className="font-semibold text-slate-800">{activeLeadDetails.demo_link}</p>
                      )}
                    </div>
                  )}
                </div>

                {activeLeadDetails.notes && (
                  <div>
                    <p className="text-xs font-bold text-slate-700 uppercase mb-1">Notes</p>
                    <div className="p-3 bg-slate-50 rounded-xl text-xs text-slate-700 whitespace-pre-line border border-slate-100">
                      {activeLeadDetails.notes}
                    </div>
                  </div>
                )}

                <div>
                  <p className="text-xs font-bold text-slate-700 uppercase mb-2">Activity & Comments</p>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {(activeLeadDetails.comments || []).length === 0 ? (
                      <p className="text-xs text-slate-400 italic">No notes or comments logged yet</p>
                    ) : (
                      (activeLeadDetails.comments || []).map((c, i) => (
                        <div key={i} className="p-2.5 bg-slate-50 rounded-lg text-xs border border-slate-100">
                          <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                            <span className="font-semibold text-slate-600">{c.user_name || 'User'}</span>
                            <span>{new Date(c.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                          <p className="text-slate-700">{c.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t flex gap-2">
                {!['converted', 'won', 'active'].includes(activeLeadDetails.status) && (
                  <Button
                    onClick={() => handleMarkConverted(activeLeadDetails)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Mark Converted
                  </Button>
                )}
                <Button
                  onClick={() => openEditModal(activeLeadDetails)}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-white text-xs"
                >
                  <Edit className="w-3.5 h-3.5 mr-1" /> Edit Lead / Proposal
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setActiveLeadDetails(null)}
                  className="text-xs"
                >
                  Close
                </Button>
              </div>
            </div>
          </div>
        )}

      </div>
    </AdminLayout>
  );
}
