/**
 * AdminOrgChart — dedicated admin page hosting the OrgChartView.
 * Route: /admin/org-chart.
 *
 * Fetches active users from the `users` collection (`/api/users?active_only=true`),
 * excludes inactive/deactivated users, and allows admins to add new users directly
 * into the organisation chart.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import fetchClient from '@/utils/fetchClient';
import { ArrowLeft, RefreshCw, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import OrgChartView from './OrgChartView';
import LoadingSpinner from '../../components/common/LoadingSpinner';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const INACTIVE_STATUSES = new Set([
  'inactive', 'disabled', 'deactivated', 'archived', 'terminated', 'past',
]);

const DUMMY_EMAIL_DOMAINS = [
  '@test.com', '@example.com', '@example.org', '@dummy.com',
  '@fake.com', '@mailinator.com', '@temp.com',
];
const DUMMY_PREFIXES = [
  'test_', 'testuser', 'testonboard', 'shreytest',
  'dummy', 'fake_', 'sample_', 'demo_user', 'demo_',
];

const isDummyUser = (u) => {
  if (!u) return true;
  if (u.is_dummy === true || u.is_test === true) return true;
  const email = (u.email || '').trim().toLowerCase();
  const username = (u.username || '').trim().toLowerCase();
  const name = (u.name || u.full_name || '').trim().toLowerCase();

  if (DUMMY_EMAIL_DOMAINS.some((dom) => email.endsWith(dom))) return true;
  const local = email.includes('@') ? email.split('@')[0] : email;
  if (DUMMY_PREFIXES.some((p) => local.startsWith(p) || username.startsWith(p))) return true;
  if (['test_gp', 'test_hire', 'test_workflow', 'test_onboard', 'testuser', 'dummy'].some((k) => email.includes(k))) return true;
  if (
    ['test', 'test user', 'dummy', 'dummy user', 'sample user', 'fake user'].includes(name) ||
    ['test ', 'dummy ', 'fake ', 'sample '].some((p) => name.startsWith(p))
  ) {
    return true;
  }
  return false;
};

const isActiveUser = (u) => {
  if (!u) return false;
  if (u.is_active === false) return false;
  if (u.deactivated_at) return false;
  const st = (u.status || '').toString().trim().toLowerCase();
  if (st && INACTIVE_STATUSES.has(st)) return false;
  return true;
};

const normalizeUser = (u) => ({
  ...u,
  id: u.id || u._id,
  name: u.name || u.full_name || u.username || u.email || 'Unnamed',
  reports_to: u.reports_to || u.manager_id || u.reporting_manager_id || null,
});

const INITIAL_NEW_USER = {
  name: '',
  email: '',
  username: '',
  password: '',
  phone: '',
  city: '',
  role_id: '',
  reports_to: '',
};

export default function AdminOrgChart() {
  const navigate = useNavigate();
  const { user: currentUser, getAuthHeaders } = useAuth();
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'super_admin';

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Add User modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newUserForm, setNewUserForm] = useState(INITIAL_NEW_USER);
  const [savingUser, setSavingUser] = useState(false);

  const loadOrgData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const [uRes, rRes] = await Promise.all([
        fetchClient
          .get(`${API}/users`, {
            headers: getAuthHeaders(),
            params: { active_only: true, exclude_dummy: true },
            skipCache: true,
          })
          .catch(() => ({ data: [] })),
        fetchClient
          .get(`${API}/roles`, {
            headers: getAuthHeaders(),
            skipCache: isRefresh,
          })
          .catch(() => ({ data: [] })),
      ]);

      const rawUsers = Array.isArray(uRes.data)
        ? uRes.data
        : (uRes.data?.users || []);
      const activeUsers = rawUsers
        .filter((u) => isActiveUser(u) && !isDummyUser(u))
        .map(normalizeUser)
        .filter((u) => Boolean(u.id));

      setUsers(activeUsers);
      setRoles(Array.isArray(rRes.data) ? rRes.data : (rRes.data?.roles || []));
    } catch (err) {
      console.error('Failed to load organisation chart:', err);
      toast.error('Failed to load organisation chart');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    loadOrgData(false);
  }, [loadOrgData]);

  const handleAddUserSubmit = async (e) => {
    e.preventDefault();
    if (!newUserForm.name.trim() || !newUserForm.email.trim() || !newUserForm.username.trim() || !newUserForm.password.trim()) {
      toast.error('Name, email, username, and password are required');
      return;
    }
    setSavingUser(true);
    try {
      await fetchClient.post(
        `${API}/users`,
        {
          name: newUserForm.name.trim(),
          email: newUserForm.email.trim(),
          username: newUserForm.username.trim(),
          password: newUserForm.password,
          phone: newUserForm.phone.trim() || undefined,
          city: newUserForm.city.trim() || undefined,
          role_id: newUserForm.role_id || undefined,
          reports_to: newUserForm.reports_to || undefined,
        },
        { headers: getAuthHeaders() },
      );
      toast.success('New user added to the organisation chart');
      setShowAddModal(false);
      setNewUserForm(INITIAL_NEW_USER);
      await loadOrgData(true);
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to add user');
    } finally {
      setSavingUser(false);
    }
  };

  return (
    <AdminLayout title="Organisation Chart">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() => navigate('/admin/users')}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#1E3A5F] hover:text-[#DC2626]"
            data-testid="org-back-to-users"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Users &amp; Roles
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadOrgData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              data-testid="org-refresh-btn"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white transition"
                data-testid="org-add-user-btn"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add User to Chart
              </button>
            )}
          </div>
        </div>

        <div>
          <h2 className="text-2xl font-black text-[#0A1F44]">Organisation Chart</h2>
          <p className="text-sm text-slate-500 mt-1">
            Active team hierarchy from the <code>users</code> collection derived from each user's <code>Reports to</code> field. Inactive users are automatically hidden.
          </p>
        </div>

        {loading ? (
          <div className="p-8 border border-slate-200 rounded-2xl bg-white">
            <LoadingSpinner text="Loading organisation tree…" />
          </div>
        ) : (
          <OrgChartView users={users} roles={roles} />
        )}
      </div>

      {/* Add User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-[#0A1F44]">Add New User to Organisation Chart</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddUserSubmit} className="p-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={newUserForm.name}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="e.g. Priya Sharma"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    value={newUserForm.username}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, username: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="e.g. priyasharma"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={newUserForm.email}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="priya@oll.co"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password *</label>
                  <input
                    type="password"
                    required
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, password: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="Temporary password"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={newUserForm.phone}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="+91 9876543210"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={newUserForm.city}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, city: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                    placeholder="Mumbai"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={newUserForm.role_id}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, role_id: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                  >
                    <option value="">Select role…</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Reports To</label>
                  <select
                    value={newUserForm.reports_to}
                    onChange={(e) => setNewUserForm((p) => ({ ...p, reports_to: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#DC2626]/30"
                  >
                    <option value="">None (Top-level root)</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 text-xs font-bold rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white disabled:opacity-50"
                >
                  {savingUser ? 'Adding…' : 'Add to Chart'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
