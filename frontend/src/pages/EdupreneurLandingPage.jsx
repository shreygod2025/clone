import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, BookOpen, CheckCircle2, Cpu, ShieldCheck,
  Users, Clock, Award, Sparkles, AlertCircle, Layers, Check
} from 'lucide-react';
import Footer from '../components/Footer';
import { RbAboutOLL, RB_SHARED_CSS } from '../components/school/RbTrustSections';
import { RbSkillsCarousel } from '../components/school/RbSkillsCarousel';
import { FRANCHISE_CSS } from './franchise/franchiseStyles';
import { OLL_LOGO_COLOR, IMG, HERO_VIDEO } from './franchise/franchiseContent';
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
  ['32–42 min', 'Edupreneur Model', 'Independent partner roles, school pitching & structured ecosystem support.'],
  ['42–50 min', 'Building School Relationships', 'Approaching principals/HODs, first meetings & demonstrations.'],
  ['50–55 min', 'OLL Support & Onboarding', '12-module Academy, starter resources, fulfilment & escalation SLAs.'],
  ['55–60 min', 'Q&A and Next Step', 'Post-workshop assessment, selection discussion & next steps.'],
];

const JOURNEY_STEPS = [
  { step: '01', title: 'Attract', desc: 'Explore the opportunity & apply online for the launch workshop' },
  { step: '02', title: 'Qualify', desc: 'OLL screening on school network & readiness' },
  { step: '03', title: 'Orient (₹9)', desc: '60-min practical Edupreneur Launch Workshop' },
  { step: '04', title: 'Select', desc: 'Post-webinar assessment & personal discussion' },
  { step: '05', title: 'Activate', desc: 'Onboarding, 12-module Academy & Partner CRM access' },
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

const Pixels = () => (
  <div className="fr-pixels" aria-hidden>
    {[[2, 8, 28], [6, 3, 18], [10, 12, 14], [88, 6, 26], [93, 14, 16], [84, 20, 12], [4, 86, 22], [95, 80, 20], [90, 90, 14]].map(([x, y, s], i) => (
      <span key={i} style={{ left: `${x}%`, top: `${y}%`, width: s, height: s, background: i % 3 === 1 ? '#1D4ED8' : '#E11D2E' }} />
    ))}
  </div>
);

const EdNav = ({ onApply }) => (
  <div className="fr-nav-wrap">
    <nav className="fr-nav" data-testid="edupreneur-nav">
      <Link to="/" aria-label="OLL home"><img src={OLL_LOGO_COLOR} alt="OLL" style={{ height: 34 }} /></Link>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="fr-nav-invest">Launch Workshop: <b>₹9 Only</b></span>
        <button type="button" className="fr-cta sm" onClick={onApply} data-testid="edupreneur-nav-apply-btn">
          Apply Now for Workshop <ArrowRight size={16} />
        </button>
      </div>
    </nav>
  </div>
);

export default function EdupreneurLandingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const applyRef = useRef(null);
  const [form, setForm] = useState(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState(null);
  const [config, setConfig] = useState({ seminar_fee: 9, onboarding_fee: 5000 });
  const [activeTab, setActiveTab] = useState('workshop');
  const [showSticky, setShowSticky] = useState(false);

  useSeo({
    title: 'Become an OLL Edupreneur | Build Your Own Education Business',
    description: 'Partner with OLL as an independent Edupreneur to bring Future Skills (ICT, Coding, AI & Robotics) to K-12 schools. Apply now for our ₹9 Edupreneur Launch Workshop.',
    canonical: 'https://oll.co/edupreneur',
  });

  useEffect(() => {
    fetchClient.get(`${API}/edupreneur-crm/public/config`).then((res) => {
      if (res.data) setConfig(res.data);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    let formVisible = false;
    const update = () => setShowSticky(window.scrollY > 500 && !formVisible);
    const io = new IntersectionObserver(([e]) => { formVisible = e.isIntersecting; update(); }, { threshold: 0.05 });
    if (applyRef.current) io.observe(applyRef.current);
    window.addEventListener('scroll', update, { passive: true });
    return () => { io.disconnect(); window.removeEventListener('scroll', update); };
  }, []);

  const scrollToApply = () => applyRef.current?.querySelector('.fr-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });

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
      toast.success(res.data?.duplicate ? `Application found — ready for ₹${config.seminar_fee || 9} workshop booking!` : 'Application submitted! Check WhatsApp & proceed to workshop booking.');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  };

  const workshopFee = config.seminar_fee || 9;

  return (
    <div className="fr-page">
      <style>{RB_SHARED_CSS + FRANCHISE_CSS}</style>
      <EdNav onApply={scrollToApply} />

      {/* HERO */}
      <section className="fr-hero" data-testid="edupreneur-hero">
        <Pixels />
        <div className="fr-hero-grid">
          <div>
            <div className="fr-pill"><span className="fr-dot" /> OLL Edupreneur</div>
            <h1 className="fr-hero-h1" data-testid="edupreneur-hero-title">
              Build Your Own <em>Education</em> Business
            </h1>
            <p className="fr-hero-tag">with OLL Future Skills</p>
            <div className="fr-need">
              <div className="fr-need-k">The Promise</div>
              <p className="fr-need-copy">
                You bring the ambition and school relationships. OLL brings the Future Skills programme, books, robotics kits, virtual labs, LMS, training &amp; operational support.
              </p>
            </div>
          </div>

          <div className="fr-hero-actions">
            <button type="button" className="fr-cta" onClick={scrollToApply} data-testid="edupreneur-hero-apply-btn">
              Apply Now for Workshop <ArrowRight size={18} />
            </button>
            <div className="fr-invest">
              <span>Launch Workshop</span>
              <b>₹{workshopFee} Only</b>
            </div>
          </div>

          <div className="fr-hero-art">
            <div className="fr-hero-photo">
              <video
                src={HERO_VIDEO}
                poster={IMG.buildKid}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-label="Students learning Future Skills with OLL"
              />
            </div>
            <div className="fr-hero-chips">
              <span><Cpu size={16} /> ICT &amp; Digital Literacy</span>
              <span><BookOpen size={16} /> Coding &amp; Logic</span>
              <span><Sparkles size={16} /> Artificial Intelligence</span>
              <span><Layers size={16} /> Hands-On Robotics</span>
            </div>
          </div>
        </div>

        <div className="fr-hero-copy">
          <ShieldCheck size={16} style={{ display: 'inline', verticalAlign: '-3px', marginRight: 8, color: '#93C5FD' }} />
          <strong>Transparent Independent Business Partner Model:</strong> Not a salaried vacancy. There are no guaranteed earnings, no guaranteed school orders, and non-exclusive territory by default. Full terms are governed by a written Edupreneur Agreement.
        </div>
      </section>

      {/* FUTURE SKILLS CAROUSEL */}
      <div className="fr-themed">
        <RbSkillsCarousel
          testid="franchise-skills"
          bg="#071345"
          eyebrowBelow
          eyebrow="what your schools will teach"
          title={<>4-in-1 <span style={{ color: '#FCA5A5' }}>Future Skills</span> Ecosystem.</>}
          subtitle="Curriculum, printed books, robotics practical kits, virtual labs, and LMS — ready for K–12 CBSE, ICSE & State schools."
        />
      </div>

      {/* WHO WE WANT TO ATTRACT */}
      <section className="fr-sec" data-testid="edupreneur-audience">
        <Pixels />
        <div className="fr-wrap">
          <div className="fr-head">
            <span className="fr-tickbar" />
            <h2 className="fr-h2">Who Can Become an <em>Edupreneur?</em></h2>
            <p className="fr-sub">Designed for educators, coordinators, academic consultants, and school book professionals who understand schools and want to build an independent education business.</p>
          </div>
          <div className="fr-grid">
            {AUDIENCE_LIST.map((item, i) => (
              <div key={item.role} className={`fr-card ${i % 2 === 1 ? 'red' : ''}`}>
                <span className="fr-num">{String(i + 1).padStart(2, '0')}</span>
                <div className="fr-icon"><Users size={22} /></div>
                <h3 className="fr-card-t">{item.role}</h3>
                <p className="fr-card-s" style={{ color: '#93C5FD', fontWeight: 700 }}>{item.motivation}</p>
                <p className="fr-card-s">{item.angle}</p>
              </div>
            ))}
          </div>
          <div className="fr-strip">
            <AlertCircle size={20} style={{ color: '#F87171', flexShrink: 0 }} />
            <span>
              Current school employees must verify employment terms &amp; obtain required permissions. <em>Never use confidential school information improperly.</em>
            </span>
          </div>
        </div>
      </section>

      {/* 5-STAGE JOURNEY */}
      <section className="fr-sec alt" data-testid="edupreneur-journey">
        <Pixels />
        <div className="fr-wrap">
          <div className="fr-head center">
            <span className="fr-tickbar" />
            <h2 className="fr-h2">Your Journey from <em>Workshop to Partner</em></h2>
            <p className="fr-sub">A clear, merit-based 5-stage process from application and the ₹{workshopFee} orientation workshop to Partner CRM activation.</p>
          </div>
          <ol className="fr-steps">
            {JOURNEY_STEPS.map((j, i) => (
              <li key={j.step} className={i % 2 === 1 ? 'red' : ''}>
                <div className="fr-step-n">{j.step}</div>
                <h3>{j.title}</h3>
                <p>{j.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* WORKSHOP AGENDA & 12-MODULE ACADEMY TABS */}
      <section className="fr-sec" data-testid="edupreneur-workshop-academy">
        <Pixels />
        <div className="fr-wrap">
          <div className="fr-head">
            <span className="fr-tickbar" />
            <h2 className="fr-h2">Workshop &amp; <em>Edupreneur Academy</em></h2>
            <p className="fr-sub">Explore the 60-minute practical Launch Workshop and the 12 self-paced modules awaiting selected Edupreneurs.</p>
          </div>

          <div className="fr-tabs">
            <button type="button" className={`fr-tab ${activeTab === 'workshop' ? 'on' : ''}`} onClick={() => setActiveTab('workshop')}>
              <span className="fr-tab-n">01</span> ₹{workshopFee} Launch Workshop Agenda
            </button>
            <button type="button" className={`fr-tab ${activeTab === 'academy' ? 'on' : ''}`} onClick={() => setActiveTab('academy')}>
              <span className="fr-tab-n">02</span> 12-Module Self-Paced Academy
            </button>
          </div>

          {activeTab === 'workshop' ? (
            <div className="fr-tabpanel">
              <div className="fr-icon big"><Clock size={30} /></div>
              <div style={{ flex: 1 }}>
                <div className="fr-panel-t">60-Minute Launch Workshop</div>
                <p className="fr-panel-s">Practical peer-to-peer session on starting an education business with Future Skills — even if you apply independently.</p>
                <div className="fr-items">
                  {WORKSHOP_AGENDA.map(([time, title, desc]) => (
                    <span key={time}>
                      <Check size={16} strokeWidth={3} />
                      <span><strong style={{ color: '#fff' }}>{time} · {title}:</strong> {desc}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="fr-tabpanel red">
              <div className="fr-icon big"><Award size={30} /></div>
              <div style={{ flex: 1 }}>
                <div className="fr-panel-t">12 Self-Paced Training Modules</div>
                <p className="fr-panel-s">Selected partners complete video lessons, product demo walkthroughs, and certification (&gt;=80%) before school-facing Partner CRM activation.</p>
                <div className="fr-items">
                  {ACADEMY_MODULES.map((m) => (
                    <span key={m}>
                      <Check size={16} strokeWidth={3} />
                      <span>{m}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ABOUT OLL (RE-SKINNED TO FRANCHISE THEME) */}
      <div className="fr-themed"><RbAboutOLL /></div>

      {/* FINAL APPLICATION FORM SECTION */}
      <section className="fr-sec alt" ref={applyRef} id="apply" data-testid="edupreneur-apply">
        <Pixels />
        <div className="fr-wrap fr-final">
          <div>
            <div className="fr-head">
              <span className="fr-tickbar" />
              <h2 className="fr-h2">Apply Now for the <em>₹{workshopFee} Workshop</em></h2>
              <p className="fr-sub">
                Ready to explore building your own education venture with OLL? Share your background and school connections below to reserve your seat in the ₹{workshopFee} OLL Edupreneur Launch Workshop.
              </p>
            </div>
            <ul className="fr-ticks">
              <li><span className="fr-tick"><Check size={12} strokeWidth={3.5} /></span>60-minute practical workshop walkthrough with product &amp; LMS demo</li>
              <li><span className="fr-tick"><Check size={12} strokeWidth={3.5} /></span>12-module self-paced Academy &amp; dedicated Partner CRM on activation</li>
              <li><span className="fr-tick"><Check size={12} strokeWidth={3.5} /></span>Complete OLL backend fulfilment: books, kits, labs &amp; training support</li>
            </ul>
            <div className="fr-photo-frame fr-final-kid"><img src={IMG.thanksKid} alt="Future skills student" loading="lazy" /></div>
          </div>

          <div className="fr-form-card">
            {submittedResult ? (
              <div className="text-center space-y-4 py-6" data-testid="edupreneur-apply-success">
                <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
                <h3 className="text-2xl font-bold text-[#0A1A5C]">
                  {submittedResult.duplicate ? 'Your Application is Already Recorded!' : 'Application Received!'}
                </h3>
                <p className="text-sm text-slate-600">
                  We&apos;ve sent a welcome message on WhatsApp. Complete your <strong>₹{submittedResult.seminar_fee || workshopFee} Launch Workshop</strong> seat booking right now:
                </p>
                <div className="flex flex-wrap justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => navigate(`/edupreneur/pay/seminar/${submittedResult.seminar_payment_token}`)}
                    className="fr-cta"
                    data-testid="proceed-seminar-pay-btn"
                  >
                    Pay ₹{submittedResult.seminar_fee || workshopFee} &amp; Book Seat <ArrowRight size={16} />
                  </button>
                  <button type="button" onClick={() => setSubmittedResult(null)} className="fr-ghost dark sm">
                    Submit Another
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4" data-testid="edupreneur-apply-form">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-widest text-[#E11D2E]">Step 1 · Workshop Application</span>
                  <h3 className="text-xl font-extrabold text-[#0A1A5C] mt-0.5">Apply for ₹{workshopFee} Launch Workshop</h3>
                </div>
                <div className="fr-form-grid">
                  <label className="fr-field">
                    Full Name *
                    <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Rajesh Sharma" data-testid="edu-input-name" />
                  </label>
                  <label className="fr-field">
                    Mobile Number (10 digits) *
                    <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="9876543210" data-testid="edu-input-phone" />
                  </label>
                  <label className="fr-field">
                    Email Address
                    <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" data-testid="edu-input-email" />
                  </label>
                  <label className="fr-field">
                    City / Territory *
                    <input required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="e.g. Pune" data-testid="edu-input-city" />
                  </label>
                  <label className="fr-field">
                    Profile Category
                    <select
                      value={form.applicant_category}
                      onChange={(e) => setForm({ ...form, applicant_category: e.target.value, profession: e.target.value })}
                      className="fr-select"
                    >
                      {AUDIENCE_LIST.map((a) => <option key={a.role} value={a.role}>{a.role}</option>)}
                    </select>
                  </label>
                  <label className="fr-field">
                    Current Role / Organisation
                    <input value={form.organisation} onChange={(e) => setForm({ ...form, organisation: e.target.value })} placeholder="School / Distributor / Company" />
                  </label>
                  <label className="fr-field">
                    Schools Connected (Approx.)
                    <input value={form.schools_connected} onChange={(e) => setForm({ ...form, schools_connected: e.target.value })} placeholder="e.g. 15 schools" />
                  </label>
                  <label className="fr-field">
                    Decision-Makers Accessible
                    <input value={form.decision_makers_accessible} onChange={(e) => setForm({ ...form, decision_makers_accessible: e.target.value })} placeholder="Principals, Trustees, HODs" />
                  </label>
                </div>

                <div className="space-y-2 text-xs text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={form.willing_to_visit_schools} onChange={(e) => setForm({ ...form, willing_to_visit_schools: e.target.checked })} />
                    Willing to conduct in-person school visits &amp; demonstrations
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

                <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={form.consent_terms} onChange={(e) => setForm({ ...form, consent_terms: e.target.checked })} className="mt-0.5" />
                  <span>
                    I understand this is an independent business partnership opportunity (not salaried employment) with no guaranteed earnings or school orders.
                  </span>
                </label>

                <button type="submit" disabled={submitting} className="fr-cta w-full justify-center" data-testid="edupreneur-submit-btn">
                  {submitting ? 'Submitting...' : `Apply Now for ₹${workshopFee} Workshop`} <ArrowRight size={18} />
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      <Footer />

      {/* Sticky mobile CTA matching oll.co/franchise */}
      <div className={`fr-sticky ${showSticky ? 'on' : ''}`} data-testid="edupreneur-sticky-cta">
        <div><small>OLL Edupreneur</small><b>₹{workshopFee} Launch Workshop</b></div>
        <button type="button" className="fr-cta sm" onClick={scrollToApply}>Apply Now <ArrowRight size={14} /></button>
      </div>
    </div>
  );
}
