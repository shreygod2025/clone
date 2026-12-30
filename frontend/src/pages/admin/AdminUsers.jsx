import { useState, useEffect } from 'react';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import { 
  Search, Plus, User, Mail, Key, Shield, CheckCircle, XCircle, 
  Edit, Trash2, Copy, Users, Settings, Eye, EyeOff, Save, X, Phone, BarChart3, FileSpreadsheet, Network,
  Cake, Heart, Calendar, Home, Building2, UserMinus, Undo2, ArrowRightLeft, AlertTriangle, LogOut, ClipboardCheck
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Checkbox } from '../../components/ui/checkbox';
import { toast } from 'sonner';
import { format } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import CitySearch from '../../components/CitySearch';
import BulkEmailModal from '../../components/BulkEmailModal';
import ImportSalariesModal from '../../components/ImportSalariesModal';
import OrgChartView from './OrgChartView';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { getCachedData, hasCachedData, invalidateCache } from '../../utils/apiCache';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// All available admin sections/permissions
const ALL_SECTIONS = [
  { value: 'dashboard', label: 'Dashboard', description: 'View admin dashboard and analytics' },
  { value: 'students', label: 'Student CRM', description: 'Manage student inquiries and demos' },
  { value: 'schools', label: 'School CRM', description: 'Manage school partnerships (scoped to assigned leads)' },
  { value: 'schools.view_all', label: '↳ School CRM — View All Leads', description: 'View and manage all school leads across the entire team', parent: 'schools' },
  { value: 'future_skills', label: 'Future Skills CRM', description: 'Manage Future Skills leads, trials, customers and centres' },
  { value: 'future_skills.economics',        label: '↳ Centre Economics',       description: 'Add & view centre P&L (Rent, Teacher, Capex, Marketing)', parent: 'future_skills' },
  { value: 'orders', label: 'Orders', description: 'Manage school and student payments' },
  { value: 'orders.school',          label: '↳ School Payments',                description: 'Only school payments tab', parent: 'orders' },
  { value: 'orders.student',         label: '↳ Student Payments',               description: 'Only student payments tab', parent: 'orders' },
  { value: 'orders.school_students', label: '↳ School Student Payments (Online)', description: 'Only school-student online payments tab', parent: 'orders' },
  { value: 'orders.robotics_shop',   label: '↳ Robotics Shop Orders',           description: 'Only robotics shop orders tab', parent: 'orders' },
  { value: 'expenses', label: 'Expenses', description: 'Manage school expenses and cost tracking' },
  { value: 'expenses.list', label: '↳ Expenses list only', description: 'Manage expense entries — hides P&L', parent: 'expenses' },
  { value: 'expenses.pnl',  label: '↳ P&L only',          description: 'View Profit & Loss only', parent: 'expenses' },
  { value: 'educators', label: 'Educators', description: 'Manage educator applications and assignments' },
  { value: 'competitions', label: 'Competitions', description: 'Manage Techfest & other competition registrations' },
  { value: 'growth_partners', label: 'Growth Partners', description: 'Manage growth partner applications' },
  { value: 'edupreneur_crm', label: 'Edupreneur CRM', description: 'Manage OLL Edupreneur 6-stage recruitment, workshop, LMS onboarding & leaderboard' },
  { value: 'edupreneur_partner', label: 'Edupreneur Partner Portal', description: 'Restricted Future Skills partner dashboard (own school leads & reports only)' },
  { value: 'franchise_crm', label: 'Franchise CRM', description: 'Manage franchise leads, demos, follow-ups, conversions, calendar & onboarding' },
  { value: 'franchise_crm.full_access', label: '↳ Franchise CRM — Full Access', description: 'View and manage all franchise leads & stats across all team members', parent: 'franchise_crm' },
  { value: 'b2b_crm', label: 'B2B CRM', description: 'Access B2B school/enterprise pipeline' },
  { value: 'team_applications', label: 'Team Applications', description: 'View and manage team hirings, requirements & applications' },
  { value: 'support', label: 'Support Center', description: 'Handle support queries' },
  { value: 'support.view_all', label: '↳ Support Center — View All Tickets', description: 'See the entire support queue instead of only assigned tickets', parent: 'support' },
  { value: 'blogs', label: 'Blogs', description: 'Create and manage blog posts' },
  { value: 'reports', label: 'Reports', description: 'View analytics and reports' },
  { value: 'data_center', label: 'Data Center', description: 'Manage platform data and exports' },
  { value: 'central_database', label: 'Central Database', description: 'City-wise consolidated view of every team member, growth partner, teacher, school, student and centre — includes contact details' },
  { value: 'field_reports', label: 'Field Reports', description: 'Log check-ins, school visits and meeting notes from the field. Reports view is scoped: users see their own; grant to managers to see the whole team.' },
  { value: 'field_reports_admin', label: '↳ Field Reports — All Team View', description: 'View field check-ins and school visits across the entire team', parent: 'field_reports' },
  { value: 'telecalling', label: 'Telecalling', description: 'Cold-call queue: work assigned contacts, mark call outcomes, promote interested leads to School CRM. Admins see everything and can bulk-import.' },
  { value: 'settings', label: 'Settings', description: 'Manage cities, centers, blogs, team openings' },
  { value: 'requirements', label: 'Requirements', description: 'Manage educator requirements' },
  { value: 'users', label: 'Users & Roles', description: 'Manage users and role permissions' },
];

// Default roles to create
const DEFAULT_ROLES = [
  {
    name: 'Center Partner',
    description: 'Center partners can manage their center operations',
    permissions: ['dashboard', 'students', 'educators', 'support'],
    is_system: true
  },
  {
    name: 'Growth Partner',
    description: 'Growth partners can view their referrals and leads',
    permissions: ['dashboard', 'students', 'growth_partners', 'pricing'],
    is_system: true
  },
  {
    name: 'Sales Team',
    description: 'Sales team members can manage student and school CRM',
    permissions: ['dashboard', 'students', 'schools', 'orders', 'support'],
    is_system: false
  },
  {
    name: 'Content Manager',
    description: 'Content managers can manage blogs and settings',
    permissions: ['dashboard', 'blogs', 'settings'],
    is_system: false
  },
  {
    name: 'Accounts Team',
    description: 'Accounts team can manage orders and payments',
    permissions: ['dashboard', 'orders', 'reports'],
    is_system: false
  }
];

// Extracted so its JSX doesn't add to AdminUsers' already-deep JSX depth
// (babel-loader's traversal blows the stack on very large single-file JSX).

const AdminUsers = () => {
  const { getAuthHeaders } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('users');
  const [users, setUsers] = useState(() => getCachedData('/team-users') || []);
  const [roles, setRoles] = useState(() => getCachedData('/roles') || []);
  const [loading, setLoading] = useState(() => !hasCachedData('/team-users'));
  const [searchQuery, setSearchQuery] = useState('');
  
  // Filters for users
  const [cityFilter, setCityFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Bulk email modal
  const [showBulkEmailModal, setShowBulkEmailModal] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState(new Set());

  // Salary import modal
  const [showSalaryImportModal, setShowSalaryImportModal] = useState(false);
  
  // User modals
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(null);
  // Transfer & Deactivate flow
  const [transferUser, setTransferUser] = useState(null);         // source
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [pastUsers, setPastUsers] = useState([]);
  const [pastLoading, setPastLoading] = useState(false);

  // Employee Exit / Leaving flow with Checklist & Access Revocation
  const [exitUser, setExitUser] = useState(null);
  const [exitForm, setExitForm] = useState({
    leaving_date: new Date().toISOString().slice(0, 10),
    exit_type: 'voluntary',
    exit_reason: '',
    notice_period_served: true,
    target_user_id: '',
    exit_checklist: {
      knowledge_transfer: false,
      assets_returned: false,
      exit_docs_signed: false,
      fnf_settled: false,
      email_and_tools_revoked: true,
    },
  });
  const [exitBusy, setExitBusy] = useState(false);

  // Manual Meeting Attendance (2-3 week interim tracking)
  const [meetings, setMeetings] = useState([]);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [meetingSaving, setMeetingSaving] = useState(false);
  const [meetingForm, setMeetingForm] = useState({
    title: '',
    meeting_date: new Date().toISOString().slice(0, 10),
    category: 'Team Sync',
    attendee_ids: [],
    notes: '',
  });
  const [pastExitFilter, setPastExitFilter] = useState('all'); // all | voluntary | performance_termination
  
  // Role modals
  const [showAddRoleModal, setShowAddRoleModal] = useState(false);
  const [editRole, setEditRole] = useState(null);
  const [showDeleteRoleConfirm, setShowDeleteRoleConfirm] = useState(null);
  
  // User form
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    phone: '',
    username: '',
    password: '',
    role_id: '',
    city: '',
    reports_to: '',
    permissions: [],
    is_active: true,
    date_of_birth: '',
    marital_status: '',
    anniversary_date: '',
    joining_date: '',
    work_mode: '',
  });
  
  // Role form
  const [roleForm, setRoleForm] = useState({
    name: '',
    description: '',
    permissions: [],
    kpis: [],
    is_active: true,
    grants_full_access: false,
  });

  // KPI catalog (grouped by category) for role builder
  const [kpiCatalog, setKpiCatalog] = useState({ grouped: {}, catalog: [] });

  useEffect(() => {
    fetchData();
    // Fetch KPI catalog for role builder
    fetchClient.get(`${API}/kpis/catalog`, { headers: getAuthHeaders() })
      .then(res => setKpiCatalog(res.data || { grouped: {}, catalog: [] }))
      .catch(() => setKpiCatalog({ grouped: {}, catalog: [] }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async (options = {}) => {
    const force = options?.force === true;
    if (!hasCachedData('/team-users') || force) {
      setLoading(true);
    }
    try {
      const [usersRes, rolesRes] = await Promise.all([
        fetchClient.get(`${API}/team-users`, { headers: getAuthHeaders() }),
        fetchClient.get(`${API}/roles`, { headers: getAuthHeaders() }).catch(() => ({ data: [] }))
      ]);
      setUsers(usersRes.data || []);
      
      // If no roles exist, create default roles
      let fetchedRoles = rolesRes.data || [];
      if (fetchedRoles.length === 0) {
        await createDefaultRoles();
        const newRolesRes = await fetchClient.get(`${API}/roles`, { headers: getAuthHeaders() });
        fetchedRoles = newRolesRes.data || [];
      }
      setRoles(fetchedRoles);
    } catch (error) {
      console.error('Failed to fetch data:', error);
      toast.error('Failed to fetch data');
    } finally {
      setLoading(false);
    }
  };

  const createDefaultRoles = async () => {
    for (const role of DEFAULT_ROLES) {
      try {
        await fetchClient.post(`${API}/roles`, role, { headers: getAuthHeaders() });
      } catch (error) {
        console.error('Failed to create default role:', error);
      }
    }
  };

  // User handlers
  const handleSaveUser = async () => {
    if (!userForm.name || !userForm.email || !userForm.username) {
      toast.error('Please fill all required fields');
      return;
    }

    if (!editUser && !userForm.joining_date) {
      toast.error('Joining Date is compulsory when adding an employee');
      return;
    }
    
    if (!editUser && !userForm.password) {
      toast.error('Password is required for new users');
      return;
    }
    
    if (!/^[a-z0-9_-]+$/.test(userForm.username)) {
      toast.error('Username can only contain lowercase letters, numbers, hyphens and underscores');
      return;
    }
    
    try {
      // Get permissions from role if selected
      let permissions = userForm.permissions;
      if (userForm.role_id) {
        const selectedRole = roles.find(r => r.id === userForm.role_id);
        if (selectedRole) {
          permissions = selectedRole.permissions;
        }
      }
      
      const userData = {
        ...userForm,
        permissions
      };
      
      if (editUser) {
        // Don't send password if empty (not changing)
        if (!userData.password) delete userData.password;
        await fetchClient.patch(`${API}/team-users/${editUser.id}`, userData, { headers: getAuthHeaders() });
        toast.success('User updated successfully');
      } else {
        await fetchClient.post(`${API}/team-users`, userData, { headers: getAuthHeaders() });
        toast.success('User created successfully');
      }
      
      setShowAddUserModal(false);
      setEditUser(null);
      resetUserForm();
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to save user');
    }
  };

  const handleDeleteUser = async (id) => {
    try {
      await fetchClient.delete(`${API}/team-users/${id}`, { headers: getAuthHeaders() });
      toast.success('User deleted');
      setShowDeleteConfirm(null);
      fetchData();
    } catch (error) {
      toast.error('Failed to delete user');
    }
  };

  const toggleUserStatus = async (user) => {
    const isCurrentlyActive = user.is_active !== false;
    const actionLabel = isCurrentlyActive ? 'deactivate (make inactive)' : 'activate';
    const userLabel = user.name || user.email || 'this user';
    const confirmed = window.confirm(
      `Are you sure you want to ${actionLabel} "${userLabel}"?${
        isCurrentlyActive ? '\n\nInactive users cannot access the portal until reactivated.' : ''
      }`
    );
    if (!confirmed) return;
    try {
      await fetchClient.patch(`${API}/team-users/${user.id}`, {
        is_active: !isCurrentlyActive
      }, { headers: getAuthHeaders() });
      toast.success(isCurrentlyActive ? 'User deactivated' : 'User activated');
      fetchData();
    } catch (error) {
      toast.error('Failed to update user');
    }
  };

  const resetUserForm = () => {
    setUserForm({
      name: '',
      email: '',
      phone: '',
      username: '',
      password: '',
      role_id: '',
      city: '',
      reports_to: '',
      permissions: [],
      is_active: true,
      date_of_birth: '',
      marital_status: '',
      anniversary_date: '',
      joining_date: '',
      work_mode: '',
    });
  };

  // ── Transfer & Deactivate ────────────────────────────────────────
  const openTransfer = (u) => {
    setTransferUser(u);
    setTransferTargetId('');
    setTransferReason('');
  };
  const closeTransfer = () => {
    setTransferUser(null);
    setTransferTargetId('');
    setTransferReason('');
  };
  const confirmTransfer = async () => {
    if (!transferUser || !transferTargetId) {
      toast.error('Please select a team member to transfer to');
      return;
    }
    setTransferBusy(true);
    try {
      const res = await fetchClient.post(
        `${API}/team-users/${transferUser.id}/transfer-deactivate`,
        { target_user_id: transferTargetId, reason: transferReason },
        { headers: getAuthHeaders() },
      );
      toast.success(res.data?.message || 'Transferred & deactivated');
      closeTransfer();
      fetchData();
      if (activeTab === 'past-team') loadPastUsers();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Transfer failed');
    } finally {
      setTransferBusy(false);
    }
  };

  const openExitModal = (u) => {
    setExitUser(u);
    setExitForm({
      leaving_date: new Date().toISOString().slice(0, 10),
      exit_type: 'voluntary',
      exit_reason: '',
      notice_period_served: true,
      target_user_id: '',
      exit_checklist: {
        knowledge_transfer: false,
        assets_returned: false,
        exit_docs_signed: false,
        fnf_settled: false,
        email_and_tools_revoked: true,
      },
    });
  };

  const confirmEmployeeExit = async () => {
    if (!exitUser) return;
    if (!exitForm.leaving_date) {
      toast.error('Leaving date is required');
      return;
    }
    if (!exitForm.exit_reason.trim()) {
      toast.error('Exit reason is required');
      return;
    }
    setExitBusy(true);
    try {
      const res = await fetchClient.post(
        `${API}/team-users/${exitUser.id}/exit`,
        exitForm,
        { headers: getAuthHeaders() }
      );
      toast.success(res.data?.message || 'Employee exit recorded & access revoked');
      setExitUser(null);
      invalidateCache('/team-users');
      fetchData({ force: true });
      if (activeTab === 'past-team') loadPastUsers();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Failed to record employee exit');
    } finally {
      setExitBusy(false);
    }
  };

  const loadMeetings = async () => {
    setMeetingsLoading(true);
    try {
      const res = await fetchClient.get(`${API}/hr/meetings`, { headers: getAuthHeaders() });
      setMeetings(res.data || []);
    } catch {
      toast.error('Failed to load meeting attendance');
    } finally {
      setMeetingsLoading(false);
    }
  };

  const handleSaveMeeting = async () => {
    if (!meetingForm.title.trim() || !meetingForm.meeting_date) {
      toast.error('Meeting title and date are required');
      return;
    }
    const activeEmployees = users.filter((u) => u.is_active !== false);
    const attendeeNames = activeEmployees
      .filter((u) => meetingForm.attendee_ids.includes(u.id))
      .map((u) => u.name);
    setMeetingSaving(true);
    try {
      await fetchClient.post(
        `${API}/hr/meetings`,
        {
          title: meetingForm.title,
          meeting_date: meetingForm.meeting_date,
          category: meetingForm.category,
          attendee_ids: meetingForm.attendee_ids,
          attendee_names: attendeeNames,
          attended_count: meetingForm.attendee_ids.length,
          expected_count: activeEmployees.length || meetingForm.attendee_ids.length,
          notes: meetingForm.notes,
        },
        { headers: getAuthHeaders() }
      );
      toast.success('Meeting attendance logged');
      setMeetingForm({
        title: '',
        meeting_date: new Date().toISOString().slice(0, 10),
        category: 'Team Sync',
        attendee_ids: [],
        notes: '',
      });
      loadMeetings();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Failed to save meeting attendance');
    } finally {
      setMeetingSaving(false);
    }
  };

  const handleDeleteMeeting = async (id) => {
    if (!window.confirm('Delete this meeting attendance record?')) return;
    try {
      await fetchClient.delete(`${API}/hr/meetings/${id}`, { headers: getAuthHeaders() });
      toast.success('Meeting record deleted');
      loadMeetings();
    } catch {
      toast.error('Failed to delete meeting record');
    }
  };

  const loadPastUsers = async () => {
    setPastLoading(true);
    try {
      const res = await fetchClient.get(`${API}/team-users/past/list`, { headers: getAuthHeaders() });
      setPastUsers(res.data || []);
    } catch (e) {
      toast.error('Failed to load past team members');
    } finally {
      setPastLoading(false);
    }
  };

  const undoTransfer = async (u) => {
    if (!window.confirm(`Undo transfer for ${u.name}? Their schools & queries will move back, and login will be re-enabled.`)) return;
    try {
      const res = await fetchClient.post(`${API}/team-users/${u.id}/undo-transfer`, {}, { headers: getAuthHeaders() });
      toast.success(res.data?.message || 'Transfer undone');
      loadPastUsers();
      fetchData();
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'Undo failed');
    }
  };

  // Role handlers
  const handleSaveRole = async () => {
    if (!roleForm.name) {
      toast.error('Please enter a role name');
      return;
    }
    
    if (roleForm.permissions.length === 0) {
      toast.error('Please select at least one permission');
      return;
    }
    
    try {
      if (editRole) {
        await fetchClient.patch(`${API}/roles/${editRole.id}`, roleForm, { headers: getAuthHeaders() });
        toast.success('Role updated successfully');
      } else {
        await fetchClient.post(`${API}/roles`, roleForm, { headers: getAuthHeaders() });
        toast.success('Role created successfully');
      }
      
      setShowAddRoleModal(false);
      setEditRole(null);
      resetRoleForm();
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to save role');
    }
  };

  const handleDeleteRole = async (id) => {
    try {
      await fetchClient.delete(`${API}/roles/${id}`, { headers: getAuthHeaders() });
      toast.success('Role deleted');
      setShowDeleteRoleConfirm(null);
      fetchData();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to delete role');
    }
  };

  const resetRoleForm = () => {
    setRoleForm({
      name: '',
      description: '',
      permissions: [],
      kpis: [],
      is_active: true,
      grants_full_access: false,
    });
  };

  const toggleRoleKpi = (kpiId) => {
    const current = roleForm.kpis || [];
    if (current.includes(kpiId)) {
      setRoleForm({ ...roleForm, kpis: current.filter(k => k !== kpiId) });
    } else {
      setRoleForm({ ...roleForm, kpis: [...current, kpiId] });
    }
  };

  const toggleRolePermission = (permission) => {
    const current = roleForm.permissions;
    if (current.includes(permission)) {
      setRoleForm({ ...roleForm, permissions: current.filter(p => p !== permission) });
    } else {
      setRoleForm({ ...roleForm, permissions: [...current, permission] });
    }
  };

  const filteredUsers = users.filter(u => {
    const matchesSearch = 
      u.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.username?.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesCity = !cityFilter || u.city?.toLowerCase() === cityFilter.toLowerCase();
    const matchesRole = !roleFilter || u.role_id === roleFilter;
    const matchesStatus = !statusFilter || 
      (statusFilter === 'active' && u.is_active) ||
      (statusFilter === 'inactive' && !u.is_active);
    
    return matchesSearch && matchesCity && matchesRole && matchesStatus;
  });

  // Get unique cities from users
  const uniqueCities = [...new Set(users.map(u => u.city).filter(Boolean))];

  const filteredRoles = roles.filter(r =>
    r.name?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const getRoleName = (roleId) => {
    const role = roles.find(r => r.id === roleId);
    return role?.name || 'Custom';
  };

  return (
    <AdminLayout title="Users & Roles">
      <div className="space-y-6">
        {/* Tabs */}
        <div className="flex gap-2 border-b border-slate-200 pb-2">
          <button
            onClick={() => setActiveTab('users')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'users' 
                ? 'bg-[#1E3A5F] text-white' 
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Users className="w-4 h-4" />
            Users
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              activeTab === 'users' ? 'bg-white/20' : 'bg-slate-200'
            }`}>
              {users.length}
            </span>
          </button>
          <button
            onClick={() => setActiveTab('roles')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'roles' 
                ? 'bg-[#1E3A5F] text-white' 
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Shield className="w-4 h-4" />
            Roles
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              activeTab === 'roles' ? 'bg-white/20' : 'bg-slate-200'
            }`}>
              {roles.length}
            </span>
          </button>
          <button
            onClick={() => { setActiveTab('past-team'); loadPastUsers(); }}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'past-team'
                ? 'bg-[#1E3A5F] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
            data-testid="past-team-tab"
          >
            <UserMinus className="w-4 h-4" />
            Past Team Members
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              activeTab === 'past-team' ? 'bg-white/20' : 'bg-slate-200'
            }`}>
              {pastUsers.length}
            </span>
          </button>
          <button
            onClick={() => { setActiveTab('meeting-attendance'); loadMeetings(); }}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'meeting-attendance'
                ? 'bg-[#1E3A5F] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
            data-testid="meeting-attendance-tab"
          >
            <ClipboardCheck className="w-4 h-4" />
            Meeting Attendance
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              activeTab === 'meeting-attendance' ? 'bg-white/20' : 'bg-slate-200'
            }`}>
              {meetings.length}
            </span>
          </button>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-wrap gap-4 items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${activeTab}...`}
              className="pl-10"
            />
          </div>
          
          {/* Filters for Users tab */}
          {activeTab === 'users' && (
            <>
              <select
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="h-10 px-4 border border-slate-200 rounded-lg bg-white text-sm"
              >
                <option value="">All Cities</option>
                {uniqueCities.map(city => (
                  <option key={city} value={city}>{city}</option>
                ))}
              </select>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="h-10 px-4 border border-slate-200 rounded-lg bg-white text-sm"
              >
                <option value="">All Roles</option>
                {roles.map(role => (
                  <option key={role.id} value={role.id}>{role.name}</option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-10 px-4 border border-slate-200 rounded-lg bg-white text-sm"
              >
                <option value="">All Status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </>
          )}
          
          {activeTab !== 'past-team' && (
            <Button
              onClick={() => {
                if (activeTab === 'users') {
                  setEditUser(null);
                  resetUserForm();
                  setShowAddUserModal(true);
                } else {
                  setEditRole(null);
                  resetRoleForm();
                  setShowAddRoleModal(true);
                }
              }}
              className="bg-[#D63031] hover:bg-[#c0392b]"
            >
              <Plus className="w-4 h-4 mr-2" />
              Add {activeTab === 'users' ? 'User' : 'Role'}
            </Button>
          )}
          <Button
            onClick={() => navigate('/admin/org-chart')}
            variant="outline"
            className="border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#1E3A5F]/5"
            data-testid="open-org-chart-btn"
          >
            <Network className="w-4 h-4 mr-2" />
            Org Chart
          </Button>
          {activeTab === 'users' && (
            <>
              <Button
                onClick={() => setShowSalaryImportModal(true)}
                className="bg-emerald-500 hover:bg-emerald-600 text-white"
                data-testid="import-salaries-btn"
                title="Import team salary Excel/CSV"
              >
                <FileSpreadsheet className="w-4 h-4 mr-2" />
                Import Salaries
              </Button>
              <Button
                onClick={() => {
                const recipients = filteredUsers
                  .filter(u => selectedUserIds.has(u.id) && u.email)
                  .map(u => ({ email: u.email, name: u.name || '' }));
                if (recipients.length === 0) {
                  // If nothing selected, offer to email ALL filtered active users
                  const allRecipients = filteredUsers
                    .filter(u => u.email && u.is_active !== false)
                    .map(u => ({ email: u.email, name: u.name || '' }));
                  if (allRecipients.length === 0) {
                    toast.error('No users with email in the current view');
                    return;
                  }
                  if (!window.confirm(`No users selected. Send to all ${allRecipients.length} active user(s) in the current view?`)) return;
                  setSelectedUserIds(new Set(filteredUsers.filter(u => u.email && u.is_active !== false).map(u => u.id)));
                }
                setShowBulkEmailModal(true);
              }}
              className="bg-[#1E3A5F] hover:bg-[#162d4a] text-white"
              data-testid="bulk-email-team-btn"
            >
              <Mail className="w-4 h-4 mr-2" />
              Bulk Email {selectedUserIds.size > 0 && `(${selectedUserIds.size})`}
            </Button>
            </>
          )}
        </div>

        {/* Users Tab */}
        {activeTab === 'users' && (
          <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full min-w-[800px]">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left w-8">
                    <input
                      type="checkbox"
                      checked={filteredUsers.length > 0 && filteredUsers.every(u => selectedUserIds.has(u.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedUserIds(new Set([...selectedUserIds, ...filteredUsers.filter(u => u.email).map(u => u.id)]));
                        } else {
                          const next = new Set(selectedUserIds);
                          filteredUsers.forEach(u => next.delete(u.id));
                          setSelectedUserIds(next);
                        }
                      }}
                      className="w-4 h-4 accent-[#1E3A5F] cursor-pointer"
                      data-testid="select-all-users-checkbox"
                    />
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Username</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Role</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">City</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Joining / Leaving</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map(user => (
                  <tr key={user.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedUserIds.has(user.id)}
                        disabled={!user.email}
                        onChange={(e) => {
                          const next = new Set(selectedUserIds);
                          if (e.target.checked) next.add(user.id); else next.delete(user.id);
                          setSelectedUserIds(next);
                        }}
                        className="w-4 h-4 accent-[#1E3A5F] cursor-pointer disabled:opacity-40"
                        data-testid={`select-user-${user.id}`}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#1E3A5F] flex items-center justify-center text-white font-medium">
                          {user.name?.charAt(0)?.toUpperCase() || 'U'}
                        </div>
                        <div>
                          <p className="font-medium text-slate-800">{user.name}</p>
                          <p className="text-sm text-slate-500">{user.email}</p>
                          {user.phone && (
                            <p className="text-xs text-slate-400 flex items-center gap-1">
                              <Phone className="w-3 h-3" /> {user.phone}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <code className="text-sm bg-slate-100 px-2 py-1 rounded">{user.username}</code>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-medium">
                        {getRoleName(user.role_id)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-sm text-slate-600">{user.city || '-'}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>In: {user.joining_date ? format(new Date(user.joining_date), 'dd MMM yyyy') : '—'}</div>
                      {user.leaving_date && (
                        <div className="text-red-600 font-medium">Out: {format(new Date(user.leaving_date), 'dd MMM yyyy')}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        user.is_active !== false ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                      }`}>
                        {user.is_active !== false ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => toggleUserStatus(user)}
                        className={`p-1.5 rounded-lg mr-1 ${
                          user.is_active !== false ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-500'
                        }`}
                        title={user.is_active !== false ? 'Deactivate' : 'Activate'}
                        data-testid={`toggle-user-active-${user.id}`}
                      >
                        {user.is_active !== false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => navigate(`/admin/users/${user.id}/performance`)}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                        title="View performance"
                        data-testid={`user-performance-btn-${user.id}`}
                      >
                        <BarChart3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          setEditUser(user);
                          setUserForm({
                            name: user.name,
                            email: user.email,
                            phone: user.phone || '',
                            username: user.username,
                            password: '',
                            role_id: user.role_id || '',
                            city: user.city || '',
                            reports_to: user.reports_to || '',
                            permissions: user.permissions || [],
                            is_active: user.is_active !== false,
                            date_of_birth: user.date_of_birth || '',
                            marital_status: user.marital_status || '',
                            anniversary_date: user.anniversary_date || '',
                            joining_date: user.joining_date || '',
                            work_mode: user.work_mode || '',
                          });
                          setShowAddUserModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      {user.is_active !== false && (
                        <>
                          <button
                            onClick={() => openTransfer(user)}
                            className="p-1.5 hover:bg-orange-50 rounded-lg text-orange-600 ml-1"
                            title="Transfer & Deactivate"
                            data-testid={`transfer-deactivate-btn-${user.id}`}
                          >
                            <ArrowRightLeft className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => openExitModal(user)}
                            className="p-1.5 hover:bg-red-50 rounded-lg text-rose-600 ml-1"
                            title="Employee Exit / Leaving (Revoke All Access)"
                            data-testid={`employee-exit-btn-${user.id}`}
                          >
                            <LogOut className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => setShowDeleteConfirm(user)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500 ml-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center">
                      <LoadingSpinner text="Loading team members..." />
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No users found. Click &quot;Add User&quot; to create a new team member.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}

        {/* Past Team Members Tab */}
        {activeTab === 'past-team' && (
          <div className="space-y-4" data-testid="past-team-panel">
            {/* Voluntary Exits vs Performance Terminations Tracker */}
            {pastUsers.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setPastExitFilter('all')}
                  className={`p-3 rounded-xl border text-left transition ${
                    pastExitFilter === 'all' ? 'border-[#1E3A5F] bg-slate-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs text-slate-500">All Exits</div>
                  <div className="text-xl font-bold text-[#1E3A5F]">{pastUsers.length}</div>
                </button>
                <button
                  type="button"
                  onClick={() => setPastExitFilter('voluntary')}
                  className={`p-3 rounded-xl border text-left transition ${
                    pastExitFilter === 'voluntary' ? 'border-amber-500 bg-amber-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs text-amber-700">Voluntary Exits</div>
                  <div className="text-xl font-bold text-amber-800">
                    {pastUsers.filter((u) => u.exit_type !== 'performance_termination').length}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPastExitFilter('performance_termination')}
                  className={`p-3 rounded-xl border text-left transition ${
                    pastExitFilter === 'performance_termination' ? 'border-red-500 bg-red-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs text-red-700">Performance Terminations</div>
                  <div className="text-xl font-bold text-red-700">
                    {pastUsers.filter((u) => u.exit_type === 'performance_termination').length}
                  </div>
                </button>
              </div>
            )}
          <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
            {pastLoading ? (
              <LoadingSpinner text="Loading past team members…" />
            ) : pastUsers.length === 0 ? (
              <div className="p-12 text-center">
                <UserMinus className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <div className="font-semibold text-slate-700">No past team members yet</div>
                <p className="text-sm text-slate-500 mt-1">
                  Users off-boarded via Employee Exit or Transfer &amp; Deactivate will appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2 text-left">Person</th>
                      <th className="px-4 py-2 text-left">Role</th>
                      <th className="px-4 py-2 text-left">Joining Date</th>
                      <th className="px-4 py-2 text-left">Leaving Date</th>
                      <th className="px-4 py-2 text-left">Exit Type &amp; Notice</th>
                      <th className="px-4 py-2 text-left">Transferred To</th>
                      <th className="px-4 py-2 text-left">Reason &amp; Checklist</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pastUsers
                      .filter((u) => {
                        if (pastExitFilter === 'all') return true;
                        if (pastExitFilter === 'performance_termination') return u.exit_type === 'performance_termination';
                        return u.exit_type !== 'performance_termination';
                      })
                      .map((u) => {
                      const cl = u.exit_checklist || {};
                      const doneCount = Object.values(cl).filter(Boolean).length;
                      const totalCl = Object.keys(cl).length;
                      return (
                      <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50" data-testid={`past-user-row-${u.id}`}>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-800">{u.name || '—'}</div>
                          <div className="text-[11px] text-slate-500">{u.email}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{getRoleName(u.role_id) || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {u.joining_date ? format(new Date(u.joining_date), 'dd MMM yyyy') : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 font-medium">
                          {u.leaving_date
                            ? format(new Date(u.leaving_date), 'dd MMM yyyy')
                            : (u.deactivated_at ? format(new Date(u.deactivated_at), 'dd MMM yyyy') : '—')}
                        </td>
                        <td className="px-4 py-2.5">
                          {u.exit_type ? (
                            <div className="space-y-1">
                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                u.exit_type === 'performance_termination'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}>
                                {u.exit_type === 'performance_termination' ? 'Performance Termination' : 'Voluntary Exit'}
                              </span>
                              <div className="text-[11px] text-slate-500">
                                Notice: {u.notice_period_served ? 'Served' : 'Not Served'}
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {u.transferred_to_name || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 text-xs max-w-[240px]">
                          <div className="truncate" title={u.exit_reason || u.transfer_reason || ''}>
                            {u.exit_reason || u.transfer_reason || '—'}
                          </div>
                          {totalCl > 0 && (
                            <div className="text-[11px] text-emerald-700 mt-0.5">
                              Checklist: {doneCount}/{totalCl} • Access Revoked
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {u.can_undo ? (
                            <button
                              onClick={() => undoTransfer(u)}
                              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-medium"
                              data-testid={`undo-transfer-${u.id}`}
                            >
                              <Undo2 className="w-3 h-3" /> Undo transfer
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">Undo window expired</span>
                          )}
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </div>
        )}

        {/* Manual Meeting Attendance Tab (Interim 2–3 week HR tracking) */}
        {activeTab === 'meeting-attendance' && (
          <div className="space-y-6" data-testid="meeting-attendance-panel">
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="font-semibold text-[#1E3A5F] text-base">Log Manual Meeting Attendance</h3>
                  <p className="text-xs text-slate-500">Interim manual tracker (2–3 weeks) feeding the Employee Engagement &amp; Meeting Attendance KPI.</p>
                </div>
                <span className="text-xs px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 font-medium">
                  Active Staff Pool: {users.filter((u) => u.is_active !== false).length}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Meeting Title *</label>
                  <Input
                    value={meetingForm.title}
                    onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })}
                    placeholder="e.g., Weekly All-Hands Sync"
                    data-testid="meeting-title-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Meeting Date *</label>
                  <Input
                    type="date"
                    value={meetingForm.meeting_date}
                    onChange={(e) => setMeetingForm({ ...meetingForm, meeting_date: e.target.value })}
                    data-testid="meeting-date-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                  <select
                    value={meetingForm.category}
                    onChange={(e) => setMeetingForm({ ...meetingForm, category: e.target.value })}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                  >
                    <option value="Team Sync">Team Sync</option>
                    <option value="All-Hands">All-Hands</option>
                    <option value="Educator Review">Educator Review</option>
                    <option value="HR Standup">HR Standup</option>
                    <option value="Training Session">Training Session</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-slate-600">
                    Mark Present Employees ({meetingForm.attendee_ids.length} / {users.filter((u) => u.is_active !== false).length})
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setMeetingForm({
                        ...meetingForm,
                        attendee_ids: users.filter((u) => u.is_active !== false).map((u) => u.id),
                      })}
                      className="text-xs text-[#1E3A5F] hover:underline font-medium"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setMeetingForm({ ...meetingForm, attendee_ids: [] })}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-3 bg-slate-50">
                  {users.filter((u) => u.is_active !== false).map((u) => {
                    const checked = meetingForm.attendee_ids.includes(u.id);
                    return (
                      <label key={u.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer bg-white px-2.5 py-1.5 rounded border border-slate-200">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...meetingForm.attendee_ids, u.id]
                              : meetingForm.attendee_ids.filter((id) => id !== u.id);
                            setMeetingForm({ ...meetingForm, attendee_ids: next });
                          }}
                          className="accent-[#1E3A5F]"
                        />
                        <span className="truncate">{u.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 items-end">
                <div className="flex-1 w-full">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Notes (optional)</label>
                  <Input
                    value={meetingForm.notes}
                    onChange={(e) => setMeetingForm({ ...meetingForm, notes: e.target.value })}
                    placeholder="Key discussion / absentees notes..."
                  />
                </div>
                <Button
                  onClick={handleSaveMeeting}
                  disabled={meetingSaving}
                  className="bg-[#1E3A5F] hover:bg-[#162d4b]"
                  data-testid="save-meeting-attendance-btn"
                >
                  {meetingSaving ? 'Saving…' : 'Save Attendance'}
                </Button>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              {meetingsLoading ? (
                <LoadingSpinner text="Loading meetings…" />
              ) : meetings.length === 0 ? (
                <div className="p-10 text-center text-slate-500 text-sm">
                  No manual meeting attendance records logged yet.
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Date</th>
                      <th className="px-4 py-2.5 text-left">Meeting Title</th>
                      <th className="px-4 py-2.5 text-left">Category</th>
                      <th className="px-4 py-2.5 text-left">Attendance</th>
                      <th className="px-4 py-2.5 text-left">Notes</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {meetings.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-slate-700 font-medium">{m.meeting_date}</td>
                        <td className="px-4 py-2.5 font-semibold text-[#1E3A5F]">{m.title}</td>
                        <td className="px-4 py-2.5 text-slate-600 text-xs">{m.category || '—'}</td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700">
                            {m.attended_count}/{m.expected_count} ({m.attendance_pct}%)
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500 max-w-[240px] truncate">{m.notes || '—'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={() => handleDeleteMeeting(m.id)}
                            className="p-1.5 rounded hover:bg-red-50 text-red-500"
                            title="Delete record"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* Roles Tab */}
        {activeTab === 'roles' && (
          loading ? (
            <LoadingSpinner text="Loading roles..." />
          ) : (
          <div className="grid gap-4">
            {filteredRoles.length === 0 ? (
              <div className="bg-white rounded-xl p-8 text-center text-slate-500">
                <Shield className="w-12 h-12 mx-auto text-slate-300 mb-4" />
                <p>No roles found. Click &quot;Add Role&quot; to create your first role.</p>
              </div>
            ) : (
              filteredRoles.map(role => (
                <div key={role.id} className={`bg-white rounded-xl p-4 shadow-sm border-l-4 ${
                  role.is_system ? 'border-blue-500' : 'border-green-500'
                }`}>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-[#1E3A5F] text-lg">{role.name}</h3>
                        {role.is_system && (
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full text-xs">
                            System
                          </span>
                        )}
                        {role.grants_full_access && (
                          <span
                            className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-full text-xs font-medium inline-flex items-center gap-1"
                            title="Users with this role get full admin access across every CRM, task, and performance dashboard."
                            data-testid={`role-full-access-badge-${role.id}`}
                          >
                            <Shield className="w-3 h-3" />
                            Full Access
                          </span>
                        )}
                      </div>
                      <p className="text-slate-600 text-sm mt-1">{role.description}</p>
                      <div className="flex flex-wrap gap-2 mt-3">
                        {role.permissions?.map((perm, i) => {
                          const section = ALL_SECTIONS.find(s => s.value === perm);
                          return (
                            <span key={i} className="text-xs bg-slate-100 text-slate-700 px-2 py-1 rounded-full flex items-center gap-1">
                              <CheckCircle className="w-3 h-3 text-green-500" />
                              {section?.label || perm}
                            </span>
                          );
                        })}
                      </div>
                      <p className="text-xs text-slate-400 mt-2">
                        {users.filter(u => u.role_id === role.id).length} users assigned
                      </p>
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <button
                        onClick={() => {
                          setEditRole(role);
                          setRoleForm({
                            name: role.name,
                            description: role.description || '',
                            permissions: role.permissions || [],
                            kpis: role.kpis || [],
                            is_active: role.is_active !== false,
                            grants_full_access: !!role.grants_full_access,
                          });
                          setShowAddRoleModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      {!role.is_system && (
                        <button
                          onClick={() => setShowDeleteRoleConfirm(role)}
                          className="p-1.5 hover:bg-red-50 rounded-lg text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          )
        )}
      </div>

      {/* Add/Edit User Modal */}
      <Dialog open={showAddUserModal} onOpenChange={setShowAddUserModal}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editUser ? 'Edit User' : 'Add Team User'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Name *</label>
                <Input
                  value={userForm.name}
                  onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                  placeholder="Full name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Email *</label>
                <Input
                  type="email"
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  placeholder="email@example.com"
                />
              </div>
            </div>
            
            {/* Phone Number - Required for WhatsApp notifications */}
            <div>
              <label className="block text-sm font-medium mb-1">
                <Phone className="w-4 h-4 inline mr-1" />
                Phone Number (for WhatsApp notifications)
              </label>
              <Input
                type="tel"
                value={userForm.phone}
                onChange={(e) => setUserForm({ ...userForm, phone: e.target.value.replace(/\D/g, '') })}
                placeholder="10-digit mobile number (e.g., 9876543210)"
                maxLength={10}
              />
              <p className="text-xs text-slate-500 mt-1">Required for receiving WhatsApp notifications (tickets, meeting reminders, etc.)</p>
            </div>
            
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Username *</label>
                <Input
                  value={userForm.username}
                  onChange={(e) => setUserForm({ ...userForm, username: e.target.value.toLowerCase() })}
                  placeholder="username"
                />
                <p className="text-xs text-slate-500 mt-1">Lowercase letters, numbers, hyphens only</p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">
                  Password {editUser ? '(leave blank to keep)' : '*'}
                </label>
                <Input
                  type="password"
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  placeholder={editUser ? '••••••••' : 'Password'}
                />
              </div>
            </div>
            
            {/* Role Selection */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Role *</label>
                <select
                  value={userForm.role_id}
                  onChange={(e) => {
                    const roleId = e.target.value;
                    const selectedRole = roles.find(r => r.id === roleId);
                    setUserForm({ 
                      ...userForm, 
                      role_id: roleId,
                      permissions: selectedRole?.permissions || []
                    });
                  }}
                  className="w-full px-3 py-2 border rounded-lg"
                >
                  <option value="">Select a role</option>
                  {roles.map(role => (
                    <option key={role.id} value={role.id}>
                      {role.name} {role.is_system ? '(System)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">City</label>
                <CitySearch
                  value={userForm.city}
                  onChange={(city) => setUserForm({ ...userForm, city })}
                  placeholder="Search city..."
                />
                <p className="text-xs text-slate-500 mt-1">Used for location-based assignment</p>
              </div>
            </div>

            {/* Reports To (Manager) */}
            <div>
              <label className="block text-sm font-medium mb-1">Reports To (Manager)</label>
              <select
                value={userForm.reports_to}
                onChange={(e) => setUserForm({ ...userForm, reports_to: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg"
                data-testid="reports-to-select"
              >
                <option value="">— None —</option>
                {users
                  .filter(u => !editUser || u.id !== editUser.id)
                  .map(u => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))}
              </select>
              <p className="text-xs text-slate-500 mt-1">Select the team member this user reports to</p>
            </div>

            {/* People / HR data */}
            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">People &amp; HR</div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    <Cake className="w-3.5 h-3.5 inline mr-1 text-rose-500" /> Date of Birth
                  </label>
                  <Input
                    type="date"
                    value={userForm.date_of_birth}
                    onChange={(e) => setUserForm({ ...userForm, date_of_birth: e.target.value })}
                    data-testid="user-dob-input"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">
                    <Calendar className="w-3.5 h-3.5 inline mr-1 text-blue-500" /> Joining Date {!editUser && '*'}
                  </label>
                  <Input
                    type="date"
                    required={!editUser}
                    value={userForm.joining_date}
                    onChange={(e) => setUserForm({ ...userForm, joining_date: e.target.value })}
                    data-testid="user-joining-input"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    <Heart className="w-3.5 h-3.5 inline mr-1 text-pink-500" /> Marital Status
                  </label>
                  <select
                    value={userForm.marital_status}
                    onChange={(e) => setUserForm({
                      ...userForm,
                      marital_status: e.target.value,
                      // clear anniversary if not married
                      anniversary_date: e.target.value === 'married' ? userForm.anniversary_date : '',
                    })}
                    className="w-full px-3 py-2 border rounded-lg"
                    data-testid="user-marital-select"
                  >
                    <option value="">— Not specified —</option>
                    <option value="single">Single</option>
                    <option value="married">Married</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                {userForm.marital_status === 'married' && (
                  <div>
                    <label className="block text-sm font-medium mb-1">
                      <Heart className="w-3.5 h-3.5 inline mr-1 text-fuchsia-500" /> Anniversary
                    </label>
                    <Input
                      type="date"
                      value={userForm.anniversary_date}
                      onChange={(e) => setUserForm({ ...userForm, anniversary_date: e.target.value })}
                      data-testid="user-anniversary-input"
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Work Mode</label>
                <div className="flex gap-2 flex-wrap" data-testid="user-workmode-group">
                  {[
                    { v: 'in_office', label: 'In Office', Icon: Building2 },
                    { v: 'wfh',       label: 'Work From Home', Icon: Home },
                    { v: 'hybrid',    label: 'Hybrid', Icon: ArrowRightLeft },
                  ].map(({ v, label, Icon }) => {
                    const active = userForm.work_mode === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setUserForm({ ...userForm, work_mode: active ? '' : v })}
                        className={`text-xs px-3 py-1.5 rounded-full border font-medium flex items-center gap-1.5 transition ${
                          active
                            ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                        }`}
                        data-testid={`workmode-${v}`}
                      >
                        <Icon className="w-3 h-3" /> {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Show permissions for selected role */}
            {userForm.role_id && (
              <div className="bg-slate-50 rounded-lg p-3">
                <p className="text-sm font-medium text-slate-700 mb-2">Permissions for this role:</p>
                <div className="flex flex-wrap gap-2">
                  {roles.find(r => r.id === userForm.role_id)?.permissions?.map((perm, i) => {
                    const section = ALL_SECTIONS.find(s => s.value === perm);
                    return (
                      <span key={i} className="text-xs bg-white border px-2 py-1 rounded-full">
                        {section?.label || perm}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="user-active"
                checked={userForm.is_active}
                onChange={(e) => setUserForm({ ...userForm, is_active: e.target.checked })}
                className="rounded"
              />
              <label htmlFor="user-active" className="text-sm">Active user</label>
            </div>

            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowAddUserModal(false)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleSaveUser} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                {editUser ? 'Update' : 'Create'} User
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add/Edit Role Modal */}
      <Dialog open={showAddRoleModal} onOpenChange={setShowAddRoleModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editRole ? 'Edit Role' : 'Add Role'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[70vh] overflow-y-auto">
            <div>
              <label className="block text-sm font-medium mb-1">Role Name *</label>
              <Input
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                placeholder="e.g., Sales Manager"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Description</label>
              <Input
                value={roleForm.description}
                onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                placeholder="Brief description of this role"
              />
            </div>
            
            {/* Permissions Selection */}
            <div>
              <label className="block text-sm font-medium mb-2">Sections & Permissions *</label>
              <div className="space-y-2 max-h-64 overflow-y-auto border rounded-lg p-3">
                {ALL_SECTIONS.map(section => {
                  const isChecked = roleForm.permissions.includes(section.value);
                  const parentChecked = section.parent && roleForm.permissions.includes(section.parent);
                  const dimmed = parentChecked && !isChecked;
                  return (
                    <div
                      key={section.value}
                      onClick={() => { if (!parentChecked || isChecked) toggleRolePermission(section.value); }}
                      className={`flex items-center gap-3 p-2 rounded-lg transition-all ${
                        section.parent ? 'ml-6' : ''
                      } ${dimmed ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${
                        isChecked
                          ? 'bg-green-50 border border-green-200'
                          : 'bg-white border border-slate-200 hover:border-slate-300'
                      }`}
                      title={parentChecked && !isChecked ? `Already granted via "${section.parent}" (full access)` : ''}
                    >
                      <div className={`w-5 h-5 rounded flex items-center justify-center ${
                        isChecked ? 'bg-green-500 text-white' : 'bg-slate-200'
                      }`}>
                        {isChecked && <CheckCircle className="w-4 h-4" />}
                      </div>
                      <div className="flex-1">
                        <p className={`font-medium text-sm ${section.parent ? 'text-slate-700' : ''}`}>{section.label}</p>
                        <p className="text-xs text-slate-500">{section.description}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Selected: {roleForm.permissions.length} / {ALL_SECTIONS.length}
              </p>
            </div>

            {/* KPI Selection (for performance tracking) */}
            <div>
              <label className="block text-sm font-medium mb-2">Performance KPIs</label>
              <p className="text-xs text-slate-500 mb-2">Select the KPIs to track for users under this role. Visible on each user&apos;s Performance page.</p>
              <div className="space-y-3 max-h-72 overflow-y-auto border rounded-lg p-3" data-testid="role-kpi-selector">
                {Object.keys(kpiCatalog.grouped || {}).length === 0 && (
                  <div className="flex items-center justify-center py-6 gap-2 text-xs text-slate-500">
                    <div className="w-4 h-4 border-2 border-[#D63031] border-t-transparent rounded-full animate-spin" />
                    <span>Loading KPI catalog…</span>
                  </div>
                )}
                {Object.entries(kpiCatalog.grouped || {}).map(([category, kpis]) => (
                  <div key={category}>
                    <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">{category}</p>
                    <div className="space-y-1.5">
                      {kpis.map(kpi => (
                        <label
                          key={kpi.id}
                          className={`flex items-center gap-2.5 p-2 rounded-md cursor-pointer text-sm transition-all ${
                            (roleForm.kpis || []).includes(kpi.id)
                              ? 'bg-blue-50 border border-blue-200'
                              : 'bg-white border border-slate-200 hover:border-slate-300'
                          }`}
                          data-testid={`role-kpi-option-${kpi.id}`}
                        >
                          <input
                            type="checkbox"
                            checked={(roleForm.kpis || []).includes(kpi.id)}
                            onChange={() => toggleRoleKpi(kpi.id)}
                            className="w-4 h-4"
                          />
                          <span className="flex-1">{kpi.label}</span>
                          <span className="text-xs text-slate-400">{kpi.unit}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-500 mt-1">Selected: {(roleForm.kpis || []).length}</p>
            </div>

            {/* Full admin access toggle */}
            <label
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                roleForm.grants_full_access
                  ? 'bg-amber-50 border-amber-300'
                  : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
              }`}
              data-testid="role-grants-full-access-toggle"
            >
              <input
                type="checkbox"
                checked={!!roleForm.grants_full_access}
                onChange={(e) => setRoleForm({ ...roleForm, grants_full_access: e.target.checked })}
                className="mt-0.5 accent-amber-600"
              />
              <div className="flex-1">
                <div className="flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-amber-600" />
                  <span className="font-semibold text-slate-800">Grants full admin access</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Anyone assigned this role can see every CRM (students, schools, educators, growth partners), every support query, every team member&apos;s tasks &amp; performance, and every finance/compensation record — same as the platform owner. Use sparingly.
                </p>
              </div>
            </label>

            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowAddRoleModal(false)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleSaveRole} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                {editRole ? 'Update' : 'Create'} Role
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation */}
      <Dialog open={!!showDeleteConfirm} onOpenChange={() => setShowDeleteConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete User</DialogTitle>
          </DialogHeader>
          <p className="text-slate-600">
            Are you sure you want to delete <strong>{showDeleteConfirm?.name}</strong>? This action cannot be undone.
          </p>
          <div className="flex gap-3 mt-4">
            <Button variant="outline" onClick={() => setShowDeleteConfirm(null)} className="flex-1">
              Cancel
            </Button>
            <Button 
              onClick={() => handleDeleteUser(showDeleteConfirm?.id)} 
              className="flex-1 bg-red-500 hover:bg-red-600"
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Transfer & Deactivate modal */}
      <Dialog open={!!transferUser} onOpenChange={(o) => { if (!o) closeTransfer(); }}>
        <DialogContent className="max-w-lg" data-testid="transfer-deactivate-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-orange-500" />
              Transfer &amp; Deactivate
            </DialogTitle>
          </DialogHeader>
          {transferUser && (
            <div className="space-y-4">
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-sm text-orange-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <div>
                  You're off-boarding <strong>{transferUser.name}</strong>. Their
                  open support queries and all schools where they're currently
                  the RM / Sales owner will be reassigned. Login will be blocked
                  and their name is retained on historical (resolved) queries.
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Transfer everything to *</label>
                <select
                  value={transferTargetId}
                  onChange={(e) => setTransferTargetId(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg"
                  data-testid="transfer-target-select"
                >
                  <option value="">— Select a team member —</option>
                  {users
                    .filter((u) => u.id !== transferUser.id && u.is_active !== false)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} · {getRoleName(u.role_id) || 'Team member'}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Reason (optional)</label>
                <Input
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="e.g., Resigned · Moved to different team · Long leave"
                  data-testid="transfer-reason-input"
                />
              </div>
              <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg p-2.5">
                <strong>Undo window:</strong> you have 30 days to reverse this
                from the <em>Past Team Members</em> tab.
              </div>
              <div className="flex gap-2 pt-1">
                <Button variant="outline" onClick={closeTransfer} className="flex-1" data-testid="transfer-cancel-btn">
                  Cancel
                </Button>
                <Button
                  onClick={confirmTransfer}
                  disabled={transferBusy || !transferTargetId}
                  className="flex-1 bg-orange-500 hover:bg-orange-600"
                  data-testid="transfer-confirm-btn"
                >
                  {transferBusy ? 'Transferring…' : 'Transfer & Deactivate'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Employee Exit / Leaving + Checklist + Revoke All Access Modal */}
      <Dialog open={!!exitUser} onOpenChange={(o) => { if (!o) setExitUser(null); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" data-testid="employee-exit-modal">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700">
              <LogOut className="w-5 h-5" />
              Employee Leaving &amp; Exit Checklist
            </DialogTitle>
          </DialogHeader>
          {exitUser && (
            <div className="space-y-4">
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-600" />
                <div>
                  Confirming exit for <strong>{exitUser.name}</strong> will record their leaving date, remove their role &amp; permissions, and <strong>immediately revoke ALL portal access</strong>.
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Leaving Date *</label>
                  <Input
                    type="date"
                    value={exitForm.leaving_date}
                    onChange={(e) => setExitForm({ ...exitForm, leaving_date: e.target.value })}
                    data-testid="exit-leaving-date"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Exit Classification *</label>
                  <select
                    value={exitForm.exit_type}
                    onChange={(e) => setExitForm({ ...exitForm, exit_type: e.target.value })}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                    data-testid="exit-type-select"
                  >
                    <option value="voluntary">Voluntary Exit (Resignation)</option>
                    <option value="performance_termination">Performance-related Termination</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Notice Period Served? *</label>
                  <select
                    value={exitForm.notice_period_served ? 'yes' : 'no'}
                    onChange={(e) => setExitForm({ ...exitForm, notice_period_served: e.target.value === 'yes' })}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                    data-testid="exit-notice-select"
                  >
                    <option value="yes">Yes — Notice Served</option>
                    <option value="no">No — Notice Not Served</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Transfer Open Work To</label>
                  <select
                    value={exitForm.target_user_id}
                    onChange={(e) => setExitForm({ ...exitForm, target_user_id: e.target.value })}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
                  >
                    <option value="">— No transfer —</option>
                    {users
                      .filter((u) => u.id !== exitUser.id && u.is_active !== false)
                      .map((u) => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Reason for Leaving / Termination *</label>
                <Input
                  value={exitForm.exit_reason}
                  onChange={(e) => setExitForm({ ...exitForm, exit_reason: e.target.value })}
                  placeholder="Enter detailed exit or termination reason..."
                  data-testid="exit-reason-input"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <ClipboardCheck className="w-4 h-4 text-[#1E3A5F]" />
                  Exit Clearance Checklist
                </div>
                {[
                  { key: 'knowledge_transfer', label: 'Knowledge transfer & work handover completed' },
                  { key: 'assets_returned', label: 'Company assets / laptop / kits returned' },
                  { key: 'exit_docs_signed', label: 'Exit / relieving documentation signed' },
                  { key: 'fnf_settled', label: 'Full & final settlement verified' },
                  { key: 'email_and_tools_revoked', label: 'Remove access to all panel, CRM & company tools' },
                ].map((item) => (
                  <label key={item.key} className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!exitForm.exit_checklist[item.key]}
                      onChange={(e) => setExitForm({
                        ...exitForm,
                        exit_checklist: { ...exitForm.exit_checklist, [item.key]: e.target.checked },
                      })}
                      className="w-4 h-4 accent-[#1E3A5F] rounded"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>

              <div className="flex gap-2 pt-2">
                <Button variant="outline" onClick={() => setExitUser(null)} className="flex-1">
                  Cancel
                </Button>
                <Button
                  onClick={confirmEmployeeExit}
                  disabled={exitBusy}
                  className="flex-1 bg-rose-600 hover:bg-rose-700 text-white"
                  data-testid="confirm-exit-btn"
                >
                  {exitBusy ? 'Processing…' : 'Confirm Exit & Revoke All Access'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Role Confirmation */}
      <Dialog open={!!showDeleteRoleConfirm} onOpenChange={() => setShowDeleteRoleConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Role</DialogTitle>
          </DialogHeader>
          <p className="text-slate-600">
            Are you sure you want to delete the role <strong>{showDeleteRoleConfirm?.name}</strong>? 
            Users with this role will need to be reassigned.
          </p>
          <div className="flex gap-3 mt-4">
            <Button variant="outline" onClick={() => setShowDeleteRoleConfirm(null)} className="flex-1">
              Cancel
            </Button>
            <Button 
              onClick={() => handleDeleteRole(showDeleteRoleConfirm?.id)} 
              className="flex-1 bg-red-500 hover:bg-red-600"
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk Email Modal */}
      <BulkEmailModal
        open={showBulkEmailModal}
        onClose={() => setShowBulkEmailModal(false)}
        recipients={users.filter(u => selectedUserIds.has(u.id) && u.email).map(u => ({ email: u.email, name: u.name || '' }))}
        mode="bulk"
        onSent={() => {
          toast.success('Bulk email sent to team members');
          setSelectedUserIds(new Set());
        }}
      />

      {/* Salary Import Modal */}
      <ImportSalariesModal
        open={showSalaryImportModal}
        onClose={() => setShowSalaryImportModal(false)}
        onImported={() => { /* stay open so admin can see the summary */ }}
      />
    </AdminLayout>
  );
};

export default AdminUsers;
