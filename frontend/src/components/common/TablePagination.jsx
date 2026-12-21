import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

/**
 * Slice a list for client-side pagination with safe page clamping.
 */
export function paginateList(items = [], currentPage = 1, pageSize = 20) {
  const total = Array.isArray(items) ? items.length : 0;
  if (total === 0) return { pageItems: [], totalPages: 1, safePage: 1 };
  if (pageSize === 'all') return { pageItems: items, totalPages: 1, safePage: 1 };
  const size = Math.max(1, Number(pageSize) || 20);
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = (safePage - 1) * size;
  return {
    pageItems: items.slice(start, start + size),
    totalPages,
    safePage,
  };
}

/**
 * Reusable pagination bar with page-size selector and page navigation controls.
 */
export default function TablePagination({
  totalItems = 0,
  currentPage = 1,
  pageSize = 20,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [20, 50, 100],
  itemLabel = 'records',
  testIdPrefix = 'table',
  position = 'bottom',
  className = '',
}) {
  if (!totalItems || totalItems <= 0) return null;

  const isAll = pageSize === 'all';
  const size = isAll ? totalItems : Math.max(1, Number(pageSize) || 20);
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(totalItems / size));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = isAll ? 1 : (safePage - 1) * size + 1;
  const endIdx = isAll ? totalItems : Math.min(safePage * size, totalItems);
  const isTop = position === 'top';
  const tid = (suffix) => (isTop ? `${testIdPrefix}-top-${suffix}` : `${testIdPrefix}-${suffix}`);

  const containerCls = isTop
    ? `flex items-center justify-between flex-wrap gap-3 bg-white px-4 py-2.5 border-b border-slate-200 text-xs ${className}`
    : `flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr] items-center gap-3 bg-white px-4 py-3 border-t border-slate-200 text-xs ${className}`;

  return (
    <div
      className={containerCls}
      data-testid={isTop ? `${testIdPrefix}-pagination-top` : `${testIdPrefix}-pagination`}
    >
      <div className="flex items-center gap-3 flex-wrap text-slate-600 sm:justify-self-start">
        <span>
          Showing <span className="font-bold text-slate-800">{startIdx}</span> to{' '}
          <span className="font-bold text-slate-800">{endIdx}</span> of{' '}
          <span className="font-bold text-slate-800">{totalItems}</span> {itemLabel}
        </span>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                const v = e.target.value === 'all' ? 'all' : Number(e.target.value);
                onPageSizeChange(v);
              }}
              className="h-7 px-2 border border-slate-200 rounded-md text-xs bg-white font-medium text-slate-700"
              data-testid={tid('page-size')}
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
              <option value="all">All ({totalItems})</option>
            </select>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className={`flex items-center gap-1 ${isTop ? 'ml-auto' : 'sm:justify-self-center'}`}>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(1)}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition"
            title="First page"
            data-testid={tid('page-first')}
          >
            <ChevronsLeft className="w-4 h-4 text-slate-600" />
          </button>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition flex items-center gap-1 font-medium text-slate-700"
            data-testid={tid('page-prev')}
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Previous
          </button>
          <span className="px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium whitespace-nowrap">
            Page <span className="font-bold text-indigo-700">{safePage}</span> of <span className="font-bold">{totalPages}</span>
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition flex items-center gap-1 font-medium text-slate-700"
            data-testid={tid('page-next')}
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(totalPages)}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition"
            title="Last page"
            data-testid={tid('page-last')}
          >
            <ChevronsRight className="w-4 h-4 text-slate-600" />
          </button>
        </div>
      )}
    </div>
  );
}
