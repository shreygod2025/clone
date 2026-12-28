import { useState } from 'react';
import { ChevronDown, HelpCircle } from 'lucide-react';

/**
 * Accessible FAQ accordion rendered on school landing pages.
 * Pairs directly with FAQPage JSON-LD emitted by useSchoolPageSeo.
 */
export default function SchoolFaqSection({
  eyebrow = 'questions answered',
  badge = 'Frequently Asked Questions',
  title = 'Everything Principals & Educators Ask',
  subtitle = 'Clear answers about curriculum mapping, implementation, teacher training, and onboarding.',
  faqs = [],
  accentColor = '#DC2626',
  accentTint = '#FEF2F2',
  testid = 'school-faq',
}) {
  const [openIdx, setOpenIdx] = useState(0);

  if (!faqs.length) return null;

  return (
    <section
      className="py-16 sm:py-20 bg-white"
      aria-labelledby={`${testid}-heading`}
      data-testid={testid}
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-10">
          <div
            className="text-3xl mb-1"
            style={{ fontFamily: "'Caveat', cursive", fontWeight: 700, color: accentColor }}
          >
            {eyebrow}
          </div>
          <span
            className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider px-3.5 py-1 rounded-full"
            style={{ background: accentTint, color: accentColor }}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            {badge}
          </span>
          <h2
            id={`${testid}-heading`}
            className="text-2xl sm:text-4xl text-[#0A1F44] mt-3 tracking-tight"
            style={{ fontFamily: "'Proxima Nova', 'Montserrat', system-ui, sans-serif", fontWeight: 300, lineHeight: 1.08 }}
          >
            {title}
          </h2>
          {subtitle && (
            <p
              className="text-slate-600 text-sm sm:text-base mt-2.5 max-w-2xl mx-auto italic"
              style={{ fontFamily: "'Libre Baskerville', Georgia, serif" }}
            >
              {subtitle}
            </p>
          )}
        </div>

        <div className="space-y-3">
          {faqs.map((item, idx) => {
            const isOpen = openIdx === idx;
            return (
              <div
                key={idx}
                className="rounded-2xl border transition-all duration-200 overflow-hidden"
                style={{
                  borderColor: isOpen ? accentColor : '#E2E8F0',
                  background: isOpen ? '#FFFFFF' : '#F8FAFC',
                  boxShadow: isOpen ? '0 12px 28px rgba(10, 31, 68, 0.08)' : 'none',
                }}
                data-testid={`${testid}-item-${idx}`}
              >
                <button
                  type="button"
                  onClick={() => setOpenIdx(isOpen ? -1 : idx)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-4 px-5 sm:px-6 py-4 sm:py-5 text-left cursor-pointer border-none bg-transparent"
                  data-testid={`${testid}-toggle-${idx}`}
                >
                  <span className="font-bold text-sm sm:text-base text-[#0A1F44] leading-snug">
                    {item.q}
                  </span>
                  <span
                    className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 transition-transform duration-200"
                    style={{
                      background: isOpen ? accentColor : '#E2E8F0',
                      color: isOpen ? '#FFFFFF' : '#475569',
                      transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </span>
                </button>
                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 pt-0 text-sm text-slate-600 leading-relaxed border-t border-slate-100/80">
                    <p className="pt-3">{item.a}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
