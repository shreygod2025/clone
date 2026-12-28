/**
 * Format Edupreneur webinar date (YYYY-MM-DD) and time (HH:MM) cleanly in IST.
 */

export function formatWebinarDate(dateStr, isoStr = '') {
  const raw = (dateStr || '').trim();
  let yyyyMmDd = raw;
  if (!yyyyMmDd && isoStr) {
    const m = String(isoStr).match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) yyyyMmDd = m[1];
  }
  if (!yyyyMmDd) return '';
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return yyyyMmDd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(d.getTime())) return yyyyMmDd;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatWebinarTime(timeStr, isoStr = '') {
  let hhmm = (timeStr || '').trim();
  if (!hhmm && isoStr) {
    const m = String(isoStr).match(/T(\d{2}:\d{2})/);
    if (m) hhmm = m[1];
  }
  if (!hhmm) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const mins = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(mins)) return `${hhmm} IST`;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period} IST`;
}

export function formatWebinarSchedule(dateStr, timeStr, isoStr = '') {
  const d = formatWebinarDate(dateStr, isoStr);
  const t = formatWebinarTime(timeStr, isoStr);
  if (d && t) return `${d} · ${t}`;
  return d || t || '';
}
