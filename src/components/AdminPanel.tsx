import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BarChart3,
  Building2,
  CalendarOff,
  CheckCircle2,
  ClipboardList,
  Database,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Plus,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCog,
  Users,
} from 'lucide-react';
import { createAdminApi } from '../lib/api.ts';
import {
  downloadEmployeeTemplateXlsx,
  exportBookingsXlsx,
  exportEmployeesXlsx,
  exportFullSystemWorkbookXlsx,
  parseEmployeesExcelFile,
} from '../lib/excel.ts';
import {
  ADMIN_ROLE_META,
  BOOKING_STATUS_META,
  sanitizeClientAssetUrl,
} from '../shared/bookingRules.ts';
import { formatJalaliReadable, toPersianDigits } from '../shared/jalali.ts';
import { DEFAULT_SITE_CONTENT } from '../shared/siteContentDefaults.ts';
import { StayPackageManager } from './StayPackageManager.tsx';
import { isValidIranianNationalId, normalizeDigits, normalizeNationalId } from '../shared/validation.ts';
import type {
  AdminBookingRecord,
  AdminRole,
  AdminSessionInfo,
  AdminStats,
  AdminUserRecord,
  AuditLogEntry,
  BlackoutRange,
  BookingStatus,
  BulkEmployeeRowInput,
  BulkImportResult,
  EmployeeRecord,
  ExceptionType,
  QuotaExceptionRecord,
  SiteContent,
  SystemSettings,
  Villa,
} from '../shared/types.ts';

interface AdminPanelProps {
  token: string | null;
  onAuthToken: (token: string | null) => void;
  currentJalaliYear: number;
  provinces: string[];
  onGlobalDataRefresh: () => Promise<void>;
}

const ADMIN_PERMISSION_OPTIONS = [
  ['overview.view', 'مشاهده داشبورد'], ['bookings.view', 'مشاهده رزروها'],
  ['bookings.create', 'ثبت رزرو'], ['bookings.update', 'ویرایش رزرو'], ['bookings.delete', 'حذف رزرو'],
  ['employees.view', 'مشاهده همکاران'], ['employees.update', 'مدیریت همکاران'],
  ['exceptions.view', 'مشاهده سهمیه‌های ویژه'], ['exceptions.update', 'مدیریت سهمیه‌های ویژه'],
  ['content.view', 'مشاهده محتوای سایت'], ['content.update', 'ویرایش محتوای سایت'],
  ['settings.view', 'مشاهده تنظیمات'], ['settings.update', 'ویرایش تنظیمات'],
  ['villas.view', 'مشاهده اقامتگاه‌ها'], ['villas.update', 'مدیریت اقامتگاه‌ها'],
  ['blackouts.view', 'مشاهده تاریخ‌های مسدود'], ['blackouts.update', 'مدیریت تاریخ‌های مسدود'],
  ['exports.xlsx', 'دریافت خروجی اکسل'], ['exports.data', 'دریافت پشتیبان اطلاعات'],
  ['exports.project', 'دانلود سورس کامل پروژه'], ['exports.restore', 'بازیابی نسخه پشتیبان'],
  ['users.manage', 'مدیریت کاربران و نقش‌ها'], ['security.view', 'گزارش امنیت'],
] as const;

type SiteContentTextKey = Exclude<keyof SystemSettings['site_content'], 'rules_items'>;

const EXTRA_SITE_CONTENT_FIELDS: Array<[SiteContentTextKey, string]> = [
  ['navbar_admin_mode_label', 'عنوان سربرگ پنل مدیریت'],
  ['navbar_menu_aria_label', 'متن دسترس‌پذیری منوی موبایل'],
  ['navbar_back_to_booking_label', 'متن بازگشت از مدیریت به رزرو'],
  ['navbar_header_image_placeholder', 'متن جایگزین تصویر سربرگ'],
  ['navbar_logo_alt', 'توضیح جایگزین آرم سازمان'],
  ['navbar_header_image_alt', 'توضیح جایگزین تصویر سربرگ'],
  ['villa_photo_exterior_alt_template', 'توضیح تصویر نمای بیرونی (متغیر: {villa})'],
  ['villa_photo_living_alt_template', 'توضیح تصویر سالن پذیرایی (متغیر: {villa})'],
  ['villa_photo_bedroom_alt_template', 'توضیح تصویر اتاق خواب (متغیر: {villa})'],
  ['villa_capacity_value_template', 'قالب نمایش ظرفیت (متغیر: {capacity})'],
  ['villa_bedrooms_value_template', 'قالب نمایش تعداد خواب (متغیر: {bedrooms})'],
  ['villa_area_unit', 'واحد نمایش زیربنا'],
  ['booking_optional_label', 'برچسب فیلد اختیاری'],
  ['booking_quota_policy_description', 'توضیح سیاست سهمیه در فرم رزرو'],
  ['booking_national_id_invalid_hint', 'پیام خطای ساختار کد ملی'],
  ['booking_time_prefix', 'پیشوند نمایش ساعت در رسید'],
  ['booking_no_province_option_label', 'گزینه بدون انتخاب استان'],
  ['booking_max_guests_template', 'قالب حداکثر نفرات (متغیر: {capacity})'],
  ['booking_guest_unit', 'واحد تعداد نفرات'],
  ['booking_nights_unit', 'واحد تعداد شب'],
  ['booking_calendar_today_label', 'متن دسترس‌پذیری روز جاری'],
  ['booking_calendar_previous_month_aria', 'متن دسترس‌پذیری ماه قبل'],
  ['booking_calendar_next_month_aria', 'متن دسترس‌پذیری ماه بعد'],
  ['booking_submit_loading_label', 'متن هنگام ثبت رزرو'],
  ['booking_submit_select_date_hint', 'راهنمای انتخاب تاریخ پیش از ثبت'],
  ['booking_error_select_date', 'خطای انتخاب‌نکردن تاریخ ورود'],
  ['booking_error_full_name', 'خطای نام و نام خانوادگی'],
  ['booking_error_national_id', 'خطای کد ملی'],
  ['booking_error_personnel_code', 'خطای کد پرسنلی'],
  ['booking_error_mobile', 'خطای شماره همراه'],
  ['booking_error_department', 'خطای واحد یا اداره کل'],
  ['booking_error_generic', 'پیام عمومی خطای رزرو'],
  ['booking_error_quota_nid', 'خطای کد ملی هنگام استعلام سهمیه'],
  ['booking_success_quota_template', 'پیام موفق استعلام سهمیه (متغیر: {year})'],
  ['booking_error_min_advance_template', 'خطای حداقل فاصله تا ورود (متغیر: {days})'],
  ['booking_error_horizon_template', 'خطای افق تقویم (متغیر: {days})'],
  ['booking_error_blackout_reason_template', 'خطای تداخل با مسدودی (متغیر: {reason})'],
  ['booking_error_blackout_generic', 'خطای روز مسدود مدیریتی'],
  ['booking_error_overlap_template', 'خطای تداخل رزرو (متغیر: {nights})'],
  ['tracking_national_id_label', 'عنوان کد ملی در پیگیری'],
  ['tracking_national_id_placeholder', 'جای‌نگهدار کد ملی در پیگیری'],
  ['tracking_code_label', 'عنوان کد رهگیری'],
  ['tracking_code_placeholder', 'جای‌نگهدار کد رهگیری'],
  ['tracking_mobile_label', 'عنوان شماره همراه در پیگیری'],
  ['tracking_mobile_placeholder', 'جای‌نگهدار شماره همراه در پیگیری'],
  ['tracking_search_loading_label', 'متن هنگام جستجوی رزرو'],
  ['tracking_mobile_verification_hint', 'راهنمای احراز هویت برای لغو'],
  ['tracking_cancel_deadline_template', 'مهلت لغو آنلاین (متغیر: {days})'],
  ['tracking_quota_status_label', 'عنوان وضعیت سهمیه'],
  ['tracking_quota_used_label', 'عنوان سهمیه مصرف‌شده'],
  ['tracking_quota_remaining_label', 'عنوان سهمیه باقیمانده'],
  ['tracking_quota_summary_template', 'قالب خلاصه سهمیه (متغیرهای مقدار مصرف‌شده، مجاز و باقیمانده)'],
  ['tracking_checkin_label', 'عنوان تاریخ ورود در پیگیری'],
  ['tracking_checkout_label', 'عنوان تاریخ خروج در پیگیری'],
  ['tracking_duration_guests_label', 'عنوان مدت و نفرات در پیگیری'],
  ['tracking_address_label', 'عنوان نشانی اقامتگاه در پیگیری'],
  ['tracking_cancel_reason_template', 'قالب نمایش دلیل لغو یا رد (متغیرها: {status} و {reason})'],
  ['tracking_self_cancel_reason', 'دلیل پیش‌فرض لغو توسط همکار'],
  ['tracking_rejected_label', 'عنوان وضعیت رد درخواست'],
  ['tracking_cancelled_label', 'عنوان وضعیت لغوشده'],
  ['tracking_cancel_confirm_label', 'متن تایید لغو نهایی'],
  ['tracking_cancel_loading_label', 'متن هنگام لغو رزرو'],
  ['tracking_cancel_button_label', 'متن دکمه لغو رزرو'],
  ['tracking_cancel_error', 'پیام عمومی خطای لغو'],
  ['tracking_cancel_success_template', 'پیام موفق لغو (متغیر: {code})'],
  ['tracking_error_invalid_national_id', 'خطای کد ملی در پیگیری'],
  ['tracking_error_not_found', 'پیام پیدا نشدن رزرو'],
  ['tracking_lottery_pending_message', 'پیام وضعیت انتظار برای بررسی و قرعه‌کشی'],
  ['tracking_lottery_winner_message', 'پیام تأیید درخواست و انتخاب‌شدن'],
  ['tracking_lottery_not_selected_message', 'پیام محترمانه برای انتخاب‌نشدگان (با راهنمای تاریخ‌های دیگر)'],
];

type AdminTab =
  | 'overview'
  | 'bookings'
  | 'employees'
  | 'exceptions'
  | 'cms'
  | 'settings'
  | 'blackouts'
  | 'villas'
  | 'users'
  | 'exports'
  | 'security';

export function AdminPanel({
  token,
  onAuthToken,
  currentJalaliYear,
  provinces,
  onGlobalDataRefresh,
}: AdminPanelProps) {
  const api = useMemo(() => createAdminApi(token), [token]);

  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    configured: boolean;
    envOverride: boolean;
  }>({ loaded: false, configured: true, envOverride: false });

  const [usernameInput, setUsernameInput] = useState('admin');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [adminUser, setAdminUser] = useState<AdminSessionInfo | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [selectedYear, setSelectedYear] = useState(currentJalaliYear);

  // Data states
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [bookings, setBookings] = useState<AdminBookingRecord[]>([]);
  const [adminBookingPackages, setAdminBookingPackages] = useState<Array<{ id: number; title: string; checkin_jalali: string; checkout_jalali: string; status: 'open' | 'closed' }>>([]);
  const [creatingAdminBooking, setCreatingAdminBooking] = useState(false);
  const [adminBookingMsg, setAdminBookingMsg] = useState<string | null>(null);
  const [newAdminBooking, setNewAdminBooking] = useState({ villa_id: 0, package_id: 0, full_name: '', national_id: '', personnel_code: '', mobile: '', province: provinces[0] ?? '', department: '', guests_count: 1, companion_names: '', companion_national_ids: '', notes: '' });
  const [lotteryDates, setLotteryDates] = useState<Array<{ checkin_iso: string; checkin_jalali: string; checkout_jalali: string; package_title: string; applicant_count: number; applicants: Array<{ id: number; tracking_code: string; full_name: string; personnel_code: string; province: string; department: string; guests_count: number; companion_names: string; companion_national_ids: string; notes: string; villa_name: string }> }>>([]);
  const [lotteryWinnerSelections, setLotteryWinnerSelections] = useState<Record<string, string>>({});
  const [lotterySelectionModes, setLotterySelectionModes] = useState<Record<string, 'random' | 'manual'>>({});
  const [packageRefreshSignal, setPackageRefreshSignal] = useState(0);
  const [lotteryDrawingDate, setLotteryDrawingDate] = useState<string | null>(null);
  const [lotteryResultMsg, setLotteryResultMsg] = useState<string | null>(null);
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('all');
  const [bookingProvinceFilter, setBookingProvinceFilter] = useState<string>('all');
  const [bookingVillaFilter, setBookingVillaFilter] = useState<string>('all');

  const [settingsForm, setSettingsForm] = useState<SystemSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  const [blackouts, setBlackouts] = useState<Array<BlackoutRange & { villa_name?: string }>>([]);
  const [newBlackout, setNewBlackout] = useState({
    villa_id: '',
    start_jalali: `${currentJalaliYear}-10-01`,
    end_jalali: `${currentJalaliYear}-10-04`,
    reason: '',
  });

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [empSearch, setEmpSearch] = useState('');
  const [newEmp, setNewEmp] = useState({
    national_id: '',
    personnel_code: '',
    full_name: '',
    mobile: '',
    province: provinces[0] ?? 'تهران',
    department: '',
    extra_quota: 0,
    is_blocked: false,
    block_reason: '',
  });

  // Bulk Excel Import states
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [autoPadNid, setAutoPadNid] = useState(true);
  const [upsertMode, setUpsertMode] = useState(true);
  const [excelRows, setExcelRows] = useState<BulkEmployeeRowInput[]>([]);
  const [excelFileName, setExcelFileName] = useState<string>('');
  const [parsingExcel, setParsingExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkImportResult | null>(null);

  // Villas & Edit modal states
  const [villas, setVillas] = useState<Villa[]>([]);
  const [uploadingTarget, setUploadingTarget] = useState<string | null>(null);
  const [newVilla, setNewVilla] = useState({
    name: '',
    subtitle: '',
    address: '',
    distance_to_haram: '',
    location_url: '',
    latitude: '' as number | '',
    longitude: '' as number | '',
    capacity: 6,
    bedrooms: 2,
    area_sqm: 160,
    amenitiesText: '۲ خواب مستر، آشپزخانه کامل، پارکینگ مسقف، اینترنت پرسرعت',
    image_url: '',
    gallery: ['', '', ''] as [string, string, string],
    video_url: '',
  });
  const [editingVilla, setEditingVilla] = useState<{
    id: number;
    name: string;
    subtitle: string;
    address: string;
    distance_to_haram: string;
    location_url: string;
    latitude: number | '';
    longitude: number | '';
    capacity: number;
    bedrooms: number;
    area_sqm: number;
    amenitiesText: string;
    image_url: string;
    gallery: [string, string, string];
    video_url: string;
  } | null>(null);

  // Booking edit/reschedule modal
  const [editingBooking, setEditingBooking] = useState<{
    id: number;
    tracking_code: string;
    villa_id: number;
    checkin_jalali: string;
    nights: number;
    full_name: string;
    province: string;
    department: string;
    guests_count: number;
    notes: string;
  } | null>(null);

  // Exceptions & Users RBAC states
  const [exceptions, setExceptions] = useState<QuotaExceptionRecord[]>([]);
  const [newException, setNewException] = useState<{
    national_id: string;
    personnel_code: string;
    full_name: string;
    jalali_year: number;
    exception_type: ExceptionType;
    delta_quota: number;
    reason: string;
  }>({
    national_id: '',
    personnel_code: '',
    full_name: '',
    jalali_year: currentJalaliYear,
    exception_type: 'extra_quota',
    delta_quota: 1,
    reason: '',
  });
  const [revokingException, setRevokingException] = useState<QuotaExceptionRecord | null>(null);
  const [revokeReasonText, setRevokeReasonText] = useState('');

  const [adminUsersList, setAdminUsersList] = useState<AdminUserRecord[]>([]);
  const [newUserForm, setNewUserForm] = useState<{
    username: string;
    full_name: string;
    role: AdminRole;
    password: string;
    permissions: string[];
  }>({
    username: '',
    full_name: '',
    role: 'operator',
    password: '',
    permissions: ['overview.view', 'bookings.view', 'bookings.create'],
  });
  const [resetPwdUserId, setResetPwdUserId] = useState<number | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');

  // Exports & JSON Restore states
  const [exportingType, setExportingType] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestoreBackup, setPendingRestoreBackup] = useState<Record<string, any> | null>(null);
  const [restoringJson, setRestoringJson] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [pwdChange, setPwdChange] = useState({ current: '', next: '' });
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [detailsModalBooking, setDetailsModalBooking] = useState<AdminBookingRecord | null>(null);
  const [statusReasonModal, setStatusReasonModal] = useState<{
    booking: AdminBookingRecord;
    targetStatus: 'cancelled' | 'rejected';
  } | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');

  useEffect(() => {
    api
      .authStatus()
      .then((res) => setAuthStatus({ loaded: true, ...res }))
      .catch(() => setAuthStatus({ loaded: true, configured: true, envOverride: false }));
  }, [api]);

  useEffect(() => {
    if (!token) {
      setAdminUser(null);
      return;
    }
    api
      .me()
      .then((res) => setAdminUser(res.user))
      .catch((err: any) => {
        if (String(err?.message).includes('منقضی') || String(err?.message).includes('غیرمجاز')) {
          onAuthToken(null);
        }
      });
  }, [token, api, onAuthToken]);

  const role: AdminRole = adminUser?.role ?? 'super_admin';
  const hasPermission = (permission: string) => Boolean(adminUser?.isOwner || adminUser?.permissions?.includes('*') || adminUser?.permissions?.includes(permission));
  const canManageBookings = hasPermission('bookings.view');
  const canManageContentAndSettings = hasPermission('content.view') || hasPermission('content.update') || hasPermission('settings.view') || hasPermission('settings.update');
  const canManageUsersAndRestore = hasPermission('users.manage');
  const canViewExports = hasPermission('exports.data') || hasPermission('exports.project') || hasPermission('exports.xlsx');

  useEffect(() => {
    if (!adminUser) return;
    const available: Array<[AdminTab, string[]]> = [
      ['overview', ['overview.view']],
      ['bookings', ['bookings.view', 'bookings.update', 'bookings.create']],
      ['employees', ['employees.view', 'employees.update']],
      ['exceptions', ['exceptions.view', 'exceptions.update']],
      ['cms', ['content.view', 'content.update']],
      ['settings', ['settings.view', 'settings.update']],
      ['blackouts', ['blackouts.view', 'blackouts.update']],
      ['villas', ['villas.view', 'villas.update']],
      ['users', ['users.manage']],
      ['exports', ['exports.data', 'exports.project', 'exports.xlsx', 'exports.restore']],
      ['security', ['security.view']],
    ];
    const first = available.find(([, permissions]) => permissions.some(hasPermission));
    if (first) setActiveTab(first[0]);
  }, [adminUser?.userId]);

  const loadTabData = useCallback(async () => {
    if (!token) return;
    setActionError(null);
    try {
      if (activeTab === 'overview') {
        const data = await api.overview(selectedYear);
        setStats(data);
      } else if (activeTab === 'bookings') {
        const canViewBookings = hasPermission('bookings.view') || hasPermission('bookings.update');
        const [bRes, vRes, lRes, pRes] = await Promise.all([
          canViewBookings ? api.listBookings({
            year: selectedYear,
            status: bookingStatusFilter,
            villaId: bookingVillaFilter !== 'all' ? Number(bookingVillaFilter) : undefined,
            province: bookingProvinceFilter !== 'all' ? bookingProvinceFilter : undefined,
            search: bookingSearch,
          }) : Promise.resolve({ bookings: [] as AdminBookingRecord[] }),
          hasPermission('villas.view') || hasPermission('villas.update') || hasPermission('bookings.create')
            ? api.listVillas()
            : Promise.resolve({ villas: [] as Villa[] }),
          canViewBookings ? api.listDateLotteries(selectedYear) : Promise.resolve({ dates: [] }),
          hasPermission('bookings.create') ? api.listStayPackages(selectedYear) : Promise.resolve({ packages: [] }),
        ]);
        setBookings(bRes.bookings);
        setVillas(vRes.villas);
        setAdminBookingPackages(pRes.packages.filter((item) => item.status === 'open'));
        setLotteryDates(lRes.dates);
        setLotteryWinnerSelections((previous) => Object.fromEntries(
          lRes.dates.map((item) => [
            item.checkin_iso,
            previous[item.checkin_iso] && item.applicants.some((a) => String(a.id) === previous[item.checkin_iso])
              ? previous[item.checkin_iso]
              : String(item.applicants[0]?.id ?? ''),
          ]),
        ));
      } else if (activeTab === 'settings' || activeTab === 'cms') {
        const res = await api.getSettings();
        setSettingsForm(res.settings);
      } else if (activeTab === 'blackouts') {
        const [bRes, vRes] = await Promise.all([
          api.listBlackouts(),
          hasPermission('villas.view') || hasPermission('villas.update')
            ? api.listVillas()
            : Promise.resolve({ villas: [] as Villa[] }),
        ]);
        setBlackouts(bRes.blackouts);
        setVillas(vRes.villas);
      } else if (activeTab === 'employees') {
        const res = await api.listEmployees(empSearch);
        setEmployees(res.employees);
      } else if (activeTab === 'exceptions') {
        const res = await api.listExceptions(selectedYear);
        setExceptions(res.exceptions);
      } else if (activeTab === 'villas') {
        const res = await api.listVillas();
        setVillas(res.villas);
      } else if (activeTab === 'users') {
        const res = await api.listUsers();
        setAdminUsersList(res.users);
      } else if (activeTab === 'security') {
        const res = await api.listAuditLogs();
        setAuditLogs(res.logs);
      }
    } catch (err: any) {
      if (String(err?.message).includes('منقضی') || String(err?.message).includes('غیرمجاز')) {
        onAuthToken(null);
      } else {
        setActionError(err?.message || 'خطا در دریافت اطلاعات');
      }
    }
  }, [
    token,
    activeTab,
    selectedYear,
    bookingStatusFilter,
    bookingProvinceFilter,
    bookingVillaFilter,
    bookingSearch,
    empSearch,
    adminUser,
    api,
    onAuthToken,
  ]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      if (!authStatus.configured) {
        if (passwordInput.length < 8) {
          throw new Error('گذرواژه مدیر باید حداقل ۸ کاراکتر باشد.');
        }
        if (passwordInput !== confirmPasswordInput) {
          throw new Error('گذرواژه و تکرار آن یکسان نیست.');
        }
        const res = await api.bootstrapAuth(passwordInput);
        setAuthStatus((s) => ({ ...s, configured: true }));
        setAdminUser(res.user);
        onAuthToken(res.token);
      } else {
        const res = await api.login(passwordInput, usernameInput.trim() || 'admin');
        setAdminUser(res.user);
        onAuthToken(res.token);
      }
      setPasswordInput('');
      setConfirmPasswordInput('');
    } catch (err: any) {
      setAuthError(err?.message || 'خطا در احراز هویت');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleDateLotteryDraw(checkinIso: string) {
    setActionError(null);
    setLotteryResultMsg(null);
    setLotteryDrawingDate(checkinIso);
    try {
      const group = lotteryDates.find((item) => item.checkin_iso === checkinIso);
      if (!group) throw new Error('فهرست متقاضیان این نوبت پیدا نشد؛ فهرست را تازه‌سازی کنید.');
      const result = group.applicant_count === 1
        ? await api.approveSingleApplicant(checkinIso)
        : await api.drawDateLottery(checkinIso);
      setLotteryResultMsg(
        group.applicant_count === 1
          ? `پس از بررسی مدیر، درخواست ${result.winner.full_name} تأیید شد.`
          : `قرعه‌کشی با موفقیت انجام شد؛ ${result.winner.full_name} برنده شد و رزرو او تأیید شد. سایر درخواست‌ها رد شدند.`,
      );
      await loadTabData();
      setPackageRefreshSignal((value) => value + 1);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در تعیین تکلیف نوبت اقامت');
    } finally {
      setLotteryDrawingDate(null);
    }
  }

  async function handleManualDateLotterySelection(checkinIso: string) {
    const winnerId = Number(lotteryWinnerSelections[checkinIso]);
    if (!Number.isInteger(winnerId) || winnerId <= 0) {
      setActionError('ابتدا متقاضی موردنظر را برای انتخاب دستی مشخص کنید.');
      return;
    }
    const selected = lotteryDates.find((item) => item.checkin_iso === checkinIso)
      ?.applicants.find((applicant) => applicant.id === winnerId);
    if (!selected || !window.confirm(`انتخاب دستی «${selected.full_name}» به‌عنوان برنده این تاریخ و رد سایر متقاضیان را تأیید می‌کنید؟`)) return;
    setActionError(null);
    setLotteryResultMsg(null);
    setLotteryDrawingDate(checkinIso);
    try {
      const result = await api.selectDateLotteryWinner(checkinIso, winnerId);
      setLotteryResultMsg(`انتخاب دستی مدیر ثبت شد؛ ${result.winner.full_name} تأیید شد و سایر درخواست‌های این تاریخ رد شدند.`);
      await loadTabData();
      setPackageRefreshSignal((value) => value + 1);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت انتخاب دستی');
    } finally {
      setLotteryDrawingDate(null);
    }
  }

  async function handleStatusChange(bookingId: number, status: BookingStatus, reason?: string) {
    setActionError(null);
    try {
      await api.updateBookingStatus(bookingId, status, reason);
      setStatusReasonModal(null);
      setCancelReasonText('');
      await loadTabData();
      setPackageRefreshSignal((value) => value + 1);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در تغییر وضعیت');
    }
  }

  async function handleDeleteBooking(booking: AdminBookingRecord) {
    const confirmed = window.confirm(`رزرو ${booking.tracking_code} متعلق به «${booking.full_name}» حذف شود؟ این عملیات دائمی است و در گزارش حسابرسی ثبت می‌شود.`);
    if (!confirmed) return;
    setActionError(null);
    try {
      await api.deleteBooking(booking.id);
      if (detailsModalBooking?.id === booking.id) setDetailsModalBooking(null);
      await loadTabData();
      setPackageRefreshSignal((value) => value + 1);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در حذف رزرو');
    }
  }

  async function handleSaveReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!editingBooking) return;
    setActionError(null);
    try {
      await api.rescheduleBooking(editingBooking.id, {
        villa_id: editingBooking.villa_id,
        checkin_jalali: normalizeDigits(editingBooking.checkin_jalali),
        nights: editingBooking.nights,
        full_name: editingBooking.full_name,
        province: editingBooking.province,
        department: editingBooking.department,
        guests_count: editingBooking.guests_count,
        notes: editingBooking.notes,
      });
      setEditingBooking(null);
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ویرایش رزرو');
    }
  }

  async function handleUploadImage(
    targetKey: string,
    file: File | undefined,
    onSuccess: (url: string) => void,
    scope: 'content' | 'villa' = 'content',
  ) {
    if (!file) return;
    setUploadingTarget(targetKey);
    setActionError(null);
    try {
      const res = await api.uploadImage(file, scope);
      onSuccess(res.url);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در بارگذاری تصویر');
    } finally {
      setUploadingTarget(null);
    }
  }

  async function handleUploadVideo(targetKey: string, file: File | undefined, onSuccess: (url: string) => void) {
    if (!file) return;
    setUploadingTarget(targetKey);
    setActionError(null);
    try {
      const result = await api.uploadVideo(file);
      onSuccess(result.url);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در بارگذاری ویدئو');
    } finally {
      setUploadingTarget(null);
    }
  }

  function updateSiteContent<K extends keyof SiteContent>(key: K, value: SiteContent[K]) {
    setSettingsForm((prev) =>
      prev
        ? {
            ...prev,
            site_content: {
              ...prev.site_content,
              [key]: value,
            },
          }
        : prev,
    );
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    setSettingsMsg(null);
    setActionError(null);
    try {
      const res = await api.updateSettings(settingsForm);
      setSettingsForm(res.settings);
      setSettingsMsg('تمامی تنظیمات، متون و تصاویر با موفقیت در پایگاه‌داده ذخیره و اعمال شد.');
      await onGlobalDataRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ذخیره تنظیمات');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateBlackout(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    try {
      await api.createBlackout({
        villa_id: newBlackout.villa_id ? Number(newBlackout.villa_id) : null,
        start_jalali: normalizeDigits(newBlackout.start_jalali),
        end_jalali: normalizeDigits(newBlackout.end_jalali),
        reason: newBlackout.reason,
      });
      setNewBlackout((b) => ({ ...b, reason: '' }));
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت مسدودسازی');
    }
  }

  async function handleCreateEmployee(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    if (!isValidIranianNationalId(normalizeNationalId(newEmp.national_id))) {
      setActionError('کد ملی واردشده معتبر نیست.');
      return;
    }
    try {
      await api.createEmployee(newEmp);
      setNewEmp({
        national_id: '',
        personnel_code: '',
        full_name: '',
        mobile: '',
        province: provinces[0] ?? 'تهران',
        department: '',
        extra_quota: 0,
        is_blocked: false,
        block_reason: '',
      });
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در افزودن همکار');
    }
  }

  async function handleExcelFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError(null);
    setBulkResult(null);
    setParsingExcel(true);
    try {
      const parsed = await parseEmployeesExcelFile(file, autoPadNid);
      setExcelRows(parsed);
      setExcelFileName(file.name);
    } catch (err: any) {
      setExcelRows([]);
      setExcelFileName('');
      setActionError(err?.message || 'خطا در خواندن فایل اکسل');
    } finally {
      setParsingExcel(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  }

  async function handleCommitBulkImport() {
    if (excelRows.length === 0) return;
    setImportingExcel(true);
    setActionError(null);
    try {
      const res = await api.bulkImportEmployees({
        rows: excelRows,
        mode: upsertMode ? 'upsert' : 'insert_only',
        auto_pad_national_id: autoPadNid,
      });
      setBulkResult(res);
      setExcelRows([]);
      setExcelFileName('');
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت اطلاعات گروهی');
    } finally {
      setImportingExcel(false);
    }
  }

  async function handleCreateVilla(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    try {
      const galleryClean = newVilla.gallery.map((g) => g.trim());
      const primaryImg = newVilla.image_url.trim() || galleryClean[0] || '';
      await api.createVilla({
        name: newVilla.name,
        subtitle: newVilla.subtitle,
        address: newVilla.address,
        distance_to_haram: newVilla.distance_to_haram,
        location_url: newVilla.location_url,
        latitude: newVilla.latitude === '' ? null : Number(newVilla.latitude),
        longitude: newVilla.longitude === '' ? null : Number(newVilla.longitude),
        capacity: Number(newVilla.capacity),
        bedrooms: Number(newVilla.bedrooms),
        area_sqm: Number(newVilla.area_sqm),
        amenities: newVilla.amenitiesText
          .split('،')
          .map((s) => s.trim())
          .filter(Boolean),
        image_url: primaryImg,
        gallery: galleryClean,
        video_url: newVilla.video_url,
      });
      setNewVilla({
        name: '',
        subtitle: '',
        address: '',
        distance_to_haram: '',
        location_url: '',
        latitude: '',
        longitude: '',
        capacity: 7,
        bedrooms: 2,
        area_sqm: 160,
        amenitiesText: '۲ خواب مستر، آشپزخانه کامل، پارکینگ مسقف، اینترنت پرسرعت',
        image_url: '',
        gallery: ['', '', ''],
        video_url: '',
      });
      await loadTabData();
      await onGlobalDataRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت اقامتگاه جدید');
    }
  }

  async function handleSaveEditVilla(e: React.FormEvent) {
    e.preventDefault();
    if (!editingVilla) return;
    setActionError(null);
    try {
      const galleryClean = editingVilla.gallery.map((g) => g.trim());
      const primaryImg = editingVilla.image_url.trim() || galleryClean[0] || '';
      await api.updateVilla(editingVilla.id, {
        name: editingVilla.name,
        subtitle: editingVilla.subtitle,
        address: editingVilla.address,
        distance_to_haram: editingVilla.distance_to_haram,
        location_url: editingVilla.location_url,
        latitude: editingVilla.latitude === '' ? null : Number(editingVilla.latitude),
        longitude: editingVilla.longitude === '' ? null : Number(editingVilla.longitude),
        capacity: editingVilla.capacity,
        bedrooms: editingVilla.bedrooms,
        area_sqm: editingVilla.area_sqm,
        amenities: editingVilla.amenitiesText
          .split('،')
          .map((s) => s.trim())
          .filter(Boolean),
        image_url: primaryImg,
        gallery: galleryClean,
        video_url: editingVilla.video_url,
      });
      setEditingVilla(null);
      await loadTabData();
      await onGlobalDataRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ویرایش اقامتگاه');
    }
  }

  async function handleCreateAdminBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!newAdminBooking.villa_id || !newAdminBooking.package_id) {
      setActionError('اقامتگاه و بسته اقامتی را انتخاب کنید.');
      return;
    }
    setCreatingAdminBooking(true);
    setActionError(null);
    setAdminBookingMsg(null);
    try {
      const result = await api.createAdminBooking(newAdminBooking);
      setAdminBookingMsg('درخواست رزرو با کد رهگیری ' + result.booking.tracking_code + ' ثبت شد و برای تعیین تکلیف در فهرست قرعه‌کشی قرار گرفت.');
      setNewAdminBooking((previous) => ({ ...previous, full_name: '', national_id: '', personnel_code: '', mobile: '', companion_names: '', companion_national_ids: '', notes: '' }));
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت رزرو توسط مدیر');
    } finally {
      setCreatingAdminBooking(false);
    }
  }

  async function handleFullExcelDownload() {
    setExportingType('xlsx');
    setExportSuccess(null);
    setActionError(null);
    try {
      const [statsRes, bookingsRes, empRes, blackoutsRes, villasRes, logsRes, exRes] =
        await Promise.all([
          api.overview(selectedYear),
          api.listBookings({ year: selectedYear, status: 'all' }),
          api.listEmployees(''),
          api.listBlackouts(),
          api.listVillas(),
          api.listAuditLogs(),
          api.listExceptions(selectedYear),
        ]);
      await exportFullSystemWorkbookXlsx({
        stats: statsRes,
        bookings: bookingsRes.bookings,
        employees: empRes.employees,
        blackouts: blackoutsRes.blackouts,
        villas: villasRes.villas,
        auditLogs: logsRes.logs,
        exceptions: exRes.exceptions,
        year: selectedYear,
      });
      setExportSuccess('فایل اکسل جامع سامانه با موفقیت دانلود شد.');
    } catch (err: any) {
      setActionError(err?.message || 'خطا در تولید گزارش اکسل جامع');
    } finally {
      setExportingType(null);
    }
  }

  async function handleJsonBackupDownload() {
    setExportingType('json');
    setExportSuccess(null);
    setActionError(null);
    try {
      await api.downloadFullJson();
      setExportSuccess('فایل پشتیبان کامل اطلاعات سامانه (JSON) دریافت شد.');
    } catch (err: any) {
      setActionError(err?.message || 'خطا در دریافت پشتیبان JSON');
    } finally {
      setExportingType(null);
    }
  }

  async function handleProjectZipDownload() {
    setExportingType('zip');
    setExportSuccess(null);
    setActionError(null);
    try {
      await api.downloadProjectZip();
      setExportSuccess('فایل فشرده کل سورس پروژه (ZIP) با موفقیت دریافت شد.');
    } catch (err: any) {
      setActionError(err?.message || 'خطا در دریافت فایل پروژه');
    } finally {
      setExportingType(null);
    }
  }

  async function handleRestoreFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setActionError(null);
    setExportSuccess(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.villas) ||
        !Array.isArray(parsed.bookings) ||
        !Array.isArray(parsed.employees) ||
        !Array.isArray(parsed.blackouts)
      ) {
        throw new Error('ساختار فایل پشتیبان JSON معتبر نیست.');
      }
      setPendingRestoreBackup(parsed);
    } catch (err: any) {
      setActionError(err?.message || 'خطا در خواندن فایل پشتیبان JSON');
    }
  }

  async function handleConfirmRestoreJson() {
    if (!pendingRestoreBackup) return;
    setRestoringJson(true);
    setActionError(null);
    setExportSuccess(null);
    try {
      const res = await api.restoreBackupJson(pendingRestoreBackup);
      setPendingRestoreBackup(null);
      setExportSuccess(
        `بازیابی با موفقیت انجام شد (${toPersianDigits(res.restored.bookings)} رزرو، ${toPersianDigits(res.restored.employees)} همکار، ${toPersianDigits(res.restored.villas)} اقامتگاه).`,
      );
      await onGlobalDataRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در بازیابی پشتیبان JSON');
    } finally {
      setRestoringJson(false);
    }
  }

  async function handleCreateException(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    const nid = normalizeNationalId(newException.national_id);
    if (!isValidIranianNationalId(nid)) {
      setActionError('کد ملی واردشده معتبر نیست.');
      return;
    }
    if (newException.reason.trim().length < 3) {
      setActionError('ثبت دلیل مشخص برای اعمال استثنا الزامی است.');
      return;
    }
    try {
      await api.createException({
        national_id: nid,
        personnel_code: newException.personnel_code.trim() || undefined,
        full_name: newException.full_name.trim() || undefined,
        jalali_year: newException.jalali_year,
        exception_type: newException.exception_type,
        delta_quota: newException.delta_quota,
        reason: newException.reason.trim(),
      });
      setNewException({
        national_id: '',
        personnel_code: '',
        full_name: '',
        jalali_year: selectedYear,
        exception_type: 'extra_quota',
        delta_quota: 1,
        reason: '',
      });
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ثبت استثنا');
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    try {
      await api.createUser({
        username: newUserForm.username.trim().toLowerCase(),
        full_name: newUserForm.full_name.trim(),
        role: newUserForm.role,
        password: newUserForm.password,
        permissions: newUserForm.permissions,
      });
      setNewUserForm({ username: '', full_name: '', role: 'operator', password: '', permissions: ['overview.view', 'bookings.view', 'bookings.create'] });
      await loadTabData();
    } catch (err: any) {
      setActionError(err?.message || 'خطا در ایجاد کاربر جدید');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    setActionError(null);
    try {
      await api.changePassword(pwdChange.current, pwdChange.next);
      setPwdChange({ current: '', next: '' });
      setPwdMsg('گذرواژه حساب کاربری شما با موفقیت تغییر یافت.');
    } catch (err: any) {
      setActionError(err?.message || 'خطا در تغییر گذرواژه');
    }
  }

  // Auth Gate Screen
  if (!token) {
    return (
      <section className="mx-auto max-w-md px-4 py-16">
        <div className="bg-white border border-[#E6E0D6] rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-[#0E6B74] mb-3">
            <KeyRound className="w-5 h-5" />
            <span className="text-xs font-bold">احراز هویت امن پنل مدیریت</span>
          </div>

          <h1 className="text-xl font-bold text-[#1C1917]">
            {!authStatus.loaded
              ? 'در حال بررسی وضعیت سامانه...'
              : authStatus.configured
                ? 'ورود به پنل مدیریت اقامتگاه'
                : 'تنظیم اولیه گذرواژه مدیر کل سیستم'}
          </h1>

          <p className="text-xs sm:text-sm text-[#57534E] mt-2 leading-relaxed">
            {authStatus.configured
              ? 'برای دسترسی به رزروها، تنظیمات سهمیه سالانه و گزارش‌های امنیتی، نام کاربری و گذرواژه خود را وارد کنید.'
              : 'هنوز گذرواژه‌ای برای مدیریت تعریف نشده است. یک گذرواژه قوی (حداقل ۸ کاراکتر) تعیین کنید؛ این فرم پس از ثبت قفل می‌شود.'}
          </p>

          <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
            {authStatus.configured && (
              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  نام کاربری
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="admin"
                  className="w-full px-3.5 py-2.5 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
                  required
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                گذرواژه مدیریت
              </label>
              <input
                type="password"
                dir="ltr"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
                required
              />
            </div>

            {!authStatus.configured && (
              <div>
                <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                  تکرار گذرواژه
                </label>
                <input
                  type="password"
                  dir="ltr"
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
                  required
                />
              </div>
            )}

            {authError && (
              <div className="flex items-center gap-2 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting || !authStatus.loaded}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] transition-colors cursor-pointer"
            >
              {authSubmitting
                ? 'در حال بررسی...'
                : authStatus.configured
                  ? 'ورود به پنل مدیریت'
                  : 'ثبت گذرواژه و ورود'}
            </button>
          </form>
        </div>
      </section>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    ...(hasPermission('overview.view') ? [{ id: 'overview' as AdminTab, label: 'داشبورد و آمار', icon: <BarChart3 className="w-4 h-4" /> }] : []),
    ...(hasPermission('bookings.view') || hasPermission('bookings.update') || hasPermission('bookings.create') ? [{ id: 'bookings' as AdminTab, label: 'مدیریت رزروها', icon: <ClipboardList className="w-4 h-4" /> }] : []),
    ...(hasPermission('employees.view') || hasPermission('employees.update') ? [{ id: 'employees' as AdminTab, label: 'همکاران و اکسل گروهی', icon: <Users className="w-4 h-4" /> }] : []),
    ...(hasPermission('exceptions.view') || hasPermission('exceptions.update') ? [{ id: 'exceptions' as AdminTab, label: 'استثناهای سهمیه', icon: <ShieldAlert className="w-4 h-4" /> }] : []),
    ...(hasPermission('content.view') || hasPermission('content.update') ? [{ id: 'cms' as AdminTab, label: 'محتوا، متون و تصاویر', icon: <FileText className="w-4 h-4" /> }] : []),
    ...(hasPermission('settings.view') || hasPermission('settings.update') ? [{ id: 'settings' as AdminTab, label: 'تنظیمات کل سیستم', icon: <SettingsIcon className="w-4 h-4" /> }] : []),
    ...(hasPermission('blackouts.view') || hasPermission('blackouts.update') ? [{ id: 'blackouts' as AdminTab, label: 'مسدودسازی تاریخ‌ها', icon: <CalendarOff className="w-4 h-4" /> }] : []),
    ...(hasPermission('villas.view') || hasPermission('villas.update') ? [{ id: 'villas' as AdminTab, label: 'مدیریت ویلاها و عکس‌ها', icon: <Building2 className="w-4 h-4" /> }] : []),
    ...(canManageUsersAndRestore ? [{ id: 'users' as AdminTab, label: 'کاربران و نقش‌ها', icon: <UserCog className="w-4 h-4" /> }] : []),
    ...(canViewExports || hasPermission('exports.restore') ? [{ id: 'exports' as AdminTab, label: 'پشتیبان و دانلود کل پروژه', icon: <Archive className="w-4 h-4" /> }] : []),
    ...(hasPermission('security.view') ? [{ id: 'security' as AdminTab, label: 'گزارش امنیت', icon: <ShieldCheck className="w-4 h-4" /> }] : []),
  ];

  const validPreviewCount = excelRows.filter((r) => r.clientValid).length;
  const invalidPreviewCount = excelRows.length - validPreviewCount;

  return (
    <div className="admin-workspace mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sidebar */}
        <aside className="lg:col-span-3 bg-white border border-[#E6E0D6] rounded-xl p-3 space-y-1">
          <div className="px-3 py-2.5 border-b border-[#E6E0D6] mb-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#1C1917]">بخش‌های مدیریت</span>
              <label htmlFor="admin-report-year" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#42684A]">
                سال گزارش
                <input
                id="admin-report-year"
                type="text"
                inputMode="numeric"
                dir="ltr"
                maxLength={4}
                key={selectedYear}
                defaultValue={toPersianDigits(selectedYear)}
                aria-label="سال گزارش"
                onBlur={(e) => {
                  const year = Number(normalizeDigits(e.currentTarget.value));
                  if (Number.isInteger(year) && year >= 1380 && year <= 9998) {
                    setSelectedYear(year);
                  } else {
                    e.currentTarget.value = toPersianDigits(selectedYear);
                  }
                }}
                className="w-24 rounded-lg border border-[#BFD9C4] bg-[#F4F9F4] px-2 py-1 text-center text-xs font-extrabold tabular-nums text-[#244F35] focus:border-[#287A4B] focus:outline-none"
                />
              </label>
            </div>
            {adminUser && (
              <div className="text-[11px] bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                <span className="font-semibold text-[#1C1917] truncate">{adminUser.fullName}</span>
                <span className="text-[#0E6B74] font-medium shrink-0">
                  {ADMIN_ROLE_META[adminUser.role].label}
                </span>
              </div>
            )}
          </div>

          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === item.id
                  ? 'admin-nav-active bg-[#0E6B74] text-white'
                  : 'text-[#57534E] hover:bg-[#FAF8F5] hover:text-[#1C1917]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}

          <div className="pt-2 mt-2 border-t border-[#E6E0D6]">
            <button
              type="button"
              onClick={() => onAuthToken(null)}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>خروج از حساب مدیریت</span>
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <div className="lg:col-span-9 space-y-6">
          {actionError && (
            <div className="flex items-center gap-2 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-4">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}
          {lotteryResultMsg && (
            <div className="flex items-center gap-2 text-sm text-[#166534] bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl p-4">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{lotteryResultMsg}</span>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && stats && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">کل درخواست‌ها</p>
                  <p className="text-xl font-bold text-[#1C1917] tabular-nums mt-1">
                    {toPersianDigits(stats.total_bookings)}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">تایید شده / مقیم</p>
                  <p className="text-xl font-bold text-[#15803D] tabular-nums mt-1">
                    {toPersianDigits(stats.confirmed_bookings)}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">در انتظار تایید</p>
                  <p className="text-xl font-bold text-[#B45309] tabular-nums mt-1">
                    {toPersianDigits(stats.pending_bookings)}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">لغو / رد شده</p>
                  <p className="text-xl font-bold text-[#9F1239] tabular-nums mt-1">
                    {toPersianDigits(stats.cancelled_bookings + stats.rejected_bookings)}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">ظرفیت شب آزاد</p>
                  <p className="text-xl font-bold text-[#0E6B74] tabular-nums mt-1">
                    {toPersianDigits(stats.remaining_capacity_nights)}
                  </p>
                  <p className="text-[10px] text-[#57534E] tabular-nums mt-0.5">
                    اشغال: {toPersianDigits(stats.occupied_nights_current_year)} شب (
                    {toPersianDigits(stats.occupancy_percent_current_year)}٪)
                  </p>
                </div>
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-4">
                  <p className="text-xs text-[#57534E]">تلاش تکراری مسدود</p>
                  <p className="text-xl font-bold text-[#B91C1C] tabular-nums mt-1">
                    {toPersianDigits(stats.blocked_attempts_count)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-[#E6E0D6] rounded-xl p-5">
                  <h2 className="text-base font-bold text-[#1C1917] mb-4">
                    پراکندگی رزرو در ۱۲ ماه سال {toPersianDigits(selectedYear)}
                  </h2>
                  <div className="space-y-2.5">
                    {stats.by_month.map((m) => {
                      const pct = Math.min(100, Math.round((m.nights / 31) * 100));
                      return (
                        <div key={m.month} className="grid grid-cols-12 items-center gap-2 text-xs">
                          <span className="col-span-3 font-medium text-[#1C1917]">{m.name}</span>
                          <div className="col-span-6 h-2.5 bg-[#FAF8F5] border border-[#E6E0D6] rounded-full overflow-hidden">
                            <div className="h-full bg-[#0E6B74]" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="col-span-3 text-left text-[#57534E] tabular-nums">
                            {toPersianDigits(m.count)} نوبت ({toPersianDigits(m.nights)} شب)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-[#E6E0D6] rounded-xl p-5">
                  <h2 className="text-base font-bold text-[#1C1917] mb-4">
                    توزیع استانی همکاران
                  </h2>
                  {stats.by_province.length === 0 ? (
                    <p className="text-sm text-[#57534E]">
                      هنوز رزرو فعالی در سال {toPersianDigits(selectedYear)} ثبت نشده است.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {stats.by_province.slice(0, 10).map((p) => (
                        <div
                          key={p.province}
                          className="flex items-center justify-between text-sm border-b border-[#FAF8F5] pb-2"
                        >
                          <span className="text-[#1C1917]">{p.province}</span>
                          <span className="font-bold text-[#0E6B74] tabular-nums">
                            {toPersianDigits(p.count)} رزرو
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: BOOKINGS */}
          {activeTab === 'bookings' && (
            <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-[#1C1917]">فهرست جامع رزروها</h2>
                <button
                  type="button"
                  onClick={() => exportBookingsXlsx(bookings, selectedYear)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>خروجی اکسل (.xlsx)</span>
                </button>
              </div>

              {token && hasPermission('bookings.create') && (
                <form onSubmit={handleCreateAdminBooking} className="rounded-2xl border-2 border-[#C7DCCB] bg-[#F7FBF7] p-4 space-y-3">
                  <div>
                    <h3 className="text-base font-extrabold text-[#174D2D]">ثبت رزرو توسط مدیر</h3>
                    <p className="mt-1 text-xs leading-5 text-[#526B58]">رزرو به نام همکار ثبت می‌شود، سهمیه و تداخل تقویم کنترل می‌شود و درخواست برای تعیین تکلیف در قرعه‌کشی قرار می‌گیرد.</p>
                  </div>
                  {adminBookingMsg && <p className="rounded-lg border border-[#BBF7D0] bg-white p-3 text-xs font-semibold text-[#166534]">{adminBookingMsg}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <label className="text-xs font-semibold">اقامتگاه
                      <select required value={newAdminBooking.villa_id || ''} onChange={(e) => setNewAdminBooking({...newAdminBooking,villa_id:Number(normalizeDigits(e.target.value))})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm">
                        <option value="">انتخاب اقامتگاه</option>
                        {villas.filter((v)=>v.is_active).map((v)=><option key={v.id} value={v.id}>{v.name}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-semibold">بسته اقامتی فعال
                      <select required value={newAdminBooking.package_id || ''} onChange={(e) => setNewAdminBooking({...newAdminBooking,package_id:Number(normalizeDigits(e.target.value))})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm">
                        <option value="">انتخاب بسته</option>
                        {adminBookingPackages.map((p)=><option key={p.id} value={p.id}>{p.title} · {p.checkin_jalali} تا {p.checkout_jalali}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-semibold">نام و نام خانوادگی
                      <input required value={newAdminBooking.full_name} onChange={(e)=>setNewAdminBooking({...newAdminBooking,full_name:e.target.value})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm"/>
                    </label>
                    <label className="text-xs font-semibold">کد ملی همکار
                      <input required dir="ltr" maxLength={10} value={newAdminBooking.national_id} onChange={(e)=>setNewAdminBooking({...newAdminBooking,national_id:normalizeNationalId(e.target.value)})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm font-code"/>
                    </label>
                    <label className="text-xs font-semibold">کد پرسنلی
                      <input dir="ltr" value={newAdminBooking.personnel_code} onChange={(e)=>setNewAdminBooking({...newAdminBooking,personnel_code:normalizeDigits(e.target.value)})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm font-code"/>
                    </label>
                    <label className="text-xs font-semibold">شماره همراه
                      <input required dir="ltr" value={newAdminBooking.mobile} onChange={(e)=>setNewAdminBooking({...newAdminBooking,mobile:normalizeDigits(e.target.value)})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm font-code"/>
                    </label>
                    <label className="text-xs font-semibold">استان محل خدمت
                      <select value={newAdminBooking.province} onChange={(e)=>setNewAdminBooking({...newAdminBooking,province:e.target.value})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm">
                        <option value="">انتخاب استان</option>
                        {provinces.map((p)=><option key={p} value={p}>{p}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-semibold">واحد / اداره کل
                      <input value={newAdminBooking.department} onChange={(e)=>setNewAdminBooking({...newAdminBooking,department:e.target.value})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm"/>
                    </label>
                    <label className="text-xs font-semibold">تعداد نفرات
                      <input required type="text" inputMode="numeric" min={1} max={50} value={toPersianDigits(newAdminBooking.guests_count)} onChange={(e)=>setNewAdminBooking({...newAdminBooking,guests_count:Number(normalizeDigits(e.target.value))})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm"/>
                    </label>
                    <label className="text-xs font-semibold sm:col-span-2">نام همراهان (با ویرگول یا خط جدید جدا کنید)
                      <input value={newAdminBooking.companion_names} onChange={(e)=>setNewAdminBooking({...newAdminBooking,companion_names:e.target.value})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm"/>
                    </label>
                    <label className="text-xs font-semibold sm:col-span-2">کد ملی همراهان (به همان ترتیب)
                      <input dir="ltr" value={newAdminBooking.companion_national_ids} onChange={(e)=>setNewAdminBooking({...newAdminBooking,companion_national_ids:normalizeDigits(e.target.value)})} placeholder="کدها را با ویرگول یا خط جدید جدا کنید" className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm font-code"/>
                    </label>
                    <label className="text-xs font-semibold lg:col-span-3">توضیحات
                      <textarea rows={2} value={newAdminBooking.notes} onChange={(e)=>setNewAdminBooking({...newAdminBooking,notes:e.target.value})} className="mt-1 w-full rounded-lg border border-[#DCE9DE] bg-white px-3 py-2 text-sm"/>
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" disabled={creatingAdminBooking || !adminBookingPackages.length || !villas.some((v)=>v.is_active)} className="rounded-lg bg-[#166534] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                      {creatingAdminBooking ? 'در حال ثبت...' : 'ثبت درخواست رزرو'}
                    </button>
                  </div>
                  {!adminBookingPackages.length && <p className="text-xs text-[#92400E]">برای ثبت رزرو مدیریتی ابتدا باید بسته اقامتی فعال تعریف شده باشد.</p>}
                </form>
              )}
              {token && (hasPermission('bookings.view') || hasPermission('bookings.update')) && (
                <div className="space-y-4 rounded-2xl border-2 border-[#C7DCCB] bg-[#F7FBF7] p-3 sm:p-5">
                  <div className="border-b border-[#D7E7D9] pb-3">
                    <h3 className="text-base font-extrabold text-[#174D2D]">بسته‌های اقامتی و قرعه‌کشی</h3>
                    <p className="mt-1 text-xs leading-6 text-[#526B58]">این فهرست فقط درخواست‌های «در انتظار قرعه‌کشی» سال انتخاب‌شده را نشان می‌دهد. با یک متقاضی، مدیر درخواست را تأیید یا رد می‌کند؛ با دو متقاضی یا بیشتر، گزینه قرعه‌کشی تصادفی یا انتخاب دستی فعال می‌شود. تعیین برنده به دسترسی ویرایش رزرو نیاز دارد.</p>
                  </div>
                  {hasPermission('bookings.update') && (
                    <StayPackageManager token={token} year={selectedYear} refreshSignal={packageRefreshSignal} />
                  )}
                  {!hasPermission('bookings.update') && <p className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs leading-5 text-[#92400E]">حساب شما فقط دسترسی مشاهده دارد؛ برای تأیید درخواست، قرعه‌کشی تصادفی یا انتخاب دستی باید دسترسی «ویرایش رزرو» فعال شود.</p>}
                  {lotteryDates.length > 0 ? (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-[#92400E]">مدیریت متقاضیان و تعیین برنده هر تاریخ</h3>
                    <p className="text-xs text-[#92400E] mt-1">متقاضیان هر نوبت اقامت در یک گروه قرار می‌گیرند. اگر یک متقاضی باشد، تأیید فقط با تصمیم مدیر انجام می‌شود؛ اگر چند متقاضی باشند، قرعه‌کشی تصادفی یا انتخاب دستی مدیر لازم است.</p>
                  </div>
                  <div className="space-y-3">
                    {lotteryDates.map((item) => (
                      <div key={item.checkin_iso} className="rounded-lg bg-white border border-[#FDE68A] p-3 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm text-[#1C1917]">
                            <strong>{item.package_title}</strong>
                            <span className="text-xs text-[#78716C] mr-2">{formatJalaliReadable(item.checkin_jalali, true)} تا {formatJalaliReadable(item.checkout_jalali, true)}</span>
                            <span className="rounded-full bg-[#E4F3E7] px-2 py-1 text-xs font-bold text-[#174D2D]">{toPersianDigits(item.applicant_count)} متقاضی</span>
                          </div>
                          {hasPermission('bookings.update') && item.applicant_count === 1 && (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={lotteryDrawingDate !== null}
                                onClick={() => handleDateLotteryDraw(item.checkin_iso)}
                                className="px-4 py-2.5 text-sm font-bold text-white bg-[#166534] rounded-lg hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                              >
                                {lotteryDrawingDate === item.checkin_iso ? 'در حال ثبت نتیجه...' : 'تأیید تنها متقاضی توسط مدیر'}
                              </button>
                            </div>
                          )}
                          {hasPermission('bookings.update') && item.applicant_count === 1 && (
                            <button
                              type="button"
                              disabled={lotteryDrawingDate !== null}
                              onClick={() => {
                                const applicant = item.applicants[0];
                                if (applicant && window.confirm(`درخواست «${applicant.full_name}» رد شود؟`)) {
                                  void handleStatusChange(applicant.id, 'rejected', 'رد درخواست توسط مدیر');
                                }
                              }}
                              className="px-3 py-2 text-xs font-bold text-[#991B1B] bg-white border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] disabled:opacity-50 cursor-pointer"
                            >
                              رد درخواست
                            </button>
                          )}
                        </div>
                        {hasPermission('bookings.update') && item.applicant_count > 1 && (
                          <div className="rounded-lg border border-[#C7DCCB] bg-[#F5FAF6] p-3 space-y-2">
                            <div className="text-sm font-extrabold text-[#174D2D]">روش انتخاب برنده را مشخص کنید</div>
                            <p className="text-xs leading-5 text-[#526B58]">برای این بسته فقط یک نفر انتخاب می‌شود. یکی از دو روش زیر را انتخاب کنید؛ نتیجه پس از تأیید مدیر ثبت خواهد شد.</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <button
                                type="button"
                                aria-pressed={(lotterySelectionModes[item.checkin_iso] ?? 'random') === 'random'}
                                disabled={lotteryDrawingDate !== null}
                                onClick={() => setLotterySelectionModes((previous) => ({ ...previous, [item.checkin_iso]: 'random' }))}
                                className={`rounded-lg border px-3 py-3 text-sm font-bold transition ${(lotterySelectionModes[item.checkin_iso] ?? 'random') === 'random' ? 'border-[#287A4B] bg-[#E4F3E7] text-[#174D2D] ring-2 ring-[#287A4B]/20' : 'border-[#D6D3D1] bg-white text-[#57534E]'}`}
                              >
                                قرعه‌کشی تصادفی
                              </button>
                              <button
                                type="button"
                                aria-pressed={lotterySelectionModes[item.checkin_iso] === 'manual'}
                                disabled={lotteryDrawingDate !== null}
                                onClick={() => setLotterySelectionModes((previous) => ({ ...previous, [item.checkin_iso]: 'manual' }))}
                                className={`rounded-lg border px-3 py-3 text-sm font-bold transition ${lotterySelectionModes[item.checkin_iso] === 'manual' ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1E40AF] ring-2 ring-[#1D4ED8]/20' : 'border-[#D6D3D1] bg-white text-[#57534E]'}`}
                              >
                                انتخاب دستی مدیر
                              </button>
                            </div>
                            {(lotterySelectionModes[item.checkin_iso] ?? 'random') === 'random' && (
                              <button
                                type="button"
                                disabled={lotteryDrawingDate !== null}
                                onClick={() => handleDateLotteryDraw(item.checkin_iso)}
                                className="w-full rounded-lg bg-[#166534] px-4 py-3 text-sm font-extrabold text-white hover:bg-[#14532D] disabled:opacity-50"
                              >
                                {lotteryDrawingDate === item.checkin_iso ? 'در حال اجرای قرعه‌کشی...' : 'اجرای قرعه‌کشی و ثبت برنده'}
                              </button>
                            )}
                          </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {item.applicants.map((applicant) => (
                            <div key={applicant.id} className="rounded-md border border-[#E7E5E4] bg-[#FAFAF9] p-2 text-xs text-[#44403C] space-y-1">
                              <div className="font-bold text-[#1C1917]">{applicant.full_name} <span className="font-normal text-[#78716C]">({applicant.province})</span></div>
                              <div>کد پرسنلی: {applicant.personnel_code || 'ثبت نشده'} | اقامتگاه: {applicant.villa_name}</div>
                              <div>واحد: {applicant.department || 'ثبت نشده'} | تعداد همراهان: {toPersianDigits(Math.max(0, applicant.guests_count - 1))}</div>
                              {applicant.companion_names && <div>اسامی همراهان: {applicant.companion_names}</div>}
                              {applicant.companion_national_ids && <div>کد ملی همراهان: {applicant.companion_national_ids.split(',').map((id) => toPersianDigits(id)).join('، ')}</div>}
                              {applicant.notes && <div className="text-[#92400E]">توضیحات متقاضی: {applicant.notes}</div>}
                              <div className="text-[#78716C]">کد رهگیری: {applicant.tracking_code}</div>
                            </div>
                          ))}
                        </div>
                        {hasPermission('bookings.update') && item.applicant_count > 1 && lotterySelectionModes[item.checkin_iso] === 'manual' && (
                          <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 space-y-2">
                            <label className="block text-sm font-bold text-[#1E40AF]">متقاضی موردنظر را برای انتخاب دستی مشخص کنید</label>
                            <select
                              value={lotteryWinnerSelections[item.checkin_iso] ?? ''}
                              onChange={(e) => setLotteryWinnerSelections((previous) => ({ ...previous, [item.checkin_iso]: e.target.value }))}
                              disabled={lotteryDrawingDate !== null}
                              className="w-full px-3 py-3 text-sm bg-white border border-[#BFDBFE] rounded-lg"
                            >
                              <option value="">انتخاب متقاضی از فهرست...</option>
                              {item.applicants.map((applicant) => (
                                <option key={applicant.id} value={applicant.id}>{applicant.full_name} — {applicant.province} — {applicant.villa_name}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={lotteryDrawingDate !== null || !lotteryWinnerSelections[item.checkin_iso]}
                              onClick={() => handleManualDateLotterySelection(item.checkin_iso)}
                              className="w-full px-4 py-3 text-sm font-extrabold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
                            >
                              {lotteryDrawingDate === item.checkin_iso ? 'در حال ثبت نتیجه...' : 'تأیید نهایی انتخاب دستی مدیر'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[#BFD9C4] bg-white px-4 py-6 text-center">
                      <p className="text-sm font-bold text-[#315D3D]">در این سال درخواست معلقی برای تعیین برنده وجود ندارد.</p>
                      <p className="mt-1 text-xs leading-5 text-[#647067]">به‌محض ثبت درخواست همکاران برای بسته‌های باز، فهرست در همین بخش نمایش داده می‌شود. برای یک متقاضی، تأیید یا رد مدیر فعال است؛ گزینه‌های تصادفی و دستی فقط پس از ثبت حداقل دو درخواست برای یک تاریخ ظاهر می‌شوند.</p>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  type="text"
                  value={bookingSearch}
                  onChange={(e) => setBookingSearch(e.target.value)}
                  placeholder="جستجو با کد ملی، کد رهگیری، نام یا کد پرسنلی..."
                  className="sm:col-span-2 px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg focus:outline-none focus:border-[#0E6B74]"
                />
                <select
                  value={bookingStatusFilter}
                  onChange={(e) => setBookingStatusFilter(e.target.value)}
                  className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                >
                  <option value="all">همه وضعیت‌ها</option>
                  <option value="pending">در انتظار تایید</option>
                  <option value="lottery_pending">در انتظار قرعه‌کشی</option>
                  <option value="confirmed">تایید شده</option>
                  <option value="checked_in">ورود انجام‌شده (مقیم)</option>
                  <option value="completed">اقامت تکمیل‌شده</option>
                  <option value="cancelled">لغو شده</option>
                  <option value="rejected">رد شده</option>
                </select>
                <select
                  value={bookingProvinceFilter}
                  onChange={(e) => setBookingProvinceFilter(e.target.value)}
                  className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                >
                  <option value="all">همه استان‌ها</option>
                  {provinces.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <select
                  value={bookingVillaFilter}
                  onChange={(e) => setBookingVillaFilter(e.target.value)}
                  className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                >
                  <option value="all">همه اقامتگاه‌ها</option>
                  {villas.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[#E6E0D6] text-[#57534E]">
                      <th className="py-2.5 px-2 font-semibold">کد رهگیری</th>
                      <th className="py-2.5 px-2 font-semibold">همکار / استان</th>
                      <th className="py-2.5 px-2 font-semibold">کد ملی / پرسنلی</th>
                      <th className="py-2.5 px-2 font-semibold">بازه اقامت</th>
                      <th className="py-2.5 px-2 font-semibold">وضعیت</th>
                      <th className="py-2.5 px-2 font-semibold">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2EFE9]">
                    {bookings.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#57534E]">
                          موردی یافت نشد.
                        </td>
                      </tr>
                    ) : (
                      bookings.map((b) => {
                        const st = BOOKING_STATUS_META[b.status];
                        return (
                          <tr key={b.id} className="hover:bg-[#FAF8F5]/70">
                            <td className="py-3 px-2 font-code text-xs font-semibold text-[#0E6B74]">
                              {b.tracking_code}
                              <div className="text-[11px] font-sans text-[#57534E] font-normal">
                                {b.villa_name}
                              </div>
                            </td>
                            <td className="py-3 px-2">
                              <div className="font-semibold text-[#1C1917]">{b.full_name}</div>
                              <div className="text-xs text-[#57534E]">
                                {b.province} · {toPersianDigits(b.guests_count)} نفر
                              </div>
                            </td>
                            <td className="py-3 px-2 font-code text-xs tabular-nums">
                              <div>{b.national_id}</div>
                              <div className="text-[#57534E]">
                                {b.personnel_code} · {b.mobile}
                              </div>
                            </td>
                            <td className="py-3 px-2 text-xs tabular-nums">
                              <div>ورود: {formatJalaliReadable(b.checkin_jalali, true)}</div>
                              <div className="text-[#57534E]">
                                خروج: {formatJalaliReadable(b.checkout_jalali, true)}
                              </div>
                            </td>
                            <td className="py-3 px-2 text-xs font-bold">
                              <span
                                className={`inline-block px-2 py-0.5 rounded border ${st.badgeClass}`}
                              >
                                {st.label}
                              </span>
                            </td>
                            <td className="py-3 px-2">
                              <div className="flex flex-wrap gap-1.5 text-xs">
                                {hasPermission('bookings.delete') && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBooking(b)}
                                    className="inline-flex items-center gap-1 px-2 py-1 bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] rounded hover:bg-[#FEE2E2] cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>حذف</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDetailsModalBooking(b)}
                                  className="inline-flex items-center gap-1 px-2 py-1 bg-white text-[#1C1917] border border-[#E6E0D6] rounded hover:bg-[#FAF8F5] cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>جزئیات</span>
                                </button>
                                {canManageBookings && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingBooking({
                                          id: b.id,
                                          tracking_code: b.tracking_code,
                                          villa_id: b.villa_id,
                                          checkin_jalali: b.checkin_jalali,
                                          nights: b.nights,
                                          full_name: b.full_name,
                                          province: b.province,
                                          department: b.department,
                                          guests_count: b.guests_count,
                                          notes: b.notes,
                                        })
                                      }
                                      className="px-2 py-1 bg-[#FAF8F5] text-[#1C1917] border border-[#E6E0D6] rounded cursor-pointer"
                                    >
                                      ویرایش
                                    </button>
                                    {b.status === 'pending' && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleStatusChange(b.id, 'confirmed')}
                                          className="px-2 py-1 bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0] rounded cursor-pointer"
                                        >
                                          تایید
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setStatusReasonModal({
                                              booking: b,
                                              targetStatus: 'rejected',
                                            })
                                          }
                                          className="px-2 py-1 bg-[#FFF1F2] text-[#9F1239] border border-[#FECDD3] rounded cursor-pointer"
                                        >
                                          رد
                                        </button>
                                      </>
                                    )}
                                    {b.status === 'confirmed' && (
                                      <button
                                        type="button"
                                        onClick={() => handleStatusChange(b.id, 'checked_in')}
                                        className="px-2 py-1 bg-[#FAF8F5] text-[#0E6B74] border border-[#E6E0D6] rounded cursor-pointer"
                                      >
                                        تحویل
                                      </button>
                                    )}
                                    {b.status === 'checked_in' && (
                                      <button
                                        type="button"
                                        onClick={() => handleStatusChange(b.id, 'completed')}
                                        className="px-2 py-1 bg-[#FAF8F5] text-[#1C1917] border border-[#E6E0D6] rounded cursor-pointer"
                                      >
                                        تخلیه
                                      </button>
                                    )}
                                    {b.status !== 'cancelled' &&
                                      b.status !== 'rejected' &&
                                      b.status !== 'completed' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setStatusReasonModal({
                                              booking: b,
                                              targetStatus: 'cancelled',
                                            })
                                          }
                                          className="px-2 py-1 bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] rounded cursor-pointer"
                                        >
                                          لغو
                                        </button>
                                      )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: EMPLOYEES WHITELIST, EXCEL IMPORT & BLOCKLIST */}
          {activeTab === 'employees' && (
            <div className="space-y-6">
              {/* Bulk Excel Import Card */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#1C1917]">
                      ورود گروهی اطلاعات همکاران با فایل اکسل
                    </h2>
                    <p className="text-xs text-[#57534E] mt-1">
                      فایل اکسل (.xlsx) یا CSV پرسنل سراسر کشور را بارگذاری کنید؛ پیش از ثبت، تمام کدهای ملی و شماره‌ها بررسی می‌شوند.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadEmployeeTemplateXlsx()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0E6B74] bg-[#FAF8F5] border border-[#0E6B74]/40 rounded-lg hover:bg-[#0E6B74]/10 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    <span>دانلود فایل نمونه اکسل</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPadNid}
                      onChange={(e) => setAutoPadNid(e.target.checked)}
                      className="w-4 h-4 accent-[#0E6B74]"
                    />
                    <span>تکمیل خودکار صفرهای ابتدایی کد ملی تا ۱۰ رقم</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={upsertMode}
                      onChange={(e) => setUpsertMode(e.target.checked)}
                      className="w-4 h-4 accent-[#0E6B74]"
                    />
                    <span>به‌روزرسانی همکاران تکراری (در صورت وجود کد ملی)</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.csv"
                    onChange={handleExcelFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={parsingExcel}
                    onClick={() => excelInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#1C1917] bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-[#0E6B74]" />
                    <span>{parsingExcel ? 'در حال پردازش فایل...' : 'انتخاب فایل اکسل (.xlsx / .csv)'}</span>
                  </button>
                  {excelFileName && (
                    <span className="text-xs text-[#57534E]">فایل انتخاب‌شده: {excelFileName}</span>
                  )}
                </div>

                {excelRows.length > 0 && (
                  <div className="border-t border-[#E6E0D6] pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs sm:text-sm flex flex-wrap items-center gap-4 tabular-nums">
                        <span>
                          کل ردیف‌ها: <strong>{toPersianDigits(excelRows.length)}</strong>
                        </span>
                        <span className="text-[#15803D]">
                          معتبر: <strong>{toPersianDigits(validPreviewCount)}</strong>
                        </span>
                        <span className="text-[#B91C1C]">
                          دارای خطا: <strong>{toPersianDigits(invalidPreviewCount)}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={importingExcel || validPreviewCount === 0}
                        onClick={handleCommitBulkImport}
                        className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] disabled:opacity-50 cursor-pointer"
                      >
                        {importingExcel ? 'در حال ثبت در پایگاه‌داده...' : 'تایید و ثبت نهایی در سامانه'}
                      </button>
                    </div>

                    <div className="overflow-x-auto max-h-64 border border-[#E6E0D6] rounded-lg">
                      <table className="w-full text-right text-xs border-collapse">
                        <thead className="bg-[#FAF8F5] sticky top-0">
                          <tr className="border-b border-[#E6E0D6] text-[#57534E]">
                            <th className="py-2 px-2">ردیف</th>
                            <th className="py-2 px-2">کد ملی</th>
                            <th className="py-2 px-2">کد پرسنلی</th>
                            <th className="py-2 px-2">نام</th>
                            <th className="py-2 px-2">استان</th>
                            <th className="py-2 px-2">نتیجه بررسی</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F2EFE9]">
                          {excelRows.slice(0, 50).map((row) => (
                            <tr key={row.rowNumber}>
                              <td className="py-1.5 px-2 tabular-nums">{toPersianDigits(row.rowNumber)}</td>
                              <td className="py-1.5 px-2 font-code">{row.national_id}</td>
                              <td className="py-1.5 px-2 font-code">{row.personnel_code}</td>
                              <td className="py-1.5 px-2">{row.full_name}</td>
                              <td className="py-1.5 px-2">{row.province}</td>
                              <td className="py-1.5 px-2">
                                {row.clientValid ? (
                                  <span className="text-[#15803D] font-semibold">معتبر</span>
                                ) : (
                                  <span className="text-[#B91C1C] font-semibold">{row.clientError}</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {bulkResult && (
                  <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-4 space-y-2 text-xs sm:text-sm">
                    <p className="font-bold text-[#15803D]">
                      نتیجه ورود گروهی: {toPersianDigits(bulkResult.inserted)} همکار جدید افزوده شد،{' '}
                      {toPersianDigits(bulkResult.updated)} ردیف به‌روزرسانی شد و{' '}
                      {toPersianDigits(bulkResult.skipped)} ردیف رد گردید.
                    </p>
                    {bulkResult.errors.length > 0 && (
                      <div className="mt-2 max-h-32 overflow-y-auto text-xs text-[#B91C1C] space-y-1">
                        {bulkResult.errors.map((err, i) => (
                          <div key={i}>
                            ردیف {toPersianDigits(err.row)} ({err.national_id}): {err.reason}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Single Add Employee Form */}
              <form
                onSubmit={handleCreateEmployee}
                className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
              >
                <h2 className="text-base font-bold text-[#1C1917]">
                  افزودن تکی همکار به فهرست پرسنلی
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    dir="ltr"
                    value={newEmp.national_id}
                    onChange={(e) => setNewEmp({ ...newEmp, national_id: normalizeNationalId(e.target.value) })}
                    placeholder="کد ملی (۱۰ رقمی) *"
                    className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={toPersianDigits(newEmp.personnel_code)}
                    onChange={(e) => setNewEmp({ ...newEmp, personnel_code: normalizeDigits(e.target.value) })}
                    placeholder="کد پرسنلی *"
                    className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <input
                    type="text"
                    value={newEmp.full_name}
                    onChange={(e) => setNewEmp({ ...newEmp, full_name: e.target.value })}
                    placeholder="نام و نام خانوادگی *"
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <input
                    type="tel"
                    dir="ltr"
                    value={toPersianDigits(newEmp.mobile)}
                    onChange={(e) => setNewEmp({ ...newEmp, mobile: normalizeDigits(e.target.value) })}
                    placeholder="شماره همراه"
                    className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                  <select
                    value={newEmp.province}
                    onChange={(e) => setNewEmp({ ...newEmp, province: e.target.value })}
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  >
                    {provinces.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newEmp.department}
                    onChange={(e) => setNewEmp({ ...newEmp, department: e.target.value })}
                    placeholder="واحد سازمانی"
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <details className="rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] p-3">
                  <summary className="cursor-pointer text-sm font-semibold">تعیین دسترسی‌های دقیق این کاربر</summary>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-3">
                    {ADMIN_PERMISSION_OPTIONS.map(([permission, label]) => (
                      <label key={permission} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={newUserForm.permissions.includes(permission)} onChange={(e) => setNewUserForm((prev) => ({ ...prev, permissions: e.target.checked ? [...prev.permissions, permission] : prev.permissions.filter((p) => p !== permission) }))} />
                        {label}
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#78716C] mt-2">دسترسی‌ها در سمت سرور نیز کنترل می‌شوند؛ مجوز دانلود سورس کامل جداگانه است.</p>
                </details>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>افزودن همکار</span>
                  </button>
                </div>
              </form>

              {/* Employee Directory List */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-base font-bold text-[#1C1917]">
                    فهرست همکاران ثبت‌شده ({toPersianDigits(employees.length)})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={empSearch}
                      onChange={(e) => setEmpSearch(e.target.value)}
                      placeholder="جستجو کد ملی، پرسنلی یا نام..."
                      className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => exportEmployeesXlsx(employees)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1C1917] bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-[#0E6B74]" />
                      <span>خروجی اکسل</span>
                    </button>
                  </div>
                </div>

                {employees.length === 0 ? (
                  <p className="text-sm text-[#57534E]">رکوردی در فهرست پرسنلی ثبت نشده است.</p>
                ) : (
                  <div className="divide-y divide-[#F2EFE9]">
                    {employees.map((emp) => (
                      <div
                        key={emp.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <div className="font-semibold text-[#1C1917]">
                            {emp.full_name}{' '}
                            <span className="font-code text-xs text-[#57534E]">
                              ({emp.national_id} / {emp.personnel_code})
                            </span>
                          </div>
                          <div className="text-xs text-[#57534E] mt-0.5">
                            {emp.province} {emp.department ? `· ${emp.department}` : ''} · سهمیه اضافه:{' '}
                            {toPersianDigits(emp.extra_quota)}
                          </div>
                        </div>
                        {canManageContentAndSettings && (
                          <div className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={async () => {
                                await api.updateEmployee(emp.id, {
                                  extra_quota: emp.extra_quota + 1,
                                });
                                await loadTabData();
                              }}
                              className="px-2.5 py-1.5 border border-[#E6E0D6] rounded-lg hover:bg-[#FAF8F5] cursor-pointer"
                            >
                              +۱ سهمیه
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.updateEmployee(emp.id, {
                                  is_blocked: !emp.is_blocked,
                                  block_reason: !emp.is_blocked ? 'مسدودشده توسط مدیر' : '',
                                });
                                await loadTabData();
                              }}
                              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                emp.is_blocked
                                  ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                                  : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                              }`}
                            >
                              {emp.is_blocked ? 'رفع مسدودی' : 'مسدودسازی'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteEmployee(emp.id);
                                await loadTabData();
                              }}
                              className="p-1.5 text-[#57534E] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB EXCEPTIONS: QUOTA EXCEPTIONS & AUDIT HISTORY */}
          {activeTab === 'exceptions' && (
            <div className="space-y-6">
              {canManageContentAndSettings && (
                <form
                  onSubmit={handleCreateException}
                  className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
                >
                  <div>
                    <h2 className="text-lg font-bold text-[#1C1917]">
                      ثبت استثنای سهمیه یا مجوز خاص (با ثبت دلیل اجباری)
                    </h2>
                    <p className="text-xs text-[#57534E] mt-1">
                      تمام استثناها بر اساس سال شمسی تاریخ ورود محاسبه می‌شوند و در گزارش امنیت و اکسل ثبت خواهند شد.
                    </p>
                    <p className="text-xs text-[#287A4B] mt-2 bg-[#F5FAF6] border border-[#DCE8DF] rounded-lg p-3">
                      برای نمونه، اگر سهمیه پایه ۱ باشد، با ثبت «افزایش سهمیه» به تعداد ۱ برای یک کد ملی و سال ۱۴۰۶، همان همکار در سال ۱۴۰۶ مجموعاً ۲ رزرو فعال خواهد داشت. این مجوز فقط برای همان سال است.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      dir="ltr"
                      value={newException.national_id}
                      onChange={(e) =>
                        setNewException({ ...newException, national_id: normalizeNationalId(e.target.value) })
                      }
                      placeholder="کد ملی ۱۰ رقمی *"
                      className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={newException.personnel_code}
                      onChange={(e) =>
                        setNewException({ ...newException, personnel_code: e.target.value })
                      }
                      placeholder="کد پرسنلی (اختیاری)"
                      className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                    <input
                      type="text"
                      value={newException.full_name}
                      onChange={(e) =>
                        setNewException({ ...newException, full_name: e.target.value })
                      }
                      placeholder="نام همکار (اختیاری)"
                      className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                    <select
                      value={newException.exception_type}
                      onChange={(e) =>
                        setNewException({
                          ...newException,
                          exception_type: e.target.value as ExceptionType,
                        })
                      }
                      className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    >
                      <option value="extra_quota">افزایش سهمیه سالانه</option>
                      <option value="unblock">رفع موقت مسدودی در سال جاری</option>
                      <option value="whitelist_bypass">مجوز عبور از فهرست سفید</option>
                    </select>
                    <input
                      type="text" inputMode="numeric"
                      min={1400}
                      max={1450}
                      value={toPersianDigits(newException.jalali_year)}
                      onChange={(e) =>
                        setNewException({
                          ...newException,
                          jalali_year: Number(normalizeDigits(e.target.value)),
                        })
                      }
                      className="px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                    {newException.exception_type === 'extra_quota' && (
                      <input
                        type="text" inputMode="numeric"
                        min={1}
                        max={5}
                        value={toPersianDigits(newException.delta_quota)}
                        onChange={(e) =>
                          setNewException({
                            ...newException,
                            delta_quota: Number(normalizeDigits(e.target.value)),
                          })
                        }
                        placeholder="تعداد سهمیه اضافه (۱ تا ۵)"
                        className="px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    )}
                    <input
                      type="text"
                      value={newException.reason}
                      onChange={(e) =>
                        setNewException({ ...newException, reason: e.target.value })
                      }
                      placeholder="دلیل و شماره نامه یا دستور اداری (اجباری) *"
                      className="sm:col-span-3 px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>ثبت استثنای سهمیه</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#1C1917]">
                  سابقه استثناهای سال {toPersianDigits(selectedYear)}
                </h3>
                {exceptions.length === 0 ? (
                  <p className="text-sm text-[#57534E]">
                    استثنایی برای سال {toPersianDigits(selectedYear)} ثبت نشده است.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F2EFE9]">
                    {exceptions.map((ex) => (
                      <div
                        key={ex.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-code font-bold text-[#1C1917]">
                              {ex.national_id}
                            </span>
                            {ex.full_name && <span className="text-[#57534E]">({ex.full_name})</span>}
                            <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-[#FAF8F5] border border-[#E6E0D6] text-[#0E6B74]">
                              {ex.exception_type === 'extra_quota'
                                ? `افزایش سهمیه (+${toPersianDigits(ex.delta_quota)})`
                                : ex.exception_type === 'unblock'
                                  ? 'رفع موقت مسدودی'
                                  : 'عبور از فهرست سفید'}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                ex.is_active
                                  ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                                  : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                              }`}
                            >
                              {ex.is_active ? 'فعال' : 'لغوشده'}
                            </span>
                          </div>
                          <p className="text-xs text-[#1C1917]">دلیل: {ex.reason}</p>
                          <p className="text-[11px] text-[#57534E]">
                            ثبت توسط: {ex.granted_by}
                            {ex.revoked_reason
                              ? ` · لغو توسط ${ex.revoked_by}: ${ex.revoked_reason}`
                              : ''}
                          </p>
                        </div>

                        {canManageContentAndSettings && ex.is_active && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokingException(ex);
                              setRevokeReasonText('');
                            }}
                            className="px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg cursor-pointer"
                          >
                            لغو استثنا
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SETTINGS */}
          {activeTab === 'settings' && settingsForm && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-[#E6E0D6] rounded-xl p-5 sm:p-6 space-y-6"
            >
              <div>
                <h2 className="text-lg font-bold text-[#1C1917]">
                  تنظیمات مرکزی و قوانین سامانه
                </h2>
                <p className="text-xs text-[#57534E] mt-1">
                  هر تغییری در این بخش بلافاصله روی قوانین رزرو و سمت سرور اعمال می‌شود.
                </p>
              </div>

              {settingsMsg && (
                <div className="flex items-center gap-2 text-xs sm:text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-3">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{settingsMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    عنوان سازمان / سامانه
                  </label>
                  <input
                    type="text"
                    value={settingsForm.organization_name}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, organization_name: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    شماره پشتیبانی (با ارقام فارسی)
                  </label>
                  <input
                    type="text"
                    dir="rtl"
                    lang="fa"
                    inputMode="tel"
                    value={settingsForm.support_phone}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, support_phone: toPersianDigits(e.target.value) })
                    }
                    placeholder="۰۵۱-۳۲۲۰۰۰۰۰"
                    className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                  <p className="mt-1 text-[11px] leading-5 text-[#6B806E]">ابتدا کد شهر، سپس خط تیره و بعد شماره تلفن را وارد کنید؛ نمونه: ۰۵۱-۳۲۲۰۰۰۰۰</p>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    اطلاعیه سراسری بالای صفحه (در صورت خالی بودن نمایش داده نمی‌شود)
                  </label>
                  <input
                    type="text"
                    value={settingsForm.announcement_banner}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, announcement_banner: e.target.value })
                    }
                    placeholder="مثلاً: ثبت‌نام نوبت‌های نیمه دوم سال آغاز شد."
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
              </div>

              <div className="border-t border-[#E6E0D6] pt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    مدت اقامت پیش‌فرض (شب)
                  </label>
                  <input
                    type="text" inputMode="numeric"
                    min={1}
                    max={30}
                    value={toPersianDigits(settingsForm.default_nights)}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, default_nights: Number(normalizeDigits(e.target.value)) })
                    }
                    className="w-full px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    حداکثر رزرو مجاز در سال (سهمیه پایه)
                  </label>
                  <p className="text-[11px] text-[#647568] mb-1">برای هر همکار می‌توان سهمیه اضافه جداگانه و مخصوص یک سال شمسی تعریف کرد؛ مثلاً سهمیه پایه ۱ و یک سهمیه اضافه برای سال ۱۴۰۶ یعنی مجموعاً ۲ رزرو فعال.</p>
                  <input
                    type="text" inputMode="numeric"
                    min={1}
                    max={12}
                    value={toPersianDigits(settingsForm.max_bookings_per_year)}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        max_bookings_per_year: Number(normalizeDigits(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    محدوده کنترل ضد دورزدن سهمیه
                  </label>
                  <select
                    value={settingsForm.quota_scope}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        quota_scope: e.target.value as SystemSettings['quota_scope'],
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  >
                    <option value="national_id_and_personnel">کد ملی و کد پرسنلی هم‌زمان</option>
                    <option value="national_id_only">فقط کد ملی</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    بازه مجاز رزرو از امروز (روز آینده)
                  </label>
                  <input
                    type="text" inputMode="numeric"
                    min={7}
                    max={3140000}
                    value={toPersianDigits(settingsForm.booking_horizon_days)}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        booking_horizon_days: Number(normalizeDigits(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                  <p className="mt-1 text-[11px] leading-5 text-[#6B806E]">برای فعال شدن رزرو در سال‌های دورتر، تعداد روزهای این بازه را افزایش دهید. سال تقویم تا ۹۹۹۸ قابل انتخاب است؛ روزهای خارج از این بازه فقط برای مشاهده هستند و امکان ثبت رزرو ندارند.</p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    حداقل فاصله ثبت تا ورود (روز)
                  </label>
                  <input
                    type="text" inputMode="numeric"
                    min={0}
                    max={60}
                    value={toPersianDigits(settingsForm.min_advance_days)}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        min_advance_days: Number(normalizeDigits(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    مهلت لغو آنلاین (روز قبل از ورود)
                  </label>
                  <input
                    type="text" inputMode="numeric"
                    min={0}
                    max={30}
                    value={toPersianDigits(settingsForm.self_cancel_deadline_days)}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        self_cancel_deadline_days: Number(normalizeDigits(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-sm tabular-nums bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    ساعت تحویل (ورود)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="۱۰:۰۰"
                    value={settingsForm.checkin_time}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, checkin_time: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                    ساعت تخلیه (خروج)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="۱۰:۰۰"
                    value={settingsForm.checkout_time}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, checkout_time: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
              </div>

              <div className="border-t border-[#DCE8DF] pt-5 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#153D28]">تنظیم اجباری بودن فیلدهای فرم رزرو</h3>
                  <p className="text-xs text-[#647568] mt-1">کد ملی و شماره همراه همواره اجباری هستند؛ کد ملی برای سهمیه و شماره همراه برای احراز هویت هنگام پیگیری رزرو استفاده می‌شود.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                  {([
                    ['full_name_required', 'نام و نام خانوادگی اجباری باشد'],
                    ['personnel_code_required', 'کد پرسنلی اجباری باشد'],
                    ['province_required', 'استان محل خدمت اجباری باشد'],
                    ['department_required', 'واحد / اداره کل اجباری باشد'],
                    ['companion_name_required', 'نام و نام خانوادگی هر همراه اجباری باشد'],
                    ['companion_national_id_required', 'کد ملی مستقل برای هر همراه اجباری باشد'],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 p-3 rounded-lg border border-[#DCE8DF] bg-[#F5FAF6] cursor-pointer">
                      <input type="checkbox" checked={settingsForm.booking_fields[key]}
                        onChange={(e) => setSettingsForm({
                          ...settingsForm,
                          booking_fields: { ...settingsForm.booking_fields, [key]: e.target.checked },
                        })}
                        className="w-4 h-4 accent-[#287A4B]" />
                      <span className="text-xs text-[#1C1917]">{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="border-t border-[#E6E0E6] pt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                {(
                  [
                    ['enforce_strict_mobile_uniqueness', 'کنترل یکتایی شماره همراه برای جلوگیری از رزرو تکراری'],
                    ['enforce_whitelist', 'فقط همکاران ثبت‌شده در فهرست پرسنلی مجاز به رزرو باشند'],
                    ['allow_custom_nights', 'اجازه انتخاب مدت اقامت متغیر توسط همکار'],
                    ['allow_same_day_turnover', 'تحویل به مهمان جدید در روز خروج مهمان قبلی'],
                    ['allow_self_cancel', 'اجازه لغو آنلاین رزرو توسط همکار'],
                    ['maintenance_mode', 'حالت نگهداری (توقف موقت ثبت رزرو جدید)'],
                  ] as Array<[keyof SystemSettings, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2.5 p-3 rounded-lg border border-[#E6E0D6] bg-[#FAF8F5]/60 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settingsForm[key])}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, [key]: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#0E6B74]"
                    />
                    <span className="text-xs sm:text-sm text-[#1C1917]">{label}</span>
                  </label>
                ))}
              </div>

              {settingsForm.allow_custom_nights && (
                <div className="grid grid-cols-2 gap-4 bg-[#FAF8F5] p-4 rounded-lg border border-[#E6E0D6]">
                  <div>
                    <label className="block text-xs font-semibold mb-1">حداقل شب</label>
                    <input
                      type="text" inputMode="numeric"
                      min={1}
                      max={14}
                      value={toPersianDigits(settingsForm.min_nights)}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, min_nights: Number(normalizeDigits(e.target.value)) })
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">حداکثر شب</label>
                    <input
                      type="text" inputMode="numeric"
                      min={1}
                      max={30}
                      value={toPersianDigits(settingsForm.max_nights)}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, max_nights: Number(normalizeDigits(e.target.value)) })
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                >
                  {savingSettings ? 'در حال ذخیره...' : 'ذخیره و اعمال تنظیمات'}
                </button>
              </div>
            </form>
          )}

          {/* TAB CMS: FULL SITE CONTENT, TEXTS, IMAGES & LEGAL FOOTER */}
          {activeTab === 'cms' && settingsForm && (
            <form onSubmit={handleSaveSettings} className="space-y-6">
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-[#1C1917]">
                    مدیریت کامل متون، تصاویر و جمله حقوقی سامانه
                  </h2>
                  <p className="text-xs text-[#57534E] mt-1">
                    تمام نوشته‌ها از نوار بالا تا قوانین و جمله حقوقی انتهای صفحه و تصویر شاخص را از اینجا تغییر دهید.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsForm({
                        ...settingsForm,
                        site_content: {
                          ...DEFAULT_SITE_CONTENT,
                          rules_items: DEFAULT_SITE_CONTENT.rules_items.map((r) => ({ ...r })),
                        },
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#57534E] bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>بازگردانی به پیش‌فرض</span>
                  </button>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    {savingSettings ? 'در حال ذخیره...' : 'ذخیره همه تغییرات'}
                  </button>
                </div>
              </div>

              {settingsMsg && (
                <div className="text-xs sm:text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl p-3.5">
                  {settingsMsg}
                </div>
              )}

              {/* Official organization header */}
              <div className="bg-white border border-[#DCE8DF] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#153D28] border-b border-[#DCE8DF] pb-3">
                  سربرگ رسمی سازمان
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان سازمان</label>
                    <input type="text" value={settingsForm.site_content.organization_header_title}
                      onChange={(e) => updateSiteContent('organization_header_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان دفتر / واحد سازمانی</label>
                    <input type="text" value={settingsForm.site_content.office_header_subtitle}
                      onChange={(e) => updateSiteContent('office_header_subtitle', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold">آرم سازمان (سمت راست سربرگ)</label>
                    <div className="h-28 rounded-lg border border-[#DCE8DF] bg-[#F5FAF6] flex items-center justify-center overflow-hidden">
                      {sanitizeClientAssetUrl(settingsForm.site_content.header_logo_url) ? (
                        <img src={sanitizeClientAssetUrl(settingsForm.site_content.header_logo_url)} alt="پیش‌نمایش آرم سازمان" className="h-full w-full object-contain p-2" />
                      ) : <span className="text-xs text-[#7A9181]">محل نمایش آرم سازمان</span>}
                    </div>
                    <input type="text" dir="ltr" value={settingsForm.site_content.header_logo_url}
                      onChange={(e) => updateSiteContent('header_logo_url', e.target.value)}
                      placeholder="نشانی تصویر آرم"
                      className="w-full px-3 py-2 text-xs font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" />
                    <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-[#287A4B] rounded-lg cursor-pointer">
                      <ImageIcon className="w-4 h-4" />
                      {uploadingTarget === 'header-logo' ? 'در حال آپلود...' : 'بارگذاری آرم سازمان'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                        onChange={(e) => { const file=e.target.files?.[0]; e.target.value=''; handleUploadImage('header-logo',file,(url)=>updateSiteContent('header_logo_url',url)); }} />
                    </label>
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold">تصویر سمت چپ سربرگ (پرچم و تصویر دلخواه)</label>
                    <div className="h-28 rounded-lg border border-[#DCE8DF] bg-[#F5FAF6] flex items-center justify-center overflow-hidden">
                      {sanitizeClientAssetUrl(settingsForm.site_content.header_left_image_url) ? (
                        <img src={sanitizeClientAssetUrl(settingsForm.site_content.header_left_image_url)} alt="پیش‌نمایش تصویر سربرگ" className="h-full w-full object-cover" />
                      ) : <span className="text-xs text-[#7A9181]">محل نمایش تصویر سمت چپ</span>}
                    </div>
                    <input type="text" dir="ltr" value={settingsForm.site_content.header_left_image_url}
                      onChange={(e) => updateSiteContent('header_left_image_url', e.target.value)}
                      placeholder="نشانی تصویر سمت چپ"
                      className="w-full px-3 py-2 text-xs font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" />
                    <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-[#287A4B] rounded-lg cursor-pointer">
                      <ImageIcon className="w-4 h-4" />
                      {uploadingTarget === 'header-left' ? 'در حال آپلود...' : 'بارگذاری تصویر سمت چپ'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                        onChange={(e) => { const file=e.target.files?.[0]; e.target.value=''; handleUploadImage('header-left',file,(url)=>updateSiteContent('header_left_image_url',url)); }} />
                    </label>
                  </div>
                </div>
              </div>

              {/* 1. Hero Photo & Navbar */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-5">
                <h3 className="text-base font-bold text-[#1C1917] border-b border-[#E6E0D6] pb-3">
                  ۱. تصویر شاخص بالای صفحه و متون نوار ناوبری
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-4">
                  <div className="md:col-span-4 aspect-[16/9] rounded-lg overflow-hidden border border-[#E6E0D6] bg-white">
                    <img
                      src={
                        sanitizeClientAssetUrl(settingsForm.site_content.hero_image_url) ||
                        DEFAULT_SITE_CONTENT.hero_image_url
                      }
                      alt="پیش‌نمایش تصویر شاخص"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="md:col-span-8 space-y-3">
                    <label className="block text-xs font-semibold text-[#1C1917]">
                      نشانی تصویر شاخص صفحه اول (Hero) یا آپلود فایل تصویر (JPG / PNG / WEBP)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={settingsForm.site_content.hero_image_url}
                      onChange={(e) => updateSiteContent('hero_image_url', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-code bg-white border border-[#E6E0D6] rounded-lg"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>
                          {uploadingTarget === 'hero' ? 'در حال آپلود...' : 'آپلود تصویر جدید'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            handleUploadImage('hero', file, (url) =>
                              updateSiteContent('hero_image_url', url),
                            );
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateSiteContent('hero_image_url', DEFAULT_SITE_CONTENT.hero_image_url)
                        }
                        className="px-3 py-2 text-xs text-[#57534E] bg-white border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                      >
                        بازگردانی تصویر پیش‌فرض حرم
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#CFE2D1] bg-gradient-to-l from-[#F0F7F1] via-white to-[#F8F5E9] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label className="block text-sm font-extrabold text-[#173D28]">خبر روان زیر سربرگ</label>
                    <span className="rounded-full bg-[#E3F1E5] px-2.5 py-1 text-[10px] font-bold text-[#287A4B]">پیش‌نمایش زنده</span>
                  </div>
                  <p className="text-xs leading-6 text-[#617267]">هر اطلاعیه را در یک خط جداگانه بنویسید. اطلاعیه‌ها پشت سر هم و بدون مکث خالی بین آن‌ها نمایش داده می‌شوند. برای خاموش‌کردن نوار، همه متن‌ها را پاک کنید.</p>
                  <textarea
                    rows={4}
                    maxLength={1200}
                    value={settingsForm.site_content.news_ticker_text}
                    onChange={(e) => updateSiteContent('news_ticker_text', e.target.value)}
                    placeholder={"اطلاعیه اول\nاطلاعیه دوم\nاطلاعیه سوم"}
                    className="w-full rounded-lg border border-[#D5E5D7] bg-white px-3 py-2.5 text-sm leading-7 text-[#173D28] outline-none transition focus:border-[#70A77B] focus:ring-2 focus:ring-[#70A77B]/15"
                  />
                  <div className="rounded-lg border border-[#DCE9DE] bg-white px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="news-ticker-speed" className="text-sm font-bold text-[#173D28]">سرعت حرکت اطلاعیه</label>
                      <span className="rounded-md bg-[#EAF4EC] px-2.5 py-1 text-xs font-extrabold tabular-nums text-[#236B40]">
                        {toPersianDigits(settingsForm.site_content.news_ticker_speed ?? 5)} از ۱۰
                      </span>
                    </div>
                    <input
                      id="news-ticker-speed"
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={settingsForm.site_content.news_ticker_speed ?? 5}
                      onChange={(e) => updateSiteContent('news_ticker_speed', Number(normalizeDigits(e.target.value)))}
                      className="w-full cursor-pointer accent-[#287A4B]"
                    />
                    <div className="flex justify-between text-[11px] text-[#647568]">
                      <span>آهسته‌تر</span>
                      <span>سریع‌تر</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#1D6039] px-4 py-2.5 text-sm font-semibold text-white" dir="rtl">
                    {settingsForm.site_content.news_ticker_text.split(/\\r?\\n/).map((item) => item.trim()).filter(Boolean).join('  ◆  ') || 'با خالی‌گذاشتن متن، نوار خبر در صفحه اصلی نمایش داده نمی‌شود.'}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان برند در نوار بالا</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.brand_title}
                      onChange={(e) => updateSiteContent('brand_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">لینک ۱ (معرفی)</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.nav_villa_label}
                      onChange={(e) => updateSiteContent('nav_villa_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">لینک ۲ (تقویم)</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.nav_booking_label}
                      onChange={(e) => updateSiteContent('nav_booking_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">لینک ۳ (پیگیری)</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.nav_tracking_label}
                      onChange={(e) => updateSiteContent('nav_tracking_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">لینک ۴ (ضوابط)</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.nav_rules_label}
                      onChange={(e) => updateSiteContent('nav_rules_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">دکمه ورود به مدیریت</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.nav_admin_btn_label}
                      onChange={(e) => updateSiteContent('nav_admin_btn_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Hero Texts & KPI Labels */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#1C1917] border-b border-[#E6E0D6] pb-3">
                  ۲. تیتر اصلی صفحه، دکمه‌ها و برچسب شاخص‌ها
                </h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">تیتر بزرگ (Hero Title)</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.hero_title}
                      onChange={(e) => updateSiteContent('hero_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">متن توضیح زیر تیتر</label>
                    <textarea
                      rows={2}
                      value={settingsForm.site_content.hero_description}
                      onChange={(e) => updateSiteContent('hero_description', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">متن دکمه اصلی</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.hero_cta_primary}
                        onChange={(e) => updateSiteContent('hero_cta_primary', e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">متن دکمه دوم</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.hero_cta_secondary}
                        onChange={(e) => updateSiteContent('hero_cta_secondary', e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">زیرنویس روی عکس (عنوان)</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.hero_image_caption_title}
                        onChange={(e) => updateSiteContent('hero_image_caption_title', e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">زیرنویس روی عکس (توضیح)</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.hero_image_caption_subtitle}
                        onChange={(e) => updateSiteContent('hero_image_caption_subtitle', e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div>
                      <label className="block text-xs font-semibold mb-1">برچسب شاخص ۱</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.kpi_1_label}
                        onChange={(e) => updateSiteContent('kpi_1_label', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">برچسب شاخص ۲</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.kpi_2_label}
                        onChange={(e) => updateSiteContent('kpi_2_label', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">برچسب شاخص ۳</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.kpi_3_label}
                        onChange={(e) => updateSiteContent('kpi_3_label', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">برچسب شاخص ۴</label>
                      <input
                        type="text"
                        value={settingsForm.site_content.kpi_4_label}
                        onChange={(e) => updateSiteContent('kpi_4_label', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Villa, Booking & Tracking Texts */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#1C1917] border-b border-[#E6E0D6] pb-3">
                  ۳. متون معرفی اقامتگاه، بخش رزرو، رسید و پیگیری
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">کیکر بخش اقامتگاه</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.villa_section_kicker}
                      onChange={(e) => updateSiteContent('villa_section_kicker', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان نشانی اقامتگاه</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.villa_address_label}
                      onChange={(e) => updateSiteContent('villa_address_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان باکس امکانات</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.villa_amenities_title}
                      onChange={(e) => updateSiteContent('villa_amenities_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 border-t border-[#E6E0D6] pt-4">
                    <div><label className="block text-xs font-semibold mb-1">عنوان فاصله و دسترسی</label><input value={settingsForm.site_content.villa_distance_label} onChange={(e) => updateSiteContent('villa_distance_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">عنوان ظرفیت</label><input value={settingsForm.site_content.villa_capacity_label} onChange={(e) => updateSiteContent('villa_capacity_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">عنوان تعداد خواب</label><input value={settingsForm.site_content.villa_bedrooms_label} onChange={(e) => updateSiteContent('villa_bedrooms_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">عنوان زیربنا</label><input value={settingsForm.site_content.villa_area_label} onChange={(e) => updateSiteContent('villa_area_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">متن پیوند نقشه</label><input value={settingsForm.site_content.villa_map_link_label} onChange={(e) => updateSiteContent('villa_map_link_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">عنوان بخش نقشه</label><input value={settingsForm.site_content.villa_map_section_title} onChange={(e) => updateSiteContent('villa_map_section_title', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">پیشوند سال صفحه اول</label><input value={settingsForm.site_content.hero_year_prefix} onChange={(e) => updateSiteContent('hero_year_prefix', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                  </div>
                  <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#E6E0D6] pt-4">
                    <div><label className="block text-xs font-semibold mb-1">قالب مدت اقامت (متغیرها: {'{nights}'} و {'{days}'})</label><input value={settingsForm.site_content.booking_duration_template} onChange={(e) => updateSiteContent('booking_duration_template', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">قالب شاخص مدت اقامت ( {'{nights}'} و {'{days}'} )</label><input value={settingsForm.site_content.kpi_1_value_template} onChange={(e) => updateSiteContent('kpi_1_value_template', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">قالب شاخص سهمیه ( {'{quota}'} )</label><input value={settingsForm.site_content.kpi_2_value_template} onChange={(e) => updateSiteContent('kpi_2_value_template', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">قالب شاخص ساعت ورود و خروج ( {'{checkin}'} و {'{checkout}'} )</label><input value={settingsForm.site_content.kpi_3_value_template} onChange={(e) => updateSiteContent('kpi_3_value_template', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    <div><label className="block text-xs font-semibold mb-1">قالب شاخص افق تقویم ( {'{days}'} )</label><input value={settingsForm.site_content.kpi_4_value_template} onChange={(e) => updateSiteContent('kpi_4_value_template', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                  </div>
                  <div className="sm:col-span-3 border-t border-[#E6E0D6] pt-4">
                    <h3 className="text-sm font-bold mb-3">متن‌های تقویم و فرم رزرو</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div><label className="block text-xs font-semibold mb-1">عنوان مدت اقامت</label><input value={settingsForm.site_content.calendar_duration_label} onChange={(e) => updateSiteContent('calendar_duration_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان سال</label><input value={settingsForm.site_content.calendar_year_label} onChange={(e) => updateSiteContent('calendar_year_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">پیام به‌روزرسانی تقویم</label><input value={settingsForm.site_content.calendar_loading_label} onChange={(e) => updateSiteContent('calendar_loading_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">وضعیت روز آزاد</label><input value={settingsForm.site_content.calendar_day_available_label} onChange={(e) => updateSiteContent('calendar_day_available_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">وضعیت روز مسدود</label><input value={settingsForm.site_content.calendar_day_blackout_label} onChange={(e) => updateSiteContent('calendar_day_blackout_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">وضعیت روز رزروشده</label><input value={settingsForm.site_content.calendar_day_occupied_label} onChange={(e) => updateSiteContent('calendar_day_occupied_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">برچسب روز ورود</label><input value={settingsForm.site_content.calendar_day_checkin_label} onChange={(e) => updateSiteContent('calendar_day_checkin_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">برچسب روز اقامت</label><input value={settingsForm.site_content.calendar_day_stay_label} onChange={(e) => updateSiteContent('calendar_day_stay_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">برچسب روز خروج</label><input value={settingsForm.site_content.calendar_day_checkout_label} onChange={(e) => updateSiteContent('calendar_day_checkout_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">راهنمای روز آزاد</label><input value={settingsForm.site_content.calendar_legend_available} onChange={(e) => updateSiteContent('calendar_legend_available', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">راهنمای ورود و اقامت</label><input value={settingsForm.site_content.calendar_legend_stay} onChange={(e) => updateSiteContent('calendar_legend_stay', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">راهنمای روز خروج</label><input value={settingsForm.site_content.calendar_legend_checkout} onChange={(e) => updateSiteContent('calendar_legend_checkout', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">راهنمای رزرو شده</label><input value={settingsForm.site_content.calendar_legend_occupied} onChange={(e) => updateSiteContent('calendar_legend_occupied', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">راهنمای مسدود مدیریتی</label><input value={settingsForm.site_content.calendar_legend_blackout} onChange={(e) => updateSiteContent('calendar_legend_blackout', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان بازه انتخاب‌شده</label><input value={settingsForm.site_content.calendar_selected_range_title} onChange={(e) => updateSiteContent('calendar_selected_range_title', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">پیشوند تاریخ ورود</label><input value={settingsForm.site_content.calendar_selected_checkin_prefix} onChange={(e) => updateSiteContent('calendar_selected_checkin_prefix', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">پیشوند تاریخ خروج</label><input value={settingsForm.site_content.calendar_selected_checkout_prefix} onChange={(e) => updateSiteContent('calendar_selected_checkout_prefix', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان کد ملی</label><input value={settingsForm.site_content.booking_national_id_label} onChange={(e) => updateSiteContent('booking_national_id_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان کد پرسنلی</label><input value={settingsForm.site_content.booking_personnel_code_label} onChange={(e) => updateSiteContent('booking_personnel_code_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان شماره همراه</label><input value={settingsForm.site_content.booking_mobile_label} onChange={(e) => updateSiteContent('booking_mobile_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان نام و نام خانوادگی</label><input value={settingsForm.site_content.booking_full_name_label} onChange={(e) => updateSiteContent('booking_full_name_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان استان</label><input value={settingsForm.site_content.booking_province_label} onChange={(e) => updateSiteContent('booking_province_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان تعداد نفرات</label><input value={settingsForm.site_content.booking_guest_count_label} onChange={(e) => updateSiteContent('booking_guest_count_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان واحد / اداره کل</label><input value={settingsForm.site_content.booking_department_label} onChange={(e) => updateSiteContent('booking_department_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان همراهان</label><input value={settingsForm.site_content.booking_companions_label} onChange={(e) => updateSiteContent('booking_companions_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان توضیحات</label><input value={settingsForm.site_content.booking_notes_label} onChange={(e) => updateSiteContent('booking_notes_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">دکمه استعلام سهمیه</label><input value={settingsForm.site_content.booking_verify_quota_label} onChange={(e) => updateSiteContent('booking_verify_quota_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">پیام هنگام استعلام</label><input value={settingsForm.site_content.booking_verifying_quota_label} onChange={(e) => updateSiteContent('booking_verifying_quota_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    </div>
                  </div>
                  <div className="sm:col-span-3 border-t border-[#E6E0D6] pt-4">
                    <h3 className="text-sm font-bold mb-3">متن جای‌نگهدار فیلدها و رسید رزرو</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار کد ملی</label><input value={settingsForm.site_content.booking_national_id_placeholder} onChange={(e) => updateSiteContent('booking_national_id_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار کد پرسنلی</label><input value={settingsForm.site_content.booking_personnel_code_placeholder} onChange={(e) => updateSiteContent('booking_personnel_code_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار شماره همراه</label><input value={settingsForm.site_content.booking_mobile_placeholder} onChange={(e) => updateSiteContent('booking_mobile_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار نام همکار</label><input value={settingsForm.site_content.booking_full_name_placeholder} onChange={(e) => updateSiteContent('booking_full_name_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار واحد / اداره</label><input value={settingsForm.site_content.booking_department_placeholder} onChange={(e) => updateSiteContent('booking_department_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار همراهان</label><input value={settingsForm.site_content.booking_companions_placeholder} onChange={(e) => updateSiteContent('booking_companions_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">جای‌نگهدار توضیحات</label><input value={settingsForm.site_content.booking_notes_placeholder} onChange={(e) => updateSiteContent('booking_notes_placeholder', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">متن دکمه کپی</label><input value={settingsForm.site_content.receipt_copy_label} onChange={(e) => updateSiteContent('receipt_copy_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">پیام کپی موفق</label><input value={settingsForm.site_content.receipt_copied_label} onChange={(e) => updateSiteContent('receipt_copied_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">متن دکمه چاپ</label><input value={settingsForm.site_content.receipt_print_label} onChange={(e) => updateSiteContent('receipt_print_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان کد رهگیری</label><input value={settingsForm.site_content.receipt_tracking_code_label} onChange={(e) => updateSiteContent('receipt_tracking_code_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان اقامتگاه در رسید</label><input value={settingsForm.site_content.receipt_villa_label} onChange={(e) => updateSiteContent('receipt_villa_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان مدت اقامت در رسید</label><input value={settingsForm.site_content.receipt_duration_label} onChange={(e) => updateSiteContent('receipt_duration_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان ورود در رسید</label><input value={settingsForm.site_content.receipt_checkin_label} onChange={(e) => updateSiteContent('receipt_checkin_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان خروج در رسید</label><input value={settingsForm.site_content.receipt_checkout_label} onChange={(e) => updateSiteContent('receipt_checkout_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان نام و کد ملی در رسید</label><input value={settingsForm.site_content.receipt_person_label} onChange={(e) => updateSiteContent('receipt_person_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان کد پرسنلی و استان در رسید</label><input value={settingsForm.site_content.receipt_personnel_province_label} onChange={(e) => updateSiteContent('receipt_personnel_province_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">عنوان نشانی در رسید</label><input value={settingsForm.site_content.receipt_address_label} onChange={(e) => updateSiteContent('receipt_address_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                      <div><label className="block text-xs font-semibold mb-1">متن دکمه بستن رسید</label><input value={settingsForm.site_content.receipt_close_label} onChange={(e) => updateSiteContent('receipt_close_label', e.target.value)} className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" /></div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">کیکر بخش تقویم</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_section_kicker}
                      onChange={(e) => updateSiteContent('booking_section_kicker', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold mb-1">عنوان بخش تقویم و رزرو</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_section_title}
                      onChange={(e) => updateSiteContent('booking_section_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-semibold mb-1">زیرنویس راهنمای تقویم</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_section_subtitle}
                      onChange={(e) => updateSiteContent('booking_section_subtitle', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان فرم ثبت رزرو</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_form_title}
                      onChange={(e) => updateSiteContent('booking_form_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">دکمه ثبت نهایی رزرو</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_submit_label}
                      onChange={(e) => updateSiteContent('booking_submit_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">زیرنویس فرم رزرو</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_form_subtitle}
                      onChange={(e) => updateSiteContent('booking_form_subtitle', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">پیام رسید تایید قطعی</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.receipt_title_confirmed}
                      onChange={(e) => updateSiteContent('receipt_title_confirmed', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">پیام رسید در انتظار تایید</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.receipt_title_pending}
                      onChange={(e) => updateSiteContent('receipt_title_pending', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">توضیح زیر رسید</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.receipt_subtitle}
                      onChange={(e) => updateSiteContent('receipt_subtitle', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان حالت نگهداری</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_maintenance_title}
                      onChange={(e) => updateSiteContent('booking_maintenance_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold mb-1">توضیح حالت نگهداری</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.booking_maintenance_desc}
                      onChange={(e) => updateSiteContent('booking_maintenance_desc', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">کیکر بخش پیگیری</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.tracking_section_kicker}
                      onChange={(e) => updateSiteContent('tracking_section_kicker', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان بخش پیگیری</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.tracking_section_title}
                      onChange={(e) => updateSiteContent('tracking_section_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">دکمه جستجوی پیگیری</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.tracking_submit_label}
                      onChange={(e) => updateSiteContent('tracking_submit_label', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-semibold mb-1">توضیح بخش پیگیری</label>
                    <textarea
                      rows={2}
                      value={settingsForm.site_content.tracking_section_desc}
                      onChange={(e) => updateSiteContent('tracking_section_desc', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <details className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <summary className="cursor-pointer text-sm font-bold text-[#1C1917]">
                  متون تکمیلی صفحه اصلی، پیام‌ها و برچسب‌های فرم‌ها
                </summary>
                <p className="text-xs text-[#78716C] mt-2">
                  متن‌های این بخش نیز در صفحه اصلی استفاده می‌شوند. عبارت‌های متغیر داخل آکولاد هنگام نمایش با مقدار واقعی جایگزین می‌شوند.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                  {EXTRA_SITE_CONTENT_FIELDS.map(([key, label]) => (
                    <div key={key}>
                      <label className="block text-xs font-semibold mb-1">{label}</label>
                      {key.startsWith('tracking_lottery_') ? (
                        <textarea
                          rows={3}
                          value={settingsForm.site_content[key]}
                          onChange={(e) => updateSiteContent(key, e.target.value)}
                          className="w-full resize-y px-3 py-2 text-sm leading-6 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                        />
                      ) : (
                        <input
                          type="text"
                          value={settingsForm.site_content[key]}
                          onChange={(e) => updateSiteContent(key, e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </details>

              {/* 4. Dynamic Rules Editor */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E0D6] pb-3">
                  <h3 className="text-base font-bold text-[#1C1917]">
                    ۴. مدیریت کامل بندهای ضوابط و مقررات اقامت
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const nextIdx = settingsForm.site_content.rules_items.length + 1;
                      const numStr = toPersianDigits(nextIdx).padStart(2, '۰');
                      updateSiteContent('rules_items', [
                        ...settingsForm.site_content.rules_items,
                        { num: numStr, title: 'بند جدید مقررات', desc: 'توضیحات بند جدید...' },
                      ]);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#287A4B] bg-[#E4F3E7] px-4 py-2.5 text-sm font-extrabold text-[#174D2D] hover:bg-[#D5EBD9] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>افزودن بند جدید به ضوابط و مقررات</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">کیکر بخش ضوابط</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.rules_section_kicker}
                      onChange={(e) => updateSiteContent('rules_section_kicker', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">عنوان اصلی بخش ضوابط</label>
                    <input
                      type="text"
                      value={settingsForm.site_content.rules_section_title}
                      onChange={(e) => updateSiteContent('rules_section_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  {settingsForm.site_content.rules_items.map((rule, idx) => (
                    <div
                      key={idx}
                      className="border border-[#E6E0D6] rounded-lg p-3.5 bg-[#FAF8F5]/70 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1">
                          <input
                            type="text"
                            value={rule.num}
                            onChange={(e) => {
                              const next = [...settingsForm.site_content.rules_items];
                              next[idx] = { ...next[idx], num: toPersianDigits(e.target.value) };
                              updateSiteContent('rules_items', next);
                            }}
                            className="w-16 px-2.5 py-1.5 text-xs font-bold text-center bg-white border border-[#E6E0D6] rounded-lg"
                            placeholder="۰۱"
                          />
                          <input
                            type="text"
                            value={rule.title}
                            onChange={(e) => {
                              const next = [...settingsForm.site_content.rules_items];
                              next[idx] = { ...next[idx], title: toPersianDigits(e.target.value) };
                              updateSiteContent('rules_items', next);
                            }}
                            className="flex-1 px-3 py-1.5 text-sm font-semibold bg-white border border-[#E6E0D6] rounded-lg"
                            placeholder="عنوان بند"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next = settingsForm.site_content.rules_items.filter(
                              (_, i) => i !== idx,
                            );
                            updateSiteContent('rules_items', next);
                          }}
                          className="p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2] rounded cursor-pointer"
                          title="حذف بند"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={rule.desc}
                        onChange={(e) => {
                          const next = [...settingsForm.site_content.rules_items];
                          next[idx] = { ...next[idx], desc: toPersianDigits(e.target.value) };
                          updateSiteContent('rules_items', next);
                        }}
                        className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#E6E0D6] rounded-lg whitespace-pre-wrap"
                        placeholder="متن کامل بند مقررات؛ با Enter خط جدید ایجاد کنید"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* 5. Footer Legal Text */}
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#1C1917] border-b border-[#E6E0D6] pb-3">
                  ۵. جمله حقوقی انتهای سامانه و متن پشتیبانی پاورقی (Footer)
                </h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      عنوان مستقل سطر سربرگ پایانی (کنار سال جاری)
                    </label>
                    <input
                      type="text"
                      value={settingsForm.site_content.footer_heading_title}
                      onChange={(e) => updateSiteContent('footer_heading_title', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      پیشوند شماره پشتیبانی در پاورقی
                    </label>
                    <input
                      type="text"
                      value={settingsForm.site_content.footer_support_prefix}
                      onChange={(e) => updateSiteContent('footer_support_prefix', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      نام مسئول پشتیبانی
                    </label>
                    <input
                      type="text"
                      value={settingsForm.site_content.footer_support_name}
                      onChange={(e) => updateSiteContent('footer_support_name', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      جمله حقوقی و کپی‌رایت انتهای صفحه (نمایش در تمام صفحات)
                    </label>
                    <textarea
                      rows={2}
                      value={settingsForm.site_content.footer_legal_text}
                      onChange={(e) => updateSiteContent('footer_legal_text', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">متن طراح سامانه (نمایش داخل کادر سبز ملایم در پایین جمله حقوقی)</label>
                    <input type="text" value={settingsForm.site_content.footer_credit_text}
                      onChange={(e) => updateSiteContent('footer_credit_text', e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg" />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    {savingSettings ? 'در حال ذخیره...' : 'ذخیره تمام متون و تصاویر'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* TAB 5: BLACKOUT DATES */}
          {activeTab === 'blackouts' && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateBlackout}
                className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
              >
                <h2 className="text-lg font-bold text-[#1C1917]">
                  مسدودسازی بازه تاریخی (تعمیرات یا مناسبت خاص)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">اقامتگاه</label>
                    <select
                      value={newBlackout.villa_id}
                      onChange={(e) =>
                        setNewBlackout({ ...newBlackout, villa_id: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    >
                      <option value="">همه اقامتگاه‌ها</option>
                      {villas.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">شروع (شمسی)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={newBlackout.start_jalali}
                      onChange={(e) =>
                        setNewBlackout({ ...newBlackout, start_jalali: e.target.value })
                      }
                      placeholder="1405-10-01"
                      className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">پایان (شمسی)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={newBlackout.end_jalali}
                      onChange={(e) =>
                        setNewBlackout({ ...newBlackout, end_jalali: e.target.value })
                      }
                      placeholder="1405-10-05"
                      className="w-full px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">علت مسدودسازی</label>
                    <input
                      type="text"
                      value={newBlackout.reason}
                      onChange={(e) => setNewBlackout({ ...newBlackout, reason: e.target.value })}
                      placeholder="تعمیرات دوره‌ای"
                      className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>ثبت مسدودسازی</span>
                  </button>
                </div>
              </form>

              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5">
                <h3 className="text-base font-bold text-[#1C1917] mb-4">
                  بازه تاریخ‌های مسدودشده فعلی
                </h3>
                {blackouts.length === 0 ? (
                  <p className="text-sm text-[#57534E]">هیچ تاریخ مسدودی ثبت نشده است.</p>
                ) : (
                  <div className="divide-y divide-[#F2EFE9]">
                    {blackouts.map((b) => (
                      <div
                        key={b.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <span className="font-semibold text-[#1C1917] tabular-nums">
                            {formatJalaliReadable(b.start_jalali, true)} تا{' '}
                            {formatJalaliReadable(b.end_jalali, true)}
                          </span>
                          <span className="text-xs text-[#57534E] mr-3">
                            {b.villa_name || 'همه اقامتگاه‌ها'} · {b.reason || 'بدون توضیح'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteBlackout(b.id);
                            await loadTabData();
                          }}
                          className="p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2] rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: VILLAS */}
          {activeTab === 'villas' && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateVilla}
                className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
              >
                <h2 className="text-lg font-bold text-[#1C1917]">
                  افزودن اقامتگاه جدید
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newVilla.name}
                    onChange={(e) => setNewVilla({ ...newVilla, name: e.target.value })}
                    placeholder="نام اقامتگاه *"
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <input
                    type="text"
                    value={newVilla.distance_to_haram}
                    onChange={(e) =>
                      setNewVilla({ ...newVilla, distance_to_haram: e.target.value })
                    }
                    placeholder="فاصله یا زمان دسترسی (مثلاً ۱۰ دقیقه)"
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                  <input
                    type="text"
                    value={newVilla.subtitle}
                    onChange={(e) => setNewVilla({ ...newVilla, subtitle: e.target.value })}
                    placeholder="توضیح کوتاه"
                    className="sm:col-span-2 px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                  <input
                    type="text"
                    value={newVilla.address}
                    onChange={(e) => setNewVilla({ ...newVilla, address: e.target.value })}
                    placeholder="نشانی دقیق *"
                    className="sm:col-span-2 px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                    <div className="sm:col-span-2 rounded-xl border border-[#CFE2D2] bg-[#F4F9F4] p-3 space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-[#315D3D]">موقعیت دقیق اقامتگاه</label>
                        <p className="mt-1 text-[11px] leading-5 text-[#607B65]">برای دقت بالا، عرض و طول جغرافیایی را وارد کنید. در صورت نداشتن مختصات، لینک نقشه را ثبت کنید یا از موقعیت فعلی دستگاه استفاده کنید.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="text-xs font-semibold text-[#315D3D]">عرض جغرافیایی (Latitude)
                          <input type="text" inputMode="decimal" step="any" min="-90" max="90" dir="ltr" value={toPersianDigits(newVilla.latitude)} onChange={(e) => setNewVilla({ ...newVilla, latitude: e.target.value === '' ? '' : Number(normalizeDigits(e.target.value)) })} placeholder="مثلاً 36.2972" className="mt-1 w-full px-3 py-2 text-sm font-code bg-white border border-[#D5E4D7] rounded-lg" />
                        </label>
                        <label className="text-xs font-semibold text-[#315D3D]">طول جغرافیایی (Longitude)
                          <input type="text" inputMode="decimal" step="any" min="-180" max="180" dir="ltr" value={toPersianDigits(newVilla.longitude)} onChange={(e) => setNewVilla({ ...newVilla, longitude: e.target.value === '' ? '' : Number(normalizeDigits(e.target.value)) })} placeholder="مثلاً 59.6067" className="mt-1 w-full px-3 py-2 text-sm font-code bg-white border border-[#D5E4D7] rounded-lg" />
                        </label>
                      </div>
                      <button type="button" onClick={() => { if (!window.confirm('این گزینه مختصات محل فعلی دستگاه را ثبت می‌کند؛ فقط وقتی از آن استفاده کنید که دستگاه در محل خود اقامتگاه قرار دارد. ادامه می‌دهید؟')) return; if (!navigator.geolocation) { setActionError('مرورگر امکان دریافت موقعیت را ندارد. مختصات را دستی وارد کنید.'); return; } navigator.geolocation.getCurrentPosition((p) => setNewVilla((v) => ({ ...v, latitude: Number(p.coords.latitude.toFixed(7)), longitude: Number(p.coords.longitude.toFixed(7)) })), () => setActionError('دریافت موقعیت انجام نشد؛ دسترسی مکان‌یابی را بررسی یا مختصات را دستی وارد کنید.'), { enableHighAccuracy: true, timeout: 12000 }); }} className="rounded-lg border border-[#BFD8C3] bg-white px-3 py-2 text-xs font-bold text-[#236B40] hover:bg-[#EAF4EB]">ثبت مختصات دستگاه (فقط در محل اقامتگاه)</button>
                      <label className="block text-xs font-bold text-[#315D3D]">لینک نقشه (اختیاری)</label>
                      <input type="url" dir="ltr" value={newVilla.location_url} onChange={(e) => setNewVilla({ ...newVilla, location_url: e.target.value })} placeholder="پیوند Google Maps، نشان یا بلد" className="w-full px-3 py-2 text-sm font-code bg-white border border-[#D5E4D7] rounded-lg" />
                      <p className="text-[11px] leading-5 text-[#607B65]">مختصات و نشانی روی سرور ذخیره می‌شوند؛ لینک نقشه برای بازکردن نقشه آنلاین است و در حالت بدون اینترنت به آن وابسته نیستیم.</p>
                      {sanitizeClientAssetUrl(newVilla.location_url) && <a href={sanitizeClientAssetUrl(newVilla.location_url)} target="_blank" rel="noreferrer" className="inline-flex text-xs font-semibold text-[#287A4B] hover:underline">مشاهده لینک نقشه</a>}
                    </div>
              <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                    <div>
                      <label className="block text-xs mb-1">ظرفیت (نفر)</label>
                      <input
                        type="text" inputMode="numeric"
                        min={1}
                        max={30}
                        value={toPersianDigits(newVilla.capacity)}
                        onChange={(e) =>
                          setNewVilla({ ...newVilla, capacity: Number(normalizeDigits(e.target.value)) })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs mb-1">تعداد خواب</label>
                      <input
                        type="text" inputMode="numeric"
                        min={1}
                        max={15}
                        value={toPersianDigits(newVilla.bedrooms)}
                        onChange={(e) =>
                          setNewVilla({ ...newVilla, bedrooms: Number(normalizeDigits(e.target.value)) })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs mb-1">متراژ (متر)</label>
                      <input
                        type="text" inputMode="numeric"
                        min={30}
                        max={2000}
                        value={toPersianDigits(newVilla.area_sqm)}
                        onChange={(e) =>
                          setNewVilla({ ...newVilla, area_sqm: Number(normalizeDigits(e.target.value)) })
                        }
                        className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    value={newVilla.amenitiesText}
                    onChange={(e) => setNewVilla({ ...newVilla, amenitiesText: e.target.value })}
                    placeholder="امکانات (با ویرگول فارسی جدا کنید)"
                    className="sm:col-span-2 px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />

                  <div className="sm:col-span-2 rounded-xl border border-[#CFE2D2] bg-[#F4F9F4] p-3 space-y-2">
                    <p className="text-sm font-extrabold text-[#244F35]">ویدئوی معرفی اقامتگاه (اختیاری)</p>
                    {newVilla.video_url && <video src={sanitizeClientAssetUrl(newVilla.video_url)} controls preload="metadata" className="w-full max-h-64 rounded-lg bg-black" />}
                    <input type="text" dir="ltr" value={newVilla.video_url} onChange={(e) => setNewVilla({ ...newVilla, video_url: e.target.value })} placeholder="/uploads/villa-....mp4" className="w-full px-3 py-2 text-xs font-code bg-white border border-[#D5E4D7] rounded-lg" />
                    <label className="inline-flex items-center gap-2 rounded-lg border border-[#BFD8C3] bg-white px-3 py-2 text-xs font-bold text-[#236B40] cursor-pointer">
                      <Upload className="h-4 w-4" /> {uploadingTarget === 'new-villa-video' ? 'در حال بارگذاری ویدئو...' : 'بارگذاری ویدئوی MP4 یا WebM (حداکثر ۵۰ مگابایت)'}
                      <input type="file" accept="video/mp4,video/webm" className="hidden" onChange={(e) => { const file=e.target.files?.[0]; e.target.value=''; handleUploadVideo('new-villa-video',file,(url)=>setNewVilla((prev)=>({...prev,video_url:url}))); }} />
                    </label>
                  </div>
                  <div className="sm:col-span-2 border-t border-[#E6E0D6] pt-3 space-y-2.5">
                    <div className="space-y-1">
                      <p className="text-sm font-extrabold text-[#244F35]">سه تصویر اقامتگاه</p>
                      <p className="text-[11px] leading-5 text-[#607B65]">برای هر تصویر می‌توانید فایل جدید آپلود کنید یا نشانی تصویر را جایگزین کنید. تصاویر پس از ذخیره در صفحه معرفی اقامتگاه نمایش داده می‌شوند.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {(['نمای بیرونی و اصلی', 'سالن پذیرایی', 'اتاق خواب'] as const).map(
                        (label, idx) => (
                          <div
                            key={label}
                            className="bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-2.5 space-y-2"
                          >
                            <p className="text-[11px] font-semibold text-[#57534E]">{label}</p>
                            {sanitizeClientAssetUrl(newVilla.gallery[idx]) && (
                              <img
                                src={sanitizeClientAssetUrl(newVilla.gallery[idx])}
                                alt={label}
                                referrerPolicy="no-referrer"
                                className="admin-photo-preview w-full h-24 object-cover rounded border border-[#E6E0D6]"
                              />
                            )}
                            <input
                              type="text"
                              dir="ltr"
                              value={newVilla.gallery[idx]}
                              onChange={(e) => {
                                const next: [string, string, string] = [...newVilla.gallery] as [
                                  string,
                                  string,
                                  string,
                                ];
                                next[idx] = e.target.value;
                                setNewVilla({
                                  ...newVilla,
                                  image_url: idx === 0 ? e.target.value : newVilla.image_url,
                                  gallery: next,
                                });
                              }}
                              placeholder="/uploads/..."
                              className="w-full px-2 py-1 text-[11px] font-code bg-white border border-[#E6E0D6] rounded"
                            />
                            <label className="inline-flex items-center justify-center gap-1 w-full py-1.5 text-[11px] font-semibold text-[#0E6B74] bg-white border border-[#0E6B74]/40 rounded cursor-pointer hover:bg-[#0E6B74]/10">
                              <Upload className="w-3 h-3" />
                              <span>
                                {uploadingTarget === `new-${idx}` ? 'در حال آپلود...' : 'آپلود عکس'}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  handleUploadImage(`new-${idx}`, file, (url) => {
                                    setNewVilla((prev) => {
                                      const next: [string, string, string] = [...prev.gallery] as [
                                        string,
                                        string,
                                        string,
                                      ];
                                      next[idx] = url;
                                      return {
                                        ...prev,
                                        image_url: idx === 0 ? url : prev.image_url || url,
                                        gallery: next,
                                      };
                                    });
                                  }, 'villa');
                                }}
                              />
                            </label>
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>ثبت اقامتگاه</span>
                  </button>
                </div>
              </form>

              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-3">
                <div>
                  <h3 className="text-base font-extrabold text-[#244F35]">اقامتگاه‌های ثبت‌شده</h3>
                  <p className="mt-1 text-xs leading-5 text-[#687D6B]">برای تغییر عکس‌ها یا موقعیت نقشه هر اقامتگاه، دکمه «ویرایش مشخصات و تصاویر» همان اقامتگاه را انتخاب کنید.</p>
                </div>
                {villas.map((v) => (
                  <div
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE9DE] bg-white p-4 shadow-sm transition-shadow hover:shadow-md"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex shrink-0 items-center gap-1.5">
                        {[v.gallery[0] || v.image_url, v.gallery[1], v.gallery[2]].map((imageUrl, imageIndex) => {
                          const safeImageUrl = sanitizeClientAssetUrl(imageUrl);
                          return safeImageUrl ? (
                            <img
                              key={`${v.id}-gallery-${imageIndex}`}
                              src={safeImageUrl}
                              alt={`${v.name} - تصویر ${imageIndex + 1}`}
                              referrerPolicy="no-referrer"
                              className="admin-photo-preview h-12 w-12 rounded-lg border border-[#DCE9DE] object-cover"
                            />
                          ) : (
                            <div key={`${v.id}-gallery-empty-${imageIndex}`} className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-[#C9DCCB] bg-[#F4F9F4] text-[10px] text-[#78917B]">
                              تصویر {toPersianDigits(imageIndex + 1)}
                            </div>
                          );
                        })}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-bold text-[#244F35]">{v.name}</p>
                        <p className="mt-1 text-xs text-[#57534E]">
                          {v.address} · ظرفیت {toPersianDigits(v.capacity)} نفر ·{' '}
                          {v.is_active ? 'فعال' : 'غیرفعال'}
                        </p>
                        <p className="mt-1 text-[11px] text-[#6B806E]">
                          {v.latitude != null && v.longitude != null ? 'مختصات دقیق ثبت شده' : v.location_url ? 'پیوند نقشه ثبت شده' : 'موقعیت ثبت نشده'} · {toPersianDigits([v.gallery[0] || v.image_url, v.gallery[1], v.gallery[2]].filter(Boolean).length)} تصویر ثبت‌شده
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingVilla({
                            id: v.id,
                            name: v.name,
                            subtitle: v.subtitle,
                            address: v.address,
                            distance_to_haram: v.distance_to_haram,
                             location_url: v.location_url || '',
                            latitude: v.latitude ?? '',
                            longitude: v.longitude ?? '',
                            capacity: v.capacity,
                            bedrooms: v.bedrooms,
                            area_sqm: v.area_sqm,
                            amenitiesText: v.amenities.join('، '),
                            image_url: v.image_url || v.gallery[0] || '',
                            gallery: [
                              v.gallery[0] || v.image_url || '',
                              v.gallery[1] || '',
                              v.gallery[2] || '',
                            ],
                            video_url: v.video_url || '',
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] hover:bg-[#F2EFE9] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>ویرایش مشخصات و تصاویر</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateVilla(v.id, { is_active: !v.is_active });
                          await loadTabData();
                          await onGlobalDataRefresh();
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          v.is_active
                            ? 'bg-[#FAF8F5] text-[#1C1917] border-[#E6E0D6]'
                            : 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                        }`}
                      >
                        {v.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB USERS: RBAC ADMIN USERS & ROLES (super_admin) */}
          {activeTab === 'users' && canManageUsersAndRestore && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateUser}
                className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
              >
                <div>
                  <h2 className="text-lg font-bold text-[#1C1917]">
                    تعریف کاربر جدید و سطح دسترسی (RBAC)
                  </h2>
                  <p className="text-xs text-[#57534E] mt-1">
                    برای اپراتورهای پذیرش، مدیران اجرایی و ناظران حساب جداگانه با دسترسی محدود بسازید.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    dir="ltr"
                    value={newUserForm.username}
                    onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                    placeholder="نام کاربری انگلیسی (مثلاً operator1) *"
                    className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <input
                    type="text"
                    value={newUserForm.full_name}
                    onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
                    placeholder="نام و نام خانوادگی *"
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                  <select
                    value={newUserForm.role}
                    onChange={(e) =>
                      setNewUserForm({ ...newUserForm, role: e.target.value as AdminRole })
                    }
                    className="px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  >
                    {(Object.keys(ADMIN_ROLE_META) as AdminRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ADMIN_ROLE_META[r].label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="password"
                    dir="ltr"
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    placeholder="گذرواژه (حداقل ۸ کاراکتر) *"
                    className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                    required
                  />
                </div>
                <details className="rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] p-3">
                  <summary className="cursor-pointer text-sm font-semibold">تعیین دسترسی‌های دقیق این کاربر</summary>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-3">
                    {ADMIN_PERMISSION_OPTIONS.map(([permission, label]) => (
                      <label key={permission} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={newUserForm.permissions.includes(permission)} onChange={(e) => setNewUserForm((prev) => ({ ...prev, permissions: e.target.checked ? [...prev.permissions, permission] : prev.permissions.filter((p) => p !== permission) }))} />
                        {label}
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#78716C] mt-2">مجوز دانلود سورس کامل پروژه به‌صورت مستقل قابل کنترل است.</p>
                </details>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>ایجاد کاربر</span>
                  </button>
                </div>
              </form>

              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4">
                <h3 className="text-base font-bold text-[#1C1917]">فهرست کاربران پنل مدیریت</h3>
                <div className="divide-y divide-[#F2EFE9]">
                  {adminUsersList.map((u) => (
                    <div
                      key={u.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <div>
                        <div className="font-semibold text-[#1C1917]">
                          {u.full_name}{' '}
                          <span className="font-code text-xs text-[#0E6B74]">@{u.username}</span>
                          {u.is_owner && <span className="mr-2 text-[10px] font-semibold text-amber-700">مالک دائمی</span>}
                        </div>
                        <p className="text-xs text-[#57534E] mt-0.5">
                          {ADMIN_ROLE_META[u.role].description}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <select
                          value={u.role}
                          disabled={Boolean(u.is_owner) || adminUser?.userId === u.id}
                          onChange={async (e) => {
                            setActionError(null);
                            try {
                              await api.updateUser(u.id, { role: e.target.value as AdminRole });
                              await loadTabData();
                            } catch (err: any) {
                              setActionError(err?.message || 'خطا در تغییر نقش');
                            }
                          }}
                          className="px-2.5 py-1.5 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                        >
                          {(Object.keys(ADMIN_ROLE_META) as AdminRole[]).map((r) => (
                            <option key={r} value={r}>
                              {ADMIN_ROLE_META[r].label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={Boolean(u.is_owner) || adminUser?.userId === u.id}
                          onClick={async () => {
                            setActionError(null);
                            try {
                              await api.updateUser(u.id, { is_active: !u.is_active });
                              await loadTabData();
                            } catch (err: any) {
                              setActionError(err?.message || 'خطا در تغییر وضعیت کاربر');
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded-lg border cursor-pointer disabled:opacity-40 ${
                            u.is_active
                              ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                              : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                          }`}
                        >
                          {u.is_active ? 'فعال' : 'غیرفعال'}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(u.is_owner) && adminUser?.userId !== u.id}
                          onClick={() => {
                            setResetPwdUserId(resetPwdUserId === u.id ? null : u.id);
                            setResetPwdValue('');
                          }}
                          className="px-2.5 py-1.5 bg-white border border-[#E6E0D6] rounded-lg cursor-pointer"
                        >
                          تغییر گذرواژه
                        </button>
                      </div>
                      {!u.is_owner && (
                        <details className="w-full rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] p-3">
                          <summary className="cursor-pointer text-xs font-semibold">دسترسی‌های جزئی کاربر</summary>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-3">
                            {ADMIN_PERMISSION_OPTIONS.map(([permission, label]) => (
                              <label key={permission} className="flex items-center gap-2 text-xs">
                                <input type="checkbox" checked={(u.permissions || []).includes('*') || (u.permissions || []).includes(permission)} onChange={async (e) => {
                                  const currentPermissions = (u.permissions || []).includes('*') ? ADMIN_PERMISSION_OPTIONS.map(([p]) => p) : (u.permissions || []);
                                  const permissions = e.target.checked ? [...currentPermissions, permission] : currentPermissions.filter((p) => p !== permission);
                                  try { await api.updateUser(u.id, { permissions }); await loadTabData(); } catch (err: any) { setActionError(err?.message || 'خطا در ذخیره دسترسی‌ها'); }
                                }} />
                                {label}
                              </label>
                            ))}
                          </div>
                        </details>
                      )}

                      {resetPwdUserId === u.id && (
                        <div className="w-full flex flex-wrap items-center justify-end gap-2 pt-2">
                          <input
                            type="password"
                            dir="ltr"
                            value={resetPwdValue}
                            onChange={(e) => setResetPwdValue(e.target.value)}
                            placeholder="گذرواژه جدید (حداقل ۸ کاراکتر)"
                            className="px-3 py-1.5 text-xs font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              setActionError(null);
                              try {
                                await api.updateUser(u.id, { password: resetPwdValue });
                                setResetPwdUserId(null);
                                setResetPwdValue('');
                              } catch (err: any) {
                                setActionError(err?.message || 'خطا در تغییر گذرواژه کاربر');
                              }
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg cursor-pointer"
                          >
                            ثبت گذرواژه جدید
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: EXPORTS & FULL PROJECT DOWNLOAD */}
          {activeTab === 'exports' && (
            <div className="space-y-6">
              <div className="bg-white border border-[#E6E0D6] rounded-xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-[#1C1917]">
                  مرکز خروجی کامل اطلاعات و دانلود پروژه
                </h2>
                <p className="text-sm text-[#57534E] leading-relaxed">
                  از این بخش می‌توانید تمامی داده‌های سامانه (آمار، رزروها، فهرست همکاران، استثناهای سهمیه، تاریخ‌های مسدود و گزارش امنیت) و همچنین کل کد منبع پروژه را به‌صورت کامل و آماده استقرار دریافت کنید.
                </p>

                {exportSuccess && (
                  <div className="flex items-center gap-2 text-xs sm:text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-3">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{exportSuccess}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                  {hasPermission('exports.xlsx') && (
                  <div className="border border-[#E6E0D6] rounded-xl p-5 bg-[#FAF8F5]/60 flex flex-col justify-between gap-4">
                    <div>
                      <FileSpreadsheet className="w-6 h-6 text-[#0E6B74] mb-2" />
                      <h3 className="text-sm font-bold text-[#1C1917]">
                        گزارش اکسل جامع سامانه
                      </h3>
                      <p className="text-xs text-[#57534E] mt-1.5 leading-relaxed">
                        شامل خلاصه آمار، تمام رزروهای سال، فهرست همکاران، تاریخ‌های مسدود، ویلاها، استثناها و گزارش امنیت در یک فایل .xlsx راست‌به‌چپ.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={handleFullExcelDownload}
                      className="w-full py-2.5 px-3 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
                    >
                      {exportingType === 'xlsx' ? 'در حال تولید اکسل...' : 'دانلود اکسل کامل (.xlsx)'}
                    </button>
                  </div>
                  )}

                  {hasPermission('exports.data') && (
                  <div className="border border-[#E6E0D6] rounded-xl p-5 bg-[#FAF8F5]/60 flex flex-col justify-between gap-4">
                    <div>
                      <Database className="w-6 h-6 text-[#0E6B74] mb-2" />
                      <h3 className="text-sm font-bold text-[#1C1917]">
                        پشتیبان کامل پایگاه‌داده (JSON)
                      </h3>
                      <p className="text-xs text-[#57534E] mt-1.5 leading-relaxed">
                        نسخه پشتیبان ساختاری شامل تمام تنظیمات، رزروها، استثناها و رکوردهای پایگاه‌داده جهت بایگانی یا انتقال سرور.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={handleJsonBackupDownload}
                      className="w-full py-2.5 px-3 text-xs font-semibold text-[#1C1917] bg-white border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                    >
                      {exportingType === 'json' ? 'در حال آماده‌سازی...' : 'دانلود پشتیبان JSON'}
                    </button>
                  </div>
                  )}

                  {hasPermission('exports.project') && (
                  <div className="border border-[#E6E0D6] rounded-xl p-5 bg-[#FAF8F5]/60 flex flex-col justify-between gap-4">
                    <div>
                      <Archive className="w-6 h-6 text-[#0E6B74] mb-2" />
                      <h3 className="text-sm font-bold text-[#1C1917]">
                        بسته کامل سورس پروژه (ZIP)
                      </h3>
                      <p className="text-xs text-[#57534E] mt-1.5 leading-relaxed">
                        دانلود تمامی فایل‌های پروژه (سرور، رابط کاربری، تصاویر آپلودشده، تنظیمات و راهنمای نصب) برای اجرا روی سرور اختصاصی سازمانی.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={handleProjectZipDownload}
                      className="w-full py-2.5 px-3 text-xs font-semibold text-white bg-[#1C1917] rounded-lg hover:bg-[#292524] cursor-pointer"
                    >
                      {exportingType === 'zip' ? 'در حال فشرده‌سازی...' : 'دانلود کل پروژه (.zip)'}
                    </button>
                  </div>
                  )}
                </div>
              </div>

              {hasPermission('exports.restore') && (
                <div className="bg-white border border-[#E6E0D6] rounded-xl p-6 space-y-4">
                  <div>
                    <h3 className="text-base font-bold text-[#1C1917]">
                      بازیابی پشتیبان پایگاه‌داده از فایل JSON (ویژه مدیر کل)
                    </h3>
                    <p className="text-xs text-[#57534E] mt-1">
                      توجه: با تایید بازیابی، اطلاعات ویلاها، رزروها، همکاران، استثناها و مسدودسازی‌ها به‌صورت تراکنشی با محتوای فایل پشتیبان جایگزین می‌شوند.
                    </p>
                  </div>

                  <input
                    ref={restoreInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleRestoreFileSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => restoreInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-[#1C1917] bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg hover:bg-[#F2EFE9] cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-[#0E6B74]" />
                    <span>انتخاب فایل پشتیبان JSON برای بازیابی</span>
                  </button>

                  {pendingRestoreBackup && (
                    <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-4 space-y-3 text-xs sm:text-sm">
                      <p className="font-bold text-[#92400E]">
                        فایل آماده بازیابی است: {toPersianDigits(pendingRestoreBackup.villas.length)}{' '}
                        اقامتگاه · {toPersianDigits(pendingRestoreBackup.bookings.length)} رزرو ·{' '}
                        {toPersianDigits(pendingRestoreBackup.employees.length)} همکار ·{' '}
                        {toPersianDigits(pendingRestoreBackup.blackouts.length)} بازه مسدود
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={restoringJson}
                          onClick={handleConfirmRestoreJson}
                          className="px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B] cursor-pointer"
                        >
                          {restoringJson ? 'در حال بازیابی...' : 'تایید و جایگزینی کامل پایگاه‌داده'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingRestoreBackup(null)}
                          className="px-4 py-2 text-xs font-medium text-[#57534E] bg-white border border-[#E6E0D6] rounded-lg cursor-pointer"
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 8: SECURITY & AUDIT LOGS */}
          {activeTab === 'security' && (
            <div className="space-y-6">
              {!authStatus.envOverride && (
                <form
                  onSubmit={handleChangePassword}
                  className="bg-white border border-[#E6E0D6] rounded-xl p-5 space-y-4"
                >
                  <h2 className="text-base font-bold text-[#1C1917]">
                    تغییر گذرواژه پنل مدیریت
                  </h2>
                  {pwdMsg && (
                    <div className="text-xs text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-3">
                      {pwdMsg}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="password"
                      dir="ltr"
                      value={pwdChange.current}
                      onChange={(e) => setPwdChange({ ...pwdChange, current: e.target.value })}
                      placeholder="گذرواژه فعلی"
                      className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                    <input
                      type="password"
                      dir="ltr"
                      value={pwdChange.next}
                      onChange={(e) => setPwdChange({ ...pwdChange, next: e.target.value })}
                      placeholder="گذرواژه جدید (حداقل ۸ کاراکتر)"
                      className="px-3 py-2 text-sm font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                      required
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg cursor-pointer"
                    >
                      به‌روزرسانی گذرواژه
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white border border-[#E6E0D6] rounded-xl p-5">
                <h2 className="text-base font-bold text-[#1C1917] mb-4">
                  گزارش وقایع امنیتی و تلاش‌های مسدودشده
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E6E0D6] text-[#57534E]">
                        <th className="py-2 px-2">رویداد</th>
                        <th className="py-2 px-2">مرجع</th>
                        <th className="py-2 px-2">کد ملی</th>
                        <th className="py-2 px-2">شرح</th>
                        <th className="py-2 px-2">زمان</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2EFE9]">
                      {auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 px-2 font-code text-[11px] font-semibold text-[#0E6B74]">
                            {log.event_type}
                          </td>
                          <td className="py-2.5 px-2 font-code text-[11px]">{log.actor_ref}</td>
                          <td className="py-2.5 px-2 font-code text-[11px]">
                            {log.national_id_masked || '—'}
                          </td>
                          <td className="py-2.5 px-2 text-[#1C1917]">{log.details}</td>
                          <td className="py-2.5 px-2 font-code text-[11px] text-[#57534E]">
                            {log.created_at}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Edit / Reschedule Booking Modal */}
      {editingBooking && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveReschedule}
            className="bg-white border border-[#E6E0D6] rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-[#1C1917]">
              ویرایش رزرو {editingBooking.tracking_code}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold mb-1">اقامتگاه</label>
                <select
                  value={editingBooking.villa_id}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, villa_id: Number(normalizeDigits(e.target.value)) })
                  }
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                >
                  {villas.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">تاریخ ورود (شمسی)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={editingBooking.checkin_jalali}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, checkin_jalali: e.target.value })
                  }
                  className="w-full px-3 py-2 font-code bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">مدت اقامت (شب)</label>
                <input
                  type="text" inputMode="numeric"
                  min={1}
                  max={30}
                  value={toPersianDigits(editingBooking.nights)}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, nights: Number(normalizeDigits(e.target.value)) })
                  }
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">تعداد نفرات</label>
                <input
                  type="text" inputMode="numeric"
                  min={1}
                  max={20}
                  value={toPersianDigits(editingBooking.guests_count)}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, guests_count: Number(normalizeDigits(e.target.value)) })
                  }
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">نام همکار</label>
                <input
                  type="text"
                  value={editingBooking.full_name}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, full_name: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">استان</label>
                <select
                  value={editingBooking.province}
                  onChange={(e) =>
                    setEditingBooking({ ...editingBooking, province: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                >
                  {provinces.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingBooking(null)}
                className="px-4 py-2 text-xs font-medium text-[#57534E] hover:bg-[#FAF8F5] rounded-lg cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
              >
                ذخیره تغییرات رزرو
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Villa Modal */}
      {editingVilla && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditVilla}
            className="bg-white border border-[#E6E0D6] rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div>
              <h3 className="text-base font-extrabold text-[#244F35]">ویرایش مشخصات و تصاویر اقامتگاه</h3>
              <p className="text-xs leading-5 text-[#687D6B]">سه تصویر زیر مستقیماً در بخش معرفی اقامتگاه صفحه اصلی نمایش داده می‌شوند؛ با «تغییر عکس» تصویر دلخواه را جایگزین کنید.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <input
                type="text"
                value={editingVilla.name}
                onChange={(e) => setEditingVilla({ ...editingVilla, name: e.target.value })}
                placeholder="نام اقامتگاه"
                className="px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                required
              />
              <input
                type="text"
                value={editingVilla.distance_to_haram}
                onChange={(e) =>
                  setEditingVilla({ ...editingVilla, distance_to_haram: e.target.value })
                }
                placeholder="فاصله / زمان دسترسی"
                className="px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
              />
              <input
                type="text"
                value={editingVilla.subtitle}
                onChange={(e) => setEditingVilla({ ...editingVilla, subtitle: e.target.value })}
                placeholder="زیرعنوان"
                className="sm:col-span-2 px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
              />
              <input
                type="text"
                value={editingVilla.address}
                onChange={(e) => setEditingVilla({ ...editingVilla, address: e.target.value })}
                placeholder="نشانی دقیق"
                className="sm:col-span-2 px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                required
              />
              <div className="sm:col-span-2 rounded-xl border border-[#CFE2D2] bg-[#F4F9F4] p-3 space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#315D3D]">موقعیت دقیق اقامتگاه</label>
                  <p className="mt-1 text-[11px] leading-5 text-[#607B65]">مختصات دقیق را وارد کنید؛ یا لینک نقشه را نگه دارید. برای ثبت سریع، موقعیت فعلی دستگاه را دریافت کنید.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-xs font-semibold text-[#315D3D]">عرض جغرافیایی (Latitude)
                    <input type="text" inputMode="decimal" step="any" min="-90" max="90" dir="ltr" value={toPersianDigits(editingVilla.latitude)} onChange={(e) => setEditingVilla({ ...editingVilla, latitude: e.target.value === '' ? '' : Number(normalizeDigits(e.target.value)) })} placeholder="36.2972" className="mt-1 w-full px-3 py-2 text-sm font-code bg-white border border-[#D5E4D7] rounded-lg" />
                  </label>
                  <label className="text-xs font-semibold text-[#315D3D]">طول جغرافیایی (Longitude)
                    <input type="text" inputMode="decimal" step="any" min="-180" max="180" dir="ltr" value={toPersianDigits(editingVilla.longitude)} onChange={(e) => setEditingVilla({ ...editingVilla, longitude: e.target.value === '' ? '' : Number(normalizeDigits(e.target.value)) })} placeholder="59.6067" className="mt-1 w-full px-3 py-2 text-sm font-code bg-white border border-[#D5E4D7] rounded-lg" />
                  </label>
                </div>
                <button type="button" onClick={() => { if (!window.confirm('این گزینه مختصات محل فعلی دستگاه را ثبت می‌کند؛ فقط وقتی از آن استفاده کنید که دستگاه در محل خود اقامتگاه قرار دارد. ادامه می‌دهید؟')) return; if (!navigator.geolocation) { setActionError('مرورگر امکان دریافت موقعیت را ندارد. مختصات را دستی وارد کنید.'); return; } navigator.geolocation.getCurrentPosition((p) => setEditingVilla((v) => v ? ({ ...v, latitude: Number(p.coords.latitude.toFixed(7)), longitude: Number(p.coords.longitude.toFixed(7)) }) : v), () => setActionError('دریافت موقعیت انجام نشد؛ دسترسی مکان‌یابی را بررسی یا مختصات را دستی وارد کنید.'), { enableHighAccuracy: true, timeout: 12000 }); }} className="rounded-lg border border-[#BFD8C3] bg-white px-3 py-2 text-xs font-bold text-[#236B40] hover:bg-[#EAF4EB]">ثبت مختصات دستگاه (فقط در محل اقامتگاه)</button>
                <label className="block text-xs font-bold text-[#315D3D]">لینک نقشه (اختیاری)</label>
                <input type="url" dir="ltr" value={editingVilla.location_url} onChange={(e) => setEditingVilla({ ...editingVilla, location_url: e.target.value })} placeholder="پیوند Google Maps، نشان یا بلد" className="w-full px-3 py-2 text-sm bg-white border border-[#D5E4D7] rounded-lg" />
                {sanitizeClientAssetUrl(editingVilla.location_url) && <a href={sanitizeClientAssetUrl(editingVilla.location_url)} target="_blank" rel="noreferrer" className="inline-flex text-xs font-semibold text-[#287A4B] hover:underline">مشاهده لینک نقشه</a>}
              </div>
              <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                <div>
                  <label className="block text-xs mb-1">ظرفیت</label>
                  <input
                    type="text" inputMode="numeric"
                    min={1}
                    max={50}
                    value={toPersianDigits(editingVilla.capacity)}
                    onChange={(e) =>
                      setEditingVilla({ ...editingVilla, capacity: Number(normalizeDigits(e.target.value)) })
                    }
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs mb-1">خواب</label>
                  <input
                    type="text" inputMode="numeric"
                    min={1}
                    max={20}
                    value={toPersianDigits(editingVilla.bedrooms)}
                    onChange={(e) =>
                      setEditingVilla({ ...editingVilla, bedrooms: Number(normalizeDigits(e.target.value)) })
                    }
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs mb-1">متراژ (متر)</label>
                  <input
                    type="text" inputMode="numeric"
                    min={20}
                    max={5000}
                    value={toPersianDigits(editingVilla.area_sqm)}
                    onChange={(e) =>
                      setEditingVilla({ ...editingVilla, area_sqm: Number(normalizeDigits(e.target.value)) })
                    }
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
                  />
                </div>
              </div>
              <input
                type="text"
                value={editingVilla.amenitiesText}
                onChange={(e) =>
                  setEditingVilla({ ...editingVilla, amenitiesText: e.target.value })
                }
                placeholder="امکانات (با ویرگول فارسی جدا کنید)"
                className="sm:col-span-2 px-3 py-2 bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
              />

              <div className="rounded-xl border border-[#CFE2D2] bg-[#F4F9F4] p-3 space-y-2">
                <p className="text-sm font-extrabold text-[#244F35]">ویدئوی معرفی اقامتگاه</p>
                {editingVilla.video_url && <video src={sanitizeClientAssetUrl(editingVilla.video_url)} controls preload="metadata" className="w-full max-h-64 rounded-lg bg-black" />}
                <input type="text" dir="ltr" value={editingVilla.video_url} onChange={(e) => setEditingVilla({ ...editingVilla, video_url: e.target.value })} placeholder="/uploads/villa-....mp4" className="w-full px-3 py-2 text-xs font-code bg-white border border-[#D5E4D7] rounded-lg" />
                <label className="inline-flex items-center gap-2 rounded-lg border border-[#BFD8C3] bg-white px-3 py-2 text-xs font-bold text-[#236B40] cursor-pointer">
                  <Upload className="h-4 w-4" /> {uploadingTarget === 'edit-villa-video' ? 'در حال بارگذاری ویدئو...' : 'جایگزینی ویدئوی MP4 یا WebM (حداکثر ۵۰ مگابایت)'}
                  <input type="file" accept="video/mp4,video/webm" className="hidden" onChange={(e) => { const file=e.target.files?.[0]; e.target.value=''; handleUploadVideo('edit-villa-video',file,(url)=>setEditingVilla((prev)=>prev?({...prev,video_url:url}):prev)); }} />
                </label>
                {editingVilla.video_url && <button type="button" onClick={() => setEditingVilla({...editingVilla,video_url:''})} className="text-xs font-semibold text-red-700">حذف ویدئو از مشخصات اقامتگاه</button>}
              </div>
              <div className="sm:col-span-2 border-t border-[#E6E0D6] pt-3 space-y-2.5">
                <p className="text-sm font-extrabold text-[#244F35]">
                  تغییر سه تصویر گالری اقامتگاه
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(['تصویر اصلی / نما', 'سالن پذیرایی', 'اتاق خواب'] as const).map((label, idx) => (
                    <div
                      key={label}
                      className="bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-2.5 space-y-2"
                    >
                      <p className="text-[11px] font-semibold text-[#57534E]">{label}</p>
                      {sanitizeClientAssetUrl(editingVilla.gallery[idx]) && (
                        <img
                          src={sanitizeClientAssetUrl(editingVilla.gallery[idx])}
                          alt={label}
                          referrerPolicy="no-referrer"
                          className="admin-photo-preview w-full h-24 object-cover rounded border border-[#E6E0D6]"
                        />
                      )}
                      <input
                        type="text"
                        dir="ltr"
                        value={editingVilla.gallery[idx]}
                        onChange={(e) => {
                          const next: [string, string, string] = [...editingVilla.gallery] as [
                            string,
                            string,
                            string,
                          ];
                          next[idx] = e.target.value;
                          setEditingVilla({
                            ...editingVilla,
                            image_url: idx === 0 ? e.target.value : editingVilla.image_url,
                            gallery: next,
                          });
                        }}
                        className="w-full px-2 py-1 text-[11px] font-code bg-white border border-[#E6E0D6] rounded"
                      />
                      <label className="inline-flex items-center justify-center gap-1 w-full py-1.5 text-[11px] font-semibold text-[#0E6B74] bg-white border border-[#0E6B74]/40 rounded cursor-pointer hover:bg-[#0E6B74]/10">
                        <Upload className="w-3 h-3" />
                        <span>
                          {uploadingTarget === `edit-${idx}` ? 'در حال آپلود...' : 'تغییر عکس'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            handleUploadImage(`edit-${idx}`, file, (url) => {
                              setEditingVilla((prev) => {
                                if (!prev) return prev;
                                const next: [string, string, string] = [...prev.gallery] as [
                                  string,
                                  string,
                                  string,
                                ];
                                next[idx] = url;
                                return {
                                  ...prev,
                                  image_url: idx === 0 ? url : prev.image_url || url,
                                  gallery: next,
                                };
                              });
                            }, 'villa');
                          }}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingVilla(null)}
                className="px-4 py-2 text-xs font-medium text-[#57534E] hover:bg-[#FAF8F5] rounded-lg cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg hover:bg-[#0A5259] cursor-pointer"
              >
                ذخیره تغییرات
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Booking Details Modal */}
      {detailsModalBooking && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E6E0D6] rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E6E0D6] pb-3">
              <h3 className="text-base font-bold text-[#1C1917]">
                جزئیات رزرو {detailsModalBooking.tracking_code}
              </h3>
              <span
                className={`text-xs font-bold px-2.5 py-0.5 rounded border ${
                  BOOKING_STATUS_META[detailsModalBooking.status].badgeClass
                }`}
              >
                {BOOKING_STATUS_META[detailsModalBooking.status].label}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[#57534E]">اقامتگاه:</span>{' '}
                <strong className="text-[#1C1917]">{detailsModalBooking.villa_name}</strong>
              </div>
              <div>
                <span className="text-[#57534E]">همکار:</span>{' '}
                <strong className="text-[#1C1917]">{detailsModalBooking.full_name}</strong>
              </div>
              <div>
                <span className="text-[#57534E]">کد ملی:</span>{' '}
                <strong className="font-code text-[#1C1917]">
                  {detailsModalBooking.national_id}
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">کد پرسنلی:</span>{' '}
                <strong className="font-code text-[#1C1917]">
                  {detailsModalBooking.personnel_code}
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">شماره همراه:</span>{' '}
                <strong className="font-code text-[#1C1917]">{detailsModalBooking.mobile}</strong>
              </div>
              <div>
                <span className="text-[#57534E]">استان / واحد:</span>{' '}
                <strong className="text-[#1C1917]">
                  {detailsModalBooking.province}
                  {detailsModalBooking.department ? ` · ${detailsModalBooking.department}` : ''}
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">ورود:</span>{' '}
                <strong className="text-[#1C1917] tabular-nums">
                  {formatJalaliReadable(detailsModalBooking.checkin_jalali, true)}
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">خروج:</span>{' '}
                <strong className="text-[#1C1917] tabular-nums">
                  {formatJalaliReadable(detailsModalBooking.checkout_jalali, true)}
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">تعداد نفرات:</span>{' '}
                <strong className="text-[#1C1917] tabular-nums">
                  {toPersianDigits(detailsModalBooking.guests_count)} نفر (
                  {toPersianDigits(detailsModalBooking.nights)} شب)
                </strong>
              </div>
              <div>
                <span className="text-[#57534E]">ثبت سیستمی:</span>{' '}
                <strong className="font-code text-[#1C1917]">{detailsModalBooking.created_at}</strong>
              </div>
            </div>

            {detailsModalBooking.companion_names && (
              <div className="text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-3">
                <span className="font-semibold text-[#57534E]">اسامی همراهان: </span>
                <span className="text-[#1C1917]">{detailsModalBooking.companion_names}</span>
              </div>
            )}
            {detailsModalBooking.companion_national_ids && (
              <div className="text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-3">
                <span className="font-semibold text-[#57534E]">کد ملی همراهان: </span>
                <span className="text-[#1C1917] font-code">{detailsModalBooking.companion_national_ids.split(',').map((id) => toPersianDigits(id)).join('، ')}</span>
              </div>
            )}

            {detailsModalBooking.notes && (
              <div className="text-xs bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg p-3">
                <span className="font-semibold text-[#57534E]">توضیحات: </span>
                <span className="text-[#1C1917]">{detailsModalBooking.notes}</span>
              </div>
            )}

            {detailsModalBooking.cancel_reason && (
              <div className="text-xs bg-[#FFF1F2] border border-[#FECDD3] rounded-lg p-3 text-[#9F1239]">
                <span className="font-semibold">دلیل لغو / رد: </span>
                <span>{detailsModalBooking.cancel_reason}</span>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setDetailsModalBooking(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0E6B74] rounded-lg cursor-pointer"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel / Reject Confirmation Modal */}
      {statusReasonModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E6E0D6] rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-[#1C1917]">
              {statusReasonModal.targetStatus === 'rejected' ? 'رد درخواست رزرو' : 'لغو رزرو'}{' '}
              {statusReasonModal.booking.tracking_code}
            </h3>
            <p className="text-xs text-[#57534E]">
              با {statusReasonModal.targetStatus === 'rejected' ? 'رد کردن' : 'لغو'} این رزرو،
              تاریخ‌های اشغال‌شده و سهمیه سالانه {statusReasonModal.booking.full_name} بلافاصله آزاد
              خواهد شد.
            </p>
            <input
              type="text"
              value={cancelReasonText}
              onChange={(e) => setCancelReasonText(e.target.value)}
              placeholder={
                statusReasonModal.targetStatus === 'rejected'
                  ? 'علت رد درخواست (مثلاً نقص مدارک یا عدم تطابق واحد)'
                  : 'علت لغو (مثلاً درخواست همکار یا تغییرات اداری)'
              }
              className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setStatusReasonModal(null);
                  setCancelReasonText('');
                }}
                className="px-4 py-2 text-xs font-medium text-[#57534E] hover:bg-[#FAF8F5] rounded-lg cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() =>
                  handleStatusChange(
                    statusReasonModal.booking.id,
                    statusReasonModal.targetStatus,
                    cancelReasonText ||
                      (statusReasonModal.targetStatus === 'rejected'
                        ? 'رد توسط مدیریت'
                        : 'لغو توسط مدیریت'),
                  )
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B] cursor-pointer"
              >
                {statusReasonModal.targetStatus === 'rejected'
                  ? 'تایید رد درخواست'
                  : 'تایید لغو رزرو'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Revoke Quota Exception Modal */}
      {revokingException && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E6E0D6] rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-[#1C1917]">
              لغو استثنای سهمیه کد ملی {revokingException.national_id}
            </h3>
            <p className="text-xs text-[#57534E]">
              با لغو این استثنا، مجوز ویژه برای رزروهای آتی این کد ملی متوقف و در تاریخچه ممیزی ثبت می‌شود.
            </p>
            <input
              type="text"
              value={revokeReasonText}
              onChange={(e) => setRevokeReasonText(e.target.value)}
              placeholder="علت لغو استثنا (مثلاً اتمام ماموریت یا اصلاح اشتباه اداری)"
              className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E6E0D6] rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRevokingException(null);
                  setRevokeReasonText('');
                }}
                className="px-4 py-2 text-xs font-medium text-[#57534E] hover:bg-[#FAF8F5] rounded-lg cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={async () => {
                  setActionError(null);
                  try {
                    await api.revokeException(
                      revokingException.id,
                      revokeReasonText.trim() || 'لغو استثنا توسط مدیریت',
                    );
                    setRevokingException(null);
                    setRevokeReasonText('');
                    await loadTabData();
                  } catch (err: any) {
                    setActionError(err?.message || 'خطا در لغو استثنا');
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B] cursor-pointer"
              >
                تایید لغو استثنا
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
