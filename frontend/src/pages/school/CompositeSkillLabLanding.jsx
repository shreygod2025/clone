/**
 * OLL Composite Skill Lab (CSL) Landing Page
 * Mandated as per CBSE Circular Skill-75/2024 · NEP 2020 & NCF-SE 2023 (Grades 6–10).
 */

import { useState, useEffect } from 'react';
import { toast, Toaster } from 'sonner';
import {
  ArrowRight, Download, ShieldCheck, Cpu, CheckCircle2, Sparkles, BookOpen,
  Award, School, Leaf, Hammer, Stethoscope, ShoppingBag, Wrench, Check,
  Clock, Layers, Shield, Maximize2, X, UtensilsCrossed, Scissors, HardHat, Landmark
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

const CSL_ROOM_LAYOUTS = {
  single: {
    label: 'Single 600 sq ft Hall',
    badge: 'Standard CBSE Option A',
    bays: ['Hydroponics & Life Forms Zone (150 sq ft)', 'Electronics, 3D & Mechatronics Bay (250 sq ft)', 'Apparel, Carpentry & Healthcare Pod (200 sq ft)'],
    capacity: '40 students / period · 8 modular worktables',
    img: '/school/composite/csl_page_1.webp',
  },
  split: {
    label: 'Split 2 × 400 sq ft Labs',
    badge: 'Parallel Grades Option B',
    bays: ['Lab 1 (400 sq ft): Agriculture, Food & Healthcare Services', 'Lab 2 (400 sq ft): Carpentry, Electronics, 3D & Apparel Stations'],
    capacity: 'Up to 60 students across 2 rooms simultaneously',
    img: '/school/composite/csl_page_4.webp',
  },
};

const CANONICAL_PATH =
  '/school/composite-skill-lab-cbse-skill-education-grades-6-to-10';

const BROCHURE_PDF_URL =
  'https://drive.google.com/uc?export=download&id=1GNsJkhDyrDGzWxUwUORgQRDXBtLQsr3J';
const BROCHURE_NAME =
  'OLL-Composite-Skill-Lab-Brochure.pdf';

const CSL_GRADE_PLANS = [
  {
    grade: 'Grade 6',
    schedule: '165 Periods × 40 Min (110 Hours / Year)',
    modules: [
      { name: 'School Kitchen Garden', periods: '50 Periods', sector: 'Life Forms' },
      { name: 'Maker Skills Workshop', periods: '50 Periods', sector: 'Machines & Materials' },
      { name: 'Cooking Without Fire', periods: '50 Periods', sector: 'Life Forms / Nutrition' },
      { name: 'Kaushal Mela + Assessment', periods: '15 Periods', sector: 'Capstone Showcase' },
    ],
    alternates: 'Alternates: Biodiversity Register · Animation & Games (Scratch) · School Museum',
  },
  {
    grade: 'Grade 7',
    schedule: '132 Periods × 50 Min (110 Hours / Year)',
    modules: [
      { name: 'Plant Nursery Management', periods: '50 Periods', sector: 'Life Forms' },
      { name: 'Tie & Dye Textile Craft', periods: '50 Periods', sector: 'Machines & Materials' },
      { name: 'Family Health Handbook', periods: '50 Periods', sector: 'Human Services' },
      { name: 'Kaushal Mela + Assessment', periods: '15 Periods', sector: 'Capstone Showcase' },
    ],
    alternates: 'Alternates: School Habitat Garden · AI Assistant · Storytime with Puppets',
  },
  {
    grade: 'Grade 8',
    schedule: '165 Periods × 40 Min (110 Hours / Year)',
    modules: [
      { name: 'Hydroponics NFT & DWC Farming', periods: '54 Periods', sector: 'Life Forms' },
      { name: 'Home Automation (Arduino, Relays & Sensors)', periods: '66 Periods', sector: 'Machines & Materials' },
      { name: 'Carpentry / Bamboo Craft & Enterprise', periods: '30 Periods', sector: 'Skill Integration' },
      { name: 'Kaushal Mela + Practical Assessment', periods: '15 Periods', sector: 'Capstone Showcase' },
    ],
    alternates: 'Aligned to NCERT Kaushal Bodh & 62-Activity Multi-Sector Bank',
  },
  {
    grade: 'Grade 9',
    schedule: '165 Periods × 40 Min (110 Hours / Year)',
    modules: [
      { name: 'Agriculture & Precision Gardening', periods: '48 Periods', sector: 'Life Forms' },
      { name: 'Electronics, PCB Soldering & Industry 4.0 IoT', periods: '42 Periods', sector: 'Machines & Materials' },
      { name: 'Healthcare, Vitals & CPR Training', periods: '40 Periods', sector: 'Human Services' },
      { name: 'Industry Exposure & Evaluation', periods: '12 Periods', sector: 'Field Immersion' },
    ],
    alternates: 'Vocational Track Readiness mapped to CBSE Skill Modules',
  },
  {
    grade: 'Grade 10',
    schedule: '132 Periods × 50 Min (110 Hours / Year)',
    modules: [
      { name: 'Food Production & FSSAI Hygiene Basics', periods: '40 Periods', sector: 'Life Forms' },
      { name: 'Apparel & Fashion Design Prototyping', periods: '40 Periods', sector: 'Machines & Materials' },
      { name: 'Retail, GST POS Billing & School Mart Day', periods: '42 Periods', sector: 'Human Services' },
      { name: 'Industry Exposure & Board Assessment', periods: '12 Periods', sector: 'Field Immersion' },
    ],
    alternates: 'Alternates: Carpentry & Joinery · AV/VC & Media Production Studio',
  },
];

const CSL_FAQS = [
  {
    q: 'Why is the Composite Skill Lab mandatory under CBSE Circular Skill-75/2024?',
    a: 'CBSE Circular Skill-75/2024 mandates a Composite Skill Lab (CSL) for Classes 6–12 aligned with NEP 2020 and NCF-SE 2023 so every student receives 110 hours/year of multi-sector hands-on vocational exposure across Life Forms, Machines & Materials, and Human Services.',
  },
  {
    q: 'What room size and infrastructure are required for a CBSE Composite Skill Lab?',
    a: 'Per CBSE norms, schools need either one room of minimum 600 sq ft (for Classes 6–12) or two rooms of minimum 400 sq ft each (Classes 6–10 and 11–12), accommodating 25–40 students with proper ventilation, sink/drainage, electrical points, and 2 clear walls for tool pegboards.',
  },
  {
    q: 'Can our school use an existing ATL, IT Lab, or Home Science Lab as our Composite Skill Lab?',
    a: 'Yes, existing non-grant IT, Home Science, or Tinkering spaces can be leveraged alongside CSL, except laboratories funded by special government or CBSE grants cannot be converted into the Composite Skill Lab.',
  },
  {
    q: 'What equipment and consumables are supplied by OLL?',
    a: 'OLL delivers all 8 turnkey lists: Lab Safety & PPE, Agriculture & Hydroponics, Food Production, AI/IoT/Robotics (Arduino, ESP32, multimeters, soldering), Apparel & Block Printing, Carpentry & Woodworking, Healthcare (CPR mannequin, BP/pulse oximeter), Retail POS billing, plus Kaushal Bodh top-up kits.',
  },
  {
    q: 'Are student workbooks, teacher manuals, and assessments included?',
    a: 'Yes. OLL supplies grade-wise student books (Grades 6–10), a 62-activity bank, teacher LMS lesson plans, Kaushal Mela exhibition guides, and teacher training workshops.',
  },
];

const FORMS_OF_WORK = [
  {
    id: 'life-forms',
    num: '01',
    title: 'Work with Life Forms',
    tagline: 'Agritech · Hydroponics · Nutrition · Ecology',
    color: '#16A34A',
    tint: '#DCFCE7',
    Icon: Leaf,
    grades: 'Gr 6 Kitchen Garden → Gr 8 Hydroponics → Gr 10 Food Tech',
    highlights: [
      'Digital soil pH, TDS & moisture diagnostics + NFT hydroponics rack',
      'Cooking without fire & FSSAI food hygiene preparation stations',
      'Drip irrigation piping, vermicompost & seedling nursery beds',
    ],
    img: '/school/composite/csl_page_6.webp',
  },
  {
    id: 'machines-materials',
    num: '02',
    title: 'Machines & Materials',
    tagline: 'AI · IoT · Robotics · Apparel · Carpentry',
    color: '#0284C7',
    tint: '#E0F2FE',
    Icon: Cpu,
    grades: 'Gr 6 Maker Bench → Gr 8 Arduino IoT → Gr 10 CAD & Tailoring',
    highlights: [
      'Arduino UNO, ESP32 Wi-Fi IoT, soldering stations & mobile robotics kits',
      'Electric sewing machines, dressmaker forms & natural block-printing',
      'Carpentry bench vises, hand drills, planes, chisels & bamboo joinery',
    ],
    img: '/school/composite/csl_page_8.webp',
  },
  {
    id: 'human-services',
    num: '03',
    title: 'Work in Human Services',
    tagline: 'Healthcare · CPR Vitals · Retail POS · Enterprise',
    color: '#DC2626',
    tint: '#FEE2E2',
    Icon: Stethoscope,
    grades: 'Gr 7 Family Health → Gr 9 CPR & Vitals → Gr 10 Retail POS Mart',
    highlights: [
      'Adult half-body CPR feedback mannequin, digital BP, glucometer & oximeter',
      'Retail thermal barcode scanner, POS billing counter & GST mock store',
      'Kaushal Mela community showcase, cost accounting & customer feedback',
    ],
    img: '/school/composite/csl_page_10.webp',
  },
];

// Full 8-list CBSE Skill-75/2024 Equipment Breakdown (204+ items total)
const INVENTORY_LISTS = [
  {
    id: 'ai-robotics',
    badge: 'List 4 · 56 Items',
    title: 'AI, IoT, Electronics & Robotics',
    sector: 'Machines & Materials',
    color: '#0284C7',
    tint: '#E0F2FE',
    Icon: Cpu,
    sheetImg: '/school/composite/csl_page_8.webp',
    summary: 'Complete Class 6–10 microcontrollers, sensors, autonomous rover chassis, multimeters, and ESD-safe soldering workbenches.',
    items: [
      'Arduino UNO R3 & Nano Dev Boards (USB cables)',
      'ESP32 Wi-Fi + Bluetooth Dual-Core IoT Boards',
      'Autonomous 2WD & 4WD Mobile Robot Chassis + L298N Drivers',
      'Ultrasonic, IR Obstacle, DHT11, Soil & LDR Sensor Arrays',
      'Digital Multimeters, Non-Contact Voltage Testers & Breadboards',
      'Temperature-Controlled Soldering Stations, Helping Hands & Wire Strippers',
    ],
  },
  {
    id: 'safety-ppe',
    badge: 'List 1 · 10 Items',
    title: 'Mandatory Lab Safety & PPE',
    sector: 'Compliance Foundation',
    color: '#DC2626',
    tint: '#FEE2E2',
    Icon: HardHat,
    sheetImg: '/school/composite/csl_page_6.webp',
    summary: 'Zero-compromise CBSE inspection safety setup protecting 25–40 learners per session across woodworking, heat, and soldering zones.',
    items: [
      'ABC Dry Powder Fire Extinguishers (4 kg wall-mounted)',
      'Fire Retardant Emergency Blankets & Wall Safety Signage',
      'Impact-Resistant Student Safety Goggles (20+ Nos)',
      'Insulated Electrical & Cut-Resistant Workbench Gloves',
      'Comprehensive Trauma & Burn First Aid Kit Cabinet',
      'Heavy-Duty Lab Aprons & Dust Masks for Makers',
    ],
  },
  {
    id: 'agriculture',
    badge: 'List 2 · 25 Items',
    title: 'Agriculture & Hydroponics',
    sector: 'Work with Life Forms',
    color: '#16A34A',
    tint: '#DCFCE7',
    Icon: Leaf,
    sheetImg: '/school/composite/csl_page_6.webp',
    summary: 'Turnkey indoor NFT hydroponics tower, soil health meters, drip irrigation plumbing, and kitchen garden hand tools.',
    items: [
      'Indoor NFT / DWC Hydroponics Grow System with Submersible Pump',
      'Digital Soil pH, Moisture, EC/TDS & Lux Grow Meters',
      'Micro Drip Irrigation Kit (emitters, tubing, inline valves)',
      'Full-Spectrum LED Grow Lights & Coco-Peat Seed Trays',
      'Pruning Shears, Garden Trowels, Hand Forks & Watering Cans',
      'Organic Vermicompost Bins & HD Grow Bags (Grade 6–9)',
    ],
  },
  {
    id: 'food-prod',
    badge: 'List 3 · 38 Items',
    title: 'Food Production & Culinary',
    sector: 'Work with Life Forms',
    color: '#D97706',
    tint: '#FEF3C7',
    Icon: UtensilsCrossed,
    sheetImg: '/school/composite/csl_page_7.webp',
    summary: 'No-fire nutrition and FSSAI-hygiene culinary studio equipping 6 parallel student teams for Grade 6 & Grade 10 food modules.',
    items: [
      'Induction Cooktops & Food-Grade Stainless Prep Vessels',
      'High-Accuracy Digital Kitchen Scales & Measuring Cups',
      'Hand Blenders, Citrus Juicers & Non-Electric Choppers',
      'Color-Coded HDPE Chopping Boards & Ergonomic Chef Knives',
      'Food Thermometer, Digital Timer & pH Food Strip Kit',
      'Chef Aprons, Hairnets, Gloves & FSSAI Hygiene Charts',
    ],
  },
  {
    id: 'apparel',
    badge: 'List 5 · 43 Items',
    title: 'Apparel & Block Printing',
    sector: 'Machines & Materials',
    color: '#7C3AED',
    tint: '#EDE9FE',
    Icon: Scissors,
    sheetImg: '/school/composite/csl_page_9.webp',
    summary: 'From natural tie-dye & wood-block textile prints in Grade 7 to multi-stitch electric tailoring and pattern drafting in Grade 10.',
    items: [
      'Multi-Stitch Electric Sewing Machines with Foot Pedals',
      'Tailoring Dressmaker Forms / Pattern Mannequins',
      'Carved Wooden Hand-Block Printing Stamps & Organic Dyes',
      'Tie & Dye Vat Buckets, Rubber Bands & Soda Ash Fixatives',
      'Steel Pinking Shears, Measuring Tapes, French Curves & Pins',
      'Dry Steam Iron & Padded Folding Press Board',
    ],
  },
  {
    id: 'carpentry',
    badge: 'List 6 · 29 Items',
    title: 'Carpentry & Woodwork',
    sector: 'Machines & Materials',
    color: '#B45309',
    tint: '#FFEDD5',
    Icon: Hammer,
    sheetImg: '/school/composite/csl_page_10.webp',
    summary: 'Maker carpentry stations for pinewood, MDF, and sustainable bamboo prototyping under supervised blade-safety rules.',
    items: [
      'Heavy-Duty Workbench Bench Vises & Quick-Release C-Clamps',
      'Cordless Electric Hand Drill + Twist Wood/Metal Bit Set',
      'Coping Saws, Junior Hacksaws, Mitre Boxes & Block Planes',
      'Bevel-Edge Wood Chisels, Claw Hammers & Rubber Mallets',
      'Try-Squares, Spirit Levels, Steel Rules & Marking Gauges',
      'Wood Rasps, Files, Sanding Blocks & PVA Wood Adhesives',
    ],
  },
  {
    id: 'healthcare',
    badge: 'List 7 · 26 Items',
    title: 'Healthcare, CPR & Vitals',
    sector: 'Work in Human Services',
    color: '#0D9488',
    tint: '#CCFBF1',
    Icon: Stethoscope,
    sheetImg: '/school/composite/csl_page_10.webp',
    summary: 'Clinical vital-signs literacy and emergency first-responder drills with real diagnostic instruments and CPR feedback mannequins.',
    items: [
      'Adult Half-Body CPR Training Mannequin with Depth/Rate Feedback',
      'Digital Automatic BP Monitor & Clinical Aneroid Sphygmomanometer',
      'Fingertip Pulse Oximeters & Non-Contact Infrared Thermometers',
      'Blood Glucometer Kit (lancets & strips), Weight & BMI Stadiometer',
      'Acoustic Stethoscopes, Reflex Hammers & Snellen Eye Charts',
      'WHO First-Aid Reference Posters & Student Health Logbooks',
    ],
  },
  {
    id: 'retail-kaushal',
    badge: 'List 8 · 17 Items',
    title: 'Retail POS & Kaushal Bodh',
    sector: 'Human Services + NCERT',
    color: '#1E3A5F',
    tint: '#E2E8F0',
    Icon: ShoppingBag,
    sheetImg: '/school/composite/csl_page_11.webp',
    summary: 'End-to-end retail entrepreneurship simulation + NCERT Kaushal Bodh consumables kit for annual Kaushal Mela.',
    items: [
      'Wired / Wireless 2D Barcode Scanner & Thermal Receipt Printer',
      'Mock Cash Register Drawer & Shelf Price-Tag Label Gun',
      'Digital Tabletop Weighing Scale for Mock Store Billing',
      'GST Invoice & Inventory Ledger Registers for Student Teams',
      'Kaushal Bodh Activity Consumables Pack (Gr 6–8 62 Activities)',
      'School Exhibition Booth Signage & Customer Survey Standees',
    ],
  },
];

const ROOM_CHECKLIST = [
  '1 Lab (≥ 600 sq ft) for Classes 6–12, OR 2 Labs (≥ 400 sq ft each) for 6–10 & 11–12',
  '25–40 student workbench capacity across 5 modular skill clusters',
  'Sink with water supply + drainage for Food, Hydroponics & Tie-Dye',
  '20A dedicated power sockets + MCB safety breaker & ventilation fan',
  '2 clear wall runs for pegboard tool storage & heavy-duty labeled bins',
  'Non-grant ATL / IT / Home Science rooms can complement CSL setup',
];

export default function CompositeSkillLabLanding() {
  const [gateOpen, setGateOpen] = useState(false);
  const [activeWorkIdx, setActiveWorkIdx] = useState(0);
  const [activeInvIdx, setActiveInvIdx] = useState(0);
  const [selectedGradeIdx, setSelectedGradeIdx] = useState(0);
  const [roomLayoutMode, setRoomLayoutMode] = useState('single');
  const [previewImage, setPreviewImage] = useState(null);

  useSchoolPageSeo({
    idPrefix: 'composite-skill-lab',
    canonicalPath: CANONICAL_PATH,
    title: 'Composite Skill Lab (CSL) for CBSE Schools · Grades 6–10 | OLL',
    description:
      'Turnkey Composite Skill Lab setup compliant with CBSE Circular Skill-75/2024 & NEP 2020. 110 hrs/year multi-sector kits, Grade 6–10 books, Kaushal Bodh & LMS.',
    keywords:
      'Composite Skill Lab CBSE, CBSE Circular Skill-75/2024, CSL setup India, Kaushal Bodh lab setup, CBSE skill education grades 6 to 10, hydroponics school lab, OLL composite skill lab',
    ogTitle: 'CBSE Composite Skill Lab (CSL) Turnkey Setup · Grades 6–10 | OLL',
    ogDescription:
      'Compliant with CBSE Skill-75/2024: Agriculture & Hydroponics, AI/Electronics, Apparel, Carpentry, Healthcare, Retail POS & 110-hr Grades 6–10 curriculum.',
    ogImage: 'https://oll.co/school/composite/csl_page_1.webp',
    ogImageAlt: 'OLL CBSE Composite Skill Lab Setup Blueprint',
    themeColor: '#1D4ED8',
    courseSchema: {
      name: 'CBSE Composite Skill Lab (CSL) Curriculum — Grades 6 to 10',
      description:
        '110 hours/year multi-sector experiential curriculum aligned with CBSE Circular Skill-75/2024, NEP 2020, and NCF-SE 2023.',
      educationalLevel: 'Grades 6 to 10 (CBSE)',
      teaches: ['Hydroponics & Agriculture', 'Electronics & IoT', 'Apparel Design', 'Carpentry', 'Healthcare & First Aid', 'Retail POS'],
    },
    serviceSchema: {
      name: 'Turnkey CBSE Composite Skill Lab Setup & Equipment Supply',
      serviceType: 'School Vocational Lab Setup',
      description: 'Complete 8-list CBSE Skill-75/2024 compliant hardware, safety gear, room layout & teacher training.',
    },
    faqs: CSL_FAQS,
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

  const activeWork = FORMS_OF_WORK[activeWorkIdx];
  const activeInv = INVENTORY_LISTS[activeInvIdx];
  const activeGrade = CSL_GRADE_PLANS[selectedGradeIdx];

  const [form, setForm] = useState({
    school_name: '', contact_name: '', phone: '', email: '', city: '', board: 'CBSE', message: '',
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
        board: form.board,
        offerings: ['Composite Skill Lab (Grades 6-10)'],
        programs: ['CBSE Skill-75/2024 Composite Skill Lab'],
        source: 'composite-skill-lab-landing',
        notes: `Inquiry for CBSE Composite Skill Lab (${CSL_ROOM_LAYOUTS[roomLayoutMode].label}). City: ${form.city || 'N/A'}. Message: ${form.message || 'None'}`,
      });
      setSubmitted(true);
      toast.success('Your Composite Skill Lab demo request has been received!');
    } catch (err) {
      toast.error(err.message || 'Submission failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen relative icse-page"
      style={{ background: '#FAFBFD', color: '#0F1E33', fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif" }}
      data-testid="csl-landing"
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
        .icse-btn.primary { background: #1D4ED8; color: #fff; box-shadow: 0 14px 28px rgba(29,78,216,0.28); }
        .icse-btn.primary:hover { background: #1E40AF; transform: translateY(-1px); }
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
      <nav className="fixed top-3 left-0 right-0 z-50 px-3 hidden sm:block" data-testid="csl-nav">
        <div className="icse-nav-pill">
          <a href="/" className="flex items-center gap-3">
            <img src={OLL_LOGO_COLOR} alt="OLL — CBSE Composite Skill Lab" className="h-9 sm:h-10 w-auto" />
            <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-widest text-[#0A1F44] border-l border-slate-200 pl-3 leading-tight">
              Composite Skill Lab<br />CBSE Skill-75/2024 · Gr 6–10
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#equipment-inventory" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              8 Equipment Lists
            </a>
            <a href="#grade-curriculum" className="hidden lg:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#0A1F44] px-3 py-2 rounded-full hover:bg-slate-100 transition">
              110-Hr Syllabus
            </a>
            <button type="button" onClick={() => setGateOpen(true)} className="hidden md:inline-flex text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8] px-3 py-2 rounded-full hover:bg-blue-50 transition border-none bg-transparent cursor-pointer">
              Brochure PDF
            </button>
            <a href="#setup-consultation" className="icse-btn primary" style={{ padding: '10px 20px', fontSize: '0.72rem' }} data-testid="csl-nav-cta">
              Request Lab Setup <ArrowRight className="w-3.5 h-3.5" />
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
            { label: 'Composite Skill Lab (CBSE Skill-75)' },
          ]}
          theme="light"
          testid="csl-breadcrumbs"
          schemaId="csl-breadcrumb-schema"
        />
      </div>

      {/* ── OPEN EDITORIAL HERO (Zing Rust + Ambient Orbs + Live 3-Work-Forms Switcher) ── */}
      <header className="relative overflow-hidden pt-4 pb-16 sm:pt-8 sm:pb-24 px-4 sm:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-[420px] h-[420px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #3B82F6 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-12 -right-20 w-[440px] h-[440px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #10B981 0%, transparent 70%)' }}
        />

        <div className="max-w-7xl mx-auto relative z-10 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Hero Copy */}
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 bg-blue-50 border border-blue-200 text-[#1D4ED8] px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4" />
              Mandated · CBSE Circular Skill-75/2024
            </div>

            <h1 className="icse-hero-h text-[#0A1F44]" style={{ fontSize: 'clamp(2.5rem, 6vw, 4.4rem)' }}>
              Turnkey CBSE
              <span className="block text-[#1D4ED8]">Composite Skill Lab</span>
            </h1>

            <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-xl">
              <span className="icse-script text-2xl sm:text-3xl text-[#16A34A] mr-1.5">110 hours a year</span>
              of mandatory hands-on vocational mastery across Grades 6–10 — engineered with 204+ inspection-ready tools, NCERT Kaushal Bodh kits, student workbooks &amp; LMS.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <a href="#setup-consultation" className="icse-btn primary" data-testid="csl-hero-cta">
                Get Turnkey Quote &amp; Floorplan <ArrowRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setGateOpen(true)}
                className="icse-btn outline"
                data-testid="csl-hero-brochure-btn"
              >
                <Download className="w-4 h-4" /> Download CBSE Brochure
              </button>
            </div>

            {/* Crisp Key Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
              {[
                { val: '8 Lists', lbl: 'CBSE Skill-75' },
                { val: '204+ Items', lbl: 'Lab Equipment' },
                { val: '62 Activities', lbl: 'Kaushal Bodh' },
                { val: '600 sq ft', lbl: 'Or 2×400 sq ft' },
              ].map((s) => (
                <div key={s.lbl} className="bg-white/90 border border-slate-200 rounded-2xl p-3 shadow-sm">
                  <div className="font-black text-[#0A1F44] text-base sm:text-lg leading-tight">{s.val}</div>
                  <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{s.lbl}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: Interactive "3 NCF-SE Forms of Work" Live Architecture Card */}
          <div className="lg:col-span-6">
            <div className="rounded-[2rem] bg-white border border-slate-200 shadow-[0_28px_70px_rgba(10,31,68,0.12)] overflow-hidden">
              <div className="bg-[#0A1F44] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-white">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-blue-300">NCF-SE 2023 Architecture</div>
                  <div className="text-sm font-bold">Explore the 3 Forms of Work Inside Your Lab</div>
                </div>
                <div className="flex gap-1.5">
                  {FORMS_OF_WORK.map((w, idx) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setActiveWorkIdx(idx)}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition-all cursor-pointer border ${
                        activeWorkIdx === idx
                          ? 'bg-white text-[#0A1F44] border-white'
                          : 'bg-white/10 text-white/80 border-white/20 hover:bg-white/20'
                      }`}
                    >
                      {w.num}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-6 sm:p-7 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0"
                      style={{ background: activeWork.tint, color: activeWork.color }}
                    >
                      <activeWork.Icon className="w-6 h-6" />
                    </div>
                    <div>
                      <span
                        className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full inline-block mb-1"
                        style={{ background: activeWork.tint, color: activeWork.color }}
                      >
                        Form {activeWork.num}
                      </span>
                      <h2 className="text-xl sm:text-2xl font-black text-[#0A1F44] leading-tight">
                        {activeWork.title}
                      </h2>
                    </div>
                  </div>
                </div>

                <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {activeWork.tagline}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs font-bold text-[#0A1F44]">
                  {activeWork.grades}
                </div>

                <ul className="space-y-2.5">
                  {activeWork.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700 leading-snug">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: activeWork.color }} />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewImage({
                        src: activeWork.img,
                        title: `${activeWork.title} — Hardware Blueprint`,
                        caption: activeWork.tagline,
                      })
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] hover:underline bg-transparent border-none cursor-pointer p-0"
                  >
                    <Maximize2 className="w-3.5 h-3.5" /> Preview Official Station Sheet
                  </button>
                  <a
                    href="#equipment-inventory"
                    className="inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-[#0A1F44] hover:text-[#1D4ED8]"
                  >
                    Inspect All 8 Lists <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── CBSE NORMS & 4 TURNKEY PILLARS STRIP ── */}
      <section className="py-10 bg-white border-y border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            { Icon: ShieldCheck, title: 'Inspection-Ready Skill-75', desc: 'Mapped item-by-item to CBSE Circular Skill-75/2024 mandatory lab norms.', color: '#1D4ED8', bg: '#DBEAFE' },
            { Icon: BookOpen, title: 'Grade 6–10 Textbooks', desc: 'Printed student workbooks, teacher manuals, and Kaushal Bodh guides.', color: '#16A34A', bg: '#DCFCE7' },
            { Icon: Wrench, title: 'Setup, Training & Audits', desc: 'Workbench installation, staff upskilling, and yearly consumable replenishment.', color: '#D97706', bg: '#FEF3C7' },
            { Icon: Layers, title: '62-Activity LMS Bank', desc: 'Structured rubrics, Kaushal Mela exhibition templates & project journals.', color: '#7C3AED', bg: '#EDE9FE' },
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

      {/* ── INTERACTIVE 8-LIST CBSE INVENTORY EXPLORER ── */}
      <section id="equipment-inventory" className="py-16 sm:py-20 px-4 sm:px-6" style={{ background: '#FAFBFD' }}>
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.2em] text-[#1D4ED8]">
              <Sparkles className="w-3.5 h-3.5" /> Complete 8-List Supply Scope
            </div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              Every tool mandated under <span className="icse-script text-[#1D4ED8] text-4xl sm:text-5xl">Skill-75/2024</span>
            </h2>
            <p className="text-slate-600 mt-3 text-base">
              Select any CBSE equipment list below to inspect exact hardware clusters, safety standards, and Kaushal Bodh integration.
            </p>
          </div>

          {/* 8 List Selector Pills */}
          <div className="flex flex-wrap justify-center gap-2 mb-8">
            {INVENTORY_LISTS.map((inv, idx) => {
              const active = idx === activeInvIdx;
              return (
                <button
                  key={inv.id}
                  type="button"
                  onClick={() => setActiveInvIdx(idx)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer border"
                  style={{
                    background: active ? inv.color : '#FFFFFF',
                    color: active ? '#FFFFFF' : '#0F1E33',
                    borderColor: active ? inv.color : '#E2E8F0',
                    boxShadow: active ? '0 10px 24px rgba(10,31,68,0.14)' : 'none',
                  }}
                >
                  <inv.Icon className="w-4 h-4" />
                  <span>{inv.title}</span>
                </button>
              );
            })}
          </div>

          {/* Active Inventory Card */}
          <div className="rounded-[2rem] bg-white border border-slate-200 shadow-xl overflow-hidden grid lg:grid-cols-12">
            <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <span
                    className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider"
                    style={{ background: activeInv.tint, color: activeInv.color }}
                  >
                    {activeInv.badge}
                  </span>
                  <span className="text-xs font-bold text-slate-500">{activeInv.sector}</span>
                </div>

                <h3 className="text-2xl sm:text-3xl font-black text-[#0A1F44]">{activeInv.title}</h3>
                <p className="text-slate-600 mt-2 text-sm sm:text-base leading-relaxed">{activeInv.summary}</p>

                <div className="mt-6 grid sm:grid-cols-2 gap-3">
                  {activeInv.items.map((item) => (
                    <div key={item} className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: activeInv.color }} />
                      <span className="text-xs sm:text-sm font-semibold text-[#0F1E33] leading-snug">{item}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-7 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setGateOpen(true)}
                  className="icse-btn primary"
                  style={{ background: activeInv.color, padding: '12px 22px' }}
                >
                  <Download className="w-4 h-4" /> Get Full 204-Item BOM PDF
                </button>
                <span className="text-xs text-slate-500 font-semibold">Includes warranty + CBSE audit checklist</span>
              </div>
            </div>

            <div className="lg:col-span-5 bg-slate-900 p-6 flex flex-col justify-between text-white relative">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-blue-300">CBSE Spec Preview</div>
                <div className="text-sm font-bold text-white/90 mt-1 mb-4">Official Workstation Layout &amp; Kit Reference</div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewImage({ src: activeInv.sheetImg, title: activeInv.title, caption: activeInv.summary })}
                className="group relative rounded-2xl overflow-hidden border border-white/15 bg-slate-800 cursor-pointer p-0 text-left"
              >
                <img
                  src={activeInv.sheetImg}
                  alt={activeInv.title}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-64 sm:h-72 object-cover object-top group-hover:scale-[1.03] transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent flex items-end p-4">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-white/15 backdrop-blur px-3 py-1.5 rounded-full">
                    <Maximize2 className="w-3.5 h-3.5" /> Zoom Specification Sheet
                  </span>
                </div>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── GRADES 6–10 110-HOUR CURRICULUM + CBSE SPACE CHECKLIST ── */}
      <section id="grade-curriculum" className="py-16 sm:py-20 bg-white border-t border-slate-200 px-4 sm:px-6" data-testid="csl-curriculum-matrix">
        <div className="max-w-7xl mx-auto">
          <div className="grid lg:grid-cols-12 gap-10 items-start">
            {/* Grade 6–10 Selector */}
            <div className="lg:col-span-7">
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#1D4ED8] mb-2">Annual Timetable Blueprint</div>
              <h2 className="rb-h2 text-3xl sm:text-4xl text-[#0A1F44] mb-6">
                Grades 6–10 · <span className="icse-script text-[#16A34A] text-4xl">110 hours / year</span> schedule
              </h2>

              <div className="flex flex-wrap gap-2 mb-5">
                {CSL_GRADE_PLANS.map((g, i) => (
                  <button
                    key={g.grade}
                    type="button"
                    onClick={() => setSelectedGradeIdx(i)}
                    data-testid={`csl-grade-tab-${g.grade.toLowerCase().replace(/\s+/g, '-')}`}
                    className={`px-4 py-2 rounded-full text-xs sm:text-sm font-extrabold transition-all cursor-pointer border ${
                      selectedGradeIdx === i
                        ? 'bg-[#0A1F44] text-white border-[#0A1F44] shadow-md'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {g.grade}
                  </button>
                ))}
              </div>

              <div className="rounded-3xl bg-slate-50 border border-slate-200 p-6 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-5 pb-4 border-b border-slate-200">
                  <div className="text-xl font-black text-[#0A1F44]">{activeGrade.grade} Skill Rotation</div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] bg-blue-50 border border-blue-200 px-3 py-1 rounded-full">
                    <Clock className="w-3.5 h-3.5" /> {activeGrade.schedule}
                  </span>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  {activeGrade.modules.map((m) => (
                    <div key={m.name} className="bg-white rounded-2xl p-4 border border-slate-200">
                      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        <span>{m.sector}</span>
                        <span className="text-[#1D4ED8]">{m.periods}</span>
                      </div>
                      <div className="font-bold text-[#0A1F44] text-sm">{m.name}</div>
                    </div>
                  ))}
                </div>

                <p className="mt-4 text-xs text-slate-600 font-semibold">{activeGrade.alternates}</p>
              </div>
            </div>

            {/* CBSE Space & Infrastructure Readiness */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl bg-[#0A1F44] text-white p-6 sm:p-8 shadow-xl space-y-5">
                <div>
                  <div className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.2em] text-emerald-300 mb-2">
                    <School className="w-4 h-4" /> CBSE Room Space Planner
                  </div>
                  <h3 className="text-2xl font-black">CBSE Room Readiness Checklist</h3>
                  <div className="mt-3 inline-flex rounded-xl bg-white/10 p-1 gap-1 w-full">
                    {Object.entries(CSL_ROOM_LAYOUTS).map(([key, cfg]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRoomLayoutMode(key)}
                        className={`flex-1 py-2 px-2.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer border-none ${
                          roomLayoutMode === key ? 'bg-emerald-500 text-[#0A1F44]' : 'bg-transparent text-white/80 hover:text-white'
                        }`}
                      >
                        {cfg.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl bg-white/8 border border-white/15 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="text-emerald-300 uppercase tracking-wider">{CSL_ROOM_LAYOUTS[roomLayoutMode].badge}</span>
                    <span className="text-slate-300">{CSL_ROOM_LAYOUTS[roomLayoutMode].capacity}</span>
                  </div>
                  {CSL_ROOM_LAYOUTS[roomLayoutMode].bays.map((b) => (
                    <div key={b} className="text-xs text-white/90 flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{b}</span>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPreviewImage({ src: CSL_ROOM_LAYOUTS[roomLayoutMode].img, title: CSL_ROOM_LAYOUTS[roomLayoutMode].label, caption: CSL_ROOM_LAYOUTS[roomLayoutMode].capacity })}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300 hover:underline bg-transparent border-none cursor-pointer p-0 pt-1"
                  >
                    <Maximize2 className="w-3.5 h-3.5" /> Preview Floorplan Sheet
                  </button>
                </div>

                <ul className="space-y-2.5">
                  {ROOM_CHECKLIST.map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-100">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <div className="pt-4 border-t border-white/15">
                  <a
                    href="#setup-consultation"
                    className="icse-btn primary w-full justify-center"
                    style={{ background: '#10B981' }}
                  >
                    Book Free 3D Floorplan Review <ArrowRight className="w-4 h-4" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── DARK SETUP CONSULTATION FORM ── */}
      <section
        id="setup-consultation"
        style={{ background: 'linear-gradient(135deg, #0A1F44 0%, #1E293B 100%)', padding: '5rem 1.25rem', color: '#fff' }}
        data-testid="csl-consultation-section"
      >
        <div style={{ maxWidth: 960, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(59,130,246,0.2)',
              color: '#93C5FD', padding: '0.35rem 1rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800,
              letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: '0.75rem',
            }}>
              <Sparkles size={14} /> Schedule Turnkey Assessment
            </span>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-white">
              Set Up Your <span className="icse-script text-amber-300 text-4xl sm:text-5xl">CBSE Composite Skill Lab</span>
            </h2>
            <p style={{ color: '#CBD5E1', marginTop: '0.75rem', maxWidth: 620, marginInline: 'auto', fontSize: '0.98rem' }}>
              Share your school details to receive an itemized CBSE Skill-75/2024 equipment BOM, 3D room layout plan, and principal walkthrough.
            </p>
          </div>

          {submitted ? (
            <div style={{
              background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.18)',
              borderRadius: '1.5rem', padding: '2.5rem', textAlign: 'center',
            }}>
              <CheckCircle2 size={44} style={{ color: '#34D399', margin: '0 auto 1rem' }} />
              <h3 style={{ fontSize: '1.5rem', fontWeight: 800 }}>Consultation Request Confirmed!</h3>
              <p style={{ color: '#CBD5E1', marginTop: '0.5rem' }}>
                Our Academic &amp; Lab Infrastructure Specialist will connect within 24 hours with your customized BOM and floorplan.
              </p>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              style={{
                background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: '1.5rem', padding: '2rem', backdropFilter: 'blur(12px)',
              }}
              data-testid="csl-inquiry-form"
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '1rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>School Name *</label>
                  <input type="text" name="school_name" required value={form.school_name} onChange={handleChange} placeholder="e.g. Delhi Public School"
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>Principal / Coordinator Name</label>
                  <input type="text" name="contact_name" value={form.contact_name} onChange={handleChange} placeholder="Full Name"
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>Phone / WhatsApp *</label>
                  <input type="tel" name="phone" required value={form.phone} onChange={handleChange} placeholder="10-digit mobile number"
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>Official Email</label>
                  <input type="email" name="email" value={form.email} onChange={handleChange} placeholder="principal@school.edu"
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>City / State</label>
                  <input type="text" name="city" value={form.city} onChange={handleChange} placeholder="e.g. Pune, Maharashtra"
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#CBD5E1', marginBottom: '0.35rem' }}>Affiliated Board</label>
                  <select name="board" value={form.board} onChange={handleChange}
                    style={{ width: '100%', padding: '0.85rem 1rem', borderRadius: '0.75rem', background: '#1E293B', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.9rem', outline: 'none' }}>
                    <option value="CBSE">CBSE (Skill-75/2024)</option>
                    <option value="ICSE">ICSE</option>
                    <option value="State Board">State Board</option>
                    <option value="IB / Cambridge">IB / Cambridge</option>
                  </select>
                </div>
              </div>

              <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="csl-submit-btn"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '0.5rem',
                    background: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)',
                    color: '#fff', padding: '1rem 2.5rem', borderRadius: '1rem',
                    fontWeight: 800, fontSize: '1rem', border: 'none', cursor: 'pointer',
                    boxShadow: '0 8px 24px rgba(37, 99, 235, 0.4)', opacity: submitting ? 0.7 : 1,
                  }}
                >
                  {submitting ? 'Submitting...' : 'Request Lab Consultation & Floorplan'} <ArrowRight size={18} />
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      <LMSSection theme="light" scriptClass="icse-script" />
      <SchoolTeacherEmpowerment />
      <SchoolProofSections />
      <SchoolGrowthPath />
      <SchoolDemoCta />
      <SchoolFaqSection
        faqs={CSL_FAQS}
        title="Composite Skill Lab (CSL) FAQs"
        subtitle="CBSE Circular Skill-75/2024 norms, room dimensions, equipment lists, and implementation answers."
        accentColor="#2563EB"
        accentTint="#EFF6FF"
        testid="csl-faq"
      />
      <SchoolRelatedPrograms current="composite-skill-lab" theme="light" />
      <Footer />

      {/* ── Spec Sheet Zoom Lightbox Modal ── */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPreviewImage(null)}
          data-testid="csl-image-lightbox"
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
              <span className="text-xs text-slate-500 font-semibold">Official CBSE Skill-75/2024 Composite Skill Lab Inventory &amp; Specifications</span>
              <button
                type="button"
                onClick={() => { setPreviewImage(null); setGateOpen(true); }}
                className="inline-flex items-center gap-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all border-none cursor-pointer"
              >
                <Download size={14} /> Download Blueprint PDF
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
        title="CBSE Composite Skill Lab (CSL) Brochure"
        offering="Composite Skill Lab (Grades 6-10)"
        program="CBSE Skill-75/2024 Composite Skill Lab"
        source="composite-skill-lab-gate"
        testid="csl-curriculum-gate"
      />

      <div className="icse-mobile-cta" data-testid="csl-mobile-cta">
        <button type="button" onClick={() => setGateOpen(true)} className="icse-btn outline" data-testid="csl-mobile-cta-brochure">
          <Download className="w-3.5 h-3.5" /> Blueprint PDF
        </button>
        <a href="#setup-consultation" className="icse-btn primary" data-testid="csl-mobile-cta-demo">
          Request Setup <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
