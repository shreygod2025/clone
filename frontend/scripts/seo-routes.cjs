/**
 * SEO route metadata — single source of truth used by `seo-prerender.cjs`
 * at build time to inject route-specific `<title>` / `<meta>` / `<link rel="canonical">`
 * / OpenGraph / Twitter tags into per-route static HTML.
 *
 * Why this exists
 * ───────────────
 * `react-snap` was brittle (puppeteer races with `react-helmet-async`, API
 * timeouts on certain pages broke the whole build, React 19 strict-mode
 * effects sometimes never flushed Helmet's tags into the static DOM). The
 * result: per-route HTML files either weren't produced or had a stripped
 * `<head>`, so WhatsApp/Facebook/Google saw the SPA shell (homepage OG
 * tags) for every URL.
 *
 * This config is read by a tiny deterministic Node script after CRA's
 * `build/` is generated. No browser, no React, no race condition.
 *
 * Notes
 * ─────
 *  - `og:image` URLs are auto-wrapped via wsrv.nl so they always render
 *    under WhatsApp's hard ~1 MB ceiling. The wrapper is idempotent.
 *  - The SITE constant must match `<link rel="canonical">` in
 *    `public/index.html` and the URL configured in Cashfree/social verifiers.
 */

const SITE = 'https://oll.co';

// wsrv.nl CDN proxy — resizes huge marketing PNGs (often 1.5–3 MB) to a
// 1200×630 JPG @ q80, which lands at 150–300 KB. WhatsApp won't fetch
// anything heavier than ~1 MB, so this is the difference between a link
// preview that shows the image and one that silently falls back to the
// generic homepage thumbnail.
const WSRV = 'https://wsrv.nl/?';
function ogImage(src, { w = 1200, h = 630, q = 80 } = {}) {
  if (!src) return src;
  if (src.startsWith(WSRV)) return src;
  const params = new URLSearchParams({
    url: src,
    w: String(w),
    h: String(h),
    fit: 'cover',
    output: 'jpg',
    q: String(q),
    we: '1',
  });
  return `${WSRV}${params.toString()}`;
}

const DEFAULT_OG_IMAGE = `${SITE}/og-default.png`;

// ─── Per-category OG images ─────────────────────────────────────────────────
// Google Search "Top" tab was showing the same homepage thumbnail for every
// OLL result because every route shared `og-default.png`. Mapping by topic
// gives each page family a visually distinct preview (robotics build photos
// for /courses/robotics, the camp poster for /summer-camp, etc.) so social
// previews and SERP image carousels no longer look like duplicates.
const OG = {
  default:        DEFAULT_OG_IMAGE,
  robotics:       ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/h11kmu1i_20260504_122503.jpg'),
  roboticsKit:    ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/gwljm6r9_20260504_122607.jpg'),
  roboticsBuild:  ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/tqatbciw_20260504_124243.jpg'),
  roboticsClass:  ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/ctig02to_IMG-20260504-WA0020.jpg'),
  roboticsCrew:   ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/rhwyg94z_20260504_163950.jpg'),
  ai:             ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/gs8rqk64_ChatGPT%20Image%20Jun%204%2C%202026%2C%2012_57_50%20PM.png'),
  coding:         ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/guo8nycx_ChatGPT%20Image%20Jun%204%2C%202026%2C%2012_52_07%20PM.png'),
  financial:      ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/yor077gl_ChatGPT%20Image%20Jun%204%2C%202026%2C%2001_00_05%20PM.png'),
  entrepreneur:   ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/wus3ar3y_1.png'),
  threeD:         ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/y01nt59y_2.png'),
  summerCamp:     ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/x3ipatnb_Summer%20Camp%20Poster%202026%20%20%28A3%29.png'),
  fathersDay:     ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/2t1vu6l9_ChatGPT%20Image%20Jun%204%2C%202026%2C%2012_50_47%20PM.png'),
  school:         ogImage('https://customer-assets.emergentagent.com/job_bd46440b-dd5c-4da0-88ea-ad65b8f91d70/artifacts/ko80g3wd_images.png'),
  kbcShark:       ogImage('https://customer-assets.emergentagent.com/job_bd46440b-dd5c-4da0-88ea-ad65b8f91d70/artifacts/mkbfftaz_KBC%20Website%20%281%29.png'),
  about:          ogImage('https://customer-assets.emergentagent.com/job_bd46440b-dd5c-4da0-88ea-ad65b8f91d70/artifacts/1a3c9g9x_KBC%20%26%20Shark%20Tank%20Website.png'),
  workshop:       ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/580sl54n_3.png'),
  futureSkills:   ogImage('https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/tg3vboqf_4.png'),
};

// Each route's metadata. The keys are URL paths (with leading slash, no
// trailing slash except '/'). If a route is missing here it still gets
// the default SPA shell — so we only need to list routes where the
// dynamic Helmet meta is critical for sharing/SEO.
const ROUTES = {
  '/': {
    title: 'OLL — Robotics, AI & Coding Classes for Kids in India | Skill Education',
    description: "India's leading future-skills platform for kids 4-16. Live Robotics, AI, Coding, Entrepreneurship & Financial Literacy classes. 500+ schools trust OLL.",
    ogTitle: 'OLL — Robotics, AI & Coding Classes for Kids in India',
    ogDescription: 'Live future-skills classes for ages 4-16. Robotics, AI, Coding, Entrepreneurship & Financial Literacy. As seen on Shark Tank India.',
    ogImage: OG.kbcShark,
    ogType: 'website',
  },

  '/workshops/fathers-day-robotics': {
    title: "Father's Day 2026 Robotics Workshop · ₹500 OFF till Sunday · Mumbai · OLL",
    description: "Father's Day 2026 Mumbai — Sun 21 June, build a real robot with your child (ages 4–12). ₹500 OFF, now ₹1,499. Screen-free, Kandivali & Mira Road.",
    ogTitle: "Father's Day 2026 Robotics Workshop · ₹500 OFF · Mumbai · OLL",
    ogDescription: "₹500 OFF — now ₹1,499 (was ₹1,999) till Sunday only. Build a real robot with your child (ages 4–12). Screen-free · Sun 21 June · Mumbai.",
    ogImage: OG.fathersDay,
    ogType: 'event',
  },

  '/workshops': {
    title: 'OLL Workshops — Hands-on Robotics, AI & STEM Events for Kids',
    description: 'Browse upcoming OLL workshops in Mumbai & online — Robotics, AI, Coding, Father\'s Day specials and parent-child bonding events for ages 4-16.',
    ogTitle: 'OLL Workshops — Robotics, AI & STEM Events for Kids',
    ogDescription: 'Hands-on weekend & holiday workshops for kids age 4-16. Robotics, AI, Coding & parent-child specials.',
    ogImage: OG.workshop,
    ogType: 'website',
  },

  '/about': {
    title: 'About OLL — India\'s Future-Skills Platform for Kids',
    description: 'Meet OLL — India\'s future-skills education platform for kids 4-16. Featured on Shark Tank India and KBC. 500+ schools served nationwide.',
    ogTitle: 'About OLL — As seen on Shark Tank India',
    ogDescription: 'India\'s leading future-skills education platform for kids age 4-16. Robotics, AI, Coding, Entrepreneurship & Financial Literacy.',
    ogImage: OG.about,
    ogType: 'website',
  },

  '/offerings': {
    title: 'OLL Offerings — Robotics, AI, Coding & Financial Literacy for Kids',
    description: 'Explore OLL\'s catalogue of live skill classes & in-school programs: Robotics, AI, Coding, Entrepreneurship and Financial Literacy for ages 4-16.',
    ogTitle: 'OLL Offerings — Live Future-Skills Classes for Kids',
    ogDescription: 'Robotics, AI, Coding, Entrepreneurship & Financial Literacy — taught by trained educators, live online & in-centre.',
    ogImage: OG.futureSkills,
    ogType: 'website',
  },

  '/centers': {
    title: 'OLL Centers — Find a Robotics & Coding Centre Near You',
    description: 'OLL skill-education centres across India. Find your nearest centre for Robotics, AI, Coding, Entrepreneurship and Financial Literacy classes.',
    ogTitle: 'Find an OLL Centre Near You',
    ogDescription: 'Robotics, AI, Coding & STEM centres across India — find the closest one to your child.',
    ogImage: OG.roboticsClass,
    ogType: 'website',
  },

  '/for-schools': {
    title: 'OLL for Schools — Robotics Labs, AI Centres & Coding Programs',
    description: 'Turn your school into a future-skills hub. OLL Robotics Labs, AI Centres, Coding & Entrepreneurship programs run in 500+ schools across India.',
    ogTitle: 'Transform Your School with OLL',
    ogDescription: 'Robotics Labs, AI Centres of Excellence, Coding programs & Entrepreneurship workshops for schools across India.',
    ogImage: OG.school,
    ogType: 'website',
  },

  '/summer-camp': {
    title: 'OLL Summer Camp 2026 — Robotics, AI & Coding for Kids in Mumbai',
    description: 'OLL Summer Camp 2026 — week-long Robotics, AI, Coding, 3D Design and Financial Literacy programs for kids age 4-16 across Mumbai & online.',
    ogTitle: 'OLL Summer Camp 2026 — Robotics, AI & Coding for Kids',
    ogDescription: 'Week-long future-skill camps for kids age 4-16. Robotics · AI · Coding · 3D Design · Financial Literacy. Mumbai & online.',
    ogImage: OG.summerCamp,
    ogType: 'website',
  },

  '/ai-foundations': {
    title: 'AI Foundations — Live AI Course for Teens age 11-16 | OLL',
    description: 'Live cohort-based AI Foundations course for teens 11-16. Build real AI projects, learn LLMs, agents and prompt engineering with OLL\'s educators.',
    ogTitle: 'AI Foundations — Live AI Course for Teens',
    ogDescription: 'Cohort-based live AI course for teens age 11-16. Build real AI projects, learn LLMs, agents and prompt engineering.',
    ogImage: OG.ai,
    ogType: 'website',
  },

  '/future-skills': {
    title: 'OLL Future Skills — Continuous Learning Program for Kids',
    description: 'OLL\'s flagship continuous learning program — Robotics, AI, Coding, Entrepreneurship & Financial Literacy for kids age 4-16.',
    ogTitle: 'OLL Future Skills — Continuous Learning for Kids',
    ogDescription: 'Build real future-skill mastery — Robotics, AI, Coding, Entrepreneurship & Financial Literacy. Cohort-based, live, in-centre or online.',
    ogImage: OG.futureSkills,
    ogType: 'website',
  },

  '/social-media-intern': {
    title: 'Social Media Internship Readiness Program — OLL',
    description: 'Get internship-ready in social media. Learn content strategy, paid ads, analytics & community building from OLL\'s in-house marketing team.',
    ogTitle: 'Social Media Internship Readiness Program',
    ogDescription: 'Hands-on social media internship-readiness program — content, ads, analytics & community building.',
    ogImage: OG.entrepreneur,
    ogType: 'website',
  },

  '/growth-partner': {
    title: 'OLL Growth Partner Program — Earn While Spreading Future Skills',
    description: 'Become an OLL Growth Partner — partner with India\'s leading future-skills brand and earn while bringing Robotics, AI & Coding to your community.',
    ogTitle: 'OLL Growth Partner Program',
    ogDescription: 'Partner with India\'s leading future-skills brand and earn while bringing Robotics, AI & Coding to families & schools near you.',
    ogImage: OG.entrepreneur,
    ogType: 'website',
  },

  '/join-team': {
    title: 'Join OLL — Careers in EdTech & Future-Skills Education',
    description: 'Build the future of education with OLL. Open roles across teaching, content, growth, ops & engineering. Featured on Shark Tank India.',
    ogTitle: 'Join the OLL Team',
    ogDescription: 'Build the future of education. Open roles across teaching, content, growth, ops & engineering.',
    ogImage: OG.kbcShark,
    ogType: 'website',
  },

  '/blogs': {
    title: 'OLL Blog — Robotics, AI, Coding & Parenting Insights',
    description: 'OLL Blog — practical guides on Robotics, AI, Coding, parenting & raising future-ready kids in India.',
    ogTitle: 'OLL Blog — Future-Skills Insights for Parents',
    ogDescription: 'Practical guides on Robotics, AI, Coding & parenting from OLL\'s educators and product team.',
    ogImage: OG.futureSkills,
    ogType: 'website',
  },

  '/resources': {
    title: 'OLL Resources — Free Worksheets, Curriculum & Parent Guides',
    description: 'Free OLL resources — worksheets, mini-curricula, parent guides and skill-building activities for kids age 4-16.',
    ogTitle: 'OLL Resources — Free Worksheets & Parent Guides',
    ogDescription: 'Free worksheets, mini-curricula and skill-building activities for kids age 4-16.',
    ogImage: OG.futureSkills,
    ogType: 'website',
  },

  '/faq': {
    title: 'OLL FAQ — Common Questions About Classes, Pricing & Schedule',
    description: 'Answers to common questions about OLL\'s classes, pricing, schedule, refund policy and how live future-skills learning works.',
    ogTitle: 'OLL FAQ',
    ogDescription: 'Common questions about OLL\'s classes, pricing, schedule and refund policy.',
    ogImage: OG.default,
    ogType: 'website',
  },

  '/student': {
    title: 'OLL for Students — Live Robotics, AI & Coding Classes',
    description: 'OLL\'s live future-skills classes for students age 4-16. Robotics, AI, Coding, Entrepreneurship & Financial Literacy — book a free demo today.',
    ogTitle: 'OLL for Students — Live Future-Skills Classes',
    ogDescription: 'Live cohort-based Robotics, AI, Coding & Entrepreneurship classes for kids age 4-16.',
    ogImage: OG.roboticsBuild,
    ogType: 'website',
  },

  '/educator': {
    title: 'Become an OLL Educator — Teach Robotics, AI & Coding Live',
    description: 'Teach future-skills with OLL. We hire and train passionate educators to deliver live Robotics, AI, Coding & Financial Literacy classes across India.',
    ogTitle: 'Become an OLL Educator',
    ogDescription: 'Teach Robotics, AI, Coding & Financial Literacy live — across India, with full training & support.',
    ogImage: OG.roboticsCrew,
    ogType: 'website',
  },

  '/terms': {
    title: 'Terms of Service — OLL',
    description: 'Terms of Service for OLL — India\'s future-skills education platform.',
    ogTitle: 'OLL — Terms of Service',
    ogDescription: 'Terms of Service for OLL.',
    ogImage: OG.default,
    ogType: 'website',
  },

  '/privacy': {
    title: 'Privacy Policy — OLL',
    description: 'Privacy Policy for OLL — how we collect, use and protect your data.',
    ogTitle: 'OLL — Privacy Policy',
    ogDescription: 'Privacy Policy for OLL — how we collect, use and protect your data.',
    ogImage: OG.default,
    ogType: 'website',
  },

  '/receipt': {
    title: 'Download Payment Receipt — OLL',
    description: 'Get your OLL payment receipt — enter your phone number, verify via WhatsApp OTP and download receipts for online school payments.',
    ogTitle: 'Download your OLL payment receipt',
    ogDescription: 'Verify your phone via WhatsApp OTP and download receipts for online school payments made on oll.co.',
    ogImage: OG.school,
    ogType: 'website',
  },
};

// ─── Programmatically generated dynamic routes ──────────────────────────────
// Google Search Console reported "Discovered – currently not indexed" /
// "Alternate page with proper canonical tag" for these dynamic family pages.
// Without route-specific HTML they all fell back to the homepage shell, so
// Google treated them as duplicates of the homepage. Generating concrete
// per-route entries gives each a unique title + canonical + description so
// Google can index them as distinct pages.

const SUMMER_CAMP_LOCATIONS = [
  'mumbai', 'andheri', 'bandra', 'dombivli', 'kandivali', 'mira-road',
  'thane', 'navi-mumbai', 'pune', 'bangalore', 'delhi', 'gurgaon',
  'noida', 'hyderabad', 'chennai', 'kolkata', 'online',
];
SUMMER_CAMP_LOCATIONS.forEach((loc) => {
  const niceName = loc.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  ROUTES[`/summer-camp/location/${loc}`] = {
    title: `OLL Summer Camp 2026 in ${niceName} — Robotics, AI & Coding for Kids`,
    description: `OLL Summer Camp 2026 in ${niceName} — week-long Robotics, AI, Coding, 3D Design & Financial Literacy programs for kids age 4-16.`,
    ogTitle: `Summer Camp 2026 in ${niceName} · OLL`,
    ogDescription: `Week-long Robotics, AI, Coding, 3D Design & Financial Literacy camps for kids age 4-16 in ${niceName}.`,
    ogImage: OG.summerCamp,
    ogType: 'website',
  };
});

const SUMMER_CAMP_AGES = [
  { slug: '4-6', label: 'Ages 4-6 (Pre-K & Lower KG)' },
  { slug: '6-8', label: 'Ages 6-8 (Grade 1-2)' },
  { slug: '8-10', label: 'Ages 8-10 (Grade 3-4)' },
  { slug: '10-12', label: 'Ages 10-12 (Grade 5-6)' },
  { slug: '12-14', label: 'Ages 12-14 (Grade 7-8)' },
  { slug: '14-16', label: 'Ages 14-16 (Grade 9-10)' },
];
SUMMER_CAMP_AGES.forEach(({ slug, label }) => {
  ROUTES[`/summer-camp/age/${slug}`] = {
    title: `Summer Camp for ${label} — Robotics, AI & Coding | OLL`,
    description: `OLL Summer Camp 2026 for ${label} — age-appropriate Robotics, AI, Coding & 3D Design programs across Mumbai & online.`,
    ogTitle: `Summer Camp for ${label} · OLL`,
    ogDescription: `Age-appropriate Robotics, AI, Coding & 3D Design camps for ${label}.`,
    ogImage: OG.summerCamp,
    ogType: 'website',
  };
});

const SUMMER_CAMP_SKILLS = [
  { slug: 'robotics', label: 'Robotics', og: OG.robotics },
  { slug: 'coding', label: 'Coding', og: OG.coding },
  { slug: 'ai', label: 'AI', og: OG.ai },
  { slug: '3d-design', label: '3D Design', og: OG.threeD },
  { slug: 'financial-literacy', label: 'Financial Literacy', og: OG.financial },
  { slug: 'entrepreneurship', label: 'Entrepreneurship', og: OG.entrepreneur },
];
SUMMER_CAMP_SKILLS.forEach(({ slug, label, og }) => {
  ROUTES[`/summer-camp/skill/${slug}`] = {
    title: `${label} Summer Camp 2026 for Kids — Mumbai & Online | OLL`,
    description: `OLL Summer Camp 2026 — week-long ${label} programs for kids age 4-16, taught live in Mumbai & online by trained educators.`,
    ogTitle: `${label} Summer Camp 2026 · OLL`,
    ogDescription: `Week-long ${label} camps for kids age 4-16. Live online & across Mumbai.`,
    ogImage: og,
    ogType: 'website',
  };
});

const COURSES = [
  { slug: 'robotics', label: 'Robotics', desc: 'Live Robotics classes for kids age 4-16 — build real robots, learn microcontrollers & programming with OLL trained educators.', og: OG.robotics },
  { slug: 'coding', label: 'Coding', desc: 'Live Coding classes for kids age 4-16 — Scratch, Python, JavaScript & full-stack web with OLL trained educators.', og: OG.coding },
  { slug: 'ai', label: 'AI', desc: 'Live AI classes for kids age 8-16 — build AI projects, learn LLMs, prompt engineering & ML fundamentals with OLL educators.', og: OG.ai },
  { slug: 'financial', label: 'Financial Literacy', desc: 'Live Financial Literacy for kids age 8-16 — money sense, budgeting, investing & entrepreneurship with OLL educators.', og: OG.financial },
  { slug: 'entrepreneurship', label: 'Entrepreneurship', desc: 'Live Entrepreneurship for kids age 10-16 — idea, build, pitch & sell with OLL educators and real mentors.', og: OG.entrepreneur },
];
ROUTES['/courses'] = {
  title: 'OLL Courses — Live Robotics, AI, Coding & Future-Skills Classes',
  description: 'Browse all OLL courses — live Robotics, AI, Coding, Financial Literacy & Entrepreneurship classes for kids age 4-16.',
  ogTitle: 'OLL Courses — Live Future-Skills for Kids',
  ogDescription: 'Live Robotics, AI, Coding, Financial Literacy & Entrepreneurship classes for kids age 4-16.',
  ogImage: OG.futureSkills,
  ogType: 'website',
};
COURSES.forEach(({ slug, label, desc, og }) => {
  ROUTES[`/courses/${slug}`] = {
    title: `${label} for Kids — Live ${label} Classes Online & in Mumbai | OLL`,
    description: desc,
    ogTitle: `${label} Classes for Kids · OLL`,
    ogDescription: desc,
    ogImage: og,
    ogType: 'website',
  };
});

const SCHOOL_OFFERINGS = [
  { cat: 'robotics', slug: 'robotics-lab-setup', label: 'Robotics Lab Setup', desc: 'Turn-key Robotics Lab setup for schools — equipment, curriculum, teacher training & ongoing support from OLL.', og: OG.roboticsKit },
  { cat: 'robotics', slug: 'robotics-curriculum-kits', label: 'Robotics Curriculum & Kits', desc: 'Age-graded Robotics curriculum + student kits for schools — Grades 1-10, mapped to NEP 2020.', og: OG.roboticsBuild },
  { cat: 'robotics', slug: 'robotics-afterschool', label: 'Robotics After-School Program', desc: 'After-school Robotics program delivered by OLL educators on campus — Grades 1-10.', og: OG.roboticsClass },
  { cat: 'ai', slug: 'ai-center-excellence', label: 'AI Centre of Excellence', desc: 'AI Centre of Excellence for schools — full curriculum, infra, teacher upskilling & student showcase.', og: OG.ai },
  { cat: 'ai', slug: 'ai-foundations', label: 'AI Foundations for Schools', desc: 'Cohort-based AI Foundations curriculum for school students — taught by OLL AI educators.', og: OG.ai },
  { cat: 'coding', slug: 'python-curriculum', label: 'Python Curriculum', desc: 'Grade-wise Python curriculum for schools — Grades 6-10, project-based, mapped to CBSE & ICSE.', og: OG.coding },
  { cat: 'coding', slug: 'coding-afterschool', label: 'Coding After-School Program', desc: 'After-school coding program for schools — Scratch, Python & web development for Grades 1-10.', og: OG.coding },
  { cat: 'financial-literacy', slug: 'financial-bootcamp', label: 'Financial Literacy Bootcamp', desc: 'Financial Literacy bootcamp for school students — money sense, budgeting & investing fundamentals.', og: OG.financial },
  { cat: 'financial-literacy', slug: 'entrepreneurship-workshop', label: 'Entrepreneurship Workshop', desc: 'Hands-on Entrepreneurship workshop for school students — idea, build, pitch & sell, with real mentors.', og: OG.entrepreneur },
];
ROUTES['/school-offerings'] = {
  title: 'OLL for Schools — Robotics, AI & Coding Programs for K-12 Schools',
  description: 'Turn your school into a future-skills hub. OLL delivers Robotics Labs, AI Centres, Coding & Entrepreneurship programs to 500+ schools across India.',
  ogTitle: 'OLL for Schools — Robotics, AI, Coding & Entrepreneurship',
  ogDescription: 'Robotics Labs, AI Centres, Coding & Entrepreneurship programs for K-12 schools across India.',
  ogImage: OG.school,
  ogType: 'website',
};
SCHOOL_OFFERINGS.forEach(({ cat, slug, label, desc, og }) => {
  ROUTES[`/school-offerings/${cat}/${slug}`] = {
    title: `${label} for Schools — OLL`,
    description: desc,
    ogTitle: `${label} · OLL for Schools`,
    ogDescription: desc,
    ogImage: og,
    ogType: 'website',
  };
});

ROUTES['/school'] = {
  title: 'OLL for Schools — Robotics Labs, AI Centres & Coding Programs',
  description: 'Turn your school into a future-skills hub. OLL Robotics Labs, AI Centres, Coding & Entrepreneurship programs serve 500+ schools across India.',
  ogTitle: 'OLL for Schools',
  ogDescription: 'Robotics Labs, AI Centres, Coding & Entrepreneurship programs for K-12 schools across India.',
  ogImage: OG.school,
  ogType: 'website',
};

ROUTES['/school/advance-robotics-and-ai-curriculum-books-with-kits-for-grades-3-to-10'] = {
  title: 'Advance Robotics & AI Curriculum & Kits · Grades 3–10 | OLL',
  description: 'Turnkey Advance Robotics, IoT & AI curriculum with snap-fit kits, Arduino, OLED displays & ESP32 Voice AI for Grades 3–10. STEM.org certified & NEP 2020 aligned.',
  ogTitle: 'Advance Robotics & AI Curriculum & Kits (Grades 3–10) | OLL',
  ogDescription: 'Complete Grade 3–10 robotics, IoT & AI curriculum with 116+ hands-on builds, snap-fit kits, Arduino/ESP32 stacks, teacher training & IIT Bombay finale.',
  ogImage: `${SITE}/school/advance/advance_page_1.webp`,
  ogType: 'website',
};

ROUTES['/school/composite-skill-lab-cbse-skill-education-grades-6-to-10'] = {
  title: 'Composite Skill Lab (CSL) for CBSE Schools · Grades 6–10 | OLL',
  description: 'Turnkey Composite Skill Lab setup compliant with CBSE Circular Skill-75/2024 & NEP 2020. 110 hrs/year multi-sector kits, Grade 6–10 books, Kaushal Bodh & LMS.',
  ogTitle: 'CBSE Composite Skill Lab (CSL) Turnkey Setup · Grades 6–10 | OLL',
  ogDescription: 'Compliant with CBSE Skill-75/2024: Agriculture & Hydroponics, AI/Electronics, Apparel, Carpentry, Healthcare, Retail POS & 110-hr Grades 6–10 curriculum.',
  ogImage: `${SITE}/school/composite/csl_page_1.webp`,
  ogType: 'website',
};

ROUTES['/school/after-school-robo-club-robotics-ai-stem-learning-center'] = {
  title: 'After-School Robo Club · In-School Robotics & AI Center | OLL',
  description: 'Turn school classrooms after hours into a revenue-generating Robotics, AI, Coding & 3D Printing center for ages 3–16. Turnkey hardware, IIT Bombay finale & flexible models.',
  ogTitle: 'After-School Robo Club · In-School Robotics & AI Center | OLL',
  ogDescription: 'Turnkey After-School Robo Club for ages 3–16: 3D printers, laser cutters, AI vision, School-Managed or OLL-Managed models & IIT Bombay Techfest finale.',
  ogImage: `${SITE}/school/afterschool/asc_page_1.webp`,
  ogType: 'website',
};

ROUTES['/school/entrepreneurship-and-financial-literacy-bootcamp-for-schools'] = {
  title: 'Financial Literacy & Entrepreneurship Bootcamp for Schools · Ages 3–16 | OLL',
  description: 'Experiential Financial Literacy & Entrepreneurship bootcamp for schools (Ages 3–16). Mock banks, stock simulator, product prototyping & startup pitch decks by OLL.',
  ogTitle: 'Financial Literacy & Entrepreneurship Bootcamp for Schools | OLL',
  ogDescription: '18-module experiential money management & startup venture bootcamp for Ages 3–7, 8–11 & 12–16. Backed by Shark Tank India & KBC.',
  ogImage: `${SITE}/school/entrepreneurship/ent_page_1.webp`,
  ogType: 'website',
};

ROUTES['/school/stem-preschool'] = {
  title: 'STEM Preschool Curriculum (Jr. KG & Sr. KG · Ages 3–5) | OLL',
  description: 'Bring screen-free STEAM learning to your preschool. 16 hands-on projects each in Jr. KG & Sr. KG across Science, Coding Bot, Paper Circuits & Lego. NEP 2020 aligned.',
  ogTitle: 'STEM Preschool Curriculum (Jr. KG & Sr. KG) — Small Hands, Big Ideas | OLL',
  ogDescription: 'Hands-on, screen-free STEAM curriculum for ages 3–5: Science Experiments, Coding Bot, Paper Circuits & Lego Construction with kits and teacher training.',
  ogImage: `${SITE}/franchise/hero-kid.webp`,
  ogType: 'website',
};

ROUTES['/school/robotics-ai-lab-for-schools-turnkey-solution'] = {
  title: 'AI and Robotics Lab for Schools · Grades 1-8 | OLL Turnkey Solution',
  description: "OLL's turnkey Robotics & AI Lab for schools — end-to-end program for Grades 1-8 with curriculum, kits, teacher training and STEM.org accreditation. Aligned with NEP 2020 & NCF 2023.",
  ogTitle: 'AI & Robotics Lab for Schools (Grade 1–8) | OLL Turnkey Solution',
  ogDescription: "OLL's turnkey Robotics & AI Lab for schools — curriculum, kits, teacher training, competitions and STEM.org-accredited outcomes. Grades 1–8.",
  ogImage: OG.roboticsBuild,
  ogType: 'website',
};

ROUTES['/school/icse-robotics-and-ai-curriculum-books-with-practical-activity-kits-for-class-9th-and10th'] = {
  title: 'ICSE Robotics & AI Kit · Class 9 & 10 · Books + Lab | OLL',
  description: 'ICSE Group 3 Code 66 Robotics & AI Curriculum. STEM.org-accredited practical kit + Grade 9 & 10 textbooks + 30+ activities. Trusted by 400+ schools. Book a demo.',
  ogTitle: 'ICSE Robotics & AI Kit · Class 9 & 10 (Code 66) | OLL',
  ogDescription: 'Board-exam-ready ICSE Group 3 Code 66 Robotics & AI textbooks, 36-item practical kit, virtual labs & Python projects.',
  ogImage: OG.roboticsKit,
  ogType: 'website',
};

ROUTES['/school/icse-ict-robotics-ai-and-coding-curriculum-with-practical-activity-books-for-class-1-to-8'] = {
  title: 'ICSE All in 1 - ICT, AI, Coding & Robotics Curriculum for Classes 1 to 8 | OLL',
  description: "Transform your school with OLL's 4-in-1 ICT, Coding, Robotics and AI Curriculum for ICSE Classes 1 to 8 with practical activity books, Virtual Labs & teacher LMS.",
  ogTitle: 'ICSE Future Skills (4-in-1) · ICT, Coding, AI & Robotics · Classes 1–8 | OLL',
  ogDescription: 'ICT + Coding + AI + Robotics under one curriculum, one book, one weekly period for ICSE Grades 1–8.',
  ogImage: OG.futureSkills,
  ogType: 'website',
};

ROUTES['/school/cbse-ict-robotics-ai-and-coding-curriculum-with-practical-activity-books-for-class-1-to-8'] = {
  title: 'CBSE All in 1 - ICT, AI, Coding & Robotics Curriculum for Classes 1 to 8 | OLL',
  description: "Transform your school with OLL's 4-in-1 ICT, Coding, Robotics and AI Curriculum for CBSE Classes 1 to 8 (Code 417/843 ready) with activity books, Virtual Labs & LMS.",
  ogTitle: 'CBSE Future Skills (4-in-1) · ICT, Coding, AI & Robotics · Classes 1–8 | OLL',
  ogDescription: 'ICT + Coding + AI + Robotics under one curriculum, one book, one weekly period for CBSE Grades 1–8.',
  ogImage: OG.futureSkills,
  ogType: 'website',
};

ROUTES['/school/cs/cbse-computational-thinking-ai-books-activities-for-classes-3-to-8'] = {
  title: 'CBSE CT & AI Curriculum · Classes 3-8 · Books + Lab + LMS | OLL',
  description: 'CBSE-mandated Computational Thinking & AI curriculum for Classes 3-8 (Acad-15/2026). OLL delivers workbooks, a virtual CT & AI lab and teacher LMS. Book a demo.',
  ogTitle: 'CBSE Computational Thinking & AI Curriculum · Classes 3–8 | OLL',
  ogDescription: 'Aligned with CBSE Circular Acad-15/2026: interactive books, browser skill games virtual lab & teacher LMS.',
  ogImage: OG.ai,
  ogType: 'website',
};

ROUTES['/school/atal-tinkering-lab-atl-servicing-curriculum-and-support'] = {
  title: 'Atal Tinkering Lab (ATL) Servicing & Curriculum · Grades 6–12 | OLL',
  description: 'Complete Atal Tinkering Lab (ATL) servicing, 7-year Grades 6–12 curriculum (168 sessions), teacher hiring, inventory audits, STEM.org certification & IIT Bombay Techfest prep.',
  ogTitle: 'Atal Tinkering Lab (ATL) Servicing & 7-Year Curriculum | OLL',
  ogDescription: 'Turnkey ATL management: 11-pillar school support, 168 structured sessions (Grades 6–12), 6-month teacher replacement guarantee, lab interiors & IIT Bombay Techfest.',
  ogImage: `${SITE}/school/afterschool/asc_page_6.webp`,
  ogType: 'website',
};

module.exports = { SITE, ROUTES, DEFAULT_OG_IMAGE, ogImage };
