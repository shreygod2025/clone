import { useState, useEffect } from 'react';
import fetchClient from '@/utils/fetchClient';
import { toast } from 'sonner';
import { Check, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
// Served from the app's own /public folder so it loads reliably on any device.
const HERO_IMG = '/images/discover-hero.png';

const PLANS = [
  {
    id: 'monthly',
    label: 'Monthly',
    price: '₹3,000',
    per: '/month',
    sub: 'Billed every month',
    savings: '',
  },
  {
    id: 'annual',
    label: 'Annual',
    price: '₹2,500',
    per: '/month',
    sub: '₹30,000 billed up-front · 12 months',
    savings: 'Save ₹6,000',
    recommended: true,
  },
];

const DiscoverPayment = () => {
  const [form, setForm] = useState({
    student_name: '',
    parent_phone: '',
    plan: 'annual',
  });
  const [busy, setBusy] = useState(false);
  const [cashfreeReady, setCashfreeReady] = useState(false);

  // Load Cashfree v3 JS SDK once. We use the SDK's `checkout()` method with
  // paymentSessionId — the legacy /forms/<session> URL returns "Invalid form".
  useEffect(() => {
    if (window.Cashfree) { setCashfreeReady(true); return; }
    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.async = true;
    script.onload = () => setCashfreeReady(true);
    script.onerror = () => toast.error('Payment SDK failed to load — please refresh');
    document.head.appendChild(script);
  }, []);

  const update = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  const validate = () => {
    if (form.student_name.trim().length < 2) return 'Please enter the student\u2019s name';
    const digits = (form.parent_phone || '').replace(/\D/g, '');
    if (digits.length < 10) return 'Please enter a valid 10-digit parent phone number';
    if (!['monthly', 'annual'].includes(form.plan)) return 'Please choose a plan';
    return null;
  };

  const handlePay = async () => {
    const err = validate();
    if (err) { toast.error(err); return; }
    if (!cashfreeReady || !window.Cashfree) {
      toast.error('Payment SDK is still loading — try again in a second');
      return;
    }
    setBusy(true);
    try {
      const create = await fetchClient.post(`${API}/discover/create-booking`, form);
      const bookingId = create.data.booking_id;
      const init = await fetchClient.post(`${API}/discover/initiate-payment`, {
        booking_id: bookingId,
        frontend_url: window.location.origin,
      });
      const { payment_session_id, environment, order_id } = init.data || {};
      if (!payment_session_id) {
        toast.error('Could not initialise the payment session.');
        return;
      }

      const cashfree = window.Cashfree({
        mode: environment === 'production' ? 'production' : 'sandbox',
      });
      const result = await cashfree.checkout({
        paymentSessionId: payment_session_id,
        redirectTarget: '_self',
      });

      if (result?.error) {
        toast.error(result.error.message || 'Payment was not completed. Please try again.');
      } else if (result?.redirect) {
        // Cashfree is redirecting to its checkout / back to return URL
      } else if (order_id) {
        // Fallback: navigate to our own success page which polls verify
        window.location.href = `${window.location.origin}/discover/success?order_id=${order_id}&booking_id=${bookingId}`;
      }
    } catch (e) {
      const msg = e?.response?.data?.detail || 'Something went wrong. Please try again.';
      toast.error(typeof msg === 'string' ? msg : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white" data-testid="discover-page">
      {/* Hero image */}
      <div className="max-w-5xl mx-auto px-4 pt-6">
        <img
          src={HERO_IMG}
          alt="52 Weeks Skills — a new skill every week for your child"
          loading="eager"
          decoding="async"
          className="block w-full h-auto max-w-full rounded-2xl shadow-sm border border-slate-100"
          data-testid="discover-hero-image"
        />
      </div>

      {/* Form + Plans */}
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 md:p-6" data-testid="discover-form">
          <h2 className="text-xl md:text-2xl font-bold text-slate-900">Enrol your child</h2>
          <p className="text-sm text-slate-500 mt-1">A new skill every week · 52 weeks of guided discovery</p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-5">
            <div>
              <label className="text-xs font-medium text-slate-700">Student Name *</label>
              <input
                type="text"
                value={form.student_name}
                onChange={(e) => update('student_name', e.target.value)}
                placeholder="e.g. Aarav Sharma"
                className="mt-1 w-full h-11 px-3 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                data-testid="discover-input-student-name"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">Parent Phone *</label>
              <input
                type="tel"
                value={form.parent_phone}
                onChange={(e) => update('parent_phone', e.target.value.replace(/[^\d+\s-]/g, ''))}
                placeholder="10-digit mobile"
                inputMode="numeric"
                className="mt-1 w-full h-11 px-3 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                data-testid="discover-input-parent-phone"
              />
            </div>
          </div>

          <div className="mt-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
              Choose a plan
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PLANS.map((p) => {
                const selected = form.plan === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => update('plan', p.id)}
                    className={`relative text-left rounded-xl border-2 p-4 transition-all ${
                      selected
                        ? 'border-[#D63031] bg-red-50/60 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                    data-testid={`discover-plan-${p.id}`}
                  >
                    {p.recommended && (
                      <span className="absolute -top-2 right-3 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-white uppercase tracking-wider">
                        Best value
                      </span>
                    )}
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{p.label}</div>
                        <div className="mt-1 flex items-baseline gap-1">
                          <span className="text-2xl font-bold text-slate-900">{p.price}</span>
                          <span className="text-xs text-slate-500">{p.per}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">{p.sub}</div>
                        {p.savings && (
                          <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                            {p.savings}
                          </div>
                        )}
                      </div>
                      <div className={`w-5 h-5 rounded-full flex-shrink-0 flex items-center justify-center border-2 ${selected ? 'border-[#D63031] bg-[#D63031]' : 'border-slate-300'}`}>
                        {selected && <Check className="w-3 h-3 text-white" />}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            onClick={handlePay}
            disabled={busy}
            className="mt-6 w-full h-12 rounded-xl bg-[#D63031] hover:bg-red-700 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            data-testid="discover-pay-btn"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
            {busy ? 'Redirecting to secure payment…' : `Pay ${form.plan === 'annual' ? '₹30,000' : '₹3,000'} & Enrol`}
          </button>

          <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Secure checkout via Cashfree · UPI · Cards · Netbanking · Wallets
          </div>
        </div>

        <div className="text-center text-xs text-slate-400">
          Questions? Email <a href="mailto:info@oll.co" className="text-red-600 hover:underline">info@oll.co</a>
        </div>
      </div>
    </div>
  );
};

export default DiscoverPayment;
