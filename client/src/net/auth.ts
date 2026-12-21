import {
  nameKey,
  sanitizeName,
  type AdminUserRow,
  type AuthResponse,
  type NameCheckResponse,
  type PublicUser,
  type UserRole,
} from '@masinute/shared';
import { load, save } from '../storage';
import { onlineEnabled, serverHttpUrl } from './rooms';

// Account auth & admin API client (Phaser-free, shared by 2D and 3D).
// Stores an opaque bearer token + public user info in localStorage (masinute.auth).

const STORAGE_KEY = 'auth';
const TIMEOUT_MS = 8000;

export interface StoredAuth {
  token: string;
  user: PublicUser;
}

export function currentAuth(): StoredAuth | null {
  const raw = load(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAuth>;
    if (typeof parsed.token !== 'string' || !parsed.token || !parsed.user || typeof parsed.user.name !== 'string') return null;
    return parsed as StoredAuth;
  } catch {
    return null;
  }
}

function saveAuth(auth: StoredAuth | null): void {
  if (!auth) {
    try {
      window.localStorage.removeItem(`masinute.${STORAGE_KEY}`);
    } catch {
      // ignore storage failures
    }
    return;
  }
  save(STORAGE_KEY, JSON.stringify(auth));
  save('name', auth.user.name);
}

/** Token sent when creating/joining an online room (only if it matches the active nickname). */
export function authTokenForRoom(name?: string): string | undefined {
  const auth = currentAuth();
  if (!auth) return undefined;
  if (name && nameKey(sanitizeName(name)) !== nameKey(auth.user.name)) return undefined;
  return auth.token;
}

/** True when logged in as the owner of `name`. */
export function isLoggedInAs(name: string): boolean {
  const auth = currentAuth();
  return !!auth && nameKey(sanitizeName(name)) === nameKey(auth.user.name);
}

async function api<T>(path: string, init: RequestInit = {}, withAuth = false): Promise<T> {
  const url = serverHttpUrl(path);
  if (!url) throw new Error('Jocul online nu este disponibil.');
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (withAuth) {
    const token = currentAuth()?.token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error('Serverul nu răspunde acum.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 401 && withAuth) saveAuth(null);
    throw new Error(data.error ?? 'Cererea a eșuat.');
  }
  return data;
}

/** Checks whether a nickname is locked or banned on the server (returns null when offline/unreachable). */
export async function checkNickname(name: string): Promise<NameCheckResponse | null> {
  if (!onlineEnabled || !name.trim()) return null;
  const url = serverHttpUrl('/auth/check');
  if (!url) return null;
  url.searchParams.set('name', name.trim());
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return (await res.json()) as NameCheckResponse;
  } catch {
    return null;
  }
}

/** Validates the saved session against the server; clears it if expired/revoked/banned. */
export async function syncAuth(): Promise<PublicUser | null> {
  if (!onlineEnabled) return null;
  const auth = currentAuth();
  if (!auth) return null;
  try {
    const res = await api<{ user: PublicUser | null }>('/auth/me', { method: 'GET' }, true);
    if (!res.user) {
      saveAuth(null);
      return null;
    }
    saveAuth({ token: auth.token, user: res.user });
    return res.user;
  } catch {
    // Keep cached state on transient network failure.
    return auth.user;
  }
}

export async function registerAccount(name: string, password: string): Promise<PublicUser> {
  const res = await api<AuthResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, password }),
  });
  saveAuth(res);
  return res.user;
}

export async function loginAccount(name: string, password: string): Promise<PublicUser> {
  const res = await api<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ name, password }),
  });
  saveAuth(res);
  return res.user;
}

export async function logoutAccount(): Promise<void> {
  const auth = currentAuth();
  saveAuth(null);
  if (auth && onlineEnabled) {
    const url = serverHttpUrl('/auth/logout');
    if (url) {
      void fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${auth.token}` } }).catch(() => undefined);
    }
  }
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<PublicUser> {
  const res = await api<AuthResponse>(
    '/auth/password',
    { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) },
    true,
  );
  saveAuth(res);
  return res.user;
}

// ---------- Admin API ----------

export async function fetchAdminUsers(): Promise<AdminUserRow[]> {
  const res = await api<{ users: AdminUserRow[] }>('/admin/users', { method: 'GET' }, true);
  return res.users;
}

export async function adminSetBan(userId: number, banned: boolean): Promise<void> {
  await api('/admin/users/ban', { method: 'POST', body: JSON.stringify({ userId, banned }) }, true);
}

export async function adminSetRole(userId: number, role: UserRole): Promise<void> {
  await api('/admin/users/role', { method: 'POST', body: JSON.stringify({ userId, role }) }, true);
}

export async function adminResetPassword(userId: number, newPassword: string): Promise<void> {
  await api('/admin/users/reset-password', { method: 'POST', body: JSON.stringify({ userId, newPassword }) }, true);
}

export async function adminDeleteUser(userId: number): Promise<void> {
  await api('/admin/users/delete', { method: 'POST', body: JSON.stringify({ userId }) }, true);
}
