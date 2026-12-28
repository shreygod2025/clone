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
import { useNavigate } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import {
  Sparkles, Brain, Lightbulb, Users, TrendingUp,
  FlaskConical, Cog, Palette, Calculator,
  BookOpen, Package, BookOpenText, UserCog, ClipboardCheck, Trophy, HeadphonesIcon, LineChart,
  Beaker, Zap, Blocks, Bot, ArrowRight, GraduationCap, CheckCircle2,
  ShieldCheck, Award, School, MapPin, Heart, Star, Compass, Target, Play, Layers, Calendar
} from 'lucide-react';

import Footer from '../../components/Footer';
import LMSSection from '../../components/school/LMSSection';
import SchoolBreadcrumbs from '../../components/school/SchoolBreadcrumbs';
import SchoolRelatedPrograms from '../../components/school/SchoolRelatedPrograms';
import SchoolFaqSection from '../../components/school/SchoolFaqSection';
import useSchoolPageSeo from '../../components/school/useSchoolPageSeo';
import { SchoolTeacherEmpowerment, SchoolGrowthPath } from '../../components/school/SchoolLandingSharedTail';
import { RbAboutOLL, RbRealSchools } from '../../components/school/RbTrustSections';
import { RbAllShowcaseSections } from '../../components/school/RbShowcaseSections';
import { submitSchoolInquiry } from '../../utils/schoolInquiry';

const SESSION_FLOW = [
  { step: '01', time: '8 mins', title: 'Story & Wonder Hook', desc: 'Facilitator sparks curiosity with a real-world question — zero slides or screens needed.', color: '#DC2626' },
  { step: '02', time: '16 mins', title: 'Tactile Child-Safe Build', desc: 'Small pairs assemble Science bottles, Paper Circuits, Coding Bot mazes, or Lego gears.', color: '#2563EB' },
  { step: '03', time: '10 mins', title: 'Test, Observe & Tweak', desc: 'Young learners press, light up, steer & debug through joyful trial and discovery.', color: '#059669' },
  { step: '04', time: '6 mins', title: 'Show-and-Tell + Home Snapshot', desc: 'Kids present what they built while teachers log weekly parent portfolio updates.', color: '#D97706' },
];
const OLL_LOGO_COLOR =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const CANONICAL_PATH = '/school/stem-preschool';
const OG_IMAGE = 'https://oll.co/franchise/hero-kid.webp';

const HERO_SLIDES = [
  {
    badge: 'Jr. KG & Sr. KG · Ages 3–5',
    tag: 'Module 01 · Hands-On Discovery',
    title: 'Small Hands, Big Ideas',
    subtitle: 'Science Experiments, Magnetism, Optics & Everyday Physics',
    src: '/franchise/hero-kid.webp',
    highlight: 'STEM.org Accredited',
    edition: '2026–27 Curriculum',
  },
  {
    badge: 'Screen-Free Coding Bot',
    tag: 'Module 02 · Grid & Draw Modes',
    title: 'Path Mode & Shape Drawing',
    subtitle: 'Tactile directional buttons, mazes & geometric drawing on paper',
    src: '/franchise/build-kid.webp',
    highlight: 'No Screens Needed',
    edition: '16 Projects / Grade',
  },
  {
    badge: 'Paper Circuits & Lego',
    tag: 'Module 03 · Safe Early Making',
    title: 'Circuits, Towers & Mechanisms',
    subtitle: '3V coin-cell LED crafts, traffic lights & earthquake-safe Lego towers',
    src: '/franchise/eco-kids.webp',
    highlight: 'NEP 2020 ECCE',
    edition: '1:1 Kit Ratio',
  },
];

const EARLY_BENEFITS = [
  { Icon: Brain, title: 'Develops Curiosity', body: 'Children explore why magnets pull, how sound travels, and how light bends at their peak curiosity age.', color: '#DC2626', tint: '#FEE2E2' },
  { Icon: Award, title: 'Builds Confidence', body: 'Completing a working circuit or navigating a coding car gives 3–5 year olds genuine pride.', color: '#2563EB', tint: '#DBEAFE' },
  { Icon: Sparkles, title: 'Sparks Creativity', body: 'Open-ended Lego engineering and craft circuits turn imagination into tangible creations.', color: '#8B5CF6', tint: '#EDE9FE' },
  { Icon: Target, title: 'Enhances Focus', body: 'Step-by-step hands-on builds strengthen attention span, sequencing, and fine motor control.', color: '#EA580C', tint: '#FFEDD5' },
  { Icon: Lightbulb, title: 'Strengthens Problem Solving', body: 'Maze navigation and stability challenges nurture early logical thinking without screen fatigue.', color: '#059669', tint: '#D1FAE5' },
];

const PILLARS = [
  { Icon: FlaskConical, label: 'Science', desc: 'Magnetism, sound waves, optics & fluid pressure', color: '#EC4899' },
  { Icon: Lightbulb, label: 'Technology', desc: 'Screen-free programmable bots & safe 3V circuits', color: '#F59E0B' },
  { Icon: Cog, label: 'Engineering', desc: 'Towers, bridges, sails & mechanical latches', color: '#EA580C' },
  { Icon: Palette, label: 'Art', desc: 'Scenery drawing, optical illusions & craft LEDs', color: '#8B5CF6' },
  { Icon: Calculator, label: 'Maths', desc: 'Grid counting, symmetry, patterns & geometry', color: '#059669' },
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

const SPOTLIGHT_BUILDS = [
  {
    grade: 'Jr. KG · Coding Bot',
    title: 'Grid Mode vs Draw Mode Car',
    steps: ['Switch mode button on car', 'Tap Forward / Left / Right keys', 'Press Go! to navigate A → B → C'],
    color: '#059669',
  },
  {
    grade: 'Sr. KG · Paper Circuits',
    title: '3-LED Working Traffic Light',
    steps: ['Arrange Red, Yellow & Green LEDs', 'Connect copper tape paths safely', 'Power with 3V coin cell & test signals'],
    color: '#2563EB',
  },
  {
    grade: 'Sr. KG · Creative Circuit',
    title: 'Illuminated Lightning-Bolt Craft',
    steps: ['Trace lightning bolt on cardstock', 'Mount LED & coin cell behind card', 'Press switch to glow on stage'],
    color: '#DC2626',
  },
  {
    grade: 'Sr. KG · Lego Engineering',
    title: 'Earthquake Tower Challenge',
    steps: ['Build wide interlocking foundation', 'Add cross-braced wall layers', 'Test stability on shake table'],
    color: '#EA580C',
  },
];

const OFFERINGS = [
  { Icon: BookOpen, title: 'Structured Curriculum', body: 'Age-graded Jr. KG & Sr. KG lesson plans mapped to NEP 2020 ECCE & play.' },
  { Icon: Package, title: 'Hands-on Preschool Kits', body: 'Child-safe, non-toxic kits delivered ready for every classroom.' },
  { Icon: BookOpenText, title: 'Interactive Picture Books', body: 'Big, colorful, story-first student workbooks with step-by-step visuals.' },
  { Icon: UserCog, title: 'Teacher Empowerment', body: 'Weekly training, lesson prep & STEM.org educator certification.' },
  { Icon: ClipboardCheck, title: 'Assessment & Rubrics', body: 'Play-friendly skill observation rubrics & term completion certificates.' },
  { Icon: Trophy, title: 'Parent Showcase Days', body: 'Annual Little Innovators STEAM Fair that delights preschool parents.' },
  { Icon: HeadphonesIcon, title: 'Dedicated Academic Support', body: 'Dedicated relationship manager with fast WhatsApp & video assistance.' },
  { Icon: LineChart, title: 'LMS & Parent Updates', body: 'Progress tracker for school heads and joyful milestone updates for parents.' },
];

const FAQS = [
  {
    q: 'What age groups is the OLL STEM Preschool program designed for?',
    a: 'The program is tailored specifically for early learners aged 3 to 5 years across Junior KG (ages 3–4) and Senior KG (ages 4–5), with 16 structured, play-based STEAM projects in each grade.',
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
    a: 'It directly aligns with the NEP 2020 Early Childhood Care and Education (ECCE) framework emphasizing experiential, play-based, discovery-oriented learning across Science, Technology, Engineering, Art, and Maths.',
  },
  {
    q: 'What happens after Senior KG? Can students continue into Grade 1?',
    a: 'Yes! Students seamlessly graduate into OLL’s Robotics Foundations, Future Skills (4-in-1), and Advance Robotics programs from Grade 1 to Grade 10.',
  },
];

export default function StemPreschoolLanding() {
  const navigate = useNavigate();
  const [heroIdx, setHeroIdx] = useState(0);
  const [activeGrade, setActiveGrade] = useState('jrkg');
  const [form, setForm] = useState({
    school_name: '',
    contact_name: '',
    phone: '',
    email: '',
    city: '',
    grades: 'Jr. KG & Sr. KG',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useSchoolPageSeo({
    idPrefix: 'stem-preschool',
    canonicalPath: CANONICAL_PATH,
    title: 'STEM Preschool Curriculum (Jr. KG & Sr. KG · Ages 3–5) | OLL',
    description:
      'Bring screen-free STEAM learning to your preschool. 16 hands-on projects each in Jr. KG & Sr. KG across Science, Coding Bot, Paper Circuits & Lego. NEP 2020 aligned.',
    keywords:
      'STEM preschool curriculum, STEAM for preschool India, Jr KG Sr KG robotics, coding bot for preschoolers, paper circuits kindergarten, Lego construction preschool, NEP 2020 ECCE STEAM, OLL preschool program',
    ogTitle: 'STEM Preschool Curriculum (Jr. KG & Sr. KG) — Small Hands, Big Ideas | OLL',
    ogDescription:
      'Hands-on, screen-free STEAM curriculum for ages 3–5: Science Experiments, Coding Bot, Paper Circuits & Lego Construction with kits and teacher training.',
    ogImage: OG_IMAGE,
    ogImageAlt: 'Preschool student building hands-on STEAM projects with OLL',
    courseSchema: {
      name: 'STEM Preschool Curriculum (Jr. KG & Sr. KG)',
      description:
        'Screen-free STEAM curriculum for Junior KG & Senior KG (ages 3–5) covering Science Experiments, Coding Bot, Paper Circuits, and Lego Construction.',
      educationalLevel: 'Preschool (Junior KG & Senior KG, Ages 3–5)',
      teaches: ['Early Science', 'Screen-Free Coding', 'Paper Circuits', 'Lego Engineering', 'STEAM Problem Solving'],
      hasCourseInstance: [{ '@type': 'CourseInstance', courseMode: 'onsite', location: 'India' }],
    },
    serviceSchema: {
      name: 'Turnkey STEM Preschool Partnership Program',
      serviceType: 'Early Childhood STEAM Curriculum & Kit Supply',
      description: 'Child-safe screen-free preschool STEAM kits, illustrated teacher manuals, educator certification, and LMS tracking.',
    },
    productSchema: {
      name: 'OLL STEM Preschool Classroom STEAM Kits (Jr. KG & Sr. KG)',
      description: '16 hands-on projects per grade across Science Experiments, Coding Bot, Paper Circuits, and Lego Construction.',
      image: [OG_IMAGE],
      category: 'Preschool STEAM Curriculum & Kits',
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
  const currentCurriculum = GRADE_CURRICULA[activeGrade];

  const handleChange = (e) => setForm((p) => ({ ...p, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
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
        source: 'stem-preschool-landing',
        notes: `Preschool grades: ${form.grades}. City: ${form.city || 'N/A'}. Message: ${form.message || 'None'}`,
      });
      setSubmitted(true);
      toast.success('Partnership demo request received! Our preschool specialist will contact you shortly.');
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

      {/* ── Sticky Pill Nav (desktop/tablet) ── */}
      <nav className="fixed top-3 left-0 right-0 z-50 px-3 hidden sm:block" data-testid="stem-nav" aria-label="Primary">
        <div className="icse-nav-pill">
          <a href="/" className="flex items-center gap-3">
            <img src={OLL_LOGO_COLOR} alt="OLL — STEM Preschool Partner" className="h-9 sm:h-10 w-auto" />
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-widest text-[#0A1F44] border-l border-slate-200 pl-3 leading-tight">
              STEM Preschool<br />Jr. KG &amp; Sr. KG (Ages 3–5)
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#modules" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Modules
            </a>
            <a href="#curriculum" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              Jr &amp; Sr KG Syllabus
            </a>
            <a href="#lms" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              LMS
            </a>
            <a href="#inquiry" className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }} data-testid="stem-nav-cta">
              Partner with OLL <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </nav>

      {/* ── Visible Breadcrumbs ── */}
      <div style={{ paddingTop: 'clamp(1.25rem, 6vw, 5.25rem)' }}>
        <SchoolBreadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'For Schools', href: '/school-offerings' },
            { label: 'STEM Preschool (Jr. KG & Sr. KG)' },
          ]}
          schemaId="stem-preschool-breadcrumbs-schema"
          testid="stem-breadcrumbs"
        />
      </div>

      {/* ── HERO SECTION ── */}
      <section className="relative overflow-hidden pt-4 pb-16 sm:pt-8 sm:pb-20 px-4 sm:px-6 lg:px-8" data-testid="stem-hero">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-[420px] h-[420px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #DC2626 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-14 -right-24 w-[420px] h-[420px] rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #2563EB 0%, transparent 70%)' }}
        />
        <div className="max-w-7xl mx-auto relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            {/* Hero Left */}
            <div className="lg:col-span-7 space-y-5">
              <div className="icse-script text-[#DC2626] text-3xl -mb-2">small hands, big ideas</div>
              <div className="inline-flex items-center gap-2 rounded-full bg-red-50 border border-red-200 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#DC2626]">
                <Award className="w-4 h-4" /> STEM.org Accredited · NEP 2020 ECCE Aligned
              </div>

              <h1 className="icse-hero-h text-[#0A1F44]" style={{ fontSize: 'clamp(2.5rem, 6vw, 4.4rem)' }}>
                STEM Preschool
                <span className="block text-[#DC2626]">Jr. KG &amp; Sr. KG</span>
              </h1>

              <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-2xl">
                Bring <strong className="text-[#0A1F44]">100% screen-free STEAM learning</strong> to ages 3 to 5.
                With hands-on Science Experiments, tactile Coding Bots, safe Paper Circuits, and Lego Construction,
                children <span className="icse-script text-2xl sm:text-3xl text-[#0A1F44] px-1">Think, Build, Create &amp; Innovate</span> every week.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="#inquiry"
                  className="icse-btn primary"
                  data-testid="stem-hero-cta"
                >
                  Partner with OLL <ArrowRight className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => navigate('/school?product=stem-preschool&source=stem-preschool-landing')}
                  className="icse-btn outline"
                  data-testid="stem-hero-demo"
                >
                  Book a School Demo
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
                {[
                  '100% Screen-Free',
                  '16 Projects / Grade',
                  'Child-Safe Kits Included',
                  'Teacher Training & LMS',
                ].map((txt) => (
                  <div key={txt} className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <span>{txt}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Hero Right: Floating Showcase Card */}
            <div className="lg:col-span-5 relative" data-testid="stem-hero-card">
              <div
                className="absolute -inset-4 rounded-[36px] opacity-30 blur-2xl pointer-events-none icse-anim-spin"
                style={{ background: 'conic-gradient(from 0deg, #DC2626, #2563EB, #8B5CF6, #059669, #DC2626)' }}
              />
              <div className="relative bg-white rounded-[30px] p-4 sm:p-5 border border-slate-200 shadow-2xl icse-anim-float">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="inline-flex items-center gap-1.5 bg-[#0A1F44] text-white px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest">
                    <GraduationCap className="w-3.5 h-3.5 text-[#FCA5A5]" />
                    {activeSlide.badge}
                  </span>
                  <span className="text-[11px] font-black text-slate-400 tabular-nums">
                    0{heroIdx + 1} / 0{HERO_SLIDES.length}
                  </span>
                </div>

                <div className="relative rounded-2xl overflow-hidden w-full h-[320px] sm:h-[360px] bg-slate-100">
                  <img
                    src={activeSlide.src}
                    alt={activeSlide.title}
                    fetchPriority="high"
                    decoding="sync"
                    width="540"
                    height="360"
                    className="w-full h-full object-cover transition-all duration-500"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <div className="icse-script text-[#FCA5A5] text-xl leading-none">
                      Learn · Play · Discover · Grow
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-black uppercase tracking-widest text-[#DC2626]">
                      {activeSlide.tag}
                    </div>
                    <div className="text-[#0A1F44] font-black text-base truncate">{activeSlide.title}</div>
                    <div className="text-xs text-slate-500 truncate italic">{activeSlide.subtitle}</div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <span className="inline-block bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase px-2.5 py-1 rounded-full">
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
        </div>
      </section>

      {/* ── TRUST STATS BAR ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { num: '400+', label: 'Partner Schools Across India', Icon: School, color: '#DC2626' },
            { num: '1,57,500+', label: 'Young Learners Impacted', Icon: Users, color: '#2563EB' },
            { num: '1,250+', label: 'Educators Certified', Icon: Award, color: '#059669' },
            { num: '35+ Cities', label: 'Pan-India Presence', Icon: MapPin, color: '#D97706' },
          ].map((st) => (
            <div
              key={st.label}
              className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-3.5 shadow-sm"
            >
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ background: `${st.color}15`, color: st.color }}
              >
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

      {/* ── 5 EARLY STEAM BENEFITS ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="icse-script text-[#DC2626] text-3xl mb-1">curious minds · brighter futures</div>
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626] bg-red-50 border border-red-200 px-3 py-1 rounded-full">
            Learn. Play. Discover. Grow Every Day!
          </span>
          <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44] mt-3">
            Why Introduce STEAM in <span className="text-[#DC2626]">Preschool?</span>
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

      {/* ── 5 PILLARS OF STEAM ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
        <div
          className="rounded-3xl p-6 sm:p-10 relative overflow-hidden text-white"
          style={{ background: 'linear-gradient(135deg, #0A1F44 0%, #1E3A5F 100%)' }}
          data-testid="stem-pillars"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-8">
            <div>
              <div className="icse-script text-[#FCA5A5] text-2xl">holistic early foundation</div>
              <h2 className="rb-h2 text-2xl sm:text-4xl mt-1">
                The 5 Pillars of <span className="text-[#FCA5A5]">STEAM</span>
              </h2>
            </div>
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-white/75">
              Science · Technology · Engineering · Art · Maths
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {PILLARS.map(({ Icon, label, desc, color }) => (
              <div key={label} className="rounded-2xl bg-white/95 p-5 text-center shadow-lg">
                <div
                  className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-3"
                  style={{ background: `${color}15`, border: `2px solid ${color}35` }}
                >
                  <Icon className="w-7 h-7" style={{ color }} />
                </div>
                <div className="font-black text-base text-[#0A1F44]">{label}</div>
                <p className="text-xs text-slate-600 mt-1 leading-snug">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 4 STEAM LEARNING MODULES ── */}
      <section id="modules" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between mb-8 gap-3">
          <div>
            <div className="icse-script text-[#DC2626] text-3xl -mb-1">4 joyful tracks</div>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44]">
              Our <span className="text-[#DC2626]">STEAM</span> Learning Modules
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
                <img src={m.image} alt={m.imageAlt} className="w-full h-full object-cover" loading="lazy" />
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
              <a
                href="#inquiry"
                className="inline-flex items-center gap-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white px-5 py-3 text-xs font-extrabold uppercase tracking-wider flex-shrink-0"
              >
                Request Kit Sample <ArrowRight className="w-4 h-4" />
              </a>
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

          {/* Spotlight Hands-On Builds */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SPOTLIGHT_BUILDS.map((b) => (
              <div key={b.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <span className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: b.color }}>
                  {b.grade}
                </span>
                <h4 className="font-black text-base text-[#0A1F44] mt-1 mb-3">{b.title}</h4>
                <ol className="space-y-1.5 text-xs text-slate-600">
                  {b.steps.map((s, idx) => (
                    <li key={s} className="flex items-start gap-2">
                      <span className="font-black text-[#0A1F44]">0{idx + 1}.</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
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

        {/* Inside a 40-Min Screen-Free Preschool Session */}
        <div className="mt-14 rounded-3xl bg-slate-50 border border-slate-200 p-6 sm:p-8" data-testid="stem-session-flow">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
            <div>
              <div className="icse-script text-[#2563EB] text-2xl -mb-0.5">effortless classroom routine</div>
              <h3 className="text-xl sm:text-2xl font-black text-[#0A1F44]">Inside a 40-Minute Screen-Free Session</h3>
            </div>
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full self-start">
              Zero Screens · Child-Safe Materials
            </span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SESSION_FLOW.map((s) => (
              <div key={s.step} className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="text-xs font-black px-2.5 py-0.5 rounded-full text-white" style={{ background: s.color }}>
                    Step {s.step}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500">{s.time}</span>
                </div>
                <div className="font-extrabold text-sm text-[#0A1F44]">{s.title}</div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── INLINE PARTNERSHIP & KIT DEMO FORM ── */}
      <section id="inquiry" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 scroll-mt-24">
        <div
          className="rounded-[2rem] p-6 sm:p-10 text-white shadow-2xl"
          style={{ background: 'linear-gradient(135deg, #0A1F44 0%, #111827 100%)' }}
        >
          <div className="text-center max-w-xl mx-auto mb-8">
            <div className="icse-script text-[#FCA5A5] text-3xl mb-1">let’s build brighter beginnings</div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-red-300 bg-red-500/20 px-3 py-1 rounded-full">
              Preschool Partnership Demo
            </span>
            <h2 className="rb-h2 text-2xl sm:text-4xl mt-3">Bring STEM Preschool to Your Campus</h2>
            <p className="text-sm text-white/75 mt-2 italic">
              Request a free sample kit walkthrough, Jr. KG &amp; Sr. KG workbooks preview, and pricing tailored to your student strength.
            </p>
          </div>

          {submitted ? (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400 p-8 text-center">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto mb-3" />
              <h3 className="text-xl font-black">Demo Request Received!</h3>
              <p className="text-sm text-white/85 mt-1">
                Our preschool academic advisor will connect with you within 24 hours.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" data-testid="stem-inquiry-form">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">Preschool / School Name *</label>
                  <input
                    type="text"
                    name="school_name"
                    required
                    value={form.school_name}
                    onChange={handleChange}
                    placeholder="e.g. Little Explorers Preschool"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">Principal / Center Head Name</label>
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
                  <label className="block text-xs font-bold text-slate-300 mb-1">City</label>
                  <input
                    type="text"
                    name="city"
                    value={form.city}
                    onChange={handleChange}
                    placeholder="e.g. Mumbai, Pune, Bengaluru"
                    className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/40 text-sm outline-none focus:border-[#FCA5A5]"
                  />
                </div>
              </div>
              <div className="text-center pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="stem-inquiry-submit"
                  className="icse-btn primary"
                >
                  {submitting ? 'Submitting...' : 'Request Preschool Sample & Demo'} <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* ── LMS, TEACHER EMPOWERMENT, ABOUT & SCHOOLS ── */}
      <div id="lms" className="scroll-mt-24">
        <LMSSection
          scriptClass="rb-hand"
          displayClass="rb-h2"
          lightClass="rb-serif"
          eyebrowText="live analytics & resources"
          testid="stem-lms"
        />
      </div>

      <SchoolTeacherEmpowerment />
      <RbAllShowcaseSections />
      <div id="about" className="scroll-mt-24" data-testid="stem-about">
        <RbAboutOLL />
      </div>
      <div id="schools" className="scroll-mt-24" data-testid="stem-schools">
        <RbRealSchools />
      </div>

      <SchoolGrowthPath />

      <SchoolFaqSection
        faqs={FAQS}
        title="STEM Preschool FAQs"
        subtitle="Answers for preschool owners, principals, and early-years coordinators."
        testid="stem-faq"
      />

      <SchoolRelatedPrograms current="stem-preschool" theme="light" testid="stem-related-programs" />

      <Footer />

      {/* ── Mobile-only sticky bottom CTA ── */}
      <div className="icse-mobile-cta" data-testid="stem-mobile-cta">
        <a href="#curriculum" className="icse-btn outline">
          Syllabus
        </a>
        <a href="#inquiry" className="icse-btn primary">
          Partner with OLL <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
