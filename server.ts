import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import {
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
  claimInitialAdminPassword,
  createRateLimiter,
  getClientIp,
  getEnvPasscode,
  isAdminConfigured,
  issueAdminToken,
  requireAdmin,
  updateAdminPasswordInDb,
  verifyAdminPassword,
} from './server/auth.ts';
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
  isValidIranianMobile,
  isValidIranianNationalId,
  maskMobile,
  maskNationalId,
  normalizeDigits,
  normalizeMobile,
  normalizeNationalId,
  normalizePersonnelCode,
} from './src/shared/validation.ts';
import type {
  AdminBookingRecord,
  AdminStats,
  BookingPublicReceipt,
  BookingStatus,
  SiteContent,
  SystemSettings,
} from './src/shared/types.ts';

dotenv.config();
initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Security headers suitable for iframe hosting
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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
  const rand = crypto.randomInt(100000, 999999);
  return `MSH-${jalaliYear}-${rand}`;
}

function toPublicReceipt(
  row: Record<string, any>,
  villa: Record<string, any>,
  settings: SystemSettings,
): BookingPublicReceipt {
  return {
    tracking_code: String(row.tracking_code),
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
    notes: String(row.notes ?? ''),
    status: row.status as BookingStatus,
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    checkin_time: settings.checkin_time,
    checkout_time: settings.checkout_time,
    created_at: String(row.created_at),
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
         AND status IN ('confirmed', 'pending', 'checked_in')
         AND id != ?
         AND checkin_iso < ?
         AND checkout_iso > ?
       LIMIT 1`
    : `SELECT id FROM bookings
       WHERE villa_id = ?
         AND status IN ('confirmed', 'pending', 'checked_in')
         AND id != ?
         AND checkin_iso <= ?
         AND checkout_iso >= ?
       LIMIT 1`;

  const existingBooking = db
    .prepare(bookingOverlapSql)
    .get(villaId, excludeBookingId ?? -1, checkoutIso, checkinIso);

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

app.get('/api/availability', (req, res) => {
  const villaId = Number(req.query.villaId || 1);
  const today = getTodayTehranJalali();
  const year = Number(req.query.year || today.jy);

  if (!Number.isInteger(villaId) || villaId <= 0 || !Number.isInteger(year) || year < 1400 || year > 1450) {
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
         AND status IN ('confirmed', 'pending', 'checked_in')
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
    res.status(400).json({ eligible: false, error: 'کد ملی وارد شده معتبر نیست.' });
    return;
  }

  const emp = db
    .prepare(`SELECT * FROM employees WHERE national_id = ?`)
    .get(nationalId) as Record<string, any> | undefined;

  if (emp && Boolean(emp.is_blocked)) {
    res.json({
      eligible: false,
      reason: emp.block_reason || 'امکان ثبت رزرو برای این کد ملی با دستور مدیریت مسدود شده است.',
    });
    return;
  }

  if (settings.enforce_whitelist) {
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

  const allowedQuota = settings.max_bookings_per_year + (emp ? Number(emp.extra_quota || 0) : 0);
  const existingByNid = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM bookings
       WHERE jalali_year = ? AND national_id = ? AND status IN ('confirmed', 'pending', 'checked_in', 'completed')`,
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
         WHERE jalali_year = ? AND personnel_code = ? AND status IN ('confirmed', 'pending', 'checked_in', 'completed')`,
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
  const villaId = Number(body.villa_id);
  const checkinJalaliInput = normalizeDigits(String(body.checkin_jalali ?? '')).trim();
  const requestedNights = Number(body.nights ?? settings.default_nights);
  const fullName = String(body.full_name ?? '').trim();
  const nationalId = normalizeNationalId(String(body.national_id ?? ''));
  const personnelCode = normalizePersonnelCode(String(body.personnel_code ?? ''));
  const mobile = normalizeMobile(String(body.mobile ?? ''));
  const province = String(body.province ?? '').trim();
  const department = String(body.department ?? '').trim();
  const guestsCount = Number(body.guests_count ?? 1);
  const companionNames = String(body.companion_names ?? '').trim().slice(0, 400);
  const notes = String(body.notes ?? '').trim().slice(0, 400);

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

  const effectiveNights = settings.allow_custom_nights
    ? requestedNights
    : settings.default_nights;

  if (
    !Number.isInteger(effectiveNights) ||
    effectiveNights < (settings.allow_custom_nights ? settings.min_nights : settings.default_nights) ||
    effectiveNights > (settings.allow_custom_nights ? settings.max_nights : settings.default_nights)
  ) {
    res.status(400).json({ error: 'مدت اقامت انتخاب‌شده با ضوابط فعلی سامانه مطابقت ندارد.' });
    return;
  }

  if (fullName.length < 3 || fullName.length > 80) {
    res.status(400).json({ error: 'لطفاً نام و نام خانوادگی کامل را وارد کنید.' });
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
    res.status(400).json({ error: 'کد ملی وارد شده معتبر نیست (الگوریتم ۱۰ رقمی صحیح نمی‌باشد).' });
    return;
  }

  if (personnelCode.length < 2 || personnelCode.length > 30) {
    res.status(400).json({ error: 'لطفاً کد پرسنلی معتبر وارد نمایید.' });
    return;
  }

  if (!isValidIranianMobile(mobile)) {
    res.status(400).json({ error: 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.' });
    return;
  }

  if (!province || province.length > 60) {
    res.status(400).json({ error: 'لطفاً استان محل خدمت را انتخاب نمایید.' });
    return;
  }

  const checkinIso = jalaliToIso(parsedCheckin.jy, parsedCheckin.jm, parsedCheckin.jd);
  const checkoutIso = addDaysIso(checkinIso, effectiveNights);
  const checkoutJ = isoToJalali(checkoutIso);
  const checkoutJalali = formatJalaliString(checkoutJ.jy, checkoutJ.jm, checkoutJ.jd);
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

  // 2. Atomic Transaction (Anti-Bypass + Race-Condition Proof)
  db.exec('BEGIN IMMEDIATE');
  try {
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

    // Check employee whitelist / blocklist
    const employeeByNid = db
      .prepare(`SELECT * FROM employees WHERE national_id = ?`)
      .get(nationalId) as Record<string, any> | undefined;

    if (employeeByNid && Boolean(employeeByNid.is_blocked)) {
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

    if (settings.enforce_whitelist) {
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

    const allowedQuota =
      settings.max_bookings_per_year + (employeeByNid ? Number(employeeByNid.extra_quota || 0) : 0);

    // Anti-bypass check 1: National ID quota for Jalali Year
    const nidCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM bookings
           WHERE jalali_year = ? AND national_id = ?
             AND status IN ('confirmed', 'pending', 'checked_in', 'completed')`,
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
        error: `همکار گرامی، سهمیه سال ${toPersianDigits(jalaliYear)} برای این کد ملی (حداکثر ${toPersianDigits(allowedQuota)} نوبت) قبلاً ثبت شده است و امکان رزرو مجدد وجود ندارد.`,
      });
      return;
    }

    // Anti-bypass check 2: Personnel code quota
    if (settings.quota_scope === 'national_id_and_personnel') {
      const pcodeCount = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM bookings
             WHERE jalali_year = ? AND personnel_code = ?
               AND status IN ('confirmed', 'pending', 'checked_in', 'completed')`,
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
               AND status IN ('confirmed', 'pending', 'checked_in', 'completed')`,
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
          error: `با این شماره همراه در سال ${toPersianDigits(jalaliYear)} قبلاً رزرو ثبت شده است.`,
        });
        return;
      }
    }

    // Check overlap with existing bookings or blackout dates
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

    const initialStatus: BookingStatus = settings.auto_approve ? 'confirmed' : 'pending';

    const insertRes = db
      .prepare(
        `INSERT INTO bookings (
          tracking_code, villa_id, jalali_year,
          checkin_jalali, checkout_jalali, checkin_iso, checkout_iso, nights,
          full_name, national_id, personnel_code, mobile, province, department,
          guests_count, companion_names, notes, status, client_ip
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trackingCode,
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
        notes,
        initialStatus,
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
      details: `رزرو ${effectiveNights} شب از ${checkinJalaliInput} تا ${checkoutJalali} (${province}) با وضعیت ${initialStatus} ثبت شد.`,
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
    res.status(400).json({ error: 'کد ملی وارد شده معتبر نیست.' });
    return;
  }

  if (!trackingCode && !isValidIranianMobile(mobile)) {
    res.status(400).json({
      error: 'برای حفظ حریم خصوصی، لطفاً در کنار کد ملی، کد رهگیری یا شماره همراه ثبت‌شده را وارد نمایید.',
    });
    return;
  }

  let rows: Record<string, any>[] = [];
  if (trackingCode) {
    rows = db
      .prepare(`SELECT * FROM bookings WHERE national_id = ? AND tracking_code = ? ORDER BY id DESC`)
      .all(nationalId, trackingCode);
  } else {
    rows = db
      .prepare(`SELECT * FROM bookings WHERE national_id = ? AND mobile = ? ORDER BY id DESC`)
      .all(nationalId, mobile);
  }

  if (rows.length === 0) {
    res.status(404).json({ error: 'رزروی با این مشخصات یافت نشد.' });
    return;
  }

  const results = rows.map((row) => {
    const villa = db.prepare(`SELECT * FROM villas WHERE id = ?`).get(Number(row.villa_id)) as Record<
      string,
      any
    >;
    return toPublicReceipt(row, villa, settings);
  });

  res.json({ bookings: results });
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

    if (row.status === 'cancelled' || row.status === 'completed' || row.status === 'checked_in') {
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
    res.status(409).json({ error: 'گذرواژه مدیریت قبلاً تنظیم شده است.' });
    return;
  }

  const password = String(req.body?.password ?? '');
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'گذرواژه مدیر باید حداقل ۸ کاراکتر باشد.' });
    return;
  }

  const ok = claimInitialAdminPassword(password, ip);
  if (!ok) {
    res.status(409).json({ error: 'گذرواژه قبلاً توسط مدیر ثبت شده است.' });
    return;
  }

  const session = issueAdminToken();
  res.json(session);
});

app.post('/api/admin/auth/login', loginLimiter, (req, res) => {
  const ip = getClientIp(req);
  if (!isAdminConfigured()) {
    res.status(400).json({ error: 'ابتدا گذرواژه اولیه مدیر را تعریف کنید.' });
    return;
  }

  const password = String(req.body?.password ?? '');
  if (!verifyAdminPassword(password)) {
    writeAuditLog({
      event_type: 'ADMIN_LOGIN_FAILED',
      actor_type: 'admin',
      actor_ref: 'login',
      ip_address: ip,
      details: 'تلاش ناموفق ورود به پنل مدیریت.',
    });
    res.status(401).json({ error: 'گذرواژه وارد شده صحیح نیست.' });
    return;
  }

  writeAuditLog({
    event_type: 'ADMIN_LOGIN_SUCCESS',
    actor_type: 'admin',
    actor_ref: 'admin',
    ip_address: ip,
    details: 'ورود موفق به پنل مدیریت.',
  });

  const session = issueAdminToken();
  res.json(session);
});

app.post('/api/admin/auth/change-password', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
  if (getEnvPasscode()) {
    res.status(400).json({
      error: 'گذرواژه از طریق متغیر محیطی ADMIN_PASSCODE مدیریت می‌شود و در سرور قابل تغییر نیست.',
    });
    return;
  }

  const currentPassword = String(req.body?.current_password ?? '');
  const newPassword = String(req.body?.new_password ?? '');

  if (!verifyAdminPassword(currentPassword)) {
    res.status(401).json({ error: 'گذرواژه فعلی صحیح نیست.' });
    return;
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'گذرواژه جدید باید حداقل ۸ کاراکتر باشد.' });
    return;
  }

  updateAdminPasswordInDb(newPassword, ip);
  res.json({ ok: true });
});

// ---------- ADMIN PROTECTED ENDPOINTS ----------

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const today = getTodayTehranJalali();
  const year = Number(req.query.year || today.jy);

  const allYear = db
    .prepare(`SELECT * FROM bookings WHERE jalali_year = ?`)
    .all(year) as Record<string, any>[];

  const activeBookings = allYear.filter((b) => b.status !== 'cancelled');
  const confirmed = allYear.filter((b) => b.status === 'confirmed' || b.status === 'checked_in' || b.status === 'completed');
  const pending = allYear.filter((b) => b.status === 'pending');
  const cancelled = allYear.filter((b) => b.status === 'cancelled');

  const occupiedNights = activeBookings.reduce((sum, b) => sum + Number(b.nights), 0);
  const activeVillasCount = Math.max(
    1,
    (db.prepare(`SELECT COUNT(*) AS cnt FROM villas WHERE is_active = 1`).get() as { cnt: number }).cnt,
  );
  const totalCapacityNights = 365 * activeVillasCount;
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
    occupied_nights_current_year: occupiedNights,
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

app.get('/api/admin/bookings', requireAdmin, (req, res) => {
  const year = req.query.year ? Number(req.query.year) : null;
  const status = req.query.status ? String(req.query.status) : 'all';
  const villaId = req.query.villaId ? Number(req.query.villaId) : null;
  const search = normalizeDigits(String(req.query.search ?? '')).trim().toLowerCase();

  const conditions: string[] = ['1=1'];
  const params: Array<string | number> = [];

  if (year && Number.isInteger(year)) {
    conditions.push('b.jalali_year = ?');
    params.push(year);
  }
  if (status && status !== 'all') {
    conditions.push('b.status = ?');
    params.push(status);
  }
  if (villaId && Number.isInteger(villaId)) {
    conditions.push('b.villa_id = ?');
    params.push(villaId);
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

app.patch('/api/admin/bookings/:id/status', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const newStatus = String(req.body?.status ?? '') as BookingStatus;
  const cancelReason = req.body?.cancel_reason ? String(req.body.cancel_reason).trim().slice(0, 250) : null;
  const ip = getClientIp(req);

  const validStatuses: BookingStatus[] = ['confirmed', 'pending', 'cancelled', 'checked_in', 'completed'];
  if (!Number.isInteger(id) || id <= 0 || !validStatuses.includes(newStatus)) {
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

    // If reactivating a cancelled booking, verify no date conflict!
    if (existing.status === 'cancelled' && newStatus !== 'cancelled') {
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

    db.prepare(
      `UPDATE bookings
       SET status = ?, cancel_reason = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(newStatus, newStatus === 'cancelled' ? cancelReason : null, id);

    writeAuditLog({
      event_type: 'ADMIN_BOOKING_STATUS_CHANGED',
      actor_type: 'admin',
      actor_ref: String(existing.tracking_code),
      national_id_masked: maskNationalId(String(existing.national_id)),
      ip_address: ip,
      details: `وضعیت رزرو از ${existing.status} به ${newStatus} تغییر یافت.${cancelReason ? ` دلیل: ${cancelReason}` : ''}`,
    });

    db.exec('COMMIT');
  res.json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Admin status change error:', err);
    res.status(500).json({ error: 'خطا در به‌روزرسانی وضعیت رزرو.' });
  }
});

app.put('/api/admin/bookings/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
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
    const nights = req.body?.nights !== undefined ? Number(req.body.nights) : Number(existing.nights);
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

    if (existing.status !== 'cancelled') {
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
      actor_ref: String(existing.tracking_code),
      national_id_masked: maskNationalId(String(existing.national_id)),
      ip_address: ip,
      details: `رزرو به تاریخ ${checkinJalali} تا ${checkoutJalali} (${nights} شب) ویرایش شد.`,
    });

    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Reschedule error:', err);
    res.status(500).json({ error: 'خطا در ویرایش رزرو.' });
  }
});

app.get('/api/admin/settings', requireAdmin, (_req, res) => {
  res.json({ settings: getSettings() });
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
  const body = req.body ?? {};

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
    if (Number.isInteger(n) && n >= 7 && n <= 730) patch.booking_horizon_days = n;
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
  if (body.site_content && typeof body.site_content === 'object') {
    const currentContent = getSettings().site_content;
    const incoming = body.site_content as Record<string, unknown>;
    const sanitized: SiteContent = { ...currentContent };

    for (const key of Object.keys(DEFAULT_SITE_CONTENT) as Array<keyof SiteContent>) {
      if (key === 'rules_items') continue;
      if (key === 'hero_image_url') {
        if (isSafeAssetUrl(incoming.hero_image_url)) {
          sanitized.hero_image_url = incoming.hero_image_url.trim();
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
        .slice(0, 20)
        .map((r: any, idx: number) => ({
          num: String(r?.num ?? toPersianDigits(String(idx + 1).padStart(2, '0'))).trim().slice(0, 10),
          title: String(r?.title ?? '').trim().slice(0, 160),
          desc: String(r?.desc ?? '').trim().slice(0, 600),
        }))
        .filter((r) => r.title.length > 0 && r.desc.length > 0);
      if (cleanedRules.length > 0) {
        sanitized.rules_items = cleanedRules;
      }
    }
    patch.site_content = sanitized;
  }

  const updated = updateSettings(patch);
  writeAuditLog({
    event_type: 'SETTINGS_UPDATED',
    actor_type: 'admin',
    actor_ref: 'admin',
    ip_address: ip,
    details: 'تنظیمات و محتوای سامانه از پنل مدیریت به‌روزرسانی شد.',
  });

  res.json({ settings: updated });
});

app.post('/api/admin/upload-image', requireAdmin, (req, res) => {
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

  writeAuditLog({
    event_type: 'ADMIN_IMAGE_UPLOADED',
    actor_type: 'admin',
    actor_ref: fileName,
    ip_address: ip,
    details: `تصویر جدید در سامانه بارگذاری شد (${publicUrl}).`,
  });

  res.status(201).json({ url: publicUrl });
});

// Blackout dates management
app.get('/api/admin/blackouts', requireAdmin, (_req, res) => {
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

app.post('/api/admin/blackouts', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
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
    actor_ref: 'admin',
    ip_address: ip,
    details: `بازه ${startJalali} تا ${endJalali} مسدود شد. دلیل: ${reason || 'نامشخص'}`,
  });

  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.delete('/api/admin/blackouts/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const ip = getClientIp(req);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }
  db.prepare(`DELETE FROM blackout_dates WHERE id = ?`).run(id);
  writeAuditLog({
    event_type: 'BLACKOUT_REMOVED',
    actor_type: 'admin',
    actor_ref: 'admin',
    ip_address: ip,
    details: `مسدودسازی تاریخ شماره ${id} حذف شد.`,
  });
  res.json({ ok: true });
});

// Employee whitelist & blocklist management
app.get('/api/admin/employees', requireAdmin, (req, res) => {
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

app.post('/api/admin/employees', requireAdmin, (req, res) => {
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
    res.status(400).json({ error: 'کد ملی معتبر نیست.' });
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
      actor_ref: personnelCode,
      national_id_masked: maskNationalId(nationalId),
      ip_address: ip,
      details: `همکار ${fullName} به فهرست پرسنلی اضافه شد.`,
    });

    res.status(201).json({ id: Number(resInsert.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'کد ملی یا کد پرسنلی قبلاً در فهرست ثبت شده است.' });
  }
});

app.patch('/api/admin/employees/:id', requireAdmin, (req, res) => {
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
    actor_ref: String(existing.personnel_code),
    national_id_masked: maskNationalId(String(existing.national_id)),
    ip_address: ip,
    details: `وضعیت همکار به‌روزرسانی شد (مسدود: ${isBlocked ? 'بله' : 'خیر'}، سهمیه اضافه: ${extraQuota}).`,
  });

  res.json({ ok: true });
});

app.post('/api/admin/employees/bulk', requireAdmin, (req, res) => {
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
          reason: 'کد ملی نامعتبر است (۱۰ رقم با رقم کنترلی صحیح لازم است).',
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

app.delete('/api/admin/employees/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'شناسه نامعتبر است.' });
    return;
  }
  db.prepare(`DELETE FROM employees WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// Villas management (multi-villa scalability)
app.get('/api/admin/villas', requireAdmin, (_req, res) => {
  const rows = db.prepare(`SELECT * FROM villas ORDER BY id ASC`).all();
  res.json({ villas: rows.map(mapVillaRow) });
});

app.post('/api/admin/villas', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
  const name = String(req.body?.name ?? '').trim();
  const subtitle = String(req.body?.subtitle ?? '').trim();
  const address = String(req.body?.address ?? '').trim();
  const distanceToHaram = String(req.body?.distance_to_haram ?? '').trim();
  const capacity = Number(req.body?.capacity ?? 6);
  const bedrooms = Number(req.body?.bedrooms ?? 2);
  const areaSqm = Number(req.body?.area_sqm ?? 150);
  const amenities = Array.isArray(req.body?.amenities)
    ? req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean)
    : [];

  if (!name || !address) {
    res.status(400).json({ error: 'نام و نشانی اقامتگاه الزامی است.' });
    return;
  }

  const slug = `villa-${Date.now()}`;
  const defaultImg = isSafeAssetUrl(req.body?.image_url)
    ? req.body.image_url.trim()
    : '/src/assets/images/villa_firoozeh_exterior_1796632182868.jpg';
  const incomingGallery = Array.isArray(req.body?.gallery)
    ? req.body.gallery.filter((u: unknown) => isSafeAssetUrl(u)).map((u: string) => u.trim())
    : [];
  const defaultGallery =
    incomingGallery.length > 0
      ? incomingGallery
      : [
          defaultImg,
          '/src/assets/images/villa_interior_living_1796632183843.jpg',
          '/src/assets/images/villa_suite_bedroom_1796632183990.jpg',
        ];

  const insertRes = db
    .prepare(
      `INSERT INTO villas (
        slug, name, subtitle, address, distance_to_haram,
        capacity, bedrooms, area_sqm, amenities_json, image_url, gallery_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      slug,
      name,
      subtitle,
      address,
      distanceToHaram,
      capacity,
      bedrooms,
      areaSqm,
      JSON.stringify(amenities),
      defaultImg,
      JSON.stringify(defaultGallery),
    );

  writeAuditLog({
    event_type: 'VILLA_CREATED',
    actor_type: 'admin',
    actor_ref: name,
    ip_address: ip,
    details: `اقامتگاه جدید «${name}» به سامانه اضافه شد.`,
  });

  res.status(201).json({ id: Number(insertRes.lastInsertRowid) });
});

app.put('/api/admin/villas/:id', requireAdmin, (req, res) => {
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

  const name = String(req.body?.name ?? existing.name).trim();
  const subtitle = String(req.body?.subtitle ?? existing.subtitle).trim();
  const address = String(req.body?.address ?? existing.address).trim();
  const distanceToHaram = String(req.body?.distance_to_haram ?? existing.distance_to_haram).trim();
  const capacity = Number(req.body?.capacity ?? existing.capacity);
  const bedrooms = Number(req.body?.bedrooms ?? existing.bedrooms);
  const areaSqm = Number(req.body?.area_sqm ?? existing.area_sqm);
  const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
  const amenitiesJson = Array.isArray(req.body?.amenities)
    ? JSON.stringify(req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean))
    : String(existing.amenities_json);
  const imageUrl = isSafeAssetUrl(req.body?.image_url)
    ? req.body.image_url.trim()
    : String(existing.image_url);
  const galleryJson = Array.isArray(req.body?.gallery)
    ? JSON.stringify(
        req.body.gallery.filter((u: unknown) => isSafeAssetUrl(u)).map((u: string) => u.trim()),
      )
    : String(existing.gallery_json);

  db.prepare(
    `UPDATE villas
     SET name = ?, subtitle = ?, address = ?, distance_to_haram = ?,
         capacity = ?, bedrooms = ?, area_sqm = ?, amenities_json = ?,
         image_url = ?, gallery_json = ?, is_active = ?
     WHERE id = ?`,
  ).run(
    name,
    subtitle,
    address,
    distanceToHaram,
    capacity,
    bedrooms,
    areaSqm,
    amenitiesJson,
    imageUrl,
    galleryJson,
    isActive,
    id,
  );

  writeAuditLog({
    event_type: 'VILLA_UPDATED',
    actor_type: 'admin',
    actor_ref: name,
    ip_address: ip,
    details: `مشخصات و تصاویر اقامتگاه «${name}» به‌روزرسانی شد.`,
  });

  res.json({ ok: true });
});

app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
  const logs = db
    .prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200`)
    .all();
  res.json({ logs });
});

app.get('/api/admin/export/full-json', requireAdmin, (req, res) => {
  const ip = getClientIp(req);
  const payload = {
    exported_at: new Date().toISOString(),
    settings: getSettings(),
    villas: db.prepare(`SELECT * FROM villas ORDER BY id ASC`).all().map(mapVillaRow),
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
    blackouts: db.prepare(`SELECT * FROM blackout_dates ORDER BY start_iso DESC`).all(),
    audit_logs: db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000`).all(),
  };

  writeAuditLog({
    event_type: 'FULL_JSON_BACKUP_EXPORTED',
    actor_type: 'admin',
    actor_ref: 'admin',
    ip_address: ip,
    details: 'نسخه پشتیبان کامل اطلاعات سامانه (JSON) دریافت شد.',
  });

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="mashhad-villa-backup-${getTodayTehranJalali().iso}.json"`,
  );
  res.send(JSON.stringify(payload, null, 2));
});

app.get('/api/admin/export/project-zip', requireAdmin, async (req, res) => {
  const ip = getClientIp(req);
  try {
    const rootDir = path.resolve(process.cwd());
    const zip = new JSZip();

    const allowedRootFiles = [
      'package.json',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'metadata.json',
      '.env.example',
      '.gitignore',
      'server.ts',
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
    addDirectorySafe('data/uploads');

    zip.file(
      'README.md',
      `# سامانه رزرواسیون اقامتگاه مشهد مقدس

## راه‌اندازی روی سرور
1. نصب وابستگی‌ها (نیازمند Node.js نسخه ۲۲ یا بالاتر):
   \`\`\`bash
   npm install
   \`\`\`
2. کپی فایل تنظیمات محیطی و تعیین گذرواژه مدیریت:
   \`\`\`bash
   cp .env.example .env
   \`\`\`
   (در صورت خالی گذاشتن \`ADMIN_PASSCODE\`، در اولین ورود به پنل مدیریت از شما گذرواژه دریافت می‌شود.)
3. ساخت نسخه نهایی و اجرا:
   \`\`\`bash
   npm run build
   npm start
   \`\`\`
   برنامه روی پورت \`3000\` اجرا خواهد شد.
`,
    );

    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    writeAuditLog({
      event_type: 'PROJECT_SOURCE_ZIP_EXPORTED',
      actor_type: 'admin',
      actor_ref: 'admin',
      ip_address: ip,
      details: 'بسته کامل سورس پروژه (ZIP) توسط مدیر دریافت شد.',
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mashhad-villa-project-${getTodayTehranJalali().iso}.zip"`,
    );
    res.send(buffer);
  } catch (err) {
    console.error('Project ZIP export error:', err);
    res.status(500).json({ error: 'خطا در آماده‌سازی فایل فشرده پروژه.' });
  }
});

// ---------- VITE / STATIC SERVING ----------

async function startServer() {
  const port = 3000;
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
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
