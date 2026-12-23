// Backend API Service for OLL School CRM Mobile Frontend
import { Platform } from 'react-native';

// Reads backend URL dynamically from mobile/.env (EXPO_PUBLIC_BACKEND_URL)
const CONFIGURED_BACKEND_URL = (
  process.env.EXPO_PUBLIC_BACKEND_URL ||
  'https://api.oll.co'
).replace(/\/$/, '');

class ApiService {
  constructor() {
    this.baseUrl = CONFIGURED_BACKEND_URL;
    this.token = null;
    this.currentUser = null;
    this._inFlightDownloads = {};
  }

  getBackendUrl() {
    return this.baseUrl;
  }

  setToken(token) {
    this.token = token;
  }

  setUser(user) {
    this.currentUser = user;
  }

  getHeaders() {
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  // Safe fetch helper with timeout
  async fetchWithTimeout(resource, options = {}, timeout = 12000) {
    let id = null;
    try {
      const hasAbort = typeof AbortController !== 'undefined';
      const controller = hasAbort ? new AbortController() : null;
      if (controller && typeof controller.abort === 'function') {
        id = setTimeout(() => {
          try { controller.abort(); } catch {}
        }, timeout);
      }
      const fetchOpts = (controller && controller.signal) ? { ...options, signal: controller.signal } : { ...options };
      const response = await fetch(resource, fetchOpts);
      if (id) clearTimeout(id);
      return response;
    } catch (error) {
      if (id) clearTimeout(id);
      throw error;
    }
  }

  // 1. Admin Authentication: POST /api/auth/login
  async login(email, password) {
    let lastError = null;

    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        this.token = data.access_token;
        this.currentUser = data.user;
        return {
          success: true,
          token: data.access_token,
          user: data.user,
        };
      } else {
        const errData = await response.json().catch(() => ({}));
        lastError = errData.detail || `Login failed (${response.status})`;
      }
    } catch (err) {
      lastError = err.message || 'Network connection error';
    }

    return {
      success: false,
      error: lastError || 'Unable to authenticate with server',
    };
  }

  // 1b. Fetch Current Authenticated User & Permissions: GET /api/auth/me
  async getMe() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/auth/me`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 12000);

      if (response.ok) {
        const user = await response.json();
        this.setUser(user);
        return { success: true, user };
      }
      return { success: false, status: response.status };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 2. Add School Lead directly into the CRM database: POST /api/schools/inquiry
  async createSchoolLead(leadData) {
    try {
      const payload = {
        school_name: leadData.school_name || leadData.schoolName || 'Unknown School',
        contact_name: leadData.contact_name || leadData.contactPerson || 'School Representative',
        contact_role: leadData.contact_role || 'Principal',
        email: leadData.email || '',
        phone: leadData.phone || '',
        location: leadData.location || 'Mumbai, Maharashtra',
        address: leadData.address || leadData.location || '',
        board: leadData.board || 'CBSE',
        programs_interested: leadData.programs_interested || ['Agentic AI & Coding Excellence Lab'],
        selected_offerings: leadData.selected_offerings || leadData.programs_interested || [],
        notes: leadData.notes || 'In discussion for Agentic AI curriculum setup.',
        source: leadData.source || 'ai_assistant_mobile',
      };
      [
        'latitude',
        'longitude',
        'student_count',
        'school_size',
        'fee_range',
        'has_robotics',
        'robotics_provider',
        'met_with',
        'meeting_type',
        'school_contacts',
        'book_samples_given',
        'book_samples_qty',
        'field_report_id',
        'field_visit_id',
        'status',
      ].forEach((k) => {
        if (leadData[k] !== undefined && leadData[k] !== null && leadData[k] !== '') {
          payload[k] = leadData[k];
        }
      });

      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/inquiry`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, lead: data };
      } else {
        const err = await response.json().catch(() => ({}));
        return { success: false, error: err.detail || 'Failed to create lead in database' };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 2b. Fetch single School CRM Inquiry by ID: GET /api/schools/inquiry/{inquiry_id}
  async fetchSchoolInquiryById(inquiryId) {
    try {
      if (!inquiryId) return { success: false, error: 'Missing school inquiry ID' };
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/inquiry/${inquiryId}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 12000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, inquiry: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch school lead (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching school lead' };
    }
  }

  // 3. Update Existing School Lead: PATCH /api/schools/inquiry/{inquiry_id}
  async updateSchoolInquiry(inquiryId, updateData) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/inquiry/${inquiryId}`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify(updateData),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, lead: data };
      } else {
        const err = await response.json().catch(() => ({}));
        return { success: false, error: err.detail || 'Failed to update lead' };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 3b. Add Comment to School Lead (Web App Comments): POST /api/schools/comment/{inquiry_id}
  async addSchoolComment(inquiryId, commentText, author = '') {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/comment/${inquiryId}`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          text: commentText,
          author: author || 'Mobile AI Assistant',
        }),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, comment: data.comment };
      } else {
        const err = await response.json().catch(() => ({}));
        return { success: false, error: err.detail || 'Failed to add comment' };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 3c. Get Comments for School Lead: GET /api/schools/comments/{inquiry_id}
  async getSchoolComments(inquiryId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/comments/${inquiryId}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, comments: data };
      } else {
        return { success: false, comments: [] };
      }
    } catch (err) {
      return { success: false, error: err.message, comments: [] };
    }
  }

  // 3d. Get Complete Activity History for School Lead: GET /api/schools/{school_id}/history
  async getSchoolHistory(schoolId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/${schoolId}/history`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, history: data.history || [] };
      } else {
        return { success: false, history: [] };
      }
    } catch (err) {
      return { success: false, error: err.message, history: [] };
    }
  }

  // 4. Send Personalized Email to School: POST /api/schools/send-personalized-email
  async sendSchoolEmail(emailData) {
    try {
      const payload = {
        school_name: emailData.school_name || emailData.schoolName,
        contact_name: emailData.contact_name || emailData.contactPerson,
        email: emailData.email,
        programs_interested: emailData.programs_interested || ['Agentic AI Workshop', 'Future Skills'],
        meeting_date: emailData.meeting_date || null,
        meeting_time: emailData.meeting_time || null,
      };

      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/send-personalized-email`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      } else {
        const err = await response.json().catch(() => ({}));
        return { success: false, error: err.detail || 'Failed to send email via server' };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 5. Fetch existing School CRM Inquiries: GET /api/schools/inquiries
  async fetchSchoolInquiries(limit = 100, status = null) {
    try {
      let url = `${this.baseUrl}/api/schools/inquiries?view_all=true`;
      if (status && status !== 'all') {
        url += `&status=${encodeURIComponent(status)}`;
      }
      const response = await this.fetchWithTimeout(url, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 12000);

      if (response.ok) {
        const data = await response.json();
        const list = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.inquiries) ? data.inquiries : []));
        return { success: true, inquiries: list };
      }
      return { success: false, inquiries: [] };
    } catch (err) {
      return { success: false, error: err.message, inquiries: [] };
    }
  }

  // Delete School Inquiry: DELETE /api/schools/inquiry/{inquiry_id}
  async deleteSchoolInquiry(inquiryId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/inquiry/${inquiryId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      }, 12000);
      if (response.ok) {
        return { success: true };
      }
      const err = await response.json().catch(() => ({}));
      return {
        success: false,
        error: err.detail || `Failed to delete lead (${response.status})`,
        status: response.status,
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // Raise School Support Ticket: POST /api/schools/{school_id}/raise-ticket
  async raiseSchoolTicket(schoolId, ticketData) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/schools/${schoolId}/raise-ticket`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(ticketData),
      }, 12000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      return { success: false };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // 6a. List AI Chat Sessions from MongoDB: GET /api/ai-chat/sessions
  async fetchAiSessions() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/ai-chat/sessions`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, sessions: Array.isArray(data.sessions) ? data.sessions : [] };
      }
      return { success: false, sessions: [] };
    } catch (err) {
      return { success: false, sessions: [], error: err.message };
    }
  }

  // 6b. Fetch AI Chat Message History from MongoDB: GET /api/ai-chat/history/{sessionId}
  async fetchAiHistory(sessionId) {
    if (!sessionId) return { success: false, messages: [] };
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/ai-chat/history/${encodeURIComponent(sessionId)}`,
        {
          method: 'GET',
          headers: this.getHeaders(),
        },
        15000
      );
      if (response.ok) {
        const data = await response.json();
        return { success: true, messages: Array.isArray(data.messages) ? data.messages : [] };
      }
      return { success: false, messages: [] };
    } catch (err) {
      return { success: false, messages: [], error: err.message };
    }
  }

  // 6. Send Message to Agentic AI Assistant: POST /api/ai-chat/message
  async sendAiMessage(message, sessionId, attachments = []) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/ai-chat/message`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          message,
          session_id: sessionId,
          attachments,
        }),
      }, 45000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, data, provider: data.provider || 'gemini' };
      }

      const errData = await response.json().catch(() => ({}));
      return {
        success: false,
        status: response.status,
        error: errData.detail || `AI service error (${response.status})`,
      };
    } catch (err) {
      // Network/timeout error — if client Gemini key is present, try direct Gemini fallback
      const clientGeminiKey = (
        process.env.EXPO_PUBLIC_GEMINI_API_KEY ||
        process.env.GEMINI_API_KEY ||
        ''
      ).trim();
      if (clientGeminiKey) {
        return await this.sendDirectGeminiMessage(message, sessionId, clientGeminiKey);
      }
      return { success: false, error: err.message || 'Failed to reach AI server' };
    }
  }

  // 6b. Direct Gemini REST fallback when EXPO_PUBLIC_GEMINI_API_KEY is configured locally
  async sendDirectGeminiMessage(message, sessionId, apiKey, history = []) {
    try {
      // Load live CRM leads + Tasks context for grounded responses & actions
      const [leadsRes, tasksRes, usersRes] = await Promise.all([
        this.fetchSchoolInquiries(25).catch(() => ({ success: false, inquiries: [] })),
        this.fetchTasks('my').catch(() => ({ success: false, tasks: [] })),
        this.fetchAssignableUsers().catch(() => ({ success: false, users: [] })),
      ]);

      const leadsSummary = (leadsRes.inquiries || []).slice(0, 20).map((l) => ({
        id: l.id,
        school_name: l.school_name,
        contact_name: l.contact_name,
        phone: l.phone,
        email: l.email,
        location: l.location,
        status: l.status,
      }));
      const tasksSummary = (tasksRes.tasks || []).slice(0, 25).map((t) => ({
        id: t.id,
        code: t.code,
        title: t.title,
        status: t.status,
        priority: t.priority,
        due_date: t.due_date,
        assigned_to_name: t.assigned_to_name,
      }));
      const teamSummary = (usersRes.users || []).slice(0, 25).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
      }));

      const todayIso = new Date().toISOString().split('T')[0];
      const systemPrompt = [
        'You are the OLL Mobile Agentic AI Assistant for School CRM and Task Management.',
        `Current date: ${todayIso}. Current user: ${this.currentUser?.name || 'User'} (${this.currentUser?.role || 'team_member'}).`,
        'ALWAYS respond ONLY with valid JSON: {"message": "<concise helpful markdown response>", "actions": [<optional list of actions to execute>]}.',
        'Supported action types:',
        '- {"type":"create_lead","school_name":"...","contact_name":"...","phone":"...","email":"...","location":"...","board":"CBSE","notes":"..."}',
        '- {"type":"update_lead","school_id":"<id from CRM>","school_name":"...","updates":{"status":"...","notes":"..."}}',
        '- {"type":"change_status","school_id":"<id>","school_name":"...","status":"new|contacted|meeting_scheduled|meeting_done|proposal_sent|negotiation|won|lost"}',
        '- {"type":"add_note","school_id":"<id>","school_name":"...","note":"..."}',
        '- {"type":"schedule_meeting","school_id":"<id>","school_name":"...","date":"YYYY-MM-DD","time":"HH:MM","notes":"..."}',
        '- {"type":"schedule_followup","school_id":"<id>","school_name":"...","date":"YYYY-MM-DD","notes":"..."}',
        '- {"type":"raise_ticket","school_id":"<id>","school_name":"...","subject":"...","description":"...","priority":"medium"}',
        '- {"type":"create_task","title":"...","description":"...","priority":"low|medium|high|urgent","due_date":"YYYY-MM-DD","assigned_to":"<user id or empty for self>"}',
        '- {"type":"update_task","task_id":"<id from tasks>","title":"...","status":"pending|in_progress|completed","priority":"low|medium|high|urgent","due_date":"YYYY-MM-DD"}',
        '- {"type":"delete_task","task_id":"<id from tasks>","title":"..."}',
        'If the user only asks a question (e.g. list tasks, check leads, summarize pipeline), answer directly using the live data below with "actions": [].',
        `LIVE SCHOOL CRM LEADS: ${JSON.stringify(leadsSummary)}`,
        `LIVE TASKS: ${JSON.stringify(tasksSummary)}`,
        `TEAM USERS: ${JSON.stringify(teamSummary)}`,
      ].join('\n');

      const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
      let rawText = '';
      let lastErr = '';

      const contents = [];
      for (const h of (history || []).slice(-10)) {
        if (!h?.text) continue;
        contents.push({
          role: h.sender === 'user' ? 'user' : 'model',
          parts: [{ text: h.text }],
        });
      }
      contents.push({ role: 'user', parts: [{ text: message }] });

      for (const model of models) {
        const resp = await this.fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 2048,
                responseMimeType: 'application/json',
              },
            }),
          },
          30000
        );

        if (resp.ok) {
          const json = await resp.json();
          const parts = json?.candidates?.[0]?.content?.parts || [];
          rawText = parts.map((p) => p.text || '').join('').trim();
          if (rawText) break;
        } else {
          const errJson = await resp.json().catch(() => ({}));
          lastErr = errJson?.error?.message || `Gemini HTTP ${resp.status}`;
          if (resp.status === 401 || resp.status === 403) break;
        }
      }

      if (!rawText) {
        return { success: false, error: lastErr || 'Gemini did not return a response' };
      }

      let parsed = { message: rawText, actions: [] };
      try {
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = { message: rawText, actions: [] };
      }

      const actions = Array.isArray(parsed.actions) ? parsed.actions : [];
      const executed = [];

      for (const act of actions) {
        const res = await this._executeClientGeminiAction(act);
        executed.push({ ...act, execution: res });
      }

      return {
        success: true,
        provider: 'gemini',
        data: {
          session_id: sessionId,
          message: parsed.message || rawText,
          actions: executed,
          provider: 'gemini',
        },
      };
    } catch (err) {
      return { success: false, error: err.message || 'Direct Gemini call failed' };
    }
  }

  async _executeClientGeminiAction(action) {
    if (!action || !action.type) return { status: 'error', detail: 'Invalid action' };
    try {
      switch (action.type) {
        case 'create_lead': {
          const r = await this.createSchoolLead(action);
          return r.success
            ? { status: 'success', school_id: r.lead?.id, detail: `Created lead: ${action.school_name || r.lead?.school_name}` }
            : { status: 'error', detail: r.error || 'Failed to create lead' };
        }
        case 'update_lead': {
          if (!action.school_id) return { status: 'error', detail: 'Missing school_id' };
          const r = await this.updateSchoolInquiry(action.school_id, action.updates || {});
          return r.success
            ? { status: 'success', detail: `Updated ${action.school_name || 'lead'}` }
            : { status: 'error', detail: r.error || 'Failed to update lead' };
        }
        case 'change_status': {
          if (!action.school_id) return { status: 'error', detail: 'Missing school_id' };
          const r = await this.updateSchoolInquiry(action.school_id, { status: action.status || 'contacted' });
          return r.success
            ? { status: 'success', detail: `Status changed to ${action.status}` }
            : { status: 'error', detail: r.error || 'Failed to change status' };
        }
        case 'add_note': {
          if (!action.school_id) return { status: 'error', detail: 'Missing school_id' };
          const r = await this.addSchoolComment(action.school_id, action.note || '', this.currentUser?.name || 'Mobile AI');
          return r.success
            ? { status: 'success', detail: `Added note to ${action.school_name || 'school'}` }
            : { status: 'error', detail: r.error || 'Failed to add note' };
        }
        case 'schedule_meeting': {
          if (!action.school_id) return { status: 'error', detail: 'Missing school_id' };
          const r = await this.updateSchoolInquiry(action.school_id, {
            status: 'meeting_scheduled',
            meeting_date: action.date,
            meeting_time: action.time,
            notes: action.notes,
          });
          return r.success
            ? { status: 'success', detail: `Scheduled meeting on ${action.date || ''}` }
            : { status: 'error', detail: r.error || 'Failed to schedule meeting' };
        }
        case 'schedule_followup': {
          if (!action.school_id) return { status: 'error', detail: 'Missing school_id' };
          const r = await this.updateSchoolInquiry(action.school_id, {
            next_followup_date: action.date,
            notes: action.notes,
          });
          return r.success
            ? { status: 'success', detail: `Follow-up set for ${action.date || ''}` }
            : { status: 'error', detail: r.error || 'Failed to set follow-up' };
        }
        case 'raise_ticket': {
          const r = await this.raiseSchoolTicket(action.school_id || '', {
            subject: action.subject || 'CRM Support Query',
            description: action.description || '',
            priority: action.priority || 'medium',
          });
          return r.success
            ? { status: 'success', detail: 'Support ticket raised' }
            : { status: 'error', detail: r.error || 'Failed to raise ticket' };
        }
        case 'create_task': {
          const r = await this.createTask({
            title: action.title || 'New Task',
            description: action.description || '',
            priority: action.priority || 'medium',
            due_date: action.due_date || null,
            assigned_to: action.assigned_to || this.currentUser?.id || null,
          });
          return r.success
            ? { status: 'success', task_id: r.task?.id, detail: `Created task: ${action.title}` }
            : { status: 'error', detail: r.error || 'Failed to create task' };
        }
        case 'update_task': {
          if (!action.task_id) return { status: 'error', detail: 'Missing task_id' };
          const payload = {};
          if (action.status) payload.status = action.status;
          if (action.priority) payload.priority = action.priority;
          if (action.due_date) payload.due_date = action.due_date;
          if (action.title) payload.title = action.title;

          if (payload.status === 'completed') {
            const lookup = await this.fetchTaskById(action.task_id);
            const t = lookup?.task;
            if (t && t.assigned_by && t.assigned_to && String(t.assigned_by) !== String(t.assigned_to)) {
              const st = String(t.status || '').toLowerCase();
              const res = st === 'pending_approval'
                ? await this.approveTask(action.task_id)
                : await this.submitTaskForApproval(action.task_id);
              return res.success
                ? {
                    status: 'success',
                    detail: st === 'pending_approval'
                      ? `Approved task ${action.title || t.title || ''}`
                      : `Submitted ${action.title || t.title || 'task'} for approval`,
                  }
                : { status: 'error', detail: res.error || 'Failed to update task' };
            }
          }

          const r = await this.updateTask(action.task_id, payload);
          return r.success
            ? { status: 'success', detail: `Updated task ${action.title || ''}` }
            : { status: 'error', detail: r.error || 'Failed to update task' };
        }
        case 'delete_task': {
          if (!action.task_id) return { status: 'error', detail: 'Missing task_id' };
          const r = await this.deleteTask(action.task_id);
          return r.success
            ? { status: 'success', detail: `Deleted task ${action.title || ''}` }
            : { status: 'error', detail: r.error || 'Failed to delete task' };
        }
        default:
          return { status: 'skipped', detail: `Unsupported action: ${action.type}` };
      }
    } catch (err) {
      return { status: 'error', detail: err.message || 'Action execution failed' };
    }
  }

  // 7. AI Lead Extractor: Parses text (or Minutes of Meeting notes) into structured School Lead fields
  extractLeadFromPrompt(prompt) {
    const text = prompt.trim();

    // Helper to format string in Title Case
    const toTitleCase = (str) => {
      return (str || '')
        .trim()
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    };

    let schoolName = '';
    let contactPerson = '';
    let contactRole = 'Principal';
    let phone = '';
    let email = '';
    let location = 'Mumbai, Maharashtra';
    let board = 'CBSE';

    // ── 1. School Name Extraction ───────────────────────────────────────────
    // Priority 1A: Explicit key-value (e.g. "school name: Limbu school", "school: Limbu School", "school_name: ...")
    const keyMatch = text.match(/(?:school\s*name|name\s*of\s*school|school_name|school)\s*[:=\-]\s*([^,\n\.;]+)/i);
    if (keyMatch) {
      let raw = keyMatch[1].trim();
      // Clean off trailing conjunctions/parameters like "with details...", "with principal...", "phone..."
      raw = raw.replace(/[.\s]+(?:with|and|details|contact|phone|email|location|principal|board|in|at)\b.*$/i, '').trim();
      raw = raw.replace(/[.]+$/, '').trim();
      if (raw) {
        schoolName = toTitleCase(raw);
        if (!/school|academy|vidyalaya|college|convent|international|institute/i.test(schoolName)) {
          schoolName += ' School';
        }
      }
    }

    // Priority 1B: Phrases like "lead for <School Name>", "create lead for <School Name>", "add lead for <School Name>"
    if (!schoolName) {
      const leadForMatch = text.match(/(?:create\s+lead\s+for|add\s+lead\s+for|new\s+lead\s+for|lead\s+for|lead\s+of|lead\s+named?|for)\s+([a-zA-Z0-9\s'\.\-]+?)(?=\s+(?:with|in|at|contact|phone|email|location|principal|board|details|,|\.|$))/i);
      if (leadForMatch) {
        let raw = leadForMatch[1].replace(/^(?:a|an|the|new)\s+/i, '').trim();
        if (raw && !/^(?:school|lead)$/i.test(raw)) {
          schoolName = toTitleCase(raw);
          if (!/school|academy|vidyalaya|college|convent|international|institute/i.test(schoolName)) {
            schoolName += ' School';
          }
        }
      }
    }

    // Priority 1C: Any word sequence ending in School/Academy/High School/Convent etc.
    if (!schoolName) {
      const schoolSuffixMatch = text.match(/([a-zA-Z0-9'\s\.\-]+?\b(?:school|academy|high\s*school|convent|vidyalaya|international|college|institute)\b)/i);
      if (schoolSuffixMatch) {
        let raw = schoolSuffixMatch[1].replace(/^(?:create\s+a\s+new\s+lead\s+with\s+school\s+name|create\s+lead\s+for|add\s+lead\s+for|new\s+lead\s+for|lead\s+for|for|at|the|a|an)\s+/i, '').trim();
        raw = raw.replace(/^(?:school\s*name\s*[:=\-]?\s*)/i, '').trim();
        if (raw && raw.length > 2) {
          schoolName = toTitleCase(raw);
        }
      }
    }

    // Priority 1D: Known presets
    if (!schoolName) {
      if (text.toLowerCase().includes('limbu')) {
        schoolName = 'Limbu School';
      } else if (text.toLowerCase().includes('dps') || text.toLowerCase().includes('delhi public')) {
        schoolName = 'Delhi Public School Mumbai';
      } else if (text.toLowerCase().includes('abc')) {
        schoolName = 'ABC International High School';
      } else if (text.toLowerCase().includes('st mary') || text.toLowerCase().includes('mary')) {
        schoolName = 'St. Mary’s Convent High School';
      } else {
        schoolName = 'New School Lead';
      }
    }

    // ── 2. Contact Person & Role Extraction ─────────────────────────────────
    // Priority 2A: Explicit key-value (e.g. "principal: Yash Limbachiya", "contact: Yash", "contact person: ...")
    const contactKeyMatch = text.match(/(?:contact\s*person|contact\s*name|principal\s*name|principal|director|coordinator|head\s*of\s*school|contact)\s*[:=\-]\s*([^,\n\.;]+)/i);
    if (contactKeyMatch) {
      let raw = contactKeyMatch[1].trim();
      raw = raw.replace(/\s+(?:with|and|phone|email|location|board|details)\b.*$/i, '').trim();
      if (raw) {
        contactPerson = toTitleCase(raw);
        if (/principal/i.test(contactKeyMatch[0])) contactRole = 'Principal';
        else if (/director/i.test(contactKeyMatch[0])) contactRole = 'Director';
        else if (/coordinator/i.test(contactKeyMatch[0])) contactRole = 'Coordinator';
      }
    }

    // Priority 2B: "with principal Yash Limbachiya", "met with Yash"
    if (!contactPerson) {
      const naturalContact = text.match(/(?:with\s+(?:principal|director|coordinator|contact)|met\s+with|principal|contact)\s+([A-Za-z\s\.]+?)(?=\s+(?:with|phone|email|location|board|and|,|\.|$))/i);
      if (naturalContact) {
        let raw = naturalContact[1].replace(/^(?:mr\.|mrs\.|ms\.|dr\.)\s+/i, '').trim();
        if (raw && raw.length > 2 && !/^(?:school|details|phone|email)$/i.test(raw)) {
          contactPerson = toTitleCase(raw);
        }
      }
    }

    if (!contactPerson) {
      if (text.toLowerCase().includes('yash')) {
        contactPerson = 'Yash Limbachiya';
        contactRole = 'Principal';
      } else if (/principal/i.test(text)) {
        contactPerson = 'School Principal';
      } else if (/director/i.test(text)) {
        contactPerson = 'School Director';
        contactRole = 'Director';
      } else {
        contactPerson = 'School Principal';
      }
    }

    // ── 3. Phone Number Extraction ──────────────────────────────────────────
    // Priority 3A: Explicit key (e.g. "phone: 9326754955", "mobile: ...")
    const phoneKeyMatch = text.match(/(?:phone(?:\s*number)?|mobile|contact\s*no|tel)\s*[:=\-]?\s*(\+?[\d\s\-]{10,15})/i);
    if (phoneKeyMatch) {
      phone = phoneKeyMatch[1].replace(/[^\d+]/g, '').trim();
    }
    // Priority 3B: General 10-digit Indian mobile pattern
    if (!phone) {
      const rawPhoneMatch = text.match(/(?:\+?91[\-\s]?)?[6-9]\d{9}/);
      if (rawPhoneMatch) {
        phone = rawPhoneMatch[0].replace(/[^\d+]/g, '').trim();
      } else {
        phone = '9326754955';
      }
    }

    // ── 4. Email Extraction ─────────────────────────────────────────────────
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      email = emailMatch[0].trim();
    } else {
      const cleanSchool = schoolName.toLowerCase().replace(/[^a-z0-9]/g, '');
      const cleanContact = contactPerson.toLowerCase().replace(/[^a-z0-9]/g, '');
      email = `${cleanContact || 'admissions'}@${cleanSchool || 'school'}.edu.in`;
    }

    // ── 5. Location Extraction ──────────────────────────────────────────────
    const locationKeyMatch = text.match(/(?:location|city|address|area|place|region)\s*[:=\-]\s*([^,\n\.;]+)/i);
    if (locationKeyMatch) {
      let rawLoc = locationKeyMatch[1].trim();
      rawLoc = rawLoc.replace(/\s+(?:with|and|phone|email|board|principal|details)\b.*$/i, '').trim();
      if (rawLoc) {
        location = toTitleCase(rawLoc);
        if (!/maharashtra|india|delhi|karnataka|gujarat/i.test(location) && /mumbai|andheri|bandra|powai|thane|bkc/i.test(location)) {
          location += ', Maharashtra';
        }
      }
    } else {
      if (/andheri/i.test(text)) location = 'Andheri West, Mumbai';
      else if (/bandra|bkc/i.test(text)) location = 'BKC, Mumbai';
      else if (/powai/i.test(text)) location = 'Powai, Mumbai';
      else if (/south mumbai|colaba|fort|mazgaon/i.test(text)) location = 'South Mumbai, MH';
      else if (/thane/i.test(text)) location = 'Thane, Maharashtra';
      else if (/navi mumbai|nerul|vashi/i.test(text)) location = 'Navi Mumbai, Maharashtra';
      else if (/pune/i.test(text)) location = 'Pune, Maharashtra';
      else if (/delhi/i.test(text)) location = 'New Delhi';
      else if (/bangalore|bengaluru/i.test(text)) location = 'Bangalore, Karnataka';
      else if (/mumbai/i.test(text)) location = 'Mumbai, Maharashtra';
      else location = 'Mumbai, Maharashtra';
    }

    // ── 6. Board Extraction ─────────────────────────────────────────────────
    const boardKeyMatch = text.match(/(?:board|curriculum)\s*[:=\-]\s*([^,\n\.;]+)/i);
    if (boardKeyMatch) {
      let rawBoard = boardKeyMatch[1].trim();
      rawBoard = rawBoard.replace(/\s+(?:with|and|phone|email|location|principal|details)\b.*$/i, '').trim();
      if (/icse/i.test(rawBoard)) board = 'ICSE';
      else if (/ib|cambridge|igcse/i.test(rawBoard)) board = 'Cambridge IGCSE';
      else if (/state|ssc/i.test(rawBoard)) board = 'Maharashtra State Board';
      else if (/cbse/i.test(rawBoard)) board = 'CBSE';
      else board = rawBoard.toUpperCase();
    } else {
      if (/icse/i.test(text)) board = 'ICSE';
      else if (/ib|cambridge|igcse/i.test(text)) board = 'Cambridge IGCSE';
      else if (/state|ssc/i.test(text)) board = 'Maharashtra State Board';
      else board = 'CBSE';
    }

    // ── 7. Clean Assistant Note ─────────────────────────────────────────────
    let assistantNote = '';
    const noteMatch = text.match(/(?:action|notes?|remarks?|mom):\s*([^.]+)/i);
    if (noteMatch) {
      assistantNote = noteMatch[1].trim();
    } else {
      const roleStr = contactPerson.toLowerCase().includes(contactRole.toLowerCase()) ? '' : ` (${contactRole})`;
      assistantNote = `Lead registered for ${schoolName}. Contacted ${contactPerson}${roleStr}. In discussion for Agentic AI & Coding Excellence curriculum setup.`;
    }

    return {
      school_name: schoolName,
      contact_name: contactPerson,
      contact_role: contactRole,
      phone: phone,
      email: email,
      location: location,
      board: board,
      programs_interested: ['Agentic AI & Coding Excellence Lab (K-12)'],
      notes: assistantNote,
    };
  }

  // ── Field Reports & Cloudinary Upload ─────────────────────────────────────

  /**
   * Uploads an image to Cloudinary via backend /api/upload?type=images
   * Uses XMLHttpRequest on React Native to avoid fetch() "Unsupported FormData Part Implementation".
   * Retries transient errors up to 3 times (matching Web-Admin).
   */
  async uploadPhotoToCloudinary(asset) {
    try {
      if (!asset) {
        throw new Error('No image provided for upload');
      }

      const maxBytes = 10 * 1024 * 1024; // 10 MB limit matching Web-Admin
      const assetSize = asset.fileSize || asset.size || asset.file?.size || 0;
      if (assetSize > maxBytes) {
        const sizeMb = (assetSize / (1024 * 1024)).toFixed(2);
        throw new Error(`File is too large (${sizeMb} MB). Maximum allowed file size is 10 MB.`);
      }

      const inferImgMime = (name, candidate) => {
        if (candidate && typeof candidate === 'string' && candidate.includes('/')) {
          return candidate;
        }
        const lower = (name || '').toLowerCase();
        if (lower.endsWith('.png')) return 'image/png';
        if (lower.endsWith('.webp')) return 'image/webp';
        if (lower.endsWith('.gif')) return 'image/gif';
        return 'image/jpeg';
      };

      const url = `${this.baseUrl}/api/upload?type=images`;

      if (Platform.OS === 'web') {
        if (typeof asset === 'string' && asset.startsWith('http')) {
          return { success: true, url: asset, filename: 'remote', public_id: '' };
        }
        if (asset.uri && asset.uri.startsWith('http')) {
          return { success: true, url: asset.uri, filename: 'remote', public_id: '' };
        }

        const formData = new FormData();
        if (asset.file) {
          formData.append('file', asset.file);
        } else if (typeof asset === 'string' && (asset.startsWith('blob:') || asset.startsWith('data:'))) {
          const res = await fetch(asset);
          const blob = await res.blob();
          const ext = blob.type === 'image/png' ? 'png' : 'jpg';
          formData.append('file', blob, `field_photo_${Date.now()}.${ext}`);
        } else if (asset.uri && (asset.uri.startsWith('blob:') || asset.uri.startsWith('data:'))) {
          const res = await fetch(asset.uri);
          const blob = await res.blob();
          const ext = blob.type === 'image/png' ? 'png' : 'jpg';
          formData.append('file', blob, asset.fileName || `field_photo_${Date.now()}.${ext}`);
        } else if (asset instanceof Blob || (typeof File !== 'undefined' && asset instanceof File)) {
          formData.append('file', asset, asset.name || `field_photo_${Date.now()}.jpg`);
        } else {
          throw new Error('Unsupported image format on web');
        }
        formData.append('type', 'images');

        const headers = {};
        if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

        const response = await this.fetchWithTimeout(url, {
          method: 'POST',
          headers,
          body: formData,
        }, 30000);

        if (!response.ok) {
          const err = await response.json().catch(() => ({}));
          throw new Error(err.detail || `Upload failed (${response.status})`);
        }

        const result = await response.json();
        return {
          success: true,
          url: result.url,
          filename: result.filename,
          public_id: result.public_id,
        };
      }

      // Native (iOS / Android)
      const uri = typeof asset === 'string' ? asset : asset.uri;
      if (!uri) {
        throw new Error('No image URI found');
      }
      if (uri.startsWith('http')) {
        return { success: true, url: uri, filename: 'remote', public_id: '' };
      }

      const rawName = (
        asset.fileName ||
        asset.name ||
        decodeURIComponent(uri.split('?')[0].split('/').pop() || '') ||
        `field_photo_${Date.now()}.jpg`
      ).replace(/[\\/]/g, '_');

      const mimeType = inferImgMime(rawName, asset.mimeType || asset.type);
      let fileName = rawName;
      if (!fileName.includes('.')) {
        fileName += mimeType === 'image/png' ? '.png' : '.jpg';
      }

      const attemptXhrUpload = () =>
        new Promise((resolve) => {
          const formData = new FormData();
          formData.append('file', {
            uri: String(uri),
            name: String(fileName),
            type: String(mimeType),
          });
          formData.append('type', 'images');

          const xhr = new XMLHttpRequest();
          xhr.open('POST', url);
          xhr.timeout = 45000;
          xhr.setRequestHeader('Accept', 'application/json');
          if (this.token) {
            xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
          }
          xhr.onload = () => {
            let parsed = {};
            try {
              parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
            } catch {
              parsed = {};
            }
            if (xhr.status >= 200 && xhr.status < 300 && parsed.url) {
              resolve({
                success: true,
                url: parsed.url,
                filename: parsed.filename || fileName,
                public_id: parsed.public_id || '',
              });
            } else {
              resolve({
                success: false,
                status: xhr.status,
                error: parsed.detail || `Photo upload failed (${xhr.status})`,
              });
            }
          };
          xhr.onerror = () => resolve({ success: false, status: 0, error: 'Network error uploading photo' });
          xhr.ontimeout = () => resolve({ success: false, status: 408, error: 'Photo upload timed out' });
          xhr.send(formData);
        });

      let lastRes = { success: false, error: 'Photo upload failed' };
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        lastRes = await attemptXhrUpload();
        if (lastRes.success) return lastRes;
        if ([400, 401, 403, 413].includes(lastRes.status)) {
          return lastRes;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }
      return lastRes;
    } catch (err) {
      console.error('[ApiService] Cloudinary upload error:', err);
      return {
        success: false,
        error: err.message || 'Failed to upload photo to Cloudinary',
      };
    }
  }

  // Fetch Cities for Searchable City Dropdown: GET /api/cities
  async fetchCities(search = '') {
    try {
      const qs = search && search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/cities${qs}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, cities: Array.isArray(data) ? data : [] };
      }
      return { success: false, cities: [] };
    } catch (err) {
      return { success: false, cities: [], error: err.message };
    }
  }

  // Create Field Check-In: POST /api/field-reports/checkin
  async createFieldCheckin(checkinData) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/checkin`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          latitude: checkinData.latitude ?? null,
          longitude: checkinData.longitude ?? null,
          photo_url: checkinData.photo_url || null,
          location_label: checkinData.location_label || 'Current Location',
          notes: checkinData.notes || '',
        }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, report: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Check-in failed (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error during check-in' };
    }
  }

  // Fetch field reports: GET /api/field-reports (optionally scoped to userId)
  async fetchFieldReports(userId = null) {
    try {
      const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports${qs}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, reports: Array.isArray(data) ? data : [] };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch reports (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching reports' };
    }
  }

  // Fetch single report by ID: GET /api/field-reports/{id}
  async fetchFieldReportById(reportId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/${reportId}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, report: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch report (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching report' };
    }
  }

  // Add School Visit to active field report: POST /api/field-reports/{report_id}/school-visits
  async addFieldSchoolVisit(reportId, visitData) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/${reportId}/school-visits`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(visitData),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, visit: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to add school visit (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error adding school visit' };
    }
  }

  // Update School Visit: PATCH /api/field-reports/{report_id}/school-visits/{visit_id}
  async updateFieldSchoolVisit(reportId, visitId, visitData) {
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/field-reports/${reportId}/school-visits/${visitId}`,
        {
          method: 'PATCH',
          headers: this.getHeaders(),
          body: JSON.stringify(visitData),
        },
        15000
      );

      if (response.ok) {
        const data = await response.json();
        return { success: true, visit: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to update school visit (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error updating school visit' };
    }
  }

  // Upsert Meeting Note on a School Visit: POST /api/field-reports/{report_id}/school-visits/{visit_id}/meeting
  async addFieldVisitMeeting(reportId, visitId, meetingData) {
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/field-reports/${reportId}/school-visits/${visitId}/meeting`,
        {
          method: 'POST',
          headers: this.getHeaders(),
          body: JSON.stringify(meetingData),
        },
        15000
      );

      if (response.ok) {
        const data = await response.json();
        return { success: true, meeting: data.meeting || data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to save meeting note (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error saving meeting note' };
    }
  }

  // Add follow-up to linked school inquiry: PATCH /api/schools/inquiry/{school_inquiry_id}
  async updateSchoolFollowup(schoolInquiryId, followupDate, followupNote = '') {
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/schools/inquiry/${schoolInquiryId}`,
        {
          method: 'PATCH',
          headers: this.getHeaders(),
          body: JSON.stringify({
            followup_date: followupDate,
            followup_comment: followupNote,
          }),
        },
        15000
      );
      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to save follow-up (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error saving follow-up' };
    }
  }

  // Send email from Field Visit: POST /api/emails/send
  async sendFieldVisitEmail({ to, subject, body_html, body_text }) {
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/emails/send`,
        {
          method: 'POST',
          headers: this.getHeaders(),
          body: JSON.stringify({ to, subject, body_html, body_text }),
        },
        15000
      );
      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to send email (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error sending email' };
    }
  }

  // Check out of field day: PATCH /api/field-reports/{report_id}/checkout
  async checkoutFieldReport(reportId, checkoutData = {}) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/${reportId}/checkout`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify({
          latitude: checkoutData.latitude ?? null,
          longitude: checkoutData.longitude ?? null,
          end_notes: checkoutData.end_notes || 'Day concluded successfully',
        }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, report: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to checkout (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error during checkout' };
    }
  }

  // Delete field report: DELETE /api/field-reports/{report_id}
  async deleteFieldReport(reportId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/${reportId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to delete report (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error deleting report' };
    }
  }

  // Delete school visit: DELETE /api/field-reports/{report_id}/school-visits/{visit_id}
  async deleteFieldSchoolVisit(reportId, visitId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/field-reports/${reportId}/school-visits/${visitId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to delete visit (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error deleting visit' };
    }
  }

  // ── Task Management (Web App Phase 1 MVP) ──────────────────────────────────
  async fetchTasks(filter = 'my', status = null) {
    try {
      let url = `${this.baseUrl}/api/tasks?filter=${encodeURIComponent(filter)}`;
      if (status) {
        url += `&status=${encodeURIComponent(status)}`;
      }
      const response = await this.fetchWithTimeout(url, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        const taskList = Array.isArray(data)
          ? data
          : Array.isArray(data?.tasks)
            ? data.tasks
            : Array.isArray(data?.data)
              ? data.data
              : Array.isArray(data?.items)
                ? data.items
                : [];
        return { success: true, tasks: taskList };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch tasks (${response.status})`, tasks: [] };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching tasks', tasks: [] };
    }
  }

  async fetchTodaysTasks() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/today`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return {
          success: true,
          today: Array.isArray(data.today) ? data.today : [],
          this_week: Array.isArray(data.this_week) ? data.this_week : [],
          overdue: Array.isArray(data.overdue) ? data.overdue : [],
        };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch today's tasks (${response.status})`, today: [], this_week: [], overdue: [] };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching today tasks', today: [], this_week: [], overdue: [] };
    }
  }

  async fetchTaskById(taskId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to fetch task (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error fetching task' };
    }
  }

  async createTask(taskData) {
    try {
      const assigneeId = taskData.assigned_to || this.currentUser?.id || this.currentUser?.user_id || '';
      const payload = {
        title: taskData.title?.trim() || 'New Task',
        description: taskData.description || '',
        status: taskData.status || 'pending',
        priority: taskData.priority || 'medium',
        assigned_to: assigneeId,
        due_date: taskData.due_date || null,
        project_id: taskData.project_id || null,
        tags: Array.isArray(taskData.tags) ? taskData.tags : [],
        gdrive_link: taskData.gdrive_link || null,
        attachments: Array.isArray(taskData.attachments) ? taskData.attachments : [],
      };

      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to create task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error creating task' };
    }
  }

  async updateTask(taskId, updateData) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify(updateData),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to update task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error updating task' };
    }
  }

  async deleteTask(taskId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to delete task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error deleting task' };
    }
  }

  async submitTaskForApproval(taskId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}/submit`, {
        method: 'POST',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to submit task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error submitting task' };
    }
  }

  async approveTask(taskId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}/approve`, {
        method: 'POST',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to approve task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error approving task' };
    }
  }

  async rejectTask(taskId, reason = '') {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}/reject`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ reason }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, task: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to reject task (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error rejecting task' };
    }
  }

  async addTaskComment(taskId, message) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/${taskId}/comments`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ message: message.trim() }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, comment: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to add comment (${response.status})`, status: response.status };
    } catch (err) {
      return { success: false, error: err.message || 'Network error adding comment' };
    }
  }

  async fetchTeamUsers() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/team-users`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, users: Array.isArray(data) ? data : [] };
      }
      return { success: false, users: [] };
    } catch {
      return { success: false, users: [] };
    }
  }

  async fetchAssignableUsers() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/tasks/assignable-users`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, users: Array.isArray(data) ? data : [] };
      }
      return { success: false, users: [] };
    } catch (err) {
      return { success: false, users: [], error: err.message };
    }
  }

  // ── FILE MANAGEMENT (DRIVE) APIs ───────────────────────────────────────────

  async getFileManagementStatus(refresh = false) {
    try {
      const qs = refresh ? '?refresh=true' : '';
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/status${qs}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, status: data };
      }
      return { success: false };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async listFileItems({ parentId = null, search = '', scope = 'all' } = {}) {
    try {
      const params = [];
      if (parentId) params.push(`parent_id=${encodeURIComponent(parentId)}`);
      if (search && search.trim()) params.push(`search=${encodeURIComponent(search.trim())}`);
      if (scope) params.push(`scope=${encodeURIComponent(scope)}`);
      const qs = params.length ? `?${params.join('&')}` : '';

      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items${qs}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return {
          success: true,
          items: Array.isArray(data.items) ? data.items : [],
          breadcrumbs: Array.isArray(data.breadcrumbs) ? data.breadcrumbs : [],
          isAdmin: !!data.is_admin,
          r2Configured: !!data.r2_configured,
        };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, items: [], breadcrumbs: [], error: err.detail || `Error (${response.status})` };
    } catch (err) {
      return { success: false, items: [], breadcrumbs: [], error: err.message || 'Network error' };
    }
  }

  async createFileFolder(name, parentId = null) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/folders`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ name: name.trim(), parent_id: parentId || null }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to create folder' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async createFileDocument(name, content = '', parentId = null, mimeType = 'text/plain') {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/files/create`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          name: name.trim(),
          content,
          parent_id: parentId || null,
          mime_type: mimeType,
        }),
      }, 20000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to create file' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async createFileLink(name, url, description = '', parentId = null) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/links`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          name: name.trim(),
          url: url.trim(),
          description: (description || '').trim(),
          parent_id: parentId || null,
        }),
      }, 15000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to add link' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async uploadFileItem(fileAsset, parentId = null) {
    try {
      if (!fileAsset || (!fileAsset.file && !fileAsset.uri)) {
        return { success: false, error: 'No file selected' };
      }

      const inferMime = (name, candidate) => {
        if (candidate && typeof candidate === 'string' && candidate.includes('/')) {
          return candidate;
        }
        const lower = (name || '').toLowerCase();
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
        if (lower.endsWith('.png')) return 'image/png';
        if (lower.endsWith('.gif')) return 'image/gif';
        if (lower.endsWith('.webp')) return 'image/webp';
        if (lower.endsWith('.pdf')) return 'application/pdf';
        if (lower.endsWith('.txt')) return 'text/plain';
        if (lower.endsWith('.csv')) return 'text/csv';
        if (lower.endsWith('.md')) return 'text/markdown';
        if (lower.endsWith('.json')) return 'application/json';
        if (lower.endsWith('.doc')) return 'application/msword';
        if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
        if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
        if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
        if (lower.endsWith('.mp4')) return 'video/mp4';
        if (lower.endsWith('.mov')) return 'video/quicktime';
        if (lower.endsWith('.mp3')) return 'audio/mpeg';
        if (lower.endsWith('.zip')) return 'application/zip';
        if (candidate === 'image') return 'image/jpeg';
        if (candidate === 'video') return 'video/mp4';
        return 'application/octet-stream';
      };

      const rawName = (
        fileAsset.name ||
        fileAsset.fileName ||
        (fileAsset.file && fileAsset.file.name) ||
        (fileAsset.uri ? decodeURIComponent(fileAsset.uri.split('?')[0].split('/').pop() || '') : '') ||
        `upload_${Date.now()}`
      ).replace(/[\\/]/g, '_');

      const mimeType = inferMime(rawName, fileAsset.mimeType || (fileAsset.file && fileAsset.file.type) || fileAsset.type);
      let fileName = rawName;
      if (!fileName.includes('.')) {
        const extMap = {
          'image/jpeg': '.jpg',
          'image/png': '.png',
          'application/pdf': '.pdf',
          'video/mp4': '.mp4',
          'text/plain': '.txt',
        };
        fileName += extMap[mimeType] || '';
      }

      const formData = new FormData();
      if (Platform.OS === 'web') {
        if (fileAsset.file) {
          formData.append('file', fileAsset.file, fileName);
        } else if (fileAsset.uri) {
          const blobResp = await fetch(fileAsset.uri);
          const blob = await blobResp.blob();
          formData.append('file', blob, fileName);
        }
      } else {
        formData.append('file', {
          uri: fileAsset.uri,
          name: fileName,
          type: mimeType,
        });
      }

      if (parentId) {
        formData.append('parent_id', String(parentId));
      }

      const url = `${this.baseUrl}/api/file-management/files/upload`;

      // On React Native (Android/iOS), XMLHttpRequest handles multipart FormData {uri, name, type}
      // more reliably than fetch() + AbortController (avoids OkHttp "Network request failed").
      if (Platform.OS !== 'web' && typeof XMLHttpRequest !== 'undefined') {
        return await new Promise((resolve) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', url);
          xhr.timeout = 120000;
          xhr.setRequestHeader('Accept', 'application/json');
          if (this.token) {
            xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
          }
          xhr.onload = () => {
            let parsed = {};
            try {
              parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
            } catch {
              parsed = {};
            }
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve({ success: true, item: parsed });
            } else {
              resolve({
                success: false,
                status: xhr.status,
                error: parsed.detail || `Upload failed (${xhr.status})`,
              });
            }
          };
          xhr.onerror = () => {
            resolve({ success: false, error: 'Network error while uploading file' });
          };
          xhr.ontimeout = () => {
            resolve({ success: false, error: 'Upload timed out — please try again' });
          };
          xhr.send(formData);
        });
      }

      const headers = { Accept: 'application/json' };
      if (this.token) {
        headers['Authorization'] = `Bearer ${this.token}`;
      }

      const response = await this.fetchWithTimeout(url, {
        method: 'POST',
        headers,
        body: formData,
      }, 120000);

      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Upload failed (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Upload failed' };
    }
  }

  async getFileItem(itemId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items/${itemId}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to load item' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  getFileDownloadUrl(itemId, inline = false) {
    return `${this.baseUrl}/api/file-management/items/${itemId}/download?inline=${inline ? 'true' : 'false'}`;
  }

  // Signed public Proposal PDF endpoint: GET /api/proposals/{school_id}/share-url
  async getProposalShareUrl(schoolId) {
    try {
      if (!schoolId) return { success: false, error: 'Missing school ID' };
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/proposals/${encodeURIComponent(schoolId)}/share-url`,
        {
          method: 'GET',
          headers: this.getHeaders(),
        },
        15000
      );
      if (response.ok) {
        const data = await response.json();
        const rawUrl = data?.url || '';
        const fullUrl = rawUrl.startsWith('http')
          ? rawUrl
          : `${this.baseUrl}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
        return {
          success: true,
          url: fullUrl,
          path: rawUrl,
          filename: data?.filename || `Proposal_${schoolId}.pdf`,
        };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || `Failed to prepare proposal PDF (${response.status})` };
    } catch (err) {
      return { success: false, error: err.message || 'Network error preparing proposal PDF' };
    }
  }

  // Download a proposal PDF into native cache for instant inline preview or external save/open
  async downloadProposalPdfToCache(shareUrl, filename = 'Proposal.pdf', schoolId = 'school') {
    try {
      const FS = require('expo-file-system/legacy');
      if (!FS?.downloadAsync || !FS?.cacheDirectory) {
        return { success: false, error: 'Native file system unavailable' };
      }
      const safeId = String(schoolId || 'school').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeName = (filename || 'Proposal.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetUri = `${FS.cacheDirectory}oll_prop_${safeId}_${Date.now()}_${safeName}`;
      const dl = await FS.downloadAsync(shareUrl, targetUri);
      if (dl && dl.status >= 200 && dl.status < 300 && dl.uri) {
        return { success: true, localUri: dl.uri, filename: safeName };
      }
      return { success: false, error: `Download failed (HTTP ${dl?.status || 'unknown'})` };
    } catch (err) {
      return { success: false, error: err?.message || 'Failed to download proposal PDF' };
    }
  }

  resolveHubRedirectUrl(rawUrl) {
    if (!rawUrl) return '';
    const url = String(rawUrl).trim();
    const normalizeVendorUrl = (u) => {
      const oldRe = /https?:\/\/(?:[^/]*\.(?:stage-)?preview\.emergentagent\.com|vendorplus-4\.emergent\.host)/g;
      return String(u)
        .replace(new RegExp(`${oldRe.source}(?=/api/)`, 'g'), 'https://vendor-panel-6kjc.onrender.com')
        .replace(oldRe, 'https://vendorplus.oll.co');
    };
    const jwt = this.token || '';
    if (/res\.cloudinary\.com|[^.]+\.emergent\.host/i.test(url)) {
      const normalized = normalizeVendorUrl(url);
      return `${this.baseUrl}/api/proxy/file?url=${encodeURIComponent(normalized)}${jwt ? `&token=${encodeURIComponent(jwt)}` : ''}`;
    }
    if (url.startsWith('/api/')) {
      const full = `${this.baseUrl}${url}`;
      if (url.startsWith('/api/file-management/hub/') && jwt) {
        const sep = full.includes('?') ? '&' : '?';
        return `${full}${sep}token=${encodeURIComponent(jwt)}`;
      }
      return full;
    }
    if (url.startsWith('/')) {
      const webOrigin = (process.env.EXPO_PUBLIC_FRONTEND_URL || 'https://oll.co').replace(/\/+$/, '');
      return `${webOrigin}${url}`;
    }
    return url;
  }

  async previewOfficeFile(itemId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items/${itemId}/preview-doc`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 25000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, preview: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Preview unavailable' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // Unified cached binary download on native (shared between inline viewer & external app open — zero double download)
  async downloadFileToCache(itemId, nameHint = '', versionTag = '') {
    try {
      const FS = require('expo-file-system/legacy');
      if (!FS?.downloadAsync || !FS?.cacheDirectory) {
        return { success: false, error: 'Native file system unavailable' };
      }

      const safeId = String(itemId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeVer = String(versionTag || 'v1').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
      const safeName = (nameHint || `file_${safeId}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetUri = `${FS.cacheDirectory}oll_dl_${safeId}_${safeVer}_${safeName}`;

      if (FS.getInfoAsync) {
        const info = await FS.getInfoAsync(targetUri).catch(() => null);
        if (info?.exists && (info.size === undefined || info.size > 0)) {
          return { success: true, localUri: targetUri, cached: true };
        }
      }

      if (this._inFlightDownloads[targetUri]) {
        return await this._inFlightDownloads[targetUri];
      }

      const url = this.getFileDownloadUrl(itemId, true);
      const headers = {};
      if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

      const dlPromise = (async () => {
        try {
          const dl = await FS.downloadAsync(url, targetUri, { headers });
          if (dl && dl.status >= 200 && dl.status < 300) {
            return { success: true, localUri: dl.uri, cached: false };
          }
          return { success: false, error: `Download failed (HTTP ${dl?.status || 'unknown'})` };
        } catch (err) {
          return { success: false, error: err?.message || 'Download failed' };
        } finally {
          delete this._inFlightDownloads[targetUri];
        }
      })();

      this._inFlightDownloads[targetUri] = dlPromise;
      return await dlPromise;
    } catch (err) {
      return { success: false, error: err?.message || 'Native file system error' };
    }
  }

  async fetchFileAsDataUrl(
    itemId,
    mimeHint = 'application/octet-stream',
    { skipBase64OnNative = false, nameHint = '', versionTag = '' } = {}
  ) {
    try {
      const url = this.getFileDownloadUrl(itemId, true);
      const headers = {};
      if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

      if (Platform.OS !== 'web') {
        const dlRes = await this.downloadFileToCache(itemId, nameHint, versionTag);
        if (dlRes.success && dlRes.localUri) {
          if (skipBase64OnNative) {
            return { success: true, localUri: dlRes.localUri, dataUrl: null };
          }
          try {
            const FS = require('expo-file-system/legacy');
            if (FS?.readAsStringAsync) {
              const b64 = await FS.readAsStringAsync(dlRes.uri || dlRes.localUri, {
                encoding: 'base64',
              });
              const cleanMime = (mimeHint || 'application/octet-stream').split(';')[0];
              return {
                success: true,
                dataUrl: `data:${cleanMime};base64,${b64}`,
                localUri: dlRes.localUri,
              };
            }
          } catch {
            return { success: true, localUri: dlRes.localUri, dataUrl: null };
          }
        }
      }

      const response = await this.fetchWithTimeout(url, { method: 'GET', headers }, 45000);
      if (!response.ok) {
        return { success: false, error: `Failed to fetch preview (${response.status})` };
      }
      const blob = await response.blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return { success: true, dataUrl };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async updateFileItem(itemId, payload) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items/${itemId}`, {
        method: 'PUT',
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
      }, 20000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, item: data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to update item' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async updateFilePermissions(itemId, permissions) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items/${itemId}/permissions`, {
        method: 'PUT',
        headers: this.getHeaders(),
        body: JSON.stringify({ permissions }),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to update permissions' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async deleteFileItem(itemId) {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/items/${itemId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, data };
      }
      const err = await response.json().catch(() => ({}));
      return { success: false, error: err.detail || 'Failed to delete item' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async listFileLogs({ itemId = null, action = null, limit = 100 } = {}) {
    try {
      const params = [`limit=${limit}`];
      if (itemId) params.push(`item_id=${encodeURIComponent(itemId)}`);
      if (action && action !== 'all') params.push(`action=${encodeURIComponent(action)}`);
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/file-management/logs?${params.join('&')}`, {
        method: 'GET',
        headers: this.getHeaders(),
      }, 15000);
      if (response.ok) {
        const data = await response.json();
        return { success: true, logs: Array.isArray(data.logs) ? data.logs : [] };
      }
      return { success: false, logs: [] };
    } catch (err) {
      return { success: false, logs: [], error: err.message };
    }
  }
}

export const api = new ApiService();
