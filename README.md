# pi-flash-bash

一个 [Pi](https://github.com/earendil-works/pi) 扩展插件：把 Pi 的 `bash` 工具和 `!` / `!!` 交互命令替换为 [fl-bash / flash-sh](https://github.com/LarryE135/fl-bash)。

`fl-bash`（可执行文件 `flash-sh.exe`）是一个用 Rust 写的、Windows 优先的轻量 Bash 兼容 Shell 解释器，内置 `sed` / `awk` / `grep` / `jq` / `diff` / `sort` / `find` / `xargs` 等常用工具，不依赖 Git Bash、WSL 或 MSYS2，启动快、体积小（单文件约 3.5 MB）。

> 更多介绍见插件文案：[docs/introduction.md](docs/introduction.md)。

## 功能

- **同名覆盖内置 `bash` 工具**：模型调用 `bash` 时，实际由 `flash-sh.exe -c <command>` 执行。
- **替换 `!` / `!!` 用户命令**：通过 `user_bash` 事件把交互式 shell 命令也交给 fl-bash。
- **保留 Pi 原有工具体验**：复用 Pi 的 `createBashTool` 与 `BashOperations`，输出截断、全文临时文件、流式 `onUpdate`、`structuredContent`、`details`、退出码、错误提示和内置渲染器全部保持不变。
- **超时与取消**：支持 Pi 的 `timeout`（秒）和 `AbortSignal`，超时/取消会终止整个进程树。
- **二进制校验**：随包二进制与代码中固定的 SHA-256 比对，通过后复制到只读缓存再执行；校验失败拒绝执行。
- **会话环境变量**：保留 Pi 注入的 `PI_SESSION_ID`、`PI_MODEL` 等变量；保留 `shellCommandPrefix` 设置。

## 支持平台

- 随包二进制：**Windows x64**（来自上游 fl-bash v1.2.9）。
- 其他平台（Linux / macOS）：可自行从上游源码构建 `flash-sh`，再通过环境变量 `PI_FLASH_SH_PATH` 指定二进制路径。未设置且平台不受支持时，插件会保留 Pi 内置 `bash` 并给出提示。

> 不替换 `powershell` 工具。`flash-sh` **不是沙箱**，命令以当前用户权限执行，安全边界与 Pi 内置 `bash` 相同。

## 从 GitHub 安装

需要 Pi 1.12.0 或更新版本（开发与测试基于 1.12.0）。

```bash
pi install git:github.com/yukitakasama/pi-flash-bash
```

安装后重启 Pi 或执行 `/reload`。可以用下面的方式确认：

1. 在 Pi 中执行 `!echo hi`，应当正常输出。
2. 让模型运行一条命令，或检查工具描述中是否出现 “bundled fl-bash (flash-sh) engine”。

卸载：

```bash
pi remove git:github.com/yukitakasama/pi-flash-bash
```

临时试用（不写入设置）：

```bash
pi -e git:github.com/yukitakasama/pi-flash-bash
```

## 配置

| 环境变量 | 说明 |
|---|---|
| `PI_FLASH_SH_PATH` | 指定自定义 `flash-sh` 可执行文件路径（会跳过随包 SHA-256 校验）。用于非 Windows x64 平台或自建版本。 |
| `PI_FLASH_BASH_CACHE_DIR` | 覆盖只读缓存目录。默认在 Pi agent 目录下的 `cache/fl-bash/<sha256>/flash-sh.exe`。 |

说明：

- `shellPath` 设置对插件无效（插件直接调用 `flash-sh.exe`），但 `shellCommandPrefix` 会被沿用。
- 如果希望 `!`/`!!` 也走 fl-bash，插件已通过 `user_bash` 处理，无需额外设置。
- 插件本身不影响 Pi 的权限审批扩展；如需限制危险命令，可继续使用 Pi 的 `tool_call` 钩子或权限扩展。

## 行为差异与注意事项

- `flash-sh` 实现了 Bash 的高兼容子集而非 100% GNU Bash。依赖完整 Bash 特性或系统特定 coreutils 行为的脚本可能表现不同。
- `sed` / `awk` 遵循 Linux/GNU 字节精确语义，不会静默剥离 `\r`；处理 CRLF 文本时可显式 `tr -d '\r'`、`sed 's/\r$//'` 等。
- 通过 `-c <command>` 传参，Windows 命令行长度上限约为 32K 字符；极长脚本建议先写成文件再执行。
- 默认情况下，前台命令结束时 `flash-sh` 会清理子孙进程；需要保留后台服务时可在命令中设置 `FLASH_SH_KEEP_DESCENDANTS=1` 或使用 `cmd &` 语法。
- 上游 `fl-bash` 更新后，可用维护脚本同步二进制、许可证文件并更新固定校验值：

  ```bash
  npm run update-binary -- v1.2.9
  ```

## 开发与测试

```bash
npm install --no-save @earendil-works/pi-coding-agent@1.12.0
npm test
```

本地试用扩展：

```bash
pi -e ./extensions/flash-bash.js
```

测试覆盖：二进制校验与缓存、命令执行、stdout/stderr 流式输出、非零退出码、超时、AbortSignal、`user_bash`、非法 timeout 和不存在的 cwd。

## 许可证与上游声明

- 本插件代码：MIT License，见 [LICENSE](LICENSE)。
- 随包分发的 `vendor/win32-x64/flash-sh.exe` 来自 [LarryE135/fl-bash](https://github.com/LarryE135/fl-bash) v1.2.9，未修改，遵循 MIT License。上游 `LICENSE`、`NOTICE`、`SECURITY.md`、`THIRD_PARTY_LICENSES.md`、`THIRD_PARTY_LICENSE_TEXTS.txt` 原样保留在 `vendor/win32-x64/`，详见 [NOTICE](NOTICE)。
