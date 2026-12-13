import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  JALALI_MONTH_NAMES,
  PERSIAN_WEEKDAYS_SHORT,
  formatJalaliReadable,
  formatJalaliString,
  getPersianWeekdayIndex,
  jalaliMonthLength,
  jalaliToIso,
  parseJalaliString,
  toPersianDigits,
} from '../shared/jalali.ts';

interface JalaliDatePickerProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function JalaliDatePicker({ label, value, onChange }: JalaliDatePickerProps) {
  const selected = parseJalaliString(value);
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selected?.jy ?? 1405);
  const [viewMonth, setViewMonth] = useState(selected?.jm ?? 1);

  useEffect(() => {
    if (selected) {
      setViewYear(selected.jy);
      setViewMonth(selected.jm);
    }
  }, [value]);

  const days = jalaliMonthLength(viewYear, viewMonth);
  const firstDayIso = jalaliToIso(viewYear, viewMonth, 1);
  const offset = getPersianWeekdayIndex(firstDayIso);
  const cells = useMemo(
    () => [...Array.from({ length: offset }, () => null), ...Array.from({ length: days }, (_, index) => index + 1)],
    [offset, days],
  );

  function moveMonth(direction: -1 | 1) {
    const next = viewMonth + direction;
    if (next < 1) {
      setViewMonth(12);
      setViewYear((year) => Math.max(1350, year - 1));
    } else if (next > 12) {
      setViewMonth(1);
      setViewYear((year) => Math.min(1500, year + 1));
    } else {
      setViewMonth(next);
    }
  }

  return (
    <div className="relative min-w-0">
      <label className="block text-xs font-semibold text-[#475569]">{label}</label>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-[#DCE9DE] bg-white px-3 py-2.5 text-sm text-[#1C1917] hover:border-[#8DBB98] focus:outline-none focus:ring-2 focus:ring-[#287A4B]/20"
      >
        <span className={selected ? 'font-semibold' : 'text-[#9CA3AF]'}>
          {selected ? formatJalaliReadable(value, true) : 'انتخاب تاریخ شمسی'}
        </span>
        <CalendarDays className="h-4 w-4 shrink-0 text-[#287A4B]" />
      </button>

      {open && (
        <div role="dialog" aria-label={label} className="absolute right-0 top-full z-40 mt-2 w-[min(21rem,calc(100vw-2.5rem))] rounded-xl border border-[#C7DCCB] bg-white p-3 shadow-xl">
          <div className="mb-3 flex items-center justify-between gap-2">
            <button type="button" aria-label="ماه قبل" onClick={() => moveMonth(-1)} disabled={viewYear <= 1350 && viewMonth === 1} className="rounded-lg border border-[#E2E8E3] p-2 text-[#315D3D] hover:bg-[#F0F7F1] disabled:opacity-30">
              <ChevronRight className="h-4 w-4" />
            </button>
            <strong className="text-sm text-[#174D2D]">{JALALI_MONTH_NAMES[viewMonth - 1]} {toPersianDigits(viewYear)}</strong>
            <button type="button" aria-label="ماه بعد" onClick={() => moveMonth(1)} disabled={viewYear >= 1500 && viewMonth === 12} className="rounded-lg border border-[#E2E8E3] p-2 text-[#315D3D] hover:bg-[#F0F7F1] disabled:opacity-30">
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {PERSIAN_WEEKDAYS_SHORT.map((day) => (
              <div key={day} className="py-1 text-center text-[11px] font-bold text-[#647067]">{day}</div>
            ))}
            {cells.map((day, index) => {
              if (day === null) return <span key={`blank-${index}`} />;
              const active = selected?.jy === viewYear && selected?.jm === viewMonth && selected?.jd === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    onChange(formatJalaliString(viewYear, viewMonth, day));
                    setOpen(false);
                  }}
                  className={`aspect-square rounded-lg text-sm font-semibold transition ${active ? 'bg-[#287A4B] text-white shadow-sm' : 'text-[#315D3D] hover:bg-[#E8F3E9]'}`}
                >
                  {toPersianDigits(day)}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-[#EEF2EE] pt-2">
            <span className="text-[11px] text-[#647067]">تقویم هجری شمسی</span>
            <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-1.5 text-xs font-semibold text-[#315D3D] hover:bg-[#F0F7F1]">بستن</button>
          </div>
        </div>
      )}
    </div>
  );
}
