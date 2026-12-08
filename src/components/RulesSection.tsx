import type { SystemSettings } from '../shared/types.ts';

interface RulesSectionProps {
  settings: SystemSettings;
}

export function RulesSection({ settings }: RulesSectionProps) {
  const { site_content } = settings;
  const rules = site_content.rules_items || [];

  return (
    <section
      id="stay-rules"
      className="khorasan-lattice border-t border-[#DCE9DE] bg-gradient-to-br from-white via-[#F9FCF8] to-[#F0F6F0] py-14 lg:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-8">
          <p className="text-sm font-medium text-[#0E6B74]">
            {site_content.rules_section_kicker}
          </p>
          <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-[#1C1917]">
            {site_content.rules_section_title}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {rules.map((r, idx) => (
            <div
              key={`${r.num}-${idx}`}
              className="group border border-[#DCE9DE] rounded-2xl p-6 sm:p-7 bg-white/90 shadow-[0_10px_30px_rgba(28,74,42,0.06)] transition-all duration-300 hover:-translate-y-1 hover:border-[#B8D5BD] hover:shadow-[0_18px_40px_rgba(28,74,42,0.11)]"
            >
              <p className="text-sm font-bold text-[#0E6B74] mb-1.5 tabular-nums">
                {r.num}. {r.title}
              </p>
              <p className="text-sm text-[#57534E] leading-relaxed">{r.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
