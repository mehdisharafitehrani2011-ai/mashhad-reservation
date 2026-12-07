import ExcelJS from 'exceljs';
import { BOOKING_STATUS_META } from '../shared/bookingRules.ts';
import { formatJalaliReadable } from '../shared/jalali.ts';
import {
  isValidIranianMobile,
  isValidIranianNationalId,
  normalizeDigits,
  normalizeMobile,
  normalizeNationalId,
  normalizePersonnelCode,
} from '../shared/validation.ts';
import type {
  AdminBookingRecord,
  AdminStats,
  AuditLogEntry,
  BlackoutRange,
  BulkEmployeeRowInput,
  EmployeeRecord,
  QuotaExceptionRecord,
  Villa,
} from '../shared/types.ts';

function safeExcelCell(val: unknown): string {
  const s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function triggerBlobDownload(buffer: ArrayBuffer | Uint8Array, filename: string, mime: string) {
  const blob = new Blob([buffer as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 26;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0E6B74' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FF0A5259' } },
    };
  });
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
  }
  return String(val).trim();
}

export async function downloadEmployeeTemplateXlsx(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('نمونه_فهرست_همکاران', {
    views: [{ rightToLeft: true }],
  });

  ws.columns = [
    { header: 'کد ملی', key: 'national_id', width: 16, style: { numFmt: '@' } },
    { header: 'کد پرسنلی', key: 'personnel_code', width: 16, style: { numFmt: '@' } },
    { header: 'نام و نام خانوادگی', key: 'full_name', width: 26 },
    { header: 'شماره همراه', key: 'mobile', width: 16, style: { numFmt: '@' } },
    { header: 'استان', key: 'province', width: 18 },
    { header: 'واحد سازمانی', key: 'department', width: 22 },
    { header: 'سهمیه اضافه', key: 'extra_quota', width: 14 },
    { header: 'مسدود (بله/خیر)', key: 'is_blocked', width: 16 },
    { header: 'علت مسدودی', key: 'block_reason', width: 24 },
  ];

  styleHeaderRow(ws.getRow(1));

  ws.addRow({
    national_id: '0499370899',
    personnel_code: 'EMP-1001',
    full_name: 'محمدرضا رضایی',
    mobile: '09123456789',
    province: 'تهران',
    department: 'معاونت فناوری اطلاعات',
    extra_quota: 0,
    is_blocked: 'خیر',
    block_reason: '',
  });
  ws.addRow({
    national_id: '0084561291',
    personnel_code: 'EMP-1002',
    full_name: 'زهرا کریمی مشهدی',
    mobile: '09151234567',
    province: 'خراسان رضوی',
    department: 'امور مالی و اداری',
    extra_quota: 0,
    is_blocked: 'خیر',
    block_reason: '',
  });

  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    buffer,
    'mashhad-employees-template.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

function normalizeHeaderName(raw: string): string {
  return normalizeDigits(raw)
    .toLowerCase()
    .replace(/[\s_\-()]+/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
}

function mapHeaderToField(header: string): keyof BulkEmployeeRowInput | null {
  const h = normalizeHeaderName(header);
  if (h.includes('کدملی') || h === 'nationalid' || h === 'nid' || h === 'mellicode') {
    return 'national_id';
  }
  if (h.includes('کدپرسنلی') || h.includes('شمارهپرسنلی') || h === 'personnelcode' || h === 'empcode') {
    return 'personnel_code';
  }
  if (h.includes('نام') || h === 'fullname' || h === 'name') {
    return 'full_name';
  }
  if (h.includes('همراه') || h.includes('موبایل') || h.includes('تلفن') || h === 'mobile' || h === 'phone') {
    return 'mobile';
  }
  if (h.includes('استان') || h === 'province') {
    return 'province';
  }
  if (h.includes('واحد') || h.includes('اداره') || h.includes('بخش') || h === 'department') {
    return 'department';
  }
  if (h.includes('سهمیه') || h === 'extraquota') {
    return 'extra_quota';
  }
  if (h.includes('مسدود') && !h.includes('علت') && !h.includes('دلیل')) {
    return 'is_blocked';
  }
  if (h.includes('علت') || h.includes('دلیل') || h === 'blockreason') {
    return 'block_reason';
  }
  return null;
}

function parseCsvLines(text: string): string[][] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  return lines.map((line) => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  });
}

export async function parseEmployeesExcelFile(
  file: File,
  autoPadNationalId: boolean,
): Promise<BulkEmployeeRowInput[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  let rawMatrix: string[][] = [];

  if (ext === 'csv') {
    const text = await file.text();
    rawMatrix = parseCsvLines(text);
  } else {
    const wb = new ExcelJS.Workbook();
    const arrayBuffer = await file.arrayBuffer();
    await wb.xlsx.load(arrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new Error('فایل اکسل فاقد کاربرگ (Sheet) است.');
    }
    ws.eachRow({ includeEmpty: false }, (row) => {
      const rowValues: string[] = [];
      const colCount = Math.max(row.cellCount, 9);
      for (let c = 1; c <= colCount; c += 1) {
        rowValues.push(cellToString(row.getCell(c).value));
      }
      if (rowValues.some((v) => v !== '')) {
        rawMatrix.push(rowValues);
      }
    });
  }

  if (rawMatrix.length < 2) {
    throw new Error('فایل انتخاب‌شده باید شامل ردیف سرستون و حداقل یک ردیف اطلاعات باشد.');
  }

  const headerRow = rawMatrix[0];
  const columnMap = new Map<number, keyof BulkEmployeeRowInput>();
  headerRow.forEach((h, idx) => {
    const field = mapHeaderToField(h);
    if (field) columnMap.set(idx, field);
  });

  if (!Array.from(columnMap.values()).includes('national_id')) {
    // Fallback to standard column order if user omitted headers or used custom text
    columnMap.set(0, 'national_id');
    columnMap.set(1, 'personnel_code');
    columnMap.set(2, 'full_name');
    columnMap.set(3, 'mobile');
    columnMap.set(4, 'province');
    columnMap.set(5, 'department');
    columnMap.set(6, 'extra_quota');
    columnMap.set(7, 'is_blocked');
    columnMap.set(8, 'block_reason');
  }

  const parsedRows: BulkEmployeeRowInput[] = [];
  for (let r = 1; r < rawMatrix.length; r += 1) {
    const cells = rawMatrix[r];
    if (!cells || cells.every((c) => !c.trim())) continue;

    const record: Record<string, string> = {};
    columnMap.forEach((field, colIdx) => {
      record[field] = cells[colIdx] ?? '';
    });

    let nid = normalizeNationalId(record.national_id ?? '');
    if (autoPadNationalId && /^\d{8,9}$/.test(nid)) {
      nid = nid.padStart(10, '0');
    }

    const pcode = normalizePersonnelCode(record.personnel_code ?? '');
    const fullName = String(record.full_name ?? '').trim();
    const rawMobile = String(record.mobile ?? '').trim();
    const mobile = rawMobile ? normalizeMobile(rawMobile) : '';
    const province = String(record.province ?? '').trim();
    const department = String(record.department ?? '').trim();
    const extraQuotaNum = Number(normalizeDigits(record.extra_quota ?? '0') || 0);
    const extraQuota =
      Number.isInteger(extraQuotaNum) && extraQuotaNum >= 0 && extraQuotaNum <= 10
        ? extraQuotaNum
        : 0;

    const blockedRaw = normalizeDigits(record.is_blocked ?? '').toLowerCase();
    const isBlocked = ['1', 'true', 'yes', 'بله', 'آری', 'مسدود'].includes(blockedRaw);
    const blockReason = String(record.block_reason ?? '').trim();

    let clientError: string | undefined;
    if (!isValidIranianNationalId(nid)) {
      clientError = 'کد ملی نامعتبر';
    } else if (!pcode || !fullName) {
      clientError = 'کد پرسنلی یا نام ناقص';
    } else if (mobile && !isValidIranianMobile(mobile)) {
      clientError = 'شماره همراه نامعتبر';
    }

    parsedRows.push({
      rowNumber: r + 1,
      national_id: nid,
      personnel_code: pcode,
      full_name: fullName,
      mobile,
      province,
      department,
      extra_quota: extraQuota,
      is_blocked: isBlocked,
      block_reason: blockReason,
      clientValid: !clientError,
      clientError,
    });
  }

  return parsedRows;
}

function appendBookingsSheet(wb: ExcelJS.Workbook, sheetName: string, bookings: AdminBookingRecord[]) {
  const ws = wb.addWorksheet(sheetName, { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: 'کد رهگیری', key: 'tracking_code', width: 20 },
    { header: 'اقامتگاه', key: 'villa_name', width: 28 },
    { header: 'سال', key: 'jalali_year', width: 10 },
    { header: 'تاریخ ورود', key: 'checkin_jalali', width: 20 },
    { header: 'تاریخ خروج', key: 'checkout_jalali', width: 20 },
    { header: 'مدت (شب)', key: 'nights', width: 12 },
    { header: 'نام همکار', key: 'full_name', width: 24 },
    { header: 'کد ملی', key: 'national_id', width: 15, style: { numFmt: '@' } },
    { header: 'کد پرسنلی', key: 'personnel_code', width: 15, style: { numFmt: '@' } },
    { header: 'شماره همراه', key: 'mobile', width: 15, style: { numFmt: '@' } },
    { header: 'استان', key: 'province', width: 18 },
    { header: 'واحد', key: 'department', width: 20 },
    { header: 'تعداد نفرات', key: 'guests_count', width: 12 },
    { header: 'همراهان', key: 'companion_names', width: 26 },
    { header: 'وضعیت', key: 'status', width: 16 },
    { header: 'علت لغو / یادداشت', key: 'notes', width: 26 },
  ];
  styleHeaderRow(ws.getRow(1));

  bookings.forEach((b) => {
    ws.addRow({
      tracking_code: safeExcelCell(b.tracking_code),
      villa_name: safeExcelCell(b.villa_name),
      jalali_year: b.jalali_year,
      checkin_jalali: formatJalaliReadable(b.checkin_jalali, true),
      checkout_jalali: formatJalaliReadable(b.checkout_jalali, true),
      nights: b.nights,
      full_name: safeExcelCell(b.full_name),
      national_id: safeExcelCell(b.national_id),
      personnel_code: safeExcelCell(b.personnel_code),
      mobile: safeExcelCell(b.mobile),
      province: safeExcelCell(b.province),
      department: safeExcelCell(b.department),
      guests_count: b.guests_count,
      companion_names: safeExcelCell(b.companion_names),
      status: BOOKING_STATUS_META[b.status]?.label ?? b.status,
      notes: safeExcelCell(b.cancel_reason || b.notes || ''),
    });
  });
}

function appendEmployeesSheet(wb: ExcelJS.Workbook, sheetName: string, employees: EmployeeRecord[]) {
  const ws = wb.addWorksheet(sheetName, { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: 'کد ملی', key: 'national_id', width: 16, style: { numFmt: '@' } },
    { header: 'کد پرسنلی', key: 'personnel_code', width: 16, style: { numFmt: '@' } },
    { header: 'نام و نام خانوادگی', key: 'full_name', width: 26 },
    { header: 'شماره همراه', key: 'mobile', width: 16, style: { numFmt: '@' } },
    { header: 'استان', key: 'province', width: 18 },
    { header: 'واحد سازمانی', key: 'department', width: 22 },
    { header: 'سهمیه اضافه', key: 'extra_quota', width: 14 },
    { header: 'وضعیت', key: 'is_blocked', width: 14 },
    { header: 'علت مسدودی', key: 'block_reason', width: 24 },
  ];
  styleHeaderRow(ws.getRow(1));

  employees.forEach((e) => {
    ws.addRow({
      national_id: safeExcelCell(e.national_id),
      personnel_code: safeExcelCell(e.personnel_code),
      full_name: safeExcelCell(e.full_name),
      mobile: safeExcelCell(e.mobile),
      province: safeExcelCell(e.province),
      department: safeExcelCell(e.department),
      extra_quota: e.extra_quota,
      is_blocked: e.is_blocked ? 'مسدود' : 'مجاز',
      block_reason: safeExcelCell(e.block_reason),
    });
  });
}

export async function exportBookingsXlsx(
  bookings: AdminBookingRecord[],
  yearLabel: string | number,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  appendBookingsSheet(wb, 'رزروها', bookings);
  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    buffer,
    `mashhad-bookings-${yearLabel}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function exportEmployeesXlsx(employees: EmployeeRecord[]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  appendEmployeesSheet(wb, 'فهرست_همکاران', employees);
  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    buffer,
    'mashhad-employees-list.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function exportFullSystemWorkbookXlsx(params: {
  stats: AdminStats;
  bookings: AdminBookingRecord[];
  employees: EmployeeRecord[];
  blackouts: Array<BlackoutRange & { villa_name?: string }>;
  villas: Villa[];
  auditLogs: AuditLogEntry[];
  exceptions?: QuotaExceptionRecord[];
  year: number;
}): Promise<void> {
  const wb = new ExcelJS.Workbook();

  // Sheet 1: Summary & Stats
  const wsStats = wb.addWorksheet('خلاصه_آمار', { views: [{ rightToLeft: true }] });
  wsStats.columns = [
    { header: 'شاخص', key: 'metric', width: 32 },
    { header: 'مقدار', key: 'value', width: 22 },
  ];
  styleHeaderRow(wsStats.getRow(1));
  wsStats.addRow({ metric: 'سال شمسی گزارش', value: params.year });
  wsStats.addRow({ metric: 'کل رزروها', value: params.stats.total_bookings });
  wsStats.addRow({ metric: 'تایید شده / مقیم / تکمیل', value: params.stats.confirmed_bookings });
  wsStats.addRow({ metric: 'در انتظار تایید', value: params.stats.pending_bookings });
  wsStats.addRow({ metric: 'لغو شده', value: params.stats.cancelled_bookings });
  wsStats.addRow({ metric: 'رد شده', value: params.stats.rejected_bookings });
  wsStats.addRow({ metric: 'شب‌های اشغال‌شده', value: params.stats.occupied_nights_current_year });
  wsStats.addRow({ metric: 'ظرفیت شب باقی‌مانده', value: params.stats.remaining_capacity_nights });
  wsStats.addRow({ metric: 'ضریب اشغال سالانه (٪)', value: params.stats.occupancy_percent_current_year });
  wsStats.addRow({ metric: 'تلاش‌های مسدودشده امنیتی', value: params.stats.blocked_attempts_count });
  wsStats.addRow({ metric: '', value: '' });
  wsStats.addRow({ metric: 'پراکندگی ماهانه', value: 'تعداد رزرو / شب' });
  params.stats.by_month.forEach((m) => {
    wsStats.addRow({ metric: m.name, value: `${m.count} نوبت (${m.nights} شب)` });
  });

  // Sheet 2: All Bookings
  appendBookingsSheet(wb, 'رزروهای_ثبت_شده', params.bookings);

  // Sheet 3: Employees
  appendEmployeesSheet(wb, 'فهرست_همکاران', params.employees);

  // Sheet 4: Blackout dates
  const wsBlackout = wb.addWorksheet('تاریخ_های_مسدود', { views: [{ rightToLeft: true }] });
  wsBlackout.columns = [
    { header: 'اقامتگاه', key: 'villa', width: 26 },
    { header: 'شروع شمسی', key: 'start', width: 18 },
    { header: 'پایان شمسی', key: 'end', width: 18 },
    { header: 'علت', key: 'reason', width: 32 },
  ];
  styleHeaderRow(wsBlackout.getRow(1));
  params.blackouts.forEach((b) => {
    wsBlackout.addRow({
      villa: b.villa_name || 'همه اقامتگاه‌ها',
      start: b.start_jalali,
      end: b.end_jalali,
      reason: b.reason,
    });
  });

  // Sheet 5: Villas
  const wsVillas = wb.addWorksheet('اقامتگاه_ها', { views: [{ rightToLeft: true }] });
  wsVillas.columns = [
    { header: 'نام اقامتگاه', key: 'name', width: 28 },
    { header: 'فاصله تا حرم', key: 'distance', width: 22 },
    { header: 'ظرفیت', key: 'capacity', width: 12 },
    { header: 'خواب', key: 'bedrooms', width: 12 },
    { header: 'متراژ', key: 'area', width: 12 },
    { header: 'وضعیت', key: 'active', width: 12 },
    { header: 'نشانی', key: 'address', width: 40 },
  ];
  styleHeaderRow(wsVillas.getRow(1));
  params.villas.forEach((v) => {
    wsVillas.addRow({
      name: v.name,
      distance: v.distance_to_haram,
      capacity: v.capacity,
      bedrooms: v.bedrooms,
      area: v.area_sqm,
      active: v.is_active ? 'فعال' : 'غیرفعال',
      address: v.address,
    });
  });

  // Sheet 6: Security Audit Logs
  const wsAudit = wb.addWorksheet('گزارش_امنیت', { views: [{ rightToLeft: true }] });
  wsAudit.columns = [
    { header: 'رویداد', key: 'event', width: 28 },
    { header: 'مرجع', key: 'ref', width: 18 },
    { header: 'کد ملی', key: 'nid', width: 16 },
    { header: 'شرح واقعه', key: 'details', width: 44 },
    { header: 'زمان ثبت', key: 'time', width: 22 },
  ];
  styleHeaderRow(wsAudit.getRow(1));
  params.auditLogs.forEach((l) => {
    wsAudit.addRow({
      event: safeExcelCell(l.event_type),
      ref: safeExcelCell(l.actor_ref),
      nid: safeExcelCell(l.national_id_masked),
      details: safeExcelCell(l.details),
      time: l.created_at,
    });
  });

  // Sheet 7: Quota Exceptions (if provided)
  if (params.exceptions && params.exceptions.length > 0) {
    const wsEx = wb.addWorksheet('استثناهای_سهمیه', { views: [{ rightToLeft: true }] });
    wsEx.columns = [
      { header: 'کد ملی', key: 'nid', width: 16, style: { numFmt: '@' } },
      { header: 'نام همکار', key: 'name', width: 24 },
      { header: 'سال شمسی', key: 'year', width: 12 },
      { header: 'نوع استثنا', key: 'type', width: 18 },
      { header: 'سهمیه اضافه', key: 'delta', width: 14 },
      { header: 'دلیل و مستندات', key: 'reason', width: 32 },
      { header: 'ثبت‌کننده', key: 'granted_by', width: 20 },
      { header: 'وضعیت', key: 'active', width: 14 },
    ];
    styleHeaderRow(wsEx.getRow(1));
    params.exceptions.forEach((ex) => {
      wsEx.addRow({
        nid: safeExcelCell(ex.national_id),
        name: safeExcelCell(ex.full_name || '—'),
        year: ex.jalali_year,
        type:
          ex.exception_type === 'extra_quota'
            ? 'افزایش سهمیه'
            : ex.exception_type === 'unblock'
              ? 'رفع موقت مسدودی'
              : 'عبور از فهرست سفید',
        delta: ex.delta_quota,
        reason: safeExcelCell(ex.reason),
        granted_by: safeExcelCell(ex.granted_by),
        active: ex.is_active ? 'فعال' : 'لغو شده',
      });
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    buffer,
    `mashhad-full-report-${params.year}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}
