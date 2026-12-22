import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { openDb } from './db.js';
import { createSession, hashPassword, hashToken, loginLimiter, verifyPassword } from './auth.js';
import { compareVersions, VERSION_RE } from './version.js';
import { SEED_APPS, SEED_GROUP, SEED_ORG, SEED_RESTRICTED_CATEGORY } from './seed.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

function text(value, label, { max = 200, min = 1 } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) fail(400, `Preencha: ${label}.`);
  if (s.length > max) fail(400, `${label}: máximo de ${max} caracteres.`);
  return s;
}
function password(value) {
  if (typeof value !== 'string' || value.length < 8) fail(400, 'A senha precisa ter pelo menos 8 caracteres.');
  if (value.length > 200) fail(400, 'A senha é longa demais.');
  return value;
}
function username(value) {
  const s = text(value, 'usuário', { max: 60 }).toLowerCase();
  if (!/^[a-z0-9._@-]+$/.test(s)) fail(400, 'O usuário aceita letras sem acento, números, ponto, hífen, _ e @.');
  return s;
}
function oneOf(value, options, label) {
  if (!options.includes(value)) fail(400, `Valor inválido: ${label}.`);
  return value;
}
function webUrl(value) {
  if (!value) return '';
  const s = text(value, 'link', { max: 500 });
  if (!URL.canParse(s) || !['http:', 'https:'].includes(new URL(s).protocol)) fail(400, 'O link precisa começar com http:// ou https://.');
  return s;
}
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
function safeRelativePath(value, label) {
  const s = text(value, label, { max: 300 }).replaceAll('\\', '/');
  const ok = s.split('/').every((p) => p && p !== '.' && p !== '..' && !/[<>:"|?*\x00-\x1f]|[. ]$/.test(p) && !RESERVED.test(p));
  if (!ok) fail(400, `Caminho inválido: ${label}.`);
  return s;
}
const slugify = (s) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Logo guardado como data URI. É sempre exibido em <img>, onde um SVG não executa scripts.
function iconData(value) {
  if (!value) return '';
  if (typeof value !== 'string' || !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/.test(value)) fail(400, 'O logo precisa ser PNG, JPG, WebP ou SVG.');
  if (value.length > 400_000) fail(400, 'O logo pode ter no máximo 300 KB.');
  return value;
}
function seedIcon(appName) {
  const file = path.join(import.meta.dirname, '..', 'icons', `${slugify(appName)}.svg`);
  return `data:image/svg+xml;base64,${fs.readFileSync(file).toString('base64')}`;
}

const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/base.css': ['base.css', 'text/css; charset=utf-8'],
  '/hanken-grotesk.woff2': ['hanken-grotesk.woff2', 'font/woff2'],
};

export function createApp({ dataDir, maxUpload = 2 * 1024 ** 3 }) {
  const filesDir = path.join(dataDir, 'files');
  const tmpDir = path.join(dataDir, 'tmp');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(filesDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const db = openDb(path.join(dataDir, 'nextapps.db'));
  const limiter = loginLimiter();
  const needsSetup = () => !db.get('SELECT 1 FROM users LIMIT 1');
  let setupCode = needsSetup() ? randomBytes(5).toString('hex').toUpperCase() : null;

  // ---------- consultas ----------
  const membership = (org, user) => db.get('SELECT * FROM memberships WHERE org_id=? AND user_id=?', org.id, user.id);
  const orgsOf = (user) =>
    user.is_owner
      ? db.all(`SELECT id, slug, name, 'admin' AS role FROM orgs ORDER BY name`)
      : db.all(`SELECT o.id, o.slug, o.name, m.role FROM orgs o JOIN memberships m ON m.org_id=o.id
                WHERE m.user_id=? ORDER BY o.name`, user.id);
  const profile = (user) => ({
    user: { id: user.id, username: user.username, name: user.name, isOwner: Boolean(user.is_owner) },
    orgs: orgsOf(user),
  });

  function orgFor(user, slug) {
    const org = db.get('SELECT * FROM orgs WHERE slug=?', slug);
    const m = org && membership(org, user);
    if (!org || (!m && !user.is_owner)) fail(404, 'Organização não encontrada.');
    return { org, isAdmin: Boolean(user.is_owner) || m?.role === 'admin', beta: Boolean(m?.beta) };
  }
  function adminOrg(user, slug) {
    const ctx = orgFor(user, slug);
    if (!ctx.isAdmin) fail(403, 'Só administradores da organização podem fazer isso.');
    return ctx.org;
  }
  const canSeeApp = (ctx, user, app) =>
    ctx.isAdmin ||
    !db.get('SELECT 1 FROM app_groups WHERE app_id=?', app.id) ||
    Boolean(db.get(`SELECT 1 FROM app_groups a JOIN group_users u ON u.group_id=a.group_id
                    WHERE a.app_id=? AND u.user_id=?`, app.id, user.id));

  function visibleReleases(ctx, app) {
    return db
      .all('SELECT * FROM releases WHERE app_id=? AND active=1', app.id)
      .filter((r) => r.channel === 'stable' || ctx.beta)
      .sort((a, b) => compareVersions(b.version, a.version));
  }
  const releaseView = (r) => ({
    id: r.id, version: r.version, channel: r.channel, notes: r.notes, fileName: r.file_name,
    entry: r.entry, sha256: r.sha256, size: r.size, createdAt: r.created_at,
  });
  const orgItem = (table, org, id, label) =>
    db.get(`SELECT * FROM ${table} WHERE id=? AND org_id=?`, id, org.id) ?? fail(404, `${label} não encontrado.`);

  function checkGroups(org, ids) {
    if (!Array.isArray(ids)) fail(400, 'Lista de grupos inválida.');
    const unique = [...new Set(ids)];
    for (const id of unique) orgItem('groups', org, String(id), 'Grupo');
    return unique;
  }
  function setAppGroups(appId, ids) {
    db.run('DELETE FROM app_groups WHERE app_id=?', appId);
    for (const g of ids) db.run('INSERT INTO app_groups VALUES (?,?)', appId, g);
  }
  function setUserGroups(org, userId, ids) {
    db.run('DELETE FROM group_users WHERE user_id=? AND group_id IN (SELECT id FROM groups WHERE org_id=?)', userId, org.id);
    for (const g of ids) db.run('INSERT INTO group_users VALUES (?,?)', g, userId);
  }

  // ---------- rotas ----------
  const routes = [];
  const route = (method, pattern, handler, opts = {}) =>
    routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler, ...opts });

  route('GET', '/api/status', () => ({ name: 'NextApps', needsSetup: needsSetup() }), { open: true });

  route('POST', '/api/setup', async ({ body, ip }) => {
    if (!needsSetup()) fail(409, 'O NextApps já foi configurado.');
    const key = `setup|${ip}`;
    if (limiter.blocked(key)) fail(429, 'Muitas tentativas. Espere um minuto.');
    if (String(body.code ?? '').trim().toUpperCase() !== setupCode) {
      limiter.fail(key);
      fail(403, 'Código de configuração incorreto. Ele aparece na janela do servidor.');
    }
    const user = { id: db.id(), username: username(body.username), name: text(body.name, 'nome'), is_owner: 1 };
    const hash = await hashPassword(password(body.password));
    db.tx(() => {
      if (!needsSetup()) fail(409, 'O NextApps já foi configurado.');
      db.run('INSERT INTO users VALUES (?,?,?,?,1)', user.id, user.username, user.name, hash);
      const orgId = db.id();
      const groupId = db.id();
      db.run('INSERT INTO orgs VALUES (?,?,?)', orgId, SEED_ORG.slug, SEED_ORG.name);
      db.run(`INSERT INTO memberships VALUES (?,?,'admin',0)`, orgId, user.id);
      db.run('INSERT INTO groups VALUES (?,?,?)', groupId, orgId, SEED_GROUP);
      for (const [category, name, description] of SEED_APPS) {
        const id = db.id();
        db.run('INSERT INTO apps (id,org_id,name,description,category,icon) VALUES (?,?,?,?,?,?)', id, orgId, name, description, category, seedIcon(name));
        if (category === SEED_RESTRICTED_CATEGORY) setAppGroups(id, [groupId]);
      }
    });
    setupCode = null;
    return { token: createSession(db, user.id), ...profile(user) };
  }, { open: true });

  route('POST', '/api/login', async ({ body, ip }) => {
    const name = String(body.username ?? '').trim().toLowerCase().slice(0, 60);
    const key = `${ip}|${name}`;
    if (limiter.blocked(key)) fail(429, 'Muitas tentativas. Espere um minuto e tente de novo.');
    const user = db.get('SELECT * FROM users WHERE username=?', name);
    if (!(await verifyPassword(String(body.password ?? '').slice(0, 200), user?.password))) {
      limiter.fail(key);
      fail(401, 'Usuário ou senha incorretos.');
    }
    limiter.reset(key);
    return { token: createSession(db, user.id), ...profile(user) };
  }, { open: true });

  route('POST', '/api/logout', ({ tokenHash }) => {
    db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash);
    return { ok: true };
  });
  route('GET', '/api/me', ({ user }) => profile(user));

  route('GET', '/api/orgs/:slug/catalog', ({ user, params }) => {
    const ctx = orgFor(user, params.slug);
    const apps = [];
    for (const app of db.all('SELECT * FROM apps WHERE org_id=? ORDER BY category, name', ctx.org.id)) {
      if (!canSeeApp(ctx, user, app)) continue;
      const releases = app.url ? [] : visibleReleases(ctx, app).map(releaseView);
      if (!app.url && !releases.length) continue;
      apps.push({
        id: app.id, name: app.name, description: app.description, category: app.category,
        url: app.url, policy: app.policy, icon: app.icon, releases,
      });
    }
    return { org: { id: ctx.org.id, slug: ctx.org.slug, name: ctx.org.name }, apps };
  });

  route('GET', '/api/orgs/:slug/releases/:id/file', async ({ user, params, res }) => {
    const ctx = orgFor(user, params.slug);
    const r = db.get('SELECT r.* FROM releases r JOIN apps a ON a.id=r.app_id WHERE r.id=? AND a.org_id=?', params.id, ctx.org.id);
    const app = r && db.get('SELECT * FROM apps WHERE id=?', r.app_id);
    if (!r || !canSeeApp(ctx, user, app) || !visibleReleases(ctx, app).some((v) => v.id === r.id)) fail(404, 'Versão não encontrada.');
    const file = path.join(filesDir, r.sha256);
    if (!fs.existsSync(file)) fail(410, 'O arquivo desta versão não está mais no servidor.');
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': r.size,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r.file_name)}`,
    });
    await pipeline(fs.createReadStream(file), res);
  });

  route('POST', '/api/orgs/:slug/report', ({ user, params, body }) => {
    const { org } = orgFor(user, params.slug);
    const machineId = text(body.machineId, 'máquina', { max: 64 });
    const known = new Set(db.all('SELECT id FROM apps WHERE org_id=?', org.id).map((a) => a.id));
    const installs = (Array.isArray(body.installs) ? body.installs : [])
      .filter((i) => known.has(i?.appId) && VERSION_RE.test(i?.version))
      .slice(0, 500)
      .map((i) => ({ appId: i.appId, version: i.version }));
    db.run(`INSERT INTO machines VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, machine_id) DO UPDATE SET
            hostname=excluded.hostname, username=excluded.username, installs=excluded.installs, seen_at=excluded.seen_at`,
      org.id, machineId, text(body.hostname, 'nome da máquina', { max: 100 }), user.username, JSON.stringify(installs), Date.now());
    return { ok: true };
  });

  // ---------- administração ----------
  route('POST', '/api/admin/orgs', ({ user, body }) => {
    if (!user.is_owner) fail(403, 'Só o dono do NextApps pode criar organizações.');
    const name = text(body.name, 'nome da organização', { max: 100 });
    const slug = slugify(name) || fail(400, 'Use um nome com letras ou números.');
    if (db.get('SELECT 1 FROM orgs WHERE slug=?', slug)) fail(409, 'Já existe uma organização com esse nome.');
    const id = db.id();
    db.tx(() => {
      db.run('INSERT INTO orgs VALUES (?,?,?)', id, slug, name);
      db.run(`INSERT INTO memberships VALUES (?,?,'admin',0)`, id, user.id);
    });
    return { id, slug, name };
  });

  route('GET', '/api/admin/orgs/:slug', ({ user, params }) => {
    const org = adminOrg(user, params.slug);
    return {
      org,
      groups: db.all('SELECT id, name FROM groups WHERE org_id=? ORDER BY name', org.id),
      members: db.all(`SELECT u.id, u.username, u.name, u.is_owner, m.role, m.beta FROM memberships m
                       JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY u.name`, org.id)
        .map((m) => ({
          id: m.id, username: m.username, name: m.name, isOwner: Boolean(m.is_owner), role: m.role, beta: Boolean(m.beta),
          groupIds: db.all(`SELECT gu.group_id FROM group_users gu JOIN groups g ON g.id=gu.group_id
                            WHERE gu.user_id=? AND g.org_id=?`, m.id, org.id).map((g) => g.group_id),
        })),
      apps: db.all('SELECT * FROM apps WHERE org_id=? ORDER BY category, name', org.id).map((a) => ({
        id: a.id, name: a.name, description: a.description, category: a.category, url: a.url, policy: a.policy, icon: a.icon,
        groupIds: db.all('SELECT group_id FROM app_groups WHERE app_id=?', a.id).map((g) => g.group_id),
        releases: db.all('SELECT * FROM releases WHERE app_id=?', a.id)
          .sort((x, y) => compareVersions(y.version, x.version))
          .map((r) => ({ ...releaseView(r), active: Boolean(r.active) })),
      })),
      machines: db.all('SELECT * FROM machines WHERE org_id=? ORDER BY hostname', org.id)
        .map((m) => ({ hostname: m.hostname, username: m.username, seenAt: m.seen_at, installs: JSON.parse(m.installs) })),
    };
  });

  route('POST', '/api/admin/orgs/:slug/groups', ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const name = text(body.name, 'nome do grupo', { max: 60 });
    if (db.get('SELECT 1 FROM groups WHERE org_id=? AND name=?', org.id, name)) fail(409, 'Já existe um grupo com esse nome.');
    const id = db.id();
    db.run('INSERT INTO groups VALUES (?,?,?)', id, org.id, name);
    return { id, name };
  });
  route('DELETE', '/api/admin/orgs/:slug/groups/:id', ({ user, params }) => {
    const group = orgItem('groups', adminOrg(user, params.slug), params.id, 'Grupo');
    // App sem grupo é visível para todos: excluir o grupo abriria o acesso sem querer.
    if (db.get('SELECT 1 FROM app_groups WHERE group_id=?', group.id)) fail(409, 'Há apps restritos a este grupo. Mude o acesso deles antes de excluir.');
    db.run('DELETE FROM groups WHERE id=?', group.id);
    return { ok: true };
  });

  route('POST', '/api/admin/orgs/:slug/members', async ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const name = username(body.username);
    const role = oneOf(body.role ?? 'member', ['admin', 'member'], 'papel');
    const groupIds = checkGroups(org, body.groupIds ?? []);
    const existing = db.get('SELECT * FROM users WHERE username=?', name);
    if (existing && membership(org, existing)) fail(409, 'Essa pessoa já está na organização.');
    if (existing && !user.is_owner) fail(409, 'Esse usuário já existe. Peça ao dono do NextApps para adicioná-lo.');
    const id = existing?.id ?? db.id();
    const hash = existing ? null : await hashPassword(password(body.password));
    const fullName = existing ? null : text(body.name, 'nome');
    db.tx(() => {
      if (!existing) db.run('INSERT INTO users VALUES (?,?,?,?,0)', id, name, fullName, hash);
      db.run('INSERT INTO memberships VALUES (?,?,?,?)', org.id, id, role, body.beta ? 1 : 0);
      setUserGroups(org, id, groupIds);
    });
    return { id };
  });

  route('PATCH', '/api/admin/orgs/:slug/members/:id', async ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const target = db.get('SELECT * FROM users WHERE id=?', params.id);
    const m = target && membership(org, target);
    if (!m) fail(404, 'Pessoa não encontrada.');
    const role = oneOf(body.role ?? m.role, ['admin', 'member'], 'papel');
    if (target.id === user.id && role !== m.role) fail(409, 'Você não pode mudar o seu próprio papel.');
    const groupIds = body.groupIds === undefined ? null : checkGroups(org, body.groupIds);
    let hash = null;
    if (body.password) {
      // Trocar a senha dá acesso a todas as organizações da pessoa.
      const elsewhere = db.get('SELECT 1 FROM memberships WHERE user_id=? AND org_id<>?', target.id, org.id);
      if (!user.is_owner && (target.is_owner || elsewhere)) fail(403, 'Só o dono do NextApps pode trocar a senha desta pessoa.');
      hash = await hashPassword(password(body.password));
    }
    db.tx(() => {
      db.run('UPDATE memberships SET role=?, beta=? WHERE org_id=? AND user_id=?', role, (body.beta ?? m.beta) ? 1 : 0, org.id, target.id);
      if (groupIds) setUserGroups(org, target.id, groupIds);
      if (hash) {
        db.run('UPDATE users SET password=? WHERE id=?', hash, target.id);
        db.run('DELETE FROM sessions WHERE user_id=?', target.id);
      }
    });
    return { ok: true };
  });

  route('DELETE', '/api/admin/orgs/:slug/members/:id', ({ user, params }) => {
    const org = adminOrg(user, params.slug);
    if (params.id === user.id) fail(409, 'Você não pode remover a si mesmo.');
    db.tx(() => {
      setUserGroups(org, params.id, []);
      db.run('DELETE FROM memberships WHERE org_id=? AND user_id=?', org.id, params.id);
    });
    return { ok: true };
  });

  const appFields = (org, body, current = {}) => ({
    name: text(body.name ?? current.name, 'nome do app', { max: 80 }),
    description: text(body.description ?? current.description ?? '', 'descrição', { min: 0, max: 500 }),
    category: text(body.category ?? current.category ?? '', 'categoria', { min: 0, max: 60 }),
    url: webUrl(body.url ?? current.url ?? ''),
    policy: oneOf(body.policy ?? current.policy ?? 'ask', ['ask', 'auto'], 'atualização'),
    icon: iconData(body.icon ?? current.icon ?? ''),
    groupIds: body.groupIds === undefined ? null : checkGroups(org, body.groupIds),
  });
  const nameTaken = (org, name, id = '') => {
    if (db.get('SELECT 1 FROM apps WHERE org_id=? AND name=? AND id<>?', org.id, name, id)) fail(409, 'Já existe um app com esse nome.');
  };
  route('POST', '/api/admin/orgs/:slug/apps', ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const f = appFields(org, body);
    nameTaken(org, f.name);
    const id = db.id();
    db.tx(() => {
      db.run('INSERT INTO apps VALUES (?,?,?,?,?,?,?,?)', id, org.id, f.name, f.description, f.category, f.url, f.policy, f.icon);
      setAppGroups(id, f.groupIds ?? []);
    });
    return { id };
  });
  route('PATCH', '/api/admin/orgs/:slug/apps/:id', ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const app = orgItem('apps', org, params.id, 'App');
    const f = appFields(org, body, app);
    nameTaken(org, f.name, app.id);
    db.tx(() => {
      db.run('UPDATE apps SET name=?, description=?, category=?, url=?, policy=?, icon=? WHERE id=?', f.name, f.description, f.category, f.url, f.policy, f.icon, app.id);
      if (f.groupIds) setAppGroups(app.id, f.groupIds);
    });
    return { ok: true };
  });
  route('DELETE', '/api/admin/orgs/:slug/apps/:id', ({ user, params }) => {
    const app = orgItem('apps', adminOrg(user, params.slug), params.id, 'App');
    const hashes = db.all('SELECT DISTINCT sha256 FROM releases WHERE app_id=?', app.id);
    db.run('DELETE FROM apps WHERE id=?', app.id);
    for (const { sha256 } of hashes) {
      if (!db.get('SELECT 1 FROM releases WHERE sha256=?', sha256)) fs.rmSync(path.join(filesDir, sha256), { force: true });
    }
    return { ok: true };
  });

  // O corpo é o próprio arquivo, gravado em disco enquanto chega.
  route('POST', '/api/admin/orgs/:slug/apps/:id/releases', async ({ user, params, query, req }) => {
    const app = orgItem('apps', adminOrg(user, params.slug), params.id, 'App');
    const version = text(query.get('version'), 'versão');
    if (!VERSION_RE.test(version)) fail(400, 'Use uma versão como 1.0.0.');
    const channel = oneOf(query.get('channel') ?? 'stable', ['stable', 'beta'], 'canal');
    const notes = text(query.get('notes') ?? '', 'novidades', { min: 0, max: 2000 });
    const fileName = safeRelativePath(query.get('fileName'), 'nome do arquivo');
    if (fileName.includes('/') || !/\.(exe|zip)$/i.test(fileName)) fail(400, 'Envie um arquivo .exe ou .zip.');
    const entry = /\.exe$/i.test(fileName) ? fileName : safeRelativePath(query.get('entry'), 'arquivo que abre o app dentro do .zip');
    const exists = () => db.get('SELECT 1 FROM releases WHERE app_id=? AND version=?', app.id, version);
    if (exists()) fail(409, `A versão ${version} já existe.`);
    if (Number(req.headers['content-length'] ?? 0) > maxUpload) fail(413, 'Arquivo grande demais.');

    const tmp = path.join(tmpDir, db.id());
    const hash = createHash('sha256');
    let size = 0;
    let magic = Buffer.alloc(0);
    try {
      await pipeline(req, new Transform({
        transform(chunk, _enc, cb) {
          size += chunk.length;
          if (size > maxUpload) return cb(new HttpError(413, 'Arquivo grande demais.'));
          if (magic.length < 2) magic = Buffer.concat([magic, chunk.subarray(0, 2)]).subarray(0, 2);
          hash.update(chunk);
          cb(null, chunk);
        },
      }), fs.createWriteStream(tmp));
      if (magic.toString('latin1') !== (/\.exe$/i.test(fileName) ? 'MZ' : 'PK')) fail(400, 'O conteúdo do arquivo não é um .exe ou .zip válido.');
      if (exists()) fail(409, `A versão ${version} já existe.`);
      const sha256 = hash.digest('hex');
      const id = db.id();
      const dest = path.join(filesDir, sha256);
      if (!fs.existsSync(dest)) fs.renameSync(tmp, dest);
      db.run('INSERT INTO releases VALUES (?,?,?,?,?,?,?,?,?,1,?)', id, app.id, version, channel, notes, fileName, entry, sha256, size, Date.now());
      return { id, version, sha256, size };
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }, { rawBody: true });

  route('PATCH', '/api/admin/orgs/:slug/releases/:id', ({ user, params, body }) => {
    const org = adminOrg(user, params.slug);
    const r = db.get('SELECT r.* FROM releases r JOIN apps a ON a.id=r.app_id WHERE r.id=? AND a.org_id=?', params.id, org.id);
    if (!r) fail(404, 'Versão não encontrada.');
    db.run('UPDATE releases SET active=?, channel=? WHERE id=?',
      (body.active ?? r.active) ? 1 : 0, oneOf(body.channel ?? r.channel, ['stable', 'beta'], 'canal'), r.id);
    return { ok: true };
  });

  // ---------- http ----------
  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 1024 * 1024) fail(413, 'Requisição grande demais.');
      chunks.push(c);
    }
    if (!size) return {};
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      fail(400, 'JSON inválido.');
    }
    return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'JSON inválido.');
  }

  async function handle(req, res) {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && Object.hasOwn(STATIC, url.pathname)) {
      const [file, type] = STATIC[url.pathname];
      res.writeHead(200, { 'content-type': type });
      return res.end(fs.readFileSync(path.join(PUBLIC_DIR, file)));
    }
    for (const r of routes) {
      const match = r.method === req.method && r.re.exec(url.pathname);
      if (!match) continue;
      const ctx = { req, res, params: match.groups ?? {}, query: url.searchParams, ip: req.socket.remoteAddress };
      if (!r.open) {
        const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
        ctx.tokenHash = token && hashToken(token);
        ctx.user = token && db.get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                                    WHERE s.token_hash=? AND s.expires_at>?`, ctx.tokenHash, Date.now());
        if (!ctx.user) fail(401, 'Entre de novo para continuar.');
      }
      if (!r.rawBody && req.method !== 'GET') ctx.body = await readJson(req);
      const out = await r.handler(ctx);
      if (!res.headersSent) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      }
      return;
    }
    fail(404, 'Não encontrado.');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (!err.status) console.error(err);
      res.writeHead(err.status ?? 500, { 'content-type': 'application/json; charset=utf-8', connection: 'close' });
      res.end(JSON.stringify({ error: err.status ? err.message : 'Erro interno do servidor.' }));
    });
  });
  server.requestTimeout = 3600_000; // envios grandes em rede lenta

  return {
    server,
    get setupCode() { return setupCode; },
    close: () => new Promise((resolve) => {
      server.close(() => { db.close(); resolve(); });
      server.closeAllConnections();
    }),
  };
}
