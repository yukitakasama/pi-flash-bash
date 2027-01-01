# pi-flash-bash：把 fl-bash 带进 Pi 的 Windows 原生 Shell 插件

> **项目署名说明**：本文介绍的 `pi-flash-bash` 只是把 **[fl-bash](https://github.com/LarryE135/fl-bash)**（可执行文件 `flash-sh.exe`）适配到 Pi 的封装扩展。**fl-bash 的作者是 LarryE135 及其上游贡献者**，我们不是 fl-bash 的开发者，也不声称拥有其核心实现或设计；本项目仅负责 Pi 侧的集成、校验、分发与测试。上游项目采用 MIT License，相关版权与许可文件已随包保留。

在 Windows 上使用命令行工具，常常要面对一个现实问题：为了获得熟悉的 Bash 体验，需要额外安装 Git Bash、WSL 或 MSYS2，环境庞大、启动偏慢，不同终端之间的路径和换行行为也容易不一致。fl-bash 正是为解决这个问题而诞生的项目。

fl-bash 是用 Rust 编写的 Windows 优先 Bash 兼容 Shell，核心是一个单文件静态可执行程序 `flash-sh.exe`，体积约 3.5 MB，不依赖 Git Bash、WSL 或 MSYS2 即可运行。它实现了 Bash 的常用语法和高兼容子集，并内置 `sed`、`awk`、`grep`、`jq`、`diff`、`sort`、`find`、`xargs` 等大量常用 applet，让日常脚本、文本处理和管道组合可以直接在原生 Windows 环境中完成。同时，它支持超时控制，并通过 Job Object 管理进程树，在命令结束、超时或取消时清理子孙进程，减少残留后台进程带来的困扰。对于使用者来说，fl-bash 的吸引力还在于部署简单：获取单个可执行文件即可开始使用，无需配置复杂的运行环境；上游同时提供兼容性测试用例和中文文档，方便核对脚本行为。由于它是独立项目，更新节奏和功能演进由 fl-bash 社区决定，本插件则跟随上游版本同步二进制与许可声明。

当然，fl-bash 实现的是 Bash 的高兼容子集，而非完整的 GNU Bash；极少数依赖完整 Bash 特性或系统特定 coreutils 行为的脚本，可能需要做少量调整。

`pi-flash-bash` 做的事，是把这套能力接入 Pi 编程助手：

- 同名覆盖 Pi 内置的 `bash` 工具，模型执行命令时实际调用 `flash-sh.exe -c`。
- 接管 `!` 和 `!!` 交互命令，让手动执行的 Shell 命令同样使用 fl-bash。
- 复用 Pi 的 `createBashTool` 与 `BashOperations`，保留输出截断、全文临时文件、流式更新、退出码、错误格式和内置渲染器体验。
- 支持超时与 `AbortSignal`，超时或取消时终止整个进程树。
- 启动前校验随包 `flash-sh.exe` 的 SHA-256，通过后复制到只读缓存执行；校验失败拒绝运行。
- 保留 Pi 注入的会话环境变量与 `shellCommandPrefix` 设置。
- 提供维护脚本，可按上游 Release 标签同步二进制、许可证文件与校验值，减少升级遗漏。

插件当前随包提供 fl-bash v1.2.9 的 Windows x64 二进制；其他平台可通过 `PI_FLASH_SH_PATH` 指定自行构建的 `flash-sh`。需要强调的是，fl-bash 不是沙箱，命令仍以当前用户权限执行，安全边界与 Pi 内置 `bash` 相同。

如果你正在 Windows 上使用 Pi，又希望获得轻量、快速、依赖更少的 Bash 执行体验，可以尝试：

```bash
pi install git:github.com/yukitakasama/pi-flash-bash
```

再次感谢 fl-bash 作者 **LarryE135** 及上游贡献者打造了这样一款优秀的 Windows 原生 Shell 工具。欢迎使用、反馈问题，也欢迎前往上游仓库了解和支持 fl-bash 项目。
