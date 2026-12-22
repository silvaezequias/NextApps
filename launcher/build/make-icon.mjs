// Gera build/icon.png e src/ui/icon.png:  npx electron build/make-icon.mjs
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<rect width="256" height="256" rx="56" fill="#000"/>
<path d="M72 188V68l112 120V68" fill="none" stroke="#fff" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, useContentSize: true, frame: false, transparent: true, show: false, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,${encodeURIComponent(`<style>*{margin:0;display:block}html{overflow:hidden}</style>${svg}`)}`);
  await new Promise((r) => setTimeout(r, 300));
  const png = (await win.webContents.capturePage()).resize({ width: 256, height: 256 }).toPNG();
  for (const f of ['icon.png', '../src/ui/icon.png']) fs.writeFileSync(path.join(import.meta.dirname, f), png);
  app.exit();
});
