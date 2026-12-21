# Wendy ClearSpace · 空间管家

查看电脑剩余空间，按开发项目管理临时产物。首次启动只扫描。新用户默认关闭自动清理，项目和设置保存在各自的电脑上。

## 选择系统

| 系统 | 版本与下载 | 使用说明与源码 |
| --- | --- | --- |
| macOS 13+ · Apple 芯片 / Intel | [下载 Mac 1.13 预览版](https://raw.githubusercontent.com/6Wendy6/Wendy-ClearSpace/downloads/Wendy-ClearSpace-1.13-Mac.zip) | [Mac 使用指南](macos/README.md) |
| Windows 10 / 11 · x64 | [下载 Windows 1.0.1 预览版](https://raw.githubusercontent.com/6Wendy6/Wendy-ClearSpace/downloads/Wendy-ClearSpace-1.0.1-Windows-x64.zip) | [Windows 使用指南](windows/README.md) |

**Mac** 用户需要 Xcode 或 Apple 命令行工具提供的 Python 3.9 或更高版本。解压后打开「空间管家.app」，默认显示「磁盘概览」。点击左侧「清理向导」，可以[通过对话查找和选择文件](macos/README.md#在对话中查询和清理)，核对后点击按钮确认清理。点「一次性文件」可在中间的项目栏逐层浏览文件夹。应用尚未完成 Apple 公证。

Mac 1.13 的向导可以查「这周为什么少了 20 GB」、核对上次清理回执，或找上周的图片与文档。按名称搜索后，右键「添加到对话」，可继续问「打开它」「在 Finder 中显示」。只对核实过的单个项目输出提供移到废纸篓的按钮。

**Windows** 用户解压后可双击 `Wendy-ClearSpace.exe`。项目扫描需要标准安装的 Git for Windows。程序未签名。请保留系统安全保护并核对来源。

### 核对下载文件

- [Mac 版 SHA-256](https://github.com/6Wendy6/Wendy-ClearSpace/blob/downloads/Wendy-ClearSpace-1.13-Mac.zip.sha256) · 在终端运行 `shasum -a 256 Wendy-ClearSpace-1.13-Mac.zip`。
- [Windows 版 SHA-256](https://github.com/6Wendy6/Wendy-ClearSpace/blob/downloads/Wendy-ClearSpace-1.0.1-Windows-x64.zip.sha256) · 在下载目录打开 PowerShell，运行 `Get-FileHash .\Wendy-ClearSpace-1.0.1-Windows-x64.zip`。

[Windows 自动化测试记录](https://github.com/6Wendy6/Wendy-ClearSpace/actions/runs/49974584404)覆盖 Windows Server 2022 的文件保护、清理和窗口启动。Windows 10/11 上的人工交互和不同显示器缩放效果尚待验证。

Mac 版可单独开启[空间日报](macos/README.md#空间日报)，每天 09:00 查看昨天的磁盘增减、目录用途和清理建议。日报不执行清理。

## 从查看空间到第一次清理

- 首次扫描后，添加自己的开发目录。先核对项目范围，重要项目选择「全部保护」。
- Mac 版每天 08:00 检查昨天及更早的指定缓存和日志。另行开启一次性文件规则后，已授权项目的 `output/`、`outputs/` 图片保留今天和昨天两个自然日，前天及更早的可清理。重要图片请提前另存或设为长期保留。[查看保护规则](macos/README.md#清理范围和条件)。
- Windows 版沿用原有规则。日报图片闲置超过 3 天、其他指定一次性文件超过 7 天、指定开发缓存超过 10 天后才会进入相应的每日清理范围。
- 列表里的候选项可以先核对再决定。批量确认清理后会永久删除，不经过废纸篓或回收站。自动清理需要单独开启。
- 两个平台都以十进制 GB 显示可用空间，默认预警线为 80 GB。低于预警线只会提醒。

## 平台区别

| 功能 | macOS | Windows |
| --- | --- | --- |
| 容量显示 | 启动盘桌面卡片 | 可切换本地固定磁盘，窗口可缩为小卡片 |
| 每日计划 | 登录后由 launchd 执行 | 应用或小卡片运行期间执行 |
| 一次性文件 | 按项目和文件夹浏览，可预览、下载副本、逐个标记 | 仅列出到期的白名单文件，可按路径保留 |
| 项目与缓存 | 详见 [Mac 规则](macos/README.md#清理清单) | 详见 [Windows 规则](windows/README.md#自动清理) |

两个平台使用同一个 main 主线，各自构建、测试和发布。GitHub 的 Code → Download ZIP 是源码。Mac 的代码在 [macos/](macos/)，Windows 的代码在 [windows/](windows/)。
