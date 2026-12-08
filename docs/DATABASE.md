# ساختار پایگاه‌داده و مهاجرت‌ها (`server/db.ts`)

این سامانه از **SQLite داخلی Node.js (`node:sqlite` / `DatabaseSync`)** در حالت `WAL` (`PRAGMA journal_mode = WAL`) به همراه `foreign_keys = ON` و `busy_timeout = 5000` استفاده می‌کند.

---

## ۱. جداول سامانه

### `villas`
اطلاعات اقامتگاه‌ها و گالری تصاویر آن‌ها:
- `id` (PK), `slug` (UNIQUE), `name`, `subtitle`, `address`, `distance_to_haram`
- `capacity` (پیش‌فرض ۶), `bedrooms` (پیش‌فرض ۲), `area_sqm` (پیش‌فرض ۱۶۵)
- `amenities_json` (آرایه JSON امکانات), `image_url`, `gallery_json` (آرایه JSON تصاویر), `is_active`, `created_at`

### `bookings`
رکوردهای رزرو با تاریخ‌های دقیق شمسی و ISO میلادی:
- `id` (PK), `tracking_code` (UNIQUE مثل `MSH-1405-482193`), `package_id` (nullable FK -> `stay_packages.id` با `ON DELETE SET NULL`), `villa_id` (FK -> `villas.id` با `ON DELETE RESTRICT`)
- `jalali_year` (همیشه برابر سال شمسی تاریخ ورود), `checkin_jalali`, `checkout_jalali`, `checkin_iso`, `checkout_iso`, `nights`
- `full_name`, `national_id`, `personnel_code`, `mobile`, `province`, `department`, `guests_count`, `companion_names`, `notes`
- `status`: مقادیر مجاز با `CHECK`: `'confirmed'`, `'pending'`, `'lottery_pending'`, `'cancelled'`, `'checked_in'`, `'completed'`, `'rejected'`.
- `lottery_pending` سهمیه سالانه را مصرف می‌کند اما تا زمان تعیین برنده، اقامتگاه را در تقویم اشغال نمی‌کند.
- `cancel_reason`, `idempotency_key`, `client_ip`, `created_at`, `updated_at`

**ایندکس‌های کلیدی `bookings`:**
- `idx_bookings_villa_dates`: روی `(villa_id, status, checkin_iso, checkout_iso)` برای کشف فوری تداخل تاریخ.
- `idx_bookings_year_nid`: روی `(jalali_year, national_id, status)` برای کنترل سهمیه کد ملی.
- `idx_bookings_year_pcode`: روی `(jalali_year, personnel_code, status)` برای کنترل سهمیه کد پرسنلی.
- `idx_bookings_year_mobile`: روی `(jalali_year, mobile, status)` برای کنترل یکتایی موبایل.
- `idx_bookings_idempotency` (UNIQUE جزئی): روی `(idempotency_key)` زمانی که مقدار غیرخالی دارد.

### `stay_packages`
بسته‌های اقامتی ثابت که مدیر پیش از شروع ثبت‌نام تعریف می‌کند:
- `id` (PK), `jalali_year` (سال شمسی تاریخ ورود), `title`, `checkin_jalali`, `checkout_jalali`, `checkin_iso`, `checkout_iso`, `nights`
- `status`: `open` یا `closed`; بازه‌ها به‌صورت نیمه‌باز `[checkin, checkout)` محاسبه می‌شوند؛ بسته‌های مجاور مجاز و بسته‌های هم‌پوشان ممنوع هستند.
- `created_by`, `created_at`, `updated_at`
- حذف بسته دارای سابقه درخواست/رزرو ممنوع است تا ارتباط سوابق حفظ شود.

### `settings`
تنظیمات سیستم و محتوای متنی/تصویری صفحه اصلی به‌صورت کلید-مقدار (`key` PK, `value_json`, `updated_at`).

### `employees`
بانک اطلاعات پرسنلی (فهرست مجاز / مسدودی / سهمیه پایه اضافه):
- `id` (PK), `national_id` (UNIQUE), `personnel_code` (UNIQUE), `full_name`, `mobile`, `province`, `department`
- `extra_quota`, `is_blocked`, `block_reason`, `created_at`

### `quota_exceptions`
استثناهای سالانه با ثبت دلیل و تاریخچه لغو:
- `id` (PK), `national_id`, `personnel_code`, `full_name`, `jalali_year`
- `exception_type`: `CHECK ('extra_quota', 'unblock', 'whitelist_bypass')`
- `delta_quota`, `reason`, `granted_by`, `is_active`, `revoked_reason`, `revoked_by`, `revoked_at`, `created_at`
- ایندکس: `idx_exceptions_nid_year` روی `(national_id, jalali_year, is_active)`

### `blackout_dates`
بازه‌های مسدودسازی تقویم (برای یک ویلای خاص یا کل ویلاها زمانی که `villa_id IS NULL`):
- `id` (PK), `villa_id` (FK -> `villas.id` با `ON DELETE CASCADE`), `start_iso`, `end_iso`, `start_jalali`, `end_jalali`, `reason`, `created_at`

### `audit_logs`
تاریخچه رویدادهای امنیتی و عملیاتی (همراه با ماسک‌کردن کد ملی):
- `id` (PK), `event_type`, `actor_type` (`'colleague' | 'admin' | 'system'`), `actor_ref`, `national_id_masked`, `ip_address`, `details`, `created_at`

### `admin_users` و `admin_credentials`
- `admin_users`: کاربران پنل مدیریت با نقش‌های `'super_admin' | 'manager' | 'operator' | 'auditor'`، هش گذرواژه `scrypt` و `salt` اختصاصی.
- `admin_credentials`: جدول سازگاری نسخه‌های پیشین تک‌ادمین (id = 1).

---

## ۲. مهاجرت‌های خودکار بدون تخریب (Non-Destructive Migrations)

تابع `initDatabase()` در هر بار راه‌اندازی سرور به‌صورت خودکار بررسی می‌کند:
1. **ارتقای جدول `bookings`:** اگر جدول قدیمی فاقد وضعیت‌های جدید (`'rejected'` یا `'lottery_pending'`) یا ستون `idempotency_key` باشد، داخل یک تراکنش `BEGIN IMMEDIATE` جدول موقت `bookings_migrated` ساخته شده، تمام رکوردهای قبلی منتقل و جدول جایگزین می‌شود.
2. **انتقال کاربر ادمین قدیمی:** اگر `admin_users` خالی باشد و رکوردی در `admin_credentials` موجود باشد، به‌طور خودکار به عنوان کاربر `admin` با نقش `super_admin` به `admin_users` منتقل می‌شود.

---

## ۳. داده‌های اولیه (Initial Seeds)

در اولین اجرا (زمانی که جداول خالی هستند):
- کلیدهای پیش‌فرض `DEFAULT_SETTINGS` به همراه متن‌های پیش‌فرض فارسی و تصاویر داخلی (`site_content`) در جدول `settings` ذخیره می‌شوند.
- یک اقامتگاه پیش‌فرض با اسلاگ `mashhad-firoozeh-villa` («ویلای اختصاصی فیروزه رضوی») با ظرفیت ۶ نفر در جدول `villas` ثبت می‌شود.
- هیچ گذرواژه یا کاربر مدیر پیش‌فرضی با رمز ثابت در دیتابیس Seed نمی‌شود؛ حساب مدیر کل تنها از طریق `ADMIN_PASSCODE` یا فرم راه‌اندازی اولیه (`bootstrap`) ایجاد می‌گردد.
