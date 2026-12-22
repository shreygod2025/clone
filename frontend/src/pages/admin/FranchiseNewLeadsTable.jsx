import React, { useState, useEffect } from 'react';
import { Calendar, Edit, Trash2, Check, X } from 'lucide-react';

export const FRANCHISE_BUDGET_OPTIONS = [
  '₹50,000',
  '₹1,00,000',
  '₹1,50,000',
  '₹2,00,000',
  '₹2,50,000',
  '₹2.5 Lakhs',
  '₹3,00,000',
  '₹5,00,000',
];

export const InlineBudgetCell = ({ leadId, value, onSave, testid }) => {
  const current = (value || '').trim();
  const [editingCustom, setEditingCustom] = useState(false);
  const [customVal, setCustomVal] = useState(current);

  useEffect(() => {
    setCustomVal((value || '').trim());
    setEditingCustom(false);
  }, [leadId, value]);

  const commitCustom = () => {
    const trimmed = (customVal || '').trim();
    setEditingCustom(false);
    if (trimmed && trimmed !== current) {
      onSave(leadId, { investment_budget: trimmed });
    }
  };

  if (editingCustom) {
    return (
      <div className="flex items-center gap-1 min-w-[125px]">
        <input
          type="text"
          value={customVal}
          onChange={(e) => setCustomVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCustom();
            } else if (e.key === 'Escape') {
              setCustomVal(current);
              setEditingCustom(false);
            }
          }}
          placeholder="e.g. ₹4,00,000"
          autoFocus
          className="h-7 px-1.5 text-xs border border-indigo-400 rounded-md bg-white w-[95px] focus:outline-none"
          data-testid={testid ? `${testid}-custom-input` : undefined}
        />
        <button
          type="button"
          onClick={commitCustom}
          className="h-7 px-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-700"
          title="Save budget"
          data-testid={testid ? `${testid}-custom-save` : undefined}
        >
          <Check className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => {
            setCustomVal(current);
            setEditingCustom(false);
          }}
          className="h-7 px-1 rounded text-slate-400 hover:text-slate-600"
          title="Cancel"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }

  const options = current && !FRANCHISE_BUDGET_OPTIONS.includes(current)
    ? [current, ...FRANCHISE_BUDGET_OPTIONS]
    : FRANCHISE_BUDGET_OPTIONS;

  return (
    <select
      value={current}
      onChange={(e) => {
        const next = e.target.value;
        if (next === '__custom__') {
          setCustomVal(current);
          setEditingCustom(true);
        } else if (next !== current) {
          onSave(leadId, { investment_budget: next });
        }
      }}
      className="h-7 px-1.5 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-700 shadow-sm min-w-[110px] max-w-[140px] cursor-pointer hover:border-indigo-300 focus:border-indigo-400 focus:outline-none"
      data-testid={testid}
    >
      {!current && <option value="">— Select —</option>}
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
      <option value="__custom__">+ Custom...</option>
    </select>
  );
};

const FRANCHISE_NEW_STATUS_OPTIONS = [
  { value: 'new',            label: 'New',            color: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'interested',     label: 'Interested',     color: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  { value: 'not_interested', label: 'Not Interested', color: 'bg-rose-50 text-rose-700 border-rose-200' },
  { value: 'no_answer',      label: 'No Answer',      color: 'bg-amber-100 text-amber-700 border-amber-200' },
  { value: 'follow_up',      label: 'Follow-up',      color: 'bg-teal-100 text-teal-700 border-teal-200' },
  { value: 'demo_scheduled', label: 'Demo Scheduled', color: 'bg-purple-100 text-purple-700 border-purple-200' },
  { value: 'converted',      label: 'Converted',      color: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  { value: 'lost',           label: 'Lost',           color: 'bg-rose-100 text-rose-700 border-rose-200' },
  { value: 'archived',       label: 'Archived',       color: 'bg-slate-200 text-slate-700 border-slate-300' },
];

// Excel-like table styles matching AdminTelecalling
const CELL = 'px-2.5 py-1.5 border-r border-slate-200 border-b align-middle text-slate-800 bg-white';
const HEAD = 'px-2.5 py-2 text-left border-r border-slate-200 border-b bg-slate-100 text-[11px] uppercase font-bold text-slate-600 whitespace-nowrap tracking-wider sticky top-0 z-10 shadow-[0_1px_0_0_#cbd5e1]';

const YN = ({ value, onChange, testid }) => (
  <div className="flex items-center justify-center gap-1" data-testid={testid}>
    {['yes', 'no'].map((v) => {
      const active = value === v;
      return (
        <button
          key={v}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange(active ? '' : v);
          }}
          className={`w-9 h-6 text-[10px] font-bold uppercase rounded border transition ${
            active
              ? v === 'yes'
                ? 'bg-emerald-100 text-emerald-700 border-emerald-500'
                : 'bg-rose-100 text-rose-700 border-rose-500'
              : 'border-slate-200 text-slate-400 hover:border-slate-400'
          }`}
        >
          {v}
        </button>
      );
    })}
  </div>
);

const FranchiseNewLeadRow = React.memo(({
  lead,
  idx,
  isManager,
  showAddedBy = false,
  assignees,
  selected,
  onToggleSelected,
  onInlinePatch,
  onOpenDetails,
  onOpenScheduleDemo,
  onOpenEdit,
  onOpenDelete,
}) => {
  const [note, setNote] = useState(lead.notes || '');
  const [followup, setFollowup] = useState(
    lead.next_followup_at ? lead.next_followup_at.slice(0, 16) : ''
  );

  useEffect(() => {
    setNote(lead.notes || '');
  }, [lead.id, lead.notes]);

  useEffect(() => {
    setFollowup(lead.next_followup_at ? lead.next_followup_at.slice(0, 16) : '');
  }, [lead.id, lead.next_followup_at]);

  const statusMeta =
    FRANCHISE_NEW_STATUS_OPTIONS.find((s) => s.value === (lead.status || 'new')) ||
    FRANCHISE_NEW_STATUS_OPTIONS[0];

  const createdAt = lead.created_at
    ? new Date(lead.created_at).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      })
    : '—';

  const commitNote = () => {
    if (note !== (lead.notes || '')) {
      onInlinePatch(lead.id, { notes: note });
    }
  };

  const initialFollowup = lead.next_followup_at ? lead.next_followup_at.slice(0, 16) : '';
  const commitFollowup = (val = followup) => {
    if (val && val !== initialFollowup) {
      onInlinePatch(lead.id, {
        followup_scheduled: true,
        next_followup_at: val,
      });
    }
  };

  return (
    <tr
      className={`hover:bg-slate-50 text-xs transition-colors ${selected ? 'bg-indigo-50/70' : ''}`}
      data-testid={`franchise-tc-row-${lead.id}`}
    >
      {/* Checkbox */}
      <td className={`${CELL} w-10 min-w-[40px] text-center`}>
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelected}
          className="rounded cursor-pointer"
          aria-label={`Select ${lead.name || lead.phone}`}
        />
      </td>

      {/* Row # */}
      <td className={`${CELL} text-slate-400 font-mono w-10 min-w-[40px] text-center`}>
        {idx + 1}
      </td>

      {/* Contact */}
      <td className={`${CELL} min-w-[170px]`}>
        <button
          type="button"
          onClick={() => onOpenDetails(lead)}
          className="font-semibold text-slate-800 hover:text-indigo-600 text-left break-words"
        >
          {lead.name || <span className="text-slate-400 italic">—</span>}
        </button>
        <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
          <span className="inline-block font-bold text-[9px] text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded">
            Franchise
          </span>
          {lead.occupation && <span className="truncate max-w-[110px]">{lead.occupation}</span>}
          {lead.source && <span className="text-slate-400">• {lead.source}</span>}
        </div>
      </td>

      {/* Phone */}
      <td className={`${CELL} font-mono min-w-[130px] whitespace-nowrap`}>
        {lead.phone ? (
          <a href={`tel:${lead.phone}`} className="text-indigo-700 font-semibold hover:underline">
            {lead.phone}
          </a>
        ) : (
          <span className="text-slate-400 italic">—</span>
        )}
      </td>

      {/* Email */}
      <td className={`${CELL} min-w-[160px] whitespace-nowrap`}>
        {lead.email ? (
          <a href={`mailto:${lead.email}`} className="text-indigo-600 hover:underline">
            {lead.email}
          </a>
        ) : (
          <span className="text-slate-400 italic">—</span>
        )}
      </td>

      {/* City */}
      <td className={`${CELL} min-w-[115px]`}>
        {lead.city || <span className="text-slate-400 italic">—</span>}
      </td>

      {/* Budget (inline editable) */}
      <td className={`${CELL} min-w-[125px] whitespace-nowrap`}>
        <InlineBudgetCell
          leadId={lead.id}
          value={lead.investment_budget}
          onSave={onInlinePatch}
          testid={`franchise-tc-budget-${lead.id}`}
        />
      </td>

      {/* Date Added */}
      <td className={`${CELL} text-slate-500 whitespace-nowrap min-w-[95px]`}>
        {createdAt}
      </td>

      {/* Added By (dummy account only) */}
      {showAddedBy && (
        <td
          className={`${CELL} text-slate-700 min-w-[140px] max-w-[180px]`}
          data-testid={`franchise-new-added-by-${lead.id}`}
          title={lead.added_by_display || lead.added_by_name || lead.created_by_name || '—'}
        >
          <span className="inline-block truncate max-w-[165px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[11px]">
            {lead.added_by_display || lead.added_by_name || lead.created_by_name || '—'}
          </span>
        </td>
      )}

      {/* Status (inline editable dropdown) */}
      <td className={`${CELL} min-w-[130px]`}>
        <select
          value={lead.status || 'new'}
          onChange={(e) => {
            const nextStatus = e.target.value;
            const patch = { status: nextStatus };
            if (nextStatus === 'interested') {
              patch.lead_interested = 'yes';
              patch.call_picked = 'yes';
            } else if (nextStatus === 'not_interested') {
              patch.lead_interested = 'no';
              patch.call_picked = 'yes';
            } else if (nextStatus === 'no_answer') {
              patch.call_picked = 'no';
            }
            onInlinePatch(lead.id, patch);
          }}
          className={`h-7 px-2 rounded-md border text-[11px] font-semibold whitespace-nowrap shadow-sm w-full ${statusMeta.color}`}
          data-testid={`franchise-tc-status-${lead.id}`}
        >
          {FRANCHISE_NEW_STATUS_OPTIONS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </td>

      {/* Call Picked? Y/N */}
      <td className={`${CELL} min-w-[95px] text-center`}>
        <YN
          value={lead.call_picked}
          onChange={(v) => onInlinePatch(lead.id, { call_picked: v })}
          testid={`franchise-tc-picked-${lead.id}`}
        />
      </td>

      {/* Lead Interested? Y/N */}
      <td className={`${CELL} min-w-[95px] text-center`}>
        <YN
          value={lead.lead_interested}
          onChange={(v) => {
            const patch = { lead_interested: v };
            if (v === 'yes') {
              patch.call_picked = 'yes';
              patch.status = 'interested';
            }
            onInlinePatch(lead.id, patch);
          }}
          testid={`franchise-tc-interested-${lead.id}`}
        />
      </td>

      {/* Inline Note */}
      <td className={`${CELL} min-w-[230px]`}>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={commitNote}
          rows={2}
          placeholder="Add note..."
          className="w-full text-xs p-1.5 border border-slate-200 rounded-md bg-slate-50/50 hover:bg-white focus:bg-white focus:border-indigo-400 focus:outline-none transition resize-y min-h-[36px]"
          data-testid={`franchise-tc-note-${lead.id}`}
        />
      </td>

      {/* Follow-up */}
      <td className={`${CELL} min-w-[175px]`}>
        <div className="flex items-center gap-1">
          <input
            type="datetime-local"
            value={followup}
            onChange={(e) => setFollowup(e.target.value)}
            onBlur={() => commitFollowup(followup)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitFollowup(followup);
              }
            }}
            className="h-7 px-1.5 text-[11px] border border-slate-200 rounded-md bg-white w-full focus:border-indigo-400 focus:outline-none"
            data-testid={`franchise-tc-followup-${lead.id}`}
          />
          {followup && followup !== initialFollowup && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commitFollowup(followup)}
              className="h-7 px-2 rounded-md bg-teal-600 hover:bg-teal-700 text-white text-[10px] font-bold shrink-0"
              title="Save follow-up & move to Follow Up"
              data-testid={`franchise-tc-followup-save-${lead.id}`}
            >
              Set
            </button>
          )}
        </div>
      </td>

      {/* Assignee */}
      {isManager && (
        <td className={`${CELL} min-w-[150px]`}>
          <select
            value={lead.assigned_to || ''}
            onChange={(e) =>
              onInlinePatch(lead.id, { assigned_to: e.target.value || '' })
            }
            className="text-xs h-7 px-2 border border-slate-200 rounded-md bg-white w-full max-w-[150px] shadow-sm"
            data-testid={`franchise-tc-assigned-${lead.id}`}
          >
            <option value="">Unassigned</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name || a.email}
              </option>
            ))}
          </select>
        </td>
      )}

      {/* Quick Actions */}
      <td className={`${CELL} min-w-[95px] text-center whitespace-nowrap`}>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onOpenScheduleDemo(lead)}
            className="p-1.5 rounded text-amber-600 hover:bg-amber-50 transition"
            title="Schedule Demo"
          >
            <Calendar className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onOpenEdit(lead)}
            className="p-1.5 rounded text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition"
            title="Edit Lead"
          >
            <Edit className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onOpenDelete(lead)}
            className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
            title="Delete Lead"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

export default function FranchiseNewLeadsTable({
  leads,
  pageOffset = 0,
  isManager,
  showAddedBy = false,
  assignees,
  selectedLeadIds,
  onToggleSelect,
  onToggleSelectAll,
  onInlinePatch,
  onOpenDetails,
  onOpenScheduleDemo,
  onOpenEdit,
  onOpenDelete,
}) {
  const allSelected =
    leads.length > 0 && leads.every((l) => selectedLeadIds.includes(l.id));

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="overflow-x-auto max-h-[calc(100vh-225px)] min-h-[420px]">
        <table
          className="w-full min-w-[1480px] text-xs border-collapse divide-y divide-slate-200"
          data-testid="franchise-new-leads-tc-table"
        >
          <thead>
            <tr>
              <th className={`${HEAD} w-10 min-w-[40px] text-center`}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={onToggleSelectAll}
                  className="rounded cursor-pointer"
                  aria-label="Select all new leads"
                />
              </th>
              <th className={`${HEAD} w-10 min-w-[40px] text-center`}>#</th>
              <th className={`${HEAD} min-w-[170px]`}>Contact</th>
              <th className={`${HEAD} min-w-[130px]`}>Phone</th>
              <th className={`${HEAD} min-w-[160px]`}>Email</th>
              <th className={`${HEAD} min-w-[115px]`}>City</th>
              <th className={`${HEAD} min-w-[105px]`}>Budget</th>
              <th className={`${HEAD} min-w-[95px]`}>Date Added</th>
              {showAddedBy && <th className={`${HEAD} min-w-[140px]`}>Added By</th>}
              <th className={`${HEAD} min-w-[130px]`}>Status</th>
              <th className={`${HEAD} min-w-[95px] text-center`}>Picked?</th>
              <th className={`${HEAD} min-w-[95px] text-center`}>Interested?</th>
              <th className={`${HEAD} min-w-[230px]`}>Note</th>
              <th className={`${HEAD} min-w-[155px]`}>Follow-up</th>
              {isManager && <th className={`${HEAD} min-w-[150px]`}>Assignee</th>}
              <th className={`${HEAD} min-w-[95px] text-center`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((lead, idx) => (
              <FranchiseNewLeadRow
                key={lead.id}
                lead={lead}
                idx={pageOffset + idx}
                isManager={isManager}
                showAddedBy={showAddedBy}
                assignees={assignees}
                selected={selectedLeadIds.includes(lead.id)}
                onToggleSelected={() => onToggleSelect(lead.id)}
                onInlinePatch={onInlinePatch}
                onOpenDetails={onOpenDetails}
                onOpenScheduleDemo={onOpenScheduleDemo}
                onOpenEdit={onOpenEdit}
                onOpenDelete={onOpenDelete}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
