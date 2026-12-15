import { useState, useEffect, useCallback } from 'react';
import fetchClient from '@/utils/fetchClient';
import {
  Trash2, X, Loader2, CheckCircle2,
} from 'lucide-react';
import { toast } from 'sonner';
import { format, parseISO } from 'date-fns';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const fmtShortDate = (s) => {
  try { return s ? format(parseISO(s), 'd MMM yyyy') : '—'; } catch { return s || '—'; }
};

const OpModal = ({ title, onClose, children, maxWidth = 'max-w-2xl', testid }) => (
  <div
    className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
  >
    <div className={`bg-white rounded-2xl shadow-2xl w-full ${maxWidth} max-h-[90vh] overflow-y-auto`} data-testid={testid}>
      <div className="sticky top-0 bg-white border-b border-slate-100 p-4 flex items-center justify-between z-10">
        <div className="font-black text-[#1E3A5F]">{title}</div>
        <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg" data-testid="op-modal-close">
          <X className="w-5 h-5 text-slate-500" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </div>
  </div>
);

/**
 * Inspect & clean duplicate Future Skills entries (Leads, Free Trials, Renewals & Overdues, or Active Customers).
 */
export const DuplicatesModal = ({ entity, onClose, onCleaned, getAuthHeaders }) => {
  const [groups, setGroups] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchClient.get(`${API}/admin/future-skills/duplicates?entity=${entity}`, { headers: getAuthHeaders() });
      const loadedGroups = r.data?.groups || [];
      setGroups(loadedGroups);
      const defaults = new Set();
      loadedGroups.forEach((g) => (g.duplicates || []).forEach((d) => defaults.add(d.id)));
      setSelectedIds(defaults);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load duplicates');
    } finally {
      setLoading(false);
    }
  }, [entity, getAuthHeaders]);

  useEffect(() => { load(); }, [load]);

  const toggleId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCleanup = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) { toast.error('Select at least one duplicate record to remove'); return; }
    if (!window.confirm(`Remove ${ids.length} duplicate record(s)? The primary record in each group will be kept.`)) return;
    setDeleting(true);
    try {
      const r = await fetchClient.post(
        `${API}/admin/future-skills/duplicates/cleanup`,
        { entity, delete_ids: ids },
        { headers: getAuthHeaders() },
      );
      toast.success(`Removed ${r.data?.deleted || ids.length} duplicate entry(s)`);
      onCleaned();
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Cleanup failed');
    } finally {
      setDeleting(false);
    }
  };

  const titleLabel = entity === 'leads' ? 'Leads' : entity === 'trials' ? 'Free Trials' : entity === 'renewals' ? 'Renewals & Overdues' : 'Active Customers';

  return (
    <OpModal title={`Duplicate Entries — ${titleLabel}`} onClose={onClose} maxWidth="max-w-3xl" testid="duplicates-modal">
      {loading ? (
        <div className="p-10 text-center text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline mr-2" /> Scanning for duplicates…</div>
      ) : groups.length === 0 ? (
        <div className="p-8 text-center text-emerald-700 text-sm font-semibold">
          <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-600" />
          No duplicate entries found in {titleLabel}.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-900">
            <div>
              Found <b>{groups.length}</b> duplicate group(s) with <b>{selectedIds.size}</b> extra entry(s) selected for removal.
            </div>
            <button
              type="button"
              onClick={handleCleanup}
              disabled={deleting || selectedIds.size === 0}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
              data-testid="cleanup-duplicates-submit"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Remove {selectedIds.size} Duplicate{selectedIds.size === 1 ? '' : 's'}
            </button>
          </div>

          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            {groups.map((g) => {
              const p = g.primary;
              const pName = p.student_name || p.name || p.parent_name || '—';
              const pPhone = p.parent_phone || p.phone || '—';
              return (
                <div key={g.key} className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                  <div className="bg-emerald-50/70 px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <span className="inline-block text-[10px] font-black px-2 py-0.5 rounded bg-emerald-600 text-white mr-2">KEEP PRIMARY</span>
                      <span className="font-bold text-[#0F1E33]">{pName}</span>
                      <span className="text-slate-600 ml-2">{pPhone}</span>
                      <span className="text-slate-400 ml-2 font-mono">{p[g.ref_field] || ''}</span>
                    </div>
                    <span className="text-[11px] font-bold text-slate-600">{g.count} matching records</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {(g.duplicates || []).map((d) => (
                      <label key={d.id} className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-rose-50/40 cursor-pointer">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(d.id)}
                            onChange={() => toggleId(d.id)}
                          />
                          <span className="font-mono text-[11px] text-slate-600">{d[g.ref_field] || d.id.slice(0, 8)}</span>
                          <span className="font-semibold text-slate-800 truncate">{d.student_name || d.name || d.parent_name || '—'}</span>
                          <span className="text-slate-500">{d.parent_phone || d.phone}</span>
                          {d.status && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{d.status}</span>}
                          {d.crm_status && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{d.crm_status}</span>}
                        </div>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap">{fmtShortDate(d.created_at)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </OpModal>
  );
};
