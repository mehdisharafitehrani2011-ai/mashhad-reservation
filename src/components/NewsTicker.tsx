import { Megaphone } from 'lucide-react';
import { getNewsTickerDuration, getNewsTickerRepeatCount, parseNewsTickerMessages } from '../shared/newsTicker.ts';

interface NewsTickerProps {
  text: string;
  speed?: number;
}

export function NewsTicker({ text, speed: configuredSpeed = 5 }: NewsTickerProps) {
  const messages = parseNewsTickerMessages(text);
  if (messages.length === 0) return null;

  const duration = getNewsTickerDuration(messages, configuredSpeed);
  const repeatedMessages = Array.from({ length: getNewsTickerRepeatCount(messages) }, () => messages).flat();

  return (
    <section
      aria-label="خبرها و اطلاعیه‌های سامانه"
      className="news-ticker relative z-30 overflow-hidden border-b border-[#CFE2D1] bg-gradient-to-l from-[#173D28] via-[#236B40] to-[#2F8050] text-white shadow-[0_5px_18px_rgba(23,61,40,0.12)]"
      dir="rtl"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-1.5 sm:px-5">
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wide text-[#F5E7B5]">
          <Megaphone className="h-3 w-3" aria-hidden="true" />
          اطلاعیه
        </span>
        <div className="news-ticker-viewport min-w-0 flex-1" role="status" aria-live="polite">
          <div
            className="news-ticker-track"
            dir="ltr"
            style={{ '--ticker-duration': `${duration}s` } as React.CSSProperties}
          >
            <div className="news-ticker-loop">
              {repeatedMessages.map((message, index) => (
                <span className="news-ticker-item" key={`first-${index}-${message}`}>
                  {index > 0 && <span className="news-ticker-separator" aria-hidden="true">◆</span>}
                  <span className="news-ticker-copy" dir="rtl">{message}</span>
                </span>
              ))}
            </div>
            <div className="news-ticker-loop" aria-hidden="true">
              {repeatedMessages.map((message, index) => (
                <span className="news-ticker-item" key={`second-${index}-${message}`}>
                  {index > 0 && <span className="news-ticker-separator">◆</span>}
                  <span className="news-ticker-copy" dir="rtl">{message}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
