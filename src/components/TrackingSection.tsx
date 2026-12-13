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

function fillTrackingTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, value),
    template,
  );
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
      setError(settings.site_content.tracking_error_invalid_national_id);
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
      setError(err?.message || settings.site_content.tracking_error_not_found);
    } finally {
      setLoading(false);
    }
  }

  async function handleSelfCancel(booking: BookingPublicReceipt, explicitMobile?: string) {
    const mobileNormalized = normalizeDigits(explicitMobile ?? mobile).trim();
    if (!mobileNormalized || !isValidIranianMobile(mobileNormalized)) {
      setInlineCancelMobileFor(booking.tracking_code);
      setError(
        settings.site_content.tracking_mobile_verification_hint,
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
        reason: settings.site_content.tracking_self_cancel_reason,
      });
      setCancelMessage(
        fillTrackingTemplate(settings.site_content.tracking_cancel_success_template, { code: booking.tracking_code }),
      );
      setInlineCancelMobileFor(null);
      setInlineCancelMobileValue('');
      setResults((prev) =>
        prev.map((item) =>
          item.tracking_code === booking.tracking_code
            ? {
                ...item,
                status: 'cancelled',
                cancel_reason: settings.site_content.tracking_self_cancel_reason,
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
      setError(err?.message || settings.site_content.tracking_cancel_error);
    } finally {
      setCancellingCode(null);
    }
  }

  return (
    <section id="tracking-section" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5">
          <p className="text-sm font-medium text-[#287A4B]">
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
              {fillTrackingTemplate(settings.site_content.tracking_cancel_deadline_template, { days: toPersianDigits(settings.self_cancel_deadline_days) })}
            </p>
          )}
        </div>

        <div className="lg:col-span-7 bg-white/95 border border-[#DCE9DE] rounded-2xl p-6 sm:p-7 shadow-[0_18px_48px_rgba(28,74,42,0.09)]">
          <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                {settings.site_content.tracking_national_id_label} *
              </label>
              <input
                type="text"
                dir="ltr"
                value={toPersianDigits(nationalId)}
                onChange={(e) => setNationalId(normalizeNationalId(e.target.value))}
                placeholder={settings.site_content.tracking_national_id_placeholder}
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                {settings.site_content.tracking_code_label}
              </label>
              <input
                type="text"
                dir="ltr"
                value={toPersianDigits(trackingCode)}
                onChange={(e) => setTrackingCode(normalizeDigits(e.target.value))}
                placeholder={settings.site_content.tracking_code_placeholder}
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                {settings.site_content.tracking_mobile_label} *
              </label>
              <input
                type="tel"
                dir="ltr"
                value={toPersianDigits(mobile)}
                onChange={(e) => setMobile(normalizeDigits(e.target.value))}
                placeholder={settings.site_content.tracking_mobile_placeholder}
                required
                className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
              />
            </div>

            <div className="sm:col-span-3 flex justify-end pt-1">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-bold text-white bg-gradient-to-l from-[#1D6039] to-[#328451] rounded-xl shadow-md hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span>
                  {loading ? settings.site_content.tracking_search_loading_label : settings.site_content.tracking_submit_label}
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
                {settings.site_content.tracking_quota_status_label}{' '}
                <strong className="text-[#1C1917] tabular-nums">
                  {toPersianDigits(quotaSummary.jalali_year)}
                </strong>
                :
              </span>
              <span className="font-semibold text-[#1C1917] tabular-nums">
                {fillTrackingTemplate(settings.site_content.tracking_quota_summary_template, {
                  used_label: settings.site_content.tracking_quota_used_label,
                  used: toPersianDigits(quotaSummary.used),
                  allowed: toPersianDigits(quotaSummary.allowed),
                  remaining_label: settings.site_content.tracking_quota_remaining_label,
                  remaining: toPersianDigits(quotaSummary.remaining),
                })}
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
                        <span className="font-code font-bold text-[#287A4B]">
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
                        <span>{settings.site_content.tracking_checkin_label} </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {formatJalaliReadable(b.checkin_jalali, true)} ({toPersianDigits(b.checkin_time)})
                        </strong>
                      </div>
                      <div>
                        <span>{settings.site_content.tracking_checkout_label} </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {formatJalaliReadable(b.checkout_jalali, true)} ({toPersianDigits(b.checkout_time)})
                        </strong>
                      </div>
                      <div>
                        <span>{settings.site_content.tracking_duration_guests_label} </span>
                        <strong className="text-[#1C1917] tabular-nums">
                          {toPersianDigits(b.nights)} {settings.site_content.booking_nights_unit} · {toPersianDigits(b.guests_count)} {settings.site_content.booking_guest_unit}
                        </strong>
                      </div>
                    </div>

                    <p className="text-xs text-[#57534E]">{settings.site_content.tracking_address_label} {b.villa_address}</p>

                    {b.status === 'lottery_pending' && (
                      <p className="text-sm leading-7 text-[#854D0E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-4 py-3">
                        {fillTrackingTemplate(settings.site_content.tracking_lottery_pending_message, {
                          checkin: formatJalaliReadable(b.checkin_jalali, true),
                          checkout: formatJalaliReadable(b.checkout_jalali, true),
                          province: b.province,
                          tracking_code: b.tracking_code,
                        })}
                      </p>
                    )}

                    {b.status === 'confirmed' && b.package_id != null && (
                      <p className="text-sm leading-7 text-[#166534] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-4 py-3">
                        {fillTrackingTemplate(settings.site_content.tracking_lottery_winner_message, {
                          checkin: formatJalaliReadable(b.checkin_jalali, true),
                          checkout: formatJalaliReadable(b.checkout_jalali, true),
                          province: b.province,
                          tracking_code: b.tracking_code,
                        })}
                      </p>
                    )}

                    {b.status === 'rejected' && b.package_id != null && b.cancel_reason?.includes('متقاضی دیگری انتخاب شد') && (
                      <p className="text-sm leading-7 text-[#9F1239] bg-[#FFF1F2] border border-[#FECDD3] rounded-lg px-4 py-3">
                        {fillTrackingTemplate(settings.site_content.tracking_lottery_not_selected_message, {
                          checkin: formatJalaliReadable(b.checkin_jalali, true),
                          checkout: formatJalaliReadable(b.checkout_jalali, true),
                          province: b.province,
                          tracking_code: b.tracking_code,
                        })}
                      </p>
                    )}

                    {(b.status === 'cancelled' || b.status === 'rejected') && b.cancel_reason && (
                      <p className="text-xs text-[#9F1239] bg-white border border-[#FECDD3] rounded px-3 py-2">
                        {fillTrackingTemplate(settings.site_content.tracking_cancel_reason_template, {
                          status: b.status === 'rejected' ? settings.site_content.tracking_rejected_label : settings.site_content.tracking_cancelled_label,
                          reason: b.cancel_reason,
                        })}
                      </p>
                    )}

                    {settings.allow_self_cancel &&
                      (b.status === 'confirmed' || b.status === 'pending' || b.status === 'lottery_pending') && (
                        <div className="pt-2 space-y-2">
                          {showingInlineMobile && (
                            <div className="flex flex-wrap items-center justify-end gap-2 bg-white border border-[#FECACA] rounded-lg p-2.5">
                              <input
                                type="tel"
                                dir="ltr"
                                value={toPersianDigits(inlineCancelMobileValue)}
                                onChange={(e) => setInlineCancelMobileValue(normalizeDigits(e.target.value))}
                                placeholder={settings.site_content.tracking_mobile_placeholder}
                                className="px-2.5 py-1.5 text-xs font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded"
                              />
                              <button
                                type="button"
                                disabled={cancellingCode === b.tracking_code}
                                onClick={() => handleSelfCancel(b, inlineCancelMobileValue)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] rounded hover:bg-[#991B1B] cursor-pointer"
                              >
                                {settings.site_content.tracking_cancel_confirm_label}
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
                                  ? settings.site_content.tracking_cancel_loading_label
                                  : settings.site_content.tracking_cancel_button_label}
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
