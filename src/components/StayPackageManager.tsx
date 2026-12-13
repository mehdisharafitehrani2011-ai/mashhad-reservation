import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Lock, Pencil, Plus, Save, Trash2, Unlock, X } from 'lucide-react';
import { createAdminApi } from '../lib/api.ts';
import { normalizeDigits } from '../shared/validation.ts';
import { JalaliDatePicker } from './JalaliDatePicker.tsx';
import {
  JALALI_MONTH_NAMES,
  PERSIAN_WEEKDAYS_SHORT,
  formatJalaliReadable,
  getPersianWeekdayIndex,
  jalaliMonthLength,
  jalaliToIso,
  toPersianDigits,
} from '../shared/jalali.ts';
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
  const [calendarMonth, setCalendarMonth] = useState(1);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [editingPackage, setEditingPackage] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCheckin, setEditCheckin] = useState('');
  const [editCheckout, setEditCheckout] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const result = await api.listStayPackages(year);
    setPackages(result.packages);
    setSelectedPackageId((current) => result.packages.some((item) => item.id === current) ? current : null);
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

  const selectedPackage = useMemo(
    () => packages.find((item) => item.id === selectedPackageId) ?? null,
    [packages, selectedPackageId],
  );

  const calendarCells = useMemo(() => {
    const firstIso = jalaliToIso(year, calendarMonth, 1);
    const cells: Array<{ day: number; iso: string } | null> =
      Array.from({ length: getPersianWeekdayIndex(firstIso) }, () => null);
    for (let day = 1; day <= jalaliMonthLength(year, calendarMonth); day += 1) {
      cells.push({ day, iso: jalaliToIso(year, calendarMonth, day) });
    }
    return cells;
  }, [year, calendarMonth]);

  const packageForDate = (iso: string) =>
    packages.find((item) => iso >= item.checkin_iso && iso < item.checkout_iso) ?? null;

  const previousMonth = () => setCalendarMonth((month) => month === 1 ? 12 : month - 1);
  const nextMonth = () => setCalendarMonth((month) => month === 12 ? 1 : month + 1);

  async function createPackage(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      await api.createStayPackage({ title: title.trim(), checkin_jalali: checkin, checkout_jalali: checkout });
      setTitle('');
      setCalendarMonth(Number(checkin.slice(5, 7)) || 1);
      setMessage('بسته اقامتی ایجاد شد و روی تقویم نمایش داده شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در ایجاد بسته اقامتی');
    } finally { setBusy(false); }
  }

  async function generateSeries(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const result = await api.generateStayPackages({
        title_prefix: seriesTitle.trim() || 'نوبت اقامت',
        start_jalali: seriesStart,
        nights: seriesNights,
        count: seriesCount,
      });
      setCalendarMonth(Number(seriesStart.slice(5, 7)) || 1);
      setMessage(`${toPersianDigits(result.created_count)} نوبت پیوسته ایجاد شد و روی تقویم نمایش داده می‌شود.`);
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در ساخت نوبت‌های پیوسته');
    } finally { setBusy(false); }
  }

  async function changeStatus(item: StayPackageRecord) {
    setBusy(true); setError(null); setMessage(null);
    try {
      const next = item.status === 'open' ? 'closed' : 'open';
      await api.setStayPackageStatus(item.id, next);
      setMessage(next === 'open' ? 'ثبت‌نام بسته دوباره باز شد.' : 'ثبت‌نام بسته بسته شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در تغییر وضعیت بسته');
    } finally { setBusy(false); }
  }

  function startEditPackage(item: StayPackageRecord) {
    setEditTitle(item.title);
    setEditCheckin(item.checkin_jalali);
    setEditCheckout(item.checkout_jalali);
    setEditingPackage(true);
    setError(null);
    setMessage(null);
  }

  async function savePackageEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPackage) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api.updateStayPackage(selectedPackage.id, {
        title: editTitle.trim(),
        checkin_jalali: editCheckin,
        checkout_jalali: editCheckout,
      });
      setEditingPackage(false);
      setMessage('تغییرات بسته با موفقیت ذخیره شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در ویرایش بسته');
    } finally { setBusy(false); }
  }

  async function deletePackage(item: StayPackageRecord) {
    if (!window.confirm(`بسته «${item.title}» حذف شود؟`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api.deleteStayPackage(item.id);
      setSelectedPackageId(null);
      setMessage('بسته حذف شد.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'خطا در حذف بسته');
    } finally { setBusy(false); }
  }

  return (
    <section className="rounded-xl border border-[#CFE2D2] bg-[#F8FBF7] p-4 sm:p-5 space-y-4">
      <div className="flex items-start gap-3">
        <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-[#287A4B]" />
        <div>
          <h3 className="text-sm font-bold text-[#244F35]">برنامه‌ریزی نوبت‌های اقامت</h3>
          <p className="mt-1 text-xs leading-6 text-[#647067]">بازه‌های ایجادشده مستقیماً روی تقویم شمسی نمایش داده می‌شوند. برای مدیریت هر نوبت، روی یکی از روزهای رنگی آن کلیک کنید.</p>
        </div>
      </div>

      <form onSubmit={createPackage} className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-lg border border-[#DCE9DE] bg-white p-3">
        <label className="text-xs font-semibold text-[#475569] sm:col-span-2">عنوان نوبت
          <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً نوبت اول" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm text-[#1C1917]" />
        </label>
        <JalaliDatePicker label="تاریخ ورود (شمسی)" value={checkin} onChange={setCheckin} />
        <JalaliDatePicker label="تاریخ خروج (شمسی)" value={checkout} onChange={setCheckout} />
        <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#647067]">تاریخ خروج، روز پایان اقامت است و شب آخر در شب قبل محاسبه می‌شود.</p>
          <button disabled={busy} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#287A4B] px-4 py-2 text-xs font-bold text-white hover:bg-[#1D6039] disabled:opacity-50"><Plus className="h-4 w-4" /> ایجاد بسته</button>
        </div>
      </form>

      <form onSubmit={generateSeries} className="space-y-3 rounded-lg border border-[#BFD9C4] bg-white p-3">
        <div>
          <h4 className="text-xs font-bold text-[#244F35]">ساخت خودکار نوبت‌های پشت‌سرهم</h4>
          <p className="mt-1 text-[11px] leading-5 text-[#647067]">خروج هر نوبت، روز ورود نوبت بعدی خواهد بود؛ تاریخ‌ها بدون فاصله و هم‌پوشانی ساخته می‌شوند.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label className="text-xs font-semibold text-[#475569]">عنوان پایه
            <input required value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
          <JalaliDatePicker label="شروع برنامه (شمسی)" value={seriesStart} onChange={setSeriesStart} />
          <label className="text-xs font-semibold text-[#475569]">مدت هر نوبت (شب)
            <input required type="text" inputMode="numeric" min={1} max={30} value={toPersianDigits(seriesNights)} onChange={(e) => setSeriesNights(Number(normalizeDigits(e.target.value)))} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
          <label className="text-xs font-semibold text-[#475569]">تعداد نوبت‌ها
            <input required type="text" inputMode="numeric" min={1} max={100} value={toPersianDigits(seriesCount)} onChange={(e) => setSeriesCount(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm" />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#647067]">در صورت تداخل با بسته قبلی، کل عملیات بدون ثبت تغییر لغو می‌شود.</p>
          <button disabled={busy} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#1D6039] px-4 py-2 text-xs font-bold text-white hover:bg-[#164A2B] disabled:opacity-50"><Plus className="h-4 w-4" /> ساخت برنامه پیوسته</button>
        </div>
      </form>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-xs text-green-800">{message}</p>}

      <div className="rounded-xl border border-[#DCE9DE] bg-white p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-[#E6E0D6] pb-3">
          <div><h4 className="text-sm font-bold text-[#244F35]">تقویم برنامه اقامت</h4><p className="mt-1 text-[11px] text-[#647067]">سال {toPersianDigits(year)}</p></div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={previousMonth} aria-label="ماه قبل" className="rounded-lg border border-[#DCE9DE] p-2 text-[#315D3D] hover:bg-[#F4F8F3]"><ChevronRight className="h-4 w-4" /></button>
            <strong className="min-w-24 text-center text-sm text-[#1C1917]">{JALALI_MONTH_NAMES[calendarMonth - 1]}</strong>
            <button type="button" onClick={nextMonth} aria-label="ماه بعد" className="rounded-lg border border-[#DCE9DE] p-2 text-[#315D3D] hover:bg-[#F4F8F3]"><ChevronLeft className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="grid grid-cols-12 gap-1.5 sm:gap-2">
          {JALALI_MONTH_NAMES.map((monthName, index) => <button key={monthName} type="button" onClick={() => setCalendarMonth(index + 1)} className={`col-span-3 sm:col-span-1 rounded-md border px-1 py-2 text-[10px] sm:text-[11px] font-semibold ${calendarMonth === index + 1 ? 'border-[#287A4B] bg-[#287A4B] text-white' : 'border-[#DCE9DE] bg-[#F8FBF7] text-[#53665A] hover:border-[#8FBC98]'}`}>{monthName}</button>)}
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-[#647067]">{PERSIAN_WEEKDAYS_SHORT.map((day) => <div key={day} className="py-1">{day}</div>)}</div>
        <div className="grid grid-cols-7 gap-1.5">
          {calendarCells.map((cell, index) => {
            if (!cell) return <div key={`empty-${index}`} className="min-h-12 sm:min-h-16" />;
            const item = packageForDate(cell.iso);
            const isSelected = item?.id === selectedPackageId;
            const isFull = Boolean(item && (item.confirmed_count ?? 0) > 0);
            const hasApplicants = Boolean(item && (item.applicant_count ?? 0) > 0);
            const cellClass = !item ? 'border-[#E6E0D6] bg-[#FAF8F5] text-[#A8A29E] cursor-default' : isFull ? 'border-[#DC2626] text-[#991B1B] cursor-pointer' : hasApplicants ? 'border-[#D97706] text-[#92400E] cursor-pointer' : item.status === 'closed' ? 'border-[#A8A29E] bg-[#F5F5F4] text-[#57534E] cursor-pointer' : 'border-[#8FBC98] bg-[#F0FDF4] text-[#244F35] cursor-pointer';
            const hatch = isFull ? { backgroundImage: 'repeating-linear-gradient(135deg, rgba(220,38,38,.26) 0px, rgba(220,38,38,.26) 4px, rgba(254,226,226,.76) 4px, rgba(254,226,226,.76) 8px)' } : hasApplicants ? { backgroundImage: 'repeating-linear-gradient(135deg, rgba(217,119,6,.2) 0px, rgba(217,119,6,.2) 4px, rgba(255,251,235,.8) 4px, rgba(255,251,235,.8) 8px)' } : undefined;
            return <button key={cell.iso} type="button" disabled={!item} onClick={() => item && setSelectedPackageId(item.id)} style={hatch} title={item ? `${item.title} · ${formatJalaliReadable(item.checkin_jalali, true)} تا ${formatJalaliReadable(item.checkout_jalali, true)}` : undefined} className={`flex min-h-12 sm:min-h-16 flex-col items-center justify-center gap-0.5 rounded-lg border p-1 text-xs ${cellClass} ${isSelected ? 'ring-2 ring-[#287A4B] ring-offset-1' : ''}`}>
              <span className="font-bold tabular-nums">{toPersianDigits(cell.day)}</span>
              {item && <span className="max-w-full truncate text-[8px] sm:text-[9px] font-semibold">{item.checkin_iso === cell.iso ? 'ورود' : 'اقامت'}</span>}
              {isFull && <span className="text-[8px] font-bold">تکمیل</span>}
            </button>;
          })}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-[#E6E0D6] pt-3 text-[10px] text-[#53665A]">
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#8FBC98] bg-[#F0FDF4]" /> نوبت باز</span>
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#D97706]" style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(217,119,6,.22) 0px, rgba(217,119,6,.22) 3px, rgba(255,251,235,.8) 3px, rgba(255,251,235,.8) 6px)' }} /> متقاضی در انتظار</span>
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#DC2626]" style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(220,38,38,.28) 0px, rgba(220,38,38,.28) 3px, rgba(254,226,226,.8) 3px, rgba(254,226,226,.8) 6px)' }} /> تکمیل ظرفیت / رزرو نهایی</span>
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#A8A29E] bg-[#F5F5F4]" /> ثبت‌نام بسته</span>
        </div>
      </div>

      {selectedPackage && <div className="rounded-xl border border-[#BFD9C4] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h4 className="text-sm font-bold text-[#244F35]">{selectedPackage.title}</h4>
            <p className="mt-1 text-xs text-[#475569]">{formatJalaliReadable(selectedPackage.checkin_jalali, true)} تا {formatJalaliReadable(selectedPackage.checkout_jalali, true)} · {toPersianDigits(selectedPackage.nights)} شب</p>
            <p className="mt-1 text-[11px] text-[#647067]">{toPersianDigits(selectedPackage.applicant_count ?? 0)} درخواست در انتظار · {toPersianDigits(selectedPackage.confirmed_count ?? 0)} رزرو نهایی · {toPersianDigits(selectedPackage.booking_count ?? 0)} سابقه</p>
          </div>
          <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${selectedPackage.status === 'open' ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-stone-600'}`}>{selectedPackage.status === 'open' ? 'ثبت‌نام باز' : 'بسته'}</span>
        </div>
        {editingPackage && <form onSubmit={savePackageEdit} className="grid grid-cols-1 gap-3 rounded-lg border border-[#DCE9DE] bg-[#F8FBF7] p-3 sm:grid-cols-4">
          <label className="text-xs font-semibold text-[#475569] sm:col-span-2">عنوان بسته
            <input required maxLength={100} value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm" />
          </label>
          <JalaliDatePicker label="تاریخ ورود (شمسی)" value={editCheckin} onChange={setEditCheckin} />
          <JalaliDatePicker label="تاریخ خروج (شمسی)" value={editCheckout} onChange={setEditCheckout} />
          <div className="sm:col-span-4 flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setEditingPackage(false)} className="inline-flex items-center gap-1 rounded-lg border border-[#DCE9DE] px-3 py-2 text-xs text-[#647067]"><X className="h-3.5 w-3.5" /> انصراف</button>
            <button type="submit" disabled={busy || !editTitle.trim()} className="inline-flex items-center gap-1 rounded-lg bg-[#287A4B] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Save className="h-3.5 w-3.5" /> ذخیره تغییرات</button>
          </div>
          {(selectedPackage.booking_count ?? 0) > 0 && <p className="sm:col-span-4 text-[11px] text-amber-700">این بسته سابقه رزرو دارد؛ ویرایش تاریخ‌ها به دلیل حفظ سوابق مجاز نیست. برای اصلاح فقط عنوان، تاریخ‌ها را بدون تغییر نگه دارید.</p>}
        </form>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || editingPackage} onClick={() => startEditPackage(selectedPackage)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFE2D2] px-3 py-2 text-xs font-semibold text-[#315D3D] hover:bg-[#F4F8F3] disabled:opacity-50"><Pencil className="h-3.5 w-3.5" /> ویرایش</button>
          <button type="button" disabled={busy} onClick={() => changeStatus(selectedPackage)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFE2D2] px-3 py-2 text-xs font-semibold text-[#315D3D] hover:bg-[#F4F8F3] disabled:opacity-50">{selectedPackage.status === 'open' ? <><Lock className="h-3.5 w-3.5" /> بستن ثبت‌نام</> : <><Unlock className="h-3.5 w-3.5" /> بازگشایی</>}</button>
          <button type="button" disabled={busy || editingPackage || (selectedPackage.booking_count ?? 0) > 0} onClick={() => deletePackage(selectedPackage)} title="حذف فقط در صورت نداشتن سابقه درخواست یا رزرو" className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" /> حذف</button>
          <button type="button" onClick={() => setSelectedPackageId(null)} className="rounded-lg px-3 py-2 text-xs text-[#647067] hover:bg-[#F8FBF7]">بستن جزئیات</button>
        </div>
      </div>}
      <p className="flex items-start gap-2 text-[11px] leading-5 text-[#647067]"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#287A4B]" /> بسته‌ای که درخواست یا رزرو داشته باشد حذف نمی‌شود تا سوابق و پیگیری‌ها حفظ شوند؛ در عوض می‌توانید ثبت‌نام آن را ببندید.</p>
    </section>
  );
}
