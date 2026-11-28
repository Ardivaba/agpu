# One window to start any of the A&GPU demos: a button for each launcher next to this file.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$items = @(
    @{ Name = 'Palm City - Alley';  Note = 'Night alley: three crates a few steps ahead. Best first try.'; Script = 'launch-palmalley.ps1' },
    @{ Name = 'Palm City - Beach';  Note = 'The beach: crates on the sand, every vehicle.';               Script = 'launch-palmcity.ps1' },
    @{ Name = 'Palm City - Street'; Note = 'The street at night: crates on the sidewalk, the quad.';      Script = 'launch-palmstreet.ps1' },
    @{ Name = 'GSX menu demo';      Note = 'Tabs, a scrolling list (City), a text field (Settings).';     Script = 'launch-gsxmenu.ps1' },
    @{ Name = 'GSX Poker';          Note = "Texas hold'em against three players.";                        Script = 'launch-poker.ps1' }
)

$form = New-Object System.Windows.Forms.Form
$form.Text = 'A&GPU'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(18, 24, 30)
$form.ClientSize = New-Object System.Drawing.Size(460, (70 + $items.Count * 74 + 58))
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)

$title = New-Object System.Windows.Forms.Label
$title.Text = 'What do you want to run?'
$title.ForeColor = [System.Drawing.Color]::FromArgb(232, 237, 242)
$title.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 15)
$title.SetBounds(22, 18, 420, 34)
$form.Controls.Add($title)

$y = 66
foreach ($item in $items) {
    $path = Join-Path $here $item.Script
    $button = New-Object System.Windows.Forms.Button
    $button.Text = "$($item.Name)`n$($item.Note)"
    $button.TextAlign = 'MiddleLeft'
    $button.FlatStyle = 'Flat'
    $button.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(60, 72, 84)
    $button.FlatAppearance.MouseOverBackColor = [System.Drawing.Color]::FromArgb(48, 60, 72)
    $button.BackColor = [System.Drawing.Color]::FromArgb(30, 38, 46)
    $button.ForeColor = [System.Drawing.Color]::FromArgb(232, 237, 242)
    $button.Padding = New-Object System.Windows.Forms.Padding(12, 0, 0, 0)
    $button.SetBounds(22, $y, 416, 64)
    $button.Enabled = Test-Path $path
    $button.Tag = $path
    $button.Add_Click({
        Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory (Split-Path -Parent $this.Tag) `
            -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$($this.Tag)`"")
        $form.Close()
    })
    $form.Controls.Add($button)
    $y += 74
}

$help = New-Object System.Windows.Forms.Label
$help.Text = 'Palm City: Tab inventory, left mouse fire, right mouse aim, R reload, V vehicles, F1 effects. The first start of a map compiles shaders: the HUD can take a minute to appear.'
$help.ForeColor = [System.Drawing.Color]::FromArgb(130, 142, 154)
$help.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
$help.SetBounds(22, $y + 4, 416, 50)
$form.Controls.Add($help)

[void]$form.ShowDialog()
