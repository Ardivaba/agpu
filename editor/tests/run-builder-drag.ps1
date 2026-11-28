param([Parameter(Mandatory=$true)][string]$FixtureDirectory, [string]$Binary = "", [switch]$QuickPalette)
# Prepare an isolated fixture with node editor/tests/builder-integration.mjs --prepare-only.
# This test shows its own window and drives the real pointer.
$ErrorActionPreference='Stop'
$dragRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if(!$Binary){$Binary=Join-Path $dragRoot "build/sgpu-builder.exe"}
$Binary=[IO.Path]::GetFullPath($Binary)
$dragWork=[IO.Path]::GetFullPath($FixtureDirectory)
if(!(Test-Path -LiteralPath "$dragWork/fixture.json")){throw "Prepare a disposable builder integration fixture first"}
Add-Type @"
using System;using System.Runtime.InteropServices;
public class DragProbe {
[StructLayout(LayoutKind.Sequential)]public struct Point{public int X,Y;}
[DllImport("user32.dll")]public static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr w,int c);
[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr w,uint flags);
[DllImport("user32.dll", CharSet=CharSet.Unicode)]public static extern IntPtr FindWindow(string cls,string name);
[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(Point p);
[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr w);
[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr w,uint msg,UIntPtr wp,IntPtr lp);
[DllImport("user32.dll")]public static extern IntPtr CreateWindowEx(uint ex,string cls,string title,uint style,int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param);
[DllImport("user32.dll")]public static extern bool DestroyWindow(IntPtr w);
[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
[DllImport("user32.dll")]public static extern bool ClientToScreen(IntPtr w,ref Point p);
[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")]public static extern int GetSystemMetrics(int index);
[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
}
"@
[DragProbe]::SetProcessDpiAwarenessContext([IntPtr](-4))|Out-Null
trap {
    [DragProbe]::keybd_event(16,0,2,[UIntPtr]::Zero)
    [DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    if($dragFocusWindow -and $dragFocusWindow -ne [IntPtr]::Zero){[DragProbe]::DestroyWindow($dragFocusWindow)|Out-Null}
    if($dragProcess -and !$dragProcess.HasExited){Stop-Process -Id $dragProcess.Id -ErrorAction SilentlyContinue}
    throw $_
}
$dragRun=[DateTime]::Now.Ticks
$dragStart="$dragWork/drag-start-$dragRun.json"
$dragAfterPath="$dragWork/drag-after-$dragRun.json"
$dragActions=@(
@{frame=5;action='camera';position=@(0,1.62,3);yaw=0;pitch=0},
@{frame=25;action='tool-place'},@{frame=45;action='world-click'},
@{frame=55;action='search_assets';query='Clock'},
@{frame=90;action='probe';path=$dragStart},
@{frame=300;action='probe';path=$dragAfterPath}
)
if($QuickPalette){$dragActions=@(@{frame=5;action='camera';position=@(0,1.62,3);yaw=0;pitch=0},@{frame=25;action='tool-select'},@{frame=90;action='probe';path=$dragStart})}
foreach($dragFrame in 105..7170){if(($dragFrame % 15) -eq 0){$dragActions+=@{frame=$dragFrame;action="probe";path=$dragAfterPath};$dragActions+=@{frame=$dragFrame;action="capture";when='dragging';path="$dragWork/drag-preview.png"}}}
$dragActions|ConvertTo-Json -Depth 5|Set-Content "$dragWork/drag-actions.json" -Encoding UTF8
$dragArgs=@('--repo',('"'+$dragRoot+'"'),'--project',('"'+$dragWork+'/project.json"'),'--width','1600','--height','1000','--frames','7200','--automation',('"'+$dragWork+'/drag-actions.json"'),'--report',('"'+$dragWork+'/drag-report.json"'),'--screenshot',('"'+$dragWork+'/drag.png"'),'--validation')
$dragProcess=Start-Process -FilePath $Binary -ArgumentList $dragArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput "$dragWork/drag.log" -RedirectStandardError "$dragWork/drag-errors.log"
$dragDeadline=(Get-Date).AddSeconds(90)
while(!(Test-Path $dragStart)){if((Get-Date)-gt $dragDeadline){throw 'Probe timeout'};Start-Sleep -Milliseconds 100}
$dragProcess.Refresh();$dragWindow=[DragProbe]::FindWindow("SgpuContextBuilder","A&GPU Builder - Automated check");if($dragWindow -eq [IntPtr]::Zero){throw "Test window missing"}
[DragProbe]::ShowWindow($dragWindow,5)|Out-Null
[DragProbe]::SetForegroundWindow($dragWindow)|Out-Null
Start-Sleep -Milliseconds 300
if([DragProbe]::GetAncestor([DragProbe]::GetForegroundWindow(),2) -ne $dragWindow){throw "Test window did not receive focus; no input sent. Close other interactive builder sessions before running this pointer test."}
function Press-Key([byte]$code){[DragProbe]::keybd_event($code,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60;[DragProbe]::keybd_event($code,0,2,[UIntPtr]::Zero);Start-Sleep -Milliseconds 100}
function Read-Probe{
    $previousStamp=if(Test-Path $dragAfterPath){(Get-Item $dragAfterPath).LastWriteTimeUtc}else{[DateTime]::MinValue}
    $probeDeadline=(Get-Date).AddSeconds(8);Start-Sleep -Milliseconds 120
    do{if((Test-Path $dragAfterPath) -and (Get-Item $dragAfterPath).LastWriteTimeUtc -gt $previousStamp){try{return Get-Content $dragAfterPath -Raw|ConvertFrom-Json}catch{}}
        if($dragProcess.HasExited){throw 'Builder exited before the pointer regression completed'};Start-Sleep -Milliseconds 30
    }while((Get-Date)-lt $probeDeadline)
    throw 'Fresh pointer probe timeout'
}
$dragProbe=Read-Probe
if($QuickPalette){
    # An editor launched in the background correctly declines capture. Establish
    # explicit foreground FPS input instead of relying on a startup cursor warp.
    if($dragProbe.playerControl){Press-Key 9;$dragProbe=Read-Probe}
    if(!$dragProbe.gizmoMode){Press-Key 9;$dragProbe=Read-Probe}
    $quickStartPoint=New-Object DragProbe+Point;$quickStartPoint.X=800;$quickStartPoint.Y=500
    [DragProbe]::ClientToScreen($dragWindow,[ref]$quickStartPoint)|Out-Null
    [DragProbe]::SetCursorPos($quickStartPoint.X,$quickStartPoint.Y)|Out-Null
    Press-Key 9;$dragProbe=Read-Probe
    if(!$dragProbe.playerControl -or $dragProbe.gizmoMode){throw 'Quick palette test could not establish foreground FPS capture'}
    [DragProbe]::keybd_event(16,0,0,[UIntPtr]::Zero)
    [DragProbe]::mouse_event(8,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60
    [DragProbe]::mouse_event(16,0,0,0,[UIntPtr]::Zero)
    # Keep Shift held through the entire drag/drop. It must not turn dropping
    # into world selection or reopen the ordinary browser.
    Start-Sleep -Milliseconds 250
    foreach($letter in 'CLOK'.ToCharArray()){[DragProbe]::keybd_event([byte]$letter,0,0,[UIntPtr]::Zero);[DragProbe]::keybd_event([byte]$letter,0,2,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60}
    $quickDeadline=(Get-Date).AddSeconds(8)
    while(!(Test-Path $dragAfterPath)){if((Get-Date)-gt $quickDeadline){throw 'Quick palette probe timeout'};Start-Sleep -Milliseconds 100}
    Start-Sleep -Milliseconds 650
    $dragProbe=Get-Content $dragAfterPath -Raw|ConvertFrom-Json
    if(!$dragProbe.paletteVisible){throw 'Shift right-click did not open quick palette'}
}
$dragCard=$dragProbe.elements|Where-Object {$_.action -eq 'asset:editor_cca0db62f983b861'}|Select-Object -First 1
if(!$dragCard){throw 'Clock card missing'}
$dragPoint=New-Object DragProbe+Point
$dragPoint.X=[int]($dragCard.rect[0]+$dragCard.rect[2]/2);$dragPoint.Y=[int]($dragCard.rect[1]+$dragCard.rect[3]/2)
[DragProbe]::ClientToScreen($dragWindow,[ref]$dragPoint)|Out-Null
[DragProbe]::SetCursorPos($dragPoint.X,$dragPoint.Y)|Out-Null
Write-Output "window=$dragWindow foreground=$([DragProbe]::GetForegroundWindow()) point=$($dragPoint.X),$($dragPoint.Y) under=$([DragProbe]::WindowFromPoint($dragPoint))"
Start-Sleep -Milliseconds 100
[DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
Start-Sleep -Milliseconds 100
[DragProbe]::SetCursorPos(($dragPoint.X+20),($dragPoint.Y+20))|Out-Null
Start-Sleep -Milliseconds 400
$dragDestination=New-Object DragProbe+Point;$dragDestination.X=800;$dragDestination.Y=500
[DragProbe]::ClientToScreen($dragWindow,[ref]$dragDestination)|Out-Null
[DragProbe]::SetCursorPos($dragDestination.X,$dragDestination.Y)|Out-Null
Start-Sleep -Milliseconds 900
[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
if($QuickPalette){[DragProbe]::keybd_event(16,0,2,[UIntPtr]::Zero)}
Start-Sleep -Milliseconds 600
function Click-Mouse{[DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60;[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 100}
if($QuickPalette){
    $quickPlaced=Read-Probe
    if($quickPlaced.paletteVisible -or $quickPlaced.dragPlacement){throw 'Quick drop left a palette or placement drag open'}
    Click-Mouse
    $quickAfterClick=Read-Probe
    if($quickAfterClick.paletteVisible){throw 'Click after quick drop reopened the full asset browser'}
    if(($quickAfterClick.selection -join ',') -ne ($quickPlaced.selection -join ',')){throw 'Click after quick drop changed selection'}
}
Press-Key 49
[DragProbe]::keybd_event(16,0,0,[UIntPtr]::Zero);Click-Mouse;[DragProbe]::keybd_event(16,0,2,[UIntPtr]::Zero)
$dragSelected=Read-Probe
Press-Key 50
[DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 150
[DragProbe]::mouse_event(1,25,0,0,[UIntPtr]::Zero)
$moveHeld=Read-Probe
if(!$moveHeld.carrying -or $moveHeld.mouseTransform){throw 'Move must carry while held without freezing camera'}
if([Math]::Abs($moveHeld.yaw-$dragSelected.yaw) -lt 1){throw 'Held Move did not allow camera look'}
[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
$moveReleased=Read-Probe
if($moveReleased.carrying){throw 'Move stayed attached after left-button release'}
if([Math]::Abs($moveReleased.selectionPosition[0]-$dragSelected.selectionPosition[0]) -lt .05){throw 'Releasing Move did not commit the carried position'}
[DragProbe]::mouse_event(1,10,0,0,[UIntPtr]::Zero)
$moveStopped=Read-Probe
if(($moveStopped.selectionPosition -join ',') -ne ($moveReleased.selectionPosition -join ',')){throw 'Object continued following camera after release'}
[DragProbe]::keybd_event(17,0,0,[UIntPtr]::Zero);Press-Key 90;[DragProbe]::keybd_event(17,0,2,[UIntPtr]::Zero)
$moveUndone=Read-Probe
if(($moveUndone.selectionPosition -join ',') -ne ($dragSelected.selectionPosition -join ',')){throw 'Held move was not one undoable edit'}
# No delay between down/up: both may be consumed in a single UI tick.
foreach($holdTool in @(50,51,52)){
    Press-Key $holdTool
    [DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    $quickTransform=Read-Probe
    if($quickTransform.carrying -or $quickTransform.mouseTransform){throw "Quick click left tool $holdTool latched"}
}
$dragSelected=Read-Probe
Press-Key 51
[DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 150
[DragProbe]::mouse_event(1,45,20,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 200
[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
$dragRotated=Read-Probe
if([Math]::Abs($dragRotated.yaw-$dragSelected.yaw) -gt 0.01 -or [Math]::Abs($dragRotated.pitch-$dragSelected.pitch) -gt 0.01){throw 'FPS rotate moved the camera'}
Press-Key 52
[DragProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 150
[DragProbe]::mouse_event(1,0,([uint32]::MaxValue-19),0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 200
[DragProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
Press-Key 9
$dragCursor=Read-Probe
if(!$dragCursor.gizmoMode -or $dragCursor.playerControl){throw 'Tab did not release cursor'}
Press-Key 49
$dragEmpty=New-Object DragProbe+Point;$dragEmpty.X=1200;$dragEmpty.Y=600
[DragProbe]::ClientToScreen($dragWindow,[ref]$dragEmpty)|Out-Null;[DragProbe]::SetCursorPos($dragEmpty.X,$dragEmpty.Y)|Out-Null
Click-Mouse
$dragNoSelect=Read-Probe
if(($dragNoSelect.selection -join ',') -ne ($dragSelected.selection -join ',')){throw 'Ordinary cursor click changed selection'}
[DragProbe]::keybd_event(16,0,0,[UIntPtr]::Zero);Click-Mouse;[DragProbe]::keybd_event(16,0,2,[UIntPtr]::Zero)
$dragProtected=Read-Probe
if(($dragProtected.selection -join ',') -ne ($dragSelected.selection -join ',')){throw 'Protected wall replaced the selection'}
Press-Key 9
Start-Sleep -Milliseconds 250
Press-Key 27
Press-Key 9
$dragMenuClosed=Read-Probe
if($dragMenuClosed.gizmoMode -or !$dragMenuClosed.playerControl){throw "Tab from Options did not return to FPS"}
# A single absolute event cannot catch the old recenter-feedback loop. Exercise
# sustained streams, stationary echoes, and ten separate capture baselines.
for($captureCycle=0;$captureCycle -lt 10;$captureCycle++){
    Press-Key 9
    $capturePoint=New-Object DragProbe+Point;$capturePoint.X=500+($captureCycle%3)*120;$capturePoint.Y=250+($captureCycle%2)*90
    [DragProbe]::ClientToScreen($dragWindow,[ref]$capturePoint)|Out-Null
    [DragProbe]::SetCursorPos($capturePoint.X,$capturePoint.Y)|Out-Null
    $captureBefore=Read-Probe
    if(!$captureBefore.gizmoMode -or $captureBefore.playerControl){throw "Cycle ${captureCycle}: failed to release cursor"}
    Press-Key 9
    $absoluteX=[uint32](($capturePoint.X-[DragProbe]::GetSystemMetrics(76))*65535/([DragProbe]::GetSystemMetrics(78)-1))
    $absoluteY=[uint32](($capturePoint.Y-[DragProbe]::GetSystemMetrics(77))*65535/([DragProbe]::GetSystemMetrics(79)-1))
    for($echo=0;$echo -lt 16;$echo++){[DragProbe]::mouse_event(0xC001,$absoluteX,$absoluteY,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
    $captureAfter=Read-Probe
    if(!$captureAfter.playerControl){throw "Cycle ${captureCycle}: failed to capture FPS pointer"}
    if([Math]::Abs($captureAfter.yaw-$captureBefore.yaw) -gt .05 -or [Math]::Abs($captureAfter.pitch-$captureBefore.pitch) -gt .05){throw "Cycle ${captureCycle}: stationary absolute capture moved camera: yaw $($captureBefore.yaw) -> $($captureAfter.yaw), pitch $($captureBefore.pitch) -> $($captureAfter.pitch)"}
    for($absoluteStep=1;$absoluteStep -le 80;$absoluteStep++){[DragProbe]::mouse_event(0xC001,($absoluteX+$absoluteStep*16),($absoluteY+$absoluteStep*8),0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
    $absoluteMoved=Read-Probe
    $expectedYaw=80*16*[DragProbe]::GetSystemMetrics(78)/65535*.18
    $expectedPitch=-80*8*[DragProbe]::GetSystemMetrics(79)/65535*.18
    if([Math]::Abs(($absoluteMoved.yaw-$captureAfter.yaw)-$expectedYaw) -gt .5 -or [Math]::Abs(($absoluteMoved.pitch-$captureAfter.pitch)-$expectedPitch) -gt .5){throw "Cycle ${captureCycle}: absolute stream lost/doubled movement: yaw delta $($absoluteMoved.yaw-$captureAfter.yaw) expected $expectedYaw, pitch delta $($absoluteMoved.pitch-$captureAfter.pitch) expected $expectedPitch"}
    for($echo=0;$echo -lt 32;$echo++){[DragProbe]::mouse_event(0xC001,($absoluteX+1280),($absoluteY+640),0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
    $absoluteStopped=Read-Probe
    if([Math]::Abs($absoluteStopped.yaw-$absoluteMoved.yaw) -gt .05 -or [Math]::Abs($absoluteStopped.pitch-$absoluteMoved.pitch) -gt .05){throw "Cycle ${captureCycle}: absolute pointer continued spinning after motion stopped"}
}
[DragProbe]::mouse_event(1,50,5,0,[UIntPtr]::Zero)
$dragBeforeFine=Read-Probe
for($fineStep=0;$fineStep -lt 200;$fineStep++){[DragProbe]::mouse_event(1,1,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
$dragAfterFine=Read-Probe
if([Math]::Abs(($dragAfterFine.yaw-$dragBeforeFine.yaw)-36) -gt .06){throw "Tiny relative mouse movements were lost or doubled: $($dragBeforeFine.yaw) -> $($dragAfterFine.yaw)"}
Press-Key 27
$escapeBefore=Read-Probe
if($escapeBefore.playerControl){throw 'Escape did not release the FPS pointer'}
for($escapeStep=0;$escapeStep -lt 30;$escapeStep++){[DragProbe]::mouse_event(1,2,1,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
$escapeAfter=Read-Probe
if([Math]::Abs($escapeAfter.yaw-$escapeBefore.yaw) -gt .01 -or [Math]::Abs($escapeAfter.pitch-$escapeBefore.pitch) -gt .01){throw 'Camera moved after Escape released capture'}
Press-Key 9
$focusBefore=Read-Probe
if(!$focusBefore.playerControl){throw 'Tab did not resume after Escape'}
$dragFocusWindow=[DragProbe]::CreateWindowEx(0,'STATIC','Pointer regression focus sink',0x00CF0000,50,50,320,200,[IntPtr]::Zero,[IntPtr]::Zero,[IntPtr]::Zero,[IntPtr]::Zero)
if($dragFocusWindow -eq [IntPtr]::Zero){throw 'Could not create focus-loss test window'}
[DragProbe]::ShowWindow($dragFocusWindow,5)|Out-Null;[DragProbe]::SetForegroundWindow($dragFocusWindow)|Out-Null
Start-Sleep -Milliseconds 150
if([DragProbe]::GetForegroundWindow() -ne $dragFocusWindow){throw 'Focus-loss test did not get foreground'}
for($focusStep=0;$focusStep -lt 30;$focusStep++){[DragProbe]::mouse_event(1,2,1,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 6}
$focusAfter=Read-Probe
if($focusAfter.playerControl -or [Math]::Abs($focusAfter.yaw-$focusBefore.yaw) -gt .01 -or [Math]::Abs($focusAfter.pitch-$focusBefore.pitch) -gt .01){throw 'Background mouse motion reached the editor camera after focus loss'}
[DragProbe]::DestroyWindow($dragFocusWindow)|Out-Null;$dragFocusWindow=[IntPtr]::Zero
[DragProbe]::SetForegroundWindow($dragWindow)|Out-Null;Start-Sleep -Milliseconds 200;Press-Key 9
$dragAfter=Read-Probe
if(!$dragAfter.playerControl){throw 'Explicit Tab did not recapture after focus return'}
# End the disposable automation session after all assertions instead of waiting
# for its generous watchdog frame limit. WM_QUIT uses the normal report/cleanup.
[DragProbe]::PostMessage($dragWindow,0x12,[UIntPtr]::Zero,[IntPtr]::Zero)|Out-Null
$dragProcess.WaitForExit(45000)|Out-Null
if(!$dragProcess.HasExited){throw 'Builder did not finish'}
$dragReport=Get-Content "$dragWork/drag-report.json" -Raw|ConvertFrom-Json
$dragClocks=@($dragReport.sceneEntities|Where-Object {$_.editorAsset -eq 'editor_cca0db62f983b861'})
if($dragReport.actionLog -notcontains 'drag-asset:editor_cca0db62f983b861'){throw 'Real drag did not start'}
if($dragReport.actionLog -notcontains 'drop-asset'){throw 'Real drag did not drop'}
if($QuickPalette -and $dragReport.actionLog -notcontains 'quick-palette'){throw 'Real Shift right-click did not reach quick search'}
if($dragClocks.Count -ne 1){throw "Expected one clock, got $($dragClocks.Count)"}
if(!$dragAfter.playerControl -or [Math]::Abs($dragAfter.yaw) -lt 0.1){throw 'Mouse look did not resume after drop'}
if([Math]::Abs($dragClocks[0].rotation[1]) -lt 0.02){throw "FPS rotation did not rotate object"}
if($dragClocks[0].scale[0] -lt 1.05){throw "FPS scaling did not scale object"}
if([Math]::Abs($dragClocks[0].position[2]-.003) -gt .001){throw "Rotation/scaling moved the object pivot"}
if(!$dragReport.ok -or $dragReport.uiWarnings -ne 0){throw 'Builder errors'}
"REAL_INPUT: PASS (drag/drop, Shift selection, FPS rotate/scale, 10 Tab capture cycles, 800 absolute motion packets, 480 stationary echoes, 200 tiny relative deltas, Escape/focus release); clock at $($dragClocks[0].position), look resumed yaw=$($dragAfter.yaw), artifacts $dragWork"
