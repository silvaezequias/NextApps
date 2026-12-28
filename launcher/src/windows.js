// Programas com instalador próprio: executa o instalador e consulta a lista de aplicativos do Windows.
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
export async function replaceSelf(setup, exe) {
  // A pasta de trabalho não pode ser a do programa, que vai ser substituída.
  const code = await wait(spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LAUNCH], {
    cwd: path.dirname(setup), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, NEXTAPPS_FILE: setup, NEXTAPPS_EXE: exe, NEXTAPPS_SHELL: POWERSHELL, NEXTAPPS_REPLACE: `-NoProfile -NonInteractive -Command "${REPLACE}"` },
  }));
  if (code !== 0) throw new Error('Não foi possível iniciar a atualização do NextApps.');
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
