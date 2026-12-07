import { useState } from 'react';
import { AlertCircle, CheckCircle2, Search, XCircle } from 'lucide-react';
import { publicApi } from '../lib/api.ts';
import { BOOKING_STATUS_META } from '../shared/bookingRules.ts';
import { formatJalaliReadable, toPersianDigits } from '../shared/jalali.ts';
import {
  isValidIranianMobile,
  isValidIranianNationalId,
  normalizeDigits,
  normalizeNationalId,
} from '../shared/validation.ts';
import type { BookingPublicReceipt, SystemSettings } from '../shared/types.ts';

interface TrackingSectionProps {
  settings: SystemSettings;
}

export function TrackingSection({ settings }: TrackingSectionProps) {
  const [nationalId, setNationalId] = useState('');
  const [trackingCode, setTrackingCode] = useState('');
  const [mobile, setMobile] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BookingPublicReceipt[]>([]);
  const [quotaSummary, setQuotaSummary] = useState<{
    jalali_year: number;
    used: number;
    allowed: number;
    remaining: number;
  } | null>(null);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);
  const [cancellingCode, setCancellingCode] = useState<string | null>(null);
  const [inlineCancelMobileFor, setInlineCancelMobileFor] = useState<string | null>(null);
  const [inlineCancelMobileValue, setInlineCancelMobileValue] = useState('');

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCancelMessage(null);
    setInlineCancelMobileFor(null);

    const nid = normalizeNationalId(nationalId);
    if (!isValidIranianNationalId(nid)) {
      setError('لطفاً کد ملی ۱۰ رقمی معتبر وارد کنید.');
      return;
    }

    setLoading(true);
    try {
      const res = await publicApi.lookupBookings({
        national_id: nid,
        tracking_code: normalizeDigits(trackingCode).trim().toUpperCase() || undefined,
        mobile: normalizeDigits(mobile).trim() || undefined,
      });
      setResults(res.bookings);
      setQuotaSummary(res.quota_summary ?? null);
    } catch (err: any) {
      setResults([]);
      setQuotaSummary(null);
      setError(err?.message || 'رزروی یافت نشد.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSelfCancel(booking: BookingPublicReceipt, explicitMobile?: string) {
    const mobileNormalized = normalizeDigits(explicitMobile ?? mobile).trim();
    if (!mobileNormalized || !isValidIranianMobile(mobileNormalized)) {
      setInlineCancelMobileFor(booking.tracking_code);
      setError(
        'برای تایید هویت و لغو آنلاین، شماره همراه ۱۱ رقمی ثبت‌شده هنگام رزرو را وارد کنید.',
      );
      return;
    }

    setCancellingCode(booking.tracking_code);
    setError(null);
    try {
      await publicApi.selfCancelBooking({
        national_id: normalizeNationalId(nationalId),
        tracking_code: booking.tracking_code,
        mobile: mobileNormalized,
        reason: 'انصراف توسط همکار از طریق سامانه پیگیری',
      });
      setCancelMessage(
        `رزرو ${booking.tracking_code} با موفقیت لغو شد و سهمیه سالانه شما آزاد گردید.`,
      );
      setInlineCancelMobileFor(null);
      setInlineCancelMobileValue('');
      setResults((prev) =>
        prev.map((item) =>
          item.tracking_code === booking.tracking_code
            ? {
                ...item,
                status: 'cancelled',
                cancel_reason: 'انصراف توسط همکار از طریق سامانه پیگیری',
              }
            : item,
        ),
      );
      setQuotaSummary((q) =>
        q
          ? {
              ...q,
              used: Math.max(0, q.used - 1),
              remaining: Math.min(q.allowed, q.remaining + 1),
            }
          : q,
      );
    } catch (err: any) {
      setError(err?.message || 'امکان لغو این رزرو وجود ندارد.');
    } finally {
      setCancellingCode(null);
    }
  }

  return (
    <section id="tracking-section" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5">
          <p className="text-sm font-medium text-[#0E6B74]">
            {settings.site_content.tracking_section_kicker}
          </p>
          <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-[#1C1917]">
            {settings.site_content.tracking_section_title}
          </h2>
          <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
            {settings.site_content.tracking_section_desc}
          </p>
          {settings.allow_self_cancel && (
            <p className="mt-3 text-xs text-[#57534E]">
              امکان لغو آنلاین و آزادسازی سهمیه سالانه تا{' '}
              {toPersianDigits(settings.self_cancel_deadline_days)} روز پیش از تاریخ ورود فعال است.
            </p>
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E6E0D6] rounded-xl p-5 sm:p-6">
          <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                کد ملی *
              </label>
              <input
                type="text"
                dir="ltr"
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                placeholder="0012345678"
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                کد رهگیری
              </label>
              <input
                type="text"
                dir="ltr"
                value={trackingCode}
                onChange={(e) => setTrackingCode(e.target.value)}
                placeholder="MSH-1405-..."
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                شماره همراه ثبت‌شده *
              </label>
              <input
                type="tel"
                dir="ltr"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="0912..."
                required
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
              />
            </div>

            <div className="sm:col-span-3 flex justify-end pt-1">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] transition-colors cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span>
                  {loading ? 'در حال جستجو...' : settings.site_content.tracking_submit_label}
                </span>
              </button>
            </div>
          </form>

          {error && (
            <div className="mt-4 flex items-center gap-2 text-xs sm:text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {cancelMessage && (
            <div className="mt-4 flex items-center gap-2 text-xs sm:text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-3">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{cancelMessage}</span>
            </div>
          )}

          {quotaSummary && (
            <div className="mt-4 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#57534E]">
                وضعیت سهمیه سال{' '}
                <strong className="text-[#1C1917] tabular-nums">
                  {toPersianDigits(quotaSummary.jalali_year)}
                </strong>
                :
              </span>
              <span className="font-semibold text-[#1C1917] tabular-nums">
                مصرف‌شده: {toPersianDigits(quotaSummary.used)} از{' '}
                {toPersianDigits(quotaSummary.allowed)} نوبت · باقیمانده:{' '}
                <span
                  className={
                    quotaSummary.remaining > 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }
                >
                  {toPersianDigits(quotaSummary.remaining)} نوبت
                </span>
              </span>
            </div>
          )}

          {results.length > 0 && (
            <div className="mt-6 space-y-4 border-t border-[#E6E0D6] pt-5">
              {results.map((b) => {
                const st = BOOKING_STATUS_META[b.status];
                const showingInlineMobile = inlineCancelMobileFor === b.tracking_code;
                return (
                  <div
                    key={b.tracking_code}
                    className="bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3 text-sm">
                        <span className="font-code font-bold text-[#0E6B74]">
                          {b.tracking_code}
                        </span>
                        <span aria-hidden="true" className="text-[#A8A29E]">
                          ·
                        </span>
                        <span className="font-semibold text-[#1C1917]">{b.villa_name}</span>
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded border ${st.badgeClass}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-[#57534E]">
                      <div>
                        <span>ورود: </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {formatJalaliReadable(b.checkin_jalali, true)} ({b.checkin_time})
                        </strong>
                      </div>
                      <div>
                        <span>خروج: </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {formatJalaliReadable(b.checkout_jalali, true)} ({b.checkout_time})
                        </strong>
                      </div>
                      <div>
                        <span>مدت و نفرات: </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {toPersianDigits(b.nights)} شب · {toPersianDigits(b.guests_count)} نفر
                        </strong>
                      </div>
                    </div>

                    <p className="text-xs text-[#57534E]">نشانی: {b.villa_address}</p>

                    {(b.status === 'cancelled' || b.status === 'rejected') && b.cancel_reason && (
                      <p className="text-xs text-[#9F1239] bg-white border border-[#FECDD3] rounded px-3 py-2">
                        دلیل {b.status === 'rejected' ? 'رد درخواست' : 'لغو'}: {b.cancel_reason}
                      </p>
                    )}

                    {settings.allow_self_cancel &&
                      (b.status === 'confirmed' || b.status === 'pending') && (
                        <div className="pt-2 space-y-2">
                          {showingInlineMobile && (
                            <div className="flex flex-wrap items-center justify-end gap-2 bg-white border border-[#FECACA] rounded-lg p-2.5">
                              <input
                                type="tel"
                                dir="ltr"
                                value={inlineCancelMobileValue}
                                onChange={(e) => setInlineCancelMobileValue(e.target.value)}
                                placeholder="09123456789"
                                className="px-2.5 py-1.5 text-xs font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded"
                              />
                              <button
                                type="button"
                                disabled={cancellingCode === b.tracking_code}
                                onClick={() => handleSelfCancel(b, inlineCancelMobileValue)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] rounded hover:bg-[#991B1B] cursor-pointer"
                              >
                                تایید و لغو نهایی
                              </button>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={cancellingCode === b.tracking_code}
                              onClick={() => {
                                if (!normalizeDigits(mobile).trim()) {
                                  setInlineCancelMobileFor(b.tracking_code);
                                } else {
                                  handleSelfCancel(b);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-white border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>
                                {cancellingCode === b.tracking_code
                                  ? 'در حال لغو...'
                                  : 'لغو رزرو و آزادسازی سهمیه'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
