' 桌面快捷方式指向这个文件（050）：先等 启动平台.ps1 把后台服务弄好，再由这里开窗口
' 窗口必须从这里开：这个 vbs 是用户双击起来的，有「前台」权限；从隐藏的 PowerShell 里开窗口会开不出来或被挡在后面
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(here)
exe = root & "\程序\自动理赔平台.exe"
rc = sh.Run("powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & here & "\启动平台.ps1""", 0, True)
If rc = 2 Then
  If Not sh.AppActivate("自动理赔搭建平台") Then sh.Popup "平台窗口已经开着，点任务栏上的图标就能看到。", 5, "自动理赔搭建平台", 64
ElseIf rc = 0 Then
  sh.CurrentDirectory = root & "\程序"
  Set wmi = GetObject("winmgmts:\\.\root\cimv2")
  Dim tries
  For tries = 1 To 3
    sh.Run """" & exe & """", 1, False
    WScript.Sleep 7000
    If wmi.ExecQuery("SELECT * FROM Win32_Process WHERE Name='自动理赔平台.exe'").Count > 0 Then Exit For
  Next
  If tries > 3 Then
    ' 059：窗口程序起不来就用 Edge 的「应用窗口」打开平台（没有地址栏，和原窗口差不多），保证能用
    edge = ""
    For Each c In Array(sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe")
      If edge = "" And fso.FileExists(c) Then edge = c
    Next
    If edge <> "" Then
      sh.Run """" & edge & """ --app=http://127.0.0.1:8772/", 1, False
    Else
      sh.Popup "平台窗口程序连试三次都没起来（后台服务是好的）。请用浏览器打开 http://127.0.0.1:8772 ，并把 数据\启动日志.txt 最后几行发给维护的人。", 0, "自动理赔搭建平台", 48
    End If
  End If
End If
