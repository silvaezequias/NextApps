import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, safeStorage, screen, shell, Tray, WebContentsView } from 'electron';
import { Launcher } from './core.js';
import { replaceSelf, replaceSelfShowing } from './windows.js';

// Só olha o relógio: quem decide se já é hora de consultar o servidor é core.due.
const TICK = 15 * 60_000;
// Pasta local (não a de perfil móvel): os apps podem ser grandes.
const { server: SERVER } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'server.json'), 'utf8'));
const root = process.env.NEXTAPPS_HOME ?? path.join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'NextApps', 'data');
app.setPath('userData', path.join(root, 'electron'));

let win;
let tray;
let panel = null;
let core;
let quitting = false;
let updating = false;

const send = (channel, data) => win && !win.isDestroyed() && win.webContents.send(channel, data);
const pushView = () => send('view', core.view());

function shortcutPath(name) {
  return path.join(app.getPath('desktop'), `${name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim()}.lnk`);
}
const iconFile = (appId) => path.join(root, 'icons', `${core.install(appId).appId}.ico`);
// Um .ico com uma única imagem PNG de 256x256.
function saveIcon(appId, pngBase64) {
  const png = Buffer.from(pngBase64, 'base64');
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(1, 4);
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  fs.mkdirSync(path.join(root, 'icons'), { recursive: true });
  fs.writeFileSync(iconFile(appId), Buffer.concat([head, png]));
}
function writeShortcut(appId) {
  const target = core.entryPath(appId);
  const icon = iconFile(appId);
  if (!shell.writeShortcutLink(shortcutPath(core.install(appId).name), {
    target, cwd: path.dirname(target), ...(fs.existsSync(icon) && { icon, iconIndex: 0 }),
  })) {
    throw new Error('Não foi possível criar o atalho.');
  }
}
// O caminho muda a cada versão: mantém o atalho criado por nós apontando para a atual.
function ownShortcut(appId) {
  const i = core.install(appId);
  if (!i) return null;
  const file = shortcutPath(i.name);
  try {
    const target = shell.readShortcutLink(file).target.toLowerCase();
    if (i.kind === 'installer') return target === i.exe.toLowerCase() ? file : null;
    const appDir = path.join(core.appsDir, i.orgId, i.appId) + path.sep;
    return target.startsWith(appDir.toLowerCase()) ? file : null;
  } catch {
    return null;
  }
}
async function changeVersion(appId, fn) {
  const had = ownShortcut(appId);
  await fn();
  if (had && core.install(appId)?.exe !== '') writeShortcut(appId);
}

// ---------- painel ----------
const BAR = 48;
const panelOrigin = () => new URL(core.config.server).origin;
function fitPanel() {
  const { width, height } = win.getContentBounds();
  panel?.setBounds({ x: 0, y: BAR, width, height: height - BAR });
}
// O painel é a página do servidor, mostrada abaixo da barra. Uma visão nova a cada abertura, sem nada da anterior.
async function openPanel() {
  if (!core.view().isAdmin) throw new Error('Só administradores abrem o painel.');
  closePanel();
  const view = new WebContentsView({ webPreferences: { preload: path.join(import.meta.dirname, 'panel.cjs'), sandbox: true, contextIsolation: true } });
  panel = view;
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-redirect']) {
    view.webContents.on(event, (e) => { if (!URL.canParse(e.url) || new URL(e.url).origin !== panelOrigin()) e.preventDefault(); });
  }
  try {
    await view.webContents.loadURL(`${panelOrigin()}/`);
  } catch {
    if (panel === view) closePanel();
    throw new Error('Não foi possível abrir o painel. Confira a conexão.');
  }
  if (panel !== view) return;
  win.contentView.addChildView(view);
  fitPanel();
  view.webContents.focus();
}
function closePanel() {
  if (!panel) return;
  win.contentView.removeChildView(panel);
  panel.webContents.close();
  panel = null;
}
// A sessão só vai para a página do próprio servidor.
ipcMain.on('panel-session', (e) => {
  const own = panel && e.sender === panel.webContents && e.senderFrame === e.sender.mainFrame && new URL(e.senderFrame.url).origin === panelOrigin();
  e.returnValue = own && core.token ? { token: core.token, org: core.config.org } : null;
});

// Posição e cores para a janela de atualização aparecer no mesmo lugar.
function look() {
  const bounds = win.isMaximized() ? screen.getDisplayMatching(win.getBounds()).workArea : win.getBounds();
  const colors = nativeTheme.shouldUseDarkColors
    ? { bg: '#000000', text: '#ffffff', muted: '#ababab', fill: '#333333' }
    : { bg: '#ffffff', text: '#000000', muted: '#5e5e5e', fill: '#e6e6e6' };
  return { bounds, colors };
}

// ---------- atualização do próprio NextApps ----------
// O instalador roda à parte, com o NextApps fechado, e a versão nova abre no fim.
async function applySelf(hidden) {
  if (updating) return;
  updating = true;
  try {
    const setup = await core.takeSelf({ hidden });
    if (hidden) await replaceSelf(setup, process.execPath);
    else await replaceSelfShowing(setup, process.execPath, { ...core.selfNews(), ...look() });
    app.quit();
  } catch (e) {
    updating = false;
    throw e;
  }
}
// Baixa em segundo plano e troca sozinho quando a janela está fechada. Com ela aberta, só avisa.
async function updateSelf() {
  try {
    if (await core.prepareSelf()) pushView();
    if (core.selfCanApply && !win.isVisible()) await applySelf(true);
  } catch (e) {
    console.error('Atualização do NextApps:', e.message);
  }
}

const actions = {
  view: () => {},
  setServer: async ({ server }) => { await core.setServer(server); updateSelf(); },
  login: async (data) => { await core.login(data); await core.autoUpdate(actions.install); },
  logout: () => { closePanel(); return core.logout(); },
  selectOrg: async (slug) => { await core.selectOrg(slug); await core.autoUpdate(actions.install); },
  refresh: async () => { await core.refresh({ force: true }); updateSelf(); await core.autoUpdate(actions.install); },
  updateSelf: async () => {
    if (!(await core.prepareSelf())) throw new Error('O NextApps já está atualizado.');
    pushView();
    await applySelf(false);
  },
  openPanel,
  // O que mudou no painel aparece logo na lista de apps.
  closePanel: async () => { closePanel(); await core.refresh(); },
  install: (id, version) => changeVersion(id, () => core.installApp(id, version)),
  run: (id, version) => core.runOnce(id, version),
  rollback: (id) => changeVersion(id, () => core.rollback(id)),
  uninstall: async (id) => {
    const shortcut = ownShortcut(id);
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Desinstalar', 'Cancelar'], defaultId: 1, cancelId: 1,
      message: `Desinstalar ${core.install(id)?.name ?? 'este app'}?`,
      detail: core.install(id)?.kind === 'installer' ? 'O programa será removido do Windows pelo próprio desinstalador.' : 'Os arquivos do app serão apagados deste computador, inclusive os que ele gravou na própria pasta.',
    });
    if (response !== 0) return;
    await core.uninstall(id);
    if (shortcut) await shell.trashItem(shortcut).catch(() => {});
  },
  shortcut: (id, png) => {
    if (png) saveIcon(id, png);
    writeShortcut(id);
  },
  open: async (id) => {
    const web = core.catalog?.apps.find((a) => a.id === id)?.url;
    if (web) {
      if (!/^https?:\/\//i.test(web)) throw new Error('Link inválido.');
      return shell.openExternal(web);
    }
    const error = await shell.openPath(core.entryPath(id));
    if (error) throw new Error(`O Windows não conseguiu abrir o app: ${error}`);
  },
};

ipcMain.handle('call', async (_e, action, ...args) => {
  let error = null;
  try {
    if (!Object.hasOwn(actions, action)) throw new Error('Ação desconhecida.');
    const pending = actions[action](...args);
    pushView();
    await pending;
  } catch (e) {
    error = e.message;
  }
  return { error, view: core.view() };
});

async function check({ force = false } = {}) {
  if (!force && !core.due) return updateSelf();
  try {
    await core.refresh({ force });
    await core.autoUpdate(actions.install);
  } catch { /* core.due diz quando tentar de novo */ }
  pushView();
  await updateSelf();
}

function show() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => win && show());
  app.on('before-quit', () => { quitting = true; });
  app.whenReady().then(() => {
    core = new Launcher({
      root,
      version: app.isPackaged ? app.getVersion() : null,
      server: process.env.NEXTAPPS_SERVER ?? SERVER,
      fetch: (url, init) => net.fetch(url, init),
      protect: (s) => safeStorage.encryptString(s).toString('base64'),
      unprotect: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')),
      onProgress: (p) => send('progress', p),
    });
    const startHidden = core.finishSelf();
    Menu.setApplicationMenu(null);
    const icon = nativeImage.createFromPath(path.join(import.meta.dirname, 'ui', 'icon.png'));
    win = new BrowserWindow({
      width: 1080, height: 720, minWidth: 720, minHeight: 480, title: 'NextApps', icon, show: false,
      titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#ffffff', height: 48 },
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('resize', fitPanel);
    if (!startHidden) win.once('ready-to-show', () => win.show());
    // Fechar a janela mantém o launcher na bandeja, cuidando das atualizações.
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      win.hide();
      updateSelf();
    });
    win.loadFile(path.join(import.meta.dirname, 'ui', 'index.html'));

    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip('NextApps');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir NextApps', click: show },
      { label: 'Procurar atualizações', click: () => check({ force: true }) },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() },
    ]));
    tray.on('click', show);
    core.syncInstalled().then((changed) => { if (changed) pushView(); }).finally(() => check());
    setInterval(() => check(), TICK);
  });
}
