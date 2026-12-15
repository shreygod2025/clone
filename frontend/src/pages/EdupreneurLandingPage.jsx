import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, BookOpen, CheckCircle2, Cpu, GraduationCap, ShieldCheck,
  Users, Briefcase, Clock, Calendar, Award, Sparkles, AlertCircle, Layers
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { useSeo } from '../hooks/useSeo';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const AUDIENCE_LIST = [
  { role: 'Computer / ICT Teachers', motivation: 'Career growth, recognition & independent income', angle: 'Use your understanding of schools to explore an independent education business.' },
  { role: 'Computer HODs / Coordinators', motivation: 'Professional growth & influence in education', angle: 'Help schools introduce practical Future Skills learning.' },
  { role: 'School Book Sales Professionals', motivation: 'Expand portfolio & business revenue', angle: 'Add a differentiated 4-in-1 Future Skills programme to your school offering.' },
  { role: 'Book Distributors / Suppliers', motivation: 'New products & school relationships', angle: 'Extend your existing school distribution network with curriculum + kits + LMS.' },
  { role: 'Ex-Teachers / School Consultants', motivation: 'Stay connected to education with meaningful work', angle: 'Turn your academic experience and trust into an independent venture.' },
  { role: 'School-Connected Entrepreneurs', motivation: 'Entrepreneurial ownership with ecosystem support', angle: 'Build a structured education business backed by OLL backend fulfilment.' },
];

const WORKSHOP_AGENDA = [
  ['0–5 min', 'Welcome & Context', 'Why Future Skills and school technology expectations are changing.'],
  ['5–12 min', 'The School Opportunity', 'What K–12 schools look for beyond traditional computer lessons.'],
  ['12–22 min', 'OLL & Future Skills', 'ICT, Coding, AI & Robotics — structured grade-wise approach.'],
  ['22–32 min', 'Product Demonstration', 'Live walkthrough of books, practical kits, virtual labs & LMS.'],
  ['32–42 min', 'Edupreneur Model', 'Transparent procurement vs school pricing & gross difference math.'],
  ['42–50 min', 'Building School Relationships', 'Approaching principals/HODs, first meetings & demonstrations.'],
  ['50–55 min', 'OLL Support & Onboarding', '12-module Academy, starter resources, fulfilment & escalation SLAs.'],
  ['55–60 min', 'Q&A and Next Step', 'Post-workshop assessment, selection discussion & transparent offer terms.'],
];

const JOURNEY_STEPS = [
  { step: '01', title: 'Attract', desc: 'Explore the Playbook & apply online' },
  { step: '02', title: 'Qualify', desc: 'Screening on school access & readiness' },
  { step: '03', title: 'Orient (₹99)', desc: '60-min practical Edupreneur Launch Workshop' },
  { step: '04', title: 'Select', desc: 'Post-webinar assessment & personal discussion' },
  { step: '05', title: 'Convert', desc: 'Agreement & ₹5,000 onboarding fee' },
  { step: '06', title: 'Activate', desc: '12-module Academy + certification -> Partner CRM access' },
];

const ACADEMY_MODULES = [
  '1. Welcome to OLL',
  '2. Understanding the Edupreneur Business',
  '3. Understanding the Education Industry',
  '4. OLL Product Masterclass (ICT, Coding, AI, Robotics)',
  '5. Product Demonstration Training',
  '6. Finding & Generating School Leads',
  '7. School Stakeholder Management',
  '8. School Sales Masterclass',
  '9. Objection Handling',
  '10. Commercial & Operational Processes',
  '11. Marketing & Business Development',
  '12. Assessment & Certification (>=80% Pass)',
];

const INITIAL_FORM = {
  name: '',
  phone: '',
  whatsapp: '',
  email: '',
  city: '',
  state: '',
  profession: '',
  organisation: '',
  years_of_experience: '',
  applicant_category: 'Computer / ICT Teacher',
  schools_connected: '',
  decision_makers_accessible: '',
  school_boards: 'CBSE, ICSE',
  territory: '',
  weekly_availability: '10-15 hours/week',
  book_portfolio: '',
  willing_to_visit_schools: true,
  comfort_with_demos: true,
  investment_readiness: true,
  currently_school_employed: false,
  outside_activity_permitted: true,
  consent_whatsapp: true,
  consent_terms: true,
};

export default function EdupreneurLandingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const applyRef = useRef(null);
  const [form, setForm] = useState(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState(null);
  const [config, setConfig] = useState({ seminar_fee: 99, onboarding_fee: 5000 });

  useSeo({
    title: 'Become an OLL Edupreneur | Build Your Own Education Business',
    description: 'Partner with OLL as an independent Edupreneur to bring Future Skills (ICT, Coding, AI & Robotics) to K-12 schools. Join our ₹99 Edupreneur Launch Workshop.',
    canonical: 'https://oll.co/edupreneur',
  });

  useEffect(() => {
    fetchClient.get(`${API}/edupreneur-crm/public/config`).then((res) => {
      if (res.data) setConfig(res.data);
    }).catch(() => {});
  }, []);

  const scrollToApply = () => applyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.phone.trim()) {
      toast.error('Full name and 10-digit mobile number are required');
      return;
    }
    if (!form.consent_terms) {
      toast.error('Please acknowledge the independent partner disclosure and terms');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        ...form,
        whatsapp: form.whatsapp || form.phone,
        territory: form.territory || form.city,
        source: searchParams.get('utm_source') || 'landing_page',
        campaign: searchParams.get('utm_campaign') || '',
        ad_set: searchParams.get('utm_medium') || '',
        ad_name: searchParams.get('utm_content') || '',
      };
      const res = await fetchClient.post(`${API}/edupreneur-crm/public/apply`, payload);
      setSubmittedResult(res.data);
      toast.success(res.data?.duplicate ? 'Application found — ready for ₹99 workshop booking!' : 'Application submitted! Check WhatsApp & proceed to workshop booking.');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      <Navbar variant="pill" />

      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0A1F44] via-[#132E5E] to-[#1E3A5F] text-white py-16 md:py-24 px-4">
        <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[#D63031]/20 blur-3xl pointer-events-none" />
        <div className="max-w-6xl mx-auto grid md:grid-cols-12 gap-10 items-center relative z-10">
          <div className="md:col-span-7 space-y-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs font-bold tracking-widest uppercase text-amber-300">
              <Sparkles className="w-3.5 h-3.5" /> OLL Edupreneur Network
            </span>
            <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight" style={{ fontFamily: 'Manrope, sans-serif' }}>
              Become an Edupreneur. <br />
              <span className="text-red-400">Build Your Own Education Business</span> with OLL.
            </h1>
            <p className="text-base sm:text-lg text-blue-100/90 leading-relaxed max-w-2xl">
              Turn your passion for education, professional experience, and school connections into an independent business opportunity. <strong>You bring the ambition and school relationships.</strong> OLL brings the Future Skills programme, curriculum, books, kits, technology, training, and operational support.
            </p>
            <div className="bg-white/10 border border-white/15 rounded-xl p-4 text-xs sm:text-sm text-blue-100/90 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
              <span>
                <strong>Transparent Independent Business Model:</strong> Not a salaried vacancy. There are no guaranteed earnings, no guaranteed school orders, and non-exclusive territory by default. Full terms are governed by a written Edupreneur Agreement.
              </span>
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button onClick={scrollToApply} size="lg" className="bg-[#D63031] hover:bg-[#b52828] text-white font-bold px-7 rounded-full shadow-lg" data-testid="edupreneur-hero-apply-btn">
                Apply &amp; Book ₹{config.seminar_fee || 99} Workshop <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
              <a href="#commercial-model" className="inline-flex items-center px-6 py-3 rounded-full border border-white/30 text-white font-semibold hover:bg-white/10 transition text-sm">
                View Commercial Model
              </a>
            </div>
          </div>

          <div className="md:col-span-5">
            <div className="bg-white text-slate-900 rounded-2xl p-6 shadow-2xl border border-slate-100 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#D63031]">Next Step</p>
                  <h3 className="text-lg font-bold text-[#0A1F44]">₹{config.seminar_fee || 99} Edupreneur Launch Workshop</h3>
                </div>
                <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold">60 Mins Live</span>
              </div>
              <p className="text-sm text-slate-600">
                A practical workshop on <em>How to Start Your Own Education Business</em> — covering school Future Skills demand, live books + robotics kits demo, pricing math, and the 12-module Academy.
              </p>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="font-bold text-[#1E3A5F]">Grades 1–5 Gross Diff.</div>
                  <div className="text-lg font-extrabold text-emerald-600 mt-0.5">₹415 / student</div>
                  <div className="text-slate-500">₹275 OLL → ₹690 suggested</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="font-bold text-[#1E3A5F]">Grades 6–8 Gross Diff.</div>
                  <div className="text-lg font-extrabold text-emerald-600 mt-0.5">₹490 / student</div>
                  <div className="text-slate-500">₹300 OLL → ₹790 suggested</div>
                </div>
              </div>
              <Button onClick={scrollToApply} className="w-full bg-[#1E3A5F] hover:bg-[#152942] text-white font-semibold" data-testid="edupreneur-card-apply-btn">
                Submit Application for Shortlisting <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* 6-Stage Journey */}
      <section className="py-14 px-4 bg-slate-50 border-b border-slate-200">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-10">
            <p className="text-xs font-bold uppercase tracking-widest text-[#D63031]">Your Journey at a Glance</p>
            <h2 className="text-2xl md:text-3xl font-bold text-[#0A1F44] mt-1">From Application to School-Ready Partner</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
            {JOURNEY_STEPS.map((j) => (
              <div key={j.step} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
                <div className="text-xs font-extrabold text-[#D63031] tracking-wider">{j.step}</div>
                <div className="font-bold text-[#0A1F44] mt-1">{j.title}</div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{j.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Who Should Apply + School Employee Disclosure */}
      <section className="py-16 px-4 max-w-6xl mx-auto">
        <div className="text-center mb-10">
          <p className="text-xs font-bold uppercase tracking-widest text-[#D63031]">Who We Want to Attract</p>
          <h2 className="text-2xl md:text-3xl font-bold text-[#0A1F44] mt-1">Built for Educators &amp; School-Connected Professionals</h2>
        </div>
        <div className="grid md:grid-cols-3 gap-5">
          {AUDIENCE_LIST.map((item) => (
            <div key={item.role} className="rounded-2xl border border-slate-200 p-5 bg-white hover:shadow-md transition">
              <div className="flex items-center gap-2 text-[#1E3A5F] font-bold text-base">
                <Users className="w-5 h-5 text-[#D63031] shrink-0" />
                {item.role}
              </div>
              <p className="text-xs font-semibold text-indigo-700 mt-2">Motivation: {item.motivation}</p>
              <p className="text-sm text-slate-600 mt-2">{item.angle}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 rounded-xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3 text-sm text-amber-900">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Important for Current School Employees:</strong> Applicants currently employed by schools must verify their employment terms and obtain any required permission before engaging in outside commercial activity. Confidential school information must never be misused.
          </div>
        </div>
      </section>

      {/* Future Skills 4-in-1 Programme */}
      <section className="py-14 px-4 bg-[#0A1F44] text-white">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-10">
            <p className="text-xs font-bold uppercase tracking-widest text-red-400">The Ready-Made Ecosystem</p>
            <h2 className="text-2xl md:text-3xl font-bold mt-1">OLL Future Skills: 4-in-1 School Programme</h2>
            <p className="text-sm text-blue-100/80 mt-2 max-w-2xl mx-auto">
              Every partner gets complete product backing: Curriculum, Printed Books, Practical Robotics Kits, Virtual Labs, LMS Access &amp; Fulfilment.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { icon: Cpu, title: 'ICT & Digital Literacy', desc: 'Grade-wise practical computing foundations mapped to NEP 2020 & CBSE/ICSE needs.' },
              { icon: BookOpen, title: 'Coding & Logic', desc: 'Hands-on programming projects integrated with textbooks & virtual sandboxes.' },
              { icon: Sparkles, title: 'Artificial Intelligence', desc: 'Practical AI concepts, age-appropriate activities & CBSE Skill alignment.' },
              { icon: Layers, title: 'Hands-On Robotics', desc: 'Classroom kits, sensors, demo hardware & LMS teacher delivery resources.' },
            ].map((pillar) => (
              <div key={pillar.title} className="bg-white/10 border border-white/15 rounded-2xl p-5">
                <pillar.icon className="w-7 h-7 text-red-400 mb-3" />
                <h3 className="font-bold text-lg">{pillar.title}</h3>
                <p className="text-sm text-blue-100/85 mt-1">{pillar.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Commercial Model Table */}
      <section id="commercial-model" className="py-16 px-4 max-w-6xl mx-auto">
        <div className="text-center mb-10">
          <p className="text-xs font-bold uppercase tracking-widest text-[#D63031]">Transparent Pricing</p>
          <h2 className="text-2xl md:text-3xl font-bold text-[#0A1F44] mt-1">Commercial Model &amp; Illustrative School Examples</h2>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="bg-[#0A1F44] text-white px-5 py-3 font-bold text-sm">Current Working Price Model (Per Student)</div>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Segment</th>
                  <th className="p-3 text-left">OLL Price</th>
                  <th className="p-3 text-left">Suggested School</th>
                  <th className="p-3 text-left">Gross Diff.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="p-3 font-semibold text-[#0A1F44]">Primary (Grades 1–5)</td>
                  <td className="p-3">₹275</td>
                  <td className="p-3">₹690</td>
                  <td className="p-3 font-bold text-emerald-700">₹415</td>
                </tr>
                <tr>
                  <td className="p-3 font-semibold text-[#0A1F44]">Secondary (Grades 6–8)</td>
                  <td className="p-3">₹300</td>
                  <td className="p-3">₹790</td>
                  <td className="p-3 font-bold text-emerald-700">₹490</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="bg-[#1E3A5F] text-white px-5 py-3 font-bold text-sm">Illustrative School Examples</div>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-left">School Size</th>
                  <th className="p-3 text-left">Calculation</th>
                  <th className="p-3 text-left">Gross Difference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="p-3 font-semibold">400 Primary students</td>
                  <td className="p-3 text-slate-600">400 × ₹415</td>
                  <td className="p-3 font-bold text-emerald-700">₹1,66,000</td>
                </tr>
                <tr>
                  <td className="p-3 font-semibold">400 Secondary students</td>
                  <td className="p-3 text-slate-600">400 × ₹490</td>
                  <td className="p-3 font-bold text-emerald-700">₹1,96,000</td>
                </tr>
                <tr>
                  <td className="p-3 font-semibold">200 Primary + 200 Sec.</td>
                  <td className="p-3 text-slate-600">(200×415) + (200×490)</td>
                  <td className="p-3 font-bold text-emerald-700">₹1,81,000</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-5 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs sm:text-sm text-slate-700">
          <strong>Mandatory Commercial Explanation:</strong> These figures show the gross difference between the suggested school selling price and OLL&apos;s Edupreneur procurement price. They are <strong>not guaranteed profit or take-home income</strong>. Actual earnings depend on final agreed school pricing, confirmed and collected student quantities, GST/taxes, shipping/delivery, travel, discounts, returns, local expenses, and your signed Edupreneur Agreement.
        </div>
      </section>

      {/* ₹99 Workshop Agenda & 12 Academy Modules */}
      <section className="py-14 px-4 bg-slate-50 border-y border-slate-200">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-2 gap-8">
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
            <div className="flex items-center gap-2 text-[#D63031] font-bold text-xs uppercase tracking-widest">
              <Clock className="w-4 h-4" /> 60-Minute Practical Session
            </div>
            <h3 className="text-xl font-bold text-[#0A1F44] mt-1 mb-4">What You&apos;ll Cover in the ₹{config.seminar_fee || 99} Launch Workshop</h3>
            <div className="space-y-2.5">
              {WORKSHOP_AGENDA.map(([time, title, desc]) => (
                <div key={time} className="flex gap-3 p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <span className="text-xs font-bold text-[#1E3A5F] w-20 shrink-0">{time}</span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{title}</div>
                    <div className="text-xs text-slate-600">{desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
            <div className="flex items-center gap-2 text-[#1E3A5F] font-bold text-xs uppercase tracking-widest">
              <Award className="w-4 h-4" /> OLL Edupreneur Academy
            </div>
            <h3 className="text-xl font-bold text-[#0A1F44] mt-1 mb-2">12 Self-Paced Onboarding &amp; Sales Modules</h3>
            <p className="text-xs text-slate-600 mb-4">
              Selected partners completing onboarding (₹{config.onboarding_fee || 5000}) get immediate Academy login + Partner CRM activation upon finishing modules &amp; certification (&gt;=80% score).
            </p>
            <div className="grid sm:grid-cols-2 gap-2">
              {ACADEMY_MODULES.map((m) => (
                <div key={m} className="flex items-start gap-2 p-2.5 rounded-lg bg-indigo-50/50 border border-indigo-100 text-xs font-medium text-slate-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{m}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Application Form */}
      <section ref={applyRef} id="apply" className="py-16 px-4 max-w-4xl mx-auto w-full">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-xl p-6 md:p-10">
          <div className="text-center mb-8">
            <span className="text-xs font-bold uppercase tracking-widest text-[#D63031]">Step 1 — Application &amp; Screening</span>
            <h2 className="text-2xl md:text-3xl font-bold text-[#0A1F44] mt-1">Apply to Become an OLL Edupreneur</h2>
            <p className="text-sm text-slate-600 mt-1">Share your school network &amp; background. Shortlisted candidates are invited directly to the ₹{config.seminar_fee || 99} Launch Workshop.</p>
          </div>

          {submittedResult ? (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-6 text-center space-y-4" data-testid="edupreneur-apply-success">
              <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
              <h3 className="text-xl font-bold text-emerald-900">
                {submittedResult.duplicate ? 'Your Application is Already Recorded!' : 'Application Received Successfully!'}
              </h3>
              <p className="text-sm text-emerald-800 max-w-lg mx-auto">
                Thank you for applying! We&apos;ve sent a welcome message on WhatsApp with details. You can reserve your spot in the next <strong>₹{submittedResult.seminar_fee || 99} OLL Edupreneur Launch Workshop</strong> right now.
              </p>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <Button
                  onClick={() => navigate(`/edupreneur/pay/seminar/${submittedResult.seminar_payment_token}`)}
                  className="bg-[#D63031] hover:bg-[#b52828] text-white font-bold px-6"
                  data-testid="proceed-seminar-pay-btn"
                >
                  Book ₹{submittedResult.seminar_fee || 99} Workshop Seat Now <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
                <Button variant="outline" onClick={() => setSubmittedResult(null)}>Submit Another</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5" data-testid="edupreneur-apply-form">
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                  <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Rajesh Sharma" data-testid="edu-input-name" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number (10 digits) *</label>
                  <Input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 9876543210" data-testid="edu-input-phone" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">WhatsApp Number (if different)</label>
                  <Input value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="Same as mobile if blank" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
                  <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" data-testid="edu-input-email" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City / Territory *</label>
                  <Input required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="e.g. Pune" data-testid="edu-input-city" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">State</label>
                  <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="e.g. Maharashtra" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Profile Category</label>
                  <select
                    value={form.applicant_category}
                    onChange={(e) => setForm({ ...form, applicant_category: e.target.value, profession: e.target.value })}
                    className="w-full h-10 rounded-md border border-slate-200 px-3 text-sm bg-white"
                  >
                    {AUDIENCE_LIST.map((a) => <option key={a.role} value={a.role}>{a.role}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Current Role &amp; Organisation</label>
                  <Input value={form.organisation} onChange={(e) => setForm({ ...form, organisation: e.target.value })} placeholder="School / Distributor / Company name" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Approx. Schools Connected</label>
                  <Input value={form.schools_connected} onChange={(e) => setForm({ ...form, schools_connected: e.target.value })} placeholder="e.g. 15 schools in Pune East" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Decision-Makers Accessible</label>
                  <Input value={form.decision_makers_accessible} onChange={(e) => setForm({ ...form, decision_makers_accessible: e.target.value })} placeholder="Principals, Trustees, HODs, Purchase..." />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Boards / Portfolio</label>
                  <Input value={form.school_boards} onChange={(e) => setForm({ ...form, school_boards: e.target.value })} placeholder="CBSE, ICSE, State" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Weekly Availability</label>
                  <Input value={form.weekly_availability} onChange={(e) => setForm({ ...form, weekly_availability: e.target.value })} placeholder="e.g. 10-15 hours/week" />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 pt-2 text-xs text-slate-700 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.willing_to_visit_schools} onChange={(e) => setForm({ ...form, willing_to_visit_schools: e.target.checked })} />
                  Willing to conduct in-person school visits &amp; product demos
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.investment_readiness} onChange={(e) => setForm({ ...form, investment_readiness: e.target.checked })} />
                  Ready for ₹{config.onboarding_fee || 5000} onboarding step if selected
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.currently_school_employed} onChange={(e) => setForm({ ...form, currently_school_employed: e.target.checked })} />
                  Currently employed by a school (will verify permission if required)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.consent_whatsapp} onChange={(e) => setForm({ ...form, consent_whatsapp: e.target.checked })} />
                  Consent to receive workshop &amp; onboarding updates on WhatsApp
                </label>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.consent_terms} onChange={(e) => setForm({ ...form, consent_terms: e.target.checked })} className="mt-0.5" />
                <span>
                  I understand that the OLL Edupreneur opportunity is an independent, commission/margin-based business partnership (not employment) with no guaranteed earnings or school orders, governed by a written agreement.
                </span>
              </label>

              <Button type="submit" disabled={submitting} size="lg" className="w-full bg-[#D63031] hover:bg-[#b52828] text-white font-bold text-base" data-testid="edupreneur-submit-btn">
                {submitting ? 'Submitting...' : `Apply Now & Proceed to ₹${config.seminar_fee || 99} Launch Workshop`}
              </Button>
            </form>
          )}
        </div>
      </section>

      <Footer />
    </div>
  );
}
