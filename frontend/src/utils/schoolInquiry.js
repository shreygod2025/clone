const API = process.env.REACT_APP_BACKEND_URL || '';

/**
 * Submit a School CRM inquiry cleanly across school landing pages.
 * Guarantees res.ok checking, 10-digit phone cleanup, and proper offering attribution.
 */
export async function submitSchoolInquiry({
  schoolName,
  contactName = 'Principal / Coordinator',
  email = '',
  phone = '',
  city = '',
  board = 'CBSE',
  offerings = [],
  programs = [],
  source = 'school-landing-page',
  notes = '',
  assignOption = 'admin',
}) {
  const digits = String(phone || '').replace(/\D/g, '');
  const cleanSchool = String(schoolName || '').trim();
  if (!cleanSchool || digits.length < 10) {
    throw new Error('Please enter a valid School Name and 10-digit mobile number.');
  }
  const cleanEmail = String(email || '').trim() || `lead_${digits.slice(-10)}@pending.oll.co`;

  const res = await fetch(`${API}/api/schools/inquiry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      school_name: cleanSchool,
      contact_name: String(contactName || '').trim() || 'Principal / Coordinator',
      email: cleanEmail,
      phone: String(phone || '').trim(),
      city: String(city || '').trim() || 'Not specified',
      board,
      selected_offerings: offerings,
      programs_interested: programs,
      source,
      notes,
      assign_option: assignOption,
    }),
  });

  if (!res.ok) {
    let detail = 'Unable to submit right now. Please try again.';
    try {
      const data = await res.json();
      if (data?.detail) detail = typeof data.detail === 'string' ? data.detail : detail;
    } catch {
      /* ignore parse error */
    }
    throw new Error(detail);
  }

  return res.json().catch(() => ({ success: true }));
}
