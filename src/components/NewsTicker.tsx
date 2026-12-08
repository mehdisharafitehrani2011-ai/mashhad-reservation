import { useEffect, useRef, useState } from 'react';
import { Megaphone } from 'lucide-react';

interface NewsTickerProps {
  text: string;
}

export function NewsTicker({ text }: NewsTickerProps) {
  const message = text.trim();
  const viewportRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLSpanElement>(null);
  const [motion, setMotion] = useState({ end: 0, messageWidth: 0, duration: 24, ready: false });

  useEffect(() => {
    const measure = () => {
      const viewportWidth = viewportRef.current?.clientWidth ?? 0;
      const messageWidth = messageRef.current?.scrollWidth ?? 0;
      if (!viewportWidth || !messageWidth) return;
      const distance = viewportWidth + messageWidth;
      setMotion({
        end: viewportWidth,
        messageWidth,
        duration: Math.max(12, distance / 48),
        ready: true,
      });
    };

    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (viewportRef.current) observer?.observe(viewportRef.current);
    if (messageRef.current) observer?.observe(messageRef.current);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [message]);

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
        <div ref={viewportRef} className="news-ticker-viewport min-w-0 flex-1" role="status" aria-live="polite">
          <div
            className="news-ticker-track"
            data-ready={motion.ready ? 'true' : 'false'}
            style={{
              '--ticker-end': `${motion.end}px`,
              '--ticker-message-width': `${motion.messageWidth}px`,
              '--ticker-duration': `${motion.duration}s`,
            } as React.CSSProperties}
          >
            <span ref={messageRef} className="news-ticker-copy" dir="rtl">{message}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
