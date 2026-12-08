import { Megaphone } from 'lucide-react';

interface NewsTickerProps {
  text: string;
}

export function NewsTicker({ text }: NewsTickerProps) {
  const message = text.trim();
  if (!message) return null;

  return (
    <section
      aria-label="خبرها و اطلاعیه‌های سامانه"
      className="news-ticker relative z-30 overflow-hidden border-b border-[#CFE2D1] bg-gradient-to-l from-[#173D28] via-[#236B40] to-[#2F8050] text-white shadow-[0_5px_18px_rgba(23,61,40,0.12)]"
      dir="rtl"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5 sm:px-6">
        <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-extrabold tracking-wide text-[#F5E7B5]">
          <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
          اطلاعیه
        </span>
        <div className="news-ticker-viewport min-w-0 flex-1" role="status" aria-live="polite">
          <div className="news-ticker-track" dir="ltr">
            <span className="news-ticker-copy">{message}</span>
            <span className="news-ticker-copy" aria-hidden="true">{message}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
