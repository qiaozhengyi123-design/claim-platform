# 自动填表（CaseClipboardAssistant 第18版）

剪贴板里的 `CLAIM_ASSISTANT_V1` 整包 → 写入 WPS 的 `新系统理赔登记.xlsx` → `立案台账` 表。

- 入口：`CaseClipboardAssistant.exe`（.NET Framework 4.0，WinExe）
- 配置：`config.ini`（工作簿路径、表名、轮询间隔 80ms）
- 日志：`diagnostic-log.txt`、`last-successful-write.txt`，程序自己追加，**不要移动或清空**
- 契约：`..\..\归档\长期文档\接口契约.md`

## 两种模式（146，2026-12-09）

同一个 exe，两条线各跑各的，一条卡了不影响另一条（12-08 收件夹线被剪贴板线的半截整包卡住 6 小时）：

| 模式 | 谁打开 | 管什么 | 文件 |
|---|---|---|---|
| 收件模式 | 平台自动拉起：`bin\CaseClipboardAssistant.exe --inbox`（仓库里编译的这份＝内置） | 只处理 `台账收件\*.txt`，不听剪贴板；每 30 秒写 `inbox-heartbeat.txt` | `diagnostic-log-inbox.txt`、`last-successful-write-inbox.txt` |
| 剪贴板模式 | 用户桌面双击（不带参数） | 只管手动复制、Chrome 插件整包，不碰收件夹 | `diagnostic-log.txt`、`last-successful-write.txt` |

- 两种各只许开一份，两种可以同时开。两份同时写台账用全局写入锁排队（等 20 秒轮不到就保留整包自动重试）。
- 平台看门狗：心跳 2 分钟没更新 → 关掉带 `--inbox` 的那份（桌面那份不碰）再拉起来。
- 编译：`powershell -NoProfile -ExecutionPolicy Bypass -File src\CaseClipboardAssistant\build.ps1` → `src\CaseClipboardAssistant\bin\`；`bin\` 里要放一份 `config.ini`（台账路径、表名）。`bin\` 不进仓库。

## 源码

`src\CaseClipboardAssistant\` —— 由 dnSpy 反编译还原（原程序无源码），文件结构与原工程一致：

| 文件 | 内容 |
|---|---|
| `MainForm.cs` | 全部业务逻辑：轮询剪贴板、定位行、写入、校验、WPS 编辑模式处理 |
| `Program.cs` | 入口 |
| `SpreadsheetEditModeException.cs` / `WorkbookNotFoundException.cs` | 两种失败分支 |

反编译代码可读、命名完整（非混淆），但**不能直接编译**：需要 .NET Framework 的 MSBuild/VS 工具链，本机未安装。

## 版本

18版 = 当前完整版本，程序、配置、日志、说明和源码都在本目录。出新版时新建 19版 独立目录，验证通过后再切换使用；18版 保留作回退。

## 当前状态（2026-10-29）

- 稳定运行：2026-10-19 10:15 → 2026-10-29 15:34，**189 笔成功写入**，写入行号 4582–4803。
- 首次写入撞上「WPS 正在编辑单元格」179 次（192 个整包里占绝大多数），全部靠自动 Enter + 后台重试补齐，最多重试到第 4 次，无人工介入、无卡死、无覆盖。
- 无其余故障记录：没有校验失败、工作簿找不到、拦截新案件；4 次完全重复的整包被主动忽略。
- 维护预期：功能已基本定型，后续预计改动和使用频率都较低。再动之前先想清楚是否必要，保持现状优先。

## 2026-10-29 修过的致命隐患

- 旧版保存失败时仍显示“已写入第 N 行”并清空整包 → 数据静默丢失（当天 0019 丢过一条，已手工补回 4806 行）。
- 根因两条：找不到已打开的 WPS 时会用 `BindToMoniker` 自己开一个隐藏实例，写进去的是一份保存不了的副本；保存失败只打警告，仍按成功处理。
- 现在：①没有已开实例时不再按路径自开；②绑到的实例不可见直接放弃；③保存失败或文件修改时间没更新一律抛 `WorkbookSaveException`，不报成功、不清空、自动重试；④保存后核对文件修改时间。
- 源码 `src\CaseClipboardAssistant\`，编译 `build.ps1`（Roslyn，免装 VS）。旧 exe 备份在 `归档\旧程序与提取记录\exe-旧版-20261029\`。
- 当前工作区入口：`工作区\自动填表\18版\CaseClipboardAssistant.exe`；桌面快捷方式仍指向 `桌面\工具包\自动填表\自动填表\`，两份 exe 哈希一致。
- 实测：沙箱里写临时表成功；把文件设只读 → 提示“还没保存进表格，已保留”并每 9 秒重试；恢复后自动写入成功；真实表重写 0019 行成功落盘。

