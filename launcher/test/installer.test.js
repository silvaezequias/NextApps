// Usa um instalador de verdade, compilado na hora, que se registra no Windows só para este usuário.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Launcher, updateFor } from '../src/core.js';
import { findProgram, installedPrograms, programVersion, splitCommand } from '../src/windows.js';
import { ORG, startServer } from '../../server/test/helpers.js';

const PRODUCT = `NextApps Teste Fórmulas ${process.pid}`;
const KEY = `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NextAppsTeste${process.pid}`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-setup-'));
after(() => {
  try { execFileSync('reg.exe', ['delete', `HKCU\\${KEY}`, '/f'], { stdio: 'ignore' }); } catch { /* já removido */ }
  fs.rmSync(work, { recursive: true, force: true });
});

function compile(version) {
  const dir = path.join(work, 'instalado com espaço');
  const [src, out] = [path.join(work, `${version}.cs`), path.join(work, `${version}.exe`)];
  fs.writeFileSync(src, `using System; using System.IO; using Microsoft.Win32;
class P { static int Main(string[] a) {
  string dir = @"${dir}", exe = Path.Combine(dir, "app.exe"), mode = a.Length > 0 ? a[0] : "";
  if (mode == "/erro") return 5;
  if (mode == "/un") { Registry.CurrentUser.DeleteSubKeyTree(@"${KEY}"); return 0; }
  if (mode != "/S") return 0;
  Directory.CreateDirectory(dir);
  File.Copy(System.Reflection.Assembly.GetExecutingAssembly().Location, exe, true);
  using (var k = Registry.CurrentUser.CreateSubKey(@"${KEY}")) {
    k.SetValue("DisplayName", "${PRODUCT}"); k.SetValue("DisplayVersion", "${version}"); k.SetValue("DisplayIcon", exe + ",0");
    k.SetValue("UninstallString", "\\"" + exe + "\\" /ui"); k.SetValue("QuietUninstallString", "\\"" + exe + "\\" /un");
  } return 0; } }`);
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/codepage:65001', `/out:${out}`, src]);
  return out;
}

test('instala, atualiza e remove um programa com instalador', async (t) => {
  const s = await startServer(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nextapps-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = await s.appId('Conversor DAV para MP4');
  assert.equal((await s.admin('PATCH', `/apps/${id}`, { kind: 'installer' })).status, 400, 'exige o nome no Windows');
  const args = (installArgs) => s.admin('PATCH', `/apps/${id}`, { installArgs });
  await s.admin('PATCH', `/apps/${id}`, { kind: 'installer', product: PRODUCT, installArgs: '/S' });
  const [one, two] = [compile('1.0.0'), compile('1.1.0')];
  await s.publish(id, '1.0.0', fs.readFileSync(one));

  const l = new Launcher({ root });
  const view = () => l.view().apps.find((a) => a.id === id);
  await l.setServer(s.base);
  await l.selectOrg(ORG);
  await l.login({ username: 'dono', password: 'senha-do-dono' });
  assert.equal(view().installed, null);
  await l.installApp(id);
  assert.equal(view().installed, '1.0.0');
  assert.equal(findProgram(await installedPrograms(), PRODUCT).version, '1.0.0', 'nome com acento é lido certo');
  assert.equal(path.basename(l.entryPath(id)), 'app.exe');

  await s.publish(id, '1.1.0', fs.readFileSync(two));
  await args('/erro');
  await l.refresh();
  assert.equal(view().update, '1.1.0');
  await assert.rejects(l.installApp(id), /erro 5/);
  await args('');
  await l.refresh();
  assert.deepEqual(await l.autoUpdate(), [], 'não abre o assistente sem ninguém pedir');
  await assert.rejects(l.installApp(id), /cancelada/, 'assistente fechado no meio não conta como atualizado');
  assert.equal(view().installed, '1.0.0');
  await args('/S');
  await l.refresh();
  await l.installApp(id);
  assert.equal(view().installed, '1.1.0');
  assert.equal(view().previous, null);
  assert.deepEqual(fs.readdirSync(path.join(root, 'tmp')), []);

  // Alguém volta a versão por fora do launcher.
  execFileSync(one, ['/S']);
  assert.equal(await l.syncInstalled(), true);
  assert.equal(view().installed, '1.0.0');
  assert.equal(view().update, '1.1.0');

  await l.uninstall(id);
  assert.equal(view().installed, null);
  assert.equal(findProgram(await installedPrograms(), PRODUCT), undefined);

  // Já estava instalado antes do NextApps: é reconhecido na consulta e aparece no inventário.
  execFileSync(two, ['/S']);
  await l.refresh();
  assert.equal(view().installed, '1.1.0');
  assert.deepEqual((await s.overview()).machines[0].installs, [{ appId: id, version: '1.1.0' }]);
  // Removido pelas Configurações do Windows.
  execFileSync(two, ['/un']);
  assert.equal(await l.syncInstalled(), true);
  assert.equal(view().installed, null);
});

test('regras dos programas do Windows', () => {
  assert.equal(programVersion('1.4'), '1.4.0');
  assert.equal(programVersion('2.0.1.0'), '2.0.1');
  assert.equal(programVersion('2024a'), null);
  assert.deepEqual(splitCommand('"C:\\a b\\un.exe" --uninstall --quiet'), { file: 'C:\\a b\\un.exe', args: '--uninstall --quiet' });
  assert.deepEqual(splitCommand('C:\\Program Files\\x\\un.exe /S'), { file: 'C:\\Program Files\\x\\un.exe', args: '/S' });
  assert.throws(() => splitCommand(''), /Configurações/);
  const list = [{ name: 'Meu App Extra' }, { name: 'Meu App 1.2.0' }];
  assert.equal(findProgram(list, 'meu app'), list[1]);
  assert.equal(updateFor({ version: '3.0.0', external: true }, [{ version: '2.0.0' }]), null, 'não rebaixa o que veio de fora');
});
