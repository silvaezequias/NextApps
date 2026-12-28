import { markdown } from './markdown.js';

const api = window.nextapps;
const root = document.getElementById('root');
const details = document.getElementById('details');
const toast = document.getElementById('toast');
const progress = new Map();
let view = { ready: false, orgs: [], apps: [] };
let search = '';
let detailsId = null;
let toastTimer;
let filter = 'all';
// Tela aberta quando não é a dos apps: 'home' (organizações), 'login', 'panel' ou 'update'.
let screen = null;
let applying = false; // a pessoa mandou atualizar o NextApps
let told = false;
const prefs = { layout: 'grid', sort: 'name', ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
function setPref(key, value) {
  prefs[key] = value;
  localStorage.setItem('prefs', JSON.stringify(prefs));
  render();
}

// Cria elementos sempre com texto puro: nada do servidor vira HTML.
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
const nodes = (tree) => tree.map((n) => (typeof n === 'string' ? n : h(n.tag, {}, nodes(n.children))));
const size = (n) => (n >= 1e6 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}
async function call(action, ...args) {
  const { error, view: next } = await api.call(action, ...args);
  if (['install', 'run', 'rollback', 'uninstall'].includes(action)) progress.delete(args[0]);
  setView(next);
  if (error && !['login', 'setServer'].includes(action)) notify(error);
  return error;
}
function setView(next) {
  view = next;
  if (screen === 'panel' && !view.isAdmin) return go(null);
  render();
  const { result } = view.self;
  if (result && !told) {
    told = true;
    notify(result.ok ? `NextApps atualizado para a versão ${result.version}.` : `A atualização para a versão ${result.version} não foi concluída. Tente de novo.`);
  }
}

function formScreen({ title, text, action, label, fields, back }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'primary' }, label);
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      const data = Object.fromEntries(new FormData(form));
      const { error: message, view: next } = await api.call(action, data);
      if (!message) { screen = null; return setView(next); }
      button.disabled = false;
      error.textContent = message ?? '';
    },
  },
  h('div', {}, h('h1', {}, title), h('p', { class: 'muted' }, text)),
  fields.map(([name, props]) => h('label', {}, name, h('input', { required: true, ...props }))),
  button, back && h('button', { type: 'button', onclick: () => go(null) }, 'Voltar'), error);
  return h('div', { class: 'login' }, form);
}
const serverScreen = () => formScreen({
  title: 'NextApps', text: 'Informe o endereço do servidor da empresa.', action: 'setServer', label: 'Continuar',
  fields: [['Servidor', { name: 'server', placeholder: 'nextapps.vercel.app' }]],
});
const loginScreen = () => formScreen({
  title: 'Entrar', text: 'Só é preciso para ver apps restritos ao seu grupo.', action: 'login', label: 'Entrar', back: true,
  fields: [['Usuário', { name: 'username', value: view.username, autocomplete: 'username' }],
    ['Senha', { name: 'password', type: 'password', autocomplete: 'current-password' }]],
});
function go(next) {
  if (screen === 'panel' && next !== 'panel') call('closePanel');
  screen = next;
  render();
}

// Primeira tela: as organizações disponíveis.
function home() {
  const open = async (o) => { screen = null; await call('selectOrg', o.slug); };
  return h('div', { class: 'home' }, h('h2', {}, 'Organizações'),
    view.orgs.length
      ? h('div', { class: 'orgs' }, view.orgs.map((o) => h('button', { class: 'org', onclick: () => open(o) },
        h('span', { class: 'tile', ariaHidden: 'true' }, o.name.slice(0, 1).toUpperCase()), h('strong', {}, o.name))))
      : h('p', { class: 'muted' }, view.offline ? 'Sem conexão com o servidor.' : view.checkedAt ? 'Nenhuma organização disponível ainda.' : 'Carregando…'),
    !view.orgs.length && view.offline && h('button', { onclick: () => call('refresh') }, 'Tentar de novo'),
    selfNotice());
}
const selfNotice = () => view.self.next && h('div', { class: 'notice' },
  h('span', {}, `O NextApps ${view.self.next.version} está disponível.`),
  h('button', { class: 'primary', onclick: () => go('update') }, 'Ver atualização'));

// Etapa de atualização. Ao instalar, uma janela igual a esta assume o lugar do NextApps até ele voltar.
async function applyUpdate() {
  applying = true;
  render();
  await call('updateSelf');
  applying = false;
  render();
}
function selfStage() {
  const { percent, update } = view.self;
  if (percent !== null) return [`Baixando a versão ${view.self.next.version}`, percent];
  if (applying) return [update ? 'Preparando a instalação' : 'Começando o download', update ? 100 : 0];
  return update ? ['Baixada e pronta para instalar', 100] : ['Ainda não foi baixada', 0];
}
function updateScreen() {
  const { next, version } = view.self;
  const [stage, percent] = selfStage();
  return h('div', { class: 'update' }, h('div', {},
    h('h1', {}, applying ? 'Atualizando o NextApps' : 'Atualizar o NextApps'),
    h('p', { class: 'muted' }, `${version}  →  ${next.version}`),
    h('div', { class: 'stage' }, h('span', {}, stage), h('span', {}, `${percent}%`)),
    h('progress', { max: 100, value: percent, ariaLabel: stage }),
    !applying && h('div', { class: 'row' }, h('button', { class: 'primary', onclick: applyUpdate }, 'Atualizar agora'), h('button', { onclick: () => go(null) }, 'Depois')),
    h('div', { class: 'notes' }, next.notes ? nodes(markdown(next.notes)) : h('p', {}, 'Esta versão não tem notas.')),
    !applying && h('p', { class: 'muted small' }, `Publicada em ${date(next.createdAt)} · ${size(next.size)}. O NextApps fecha, instala e abre de novo sozinho.`)));
}

// Desenhos sólidos simples, no mesmo estilo dos logos.
const GLYPHS = {
  grid: 'M2 2h6v6H2zM10 2h6v6h-6zM2 10h6v6H2zM10 10h6v6h-6z',
  table: 'M2 3h14v3H2zM2 8h14v3H2zM2 13h14v3H2z',
  refresh: 'M9 2a7 7 0 1 0 7 8h-2.3A4.8 4.8 0 1 1 12.4 5.6L10 8h6.5V1.5L14 4a7 7 0 0 0-5-2z',
};
function glyph(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 18 18');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', GLYPHS[name]);
  svg.append(p);
  return svg;
}
const iconButton = (name, label, onclick, props = {}) => h('button', { class: 'icon', ariaLabel: label, title: label, onclick, ...props }, glyph(name));

function mainAction(app) {
  if (app.busy) {
    const p = progress.get(app.id);
    if (p?.stage === 'run') return h('div', { id: `busy-${app.id}`, class: 'busy', title: 'Sai do computador ao fechar' }, 'Aberto agora');
    const label = p?.stage === 'install' ? 'Instalando…' : p ? `Baixando ${p.percent}%` : 'Aguarde…';
    return h('div', { id: `busy-${app.id}`, class: 'busy' }, label, h('progress', { max: 100, value: p?.percent ?? 0 }));
  }
  if (app.url) return h('button', { class: 'main primary', title: 'Abre no navegador', onclick: () => call('open', app.id) }, 'Abrir');
  if (!app.installed && app.action === 'run') return h('button', { class: 'main primary', title: 'Abre sem instalar e sai do computador ao fechar', onclick: () => call('run', app.id) }, 'Rodar uma vez');
  if (!app.installed) return h('button', { class: 'main primary', onclick: () => call('install', app.id) }, 'Instalar');
  return [
    app.update && h('button', { class: 'main primary', onclick: () => call('install', app.id, app.update) }, 'Atualizar'),
    h('button', { class: 'main', onclick: () => call('open', app.id) }, 'Abrir'),
  ];
}
const actionsOf = (app) => h('div', { class: 'actions' }, mainAction(app),
  !app.url && h('button', { class: 'more', ariaLabel: `Mais opções de ${app.name}`, title: 'Mais opções', onclick: () => openDetails(app.id) }, '···'));

const tile = (app) => (app.icon ? h('img', { class: 'tile', src: app.icon, alt: '' }) : h('div', { class: 'tile', ariaHidden: 'true' }, app.name.slice(0, 1).toUpperCase()));

// O Windows só aceita .ico em atalhos: o logo vira um PNG de 256px aqui e o processo principal o embala.
async function iconPng(app) {
  if (!app.icon) return null;
  const img = new Image();
  img.src = app.icon;
  await img.decode();
  const canvas = h('canvas', { width: 256, height: 256 });
  const scale = Math.min(256 / img.width, 256 / img.height);
  const [w, t] = [img.width * scale, img.height * scale];
  canvas.getContext('2d').drawImage(img, (256 - w) / 2, (256 - t) / 2, w, t);
  return canvas.toDataURL('image/png').split(',')[1];
}
async function createShortcut(app) {
  const png = await iconPng(app).catch(() => null);
  if (!(await call('shortcut', app.id, png))) notify('Atalho criado na área de trabalho.');
}

const head = (app, detail) => h('div', { class: 'head' }, tile(app), h('div', {}, h('strong', {}, app.name), detail && h('span', {}, detail)));
const date = (t) => new Date(t).toLocaleDateString('pt-BR');
const about = (app) => (app.unlisted ? 'Não está mais no catálogo da organização.' : app.description);
const updated = (app) => h('span', { class: 'updated', title: app.updatedAt ? `Atualizado em ${date(app.updatedAt)}` : 'Está na versão mais nova' }, 'Atualizado');
const status = (app) => (app.url ? 'Web' : app.update ? h('span', { class: 'new' }, `Atualização ${app.update}`) : app.current ? updated(app) : app.installed ? 'Instalado' : app.action === 'run' ? 'Não precisa instalar' : 'Disponível');

function card(app) {
  const latest = app.releases[0];
  return h('article', { class: 'card' },
    h('div', { class: 'strip' }, h('span', {}, app.url ? 'Abre no navegador' : app.installed ?? latest?.version ?? ''), status(app)),
    head(app),
    h('div', { class: 'about' }, h('p', {}, about(app)), latest && h('p', { class: 'date' }, `Publicado em ${date(latest.createdAt)} · ${size(latest.size)}`)),
    actionsOf(app));
}
// Posição na ordem definida no painel; o que ela não cita vai para o fim.
const rank = (list, item) => { const i = (list ?? []).indexOf(item); return i < 0 ? Infinity : i; };
const compare = (a, b) => (a === b ? 0 : a - b);
const kindOf = (app) => (app.url ? 'web' : app.kind);

// Sempre separados por categoria; a ordenação escolhida vale dentro de cada tipo de app.
function byCategory(apps) {
  const groups = new Map();
  for (const app of apps) {
    const name = app.category ?? '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(app);
  }
  const order = view.order?.categories;
  return [...groups].sort(([a], [b]) => compare(rank(order, a), rank(order, b)) || Number(!a) - Number(!b) || a.localeCompare(b, 'pt-BR'));
}
const groupTitle = (name, apps) => [name || 'Outros', h('span', {}, apps.length)];

function appGrid(groups) {
  return h('div', {}, groups.map(([name, apps]) => h('section', { class: 'group' }, h('h2', {}, groupTitle(name, apps)), h('div', { class: 'grid' }, apps.map(card)))));
}
function appTable(groups) {
  const small = { class: 'hide-small' };
  return h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'App'), h('th', {}, 'Situação'), h('th', small, 'Instalada'), h('th', small, 'Mais nova'), h('th', small, 'Publicada'), h('th', {}, ''))),
    groups.map(([name, apps]) => h('tbody', {}, h('tr', {}, h('th', { class: 'group', colSpan: 6, scope: 'rowgroup' }, groupTitle(name, apps))), apps.map((a) => h('tr', {},
      h('td', {}, head(a, about(a))), h('td', {}, status(a)), h('td', small, a.installed ?? '–'), h('td', small, a.releases[0]?.version ?? '–'),
      h('td', small, a.releases[0] ? date(a.releases[0].createdAt) : '–'), h('td', {}, actionsOf(a)))))));
}

const FILTERS = {
  all: ['Todos', () => true],
  installed: ['Instalados', (a) => a.installed],
  updates: ['Atualizações', (a) => a.update],
  available: ['Não instalados', (a) => !a.installed && !a.url && a.action !== 'run'],
};
function appList() {
  const term = search.trim().toLowerCase();
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  const sorts = {
    name: byName,
    recent: (a, b) => (b.releases[0]?.createdAt ?? 0) - (a.releases[0]?.createdAt ?? 0) || byName(a, b),
  };
  const apps = view.apps.filter(FILTERS[filter][1])
    .filter((a) => `${a.name} ${a.description} ${a.category}`.toLowerCase().includes(term))
    .sort((a, b) => compare(rank(view.order?.kinds, kindOf(a)), rank(view.order?.kinds, kindOf(b))) || (sorts[prefs.sort] ?? byName)(a, b));
  if (!apps.length) {
    return h('p', { class: 'empty muted' }, term ? 'Nenhum app encontrado com essa busca.'
      : filter === 'updates' ? 'Tudo atualizado.'
        : view.apps.length ? 'Nenhum app aqui.'
          : view.offline ? 'Sem conexão e nenhum app instalado ainda.' : 'Ainda não há apps publicados para você nesta organização.');
  }
  return prefs.layout === 'table' ? appTable(byCategory(apps)) : appGrid(byCategory(apps));
}

function bar() {
  return h('header', { class: 'bar' }, h('h1', {}, 'NextApps'),
    view.ready && [
      view.org && current() === 'apps' && h('button', { class: 'where', title: 'Ver as organizações', onclick: () => go('home') }, view.org.name),
      current() === 'panel' && h('button', { class: 'where', onclick: () => go(null) }, 'Voltar aos apps'),
      h('span', { class: 'who' }, view.name),
      view.isAdmin && !['panel', 'update'].includes(current()) && h('button', { title: 'Administrar apps, pessoas e grupos', onclick: openPanel }, 'Painel'),
      view.loggedIn ? h('button', { onclick: () => { if (screen === 'panel') go(null); call('logout'); } }, 'Sair')
        : current() !== 'login' && h('button', { onclick: () => go('login') }, 'Entrar'),
    ]);
}
async function openPanel(e) {
  e.currentTarget.disabled = true;
  if (await call('openPanel')) return;
  if (view.isAdmin) go('panel');
}
function checkedText() {
  if (view.offline) return 'Sem conexão com o servidor';
  if (!view.checkedAt) return 'Verificando…';
  const min = Math.floor((Date.now() - view.checkedAt) / 60000);
  const when = min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.floor(min / 60)} h`;
  return `Verificado ${when} · automático a cada 8 h`;
}

function shell() {
  const list = h('main', {}, appList());
  const updates = view.apps.filter((a) => a.update && !a.busy);
  const toggle = (id, label) => iconButton(id, label, () => setPref('layout', id), { ariaPressed: String(prefs.layout === id) });
  return h('div', { class: 'shell' },
    h('div', { class: 'tools' },
      h('div', { class: 'segment' }, Object.entries(FILTERS).map(([id, [label, test]]) => h('button', {
        ariaPressed: String(filter === id), onclick: () => { filter = id; render(); },
      }, label, h('span', {}, view.apps.filter(test).length)))),
      h('div', { class: 'right' },
        updates.length > 1 && h('button', { class: 'primary', onclick: () => updates.forEach((a) => call('install', a.id, a.update)) }, `Atualizar todos (${updates.length})`),
        h('input', { type: 'search', id: 'search', placeholder: 'Buscar app', ariaLabel: 'Buscar app', value: search,
          oninput: (e) => { search = e.target.value; list.replaceChildren(appList()); } }),
        h('select', { ariaLabel: 'Ordenar', onchange: (e) => setPref('sort', e.target.value) },
          [['name', 'Nome'], ['recent', 'Mais recentes']].map(([v, t]) => h('option', { value: v, selected: v === prefs.sort }, t))),
        h('div', { class: 'segment' }, toggle('grid', 'Ver em grade'), toggle('table', 'Ver em tabela')),
        iconButton('refresh', 'Verificar atualizações agora', async (e) => {
          const button = e.currentTarget;
          button.disabled = true;
          if (!(await call('refresh'))) notify(view.offline ? 'Sem conexão com o servidor.' : view.apps.some((a) => a.update) ? 'Há atualizações disponíveis.' : 'Tudo atualizado.');
          button.disabled = false;
        }))),
    (view.offline || view.self.next) && h('div', { class: 'notices' },
      view.offline && h('p', { class: 'notice' }, 'Sem conexão com o servidor. Os apps instalados continuam funcionando.'),
      selfNotice()),
    list,
    h('footer', { class: 'status' }, h('span', { id: 'checked' }, checkedText()), h('span', {}, `${view.self.version ? `NextApps ${view.self.version} · ` : ''}${view.server.replace(/^https?:\/\//, '')}`)));
}

function openDetails(id) {
  detailsId = id;
  renderDetails();
  if (!details.open) details.showModal();
}
function renderDetails() {
  const app = view.ready && view.apps.find((a) => a.id === detailsId);
  if (!app) return details.close();
  details.replaceChildren(
    h('div', { class: 'head' }, tile(app), h('h2', {}, app.name)), h('p', { class: 'muted' }, about(app)),
    h('p', {}, app.installed ? [`Versão instalada: ${app.installed}${app.updatedAt ? ` · atualizado em ${date(app.updatedAt)}` : ''} `, app.current && updated(app)] : app.action === 'run' ? 'Roda sem instalar e sai do computador ao fechar.' : 'Não instalado neste computador.'),
    h('div', { class: 'row' },
      app.installed && h('button', { disabled: app.busy, onclick: () => createShortcut(app) }, 'Criar atalho'),
      app.previous && h('button', { disabled: app.busy, onclick: () => call('rollback', app.id) }, `Voltar para ${app.previous}`),
      app.installed && h('button', { class: 'danger', disabled: app.busy, onclick: () => call('uninstall', app.id) }, 'Desinstalar'),
      h('button', { onclick: () => details.close() }, 'Fechar')),
    ...app.releases.map((r) => h('div', { class: 'release' },
      h('div', {}, h('strong', {}, r.version), r.channel === 'beta' ? ' (beta)' : '', h('span', { class: 'muted' }, ` · ${date(r.createdAt)} · ${size(r.size)}`)),
      r.version === app.installed ? h('span', { class: 'muted' }, 'Instalada')
        : app.action === 'run' && !app.installed ? h('button', { disabled: app.busy, onclick: () => call('run', app.id, r.version) }, 'Rodar uma vez')
          : h('button', { disabled: app.busy, onclick: () => call('install', app.id, r.version) }, 'Instalar'),
      r.notes && h('div', { class: 'notes' }, nodes(markdown(r.notes))))));
}

function current() {
  if (!view.ready) return 'server';
  if (screen === 'update' && view.self.next) return 'update';
  if (screen === 'panel') return 'panel';
  if (screen === 'login') return view.loggedIn ? 'apps' : 'login';
  return screen === 'home' || !view.org ? 'home' : 'apps';
}
const SCREENS = { server: serverScreen, login: loginScreen, home, apps: shell, update: updateScreen, panel: () => h('div', {}) };

function render() {
  const typing = document.activeElement?.id === 'search';
  const scroll = root.querySelector('main')?.scrollTop ?? 0;
  const name = current();
  // Uma atualização em segundo plano não pode apagar o que está sendo digitado.
  if (root.dataset.screen === name && ['server', 'login'].includes(name)) return;
  root.dataset.screen = name;
  root.replaceChildren(bar(), SCREENS[name]());
  if (name === 'apps') root.querySelector('main').scrollTop = scroll;
  if (typing) {
    const el = document.getElementById('search');
    el?.focus();
    el?.setSelectionRange(search.length, search.length);
  }
  if (details.open) renderDetails();
}

details.addEventListener('close', () => { detailsId = null; });
api.onView(setView);
setInterval(() => { const el = document.getElementById('checked'); if (el) el.textContent = checkedText(); }, 30_000);
api.onProgress((p) => {
  if (p.appId === 'self') {
    view.self.percent = p.percent;
    if (current() === 'update') render();
    return;
  }
  progress.set(p.appId, p);
  const app = view.ready && view.apps.find((a) => a.id === p.appId);
  if (!app) return;
  app.busy = true;
  const el = document.getElementById(`busy-${p.appId}`);
  if (el) el.replaceWith(mainAction(app));
  else render();
});
call('view');
