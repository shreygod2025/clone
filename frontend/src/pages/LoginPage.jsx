import { useState, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Phone, Shield, GraduationCap, User, Building2 } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from 'sonner';
import { useUserAuth } from '../context/UserAuthContext';
import Navbar from '../components/Navbar';
import PhoneInput from '../components/PhoneInput';

const LoginPage = () => {
  const navigate = useNavigate();
  const { sendOTP, verifyOTP, educatorLogin } = useUserAuth();
  const [step, setStep] = useState('type'); // type, phone, otp
  const [loginType, setLoginType] = useState('student'); // student, educator
  const [phone, setPhone] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [email, setEmail] = useState('');
  const [showEmailFallback, setShowEmailFallback] = useState(false);
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [otpSentViaWhatsApp, setOtpSentViaWhatsApp] = useState(false);
  const [otpChannel, setOtpChannel] = useState('whatsapp');
  const [maskedEmail, setMaskedEmail] = useState('');
  const toastShownRef = useRef(false);

  const getFullPhone = () => countryCode === '+91' ? phone : `${countryCode}${phone}`;

  const handleSendOTP = async () => {
    if (!phone || phone.length < 10) {
      toast.error('Please enter a valid phone number');
      return;
    }
    if (showEmailFallback && (!email.trim() || !email.includes('@'))) {
      toast.error('Please enter a valid email address to receive your OTP');
      return;
    }
    setLoading(true);
    const result = await sendOTP(getFullPhone(), loginType, email.trim() || null);
    setLoading(false);
    
    if (result.success) {
      setOtpSentViaWhatsApp(result.sent === true && result.channel !== 'email');
      setOtpChannel(result.channel || 'whatsapp');
      setMaskedEmail(result.maskedEmail || '');
      if (result.sent) {
        toast.success(result.message || (result.channel === 'email' ? 'OTP sent to your email!' : 'OTP sent to your WhatsApp!'));
        setStep('otp');
      } else {
        toast.error('Failed to send OTP. Please try again.');
      }
    } else {
      const msg = result.message || 'Failed to send OTP';
      if (/email|credits|unavailable/i.test(msg)) {
        setShowEmailFallback(true);
      }
      toast.error(msg);
    }
  };

  const handleVerifyOTP = async () => {
    if (!otp || otp.length < 4) {
      toast.error('Please enter the OTP');
      return;
    }
    setLoading(true);
    
    let result;
    if (loginType === 'educator') {
      result = await educatorLogin(getFullPhone(), otp);
    } else {
      result = await verifyOTP(getFullPhone(), otp, loginType);
    }
    setLoading(false);
    
    if (result.success) {
      if (!toastShownRef.current) {
        toastShownRef.current = true;
        toast.success('Login successful!');
      }
      navigate(loginType === 'educator' ? '/educator-dashboard' : '/my-bookings');
    } else {
      toast.error(result.message);
    }
  };

  const handleBack = () => {
    if (step === 'otp') {
      setStep('phone');
      setOtp('');
    } else if (step === 'phone') {
      setStep('type');
      setPhone('');
      setEmail('');
      setShowEmailFallback(false);
    } else {
      navigate('/');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex flex-col">
      <Navbar />
      
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="glass-card rounded-3xl p-6 md:p-8 max-w-md w-full animate-slide-up">
          <button 
            onClick={handleBack}
            className="flex items-center gap-2 text-slate-600 hover:text-[#1E3A5F] mb-6"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>

          {/* Step 1: Choose Login Type */}
          {step === 'type' && (
            <>
              <div className="w-16 h-16 rounded-2xl bg-[#1E3A5F]/10 flex items-center justify-center mx-auto mb-6">
                <Phone className="w-8 h-8 text-[#1E3A5F]" />
              </div>
              <h1 className="text-2xl font-bold text-[#1E3A5F] mb-2 text-center" style={{ fontFamily: 'Manrope, sans-serif' }}>
                Login to OLL
              </h1>
              <p className="text-slate-500 mb-6 text-center">
                Select how you want to continue
              </p>

              <div className="space-y-3">
                <button
                  onClick={() => { setLoginType('student'); setStep('phone'); }}
                  className="w-full p-4 rounded-xl border-2 border-slate-200 hover:border-[#1E3A5F] transition-all flex items-center gap-4 group"
                  data-testid="login-type-learner"
                >
                  <div className="w-12 h-12 rounded-lg bg-blue-100 flex items-center justify-center group-hover:bg-blue-200 transition-colors">
                    <User className="w-6 h-6 text-blue-600" />
                  </div>
                  <div className="text-left">
                    <p className="font-semibold text-[#1E3A5F]">Learner</p>
                    <p className="text-sm text-slate-500">Bookings, sessions &amp; shop orders</p>
                  </div>
                </button>

                <button
                  onClick={() => { setLoginType('school'); setStep('phone'); }}
                  className="w-full p-4 rounded-xl border-2 border-slate-200 hover:border-emerald-500 transition-all flex items-center gap-4 group"
                  data-testid="login-type-school"
                >
                  <div className="w-12 h-12 rounded-lg bg-emerald-100 flex items-center justify-center group-hover:bg-emerald-200 transition-colors">
                    <Building2 className="w-6 h-6 text-emerald-600" />
                  </div>
                  <div className="text-left">
                    <p className="font-semibold text-[#1E3A5F]">School</p>
                    <p className="text-sm text-slate-500">School receipts &amp; subscriptions</p>
                  </div>
                </button>

                <button
                  onClick={() => { setLoginType('educator'); setStep('phone'); }}
                  className="w-full p-4 rounded-xl border-2 border-slate-200 hover:border-[#D63031] transition-all flex items-center gap-4 group"
                  data-testid="login-type-educator"
                >
                  <div className="w-12 h-12 rounded-lg bg-red-100 flex items-center justify-center group-hover:bg-red-200 transition-colors">
                    <GraduationCap className="w-6 h-6 text-[#D63031]" />
                  </div>
                  <div className="text-left">
                    <p className="font-semibold text-[#1E3A5F]">Educator</p>
                    <p className="text-sm text-slate-500">View assigned demos</p>
                  </div>
                </button>
              </div>
            </>
          )}

          {/* Step 2: Enter Phone */}
          {step === 'phone' && (
            <>
              <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6 ${
                loginType === 'educator' ? 'bg-red-100' : loginType === 'school' ? 'bg-emerald-100' : 'bg-[#1E3A5F]/10'
              }`}>
                {loginType === 'educator'
                  ? <GraduationCap className="w-8 h-8 text-[#D63031]" />
                  : loginType === 'school'
                  ? <Building2 className="w-8 h-8 text-emerald-600" />
                  : <Phone className="w-8 h-8 text-[#1E3A5F]" />
                }
              </div>
              <h1 className="text-2xl font-bold text-[#1E3A5F] mb-2 text-center" style={{ fontFamily: 'Manrope, sans-serif' }}>
                {loginType === 'educator' ? 'Educator Login' : loginType === 'school' ? 'School Login' : 'Login to OLL'}
              </h1>
              <p className="text-slate-500 mb-6 text-center">
                {loginType === 'school' ? 'Enter the phone used during school onboarding' : 'Enter your phone number to continue'}
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Phone Number</label>
                  <PhoneInput
                    value={phone}
                    onChange={setPhone}
                    countryCode={countryCode}
                    onCountryCodeChange={setCountryCode}
                    placeholder="Enter phone number"
                    data-testid="login-phone"
                  />
                </div>
                {showEmailFallback && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                    <label className="block text-xs font-semibold text-amber-900">
                      WhatsApp OTP is currently unavailable. Enter your email to receive the OTP:
                    </label>
                    <Input
                      type="email"
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      data-testid="login-email-fallback"
                      autoFocus
                    />
                  </div>
                )}
                <Button 
                  onClick={handleSendOTP}
                  disabled={loading || phone.length < 10}
                  className="w-full bg-[#D63031] hover:bg-[#b52828]"
                  data-testid="send-otp-btn"
                >
                  {loading ? 'Sending...' : showEmailFallback ? 'Send OTP via Email' : 'Send OTP'}
                </Button>
                {!showEmailFallback && (
                  <button
                    type="button"
                    onClick={() => setShowEmailFallback(true)}
                    className="w-full text-xs text-slate-500 hover:text-[#1E3A5F] underline"
                  >
                    Receive OTP via email instead
                  </button>
                )}
              </div>
            </>
          )}

          {/* Step 3: Enter OTP */}
          {step === 'otp' && (
            <>
              <div className="w-16 h-16 rounded-2xl bg-green-100 flex items-center justify-center mx-auto mb-6">
                <Shield className="w-8 h-8 text-green-600" />
              </div>
              <h1 className="text-2xl font-bold text-[#1E3A5F] mb-2 text-center" style={{ fontFamily: 'Manrope, sans-serif' }}>
                Enter OTP
              </h1>
              <p className="text-slate-500 mb-6 text-center">
                {otpChannel === 'email' ? (
                  <>OTP sent to your <span className="text-blue-600 font-medium">email</span>{maskedEmail ? ` (${maskedEmail})` : ''}</>
                ) : otpSentViaWhatsApp ? (
                  <>OTP sent via <span className="text-green-600 font-medium">WhatsApp</span> to {phone}</>
                ) : (
                  <>OTP sent to {phone}</>
                )}
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Enter OTP</label>
                  <Input
                    type="text"
                    placeholder="••••"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="text-2xl text-center tracking-widest"
                    maxLength={4}
                    data-testid="login-otp"
                  />
                  {otpChannel !== 'email' && !otpSentViaWhatsApp && (
                    <p className="text-xs text-slate-400 mt-2 text-center">
                      Check your WhatsApp for OTP
                    </p>
                  )}
                </div>
                <Button 
                  onClick={handleVerifyOTP}
                  disabled={loading || otp.length < 4}
                  className="w-full bg-[#D63031] hover:bg-[#b52828]"
                  data-testid="verify-otp-btn"
                >
                  {loading ? 'Verifying...' : 'Verify & Login'}
                </Button>
                <button
                  onClick={() => {
                    setOtp('');
                    handleSendOTP();
                  }}
                  className="w-full text-sm text-slate-500 hover:text-[#1E3A5F]"
                >
                  Resend OTP
                </button>
              </div>
            </>
          )}

          {step !== 'type' && (
            <p className="text-center text-sm text-slate-500 mt-6">
              {loginType === 'educator' ? (
                <>Not an educator? <Link to="/educator" className="text-[#D63031] hover:underline">Apply here</Link></>
              ) : loginType === 'school' ? (
                <>Interested for your school? <Link to="/schools" className="text-emerald-600 hover:underline">Partner with us</Link></>
              ) : (
                <>Don't have a booking? <Link to="/student" className="text-[#D63031] hover:underline">Book a Demo</Link></>
              )}
            </p>
          )}
        </div>
      </main>
    </div>
  );
};

export default LoginPage;
