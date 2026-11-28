$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$desktop = [Environment]::GetFolderPath('Desktop')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'Palm Island Editor.lnk'))
$link.TargetPath = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$link.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'launch.ps1') + '"'
$link.WorkingDirectory = $repo
$link.IconLocation = (Join-Path $repo 'build/sgpu-editor.exe') + ',0'
$link.Description = 'Synty World Editor — edit Palm Island with the native A&GPU renderer'
$link.Save()
Write-Output (Join-Path $desktop 'Palm Island Editor.lnk')
