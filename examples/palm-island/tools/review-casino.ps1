param(
    [int]$Frames = 90,
    [string[]]$Views = @(
        'casino-foyer', 'casino-hall', 'casino-billiards', 'casino-vault',
        'casino-counting', 'casino-office', 'casino-staff', 'casino-washrooms',
        'casino-corridor', 'casino-core',
        'casino-upper-poker', 'casino-upper-private-a', 'casino-upper-private-b',
        'casino-upper-private-dining', 'casino-upper-members', 'casino-upper-dining',
        'casino-upper-cocktail', 'casino-upper-security', 'casino-upper-it',
        'casino-upper-kitchen', 'casino-upper-pantry', 'casino-upper-washrooms',
        'casino-upper-accessible', 'casino-upper-washroom-lobby',
        'casino-upper-service', 'casino-upper-west-lobby',
        'casino-upper-north-gallery', 'casino-upper-gallery', 'casino-upper-public-lobby',
        'casino-arrival', 'casino-dropoff', 'casino-parking', 'casino-deliveries'
    )
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$reviewPath = Join-Path $projectRoot '.sgpu/review'
$results = @()
# capture.ps1 shares a review scene/project, so always run these serially.
foreach ($view in $Views) {
    foreach ($prefix in @('', 'night-')) {
        $captureView = $prefix + $view
        & (Join-Path $PSScriptRoot 'capture.ps1') -View $captureView -Frames $Frames
        $log = Get-Content -LiteralPath (Join-Path $reviewPath ($captureView + '.stdout.log')) -Raw
        $match = [regex]::Match($log, 'SGPU_RESULT (\{[^\r\n]+\})')
        if (-not $match.Success) { throw "Missing runtime result for $captureView" }
        $engine = $match.Groups[1].Value | ConvertFrom-Json
        if (-not $engine.ok -or $engine.validation_errors -ne 0) { throw "Runtime validation failed for $captureView" }
        $results += [pscustomobject]@{ view = $captureView; engine = $engine; image = "$captureView.png" }
        $results | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $reviewPath 'casino-walkthrough-captures.json') -Encoding UTF8
    }
}
Write-Output ("Captured {0} casino day/night views." -f $results.Count)
