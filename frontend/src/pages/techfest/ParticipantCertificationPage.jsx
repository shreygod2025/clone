import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  GraduationCap,
  Loader2,
  RefreshCw,
  AlertCircle,
  Sparkles,
  Trophy,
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

export default function ParticipantCertificationPage() {
  const [certType, setCertType] = useState('student');
  const [competition, setCompetition] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [competitions, setCompetitions] = useState(DEFAULT_COMPETITIONS);
  const [enforceRoster, setEnforceRoster] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [completedRecord, setCompletedRecord] = useState(null);
  const [pdfObjectUrl, setPdfObjectUrl] = useState('');

  const studentNameRef = useRef(null);
  const schoolNameRef = useRef(null);
  const mentorNameRef = useRef(null);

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
    setCompletedRecord(null);
    if (pdfObjectUrl) {
      window.URL.revokeObjectURL(pdfObjectUrl);
      setPdfObjectUrl('');
    }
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
          participant_name: participantName.trim(),
          school_name: schoolName.trim(),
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

    if (certType === 'student') {
      if (!competition) {
        return { message: 'Please select your assigned competition.', focusRef: null };
      }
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

    const validation = validateClientForm();
    if (validation) {
      setErrorMsg(validation.message);
      await reportFailure(null, validation.message);
      validation.focusRef?.current?.focus();
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setCompletedRecord(null);
    if (pdfObjectUrl) {
      window.URL.revokeObjectURL(pdfObjectUrl);
      setPdfObjectUrl('');
    }

    let createdRecordId = null;
    try {
      const payload = {
        certificate_type: certType,
        participant_name: certType === 'school' ? '' : participantName.trim(),
        school_name: certType === 'mentor' ? '' : schoolName.trim(),
        competition: certType === 'student' ? competition : '',
      };

      const initRes = await fetchClient.post(`${API}/techfest/certifications/initiate`, payload);
      const record = initRes?.data;
      if (!record?.id) {
        throw new Error('Could not initiate certificate generation.');
      }
      createdRecordId = record.id;

      const pdfRes = await fetchClient.post(
        `${API}/techfest/certifications/${record.id}/generate`,
        {},
        { responseType: 'blob' }
      );

      const blob = new Blob([pdfRes.data], { type: 'application/pdf' });
      if (!blob || blob.size < 500) {
        throw new Error('Generated PDF was empty.');
      }

      const url = window.URL.createObjectURL(blob);
      const filename = record.filename || 'IIT_Techfest_2026_Certificate.pdf';
      setPdfObjectUrl(url);
      triggerBlobDownload(url, filename);

      await fetchClient.post(`${API}/techfest/certifications/${record.id}/status`, {
        status: 'downloaded',
      });

      setCompletedRecord({
        ...record,
        filename,
      });
      toast.success('Your certificate has been generated and downloaded!');
    } catch (err) {
      const message = await extractErrorMessage(err);
      setErrorMsg(message);
      if (createdRecordId) {
        await reportFailure(createdRecordId, message);
      } else {
        // Initiate already logs 400/403 server-side; only log network errors here
        if (!err?.response) {
          await reportFailure(null, message);
        }
      }
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setParticipantName('');
    setSchoolName('');
    setCompetition('');
    setErrorMsg('');
    setCompletedRecord(null);
    if (pdfObjectUrl) {
      window.URL.revokeObjectURL(pdfObjectUrl);
      setPdfObjectUrl('');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#060913] text-white selection:bg-blue-500/30">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#060913]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3 group">
            <img src="/logo.png" alt="OLL Logo" className="h-9 w-auto object-contain" />
            <div className="hidden sm:block">
              <p className="text-xs uppercase tracking-[0.2em] text-blue-300 font-semibold">OLL × Techfest IIT Bombay</p>
              <p className="text-sm font-bold text-white group-hover:text-blue-200 transition-colors">
                National Robotics Championship 2026
              </p>
            </div>
          </Link>
          <div className="flex items-center gap-2 text-xs text-slate-300 bg-white/5 border border-white/10 px-3 py-1.5 rounded-full">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>{enforceRoster ? 'Verified Participant Portal' : 'Official Certificate Portal'}</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 relative overflow-hidden flex items-center justify-center px-4 py-10 sm:py-14">
        <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[760px] h-[380px] rounded-full bg-gradient-to-r from-red-600/20 via-blue-600/20 to-indigo-600/20 blur-3xl" />

        <div className="relative w-full max-w-2xl">
          <div className="rounded-3xl border border-white/15 bg-gradient-to-b from-slate-900/95 to-slate-950/95 shadow-2xl shadow-blue-950/40 p-6 sm:p-10">
            {/* Header */}
            <div className="text-center mb-7">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/15 border border-blue-400/30 text-blue-200 text-xs font-semibold tracking-wider uppercase mb-4">
                <Award className="w-4 h-4 text-amber-400" />
                Techfest IIT Bombay · Dec 2026
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                Download Your Certificate
              </h1>
              <p className="mt-2.5 text-sm sm:text-base text-slate-300 max-w-lg mx-auto">
                Choose your category below, fill in the exact details to appear on the certificate, and press{' '}
                <span className="text-white font-semibold">Enter</span> to download your PDF.
              </p>
            </div>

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
              {certType === 'student' && (
                <>
                  {/* Input 1: Competition */}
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
                        setParticipantName(e.target.value);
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
                        setSchoolName(e.target.value);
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
                      setParticipantName(e.target.value);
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
                      setSchoolName(e.target.value);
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

              {errorMsg && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <Button
                type="submit"
                disabled={submitting}
                className="w-full h-13 rounded-xl text-base font-bold bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 hover:from-red-500 hover:to-blue-500 text-white shadow-lg shadow-red-900/30 transition-all"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                    Generating Certificate PDF...
                  </>
                ) : (
                  <>
                    <Download className="w-5 h-5 mr-2" />
                    Generate &amp; Download Certificate
                  </>
                )}
              </Button>
            </form>

            {/* Generated Success Card */}
            {completedRecord && (
              <div className="mt-7 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-emerald-200">
                      Certificate generated for {completedRecord.display_name}
                    </p>
                    <p className="text-xs text-emerald-100/80 mt-1 space-x-2">
                      <span>
                        Category:{' '}
                        <span className="font-semibold capitalize">{completedRecord.certificate_type}</span>
                      </span>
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
                    <div className="mt-4 flex flex-wrap gap-2.5">
                      {pdfObjectUrl && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => triggerBlobDownload(pdfObjectUrl, completedRecord.filename)}
                            className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg"
                          >
                            <Download className="w-4 h-4 mr-1.5" />
                            Download Again
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => window.open(pdfObjectUrl, '_blank', 'noopener,noreferrer')}
                            className="border-emerald-400/40 text-emerald-100 hover:bg-emerald-500/20 rounded-lg bg-transparent"
                          >
                            <ExternalLink className="w-4 h-4 mr-1.5" />
                            Open PDF
                          </Button>
                        </>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={handleReset}
                        className="text-slate-300 hover:text-white hover:bg-white/10 rounded-lg"
                      >
                        <RefreshCw className="w-4 h-4 mr-1.5" />
                        Generate Another
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
