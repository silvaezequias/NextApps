import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

export const ORG = 'magistral-prime-formulas';
export const exe = (label) => Buffer.from(`MZ${label}`);

// Servidor real em porta livre, com banco temporário e o dono já criado.
export async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-srv-'));
  const app = createApp({ dataDir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let up = true;
  const stop = async () => { if (up) { up = false; await app.close(); } };
  t.after(async () => { await stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  const call = async (token, method, url, body) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + url, {
      method, headers: { ...(token && { authorization: `Bearer ${token}` }) }, body: raw ? body : body && JSON.stringify(body),
    });
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, data: isJson ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const setup = await call(null, 'POST', '/api/setup', { code: app.setupCode, username: 'dono', name: 'Dono', password: 'senha-do-dono' });
  const owner = setup.data.token;
  const admin = (method, url, body) => call(owner, method, `/api/admin/orgs/${ORG}${url}`, body);
  const publish = (appId, version, body, extra = {}) =>
    admin('POST', `/apps/${appId}/releases?${new URLSearchParams({ version, fileName: 'app.exe', ...extra })}`, body);
  const login = async (username, password) => (await call(null, 'POST', '/api/login', { username, password })).data.token;
  const overview = async () => (await admin('GET', '')).data;
  const appId = async (name) => (await overview()).apps.find((a) => a.name === name).id;
  return { app, base, stop, setup, owner, call, admin, publish, login, overview, appId };
}
