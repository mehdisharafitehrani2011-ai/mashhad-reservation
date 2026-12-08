import { Building2, Menu, X } from 'lucide-react';
import { useState } from 'react';
import { sanitizeClientAssetUrl } from '../shared/bookingRules.ts';
import type { SiteContent } from '../shared/types.ts';

interface NavbarProps {
  mode: 'public' | 'admin';
  onToggleMode: () => void;
  content: SiteContent;
}

export function Navbar({ mode, onToggleMode, content }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const logoUrl = sanitizeClientAssetUrl(content.header_logo_url);
  const leftImageUrl = sanitizeClientAssetUrl(content.header_left_image_url);

  return (
    <header className="sticky top-0 z-40 border-b border-[#D3E5D6] bg-white/90 shadow-[0_8px_28px_rgba(25,70,39,0.08)] backdrop-blur-xl before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-gradient-to-l before:from-[#A8D4AE] before:via-[#287A4B] before:to-[#D7B85B]">
      <div className="mx-auto max-w-7xl px-3 sm:px-6 py-3">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:gap-6">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-2xl border border-[#D7E7D9] bg-gradient-to-br from-white to-[#EAF4EB] shadow-sm flex items-center justify-center overflow-hidden">
                {logoUrl ? (
                  <img src={logoUrl} alt={content.navbar_logo_alt} referrerPolicy="no-referrer" className="w-full h-full object-contain p-1.5" />
                ) : (
                  <Building2 className="w-8 h-8 text-[#287A4B]" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-lg font-extrabold text-[#153D28] leading-7">
                  {content.organization_header_title}
                </p>
                <p className="text-[11px] sm:text-sm font-semibold text-[#287A4B] leading-6">
                  {content.office_header_subtitle}
                </p>
              </div>
            </div>

            {mode === 'public' && (
              <button
                type="button"
                onClick={() => setMobileOpen((v) => !v)}
                aria-label={content.navbar_menu_aria_label}
                aria-expanded={mobileOpen}
                className="md:hidden p-2 text-[#153D28] rounded-lg border border-[#DCE8DF] hover:bg-[#F1F7F2] cursor-pointer shrink-0"
              >
                {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            )}
          </div>

          <div className="flex items-center justify-between md:justify-end gap-3 min-w-0">
            <div className="hidden md:flex items-center gap-5 text-xs lg:text-sm font-medium text-[#52645A]">
              {mode === 'public' ? (
                <>
                  <a href="#villa-showcase" className="hover:text-[#287A4B] transition-colors whitespace-nowrap">{content.nav_villa_label}</a>
                  <a href="#booking-calendar" className="hover:text-[#287A4B] transition-colors whitespace-nowrap">{content.nav_booking_label}</a>
                  <a href="#tracking-section" className="hover:text-[#287A4B] transition-colors whitespace-nowrap">{content.nav_tracking_label}</a>
                  <a href="#stay-rules" className="hover:text-[#287A4B] transition-colors whitespace-nowrap">{content.nav_rules_label}</a>
                </>
              ) : (
                <span className="whitespace-nowrap">{content.navbar_admin_mode_label}</span>
              )}
            </div>
            <button
              type="button"
              onClick={onToggleMode}
              className="px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-l from-[#1D6039] to-[#328451] rounded-xl shadow-md shadow-[#287A4B]/15 hover:-translate-y-0.5 hover:shadow-lg transition-all whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#287A4B]"
            >
              {mode === 'public' ? content.nav_admin_btn_label : content.navbar_back_to_booking_label}
            </button>
            <div className="hidden lg:block w-40 xl:w-52 h-16 rounded-lg overflow-hidden border border-[#DCE8DF] bg-[#F5FAF6] shrink-0">
              {leftImageUrl ? (
                <img src={leftImageUrl} alt={content.navbar_header_image_alt} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[11px] text-[#7A9181]">{content.navbar_header_image_placeholder}</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {mode === 'public' && mobileOpen && (
        <nav className="md:hidden border-t border-[#DCE8DF] bg-white px-4 py-3 flex flex-col gap-1 text-sm font-medium text-[#153D28]">
          <a href="#villa-showcase" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F1F7F2]">{content.nav_villa_label}</a>
          <a href="#booking-calendar" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F1F7F2]">{content.nav_booking_label}</a>
          <a href="#tracking-section" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F1F7F2]">{content.nav_tracking_label}</a>
          <a href="#stay-rules" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F1F7F2]">{content.nav_rules_label}</a>
          <div className="mt-2 h-24 rounded-lg overflow-hidden bg-[#F5FAF6]">
            {leftImageUrl && <img src={leftImageUrl} alt={content.navbar_header_image_alt} className="w-full h-full object-cover" />}
          </div>
        </nav>
      )}
    </header>
  );
}
