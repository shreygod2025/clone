import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFieldReportExportData,
  buildFieldReportCsv,
  buildFieldReportFilename,
  exportFieldReportsCSV,
  exportFieldReportsExcel,
  exportFieldReportsPDF,
} from './fieldReportExport.js';

const SAMPLE_REPORTS = [
  {
    id: 'rep-1',
    user_id: 'u1',
    user_name: 'Bhumi Sanghvi',
    user_email: 'bhumi@oll.co',
    created_at: '2026-12-15T04:30:00+00:00',
    check_in: {
      at: '2026-12-15T04:30:00+00:00',
      latitude: 19.119,
      longitude: 72.846,
      location_label: 'Andheri West, Mumbai',
      notes: 'Started day',
    },
    check_out: {
      at: '2026-12-15T12:00:00+00:00',
      latitude: 19.136,
      longitude: 72.829,
      notes: 'Done for the day',
    },
    distance_km: 12.4,
    school_visits: [
      {
        id: 'v1',
        at: '2026-12-15T06:00:00+00:00',
        school_name: 'St. Xavier\'s High School, "Main"',
        city: 'Mumbai',
        location_label: 'Andheri West',
        board: 'CBSE',
        student_count: '1000-2000',
        fees_range: '₹50k-1L',
        got_entry: 'yes',
        met_with: 'Principal Rao',
        lead_interested: 'yes',
        lead_under_discussion: 'yes',
        followup_mode: 'offline',
        has_robotics: 'no',
        products_interested: ['robotics_lab', 'Composite'],
        sample_given: 'yes',
        sample_product: 'Starter Kit',
        book_samples_given: 'yes',
        book_sample_name: 'AI Book 6',
        book_samples_qty: 3,
        contacts: [{ name: 'Dr. Rao', role: 'Principal', phone: '+919876543210', email: 'rao@school.edu' }],
        notes: 'Interested in 30-kit lab',
        meeting: {
          at: '2026-12-15T06:30:00+00:00',
          report: 'Met principal and coordinator',
          product_problems: 'None',
          next_step: 'Send proposal',
        },
        school_inquiry_id: 'inq-1',
      },
    ],
  },
  {
    id: 'rep-2',
    user_id: 'u2',
    user_name: 'Aarav Mehta',
    user_email: 'aarav@oll.co',
    created_at: '2026-12-16T05:00:00+00:00',
    check_in: {
      at: '2026-12-16T05:00:00+00:00',
      notes: 'Travel only',
    },
    check_out: null,
    distance_km: 3.1,
    school_visits: [],
  },
];

function withDomStubs(fn) {
  const downloads = [];
  const origDocument = globalThis.document;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;

  URL.createObjectURL = (blob) => {
    downloads.push({ blob });
    return 'blob:test-url';
  };
  URL.revokeObjectURL = () => {};

  const body = {
    children: [],
    appendChild(el) { this.children.push(el); },
    removeChild(el) { this.children = this.children.filter((c) => c !== el); },
  };
  globalThis.document = {
    body,
    createElement(tag) {
      assert.equal(tag, 'a');
      const el = {
        style: {},
        click() {
          downloads[downloads.length - 1].href = this.href;
          downloads[downloads.length - 1].download = this.download;
        },
      };
      return el;
    },
  };

  return Promise.resolve()
    .then(() => fn(downloads))
    .finally(() => {
      globalThis.document = origDocument;
      URL.createObjectURL = origCreateObj;
      URL.revokeObjectURL = origRevokeObj;
    });
}

test('buildFieldReportFilename formats clean month and user slug', () => {
  assert.equal(
    buildFieldReportFilename({ monthFilter: '2026-12', userName: 'Bhumi Sanghvi', ext: 'xlsx' }),
    'field-visit-report_2026-12_bhumi-sanghvi.xlsx',
  );
  assert.equal(
    buildFieldReportFilename({ monthFilter: '2026-12', userName: 'all-team', ext: 'csv' }),
    'field-visit-report_2026-12_all-team.csv',
  );
});

test('buildFieldReportExportData aggregates visits, sessions, and team summary', () => {
  const { visitRows, sessionRows, summaryRows, totals } = buildFieldReportExportData(SAMPLE_REPORTS);
  assert.equal(visitRows.length, 2);
  assert.equal(sessionRows.length, 2);
  assert.equal(summaryRows.length, 3); // 2 users + TOTAL
  assert.equal(totals.visits, 1);
  assert.equal(totals.entries, 1);
  assert.equal(totals.interested, 1);
  assert.equal(totals.km, 15.5);

  const visit = visitRows.find((r) => r['Record Type'] === 'School Visit');
  assert.equal(visit['Products Interested'], 'Robotics Lab Setup, Composite');
  assert.equal(visit['Got Entry'], 'Yes');
  assert.equal(visit['Next Step'], 'Send proposal');
});

test('buildFieldReportCsv starts with UTF-8 BOM and escapes quotes/commas', () => {
  const csv = buildFieldReportCsv(SAMPLE_REPORTS);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"St. Xavier\'s High School, ""Main"""'));
  assert.ok(csv.includes('"₹50k-1L"'));
});

test('exportFieldReportsCSV, Excel, and PDF trigger downloadable Blobs', async () => {
  await withDomStubs(async (downloads) => {
    const csvRes = exportFieldReportsCSV(SAMPLE_REPORTS, { monthFilter: '2026-12', userName: 'all-team' });
    assert.equal(csvRes.filename, 'field-visit-report_2026-12_all-team.csv');

    const xlsxRes = await exportFieldReportsExcel(SAMPLE_REPORTS, { monthFilter: '2026-12', userName: 'Bhumi Sanghvi' });
    assert.equal(xlsxRes.filename, 'field-visit-report_2026-12_bhumi-sanghvi.xlsx');

    const pdfRes = await exportFieldReportsPDF(SAMPLE_REPORTS, { monthFilter: '2026-12', userName: 'All Team Members' });
    assert.equal(pdfRes.filename, 'field-visit-report_2026-12_all-team.pdf');

    assert.equal(downloads.length, 3);
    assert.equal(downloads[0].download, 'field-visit-report_2026-12_all-team.csv');
    assert.ok(downloads[0].blob.size > 100);
    assert.equal(downloads[1].download, 'field-visit-report_2026-12_bhumi-sanghvi.xlsx');
    assert.ok(downloads[1].blob.size > 1000);
    assert.equal(downloads[2].download, 'field-visit-report_2026-12_all-team.pdf');
    assert.ok(downloads[2].blob.size > 1000);
  });
});
