import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Launcher, normalizeServerUrl, updateFor } from '../src/core.js';
import { exe, ORG, startServer } from '../../server/test/helpers.js';

const APP = 'Gerador de recibos';

async function setup(t, options = {}) {
  const s = await startServer(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = await s.appId(APP);
  const make = () => new Launcher({ root, ...options });
  const l = make();
  const login = async (who = l) => {
    await who.setServer(s.base);
    await who.selectOrg(ORG);
    await who.login({ username: 'dono', password: 'senha-do-dono' });
  };
  const content = () => fs.readFileSync(l.entryPath(id), 'latin1');
  const view = () => l.view().apps.find((a) => a.id === id);
  return { s, l, id, root, make, login, content, view };
}

test('instala, atualiza, volta e desinstala', async (t) => {
  const { s, l, id, login, content, view, root } = await setup(t);
  await s.publish(id, '1.0.0', exe('um'));
  await login();
  await l.installApp(id);
  assert.equal(content(), 'MZum');
  assert.deepEqual((await s.overview()).machines[0].installs, [{ appId: id, version: '1.0.0' }]);

  await s.publish(id, '1.1.0', exe('dois'));
  await l.refresh();
  assert.equal(view().update, '1.1.0');
  await l.installApp(id, '1.1.0');
  assert.equal(content(), 'MZdois');

  await l.rollback(id);
  assert.equal(content(), 'MZum');
  assert.equal(view().update, null, 'não insiste na versão da qual o usuário voltou');

  await s.publish(id, '1.2.0', exe('tres'));
  await l.refresh();
  assert.equal(view().update, '1.2.0');
  await l.installApp(id);
  const dir = path.join(root, 'apps', l.org.id, id);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['1.0.0', '1.2.0'], 'guarda só a atual e a anterior');

  await l.uninstall(id);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(view().installed, null);
  assert.deepEqual((await s.overview()).machines[0].installs, []);
});

test('versão retirada pelo administrador volta para a anterior', async (t) => {
  const { s, l, id, login, view } = await setup(t);
  await s.publish(id, '1.0.0', exe('um'));
  const bad = await s.publish(id, '1.1.0', exe('ruim'));
  await login();
  await l.installApp(id);
  await s.admin('PATCH', `/releases/${bad.id}`, { active: false });
  await l.refresh();
  assert.deepEqual(await l.autoUpdate(), []);
  assert.equal(view().installed, '1.0.0');
});

test('atualiza sozinho por padrão e marca o que está na versão mais nova', async (t) => {
  const { s, l, id, login, view, content } = await setup(t);
  await s.publish(id, '1.0.0', exe('um'));
  await login();
  assert.equal(view().current, false);
  await l.installApp(id);
  assert.equal(view().current, true);
  assert.equal(view().updatedAt, null, 'instalar não é atualizar');
  await s.publish(id, '1.1.0', exe('dois'));
  await l.refresh();
  assert.equal(view().current, false);
  assert.deepEqual(await l.autoUpdate(), []);
  assert.equal(content(), 'MZdois');
  assert.equal(view().current, true);
  assert.ok(view().updatedAt > 0);

  await l.rollback(id);
  await l.autoUpdate();
  assert.equal(view().installed, '1.0.0', 'quem voltou de propósito fica na anterior');
  assert.equal(view().current, false);

  await s.publish(id, '1.2.0', exe('tres'));
  await s.admin('PATCH', `/apps/${id}`, { policy: 'ask' });
  await l.refresh();
  await l.autoUpdate();
  assert.equal(view().installed, '1.0.0', 'o painel ainda pode escolher só avisar');
});

test('abre pacote .zip e recusa zip sem o arquivo de entrada', async (t) => {
  const { s, l, id, login, content, view, root } = await setup(t);
  fs.mkdirSync(path.join(root, 'src', 'Meu App'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'Meu App', 'app.exe'), exe('zip'));
  const zip = path.join(root, 'p.zip');
  execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', path.join(root, 'src'), 'Meu App']);
  const body = fs.readFileSync(zip);
  await s.admin('PATCH', `/apps/${id}`, { entry: 'Meu App/app.exe' });
  await s.publish(id, '1.0.0', body, { fileName: 'p.zip' });
  await login();
  await l.installApp(id, '1.0.0');
  await s.admin('PATCH', `/apps/${id}`, { entry: 'nao-existe.exe' });
  await s.publish(id, '1.1.0', body, { fileName: 'p.zip' });
  await l.refresh();
  assert.equal(content(), 'MZzip');
  await assert.rejects(l.installApp(id, '1.1.0'), /não contém/);
  assert.equal(view().installed, '1.0.0');
  assert.deepEqual(fs.readdirSync(path.join(root, 'tmp')), []);
});

test('descarta download corrompido e mantém a versão atual', async (t) => {
  let corrupt = false;
  const fetchFn = async (url, init) => {
    const res = await fetch(url, init);
    return corrupt && url.includes('/asset-file/') ? new Response(Buffer.from('MZxxxx')) : res;
  };
  const { s, l, id, login, content } = await setup(t, { fetch: fetchFn });
  await s.publish(id, '1.0.0', exe('um'));
  await s.publish(id, '1.1.0', exe('dois'));
  await login();
  await l.installApp(id, '1.0.0');
  corrupt = true;
  await assert.rejects(l.installApp(id, '1.1.0'), /corrompido/);
  assert.equal(content(), 'MZum');
});

test('não desinstala nem perde dados com o app aberto', async (t) => {
  const { s, l, id, login, view } = await setup(t);
  await s.publish(id, '1.0.0', exe('um'));
  await login();
  await l.installApp(id);
  // Um processo com a pasta do app em uso, como um programa aberto.
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1e3)'], { cwd: path.dirname(l.entryPath(id)) });
  await new Promise((r) => child.stdout.once('data', r));
  await assert.rejects(l.uninstall(id), /Feche o app/);
  assert.equal(view().installed, '1.0.0');
  assert.ok(fs.existsSync(l.entryPath(id)));
  child.kill();
  await new Promise((r) => child.once('exit', r));
  await l.uninstall(id);
});

test('sem servidor, os apps instalados continuam abrindo', async (t) => {
  const { s, l, id, login, make } = await setup(t);
  await s.publish(id, '1.0.0', exe('um'));
  await login();
  await l.installApp(id);
  await s.stop();
  const again = make();
  await again.refresh();
  const view = again.view();
  assert.equal(view.offline, true);
  assert.equal(view.apps[0].installed, '1.0.0');
  assert.ok(fs.existsSync(again.entryPath(id)));
});

test('consulta o servidor 3 vezes por dia e guarda o catálogo entre aberturas', async (t) => {
  let calls = 0;
  const { s, l, id, login, make } = await setup(t, { fetch: (...a) => { calls++; return fetch(...a); } });
  await s.publish(id, '1.0.0', exe('um'));
  await login();
  const before = calls;
  assert.equal(l.due, false);
  const again = make();
  assert.equal(again.due, false, 'abrir de novo não consulta');
  assert.equal(calls, before);
  assert.equal(again.view().apps[0].releases[0].version, '1.0.0');
  assert.ok(again.view().checkedAt);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(8 * 3600_000 - 1000);
  assert.equal(again.due, false);
  t.mock.timers.tick(1000);
  assert.equal(again.due, true);
  t.mock.timers.reset();

  // O botão de verificar consulta na hora, inclusive o GitHub.
  s.gh.release(`acme/${id}`, 'v1.1.0', { 'app.exe': exe('dois') });
  s.wait(61_000);
  await again.refresh();
  assert.equal(again.view().apps[0].releases[0].version, '1.0.0');
  await again.refresh({ force: true });
  assert.equal(again.view().apps[0].releases[0].version, '1.1.0');
  await again.installApp(id);
  assert.equal(s.gh.leaked, undefined, 'a sessão não vai para o GitHub');
  await again.logout();
  assert.equal(again.view().loggedIn, false);
  assert.equal(again.view().apps[0].installed, '1.1.0', 'sair não remove nada');
});

test('regras de atualização e de endereço', () => {
  const rel = (...v) => v.map((version) => ({ version }));
  assert.equal(updateFor({ version: '1.10.0' }, rel('1.10.0', '1.9.0')), null);
  assert.equal(updateFor({ version: '1.0.0', skip: '1.1.0' }, rel('1.1.0', '1.0.0')), null);
  assert.equal(normalizeServerUrl('192.168.0.10:4600'), 'http://192.168.0.10:4600');
  assert.equal(normalizeServerUrl('apps.empresa.com.br'), 'https://apps.empresa.com.br');
  assert.throws(() => normalizeServerUrl('http://apps.empresa.com.br'), /https/);
});

test('sem login: escolhe a organização, instala, e entrar só acrescenta os apps restritos', async (t) => {
  const { s, l, id, content, make } = await setup(t);
  const restricted = await s.appId('Prime Help');
  await s.publish(id, '1.0.0', exe('um'));
  await s.publish(restricted, '1.0.0', exe('help'));
  assert.equal(l.view().ready, false);
  await assert.rejects(l.setServer(`${s.base.replace('127.0.0.1', 'localhost')}1`), /servidor/);
  await l.setServer(s.base);
  assert.deepEqual(l.view().orgs.map((o) => o.name), ['Magistral Prime Fórmulas']);
  assert.equal(l.view().org, null, 'espera a escolha');
  assert.deepEqual(l.view().apps, []);

  await l.selectOrg(ORG);
  const names = () => l.view().apps.map((a) => a.name);
  assert.deepEqual(names(), [APP]);
  await l.installApp(id);
  assert.equal(content(), 'MZum');
  assert.deepEqual((await s.overview()).machines[0].installs, [{ appId: id, version: '1.0.0' }]);

  await l.login({ username: 'dono', password: 'senha-do-dono' });
  assert.deepEqual(names(), [APP, 'Prime Help']);
  // Sessão vencida: continua funcionando, só sem os restritos.
  await s.call(l.token, 'POST', '/api/logout');
  await l.refresh();
  assert.equal(l.view().loggedIn, false);
  assert.deepEqual(names(), [APP]);

  const again = make();
  assert.equal(again.view().org.slug, ORG, 'lembra a organização escolhida');
  assert.equal(again.view().apps[0].installed, '1.0.0');
});
