import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, BookOpen, CheckCircle2, Cpu, ShieldCheck,
  Users, Clock, Award, Sparkles, AlertCircle, Layers, Check,
  Rocket, Laptop, Boxes, BadgeCheck, TrendingUp, Calendar, Video, ExternalLink
} from 'lucide-react';
import Footer from '../components/Footer';
import { RbAboutOLL, RB_SHARED_CSS } from '../components/school/RbTrustSections';
import { RbSkillsCarousel } from '../components/school/RbSkillsCarousel';
import { FRANCHISE_CSS } from './franchise/franchiseStyles';
import { OLL_LOGO_COLOR, IMG } from './franchise/franchiseContent';
import { toast } from 'sonner';
import fetchClient from '@/utils/fetchClient';
import { useSeo } from '../hooks/useSeo';
import { formatWebinarDate, formatWebinarTime, formatWebinarSchedule } from '../utils/webinarFormat';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const EDUPRENEUR_EXTRA_CSS = `
.ed-hero-card {
  position: relative;
  border-radius: 26px;
  padding: 2rem 1.8rem;
  background: linear-gradient(155deg, rgba(29, 78, 216, 0.28), rgba(7, 19, 69, 0.94) 62%, rgba(225, 29, 46, 0.22));
  border: 1.5px solid rgba(59, 130, 246, 0.78);
  box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.14), 0 0 55px rgba(37, 99, 235, 0.36), 0 32px 70px rgba(0, 0, 0, 0.48);
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}
.ed-hero-card-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(225, 29, 46, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: #fff;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  box-shadow: 0 0 20px rgba(225, 29, 46, 0.45);
}
.ed-hero-card-title {
  font-family: 'Zing Rust', 'Anton', sans-serif;
  font-weight: 400;
  text-transform: uppercase;
  font-size: clamp(1.55rem, 2.5vw, 2.05rem);
  line-height: 1.05;
  color: #fff;
  margin: 0;
}
.ed-hero-card-title em {
  color: #FCA5A5;
  font-style: normal;
}
.ed-promise-list {
  display: grid;
  gap: 0.85rem;
}
.ed-promise-item {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
  padding: 0.85rem 1rem;
  border-radius: 14px;
  background: rgba(10, 26, 92, 0.65);
  border: 1px solid rgba(96, 165, 250, 0.35);
}
.ed-promise-ico {
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 30% 30%, #3B82F6, #1E3A8A);
  color: #fff;
  box-shadow: 0 0 14px rgba(59, 130, 246, 0.45);
}
.ed-promise-item:nth-child(even) .ed-promise-ico {
  background: radial-gradient(circle at 30% 30%, #F43F5E, #9F1239);
  box-shadow: 0 0 14px rgba(225, 29, 46, 0.45);
}
.ed-promise-item strong {
  display: block;
  font-size: 0.88rem;
  font-weight: 800;
  color: #fff;
  line-height: 1.25;
}
.ed-promise-item span {
  display: block;
  font-size: 0.8rem;
  color: rgba(219, 234, 254, 0.82);
  line-height: 1.45;
  margin-top: 2px;
}
.ed-card-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding-top: 0.25rem;
}
.ed-card-chips span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  background: rgba(7, 19, 69, 0.9);
  border: 1px solid rgba(59, 130, 246, 0.65);
  color: #E0F2FE;
}
.ed-card-chips span:nth-child(odd) {
  background: rgba(225, 29, 46, 0.88);
  border-color: rgba(255, 255, 255, 0.35);
  color: #fff;
}
.ed-proof-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  margin-top: 1.15rem;
}
.ed-proof-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(37, 99, 235, 0.22);
  border: 1px solid rgba(96, 165, 250, 0.55);
  color: #DBEAFE;
  font-size: 0.75rem;
  font-weight: 700;
}
@media (max-width: 640px) {
  .ed-hero-card { padding: 1.35rem 1.1rem; border-radius: 20px; }
  .ed-promise-item { padding: 0.75rem 0.85rem; }
}
`;

const AUDIENCE_LIST = [
  { role: 'Computer / ICT Teachers', motivation: 'Turn classroom expertise into an independent venture', angle: 'Use your understanding of schools and NEP 2020 Future Skills to build an independent income stream.' },
  { role: 'Computer HODs / Coordinators', motivation: 'Lead Future Skills adoption across your network', angle: 'Help nearby K–12 schools upgrade to practical ICT, Coding, AI & Robotics.' },
  { role: 'School Book Sales Professionals', motivation: 'Multiply school order value with a 4-in-1 offering', angle: 'Stand out from textbook-only vendors with integrated books, kits, virtual labs & LMS.' },
  { role: 'Book Distributors / Suppliers', motivation: 'Unlock high-demand STEM & AI school lines', angle: 'Plug OLL’s ready Future Skills programme straight into your existing principal network.' },
  { role: 'Ex-Teachers / School Consultants', motivation: 'Stay rooted in education with full ownership', angle: 'Convert decades of academic credibility into a respected, structured education business.' },
  { role: 'School-Connected Entrepreneurs', motivation: 'Build fast with OLL’s full backend engine', angle: 'Focus on school conversations while OLL handles curriculum, kits, training & delivery.' },
];

const WEBINAR_AGENDA = [
  ['0–5 min', 'Welcome & Vision', 'Why Future Skills and school technology expectations are surging across India.'],
  ['5–12 min', 'The School Demand Gap', 'What K–12 principals actively seek beyond outdated computer textbooks.'],
  ['12–22 min', 'OLL 4-in-1 Ecosystem', 'ICT, Coding, AI & Robotics — structured grade-wise curriculum & outcomes.'],
  ['22–32 min', 'Live Product Showcase', 'Interactive walkthrough of books, practical robotics kits, virtual labs & LMS.'],
  ['32–42 min', 'How Edupreneurs Grow', 'Independent partner framework, school pitching & recurring ecosystem support.'],
  ['42–50 min', 'Closing Your First Schools', 'Approaching principals/HODs, conducting high-impact demos & proposals.'],
  ['50–55 min', 'Academy & Fulfilment', '12-module certification, Partner CRM portal, operations & support SLAs.'],
  ['55–60 min', 'Live Q&A & Selection', 'Post-webinar assessment, 1-on-1 selection call & next steps.'],
];

const getJourneySteps = (fee) => [
  { step: '01', title: 'Apply Online', desc: 'Share your background & reserve your seat for the Launch Webinar' },
  { step: '02', title: 'Get Screened', desc: 'OLL reviews your school network, region & partner readiness' },
  { step: '03', title: `Live Webinar (₹${fee})`, desc: 'Attend the 60-min practical OLL Edupreneur Launch Webinar' },
  { step: '04', title: 'Selection Call', desc: 'Complete the post-webinar assessment & 1-on-1 review' },
  { step: '05', title: 'Launch & Grow', desc: 'Unlock 12-module Academy, certification & Partner CRM access' },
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

const PROMISE_PILLARS = [
  {
    icon: Boxes,
    title: 'Zero Stocking or Lab Capex',
    desc: 'OLL handles textbooks, robotics kits, virtual labs & fulfilment straight to schools.',
  },
  {
    icon: Sparkles,
    title: 'Complete 4-in-1 Future Skills Suite',
    desc: 'Offer schools ICT, Coding, AI & Robotics tailored for CBSE, ICSE & State boards.',
  },
  {
    icon: Laptop,
    title: 'Your Own Partner CRM Portal',
    desc: 'Manage school leads, send official proposals, track orders & collections in one place.',
  },
  {
    icon: BadgeCheck,
    title: '12-Module Certification & Mentoring',
    desc: 'Step-by-step principal demo training, pitch decks & ongoing OLL team guidance.',
  },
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

const EdNav = ({ fee, onApply }) => (
  <div className="fr-nav-wrap">
    <nav className="fr-nav" data-testid="edupreneur-nav">
      <Link to="/" aria-label="OLL home"><img src={OLL_LOGO_COLOR} alt="OLL" style={{ height: 34 }} /></Link>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="fr-nav-invest">Launch Webinar: <b>₹{fee} Only</b></span>
        <button type="button" className="fr-cta sm" onClick={onApply} data-testid="edupreneur-nav-apply-btn">
          Apply Now for Webinar <ArrowRight size={16} />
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
  const [config, setConfig] = useState({
    seminar_fee: 49,
    onboarding_fee: 5000,
    webinar_title: '',
    webinar_date: '',
    webinar_time: '',
    webinar_scheduled_at: '',
    webinar_link_configured: false,
  });
  const [activeTab, setActiveTab] = useState('webinar');
  const [showSticky, setShowSticky] = useState(false);

  const webinarFee = config.seminar_fee || 49;
  const webinarDateLabel = formatWebinarDate(config.webinar_date, config.webinar_scheduled_at);
  const webinarTimeLabel = formatWebinarTime(config.webinar_time, config.webinar_scheduled_at);
  const webinarScheduleLabel = formatWebinarSchedule(config.webinar_date, config.webinar_time, config.webinar_scheduled_at);

  useSeo({
    title: 'Become an OLL Edupreneur | Launch Your Own Education Venture',
    description: `Partner with OLL as an independent Edupreneur to bring Future Skills (ICT, Coding, AI & Robotics) to K-12 schools. Apply now for our ₹${webinarFee} Live Launch Webinar.`,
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
      toast.success(res.data?.duplicate ? `Application found — ready for ₹${webinarFee} webinar booking!` : 'Application submitted! Check WhatsApp & proceed to webinar booking.');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fr-page">
      <style>{RB_SHARED_CSS + FRANCHISE_CSS + EDUPRENEUR_EXTRA_CSS}</style>
      <EdNav fee={webinarFee} onApply={scrollToApply} />

      {/* HERO */}
      <section className="fr-hero" data-testid="edupreneur-hero">
        <Pixels />
        <div className="fr-hero-grid">
          <div>
            <div className="fr-pill"><span className="fr-dot" /> OLL Edupreneur · Partner Program</div>
            <h1 className="fr-hero-h1" data-testid="edupreneur-hero-title">
              Launch Your Own <em>Education</em> Venture
            </h1>
            <p className="fr-hero-tag">with OLL Future Skills</p>
            <div className="fr-need">
              <div className="fr-need-k">Built for Educators &amp; School Connectors</div>
              <p className="fr-need-copy">
                Schools across India are actively upgrading to AI, Coding &amp; Robotics. Turn your existing school trust into an independent venture while OLL powers the curriculum, kits, Partner CRM, teacher training &amp; delivery.
              </p>
            </div>
            <div className="ed-proof-row">
              <span className="ed-proof-pill"><TrendingUp size={14} /> High-Demand School Category</span>
              <span className="ed-proof-pill"><Boxes size={14} /> Zero Inventory Stocking</span>
              <span className="ed-proof-pill"><Rocket size={14} /> Full Backend Execution</span>
            </div>
            {(webinarDateLabel || webinarTimeLabel) && (
              <div
                className="mt-4 inline-flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-2xl bg-white/10 border border-blue-400/40 text-xs text-blue-100"
                data-testid="edupreneur-webinar-schedule-banner"
              >
                <span className="font-extrabold uppercase tracking-wider text-amber-300">Next Live Webinar:</span>
                {webinarDateLabel && (
                  <span className="inline-flex items-center gap-1.5 font-bold text-white">
                    <Calendar size={14} className="text-red-300" /> {webinarDateLabel}
                  </span>
                )}
                {webinarTimeLabel && (
                  <span className="inline-flex items-center gap-1.5 font-bold text-white">
                    <Clock size={14} className="text-blue-300" /> {webinarTimeLabel}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 text-blue-200">
                  <Video size={14} /> Join link unlocked after ₹{webinarFee} booking
                </span>
              </div>
            )}
          </div>

          <div className="fr-hero-actions">
            <button type="button" className="fr-cta" onClick={scrollToApply} data-testid="edupreneur-hero-apply-btn">
              Apply Now for Webinar <ArrowRight size={18} />
            </button>
            <div className="fr-invest">
              <span>Live 60-Min Webinar</span>
              <b>₹{webinarFee} Only</b>
            </div>
          </div>

          <div className="fr-hero-art" data-testid="edupreneur-hero-showcase">
            <div className="ed-hero-card">
              <div className="ed-hero-card-badge">
                <Sparkles size={14} /> {webinarScheduleLabel ? `Live Webinar · ${webinarScheduleLabel}` : 'Live Launch Webinar · Limited Seats'}
              </div>
              <h2 className="ed-hero-card-title">
                Everything You Need to <em>Succeed With Schools</em>
              </h2>
              <div className="ed-promise-list">
                {PROMISE_PILLARS.map(({ icon: Icon, title, desc }) => (
                  <div key={title} className="ed-promise-item">
                    <div className="ed-promise-ico"><Icon size={18} /></div>
                    <div>
                      <strong>{title}</strong>
                      <span>{desc}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="ed-card-chips">
                <span><Cpu size={14} /> ICT</span>
                <span><BookOpen size={14} /> Coding</span>
                <span><Sparkles size={14} /> Artificial Intelligence</span>
                <span><Layers size={14} /> Hands-On Robotics</span>
              </div>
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
            <h2 className="fr-h2">Your Journey from <em>Webinar to Partner</em></h2>
            <p className="fr-sub">A clear, merit-based 5-stage pathway from your ₹{webinarFee} live orientation webinar to Partner CRM activation.</p>
          </div>
          <ol className="fr-steps">
            {getJourneySteps(webinarFee).map((j, i) => (
              <li key={j.step} className={i % 2 === 1 ? 'red' : ''}>
                <div className="fr-step-n">{j.step}</div>
                <h3>{j.title}</h3>
                <p>{j.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* WEBINAR AGENDA & 12-MODULE ACADEMY TABS */}
      <section className="fr-sec" data-testid="edupreneur-webinar-academy">
        <Pixels />
        <div className="fr-wrap">
          <div className="fr-head">
            <span className="fr-tickbar" />
            <h2 className="fr-h2">Webinar &amp; <em>Edupreneur Academy</em></h2>
            <p className="fr-sub">Explore what happens inside the 60-minute Live Launch Webinar and the 12 self-paced modules awaiting selected Edupreneurs.</p>
          </div>

          <div className="fr-tabs">
            <button type="button" className={`fr-tab ${activeTab === 'webinar' ? 'on' : ''}`} onClick={() => setActiveTab('webinar')}>
              <span className="fr-tab-n">01</span> ₹{webinarFee} Live Webinar Agenda
            </button>
            <button type="button" className={`fr-tab ${activeTab === 'academy' ? 'on' : ''}`} onClick={() => setActiveTab('academy')}>
              <span className="fr-tab-n">02</span> 12-Module Self-Paced Academy
            </button>
          </div>

          {activeTab === 'webinar' ? (
            <div className="fr-tabpanel">
              <div className="fr-icon big"><Clock size={30} /></div>
              <div style={{ flex: 1 }}>
                <div className="fr-panel-t">{config.webinar_title || '60-Minute Live Launch Webinar'}</div>
                {(webinarDateLabel || webinarTimeLabel) && (
                  <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-amber-300 mt-1 mb-2">
                    {webinarDateLabel && <span className="inline-flex items-center gap-1"><Calendar size={13} /> {webinarDateLabel}</span>}
                    {webinarTimeLabel && <span className="inline-flex items-center gap-1"><Clock size={13} /> {webinarTimeLabel}</span>}
                    <span className="text-blue-200 font-medium">· Joining link unlocked on ₹{webinarFee} registration</span>
                  </div>
                )}
                <p className="fr-panel-s">Practical live session showing you exactly how to build a Future Skills school venture with OLL — clear answers, live product demo &amp; roadmap.</p>
                <div className="fr-items">
                  {WEBINAR_AGENDA.map(([time, title, desc]) => (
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
              <h2 className="fr-h2">Apply Now for the <em>₹{webinarFee} Webinar</em></h2>
              <p className="fr-sub">
                Ready to turn your school connections into a promising education venture with OLL? Share your profile below to reserve your seat in our next live ₹{webinarFee} OLL Edupreneur Launch Webinar.
              </p>
            </div>
            <ul className="fr-ticks">
              <li><span className="fr-tick"><Check size={12} strokeWidth={3.5} /></span>60-minute live webinar walkthrough with Future Skills, kits &amp; LMS demo</li>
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
                  {submittedResult.seminar_paid
                    ? 'Your Webinar Seat is Confirmed!'
                    : submittedResult.duplicate
                      ? 'Your Application is Already Recorded!'
                      : 'Application Received!'}
                </h3>
                {(webinarDateLabel || webinarTimeLabel) && (
                  <div className="inline-flex flex-wrap justify-center items-center gap-3 px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0A1A5C]">
                    {webinarDateLabel && <span className="inline-flex items-center gap-1"><Calendar size={13} className="text-[#E11D2E]" /> {webinarDateLabel}</span>}
                    {webinarTimeLabel && <span className="inline-flex items-center gap-1"><Clock size={13} className="text-blue-700" /> {webinarTimeLabel}</span>}
                  </div>
                )}
                {submittedResult.seminar_paid ? (
                  <div className="space-y-3">
                    <p className="text-sm text-slate-600">
                      Your <strong>₹{submittedResult.seminar_fee || webinarFee} Launch Webinar</strong> registration is already paid. Join using the link below:
                    </p>
                    {submittedResult.webinar_join_link && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                        <a
                          href={submittedResult.webinar_join_link}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-800 underline break-all"
                        >
                          {submittedResult.webinar_join_link} <ExternalLink size={14} />
                        </a>
                      </div>
                    )}
                    <button type="button" onClick={() => setSubmittedResult(null)} className="fr-ghost dark sm">
                      Register Another Person
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-slate-600">
                      We&apos;ve sent a welcome message on WhatsApp. Complete your <strong>₹{submittedResult.seminar_fee || webinarFee} Launch Webinar</strong> seat booking right now:
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/edupreneur/pay/seminar/${submittedResult.seminar_payment_token}`)}
                        className="fr-cta"
                        data-testid="proceed-seminar-pay-btn"
                      >
                        Pay ₹{submittedResult.seminar_fee || webinarFee} &amp; Book Seat <ArrowRight size={16} />
                      </button>
                      <button type="button" onClick={() => setSubmittedResult(null)} className="fr-ghost dark sm">
                        Submit Another
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4" data-testid="edupreneur-apply-form">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-widest text-[#E11D2E]">Step 1 · Webinar Application</span>
                  <h3 className="text-xl font-extrabold text-[#0A1A5C] mt-0.5">Reserve Your ₹{webinarFee} Webinar Seat</h3>
                  {(webinarDateLabel || webinarTimeLabel) && (
                    <div className="mt-2 flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0A1A5C]">
                      {webinarDateLabel && <span className="inline-flex items-center gap-1"><Calendar size={13} className="text-[#E11D2E]" /> {webinarDateLabel}</span>}
                      {webinarTimeLabel && <span className="inline-flex items-center gap-1"><Clock size={13} className="text-blue-700" /> {webinarTimeLabel}</span>}
                    </div>
                  )}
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
                    Consent to receive webinar &amp; onboarding updates on WhatsApp
                  </label>
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={form.consent_terms} onChange={(e) => setForm({ ...form, consent_terms: e.target.checked })} className="mt-0.5" />
                  <span>
                    I understand this is an independent business partnership opportunity (not salaried employment) with no guaranteed earnings or school orders.
                  </span>
                </label>

                <button type="submit" disabled={submitting} className="fr-cta w-full justify-center" data-testid="edupreneur-submit-btn">
                  {submitting ? 'Submitting...' : `Apply Now for ₹${webinarFee} Webinar`} <ArrowRight size={18} />
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      <Footer />

      {/* Sticky mobile CTA matching oll.co/franchise */}
      <div className={`fr-sticky ${showSticky ? 'on' : ''}`} data-testid="edupreneur-sticky-cta">
        <div><small>OLL Edupreneur</small><b>₹{webinarFee} Launch Webinar</b></div>
        <button type="button" className="fr-cta sm" onClick={scrollToApply}>Apply Now <ArrowRight size={14} /></button>
      </div>
    </div>
  );
}
