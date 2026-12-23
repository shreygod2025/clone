import { createContext, useContext, useState, useCallback, useRef } from 'react';
import { useAuth } from './AuthContext';
import { getCachedData, setCachedData, invalidateCache } from '../utils/apiCache';

export const FranchiseCRMContext = createContext(null);

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || (process.env.NODE_ENV === 'production' ? 'https://api.oll.co' : '');
const API_BASE = `${BACKEND_URL}/api/franchise-crm`;
const LEADS_CACHE_TTL_MS = 60 * 1000;      // 60 seconds
const ASSIGNEES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Build a URL with query parameters, omitting undefined / null / empty values.
 */
function buildUrlWithParams(path, params = {}) {
  const url = `${API_BASE}${path}`;
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  });
  const qs = searchParams.toString();
  return qs ? `${url}?${qs}` : url;
}

/**
 * Extract a human-readable error message from a FastAPI error payload.
 */
function extractErrorMessage(data, fallback) {
  if (!data) return fallback;
  const detail = data.detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => `${d.loc ? `${d.loc.slice(-1)[0]}: ` : ''}${d.msg}`)
      .join(', ');
  }
  if (typeof detail === 'string' && detail.trim()) {
    return detail;
  }
  if (typeof data.message === 'string' && data.message.trim()) {
    return data.message;
  }
  return fallback;
}

export const FranchiseCRMProvider = ({ children }) => {
  const { getAuthHeaders } = useAuth();

  // Leads state
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [totalLeads, setTotalLeads] = useState(0);
  const [totalAllLeads, setTotalAllLeads] = useState(0);
  const [statusCounts, setStatusCounts] = useState({});
  const [stageCounts, setStageCounts] = useState({});
  const [error, setError] = useState(null);

  // Assignees state
  const [assignees, setAssignees] = useState([]);
  const [loadingAssignees, setLoadingAssignees] = useState(false);

  // Tracksheet state
  const [tracksheetData, setTracksheetData] = useState(null);
  const [tracksheetLoading, setTracksheetLoading] = useState(false);

  // Calendar events state
  const [calendarEvents, setCalendarEvents] = useState([]);
  const [calendarLoading, setCalendarLoading] = useState(false);

  // AbortController ref to cancel stale in-flight lead requests
  const leadsAbortRef = useRef(null);

  /**
   * Core native fetch wrapper for Franchise CRM endpoints.
   */
  const crmFetch = useCallback(
    async (path, { method = 'GET', params, body, responseType = 'json', signal } = {}) => {
      const url = buildUrlWithParams(path, params);
      const authHeaders = getAuthHeaders ? getAuthHeaders() : {};
      const headers = { ...authHeaders };

      let requestBody;
      if (body !== undefined && body !== null) {
        if (body instanceof FormData) {
          requestBody = body;
          // Do not set Content-Type for FormData so the browser sets the multipart boundary
          delete headers['Content-Type'];
        } else {
          headers['Content-Type'] = 'application/json';
          requestBody = JSON.stringify(body);
        }
      }

      const response = await fetch(url, {
        method,
        headers,
        body: requestBody,
        signal,
      });

      if (!response.ok) {
        let errorData = null;
        try {
          errorData = await response.json();
        } catch {
          try {
            const text = await response.text();
            errorData = text ? { detail: text } : null;
          } catch {
            errorData = null;
          }
        }
        const message = extractErrorMessage(
          errorData,
          `Request failed with status ${response.status}`
        );
        const err = new Error(message);
        err.status = response.status;
        err.data = errorData;
        throw err;
      }

      if (response.status === 204) return null;
      if (responseType === 'blob') return response.blob();
      if (responseType === 'text') return response.text();
      return response.json();
    },
    [getAuthHeaders]
  );

  // ── Queries ──────────────────────────────────────────────────────────

  const fetchLeads = useCallback(
    async ({ search, stage, assignee, city, offering, dateFrom, dateTo, limit = 500, page, force = false, forceSync = false } = {}) => {
      const params = {
        search: search || undefined,
        status: stage && stage !== 'all' ? stage : undefined,
        assigned_to: assignee && assignee !== 'all' ? assignee : undefined,
        city: city && city !== 'all' ? city : undefined,
        offering: offering && offering !== 'all' ? offering : undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page: page || undefined,
        limit,
        force_sync: forceSync ? true : undefined,
      };

      const applyResponse = (payload) => {
        const sc = payload?.status_counts || {};
        const fallbackAll = Object.values(sc).reduce((s, n) => s + Number(n || 0), 0);
        setLeads(payload?.leads || []);
        setTotalLeads(payload?.total || 0);
        setTotalAllLeads(payload?.total_all ?? fallbackAll);
        setStatusCounts(sc);
        setStageCounts(payload?.stage_counts || {});
      };

      // Serve immediately from in-memory cache when fresh (0ms latency)
      if (!force && !forceSync) {
        const cached = getCachedData('/franchise-crm/leads', params);
        if (cached) {
          applyResponse(cached);
          setLoading(false);
          return cached;
        }
      }

      // Cancel any previous in-flight leads request so rapid filter switches don't pile up
      if (leadsAbortRef.current) {
        leadsAbortRef.current.abort();
      }
      const controller = new AbortController();
      leadsAbortRef.current = controller;

      setLoading(true);
      setError(null);
      try {
        const data = await crmFetch('/leads', {
          method: 'GET',
          params,
          signal: controller.signal,
        });
        applyResponse(data);
        setCachedData('/franchise-crm/leads', data, LEADS_CACHE_TTL_MS, params);
        return data;
      } catch (err) {
        if (err?.name === 'AbortError') return null;
        setError(err.message || 'Failed to load franchise leads');
        throw err;
      } finally {
        if (leadsAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [crmFetch]
  );

  const fetchAssignees = useCallback(async ({ force = false } = {}) => {
    if (!force) {
      const cached = getCachedData('/franchise-crm/assignees');
      if (cached) {
        setAssignees(cached);
        return cached;
      }
    }
    setLoadingAssignees(true);
    try {
      const data = await crmFetch('/assignees', { method: 'GET' });
      const list = data?.assignees || [];
      setAssignees(list);
      setCachedData('/franchise-crm/assignees', list, ASSIGNEES_CACHE_TTL_MS);
      return list;
    } finally {
      setLoadingAssignees(false);
    }
  }, [crmFetch]);

  const fetchTracksheet = useCallback(
    async ({ dateFrom, dateTo, allTime = false, userId, force = false } = {}) => {
      const params = {
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        all_time: allTime ? true : undefined,
        user_id: userId && userId !== 'all' ? userId : undefined,
      };
      const cached = !force ? getCachedData('/franchise-crm/reports', params) : null;
      if (cached) {
        setTracksheetData(cached);
        return cached;
      }
      setTracksheetLoading(true);
      try {
        const data = await crmFetch('/reports', {
          method: 'GET',
          params,
        });
        setTracksheetData(data);
        setCachedData('/franchise-crm/reports', data, LEADS_CACHE_TTL_MS, params);
        return data;
      } finally {
        setTracksheetLoading(false);
      }
    },
    [crmFetch]
  );

  const fetchCalendarEvents = useCallback(
    async ({ assignedTo, includeClosed = false, force = false } = {}) => {
      const params = {
        assigned_to: assignedTo && assignedTo !== 'all' ? assignedTo : undefined,
        include_closed: includeClosed ? true : undefined,
      };
      const cached = !force ? getCachedData('/franchise-crm/calendar', params) : null;
      if (cached) {
        const cachedEvs = cached?.events || cached || [];
        setCalendarEvents(cachedEvs);
        return cachedEvs;
      }
      setCalendarLoading(true);
      try {
        const data = await crmFetch('/calendar', {
          method: 'GET',
          params,
        });
        const evs = data?.events || [];
        setCalendarEvents(evs);
        setCachedData('/franchise-crm/calendar', evs, LEADS_CACHE_TTL_MS, params);
        return evs;
      } finally {
        setCalendarLoading(false);
      }
    },
    [crmFetch]
  );

  const downloadSampleTemplate = useCallback(async () => {
    return crmFetch('/sample-template.xlsx', {
      method: 'GET',
      responseType: 'blob',
    });
  }, [crmFetch]);

  // ── Mutations ────────────────────────────────────────────────────────

  const createLead = useCallback(
    async (payload) => {
      const data = await crmFetch('/leads', { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const updateLead = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}`, { method: 'PUT', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const deleteLead = useCallback(
    async (leadId) => {
      const data = await crmFetch(`/leads/${leadId}`, { method: 'DELETE' });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const assignLead = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/assign`, { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const bulkAssignLeads = useCallback(
    async (payload) => {
      const data = await crmFetch('/leads/bulk-assign', { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const logDemo = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/log-demo`, { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const scheduleDemo = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/schedule-demo`, {
        method: 'POST',
        body: payload,
      });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const scheduleFollowup = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/schedule-followup`, {
        method: 'POST',
        body: payload,
      });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const createTicket = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/ticket`, { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const addComment = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/comments`, { method: 'POST', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const updateLeadStatus = useCallback(
    async (leadId, payload) => {
      const data = await crmFetch(`/leads/${leadId}/status`, { method: 'PATCH', body: payload });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  const importExcelLeads = useCallback(
    async (formData) => {
      const data = await crmFetch('/import-excel', { method: 'POST', body: formData });
      invalidateCache('franchise-crm');
      return data;
    },
    [crmFetch]
  );

  return (
    <FranchiseCRMContext.Provider
      value={{
        // State
        leads,
        loading,
        totalLeads,
        totalAllLeads,
        statusCounts,
        stageCounts,
        error,
        assignees,
        loadingAssignees,
        tracksheetData,
        tracksheetLoading,
        reportsData: tracksheetData,
        reportsLoading: tracksheetLoading,
        calendarEvents,
        calendarLoading,

        // Queries
        fetchLeads,
        fetchAssignees,
        fetchTracksheet,
        fetchReports: fetchTracksheet,
        fetchCalendarEvents,
        downloadSampleTemplate,

        // Mutations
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
      }}
    >
      {children}
    </FranchiseCRMContext.Provider>
  );
};

export const useFranchiseCRM = () => {
  const context = useContext(FranchiseCRMContext);
  if (!context) {
    throw new Error('useFranchiseCRM must be used within a FranchiseCRMProvider');
  }
  return context;
};

export default FranchiseCRMContext;
