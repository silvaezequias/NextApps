// Regras do launcher sem nada de Electron, para poderem ser testadas direto no Node.
//
// Em disco:  <root>/config.json  servidor, sessão e máquina
//            <root>/state.json   o que está instalado
//            <root>/catalog.json última resposta do servidor (cache)
//            <root>/apps/<org>/<app>/<versão>/   uma pasta por versão
//            <root>/run/         apps abertos sem instalar, apagados ao fechar
//            <root>/update/      instalador da próxima versão do próprio NextApps
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { compareVersions, VERSION_RE } from './version.js';
import { newsBlocks, newsOf } from './news.js';
import { findProgram, installedPrograms, programVersion, runProgram, splitCommand } from './windows.js';

const run = promisify(execFile);
// Consulta o servidor no máximo 3 vezes por dia. Fora disso, vale o catálogo guardado ou o botão de verificar.
const CHECK_EVERY = 8 * 3600_000;
const RETRY_ERROR = 3600_000;
const RETRY_OFFLINE = 15 * 60_000;
// Se a troca do próprio NextApps não der certo, só tenta sozinho de novo no dia seguinte.
const SELF_RETRY = 24 * 3600_000;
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
  // Não vale para o que foi instalado por fora, que pode ser mais novo que o catálogo.
  if (!install.external && !releases.some((r) => r.version === install.version)) return latest;
  if (latest.version === install.skip) return null; // o usuário voltou desta versão de propósito
  return compareVersions(latest.version, install.version) > 0 ? latest : null;
}

export class Launcher {
  constructor({ root, fetch = globalThis.fetch, protect = (s) => s, unprotect = (s) => s, onProgress = () => {}, programs = installedPrograms, version = null, server = '' }) {
    // Sem "version" (rodando pelo código-fonte), o launcher não atualiza a si mesmo.
    Object.assign(this, { root, fetch, protect, unprotect, onProgress, programs, version });
    this.updateDir = path.join(root, 'update');
    this.appsDir = path.join(root, 'apps');
    this.tmpDir = path.join(root, 'tmp');
    this.runDir = path.join(root, 'run');
    fs.rmSync(this.tmpDir, { recursive: true, force: true });
    fs.mkdirSync(this.appsDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });
    this.cleanRuns();
    this.config = readJson(path.join(root, 'config.json'), {});
    this.state = readJson(path.join(root, 'state.json'), { installs: {} });
    // Endereço definido na geração do instalador: vale sempre, e a sessão de outro servidor não serve nele.
    this.fixedServer = Boolean(server);
    if (server && this.config.server !== normalizeServerUrl(server)) {
      this.config = { machineId: this.config.machineId, server: normalizeServerUrl(server) };
      this.saveConfig();
    }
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
    const saved = readJson(path.join(root, 'catalog.json'), null);
    this.catalog = this.config.org && saved?.org?.slug === this.config.org ? saved : null;
    this.offline = false;
    this.busy = new Set();
    for (const key of Object.keys(this.state.installs)) this.cleanup(key);
    this.selfReady = null;
    this.selfPercent = null; // andamento do download da próxima versão
    this.selfResult = null; // como terminou a última troca pedida pela pessoa
    this.cleanSelf();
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
      throw Object.assign(new Error(data.error ?? `O servidor respondeu com erro ${res.status}.`), { offline: res.status >= 502, status: res.status });
    }
    return res;
  }
  json = async (...args) => (await this.request(...args)).json();

  forgetSession() {
    this.token = null;
    this.setCatalog(null);
    delete this.config.token;
    delete this.config.name;
    delete this.config.isAdmin;
    delete this.config.nextCheck;
    this.saveConfig();
  }

  // Só é pedido quando o instalador foi gerado sem o endereço.
  async setServer(address) {
    if (this.fixedServer) throw new Error('O endereço do servidor já vem definido.');
    const server = normalizeServerUrl(address);
    const { name } = await this.json('/api/status', { server, token: null }).catch((e) => {
      throw e.offline ? e : new Error('Este endereço não é de um servidor do NextApps.');
    });
    if (name !== 'NextApps') throw new Error('Este endereço não é de um servidor do NextApps.');
    this.config.server = server;
    this.saveConfig();
    await this.refresh();
  }
  // Opcional: serve para ver os apps restritos ao grupo da pessoa.
  async login({ username, password }) {
    const data = await this.json('/api/login', { method: 'POST', body: { username, password }, token: null });
    this.token = data.token;
    Object.assign(this.config, { username: data.user.username, name: data.user.name, token: this.protect(data.token) });
    this.saveConfig();
    await this.refresh();
  }
  setProfile({ user, orgs }) {
    if (user) Object.assign(this.config, { name: user.name, isAdmin: user.isAdmin === true });
    this.config.orgs = orgs.filter((o) => UUID_RE.test(o.id));
    if (!orgs.some((o) => o.slug === this.config.org)) this.config.org = null;
    this.saveConfig();
  }
  async logout() {
    await this.request('/api/logout', { method: 'POST' }).catch(() => {});
    this.forgetSession();
    await this.refresh();
  }
  async selectOrg(slug) {
    if (!this.config.orgs?.some((o) => o.slug === slug)) throw new Error('Organização não encontrada.');
    if (slug === this.config.org && this.catalog) return;
    this.config.org = slug;
    this.setCatalog(null);
    this.saveConfig();
    await this.refresh();
  }
  get org() { return this.config.orgs?.find((o) => o.slug === this.config.org); }

  // Se o relógio do computador voltou no tempo, a espera guardada não vale.
  get due() {
    const wait = (this.config.nextCheck ?? 0) - Date.now();
    return Boolean(this.config.server) && (wait <= 0 || wait > CHECK_EVERY);
  }
  scheduleCheck(wait) {
    this.config.nextCheck = Date.now() + wait;
    this.saveConfig();
  }

  // Uma única chamada traz perfil e catálogo e conta o que está instalado aqui.
  // Com "force" (botão de verificar), o servidor também relê o GitHub.
  async refresh({ force = false } = {}) {
    if (!this.config.server) return;
    const slug = this.config.org ?? null;
    try {
      const check = () => this.json('/api/check', { method: 'POST', body: { org: slug, force, ...this.machine() } });
      const { catalog, launcher, ...profile } = await check().catch((e) => {
        if (e.status !== 401) throw e;
        return check(); // a sessão venceu e foi esquecida: segue sem login
      });
      if (slug !== (this.config.org ?? null)) return; // trocou de organização enquanto esperava
      this.setProfile(profile);
      this.setCatalog(catalog);
      this.offline = false;
      this.config.launcher = launcher ?? null;
      this.config.checkedAt = Date.now();
      this.scheduleCheck(CHECK_EVERY);
      if (await this.syncInstalled()) await this.report();
    } catch (e) {
      this.scheduleCheck(e.unreachable ? RETRY_OFFLINE : RETRY_ERROR);
      if (!e.offline) throw e;
      this.offline = true;
    }
  }
  machine() {
    const installs = Object.values(this.state.installs)
      .filter((i) => i.orgId === this.org?.id)
      .map((i) => ({ appId: i.appId, version: i.version }));
    return { machineId: this.config.machineId, hostname: os.hostname(), installs, ...(this.version && { launcher: this.version }) };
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

  async download(release, file, onProgress, from = `/api/orgs/${this.org.slug}/releases/${encodeURIComponent(release.id)}/file`) {
    // O servidor dá um endereço temporário, e o arquivo vem direto do GitHub. A sessão não vai junto.
    const { url } = await this.json(from);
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
    const release = pickRelease(app, version);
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
        if (app.kind === 'installer') return await this.runInstaller(app, release, file, key);
        fs.mkdirSync(staging);
        await unpack(release, file, staging);
        fs.rmSync(target, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(target), { recursive: true });
        await renameRetry(staging, target);
        this.state.installs[key] = {
          ...this.describe(app), version: release.version, entry: release.entry,
          previous: current && current.kind !== 'installer' ? { version: current.version, entry: current.entry } : null,
          ...(current && { updatedAt: Date.now() }),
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

  // Abre o app sem instalar: baixa para uma pasta própria, espera ele fechar e apaga tudo.
  async runOnce(appId, version) {
    const app = this.catalogApp(appId);
    assertApp(app);
    if (app.action !== 'run') throw new Error('Este app precisa ser instalado.');
    const release = pickRelease(app, version);
    await this.exclusive(this.key(appId), async () => {
      const file = path.join(this.tmpDir, randomUUID());
      const dir = path.join(this.runDir, randomUUID());
      try {
        this.onProgress({ appId, stage: 'download', percent: 0 });
        await this.download(release, file, (percent) => this.onProgress({ appId, stage: 'download', percent }));
        fs.mkdirSync(dir, { recursive: true });
        const exe = await unpack(release, file, dir);
        this.onProgress({ appId, stage: 'run', percent: 100 });
        if (await runProgram(exe, '', path.dirname(exe)) === 1223) throw new Error('A abertura foi cancelada.');
      } finally {
        fs.rmSync(file, { force: true });
        // O antivírus pode segurar o arquivo por instantes. Se não der, sai na próxima abertura do NextApps.
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
      }
    });
  }
  // Sobras de quando o NextApps foi fechado antes do app. Mover primeiro: se ele ainda estiver aberto, falha sem apagar pela metade.
  cleanRuns() {
    if (!fs.existsSync(this.runDir)) return;
    for (const name of fs.readdirSync(this.runDir)) {
      const trash = path.join(this.tmpDir, name);
      try {
        fs.renameSync(path.join(this.runDir, name), trash);
        fs.rmSync(trash, { recursive: true, force: true });
      } catch { /* ainda aberto: fica para a próxima */ }
    }
  }

  describe(app) {
    return { orgId: this.org.id, appId: app.id, name: app.name, description: app.description, category: app.category, icon: app.icon };
  }

  // ---------- programas com instalador ----------
  // Repete a consulta porque alguns instaladores terminam antes de o Windows registrar a mudança.
  async waitProgram(product, ready, seconds) {
    for (let n = 0; ; n++) {
      const program = findProgram(await this.programs(), product);
      if (ready(program) || n >= seconds) return program;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  async runInstaller(app, release, file, key) {
    const setup = `${file}.exe`;
    fs.renameSync(file, setup);
    const before = findProgram(await this.programs(), app.product);
    try {
      const code = await runProgram(setup, app.installArgs);
      if (code === 1223) throw new Error('A instalação foi cancelada.');
      if (![0, 1641, 3010].includes(code)) throw new Error(`O instalador terminou com erro ${code}. Feche o app, se estiver aberto, e tente de novo.`);
    } finally {
      try {
        fs.rmSync(setup, { force: true });
      } catch { /* a pasta tmp é limpa na próxima abertura */ }
    }
    const program = await this.waitProgram(app.product, (p) => p && p.version !== before?.version, before ? 3 : 10);
    if (!program) throw new Error(`O instalador terminou, mas "${app.product}" não apareceu nos aplicativos do Windows. Avise o administrador.`);
    // Sem opções silenciosas, a pessoa pode ter fechado o assistente no meio.
    if (!app.installArgs && before && program.version === before.version && programVersion(program.version) !== release.version) {
      throw new Error(`O Windows continua com a versão ${program.version}. A instalação foi cancelada?`);
    }
    const latest = this.catalogApp(app.id).releases[0];
    // Guarda a versão da release, e não a do Windows: se o programa esquecer de mudar o próprio
    // número, o launcher não fica oferecendo a mesma atualização para sempre.
    this.state.installs[key] = {
      ...this.describe(app), kind: 'installer', product: app.product, version: release.version, seen: program.version,
      entry: release.entry, exe: programExe(program, release.entry), previous: null,
      skip: release.version === latest.version ? null : latest.version,
      ...(before && { updatedAt: Date.now() }),
    };
    this.saveState();
  }

  // Confere com o Windows o que foi instalado, atualizado ou removido por fora. Devolve se algo mudou.
  async syncInstalled() {
    const wanted = new Map();
    for (const [key, i] of Object.entries(this.state.installs)) if (i.kind === 'installer') wanted.set(key, i);
    for (const app of this.catalog?.apps ?? []) {
      if (app.kind === 'installer' && !this.install(app.id)) wanted.set(this.key(app.id), { ...this.describe(app), product: app.product, entry: app.releases[0]?.entry ?? '' });
    }
    if (!wanted.size) return false;
    const programs = await this.programs().catch(() => null);
    if (!programs) return false;
    let changed = false;
    for (const [key, i] of wanted) {
      if (this.busy.has(key)) continue;
      const program = findProgram(programs, i.product);
      if (!program) {
        if (this.state.installs[key]) { delete this.state.installs[key]; changed = true; }
        continue;
      }
      const version = programVersion(program.version);
      if (program.version === i.seen || !version) continue;
      this.state.installs[key] = { ...i, kind: 'installer', external: true, version, seen: program.version, exe: programExe(program, i.entry), previous: null, skip: null };
      changed = true;
    }
    if (changed) this.saveState();
    return changed;
  }

  async removeProgram(i) {
    const program = findProgram(await this.programs(), i.product);
    if (!program) return; // já foi removido pelo Windows
    const { file, args } = splitCommand(program.uninstall);
    const code = await runProgram(file, args);
    // O desinstalador costuma continuar o trabalho em segundo plano.
    if (await this.waitProgram(i.product, (p) => !p, code === 0 ? 30 : 2)) throw new Error(`${i.name} continua instalado. Feche o app, se estiver aberto, e tente de novo.`);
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
      if (this.state.installs[key].kind === 'installer') await this.removeProgram(this.state.installs[key]);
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
      if (i.kind !== 'installer' && (name === i.version || name === i.previous?.version)) continue;
      try {
        fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      } catch { /* versão antiga ainda aberta: fica para a próxima */ }
    }
  }

  entryPath(appId) {
    const key = this.key(appId);
    const i = this.state.installs[key];
    if (!i) throw new Error('Este app não está instalado.');
    if (i.kind === 'installer') {
      if (!i.exe || !fs.existsSync(i.exe)) throw new Error('Não achei o arquivo deste programa. Abra pelo menu Iniciar.');
      return i.exe;
    }
    const file = resolveInside(this.versionDir(key, i.version), i.entry);
    if (!fs.existsSync(file)) throw new Error('Os arquivos deste app sumiram do computador. Desinstale e instale de novo.');
    return file;
  }

  // ---------- o próprio NextApps ----------
  // A versão mais nova que a instalada, se houver. Nunca volta para uma anterior.
  get selfRelease() {
    const r = this.config.launcher;
    return this.version && r && VERSION_RE.test(r.version) && compareVersions(r.version, this.version) > 0 ? r : null;
  }
  selfFile(version) { return path.join(this.updateDir, `NextApps-Setup-${version}.exe`); }
  // Apaga instaladores que não servem mais.
  cleanSelf() {
    const keep = this.selfRelease && path.basename(this.selfFile(this.selfRelease.version));
    if (!fs.existsSync(this.updateDir)) return;
    for (const name of fs.readdirSync(this.updateDir)) {
      if (name === keep) continue;
      try {
        fs.rmSync(path.join(this.updateDir, name), { force: true });
      } catch { /* ainda em uso: fica para a próxima */ }
    }
  }
  // Deixa o instalador da nova versão baixado e conferido. Devolve se está pronto para aplicar.
  prepareSelf() {
    this.selfJob ??= this.fetchSelf().finally(() => { this.selfJob = null; });
    return this.selfJob;
  }
  async fetchSelf() {
    const release = this.selfRelease;
    if (!release) { this.selfReady = null; return false; }
    if (this.selfReady === release.version) return true;
    const file = this.selfFile(release.version);
    if (!(await matches(file, release.sha256))) {
      if (!this.config.server) return false;
      this.cleanSelf();
      const tmp = path.join(this.tmpDir, randomUUID());
      try {
        await this.download(release, tmp, (percent) => {
          this.selfPercent = percent;
          this.onProgress({ appId: 'self', percent });
        }, `/api/launcher/${release.version}/file`);
        fs.mkdirSync(this.updateDir, { recursive: true });
        fs.rmSync(file, { force: true });
        await renameRetry(tmp, file);
      } finally {
        fs.rmSync(tmp, { force: true });
        this.selfPercent = null;
      }
    }
    this.selfReady = release.version;
    return true;
  }
  // Pode trocar sozinho agora? Não no meio de uma instalação, nem de novo logo depois de uma troca que falhou.
  get selfCanApply() {
    const tried = this.config.selfUpdate;
    const again = tried?.version === this.selfReady && Math.abs(Date.now() - tried.at) < SELF_RETRY;
    return Boolean(this.selfReady && this.selfReady === this.selfRelease?.version && !this.busy.size && !again);
  }
  // Confere o arquivo outra vez, anota a tentativa e devolve o instalador a executar.
  async takeSelf({ hidden = false } = {}) {
    const release = this.selfRelease;
    if (!release || this.selfReady !== release.version) throw new Error('A atualização do NextApps ainda não terminou de baixar.');
    if (this.busy.size) throw new Error('Espere a instalação em andamento terminar.');
    const file = this.selfFile(release.version);
    if (!(await matches(file, release.sha256))) {
      this.selfReady = null;
      throw new Error('O arquivo da atualização foi alterado ou sumiu. Verifique as atualizações de novo.');
    }
    if (this.busy.size) throw new Error('Espere a instalação em andamento terminar.');
    this.config.selfUpdate = { version: release.version, at: Date.now(), hidden };
    this.saveConfig();
    return file;
  }
  // O que a janela de atualização mostra enquanto o NextApps está fechado.
  selfNews() { return { from: this.version, version: this.selfRelease.version, news: newsBlocks(this.selfRelease.notes) }; }
  // Na primeira abertura depois da troca, diz se a janela deve continuar escondida, como estava.
  finishSelf() {
    const done = this.config.selfUpdate;
    if (!done) return false;
    if (done.version !== this.version) {
      // Avisa uma vez só. A anotação fica, para não tentar sozinho de novo logo em seguida.
      if (!done.hidden && !done.told) {
        this.selfResult = { ok: false, version: done.version };
        done.told = true;
        this.saveConfig();
      }
      return false;
    }
    if (!done.hidden) this.selfResult = { ok: true, version: done.version };
    delete this.config.selfUpdate;
    this.saveConfig();
    return done.hidden;
  }

  // Aplica as atualizações dos apps marcados como automáticos. Um instalador sem opções silenciosas abriria
  // o assistente dele na tela sem ninguém pedir: esse continua com o botão Atualizar.
  async autoUpdate(install = (id, version) => this.installApp(id, version)) {
    const errors = [];
    for (const app of this.catalog?.apps ?? []) {
      const silent = app.kind !== 'installer' || app.installArgs;
      const release = app.policy === 'auto' && silent && updateFor(this.install(app.id), app.releases);
      if (!release || this.busy.has(this.key(app.id))) continue;
      await install(app.id, release.version).catch((e) => errors.push(`${app.name}: ${e.message}`));
    }
    return errors;
  }

  view() {
    const next = this.selfRelease;
    const self = {
      version: this.version, update: this.selfReady && next ? this.selfReady : null, percent: this.selfPercent, result: this.selfResult,
      next: next && { version: next.version, size: next.size, createdAt: next.createdAt, notes: newsOf(next.notes) },
    };
    if (!this.config.server) return { ready: false, self };
    const apps = (this.catalog?.apps ?? []).map((a) => {
      const i = this.install(a.id);
      return {
        id: a.id, name: a.name, description: a.description, category: a.category, url: a.url, policy: a.policy, icon: a.icon, kind: a.kind, action: a.action ?? 'install',
        releases: a.releases.map(({ version, channel, notes, size, createdAt }) => ({ version, channel, notes, size, createdAt })),
        installed: i?.version ?? null, previous: i?.previous?.version ?? null,
        update: updateFor(i, a.releases)?.version ?? null, current: Boolean(i && a.releases[0]?.version === i.version), updatedAt: i?.updatedAt ?? null, busy: this.busy.has(this.key(a.id)),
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
      ready: true, loggedIn: Boolean(this.token), isAdmin: Boolean(this.token && this.config.isAdmin), self, name: this.config.name ?? '', username: this.config.username ?? '', server: this.config.server, offline: this.offline, checkedAt: this.config.checkedAt ?? null,
      orgs: this.config.orgs ?? [], org: this.org ?? null, order: this.catalog?.order ?? null, apps,
    };
  }
}

function pickRelease(app, version) {
  const release = version ? app.releases.find((r) => r.version === version) : app.releases[0];
  if (!release || !VERSION_RE.test(release.version)) throw new Error('Versão não encontrada.');
  return release;
}
// Coloca o arquivo baixado (.exe ou .zip) na pasta e devolve o caminho do que abre o app.
async function unpack(release, file, dir) {
  const entry = resolveInside(dir, release.entry);
  if (/\.zip$/i.test(release.fileName)) {
    // tar.exe do Windows abre .zip e recusa caminhos que saem da pasta.
    const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    await run(tar, ['-xf', file, '-C', dir], { windowsHide: true }).catch(() => {
      throw new Error('Não foi possível abrir o .zip deste app.');
    });
  } else {
    fs.renameSync(file, entry);
  }
  if (!fs.existsSync(entry)) throw new Error(`O pacote não contém "${release.entry}". Avise o administrador.`);
  return entry;
}

// Qual arquivo abre o programa: o indicado no painel ou o ícone que ele registrou no Windows.
function programExe(program, entry) {
  if (entry && program.location) return path.join(program.location.replaceAll('"', ''), entry);
  const icon = program.icon.replaceAll('"', '').replace(/,\s*-?\d+$/, '');
  return /\.exe$/i.test(icon) && !/^unins|^uninst/i.test(path.basename(icon)) ? icon : '';
}

async function matches(file, sha256) {
  if (!fs.existsSync(file)) return false;
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex') === sha256;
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
