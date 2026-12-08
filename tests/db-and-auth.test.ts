import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mashhad-db-auth-test-'));
const tempDbPath = path.join(tempRoot, 'test.db');
const tempDataDir = path.join(tempRoot, 'data');

process.env.DATA_DIR = tempDataDir;
process.env.DB_PATH = tempDbPath;
process.env.SESSION_SECRET = 'test-session-secret-for-unit-tests-only-123456';
delete process.env.ADMIN_PASSCODE;

const dbMod = await import('../server/db.ts');
const authMod = await import('../server/auth.ts');

describe('Database Initialization, Legacy Migration, & Auth/RBAC', () => {
  before(() => {
    dbMod.initDatabase();
  });

  after(() => {
    try {
      dbMod.db.close();
    } catch {
      // ignore close errors
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('seeds default settings and initial mashhad-firoozeh-villa', () => {
    const settings = dbMod.getSettings();
    assert.equal(settings.default_nights, 3);
    assert.equal(settings.max_bookings_per_year, 1);

    const villas = dbMod.db.prepare(`SELECT * FROM villas`).all() as Array<Record<string, any>>;
    assert.equal(villas.length, 1);
    assert.equal(villas[0].slug, 'mashhad-firoozeh-villa');
    assert.equal(Boolean(villas[0].is_active), true);
  });

  it('migrates legacy bookings table missing rejected status & idempotency_key without data loss', () => {
    dbMod.db.exec(`PRAGMA foreign_keys = OFF;`);
    dbMod.db.exec(`DROP TABLE bookings;`);
    dbMod.db.exec(`
      CREATE TABLE bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tracking_code TEXT NOT NULL UNIQUE,
        villa_id INTEGER NOT NULL,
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
        status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'cancelled', 'checked_in', 'completed')),
        cancel_reason TEXT,
        client_ip TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO bookings (
        tracking_code, villa_id, jalali_year, checkin_jalali, checkout_jalali,
        checkin_iso, checkout_iso, nights, full_name, national_id, personnel_code,
        mobile, province, status
      ) VALUES (
        'MSH-1405-111111', 1, 1405, '1405-02-10', '1405-02-13',
        '2026-04-30', '2026-05-03', 3, 'کاربر قدیمی', '0012345679', 'P100',
        '09123456789', 'تهران', 'confirmed'
      );
    `);
    dbMod.db.exec(`PRAGMA foreign_keys = ON;`);

    dbMod.initDatabase();

    const row = dbMod.db
      .prepare(`SELECT tracking_code, status, idempotency_key FROM bookings WHERE tracking_code = 'MSH-1405-111111'`)
      .get() as { tracking_code: string; status: string; idempotency_key: string | null } | undefined;
    assert.ok(row);
    assert.equal(row.status, 'confirmed');
    assert.equal(row.idempotency_key, null);

    // Ensure 'rejected' status constraint now works
    dbMod.db.prepare(`UPDATE bookings SET status = 'rejected' WHERE tracking_code = 'MSH-1405-111111'`).run();
    const updated = dbMod.db
      .prepare(`SELECT status FROM bookings WHERE tracking_code = 'MSH-1405-111111'`)
      .get() as { status: string };
    assert.equal(updated.status, 'rejected');
    dbMod.db.prepare(`UPDATE bookings SET status = 'lottery_pending' WHERE tracking_code = 'MSH-1405-111111'`).run();
    const lotteryStatus = dbMod.db.prepare(`SELECT status FROM bookings WHERE tracking_code = 'MSH-1405-111111'`).get() as { status: string };
    assert.equal(lotteryStatus.status, 'lottery_pending');

    // Clean up test booking row
    dbMod.db.prepare(`DELETE FROM bookings WHERE tracking_code = 'MSH-1405-111111'`).run();
  });

  it('preserves legacy role defaults while enforcing explicit no-access and safe permission delegation', () => {
    assert.ok(authMod.resolveAdminPermissions('[]', 'operator').includes('bookings.view'));
    assert.deepEqual(authMod.resolveAdminPermissions('["__none__"]', 'operator'), []);
    assert.deepEqual(
      authMod.resolveAdminPermissions('["bookings.view"]', 'operator'),
      ['bookings.view'],
    );

    const delegatedManager = {
      isOwner: false,
      permissions: ['users.manage', 'bookings.view'],
    };
    assert.equal(authMod.canDelegateAdminPermissions(delegatedManager, ['bookings.view']), true);
    assert.equal(authMod.canDelegateAdminPermissions(delegatedManager, ['exports.project']), false);
    assert.equal(authMod.canAssignAdminRole(delegatedManager, 'manager'), true);
    assert.equal(authMod.canAssignAdminRole(delegatedManager, 'super_admin'), false);

    const owner = { isOwner: true, permissions: ['*'] };
    assert.equal(authMod.canDelegateAdminPermissions(owner, ['exports.project']), true);
    assert.equal(authMod.canAssignAdminRole(owner, 'super_admin'), true);
  });

  it('locks initial super_admin bootstrap claim and verifies scrypt + HMAC tokens + user revocation', () => {
    assert.equal(authMod.isAdminConfigured(), false);

    const claimed = authMod.claimInitialAdminPassword('StrongPass#1405', '127.0.0.1');
    assert.ok(claimed);
    assert.equal(claimed.username, 'admin');
    assert.equal(claimed.role, 'super_admin');
    assert.equal(authMod.isAdminConfigured(), true);

    // Second claim attempt must fail
    const secondClaim = authMod.claimInitialAdminPassword('AnotherPass#1405', '127.0.0.1');
    assert.equal(secondClaim, null);

    // Login verification
    assert.equal(authMod.authenticateAdminLogin('admin', 'WrongPassword'), null);
    const loggedIn = authMod.authenticateAdminLogin('admin', 'StrongPass#1405');
    assert.ok(loggedIn);
    assert.equal(loggedIn.role, 'super_admin');

    // Issue and verify token
    const issued = authMod.issueAdminToken(loggedIn);
    const verified = authMod.verifyAdminToken(issued.token);
    assert.ok(verified);
    assert.equal(verified.userId, loggedIn.userId);

    // Tampered token fails
    assert.equal(authMod.verifyAdminToken(issued.token + 'tamper'), null);

    // Deactivating user in DB immediately invalidates active HMAC token
    dbMod.db.prepare(`UPDATE admin_users SET is_active = 0 WHERE id = ?`).run(loggedIn.userId);
    assert.equal(authMod.verifyAdminToken(issued.token), null);
    dbMod.db.prepare(`UPDATE admin_users SET is_active = 1 WHERE id = ?`).run(loggedIn.userId);
  });
});
