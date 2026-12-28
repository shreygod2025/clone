/**
 * OLL After-School Robo Club Landing Page
 * Complete Robotics & AI Learning Center for Schools (Ages 3–16).
 */

import { useState, useEffect } from 'react';
import { toast, Toaster } from 'sonner';
import {
  ArrowRight, Download, ShieldCheck, Trophy, Cpu, CheckCircle2, Sparkles,
  Users, BookOpen, Award, Layers, Zap, Cog, Monitor, Printer, Wrench,
  DollarSign, Target, Calendar, Rocket, Maximize2, X, Calculator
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

const ROBOLAB_GALLERY = [
  { src: '/school/afterschool/asc_page_2.webp', title: 'Turnkey Campus Value Proposition', tag: 'Concept' },
  { src: '/school/afterschool/asc_page_4.webp', title: '3-Stage Mastery Ages 3–16', tag: 'Pathway' },
  { src: '/school/afterschool/asc_page_6.webp', title: 'RoboLab 3D Architectural Layout', tag: 'Blueprint' },
  { src: '/school/afterschool/asc_page_8.webp', title: 'Industrial 3D Printing & Laser Bays', tag: 'Hardware' },
  { src: '/school/afterschool/asc_page_10.webp', title: 'School-Managed vs OLL-Managed Economics', tag: 'Models' },
  { src: '/school/afterschool/asc_page_12.webp', title: 'IIT Bombay Techfest National Finale', tag: 'Outcomes' },
];

const CANONICAL_PATH =
  '/school/after-school-robo-club-robotics-ai-stem-learning-center';

const BROCHURE_PDF_URL =
  'https://drive.google.com/uc?export=download&id=1rYT5N4s6amn6EHCNhD6V83n93pOY3uH5';
const BROCHURE_NAME =
  'OLL-After-School-Robo-Club-Brochure.pdf';

const INVENTOR_KITS = [
  { name: 'Mars Rover', tag: 'Chassis & Telemetry' },
  { name: 'Humanoid Robot', tag: '16-Servo Bipedal' },
  { name: 'Robotic Hand', tag: 'Bionic Tendon Actuation' },
  { name: 'Robotic Arm', tag: 'Multi-Axis Pick & Place' },
  { name: 'Drone Kit', tag: 'Programmable Flight' },
  { name: 'Aeromodelling Kit', tag: 'Aerodynamics & Lift' },
];

const AFTERSCHOOL_FAQS = [
  {
    q: 'How does the After-School Robo Club generate revenue for a school?',
    a: 'Your school utilizes existing classrooms during evening and weekend hours, opening batches to both your students and neighborhood children (ages 3–16). With the School-Managed model, your school retains student fees with zero royalty; with the OLL-Managed model, OLL supplies the certified teacher and shares revenue.',
  },
  {
    q: 'What is the difference between the School-Managed and OLL-Managed models?',
    a: 'In Option 01 (School-Managed), OLL sets up the RoboLab, curriculum, and teacher hiring/training while the school hires the teacher and keeps revenue with zero royalty. In Option 02 (OLL-Managed), OLL provides the certified Robotics teacher, marketing support, and full operations on a transparent revenue-share model.',
  },
  {
    q: 'What equipment is included in the RoboLab setup?',
    a: 'The RoboLab includes a high-speed FDM 3D printer, 0.1 mm laser cutter, LCD 3D pens, All-in-One Core i5 PC stations, Raspberry Pi AI Vision kits, 565-piece mechanical tool set, 15-in-1 electronics soldering station, wall pegboards, competition mats, and Mars Rover / Humanoid / Drone inventor kits.',
  },
  {
    q: 'What programs and fee formats can parents enroll in?',
    a: 'Parents can choose Annual Memberships (All-in-One Future Skills at ₹2,000/mo annual or AI Mastery at ₹1,000/mo annual), 4–8 week Specialised Courses (₹4,999), 5-day Seasonal Camps (₹1,999), Single-Day Workshops (₹999), and Birthday Robotics Parties (₹8,000).',
  },
  {
    q: 'Can outside students from nearby schools join the club?',
    a: 'Yes! Evening and weekend cohorts are specifically structured to attract families across your neighborhood, driving admissions brand equity and recurring income for your campus.',
  },
];

const AGE_BANDS = [
  {
    age: 'Ages 3–6',
    band: 'PLAY & EXPLORE',
    sub: 'Fine Motor · Early Logic · Tactile Play',
    color: '#D97706',
    tint: '#FEF3C7',
    points: [
      'Screen-free sequencing & tangible coding tiles',
      'Simple magnetic gears, axles & structural balance models',
      '3D Pen tactile shapes & sensory craft circuits',
      'Confidence through weekly Show & Tell mini-presentations',
    ],
  },
  {
    age: 'Ages 7–11',
    band: 'BUILD & CREATE',
    sub: 'Projects · Block Coding · Sensors · 3D Design',
    color: '#059669',
    tint: '#DCFCE7',
    points: [
      'Block-based programming with Scratch & Blockly robotics',
      'Sensor-activated rovers, obstacle avoiders & light trackers',
      '3D Pen sculpting & Tinkercad spatial modeling',
      'Mechanical advantage: gears, pulleys, cams & torque',
    ],
  },
  {
    age: 'Ages 12–16',
    band: 'INNOVATE & APPLY',
    sub: 'Python · AI Vision · CAD & 3D Printing · Drones',
    color: '#DC2626',
    tint: '#FEE2E2',
    points: [
      'Python coding + ESP32, Arduino & Raspberry Pi GPIO',
      'Computer vision, face tracking & voice AI assistants',
      'Precision 3D printing, laser cutting & PCB prototyping',
      'National competition rovers for Techfest IIT Bombay',
    ],
  },
];

const LAB_EQUIPMENT = [
  { cat: 'fab', name: 'High-Speed FDM 3D Printer', desc: 'Large build volume, auto bed leveling & precision brass nozzle for rapid student prototyping.' },
  { cat: 'fab', name: '0.1 mm Laser Cutting Machine', desc: 'Precision laser cutter/engraver for birch plywood, acrylic enclosures & rover chassis.' },
  { cat: 'fab', name: '1.75 mm PLA Filament Bank', desc: 'Eco-friendly multi-color PLA spools fueling continuous student builds.' },
  { cat: 'fab', name: 'LCD 3D Printing Pens', desc: 'Variable speed & temperature control pens with auto-sleep for safe rapid 3D sketching.' },
  { cat: 'ai', name: 'All-in-One Core i5 PC Stations', desc: '16 GB RAM, 512 GB SSD, 20" HD displays preloaded with Python, Arduino & CAD suites.' },
  { cat: 'ai', name: 'Raspberry Pi AI Vision Kits', desc: 'Raspberry Pi compute + camera modules + sensor breakouts for edge computer vision.' },
  { cat: 'elec', name: '15-in-1 Electronics Station', desc: 'Soldering irons, lead-free solder, digital multimeters, hot-glue stations & ESD tweezers.' },
  { cat: 'elec', name: '565-Piece Mechanical Tool Set', desc: 'Precision screwdrivers, hex keys, pliers, wrenches & fasteners for every hardware build.' },
  { cat: 'elec', name: 'Component Drawer Organizers', desc: 'Labeled modular drawers organizing motors, servos, ESP32s & ultrasonic sensors.' },
  { cat: 'arena', name: 'Competition Arena & Track Mats', desc: 'Official Robo Sumo, Line-Follower & Robo Football arenas ready for inter-school battles.' },
  { cat: 'arena', name: '28-Bin Wall Pegboard Bay', desc: 'Ergonomic wall-mounted pegboards + acrylic zone headers for a clean studio layout.' },
  { cat: 'arena', name: '360° Smart CCTV & Space Lighting', desc: '3MP cloud security monitoring paired with immersive 360° space studio ambiance.' },
];

const EQUIPMENT_TABS = [
  { id: 'all', label: 'All 12 Core Bays' },
  { id: 'fab', label: '3D Printing & Laser' },
  { id: 'ai', label: 'AI & Computing' },
  { id: 'elec', label: 'Electronics & Tools' },
  { id: 'arena', label: 'Arenas & Safety' },
];

const SPECIALISED_COURSES = [
  { name: 'AI Foundation', duration: '4 Weeks', fee: '₹4,999', tag: 'Core AI' },
  { name: 'AI Vision with Raspberry Pi', duration: '6 Weeks', fee: '₹4,999', tag: 'Computer Vision' },
  { name: 'Python Coding & Logic', duration: '6–8 Weeks', fee: '₹4,999', tag: 'Programming' },
  { name: 'IoT with ESP32', duration: '4–6 Weeks', fee: '₹4,999', tag: 'Smart Connected' },
  { name: 'AI & Drone Building (Tello)', duration: '4–6 Weeks', fee: '₹4,999', tag: 'Aeromodelling' },
  { name: 'PCB Designing & Making', duration: '4 Weeks', fee: '₹4,999', tag: 'Hardware' },
  { name: '3D Designing & 3D Printing', duration: '4–6 Weeks', fee: '₹4,999', tag: 'CAD & Fab' },
  { name: 'Competition Bootcamp', duration: '6–8 Weeks', fee: '₹4,999', tag: 'IITB Techfest' },
];

export default function AfterSchoolClubLanding() {
  const [gateOpen, setGateOpen] = useState(false);
  const [activeEquipTab, setActiveEquipTab] = useState('all');
  const [activeAgeIdx, setActiveAgeIdx] = useState(1);
  const [studentsCount, setStudentsCount] = useState(60);
  const [simModel, setSimModel] = useState('school'); // 'school' | 'oll'
  const [previewImage, setPreviewImage] = useState(null);

  useSchoolPageSeo({
    idPrefix: 'after-school-robo-club',
    canonicalPath: CANONICAL_PATH,
    title: 'After-School Robo Club · In-School Robotics & AI Center | OLL',
    description:
      'Turn school classrooms after hours into a revenue-generating Robotics, AI, Coding & 3D Printing center for ages 3–16. Turnkey hardware, IIT Bombay finale & flexible models.',
    keywords:
      'after school robo club, robotics learning center in school, school robotics club India, 3D printing lab school, revenue sharing robotics center, OLL after school club',
    ogTitle: 'After-School Robo Club · In-School Robotics & AI Center | OLL',
    ogDescription:
      'Turnkey After-School Robo Club for ages 3–16: 3D printers, laser cutters, AI vision, School-Managed or OLL-Managed models & IIT Bombay Techfest finale.',
    ogImage: 'https://oll.co/school/afterschool/asc_page_1.webp',
    ogImageAlt: 'OLL After-School Robo Club Robotics and AI Learning Center',
    courseSchema: {
      name: 'OLL After-School Robo Club Curriculum (Ages 3–16)',
      description:
        'Progressive after-school Robotics, Coding, AI Vision, and 3D Printing curriculum across Ages 3–6, 7–11, and 12–16.',
      educationalLevel: 'Ages 3 to 16',
      teaches: ['Robotics', 'Scratch & Python Coding', 'Computer Vision AI', '3D Printing & CAD', 'IoT & Drones'],
    },
    serviceSchema: {
      name: 'Turnkey In-School After-School Robo Club Setup',
      serviceType: 'In-School Robotics & STEM Learning Center',
      description: 'School-Managed (zero royalty) and OLL-Managed (revenue share) after-school RoboLab partnership.',
    },
    faqs: AFTERSCHOOL_FAQS,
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

  const [form, setForm] = useState({
    school_name: '', contact_name: '', phone: '', email: '', city: '', model: 'School-Managed Model', message: '',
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
        board: 'CBSE / ICSE / All Boards',
        offerings: ['After-School Robo Club (Ages 3-16)'],
        programs: ['OLL After-School Robo Club'],
        source: 'after_school_robo_club_landing',
        notes: `Model Preference: ${form.model}. Est Batch Size: ${studentsCount}. Message: ${form.message.trim() || 'Interested in After-School Robo Club setup'}`,
      });
      setSubmitted(true);
      toast.success('Inquiry submitted! Our Club Director will contact you within 24 hours.');
    } catch (err) {
      toast.error(err.message || 'Submission failed. Please call our team directly at +91 93249 97060.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredEquipment = activeEquipTab === 'all'
    ? LAB_EQUIPMENT
    : LAB_EQUIPMENT.filter((item) => item.cat === activeEquipTab);

  const estMonthlyGross = studentsCount * 2000;
  const estAnnualGross = estMonthlyGross * 12;

  return (
    <div
      className="min-h-screen relative icse-page"
      style={{ background: '#FAFBFD', color: '#0F1E33', fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif" }}
      data-testid="afterschool-landing"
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
        .icse-btn.primary { background: #DC2626; color: #fff; box-shadow: 0 14px 28px rgba(220,38,38,0.28); }
        .icse-btn.primary:hover { background: #B91C1C; transform: translateY(-1px); }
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
      <nav className="fixed top-3 left-0 right-0 z-50 px-3 hidden sm:block" data-testid="afterschool-nav">
        <div className="icse-nav-pill">
          <a href="/" className="flex items-center gap-3">
            <img src={OLL_LOGO_COLOR} alt="OLL — After-School Robo Club" className="h-9 sm:h-10 w-auto" />
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-widest text-[#0A1F44] border-l border-slate-200 pl-3 leading-tight">
              After-School Robo Club<br />Ages 3–16 · In-School Hub
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#robolab-equipment" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              RoboLab Specs
            </a>
            <a href="#models-pricing" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Revenue Models
            </a>
            <button type="button" onClick={() => setGateOpen(true)} className="hidden md:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#DC2626] px-3 py-2 rounded-full hover:bg-red-50 transition border-none bg-transparent cursor-pointer">
              Brochure PDF
            </button>
            <a href="#inquiry" className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }} data-testid="afterschool-nav-cta">
              Launch Club <ArrowRight className="w-3.5 h-3.5" />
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
            { label: 'After-School Robo Club' },
          ]}
          theme="light"
          testid="afterschool-breadcrumbs"
          schemaId="afterschool-breadcrumb-schema"
        />
      </div>

      {/* ── OPEN EDITORIAL HERO (Instant-load visual + Interactive Campus Revenue Calculator) ── */}
      <header className="relative overflow-hidden pt-4 pb-16 sm:pt-8 sm:pb-24 px-4 sm:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -left-20 w-[440px] h-[440px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #EF4444 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-10 -right-16 w-[440px] h-[440px] rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #1E3A8A 0%, transparent 70%)' }}
        />

        <div className="max-w-7xl mx-auto relative z-10 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Hero Copy */}
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 bg-red-50 border border-red-200 text-[#DC2626] px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase tracking-wider">
              <Rocket className="w-4 h-4" />
              Turnkey Evening &amp; Weekend Innovation Hub
            </div>

            <h1 className="icse-hero-h text-[#0A1F44]" style={{ fontSize: 'clamp(2.5rem, 6vw, 4.4rem)' }}>
              After-School
              <span className="block text-[#DC2626]">Robo Club</span>
            </h1>

            <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-xl">
              <span className="icse-script text-2xl sm:text-3xl text-[#0A1F44] mr-1.5">Monetize idle classrooms</span>
              with a full Robotics, AI Vision, Python &amp; 3D Printing center for Ages 3–16 — attracting neighborhood students with zero operational burden.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <a href="#inquiry" className="icse-btn primary" data-testid="afterschool-hero-cta">
                Partner With OLL <ArrowRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setGateOpen(true)}
                className="icse-btn outline"
                data-testid="afterschool-brochure-btn"
              >
                <Download className="w-4 h-4" /> Download Club Brochure
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
              {[
                { val: 'Ages 3–16', lbl: '3 Learning Stages' },
                { val: '0% Royalty', lbl: 'School-Managed' },
                { val: '14 Tools', lbl: '3D Print + Laser' },
                { val: 'IIT Bombay', lbl: 'Techfest Finale' },
              ].map((s) => (
                <div key={s.lbl} className="bg-white/95 border border-slate-200 rounded-2xl p-3 shadow-sm">
                  <div className="font-black text-[#0A1F44] text-base sm:text-lg leading-tight">{s.val}</div>
                  <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{s.lbl}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: Instant Hero Photo (27KB WebP, fetchPriority="high") + Interactive Club Revenue Estimator */}
          <div className="lg:col-span-6">
            <div className="rounded-[2rem] bg-white border border-slate-200 shadow-[0_28px_70px_rgba(10,31,68,0.12)] overflow-hidden">
              {/* Crisp Top Visual Banner (loads in <40ms, zero heavy PDF render) */}
              <div className="relative h-56 sm:h-64 bg-gradient-to-br from-[#0A1F44] via-[#1E293B] to-[#0F172A] overflow-hidden">
                <img
                  src="/franchise/hero-kid.webp"
                  alt="Students building robots and 3D prototypes at OLL After-School Robo Club"
                  fetchPriority="high"
                  decoding="sync"
                  width="640"
                  height="380"
                  className="w-full h-full object-cover object-center opacity-85"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0A1F44] via-[#0A1F44]/35 to-transparent flex flex-col justify-between p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="bg-amber-400 text-[#0A1F44] text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full">
                      450–600 sq ft Campus Space
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewImage({
                          src: '/school/afterschool/asc_page_6.webp',
                          title: 'Complete RoboLab 3D Architectural Layout',
                          caption: '3D Printing, Laser Cutting, Electronics, Coding PCs & Competition Arena zones.',
                        })
                      }
                      className="inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 backdrop-blur text-white text-[11px] font-bold px-3 py-1 rounded-full border border-white/20 cursor-pointer"
                    >
                      <Maximize2 className="w-3 h-3" /> Lab Blueprint
                    </button>
                  </div>
                  <div className="text-white">
                    <div className="text-[11px] font-bold uppercase tracking-widest text-rose-300">Evening &amp; Weekend Cohorts</div>
                    <div className="text-lg sm:text-xl font-black leading-tight">In-School Robotics, AI &amp; Prototyping Center</div>
                  </div>
                </div>
              </div>

              {/* Interactive Campus Revenue Simulator */}
              <div className="p-6 sm:p-7 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0A1F44]">
                    <Calculator className="w-4 h-4 text-[#DC2626]" /> Live Campus Batch Simulator
                  </div>
                  <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[10px] font-extrabold">
                    <button
                      type="button"
                      onClick={() => { setSimModel('school'); setForm((p) => ({ ...p, model: 'School-Managed Model' })); }}
                      className={`px-2.5 py-1 rounded-full cursor-pointer border-none transition ${simModel === 'school' ? 'bg-[#0A1F44] text-white' : 'bg-transparent text-slate-600'}`}
                    >
                      0% Royalty
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSimModel('oll'); setForm((p) => ({ ...p, model: 'OLL-Managed Model' })); }}
                      className={`px-2.5 py-1 rounded-full cursor-pointer border-none transition ${simModel === 'oll' ? 'bg-[#DC2626] text-white' : 'bg-transparent text-slate-600'}`}
                    >
                      OLL-Managed
                    </button>
                  </div>
                </div>

                <div>
                  <input
                    type="range"
                    min={20}
                    max={200}
                    step={10}
                    value={studentsCount}
                    onChange={(e) => setStudentsCount(Number(e.target.value))}
                    aria-label="Enrolled students per month"
                    className="w-full accent-[#DC2626] cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] text-slate-400 font-semibold mt-1">
                    <span>20 learners (1 weekend cohort)</span>
                    <span>200 learners (Multi-batch hub)</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
                    <div className="text-[11px] font-bold text-slate-500 uppercase">Monthly Fee Pool ({studentsCount} kids)</div>
                    <div className="text-xl sm:text-2xl font-black text-[#0A1F44] mt-0.5">
                      ₹{estMonthlyGross.toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5">
                    <div className="text-[11px] font-bold text-emerald-700 uppercase">
                      {simModel === 'school' ? 'Annual School Pool (0% Royalty)' : 'Est. Annual Club Run-Rate'}
                    </div>
                    <div className="text-xl sm:text-2xl font-black text-emerald-700 mt-0.5">
                      ₹{(estAnnualGross / 100000).toFixed(1)} Lakhs
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Simulated at ₹2,000/mo All-in-One Future Skills fee. Toggle above to sync preferred model with your campus quote request.
                </p>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── 4 STRATEGIC PILLARS STRIP ── */}
      <section className="py-12 bg-white border-y border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            { Icon: DollarSign, title: 'Earn Beyond Bell Hours', desc: 'Monetize existing campus rooms evenings & Saturdays with zero capex waste.', color: '#059669', bg: '#DCFCE7' },
            { Icon: Users, title: 'Neighborhood Funnel', desc: 'Outside learners experience your campus first-hand, lifting new admissions.', color: '#2563EB', bg: '#DBEAFE' },
            { Icon: Cpu, title: '14-Bay Industrial Lab', desc: '3D printers, 0.1 mm laser cutter, Raspberry Pi AI & arena mats installed.', color: '#DC2626', bg: '#FEE2E2' },
            { Icon: Trophy, title: 'Techfest IIT Bombay', desc: 'Direct Olympiad & Zonal competition prep ending on national stages.', color: '#D97706', bg: '#FEF3C7' },
          ].map((p) => (
            <div key={p.title} className="flex items-start gap-3.5 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: p.bg, color: p.color }}>
                <p.Icon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-[#0A1F44] text-sm">{p.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{p.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── 3-STAGE AGE PROGRESSION (3–6, 7–11, 12–16) ── */}
      <section id="age-tracks" className="py-16 sm:py-20 px-4 sm:px-6" style={{ background: '#FAFBFD' }}>
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">Complete K–10 Retention Path</div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              Structured mastery across <span className="icse-script text-[#DC2626] text-4xl sm:text-5xl">Ages 3 to 16</span>
            </h2>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {AGE_BANDS.map((band, idx) => {
              const selected = idx === activeAgeIdx;
              return (
                <div
                  key={band.age}
                  onClick={() => setActiveAgeIdx(idx)}
                  className={`rounded-3xl p-6 sm:p-7 border transition-all cursor-pointer ${
                    selected ? 'bg-white border-[#0A1F44] shadow-xl -translate-y-1' : 'bg-white border-slate-200 shadow-sm hover:shadow-md'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span
                      className="text-xs font-black uppercase tracking-wider px-3 py-1 rounded-full"
                      style={{ background: band.tint, color: band.color }}
                    >
                      {band.age}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">Stage 0{idx + 1}</span>
                  </div>
                  <h3 className="text-xl font-black text-[#0A1F44]">{band.band}</h3>
                  <div className="text-xs font-bold text-slate-500 mt-0.5 mb-5">{band.sub}</div>
                  <ul className="space-y-2.5">
                    {band.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2.5 text-sm text-slate-700 leading-snug">
                        <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: band.color }} />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── INTERACTIVE ROBOLAB EQUIPMENT & INVENTOR KITS ── */}
      <section id="robolab-equipment" className="py-16 sm:py-20 bg-white border-t border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">Industrial-Grade Makerspace</div>
              <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-1">
                Inside the <span className="icse-script text-[#DC2626] text-4xl sm:text-5xl">OLL RoboLab</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() =>
                setPreviewImage({
                  src: '/school/afterschool/asc_page_6.webp',
                  title: 'RoboLab Zone Architecture & Equipment Layout',
                  caption: 'Complete 40-seat RoboLab equipment placement and competition mats.',
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-slate-100 hover:bg-slate-200 text-[#0A1F44] text-xs font-extrabold uppercase tracking-wider border-none cursor-pointer self-start"
            >
              <Maximize2 className="w-3.5 h-3.5" /> View Full Lab Layout Sheet
            </button>
          </div>

          <div className="flex flex-wrap gap-2 mb-7">
            {EQUIPMENT_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveEquipTab(tab.id)}
                className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer border ${
                  activeEquipTab === tab.id
                    ? 'bg-[#0A1F44] text-white border-[#0A1F44]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredEquipment.map((eq) => (
              <div key={eq.name} className="rounded-2xl bg-slate-50 border border-slate-200 p-5 hover:border-[#0A1F44]/40 transition">
                <div className="font-bold text-[#0A1F44] text-base">{eq.name}</div>
                <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">{eq.desc}</p>
              </div>
            ))}
          </div>

          {/* 6 Flagship Inventor Kits Strip */}
          <div className="mt-10 rounded-3xl bg-[#0A1F44] text-white p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-amber-300">Hands-On Student Builds</div>
                <h3 className="text-xl sm:text-2xl font-black mt-1">6 Flagship Inventor Kits Included</h3>
              </div>
              <button type="button" onClick={() => setGateOpen(true)} className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }}>
                <Download className="w-3.5 h-3.5" /> Full BOM &amp; Syllabus
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {INVENTOR_KITS.map((kit) => (
                <div key={kit.name} className="rounded-2xl bg-white/10 border border-white/15 p-3.5 text-center">
                  <div className="font-bold text-sm text-white">{kit.name}</div>
                  <div className="text-[11px] text-slate-300 mt-1">{kit.tag}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Click-to-Zoom RoboLab Architectural & Program Gallery */}
          <div className="mt-10" data-testid="afterschool-brochure-gallery">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#0A1F44]">
                Official RoboLab Layouts &amp; Model Sheets (Tap to Zoom)
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {ROBOLAB_GALLERY.map((sheet) => (
                <button
                  key={sheet.src}
                  type="button"
                  onClick={() => setPreviewImage({ src: sheet.src, title: sheet.title, caption: `After-School Robo Club · ${sheet.tag}` })}
                  className="group rounded-2xl bg-slate-50 border border-slate-200 overflow-hidden hover:shadow-lg hover:-translate-y-1 transition-all text-left cursor-pointer p-0"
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

      {/* ── TRANSPARENT PRICING & 2 PARTNERSHIP MODELS ── */}
      <section id="models-pricing" className="py-16 sm:py-20 px-4 sm:px-6" style={{ background: '#FAFBFD' }}>
        <div className="max-w-7xl mx-auto space-y-14">
          {/* 2 School Models */}
          <div>
            <div className="max-w-3xl mx-auto text-center mb-10">
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">2 Flexible Campus Models</div>
              <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
                Choose how your school <span className="icse-script text-[#DC2626] text-4xl sm:text-5xl">runs &amp; earns</span>
              </h2>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <div className="rounded-3xl bg-white border-2 border-[#0A1F44] p-7 shadow-lg flex flex-col justify-between">
                <div>
                  <span className="inline-block bg-slate-100 text-[#0A1F44] text-[11px] font-black uppercase tracking-widest px-3 py-1 rounded-full">
                    Option 01 · Zero Royalty
                  </span>
                  <h3 className="text-2xl font-black text-[#0A1F44] mt-3">School-Managed Robo Club</h3>
                  <p className="text-sm text-slate-600 mt-2">
                    Your school retains full student enrollment fees with zero revenue sharing.
                  </p>
                  <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-[#0A1F44] mt-0.5 flex-shrink-0" /> Complete RoboLab hardware setup, furniture branding &amp; curriculum</li>
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-[#0A1F44] mt-0.5 flex-shrink-0" /> OLL sources, screens &amp; trains your in-house club facilitator</li>
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-[#0A1F44] mt-0.5 flex-shrink-0" /> Parent marketing toolkit, LMS access &amp; competition calendar included</li>
                  </ul>
                </div>
                <a href="#inquiry" className="icse-btn outline mt-6 justify-center">Request School-Managed Quote</a>
              </div>

              <div className="rounded-3xl bg-[#0A1F44] text-white p-7 shadow-xl flex flex-col justify-between">
                <div>
                  <span className="inline-block bg-[#DC2626] text-white text-[11px] font-black uppercase tracking-widest px-3 py-1 rounded-full">
                    Option 02 · Turnkey Operations
                  </span>
                  <h3 className="text-2xl font-black mt-3">OLL-Managed Revenue Share</h3>
                  <p className="text-sm text-slate-300 mt-2">
                    You provide the room after school hours; OLL handles staffing, marketing &amp; teaching end-to-end.
                  </p>
                  <ul className="mt-5 space-y-2.5 text-sm text-slate-100">
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" /> Certified OLL Robotics &amp; AI educator deployed on campus</li>
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" /> Automated admissions marketing for internal &amp; neighborhood kids</li>
                    <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" /> Transparent per-student revenue share credited monthly to school</li>
                  </ul>
                </div>
                <a href="#inquiry" className="icse-btn primary mt-6 justify-center">Request OLL-Managed Proposal</a>
              </div>
            </div>
          </div>

          {/* 4 Fee Formats + 8 Specialised Courses */}
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-9 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div>
                <h3 className="text-2xl font-black text-[#0A1F44]">Parent Enrollment Formats &amp; Specialised Tracks</h3>
                <p className="text-sm text-slate-600 mt-1">Year-round revenue streams running across weekly batches, summer camps, workshops &amp; birthdays.</p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              {[
                { name: 'All-in-One Future Skills', price: '₹2,000/mo', sub: 'Annual club membership · All bays' },
                { name: 'AI Mastery Track', price: '₹1,000/mo', sub: 'Focused AI & coding cohort' },
                { name: '5-Day Seasonal Camps', price: '₹1,999', sub: 'Summer, Diwali & Winter intensives' },
                { name: 'Robotics Birthday Party', price: '₹8,000', sub: 'Weekend themed build & showcase' },
              ].map((f) => (
                <div key={f.name} className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-xs font-bold text-slate-500">{f.name}</div>
                  <div className="text-2xl font-black text-[#DC2626] mt-1">{f.price}</div>
                  <div className="text-xs text-slate-600 mt-1">{f.sub}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {SPECIALISED_COURSES.map((c) => (
                <div key={c.name} className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-col justify-between">
                  <div>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0A1F44]">{c.tag}</span>
                    <div className="font-bold text-xs sm:text-sm text-[#0A1F44] mt-0.5">{c.name}</div>
                  </div>
                  <div className="text-[11px] font-bold text-slate-500 mt-2 flex justify-between">
                    <span>{c.duration}</span>
                    <span className="text-[#DC2626]">{c.fee}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── CAMPUS INQUIRY FORM ── */}
      <section id="inquiry" className="py-16 sm:py-20 bg-[#0A1F44] px-4 sm:px-6 text-white">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
            <span className="inline-flex items-center gap-1.5 bg-red-500/20 text-rose-200 px-3.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
              <Sparkles className="w-3.5 h-3.5" /> Start Your Campus Center
            </span>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-white">
              Launch an <span className="icse-script text-amber-300 text-4xl sm:text-5xl">After-School Robo Club</span>
            </h2>
            <p className="text-slate-300 mt-2 text-sm sm:text-base">
              Receive the RoboLab architectural layout, equipment quote, and revenue-share term sheet within 24 hours.
            </p>
          </div>

          <div className="bg-white text-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            {submitted ? (
              <div className="text-center py-8 space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                <h3 className="text-xl font-black text-[#0A1F44]">Inquiry Received!</h3>
                <p className="text-sm text-slate-600">Our After-School Club Director will connect with you shortly.</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4" data-testid="afterschool-inquiry-form">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">School Name *</label>
                    <input type="text" name="school_name" required value={form.school_name} onChange={handleChange} placeholder="e.g. Ryan International School"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Principal / Coordinator Name</label>
                    <input type="text" name="contact_name" value={form.contact_name} onChange={handleChange} placeholder="Full Name"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                </div>
                <div className="grid sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Phone / WhatsApp *</label>
                    <input type="tel" name="phone" required value={form.phone} onChange={handleChange} placeholder="10-digit number"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Official Email</label>
                    <input type="email" name="email" value={form.email} onChange={handleChange} placeholder="info@school.edu"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">City</label>
                    <input type="text" name="city" value={form.city} onChange={handleChange} placeholder="e.g. Mumbai"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Preferred Operating Model</label>
                  <select name="model" value={form.model} onChange={handleChange}
                    className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500">
                    <option value="School-Managed Model">Option 01: School-Managed (Zero Royalty)</option>
                    <option value="OLL-Managed Model">Option 02: OLL-Managed (Turnkey Revenue Share)</option>
                    <option value="Both Models Evaluation">Evaluate Both Models</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Notes / Room Details</label>
                  <textarea name="message" rows={2} value={form.message} onChange={handleChange} placeholder="Expected batch size, room dimensions, launch timeline..."
                    className="w-full text-sm px-4 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                </div>
                <button type="submit" disabled={submitting}
                  className="w-full bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white py-3.5 rounded-xl font-bold text-sm shadow-lg shadow-red-500/25 transition disabled:opacity-50 cursor-pointer border-none">
                  {submitting ? 'Submitting Inquiry...' : 'Submit Club Setup Request →'}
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
        faqs={AFTERSCHOOL_FAQS}
        title="After-School Robo Club FAQs"
        subtitle="Answers about revenue models, RoboLab equipment, outside-student enrollment, and trainer support."
        testid="afterschool-faq"
      />
      <SchoolRelatedPrograms current="after-school-club" theme="light" testid="afterschool-related-programs" />
      <Footer />

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPreviewImage(null)}
          data-testid="afterschool-image-lightbox"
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
              <span className="text-xs text-slate-500 font-semibold">Official OLL After-School Robo Club Specifications &amp; Layout Blueprint</span>
              <button
                type="button"
                onClick={() => { setPreviewImage(null); setGateOpen(true); }}
                className="inline-flex items-center gap-2 bg-[#DC2626] hover:bg-[#B91C1C] text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all border-none cursor-pointer"
              >
                <Download size={14} /> Download Club Brochure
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
        title="After-School Robo Club Brochure"
        offering="After-School Robo Club (Ages 3-16)"
        program="After-School Robo Club"
        source="after-school-robo-club-gate"
        testid="afterschool-curriculum-gate"
      />

      <div className="icse-mobile-cta" data-testid="afterschool-mobile-cta">
        <button type="button" onClick={() => setGateOpen(true)} className="icse-btn outline" data-testid="afterschool-mobile-cta-brochure">
          <Download className="w-3.5 h-3.5" /> Brochure
        </button>
        <a href="#inquiry" className="icse-btn primary" data-testid="afterschool-mobile-cta-demo">
          Setup Club <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
