import { useCallback, useEffect, useState } from 'react';
import { publicApi } from './lib/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { HeroSection } from './components/HeroSection.tsx';
import { VillaShowcase } from './components/VillaShowcase.tsx';
import { BookingSection } from './components/BookingSection.tsx';
import { TrackingSection } from './components/TrackingSection.tsx';
import { RulesSection } from './components/RulesSection.tsx';
import { NewsTicker } from './components/NewsTicker.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';
import { toPersianDigits } from './shared/jalali.ts';
import type { SystemSettings, Villa } from './shared/types.ts';

export default function App() {
  const [mode, setMode] = useState<'public' | 'admin'>('public');
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [villas, setVillas] = useState<Villa[]>([]);
  const [selectedVillaId, setSelectedVillaId] = useState<number>(1);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [today, setToday] = useState<{ jy: number; jm: number; jd: number; iso: string } | null>(
    null,
  );
  const [provinces, setProvinces] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchBootstrap = useCallback(async () => {
    try {
      const data = await publicApi.bootstrap();
      setVillas(data.villas);
      setSettings(data.settings);
      setToday(data.today);
      setProvinces(data.provinces);
      if (data.villas.length > 0) {
        setSelectedVillaId((prev) =>
          data.villas.some((v) => v.id === prev) ? prev : data.villas[0].id,
        );
      }
      setLoadError(null);
    } catch (err: any) {
      setLoadError(err?.message || 'خطا در بارگذاری سامانه');
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#FAF8F5]">
        <div className="bg-white border border-[#E6E0D6] rounded-xl p-6 max-w-md text-center space-y-3">
          <p className="font-bold text-[#1C1917]">خطا در اتصال به سرور سامانه</p>
          <p className="text-sm text-[#57534E]">{loadError}</p>
          <button
            type="button"
            onClick={fetchBootstrap}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg cursor-pointer"
          >
            تلاش مجدد
          </button>
        </div>
      </div>
    );
  }

  if (!settings || !today) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5] text-sm text-[#57534E]">
        در حال بارگذاری سامانه...
      </div>
    );
  }

  const activeVilla = villas.find((v) => v.id === selectedVillaId) ?? villas[0];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F8F3] text-[#1C1917]">
      <div className="site-topbar sticky top-0 z-50">
        <Navbar
          mode={mode}
          onToggleMode={() => setMode((m) => (m === 'public' ? 'admin' : 'public'))}
          content={settings.site_content}
        />
        {mode === 'public' && <NewsTicker text={settings.site_content.news_ticker_text} speed={settings.site_content.news_ticker_speed ?? 5} />}
      </div>

      <main className="app-ambient relative flex-1">
        {mode === 'admin' ? (
          <AdminPanel
            token={adminToken}
            onAuthToken={setAdminToken}
            currentJalaliYear={today.jy}
            provinces={provinces}
            onGlobalDataRefresh={fetchBootstrap}
          />
        ) : (
          <>
            <div className="page-section page-section-intro">
              <HeroSection
                settings={settings}
                activeVilla={activeVilla}
                currentJalaliYear={today.jy}
              />
            </div>
            <div className="page-section page-section-villa">
              <VillaShowcase
                villas={villas}
                selectedVillaId={selectedVillaId}
                onSelectVilla={setSelectedVillaId}
                content={settings.site_content}
              />
            </div>
            <div className="page-section page-section-booking">
              <BookingSection
                villas={villas}
                selectedVillaId={selectedVillaId}
                onSelectVilla={setSelectedVillaId}
                settings={settings}
                today={today}
                provinces={provinces}
              />
            </div>
            <div className="page-section page-section-tracking">
              <TrackingSection settings={settings} />
            </div>
            <div className="page-section page-section-rules">
              <RulesSection settings={settings} />
            </div>
          </>
        )}
      </main>

      <footer className="relative overflow-hidden border-t border-[#D7E7D9] bg-gradient-to-br from-[#F1F7F1] via-[#F8FBF7] to-[#E8F2E9] py-9">
        <div aria-hidden="true" className="pointer-events-none absolute -top-20 -left-16 h-56 w-56 rounded-full bg-[#B8D9BE]/20 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6 space-y-5">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#526B58]">
            <p className="font-semibold">
              {settings.site_content.footer_heading_title} · سال {toPersianDigits(today.jy)}
            </p>
            <p className="inline-flex items-center gap-2 rounded-full border border-[#D5E5D7] bg-white/75 px-4 py-2 font-semibold shadow-sm">
              <span>{settings.site_content.footer_support_prefix}</span>
              {settings.site_content.footer_support_name && <strong className="font-bold text-[#244F35]">{settings.site_content.footer_support_name}</strong>}
              <bdi dir="rtl" lang="fa" className="inline-block tabular-nums font-bold text-[#244F35]">{toPersianDigits(settings.support_phone)}</bdi>
            </p>
          </div>
          {settings.site_content.footer_legal_text && (
            <p className="border-t border-[#C5DCC9] pt-5 text-center text-base sm:text-lg font-bold leading-8 text-[#244F35]">
              {settings.site_content.footer_legal_text}
            </p>
          )}
          {settings.site_content.footer_credit_text && (
            <div className="flex justify-center pt-1">
              <span className="inline-flex items-center rounded-xl border-2 border-[#A8CDB0] bg-[#E2F1E5] px-6 py-3 text-base sm:text-lg font-extrabold text-[#174D2D] shadow-md">
                {settings.site_content.footer_credit_text}
              </span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
