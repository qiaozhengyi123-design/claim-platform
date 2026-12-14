# 138：叫醒主脑——在 Claude 桌面应用当前对话的输入框里写一句话，再点发送按钮（都走 Windows 无障碍接口，不模拟按键：16:00 实测按键传不进 Claude 窗口）
# 找不到窗口/输入框、锁屏、窗口没到前面：一律不打字，只输出原因（relay 记日志）；你 20 秒内动过键盘鼠标：输出 BUSY，relay 下一分钟再试
# 输出：SENT / NOT_SENT / NOT_TYPED / NO_SEND_BTN / DRAFT / AI_BUSY / BUSY / LOCKED / NO_WINDOW / NO_INPUT / ERR
param([string]$Text = '看下git有没有反馈', [switch]$Probe)   # -Probe：只列出找到的窗口和输入框，不动窗口、不打字
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
try {
    Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes
    Add-Type @'
using System; using System.Runtime.InteropServices;
public static class ZW {
  [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public static uint IdleMs() { var l = new LII(); l.cbSize = (uint)Marshal.SizeOf(l); GetLastInputInfo(ref l); return (uint)Environment.TickCount - l.dwTime; }
}
'@
    if ($Probe) {
        $A = [Windows.Automation.AutomationElement]
        $cond = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Edit)
        'LOCKED=' + [bool](Get-Process LogonUI -ErrorAction SilentlyContinue) + ' IDLE_MS=' + [ZW]::IdleMs() + ' FG=' + [ZW]::GetForegroundWindow()
        foreach ($q in @(Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })) {
            $r = $A::FromHandle($q.MainWindowHandle); $w = $r.Current.BoundingRectangle
            'WIN pid=' + $q.Id + ' h=' + $q.MainWindowHandle + ' title=' + $q.MainWindowTitle + ' rect=' + $w
            for ($i = 0; $i -lt 3; $i++) { $es = @($r.FindAll([Windows.Automation.TreeScope]::Descendants, $cond)); if ($es.Count) { break }; Start-Sleep -Seconds 1 }
            foreach ($e in $es) {
                $c = $e.Current; '  EDIT name=' + $c.Name + ' class=' + $c.ClassName + ' id=' + $c.AutomationId + ' focusable=' + $c.IsKeyboardFocusable + ' rect=' + $c.BoundingRectangle
                try { '    TEXT=' + $e.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(200) } catch { '    TEXT_ERR ' + $_.Exception.Message }
                try { '    VALUE=' + $e.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { '    VALUE_ERR' }
            }
            $bc = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
            foreach ($b in @($r.FindAll([Windows.Automation.TreeScope]::Descendants, $bc))) {
                $bb = $b.Current.BoundingRectangle
                if ($bb.Y -gt ($w.Y + $w.Height * 0.7)) { '  BTN name=' + $b.Current.Name + ' enabled=' + $b.Current.IsEnabled + ' rect=' + $bb }
            }
            $dc = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Document)
            foreach ($d in @($r.FindAll([Windows.Automation.TreeScope]::Descendants, $dc))) {
                $u = ''; try { $u = $d.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value } catch {}
                '  DOC name=' + $d.Current.Name + ' url=' + $u + ' rect=' + $d.Current.BoundingRectangle
            }
        }
        exit 0
    }
    if (Get-Process LogonUI -ErrorAction SilentlyContinue) { 'LOCKED'; exit 3 }
    if ([ZW]::IdleMs() -lt 20000) { 'BUSY'; exit 4 }   # 262：写字、点发送都走无障碍接口不抢前台，输入框有草稿另有 DRAFT 拦着，2 分钟改 20 秒
    $p = Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if (-not $p) { 'NO_WINDOW'; exit 2 }
    $h = $p.MainWindowHandle
    if ([ZW]::IsIconic($h)) { [void][ZW]::ShowWindow($h, 9) }
    Start-Sleep -Milliseconds 500   # 不抢前台：写字和点发送都走无障碍接口，窗口在后面也行
    # 找输入框：窗口下半部、能打字的编辑框，取最靠下的一个（Claude 的消息输入框在底部）
    $A = [Windows.Automation.AutomationElement]
    $root = $A::FromHandle($h)
    $win = $root.Current.BoundingRectangle
    $cond = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Edit)
    $box = $null
    for ($i = 0; $i -lt 3 -and -not $box; $i++) {   # Electron 第一次被问时才建无障碍树，多问两次
        $box = @($root.FindAll([Windows.Automation.TreeScope]::Descendants, $cond)) |
            Where-Object { $_.Current.IsEnabled -and $_.Current.IsKeyboardFocusable -and $_.Current.BoundingRectangle.Y -gt ($win.Y + $win.Height / 2) } |
            Sort-Object { $_.Current.BoundingRectangle.Y } -Descending | Select-Object -First 1
        if (-not $box) { Start-Sleep -Seconds 1 }
    }
    if (-not $box) { 'NO_INPUT'; exit 6 }
    # 底部按钮：主脑正在回复时是「停止回复」，空闲时是发送按钮（16:05 探测）。模拟按键传不进 Claude 窗口，所以写字、发送、清空都走无障碍接口
    $bc = New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
    $btn = { param($re) @($root.FindAll([Windows.Automation.TreeScope]::Descendants, $bc)) | Where-Object { $_.Current.IsEnabled -and $_.Current.Name -match $re -and $_.Current.BoundingRectangle.Y -gt ($win.Y + $win.Height / 2) } | Select-Object -First 1 }
    if (& $btn '停止|Stop') { 'AI_BUSY'; exit 10 }   # 主脑正在回复，下一分钟再看
    $tp = { try { $box.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(500) } catch { '' } }
    $vp = $box.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $pre = & $tp
    if ($pre -and $pre.Trim()) { 'DRAFT'; exit 8 }   # 输入框里有你没写完的字，不动
    $vp.SetValue($Text)
    Start-Sleep -Milliseconds 800
    $got = & $tp
    if (-not ($got -and $got.Trim())) { 'NOT_TYPED'; exit 9 }
    $send = & $btn '发送|Send'
    if (-not $send) { $vp.SetValue(''); 'NO_SEND_BTN'; exit 11 }
    $send.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Seconds 2
    $left = & $tp
    if ($left -and $left.Contains($Text.Substring(0, [Math]::Min(8, $Text.Length)))) { $vp.SetValue(''); 'NOT_SENT'; exit 7 }
    $how = $send.Current.Name
    'SENT ' + $how; exit 0
} catch { 'ERR ' + $_.Exception.Message; exit 1 }
