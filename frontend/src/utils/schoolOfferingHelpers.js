// Helpers for resolving, merging, filtering, and displaying offerings & cross-stage
// relationships when the same school selects new offerings across same or different stages.

export const SCHOOL_STAGE_META = {
  new: { label: 'New Leads', color: 'bg-blue-500', tab: 'new' },
  meeting_done: { label: 'Meeting Done', color: 'bg-purple-500', tab: 'meeting_done' },
  converted: { label: 'Converted', color: 'bg-orange-500', tab: 'converted' },
  active: { label: 'Active Schools', color: 'bg-green-500', tab: 'active' },
  renewal_meeting: { label: 'Renewal Meeting', color: 'bg-teal-500', tab: 'renewal_meeting' },
  renewed: { label: 'Renewed', color: 'bg-emerald-500', tab: 'renewed' },
  lost: { label: 'Lost', color: 'bg-red-500', tab: 'lost' },
  lost_lead: { label: 'Lost Lead', color: 'bg-red-400', tab: 'lost' },
  lost_customer: { label: 'Lost Customer', color: 'bg-red-600', tab: 'lost' },
  archived: { label: 'Archived', color: 'bg-slate-400', tab: 'archived' },
};

const KNOWN_FUNNEL_LABELS = {
  'robotics-curriculum-kits': 'Robotics Curriculum with Take-home Kits & Books',
  'robotics-lab-setup': 'Robotics Curriculum with Lab Setup & Books',
  'robotics-exhibition-prep': 'Robotics Exhibition Preparation',
  'host-robotics-exhibition': 'Host a Robotics Exhibition in Your School',
  'iit-bombay-competitions': 'Participate in Robotics Competitions at IIT Bombay',
  'robotics-competition-prep': 'Preparation for Robotics Competitions',
  'icse-group3-kits': 'Grade 9 & 10 ICSE Group 3 Subject Kits',
  'afterschool-robotics': 'Afterschool Robotics Classes',
  'robotics-summer-camp': 'Robotics Summer Camp',
  'robotics-ai-seminar': 'Robotics & AI Seminar for Students',
  'robotics-books': 'Robotics Books',
  'robotics-kits': 'Robotics Kits',
  'vibe-coding-seminar': 'Vibe Coding Seminar',
  'coding-afterschool': 'Coding & Logic Building After School Classes',
  'coding-summer-camp': 'Coding Summer Camp',
  'ai-center-excellence': 'Launch an AI Center for Excellence',
  'agentic-ai-workshop': 'Agentic AI Workshop for Students',
  'ai-seminar': 'AI Seminar',
  'agentic-ai-summer-camp': 'Agentic AI Summer Camp',
  'ai-services-agency-course': 'Start AI Services Agency Course',
  'entrepreneurship-workshop': 'Entrepreneurship 3 Day Workshop',
  'skill-titans-olympiad': 'Skill Titans TV Show & Entrepreneurship Olympiad',
  'fl-curriculum': 'Financial Literacy & Entrepreneurship Program',
  'ecell-opening': 'E-Cell Opening in School',
  'fl-summer-camp': 'Financial Literacy & Entrepreneurship Summer Camp',
};

export const OFFERING_REQUEST_STATUS_META = {
  new_request: { label: 'New Request', badge: 'bg-amber-100 text-amber-800 border-amber-300' },
  proposal_sent: { label: 'Proposal Sent', badge: 'bg-blue-100 text-blue-800 border-blue-200' },
  meeting_done: { label: 'Meeting Done', badge: 'bg-purple-100 text-purple-800 border-purple-200' },
  approved: { label: 'Approved / Converted', badge: 'bg-orange-100 text-orange-800 border-orange-200' },
  active: { label: 'Active', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  declined: { label: 'Declined', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export const hasPendingNewOffering = (inquiry) => {
  if (!inquiry) return false;
  if (inquiry.has_new_offering) return true;
  return Array.isArray(inquiry.offering_requests)
    && inquiry.offering_requests.some((r) => r && r.status === 'new_request');
};

const DUMMY_PHONES = new Set(['987654321', '1234567890', '0123456789', '9999999999', '0000000000']);
const GENERIC_SCHOOL_WORDS = new Set([
  'school', 'schools', 'public', 'international', 'high', 'higher', 'secondary',
  'senior', 'academy', 'convent', 'english', 'medium', 'the', 'and', 'for', 'of',
  'in', 'hr', 'sec', 'jr', 'college', 'vidyalaya', 'mandir', 'niketan', 'institution',
]);
const CITY_ALIAS_GROUPS = [
  ['bangalore', 'bengaluru', 'blr'],
  ['bombay', 'mumbai'],
  ['madras', 'chennai'],
  ['calcutta', 'kolkata'],
  ['poona', 'pune'],
  ['gurgaon', 'gurugram'],
  ['ahmedabad', 'amdmedad', 'ahmadabad'],
  ['hisar', 'hissar', 'हिसार'],
];
const MAJOR_CITIES = new Set([
  'mumbai', 'delhi', 'new delhi', 'bengaluru', 'bangalore', 'hyderabad',
  'chennai', 'kolkata', 'pune', 'jaipur', 'ahmedabad', 'amdmedad', 'surat',
  'vadodara', 'rajkot', 'nagpur', 'nashik', 'thane', 'navi mumbai', 'indore',
  'bhopal', 'lucknow', 'kanpur', 'patna', 'chandigarh', 'ludhiana', 'patiala',
  'jalandhar', 'amritsar', 'gurugram', 'gurgaon', 'noida', 'faridabad',
  'ghaziabad', 'kochi', 'coimbatore', 'madurai', 'visakhapatnam', 'guwahati',
  'bhubaneswar', 'ranchi', 'raipur', 'dehradun', 'udaipur', 'jodhpur', 'kota',
  'hisar', 'gandhinagar', 'shimoga', 'mysore', 'mysuru', 'mangalore',
]);

export const normalizePhoneKey = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  const key = digits.length >= 10 ? digits.slice(-10) : (digits.length >= 7 ? digits : '');
  if (!key || DUMMY_PHONES.has(key) || new Set(key).size <= 2) return '';
  return key;
};

export const normalizeSchoolName = (name) =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const normalizeBaseSchoolName = (name) => {
  let raw = String(name || '').trim();
  if (raw.includes(',')) {
    const prefix = raw.split(',', 1)[0].trim();
    if (normalizeSchoolName(prefix).split(' ').filter(Boolean).length >= 2) {
      raw = prefix;
    }
  }
  return normalizeSchoolName(raw);
};

const extractBranchSuffix = (name) => {
  const raw = String(name || '').trim();
  if (!raw.includes(',')) return '';
  const idx = raw.indexOf(',');
  const prefix = raw.slice(0, idx).trim();
  const suffix = raw.slice(idx + 1).trim();
  if (normalizeSchoolName(prefix).split(' ').filter(Boolean).length < 2) return '';
  return normalizeSchoolName(suffix);
};

const namesPlausiblySameSchool = (nameA, nameB) => {
  const ba = normalizeBaseSchoolName(nameA);
  const bb = normalizeBaseSchoolName(nameB);
  if (!ba || !bb) return true;
  if (ba === bb || ba.includes(bb) || bb.includes(ba)) return true;
  const ta = new Set(ba.split(' ').filter((w) => w.length >= 2 && !GENERIC_SCHOOL_WORDS.has(w)));
  const tb = new Set(bb.split(' ').filter((w) => w.length >= 2 && !GENERIC_SCHOOL_WORDS.has(w)));
  if (ta.size === 0 || tb.size === 0) return ba === bb;
  const overlap = [...ta].filter((w) => tb.has(w));
  return overlap.length >= 2 || (overlap.length === 1 && Math.min(ta.size, tb.size) === 1);
};

const canonicalCity = (loc) => {
  const raw = String(loc || '').trim().toLowerCase();
  if (!raw) return '';
  for (const grp of CITY_ALIAS_GROUPS) {
    if (grp.some((alias) => raw.includes(alias))) return [...grp].sort()[0];
  }
  const norm = normalizeSchoolName(raw);
  for (const c of MAJOR_CITIES) {
    if (norm.includes(c)) {
      const grp = CITY_ALIAS_GROUPS.find((g) => g.includes(c));
      return grp ? [...grp].sort()[0] : c;
    }
  }
  return '';
};

const locationsCompatible = (locA, locB) => {
  const a = normalizeSchoolName(locA);
  const b = normalizeSchoolName(locB);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const rawA = String(locA || '').toLowerCase();
  const rawB = String(locB || '').toLowerCase();
  if (CITY_ALIAS_GROUPS.some((grp) => grp.some((x) => a.includes(x) || rawA.includes(x)) && grp.some((x) => b.includes(x) || rawB.includes(x)))) {
    return true;
  }
  const ca = canonicalCity(locA);
  const cb = canonicalCity(locB);
  if (ca && cb && ca !== cb) return false;
  return !(ca && cb);
};

export const isSameStage = (statusA, statusB) => {
  const norm = (s) => (['lost', 'lost_lead', 'lost_customer'].includes(s) ? 'lost' : (s || 'new'));
  return norm(statusA) === norm(statusB);
};

export const isSameSchoolRecord = (a, b) => {
  if (!a || !b) return false;
  if (['archived', 'merged'].includes(a.status) || ['archived', 'merged'].includes(b.status)) return false;
  if (a.merged_into || b.merged_into) return false;

  if (a.id && (a.id === b.parent_inquiry_id || b.id === a.parent_inquiry_id)) return true;
  if (a.parent_inquiry_id && b.parent_inquiry_id && a.parent_inquiry_id === b.parent_inquiry_id) return true;

  const pa = normalizePhoneKey(a.phone);
  const pb = normalizePhoneKey(b.phone);
  const branchA = extractBranchSuffix(a.school_name);
  const branchB = extractBranchSuffix(b.school_name);
  const distinctBranches = Boolean(
    branchA && branchB && branchA !== branchB && !branchA.includes(branchB) && !branchB.includes(branchA)
  );
  if (distinctBranches && !(pa && pb && pa === pb)) return false;

  if (pa && pb && pa === pb && namesPlausiblySameSchool(a.school_name, b.school_name)) return true;

  const na = normalizeSchoolName(a.school_name);
  const nb = normalizeSchoolName(b.school_name);
  const ba = normalizeBaseSchoolName(a.school_name);
  const bb = normalizeBaseSchoolName(b.school_name);
  const locA = a.location || a.school_name;
  const locB = b.location || b.school_name;

  if (na && nb && na === nb && locationsCompatible(locA, locB)) return true;

  if (ba && bb && ba === bb && ba.split(' ').length >= 2 && !distinctBranches) {
    if (pa && pb && pa !== pb) return false;
    const laNorm = normalizeSchoolName(a.location);
    const lbNorm = normalizeSchoolName(b.location);
    if (
      locationsCompatible(locA, locB)
      && (
        (!branchA && !branchB)
        || (branchA && (!lbNorm || lbNorm.includes(branchA)))
        || (branchB && (!laNorm || laNorm.includes(branchB)))
      )
    ) {
      return true;
    }
  }

  return false;
};

export const getSiblingGroups = (anchor, allInquiries = []) => {
  if (!anchor) {
    return { siblings: [], sameStageSiblings: [], otherStageSiblings: [], allRelated: [] };
  }
  const siblings = (allInquiries || []).filter(
    (x) => x && x.id !== anchor.id && isSameSchoolRecord(anchor, x)
  );
  const sameStageSiblings = siblings.filter((x) => isSameStage(x.status, anchor.status));
  const otherStageSiblings = siblings.filter((x) => !isSameStage(x.status, anchor.status));
  const allRelated = [anchor, ...siblings].sort(
    (a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0)
  );
  return { siblings, sameStageSiblings, otherStageSiblings, allRelated };
};

export const resolveOfferingTitle = (rawVal, offeringsList = [], crmOfferings = []) => {
  const val = String(rawVal || '').trim();
  if (!val) return '';

  const foundApi = (offeringsList || []).find(
    (o) => o && (o.id === val || o.title === val || o.name === val)
  );
  if (foundApi) return foundApi.title || foundApi.name || val;

  for (const cat of crmOfferings || []) {
    if (cat.id === val || cat.title === val) return cat.title;
    const sub = (cat.subOptions || []).find((s) => s.id === val || s.title === val);
    if (sub) return `${cat.title} - ${sub.title}`;
  }

  const lower = val.toLowerCase();
  if (KNOWN_FUNNEL_LABELS[lower]) return KNOWN_FUNNEL_LABELS[lower];
  return val;
};

export const getCombinedInquiryOfferings = (inquiry, offeringsList = [], crmOfferings = []) => {
  if (!inquiry) return [];
  const seen = new Set();
  const out = [];

  const pushItems = (arr, kind) => {
    for (const raw of arr || []) {
      const str = String(raw || '').trim();
      if (!str) continue;
      const label = resolveOfferingTitle(str, offeringsList, crmOfferings);
      const dedupKey = label.toLowerCase();
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push({ raw: str, label, kind });
    }
  };

  pushItems(inquiry.selected_offerings, 'selected');
  pushItems(inquiry.support_needed, 'support');
  // Include programs_interested only when there are no specific selected/support offerings,
  // or preserve them separately so high-level categories stay distinct.
  pushItems(inquiry.programs_interested, 'program');

  return out;
};

export const inquiryMatchesOfferingFilter = (inquiry, filterVal, offeringsList = []) => {
  if (!filterVal || filterVal === 'all') return true;
  const targetTitle = resolveOfferingTitle(filterVal, offeringsList).toLowerCase();
  const targetRaw = String(filterVal).toLowerCase();

  const pools = [
    ...(inquiry.selected_offerings || []),
    ...(inquiry.support_needed || []),
    ...(inquiry.programs_interested || []),
    ...((inquiry.offering_requests || []).flatMap((r) => [
      ...(r.offerings || []),
      ...(r.support_needed || []),
      ...(r.programs_interested || []),
    ])),
  ];

  return pools.some((item) => {
    const raw = String(item || '').toLowerCase();
    const resolved = resolveOfferingTitle(item, offeringsList).toLowerCase();
    return raw === targetRaw || resolved === targetRaw || resolved === targetTitle;
  });
};

const mergeStringListsUnique = (...lists) => {
  const seen = new Set();
  const out = [];
  for (const src of lists) {
    const arr = Array.isArray(src) ? src : [];
    for (const raw of arr) {
      const val = String(raw || '').trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(val);
      }
    }
  }
  return out;
};

const pickMoreSpecificText = (existingVal, incomingVal) => {
  const ex = String(existingVal || '').trim();
  const inc = String(incomingVal || '').trim();
  if (!ex) return inc;
  if (!inc || ex.toLowerCase() === inc.toLowerCase()) return ex;
  const exNorm = normalizeSchoolName(ex);
  const incNorm = normalizeSchoolName(inc);
  if (exNorm && incNorm && (incNorm.includes(exNorm) || locationsCompatible(ex, inc)) && inc.length > ex.length) {
    return inc;
  }
  return ex;
};

const ensureInitialOfferingReqList = (doc) => {
  const existing = Array.isArray(doc?.offering_requests) ? doc.offering_requests.filter(Boolean) : [];
  if (existing.length > 0) return [...existing];
  const sel = mergeStringListsUnique(doc?.selected_offerings);
  const sup = mergeStringListsUnique(doc?.support_needed);
  const prog = mergeStringListsUnique(doc?.programs_interested);
  if (sel.length === 0 && sup.length === 0 && prog.length === 0) return [];
  return [{
    id: `req-${doc?.id || 'init'}`,
    offerings: sel,
    support_needed: sup,
    programs_interested: prog,
    source: doc?.source || 'website',
    contact_name: doc?.contact_name || '',
    phone: String(doc?.phone || ''),
    stage: doc?.status || 'new',
    quoted_price: doc?.quoted_price ?? null,
    notes: String(doc?.notes || '').trim(),
    requested_at: doc?.created_at || '',
    is_upsell: Boolean(doc?.is_upsell),
  }];
};

const STAGE_PRIORITY = {
  active: 7,
  renewed: 6,
  renewal_meeting: 5,
  converted: 4,
  meeting_done: 3,
  followup: 3,
  new: 2,
  lost_customer: 1,
  lost_lead: 1,
  lost: 1,
};

const pickTargetScore = (doc) => [
  STAGE_PRIORITY[String(doc?.status || '').toLowerCase()] || 0,
  doc?.onboarding_workflow ? 1 : 0,
  doc?.onboarding_data ? 1 : 0,
  doc?.conversion_amount ? 1 : 0,
  (doc?.documents || []).length,
  doc?.meeting_date ? 1 : 0,
  doc?.quoted_price ? 1 : 0,
  doc?.telecalling_contact_id ? 1 : 0,
  (doc?.offering_requests || []).length,
  String(doc?.updated_at || doc?.created_at || ''),
];

const compareScoreTuples = (a, b) => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
};

export const autoCombineSameStageInquiries = (inquiries = []) => {
  if (!Array.isArray(inquiries) || inquiries.length < 2) {
    return { consolidated: Array.isArray(inquiries) ? inquiries : [], pendingServerMerges: [] };
  }

  const n = inquiries.length;
  const visited = new Array(n).fill(false);
  const mergedById = new Map();
  const droppedIds = new Set();
  const pendingServerMerges = [];

  for (let i = 0; i < n; i += 1) {
    if (visited[i]) continue;
    const di = inquiries[i];
    if (!di || di.status === 'archived' || di.merged_into) {
      visited[i] = true;
      continue;
    }

    const queue = [i];
    visited[i] = true;
    const comp = [];
    while (queue.length > 0) {
      const curIdx = queue.shift();
      const dCur = inquiries[curIdx];
      comp.push(dCur);
      for (let j = 0; j < n; j += 1) {
        if (visited[j]) continue;
        const dj = inquiries[j];
        if (!dj || dj.status === 'archived' || dj.merged_into) {
          visited[j] = true;
          continue;
        }
        if (isSameSchoolRecord(dCur, dj)) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }

    if (comp.length < 2) continue;

    let target = comp[0];
    let bestScore = pickTargetScore(target);
    for (let k = 1; k < comp.length; k += 1) {
      const s = pickTargetScore(comp[k]);
      if (compareScoreTuples(s, bestScore) > 0) {
        target = comp[k];
        bestScore = s;
      }
    }

    const others = comp
      .filter((d) => d.id !== target.id)
      .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));

    const combined = { ...target };
    let reqs = ensureInitialOfferingReqList(combined);
    const seenReqIds = new Set(reqs.map((r) => r.id).filter(Boolean));
    let notesParts = [String(combined.notes || '').trim()].filter(Boolean);
    const comments = Array.isArray(combined.comments) ? [...combined.comments] : [];
    const seenCommentKeys = new Set(comments.map((c) => `${c.created_at || ''}|${String(c.text || '').trim()}`));
    const docs = Array.isArray(combined.documents) ? [...combined.documents] : [];
    const seenDocUrls = new Set(docs.map((d) => String(d?.url || '').trim()).filter(Boolean));
    const contacts = Array.isArray(combined.school_contacts) ? [...combined.school_contacts] : [];
    const seenPhones = new Set(contacts.map((c) => normalizePhoneKey(c?.phone_number || c?.phone)).filter(Boolean));

    for (const src of others) {
      droppedIds.add(src.id);
      combined.selected_offerings = mergeStringListsUnique(combined.selected_offerings, src.selected_offerings);
      combined.support_needed = mergeStringListsUnique(combined.support_needed, src.support_needed);
      combined.programs_interested = mergeStringListsUnique(combined.programs_interested, src.programs_interested);
      combined.school_name = pickMoreSpecificText(combined.school_name, src.school_name);
      combined.location = pickMoreSpecificText(combined.location, src.location);

      for (const f of ['board', 'address', 'student_count', 'school_size', 'fee_range', 'email', 'contact_name', 'contact_role']) {
        if (!String(combined[f] || '').trim() && String(src[f] || '').trim()) {
          combined[f] = String(src[f]).trim();
        }
      }
      if (!combined.quoted_price && src.quoted_price) combined.quoted_price = src.quoted_price;
      if (!combined.meeting_date && src.meeting_date) {
        combined.meeting_date = src.meeting_date;
        if (src.meeting_time) combined.meeting_time = src.meeting_time;
      }

      for (const req of ensureInitialOfferingReqList(src)) {
        if (req.id && seenReqIds.has(req.id)) continue;
        if (req.id) seenReqIds.add(req.id);
        const isCrossStage = !isSameStage(combined.status, src.status);
        reqs.push(isCrossStage ? { ...req, is_upsell: true, status: req.status || 'new_request' } : req);
      }

      const srcNote = String(src.notes || '').trim();
      if (srcNote && !notesParts.includes(srcNote)) notesParts.push(srcNote);

      for (const c of src.comments || []) {
        if (!c) continue;
        const key = `${c.created_at || ''}|${String(c.text || '').trim()}`;
        if (!seenCommentKeys.has(key)) {
          seenCommentKeys.add(key);
          comments.push(c);
        }
      }

      for (const d of src.documents || []) {
        if (!d) continue;
        const u = String(d.url || '').trim();
        if (u && seenDocUrls.has(u)) continue;
        if (u) seenDocUrls.add(u);
        docs.push(d);
      }

      for (const ct of src.school_contacts || []) {
        if (!ct) continue;
        const pk = normalizePhoneKey(ct.phone_number || ct.phone);
        if (pk && seenPhones.has(pk)) continue;
        if (pk) seenPhones.add(pk);
        contacts.push(ct);
      }

      if (src.updated_at && (!combined.updated_at || String(src.updated_at) > String(combined.updated_at))) {
        combined.updated_at = src.updated_at;
      }
    }

    combined.offering_requests = reqs;
    combined.has_new_offering = Boolean(combined.has_new_offering) || reqs.some((r) => r?.status === 'new_request');
    combined.notes = notesParts.join('\n');
    combined.comments = comments;
    combined.documents = docs;
    combined.school_contacts = contacts;

    mergedById.set(combined.id, combined);
    pendingServerMerges.push({
      targetId: combined.id,
      sourceIds: others.map((o) => o.id).filter(Boolean),
    });
  }

  const consolidated = [];
  for (const item of inquiries) {
    if (!item) continue;
    if (droppedIds.has(item.id)) continue;
    consolidated.push(mergedById.get(item.id) || item);
  }
  return { consolidated, pendingServerMerges };
};
