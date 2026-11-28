param([string]$Project = '', [switch]$Build)
$ErrorActionPreference = 'Stop'
$builderRepo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Project) { $Project = Join-Path $builderRepo 'examples/palm-island/project.json' }
$builderBinary = Join-Path $builderRepo 'build/sgpu-builder.exe'
$builderPending = Join-Path $builderRepo 'build/sgpu-builder-next.exe'
if (-not $env:SGPU_GSC -and (Test-Path -LiteralPath 'C:/w/gsc-skin/gsc.exe')) { $env:SGPU_GSC = 'C:/w/gsc-skin/gsc.exe' }
if ($Build -or -not (Test-Path -LiteralPath $builderBinary)) {
    & node (Join-Path $PSScriptRoot 'build-game.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'RmlUi builder build failed' }
}
if ((Test-Path -LiteralPath $builderPending) -and (!(Test-Path -LiteralPath $builderBinary) -or (Get-Item -LiteralPath $builderPending).LastWriteTimeUtc -gt (Get-Item -LiteralPath $builderBinary).LastWriteTimeUtc)) {
    try { Copy-Item -LiteralPath $builderPending -Destination $builderBinary -Force }
    catch { $builderBinary = $builderPending }
}
$builderArgs = @('--project', ('"' + [IO.Path]::GetFullPath($Project) + '"'), '--repo', ('"' + $builderRepo + '"'))
# Explicitly requested interactive editor window.
Start-Process -FilePath $builderBinary -ArgumentList $builderArgs -WorkingDirectory $builderRepo
