import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { createAdminApi } from '../lib/api.ts';
import { formatJalaliReadable, toPersianDigits } from '../shared/jalali.ts';
import type { StayPackageRecord } from '../shared/types.ts';

interface StayPackageManagerProps {
  token: string;
  year: number;
}

export function StayPackageManager({ token, year }: StayPackageManagerProps) {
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

  const refresh = useCallback(async () => {
    const result = await api.listStayPackages(year);
    setPackages(result.packages);
  }, [token, year]);

  useEffect(() => {
    refresh().catch((err: any) => setError(err?.message || 'خطا در دریافت بسته‌های اقامتی'));
  }, [refresh]);

  useEffect(() => {
    setCheckin(`${year}-01-01`);
    setCheckout(`${year}-01-04`);
    setSeriesStart(`${year}-01-01`);
  }, [year]);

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
          <h3 className="text-sm font-bold text-[#244F35]">برنامه‌ریزی نوبت‌های اقامت</h3>
          <p className="mt-1 text-xs leading-6 text-[#647067]">مدیر بازه‌های ثابت اقامت را تعریف می‌کند. بازه‌ها نباید با یکدیگر هم‌پوشانی داشته باشند؛ همکاران فقط نوبت‌های باز را می‌بینند.</p>
        </div>
      </div>

      <form onSubmit={createPackage} className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-lg border border-[#DCE9DE] bg-white p-3">
        <label className="text-xs font-semibold text-[#475569] sm:col-span-2">عنوان نوبت
          <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً نوبت اول" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm text-[#1C1917]" />
        </label>
        <label className="text-xs font-semibold text-[#475569]">تاریخ ورود (شمسی)
          <input required value={checkin} onChange={(e) => setCheckin(e.target.value)} placeholder="۱۴۰۵-۰۱-۰۱" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm tabular-nums text-[#1C1917]" dir="ltr" />
        </label>
        <label className="text-xs font-semibold text-[#475569]">تاریخ خروج (شمسی)
          <input required value={checkout} onChange={(e) => setCheckout(e.target.value)} placeholder="۱۴۰۵-۰۱-۰۴" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm tabular-nums text-[#1C1917]" dir="ltr" />
        </label>
        <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#647067]">تاریخ خروج، روز پایان اقامت است و شب آخر در شب قبل محاسبه می‌شود.</p>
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
          <label className="text-xs font-semibold text-[#475569]">شروع برنامه (شمسی)
            <input required value={seriesStart} onChange={(e) => setSeriesStart(e.target.value)} placeholder="۱۴۰۵-۰۹-۲۰" dir="ltr" className="mt-1 w-full rounded-lg border border-[#DCE9DE] px-3 py-2 text-sm tabular-nums" />
          </label>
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

      <div className="space-y-2">
        {packages.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#BFD9C4] bg-white p-5 text-center text-xs text-[#647067]">برای این سال هنوز نوبت اقامتی تعریف نشده است.</p>
        ) : packages.map((item) => (
          <div key={item.id} className="flex flex-col gap-3 rounded-lg border border-[#DCE9DE] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm text-[#244F35]">{item.title}</strong>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${item.status === 'open' ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-stone-600'}`}>{item.status === 'open' ? 'ثبت‌نام باز' : 'بسته'}</span>
              </div>
              <p className="mt-1 text-xs text-[#475569]">{formatJalaliReadable(item.checkin_jalali, true)} تا {formatJalaliReadable(item.checkout_jalali, true)} · {toPersianDigits(item.nights)} شب</p>
              <p className="mt-1 text-[11px] text-[#647067]">{toPersianDigits(item.applicant_count ?? 0)} درخواست در انتظار · {toPersianDigits(item.confirmed_count ?? 0)} رزرو نهایی · {toPersianDigits(item.booking_count ?? 0)} سابقه</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" disabled={busy} onClick={() => changeStatus(item)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFE2D2] px-3 py-2 text-xs font-semibold text-[#315D3D] hover:bg-[#F4F8F3] disabled:opacity-50">
                {item.status === 'open' ? <><Lock className="h-3.5 w-3.5" /> بستن ثبت‌نام</> : <><Unlock className="h-3.5 w-3.5" /> بازگشایی</>}
              </button>
              <button type="button" disabled={busy || (item.booking_count ?? 0) > 0} onClick={() => deletePackage(item)} title="حذف فقط در صورت نداشتن سابقه درخواست یا رزرو" className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40">
                <Trash2 className="h-3.5 w-3.5" /> حذف
              </button>
            </div>
          </div>
        ))}
      </div>
      <p className="flex items-start gap-2 text-[11px] leading-5 text-[#647067]"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#287A4B]" /> بسته‌ای که درخواست یا رزرو داشته باشد حذف نمی‌شود تا سوابق و پیگیری‌ها حفظ شوند؛ در عوض می‌توانید ثبت‌نام آن را ببندید.</p>
    </section>
  );
}
