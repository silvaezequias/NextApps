import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password TEXT NOT NULL, is_owner INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin','member')),
  beta INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (org_id, user_id));
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, UNIQUE (org_id, name));
CREATE TABLE IF NOT EXISTS group_users (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (group_id, user_id));
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '', policy TEXT NOT NULL DEFAULT 'ask' CHECK (policy IN ('ask','auto')),
  icon TEXT NOT NULL DEFAULT '',
  UNIQUE (org_id, name));
CREATE TABLE IF NOT EXISTS app_groups (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, PRIMARY KEY (app_id, group_id));
CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('stable','beta')),
  notes TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL, entry TEXT NOT NULL,
  sha256 TEXT NOT NULL, size INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, UNIQUE (app_id, version));
CREATE TABLE IF NOT EXISTS machines (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, machine_id TEXT NOT NULL,
  hostname TEXT NOT NULL, username TEXT NOT NULL, installs TEXT NOT NULL,
  seen_at INTEGER NOT NULL, PRIMARY KEY (org_id, machine_id));
`;

export function openDb(file) {
  const raw = new DatabaseSync(file);
  raw.exec(SCHEMA);
  const cache = new Map();
  const prep = (sql) => {
    if (!cache.has(sql)) cache.set(sql, raw.prepare(sql));
    return cache.get(sql);
  };
  return {
    get: (sql, ...p) => prep(sql).get(...p),
    all: (sql, ...p) => prep(sql).all(...p),
    run: (sql, ...p) => prep(sql).run(...p),
    tx(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => raw.close(),
    id: randomUUID,
  };
}
