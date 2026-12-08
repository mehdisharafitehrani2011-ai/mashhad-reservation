import { useEffect, useState } from 'react';
import { CalendarDays, Compass, ShieldCheck } from 'lucide-react';
import { sanitizeClientAssetUrl } from '../shared/bookingRules.ts';
import { toPersianDigits } from '../shared/jalali.ts';
import type { SystemSettings, Villa } from '../shared/types.ts';

interface HeroSectionProps {
  settings: SystemSettings;
  activeVilla: Villa | undefined;
  currentJalaliYear: number;
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((result, [key, value]) => result.replaceAll(`{${key}}`, value), template);
}

export function HeroSection({ settings, activeVilla, currentJalaliYear }: HeroSectionProps) {
  const c = settings.site_content;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [c.hero_image_url]);

  return (
    <section id="top" className="border-b border-[#E6E0D6] bg-[#FAF8F5]">
      {settings.announcement_banner && (
        <div className="bg-[#0E6B74] text-white text-xs sm:text-sm py-2.5 px-4 text-center font-medium">
          {settings.announcement_banner}
        </div>
      )}

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <p className="text-sm font-medium text-[#0E6B74] mb-3">
                {c.organization_header_title} · {c.hero_year_prefix} {toPersianDigits(currentJalaliYear)}
              </p>

              <h1
                className="text-3xl sm:text-4xl lg:text-[2.65rem] font-extrabold text-[#1C1917] leading-[1.35] tracking-tight"
                style={{ textWrap: 'balance' }}
              >
                {c.hero_title}
              </h1>

              <p className="mt-5 text-base text-[#57534E] leading-relaxed max-w-xl">
                {c.hero_description}
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a
                href="#booking-calendar"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] transition-colors whitespace-nowrap shrink-0"
              >
                <CalendarDays className="w-4 h-4" />
                <span>{c.hero_cta_primary}</span>
              </a>

              <a
                href="#tracking-section"
                className="inline-flex items-center justify-center px-5 py-3 text-sm font-medium text-[#1C1917] bg-white border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] transition-colors whitespace-nowrap shrink-0"
              >
                {c.hero_cta_secondary}
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 relative rounded-xl overflow-hidden border border-[#E6E0D6] bg-[#1C1917] min-h-[280px] lg:min-h-[380px]">
            {!imgFailed && sanitizeClientAssetUrl(c.hero_image_url) ? (
              <img
                src={sanitizeClientAssetUrl(c.hero_image_url)}
                alt={c.hero_image_caption_title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#0A5259] via-[#0E6B74] to-[#1C1917] text-white">
                <Compass className="w-10 h-10 text-[#E5C158] mb-3" />
                <p className="font-mashhad-serif text-2xl font-bold">
                  {c.hero_image_caption_title}
                </p>
                <p className="text-sm text-white/80 mt-1">{c.hero_image_caption_subtitle}</p>
              </div>
            )}

            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
            <div className="absolute bottom-0 inset-x-0 p-5 sm:p-6 text-white flex items-end justify-between gap-4">
              <div>
                <p className="font-mashhad-serif text-xl sm:text-2xl font-bold text-[#F5E1A4]">
                  {c.hero_image_caption_title}
                </p>
                <p className="text-xs sm:text-sm text-white/85 mt-1">
                  {activeVilla
                    ? `${activeVilla.name} · ${activeVilla.distance_to_haram}`
                    : c.hero_image_caption_subtitle}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-[#F5E1A4] shrink-0 hidden sm:block" />
            </div>
          </div>
        </div>

        <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-4 border-t border-[#E6E0D6] pt-8">
          <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
            <p className="text-xs text-[#57534E]">{c.kpi_1_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_1_value_template, { nights: toPersianDigits(settings.default_nights), days: toPersianDigits(settings.default_nights + 1) })}
            </p>
          </div>
          <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
            <p className="text-xs text-[#57534E]">{c.kpi_2_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_2_value_template, { quota: toPersianDigits(settings.max_bookings_per_year) })}
            </p>
          </div>
          <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
            <p className="text-xs text-[#57534E]">{c.kpi_3_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_3_value_template, { checkin: settings.checkin_time, checkout: settings.checkout_time })}
            </p>
          </div>
          <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
            <p className="text-xs text-[#57534E]">{c.kpi_4_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_4_value_template, { days: toPersianDigits(settings.booking_horizon_days) })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
