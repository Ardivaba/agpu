$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$project = Join-Path $PSScriptRoot 'project.json'
$player = Join-Path $repo 'build\sgpu-player.exe'
$logs = Join-Path $PSScriptRoot '.sgpu\logs'
$cache = Join-Path $PSScriptRoot '.sgpu\spirv'
$env:SGPU_GSC = 'C:\w\gsc-gsx\gsc.exe'
$env:SGPU_KERNEL_INDIRECT = '1'
$env:SGPU_COMPILE_O_BUDGET_MS = '0'
Remove-Item Env:SGPU_VG_DISABLE -ErrorAction SilentlyContinue
Remove-Item Env:SGPU_GPU_PROFILE -ErrorAction SilentlyContinue
$shell = New-Object -ComObject WScript.Shell
$running = Get-CimInstance Win32_Process -Filter "Name='sgpu-player.exe'" | Where-Object { $_.CommandLine -like '*basedefense\project*.json*' -and $_.CommandLine -notlike '*--headless*' }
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
# what the game kept: slot 0 is the prestige (Game), slots 1 to 3 the settings, medals and ledger (Profile)
$kept = $false
$scene = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'scene.json'))
$save = Join-Path $PSScriptRoot '.sgpu\save0.txt'
if (Test-Path $save) {
  $v = (Get-Content $save -TotalCount 1) -split ' '
  $scene = $scene.Replace('{"type":"Game"}', ('{"type":"Game","SavedPrestige":' + [int]$v[0] + ',"SavedPoints":' + [int]$v[1] + ',"SavedPerks":' + [int]$v[2] + ',"SavedMore0":' + [int][double]$v[3] + ',"SavedMore1":' + [int][double]$v[4] + ',"SavedMore2":' + [int][double]$v[5] + ',"SavedBest":' + $(if ($v.Count -gt 6) { [int][double]$v[6] } else { 0 }) + '}'))
  $kept = $true
}
$own = '{"type":"Profile"'
foreach ($slot in 1, 2, 3) {
  $file = Join-Path $PSScriptRoot ".sgpu\save$slot.txt"
  if (Test-Path $file) {
    $v = (Get-Content $file -TotalCount 1) -split ' '
    if ($v.Count -ge 7) {
      $own += ',"SavedA' + $slot + '":' + $v[0] + ',"SavedB' + $slot + '":' + $v[1] + ',"SavedC' + $slot + '":' + $v[2] + ',"SavedX' + $slot + '":' + $v[3]
      if ($slot -gt 1) { $own += ',"SavedY' + $slot + '":' + $v[4] + ',"SavedZ' + $slot + '":' + $v[5] + ',"SavedW' + $slot + '":' + $v[6] }
      $kept = $true
    }
  }
}
$scene = $scene.Replace('{"type":"Profile"}', $own + '}')
if ($kept) {
  [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'scene-save.json'), $scene)
  $text = [IO.File]::ReadAllText($project).Replace('"scene": "scene.json"', '"scene": "scene-save.json"')
  $project = Join-Path $PSScriptRoot 'project-save.json'
  [IO.File]::WriteAllText($project, $text)
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Start-Process -FilePath $player -ArgumentList @("`"$project`"",'--tools',"`"$repo\native\.toolchain`"",'--cache',"`"$cache`"",'--width','1920','--height','1080','--no-pointer-lock') -WorkingDirectory $repo -WindowStyle Normal -RedirectStandardOutput "$logs\basedefense-$stamp.stdout.log" -RedirectStandardError "$logs\basedefense-$stamp.stderr.log"
