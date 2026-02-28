import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { config } from "../config";

export interface TokenRow {
  service: string;
  access_token: string;
  refresh_token: string | null;
  expires_at: number; // Unix ms
  scope: string | null;
  token_type: string | null;
}

export interface SettingRow {
  key: string;
  value: string;
}

export interface CollaboratorRow {
  spotify_user_id: string;
  display_name: string | null;
  linked: 0 | 1; // 1 = user has set their own display name via collab page; 0 = auto-seeded from playlist
  updated_at: number; // Unix ms
}

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (_db) return _db;

  // Ensure data directory exists
  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  _db = new Database(config.dbPath);

  // WAL mode for better concurrent read performance
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");

  migrate(_db);
  return _db;
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tokens (
      service       TEXT PRIMARY KEY,
      access_token  TEXT NOT NULL,
      refresh_token TEXT,
      expires_at    INTEGER NOT NULL,
      scope         TEXT,
      token_type    TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collaborators (
      spotify_user_id TEXT PRIMARY KEY,
      display_name    TEXT,
      linked          INTEGER NOT NULL DEFAULT 0,
      updated_at      INTEGER NOT NULL
    );
  `);

  // Migrate existing databases that predate the `linked` column, or that had
  // display_name as NOT NULL. We recreate the table inside a transaction so
  // existing data is preserved.
  const cols = (db.prepare(`PRAGMA table_info(collaborators)`).all() as any[]).map(r => r.name);

  if (!cols.includes("linked") || hasNotNullDisplayName(db)) {
    db.exec(`
      BEGIN;
      ALTER TABLE collaborators RENAME TO collaborators_old;
      CREATE TABLE collaborators (
        spotify_user_id TEXT PRIMARY KEY,
        display_name    TEXT,
        linked          INTEGER NOT NULL DEFAULT 0,
        updated_at      INTEGER NOT NULL
      );
      INSERT INTO collaborators (spotify_user_id, display_name, linked, updated_at)
        SELECT
          spotify_user_id,
          display_name,
          COALESCE(linked, 0),
          updated_at
        FROM collaborators_old;
      DROP TABLE collaborators_old;
      COMMIT;
    `);
  }
}

function hasNotNullDisplayName(db: Database.Database): boolean {
  const rows = db.prepare(`PRAGMA table_info(collaborators)`).all() as any[];
  const col = rows.find(r => r.name === "display_name");
  // notnull = 1 means the column has a NOT NULL constraint
  return col ? col.notnull === 1 : false;
}

// ─── Token helpers ────────────────────────────────────────────────────────────

type TokenService = "spotify" | "twitch_bot";

export function saveToken(
  service: TokenService,
  data: Omit<TokenRow, "service">
): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO tokens (service, access_token, refresh_token, expires_at, scope, token_type)
    VALUES (@service, @access_token, @refresh_token, @expires_at, @scope, @token_type)
    ON CONFLICT(service) DO UPDATE SET
      access_token  = excluded.access_token,
      refresh_token = excluded.refresh_token,
      expires_at    = excluded.expires_at,
      scope         = excluded.scope,
      token_type    = excluded.token_type
  `).run({ service, ...data });
}

export function getToken(
  service: TokenService
): TokenRow | undefined {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM tokens WHERE service = ?`)
    .get(service) as TokenRow | undefined;
}

export function clearToken(service: TokenService): void {
  const db = getDb();
  db.prepare(`DELETE FROM tokens WHERE service = ?`).run(service);
}

// ─── Settings helpers ─────────────────────────────────────────────────────────

export function setSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

export function getSetting(key: string): string | undefined {
  const db = getDb();
  const row = db
    .prepare(`SELECT value FROM settings WHERE key = ?`)
    .get(key) as SettingRow | undefined;
  return row?.value;
}

// ─── Collaborator helpers ─────────────────────────────────────────────────────

export function saveCollaborator(
  spotifyUserId: string,
  displayName: string
): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO collaborators (spotify_user_id, display_name, linked, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT(spotify_user_id) DO UPDATE SET
      display_name = excluded.display_name,
      linked       = 1,
      updated_at   = excluded.updated_at
  `).run(spotifyUserId, displayName, Date.now());
}

/**
 * Seed an unlinked entry for a Spotify user ID seen in the playlist but not
 * yet registered via the collab page. Will NOT overwrite an existing linked
 * entry so a user can't accidentally lose their display name.
 */
export function seedUnlinkedCollaborator(spotifyUserId: string): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO collaborators (spotify_user_id, display_name, linked, updated_at)
    VALUES (?, NULL, 0, ?)
    ON CONFLICT(spotify_user_id) DO NOTHING
  `).run(spotifyUserId, Date.now());
}

export function getCollaborator(
  spotifyUserId: string
): CollaboratorRow | undefined {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM collaborators WHERE spotify_user_id = ?`)
    .get(spotifyUserId) as CollaboratorRow | undefined;
}

export function deleteCollaborator(spotifyUserId: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM collaborators WHERE spotify_user_id = ?`).run(
    spotifyUserId
  );
}

export function listCollaborators(): CollaboratorRow[] {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM collaborators ORDER BY updated_at DESC`)
    .all() as CollaboratorRow[];
}