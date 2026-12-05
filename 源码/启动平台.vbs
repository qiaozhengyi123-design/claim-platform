Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(here)
rc = sh.Run("powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & here & "\启动平台.ps1""", 0, True)
If rc = 2 Then
  sh.Popup "平台已经在跑了，点任务栏图标即可。", 5, "自动理赔搭建平台", 64
ElseIf rc = 0 Then
  edge = ""
  For Each c In Array(sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe")
    If edge = "" And fso.FileExists(c) Then edge = c
  Next
  If edge <> "" Then
    sh.Run """" & edge & """ --app=http://127.0.0.1:8772/", 1, False
  Else
    sh.Popup "后台是好的，用浏览器打开 http://127.0.0.1:8772 即可。", 0, "自动理赔搭建平台", 48
  End If
End If
