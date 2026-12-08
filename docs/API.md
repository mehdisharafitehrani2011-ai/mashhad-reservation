# مستندات کامل API سامانه رزرواسیون اقامتگاه مشهد

تمام مسیرهای API خروجی `application/json` دارند (مگر مسیرهای دانلود فایل اکسل و ZIP). در صورت بروز خطا، کد وضعیت مناسب HTTP به همراه `{ "error": "پیام خطا" }` برگردانده می‌شود.

---

## ۱. مسیرهای عمومی (بدون نیاز به ورود مدیر)

### `GET /api/bootstrap`
دریافت اطلاعات اولیه برای راه‌اندازی صفحه اصلی شامل فهرست ویلاهای فعال، تنظیمات عمومی سامانه، تاریخ روز به وقت تهران (شمسی و میلادی) و فهرست ۳۱ استان.
- **پاسخ `200`:** `{ villas, settings, today, provinces }`

### `GET /api/stay-packages?year=1405`
دریافت بسته‌های اقامتی از پیش تعریف‌شده و باز برای همکاران. تاریخ ورود، خروج و تعداد شب از طرف مدیر تعیین می‌شود و همکار امکان انتخاب تاریخ آزاد ندارد.
- **پاسخ `200`:** `{ packages: [{ id, title, checkin_jalali, checkout_jalali, checkin_iso, checkout_iso, nights }] }`

### `GET /api/availability?villaId=1&year=1405`
دریافت بازه‌های اشغال‌شده و تاریخ‌های مسدودشده (Blackouts) یک ویلا برای سال شمسی مورد نظر (به همراه بافر انتقال سال نو).
- **وضعیت‌های اشغال‌کننده تقویم:** `pending`، `confirmed`، `checked_in`. درخواست‌های `lottery_pending` تا تعیین برنده، تقویم را اشغال نمی‌کنند.
- هر درخواست جدید با وضعیت `lottery_pending` ثبت می‌شود و سهمیه سالانه را مصرف می‌کند. پس از تعیین نتیجه، برنده `confirmed` و سایر متقاضیان `rejected` می‌شوند.
- **پاسخ `200`:** `{ villaId, year, occupied, blackouts }`

### `POST /api/bookings/check-eligibility`
بررسی صلاحیت و سهمیه باقی‌مانده همکار قبل از ثبت رزرو (دارای محدودکننده نرخ `lookupLimiter`).
- **بدنه درخواست:** `{ national_id, personnel_code?, jalali_year? }`
- **پاسخ `200`:** `{ eligible, used, allowed, reason?, prefill? }`

### `POST /api/bookings`
ثبت اتمیک رزرو جدید داخل تراکنش `BEGIN IMMEDIATE` (دارای `bookingLimiter`).
- **بدنه درخواست:**
  ```json
  {
    "villa_id": 1,
    "package_id": 12,
    "checkin_jalali": "1405-05-10",
    "nights": 3,
    "full_name": "نام همکار",
    "national_id": "0012345679",
    "personnel_code": "P-1001",
    "mobile": "09123456789",
    "province": "تهران",
    "department": "فناوری اطلاعات",
    "guests_count": 4,
    "companion_names": "...",
    "notes": "...",
    "idempotency_key": "optional_min_8_chars_key"
  }
  ```
- **نکات کلیدی:**
  - در صورت ارسال تکراری با `idempotency_key` و `national_id` یکسان، کد `200` با `{ booking, idempotent: true }` برمی‌گردد.
  - در صورت تداخل تاریخ، پر بودن سهمیه سالانه یا تکراری بودن کد پرسنلی/موبایل، کد `409` صادر می‌شود.
  - تاریخ و تعداد شب از بسته فعال در پایگاه‌داده خوانده می‌شود؛ مقادیر تاریخ/مدت ارسالی کاربر مرجع نهایی نیستند و بدون `package_id` معتبر درخواست رد می‌شود.
  - بسته‌های دارای بازه هم‌پوشان توسط مدیر قابل ایجاد نیستند؛ بسته‌های مجاور با خروج و ورود در یک روز مجازند.
  - در حالت تعمیر (`maintenance_mode = true`) کد `503` برمی‌گردد.
- **پاسخ `201`:** `{ booking: BookingPublicReceipt }`

### `POST /api/bookings/lookup`
پیگیری رزرو و نمایش وضعیت سهمیه سال جاری همکار. برای جلوگیری از افشای اطلاعات، کد ملی و شماره همراه ثبت‌شده هنگام رزرو الزامی است؛ کد رهگیری اختیاری است و در صورت ارسال، هر سه مقدار باید با یک رزرو منطبق باشند.
- **بدنه درخواست:** `{ national_id, mobile, tracking_code? }`
- **پاسخ `200`:** `{ bookings, quota_summary: { jalali_year, used, allowed, remaining } }`

### `POST /api/bookings/self-cancel`
لغو آنلاین رزرو توسط همکار (در صورت فعال بودن `allow_self_cancel` و رعایت مهلت `self_cancel_deadline_days` روز مانده به ورود). بلافاصله سهمیه و تقویم را آزاد می‌کند.
- **بدنه درخواست:** `{ national_id, tracking_code, mobile, reason? }`
- **پاسخ `200`:** `{ ok: true }`

---

## ۲. احراز هویت پنل مدیریت (`/api/admin/auth/*`)

تمام مسیرهای مدیریتی غیر از `status`، `bootstrap` و `login` نیازمند هدر زیر هستند:
`Authorization: Bearer <token>`

- `GET /api/admin/auth/status`: بررسی تنظیم شدن گذرواژه اولیه (`{ configured, envOverride }`).
- `POST /api/admin/auth/bootstrap`: ثبت و قفل گذرواژه اولیه `admin` (فقط زمانی که هیچ کاربری ثبت نشده باشد؛ حداقل ۸ کاراکتر).
- `POST /api/admin/auth/login`: ورود با `{ username?, password }` و دریافت `{ token, expiresAt, user }` با اعتبار ۱۲ ساعت.
- `GET /api/admin/auth/me`: اطلاعات کاربر جاری متصل به توکن.
- `POST /api/admin/auth/change-password`: تغییر گذرواژه کاربر جاری (`{ current_password, new_password }`).

---

## ۳. مدیریت کاربران و سطوح دسترسی (فقط `super_admin`)

- `GET /api/admin/users`: فهرست کاربران پنل مدیریت.
- `POST /api/admin/users`: ایجاد کاربر جدید (`username`, `full_name`, `role`, `password`).
- `PATCH /api/admin/users/:id`: تغییر نقش، فعال/غیرفعال‌سازی (`is_active`) یا بازنشانی گذرواژه کاربر (با جلوگیری از حذف/غیرفعال‌سازی تنها مدیر کل فعال).

---

## ۴. عملیات رزروها، آمار و گزارش‌ها

- `GET /api/admin/overview` *(همه نقش‌ها)*: آمار سالانه، تعداد رزروها به تفکیک وضعیت، آمار استانی، سهمیه و لاگ‌های اخیر. پارامتر اختیاری `?year=1405`.
- `GET /api/admin/bookings` *(همه نقش‌ها)*: جستجو و فیلتر رزروها با `?status=...&year=...&search=...`.
- `GET /api/admin/lotteries?year=1405` *(مشاهده رزروها)*: فهرست تاریخ‌های دارای درخواست در انتظار تعیین تکلیف، تعداد متقاضیان و جزئیات لازم برای بررسی مدیریتی هر متقاضی (نام، کد پرسنلی، استان، واحد، تعداد همراهان، توضیحات، اقامتگاه و کد رهگیری).
- `POST /api/admin/lotteries/:checkinIso/approve-single` *(`bookings.update`)*: تأیید درخواست تنها متقاضی پس از بررسی مدیر؛ فقط وقتی دقیقاً یک درخواست در انتظار وجود داشته باشد.
- `POST /api/admin/lotteries/:checkinIso/draw` *(`bookings.update`)*: قرعه‌کشی تصادفی فقط برای دو یا چند متقاضی؛ اگر یک متقاضی باشد درخواست رد می‌شود تا مدیر از مسیر تأیید تک‌متقاضی تصمیم بگیرد. عملیات در تراکنش اتمیک انجام می‌شود.
- `POST /api/admin/lotteries/:checkinIso/select` *(`bookings.update`)*: انتخاب دستی برنده توسط مدیر با بدنه `{ "winner_id": 123 }`. سرور بررسی می‌کند متقاضی هنوز در انتظار همان تاریخ باشد، تداخل تقویم نداشته باشد و نتیجه قبلاً نهایی نشده باشد؛ سپس برنده را تأیید و بقیه متقاضیان همان تاریخ را رد می‌کند. نوع انتخاب و هویت مدیر در گزارش ممیزی ثبت می‌شود.
- گروه‌بندی قرعه‌کشی فقط بر اساس تاریخ ورود است و اقامتگاه انتخابی در گروه‌بندی اثری ندارد.
- `PATCH /api/admin/bookings/:id/status` *(`super_admin`, `manager`, `operator`)*: تغییر وضعیت رزرو (`pending`, `confirmed`, `checked_in`, `completed`, `cancelled`, `rejected`). هنگام فعال‌سازی مجدد یک رزرو لغو یا ردشده، سهمیه و تداخل تقویم به‌صورت اتمیک مجدداً بررسی می‌شود.
- `PUT /api/admin/bookings/:id` *(`super_admin`, `manager`, `operator`)*: ویرایش و جابه‌جایی تاریخ/ویلا/تعداد نفرات رزرو با بررسی تداخل تاریخ و سهمیه سال مقصد.
- `GET /api/admin/audit-logs` *(همه نقش‌ها)*: مشاهده ۳۰۰ رویداد امنیتی و عملیاتی اخیر.

---

### مدیریت بسته‌های اقامتی
- `GET /api/admin/stay-packages?year=1405` *(مشاهده رزروها)*: فهرست بسته‌های سال به همراه تعداد متقاضیان و رزروهای نهایی.
- `POST /api/admin/stay-packages` *(`bookings.update`)*: تعریف بسته با `title`, `checkin_jalali`, `checkout_jalali`; مدت شب از اختلاف واقعی تاریخ‌ها محاسبه می‌شود (۱ تا ۳۰ شب). بازه‌های هم‌پوشان، حتی با بسته‌های بسته‌شده، پذیرفته نمی‌شوند.
- `POST /api/admin/stay-packages/generate` *(`bookings.update`)*: ساخت اتمیک ۱ تا ۱۰۰ نوبت پیوسته با `title_prefix`, `start_jalali`, `nights`, `count`; خروج هر نوبت دقیقاً روز ورود نوبت بعدی است و در صورت هرگونه هم‌پوشانی، کل عملیات بدون ثبت لغو می‌شود.
- `PATCH /api/admin/stay-packages/:id/status` *(`bookings.update`)*: باز یا بسته کردن ثبت‌نام بسته.
- `DELETE /api/admin/stay-packages/:id` *(`bookings.update`)*: حذف فقط وقتی هیچ سابقه درخواست یا رزرو به بسته متصل نباشد؛ برای حفظ سوابق، بسته‌های دارای سابقه فقط بسته می‌شوند.

## ۵. تنظیمات، ظاهر سایت، مسدودی تقویم، استثناها و اقامتگاه‌ها

- `GET /api/admin/settings` *(همه نقش‌ها)* / `PUT /api/admin/settings` *(`super_admin`, `manager`)*: خواندن و به‌روزرسانی کامل قواعد رزرواسیون و محتوای متنی/تصویری صفحه اصلی (`site_content`).
- `POST /api/admin/upload-image` *(`super_admin`, `manager`)*: آپلود امن تصویر به صورت Base64 (تا ۴ مگابایت، اعتبارسنجی Magic Bytes برای `jpg`/`png`/`webp`)؛ آدرس خروجی `/uploads/<filename>`.
- `GET /api/admin/blackouts` *(همه نقش‌ها)* / `POST /api/admin/blackouts` / `DELETE /api/admin/blackouts/:id` *(`super_admin`, `manager`)*: مدیریت بازه‌های تعمیراتی یا مسدودسازی تقویم.
- `GET /api/admin/exceptions` *(همه نقش‌ها)* / `POST /api/admin/exceptions` / `PATCH /api/admin/exceptions/:id/revoke` *(`super_admin`, `manager`)*: اعطا و لغو استثنای سهمیه (`extra_quota`, `unblock`, `whitelist_bypass`) با ثبت اجباری دلیل.
- `GET /api/admin/villas` *(همه نقش‌ها)* / `POST /api/admin/villas` / `PUT /api/admin/villas/:id` *(`super_admin`, `manager`)*: ایجاد و ویرایش مشخصات اقامتگاه‌ها و گالری تصاویر.

---

## ۶. مدیریت پرسنل و ورود دسته‌جمعی

- `GET /api/admin/employees?search=...` *(همه نقش‌ها)*: فهرست همکاران ثبت‌شده در بانک پرسنلی.
- `POST /api/admin/employees` *(`super_admin`, `manager`)*: افزودن تکی همکار.
- `POST /api/admin/employees/bulk` *(`super_admin`, `manager`)*: ورود دسته‌جمعی تا ۵۰۰۰ ردیف با حالت‌های `insert_only` یا `upsert` و گزینه‌ی `auto_pad_national_id` برای صفرگذاری کد ملی‌های ۹ رقمی/کمتر.
- `PATCH /api/admin/employees/:id` / `DELETE /api/admin/employees/:id` *(`super_admin`, `manager`)*: مسدود/رفع مسدودسازی یا اعطای سهمیه پایه و حذف همکار.

---

## ۷. پشتیبان‌گیری، بازیابی و خروجی سورس

- `GET /api/admin/export/full-json` *(`super_admin`, `manager`, `auditor`)*: دانلود کامل پشتیبان پایگاه‌داده (نسخه اسکیما ۲) بدون شامل کردن گذرواژه‌های ادمین.
- `POST /api/admin/import/restore-json` *(`super_admin`)*: بازیابی کامل و اتمیک تنظیمات، ویلاها، رزروها، پرسنل، استثناها و مسدودسازی‌ها از فایل پشتیبان JSON.
- `GET /api/admin/export/project-zip` *(`super_admin`, `manager`)*: بسته‌بندی کامل سورس‌کد، تست‌ها، مستندات و تصاویر آپلودشده در قالب فایل ZIP آماده استقرار.
