# Build script for .NET Framework 4.x project (Roslyn csc, no VS required)
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = 'Stop'

$csc = 'C:\Users\qzy\Tools\roslyn\pkg\tasks\net472\csc.exe'
$fx  = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
if (-not (Test-Path $csc)) { throw "Roslyn compiler not found: $csc" }

$src = $PSScriptRoot
New-Item -ItemType Directory -Force -Path (Join-Path $src 'bin') | Out-Null
$out = Join-Path $src 'bin\CaseClipboardAssistant.exe'
$refs = @('mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','Microsoft.CSharp') |
        ForEach-Object { "/r:$fx\$_.dll" }

$files = @('Program.cs','MainForm.cs','SpreadsheetEditModeException.cs','WorkbookNotFoundException.cs','WorkbookSaveException.cs','Properties\AssemblyInfo.cs') |
         ForEach-Object { Join-Path $src $_ }

& $csc /nologo /target:winexe /platform:anycpu /optimize+ "/out:$out" @refs @files
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
Write-Output ("Built: " + $out + "  (" + [math]::Round((Get-Item $out).Length/1KB,1) + " KB)")