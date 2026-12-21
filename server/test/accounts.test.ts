import { ColyseusTestServer } from '@colyseus/testing';
import { ERR_BANNED, ERR_NAME_LOCKED, ROOM_NAME, type AdminUserRow, type AuthResponse, type NameCheckResponse } from '@masinute/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/app';
import { openLeaderboard, useLeaderboard, type Leaderboard } from '../src/leaderboard';

const TEST_PORT = 2571;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

let colyseus: ColyseusTestServer;
let board: Leaderboard;

async function req<T>(path: string, init: RequestInit = {}, token?: string): Promise<{ status: number; data: T & { error?: string } }> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const data = (await res.json()) as T & { error?: string };
  return { status: res.status, data };
}

beforeAll(async () => {
  const server = createServer();
  await server.listen(TEST_PORT, '127.0.0.1');
  colyseus = new ColyseusTestServer(server.colyseus);
});

afterAll(async () => {
  await colyseus.shutdown();
});

beforeEach(async () => {
  await colyseus.cleanup();
  board = openLeaderboard(':memory:')!;
  useLeaderboard(board);
});

afterEach(() => {
  useLeaderboard(null);
  board.close();
});

describe('accounts, nickname locking, and admin panel', () => {
  it('grants admin role automatically to shilviu and user role to others, preventing duplicates', async () => {
    const admin = await req<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'shilviu', password: 'secret-password' }),
    });
    expect(admin.status).toBe(200);
    expect(admin.data.user.role).toBe('admin');
    expect(admin.data.token.length).toBeGreaterThan(20);

    const dup = await req<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'SHILVIU', password: 'other-password' }),
    });
    expect(dup.status).toBe(409);

    const user = await req<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Ion', password: 'pass1234' }),
    });
    expect(user.status).toBe(200);
    expect(user.data.user.role).toBe('user');

    const checkLocked = await req<NameCheckResponse>('/auth/check?name=SHILVIU');
    expect(checkLocked.data).toEqual({ available: true, locked: true, banned: false });

    const checkFree = await req<NameCheckResponse>('/auth/check?name=Vasile');
    expect(checkFree.data).toEqual({ available: true, locked: false, banned: false });
  });

  it('blocks impersonators from entering online rooms with a locked nickname, while letting the owner and guests play', async () => {
    const reg = await req<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'shilviu', password: 'my-password' }),
    });
    const token = reg.data.token;

    // Impersonator without token is refused with ERR_NAME_LOCKED.
    await expect(colyseus.sdk.create(ROOM_NAME, { name: 'Shilviu' })).rejects.toMatchObject({ code: ERR_NAME_LOCKED });

    // Owner with valid token creates the room cleanly.
    const ownerRoom = await colyseus.sdk.create(ROOM_NAME, { name: 'SHILVIU', authToken: token });
    expect(ownerRoom.roomId).toHaveLength(6);

    // Guest with an unlocked nickname joins freely.
    const guestRoom = await colyseus.sdk.joinById(ownerRoom.roomId, { name: 'Vasile' });
    expect(guestRoom.roomId).toBe(ownerRoom.roomId);
  });

  it('restricts /admin/* to admins and supports ban, role toggle, password reset, and delete', async () => {
    const admin = (
      await req<AuthResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: 'shilviu', password: 'admin-pass' }),
      })
    ).data;
    const ion = (
      await req<AuthResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: 'Ion', password: 'ion-pass' }),
      })
    ).data;

    // Regular user cannot read /admin/users.
    const forbidden = await req<{ users: AdminUserRow[] }>('/admin/users', { method: 'GET' }, ion.token);
    expect(forbidden.status).toBe(403);

    // Admin lists both accounts.
    const list = await req<{ users: AdminUserRow[] }>('/admin/users', { method: 'GET' }, admin.token);
    expect(list.status).toBe(200);
    expect(list.data.users.map((u) => u.name)).toEqual(['shilviu', 'Ion']);

    // Admin cannot ban or delete themselves.
    expect(
      (await req('/admin/users/ban', { method: 'POST', body: JSON.stringify({ userId: admin.user.id, banned: true }) }, admin.token)).status,
    ).toBe(400);
    expect(
      (await req('/admin/users/delete', { method: 'POST', body: JSON.stringify({ userId: admin.user.id }) }, admin.token)).status,
    ).toBe(400);

    // Banning Ion revokes Ion's session, refuses login, and blocks rooms with ERR_BANNED.
    expect(
      (await req('/admin/users/ban', { method: 'POST', body: JSON.stringify({ userId: ion.user.id, banned: true }) }, admin.token)).status,
    ).toBe(200);
    const meAfterBan = await req<{ user: unknown }>('/auth/me', { method: 'GET' }, ion.token);
    expect(meAfterBan.data.user).toBeNull();
    const loginBanned = await req('/auth/login', { method: 'POST', body: JSON.stringify({ name: 'Ion', password: 'ion-pass' }) });
    expect(loginBanned.status).toBe(403);
    await expect(colyseus.sdk.create(ROOM_NAME, { name: 'Ion' })).rejects.toMatchObject({ code: ERR_BANNED });

    // Unban + reset password + login with new password.
    await req('/admin/users/ban', { method: 'POST', body: JSON.stringify({ userId: ion.user.id, banned: false }) }, admin.token);
    await req('/admin/users/reset-password', { method: 'POST', body: JSON.stringify({ userId: ion.user.id, newPassword: 'new-pass' }) }, admin.token);
    const oldLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ name: 'Ion', password: 'ion-pass' }) });
    expect(oldLogin.status).toBe(401);
    const newLogin = await req<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify({ name: 'Ion', password: 'new-pass' }) });
    expect(newLogin.status).toBe(200);

    // Delete releases the nickname back to unlocked.
    await req('/admin/users/delete', { method: 'POST', body: JSON.stringify({ userId: ion.user.id }) }, admin.token);
    const checkAfterDelete = await req<NameCheckResponse>('/auth/check?name=Ion');
    expect(checkAfterDelete.data).toEqual({ available: true, locked: false, banned: false });
  });
});
