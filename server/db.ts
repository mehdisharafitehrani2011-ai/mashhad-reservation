import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SITE_CONTENT } from '../src/shared/siteContentDefaults.ts';
import type { SiteContent, SystemSettings, Villa } from '../src/shared/types.ts';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const rawDbPath = process.env.DB_PATH?.trim();
const DB_PATH =
  rawDbPath === ':memory:'
    ? ':memory:'
    : rawDbPath
      ? path.resolve(rawDbPath)
      : path.join(DATA_DIR, 'mashhad_villa.db');

if (DB_PATH !== ':memory:') {
  const dbParentDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dbParentDir)) {
    fs.mkdirSync(dbParentDir, { recursive: true });
  }
}

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

export const DEFAULT_SETTINGS: SystemSettings = {
  organization_name: 'سامانه جامع رزرو و مدیریت اقامتگاه‌ها',
  support_phone: '۰۵۱-۳۲۲۰۰۰۰۰',
  default_nights: 3,
  allow_custom_nights: false,
  min_nights: 2,
  max_nights: 5,
  max_bookings_per_year: 1,
  quota_scope: 'national_id_and_personnel',
  enforce_strict_mobile_uniqueness: true,
  enforce_whitelist: false,
  booking_horizon_days: 365,
  min_advance_days: 1,
  auto_approve: true,
  allow_same_day_turnover: true,
  allow_self_cancel: true,
  self_cancel_deadline_days: 3,
  checkin_time: '۱۴:۰۰',
  checkout_time: '۱۲:۰۰',
  maintenance_mode: false,
  announcement_banner: '',
  site_content: DEFAULT_SITE_CONTENT,
  booking_fields: {
    full_name_required: true,
    personnel_code_required: true,
    province_required: true,
    department_required: false,
    companion_name_required: false,
    companion_national_id_required: false,
  },
};

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS villas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      distance_to_haram TEXT NOT NULL DEFAULT '',
      location_url TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      capacity INTEGER NOT NULL DEFAULT 7,
      bedrooms INTEGER NOT NULL DEFAULT 2,
      area_sqm INTEGER NOT NULL DEFAULT 165,
      amenities_json TEXT NOT NULL DEFAULT '[]',
      image_url TEXT NOT NULL DEFAULT '',
      gallery_json TEXT NOT NULL DEFAULT '[]',
      video_url TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracking_code TEXT NOT NULL UNIQUE,
      package_id INTEGER REFERENCES stay_packages(id) ON DELETE SET NULL,
      villa_id INTEGER NOT NULL REFERENCES villas(id) ON DELETE RESTRICT,
      jalali_year INTEGER NOT NULL,
      checkin_jalali TEXT NOT NULL,
      checkout_jalali TEXT NOT NULL,
      checkin_iso TEXT NOT NULL,
      checkout_iso TEXT NOT NULL,
      nights INTEGER NOT NULL,
      full_name TEXT NOT NULL,
      national_id TEXT NOT NULL,
      personnel_code TEXT NOT NULL,
      mobile TEXT NOT NULL,
      province TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      guests_count INTEGER NOT NULL DEFAULT 1,
      companion_names TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'lottery_pending', 'cancelled', 'checked_in', 'completed', 'rejected')),
      cancel_reason TEXT,
      idempotency_key TEXT,
      client_ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Non-destructive migration for older booking status constraints and missing idempotency support.
  const bookingsTableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bookings'`)
    .get() as { sql: string } | undefined;

  if (
    bookingsTableMeta?.sql &&
    (!bookingsTableMeta.sql.includes("'rejected'") || !bookingsTableMeta.sql.includes("'lottery_pending'") || !bookingsTableMeta.sql.includes('idempotency_key'))
  ) {
    const hasIdemCol = bookingsTableMeta.sql.includes('idempotency_key');
    const hasPackageCol = bookingsTableMeta.sql.includes('package_id');
    db.exec(`PRAGMA foreign_keys = OFF;`);
    db.exec(`BEGIN IMMEDIATE;`);
    try {
      db.exec(`
        CREATE TABLE bookings_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tracking_code TEXT NOT NULL UNIQUE,
          package_id INTEGER REFERENCES stay_packages(id) ON DELETE SET NULL,
          villa_id INTEGER NOT NULL REFERENCES villas(id) ON DELETE RESTRICT,
          jalali_year INTEGER NOT NULL,
          checkin_jalali TEXT NOT NULL,
          checkout_jalali TEXT NOT NULL,
          checkin_iso TEXT NOT NULL,
          checkout_iso TEXT NOT NULL,
          nights INTEGER NOT NULL,
          full_name TEXT NOT NULL,
          national_id TEXT NOT NULL,
          personnel_code TEXT NOT NULL,
          mobile TEXT NOT NULL,
          province TEXT NOT NULL,
          department TEXT NOT NULL DEFAULT '',
          guests_count INTEGER NOT NULL DEFAULT 1,
          companion_names TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'lottery_pending', 'cancelled', 'checked_in', 'completed', 'rejected')),
          cancel_reason TEXT,
          idempotency_key TEXT,
          client_ip TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO bookings_migrated (
          id, tracking_code, package_id, villa_id, jalali_year, checkin_jalali, checkout_jalali,
          checkin_iso, checkout_iso, nights, full_name, national_id, personnel_code,
          mobile, province, department, guests_count, companion_names, notes,
          status, cancel_reason, idempotency_key, client_ip, created_at, updated_at
        )
        SELECT
          id, tracking_code, ${hasPackageCol ? 'package_id' : 'NULL'}, villa_id, jalali_year, checkin_jalali, checkout_jalali,
          checkin_iso, checkout_iso, nights, full_name, national_id, personnel_code,
          mobile, province, department, guests_count, companion_names, notes,
          status, cancel_reason, ${hasIdemCol ? 'idempotency_key' : 'NULL'}, client_ip, created_at, updated_at
        FROM bookings;

        DROP TABLE bookings;
        ALTER TABLE bookings_migrated RENAME TO bookings;
      `);
      db.exec(`COMMIT;`);
    } catch (err) {
      db.exec(`ROLLBACK;`);
      throw err;
    } finally {
      db.exec(`PRAGMA foreign_keys = ON;`);
    }
  }

  const bookingColumns = db.prepare(`PRAGMA table_info(bookings)`).all() as Array<{ name: string }>;
  if (!bookingColumns.some((column) => column.name === 'companion_national_ids')) {
    db.exec(`ALTER TABLE bookings ADD COLUMN companion_national_ids TEXT NOT NULL DEFAULT ''`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_bookings_villa_dates
      ON bookings (villa_id, status, checkin_iso, checkout_iso);

    CREATE INDEX IF NOT EXISTS idx_bookings_year_nid
      ON bookings (jalali_year, national_id, status);

    CREATE INDEX IF NOT EXISTS idx_bookings_year_pcode
      ON bookings (jalali_year, personnel_code, status);

    CREATE INDEX IF NOT EXISTS idx_bookings_year_mobile
      ON bookings (jalali_year, mobile, status);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_idempotency
      ON bookings (idempotency_key)
      WHERE idempotency_key IS NOT NULL AND idempotency_key != '';

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      national_id TEXT NOT NULL UNIQUE,
      personnel_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      extra_quota INTEGER NOT NULL DEFAULT 0,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quota_exceptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      national_id TEXT NOT NULL,
      personnel_code TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL DEFAULT '',
      jalali_year INTEGER NOT NULL,
      exception_type TEXT NOT NULL CHECK (exception_type IN ('extra_quota', 'unblock', 'whitelist_bypass')),
      delta_quota INTEGER NOT NULL DEFAULT 1,
      reason TEXT NOT NULL,
      granted_by TEXT NOT NULL DEFAULT 'admin',
      is_active INTEGER NOT NULL DEFAULT 1,
      revoked_reason TEXT,
      revoked_by TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_exceptions_nid_year
      ON quota_exceptions (national_id, jalali_year, is_active);

    CREATE TABLE IF NOT EXISTS blackout_dates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      villa_id INTEGER REFERENCES villas(id) ON DELETE CASCADE,
      start_iso TEXT NOT NULL,
      end_iso TEXT NOT NULL,
      start_jalali TEXT NOT NULL,
      end_jalali TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stay_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jalali_year INTEGER NOT NULL,
      title TEXT NOT NULL,
      checkin_jalali TEXT NOT NULL,
      checkout_jalali TEXT NOT NULL,
      checkin_iso TEXT NOT NULL,
      checkout_iso TEXT NOT NULL,
      nights INTEGER NOT NULL CHECK (nights > 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      created_by TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_stay_packages_year_status_dates
      ON stay_packages (jalali_year, status, checkin_iso, checkout_iso);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      actor_type TEXT NOT NULL CHECK (actor_type IN ('colleague', 'admin', 'system')),
      actor_ref TEXT NOT NULL DEFAULT '',
      national_id_masked TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'manager', 'operator', 'auditor')),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_owner INTEGER NOT NULL DEFAULT 0,
      permissions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Backward-compatible additive migrations for existing installations.
  const villaColumns = db.prepare(`PRAGMA table_info(villas)`).all() as Array<{ name: string }>;
  if (!villaColumns.some((column) => column.name === 'location_url')) {
    db.exec(`ALTER TABLE villas ADD COLUMN location_url TEXT NOT NULL DEFAULT ''`);
  }
  if (!villaColumns.some((column) => column.name === 'latitude')) {
    db.exec(`ALTER TABLE villas ADD COLUMN latitude REAL`);
  }
  if (!villaColumns.some((column) => column.name === 'longitude')) {
    db.exec(`ALTER TABLE villas ADD COLUMN longitude REAL`);
  }
  if (!villaColumns.some((column) => column.name === 'video_url')) {
    db.exec(`ALTER TABLE villas ADD COLUMN video_url TEXT NOT NULL DEFAULT ''`);
  }
  const companionColumns = db.prepare(`PRAGMA table_info(bookings)`).all() as Array<{ name: string }>;
  if (!bookingColumns.some((column) => column.name === 'package_id')) {
    db.exec(`ALTER TABLE bookings ADD COLUMN package_id INTEGER REFERENCES stay_packages(id) ON DELETE SET NULL`);
  }
  const adminColumns = db.prepare(`PRAGMA table_info(admin_users)`).all() as Array<{ name: string }>;
  if (!adminColumns.some((column) => column.name === 'permissions_json')) {
    db.exec(`ALTER TABLE admin_users ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!adminColumns.some((column) => column.name === 'is_owner')) {
    db.exec(`ALTER TABLE admin_users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0`);
  }
  // Preserve the original bootstrap administrator as the permanent database owner.
  db.prepare(`UPDATE admin_users SET is_owner = 1 WHERE username = 'admin' AND NOT EXISTS (SELECT 1 FROM admin_users WHERE is_owner = 1)`).run();

  // Automatically migrate legacy single-admin credential into admin_users ('admin' super_admin) if needed
  const existingUsersCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM admin_users`).get() as { cnt: number }
  ).cnt;
  if (existingUsersCount === 0) {
    const legacyAdmin = db
      .prepare(`SELECT password_hash, salt, created_at, updated_at FROM admin_credentials WHERE id = 1`)
      .get() as
      | { password_hash: string; salt: string; created_at: string; updated_at: string }
      | undefined;
    if (legacyAdmin) {
      db.prepare(`
        INSERT OR IGNORE INTO admin_users (
          username, full_name, role, password_hash, salt, is_active, is_owner, created_at, updated_at
        ) VALUES ('admin', 'مدیر کل سامانه', 'super_admin', ?, ?, 1, 1, ?, ?)
      `).run(legacyAdmin.password_hash, legacyAdmin.salt, legacyAdmin.created_at, legacyAdmin.updated_at);
    }
  }

  const insertSettingStmt = db.prepare(
    `INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)`,
  );
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSettingStmt.run(k, JSON.stringify(v));
  }

  // One-time migration: update only the original villa's untouched legacy default.
  // The marker prevents a manager's later capacity choice from being overwritten on restart.
  const capacityMigration = db
    .prepare(`SELECT value_json FROM settings WHERE key = 'migration_default_villa_capacity_7'`)
    .get() as { value_json: string } | undefined;
  if (!capacityMigration) {
    db.prepare(`UPDATE villas SET capacity = 7 WHERE slug = 'mashhad-firoozeh-villa' AND capacity = 6`).run();
    insertSettingStmt.run('migration_default_villa_capacity_7', JSON.stringify(true));
  }

  const villaCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM villas`).get() as { cnt: number };
  if (villaCountRow.cnt === 0) {
    db.prepare(`
      INSERT INTO villas (
        slug, name, subtitle, address, distance_to_haram,
        capacity, bedrooms, area_sqm, amenities_json, image_url, gallery_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'mashhad-firoozeh-villa',
      'ویلای اختصاصی فیروزه رضوی',
      'اقامتگاه حیاط‌دار با معماری ایرانی و دسترسی سریع به حرم مطهر',
      'مشهد مقدس، خیابان امام رضا (ع)، کوچه شهیدان سعادتمند، پلاک ۱۴',
      '۸ دقیقه تا باب‌الرضا (ع)',
      7,
      2,
      185,
      JSON.stringify([
        '۲ خواب مستر با سرویس کامل',
        'حیاط اختصاصی و آب‌نمای سنتی',
        'آشپزخانه مجهز خانوادگی',
        'پارکینگ مسقف اختصاصی',
        'اینترنت پرسرعت و تلویزیون هوشمند',
        'سرمایش و گرمایش مرکزی',
        'نمازخانه و امکانات رفاهی زائر',
        'سرویس منظم قبل از ورود هر کاروان',
      ]),
      '/src/assets/images/villa_firoozeh_exterior_1796632182868.jpg',
      JSON.stringify([
        '/src/assets/images/villa_firoozeh_exterior_1796632182868.jpg',
        '/src/assets/images/villa_interior_living_1796632183843.jpg',
        '/src/assets/images/villa_suite_bedroom_1796632183990.jpg',
      ]),
      1,
    );
  }
}

export function getSettings(): SystemSettings {
  const rows = db.prepare(`SELECT key, value_json FROM settings`).all() as Array<{
    key: string;
    value_json: string;
  }>;
  const merged: Record<string, unknown> = {
    ...DEFAULT_SETTINGS,
    site_content: { ...DEFAULT_SITE_CONTENT },
  };
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value_json);
      if (row.key === 'site_content' && parsed && typeof parsed === 'object') {
        const savedContent = { ...(parsed as Partial<SiteContent>) };
        // Preserve an administrator's existing organization heading when introducing
        // the independently editable footer heading for the first time.
        if (typeof savedContent.footer_heading_title !== 'string') {
          savedContent.footer_heading_title =
            typeof savedContent.organization_header_title === 'string'
              ? savedContent.organization_header_title
              : DEFAULT_SITE_CONTENT.organization_header_title;
        }
        if (typeof savedContent.footer_support_name !== 'string') {
          savedContent.footer_support_name = DEFAULT_SITE_CONTENT.footer_support_name;
        }
        const legacyTextDefaults: Partial<Record<keyof SiteContent, string>> = {
          brand_title: 'اقامتگاه رضوی مشهد',
          hero_title: 'رزرو سراسری اقامتگاه همکاران در جوار حرم مطهر رضوی',
          hero_description:
            'همکاران محترم از سراسر کشور می‌توانند در طول سال، اقامت استاندارد خود را در تقویم یکپارچه انتخاب و با احراز کد ملی و کد پرسنلی به‌صورت قطعی ثبت نمایند.',
          hero_image_caption_title: 'السّلام علیک یا علی‌بن‌موسی‌الرضا (ع)',
          hero_image_caption_subtitle: 'دسترسی مستقیم و سریع به بارگاه منور رضوی',
          booking_form_subtitle:
            'اطلاعات هویتی به‌صورت مستقیم با سهمیه سالانه کد ملی و کد پرسنلی کنترل می‌شود.',
          rules_section_title: 'شیوه‌نامه اقامت همکاران در مشهد مقدس',
          footer_legal_text:
            'تمامی حقوق مادی و معنوی این سامانه متعلق به مدیریت رفاهی و امور اقامتگاه‌های همکاران در مشهد مقدس است و هرگونه استفاده غیرمجاز یا واگذاری سهمیه ممنوع می‌باشد.',
        };
        for (const key of Object.keys(legacyTextDefaults) as Array<keyof SiteContent>) {
          if (savedContent[key] === legacyTextDefaults[key]) {
            (savedContent as unknown as Record<string, unknown>)[key] = DEFAULT_SITE_CONTENT[key];
          }
        }
        merged.site_content = {
          ...DEFAULT_SITE_CONTENT,
          ...savedContent,
          rules_items: Array.isArray(savedContent.rules_items)
            ? savedContent.rules_items
            : DEFAULT_SITE_CONTENT.rules_items,
        };
      } else if (row.key === 'booking_fields' && parsed && typeof parsed === 'object') {
        merged.booking_fields = {
          ...DEFAULT_SETTINGS.booking_fields,
          ...(parsed as Partial<SystemSettings['booking_fields']>),
        };
      } else if (
        row.key === 'organization_name' &&
        parsed === 'سامانه سراسری رزرواسیون اقامتگاه‌های مشهد مقدس'
      ) {
        merged.organization_name = DEFAULT_SETTINGS.organization_name;
      } else {
        merged[row.key] = parsed;
      }
    } catch {
      // ignore malformed value
    }
  }
  return merged as unknown as SystemSettings;
}

export function updateSettings(partial: Partial<SystemSettings>): SystemSettings {
  const upsert = db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = datetime('now')
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof SystemSettings>) {
      if (partial[key] !== undefined) {
        upsert.run(key, JSON.stringify(partial[key]));
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getSettings();
}

export function mapVillaRow(row: Record<string, any>): Villa {
  return {
    id: Number(row.id),
    slug: String(row.slug),
    name: String(row.name),
    subtitle: String(row.subtitle ?? ''),
    address: String(row.address ?? ''),
    distance_to_haram: String(row.distance_to_haram ?? ''),
    location_url: String(row.location_url ?? ''),
    latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
    longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
    capacity: Number(row.capacity),
    bedrooms: Number(row.bedrooms),
    area_sqm: Number(row.area_sqm),
    amenities: safeJsonParse<string[]>(row.amenities_json, []),
    image_url: String(row.image_url ?? ''),
    gallery: safeJsonParse<string[]>(row.gallery_json, []),
    video_url: String(row.video_url ?? ''),
    is_active: Boolean(row.is_active),
    created_at: String(row.created_at),
  };
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeAuditLog(params: {
  event_type: string;
  actor_type: 'colleague' | 'admin' | 'system';
  actor_ref?: string;
  national_id_masked?: string;
  ip_address?: string;
  details: string;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (event_type, actor_type, actor_ref, national_id_masked, ip_address, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    params.event_type,
    params.actor_type,
    params.actor_ref ?? '',
    params.national_id_masked ?? '',
    params.ip_address ?? '',
    params.details,
  );
}
