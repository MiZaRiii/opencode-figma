param([Parameter(Mandatory)][string]$EncodedQuery)
$ErrorActionPreference = 'Stop'
$query = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($EncodedQuery))
if ($query.Length -gt 100 -or $query -match '[\x00-\x1f\x7f]') { throw 'Bad search query' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FigmaActions {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    public static int ForegroundPid() { int pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid; }
    public static void OpenActions() {
        keybd_event(0x11,0,0,UIntPtr.Zero);
        keybd_event(0x4B,0,0,UIntPtr.Zero);
        keybd_event(0x4B,0,2,UIntPtr.Zero);
        keybd_event(0x11,0,2,UIntPtr.Zero);
    }
}
'@
$window = [FigmaActions]::GetForegroundWindow()
$proc = Get-Process -Id ([FigmaActions]::ForegroundPid())
if ($proc.ProcessName -ne 'Figma') { 'Figma is not in foreground. No keys sent.'; exit }
foreach ($vk in 16,17,18,91,92) {
    if ([FigmaActions]::GetAsyncKeyState($vk) -lt 0) { 'Release modifier keys and retry.'; exit }
}
$before = [Windows.Automation.AutomationElement]::FocusedElement
if ([FigmaActions]::GetForegroundWindow() -ne $window) { 'Window changed'; exit }
[FigmaActions]::OpenActions()
# Only fill a newly focused, recognizable search edit. No clipboard, raw typing or Enter.
for ($i=0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 100
    if ([FigmaActions]::GetForegroundWindow() -ne $window) { 'Window changed'; exit }
    $focus = [Windows.Automation.AutomationElement]::FocusedElement
    if (!$focus -or $focus.Equals($before)) { continue }
    $info = $focus.Current
    if (!$info.HasKeyboardFocus -or $info.ControlType -ne [Windows.Automation.ControlType]::Edit) { continue }
    if ((Get-Process -Id $info.ProcessId).ProcessName -ne 'Figma') { continue }
    if ("$($info.Name) $($info.HelpText) $($info.AutomationId)" -notmatch 'search|action|plugin|find|\u043f\u043e\u0438\u0441\u043a|\u043d\u0430\u0439\u0442\u0438') { continue }
    $pattern = $null
    if ($focus.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) -and !$pattern.Current.IsReadOnly -and !$pattern.Current.Value) {
        $pattern.SetValue($query)
        if ($pattern.Current.Value -eq $query) { 'Search field filled. Verify results, nothing launched.'; exit }
    }
}
'Ctrl+K sent. Could not verify search field; inspect with DeskDive and enter query there.'
