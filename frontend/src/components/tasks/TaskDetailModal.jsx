import { useState, useEffect } from 'react';
import { AttachmentsPanel } from './TaskCreateModal';
import { celebrateTaskComplete } from '../../lib/celebrate';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import {
  Calendar, X, CheckCircle2, Circle, Clock, MessageSquare,
  Check, XCircle, Send, Edit2, FileText, ExternalLink, Flag
} from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const STATUS_META = {
  pending:          { label: 'Pending',          icon: Circle,       pill: 'bg-slate-100 text-slate-700' },
  in_progress:      { label: 'In Progress',      icon: Clock,        pill: 'bg-blue-100 text-blue-700' },
  pending_approval: { label: 'Pending Approval', icon: Send,         pill: 'bg-amber-100 text-amber-700' },
  completed:        { label: 'Completed',        icon: CheckCircle2, pill: 'bg-green-100 text-green-700' },
  rejected:         { label: 'Rejected',         icon: XCircle,      pill: 'bg-red-100 text-red-700' },
};

const PRIORITY_META = {
  low:    { label: 'Low',    pill: 'bg-slate-100 text-slate-600' },
  medium: { label: 'Medium', pill: 'bg-blue-50 text-blue-700' },
  high:   { label: 'High',   pill: 'bg-amber-50 text-amber-700' },
  urgent: { label: 'Urgent', pill: 'bg-red-50 text-red-700' },
};

const AVATAR_COLORS = [
  'bg-rose-500', 'bg-orange-500', 'bg-amber-500', 'bg-lime-500',
  'bg-emerald-500', 'bg-teal-500', 'bg-cyan-500', 'bg-sky-500',
  'bg-blue-500', 'bg-indigo-500', 'bg-violet-500', 'bg-fuchsia-500',
];

const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?';

const avatarColor = (name = '') => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[h];
};

const fmtDate = (iso) => {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); }
  catch { return ''; }
};

const fmtDateTime = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
};

const TaskDetailModal = ({ task, currentUserId, isAdmin, onClose, onStatus, onEdit, getAuthHeaders }) => {
  const [detail, setDetail] = useState(task);
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    setDetail(task);
  }, [task]);

  useEffect(() => {
    if (!task?.id) return;
    let cancelled = false;
    const headers = getAuthHeaders();
    Promise.allSettled([
      fetchClient.get(`${API}/tasks/${task.id}`, { headers }),
      fetchClient.get(`${API}/tasks/${task.id}/comments`, { headers }),
    ]).then(([taskRes, commentsRes]) => {
      if (cancelled) return;
      if (taskRes.status === 'fulfilled' && taskRes.value?.data) {
        setDetail(taskRes.value.data);
      }
      if (commentsRes.status === 'fulfilled') {
        setComments(commentsRes.value?.data || []);
      }
    });
    return () => { cancelled = true; };
  }, [task?.id, getAuthHeaders]);

  if (!detail) return null;

  const postComment = async () => {
    if (!newComment.trim()) return;
    try {
      const res = await fetchClient.post(
        `${API}/tasks/${detail.id}/comments`,
        { message: newComment.trim() },
        { headers: getAuthHeaders() },
      );
      setComments(prev => [...prev, res.data]);
      setNewComment('');
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const submit = async () => {
    try {
      await fetchClient.post(`${API}/tasks/${detail.id}/submit`, {}, { headers: getAuthHeaders() });
      toast.success('Submitted for approval');
      onClose();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const approve = async (e) => {
    try {
      await fetchClient.post(`${API}/tasks/${detail.id}/approve`, {}, { headers: getAuthHeaders() });
      celebrateTaskComplete(e);
      toast.success('Approved & completed');
      onClose();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const reject = async () => {
    try {
      await fetchClient.post(`${API}/tasks/${detail.id}/reject`, { reason }, { headers: getAuthHeaders() });
      toast.success('Rejected');
      onClose();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const canSubmit = currentUserId === detail.assigned_to
    && detail.assigned_to !== detail.assigned_by
    && ['pending', 'in_progress', 'rejected'].includes(detail.status);
  const canApprove = (isAdmin || currentUserId === detail.assigned_by) && detail.status === 'pending_approval';
  const canComplete = detail.status !== 'completed'
    && currentUserId === detail.assigned_to
    && detail.assigned_to === detail.assigned_by;

  const markComplete = async (e) => {
    try {
      await fetchClient.patch(`${API}/tasks/${detail.id}`, { status: 'completed' }, { headers: getAuthHeaders() });
      celebrateTaskComplete(e);
      toast.success('Marked complete');
      onClose();
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed'); }
  };

  const saveAttachments = async (newAttachments) => {
    try {
      await fetchClient.patch(`${API}/tasks/${detail.id}`, { attachments: newAttachments }, { headers: getAuthHeaders() });
      setDetail(prev => ({ ...prev, attachments: newAttachments }));
    } catch (e) { toast.error(e?.response?.data?.detail || 'Failed to save'); }
  };

  const S = STATUS_META[detail.status] || STATUS_META.pending;
  const P = PRIORITY_META[detail.priority] || PRIORITY_META.medium;
  const descriptionText = (detail.description || '').trim();
  const tagList = Array.isArray(detail.tags) ? detail.tags : [];

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-2xl sm:rounded-2xl max-w-2xl w-full p-4 sm:p-6 h-[100dvh] sm:h-auto sm:max-h-[90vh] overflow-y-auto overscroll-contain shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={e => e.stopPropagation()}
        data-testid="task-detail-modal"
      >
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="min-w-0 flex-1">
            {detail.code && (
              <span className="inline-block text-[11px] font-mono font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded mb-1.5">
                {detail.code}
              </span>
            )}
            <h2 className="text-xl font-bold text-slate-900 break-words">{detail.title}</h2>
            <div className="flex items-center gap-2 mt-2 text-sm flex-wrap">
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${S.pill}`}>
                <S.icon className="w-3 h-3" /> {S.label}
              </span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${P.pill}`}>
                <Flag className="w-3 h-3" /> {P.label}
              </span>
              {detail.due_date && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
                  <Calendar className="w-3 h-3" /> {fmtDate(detail.due_date)}
                </span>
              )}
              {detail.project_name && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                  style={{
                    backgroundColor: (detail.project_color || '#64748b') + '20',
                    color: detail.project_color || '#334155',
                  }}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: detail.project_color || '#64748b' }} />
                  {detail.project_name}
                </span>
              )}
              <span className="text-slate-400">•</span>
              <div className="flex items-center gap-1.5">
                <div
                  className={`w-5 h-5 text-[9px] ${avatarColor(detail.assigned_to_name)} rounded-full flex items-center justify-center text-white font-semibold shrink-0`}
                  title={detail.assigned_to_name || 'Unassigned'}
                >
                  {initials(detail.assigned_to_name)}
                </div>
                <span className="text-slate-700 text-xs font-medium">{detail.assigned_to_name || 'Unassigned'}</span>
              </div>
              {detail.assigned_by_name && detail.assigned_by !== detail.assigned_to && (
                <span className="text-xs text-slate-400">by {detail.assigned_by_name}</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(detail)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200"
                data-testid="task-detail-edit-btn"
              >
                <Edit2 className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            <button onClick={onClose} className="p-1 rounded hover:bg-slate-100" data-testid="task-detail-close-btn">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Status Timeline */}
        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4"
          data-testid="task-detail-timeline"
        >
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Assigned On</div>
            <div className="text-xs font-semibold text-slate-800 mt-0.5" data-testid="task-timeline-assigned">
              {fmtDateTime(detail.assigned_at || detail.created_at)}
            </div>
          </div>
          <div className="rounded-xl bg-blue-50/60 border border-blue-100 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-600">Moved to In Progress</div>
            <div className="text-xs font-semibold text-blue-900 mt-0.5" data-testid="task-timeline-inprogress">
              {fmtDateTime(detail.in_progress_at || detail.started_at)}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/60 border border-emerald-100 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700">Completed On</div>
            <div className="text-xs font-semibold text-emerald-900 mt-0.5" data-testid="task-timeline-completed">
              {fmtDateTime(detail.completed_at)}
            </div>
          </div>
        </div>

        {Array.isArray(detail.status_history) && detail.status_history.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap mb-4 text-[11px]" data-testid="task-status-history">
            <span className="text-slate-400 font-medium mr-1">History:</span>
            {detail.status_history.map((h, i) => {
              const sm = STATUS_META[h.status] || { label: h.status, pill: 'bg-slate-100 text-slate-700' };
              return (
                <span key={`${h.status}-${h.at}-${i}`} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${sm.pill}`}>
                  <span className="font-semibold">{sm.label}</span>
                  <span className="opacity-75">· {fmtDateTime(h.at)}</span>
                </span>
              );
            })}
          </div>
        )}

        {/* Description */}
        <div
          className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 mb-4"
          data-testid="task-detail-description"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            <FileText className="w-3.5 h-3.5" /> Description
          </div>
          {descriptionText ? (
            <p className="text-sm text-slate-700 whitespace-pre-wrap break-words leading-relaxed">{detail.description}</p>
          ) : (
            <p className="text-xs text-slate-400 italic">No description added.</p>
          )}
        </div>

        {(detail.gdrive_link || tagList.length > 0) && (
          <div className="flex items-center gap-2 flex-wrap mb-4">
            {detail.gdrive_link && (
              <a
                href={detail.gdrive_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Drive Link
              </a>
            )}
            {tagList.map((tg, i) => (
              <span key={i} className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">
                {tg}
              </span>
            ))}
          </div>
        )}

        {detail.rejection_reason && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 mb-4">
            <strong>Rejected:</strong> {detail.rejection_reason}
          </div>
        )}

        {/* Attachments */}
        <div className="mb-4">
          <AttachmentsPanel
            attachments={detail.attachments || []}
            onChange={saveAttachments}
            getAuthHeaders={getAuthHeaders}
          />
        </div>

        <div className="flex gap-2 mb-4 flex-wrap">
          {canComplete && (
            <button
              onClick={markComplete}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-100 text-green-700 rounded-lg text-sm hover:bg-green-200 font-medium"
              data-testid="task-mark-complete-btn"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Mark Complete
            </button>
          )}
          {canSubmit && (
            <button
              onClick={submit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 text-amber-700 rounded-lg text-sm hover:bg-amber-200"
              data-testid="task-submit-approval-btn"
            >
              <Send className="w-3.5 h-3.5" /> Submit for approval
            </button>
          )}
          {canApprove && (
            <>
              <button
                onClick={approve}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-100 text-green-700 rounded-lg text-sm hover:bg-green-200"
                data-testid="task-approve-btn"
              >
                <Check className="w-3.5 h-3.5" /> Approve
              </button>
              <button
                onClick={() => setRejectOpen(o => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-sm hover:bg-red-200"
                data-testid="task-reject-btn"
              >
                <XCircle className="w-3.5 h-3.5" /> Reject
              </button>
            </>
          )}
        </div>
        {rejectOpen && canApprove && (
          <div className="p-3 border rounded-lg mb-4 bg-red-50/50">
            <textarea
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Reason for rejection…"
              className="w-full px-3 py-2 border rounded-lg text-sm min-h-[60px] mb-2"
            />
            <button
              onClick={reject}
              className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700"
              data-testid="task-reject-confirm-btn"
            >
              Confirm rejection
            </button>
          </div>
        )}

        <div className="border-t pt-4">
          <h3 className="text-sm font-semibold text-slate-900 mb-2 flex items-center gap-1.5">
            <MessageSquare className="w-4 h-4" /> Comments ({comments.length})
          </h3>
          <div className="space-y-2 mb-3 sm:max-h-56 sm:overflow-y-auto">
            {comments.length === 0 && <p className="text-xs text-slate-400 italic">No comments yet.</p>}
            {comments.map(c => (
              <div key={c.id} className="p-2.5 bg-slate-50 rounded-lg" data-testid={`comment-${c.id}`}>
                <div className="flex items-center gap-2 mb-1">
                  <div className={`w-5 h-5 text-[9px] ${avatarColor(c.user_name || 'User')} rounded-full flex items-center justify-center text-white font-semibold shrink-0`}>
                    {initials(c.user_name || 'User')}
                  </div>
                  <span className="text-xs font-semibold text-slate-700">{c.user_name || 'User'}</span>
                  <span className="text-[10px] text-slate-400 ml-auto">{new Date(c.created_at).toLocaleString('en-IN')}</span>
                </div>
                <p className="text-sm text-slate-700 whitespace-pre-wrap pl-7">{c.message}</p>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newComment}
              onChange={e => setNewComment(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && postComment()}
              placeholder="Write a comment…"
              className="flex-1 px-3 py-2 border rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-300"
              data-testid="comment-input"
            />
            <button
              onClick={postComment}
              className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-sm font-medium"
              data-testid="comment-send-btn"
            >
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TaskDetailModal;
