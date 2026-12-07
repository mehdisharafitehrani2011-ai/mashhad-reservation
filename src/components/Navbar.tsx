import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import type { SiteContent } from '../shared/types.ts';

interface NavbarProps {
  mode: 'public' | 'admin';
  onToggleMode: () => void;
  content: SiteContent;
}

export function Navbar({ mode, onToggleMode, content }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#E6E0D6] bg-[#FAF8F5]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        <a
          href="#top"
          onClick={() => {
            if (mode === 'admin') onToggleMode();
            setMobileOpen(false);
          }}
          className="text-lg font-bold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
        >
          {content.brand_title}
        </a>

        {mode === 'public' ? (
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E]">
            <a
              href="#villa-showcase"
              className="hover:text-[#0E6B74] transition-colors whitespace-nowrap shrink-0"
            >
              {content.nav_villa_label}
            </a>
            <a
              href="#booking-calendar"
              className="hover:text-[#0E6B74] transition-colors whitespace-nowrap shrink-0"
            >
              {content.nav_booking_label}
            </a>
            <a
              href="#tracking-section"
              className="hover:text-[#0E6B74] transition-colors whitespace-nowrap shrink-0"
            >
              {content.nav_tracking_label}
            </a>
            <a
              href="#stay-rules"
              className="hover:text-[#0E6B74] transition-colors whitespace-nowrap shrink-0"
            >
              {content.nav_rules_label}
            </a>
          </nav>
        ) : (
          <div className="hidden md:block text-sm font-medium text-[#57534E] whitespace-nowrap shrink-0">
            پنل مدیریت و راهبری سامانه
          </div>
        )}

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleMode}
            className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0E6B74]"
          >
            {mode === 'public' ? content.nav_admin_btn_label : 'بازگشت به رزرو'}
          </button>

          {mode === 'public' && (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="منوی ناوبری"
              className="md:hidden p-2 text-[#1C1917] rounded-lg border border-[#E6E0D6] hover:bg-[#F2EFE9] cursor-pointer"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}
        </div>
      </div>

      {mode === 'public' && mobileOpen && (
        <nav className="md:hidden border-t border-[#E6E0D6] bg-white px-4 py-3 flex flex-col gap-2 text-sm font-medium text-[#1C1917]">
          <a
            href="#villa-showcase"
            onClick={() => setMobileOpen(false)}
            className="py-2 px-3 rounded-lg hover:bg-[#F2EFE9]"
          >
            {content.nav_villa_label}
          </a>
          <a
            href="#booking-calendar"
            onClick={() => setMobileOpen(false)}
            className="py-2 px-3 rounded-lg hover:bg-[#F2EFE9]"
          >
            {content.nav_booking_label}
          </a>
          <a
            href="#tracking-section"
            onClick={() => setMobileOpen(false)}
            className="py-2 px-3 rounded-lg hover:bg-[#F2EFE9]"
          >
            {content.nav_tracking_label}
          </a>
          <a
            href="#stay-rules"
            onClick={() => setMobileOpen(false)}
            className="py-2 px-3 rounded-lg hover:bg-[#F2EFE9]"
          >
            {content.nav_rules_label}
          </a>
        </nav>
      )}
    </header>
  );
}
