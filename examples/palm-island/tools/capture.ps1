param(
    [ValidatePattern('^[a-z0-9-]+$')][string]$View = 'overview',
    [int]$Frames = 480
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$repo = [IO.Path]::GetFullPath((Join-Path $root '..\..'))
$review = Join-Path $root '.sgpu\review'
$null = New-Item -ItemType Directory -Force -Path $review
$env:SGPU_GSC = 'C:\w\gsc-skin\gsc.exe'
$env:SGPU_KERNEL_INDIRECT = '1'
$env:SGPU_COMPILE_O_BUDGET_MS = '0'
& node (Join-Path $PSScriptRoot 'review-camera.mjs') $View
if ($LASTEXITCODE -ne 0) { throw 'Review scene generation failed' }
$playerArguments = @("`"$root\project-review.json`"",'--tools',"`"$repo\native\.toolchain`"",'--cache',"`"$root\.sgpu\spirv`"",'--headless','--frames',"$Frames",'--dt','0.0166667','--pace','0.025','--width','1600','--height','900','--validation','--screenshot',"`"$review\$View.png`"",'--dump-components',"`"$review\$View-components.json`"",'--gpu-times',"`"$review\$View-times.txt`"")
if ($View -notin @('arrival','night-arrival')) { $playerArguments += @('--set-component','10:FlatWalker:Mounted=1') }
$captureProcess = Start-Process -FilePath "$repo\build\sgpu-player.exe" -ArgumentList $playerArguments -WorkingDirectory $repo -WindowStyle Hidden -PassThru -RedirectStandardOutput "$review\$View.stdout.log" -RedirectStandardError "$review\$View.stderr.log"
$captureProcess.WaitForExit()
Get-Content "$review\$View.stdout.log" -Tail 5
if (-not (Test-Path "$review\$View.png")) { throw 'Capture did not produce an image' }
if (-not (Select-String -LiteralPath "$review\$View.stdout.log" -SimpleMatch '"ok":true' -Quiet)) { throw 'Standalone validation failed' }
Write-Output "$review\$View.png"
