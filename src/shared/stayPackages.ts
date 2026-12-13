import {
  diffDaysIso,
  formatJalaliString,
  jalaliToIso,
  parseJalaliString,
} from './jalali.ts';

export interface ValidatedStayPackageRange {
  jalali_year: number;
  checkin_jalali: string;
  checkout_jalali: string;
  checkin_iso: string;
  checkout_iso: string;
  nights: number;
}

/** Validates a manager-defined stay period using a half-open [check-in, check-out) range. */
export function buildStayPackageRange(
  checkinInput: string,
  checkoutInput: string,
): ValidatedStayPackageRange | null {
  const start = parseJalaliString(checkinInput);
  const end = parseJalaliString(checkoutInput);
  if (!start || !end) return null;

  const checkin_iso = jalaliToIso(start.jy, start.jm, start.jd);
  const checkout_iso = jalaliToIso(end.jy, end.jm, end.jd);
  const nights = diffDaysIso(checkin_iso, checkout_iso);
  if (!Number.isInteger(nights) || nights < 1 || nights > 30) return null;

  return {
    jalali_year: start.jy,
    checkin_jalali: formatJalaliString(start.jy, start.jm, start.jd),
    checkout_jalali: formatJalaliString(end.jy, end.jm, end.jd),
    checkin_iso,
    checkout_iso,
    nights,
  };
}

/** Adjacent stays are allowed; only a true night overlap is rejected. */
export function stayPackageRangesOverlap(
  first: { checkin_iso: string; checkout_iso: string },
  second: { checkin_iso: string; checkout_iso: string },
): boolean {
  return first.checkin_iso < second.checkout_iso && first.checkout_iso > second.checkin_iso;
}
