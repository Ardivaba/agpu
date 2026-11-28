$ErrorActionPreference = 'Stop'
$builderRepo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$builderDesktop = [Environment]::GetFolderPath('Desktop')
$builderShell = New-Object -ComObject WScript.Shell
$builderLink = $builderShell.CreateShortcut((Join-Path $builderDesktop 'Palm Island Builder - RmlUi.lnk'))
$builderLink.TargetPath = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$builderLink.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'launch-rml.ps1') + '"'
$builderLink.WorkingDirectory = $builderRepo
$builderLink.Description = 'Fullscreen contextual Synty world builder with RmlUi interface'
$builderLink.IconLocation = (Join-Path $builderRepo 'build/sgpu-builder.exe') + ',0'
$builderLink.Save()
Write-Output (Join-Path $builderDesktop 'Palm Island Builder - RmlUi.lnk')
