import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { createAdminApi } from '../lib/api.ts';
import { JalaliDatePicker } from './JalaliDatePicker.tsx';
import { formatJalaliReadable, getPersianWeekdayIndex, jalaliMonthLength, jalaliToIso, JALALI_MONTH_NAMES, PERSIAN_WEEKDAYS_SHORT, toPersianDigits } from '../shared/jalali.ts';
import type { StayPackageRecord } from '../shared/types.ts';

interface StayPackageManagerProps {
  token: string;
  year: number;
  refreshSignal: number;
}

export function StayPackageManager({ token, year, refreshSignal }: StayPackageManagerProps) {
  const api = createAdminApi(token);
  const [packages, setPackages] = useState<StayPackageRecord[]>([]);
  const [title, setTitle] = useState('');
  const [checkin, setCheckin] = useState(`${year}-01-01`);
  const [checkout, setCheckout] = useState(`${year}-01-04`);
  const [seriesTitle, setSeriesTitle] = useState('نوبت اقامت');
  const [seriesStart, setSeriesStart] = useState(`${year}-01-01`);
  const [seriesNights, setSeriesNights] = useState(3);
  const [seriesCount, setSeriesCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(1);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    const result = await api.listStayPackages(year);
    setPackages(result.packages);
  }, [token, year]);

  useEffect(() => {
    refresh().catch((err: any) => setError(err?.message || 'خطا در دریافت بسته‌های اقامتی'));
  }, [refresh, refreshSignal]);

  useEffect(() => {
    setCheckin(`${year}-01-01`);
    setCheckout(`${year}-01-04`);
    setSeriesStart(`${year}-01-01`);
    setCalendarMonth(1);
    setSelectedPackageId(null);
  }, [year]);

  useEffect(() => {
    if (packages.length && !packages.some((item) => item.id === selectedPackageId)) {
      setSelectedPackageId(packages[0].id);
    }
  }, [packages, selectedPackageId]);

  const selectedPackage = packages.find((item) => item.id === selectedPackageId) ?? null;
  const calendarCells = useMemo(() => {
    const firstIso = jalaliToIso(year, calendarMonth, 1);
    const offset = getPersianWeekdayIndex(firstIso);
    const days = jalaliMonthLength(year, calendarMonth);
    return [
      ...Array.from({ length: offset }, () => null),
      ...Array.from({ length: days }, (_, index) => index + 1),
    ];
  }, [year, calendarMonth]);

  function packagesForDay(day: number) {
    const date = `${year}-${String(calendarMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return packages.filter((item) => item.checkin_jalali <= date && item.checkout_jalali > date);
  }

  async function createPackage(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.createStayPackage({ title: title.trim(), checkin_jalali: checkin, checkout_jalali: checkout });
      setTitle('');
      setMessage('بسته اقامتی با موفقیت ایجاد شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در ایجاد بسته اقامتی');
    } finally {
      setBusy(false);
    }
  }

  async function generateSeries(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.generateStayPackages({
        title_prefix: seriesTitle.trim() || 'نوبت اقامت',
        start_jalali: seriesStart,
        nights: seriesNights,
        count: seriesCount,
      });
      setMessage(`${result.created_count} نوبت پیوسته بدون فاصله با موفقیت ایجاد شد.`);
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در ساخت نوبت‌های پیوسته');
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(item: StayPackageRecord) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = item.status === 'open' ? 'closed' : 'open';
      await api.setStayPackageStatus(item.id, next);
      setMessage(next === 'open' ? 'ثبت‌نام بسته دوباره باز شد.' : 'ثبت‌نام بسته بسته شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در تغییر وضعیت بسته');
    } finally {
      setBusy(false);
    }
  }

  async function deletePackage(item: StayPackageRecord) {
    if (!window.confirm(`بسته «${item.title}» حذف شود؟`)) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.deleteStayPackage(item.id);
      setMessage('بسته حذف شد.');
      if (selectedPackageId === item.id) setSelectedPackageId(null);
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در حذف بسته');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-[#CFE2D2] bg-[#F8FBF7] p-4 sm:p-5 space-y-4">
      <div className="flex items-start gap-3">
        <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-[#287A4B]" />
        <div>
          <h3 className="text-sm font-bold text-[#244F35]">تقویم برنامه‌ریزی نوبت‌های اقامت</h3>
          <p className="mt-1 text-xs leading-6 text-[#647067]">نوبت‌های ساخته‌شده روی تقویم شمسی نمایش داده می‌شوند. برای دیدن جزئیات و مدیریت هر نوبت، روی یکی از روزهای آن کلیک کنید.</p>
        </div>
      </div>

      <form onSubmit={createPackage} className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-lg border border-[#DCE9DE] bg-white p-3">
        <label className="text-xs font-semibold text-[#475569] sm:col-span-2">عنوان نوبت
          <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً نوبت اول" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm text-[#1C1917]" />
        </label>
        <JalaliDatePicker label="تاریخ ورود (شمسی)" value={checkin} onChange={setCheckin} />
        <JalaliDatePicker label="تاریخ خروج (شمسی)" value={checkout} onChange={setCheckout} />
        <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#647067]">تاریخ خروج، روز پایان اقامت است و در محدوده شب‌های اقامت محاسبه نمی‌شود.</p>
          <button disabled={busy} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#287A4B] px-4 py-2 text-xs font-bold text-white hover:bg-[#1D6039] disabled:opacity-50">
            <Plus className="h-4 w-4" /> ایجاد بسته
          </button>
        </div>
      </form>

      <form onSubmit={generateSeries} className="space-y-3 rounded-lg border border-[#BFD9C4] bg-white p-3">
        <div>
          <h4 className="text-xs font-bold text-[#244F35]">ساخت خودکار نوبت‌های پشت‌سرهم</h4>
          <p className="mt-1 text-[11px] leading-5 text-[#647067]">مثلاً با شروع از یک تاریخ، ۱۰ نوبت سه‌شبه به‌صورت پیوسته ساخته می‌شود؛ خروج هر نوبت، روز ورود نوبت بعدی خواهد بود.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label className="text-xs font-semibold text-[#475569]">عنوان پایه
            <input required value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
          <JalaliDatePicker label="شروع برنامه (شمسی)" value={seriesStart} onChange={setSeriesStart} />
          <label className="text-xs font-semibold text-[#475569]">مدت هر نوبت (شب)
            <input required type="number" min={1} max={30} value={seriesNights} onChange={(e) => setSeriesNights(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
          <label className="text-xs font-semibold text-[#475569]">تعداد نوبت‌ها
            <input required type="number" min={1} max={100} value={seriesCount} onChange={(e) => setSeriesCount(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#647067]">تاریخ‌ها کاملاً پیوسته ساخته می‌شوند و اگر با بسته قبلی تداخل داشته باشند، کل عملیات لغو می‌شود.</p>
          <button disabled={busy} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#1D6039] px-4 py-2 text-xs font-bold text-white hover:bg-[#164A2B] disabled:opacity-50">
            <Plus className="h-4 w-4" /> ساخت برنامه پیوسته
          </button>
        </div>
      </form>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-xs text-green-800">{message}</p>}

      <div className="rounded-xl border border-[#DCE9DE] bg-white p-3 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" aria-label="ماه قبل" disabled={calendarMonth === 1} onClick={() => setCalendarMonth((month) => Math.max(1, month - 1))} className="rounded-lg border border-[#DCE9DE] p-2 text-[#315D3D] disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
          <div className="text-center">
            <h4 className="text-sm font-bold text-[#244F35]">{JALALI_MONTH_NAMES[calendarMonth - 1]} {toPersianDigits(year)}</h4>
            <p className="mt-1 text-[10px] text-[#647067]">{toPersianDigits(packages.length)} نوبت تعریف‌شده در این سال</p>
          </div>
          <button type="button" aria-label="ماه بعد" disabled={calendarMonth === 12} onClick={() => setCalendarMonth((month) => Math.min(12, month + 1))} className="rounded-lg border border-[#DCE9DE] p-2 text-[#315D3D] disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {PERSIAN_WEEKDAYS_SHORT.map((day) => <div key={day} className="py-2 text-center text-[10px] font-bold text-[#647067]">{day}</div>)}
          {calendarCells.map((day, index) => {
            if (day === null) return <div key={`blank-${index}`} className="min-h-[76px] rounded-lg bg-transparent sm:min-h-[94px]" />;
            const dayPackages = packagesForDay(day);
            const active = dayPackages[0];
            const occupied = dayPackages.some((item) => (item.confirmed_count ?? 0) > 0);
            const selected = !!active && active.id === selectedPackageId;
            return (
              <button key={day} type="button" onClick={() => active && setSelectedPackageId(active.id)} disabled={!active} className={`min-h-[76px] rounded-lg border p-1 text-center transition sm:min-h-[94px] sm:p-2 ${active ? (occupied ? 'border-red-300 bg-[repeating-linear-gradient(135deg,#fff1f1_0px,#fff1f1_6px,#fee2e2_6px,#fee2e2_10px)] hover:border-red-500' : 'border-[#BFD9C4] bg-[#F0F8F1] hover:border-[#287A4B]') : 'border-[#EEF2EE] bg-white'} ${selected ? 'ring-2 ring-[#287A4B] ring-offset-1' : ''} ${!active ? 'cursor-default' : 'cursor-pointer'}`}>
                <span className={`text-xs font-bold ${occupied ? 'text-red-800' : 'text-[#315D3D]'}`}>{toPersianDigits(day)}</span>
                {active && <span className="mt-1 block truncate text-[9px] font-bold leading-4 text-[#244F35] sm:text-[10px]">{active.title}</span>}
                {active && <span className={`mt-0.5 block text-[8px] sm:text-[9px] ${occupied ? 'text-red-700' : 'text-[#647067]'}`}>{occupied ? 'رزرو نهایی' : active.status === 'open' ? 'ثبت‌نام باز' : 'بسته'}</span>}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-[#EEF2EE] pt-3 text-[10px] text-[#647067]">
          <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#BFD9C4] bg-[#F0F8F1]" /> نوبت بدون رزرو نهایی</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-red-300 bg-[repeating-linear-gradient(135deg,#fff1f1_0px,#fff1f1_3px,#fee2e2_3px,#fee2e2_6px)]" /> دارای رزرو نهایی</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#EEF2EE] bg-white" /> بدون نوبت</span>
        </div>
      </div>

      {selectedPackage ? (
        <div className="rounded-xl border border-[#BFD9C4] bg-white p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm text-[#244F35]">{selectedPackage.title}</strong>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${selectedPackage.status === 'open' ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-stone-600'}`}>{selectedPackage.status === 'open' ? 'ثبت‌نام باز' : 'بسته'}</span>
              </div>
              <p className="mt-1 text-xs text-[#475569]">{formatJalaliReadable(selectedPackage.checkin_jalali, true)} تا {formatJalaliReadable(selectedPackage.checkout_jalali, true)} · {toPersianDigits(selectedPackage.nights)} شب</p>
              <p className="mt-1 text-[11px] text-[#647067]">{toPersianDigits(selectedPackage.applicant_count ?? 0)} درخواست در انتظار · {toPersianDigits(selectedPackage.confirmed_count ?? 0)} رزرو نهایی · {toPersianDigits(selectedPackage.booking_count ?? 0)} سابقه</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button type="button" disabled={busy} onClick={() => changeStatus(selectedPackage)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFE2D2] px-3 py-2 text-xs font-semibold text-[#315D3D] hover:bg-[#F4F8F3] disabled:opacity-50">
                {selectedPackage.status === 'open' ? <><Lock className="h-3.5 w-3.5" /> بستن ثبت‌نام</> : <><Unlock className="h-3.5 w-3.5" /> بازگشایی</>}
              </button>
              <button type="button" disabled={busy || (selectedPackage.booking_count ?? 0) > 0} onClick={() => deletePackage(selectedPackage)} title="حذف فقط در صورت نداشتن سابقه درخواست یا رزرو" className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40">
                <Trash2 className="h-3.5 w-3.5" /> حذف
              </button>
            </div>
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-[#BFD9C4] bg-white p-4 text-center text-xs text-[#647067]">{packages.length === 0 ? 'برای این سال هنوز نوبت اقامتی تعریف نشده است.' : 'برای مشاهده جزئیات، یکی از روزهای دارای نوبت را در تقویم انتخاب کنید.'}</p>
      )}
      <p className="flex items-start gap-2 text-[11px] leading-5 text-[#647067]"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#287A4B]" /> بسته‌ای که درخواست یا رزرو داشته باشد حذف نمی‌شود تا سوابق و پیگیری‌ها حفظ شوند؛ در عوض می‌توانید ثبت‌نام آن را ببندید.</p>
    </section>
  );
}
