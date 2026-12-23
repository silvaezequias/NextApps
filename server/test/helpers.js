import http from 'node:http';
import { createHash } from 'node:crypto';
import { createApp, SYNC_EVERY } from '../src/app.js';
import { openDb } from '../src/db.js';
import { githubClient } from '../src/github.js';
import { localServer } from '../src/local.js';

export const ORG = 'magistral-prime-formulas';
export const exe = (label) => Buffer.from(`MZ${label}`);
const listen = async (server) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
};

// Imita o que usamos do GitHub: releases com etag e arquivo atrás de um endereço temporário.
async function fakeGithub() {
  const gh = { repos: {}, files: [], reads: 0, notModified: 0, down: false };
  const server = http.createServer((req, res) => {
    const temp = /^\/asset-file\/(\d+)$/.exec(req.url);
    if (temp) {
      gh.leaked ??= req.headers.authorization;
      return res.end(gh.files[temp[1]]);
    }
    if (gh.down) return res.writeHead(500).end();
    if (req.headers.authorization !== 'Bearer chave') return res.writeHead(401).end();
    const asset = /^\/repos\/[^/]+\/[^/]+\/releases\/assets\/(\d+)$/.exec(req.url);
    if (asset) return res.writeHead(302, { location: `${gh.base}/asset-file/${asset[1]}` }).end();
    const list = gh.repos[/^\/repos\/([^/]+\/[^/]+)\/releases\?/.exec(req.url)?.[1]];
    if (!list) return res.writeHead(404).end();
    gh.reads++;
    const body = JSON.stringify(list);
    const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
    if (req.headers['if-none-match'] === etag) { gh.notModified++; return res.writeHead(304).end(); }
    return res.writeHead(200, { etag }).end(body);
  });
  gh.base = await listen(server);
  gh.stop = () => { server.close(); server.closeAllConnections(); };
  gh.release = (repo, tag, files, extra = {}) => {
    (gh.repos[repo] ??= []).unshift({
      tag_name: tag, draft: false, prerelease: false, body: '', published_at: new Date().toISOString(), ...extra,
      assets: Object.entries(files).map(([name, content]) => ({
        id: gh.files.push(content) - 1, name, size: content.length, state: 'uploaded',
        digest: `sha256:${createHash('sha256').update(content).digest('hex')}`,
      })),
    });
  };
  return gh;
}

// Servidor real em porta livre, com Postgres na memória, GitHub de mentira e o dono já criado.
export async function startServer(t) {
  const gh = await fakeGithub();
  const db = await openDb();
  await db.migrate();
  let ahead = 0;
  const wait = (ms) => { ahead += ms; };
  const app = createApp({ db, github: githubClient({ token: 'chave', base: gh.base }), setupCode: 'ABC123', launcherRepo: 'acme/nextapps', now: () => Date.now() + ahead });
  const server = localServer(app);
  const base = await listen(server);
  let up = true;
  const stop = async () => {
    if (!up) return;
    up = false;
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    gh.stop();
    await db.close();
  };
  t.after(stop);

  const call = async (token, method, url, body) => {
    const res = await fetch(base + url, {
      method, headers: { ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const setup = await call(null, 'POST', '/api/setup', { code: 'abc123', username: 'dono', name: 'Dono', password: 'senha-do-dono' });
  const owner = setup.data.token;
  const admin = (method, url, body) => call(owner, method, `/api/admin/orgs/${ORG}${url}`, body);
  const check = (token, extra) => call(token, 'POST', '/api/check', { org: ORG, machineId: 'pc', hostname: 'PC', ...extra });
  const login = async (username, password) => (await call(null, 'POST', '/api/login', { username, password })).data.token;
  const overview = async () => (await admin('GET', '')).data;
  const appId = async (name) => (await overview()).apps.find((a) => a.name === name).id;
  // Cria a release no GitHub, liga o app ao repositório e devolve a versão lida.
  const publish = async (id, version, content, { fileName = 'app.exe', prerelease = false } = {}) => {
    gh.release(`acme/${id}`, `v${version}`, { [fileName]: content }, { prerelease });
    await admin('PATCH', `/apps/${id}`, { repo: `acme/${id}` });
    wait(61_000);
    await admin('POST', '/sync');
    return (await overview()).apps.find((a) => a.id === id).releases.find((r) => r.version === version);
  };
  return { gh, wait, SYNC_EVERY, base, stop, setup, owner, call, admin, check, publish, login, overview, appId };
}
