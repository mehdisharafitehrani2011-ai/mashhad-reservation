import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  addDaysIso,
  formatJalaliString,
  isoToJalali,
  jalaliToIso,
} from '../src/shared/jalali.ts';
import { isValidIranianNationalId } from '../src/shared/validation.ts';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve ephemeral port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function makeValidNationalId(seed: number): string {
  const base = String(100000000 + (seed % 800000000)).padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(base[i]) * (10 - i);
  }
  const rem = sum % 11;
  const check = rem < 2 ? rem : 11 - rem;
  const candidate = `${base}${check}`;
  if (!isValidIranianNationalId(candidate)) {
    throw new Error(`Generated invalid national id: ${candidate}`);
  }
  return candidate;
}

const ADMIN_PASSCODE = 'TestAdminPass#1405';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mashhad-e2e-test-'));
const tempDbPath = path.join(tempRoot, 'e2e.db');
const tempDataDir = path.join(tempRoot, 'data');

let baseUrl = '';
let serverProc: ChildProcess | null = null;
let serverLogs = '';
let adminToken = '';
let todayIso = '';
let todayJy = 1405;

async function waitForServerReady(timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/bootstrap`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Test server failed to start within ${timeoutMs}ms.\nLogs:\n${serverLogs}`);
}

async function waitForProcessExit(proc: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.signalCode !== null) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.removeListener('close', onClose);
      resolve(false);
    }, timeoutMs);
    const onClose = () => {
      clearTimeout(timer);
      resolve(true);
    };
    proc.once('close', onClose);
  });
}

const testPackagePromises = new Map<string, Promise<number>>();

async function ensureTestPackage(checkinJalali: string, nights: number): Promise<number> {
  const key = `${checkinJalali}|${nights}`;
  const existing = testPackagePromises.get(key);
  if (existing) return existing;
  const creation = (async () => {
    const start = jalaliToIso(
      Number(checkinJalali.slice(0, 4)),
      Number(checkinJalali.slice(5, 7)),
      Number(checkinJalali.slice(8, 10)),
    );
    const checkout = isoToJalali(addDaysIso(start, nights));
    const checkoutJalali = formatJalaliString(checkout.jy, checkout.jm, checkout.jd);
    const result = await apiJson('/api/admin/stay-packages', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ title: `E2E ${key}`, checkin_jalali: checkinJalali, checkout_jalali: checkoutJalali }),
    });
    if (result.status !== 201) throw new Error(`Could not create E2E stay package ${key}: ${JSON.stringify(result.data)}`);
    return Number(result.data.id);
  })();
  testPackagePromises.set(key, creation);
  return creation;
}

async function apiJson<T = any>(
  route: string,
  options: RequestInit & { fakeIp?: string; token?: string } = {},
): Promise<{ status: number; data: T }> {
  let requestOptions = options;
  if (route === '/api/bookings' && typeof options.body === 'string') {
    const payload = JSON.parse(options.body) as Record<string, any>;
    if (!payload.package_id) {
      payload.package_id = await ensureTestPackage(String(payload.checkin_jalali), Number(payload.nights));
      requestOptions = { ...options, body: JSON.stringify(payload) };
    }
  }
  const headers = new Headers(requestOptions.headers);
  if (!headers.has('Content-Type') && requestOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (requestOptions.token) {
    headers.set('Authorization', `Bearer ${requestOptions.token}`);
  }
  if (requestOptions.fakeIp) {
    headers.set('X-Forwarded-For', requestOptions.fakeIp);
  }
  const res = await fetch(`${baseUrl}${route}`, { ...requestOptions, headers });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('End-to-End Reservation, Quota, Cancellation, RBAC, & Concurrency Suite', () => {
  before(async () => {
    const testPort = await getFreePort();
    baseUrl = `http://127.0.0.1:${testPort}`;
    // Invoke tsx through the current Node executable instead of node_modules/.bin.
    // On Windows, npm creates tsx.cmd/tsx.ps1 shims but not a directly spawnable
    // node_modules/.bin/tsx executable, which caused the E2E server to never start.
    const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    serverProc = spawn(process.execPath, [tsxCli, 'server.ts'], {
      cwd: process.cwd(),
      detached: true,
      env: {
        ...process.env,
        PORT: String(testPort),
        DATA_DIR: tempDataDir,
        DB_PATH: tempDbPath,
        ADMIN_PASSCODE,
        SESSION_SECRET: 'e2e-session-secret-key-for-automated-tests-987654',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProc.stdout?.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });
    serverProc.stderr?.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });

    await waitForServerReady();

    const boot = await apiJson('/api/bootstrap');
    assert.equal(boot.status, 200);
    todayIso = boot.data.today.iso;
    todayJy = boot.data.today.jy;

    const login = await apiJson('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: ADMIN_PASSCODE }),
    });
    assert.equal(login.status, 200);
    adminToken = login.data.token;

    // Expand booking horizon to 800 days so Nowruz cross-year tests always fit cleanly
    const settingsRes = await apiJson('/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: JSON.stringify({ booking_horizon_days: 800, min_advance_days: 1 }),
    });
    assert.equal(settingsRes.status, 200);
  });

  after(async () => {
    if (serverProc && serverProc.pid) {
      const proc = serverProc;
      // The enclosing guard guarantees a live numeric PID; assert it for TypeScript.
      const pid = proc.pid!;

      if (process.platform === 'win32') {
        // Negative process-group PIDs are not supported by Windows.
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore if already exited
        }
        const exited = await waitForProcessExit(proc, 5000);
        if (!exited) {
          spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
          await waitForProcessExit(proc, 3000);
        }
      } else {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          // ignore if already exited
        }
        const exited = await waitForProcessExit(proc, 5000);
        if (!exited) {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            // ignore if already exited
          }
          await waitForProcessExit(proc, 3000);
        }
      }

      proc.stdout?.destroy();
      proc.stderr?.destroy();
    }

    // Retry transient Windows file-lock errors after the child server has exited.
    fs.rmSync(tempRoot, {
      recursive: true,
      force: true,
      maxRetries: process.platform === 'win32' ? 5 : 0,
      retryDelay: 200,
    });
  });

  it('manages fixed stay packages, prevents overlap, and exposes only open packages', async () => {
    const year = todayJy + 1;
    const created = await apiJson('/api/admin/stay-packages', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ title: 'نوبت آزمایشی مدیریت', checkin_jalali: `${year}-02-01`, checkout_jalali: `${year}-02-04` }),
    });
    assert.equal(created.status, 201);
    const packageId = created.data.id;

    const overlapping = await apiJson('/api/admin/stay-packages', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ title: 'بسته هم‌پوشان', checkin_jalali: `${year}-02-03`, checkout_jalali: `${year}-02-06` }),
    });
    assert.equal(overlapping.status, 409);

    const closed = await apiJson(`/api/admin/stay-packages/${packageId}/status`, {
      method: 'PATCH', token: adminToken, body: JSON.stringify({ status: 'closed' }),
    });
    assert.equal(closed.status, 200);
    const hidden = await apiJson(`/api/stay-packages?year=${year}`);
    assert.equal(hidden.data.packages.some((item: any) => item.id === packageId), false);

    const reopened = await apiJson(`/api/admin/stay-packages/${packageId}/status`, {
      method: 'PATCH', token: adminToken, body: JSON.stringify({ status: 'open' }),
    });
    assert.equal(reopened.status, 200);
    const visible = await apiJson(`/api/stay-packages?year=${year}`);
    assert.equal(visible.data.packages.some((item: any) => item.id === packageId), true);

    const deleted = await apiJson(`/api/admin/stay-packages/${packageId}`, {
      method: 'DELETE', token: adminToken,
    });
    assert.equal(deleted.status, 200);
  });

  it('generates consecutive gap-free stay packages atomically', async () => {
    const year = todayJy + 1;
    const generated = await apiJson('/api/admin/stay-packages/generate', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ title_prefix: 'برنامه پیوسته آزمایشی', start_jalali: `${year}-03-01`, nights: 3, count: 4 }),
    });
    assert.equal(generated.status, 201);
    assert.equal(generated.data.created_count, 4);
    assert.equal(generated.data.packages.length, 4);
    for (let index = 0; index < generated.data.packages.length; index += 1) {
      const current = generated.data.packages[index];
      assert.equal(current.nights, 3);
      if (index > 0) {
        assert.equal(generated.data.packages[index - 1].checkout_jalali, current.checkin_jalali);
      }
    }
    for (const item of generated.data.packages) {
      const deleted = await apiJson(`/api/admin/stay-packages/${item.id}`, { method: 'DELETE', token: adminToken });
      assert.equal(deleted.status, 200);
    }
  });

  it('enforces single annual quota across national ID, personnel code, mobile, and supports idempotency + self-cancel release', async () => {
    const checkinIso = addDaysIso(todayIso, 20);
    const checkinJ = isoToJalali(checkinIso);
    const checkinJalali = formatJalaliString(checkinJ.jy, checkinJ.jm, checkinJ.jd);

    const nid1 = makeValidNationalId(101);
    const nid2 = makeValidNationalId(102);
    const nid3 = makeValidNationalId(103);

    // 1. Create primary booking with idempotency key
    const createRes = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.1.1',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: checkinJalali,
        nights: 3,
        full_name: 'علی رضایی',
        national_id: nid1,
        personnel_code: 'EMP-501',
        mobile: '09120000501',
        province: 'تهران',
        guests_count: 3,
        idempotency_key: 'idem_booking_key_0001',
      }),
    });
    assert.equal(createRes.status, 201);
    const trackingCode = createRes.data.booking.tracking_code;

    // An idempotency key cannot be replayed by a different national ID.
    const foreignIdempotencyReplay = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.1.19',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: checkinJalali,
        nights: 3,
        full_name: 'کاربر دیگر',
        national_id: nid2,
        personnel_code: 'EMP-502',
        mobile: '09120000502',
        province: 'تهران',
        guests_count: 2,
        idempotency_key: 'idem_booking_key_0001',
      }),
    });
    assert.equal(foreignIdempotencyReplay.status, 409);

    // Public receipt lookup must require the registered mobile as a second factor.
    const lookupWithoutMobile = await apiJson('/api/bookings/lookup', {
      method: 'POST',
      fakeIp: '10.10.1.20',
      body: JSON.stringify({ national_id: nid1, tracking_code: trackingCode }),
    });
    assert.equal(lookupWithoutMobile.status, 400);

    const lookupWrongMobile = await apiJson('/api/bookings/lookup', {
      method: 'POST',
      fakeIp: '10.10.1.21',
      body: JSON.stringify({ national_id: nid1, tracking_code: trackingCode, mobile: '09120000999' }),
    });
    assert.equal(lookupWrongMobile.status, 404);

    const lookupCorrectMobile = await apiJson('/api/bookings/lookup', {
      method: 'POST',
      fakeIp: '10.10.1.22',
      body: JSON.stringify({ national_id: nid1, tracking_code: trackingCode, mobile: '09120000501' }),
    });
    assert.equal(lookupCorrectMobile.status, 200);

    assert.equal(createRes.data.booking.jalali_year, checkinJ.jy);
    assert.equal(createRes.data.booking.status, 'lottery_pending');

    // A single applicant is never auto-approved; manager approval is explicit.
    const singleDrawRejected = await apiJson(`/api/admin/lotteries/${checkinIso}/draw`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(singleDrawRejected.status, 409);
    const singleDraw = await apiJson(`/api/admin/lotteries/${checkinIso}/approve-single`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(singleDraw.status, 200);
    assert.equal(singleDraw.data.applicant_count, 1);
    assert.equal(singleDraw.data.winner.tracking_code, trackingCode);

    // 2. Retry with identical idempotency key returns 200 without duplicating booking
    const retryRes = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.1.1',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: checkinJalali,
        nights: 3,
        full_name: 'علی رضایی',
        national_id: nid1,
        personnel_code: 'EMP-501',
        mobile: '09120000501',
        province: 'تهران',
        guests_count: 3,
        idempotency_key: 'idem_booking_key_0001',
      }),
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.idempotent, true);
    assert.equal(retryRes.data.booking.tracking_code, trackingCode);

    // 3. Different dates in same Jalali year: blocked by duplicate National ID, Personnel Code, and Mobile
    const otherCheckinJ = isoToJalali(addDaysIso(checkinIso, 12));
    const otherCheckin = formatJalaliString(otherCheckinJ.jy, otherCheckinJ.jm, otherCheckinJ.jd);
    // Ensure same Jalali year check
    if (otherCheckinJ.jy === checkinJ.jy) {
      const dupNid = await apiJson('/api/bookings', {
        method: 'POST',
        fakeIp: '10.10.1.2',
        body: JSON.stringify({
          villa_id: 1,
          checkin_jalali: otherCheckin,
          nights: 3,
          full_name: 'علی رضایی',
          national_id: nid1,
          personnel_code: 'EMP-999',
          mobile: '09120000999',
          province: 'تهران',
          guests_count: 2,
        }),
      });
      assert.equal(dupNid.status, 409);

      const dupPcode = await apiJson('/api/bookings', {
        method: 'POST',
        fakeIp: '10.10.1.3',
        body: JSON.stringify({
          villa_id: 1,
          checkin_jalali: otherCheckin,
          nights: 3,
          full_name: 'همکار دوم',
          national_id: nid2,
          personnel_code: 'EMP-501',
          mobile: '09120000502',
          province: 'تهران',
          guests_count: 2,
        }),
      });
      assert.equal(dupPcode.status, 409);

      const dupMobile = await apiJson('/api/bookings', {
        method: 'POST',
        fakeIp: '10.10.1.4',
        body: JSON.stringify({
          villa_id: 1,
          checkin_jalali: otherCheckin,
          nights: 3,
          full_name: 'همکار سوم',
          national_id: nid3,
          personnel_code: 'EMP-503',
          mobile: '09120000501',
          province: 'تهران',
          guests_count: 2,
        }),
      });
      assert.equal(dupMobile.status, 409);
    }

    // 4. Self-cancel frees quota AND date slot
    const cancelRes = await apiJson('/api/bookings/self-cancel', {
      method: 'POST',
      fakeIp: '10.10.1.5',
      body: JSON.stringify({
        national_id: nid1,
        tracking_code: trackingCode,
        mobile: '09120000501',
        reason: 'تغییر برنامه سفر',
      }),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.ok, true);

    // A package finalized by a winner stays closed until the manager explicitly reopens it.
    const rebookPackageId = await ensureTestPackage(checkinJalali, 3);
    const reopenAfterCancellation = await apiJson(`/api/admin/stay-packages/${rebookPackageId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: JSON.stringify({ status: 'open' }),
    });
    assert.equal(reopenAfterCancellation.status, 200);

    // 5. Same colleague can now re-book on the exact same previously occupied dates
    const rebookRes = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.1.6',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: checkinJalali,
        nights: 3,
        full_name: 'علی رضایی',
        national_id: nid1,
        personnel_code: 'EMP-501',
        mobile: '09120000501',
        province: 'تهران',
        guests_count: 3,
      }),
    });
    assert.equal(rebookRes.status, 201);
    assert.notEqual(rebookRes.data.booking.tracking_code, trackingCode);

    // Cleanup via admin reject so dates are free for next tests
    const listRes = await apiJson(`/api/admin/bookings?search=${rebookRes.data.booking.tracking_code}`, {
      token: adminToken,
    });
    const bookingId = listRes.data.bookings[0].id;
    const manualSelection = await apiJson(`/api/admin/lotteries/${checkinIso}/select`, {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ winner_id: bookingId }),
    });
    assert.equal(manualSelection.status, 409, 'single applicants must be explicitly approved or rejected, not manually selected');

    const rejectRes = await apiJson(`/api/admin/bookings/${bookingId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: JSON.stringify({ status: 'rejected', cancel_reason: 'پاک‌سازی تست' }),
    });
    assert.equal(rejectRes.status, 200);
  });

  it('binds Nowruz-spanning stays strictly to check-in Jalali year', async () => {
    // Find upcoming Esfand 29 after todayIso
    let candidateYear = todayJy;
    while (jalaliToIso(candidateYear, 12, 29) <= addDaysIso(todayIso, 2)) {
      candidateYear += 1;
    }
    const crossCheckin = `${candidateYear}-12-29`;
    const nid = makeValidNationalId(205);

    const bookRes = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.2.1',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: crossCheckin,
        nights: 3,
        full_name: 'زهرا محمدی',
        national_id: nid,
        personnel_code: 'EMP-601',
        mobile: '09130000601',
        province: 'اصفهان',
        guests_count: 4,
      }),
    });
    assert.equal(bookRes.status, 201);
    assert.equal(bookRes.data.booking.jalali_year, candidateYear);
    assert.equal(bookRes.data.booking.checkout_jalali.startsWith(`${candidateYear + 1}-01-`), true);

    // Year of check-in is consumed
    const eligCurrent = await apiJson('/api/bookings/check-eligibility', {
      method: 'POST',
      fakeIp: '10.10.2.2',
      body: JSON.stringify({ national_id: nid, jalali_year: candidateYear }),
    });
    assert.equal(eligCurrent.data.eligible, false);

    // Following Jalali year remains completely free
    const eligNext = await apiJson('/api/bookings/check-eligibility', {
      method: 'POST',
      fakeIp: '10.10.2.3',
      body: JSON.stringify({ national_id: nid, jalali_year: candidateYear + 1 }),
    });
    assert.equal(eligNext.data.eligible, true);
    assert.equal(eligNext.data.used, 0);
  });

  it('enforces blackout dates and quota exceptions + revoke flow', async () => {
    const targetYear = todayJy + 1;
    const startJalali = `${targetYear}-03-01`;
    const endJalali = `${targetYear}-03-07`;

    const blackoutRes = await apiJson('/api/admin/blackouts', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        villa_id: 1,
        start_jalali: startJalali,
        end_jalali: endJalali,
        reason: 'تعمیرات فصلی',
      }),
    });
    assert.equal(blackoutRes.status, 201);

    const nid = makeValidNationalId(305);
    const blockedAttempt = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.3.1',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: startJalali,
        nights: 3,
        full_name: 'حسین کریمی',
        national_id: nid,
        personnel_code: 'EMP-701',
        mobile: '09140000701',
        province: 'فارس',
        guests_count: 2,
      }),
    });
    assert.equal(blockedAttempt.status, 409);

    // Delete blackout -> booking succeeds
    const delBlackout = await apiJson(`/api/admin/blackouts/${blackoutRes.data.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delBlackout.status, 200);

    const firstBooking = await apiJson('/api/bookings', {
      method: 'POST',
      fakeIp: '10.10.3.2',
      body: JSON.stringify({
        villa_id: 1,
        checkin_jalali: startJalali,
        nights: 3,
        full_name: 'حسین کریمی',
        national_id: nid,
        personnel_code: 'EMP-701',
        mobile: '09140000701',
        province: 'فارس',
        guests_count: 2,
      }),
    });
    assert.equal(firstBooking.status, 201);

    // Grant +1 extra_quota exception for targetYear
    const excRes = await apiJson('/api/admin/exceptions', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        national_id: nid,
        jalali_year: targetYear,
        exception_type: 'extra_quota',
        delta_quota: 1,
        reason: 'ماموریت ویژه اداری',
      }),
    });
    assert.equal(excRes.status, 201);

    const eligWithExc = await apiJson('/api/bookings/check-eligibility', {
      method: 'POST',
      fakeIp: '10.10.3.3',
      body: JSON.stringify({ national_id: nid, jalali_year: targetYear }),
    });
    assert.equal(eligWithExc.data.eligible, true);
    assert.equal(eligWithExc.data.allowed, 2);

    // Revoke exception -> eligibility immediately drops back to blocked (1 used / 1 allowed)
    const revRes = await apiJson(`/api/admin/exceptions/${excRes.data.id}/revoke`, {
      method: 'PATCH',
      token: adminToken,
      body: JSON.stringify({ reason: 'پایان ماموریت' }),
    });
    assert.equal(revRes.status, 200);

    const eligAfterRevoke = await apiJson('/api/bookings/check-eligibility', {
      method: 'POST',
      fakeIp: '10.10.3.4',
      body: JSON.stringify({ national_id: nid, jalali_year: targetYear }),
    });
    assert.equal(eligAfterRevoke.data.eligible, false);
    assert.equal(eligAfterRevoke.data.allowed, 1);
  });

  it('saves and returns the map location when an accommodation is edited', async () => {
    const listBefore = await apiJson('/api/admin/villas', { token: adminToken });
    assert.equal(listBefore.status, 200);
    const villa = listBefore.data.villas[0];
    assert.ok(villa);

    const mapUrl = 'https://maps.google.com/?q=35.6892,51.3890';
    const latitude = 36.2972;
    const longitude = 59.6067;
    const galleryWithGap = [villa.gallery[0] || villa.image_url, '', villa.gallery[2] || ''];
    const update = await apiJson(`/api/admin/villas/${villa.id}`, {
      method: 'PUT',
      token: adminToken,
      body: JSON.stringify({
        name: villa.name,
        subtitle: villa.subtitle,
        address: villa.address,
        distance_to_haram: villa.distance_to_haram,
        location_url: mapUrl,
        latitude,
        longitude,
        capacity: villa.capacity,
        bedrooms: villa.bedrooms,
        area_sqm: villa.area_sqm,
        amenities: villa.amenities,
        image_url: villa.image_url,
        gallery: galleryWithGap,
      }),
    });
    assert.equal(update.status, 200);

    const listAfter = await apiJson('/api/admin/villas', { token: adminToken });
    assert.equal(listAfter.status, 200);
    const savedVilla = listAfter.data.villas.find((item: any) => item.id === villa.id);
    assert.equal(savedVilla.location_url, mapUrl);
    assert.equal(savedVilla.latitude, latitude);
    assert.equal(savedVilla.longitude, longitude);
    assert.deepEqual(savedVilla.gallery, galleryWithGap);

    const invalidCoordinates = await apiJson(`/api/admin/villas/${villa.id}`, {
      method: 'PUT',
      token: adminToken,
      body: JSON.stringify({ latitude: 120, longitude }),
    });
    assert.equal(invalidCoordinates.status, 400);
  });

  it('persists the editable public news ticker and map section title', async () => {
    const current = await apiJson('/api/admin/settings', { token: adminToken });
    assert.equal(current.status, 200);

    const tickerText = 'اطلاعیه آزمایشی مدیریت محتوا';
    const mapTitle = 'موقعیت مکانی اقامتگاه (آزمایشی)';
    const save = await apiJson('/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: JSON.stringify({
        site_content: {
          ...current.data.settings.site_content,
          news_ticker_text: tickerText,
          villa_map_section_title: mapTitle,
        },
      }),
    });
    assert.equal(save.status, 200);
    assert.equal(save.data.settings.site_content.news_ticker_text, tickerText);
    assert.equal(save.data.settings.site_content.villa_map_section_title, mapTitle);

    const reload = await apiJson('/api/admin/settings', { token: adminToken });
    assert.equal(reload.status, 200);
    assert.equal(reload.data.settings.site_content.news_ticker_text, tickerText);
    assert.equal(reload.data.settings.site_content.villa_map_section_title, mapTitle);
  });

  it('enforces RBAC role boundaries across auditor, operator, and super_admin', async () => {
    const createAuditor = await apiJson('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        username: 'auditor_user',
        full_name: 'ناظر سیستم',
        role: 'auditor',
        password: 'AuditorPass#1405',
      }),
    });
    assert.equal(createAuditor.status, 201);

    const loginAuditor = await apiJson('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'auditor_user', password: 'AuditorPass#1405' }),
    });
    assert.equal(loginAuditor.status, 200);
    const auditorToken = loginAuditor.data.token;

    // Auditor can read overview
    const ov = await apiJson('/api/admin/overview', { token: auditorToken });
    assert.equal(ov.status, 200);

    // Auditor CANNOT mutate settings or create blackouts or manage users
    const deniedSettings = await apiJson('/api/admin/settings', {
      method: 'PUT',
      token: auditorToken,
      body: JSON.stringify({ allow_self_cancel: false }),
    });
    assert.equal(deniedSettings.status, 403);

    const deniedUsers = await apiJson('/api/admin/users', { token: auditorToken });
    assert.equal(deniedUsers.status, 403);

    // A delegated user may view bookings and manage users, but cannot export data or grant new privileges.
    const scopedCreate = await apiJson('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        username: 'scoped_manager',
        full_name: 'مدیر دسترسی محدود',
        role: 'operator',
        password: 'ScopedPass#1405',
        permissions: ['users.manage', 'bookings.view'],
      }),
    });
    assert.equal(scopedCreate.status, 201);

    const scopedLogin = await apiJson('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'scoped_manager', password: 'ScopedPass#1405' }),
    });
    assert.equal(scopedLogin.status, 200);
    const scopedToken = scopedLogin.data.token;

    const scopedBookings = await apiJson('/api/admin/bookings', { token: scopedToken });
    assert.equal(scopedBookings.status, 200);

    const deniedProjectExport = await apiJson('/api/admin/export/project-zip', { token: scopedToken });
    assert.equal(deniedProjectExport.status, 403);

    const deniedDataExport = await apiJson('/api/admin/export/full-json', { token: scopedToken });
    assert.equal(deniedDataExport.status, 403);

    const deniedSelfPrivilegeChange = await apiJson('/api/admin/users/' + scopedCreate.data.id, {
      method: 'PATCH',
      token: scopedToken,
      body: JSON.stringify({ permissions: ['users.manage', 'bookings.view', 'exports.project'] }),
    });
    assert.equal(deniedSelfPrivilegeChange.status, 400);

    const deniedPrivilegeDelegation = await apiJson('/api/admin/users', {
      method: 'POST',
      token: scopedToken,
      body: JSON.stringify({
        username: 'elevated_user',
        full_name: 'کاربر با دسترسی غیرمجاز',
        role: 'manager',
        password: 'ElevatedPass#1405',
        permissions: ['exports.project'],
      }),
    });
    assert.equal(deniedPrivilegeDelegation.status, 403);

    const deniedSuperAdminCreation = await apiJson('/api/admin/users', {
      method: 'POST',
      token: scopedToken,
      body: JSON.stringify({
        username: 'fake_superadmin',
        full_name: 'مدیر کل غیرمجاز',
        role: 'super_admin',
        password: 'FakeAdminPass#1405',
        permissions: ['users.manage'],
      }),
    });
    assert.equal(deniedSuperAdminCreation.status, 403);

    // Image upload authorization follows the target area: villa managers may upload
    // villa gallery images without gaining permission to upload site-wide content.
    const villaEditorCreate = await apiJson('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        username: 'villa_editor',
        full_name: 'مدیر تصاویر اقامتگاه',
        role: 'operator',
        password: 'VillaPass#1405',
        permissions: ['villas.update'],
      }),
    });
    assert.equal(villaEditorCreate.status, 201);
    const villaEditorLogin = await apiJson('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'villa_editor', password: 'VillaPass#1405' }),
    });
    assert.equal(villaEditorLogin.status, 200);
    const villaEditorToken = villaEditorLogin.data.token;

    const villaUploadPassesPermission = await apiJson('/api/admin/upload-image', {
      method: 'POST',
      token: villaEditorToken,
      body: JSON.stringify({ scope: 'villa', dataBase64: '' }),
    });
    assert.equal(villaUploadPassesPermission.status, 400);
    const villaEditorCannotUploadSiteContent = await apiJson('/api/admin/upload-image', {
      method: 'POST',
      token: villaEditorToken,
      body: JSON.stringify({ scope: 'content', dataBase64: '' }),
    });
    assert.equal(villaEditorCannotUploadSiteContent.status, 403);

    const scopedUserCannotUploadVillaImages = await apiJson('/api/admin/upload-image', {
      method: 'POST',
      token: scopedToken,
      body: JSON.stringify({ scope: 'villa', dataBase64: '' }),
    });
    assert.equal(scopedUserCannotUploadVillaImages.status, 403);
  });

  it('accepts same-date lottery applicants and atomically finalizes one winner', async () => {
    const targetYear = todayJy + 1;
    const targetJalali = `${targetYear}-04-05`;

    // Batch A: 10 distinct colleagues racing for the exact same dates in villa 1
    const racers = Array.from({ length: 10 }, (_, idx) => {
      const nid = makeValidNationalId(500 + idx);
      return apiJson('/api/bookings', {
        method: 'POST',
        fakeIp: `10.20.0.${idx + 1}`,
        body: JSON.stringify({
          villa_id: 1,
          checkin_jalali: targetJalali,
          nights: 3,
          full_name: `همکار همزمان ${idx + 1}`,
          national_id: nid,
          personnel_code: `RACE-${500 + idx}`,
          mobile: `091500005${String(idx).padStart(2, '0')}`,
          province: 'خراسان رضوی',
          guests_count: 2,
        }),
      });
    });

    const raceResults = await Promise.all(racers);
    const created = raceResults.filter((r) => r.status === 201);
    const conflicts = raceResults.filter((r) => r.status === 409);

    assert.equal(created.length, 10, `Expected all 10 date applicants to be accepted, got ${created.length}`);
    assert.equal(conflicts.length, 0, `Expected no same-date application conflicts, got ${conflicts.length}`);

    const dateGroup = await apiJson(`/api/admin/lotteries?year=${targetYear}`, { token: adminToken });
    assert.equal(dateGroup.status, 200);
    const group = dateGroup.data.dates.find((item: any) => item.checkin_iso === jalaliToIso(targetYear, 4, 5));
    assert.ok(group);
    assert.equal(group.applicant_count, 10);

    const draw = await apiJson(`/api/admin/lotteries/${jalaliToIso(targetYear, 4, 5)}/draw`, {
      method: 'POST', token: adminToken,
    });
    assert.equal(draw.status, 200);
    assert.equal(draw.data.applicant_count, 10);
    assert.ok(draw.data.winner.tracking_code);

    const resolved = await apiJson(`/api/admin/bookings?year=${targetYear}&search=${encodeURIComponent('همکار همزمان')}`, { token: adminToken });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.bookings.filter((booking: any) => booking.status === 'confirmed').length, 1);
    assert.equal(resolved.data.bookings.filter((booking: any) => booking.status === 'rejected').length, 9);

    // Batch B: Same colleague racing 6 parallel requests on DIFFERENT available dates in targetYear-05
    const selfNid = makeValidNationalId(777);
    const selfRacers = Array.from({ length: 6 }, (_, idx) => {
      const day = String(1 + idx * 5).padStart(2, '0');
      return apiJson('/api/bookings', {
        method: 'POST',
        fakeIp: `10.30.0.${idx + 1}`,
        body: JSON.stringify({
          villa_id: 1,
          checkin_jalali: `${targetYear}-05-${day}`,
          nights: 3,
          full_name: 'کاربر تست همزمانی سهمیه',
          national_id: selfNid,
          personnel_code: 'SELF-777',
          mobile: '09160000777',
          province: 'تهران',
          guests_count: 2,
        }),
      });
    });

    const selfResults = await Promise.all(selfRacers);
    const selfCreated = selfResults.filter((r) => r.status === 201);
    const selfConflicts = selfResults.filter((r) => r.status === 409);

    assert.equal(selfCreated.length, 1, 'Expected strictly 1 quota win');
    assert.equal(selfConflicts.length, 5, 'Expected strictly 5 quota rejections');
  });

  it('allows an authorized administrator to create a quota-checked lottery application', async () => {
    const targetYear = todayJy + 1;
    const checkinJalali = `${targetYear}-06-15`;
    const packageId = await ensureTestPackage(checkinJalali, 2);
    const villas = await apiJson('/api/admin/villas', { token: adminToken });
    assert.equal(villas.status, 200);
    const villaId = Number(villas.data.villas.find((villa: any) => villa.is_active)?.id);
    assert.ok(villaId > 0);

    const companionOne = makeValidNationalId(992);
    const companionTwo = makeValidNationalId(993);
    const created = await apiJson('/api/admin/bookings', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        villa_id: villaId,
        package_id: packageId,
        full_name: 'رزرو ثبت‌شده توسط مدیر',
        national_id: makeValidNationalId(991),
        personnel_code: 'ADMIN-CREATE-991',
        mobile: '09160000991',
        province: 'تهران',
        department: 'دفتر آزمون',
        guests_count: 3,
        companion_names: 'همراه اول، همراه دوم',
        companion_national_ids: companionOne + '، ' + companionTwo,
        notes: 'آزمون ثبت رزرو مدیریتی',
      }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.booking.status, 'lottery_pending');
    assert.ok(created.data.booking.tracking_code);
    assert.ok(created.data.booking.companion_national_ids_masked.includes('***'));

    const applicants = await apiJson(`/api/admin/lotteries?year=${targetYear}`, { token: adminToken });
    assert.equal(applicants.status, 200);
    const group = applicants.data.dates.find((item: any) => item.checkin_iso === jalaliToIso(targetYear, 6, 15));
    assert.ok(group);
    assert.ok(group.applicants.some((item: any) => item.tracking_code === created.data.booking.tracking_code));
    const adminBookings = await apiJson(`/api/admin/bookings?year=${targetYear}&search=${encodeURIComponent(created.data.booking.tracking_code)}`, { token: adminToken });
    assert.equal(adminBookings.status, 200);
    assert.equal(adminBookings.data.bookings[0].companion_national_ids, companionOne + ',' + companionTwo);
  });

  it('restores backups transactionally with villa map links and settings', async () => {
    const exported = await apiJson('/api/admin/export/full-json', { token: adminToken });
    assert.equal(exported.status, 200);
    const originalBackup = exported.data;
    assert.ok(Array.isArray(originalBackup.stay_packages));
    assert.ok(originalBackup.stay_packages.length > 0);

    const invalidBackup = structuredClone(originalBackup);
    assert.ok(invalidBackup.bookings.length > 0);
    invalidBackup.bookings[0].villa_id = 999999;
    const rejectedRestore = await apiJson('/api/admin/import/restore-json', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ backup: invalidBackup }),
    });
    assert.equal(rejectedRestore.status, 400);

    const afterRollback = await apiJson('/api/admin/villas', { token: adminToken });
    assert.equal(afterRollback.status, 200);
    assert.ok(afterRollback.data.villas.length > 0);

    const validBackup = structuredClone(originalBackup);
    validBackup.villas[0].location_url = 'https://maps.google.com/?q=restore-regression-test';
    validBackup.settings.announcement_banner = 'restore-regression-test';
    const restored = await apiJson('/api/admin/import/restore-json', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ backup: validBackup }),
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.data.restored.stay_packages, originalBackup.stay_packages.length);

    const restoredVillas = await apiJson('/api/admin/villas', { token: adminToken });
    assert.equal(restoredVillas.status, 200);
    assert.equal(restoredVillas.data.villas[0].location_url, 'https://maps.google.com/?q=restore-regression-test');

    const restoredSettings = await apiJson('/api/admin/settings', { token: adminToken });
    assert.equal(restoredSettings.status, 200);
    assert.equal(restoredSettings.data.settings.announcement_banner, 'restore-regression-test');
  });
});
