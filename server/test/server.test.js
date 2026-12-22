import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/version.js';
import { exe, ORG, startServer } from './helpers.js';

const catalog = (s, token) => s.call(token, 'GET', `/api/orgs/${ORG}/catalog`);
const names = async (s, token) => (await catalog(s, token)).data.apps.map((a) => a.name);

test('compara versões por número, não por texto', () => {
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('configuração inicial cria a organização uma única vez', async (t) => {
  const s = await startServer(t);
  assert.equal(s.setup.data.orgs[0].name, 'Magistral Prime Fórmulas');
  assert.equal((await s.overview()).apps.length, 13);
  assert.equal((await s.call(null, 'POST', '/api/setup', { code: '', username: 'x', name: 'x', password: '12345678' })).status, 409);
});

test('exige sessão e bloqueia tentativas repetidas de senha', async (t) => {
  const s = await startServer(t);
  assert.equal((await catalog(s, null)).status, 401);
  assert.equal((await catalog(s, 'inventado')).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await s.call(null, 'POST', '/api/login', { username: 'dono', password: 'errada' })).status, 401);
  assert.equal((await s.call(null, 'POST', '/api/login', { username: 'dono', password: 'senha-do-dono' })).status, 429);
});

test('cada pessoa só vê e baixa os apps do seu grupo', async (t) => {
  const s = await startServer(t);
  const [help, recibos] = [await s.appId('Prime Help'), await s.appId('Gerador de recibos')];
  const rel = (await s.publish(help, '1.0.0', exe('help'))).data;
  await s.publish(recibos, '1.0.0', exe('recibos'));
  const ti = (await s.overview()).groups.find((g) => g.name === 'TI').id;
  await s.admin('POST', '/members', { username: 'ana', name: 'Ana', password: 'senha-ana', groupIds: [ti] });
  await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' });
  const [ana, bia] = [await s.login('ana', 'senha-ana'), await s.login('bia', 'senha-bia')];
  assert.deepEqual(await names(s, ana), ['Gerador de recibos', 'Prime Help']);
  assert.deepEqual(await names(s, bia), ['Gerador de recibos']);
  const file = `/api/orgs/${ORG}/releases/${rel.id}/file`;
  assert.deepEqual((await s.call(ana, 'GET', file)).data, exe('help'));
  assert.equal((await s.call(bia, 'GET', file)).status, 404);
  // Excluir o grupo abriria o app para todos.
  assert.equal((await s.admin('DELETE', `/groups/${ti}`)).status, 409);
});

test('membro não administra, e administrador não alcança outra organização nem o dono', async (t) => {
  const s = await startServer(t);
  await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' });
  await s.admin('POST', '/members', { username: 'adm', name: 'Adm', password: 'senha-adm', role: 'admin' });
  const [bia, adm] = [await s.login('bia', 'senha-bia'), await s.login('adm', 'senha-adm')];
  assert.equal((await s.call(bia, 'GET', `/api/admin/orgs/${ORG}`)).status, 403);
  await s.call(s.owner, 'POST', '/api/admin/orgs', { name: 'Outra Empresa' });
  assert.equal((await s.call(adm, 'GET', '/api/admin/orgs/outra-empresa')).status, 404);
  assert.equal((await s.call(adm, 'POST', '/api/admin/orgs', { name: 'Minha' })).status, 403);
  const owner = s.setup.data.user.id;
  assert.equal((await s.call(adm, 'PATCH', `/api/admin/orgs/${ORG}/members/${owner}`, { password: 'tomei-a-conta' })).status, 403);
  // Um app de uma organização não pode ser alterado pelo endereço de outra.
  const id = await s.appId('Prime Help');
  assert.equal((await s.call(s.owner, 'PATCH', `/api/admin/orgs/outra-empresa/apps/${id}`, { name: 'X' })).status, 404);
});

test('trocar a senha ou remover a pessoa corta o acesso na hora', async (t) => {
  const s = await startServer(t);
  const { id } = (await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' })).data;
  const old = await s.login('bia', 'senha-bia');
  await s.admin('PATCH', `/members/${id}`, { password: 'senha-nova' });
  assert.equal((await catalog(s, old)).status, 401);
  const token = await s.login('bia', 'senha-nova');
  await s.admin('DELETE', `/members/${id}`);
  assert.equal((await catalog(s, token)).status, 404);
});

test('beta só aparece para quem testa, e versão retirada some', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  await s.publish(app, '1.0.0', exe('1'));
  const beta = (await s.publish(app, '1.1.0', exe('2'), { channel: 'beta' })).data;
  const { id } = (await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' })).data;
  const bia = await s.login('bia', 'senha-bia');
  const versions = async () => (await catalog(s, bia)).data.apps[0].releases.map((r) => r.version);
  assert.deepEqual(await versions(), ['1.0.0']);
  await s.admin('PATCH', `/members/${id}`, { beta: true });
  assert.deepEqual(await versions(), ['1.1.0', '1.0.0']);
  await s.admin('PATCH', `/releases/${beta.id}`, { active: false });
  assert.deepEqual(await versions(), ['1.0.0']);
});

test('recusa envios inválidos', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  const status = async (...a) => (await s.publish(app, ...a)).status;
  assert.equal(await status('1.0', exe('x')), 400);
  assert.equal(await status('1.0.0', Buffer.from('texto')), 400);
  assert.equal(await status('1.0.0', exe('x'), { fileName: '../x.exe' }), 400);
  assert.equal(await status('1.0.0', Buffer.from('PKx'), { fileName: 'x.zip', entry: '../../x.exe' }), 400);
  assert.equal(await status('1.0.0', exe('x')), 200);
  assert.equal(await status('1.0.0', exe('y')), 409);
  assert.equal((await s.admin('PATCH', `/apps/${app}`, { url: 'file:///c:/x' })).status, 400);
});

test('todo app inicial tem logo, e só imagens são aceitas', async (t) => {
  const s = await startServer(t);
  const { apps } = await s.overview();
  assert.ok(apps.every((a) => a.icon.startsWith('data:image/svg+xml;base64,')));
  assert.equal(new Set(apps.map((a) => a.icon)).size, 13);
  assert.equal((await s.admin('PATCH', `/apps/${apps[0].id}`, { icon: 'data:text/html;base64,AAAA' })).status, 400);
  assert.equal((await s.admin('PATCH', `/apps/${apps[0].id}`, { icon: 'data:image/png;base64,AAAA' })).status, 200);
});
