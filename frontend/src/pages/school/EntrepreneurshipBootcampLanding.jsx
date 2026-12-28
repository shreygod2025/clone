/**
 * OLL Financial Literacy & Entrepreneurship Bootcamp for Schools (Ages 3–16).
 * Inspired by Founder Shreyaan Daga's journey (Shark Tank India S2 & KBC S16).
 */

import { useState, useEffect } from 'react';
import { toast, Toaster } from 'sonner';
import {
  ArrowRight, Download, CheckCircle2, Sparkles, Award, Lightbulb,
  Store, Presentation, Landmark, LineChart, PiggyBank, Briefcase,
  Maximize2, X, Calendar, TrendingUp, BookOpen
} from 'lucide-react';

import Footer from '../../components/Footer';
import LMSSection from '../../components/school/LMSSection';
import { SchoolTeacherEmpowerment, SchoolProofSections, SchoolGrowthPath, SchoolDemoCta } from '../../components/school/SchoolLandingSharedTail';
import SchoolBreadcrumbs from '../../components/school/SchoolBreadcrumbs';
import SchoolRelatedPrograms from '../../components/school/SchoolRelatedPrograms';
import CurriculumGateModal from '../../components/school/CurriculumGateModal';
import SchoolFaqSection from '../../components/school/SchoolFaqSection';
import useSchoolPageSeo from '../../components/school/useSchoolPageSeo';
import { submitSchoolInquiry } from '../../utils/schoolInquiry';

const OLL_LOGO_COLOR =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const BOOTCAMP_SPRINT = [
  { day: 'Day 1', title: 'Money Sense & Opportunity Spotting', desc: 'Interactive Needs vs Wants lab + spotting real campus & neighborhood problems.' },
  { day: 'Day 2', title: 'Mock Bank & Costing Workshop', desc: 'Unit economics, pricing, profit margins, banking & budgeting challenges.' },
  { day: 'Day 3', title: 'Product Prototyping & Branding', desc: 'Teams design tangible prototypes, brand names, logos & packaging.' },
  { day: 'Day 4', title: 'Virtual Stock Simulator & Marketing', desc: 'Risk, compounding simulation + rehearsal of live sales & customer pitches.' },
  { day: 'Day 5', title: 'Campus Marketplace & Shark Pitch Day', desc: 'Live parent/peer marketplace showcase + final startup jury pitch.' },
];

const ENT_GALLERY = [
  { src: '/school/entrepreneurship/ent_page_1.webp', title: 'Bootcamp Program Cover', tag: 'Overview' },
  { src: '/school/entrepreneurship/ent_page_3.webp', title: 'Founder Journey & Pedigree', tag: 'Shark Tank' },
  { src: '/school/entrepreneurship/ent_page_5.webp', title: 'Financial Literacy Labs', tag: 'Part A' },
  { src: '/school/entrepreneurship/ent_page_7.webp', title: 'Age-Band Curriculum Matrix', tag: 'Ages 3–16' },
  { src: '/school/entrepreneurship/ent_page_9.webp', title: 'Venture Creation & Pitching', tag: 'Part B' },
  { src: '/school/entrepreneurship/ent_page_11.webp', title: 'Campus Marketplace Showcase', tag: 'Demo Day' },
];

const CANONICAL_PATH =
  '/school/entrepreneurship-and-financial-literacy-bootcamp-for-schools';

const BROCHURE_PDF_URL =
  'https://drive.google.com/uc?export=download&id=16Siku0iyrHGMsQKWAMizaKPQdjMXGCoJ';
const BROCHURE_NAME =
  'OLL-Entrepreneurship-and-Financial-Literacy-Bootcamp-Brochure.pdf';

const BOOTCAMP_FAQS = [
  {
    q: 'What age groups can participate in the Entrepreneurship & Financial Literacy Bootcamp?',
    a: 'The curriculum is calibrated across three developmental bands for Ages 3–16: Little Money Explorers (Ages 3–7), Young Money Makers (Ages 8–11), and Future Money Leaders (Ages 12–16), combining structured Financial Literacy and Entrepreneurship modules per band.',
  },
  {
    q: 'What practical activities do students actually perform?',
    a: 'Instead of rote theory, students run mock banks, sort needs vs. wants, design real product prototypes and packaging, set costing and margins, sell at Young Entrepreneurs Marketplace stalls, trade on a virtual stock simulator (NSE/BSE concepts), and pitch startup decks.',
  },
  {
    q: 'What formats can a school choose from?',
    a: 'Schools can host the bootcamp as a 5–10 day in-school experiential workshop, a summer/winter holiday camp, a weekend club, or a year-round weekly skill curriculum integrated into the timetable.',
  },
  {
    q: 'Who founded this curriculum and why is it trusted across India?',
    a: 'The program was designed by OLL founder Shreyaan Daga—who started his first business at age 8, interned in stock markets at 13, founded OLL at 15, became the youngest founder funded on Shark Tank India S2, and appeared on KBC Season 16 Hot Seat with Amitabh Bachchan.',
  },
  {
    q: 'Do students receive certification and teacher support?',
    a: 'Yes. Every school receives STEM.org-accredited curriculum guides, student workbooks, teacher empowerment workshops, and LMS progress tracking.',
  },
];

const TIMELINE_STEPS = [
  {
    year: '2012',
    age: 'Age 8',
    title: 'First Business at 8',
    desc: 'Launched a handmade painting shop and earned ₹2,000, discovering early how creativity converts into real customer value.',
    color: '#0284C7',
    tag: 'Early Spark',
  },
  {
    year: '2017',
    age: 'Age 13',
    title: 'Stock Market Intern',
    desc: 'Joined a brokerage desk at 13, researched balance sheets and cashflows, and achieved 20% portfolio returns.',
    color: '#059669',
    tag: 'Financial Acumen',
  },
  {
    year: '2020',
    age: 'Age 15',
    title: 'Founded OLL at 15',
    desc: 'Built OLL from scratch with a mission to equip learners across India with real-world entrepreneurial and digital skills.',
    color: '#DC2626',
    tag: 'National Platform',
  },
  {
    year: '2023',
    age: 'Age 18',
    title: 'Shark Tank India S2',
    desc: 'Became the youngest entrepreneur funded on Shark Tank India Season 2, scaling OLL into 150+ schools.',
    color: '#D97706',
    tag: 'Shark Tank Funded',
  },
  {
    year: '2025',
    age: 'Age 20',
    title: 'KBC 16 Hot Seat',
    desc: 'Sat alongside Mr. Amitabh Bachchan on Kaun Banega Crorepati S16, spotlighting youth financial literacy across India.',
    color: '#7C3AED',
    tag: 'National Spotlight',
  },
];

const EXPERIENCES = [
  { title: 'Money Management Challenges', desc: 'Budgeting, smart saving, spending limits, and weekly cashflow ledgers through game cards.', Icon: PiggyBank, color: '#0284C7', bg: '#E0F2FE' },
  { title: 'Mock Banks & Marketplaces', desc: 'Hands-on teller counters, debit cards, interest accrual, credit trust & live school market stalls.', Icon: Landmark, color: '#059669', bg: '#DCFCE7' },
  { title: 'Product Design & Prototyping', desc: 'Transforming student ideas into tactile prototypes and clean packaging that solve campus pain points.', Icon: Lightbulb, color: '#D97706', bg: '#FEF3C7' },
  { title: 'Branding & Go-To-Market', desc: 'Crafting brand names, logos, pricing strategies, crisp taglines & persuasive posters.', Icon: Store, color: '#DC2626', bg: '#FEE2E2' },
  { title: 'Shark-Tank Style Pitch Days', desc: 'Presenting ventures to parent/principal judges, answering margin questions & closing mock deals.', Icon: Presentation, color: '#7C3AED', bg: '#EDE9FE' },
  { title: 'Virtual Stock Trading Arena', desc: 'Paper-trading portfolio challenges teaching NSE/BSE indexes, diversification & risk discipline.', Icon: LineChart, color: '#2563EB', bg: '#DBEAFE' },
];

const AGE_BANDS = [
  {
    age: 'Ages 3–7',
    title: 'Little Money Explorers',
    sub: 'Small Steps Towards Smart Money Habits',
    color: '#0284C7',
    tint: '#E0F2FE',
    finProject: 'My Savings Jar & Money Goals Chart',
    entProject: 'My First Little Shop (Bookmarks & Crafts)',
    takeaways: ['Money awareness', 'Needs vs Wants', 'Saving habits', 'Creative confidence'],
    finLitModules: [
      'Evolution of Money & Barter Games',
      'Value of Indian Coins & Notes',
      'How People Earn Money',
      'Needs vs Wants Sorting Relay',
      'Smart Spending vs Impulse Choices',
      'My First Bank & Savings Vault',
      'Budgeting for a Birthday Party',
      'Why Insurance Keeps Families Safe',
      'Visualizing Dreams & Saving Goals',
      'Money Smart Habits Recap',
    ],
    entModules: [
      'Spotting Everyday Classroom Problems',
      'Turning an Idea into a Simple Product',
      'Understanding Material Cost vs Selling Price',
      'Hosting My First Little Crafts Shop',
      'Welcoming Customers with Confidence',
    ],
  },
  {
    age: 'Ages 8–11',
    title: 'Young Money Makers',
    sub: 'Building Smart Money Habits & Financial Confidence',
    color: '#059669',
    tint: '#DCFCE7',
    finProject: 'Personal Budget & Compounding Challenge',
    entProject: 'Young Entrepreneurs Marketplace (School Stall)',
    takeaways: ['Budgeting discipline', 'Costing & margins', 'Product packaging', 'Live stall sales'],
    finLitModules: [
      'Evolution of Digital Money, UPI & Wallets',
      'Money Personality: Saver vs Spender vs Investor',
      'Needs vs Wants Trade-Off Matrix',
      'Power of Compounding & Saving Streaks',
      'Borrowing, Credit & Avoiding Debt Traps',
      'Bank Accounts, Cheques & Interest Rates',
      '50/30/20 Personal Budgeting Sheet',
      'Intro to Companies & Buying First Shares',
    ],
    entModules: [
      'Customer Discovery & Pain Points',
      'Product Prototyping & Packaging Mockups',
      'Unit Costing (COGS), Pricing & Profit Margin',
      'Brand Identity, Logo Design & Slogans',
      'Young Entrepreneurs Marketplace Stall Day',
    ],
  },
  {
    age: 'Ages 12–16',
    title: 'Future Money Leaders',
    sub: 'Understanding Finance, Wealth & Real-World Venture Building',
    color: '#DC2626',
    tint: '#FEE2E2',
    finProject: 'Virtual Equity Portfolio & Balance Sheet Analysis',
    entProject: 'Startup Challenge & Live Investor Pitch Deck',
    takeaways: ['Wealth planning', 'NSE/BSE stock mechanics', 'Unit economics', 'VC-ready pitch deck'],
    finLitModules: [
      'Money Psychology & Generational Wealth',
      'Active vs Passive Value Creation Models',
      'Risk, Return & Asset Allocation',
      'Stock Exchanges (NSE/BSE), Bulls & Bears',
      'Diversification across Equity, Debt & Gold',
      'Banking Instruments, CIBIL & Credit Health',
      'GST, Income Tax Basics & Term Insurance',
      'Live Virtual Stock Market Tournament',
    ],
    entModules: [
      'Market Sizing (TAM/SAM) & Opportunity Discovery',
      'MVP Prototyping & Real User Feedback Loops',
      'Revenue Models, Burn Rate & Unit Economics',
      'Customer Acquisition Cost (CAC) & Funnels',
      'Crafting & Delivering an Investor Pitch Deck',
    ],
  },
];

const DELIVERY_FORMATS = [
  { name: '5–10 Day In-School Bootcamp', tag: 'Most Popular', desc: 'Intensive immersive sprint culminating in a School Marketplace & Pitch Day.' },
  { name: 'Summer / Winter Holiday Camp', tag: 'Open Cohort', desc: 'Transforms campus breaks into energetic finance & startup accelerators.' },
  { name: 'Weekend Founders Club', tag: 'Saturday Format', desc: 'Recurring mentor-guided sessions open to in-school & neighboring kids.' },
  { name: 'Year-Round Skill Subject', tag: 'NEP Timetable', desc: 'Structured weekly curriculum integrated directly into regular periods.' },
];

export default function EntrepreneurshipBootcampLanding() {
  const [gateOpen, setGateOpen] = useState(false);
  const [selectedBand, setSelectedBand] = useState(1);
  const [activeTimelineIdx, setActiveTimelineIdx] = useState(3);
  const [previewImage, setPreviewImage] = useState(null);

  useSchoolPageSeo({
    idPrefix: 'entrepreneurship-bootcamp',
    canonicalPath: CANONICAL_PATH,
    title: 'Financial Literacy & Entrepreneurship Bootcamp for Schools · Ages 3–16 | OLL',
    description:
      'Experiential Financial Literacy & Entrepreneurship bootcamp for schools (Ages 3–16). Mock banks, stock simulator, product prototyping & startup pitch decks by OLL.',
    keywords:
      'financial literacy for school students, entrepreneurship bootcamp schools India, young entrepreneurs marketplace, student stock market simulation, Shreyaan Daga OLL, NEP 2020 life skills',
    ogTitle: 'Financial Literacy & Entrepreneurship Bootcamp for Schools | OLL',
    ogDescription:
      '18-module experiential money management & startup venture bootcamp for Ages 3–7, 8–11 & 12–16. Backed by Shark Tank India & KBC.',
    ogImage: 'https://oll.co/school/entrepreneurship/ent_page_1.webp',
    ogImageAlt: 'OLL Financial Literacy and Entrepreneurship Bootcamp for Schools',
    themeColor: '#D97706',
    courseSchema: {
      name: 'Financial Literacy & Entrepreneurship Bootcamp for Schools (Ages 3–16)',
      description:
        'Age-calibrated 18-module curriculum (12 Financial Literacy + 6 Entrepreneurship) with mock banks, virtual stock market trading, and startup pitch decks.',
      educationalLevel: 'Ages 3 to 16 (Pre-K to Grade 10)',
      teaches: ['Financial Literacy', 'Budgeting & Saving', 'Investing & Stock Markets', 'Product Prototyping', 'Branding & Sales', 'Startup Pitching'],
    },
    serviceSchema: {
      name: 'Turnkey In-School Entrepreneurship & Financial Literacy Bootcamp',
      serviceType: 'School Life-Skills Bootcamp & Curriculum',
      description: '5–10 day in-school experiential bootcamp or year-round skill program with mock banks, stock simulation, and pitch day showcase.',
    },
    faqs: BOOTCAMP_FAQS,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!previewImage) return;
    const onKey = (e) => { if (e.key === 'Escape') setPreviewImage(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewImage]);

  const currentBand = AGE_BANDS[selectedBand];
  const currentMilestone = TIMELINE_STEPS[activeTimelineIdx];

  const [form, setForm] = useState({
    school_name: '', contact_name: '', phone: '', email: '', city: '', format: 'In-School Bootcamp (5–10 Days)', message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleChange = (e) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await submitSchoolInquiry({
        schoolName: form.school_name,
        contactName: form.contact_name,
        email: form.email,
        phone: form.phone,
        city: form.city,
        board: 'All Boards',
        offerings: ['Entrepreneurship & Financial Literacy Bootcamp (Ages 3-16)'],
        programs: ['Financial Literacy & Entrepreneurship Bootcamp'],
        source: 'entrepreneurship_bootcamp_landing',
        notes: `Format: ${form.format}. Message: ${form.message.trim() || 'Interested in Financial Literacy & Entrepreneurship Bootcamp'}`,
      });
      setSubmitted(true);
      toast.success('Inquiry submitted! Our Bootcamp Coordinator will reach out within 24 hours.');
    } catch (err) {
      toast.error(err.message || 'Submission failed. Please call our team directly at +91 93249 97060.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen relative icse-page"
      style={{ background: '#FAFBFD', color: '#0F1E33', fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif" }}
      data-testid="bootcamp-landing"
    >
      <Toaster position="top-right" richColors />

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@200;300;400;500;600;700;800;900&family=Caveat:wght@400;700&display=swap');
        @font-face {
          font-family: 'Zing Rust';
          src: url('https://customer-assets-v7afamib.emergentagent.net/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/kfh1elso_zing.rust-demo-base.otf') format('opentype');
          font-weight: 400; font-style: normal; font-display: swap;
        }
        .icse-hero-h {
          font-family: 'Zing Rust', 'Anton', sans-serif;
          font-weight: 400; letter-spacing: 0.01em; line-height: 0.96; text-transform: uppercase;
        }
        .icse-script { font-family: 'Caveat', cursive; font-weight: 700; letter-spacing: 0; text-transform: none; }
        .rb-h2 { font-family: 'Proxima Nova', 'Montserrat', system-ui, sans-serif; font-weight: 300; letter-spacing: -0.015em; line-height: 1.06; }
        .icse-nav-pill {
          max-width: 1220px; margin: 0 auto; background: rgba(255,255,255,0.96);
          backdrop-filter: saturate(180%) blur(14px); border: 1px solid rgba(10,31,68,0.08);
          box-shadow: 0 20px 44px rgba(10,31,68,0.12); border-radius: 999px;
          display: flex; align-items: center; justify-content: space-between; padding: 8px 14px 8px 18px;
        }
        .icse-btn {
          display: inline-flex; align-items: center; gap: 8px; padding: 14px 26px;
          border-radius: 999px; font-weight: 700; font-size: 0.82rem; letter-spacing: 0.05em;
          text-transform: uppercase; transition: transform .2s ease, box-shadow .2s ease, background .2s ease;
          cursor: pointer; text-decoration: none; border: none;
        }
        .icse-btn.primary { background: #D97706; color: #fff; box-shadow: 0 14px 28px rgba(217,119,6,0.28); }
        .icse-btn.primary:hover { background: #B45309; transform: translateY(-1px); }
        .icse-btn.outline { background: #fff; color: #0A1F44; border: 1.5px solid #0A1F44; }
        .icse-btn.outline:hover { background: #0A1F44; color: #fff; }
        .icse-mobile-cta {
          position: fixed; left: 0; right: 0; bottom: 0; z-index: 60;
          padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0));
          display: none; gap: 8px;
          background: rgba(255,255,255,0.96); backdrop-filter: saturate(180%) blur(14px);
          border-top: 1px solid rgba(10,31,68,0.08); box-shadow: 0 -12px 32px rgba(10,31,68,0.10);
        }
        .icse-mobile-cta .icse-btn { flex: 1; justify-content: center; padding: 12px 14px !important; font-size: 0.75rem !important; }
        @media (max-width: 640px) {
          .icse-page { padding-bottom: 84px; }
          .icse-btn { padding: 12px 18px !important; font-size: 0.78rem !important; }
          .icse-mobile-cta { display: flex; }
        }
      `}</style>

      {/* ── Sticky Nav ── */}
      <nav className="fixed top-3 left-0 right-0 z-50 px-3 hidden sm:block" data-testid="bootcamp-nav">
        <div className="icse-nav-pill">
          <a href="/" className="flex items-center gap-3">
            <img src={OLL_LOGO_COLOR} alt="OLL — Financial Literacy & Entrepreneurship Bootcamp" className="h-9 sm:h-10 w-auto" />
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-widest text-[#0A1F44] border-l border-slate-200 pl-3 leading-tight">
              Entrepreneurship &amp; Fin-Lit<br />NEP 2020 · Ages 3–16
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#founder-journey" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Founder Story
            </a>
            <a href="#curriculum" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Part A &amp; B Syllabus
            </a>
            <button type="button" onClick={() => setGateOpen(true)} className="hidden md:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#D97706] px-3 py-2 rounded-full hover:bg-amber-50 transition border-none bg-transparent cursor-pointer">
              Syllabus PDF
            </button>
            <a href="#inquiry" className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }} data-testid="bootcamp-nav-cta">
              Book Bootcamp <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </nav>

      {/* ── Breadcrumbs ── */}
      <div style={{ paddingTop: 'clamp(1.25rem, 6vw, 5.25rem)' }}>
        <SchoolBreadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'For Schools', href: '/school-offerings' },
            { label: 'Entrepreneurship & Fin-Lit Bootcamp' },
          ]}
          theme="light"
          testid="bootcamp-breadcrumbs"
          schemaId="bootcamp-breadcrumb-schema"
        />
      </div>

      {/* ── OPEN EDITORIAL HERO (Zing Rust + Live Outcomes Switcher) ── */}
      <header className="relative overflow-hidden pt-4 pb-16 sm:pt-8 sm:pb-24 px-4 sm:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -left-20 w-[440px] h-[440px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #F59E0B 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-14 -right-20 w-[440px] h-[440px] rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #DC2626 0%, transparent 70%)' }}
        />

        <div className="max-w-7xl mx-auto relative z-10 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Hero Copy */}
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 bg-amber-50 border border-amber-200 text-[#B45309] px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase tracking-wider">
              <Sparkles className="w-4 h-4" />
              NEP 2020 Life Skills · Ages 3–16
            </div>

            <h1 className="icse-hero-h text-[#0A1F44]" style={{ fontSize: 'clamp(2.4rem, 5.8vw, 4.3rem)' }}>
              Entrepreneurship &amp;
              <span className="block text-[#D97706]">Financial Literacy</span>
            </h1>

            <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-xl">
              <span className="icse-script text-2xl sm:text-3xl text-[#DC2626] mr-1.5">From piggy banks to startup pitches</span>
              — experiential bootcamps featuring mock banks, stock market simulators, product stalls &amp; Shark-Tank pitch days built by Shreyaan Daga.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <a href="#inquiry" className="icse-btn primary" data-testid="bootcamp-hero-cta">
                Host Bootcamp at School <ArrowRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setGateOpen(true)}
                className="icse-btn outline"
                data-testid="bootcamp-syllabus-btn"
              >
                <Download className="w-4 h-4" /> Download Syllabus PDF
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
              {[
                { val: '3 Age Bands', lbl: '3–7, 8–11, 12–16' },
                { val: '6 Live Labs', lbl: 'Banks to Stocks' },
                { val: '5–10 Days', lbl: 'Or Year-Round' },
                { val: 'Shark Tank', lbl: 'Founder Pedigree' },
              ].map((s) => (
                <div key={s.lbl} className="bg-white/95 border border-slate-200 rounded-2xl p-3 shadow-sm">
                  <div className="font-black text-[#0A1F44] text-base sm:text-lg leading-tight">{s.val}</div>
                  <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{s.lbl}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: Live "Piggy Bank to Startup Pitch" Interactive Age-Band Outcome Card */}
          <div className="lg:col-span-6">
            <div className="rounded-[2rem] bg-white border border-slate-200 shadow-[0_28px_70px_rgba(10,31,68,0.12)] overflow-hidden">
              <div className="bg-[#0A1F44] px-5 py-4 text-white flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-amber-300">Student Outcomes Explorer</div>
                  <div className="text-sm font-bold">From Piggy Bank to Investor Pitch Deck</div>
                </div>
                <div className="flex gap-1.5">
                  {AGE_BANDS.map((b, i) => (
                    <button
                      key={b.age}
                      type="button"
                      onClick={() => setSelectedBand(i)}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition-all cursor-pointer border ${
                        selectedBand === i
                          ? 'bg-amber-400 text-[#0A1F44] border-amber-400'
                          : 'bg-white/10 text-white/80 border-white/20 hover:bg-white/20'
                      }`}
                    >
                      {b.age}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-6 sm:p-7 space-y-5">
                <div>
                  <span
                    className="inline-block px-3 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest mb-1.5"
                    style={{ background: currentBand.tint, color: currentBand.color }}
                  >
                    {currentBand.age} · Track 0{selectedBand + 1}
                  </span>
                  <h2 className="text-2xl font-black text-[#0A1F44]">{currentBand.title}</h2>
                  <p className="text-xs font-bold text-slate-500 mt-0.5">{currentBand.sub}</p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="rounded-2xl p-4 border border-slate-200 bg-slate-50">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Part A · Fin-Lit Capstone</div>
                    <div className="font-bold text-sm text-[#0A1F44] mt-1">{currentBand.finProject}</div>
                  </div>
                  <div className="rounded-2xl p-4 border border-amber-200 bg-amber-50/70">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#B45309]">Part B · Venture Capstone</div>
                    <div className="font-bold text-sm text-[#0A1F44] mt-1">{currentBand.entProject}</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {currentBand.takeaways.map((t) => (
                    <span key={t} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-xs font-bold text-[#0A1F44]">
                      <CheckCircle2 className="w-3.5 h-3.5" style={{ color: currentBand.color }} /> {t}
                    </span>
                  ))}
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewImage({
                        src: '/school/entrepreneurship/ent_page_1.webp',
                        title: 'Entrepreneurship & Fin-Lit Bootcamp Brochure',
                        caption: 'Experiential curriculum roadmap across Ages 3–16.',
                      })
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#D97706] hover:underline bg-transparent border-none cursor-pointer p-0"
                  >
                    <Maximize2 className="w-3.5 h-3.5" /> Preview Official Cover
                  </button>
                  <a href="#curriculum" className="inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-[#0A1F44] hover:text-[#D97706]">
                    Explore Full Syllabus <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── SHREYAAN DAGA INTERACTIVE 5-STEP FOUNDER JOURNEY ── */}
      <section id="founder-journey" className="py-16 sm:py-20 bg-white border-y border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#D97706]">Curriculum Born From Real Action</div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              Designed by a founder who started at <span className="icse-script text-[#DC2626] text-4xl sm:text-5xl">Age 8</span>
            </h2>
            <p className="text-slate-600 mt-3 text-base">
              Tap each milestone in Shreyaan Daga’s journey — the exact real-world mindset baked into every classroom activity.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {TIMELINE_STEPS.map((step, i) => {
              const active = i === activeTimelineIdx;
              return (
                <button
                  key={step.year}
                  type="button"
                  onClick={() => setActiveTimelineIdx(i)}
                  className={`text-left rounded-3xl p-5 border transition-all cursor-pointer flex flex-col justify-between ${
                    active ? 'bg-[#0A1F44] text-white border-[#0A1F44] shadow-xl -translate-y-1' : 'bg-slate-50 text-[#0A1F44] border-slate-200 hover:bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span
                        className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider"
                        style={{ background: active ? '#F59E0B' : `${step.color}18`, color: active ? '#0A1F44' : step.color }}
                      >
                        {step.year} · {step.age}
                      </span>
                    </div>
                    <h3 className="font-black text-base leading-snug">{step.title}</h3>
                    <p className={`text-xs mt-2 leading-relaxed ${active ? 'text-slate-200' : 'text-slate-600'}`}>{step.desc}</p>
                  </div>
                  <div className={`text-[10px] font-extrabold uppercase tracking-wider mt-4 ${active ? 'text-amber-300' : 'text-slate-400'}`}>
                    {step.tag}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-6 text-center text-xs font-semibold text-slate-500">
            Selected Highlight: <strong className="text-[#0A1F44]">{currentMilestone.year} ({currentMilestone.age})</strong> — {currentMilestone.title}
          </div>
        </div>
      </section>

      {/* ── 6 EXPERIENTIAL SIMULATIONS GRID ── */}
      <section className="py-16 sm:py-20 px-4 sm:px-6" style={{ background: '#FAFBFD' }}>
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#D97706]">100% Action-Based Pedagogy</div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              6 Real-World <span className="icse-script text-[#D97706] text-4xl sm:text-5xl">Experiential Labs</span> inside school
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {EXPERIENCES.map((exp) => (
              <div key={exp.title} className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm hover:shadow-md transition">
                <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-4" style={{ background: exp.bg, color: exp.color }}>
                  <exp.Icon className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-black text-[#0A1F44]">{exp.title}</h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{exp.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── PART A (FINANCIAL LITERACY) vs PART B (ENTREPRENEURSHIP) CURRICULUM EXPLORER ── */}
      <section id="curriculum" className="py-16 sm:py-20 bg-white border-t border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-8">
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#D97706]">Dual-Track Curriculum Matrix</div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              Age-Band <span className="icse-script text-[#D97706] text-4xl sm:text-5xl">Part A &amp; Part B</span> Syllabus
            </h2>
          </div>

          <div className="flex flex-wrap justify-center gap-2.5 mb-8">
            {AGE_BANDS.map((band, idx) => (
              <button
                key={band.age}
                type="button"
                onClick={() => setSelectedBand(idx)}
                data-testid={`bootcamp-band-tab-${idx}`}
                className="px-5 py-2.5 rounded-full text-xs sm:text-sm font-extrabold transition-all cursor-pointer border"
                style={{
                  background: selectedBand === idx ? band.color : '#F8FAFC',
                  color: selectedBand === idx ? '#FFFFFF' : '#0A1F44',
                  borderColor: selectedBand === idx ? band.color : '#E2E8F0',
                  boxShadow: selectedBand === idx ? '0 10px 24px rgba(10,31,68,0.14)' : 'none',
                }}
              >
                {band.age}: {band.title}
              </button>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Part A: Financial Literacy */}
            <div className="rounded-3xl bg-slate-50 border border-slate-200 p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="inline-flex items-center gap-2 bg-blue-100 text-[#0284C7] px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider mb-3">
                  Part A · Financial Literacy Track
                </div>
                <h3 className="text-xl sm:text-2xl font-black text-[#0A1F44]">Money, Banking &amp; Investing</h3>
                <ul className="mt-5 space-y-2.5">
                  {currentBand.finLitModules.map((mod, idx) => (
                    <li key={mod} className="flex items-start gap-3 bg-white rounded-xl p-3 border border-slate-200/80 text-sm text-[#0F1E33] font-semibold">
                      <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-[11px] font-black flex items-center justify-center flex-shrink-0">
                        {idx + 1}
                      </span>
                      <span>{mod}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="mt-6 rounded-2xl bg-[#0A1F44] text-white p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-blue-300">Fin-Lit Practical Capstone</div>
                <div className="font-bold text-sm mt-0.5">{currentBand.finProject}</div>
              </div>
            </div>

            {/* Part B: Entrepreneurship */}
            <div className="rounded-3xl bg-amber-50/60 border border-amber-200 p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="inline-flex items-center gap-2 bg-amber-200/80 text-[#B45309] px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider mb-3">
                  Part B · Entrepreneurship &amp; Ventures
                </div>
                <h3 className="text-xl sm:text-2xl font-black text-[#0A1F44]">Ideation, Prototyping &amp; Pitching</h3>
                <ul className="mt-5 space-y-2.5">
                  {currentBand.entModules.map((mod, idx) => (
                    <li key={mod} className="flex items-start gap-3 bg-white rounded-xl p-3 border border-amber-200/80 text-sm text-[#0F1E33] font-semibold">
                      <span className="w-6 h-6 rounded-full bg-[#D97706] text-white text-[11px] font-black flex items-center justify-center flex-shrink-0">
                        {currentBand.finLitModules.length + idx + 1}
                      </span>
                      <span>{mod}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-6 grid sm:grid-cols-2 gap-3">
                  {DELIVERY_FORMATS.map((fmt) => (
                    <div key={fmt.name} className="bg-white rounded-2xl p-3.5 border border-amber-200/80">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#D97706]">{fmt.tag}</div>
                      <div className="font-bold text-xs sm:text-sm text-[#0A1F44] mt-0.5">{fmt.name}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-6 rounded-2xl bg-[#D97706] text-white p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-100">Venture Launch Capstone</div>
                <div className="font-bold text-sm mt-0.5">{currentBand.entProject}</div>
              </div>
            </div>
          </div>

          <div className="mt-8 text-center">
            <button type="button" onClick={() => setGateOpen(true)} className="icse-btn primary" data-testid="bootcamp-curriculum-cta">
              <Download className="w-4 h-4" /> Download Full 3-Band Lesson Plans PDF
            </button>
          </div>
        </div>
      </section>

      {/* ── 5-DAY SPRINT BLUEPRINT & OFFICIAL BROCHURE SHEETS ── */}
      <section className="py-16 px-4 sm:px-6" style={{ background: '#FAFBFD' }} data-testid="bootcamp-sprint-gallery">
        <div className="max-w-7xl mx-auto space-y-12">
          <div>
            <div className="text-center max-w-2xl mx-auto mb-8">
              <div className="icse-script text-[#D97706] text-3xl -mb-1">day-by-day campus execution</div>
              <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44]">
                5-Day Sprint from <span className="text-[#D97706]">Idea to Shark Pitch</span>
              </h2>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {BOOTCAMP_SPRINT.map((s) => (
                <div key={s.day} className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-100 text-[#B45309] text-[10px] font-black uppercase tracking-wider">
                    {s.day}
                  </span>
                  <h3 className="font-black text-sm text-[#0A1F44] mt-2">{s.title}</h3>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#0A1F44] mb-4">
              Curriculum Showcase Sheets (Tap to Zoom)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {ENT_GALLERY.map((sheet) => (
                <button
                  key={sheet.src}
                  type="button"
                  onClick={() => setPreviewImage({ src: sheet.src, title: sheet.title, caption: `Entrepreneurship & Financial Literacy · ${sheet.tag}` })}
                  className="group rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all text-left cursor-pointer p-0"
                >
                  <div className="aspect-[3/4] bg-slate-100 overflow-hidden relative">
                    <img src={sheet.src} alt={sheet.title} loading="lazy" className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#0A1F44]/85 text-white text-[9px] font-extrabold uppercase">
                      {sheet.tag}
                    </span>
                  </div>
                  <div className="p-2.5 text-xs font-bold text-[#0A1F44] line-clamp-2">{sheet.title}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── CAMPUS INQUIRY FORM ── */}
      <section id="inquiry" className="py-16 sm:py-20 bg-[#0A1F44] px-4 sm:px-6 text-white">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
            <span className="inline-flex items-center gap-1.5 bg-amber-500/20 text-amber-300 px-3.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
              <Sparkles className="w-3.5 h-3.5" /> Bring This Bootcamp to Campus
            </span>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-white">
              Schedule a <span className="icse-script text-amber-300 text-4xl sm:text-5xl">Campus Demo &amp; Pitch Day</span>
            </h2>
            <p className="text-slate-300 mt-2 text-sm sm:text-base">
              Get grade-wise pricing, mentor deployment schedule, and sample workbook PDFs within 24 hours.
            </p>
          </div>

          <div className="bg-white text-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            {submitted ? (
              <div className="text-center py-8 space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                <h3 className="text-xl font-black text-[#0A1F44]">Bootcamp Inquiry Confirmed!</h3>
                <p className="text-sm text-slate-600">Our Bootcamp Director will connect with you shortly.</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4" data-testid="bootcamp-inquiry-form">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">School Name *</label>
                    <input type="text" name="school_name" required value={form.school_name} onChange={handleChange} placeholder="e.g. Podar International School"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Principal / Coordinator Name</label>
                    <input type="text" name="contact_name" value={form.contact_name} onChange={handleChange} placeholder="Full Name"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                  </div>
                </div>
                <div className="grid sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Phone / WhatsApp *</label>
                    <input type="tel" name="phone" required value={form.phone} onChange={handleChange} placeholder="10-digit number"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Official Email</label>
                    <input type="email" name="email" value={form.email} onChange={handleChange} placeholder="principal@school.edu"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">City</label>
                    <input type="text" name="city" value={form.city} onChange={handleChange} placeholder="e.g. Bengaluru"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Preferred Delivery Format</label>
                  <select name="format" value={form.format} onChange={handleChange}
                    className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500">
                    <option value="In-School Bootcamp (5–10 Days)">5–10 Day In-School Bootcamp</option>
                    <option value="Summer / Winter Holiday Camp">Summer / Winter Holiday Camp</option>
                    <option value="Weekend Entrepreneurship Club">Weekend Founders Club</option>
                    <option value="Year-Round Curriculum">Year-Round Skill Subject</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Notes / Target Grades</label>
                  <textarea name="message" rows={2} value={form.message} onChange={handleChange} placeholder="Student strength, preferred dates..."
                    className="w-full text-sm px-4 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
                <button type="submit" disabled={submitting}
                  className="w-full bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white py-3.5 rounded-xl font-bold text-sm shadow-lg shadow-amber-500/25 transition disabled:opacity-50 cursor-pointer border-none">
                  {submitting ? 'Submitting...' : 'Book Campus Bootcamp Demo →'}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      <LMSSection scriptClass="icse-script" />
      <SchoolTeacherEmpowerment />
      <SchoolProofSections />
      <SchoolGrowthPath />
      <SchoolDemoCta />

      <SchoolFaqSection
        faqs={BOOTCAMP_FAQS}
        title="Financial Literacy & Entrepreneurship FAQs"
        subtitle="Everything principals ask about age bands, mock simulations, formats, and certification."
        accentColor="#D97706"
        accentTint="#FEF3C7"
        testid="bootcamp-faq"
      />
      <SchoolRelatedPrograms current="entrepreneurship-bootcamp" theme="light" testid="bootcamp-related-programs" />
      <Footer />

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPreviewImage(null)}
          data-testid="bootcamp-image-lightbox"
        >
          <div
            className="relative bg-white rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <div className="pr-4">
                <h3 className="text-[#0A1F44] font-black text-base sm:text-lg leading-tight">{previewImage.title}</h3>
                {previewImage.caption && <p className="text-xs text-slate-500 font-medium mt-0.5 line-clamp-1">{previewImage.caption}</p>}
              </div>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="w-9 h-9 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center transition-colors cursor-pointer border-none flex-shrink-0"
                aria-label="Close Preview"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 sm:p-6 bg-slate-900/5 flex items-center justify-center">
              <img src={previewImage.src} alt={previewImage.title} className="max-w-full max-h-[70vh] object-contain rounded-xl shadow-lg bg-white" />
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-500 font-semibold">Official OLL Financial Literacy &amp; Entrepreneurship Bootcamp Syllabus</span>
              <button
                type="button"
                onClick={() => { setPreviewImage(null); setGateOpen(true); }}
                className="inline-flex items-center gap-2 bg-[#D97706] hover:bg-[#B45309] text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all border-none cursor-pointer"
              >
                <Download size={14} /> Download Syllabus PDF
              </button>
            </div>
          </div>
        </div>
      )}

      <CurriculumGateModal
        open={gateOpen}
        onClose={() => setGateOpen(false)}
        pdfUrl={BROCHURE_PDF_URL}
        pdfName={BROCHURE_NAME}
        title="Entrepreneurship & Financial Literacy Bootcamp Brochure"
        offering="Entrepreneurship & Financial Literacy Bootcamp (Ages 3-16)"
        program="Financial Literacy & Entrepreneurship Bootcamp"
        source="entrepreneurship-bootcamp-gate"
        testid="bootcamp-curriculum-gate"
      />

      <div className="icse-mobile-cta" data-testid="bootcamp-mobile-cta">
        <button type="button" onClick={() => setGateOpen(true)} className="icse-btn outline" data-testid="bootcamp-mobile-cta-syllabus">
          <Download className="w-3.5 h-3.5" /> Syllabus PDF
        </button>
        <a href="#inquiry" className="icse-btn primary" data-testid="bootcamp-mobile-cta-demo">
          Book Bootcamp <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
