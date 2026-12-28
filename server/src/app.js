import fs from 'node:fs';
import path from 'node:path';
import { createSession, hashPassword, hashToken, loginLimiter, verifyPassword } from './auth.js';
import { toVersions } from './github.js';
import { compareVersions, VERSION_RE } from './version.js';
import { SEED_APPS, SEED_GROUP, SEED_ORG, SEED_RESTRICTED_CATEGORY } from './seed.js';

// Tipos de app, na ordem usada enquanto ninguém escolhe outra no painel.
const KINDS = ['installer', 'portable', 'web'];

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
function repoName(value) {
  if (!value) return '';
  const s = text(value, 'repositório', { max: 200 }).replace(/^https?:\/\/github\.com\//i, '').replace(/(\.git)?\/*$/i, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(s) || s.split('/').some((p) => /^\.+$/.test(p))) fail(400, 'Informe o repositório como dono/nome.');
  return s;
}

// O GitHub é lido no máximo 3 vezes por dia por app. O botão de verificar fura
// essa espera, mas não mais de uma vez por minuto. No resto do tempo vale o que está no banco.
export const SYNC_EVERY = 8 * 3600_000;
const SYNC_GAP = 60_000;
const SYNC_RETRY = 30 * 60_000;
// O launcher funciona sem login: isto limita o que um desconhecido pode gravar ou pedir ao GitHub.
const MAX_MACHINES = 1000;
const FILE_CACHE = 60_000;
// O próprio NextApps também vem das releases do GitHub.
const LAUNCHER_REPO = 'silvaezequias/NextApps';
const LAUNCHER_FILE = { kind: 'installer', asset: 'nextapps-setup', entry: '' };

export function createApp({ db, github, setupCode = '', launcherRepo = LAUNCHER_REPO, now = Date.now }) {
  const limiter = loginLimiter(db);
  const needsSetup = async (on = db) => !(await on.get('SELECT 1 AS x FROM users LIMIT 1'));

  // ---------- consultas ----------
  const membership = (org, user) => db.get('SELECT * FROM memberships WHERE org_id=? AND user_id=?', org.id, user.id);
  const orgsOf = (user) =>
    user.is_owner
      ? db.all(`SELECT id, slug, name, 'admin' AS role FROM orgs ORDER BY name`)
      : db.all(`SELECT o.id, o.slug, o.name, m.role FROM orgs o JOIN memberships m ON m.org_id=o.id
                WHERE m.user_id=? ORDER BY o.name`, user.id);
  const profile = async (user) => ({
    user: { id: user.id, username: user.username, name: user.name, isOwner: Boolean(user.is_owner) },
    orgs: await orgsOf(user),
  });

  // Sem login, ou fora da organização, a pessoa vê os apps abertos a todos. O login só acrescenta.
  const publicOrgs = () => db.all('SELECT id, slug, name FROM orgs ORDER BY name');
  async function viewOrg(user, slug) {
    const org = await db.get('SELECT * FROM orgs WHERE slug=?', slug) ?? fail(404, 'Organização não encontrada.');
    const m = user && await membership(org, user);
    return { org, isAdmin: Boolean(user?.is_owner) || m?.role === 'admin', beta: Boolean(m?.beta) };
  }
  async function orgFor(user, slug) {
    const org = await db.get('SELECT * FROM orgs WHERE slug=?', slug);
    const m = org && await membership(org, user);
    if (!org || (!m && !user.is_owner)) fail(404, 'Organização não encontrada.');
    return { org, isAdmin: Boolean(user.is_owner) || m?.role === 'admin', beta: Boolean(m?.beta) };
  }
  async function adminOrg(user, slug) {
    const ctx = await orgFor(user, slug);
    if (!ctx.isAdmin) fail(403, 'Só administradores da organização podem fazer isso.');
    return ctx.org;
  }
  // App sem grupo é visível para todos da organização.
  const visibleApps = (ctx, user) => db.all(`SELECT a.* FROM apps a WHERE a.org_id=? AND (?=1
      OR NOT EXISTS (SELECT 1 FROM app_groups g WHERE g.app_id=a.id)
      OR EXISTS (SELECT 1 FROM app_groups g JOIN group_users u ON u.group_id=g.group_id WHERE g.app_id=a.id AND u.user_id=?))
    ORDER BY a.category, a.name`, ctx.org.id, ctx.isAdmin ? 1 : 0, user?.id ?? '');
  async function releasesByApp(org, filter = () => true) {
    const rows = await db.all('SELECT r.* FROM releases r JOIN apps a ON a.id=r.app_id WHERE a.org_id=?', org.id);
    return Map.groupBy(rows.filter(filter).sort((a, b) => compareVersions(b.version, a.version)), (r) => r.app_id);
  }
  const offered = (ctx) => (r) => r.active === 1 && (r.channel === 'stable' || ctx.beta);
  const releaseView = (r) => ({
    id: r.id, version: r.version, channel: r.channel, notes: r.notes, fileName: r.file_name,
    entry: r.entry, sha256: r.sha256, size: r.size, createdAt: r.created_at,
  });
  const orgItem = async (table, org, id, label) =>
    await db.get(`SELECT * FROM ${table} WHERE id=? AND org_id=?`, id, org.id) ?? fail(404, `${label} não encontrado.`);

  // Ordem escolhida no painel. O que ela não cita vai depois: tipos na ordem padrão e categorias em ordem alfabética.
  const orderOf = (org) => {
    const kinds = JSON.parse(org.kind_order);
    return { categories: JSON.parse(org.category_order), kinds: [...kinds, ...KINDS.filter((k) => !kinds.includes(k))] };
  };

  async function catalogOf(ctx, user) {
    const [visible, releases] = [await visibleApps(ctx, user), await releasesByApp(ctx.org, offered(ctx))];
    const apps = visible
      .map((app) => ({
        id: app.id, name: app.name, description: app.description, category: app.category,
        url: app.url, policy: app.policy, icon: app.icon, kind: app.kind, action: app.action, product: app.product, installArgs: app.install_args,
        releases: app.url ? [] : (releases.get(app.id) ?? []).map(releaseView),
      }))
      .filter((app) => app.url || app.releases.length);
    return { org: { id: ctx.org.id, slug: ctx.org.slug, name: ctx.org.name }, order: orderOf(ctx.org), apps };
  }

  async function saveMachine(org, user, body) {
    const machineId = text(body.machineId, 'máquina', { max: 64 });
    const hostname = text(body.hostname, 'nome da máquina', { max: 100 });
    const known = new Set((await db.all('SELECT id FROM apps WHERE org_id=?', org.id)).map((a) => a.id));
    const installs = (Array.isArray(body.installs) ? body.installs : [])
      .filter((i) => known.has(i?.appId) && VERSION_RE.test(i?.version))
      .slice(0, 500)
      .map((i) => ({ appId: i.appId, version: i.version }));
    const launcher = VERSION_RE.test(body.launcher) ? body.launcher : '';
    if (!(await db.get('SELECT 1 AS x FROM machines WHERE org_id=? AND machine_id=?', org.id, machineId))) {
      const { n } = await db.get('SELECT COUNT(*)::int AS n FROM machines WHERE org_id=?', org.id);
      if (n >= MAX_MACHINES) return;
    }
    await db.run(`INSERT INTO machines (org_id,machine_id,hostname,username,installs,seen_at,launcher) VALUES (?,?,?,?,?,?,?)
            ON CONFLICT (org_id, machine_id) DO UPDATE SET hostname=excluded.hostname, username=excluded.username,
            installs=excluded.installs, seen_at=excluded.seen_at, launcher=excluded.launcher`,
      org.id, machineId, hostname, user?.username ?? '', JSON.stringify(installs), now(), launcher);
  }

  async function checkGroups(org, ids) {
    if (!Array.isArray(ids)) fail(400, 'Lista de grupos inválida.');
    const unique = [...new Set(ids.map(String))];
    for (const id of unique) await orgItem('groups', org, id, 'Grupo');
    return unique;
  }
  async function setAppGroups(on, appId, ids) {
    await on.run('DELETE FROM app_groups WHERE app_id=?', appId);
    for (const g of ids) await on.run('INSERT INTO app_groups VALUES (?,?)', appId, g);
  }
  async function setUserGroups(on, org, userId, ids) {
    await on.run('DELETE FROM group_users WHERE user_id=? AND group_id IN (SELECT id FROM groups WHERE org_id=?)', userId, org.id);
    for (const g of ids) await on.run('INSERT INTO group_users VALUES (?,?)', g, userId);
  }

  // ---------- versões no GitHub ----------
  async function syncApp(app) {
    try {
      const { changed, etag, list } = await github.releases(app.repo, app.etag);
      if (!changed) return await db.run(`UPDATE apps SET sync_error='' WHERE id=? AND etag=?`, app.id, app.etag);
      const { versions, problems } = toVersions(list, app);
      await db.tx(async (tx) => {
        for (const v of versions) {
          await tx.run(`INSERT INTO releases (id,app_id,version,channel,notes,file_name,entry,sha256,size,asset_id,created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (app_id, version) DO UPDATE SET channel=excluded.channel, notes=excluded.notes,
              file_name=excluded.file_name, entry=excluded.entry, sha256=excluded.sha256, size=excluded.size, asset_id=excluded.asset_id,
              created_at=excluded.created_at`,
          db.id(), app.id, v.version, v.channel, v.notes, v.fileName, v.entry, v.sha256, v.size, v.assetId, v.createdAt);
        }
        await tx.run('DELETE FROM releases WHERE app_id=? AND NOT (version = ANY(?::text[]))', app.id, versions.map((v) => v.version));
        // Com problema não guarda o etag: a próxima leitura refaz a conta e mantém o aviso.
        await tx.run('UPDATE apps SET etag=?, sync_error=? WHERE id=?', problems.length ? '' : etag, problems.slice(0, 5).join('; '), app.id);
      });
    } catch (e) {
      console.error(`GitHub (${app.name}):`, e.message);
      await db.run('UPDATE apps SET sync_error=?, synced_at=? WHERE id=?', e.message.slice(0, 300), now() - SYNC_EVERY + SYNC_RETRY, app.id);
    }
  }
  // O UPDATE reserva a leitura: com vários pedidos ao mesmo tempo, só um vai ao GitHub.
  async function syncOrg(org, force) {
    const due = await db.all(`UPDATE apps SET synced_at=? WHERE org_id=? AND repo<>'' AND synced_at<=? RETURNING *`,
      now(), org.id, now() - (force ? SYNC_GAP : SYNC_EVERY));
    await Promise.all(due.map(syncApp));
  }
  async function syncNow(id) {
    const app = await db.get(`UPDATE apps SET synced_at=? WHERE id=? AND repo<>'' RETURNING *`, now(), id);
    if (app) await syncApp(app);
    return (await db.get('SELECT sync_error FROM apps WHERE id=?', id)).sync_error;
  }

  // Versões do próprio launcher, com os mesmos limites de leitura dos apps.
  async function syncLauncher(force) {
    const row = await db.get('UPDATE launcher SET synced_at=? WHERE id=1 AND synced_at<=? RETURNING *', now(), now() - (force ? SYNC_GAP : SYNC_EVERY));
    if (!row) return;
    try {
      const { changed, etag, list } = await github.releases(launcherRepo, row.etag);
      if (!changed) return await db.run(`UPDATE launcher SET sync_error='' WHERE id=1`);
      const { versions, problems } = toVersions(list, LAUNCHER_FILE);
      versions.sort((a, b) => compareVersions(b.version, a.version));
      await db.run('UPDATE launcher SET etag=?, sync_error=?, versions=? WHERE id=1',
        problems.length ? '' : etag, problems.slice(0, 5).join('; '), JSON.stringify(versions));
    } catch (e) {
      console.error('GitHub (NextApps):', e.message);
      await db.run('UPDATE launcher SET sync_error=?, synced_at=? WHERE id=1', e.message.slice(0, 300), now() - SYNC_EVERY + SYNC_RETRY);
    }
  }
  const launcherRow = async () => {
    const row = await db.get('SELECT * FROM launcher WHERE id=1');
    return { ...row, versions: JSON.parse(row.versions) };
  };
  // A mais nova que a pessoa pode receber: beta só para quem recebe beta.
  async function launcherFor(beta) {
    const v = (await launcherRow()).versions.find((x) => x.channel === 'stable' || beta);
    return v ? { version: v.version, sha256: v.sha256, size: v.size, notes: v.notes ?? '', createdAt: v.createdAt } : null;
  }

  // Endereço temporário do arquivo no GitHub. Pedidos repetidos usam o mesmo, para não gastar o limite da chave.
  const files = new Map();
  async function fileUrl(name, repo, assetId) {
    const key = `${repo}/${assetId}`;
    const saved = files.get(key);
    if (saved?.until > now()) return { url: saved.url };
    try {
      const url = await github.assetUrl(repo, assetId);
      files.set(key, { url, until: now() + FILE_CACHE });
      return { url };
    } catch (e) {
      console.error(`GitHub (${name}):`, e.message);
      return fail(502, 'Não foi possível buscar o arquivo no GitHub. Tente de novo em instantes.');
    }
  }

  // ---------- rotas ----------
  const routes = [];
  const route = (method, pattern, handler, opts = {}) =>
    routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler, ...opts });

  route('GET', '/api/status', async () => ({ name: 'NextApps', needsSetup: await needsSetup() }), { open: true });

  route('POST', '/api/setup', async ({ body, ip }) => {
    if (!(await needsSetup())) fail(409, 'O NextApps já foi configurado.');
    if (!setupCode) fail(503, 'Defina a variável SETUP_CODE no servidor antes de configurar.');
    const key = `setup|${ip}`;
    if (await limiter.blocked(key)) fail(429, 'Muitas tentativas. Espere um minuto.');
    if (String(body.code ?? '').trim().toUpperCase() !== setupCode.trim().toUpperCase()) {
      await limiter.fail(key);
      fail(403, 'Código de configuração incorreto.');
    }
    const user = { id: db.id(), username: username(body.username), name: text(body.name, 'nome'), is_owner: 1 };
    const hash = await hashPassword(password(body.password));
    await db.tx(async (tx) => {
      await tx.run('LOCK TABLE users IN EXCLUSIVE MODE');
      if (!(await needsSetup(tx))) fail(409, 'O NextApps já foi configurado.');
      await tx.run('INSERT INTO users VALUES (?,?,?,?,1)', user.id, user.username, user.name, hash);
      const orgId = db.id();
      const groupId = db.id();
      await tx.run('INSERT INTO orgs VALUES (?,?,?)', orgId, SEED_ORG.slug, SEED_ORG.name);
      await tx.run(`INSERT INTO memberships VALUES (?,?,'admin',0)`, orgId, user.id);
      await tx.run('INSERT INTO groups VALUES (?,?,?)', groupId, orgId, SEED_GROUP);
      for (const [category, name, description] of SEED_APPS) {
        const id = db.id();
        await tx.run('INSERT INTO apps (id,org_id,name,description,category,icon) VALUES (?,?,?,?,?,?)', id, orgId, name, description, category, seedIcon(name));
        if (category === SEED_RESTRICTED_CATEGORY) await setAppGroups(tx, id, [groupId]);
      }
    });
    return { token: await createSession(db, user.id), ...await profile(user) };
  }, { open: true });

  route('POST', '/api/login', async ({ body, ip }) => {
    const name = String(body.username ?? '').trim().toLowerCase().slice(0, 60);
    const key = `${ip}|${name}`;
    if (await limiter.blocked(key)) fail(429, 'Muitas tentativas. Espere um minuto e tente de novo.');
    const user = await db.get('SELECT * FROM users WHERE username=?', name);
    if (!(await verifyPassword(String(body.password ?? '').slice(0, 200), user?.password))) {
      await limiter.fail(key);
      fail(401, 'Usuário ou senha incorretos.');
    }
    await limiter.reset(key);
    return { token: await createSession(db, user.id), ...await profile(user) };
  }, { open: true });

  route('POST', '/api/logout', async ({ tokenHash }) => {
    await db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash);
    return { ok: true };
  });
  route('GET', '/api/me', ({ user }) => profile(user));

  // Tudo o que o launcher precisa em uma única chamada: organizações, catálogo da escolhida e inventário da máquina.
  route('POST', '/api/check', async ({ user, body }) => {
    const orgs = await publicOrgs();
    const isAdmin = Boolean(user) && (await orgsOf(user)).some((o) => o.role === 'admin');
    const me = { user: user ? { username: user.username, name: user.name, isAdmin } : null, orgs };
    const force = body.force === true;
    const slug = orgs.find((o) => o.slug === body.org)?.slug;
    if (!slug) {
      await syncLauncher(force);
      return { ...me, catalog: null, launcher: await launcherFor(false) };
    }
    const ctx = await viewOrg(user, slug);
    await Promise.all([syncOrg(ctx.org, force), syncLauncher(force)]);
    await saveMachine(ctx.org, user, body);
    return { ...me, catalog: await catalogOf(ctx, user), launcher: await launcherFor(ctx.beta) };
  }, { guest: true });

  route('GET', '/api/launcher/:version/file', async ({ params }) => {
    const v = (await launcherRow()).versions.find((x) => x.version === params.version);
    if (!v) fail(404, 'Versão não encontrada.');
    return fileUrl('NextApps', launcherRepo, v.assetId);
  }, { guest: true });

  route('POST', '/api/orgs/:slug/report', async ({ user, params, body }) => {
    await saveMachine((await viewOrg(user, params.slug)).org, user, body);
    return { ok: true };
  }, { guest: true });

  // Devolve um endereço temporário. O arquivo vai do GitHub direto para a máquina, sem passar por aqui.
  route('GET', '/api/orgs/:slug/releases/:id/file', async ({ user, params }) => {
    const ctx = await viewOrg(user, params.slug);
    const r = await db.get('SELECT * FROM releases WHERE id=?', params.id);
    const app = r && offered(ctx)(r) && (await visibleApps(ctx, user)).find((a) => a.id === r.app_id);
    if (!app) fail(404, 'Versão não encontrada.');
    return fileUrl(app.name, app.repo, r.asset_id);
  }, { guest: true });

  // ---------- administração ----------
  route('POST', '/api/admin/orgs', async ({ user, body }) => {
    if (!user.is_owner) fail(403, 'Só o dono do NextApps pode criar organizações.');
    const name = text(body.name, 'nome da organização', { max: 100 });
    const slug = slugify(name) || fail(400, 'Use um nome com letras ou números.');
    if (await db.get('SELECT 1 AS x FROM orgs WHERE slug=?', slug)) fail(409, 'Já existe uma organização com esse nome.');
    const id = db.id();
    await db.tx(async (tx) => {
      await tx.run('INSERT INTO orgs VALUES (?,?,?)', id, slug, name);
      await tx.run(`INSERT INTO memberships VALUES (?,?,'admin',0)`, id, user.id);
    });
    return { id, slug, name };
  });

  route('GET', '/api/admin/orgs/:slug', async ({ user, params }) => {
    const org = await adminOrg(user, params.slug);
    const idsBy = (rows, key) => (id) => rows.filter((r) => r[key] === id).map((r) => r.group_id);
    const groups = await db.all('SELECT id, name FROM groups WHERE org_id=? ORDER BY name', org.id);
    const groupsOfUser = idsBy(await db.all('SELECT x.* FROM group_users x JOIN groups g ON g.id=x.group_id WHERE g.org_id=?', org.id), 'user_id');
    const groupsOfApp = idsBy(await db.all('SELECT x.* FROM app_groups x JOIN groups g ON g.id=x.group_id WHERE g.org_id=?', org.id), 'app_id');
    const releases = await releasesByApp(org);
    const launcher = await launcherRow();
    const members = await db.all(`SELECT u.id, u.username, u.name, u.is_owner, m.role, m.beta FROM memberships m
                                  JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY u.name`, org.id);
    return {
      org: { id: org.id, slug: org.slug, name: org.name }, order: orderOf(org), groups,
      launcher: { version: launcher.versions.find((v) => v.channel === 'stable')?.version ?? '', syncedAt: launcher.synced_at, syncError: launcher.sync_error },
      members: members.map((m) => ({
        id: m.id, username: m.username, name: m.name, isOwner: Boolean(m.is_owner), role: m.role, beta: Boolean(m.beta), groupIds: groupsOfUser(m.id),
      })),
      apps: (await db.all('SELECT * FROM apps WHERE org_id=? ORDER BY category, name', org.id)).map((a) => ({
        id: a.id, name: a.name, description: a.description, category: a.category, url: a.url, policy: a.policy, icon: a.icon,
        repo: a.repo, asset: a.asset, entry: a.entry, kind: a.kind, action: a.action, product: a.product, installArgs: a.install_args, syncedAt: a.synced_at, syncError: a.sync_error, groupIds: groupsOfApp(a.id),
        releases: (releases.get(a.id) ?? []).map((r) => ({ ...releaseView(r), active: Boolean(r.active) })),
      })),
      machines: (await db.all('SELECT * FROM machines WHERE org_id=? ORDER BY hostname', org.id))
        .map((m) => ({ hostname: m.hostname, username: m.username, seenAt: m.seen_at, launcher: m.launcher, installs: JSON.parse(m.installs) })),
    };
  });
  route('PATCH', '/api/admin/orgs/:slug/order', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const list = (value, label, check) => {
      if (!Array.isArray(value) || value.length > 200) fail(400, `Lista inválida: ${label}.`);
      return JSON.stringify([...new Set(value.map(check))]);
    };
    await db.run('UPDATE orgs SET category_order=?, kind_order=? WHERE id=?',
      list(body.categories, 'categorias', (c) => text(c, 'categoria', { min: 0, max: 60 })),
      list(body.kinds, 'tipos', (k) => oneOf(k, KINDS, 'tipo')), org.id);
    return { ok: true };
  });
  route('POST', '/api/admin/orgs/:slug/sync', async ({ user, params }) => {
    await Promise.all([syncOrg(await adminOrg(user, params.slug), true), syncLauncher(true)]);
    return { ok: true };
  });

  route('POST', '/api/admin/orgs/:slug/groups', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const name = text(body.name, 'nome do grupo', { max: 60 });
    if (await db.get('SELECT 1 AS x FROM groups WHERE org_id=? AND name=?', org.id, name)) fail(409, 'Já existe um grupo com esse nome.');
    const id = db.id();
    await db.run('INSERT INTO groups VALUES (?,?,?)', id, org.id, name);
    return { id, name };
  });
  route('DELETE', '/api/admin/orgs/:slug/groups/:id', async ({ user, params }) => {
    const group = await orgItem('groups', await adminOrg(user, params.slug), params.id, 'Grupo');
    // App sem grupo é visível para todos: excluir o grupo abriria o acesso sem querer.
    if (await db.get('SELECT 1 AS x FROM app_groups WHERE group_id=?', group.id)) fail(409, 'Há apps restritos a este grupo. Mude o acesso deles antes de excluir.');
    await db.run('DELETE FROM groups WHERE id=?', group.id);
    return { ok: true };
  });

  route('POST', '/api/admin/orgs/:slug/members', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const name = username(body.username);
    const role = oneOf(body.role ?? 'member', ['admin', 'member'], 'papel');
    const groupIds = await checkGroups(org, body.groupIds ?? []);
    const existing = await db.get('SELECT * FROM users WHERE username=?', name);
    if (existing && await membership(org, existing)) fail(409, 'Essa pessoa já está na organização.');
    if (existing && !user.is_owner) fail(409, 'Esse usuário já existe. Peça ao dono do NextApps para adicioná-lo.');
    const id = existing?.id ?? db.id();
    const hash = existing ? null : await hashPassword(password(body.password));
    const fullName = existing ? null : text(body.name, 'nome');
    await db.tx(async (tx) => {
      if (!existing) await tx.run('INSERT INTO users VALUES (?,?,?,?,0)', id, name, fullName, hash);
      await tx.run('INSERT INTO memberships VALUES (?,?,?,?)', org.id, id, role, body.beta ? 1 : 0);
      await setUserGroups(tx, org, id, groupIds);
    });
    return { id };
  });

  route('PATCH', '/api/admin/orgs/:slug/members/:id', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const target = await db.get('SELECT * FROM users WHERE id=?', params.id);
    const m = target && await membership(org, target);
    if (!m) fail(404, 'Pessoa não encontrada.');
    const role = oneOf(body.role ?? m.role, ['admin', 'member'], 'papel');
    if (target.id === user.id && role !== m.role) fail(409, 'Você não pode mudar o seu próprio papel.');
    const groupIds = body.groupIds === undefined ? null : await checkGroups(org, body.groupIds);
    let hash = null;
    if (body.password) {
      // Trocar a senha dá acesso a todas as organizações da pessoa.
      const elsewhere = await db.get('SELECT 1 AS x FROM memberships WHERE user_id=? AND org_id<>?', target.id, org.id);
      if (!user.is_owner && (target.is_owner || elsewhere)) fail(403, 'Só o dono do NextApps pode trocar a senha desta pessoa.');
      hash = await hashPassword(password(body.password));
    }
    await db.tx(async (tx) => {
      await tx.run('UPDATE memberships SET role=?, beta=? WHERE org_id=? AND user_id=?', role, (body.beta ?? m.beta) ? 1 : 0, org.id, target.id);
      if (groupIds) await setUserGroups(tx, org, target.id, groupIds);
      if (hash) {
        await tx.run('UPDATE users SET password=? WHERE id=?', hash, target.id);
        await tx.run('DELETE FROM sessions WHERE user_id=?', target.id);
      }
    });
    return { ok: true };
  });

  route('DELETE', '/api/admin/orgs/:slug/members/:id', async ({ user, params }) => {
    const org = await adminOrg(user, params.slug);
    if (params.id === user.id) fail(409, 'Você não pode remover a si mesmo.');
    await db.tx(async (tx) => {
      await setUserGroups(tx, org, params.id, []);
      await tx.run('DELETE FROM memberships WHERE org_id=? AND user_id=?', org.id, params.id);
    });
    return { ok: true };
  });

  async function appFields(user, org, body, current = {}) {
    const f = {
      name: text(body.name ?? current.name, 'nome do app', { max: 80 }),
      description: text(body.description ?? current.description ?? '', 'descrição', { min: 0, max: 500 }),
      category: text(body.category ?? current.category ?? '', 'categoria', { min: 0, max: 60 }),
      url: webUrl(body.url ?? current.url ?? ''),
      policy: oneOf(body.policy ?? current.policy ?? 'auto', ['ask', 'auto'], 'atualização'),
      icon: iconData(body.icon ?? current.icon ?? ''),
      repo: repoName(body.repo ?? current.repo ?? ''),
      asset: text(body.asset ?? current.asset ?? '', 'nome do arquivo', { min: 0, max: 100 }),
      entry: (body.entry ?? current.entry) ? safeRelativePath(body.entry ?? current.entry, 'arquivo que abre o app') : '',
      kind: oneOf(body.kind ?? current.kind ?? 'portable', ['portable', 'installer'], 'tipo'),
      action: oneOf(body.action ?? current.action ?? 'install', ['install', 'run'], 'botão principal'),
      product: text(body.product ?? current.product ?? '', 'nome no Windows', { min: 0, max: 200 }),
      installArgs: text(body.installArgs ?? current.install_args ?? '', 'opções do instalador', { min: 0, max: 200 }),
      groupIds: body.groupIds === undefined ? null : await checkGroups(org, body.groupIds),
    };
    // Só dá para rodar sem instalar o que é um arquivo avulso.
    if (f.kind === 'installer' || f.url) f.action = 'install';
    if (f.kind === 'installer' && !f.product) fail(400, 'Informe o nome que o programa tem em Aplicativos instalados do Windows.');
    if (f.url && f.repo) fail(400, 'Preencha o link ou o repositório, não os dois.');
    // A chave do GitHub é uma só para todas as organizações: outro administrador poderia ler um repositório alheio.
    if (f.repo !== (current.repo ?? '') && !user.is_owner) fail(403, 'Só o dono do NextApps pode ligar um app a um repositório.');
    if (await db.get('SELECT 1 AS x FROM apps WHERE org_id=? AND name=? AND id<>?', org.id, f.name, current.id ?? '')) fail(409, 'Já existe um app com esse nome.');
    return f;
  }
  route('POST', '/api/admin/orgs/:slug/apps', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const f = await appFields(user, org, body);
    const id = db.id();
    await db.tx(async (tx) => {
      await tx.run('INSERT INTO apps (id,org_id,name,description,category,url,policy,icon,repo,asset,entry,kind,action,product,install_args) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, org.id, f.name, f.description, f.category, f.url, f.policy, f.icon, f.repo, f.asset, f.entry, f.kind, f.action, f.product, f.installArgs);
      await setAppGroups(tx, id, f.groupIds ?? []);
    });
    return { id, syncError: await syncNow(id) };
  });
  route('PATCH', '/api/admin/orgs/:slug/apps/:id', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const app = await orgItem('apps', org, params.id, 'App');
    const f = await appFields(user, org, body, app);
    const moved = f.repo !== app.repo;
    const reread = moved || f.asset !== app.asset || f.entry !== app.entry || f.kind !== app.kind;
    await db.tx(async (tx) => {
      await tx.run('UPDATE apps SET name=?, description=?, category=?, url=?, policy=?, icon=?, repo=?, asset=?, entry=?, kind=?, action=?, product=?, install_args=? WHERE id=?',
        f.name, f.description, f.category, f.url, f.policy, f.icon, f.repo, f.asset, f.entry, f.kind, f.action, f.product, f.installArgs, app.id);
      if (f.groupIds) await setAppGroups(tx, app.id, f.groupIds);
      if (reread) await tx.run(`UPDATE apps SET etag='', sync_error='' WHERE id=?`, app.id);
      if (moved) await tx.run('DELETE FROM releases WHERE app_id=?', app.id);
    });
    return { ok: true, syncError: reread ? await syncNow(app.id) : '' };
  });
  route('DELETE', '/api/admin/orgs/:slug/apps/:id', async ({ user, params }) => {
    const app = await orgItem('apps', await adminOrg(user, params.slug), params.id, 'App');
    await db.run('DELETE FROM apps WHERE id=?', app.id);
    return { ok: true };
  });

  // Retirar uma versão vale só no NextApps: a release continua no GitHub.
  route('PATCH', '/api/admin/orgs/:slug/releases/:id', async ({ user, params, body }) => {
    const org = await adminOrg(user, params.slug);
    const r = await db.get('SELECT r.* FROM releases r JOIN apps a ON a.id=r.app_id WHERE r.id=? AND a.org_id=?', params.id, org.id);
    if (!r) fail(404, 'Versão não encontrada.');
    await db.run('UPDATE releases SET active=? WHERE id=?', body.active ? 1 : 0, r.id);
    return { ok: true };
  });

  // ---------- http ----------
  async function readJson(request) {
    const raw = await request.text();
    if (raw.length > 1024 * 1024) fail(413, 'Requisição grande demais.');
    if (!raw) return {};
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      fail(400, 'JSON inválido.');
    }
    return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'JSON inválido.');
  }

  async function handle(request, ip) {
    const { pathname } = new URL(request.url);
    for (const r of routes) {
      const match = r.method === request.method && r.re.exec(pathname);
      if (!match) continue;
      const ctx = { params: match.groups ?? {}, ip };
      if (!r.open) {
        const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
        ctx.tokenHash = token && hashToken(token);
        ctx.user = token && await db.get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                                          WHERE s.token_hash=? AND s.expires_at>?`, ctx.tokenHash, Date.now());
        // Rotas "guest" aceitam quem não entrou, mas uma sessão vencida é avisada.
        if (!ctx.user && (token || !r.guest)) fail(401, 'Entre de novo para continuar.');
      }
      if (request.method !== 'GET') ctx.body = await readJson(request);
      return r.handler(ctx);
    }
    return fail(404, 'Não encontrado.');
  }

  // Requisição e resposta no padrão da web: o mesmo código atende na Vercel e no servidor local.
  return async function fetchHandler(request, ip = '') {
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    try {
      return Response.json(await handle(request, ip), { headers });
    } catch (err) {
      if (!err.status) console.error(err);
      return Response.json({ error: err.status ? err.message : 'Erro interno do servidor.' }, { status: err.status ?? 500, headers });
    }
  };
}
