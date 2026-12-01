const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const DEFAULT_HOSTS = [
  process.env.GROK_BOT_EXE,
  process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Grok Bot', 'Grok Bot.exe') : '',
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Grok Bot', 'Grok Bot.exe') : '',
].filter(Boolean);

function findHostExecutable(preferred) {
  for (const candidate of [preferred, ...DEFAULT_HOSTS]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return preferred || DEFAULT_HOSTS[0] || '';
}

function getHostAppDataDir() {
  return process.env.APPDATA ? path.join(process.env.APPDATA, 'Grok Bot') : '';
}

function readDesktopStatus() {
  const appDataDir = getHostAppDataDir();
  if (!appDataDir) return null;
  const file = path.join(appDataDir, 'desktop-status.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readDevToolsPort() {
  const appDataDir = getHostAppDataDir();
  if (!appDataDir) return null;
  const file = path.join(appDataDir, 'DevToolsActivePort');
  try {
    const firstLine = fs.readFileSync(file, 'utf8').split(/\r?\n/)[0]?.trim();
    const port = Number(firstLine);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch {
    return null;
  }
}

async function probeHostProcesses() {
  const ps = [
    "$list = @(Get-CimInstance Win32_Process -Filter \"Name='Grok Bot.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object ProcessId, CommandLine, ExecutablePath);",
    'ConvertTo-Json -InputObject $list -Compress',
  ].join(' ');
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      timeout: 3500,
    });
    const raw = (stdout || '').trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items
      .filter(item => item && Number.isInteger(item.ProcessId))
      .map(item => {
        const cmd = String(item.CommandLine || '');
        const match = cmd.match(/--remote-debugging-port=(\d+)/i);
        return {
          pid: item.ProcessId,
          executablePath: item.ExecutablePath || null,
          debugPort: match ? Number(match[1]) : null,
        };
      });
  } catch {
    return [];
  }
}

async function resolveHostExecutable(preferred) {
  const active = await probeHostProcesses();
  for (const entry of active) {
    if (entry.executablePath && path.basename(entry.executablePath).toLowerCase() === 'grok bot.exe' && fs.existsSync(entry.executablePath)) return entry.executablePath;
  }
  const installed = findHostExecutable(preferred);
  if (installed && fs.existsSync(installed)) return installed;
  return findHostFromShortcutBackup();
}

async function findHostFromShortcutBackup() {
  const manifest = path.join(getShortcutBackupDir(), 'manifest.json');
  if (!fs.existsSync(manifest)) return '';
  const command = [
    '$entries = Get-Content -LiteralPath $env:GROK_LINK_MANIFEST -Raw -Encoding UTF8 | ConvertFrom-Json;',
    '$shell = New-Object -ComObject WScript.Shell;',
    'foreach ($entry in $entries) {',
    '  if (!$entry.backup -or !(Test-Path -LiteralPath $entry.backup -PathType Leaf)) { continue }',
    '  $target = $shell.CreateShortcut($entry.backup).TargetPath;',
    "  if ((Split-Path -Leaf $target) -eq 'Grok Bot.exe' -and (Test-Path -LiteralPath $target -PathType Leaf)) {",
    '    [Console]::OutputEncoding = [Text.Encoding]::UTF8;',
    '    [Console]::WriteLine($target); break',
    '  }',
    '}',
  ].join(' ');
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
      timeout: 3500,
      env: { ...process.env, GROK_LINK_MANIFEST: manifest },
    });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function launchHost(hostPath, port = 9239) {
  const configured = findHostExecutable(hostPath);
  const exe = configured && fs.existsSync(configured) ? configured : await resolveHostExecutable(hostPath);
  if (!exe || !fs.existsSync(exe)) {
    throw new Error('找不到 Grok Bot 安装路径');
  }
  const cmd = "Start-Process -FilePath $env:GROK_HOST_EXE -WorkingDirectory (Split-Path -LiteralPath $env:GROK_HOST_EXE) -ArgumentList @('--remote-debugging-address=127.0.0.1', ('--remote-debugging-port=' + $env:GROK_HOST_PORT)) -ErrorAction Stop";
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
    windowsHide: true,
    timeout: 5000,
    env: { ...process.env, GROK_HOST_EXE: path.normalize(exe), GROK_HOST_PORT: String(port) },
  });
  return exe;
}

async function restartHostWithDebug(hostPath, port = 9239) {
  const exe = await resolveHostExecutable(hostPath);
  if (!exe || !fs.existsSync(exe)) {
    throw new Error('找不到 Grok Bot 安装路径');
  }
  const procs = await probeHostProcesses();
  if (procs.length) {
    const pids = procs.map(p => p.pid).join(',');
    const closeCmd = [
      `$ids = @(${pids});`,
      'foreach($id in $ids){ $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if($p -and $p.MainWindowHandle -ne 0){ $null = $p.CloseMainWindow() } }',
      '$deadline = (Get-Date).AddSeconds(10);',
      'while((Get-Date) -lt $deadline){',
      '  $alive = @(Get-CimInstance Win32_Process -Filter "Name=\'Grok Bot.exe\'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -notmatch \'--type=\' });',
      '  if($alive.Count -eq 0){ break }',
      '  Start-Sleep -Milliseconds 250',
      '}',
      '$left = @(Get-CimInstance Win32_Process -Filter "Name=\'Grok Bot.exe\'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -notmatch \'--type=\' });',
      'if($left.Count -gt 0){ exit 2 }',
    ].join(' ');
    try {
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', closeCmd], {
        windowsHide: true,
        timeout: 15000,
      });
    } catch (error) {
      if (error && error.code === 2) {
        throw new Error('原有 Grok Bot 窗口未能自动关闭，请先手动退出后再重试接入');
      }
      throw error;
    }
  }
  await launchHost(exe, port);
  return { launched: true, exe, port };
}

function getShortcutBackupDir() {
  const localAppData = process.env.LOCALAPPDATA || process.env.APPDATA || '';
  return path.join(localAppData, 'GrokDesktopSuite', 'HostConnection');
}

function hasShortcutBackup() {
  const manifest = path.join(getShortcutBackupDir(), 'manifest.json');
  return fs.existsSync(manifest);
}

async function installShortcutLink(hostPath) {
  const exe = await resolveHostExecutable(hostPath);
  if (!exe || !fs.existsSync(exe)) throw new Error('找不到 Grok Bot.exe');
  const backupDir = getShortcutBackupDir();
  const backups = path.join(backupDir, 'backups');
  const manifestPath = path.join(backupDir, 'manifest.json');
  const suiteDir = path.resolve(__dirname, "..");
  const launcher = process.env.GROK_SUITE_LAUNCHER;
  const suiteExe = launcher && fs.existsSync(launcher) ? launcher : path.join(suiteDir, "runtime", "electron.exe");
  if (!fs.existsSync(suiteExe)) throw new Error("找不到套件运行时");
  const ps = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$exe = $env:GROK_HOST_EXE
$suiteExe = $env:GROK_SUITE_EXE
$suiteDir = $env:GROK_SUITE_DIR
$suiteArgs = '"' + $suiteDir + '" --suite'
$backupDir = $env:GROK_BACKUP_DIR
$backups = Join-Path $backupDir 'backups'
$manifestPath = Join-Path $backupDir 'manifest.json'
New-Item -ItemType Directory -Force -Path $backups | Out-Null

$roots = @(
  [Environment]::GetFolderPath('DesktopDirectory'),
  [Environment]::GetFolderPath('Programs'),
  (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar')
) | Where-Object { $_ -and (Test-Path $_) }

$found = @()
foreach($r in $roots){
  $found += Get-ChildItem -Path $r -Filter '*Grok*.lnk' -Depth 2 -ErrorAction SilentlyContinue | Where-Object {
    try {
      $sc = $shell.CreateShortcut($_.FullName)
      [string]::Equals($sc.TargetPath, $exe, [System.StringComparison]::OrdinalIgnoreCase)
    } catch { $false }
  }
}

$entries = @()
if(Test-Path $manifestPath){
  try {
    $raw = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
    if($raw -is [System.Array]){ $entries = @($raw) } elseif($raw){ $entries = @($raw) }
  } catch { $entries = @() }
}

$patched = 0
foreach($lnk in $found){
  $sc = $shell.CreateShortcut($lnk.FullName)
  $existing = $entries | Where-Object { $_.path -eq $lnk.FullName } | Select-Object -First 1
  if(-not $existing){
    $safeName = ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($lnk.FullName)) -replace '[^A-Za-z0-9]','') + '.lnk'
    $bak = Join-Path $backups $safeName
    Copy-Item -LiteralPath $lnk.FullName -Destination $bak -Force
    $entries += [pscustomobject]@{ path = $lnk.FullName; backup = $bak; origArgs = $sc.Arguments; created = $false }
  }
  ConvertTo-Json -InputObject @($entries) -Depth 4 | Set-Content -Path $manifestPath -Encoding UTF8
  if (!$sc.IconLocation -or $sc.IconLocation -eq ',0') { $sc.IconLocation = "$exe,0" }
  $sc.TargetPath = $suiteExe
  $sc.Arguments = $suiteArgs
  $sc.WorkingDirectory = $suiteDir
  $sc.Save()
  $patched++
}

if($patched -eq 0 -and $entries.Count -eq 0){
  $desk = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Grok Bot (星语连接).lnk'
  if(-not (Test-Path $desk)){
    $sc = $shell.CreateShortcut($desk)
    $sc.TargetPath = $suiteExe
    $sc.Arguments = $suiteArgs
    $sc.WorkingDirectory = $suiteDir
    $sc.IconLocation = "$exe,0"
    $sc.Save()
    $entries += [pscustomobject]@{ path = $desk; backup = ''; origArgs = ''; created = $true }
  } else {
    $sc = $shell.CreateShortcut($desk)
    $sc.TargetPath = $suiteExe
    $sc.Arguments = $suiteArgs
    $sc.Save()
  }
  $patched = 1
}

ConvertTo-Json -InputObject @($entries) -Depth 4 | Set-Content -Path $manifestPath -Encoding UTF8
Write-Output $patched
`;
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    timeout: 25000,
    env: {
      ...process.env,
      GROK_HOST_EXE: path.normalize(exe),
      GROK_SUITE_EXE: suiteExe,
      GROK_SUITE_DIR: suiteDir,
      GROK_STABLE_ENTRY: suiteExe === launcher ? '1' : '0',
      GROK_BACKUP_DIR: backupDir,
    },
  });
  return { count: Number(String(stdout).trim()) || 0 };
}

async function restoreShortcutLink() {
  const backupDir = getShortcutBackupDir();
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return { restored: 0 };
  const ps = `
$ErrorActionPreference = 'Stop'
$manifestPath = $env:GROK_MANIFEST_PATH
$raw = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
$entries = if($raw -is [System.Array]){ @($raw) } elseif($raw){ @($raw) } else { @() }
$restored = 0
foreach($e in $entries){
  if($e.created -and (Test-Path $e.path)){
    Remove-Item -LiteralPath $e.path -Force -ErrorAction SilentlyContinue
    $restored++
  } elseif($e.backup -and (Test-Path $e.backup) -and (Test-Path $e.path)){
    Copy-Item -LiteralPath $e.backup -Destination $e.path -Force
    Remove-Item -LiteralPath $e.backup -Force -ErrorAction SilentlyContinue
    $restored++
  }
}
Remove-Item -LiteralPath $manifestPath -Force -ErrorAction SilentlyContinue
Write-Output $restored
`;
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    timeout: 25000,
    env: { ...process.env, GROK_MANIFEST_PATH: manifestPath },
  });
  return { restored: Number(String(stdout).trim()) || 0 };
}

module.exports = {
  findHostExecutable,
  getHostAppDataDir,
  hasShortcutBackup,
  installShortcutLink,
  launchHost,
  probeHostProcesses,
  readDesktopStatus,
  readDevToolsPort,
  restartHostWithDebug,
  restoreShortcutLink,
  resolveHostExecutable,
};


