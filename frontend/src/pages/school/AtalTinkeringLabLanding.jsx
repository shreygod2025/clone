/**
 * OLL Atal Tinkering Lab (ATL) Servicing & Curriculum Programme (Grades 6–12)
 * Canonical: /school/atal-tinkering-lab-atl-servicing-curriculum-and-support
 *
 * Built from the OLL Atal Lab Curriculum Brochure (20 slides):
 *   - 7-Year Progressive Curriculum (Grades 6–12 · 24 sessions/grade · 80 min · 168 total sessions)
 *   - 11-Pillar Complete ATL Support Services (Recruitment, Training, STEM.org, Techfest, Monitoring, LMS, Exhibitions, Workshops, Marketing, Interior, Inventory)
 *   - AIM ATL Levels I/II/III & NCERT/CBSE Curriculum Integration
 *   - 9-Strand Session Distribution (168 sessions) + Delivery & Safety Protocols
 *   - Interactive Grade 6–12 Term 1 & Term 2 Syllabus Explorer
 *   - 14 Tinkering Club Enrichment Activities + Annual AIM Calendar + 100-Mark Assessment Rubric
 *   - School Inquiry Form + LMS + Teacher Empowerment + Trust + FAQ + Related Programs
 */
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import {
  ArrowRight, Award, BookOpen, Calendar, CheckCircle2, ClipboardCheck, Cpu,
  GraduationCap, HeadphonesIcon, Layers, LayoutGrid, MapPin, Megaphone,
  Monitor, Package, Paintbrush, Play, Rocket, School, ShieldCheck, Sparkles,
  Trophy, UserCheck, Users, Wrench, Zap, Clock, Compass, Target, Maximize2, X
} from 'lucide-react';

import Footer from '../../components/Footer';
import LMSSection from '../../components/school/LMSSection';
import SchoolBreadcrumbs from '../../components/school/SchoolBreadcrumbs';
import SchoolRelatedPrograms from '../../components/school/SchoolRelatedPrograms';
import SchoolFaqSection from '../../components/school/SchoolFaqSection';
import useSchoolPageSeo from '../../components/school/useSchoolPageSeo';
import { SchoolTeacherEmpowerment, SchoolProofSections, SchoolGrowthPath, SchoolDemoCta } from '../../components/school/SchoolLandingSharedTail';
import { submitSchoolInquiry } from '../../utils/schoolInquiry';

const OLL_LOGO_COLOR =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const ATL_TRACKS = [
  {
    id: 'Existing ATL Needs Servicing & Curriculum',
    badge: 'Most Popular · Under-Utilized ATL Revival',
    title: 'Revive an Existing ATL into an Active Hub',
    points: ['Audit existing P1–P4 tools & replenish missing/damaged items', 'Deploy 7-year 168-session Grades 6–12 timetable immediately', 'Teacher training, quarterly RM audits & IIT Bombay competition prep'],
    color: '#DC2626',
  },
  {
    id: 'New ATL Setup + Annual Support',
    badge: 'NITI Aayog Compliant · Turnkey Build',
    title: 'Complete New ATL Setup + Branding',
    points: ['End-to-end 60-student equipment packages (P1–P4) & safety SOPs', 'Custom ATL interior design, signage, pegboards & showcase stations', 'STEM.org lab accreditation + parent exhibition launch'],
    color: '#2563EB',
  },
  {
    id: 'Need ATL Teacher Recruitment & Training',
    badge: '6-Month Replacement Guarantee',
    title: 'Educator Hiring, Upskilling & LMS',
    points: ['OLL recruits, vets & trains your dedicated ATL innovation mentor', '6-month complimentary educator replacement protection', '24×7 academic support + automated student progress dashboards'],
    color: '#059669',
  },
];

const CANONICAL_PATH = '/school/atal-tinkering-lab-atl-servicing-curriculum-and-support';
const OG_IMAGE = 'https://oll.co/school/afterschool/asc_page_6.webp';

const HERO_SLIDES = [
  {
    badge: 'Grades 6–12 · Academic Year 2026–27',
    tag: 'AIM ATL Levels I, II & III',
    title: '7-Year Progressive ATL Journey',
    subtitle: '24 Structured 80-Min Sessions per Grade · 168 Total Sessions',
    src: '/school/afterschool/asc_page_6.webp',
    highlight: 'Turnkey ATL Servicing',
    edition: 'NCERT & CBSE Mapped',
  },
  {
    badge: '11-Pillar Lab Support',
    tag: 'Operations, Training & Inventory',
    title: 'Zero Operational Burden on School',
    subtitle: 'Recruitment, 6-Month Replacement, Quarterly Visits & Inventory Management',
    src: '/school/composite/csl_page_8.webp',
    highlight: '60-Student Capacity',
    edition: 'Packages P1–P4',
  },
  {
    badge: 'Showcases & Techfest IIT Bombay',
    tag: 'Competitions & Exhibitions',
    title: 'Zonals & National Finale Gateway',
    subtitle: 'Humanoid Robot & Robo Dog Exhibitions, ATL Marathon & Tinkerpreneur',
    src: '/school/certificate.png',
    highlight: 'STEM.org Accredited',
    edition: 'Hardcopy Certificates',
  },
];

const ATL_SUPPORT_PILLARS = [
  {
    title: '1. Recruitment Support',
    badge: '6-Month Replacement',
    desc: 'End-to-end hiring support: OLL sources candidates, conducts 1st-round HR & technical interviews, and guarantees 6-month replacement.',
    Icon: UserCheck,
    color: '#DC2626',
  },
  {
    title: '2. Teacher Training & 24×7 Support',
    badge: 'STEM.org Certified',
    desc: 'In-depth offline workshops, online refresher courses, weekly academic workshops, and dedicated 24×7 live WhatsApp doubt solving.',
    Icon: GraduationCap,
    color: '#2563EB',
  },
  {
    title: '3. Assessment & Certification',
    badge: 'Hardcopy STEM.org',
    desc: 'Structured 100-mark rubric evaluations, engineering journals, digital portfolios, and hardcopy STEM.org certificates.',
    Icon: Award,
    color: '#D97706',
  },
  {
    title: '4. National Competitions',
    badge: 'IIT Bombay Techfest',
    desc: 'Inter-house Robo Sumo & Robo Race prep plus guaranteed entry till Zonals (Sumo/Race) & Finals (Innovation Challenge) at IIT Bombay.',
    Icon: Trophy,
    color: '#059669',
  },
  {
    title: '5. Quarterly Monitoring & Reports',
    badge: 'RM Visits + Audits',
    desc: 'Quarterly offline Relationship Manager visits, monthly progress reports, teacher audits, syllabus completion tracking & media gallery.',
    Icon: ClipboardCheck,
    color: '#7C3AED',
  },
  {
    title: '6. Dedicated LMS Access',
    badge: '3-Role Portal',
    desc: 'Individual logins for students, teachers, and school administrators with lesson slides, guides, attendance & analytics.',
    Icon: Monitor,
    color: '#0284C7',
  },
  {
    title: '7. Grand School Exhibitions',
    badge: 'Humanoid & Robo Dog',
    desc: 'Full exhibition planning with OLL showcase robots (Humanoid Robot & Robo Dog), OLL jury, project gifts, certificates & video coverage.',
    Icon: Sparkles,
    color: '#DB2777',
  },
  {
    title: '8. Enrichment Workshops',
    badge: 'Students + AI for Teachers',
    desc: 'Hands-on workshops for Grades 1–2 (3D pen & drone flying), Grades 3–5 (Aeromodelling) & Supercharge AI for Educators.',
    Icon: Zap,
    color: '#EA580C',
  },
  {
    title: '9. School Marketing Support',
    badge: 'Master Video + Reels',
    desc: '1 master lab showcase video, 1 edited reel every quarter, social creatives, and PR articles/blogs to highlight your ATL.',
    Icon: Megaphone,
    color: '#0D9488',
  },
  {
    title: '10. Lab Interior & Arenas',
    badge: 'Acrylic Signage + 3 Arenas',
    desc: 'Includes 1× 3D acrylic gate signage, 10× ceiling danglers, and 3× competition arenas (Robo Sumo, Robo Race & Robo Soccer).',
    Icon: Paintbrush,
    color: '#4F46E5',
  },
  {
    title: '11. ATL Curriculum & Inventory',
    badge: 'Packages P1–P4',
    desc: 'Grades 6–12 syllabus mapped to AIM Equipment List (60 students) with quarterly inventory audits & re-procurement support.',
    Icon: Package,
    color: '#1E3A8A',
  },
];

const CURRICULUM_STRANDS = [
  { strand: 'Electronics & Circuits', sessions: 24, color: '#2563EB' },
  { strand: 'Coding & Physical Computing', sessions: 20, color: '#7C3AED' },
  { strand: 'Science & Math Integration', sessions: 20, color: '#059669' },
  { strand: 'STEM Kits & Applied Builds', sessions: 20, color: '#D97706' },
  { strand: 'Design Thinking & Innovation', sessions: 20, color: '#DC2626' },
  { strand: 'Mechanics & Mechanisms', sessions: 18, color: '#0284C7' },
  { strand: 'IoT & Cloud Systems', sessions: 16, color: '#0D9488' },
  { strand: '3D Design & Printing', sessions: 16, color: '#EA580C' },
  { strand: 'Lab Safety & Tool Protocols', sessions: 14, color: '#475569' },
];

const GRADE_ROADMAP = [
  {
    grade: 'Grade 6',
    theme: 'Explore & Tinker',
    focus: 'Foundations of Tinkering',
    color: '#0284C7',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Improve Our Classroom',
    term1: ['ATL Orientation & Lab Safety Protocols', 'Cardboard Robotics & Mechanical Linkages', 'Paper Circuits, LEDs & Coin-Cell Switches', 'Breadboard Basics & Digital Multimeter Usage'],
    term2: ['BugBot Vibration & Motion Builds', 'Tinkercad 3D Design & First 3D Print', 'Block-Coding Arduino Fundamentals', 'Design Thinking Capstone: Improve Our Classroom'],
  },
  {
    grade: 'Grade 7',
    theme: 'Build & Create',
    focus: 'Circuits, Sensors & First Code',
    color: '#059669',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Design for the Elderly OR Water Conservation',
    term1: ['Ohm’s Law, LDR Street Light & 555 Timer', 'Piezo Buzzers & Sound Alert Circuits', 'Hydraulic Lift & Gears / Pulleys Mechanics', 'Tinkercad Rocket Modeling & Structural Testing'],
    term2: ['Arduino IDE Setup & First C++ Sketches', 'IR & Color Sensor Calibration', 'Heat Transfer & BugBot 2.0 Upgrades', 'Teach-a-Machine AI & Empathy Capstone'],
  },
  {
    grade: 'Grade 8',
    theme: 'Code & Automate',
    focus: 'Physical Computing & Robotics',
    color: '#DC2626',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Smart Agriculture / Water-Saving System & ATL Marathon',
    term1: ['Soldering Safety, Relays & L293D Drivers', '2WD Obstacle-Avoiding & Line-Follower Bots', 'Bluetooth Smartphone Controlled Rover', 'Servo Robotic Arm & Multi-Axis Motion'],
    term2: ['Weather, Smoke & Gas Safety Sensors', 'Laser Tripwire Security Alarm', 'Heart-Rate Monitor & RFID Attendance System', 'ATL Marathon Ideation & Smart Agri Prototype'],
  },
  {
    grade: 'Grade 9',
    theme: 'Integrate & Solve',
    focus: 'IoT, Woodworking & Advanced 3D',
    color: '#7C3AED',
    sessions: '24 Sessions · 80 Min Each',
    project: 'SDG-Aligned IoT Solution for a Community Problem',
    term1: ['Power Tools Safety & Precision Woodworking', 'Photogate Gravity Measurement & Oscilloscope PWM', 'NodeMCU Wi-Fi & Live Cloud Dashboards', 'Smart Plant Moisture Alerts & Automation'],
    term2: ['Parametric 3D CAD Design & Tolerances', 'AI Project Cycle & Machine Learning Basics', 'Business Model Canvas & Costing', 'UN SDG-Aligned Community IoT Capstone'],
  },
  {
    grade: 'Grade 10',
    theme: 'Design & Engineer',
    focus: 'Applied STEM, IoT & STEM Kits',
    color: '#D97706',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Tinkerpreneur-Style Product & Pitch Day',
    term1: ['Arduino Voltmeter, Power & Energy Auditing', 'Stepper Motors, Laser Optics & Color Sorter', 'Ultrasonic Radar & GSM SMS Alert System', 'GPS Tracker & Raspberry Pi Linux GPIO Logging'],
    term2: ['Voice / NLP Interfaces & Smart Controls', 'Drone Assembly, Calibration & Flight Dynamics', 'Agri-Tech & Water Testing STEM Kits', 'MVP Prototyping & Tinkerpreneur Pitch Day'],
  },
  {
    grade: 'Grade 11',
    theme: 'Innovate with AI & IoT',
    focus: 'Experimental Physics & Engineering',
    color: '#0D9488',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Scientific Research Project, Paper & Poster',
    term1: ['Git Version Control & Sensor Calibration', 'Kinematics, SHM & Newton’s Cooling Lab Sensors', 'Python Hardware Data Acquisition & Plotting', 'PID Control Loops & Stepper Plotter Build'],
    term2: ['RF, Bluetooth & Wi-Fi Telemetry Systems', 'Autonomous Drone Dynamics & Biomedical ECG', 'Design for Manufacturing (DFM) & Tolerance', 'Patent Prior-Art Search, Research Paper & Poster'],
  },
  {
    grade: 'Grade 12',
    theme: 'Prototype & Entrepreneur',
    focus: 'Capstone R&D & Venture Launch',
    color: '#1E3A8A',
    sessions: '24 Sessions · 80 Min Each',
    project: 'Commercial-Ready ATL Startup / Patent Prototype',
    term1: ['Problem Discovery & Industry Mentor Scoping', 'Full-Stack Hardware + Edge AI System Design', 'PCB Layout, Enclosure Fabrication & QA Testing', 'Field Trials & User Validation Metrics'],
    term2: ['Intellectual Property & Patent Documentation', 'Unit Economics, Go-To-Market & Startup Deck', 'National AIM / IIT Bombay Showcase Prep', 'Grand Exhibition & School Incubation Handoff'],
  },
];

const ENRICHMENT_ACTIVITIES = [
  'E-Textile Light-Up Badge',
  'DIY Paper Foldscope Microscope',
  'Capacitive Touch Piano',
  'TV Remote Controlled Robot',
  'Regulated DC Power Supply',
  'Wearable Step Counter',
  'Gas-Sensor Safety Lab',
  'Automobile Gearbox Teardown',
  'Hydraulic & Aerospace Models',
  'Bare-Chip Microcontroller Programming',
  'Mega Tinkering Day Build',
  'Smart Classroom Energy Monitor',
  'Solar Mobile Charger Station',
  'AIM ATL Community Day Demo',
];

const AIM_CALENDAR = [
  { period: 'Apr – Jun', milestone: 'ATL Kickoff, Safety Onboarding & Tinkerpreneur Bootcamps' },
  { period: 'Jul – Aug', milestone: 'Mega Tinkering Day & Term 1 Mid-Project Evaluations' },
  { period: 'Sep – Oct', milestone: 'ATL Marathon Ideation, Inter-House Robo Sumo & Robo Race' },
  { period: 'Nov – Dec', milestone: 'IIT Bombay Techfest Zonals/Finals & Community Day Showcase' },
  { period: 'Jan – Feb', milestone: 'Annual School ATL Exhibition, Jury Grading & Demo Day' },
];

const RUBRIC = [
  { criterion: 'Engineering Journal & Design Process', marks: 25, color: '#2563EB' },
  { criterion: 'Technical Execution & Circuit/Code Skill', marks: 25, color: '#DC2626' },
  { criterion: 'Creativity & Problem Solving', marks: 20, color: '#059669' },
  { criterion: 'Team Collaboration & Safety', marks: 15, color: '#D97706' },
  { criterion: 'Demo & Communication Clarity', marks: 15, color: '#7C3AED' },
];

const FAQS = [
  {
    q: 'What does OLL’s Atal Tinkering Lab (ATL) Servicing & Curriculum program cover?',
    a: 'It provides complete end-to-end management for your school’s ATL across Grades 6 to 12: a 7-year progressive curriculum (168 sessions), teacher recruitment with a 6-month replacement guarantee, offline & 24×7 WhatsApp training, quarterly inventory audits, LMS access, lab interiors, exhibitions, and IIT Bombay Techfest preparation.',
  },
  {
    q: 'Is the curriculum aligned with NITI Aayog’s AIM ATL guidelines and NCERT/CBSE?',
    a: 'Yes. It maps directly to AIM ATL Levels I (14 sessions), II (13 sessions), and III (17 sessions), as well as AIM Equipment Packages P1–P4 for 60 students, plus NCERT Curiosity, Ganita Prakash, Kaushal Bodh, Science/Maths, Physics/Biology, and CBSE AI (417/843), CS (083) & IT (402).',
  },
  {
    q: 'How are sessions structured and how many students fit in a batch?',
    a: 'Each grade receives 24 structured 80-minute hands-on sessions per year (12 in Term 1, 12 in Term 2). Batches accommodate up to 60 students (15 teams of 4 or 30 Arduino pairs) with 2 recommended facilitators.',
  },
  {
    q: 'What happens if our existing ATL teacher leaves or lacks robotics expertise?',
    a: 'OLL handles 1st-round HR and technical interviews to recruit qualified ATL educators with a 6-month replacement guarantee, and delivers intensive offline onboarding plus weekly workshops and 24×7 WhatsApp support.',
  },
  {
    q: 'Does OLL help revive an existing inactive or under-utilized ATL lab?',
    a: 'Yes! Whether your school has a newly sanctioned ATL or an existing lab that needs equipment audits, spare re-procurement, interior signage, competition arenas, and structured lesson plans, OLL reactivates it within weeks.',
  },
  {
    q: 'What interior branding and exhibition support is included?',
    a: 'OLL provides 1× 3D acrylic gate signage, 10× ceiling danglers, and 3× competition arenas (Robo Sumo, Robo Race, Robo Soccer), plus annual exhibitions featuring Humanoid Robot & Robo Dog showcases, jury evaluation, and video coverage.',
  },
];

export default function AtalTinkeringLabLanding() {
  const navigate = useNavigate();
  const [heroIdx, setHeroIdx] = useState(0);
  const [selectedGradeIdx, setSelectedGradeIdx] = useState(0);
  const [form, setForm] = useState({
    school_name: '',
    contact_name: '',
    phone: '',
    email: '',
    city: '',
    atl_status: 'Existing ATL Needs Servicing & Curriculum',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);

  useSchoolPageSeo({
    idPrefix: 'atal-tinkering-lab',
    canonicalPath: CANONICAL_PATH,
    title: 'Atal Tinkering Lab (ATL) Servicing & Curriculum · Grades 6–12 | OLL',
    description:
      'Complete Atal Tinkering Lab (ATL) servicing, 7-year Grades 6–12 curriculum (168 sessions), teacher hiring, inventory audits, STEM.org certification & IIT Bombay Techfest prep.',
    keywords:
      'Atal Tinkering Lab servicing, ATL curriculum Grades 6 to 12, ATL lab management India, AIM ATL Level 1 2 3 curriculum, ATL teacher recruitment training, ATL inventory management, OLL ATL support, NITI Aayog ATL partner',
    ogTitle: 'Atal Tinkering Lab (ATL) Servicing & 7-Year Curriculum | OLL',
    ogDescription:
      'Turnkey ATL management: 11-pillar school support, 168 structured sessions (Grades 6–12), 6-month teacher replacement guarantee, lab interiors & IIT Bombay Techfest.',
    ogImage: OG_IMAGE,
    ogImageAlt: 'Atal Tinkering Lab Robotics & AI Setup and Servicing by OLL',
    serviceSchema: {
      name: 'Atal Tinkering Lab (ATL) Servicing & Curriculum Programme',
      serviceType: 'ATL Management, Curriculum & Educator Support',
      description:
        '11-pillar turnkey servicing and 7-year STEM/Robotics/AI/IoT curriculum for school Atal Tinkering Labs across Grades 6–12.',
    },
    courseSchema: {
      name: 'Atal Tinkering Lab (ATL) 7-Year Progressive Curriculum (Grades 6–12)',
      description:
        '168 hands-on sessions across 9 strands mapped to AIM ATL Levels I–III, NCERT, and CBSE Skill subjects.',
      educationalLevel: 'Grades 6 to 12',
      teaches: ['Electronics', 'Coding', 'IoT', '3D Printing', 'Mechanics', 'Design Thinking', 'AI & Robotics'],
    },
    faqs: FAQS,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const id = setInterval(() => setHeroIdx((i) => (i + 1) % HERO_SLIDES.length), 4500);
    return () => clearInterval(id);
  }, []);

  const activeSlide = HERO_SLIDES[heroIdx];
  const activeGrade = GRADE_ROADMAP[selectedGradeIdx];

  const handleChange = (e) => setForm((p) => ({ ...p, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await submitSchoolInquiry({
        schoolName: form.school_name,
        contactName: form.contact_name || 'Principal / ATL Coordinator',
        email: form.email,
        phone: form.phone,
        city: form.city,
        board: 'CBSE / ATL',
        offerings: ['Atal Tinkering Lab (ATL) Servicing & Curriculum'],
        programs: ['ATL Curriculum & Complete School Support (Grades 6-12)'],
        source: 'atal-tinkering-lab-landing',
        notes: `ATL Status: ${form.atl_status}. City: ${form.city || 'N/A'}. Message: ${form.message || 'None'}`,
      });
      setSubmitted(true);
      toast.success('ATL audit & proposal request received! Our ATL Specialist will contact you within 24 hours.');
    } catch (err) {
      toast.error(err.message || 'Unable to submit request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen relative icse-page"
      style={{ background: '#FAFBFD', color: '#0F1E33', fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif" }}
      data-testid="atl-landing"
    >
      <Toaster position="top-right" richColors />

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@200;300;400;500;600;700;800;900&family=Caveat:wght@400;700&display=swap');
        @font-face {
          font-family: 'Zing Rust';
          src: url('https://customer-assets-v7afamib.emergentagent.net/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/kfh1elso_zing.rust-demo-base.otf') format('opentype');
          font-weight: 400; font-style: normal; font-display: swap;
        }
        .icse-hero-h { font-family: 'Zing Rust', 'Anton', sans-serif; font-weight: 400; letter-spacing: 0.01em; line-height: 0.96; text-transform: uppercase; }
        .rb-h2 { font-family: 'Proxima Nova', 'Montserrat', system-ui, sans-serif; font-weight: 300; letter-spacing: -0.015em; line-height: 1.06; }
        .icse-script { font-family: 'Caveat', cursive; font-weight: 700; letter-spacing: 0; text-transform: none; }
        .icse-nav-pill { max-width: 1220px; margin: 0 auto; background: rgba(255,255,255,0.98); backdrop-filter: saturate(180%) blur(14px); border: 1px solid rgba(10,31,68,0.08); box-shadow: 0 20px 44px rgba(10,31,68,0.12); border-radius: 999px; display:flex; align-items:center; justify-content: space-between; padding: 8px 14px 8px 18px; }
        .icse-btn { display:inline-flex; align-items:center; gap:8px; padding:14px 26px; border-radius:999px; font-weight:700; font-size:0.82rem; letter-spacing:0.05em; text-transform:uppercase; transition:transform .2s ease, box-shadow .2s ease, background .2s ease; cursor:pointer; text-decoration:none; border:none; }
        .icse-btn.primary { background:#DC2626; color:#fff; box-shadow:0 14px 28px rgba(220,38,38,0.28); }
        .icse-btn.primary:hover { background:#B91C1C; transform:translateY(-1px); }
        .icse-btn.outline { background:#fff; color:#0A1F44; border:1.5px solid #0A1F44; }
        .icse-btn.outline:hover { background:#0A1F44; color:#fff; }
        .icse-mobile-cta {
          position: fixed; left: 0; right: 0; bottom: 0; z-index: 60;
          padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0));
          display: none; gap: 8px;
          background: rgba(255,255,255,0.96); backdrop-filter: saturate(180%) blur(14px);
          border-top: 1px solid rgba(10,31,68,0.08); box-shadow: 0 -12px 32px rgba(10,31,68,0.10);
        }
        .icse-mobile-cta .icse-btn { flex: 1; justify-content: center; padding: 12px 14px !important; font-size: 0.75rem !important; }
        @media (max-width: 640px) {
          .icse-nav-pill { padding: 6px 10px 6px 12px; }
          .icse-nav-pill img { height: 34px !important; }
          .icse-page { padding-bottom: 84px; }
          .icse-btn { padding: 12px 18px !important; font-size: 0.78rem !important; }
          .icse-btn.primary, .icse-btn.outline { min-height: 46px; }
          .icse-mobile-cta { display: flex; }
        }
        @keyframes floatY { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
        .icse-anim-float { animation: floatY 6s ease-in-out infinite; }
      `}</style>

      {/* ── Sticky Nav ── */}
      <nav className="fixed top-3 left-0 right-0 z-50 px-3 hidden sm:block" data-testid="atl-nav">
        <div className="icse-nav-pill">
          <a href="/" className="flex items-center gap-3">
            <img src={OLL_LOGO_COLOR} alt="OLL — Official Atal Tinkering Lab Partner" className="h-9 sm:h-10 w-auto" />
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-widest text-[#0A1F44] border-l border-slate-200 pl-3 leading-tight">
              Atal Tinkering Lab (ATL)<br />Servicing &amp; Curriculum · Gr 6–12
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#support-pillars" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              11-Pillar Support
            </a>
            <a href="#atl-curriculum" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Grades 6–12 Syllabus
            </a>
            <a href="#atl-inquiry" className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }} data-testid="atl-nav-cta">
              Book ATL Audit <ArrowRight className="w-3.5 h-3.5" />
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
            { label: 'Atal Tinkering Lab (ATL) Servicing' },
          ]}
          schemaId="atl-breadcrumbs-schema"
          testid="atl-breadcrumbs"
        />
      </div>

      {/* ── OPEN EDITORIAL HERO SECTION (Zing Rust + Ambient Orbs + Live ATL Slide Preview) ── */}
      <header className="relative overflow-hidden pt-4 pb-16 sm:pt-8 sm:pb-20 px-4 sm:px-6" data-testid="atl-hero">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-[440px] h-[440px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #DC2626 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-14 -right-24 w-[440px] h-[440px] rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #0284C7 0%, transparent 70%)' }}
        />
        <div className="max-w-7xl mx-auto relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Hero Left */}
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full bg-sky-50 border border-sky-200 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#0284C7]">
              <ShieldCheck className="w-4 h-4 text-[#DC2626]" /> AIM ATL Levels I, II &amp; III · NCERT &amp; CBSE Mapped
            </div>

            <h1 className="icse-hero-h text-[#0A1F44]" style={{ fontSize: 'clamp(2.4rem, 5.8vw, 4.3rem)' }}>
              Atal Tinkering Lab
              <span className="block text-[#DC2626]">Servicing &amp; Curriculum</span>
            </h1>

            <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-xl">
              <span className="icse-script text-2xl sm:text-3xl text-[#0A1F44] mr-1.5">Centres of Innovation</span>
              — turn your school’s ATL into an active <strong className="text-[#0A1F44]">Grades 6–12</strong> makerspace with 168 structured sessions, educator hiring (6-month replacement guarantee), quarterly RM audits &amp; IIT Bombay Techfest prep.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a href="#atl-inquiry" className="icse-btn primary" data-testid="atl-hero-cta">
                Request Free ATL Audit <ArrowRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => navigate('/school?product=atal-tinkering-lab&source=atl-landing')}
                className="icse-btn outline"
                data-testid="atl-hero-demo"
              >
                Schedule Walkthrough
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
              {[
                { k: '7 Years', l: 'Grades 6–12 Track' },
                { k: '168', l: 'Sessions (80 min)' },
                { k: '11 Pillars', l: 'Turnkey Support' },
                { k: '60 Kids', l: 'Batch Capacity' },
              ].map((m) => (
                <div key={m.l} className="rounded-2xl bg-white/95 border border-slate-200 px-3 py-3 shadow-sm">
                  <div className="text-base sm:text-lg font-black text-[#0A1F44] leading-tight">{m.k}</div>
                  <div className="text-[11px] text-slate-500 font-semibold mt-0.5">{m.l}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Hero Right */}
          <div className="lg:col-span-6 relative" data-testid="atl-hero-card">
            <div className="relative bg-white text-[#0A1F44] rounded-[2rem] p-4 sm:p-5 border border-slate-200 shadow-[0_28px_70px_rgba(10,31,68,0.12)] icse-anim-float">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="inline-flex items-center gap-1.5 bg-[#0A1F44] text-white px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest">
                  <Cpu className="w-3.5 h-3.5 text-[#FCA5A5]" />
                  {activeSlide.badge}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewImage({ src: activeSlide.src, title: activeSlide.title, caption: activeSlide.subtitle })}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0284C7] hover:underline bg-transparent border-none cursor-pointer p-0"
                >
                  <Maximize2 className="w-3.5 h-3.5" /> Zoom Sheet (0{heroIdx + 1}/0{HERO_SLIDES.length})
                </button>
              </div>

              <div className="relative rounded-2xl overflow-hidden w-full h-[300px] sm:h-[340px] bg-slate-900">
                <img
                  src={activeSlide.src}
                  alt={activeSlide.title}
                  fetchPriority="high"
                  decoding="sync"
                  className="w-full h-full object-cover object-top transition-all duration-500"
                />
                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/60 to-transparent" />
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-black uppercase tracking-widest text-[#DC2626]">{activeSlide.tag}</div>
                  <div className="font-black text-base text-[#0A1F44] truncate">{activeSlide.title}</div>
                  <div className="text-xs text-slate-500 truncate italic">{activeSlide.subtitle}</div>
                </div>
                <div className="text-right flex-shrink-0">
                  <span className="inline-block bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold uppercase px-2.5 py-1 rounded-full">
                    {activeSlide.highlight}
                  </span>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">
                    {activeSlide.edition}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-1.5 mt-3">
                {HERO_SLIDES.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setHeroIdx(idx)}
                    aria-label={`Slide ${idx + 1}`}
                    className={`border-none p-0 cursor-pointer transition-all ${
                      heroIdx === idx ? 'w-6 h-2 rounded-full bg-[#DC2626]' : 'w-2 h-2 rounded-full bg-slate-300'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── CHOOSE YOUR ATL SERVICE TRACK (Interactive Pre-Selector) ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12" data-testid="atl-track-selector">
        <div className="grid md:grid-cols-3 gap-5">
          {ATL_TRACKS.map((trk) => {
            const active = form.atl_status === trk.id;
            return (
              <div
                key={trk.id}
                onClick={() => setForm((p) => ({ ...p, atl_status: trk.id }))}
                className={`rounded-3xl p-6 border transition-all cursor-pointer flex flex-col justify-between ${
                  active ? 'bg-white border-[#0A1F44] shadow-xl -translate-y-1' : 'bg-white border-slate-200 shadow-sm hover:shadow-md'
                }`}
              >
                <div>
                  <span
                    className="inline-block px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider mb-3"
                    style={{ background: `${trk.color}15`, color: trk.color }}
                  >
                    {trk.badge}
                  </span>
                  <h3 className="font-black text-lg text-[#0A1F44]">{trk.title}</h3>
                  <ul className="mt-4 space-y-2">
                    {trk.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2 text-xs text-slate-600 leading-snug">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: trk.color }} />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <a
                  href="#atl-inquiry"
                  onClick={() => setForm((p) => ({ ...p, atl_status: trk.id }))}
                  className="mt-5 inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider"
                  style={{ color: trk.color }}
                >
                  Select This Track <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── TRUST STATS BAR ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { num: '400+', label: 'Schools Served Nationwide', Icon: School, color: '#DC2626' },
            { num: '1,47,500+', label: 'Students Empowered', Icon: Users, color: '#2563EB' },
            { num: '1,250+', label: 'Educators Certified', Icon: GraduationCap, color: '#059669' },
            { num: '35+ Cities', label: 'Pan-India Operations', Icon: MapPin, color: '#D97706' },
          ].map((st) => (
            <div key={st.label} className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-3.5 shadow-sm">
              <div className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: `${st.color}15`, color: st.color }}>
                <st.Icon className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xl sm:text-2xl font-black text-[#0A1F44] leading-tight">{st.num}</div>
                <div className="text-xs font-semibold text-slate-500 mt-0.5">{st.label}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── 11-PILLAR COMPLETE ATL SUPPORT SERVICES ── */}
      <section id="support-pillars" className="py-16 bg-white border-y border-slate-200 scroll-mt-24" data-testid="atl-support-pillars">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-12">
            <div className="icse-script text-[#DC2626] text-3xl mb-1">360° atl management</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] bg-red-50 border border-red-200 px-3 py-1 rounded-full">
              11-Pillar Complete ATL Support
            </span>
            <h2 className="text-2xl sm:text-4xl font-black text-[#0A1F44] mt-3">
              Everything Required to Run a Thriving ATL
            </h2>
            <p className="text-slate-600 text-sm sm:text-base mt-2 italic">
              From hiring your ATL mentor and managing 60-student equipment packages to interior signage, exhibitions &amp; IIT Bombay competitions.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {ATL_SUPPORT_PILLARS.map((p) => (
              <div
                key={p.title}
                className="rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white p-5 sm:p-6 shadow-sm hover:shadow-xl transition-all flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3.5">
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center"
                      style={{ background: `${p.color}15`, color: p.color }}
                    >
                      <p.Icon className="w-5 h-5" />
                    </div>
                    <span
                      className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full"
                      style={{ background: `${p.color}15`, color: p.color }}
                    >
                      {p.badge}
                    </span>
                  </div>
                  <h3 className="font-black text-base text-[#0A1F44] mb-1.5">{p.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{p.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── DELIVERY STRUCTURE, AIM/NCERT ALIGNMENT & 9 STRANDS ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          {/* Left: Frameworks & Delivery */}
          <div className="lg:col-span-6 space-y-6">
            <div>
              <div className="icse-script text-[#2563EB] text-3xl -mb-1">pedagogy &amp; compliance</div>
              <h2 className="text-2xl sm:text-3xl font-black text-[#0A1F44]">
                Aligned to AIM ATL, NCERT &amp; CBSE
              </h2>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Structured around NITI Aayog’s AIM ATL Objectives (<strong className="text-[#0A1F44]">Level I: 14 · Level II: 13 · Level III: 17 sessions</strong>)
                and Equipment Packages P1–P4 for 60 students.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#2563EB] mb-3">
                School Curriculum Integration
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  'NCERT Curiosity (Gr 6–8)',
                  'NCERT Ganita Prakash (Gr 6–8)',
                  'NCERT Kaushal Bodh (Gr 6–8)',
                  'NCERT Science & Maths (Gr 9–10)',
                  'Physics & Biology (Gr 11–12)',
                  'CBSE AI (417 & 843)',
                  'CBSE CS (083)',
                  'CBSE IT (402)',
                ].map((tag) => (
                  <span key={tag} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 text-[#0A1F44] border border-slate-200">
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] mb-3">
                Delivery Structure &amp; Safety Protocols
              </div>
              <ul className="space-y-2 text-xs sm:text-sm text-slate-700">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span><strong>Cadence:</strong> 24 sessions/grade/year · 80 min each (Term 1 Apr–Sep · Term 2 Oct–Feb)</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span><strong>Batch Size:</strong> Up to 60 students (15 teams of 4 or 30 Arduino pairs) · 2 facilitators</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span><strong>Methodology:</strong> Learn → Make → Apply → Test → Improve → Showcase</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span><strong>Safety SOPs:</strong> Mandatory protocols for power tools, soldering, mains relays, lasers, drones &amp; 3D printers</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Right: 168 Sessions across 9 Strands */}
          <div className="lg:col-span-6 rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-md">
            <div className="flex items-center justify-between gap-2 mb-5">
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626]">
                  7-Year Strand Distribution
                </div>
                <h3 className="text-xl font-black text-[#0A1F44]">168 Total Curriculum Sessions</h3>
              </div>
              <span className="px-3 py-1 rounded-full bg-slate-100 text-[#0A1F44] text-xs font-black">
                9 Core Strands
              </span>
            </div>

            <div className="space-y-3">
              {CURRICULUM_STRANDS.map((s) => (
                <div key={s.strand}>
                  <div className="flex items-center justify-between text-xs font-bold text-[#0A1F44] mb-1">
                    <span>{s.strand}</span>
                    <span>{s.sessions} sessions</span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.round((s.sessions / 24) * 100)}%`, background: s.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── INTERACTIVE GRADE 6–12 ROADMAP EXPLORER ── */}
      <section id="atl-curriculum" className="py-16 bg-slate-900 text-white scroll-mt-24" data-testid="atl-curriculum">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <div className="icse-script text-[#FCA5A5] text-3xl mb-1">7-year progression</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-blue-300 bg-blue-500/15 border border-blue-400/30 px-3 py-1 rounded-full">
              Grades 6 to 12 Syllabus
            </span>
            <h2 className="text-2xl sm:text-4xl font-black mt-3">
              Explore the Grade-Wise ATL Roadmap
            </h2>
            <p className="text-slate-300 text-sm sm:text-base mt-2 italic">
              Select a grade to inspect Term 1 &amp; Term 2 modules and the annual capstone engineering project.
            </p>
          </div>

          <div className="flex flex-wrap justify-center gap-2 mb-8">
            {GRADE_ROADMAP.map((g, idx) => (
              <button
                key={g.grade}
                type="button"
                onClick={() => setSelectedGradeIdx(idx)}
                data-testid={`atl-grade-tab-${idx}`}
                className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-extrabold cursor-pointer transition border"
                style={{
                  background: selectedGradeIdx === idx ? g.color : 'rgba(255,255,255,0.06)',
                  borderColor: selectedGradeIdx === idx ? g.color : 'rgba(255,255,255,0.16)',
                  color: '#FFFFFF',
                }}
              >
                {g.grade} · {g.theme}
              </button>
            ))}
          </div>

          <div className="rounded-3xl bg-white text-[#0A1F44] p-6 sm:p-8 shadow-2xl">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 mb-6 border-b border-slate-200">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-xs font-extrabold uppercase tracking-wider px-3 py-1 rounded-full text-white"
                    style={{ background: activeGrade.color }}
                  >
                    {activeGrade.grade}
                  </span>
                  <span className="text-xs font-bold text-slate-500">{activeGrade.sessions}</span>
                </div>
                <h3 className="text-2xl sm:text-3xl font-black mt-2">
                  {activeGrade.theme} — <span style={{ color: activeGrade.color }}>{activeGrade.focus}</span>
                </h3>
              </div>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Annual Capstone Project</div>
                <div className="text-sm font-black text-[#0A1F44] mt-0.5">{activeGrade.project}</div>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-5">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#2563EB] mb-3">
                  Term 1 (Apr – Sep · Sessions 1–12)
                </div>
                <ul className="space-y-2.5">
                  {activeGrade.term1.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm font-semibold text-slate-800">
                      <CheckCircle2 className="w-4 h-4 text-[#2563EB] flex-shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-5">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] mb-3">
                  Term 2 (Oct – Feb · Sessions 13–24)
                </div>
                <ul className="space-y-2.5">
                  {activeGrade.term2.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm font-semibold text-slate-800">
                      <CheckCircle2 className="w-4 h-4 text-[#DC2626] flex-shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── TINKERING CLUB ENRICHMENT + AIM CALENDAR + 100-MARK RUBRIC ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid lg:grid-cols-3 gap-6">
          {/* Enrichment Activities */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] mb-1">Cross-Grade Club</div>
            <h3 className="text-xl font-black text-[#0A1F44] mb-4">14 Tinkering Enrichment Builds</h3>
            <div className="flex flex-wrap gap-2">
              {ENRICHMENT_ACTIVITIES.map((act) => (
                <span key={act} className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
                  {act}
                </span>
              ))}
            </div>
          </div>

          {/* Annual AIM Calendar */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#2563EB] mb-1">aim.gov.in Aligned</div>
            <h3 className="text-xl font-black text-[#0A1F44] mb-4">2026–27 Annual ATL Calendar</h3>
            <div className="space-y-3">
              {AIM_CALENDAR.map((c) => (
                <div key={c.period} className="flex items-start gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[11px] font-black text-white bg-[#0A1F44] px-2.5 py-1 rounded-lg flex-shrink-0">
                    {c.period}
                  </span>
                  <span className="text-xs font-semibold text-slate-700 leading-snug">{c.milestone}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 100-Mark Assessment Rubric */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#059669] mb-1">4-Level Evaluation</div>
            <h3 className="text-xl font-black text-[#0A1F44] mb-4">100-Mark Assessment Rubric</h3>
            <div className="space-y-3">
              {RUBRIC.map((r) => (
                <div key={r.criterion} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="flex items-center justify-between text-xs font-bold text-[#0A1F44]">
                    <span>{r.criterion}</span>
                    <span style={{ color: r.color }}>{r.marks} Marks</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-3 italic">
              Every student maintains an engineering journal and digital portfolio graded on a 1–4 Beginning-to-Advanced scale.
            </p>
          </div>
        </div>
      </section>

      {/* ── ATL SERVICING & CONSULTATION FORM ── */}
      <section id="atl-inquiry" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 scroll-mt-24">
        <div
          className="rounded-[2rem] p-6 sm:p-10 text-white shadow-2xl"
          style={{ background: 'linear-gradient(135deg, #0A1F44 0%, #111827 100%)' }}
        >
          <div className="text-center max-w-xl mx-auto mb-8">
            <div className="icse-script text-[#FCA5A5] text-3xl mb-1">upgrade your atl</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-red-300 bg-red-500/20 px-3 py-1 rounded-full">
              ATL Audit &amp; Proposal
            </span>
            <h2 className="text-2xl sm:text-4xl font-black mt-3">Book a Free ATL Lab Servicing Consultation</h2>
            <p className="text-sm text-white/75 mt-2 italic">
              Get a customized ATL audit, teacher recruitment plan, 7-year curriculum demo, and equipment inventory review.
            </p>
          </div>

          {submitted ? (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400 p-8 text-center">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto mb-3" />
              <h3 className="text-xl font-black">ATL Request Received!</h3>
              <p className="text-sm text-white/85 mt-1">
                Our ATL Program Director will reach out within 24 hours to schedule your school’s lab audit.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" data-testid="atl-inquiry-form">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">School Name *</label>
                  <input
                    type="text"
                    name="school_name"
                    required
                    value={form.school_name}
                    onChange={handleChange}
                    placeholder="e.g. Kendriya Vidyalaya / Public School"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">Principal / ATL In-Charge</label>
                  <input
                    type="text"
                    name="contact_name"
                    value={form.contact_name}
                    onChange={handleChange}
                    placeholder="Your Name"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    name="phone"
                    required
                    value={form.phone}
                    onChange={handleChange}
                    placeholder="10-digit mobile number"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">ATL Current Status</label>
                  <select
                    name="atl_status"
                    value={form.atl_status}
                    onChange={handleChange}
                    className="w-full px-4 py-3 rounded-xl bg-slate-800 border border-white/20 text-white text-sm outline-none"
                  >
                    <option value="Existing ATL Needs Servicing & Curriculum">Existing ATL Needs Servicing &amp; Curriculum</option>
                    <option value="New ATL Setup + Annual Support">New ATL Setup + Annual Support</option>
                    <option value="Need ATL Teacher Recruitment & Training">Need ATL Teacher Recruitment &amp; Training</option>
                    <option value="Inventory Audit & Re-procurement">Inventory Audit &amp; Re-procurement</option>
                  </select>
                </div>
              </div>
              <div className="text-center pt-2">
                <button type="submit" disabled={submitting} data-testid="atl-inquiry-submit" className="icse-btn primary">
                  {submitting ? 'Submitting...' : 'Request Free ATL Consultation'} <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      <LMSSection theme="light" scriptClass="icse-script" testid="atl-lms" />
      <SchoolTeacherEmpowerment />
      <SchoolProofSections />
      <SchoolGrowthPath />
      <SchoolDemoCta />

      <SchoolFaqSection
        faqs={FAQS}
        title="Atal Tinkering Lab Servicing FAQs"
        subtitle="Common questions from school principals and ATL in-charges across India."
        testid="atl-faq"
      />

      <SchoolRelatedPrograms current="atal-tinkering-lab" theme="light" testid="atl-related-programs" />
      <Footer />

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPreviewImage(null)}
          data-testid="atl-image-lightbox"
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
          </div>
        </div>
      )}

      {/* ── Mobile-only sticky bottom CTA ── */}
      <div className="icse-mobile-cta" data-testid="atl-mobile-cta">
        <a href="#atl-curriculum" className="icse-btn outline">
          Gr 6–12 Track
        </a>
        <a href="#atl-inquiry" className="icse-btn primary">
          Book ATL Audit <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
