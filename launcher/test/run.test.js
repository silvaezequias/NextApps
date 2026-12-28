// "Rodar uma vez": usa programas de verdade, compilados na hora.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Launcher } from '../src/core.js';
import { ORG, startServer } from '../../server/test/helpers.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-run-'));
after(() => fs.rmSync(work, { recursive: true, force: true }));
const log = path.join(work, 'log.txt');
const hold = path.join(work, 'segurar');

// Anota de onde rodou e, se o arquivo "segurar" existir, espera ele sumir.
function program() {
  const [src, out] = [path.join(work, 'app.cs'), path.join(work, 'app.exe')];
  fs.writeFileSync(src, `using System.IO; class P { static int Main() {
  File.WriteAllText(@"${log}", System.Reflection.Assembly.GetExecutingAssembly().Location + "|" + Directory.GetCurrentDirectory());
  while (File.Exists(@"${hold}")) System.Threading.Thread.Sleep(50);
  return 7; } }`);
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/codepage:65001', `/out:${out}`, src]);
  return fs.readFileSync(out);
}
const until = async (ready) => { for (let n = 0; !ready(); n++) { assert.ok(n < 200, 'demorou demais'); await new Promise((r) => setTimeout(r, 50)); } };

test('roda uma vez sem instalar e apaga ao fechar', async (t) => {
  const s = await startServer(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = await s.appId('Gerador de recibos');
  await s.publish(id, '1.0.0', program());
  const stages = new Set();
  const l = new Launcher({ root, onProgress: (p) => stages.add(p.stage) });
  const view = () => l.view().apps.find((a) => a.id === id);
  await l.setServer(s.base);
  await l.selectOrg(ORG);
  assert.equal(view().action, 'install');
  await assert.rejects(l.runOnce(id), /precisa ser instalado/);

  await s.admin('PATCH', `/apps/${id}`, { action: 'run' });
  await l.refresh();
  assert.equal(view().action, 'run');
  fs.writeFileSync(hold, '');
  const running = l.runOnce(id);
  await until(() => fs.existsSync(log));
  assert.equal(view().busy, true);
  await assert.rejects(l.runOnce(id), /em andamento/);
  // NextApps reaberto com o app ainda aberto: não pode apagar os arquivos dele nem falhar.
  new Launcher({ root });
  assert.equal(fs.readdirSync(path.join(root, 'run')).length, 1);
  fs.rmSync(hold);
  await running;

  const [from, cwd] = fs.readFileSync(log, 'utf8').split('|');
  assert.ok(from.startsWith(path.join(root, 'run')));
  assert.equal(cwd, path.dirname(from));
  assert.deepEqual([...stages], ['download', 'run']);
  assert.deepEqual(fs.readdirSync(path.join(root, 'run')), [], 'não sobra nada');
  assert.deepEqual(fs.readdirSync(path.join(root, 'apps')), []);
  assert.equal(view().installed, null);
  assert.equal(view().busy, false);
  assert.deepEqual((await s.overview()).machines[0].installs, []);

  // Sobra de uma sessão interrompida sai na próxima abertura.
  fs.mkdirSync(path.join(root, 'run', 'sobra'));
  new Launcher({ root });
  assert.deepEqual(fs.readdirSync(path.join(root, 'run')), []);
});
