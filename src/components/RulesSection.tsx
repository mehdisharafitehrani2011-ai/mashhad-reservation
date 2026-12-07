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
      className="border-t border-[#E6E0D6] bg-white py-12 lg:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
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
              className="border border-[#E6E0D6] rounded-xl p-5 sm:p-6 bg-[#FAF8F5]/60"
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
