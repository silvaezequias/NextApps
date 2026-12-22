// Regras do launcher sem nada de Electron, para poderem ser testadas direto no Node.
//
// Em disco:  <root>/config.json  servidor, sessão e máquina
//            <root>/state.json   o que está instalado
//            <root>/catalog.json última resposta do servidor (cache)
//            <root>/apps/<org>/<app>/<versão>/   uma pasta por versão
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { compareVersions, VERSION_RE } from './version.js';

const run = promisify(execFile);
// Consulta o servidor no máximo 3 vezes por dia. Fora disso, vale o catálogo guardado ou o botão de verificar.
const CHECK_EVERY = 8 * 3600_000;
const RETRY_ERROR = 3600_000;
const RETRY_OFFLINE = 15 * 60_000;
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+|[a-z0-9.-]+\.(local|lan))$/i;

export function normalizeServerUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) throw new Error('Informe o endereço do servidor.');
  if (!/^https?:\/\//i.test(s)) {
    const host = s.split(/[:/]/)[0];
    s = `${PRIVATE_HOST.test(host) ? 'http' : 'https'}://${s}`;
  }
  if (!URL.canParse(s)) throw new Error('Endereço do servidor inválido.');
  const url = new URL(s);
  // Senhas e programas passam por aqui: fora da rede local, só com HTTPS.
  if (url.protocol === 'http:' && !PRIVATE_HOST.test(url.hostname)) throw new Error('Fora da rede local, o servidor precisa usar https://.');
  return url.origin;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    if (e instanceof SyntaxError) {
      fs.renameSync(file, `${file}.corrompido`);
      return fallback;
    }
    throw e;
  }
}
function writeJson(file, value) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}
function resolveInside(dir, relative) {
  const full = path.resolve(dir, relative);
  if (!full.startsWith(dir + path.sep)) throw new Error('O pacote aponta para fora da própria pasta.');
  return full;
}
function assertApp(app) {
  if (!UUID_RE.test(app.id)) throw new Error('O servidor enviou um app inválido.');
}

// O que fazer com um app, dado o que está instalado e o que o servidor oferece.
export function updateFor(install, releases) {
  const latest = releases[0];
  if (!install || !latest || latest.version === install.version) return null;
  // A versão instalada foi retirada pelo administrador: vai para a melhor disponível, mesmo que seja anterior.
  if (!releases.some((r) => r.version === install.version)) return latest;
  if (latest.version === install.skip) return null; // o usuário voltou desta versão de propósito
  return compareVersions(latest.version, install.version) > 0 ? latest : null;
}

export class Launcher {
  constructor({ root, fetch = globalThis.fetch, protect = (s) => s, unprotect = (s) => s, onProgress = () => {} }) {
    Object.assign(this, { root, fetch, protect, unprotect, onProgress });
    this.appsDir = path.join(root, 'apps');
    this.tmpDir = path.join(root, 'tmp');
    fs.rmSync(this.tmpDir, { recursive: true, force: true });
    fs.mkdirSync(this.appsDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });
    this.config = readJson(path.join(root, 'config.json'), {});
    this.state = readJson(path.join(root, 'state.json'), { installs: {} });
    if (!this.config.machineId) {
      this.config.machineId = randomUUID();
      this.saveConfig();
    }
    try {
      this.token = this.config.token ? this.unprotect(this.config.token) : null;
    } catch {
      this.token = null;
    }
    // O cache só vale para a organização em que foi gravado.
    const saved = this.token ? readJson(path.join(root, 'catalog.json'), null) : null;
    this.catalog = saved?.org?.slug === this.config.org ? saved : null;
    this.offline = false;
    this.busy = new Set();
    for (const key of Object.keys(this.state.installs)) this.cleanup(key);
  }

  saveConfig() { writeJson(path.join(this.root, 'config.json'), this.config); }
  saveState() { writeJson(path.join(this.root, 'state.json'), this.state); }
  setCatalog(catalog) {
    this.catalog = catalog;
    if (catalog) writeJson(path.join(this.root, 'catalog.json'), catalog);
    else fs.rmSync(path.join(this.root, 'catalog.json'), { force: true });
  }

  // ---------- servidor ----------
  async request(pathname, { method = 'GET', body, server = this.config.server, token = this.token } = {}) {
    let res;
    try {
      res = await this.fetch(server + pathname, {
        method,
        headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw Object.assign(new Error('Não foi possível falar com o servidor. Confira o endereço e a rede.'), { offline: true, unreachable: true });
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && token) this.forgetSession();
      throw Object.assign(new Error(data.error ?? `O servidor respondeu com erro ${res.status}.`), { offline: res.status >= 502 });
    }
    return res;
  }
  json = async (...args) => (await this.request(...args)).json();

  forgetSession() {
    this.token = null;
    this.setCatalog(null);
    delete this.config.token;
    delete this.config.nextCheck;
    this.saveConfig();
  }

  async login({ server, username, password }) {
    const origin = normalizeServerUrl(server);
    const data = await this.json('/api/login', { method: 'POST', body: { username, password }, server: origin, token: null });
    this.token = data.token;
    Object.assign(this.config, { server: origin, username: data.user.username, token: this.protect(data.token) });
    this.setProfile(data);
    await this.refresh();
  }
  setProfile({ user, orgs }) {
    this.config.name = user.name;
    this.config.orgs = orgs.filter((o) => UUID_RE.test(o.id));
    if (!orgs.some((o) => o.slug === this.config.org)) this.config.org = orgs[0]?.slug ?? null;
    this.saveConfig();
  }
  async logout() {
    await this.request('/api/logout', { method: 'POST' }).catch(() => {});
    this.forgetSession();
  }
  async selectOrg(slug) {
    if (!this.config.orgs?.some((o) => o.slug === slug)) throw new Error('Organização não encontrada.');
    this.config.org = slug;
    this.setCatalog(null);
    this.saveConfig();
    await this.refresh();
  }
  get org() { return this.config.orgs?.find((o) => o.slug === this.config.org); }

  // Se o relógio do computador voltou no tempo, a espera guardada não vale.
  get due() {
    const wait = (this.config.nextCheck ?? 0) - Date.now();
    return Boolean(this.token) && (wait <= 0 || wait > CHECK_EVERY);
  }
  scheduleCheck(wait) {
    this.config.nextCheck = Date.now() + wait;
    this.saveConfig();
  }

  // Uma única chamada traz perfil e catálogo e conta o que está instalado aqui.
  // Com "force" (botão de verificar), o servidor também relê o GitHub.
  async refresh({ force = false } = {}) {
    if (!this.token) return;
    const slug = this.config.org;
    try {
      const { catalog, ...profile } = await this.json('/api/check', { method: 'POST', body: { org: slug, force, ...this.machine() } });
      if (slug !== this.config.org) return; // trocou de organização enquanto esperava
      this.setProfile(profile);
      this.setCatalog(catalog);
      this.offline = false;
      this.config.checkedAt = Date.now();
      this.scheduleCheck(CHECK_EVERY);
    } catch (e) {
      if (this.token) this.scheduleCheck(e.unreachable ? RETRY_OFFLINE : RETRY_ERROR);
      if (!e.offline) throw e;
      this.offline = true;
    }
  }
  machine() {
    const installs = Object.values(this.state.installs)
      .filter((i) => i.orgId === this.org?.id)
      .map((i) => ({ appId: i.appId, version: i.version }));
    return { machineId: this.config.machineId, hostname: os.hostname(), installs };
  }
  // Atualiza o inventário do administrador logo depois de instalar, voltar ou remover.
  async report() {
    if (this.org) await this.request(`/api/orgs/${this.org.slug}/report`, { method: 'POST', body: this.machine() }).catch(() => {});
  }

  // ---------- instalação ----------
  key(appId) { return `${this.org?.id}/${appId}`; }
  install(appId) { return this.state.installs[this.key(appId)]; }
  versionDir(key, version) { return path.join(this.appsDir, ...key.split('/'), version); }
  catalogApp(appId) {
    const app = this.catalog?.apps.find((a) => a.id === appId);
    if (!app) throw new Error('Este app não está disponível no catálogo agora.');
    return app;
  }

  async exclusive(key, fn) {
    if (this.busy.has(key)) throw new Error('Já existe uma operação em andamento neste app.');
    this.busy.add(key);
    try {
      return await fn();
    } finally {
      this.busy.delete(key);
    }
  }

  async download(release, file, onProgress) {
    // O servidor dá um endereço temporário, e o arquivo vem direto do GitHub. A sessão não vai junto.
    const { url } = await this.json(`/api/orgs/${this.org.slug}/releases/${encodeURIComponent(release.id)}/file`);
    const res = await this.fetch(url).catch(() => null);
    if (!res?.ok) throw new Error('Não foi possível baixar o arquivo do GitHub. Tente de novo.');
    const hash = createHash('sha256');
    let done = 0;
    let shown = -1;
    await pipeline(Readable.fromWeb(res.body), new Transform({
      transform(chunk, _enc, cb) {
        done += chunk.length;
        if (done > release.size) return cb(new Error('O arquivo recebido é maior que o esperado.'));
        hash.update(chunk);
        const percent = Math.floor((done / release.size) * 100);
        if (percent !== shown) onProgress((shown = percent));
        cb(null, chunk);
      },
    }), fs.createWriteStream(file));
    if (hash.digest('hex') !== release.sha256) throw new Error('O arquivo chegou corrompido e foi descartado. Tente de novo.');
  }

  // Instala, atualiza ou troca de versão. A versão atual só é substituída no fim.
  async installApp(appId, version) {
    const app = this.catalogApp(appId);
    assertApp(app);
    const key = this.key(appId);
    const org = this.org;
    const release = version ? app.releases.find((r) => r.version === version) : app.releases[0];
    if (!release || !VERSION_RE.test(release.version)) throw new Error('Versão não encontrada.');
    await this.exclusive(key, async () => {
      const current = this.state.installs[key];
      if (current?.version === release.version) return;
      const target = this.versionDir(key, release.version);
      const file = path.join(this.tmpDir, randomUUID());
      const staging = `${file}.dir`;
      try {
        this.onProgress({ appId, stage: 'download', percent: 0 });
        await this.download(release, file, (percent) => this.onProgress({ appId, stage: 'download', percent }));
        this.onProgress({ appId, stage: 'install', percent: 100 });
        fs.mkdirSync(staging);
        if (/\.zip$/i.test(release.fileName)) {
          // tar.exe do Windows abre .zip e recusa caminhos que saem da pasta.
          const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
          await run(tar, ['-xf', file, '-C', staging], { windowsHide: true }).catch(() => {
            throw new Error('Não foi possível abrir o .zip deste app.');
          });
        } else {
          fs.renameSync(file, resolveInside(staging, release.entry));
        }
        if (!fs.existsSync(resolveInside(staging, release.entry))) throw new Error(`O pacote não contém "${release.entry}". Avise o administrador.`);
        fs.rmSync(target, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(target), { recursive: true });
        await renameRetry(staging, target);
        this.state.installs[key] = {
          orgId: org.id, appId, name: app.name, description: app.description, category: app.category, icon: app.icon,
          version: release.version, entry: release.entry,
          previous: current ? { version: current.version, entry: current.entry } : null,
          // Escolheu uma versão antiga: não insistir na mais nova.
          skip: release === app.releases[0] ? null : app.releases[0].version,
        };
        this.saveState();
      } finally {
        fs.rmSync(file, { force: true });
        fs.rmSync(staging, { recursive: true, force: true });
      }
      this.cleanup(key);
    });
    await this.report();
  }

  async rollback(appId) {
    const key = this.key(appId);
    await this.exclusive(key, async () => {
      const i = this.state.installs[key];
      if (!i?.previous) throw new Error('Não há versão anterior guardada.');
      if (!fs.existsSync(path.join(this.versionDir(key, i.previous.version), i.previous.entry))) throw new Error('Os arquivos da versão anterior não estão mais aqui.');
      const from = { version: i.version, entry: i.entry };
      Object.assign(i, i.previous, { previous: from, skip: from.version });
      this.saveState();
    });
    await this.report();
  }

  async uninstall(appId) {
    const key = this.key(appId);
    await this.exclusive(key, async () => {
      if (!this.state.installs[key]) throw new Error('Este app não está instalado.');
      const dir = path.join(this.appsDir, ...key.split('/'));
      const trash = path.join(this.tmpDir, randomUUID());
      if (fs.existsSync(dir)) {
        // Mover antes de apagar: se o app estiver aberto, falha sem deixar pela metade.
        await renameRetry(dir, trash).catch(() => {
          throw new Error('Feche o app antes de desinstalar.');
        });
      }
      delete this.state.installs[key];
      this.saveState();
      try {
        fs.rmSync(trash, { recursive: true, force: true });
      } catch { /* a pasta tmp é limpa na próxima abertura */ }
    });
    await this.report();
  }

  // Mantém só a versão atual e a anterior.
  cleanup(key) {
    const i = this.state.installs[key];
    const dir = path.join(this.appsDir, ...key.split('/'));
    if (!i || !fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (name === i.version || name === i.previous?.version) continue;
      try {
        fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      } catch { /* versão antiga ainda aberta: fica para a próxima */ }
    }
  }

  entryPath(appId) {
    const key = this.key(appId);
    const i = this.state.installs[key];
    if (!i) throw new Error('Este app não está instalado.');
    const file = resolveInside(this.versionDir(key, i.version), i.entry);
    if (!fs.existsSync(file)) throw new Error('Os arquivos deste app sumiram do computador. Desinstale e instale de novo.');
    return file;
  }

  // Aplica as atualizações dos apps marcados como automáticos.
  async autoUpdate(install = (id, version) => this.installApp(id, version)) {
    const errors = [];
    for (const app of this.catalog?.apps ?? []) {
      const release = app.policy === 'auto' && updateFor(this.install(app.id), app.releases);
      if (!release || this.busy.has(this.key(app.id))) continue;
      await install(app.id, release.version).catch((e) => errors.push(`${app.name}: ${e.message}`));
    }
    return errors;
  }

  view() {
    if (!this.token) return { loggedIn: false, server: this.config.server ?? '', username: this.config.username ?? '' };
    const apps = (this.catalog?.apps ?? []).map((a) => {
      const i = this.install(a.id);
      return {
        id: a.id, name: a.name, description: a.description, category: a.category, url: a.url, policy: a.policy, icon: a.icon,
        releases: a.releases.map(({ version, channel, notes, size, createdAt }) => ({ version, channel, notes, size, createdAt })),
        installed: i?.version ?? null, previous: i?.previous?.version ?? null,
        update: updateFor(i, a.releases)?.version ?? null, busy: this.busy.has(this.key(a.id)),
      };
    });
    const listed = new Set(apps.map((a) => a.id));
    for (const i of Object.values(this.state.installs)) {
      if (i.orgId !== this.org?.id || listed.has(i.appId)) continue;
      apps.push({
        id: i.appId, name: i.name, description: i.description, category: i.category, icon: i.icon, url: '', policy: 'ask', releases: [],
        installed: i.version, previous: i.previous?.version ?? null, update: null,
        busy: this.busy.has(this.key(i.appId)), unlisted: Boolean(this.catalog),
      });
    }
    return {
      loggedIn: true, name: this.config.name, server: this.config.server, offline: this.offline, checkedAt: this.config.checkedAt ?? null,
      orgs: this.config.orgs ?? [], org: this.org ?? null, apps,
    };
  }
}

// O antivírus costuma segurar por instantes arquivos recém-gravados.
async function renameRetry(from, to) {
  for (let n = 0; ; n++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (n >= 9 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
