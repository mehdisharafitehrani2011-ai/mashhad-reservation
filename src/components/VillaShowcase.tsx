import { useEffect, useState } from 'react';
import { BedDouble, Check, Home, MapPin, Maximize2, Users } from 'lucide-react';
import { sanitizeClientAssetUrl } from '../shared/bookingRules.ts';
import { toPersianDigits } from '../shared/jalali.ts';
import type { SiteContent, Villa } from '../shared/types.ts';

interface VillaShowcaseProps {
  villas: Villa[];
  selectedVillaId: number;
  onSelectVilla: (id: number) => void;
  content: SiteContent;
}

function fillContentTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, value),
    template,
  );
}

function ResilientPhoto({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const safeSrc = sanitizeClientAssetUrl(src);

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  if (failed || !safeSrc) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F2EFE9] to-[#E6E0D6] text-[#57534E] p-6 text-center ${className}`}
      >
        <Home className="w-8 h-8 text-[#287A4B] mb-2" />
        <span className="text-xs font-medium">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`w-full h-full object-cover ${className}`}
    />
  );
}

export function VillaShowcase({
  villas,
  selectedVillaId,
  onSelectVilla,
  content,
}: VillaShowcaseProps) {
  const activeVilla = villas.find((v) => v.id === selectedVillaId) ?? villas[0];
  const [isOnline, setIsOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [showOnlineMap, setShowOnlineMap] = useState(false);

  useEffect(() => {
    const online = () => setIsOnline(true);
    const offline = () => { setIsOnline(false); setShowOnlineMap(false); };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  if (!activeVilla) return null;

  const mapAddress = activeVilla.address.trim() || 'حرم مطهر امام رضا، مشهد';
  const hasCoordinates = Number.isFinite(activeVilla.latitude) && Number.isFinite(activeVilla.longitude);
  const coordinateQuery = hasCoordinates ? `${activeVilla.latitude},${activeVilla.longitude}` : mapAddress;
  const safeLocationUrl = sanitizeClientAssetUrl(activeVilla.location_url || '');
  const isTrustedGoogleEmbed = /^https:\/\/(?:www\.)?google\.com\/maps\/embed(?:[/?#]|$)/i.test(safeLocationUrl);
  const mapEmbedUrl = isTrustedGoogleEmbed
    ? safeLocationUrl
    : `https://www.google.com/maps?q=${encodeURIComponent(coordinateQuery)}&output=embed`;
  const mapOpenUrl = safeLocationUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinateQuery)}`;

  // Keep the three gallery positions stable. Empty slots must never shift
  // another uploaded photo into the wrong role.
  const gallery = [
    activeVilla.gallery[0] || activeVilla.image_url || '/src/assets/images/villa_firoozeh_exterior_1796632182868.jpg',
    activeVilla.gallery[1] || '/src/assets/images/villa_interior_living_1796632183843.jpg',
    activeVilla.gallery[2] || '/src/assets/images/villa_suite_bedroom_1796632183990.jpg',
  ];

  return (
    <section id="villa-showcase" className="relative mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-9">
        <div>
          <p className="text-sm font-medium text-[#287A4B]">{content.villa_section_kicker}</p>
          <h2 className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#173D28] tracking-tight">
            {activeVilla.name}
          </h2>
          <p className="mt-1.5 text-sm text-[#57534E]">{activeVilla.subtitle}</p>
        </div>

        {villas.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F2EFE9] rounded-lg border border-[#E6E0D6]">
            {villas.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => onSelectVilla(v.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  v.id === activeVilla.id
                    ? 'bg-white text-[#1C1917] shadow-sm'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {v.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Asymmetric Bento Gallery */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="villa-photo-frame relative lg:col-span-7 aspect-[4/3] rounded-2xl overflow-hidden border border-[#DCE9DE] bg-white shadow-[0_16px_38px_rgba(28,74,42,0.10)] transition-shadow duration-500 hover:shadow-[0_24px_54px_rgba(28,74,42,0.20)]">
          <ResilientPhoto
            src={gallery[0]}
            alt={fillContentTemplate(content.villa_photo_exterior_alt_template, { villa: activeVilla.name })}
          />
        </div>
        <div className="lg:col-span-5 grid grid-cols-2 lg:grid-cols-1 gap-4">
          <div className="villa-photo-frame relative aspect-[4/3] lg:aspect-[16/10] rounded-2xl overflow-hidden border border-[#DCE9DE] bg-white shadow-[0_16px_38px_rgba(28,74,42,0.10)] transition-shadow duration-500 hover:shadow-[0_24px_54px_rgba(28,74,42,0.20)]">
            <ResilientPhoto
              src={gallery[1]}
              alt={fillContentTemplate(content.villa_photo_living_alt_template, { villa: activeVilla.name })}
            />
          </div>
          <div className="villa-photo-frame relative aspect-[4/3] lg:aspect-[16/10] rounded-2xl overflow-hidden border border-[#DCE9DE] bg-white shadow-[0_16px_38px_rgba(28,74,42,0.10)] transition-shadow duration-500 hover:shadow-[0_24px_54px_rgba(28,74,42,0.20)]">
            <ResilientPhoto
              src={gallery[2]}
              alt={fillContentTemplate(content.villa_photo_bedroom_alt_template, { villa: activeVilla.name })}
            />
          </div>
        </div>
      </div>

      {activeVilla.video_url && (
        <section className="mt-6 overflow-hidden rounded-2xl border border-[#DCE9DE] bg-white p-3 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-[#244F35]">ویدئوی معرفی {activeVilla.name}</h3>
          <video src={sanitizeClientAssetUrl(activeVilla.video_url)} controls preload="metadata" playsInline className="mx-auto max-h-[520px] w-full rounded-xl bg-black" />
        </section>
      )}

      {/* Architectural Specs & Amenities */}
      <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-9">
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-start gap-3">
            <MapPin className="w-5 h-5 text-[#287A4B] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#1C1917]">{content.villa_address_label}</p>
              <p className="text-sm text-[#57534E] mt-1 leading-relaxed">
                {activeVilla.address}
              </p>
              <p className="text-xs font-medium text-[#287A4B] mt-1">
                {content.villa_distance_label}: {activeVilla.distance_to_haram}
              </p>
              {activeVilla.location_url && (
                <a href={activeVilla.location_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 mt-2 text-xs font-semibold text-[#287A4B] hover:underline">
                  <MapPin className="w-3.5 h-3.5" /> {content.villa_map_link_label}
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="bg-white border border-[#DCE9DE] rounded-xl p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md">
              <Users className="w-4 h-4 text-[#287A4B] mb-1.5" />
              <p className="text-xs text-[#57534E]">{content.villa_capacity_label}</p>
              <p className="text-sm font-bold text-[#1C1917] tabular-nums mt-0.5">
                {fillContentTemplate(content.villa_capacity_value_template, { capacity: toPersianDigits(activeVilla.capacity) })}
              </p>
            </div>
            <div className="bg-white border border-[#DCE9DE] rounded-xl p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md">
              <BedDouble className="w-4 h-4 text-[#287A4B] mb-1.5" />
              <p className="text-xs text-[#57534E]">{content.villa_bedrooms_label}</p>
              <p className="text-sm font-bold text-[#1C1917] tabular-nums mt-0.5">
                {fillContentTemplate(content.villa_bedrooms_value_template, { bedrooms: toPersianDigits(activeVilla.bedrooms) })}
              </p>
            </div>
            <div className="bg-white border border-[#DCE9DE] rounded-xl p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md">
              <Maximize2 className="w-4 h-4 text-[#287A4B] mb-1.5" />
              <p className="text-xs text-[#57534E]">{content.villa_area_label}</p>
              <p className="text-sm font-bold text-[#1C1917] tabular-nums mt-0.5">
                {toPersianDigits(activeVilla.area_sqm)} متر
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#DCE9DE] rounded-2xl p-6 sm:p-7 shadow-[0_14px_38px_rgba(28,74,42,0.07)]">
          <h3 className="text-base font-bold text-[#1C1917] mb-4">
            {content.villa_amenities_title}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {activeVilla.amenities.map((item) => (
              <div key={item} className="flex items-center gap-2.5 text-sm text-[#1C1917]">
                <Check className="w-4 h-4 text-[#287A4B] shrink-0" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <section className="villa-map-panel mt-10 overflow-hidden rounded-[1.6rem] border border-[#D5E6D8] bg-white shadow-[0_18px_48px_rgba(28,74,42,0.09)]">
        <div className="flex flex-col gap-3 bg-gradient-to-l from-[#F0F7F1] via-white to-[#F8F5E9] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div>
            <p className="text-[11px] font-bold tracking-wide text-[#3B8051]">دسترسی و مسیریابی</p>
            <h3 className="mt-1 text-lg font-extrabold text-[#173D28]">{content.villa_map_section_title}</h3>
            <p className="mt-1 text-xs leading-6 text-[#65766A]">{mapAddress}</p>
            {hasCoordinates && <p dir="ltr" className="mt-1 font-code text-[11px] text-[#3B8051]">{activeVilla.latitude?.toFixed(6)}, {activeVilla.longitude?.toFixed(6)}</p>}
          </div>
          <a
            href={mapOpenUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#CFE1D2] bg-white px-4 py-2.5 text-xs font-bold text-[#236B40] shadow-sm transition hover:-translate-y-0.5 hover:border-[#8FBE98] hover:shadow-md"
          >
            <MapPin className="h-4 w-4" />
            {content.villa_map_link_label}
          </a>
        </div>
        <div className="relative min-h-[260px] bg-[#EAF2EB] sm:min-h-[340px]">
          {showOnlineMap && isOnline ? (
            <iframe title={`نقشه موقعیت ${activeVilla.name}`} src={mapEmbedUrl} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen className="h-[260px] w-full border-0 sm:h-[340px]" />
          ) : (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 bg-[linear-gradient(135deg,#edf5ed_0%,#dcebdd_50%,#f7f5e9_100%)] p-6 text-center sm:min-h-[340px]">
              <div className="relative flex h-36 w-full max-w-xl items-center justify-center overflow-hidden rounded-2xl border border-[#C8DCCB] bg-white/70 shadow-inner" aria-label="نمای آفلاین مختصات ثبت‌شده">
                <div className="absolute inset-0 opacity-50" style={{ backgroundImage: 'linear-gradient(#b8d2bd 1px, transparent 1px), linear-gradient(90deg, #b8d2bd 1px, transparent 1px)', backgroundSize: '28px 28px' }} />
                <div className="relative flex flex-col items-center gap-1 rounded-xl border border-[#C6DCC9] bg-white/95 px-5 py-3 shadow-lg">
                  <MapPin className="h-8 w-8 text-[#287A4B]" />
                  <span className="text-xs font-extrabold text-[#173D28]">موقعیت ذخیره‌شده اقامتگاه</span>
                </div>
                <span className="absolute left-4 top-4 text-[10px] font-bold text-[#65836A]">نمای آفلاین · مستقل از اینترنت</span>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#173D28]">{activeVilla.name}</p>
                <p className="text-xs text-[#526B58]">{mapAddress}</p>
                {hasCoordinates ? <p dir="ltr" className="font-code text-xs font-bold text-[#236B40]">{activeVilla.latitude?.toFixed(6)}, {activeVilla.longitude?.toFixed(6)}</p> : <p className="text-xs font-semibold text-[#9A5A24]">برای ثبت موقعیت دقیق، مختصات را در پنل مدیریت وارد کنید.</p>}
                {isOnline && <button type="button" onClick={() => setShowOnlineMap(true)} className="mt-2 rounded-xl bg-[#236B40] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#174D2D]">بارگذاری نقشه آنلاین</button>}
                {!isOnline && <p className="mt-2 text-[11px] font-semibold text-[#9A5A24]">اتصال اینترنت در دسترس نیست؛ اطلاعات موقعیت از داده‌های ذخیره‌شده نمایش داده می‌شود.</p>}
              </div>
            </div>
          )}
          {showOnlineMap && <button type="button" onClick={() => setShowOnlineMap(false)} className="absolute bottom-3 right-3 rounded-lg border border-[#CFE1D2] bg-white/95 px-3 py-2 text-xs font-bold text-[#236B40] shadow-md">بازگشت به نمایش آفلاین</button>}
        </div>
      </section>
    </section>
  );
}
