# 外部工具源码（供 CC 阅读）

这三个是用户自己攒的小工具，源码从本机工作区收进来的。**编译产物（exe/dll/pdb）和客户数据文件都没入库**，这里只有代码和说明。

## 1. 网页自动识别（Chrome 扩展）

- **是什么**：浏览器扩展，在理赔网页上自动识别"定点医院"、字段并做提示/记录。
- **关键文件**：
  - `manifest.json`：扩展清单（权限、脚本注入）
  - `content.js`（约 70 KB）：核心逻辑，页面注入
  - `hospital-keywords.js`：定点医院关键词表
  - `popup.*`、`options.*`：弹窗和设置页
  - `README.md`、`使用说明.md`：原始说明
- **怎么用**：Chrome 扩展程序 → 加载已解压的扩展程序，选这个目录。

## 2. 桌面小狗（C# WPF 桌面小工具）

- **是什么**：桌面上的一只小宠物，能读表格行、发飞书通知（FeishuSender）。
- **关键文件**：
  - `Puppy.cs`（约 35 KB）：主窗口与交互
  - `FeishuSender.cs`（约 23 KB）：飞书消息发送
  - `RowReader.cs` / `RowResult.cs`：读表格行
  - `Integrity.cs`：完整性校验
  - `build.ps1`：编译脚本
  - `README.md`：原始说明
- **注意**：`.cs` 里有 `// Token: 0x...` 这类注释，是反编译产物留下的痕迹，读代码时不用管。

## 3. 自动填表（C# WinForms 桌面程序）

- **是什么**：监听剪贴板，把立案信息自动填进 WPS/Excel 台账（`新系统理赔登记.xlsx` 的「立案台账」页）。
- **关键文件**：
  - `MainForm.cs`（约 130 KB）：主逻辑（COM 操作 WPS/Excel、剪贴板监听）
  - `config.ini`：目标工作簿/工作表/轮询间隔（本机路径）
  - `build.ps1`：编译脚本
  - `README.md`、`使用说明.md`：原始说明
- **怎么用**：先打开目标 xlsx，再运行程序；它按 `poll_interval_ms` 轮询剪贴板。

## 入库时的处理

- 排除：`bin/`、`obj/`、`*.exe`、`*.dll`、`*.pdb`、`*.cache`、`*.log`、`*.nlp`、图标 png
- 删除（含真实客户数据）：`诊断日志`、`早期成功记录.txt`、`last-successful-write.txt`
- 入库前扫描过：无 token/密钥/手机号/立案号残留
