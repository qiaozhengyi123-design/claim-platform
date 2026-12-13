# 反编译类型.ps1（206）—— 不装 .NET、不装 ILSpy：用 Windows 自带的 PowerShell 5.1（.NET Framework 4.x）
# 直接加载开源反编译库 ICSharpCode.Decompiler（ILSpy 的内核，NuGet 包，netstandard2.0），把指定类型反编译成 C#。
#
# 用法（Windows PowerShell 5.1，不是 pwsh）：
#   powershell -ExecutionPolicy Bypass -File 反编译类型.ps1 -Lib <放 dll 的目录> -Dll <要反编译的 dll> -Out <输出目录> [-Types 类型名1,类型名2] [-Match 上传|Upload]
#   -Types 给全名或短名；不给就按 -Match 正则挑类型名；都不给就整个程序集一个文件
# 结果只放本机 私有\反编译\，别提交、别贴原文进反馈。
param(
    [Parameter(Mandatory)] [string]$Lib,
    [Parameter(Mandatory)] [string]$Dll,
    [Parameter(Mandatory)] [string]$Out,
    [string[]]$Types = @(),
    [string]$Match = ''
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null

# 依赖版本对不上时，按文件名从 $Lib 里找（PowerShell 没有 binding redirect）
$libDir = (Resolve-Path $Lib).Path
[AppDomain]::CurrentDomain.add_AssemblyResolve({
    param($s, $e)
    $name = (New-Object Reflection.AssemblyName($e.Name)).Name
    $p = Join-Path $libDir ($name + '.dll')
    if (Test-Path $p) { return [Reflection.Assembly]::LoadFrom($p) }
    return $null
})
foreach ($f in Get-ChildItem $libDir -Filter *.dll) { try { [void][Reflection.Assembly]::LoadFrom($f.FullName) } catch { } }

$settings = New-Object ICSharpCode.Decompiler.DecompilerSettings
$settings.ThrowOnAssemblyResolveErrors = $false
$dec = New-Object ICSharpCode.Decompiler.CSharp.CSharpDecompiler((Resolve-Path $Dll).Path, $settings)
$all = @($dec.TypeSystem.MainModule.TypeDefinitions | Where-Object { $_.FullName -notlike '<*' })
Write-Host ("程序集 " + (Split-Path $Dll -Leaf) + " 共 " + $all.Count + " 个类型")

$pick = @()
if ($Types.Count) {
    foreach ($t in $Types) { $pick += @($all | Where-Object { $_.FullName -eq $t -or $_.Name -eq $t }) }
} elseif ($Match) {
    $pick = @($all | Where-Object { $_.FullName -match $Match })
}
if (-not $pick.Count) {
    $code = $dec.DecompileWholeModuleAsString()
    $f = Join-Path $Out ((Split-Path $Dll -Leaf) + '.cs')
    [IO.File]::WriteAllText($f, $code, (New-Object Text.UTF8Encoding($false)))
    Write-Host ("整个程序集 → " + $f + "（" + $code.Length + " 字）")
    return
}
foreach ($t in ($pick | Sort-Object FullName -Unique)) {
    try {
        $code = $dec.DecompileTypeAsString((New-Object ICSharpCode.Decompiler.TypeSystem.FullTypeName($t.FullName)))
        $f = Join-Path $Out (($t.FullName -replace '[<>:"/\\|?*]', '_') + '.cs')
        [IO.File]::WriteAllText($f, $code, (New-Object Text.UTF8Encoding($false)))
        Write-Host ("OK " + $t.FullName + "（" + $code.Length + " 字）")
    } catch { Write-Host ("失败 " + $t.FullName + "：" + $_.Exception.Message) }
}
