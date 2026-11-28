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
$running = Get-CimInstance Win32_Process -Filter "Name='sgpu-player.exe'" | Where-Object { $_.CommandLine -like '*party\project*.json*' -and $_.CommandLine -notlike '*--headless*' }
if ($running) { $null = $shell.AppActivate([int]@($running)[0].ProcessId); return }
$null = New-Item -ItemType Directory -Force -Path $logs,$cache
$built = Join-Path $repo 'build'
if (-not (Get-Process -Name 'sgpu-player' -ErrorAction SilentlyContinue)) {
  foreach ($file in 'sgpu-player.exe','sgpu.dll','sgpu-player.pdb','sgpu.pdb') {
    $from = Join-Path $built $file; $to = Join-Path (Split-Path $player) $file
    if ((Test-Path $from) -and ((-not (Test-Path $to)) -or ((Get-Item $from).LastWriteTime -gt (Get-Item $to).LastWriteTime))) { Copy-Item $from $to -Force }
  }
}
# what the game kept: slot 1 is the settings (Profile), and the seats they chose go to the match (Party)
$save = Join-Path $PSScriptRoot '.sgpu\save1.txt'
if (Test-Path $save) {
  $v = (Get-Content $save -TotalCount 1) -split ' '
  if ($v.Count -ge 4) {
    $levels = [long]$v[0]; $seats = [Math]::Min([Math]::Max(($levels -shr 20) -band 15, 2), 8)
    $scene = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'scene.json'))
    $scene = $scene.Replace('"type":"Profile"', ('"type":"Profile","SavedA1":' + $levels + ',"SavedB1":' + [long]$v[1] + ',"SavedC1":' + [long]$v[2] + ',"SavedX1":' + $v[3]))
    $scene = $scene.Replace('"type":"Party"', ('"type":"Party","Seats":' + $seats))
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'scene-save.json'), $scene)
    $text = [IO.File]::ReadAllText($project).Replace('"scene": "scene.json"', '"scene": "scene-save.json"')
    $project = Join-Path $PSScriptRoot 'project-save.json'
    [IO.File]::WriteAllText($project, $text)
  }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$arguments = @($project, '--tools', (Join-Path $repo '.toolchain'), '--cache', $cache, '--width', '1920', '--height', '1080')
Start-Process -FilePath $player -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -RedirectStandardOutput (Join-Path $logs "$stamp.out.log") -RedirectStandardError (Join-Path $logs "$stamp.err.log")
