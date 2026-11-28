$ErrorActionPreference = 'Stop'
$repo = 'C:\Users\Shadow\Desktop\workspace\sbox-public'
$out = Join-Path $repo 'tests\out\standalone'
$player = 'C:\w\gsx-build\sgpu-player.exe'   # the gsx branch's runtime: GSX (the Tab inventory) on top of build87
# The Synty project straight from the repo (examples/synty): edits to scene.json and Code/ hot-reload while it runs.
$project = "$repo\native\examples\synty\project-street.json"
$cache = 'C:\w\palmstreet-cache'
$env:SGPU_GSC = 'C:\w\gsc-gsx\gsc.exe'   # the GPU# compiler with the GSX front end
$env:SGPU_KERNEL_INDIRECT = '1'
# The optimiser unbudgeted: the driver compiles the optimised ragdoll brain in 90 s cold instead of 130 s from the plain modules.
$env:SGPU_COMPILE_O_BUDGET_MS = '0'
Remove-Item Env:SGPU_VG_DISABLE -ErrorAction SilentlyContinue
Remove-Item Env:SGPU_GPU_PROFILE -ErrorAction SilentlyContinue
$shell = New-Object -ComObject WScript.Shell
# One windowed Palm City at a time: two players on one project folder share its shader cache and stall each other.
$running = Get-CimInstance Win32_Process -Filter "Name='sgpu-player.exe'" | Where-Object { $_.CommandLine -like '*examples\synty\project-street*' -and $_.CommandLine -notlike '*--headless*' }
if ($running) {
    $null = $shell.Popup("Palm City Street is already running (pid $(@($running)[0].ProcessId)).`nIf no window shows yet, it is still compiling shaders: it opens by itself.", 6, 'Palm City Street', 64)
    return
}
$null = $shell.Popup("Starting Palm City Street (Synty)...`nThe first start compiles shaders (a few seconds); the window opens when ready.", 3, 'Palm City Street', 64)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$p = Start-Process -FilePath $player -ArgumentList @("`"$project`"",'--tools',"`"$repo\native\.toolchain`"",'--cache',"`"$cache`"",'--width','1920','--height','1080') -WorkingDirectory $repo -WindowStyle Normal -PassThru -RedirectStandardOutput "$out\palmstreet-$stamp.stdout.log" -RedirectStandardError "$out\palmstreet-$stamp.stderr.log"
"pid $($p.Id) logs $out\palmstreet-$stamp.*.log"
