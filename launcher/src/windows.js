// Programas com instalador próprio: executa o instalador e consulta a lista de aplicativos do Windows.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// PowerShell em vez de reg.exe, que perde os acentos dos nomes.
const LIST = `[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$keys = 'HKCU:\\Software', 'HKLM:\\Software', 'HKLM:\\Software\\WOW6432Node' | ForEach-Object { "$_\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*" }
$items = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object DisplayName |
  Select-Object DisplayName, DisplayVersion, InstallLocation, DisplayIcon, UninstallString, QuietUninstallString
ConvertTo-Json -InputObject @($items) -Compress`;

export async function installedPrograms() {
  const { stdout } = await promisify(execFile)(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LIST],
    { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 30_000 });
  return JSON.parse(stdout.replace(/^\uFEFF/, '')).map((p) => ({
    name: String(p.DisplayName).trim(), version: String(p.DisplayVersion ?? '').trim(), location: p.InstallLocation ?? '',
    icon: p.DisplayIcon ?? '', uninstall: p.QuietUninstallString || p.UninstallString || '',
  }));
}

// Alguns programas colocam a versão no nome: "Meu App 1.2.0" também vale para "Meu App".
export function findProgram(programs, product) {
  const wanted = product.toLowerCase();
  return programs.find((p) => p.name.toLowerCase() === wanted)
    ?? programs.find((p) => p.name.toLowerCase().startsWith(`${wanted} `) && /\d/.test(p.name.slice(wanted.length)));
}

// "1.4" e "1.4.0.0" viram "1.4.0". Outros formatos não dão para comparar.
export function programVersion(value) {
  const m = /^v?(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:\.\d+)*$/i.exec(value);
  return m ? [m[1], m[2] ?? 0, m[3] ?? 0].map(Number).join('.') : null;
}

// Separa o programa dos argumentos em: "C:\x\un.exe" /S   ou   C:\Program Files\x\un.exe /S
export function splitCommand(command) {
  const m = /^\s*"([^"]+)"\s*(.*)$/s.exec(command) ?? /^\s*(.+?\.exe)(?:\s+(.*))?$/is.exec(command);
  if (!m) throw new Error('O programa não informou como ser desinstalado. Remova pelas Configurações do Windows.');
  return { file: m[1], args: m[2] ?? '' };
}

const wait = (child) => new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (code) => resolve(code ?? -1));
});
// Quando o programa exige administrador, o Windows recusa a abertura direta e é preciso passar pelo aviso dele.
const ELEVATED = `$a = @{ FilePath = $env:NEXTAPPS_FILE; PassThru = $true }
if ($env:NEXTAPPS_ARGS) { $a.ArgumentList = $env:NEXTAPPS_ARGS }
if ($env:NEXTAPPS_CWD) { $a.WorkingDirectory = $env:NEXTAPPS_CWD }
try { $p = Start-Process @a -ErrorAction Stop } catch { exit 1223 }
$null = $p.Handle; $p.WaitForExit(); exit $p.ExitCode`;

// Troca o próprio NextApps: roda o instalador e abre o programa de novo, tenha dado certo ou não.
// Sem aspas duplas: o texto vai inteiro na linha de comando.
const REPLACE = `try { $p = Start-Process -FilePath $env:NEXTAPPS_FILE -ArgumentList '--updated', '/S' -PassThru -ErrorAction Stop
  $null = $p.Handle; $p.WaitForExit() } catch { }
Start-Process -FilePath $env:NEXTAPPS_EXE`;
// Um processo filho direto morre junto com o NextApps, e o PowerShell não abre com "detached".
// Por isso o filho só abre um segundo PowerShell, que continua vivo sozinho.
const LAUNCH = 'Start-Process -FilePath $env:NEXTAPPS_SHELL -ArgumentList $env:NEXTAPPS_REPLACE -WindowStyle Hidden -ErrorAction Stop';
// Abre um PowerShell que continua vivo depois que o NextApps fecha. O comando não pode ter aspas duplas.
const launch = (dir, command, env) => wait(spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LAUNCH], {
  // A pasta de trabalho não pode ser a do programa, que vai ser substituída.
  cwd: dir, windowsHide: true, stdio: 'ignore',
  env: { ...process.env, ...env, NEXTAPPS_SHELL: POWERSHELL, NEXTAPPS_REPLACE: `-NoProfile -NonInteractive -Command "${command}"` },
}));
export async function replaceSelf(setup, exe) {
  if (await launch(path.dirname(setup), REPLACE, { NEXTAPPS_FILE: setup, NEXTAPPS_EXE: exe }) !== 0) throw new Error('Não foi possível iniciar a atualização do NextApps.');
}

// A mesma troca, com uma janela que mostra o andamento e as novidades. Volta quando ela já está na tela.
// O que o instalador grava, em relação ao próprio tamanho: descompacta o pacote e copia os arquivos. Medido na 0.4.0.
const WRITTEN = 8;
const SHOW = '& ([scriptblock]::Create([IO.File]::ReadAllText($env:NEXTAPPS_SCRIPT)))';
export async function replaceSelfShowing(setup, exe, info, seconds = 15) {
  const dir = path.dirname(setup);
  const file = (name) => path.join(dir, name);
  // Copiados para fora do programa, que vai ser substituído.
  const from = path.join(import.meta.dirname, 'update');
  for (const name of fs.readdirSync(from)) fs.writeFileSync(file(name), fs.readFileSync(path.join(from, name)));
  fs.writeFileSync(file('icon.png'), fs.readFileSync(path.join(import.meta.dirname, 'ui', 'icon.png')));
  const [ready, cancel] = [file('pronto'), file('cancelado')];
  for (const f of [ready, cancel]) fs.rmSync(f, { force: true });
  fs.writeFileSync(file('update.json'), JSON.stringify({ pid: process.pid, ...info, setup, exe, ready, cancel, expected: fs.statSync(setup).size * WRITTEN }));
  const code = await launch(dir, SHOW, { NEXTAPPS_SCRIPT: file('updater.ps1'), NEXTAPPS_DATA: file('update.json') });
  for (let n = 0; code === 0 && n < seconds * 10; n++) {
    if (fs.existsSync(ready)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  // Sem a janela (PowerShell restrito, por exemplo), a atualização continua valendo.
  fs.writeFileSync(cancel, '');
  await replaceSelf(setup, exe);
}

export async function runProgram(file, args, cwd) {
  try {
    // Os argumentos vão como estão no registro, então as aspas do caminho ficam por nossa conta.
    return await wait(spawn(file, args ? [args] : [], { argv0: `"${file}"`, windowsVerbatimArguments: true, cwd, stdio: 'ignore' }));
  } catch (e) {
    if (!['EACCES', 'UNKNOWN'].includes(e.code)) throw e;
    return wait(spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', ELEVATED],
      { windowsHide: true, stdio: 'ignore', env: { ...process.env, NEXTAPPS_FILE: file, NEXTAPPS_ARGS: args, NEXTAPPS_CWD: cwd ?? '' } }));
  }
}
