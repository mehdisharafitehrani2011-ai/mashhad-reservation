export const IRAN_PROVINCES = [
  'آذربایجان شرقی',
  'آذربایجان غربی',
  'اردبیل',
  'اصفهان',
  'البرز',
  'ایلام',
  'بوشهر',
  'تهران',
  'چهارمحال و بختیاری',
  'خراسان جنوبی',
  'خراسان رضوی',
  'خراسان شمالی',
  'خوزستان',
  'زنجان',
  'سمنان',
  'سیستان و بلوچستان',
  'فارس',
  'قزوین',
  'قم',
  'کردستان',
  'کرمان',
  'کرمانشاه',
  'کهگیلویه و بویراحمد',
  'گلستان',
  'گیلان',
  'لرستان',
  'مازندران',
  'مرکزی',
  'هرمزگان',
  'همدان',
  'یزد',
] as const;

export function normalizeDigits(input: string): string {
  if (!input) return '';
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 1632))
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248))
    .trim();
}

export function normalizeNationalId(input: string): string {
  return normalizeDigits(input).replace(/[\s\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069\-_]/g, '');
}

// National ID validation is intentionally format-only. The check digit is not
// evaluated; duplicate prevention is handled separately by booking/employee rules.
export function isValidIranianNationalId(raw: string): boolean {
  return /^\d{10}$/.test(normalizeNationalId(raw));
}

export function hasDuplicateNationalIds(rawIds: string[], primaryId = ''): boolean {
  const ids = rawIds.map(normalizeNationalId).filter(Boolean);
  const primary = normalizeNationalId(primaryId);
  return new Set(ids).size !== ids.length || (!!primary && ids.includes(primary));
}

export function normalizeMobile(raw: string): string {
  let digits = normalizeDigits(raw).replace(/[\s\-()+]/g, '');
  if (digits.startsWith('0098')) {
    digits = '0' + digits.slice(4);
  } else if (digits.startsWith('98') && digits.length === 12) {
    digits = '0' + digits.slice(2);
  } else if (digits.startsWith('9') && digits.length === 10) {
    digits = '0' + digits;
  }
  return digits;
}

export function isValidIranianMobile(raw: string): boolean {
  const m = normalizeMobile(raw);
  return /^09\d{9}$/.test(m);
}

export function normalizePersonnelCode(raw: string): string {
  return normalizeDigits(raw).replace(/[\s\-_]/g, '').toUpperCase();
}

export function maskNationalId(code: string): string {
  if (!code || code.length < 6) return '***';
  return `${code.slice(0, 3)}****${code.slice(-3)}`;
}

export function maskMobile(mobile: string): string {
  if (!mobile || mobile.length < 7) return '***';
  return `${mobile.slice(0, 4)}***${mobile.slice(-4)}`;
}
