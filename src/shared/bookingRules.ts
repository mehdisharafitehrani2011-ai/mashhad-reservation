import type { AdminRole, BookingStatus } from './types.ts';

/**
 * Unified Booking Status & Quota Rules (Single Source of Truth)
 *
 * 1. Year calculation rule:
 *    The quota year (`jalali_year`) is ALWAYS determined by the Solar Hijri year
 *    of the check-in date (`checkin_jalali`). Even if a stay crosses Nowruz
 *    (e.g., 1405-12-29 to 1406-01-02), it counts strictly toward 1405.
 *
 * 2. Quota consumption rule:
 *    - Consumes annual quota: `pending`, `lottery_pending`, `confirmed`, `checked_in`, `completed`.
 *    - Does NOT consume quota (frees quota immediately): `cancelled`, `rejected`.
 *
 * 3. Calendar occupancy rule:
 *    - Blocks villa dates for other colleagues: `pending`, `confirmed`, `checked_in`. `lottery_pending` applications do not occupy a villa until the date is finalized.
 *    - Does NOT block future dates: `cancelled`, `rejected`, `completed`.
 */

export const QUOTA_CONSUMING_STATUSES: readonly BookingStatus[] = [
  'pending',
  'lottery_pending',
  'confirmed',
  'checked_in',
  'completed',
] as const;

export const CALENDAR_BLOCKING_STATUSES: readonly BookingStatus[] = [
  'pending',
  'confirmed',
  'checked_in',
] as const;

export const ALL_BOOKING_STATUSES: readonly BookingStatus[] = [
  'pending',
  'lottery_pending',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'rejected',
] as const;

export const YEAR_QUOTA_POLICY_DESCRIPTION =
  'سال سهمیه در تمامی بخش‌های سامانه بر اساس سال شمسی تاریخ ورود محاسبه می‌شود و رزروهای لغوشده یا ردشده بلافاصله سهمیه را آزاد می‌کنند.';

export function isQuotaConsumingStatus(status: string): boolean {
  return (QUOTA_CONSUMING_STATUSES as readonly string[]).includes(status);
}

export function isCalendarBlockingStatus(status: string): boolean {
  return (CALENDAR_BLOCKING_STATUSES as readonly string[]).includes(status);
}

export const BOOKING_STATUS_META: Record<
  BookingStatus,
  { label: string; colorClass: string; badgeClass: string; consumesQuota: boolean }
> = {
  pending: {
    label: 'در انتظار تایید',
    colorClass: 'text-[#B45309]',
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    consumesQuota: true,
  },
  lottery_pending: {
    label: 'در انتظار قرعه‌کشی',
    colorClass: 'text-[#B45309]',
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    consumesQuota: true,
  },
  confirmed: {
    label: 'تایید شده',
    colorClass: 'text-[#15803D]',
    badgeClass: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
    consumesQuota: true,
  },
  checked_in: {
    label: 'ورود انجام‌شده (مقیم)',
    colorClass: 'text-[#0E6B74]',
    badgeClass: 'bg-[#F0FDFA] text-[#0E6B74] border-[#99F6E4]',
    consumesQuota: true,
  },
  completed: {
    label: 'اقامت تکمیل‌شده',
    colorClass: 'text-[#57534E]',
    badgeClass: 'bg-[#F5F5F4] text-[#57534E] border-[#E7E5E4]',
    consumesQuota: true,
  },
  cancelled: {
    label: 'لغو شده (سهمیه آزاد)',
    colorClass: 'text-[#B91C1C]',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    consumesQuota: false,
  },
  rejected: {
    label: 'رد شده (سهمیه آزاد)',
    colorClass: 'text-[#9F1239]',
    badgeClass: 'bg-[#FFF1F2] text-[#9F1239] border-[#FECDD3]',
    consumesQuota: false,
  },
};

export const ADMIN_ROLE_META: Record<
  AdminRole,
  { label: string; description: string }
> = {
  super_admin: {
    label: 'مدیر کل سامانه',
    description: 'دسترسی کامل به کاربران، نقش‌ها، پشتیبان/بازیابی، تنظیمات و عملیات رزرو',
  },
  manager: {
    label: 'مدیر اجرایی',
    description: 'مدیریت رزروها، استثناها، ویلاها، تقویم، محتوا، همکاران و گزارش‌ها',
  },
  operator: {
    label: 'اپراتور پذیرش',
    description: 'تایید/رد/لغو رزروها، ثبت ورود و خروج، مشاهده همکاران و خروجی اکسل',
  },
  auditor: {
    label: 'ناظر و بازرس',
    description: 'دسترسی فقط‌خواندنی به آمار، فهرست رزروها، گزارش‌های اکسل و لاگ امنیت',
  },
};

/**
 * Validates relative or http(s) asset URLs safely for client rendering.
 * Blocks javascript:, vbscript:, and data: URIs.
 */
// Keep asset URL normalization compatible with both Vite and Node test runtimes.
export function sanitizeClientAssetUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const baseUrl = typeof import.meta.env === 'undefined' ? '/' : import.meta.env.BASE_URL;
    const base = baseUrl.replace(/\/$/, '');
    if (!base || base === '/' || trimmed === base || trimmed.startsWith(`${base}/`)) return trimmed;
    return `${base}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}
