/**
 * Field Visit Report export utilities (CSV, Excel .xlsx, PDF).
 * Produces clean, IST-formatted, multi-view downloads from `field_reports` records.
 */
import { OLL_LOGO_B64 } from './ollAssets.js';

export const OLL_PRODUCTS = [
  { id: 'Robotics Foundations - Individual Kit+Book', label: 'Robotics Foundations - Individual Kit+Book' },
  { id: 'Robotics Foundations - Individual Kit with Teacher', label: 'Robotics Foundations - Individual Kit with Teacher' },
  { id: 'Robotics Foundations - Package Lab + Book', label: 'Robotics Foundations - Package Lab + Book' },
  { id: 'Robotics Foundations - Lab + Book with Teacher', label: 'Robotics Foundations - Lab + Book with Teacher' },
  { id: 'Robotics Foundations - Only Lab Kit', label: 'Robotics Foundations - Only Lab Kit' },
  { id: 'Future Skills - ICT Books', label: 'Future Skills - ICT Books' },
  { id: 'Entrepreneurship & Financial Literacy Bootcamp', label: 'Entrepreneurship & Financial Literacy Bootcamp' },
  { id: 'Atal', label: 'Atal (ATL)' },
  { id: 'After school - School Managed Robo Club', label: 'After School - School Managed Robo Club' },
  { id: 'After school - OLL Managed Robo Club', label: 'After School - OLL Managed Robo Club' },
  { id: 'Advance Robotics', label: 'Advance Robotics' },
  { id: 'Grade 9&10 ICSE', label: 'Grade 9&10 ICSE' },
  { id: 'Computational Thinking & AI', label: 'Computational Thinking & AI' },
  { id: 'Composite', label: 'Composite' },
];

export const LEGACY_PRODUCT_LABELS = {
  robotics_lab: 'Robotics Lab Setup',
  individual_kit: 'Individual Robotics Kit',
  stem_curriculum: 'STEM Curriculum Integration',
  after_school: 'After School Program',
  teacher_training: 'Teacher Training',
  future_skills: 'Future Skills (AI/Coding)',
  exhibition: 'Robotics Exhibition',
  competition: 'Robotics Competition',
  techfest_iit_bombay: 'Techfest, IIT Bombay',
};

export const resolveProductLabel = (pid) =>
  OLL_PRODUCTS.find((p) => p.id === pid)?.label || LEGACY_PRODUCT_LABELS[pid] || pid;

export const dayKey = (iso) => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    }
  } catch { /* fallback */ }
  return String(iso).slice(0, 10);
};

const fmtDateTimeIST = (iso) => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
};

const fmtYesNo = (val) => {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'yes') return 'Yes';
  if (s === 'no') return 'No';
  return '';
};

const fmtMode = (val) => {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'online') return 'Online';
  if (s === 'offline') return 'Offline';
  return val ? String(val) : '';
};

const fmtContactsSummary = (contacts = []) =>
  (contacts || [])
    .map((c) => {
      const nameRole = [c?.name, c?.role ? `(${c.role})` : ''].filter(Boolean).join(' ');
      const reach = [c?.phone, c?.email].filter(Boolean).join(' / ');
      return [nameRole, reach].filter(Boolean).join(' - ');
    })
    .filter(Boolean)
    .join('; ');

const sanitizeSlug = (text) =>
  String(text || 'all-team')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'all-team';

export const buildFieldReportFilename = ({ monthFilter = '', userName = 'all-team', ext = 'csv' } = {}) => {
  const monthPart = monthFilter || dayKey(new Date().toISOString()).slice(0, 7) || 'all-dates';
  const userPart = sanitizeSlug(userName);
  return `field-visit-report_${monthPart}_${userPart}.${ext}`;
};

/**
 * Flatten `field_reports` documents into structured tables for CSV, Excel, and PDF exports.
 */
export function buildFieldReportExportData(reports = [], { includeCheckInOnly = true } = {}) {
  const visitRows = [];
  const sessionRows = [];
  const userAgg = new Map();

  const sortedReports = [...(reports || [])].sort((a, b) =>
    String(b?.check_in?.at || b?.created_at || '').localeCompare(String(a?.check_in?.at || a?.created_at || ''))
  );

  for (const r of sortedReports) {
    const ci = r?.check_in || {};
    const co = r?.check_out || null;
    const dateStr = dayKey(ci.at || r?.created_at);
    const userName = r?.user_name || r?.user_email || 'Unknown';
    const userEmail = r?.user_email || '';
    const sessionStatus = co ? 'Closed' : 'Live';
    const distanceKm = Number(r?.distance_km || 0);
    const visits = Array.isArray(r?.school_visits) ? r.school_visits : [];

    const sessionEntries = visits.filter((v) => String(v?.got_entry || '').toLowerCase() === 'yes').length;
    const sessionInterested = visits.filter((v) => String(v?.lead_interested || '').toLowerCase() === 'yes').length;

    sessionRows.push({
      Date: dateStr,
      'Team Member': userName,
      Email: userEmail,
      'Session Status': sessionStatus,
      'Check-In Time': fmtDateTimeIST(ci.at || r?.created_at),
      'Check-In Location': ci.location_label || '',
      'Check-In Latitude': ci.latitude ?? '',
      'Check-In Longitude': ci.longitude ?? '',
      'Check-Out Time': co ? fmtDateTimeIST(co.at) : 'Live / Open',
      'Check-Out Latitude': co?.latitude ?? '',
      'Check-Out Longitude': co?.longitude ?? '',
      'Distance (km)': Number(distanceKm.toFixed(2)),
      'Schools Visited': visits.length,
      'Entries Gained': sessionEntries,
      'Interested Leads': sessionInterested,
      'Check-In Notes': ci.notes || '',
      'End Notes': co?.notes || '',
      'Check-In Photo URL': ci.photo_url || '',
    });

    const uid = r?.user_id || userName;
    if (!userAgg.has(uid)) {
      userAgg.set(uid, {
        name: userName,
        email: userEmail,
        days: new Set(),
        checkIns: 0,
        visits: 0,
        entries: 0,
        interested: 0,
        km: 0,
      });
    }
    const u = userAgg.get(uid);
    if (dateStr) u.days.add(dateStr);
    u.checkIns += 1;
    u.visits += visits.length;
    u.entries += sessionEntries;
    u.interested += sessionInterested;
    u.km += distanceKm;

    if (visits.length === 0) {
      if (includeCheckInOnly) {
        visitRows.push({
          Date: dateStr,
          'Team Member': userName,
          Email: userEmail,
          'Session Status': sessionStatus,
          'Check-In Time': fmtDateTimeIST(ci.at || r?.created_at),
          'Check-In Location': ci.location_label || '',
          'Check-Out Time': co ? fmtDateTimeIST(co.at) : 'Live / Open',
          'Session Distance (km)': Number(distanceKm.toFixed(2)),
          'Record Type': 'Check-In Only (No Visits)',
          'Visit Time': '',
          'School Name': '',
          City: '',
          'Location / Address': '',
          Board: '',
          Students: '',
          'Fees Range': '',
          'Got Entry': '',
          'Met With': '',
          'Lead Interested': '',
          'Under Discussion': '',
          'Follow-up Mode': '',
          'Has Robotics': '',
          'Robotics Provider': '',
          'Products Interested': '',
          'Sample Given': '',
          'Sample Product': '',
          'Book Samples Given': '',
          'Book Sample Name': '',
          'Book Samples Qty': '',
          'Primary Contact Name': '',
          'Primary Contact Role': '',
          'Primary Contact Phone': '',
          'Primary Contact Email': '',
          'All Contacts': '',
          'Visit Notes': ci.notes || '',
          'Meeting Logged At': '',
          'Meeting Report': '',
          'Product Problems': '',
          'Next Step': '',
          'Visit Latitude': '',
          'Visit Longitude': '',
          'Visit Photo URL': '',
          'CRM Inquiry ID': '',
        });
      }
      continue;
    }

    for (const v of visits) {
      const contacts = Array.isArray(v?.contacts) ? v.contacts : [];
      const firstContact = contacts[0] || {};
      const meeting = v?.meeting || null;
      const products = (v?.products_interested || []).map(resolveProductLabel).filter(Boolean).join(', ');

      visitRows.push({
        Date: dateStr,
        'Team Member': userName,
        Email: userEmail,
        'Session Status': sessionStatus,
        'Check-In Time': fmtDateTimeIST(ci.at || r?.created_at),
        'Check-In Location': ci.location_label || '',
        'Check-Out Time': co ? fmtDateTimeIST(co.at) : 'Live / Open',
        'Session Distance (km)': Number(distanceKm.toFixed(2)),
        'Record Type': 'School Visit',
        'Visit Time': fmtDateTimeIST(v?.at),
        'School Name': v?.school_name || '',
        City: v?.city || '',
        'Location / Address': v?.location_label || '',
        Board: v?.board || '',
        Students: v?.student_count || '',
        'Fees Range': v?.fees_range || '',
        'Got Entry': fmtYesNo(v?.got_entry),
        'Met With': v?.met_with || '',
        'Lead Interested': fmtYesNo(v?.lead_interested),
        'Under Discussion': fmtYesNo(v?.lead_under_discussion),
        'Follow-up Mode': fmtMode(v?.followup_mode),
        'Has Robotics': fmtYesNo(v?.has_robotics),
        'Robotics Provider': v?.robotics_provider || '',
        'Products Interested': products,
        'Sample Given': fmtYesNo(v?.sample_given),
        'Sample Product': v?.sample_product || '',
        'Book Samples Given': fmtYesNo(v?.book_samples_given),
        'Book Sample Name': v?.book_sample_name || '',
        'Book Samples Qty': v?.book_samples_qty ?? '',
        'Primary Contact Name': firstContact.name || '',
        'Primary Contact Role': firstContact.role || '',
        'Primary Contact Phone': firstContact.phone || '',
        'Primary Contact Email': firstContact.email || '',
        'All Contacts': fmtContactsSummary(contacts),
        'Visit Notes': v?.notes || '',
        'Meeting Logged At': meeting?.at ? fmtDateTimeIST(meeting.at) : '',
        'Meeting Report': meeting?.report || '',
        'Product Problems': meeting?.product_problems || '',
        'Next Step': meeting?.next_step || '',
        'Visit Latitude': v?.latitude ?? '',
        'Visit Longitude': v?.longitude ?? '',
        'Visit Photo URL': v?.photo_url || '',
        'CRM Inquiry ID': v?.school_inquiry_id || '',
      });
    }
  }

  const summaryRows = Array.from(userAgg.values())
    .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name))
    .map((u) => ({
      'Team Member': u.name,
      Email: u.email,
      'Days on Field': u.days.size,
      'Check-Ins': u.checkIns,
      'Schools Visited': u.visits,
      'Entries Gained': u.entries,
      'Entry Rate (%)': u.visits > 0 ? Number(((u.entries / u.visits) * 100).toFixed(1)) : 0,
      'Interested Leads': u.interested,
      'Interest Rate (%)': u.visits > 0 ? Number(((u.interested / u.visits) * 100).toFixed(1)) : 0,
      'Total Distance (km)': Number(u.km.toFixed(2)),
    }));

  const totals = {
    days: new Set(sessionRows.map((s) => s.Date).filter(Boolean)).size,
    checkIns: sessionRows.length,
    visits: summaryRows.reduce((s, r) => s + r['Schools Visited'], 0),
    entries: summaryRows.reduce((s, r) => s + r['Entries Gained'], 0),
    interested: summaryRows.reduce((s, r) => s + r['Interested Leads'], 0),
    km: Number(summaryRows.reduce((s, r) => s + r['Total Distance (km)'], 0).toFixed(2)),
  };

  if (summaryRows.length > 1) {
    summaryRows.push({
      'Team Member': 'TOTAL',
      Email: '',
      'Days on Field': totals.days,
      'Check-Ins': totals.checkIns,
      'Schools Visited': totals.visits,
      'Entries Gained': totals.entries,
      'Entry Rate (%)': totals.visits > 0 ? Number(((totals.entries / totals.visits) * 100).toFixed(1)) : 0,
      'Interested Leads': totals.interested,
      'Interest Rate (%)': totals.visits > 0 ? Number(((totals.interested / totals.visits) * 100).toFixed(1)) : 0,
      'Total Distance (km)': totals.km,
    });
  }

  return { visitRows, sessionRows, summaryRows, totals };
}

const escapeCsvCell = (val) => {
  const s = val === null || val === undefined ? '' : String(val);
  return `"${s.replace(/"/g, '""')}"`;
};

export function buildFieldReportCsv(reports = []) {
  const { visitRows } = buildFieldReportExportData(reports, { includeCheckInOnly: true });
  if (visitRows.length === 0) return '';
  const headers = Object.keys(visitRows[0]);
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...visitRows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportFieldReportsCSV(reports = [], { monthFilter = '', userName = 'all-team' } = {}) {
  const data = buildFieldReportExportData(reports, { includeCheckInOnly: true });
  const csv = buildFieldReportCsv(reports);
  if (!csv) {
    throw new Error('No field reports available to export');
  }
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const filename = buildFieldReportFilename({ monthFilter, userName, ext: 'csv' });
  triggerBlobDownload(blob, filename);
  return { filename, ...data.totals, rowCount: data.visitRows.length };
}

const autoFitSheetColumns = (XLSX, rows) => {
  if (!rows || rows.length === 0) return [];
  const keys = Object.keys(rows[0]);
  return keys.map((key) => ({
    wch: Math.min(42, Math.max(key.length + 2, ...rows.map((r) => String(r[key] ?? '').length + 1))),
  }));
};

export async function exportFieldReportsExcel(reports = [], { monthFilter = '', userName = 'all-team' } = {}) {
  const { visitRows, sessionRows, summaryRows, totals } = buildFieldReportExportData(reports, {
    includeCheckInOnly: true,
  });
  if (sessionRows.length === 0) {
    throw new Error('No field reports available to export');
  }
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  const wsVisits = XLSX.utils.json_to_sheet(visitRows);
  wsVisits['!cols'] = autoFitSheetColumns(XLSX, visitRows);
  XLSX.utils.book_append_sheet(wb, wsVisits, 'School Visits');

  const wsSessions = XLSX.utils.json_to_sheet(sessionRows);
  wsSessions['!cols'] = autoFitSheetColumns(XLSX, sessionRows);
  XLSX.utils.book_append_sheet(wb, wsSessions, 'Check-In Sessions');

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = autoFitSheetColumns(XLSX, summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Team Summary');

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const filename = buildFieldReportFilename({ monthFilter, userName, ext: 'xlsx' });
  triggerBlobDownload(blob, filename);
  return { filename, ...totals, rowCount: visitRows.length };
}

export async function exportFieldReportsPDF(reports = [], { monthFilter = '', userName = 'All Team Members' } = {}) {
  const { visitRows, summaryRows, totals } = buildFieldReportExportData(reports, {
    includeCheckInOnly: false,
  });
  const allData = buildFieldReportExportData(reports, { includeCheckInOnly: true });
  if (allData.sessionRows.length === 0) {
    throw new Error('No field reports available to export');
  }

  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable =
    typeof autoTableModule.default === 'function'
      ? autoTableModule.default
      : autoTableModule.default?.default;
  if (typeof autoTable !== 'function') {
    throw new Error('PDF table generator could not be loaded');
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 28;

  // Header band
  doc.setFillColor(30, 58, 95);
  doc.rect(0, 0, pageW, 74, 'F');
  try {
    doc.addImage(OLL_LOGO_B64, 'PNG', M, 20, 56, 31);
  } catch { /* non-blocking if image fails */ }

  const titleX = M + 68;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Field Visit Report', titleX, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Month: ${monthFilter || 'All'}  ·  Team Member: ${userName || 'All Team Members'}`, titleX, 52);
  doc.setFontSize(8.5);
  doc.text(`Generated ${fmtDateTimeIST(new Date().toISOString())} IST`, pageW - M, 34, { align: 'right' });
  doc.text(
    `Days: ${totals.days} · Check-Ins: ${totals.checkIns} · Visits: ${totals.visits} · Entries: ${totals.entries} · Interested: ${totals.interested} · ${totals.km} km`,
    pageW - M,
    52,
    { align: 'right' },
  );

  let y = 92;

  // Team Summary section (when multiple team members or summary exists)
  if (summaryRows.length > 0) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('Team Summary', M, y);
    y += 6;

    autoTable(doc, {
      startY: y,
      head: [['Team Member', 'Days', 'Check-Ins', 'Schools Visited', 'Entries Gained', 'Entry %', 'Interested', 'Interest %', 'Distance (km)']],
      body: summaryRows.map((r) => [
        r['Team Member'],
        r['Days on Field'],
        r['Check-Ins'],
        r['Schools Visited'],
        r['Entries Gained'],
        `${r['Entry Rate (%)']}%`,
        r['Interested Leads'],
        `${r['Interest Rate (%)']}%`,
        r['Total Distance (km)'],
      ]),
      theme: 'striped',
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [16, 185, 129], textColor: 255, fontStyle: 'bold' },
      margin: { left: M, right: M },
    });
    y = doc.lastAutoTable.finalY + 16;
  }

  // School Visits detail table
  if (y > pageH - 120) {
    doc.addPage();
    y = M;
  }
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`School Visits (${visitRows.length})`, M, y);
  y += 6;

  const visitBody = visitRows.length > 0
    ? visitRows.map((r) => [
        r.Date,
        r['Team Member'],
        r['School Name'],
        r.City || '—',
        r.Board || '—',
        r['Got Entry'] || '—',
        r['Met With'] || '—',
        r['Lead Interested'] || '—',
        r['Has Robotics'] ? `${r['Has Robotics']}${r['Robotics Provider'] ? ` (${r['Robotics Provider']})` : ''}` : '—',
        r['Primary Contact Phone'] || r['Primary Contact Name'] || '—',
        r['Products Interested'] || '—',
        r['Next Step'] || r['Visit Notes'] || '—',
      ])
    : [['—', '—', 'No school visits logged in this filter window', '—', '—', '—', '—', '—', '—', '—', '—', '—']];

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Member', 'School', 'City', 'Board', 'Entry', 'Met With', 'Interested', 'Robotics', 'Contact', 'Products', 'Next Step / Notes']],
    body: visitBody,
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 3, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 54 },
      2: { cellWidth: 96 },
      10: { cellWidth: 85 },
      11: { cellWidth: 95 },
    },
    margin: { left: M, right: M },
  });

  // Page footer
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`OLL Field Reports · Page ${i} of ${totalPages}`, pageW - M, pageH - 12, { align: 'right' });
  }

  const filename = buildFieldReportFilename({
    monthFilter,
    userName: userName === 'All Team Members' ? 'all-team' : userName,
    ext: 'pdf',
  });
  triggerBlobDownload(doc.output('blob'), filename);
  return { filename, ...totals, rowCount: visitRows.length };
}
