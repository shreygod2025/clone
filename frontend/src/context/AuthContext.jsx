import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import fetchClient from '@/utils/fetchClient';
import { clearCache } from '../utils/apiCache';

const AuthContext = createContext(null);

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || (process.env.NODE_ENV === 'production' ? 'https://api.oll.co' : '');
const API = `${BACKEND_URL}/api`;

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const verifyAttempted = useRef(false);

  const verifyToken = useCallback(async (token) => {
    // Prevent multiple verification attempts
    if (verifyAttempted.current) return;
    verifyAttempted.current = true;
    
    try {
      const response = await fetchClient.get(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000 // 10 second timeout
      });
      setUser(response.data);
      setIsAuthenticated(true);
    } catch (error) {
      console.error('Token verification failed:', error?.response?.status, error?.message);
      
      // Only remove token on explicit auth failures (401, 403)
      // Don't log out on network errors or server errors
      if (error?.response?.status === 401 || error?.response?.status === 403) {
        localStorage.removeItem('oll_token');
        localStorage.removeItem('oll_user');
        setUser(null);
        setIsAuthenticated(false);
      } else {
        // For network errors or server issues, keep the token but mark as not authenticated
        // This prevents logout loops on temporary network issues
        console.warn('Auth check failed due to network/server issue, keeping token');
        // Try to use cached user data if available
        const cachedUser = localStorage.getItem('oll_user');
        if (cachedUser) {
          try {
            setUser(JSON.parse(cachedUser));
            setIsAuthenticated(true);
          } catch (e) {
            setUser(null);
            setIsAuthenticated(false);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('oll_token');
    if (token) {
      verifyToken(token);
    } else {
      setLoading(false);
    }
  }, [verifyToken]);

  // Re-fetch permissions when the tab regains focus so a role assignment
  // (or permission change) made by an admin becomes visible to the user
  // without them having to log out and back in. Cheap: a single /auth/me
  // call debounced by the browser's visibility change event.
  //
  // IMPORTANT: only call `setUser` when the payload actually DIFFERS from the
  // current user. Otherwise every tab-switch would spawn a new user object
  // reference → cascade re-render → any downstream form / modal / editor
  // (e.g. TaskCreateModal, Support Ticket reply, Bulk Task Adder) would lose
  // its half-typed text because parents receiving derived-from-user state
  // remount their children.
  useEffect(() => {
    let vizHandler; // keep reference so we can cleanly detach
    const onFocus = async () => {
      const token = localStorage.getItem('oll_token');
      if (!token) return;
      try {
        const r = await fetchClient.get(`${API}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 10000,
        });
        const fresh = r.data;
        setUser((prev) => {
          // Stable-stringify skipping the always-changing `updated_at` field
          const stable = (o) => JSON.stringify(o, Object.keys(o || {}).filter(k => k !== 'updated_at').sort());
          if (prev && stable(prev) === stable(fresh)) return prev; // no-op re-render
          localStorage.setItem('oll_user', JSON.stringify(fresh));
          return fresh;
        });
        setIsAuthenticated(true);
      } catch (err) {
        if (err?.response?.status === 401 || err?.response?.status === 403) {
          localStorage.removeItem('oll_token');
          localStorage.removeItem('oll_user');
          setUser(null);
          setIsAuthenticated(false);
        }
        /* keep old session on transient network/5xx errors */
      }
    };
    vizHandler = () => { if (document.visibilityState === 'visible') onFocus(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', vizHandler);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', vizHandler);
    };
  }, []);

  const login = async (email, password) => {
    const response = await fetchClient.post(`${API}/auth/login`, { email, password });
    const { access_token, user: userData } = response.data;
    localStorage.setItem('oll_token', access_token);
    clearCache(); // Fresh cache for newly authenticated session
    // Fetch enriched profile (adds is_manager, etc.) — falls back to login payload if it fails
    let fullUser = userData;
    try {
      const meRes = await fetchClient.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${access_token}` } });
      fullUser = meRes.data;
    } catch (meErr) {
      if (meErr?.response?.status === 401 || meErr?.response?.status === 403) {
        localStorage.removeItem('oll_token');
        localStorage.removeItem('oll_user');
        throw meErr;
      }
      /* fall back to login payload on transient error */
    }
    localStorage.setItem('oll_user', JSON.stringify(fullUser));
    setUser(fullUser);
    setIsAuthenticated(true);
    verifyAttempted.current = false; // Reset for future verifications
    return fullUser;
  };

  const register = async (email, password, name) => {
    const response = await fetchClient.post(`${API}/auth/register`, { email, password, name });
    const { access_token, user: userData } = response.data;
    localStorage.setItem('oll_token', access_token);
    localStorage.setItem('oll_user', JSON.stringify(userData)); // Cache user data
    setUser(userData);
    setIsAuthenticated(true);
    return userData;
  };

  const logout = useCallback(() => {
    localStorage.removeItem('oll_token');
    localStorage.removeItem('oll_user');
    clearCache();
    setUser(null);
    setIsAuthenticated(false);
    verifyAttempted.current = false;
  }, []);

  const getAuthHeaders = useCallback(() => {
    const token = localStorage.getItem('oll_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const contextValue = useMemo(() => ({
    user,
    loading,
    isAuthenticated,
    login,
    register,
    logout,
    getAuthHeaders,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [user, loading, isAuthenticated, logout, getAuthHeaders]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
