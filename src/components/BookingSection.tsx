import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  ChevronDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Lock,
  Printer,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { publicApi } from '../lib/api.ts';
import {
  JALALI_MONTH_NAMES,
  PERSIAN_WEEKDAYS_SHORT,
  addDaysIso,
  diffDaysIso,
  formatJalaliReadable,
  formatJalaliString,
  getPersianWeekdayIndex,
  isoToJalali,
  jalaliMonthLength,
  jalaliToIso,
  toPersianDigits,
} from '../shared/jalali.ts';
import {
  hasDuplicateNationalIds,
  isValidIranianMobile,
  isValidIranianNationalId,
  normalizeDigits,
  normalizeNationalId,
  normalizePersonnelCode,
} from '../shared/validation.ts';
import type {
  BlackoutRange,
  BookingPublicReceipt,
  OccupiedRange,
  SystemSettings,
  StayPackageRecord,
  Villa,
} from '../shared/types.ts';

interface BookingSectionProps {
  villas: Villa[];
  selectedVillaId: number;
  onSelectVilla: (id: number) => void;
  settings: SystemSettings;
  today: { jy: number; jm: number; jd: number; iso: string };
  provinces: string[];
}

function fillDurationTemplate(template: string, nights: string, days: string): string {
  return template.replaceAll('{nights}', nights).replaceAll('{days}', days);
}

function fillSiteTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, value),
    template,
  );
}

export function BookingSection({
  villas,
  selectedVillaId,
  onSelectVilla,
  settings,
  today,
  provinces,
}: BookingSectionProps) {
  const activeVilla = villas.find((v) => v.id === selectedVillaId) ?? villas[0];

  const [calYear, setCalYear] = useState(today.jy);
  const [calMonth, setCalMonth] = useState(today.jm);
  const [nights, setNights] = useState(settings.default_nights);

  const [occupied, setOccupied] = useState<OccupiedRange[]>([]);
  const [blackouts, setBlackouts] = useState<BlackoutRange[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);

  const [selectedCheckinIso, setSelectedCheckinIso] = useState<string | null>(null);
  const [stayPackages, setStayPackages] = useState<StayPackageRecord[]>([]);
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const selectedPackage = useMemo(() => stayPackages.find((item) => item.id === selectedPackageId) ?? null, [stayPackages, selectedPackageId]);
  const [calendarFeedback, setCalendarFeedback] = useState<string | null>(null);

  // Form state
  const [fullName, setFullName] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [personnelCode, setPersonnelCode] = useState('');
  const [mobile, setMobile] = useState('');
  const [province, setProvince] = useState(provinces[0] ?? 'تهران');
  const [department, setDepartment] = useState('');
  const [guestsCount, setGuestsCount] = useState(2);
  const [companionNames, setCompanionNames] = useState('');
  const [companionNationalIds, setCompanionNationalIds] = useState('');
  const [notes, setNotes] = useState('');

  const [eligibilityState, setEligibilityState] = useState<{
    checked: boolean;
    eligible: boolean;
    message: string;
  } | null>(null);
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] = useState<BookingPublicReceipt | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const generateAttemptKey = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `bk-${crypto.randomUUID()}`
      : `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const [idempotencyKey, setIdempotencyKey] = useState<string>(generateAttemptKey);

  const availableYears = useMemo(() => {
    // Calendar navigation is independent from the booking horizon.
    // Dates beyond the configured horizon remain visible but cannot be booked.
    const years: number[] = [];
    for (let year = today.jy; year <= 9998; year += 1) years.push(year);
    return years;
  }, [today.jy]);

  useEffect(() => {
    setNights(settings.default_nights);
  }, [settings.default_nights]);

  const loadAvailability = useCallback(async () => {
    if (!activeVilla) return;
    setLoadingCal(true);
    try {
      const data = await publicApi.availability(activeVilla.id, calYear);
      setOccupied(data.occupied);
      setBlackouts(data.blackouts);
    } catch {
      // ignore transient
    } finally {
      setLoadingCal(false);
    }
  }, [activeVilla, calYear]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  useEffect(() => {
    let active = true;
    setLoadingPackages(true);
    publicApi.listStayPackages(calYear)
      .then((result) => {
        if (!active) return;
        setStayPackages(result.packages);
        setSelectedPackageId((current) => result.packages.some((item) => item.id === current) ? current : null);
      })
      .catch(() => { if (active) setStayPackages([]); })
      .finally(() => { if (active) setLoadingPackages(false); });
    return () => { active = false; };
  }, [calYear]);

  // Clear package selection when the selected villa changes.
  useEffect(() => {
    setSelectedCheckinIso(null);
    setSelectedPackageId(null);
    setCalendarFeedback(null);
    setIdempotencyKey(generateAttemptKey());
  }, [selectedVillaId]);

  const checkNightStatus = useCallback(
    (nightIso: string): 'past' | 'beyond' | 'blackout' | 'occupied' | 'available' => {
      const lead = diffDaysIso(today.iso, nightIso);
      if (lead < settings.min_advance_days) return 'past';
      if (lead > settings.booking_horizon_days) return 'beyond';

      for (const b of blackouts) {
        if (nightIso >= b.start_iso && nightIso < b.end_iso) {
          return 'blackout';
        }
      }
      for (const o of occupied) {
        if (settings.allow_same_day_turnover) {
          if (nightIso >= o.checkin_iso && nightIso < o.checkout_iso) {
            return 'occupied';
          }
        } else {
          if (nightIso >= o.checkin_iso && nightIso <= o.checkout_iso) {
            return 'occupied';
          }
        }
      }
      return 'available';
    },
    [today.iso, settings, blackouts, occupied],
  );

  const canBookSpanFrom = useCallback(
    (startIso: string, spanNights: number): { ok: boolean; reason?: string } => {
      const lead = diffDaysIso(today.iso, startIso);
      if (lead < settings.min_advance_days) {
        return {
          ok: false,
          reason: fillSiteTemplate(settings.site_content.booking_error_min_advance_template, { days: toPersianDigits(settings.min_advance_days) }),
        };
      }
      if (lead > settings.booking_horizon_days) {
        return {
          ok: false,
          reason: fillSiteTemplate(settings.site_content.booking_error_horizon_template, { days: toPersianDigits(settings.booking_horizon_days) }),
        };
      }

      const endIso = addDaysIso(startIso, spanNights);

      for (const b of blackouts) {
        if (b.start_iso < endIso && b.end_iso > startIso) {
          return {
            ok: false,
            reason: b.reason
              ? fillSiteTemplate(settings.site_content.booking_error_blackout_reason_template, { reason: b.reason })
              : settings.site_content.booking_error_blackout_generic,
          };
        }
      }

      for (const o of occupied) {
        const overlaps = settings.allow_same_day_turnover
          ? o.checkin_iso < endIso && o.checkout_iso > startIso
          : o.checkin_iso <= endIso && o.checkout_iso >= startIso;
        if (overlaps) {
          return {
            ok: false,
            reason: fillSiteTemplate(settings.site_content.booking_error_overlap_template, { nights: toPersianDigits(spanNights) }),
          };
        }
      }

      return { ok: true };
    },
    [today.iso, settings, blackouts, occupied],
  );

  const monthDays = useMemo(() => {
    const len = jalaliMonthLength(calYear, calMonth);
    const firstIso = jalaliToIso(calYear, calMonth, 1);
    const firstWeekday = getPersianWeekdayIndex(firstIso); // 0=Shanbeh..6=Jomeh

    const cells: Array<{
      jd: number;
      iso: string;
      status: 'past' | 'beyond' | 'blackout' | 'occupied' | 'available';
    } | null> = [];

    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push(null);
    }

    for (let jd = 1; jd <= len; jd += 1) {
      const iso = jalaliToIso(calYear, calMonth, jd);
      cells.push({
        jd,
        iso,
        status: checkNightStatus(iso),
      });
    }
    return cells;
  }, [calYear, calMonth, checkNightStatus]);

  const selectedCheckoutIso = useMemo(() => {
    if (!selectedCheckinIso) return null;
    return addDaysIso(selectedCheckinIso, nights);
  }, [selectedCheckinIso, nights]);

  const selectedCheckinJalali = useMemo(() => {
    if (!selectedCheckinIso) return null;
    const j = isoToJalali(selectedCheckinIso);
    return formatJalaliString(j.jy, j.jm, j.jd);
  }, [selectedCheckinIso]);

  const selectedCheckinYear = useMemo(() => {
    if (!selectedCheckinIso) return calYear;
    return isoToJalali(selectedCheckinIso).jy;
  }, [selectedCheckinIso, calYear]);

  const normalizedNid = normalizeNationalId(nationalId);
  const nidFormatValid = normalizedNid.length === 10 && isValidIranianNationalId(normalizedNid);

  async function handleVerifyQuota() {
    if (!nidFormatValid) {
      setEligibilityState({
        checked: true,
        eligible: false,
        message: 'کد ملی باید دقیقاً ۱۰ رقم باشد.',
      });
      return;
    }
    setCheckingEligibility(true);
    try {
      const res = await publicApi.checkEligibility({
        national_id: normalizedNid,
        personnel_code: normalizePersonnelCode(personnelCode),
        jalali_year: selectedCheckinYear,
      });
      if (res.eligible) {
        setEligibilityState({
          checked: true,
          eligible: true,
          message: fillSiteTemplate(settings.site_content.booking_success_quota_template, { year: toPersianDigits(selectedCheckinYear) }),
        });
        if (res.prefill) {
          if (!fullName) setFullName(res.prefill.full_name);
          if (res.prefill.province) setProvince(res.prefill.province);
          if (!department && res.prefill.department) setDepartment(res.prefill.department);
        }
      } else {
        setEligibilityState({
          checked: true,
          eligible: false,
          message: res.reason || settings.site_content.booking_error_generic,
        });
      }
    } catch (err: any) {
      setEligibilityState({
        checked: true,
        eligible: false,
        message: err?.message || settings.site_content.booking_error_generic,
      });
    } finally {
      setCheckingEligibility(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!activeVilla) return;
    if (!selectedCheckinJalali || !selectedCheckinIso || !selectedPackageId) {
      setFormError(settings.site_content.booking_error_select_date);
      return;
    }
    if (
      (settings.booking_fields.full_name_required && fullName.trim().length < 3) ||
      (fullName.trim().length > 0 && fullName.trim().length < 3)
    ) {
      setFormError(settings.site_content.booking_error_full_name);
      return;
    }
    if (!nidFormatValid) {
      setFormError('کد ملی باید دقیقاً ۱۰ رقم باشد.');
      return;
    }
    if (
      (settings.booking_fields.personnel_code_required && normalizePersonnelCode(personnelCode).length < 2) ||
      (personnelCode.trim().length > 0 && normalizePersonnelCode(personnelCode).length < 2)
    ) {
      setFormError(settings.site_content.booking_error_personnel_code);
      return;
    }
    if (!isValidIranianMobile(mobile)) {
      setFormError(settings.site_content.booking_error_mobile);
      return;
    }
    if (settings.booking_fields.department_required && !department.trim()) {
      setFormError(settings.site_content.booking_error_department);
      return;
    }
    const companionNamesList = companionNames.split(/[،,;؛\n\r]+/).map((value) => value.trim()).filter(Boolean);
    const companionIdsList = companionNationalIds.split(/[،,;؛\n\r]+/).map((value) => normalizeNationalId(value)).filter(Boolean);
    const expectedCompanions = Math.max(0, guestsCount - 1);
    if (settings.booking_fields.companion_name_required && companionNamesList.length !== expectedCompanions) {
      setFormError(`نام و نام خانوادگی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.`);
      return;
    }
    if (settings.booking_fields.companion_national_id_required && companionIdsList.length !== expectedCompanions) {
      setFormError(`کد ملی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.`);
      return;
    }
    if (companionIdsList.length > 0 && companionIdsList.length !== expectedCompanions) {
      setFormError('برای هر همراه دقیقاً یک کد ملی وارد کنید یا همه کدهای ملی را خالی بگذارید.');
      return;
    }
    if (companionNamesList.length > 0 && companionNamesList.length !== expectedCompanions) {
      setFormError('تعداد نام همراهان باید با تعداد همراهان انتخاب‌شده مطابقت داشته باشد.');
      return;
    }
    if (hasDuplicateNationalIds(companionIdsList, normalizedNid)) {
      setFormError('کد ملی همراهان تکراری است یا با کد ملی متقاضی یکسان است.');
      return;
    }
    if (companionIdsList.some((id) => !isValidIranianNationalId(id))) {
      setFormError('یکی از کدهای ملی همراهان معتبر نیست.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await publicApi.createBooking({
        villa_id: activeVilla.id,
        package_id: selectedPackageId!,
        checkin_jalali: selectedCheckinJalali,
        nights,
        full_name: fullName.trim(),
        national_id: normalizedNid,
        personnel_code: normalizePersonnelCode(personnelCode),
        mobile: normalizeDigits(mobile),
        province,
        department: department.trim(),
        guests_count: guestsCount,
        companion_names: companionNames.trim(),
        companion_national_ids: companionNationalIds.trim(),
        notes: notes.trim(),
        idempotency_key: idempotencyKey,
      });
      setConfirmedReceipt(res.booking);
      setSelectedCheckinIso(null);
      setSelectedPackageId(null);
      setIdempotencyKey(generateAttemptKey());
      await loadAvailability();
    } catch (err: any) {
      setFormError(err?.message || settings.site_content.booking_error_generic);
    } finally {
      setSubmitting(false);
    }
  }

  function prevMonth() {
    if (calMonth === 1) {
      if (calYear > availableYears[0]) {
        setCalYear((y) => y - 1);
        setCalMonth(12);
      }
    } else {
      setCalMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (calMonth === 12) {
      if (calYear < availableYears[availableYears.length - 1]) {
        setCalYear((y) => y + 1);
        setCalMonth(1);
      }
    } else {
      setCalMonth((m) => m + 1);
    }
  }

  function handleDayClick(cell: { jd: number; iso: string; status: string }) {
    setCalendarFeedback(null);
    const pkg = stayPackages.find((item) => cell.iso >= item.checkin_iso && cell.iso < item.checkout_iso);
    if (!pkg) {
      setSelectedPackageId(null);
      setSelectedCheckinIso(null);
      setCalendarFeedback('برای این تاریخ نوبت اقامت تعریف نشده است.');
      return;
    }
    if ((pkg.confirmed_count ?? 0) > 0) {
      setSelectedPackageId(null);
      setSelectedCheckinIso(null);
      setCalendarFeedback('ظرفیت این نوبت تکمیل شده و امکان ثبت درخواست جدید وجود ندارد.');
      return;
    }
    const check = canBookSpanFrom(pkg.checkin_iso, pkg.nights);
    if (!check.ok) {
      setSelectedPackageId(null);
      setSelectedCheckinIso(null);
      setCalendarFeedback(check.reason || settings.site_content.booking_error_generic);
      return;
    }
    setSelectedPackageId(pkg.id);
    setSelectedCheckinIso(pkg.checkin_iso);
    setNights(pkg.nights);
    setEligibilityState(null);
    setFormError(null);
    setIdempotencyKey(generateAttemptKey());
  }

  if (confirmedReceipt) {
    return (
      <section id="booking-calendar" className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <div className="bg-white border border-[#E6E0D6] rounded-xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E6E0D6] pb-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-7 h-7 text-[#16A34A] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-[#1C1917]">
                  {confirmedReceipt.status === 'confirmed'
                    ? settings.site_content.receipt_title_confirmed
                    : confirmedReceipt.status === 'lottery_pending'
                      ? 'درخواست شما برای قرعه‌کشی ثبت شد'
                      : settings.site_content.receipt_title_pending}
                </h2>
                <p className="text-sm text-[#57534E] mt-1">
                  {settings.site_content.receipt_subtitle}
                </p>
                {confirmedReceipt.status === 'lottery_pending' && (
                  <p className="mt-2 text-sm leading-7 text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-3">
                    درخواست شما ثبت شد. تا زمان بسته‌شدن ثبت‌نام این تاریخ، امکان ثبت درخواست برای همکاران دیگر نیز وجود دارد. پس از آن، اگر فقط شما متقاضی باشید درخواستتان تأیید می‌شود و در صورت تعدد متقاضیان، مدیر قرعه‌کشی می‌کند و نتیجه در بخش پیگیری قابل مشاهده خواهد بود.
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 no-print">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(confirmedReceipt.tracking_code);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1C1917] bg-[#F2EFE9] rounded-lg hover:bg-[#E6E0D6] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedCode ? settings.site_content.receipt_copied_label : settings.site_content.receipt_copy_label}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#287A4B] rounded-lg hover:bg-[#1D6039] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{settings.site_content.receipt_print_label}</span>
              </button>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 text-sm">
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_tracking_code_label}</p>
              <p className="font-code text-lg font-bold text-[#287A4B] mt-1">
                {confirmedReceipt.tracking_code}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_villa_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1">{confirmedReceipt.villa_name}</p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_duration_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1 tabular-nums">
                {fillDurationTemplate(settings.site_content.booking_duration_template, toPersianDigits(confirmedReceipt.nights), toPersianDigits(confirmedReceipt.nights + 1))}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_checkin_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1 tabular-nums">
                {formatJalaliReadable(confirmedReceipt.checkin_jalali, true)} · {settings.site_content.booking_time_prefix}{' '}
                {toPersianDigits(confirmedReceipt.checkin_time)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_checkout_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1 tabular-nums">
                {formatJalaliReadable(confirmedReceipt.checkout_jalali, true)} · {settings.site_content.booking_time_prefix}{' '}
                {toPersianDigits(confirmedReceipt.checkout_time)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_person_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1 tabular-nums">
                {confirmedReceipt.full_name}{' '}
                (
                <span
                  dir="ltr"
                  style={{
                    direction: 'ltr',
                    unicodeBidi: 'isolate',
                    display: 'inline-block',
                    textAlign: 'left',
                  }}
                >
                  {toPersianDigits(confirmedReceipt.national_id_masked)}
                </span>
                )
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_personnel_province_label}</p>
              <p className="font-semibold text-[#1C1917] mt-1">
                {confirmedReceipt.personnel_code} · {confirmedReceipt.province}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs text-[#57534E]">{settings.site_content.receipt_address_label}</p>
              <p className="font-medium text-[#1C1917] mt-1">{confirmedReceipt.villa_address}</p>
            </div>
          </div>

          <div className="mt-8 pt-5 border-t border-[#E6E0D6] flex justify-end no-print">
            <button
              type="button"
              onClick={() => setConfirmedReceipt(null)}
              className="px-4 py-2 text-sm font-medium text-[#287A4B] hover:bg-[#F2EFE9] rounded-lg cursor-pointer"
            >
              {settings.site_content.receipt_close_label}
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      id="booking-calendar"
      className="relative bg-gradient-to-br from-[#F0F6F0] via-[#F8FAF7] to-[#EEF5EF] py-14 lg:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-sm font-medium text-[#287A4B]">
              {settings.site_content.booking_section_kicker}
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-[#1C1917]">
              {settings.site_content.booking_section_title}
            </h2>
            <p className="mt-1.5 text-sm text-[#57534E]">
              {settings.site_content.booking_section_subtitle}{' '}
              <span className="font-semibold text-[#1C1917]">
                ({fillDurationTemplate(settings.site_content.booking_duration_template, toPersianDigits(nights), toPersianDigits(nights + 1))})
              </span>
            </p>
          </div>

          {/* Year & Duration Switchers */}
          <div className="flex flex-wrap items-center gap-3">
            {villas.length > 1 && activeVilla && (
              <select
                value={activeVilla.id}
                onChange={(e) => onSelectVilla(Number(e.target.value))}
                className="px-3 py-2 text-sm bg-white border border-[#E6E0D6] rounded-lg text-[#1C1917]"
              >
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            )}

            {settings.allow_custom_nights && (
              <div className="hidden">
                <span className="text-[#57534E]">{settings.site_content.calendar_duration_label}</span>
                <select
                  value={nights}
                  onChange={(e) => setNights(Number(e.target.value))}
                  className="font-semibold text-[#1C1917] bg-transparent focus:outline-none"
                >
                  {Array.from(
                    { length: settings.max_nights - settings.min_nights + 1 },
                    (_, i) => settings.min_nights + i,
                  ).map((n) => (
                    <option key={n} value={n}>
                      {fillDurationTemplate(settings.site_content.booking_duration_template, toPersianDigits(n), toPersianDigits(n + 1))}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="inline-flex max-w-fit items-center gap-1 rounded-md border border-[#BFD9C4] bg-gradient-to-l from-[#EAF5EC] via-white to-[#F8F5E9] px-1.5 py-0.5 shadow-sm">
              <CalendarIcon className="h-4 w-4 text-[#287A4B]" aria-hidden="true" />
              <label htmlFor="booking-calendar-year" className="text-xs font-extrabold text-[#315D3D]">{settings.site_content.calendar_year_label}</label>
              <span className="relative inline-flex items-center">
                <select
                  id="booking-calendar-year"
                  value={calYear}
                  dir="rtl"
                  aria-label="انتخاب سال شمسی تقویم"
                  title="سال موردنظر را از فهرست انتخاب کنید"
                  onChange={(e) => {
                    const year = Number(e.target.value);
                    if (Number.isInteger(year) && year >= today.jy && year <= 9998) {
                      setCalYear(year);
                      setSelectedCheckinIso(null);
                      setSelectedPackageId(null);
                      setCalendarFeedback(null);
                    }
                  }}
                  className="w-[3.35rem] min-w-[3.35rem] appearance-none rounded border border-[#C7DEC9] bg-white py-0.5 pr-1 pl-4 text-center text-[11px] font-bold tabular-nums text-[#244F35] shadow-inner transition hover:border-[#79AE84] focus:border-[#287A4B] focus:outline-none focus:ring-1 focus:ring-[#287A4B]/15 cursor-pointer"
                >
                  {availableYears.map((year) => (
                    <option key={year} value={year}>{toPersianDigits(year)}</option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute left-1 h-3 w-3 text-[#287A4B]" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>

        {settings.maintenance_mode ? (
          <div className="bg-white border border-[#E6E0D6] rounded-xl p-8 text-center">
            <ShieldAlert className="w-10 h-10 text-[#D97706] mx-auto mb-3" />
            <h3 className="text-lg font-bold text-[#1C1917]">
              {settings.site_content.booking_maintenance_title}
            </h3>
            <p className="text-sm text-[#57534E] mt-2">
              {settings.site_content.booking_maintenance_desc}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Predefined stay packages: colleagues cannot choose arbitrary dates. */}
            <div className="lg:col-span-7 bg-white/95 border border-[#DCE9DE] rounded-2xl p-5 sm:p-6 shadow-[0_16px_45px_rgba(27,74,43,0.08)]">
              <div className="mb-3">
                <h3 className="text-base font-bold text-[#1C1917]">تقویم نوبت‌های اقامت</h3>
                <p className="mt-1 text-xs leading-6 text-[#647067]">نوبت‌های تعریف‌شده توسط مدیریت روی تقویم مشخص هستند. برای انتخاب، روی یکی از روزهای رنگی نوبت کلیک کنید.</p>
                {loadingPackages && <p className="mt-2 text-xs text-[#647067]">در حال دریافت نوبت‌های اقامت...</p>}
                {!loadingPackages && stayPackages.length === 0 && <p className="mt-2 rounded-lg border border-dashed border-[#BFD9C4] bg-[#F8FBF7] p-3 text-xs text-[#647067]">برای این سال هنوز نوبت اقامت فعالی تعریف نشده است.</p>}
              </div>
              <div>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 mb-5">
                {JALALI_MONTH_NAMES.map((mName, idx) => {
                  const mNum = idx + 1;
                  const active = calMonth === mNum;
                  return (
                    <button
                      key={mName}
                      type="button"
                      onClick={() => setCalMonth(mNum)}
                      className={`py-2 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-gradient-to-l from-[#1D6039] to-[#328451] text-white border-[#287A4B] shadow-md shadow-[#287A4B]/15'
                          : 'bg-[#F4F8F3] text-[#53665A] border-[#DCE9DE] hover:text-[#244F35] hover:border-[#B7D4BC]'
                      }`}
                    >
                      {mName}
                    </button>
                  );
                })}
              </div>

              {/* Month Header */}
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E6E0D6]">
                <div className="flex items-center gap-2">
                  <CalendarIcon className="w-4 h-4 text-[#287A4B]" />
                  <h3 className="text-base sm:text-lg font-bold text-[#1C1917] tabular-nums">
                    {JALALI_MONTH_NAMES[calMonth - 1]} {toPersianDigits(calYear)}
                  </h3>
                  {loadingCal && (
                    <span className="text-xs text-[#57534E]">{settings.site_content.calendar_loading_label}</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={prevMonth}
                    aria-label={settings.site_content.booking_calendar_previous_month_aria}
                    className="p-1.5 rounded-lg border border-[#E6E0D6] text-[#1C1917] hover:bg-[#FAF8F5] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={nextMonth}
                    aria-label={settings.site_content.booking_calendar_next_month_aria}
                    className="p-1.5 rounded-lg border border-[#E6E0D6] text-[#1C1917] hover:bg-[#FAF8F5] cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-1.5 mb-2 text-center text-xs font-semibold text-[#57534E]">
                {PERSIAN_WEEKDAYS_SHORT.map((wd) => (
                  <div key={wd} className="py-1.5">
                    {wd}
                  </div>
                ))}
              </div>

              {/* Days Grid: only manager-defined packages are selectable. */}
              <div className="grid grid-cols-7 gap-1.5">
                {monthDays.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} className="h-12 sm:h-14" />;
                  const pkg = stayPackages.find((item) => cell.iso >= item.checkin_iso && cell.iso < item.checkout_iso);
                  const isSelected = Boolean(pkg && pkg.id === selectedPackageId);
                  const isToday = cell.iso === today.iso;
                  const isFull = Boolean(pkg && (pkg.confirmed_count ?? 0) > 0);
                  const blocked = cell.status === 'past' || cell.status === 'beyond' || cell.status === 'blackout' || cell.status === 'occupied';
                  const disabled = !pkg || isFull || blocked;
                  let subLabel = pkg ? (pkg.checkin_iso === cell.iso ? 'ورود' : 'اقامت') : '—';
                  let cellStyle = 'bg-[#FAF8F5]/60 border-[#E6E0D6] text-[#A8A29E] cursor-not-allowed';
                  if (pkg && isFull) { cellStyle = 'border-[#DC2626] text-[#991B1B] cursor-not-allowed'; subLabel = 'تکمیل ظرفیت'; }
                  else if (pkg && blocked) { cellStyle = 'bg-[#FEE2E2] border-[#DC2626] text-[#991B1B] cursor-not-allowed'; subLabel = cell.status === 'blackout' ? settings.site_content.calendar_day_blackout_label : 'اشغال'; }
                  else if (pkg) { cellStyle = 'bg-[#EAF5EC] border-[#8FBC98] text-[#244F35] hover:border-[#287A4B] cursor-pointer'; }
                  const hatch = isFull || cell.status === 'occupied'
                    ? { backgroundImage: 'repeating-linear-gradient(135deg, rgba(185,28,28,.28) 0px, rgba(185,28,28,.28) 4px, rgba(254,226,226,.7) 4px, rgba(254,226,226,.7) 8px)' }
                    : undefined;
                  return (
                    <button key={cell.iso} type="button" disabled={disabled} onClick={() => handleDayClick(cell)} style={hatch}
                      title={pkg ? `${pkg.title} · ${formatJalaliReadable(pkg.checkin_jalali, true)} تا ${formatJalaliReadable(pkg.checkout_jalali, true)}` : undefined}
                      className={`h-12 sm:h-14 rounded-lg border flex flex-col items-center justify-center transition-colors relative ${cellStyle} ${isSelected ? 'ring-2 ring-[#287A4B] ring-offset-1' : ''}`}>
                      <span className="text-sm font-bold tabular-nums leading-none">{toPersianDigits(cell.jd)}</span>
                      <span className="text-[9px] mt-1 leading-none opacity-90">{subLabel}</span>
                      {isToday && <span className="sr-only">{settings.site_content.booking_calendar_today_label}</span>}
                    </button>
                  );
                })}
              </div>

              {/* Explicit Legend (never color-only) */}
              <div className="mt-5 pt-4 border-t border-[#E6E0D6] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#57534E]">
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded bg-[#FAF8F5] border border-[#E6E0D6] inline-block" />
                  <span>{settings.site_content.calendar_legend_available}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded bg-[#287A4B] inline-block" />
                  <span>{settings.site_content.calendar_legend_stay}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded bg-[#C59B27]/30 border border-[#B8860B] inline-block" />
                  <span>{settings.site_content.calendar_legend_checkout}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border border-[#DC2626] inline-block" style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(185,28,28,.35) 0px, rgba(185,28,28,.35) 3px, transparent 3px, transparent 6px)' }} />
                  <span>{settings.site_content.calendar_legend_occupied}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded bg-[#FEF2F2] border border-[#FECACA] inline-block" />
                  <span>{settings.site_content.calendar_legend_blackout}</span>
                </div>
              </div>

              {calendarFeedback && (
                <div className="mt-4 flex items-center gap-2 text-xs sm:text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3.5 py-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{calendarFeedback}</span>
                </div>
              )}

              {selectedCheckinIso && selectedCheckoutIso && (
                <div className="mt-4 bg-[#FAF8F5] border border-[#287A4B]/30 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-[#287A4B] font-semibold">{settings.site_content.calendar_selected_range_title}</p>
                    <p className="text-sm font-bold text-[#1C1917] mt-1 tabular-nums">
                      {settings.site_content.calendar_selected_checkin_prefix} {formatJalaliReadable(selectedCheckinIso)} · {settings.site_content.calendar_selected_checkout_prefix}{' '}
                      {formatJalaliReadable(selectedCheckoutIso)}
                    </p>
                  </div>
                  <p className="text-xs font-semibold text-[#1C1917] bg-white border border-[#E6E0D6] rounded-md px-3 py-1.5 tabular-nums whitespace-nowrap">
                    {fillDurationTemplate(settings.site_content.booking_duration_template, toPersianDigits(nights), toPersianDigits(nights + 1))}
                  </p>
                </div>
              )}
              </div>
            </div>

            {/* Booking Form Column */}
            <form
              onSubmit={handleSubmit}
              className="lg:col-span-5 bg-white/95 border border-[#DCE9DE] rounded-2xl p-5 sm:p-6 space-y-4 shadow-[0_16px_42px_rgba(28,74,42,0.08)]"
            >
              <div className="border-b border-[#E6E0D6] pb-3">
                <h3 className="text-base font-bold text-[#1C1917]">
                  {settings.site_content.booking_form_title}
                </h3>
                <p className="text-xs text-[#57534E] mt-1">
                  {settings.site_content.booking_form_subtitle}
                </p>
                <p className="text-[11px] text-[#287A4B] mt-1.5">{settings.site_content.booking_quota_policy_description}</p>
              </div>

              {/* National ID + Quick Quota Check */}
              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  {settings.site_content.booking_national_id_label} *
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={12}
                    value={nationalId}
                    onChange={(e) => {
                      setNationalId(normalizeDigits(e.target.value));
                      setEligibilityState(null);
                    }}
                    placeholder={settings.site_content.booking_national_id_placeholder}
                    className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleVerifyQuota}
                    disabled={checkingEligibility}
                    className="px-3 py-2 text-xs font-semibold text-[#287A4B] bg-[#FAF8F5] border border-[#287A4B]/40 rounded-lg hover:bg-[#287A4B]/10 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {checkingEligibility ? settings.site_content.booking_verifying_quota_label : settings.site_content.booking_verify_quota_label}
                  </button>
                </div>
                {normalizedNid.length >= 10 && !nidFormatValid && (
                  <p className="mt-1 text-xs text-[#B91C1C]">
                    {'کد ملی باید دقیقاً ۱۰ رقم باشد.'}
                  </p>
                )}
                {eligibilityState && (
                  <p
                    className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                      eligibilityState.eligible ? 'text-[#15803D]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {eligibilityState.eligible ? (
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{eligibilityState.message}</span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    {settings.site_content.booking_personnel_code_label} {(settings.booking_fields.personnel_code_required || settings.enforce_whitelist) ? '*' : `(${settings.site_content.booking_optional_label})`}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={personnelCode}
                    onChange={(e) => setPersonnelCode(normalizeDigits(e.target.value))}
                    placeholder={settings.site_content.booking_personnel_code_placeholder}
                    className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                    required={settings.booking_fields.personnel_code_required || settings.enforce_whitelist}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    {settings.site_content.booking_mobile_label} *
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    maxLength={13}
                    value={mobile}
                    onChange={(e) => setMobile(normalizeDigits(e.target.value))}
                    placeholder={settings.site_content.booking_mobile_placeholder}
                    className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  {settings.site_content.booking_full_name_label} {settings.booking_fields.full_name_required ? '*' : `(${settings.site_content.booking_optional_label})`}
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={settings.site_content.booking_full_name_placeholder}
                  className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                    required={settings.booking_fields.full_name_required}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    {settings.site_content.booking_province_label} {settings.booking_fields.province_required ? '*' : `(${settings.site_content.booking_optional_label})`}
                  </label>
                  <select
                    value={province}
                    required={settings.booking_fields.province_required}
                    onChange={(e) => setProvince(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                  >
                    {!settings.booking_fields.province_required && <option value="">{settings.site_content.booking_no_province_option_label}</option>}
                    {provinces.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    {settings.site_content.booking_guest_count_label} ({fillSiteTemplate(settings.site_content.booking_max_guests_template, { capacity: toPersianDigits(activeVilla?.capacity ?? 6) })} {settings.site_content.booking_guest_unit}) *
                  </label>
                  <select
                    value={guestsCount}
                    onChange={(e) => setGuestsCount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                  >
                    {Array.from({ length: activeVilla?.capacity ?? 6 }, (_, i) => i + 1).map(
                      (n) => (
                        <option key={n} value={n}>
                          {toPersianDigits(n)} {settings.site_content.booking_guest_unit}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  {settings.site_content.booking_department_label} {settings.booking_fields.department_required ? '*' : `(${settings.site_content.booking_optional_label})`}
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder={settings.site_content.booking_department_placeholder}
                  required={settings.booking_fields.department_required}
                  className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                />
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    اطلاعات همراهان {settings.booking_fields.companion_name_required || settings.booking_fields.companion_national_id_required ? '*' : `(${settings.site_content.booking_optional_label})`}
                  </label>
                  <p className="text-[11px] text-[#647067]">برای هر نفر، نام و نام خانوادگی و کد ملی در یک ردیف وارد می‌شود.</p>
                </div>
                {Array.from({ length: Math.max(0, guestsCount - 1) }, (_, index) => {
                  const names = companionNames.split(/[،,;؛\\n\\r]+/);
                  const ids = companionNationalIds.split(/[،,;؛\\n\\r]+/);
                  return (
                    <div key={index} className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#DCE9DE] bg-[#F8FBF8] p-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#315D3D] mb-1">نام و نام خانوادگی همراه {toPersianDigits(index + 1)} {settings.booking_fields.companion_name_required ? '*' : ''}</label>
                        <input type="text" value={names[index] ?? ''} required={settings.booking_fields.companion_name_required}
                          onChange={(e) => { const next = [...names]; next[index] = e.target.value; setCompanionNames(next.slice(0, guestsCount - 1).join('،')); }}
                          placeholder="نام و نام خانوادگی" className="w-full px-3 py-2 text-sm bg-white border border-[#DCE9DE] rounded-lg focus:outline-none focus:border-[#287A4B]" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#315D3D] mb-1">کد ملی همراه {toPersianDigits(index + 1)} {settings.booking_fields.companion_national_id_required ? '*' : ''}</label>
                        <input type="text" inputMode="numeric" dir="ltr" value={ids[index] ?? ''} required={settings.booking_fields.companion_national_id_required}
                          onChange={(e) => { const next = [...ids]; next[index] = normalizeNationalId(e.target.value); setCompanionNationalIds(next.slice(0, guestsCount - 1).join('،')); }}
                          placeholder="۱۰ رقم" maxLength={10} className="w-full px-3 py-2 text-sm font-code bg-white border border-[#DCE9DE] rounded-lg focus:outline-none focus:border-[#287A4B]" />
                      </div>
                    </div>
                  );
                })}
                {guestsCount <= 1 && <p className="text-xs text-[#647067]">برای این رزرو همراهی انتخاب نشده است.</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  {settings.site_content.booking_notes_label} ({settings.site_content.booking_optional_label})
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={settings.site_content.booking_notes_placeholder}
                  className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#287A4B]"
                />
              </div>

              {formError && (
                <div className="flex items-start gap-2 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !selectedCheckinIso || !selectedPackageId}
                className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#287A4B] rounded-lg hover:bg-[#1D6039] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {submitting
                  ? settings.site_content.booking_submit_loading_label
                  : selectedCheckinIso
                    ? settings.site_content.booking_submit_label
                    : settings.site_content.booking_submit_select_date_hint}
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}
