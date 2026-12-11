param([Parameter(Mandatory=$true)][string]$RuntimeDir, [string]$NativeBinaries, [string]$OutputDir)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath "$root/package.json" -Raw | ConvertFrom-Json).version
if (!$OutputDir) { $OutputDir = Join-Path $root 'dist' }
New-Item -ItemType Directory -Force $OutputDir | Out-Null
$OutputDir = (Get-Item -LiteralPath $OutputDir).FullName
if ((Get-Content -LiteralPath (Join-Path $RuntimeDir 'version') -Raw).Trim() -ne '45.1.0') { throw 'Expected Electron 45.1.0 Windows x64.' }
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$stage = Join-Path $OutputDir ('stage-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $stage 'payload'
New-Item -ItemType Directory -Force "$payload/runtime" | Out-Null
foreach ($name in 'src','assets','package.json','LICENSE','README.md','README.en.md','THIRD-PARTY-WindowFollower-LICENSE.txt') {
  Copy-Item -LiteralPath (Join-Path $root $name) -Destination $payload -Recurse
}
Get-ChildItem -LiteralPath $RuntimeDir | Where-Object { $_.Name -notin @('debug.log','manager') } | Copy-Item -Destination "$payload/runtime" -Recurse
foreach ($program in 'WindowFollower','CursorHook') {
  & $csc /nologo /platform:x64 /optimize ("/out:"+(Join-Path $payload "src\native\$program.exe")) (Join-Path $payload "src\native\$program.cs")
  if ($LASTEXITCODE -ne 0) { throw "Compilation failed: $program" }
}
if ($NativeBinaries -and (Test-Path -LiteralPath "$NativeBinaries/GrokCursorHook.dll")) {
  Copy-Item -LiteralPath "$NativeBinaries/GrokCursorHook.dll" "$payload/src/native"
} elseif (Get-Command cl.exe -ErrorAction SilentlyContinue) {
  Push-Location "$payload/src/native"
  try {
    & cl.exe /nologo /LD /O2 GrokCursorHook.c user32.lib /link /MACHINE:X64 /OUT:GrokCursorHook.dll
    if ($LASTEXITCODE -ne 0) { throw 'GrokCursorHook build failed.' }
    foreach ($name in 'GrokCursorHook.obj','GrokCursorHook.lib','GrokCursorHook.exp') {
      if (Test-Path -LiteralPath $name) { Remove-Item -LiteralPath $name }
    }
  } finally { Pop-Location }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = Join-Path $stage 'Payload.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($payload,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)
$exe = Join-Path $OutputDir "Grok-Desktop-Suite-$version-win-x64.exe"
& $csc /nologo /target:winexe /platform:x64 /optimize /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll ("/resource:$archive,Payload.zip") ("/out:$exe") (Join-Path $PSScriptRoot "Launcher.cs")
if ($LASTEXITCODE -ne 0) { throw 'Launcher build failed.' }
$hash = (Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant()
"$hash  $([IO.Path]::GetFileName($exe))" | Set-Content -Encoding ascii (Join-Path $OutputDir 'SHA256SUMS.txt')
Write-Output $exe

# Remove only this build's checked staging directory after successful packaging.
$resolvedStage = [IO.Path]::GetFullPath($stage)
$resolvedOutput = [IO.Path]::GetFullPath($OutputDir).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if ($resolvedStage.StartsWith($resolvedOutput, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedStage) -like 'stage-*') {
  Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}

