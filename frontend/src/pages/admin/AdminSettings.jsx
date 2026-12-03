import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useNavigate } from 'react-router-dom';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import CitySearch from '../../components/CitySearch';
import { 
  MapPin, Building, FileText, Plus, Edit2, Trash2, X, Save, Eye, EyeOff,
  Search, Globe, Calendar, Image, Tag, Briefcase, Users, Video, Play, Key, Copy, RefreshCw,
  Database, Zap, CheckCircle, Mail, Download, HardDrive, Clock, Terminal, Inbox,
  Send, Link2, ExternalLink, Sparkles
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import GmailBotPanel from './GmailBotPanel';
import CouponsSection from './CouponsSection';
import LoadingSpinner from '../../components/common/LoadingSpinner';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const ROLE_TYPES = ['Full-time', 'Part-time', 'Internship', 'Freelance', 'Contract'];

const AdminSettings = () => {
  const { getAuthHeaders, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'team-requirements');
  const [loading, setLoading] = useState(true);
  
  // Data states
  const [cities, setCities] = useState([]);
  const [centers, setCenters] = useState([]);
  const [blogs, setBlogs] = useState([]);
  const [teamRequirements, setTeamRequirements] = useState([]);
  const [caseStudies, setCaseStudies] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);
  const [newApiKeyName, setNewApiKeyName] = useState('');
  const [newApiKeyPermissions, setNewApiKeyPermissions] = useState(['schools:read']);
  const AVAILABLE_API_PERMISSIONS = [
    { key: 'schools:read',  label: 'Schools · Read',    desc: 'List & fetch schools, active schools, stats' },
    { key: 'tickets:write', label: 'Tickets · Raise',   desc: 'Create new support tickets on behalf of a partner/school' },
    { key: 'tickets:read',  label: 'Tickets · View',    desc: 'List raised tickets and check their status' },
  ];
  const [generatedKey, setGeneratedKey] = useState(null);
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [revokingKey, setRevokingKey] = useState(null);
  const [updatingKeyPerm, setUpdatingKeyPerm] = useState(null);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeResult, setOptimizeResult] = useState(null);
  const [mongoInfo, setMongoInfo] = useState(null);
  const [loadingMongoInfo, setLoadingMongoInfo] = useState(false);
  const [currentIP, setCurrentIP] = useState(null);
  const [ipToWhitelist, setIpToWhitelist] = useState('');
  // Backup state
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupLogs, setBackupLogs] = useState('');
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupCreating, setBackupCreating] = useState(false);
  const [whitelistingIP, setWhitelistingIP] = useState(false);
  const [testingApiKey, setTestingApiKey] = useState(false);
  const [apiTestResult, setApiTestResult] = useState(null);
  
  // Service API Keys state
  const [resendApiKey, setResendApiKey] = useState('');
  const [resendApiKeyMasked, setResendApiKeyMasked] = useState('');
  const [showResendKey, setShowResendKey] = useState(false);
  const [savingResendKey, setSavingResendKey] = useState(false);
  const [loadingServiceKeys, setLoadingServiceKeys] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState(null);

  // Load service API keys
  const loadServiceApiKeys = async () => {
    setLoadingServiceKeys(true);
    try {
      const res = await fetchClient.get(`${API}/admin/service-api-keys`, { headers: getAuthHeaders() });
      if (res.data.resend_api_key) {
        setResendApiKeyMasked(res.data.resend_api_key_masked || '****');
        setResendApiKey(''); // Don't show actual key for security
      }
    } catch (error) {
      console.error('Failed to load service keys:', error);
    } finally {
      setLoadingServiceKeys(false);
    }
  };

  // Save Resend API key
  const handleSaveResendKey = async () => {
    if (!resendApiKey.trim()) {
      toast.error('Please enter a Resend API key');
      return;
    }
    if (!resendApiKey.startsWith('re_')) {
      toast.error('Invalid Resend API key format (should start with re_)');
      return;
    }
    setSavingResendKey(true);
    try {
      await fetchClient.post(`${API}/admin/service-api-keys/resend`, 
        { api_key: resendApiKey }, 
        { headers: getAuthHeaders() }
      );
      toast.success('Resend API key updated successfully!');
      setResendApiKey('');
      loadServiceApiKeys();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to save Resend API key');
    } finally {
      setSavingResendKey(false);
    }
  };

  // Test Resend email
  const handleTestResendEmail = async () => {
    setTestingEmail(true);
    setTestEmailResult(null);
    try {
      const res = await fetchClient.post(`${API}/admin/service-api-keys/resend/test`,
        { to_email: user?.email || 'admin@oll.co' },
        { headers: getAuthHeaders() }
      );
      setTestEmailResult(res.data);
      if (res.data.success) {
        toast.success(`Test email sent to ${user?.email || 'admin@oll.co'}`);
      } else {
        toast.error(res.data.error || 'Test email failed');
      }
    } catch (error) {
      const msg = error.response?.data?.detail || 'Failed to send test email';
      toast.error(msg);
      setTestEmailResult({ success: false, error: msg });
    } finally {
      setTestingEmail(false);
    }
  };

  // Get MongoDB connection info
  const handleGetMongoInfo = async () => {
    setLoadingMongoInfo(true);
    try {
      const res = await fetchClient.get(`${API}/admin/mongodb-info`, { headers: getAuthHeaders() });
      setMongoInfo(res.data);
      setCurrentIP(res.data.your_ip);
      toast.success('MongoDB connection info retrieved');
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to get MongoDB info');
    } finally {
      setLoadingMongoInfo(false);
    }
  };

  // Whitelist an IP address
  const handleWhitelistIP = async () => {
    if (!ipToWhitelist.trim()) {
      toast.error('Please enter an IP address');
      return;
    }
    setWhitelistingIP(true);
    try {
      const res = await fetchClient.post(`${API}/admin/mongodb-whitelist-ip`, 
        { ip_address: ipToWhitelist, description: 'Added from Admin Panel' }, 
        { headers: getAuthHeaders() }
      );
      toast.success(res.data.message || 'IP whitelisted successfully');
      setIpToWhitelist('');
      handleGetMongoInfo(); // Refresh to get updated whitelist
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to whitelist IP');
    } finally {
      setWhitelistingIP(false);
    }
  };

  // Remove IP from whitelist
  const handleRemoveWhitelistedIP = async (ip) => {
    if (!confirm(`Remove ${ip} from whitelist?`)) return;
    try {
      await fetchClient.delete(`${API}/admin/mongodb-whitelist-ip/${encodeURIComponent(ip)}`, { headers: getAuthHeaders() });
      toast.success('IP removed from whitelist');
      handleGetMongoInfo();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to remove IP');
    }
  };

  // Database optimization handler

  // Backup functions
  const fetchBackupStatus = async () => {
    try {
      const res = await fetchClient.get(`${API}/admin/db-backup/status`, { headers: getAuthHeaders() });
      setBackupStatus(res.data);
    } catch { /* silent */ }
  };

  const fetchBackupLogs = async () => {
    setBackupLoading(true);
    try {
      const res = await fetchClient.get(`${API}/admin/db-backup/logs?lines=200`, { headers: getAuthHeaders() });
      setBackupLogs(res.data.logs || 'No logs yet. Backup runs daily at 10:00 PM.');
    } catch {
      setBackupLogs('Could not load logs.');
    } finally {
      setBackupLoading(false);
    }
  };

  const handleCreateBackup = async () => {
    setBackupCreating(true);
    try {
      const res = await fetchClient.post(`${API}/admin/db-backup/create`, {}, { headers: getAuthHeaders() });
      toast.success(`Backup created: ${res.data.filename} (${res.data.size_mb} MB)`);
      await fetchBackupStatus();
      await fetchBackupLogs();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Backup failed');
    } finally {
      setBackupCreating(false);
    }
  };

  const handleDownloadBackup = () => {
    const token = getAuthHeaders()['Authorization'];
    const url = `${API}/admin/db-backup/download`;
    fetch(url, { headers: { Authorization: token } })
      .then(r => {
        const cd = r.headers.get('Content-Disposition');
        const filename = cd ? cd.split('filename=')[1]?.replace(/"/g, '') : 'oll_db_backup.tar.gz';
        return r.blob().then(blob => ({ blob, filename }));
      })
      .then(({ blob, filename }) => {
        const objUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objUrl;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(objUrl);
        toast.success('Backup downloaded!');
      })
      .catch(() => toast.error('Download failed'));
  };


  const handleOptimizeDatabase = async () => {
    if (!confirm('This will create database indexes to improve performance. Continue?')) return;
    setOptimizing(true);
    setOptimizeResult(null);
    try {
      const res = await fetchClient.post(`${API}/admin/optimize-db`, {}, { headers: getAuthHeaders() });
      setOptimizeResult(res.data);
      toast.success('Database optimized successfully!');
    } catch (error) {
      toast.error('Failed to optimize database');
      setOptimizeResult({ error: error.response?.data?.detail || 'Unknown error' });
    } finally {
      setOptimizing(false);
    }
  };

  // API Key handlers
  const handleGenerateApiKey = async () => {
    if (!newApiKeyName.trim()) {
      toast.error('Please enter a name for the API key');
      return;
    }
    if (newApiKeyPermissions.length === 0) {
      toast.error('Please select at least one permission');
      return;
    }
    setGeneratingKey(true);
    try {
      const res = await fetchClient.post(
        `${API}/admin/api-keys/generate`,
        { name: newApiKeyName, permissions: newApiKeyPermissions },
        { headers: getAuthHeaders() }
      );
      setGeneratedKey(res.data.api_key); // Backend returns 'api_key' field
      toast.success('API Key generated successfully');
      fetchData();
    } catch (error) {
      toast.error('Failed to generate API key');
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleRevokeApiKey = async (keyId) => {
    if (!confirm('Are you sure you want to revoke this API key? This action cannot be undone.')) return;
    setRevokingKey(keyId);
    try {
      await fetchClient.delete(`${API}/admin/api-keys/${keyId}`, { headers: getAuthHeaders() });
      toast.success('API Key revoked successfully');
      fetchData();
    } catch (error) {
      toast.error('Failed to revoke API key');
    } finally {
      setRevokingKey(null);
    }
  };

  const handleToggleApiKeyPermission = async (apiKey, permKey) => {
    const current = Array.isArray(apiKey.permissions) ? apiKey.permissions : ['schools:read'];
    const hasPerm = current.includes(permKey);
    const next = hasPerm ? current.filter((p) => p !== permKey) : [...current, permKey];
    if (next.length === 0) {
      toast.error('An API key must have at least one permission');
      return;
    }
    const busyId = `${apiKey.id}:${permKey}`;
    setUpdatingKeyPerm(busyId);
    try {
      await fetchClient.patch(
        `${API}/admin/api-keys/${apiKey.id}`,
        { permissions: next },
        { headers: getAuthHeaders() }
      );
      setApiKeys((prev) =>
        prev.map((k) => (k.id === apiKey.id ? { ...k, permissions: next } : k))
      );
      toast.success('API key permissions updated');
    } catch (error) {
      toast.error(error?.response?.data?.detail || 'Failed to update permissions');
    } finally {
      setUpdatingKeyPerm(null);
    }
  };

  const handleTestApiKey = async (keyId) => {
    setTestingApiKey(true);
    setApiTestResult(null);
    try {
      const res = await fetchClient.get(`${API}/admin/api-keys/${keyId}/test`, {
        headers: getAuthHeaders()
      });
      setApiTestResult({ success: true, count: res.data.count_active_schools, sample: res.data.sample, key_name: res.data.key_name });
    } catch (err) {
      setApiTestResult({ success: false, error: err.response?.data?.detail || err.message });
    } finally {
      setTestingApiKey(false);
    }
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    toast.success('Copied to clipboard');
  };

  const maskApiKey = (key) => {
    if (!key) return '';
    return key.substring(0, 8) + '...' + key.substring(key.length - 4);
  };
  
  // Modal states
  const [showCityModal, setShowCityModal] = useState(false);
  const [showCenterModal, setShowCenterModal] = useState(false);
  const [showBlogModal, setShowBlogModal] = useState(false);
  const [showTeamReqModal, setShowTeamReqModal] = useState(false);
  const [showCaseStudyModal, setShowCaseStudyModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  
  // Form states
  const [cityForm, setCityForm] = useState({ name: '', state: '', is_active: true });
  const [centerForm, setCenterForm] = useState({ 
    name: '', city: '', area: '', address: '', contact_phone: '', contact_email: '', google_maps_link: '', is_active: true 
  });
  const [blogForm, setBlogForm] = useState({
    title: '', slug: '', excerpt: '', content: '', image_url: '', 
    author: '', category: '', tags: [], is_published: false,
    meta_title: '', meta_description: '', keywords: ''
  });
  const [teamReqForm, setTeamReqForm] = useState({
    title: '', description: '', type: 'Full-time', city: 'Remote', 
    skills_required: '', responsibilities: '', qualifications: '', is_active: true
  });
  const [caseStudyForm, setCaseStudyForm] = useState({
    school_name: '', video_id: '', description: '', order: 0, is_active: true
  });
  
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    fetchData();
    fetchBackupStatus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [citiesRes, centersRes, blogsRes, teamReqRes, caseStudiesRes, apiKeysRes] = await Promise.all([
        fetchClient.get(`${API}/cities`, { headers: getAuthHeaders() }),
        fetchClient.get(`${API}/centers`, { headers: getAuthHeaders() }),
        fetchClient.get(`${API}/blogs`, { headers: getAuthHeaders() }),
        fetchClient.get(`${API}/team-requirements?all=true`, { headers: getAuthHeaders() }).catch(() => ({ data: [] })),
        fetchClient.get(`${API}/case-studies?all=true`, { headers: getAuthHeaders() }).catch(() => ({ data: [] })),
        fetchClient.get(`${API}/admin/api-keys`, { headers: getAuthHeaders() }).catch(() => ({ data: [] }))
      ]);
      setCities(citiesRes.data);
      setCenters(centersRes.data);
      setBlogs(blogsRes.data);
      setTeamRequirements(teamReqRes.data || []);
      setCaseStudies(caseStudiesRes.data || []);
      setApiKeys(apiKeysRes.data || []);
      // Load service API keys
      loadServiceApiKeys();
    } catch (error) {
      console.error('Failed to fetch data:', error);
    } finally {
      setLoading(false);
    }
  };

  // City handlers
  const handleSaveCity = async () => {
    try {
      if (editingItem) {
        await fetchClient.patch(`${API}/cities/${editingItem.id}`, cityForm, { headers: getAuthHeaders() });
        toast.success('City updated successfully');
      } else {
        await fetchClient.post(`${API}/cities`, cityForm, { headers: getAuthHeaders() });
        toast.success('City added successfully');
      }
      setShowCityModal(false);
      setEditingItem(null);
      setCityForm({ name: '', state: '', is_active: true });
      fetchData();
    } catch (error) {
      toast.error('Failed to save city');
    }
  };

  const handleDeleteCity = async (id) => {
    if (!confirm('Are you sure you want to delete this city?')) return;
    try {
      await fetchClient.delete(`${API}/cities/${id}`, { headers: getAuthHeaders() });
      toast.success('City deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete city');
    }
  };

  // Center handlers
  const handleSaveCenter = async () => {
    try {
      if (editingItem) {
        await fetchClient.patch(`${API}/centers/${editingItem.id}`, centerForm, { headers: getAuthHeaders() });
        toast.success('Center updated successfully');
      } else {
        await fetchClient.post(`${API}/centers`, centerForm, { headers: getAuthHeaders() });
        toast.success('Center added successfully');
      }
      setShowCenterModal(false);
      setEditingItem(null);
      setCenterForm({ name: '', city: '', area: '', address: '', contact_phone: '', contact_email: '', google_maps_link: '', is_active: true });
      fetchData();
    } catch (error) {
      toast.error('Failed to save center');
    }
  };

  const handleDeleteCenter = async (id) => {
    if (!confirm('Are you sure you want to delete this center?')) return;
    try {
      await fetchClient.delete(`${API}/centers/${id}`, { headers: getAuthHeaders() });
      toast.success('Center deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete center');
    }
  };

  // Blog handlers
  const generateSlug = (title) => {
    return title.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  };

  const handleSaveBlog = async () => {
    try {
      const blogData = {
        ...blogForm,
        slug: blogForm.slug || generateSlug(blogForm.title),
        tags: typeof blogForm.tags === 'string' ? blogForm.tags.split(',').map(t => t.trim()) : blogForm.tags
      };
      
      if (editingItem) {
        await fetchClient.patch(`${API}/blogs/${editingItem.id}`, blogData, { headers: getAuthHeaders() });
        toast.success('Blog updated successfully');
      } else {
        await fetchClient.post(`${API}/blogs`, blogData, { headers: getAuthHeaders() });
        toast.success('Blog created successfully');
      }
      setShowBlogModal(false);
      setEditingItem(null);
      setBlogForm({
        title: '', slug: '', excerpt: '', content: '', image_url: '', 
        author: '', category: '', tags: [], is_published: false,
        meta_title: '', meta_description: '', keywords: ''
      });
      fetchData();
    } catch (error) {
      toast.error('Failed to save blog');
    }
  };

  const handleDeleteBlog = async (id) => {
    if (!confirm('Are you sure you want to delete this blog?')) return;
    try {
      await fetchClient.delete(`${API}/blogs/${id}`, { headers: getAuthHeaders() });
      toast.success('Blog deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete blog');
    }
  };

  const toggleBlogPublish = async (blog) => {
    try {
      await fetchClient.patch(`${API}/blogs/${blog.id}`, { 
        is_published: !blog.is_published 
      }, { headers: getAuthHeaders() });
      toast.success(blog.is_published ? 'Blog unpublished' : 'Blog published');
      fetchData();
    } catch (error) {
      toast.error('Failed to update blog');
    }
  };

  // Team Requirements handlers
  const handleSaveTeamReq = async () => {
    if (!teamReqForm.title) {
      toast.error('Please enter a title');
      return;
    }
    try {
      const reqData = {
        ...teamReqForm,
        skills_required: typeof teamReqForm.skills_required === 'string' 
          ? teamReqForm.skills_required.split(',').map(s => s.trim()).filter(Boolean)
          : teamReqForm.skills_required
      };
      
      if (editingItem) {
        await fetchClient.patch(`${API}/team-requirements/${editingItem.id}`, reqData, { headers: getAuthHeaders() });
        toast.success('Requirement updated successfully');
      } else {
        await fetchClient.post(`${API}/team-requirements`, reqData, { headers: getAuthHeaders() });
        toast.success('Requirement added successfully');
      }
      setShowTeamReqModal(false);
      setEditingItem(null);
      setTeamReqForm({
        title: '', description: '', type: 'Full-time', city: 'Remote', 
        skills_required: '', responsibilities: '', qualifications: '', is_active: true
      });
      fetchData();
    } catch (error) {
      toast.error('Failed to save requirement');
    }
  };

  const handleDeleteTeamReq = async (id) => {
    if (!confirm('Are you sure you want to delete this requirement?')) return;
    try {
      await fetchClient.delete(`${API}/team-requirements/${id}`, { headers: getAuthHeaders() });
      toast.success('Requirement deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete requirement');
    }
  };

  const toggleTeamReqActive = async (req) => {
    try {
      await fetchClient.patch(`${API}/team-requirements/${req.id}`, { 
        is_active: !req.is_active 
      }, { headers: getAuthHeaders() });
      toast.success(req.is_active ? 'Requirement deactivated' : 'Requirement activated');
      fetchData();
    } catch (error) {
      toast.error('Failed to update requirement');
    }
  };

  // Case Study handlers
  const handleSaveCaseStudy = async () => {
    if (!caseStudyForm.school_name || !caseStudyForm.video_id) {
      toast.error('Please enter school name and YouTube video ID');
      return;
    }
    try {
      if (editingItem) {
        await fetchClient.patch(`${API}/case-studies/${editingItem.id}`, caseStudyForm, { headers: getAuthHeaders() });
        toast.success('Case study updated successfully');
      } else {
        await fetchClient.post(`${API}/case-studies`, caseStudyForm, { headers: getAuthHeaders() });
        toast.success('Case study added successfully');
      }
      setShowCaseStudyModal(false);
      setEditingItem(null);
      setCaseStudyForm({ school_name: '', video_id: '', description: '', order: 0, is_active: true });
      fetchData();
    } catch (error) {
      toast.error('Failed to save case study');
    }
  };

  const handleDeleteCaseStudy = async (id) => {
    if (!confirm('Are you sure you want to delete this case study?')) return;
    try {
      await fetchClient.delete(`${API}/case-studies/${id}`, { headers: getAuthHeaders() });
      toast.success('Case study deleted');
      fetchData();
    } catch (error) {
      toast.error('Failed to delete case study');
    }
  };

  const toggleCaseStudyActive = async (study) => {
    try {
      await fetchClient.patch(`${API}/case-studies/${study.id}`, { 
        is_active: !study.is_active 
      }, { headers: getAuthHeaders() });
      toast.success(study.is_active ? 'Case study hidden' : 'Case study visible');
      fetchData();
    } catch (error) {
      toast.error('Failed to update case study');
    }
  };

  const tabs = [
    { id: 'api-keys', label: 'API Keys', icon: Key, count: apiKeys.length },
    { id: 'system', label: 'System', icon: Database, count: null },
    { id: 'daily-report', label: 'Daily Report', icon: Mail, count: null },
    { id: 'gmail-bot', label: 'Gmail Bot', icon: Inbox, count: null },
    { id: 'case-studies', label: 'School Case Studies', icon: Video, count: caseStudies.length },
    { id: 'team-requirements', label: 'Team Openings', icon: Briefcase, count: teamRequirements.length },
    { id: 'cities', label: 'Cities', icon: MapPin, count: cities.length },
    { id: 'centers', label: 'Centers', icon: Building, count: centers.length },
    { id: 'blogs', label: 'Blogs', icon: FileText, count: blogs.length },
    { id: 'coupons', label: 'Coupons', icon: Tag, count: null },
    // ── External tabs — click navigates to the dedicated page (removed from sidebar).
    { id: 'broadcasts',          label: 'Bulk Email',          icon: Send,     count: null, external: '/admin/broadcasts' },
    { id: 'faq-chatbot',         label: 'FAQ Chatbot',         icon: Sparkles, count: null, external: '/admin/faq-settings' },
    { id: 'data-center',         label: 'Data Center',         icon: Database, count: null, external: '/admin/data-center' },
    { id: 'data-export',         label: 'Data Export',         icon: Download, count: null, external: '/admin/data-export' },
    { id: 'link-preview-tester', label: 'Link Preview Tester', icon: Link2,    count: null, external: '/admin/link-preview-tester' },
  ];

  const filteredCaseStudies = caseStudies.filter(s => 
    s.school_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    s.description?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredTeamReqs = teamRequirements.filter(r => 
    r.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.city?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredCities = cities.filter(c => 
    c.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.state?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredCenters = centers.filter(c => 
    c.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.city?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredBlogs = blogs.filter(b => 
    b.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.category?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <AdminLayout title="Settings">
      <div className="space-y-6">
        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => tab.external ? navigate(tab.external) : setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                activeTab === tab.id 
                  ? 'bg-[#1E3A5F] text-white' 
                  : tab.external
                    ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-[#1E3A5F]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              data-testid={`tab-${tab.id}`}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
              {tab.external && <ExternalLink className="w-3 h-3 opacity-60" />}
              {tab.count !== null && (
                <span className={`text-xs px-2 py-0.5 rounded-full ${
                  activeTab === tab.id ? 'bg-white/20' : 'bg-slate-200'
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Search & Add */}
        {activeTab !== 'system' && activeTab !== 'daily-report' && activeTab !== 'gmail-bot' && activeTab !== 'coupons' && (
        <div className="flex gap-4 items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${activeTab.replace('-', ' ')}...`}
              className="pl-10"
            />
          </div>
          {activeTab !== 'api-keys' && activeTab !== 'daily-report' ? (
            <Button
              onClick={() => {
                setEditingItem(null);
                if (activeTab === 'case-studies') {
                  setCaseStudyForm({ school_name: '', video_id: '', description: '', order: 0, is_active: true });
                  setShowCaseStudyModal(true);
                } else if (activeTab === 'team-requirements') {
                  setTeamReqForm({
                    title: '', description: '', type: 'Full-time', city: 'Remote', 
                    skills_required: '', responsibilities: '', qualifications: '', is_active: true
                  });
                  setShowTeamReqModal(true);
                } else if (activeTab === 'cities') {
                  setCityForm({ name: '', state: '', is_active: true });
                  setShowCityModal(true);
                } else if (activeTab === 'centers') {
                  setCenterForm({ name: '', city: '', address: '', phone: '', email: '', maps_link: '', is_active: true });
                  setShowCenterModal(true);
                } else {
                  setBlogForm({
                    title: '', slug: '', excerpt: '', content: '', image_url: '', 
                    author: '', category: '', tags: [], is_published: false,
                    meta_title: '', meta_description: '', keywords: ''
                  });
                  setShowBlogModal(true);
                }
              }}
              className="bg-[#D63031] hover:bg-[#c0392b]"
              data-testid="add-new-btn"
            >
              <Plus className="w-4 h-4 mr-2" />
              Add {activeTab === 'case-studies' ? 'Case Study' : activeTab === 'team-requirements' ? 'Opening' : activeTab === 'cities' ? 'City' : activeTab === 'centers' ? 'Center' : 'Blog'}
            </Button>
          ) : (
            <Button
              onClick={() => {
                setNewApiKeyName('');
                setGeneratedKey(null);
                setShowApiKeyModal(true);
              }}
              className="bg-[#D63031] hover:bg-[#c0392b]"
              data-testid="generate-api-key-btn"
            >
              <Plus className="w-4 h-4 mr-2" />
              Generate API Key
            </Button>
          )}
        </div>
        )}

        {/* Gmail Bot Tab */}
        {activeTab === 'gmail-bot' && (
          <GmailBotPanel getAuthHeaders={getAuthHeaders} />
        )}

        {/* System Tab */}
        {activeTab === 'system' && (
          <div className="space-y-6">
            {/* Database Backup */}
            <div className="bg-white rounded-xl p-6 shadow-sm border border-slate-100">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-orange-100 rounded-lg flex-shrink-0">
                  <HardDrive className="w-6 h-6 text-orange-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-3 mb-1">
                    <h3 className="font-semibold text-lg text-[#1E3A5F]">Database Backup</h3>
                    <span className="inline-flex items-center gap-1.5 text-xs bg-orange-50 text-orange-700 border border-orange-200 px-2 py-0.5 rounded-full font-medium">
                      <Clock className="w-3 h-3" /> Daily 10:00 PM
                    </span>
                  </div>
                  <p className="text-slate-500 text-sm mb-4">
                    Automatically backs up the production database every day at 10:00 PM. Only the latest backup is kept. Download it to your computer or cloud storage.
                  </p>

                  {/* Status row */}
                  {backupStatus && (
                    <div className="flex flex-wrap gap-4 p-3 bg-slate-50 rounded-lg border border-slate-100 mb-4 text-sm">
                      {backupStatus.has_backup ? (
                        <>
                          <div>
                            <span className="text-slate-500 text-xs uppercase tracking-wide">Latest Backup</span>
                            <p className="font-mono text-xs text-[#1E3A5F] mt-0.5 break-all">{backupStatus.filename}</p>
                          </div>
                          <div>
                            <span className="text-slate-500 text-xs uppercase tracking-wide">Size</span>
                            <p className="font-semibold text-[#1E3A5F] mt-0.5">{backupStatus.size_mb} MB</p>
                          </div>
                          <div>
                            <span className="text-slate-500 text-xs uppercase tracking-wide">Created</span>
                            <p className="font-semibold text-[#1E3A5F] mt-0.5">
                              {new Date(backupStatus.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                            </p>
                          </div>
                        </>
                      ) : (
                        <p className="text-slate-400 text-sm">No backup yet. Click "Backup Now" to create one.</p>
                      )}
                    </div>
                  )}

                  {/* Action buttons */}
                  <div className="flex flex-wrap gap-3 mb-5">
                    <Button
                      onClick={handleCreateBackup}
                      disabled={backupCreating}
                      data-testid="create-backup-btn"
                      className="bg-orange-600 hover:bg-orange-700 text-white"
                    >
                      {backupCreating ? (
                        <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Creating Backup...</>
                      ) : (
                        <><HardDrive className="w-4 h-4 mr-2" />Backup Now</>
                      )}
                    </Button>

                    {backupStatus?.has_backup && (
                      <Button
                        variant="outline"
                        onClick={handleDownloadBackup}
                        data-testid="download-backup-btn"
                        className="border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#1E3A5F]/5"
                      >
                        <Download className="w-4 h-4 mr-2" />
                        Download Backup
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      onClick={() => { fetchBackupStatus(); fetchBackupLogs(); }}
                      disabled={backupLoading}
                      data-testid="refresh-backup-logs-btn"
                      className="text-slate-500"
                    >
                      <RefreshCw className={`w-4 h-4 mr-2 ${backupLoading ? 'animate-spin' : ''}`} />
                      Refresh Logs
                    </Button>
                  </div>

                  {/* Cron Logs */}
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <Terminal className="w-4 h-4 text-slate-400" />
                      <span className="text-sm font-medium text-slate-600">Backup Logs (last 200 lines)</span>
                    </div>
                    <div
                      data-testid="backup-logs-area"
                      className="bg-slate-900 rounded-lg p-4 font-mono text-xs text-slate-300 overflow-auto max-h-64 whitespace-pre-wrap"
                      style={{ lineHeight: '1.6' }}
                    >
                      {backupLoading
                        ? <span className="text-slate-400">Loading logs...</span>
                        : backupLogs || <span className="text-slate-500">Click "Refresh Logs" to load backup history</span>
                      }
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Database Optimization */}
            <div className="bg-white rounded-xl p-6 shadow-sm">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-blue-100 rounded-lg">
                  <Database className="w-6 h-6 text-blue-600" />
                </div>
                <div className="flex-1">
                  <h3 className="font-semibold text-lg text-[#1E3A5F]">Database Optimization</h3>
                  <p className="text-slate-600 text-sm mt-1">
                    Create database indexes to improve query performance. This is recommended after adding large amounts of data or if the admin panel feels slow.
                  </p>
                  
                  {optimizeResult && !optimizeResult.error && (
                    <div className="mt-4 p-4 bg-green-50 border border-green-200 rounded-lg">
                      <div className="flex items-center gap-2 text-green-700 font-medium">
                        <CheckCircle className="w-5 h-5" />
                        {optimizeResult.message}
                      </div>
                      <p className="text-sm text-green-600 mt-2">
                        Optimized {optimizeResult.collections_optimized} collections: {optimizeResult.indexes_created?.join(', ')}
                      </p>
                    </div>
                  )}
                  
                  {optimizeResult?.error && (
                    <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg">
                      <p className="text-red-700">{optimizeResult.error}</p>
                    </div>
                  )}
                  
                  <Button
                    onClick={handleOptimizeDatabase}
                    disabled={optimizing}
                    className="mt-4 bg-blue-600 hover:bg-blue-700"
                    data-testid="optimize-db-btn"
                  >
                    {optimizing ? (
                      <>
                        <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                        Optimizing...
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4 mr-2" />
                        Optimize Database
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
            
            {/* System Info */}
            <div className="bg-white rounded-xl p-6 shadow-sm">
              <h3 className="font-semibold text-lg text-[#1E3A5F] mb-4">System Information</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 bg-slate-50 rounded-lg">
                  <p className="text-xs text-slate-500 uppercase">API Keys</p>
                  <p className="text-2xl font-bold text-[#1E3A5F]">{apiKeys.length}</p>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg">
                  <p className="text-xs text-slate-500 uppercase">Cities</p>
                  <p className="text-2xl font-bold text-[#1E3A5F]">{cities.length}</p>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg">
                  <p className="text-xs text-slate-500 uppercase">Centers</p>
                  <p className="text-2xl font-bold text-[#1E3A5F]">{centers.length}</p>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg">
                  <p className="text-xs text-slate-500 uppercase">Blogs</p>
                  <p className="text-2xl font-bold text-[#1E3A5F]">{blogs.length}</p>
                </div>
              </div>
            </div>

            {/* MongoDB Export/Connection */}
            <div className="bg-white rounded-xl p-6 shadow-sm">
              <div className="flex items-start gap-4">
                <div className="p-3 bg-green-100 rounded-lg">
                  <Database className="w-6 h-6 text-green-600" />
                </div>
                <div className="flex-1">
                  <h3 className="font-semibold text-lg text-[#1E3A5F]">MongoDB Connection</h3>
                  <p className="text-slate-600 text-sm mt-1">
                    Get your MongoDB connection details to connect from external tools like MongoDB Compass, 
                    or to migrate your data to your own MongoDB Atlas cluster.
                  </p>
                  
                  {mongoInfo && (
                    <div className="mt-4 space-y-3">
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                        <p className="text-xs text-slate-500 uppercase mb-1">Database Name</p>
                        <div className="flex items-center gap-2">
                          <code className="text-sm font-mono text-[#1E3A5F] flex-1">{mongoInfo.db_name}</code>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyToClipboard(mongoInfo.db_name)}
                            className="h-8 px-2"
                          >
                            <Copy className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                        <p className="text-xs text-slate-500 uppercase mb-1">Connection String</p>
                        <div className="flex items-center gap-2">
                          <code className="text-xs font-mono text-[#1E3A5F] flex-1 break-all">{mongoInfo.connection_string}</code>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyToClipboard(mongoInfo.connection_string)}
                            className="h-8 px-2"
                          >
                            <Copy className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>

                      <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
                        <p className="text-sm text-green-800">
                          <strong>✅ Full Access:</strong> This connection string has read/write access. 
                          You can use it to export data, import data, or connect from MongoDB Compass.
                        </p>
                      </div>

                      <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg">
                        <p className="text-sm text-amber-800">
                          <strong>⚠️ Security:</strong> Keep this connection string private. Do not share it publicly.
                          If using Atlas, you may need to whitelist your IP address in Network Access settings.
                        </p>
                      </div>

                      {/* IP Whitelisting Section */}
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                        <h4 className="font-medium text-[#1E3A5F] mb-3 flex items-center gap-2">
                          <Globe className="w-4 h-4" />
                          IP Whitelisting
                        </h4>
                        
                        {mongoInfo.your_ip && (
                          <div className="mb-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                            <p className="text-xs text-blue-600 mb-1">Your Current IP Address:</p>
                            <div className="flex items-center gap-2">
                              <code className="text-sm font-mono text-blue-800 font-bold">{mongoInfo.your_ip}</code>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => copyToClipboard(mongoInfo.your_ip)}
                                className="h-6 px-2"
                              >
                                <Copy className="w-3 h-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setIpToWhitelist(mongoInfo.your_ip)}
                                className="h-6 px-2 text-xs"
                              >
                                Use This IP
                              </Button>
                            </div>
                          </div>
                        )}

                        <div className="flex gap-2 mb-3">
                          <Input
                            placeholder="Enter IP address (e.g., 192.168.1.1 or 0.0.0.0/0 for all)"
                            value={ipToWhitelist}
                            onChange={(e) => setIpToWhitelist(e.target.value)}
                            className="flex-1"
                          />
                          <Button
                            onClick={handleWhitelistIP}
                            disabled={whitelistingIP || !ipToWhitelist.trim()}
                            className="bg-green-600 hover:bg-green-700"
                          >
                            {whitelistingIP ? (
                              <RefreshCw className="w-4 h-4 animate-spin" />
                            ) : (
                              <>
                                <Plus className="w-4 h-4 mr-1" />
                                Whitelist IP
                              </>
                            )}
                          </Button>
                        </div>

                        {mongoInfo.whitelisted_ips && mongoInfo.whitelisted_ips.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-xs text-slate-500 uppercase">Whitelisted IPs:</p>
                            {mongoInfo.whitelisted_ips.map((item, idx) => (
                              <div key={idx} className="flex items-center justify-between p-2 bg-white rounded border">
                                <div>
                                  <code className="text-sm font-mono text-[#1E3A5F]">{item.ip}</code>
                                  {item.description && (
                                    <span className="text-xs text-slate-500 ml-2">({item.description})</span>
                                  )}
                                </div>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleRemoveWhitelistedIP(item.ip)}
                                  className="h-6 px-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}

                        <p className="text-xs text-slate-500 mt-3">
                          💡 Use <code className="bg-slate-200 px-1 rounded">0.0.0.0/0</code> to allow access from any IP (not recommended for production).
                        </p>
                      </div>

                      <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
                        <p className="text-sm text-blue-800 font-medium mb-2">Export Commands:</p>
                        <div className="space-y-2">
                          <div>
                            <p className="text-xs text-blue-600 mb-1">Export entire database:</p>
                            <code className="text-xs font-mono bg-blue-100 p-2 rounded block break-all">
                              mongodump --uri="{mongoInfo.connection_string}" --archive=backup.gz --gzip
                            </code>
                          </div>
                          <div>
                            <p className="text-xs text-blue-600 mb-1">Export to your Atlas cluster:</p>
                            <code className="text-xs font-mono bg-blue-100 p-2 rounded block break-all">
                              mongodump --uri="{mongoInfo.connection_string}" --archive | mongorestore --uri="YOUR_ATLAS_URI" --archive
                            </code>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
                        {mongoInfo.collections?.map((col) => (
                          <div key={col.name} className="p-3 bg-slate-50 rounded-lg">
                            <p className="text-xs text-slate-500 truncate">{col.name}</p>
                            <p className="text-lg font-bold text-[#1E3A5F]">{col.count}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  <Button
                    onClick={handleGetMongoInfo}
                    disabled={loadingMongoInfo}
                    className="mt-4 bg-green-600 hover:bg-green-700"
                    data-testid="get-mongo-info-btn"
                  >
                    {loadingMongoInfo ? (
                      <>
                        <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                        Loading...
                      </>
                    ) : (
                      <>
                        <Database className="w-4 h-4 mr-2" />
                        {mongoInfo ? 'Refresh Connection Info' : 'Get MongoDB Connection'}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {loading && ['api-keys', 'case-studies', 'team-requirements', 'cities', 'centers', 'blogs'].includes(activeTab) && (
          <LoadingSpinner text={`Loading ${activeTab.replace('-', ' ')}...`} />
        )}

        {/* API Keys Tab */}
        {!loading && activeTab === 'api-keys' && (
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-sm text-blue-800">
                <strong>API Keys</strong> are used for external integrations (e.g., ProcureWay/VendorPlus). 
                Keep your keys secure and never share them publicly.
              </p>
            </div>
            
            {apiKeys.length === 0 ? (
              <div className="bg-white rounded-xl p-8 text-center text-slate-500">
                <Key className="w-12 h-12 mx-auto text-slate-300 mb-4" />
                <p>No API keys generated yet.</p>
                <p className="text-sm mt-2">Click "Generate API Key" to create one for external integrations.</p>
              </div>
            ) : (
              <div className="bg-white rounded-xl shadow-sm overflow-hidden">
                <table className="w-full">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Name</th>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Key</th>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Permissions</th>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Created</th>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Last Used</th>
                      <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Status</th>
                      <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {apiKeys.map(apiKey => (
                      <tr key={apiKey.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium" data-testid={`api-key-name-${apiKey.id}`}>
                          {apiKey.name || 'Unnamed Key'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <code className="bg-slate-100 px-2 py-1 rounded text-sm font-mono" data-testid={`api-key-value-${apiKey.id}`}>
                              {maskApiKey(apiKey.key)}
                            </code>
                            <button
                              onClick={async () => {
                                try {
                                  const res = await fetchClient.get(`${API}/admin/api-keys/${apiKey.id}/reveal`, { headers: getAuthHeaders() });
                                  copyToClipboard(res.data.key);
                                } catch (e) {
                                  toast.error('Failed to reveal key');
                                }
                              }}
                              className="p-1 hover:bg-slate-200 rounded text-slate-500"
                              title="Reveal & copy full key"
                              data-testid={`copy-api-key-${apiKey.id}`}
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {AVAILABLE_API_PERMISSIONS.map((perm) => {
                              const currentPerms = Array.isArray(apiKey.permissions) ? apiKey.permissions : ['schools:read'];
                              const active = currentPerms.includes(perm.key);
                              const busy = updatingKeyPerm === `${apiKey.id}:${perm.key}`;
                              return (
                                <button
                                  key={perm.key}
                                  type="button"
                                  disabled={Boolean(updatingKeyPerm)}
                                  onClick={() => handleToggleApiKeyPermission(apiKey, perm.key)}
                                  title={`${active ? 'Click to remove' : 'Click to grant'}: ${perm.desc}`}
                                  className={`px-2 py-0.5 rounded-full text-xs font-medium border transition-colors ${
                                    active
                                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                      : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-600 hover:bg-slate-100'
                                  } ${busy ? 'opacity-50' : ''}`}
                                  data-testid={`toggle-perm-${apiKey.id}-${perm.key}`}
                                >
                                  {active ? '✓ ' : '+ '}
                                  {perm.label}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 text-sm">
                          {apiKey.created_at ? new Date(apiKey.created_at).toLocaleDateString() : '-'}
                        </td>
                        <td className="px-4 py-3 text-slate-600 text-sm">
                          {apiKey.last_used_at ? new Date(apiKey.last_used_at).toLocaleString() : 'Never'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                            apiKey.is_active !== false ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                          }`}>
                            {apiKey.is_active !== false ? 'Active' : 'Revoked'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-600 hover:bg-red-50"
                            onClick={() => handleRevokeApiKey(apiKey.id)}
                            disabled={revokingKey === apiKey.id}
                            data-testid={`revoke-api-key-${apiKey.id}`}
                          >
                            {revokingKey === apiKey.id ? (
                              <RefreshCw className="w-3 h-3 mr-1 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3 mr-1" />
                            )}
                            Revoke
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* API Documentation Panel */}
            <div className="bg-white rounded-xl shadow-sm p-6 mt-4 border border-slate-100">
              <h3 className="font-semibold text-lg text-[#1E3A5F] mb-1 flex items-center gap-2">
                How to Use the API
              </h3>
              <p className="text-sm text-slate-500 mb-4">Use your API key to fetch school data from any external app or integration.</p>

              <div className="space-y-4">
                {/* Endpoint */}
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Endpoint (All Schools — flat format)</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 block bg-slate-900 text-green-400 rounded-lg px-4 py-3 text-sm font-mono break-all select-all">
                      GET {process.env.REACT_APP_BACKEND_URL}/api/external/schools/active
                    </code>
                    <button
                      onClick={() => copyToClipboard(`${process.env.REACT_APP_BACKEND_URL}/api/external/schools/active`)}
                      className="shrink-0 p-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-white"
                      title="Copy URL"
                    ><Copy className="w-4 h-4" /></button>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">Returns schools across <strong>new, meeting_done, converted, active, renewal_meeting, renewed</strong> (archived &amp; lost are excluded). Add <code className="bg-slate-100 px-1 rounded">?status=active,renewed</code> to filter to specific stages, or <code className="bg-slate-100 px-1 rounded">?city=Mumbai</code> to filter by city.</p>
                  <p className="text-xs text-amber-600 mt-1">⚠️ The URL must include <code className="bg-amber-50 px-1 rounded">/api</code> — requests without it return the website HTML, not data.</p>
                </div>

                {/* Header */}
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Required Header</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 block bg-slate-900 text-yellow-300 rounded-lg px-4 py-3 text-sm font-mono">
                      X-API-Key: oll_sk_your_key_here
                    </code>
                    <button
                      onClick={() => {
                        if (apiKeys.length > 0) {
                          // Reveal and copy the first active key
                          fetchClient.get(`${API}/admin/api-keys/${apiKeys[0].id}/reveal`, { headers: getAuthHeaders() })
                            .then(r => copyToClipboard(`X-API-Key: ${r.data.key}`))
                            .catch(() => toast.error('Could not reveal key'));
                        }
                      }}
                      className="shrink-0 p-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-white"
                      title="Copy header with your key"
                    ><Copy className="w-4 h-4" /></button>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">Click the copy button on any key above to get your full unmasked key.</p>
                </div>

                {/* Response fields */}
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Response Fields</p>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                    {['school_name', 'address', 'city', 'latitude', 'longitude', 'contact_person', 'contact_phone', 'contact_email', 'board', 'status'].map(f => (
                      <code key={f} className="bg-blue-50 text-blue-700 px-2 py-1 rounded text-xs font-mono">{f}</code>
                    ))}
                  </div>
                </div>

                {/* All schools endpoint */}
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Full CRM Endpoint (all statuses, paginated)</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 block bg-slate-900 text-green-400 rounded-lg px-4 py-3 text-sm font-mono break-all select-all">
                      GET {process.env.REACT_APP_BACKEND_URL}/api/external/schools?status=active&limit=100
                    </code>
                    <button
                      onClick={() => copyToClipboard(`${process.env.REACT_APP_BACKEND_URL}/api/external/schools?status=active&limit=100`)}
                      className="shrink-0 p-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-white"
                      title="Copy URL"
                    ><Copy className="w-4 h-4" /></button>
                  </div>
                </div>

                {/* Test button */}
                {apiKeys.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Test your key</p>
                    <button
                      onClick={() => {
                        const activeKey = apiKeys.find(k => k.is_active !== false);
                        if (activeKey?.id) {
                          handleTestApiKey(activeKey.id);
                        } else {
                          toast.error('No active API key found — generate one first');
                        }
                      }}
                      disabled={testingApiKey}
                      className="flex items-center gap-2 px-4 py-2 bg-[#1E3A5F] hover:bg-[#152d4a] text-white rounded-lg text-sm font-medium transition-all disabled:opacity-50"
                      data-testid="test-api-key-btn"
                    >
                      {testingApiKey ? (
                        <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Testing...</>
                      ) : (
                        <>Test API Key</>
                      )}
                    </button>

                    {apiTestResult && (
                      <div className={`mt-3 rounded-lg p-3 text-sm ${apiTestResult.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}
                           data-testid="api-test-result">
                        {apiTestResult.success ? (
                          <div>
                            <p className="text-green-700 font-medium mb-2">API key working — {apiTestResult.count} active school(s) found</p>
                            {apiTestResult.sample?.map((s, i) => (
                              <div key={i} className="bg-white rounded p-2 mb-1 text-xs text-slate-700 font-mono">
                                <span className="font-semibold">{s.school_name}</span> | {s.city} | lat: {s.latitude ?? 'N/A'} | lng: {s.longitude ?? 'N/A'} | {s.contact_person} | {s.contact_phone}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-red-700">Error: {apiTestResult.error}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Service API Keys Section */}
            <div className="bg-white rounded-xl shadow-sm p-6 mt-6">
              <h3 className="font-semibold text-lg text-[#1E3A5F] mb-4 flex items-center gap-2">
                <Mail className="w-5 h-5" />
                Email Service (Resend) API Key
              </h3>
              <p className="text-sm text-slate-600 mb-4">
                Configure your Resend API key for sending emails (intro emails, proposals, follow-ups, etc.)
              </p>
              
              {resendApiKeyMasked && (
                <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg">
                  <p className="text-sm text-green-800 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4" />
                    Current API Key: <code className="font-mono bg-green-100 px-2 py-0.5 rounded">{resendApiKeyMasked}</code>
                  </p>
                </div>
              )}
              
              <div className="flex gap-2">
                <div className="flex-1 relative">
                  <Input
                    type={showResendKey ? "text" : "password"}
                    placeholder="Enter new Resend API key (re_...)"
                    value={resendApiKey}
                    onChange={(e) => setResendApiKey(e.target.value)}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResendKey(!showResendKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showResendKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <Button
                  onClick={handleSaveResendKey}
                  disabled={savingResendKey || !resendApiKey.trim()}
                  className="bg-blue-600 hover:bg-blue-700"
                >
                  {savingResendKey ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-1" />
                      Save Key
                    </>
                  )}
                </Button>
              </div>
              
              <div className="mt-4 p-3 bg-slate-50 rounded-lg">
                <p className="text-xs text-slate-600">
                  <strong>How to get a Resend API key:</strong>
                </p>
                <ol className="text-xs text-slate-500 mt-2 list-decimal list-inside space-y-1">
                  <li>Go to <a href="https://resend.com/api-keys" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">resend.com/api-keys</a></li>
                  <li>Create a new API key with "Sending access"</li>
                  <li>Make sure your sending domain is verified at <a href="https://resend.com/domains" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">resend.com/domains</a></li>
                  <li>Copy the key (starts with <code className="bg-slate-200 px-1 rounded">re_</code>)</li>
                  <li>Paste it above and click Save</li>
                </ol>
              </div>

              {/* Test Email Button */}
              {resendApiKeyMasked && (
                <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-blue-900">Test Email Configuration</p>
                      <p className="text-xs text-blue-700 mt-1">Send a test email to verify your API key works correctly</p>
                    </div>
                    <Button
                      data-testid="test-resend-email-btn"
                      onClick={handleTestResendEmail}
                      disabled={testingEmail}
                      variant="outline"
                      className="border-blue-300 text-blue-700 hover:bg-blue-100"
                    >
                      {testingEmail ? (
                        <><RefreshCw className="w-4 h-4 mr-1 animate-spin" /> Sending...</>
                      ) : (
                        <><Mail className="w-4 h-4 mr-1" /> Send Test Email</>
                      )}
                    </Button>
                  </div>
                  {testEmailResult && (
                    <div className={`mt-3 p-3 rounded-lg text-sm ${testEmailResult.success ? 'bg-green-50 border border-green-200 text-green-800' : 'bg-red-50 border border-red-200 text-red-800'}`}>
                      {testEmailResult.success ? (
                        <p><CheckCircle className="w-4 h-4 inline mr-1" /> Email sent successfully! Key type: <strong>{testEmailResult.key_type}</strong></p>
                      ) : (
                        <div>
                          <p className="font-medium">Failed: {testEmailResult.error}</p>
                          {testEmailResult.key_type === 'test (restricted)' && (
                            <p className="mt-2 text-xs">{testEmailResult.fix_instructions}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Daily Report Tab */}
        {activeTab === 'daily-report' && (
          <DailyReportPanel getAuthHeaders={getAuthHeaders} />
        )}

        {/* Case Studies Tab */}
        {!loading && activeTab === 'case-studies' && (
          <div className="grid gap-4">
            {filteredCaseStudies.length === 0 ? (
              <div className="bg-white rounded-xl p-8 text-center text-slate-500">
                <Video className="w-12 h-12 mx-auto text-slate-300 mb-4" />
                <p>No case studies yet. Click &quot;Add Case Study&quot; to add school success stories.</p>
                <p className="text-sm mt-2">These will be displayed on the School Offerings and About pages.</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredCaseStudies.map(study => (
                  <div key={study.id} className={`bg-white rounded-xl overflow-hidden shadow-sm border ${study.is_active ? 'border-green-200' : 'border-slate-200 opacity-60'}`}>
                    <div className="aspect-video bg-slate-100 relative">
                      <img 
                        src={`https://img.youtube.com/vi/${study.video_id}/mqdefault.jpg`} 
                        alt={study.school_name}
                        className="w-full h-full object-cover"
                      />
                      <a 
                        href={`https://www.youtube.com/watch?v=${study.video_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 hover:opacity-100 transition-opacity"
                      >
                        <Play className="w-12 h-12 text-white" />
                      </a>
                      <span className={`absolute top-2 right-2 px-2 py-0.5 rounded text-xs font-medium ${
                        study.is_active ? 'bg-green-500 text-white' : 'bg-slate-500 text-white'
                      }`}>
                        {study.is_active ? 'Visible' : 'Hidden'}
                      </span>
                    </div>
                    <div className="p-4">
                      <h3 className="font-semibold text-[#1E3A5F] mb-1">{study.school_name}</h3>
                      {study.description && (
                        <p className="text-sm text-slate-600 line-clamp-2">{study.description}</p>
                      )}
                      <p className="text-xs text-slate-400 mt-2">Order: {study.order || 0}</p>
                      <div className="flex gap-2 mt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingItem(study);
                            setCaseStudyForm({
                              school_name: study.school_name,
                              video_id: study.video_id,
                              description: study.description || '',
                              order: study.order || 0,
                              is_active: study.is_active
                            });
                            setShowCaseStudyModal(true);
                          }}
                        >
                          <Edit2 className="w-3 h-3 mr-1" /> Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => toggleCaseStudyActive(study)}
                        >
                          {study.is_active ? <EyeOff className="w-3 h-3 mr-1" /> : <Eye className="w-3 h-3 mr-1" />}
                          {study.is_active ? 'Hide' : 'Show'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-red-600 hover:bg-red-50"
                          onClick={() => handleDeleteCaseStudy(study.id)}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Team Requirements Tab */}
        {!loading && activeTab === 'team-requirements' && (
          <div className="grid gap-4">
            {filteredTeamReqs.length === 0 ? (
              <div className="bg-white rounded-xl p-8 text-center text-slate-500">
                <Briefcase className="w-12 h-12 mx-auto text-slate-300 mb-4" />
                <p>No team openings yet. Click &quot;Add Opening&quot; to create your first position.</p>
                <p className="text-sm mt-2">These will be displayed on the Join Team page.</p>
              </div>
            ) : (
              filteredTeamReqs.map(req => (
                <div key={req.id} className={`bg-white rounded-xl p-4 shadow-sm border-l-4 ${req.is_active ? 'border-green-500' : 'border-slate-300'}`}>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-[#1E3A5F] text-lg">{req.title}</h3>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          req.is_active ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {req.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="text-slate-600 text-sm mt-1">{req.description}</p>
                      <div className="flex flex-wrap gap-2 mt-3">
                        <span className="flex items-center gap-1 text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full">
                          <Briefcase className="w-3 h-3" />
                          {req.type}
                        </span>
                        <span className="flex items-center gap-1 text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded-full">
                          <MapPin className="w-3 h-3" />
                          {req.city}
                        </span>
                        {req.skills_required?.map((skill, i) => (
                          <span key={i} className="text-xs bg-purple-100 text-purple-700 px-2 py-1 rounded-full">
                            {skill}
                          </span>
                        ))}
                      </div>
                      {req.responsibilities && (
                        <p className="text-xs text-slate-500 mt-2"><strong>Responsibilities:</strong> {req.responsibilities}</p>
                      )}
                      {req.qualifications && (
                        <p className="text-xs text-slate-500 mt-1"><strong>Qualifications:</strong> {req.qualifications}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <button
                        onClick={() => toggleTeamReqActive(req)}
                        className={`p-1.5 rounded-lg ${req.is_active ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-500'}`}
                        title={req.is_active ? 'Deactivate' : 'Activate'}
                      >
                        {req.is_active ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => {
                          setEditingItem(req);
                          setTeamReqForm({
                            ...req,
                            skills_required: req.skills_required?.join(', ') || ''
                          });
                          setShowTeamReqModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteTeamReq(req.id)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Cities Tab */}
        {!loading && activeTab === 'cities' && (
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-blue-50 border-b border-blue-100 flex items-center justify-between">
              <p className="text-sm text-blue-700 font-medium">Cities are shared across Schools, Educators, Students, and all other location fields.</p>
              <button
                onClick={async () => {
                  if (!window.confirm('Seed all India cities and states into the database? Existing cities won\'t be duplicated.')) return;
                  try {
                    const res = await fetchClient.post(`${API}/cities/seed-india`, {}, { headers: getAuthHeaders() });
                    toast.success(res.data.message);
                    const citiesRes = await fetchClient.get(`${API}/cities`, { headers: getAuthHeaders() });
                    setCities(citiesRes.data);
                  } catch (e) { toast.error('Failed to seed cities'); }
                }}
                className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-1.5 whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5" /> Seed All India Cities
              </button>
            </div>
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">City</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">State</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCities.map(city => (
                  <tr key={city.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium">{city.name}</td>
                    <td className="px-4 py-3 text-slate-600">{city.state || '-'}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        city.is_active !== false ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {city.is_active !== false ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => {
                          setEditingItem(city);
                          setCityForm({ name: city.name, state: city.state || '', is_active: city.is_active !== false });
                          setShowCityModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteCity(city.id)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500 ml-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredCities.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                      No cities found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Centers Tab */}
        {!loading && activeTab === 'centers' && (
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Center</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">City</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Contact</th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCenters.map(center => (
                  <tr key={center.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium">{center.name}</div>
                      <div className="text-xs text-slate-500">{center.address}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{center.city}</td>
                    <td className="px-4 py-3">
                      <div className="text-sm">{center.phone || '-'}</div>
                      <div className="text-xs text-slate-500">{center.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        center.is_active !== false ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {center.is_active !== false ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => {
                          setEditingItem(center);
                          setCenterForm(center);
                          setShowCenterModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteCenter(center.id)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500 ml-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredCenters.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No centers found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Blogs Tab */}
        {!loading && activeTab === 'blogs' && (
          <div className="grid gap-4">
            {filteredBlogs.map(blog => (
              <div key={blog.id} className="bg-white rounded-xl p-4 shadow-sm flex gap-4">
                {blog.image_url && (
                  <img src={blog.image_url} alt="" className="w-24 h-24 object-cover rounded-lg" />
                )}
                <div className="flex-1">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-semibold text-[#1E3A5F]">{blog.title}</h3>
                      <p className="text-sm text-slate-500 mt-1">{blog.excerpt}</p>
                      <div className="flex gap-2 mt-2">
                        <span className="text-xs bg-slate-100 px-2 py-0.5 rounded-full">{blog.category || 'General'}</span>
                        <span className="text-xs text-slate-500">/blogs/{blog.slug}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => toggleBlogPublish(blog)}
                        className={`p-1.5 rounded-lg ${blog.is_published ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-500'}`}
                        title={blog.is_published ? 'Unpublish' : 'Publish'}
                      >
                        {blog.is_published ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => {
                          setEditingItem(blog);
                          setBlogForm({
                            ...blog,
                            tags: blog.tags?.join(', ') || ''
                          });
                          setShowBlogModal(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteBlog(blog.id)}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-red-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {filteredBlogs.length === 0 && (
              <div className="bg-white rounded-xl p-8 text-center text-slate-500">
                No blogs found. Click &quot;Add Blog&quot; to create your first blog post.
              </div>
            )}
          </div>
        )}

        {/* Coupons Tab */}
        {activeTab === 'coupons' && (
          <CouponsSection searchQuery={searchQuery} />
        )}
      </div>

      {/* City Modal */}
      <Dialog open={showCityModal} onOpenChange={setShowCityModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit City' : 'Add City'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">City Name *</label>
              <Input
                value={cityForm.name}
                onChange={(e) => setCityForm({ ...cityForm, name: e.target.value })}
                placeholder="e.g., Mumbai"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">State</label>
              <Input
                value={cityForm.state}
                onChange={(e) => setCityForm({ ...cityForm, state: e.target.value })}
                placeholder="e.g., Maharashtra"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="city-active"
                checked={cityForm.is_active}
                onChange={(e) => setCityForm({ ...cityForm, is_active: e.target.checked })}
                className="rounded"
              />
              <label htmlFor="city-active" className="text-sm">Active</label>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowCityModal(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleSaveCity} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Center Modal */}
      <Dialog open={showCenterModal} onOpenChange={setShowCenterModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit Center' : 'Add Center'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[60vh] overflow-y-auto">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Center Name *</label>
                <Input
                  value={centerForm.name}
                  onChange={(e) => setCenterForm({ ...centerForm, name: e.target.value })}
                  placeholder="e.g., OLL Mumbai Center"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">City *</label>
                <CitySearch
                  value={centerForm.city}
                  onChange={(city) => setCenterForm({ ...centerForm, city })}
                  placeholder="Search city..."
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Area / Locality *</label>
              <Input
                value={centerForm.area}
                onChange={(e) => setCenterForm({ ...centerForm, area: e.target.value })}
                placeholder="e.g., Andheri West, Bandra"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Full Address *</label>
              <Textarea
                value={centerForm.address}
                onChange={(e) => setCenterForm({ ...centerForm, address: e.target.value })}
                placeholder="Complete address with landmark"
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Contact Phone *</label>
                <Input
                  value={centerForm.contact_phone}
                  onChange={(e) => setCenterForm({ ...centerForm, contact_phone: e.target.value })}
                  placeholder="Contact number"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Contact Email</label>
                <Input
                  type="email"
                  value={centerForm.contact_email}
                  onChange={(e) => setCenterForm({ ...centerForm, contact_email: e.target.value })}
                  placeholder="center@oll.co"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Google Maps Link</label>
              <Input
                value={centerForm.google_maps_link}
                onChange={(e) => setCenterForm({ ...centerForm, google_maps_link: e.target.value })}
                placeholder="https://maps.google.com/..."
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="center-active"
                checked={centerForm.is_active}
                onChange={(e) => setCenterForm({ ...centerForm, is_active: e.target.checked })}
                className="rounded"
              />
              <label htmlFor="center-active" className="text-sm">Active</label>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowCenterModal(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleSaveCenter} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Blog Modal */}
      <Dialog open={showBlogModal} onOpenChange={setShowBlogModal}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit Blog' : 'Create Blog'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[70vh] overflow-y-auto">
            <div>
              <label className="block text-sm font-medium mb-1">Title *</label>
              <Input
                value={blogForm.title}
                onChange={(e) => setBlogForm({ ...blogForm, title: e.target.value })}
                placeholder="Blog title"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Slug (URL)</label>
                <Input
                  value={blogForm.slug}
                  onChange={(e) => setBlogForm({ ...blogForm, slug: e.target.value })}
                  placeholder="Auto-generated from title"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Category</label>
                <Input
                  value={blogForm.category}
                  onChange={(e) => setBlogForm({ ...blogForm, category: e.target.value })}
                  placeholder="e.g., Education, Tips"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Excerpt</label>
              <Textarea
                value={blogForm.excerpt}
                onChange={(e) => setBlogForm({ ...blogForm, excerpt: e.target.value })}
                placeholder="Short description for previews"
                rows={2}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Content *</label>
              <Textarea
                value={blogForm.content}
                onChange={(e) => setBlogForm({ ...blogForm, content: e.target.value })}
                placeholder="Write your blog content here... (Supports HTML)"
                rows={8}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Featured Image URL</label>
                <Input
                  value={blogForm.image_url}
                  onChange={(e) => setBlogForm({ ...blogForm, image_url: e.target.value })}
                  placeholder="https://..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Author</label>
                <Input
                  value={blogForm.author}
                  onChange={(e) => setBlogForm({ ...blogForm, author: e.target.value })}
                  placeholder="Author name"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Tags (comma-separated)</label>
              <Input
                value={typeof blogForm.tags === 'string' ? blogForm.tags : blogForm.tags?.join(', ')}
                onChange={(e) => setBlogForm({ ...blogForm, tags: e.target.value })}
                placeholder="education, robotics, coding"
              />
            </div>
            
            {/* SEO Section */}
            <div className="border-t pt-4 mt-4">
              <h4 className="font-medium text-sm flex items-center gap-2 mb-3">
                <Globe className="w-4 h-4" /> SEO Settings
              </h4>
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Meta Title</label>
                  <Input
                    value={blogForm.meta_title}
                    onChange={(e) => setBlogForm({ ...blogForm, meta_title: e.target.value })}
                    placeholder="SEO title (defaults to blog title)"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Meta Description</label>
                  <Textarea
                    value={blogForm.meta_description}
                    onChange={(e) => setBlogForm({ ...blogForm, meta_description: e.target.value })}
                    placeholder="SEO description (150-160 characters recommended)"
                    rows={2}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Keywords</label>
                  <Input
                    value={blogForm.keywords}
                    onChange={(e) => setBlogForm({ ...blogForm, keywords: e.target.value })}
                    placeholder="SEO keywords (comma-separated)"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="blog-published"
                checked={blogForm.is_published}
                onChange={(e) => setBlogForm({ ...blogForm, is_published: e.target.checked })}
                className="rounded"
              />
              <label htmlFor="blog-published" className="text-sm">Publish immediately</label>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowBlogModal(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleSaveBlog} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                {editingItem ? 'Update' : 'Create'} Blog
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Team Requirements Modal */}
      <Dialog open={showTeamReqModal} onOpenChange={setShowTeamReqModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit Opening' : 'Add Team Opening'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[70vh] overflow-y-auto">
            <div>
              <label className="block text-sm font-medium mb-1">Position Title *</label>
              <Input
                value={teamReqForm.title}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, title: e.target.value })}
                placeholder="e.g., Marketing Manager, Content Writer"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Description</label>
              <Textarea
                value={teamReqForm.description}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, description: e.target.value })}
                placeholder="Brief description of the role"
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Type</label>
                <select
                  value={teamReqForm.type}
                  onChange={(e) => setTeamReqForm({ ...teamReqForm, type: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                >
                  {ROLE_TYPES.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Location</label>
                <CitySearch
                  value={teamReqForm.city}
                  onChange={(city) => setTeamReqForm({ ...teamReqForm, city })}
                  placeholder="Search city (or type Remote)..."
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Skills Required (comma-separated)</label>
              <Input
                value={typeof teamReqForm.skills_required === 'string' ? teamReqForm.skills_required : teamReqForm.skills_required?.join(', ')}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, skills_required: e.target.value })}
                placeholder="e.g., Marketing, Social Media, Communication"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Responsibilities</label>
              <Textarea
                value={teamReqForm.responsibilities}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, responsibilities: e.target.value })}
                placeholder="Key responsibilities for this role"
                rows={3}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Qualifications</label>
              <Textarea
                value={teamReqForm.qualifications}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, qualifications: e.target.value })}
                placeholder="Required qualifications and experience"
                rows={2}
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="teamreq-active"
                checked={teamReqForm.is_active}
                onChange={(e) => setTeamReqForm({ ...teamReqForm, is_active: e.target.checked })}
                className="rounded"
              />
              <label htmlFor="teamreq-active" className="text-sm">Active (visible on Join Team page)</label>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setShowTeamReqModal(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleSaveTeamReq} className="flex-1 bg-[#1E3A5F]">
                <Save className="w-4 h-4 mr-2" />
                {editingItem ? 'Update' : 'Add'} Opening
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Case Study Modal */}
      <Dialog open={showCaseStudyModal} onOpenChange={setShowCaseStudyModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Video className="w-5 h-5 text-[#D63031]" />
              {editingItem ? 'Edit' : 'Add'} Case Study
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1">School Name *</label>
              <Input
                value={caseStudyForm.school_name}
                onChange={(e) => setCaseStudyForm({ ...caseStudyForm, school_name: e.target.value })}
                placeholder="e.g., Greenlawns High School"
                data-testid="case-study-school-name"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">YouTube Video ID *</label>
              <Input
                value={caseStudyForm.video_id}
                onChange={(e) => setCaseStudyForm({ ...caseStudyForm, video_id: e.target.value })}
                placeholder="e.g., dQw4w9WgXcQ"
                data-testid="case-study-video-id"
              />
              <p className="text-xs text-slate-500 mt-1">
                Enter only the video ID from the YouTube URL (e.g., for youtube.com/watch?v=<strong>dQw4w9WgXcQ</strong>, enter dQw4w9WgXcQ)
              </p>
            </div>
            {caseStudyForm.video_id && (
              <div className="border rounded-lg overflow-hidden">
                <img 
                  src={`https://img.youtube.com/vi/${caseStudyForm.video_id}/mqdefault.jpg`} 
                  alt="Video thumbnail preview"
                  className="w-full aspect-video object-cover"
                />
              </div>
            )}
            <div>
              <label className="block text-sm font-medium mb-1">Description (optional)</label>
              <Textarea
                value={caseStudyForm.description}
                onChange={(e) => setCaseStudyForm({ ...caseStudyForm, description: e.target.value })}
                placeholder="Brief description of the case study"
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Display Order</label>
                <Input
                  type="number"
                  value={caseStudyForm.order}
                  onChange={(e) => setCaseStudyForm({ ...caseStudyForm, order: parseInt(e.target.value) || 0 })}
                  placeholder="0"
                />
              </div>
              <div className="flex items-center gap-2 pt-6">
                <input
                  type="checkbox"
                  id="case-study-active"
                  checked={caseStudyForm.is_active}
                  onChange={(e) => setCaseStudyForm({ ...caseStudyForm, is_active: e.target.checked })}
                  className="rounded"
                />
                <label htmlFor="case-study-active" className="text-sm">Visible on website</label>
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setShowCaseStudyModal(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleSaveCaseStudy} className="flex-1 bg-[#D63031] hover:bg-[#c0392b]">
                <Save className="w-4 h-4 mr-2" />
                {editingItem ? 'Update' : 'Add'} Case Study
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* API Key Generation Modal */}
      <Dialog open={showApiKeyModal} onOpenChange={(open) => {
        setShowApiKeyModal(open);
        if (!open) {
          setGeneratedKey(null);
          setNewApiKeyName('');
        }
      }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Key className="w-5 h-5 text-[#D63031]" />
              {generatedKey ? 'API Key Generated' : 'Generate New API Key'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {!generatedKey ? (
              <>
                <div>
                  <label className="block text-sm font-medium mb-1">Key Name *</label>
                  <Input
                    value={newApiKeyName}
                    onChange={(e) => setNewApiKeyName(e.target.value)}
                    placeholder="e.g., ProcureWay Integration"
                    data-testid="api-key-name-input"
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Give your key a descriptive name to identify its purpose.
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Permissions *</label>
                  <div className="space-y-2 border border-slate-200 rounded-lg p-3 bg-slate-50">
                    {AVAILABLE_API_PERMISSIONS.map((p) => {
                      const checked = newApiKeyPermissions.includes(p.key);
                      return (
                        <label
                          key={p.key}
                          className={`flex items-start gap-3 p-2 rounded-md cursor-pointer transition ${checked ? 'bg-white shadow-sm border border-[#D63031]/30' : 'hover:bg-white'}`}
                          data-testid={`api-key-perm-${p.key}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setNewApiKeyPermissions((prev) => (
                              prev.includes(p.key) ? prev.filter((x) => x !== p.key) : [...prev, p.key]
                            ))}
                            className="mt-1 w-4 h-4 accent-[#D63031]"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-800">{p.label}</div>
                            <div className="text-xs text-slate-500 leading-snug">{p.desc}</div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">{p.key}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Grant only what this integration needs — you can revoke or regenerate the key anytime.
                  </p>
                </div>
                <div className="flex gap-3 pt-2">
                  <Button variant="outline" onClick={() => setShowApiKeyModal(false)} className="flex-1">
                    Cancel
                  </Button>
                  <Button 
                    onClick={handleGenerateApiKey} 
                    className="flex-1 bg-[#D63031] hover:bg-[#c0392b]"
                    disabled={generatingKey}
                    data-testid="confirm-generate-api-key-btn"
                  >
                    {generatingKey ? (
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Key className="w-4 h-4 mr-2" />
                    )}
                    Generate Key
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                  <p className="text-sm text-yellow-800 font-medium">
                    Copy this key now! You won&apos;t be able to see it again.
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Your API Key</label>
                  <div className="relative">
                    <Input
                      value={generatedKey}
                      readOnly
                      className="font-mono text-sm pr-20 bg-slate-50"
                      data-testid="generated-api-key-value"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      className="absolute right-1 top-1/2 -translate-y-1/2"
                      onClick={() => copyToClipboard(generatedKey)}
                      data-testid="copy-generated-api-key-btn"
                    >
                      <Copy className="w-4 h-4 mr-1" />
                      Copy
                    </Button>
                  </div>
                </div>
                <div className="flex gap-3 pt-2">
                  <Button 
                    onClick={() => {
                      setShowApiKeyModal(false);
                      setGeneratedKey(null);
                      setNewApiKeyName('');
                    }} 
                    className="flex-1 bg-[#1E3A5F]"
                    data-testid="done-api-key-btn"
                  >
                    Done
                  </Button>
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
};

export default AdminSettings;


// ─────────────────────────────────────────────
// Daily Report admin panel — self-service diagnostics + manual triggers
// ─────────────────────────────────────────────
const DailyReportPanel = ({ getAuthHeaders }) => {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [customEmail, setCustomEmail] = useState('');

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/admin/daily-report/status`, { headers: getAuthHeaders() });
      setStatus(res.data);
    } catch (e) {
      toast.error('Failed to load status: ' + (e.response?.data?.detail || e.message));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadStatus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const triggerSend = async (recipients = null) => {
    setSending(true);
    try {
      const body = { force: true };
      if (recipients) body.recipients = recipients;
      const res = await fetchClient.post(`${API}/admin/daily-report/send-now`, body, { headers: getAuthHeaders() });
      toast.success(res.data.message || 'Queued.');
      // Wait a beat for the async send + DB write, then refresh
      setTimeout(loadStatus, 4000);
    } catch (e) {
      toast.error('Send failed: ' + (e.response?.data?.detail || e.message));
    } finally {
      setSending(false);
    }
  };

  if (loading && !status) {
    return <LoadingSpinner text="Loading daily briefing status…" />;
  }
  if (!status) return null;

  return (
    <div className="space-y-6" data-testid="daily-report-panel">
      {/* Config card */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">Daily Briefing Email</h3>
            <p className="text-sm text-slate-500">Auto-sent at <strong>{status.scheduled_at_ist}</strong> from <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">{status.from_address}</code></p>
          </div>
          <button
            onClick={loadStatus}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-sm font-medium"
            data-testid="daily-report-refresh"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        </div>

        <div className="mt-5 grid sm:grid-cols-2 gap-4">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Recipients</p>
            <ul className="space-y-1">
              {status.recipients.map(r => (
                <li key={r} className="flex items-center gap-2 text-sm text-slate-700">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  <code className="bg-slate-50 px-2 py-0.5 rounded">{r}</code>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Resend API key</p>
            {status.resend_api_key_configured ? (
              <div className="inline-flex items-center gap-2 text-sm text-emerald-700">
                <CheckCircle className="w-4 h-4" />
                Configured <code className="bg-emerald-50 px-2 py-0.5 rounded text-xs">{status.resend_api_key_preview}</code>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 text-sm text-rose-700">
                <X className="w-4 h-4" /> Not configured — emails will fail
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <Button
            onClick={() => triggerSend()}
            disabled={sending}
            className="bg-[#1E3A5F] hover:bg-[#152a47] text-white"
            data-testid="daily-report-send-all"
          >
            {sending ? 'Sending…' : 'Send Today\'s Report Now (all recipients)'}
          </Button>
          <div className="flex items-center gap-2">
            <Input
              value={customEmail}
              onChange={(e) => setCustomEmail(e.target.value)}
              placeholder="test@example.com"
              className="w-64"
              data-testid="daily-report-custom-email"
            />
            <Button
              variant="outline"
              disabled={sending || !customEmail.includes('@')}
              onClick={() => triggerSend([customEmail.trim()])}
              data-testid="daily-report-send-test"
            >
              Test send
            </Button>
          </div>
        </div>
      </div>

      {/* Recent sends */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <h3 className="text-lg font-bold text-slate-900 mb-1">Recent send attempts</h3>
        <p className="text-sm text-slate-500 mb-4">Last 60 attempts — including auto-scheduled runs and manual tests.</p>
        {status.recent_sends.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center bg-slate-50 rounded-lg">
            No send attempts recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500 uppercase tracking-wide">
                <tr className="border-b border-slate-200">
                  <th className="text-left py-2 pr-3">Sent at (UTC)</th>
                  <th className="text-left py-2 pr-3">Recipient</th>
                  <th className="text-left py-2 pr-3">Subject</th>
                  <th className="text-left py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {status.recent_sends.map((s, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-2 pr-3 text-slate-700 whitespace-nowrap">{(s.sent_at || '').replace('T', ' ').slice(0, 19)}</td>
                    <td className="py-2 pr-3"><code className="text-xs">{s.recipient}</code></td>
                    <td className="py-2 pr-3 text-slate-700">{s.subject}</td>
                    <td className="py-2">
                      {s.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 text-xs font-semibold">
                          <CheckCircle className="w-3.5 h-3.5" /> Sent
                        </span>
                      ) : (
                        <span className="text-rose-700 text-xs font-semibold" title={s.error || ''}>
                          Failed: {(s.error || '').slice(0, 60)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent receipt sends */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <h3 className="text-lg font-bold text-slate-900 mb-1">Recent payment receipt emails</h3>
        <p className="text-sm text-slate-500 mb-4">Last 60 receipts auto-sent to parents after a successful school payment. <strong>Failures here = parents not receiving receipts.</strong></p>
        {(!status.recent_receipt_sends || status.recent_receipt_sends.length === 0) ? (
          <div className="text-sm text-slate-500 py-8 text-center bg-slate-50 rounded-lg">
            No receipt emails recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500 uppercase tracking-wide">
                <tr className="border-b border-slate-200">
                  <th className="text-left py-2 pr-3">Sent at (UTC)</th>
                  <th className="text-left py-2 pr-3">Student → Email</th>
                  <th className="text-left py-2 pr-3">School / Amount</th>
                  <th className="text-left py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {status.recent_receipt_sends.map((s, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-2 pr-3 text-slate-700 whitespace-nowrap">{(s.sent_at || '').replace('T', ' ').slice(0, 19)}</td>
                    <td className="py-2 pr-3 text-slate-700">
                      <div className="font-medium">{s.student_name || '—'}</div>
                      <code className="text-xs text-slate-500">{s.recipient}</code>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      {s.school_name || '—'}{s.amount ? ` · ₹${s.amount}` : ''}
                    </td>
                    <td className="py-2">
                      {s.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 text-xs font-semibold">
                          <CheckCircle className="w-3.5 h-3.5" /> Sent
                        </span>
                      ) : (
                        <span className="text-rose-700 text-xs font-semibold" title={s.error || ''}>
                          Failed: {(s.error || '').slice(0, 80)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent locks */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <h3 className="text-lg font-bold text-slate-900 mb-1">Recent scheduler locks</h3>
        <p className="text-sm text-slate-500 mb-4">A lock is created every time the 8 PM IST cron actually fires. Missing dates → scheduler skipped that day (likely pod restart).</p>
        {status.recent_locks.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center bg-slate-50 rounded-lg">
            No scheduler runs recorded yet.
          </div>
        ) : (
          <ul className="grid sm:grid-cols-2 gap-2">
            {status.recent_locks.map(l => (
              <li key={l.date} className="text-sm flex items-center gap-2 bg-slate-50 rounded-lg px-3 py-2">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-mono">{l.date}</span>
                <span className="text-xs text-slate-400">@ {l.locked_at?.slice(11, 19)} UTC</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
