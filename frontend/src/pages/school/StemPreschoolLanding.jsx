/**
 * OLL STEM Preschool (Jr. KG & Sr. KG · Ages 3–5) Landing Page
 * Canonical: /school/stem-preschool
 *
 * Built from the OLL - STEM - Pre School Curriculum 2026-27 brochure:
 *   - Hero: "Small Hands, Big Ideas" · Think · Build · Create · Innovate
 *   - 5 Early STEAM Benefits + 5 Pillars of STEAM
 *   - 4 Hands-On Learning Modules (Science Experiments, Paper Circuits, Lego Construction, Coding Bot)
 *   - Interactive Jr. KG & Sr. KG 16-Project Curriculum Explorer
 *   - Spotlight Step-by-Step Early Builds
 *   - What Your Preschool Gets + Future Innovator Progression
 *   - School Consultation Form + LMS + Teacher Empowerment + Trust + FAQ + Related Programs
 */
import { useState, useEffect } from 'react';
import { toast, Toaster } from 'sonner';
import {
  Sparkles, Brain, Lightbulb, Users,
  BookOpen, Package, BookOpenText, UserCog, ClipboardCheck, Trophy, HeadphonesIcon, LineChart,
  Beaker, Zap, Blocks, Bot, ArrowRight, ArrowLeft, Download, X, GraduationCap, CheckCircle2,
  Award, School, MapPin, Target, Calendar
} from 'lucide-react';

import Footer from '../../components/Footer';
import LMSSection from '../../components/school/LMSSection';
import SchoolBreadcrumbs from '../../components/school/SchoolBreadcrumbs';
import SchoolRelatedPrograms from '../../components/school/SchoolRelatedPrograms';
import SchoolFaqSection from '../../components/school/SchoolFaqSection';
import SchoolHeroBackdrop from '../../components/school/SchoolHeroBackdrop';
import SchoolHeroVideoCard, { getPublicMediaUrl } from '../../components/school/SchoolHeroVideoCard';
import SchoolPillNav from '../../components/school/SchoolPillNav';
import '../../components/school/schoolTheme.css';
import useSchoolPageSeo from '../../components/school/useSchoolPageSeo';
import { RbAboutOLL, RbRealSchools } from '../../components/school/RbTrustSections';
import { RbAllShowcaseSections } from '../../components/school/RbShowcaseSections';
import { submitSchoolInquiry } from '../../utils/schoolInquiry';

const OLL_LOGO_COLOR =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const CANONICAL_PATH = '/school/stem-preschool';
const OG_IMAGE = 'https://oll.co/franchise/hero-kid.webp';
const HERO_VIDEO_URL = getPublicMediaUrl('school/stem-preschool-hero.mp4');

const EARLY_BENEFITS = [
  { Icon: Brain, title: 'Develops Curiosity', body: 'Children explore why magnets pull, how sound travels, and how light bends at their peak curiosity age.', color: '#DC2626', tint: '#FEE2E2' },
  { Icon: Award, title: 'Builds Confidence', body: 'Completing a working circuit or navigating a coding car gives 3–5 year olds genuine pride.', color: '#2563EB', tint: '#DBEAFE' },
  { Icon: Sparkles, title: 'Sparks Creativity', body: 'Open-ended Lego engineering and craft circuits turn imagination into tangible creations.', color: '#8B5CF6', tint: '#EDE9FE' },
  { Icon: Target, title: 'Enhances Focus', body: 'Step-by-step hands-on builds strengthen attention span, sequencing, and fine motor control.', color: '#EA580C', tint: '#FFEDD5' },
  { Icon: Lightbulb, title: 'Strengthens Problem Solving', body: 'Maze navigation and stability challenges nurture early logical thinking without screen fatigue.', color: '#059669', tint: '#D1FAE5' },
];

const MODULES = [
  {
    key: 'science',
    title: 'Science Experiments',
    subtitle: 'OLL STEM Kit Box',
    Icon: Beaker,
    tone: '#8B5CF6',
    tint: '#F5F3FF',
    image: '/franchise/skill-1.webp',
    imageAlt: 'Preschool science experiments with magnetism, sound, and optics',
    desc: 'Hands-on exploration of magnetism, sound waves, rotational balance, periscope optics, hydraulic pressure, and air-powered rockets.',
    highlights: ['Magnetic Car & Sound Cup Phone', 'Hydraulic Lift & Periscope', 'Air & Balloon Rockets'],
  },
  {
    key: 'coding-bot',
    title: 'Coding Bot',
    subtitle: 'Grid Mode & Draw Mode',
    Icon: Bot,
    tone: '#059669',
    tint: '#ECFDF5',
    image: '/franchise/build-kid.webp',
    imageAlt: 'Preschoolers programming a tactile coding bot without screens',
    desc: 'Tactile programmable robotics car with Grid Mode for maze sequencing and Draw Mode for plotting shapes and scenery.',
    highlights: ['Start, Forward, Left & Right Sequencing', 'Maze Navigation (A → B → C)', 'Shape & House/Tree Drawing'],
  },
  {
    key: 'paper-circuits',
    title: 'Paper Circuits',
    subtitle: 'Safe 3V LED & Motor Crafts',
    Icon: Zap,
    tone: '#2563EB',
    tint: '#EFF6FF',
    image: '/franchise/skill-2.webp',
    imageAlt: 'Child-safe LED and paper circuit crafts for preschool',
    desc: 'Child-safe coin-cell and battery-pack electronics embedded into colorful craft cards, traffic lights, and motorized barriers.',
    highlights: ['LED Lamp & Motor Fan', 'Working 3-LED Traffic Light', 'Illuminated Lightning-Bolt Craft'],
  },
  {
    key: 'lego',
    title: 'Lego Construction',
    subtitle: 'Spatial & Structural Play',
    Icon: Blocks,
    tone: '#EA580C',
    tint: '#FFF7ED',
    image: '/franchise/skill-0.webp',
    imageAlt: 'Preschoolers building Lego towers and vehicles',
    desc: 'Structured brick challenges developing directional vocabulary, pattern sorting, bilateral symmetry, and mechanical latches.',
    highlights: ['Alphabet & Number Sequencing', 'Mirror-Image Castle Walls', 'Earthquake Tower & Secret Safe'],
  },
];

const GRADE_CURRICULA = {
  jrkg: {
    id: 'jrkg',
    label: 'Junior KG (Ages 3–4)',
    tagline: 'Sensory Discovery, Sequencing & First Circuits',
    color: '#DC2626',
    summary: '16 joyful hands-on projects introducing invisible forces, directional thinking, safe LEDs, and colorful brick building.',
    tracks: [
      {
        name: '1. Science Experiments',
        color: '#8B5CF6',
        tint: '#F5F3FF',
        projects: [
          { no: '01', title: 'Magnetic Car', concept: 'Magnetism & invisible push/pull forces' },
          { no: '02', title: 'Paper Cup String Phone', concept: 'Sound waves & vibration communication' },
          { no: '03', title: 'Spinning Top', concept: 'Rotational motion, balance & energy' },
          { no: '04', title: 'Parrot in the Cage', concept: 'Optical illusions & persistence of vision' },
        ],
      },
      {
        name: '2. Coding Bot',
        color: '#059669',
        tint: '#ECFDF5',
        projects: [
          { no: '05', title: 'Intro to Robotics Car', concept: 'Grid Mode vs Draw Mode controls' },
          { no: '06', title: 'Move Forward & Move Left', concept: 'Directional awareness & command order' },
          { no: '07', title: 'Start to End on Grid', concept: 'Counting grid steps from Start to Goal' },
          { no: '08', title: 'Best Route (A - B - C)', concept: '5-step Forward, Left, Right & Go sequence' },
        ],
      },
      {
        name: '3. Paper Circuits',
        color: '#2563EB',
        tint: '#EFF6FF',
        projects: [
          { no: '09', title: 'Intro to Electronics', concept: 'Safe LED, DC motor & coin-cell basics' },
          { no: '10', title: 'LED Lamp', concept: 'Closing a simple circuit to light up' },
          { no: '11', title: 'Motor Fan', concept: 'Spinning fan blades with DC motor' },
          { no: '12', title: 'Motor Tyres ("Wheels on the Bus")', concept: 'Rotary motion applied to vehicles' },
        ],
      },
      {
        name: '4. Lego Construction',
        color: '#EA580C',
        tint: '#FFF7ED',
        projects: [
          { no: '13', title: 'Making My First Robot', concept: 'Directional language & body parts' },
          { no: '14', title: 'Colorful Tower', concept: 'Color patterns, sorting & height balance' },
          { no: '15', title: 'Simple Vehicles', concept: 'Fine motor skills, axles & wheel hubs' },
          { no: '16', title: 'Alphabet & Number Blocks', concept: 'Early literacy & number sequencing' },
        ],
      },
    ],
  },
  srkg: {
    id: 'srkg',
    label: 'Senior KG (Ages 4–5)',
    tagline: 'Applied Mechanics, Shape Drawing & Creative Engineering',
    color: '#2563EB',
    summary: '16 progressive projects covering fluid pressure, aerodynamic rockets, robotic shape drawing, multi-LED circuits, and structural stability.',
    tracks: [
      {
        name: '1. Science Experiments',
        color: '#8B5CF6',
        tint: '#F5F3FF',
        projects: [
          { no: '01', title: 'Periscope', concept: 'Mirror angles, reflection & optics' },
          { no: '02', title: 'Hydraulic Lift', concept: 'Fluid power & syringe water pressure' },
          { no: '03', title: 'Air Powered Rocket', concept: 'Aerodynamics & launch trajectory' },
          { no: '04', title: 'Balloon Powered Rope Car', concept: 'Thrust & Newton’s 3rd Law in action' },
        ],
      },
      {
        name: '2. Coding Bot',
        color: '#059669',
        tint: '#ECFDF5',
        projects: [
          { no: '05', title: 'Go Forward & Move Right', concept: '5 steps forward, 90° turn, 5 steps forward' },
          { no: '06', title: 'Maze 1 (Simple Maze)', concept: 'Point A to Point B path planning' },
          { no: '07', title: 'Drawing Basic Shapes', concept: 'Squares, triangles, 45° hexagons & circles' },
          { no: '08', title: 'Scenery Drawing (House & Trees)', concept: 'Multi-command Draw Mode art sequences' },
        ],
      },
      {
        name: '3. Paper Circuits',
        color: '#2563EB',
        tint: '#EFF6FF',
        projects: [
          { no: '09', title: 'Intro to Electronics', concept: 'Polarity, switches & multi-component builds' },
          { no: '10', title: 'Traffic Light', concept: '3 LEDs + battery pack road-safety model' },
          { no: '11', title: 'Railway Barrier', concept: 'DC motor + fan blade crossing arm' },
          { no: '12', title: 'Illuminated Lightning-Bolt Scar', concept: 'Harry Potter themed hidden LED cardstock craft' },
        ],
      },
      {
        name: '4. Lego Construction',
        color: '#EA580C',
        tint: '#FFF7ED',
        projects: [
          { no: '13', title: 'Earthquake Tower Challenge', concept: 'Interlocking brick bracing & shake stability' },
          { no: '14', title: 'Mirror-Image Castle Walls', concept: 'Bilateral symmetry & spatial mirroring' },
          { no: '15', title: 'Wind-Powered Sailor', concept: '5-step brick sail vehicle design' },
          { no: '16', title: 'The Top-Secret Safe', concept: 'Mechanical Lego latch & lock mechanism' },
        ],
      },
    ],
  },
};

const OFFERINGS = [
  { Icon: BookOpen, title: 'Structured Curriculum', body: 'Age-graded Jr. KG & Sr. KG lesson plans mapped to NEP 2020 ECCE & play.' },
  { Icon: Package, title: 'Hands-on Preschool Kits', body: 'Child-safe, non-toxic kits delivered ready for every classroom.' },
  { Icon: BookOpenText, title: 'Interactive Picture Books', body: 'Big, colorful, story-first student workbooks with step-by-step visuals.' },
  { Icon: UserCog, title: 'Teacher Empowerment', body: 'Weekly training, lesson prep & STEM.org educator certification.' },
  { Icon: ClipboardCheck, title: 'Assessment & Rubrics', body: 'Play-friendly skill observation rubrics & term completion certificates.' },
  { Icon: Trophy, title: 'Parent Showcase Days', body: 'Annual Little Innovators STEM Fair that delights preschool parents.' },
  { Icon: HeadphonesIcon, title: 'Dedicated Academic Support', body: 'Dedicated relationship manager with fast WhatsApp & video assistance.' },
  { Icon: LineChart, title: 'LMS & Parent Updates', body: 'Progress tracker for school heads and joyful milestone updates for parents.' },
];

const FAQS = [
  {
    q: 'What age groups is the OLL STEM Preschool program designed for?',
    a: 'The program is tailored specifically for early learners aged 3 to 5 years across Junior KG (ages 3–4) and Senior KG (ages 4–5), with 16 structured, play-based STEM projects in each grade.',
  },
  {
    q: 'Are screens or laptops required for 3–5 year olds?',
    a: 'No! All four modules—Science Experiments, Coding Bot (tactile Grid Mode & Draw Mode), Paper Circuits, and Lego Construction—are 100% screen-free so children learn through touch, movement, and curiosity.',
  },
  {
    q: 'Are the electronics and kits safe for preschool classrooms?',
    a: 'Yes. Paper circuits use safe 3V coin cells and low-voltage battery packs with rounded craft components and large tactile Lego and robotics pieces designed specifically for small hands.',
  },
  {
    q: 'Do preschool teachers need a science or coding background?',
    a: 'Not at all. OLL trains your existing early-childhood teachers through guided lesson plans, visual step-by-step sheets, weekly workshops, and 24×7 WhatsApp academic support.',
  },
  {
    q: 'How does the program align with NEP 2020?',
    a: 'It directly aligns with the NEP 2020 Early Childhood Care and Education (ECCE) framework emphasizing experiential, play-based, discovery-oriented STEM learning across Science, Technology, Engineering, and Maths.',
  },
  {
    q: 'What happens after Senior KG? Can students continue into Grade 1?',
    a: 'Yes! Students seamlessly graduate into OLL’s Robotics Foundations, Future Skills (4-in-1), and Advance Robotics programs from Grade 1 to Grade 10.',
  },
];

export default function StemPreschoolLanding() {
  const [activeGrade, setActiveGrade] = useState('jrkg');
  const [bookingStep, setBookingStep] = useState(1);
  const [form, setForm] = useState({
    school_name: '',
    city: '',
    student_count: '',
    contact_name: '',
    contact_role: '',
    phone: '',
    email: '',
    preferred_date: '',
    preferred_time: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [showBrochureModal, setShowBrochureModal] = useState(false);
  const [brochureForm, setBrochureForm] = useState({ name: '', school_name: '', phone: '', email: '' });
  const [brochureSubmitting, setBrochureSubmitting] = useState(false);
  const [brochureDone, setBrochureDone] = useState(false);

  useSchoolPageSeo({
    idPrefix: 'stem-preschool',
    canonicalPath: CANONICAL_PATH,
    title: 'STEM Enquiry — For Preschools Jr. KG & Sr. KG (Ages 3–5) | OLL',
    description:
      'Bring screen-free STEM learning to your preschool. 16 hands-on projects each in Jr. KG & Sr. KG across Science, Coding Bot, Paper Circuits & Lego. NEP 2020 aligned.',
    keywords:
      'STEM preschool curriculum, STEM for preschool India, Jr KG Sr KG robotics, coding bot for preschoolers, paper circuits kindergarten, Lego construction preschool, NEP 2020 ECCE STEM, OLL preschool program',
    ogTitle: 'STEM Enquiry — For Preschools Jr. KG & Sr. KG | OLL',
    ogDescription:
      'Hands-on, screen-free STEM curriculum for ages 3–5: Science Experiments, Coding Bot, Paper Circuits & Lego Construction with kits and teacher training.',
    ogImage: OG_IMAGE,
    ogImageAlt: 'Preschool student building hands-on STEM projects with OLL',
    courseSchema: {
      name: 'STEM Enquiry — For Preschools Jr. KG & Sr. KG',
      description:
        'Screen-free STEM curriculum for Junior KG & Senior KG (ages 3–5) covering Science Experiments, Coding Bot, Paper Circuits, and Lego Construction.',
      educationalLevel: 'Preschool (Junior KG & Senior KG, Ages 3–5)',
      teaches: ['Early Science', 'Screen-Free Coding', 'Paper Circuits', 'Lego Engineering', 'STEM Problem Solving'],
      hasCourseInstance: [{ '@type': 'CourseInstance', courseMode: 'onsite', location: 'India' }],
    },
    serviceSchema: {
      name: 'Turnkey STEM Preschool Program',
      serviceType: 'Early Childhood STEM Curriculum & Kit Supply',
      description: 'Child-safe screen-free preschool STEM kits, illustrated teacher manuals, educator certification, and LMS tracking.',
    },
    productSchema: {
      name: 'OLL STEM Preschool Classroom STEM Kits (Jr. KG & Sr. KG)',
      description: '16 hands-on projects per grade across Science Experiments, Coding Bot, Paper Circuits, and Lego Construction.',
      image: [OG_IMAGE],
      category: 'Preschool STEM Curriculum & Kits',
    },
    faqs: FAQS,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const currentCurriculum = GRADE_CURRICULA[activeGrade];

  const handleChange = (e) => setForm((p) => ({ ...p, [e.target.name]: e.target.value }));

  const validateStep = (step) => {
    if (step === 1) {
      if (!form.school_name.trim() || !form.city.trim()) {
        toast.error('Please enter your preschool/school name and location.');
        return false;
      }
    } else if (step === 2) {
      if (!String(form.student_count || '').trim()) {
        toast.error('Please enter your approximate preschool student count.');
        return false;
      }
    } else if (step === 3) {
      const digits = String(form.phone || '').replace(/\D/g, '');
      if (!form.contact_name.trim() || !form.contact_role.trim() || digits.length < 10 || !form.email.trim()) {
        toast.error('Please enter your contact name, role, 10-digit phone number, and email.');
        return false;
      }
    } else if (step === 4) {
      if (!form.preferred_date.trim() || !form.preferred_time.trim()) {
        toast.error('Please select your preferred meeting date and time.');
        return false;
      }
    }
    return true;
  };

  const handleNextStep = () => {
    if (validateStep(bookingStep)) {
      setBookingStep((s) => Math.min(4, s + 1));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateStep(4)) return;
    setSubmitting(true);
    try {
      await submitSchoolInquiry({
        schoolName: form.school_name,
        contactName: form.contact_name || 'Principal / Center Head',
        email: form.email,
        phone: form.phone,
        city: form.city,
        board: 'Preschool / ECCE',
        offerings: ['STEM Preschool (Jr. KG & Sr. KG)'],
        programs: ['STEM Preschool Curriculum 2026-27'],
        source: 'stem-preschool-book-a-meet',
        notes: [
          `Location: ${form.city}`,
          `Student Count: ${form.student_count}`,
          `Contact Role: ${form.contact_role}`,
          `Preferred Meet Date: ${form.preferred_date}`,
          `Preferred Meet Time: ${form.preferred_time}`,
        ].join(' | '),
      });
      setSubmitted(true);
      toast.success('Meeting booked! Our preschool team has logged your request in the School CRM.');
    } catch (err) {
      toast.error(err.message || 'Unable to submit request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBrochureSubmit = async (e) => {
    e.preventDefault();
    const digits = String(brochureForm.phone || '').replace(/\D/g, '');
    if (!brochureForm.name.trim() || !brochureForm.school_name.trim() || digits.length < 10 || !brochureForm.email.trim()) {
      toast.error('Please enter your name, school name, 10-digit phone number, and email.');
      return;
    }
    setBrochureSubmitting(true);
    try {
      await submitSchoolInquiry({
        schoolName: brochureForm.school_name,
        contactName: brochureForm.name,
        email: brochureForm.email,
        phone: brochureForm.phone,
        board: 'Preschool / ECCE',
        offerings: ['STEM Preschool (Jr. KG & Sr. KG)'],
        programs: ['STEM Preschool Brochure Request'],
        source: 'stem-preschool-brochure',
        notes: `Downloaded / requested Preschool STEM brochure (Jr. KG & Sr. KG) via popup modal.`,
      });
      setBrochureDone(true);
      toast.success('Brochure request saved! Our team will also share the latest preschool brochure PDF.');
    } catch (err) {
      toast.error(err.message || 'Unable to process brochure request.');
    } finally {
      setBrochureSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen relative icse-page"
      style={{ background: '#FAFBFD', color: '#0F1E33', fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif" }}
      data-testid="stem-preschool-landing"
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
        @keyframes sparkleSpin { from { transform: rotate(0); } to { transform: rotate(360deg); } }
        .icse-anim-spin { animation: sparkleSpin 18s linear infinite; }
      `}</style>

      {/* ── Sticky Pill Nav ── */}
      <SchoolPillNav
        logoSrc={OLL_LOGO_COLOR}
        logoAlt="OLL — STEM Enquiry For Preschools"
        navTestId="stem-nav"
        subtitle={<>STEM Enquiry<br />For Preschools Jr. KG &amp; Sr. KG</>}
        links={[
          { label: 'Modules', href: '#modules' },
          { label: 'Jr & Sr KG Syllabus', href: '#curriculum' },
          { label: 'LMS', href: '#lms' },
        ]}
        primaryCta={{ label: 'Book a Meet', href: '#inquiry', testid: 'stem-nav-cta' }}
      />

      {/* ── DARK NAVY HERO BAND (Matches Robotics Beginner format) ── */}
      <div className="oll-blue-hero">
        <SchoolHeroBackdrop />

        {/* ── Visible Breadcrumbs ── */}
        <div className="oll-blue-breadcrumbs-wrap">
          <SchoolBreadcrumbs
            items={[
              { label: 'Home', href: '/' },
              { label: 'For Schools', href: '/school-offerings' },
              { label: 'STEM Enquiry (Jr. KG & Sr. KG)' },
            ]}
            theme="dark"
            schemaId="stem-preschool-breadcrumbs-schema"
            testid="stem-breadcrumbs"
          />
        </div>

        {/* ── HERO SECTION ── */}
        <section className="relative z-10 pt-4 pb-12 sm:pt-8 sm:pb-14 px-4 sm:px-6 lg:px-8" data-testid="stem-hero">
          <div className="max-w-7xl mx-auto relative z-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              {/* Hero Left */}
              <div className="lg:col-span-7 space-y-5">
                <div className="icse-script text-[#FCA5A5] text-3xl -mb-2">small hands, big ideas</div>
                <div className="inline-flex items-center gap-2 rounded-full bg-red-500/15 border border-red-400/40 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#FCA5A5]">
                  <Award className="w-4 h-4" /> STEM.org Accredited · NEP 2020 ECCE Aligned
                </div>

                <h1 className="icse-hero-h text-white" style={{ fontSize: 'clamp(2.5rem, 6vw, 4.4rem)' }}>
                  STEM Enquiry
                  <span className="block text-[#FCA5A5]">For Preschools Jr. KG &amp; Sr. KG</span>
                </h1>

                <p className="text-lg sm:text-xl text-white/85 leading-relaxed max-w-2xl">
                  Bring <strong className="text-white">100% screen-free STEM learning</strong> to ages 3 to 5.
                  With hands-on Science Experiments, tactile Coding Bots, safe Paper Circuits, and Lego Construction,
                  children <span className="icse-script text-2xl sm:text-3xl text-[#FCA5A5] px-1">Think, Build, Create &amp; Innovate</span> every week.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <a
                    href="#inquiry"
                    className="icse-btn primary"
                    data-testid="stem-hero-book-meet"
                  >
                    Book a Meet <ArrowRight className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => { setBrochureDone(false); setShowBrochureModal(true); }}
                    className="icse-btn outline"
                    data-testid="stem-hero-brochure"
                  >
                    <Download className="w-4 h-4" /> Download Brochure
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/15">
                  {[
                    '100% Screen-Free',
                    '16 Projects / Grade',
                    'Child-Safe Kits Included',
                    'Teacher Training & LMS',
                  ].map((txt) => (
                    <div key={txt} className="flex items-center gap-1.5 text-xs font-bold text-white/90">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                      <span>{txt}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Hero Right: 16:9 Program Intro Video */}
              <SchoolHeroVideoCard
                className="lg:col-span-5"
                containerTestId="stem-hero-card"
                videoTestId="stem-hero-video"
                videoUrl={HERO_VIDEO_URL}
                poster="/franchise/hero-kid.webp"
                posterAlt="OLL STEM Preschool curriculum introduction video"
                badge="Jr. KG & Sr. KG · Ages 3–5"
                badgeIcon={GraduationCap}
                topRightText="Program Video"
                eyebrow="Watch Curriculum Intro"
                title="Small Hands, Big Ideas"
                subtitle="Science Experiments, Coding Bot, Paper Circuits & Lego"
                highlight="STEM.org Accredited"
                caption="2026–27 Curriculum"
                overlayScript="Learn · Play · Discover · Grow"
              />
            </div>
          </div>
        </section>

        {/* ── TRUST STATS BAR (aligned edge-to-edge with hero) ── */}
        <section className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 w-full items-stretch">
            {[
              { num: '400+', label: 'Partner Schools Across India', Icon: School, color: '#FCA5A5' },
              { num: '1,57,500+', label: 'Young Learners Impacted', Icon: Users, color: '#93C5FD' },
              { num: '1,250+', label: 'Educators Certified', Icon: Award, color: '#6EE7B7' },
              { num: '35+ Cities', label: 'Pan-India Presence', Icon: MapPin, color: '#FCD34D' },
            ].map((st) => (
              <div
                key={st.label}
                className="oll-hero-stat rounded-2xl p-5 flex items-center gap-3.5 h-full"
              >
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                  style={{ background: 'rgba(255,255,255,0.10)', color: st.color }}
                >
                  <st.Icon className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xl sm:text-2xl font-black text-white leading-tight">{st.num}</div>
                  <div className="text-xs font-semibold text-white/75 mt-0.5">{st.label}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <RbAllShowcaseSections showStage={false} showSkillsCarousel={false} targetGrowth={27} />

      {/* ── 5 EARLY STEM BENEFITS ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-16">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="icse-script text-[#DC2626] text-3xl mb-1">curious minds · brighter futures</div>
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] bg-red-50 border border-red-200 px-3 py-1 rounded-full">
            Learn. Play. Discover. Grow Every Day!
          </span>
          <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44] mt-3">
            Why Introduce STEM in <span className="text-[#DC2626]">Preschool?</span>
          </h2>
          <p className="text-slate-600 text-sm sm:text-base mt-2 italic">
            Build the observation, curiosity, and confidence habits that shape every grade that follows.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4" data-testid="stem-foundations">
          {EARLY_BENEFITS.map(({ Icon, title, body, color, tint }) => (
            <div
              key={title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all"
            >
              <div className="w-11 h-11 rounded-xl flex items-center justify-center mb-3.5" style={{ background: tint }}>
                <Icon className="w-5 h-5" style={{ color }} />
              </div>
              <h3 className="font-extrabold text-base text-[#0A1F44] leading-snug">{title}</h3>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── 4 STEM LEARNING MODULES ── */}
      <section id="modules" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between mb-8 gap-3">
          <div>
            <div className="icse-script text-[#DC2626] text-3xl -mb-1">4 joyful tracks</div>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44]">
              Our <span className="text-[#DC2626]">STEM</span> Learning Modules
            </h2>
          </div>
          <span className="text-xs font-bold uppercase tracking-widest text-slate-500">
            Hands-on · Screen-Free · Age-Appropriate
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5" data-testid="stem-modules">
          {MODULES.map((m) => (
            <div
              key={m.key}
              className="rounded-2xl overflow-hidden border border-slate-200 bg-white shadow-sm hover:shadow-xl transition-all flex flex-col"
              data-testid={`stem-module-${m.key}`}
            >
              <div className="flex items-center gap-3 px-4 py-3.5" style={{ background: m.tint }}>
                <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: m.tone }}>
                  <m.Icon className="w-5 h-5 text-white" />
                </div>
                <div>
                  <div className="font-black text-sm text-[#0A1F44]">{m.title}</div>
                  <div className="text-[11px] font-bold text-slate-600">{m.subtitle}</div>
                </div>
              </div>
              <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
                <img src={m.image} alt={m.imageAlt} className="w-full h-full object-cover object-top" loading="lazy" />
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between">
                <p className="text-xs text-slate-600 leading-relaxed">{m.desc}</p>
                <ul className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                  {m.highlights.map((h) => (
                    <li key={h} className="flex items-center gap-1.5 text-xs font-semibold text-[#0A1F44]">
                      <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: m.tone }} />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── INTERACTIVE JR. KG & SR. KG CURRICULUM EXPLORER (16 PROJECTS EACH) ── */}
      <section id="curriculum" className="py-16 bg-white border-y border-slate-200 scroll-mt-24" data-testid="stem-curriculum">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <div className="icse-script text-[#2563EB] text-3xl mb-1">16 projects per grade</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full">
              Complete 2026–27 Syllabus
            </span>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44] mt-3">
              Explore Jr. KG &amp; Sr. KG Projects
            </h2>
            <p className="text-slate-600 text-sm sm:text-base mt-2 italic">
              Every preschooler builds 16 structured projects across Science, Coding Bot, Paper Circuits &amp; Lego Construction.
            </p>
          </div>

          {/* Grade Switcher */}
          <div className="flex justify-center mb-8">
            <div className="inline-flex p-1.5 rounded-2xl bg-slate-100 border border-slate-200 gap-2">
              {['jrkg', 'srkg'].map((key) => {
                const g = GRADE_CURRICULA[key];
                const active = activeGrade === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveGrade(key)}
                    data-testid={`stem-tab-${key}`}
                    className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition cursor-pointer border-none ${
                      active ? 'bg-[#0A1F44] text-white shadow-md' : 'bg-transparent text-slate-600 hover:text-[#0A1F44]'
                    }`}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Curriculum Summary Banner */}
          <div className="rounded-3xl border border-slate-200 bg-slate-50 p-6 sm:p-8 mb-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 pb-5 border-b border-slate-200">
              <div>
                <span
                  className="text-xs font-extrabold uppercase tracking-wider px-3 py-1 rounded-full text-white"
                  style={{ background: currentCurriculum.color }}
                >
                  {currentCurriculum.label}
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-[#0A1F44] mt-2">{currentCurriculum.tagline}</h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-1 italic">{currentCurriculum.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => { setBrochureDone(false); setShowBrochureModal(true); }}
                data-testid="stem-curriculum-brochure-btn"
                className="inline-flex items-center gap-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white px-5 py-3 text-xs font-extrabold uppercase tracking-wider flex-shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Download Brochure
              </button>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {currentCurriculum.tracks.map((track) => (
                <div key={track.name} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <div
                    className="px-3 py-2 rounded-xl font-black text-xs uppercase tracking-wider mb-3"
                    style={{ background: track.tint, color: track.color }}
                  >
                    {track.name}
                  </div>
                  <div className="space-y-2.5">
                    {track.projects.map((p) => (
                      <div key={p.no} className="flex items-start gap-2.5 p-2 rounded-xl bg-slate-50 border border-slate-100">
                        <span
                          className="w-6 h-6 rounded-lg text-white text-[10px] font-black flex items-center justify-center flex-shrink-0 mt-0.5"
                          style={{ background: track.color }}
                        >
                          {p.no}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-[#0A1F44] leading-snug">{p.title}</div>
                          <div className="text-[11px] text-slate-500 leading-snug mt-0.5">{p.concept}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── WHAT YOUR PRESCHOOL GETS ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between mb-8 gap-3">
          <div>
            <div className="icse-script text-[#DC2626] text-3xl -mb-1">turnkey implementation</div>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44]">
              What Your Preschool <span className="text-[#DC2626]">Gets</span>
            </h2>
          </div>
          <span className="text-xs font-bold uppercase tracking-widest text-slate-500">
            A Complete Solution for Early Learners
          </span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="stem-offerings">
          {OFFERINGS.map(({ Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="w-11 h-11 rounded-xl flex items-center justify-center mb-3 bg-red-50">
                <Icon className="w-5 h-5 text-[#DC2626]" />
              </div>
              <h3 className="font-extrabold text-base text-[#0A1F44] leading-tight">{title}</h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── 4-STEP PRESCHOOL BOOK A MEET FORM ── */}
      <section id="inquiry" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 scroll-mt-24">
        <div
          className="rounded-[2rem] p-6 sm:p-10 text-white shadow-2xl"
          style={{ background: 'linear-gradient(135deg, #0A1F44 0%, #111827 100%)' }}
        >
          <div className="text-center max-w-xl mx-auto mb-8">
            <div className="icse-script text-[#FCA5A5] text-3xl mb-1">let’s build brighter beginnings</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-red-300 bg-red-500/20 px-3 py-1 rounded-full inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" /> Book a Meet
            </span>
            <h2 className="rb-h2 text-2xl sm:text-4xl mt-3">Book a Meet for Your Preschool</h2>
            <p className="text-sm text-white/75 mt-2 italic">
              Schedule a dedicated 1-on-1 walkthrough of Jr. KG &amp; Sr. KG STEM kits, curriculum workbooks, and campus pricing.
            </p>
          </div>

          {submitted ? (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400 p-8 text-center" data-testid="stem-booking-confirmed">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto mb-3" />
              <h3 className="text-xl font-black">Meet Booked!</h3>
              <p className="text-sm text-white/85 mt-1">
                Scheduled for <strong>{form.school_name}</strong> ({form.city}) on <strong>{form.preferred_date}</strong> at <strong>{form.preferred_time}</strong>.
                Our preschool advisor will connect with you shortly.
              </p>
              <button
                type="button"
                onClick={() => { setSubmitted(false); setBookingStep(1); }}
                className="mt-5 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300 hover:text-white underline"
              >
                Book another meet
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6" data-testid="stem-inquiry-form">
              {/* Step progress bar */}
              <div className="grid grid-cols-4 gap-2" aria-label="Booking progress">
                {[
                  { n: 1, label: 'School' },
                  { n: 2, label: 'Students' },
                  { n: 3, label: 'Contact' },
                  { n: 4, label: 'Schedule' },
                ].map((s) => (
                  <div
                    key={s.n}
                    className={`rounded-xl px-3 py-2 text-center border text-xs font-bold transition-colors ${
                      bookingStep === s.n
                        ? 'bg-[#DC2626] border-[#DC2626] text-white'
                        : bookingStep > s.n
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-white/5 border-white/15 text-white/55'
                    }`}
                  >
                    <span className="block text-[10px] uppercase tracking-wider opacity-80">Step {s.n}</span>
                    {s.label}
                  </div>
                ))}
              </div>

              {bookingStep === 1 && (
                <div className="grid sm:grid-cols-2 gap-4" data-testid="stem-booking-step-1">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">School / Preschool Name *</label>
                    <input
                      type="text"
                      name="school_name"
                      value={form.school_name}
                      onChange={handleChange}
                      placeholder="e.g. Little Explorers Preschool"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Location (City / Area) *</label>
                    <input
                      type="text"
                      name="city"
                      value={form.city}
                      onChange={handleChange}
                      placeholder="e.g. Bandra West, Mumbai"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                </div>
              )}

              {bookingStep === 2 && (
                <div data-testid="stem-booking-step-2">
                  <label className="block text-xs font-bold text-slate-300 mb-1">Preschool Student Count (Jr. KG + Sr. KG) *</label>
                  <input
                    type="number"
                    min="1"
                    name="student_count"
                    value={form.student_count}
                    onChange={handleChange}
                    placeholder="e.g. 120"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
              )}

              {bookingStep === 3 && (
                <div className="grid sm:grid-cols-2 gap-4" data-testid="stem-booking-step-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Contact Name *</label>
                    <input
                      type="text"
                      name="contact_name"
                      value={form.contact_name}
                      onChange={handleChange}
                      placeholder="Full Name"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Role / Designation *</label>
                    <input
                      type="text"
                      name="contact_role"
                      value={form.contact_role}
                      onChange={handleChange}
                      placeholder="e.g. Principal / Director / Coordinator"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Phone Number *</label>
                    <input
                      type="tel"
                      name="phone"
                      value={form.phone}
                      onChange={handleChange}
                      placeholder="10-digit mobile number"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Email Address *</label>
                    <input
                      type="email"
                      name="email"
                      value={form.email}
                      onChange={handleChange}
                      placeholder="name@preschool.in"
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                </div>
              )}

              {bookingStep === 4 && (
                <div className="grid sm:grid-cols-2 gap-4" data-testid="stem-booking-step-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Preferred Meeting Date *</label>
                    <input
                      type="date"
                      name="preferred_date"
                      value={form.preferred_date}
                      onChange={handleChange}
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Preferred Meeting Time *</label>
                    <input
                      type="time"
                      name="preferred_time"
                      value={form.preferred_time}
                      onChange={handleChange}
                      className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white text-sm outline-none focus:border-[#FCA5A5]"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2">
                {bookingStep > 1 ? (
                  <button
                    type="button"
                    onClick={() => setBookingStep((s) => Math.max(1, s - 1))}
                    className="icse-btn outline"
                    data-testid="stem-booking-back"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back
                  </button>
                ) : (
                  <span />
                )}

                {bookingStep < 4 ? (
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="icse-btn primary"
                    data-testid="stem-booking-next"
                  >
                    Next Step <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={submitting}
                    data-testid="stem-inquiry-submit"
                    className="icse-btn primary"
                  >
                    {submitting ? 'Booking...' : 'Book a Meet'} <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </section>

      {/* ── LMS, ABOUT & SCHOOLS ── */}
      <div id="lms" className="scroll-mt-24">
        <LMSSection
          scriptClass="rb-hand"
          displayClass="rb-h2"
          lightClass="rb-serif"
          eyebrowText="live analytics & resources"
          testid="stem-lms"
        />
      </div>

      <div id="about" className="scroll-mt-24" data-testid="stem-about">
        <RbAboutOLL />
      </div>
      <div id="schools" className="scroll-mt-24" data-testid="stem-schools">
        <RbRealSchools />
      </div>

      <SchoolFaqSection
        faqs={FAQS}
        title="STEM Preschool FAQs"
        subtitle="Answers for preschool owners, principals, and early-years coordinators."
        testid="stem-faq"
      />

      <SchoolRelatedPrograms current="stem-preschool" theme="light" testid="stem-related-programs" />

      <Footer />

      {/* ── Download Brochure Modal ── */}
      {showBrochureModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Download Preschool STEM Brochure"
          data-testid="stem-brochure-modal"
          onClick={() => setShowBrochureModal(false)}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-3xl bg-white p-6 sm:p-8 shadow-2xl border border-slate-200"
          >
            <button
              type="button"
              onClick={() => setShowBrochureModal(false)}
              aria-label="Close brochure modal"
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="icse-script text-[#DC2626] text-2xl">2026–27 curriculum guide</div>
            <h3 className="text-xl sm:text-2xl font-black text-[#0A1F44] mt-0.5">Download Brochure</h3>
            <p className="text-xs text-slate-600 mt-1">
              Enter your details to get the Preschool STEM (Jr. KG &amp; Sr. KG) brochure.
            </p>

            {brochureDone ? (
              <div className="mt-5 rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-center" data-testid="stem-brochure-done">
                <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto mb-2" />
                <div className="font-black text-sm text-[#0A1F44]">Thank you! Your request is confirmed.</div>
                <p className="text-xs text-slate-600 mt-1">
                  Our team will share the Preschool STEM Brochure PDF directly on your email/WhatsApp shortly.
                </p>
              </div>
            ) : (
              <form onSubmit={handleBrochureSubmit} className="mt-5 space-y-3" data-testid="stem-brochure-form">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Your Name *</label>
                  <input
                    type="text"
                    required
                    value={brochureForm.name}
                    onChange={(e) => setBrochureForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Full Name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0A1F44] outline-none focus:border-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">School / Preschool Name *</label>
                  <input
                    type="text"
                    required
                    value={brochureForm.school_name}
                    onChange={(e) => setBrochureForm((p) => ({ ...p, school_name: e.target.value }))}
                    placeholder="e.g. Little Explorers Preschool"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0A1F44] outline-none focus:border-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    value={brochureForm.phone}
                    onChange={(e) => setBrochureForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="10-digit mobile number"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0A1F44] outline-none focus:border-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={brochureForm.email}
                    onChange={(e) => setBrochureForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="name@preschool.in"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0A1F44] outline-none focus:border-[#DC2626]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={brochureSubmitting}
                  data-testid="stem-brochure-submit"
                  className="w-full icse-btn primary justify-center mt-2"
                >
                  <Download className="w-4 h-4" />
                  {brochureSubmitting ? 'Submitting...' : 'Download Brochure'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
