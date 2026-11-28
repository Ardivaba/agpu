param([string]$Project = '', [switch]$Build)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Project) { $Project = Join-Path $repo 'examples/palm-island/project.json' }
$binary = Join-Path $repo 'build/sgpu-editor.exe'
if (-not $env:SGPU_GSC -and (Test-Path -LiteralPath 'C:/w/gsc-skin/gsc.exe')) { $env:SGPU_GSC = 'C:/w/gsc-skin/gsc.exe' }
if (-not $env:SGPU_KERNEL_INDIRECT) { $env:SGPU_KERNEL_INDIRECT = '1' }
if (-not $env:SGPU_COMPILE_O_BUDGET_MS) { $env:SGPU_COMPILE_O_BUDGET_MS = '0' }
if ($Build -or -not (Test-Path -LiteralPath $binary)) {
    & node (Join-Path $PSScriptRoot 'build.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Editor build failed' }
}
$argsList = @('--project', ('"' + [IO.Path]::GetFullPath($Project) + '"'), '--repo', ('"' + $repo + '"'))
# This is the explicitly requested interactive editor window.
Start-Process -FilePath $binary -ArgumentList $argsList -WorkingDirectory $repo
