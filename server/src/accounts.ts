import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nameKey, sanitizeName, type AdminUserRow, type AuthResponse, type PublicUser, type UserRole } from '@masinute/shared';
import { ADMIN_NAMES } from './config';

// Account registration, nickname locking, scrypt password hashing, opaque bearer sessions
// (stored hashed with SHA-256), and admin user management, backed by the same SQLite DB as Leaderboard.

export const MIN_PASSWORD_LENGTH = 4;
export const MAX_PASSWORD_LENGTH = 72;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface UserRow {
  id: number;
  name: string;
  name_key: string;
  password_hash: string;
  role: string;
  banned: number;
  created_at: string;
  last_login_at: string;
}

export interface SessionUser extends PublicUser {
  banned: boolean;
}

function toPublic(row: UserRow): PublicUser {
  return {
    id: row.id,
    name: row.name,
    role: row.role === 'admin' ? 'admin' : 'user',
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

function toSessionUser(row: UserRow): SessionUser {
  return { ...toPublic(row), banned: row.banned !== 0 };
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64, SCRYPT_OPTS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts as [string, string, string];
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== 64) return false;
  const actual = scryptSync(password, salt, 64, SCRYPT_OPTS);
  return timingSafeEqual(actual, expected);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function validatePassword(password: unknown): string {
  if (typeof password !== 'string') throw new AuthError(400, 'Parola este obligatorie.');
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthError(400, `Parola trebuie să aibă cel puțin ${MIN_PASSWORD_LENGTH} caractere.`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new AuthError(400, `Parola poate avea cel mult ${MAX_PASSWORD_LENGTH} caractere.`);
  }
  return password;
}

function validateName(raw: unknown): { name: string; key: string } {
  if (typeof raw !== 'string' || !raw.trim()) throw new AuthError(400, 'Scrie o poreclă validă.');
  const name = sanitizeName(raw);
  const key = nameKey(name);
  if (!key) throw new AuthError(400, 'Scrie o poreclă validă.');
  return { name, key };
}

export class AccountStore {
  private readonly adminKeys: Set<string>;

  constructor(
    private readonly db: DatabaseSync,
    adminNames: readonly string[] = ADMIN_NAMES,
  ) {
    this.adminKeys = new Set(adminNames.map((n) => nameKey(sanitizeName(n))).filter(Boolean));
  }

  /** Looks up whether a nickname is reserved (locked) or banned. */
  checkName(raw: string): { locked: boolean; banned: boolean; ownerId: number | null; canonicalName: string | null } {
    if (!raw.trim()) return { locked: false, banned: false, ownerId: null, canonicalName: null };
    const key = nameKey(sanitizeName(raw));
    const row = this.db.prepare('SELECT id, name, banned FROM users WHERE name_key = ?').get(key) as
      | { id: number; name: string; banned: number }
      | undefined;
    if (!row) return { locked: false, banned: false, ownerId: null, canonicalName: null };
    return { locked: true, banned: row.banned !== 0, ownerId: row.id, canonicalName: row.name };
  }

  /** Registers and locks a nickname with a password, returning a fresh bearer token. */
  register(rawName: unknown, rawPassword: unknown, now = new Date()): AuthResponse {
    const { name, key } = validateName(rawName);
    const password = validatePassword(rawPassword);
    const existing = this.db.prepare('SELECT id FROM users WHERE name_key = ?').get(key);
    if (existing) throw new AuthError(409, 'Această poreclă este deja protejată de alt cont.');

    const role: UserRole = this.adminKeys.has(key) ? 'admin' : 'user';
    const iso = now.toISOString();
    const passHash = hashPassword(password);
    const inserted = this.db
      .prepare('INSERT INTO users (name, name_key, password_hash, role, banned, created_at, last_login_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(name, key, passHash, role, iso, iso);
    const userId = Number(inserted.lastInsertRowid);
    const user = this.getUserRow(userId)!;
    const token = this.createSession(userId, now);
    return { token, user: toPublic(user) };
  }

  /** Logs into an existing locked nickname account. */
  login(rawName: unknown, rawPassword: unknown, now = new Date()): AuthResponse {
    const { key } = validateName(rawName);
    const password = validatePassword(rawPassword);
    const row = this.db.prepare('SELECT * FROM users WHERE name_key = ?').get(key) as UserRow | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new AuthError(401, 'Poreclă sau parolă incorectă.');
    }
    if (row.banned !== 0) {
      throw new AuthError(403, 'Contul tău este blocat de un administrator.');
    }
    const iso = now.toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(iso, row.id);
    const token = this.createSession(row.id, now);
    return { token, user: toPublic({ ...row, last_login_at: iso }) };
  }

  /** Resolves a bearer token to its active user, or null if invalid/expired. */
  verifyToken(token: string | null | undefined, now = new Date()): SessionUser | null {
    if (!token || typeof token !== 'string' || token.length < 16 || token.length > 200) return null;
    const hash = hashToken(token);
    const row = this.db
      .prepare(
        `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      )
      .get(hash) as (UserRow & { expires_at: string }) | undefined;
    if (!row) return null;
    if (Date.parse(row.expires_at) <= now.getTime()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return null;
    }
    return toSessionUser(row);
  }

  logout(token: string | null | undefined): void {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  /** Changes own password and revokes other sessions, returning a fresh token. */
  changePassword(userId: number, currentPassword: unknown, newPassword: unknown, now = new Date()): AuthResponse {
    const row = this.getUserRow(userId);
    if (!row) throw new AuthError(404, 'Contul nu a fost găsit.');
    const cur = validatePassword(currentPassword);
    if (!verifyPassword(cur, row.password_hash)) throw new AuthError(401, 'Parola actuală este incorectă.');
    const next = validatePassword(newPassword);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), userId);
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    const token = this.createSession(userId, now);
    return { token, user: toPublic(row) };
  }

  // ---------- Admin operations ----------

  listUsersForAdmin(): AdminUserRow[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.name, u.role, u.banned, u.created_at, u.last_login_at,
                COALESCE(s.matches, 0) AS matches,
                s.best_points AS best_points
         FROM users u
         LEFT JOIN (
           SELECT name_key, COUNT(*) AS matches, MAX(points) AS best_points
           FROM results
           GROUP BY name_key
         ) s ON s.name_key = u.name_key
         ORDER BY (u.role = 'admin') DESC, u.id ASC`,
      )
      .all() as {
      id: number;
      name: string;
      role: string;
      banned: number;
      created_at: string;
      last_login_at: string;
      matches: number;
      best_points: number | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role === 'admin' ? 'admin' : 'user',
      banned: r.banned !== 0,
      createdAt: r.created_at,
      lastLoginAt: r.last_login_at,
      matches: r.matches,
      bestPoints: r.best_points,
    }));
  }

  setBanned(actorId: number, targetId: number, banned: boolean): void {
    if (actorId === targetId) throw new AuthError(400, 'Nu îți poți bloca propriul cont.');
    const target = this.getUserRow(targetId);
    if (!target) throw new AuthError(404, 'Utilizatorul nu există.');
    this.db.prepare('UPDATE users SET banned = ? WHERE id = ?').run(banned ? 1 : 0, targetId);
    if (banned) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  }

  setRole(actorId: number, targetId: number, role: UserRole): void {
    if (actorId === targetId && role !== 'admin') throw new AuthError(400, 'Nu îți poți scoate singur rolul de admin.');
    const target = this.getUserRow(targetId);
    if (!target) throw new AuthError(404, 'Utilizatorul nu există.');
    this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetId);
  }

  resetPassword(targetId: number, rawNewPassword: unknown): void {
    const target = this.getUserRow(targetId);
    if (!target) throw new AuthError(404, 'Utilizatorul nu există.');
    const next = validatePassword(rawNewPassword);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), targetId);
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  }

  deleteUser(actorId: number, targetId: number): void {
    if (actorId === targetId) throw new AuthError(400, 'Nu îți poți șterge propriul cont.');
    const info = this.db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    if (info.changes === 0) throw new AuthError(404, 'Utilizatorul nu există.');
  }

  private getUserRow(id: number): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  private createSession(userId: number, now: Date): string {
    // Prune expired sessions occasionally while issuing a new one.
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(token), userId, now.toISOString(), expires);
    return token;
  }
}
