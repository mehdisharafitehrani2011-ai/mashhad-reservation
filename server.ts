import crypto from 'node:crypto';
import { pickRandomApplicant } from './src/shared/lottery.ts';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_SETTINGS,
  UPLOADS_DIR,
  db,
  getSettings,
  initDatabase,
  mapVillaRow,
  updateSettings,
  writeAuditLog,
} from './server/db.ts';
import { DEFAULT_SITE_CONTENT } from './src/shared/siteContentDefaults.ts';
import {
  authenticateAdminLogin,
  canAssignAdminRole,
  canDelegateAdminPermissions,
  claimInitialAdminPassword,
  createRateLimiter,
  getClientIp,
  getEnvPasscode,
  hashPasswordWithSalt,
  isAdminConfigured,
  issueAdminToken,
  requireAdmin,
  requirePermission,
  requireAnyPermission,
  resolveAdminPermissions,
  requireRoles,
  updateUserPasswordInDb,
  verifyPasswordScrypt,
} from './server/auth.ts';
import {
  ALL_BOOKING_STATUSES,
  CALENDAR_BLOCKING_STATUSES,
  QUOTA_CONSUMING_STATUSES,
  isQuotaConsumingStatus,
} from './src/shared/bookingRules.ts';
import {
  JALALI_MONTH_NAMES,
  addDaysIso,
  diffDaysIso,
  formatJalaliString,
  getTodayTehranJalali,
  isoToJalali,
  jalaliToIso,
  parseJalaliString,
  toPersianDigits,
} from './src/shared/jalali.ts';
import {
  IRAN_PROVINCES,
  hasDuplicateNationalIds,
  isValidIranianMobile,
  isValidIranianNationalId,
  maskMobile,
  maskNationalId,
  normalizeDigits,
  normalizeMobile,
  normalizeNationalId,
  normalizePersonnelCode,
} from './src/shared/validation.ts';
import { buildStayPackageRange, stayPackageRangesOverlap } from './src/shared/stayPackages.ts';
import type {
  AdminBookingRecord,
  AdminRole,
  AdminStats,
  BookingPublicReceipt,
  BookingStatus,
  ExceptionType,
  SiteContent,
  SystemSettings,
} from './src/shared/types.ts';

dotenv.config();
initDatabase();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Security headers suitable for iframe hosting
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d', index: false }));

function isSafeAssetUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function detectImageExtension(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

const bookingLimiter = createRateLimiter('booking', 12, 10 * 60 * 1000);
const lookupLimiter = createRateLimiter('lookup', 25, 10 * 60 * 1000);
const loginLimiter = createRateLimiter('admin-login', 10, 10 * 60 * 1000);

function generateTrackingCode(jalaliYear: number): string {
  const rand = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `RSV-${jalaliYear}-${rand}`;
}

function toPublicReceipt(
  row: Record<string, any>,
  villa: Record<string, any>,
  settings: SystemSettings,
): BookingPublicReceipt {
  return {
    tracking_code: String(row.tracking_code),
    package_id: row.package_id == null ? null : Number(row.package_id),
    villa_id: Number(row.villa_id),
    villa_name: String(villa.name),
    villa_address: String(villa.address ?? ''),
    distance_to_haram: String(villa.distance_to_haram ?? ''),
    jalali_year: Number(row.jalali_year),
    checkin_jalali: String(row.checkin_jalali),
    checkout_jalali: String(row.checkout_jalali),
    checkin_iso: String(row.checkin_iso),
    checkout_iso: String(row.checkout_iso),
    nights: Number(row.nights),
    full_name: String(row.full_name),
    national_id_masked: maskNationalId(String(row.national_id)),
    personnel_code: String(row.personnel_code),
    mobile_masked: maskMobile(String(row.mobile)),
    province: String(row.province),
    department: String(row.department ?? ''),
    guests_count: Number(row.guests_count),
    companion_names: String(row.companion_names ?? ''),
    companion_national_ids_masked: String(row.companion_national_ids ?? '').split(',').filter(Boolean).map((id: string) => maskNationalId(id)).join('، '),
    notes: String(row.notes ?? ''),
    status: row.status as BookingStatus,
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    checkin_time: toPersianDigits(settings.checkin_time),
    checkout_time: toPersianDigits(settings.checkout_time),
    created_at: String(row.created_at),
  };
}

const QUOTA_STATUS_SQL = QUOTA_CONSUMING_STATUSES.map((s) => `'${s}'`).join(', ');
const BLOCKING_STATUS_SQL = CALENDAR_BLOCKING_STATUSES.map((s) => `'${s}'`).join(', ');

function getActiveExceptionsForColleague(nationalId: string, jalaliYear: number) {
  const rows = db
    .prepare(
      `SELECT * FROM quota_exceptions
       WHERE national_id = ? AND jalali_year = ? AND is_active = 1
       ORDER BY id DESC`,
    )
    .all(nationalId, jalaliYear) as Array<Record<string, any>>;

  let extraDelta = 0;
  let hasUnblock = false;
  let hasWhitelistBypass = false;

  for (const r of rows) {
    if (r.exception_type === 'extra_quota') {
      extraDelta += Math.max(0, Number(r.delta_quota || 0));
    } else if (r.exception_type === 'unblock') {
      hasUnblock = true;
    } else if (r.exception_type === 'whitelist_bypass') {
      hasWhitelistBypass = true;
    }
  }
  return { rows, extraDelta, hasUnblock, hasWhitelistBypass };
}

function getAllowedQuotaForColleague(
  settings: SystemSettings,
  employeeRow: Record<string, any> | undefined,
  nationalId: string,
  jalaliYear: number,
) {
  const ex = getActiveExceptionsForColleague(nationalId, jalaliYear);
  const base = settings.max_bookings_per_year;
  const empExtra = employeeRow ? Number(employeeRow.extra_quota || 0) : 0;
  return {
    allowedQuota: Math.max(0, base + empExtra + ex.extraDelta),
    hasUnblock: ex.hasUnblock,
    hasWhitelistBypass: ex.hasWhitelistBypass,
  };
}

function hasDateConflict(params: {
  villaId: number;
  checkinIso: string;
  checkoutIso: string;
  allowSameDayTurnover: boolean;
  excludeBookingId?: number;
}): { conflictType: 'booking' | 'blackout' | null; reason?: string } {
  const { villaId, checkinIso, checkoutIso, allowSameDayTurnover, excludeBookingId } = params;

  const bookingOverlapSql = allowSameDayTurnover
    ? `SELECT id FROM bookings
       WHERE villa_id = ?
         AND status IN (${BLOCKING_STATUS_SQL}, 'lottery_pending')
         AND id != ?
         AND NOT (status = 'lottery_pending' AND checkin_iso = ?)
         AND checkin_iso < ?
         AND checkout_iso > ?
       LIMIT 1`
    : `SELECT id FROM bookings
       WHERE villa_id = ?
         AND status IN (${BLOCKING_STATUS_SQL}, 'lottery_pending')
         AND id != ?
         AND NOT (status = 'lottery_pending' AND checkin_iso = ?)
         AND checkin_iso <= ?
         AND checkout_iso >= ?
       LIMIT 1`;

  const existingBooking = db
    .prepare(bookingOverlapSql)
    .get(villaId, excludeBookingId ?? -1, checkinIso, checkoutIso, checkinIso);

  if (existingBooking) {
    return { conflictType: 'booking', reason: 'در بازه انتخابی، اقامتگاه قبلاً رزرو شده است.' };
  }

  // Blackout dates always block every night overlapping [start_iso, end_iso]
  const blackoutOverlap = db
    .prepare(
      `SELECT reason FROM blackout_dates
       WHERE (villa_id IS NULL OR villa_id = ?)
         AND start_iso < ?
         AND end_iso > ?
       LIMIT 1`,
    )
    .get(villaId, checkoutIso, checkinIso) as { reason: string } | undefined;

  if (blackoutOverlap) {
    return {
      conflictType: 'blackout',
      reason: blackoutOverlap.reason
        ? `این تاریخ توسط مدیریت مسدود شده است: ${blackoutOverlap.reason}`
        : 'این تاریخ توسط مدیریت مسدود شده است.',
    };
  }

  return { conflictType: null };
}

// ---------- PUBLIC ENDPOINTS ----------

app.get('/api/bootstrap', (_req, res) => {
  const settings = getSettings();
  const villasRows = db
    .prepare(`SELECT * FROM villas WHERE is_active = 1 ORDER BY id ASC`)
    .all();
  const today = getTodayTehranJalali();

  res.json({
    villas: villasRows.map(mapVillaRow),
    settings,
    today,
    provinces: IRAN_PROVINCES,
  });
});

app.get('/api/stay-packages', (req, res) => {
  const year = Number(req.query.year || getTodayTehranJalali().jy);
  if (!Number.isInteger(year) || year < 1380 || year > 9998) {
    res.status(400).json({ error: 'سال شمسی نامعتبر است.' });
    return;
  }
  const settings = getSettings();
  const today = getTodayTehranJalali();
  const earliest = addDaysIso(today.iso, settings.min_advance_days);
  const latest = addDaysIso(today.iso, settings.booking_horizon_days);
  const packages = db.prepare(
    `SELECT p.id, p.jalali_year, p.title, p.checkin_jalali, p.checkout_jalali, p.checkin_iso, p.checkout_iso, p.nights,
       (SELECT COUNT(*) FROM bookings b WHERE b.package_id = p.id AND b.status IN ('confirmed', 'checked_in', 'completed')) AS confirmed_count
     FROM stay_packages p
     WHERE p.jalali_year = ? AND p.status = 'open' AND p.checkin_iso >= ? AND p.checkin_iso <= ?
     ORDER BY p.checkin_iso ASC, p.id ASC`,
  ).all(year, earliest, latest);
  res.json({ packages });
});

app.get('/api/availability', (req, res) => {
  const villaId = Number(req.query.villaId || 1);
  const today = getTodayTehranJalali();
  const year = Number(req.query.year || today.jy);

  if (!Number.isInteger(villaId) || villaId <= 0 || !Number.isInteger(year) || year < 1400 || year > 9998) {
    res.status(400).json({ error: 'پارامترهای استعلام تقویم نامعتبر است.' });
    return;
  }

  const yearStartIso = jalaliToIso(year, 1, 1);
  // Cover cross-year buffer for late Esfand / early Farvardin
  const rangeStart = addDaysIso(yearStartIso, -10);
  const rangeEnd = jalaliToIso(year + 1, 1, 15);

  const occupied = db
    .prepare(
      `SELECT checkin_iso, checkout_iso, checkin_jalali, checkout_jalali, status
       FROM bookings
       WHERE villa_id = ?
         AND status IN (${BLOCKING_STATUS_SQL})
         AND checkout_iso >= ?
         AND checkin_iso <= ?
       ORDER BY checkin_iso ASC`,
    )
    .all(villaId, rangeStart, rangeEnd);

  const blackouts = db
    .prepare(
      `SELECT id, villa_id, start_iso, end_iso, start_jalali, end_jalali, reason, created_at
       FROM blackout_dates
       WHERE (villa_id IS NULL OR villa_id = ?)
         AND end_iso >= ?
         AND start_iso <= ?
       ORDER BY start_iso ASC`,
    )
    .all(villaId, rangeStart, rangeEnd);

  res.json({ villaId, year, occupied, blackouts });
});

app.post('/api/bookings/check-eligibility', lookupLimiter, (req, res) => {
  const settings = getSettings();
  const nationalId = normalizeNationalId(String(req.body?.national_id ?? ''));
  const personnelCode = normalizePersonnelCode(String(req.body?.personnel_code ?? ''));
  const year = Number(req.body?.jalali_year || getTodayTehranJalali().jy);

  if (!isValidIranianNationalId(nationalId)) {
    res.status(400).json({ eligible: false, error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
    return;
  }

  const emp = db
    .prepare(`SELECT * FROM employees WHERE national_id = ?`)
    .get(nationalId) as Record<string, any> | undefined;

  const { allowedQuota, hasUnblock, hasWhitelistBypass } = getAllowedQuotaForColleague(
    settings,
    emp,
    nationalId,
    year,
  );

  if (emp && Boolean(emp.is_blocked) && !hasUnblock) {
    res.json({
      eligible: false,
      reason: emp.block_reason || 'امکان ثبت رزرو برای این کد ملی با دستور مدیریت مسدود شده است.',
    });
    return;
  }

  if (settings.enforce_whitelist && !hasWhitelistBypass) {
    if (!emp) {
      res.json({
        eligible: false,
        reason: 'کد ملی شما در فهرست همکاران مجاز سامانه ثبت نشده است.',
      });
      return;
    }
    if (personnelCode && emp.personnel_code !== personnelCode) {
      res.json({
        eligible: false,
        reason: 'کد پرسنلی با کد ملی ثبت‌شده در سامانه پرسنلی مطابقت ندارد.',
      });
      return;
    }
  }

  const existingByNid = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM bookings
       WHERE jalali_year = ? AND national_id = ? AND status IN (${QUOTA_STATUS_SQL})`,
    )
    .get(year, nationalId) as { cnt: number };

  if (existingByNid.cnt >= allowedQuota) {
    res.json({
      eligible: false,
      used: existingByNid.cnt,
      allowed: allowedQuota,
      reason: `سهمیه رزرو سال ${toPersianDigits(year)} برای این کد ملی قبلاً استفاده شده است.`,
    });
    return;
  }

  if (personnelCode && settings.quota_scope === 'national_id_and_personnel') {
    const existingByPcode = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM bookings
         WHERE jalali_year = ? AND personnel_code = ? AND status IN (${QUOTA_STATUS_SQL})`,
      )
      .get(year, personnelCode) as { cnt: number };

    if (existingByPcode.cnt >= allowedQuota) {
      res.json({
        eligible: false,
        used: existingByPcode.cnt,
        allowed: allowedQuota,
        reason: `سهمیه سال ${toPersianDigits(year)} برای این کد پرسنلی قبلاً استفاده شده است.`,
      });
      return;
    }
  }

  res.json({
    eligible: true,
    used: existingByNid.cnt,
    allowed: allowedQuota,
    prefill: emp
      ? {
          full_name: String(emp.full_name),
          province: String(emp.province),
          department: String(emp.department),
        }
      : null,
  });
});

app.post('/api/bookings', bookingLimiter, (req, res) => {
  const settings = getSettings();
  const ip = getClientIp(req);

  if (settings.maintenance_mode) {
    res.status(503).json({
      error: 'سامانه رزرواسیون موقتاً در حال به‌روزرسانی است. لطفاً ساعاتی دیگر مراجعه فرمایید.',
    });
    return;
  }

  const body = req.body ?? {};
  const earlyIdempotencyKey = String(body.idempotency_key ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const earlyNationalId = normalizeNationalId(String(body.national_id ?? ''));
  if (earlyIdempotencyKey.length >= 8) {
    const priorRequest = db
      .prepare(`SELECT * FROM bookings WHERE idempotency_key = ?`)
      .get(earlyIdempotencyKey) as Record<string, any> | undefined;
    if (priorRequest) {
      if (String(priorRequest.national_id) !== earlyNationalId) {
        res.status(409).json({ error: 'کلید ثبت تکراری قبلاً برای درخواست دیگری استفاده شده است.' });
        return;
      }
      const priorVilla = db
        .prepare(`SELECT * FROM villas WHERE id = ?`)
        .get(Number(priorRequest.villa_id)) as Record<string, any>;
      res.status(200).json({
        booking: toPublicReceipt(priorRequest, priorVilla, settings),
        idempotent: true,
      });
      return;
    }
  }

  const villaId = Number(body.villa_id);
  const packageId = Number(body.package_id);
  const stayPackage = Number.isInteger(packageId) && packageId > 0
    ? db.prepare(`SELECT * FROM stay_packages WHERE id = ? AND status = 'open'`).get(packageId) as Record<string, any> | undefined
    : undefined;
  if (!stayPackage) {
    res.status(400).json({ error: 'لطفاً یکی از بسته‌های اقامتی فعال را انتخاب کنید.' });
    return;
  }
  const checkinJalaliInput = String(stayPackage.checkin_jalali);
  const requestedNights = Number(stayPackage.nights);
  const fullName = String(body.full_name ?? '').trim();
  const nationalId = normalizeNationalId(String(body.national_id ?? ''));
  const personnelCode = normalizePersonnelCode(String(body.personnel_code ?? ''));
  const mobile = normalizeMobile(String(body.mobile ?? ''));
  const province = String(body.province ?? '').trim();
  const department = String(body.department ?? '').trim();
  const guestsCount = Number(body.guests_count ?? 1);
  const companionNames = String(body.companion_names ?? '').trim().slice(0, 400);
  const companionNationalIds = String(body.companion_national_ids ?? '')
    .split(/[،,;؛\n\r]+/)
    .map((value) => normalizeNationalId(value))
    .filter(Boolean);
  const companionNameList = companionNames.split(/[،,;؛\n\r]+/).map((value) => value.trim()).filter(Boolean);
  const notes = String(body.notes ?? '').trim().slice(0, 400);
  const rawIdemKey = String(body.idempotency_key ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const idempotencyKey = rawIdemKey.length >= 8 ? rawIdemKey : null;

  // 1. Validate inputs
  if (!Number.isInteger(villaId) || villaId <= 0) {
    res.status(400).json({ error: 'اقامتگاه انتخاب‌شده معتبر نیست.' });
    return;
  }

  const parsedCheckin = parseJalaliString(checkinJalaliInput);
  if (!parsedCheckin) {
    res.status(400).json({ error: 'تاریخ ورود انتخاب‌شده معتبر نیست.' });
    return;
  }

  const effectiveNights = requestedNights;

  if (
    !Number.isInteger(effectiveNights) ||
    effectiveNights < 1 ||
    effectiveNights > 30 ||
    addDaysIso(jalaliToIso(parsedCheckin.jy, parsedCheckin.jm, parsedCheckin.jd), effectiveNights) !== String(stayPackage.checkout_iso)
  ) {
    res.status(400).json({ error: 'مدت اقامت بسته انتخاب‌شده معتبر نیست.' });
    return;
  }

  if (
    (settings.booking_fields.full_name_required && fullName.length < 3) ||
    (fullName.length > 0 && fullName.length < 3) ||
    fullName.length > 80
  ) {
    res.status(400).json({ error: 'نام و نام خانوادگی باید حداقل ۳ و حداکثر ۸۰ نویسه باشد.' });
    return;
  }

  const expectedCompanions = Math.max(0, guestsCount - 1);
  if (settings.booking_fields.companion_name_required && companionNameList.length !== expectedCompanions) {
    res.status(400).json({ error: `نام و نام خانوادگی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.` });
    return;
  }
  if (settings.booking_fields.companion_national_id_required && companionNationalIds.length !== expectedCompanions) {
    res.status(400).json({ error: `کد ملی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.` });
    return;
  }
  if (companionNationalIds.length > 0 && companionNationalIds.length !== expectedCompanions) {
    res.status(400).json({ error: 'برای هر همراه دقیقاً یک کد ملی وارد کنید یا همه کدهای ملی را خالی بگذارید.' });
    return;
  }
  if (companionNameList.length > 0 && companionNameList.length !== expectedCompanions) {
    res.status(400).json({ error: 'تعداد نام همراهان باید با تعداد همراهان انتخاب‌شده مطابقت داشته باشد.' });
    return;
  }
  if (hasDuplicateNationalIds(companionNationalIds, nationalId)) {
    res.status(400).json({ error: 'کد ملی همراهان تکراری است یا با کد ملی متقاضی یکسان است.' });
    return;
  }
  if (companionNationalIds.some((id) => !isValidIranianNationalId(id))) {
    res.status(400).json({ error: 'یکی از کدهای ملی همراهان معتبر نیست.' });
    return;
  }

  if (!isValidIranianNationalId(nationalId)) {
    writeAuditLog({
      event_type: 'INVALID_NATIONAL_ID_ATTEMPT',
      actor_type: 'colleague',
      actor_ref: personnelCode || fullName,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: 'تلاش با کد ملی نامعتبر رد شد.',
    });
    res.status(400).json({ error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
    return;
  }

  if (
    ((settings.booking_fields.personnel_code_required || settings.enforce_whitelist) && personnelCode.length < 2) ||
    (personnelCode.length > 0 && personnelCode.length < 2) ||
    personnelCode.length > 30
  ) {
    res.status(400).json({ error: 'کد پرسنلی باید حداقل ۲ و حداکثر ۳۰ نویسه باشد.' });
    return;
  }

  if (!isValidIranianMobile(mobile)) {
    res.status(400).json({ error: 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.' });
    return;
  }

  if ((settings.booking_fields.province_required && !province) || province.length > 60) {
    res.status(400).json({ error: 'لطفاً استان محل خدمت را انتخاب نمایید.' });
    return;
  }
  if ((settings.booking_fields.department_required && !department) || department.length > 120) {
    res.status(400).json({ error: 'لطفاً واحد / اداره کل را وارد نمایید.' });
    return;
  }

  const checkinIso = jalaliToIso(parsedCheckin.jy, parsedCheckin.jm, parsedCheckin.jd);
  const checkoutIso = addDaysIso(checkinIso, effectiveNights);
  const checkoutJ = isoToJalali(checkoutIso);
  const checkoutJalali = formatJalaliString(checkoutJ.jy, checkoutJ.jm, checkoutJ.jd);
  // Quota year is strictly bound to check-in Jalali year across the entire platform
  const jalaliYear = parsedCheckin.jy;

  const today = getTodayTehranJalali();
  const leadDays = diffDaysIso(today.iso, checkinIso);

  if (leadDays < settings.min_advance_days) {
    res.status(400).json({
      error: `رزرو باید حداقل ${toPersianDigits(settings.min_advance_days)} روز پیش از تاریخ ورود ثبت شود.`,
    });
    return;
  }

  if (leadDays > settings.booking_horizon_days) {
    res.status(400).json({
      error: `تقویم رزرو حداکثر تا ${toPersianDigits(settings.booking_horizon_days)} روز آینده باز است.`,
    });
    return;
  }

  // 2. Atomic Transaction (Anti-Bypass + Race-Condition Proof + Idempotent)
  db.exec('BEGIN IMMEDIATE');
  try {
    if (idempotencyKey) {
      const existingIdem = db
        .prepare(`SELECT * FROM bookings WHERE idempotency_key = ?`)
        .get(idempotencyKey) as Record<string, any> | undefined;
      if (existingIdem) {
        if (String(existingIdem.national_id) !== nationalId) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'کلید ثبت تکراری قبلاً برای درخواست دیگری استفاده شده است.' });
          return;
        }
        const villaExisting = db
          .prepare(`SELECT * FROM villas WHERE id = ?`)
          .get(Number(existingIdem.villa_id)) as Record<string, any>;
        db.exec('ROLLBACK');
        res.status(200).json({
          booking: toPublicReceipt(existingIdem, villaExisting, settings),
          idempotent: true,
        });
        return;
      }
    }

    const currentPackage = db.prepare(`SELECT * FROM stay_packages WHERE id = ? AND status = 'open'`).get(packageId) as Record<string, any> | undefined;
    if (!currentPackage || String(currentPackage.checkin_iso) !== String(stayPackage.checkin_iso) || String(currentPackage.checkout_iso) !== String(stayPackage.checkout_iso)) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'این بسته اقامتی دیگر فعال نیست یا تغییر کرده است؛ فهرست بسته‌ها را تازه‌سازی کنید.' });
      return;
    }

    const villa = db
      .prepare(`SELECT * FROM villas WHERE id = ? AND is_active = 1`)
      .get(villaId) as Record<string, any> | undefined;

    if (!villa) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'اقامتگاه انتخاب‌شده در حال حاضر فعال نیست.' });
      return;
    }

    if (!Number.isInteger(guestsCount) || guestsCount < 1 || guestsCount > Number(villa.capacity)) {
      db.exec('ROLLBACK');
      res.status(400).json({
        error: `تعداد نفرات باید بین ۱ تا ${toPersianDigits(villa.capacity)} نفر باشد.`,
      });
      return;
    }

    // Check employee whitelist / blocklist & year exceptions
    const employeeByNid = db
      .prepare(`SELECT * FROM employees WHERE national_id = ?`)
      .get(nationalId) as Record<string, any> | undefined;

    const { allowedQuota, hasUnblock, hasWhitelistBypass } = getAllowedQuotaForColleague(
      settings,
      employeeByNid,
      nationalId,
      jalaliYear,
    );

    if (employeeByNid && Boolean(employeeByNid.is_blocked) && !hasUnblock) {
      db.exec('ROLLBACK');
      writeAuditLog({
        event_type: 'BLOCKED_USER_ATTEMPT',
        actor_type: 'colleague',
        actor_ref: personnelCode,
        national_id_masked: maskNationalId(nationalId),
        ip_address: ip,
        details: `تلاش رزرو توسط کد ملی مسدودشده (${employeeByNid.block_reason || 'بدون توضیح'})`,
      });
      res.status(403).json({
        error: employeeByNid.block_reason || 'امکان ثبت رزرو برای این کد ملی غیرفعال شده است.',
      });
      return;
    }

    if (settings.enforce_whitelist && !hasWhitelistBypass) {
      if (!employeeByNid) {
        db.exec('ROLLBACK');
        writeAuditLog({
          event_type: 'WHITELIST_REJECTED',
          actor_type: 'colleague',
          actor_ref: personnelCode,
          national_id_masked: maskNationalId(nationalId),
          ip_address: ip,
          details: 'کد ملی در فهرست پرسنلی مجاز نبود.',
        });
        res.status(403).json({
          error: 'کد ملی شما در فهرست همکاران مجاز ثبت نشده است. با مدیریت منابع انسانی تماس بگیرید.',
        });
        return;
      }

      if (String(employeeByNid.personnel_code) !== personnelCode) {
        db.exec('ROLLBACK');
        writeAuditLog({
          event_type: 'WHITELIST_MISMATCH',
          actor_type: 'colleague',
          actor_ref: personnelCode,
          national_id_masked: maskNationalId(nationalId),
          ip_address: ip,
          details: 'عدم تطابق کد ملی و کد پرسنلی در فهرست همکاران.',
        });
        res.status(403).json({
          error: 'کد پرسنلی وارد شده با کد ملی شما در پرونده پرسنلی مطابقت ندارد.',
        });
        return;
      }
    }

    // Anti-bypass check 1: National ID active quota for Jalali Year
    const nidCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM bookings
           WHERE jalali_year = ? AND national_id = ?
             AND status IN (${QUOTA_STATUS_SQL})`,
        )
        .get(jalaliYear, nationalId) as { cnt: number }
    ).cnt;

    if (nidCount >= allowedQuota) {
      db.exec('ROLLBACK');
      writeAuditLog({
        event_type: 'DUPLICATE_NATIONAL_ID_BLOCKED',
        actor_type: 'colleague',
        actor_ref: personnelCode,
        national_id_masked: maskNationalId(nationalId),
        ip_address: ip,
        details: `تلاش برای رزرو تکراری در سال ${jalaliYear} با کد ملی مسدود شد.`,
      });
      res.status(409).json({
        error: `همکار گرامی، سهمیه سال ${toPersianDigits(jalaliYear)} برای این کد ملی (حداکثر ${toPersianDigits(allowedQuota)} نوبت فعال) قبلاً استفاده شده است و امکان رزرو مجدد وجود ندارد.`,
      });
      return;
    }

    // Anti-bypass check 2: Personnel code quota
    if (settings.quota_scope === 'national_id_and_personnel' && personnelCode) {
      const pcodeCount = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM bookings
             WHERE jalali_year = ? AND personnel_code = ?
               AND status IN (${QUOTA_STATUS_SQL})`,
          )
          .get(jalaliYear, personnelCode) as { cnt: number }
      ).cnt;

      if (pcodeCount >= allowedQuota) {
        db.exec('ROLLBACK');
        writeAuditLog({
          event_type: 'DUPLICATE_PERSONNEL_CODE_BLOCKED',
          actor_type: 'colleague',
          actor_ref: personnelCode,
          national_id_masked: maskNationalId(nationalId),
          ip_address: ip,
          details: `تلاش برای دور زدن سهمیه سال ${jalaliYear} با کد پرسنلی تکراری (${personnelCode}) مسدود شد.`,
        });
        res.status(409).json({
          error: `سهمیه سال ${toPersianDigits(jalaliYear)} برای کد پرسنلی ${personnelCode} قبلاً استفاده شده است.`,
        });
        return;
      }
    }

    // Anti-bypass check 3: Strict mobile uniqueness
    if (settings.enforce_strict_mobile_uniqueness) {
      const mobileCount = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM bookings
             WHERE jalali_year = ? AND mobile = ?
               AND status IN (${QUOTA_STATUS_SQL})`,
          )
          .get(jalaliYear, mobile) as { cnt: number }
      ).cnt;

      if (mobileCount >= allowedQuota) {
        db.exec('ROLLBACK');
        writeAuditLog({
          event_type: 'DUPLICATE_MOBILE_BLOCKED',
          actor_type: 'colleague',
          actor_ref: personnelCode,
          national_id_masked: maskNationalId(nationalId),
          ip_address: ip,
          details: `تلاش برای ثبت رزرو مجدد در سال ${jalaliYear} با شماره موبایل تکراری مسدود شد.`,
        });
        res.status(409).json({
          error: `با این شماره همراه در سال ${toPersianDigits(jalaliYear)} قبلاً رزرو فعال ثبت شده است.`,
        });
        return;
      }
    }

    // A confirmed winner closes this check-in date for every villa.
    const dateWinner = db.prepare(`SELECT id FROM bookings WHERE checkin_iso = ? AND status IN ('confirmed', 'checked_in', 'completed') LIMIT 1`).get(checkinIso);
    if (dateWinner) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای این تاریخ برنده قرعه‌کشی مشخص و رزرو نهایی ثبت شده است.' });
      return;
    }

    const duplicateDateApplication = db.prepare(
      `SELECT id FROM bookings WHERE checkin_iso = ? AND national_id = ? AND status IN (${QUOTA_STATUS_SQL}) LIMIT 1`,
    ).get(checkinIso, nationalId);
    if (duplicateDateApplication) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای این تاریخ قبلاً درخواست ثبت کرده‌اید و امکان ثبت درخواست تکراری وجود ندارد.' });
      return;
    }

    // Same-date lottery applicants may coexist; overlapping applications for other dates still conflict.
    const conflict = hasDateConflict({
      villaId,
      checkinIso,
      checkoutIso,
      allowSameDayTurnover: settings.allow_same_day_turnover,
    });

    if (conflict.conflictType) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: conflict.reason });
      return;
    }

    let trackingCode = generateTrackingCode(jalaliYear);
    while (db.prepare(`SELECT id FROM bookings WHERE tracking_code = ?`).get(trackingCode)) {
      trackingCode = generateTrackingCode(jalaliYear);
    }

    const initialStatus: BookingStatus = 'lottery_pending';

    const insertRes = db
      .prepare(
        `INSERT INTO bookings (
          tracking_code, package_id, villa_id, jalali_year,
          checkin_jalali, checkout_jalali, checkin_iso, checkout_iso, nights,
          full_name, national_id, personnel_code, mobile, province, department,
          guests_count, companion_names, companion_national_ids, notes, status, idempotency_key, client_ip
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trackingCode,
        packageId,
        villaId,
        jalaliYear,
        checkinJalaliInput,
        checkoutJalali,
        checkinIso,
        checkoutIso,
        effectiveNights,
        fullName,
        nationalId,
        personnelCode,
        mobile,
        province,
        department,
        guestsCount,
        companionNames,
        companionNationalIds.join(','),
        notes,
        initialStatus,
        idempotencyKey,
        ip,
      );

    const createdRow = db
      .prepare(`SELECT * FROM bookings WHERE id = ?`)
      .get(Number(insertRes.lastInsertRowid)) as Record<string, any>;

    writeAuditLog({
      event_type: 'BOOKING_CREATED',
      actor_type: 'colleague',
      actor_ref: trackingCode,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: `درخواست ${effectiveNights} شب از ${checkinJalaliInput} تا ${checkoutJalali} (${province}) برای قرعه‌کشی ثبت شد.`,
    });

    db.exec('COMMIT');
    res.status(201).json({
      booking: toPublicReceipt(createdRow, villa, settings),
    });
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    console.error('Booking creation error:', err);
    res.status(500).json({ error: 'خطایی در ثبت رزرو رخ داد. لطفاً مجدداً تلاش کنید.' });
  }
});

app.post('/api/bookings/lookup', lookupLimiter, (req, res) => {
  const settings = getSettings();
  const nationalId = normalizeNationalId(String(req.body?.national_id ?? ''));
  const trackingCode = normalizeDigits(String(req.body?.tracking_code ?? '')).trim().toUpperCase();
  const mobile = normalizeMobile(String(req.body?.mobile ?? ''));

  if (!isValidIranianNationalId(nationalId)) {
    res.status(400).json({ error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
    return;
  }

  // Always require the registered mobile as a second factor. A tracking code
  // alone must never expose a booking receipt or personal booking details.
  if (!isValidIranianMobile(mobile)) {
    res.status(400).json({
      error: 'برای حفظ حریم خصوصی، وارد کردن شماره همراه ثبت‌شده هنگام رزرو الزامی است.',
    });
    return;
  }

  let rows: Record<string, any>[] = [];
  if (trackingCode) {
    rows = db
      .prepare(`SELECT * FROM bookings WHERE national_id = ? AND tracking_code = ? AND mobile = ? ORDER BY id DESC`)
      .all(nationalId, trackingCode, mobile);
  } else {
    rows = db
      .prepare(`SELECT * FROM bookings WHERE national_id = ? AND mobile = ? ORDER BY id DESC`)
      .all(nationalId, mobile);
  }

  if (rows.length === 0) {
    res.status(404).json({ error: 'رزروی با این مشخصات یافت نشد.' });
    return;
  }

  const today = getTodayTehranJalali();
  const emp = db
    .prepare(`SELECT * FROM employees WHERE national_id = ?`)
    .get(nationalId) as Record<string, any> | undefined;
  const { allowedQuota } = getAllowedQuotaForColleague(settings, emp, nationalId, today.jy);
  const usedCurrentYear = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM bookings
         WHERE jalali_year = ? AND national_id = ? AND status IN (${QUOTA_STATUS_SQL})`,
      )
      .get(today.jy, nationalId) as { cnt: number }
  ).cnt;

  const results = rows.map((row) => {
    const villa = db.prepare(`SELECT * FROM villas WHERE id = ?`).get(Number(row.villa_id)) as Record<
      string,
      any
    >;
    return toPublicReceipt(row, villa, settings);
  });

  res.json({
    bookings: results,
    quota_summary: {
      jalali_year: today.jy,
      used: usedCurrentYear,
      allowed: allowedQuota,
      remaining: Math.max(0, allowedQuota - usedCurrentYear),
    },
  });
});

app.post('/api/bookings/self-cancel', lookupLimiter, (req, res) => {
  const settings = getSettings();
  const ip = getClientIp(req);
  if (!settings.allow_self_cancel) {
    res.status(403).json({
      error: 'لغو خودکار توسط کاربر غیرفعال است. لطفاً با پشتیبانی تماس بگیرید.',
    });
    return;
  }

  const nationalId = normalizeNationalId(String(req.body?.national_id ?? ''));
  const trackingCode = normalizeDigits(String(req.body?.tracking_code ?? '')).trim().toUpperCase();
  const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
  const reason = String(req.body?.reason ?? 'انصراف توسط همکار').trim().slice(0, 200);

  if (!isValidIranianNationalId(nationalId) || !trackingCode || !isValidIranianMobile(mobile)) {
    res.status(400).json({
      error: 'برای لغو رزرو، وارد کردن کد ملی، کد رهگیری و شماره همراه ثبت‌شده الزامی است.',
    });
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        `SELECT * FROM bookings WHERE tracking_code = ? AND national_id = ? AND mobile = ?`,
      )
      .get(trackingCode, nationalId, mobile) as Record<string, any> | undefined;

    if (!row) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'رزرو منطبق با این اطلاعات یافت نشد.' });
      return;
    }

    if (
      row.status === 'cancelled' ||
      row.status === 'rejected' ||
      row.status === 'completed' ||
      row.status === 'checked_in'
    ) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'این رزرو در وضعیت قابل لغو قرار ندارد.' });
      return;
    }

    const today = getTodayTehranJalali();
    const daysRemaining = diffDaysIso(today.iso, String(row.checkin_iso));
    if (daysRemaining < settings.self_cancel_deadline_days) {
      db.exec('ROLLBACK');
      res.status(400).json({
        error: `امکان لغو آنلاین حداکثر تا ${toPersianDigits(settings.self_cancel_deadline_days)} روز قبل از ورود وجود دارد. با مدیریت تماس بگیرید.`,
      });
      return;
    }

    db.prepare(
      `UPDATE bookings
       SET status = 'cancelled', cancel_reason = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(reason, Number(row.id));

    writeAuditLog({
      event_type: 'BOOKING_SELF_CANCELLED',
      actor_type: 'colleague',
      actor_ref: trackingCode,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: `رزرو توسط همکار لغو شد و سهمیه سالانه آزاد گردید. دلیل: ${reason}`,
    });

    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Self-cancel error:', err);
    res.status(500).json({ error: 'خطا در لغو رزرو.' });
  }
});

// ---------- ADMIN AUTH ENDPOINTS ----------

app.get('/api/admin/auth/status', (_req, res) => {
  res.json({
    configured: isAdminConfigured(),
    envOverride: Boolean(getEnvPasscode()),
  });
});

app.post('/api/admin/auth/bootstrap', loginLimiter, (req, res) => {
  const ip = getClientIp(req);
  if (isAdminConfigured()) {
    res.status(409).json({ error: 'حساب مدیریت قبلاً تنظیم شده است.' });
    return;
  }

  const password = String(req.body?.password ?? '');
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'گذرواژه مدیر باید حداقل ۸ کاراکتر باشد.' });
    return;
  }

  const session = claimInitialAdminPassword(password, ip);
  if (!session) {
    res.status(409).json({ error: 'گذرواژه قبلاً توسط مدیر ثبت شده است.' });
    return;
  }

  res.json(issueAdminToken(session));
});

app.post('/api/admin/auth/login', loginLimiter, (req, res) => {
  const ip = getClientIp(req);
  if (!isAdminConfigured()) {
    res.status(400).json({ error: 'ابتدا گذرواژه اولیه مدیر را تعریف کنید.' });
    return;
  }

  const username = String(req.body?.username ?? 'admin').trim() || 'admin';
  const password = String(req.body?.password ?? '');
  const session = authenticateAdminLogin(username, password);
  if (!session) {
    writeAuditLog({
      event_type: 'ADMIN_LOGIN_FAILED',
      actor_type: 'admin',
      actor_ref: username.slice(0, 40),
      ip_address: ip,
      details: `تلاش ناموفق ورود به پنل مدیریت با نام کاربری «${username.slice(0, 40)}».`,
    });
    res.status(401).json({ error: 'نام کاربری یا گذرواژه وارد شده صحیح نیست.' });
    return;
  }

  writeAuditLog({
    event_type: 'ADMIN_LOGIN_SUCCESS',
    actor_type: 'admin',
    actor_ref: `${session.username} (${session.role})`,
    ip_address: ip,
    details: `ورود موفق «${session.fullName}» به پنل مدیریت.`,
  });

  res.json(issueAdminToken(session));
});

app.get('/api/admin/auth/me', requireAdmin, (req, res) => {
  res.json({ user: req.adminUser });
});

app.post('/api/admin/auth/change-password', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
  const session = req.adminUser!;
  if (session.userId === 0) {
    res.status(400).json({
      error: 'این حساب از طریق متغیر محیطی ADMIN_PASSCODE مدیریت می‌شود و در سرور قابل تغییر نیست.',
    });
    return;
  }

  const currentPassword = String(req.body?.current_password ?? '');
  const newPassword = String(req.body?.new_password ?? '');

  const row = db
    .prepare(`SELECT password_hash, salt FROM admin_users WHERE id = ?`)
    .get(session.userId) as { password_hash: string; salt: string } | undefined;

  if (!row || !verifyPasswordScrypt(currentPassword, row.password_hash, row.salt)) {
    res.status(401).json({ error: 'گذرواژه فعلی صحیح نیست.' });
    return;
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'گذرواژه جدید باید حداقل ۸ کاراکتر باشد.' });
    return;
  }

  updateUserPasswordInDb(session, newPassword, ip);
  res.json({ ok: true });
});

// ---------- ADMIN USERS & RBAC (super_admin) ----------

app.get('/api/admin/users', requireAdmin, requirePermission('users.manage'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT id, username, full_name, role, is_active, is_owner, permissions_json, created_at, updated_at
       FROM admin_users ORDER BY id ASC`,
    )
    .all()
    .map((u: Record<string, any>) => ({
      ...u,
      is_active: Boolean(u.is_active),
      is_owner: Boolean(u.is_owner),
      permissions: resolveAdminPermissions(u.permissions_json, u.role),
    }));
  res.json({ users });
});

app.post('/api/admin/users', requireAdmin, requirePermission('users.manage'), (req, res) => {
  const ip = getClientIp(req);
  const actor = req.adminUser!;
  const username = normalizeDigits(String(req.body?.username ?? '')).trim().toLowerCase();
  const fullName = String(req.body?.full_name ?? '').trim().slice(0, 80);
  const role = String(req.body?.role ?? '') as AdminRole;
  const password = String(req.body?.password ?? '');
  const requestedPermissions: string[] = Array.isArray(req.body?.permissions)
    ? [...new Set<string>((req.body.permissions as unknown[]).filter((p): p is string => typeof p === 'string' && /^[a-z_]+\.(view|create|update|delete|xlsx|data|project|manage|restore)$/.test(p)))].slice(0, 100)
    : [];
  const permissions = Array.isArray(req.body?.permissions)
    ? (requestedPermissions.length ? requestedPermissions : ['__none__'])
    : [];
  const actorHasFullControl = Boolean(actor.isOwner || actor.permissions?.includes('*'));

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    res.status(400).json({
      error: 'نام کاربری باید بین ۳ تا ۳۲ کاراکتر انگلیسی (حروف، اعداد، نقطه یا خط تیره) باشد.',
    });
    return;
  }
  if (fullName.length < 2) {
    res.status(400).json({ error: 'نام و نام خانوادگی کاربر الزامی است.' });
    return;
  }
  if (!['super_admin', 'manager', 'operator', 'auditor'].includes(role)) {
    res.status(400).json({ error: 'نقش کاربری انتخاب‌شده معتبر نیست.' });
    return;
  }
  if (!actorHasFullControl) {
    if (!canAssignAdminRole(actor, role)) {
      res.status(403).json({ error: 'ایجاد حساب مدیر کل فقط توسط مالک سامانه مجاز است.' });
      return;
    }
    if (!Array.isArray(req.body?.permissions)) {
      res.status(403).json({ error: 'برای ایجاد کاربر، باید فقط دسترسی‌هایی را تعیین کنید که خودتان مجاز به واگذاری آن‌ها هستید.' });
      return;
    }
    if (!canDelegateAdminPermissions(actor, requestedPermissions)) {
      res.status(403).json({ error: 'نمی‌توانید دسترسی‌ای را که خودتان ندارید به کاربر دیگری واگذار کنید.' });
      return;
    }
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'گذرواژه کاربر باید حداقل ۸ کاراکتر باشد.' });
    return;
  }

  const { hash, salt } = hashPasswordWithSalt(password);
  try {
    const ins = db
      .prepare(
        `INSERT INTO admin_users (username, full_name, role, password_hash, salt, is_active, permissions_json)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(username, fullName, role, hash, salt, JSON.stringify(permissions));

    writeAuditLog({
      event_type: 'ADMIN_USER_CREATED',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      ip_address: ip,
      details: `کاربر مدیریتی «${username}» با نقش ${role} ایجاد شد.`,
    });

    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'این نام کاربری قبلاً ثبت شده است.' });
  }
});

app.patch('/api/admin/users/:id', requireAdmin, requirePermission('users.manage'), (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
  const actor = req.adminUser!;
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
    return;
  }

  const target = db.prepare(`SELECT * FROM admin_users WHERE id = ?`).get(id) as
    | Record<string, any>
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'کاربر یافت نشد.' });
    return;
  }

  const nextRole = req.body?.role ? (String(req.body.role) as AdminRole) : (target.role as AdminRole);
  const nextActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(target.is_active);
  const nextFullName =
    typeof req.body?.full_name === 'string' && req.body.full_name.trim()
      ? req.body.full_name.trim().slice(0, 80)
      : String(target.full_name);
  let storedPermissions: unknown = [];
  try { storedPermissions = JSON.parse(String(target.permissions_json || '[]')); } catch { storedPermissions = []; }
  const requestedPermissions: string[] = Array.isArray(req.body?.permissions)
    ? [...new Set<string>((req.body.permissions as unknown[]).filter((p): p is string => typeof p === 'string' && /^[a-z_]+\.(view|create|update|delete|xlsx|data|project|manage|restore)$/.test(p)))].slice(0, 100)
    : (Array.isArray(storedPermissions) ? storedPermissions.filter((p): p is string => typeof p === 'string') : []);
  const nextPermissions = Array.isArray(req.body?.permissions)
    ? (requestedPermissions.length ? requestedPermissions : ['__none__'])
    : (Array.isArray(storedPermissions) ? storedPermissions : []);
  const actorHasFullControl = Boolean(actor.isOwner || actor.permissions?.includes('*'));

  if (!['super_admin', 'manager', 'operator', 'auditor'].includes(nextRole)) {
    res.status(400).json({ error: 'نقش کاربری معتبر نیست.' });
    return;
  }

  if (Boolean(target.is_owner) && actor.userId !== id) {
    res.status(403).json({ error: 'حساب مالک سامانه دائمی است و توسط حساب دیگری قابل تغییر نیست.' });
    return;
  }
  if (Boolean(target.is_owner) && (nextRole !== target.role || !nextActive)) {
    res.status(400).json({ error: 'نقش و وضعیت حساب مالک سامانه قابل تغییر نیست.' });
    return;
  }
  if (actor.userId === id && (!nextActive || nextRole !== target.role || Array.isArray(req.body?.permissions))) {
    res.status(400).json({ error: 'نمی‌توانید حساب، نقش یا دسترسی‌های حسابی را که با آن وارد شده‌اید تغییر دهید.' });
    return;
  }
  if (!actorHasFullControl) {
    if (target.role === 'super_admin' || !canAssignAdminRole(actor, nextRole)) {
      res.status(403).json({ error: 'تغییر حساب مدیر کل فقط توسط مالک سامانه مجاز است.' });
      return;
    }
    if (Array.isArray(req.body?.permissions) && !canDelegateAdminPermissions(actor, requestedPermissions)) {
      res.status(403).json({ error: 'نمی‌توانید دسترسی‌ای را که خودتان ندارید به کاربر دیگری واگذار کنید.' });
      return;
    }
  }

  let nextHash = String(target.password_hash);
  let nextSalt = String(target.salt);
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 8 || req.body.password.length > 128) {
      res.status(400).json({ error: 'گذرواژه جدید باید حداقل ۸ کاراکتر باشد.' });
      return;
    }
    const derived = hashPasswordWithSalt(req.body.password);
    nextHash = derived.hash;
    nextSalt = derived.salt;
  }

  db.prepare(
    `UPDATE admin_users
     SET full_name = ?, role = ?, is_active = ?, password_hash = ?, salt = ?, permissions_json = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(nextFullName, nextRole, nextActive ? 1 : 0, nextHash, nextSalt, JSON.stringify(nextPermissions), id);

  writeAuditLog({
    event_type: 'ADMIN_USER_UPDATED',
    actor_type: 'admin',
    actor_ref: `${actor.username} (${actor.role})`,
    ip_address: ip,
    details: `مشخصات کاربر «${target.username}» به‌روزرسانی شد (نقش: ${nextRole}، فعال: ${nextActive ? 'بله' : 'خیر'}).`,
  });

  res.json({ ok: true });
});

// ---------- ADMIN PROTECTED ENDPOINTS ----------

app.get('/api/admin/overview', requireAdmin, requirePermission('overview.view'), (req, res) => {
  const today = getTodayTehranJalali();
  const year = Number(req.query.year || today.jy);
  if (!Number.isInteger(year) || year < 1380 || year > 9998) {
    res.status(400).json({ error: 'سال شمسی نامعتبر است.' });
    return;
  }

  const allYear = db
    .prepare(`SELECT * FROM bookings WHERE jalali_year = ?`)
    .all(year) as Record<string, any>[];

  const activeBookings = allYear.filter((b) => isQuotaConsumingStatus(String(b.status)));
  const confirmed = allYear.filter(
    (b) => b.status === 'confirmed' || b.status === 'checked_in' || b.status === 'completed',
  );
  const pending = allYear.filter((b) => b.status === 'pending');
  const cancelled = allYear.filter((b) => b.status === 'cancelled');
  const rejected = allYear.filter((b) => b.status === 'rejected');

  const occupiedNights = activeBookings.reduce((sum, b) => sum + Number(b.nights), 0);
  const activeVillasCount = Math.max(
    1,
    (db.prepare(`SELECT COUNT(*) AS cnt FROM villas WHERE is_active = 1`).get() as { cnt: number }).cnt,
  );
  const totalCapacityNights = 365 * activeVillasCount;
  const remainingCapacityNights = Math.max(0, totalCapacityNights - occupiedNights);
  const occupancyPct = Math.min(100, Math.round((occupiedNights / totalCapacityNights) * 100));

  const blockedAttempts = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs
         WHERE event_type IN (
           'DUPLICATE_NATIONAL_ID_BLOCKED',
           'DUPLICATE_PERSONNEL_CODE_BLOCKED',
           'DUPLICATE_MOBILE_BLOCKED',
           'BLOCKED_USER_ATTEMPT',
           'INVALID_NATIONAL_ID_ATTEMPT',
           'WHITELIST_REJECTED',
           'WHITELIST_MISMATCH'
         )`,
      )
      .get() as { cnt: number }
  ).cnt;

  const byMonthMap = new Map<number, { count: number; nights: number }>();
  for (let m = 1; m <= 12; m += 1) {
    byMonthMap.set(m, { count: 0, nights: 0 });
  }
  const byProvinceMap = new Map<string, number>();

  for (const b of activeBookings) {
    const parsed = parseJalaliString(String(b.checkin_jalali));
    if (parsed) {
      const entry = byMonthMap.get(parsed.jm)!;
      entry.count += 1;
      entry.nights += Number(b.nights);
    }
    const prov = String(b.province || 'نامشخص');
    byProvinceMap.set(prov, (byProvinceMap.get(prov) ?? 0) + 1);
  }

  const stats: AdminStats = {
    total_bookings: allYear.length,
    confirmed_bookings: confirmed.length,
    pending_bookings: pending.length,
    cancelled_bookings: cancelled.length,
    rejected_bookings: rejected.length,
    occupied_nights_current_year: occupiedNights,
    total_capacity_nights: totalCapacityNights,
    remaining_capacity_nights: remainingCapacityNights,
    active_villas_count: activeVillasCount,
    occupancy_percent_current_year: occupancyPct,
    blocked_attempts_count: blockedAttempts,
    current_jalali_year: year,
    by_month: Array.from(byMonthMap.entries()).map(([m, val]) => ({
      month: m,
      name: JALALI_MONTH_NAMES[m - 1],
      count: val.count,
      nights: val.nights,
    })),
    by_province: Array.from(byProvinceMap.entries())
      .map(([province, count]) => ({ province, count }))
      .sort((a, b) => b.count - a.count),
  };

  res.json(stats);
});

app.get('/api/admin/bookings', requireAdmin, requireAnyPermission('bookings.view', 'bookings.update'), (req, res) => {
  const year = req.query.year ? Number(req.query.year) : null;
  const status = req.query.status ? String(req.query.status) : 'all';
  const villaId = req.query.villaId ? Number(req.query.villaId) : null;
  const province = req.query.province ? String(req.query.province).trim() : '';
  const search = normalizeDigits(String(req.query.search ?? '')).trim().toLowerCase();

  const conditions: string[] = ['1=1'];
  const params: Array<string | number> = [];

  if (year && Number.isInteger(year)) {
    conditions.push('b.jalali_year = ?');
    params.push(year);
  }
  if (status && status !== 'all' && ALL_BOOKING_STATUSES.includes(status as BookingStatus)) {
    conditions.push('b.status = ?');
    params.push(status);
  }
  if (villaId && Number.isInteger(villaId)) {
    conditions.push('b.villa_id = ?');
    params.push(villaId);
  }
  if (province && province !== 'all') {
    conditions.push('b.province = ?');
    params.push(province);
  }
  if (search) {
    conditions.push(`(
      LOWER(b.tracking_code) LIKE ?
      OR LOWER(b.full_name) LIKE ?
      OR b.national_id LIKE ?
      OR LOWER(b.personnel_code) LIKE ?
      OR b.mobile LIKE ?
      OR LOWER(b.province) LIKE ?
    )`);
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like);
  }

  const rows = db
    .prepare(
      `SELECT b.*, v.name AS villa_name
       FROM bookings b
       JOIN villas v ON v.id = b.villa_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY b.checkin_iso DESC, b.id DESC
       LIMIT 5000`,
    )
    .all(...params) as unknown as AdminBookingRecord[];

  res.json({ bookings: rows });
});

app.delete('/api/admin/bookings/:id', requireAdmin, requirePermission('bookings.delete'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه رزرو نامعتبر است.' });
    return;
  }
  const actor = req.adminUser!;
  const ip = getClientIp(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare(`SELECT id, tracking_code, full_name, national_id, status, checkin_jalali, checkout_jalali FROM bookings WHERE id = ?`).get(id) as Record<string, any> | undefined;
    if (!booking) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'رزرو موردنظر پیدا نشد؛ فهرست را تازه‌سازی کنید.' });
      return;
    }
    db.prepare(`DELETE FROM bookings WHERE id = ?`).run(id);
    writeAuditLog({
      event_type: 'ADMIN_BOOKING_DELETED',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      national_id_masked: maskNationalId(String(booking.national_id)),
      ip_address: ip,
      details: `رزرو ${booking.tracking_code} متعلق به ${booking.full_name} با وضعیت ${booking.status} و بازه ${booking.checkin_jalali} تا ${booking.checkout_jalali} به درخواست مدیر حذف شد.`,
    });
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Admin booking delete error:', err);
    res.status(500).json({ error: 'حذف رزرو با خطا مواجه شد؛ هیچ تغییری ثبت نشد.' });
  }
});

app.post('/api/admin/bookings', requireAdmin, requirePermission('bookings.create'), (req, res) => {
  const actor = req.adminUser!;
  const ip = getClientIp(req);
  const settings = getSettings();
  const body = req.body ?? {};
  const villaId = Number(body.villa_id);
  const packageId = Number(body.package_id);
  const stayPackage = Number.isInteger(packageId) && packageId > 0
    ? db.prepare(`SELECT * FROM stay_packages WHERE id = ? AND status = 'open'`).get(packageId) as Record<string, any> | undefined
    : undefined;
  const fullName = String(body.full_name ?? '').trim();
  const nationalId = normalizeNationalId(String(body.national_id ?? ''));
  const personnelCode = normalizePersonnelCode(String(body.personnel_code ?? ''));
  const mobile = normalizeMobile(String(body.mobile ?? ''));
  const province = String(body.province ?? '').trim();
  const department = String(body.department ?? '').trim();
  const guestsCount = Number(body.guests_count ?? 1);
  const companionNames = String(body.companion_names ?? '').trim().slice(0, 400);
  const companionNameList = companionNames.split(/[،,;؛\n\r]+/).map((value) => value.trim()).filter(Boolean);
  const companionNationalIds = String(body.companion_national_ids ?? '').split(/[،,;؛\n\r]+/)
    .map((value) => normalizeNationalId(value)).filter(Boolean);
  const notes = String(body.notes ?? '').trim().slice(0, 400);

  if (!stayPackage) {
    res.status(400).json({ error: 'بسته اقامتی فعال را انتخاب کنید.' });
    return;
  }
  if (!Number.isInteger(villaId) || villaId <= 0) {
    res.status(400).json({ error: 'اقامتگاه انتخاب‌شده معتبر نیست.' });
    return;
  }
  if (fullName.length < 3 || fullName.length > 80) {
    res.status(400).json({ error: 'نام و نام خانوادگی باید بین ۳ تا ۸۰ نویسه باشد.' });
    return;
  }
  if (!isValidIranianNationalId(nationalId)) {
    res.status(400).json({ error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
    return;
  }
  if ((settings.booking_fields.personnel_code_required || settings.enforce_whitelist) && personnelCode.length < 2) {
    res.status(400).json({ error: 'کد پرسنلی معتبر وارد کنید.' });
    return;
  }
  if (personnelCode.length > 30) {
    res.status(400).json({ error: 'کد پرسنلی حداکثر ۳۰ نویسه است.' });
    return;
  }
  if (!isValidIranianMobile(mobile)) {
    res.status(400).json({ error: 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.' });
    return;
  }
  if ((settings.booking_fields.province_required && !province) || province.length > 60) {
    res.status(400).json({ error: 'استان محل خدمت را وارد کنید.' });
    return;
  }
  if ((settings.booking_fields.department_required && !department) || department.length > 120) {
    res.status(400).json({ error: 'واحد / اداره کل را وارد کنید.' });
    return;
  }
  const expectedCompanions = Math.max(0, guestsCount - 1);
  if (settings.booking_fields.companion_name_required && companionNameList.length !== expectedCompanions) {
    res.status(400).json({ error: `نام و نام خانوادگی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.` });
    return;
  }
  if (settings.booking_fields.companion_national_id_required && companionNationalIds.length !== expectedCompanions) {
    res.status(400).json({ error: `کد ملی هر ${toPersianDigits(expectedCompanions)} همراه را وارد کنید.` });
    return;
  }
  if (companionNationalIds.length > 0 && companionNationalIds.length !== expectedCompanions) {
    res.status(400).json({ error: 'برای هر همراه دقیقاً یک کد ملی وارد کنید یا همه کدهای ملی را خالی بگذارید.' });
    return;
  }
  if (companionNameList.length > 0 && companionNameList.length !== expectedCompanions) {
    res.status(400).json({ error: 'تعداد نام همراهان باید با تعداد همراهان انتخاب‌شده مطابقت داشته باشد.' });
    return;
  }
  if (hasDuplicateNationalIds(companionNationalIds, nationalId)) {
    res.status(400).json({ error: 'کد ملی همراهان تکراری است یا با کد ملی متقاضی یکسان است.' });
    return;
  }
  if (companionNationalIds.some((id) => !isValidIranianNationalId(id))) {
    res.status(400).json({ error: 'یکی از کدهای ملی همراهان معتبر نیست.' });
    return;
  }

  const parsed = parseJalaliString(String(stayPackage.checkin_jalali));
  if (!parsed) {
    res.status(400).json({ error: 'تاریخ بسته اقامتی نامعتبر است.' });
    return;
  }
  const checkinIso = String(stayPackage.checkin_iso);
  const checkoutIso = String(stayPackage.checkout_iso);
  const nights = Number(stayPackage.nights);
  const jalaliYear = parsed.jy;
  const leadDays = diffDaysIso(getTodayTehranJalali().iso, checkinIso);
  if (!Number.isInteger(nights) || nights < 1 || nights > 30 || addDaysIso(checkinIso, nights) !== checkoutIso) {
    res.status(400).json({ error: 'مدت بسته اقامتی نامعتبر است.' });
    return;
  }
  if (leadDays < settings.min_advance_days || leadDays > settings.booking_horizon_days) {
    res.status(400).json({ error: 'تاریخ بسته خارج از بازه مجاز رزرو است.' });
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const currentPackage = db.prepare(`SELECT * FROM stay_packages WHERE id = ? AND status = 'open'`).get(packageId) as Record<string, any> | undefined;
    if (!currentPackage || String(currentPackage.checkin_iso) !== checkinIso || String(currentPackage.checkout_iso) !== checkoutIso) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'بسته اقامتی دیگر فعال نیست؛ فهرست را تازه‌سازی کنید.' });
      return;
    }
    const villa = db.prepare(`SELECT * FROM villas WHERE id = ? AND is_active = 1`).get(villaId) as Record<string, any> | undefined;
    if (!villa) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'اقامتگاه فعال یافت نشد.' });
      return;
    }
    if (!Number.isInteger(guestsCount) || guestsCount < 1 || guestsCount > Number(villa.capacity)) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'تعداد نفرات از ظرفیت اقامتگاه بیشتر است یا معتبر نیست.' });
      return;
    }

    const employee = db.prepare(`SELECT * FROM employees WHERE national_id = ?`).get(nationalId) as Record<string, any> | undefined;
    const quota = getAllowedQuotaForColleague(settings, employee, nationalId, jalaliYear);
    if (employee && Boolean(employee.is_blocked) && !quota.hasUnblock) {
      db.exec('ROLLBACK');
      res.status(403).json({ error: employee.block_reason || 'این همکار توسط مدیریت مسدود شده است.' });
      return;
    }
    if (settings.enforce_whitelist && !quota.hasWhitelistBypass && (!employee || String(employee.personnel_code) !== personnelCode)) {
      db.exec('ROLLBACK');
      res.status(403).json({ error: 'کد ملی و کد پرسنلی در فهرست همکاران مجاز تطابق ندارند.' });
      return;
    }

    const nidCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM bookings WHERE jalali_year = ? AND national_id = ? AND status IN (` + QUOTA_STATUS_SQL + `)`).get(jalaliYear, nationalId) as { cnt: number }).cnt;
    if (nidCount >= quota.allowedQuota) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'سهمیه سالانه این کد ملی تکمیل شده است.' });
      return;
    }
    if (settings.quota_scope === 'national_id_and_personnel' && personnelCode) {
      const pcodeCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM bookings WHERE jalali_year = ? AND personnel_code = ? AND status IN (` + QUOTA_STATUS_SQL + `)`).get(jalaliYear, personnelCode) as { cnt: number }).cnt;
      if (pcodeCount >= quota.allowedQuota) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'سهمیه سالانه این کد پرسنلی تکمیل شده است.' });
        return;
      }
    }
    if (settings.enforce_strict_mobile_uniqueness) {
      const mobileCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM bookings WHERE jalali_year = ? AND mobile = ? AND status IN (` + QUOTA_STATUS_SQL + `)`).get(jalaliYear, mobile) as { cnt: number }).cnt;
      if (mobileCount >= quota.allowedQuota) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'این شماره همراه قبلاً برای رزرو فعال استفاده شده است.' });
        return;
      }
    }
    if (db.prepare(`SELECT id FROM bookings WHERE checkin_iso = ? AND status IN ('confirmed','checked_in','completed') LIMIT 1`).get(checkinIso)) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای این تاریخ قبلاً برنده نهایی تعیین شده است.' });
      return;
    }
    if (db.prepare(`SELECT id FROM bookings WHERE checkin_iso = ? AND national_id = ? AND status IN (` + QUOTA_STATUS_SQL + `) LIMIT 1`).get(checkinIso, nationalId)) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای این همکار در همین تاریخ درخواست قبلی ثبت شده است.' });
      return;
    }
    const conflict = hasDateConflict({ villaId, checkinIso, checkoutIso, allowSameDayTurnover: settings.allow_same_day_turnover });
    if (conflict.conflictType) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: conflict.reason || 'تداخل زمانی وجود دارد.' });
      return;
    }

    let trackingCode = generateTrackingCode(jalaliYear);
    while (db.prepare(`SELECT id FROM bookings WHERE tracking_code = ?`).get(trackingCode)) trackingCode = generateTrackingCode(jalaliYear);
    const checkinJalali = String(stayPackage.checkin_jalali);
    const checkoutJ = isoToJalali(checkoutIso);
    const checkoutJalali = formatJalaliString(checkoutJ.jy, checkoutJ.jm, checkoutJ.jd);
    const insert = db.prepare(`
      INSERT INTO bookings (
        tracking_code, package_id, villa_id, jalali_year, checkin_jalali, checkout_jalali,
        checkin_iso, checkout_iso, nights, full_name, national_id, personnel_code, mobile,
        province, department, guests_count, companion_names, companion_national_ids,
        notes, status, client_ip
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lottery_pending', ?)
    `).run(
      trackingCode, packageId, villaId, jalaliYear, checkinJalali, checkoutJalali,
      checkinIso, checkoutIso, nights, fullName, nationalId, personnelCode, mobile,
      province, department, guestsCount, companionNames, companionNationalIds.join(','),
      notes, ip,
    );
    const created = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(Number(insert.lastInsertRowid)) as Record<string, any>;
    writeAuditLog({
      event_type: 'ADMIN_BOOKING_CREATED',
      actor_type: 'admin',
      actor_ref: actor.username + ' (' + actor.role + ')',
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: 'رزرو به درخواست مدیر برای ' + fullName + ' ثبت شد؛ کد رهگیری ' + trackingCode + ' و وضعیت در انتظار قرعه‌کشی است.',
    });
    db.exec('COMMIT');
    res.status(201).json({ booking: toPublicReceipt(created, villa, settings) });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Admin booking creation error:', err);
    res.status(500).json({ error: 'ثبت رزرو توسط مدیر با خطا مواجه شد.' });
  }
});

app.get('/api/admin/lotteries', requireAdmin, requireAnyPermission('bookings.view', 'bookings.update'), (req, res) => {
  const year = Number(req.query.year || getTodayTehranJalali().jy);
  if (!Number.isInteger(year) || year < 1380 || year > 9998) {
    res.status(400).json({ error: 'سال شمسی نامعتبر است.' });
    return;
  }
  const dateRows = db.prepare(
    `SELECT b.checkin_iso, b.checkin_jalali, b.checkout_jalali,
            COALESCE(MAX(sp.title), 'بسته اقامتی') AS package_title,
            COUNT(*) AS applicant_count
     FROM bookings b
     LEFT JOIN stay_packages sp ON sp.id = b.package_id
     WHERE b.jalali_year = ? AND b.status = 'lottery_pending'
     GROUP BY b.checkin_iso, b.checkin_jalali, b.checkout_jalali
     ORDER BY b.checkin_iso ASC`,
  ).all(year) as Array<{ checkin_iso: string; checkin_jalali: string; checkout_jalali: string; package_title: string; applicant_count: number }>;
  const dates = dateRows.map((date) => ({
    ...date,
    applicants: db.prepare(
      `SELECT b.id, b.tracking_code, b.full_name, b.personnel_code, b.province,
              b.department, b.guests_count, b.companion_names, b.companion_national_ids, b.notes, v.name AS villa_name
       FROM bookings b JOIN villas v ON v.id = b.villa_id
       WHERE b.checkin_iso = ? AND b.status = 'lottery_pending'
       ORDER BY b.created_at ASC, b.id ASC`,
    ).all(date.checkin_iso),
  }));
  res.json({ dates });
});

app.post('/api/admin/lotteries/:checkinIso/approve-single', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const checkinIso = String(req.params.checkinIso ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkinIso)) {
    res.status(400).json({ error: 'تاریخ بسته اقامتی نامعتبر است.' });
    return;
  }
  const actor = req.adminUser!;
  const ip = getClientIp(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const applicants = db.prepare(`SELECT * FROM bookings WHERE checkin_iso = ? AND status = 'lottery_pending' ORDER BY id ASC`).all(checkinIso) as Array<Record<string, any>>;
    if (applicants.length !== 1) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: applicants.length === 0 ? 'درخواست در انتظار تأیید وجود ندارد.' : 'این بسته چند متقاضی دارد و باید قرعه‌کشی یا انتخاب دستی انجام شود.' });
      return;
    }
    const winner = applicants[0];
    const alreadyWon = db.prepare(`SELECT id FROM bookings WHERE checkin_iso = ? AND status IN ('confirmed', 'checked_in', 'completed') LIMIT 1`).get(checkinIso);
    if (alreadyWon) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'نتیجه این بسته قبلاً نهایی شده است.' });
      return;
    }
    const conflict = hasDateConflict({ villaId: Number(winner.villa_id), checkinIso: String(winner.checkin_iso), checkoutIso: String(winner.checkout_iso), allowSameDayTurnover: getSettings().allow_same_day_turnover, excludeBookingId: Number(winner.id) });
    if (conflict.conflictType) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `رزرو با وضعیت فعلی تقویم تداخل دارد: ${conflict.reason}` });
      return;
    }
    db.prepare(`UPDATE bookings SET status = 'confirmed', cancel_reason = NULL, updated_at = datetime('now') WHERE id = ?`).run(Number(winner.id));
    if (winner.package_id != null) {
      db.prepare(`UPDATE stay_packages SET status = 'closed', updated_at = datetime('now') WHERE id = ?`).run(Number(winner.package_id));
    }
    writeAuditLog({ event_type: 'BOOKING_SINGLE_APPLICANT_APPROVED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, national_id_masked: maskNationalId(String(winner.national_id)), ip_address: ip, details: `درخواست یگانه بسته ${checkinIso} پس از بررسی مدیر تأیید شد؛ کد رهگیری ${winner.tracking_code}.` });
    db.exec('COMMIT');
    res.json({ ok: true, applicant_count: 1, winner: { id: Number(winner.id), tracking_code: String(winner.tracking_code), full_name: String(winner.full_name), villa_id: Number(winner.villa_id) } });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Single applicant approval error:', err);
    res.status(500).json({ error: 'تأیید درخواست با خطا مواجه شد؛ هیچ نتیجه‌ای ثبت نشد.' });
  }
});

app.post('/api/admin/lotteries/:checkinIso/draw', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const checkinIso = String(req.params.checkinIso ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkinIso)) {
    res.status(400).json({ error: 'تاریخ قرعه‌کشی نامعتبر است.' });
    return;
  }
  const actor = req.adminUser!;
  const ip = getClientIp(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const applicants = db.prepare(`SELECT * FROM bookings WHERE checkin_iso = ? AND status = 'lottery_pending' ORDER BY id ASC`).all(checkinIso) as Array<Record<string, any>>;
    if (applicants.length === 0) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'برای این تاریخ درخواستِ در انتظار قرعه‌کشی وجود ندارد.' });
      return;
    }
    if (applicants.length === 1) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای یک متقاضی، قرعه‌کشی انجام نمی‌شود؛ درخواست باید جداگانه توسط مدیر تأیید یا رد شود.' });
      return;
    }
    const alreadyWon = db.prepare(`SELECT id FROM bookings WHERE checkin_iso = ? AND status IN ('confirmed', 'checked_in', 'completed') LIMIT 1`).get(checkinIso);
    if (alreadyWon) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'نتیجه این تاریخ قبلاً نهایی شده است.' });
      return;
    }
    const { index: winnerIndex, applicant: winner } = pickRandomApplicant(applicants);
    const conflict = hasDateConflict({
      villaId: Number(winner.villa_id),
      checkinIso: String(winner.checkin_iso),
      checkoutIso: String(winner.checkout_iso),
      allowSameDayTurnover: getSettings().allow_same_day_turnover,
      excludeBookingId: Number(winner.id),
    });
    if (conflict.conflictType) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `رزرو برنده با وضعیت فعلی تقویم تداخل دارد: ${conflict.reason}` });
      return;
    }
    db.prepare(`UPDATE bookings SET status = 'confirmed', cancel_reason = NULL, updated_at = datetime('now') WHERE id = ?`).run(Number(winner.id));
    const loserIds = applicants.filter((_, index) => index !== winnerIndex).map((row) => Number(row.id));
    if (loserIds.length) {
      const placeholders = loserIds.map(() => '?').join(',');
      db.prepare(`UPDATE bookings SET status = 'rejected', cancel_reason = 'در این نوبت، متقاضی دیگری انتخاب شد.', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...loserIds);
    }
    const packageId = winner.package_id == null ? null : Number(winner.package_id);
    if (packageId != null) {
      db.prepare(`UPDATE stay_packages SET status = 'closed', updated_at = datetime('now') WHERE id = ?`).run(packageId);
    }
    writeAuditLog({
      event_type: 'BOOKING_DATE_LOTTERY_DRAWN',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      national_id_masked: maskNationalId(String(winner.national_id)),
      ip_address: ip,
      details: `قرعه‌کشی تاریخ ${checkinIso} بین ${applicants.length} متقاضی انجام شد؛ برنده ${winner.tracking_code} است.`,
    });
    db.exec('COMMIT');
    res.json({ ok: true, applicant_count: applicants.length, winner: { id: Number(winner.id), tracking_code: String(winner.tracking_code), full_name: String(winner.full_name), villa_id: Number(winner.villa_id) } });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Booking lottery draw error:', err);
    res.status(500).json({ error: 'انجام قرعه‌کشی با خطا مواجه شد؛ هیچ نتیجه‌ای ثبت نشد.' });
  }
});

app.post('/api/admin/lotteries/:checkinIso/select', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const checkinIso = String(req.params.checkinIso ?? '');
  const winnerId = Number(req.body?.winner_id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkinIso) || !Number.isInteger(winnerId) || winnerId <= 0) {
    res.status(400).json({ error: 'تاریخ یا متقاضی منتخب نامعتبر است.' });
    return;
  }
  const actor = req.adminUser!;
  const ip = getClientIp(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const applicants = db.prepare(
      `SELECT * FROM bookings WHERE checkin_iso = ? AND status = 'lottery_pending' ORDER BY id ASC`,
    ).all(checkinIso) as Array<Record<string, any>>;
    if (applicants.length === 0) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'برای این تاریخ متقاضیِ در انتظار تعیین تکلیف وجود ندارد.' });
      return;
    }
    if (applicants.length === 1) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'برای یک متقاضی، انتخاب دستی برنده انجام نمی‌شود؛ درخواست باید با دکمه تأیید یا رد توسط مدیر تعیین تکلیف شود.' });
      return;
    }
    const alreadyWon = db.prepare(
      `SELECT id FROM bookings WHERE checkin_iso = ? AND status IN ('confirmed', 'checked_in', 'completed') LIMIT 1`,
    ).get(checkinIso);
    if (alreadyWon) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'نتیجه این تاریخ قبلاً نهایی شده است.' });
      return;
    }
    const winner = applicants.find((row) => Number(row.id) === winnerId);
    if (!winner) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'متقاضی انتخاب‌شده دیگر در فهرست انتظار این تاریخ نیست؛ فهرست را تازه‌سازی کنید.' });
      return;
    }
    const conflict = hasDateConflict({
      villaId: Number(winner.villa_id),
      checkinIso: String(winner.checkin_iso),
      checkoutIso: String(winner.checkout_iso),
      allowSameDayTurnover: getSettings().allow_same_day_turnover,
      excludeBookingId: Number(winner.id),
    });
    if (conflict.conflictType) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `رزرو متقاضی منتخب با وضعیت فعلی تقویم تداخل دارد: ${conflict.reason}` });
      return;
    }
    db.prepare(`UPDATE bookings SET status = 'confirmed', cancel_reason = NULL, updated_at = datetime('now') WHERE id = ?`).run(winnerId);
    const loserIds = applicants.filter((row) => Number(row.id) !== winnerId).map((row) => Number(row.id));
    if (loserIds.length) {
      const placeholders = loserIds.map(() => '?').join(',');
      db.prepare(`UPDATE bookings SET status = 'rejected', cancel_reason = 'در این نوبت، متقاضی دیگری انتخاب شد.', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...loserIds);
    }
    const packageId = winner.package_id == null ? null : Number(winner.package_id);
    if (packageId != null) {
      db.prepare(`UPDATE stay_packages SET status = 'closed', updated_at = datetime('now') WHERE id = ?`).run(packageId);
    }
    writeAuditLog({
      event_type: 'BOOKING_DATE_LOTTERY_MANUAL_SELECTED',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      national_id_masked: maskNationalId(String(winner.national_id)),
      ip_address: ip,
      details: `مدیر به‌صورت دستی از بین ${applicants.length} متقاضی تاریخ ${checkinIso}، درخواست ${winner.tracking_code} را انتخاب کرد.`,
    });
    db.exec('COMMIT');
    res.json({
      ok: true,
      applicant_count: applicants.length,
      winner: { id: Number(winner.id), tracking_code: String(winner.tracking_code), full_name: String(winner.full_name), villa_id: Number(winner.villa_id) },
    });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Manual booking lottery selection error:', err);
    res.status(500).json({ error: 'ثبت انتخاب دستی با خطا مواجه شد؛ هیچ نتیجه‌ای ثبت نشد.' });
  }
});

app.patch(
  '/api/admin/bookings/:id/status',
  requireAdmin,
  requirePermission('bookings.update'),
  (req, res) => {
    const id = Number(req.params.id);
    const newStatus = String(req.body?.status ?? '') as BookingStatus;
    const cancelReason = req.body?.cancel_reason
      ? String(req.body.cancel_reason).trim().slice(0, 250)
      : null;
    const ip = getClientIp(req);
    const actor = req.adminUser!;

    if (!Number.isInteger(id) || id <= 0 || !ALL_BOOKING_STATUSES.includes(newStatus)) {
      res.status(400).json({ error: 'درخواست تغییر وضعیت نامعتبر است.' });
      return;
    }

    const settings = getSettings();
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'رزرو یافت نشد.' });
        return;
      }

      if (existing.status === 'lottery_pending' && newStatus === 'confirmed') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'تأیید درخواست‌های قرعه‌کشی فقط از طریق عملیات تعیین برنده تاریخ امکان‌پذیر است.' });
        return;
      }

      const wasFree = !isQuotaConsumingStatus(String(existing.status));
      const willConsume = isQuotaConsumingStatus(newStatus);

      // If reactivating a cancelled/rejected booking, verify BOTH annual quota and date conflict!
      if (wasFree && willConsume) {
        const emp = db
          .prepare(`SELECT * FROM employees WHERE national_id = ?`)
          .get(String(existing.national_id)) as Record<string, any> | undefined;
        const { allowedQuota, hasUnblock, hasWhitelistBypass } = getAllowedQuotaForColleague(
          settings,
          emp,
          String(existing.national_id),
          Number(existing.jalali_year),
        );

        if (emp && Boolean(emp.is_blocked) && !hasUnblock) {
          db.exec('ROLLBACK');
          res.status(403).json({ error: emp.block_reason || 'امکان فعال‌سازی رزرو برای این همکار مسدودشده وجود ندارد.' });
          return;
        }
        if (settings.enforce_whitelist && !hasWhitelistBypass) {
          if (!emp || String(emp.personnel_code) !== String(existing.personnel_code)) {
            db.exec('ROLLBACK');
            res.status(403).json({ error: 'پرونده پرسنلی این رزرو با فهرست همکاران مجاز مطابقت ندارد.' });
            return;
          }
        }

        const activeCount = (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND national_id = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            )
            .get(Number(existing.jalali_year), String(existing.national_id), id) as { cnt: number }
        ).cnt;

        if (activeCount >= allowedQuota) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: `همکار مورد نظر هم‌اکنون در سال ${toPersianDigits(existing.jalali_year)} رزرو فعال دیگری دارد و امکان فعال‌سازی مجدد این درخواست وجود ندارد.`,
          });
          return;
        }

        if (settings.quota_scope === 'national_id_and_personnel') {
          const personnelCount = (
            db.prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND personnel_code = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            ).get(Number(existing.jalali_year), String(existing.personnel_code), id) as { cnt: number }
          ).cnt;
          if (personnelCount >= allowedQuota) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'کد پرسنلی این همکار در سال موردنظر سهمیه فعال خود را مصرف کرده است.' });
            return;
          }
        }

        if (settings.enforce_strict_mobile_uniqueness) {
          const mobileCount = (
            db.prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND mobile = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            ).get(Number(existing.jalali_year), String(existing.mobile), id) as { cnt: number }
          ).cnt;
          if (mobileCount >= allowedQuota) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'شماره همراه این رزرو در سال موردنظر سهمیه فعال خود را مصرف کرده است.' });
            return;
          }
        }

        const conflict = hasDateConflict({
          villaId: Number(existing.villa_id),
          checkinIso: String(existing.checkin_iso),
          checkoutIso: String(existing.checkout_iso),
          allowSameDayTurnover: settings.allow_same_day_turnover,
          excludeBookingId: id,
        });
        if (conflict.conflictType) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: conflict.reason });
          return;
        }
      }

      const storedReason =
        newStatus === 'cancelled' || newStatus === 'rejected'
          ? cancelReason || (newStatus === 'rejected' ? 'رد توسط مدیریت' : 'لغو توسط مدیریت')
          : null;

      db.prepare(
        `UPDATE bookings
         SET status = ?, cancel_reason = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(newStatus, storedReason, id);

      writeAuditLog({
        event_type: 'ADMIN_BOOKING_STATUS_CHANGED',
        actor_type: 'admin',
        actor_ref: `${actor.username} (${actor.role})`,
        national_id_masked: maskNationalId(String(existing.national_id)),
        ip_address: ip,
        details: `وضعیت رزرو ${existing.tracking_code} از ${existing.status} به ${newStatus} تغییر یافت.${storedReason ? ` دلیل: ${storedReason}` : ''}`,
      });

      db.exec('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Admin status change error:', err);
      res.status(500).json({ error: 'خطا در به‌روزرسانی وضعیت رزرو.' });
    }
  },
);

app.put(
  '/api/admin/bookings/:id',
  requireAdmin,
  requirePermission('bookings.update'),
  (req, res) => {
    const id = Number(req.params.id);
    const ip = getClientIp(req);
    const actor = req.adminUser!;
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'شناسه رزرو نامعتبر است.' });
      return;
    }

    const settings = getSettings();
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'رزرو یافت نشد.' });
        return;
      }

      const villaId = req.body?.villa_id ? Number(req.body.villa_id) : Number(existing.villa_id);
      const checkinJalali = normalizeDigits(
        String(req.body?.checkin_jalali ?? existing.checkin_jalali),
      ).trim();
      const nights =
        req.body?.nights !== undefined ? Number(req.body.nights) : Number(existing.nights);
      const fullName = String(req.body?.full_name ?? existing.full_name).trim();
      const province = String(req.body?.province ?? existing.province).trim();
      const department = String(req.body?.department ?? existing.department).trim();
      const guestsCount =
        req.body?.guests_count !== undefined
          ? Number(req.body.guests_count)
          : Number(existing.guests_count);
      const notes = String(req.body?.notes ?? existing.notes).trim().slice(0, 400);

      const parsed = parseJalaliString(checkinJalali);
      if (!parsed || !Number.isInteger(nights) || nights < 1 || nights > 30) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'تاریخ ورود یا تعداد شب معتبر نیست.' });
        return;
      }

      const villa = db.prepare(`SELECT * FROM villas WHERE id = ?`).get(villaId) as
        | Record<string, any>
        | undefined;
      if (!villa) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'اقامتگاه انتخاب‌شده یافت نشد.' });
        return;
      }

      if (!Number.isInteger(guestsCount) || guestsCount < 1 || guestsCount > Number(villa.capacity)) {
        db.exec('ROLLBACK');
        res.status(400).json({
          error: `تعداد نفرات باید بین ۱ تا ${toPersianDigits(villa.capacity)} نفر باشد.`,
        });
        return;
      }

      const checkinIso = jalaliToIso(parsed.jy, parsed.jm, parsed.jd);
      const checkoutIso = addDaysIso(checkinIso, nights);
      const checkoutJ = isoToJalali(checkoutIso);
      const checkoutJalali = formatJalaliString(checkoutJ.jy, checkoutJ.jm, checkoutJ.jd);

      // Enforce annual quota if moving an active booking across Jalali years
      if (parsed.jy !== Number(existing.jalali_year) && isQuotaConsumingStatus(String(existing.status))) {
        const emp = db
          .prepare(`SELECT * FROM employees WHERE national_id = ?`)
          .get(String(existing.national_id)) as Record<string, any> | undefined;
        const { allowedQuota } = getAllowedQuotaForColleague(
          settings,
          emp,
          String(existing.national_id),
          parsed.jy,
        );
        const countTargetYear = (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND national_id = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            )
            .get(parsed.jy, String(existing.national_id), id) as { cnt: number }
        ).cnt;

        if (countTargetYear >= allowedQuota) {
          db.exec('ROLLBACK');
          res.status(409).json({
            error: `این همکار در سال مقصد (${toPersianDigits(parsed.jy)}) سهمیه خود را مصرف کرده است.`,
          });
          return;
        }

        if (settings.quota_scope === 'national_id_and_personnel') {
          const personnelCount = (
            db.prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND personnel_code = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            ).get(parsed.jy, String(existing.personnel_code), id) as { cnt: number }
          ).cnt;
          if (personnelCount >= allowedQuota) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'کد پرسنلی این همکار در سال مقصد سهمیه فعال خود را مصرف کرده است.' });
            return;
          }
        }

        if (settings.enforce_strict_mobile_uniqueness) {
          const mobileCount = (
            db.prepare(
              `SELECT COUNT(*) AS cnt FROM bookings
               WHERE jalali_year = ? AND mobile = ? AND id != ?
                 AND status IN (${QUOTA_STATUS_SQL})`,
            ).get(parsed.jy, String(existing.mobile), id) as { cnt: number }
          ).cnt;
          if (mobileCount >= allowedQuota) {
            db.exec('ROLLBACK');
            res.status(409).json({ error: 'شماره همراه این رزرو در سال مقصد سهمیه فعال خود را مصرف کرده است.' });
            return;
          }
        }
      }

      if (isQuotaConsumingStatus(String(existing.status))) {
        const conflict = hasDateConflict({
          villaId,
          checkinIso,
          checkoutIso,
          allowSameDayTurnover: settings.allow_same_day_turnover,
          excludeBookingId: id,
        });
        if (conflict.conflictType) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: conflict.reason });
          return;
        }
      }

      db.prepare(
        `UPDATE bookings
         SET villa_id = ?, jalali_year = ?, checkin_jalali = ?, checkout_jalali = ?,
             checkin_iso = ?, checkout_iso = ?, nights = ?, full_name = ?,
             province = ?, department = ?, guests_count = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        villaId,
        parsed.jy,
        checkinJalali,
        checkoutJalali,
        checkinIso,
        checkoutIso,
        nights,
        fullName,
        province,
        department,
        guestsCount,
        notes,
        id,
      );

      writeAuditLog({
        event_type: 'ADMIN_BOOKING_RESCHEDULED',
        actor_type: 'admin',
        actor_ref: `${actor.username} (${actor.role})`,
        national_id_masked: maskNationalId(String(existing.national_id)),
        ip_address: ip,
        details: `رزرو ${existing.tracking_code} به تاریخ ${checkinJalali} تا ${checkoutJalali} (${nights} شب) ویرایش شد.`,
      });

      db.exec('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Reschedule error:', err);
      res.status(500).json({ error: 'خطا در ویرایش رزرو.' });
    }
  },
);

app.get('/api/admin/settings', requireAdmin, requireAnyPermission('settings.view', 'settings.update', 'content.view', 'content.update'), (_req, res) => {
  res.json({ settings: getSettings() });
});

app.put(
  '/api/admin/settings',
  requireAdmin,
  requireAnyPermission('settings.update', 'content.update'),
  (req, res) => {
  const ip = getClientIp(req);
  const canUpdateSettings = Boolean(req.adminUser?.isOwner || req.adminUser?.permissions?.includes('*') || req.adminUser?.permissions?.includes('settings.update'));
  const body = canUpdateSettings ? (req.body ?? {}) : { site_content: req.body?.site_content };

  const patch: Partial<SystemSettings> = {};
  if (typeof body.organization_name === 'string' && body.organization_name.trim()) {
    patch.organization_name = body.organization_name.trim().slice(0, 120);
  }
  if (typeof body.support_phone === 'string') {
    patch.support_phone = body.support_phone.trim().slice(0, 40);
  }
  if (body.default_nights !== undefined) {
    const n = Number(body.default_nights);
    if (Number.isInteger(n) && n >= 1 && n <= 30) patch.default_nights = n;
  }
  if (typeof body.allow_custom_nights === 'boolean') {
    patch.allow_custom_nights = body.allow_custom_nights;
  }
  if (body.min_nights !== undefined) {
    const n = Number(body.min_nights);
    if (Number.isInteger(n) && n >= 1 && n <= 14) patch.min_nights = n;
  }
  if (body.max_nights !== undefined) {
    const n = Number(body.max_nights);
    if (Number.isInteger(n) && n >= 1 && n <= 30) patch.max_nights = n;
  }
  if (body.max_bookings_per_year !== undefined) {
    const n = Number(body.max_bookings_per_year);
    if (Number.isInteger(n) && n >= 1 && n <= 12) patch.max_bookings_per_year = n;
  }
  if (body.quota_scope === 'national_id_and_personnel' || body.quota_scope === 'national_id_only') {
    patch.quota_scope = body.quota_scope;
  }
  if (typeof body.enforce_strict_mobile_uniqueness === 'boolean') {
    patch.enforce_strict_mobile_uniqueness = body.enforce_strict_mobile_uniqueness;
  }
  if (typeof body.enforce_whitelist === 'boolean') {
    patch.enforce_whitelist = body.enforce_whitelist;
  }
  if (body.booking_horizon_days !== undefined) {
    const n = Number(body.booking_horizon_days);
    if (Number.isInteger(n) && n >= 7 && n <= 3140000) patch.booking_horizon_days = n;
  }
  if (body.min_advance_days !== undefined) {
    const n = Number(body.min_advance_days);
    if (Number.isInteger(n) && n >= 0 && n <= 60) patch.min_advance_days = n;
  }
  if (typeof body.auto_approve === 'boolean') {
    patch.auto_approve = body.auto_approve;
  }
  if (typeof body.allow_same_day_turnover === 'boolean') {
    patch.allow_same_day_turnover = body.allow_same_day_turnover;
  }
  if (typeof body.allow_self_cancel === 'boolean') {
    patch.allow_self_cancel = body.allow_self_cancel;
  }
  if (body.self_cancel_deadline_days !== undefined) {
    const n = Number(body.self_cancel_deadline_days);
    if (Number.isInteger(n) && n >= 0 && n <= 30) patch.self_cancel_deadline_days = n;
  }
  if (typeof body.checkin_time === 'string' && body.checkin_time.trim()) {
    patch.checkin_time = body.checkin_time.trim().slice(0, 10);
  }
  if (typeof body.checkout_time === 'string' && body.checkout_time.trim()) {
    patch.checkout_time = body.checkout_time.trim().slice(0, 10);
  }
  if (typeof body.maintenance_mode === 'boolean') {
    patch.maintenance_mode = body.maintenance_mode;
  }
  if (typeof body.announcement_banner === 'string') {
    patch.announcement_banner = body.announcement_banner.trim().slice(0, 280);
  }
  if (body.booking_fields && typeof body.booking_fields === 'object') {
    const currentFields = getSettings().booking_fields;
    const incomingFields = body.booking_fields as Record<string, unknown>;
    patch.booking_fields = {
      full_name_required:
        typeof incomingFields.full_name_required === 'boolean'
          ? incomingFields.full_name_required
          : currentFields.full_name_required,
      personnel_code_required:
        typeof incomingFields.personnel_code_required === 'boolean'
          ? incomingFields.personnel_code_required
          : currentFields.personnel_code_required,
      province_required:
        typeof incomingFields.province_required === 'boolean'
          ? incomingFields.province_required
          : currentFields.province_required,
      department_required:
        typeof incomingFields.department_required === 'boolean'
          ? incomingFields.department_required
          : currentFields.department_required,
      companion_name_required:
        typeof incomingFields.companion_name_required === 'boolean'
          ? incomingFields.companion_name_required
          : currentFields.companion_name_required,
      companion_national_id_required:
        typeof incomingFields.companion_national_id_required === 'boolean'
          ? incomingFields.companion_national_id_required
          : currentFields.companion_national_id_required,
    };
  }
  if (body.site_content && typeof body.site_content === 'object') {
    const currentContent = getSettings().site_content;
    const incoming = body.site_content as Record<string, unknown>;
    const sanitized: SiteContent = { ...currentContent };

    for (const key of Object.keys(DEFAULT_SITE_CONTENT) as Array<keyof SiteContent>) {
      if (key === 'rules_items') continue;
      if (key === 'news_ticker_speed') {
        const speed = Number(incoming[key]);
        if (Number.isInteger(speed) && speed >= 1 && speed <= 10) {
          sanitized.news_ticker_speed = speed;
        }
        continue;
      }
      if (key === 'hero_image_url' || key === 'header_logo_url' || key === 'header_left_image_url') {
        if (typeof incoming[key] === 'string') {
          const imageValue = (incoming[key] as string).trim();
          if (!imageValue || isSafeAssetUrl(imageValue)) {
            (sanitized as unknown as Record<string, unknown>)[key] = imageValue;
          }
        }
        continue;
      }
      if (typeof incoming[key] === 'string') {
        (sanitized as unknown as Record<string, unknown>)[key] = (incoming[key] as string)
          .trim()
          .slice(0, 1200);
      }
    }

    if (Array.isArray(incoming.rules_items)) {
      const cleanedRules = incoming.rules_items
        .map((r: any, idx: number) => ({
          num: String(r?.num ?? toPersianDigits(String(idx + 1).padStart(2, '0'))).trim().slice(0, 10),
          title: String(r?.title ?? '').trim().slice(0, 160),
          desc: String(r?.desc ?? '').slice(0, 4000),
        }))
        .filter((r) => r.title.length > 0 && r.desc.length > 0);
      sanitized.rules_items = cleanedRules;
    }
    patch.site_content = sanitized;
  }

  const updated = updateSettings(patch);
  const actor = req.adminUser!;
  writeAuditLog({
    event_type: 'SETTINGS_UPDATED',
    actor_type: 'admin',
    actor_ref: `${actor.username} (${actor.role})`,
    ip_address: ip,
    details: 'تنظیمات و محتوای سامانه از پنل مدیریت به‌روزرسانی شد.',
  });

  res.json({ settings: updated });
});

app.post('/api/admin/upload-image', requireAdmin, (req, res) => {
  const uploadScope = req.body?.scope === 'villa' ? 'villa' : 'content';
  const requiredPermission = uploadScope === 'villa' ? 'villas.update' : 'content.update';
  const canUpload = Boolean(
    req.adminUser?.isOwner ||
    req.adminUser?.permissions?.includes('*') ||
    req.adminUser?.permissions?.includes(requiredPermission),
  );
  if (!canUpload) {
    res.status(403).json({ error: uploadScope === 'villa' ? 'برای بارگذاری تصویر اقامتگاه مجوز مدیریت اقامتگاه‌ها لازم است.' : 'برای بارگذاری تصویر محتوای سایت مجوز ویرایش محتوا لازم است.' });
    return;
  }
  const ip = getClientIp(req);
  const raw = String(req.body?.dataBase64 ?? '').trim();
  if (!raw) {
    res.status(400).json({ error: 'فایل تصویر ارسال نشده است.' });
    return;
  }

  const base64Part = raw.includes(',') ? raw.split(',')[1] : raw;
  const buf = Buffer.from(base64Part, 'base64');
  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    res.status(400).json({ error: 'حجم تصویر باید کمتر از ۵ مگابایت باشد.' });
    return;
  }

  const ext = detectImageExtension(buf);
  if (!ext) {
    res.status(400).json({ error: 'فقط فرمت‌های معتبر JPG، PNG یا WEBP مجاز هستند.' });
    return;
  }

  const fileName = `img-${crypto.randomUUID()}.${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, fileName);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'مسیر ذخیره‌سازی نامعتبر است.' });
    return;
  }

  fs.writeFileSync(targetPath, buf);
  const publicUrl = `/uploads/${fileName}`;

  const actor = req.adminUser!;
  writeAuditLog({
    event_type: 'ADMIN_IMAGE_UPLOADED',
    actor_type: 'admin',
    actor_ref: `${actor.username} (${actor.role})`,
    ip_address: ip,
    details: `تصویر جدید در سامانه بارگذاری شد (${publicUrl}).`,
  });

  res.status(201).json({ url: publicUrl });
});

app.post('/api/admin/upload-video', requireAdmin, express.raw({ type: ['video/mp4', 'video/webm'], limit: '50mb' }), (req, res) => {
  const canUpload = Boolean(req.adminUser?.isOwner || req.adminUser?.permissions?.includes('*') || req.adminUser?.permissions?.includes('villas.update'));
  if (!canUpload) {
    res.status(403).json({ error: 'برای بارگذاری ویدئوی اقامتگاه مجوز مدیریت اقامتگاه‌ها لازم است.' });
    return;
  }
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (buf.length < 16 || buf.length > 50 * 1024 * 1024) {
    res.status(400).json({ error: 'حجم ویدئو باید کمتر از ۵۰ مگابایت باشد.' });
    return;
  }
  const isMp4 = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  const isWebm = buf.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (!isMp4 && !isWebm) {
    res.status(400).json({ error: 'ساختار فایل ویدئویی معتبر نیست؛ فقط MP4 یا WebM مجاز است.' });
    return;
  }
  const ext = isMp4 ? 'mp4' : 'webm';
  const fileName = `villa-${crypto.randomUUID()}.${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, fileName);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'مسیر ذخیره‌سازی نامعتبر است.' });
    return;
  }
  fs.writeFileSync(targetPath, buf);
  const publicUrl = `/uploads/${fileName}`;
  const actor = req.adminUser!;
  writeAuditLog({ event_type: 'ADMIN_VILLA_VIDEO_UPLOADED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, ip_address: getClientIp(req), details: `ویدئوی اقامتگاه بارگذاری شد (${publicUrl}).` });
  res.status(201).json({ url: publicUrl });
});

// Quota exceptions management with mandatory reason & audit history
app.get('/api/admin/exceptions', requireAdmin, requireAnyPermission('exceptions.view', 'exceptions.update'), (req, res) => {
  const year = req.query.year ? Number(req.query.year) : null;
  const rows = year
    ? db
        .prepare(`SELECT * FROM quota_exceptions WHERE jalali_year = ? ORDER BY id DESC LIMIT 1000`)
        .all(year)
    : db.prepare(`SELECT * FROM quota_exceptions ORDER BY id DESC LIMIT 1000`).all();

  res.json({
    exceptions: rows.map((r: Record<string, any>) => ({
      ...r,
      is_active: Boolean(r.is_active),
    })),
  });
});

app.post(
  '/api/admin/exceptions',
  requireAdmin,
  requirePermission('exceptions.update'),
  (req, res) => {
    const ip = getClientIp(req);
    const actor = req.adminUser!;
    const nationalId = normalizeNationalId(String(req.body?.national_id ?? ''));
    const personnelCode = normalizePersonnelCode(String(req.body?.personnel_code ?? ''));
    const fullName = String(req.body?.full_name ?? '').trim().slice(0, 80);
    const jalaliYear = Number(req.body?.jalali_year ?? getTodayTehranJalali().jy);
    const exceptionType = String(req.body?.exception_type ?? '') as ExceptionType;
    const deltaQuota = Number(req.body?.delta_quota ?? 1);
    const reason = String(req.body?.reason ?? '').trim().slice(0, 300);

    if (!isValidIranianNationalId(nationalId)) {
      res.status(400).json({ error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
      return;
    }
    if (!Number.isInteger(jalaliYear) || jalaliYear < 1400 || jalaliYear > 1450) {
      res.status(400).json({ error: 'سال شمسی استثنا معتبر نیست.' });
      return;
    }
    if (!['extra_quota', 'unblock', 'whitelist_bypass'].includes(exceptionType)) {
      res.status(400).json({ error: 'نوع استثنا نامعتبر است.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'ثبت دلیل مشخص برای اعمال استثنا الزامی است.' });
      return;
    }
    const safeDelta =
      exceptionType === 'extra_quota'
        ? Number.isInteger(deltaQuota) && deltaQuota >= 1 && deltaQuota <= 5
          ? deltaQuota
          : 1
        : 0;

    const emp = db
      .prepare(`SELECT full_name, personnel_code FROM employees WHERE national_id = ?`)
      .get(nationalId) as { full_name: string; personnel_code: string } | undefined;

    const ins = db
      .prepare(
        `INSERT INTO quota_exceptions (
          national_id, personnel_code, full_name, jalali_year, exception_type,
          delta_quota, reason, granted_by, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      )
      .run(
        nationalId,
        personnelCode || emp?.personnel_code || '',
        fullName || emp?.full_name || '',
        jalaliYear,
        exceptionType,
        safeDelta,
        reason,
        `${actor.username} (${actor.role})`,
      );

    writeAuditLog({
      event_type: 'QUOTA_EXCEPTION_GRANTED',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: `استثنای ${exceptionType} برای سال ${jalaliYear} ثبت شد. دلیل: ${reason}`,
    });

    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  },
);

app.patch(
  '/api/admin/exceptions/:id/revoke',
  requireAdmin,
  requirePermission('exceptions.update'),
  (req, res) => {
    const id = Number(req.params.id);
    const ip = getClientIp(req);
    const actor = req.adminUser!;
    const revokedReason = String(req.body?.reason ?? 'لغو استثنا توسط مدیریت').trim().slice(0, 250);

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'شناسه استثنا نامعتبر است.' });
      return;
    }

    const row = db.prepare(`SELECT * FROM quota_exceptions WHERE id = ?`).get(id) as
      | Record<string, any>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'رکورد استثنا یافت نشد.' });
      return;
    }

    db.prepare(
      `UPDATE quota_exceptions
       SET is_active = 0, revoked_reason = ?, revoked_by = ?, revoked_at = datetime('now')
       WHERE id = ?`,
    ).run(revokedReason, `${actor.username} (${actor.role})`, id);

    writeAuditLog({
      event_type: 'QUOTA_EXCEPTION_REVOKED',
      actor_type: 'admin',
      actor_ref: `${actor.username} (${actor.role})`,
      national_id_masked: maskNationalId(String(row.national_id)),
      ip_address: ip,
      details: `استثنای شماره ${id} لغو شد. علت: ${revokedReason}`,
    });

    res.json({ ok: true });
  },
);

// Predefined accommodation packages managed by administrators
app.get('/api/admin/stay-packages', requireAdmin, requireAnyPermission('bookings.view', 'bookings.update', 'bookings.create'), (req, res) => {
  const year = Number(req.query.year || getTodayTehranJalali().jy);
  if (!Number.isInteger(year) || year < 1380 || year > 9998) {
    res.status(400).json({ error: 'سال شمسی نامعتبر است.' });
    return;
  }
  const rows = db.prepare(
    `SELECT p.*,
       (SELECT COUNT(*) FROM bookings b WHERE b.package_id = p.id AND b.status = 'lottery_pending') AS applicant_count,
       (SELECT COUNT(*) FROM bookings b WHERE b.package_id = p.id AND b.status IN ('confirmed','checked_in','completed')) AS confirmed_count,
       (SELECT COUNT(*) FROM bookings b WHERE b.package_id = p.id) AS booking_count
     FROM stay_packages p WHERE p.jalali_year = ? ORDER BY p.checkin_iso ASC, p.id ASC`,
  ).all(year);
  res.json({ packages: rows });
});

app.post('/api/admin/stay-packages', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const title = String(req.body?.title ?? '').trim().slice(0, 100);
  const startJalali = normalizeDigits(String(req.body?.checkin_jalali ?? '')).trim();
  const endJalali = normalizeDigits(String(req.body?.checkout_jalali ?? '')).trim();
  const range = buildStayPackageRange(startJalali, endJalali);
  if (!title || !range) {
    res.status(400).json({ error: 'عنوان بسته و بازه معتبر یک تا ۳۰ شب الزامی است.' });
    return;
  }
  const actor = req.adminUser!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const existingPackages = db.prepare(`SELECT id, title, checkin_iso, checkout_iso FROM stay_packages`).all() as Array<{ id: number; title: string; checkin_iso: string; checkout_iso: string }>;
    const overlap = existingPackages.find((item) => stayPackageRangesOverlap(range, item));
    if (overlap) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `این بازه با بسته «${overlap.title}» تداخل دارد.` });
      return;
    }
    const result = db.prepare(
      `INSERT INTO stay_packages (jalali_year, title, checkin_jalali, checkout_jalali, checkin_iso, checkout_iso, nights, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(range.jalali_year, title, range.checkin_jalali, range.checkout_jalali, range.checkin_iso, range.checkout_iso, range.nights, `${actor.username} (${actor.role})`);
    writeAuditLog({ event_type: 'STAY_PACKAGE_CREATED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, details: `بسته «${title}» از ${range.checkin_jalali} تا ${range.checkout_jalali} با ${range.nights} شب ایجاد شد.`, ip_address: getClientIp(req) });
    db.exec('COMMIT');
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Stay package creation error:', err);
    res.status(500).json({ error: 'ایجاد بسته اقامتی با خطا مواجه شد؛ هیچ تغییری ثبت نشد.' });
  }
});

app.post('/api/admin/stay-packages/generate', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const titlePrefix = String(req.body?.title_prefix ?? 'نوبت اقامت').trim().slice(0, 80) || 'نوبت اقامت';
  const startJalaliInput = normalizeDigits(String(req.body?.start_jalali ?? '')).trim();
  const start = parseJalaliString(startJalaliInput);
  const nights = Number(req.body?.nights);
  const count = Number(req.body?.count);
  if (!start || !Number.isInteger(nights) || nights < 1 || nights > 30 || !Number.isInteger(count) || count < 1 || count > 100) {
    res.status(400).json({ error: 'تاریخ شروع، مدت ۱ تا ۳۰ شب و تعداد ۱ تا ۱۰۰ نوبت را به‌درستی وارد کنید.' });
    return;
  }

  const ranges: Array<ReturnType<typeof buildStayPackageRange> & {}> = [];
  let cursorIso = jalaliToIso(start.jy, start.jm, start.jd);
  for (let index = 0; index < count; index += 1) {
    const startJ = isoToJalali(cursorIso);
    const checkoutIso = addDaysIso(cursorIso, nights);
    const endJ = isoToJalali(checkoutIso);
    const range = buildStayPackageRange(
      formatJalaliString(startJ.jy, startJ.jm, startJ.jd),
      formatJalaliString(endJ.jy, endJ.jm, endJ.jd),
    );
    if (!range) {
      res.status(400).json({ error: 'محاسبه بازه یکی از نوبت‌ها معتبر نیست.' });
      return;
    }
    ranges.push(range);
    cursorIso = checkoutIso;
  }

  const actor = req.adminUser!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const existingPackages = db.prepare(`SELECT id, title, checkin_iso, checkout_iso FROM stay_packages`).all() as Array<{ id: number; title: string; checkin_iso: string; checkout_iso: string }>;
    const overlap = ranges.flatMap((range) => existingPackages.filter((item) => stayPackageRangesOverlap(range, item)))[0];
    if (overlap) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `برنامه با بسته موجود «${overlap.title}» تداخل دارد؛ هیچ نوبتی ساخته نشد.` });
      return;
    }

    const insert = db.prepare(
      `INSERT INTO stay_packages (jalali_year, title, checkin_jalali, checkout_jalali, checkin_iso, checkout_iso, nights, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const created: Array<{ id: number; title: string; checkin_jalali: string; checkout_jalali: string; nights: number }> = [];
    for (let index = 0; index < ranges.length; index += 1) {
      const range = ranges[index];
      const title = `${titlePrefix} ${toPersianDigits(index + 1)}`;
      const result = insert.run(range.jalali_year, title, range.checkin_jalali, range.checkout_jalali, range.checkin_iso, range.checkout_iso, range.nights, `${actor.username} (${actor.role})`);
      created.push({ id: Number(result.lastInsertRowid), title, checkin_jalali: range.checkin_jalali, checkout_jalali: range.checkout_jalali, nights: range.nights });
    }
    writeAuditLog({ event_type: 'STAY_PACKAGE_SERIES_CREATED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, details: `برنامه پیوسته ${created.length} نوبتی با مدت ${nights} شب از ${ranges[0].checkin_jalali} تا ${ranges[ranges.length - 1].checkout_jalali} ایجاد شد.`, ip_address: getClientIp(req) });
    db.exec('COMMIT');
    res.status(201).json({ created_count: created.length, packages: created });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Stay package series creation error:', err);
    res.status(500).json({ error: 'ساخت برنامه پیوسته با خطا مواجه شد؛ هیچ نوبتی ثبت نشد.' });
  }
});

app.patch('/api/admin/stay-packages/:id/status', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? '');
  if (!Number.isInteger(id) || id <= 0 || !['open', 'closed'].includes(status)) {
    res.status(400).json({ error: 'شناسه یا وضعیت بسته معتبر نیست.' });
    return;
  }
  const actor = req.adminUser!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`SELECT * FROM stay_packages WHERE id = ?`).get(id) as Record<string, any> | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'بسته اقامتی پیدا نشد.' });
      return;
    }
    if (status === 'open') {
      const overlap = db.prepare(`SELECT id, title FROM stay_packages WHERE id != ? AND status = 'open' AND checkin_iso < ? AND checkout_iso > ? LIMIT 1`).get(id, row.checkout_iso, row.checkin_iso) as { id: number; title: string } | undefined;
      if (overlap) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: `امکان بازگشایی وجود ندارد؛ با بسته «${overlap.title}» تداخل دارد.` });
        return;
      }
    }
    db.prepare(`UPDATE stay_packages SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id);
    writeAuditLog({ event_type: 'STAY_PACKAGE_STATUS_CHANGED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, details: `وضعیت بسته «${row.title}» به ${status === 'open' ? 'باز' : 'بسته'} تغییر کرد.`, ip_address: getClientIp(req) });
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Stay package status error:', err);
    res.status(500).json({ error: 'تغییر وضعیت بسته با خطا مواجه شد.' });
  }
});

app.put('/api/admin/stay-packages/:id', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const id = Number(req.params.id);
  const title = String(req.body?.title ?? '').trim().slice(0, 100);
  const startJalali = normalizeDigits(String(req.body?.checkin_jalali ?? '')).trim();
  const endJalali = normalizeDigits(String(req.body?.checkout_jalali ?? '')).trim();
  const range = buildStayPackageRange(startJalali, endJalali);
  if (!Number.isInteger(id) || id <= 0 || !title || !range) {
    res.status(400).json({ error: 'شناسه، عنوان و بازه معتبر یک تا ۳۰ شب الزامی است.' });
    return;
  }
  const actor = req.adminUser!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`SELECT * FROM stay_packages WHERE id = ?`).get(id) as Record<string, any> | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'بسته اقامتی پیدا نشد.' });
      return;
    }
    const bookingCount = db.prepare(`SELECT COUNT(*) AS count FROM bookings WHERE package_id = ?`).get(id) as { count: number };
    if (bookingCount.count > 0 && (range.checkin_iso !== row.checkin_iso || range.checkout_iso !== row.checkout_iso)) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'این بسته سابقه درخواست یا رزرو دارد؛ تغییر تاریخ برای حفظ سوابق مجاز نیست. فقط عنوان را ویرایش کنید.' });
      return;
    }
    const allPackages = db.prepare(`SELECT id, title, checkin_iso, checkout_iso FROM stay_packages WHERE id != ?`).all(id) as Array<{ id: number; title: string; checkin_iso: string; checkout_iso: string }>;
    const overlap = allPackages.find((item) => stayPackageRangesOverlap(range, item));
    if (overlap) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: `این بازه با بسته «${overlap.title}» تداخل دارد.` });
      return;
    }
    db.prepare(`UPDATE stay_packages
      SET jalali_year = ?, title = ?, checkin_jalali = ?, checkout_jalali = ?,
          checkin_iso = ?, checkout_iso = ?, nights = ?, updated_at = datetime('now')
      WHERE id = ?`).run(range.jalali_year, title, range.checkin_jalali, range.checkout_jalali, range.checkin_iso, range.checkout_iso, range.nights, id);
    writeAuditLog({ event_type: 'STAY_PACKAGE_UPDATED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, details: `بسته «${row.title}» ویرایش شد؛ عنوان جدید: «${title}»، بازه: ${range.checkin_jalali} تا ${range.checkout_jalali}.`, ip_address: getClientIp(req) });
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Stay package update error:', err);
    res.status(500).json({ error: 'ویرایش بسته با خطا مواجه شد؛ هیچ تغییری ثبت نشد.' });
  }
});

app.delete('/api/admin/stay-packages/:id', requireAdmin, requirePermission('bookings.update'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه بسته معتبر نیست.' });
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`SELECT * FROM stay_packages WHERE id = ?`).get(id) as Record<string, any> | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      res.status(404).json({ error: 'بسته اقامتی پیدا نشد.' });
      return;
    }
    const count = db.prepare(`SELECT COUNT(*) AS count FROM bookings WHERE package_id = ?`).get(id) as { count: number };
    if (count.count > 0) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'این بسته سابقه درخواست یا رزرو دارد؛ برای جلوگیری از حذف سوابق، آن را ببندید.' });
      return;
    }
    db.prepare(`DELETE FROM stay_packages WHERE id = ?`).run(id);
    const actor = req.adminUser!;
    writeAuditLog({ event_type: 'STAY_PACKAGE_DELETED', actor_type: 'admin', actor_ref: `${actor.username} (${actor.role})`, details: `بسته «${row.title}» حذف شد.`, ip_address: getClientIp(req) });
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    console.error('Stay package deletion error:', err);
    res.status(500).json({ error: 'حذف بسته با خطا مواجه شد.' });
  }
});

// Blackout dates management
app.get('/api/admin/blackouts', requireAdmin, requireAnyPermission('blackouts.view', 'blackouts.update'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT b.*, v.name AS villa_name
       FROM blackout_dates b
       LEFT JOIN villas v ON v.id = b.villa_id
       ORDER BY b.start_iso DESC`,
    )
    .all();
  res.json({ blackouts: rows });
});

app.post('/api/admin/blackouts', requireAdmin, requirePermission('blackouts.update'), (req, res) => {
  const ip = getClientIp(req);
  const actor = req.adminUser!;
  const villaId = req.body?.villa_id ? Number(req.body.villa_id) : null;
  const startJalali = normalizeDigits(String(req.body?.start_jalali ?? '')).trim();
  const endJalali = normalizeDigits(String(req.body?.end_jalali ?? '')).trim();
  const reason = String(req.body?.reason ?? '').trim().slice(0, 200);

  const s = parseJalaliString(startJalali);
  const e = parseJalaliString(endJalali);
  if (!s || !e) {
    res.status(400).json({ error: 'تاریخ شروع یا پایان مسدودسازی معتبر نیست.' });
    return;
  }

  const startIso = jalaliToIso(s.jy, s.jm, s.jd);
  const endIso = jalaliToIso(e.jy, e.jm, e.jd);
  if (endIso <= startIso) {
    res.status(400).json({ error: 'تاریخ پایان مسدودسازی باید بعد از تاریخ شروع باشد.' });
    return;
  }

  const result = db
    .prepare(
      `INSERT INTO blackout_dates (villa_id, start_iso, end_iso, start_jalali, end_jalali, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(villaId, startIso, endIso, startJalali, endJalali, reason);

  writeAuditLog({
    event_type: 'BLACKOUT_ADDED',
    actor_type: 'admin',
    actor_ref: `${actor.username} (${actor.role})`,
    ip_address: ip,
    details: `بازه ${startJalali} تا ${endJalali} مسدود شد. دلیل: ${reason || 'نامشخص'}`,
  });

  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.delete('/api/admin/blackouts/:id', requireAdmin, requirePermission('blackouts.update'), (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
  const actor = req.adminUser!;
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }
  db.prepare(`DELETE FROM blackout_dates WHERE id = ?`).run(id);
  writeAuditLog({
    event_type: 'BLACKOUT_REMOVED',
    actor_type: 'admin',
    actor_ref: `${actor.username} (${actor.role})`,
    ip_address: ip,
    details: `مسدودسازی تاریخ شماره ${id} حذف شد.`,
  });
  res.json({ ok: true });
});

// Employee whitelist & blocklist management
app.get('/api/admin/employees', requireAdmin, requireAnyPermission('employees.view', 'employees.update'), (req, res) => {
  const search = normalizeDigits(String(req.query.search ?? '')).trim().toLowerCase();
  const rows = search
    ? db
        .prepare(
          `SELECT * FROM employees
           WHERE national_id LIKE ? OR LOWER(personnel_code) LIKE ? OR LOWER(full_name) LIKE ?
           ORDER BY id DESC LIMIT 5000`,
        )
        .all(`%${search}%`, `%${search}%`, `%${search}%`)
    : db.prepare(`SELECT * FROM employees ORDER BY id DESC LIMIT 5000`).all();

  res.json({
    employees: rows.map((r) => ({
      ...r,
      is_blocked: Boolean(r.is_blocked),
    })),
  });
});

app.post('/api/admin/employees', requireAdmin, requirePermission('employees.update'), (req, res) => {
  const ip = getClientIp(req);
  const nationalId = normalizeNationalId(String(req.body?.national_id ?? ''));
  const personnelCode = normalizePersonnelCode(String(req.body?.personnel_code ?? ''));
  const fullName = String(req.body?.full_name ?? '').trim();
  const mobile = normalizeMobile(String(req.body?.mobile ?? ''));
  const province = String(req.body?.province ?? '').trim();
  const department = String(req.body?.department ?? '').trim();
  const extraQuota = Number(req.body?.extra_quota ?? 0);
  const isBlocked = Boolean(req.body?.is_blocked);
  const blockReason = String(req.body?.block_reason ?? '').trim().slice(0, 200);

  if (!isValidIranianNationalId(nationalId)) {
    res.status(400).json({ error: 'کد ملی باید دقیقاً ۱۰ رقم باشد.' });
    return;
  }
  if (!personnelCode || !fullName) {
    res.status(400).json({ error: 'کد پرسنلی و نام و نام خانوادگی الزامی است.' });
    return;
  }

  try {
    const resInsert = db
      .prepare(
        `INSERT INTO employees (
          national_id, personnel_code, full_name, mobile, province, department, extra_quota, is_blocked, block_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        nationalId,
        personnelCode,
        fullName,
        mobile,
        province,
        department,
        Number.isInteger(extraQuota) && extraQuota >= 0 ? extraQuota : 0,
        isBlocked ? 1 : 0,
        blockReason,
      );

    writeAuditLog({
      event_type: 'EMPLOYEE_ADDED',
      actor_type: 'admin',
      actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: `همکار ${fullName} به فهرست پرسنلی اضافه شد.`,
    });

    res.status(201).json({ id: Number(resInsert.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'کد ملی یا کد پرسنلی قبلاً در فهرست ثبت شده است.' });
  }
});

app.patch('/api/admin/employees/:id', requireAdmin, requirePermission('employees.update'), (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }

  const existing = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(id) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'رکورد همکار یافت نشد.' });
    return;
  }

  const isBlocked = req.body?.is_blocked !== undefined ? Boolean(req.body.is_blocked) : Boolean(existing.is_blocked);
  const blockReason =
    req.body?.block_reason !== undefined
      ? String(req.body.block_reason).trim().slice(0, 200)
      : String(existing.block_reason ?? '');
  const extraQuota =
    req.body?.extra_quota !== undefined
      ? Math.max(0, Math.min(10, Number(req.body.extra_quota)))
      : Number(existing.extra_quota ?? 0);

  db.prepare(
    `UPDATE employees SET is_blocked = ?, block_reason = ?, extra_quota = ? WHERE id = ?`,
  ).run(isBlocked ? 1 : 0, blockReason, extraQuota, id);

  writeAuditLog({
    event_type: 'EMPLOYEE_UPDATED',
    actor_type: 'admin',
    actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
    national_id_masked: maskNationalId(String(existing.national_id)),
    ip_address: ip,
    details: `وضعیت همکار ${existing.personnel_code} به‌روزرسانی شد (مسدود: ${isBlocked ? 'بله' : 'خیر'}، سهمیه اضافه: ${extraQuota}).`,
  });

  res.json({ ok: true });
});

app.post('/api/admin/employees/bulk', requireAdmin, requirePermission('employees.update'), (req, res) => {
  const ip = getClientIp(req);
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  const mode = req.body?.mode === 'upsert' ? 'upsert' : 'insert_only';
  const autoPadNationalId = Boolean(req.body?.auto_pad_national_id ?? true);

  if (!rows || rows.length === 0) {
    res.status(400).json({ error: 'هیچ ردیفی برای ورود دسته‌ای ارسال نشده است.' });
    return;
  }

  if (rows.length > 5000) {
    res.status(400).json({ error: 'حداکثر ۵۰۰۰ ردیف در هر نوبت بارگذاری مجاز است.' });
    return;
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const errors: Array<{ row: number; national_id: string; reason: string }> = [];

  const selectByNid = db.prepare(`SELECT id FROM employees WHERE national_id = ?`);
  const selectByPcode = db.prepare(`SELECT id, national_id FROM employees WHERE personnel_code = ?`);
  const insertStmt = db.prepare(`
    INSERT INTO employees (
      national_id, personnel_code, full_name, mobile, province, department, extra_quota, is_blocked, block_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE employees
    SET personnel_code = ?, full_name = ?, mobile = ?, province = ?, department = ?,
        extra_quota = ?, is_blocked = ?, block_reason = ?
    WHERE id = ?
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (let idx = 0; idx < rows.length; idx += 1) {
      const item = rows[idx] ?? {};
      const rowNum = Number(item.rowNumber ?? idx + 2);

      let nationalId = normalizeNationalId(String(item.national_id ?? ''));
      if (autoPadNationalId && /^\d{8,9}$/.test(nationalId)) {
        nationalId = nationalId.padStart(10, '0');
      }

      const personnelCode = normalizePersonnelCode(String(item.personnel_code ?? ''));
      const fullName = String(item.full_name ?? '').trim();
      const rawMobile = String(item.mobile ?? '').trim();
      const mobile = rawMobile ? normalizeMobile(rawMobile) : '';
      const province = String(item.province ?? '').trim();
      const department = String(item.department ?? '').trim();
      const extraQuotaRaw = Number(item.extra_quota ?? 0);
      const extraQuota =
        Number.isInteger(extraQuotaRaw) && extraQuotaRaw >= 0 && extraQuotaRaw <= 10
          ? extraQuotaRaw
          : 0;
      const isBlocked = Boolean(item.is_blocked);
      const blockReason = String(item.block_reason ?? '').trim().slice(0, 200);

      if (!isValidIranianNationalId(nationalId)) {
        errors.push({
          row: rowNum,
          national_id: nationalId || 'خالی',
          reason: 'کد ملی باید دقیقاً ۱۰ رقم باشد.',
        });
        skipped += 1;
        continue;
      }

      if (!personnelCode || !fullName) {
        errors.push({
          row: rowNum,
          national_id: nationalId,
          reason: 'کد پرسنلی و نام و نام خانوادگی الزامی است.',
        });
        skipped += 1;
        continue;
      }

      if (mobile && !isValidIranianMobile(mobile)) {
        errors.push({
          row: rowNum,
          national_id: nationalId,
          reason: 'فرمت شماره همراه صحیح نیست.',
        });
        skipped += 1;
        continue;
      }

      const existingByNid = selectByNid.get(nationalId) as { id: number } | undefined;
      const existingByPcode = selectByPcode.get(personnelCode) as
        | { id: number; national_id: string }
        | undefined;

      if (existingByPcode && (!existingByNid || existingByPcode.id !== existingByNid.id)) {
        errors.push({
          row: rowNum,
          national_id: nationalId,
          reason: `کد پرسنلی ${personnelCode} قبلاً به کد ملی دیگری اختصاص داده شده است.`,
        });
        skipped += 1;
        continue;
      }

      if (existingByNid) {
        if (mode === 'upsert') {
          updateStmt.run(
            personnelCode,
            fullName,
            mobile,
            province,
            department,
            extraQuota,
            isBlocked ? 1 : 0,
            blockReason,
            existingByNid.id,
          );
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        insertStmt.run(
          nationalId,
          personnelCode,
          fullName,
          mobile,
          province,
          department,
          extraQuota,
          isBlocked ? 1 : 0,
          blockReason,
        );
        inserted += 1;
      }
    }

    writeAuditLog({
      event_type: 'EMPLOYEES_BULK_IMPORT',
      actor_type: 'admin',
      actor_ref: `rows:${rows.length}`,
      ip_address: ip,
      details: `ورود دسته‌ای اکسل همکاران: ${inserted} افزوده، ${updated} به‌روزرسانی، ${skipped} رد شده.`,
    });

    db.exec('COMMIT');
    res.json({
      total: rows.length,
      inserted,
      updated,
      skipped,
      errors: errors.slice(0, 100),
    });
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Bulk import error:', err);
    res.status(500).json({ error: 'خطا در ورود دسته‌ای اطلاعات همکاران.' });
  }
});

app.delete('/api/admin/employees/:id', requireAdmin, requirePermission('employees.update'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }
  db.prepare(`DELETE FROM employees WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// Villas management (multi-villa scalability)
app.get('/api/admin/villas', requireAdmin, requireAnyPermission('villas.view', 'villas.update', 'bookings.create'), (_req, res) => {
  const rows = db.prepare(`SELECT * FROM villas ORDER BY id ASC`).all();
  res.json({ villas: rows.map(mapVillaRow) });
});

app.post('/api/admin/villas', requireAdmin, requirePermission('villas.update'), (req, res) => {
  const ip = getClientIp(req);
  const name = String(req.body?.name ?? '').trim().slice(0, 120);
  const subtitle = String(req.body?.subtitle ?? '').trim().slice(0, 200);
  const address = String(req.body?.address ?? '').trim().slice(0, 300);
  const distanceToHaram = String(req.body?.distance_to_haram ?? '').trim().slice(0, 100);
  const videoUrl = isSafeAssetUrl(req.body?.video_url) ? String(req.body.video_url).trim() : '';
  const locationUrl = isSafeAssetUrl(req.body?.location_url) ? String(req.body.location_url).trim() : '';
  const latitude = req.body?.latitude === '' || req.body?.latitude === null || req.body?.latitude === undefined ? null : Number(req.body.latitude);
  const longitude = req.body?.longitude === '' || req.body?.longitude === null || req.body?.longitude === undefined ? null : Number(req.body.longitude);
  if ((latitude === null) !== (longitude === null) || (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) || (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))) {
    res.status(400).json({ error: 'مختصات جغرافیایی معتبر نیست؛ عرض و طول جغرافیایی را با هم و در محدوده مجاز وارد کنید.' });
    return;
  }
  const capacity = Number(req.body?.capacity ?? 6);
  const bedrooms = Number(req.body?.bedrooms ?? 2);
  const areaSqm = Number(req.body?.area_sqm ?? 150);
  const amenities = Array.isArray(req.body?.amenities)
    ? req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean).slice(0, 40)
    : [];

  if (!name || !address) {
    res.status(400).json({ error: 'نام و نشانی اقامتگاه الزامی است.' });
    return;
  }
  if (
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > 50 ||
    !Number.isInteger(bedrooms) ||
    bedrooms < 1 ||
    bedrooms > 20 ||
    !Number.isInteger(areaSqm) ||
    areaSqm < 20 ||
    areaSqm > 5000
  ) {
    res.status(400).json({ error: 'مقادیر ظرفیت، تعداد خواب یا متراژ معتبر نیست.' });
    return;
  }

  const slug = `villa-${Date.now()}`;
  const defaultImg = isSafeAssetUrl(req.body?.image_url)
    ? req.body.image_url.trim()
    : '/src/assets/images/villa_firoozeh_exterior_1796632182868.jpg';
  const incomingGallery = Array.isArray(req.body?.gallery)
    ? req.body.gallery.slice(0, 3).map((u: unknown) => (isSafeAssetUrl(u) ? String(u).trim() : ''))
    : [];
  const defaultGallery = incomingGallery.some(Boolean)
    ? [
        incomingGallery[0] || defaultImg,
        incomingGallery[1] || '/src/assets/images/villa_interior_living_1796632183843.jpg',
        incomingGallery[2] || '/src/assets/images/villa_suite_bedroom_1796632183990.jpg',
      ]
    : [
        defaultImg,
        '/src/assets/images/villa_interior_living_1796632183843.jpg',
        '/src/assets/images/villa_suite_bedroom_1796632183990.jpg',
      ];

  const insertRes = db
    .prepare(
      `INSERT INTO villas (
        slug, name, subtitle, address, distance_to_haram, location_url, latitude, longitude,
        capacity, bedrooms, area_sqm, amenities_json, image_url, gallery_json, video_url, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      slug,
      name,
      subtitle,
      address,
      distanceToHaram,
      locationUrl,
      latitude,
      longitude,
      capacity,
      bedrooms,
      areaSqm,
      JSON.stringify(amenities),
      defaultImg,
      JSON.stringify(defaultGallery),
      videoUrl,
    );

  writeAuditLog({
    event_type: 'VILLA_CREATED',
    actor_type: 'admin',
    actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
    ip_address: ip,
    details: `اقامتگاه جدید «${name}» به سامانه اضافه شد.`,
  });

  res.status(201).json({ id: Number(insertRes.lastInsertRowid) });
});

app.put('/api/admin/villas/:id', requireAdmin, requirePermission('villas.update'), (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }

  const existing = db.prepare(`SELECT * FROM villas WHERE id = ?`).get(id) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'اقامتگاه یافت نشد.' });
    return;
  }

  const name = String(req.body?.name ?? existing.name).trim().slice(0, 120);
  const subtitle = String(req.body?.subtitle ?? existing.subtitle).trim().slice(0, 200);
  const address = String(req.body?.address ?? existing.address).trim().slice(0, 300);
  const distanceToHaram = String(req.body?.distance_to_haram ?? existing.distance_to_haram)
    .trim()
    .slice(0, 100);
  const videoUrl = req.body?.video_url !== undefined
    ? (isSafeAssetUrl(req.body.video_url) ? String(req.body.video_url).trim() : '')
    : String(existing.video_url ?? '');
  const locationUrl = req.body?.location_url !== undefined
    ? (isSafeAssetUrl(req.body.location_url) ? String(req.body.location_url).trim() : '')
    : String(existing.location_url ?? '');
  const latitude = req.body?.latitude !== undefined
    ? (req.body.latitude === '' || req.body.latitude === null ? null : Number(req.body.latitude))
    : (existing.latitude === null || existing.latitude === undefined ? null : Number(existing.latitude));
  const longitude = req.body?.longitude !== undefined
    ? (req.body.longitude === '' || req.body.longitude === null ? null : Number(req.body.longitude))
    : (existing.longitude === null || existing.longitude === undefined ? null : Number(existing.longitude));
  if ((latitude === null) !== (longitude === null) || (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) || (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))) {
    res.status(400).json({ error: 'مختصات جغرافیایی معتبر نیست؛ عرض و طول جغرافیایی را با هم و در محدوده مجاز وارد کنید.' });
    return;
  }
  const capacity = Number(req.body?.capacity ?? existing.capacity);
  const bedrooms = Number(req.body?.bedrooms ?? existing.bedrooms);
  const areaSqm = Number(req.body?.area_sqm ?? existing.area_sqm);

  if (
    !name ||
    !address ||
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > 50 ||
    !Number.isInteger(bedrooms) ||
    bedrooms < 1 ||
    bedrooms > 20 ||
    !Number.isInteger(areaSqm) ||
    areaSqm < 20 ||
    areaSqm > 5000
  ) {
    res.status(400).json({ error: 'مشخصات یا ظرفیت اقامتگاه معتبر نیست.' });
    return;
  }

  const isActive =
    req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
  const amenitiesJson = Array.isArray(req.body?.amenities)
    ? JSON.stringify(
        req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean).slice(0, 40),
      )
    : String(existing.amenities_json);
  const imageUrl = isSafeAssetUrl(req.body?.image_url)
    ? req.body.image_url.trim()
    : String(existing.image_url);
  const galleryJson = Array.isArray(req.body?.gallery)
    ? JSON.stringify(
        req.body.gallery.slice(0, 3).map((u: unknown) => (isSafeAssetUrl(u) ? String(u).trim() : '')),
      )
    : String(existing.gallery_json);

  db.prepare(
    `UPDATE villas
     SET name = ?, subtitle = ?, address = ?, distance_to_haram = ?, location_url = ?, latitude = ?, longitude = ?,
         capacity = ?, bedrooms = ?, area_sqm = ?, amenities_json = ?,
         image_url = ?, gallery_json = ?, video_url = ?, is_active = ?
     WHERE id = ?`,
  ).run(
    name,
    subtitle,
    address,
    distanceToHaram,
    locationUrl,
    latitude,
    longitude,
    capacity,
    bedrooms,
    areaSqm,
    amenitiesJson,
    imageUrl,
    galleryJson,
    videoUrl,
    isActive,
    id,
  );

  writeAuditLog({
    event_type: 'VILLA_UPDATED',
    actor_type: 'admin',
    actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
    ip_address: ip,
    details: `مشخصات و تصاویر اقامتگاه «${name}» به‌روزرسانی شد.`,
  });

  res.json({ ok: true });
});

app.get('/api/admin/audit-logs', requireAdmin, requirePermission('security.view'), (_req, res) => {
  const logs = db
    .prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300`)
    .all();
  res.json({ logs });
});

app.get(
  '/api/admin/export/full-json',
  requireAdmin,
  requirePermission('exports.data'),
  (req, res) => {
    const ip = getClientIp(req);
    const payload = {
      schema_version: 3,
      exported_at: new Date().toISOString(),
      settings: getSettings(),
      villas: db.prepare(`SELECT * FROM villas ORDER BY id ASC`).all().map(mapVillaRow),
      stay_packages: db.prepare(`SELECT * FROM stay_packages ORDER BY checkin_iso ASC, id ASC`).all(),
      bookings: db
        .prepare(
          `SELECT b.*, v.name AS villa_name
           FROM bookings b
           JOIN villas v ON v.id = b.villa_id
           ORDER BY b.id DESC`,
        )
        .all(),
      employees: db
        .prepare(`SELECT * FROM employees ORDER BY id DESC`)
        .all()
        .map((r) => ({ ...r, is_blocked: Boolean(r.is_blocked) })),
      quota_exceptions: db
        .prepare(`SELECT * FROM quota_exceptions ORDER BY id DESC`)
        .all()
        .map((r: Record<string, any>) => ({ ...r, is_active: Boolean(r.is_active) })),
      blackouts: db.prepare(`SELECT * FROM blackout_dates ORDER BY start_iso DESC`).all(),
      audit_logs: db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000`).all(),
    };

    writeAuditLog({
      event_type: 'FULL_JSON_BACKUP_EXPORTED',
      actor_type: 'admin',
      actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
      ip_address: ip,
      details: 'نسخه پشتیبان کامل اطلاعات سامانه (JSON) دریافت شد.',
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mashhad-villa-backup-${getTodayTehranJalali().iso}.json"`,
    );
    res.send(JSON.stringify(payload, null, 2));
  },
);

app.post(
  '/api/admin/import/restore-json',
  requireAdmin,
  requirePermission('exports.restore'),
  (req, res) => {
    const ip = getClientIp(req);
    const actor = req.adminUser!;
    const backup = req.body?.backup;

    if (
      !backup ||
      typeof backup !== 'object' ||
      !Array.isArray(backup.villas) ||
      !Array.isArray(backup.bookings) ||
      !Array.isArray(backup.employees) ||
      !Array.isArray(backup.blackouts)
    ) {
      res.status(400).json({ error: 'ساختار فایل پشتیبان JSON معتبر نیست.' });
      return;
    }

    if (backup.villas.length === 0) {
      res.status(400).json({ error: 'فایل پشتیبان فاقد اطلاعات اقامتگاه است و بازیابی مجاز نیست.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`DELETE FROM bookings`).run();
      db.prepare(`DELETE FROM stay_packages`).run();
      db.prepare(`DELETE FROM blackout_dates`).run();
      db.prepare(`DELETE FROM quota_exceptions`).run();
      db.prepare(`DELETE FROM employees`).run();
      db.prepare(`DELETE FROM villas`).run();

      const insertVilla = db.prepare(`
        INSERT INTO villas (
          id, slug, name, subtitle, address, distance_to_haram, location_url, latitude, longitude,
          capacity, bedrooms, area_sqm, amenities_json, image_url, gallery_json, video_url, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const v of backup.villas) {
        insertVilla.run(
          Number(v.id),
          String(v.slug || `villa-${v.id}`),
          String(v.name),
          String(v.subtitle ?? ''),
          String(v.address ?? ''),
          String(v.distance_to_haram ?? ''),
          isSafeAssetUrl(v.location_url) ? String(v.location_url) : '',
          v.latitude === null || v.latitude === undefined || v.latitude === '' ? null : Number(v.latitude),
          v.longitude === null || v.longitude === undefined || v.longitude === '' ? null : Number(v.longitude),
          Math.max(1, Number(v.capacity || 6)),
          Math.max(1, Number(v.bedrooms || 2)),
          Math.max(20, Number(v.area_sqm || 150)),
          JSON.stringify(Array.isArray(v.amenities) ? v.amenities : []),
          isSafeAssetUrl(v.image_url) ? v.image_url : '',
          JSON.stringify(Array.isArray(v.gallery) ? v.gallery.slice(0, 3).map((u: unknown) => (isSafeAssetUrl(u) ? String(u) : '')) : []),
          isSafeAssetUrl(v.video_url) ? String(v.video_url) : '',
          v.is_active === false || v.is_active === 0 ? 0 : 1,
          String(v.created_at || new Date().toISOString()),
        );
      }

      const backupPackages = Array.isArray(backup.stay_packages) ? backup.stay_packages : [];
      const insertPackage = db.prepare(`
        INSERT INTO stay_packages (
          id, jalali_year, title, checkin_jalali, checkout_jalali,
          checkin_iso, checkout_iso, nights, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of backupPackages) {
        insertPackage.run(
          Number(p.id),
          Number(p.jalali_year),
          String(p.title),
          String(p.checkin_jalali),
          String(p.checkout_jalali),
          String(p.checkin_iso),
          String(p.checkout_iso),
          Number(p.nights),
          p.status === 'open' ? 'open' : 'closed',
          String(p.created_by ?? 'backup'),
          String(p.created_at || new Date().toISOString()),
          String(p.updated_at || new Date().toISOString()),
        );
      }

      const insertEmp = db.prepare(`
        INSERT INTO employees (
          national_id, personnel_code, full_name, mobile, province, department, extra_quota, is_blocked, block_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const e of backup.employees) {
        insertEmp.run(
          normalizeNationalId(String(e.national_id)),
          normalizePersonnelCode(String(e.personnel_code)),
          String(e.full_name),
          String(e.mobile ?? ''),
          String(e.province ?? ''),
          String(e.department ?? ''),
          Math.max(0, Number(e.extra_quota || 0)),
          e.is_blocked ? 1 : 0,
          String(e.block_reason ?? ''),
          String(e.created_at || new Date().toISOString()),
        );
      }

      const insertBlackout = db.prepare(`
        INSERT INTO blackout_dates (
          villa_id, start_iso, end_iso, start_jalali, end_jalali, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const b of backup.blackouts) {
        insertBlackout.run(
          b.villa_id ? Number(b.villa_id) : null,
          String(b.start_iso),
          String(b.end_iso),
          String(b.start_jalali),
          String(b.end_jalali),
          String(b.reason ?? ''),
          String(b.created_at || new Date().toISOString()),
        );
      }

      const insertBooking = db.prepare(`
        INSERT INTO bookings (
          tracking_code, package_id, villa_id, jalali_year, checkin_jalali, checkout_jalali,
          checkin_iso, checkout_iso, nights, full_name, national_id, personnel_code,
          mobile, province, department, guests_count, companion_names, companion_national_ids, notes,
          status, cancel_reason, client_ip, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const bk of backup.bookings) {
        const st = ALL_BOOKING_STATUSES.includes(bk.status) ? bk.status : 'confirmed';
        insertBooking.run(
          String(bk.tracking_code),
          bk.package_id === null || bk.package_id === undefined ? null : Number(bk.package_id),
          Number(bk.villa_id),
          Number(bk.jalali_year),
          String(bk.checkin_jalali),
          String(bk.checkout_jalali),
          String(bk.checkin_iso),
          String(bk.checkout_iso),
          Number(bk.nights),
          String(bk.full_name),
          normalizeNationalId(String(bk.national_id)),
          normalizePersonnelCode(String(bk.personnel_code)),
          String(bk.mobile),
          String(bk.province),
          String(bk.department ?? ''),
          Number(bk.guests_count || 1),
          String(bk.companion_names ?? ''),
          String(bk.companion_national_ids ?? ''),
          String(bk.notes ?? ''),
          st,
          bk.cancel_reason ? String(bk.cancel_reason) : null,
          String(bk.client_ip ?? ''),
          String(bk.created_at || new Date().toISOString()),
          String(bk.updated_at || new Date().toISOString()),
        );
      }

      if (Array.isArray(backup.quota_exceptions)) {
        const insertEx = db.prepare(`
          INSERT INTO quota_exceptions (
            national_id, personnel_code, full_name, jalali_year, exception_type,
            delta_quota, reason, granted_by, is_active, revoked_reason, revoked_by, revoked_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const ex of backup.quota_exceptions) {
          insertEx.run(
            normalizeNationalId(String(ex.national_id)),
            String(ex.personnel_code ?? ''),
            String(ex.full_name ?? ''),
            Number(ex.jalali_year),
            ['extra_quota', 'unblock', 'whitelist_bypass'].includes(ex.exception_type)
              ? ex.exception_type
              : 'extra_quota',
            Number(ex.delta_quota || 0),
            String(ex.reason || 'بازیابی از پشتیبان'),
            String(ex.granted_by || 'backup'),
            ex.is_active ? 1 : 0,
            ex.revoked_reason ? String(ex.revoked_reason) : null,
            ex.revoked_by ? String(ex.revoked_by) : null,
            ex.revoked_at ? String(ex.revoked_at) : null,
            String(ex.created_at || new Date().toISOString()),
          );
        }
      }

      if (backup.settings && typeof backup.settings === 'object') {
        const backupSettings = backup.settings as Record<string, unknown>;
        const upsertSetting = db.prepare(`
          INSERT INTO settings (key, value_json, updated_at)
          VALUES (?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = datetime('now')
        `);
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (Object.prototype.hasOwnProperty.call(backupSettings, key)) {
            upsertSetting.run(key, JSON.stringify(backupSettings[key]));
          }
        }
      }

      const integrity = db.prepare(`PRAGMA integrity_check`).get() as Record<string, string> | undefined;
      if (!integrity || Object.values(integrity)[0] !== 'ok') {
        throw new Error('Database integrity check failed after restore');
      }

      writeAuditLog({
        event_type: 'SYSTEM_BACKUP_RESTORED',
        actor_type: 'admin',
        actor_ref: `${actor.username} (${actor.role})`,
        ip_address: ip,
        details: `پشتیبان کامل سامانه بازیابی شد (${backup.bookings.length} رزرو، ${backup.employees.length} همکار، ${backup.villas.length} اقامتگاه).`,
      });

      db.exec('COMMIT');

      res.json({
        ok: true,
        restored: {
          villas: backup.villas.length,
          bookings: backup.bookings.length,
          employees: backup.employees.length,
          blackouts: backup.blackouts.length,
          stay_packages: backupPackages.length,
        },
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      console.error('Restore backup error:', err);
      res.status(400).json({ error: 'خطا در بازیابی اطلاعات فایل پشتیبان؛ هیچ تغییری اعمال نشد.' });
    }
  },
);

app.get(
  '/api/admin/export/project-zip',
  requireAdmin,
  requirePermission('exports.project'),
  async (req, res) => {
    const ip = getClientIp(req);
    try {
      const rootDir = path.resolve(process.cwd());
      const zip = new JSZip();

      const allowedRootFiles = [
        'package.json',
        'bun.lock',
        'tsconfig.json',
        'vite.config.ts',
        'index.html',
        'metadata.json',
        '.env.example',
        '.gitignore',
        'server.ts',
        'README.md',
      ];

      for (const rel of allowedRootFiles) {
        const fullPath = path.resolve(rootDir, rel);
        if (
          fullPath.startsWith(rootDir + path.sep) &&
          fs.existsSync(fullPath) &&
          fs.statSync(fullPath).isFile()
        ) {
          zip.file(rel, fs.readFileSync(fullPath));
        }
      }

      const addDirectorySafe = (relDir: string) => {
        const absDir = path.resolve(rootDir, relDir);
        if (!absDir.startsWith(rootDir + path.sep) || !fs.existsSync(absDir)) return;
        const entries = fs.readdirSync(absDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.')) continue;
          const childRel = path.posix.join(relDir, entry.name);
          const childAbs = path.resolve(rootDir, childRel);
          if (!childAbs.startsWith(rootDir + path.sep)) continue;
          if (entry.isDirectory()) {
            addDirectorySafe(childRel);
          } else if (entry.isFile()) {
            zip.file(childRel, fs.readFileSync(childAbs));
          }
        }
      };

      addDirectorySafe('server');
      addDirectorySafe('src');
      addDirectorySafe('tests');
      addDirectorySafe('docs');
      addDirectorySafe('data/uploads');

      if (!zip.file('README.md')) {
        zip.file(
          'README.md',
          `# سامانه جامع رزرو و مدیریت اقامتگاه‌ها

## قوانین یکپارچه سهمیه و وضعیت رزرو
- **محاسبه سال سهمیه:** سال شمسی هر رزرو دقیقاً بر اساس **تاریخ ورود** تعیین می‌شود.
- **وضعیت‌های اشغال‌کننده سهمیه سالانه:** در انتظار تایید (\`pending\`)، تایید شده (\`confirmed\`)، ورود انجام‌شده (\`checked_in\`)، اقامت تکمیل‌شده (\`completed\`).
- **وضعیت‌های آزادکننده سهمیه و تاریخ:** لغو شده (\`cancelled\`) و رد شده (\`rejected\`).

## راه‌اندازی
\`\`\`bash
npm install
cp .env.example .env
npm run build
npm start
\`\`\`
`,
        );
      }

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      writeAuditLog({
        event_type: 'PROJECT_SOURCE_ZIP_EXPORTED',
        actor_type: 'admin',
        actor_ref: `${req.adminUser!.username} (${req.adminUser!.role})`,
        ip_address: ip,
        details: 'بسته کامل سورس پروژه (ZIP) توسط مدیر دریافت شد.',
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="mashhad-reservation-FULL-SOURCE.zip"',
      );
      res.send(buffer);
    } catch (err) {
      console.error('Project ZIP export error:', err);
      res.status(500).json({ error: 'خطا در آماده‌سازی فایل فشرده پروژه.' });
    }
  },
);

// Global JSON error fallback so internal stack traces never leak to clients
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error('Unhandled Express error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'خطای داخلی سرور رخ داد. لطفاً مجدداً تلاش کنید.' });
  },
);

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

// ---------- VITE / STATIC SERVING ----------

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  if (process.env.NODE_ENV === 'production' && (process.env.SESSION_SECRET?.trim().length ?? 0) < 32) {
    throw new Error('Production requires SESSION_SECRET with at least 32 characters.');
  }
  if (process.env.NODE_ENV === 'production' && !isAdminConfigured()) {
    throw new Error('Production requires ADMIN_PASSCODE for the initial administrator setup, or an existing administrator account.');
  }
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    // Express 4 catch-all syntax; '/{*splat}' is Express 5 syntax.
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Mashhad Villa Booking server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
