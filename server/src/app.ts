import { createServer as createHttpServer } from 'node:http';
import { createEndpoint, createRouter, defineRoom, defineServer, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import {
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_NAME,
  type LeaderboardResponse,
  type NameCheckResponse,
  type UserRole,
} from '@masinute/shared';
import { AuthError, type AccountStore, type SessionUser } from './accounts';
import { MAX_ROOMS } from './config';
import { DEFAULT_GUARD_OPTIONS, installGuard, isAllowedOrigin, type Guard, type GuardOptions } from './guard';
import { currentLeaderboard } from './leaderboard';
import { MasinuteRoom } from './MasinuteRoom';
import { roomCount, roomStatus } from './registry';

const health = createEndpoint('/health', { method: 'GET' }, async (ctx) =>
  ctx.json({ ok: true, rooms: roomCount(), maxRooms: MAX_ROOMS, uptime: Math.round(process.uptime()) }),
);

/** Why a join by code failed: Colyseus reports both a full and a running room as "locked". */
const roomInfo = createEndpoint('/rooms/:code', { method: 'GET' }, async (ctx) => {
  const code = normalizeRoomCode(ctx.params.code);
  return ctx.json({ status: isValidRoomCode(code) ? roomStatus(code) : 'missing' });
});

/** The all-time top (cached on the server, and briefly by browsers and proxies). */
const leaderboard = createEndpoint('/leaderboard', { method: 'GET' }, async (ctx) => {
  ctx.setHeader('Cache-Control', 'public, max-age=30');
  const board = currentLeaderboard();
  let body: LeaderboardResponse = { available: false, entries: [] };
  try {
    if (board) body = { available: true, entries: board.top() };
  } catch (err) {
    console.error('Clasament: nu pot citi topul:', err);
  }
  return ctx.json(body);
});

function bearerToken(getHeader: (key: string) => string | null): string | null {
  const raw = getHeader('authorization');
  if (!raw) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return m ? m[1]! : null;
}

function requireAccounts(): AccountStore {
  const accounts = currentLeaderboard()?.accounts;
  if (!accounts) throw new AuthError(503, 'Sistemul de conturi nu este disponibil acum.');
  return accounts;
}

function requireUser(getHeader: (key: string) => string | null): { accounts: AccountStore; user: SessionUser; token: string } {
  const accounts = requireAccounts();
  const token = bearerToken(getHeader);
  const user = accounts.verifyToken(token);
  if (!user || !token) throw new AuthError(401, 'Sesiunea a expirat. Autentifică-te din nou.');
  if (user.banned) throw new AuthError(403, 'Contul tău este blocat de un administrator.');
  return { accounts, user, token };
}

function requireAdmin(getHeader: (key: string) => string | null): { accounts: AccountStore; user: SessionUser } {
  const { accounts, user } = requireUser(getHeader);
  if (user.role !== 'admin') throw new AuthError(403, 'Acces permis doar administratorilor.');
  return { accounts, user };
}

type JsonCtx = {
  setHeader(key: string, value: string): void;
  json(data: Record<string, unknown>, opts?: { status?: number }): unknown;
};

function handleAuth(ctx: JsonCtx, fn: () => Record<string, unknown>): unknown {
  ctx.setHeader('Cache-Control', 'no-store');
  try {
    return ctx.json(fn());
  } catch (err) {
    if (err instanceof AuthError) return ctx.json({ error: err.message }, { status: err.status });
    console.error('Auth/Admin error:', err);
    return ctx.json({ error: 'Eroare internă de server.' }, { status: 500 });
  }
}

const authCheck = createEndpoint('/auth/check', { method: 'GET' }, async (ctx) => {
  ctx.setHeader('Cache-Control', 'no-store');
  const accounts = currentLeaderboard()?.accounts;
  const name = typeof ctx.query?.name === 'string' ? ctx.query.name : '';
  if (!accounts) {
    const body: NameCheckResponse = { available: false, locked: false, banned: false };
    return ctx.json(body);
  }
  const info = accounts.checkName(name);
  const body: NameCheckResponse = { available: true, locked: info.locked, banned: info.banned };
  return ctx.json(body);
});

const authMe = createEndpoint('/auth/me', { method: 'GET' }, async (ctx) =>
  handleAuth(ctx, () => {
    const accounts = currentLeaderboard()?.accounts;
    if (!accounts) return { user: null };
    const user = accounts.verifyToken(bearerToken((k) => ctx.getHeader(k)));
    if (!user || user.banned) return { user: null };
    const { banned: _banned, ...pub } = user;
    return { user: pub };
  }),
);

const authRegister = createEndpoint('/auth/register', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const accounts = requireAccounts();
    const body = (ctx.body ?? {}) as { name?: unknown; password?: unknown };
    const res = accounts.register(body.name, body.password);
    return { token: res.token, user: res.user };
  }),
);

const authLogin = createEndpoint('/auth/login', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const accounts = requireAccounts();
    const body = (ctx.body ?? {}) as { name?: unknown; password?: unknown };
    const res = accounts.login(body.name, body.password);
    return { token: res.token, user: res.user };
  }),
);

const authLogout = createEndpoint('/auth/logout', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const accounts = currentLeaderboard()?.accounts;
    accounts?.logout(bearerToken((k) => ctx.getHeader(k)));
    return { ok: true };
  }),
);

const authPassword = createEndpoint('/auth/password', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts, user } = requireUser((k) => ctx.getHeader(k));
    const body = (ctx.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown };
    const res = accounts.changePassword(user.id, body.currentPassword, body.newPassword);
    return { token: res.token, user: res.user };
  }),
);

const adminUsers = createEndpoint('/admin/users', { method: 'GET' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts } = requireAdmin((k) => ctx.getHeader(k));
    return { users: accounts.listUsersForAdmin() };
  }),
);

const adminBan = createEndpoint('/admin/users/ban', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts, user } = requireAdmin((k) => ctx.getHeader(k));
    const body = (ctx.body ?? {}) as { userId?: unknown; banned?: unknown };
    if (typeof body.userId !== 'number' || typeof body.banned !== 'boolean') {
      throw new AuthError(400, 'Parametri invalizi.');
    }
    accounts.setBanned(user.id, body.userId, body.banned);
    return { ok: true };
  }),
);

const adminRole = createEndpoint('/admin/users/role', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts, user } = requireAdmin((k) => ctx.getHeader(k));
    const body = (ctx.body ?? {}) as { userId?: unknown; role?: unknown };
    const role: UserRole | null = body.role === 'admin' || body.role === 'user' ? body.role : null;
    if (typeof body.userId !== 'number' || !role) throw new AuthError(400, 'Parametri invalizi.');
    accounts.setRole(user.id, body.userId, role);
    return { ok: true };
  }),
);

const adminResetPassword = createEndpoint('/admin/users/reset-password', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts } = requireAdmin((k) => ctx.getHeader(k));
    const body = (ctx.body ?? {}) as { userId?: unknown; newPassword?: unknown };
    if (typeof body.userId !== 'number') throw new AuthError(400, 'Utilizator invalid.');
    accounts.resetPassword(body.userId, body.newPassword);
    return { ok: true };
  }),
);

const adminDeleteUser = createEndpoint('/admin/users/delete', { method: 'POST' }, async (ctx) =>
  handleAuth(ctx, () => {
    const { accounts, user } = requireAdmin((k) => ctx.getHeader(k));
    const body = (ctx.body ?? {}) as { userId?: unknown };
    if (typeof body.userId !== 'number') throw new AuthError(400, 'Utilizator invalid.');
    accounts.deleteUser(user.id, body.userId);
    return { ok: true };
  }),
);

export interface GameServer {
  listen(port: number, host: string): Promise<Guard>;
  /** The Colyseus server (tests drive it with @colyseus/testing). */
  readonly colyseus: ReturnType<typeof defineServer>;
}

export function createServer(guardOptions: GuardOptions = DEFAULT_GUARD_OPTIONS): GameServer {
  // Matchmaking by code only: no `join`/`joinOrCreate`, which would pick any open room without its code.
  matchMaker.controller.exposedMethods = ['create', 'joinById', 'reconnect'];
  // CORS only for the game's own pages, and never with credentials (the game has no cookies).
  matchMaker.controller.DEFAULT_CORS_HEADERS = {
    'Access-Control-Allow-Headers': 'Origin, X-Requested-With, Content-Type, Accept, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Max-Age': '86400',
    // no Allow-Origin by default, no Allow-Credentials ever
  } as typeof matchMaker.controller.DEFAULT_CORS_HEADERS;
  matchMaker.controller.getCorsHeaders = (headers: Headers): Record<string, string> => {
    const origin = headers.get('origin');
    return origin && isAllowedOrigin(origin, guardOptions) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
  };

  const http = createHttpServer();
  const colyseus = defineServer({
    transport: new WebSocketTransport({ server: http }),
    rooms: { [ROOM_NAME]: defineRoom(MasinuteRoom) },
    routes: createRouter({
      health,
      roomInfo,
      leaderboard,
      authCheck,
      authMe,
      authRegister,
      authLogin,
      authLogout,
      authPassword,
      adminUsers,
      adminBan,
      adminRole,
      adminResetPassword,
      adminDeleteUser,
    }),
    greet: false,
  });
  return {
    colyseus,
    async listen(port, host) {
      await colyseus.listen(port, host);
      // Colyseus has bound its routes now; the guard goes in front of them.
      return installGuard(http, guardOptions);
    },
  };
}
