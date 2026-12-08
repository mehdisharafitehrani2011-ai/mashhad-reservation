import { useCallback, useEffect, useState } from 'react';
import { publicApi } from './lib/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { HeroSection } from './components/HeroSection.tsx';
import { VillaShowcase } from './components/VillaShowcase.tsx';
import { BookingSection } from './components/BookingSection.tsx';
import { TrackingSection } from './components/TrackingSection.tsx';
import { RulesSection } from './components/RulesSection.tsx';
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
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#1C1917]">
      <Navbar
        mode={mode}
        onToggleMode={() => setMode((m) => (m === 'public' ? 'admin' : 'public'))}
        content={settings.site_content}
      />

      <main className="flex-1">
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
            <HeroSection
              settings={settings}
              activeVilla={activeVilla}
              currentJalaliYear={today.jy}
            />
            <VillaShowcase
              villas={villas}
              selectedVillaId={selectedVillaId}
              onSelectVilla={setSelectedVillaId}
              content={settings.site_content}
            />
            <BookingSection
              villas={villas}
              selectedVillaId={selectedVillaId}
              onSelectVilla={setSelectedVillaId}
              settings={settings}
              today={today}
              provinces={provinces}
            />
            <TrackingSection settings={settings} />
            <RulesSection settings={settings} />
          </>
        )}
      </main>

      <footer className="border-t border-[#E6E0D6] bg-[#FAF8F5] py-8">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
            <p>
              {settings.site_content.organization_header_title} · سال {toPersianDigits(today.jy)}
            </p>
            <p className="tabular-nums">
              {settings.site_content.footer_support_prefix} {settings.support_phone}
            </p>
          </div>
          {settings.site_content.footer_legal_text && (
            <p className="text-xs leading-relaxed text-[#365B43] border-t border-[#DCE8DF] pt-4 text-center font-medium">
              {settings.site_content.footer_legal_text}
            </p>
          )}
          {settings.site_content.footer_credit_text && (
            <p className="text-sm font-bold text-[#287A4B] text-center tracking-wide">
              {settings.site_content.footer_credit_text}
            </p>
          )}
        </div>
      </footer>
    </div>
  );
}
