# 通用 Agent 评测

## 目的

不再拿理赔当唯一考卷，测本地 Agent 的通用能力：读、写、改、跑命令、搜索、体检、记忆、产物、失败恢复。

## 怎么跑

本地 App 先开着，然后：

```powershell
程序\node.exe 源码\agent评测.js
```

只跑 4 条冒烟：

```powershell
程序\node.exe 源码\agent评测.js --smoke
```

只跑指定任务：

```powershell
程序\node.exe 源码\agent评测.js --only=list,write,health
```

跑难题：

```powershell
程序\node.exe 源码\agent评测.js --hard
```

跑开放式题：

```powershell
程序\node.exe 源码\agent评测.js --open --brain=local
程序\node.exe 源码\agent评测.js --open --brain=dsh --fresh
```

用 DSH 大脑跑：

```powershell
程序\node.exe 源码\agent评测.js --brain=dsh --fresh
```

生成对比：

```powershell
程序\node.exe 源码\评测对比.js
```

## 当前 10 条

1. 列目录
2. 读文件找信息
3. 写文件
4. 改文件
5. 跑命令
6. 搜索文件内容
7. 体检
8. 记忆与搜索
9. 任务产物
10. 工具失败后换路

## 难题 6 条

1. 三文件汇总
2. 修代码 bug 并运行验证
3. 坏路径后换正确路径
4. 五个文件求和
5. 搜索后改文件
6. 先建计划再写结果

## 开放式 3 条

1. 自己找三个项目文件并汇总颜色
2. 自己查 bug 原因、修好、写说明
3. 自己找数字规律并预测下一个

## 当前结果

- 基础 10/10，约 30 秒，报告：`数据\Agent评测报告.md`
- 难题 6/6，约 60 秒，报告：`数据\Agent评测报告-难题.md`
- 开放式：本地 3/3；DSH 3/3（修掉临时目录权限后）。
- 全量 16 条：本地 16/16、97 秒；DSH 16/16、149 秒。
- 对比报告：`数据\Agent评测对比.md`
- 明细：`数据\Agent评测结果.json`、`数据\Agent评测结果-DSH.json`

## 边界

这些是**自建题**，任务目标写得比较明确；能证明基本工具链、多步执行、恢复可用，不能证明开放式复杂任务、长上下文、多代理协作也稳定。当前对比只说明“同一套题两边都能过、本地更快”，不能说明谁在真实业务上更强。
