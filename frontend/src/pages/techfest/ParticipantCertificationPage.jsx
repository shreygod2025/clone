import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, CheckCircle2, Download, ExternalLink, Loader2, RefreshCw, AlertCircle, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import Footer from '../../components/Footer';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const OLL_LOGO = 'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';
const TECHFEST_LOGO = '/techfest/techfest-iitb-logo.webp';

export default function ParticipantCertificationPage() {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [certResult, setCertResult] = useState(null); // { id, name, blobUrl, filename }
  const blobUrlRef = useRef(null);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  const triggerDownload = (url, filename) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const logFailureBestEffort = async (participantName, reason, recordId = null) => {
    try {
      if (recordId) {
        await fetchClient.post(`${API}/techfest/certifications/${recordId}/status`, {
          status: 'failed',
          failure_reason: reason,
        });
      } else {
        await fetchClient.post(`${API}/techfest/certifications/log-failure`, {
          participant_name: participantName,
          failure_reason: reason,
        });
      }
    } catch {
      // ignore logging error
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = name.replace(/\s+/g, ' ').trim();
    if (trimmed.length < 2) {
      const msg = 'Please enter your full name (at least 2 characters).';
      setErrorMsg(msg);
      toast.error(msg);
      await logFailureBestEffort(trimmed, msg);
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setCertResult(null);

    let recordId = null;
    try {
      // 1. Store participant name in IIT_Techfest_Certification immediately on submit / Enter
      const initRes = await fetchClient.post(`${API}/techfest/certifications/initiate`, {
        participant_name: trimmed,
      });
      recordId = initRes?.data?.id;
      if (!recordId) {
        throw new Error('Failed to create certification record.');
      }

      // 2. Generate certificate PDF (server marks certificate_generated = true upon creation)
      const pdfRes = await fetchClient.post(
        `${API}/techfest/certifications/${recordId}/generate`,
        {},
        { responseType: 'blob', timeout: 60000 }
      );

      const blob = pdfRes?.data instanceof Blob
        ? pdfRes.data
        : new Blob([pdfRes?.data], { type: 'application/pdf' });

      if (!blob || blob.size < 100) {
        throw new Error('Received empty certificate PDF.');
      }

      const safeFile = trimmed.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Participant';
      const filename = `OLL_Techfest_Certificate_${safeFile}.pdf`;
      const objectUrl = URL.createObjectURL(blob);
      blobUrlRef.current = objectUrl;

      triggerDownload(objectUrl, filename);

      // 3. Confirm downloaded status in IIT_Techfest_Certification
      await fetchClient.post(`${API}/techfest/certifications/${recordId}/status`, {
        status: 'downloaded',
      }).catch(() => {});

      setCertResult({ id: recordId, name: trimmed, blobUrl: objectUrl, filename });
      toast.success('Certificate generated and downloaded!');
    } catch (err) {
      const reason = err?.response?.data?.detail || err?.message || 'Certificate generation failed.';
      setErrorMsg(reason);
      toast.error(reason);
      await logFailureBestEffort(trimmed, reason, recordId);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setCertResult(null);
    setErrorMsg('');
    setName('');
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-[#071633] via-[#0A1F44] to-[#112A5C] text-white">
      {/* Header */}
      <header className="border-b border-white/10 bg-[#071633]/80 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link to="/" aria-label="OLL Home" className="flex items-center">
              <img src={OLL_LOGO} alt="OLL" className="h-8 w-auto object-contain bg-white rounded-md px-2 py-1" />
            </Link>
            <span className="text-white/30">|</span>
            <Link to="/techfest" className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-white/90 hover:text-white">
              <img src={TECHFEST_LOGO} alt="Techfest IIT Bombay" className="h-7 w-auto object-contain" />
              <span className="hidden sm:inline">Techfest IIT Bombay</span>
            </Link>
          </div>
          <Link
            to="/techfest"
            className="text-xs font-semibold px-3 py-1.5 rounded-full border border-white/20 text-white/90 hover:bg-white/10 transition"
          >
            Back to Techfest
          </Link>
        </div>
      </header>

      {/* Main Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-12 sm:py-16">
        <div className="w-full max-w-xl">
          <div className="text-center mb-8">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-red-500/15 border border-red-400/30 text-red-200 text-xs font-semibold uppercase tracking-wider mb-4">
              <Sparkles className="w-3.5 h-3.5 text-[#FCA5A5]" />
              OLL Robotics Championship · IIT Bombay
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight" style={{ fontFamily: 'Manrope, sans-serif' }}>
              Participant Certification
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-300">
              Enter your full name below and press <span className="font-semibold text-white">Enter</span> to generate and download your official certificate PDF.
            </p>
          </div>

          <div className="bg-white text-slate-900 rounded-2xl shadow-2xl border border-white/20 p-6 sm:p-8">
            {!certResult ? (
              <form onSubmit={handleSubmit} className="space-y-5" data-testid="participant-certification-form">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                  <div className="w-11 h-11 rounded-xl bg-[#0A1F44]/10 flex items-center justify-center text-[#0A1F44]">
                    <Award className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="font-bold text-[#0A1F44] text-lg">Download Your Certificate</h2>
                    <p className="text-xs text-slate-500">Printed exactly as entered below</p>
                  </div>
                </div>

                <div>
                  <label htmlFor="participant-name-input" className="block text-sm font-semibold text-slate-700 mb-2">
                    Participant Full Name
                  </label>
                  <Input
                    id="participant-name-input"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="e.g. Aarav Sharma"
                    maxLength={120}
                    autoFocus
                    disabled={submitting}
                    className="h-12 text-base font-medium border-slate-300 focus-visible:ring-[#0A1F44]"
                    data-testid="participant-cert-name-input"
                  />
                </div>

                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700" data-testid="participant-cert-error">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={submitting || !name.trim()}
                  className="w-full h-12 text-base font-bold bg-[#DC2626] hover:bg-[#B91C1C] text-white"
                  data-testid="participant-cert-submit-btn"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Generating Certificate...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 mr-2" />
                      Generate &amp; Download Certificate
                    </>
                  )}
                </Button>
              </form>
            ) : (
              <div className="space-y-5 text-center" data-testid="participant-cert-success">
                <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-xl font-extrabold text-[#0A1F44]">Certificate Ready!</h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Generated for <span className="font-bold text-slate-900">{certResult.name}</span>
                  </p>
                  <p className="text-xs text-slate-400 mt-1 font-mono">
                    ID: {certResult.id.slice(0, 8).toUpperCase()}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <Button
                    type="button"
                    onClick={() => triggerDownload(certResult.blobUrl, certResult.filename)}
                    className="flex-1 h-11 bg-[#0A1F44] hover:bg-[#132F63] text-white font-semibold"
                    data-testid="participant-cert-download-again-btn"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Download PDF
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.open(certResult.blobUrl, '_blank', 'noopener,noreferrer')}
                    className="flex-1 h-11 border-slate-300 text-slate-700 font-semibold"
                    data-testid="participant-cert-preview-btn"
                  >
                    <ExternalLink className="w-4 h-4 mr-2" />
                    View PDF
                  </Button>
                </div>

                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#DC2626] hover:underline pt-1"
                  data-testid="participant-cert-reset-btn"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Generate for another name
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
