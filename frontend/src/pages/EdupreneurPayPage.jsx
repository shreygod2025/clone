import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { CheckCircle2, CreditCard, ExternalLink, ShieldCheck, ClipboardCheck, ArrowLeft, Calendar, Clock } from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { formatWebinarDate, formatWebinarTime } from '../utils/webinarFormat';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

export function EdupreneurPayPage() {
  const { kind, token } = useParams();
  const [searchParams] = useSearchParams();
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);

  const loadInfo = async () => {
    try {
      const res = await fetchClient.get(`${API}/edupreneur-crm/public/payment-info/${kind}/${token}`);
      setInfo(res.data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Invalid payment link');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const orderId = searchParams.get('order_id');
    if (orderId) {
      fetchClient.post(`${API}/edupreneur-crm/payments/verify/${orderId}`).finally(loadInfo);
    } else {
      loadInfo();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, token]);

  const handlePayNow = async () => {
    setPaying(true);
    try {
      const res = await fetchClient.post(`${API}/edupreneur-crm/public/create-payment-session/${kind}/${token}`);
      const { payment_session_id, environment, order_id } = res.data;
      if (window.Cashfree) {
        const cf = window.Cashfree({ mode: environment === 'production' ? 'production' : 'sandbox' });
        await cf.checkout({ paymentSessionId: payment_session_id, redirectTarget: '_self' });
      } else {
        toast.info(`Cashfree session created (${order_id}). Redirecting...`);
        await fetchClient.post(`${API}/edupreneur-crm/payments/verify/${order_id}`);
        loadInfo();
      }
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Could not initiate payment');
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Navbar />
      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-12">
        <Link to="/edupreneur" className="inline-flex items-center text-xs font-semibold text-slate-600 hover:text-[#0A1F44] mb-4">
          <ArrowLeft className="w-3.5 h-3.5 mr-1" /> Back to OLL Edupreneur
        </Link>
        {loading ? (
          <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">Loading payment details...</div>
        ) : !info ? (
          <div className="bg-white rounded-2xl p-8 text-center border border-red-200 text-red-600">Payment link not found or expired.</div>
        ) : info.already_paid ? (
          <div className="bg-white rounded-2xl p-8 border border-emerald-200 shadow-sm text-center space-y-4">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h1 className="text-2xl font-bold text-[#0A1F44]">
              {kind === 'seminar' ? 'Webinar Registration Confirmed!' : 'Onboarding Payment Confirmed!'}
            </h1>
            <p className="text-sm text-slate-600">
              Hi <strong>{info.name}</strong>, your ₹{info.amount} payment (Txn: <code>{info.transaction_id}</code>) is verified.
            </p>
            {kind === 'seminar' && (formatWebinarDate(info.webinar_date, info.webinar_scheduled_at) || formatWebinarTime(info.webinar_time, info.webinar_scheduled_at)) && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-700 flex flex-wrap items-center justify-center gap-4">
                {formatWebinarDate(info.webinar_date, info.webinar_scheduled_at) && (
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Calendar className="w-3.5 h-3.5 text-[#D63031]" /> {formatWebinarDate(info.webinar_date, info.webinar_scheduled_at)}
                  </span>
                )}
                {formatWebinarTime(info.webinar_time, info.webinar_scheduled_at) && (
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Clock className="w-3.5 h-3.5 text-[#1E3A5F]" /> {formatWebinarTime(info.webinar_time, info.webinar_scheduled_at)}
                  </span>
                )}
              </div>
            )}
            {kind === 'seminar' && info.webinar_join_link && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-2">
                <div className="text-xs font-bold uppercase text-blue-800">Webinar Joining Link</div>
                <a href={info.webinar_join_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-bold text-blue-700 underline break-all">
                  {info.webinar_join_link} <ExternalLink className="w-4 h-4" />
                </a>
                <p className="text-xs text-slate-600">WhatsApp reminders will be sent 24 hours, 1 hour, and 10 minutes before the session.</p>
              </div>
            )}
            {kind === 'onboarding' && (
              <p className="text-sm text-emerald-700 font-medium">
                Your LMS account &amp; Sales Training onboarding workflow has been triggered. Watch WhatsApp &amp; Email for your Academy credentials.
              </p>
            )}
          </div>
        ) : (
          <div className="bg-white rounded-2xl p-6 md:p-8 border border-slate-200 shadow-lg space-y-5">
            <div>
              <span className="text-xs font-bold uppercase tracking-widest text-[#D63031]">
                {kind === 'seminar' ? 'Step 02 · Launch Webinar' : 'Step 04 · Selected Partner Onboarding'}
              </span>
              <h1 className="text-2xl font-bold text-[#0A1F44] mt-1">
                {kind === 'seminar' ? info.webinar_title || 'OLL Edupreneur Launch Webinar' : 'OLL Edupreneur Onboarding Fee'}
              </h1>
            </div>
            <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 text-sm space-y-1.5">
              <div><strong>Candidate:</strong> {info.name}</div>
              <div><strong>Mobile:</strong> {info.phone}</div>
              {kind === 'seminar' && formatWebinarDate(info.webinar_date, info.webinar_scheduled_at) && (
                <div><strong>Webinar Date:</strong> {formatWebinarDate(info.webinar_date, info.webinar_scheduled_at)}</div>
              )}
              {kind === 'seminar' && formatWebinarTime(info.webinar_time, info.webinar_scheduled_at) && (
                <div><strong>Webinar Time:</strong> {formatWebinarTime(info.webinar_time, info.webinar_scheduled_at)}</div>
              )}
              <div className="text-xl font-extrabold text-[#0A1F44] pt-2">Amount Due: ₹{info.amount}</div>
            </div>
            {kind === 'onboarding' && info.selection_status !== 'selected' ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
                Only candidates selected after the webinar &amp; assessment can complete the onboarding payment.
              </div>
            ) : (
              <>
                <div className="flex items-start gap-2 text-xs text-slate-500">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>Verified via Cashfree Payment Gateway. On completion you&apos;ll immediately receive confirmation on WhatsApp.</span>
                </div>
                <Button onClick={handlePayNow} disabled={paying} className="w-full bg-[#D63031] hover:bg-[#b52828] text-white font-bold py-6 text-base">
                  <CreditCard className="w-4 h-4 mr-2" /> {paying ? 'Opening Checkout...' : `Pay ₹${info.amount} Securely`}
                </Button>
              </>
            )}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}

const ASSESSMENT_QUESTIONS = [
  { key: 'four_areas', label: '1. Name the four learning areas included in OLL Future Skills:' },
  { key: 'inclusions', label: '2. What is included in the programme besides textbooks?' },
  { key: 'decision_makers', label: '3. Who are the likely decision-makers in a school?' },
  { key: 'first_school', label: '4. How would you identify and approach your first target school?' },
  { key: 'existing_book', label: '5. What would you do if a school says it already has a computer textbook?' },
  { key: 'support_needed', label: '6. What support would you need from OLL?' },
];

export function EdupreneurAssessmentPage() {
  const { token } = useParams();
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await fetchClient.post(`${API}/edupreneur-crm/public/assessment/${token}`, { answers });
      setSubmitted(true);
      toast.success('Post-webinar assessment submitted!');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Navbar />
      <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-12">
        <div className="bg-white rounded-2xl p-6 md:p-8 border border-slate-200 shadow-sm">
          <div className="flex items-center gap-2 text-[#1E3A5F] font-bold text-xs uppercase tracking-widest mb-1">
            <ClipboardCheck className="w-4 h-4 text-[#D63031]" /> Post-Webinar Assessment
          </div>
          <h1 className="text-2xl font-bold text-[#0A1F44] mb-4">OLL Edupreneur Selection Assessment</h1>
          {submitted ? (
            <div className="p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <div className="font-bold text-emerald-900">Assessment Submitted!</div>
              <p className="text-sm text-emerald-800">Our OLL team will review your responses and reach out for your personal selection discussion.</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {ASSESSMENT_QUESTIONS.map((q) => (
                <div key={q.key}>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{q.label}</label>
                  <Textarea
                    rows={2}
                    required
                    value={answers[q.key] || ''}
                    onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })}
                    placeholder="Your response..."
                  />
                </div>
              ))}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">7. Top 5 Target Schools &amp; City You Will Approach First</label>
                <Input required value={answers.top_schools || ''} onChange={(e) => setAnswers({ ...answers, top_schools: e.target.value })} />
              </div>
              <Button type="submit" disabled={submitting} className="w-full bg-[#D63031] hover:bg-[#b52828] text-white font-bold">
                {submitting ? 'Submitting...' : 'Submit Post-Webinar Assessment'}
              </Button>
            </form>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
