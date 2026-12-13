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

export function isValidIranianNationalId(raw: string): boolean {
  const code = normalizeNationalId(raw);
  if (!/^\d{10}$/.test(code)) return false;
  if (/^(\d)\1{9}$/.test(code)) return false;

  const check = Number(code[9]);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(code[i]) * (10 - i);
  }
  const remainder = sum % 11;
  return remainder < 2 ? check === remainder : check === 11 - remainder;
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
