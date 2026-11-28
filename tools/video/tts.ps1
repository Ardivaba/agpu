# Narration for render.mjs: speaks each line of a JSON file ([{ "id": "...", "text": "..." }]) into OUT_DIR\<id>.wav
# with a Windows (OneCore) voice through WinRT.
#   powershell -NoProfile -File tts.ps1 lines.json OUT_DIR [voice] [rate]
param([string]$Lines, [string]$OutDir, [string]$Voice = "Microsoft George", [double]$Rate = 1.0)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$type) {
    $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    [void]$t.Wait(-1)
    $t.Result
}
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -eq $Voice }
if ($v) { $synth.Voice = $v }
$synth.Options.SpeakingRate = $Rate
New-Item -ItemType Directory -Force $OutDir | Out-Null
foreach ($l in (Get-Content -Raw -Encoding UTF8 $Lines | ConvertFrom-Json)) {
    $stream = Await ($synth.SynthesizeTextToStreamAsync($l.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    [void](Await ($reader.LoadAsync([uint32]$stream.Size)) ([uint32]))
    $bytes = New-Object byte[] ([int]$stream.Size)
    $reader.ReadBytes($bytes)
    [IO.File]::WriteAllBytes((Join-Path $OutDir ($l.id + ".wav")), $bytes)
}
