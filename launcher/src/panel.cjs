// Painel aberto dentro do launcher: entra com a sessão de quem já está logado aqui.
const { contextBridge, ipcRenderer } = require('electron');

const session = ipcRenderer.sendSync('panel-session');
if (session) sessionStorage.setItem('nextapps', JSON.stringify(session));
contextBridge.exposeInMainWorld('nextappsApp', true);
