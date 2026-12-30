import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import { 
  Search, Eye, Phone, Mail, Clock, Plus, ChevronRight, MessageSquare, Archive, 
  CheckCircle2, User, MapPin, Briefcase, Send, UserPlus, Edit, Save, Calendar,
  FileText, GraduationCap, CreditCard, Copy, UserX, BarChart3, ExternalLink, Package
} from 'lucide-react';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Textarea } from '../../components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import CitySearch from '../../components/CitySearch';
import { toast } from 'sonner';
import GPActivePartnerCard from './growth-partners/GPActivePartnerCard';
import SimplePartnersSection from './growth-partners/SimplePartnersSection';
import CenterPartnersSection from './growth-partners/CenterPartnersSection';
import { format } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import { invalidateCache } from '../../utils/apiCache';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STATUS_SECTIONS = [
  { value: 'new', label: 'New Leads', color: 'bg-blue-500' },
  { value: 'in_discussion', label: 'In Discussion', color: 'bg-purple-500' },
  { value: 'onboarding', label: 'Onboarding', color: 'bg-orange-500' },
  { value: 'active', label: 'Active Partners', color: 'bg-emerald-500' },
  { value: 'inactive', label: 'Inactive', color: 'bg-slate-500' },
  { value: 'discontinued', label: 'Discontinued', color: 'bg-red-500' },
  { value: 'archived', label: 'Archived', color: 'bg-slate-400' },
];

const INTEREST_TYPES = [
  { value: 'business_partner', label: 'Business Partner' },
  { value: 'influencer_partner', label: 'Influencer Partner' },
  { value: 'referral_partner', label: 'Referral Partner' },
  { value: 'centre_franchise', label: 'Centre Franchise' },
];

const SOURCE_OPTIONS = [
  { value: 'website', label: 'Website' },
  { value: 'about_page', label: 'About Page' },
  { value: 'team_inquiry_form', label: 'Team Inquiry' },
  { value: 'referral', label: 'Referral' },
  { value: 'event', label: 'Event' },
  { value: 'social_media', label: 'Social Media' },
  { value: 'other', label: 'Other' },
];

const AdminGrowthPartners = () => {
  const navigate = useNavigate();
  const { getAuthHeaders, user } = useAuth();
  const [partners, setPartners] = useState([]);
  const [gpOnboardings, setGpOnboardings] = useState([]);
  const [teamUsers, setTeamUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSection, setActiveSection] = useState('new');
  const [cities, setCities] = useState([]);
  
  // Modal states
  const [viewPartner, setViewPartner] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showCommentModal, setShowCommentModal] = useState(null);
  const [showAssignModal, setShowAssignModal] = useState(null);
  const [newComment, setNewComment] = useState('');
  
  // GP Onboarding modal states
  const [showStepModal, setShowStepModal] = useState(null);
  const [showActivateModal, setShowActivateModal] = useState(null);
  const [showDiscontinueModal, setShowDiscontinueModal] = useState(null);
  const [showReportsModal, setShowReportsModal] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [discontinueReason, setDiscontinueReason] = useState('');
  const [stepData, setStepData] = useState({});
  const [showCredentialsModal, setShowCredentialsModal] = useState(null);
  
  // Direct Add Active Partner states
  const [showDirectAddModal, setShowDirectAddModal] = useState(false);
  const [directAddForm, setDirectAddForm] = useState({ name: '', email: '', phone: '', city: '', interest_type: 'distributor', notes: '' });
  const [directAddLoading, setDirectAddLoading] = useState(false);
  const [newCredentials, setNewCredentials] = useState(null); // {username, email, temp_password, login_url}

  // View/Edit states
  const [editMode, setEditMode] = useState(false);
  const [editData, setEditData] = useState({ name: '', phone: '', email: '', city: '', details: '', notes: '' });
  const [viewComment, setViewComment] = useState('');
  
  // Form state
  const [newPartner, setNewPartner] = useState({
    name: '',
    phone: '',
    email: '',
    city: '',
    interest_type: '',
    details: '',
    source: 'website',
  });

  // GP Onboarding steps
  const ONBOARDING_STEPS = [
    { key: 'personal_info', label: 'Personal Info', icon: User },
    { key: 'bank_details', label: 'Bank Details', icon: CreditCard },
    { key: 'contract_signing', label: 'Contract', icon: FileText },
    { key: 'payment', label: 'Payment', icon: CreditCard },
    { key: 'kit_delivery', label: 'Kit Delivery', icon: Package },
    { key: 'training', label: 'Training', icon: GraduationCap },
  ];

  // Modal state for payment verification
  const [showPaymentVerifyModal, setShowPaymentVerifyModal] = useState(null);
  
  // Modal state for kit delivery management
  const [showKitDeliveryModal, setShowKitDeliveryModal] = useState(null);
  const [kitDeliveryData, setKitDeliveryData] = useState({
    tracking_number: '',
    courier_name: '',
    dispatch_date: '',
    expected_delivery_date: '',
    status: 'pending'
  });

  useEffect(() => {
    fetchPartners();
    fetchGpOnboardings();
    fetchCities();
    fetchTeamUsers();
    fetchRoles();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const fetchRoles = async () => {
    try {
      const res = await fetchClient.get(`${API}/roles`, { headers: getAuthHeaders() });
      setRoles(res.data || []);
    } catch (error) {
      console.error('Failed to fetch roles:', error);
    }
  };

  const fetchGpOnboardings = async () => {
    try {
      const res = await fetchClient.get(`${API}/gp-onboarding`, { headers: getAuthHeaders() });
      setGpOnboardings(res.data || []);
    } catch (error) {
      console.error('Failed to fetch GP onboardings:', error);
    }
  };

  const fetchPartners = async () => {
    setLoading(true);
    try {
      const response = await fetchClient.get(`${API}/growth-partners`, {
        headers: getAuthHeaders(),
        skipCache: true,
      });
      setPartners(response.data);
    } catch (error) {
      toast.error('Failed to fetch growth partners');
    } finally {
      setLoading(false);
    }
  };

  const fetchCities = async () => {
    try {
      const response = await fetchClient.get(`${API}/cities`);
      setCities(response.data.filter(c => c.is_active));
    } catch (error) {
      console.error('Failed to fetch cities');
    }
  };

  const handleStatusChange = async (partner, newStatus) => {
    try {
      await fetchClient.patch(`${API}/growth-partners/${partner.id}`, { status: newStatus }, {
        headers: getAuthHeaders()
      });
      
      // If converting to onboarding/converted, initiate GP onboarding
      if (newStatus === 'converted') {
        try {
          const res = await fetchClient.post(`${API}/gp-onboarding/init/${partner.id}`, {}, {
            headers: getAuthHeaders()
          });
          // The backend automatically sets status to 'onboarding' and generates a new tracking token
          toast.success('Partner converted! Onboarding process initiated. Check the Onboarding tab.');
          // Refresh both lists to get updated data
          fetchPartners();
          fetchGpOnboardings();
          // Switch to onboarding tab to show the new onboarding
          setActiveSection('onboarding');
          return;
        } catch (onboardError) {
          console.error('Failed to initiate GP onboarding:', onboardError);
          toast.success('Status updated. Onboarding may already exist.');
        }
      } else {
        toast.success('Status updated');
      }
      fetchPartners();
      fetchGpOnboardings();
    } catch (error) {
      toast.error('Failed to update status');
    }
  };

  // Handle starting onboarding for converted partners
  const handleStartOnboarding = async (partner) => {
    try {
      const res = await fetchClient.post(`${API}/gp-onboarding/init/${partner.id}`, {}, {
        headers: getAuthHeaders()
      });
      toast.success('Onboarding started! Check the Onboarding tab.');
      fetchPartners();
      fetchGpOnboardings();
      // Switch to onboarding tab
      setActiveSection('onboarding');
    } catch (error) {
      console.error('Failed to start onboarding:', error);
      toast.error('Failed to start onboarding');
    }
  };

  const handleAddPartner = async () => {
    if (!newPartner.name || !newPartner.phone) {
      toast.error('Name and phone are required');
      return;
    }
    try {
      await fetchClient.post(`${API}/growth-partners`, {
        ...newPartner,
        email: newPartner.email || `${newPartner.phone}@partner.oll`,
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Growth partner added successfully');
      setShowAddForm(false);
      setNewPartner({
        name: '',
        phone: '',
        email: '',
        city: '',
        interest_type: '',
        details: '',
        source: 'website',
      });
      fetchPartners();
    } catch (error) {
      toast.error('Failed to add partner');
    }
  };

  const handleDirectAdd = async () => {
    if (!directAddForm.name || !directAddForm.email || !directAddForm.phone) {
      toast.error('Name, email, and phone are required');
      return;
    }
    setDirectAddLoading(true);
    try {
      const res = await fetchClient.post(`${API}/gp-onboarding/direct-add-active`, directAddForm, { headers: getAuthHeaders() });
      setShowDirectAddModal(false);
      setNewCredentials(res.data);
      fetchPartners();
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to create partner');
    } finally {
      setDirectAddLoading(false);
    }
  };

  const handleAddComment = async () => {
    const trimmed = newComment.trim();
    if (!trimmed) {
      toast.error('Please enter a comment');
      return;
    }
    const targetPartnerId = showCommentModal.growth_partner_id || showCommentModal.id;
    try {
      const res = await fetchClient.post(`${API}/growth_partners/comment/${targetPartnerId}`,
        { text: trimmed },
        { headers: getAuthHeaders() }
      );
      const savedComment = res.data?.comment || {
        text: trimmed,
        author: user?.name || 'Admin',
        created_at: new Date().toISOString(),
      };
      invalidateCache('growth-partners');
      toast.success('Comment added');
      setNewComment('');
      setPartners((prev) =>
        prev.map((p) => (p.id === targetPartnerId ? { ...p, comments: [...(p.comments || []), savedComment] } : p))
      );
      // Update the view modal if open
      if (viewPartner && (viewPartner.id === targetPartnerId || viewPartner.growth_partner_id === targetPartnerId)) {
        setViewPartner((prev) => (prev ? { ...prev, comments: [...(prev.comments || []), savedComment] } : prev));
      }
      setShowCommentModal(null);
      fetchPartners();
    } catch (error) {
      toast.error('Failed to add comment');
    }
  };

  const handleSaveEdit = async () => {
    if (!viewPartner) return;
    try {
      await fetchClient.patch(`${API}/growth-partners/${viewPartner.id}`, {
        name: editData.name,
        phone: editData.phone,
        email: editData.email,
        city: editData.city,
        details: editData.details,
        notes: editData.notes
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Partner updated successfully');
      setEditMode(false);
      setViewPartner(null);
      fetchPartners();
    } catch (error) {
      toast.error('Failed to update partner');
    }
  };

  const handleAddViewComment = async () => {
    const trimmed = viewComment.trim();
    if (!trimmed || !viewPartner) return;
    const targetPartnerId = viewPartner.growth_partner_id || viewPartner.id;
    try {
      const res = await fetchClient.post(`${API}/growth_partners/comment/${targetPartnerId}`,
        { text: trimmed },
        { headers: getAuthHeaders() }
      );
      const savedComment = res.data?.comment || {
        text: trimmed,
        author: user?.name || 'Admin',
        created_at: new Date().toISOString(),
      };
      invalidateCache('growth-partners');
      toast.success('Comment added');
      setViewComment('');
      setViewPartner((prev) => (prev ? { ...prev, comments: [...(prev.comments || []), savedComment] } : prev));
      // Refresh the viewPartner & list data without stale cache
      const response = await fetchClient.get(`${API}/growth-partners`, {
        headers: getAuthHeaders(),
        skipCache: true,
      });
      if (Array.isArray(response.data)) {
        setPartners(response.data);
        const updated = response.data.find((i) => i.id === targetPartnerId);
        if (updated) setViewPartner(updated);
      }
    } catch (error) {
      toast.error('Failed to add comment');
    }
  };

  const handleAssignLead = async (userId) => {
    if (!showAssignModal) return;
    try {
      await fetchClient.patch(`${API}/growth-partners/${showAssignModal.id}`, {
        assigned_to: userId
      }, {
        headers: getAuthHeaders()
      });
      toast.success('Lead assigned successfully');
      setShowAssignModal(null);
      fetchPartners();
    } catch (error) {
      toast.error('Failed to assign lead');
    }
  };

  const getAssignedUserName = (userId) => {
    if (!userId) return null;
    const teamUser = teamUsers.find(u => u.id === userId);
    return teamUser?.name || null;
  };

  // ── GP team-users (system-role holders) ────────────────────────────
  // Anyone whose linked role is "Growth Partner" in the Users & Roles
  // system is considered an active GP for this dashboard — regardless
  // of whether they were provisioned via the gp_onboarding funnel
  // (`is_growth_partner=true`) or added manually from Users & Roles.
  const growthPartnerRoleIds = useMemo(() => {
    return roles
      .filter((r) => {
        const n = (r.name || '').toLowerCase().trim();
        return n === 'growth partner' || n === 'growth partners';
      })
      .map((r) => r.id);
  }, [roles]);

  const gpTeamUsers = useMemo(
    () => teamUsers.filter((u) => u.role_id && growthPartnerRoleIds.includes(u.role_id)),
    [teamUsers, growthPartnerRoleIds],
  );
  const activeGpUsers   = useMemo(() => gpTeamUsers.filter((u) => u.is_active !== false), [gpTeamUsers]);
  const inactiveGpUsers = useMemo(() => gpTeamUsers.filter((u) => u.is_active === false), [gpTeamUsers]);

  const toggleGpActive = async (u, active) => {
    const action = active ? 'reactivate' : 'mark inactive';
    if (!window.confirm(`${active ? 'Re-enable' : 'Disable login for'} ${u.name}?`)) return;
    try {
      await fetchClient.patch(
        `${API}/team-users/${u.id}`,
        { is_active: active },
        { headers: getAuthHeaders() },
      );
      toast.success(active ? `${u.name} reactivated — they can log in again` : `${u.name} marked inactive — login blocked`);
      fetchTeamUsers();
      // Keep the linked onboarding row in sync so the Discontinued/Active
      // section counts don't fall out of step.
      const onboarding = gpOnboardings.find((o) => o.team_user_id === u.id);
      if (onboarding) fetchGpOnboardings();
    } catch (e) {
      toast.error(e?.response?.data?.detail || `Failed to ${action}`);
    }
  };



  // GP Onboarding Functions
  const getOnboardingForPartner = (partnerId) => {
    return gpOnboardings.find(o => o.growth_partner_id === partnerId);
  };

  const getCompletedSteps = (steps) => {
    if (!steps) return 0;
    return Object.values(steps).filter(s => s.completed).length;
  };

  const handleCompleteStep = async () => {
    if (!showStepModal) return;
    if (!showStepModal.onboardingId) {
      toast.error('Cannot complete step — onboarding record is missing. Try refreshing the page.');
      return;
    }
    try {
      await fetchClient.post(`${API}/gp-onboarding/${showStepModal.onboardingId}/complete-step`, {
        step: showStepModal.step,
        data: stepData
      }, { headers: getAuthHeaders() });
      toast.success(`${showStepModal.stepLabel} completed!`);
      setShowStepModal(null);
      setStepData({});
      fetchGpOnboardings();
    } catch (error) {
      const detail = error.response?.data?.detail || error.response?.data?.message || error.message || 'Failed to complete step';
      toast.error(typeof detail === 'string' ? detail : 'Failed to complete step');
      console.error('[GP onboarding] complete-step failed:', error.response?.status, detail, { onboardingId: showStepModal.onboardingId, step: showStepModal.step });
    }
  };

  const handleActivateGP = async () => {
    if (!showActivateModal) return;
    try {
      const res = await fetchClient.post(`${API}/gp-onboarding/${showActivateModal.id}/activate`, {
        role_id: selectedRoleId || undefined
      }, { headers: getAuthHeaders() });
      
      // Show credentials modal with email and password
      setShowCredentialsModal({
        name: showActivateModal.name || showActivateModal.personal_info?.full_name,
        email: res.data.email || showActivateModal.email || showActivateModal.personal_info?.email,
        username: res.data.username,
        password: res.data.temp_password
      });
      
      setShowActivateModal(null);
      setSelectedRoleId('');
      fetchGpOnboardings();
      fetchPartners();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to activate');
    }
  };

  const handleDiscontinueGP = async () => {
    if (!showDiscontinueModal || !discontinueReason) {
      toast.error('Please provide a reason');
      return;
    }
    try {
      await fetchClient.post(`${API}/gp-onboarding/${showDiscontinueModal.id}/discontinue`, {
        reason: discontinueReason
      }, { headers: getAuthHeaders() });
      toast.success('Growth Partner discontinued');
      setShowDiscontinueModal(null);
      setDiscontinueReason('');
      fetchGpOnboardings();
      fetchPartners();
    } catch (error) {
      toast.error('Failed to discontinue');
    }
  };

  const handleVerifyPayment = async () => {
    if (!showPaymentVerifyModal) return;
    try {
      await fetchClient.post(`${API}/gp-onboarding/${showPaymentVerifyModal.id}/verify-payment`, {}, {
        headers: getAuthHeaders()
      });
      toast.success('Payment verified successfully!');
      setShowPaymentVerifyModal(null);
      fetchGpOnboardings();
    } catch (error) {
      toast.error('Failed to verify payment');
    }
  };

  const handleUpdateKitDelivery = async (status) => {
    if (!showKitDeliveryModal) return;
    try {
      const dataToSend = {
        ...kitDeliveryData,
        status: status || kitDeliveryData.status
      };
      await fetchClient.post(`${API}/gp-onboarding/${showKitDeliveryModal.id}/kit-delivery`, dataToSend, {
        headers: getAuthHeaders()
      });
      
      if (status === 'delivered') {
        toast.success('Kit marked as delivered! GP can now proceed to training.');
      } else if (status === 'dispatched') {
        toast.success('Kit marked as dispatched!');
      } else {
        toast.success('Kit delivery details updated!');
      }
      
      setShowKitDeliveryModal(null);
      setKitDeliveryData({ tracking_number: '', courier_name: '', dispatch_date: '', expected_delivery_date: '', status: 'pending' });
      fetchGpOnboardings();
    } catch (error) {
      toast.error('Failed to update kit delivery');
    }
  };

  const openKitDeliveryModal = (gp) => {
    setKitDeliveryData({
      tracking_number: gp.kit_tracking_number || '',
      courier_name: gp.kit_courier_name || '',
      dispatch_date: gp.kit_dispatch_date || '',
      expected_delivery_date: gp.kit_expected_delivery_date || '',
      status: gp.kit_delivery_status || 'pending'
    });
    setShowKitDeliveryModal(gp);
  };

  const copyTrackingLink = (token) => {
    navigator.clipboard.writeText(`${window.location.origin}/gp-track/${token}`);
    toast.success('Tracking link copied!');
  };

  const copyOnboardingLink = (token) => {
    navigator.clipboard.writeText(`${window.location.origin}/gp-onboard/${token}`);
    toast.success('Onboarding form link copied!');
  };

  const filteredPartners = partners.filter(p => {
    const matchesSearch = p.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.phone?.includes(searchQuery) ||
      p.email?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesSection = p.status === activeSection;
    return matchesSearch && matchesSection;
  });

  // For onboarding/active/discontinued tabs, filter from gpOnboardings
  const filteredOnboardings = gpOnboardings.filter(o => {
    const matchesSearch = !searchQuery ||
      o.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.phone?.includes(searchQuery) ||
      o.email?.toLowerCase().includes(searchQuery.toLowerCase());
    
    if (activeSection === 'onboarding') return matchesSearch && o.status === 'onboarding';
    if (activeSection === 'discontinued') return matchesSearch && o.status === 'discontinued';
    return false;
  });

  const getCount = (status) => {
    if (status === 'active')   return activeGpUsers.length;
    if (status === 'inactive') return inactiveGpUsers.length;
    if (['onboarding', 'discontinued'].includes(status)) {
      return gpOnboardings.filter(o => o.status === status).length;
    }
    return partners.filter(p => p.status === status).length;
  };

  const renderActionButtons = (partner) => {
    const statusActions = {
      new: ['in_discussion', 'archived'],
      in_discussion: ['start_onboarding', 'archived'],
      archived: ['new'],
    };
    const actions = statusActions[partner.status] || [];
    
    return (
      <div className="flex gap-1 flex-wrap">
        {actions.map(action => (
          <button
            key={action}
            onClick={() => action === 'start_onboarding' ? handleStartOnboarding(partner) : handleStatusChange(partner, action)}
            className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1 font-medium ${
              action === 'archived' 
                ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                : action === 'start_onboarding'
                  ? 'bg-orange-100 hover:bg-orange-200 text-orange-700'
                  : 'bg-blue-100 hover:bg-blue-200 text-blue-700'
            }`}
            data-testid={`${action}-${partner.id}`}
          >
            {action === 'archived' ? <Archive className="w-3 h-3" /> : 
             action === 'start_onboarding' ? <GraduationCap className="w-3 h-3" /> :
             <ChevronRight className="w-3 h-3" />}
            {action === 'start_onboarding' ? 'Start Onboarding' : action.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())}
          </button>
        ))}
        <button
          onClick={() => setShowAssignModal(partner)}
          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1 font-medium"
          data-testid={`assign-${partner.id}`}
        >
          <UserPlus className="w-3 h-3" />
          Assign
        </button>
        <button
          onClick={() => setShowCommentModal(partner)}
          className="text-xs px-3 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-700 flex items-center gap-1 font-medium"
          data-testid={`comment-${partner.id}`}
        >
          <MessageSquare className="w-3 h-3" />
          Add Note
        </button>
      </div>
    );
  };

  const [partnerType, setPartnerType] = useState('business'); // business | referral | influencer | center

  return (
    <AdminLayout title="Growth Partners">
      {/* Top-level partner type selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-2 bg-slate-100 p-1 rounded-xl w-fit" data-testid="partner-type-tabs">
          {[
            { value: 'business',   label: 'Business Partner',   color: 'bg-white shadow-sm text-[#0A1F44]' },
            { value: 'referral',   label: 'Referral Partner',   color: 'bg-white shadow-sm text-[#0A1F44]' },
            { value: 'influencer', label: 'Influencer Partner', color: 'bg-white shadow-sm text-[#0A1F44]' },
            { value: 'center',     label: 'Center Partner',     color: 'bg-white shadow-sm text-[#0A1F44]' },
          ].map((t) => (
            <button
              key={t.value}
              onClick={() => setPartnerType(t.value)}
              className={`px-4 py-2 rounded-lg text-sm font-bold transition ${partnerType === t.value ? t.color : 'text-slate-600 hover:text-slate-900'}`}
              data-testid={`partner-type-${t.value}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {partnerType === 'referral' ? (
        <SimplePartnersSection type="referral" />
      ) : partnerType === 'influencer' ? (
        <SimplePartnersSection type="influencer" />
      ) : partnerType === 'center' ? (
        <CenterPartnersSection />
      ) : (
      <>
      {/* Header Actions */}
      <div className="flex flex-col md:flex-row gap-4 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <Input
            placeholder="Search by name, phone, or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
            data-testid="partner-search"
          />
        </div>
        <Button
          onClick={() => setShowAddForm(true)}
          className="btn-primary flex items-center gap-2"
          data-testid="add-partner-btn"
        >
          <Plus className="w-4 h-4" /> Add Partner
        </Button>
        <Button
          onClick={() => { setDirectAddForm({ name: '', email: '', phone: '', city: '', interest_type: 'distributor', notes: '' }); setShowDirectAddModal(true); }}
          className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
          data-testid="direct-add-active-btn"
        >
          <Plus className="w-4 h-4" /> Direct Add (Active)
        </Button>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {STATUS_SECTIONS.map((section) => (
          <button
            key={section.value}
            onClick={() => setActiveSection(section.value)}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition-all ${
              activeSection === section.value
                ? `${section.color} text-white`
                : 'bg-white text-slate-600 hover:bg-slate-50 border border-slate-200'
            }`}
            data-testid={`section-${section.value}`}
          >
            {section.label} ({getCount(section.value)})
          </button>
        ))}
      </div>

      {/* Partners List / Onboarding List */}
      {loading ? (
        <div className="text-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#D63031] mx-auto"></div>
          <p className="mt-3 text-slate-500 text-sm font-medium">Loading growth partners...</p>
        </div>
      ) : ['active', 'inactive'].includes(activeSection) ? (
        /* Team-user based partner list (login accounts) */
        (() => {
          const rows = activeSection === 'active' ? activeGpUsers : inactiveGpUsers;
          const q = searchQuery.trim().toLowerCase();
          const visible = q
            ? rows.filter((u) =>
                (u.name || '').toLowerCase().includes(q) ||
                (u.email || '').toLowerCase().includes(q) ||
                (u.username || '').toLowerCase().includes(q) ||
                (u.city || '').toLowerCase().includes(q))
            : rows;
          if (visible.length === 0) {
            return (
              <div className="text-center py-12 bg-white rounded-2xl border border-slate-100" data-testid="gp-users-empty">
                <Briefcase className="w-12 h-12 text-slate-300 mx-auto mb-4" />
                <p className="text-slate-500">
                  {activeSection === 'active'
                    ? 'No active growth-partner accounts yet. Activate a partner from Onboarding to create one.'
                    : 'No inactive growth-partner accounts. Mark an active partner as inactive to block their login.'}
                </p>
              </div>
            );
          }
          const findRole = (u) => roles.find((r) => r.id === u.role_id) || { name: 'Growth Partner' };
          if (activeSection === 'active') {
            return (
              <div className="space-y-4" data-testid="gp-users-active">
                {visible.map((u) => (
                  <GPActivePartnerCard
                    key={u.id}
                    user={u}
                    role={findRole(u)}
                    onMarkInactive={(target) => toggleGpActive(target, false)}
                  />
                ))}
              </div>
            );
          }
          // Inactive → keep the compact table (with Reactivate action)
          return (
            <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden" data-testid="gp-users-inactive">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2 text-left">Partner</th>
                      <th className="px-4 py-2 text-left">Contact</th>
                      <th className="px-4 py-2 text-left">City</th>
                      <th className="px-4 py-2 text-left">Role</th>
                      <th className="px-4 py-2 text-left">Added</th>
                      <th className="px-4 py-2 text-left">Login</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((u) => (
                      <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50" data-testid={`gp-user-row-${u.id}`}>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-slate-400 text-white flex items-center justify-center font-bold text-[11px]">
                              {(u.name || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-[#0F1E33] truncate">{u.name || '—'}</div>
                              <div className="text-[11px] text-slate-500 truncate">{u.username ? `@${u.username}` : ''}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-xs text-slate-700">{u.email || '—'}</div>
                          <div className="text-xs text-slate-500">{u.phone || ''}</div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-700">{u.city || '—'}</td>
                        <td className="px-4 py-2.5">
                          <span className="inline-block px-2 py-0.5 rounded bg-purple-100 text-purple-700 text-[11px] font-bold">
                            {findRole(u).name}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">
                          {u.created_at ? format(new Date(u.created_at), 'MMM d, yyyy') : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" /> Login blocked
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={() => toggleGpActive(u, true)}
                            className="text-xs font-bold px-3 py-1.5 rounded-md bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                            data-testid={`gp-reactivate-${u.id}`}
                          >
                            Reactivate
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()
      ) : ['onboarding', 'discontinued'].includes(activeSection) ? (
        /* GP Onboarding Content */
        filteredOnboardings.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-2xl border border-slate-100">
            <Briefcase className="w-12 h-12 text-slate-300 mx-auto mb-4" />
            <p className="text-slate-500">
              {activeSection === 'onboarding' ? 'No partners in onboarding. Convert partners to start onboarding.' :
               'No discontinued partners.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredOnboardings.map((gp) => {
              const linkedPartner = partners.find(p => p.id === gp.growth_partner_id);
              const partnerNotes = linkedPartner?.notes || gp.notes;
              const partnerComments = linkedPartner?.comments || gp.comments || [];
              return (
              <div key={gp.id} className="bg-white rounded-2xl border border-slate-100 p-4 hover:shadow-md transition-shadow">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-semibold text-[#1E3A5F]">{gp.name}</h3>
                      <span className={`text-xs px-2 py-1 rounded-full ${
                        gp.status === 'onboarding' ? 'bg-orange-100 text-orange-700' :
                        gp.status === 'active' ? 'bg-green-100 text-green-700' :
                        'bg-slate-100 text-slate-700'
                      }`}>
                        {gp.status === 'onboarding' ? 'Onboarding' :
                         gp.status === 'active' ? 'Active Partner' : 'Discontinued'}
                      </span>
                      {/* Training Complete Badge - show when all 6 steps complete */}
                      {gp.status === 'onboarding' && getCompletedSteps(gp.steps) === 6 && (
                        <span className="text-xs px-2 py-1 rounded-full bg-emerald-100 text-emerald-700 font-medium flex items-center gap-1">
                          <GraduationCap className="w-3 h-3" />
                          Training Complete
                        </span>
                      )}
                      {/* Ready for Activation Badge */}
                      {gp.status === 'onboarding' && getCompletedSteps(gp.steps) === 6 && gp.steps?.payment?.verified && (
                        <span className="text-xs px-2 py-1 rounded-full bg-green-500 text-white font-medium animate-pulse flex items-center gap-1">
                          <UserPlus className="w-3 h-3" />
                          Ready to Activate
                        </span>
                      )}
                      {gp.interest_type && (
                        <span className="text-xs px-2 py-1 rounded-full bg-purple-100 text-purple-700">
                          {gp.interest_type}
                        </span>
                      )}
                    </div>
                    
                    <div className="flex flex-wrap gap-3 text-sm text-slate-600">
                      {gp.phone && <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5" /> {gp.phone}</span>}
                      {gp.email && <span className="flex items-center gap-1"><Mail className="w-3.5 h-3.5" /> {gp.email}</span>}
                      {gp.city && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {gp.city}</span>}
                      {gp.created_at && (
                        <span className="flex items-center gap-1 text-slate-500">
                          <Calendar className="w-3.5 h-3.5" /> Added: {format(new Date(gp.created_at), 'MMM d, yyyy')}
                        </span>
                      )}
                    </div>

                    {/* Progress for onboarding */}
                    {gp.status === 'onboarding' && (
                      <div className="mt-3">
                        <div className="flex items-center gap-2 mb-2">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div 
                              className="h-full bg-orange-500 transition-all"
                              style={{ width: `${(getCompletedSteps(gp.steps) / 6) * 100}%` }}
                            />
                          </div>
                          <span className="text-xs text-slate-500">{getCompletedSteps(gp.steps)}/6 steps</span>
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          {ONBOARDING_STEPS.map(step => {
                            const stepData = gp.steps?.[step.key];
                            const isCompleted = stepData?.completed;
                            const isAwaitingVerification = step.key === 'payment' && stepData?.completed && !stepData?.verified;
                            const isKitDelivery = step.key === 'kit_delivery';
                            const kitStatus = gp.kit_delivery_status;
                            const Icon = step.icon;
                            
                            // Determine kit delivery button state
                            let kitButtonClass = '';
                            let kitButtonLabel = step.label;
                            if (isKitDelivery) {
                              if (isCompleted) {
                                kitButtonClass = 'bg-green-100 text-green-700';
                              } else if (kitStatus === 'dispatched') {
                                kitButtonClass = 'bg-blue-100 text-blue-700 hover:bg-blue-200';
                                kitButtonLabel = 'Kit Dispatched';
                              } else if (gp.steps?.payment?.verified) {
                                kitButtonClass = 'bg-orange-100 text-orange-700 hover:bg-orange-200';
                                kitButtonLabel = 'Manage Kit';
                              } else {
                                kitButtonClass = 'bg-slate-100 text-slate-400 cursor-not-allowed';
                              }
                            }
                            
                            return (
                              <button
                                key={step.key}
                                onClick={() => {
                                  if (isAwaitingVerification) {
                                    setShowPaymentVerifyModal(gp);
                                  } else if (isKitDelivery && gp.steps?.payment?.verified && !isCompleted) {
                                    openKitDeliveryModal(gp);
                                  } else if (!isCompleted && !isKitDelivery) {
                                    setShowStepModal({ onboardingId: gp.id, step: step.key, stepLabel: step.label });
                                    setStepData({});
                                  }
                                }}
                                disabled={isKitDelivery && !gp.steps?.payment?.verified && !isCompleted}
                                className={`text-xs px-2 py-1 rounded flex items-center gap-1 ${
                                  isKitDelivery ? kitButtonClass :
                                  isAwaitingVerification
                                    ? 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200'
                                    : isCompleted 
                                      ? 'bg-green-100 text-green-700 cursor-default' 
                                      : 'bg-slate-100 text-slate-600 hover:bg-orange-100 hover:text-orange-700'
                                }`}
                              >
                                {isAwaitingVerification ? <Clock className="w-3 h-3" /> : isCompleted ? <CheckCircle2 className="w-3 h-3" /> : <Icon className="w-3 h-3" />}
                                {isKitDelivery ? kitButtonLabel : step.label}
                                {isAwaitingVerification && <span className="text-[10px]">(Verify)</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Active partner stats */}
                    {gp.status === 'active' && (
                      <div className="mt-3 flex gap-4">
                        <div className="text-center p-2 bg-blue-50 rounded-lg">
                          <p className="text-lg font-bold text-blue-600">{gp.total_referrals || 0}</p>
                          <p className="text-xs text-slate-500">Referrals</p>
                        </div>
                        <div className="text-center p-2 bg-green-50 rounded-lg">
                          <p className="text-lg font-bold text-green-600">{gp.successful_conversions || 0}</p>
                          <p className="text-xs text-slate-500">Conversions</p>
                        </div>
                        <div className="text-center p-2 bg-purple-50 rounded-lg">
                          <p className="text-lg font-bold text-purple-600">₹{(gp.total_earnings || 0).toLocaleString()}</p>
                          <p className="text-xs text-slate-500">Earnings</p>
                        </div>
                      </div>
                    )}

                    {/* Discontinued info */}
                    {gp.status === 'discontinued' && gp.discontinued_reason && (
                      <div className="mt-3 p-2 bg-red-50 rounded-lg">
                        <p className="text-xs text-red-600"><strong>Reason:</strong> {gp.discontinued_reason}</p>
                      </div>
                    )}

                    {/* Notes & Comments on Onboarding card */}
                    {partnerNotes && (
                      <div className="mt-2 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-xs text-amber-900 whitespace-pre-line">
                        <span className="font-semibold text-amber-700">Notes: </span>{partnerNotes}
                      </div>
                    )}
                    {partnerComments.length > 0 && (
                      <div className="mt-2 space-y-1.5 bg-purple-50/70 border border-purple-100 rounded-lg p-2.5">
                        <div className="text-[11px] font-semibold text-purple-700 flex items-center gap-1">
                          <MessageSquare className="w-3 h-3" />
                          Comments ({partnerComments.length})
                        </div>
                        {partnerComments.slice(-3).map((c, idx) => (
                          <div key={c.id || idx} className="text-xs text-slate-700 bg-white/80 rounded px-2 py-1 border border-purple-100/80">
                            <p className="whitespace-pre-wrap">{c.text}</p>
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {c.author || 'Admin'}{c.created_at ? ` · ${new Date(c.created_at).toLocaleString()}` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex gap-2 flex-wrap">
                    {gp.status === 'onboarding' && (
                      <>
                        <button
                          onClick={() => copyOnboardingLink(gp.tracking_token)}
                          className="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Copy Link
                        </button>
                        {/* Show Verify Payment button if payment is awaiting verification */}
                        {gp.steps?.payment?.completed && !gp.steps?.payment?.verified && (
                          <button
                            onClick={() => setShowPaymentVerifyModal(gp)}
                            className="text-xs px-3 py-1.5 rounded-lg bg-yellow-100 hover:bg-yellow-200 text-yellow-700 flex items-center gap-1 font-medium"
                          >
                            <CreditCard className="w-3 h-3" /> Verify Payment
                          </button>
                        )}
                        {getCompletedSteps(gp.steps) === 6 && gp.steps?.payment?.verified && (
                          <button
                            onClick={() => setShowActivateModal(gp)}
                            className="text-xs px-3 py-1.5 rounded-lg bg-green-100 hover:bg-green-200 text-green-700 flex items-center gap-1 font-medium"
                          >
                            <UserPlus className="w-3 h-3" /> Activate
                          </button>
                        )}
                      </>
                    )}
                    {gp.status === 'active' && (
                      <>
                        <button
                          onClick={() => setShowReportsModal(gp)}
                          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 flex items-center gap-1"
                        >
                          <BarChart3 className="w-3 h-3" /> Reports
                        </button>
                        <button
                          onClick={() => setShowDiscontinueModal(gp)}
                          className="text-xs px-3 py-1.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 flex items-center gap-1"
                        >
                          <UserX className="w-3 h-3" /> Discontinue
                        </button>
                      </>
                    )}
                    {(linkedPartner || gp.growth_partner_id) && (
                      <button
                        onClick={() => setShowCommentModal(linkedPartner || gp)}
                        className="text-xs px-3 py-1.5 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-700 flex items-center gap-1 font-medium"
                        data-testid={`onboarding-comment-${gp.id}`}
                      >
                        <MessageSquare className="w-3 h-3" /> Add Note
                      </button>
                    )}
                    <button
                      onClick={() => setViewPartner(linkedPartner || gp)}
                      className="text-xs px-3 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 flex items-center gap-1"
                    >
                      <Eye className="w-3 h-3" /> View
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )
      ) : filteredPartners.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-slate-100">
          <Briefcase className="w-12 h-12 text-slate-300 mx-auto mb-4" />
          <p className="text-slate-500">No partners in this section</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPartners.map((partner) => (
            <div
              key={partner.id}
              className="bg-white rounded-2xl border border-slate-100 p-6 hover:shadow-md transition-shadow"
              data-testid={`partner-card-${partner.id}`}
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <h3 className="font-semibold text-[#1E3A5F] text-lg">{partner.name}</h3>
                    {partner.interest_type && (
                      <span className="badge-status bg-purple-100 text-purple-700">
                        {INTEREST_TYPES.find(t => t.value === partner.interest_type)?.label || partner.interest_type}
                      </span>
                    )}
                    {partner.source && (
                      <span className="badge-status bg-slate-100 text-slate-600">
                        {SOURCE_OPTIONS.find(s => s.value === partner.source)?.label || partner.source}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-4 text-sm text-slate-500">
                    <span className="flex items-center gap-1">
                      <Phone className="w-4 h-4" />
                      {partner.phone}
                    </span>
                    {partner.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="w-4 h-4" />
                        {partner.email}
                      </span>
                    )}
                    {partner.city && (
                      <span className="flex items-center gap-1">
                        <MapPin className="w-4 h-4" />
                        {partner.city}
                      </span>
                    )}
                    {partner.assigned_to && (
                      <span className="flex items-center gap-1 text-indigo-600">
                        <UserPlus className="w-4 h-4" />
                        Assigned: {getAssignedUserName(partner.assigned_to) || 'Team Member'}
                      </span>
                    )}
                    {partner.created_at && (
                      <span className="flex items-center gap-1 text-slate-500" data-testid={`partner-added-date-${partner.id}`}>
                        <Calendar className="w-4 h-4" />
                        Added: {format(new Date(partner.created_at), 'MMM d, yyyy')}
                      </span>
                    )}
                  </div>
                  {partner.details && (
                    <p className="mt-2 text-sm text-slate-600 line-clamp-2">{partner.details}</p>
                  )}
                  {partner.notes && (
                    <div className="mt-2 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-xs text-amber-900 whitespace-pre-line" data-testid={`partner-notes-${partner.id}`}>
                      <span className="font-semibold text-amber-700">Notes: </span>{partner.notes}
                    </div>
                  )}
                  {partner.comments?.length > 0 && (
                    <div className="mt-2 space-y-1.5 bg-purple-50/70 border border-purple-100 rounded-lg p-2.5" data-testid={`partner-comments-${partner.id}`}>
                      <div className="text-xs font-semibold text-purple-700 flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        {partner.comments.length} comment{partner.comments.length > 1 ? 's' : ''}
                      </div>
                      {partner.comments.slice(-3).map((comment, idx) => (
                        <div key={comment.id || idx} className="text-xs text-slate-700 bg-white/80 rounded px-2.5 py-1.5 border border-purple-100/80">
                          <p className="whitespace-pre-wrap">{comment.text}</p>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {comment.author || 'Admin'}{comment.created_at ? ` · ${new Date(comment.created_at).toLocaleString()}` : ''}
                          </div>
                        </div>
                      ))}
                      {partner.comments.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setViewPartner(partner)}
                          className="text-[11px] font-medium text-purple-700 hover:underline"
                        >
                          View all {partner.comments.length} comments
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setViewPartner(partner)}
                    className="flex items-center gap-1"
                    data-testid={`view-${partner.id}`}
                  >
                    <Eye className="w-4 h-4" />
                    View Details
                  </Button>
                  {renderActionButtons(partner)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Partner Modal */}
      <Dialog open={showAddForm} onOpenChange={setShowAddForm}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Growth Partner</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Name *</label>
                <Input
                  value={newPartner.name}
                  onChange={(e) => setNewPartner({ ...newPartner, name: e.target.value })}
                  placeholder="Full name"
                  data-testid="add-name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Phone *</label>
                <Input
                  value={newPartner.phone}
                  onChange={(e) => setNewPartner({ ...newPartner, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  placeholder="10-digit phone"
                  data-testid="add-phone"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
              <Input
                type="email"
                value={newPartner.email}
                onChange={(e) => setNewPartner({ ...newPartner, email: e.target.value })}
                placeholder="Email address"
                data-testid="add-email"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">City</label>
                <CitySearch
                  value={newPartner.city}
                  onChange={(v) => setNewPartner({ ...newPartner, city: v })}
                  placeholder="Search city..."
                  data-testid="add-city"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Interest Type</label>
                <Select value={newPartner.interest_type} onValueChange={(v) => setNewPartner({ ...newPartner, interest_type: v })}>
                  <SelectTrigger data-testid="add-interest">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    {INTEREST_TYPES.map((type) => (
                      <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Source</label>
              <Select value={newPartner.source} onValueChange={(v) => setNewPartner({ ...newPartner, source: v })}>
                <SelectTrigger data-testid="add-source">
                  <SelectValue placeholder="Select source" />
                </SelectTrigger>
                <SelectContent>
                  {SOURCE_OPTIONS.map((src) => (
                    <SelectItem key={src.value} value={src.value}>{src.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Details</label>
              <Textarea
                value={newPartner.details}
                onChange={(e) => setNewPartner({ ...newPartner, details: e.target.value })}
                placeholder="Additional details about the partner..."
                className="min-h-[100px]"
                data-testid="add-details"
              />
            </div>
            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowAddForm(false)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleAddPartner} className="flex-1 bg-[#D63031] hover:bg-[#b52828]" data-testid="submit-add">
                Add Partner
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* View/Edit Partner Modal */}
      <Dialog open={!!viewPartner} onOpenChange={() => { setViewPartner(null); setEditMode(false); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <User className="w-5 h-5 text-[#1E3A5F]" />
                {editMode ? 'Edit Partner' : viewPartner?.name}
              </div>
              {!editMode && (
                <Button variant="outline" size="sm" onClick={() => {
                  setEditMode(true);
                  setEditData({
                    name: viewPartner?.name || '',
                    phone: viewPartner?.phone || '',
                    email: viewPartner?.email || '',
                    city: viewPartner?.city || '',
                    details: viewPartner?.details || '',
                    notes: viewPartner?.notes || ''
                  });
                }}>
                  <Edit className="w-4 h-4 mr-1" /> Edit
                </Button>
              )}
            </DialogTitle>
          </DialogHeader>
          {viewPartner && (
            <div className="space-y-4">
              {editMode ? (
                /* Edit Mode */
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Name</label>
                      <Input
                        value={editData.name}
                        onChange={(e) => setEditData({...editData, name: e.target.value})}
                        placeholder="Full name"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Phone</label>
                      <Input
                        value={editData.phone}
                        onChange={(e) => setEditData({...editData, phone: e.target.value})}
                        placeholder="Phone number"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                      <Input
                        value={editData.email}
                        onChange={(e) => setEditData({...editData, email: e.target.value})}
                        placeholder="Email"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">City</label>
                      <Select value={editData.city} onValueChange={(v) => setEditData({...editData, city: v})}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select city" />
                        </SelectTrigger>
                        <SelectContent>
                          {cities.map((city) => (
                            <SelectItem key={city.id} value={city.name}>{city.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Details</label>
                    <Textarea
                      value={editData.details}
                      onChange={(e) => setEditData({...editData, details: e.target.value})}
                      placeholder="Partner details..."
                      className="min-h-[80px]"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Notes</label>
                    <Textarea
                      value={editData.notes}
                      onChange={(e) => setEditData({...editData, notes: e.target.value})}
                      placeholder="Internal notes..."
                      className="min-h-[60px]"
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
                      <p className="text-xs text-slate-500 mb-1">Phone</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <Phone className="w-4 h-4" /> {viewPartner.phone}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Email</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <Mail className="w-4 h-4" /> {viewPartner.email || '-'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">City</p>
                      <p className="font-medium text-[#1E3A5F] flex items-center gap-1">
                        <MapPin className="w-4 h-4" /> {viewPartner.city || '-'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Interest Type</p>
                      <p className="font-medium text-[#1E3A5F] capitalize">{viewPartner.interest_type || '-'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Source</p>
                      <p className="font-medium text-[#1E3A5F]">{SOURCE_OPTIONS.find(s => s.value === viewPartner.source)?.label || viewPartner.source || '-'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Status</p>
                      <p className="font-medium text-[#1E3A5F] capitalize">{viewPartner.status?.replace('_', ' ')}</p>
                    </div>
                  </div>
                  
                  {viewPartner.details && (
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs text-slate-500 mb-1">Details</p>
                      <p className="text-slate-700">{viewPartner.details}</p>
                    </div>
                  )}

                  {viewPartner.notes && (
                    <div className="bg-amber-50 rounded-lg p-3">
                      <p className="text-xs text-amber-500 mb-1">Notes</p>
                      <p className="text-amber-900 whitespace-pre-line">{viewPartner.notes}</p>
                    </div>
                  )}

                  {/* Onboarding Link - Show for partners with onboarding */}
                  {viewPartner.status === 'onboarding' && gpOnboardings.find(o => o.growth_partner_id === viewPartner.id) && (
                    <div className="bg-indigo-50 rounded-lg p-3">
                      <p className="text-xs text-indigo-500 mb-2">Onboarding Link</p>
                      <a 
                        href={`/gp-onboard/${gpOnboardings.find(o => o.growth_partner_id === viewPartner.id)?.tracking_token}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-indigo-600 hover:underline text-sm flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open Onboarding Form
                      </a>
                    </div>
                  )}

                  {/* Complete Onboarding Data - If partner has started onboarding */}
                  {(() => {
                    const onboarding = gpOnboardings.find(o => o.growth_partner_id === viewPartner.id);
                    if (!onboarding) return null;
                    return (
                      <div className="space-y-4">
                        {/* Progress Overview */}
                        <div className="bg-green-50 rounded-lg p-3">
                          <p className="text-xs text-green-600 mb-2 font-medium">Onboarding Progress</p>
                          <div className="grid grid-cols-3 gap-2">
                            {Object.entries(onboarding.steps || {}).map(([key, step]) => (
                              <div key={key} className={`p-2 rounded text-center text-xs ${step.completed ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                                {step.completed ? '✓' : '○'} {key.replace(/_/g, ' ')}
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Personal Information */}
                        {onboarding.personal_info && Object.keys(onboarding.personal_info).some(k => onboarding.personal_info[k]) && (
                          <div className="bg-blue-50 rounded-lg p-3">
                            <p className="text-xs text-blue-600 mb-2 font-medium flex items-center gap-1">
                              <User className="w-3 h-3" /> Personal Information
                            </p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              {onboarding.personal_info.full_name && (
                                <div><span className="text-slate-500">Name:</span> <span className="text-slate-700">{onboarding.personal_info.full_name}</span></div>
                              )}
                              {onboarding.personal_info.email && (
                                <div><span className="text-slate-500">Email:</span> <span className="text-slate-700">{onboarding.personal_info.email}</span></div>
                              )}
                              {onboarding.personal_info.phone && (
                                <div><span className="text-slate-500">Phone:</span> <span className="text-slate-700">{onboarding.personal_info.phone}</span></div>
                              )}
                              {onboarding.personal_info.city && (
                                <div><span className="text-slate-500">City:</span> <span className="text-slate-700">{onboarding.personal_info.city}</span></div>
                              )}
                              {onboarding.personal_info.state && (
                                <div><span className="text-slate-500">State:</span> <span className="text-slate-700">{onboarding.personal_info.state}</span></div>
                              )}
                              {onboarding.personal_info.pincode && (
                                <div><span className="text-slate-500">Pincode:</span> <span className="text-slate-700">{onboarding.personal_info.pincode}</span></div>
                              )}
                              {onboarding.personal_info.address && (
                                <div className="col-span-2"><span className="text-slate-500">Address:</span> <span className="text-slate-700">{onboarding.personal_info.address}</span></div>
                              )}
                              {onboarding.personal_info.aadhar_number && (
                                <div><span className="text-slate-500">Aadhar:</span> <span className="text-slate-700">{onboarding.personal_info.aadhar_number}</span></div>
                              )}
                              {onboarding.personal_info.pan_number && (
                                <div><span className="text-slate-500">PAN:</span> <span className="text-slate-700">{onboarding.personal_info.pan_number}</span></div>
                              )}
                              {onboarding.personal_info.tshirt_size && (
                                <div><span className="text-slate-500">T-Shirt Size:</span> <span className="text-slate-700">{onboarding.personal_info.tshirt_size}</span></div>
                              )}
                            </div>
                            {/* Document Links */}
                            <div className="flex gap-2 mt-2 flex-wrap">
                              {onboarding.personal_info.aadhar_url && (
                                <a href={onboarding.personal_info.aadhar_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                                  <FileText className="w-3 h-3" /> Aadhar Card
                                </a>
                              )}
                              {onboarding.personal_info.pan_url && (
                                <a href={onboarding.personal_info.pan_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                                  <FileText className="w-3 h-3" /> PAN Card
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Bank Details */}
                        {onboarding.bank_details && Object.keys(onboarding.bank_details).some(k => onboarding.bank_details[k]) && (
                          <div className="bg-purple-50 rounded-lg p-3">
                            <p className="text-xs text-purple-600 mb-2 font-medium flex items-center gap-1">
                              <CreditCard className="w-3 h-3" /> Bank Details
                            </p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              {onboarding.bank_details.account_holder_name && (
                                <div><span className="text-slate-500">Account Holder:</span> <span className="text-slate-700">{onboarding.bank_details.account_holder_name}</span></div>
                              )}
                              {onboarding.bank_details.bank_name && (
                                <div><span className="text-slate-500">Bank:</span> <span className="text-slate-700">{onboarding.bank_details.bank_name}</span></div>
                              )}
                              {onboarding.bank_details.account_number && (
                                <div><span className="text-slate-500">Account No:</span> <span className="text-slate-700">{onboarding.bank_details.account_number}</span></div>
                              )}
                              {onboarding.bank_details.ifsc_code && (
                                <div><span className="text-slate-500">IFSC:</span> <span className="text-slate-700">{onboarding.bank_details.ifsc_code}</span></div>
                              )}
                              {onboarding.bank_details.branch && (
                                <div><span className="text-slate-500">Branch:</span> <span className="text-slate-700">{onboarding.bank_details.branch}</span></div>
                              )}
                              {onboarding.bank_details.upi_id && (
                                <div><span className="text-slate-500">UPI ID:</span> <span className="text-slate-700">{onboarding.bank_details.upi_id}</span></div>
                              )}
                            </div>
                            {onboarding.bank_details.cancelled_cheque_url && (
                              <a href={onboarding.bank_details.cancelled_cheque_url} target="_blank" rel="noopener noreferrer" className="text-xs text-purple-600 hover:underline flex items-center gap-1 mt-2">
                                <FileText className="w-3 h-3" /> Cancelled Cheque
                              </a>
                            )}
                          </div>
                        )}

                        {/* Contract Details */}
                        {(onboarding.contract_url || onboarding.contract_signed_at) && (
                          <div className="bg-amber-50 rounded-lg p-3">
                            <p className="text-xs text-amber-600 mb-2 font-medium flex items-center gap-1">
                              <FileText className="w-3 h-3" /> Contract Details
                            </p>
                            <div className="text-sm space-y-1">
                              {onboarding.contract_signed_at && (
                                <div><span className="text-slate-500">Signed At:</span> <span className="text-slate-700">{new Date(onboarding.contract_signed_at).toLocaleString()}</span></div>
                              )}
                              {onboarding.contract_url && (
                                <a href={onboarding.contract_url} target="_blank" rel="noopener noreferrer" className="text-xs text-amber-600 hover:underline flex items-center gap-1">
                                  <FileText className="w-3 h-3" /> View Contract
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Payment Details */}
                        {(onboarding.payment_status || onboarding.payment_amount) && (
                          <div className="bg-emerald-50 rounded-lg p-3">
                            <p className="text-xs text-emerald-600 mb-2 font-medium flex items-center gap-1">
                              <CreditCard className="w-3 h-3" /> Payment Details
                            </p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              {onboarding.payment_amount > 0 && (
                                <div><span className="text-slate-500">Amount:</span> <span className="text-slate-700">₹{onboarding.payment_amount}</span></div>
                              )}
                              {onboarding.payment_status && (
                                <div><span className="text-slate-500">Status:</span> <span className={`font-medium ${onboarding.payment_status === 'verified' ? 'text-green-600' : 'text-yellow-600'}`}>{onboarding.payment_status}</span></div>
                              )}
                              {onboarding.payment_transaction_id && (
                                <div><span className="text-slate-500">Transaction ID:</span> <span className="text-slate-700">{onboarding.payment_transaction_id}</span></div>
                              )}
                              {onboarding.payment_date && (
                                <div><span className="text-slate-500">Date:</span> <span className="text-slate-700">{onboarding.payment_date}</span></div>
                              )}
                            </div>
                            {onboarding.payment_screenshot_url && (
                              <a href={onboarding.payment_screenshot_url} target="_blank" rel="noopener noreferrer" className="text-xs text-emerald-600 hover:underline flex items-center gap-1 mt-2">
                                <FileText className="w-3 h-3" /> Payment Screenshot
                              </a>
                            )}
                          </div>
                        )}

                        {/* Kit Delivery */}
                        {(onboarding.kit_delivery_status || onboarding.kit_tracking_number) && (
                          <div className="bg-cyan-50 rounded-lg p-3">
                            <p className="text-xs text-cyan-600 mb-2 font-medium flex items-center gap-1">
                              <Package className="w-3 h-3" /> Kit Delivery
                            </p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              {onboarding.kit_delivery_status && (
                                <div><span className="text-slate-500">Status:</span> <span className="text-slate-700">{onboarding.kit_delivery_status}</span></div>
                              )}
                              {onboarding.kit_tracking_number && (
                                <div><span className="text-slate-500">Tracking #:</span> <span className="text-slate-700">{onboarding.kit_tracking_number}</span></div>
                              )}
                              {onboarding.kit_delivery_date && (
                                <div><span className="text-slate-500">Delivery Date:</span> <span className="text-slate-700">{onboarding.kit_delivery_date}</span></div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Training Progress */}
                        {onboarding.training_progress && Object.keys(onboarding.training_progress).length > 0 && (
                          <div className="bg-orange-50 rounded-lg p-3">
                            <p className="text-xs text-orange-600 mb-2 font-medium flex items-center gap-1">
                              <GraduationCap className="w-3 h-3" /> Training Progress
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              {Object.entries(onboarding.training_progress).map(([step, data]) => (
                                <div key={step} className={`text-xs p-2 rounded ${data.completed ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                                  {data.completed ? '✓' : '○'} {step.replace(/_/g, ' ')}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Comments Section */}
                  <div className="border-t pt-4">
                    <h4 className="font-semibold text-[#1E3A5F] mb-3 flex items-center gap-2">
                      <MessageSquare className="w-4 h-4" />
                      Comments ({viewPartner.comments?.length || 0})
                    </h4>
                    
                    {viewPartner.comments?.length > 0 && (
                      <div className="space-y-2 max-h-[150px] overflow-y-auto mb-3">
                        {viewPartner.comments.map((comment, idx) => (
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

                    {/* Add Comment */}
                    <div className="flex gap-2">
                      <Input
                        value={viewComment}
                        onChange={(e) => setViewComment(e.target.value)}
                        placeholder="Add a comment..."
                        className="flex-1"
                        onKeyDown={(e) => e.key === 'Enter' && handleAddViewComment()}
                      />
                      <Button onClick={handleAddViewComment} size="sm" className="bg-[#1E3A5F]">
                        <Send className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>

                  <div className="pt-4 border-t">
                    <p className="text-xs text-slate-400">
                      Created: {viewPartner.created_at ? format(new Date(viewPartner.created_at), 'MMM d, yyyy') : '-'}
                      {viewPartner.assigned_to && (
                        <span className="ml-2">| Assigned: {getAssignedUserName(viewPartner.assigned_to)}</span>
                      )}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Add Comment Modal */}
      <Dialog open={!!showCommentModal} onOpenChange={() => setShowCommentModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Comment</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Enter your comment or note..."
              className="min-h-[100px]"
              data-testid="comment-input"
            />
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowCommentModal(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleAddComment} className="flex-1 bg-[#D63031] hover:bg-[#b52828]" data-testid="submit-comment">
                <Send className="w-4 h-4 mr-2" />
                Add Comment
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Assign Lead Modal */}
      <Dialog open={!!showAssignModal} onOpenChange={() => setShowAssignModal(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-indigo-600" />
              Assign Partner - {showAssignModal?.name}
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
                    data-testid={`partner-assign-to-${teamUser.id}`}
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

      {/* GP Onboarding Step Modal */}
      <Dialog open={!!showStepModal} onOpenChange={() => setShowStepModal(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Complete: {showStepModal?.stepLabel}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {showStepModal?.step === 'personal_info' && (
              <>
                <div className="space-y-3">
                  <h4 className="font-medium text-sm text-slate-700">Personal Details</h4>
                  <Input placeholder="Full Name" value={stepData.full_name || ''} onChange={(e) => setStepData({...stepData, full_name: e.target.value})} />
                  <Input type="date" placeholder="Date of Birth" value={stepData.dob || ''} onChange={(e) => setStepData({...stepData, dob: e.target.value})} />
                  <Textarea placeholder="Address" value={stepData.address || ''} onChange={(e) => setStepData({...stepData, address: e.target.value})} />
                  <Input placeholder="PAN Number" value={stepData.pan || ''} onChange={(e) => setStepData({...stepData, pan: e.target.value})} />
                </div>
                <div className="space-y-3 pt-4 border-t">
                  <h4 className="font-medium text-sm text-slate-700">Bank Details</h4>
                  <Input placeholder="Account Holder Name" value={stepData.bank_details?.account_holder || ''} onChange={(e) => setStepData({...stepData, bank_details: {...(stepData.bank_details || {}), account_holder: e.target.value}})} />
                  <Input placeholder="Account Number" value={stepData.bank_details?.account_number || ''} onChange={(e) => setStepData({...stepData, bank_details: {...(stepData.bank_details || {}), account_number: e.target.value}})} />
                  <Input placeholder="IFSC Code" value={stepData.bank_details?.ifsc || ''} onChange={(e) => setStepData({...stepData, bank_details: {...(stepData.bank_details || {}), ifsc: e.target.value}})} />
                </div>
              </>
            )}
            {showStepModal?.step === 'contract_signing' && (
              <>
                <Input placeholder="Signed Contract URL" value={stepData.contract_url || ''} onChange={(e) => setStepData({...stepData, contract_url: e.target.value})} />
                <div className="grid grid-cols-2 gap-3">
                  <Input placeholder="Student Referral %" type="number" value={stepData.commission_structure?.student_referral || ''} onChange={(e) => setStepData({...stepData, commission_structure: {...(stepData.commission_structure || {}), student_referral: e.target.value}})} />
                  <Input placeholder="School Referral %" type="number" value={stepData.commission_structure?.school_referral || ''} onChange={(e) => setStepData({...stepData, commission_structure: {...(stepData.commission_structure || {}), school_referral: e.target.value}})} />
                </div>
              </>
            )}
            {showStepModal?.step === 'training' && (
              <Textarea placeholder="Training notes" value={stepData.notes || ''} onChange={(e) => setStepData({...stepData, notes: e.target.value})} />
            )}
            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowStepModal(null)} className="flex-1">Cancel</Button>
              <Button onClick={handleCompleteStep} className="flex-1 bg-green-600 hover:bg-green-700">
                <CheckCircle2 className="w-4 h-4 mr-2" /> Mark Complete
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* GP Activate Modal */}
      <Dialog open={!!showActivateModal} onOpenChange={() => setShowActivateModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-green-600" /> Activate Growth Partner
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-green-50 p-4 rounded-lg">
              <p className="font-medium text-green-800">{showActivateModal?.name}</p>
              <p className="text-sm text-green-600">{showActivateModal?.interest_type || 'Growth Partner'}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Assign Role (Optional)</label>
              <select value={selectedRoleId} onChange={(e) => setSelectedRoleId(e.target.value)} className="w-full h-10 px-3 border border-slate-200 rounded-lg">
                <option value="">Default: Growth Partner</option>
                {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
            </div>
            <p className="text-sm text-slate-500">A new user account will be created. Temp password will be copied to clipboard.</p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowActivateModal(null)} className="flex-1">Cancel</Button>
              <Button onClick={handleActivateGP} className="flex-1 bg-green-600 hover:bg-green-700">Activate</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* GP Discontinue Modal */}
      <Dialog open={!!showDiscontinueModal} onOpenChange={() => setShowDiscontinueModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <UserX className="w-5 h-5" /> Discontinue Partner
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-red-50 p-4 rounded-lg">
              <p className="font-medium text-red-800">{showDiscontinueModal?.name}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Reason *</label>
              <select value={discontinueReason} onChange={(e) => setDiscontinueReason(e.target.value)} className="w-full h-10 px-3 border border-slate-200 rounded-lg">
                <option value="">Select reason</option>
                <option value="Inactivity">Inactivity</option>
                <option value="Contract Violation">Contract Violation</option>
                <option value="Poor Performance">Poor Performance</option>
                <option value="Partner Request">Partner Request</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowDiscontinueModal(null)} className="flex-1">Cancel</Button>
              <Button onClick={handleDiscontinueGP} className="flex-1 bg-red-600 hover:bg-red-700">Discontinue</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Payment Verification Modal */}
      <Dialog open={!!showPaymentVerifyModal} onOpenChange={() => setShowPaymentVerifyModal(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-yellow-600">
              <CreditCard className="w-5 h-5" /> Verify Payment
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-yellow-50 p-4 rounded-lg">
              <p className="font-semibold text-yellow-800 text-lg">{showPaymentVerifyModal?.name || showPaymentVerifyModal?.personal_info?.full_name}</p>
              <p className="text-sm text-yellow-700 mt-1">Payment awaiting verification</p>
            </div>
            
            {/* Payment Details */}
            <div className="bg-slate-50 rounded-lg p-4 space-y-3">
              <h4 className="font-medium text-slate-800 mb-2">Payment Details</h4>
              <div className="grid grid-cols-2 gap-3 text-sm">
                {showPaymentVerifyModal?.payment_amount > 0 && (
                  <div>
                    <span className="text-slate-500">Amount:</span>
                    <span className="ml-2 font-medium text-slate-800">₹{showPaymentVerifyModal?.payment_amount}</span>
                  </div>
                )}
                {showPaymentVerifyModal?.payment_transaction_id && (
                  <div>
                    <span className="text-slate-500">Transaction ID:</span>
                    <span className="ml-2 font-medium text-slate-800">{showPaymentVerifyModal?.payment_transaction_id}</span>
                  </div>
                )}
                {showPaymentVerifyModal?.payment_date && (
                  <div>
                    <span className="text-slate-500">Date:</span>
                    <span className="ml-2 font-medium text-slate-800">{showPaymentVerifyModal?.payment_date}</span>
                  </div>
                )}
                {showPaymentVerifyModal?.payment_method && (
                  <div>
                    <span className="text-slate-500">Method:</span>
                    <span className="ml-2 font-medium text-slate-800">{showPaymentVerifyModal?.payment_method}</span>
                  </div>
                )}
              </div>
              {showPaymentVerifyModal?.payment_screenshot_url && (
                <div className="mt-3">
                  <a 
                    href={showPaymentVerifyModal?.payment_screenshot_url} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-sm text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <FileText className="w-4 h-4" /> View Payment Screenshot
                  </a>
                </div>
              )}
            </div>

            {/* Bank Details for Reference */}
            {showPaymentVerifyModal?.bank_details && (
              <div className="bg-purple-50 rounded-lg p-4">
                <h4 className="font-medium text-purple-800 mb-2 text-sm">Bank Details (for reference)</h4>
                <div className="text-xs text-purple-700 space-y-1">
                  <p><span className="text-purple-500">Account:</span> {showPaymentVerifyModal?.bank_details?.account_holder_name} - {showPaymentVerifyModal?.bank_details?.bank_name}</p>
                  <p><span className="text-purple-500">A/C No:</span> {showPaymentVerifyModal?.bank_details?.account_number}</p>
                  <p><span className="text-purple-500">IFSC:</span> {showPaymentVerifyModal?.bank_details?.ifsc_code}</p>
                </div>
              </div>
            )}

            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowPaymentVerifyModal(null)} className="flex-1">Cancel</Button>
              <Button onClick={handleVerifyPayment} className="flex-1 bg-green-600 hover:bg-green-700">
                <CheckCircle2 className="w-4 h-4 mr-2" /> Verify Payment
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Kit Delivery Management Modal */}
      <Dialog open={!!showKitDeliveryModal} onOpenChange={() => setShowKitDeliveryModal(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-blue-600">
              <Package className="w-5 h-5" /> Manage Kit Delivery
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-blue-50 p-4 rounded-lg">
              <p className="font-semibold text-blue-800 text-lg">{showKitDeliveryModal?.name || showKitDeliveryModal?.personal_info?.full_name}</p>
              <p className="text-sm text-blue-700 mt-1">
                Current Status: <span className="font-medium capitalize">{showKitDeliveryModal?.kit_delivery_status || 'Pending'}</span>
              </p>
            </div>

            {/* Delivery Details Form */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Courier Name</label>
                  <Input
                    placeholder="e.g., Delhivery, BlueDart"
                    value={kitDeliveryData.courier_name}
                    onChange={(e) => setKitDeliveryData(prev => ({ ...prev, courier_name: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Tracking Number</label>
                  <Input
                    placeholder="AWB/Tracking number"
                    value={kitDeliveryData.tracking_number}
                    onChange={(e) => setKitDeliveryData(prev => ({ ...prev, tracking_number: e.target.value }))}
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Dispatch Date</label>
                  <Input
                    type="date"
                    value={kitDeliveryData.dispatch_date}
                    onChange={(e) => setKitDeliveryData(prev => ({ ...prev, dispatch_date: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Expected Delivery</label>
                  <Input
                    type="date"
                    value={kitDeliveryData.expected_delivery_date}
                    onChange={(e) => setKitDeliveryData(prev => ({ ...prev, expected_delivery_date: e.target.value }))}
                  />
                </div>
              </div>
            </div>

            {/* Shipping Address */}
            {showKitDeliveryModal?.personal_info?.address && (
              <div className="bg-slate-50 rounded-lg p-3">
                <p className="text-xs text-slate-500 mb-1">Shipping Address</p>
                <p className="text-sm text-slate-700">{showKitDeliveryModal?.personal_info?.address}</p>
                <p className="text-sm text-slate-700">
                  {showKitDeliveryModal?.personal_info?.city}, {showKitDeliveryModal?.personal_info?.state} - {showKitDeliveryModal?.personal_info?.pincode}
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowKitDeliveryModal(null)} className="flex-1">
                Cancel
              </Button>
              {(!showKitDeliveryModal?.kit_delivery_status || showKitDeliveryModal?.kit_delivery_status === 'pending') && (
                <Button 
                  onClick={() => handleUpdateKitDelivery('dispatched')} 
                  className="flex-1 bg-blue-600 hover:bg-blue-700"
                  disabled={!kitDeliveryData.tracking_number}
                >
                  <Package className="w-4 h-4 mr-2" /> Mark as Dispatched
                </Button>
              )}
              {showKitDeliveryModal?.kit_delivery_status === 'dispatched' && (
                <Button 
                  onClick={() => handleUpdateKitDelivery('delivered')} 
                  className="flex-1 bg-green-600 hover:bg-green-700"
                >
                  <CheckCircle2 className="w-4 h-4 mr-2" /> Mark as Delivered
                </Button>
              )}
            </div>
            
            {/* Save Details Only */}
            {showKitDeliveryModal?.kit_delivery_status !== 'delivered' && (
              <Button 
                variant="outline" 
                onClick={() => handleUpdateKitDelivery()} 
                className="w-full"
              >
                <Save className="w-4 h-4 mr-2" /> Save Details Only
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* GP Reports Modal */}
      <Dialog open={!!showReportsModal} onOpenChange={() => setShowReportsModal(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-indigo-600" /> Partner Report: {showReportsModal?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 text-center">
                <p className="text-3xl font-bold text-blue-600">{showReportsModal?.total_referrals || 0}</p>
                <p className="text-sm text-slate-600">Total Referrals</p>
              </div>
              <div className="bg-green-50 border border-green-100 rounded-xl p-4 text-center">
                <p className="text-3xl font-bold text-green-600">{showReportsModal?.successful_conversions || 0}</p>
                <p className="text-sm text-slate-600">Conversions</p>
              </div>
              <div className="bg-purple-50 border border-purple-100 rounded-xl p-4 text-center">
                <p className="text-3xl font-bold text-purple-600">₹{(showReportsModal?.total_earnings || 0).toLocaleString()}</p>
                <p className="text-sm text-slate-600">Total Earnings</p>
              </div>
            </div>
            {showReportsModal?.commission_structure && (
              <div className="bg-slate-50 p-4 rounded-lg">
                <h4 className="font-medium mb-3">Commission Structure</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div className="bg-white p-3 rounded-lg">
                    <p className="text-slate-500">Student Referral</p>
                    <p className="text-xl font-bold text-blue-600">{showReportsModal.commission_structure.student_referral || 0}%</p>
                  </div>
                  <div className="bg-white p-3 rounded-lg">
                    <p className="text-slate-500">School Referral</p>
                    <p className="text-xl font-bold text-purple-600">{showReportsModal.commission_structure.school_referral || 0}%</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* GP Credentials Modal - Shown after activation */}
      <Dialog open={!!showCredentialsModal} onOpenChange={() => setShowCredentialsModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-green-600">
              <CheckCircle2 className="w-5 h-5" /> Growth Partner Activated!
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-green-50 p-4 rounded-xl text-center">
              <p className="font-semibold text-green-800 text-lg mb-1">{showCredentialsModal?.name}</p>
              <p className="text-green-600 text-sm">is now an active Growth Partner</p>
            </div>
            
            <div className="bg-slate-50 rounded-xl p-4">
              <h4 className="font-medium text-slate-800 mb-3 flex items-center gap-2">
                <CreditCard className="w-4 h-4" /> Login Credentials
              </h4>
              <div className="space-y-3">
                <div className="bg-white rounded-lg p-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Email / Username</p>
                    <p className="font-mono text-slate-800">{showCredentialsModal?.email || showCredentialsModal?.username}</p>
                  </div>
                  <button 
                    onClick={() => {
                      navigator.clipboard.writeText(showCredentialsModal?.email || showCredentialsModal?.username);
                      toast.success('Email copied!');
                    }}
                    className="p-2 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    <Copy className="w-4 h-4 text-slate-500" />
                  </button>
                </div>
                <div className="bg-white rounded-lg p-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Temporary Password</p>
                    <p className="font-mono text-slate-800 font-bold">{showCredentialsModal?.password}</p>
                  </div>
                  <button 
                    onClick={() => {
                      navigator.clipboard.writeText(showCredentialsModal?.password);
                      toast.success('Password copied!');
                    }}
                    className="p-2 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    <Copy className="w-4 h-4 text-slate-500" />
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
              <p className="font-medium mb-1">Important:</p>
              <p>Please share these credentials with the Growth Partner. They should change their password upon first login.</p>
            </div>

            <Button 
              onClick={() => setShowCredentialsModal(null)} 
              className="w-full bg-green-600 hover:bg-green-700"
            >
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Direct Add Active Partner Modal ─────────────────────────── */}
      <Dialog open={showDirectAddModal} onOpenChange={setShowDirectAddModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-[#1E3A5F] flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center">
                <Plus className="w-4 h-4 text-emerald-700" />
              </span>
              Direct Add Active Partner
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <p className="text-sm text-slate-500">Creates a Growth Partner account immediately (Active status) with login credentials — no onboarding steps required.</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Full Name *</label>
                <Input
                  value={directAddForm.name}
                  onChange={e => setDirectAddForm(p => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Rahul Sharma"
                  data-testid="direct-add-name"
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Email *</label>
                <Input
                  type="email"
                  value={directAddForm.email}
                  onChange={e => setDirectAddForm(p => ({ ...p, email: e.target.value }))}
                  placeholder="rahul@email.com"
                  data-testid="direct-add-email"
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Phone *</label>
                <Input
                  value={directAddForm.phone}
                  onChange={e => setDirectAddForm(p => ({ ...p, phone: e.target.value }))}
                  placeholder="9876543210"
                  data-testid="direct-add-phone"
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">City</label>
                <Input
                  value={directAddForm.city}
                  onChange={e => setDirectAddForm(p => ({ ...p, city: e.target.value }))}
                  placeholder="Mumbai"
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Partner Type</label>
                <select
                  value={directAddForm.interest_type}
                  onChange={e => setDirectAddForm(p => ({ ...p, interest_type: e.target.value }))}
                  className="mt-1 w-full border border-slate-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  data-testid="direct-add-type"
                >
                  <option value="distributor">Distributor</option>
                  <option value="franchise">Franchise</option>
                  <option value="reseller">Reseller</option>
                  <option value="referral_partner">Referral Partner</option>
                  <option value="institutional">Institutional</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Notes (optional)</label>
                <textarea
                  value={directAddForm.notes}
                  onChange={e => setDirectAddForm(p => ({ ...p, notes: e.target.value }))}
                  placeholder="Any additional notes..."
                  rows={2}
                  className="mt-1 w-full border border-slate-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F] resize-none"
                />
              </div>
            </div>
            <div className="flex gap-3 pt-1">
              <Button variant="outline" className="flex-1" onClick={() => setShowDirectAddModal(false)}>Cancel</Button>
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleDirectAdd}
                disabled={directAddLoading}
                data-testid="direct-add-submit"
              >
                {directAddLoading ? 'Creating...' : 'Create Active Partner'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Credentials Modal (shown after direct add) ──────────────── */}
      {newCredentials && (
        <Dialog open={!!newCredentials} onOpenChange={() => setNewCredentials(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-emerald-700 flex items-center gap-2">
                <span className="text-xl">✓</span> Partner Created — Login Credentials
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-2">
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm text-emerald-800">
                Partner account created and set to <strong>Active</strong>. Share these credentials.
              </div>
              {[
                { label: 'Email / Username', value: newCredentials.email },
                { label: 'Username (login ID)', value: newCredentials.username },
                { label: 'Temporary Password', value: newCredentials.temp_password, highlight: true },
                { label: 'Login URL', value: newCredentials.login_url || 'https://oll.co/admin-login' },
              ].map(({ label, value, highlight }) => (
                <div key={label} className="space-y-1">
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{label}</label>
                  <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${highlight ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                    <span className={`flex-1 font-mono text-sm font-semibold ${highlight ? 'text-amber-800' : 'text-slate-700'}`}>{value}</span>
                    <button
                      onClick={() => { navigator.clipboard.writeText(value); toast.success('Copied!'); }}
                      className="text-slate-400 hover:text-slate-700 transition-colors p-1 rounded"
                      title="Copy"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2-2v8a2 2 0 002 2z" /></svg>
                    </button>
                  </div>
                </div>
              ))}
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
                <p className="font-medium mb-1">Important:</p>
                <p>Share these credentials with the Growth Partner. They should change their password upon first login.</p>
              </div>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    const text = `OLL Growth Partner Login\nEmail: ${newCredentials.email}\nUsername: ${newCredentials.username}\nPassword: ${newCredentials.temp_password}\nLogin: ${newCredentials.login_url || 'https://oll.co/admin-login'}`;
                    navigator.clipboard.writeText(text);
                    toast.success('All credentials copied!');
                  }}
                >
                  Copy All
                </Button>
                <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" onClick={() => setNewCredentials(null)}>
                  Done
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
      </>
      )}
    </AdminLayout>
  );
};

export default AdminGrowthPartners;
