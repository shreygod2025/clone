/**
 * OLL Advance Robotics & AI Curriculum & Kits (Grades 3–10) — 2027–28 Edition.
 */

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import {
  ArrowRight, Download, ShieldCheck, Trophy, Cpu, Code2,
  CheckCircle2, Sparkles, Users, BookOpen, Award, Globe,
  Maximize2, X, Zap, Cog, Layers, Radio, PlayCircle
} from 'lucide-react';
import { GRADE_KIT_CATALOG, getKitVideoEmbedUrl } from '../../utils/kitCatalog';

import Footer from '../../components/Footer';
import LMSSection from '../../components/school/LMSSection';
import { SchoolTeacherEmpowerment, SchoolProofSections, SchoolGrowthPath, SchoolDemoCta } from '../../components/school/SchoolLandingSharedTail';
import { RbAllShowcaseSections } from '../../components/school/RbShowcaseSections';
import SchoolBreadcrumbs from '../../components/school/SchoolBreadcrumbs';
import SchoolRelatedPrograms from '../../components/school/SchoolRelatedPrograms';
import CurriculumGateModal from '../../components/school/CurriculumGateModal';
import SchoolFaqSection from '../../components/school/SchoolFaqSection';
import SchoolHeroBackdrop from '../../components/school/SchoolHeroBackdrop';
import SchoolPillNav from '../../components/school/SchoolPillNav';
import '../../components/school/schoolTheme.css';
import useSchoolPageSeo from '../../components/school/useSchoolPageSeo';
import { submitSchoolInquiry } from '../../utils/schoolInquiry';

const OLL_LOGO_COLOR =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const BROCHURE_SHEETS = [
  { src: '/school/advance/advance_page_1.webp', title: '2027–28 Program Cover', tag: 'Overview' },
  { src: '/school/advance/advance_page_2.webp', title: 'US & China STEM Benchmarks', tag: 'Global Parity' },
  { src: '/school/advance/advance_page_3.webp', title: 'Grades 3–5 Snap Mechanics', tag: 'Junior Track' },
  { src: '/school/advance/advance_page_4.webp', title: 'Grades 6–7 Sensors & Arduino', tag: 'Middle Track' },
  { src: '/school/advance/advance_page_5.webp', title: 'Grades 8–9 OLED & IoT Projects', tag: 'Senior Track' },
  { src: '/school/advance/advance_page_6.webp', title: 'Grade 10 ESP32 & Voice AI', tag: 'Capstone Track' },
];

const CANONICAL_PATH =
  '/school/advance-robotics-and-ai-curriculum-books-with-kits-for-grades-3-to-10';
const CURRICULUM_PDF_GDRIVE =
  'https://drive.google.com/uc?export=download&id=1e2m6Aem4wRs-3CSv2NwuA6-p5nxN-lXd';
const CURRICULUM_PDF_NAME =
  'OLL-Advance-Robotics-Curriculum-2027-28.pdf';

const ADVANCE_FAQS = [
  {
    q: 'Which grades are covered in the Advance Robotics & AI Curriculum?',
    a: 'The Advance Robotics & AI Curriculum is designed for Grades 3 to 10, progressing from snap-fit motion and gears (Grades 3–6) to Arduino embedded systems, I2C OLED hardware gaming, ESP32 IoT, and Voice AI (Grades 7–10).',
  },
  {
    q: 'What hardware and kits are included for each grade?',
    a: 'Grades 3–6 include rechargeable Type-C coding hubs and 286–311 snap-fit mechanical parts, while Grades 7–10 include Arduino Uno DIP boards, breadboards, ultrasonic/IR/DHT11/gas sensors, 0.96" OLED displays, joysticks, ESP32 Wi-Fi controllers, and Voice AI STT/TTS modules.',
  },
  {
    q: 'Do school teachers need prior robotics or C++ coding experience?',
    a: 'No. OLL provides structured teacher handbooks, PPTs, LMS lesson plans, initial onboarding workshops, and 24×7 academic support so existing Science, Computer, or Maths teachers can teach confidently.',
  },
  {
    q: 'How does Advance Robotics prepare students for IIT Bombay Techfest?',
    a: 'Students build real autonomous rovers, line followers, obstacle avoiders, and IoT solutions in class, giving them hands-on competition readiness for OLL’s national championship and IIT Bombay Techfest finals.',
  },
  {
    q: 'Is the curriculum aligned with NEP 2020 and NCF 2023?',
    a: 'Yes. The curriculum is STEM.org accredited and mapped to NEP 2020 and NCF 2023 experiential learning mandates across CBSE, ICSE, IB, and State Board schools.',
  },
];

const REAL_LIFE_HIGHLIGHTS = [
  { title: 'Factory Line Robot', tag: 'Industrial Automation' },
  { title: 'Edge Avoider Robot', tag: 'Sensor Logic' },
  { title: 'AI Intruder Alarm', tag: 'Computer Vision' },
  { title: 'Anti-Sleep Driver Alarm', tag: 'Safety Tech' },
  { title: 'Fire Detection Alarm', tag: 'Emergency IoT' },
  { title: 'AI People Counter', tag: 'Smart Spaces' },
  { title: 'AI Hand Control LED', tag: 'Gesture AI' },
  { title: 'Face Recognition Lamp', tag: 'Edge AI' },
];

const KIT_TIERS = [
  {
    stage: 'Stage 01 · Grades 3–4',
    title: 'Snap-Fit Coding Hub + Sensors',
    chip: '286 Parts · Block Code',
    color: '#0284C7',
    tint: '#E0F2FE',
    img: '/school/advance/kit_grade_3.webp',
    desc: 'Rechargeable Type-C controller, optical & ultrasonic sensors, and 286 colorful snap-fit gears building 30 motion & sensor bots.',
  },
  {
    stage: 'Stage 02 · Grades 5–6',
    title: 'Compound Gears + RF Telemetry',
    chip: '311 Parts · 2.4 GHz Remote',
    color: '#7C3AED',
    tint: '#EDE9FE',
    img: '/school/advance/kit_grade_6.webp',
    desc: 'Dual high-torque motors, differential gearboxes, rubber treads & wireless remote control for tracked tanks and helicopters.',
  },
  {
    stage: 'Stage 03 · Grades 7–8',
    title: 'Arduino Uno C++ + Industrial Bots',
    chip: 'Breadboard · Sonar & IR Array',
    color: '#DC2626',
    tint: '#FEE2E2',
    img: '/school/advance/kit_grade_8.webp',
    desc: 'Full microcontroller circuitry, PWM speed tuning, PID line followers, smart irrigation pumps & industrial conveyor lines.',
  },
  {
    stage: 'Stage 04 · Grades 9–10',
    title: 'I2C OLED Arcade + ESP32 Voice AI',
    chip: '0.96" OLED · Local STT/TTS',
    color: '#0D9488',
    tint: '#CCFBF1',
    img: '/school/advance/kit_grade_10.webp',
    desc: 'Hexadecimal pixel graphics, joystick game engines, cloud Wi-Fi dashboards, and offline English Voice AI smart automation.',
  },
];

const GRADE_CURRICULUM = [
  {
    grade: 'Grade 3',
    theme: 'Robotics with Motion',
    tag: 'Motion & Mechanics',
    color: '#0284C7',
    kitImg: '/school/advance/kit_grade_3.webp',
    kitIncludes: 'Rechargeable Coding Hub × 1, Type-C Charger × 1, Snap-Fit Parts × 286',
    summary: 'Focuses on kinetic energy, motorized movement, gear mechanisms, and structural balance.',
    projectsCount: 15,
    projects: [
      'Dolphin Robot', 'Flower & Bee Mechanism', 'Pulling Robot', 'Race Car Rover',
      'Dino Face Bot', 'Frog Jumper', 'Gorilla Walker', 'Construction Crane',
      'Automated Flood Gate', 'Rescue Helicopter', 'Spider Crawler', 'Recycling Truck',
      'Garbage Lorry', 'Robotic Fish', 'Exhibition Capstone Project',
    ],
    skills: ['Gear Movement', 'Kinetic Systems', 'Structural Rigidity', 'Problem Solving'],
    featuredModels: [
      { name: 'Mini Robot Car', desc: 'Dual-wheel motorized propulsion with front caster steering.' },
      { name: 'Walking Robot', desc: 'Bipedal kinetic linkage reproducing natural walking gait.' },
      { name: 'Drawing Bot', desc: 'Precision marker holder that traces geometric math patterns.' },
      { name: 'Crocodile Mouth', desc: 'Geared reciprocating snap mechanism with kinetic jaws.' },
      { name: 'Line Follower', desc: 'Basic sensor tracking mechanism navigating black track lines.' },
      { name: 'Moving Insect', desc: 'Multi-joint linkage mimicking insect locomotion.' },
    ],
  },
  {
    grade: 'Grade 4',
    theme: 'Robotics with Sensors',
    tag: 'Sensors & Automation',
    color: '#059669',
    kitImg: '/school/advance/kit_grade_4.webp',
    kitIncludes: 'Rechargeable Coding Hub × 1, Type-C Charger × 1, Sensor Modules, Snap-Fit Parts × 286',
    summary: 'Introduces perception, distance measurement, optical sensing, and reactive autonomous behaviors.',
    projectsCount: 15,
    projects: [
      'Caterpillar Crawler', 'Mantis Sensor Bot', 'Alarm Safety Device', 'Bridge Lift Mechanism',
      'Forklift Machine', 'Snow Plough Rover', 'Sea Ocean Cleaner', 'Robotic Pick-and-Place Arm',
      'Automated Floor Sweeper', 'Distance Measuring Bot', 'Blinking Firefly', 'Joystick Luna Rover',
      'Scan Bot Detector', 'Autonomous Security Rover', 'Exhibition Capstone Project',
    ],
    skills: ['Distance Sensing', 'Sensor Automation', 'Closed-Loop Feedback', 'Autonomous Navigation'],
    featuredModels: [
      { name: 'Helicopter', desc: 'High-speed dual-rotor assembly demonstrating torque and lift.' },
      { name: 'Explorer Bot', desc: 'Multi-directional rover equipped with reactive motion sensing.' },
      { name: 'Insect Robot', desc: 'Kinetic legs paired with obstacle evasion sensors.' },
      { name: 'All-Terrain Rover', desc: '6-wheel independent suspension for traversing rough surfaces.' },
      { name: 'Frog Bot', desc: 'Spring-loaded mechanism simulating biological leaping motion.' },
      { name: 'Dump Truck', desc: 'Motorized tipping bed with heavy-duty gear reduction.' },
    ],
  },
  {
    grade: 'Grade 5',
    theme: 'Robotics with Gears & Mechanical Motion',
    tag: 'Power Transmission & Torque',
    color: '#D97706',
    kitImg: '/school/advance/kit_grade_5.webp',
    kitIncludes: 'Battery Hub × 1, Medium Motor × 2, Coding Hub × 1, Parts × 311',
    summary: 'Deep dive into gear ratios, torque versus speed, mechanical advantage, and compound machines.',
    projectsCount: 16,
    projects: [
      'Power Transmission Car', 'Heavy Duty Crane Arm', 'Sweeping Street Car', 'Car with Rotating Arm',
      'Power Hammer System', 'Mechanical Pendulum', 'Robotic Dog Walker', 'Geared Windmill',
      'Precision Weighing Scale', 'Insect Crawler Bot', 'Dragster Speed Car', 'Wind-Powered Vehicle',
      'Flywheeler Inertia Car', 'F1 Racing Robot', 'Trundle Measuring Wheel', 'Motorised Harbor Crane',
    ],
    skills: ['Compound Gears', 'Torque & RPM', 'Mechanical Advantage', 'Kinetic Linkages'],
    featuredModels: [
      { name: 'Power Transmission Car', desc: 'Configurable multi-stage gearbox demonstrating torque transfer.' },
      { name: 'Heavy Duty Crane Arm', desc: 'Winch & pulley system calculating mechanical advantage.' },
      { name: 'Dragster Speed Car', desc: 'High RPM gear ratio optimization for acceleration trials.' },
      { name: 'F1 Racing Robot', desc: 'Streamlined aerodynamic chassis with low-friction drive.' },
      { name: 'Geared Windmill', desc: 'Kinetic energy conversion transforming wind to rotary torque.' },
      { name: 'Trundle Wheel', desc: 'Calibrated gear-click counter for real-world distance measurement.' },
    ],
  },
  {
    grade: 'Grade 6',
    theme: 'Robotics with Gears, Remote Control & Navigation',
    tag: 'Wireless Remote Control',
    color: '#7C3AED',
    kitImg: '/school/advance/kit_grade_6.webp',
    kitIncludes: 'Wireless Remote Controller × 1, Battery Hub × 1, Medium Motor × 1, Coding Hub × 1, Parts × 311',
    summary: 'Wireless radio control, differential steering, multi-axis motion, and smart obstacle evasion.',
    projectsCount: 16,
    projects: [
      'Remote Controlled Helicopter', 'Two-Wheeled RC Balancing Car', 'Alpine Ski Robot',
      'Dragonfly Flapper', 'Mechanical Crab Walker', 'Steam Train Engine', 'Armoured Tank with Treads',
      'Bicycle Stabilizer', 'Snail Motion Bot', 'Dragon Dance Robot', 'Obstacle Avoiding Rover',
      'Twin Spin Aeroplane', 'High-Speed RC Car', 'Chinook Tandem Helicopter', 'Cable Ski Lift', 'Dragon Boat',
    ],
    skills: ['RF Wireless Control', 'Differential Steering', 'Tracked Propulsion', 'Aerodynamic Motion'],
    featuredModels: [
      { name: 'Remote Controlled Helicopter', desc: '2.4 GHz wireless RF signal control with differential yaw.' },
      { name: 'Two-Wheeled Balancing Car', desc: 'Dynamic balance robotics with wireless joystick throttle.' },
      { name: 'Mechanical Crab Walker', desc: '6-legged articulated motion for sideways traversal.' },
      { name: 'Armoured Tank with Treads', desc: 'High-traction rubber treads conquering steep 35° inclines.' },
      { name: 'High-Speed RC Car', desc: 'Proportional steering with responsive wireless telemetry.' },
      { name: 'Cable Ski Lift', desc: 'Motorized aerial suspension cable car system.' },
    ],
  },
  {
    grade: 'Grade 7',
    theme: 'Embedded Systems & Arduino Automation',
    tag: 'Arduino Circuits & Microcontrollers',
    color: '#DC2626',
    kitImg: '/school/advance/kit_grade_7.webp',
    kitIncludes: 'Arduino Uno DIP, Breadboard, Jumper Wires, Servo Motors, LDR, PIR, Smoke, Rain Sensors & Pump',
    summary: 'Transition to breadboard prototyping, C++ Arduino coding, environmental sensing, and real-world automation.',
    projectsCount: 15,
    projects: [
      'Introduction to Breadboard Circuitry', 'Arduino & Tinkercad Virtual Simulation',
      'Blink LED Digital Output', 'Traffic Light Controller Logic', 'Electronic Doorbell Buzzer',
      'Smart Visitor Alert & Attendance Counter', 'Solar Panel Sun Tracker (LDR + Servo)',
      'Automated Toll Booth Barrier', 'Smart Fire Safety Alert (Smoke Sensor)',
      'Automatic Fire Extinguisher (Pump Motor)', 'Rain Detection Warning Alarm',
      'Automated Car Windshield Wiper', 'Automatic Plant Irrigation System',
      'Smart Home Integrated Automation', 'Exhibition Capstone Project',
    ],
    skills: ['Arduino IDE & C++', 'Breadboard Prototyping', 'PWM & Analog Read', 'Smart Infrastructure'],
    featuredModels: [
      { name: 'Solar Panel Sun Tracker', desc: 'Dual LDR optical sensors driving servo to maximize solar absorption.' },
      { name: 'Automated Toll Booth Barrier', desc: 'Ultrasonic proximity trigger with precision servo barrier arm.' },
      { name: 'Automatic Fire Extinguisher', desc: 'Flame sensor detects fire, triggers relay, and pumps water spray.' },
      { name: 'Automated Car Windshield Wiper', desc: 'Raindrop detection board triggering auto variable-speed servo wipes.' },
      { name: 'Smart Visitor Alert & Counter', desc: 'IR beam break counter with numeric display and audio buzzer.' },
      { name: 'Smart Home Automation System', desc: 'Capstone integrating temperature, light sensing, and automated cooling fan.' },
    ],
  },
  {
    grade: 'Grade 8',
    theme: 'Microcontrollers, PWM & Industrial Robotics',
    tag: 'Industrial Automation & Robotics',
    color: '#2563EB',
    kitImg: '/school/advance/kit_grade_8.webp',
    kitIncludes: 'Arduino Board, Ultrasonic Sensor, IR Tracking Array, Motor Driver Shield, DC Motors, Chassis',
    summary: 'Pulse Width Modulation, speed control, conveyor belt systems, edge-avoidance, and line-tracking robots.',
    projectsCount: 15,
    projects: [
      'Understanding Circuit Breadboards', 'Introduction to Arduino & Tinkercad',
      'LED Sequence & Timing Logic', 'Traffic Light Phase Automation',
      'Push-Button Controlled Smart Night Lamp', 'Infrared Intruder Alarm System',
      'Automatic Ambient Street Lamp', 'DC Motor Direction & Speed Control',
      'PWM Speed Demon Motor Tuning', 'Ultrasonic Autonomous Obstacle Avoider',
      'Smart Factory Gate Opener', 'Industrial Conveyor Belt Assembly',
      'Edge Avoider Table-Safe Robot', 'Autonomous PID Line Follower Bot',
      'Exhibition Capstone Project',
    ],
    skills: ['PWM Motor Control', 'Infrared Arrays', 'PID Path Tracking', 'Industrial Mechatronics'],
    featuredModels: [
      { name: 'Autonomous Obstacle Avoider', desc: 'HC-SR04 sonar sensor scanning 180° to calculate collision-free path.' },
      { name: 'Industrial Conveyor Belt', desc: 'Motor-driven production line with optical object counter.' },
      { name: 'PID Line Follower Rover', desc: 'Dual infrared array for high-speed line tracking with closed loop control.' },
      { name: 'Edge Avoider Table-Safe Bot', desc: 'Downward-facing optical sensors preventing table-fall disasters.' },
      { name: 'Smart Factory Gate Opener', desc: 'Dual-limit switch security gate with indicator traffic lights.' },
      { name: 'Infrared Intruder Alarm', desc: 'Tripwire security circuit with latching alarm and buzzer.' },
    ],
  },
  {
    grade: 'Grade 9',
    theme: 'Advanced Embedded Systems, OLED Displays & Arcade Gaming',
    tag: 'I2C Protocols & OLED Graphics',
    color: '#4F46E5',
    kitImg: '/school/advance/kit_grade_9.webp',
    kitIncludes: 'Arduino Uno, 0.96" OLED Display (I2C), 2-Axis Joystick, DHT11 Sensor, RGB LEDs, Ultrasonic Sensor',
    summary: 'I2C bus communication, hexadecimal pixel mapping, interactive UI menus, and joystick gaming engines on hardware.',
    projectsCount: 15,
    projects: [
      'Arduino Architecture & Breadboard Interfacing', 'Introduction to LCD & Hexadecimal Addressing',
      'Hello World OLED Graphics Display', 'Custom 5x8 Pixel Emoji Character Designer',
      'Local Weather Station & Temp/Humidity Alarm (DHT11)', 'Car Reverse Parking Sonar with Variable Buzzer',
      'RGB LED Color Mixer using PWM', 'Intelligent Traffic Signal Timing Controller',
      'Joystick Coordinate Plotter (ADC Readings)', 'LCD Interactive Menu Navigator',
      'Flappy Bird-Style OLED Arcade Game', 'Ultrasonic Theremin Electronic Musical Instrument',
      'Classic Snake Game with Joystick Input', 'Space Shooter Multi-Enemy Arcade Game',
      'Memory Sequence Direction Game',
    ],
    skills: ['I2C Protocol', 'Pixel Matrix Buffering', 'Hardware Game Engines', 'Analog Joystick ADC'],
    featuredModels: [
      { name: 'Custom Emoji OLED Display', desc: 'Hexadecimal byte array animation rendering smiling faces and icons on 0.96" OLED.' },
      { name: 'Car Reverse Parking Sonar', desc: 'Ultrasonic sonar with progressive LED bar graph and proximity tone frequency.' },
      { name: 'Flappy Bird Hardware Console', desc: 'Microcontroller arcade game featuring gravity physics, obstacles, and high score tracking.' },
      { name: 'Local Weather Station Alarm', desc: 'DHT11 sensor reading live room temperature & humidity with OLED graph.' },
      { name: 'Snake Game & Space Shooter', desc: 'Analog 2-axis joystick driving player coordinates on a high-refresh OLED canvas.' },
      { name: 'Memory Sequence Game', desc: 'Simon Says 4-color LED & buzzer memory puzzle testing cognitive recall.' },
    ],
  },
  {
    grade: 'Grade 10',
    theme: 'IoT, Wireless, AI Speech Recognition & Voice Automation',
    tag: 'IoT, Bluetooth & Voice AI',
    color: '#0D9488',
    kitImg: '/school/advance/kit_grade_10.webp',
    kitIncludes: 'ESP32 IoT Controller, Bluetooth Module, Voice/Microphone Module, Text-to-Speech Speaker, Relays',
    summary: 'Cloud connectivity, smartphone Bluetooth telemetry, Local Speech-to-Text (STT), Text-to-Speech (TTS), and Voice AI.',
    projectsCount: 10,
    projects: [
      'Bluetooth Railway Barrier via Smartphone', 'Mobile-Operated Smart Home Appliance Controller',
      'Giving the Robot a Voice (TTS Speech Synthesis)', 'Hearing & Transcribing (Local STT Voice Recognition)',
      'Voice Command: Turn On the Room Lights', 'Voice Command: Open the Smart Door Mechanism',
      'Smart IoT Environmental Cloud Dashboard', 'Wireless Telemetry & Sensor Logger',
      'AI Voice-Assisted Receptionist Bot', 'Grand Finale Capstone Project',
    ],
    skills: ['ESP32 & Wireless IoT', 'Local Speech-to-Text', 'Text-to-Speech Synthesis', 'Mobile Telemetry'],
    featuredModels: [
      { name: 'Voice Command Smart Lights', desc: 'Local speech recognition processing spoken English commands without internet.' },
      { name: 'Voice-Assisted Receptionist Bot', desc: 'Text-to-Speech (TTS) synthesized audio greetings responding to presence.' },
      { name: 'Bluetooth Mobile Home Automation', desc: 'Custom smartphone dashboard controlling high-voltage appliances via relays.' },
      { name: 'Smart Cloud Environment Dashboard', desc: 'ESP32 Wi-Fi telemetry posting temperature, air quality to cloud charts.' },
      { name: 'Smart Railway Barrier System', desc: 'Automated train detection with dual crossing arms and flashing signal towers.' },
      { name: 'Grand Finale Capstone Project', desc: 'Multi-sensor autonomous IoT system presented for ICSE/CBSE board evaluation.' },
    ],
  },
];

export default function RoboticsAdvanceLanding() {
  const [selectedGradeIdx, setSelectedGradeIdx] = useState(0);
  const [heroKitIdx, setHeroKitIdx] = useState(0);
  const [gateOpen, setGateOpen] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [unboxingKit, setUnboxingKit] = useState(null);

  useEffect(() => {
    if (!unboxingKit) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setUnboxingKit(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [unboxingKit]);

  useSchoolPageSeo({
    idPrefix: 'advance-robotics',
    canonicalPath: CANONICAL_PATH,
    title: 'Advance Robotics & AI Curriculum & Kits · Grades 3–10 | OLL',
    description:
      'Turnkey Advance Robotics, IoT & AI curriculum with snap-fit kits, Arduino, OLED displays & ESP32 Voice AI for Grades 3–10. STEM.org certified & NEP 2020 aligned.',
    keywords:
      'advance robotics curriculum for schools, grades 3 to 10 robotics kits, Arduino school curriculum India, ESP32 IoT school lab, AI vision robotics schools, STEM.org robotics curriculum, OLL advance robotics',
    ogTitle: 'Advance Robotics & AI Curriculum & Kits (Grades 3–10) | OLL',
    ogDescription:
      'Complete Grade 3–10 robotics, IoT & AI curriculum with 100+ hands-on builds, snap-fit kits, Arduino/ESP32 stacks, teacher training & IIT Bombay finale.',
    ogImage: 'https://oll.co/school/advance/advance_page_1.webp',
    ogImageAlt: 'OLL Advance Robotics & AI Curriculum Brochure for Grades 3 to 10',
    courseSchema: {
      name: 'Advance Robotics, IoT & AI Curriculum for Schools (Grades 3–10)',
      description:
        'Progressive Grade 3–10 school curriculum covering motion mechanics, sensors, Arduino embedded systems, OLED game consoles, and ESP32 Voice AI.',
      educationalLevel: 'Grades 3 to 10',
      teaches: ['Robotics', 'Mechanical Gears', 'Arduino C++', 'I2C OLED Displays', 'IoT & ESP32', 'Voice & Vision AI'],
    },
    productSchema: {
      name: 'OLL Advance Robotics & AI Lab Kits (Grades 3–10)',
      description: 'Grade-wise snap-fit robotics, Arduino, and ESP32 IoT/AI hardware stacks with textbooks and teacher LMS.',
      image: ['https://oll.co/school/advance/advance_page_1.webp'],
      category: 'School Robotics & AI Kits',
    },
    faqs: ADVANCE_FAQS,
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

  const activeGrade = GRADE_CURRICULUM[selectedGradeIdx];
  const activeHeroKit = KIT_TIERS[heroKitIdx];

  const [leadForm, setLeadForm] = useState({
    school_name: '', contact_name: '', phone: '', email: '', city: '', board: 'CBSE', message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleFormChange = (e) => setLeadForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const handleLeadSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await submitSchoolInquiry({
        schoolName: leadForm.school_name,
        contactName: leadForm.contact_name,
        email: leadForm.email,
        phone: leadForm.phone,
        city: leadForm.city,
        board: leadForm.board,
        offerings: ['Advance Robotics & AI Program (Grades 3-10)'],
        programs: ['Advance Robotics Curriculum 2027-28'],
        source: 'advance-robotics-landing-page',
        notes: `Advance Robotics demo request. Board: ${leadForm.board}. Message: ${leadForm.message || 'None'}.`,
      });
      setSubmitted(true);
      toast.success('Demo booking request submitted! Our curriculum specialist will connect shortly.');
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
      data-testid="advance-landing"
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
      <SchoolPillNav
        logoSrc={OLL_LOGO_COLOR}
        logoAlt="OLL — Official Advance Robotics partner"
        navTestId="advance-nav"
        subtitle={<>Advance Robotics &amp; AI<br />Grades 3 to 10</>}
        links={[
          { label: 'Grades 3–10 Kits', href: '#grade-explorer' },
          { label: 'Curriculum PDF', onClick: () => setGateOpen(true), icon: Download, variant: 'outline', testid: 'advance-nav-download' },
        ]}
        primaryCta={{ label: 'Book Demo', href: '#book-demo-section', testid: 'advance-nav-cta' }}
      />

      {/* ── DARK NAVY HERO BAND (Matches Robotics Beginner format) ── */}
      <div className="oll-blue-hero">
        <SchoolHeroBackdrop />

        {/* ── Breadcrumbs ── */}
        <div className="oll-blue-breadcrumbs-wrap">
          <SchoolBreadcrumbs
            items={[
              { label: 'Home', href: '/' },
              { label: 'For Schools', href: '/school-offerings' },
              { label: 'Robotics', href: '/school/robotics-ai-lab-for-schools-turnkey-solution/' },
              { label: 'Advance Robotics & AI (Grades 3–10)' },
            ]}
            theme="dark"
            schemaId="advance-robotics-breadcrumbs-schema"
            testid="advance-breadcrumbs"
          />
        </div>

        {/* ── OPEN EDITORIAL HERO (Dark Navy + Ambient Orbs + Interactive 4-Stage Kit Switcher) ── */}
        <header className="relative z-10 pt-4 pb-16 sm:pt-8 sm:pb-24 px-4 sm:px-6">
          <div className="max-w-7xl mx-auto relative z-10 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Hero Copy */}
            <div className="lg:col-span-6 space-y-5">
              <div className="inline-flex items-center gap-2 bg-red-500/15 border border-red-400/40 text-[#FCA5A5] px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase tracking-wider">
                <Award className="w-4 h-4" />
                STEM.org Certified · NEP 2020 Aligned · 2027–28
              </div>

              <h1 className="icse-hero-h text-white" style={{ fontSize: 'clamp(2.5rem, 6vw, 4.4rem)' }}>
                Advance Robotics
                <span className="block text-[#FCA5A5]">&amp; AI Curriculum</span>
              </h1>

              <p className="text-lg sm:text-xl text-white/85 leading-relaxed max-w-xl">
                <span className="icse-script text-2xl sm:text-3xl text-[#FCA5A5] mr-1.5">From snap-fit gears to Voice AI</span>
                — a progressive Grades 3–10 lab program combining custom hardware kits, printed books, teacher LMS &amp; IIT Bombay Techfest pathways.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <a href="#book-demo-section" className="icse-btn primary" data-testid="advance-hero-demo-btn">
                  Book Campus Demo <ArrowRight className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setGateOpen(true)}
                  className="icse-btn outline"
                  data-testid="advance-hero-brochure-btn"
                >
                  <Download className="w-4 h-4" /> 2027–28 Brochure PDF
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
                {[
                  { val: '500+', lbl: 'Partner Schools' },
                  { val: '116+', lbl: 'Hands-On Builds' },
                  { val: 'Gr 3–10', lbl: '8 Grade Kits' },
                  { val: '4.8 / 5', lbl: 'Parent Rating' },
                ].map((s) => (
                  <div key={s.lbl} className="oll-hero-stat rounded-2xl p-3">
                    <div className="font-black text-white text-base sm:text-lg leading-tight">{s.val}</div>
                    <div className="text-[11px] font-semibold text-white/70 mt-0.5">{s.lbl}</div>
                  </div>
                ))}
              </div>
            </div>

          {/* Right Column: Interactive 4-Stage Kit Stack Progression Card (Fast Hero Image) */}
          <div className="lg:col-span-6">
            <div className="rounded-[2rem] bg-white border border-slate-200 shadow-[0_28px_70px_rgba(10,31,68,0.12)] overflow-hidden">
              <div className="bg-[#0A1F44] px-5 py-3.5 text-white flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-rose-300">8-Year Hardware Progression</div>
                  <div className="text-sm font-bold">Tap Any Stage to Inspect Kit &amp; Stack</div>
                </div>
                <div className="flex gap-1.5">
                  {KIT_TIERS.map((tier, idx) => (
                    <button
                      key={tier.stage}
                      type="button"
                      onClick={() => setHeroKitIdx(idx)}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition-all cursor-pointer border ${
                        heroKitIdx === idx
                          ? 'bg-[#DC2626] text-white border-[#DC2626]'
                          : 'bg-white/10 text-white/80 border-white/20 hover:bg-white/20'
                      }`}
                    >
                      0{idx + 1}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-6 space-y-5">
                <div className="grid sm:grid-cols-12 gap-5 items-center">
                  <div className="sm:col-span-5 rounded-2xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-center relative">
                    <img
                      src={activeHeroKit.img}
                      alt={activeHeroKit.title}
                      fetchPriority="high"
                      decoding="sync"
                      width="320"
                      height="240"
                      className="w-full h-44 object-contain"
                    />
                  </div>
                  <div className="sm:col-span-7 space-y-2.5">
                    <span
                      className="inline-block px-3 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest"
                      style={{ background: activeHeroKit.tint, color: activeHeroKit.color }}
                    >
                      {activeHeroKit.stage}
                    </span>
                    <h2 className="text-xl font-black text-[#0A1F44] leading-tight">{activeHeroKit.title}</h2>
                    <div className="text-xs font-bold text-slate-500">{activeHeroKit.chip}</div>
                    <p className="text-sm text-slate-600 leading-relaxed">{activeHeroKit.desc}</p>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                  {KIT_TIERS.map((tier, idx) => (
                    <button
                      key={tier.stage}
                      type="button"
                      onClick={() => setHeroKitIdx(idx)}
                      className={`text-left rounded-xl p-2.5 border transition cursor-pointer ${
                        heroKitIdx === idx ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-[#0A1F44] border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <div className={`text-[10px] font-extrabold ${heroKitIdx === idx ? 'text-rose-300' : 'text-slate-400'}`}>Stage 0{idx + 1}</div>
                      <div className="text-[11px] font-bold truncate mt-0.5">{tier.stage.split('·')[1]}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
        </header>
      </div>

      <RbAllShowcaseSections />

      {/* ── GLOBAL BENCHMARKS: US & CHINA → INDIA NEP 2020 (Clean Cards Instead of PDF Dumps) ── */}
      <section className="py-12 bg-white border-y border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">
                <Globe className="w-3.5 h-3.5" /> Global Standard Meets Indian Classrooms
              </div>
              <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44] mt-1">
                Built on <span className="icse-script text-[#DC2626] text-3xl sm:text-4xl">Global STEM Frameworks</span>
              </h2>
            </div>
            <p className="text-sm text-slate-600 max-w-md">
              Adapted from top US &amp; China school makerspaces with snap-fit mechanical precision, embedded C++, and NEP 2020 assessment rubrics.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-5">
            {[
              { tag: 'Global Classroom Parity', title: 'WeDo-Style Snap Mechanics', desc: 'Safe, zero-soldering snap-fit structural systems for Grades 3–6 so young learners master torque, gears & sensors immediately.', color: '#0284C7', bg: '#E0F2FE' },
              { tag: 'Embedded Systems Track', title: 'Real Arduino, OLED & ESP32', desc: 'Grades 7–10 graduate straight into real industry breadboards, C++ IDE coding, I2C displays, and Wi-Fi Voice AI.', color: '#DC2626', bg: '#FEE2E2' },
              { tag: 'Complete Turnkey Stack', title: 'Books + Kits + Teacher LMS', desc: 'Every student gets printed curriculum books paired with teacher lesson slides, 24×7 trainer support & STEM.org certificates.', color: '#059669', bg: '#DCFCE7' },
            ].map((b) => (
              <div key={b.title} className="rounded-3xl bg-slate-50 border border-slate-200 p-6">
                <span className="inline-block px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider mb-3" style={{ background: b.bg, color: b.color }}>
                  {b.tag}
                </span>
                <h3 className="text-lg font-black text-[#0A1F44]">{b.title}</h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{b.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── INTERACTIVE GRADE 3–10 EXPLORER ── */}
      <section id="grade-explorer" className="py-16 sm:py-20 px-4 sm:px-6" style={{ background: '#FAFBFD' }} data-testid="advance-grade-explorer">
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">8-Grade Curriculum Matrix</div>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-[#0A1F44] mt-2">
              Inspect every <span className="icse-script text-[#DC2626] text-4xl sm:text-5xl">Grade 3 to 10 Kit</span> &amp; Syllabus
            </h2>
          </div>

          <div className="flex flex-wrap justify-center gap-2 mb-8">
            {GRADE_CURRICULUM.map((g, idx) => (
              <button
                key={g.grade}
                type="button"
                onClick={() => setSelectedGradeIdx(idx)}
                data-testid={`advance-grade-tab-${g.grade.toLowerCase().replace(/\s+/g, '-')}`}
                className="px-4 py-2 rounded-full text-xs sm:text-sm font-extrabold transition-all cursor-pointer border"
                style={{
                  background: selectedGradeIdx === idx ? g.color : '#FFFFFF',
                  color: selectedGradeIdx === idx ? '#FFFFFF' : '#0A1F44',
                  borderColor: selectedGradeIdx === idx ? g.color : '#E2E8F0',
                  boxShadow: selectedGradeIdx === idx ? '0 10px 24px rgba(10,31,68,0.14)' : 'none',
                }}
              >
                {g.grade}
              </button>
            ))}
          </div>

          <div className="rounded-[2rem] bg-white border border-slate-200 shadow-xl overflow-hidden grid lg:grid-cols-12">
            {/* Kit Box & Core Skills */}
            <div className="lg:col-span-5 bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200 p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span
                    className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider text-white"
                    style={{ background: activeGrade.color }}
                  >
                    {activeGrade.grade} · {activeGrade.projectsCount} Builds
                  </span>
                  <span className="text-xs font-bold text-slate-500">{activeGrade.tag}</span>
                </div>

                <h3 className="text-2xl font-black text-[#0A1F44]">{activeGrade.theme}</h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">{activeGrade.summary}</p>

                <button
                  type="button"
                  onClick={() => setPreviewImage({ src: activeGrade.kitImg, title: `${activeGrade.grade} Robotics & AI Kit`, caption: activeGrade.kitIncludes })}
                  className="mt-5 w-full rounded-2xl bg-white border border-slate-200 p-4 flex flex-col items-center justify-center relative group cursor-pointer"
                >
                  <img
                    src={activeGrade.kitImg}
                    alt={`${activeGrade.grade} Hardware Kit`}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-56 object-contain group-hover:scale-[1.03] transition-transform"
                  />
                  <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-[#DC2626]">
                    <Maximize2 className="w-3.5 h-3.5" /> Zoom {activeGrade.grade} Kit Box
                  </span>
                </button>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-200 space-y-3">
                <div className="text-xs font-semibold text-slate-600">
                  <strong className="text-[#0A1F44]">Box Contents:</strong> {activeGrade.kitIncludes}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeGrade.skills.map((sk) => (
                    <span key={sk} className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[#0A1F44]">
                      ✓ {sk}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Builds & Featured Models */}
            <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-[0.2em] text-slate-400 mb-3">Signature Classroom Projects</h4>
                <div className="grid sm:grid-cols-2 gap-3 mb-7">
                  {activeGrade.featuredModels.map((m) => (
                    <div key={m.name} className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
                      <div className="font-bold text-sm text-[#0A1F44]">{m.name}</div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">{m.desc}</p>
                    </div>
                  ))}
                </div>

                <h4 className="text-xs font-extrabold uppercase tracking-[0.2em] text-slate-400 mb-3">Complete {activeGrade.projectsCount}-Session Curriculum Checklist</h4>
                <div className="grid sm:grid-cols-2 gap-2">
                  {activeGrade.projects.map((p, idx) => (
                    <div key={p} className="flex items-center gap-2 text-xs font-semibold text-slate-700 bg-slate-50/70 px-3 py-2 rounded-xl border border-slate-100">
                      <span className="w-5 h-5 rounded-full text-[10px] font-black text-white flex items-center justify-center flex-shrink-0" style={{ background: activeGrade.color }}>
                        {idx + 1}
                      </span>
                      <span className="truncate">{p}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-7 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button type="button" onClick={() => setGateOpen(true)} className="icse-btn primary" style={{ background: activeGrade.color, padding: '12px 22px' }}>
                    <Download className="w-4 h-4" /> Download {activeGrade.grade} Syllabus PDF
                  </button>
                  {GRADE_KIT_CATALOG[activeGrade.grade]?.videoId && (
                    <button
                      type="button"
                      onClick={() => setUnboxingKit({ grade: activeGrade.grade, theme: activeGrade.theme, ...GRADE_KIT_CATALOG[activeGrade.grade] })}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-extrabold uppercase tracking-wider border border-slate-300 bg-white text-[#0A1F44] hover:border-[#DC2626] hover:text-[#DC2626] transition-colors cursor-pointer"
                      data-testid="advance-kit-unboxing-btn"
                    >
                      <PlayCircle className="w-4 h-4" /> Unboxing Video
                    </button>
                  )}
                  {GRADE_KIT_CATALOG[activeGrade.grade]?.shopPath && (
                    <Link
                      to={GRADE_KIT_CATALOG[activeGrade.grade].shopPath}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-extrabold uppercase tracking-wider bg-[#0A1F44] text-white hover:bg-[#DC2626] transition-colors"
                      data-testid="advance-kit-buy-now"
                    >
                      Buy Now <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
                <a href="#book-demo-section" className="text-xs font-extrabold uppercase tracking-wider text-[#0A1F44] hover:text-[#DC2626]">
                  Request Physical Sample Kit →
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── 8 SIGNATURE REAL-LIFE SYSTEMS + CORE STUDENT OUTCOMES ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-12" data-testid="advance-reallife-projects">
        <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 shadow-sm">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <div className="icse-script text-[#DC2626] text-3xl mb-1">applied robotics &amp; edge ai</div>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44]">
              8 Signature Real-Life Systems Built Across Grades 3–10
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            {REAL_LIFE_HIGHLIGHTS.map((item) => (
              <div key={item.title} className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#DC2626]">{item.tag}</div>
                <div className="font-black text-sm text-[#0A1F44] mt-1">{item.title}</div>
              </div>
            ))}
          </div>
          <div className="mt-6 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mr-2">Core Student Outcomes:</span>
            {['Creativity', 'Logical Reasoning', 'Improves Grades', 'Concentration', 'Hand-Eye Coordination', 'Problem Solving'].map((skill) => (
              <span key={skill} className="text-xs font-bold px-3 py-1 rounded-full bg-red-50 text-[#DC2626] border border-red-200">
                ✓ {skill}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── INTERACTIVE 2027–28 BROCHURE VISUAL GALLERY ── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-16" data-testid="advance-brochure-gallery">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#DC2626]">Tap Any Sheet to Zoom</div>
            <h2 className="rb-h2 text-2xl sm:text-4xl text-[#0A1F44] mt-1">
              Official <span className="icse-script text-[#DC2626] text-3xl sm:text-4xl">2027–28 Curriculum</span> Deck
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setGateOpen(true)}
            className="icse-btn outline self-start"
            style={{ padding: '10px 18px', fontSize: '0.74rem' }}
          >
            <Download className="w-3.5 h-3.5" /> Download Complete PDF
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
          {BROCHURE_SHEETS.map((sheet) => (
            <button
              key={sheet.src}
              type="button"
              onClick={() => setPreviewImage({ src: sheet.src, title: sheet.title, caption: `Advance Robotics & AI · ${sheet.tag}` })}
              className="group rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all text-left cursor-pointer p-0"
            >
              <div className="aspect-[3/4] bg-slate-100 overflow-hidden relative">
                <img src={sheet.src} alt={sheet.title} loading="lazy" className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform" />
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#0A1F44]/85 text-white text-[9px] font-extrabold uppercase tracking-wider">
                  {sheet.tag}
                </span>
              </div>
              <div className="p-2.5">
                <div className="text-xs font-bold text-[#0A1F44] leading-snug line-clamp-2">{sheet.title}</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* ── SCHOOL DEMO INQUIRY FORM ── */}
      <section id="book-demo-section" className="py-16 sm:py-20 bg-[#0A1F44] px-4 sm:px-6 text-white">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-8">
            <span className="inline-flex items-center gap-1.5 bg-red-500/20 text-rose-200 px-3.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
              <Sparkles className="w-3.5 h-3.5" /> Schedule Academic Walkthrough
            </span>
            <h2 className="rb-h2 text-3xl sm:text-5xl text-white">
              Bring <span className="icse-script text-amber-300 text-4xl sm:text-5xl">Advance Robotics &amp; AI</span> to School
            </h2>
            <p className="text-slate-300 mt-2 text-sm sm:text-base">
              Request sample kits, grade-wise textbooks, and institutional pricing for Grades 3–10.
            </p>
          </div>

          <div className="bg-white text-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            {submitted ? (
              <div className="text-center py-8 space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                <h3 className="text-xl font-black text-[#0A1F44]">Demo Request Received!</h3>
                <p className="text-sm text-slate-600">Our Curriculum Specialist will connect within 24 hours.</p>
              </div>
            ) : (
              <form onSubmit={handleLeadSubmit} className="space-y-4" data-testid="advance-inquiry-form">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">School Name *</label>
                    <input type="text" name="school_name" required value={leadForm.school_name} onChange={handleFormChange} placeholder="e.g. St. Xavier’s High School"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Principal / Coordinator Name</label>
                    <input type="text" name="contact_name" value={leadForm.contact_name} onChange={handleFormChange} placeholder="Full Name"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                </div>
                <div className="grid sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Phone / WhatsApp *</label>
                    <input type="tel" name="phone" required value={leadForm.phone} onChange={handleFormChange} placeholder="10-digit number"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Official Email</label>
                    <input type="email" name="email" value={leadForm.email} onChange={handleFormChange} placeholder="info@school.edu"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">City</label>
                    <input type="text" name="city" value={leadForm.city} onChange={handleFormChange} placeholder="e.g. Hyderabad"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Board</label>
                    <select name="board" value={leadForm.board} onChange={handleFormChange}
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500">
                      <option value="CBSE">CBSE</option>
                      <option value="ICSE">ICSE</option>
                      <option value="IB / Cambridge">IB / Cambridge</option>
                      <option value="State Board">State Board</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Target Grades / Notes</label>
                    <input type="text" name="message" value={leadForm.message} onChange={handleFormChange} placeholder="e.g. Grades 3–8, 600 students"
                      className="w-full text-sm px-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </div>
                </div>
                <button type="submit" disabled={submitting}
                  className="w-full bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white py-3.5 rounded-xl font-bold text-sm shadow-lg shadow-red-500/25 transition disabled:opacity-50 cursor-pointer border-none">
                  {submitting ? 'Submitting...' : 'Book Advance Robotics School Demo →'}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      <LMSSection theme="light" />
      <SchoolTeacherEmpowerment />
      <SchoolProofSections />
      <SchoolGrowthPath />
      <SchoolDemoCta />
      <SchoolFaqSection
        faqs={ADVANCE_FAQS}
        title="Advance Robotics & AI Curriculum FAQs"
        subtitle="Key questions about hardware kits, teacher onboarding, and Grade 3–10 progression."
        testid="advance-faq"
      />
      <SchoolRelatedPrograms current="advance-robotics" theme="light" />
      <Footer />

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setPreviewImage(null)}
          data-testid="advance-image-lightbox"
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
              <span className="text-xs text-slate-500 font-semibold">Official OLL Advance Robotics Curriculum &amp; Kit Specifications</span>
              <button
                type="button"
                onClick={() => { setPreviewImage(null); setGateOpen(true); }}
                className="inline-flex items-center gap-2 bg-[#DC2626] hover:bg-[#B91C1C] text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all border-none cursor-pointer"
              >
                <Download size={14} /> Download Curriculum PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {unboxingKit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${unboxingKit.grade} Robotics Kit Unboxing`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setUnboxingKit(null)}
          data-testid="advance-unboxing-modal"
        >
          <div
            className="relative bg-[#0A1F44] rounded-3xl max-w-3xl w-full overflow-hidden shadow-2xl border border-white/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 text-white">
              <div>
                <div className="text-xs font-extrabold uppercase tracking-widest text-rose-300">{unboxingKit.grade} · Kit Unboxing</div>
                <div className="font-bold text-base sm:text-lg">{unboxingKit.theme}</div>
              </div>
              <button
                type="button"
                onClick={() => setUnboxingKit(null)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer border-none"
                aria-label="Close Unboxing Video"
              >
                <X size={18} />
              </button>
            </div>
            <div className="relative aspect-video bg-black">
              <iframe
                key={unboxingKit.videoId}
                src={getKitVideoEmbedUrl(unboxingKit.videoId, { autoplay: true })}
                title={`${unboxingKit.grade} Robotics Kit Unboxing`}
                className="absolute inset-0 w-full h-full border-0"
                allow="autoplay; fullscreen; picture-in-picture"
                allowFullScreen
              />
            </div>
            {unboxingKit.shopPath && (
              <div className="px-5 py-3.5 bg-white flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-600">Order the official {unboxingKit.grade} kit from the OLL Shop</span>
                <Link
                  to={unboxingKit.shopPath}
                  onClick={() => setUnboxingKit(null)}
                  className="inline-flex items-center gap-1.5 bg-[#DC2626] hover:bg-[#B91C1C] text-white px-5 py-2 rounded-full text-xs font-extrabold uppercase tracking-wider transition-colors"
                >
                  Buy Now <ArrowRight size={14} />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      <CurriculumGateModal
        open={gateOpen}
        onClose={() => setGateOpen(false)}
        pdfUrl={CURRICULUM_PDF_GDRIVE}
        pdfName={CURRICULUM_PDF_NAME}
        title="Advance Robotics Curriculum Brochure (2027–28)"
        offering="Advance Robotics & AI Program (Grades 3-10)"
        program="Advance Robotics Curriculum 2027-28"
        source="advance-robotics-curriculum-download-gate"
        testid="advance-curriculum-gate"
      />
    </div>
  );
}
