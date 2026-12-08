import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db, writeAuditLog } from './db.ts';
import type { AdminRole, AdminSessionInfo } from '../src/shared/types.ts';

declare global {
  namespace Express {
    interface Request {
      adminUser?: AdminSessionInfo;
    }
  }
}

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const ROLE_PERMISSIONS: Record<AdminRole, string[]> = {
  super_admin: ['*'],
  manager: ['overview.view', 'bookings.view', 'bookings.create', 'bookings.update', 'employees.view', 'employees.update', 'exceptions.view', 'exceptions.update', 'content.view', 'content.update', 'settings.view', 'settings.update', 'villas.view', 'villas.update', 'blackouts.view', 'blackouts.update', 'exports.xlsx', 'exports.data', 'security.view'],
  operator: ['overview.view', 'bookings.view', 'bookings.create', 'bookings.update', 'villas.view'],
  auditor: ['overview.view', 'bookings.view', 'employees.view', 'exceptions.view', 'villas.view', 'blackouts.view', 'security.view', 'exports.data', 'exports.xlsx'],
};

export function resolveAdminPermissions(raw: unknown, role: AdminRole): string[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed) || parsed.length === 0) return ROLE_PERMISSIONS[role];
    if (parsed.includes('__none__')) return [];
    return parsed.filter((value): value is string => typeof value === 'string' && value !== '__none__');
  } catch {
    return ROLE_PERMISSIONS[role];
  }
}

export function canDelegateAdminPermissions(
  actor: Pick<AdminSessionInfo, 'isOwner' | 'permissions'>,
  requestedPermissions: string[],
): boolean {
  if (actor.isOwner || actor.permissions?.includes('*')) return true;
  return requestedPermissions.every((permission) => actor.permissions?.includes(permission));
}

export function canAssignAdminRole(
  actor: Pick<AdminSessionInfo, 'isOwner' | 'permissions'>,
  role: AdminRole,
): boolean {
  return Boolean(actor.isOwner || actor.permissions?.includes('*') || role !== 'super_admin');
}

function getSessionSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SESSION_SECRET;
}

export function getEnvPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() || '';
}

export function hasStoredAdminUser(): boolean {
  const row = db
    .prepare(`SELECT id FROM admin_users WHERE is_active = 1 LIMIT 1`)
    .get();
  if (row) return true;
  const legacy = db.prepare(`SELECT id FROM admin_credentials WHERE id = 1`).get();
  return Boolean(legacy);
}

export function isAdminConfigured(): boolean {
  return Boolean(getEnvPasscode()) || hasStoredAdminUser();
}

export function hashPasswordWithSalt(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash, salt: actualSalt };
}

export function verifyPasswordScrypt(candidate: string, storedHash: string, salt: string): boolean {
  if (!candidate || !storedHash || !salt) return false;
  const derived = crypto.scryptSync(candidate, salt, 64);
  const stored = Buffer.from(storedHash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function authenticateAdminLogin(
  usernameInput: string,
  candidatePassword: string,
): AdminSessionInfo | null {
  if (!candidatePassword || typeof candidatePassword !== 'string') return null;

  const normalizedUsername = (usernameInput || 'admin').trim().toLowerCase();
  const envPass = getEnvPasscode();

  if (envPass && (normalizedUsername === 'admin' || normalizedUsername === 'env-admin')) {
    const a = Buffer.from(candidatePassword, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return {
        userId: 0,
        username: 'env-admin',
        fullName: 'مدیر کل سامانه',
        role: 'super_admin',
        isOwner: true,
        permissions: ['*'],
      };
    }
  }

  const userRow = db
    .prepare(
      `SELECT id, username, full_name, role, password_hash, salt, is_active, is_owner, permissions_json
       FROM admin_users WHERE LOWER(username) = ?`,
    )
    .get(normalizedUsername) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: AdminRole;
        password_hash: string;
        salt: string;
        is_active: number;
        is_owner: number;
        permissions_json: string;
      }
    | undefined;

  if (userRow) {
    if (!userRow.is_active) return null;
    if (!verifyPasswordScrypt(candidatePassword, userRow.password_hash, userRow.salt)) {
      return null;
    }
    return {
      userId: Number(userRow.id),
      username: String(userRow.username),
      fullName: String(userRow.full_name),
      role: userRow.role,
      isOwner: Boolean(userRow.is_owner),
      permissions: resolveAdminPermissions(userRow.permissions_json, userRow.role),
    };
  }

  // Fallback check against legacy single-admin table if username === 'admin'
  if (normalizedUsername === 'admin') {
    const legacy = db
      .prepare(`SELECT password_hash, salt FROM admin_credentials WHERE id = 1`)
      .get() as { password_hash: string; salt: string } | undefined;
    if (legacy && verifyPasswordScrypt(candidatePassword, legacy.password_hash, legacy.salt)) {
      return {
        userId: 1,
        username: 'admin',
        fullName: 'مدیر کل سامانه',
        role: 'super_admin',
        isOwner: true,
        permissions: ['*'],
      };
    }
  }

  return null;
}

export function claimInitialAdminPassword(password: string, ip: string): AdminSessionInfo | null {
  if (getEnvPasscode()) {
    return null;
  }
  const { hash, salt } = hashPasswordWithSalt(password);

  db.exec('BEGIN IMMEDIATE');
  try {
    const existingUsers = db.prepare(`SELECT id FROM admin_users LIMIT 1`).get();
    const existingLegacy = db.prepare(`SELECT id FROM admin_credentials WHERE id = 1`).get();
    if (existingUsers || existingLegacy) {
      db.exec('ROLLBACK');
      return null;
    }

    const resInsert = db
      .prepare(
        `INSERT INTO admin_users (username, full_name, role, password_hash, salt, is_active, is_owner)
         VALUES ('admin', 'مدیر کل سامانه', 'super_admin', ?, ?, 1, 1)`,
      )
      .run(hash, salt);

    db.prepare(
      `INSERT OR IGNORE INTO admin_credentials (id, password_hash, salt) VALUES (1, ?, ?)`,
    ).run(hash, salt);

    db.exec('COMMIT');

    writeAuditLog({
      event_type: 'ADMIN_BOOTSTRAP_CLAIMED',
      actor_type: 'admin',
      actor_ref: 'admin (super_admin)',
      ip_address: ip,
      details: 'حساب و گذرواژه اولیه مدیر کل سامانه ثبت و قفل شد.',
    });

    return {
      userId: Number(resInsert.lastInsertRowid),
      username: 'admin',
      fullName: 'مدیر کل سامانه',
      role: 'super_admin',
      isOwner: true,
      permissions: ['*'],
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateUserPasswordInDb(
  session: AdminSessionInfo,
  newPassword: string,
  ip: string,
): void {
  const { hash, salt } = hashPasswordWithSalt(newPassword);

  db.prepare(
    `UPDATE admin_users
     SET password_hash = ?, salt = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(hash, salt, session.userId);

  if (session.username === 'admin') {
    db.prepare(`
      INSERT INTO admin_credentials (id, password_hash, salt, updated_at)
      VALUES (1, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        password_hash = excluded.password_hash,
        salt = excluded.salt,
        updated_at = datetime('now')
    `).run(hash, salt);
  }

  writeAuditLog({
    event_type: 'ADMIN_PASSWORD_CHANGED',
    actor_type: 'admin',
    actor_ref: `${session.username} (${session.role})`,
    ip_address: ip,
    details: `گذرواژه کاربر «${session.username}» تغییر یافت.`,
  });
}

interface TokenPayload {
  userId: number;
  username: string;
  fullName: string;
  role: AdminRole;
  iat: number;
  exp: number;
}

export function issueAdminToken(session: AdminSessionInfo): {
  token: string;
  expiresAt: number;
  user: AdminSessionInfo;
} {
  const now = Date.now();
  const expiresAt = now + 12 * 60 * 60 * 1000;
  const payload: TokenPayload = {
    userId: session.userId,
    username: session.username,
    fullName: session.fullName,
    role: session.role,
    iat: now,
    exp: expiresAt,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt, user: session };
}

export function verifyAdminToken(token: string): AdminSessionInfo | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (
      typeof payload.exp !== 'number' ||
      payload.exp <= Date.now() ||
      typeof payload.username !== 'string' ||
      !['super_admin', 'manager', 'operator', 'auditor'].includes(payload.role)
    ) {
      return null;
    }

    // Verify user is still active in DB unless env-admin
    if (payload.userId > 0) {
      const dbUser = db
        .prepare(`SELECT id, username, full_name, role, is_active, is_owner, permissions_json FROM admin_users WHERE id = ?`)
        .get(payload.userId) as
        | { id: number; username: string; full_name: string; role: AdminRole; is_active: number; is_owner: number; permissions_json: string }
        | undefined;
      if (!dbUser || !dbUser.is_active) {
        return null;
      }
      return {
        userId: Number(dbUser.id),
        username: String(dbUser.username),
        fullName: String(dbUser.full_name),
        role: dbUser.role,
        isOwner: Boolean(dbUser.is_owner),
        permissions: resolveAdminPermissions(dbUser.permissions_json, dbUser.role),
      };
    }

    return {
      userId: payload.userId,
      username: payload.username,
      fullName: payload.fullName,
      role: payload.role,
      isOwner: true,
      permissions: ['*'],
    };
  } catch {
    return null;
  }
}

export function getClientIp(req: Request): string {
  // Relies on Express `trust proxy = 1` so forwarded headers from upstream proxy
  // are resolved safely without allowing multi-hop client spoofing.
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'دسترسی غیرمجاز. لطفاً مجدداً وارد پنل مدیریت شوید.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifyAdminToken(token);
  if (!session) {
    res.status(401).json({ error: 'نشست مدیریت منقضی شده، غیرفعال شده یا نامعتبر است.' });
    return;
  }
  req.adminUser = session;
  next();
}

export function requireRoles(...allowedRoles: AdminRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.adminUser) {
      res.status(401).json({ error: 'دسترسی غیرمجاز. لطفاً مجدداً وارد شوید.' });
      return;
    }
    if (!allowedRoles.includes(req.adminUser.role)) {
      res.status(403).json({
        error: 'نقش کاربری شما مجوز انجام این عملیات را ندارد.',
      });
      return;
    }
    next();
  };
}

// Sliding window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();

export function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= maxRequests) {
      res.status(429).json({
        error: 'تعداد درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.',
      });
      return;
    }

    timestamps.push(now);
    rateBuckets.set(key, timestamps);

    // Periodic cleanup when map grows large
    if (rateBuckets.size > 5000) {
      for (const [k, list] of rateBuckets.entries()) {
        if (list.every((t) => t <= cutoff)) {
          rateBuckets.delete(k);
        }
      }
    }
    next();
  };
}


export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const session = req.adminUser;
    if (!session) {
      res.status(401).json({ error: 'دسترسی غیرمجاز. لطفاً مجدداً وارد شوید.' });
      return;
    }
    if (session.isOwner || session.permissions?.includes('*') || session.permissions?.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({ error: 'این عملیات در سطح دسترسی حساب شما تعریف نشده است.' });
  };
}


export function requireAnyPermission(...permissions: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const session = req.adminUser;
    if (!session) {
      res.status(401).json({ error: 'دسترسی غیرمجاز. لطفاً مجدداً وارد شوید.' });
      return;
    }
    if (session.isOwner || session.permissions?.includes('*') || permissions.some((permission) => session.permissions?.includes(permission))) {
      next();
      return;
    }
    res.status(403).json({ error: 'این عملیات در سطح دسترسی حساب شما تعریف نشده است.' });
  };
}
