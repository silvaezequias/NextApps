import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Launcher } from '../src/core.js';
import { exe, startServer } from '../../server/test/helpers.js';

async function setup(t) {
  const s = await startServer(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-self-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const make = (version) => new Launcher({ root, version, programs: async () => [] });
  const release = (v) => s.gh.release('acme/nextapps', `v${v}`, { [`NextApps-Setup-${v}.exe`]: exe(v) });
  return { s, root, make, release, login: (l) => l.login({ server: s.base, username: 'dono', password: 'senha-do-dono' }) };
}

test('baixa a própria atualização, aplica uma vez e limpa o instalador', async (t) => {
  const { root, make, release, login } = await setup(t);
  release('0.2.0');
  const old = make('0.1.0');
  await login(old);
  assert.equal(old.selfCanApply, false, 'ainda não baixou');
  assert.deepEqual(await Promise.all([old.prepareSelf(), old.prepareSelf()]), [true, true]);
  assert.equal(old.view().self.update, '0.2.0');

  old.busy.add('x');
  assert.equal(old.selfCanApply, false, 'não troca no meio de uma instalação');
  await assert.rejects(old.takeSelf(), /Espere/);
  old.busy.clear();
  assert.equal(old.selfCanApply, true);
  assert.deepEqual(fs.readFileSync(await old.takeSelf({ hidden: true })), exe('0.2.0'));

  // A troca falhou e a versão antiga abriu de novo: não fica repetindo, mas o botão continua valendo.
  const again = make('0.1.0');
  assert.equal(again.finishSelf(), false);
  assert.equal(await again.prepareSelf(), true, 'aproveita o que já foi baixado');
  assert.equal(again.selfCanApply, false);
  await again.takeSelf({ hidden: true });

  const updated = make('0.2.0');
  assert.equal(updated.finishSelf(), true, 'continua escondido, como estava');
  assert.equal(updated.finishSelf(), false);
  assert.deepEqual(fs.readdirSync(path.join(root, 'update')), []);
  assert.equal(await updated.prepareSelf(), false);
});

test('não volta de versão, não usa arquivo alterado e não se atualiza pelo código-fonte', async (t) => {
  const { root, make, release, login } = await setup(t);
  release('0.2.0');
  const newer = make('0.10.0');
  await login(newer);
  assert.equal(await newer.prepareSelf(), false);
  assert.equal(await make(null).prepareSelf(), false);

  const l = make('0.1.0');
  await l.prepareSelf();
  const file = path.join(root, 'update', 'NextApps-Setup-0.2.0.exe');
  fs.writeFileSync(file, 'MZtrocado');
  await assert.rejects(l.takeSelf(), /alterado/);
  await l.prepareSelf();
  assert.deepEqual(fs.readFileSync(file), exe('0.2.0'), 'baixa de novo');
});

test('troca o programa com ele já fechado e o abre de novo, mesmo se a instalação falhar', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps troca-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));
  const file = (name) => path.join(dir, name);
  // Anota os argumentos em um arquivo ao lado de si mesmo. O "instalador" demora um pouco, como o de verdade.
  fs.writeFileSync(file('p.cs'), `class P { static void Main(string[] a) {
    if (a.Length > 0) System.Threading.Thread.Sleep(1500);
    System.IO.File.WriteAllText(System.Reflection.Assembly.GetExecutingAssembly().Location + ".txt", string.Join(" ", a) + "|" + System.DateTime.Now.Ticks); } }`);
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:winexe', `/out:${file('setup.exe')}`, file('p.cs')]);
  fs.copyFileSync(file('setup.exe'), file('app.exe'));
  const windows = pathToFileURL(path.join(import.meta.dirname, '..', 'src', 'windows.js'));
  // Quem pede a troca termina na hora, como o launcher.
  const replace = (setup) => execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { replaceSelf } from '${windows}'; await replaceSelf(process.argv[1], process.argv[2]); process.exit(0);`, file(setup), file('app.exe')]);
  const opened = async () => {
    for (let i = 0; i < 100 && !fs.existsSync(file('app.exe.txt')); i++) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 200));
    const text = fs.readFileSync(file('app.exe.txt'), 'utf8').split('|');
    fs.rmSync(file('app.exe.txt'));
    return text;
  };
  replace('setup.exe');
  const app = await opened();
  const [args, at] = fs.readFileSync(file('setup.exe.txt'), 'utf8').split('|');
  assert.equal(args, '--updated /S');
  assert.ok(BigInt(app[1]) > BigInt(at), 'abre só depois de o instalador terminar');

  fs.writeFileSync(file('quebrado.exe'), 'isto não é um programa');
  replace('quebrado.exe');
  assert.equal((await opened())[0], '');
});
