import { useEffect, useState } from 'react';
import { CalendarDays, Compass, ShieldCheck } from 'lucide-react';
import { sanitizeClientAssetUrl } from '../shared/bookingRules.ts';
import { toPersianDigits } from '../shared/jalali.ts';
import type { SystemSettings, Villa } from '../shared/types.ts';
import defaultHeroImage from '../assets/images/hero_mashhad_shrine_1796632182547.jpg';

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
  const configuredHeroImage = sanitizeClientAssetUrl(c.hero_image_url);
  const heroImageUrl =
    configuredHeroImage && !configuredHeroImage.startsWith('/src/assets/images/')
      ? configuredHeroImage
      : defaultHeroImage;

  useEffect(() => {
    setImgFailed(false);
  }, [heroImageUrl]);

  return (
    <section id="top" className="relative isolate overflow-hidden border-b border-[#D8E8DA] bg-gradient-to-br from-[#F3F8F2] via-[#FBFCF9] to-[#E8F2E8]">
      {settings.announcement_banner && (
        <div className="bg-gradient-to-l from-[#1D6039] via-[#287A4B] to-[#3B8A59] text-white text-xs sm:text-sm py-3 px-4 text-center font-semibold shadow-sm">
          {settings.announcement_banner}
        </div>
      )}

      <div className="motion-rise relative mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-9 lg:gap-12 items-center">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-[#CFE2D1] bg-white/80 px-4 py-2 text-xs sm:text-sm font-bold text-[#287A4B] mb-5 shadow-sm">
                {c.organization_header_title} · {c.hero_year_prefix} {toPersianDigits(currentJalaliYear)}
              </p>

              <h1
                className="text-3xl sm:text-4xl lg:text-[3.1rem] font-extrabold text-[#173D28] leading-[1.4] tracking-tight drop-shadow-sm"
                style={{ textWrap: 'balance' }}
              >
                {c.hero_title}
              </h1>

              <p className="mt-5 max-w-xl text-base sm:text-lg text-[#53665A] leading-8">
                {c.hero_description}
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a
                href="#booking-calendar"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-bold text-white bg-gradient-to-l from-[#1D6039] to-[#328451] rounded-xl shadow-lg shadow-[#287A4B]/20 hover:-translate-y-0.5 hover:shadow-xl transition-all whitespace-nowrap shrink-0"
              >
                <CalendarDays className="w-4 h-4" />
                <span>{c.hero_cta_primary}</span>
              </a>

              <a
                href="#tracking-section"
                className="inline-flex items-center justify-center px-5 py-3.5 text-sm font-semibold text-[#315D3D] bg-white/90 border border-[#D7E6D9] rounded-xl shadow-sm hover:-translate-y-0.5 hover:border-[#9FC6A5] transition-all whitespace-nowrap shrink-0"
              >
                {c.hero_cta_secondary}
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[300px] lg:min-h-[430px] overflow-hidden rounded-[1.75rem] border border-white bg-[#173D28] shadow-[0_28px_70px_rgba(24,73,42,0.22)] ring-1 ring-[#BFD9C4]/70">
            {!imgFailed && heroImageUrl ? (
              <img
                src={heroImageUrl}
                alt={c.hero_image_caption_title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#1D6039] via-[#287A4B] to-[#1C1917] text-white">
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

        <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-4 border-t border-[#D7E6D9] pt-8">
          <div className="group rounded-2xl border border-[#DCE9DE] bg-white/90 p-5 shadow-[0_10px_28px_rgba(32,77,43,0.06)] transition-all duration-300 hover:-translate-y-1 hover:border-[#B7D4BC] hover:shadow-[0_18px_38px_rgba(32,77,43,0.12)]">
            <p className="text-xs text-[#57534E]">{c.kpi_1_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_1_value_template, { nights: toPersianDigits(settings.default_nights), days: toPersianDigits(settings.default_nights + 1) })}
            </p>
          </div>
          <div className="group rounded-2xl border border-[#DCE9DE] bg-white/90 p-5 shadow-[0_10px_28px_rgba(32,77,43,0.06)] transition-all duration-300 hover:-translate-y-1 hover:border-[#B7D4BC] hover:shadow-[0_18px_38px_rgba(32,77,43,0.12)]">
            <p className="text-xs text-[#57534E]">{c.kpi_2_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_2_value_template, { quota: toPersianDigits(settings.max_bookings_per_year) })}
            </p>
          </div>
          <div className="group rounded-2xl border border-[#DCE9DE] bg-white/90 p-5 shadow-[0_10px_28px_rgba(32,77,43,0.06)] transition-all duration-300 hover:-translate-y-1 hover:border-[#B7D4BC] hover:shadow-[0_18px_38px_rgba(32,77,43,0.12)]">
            <p className="text-xs text-[#57534E]">{c.kpi_3_label}</p>
            <p className="mt-1.5 text-lg font-bold text-[#1C1917] tabular-nums">
              {fillTemplate(c.kpi_3_value_template, { checkin: settings.checkin_time, checkout: settings.checkout_time })}
            </p>
          </div>
          <div className="group rounded-2xl border border-[#DCE9DE] bg-white/90 p-5 shadow-[0_10px_28px_rgba(32,77,43,0.06)] transition-all duration-300 hover:-translate-y-1 hover:border-[#B7D4BC] hover:shadow-[0_18px_38px_rgba(32,77,43,0.12)]">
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
