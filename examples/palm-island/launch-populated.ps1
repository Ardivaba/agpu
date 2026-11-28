$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$project = Join-Path $PSScriptRoot 'project-populated.json'
$player = Join-Path $repo 'build\sgpu-player.exe'
$logs = Join-Path $PSScriptRoot '.sgpu\logs'
$cache = Join-Path $PSScriptRoot '.sgpu\spirv'
$env:SGPU_GSC = 'C:\w\gsc-gsx\gsc.exe'
$env:SGPU_KERNEL_INDIRECT = '1'
$env:SGPU_COMPILE_O_BUDGET_MS = '0'
Remove-Item Env:SGPU_VG_DISABLE -ErrorAction SilentlyContinue
Remove-Item Env:SGPU_GPU_PROFILE -ErrorAction SilentlyContinue
$shell = New-Object -ComObject WScript.Shell
$running = Get-CimInstance Win32_Process -Filter "Name='sgpu-player.exe'" | Where-Object { $_.CommandLine -like '*palm-island\project.json*' -and $_.CommandLine -notlike '*--headless*' }
if ($running) { $null = $shell.AppActivate([int]@($running)[0].ProcessId); return }
$null = New-Item -ItemType Directory -Force -Path $logs,$cache
# a newer build of the player (build, which a running player keeps from being copied in) is installed first
$built = Join-Path $repo 'build'
if (-not (Get-Process -Name 'sgpu-player' -ErrorAction SilentlyContinue)) {
  foreach ($file in 'sgpu-player.exe','sgpu.dll','sgpu-player.pdb','sgpu.pdb') {
    $from = Join-Path $built $file; $to = Join-Path (Split-Path $player) $file
    if ((Test-Path $from) -and ((-not (Test-Path $to)) -or ((Get-Item $from).LastWriteTime -gt (Get-Item $to).LastWriteTime))) { Copy-Item $from $to -Force }
  }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Start-Process -FilePath $player -ArgumentList @("`"$project`"",'--tools',"`"$repo\native\.toolchain`"",'--cache',"`"$cache`"",'--width','1920','--height','1080') -WorkingDirectory $repo -WindowStyle Normal -RedirectStandardOutput "$logs\palm-island-populated-$stamp.stdout.log" -RedirectStandardError "$logs\palm-island-populated-$stamp.stderr.log"
