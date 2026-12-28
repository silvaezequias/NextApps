import { randomUUID } from 'node:crypto';

// Datas ficam em milissegundos (BIGINT). Só cria o que falta: pode rodar a cada publicação.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password TEXT NOT NULL, is_owner INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY, n INTEGER NOT NULL, until BIGINT NOT NULL);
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
  repo TEXT NOT NULL DEFAULT '', asset TEXT NOT NULL DEFAULT '', entry TEXT NOT NULL DEFAULT '',
  etag TEXT NOT NULL DEFAULT '', synced_at BIGINT NOT NULL DEFAULT 0, sync_error TEXT NOT NULL DEFAULT '',
  UNIQUE (org_id, name));
CREATE TABLE IF NOT EXISTS app_groups (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, PRIMARY KEY (app_id, group_id));
CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('stable','beta')),
  notes TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL, entry TEXT NOT NULL,
  sha256 TEXT NOT NULL, size BIGINT NOT NULL, asset_id BIGINT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, UNIQUE (app_id, version));
CREATE TABLE IF NOT EXISTS machines (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, machine_id TEXT NOT NULL,
  hostname TEXT NOT NULL, username TEXT NOT NULL, installs TEXT NOT NULL,
  seen_at BIGINT NOT NULL, PRIMARY KEY (org_id, machine_id));
ALTER TABLE apps ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'portable' CHECK (kind IN ('portable','installer'));
ALTER TABLE apps ADD COLUMN IF NOT EXISTS product TEXT NOT NULL DEFAULT '';
ALTER TABLE apps ADD COLUMN IF NOT EXISTS install_args TEXT NOT NULL DEFAULT '';
ALTER TABLE apps ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'install' CHECK (action IN ('install','run'));
-- A atualização automática virou o padrão. Muda os apps que já existiam uma vez só: depois vale o que for escolhido no painel.
DO $$ BEGIN
  IF (SELECT column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'apps' AND column_name = 'policy') LIKE '''ask''%' THEN
    UPDATE apps SET policy = 'auto';
    ALTER TABLE apps ALTER COLUMN policy SET DEFAULT 'auto';
  END IF;
END $$;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS category_order TEXT NOT NULL DEFAULT '[]';
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS kind_order TEXT NOT NULL DEFAULT '[]';
ALTER TABLE machines ADD COLUMN IF NOT EXISTS launcher TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS launcher (
  id INTEGER PRIMARY KEY CHECK (id = 1), etag TEXT NOT NULL DEFAULT '', synced_at BIGINT NOT NULL DEFAULT 0,
  sync_error TEXT NOT NULL DEFAULT '', versions TEXT NOT NULL DEFAULT '[]');
INSERT INTO launcher (id) VALUES (1) ON CONFLICT DO NOTHING;
`;

// Os comandos usam "?" e viram $1, $2... aqui.
function commands(query) {
  const all = async (sql, ...params) => {
    let n = 0;
    return (await query(sql.replace(/\?/g, () => `$${++n}`), params)).rows;
  };
  return { all, get: async (...a) => (await all(...a))[0], run: async (...a) => { await all(...a); } };
}

// Com "url", usa o Postgres (Neon). Sem ela, um Postgres embutido na pasta "dir" ou, sem pasta, na memória.
export async function openDb({ url, dir } = {}) {
  if (url) {
    const { default: pg } = await import('pg');
    pg.types.setTypeParser(20, Number); // BIGINT chega como texto
    const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 5000 });
    pool.on('error', (e) => console.error('Conexão com o banco perdida:', e.message));
    return {
      ...commands((sql, params) => pool.query(sql, params)),
      id: randomUUID,
      migrate: () => pool.query(SCHEMA),
      close: () => pool.end(),
      async tx(fn) {
        const client = await pool.connect();
        let broken;
        try {
          await client.query('BEGIN');
          const out = await fn(commands((sql, params) => client.query(sql, params)));
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK').catch((err) => { broken = err; });
          throw e;
        } finally {
          client.release(broken);
        }
      },
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = await PGlite.create(dir);
  return {
    ...commands((sql, params) => lite.query(sql, params)),
    id: randomUUID,
    migrate: () => lite.exec(SCHEMA),
    close: () => lite.close(),
    tx: (fn) => lite.transaction((t) => fn(commands((sql, params) => t.query(sql, params)))),
  };
}
