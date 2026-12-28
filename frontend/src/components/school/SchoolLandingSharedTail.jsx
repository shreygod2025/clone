import { Link } from 'react-router-dom';
import {
  ArrowRight, Award, BookOpen, GraduationCap, LifeBuoy, Phone, Sparkles, Trophy,
} from 'lucide-react';
import { RB_SHARED_CSS, RbAboutOLL, RbRealSchools } from './RbTrustSections';
import { RbAllShowcaseSections } from './RbShowcaseSections';

const SUPPORT = [
  { Icon: BookOpen, title: 'Weekly Learning Workshops', body: 'Ongoing pedagogy refreshers, every week — with the OLL Academic Team.' },
  { Icon: LifeBuoy, title: '24×7 Doubt Solving', body: 'Dedicated WhatsApp group for real-time doubt solving with expert educators.' },
  { Icon: Phone, title: 'Video Call Expert Support', body: 'On-demand video calls with senior OLL educators — anytime, any grade.' },
  { Icon: Award, title: 'STEM.org Certification', body: 'Every teacher earns a globally recognised STEM.org educator certificate.' },
];

const TRAINING = [
  { month: 'Month 1', days: '6 Days', title: 'Initial Training Workshop', Icon: GraduationCap, color: '#DC2626' },
  { month: 'Month 3', days: '3 Days', title: 'Competition Prep', Icon: Trophy, color: '#1E3A8A' },
  { month: 'Month 6', days: '2 Days', title: 'Exhibition Prep', Icon: Sparkles, color: '#1D4ED8' },
  { month: 'Month 8', days: '2 Days', title: 'Advanced Refresher', Icon: Award, color: '#0A1F44' },
];

const JOURNEY = [
  { level: 'Foundation', title: 'Explore', detail: 'Beginner Robotics · Grades 1–4', color: '#DC2626' },
  { level: 'Intermediate', title: 'Build & Compete', detail: 'Sensors, coding, teamwork · Grades 5–7', color: '#1D4ED8' },
  { level: 'Advanced', title: 'Innovate', detail: 'IoT, automation, showcase · Grades 8–10', color: '#0A1F44' },
];

export function SchoolTeacherEmpowerment() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-b from-white to-slate-50 px-4 sm:px-5 py-12 sm:py-16" data-testid="shared-teacher-empowerment">
      <style>{RB_SHARED_CSS}</style>
      <div className="relative z-10 mx-auto max-w-6xl">
        <header className="mx-auto mb-10 sm:mb-12 max-w-4xl text-center">
          <p className="rb-hand text-2xl sm:text-3xl text-[#DC2626]">empowering educators</p>
          <h2 className="rb-h2 mt-1 text-3xl leading-tight text-[#0A1F44] sm:text-5xl">Year Long Teacher Empowerment Program.</h2>
          <p className="mx-auto mt-4 max-w-4xl text-sm sm:text-base leading-relaxed text-slate-600">
            We believe in empowering our school’s teachers to make this a long-term sustainable program — <strong className="text-[#0A1F44]">Computers, Science and Maths teachers</strong> are preferred to teach this program. At the end, all teachers get a certification from <strong className="text-[#0A1F44]">STEM.org</strong>. Empower them with the tools to implement advanced technologies in education. Our focus on continuous professional development ensures quality education, preparing students for a digitized future.
          </p>
        </header>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" data-testid="shared-teacher-timeline">
          {TRAINING.map(({ month, days, title, Icon, color }) => (
            <article key={month} className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 text-center shadow-sm">
              <span className="mx-auto mb-3 sm:mb-4 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-full text-white shadow" style={{ backgroundColor: color }}><Icon size={20} /></span>
              <p className="text-[11px] sm:text-xs font-bold uppercase tracking-[.2em]" style={{ color }}>{month}</p>
              <p className="rb-num mt-1 text-2xl sm:text-3xl text-[#0A1F44]">{days}</p>
              <p className="mt-1.5 sm:mt-2 text-xs sm:text-sm font-semibold text-slate-600">{title}</p>
            </article>
          ))}
        </div>
        <div className="mt-6 sm:mt-8 grid gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="shared-teacher-support">
          {SUPPORT.map(({ Icon, title, body }) => (
            <article key={title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-[#DC2626]"><Icon size={21} /></span>
              <h3 className="font-bold text-[#0A1F44]">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function SchoolProofSections() {
  return (
    <div data-testid="shared-school-proof">
      <RbAllShowcaseSections />
      <RbAboutOLL />
      <RbRealSchools />
    </div>
  );
}

export function SchoolGrowthPath() {
  return (
    <section className="bg-white px-4 sm:px-5 py-12 sm:py-16" data-testid="shared-growth-path">
      <style>{RB_SHARED_CSS}</style>
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 sm:mb-10 text-center">
          <p className="rb-hand text-2xl sm:text-3xl text-[#DC2626]">a long-term journey</p>
          <h2 className="rb-h2 mt-1 text-3xl text-[#0A1F44] sm:text-5xl">Start here. Then go advanced.</h2>
          <p className="rb-serif mx-auto mt-3 max-w-2xl text-sm sm:text-base italic text-slate-600">OLL is a long-term partner — not a one-year Robotics vendor.</p>
        </header>
        <div className="grid gap-3.5 sm:gap-4">
          {JOURNEY.map(({ level, title, detail, color }, index) => (
            <article key={level} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:gap-6 sm:p-6">
              <span className="rb-num flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-2xl text-lg sm:text-xl text-white" style={{ background: `linear-gradient(135deg, ${color}, #0A1F44)` }}>0{index + 1}</span>
              <div><p className="text-[11px] sm:text-xs font-bold uppercase tracking-[.18em]" style={{ color }}>{level}</p><h3 className="rb-h3 mt-1 text-xl sm:text-2xl font-semibold text-[#0A1F44]">{title}</h3><p className="mt-1 text-sm sm:text-base text-slate-600">{detail}</p></div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function SchoolDemoCta() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-br from-[#DC2626] to-[#1E3A8A] px-4 sm:px-5 py-16 sm:py-20 text-white" data-testid="shared-school-demo-cta">
      <style>{RB_SHARED_CSS}</style>
      <div className="relative z-10 mx-auto max-w-3xl text-center">
        <Sparkles size={34} className="mx-auto mb-4 text-red-200" />
        <h2 className="rb-h2 text-3xl leading-tight sm:text-6xl">Ready to build your future-skills powerhouse?</h2>
        <p className="rb-serif mt-4 text-base sm:text-lg italic text-white/90">Start your school’s Robotics journey with OLL.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/school" className="inline-flex items-center gap-2 rounded-full bg-white px-6 sm:px-7 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-[#0A1F44] shadow-lg">Book a School Demo <ArrowRight size={17} /></Link>
          <a href="tel:+919820106645" className="inline-flex items-center gap-2 rounded-full border border-white/60 px-6 sm:px-7 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-white">Talk to an OLL Expert <Phone size={16} /></a>
        </div>
        <p className="mt-8 text-xs sm:text-sm font-semibold uppercase tracking-widest text-white/85">Free · No commitment · 30-min walkthrough</p>
      </div>
    </section>
  );
}
