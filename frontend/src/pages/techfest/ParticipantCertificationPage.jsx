import { useEffect, useRef, useState } from 'react';
import {
  Award,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  GraduationCap,
  Loader2,
  Lock,
  Mail,
  Phone,
  AlertCircle,
  Sparkles,
  Trophy,
  User,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import Footer from '../../components/Footer';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const CERTIFICATE_TYPES = [
  {
    key: 'student',
    label: 'Student',
    subtitle: 'Participation in Robo Sumo, Robo Race or Robotic Innovation Challenge',
    icon: GraduationCap,
  },
  {
    key: 'mentor',
    label: 'Mentor',
    subtitle: 'Certificate of Appreciation for guiding young innovators',
    icon: UserCheck,
  },
  {
    key: 'school',
    label: 'School',
    subtitle: 'Certificate of Participation for supporting school teams',
    icon: Building2,
  },
];

const DEFAULT_COMPETITIONS = [
  { key: 'robo_sumo', label: 'Robo Sumo' },
  { key: 'robo_race', label: 'Robo Race' },
  { key: 'robo_innovation', label: 'Robotic Innovation Challenge' },
];

const DEFAULT_SUPPORT_PHONE = '9920188188';
const OLL_WHITE_LOGO_URL =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/rugags0w_OLL-horizontal-logo-white.png';

function toTitleCase(value) {
  const str = String(value || '');
  const trimmed = str.trim();
  if (!trimmed) return str;
  const isUniform = trimmed === trimmed.toLowerCase() || (trimmed.length > 3 && trimmed === trimmed.toUpperCase());
  const normalized = isUniform ? str.toLowerCase() : str;
  return normalized.replace(/(^|[\s.\-/(])([a-z])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);
}

async function extractErrorMessage(err) {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed?.detail) return parsed.detail;
    } catch {
      // Fall back to default message
    }
  }
  return data?.detail || err?.message || 'Failed to generate certificate. Please try again.';
}

export default function ParticipantCertificationPage({ adminOpenMode = false }) {
  const [certType, setCertType] = useState('student');
  const [lookupMode, setLookupMode] = useState('name');
  const [competition, setCompetition] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [needsFullNameInfo, setNeedsFullNameInfo] = useState(null);
  const [competitions, setCompetitions] = useState(DEFAULT_COMPETITIONS);
  const [enforceRoster, setEnforceRoster] = useState(false);
  const [supportPhone, setSupportPhone] = useState(DEFAULT_SUPPORT_PHONE);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [completedRecord, setCompletedRecord] = useState(null);
  const [pdfObjectUrl, setPdfObjectUrl] = useState('');
  const [isEditing, setIsEditing] = useState(true);
  const [hasDownloaded, setHasDownloaded] = useState(false);

  const effectiveLookupMode = adminOpenMode ? 'name' : lookupMode;

  useEffect(() => {
    setLookupMode('name');
    setErrorMsg('');
    setNeedsFullNameInfo(null);
    setCompletedRecord(null);
    setIsEditing(true);
    setHasDownloaded(false);
  }, [adminOpenMode]);

  const studentNameRef = useRef(null);
  const schoolNameRef = useRef(null);
  const mentorNameRef = useRef(null);
  const emailRef = useRef(null);

  useEffect(() => {
    let active = true;
    fetchClient
      .get(`${API}/techfest/certifications/meta`)
      .then((res) => {
        if (!active || !res?.data) return;
        if (Array.isArray(res.data.competitions) && res.data.competitions.length > 0) {
          setCompetitions(res.data.competitions);
        }
        setEnforceRoster(Boolean(res.data.enforce_roster));
        if (res.data.support_phone) {
          setSupportPhone(String(res.data.support_phone));
        }
      })
      .catch(() => {
        // Non-fatal; fallback defaults remain usable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pdfObjectUrl) {
        window.URL.revokeObjectURL(pdfObjectUrl);
      }
    };
  }, [pdfObjectUrl]);

  const handleSelectType = (nextType) => {
    setCertType(nextType);
    setErrorMsg('');
    setNeedsFullNameInfo(null);
    if (!completedRecord) {
      setHasDownloaded(false);
      setIsEditing(true);
      if (pdfObjectUrl) {
        window.URL.revokeObjectURL(pdfObjectUrl);
        setPdfObjectUrl('');
      }
    }
  };

  const handleStartEdit = () => {
    if (!completedRecord || (completedRecord.edit_count ?? 0) >= 1 || hasDownloaded || completedRecord.certificate_generated) {
      return;
    }
    setLookupMode('name');
    setNeedsFullNameInfo(null);
    if (completedRecord.certificate_type) {
      setCertType(completedRecord.certificate_type);
    }
    if (completedRecord.competition) {
      setCompetition(completedRecord.competition);
    }
    if (completedRecord.participant_name) {
      setParticipantName(completedRecord.participant_name);
    }
    if (completedRecord.school_name) {
      setSchoolName(completedRecord.school_name);
    }
    setErrorMsg('');
    setIsEditing(true);
  };

  const handleDownloadPdf = async () => {
    if (!pdfObjectUrl || !completedRecord?.id) return;
    triggerBlobDownload(pdfObjectUrl, completedRecord.filename);
    if (!hasDownloaded) {
      setHasDownloaded(true);
      setCompletedRecord((prev) => (prev ? { ...prev, certificate_generated: true } : prev));
      try {
        await fetchClient.post(`${API}/techfest/certifications/${completedRecord.id}/status`, {
          status: 'downloaded',
        });
      } catch {
        // Download already triggered in browser
      }
    }
    toast.success('Your certificate PDF is downloading!');
  };

  const triggerBlobDownload = (url, filename) => {
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const reportFailure = async (recordId, reason) => {
    try {
      if (recordId) {
        await fetchClient.post(`${API}/techfest/certifications/${recordId}/status`, {
          status: 'failed',
          failure_reason: reason,
        });
      } else {
        await fetchClient.post(`${API}/techfest/certifications/log-failure`, {
          certificate_type: certType,
          participant_name: effectiveLookupMode === 'email' ? '' : participantName.trim(),
          school_name: certType === 'student' || effectiveLookupMode !== 'email' ? schoolName.trim() : '',
          email: effectiveLookupMode === 'email' ? emailInput.trim() : '',
          competition: certType === 'student' ? competition : '',
          failure_reason: reason,
        });
      }
    } catch {
      // Never mask the primary UI error if failure logging fails
    }
  };

  const validateClientForm = () => {
    const trimmedName = participantName.trim();
    const trimmedSchool = schoolName.trim();
    const trimmedEmail = emailInput.trim();

    if (certType === 'student' && !competition) {
      return { message: 'Please select your assigned competition.', focusRef: null };
    }

    if (effectiveLookupMode === 'email') {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
        return { message: 'Please enter a valid registered email address.', focusRef: emailRef };
      }
      if (certType === 'student' && trimmedSchool.length < 2) {
        return { message: 'Please enter your school name (at least 2 characters).', focusRef: schoolNameRef };
      }
      if (certType === 'student' && needsFullNameInfo && trimmedName.length < 2) {
        return { message: 'Please enter your full name with surname.', focusRef: studentNameRef };
      }
      return null;
    }

    if (certType === 'student') {
      if (trimmedName.length < 2) {
        return { message: 'Please enter the student full name (at least 2 characters).', focusRef: studentNameRef };
      }
      if (trimmedSchool.length < 2) {
        return { message: 'Please enter your school name (at least 2 characters).', focusRef: schoolNameRef };
      }
      return null;
    }

    if (certType === 'mentor') {
      if (trimmedName.length < 2) {
        return { message: 'Please enter the mentor full name (at least 2 characters).', focusRef: mentorNameRef };
      }
      return null;
    }

    if (certType === 'school') {
      if (trimmedSchool.length < 2) {
        return { message: 'Please enter the school name (at least 2 characters).', focusRef: schoolNameRef };
      }
      return null;
    }

    return { message: 'Please select a valid certificate category.', focusRef: null };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const isRevising = Boolean(completedRecord?.id && isEditing);
    if (isRevising && ((completedRecord?.edit_count ?? 0) >= 1 || hasDownloaded)) {
      const lockMsg = 'Only one edit is allowed per certificate.';
      setErrorMsg(lockMsg);
      setIsEditing(false);
      return;
    }

    const validation = validateClientForm();
    if (validation) {
      setErrorMsg(validation.message);
      await reportFailure(null, validation.message);
      validation.focusRef?.current?.focus();
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    if (!isRevising) {
      setCompletedRecord(null);
      setHasDownloaded(false);
      if (pdfObjectUrl) {
        window.URL.revokeObjectURL(pdfObjectUrl);
        setPdfObjectUrl('');
      }
    }

    let createdRecordId = isRevising ? completedRecord.id : null;
    try {
      const payload =
        effectiveLookupMode === 'email'
          ? {
              certificate_type: certType,
              email: emailInput.trim(),
              participant_name: certType === 'student' && needsFullNameInfo ? participantName.trim() : '',
              school_name: certType === 'student' ? schoolName.trim() : '',
              lookup_by: 'email',
              competition: certType === 'student' ? competition : '',
            }
          : {
              certificate_type: certType,
              participant_name: certType === 'school' ? '' : participantName.trim(),
              school_name: certType === 'mentor' ? '' : schoolName.trim(),
              lookup_by: 'name',
              competition: certType === 'student' ? competition : '',
            };

      const routePrefix = adminOpenMode ? 'open-certifications' : 'certifications';
      const endpoint = isRevising
        ? `${API}/techfest/${routePrefix}/${completedRecord.id}/revise`
        : `${API}/techfest/${routePrefix}/initiate`;
      const initRes = await fetchClient.post(endpoint, payload);
      const record = initRes?.data;
      if (record?.requires_full_name) {
        setNeedsFullNameInfo(record);
        if (record.first_name && !participantName.trim()) {
          setParticipantName(`${record.first_name} `);
        }
        setSubmitting(false);
        setTimeout(() => studentNameRef.current?.focus(), 40);
        return;
      }
      if (!record?.id) {
        throw new Error('Could not initiate certificate generation.');
      }
      createdRecordId = record.id;

      const pdfRes = await fetchClient.post(
        `${API}/techfest/${routePrefix}/${record.id}/generate`,
        {},
        { responseType: 'blob' }
      );

      const blob = new Blob([pdfRes.data], { type: 'application/pdf' });
      if (!blob || blob.size < 500) {
        throw new Error('Generated PDF was empty.');
      }

      const url = window.URL.createObjectURL(blob);
      const filename = record.filename || 'IIT_Techfest_2026_Certificate.pdf';
      if (pdfObjectUrl) {
        window.URL.revokeObjectURL(pdfObjectUrl);
      }
      setPdfObjectUrl(url);

      if (adminOpenMode) {
        triggerBlobDownload(url, filename);
        setHasDownloaded(true);
        try {
          await fetchClient.post(`${API}/techfest/certifications/${record.id}/status`, {
            status: 'downloaded',
          });
        } catch {
          // Download already triggered in browser
        }
        setCompletedRecord({
          ...record,
          filename,
          edit_count: 0,
          max_edits: 0,
          certificate_generated: true,
        });
        setIsEditing(false);
        toast.success('Your certificate has been generated and downloaded!');
      } else {
        setCompletedRecord({
          ...record,
          filename,
          edit_count: record.edit_count ?? (isRevising ? 1 : 0),
          max_edits: record.max_edits ?? 1,
          certificate_generated: isRevising ? true : Boolean(record.certificate_generated),
        });
        setIsEditing(false);
        toast.success(
          isRevising
            ? 'Certificate updated! Your 1 allowed edit is now complete — download your PDF below.'
            : 'Certificate preview ready! Review your details before downloading.'
        );
      }
    } catch (err) {
      const message = await extractErrorMessage(err);
      setErrorMsg(message);
      if (createdRecordId && !isRevising) {
        await reportFailure(createdRecordId, message);
      } else if (!err?.response) {
        await reportFailure(null, message);
      }
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const canEditCertificate = Boolean(
    !adminOpenMode &&
      completedRecord &&
      (completedRecord.edit_count ?? 0) < 1 &&
      !hasDownloaded &&
      !completedRecord.certificate_generated
  );
  const showForm = !completedRecord || isEditing;

  return (
    <div className="min-h-screen flex flex-col bg-[#060913] text-white selection:bg-blue-500/30">
      {/* Top Navbar (non-clickable branding) */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#060913]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 min-h-[68px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 select-none">
            <img
              src={OLL_WHITE_LOGO_URL}
              alt="OLL Logo"
              className="h-8 sm:h-10 w-auto object-contain shrink-0"
            />
            <div className="border-l border-white/15 pl-3.5">
              <p className="text-base sm:text-xl font-extrabold tracking-tight text-white leading-tight">
                OLL × Techfest IIT Bombay
              </p>
              <p className="text-[11px] sm:text-xs font-medium text-blue-300 leading-tight mt-0.5">
                National Robotics Championship 2026
              </p>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-300 bg-white/5 border border-white/10 px-3 py-1.5 rounded-full shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>
              {adminOpenMode
                ? 'Open Certificate Generator'
                : enforceRoster
                  ? 'Verified Participant Portal'
                  : 'Official Certificate Portal'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 relative overflow-hidden flex items-center justify-center px-4 py-10 sm:py-14">
        <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[760px] h-[380px] rounded-full bg-gradient-to-r from-red-600/20 via-blue-600/20 to-indigo-600/20 blur-3xl" />

        <div className={`relative w-full ${completedRecord && !isEditing && !adminOpenMode ? 'max-w-4xl' : 'max-w-2xl'}`}>
          <div className="rounded-3xl border border-white/15 bg-gradient-to-b from-slate-900/95 to-slate-950/95 shadow-2xl shadow-blue-950/40 p-6 sm:p-10">
            {/* Header */}
            <div className="text-center mb-7">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/15 border border-blue-400/30 text-blue-200 text-xs font-semibold tracking-wider uppercase mb-4">
                <Award className="w-4 h-4 text-amber-400" />
                Techfest IIT Bombay · Dec 2026
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                {adminOpenMode
                  ? completedRecord
                    ? 'Certificate Downloaded'
                    : 'Download Your Certificate'
                  : completedRecord && !isEditing
                    ? 'Preview & Download Certificate'
                    : completedRecord && isEditing
                      ? 'Edit Certificate Details (Final Edit)'
                      : 'Generate Your Certificate'}
              </h1>
              <p className="mt-2.5 text-sm sm:text-base text-slate-300 max-w-lg mx-auto">
                {adminOpenMode ? (
                  completedRecord
                    ? 'Your certificate PDF has been generated and downloaded.'
                    : 'Choose your category below, fill in the exact details to appear on the certificate, and click to download your PDF directly.'
                ) : completedRecord && !isEditing ? (
                  canEditCertificate
                    ? 'Verify your details on the certificate below. You can make 1 final edit if there is any error, then download your PDF.'
                    : 'Your final certificate is ready. Download your PDF below.'
                ) : (
                  <>
                    Choose your category below, fill in the exact details to appear on the certificate, and preview before downloading.
                  </>
                )}
              </p>
            </div>

            {showForm && (
              <>
                {completedRecord && isEditing && (
                  <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs sm:text-sm text-amber-100">
                    <Edit3 className="w-4 h-4 mt-0.5 shrink-0 text-amber-300" />
                    <p>
                      <span className="font-bold text-amber-200">One-time edit mode:</span> You can update your details once to fix any error. After saving this edit, further changes will be locked.
                    </p>
                  </div>
                )}

                {/* Category Selector Tabs: Student / Mentor / School */}
                <div className="grid grid-cols-3 gap-2.5 mb-7" role="tablist" aria-label="Certificate Category">
              {CERTIFICATE_TYPES.map((item) => {
                const Icon = item.icon;
                const active = certType === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSelectType(item.key)}
                    className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-3 py-3.5 text-center transition-all ${
                      active
                        ? 'border-blue-400 bg-gradient-to-b from-blue-600/30 to-indigo-600/20 text-white shadow-lg shadow-blue-900/30'
                        : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    <Icon className={`w-5 h-5 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                    <span className="text-sm font-bold">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Verification Mode Toggle: By Name or By Email (hidden on /techfest/admin/certifications and during edit) */}
              {!adminOpenMode && !(completedRecord && isEditing) && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLookupMode('name');
                      setNeedsFullNameInfo(null);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-all ${
                      effectiveLookupMode === 'name'
                        ? 'bg-white/15 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <User className="w-4 h-4" />
                    <span>Enter Name</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLookupMode('email');
                      setNeedsFullNameInfo(null);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-all ${
                      effectiveLookupMode === 'email'
                        ? 'bg-white/15 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Mail className="w-4 h-4" />
                    <span>Enter Email</span>
                  </button>
                </div>
              )}

              {certType === 'student' && (
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                    1. Assigned Competition <span className="text-red-400">*</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {competitions.map((comp) => {
                      const selected = competition === comp.key;
                      return (
                        <button
                          key={comp.key}
                          type="button"
                          onClick={() => {
                            setCompetition(comp.key);
                            if (errorMsg) setErrorMsg('');
                          }}
                          className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-xs sm:text-sm font-semibold transition-all text-center ${
                            selected
                              ? 'border-red-400 bg-gradient-to-r from-red-600/30 to-blue-600/30 text-white shadow-md'
                              : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <Trophy className={`w-4 h-4 shrink-0 ${selected ? 'text-amber-300' : 'text-slate-400'}`} />
                          <span>{comp.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {effectiveLookupMode === 'email' ? (
                <>
                  <div>
                    <label
                      htmlFor="cert-email-input"
                      className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                    >
                      {certType === 'student'
                        ? '2. Registered Email Address'
                        : certType === 'mentor'
                          ? 'Registered Mentor Email Address'
                          : 'Registered School Contact Email Address'}{' '}
                      <span className="text-red-400">*</span>
                    </label>
                    <Input
                      id="cert-email-input"
                      ref={emailRef}
                      type="email"
                      value={emailInput}
                      onChange={(e) => {
                        setEmailInput(e.target.value);
                        setNeedsFullNameInfo(null);
                        if (errorMsg) setErrorMsg('');
                      }}
                      placeholder="e.g. name@school.com"
                      maxLength={180}
                      autoComplete="email"
                      autoFocus
                      disabled={submitting}
                      className="h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                    />
                    <p className="mt-1.5 text-xs text-slate-400">
                      We will automatically fetch your registered name from our Techfest records and generate your certificate.
                    </p>
                  </div>

                  {certType === 'student' && (
                    <div>
                      <label
                        htmlFor="student-email-school-input"
                        className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                      >
                        3. School Name <span className="text-red-400">*</span>
                      </label>
                      <Input
                        id="student-email-school-input"
                        ref={schoolNameRef}
                        type="text"
                        value={schoolName}
                        onChange={(e) => {
                          setSchoolName(toTitleCase(e.target.value));
                          setNeedsFullNameInfo(null);
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="e.g. Delhi Public School, R.K. Puram"
                        maxLength={180}
                        disabled={submitting}
                        className="h-12 sm:h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                      />
                    </div>
                  )}

                  {certType === 'student' && needsFullNameInfo && (
                    <div className="rounded-xl border border-blue-400/35 bg-blue-500/10 p-4 space-y-2.5">
                      <p className="text-xs text-blue-200 font-medium">{needsFullNameInfo.message}</p>
                      <div>
                        <label
                          htmlFor="student-email-fullname-input"
                          className="block text-xs font-semibold uppercase tracking-wider text-blue-100 mb-1.5"
                        >
                          4. Full Name (First Name + Surname) <span className="text-red-400">*</span>
                        </label>
                        <Input
                          id="student-email-fullname-input"
                          ref={studentNameRef}
                          type="text"
                          value={participantName}
                          onChange={(e) => {
                            setParticipantName(toTitleCase(e.target.value));
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="e.g. Kavish Jain"
                          maxLength={140}
                          disabled={submitting}
                          className="h-12 text-base bg-white/10 border-blue-300/30 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-400"
                        />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {certType === 'student' && (
                    <>
                      {/* Input 2: Student Personal Name */}
                      <div>
                        <label
                          htmlFor="student-name-input"
                          className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                        >
                          2. Student Full Name <span className="text-red-400">*</span>
                        </label>
                        <Input
                          id="student-name-input"
                          ref={studentNameRef}
                          type="text"
                          value={participantName}
                          onChange={(e) => {
                            setParticipantName(toTitleCase(e.target.value));
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="e.g. Aarav Sharma"
                          maxLength={140}
                          autoComplete="name"
                          disabled={submitting}
                          className="h-12 sm:h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                        />
                      </div>

                      {/* Input 3: School Name */}
                      <div>
                        <label
                          htmlFor="student-school-input"
                          className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                        >
                          3. School Name <span className="text-red-400">*</span>
                        </label>
                        <Input
                          id="student-school-input"
                          ref={schoolNameRef}
                          type="text"
                          value={schoolName}
                          onChange={(e) => {
                            setSchoolName(toTitleCase(e.target.value));
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="e.g. Delhi Public School, R.K. Puram"
                          maxLength={180}
                          disabled={submitting}
                          className="h-12 sm:h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                        />
                      </div>
                    </>
                  )}

                  {certType === 'mentor' && (
                    <div>
                      <label
                        htmlFor="mentor-name-input"
                        className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                      >
                        Mentor Full Name <span className="text-red-400">*</span>
                      </label>
                      <Input
                        id="mentor-name-input"
                        ref={mentorNameRef}
                        type="text"
                        value={participantName}
                        onChange={(e) => {
                          setParticipantName(toTitleCase(e.target.value));
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="e.g. Rohan Mehta"
                        maxLength={140}
                        autoComplete="name"
                        autoFocus
                        disabled={submitting}
                        className="h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                      />
                    </div>
                  )}

                  {certType === 'school' && (
                    <div>
                      <label
                        htmlFor="school-only-input"
                        className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2"
                      >
                        School Name <span className="text-red-400">*</span>
                      </label>
                      <Input
                        id="school-only-input"
                        ref={schoolNameRef}
                        type="text"
                        value={schoolName}
                        onChange={(e) => {
                          setSchoolName(toTitleCase(e.target.value));
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="e.g. St. Xavier's High School"
                        maxLength={180}
                        autoFocus
                        disabled={submitting}
                        className="h-13 text-base sm:text-lg bg-white/5 border-white/20 text-white placeholder:text-slate-400 rounded-xl px-4 focus-visible:ring-2 focus-visible:ring-blue-500"
                      />
                    </div>
                  )}
                </>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
                  <div className="space-y-1">
                    <p>{errorMsg}</p>
                    <p className="text-xs text-red-200/80">
                      Still unable to get your certificate? Call/WhatsApp Support:{' '}
                      <a href={`tel:${supportPhone}`} className="font-bold underline text-white">
                        {supportPhone}
                      </a>
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3">
                <Button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 h-13 rounded-xl text-base font-bold bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 hover:from-red-500 hover:to-blue-500 text-white shadow-lg shadow-red-900/30 transition-all"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                      {adminOpenMode
                        ? 'Generating & Downloading Certificate...'
                        : completedRecord && isEditing
                          ? 'Updating Certificate Preview...'
                          : 'Generating Certificate Preview...'}
                    </>
                  ) : adminOpenMode ? (
                    <>
                      <Download className="w-5 h-5 mr-2" />
                      Generate &amp; Download Certificate
                    </>
                  ) : completedRecord && isEditing ? (
                    <>
                      <Eye className="w-5 h-5 mr-2" />
                      Save Edit &amp; Update Preview
                    </>
                  ) : (
                    <>
                      <Eye className="w-5 h-5 mr-2" />
                      Generate Certificate Preview
                    </>
                  )}
                </Button>
                {completedRecord && isEditing && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => {
                      setErrorMsg('');
                      setIsEditing(false);
                    }}
                    className="h-13 px-5 rounded-xl border-white/20 text-slate-200 hover:bg-white/10 bg-transparent"
                  >
                    Cancel Edit
                  </Button>
                )}
              </div>
            </form>
              </>
            )}

            {/* Generated Preview & Download Card */}
            {completedRecord && !isEditing && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-base font-bold text-emerald-100">
                        {adminOpenMode ? 'Certificate Generated' : 'Certificate Preview'} — {completedRecord.display_name}
                      </p>
                      <p className="text-xs text-emerald-100/80 mt-1 flex flex-wrap gap-x-2 gap-y-1">
                        <span>
                          Category:{' '}
                          <span className="font-semibold capitalize">{completedRecord.certificate_type}</span>
                        </span>
                        {completedRecord.school_name && completedRecord.certificate_type === 'student' && (
                          <span>
                            · School: <span className="font-semibold">{completedRecord.school_name}</span>
                          </span>
                        )}
                        {completedRecord.competition_label && (
                          <span>
                            · Competition:{' '}
                            <span className="font-semibold">{completedRecord.competition_label}</span>
                          </span>
                        )}
                        <span>
                          · ID: <span className="font-mono font-semibold">{completedRecord.certificate_id}</span>
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {canEditCertificate ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 px-3 py-1 text-xs font-semibold text-amber-200">
                        <Edit3 className="w-3.5 h-3.5" />1 Edit Available
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-xs font-semibold text-slate-200">
                        <Lock className="w-3.5 h-3.5 text-slate-300" />
                        {hasDownloaded || completedRecord.certificate_generated
                          ? 'Certificate Generated · Locked'
                          : '1/1 Edit Used · Locked'}
                      </span>
                    )}
                  </div>
                </div>

                {pdfObjectUrl && !adminOpenMode && (
                  <div className="rounded-xl overflow-hidden border border-white/15 bg-slate-950/90">
                    <iframe
                      title="Certificate Preview"
                      src={`${pdfObjectUrl}#toolbar=0&navpanes=0&view=FitH`}
                      className="w-full h-[360px] sm:h-[520px] bg-white"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  {pdfObjectUrl && (
                    <>
                      <Button
                        type="button"
                        onClick={handleDownloadPdf}
                        className="h-11 px-5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg shadow-emerald-950/40"
                      >
                        <Download className="w-4 h-4 mr-2" />
                        {hasDownloaded ? 'Download Certificate PDF Again' : 'Download Certificate PDF'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => window.open(pdfObjectUrl, '_blank', 'noopener,noreferrer')}
                        className="h-11 px-4 border-emerald-400/40 text-emerald-100 hover:bg-emerald-500/20 rounded-xl bg-transparent"
                      >
                        <ExternalLink className="w-4 h-4 mr-2" />
                        Open Fullscreen
                      </Button>
                    </>
                  )}
                  {canEditCertificate && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleStartEdit}
                      className="h-11 px-4 border-amber-400/50 text-amber-200 hover:bg-amber-500/20 rounded-xl bg-transparent"
                    >
                      <Edit3 className="w-4 h-4 mr-2" />
                      Edit Details (1 Edit Left)
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* Support Helpline Banner */}
            <div className="mt-7 pt-5 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm text-slate-300">
              <span>Didn&apos;t receive your certificate or details didn&apos;t match?</span>
              <a
                href={`tel:${supportPhone}`}
                className="inline-flex items-center gap-1.5 font-semibold text-blue-300 hover:text-white transition-colors"
              >
                <Phone className="w-3.5 h-3.5 text-emerald-400" />
                <span>Support: {supportPhone}</span>
              </a>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
