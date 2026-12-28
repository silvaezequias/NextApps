const $ = (id) => document.getElementById(id);
const root = $('root');
const dialog = $('dialog');
let session = JSON.parse(sessionStorage.getItem('nextapps') ?? 'null');
// Dentro do launcher, a barra dele já mostra o nome do programa e da pessoa.
const inApp = Boolean(window.nextappsApp);
let slug = session?.org ?? null;
let data = null;
let tab = 'apps';
let toastTimer;

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el[k] = v;
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
function notify(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}
const size = (n) => (n >= 1e6 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { ...(session && { authorization: `Bearer ${session.token}` }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  }).catch(() => { throw new Error('Sem conexão com o servidor.'); });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session) signOut();
    throw new Error(out.error ?? `Erro ${res.status}.`);
  }
  return out;
}
const org = (path = '') => `/api/admin/orgs/${slug}${path}`;
async function act(fn, message) {
  try {
    await fn();
    if (message) notify(message);
    await load();
  } catch (e) {
    notify(e.message);
  }
}

function setSession(s) {
  session = s;
  sessionStorage.setItem('nextapps', JSON.stringify(s));
}
function signOut() {
  session = null;
  sessionStorage.removeItem('nextapps');
  if (dialog.open) dialog.close();
  start();
}

const field = (label, props = {}, hint) => h('label', {}, label, h(props.rows ? 'textarea' : 'input', { required: true, ...props }), hint && h('span', { class: 'muted' }, hint));
const choice = (label, name, options, value) => h('label', {}, label,
  h('select', { name }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
const check = (label, props) => h('label', { class: 'check' }, h('input', { type: 'checkbox', ...props }), label);
const groupPicker = (legend, selected = []) => h('fieldset', {}, h('legend', {}, legend),
  data.groups.length ? data.groups.map((g) => check(g.name, { name: 'groupIds', value: g.id, checked: selected.includes(g.id) }))
    : h('span', { class: 'muted' }, 'Nenhum grupo criado ainda.'));

function formOf(submitLabel, onSubmit, ...children) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'primary' }, submitLabel);
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        const fd = new FormData(form);
        await onSubmit({ ...Object.fromEntries(fd), groupIds: fd.getAll('groupIds') }, form);
      } catch (err) {
        error.textContent = err.message;
      }
      button.disabled = false;
    },
  }, children, error, h('div', { class: 'row' }, button, dialogCancel(submitLabel)));
  return form;
}
const dialogCancel = (label) => !['Entrar', 'Configurar'].includes(label) && h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancelar');
function openDialog(title, ...content) {
  dialog.replaceChildren(h('div', { class: 'stack' }, h('h2', {}, title), content));
  if (!dialog.open) dialog.showModal();
}
async function done(message) {
  dialog.close();
  notify(message);
  await load();
}

// ---------- telas ----------
async function start() {
  if (session) return load();
  const { needsSetup } = await api('GET', '/api/status').catch(() => ({}));
  const credentials = [
    field('Usuário', { name: 'username', autocomplete: 'username' }),
    field('Senha', { name: 'password', type: 'password', minLength: needsSetup ? 8 : 1, autocomplete: needsSetup ? 'new-password' : 'current-password' }),
  ];
  const enter = (path) => async (body) => {
    setSession(await api('POST', path, body));
    await load();
  };
  root.replaceChildren(h('div', { class: 'login' }, needsSetup
    ? formOf('Configurar', enter('/api/setup'), h('h1', {}, 'Configurar o NextApps'),
      h('p', { class: 'muted' }, 'Crie a conta do dono. O código é o que você definiu em SETUP_CODE.'),
      field('Código', { name: 'code', autocomplete: 'off' }), field('Seu nome', { name: 'name' }), credentials)
    : formOf('Entrar', enter('/api/login'), h('h1', {}, 'Painel do NextApps'), credentials)));
}

async function load() {
  const me = await api('GET', '/api/me').catch((e) => (session ? notify(e.message) : null));
  if (!me) return;
  setSession({ ...session, ...me });
  const orgs = me.orgs.filter((o) => o.role === 'admin');
  if (!orgs.some((o) => o.slug === slug)) slug = orgs[0]?.slug ?? null;
  data = slug ? await api('GET', org()) : null;
  render(orgs);
}

function render(orgs) {
  const tabs = { apps: 'Apps', members: 'Pessoas', groups: 'Grupos', machines: 'Máquinas' };
  root.replaceChildren(
    h('div', { class: 'top' }, !inApp && h('h1', {}, 'NextApps'),
      h('select', { ariaLabel: 'Organização', onchange: (e) => { slug = e.target.value; act(() => {}); } },
        orgs.map((o) => h('option', { value: o.slug, selected: o.slug === slug }, o.name))),
      session.user.isOwner && h('button', { onclick: newOrg }, 'Nova organização'),
      !inApp && h('span', { class: 'who muted' }, session.user.name),
      !inApp && h('button', { onclick: async () => { await api('POST', '/api/logout').catch(() => {}); signOut(); } }, 'Sair')),
    data ? h('nav', {}, Object.entries(tabs).map(([id, label]) => {
      const b = h('button', { onclick: () => { tab = id; render(orgs); } }, label);
      b.setAttribute('aria-current', String(tab === id));
      return b;
    })) : '',
    h('main', {}, data ? screens[tab]() : h('p', { class: 'empty muted' }, 'Você não administra nenhuma organização.')));
}

const table = (headers, rows, empty) => (rows.length
  ? h('div', { class: 'table' }, h('table', {}, h('thead', {}, h('tr', {}, headers.map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))))
  : h('p', { class: 'empty muted' }, empty));
const groupNames = (ids, none) => data.groups.filter((g) => ids.includes(g.id)).map((g) => g.name).join(', ') || none;

function appStatus(a) {
  if (a.url) return h('span', { class: 'ok' }, 'Link web');
  const live = a.releases.find((r) => r.active && r.channel === 'stable');
  if (live) return h('span', { class: 'ok' }, live.version);
  if (a.releases.some((r) => r.active)) return h('span', { class: 'off' }, 'Só beta');
  return h('span', { class: 'muted' }, a.repo ? 'Nenhuma release no GitHub' : 'Sem repositório');
}

const KINDS = { installer: 'Instaladores (.exe)', portable: 'Portáteis (abrem sem instalar)', web: 'Sistemas web' };
const kindOf = (a) => (a.url ? 'web' : a.kind);
const categoriesInOrder = () => {
  const used = [...new Set(data.apps.map((a) => a.category))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b, 'pt-BR'));
  return [...data.order.categories.filter((c) => used.includes(c)), ...used.filter((c) => !data.order.categories.includes(c))];
};
// A mesma ordem que o launcher usa.
function appsInOrder() {
  const [categories, { kinds }] = [categoriesInOrder(), data.order];
  return data.apps.toSorted((a, b) => categories.indexOf(a.category) - categories.indexOf(b.category)
    || kinds.indexOf(kindOf(a)) - kinds.indexOf(kindOf(b)) || a.name.localeCompare(b.name, 'pt-BR'));
}
// Lista com setas para subir e descer cada item. Altera o próprio vetor recebido.
function sorter(title, items, label) {
  const list = h('ol', { class: 'sorter' });
  const move = (i, step) => {
    [items[i], items[i + step]] = [items[i + step], items[i]];
    draw();
    const buttons = list.children[i + step].querySelectorAll('button');
    [...(step < 0 ? buttons : [...buttons].reverse())].find((b) => !b.disabled)?.focus();
  };
  const arrow = (i, step, sign, name) => h('button', {
    type: 'button', ariaLabel: `${step < 0 ? 'Subir' : 'Descer'} ${name}`, disabled: i + step < 0 || i + step >= items.length, onclick: () => move(i, step),
  }, sign);
  const draw = () => list.replaceChildren(...items.map((item, i) => h('li', {}, h('span', {}, label(item)), arrow(i, -1, '↑', label(item)), arrow(i, 1, '↓', label(item)))));
  draw();
  return h('section', {}, h('h3', {}, title), list);
}
function editOrder() {
  const [categories, kinds] = [categoriesInOrder(), [...data.order.kinds]];
  openDialog('Ordem no launcher', formOf('Salvar', async () => { await api('PATCH', org('/order'), { categories, kinds }); await done('Ordem salva.'); },
    sorter('Categorias', categories, (c) => c || 'Outros'), sorter('Tipos, dentro de cada categoria', kinds, (k) => KINDS[k])));
}

const tile = (app) => (app.icon ? h('img', { class: 'tile', src: app.icon, alt: '' }) : h('div', { class: 'tile', ariaHidden: 'true' }, app.name.slice(0, 1).toUpperCase()));

const screens = {
  apps: () => [
    h('header', {}, h('h2', {}, 'Apps'),
      h('button', { onclick: (e) => { e.currentTarget.disabled = true; act(() => api('POST', org('/sync')), 'GitHub verificado.'); } }, 'Verificar no GitHub'),
      data.apps.length > 1 && h('button', { onclick: editOrder }, 'Ordenar'),
      h('button', { class: 'primary', onclick: () => editApp() }, 'Novo app')),
    table(['App', 'Categoria', 'Quem vê', 'Versão', ''], appsInOrder().map((a) => [
      h('div', { class: 'app-name' }, tile(a), h('div', {}, h('strong', {}, a.name), h('div', { class: 'muted' }, a.description))), a.category, groupNames(a.groupIds, 'Todos'),
      h('div', {}, appStatus(a), a.syncError && h('div', { class: 'error' }, a.syncError)),
      h('div', { class: 'buttons' }, a.repo && h('button', { onclick: () => releases(a.id) }, 'Versões'), h('button', { onclick: () => editApp(a) }, 'Editar')),
    ]), 'Nenhum app cadastrado.'),
  ],
  members: () => [
    h('header', {}, h('h2', {}, 'Pessoas'), h('button', { class: 'primary', onclick: () => editMember() }, 'Adicionar pessoa')),
    table(['Nome', 'Usuário', 'Papel', 'Grupos', ''], data.members.map((m) => [
      h('strong', {}, m.name), m.username, (m.role === 'admin' ? 'Administrador' : 'Membro') + (m.beta ? ' · recebe beta' : ''), groupNames(m.groupIds, 'Nenhum'),
      h('div', { class: 'buttons' }, h('button', { onclick: () => editMember(m) }, 'Editar')),
    ]), 'Ninguém na organização.'),
  ],
  groups: () => [
    h('header', {}, h('h2', {}, 'Grupos'), h('button', { class: 'primary', onclick: newGroup }, 'Novo grupo')),
    table(['Grupo', 'Pessoas', 'Apps restritos a ele', ''], data.groups.map((g) => [
      h('strong', {}, g.name), String(data.members.filter((m) => m.groupIds.includes(g.id)).length),
      String(data.apps.filter((a) => a.groupIds.includes(g.id)).length),
      h('button', { class: 'danger', onclick: () => confirmDo(`Excluir o grupo ${g.name}?`, '', 'Excluir', () => api('DELETE', org(`/groups/${g.id}`))) }, 'Excluir'),
    ]), 'Nenhum grupo criado. Grupos limitam quem vê cada app.'),
  ],
  machines: () => [
    h('header', {}, h('h2', {}, 'Máquinas')),
    h('p', { class: 'muted' }, data.launcher.version ? `Versão mais nova do NextApps: ${data.launcher.version}. Os computadores se atualizam sozinhos.` : 'Nenhuma versão do NextApps foi lida do GitHub ainda.'),
    data.launcher.syncError && h('p', { class: 'error' }, `Releases do NextApps: ${data.launcher.syncError}`),
    table(['Computador', 'Usuário', 'NextApps', 'Apps instalados', 'Visto em'], data.machines.map((m) => [
      h('strong', {}, m.hostname), m.username || '–', m.launcher || '–',
      m.installs.map((i) => `${data.apps.find((a) => a.id === i.appId)?.name ?? 'App excluído'} ${i.version}`).join(', ') || 'Nenhum',
      new Date(m.seenAt).toLocaleString('pt-BR'),
    ]), 'Nenhum computador conectou ainda.'),
  ],
};

function confirmDo(title, detail, label, fn) {
  openDialog(title, formOf(label, async () => { await fn(); await done('Pronto.'); }, detail && h('p', {}, detail)));
}
function newOrg() {
  openDialog('Nova organização', formOf('Criar', async (b) => {
    slug = (await api('POST', '/api/admin/orgs', b)).slug;
    await done('Organização criada.');
  }, field('Nome', { name: 'name' })));
}
function newGroup() {
  openDialog('Novo grupo', formOf('Criar', async (b) => { await api('POST', org('/groups'), b); await done('Grupo criado.'); }, field('Nome', { name: 'name' })));
}
function editMember(m) {
  openDialog(m ? m.name : 'Adicionar pessoa', formOf(m ? 'Salvar' : 'Adicionar', async (b) => {
    const body = { ...b, beta: b.beta === 'on' };
    await api(m ? 'PATCH' : 'POST', org(m ? `/members/${m.id}` : '/members'), body);
    await done('Pessoa salva.');
  },
  !m && field('Nome', { name: 'name' }), !m && field('Usuário', { name: 'username', autocomplete: 'off' }),
  field(m ? 'Nova senha' : 'Senha', { name: 'password', type: 'password', minLength: 8, required: !m, autocomplete: 'new-password' }, m ? 'Deixe em branco para manter a atual.' : 'Mínimo de 8 caracteres.'),
  choice('Papel', 'role', [['member', 'Membro'], ['admin', 'Administrador']], m?.role ?? 'member'),
  groupPicker('Grupos', m?.groupIds), check('Recebe versões beta', { name: 'beta', checked: Boolean(m?.beta) }),
  m && m.id !== session.user.id && h('div', {}, h('button', { type: 'button', class: 'danger', onclick: () => confirmDo(`Remover ${m.name} da organização?`, 'A pessoa deixa de ver os apps desta organização.', 'Remover', () => api('DELETE', org(`/members/${m.id}`))) }, 'Remover da organização'))));
}
const readDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('Não foi possível ler o logo.'));
  r.readAsDataURL(file);
});
function editApp(a) {
  const setup = h('div', { class: 'stack', hidden: a?.kind !== 'installer' },
    field('Nome no Windows', { name: 'product', value: a?.product ?? '', required: false }, 'Igual ao que aparece em Configurações, Aplicativos instalados.'),
    field('Opções para instalar sem perguntas', { name: 'installArgs', value: a?.installArgs ?? '', required: false, placeholder: '/S' }, 'Em geral /S (NSIS) ou /VERYSILENT (Inno Setup). Vazio abre o assistente do instalador.'));
  const kind = choice('Tipo', 'kind', [['portable', 'Portátil: abre sem instalar'], ['installer', 'Instalador: instala no Windows']], a?.kind ?? 'portable');
  const action = h('div', { hidden: a?.kind === 'installer' },
    choice('Botão principal no launcher', 'action', [['install', 'Instalar: o app fica no computador'], ['run', 'Rodar uma vez: abre e sai do computador ao fechar']], a?.action ?? 'install'));
  kind.addEventListener('change', (e) => {
    setup.hidden = e.target.value !== 'installer';
    action.hidden = !setup.hidden;
  });
  openDialog(a ? a.name : 'Novo app', formOf('Salvar', async (b) => {
    const { logo, ...body } = b;
    if (logo.size > 300_000) throw new Error('O logo pode ter no máximo 300 KB.');
    if (logo.size) body.icon = await readDataUrl(logo);
    const { syncError } = await api(a ? 'PATCH' : 'POST', org(a ? `/apps/${a.id}` : '/apps'), body);
    await done(syncError ? `App salvo, com aviso do GitHub: ${syncError}` : 'App salvo.');
  },
  field('Nome', { name: 'name', value: a?.name ?? '' }), field('Descrição', { name: 'description', value: a?.description ?? '', required: false }),
  h('div', { class: 'logo' }, a && tile(a), field(a?.icon ? 'Trocar logo' : 'Logo', { name: 'logo', type: 'file', accept: '.png,.jpg,.jpeg,.webp,.svg', required: !a?.icon }, 'Quadrado, com até 300 KB.')),
  field('Categoria', { name: 'category', value: a?.category ?? '', required: false }),
  field('Link', { name: 'url', type: 'url', value: a?.url ?? '', required: false }, 'Só para sistemas web.'),
  field('Repositório no GitHub', { name: 'repo', value: a?.repo ?? '', required: false, placeholder: 'dono/repositorio', disabled: !session.user.isOwner }, session.user.isOwner ? 'Para apps com download. As versões vêm das releases.' : 'Só o dono do NextApps pode mudar.'),
  field('Nome do arquivo contém', { name: 'asset', value: a?.asset ?? '', required: false }, 'Preencha se a release tiver mais de um .exe ou .zip.'),
  kind, action, setup,
  field('Arquivo que abre o app', { name: 'entry', value: a?.entry ?? '', required: false, placeholder: 'MeuApp/MeuApp.exe' }, 'Obrigatório para .zip. Em instaladores, só se o botão Abrir não achar o programa.'),
  choice('Atualizações', 'policy', [['auto', 'Atualizar automaticamente'], ['ask', 'Avisar e a pessoa atualiza']], a?.policy ?? 'auto'),
  groupPicker('Quem vê (sem marcar nenhum, aparece para todos, mesmo sem login)', a?.groupIds),
  a && h('div', {}, h('button', { type: 'button', class: 'danger', onclick: () => confirmDo(`Excluir ${a.name}?`, 'O app sai do catálogo. As releases no GitHub não são apagadas.', 'Excluir', () => api('DELETE', org(`/apps/${a.id}`))) }, 'Excluir app'))));
}

function releases(appId) {
  const a = data.apps.find((x) => x.id === appId);
  const toggle = (r) => act(() => api('PATCH', org(`/releases/${r.id}`), { active: !r.active })).then(() => releases(appId));
  openDialog(`Versões de ${a.name}`,
    h('p', { class: 'muted' }, `Lidas das releases de ${a.repo}. Para publicar uma versão, crie uma release com tag como v1.0.0 e o .exe ou .zip anexado. Marcada como pre-release, ela vai só para quem recebe beta.`),
    a.syncedAt > 0 && h('p', { class: 'muted' }, `Última leitura do GitHub: ${new Date(a.syncedAt).toLocaleString('pt-BR')}`),
    a.syncError && h('p', { class: 'error' }, a.syncError),
    a.releases.length ? a.releases.map((r) => h('div', { class: 'release' },
      h('div', {}, h('strong', {}, r.version), ` ${r.channel === 'beta' ? 'beta' : 'estável'} · ${size(r.size)} · ${r.fileName}`, !r.active && h('span', { class: 'off' }, ' · retirada')),
      h('button', { onclick: () => toggle(r) }, r.active ? 'Retirar' : 'Oferecer de novo'))) : h('p', {}, 'Nenhuma versão ainda.'),
    h('div', { class: 'row' }, h('button', { onclick: () => dialog.close() }, 'Fechar')));
}

start();
