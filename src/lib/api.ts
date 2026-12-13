import type {
  AdminBookingRecord,
  AdminRole,
  AdminSessionInfo,
  AdminStats,
  AdminUserRecord,
  AuditLogEntry,
  BlackoutRange,
  BookingPublicReceipt,
  BookingStatus,
  BulkEmployeeRowInput,
  BulkImportResult,
  EmployeeRecord,
  ExceptionType,
  OccupiedRange,
  QuotaExceptionRecord,
  SystemSettings,
  StayPackageRecord,
  Villa,
} from '../shared/types.ts';

export interface BootstrapResponse {
  villas: Villa[];
  settings: SystemSettings;
  today: { jy: number; jm: number; jd: number; iso: string };
  provinces: string[];
}

export interface AvailabilityResponse {
  villaId: number;
  year: number;
  occupied: OccupiedRange[];
  blackouts: BlackoutRange[];
}

function appPath(path: string): string {
  const baseUrl = typeof import.meta.env === 'undefined' ? '/' : import.meta.env.BASE_URL;
  const base = baseUrl.replace(/\/$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(appPath(url), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'خطا در ارتباط با سرور');
  }
  return data as T;
}

async function downloadBinary(url: string, headers: Record<string, string>, fallbackName: string) {
  const res = await fetch(appPath(url), { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'خطا در دریافت فایل');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match ? match[1] : fallbackName;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(objectUrl);
}

export const publicApi = {
  bootstrap: () => requestJson<BootstrapResponse>('/api/bootstrap'),
  listStayPackages: (year: number) => requestJson<{ packages: StayPackageRecord[] }>(`/api/stay-packages?year=${year}`),
  availability: (villaId: number, year: number) =>
    requestJson<AvailabilityResponse>(`/api/availability?villaId=${villaId}&year=${year}`),
  checkEligibility: (payload: {
    national_id: string;
    personnel_code?: string;
    jalali_year: number;
  }) =>
    requestJson<{
      eligible: boolean;
      reason?: string;
      used?: number;
      allowed?: number;
      prefill?: { full_name: string; province: string; department: string } | null;
    }>('/api/bookings/check-eligibility', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createBooking: (payload: {
    villa_id: number;
    package_id: number;
    checkin_jalali: string;
    nights: number;
    full_name: string;
    national_id: string;
    personnel_code: string;
    mobile: string;
    province: string;
    department: string;
    guests_count: number;
    companion_names: string;
    companion_national_ids: string;
    notes: string;
    idempotency_key?: string;
  }) =>
    requestJson<{ booking: BookingPublicReceipt }>('/api/bookings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  lookupBookings: (payload: {
    national_id: string;
    tracking_code?: string;
    mobile?: string;
  }) =>
    requestJson<{
      bookings: BookingPublicReceipt[];
      quota_summary?: {
        jalali_year: number;
        used: number;
        allowed: number;
        remaining: number;
      };
    }>('/api/bookings/lookup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  selfCancelBooking: (payload: {
    national_id: string;
    tracking_code: string;
    mobile: string;
    reason?: string;
  }) =>
    requestJson<{ ok: boolean }>('/api/bookings/self-cancel', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export function createAdminApi(token: string | null) {
  const authHeader: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  return {
    authStatus: () =>
      requestJson<{ configured: boolean; envOverride: boolean }>('/api/admin/auth/status'),
    bootstrapAuth: (password: string) =>
      requestJson<{ token: string; expiresAt: number; user: AdminSessionInfo }>(
        '/api/admin/auth/bootstrap',
        {
          method: 'POST',
          body: JSON.stringify({ password }),
        },
      ),
    login: (password: string, username = 'admin') =>
      requestJson<{ token: string; expiresAt: number; user: AdminSessionInfo }>(
        '/api/admin/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        },
      ),
    me: () =>
      requestJson<{ user: AdminSessionInfo }>('/api/admin/auth/me', {
        headers: authHeader,
      }),
    changePassword: (current_password: string, new_password: string) =>
      requestJson<{ ok: boolean }>('/api/admin/auth/change-password', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ current_password, new_password }),
      }),
    listUsers: () =>
      requestJson<{ users: AdminUserRecord[] }>('/api/admin/users', {
        headers: authHeader,
      }),
    createUser: (payload: {
      username: string;
      full_name: string;
      role: AdminRole;
      password: string;
      permissions?: string[];
    }) =>
      requestJson<{ id: number }>('/api/admin/users', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    updateUser: (
      id: number,
      payload: {
        full_name?: string;
        role?: AdminRole;
        is_active?: boolean;
        password?: string;
        permissions?: string[];
      },
    ) =>
      requestJson<{ ok: boolean }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    overview: (year: number) =>
      requestJson<AdminStats>(`/api/admin/overview?year=${year}`, { headers: authHeader }),
    createAdminBooking: (payload: { villa_id: number; package_id: number; full_name: string; national_id: string; personnel_code: string; mobile: string; province: string; department: string; guests_count: number; companion_names: string; companion_national_ids: string; notes: string }) =>
      requestJson<{ booking: BookingPublicReceipt }>('/api/admin/bookings', { method: 'POST', headers: authHeader, body: JSON.stringify(payload) }),
    listBookings: (params: {
      year?: number;
      status?: string;
      villaId?: number;
      province?: string;
      search?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params.year) qs.set('year', String(params.year));
      if (params.status) qs.set('status', params.status);
      if (params.villaId) qs.set('villaId', String(params.villaId));
      if (params.province && params.province !== 'all') qs.set('province', params.province);
      if (params.search) qs.set('search', params.search);
      return requestJson<{ bookings: AdminBookingRecord[] }>(
        `/api/admin/bookings?${qs.toString()}`,
        { headers: authHeader },
      );
    },
    listStayPackages: (year: number) => requestJson<{ packages: StayPackageRecord[] }>(`/api/admin/stay-packages?year=${year}`, { headers: authHeader }),
    createStayPackage: (payload: { title: string; checkin_jalali: string; checkout_jalali: string }) => requestJson<{ id: number }>('/api/admin/stay-packages', { method: 'POST', headers: authHeader, body: JSON.stringify(payload) }),
    generateStayPackages: (payload: { title_prefix: string; start_jalali: string; nights: number; count: number }) => requestJson<{ created_count: number; packages: StayPackageRecord[] }>('/api/admin/stay-packages/generate', { method: 'POST', headers: authHeader, body: JSON.stringify(payload) }),
    setStayPackageStatus: (id: number, status: 'open' | 'closed') => requestJson<{ ok: boolean }>(`/api/admin/stay-packages/${id}/status`, { method: 'PATCH', headers: authHeader, body: JSON.stringify({ status }) }),
    updateStayPackage: (id: number, payload: { title: string; checkin_jalali: string; checkout_jalali: string }) => requestJson<{ ok: boolean }>(`/api/admin/stay-packages/${id}`, { method: 'PUT', headers: authHeader, body: JSON.stringify(payload) }),
    deleteStayPackage: (id: number) => requestJson<{ ok: boolean }>(`/api/admin/stay-packages/${id}`, { method: 'DELETE', headers: authHeader }),
    listDateLotteries: (year: number) =>
      requestJson<{
        dates: Array<{
          checkin_iso: string;
          checkin_jalali: string;
          checkout_jalali: string;
          package_title: string;
          applicant_count: number;
          applicants: Array<{
            id: number;
            tracking_code: string;
            full_name: string;
            personnel_code: string;
            province: string;
            department: string;
            guests_count: number;
            companion_names: string;
            companion_national_ids: string;
            notes: string;
            villa_name: string;
          }>;
        }>;
      }>(`/api/admin/lotteries?year=${year}`, { headers: authHeader }),
    approveSingleApplicant: (checkinIso: string) =>
      requestJson<{ ok: boolean; applicant_count: number; winner: { id: number; tracking_code: string; full_name: string; villa_id: number } }>(`/api/admin/lotteries/${encodeURIComponent(checkinIso)}/approve-single`, { method: 'POST', headers: authHeader }),
    drawDateLottery: (checkinIso: string) =>
      requestJson<{ ok: boolean; applicant_count: number; winner: { id: number; tracking_code: string; full_name: string; villa_id: number } }>(`/api/admin/lotteries/${encodeURIComponent(checkinIso)}/draw`, { method: 'POST', headers: authHeader }),
    selectDateLotteryWinner: (checkinIso: string, winnerId: number) =>
      requestJson<{ ok: boolean; applicant_count: number; winner: { id: number; tracking_code: string; full_name: string; villa_id: number } }>(
        `/api/admin/lotteries/${encodeURIComponent(checkinIso)}/select`,
        { method: 'POST', headers: authHeader, body: JSON.stringify({ winner_id: winnerId }) },
      ),
    updateBookingStatus: (id: number, status: BookingStatus, cancel_reason?: string) =>
      requestJson<{ ok: boolean }>(`/api/admin/bookings/${id}/status`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ status, cancel_reason }),
      }),
    deleteBooking: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/admin/bookings/${id}`, {
        method: 'DELETE',
        headers: authHeader,
      }),
    rescheduleBooking: (
      id: number,
      payload: {
        villa_id: number;
        checkin_jalali: string;
        nights: number;
        full_name: string;
        province: string;
        department: string;
        guests_count: number;
        notes: string;
      },
    ) =>
      requestJson<{ ok: boolean }>(`/api/admin/bookings/${id}`, {
        method: 'PUT',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    getSettings: () =>
      requestJson<{ settings: SystemSettings }>('/api/admin/settings', {
        headers: authHeader,
      }),
    updateSettings: (settings: Partial<SystemSettings>) =>
      requestJson<{ settings: SystemSettings }>('/api/admin/settings', {
        method: 'PUT',
        headers: authHeader,
        body: JSON.stringify(settings),
      }),
    listBlackouts: () =>
      requestJson<{ blackouts: Array<BlackoutRange & { villa_name?: string }> }>(
        '/api/admin/blackouts',
        { headers: authHeader },
      ),
    createBlackout: (payload: {
      villa_id: number | null;
      start_jalali: string;
      end_jalali: string;
      reason: string;
    }) =>
      requestJson<{ id: number }>('/api/admin/blackouts', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    deleteBlackout: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/admin/blackouts/${id}`, {
        method: 'DELETE',
        headers: authHeader,
      }),
    listEmployees: (search = '') =>
      requestJson<{ employees: EmployeeRecord[] }>(
        `/api/admin/employees?search=${encodeURIComponent(search)}`,
        { headers: authHeader },
      ),
    createEmployee: (payload: {
      national_id: string;
      personnel_code: string;
      full_name: string;
      mobile: string;
      province: string;
      department: string;
      extra_quota: number;
      is_blocked: boolean;
      block_reason: string;
    }) =>
      requestJson<{ id: number }>('/api/admin/employees', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    bulkImportEmployees: (payload: {
      rows: BulkEmployeeRowInput[];
      mode: 'insert_only' | 'upsert';
      auto_pad_national_id: boolean;
    }) =>
      requestJson<BulkImportResult>('/api/admin/employees/bulk', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    updateEmployee: (
      id: number,
      payload: { is_blocked?: boolean; block_reason?: string; extra_quota?: number },
    ) =>
      requestJson<{ ok: boolean }>(`/api/admin/employees/${id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    deleteEmployee: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/admin/employees/${id}`, {
        method: 'DELETE',
        headers: authHeader,
      }),
    listVillas: () =>
      requestJson<{ villas: Villa[] }>('/api/admin/villas', { headers: authHeader }),
    createVilla: (payload: {
      name: string;
      subtitle: string;
      address: string;
      distance_to_haram: string;
      location_url?: string;
      latitude?: number | null;
      longitude?: number | null;
      capacity: number;
      bedrooms: number;
      area_sqm: number;
      amenities: string[];
      image_url?: string;
      gallery?: string[];
      video_url?: string;
    }) =>
      requestJson<{ id: number }>('/api/admin/villas', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    updateVilla: (
      id: number,
      payload: Partial<{
        name: string;
        subtitle: string;
        address: string;
        distance_to_haram: string;
        location_url?: string;
        latitude?: number | null;
        longitude?: number | null;
        capacity: number;
        bedrooms: number;
        area_sqm: number;
        amenities: string[];
        image_url: string;
        gallery: string[];
        video_url: string;
        is_active: boolean;
      }>,
    ) =>
      requestJson<{ ok: boolean }>(`/api/admin/villas/${id}`, {
        method: 'PUT',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    uploadVideo: async (file: File): Promise<{ url: string }> => {
      const res = await fetch(appPath('/api/admin/upload-video'), { method: 'POST', headers: { ...authHeader, 'Content-Type': file.type }, body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'خطا در بارگذاری ویدئو');
      return data as { url: string };
    },
    uploadImage: async (file: File, scope: 'content' | 'villa' = 'content'): Promise<{ url: string }> => {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('خطا در خواندن فایل تصویر'));
        reader.readAsDataURL(file);
      });
      return requestJson<{ url: string }>('/api/admin/upload-image', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ dataBase64, scope }),
      });
    },
    listExceptions: (year?: number) =>
      requestJson<{ exceptions: QuotaExceptionRecord[] }>(
        year ? `/api/admin/exceptions?year=${year}` : '/api/admin/exceptions',
        { headers: authHeader },
      ),
    createException: (payload: {
      national_id: string;
      personnel_code?: string;
      full_name?: string;
      jalali_year: number;
      exception_type: ExceptionType;
      delta_quota?: number;
      reason: string;
    }) =>
      requestJson<{ id: number }>('/api/admin/exceptions', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify(payload),
      }),
    revokeException: (id: number, reason: string) =>
      requestJson<{ ok: boolean }>(`/api/admin/exceptions/${id}/revoke`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ reason }),
      }),
    listAuditLogs: () =>
      requestJson<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs', {
        headers: authHeader,
      }),
    downloadFullJson: () =>
      downloadBinary('/api/admin/export/full-json', authHeader, 'accommodation-platform-backup.json'),
    downloadProjectZip: () =>
      downloadBinary('/api/admin/export/project-zip', authHeader, 'accommodation-platform-FULL-SOURCE.zip'),
    restoreBackupJson: (backup: unknown) =>
      requestJson<{
        ok: boolean;
        restored: { villas: number; bookings: number; employees: number; blackouts: number };
      }>('/api/admin/import/restore-json', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ backup }),
      }),
  };
}
