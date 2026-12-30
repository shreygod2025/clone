import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Quote } from 'lucide-react';
import { RB_SHARED_CSS } from './RbTrustSections';
import { RbSkillsCarousel } from './RbSkillsCarousel';

export const STUDENT_PARENT_MEDIA = [
  {
    type: 'image',
    src: 'https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/h11kmu1i_20260504_122503.jpg',
    label: 'Live Class',
    caption: 'Students wiring and testing circuit modules',
  },
  {
    type: 'video',
    src: 'https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/5h69is60_20260504_122331.mp4',
    label: 'Hands-on Build',
    caption: 'Kids assembling their robotics & AI lab kit',
  },
  {
    type: 'image',
    src: 'https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/gwljm6r9_20260504_122607.jpg',
    label: 'Build Station',
    caption: 'Pair-builds inside the school robotics lab',
  },
  {
    type: 'video',
    src: 'https://customer-assets.emergentagent.com/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/9p89o2y6_20260504_154936.mp4',
    label: 'Class Showcase',
    caption: 'Students demonstrating what they built',
  },
];

export function RbStudentMediaRow({ items = STUDENT_PARENT_MEDIA }) {
  return (
    <div className="rb-parent-media-grid" data-testid="rb-parent-media-row">
      {items.map((item, idx) => (
        <div key={idx} className="rb-parent-media-card">
          <div className="rb-parent-media-frame">
            {item.type === 'video' ? (
              <video
                src={item.src}
                controls
                muted
                playsInline
                preload="metadata"
                aria-label={item.caption}
              />
            ) : (
              <img src={item.src} alt={item.caption} loading="lazy" />
            )}
            <span className="rb-parent-media-pill">{item.label}</span>
          </div>
          <div className="rb-parent-media-cap">{item.caption}</div>
        </div>
      ))}
    </div>
  );
}

const TECHFEST_LOGO =
  'https://customer-assets-v7afamib.emergentagent.net/job_fb8cd4bf-3b7a-429f-a2a5-3e03f993cb50/artifacts/cj9em2vn_image.png';

const PARENT_QUOTES = [
  'My child couldn\u2019t stop talking about what they built.',
  'It\u2019s amazing to see them actually create something.',
  'Every week she comes home with a new project — and a bigger smile.',
];

const SHOWCASE_CSS = `
  /* ── IIT Bombay Stage responsive sizing ── */
  .rb-stage-backdrop {
    position: relative;
    min-height: 600px;
    background: radial-gradient(ellipse at 50% 15%, rgba(255,244,200,0.28) 0%, rgba(96,165,250,0.18) 20%, rgba(30,58,138,0.35) 45%, rgba(10,15,40,0.9) 75%);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    padding: 3rem 2rem;
  }
  .rb-stage-beam {
    position: absolute; top: 0; left: 50%; transform: translateX(-50%);
    width: 0; height: 0;
    border-left: 220px solid transparent; border-right: 220px solid transparent;
    border-top: 600px solid rgba(255, 244, 200, 0.18);
    filter: blur(24px); pointer-events: none;
  }
  .rb-stage-tf-card {
    margin-top: 2rem; background: #fff; display: inline-block;
    padding: 1.25rem 2rem; border-radius: 0.75rem;
    box-shadow: 0 30px 80px rgba(255,244,200,0.32), 0 0 0 4px rgba(255,255,255,0.12);
  }
  .rb-stage-tf-card img { height: 78px; width: auto; display: block; }
  .rb-stage-platform {
    position: relative; height: 120px;
    background: linear-gradient(180deg, #2D1810 0%, #5C3421 40%, #3D2214 100%);
    border-top: 4px solid #DC2626;
    box-shadow: 0 -8px 30px rgba(220,38,38,0.25);
    overflow: hidden; z-index: 3;
  }
  .rb-stage-curtain { bottom: 120px; }

  @media (max-width: 640px) {
    .rb-stage-backdrop { min-height: 360px; padding: 2.25rem 1rem; }
    .rb-stage-beam {
      border-left-width: 120px; border-right-width: 120px;
      border-top-width: 360px;
    }
    .rb-stage-tf-card { margin-top: 1.25rem; padding: 0.85rem 1.25rem; }
    .rb-stage-tf-card img { height: 52px; }
    .rb-stage-platform { height: 84px; }
    .rb-stage-curtain { bottom: 84px; }
    .rb-stage-light:nth-child(even) { display: none; }
  }

  /* ── Admissions growth chart ── */
  .rb-adm-wrap {
    display: grid; grid-template-columns: 340px 1fr; gap: 2rem; align-items: center;
    background: linear-gradient(135deg, #FFF 0%, #FFF6F6 100%);
    border: 1px solid #FCA5A5; border-radius: 1.5rem; padding: 2rem;
    box-shadow: 0 20px 60px rgba(220,38,38,0.10); overflow: hidden; position: relative;
  }
  .rb-adm-wrap::before {
    content: ''; position: absolute; top: -80px; right: -80px; width: 260px; height: 260px;
    border-radius: 50%; background: radial-gradient(circle, rgba(220,38,38,0.18), transparent 70%); pointer-events: none;
  }
  .rb-adm-big {
    font-family: 'Zing Rust', 'Anton', sans-serif;
    font-size: clamp(3.2rem, 6vw, 5.5rem); line-height: 0.95;
    background: linear-gradient(135deg, #DC2626 0%, #7F1D1D 100%);
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
    letter-spacing: -0.02em;
  }
  .rb-adm-lbl {
    font-family: 'Proxima Nova', 'Montserrat', sans-serif;
    font-weight: 700; color: #0A1F44; font-size: 1rem;
    letter-spacing: 0.02em; margin-top: 0.6rem; line-height: 1.35;
  }
  .rb-adm-sub { font-size: 0.85rem; color: #64748B; line-height: 1.55; margin-top: 0.5rem; }
  .rb-adm-chart { position: relative; width: 100%; aspect-ratio: 560 / 260; min-height: 185px; max-height: 270px; }
  .rb-adm-chart svg { width: 100%; height: 100%; display: block; overflow: visible; }
  .rb-adm-area { fill: url(#rbAdmArea); opacity: 0; animation: rb-adm-fadein 1.1s .7s ease forwards; }
  .rb-adm-line {
    fill: none; stroke: #DC2626; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round;
    stroke-dasharray: 1000; stroke-dashoffset: 1000;
    animation: rb-adm-draw 1.6s .1s ease-out forwards;
    filter: drop-shadow(0 4px 8px rgba(220,38,38,0.35));
  }
  @keyframes rb-adm-draw { to { stroke-dashoffset: 0; } }
  @keyframes rb-adm-fadein { to { opacity: 1; } }
  .rb-adm-dot { fill: #fff; stroke: #DC2626; stroke-width: 3; opacity: 0; animation: rb-adm-pop .35s ease forwards; }
  .rb-adm-badge { opacity: 0; animation: rb-adm-pop .4s ease forwards; }
  @keyframes rb-adm-pop { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .rb-adm-grid { stroke: #E2E8F0; stroke-width: 1; stroke-dasharray: 4 4; }
  .rb-adm-xlbl { font-family: 'Proxima Nova', 'Montserrat', sans-serif; font-size: 11px; font-weight: 700; fill: #64748B; letter-spacing: 0.06em; }

  @media (max-width: 900px) {
    .rb-adm-wrap { grid-template-columns: 1fr !important; gap: 1.25rem; padding: 1.25rem; }
  }

  /* ── Real student photos & videos row above admissions chart ── */
  .rb-parent-media-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1rem;
    margin-bottom: 1.75rem;
  }
  @media (max-width: 960px) {
    .rb-parent-media-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 520px) {
    .rb-parent-media-grid {
      display: flex;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
      gap: 0.75rem;
      padding-bottom: 4px;
    }
    .rb-parent-media-grid::-webkit-scrollbar { display: none; }
    .rb-parent-media-card { flex: 0 0 78%; scroll-snap-align: start; }
  }
  .rb-parent-media-card {
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 1.1rem;
    overflow: hidden;
    box-shadow: 0 10px 26px rgba(15,30,80,0.07);
    transition: transform 0.25s ease, box-shadow 0.25s ease;
  }
  .rb-parent-media-card:hover {
    transform: translateY(-4px);
    box-shadow: 0 18px 38px rgba(220,38,38,0.14);
  }
  .rb-parent-media-frame {
    position: relative;
    aspect-ratio: 4 / 3;
    background: #0A1F44;
    overflow: hidden;
  }
  .rb-parent-media-frame img,
  .rb-parent-media-frame video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .rb-parent-media-pill {
    position: absolute;
    top: 10px;
    left: 10px;
    background: rgba(10,31,68,0.82);
    color: #FFFFFF;
    font-family: 'Proxima Nova', 'Montserrat', sans-serif;
    font-size: 0.64rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    padding: 4px 9px;
    border-radius: 999px;
    pointer-events: none;
  }
  .rb-parent-media-cap {
    padding: 0.65rem 0.85rem;
    font-size: 0.78rem;
    font-weight: 600;
    color: #334155;
    line-height: 1.35;
  }
  @media (max-width: 640px) {
    .rb-sec-pad { padding: 3.25rem 1rem !important; }
    .rb-2col { grid-template-columns: 1fr !important; gap: 1.75rem !important; }
    .rb-2col > *, .rb-adm-wrap > * { min-width: 0; max-width: 100%; }
    .rb-quote-box { padding: 1.5rem 1.25rem !important; }
    .rb-stage-floor-lbl { white-space: normal !important; width: 100%; text-align: center; padding: 0 1rem; letter-spacing: 0.16em !important; }
  }

  /* ── STEM Certificate — scroll-in scale animation ── */
  .rb-cert-frame {
    position: relative; opacity: 0; transform: scale(0.7) translateY(30px);
    transform-origin: center center;
    transition: transform 0.9s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.7s ease;
    will-change: transform, opacity;
    filter: drop-shadow(0 40px 80px rgba(15, 30, 80, 0.24));
  }
  .rb-cert-frame.rb-cert-in { opacity: 1; transform: scale(1) translateY(0); }
  .rb-cert-frame img {
    width: 100%; height: auto; display: block; border-radius: 14px;
    border: 1px solid #E2E8F0; box-shadow: 0 30px 80px rgba(15, 30, 80, 0.16);
  }
  .rb-cert-frame::after {
    content: ''; position: absolute; inset: 0; border-radius: 14px;
    background: linear-gradient(135deg, rgba(220,38,38,0.10) 0%, rgba(30,58,138,0.10) 100%);
    mix-blend-mode: overlay; pointer-events: none; opacity: 0; transition: opacity 0.8s ease 0.6s;
  }
  .rb-cert-frame.rb-cert-in::after { opacity: 1; }
  .rb-cert-badge {
    position: absolute; top: -14px; right: -10px;
    background: linear-gradient(135deg, #DC2626, #1E3A8A); color: #fff;
    padding: 0.5rem 1rem; border-radius: 999px;
    font-family: 'Proxima Nova', 'Montserrat', sans-serif;
    font-size: 0.7rem; font-weight: 800; letter-spacing: 0.18em; text-transform: uppercase;
    box-shadow: 0 12px 30px rgba(220,38,38,0.35); z-index: 2;
    opacity: 0; transform: scale(0.6) rotate(-8deg);
    transition: transform 0.6s cubic-bezier(0.34, 1.56, 0.64, 1) 0.55s, opacity 0.5s ease 0.55s;
  }
  .rb-cert-frame.rb-cert-in .rb-cert-badge { opacity: 1; transform: scale(1) rotate(-8deg); }
  @media (max-width: 640px) {
    .rb-cert-badge {
      top: -10px; right: 8px; padding: 0.38rem 0.75rem;
      font-size: 0.6rem; letter-spacing: 0.13em;
    }
  }

  .rb-fade-in { animation: rb-fade .55s ease both; }
  @keyframes rb-fade { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
`;

export function RbNationalStage() {
  const stageRef = useRef(null);
  const [curtainProgress, setCurtainProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const raw = (vh - rect.top) / (vh * 0.85);
      setCurtainProgress(Math.max(0, Math.min(1, raw)));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <section
      data-testid="rb-iit"
      style={{ position: 'relative', padding: '3rem 1rem 0', background: '#0A1F44', color: '#fff', overflow: 'hidden' }}
    >
      <style>{RB_SHARED_CSS + SHOWCASE_CSS}</style>
      <div className="rb-orb rb-orb-red"   style={{ width: 400, height: 400, top: -120, left: -80, opacity: 0.3 }} />
      <div className="rb-orb rb-orb-light" style={{ width: 400, height: 400, bottom: 200, right: -80, opacity: 0.3 }} />

      <div style={{ position: 'relative', maxWidth: 1180, margin: '0 auto 2.5rem', textAlign: 'center', zIndex: 2 }}>
        <div className="rb-hand" style={{ color: '#FCA5A5', fontSize: '1.5rem' }}>the big stage</div>
        <h2 className="rb-h2" style={{ fontSize: 'clamp(1.85rem, 4.4vw, 3rem)', lineHeight: 1.05, color: '#fff', marginTop: '0.35rem' }}>
          Put your school on a <span style={{ color: '#FCA5A5' }}>national stage.</span>
        </h2>
        <p style={{ fontFamily: "'Proxima Nova', 'Montserrat', sans-serif", fontWeight: 300, fontSize: 'clamp(0.92rem, 2vw, 1.05rem)', color: 'rgba(255,255,255,0.75)', maxWidth: 640, margin: '0.9rem auto 0', lineHeight: 1.6 }}>
          Give your students the opportunity to showcase what they&apos;ve built — at one of India&apos;s largest technology festivals.
        </p>
      </div>

      <div ref={stageRef} data-testid="rb-stage" style={{ position: 'relative', maxWidth: 1180, margin: '0 auto', paddingBottom: '1.75rem', zIndex: 2 }}>
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 40, background: 'linear-gradient(180deg, #7A1616 0%, #4A0E0E 100%)', borderBottom: '3px solid #DC2626', boxShadow: '0 6px 20px rgba(220,38,38,0.35)', zIndex: 5 }} />

        <div
          className="rb-curtain rb-stage-curtain"
          style={{
            position: 'absolute', top: 40, left: 0, width: '50%',
            background: 'linear-gradient(90deg, #4A0E0E 0%, #7A1616 55%, #A11A1A 90%, #B91C1C 100%)',
            boxShadow: 'inset -30px 0 60px rgba(0,0,0,0.5)', zIndex: 4, borderRight: '2px solid rgba(0,0,0,0.3)',
            backgroundImage: 'linear-gradient(90deg, #4A0E0E 0%, #7A1616 55%, #A11A1A 90%, #B91C1C 100%), repeating-linear-gradient(90deg, rgba(0,0,0,0.15) 0 2px, transparent 2px 24px)',
            backgroundBlendMode: 'overlay',
            transform: `translateX(${-curtainProgress * 96}%)`,
            transition: 'transform 0.08s linear',
          }}
        />
        <div
          className="rb-curtain rb-stage-curtain"
          style={{
            position: 'absolute', top: 40, right: 0, width: '50%',
            background: 'linear-gradient(-90deg, #4A0E0E 0%, #7A1616 55%, #A11A1A 90%, #B91C1C 100%)',
            boxShadow: 'inset 30px 0 60px rgba(0,0,0,0.5)', zIndex: 4, borderLeft: '2px solid rgba(0,0,0,0.3)',
            backgroundImage: 'linear-gradient(-90deg, #4A0E0E 0%, #7A1616 55%, #A11A1A 90%, #B91C1C 100%), repeating-linear-gradient(90deg, rgba(0,0,0,0.15) 0 2px, transparent 2px 24px)',
            backgroundBlendMode: 'overlay',
            transform: `translateX(${curtainProgress * 96}%)`,
            transition: 'transform 0.08s linear',
          }}
        />

        <div className="rb-stage-backdrop">
          <div className="rb-stage-beam" />
          <div style={{ position: 'absolute', top: -60, left: '50%', transform: 'translateX(-50%)', width: 240, height: 240, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,244,200,0.75) 0%, rgba(255,244,200,0) 70%)', filter: 'blur(10px)', pointerEvents: 'none' }} />

          <div style={{ position: 'relative', zIndex: 2, textAlign: 'center', maxWidth: 780 }}>
            <div className="rb-hand" style={{ fontSize: 'clamp(2rem, 5vw, 3.4rem)', color: '#FCD34D', lineHeight: 1, textShadow: '0 0 30px rgba(255,244,200,0.45)' }}>
              Showcasing
            </div>
            <div className="rb-hero-title" style={{ marginTop: '0.85rem', fontSize: 'clamp(2.2rem, 6vw, 4.2rem)', lineHeight: 1, color: '#fff', textShadow: '0 0 40px rgba(255,244,200,0.55), 0 0 80px rgba(255,244,200,0.3)' }}>
              YOUR SCHOOL
            </div>
            <div className="rb-stage-tf-card">
              <img src={TECHFEST_LOGO} alt="Techfest IIT Bombay" loading="lazy" />
            </div>
          </div>
        </div>

        <div className="rb-stage-platform">
          <div style={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(90deg, rgba(0,0,0,0.35) 1px, transparent 1px)', backgroundSize: '110px 100%' }} />
          <div style={{ position: 'absolute', top: 6, left: 0, right: 0, display: 'flex', justifyContent: 'space-around' }}>
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className="rb-stage-light"
                style={{ width: 14, height: 14, borderRadius: '50%', background: 'radial-gradient(circle, #FCD34D 0%, #DC2626 100%)', boxShadow: '0 0 20px rgba(252,211,77,0.9), 0 0 40px rgba(252,211,77,0.6)' }}
              />
            ))}
          </div>
          <div className="rb-stage-floor-lbl" style={{ position: 'absolute', bottom: 18, left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontFamily: "'Proxima Nova', 'Montserrat', sans-serif", fontWeight: 500, fontSize: '0.72rem', color: 'rgba(255,220,180,0.7)', letterSpacing: '0.28em', textTransform: 'uppercase' }}>
            The Stage · IIT Bombay
          </div>
        </div>
      </div>
    </section>
  );
}

export function RbStemAccreditation() {
  const certRef = useRef(null);

  useEffect(() => {
    const el = certRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) el.classList.add('rb-cert-in');
          else el.classList.remove('rb-cert-in');
        });
      },
      { threshold: 0.2 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <section
      data-testid="rb-stem"
      className="rb-sec-pad"
      style={{ position: 'relative', padding: '5rem 1.25rem', background: '#F8FAFC', overflow: 'hidden' }}
    >
      <style>{RB_SHARED_CSS + SHOWCASE_CSS}</style>
      <div className="rb-orb rb-orb-light" style={{ width: 400, height: 400, top: -140, right: -80, opacity: 0.22 }} />
      <div className="rb-orb rb-orb-red"   style={{ width: 300, height: 300, bottom: -120, left: -60, opacity: 0.18 }} />

      <div style={{ position: 'relative', maxWidth: 1180, margin: '0 auto', zIndex: 1 }}>
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div className="rb-hand" style={{ color: '#1E3A8A', fontSize: 'clamp(2rem, 5vw, 3.6rem)', lineHeight: 1 }}>
            international recognition
          </div>
          <h2 className="rb-h2" style={{ fontSize: 'clamp(1.85rem, 4.4vw, 3rem)', lineHeight: 1.05, color: '#0A1F44', marginTop: '0.4rem' }}>
            Recognition that goes <span className="rb-stroke">beyond the classroom.</span>
          </h2>
          <p className="rb-serif" style={{ fontSize: 'clamp(0.92rem, 2vw, 1rem)', maxWidth: 640, margin: '0.9rem auto 0', color: '#475569', fontStyle: 'italic', lineHeight: 1.6 }}>
            Make your school&apos;s future-skills journey visible — with a globally recognised STEM education credential.
          </p>
        </div>

        <div className="rb-2col" style={{ display: 'grid', gridTemplateColumns: '1.15fr 1fr', gap: '3rem', alignItems: 'center' }}>
          <div className="rb-cert-frame" ref={certRef}>
            <span className="rb-cert-badge">STEM.org Accredited</span>
            <img src="/school/certificate.png" alt="OLL Certificate of Recognition — STEM.org Accredited" loading="lazy" />
          </div>

          <div>
            <h3 className="rb-h3" style={{ fontSize: 'clamp(1.15rem, 2.5vw, 1.4rem)', color: '#0A1F44', fontWeight: 400, lineHeight: 1.3 }}>
              What a STEM.org accreditation means for your school
            </h3>
            <ul style={{ listStyle: 'none', padding: 0, marginTop: '1.25rem', display: 'grid', gap: '0.75rem' }}>
              {[
                'A globally recognised STEM education credential.',
                'Added credibility for your STEM initiatives with parents and boards.',
                'A certificate you can display, share and market with pride.',
                'Alignment with international STEM education standards.',
              ].map((t) => (
                <li key={t} style={{ display: 'flex', gap: '0.7rem', alignItems: 'flex-start', color: '#334155', fontSize: '0.95rem', lineHeight: 1.5 }}>
                  <CheckCircle2 size={20} style={{ color: '#DC2626', flexShrink: 0, marginTop: 2 }} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

export function RbParentPride({ targetGrowth = 21, topPhotos = null } = {}) {
  const chartRef = useRef(null);
  const [chartKey, setChartKey] = useState(0);
  const [growthCount, setGrowthCount] = useState(0);
  const [parentIdx, setParentIdx] = useState(0);

  useEffect(() => {
    const p = setInterval(() => setParentIdx((i) => (i + 1) % PARENT_QUOTES.length), 4500);
    return () => clearInterval(p);
  }, []);

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    let timerIds = [];
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            timerIds.forEach(clearTimeout);
            timerIds = [];
            setChartKey((k) => k + 1);
            let start = 0;
            const target = Number(targetGrowth) || 21;
            const step = () => {
              start += 1;
              setGrowthCount(start);
              if (start < target) {
                timerIds.push(setTimeout(step, 55));
              }
            };
            setGrowthCount(0);
            timerIds.push(setTimeout(step, 260));
          }
        });
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      timerIds.forEach(clearTimeout);
    };
  }, [targetGrowth]);

  const data = [
    { y: '2020', v: 100, pct: null },
    { y: '2021', v: 138, pct: '+38%' },
    { y: '2022', v: 182, pct: '+32%' },
    { y: '2023', v: 245, pct: '+35%' },
    { y: '2024', v: 296, pct: '+21%' },
    { y: '2025', v: 318, pct: '+7%' },
  ];
  const W = 560, H = 260, PL = 40, PR = 20, PT = 30, PB = 42;
  const CW = W - PL - PR, CH = H - PT - PB;
  const maxV = 340;
  const xAt = (i) => PL + (i * CW) / (data.length - 1);
  const yAt = (v) => PT + CH - (v / maxV) * CH;
  const linePath = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(d.v)}`).join(' ');
  const areaPath = `${linePath} L ${xAt(data.length - 1)} ${PT + CH} L ${PL} ${PT + CH} Z`;

  return (
    <section
      data-testid="rb-parents"
      className="rb-sec-pad"
      style={{ position: 'relative', padding: '5rem 1.25rem', background: '#FFFFFF', overflow: 'hidden' }}
    >
      <style>{RB_SHARED_CSS + SHOWCASE_CSS}</style>
      <div className="rb-orb rb-orb-red"  style={{ width: 380, height: 380, top: -120, right: -80, opacity: 0.2 }} />
      <div className="rb-orb rb-orb-blue" style={{ width: 380, height: 380, bottom: -140, left: -60, opacity: 0.22 }} />

      <div style={{ position: 'relative', maxWidth: 1180, margin: '0 auto', zIndex: 1 }}>
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div className="rb-hand" style={{ color: '#DC2626', fontSize: 'clamp(2rem, 5vw, 3.6rem)', lineHeight: 1 }}>
            parent satisfaction
          </div>
          <h2 className="rb-h2" style={{ fontSize: 'clamp(1.85rem, 4.4vw, 3rem)', lineHeight: 1.05, color: '#0A1F44', marginTop: '0.3rem' }}>
            Make parents proud of what their <span className="rb-stroke">children can create.</span>
          </h2>
          <p className="rb-serif" style={{ fontSize: 'clamp(0.92rem, 2vw, 1rem)', maxWidth: 620, margin: '0.9rem auto 0', color: '#475569', fontStyle: 'italic', lineHeight: 1.6 }}>
            Don&apos;t just tell parents &ldquo;your child learned Robotics&rdquo;. Let them see it.
          </p>
        </div>

        {topPhotos}

        <div className="rb-adm-wrap" data-testid="rb-admissions-chart" ref={chartRef} style={{ marginBottom: '2rem' }}>
          <div style={{ position: 'relative', zIndex: 1 }}>
            <div className="rb-adm-big">+{growthCount}%</div>
            <div className="rb-adm-lbl">Average annual admissions growth for schools running OLL Robotics.</div>
            <div className="rb-adm-sub">
              Parents drive admissions once they see what their children actually build. Robotics turns your school into the &ldquo;the one that&apos;s doing something different.&rdquo;
            </div>
          </div>

          <div className="rb-adm-chart" key={chartKey}>
            <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
              <defs>
                <linearGradient id="rbAdmArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#DC2626" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#DC2626" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0.25, 0.5, 0.75, 1].map((f) => (
                <line key={f} x1={PL} x2={W - PR} y1={PT + CH * f} y2={PT + CH * f} className="rb-adm-grid" />
              ))}
              <path d={areaPath} className="rb-adm-area" />
              <path d={linePath} className="rb-adm-line" />
              {data.map((d, i) => (
                <g key={d.y}>
                  <circle cx={xAt(i)} cy={yAt(d.v)} r={5} className="rb-adm-dot" style={{ animationDelay: `${1.2 + i * 0.15}s` }} />
                  {d.pct && (
                    <g className="rb-adm-badge" style={{ animationDelay: `${1.3 + i * 0.15}s` }}>
                      <rect x={xAt(i) - 22} y={yAt(d.v) - 30} width="44" height="20" rx="10" fill="#DC2626" />
                      <text x={xAt(i)} y={yAt(d.v) - 16} textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff" fontFamily="'Proxima Nova', 'Montserrat', sans-serif">
                        {d.pct}
                      </text>
                    </g>
                  )}
                  <text x={xAt(i)} y={H - 18} textAnchor="middle" className="rb-adm-xlbl">{d.y}</text>
                </g>
              ))}
              <text x={PL - 8} y={PT + 4} textAnchor="end" className="rb-adm-xlbl">{maxV}</text>
              <text x={PL - 8} y={PT + CH + 4} textAnchor="end" className="rb-adm-xlbl">0</text>
            </svg>
          </div>
        </div>

        <div
          className="rb-quote-box"
          style={{ background: 'linear-gradient(135deg, #0A1F44, #1E3A8A)', color: '#fff', borderRadius: '1.5rem', padding: '2.5rem', position: 'relative', overflow: 'hidden' }}
        >
          <div className="rb-orb rb-orb-red" style={{ width: 240, height: 240, top: -80, right: -60, opacity: 0.4 }} />
          <div style={{ position: 'relative', zIndex: 1, maxWidth: 760, margin: '0 auto', textAlign: 'center' }}>
            <Quote size={34} style={{ color: '#FCA5A5', opacity: 0.6, margin: '0 auto' }} />
            <p key={parentIdx} className="rb-serif rb-fade-in" style={{ fontSize: 'clamp(1.05rem, 2vw, 1.5rem)', lineHeight: 1.5, fontStyle: 'italic', marginTop: '0.6rem' }}>
              &ldquo;{PARENT_QUOTES[parentIdx]}&rdquo;
            </p>
            <div style={{ marginTop: '0.9rem', fontSize: '0.78rem', color: 'rgba(255,255,255,0.7)', letterSpacing: '0.16em', textTransform: 'uppercase', fontWeight: 700 }}>
              — A proud parent
            </div>
          </div>
        </div>

        <p style={{ textAlign: 'center', marginTop: '1.75rem', fontSize: '0.95rem', color: '#475569', fontStyle: 'italic' }} className="rb-serif">
          Because the best school experiences are the ones children take home — and the best school achievements are the ones parents proudly share.
        </p>
      </div>
    </section>
  );
}

export function RbAllShowcaseSections({
  showStage = true,
  showAccreditation = true,
  showParentPride = true,
  showSkillsCarousel = true,
  targetGrowth = 21,
  parentPhotos = null,
} = {}) {
  return (
    <div data-testid="shared-showcase-sections">
      {showStage && <RbNationalStage />}
      {showAccreditation && <RbStemAccreditation />}
      {showParentPride && <RbParentPride targetGrowth={targetGrowth} topPhotos={parentPhotos} />}
      {showSkillsCarousel && (
        <RbSkillsCarousel
          eyebrow="the easiest way to start"
          title={<>Your school&apos;s <span style={{ color: '#FCA5A5' }}>first step</span> into the future.</>}
          subtitle="Don’t limit your students to one skill — give them the opportunity to explore the technologies shaping tomorrow."
        />
      )}
    </div>
  );
}
