import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/version.js';
import { openDb } from '../src/db.js';
import { exe, ORG, startServer } from './helpers.js';

const catalog = async (s, token) => {
  const { status, data } = await s.check(token);
  return { status, data: data.catalog };
};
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
  assert.equal((await catalog(s, 'inventado')).status, 401);
  assert.equal((await s.call(null, 'GET', `/api/admin/orgs/${ORG}`)).status, 401);
  assert.equal((await s.call(null, 'POST', `/api/admin/orgs/${ORG}/sync`)).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await s.call(null, 'POST', '/api/login', { username: 'dono', password: 'errada' })).status, 401);
  assert.equal((await s.call(null, 'POST', '/api/login', { username: 'dono', password: 'senha-do-dono' })).status, 429);
});

test('cada pessoa só vê e baixa os apps do seu grupo', async (t) => {
  const s = await startServer(t);
  const [help, recibos] = [await s.appId('Prime Help'), await s.appId('Gerador de recibos')];
  const rel = await s.publish(help, '1.0.0', exe('help'));
  await s.publish(recibos, '1.0.0', exe('recibos'));
  const ti = (await s.overview()).groups.find((g) => g.name === 'TI').id;
  await s.admin('POST', '/members', { username: 'ana', name: 'Ana', password: 'senha-ana', groupIds: [ti] });
  await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' });
  const [ana, bia] = [await s.login('ana', 'senha-ana'), await s.login('bia', 'senha-bia')];
  assert.deepEqual(await names(s, ana), ['Gerador de recibos', 'Prime Help']);
  assert.deepEqual(await names(s, bia), ['Gerador de recibos']);
  const file = `/api/orgs/${ORG}/releases/${rel.id}/file`;
  // Sem login: só o que está aberto a todos, inclusive para baixar.
  assert.deepEqual(await names(s, null), ['Gerador de recibos']);
  assert.equal((await s.call(null, 'GET', file)).status, 404);
  const open = (await catalog(s, null)).data.apps[0].releases[0].id;
  assert.equal((await s.call(null, 'GET', `/api/orgs/${ORG}/releases/${open}/file`)).status, 200);
  const { url } = (await s.call(ana, 'GET', file)).data;
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), exe('help'));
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

test('a ordem das categorias e dos tipos é definida pelo administrador e chega ao launcher', async (t) => {
  const s = await startServer(t);
  assert.deepEqual((await s.check()).data.catalog.order, { categories: [], kinds: ['installer', 'portable', 'web'] });
  const order = { categories: ['Suporte e TI', 'Câmeras e segurança', 'Suporte e TI'], kinds: ['web', 'installer'] };
  assert.equal((await s.admin('PATCH', '/order', order)).status, 200);
  const saved = { categories: ['Suporte e TI', 'Câmeras e segurança'], kinds: ['web', 'installer', 'portable'] };
  assert.deepEqual((await s.check()).data.catalog.order, saved);
  assert.deepEqual((await s.overview()).order, saved);
  assert.equal((await s.admin('PATCH', '/order', { ...order, kinds: ['outro'] })).status, 400);
  assert.equal((await s.admin('PATCH', '/order', { kinds: [] })).status, 400);
  await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' });
  assert.equal((await s.call(await s.login('bia', 'senha-bia'), 'PATCH', `/api/admin/orgs/${ORG}/order`, order)).status, 403);
});

test('trocar a senha ou remover a pessoa corta o acesso na hora', async (t) => {
  const s = await startServer(t);
  const { id } = (await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' })).data;
  const old = await s.login('bia', 'senha-bia');
  await s.admin('PATCH', `/members/${id}`, { password: 'senha-nova' });
  assert.equal((await catalog(s, old)).status, 401);
  const token = await s.login('bia', 'senha-nova');
  await s.admin('DELETE', `/members/${id}`);
  assert.deepEqual((await catalog(s, token)).data.apps, [], 'fora da organização, só o que é aberto a todos');
});

test('beta só aparece para quem testa, e versão retirada some', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  await s.publish(app, '1.0.0', exe('1'));
  const beta = await s.publish(app, '1.1.0', exe('2'), { prerelease: true });
  const { id } = (await s.admin('POST', '/members', { username: 'bia', name: 'Bia', password: 'senha-bia' })).data;
  const bia = await s.login('bia', 'senha-bia');
  const versions = async () => (await catalog(s, bia)).data.apps[0].releases.map((r) => r.version);
  assert.deepEqual(await versions(), ['1.0.0']);
  await s.admin('PATCH', `/members/${id}`, { beta: true });
  assert.deepEqual(await versions(), ['1.1.0', '1.0.0']);
  await s.admin('PATCH', `/releases/${beta.id}`, { active: false });
  assert.deepEqual(await versions(), ['1.0.0']);
});

test('lê o GitHub no máximo 3 vezes por dia, fora o botão de verificar', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  s.gh.release('acme/app', 'v1.0.0', { 'app.exe': exe('1') });
  await s.admin('PATCH', `/apps/${app}`, { repo: 'https://github.com/acme/app' });
  assert.equal(s.gh.reads, 1, 'lê na hora em que o repositório é ligado');
  const versions = async (force) => (await s.check(s.owner, { force })).data.catalog.apps[0].releases.map((r) => r.version);

  s.gh.release('acme/app', 'v1.1.0', { 'app.exe': exe('2') });
  for (let i = 0; i < 10; i++) assert.deepEqual(await versions(), ['1.0.0'], 'usa o cache');
  assert.equal(s.gh.reads, 1);
  s.wait(61_000);
  assert.deepEqual(await versions(true), ['1.1.0', '1.0.0'], 'o botão lê na hora');
  await Promise.all(Array.from({ length: 10 }, () => versions(true)));
  assert.equal(s.gh.reads, 2, 'cliques seguidos não repetem a leitura');

  for (let i = 0; i < 24; i++) { s.wait(3600_000); await versions(); }
  assert.equal(s.gh.reads, 5, '3 leituras em 24 horas com alguém consultando toda hora');
  assert.equal(s.gh.notModified, 3, 'sem novidade, o GitHub só confirma');
});

test('se o GitHub cair, as versões guardadas continuam valendo', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  await s.publish(app, '1.0.0', exe('1'));
  s.gh.down = true;
  s.wait(s.SYNC_EVERY);
  assert.equal((await catalog(s, s.owner)).data.apps[0].releases[0].version, '1.0.0');
  assert.match((await s.overview()).apps.find((a) => a.id === app).syncError, /erro 500/);
  s.gh.down = false;
  s.wait(31 * 60_000);
  await catalog(s, s.owner);
  assert.equal((await s.overview()).apps.find((a) => a.id === app).syncError, '');
});

test('escolhe o arquivo certo, explica o que ficou de fora e acompanha exclusões', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Prime Help');
  const get = async () => (await s.overview()).apps.find((a) => a.id === app);
  s.gh.release('acme/app', 'teste', { 'app.exe': exe('0') });
  s.gh.release('acme/app', 'v1.0.0', { 'Servidor.exe': exe('s'), 'Cliente.exe': exe('c') });
  s.gh.release('acme/app', 'v1.1.0', { 'leia.txt': exe('x') });
  s.gh.release('acme/app', 'v1.2.0', { 'Cliente.zip': exe('z') });
  s.gh.release('acme/app', 'v9.0.0', { 'Cliente.exe': exe('r') }, { draft: true });
  const { syncError } = (await s.admin('PATCH', `/apps/${app}`, { repo: 'acme/app', asset: 'cliente' })).data;
  for (const part of [/teste: a tag/, /v1\.1\.0: sem/, /v1\.2\.0: informe/]) assert.match(syncError, part);
  assert.deepEqual((await get()).releases.map((r) => [r.version, r.fileName]), [['1.0.0', 'Cliente.exe']]);
  await s.admin('PATCH', `/apps/${app}`, { entry: 'App/app.exe' });
  assert.equal((await get()).releases[0].entry, 'App/app.exe');
  // Release apagada no GitHub sai do catálogo.
  s.gh.repos['acme/app'] = s.gh.repos['acme/app'].filter((r) => r.tag_name !== 'v1.2.0');
  s.wait(61_000);
  await s.admin('POST', '/sync');
  assert.deepEqual((await get()).releases.map((r) => r.version), ['1.0.0']);
});

test('recusa dados inválidos, e só o dono liga repositórios', async (t) => {
  const s = await startServer(t);
  const app = await s.appId('Gerador de recibos');
  const status = async (body) => (await s.admin('PATCH', `/apps/${app}`, body)).status;
  assert.equal(await status({ repo: 'sem-barra' }), 400);
  assert.equal(await status({ repo: '../user' }), 400);
  assert.equal(await status({ entry: '../../x.exe' }), 400);
  assert.equal(await status({ url: 'file:///c:/x' }), 400);
  assert.equal(await status({ url: 'https://a.com', repo: 'acme/app' }), 400);
  assert.match((await s.admin('PATCH', `/apps/${app}`, { repo: 'acme/nao-existe' })).data.syncError, /Não encontrado/);
  await s.admin('POST', '/members', { username: 'adm', name: 'Adm', password: 'senha-adm', role: 'admin' });
  const adm = await s.login('adm', 'senha-adm');
  const as = (body) => s.call(adm, 'PATCH', `/api/admin/orgs/${ORG}/apps/${app}`, body);
  assert.equal((await as({ repo: 'acme/segredo' })).status, 403);
  assert.equal((await as({ description: 'Nova' })).status, 200);
});

test('o botão principal é escolhido por app, e só vale para portáteis', async (t) => {
  const s = await startServer(t);
  const id = await s.appId('Gerador de recibos');
  await s.publish(id, '1.0.0', exe('um'));
  const action = async () => (await s.check()).data.catalog.apps.find((a) => a.id === id).action;
  const patch = async (body) => (await s.admin('PATCH', `/apps/${id}`, body)).status;
  assert.equal(await action(), 'install', 'padrão');
  assert.equal(await patch({ action: 'outro' }), 400);
  assert.equal(await patch({ action: 'run' }), 200);
  assert.equal(await action(), 'run');
  assert.equal(await patch({ description: 'Nova' }), 200);
  assert.equal(await action(), 'run', 'editar outro campo não muda o botão');
  assert.equal(await patch({ kind: 'installer', product: 'Recibos' }), 200);
  assert.equal(await action(), 'install');
  const { data } = await s.admin('POST', '/apps', { name: 'Pacote Office', action: 'run' });
  assert.equal((await s.overview()).apps.find((a) => a.id === data.id).action, 'run');
});

test('a consulta diz quem é administrador, para o launcher mostrar o painel', async (t) => {
  const s = await startServer(t);
  await s.admin('POST', '/members', { username: 'adm', name: 'Adm', password: 'senha-adm', role: 'admin' });
  await s.admin('POST', '/members', { username: 'ana', name: 'Ana', password: 'senha-ana' });
  const isAdmin = async (token) => (await s.check(token)).data.user?.isAdmin;
  assert.equal(await isAdmin(s.owner), true);
  assert.equal(await isAdmin(await s.login('adm', 'senha-adm')), true);
  assert.equal(await isAdmin(await s.login('ana', 'senha-ana')), false);
  assert.equal(await isAdmin(null), undefined);
});

test('atualização automática é o padrão, e a mudança dos apps antigos acontece uma vez só', async (t) => {
  const s = await startServer(t);
  assert.ok((await s.overview()).apps.every((a) => a.policy === 'auto'));
  const { data } = await s.admin('POST', '/apps', { name: 'Novo' });
  assert.equal((await s.overview()).apps.find((a) => a.id === data.id).policy, 'auto');

  const db = await openDb();
  t.after(() => db.close());
  await db.migrate();
  // Volta o banco ao que era antes desta versão.
  await db.run(`ALTER TABLE apps ALTER COLUMN policy SET DEFAULT 'ask'`);
  await db.run(`INSERT INTO orgs VALUES ('o','o','O')`);
  await db.run(`INSERT INTO apps (id,org_id,name) VALUES ('a','o','A')`);
  const policy = async () => (await db.get(`SELECT policy FROM apps WHERE id='a'`)).policy;
  assert.equal(await policy(), 'ask');
  await db.migrate();
  assert.equal(await policy(), 'auto');
  await db.run(`UPDATE apps SET policy='ask'`);
  await db.migrate();
  assert.equal(await policy(), 'ask', 'respeita a escolha feita depois no painel');
});

test('todo app inicial tem logo, e só imagens são aceitas', async (t) => {
  const s = await startServer(t);
  const { apps } = await s.overview();
  assert.ok(apps.every((a) => a.icon.startsWith('data:image/svg+xml;base64,')));
  assert.equal(new Set(apps.map((a) => a.icon)).size, 13);
  assert.equal((await s.admin('PATCH', `/apps/${apps[0].id}`, { icon: 'data:text/html;base64,AAAA' })).status, 400);
  assert.equal((await s.admin('PATCH', `/apps/${apps[0].id}`, { icon: 'data:image/png;base64,AAAA' })).status, 200);
});

test('entrega a versão mais nova do próprio NextApps e guarda qual cada máquina usa', async (t) => {
  const s = await startServer(t);
  const latest = async (extra) => (await s.check(s.owner, extra)).data.launcher;
  s.gh.release('acme/nextapps', 'v0.9.0', { 'NextApps-Setup-0.9.0.exe': exe('nove') });
  s.gh.release('acme/nextapps', 'v0.10.0', { 'outro.exe': exe('outro'), 'NextApps-Setup-0.10.0.exe': exe('dez') }, { body: '- Novidade' });
  s.gh.release('acme/nextapps', 'v0.11.0', { 'NextApps-Setup-0.11.0.exe': exe('beta') }, { prerelease: true });
  assert.equal((await latest({ launcher: '0.9.0' })).version, '0.10.0');
  assert.equal((await latest({ launcher: '0.9.0' })).notes, '- Novidade');
  assert.equal((await s.overview()).machines[0].launcher, '0.9.0');

  const { url } = (await s.call(s.owner, 'GET', '/api/launcher/0.10.0/file')).data;
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), exe('dez'));
  assert.equal((await s.call(null, 'GET', '/api/launcher/0.10.0/file')).status, 200, 'atualiza mesmo sem login');
  assert.equal((await s.call(s.owner, 'GET', '/api/launcher/9.9.9/file')).status, 404);

  // Mesmo limite dos apps: sem o botão, só relê depois de 8 horas.
  s.gh.release('acme/nextapps', 'v0.12.0', { 'NextApps-Setup-0.12.0.exe': exe('doze') });
  assert.equal((await latest()).version, '0.10.0');
  s.wait(s.SYNC_EVERY);
  assert.equal((await latest()).version, '0.12.0');

  // Com o GitHub fora do ar, vale o que já foi lido.
  s.gh.down = true;
  s.wait(s.SYNC_EVERY);
  assert.equal((await latest()).version, '0.12.0');
  assert.match((await s.overview()).launcher.syncError, /GitHub/);
});

test('sem login, lista as organizações e só abre o catálogo da escolhida', async (t) => {
  const s = await startServer(t);
  const { data } = await s.check(null, { org: null });
  assert.deepEqual(data.orgs.map((o) => o.name), ['Magistral Prime Fórmulas']);
  assert.equal(data.catalog, null);
  assert.equal(data.user, null);
  assert.deepEqual((await s.overview()).machines, [], 'sem organização, não entra no inventário');
  assert.equal((await s.check(null)).data.catalog.org.slug, ORG);
  assert.deepEqual((await s.overview()).machines.map((m) => [m.hostname, m.username]), [['PC', '']]);
});
