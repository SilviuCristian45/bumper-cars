import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  computeStandings,
  LEADERBOARD_MIN_HUMANS,
  LEADERBOARD_SIZE,
  nameKey,
  type GameState,
  type LeaderboardEntry,
  type NewRecord,
} from '@masinute/shared';
import { AccountStore } from './accounts';

// All-time leaderboard in SQLite (node:sqlite, built into Node 22: nothing native to bundle).
// Every finished online match is kept (matches + results); the leaderboard is a query over them:
// each nickname's best match, ranked by points, then rounds won, then whoever got there first.
// Same design as Bombe și Petarde's.

/** Server-side cache of the top rows; a saved match clears it at once. */
const TOP_CACHE_MS = 30_000;

/**
 * Schema steps, applied in order at startup; schema_version holds how many have run.
 * Never edit a released step: append a new one.
 */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE matches (
     id INTEGER PRIMARY KEY,
     room TEXT NOT NULL,
     ended_at TEXT NOT NULL, -- ISO 8601, UTC
     rounds INTEGER NOT NULL,
     humans INTEGER NOT NULL,
     bots INTEGER NOT NULL
   );
   CREATE TABLE results (
     id INTEGER PRIMARY KEY,
     match_id INTEGER NOT NULL REFERENCES matches(id),
     name TEXT NOT NULL,
     name_key TEXT NOT NULL, -- lowercased nickname: one leaderboard row per name_key
     points INTEGER NOT NULL,
     wins INTEGER NOT NULL, -- rounds won
     knockouts INTEGER NOT NULL,
     self_outs INTEGER NOT NULL,
     place INTEGER NOT NULL -- place in the match standings, bots included
   );
   CREATE INDEX results_name_key ON results(name_key);`,
  // Nicknames are now written with comma-below ș/ț (sanitizeName): old cedilla rows join the same player.
  `UPDATE results SET
     name = replace(replace(replace(replace(name, 'ş', 'ș'), 'Ş', 'Ș'), 'ţ', 'ț'), 'Ţ', 'Ț'),
     name_key = replace(replace(name_key, 'ş', 'ș'), 'ţ', 'ț');`,
  // Locked nickname accounts (scrypt password hashes) and hashed bearer sessions.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'user',
     banned INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     last_login_at TEXT NOT NULL
   );
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );
   CREATE INDEX sessions_user_id ON sessions(user_id);`,
];

export interface PlayerResult {
  playerId: string;
  name: string;
  points: number;
  wins: number;
  knockouts: number;
  selfOuts: number;
  place: number;
}

/** What a finished match leaves in the database. */
export interface MatchResult {
  room: string;
  endedAt: Date;
  rounds: number;
  /** Every human who played, including those who left. */
  humans: number;
  bots: number;
  /** Humans who were still in the room at the end. */
  players: PlayerResult[];
}

/** The result of a finished match, or null if it does not count (fewer than two humans). */
export function matchResult(
  state: Readonly<GameState>,
  endedAt: Date,
  /** "Played for real" (the room's activity rule); a tab left alone does not make a match count. */
  playedForReal: (playerId: string) => boolean = () => true,
): MatchResult | null {
  const all = Object.values(state.players);
  const humans = all.filter((p) => !p.isBot);
  const active = humans.filter((p) => playedForReal(p.id));
  if (active.length < LEADERBOARD_MIN_HUMANS) return null;
  const standings = computeStandings(state as GameState);
  const players = active
    .filter((p) => !p.left)
    .map((p) => ({
      playerId: p.id,
      name: p.name,
      points: p.points,
      wins: p.wins,
      knockouts: p.knockouts,
      selfOuts: p.selfOuts,
      place: standings.indexOf(p.id) + 1,
    }));
  if (players.length === 0) return null;
  return { room: state.code, endedAt, rounds: state.roundsTotal, humans: humans.length, bots: all.length - humans.length, players };
}

/** Brings the schema up to date, one transaction per step. Throws on a schema newer than this code. */
export function migrate(db: DatabaseSync, migrations: readonly string[] = MIGRATIONS): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  let row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  if (!row) {
    db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
    row = { version: 0 };
  }
  if (row.version > migrations.length) {
    throw new Error(`schema ${row.version} is newer than this server (${migrations.length})`);
  }
  for (let v = row.version; v < migrations.length; v++) {
    transaction(db, () => {
      db.exec(migrations[v]!);
      db.prepare('UPDATE schema_version SET version = ?').run(v + 1);
    });
  }
  return migrations.length;
}

function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Each nickname's best result with its place and match count; the ORDER BY clauses are the ranking rule. */
const BEST = `
  WITH best AS (
    SELECT r.id, r.name, r.name_key, r.points, r.wins, r.knockouts, r.self_outs, m.rounds, m.ended_at,
           ROW_NUMBER() OVER (PARTITION BY r.name_key ORDER BY r.points DESC, r.wins DESC, m.ended_at, r.id) AS nth,
           COUNT(*) OVER (PARTITION BY r.name_key) AS matches
    FROM results r JOIN matches m ON m.id = r.match_id
  ),
  ranked AS (
    SELECT *, ROW_NUMBER() OVER (ORDER BY points DESC, wins DESC, ended_at, id) AS place
    FROM best WHERE nth = 1
  )`;

export class Leaderboard {
  private cache: { expires: number; rows: LeaderboardEntry[] } | null = null;
  readonly accounts: AccountStore;

  constructor(private readonly db: DatabaseSync) {
    migrate(db);
    this.accounts = new AccountStore(db);
  }

  /**
   * Saves a finished match. Returns the players whose result is now their best and who either
   * entered the top LEADERBOARD_SIZE ('top') or beat a best match they already had ('record').
   */
  record(result: MatchResult): NewRecord[] {
    const keys = [...new Set(result.players.map((p) => nameKey(p.name)))];
    const before = new Map(this.places(keys).map((row) => [row.name_key, row.place]));

    const inserted = new Map<number, PlayerResult>();
    transaction(this.db, () => {
      const match = this.db
        .prepare('INSERT INTO matches (room, ended_at, rounds, humans, bots) VALUES (?, ?, ?, ?, ?)')
        .run(result.room, result.endedAt.toISOString(), result.rounds, result.humans, result.bots);
      const insert = this.db.prepare(
        'INSERT INTO results (match_id, name, name_key, points, wins, knockouts, self_outs, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const p of result.players) {
        const row = insert.run(match.lastInsertRowid, p.name, nameKey(p.name), p.points, p.wins, p.knockouts, p.selfOuts, p.place);
        inserted.set(Number(row.lastInsertRowid), p);
      }
    });
    this.cache = null;

    const records: NewRecord[] = [];
    for (const row of this.places(keys)) {
      // Only a result from this match that is now the nickname's best counts.
      const p = inserted.get(row.id);
      if (!p) continue;
      const was = before.get(row.name_key);
      const entered = row.place <= LEADERBOARD_SIZE && (was === undefined || was > LEADERBOARD_SIZE);
      if (entered) records.push({ playerId: p.playerId, name: p.name, place: row.place, kind: 'top' });
      else if (was !== undefined) records.push({ playerId: p.playerId, name: p.name, place: row.place, kind: 'record' });
    }
    return records.sort((a, b) => a.place - b.place);
  }

  /** The top LEADERBOARD_SIZE nicknames, cached for TOP_CACHE_MS. */
  top(now = Date.now()): LeaderboardEntry[] {
    if (this.cache && now < this.cache.expires) return this.cache.rows;
    const rows = this.db
      .prepare(
        `${BEST} SELECT place, name, points, wins, knockouts, self_outs, rounds, matches, ended_at FROM ranked ORDER BY place LIMIT ?`,
      )
      .all(LEADERBOARD_SIZE) as (Omit<LeaderboardEntry, 'endedAt' | 'selfOuts'> & { self_outs: number; ended_at: string })[];
    const entries = rows.map(({ ended_at, self_outs, ...row }) => ({ ...row, selfOuts: self_outs, endedAt: ended_at }));
    this.cache = { expires: now + TOP_CACHE_MS, rows: entries };
    return entries;
  }

  close(): void {
    this.db.close();
  }

  /** The best result (row id) and place of each of these nicknames that has one. */
  private places(keys: string[]): { id: number; name_key: string; place: number }[] {
    return this.db
      .prepare(`${BEST} SELECT id, name_key, place FROM ranked WHERE name_key IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(keys)) as { id: number; name_key: string; place: number }[];
  }
}

/**
 * Opens (and migrates) the database at `path`, ':memory:' for tests. Any failure is logged and
 * gives null: the game runs on without a leaderboard.
 */
export function openLeaderboard(path: string): Leaderboard | null {
  let db: DatabaseSync | undefined;
  try {
    // Loaded at runtime: Node 22.12 only has node:sqlite with --experimental-sqlite (22.13+ always does).
    const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined;
    if (!sqlite) throw new Error('node:sqlite nu e disponibil (Node < 22.13 fără --experimental-sqlite)');
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    db = new sqlite.DatabaseSync(path);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000; PRAGMA foreign_keys = ON;');
    return new Leaderboard(db);
  } catch (err) {
    console.error(`Clasament dezactivat: nu pot deschide ${path}:`, err);
    try {
      db?.close();
    } catch {
      // already closed
    }
    return null;
  }
}

let active: Leaderboard | null = null;

/** The leaderboard rooms save to and GET /leaderboard reads (null = none). */
export function currentLeaderboard(): Leaderboard | null {
  return active;
}

export function useLeaderboard(leaderboard: Leaderboard | null): void {
  active = leaderboard;
}
