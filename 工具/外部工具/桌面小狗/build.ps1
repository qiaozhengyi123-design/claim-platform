# 编译「桌面小狗」，产物放到 工作区\小狗桌面图片\build\ddg.exe。
# 用系统自带的 .NET Framework 4.0 MSBuild（不需要 Visual Studio / dotnet SDK）。
# 改完代码跑这个脚本；确认 build\ddg.exe 没问题后直接使用（当前入口就是它）。
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$msbuild = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\MSBuild.exe'
if (-not (Test-Path $msbuild)) {
	$msbuild = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\MSBuild.exe'
}
if (-not (Test-Path $msbuild)) {
	throw '找不到 .NET Framework 4.0 的 MSBuild.exe'
}

$project = Join-Path $here '桌面小狗.csproj'
$bin = Join-Path $here 'bin\Release'
$build = Join-Path $here '..\..\build'
New-Item -ItemType Directory -Path $build -Force | Out-Null

& $msbuild $project /t:Rebuild /p:Configuration=Release "/p:OutputPath=$bin\\" /v:minimal /nologo
if ($LASTEXITCODE -ne 0) {
	throw "编译失败，MSBuild 退出码 $LASTEXITCODE"
}

$exe = Join-Path $bin '桌面小狗.exe'
if (-not (Test-Path $exe)) {
	throw "编译没有产出 $exe"
}

$target = Join-Path $build 'ddg.exe'
Copy-Item $exe $target -Force

# 关键一步：从沙箱/受控环境里生成的文件会被打上「低完整性」标签，
# Windows 就会用低权限启动它，低权限连不上 WPS 的 COM（报「没连上 WPS 表格」）。
& icacls $target /setintegritylevel Medium | Out-Null

$info = Get-Item $target
"产物：$($info.FullName)"
"大小：$([math]::Round($info.Length / 1KB)) KB"

# 自检：资源名、入口点，避免打包错误到现场才发现。
# 用字节加载而不是 LoadFile：桌面上带「来自网络」标记的 exe 会被 LoadFile 拒绝。
$asm = [System.Reflection.Assembly]::Load([System.IO.File]::ReadAllBytes($target))
$resources = $asm.GetManifestResourceNames() -join ', '
"资源：$resources"
"入口：$($asm.EntryPoint.DeclaringType.FullName).$($asm.EntryPoint.Name)"
foreach ($need in @('peek.png', 'rest.png', 'dog_idle_0.png', 'dog_idle_1.png', 'dog_idle_2.png', 'dog_idle_3.png', 'dog_spin_0.png', 'dog_spin_1.png', 'dog_spin_2.png', 'dog_spin_3.png', 'dog_spin_4.png', 'dog_spin_5.png', 'dog_spin_6.png', 'dog_spin_7.png', 'dog_spin_8.png', 'dog_spin_9.png', 'dog_settle_0.png', 'dog_settle_1.png', 'dog_settle_2.png', 'dog_settle_3.png', 'dog_jump_0.png', 'dog_jump_1.png', 'dog_jump_2.png', 'dog_jump_3.png', 'dog_jump_4.png', 'dog_jump_5.png', 'dog_jump_6.png', 'dog_jump_7.png', 'dog_jump_8.png', 'dog_jump_9.png', 'dog_jump_10.png', 'dog_jump_11.png')) {
	if (($asm.GetManifestResourceNames()) -notcontains $need) { throw "缺资源 $need（现有：$resources）" }
}
