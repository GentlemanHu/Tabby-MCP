<div align="center">

# 🚀 Tabby-MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue.svg)](https://www.typescriptlang.org/)
[![Tabby Plugin](https://img.shields.io/badge/Tabby-Plugin-purple.svg)](https://tabby.sh/)
[![MCP Protocol](https://img.shields.io/badge/MCP-Protocol-orange.svg)](https://modelcontextprotocol.io/)
[![GitHub Release](https://img.shields.io/github/v/release/GentlemanHu/Tabby-MCP?color=green)](https://github.com/GentlemanHu/Tabby-MCP/releases)
[![npm version](https://img.shields.io/npm/v/tabby-mcp-server.svg?color=blue)](https://www.npmjs.com/package/tabby-mcp-server)
[![npm downloads](https://img.shields.io/npm/dm/tabby-mcp-server.svg?color=blue)](https://www.npmjs.com/package/tabby-mcp-server)
[![AI Generated](https://img.shields.io/badge/AI%20生成-95%25-ff69b4.svg)](#-关于本项目)
[![Tested on](https://img.shields.io/badge/已测试-macOS-lightgrey.svg)](#%EF%B8%8F-平台支持)

**Tabby 终端的全功能 MCP 服务器插件**

*将 AI 助手连接到您的终端 — 37 个 MCP 工具，包含 SFTP 支持*

[English](README.md) | [中文](README_CN.md)

</div>

---

> 🚀 **Tabby-MCP** 是专为 [Tabby Terminal](https://github.com/eugeny/tabby) 打造的强力插件，旨在弥合 AI Agent 与终端环境之间的鸿沟。它提供了标准化的 MCP 接口，让 AI 能够安全地执行命令、管理标签页并处理文件操作。
>
> *让你的 AI 拥有操作终端的“双手”。*

<div align="center">
  <img src="assets/tabby-mcp-demo-zh.webp" width="100%" alt="一个 Tabby 窗口：Claude 构建、测试项目并通过 SFTP 上传，Codex 查询接口和数据库，各自的标签页带有自己的颜色；用户禁止了一个终端，拒绝了一条删除命令，并更换了标签页样式；最后在 Tabby 插件页中搜索到 tabby-mcp-server。">
</div>

---

## ✨ 功能特性

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top">
      <h3>🖥️ 终端控制</h3>
      <ul align="left">
        <li>执行命令并捕获输出</li>
        <li><b>稳定会话 ID</b> (v1.1+)</li>
        <li>读取终端缓冲区内容</li>
        <li>中止正在运行的命令</li>
        <li>发送交互式输入</li>
      </ul>
    </td>
    <td width="50%" align="center" valign="top">
      <h3>📑 标签页管理</h3>
      <ul align="left">
        <li>创建/关闭/复制标签页</li>
        <li><b>分割窗格</b>（水平/垂直）</li>
        <li>在标签页之间导航</li>
        <li>左右移动标签页</li>
        <li>重新打开已关闭的标签页</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <h3>🔗 配置文件管理</h3>
      <ul align="left">
        <li>列出所有终端配置文件</li>
        <li>使用配置文件打开新标签页</li>
        <li>SSH 快速连接</li>
        <li>配置文件选择对话框</li>
      </ul>
    </td>
    <td width="50%" align="center" valign="top">
      <h3>📁 SFTP 操作 (v1.1+)</h3>
      <ul align="left">
        <li>列出/读取/写入远程文件</li>
        <li>创建/删除目录</li>
        <li>重命名/移动文件</li>
        <li><i>（需要 tabby-ssh）</i></li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <h3>🔒 安全特性</h3>
  <p>命令、原始输入和敏感 SFTP 操作均使用非阻塞确认对话框 • 默认只监听本机回环地址 • 完善的日志记录</p>
</div>


> **v1.8.0 安全模型：** 结对编程模式通过非阻塞确认对话框保护 `exec_command`、`send_input`、键盘交互式认证响应和敏感 SFTP 操作；两分钟无人处理时自动拒绝。认证响应值绝不会显示在确认详情中。对话框关闭后会恢复终端焦点，避免 Electron/xterm 的键盘和输入法问题。只读的传输状态工具和用于紧急中止的 `abort_command` 无需确认。服务器默认绑定 `127.0.0.1`，可在设置里改监听地址。Host 和 Origin 会拒绝未列入「允许的主机名」的域名。直连工具 API 默认关闭。

API key 鉴权在 `127.0.0.1` 上可选，在 `0.0.0.0` 或其他非回环监听地址上强制开启。Key 创建后只显示一次，服务端只保存 SHA-256 哈希。客户端使用 `Authorization: Bearer <key>` 连接。

---

## 📦 安装

### 方法一：Tabby 插件管理器（最简单）

1. 打开 Tabby → **设置** → **插件** → **可用**
2. 搜索 `tabby-mcp-server`
3. 展开作者为 **gentlemanhu** 的 **mcp-server**，点击 **获取**
4. 重启 Tabby

<img src="assets/plugin-manager-zh.png" width="640" alt="在 Tabby 插件页搜索 tabby-mcp-server：条目 mcp-server，版本 1.10.0，作者 gentlemanhu，带有「获取」和「主页」按钮">

Tabby 在这个列表里会省略 `tabby-` 前缀。安装后插件会移到 **已安装** 标签页，在「可用」里就搜不到了。

> [!IMPORTANT]
> 有些插件的名字非常相似，请认准本项目：
>
> | | |
> |---|---|
> | GitHub | [GentlemanHu/Tabby-MCP](https://github.com/GentlemanHu/Tabby-MCP) |
> | npm | [`tabby-mcp-server`](https://www.npmjs.com/package/tabby-mcp-server)，由本仓库发布 |
> | Tabby 中显示为 | **mcp-server**，作者 **gentlemanhu** |
>
> npm 上的 `tabby-mcp`（在 Tabby 中显示为 **mcp**）是另一个项目，而它的 GitHub 仓库恰好也叫 `tabby-mcp-server`。

---

### 方法二：快速安装脚本

**无需 Node.js！** 从 GitHub 下载预构建版本。

<details open>
<summary><b>🍎 macOS / 🐧 Linux</b></summary>

```bash
curl -fsSL https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.sh | bash
```

或下载后运行：
```bash
wget https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.sh
bash install.sh
```

</details>

<details>
<summary><b>🪟 Windows (PowerShell)</b></summary>

```powershell
irm https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.ps1 | iex
```

或下载后运行：
```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.ps1 -OutFile install.ps1
.\install.ps1
```

</details>

---

### 方法三：从源码构建

需要 **Node.js 18+**。

```bash
# 克隆仓库
git clone https://github.com/GentlemanHu/Tabby-MCP.git
cd Tabby-MCP

# 构建并安装
bash scripts/build-and-install.sh
```

或手动操作：
```bash
npm install --legacy-peer-deps
npm run build
# 然后将 dist/ 和 package.json 复制到 Tabby 插件目录
```

---

### 🔄 安装后

1. **重启 Tabby**
2. 进入 **设置 → MCP**
3. 启动 MCP 服务器

---

## 🔌 连接 AI 客户端

Tabby MCP 通过 **Streamable HTTP** 在 `http://127.0.0.1:3001/mcp` 提供 MCP 服务，同时支持两代协议：**2026-07-28**（当前版本：无状态，每个请求自带版本和客户端信息）由官方 SDK v2 处理；**2024-11-05 至 2025-11-25**（`initialize` 握手加会话）服务较早的客户端。每个请求由 SDK 自带的分类器路由，客户端会用上它支持的最新协议。**设置 → MCP → 概览** 中可以看到地址并复制客户端配置。需要 API key 时，请携带 `Authorization: Bearer <key>`。

可以同时连接多个客户端：每个客户端有独立会话，同一终端的命令依次执行，Tabby 会显示哪个客户端正在使用哪个终端。

### Claude Code

```bash
claude mcp add --transport http tabby http://127.0.0.1:3001/mcp
# 使用 API key
claude mcp add --transport http tabby http://127.0.0.1:3001/mcp --header "Authorization: Bearer <key>"
```

### Codex CLI

`~/.codex/config.toml`：

```toml
[mcp_servers.tabby]
url = "http://127.0.0.1:3001/mcp"
# 使用 API key（从环境变量读取）：
# bearer_token_env_var = "TABBY_MCP_API_KEY"
```

### Cursor / Windsurf / Cline

`~/.cursor/mcp.json`（Windsurf 和 Cline 使用相同的 `mcpServers` 格式）：

```json
{
  "mcpServers": {
    "Tabby MCP": {
      "type": "streamable_http",
      "url": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

### VS Code（GitHub Copilot）

`.vscode/mcp.json`：

```json
{
  "servers": {
    "tabby": {
      "type": "http",
      "url": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

### Gemini CLI

`~/.gemini/settings.json`：

```json
{
  "mcpServers": {
    "tabby": {
      "httpUrl": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

### STDIO 桥接（Claude Desktop 等只支持 STDIO 的客户端）

`scripts/stdio-bridge.js`（npm 包中自带）把 STDIO 转发到服务器，需要 Node.js。

**Claude Desktop**（`~/Library/Application Support/Claude/claude_desktop_config.json`）：

```json
{
  "mcpServers": {
    "tabby-mcp-server": {
      "command": "node",
      "args": ["/path/to/tabby-mcp-server/scripts/stdio-bridge.js"],
      "env": { "TABBY_MCP_API_KEY": "<key，仅在需要时填写>" }
    }
  }
}
```

参数：`--port 3001`、`--host 127.0.0.1`、`--api-key <key>`（或环境变量 `TABBY_MCP_API_KEY`）。

> 各客户端的配置格式会随版本变化。如果连接不上，请对照该客户端当前的 MCP 文档；服务器端只需要上面的地址。

### 端点

| 端点 | URL | 协议版本 |
|------|-----|----------|
| Streamable HTTP | `http://127.0.0.1:3001/mcp` | 2026-07-28 以及 2024-11-05 – 2025-11-25（推荐） |
| Legacy SSE | `http://127.0.0.1:3001/sse` | 2024-11-05 |
| 健康检查 | `http://127.0.0.1:3001/health` | - |
| 服务器信息 | `http://127.0.0.1:3001/info` | - |

---

## 🛠️ 可用工具

### 终端控制（10 个）

| 工具 | 说明 |
|------|------|
| `get_session_list` | 列出所有终端会话（**包含稳定 UUID**） |
| `exec_command` | 执行命令并返回输出和退出码。支持 bash/zsh/fish、PowerShell、cmd.exe 及其他命令行（见[Shell 与设备](#-shell-与设备)） |
| `send_input` | 发送交互式输入 (Ctrl+C 等) |
| `submit_keyboard_interactive_response` | 提交 MFA、密码或其他 SSH 键盘交互式认证响应 |
| `reconnect_session` | 重新连接已断开或已关闭的终端会话 |
| `get_terminal_buffer` | 读取终端缓冲区（默认使用活跃会话） |
| `abort_command` | 中止正在运行的命令 |
| `get_command_status` | 监控活动命令状态 |
| `focus_pane` | 聚焦分割视图中的特定窗格 |
| `get_session_environment` | 探测 Shell/REPL 环境（可选，默认关闭） |

> **v1.1 新功能**: 所有终端工具支持灵活定位：
> - `sessionId`（稳定 UUID，推荐）
> - `tabIndex`（传统方式，可能变化）
> - `title`（部分匹配）
> - `profileName`（部分匹配）
> - 无参数 = 使用活跃会话

### 标签页管理（11 个）

| 工具 | 说明 |
|------|------|
| `list_tabs` | 列出所有打开的标签页（**包含稳定 ID**） |
| `select_tab` | 选中指定标签页 |
| `close_tab` | 关闭标签页 |
| `close_all_tabs` | 关闭所有标签页 |
| `duplicate_tab` | 复制标签页 |
| `split_tab` | **分割窗格**（左/右/上/下） |
| `next_tab` / `previous_tab` | 导航标签页 |
| `move_tab_left` / `move_tab_right` | 移动标签页 |
| `reopen_last_tab` | 重新打开已关闭的标签页 |

### 配置文件管理（4 个）

| 工具 | 说明 |
|------|------|
| `list_profiles` | 列出终端配置文件 |
| `open_profile` | 使用配置文件打开标签页 |
| `show_profile_selector` | 显示配置文件对话框 |
| `quick_connect` | 智能快速连接（SSH/telnet/socket/serial） |

### SFTP 操作（12 个）🆕

> 需要 `tabby-ssh`。如果未安装，或在设置中关闭了 SFTP，新建 MCP 会话将不会暴露这 12 个工具。启用结对编程确认后，目录列表、元数据读取、文件读写、传输、删除、重命名、创建目录及取消传输均需用户批准。

**基础操作：**

| 工具 | 说明 | 关键参数 |
|------|------|----------|
| `sftp_list_files` | 列出远程目录 | `path` |
| `sftp_read_file` | 读取远程文件（文本） | `path` |
| `sftp_write_file` | 写入文本到远程文件 | `path`, `content` |
| `sftp_mkdir` | 创建远程目录 | `path` |
| `sftp_delete` | 删除远程文件/目录 | `path` |
| `sftp_rename` | 重命名/移动远程文件 | `sourcePath`, `destPath` |
| `sftp_stat` | 获取文件/目录信息 | `path` |

**文件传输（支持同步/异步）：**

| 工具 | 说明 | 关键参数 |
|------|------|----------|
| `sftp_upload` | 上传本地文件 → 远程 | `localPath`, `remotePath`, `sync` |
| `sftp_download` | 下载远程 → 本地文件 | `remotePath`, `localPath`, `sync` |
| `sftp_get_transfer_status` | 查询传输进度 | `transferId` |
| `sftp_list_transfers` | 列出所有传输 | `status`（过滤） |
| `sftp_cancel_transfer` | 取消活跃传输 | `transferId` |

> **传输模式**：`sync=true`（默认）等待完成。`sync=false` 立即返回 `transferId`。
> 
> **大小限制**：可在设置 → MCP → SFTP 中配置。

---

## ⚙️ 配置选项

设置 → MCP 按主题分为多个标签页。所有选项沿用 1.10 之前的配置键，升级后无需任何调整。

| 标签页 | 设置 | 说明 | 默认值 |
|--------|------|------|--------|
| 概览 | 服务器 | 启动、停止、重启；可复制的连接地址和客户端配置；连接与 SFTP 传输监控 | — |
| 连接 | 端口 | MCP 服务器端口 | 3001 |
| 连接 | 监听地址 | `127.0.0.1`、`0.0.0.0`（所有网卡，如 WSL）或指定 IPv4 地址 | 127.0.0.1 |
| 连接 | 允许的主机名 | `Host` / `Origin` 头中额外允许的域名，例如通过反向代理访问。其他域名仍然拒绝 | 空 |
| 连接 | Tabby 启动时运行服务器 | 自动启动服务器 | true |
| 连接 | API key 鉴权 | 要求 `Authorization: Bearer <key>`。监听地址不是 `127.0.0.1` 时始终开启 | false |
| 审批 | 结对编程模式 | 运行命令、原始输入和键盘交互式认证前弹出审批 | true |
| 审批 | 敏感 SFTP 操作前询问 | 审批同样适用于 SFTP 读取、写入、传输、删除、重命名和新建目录 | true |
| 审批 | 询问时播放提示音 | 桌面版 Tabby 弹出审批时播放系统提示音 | false |
| 审批 | AI 关闭标签页前询问 | 仅在 Tabby 本来就会询问时（SSH 开启了「关闭活动连接时警告」、Telnet、有程序正在运行）：该 AI 自己打开的除外、总是、从不 | 该 AI 自己打开的除外 |
| 审批 | 终端访问范围 | 所有终端，或仅你允许的终端（以及 AI 自己打开的）；可逐个开关已打开的终端，也可为配置、分组、名称 / 主机匹配设置规则。标签页和终端的右键菜单 **AI (MCP)** 中同样可以设置 | 所有终端 |
| 审批 | AI 之间互不可见 | AI 看不到也不能使用其他 AI 打开的终端；可在右键菜单中单独共享 | false |
| 外观 | 显示 AI 活动 | 以下颜色、分组、状态标签和边框的总开关 | 开启 |
| 外观 | 样式 | AI 标签页的样子：圈、底色、线条或仅序号 | 圈 |
| 外观 | 在标签栏按 AI 分组 | 同一 AI 新开的标签页排在一起，前面有彩色分组名；点击可折叠，右键有更多操作 | 开启 |
| 外观 | 运行命令时闪动 | 标签页动画 | 开启 |
| 外观 | 名称和颜色 | 为每个客户端设置自己的名称和颜色 | 自动 |
| 外观 | 在终端里显示 AI 名称 | 带「停止」的状态标签：始终、仅运行命令时、不显示 | 始终 |
| 外观 | 最近使用标记保留 | AI 操作后状态标签保留多久（0 = 关闭） | 30 秒 |
| 外观 | 运行命令时显示终端边框 | 使用对应 AI 的颜色 | 开启 |
| 外观 | 在应用图标上显示忙碌终端数 | macOS 的 Dock 角标；支持的 Linux 桌面显示在启动器图标上 | 开启 |
| 执行 | AI 运行命令时忽略我的输入 | 命令结束前丢弃该终端里的按键和粘贴 | false |
| 执行 | 后台运行命令 | 运行命令时不切换标签页 | false |
| 执行 | 运行命令时切换到对应终端 | 关闭后台执行时选中目标标签页 | true |
| 执行 | 在后台启动恢复的标签页 | 允许 `exec_command` / `send_input` 在不切换标签页的情况下启动启动时恢复的标签页 | false |
| 执行 | 超时自动中止 | `exec_command` 超时时向类 shell 会话发送 Ctrl+C（原样模式除外）；MCP 客户端取消请求时同样适用 | false |
| 执行 | 按标签页设置规则 | 按标签页标题 / 配置设置 `exec_command` 的模式、包装模板、提示符正则、回车键和静默时长 | 无（自动） |
| 执行 | 环境探测 | 暴露 `get_session_environment` | false |
| 执行 | 流式捕获（Beta） | 捕获输出流而不是屏幕缓冲区 | false |
| SFTP | SFTP 工具 | 启用 SFTP 工具及其大小上限和超时 | true |
| 高级 | 空闲客户端会话关闭时间 | 释放未断开就离开的客户端会话，客户端回来时自动恢复（0 = 永不） | 10 分钟 |
| 高级 | 会话跟踪、时序、日志 | 稳定 UUID、会话信息、轮询间隔、日志级别、查看/导出日志 | — |
| 更新日志 | — | 当前版本、历史版本以及可用更新的更新内容 | — |
| 更新日志 | 更新后介绍新功能 | 右下角的小卡片，只出现一次，三步完成设置；点击 **现在查看** 可再次打开 | 开启 |
| （配置文件） | 直连工具 API | 兼容端点 `/api/tool/:name`（`mcp.directToolApi.enabled`） | false |

颜色和分组适配 Tabby 自带的标签栏，无论它在顶部、底部、左侧还是右侧（Tabby 设置 → 窗口 → **标签页位置**）。选项之外的样式可以用 Tabby 的自定义 CSS 调整：AI 标签页带有 `mcp-tab` 类，颜色在 `--mcp-client` 中。

**终端访问范围** 决定 AI 客户端通过本服务器能看到和使用哪些终端。优先级依次为：终端自身的设置、针对该配置的规则、分组（含子分组）和匹配规则（禁止优先于允许）、总体模式。未开放的终端不会被列出，针对它们的工具调用返回 `accessDenied`。它不限制命令在已开放的终端里能做什么：其中的 shell 仍然可以自己发起 `ssh` 连接，这类情况请保持审批开启。

| 写法 | 匹配 |
|------|------|
| `prod` | 任何包含 `prod` 的名称或地址（不区分大小写） |
| `*.example.com`、`root@*`、`*:2222` | 完整的名称或地址；`*` 为任意文本，`?` 为单个字符 |
| `/^(root\|admin)@/i` | JavaScript 正则表达式 |
| `ssh`、`local`、`telnet`、`serial` | 连接类型（以及包含该词的名称） |

匹配对象：配置名称、所属分组名称、你给标签页起的名字、`host`、`user@host`、`host:port` 和 `user@host:port`。程序设置的终端标题不参与匹配。

点击「批准」或「拒绝」即可处理确认请求。点击遮罩或按 Escape 后，对话框会继续等待选择，两分钟后自动拒绝。

---

## 🐚 Shell 与设备

`exec_command` 会为每个会话选择执行模式，结果中的 `mode` 和 `modeReason` 会说明用了哪种。

| 模式 | 适用场景 | 退出码 |
|------|----------|--------|
| `bash` / `zsh` / `sh` / `fish` | POSIX shell（行为不变） | ✅ |
| `powershell` | `PS C:\…>` 提示符、本地 `powershell.exe` / `pwsh` 配置、通过 SSH 连接的 Windows | ✅ |
| `cmd` | `C:\…>` 提示符、本地 `cmd.exe` 配置、Windows OpenSSH 默认 shell | ✅（`ERRORLEVEL`） |
| `osc133` | 会输出 OSC 133/633“命令结束”标记的 shell（终端集成） | ✅（shell 提供时） |
| `raw` | 路由器、交换机、REPL 等命令行：原样发送命令，提示符重新出现后返回 | `null` |
| `template` | 在规则中自定义包装，例如 RouterOS：`:put "{start}"; {command}; :put "{end} 0"` | 由模板决定 |

- **自动模式**下，只有提示符或配置明确显示为 PowerShell、cmd.exe 或 RouterOS 时才会离开 POSIX 驱动；会输出 OSC 133 的非 POSIX shell 使用该标记。
- 如果 shell 没有打印包装命令的开始标记、提示符却已返回，调用会返回 `wrapperRejected: true`，不再等到超时；之后该提示符下的命令自动改用原样模式。
- 原样模式遇到 `--More--` 等分页提示会停下并返回 `pagerDetected: true`。提示符特殊时传 `promptPattern`，输出中途会停顿时调大 `idleMs`。
- 超时时结果会带上 `timedOut: true`，默认命令继续运行（装包、编译不会被中途打断）。传 `onTimeout: "abort"` 或开启 **超时自动中止**，会在类 shell 模式（bash/zsh/sh/fish、PowerShell、cmd、模板、OSC 133）中发送 Ctrl+C，结果还会带上 `abortedOnTimeout`。原样模式不会被打断。Ctrl+C 停止的是正在运行的程序；对 `a; b` 这种写法，shell 仍可能继续执行 `b`。
- MCP 客户端取消请求（`notifications/cancelled`）时会立即停止等待，是否发送 Ctrl+C 遵循同一设置。
- 可在单次调用中用 `shell`、`promptPattern`、`idleMs`、`lineEnding`、`onTimeout` 覆盖。按标签页/配置设置模式、模板、提示符正则、回车键和静默时长的规则在 **设置 → MCP → 命令执行** 中。
- 开启流式捕获时，只有 POSIX 驱动读取数据流，其他模式读取屏幕内容。

- 自动识别为 cmd.exe、但 PowerShell 在解析阶段就拒绝了这一行时，命令并没有执行，因此会改用 PowerShell 重新发送（`retried: true`），并记住该提示符。自动识别的结果会附带所依据的 `promptLine`。

> 已由用户实测（[Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)）：通过 Tabby SSH 配置连接的 CMD 和 PowerShell 5.1，以及原样模式下的 RouterOS 7.25.1。OSC 133 和模板尚未在真实系统上测试。

---

## 🔄 后台执行模式

启用此模式允许 MCP 命令在**不切换焦点**的情况下执行。您可以继续在其他标签页工作，同时 AI 在后台执行命令。

**设置 → MCP → 后台执行**

> ⚠️ **风险提示：**
> - 你将无法实时看到命令执行过程
> - 如果你在目标终端输入时 AI 也在执行命令，输入会混乱
> - 对于分割窗格，命令发送到 `sessionId` 指定的窗格，而非聚焦的窗格
> - 危险命令可能在你不知情的情况下执行

> **恢复的标签页：** Tabby 启动时恢复的标签页（包括其 SSH 连接）要等第一次显示时才会启动。在此之前 `get_session_list` 报告 `terminalReady: false`，`get_terminal_buffer` 返回 `terminalNotReady`；`exec_command` / `send_input` 也返回 `terminalNotReady`，除非它们本来就会切到该标签页（关闭后台执行且开启自动聚焦），或已开启 **在后台启动恢复的标签页**。该选项会在原位启动标签页、不显示它，并把键盘焦点还给原处；若不成功，会短暂切到该标签页再切回。

> ✅ **建议：** 保持结对编程模式、确认对话框和文件操作确认开启。服务器默认监听 `127.0.0.1`，可在设置中修改；直连 `/api/tool/:name` 兼容 API 默认关闭。

---

## ⚠️ 平台支持

| 平台 | 状态 | 说明 |
|------|------|------|
| macOS | ✅ **已测试** | 完全功能 |
| Windows | ⚠️ 未测试 | 应该可用 — 欢迎反馈问题 |
| Linux | ⚠️ 未测试 | 应该可用 — 欢迎反馈问题 |

> **注意**：本插件在 macOS 上开发和测试。Windows 和 Linux 支持应该可用但未经验证。欢迎社区测试和反馈！

---

## 🤖 关于本项目

<div align="center">

### 🎨 95% 以上由 AI 生成

本项目几乎完全由 AI（Claude/Gemini）通过结对编程创建。  
人类的角色主要是提供需求和测试结果。

</div>

### 致谢

本项目在 [@thuanpham582002](https://github.com/thuanpham582002) 的 [tabby-mcp-server](https://github.com/thuanpham582002/tabby-mcp-server) 基础上构建。

**相比原项目的改进：**

| 特性 | 原项目 | 本项目 |
|------|--------|--------|
| MCP 工具 | 4 | **37** |
| 标签页管理 | ❌ | ✅ |
| 配置文件/SSH | ❌ | ✅ |
| SFTP 支持 | ❌ | ✅ |
| 稳定会话 ID | ❌ | ✅ |
| Streamable HTTP | ❌ | ✅ |
| 初始化 Bug | 存在问题 | ✅ 已修复 |
| 安装脚本 | 手动 | ✅ 一行命令 |

---

## 📝 更新日志

### v1.11.0 (2026-12-22)

同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.11.0) 和 npm（`tabby-mcp-server@1.11.0`）。没有任何设置被重命名或删除，现有配置无需修改。

- 可以选择 AI 客户端能使用哪些终端（[Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)）：右键标签页或终端 → **AI (MCP)**，或在 设置 → MCP → 审批 → **终端访问范围** 中设置。可按终端设置，也可为配置、分组、名称 / 主机匹配（通配符、正则）设置规则，或仅开放你允许的终端；重启后保留。
- 标签栏上的 AI 标识：标签页使用对应 AI 的颜色，同一 AI 的标签页自动分组并可折叠，AI 打开标签页时可以命名（`tabTitle`）。
- 设置 → MCP → **外观**：圈、底色、线条、仅序号四种样式；可为每个 AI 设置名称和颜色；状态标签、边框和动画都可以调整或关闭。
- 更新后会出现一张小卡片，简短介绍新设置。现有配置无需修改。
- 审批对话框会写明是哪个 AI、针对哪个标签页。
- 多个 AI 客户端：可让每个 AI 打开的终端只供它自己使用（**AI 之间互不可见**）；同一程序的多个窗口带编号区分；谁打开的终端在重启后仍会保留。
- AI 关闭自己打开的标签页时，不再弹出 Tabby 的断开确认（设置 → MCP → 审批 → **AI 关闭标签页前询问**）；标签页没有关掉时，`close_tab` 会如实返回。
- `sftp_upload` 现在等服务器上的文件完整就位后才报告成功；以前服务器较慢时会过早返回。
- 未指定目标的工具调用现在使用当前活动终端，而不是第一个标签页。

### v1.10.0 (2026-12-17)

同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.10.0) 和 npm（`tabby-mcp-server@1.10.0`）。没有任何设置被重命名或删除，现有配置无需调整。

- 设置 → MCP 改为标签页：概览、连接、审批、执行、SFTP、高级和更新日志。设置行使用 Tabby 自带的布局和开关；依赖其他选项的设置在上级关闭时变暗；只有存在风险时才显示警告。
- 设置中可查看更新日志（Tabby 为中文时显示中文），包括当前版本到可用更新之间的全部变化；新增 **检查更新** 和 **切换版本**（可安装任意已发布版本，例如回退）。
- `Host` / `Origin` 检查支持 **允许的主机名**，JSON-RPC id 超过 2^53 时原样返回（[PR #21](https://github.com/GentlemanHu/Tabby-MCP/pull/21)，感谢 [@Ox0400](https://github.com/Ox0400)）。使用这类 id 的取消请求和进度令牌同样可用，携带这类 id 的响应不再被截断。
- 同一端点同时支持 MCP **2026-07-28**（无状态）和 2025 代协议：2026-07-28 请求由官方 SDK v2（`@modelcontextprotocol/server` 2.5.0）处理，基于 `initialize` 的客户端继续使用会话（`@modelcontextprotocol/sdk` 1.32.2）。zod 升级到 4。
- 多个 AI 客户端可以安全共用 Tabby（[Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)）：同一终端一次只运行一条命令（其他调用等待或返回 `busy`）；AI 运行命令时终端显示边框和带「停止」的状态标签；AI 用过或打开的终端有标记；`get_session_list` 返回 `aiActivity`；可选输入锁定和 Dock 角标。
- 客户端会话不再堆积：空闲 10 分钟的会话会被释放，客户端回来时（包括 Tabby 重启后）自动恢复。
- 概览列出正在被 AI 客户端使用的终端，点击即可切换过去。
- 补充 Claude Code、Codex CLI、Cursor、VS Code、Gemini CLI 的连接方式；STDIO 桥接支持 API key（`--api-key` 或 `TABBY_MCP_API_KEY`）。

### v1.9.0 (2026-12-09)

1.9.0-rc.1 / rc.2 线的正式版本，同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.9.0) 和 npm（`tabby-mcp-server@1.9.0`）。

- `exec_command` 支持 PowerShell、cmd.exe、OSC 133 shell 以及 RouterOS 等设备命令行（[Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)），详见 [Shell 与设备](#-shell-与设备) 和下方 rc 记录。
- 超时会返回 `timedOut`。传 `onTimeout: "abort"` 或开启新的 **超时自动中止** 设置（默认关闭）时，在类 shell 模式中发送 Ctrl+C；MCP 客户端取消请求会立即停止等待（[PR #19](https://github.com/GentlemanHu/Tabby-MCP/pull/19)，感谢 [@MyLovePoppet](https://github.com/MyLovePoppet)）。
- 会话已关闭、无法发送 Ctrl+C 时，`abort_command` 会返回失败。
- 恢复的标签页、在后台启动恢复的标签页、串口 `quick_connect` 已在 macOS 上运行中的 Tabby 1.0.238 里实测。

### v1.9.0-rc.2 (2026-12-01) — 预发布

> ⚠️ **预发布版本，仅发布在 GitHub，未发布至 npm。**

- 同一行中 `PS ` 前面还有其他内容时（在本地 shell 里再 ssh 过去会出现），也能识别为 PowerShell。cmd.exe 包装在解析阶段就被 PowerShell 拒绝时，改用 PowerShell 重新发送，并记住该提示符（[Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)）。
- 尚未显示过的恢复标签页会被明确报告（`terminalReady`、`terminalNotReady`），不再返回空内容或超时。新增选项 **在后台启动恢复的标签页**（[Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)）。
- `quick_connect` 在新版 Tabby 上能找到串口等快速连接方式（新版不再设置 `supportsQuickConnect`）。

### v1.9.0-rc.1 (2026-11-25) — 预发布

> ⚠️ **预发布版本，仅发布在 GitHub，未发布至 npm。** PowerShell、cmd.exe、OSC 133 和 RouterOS 路径已有单元测试覆盖，但尚未在真实系统上验证。

- `exec_command` 支持 Windows shell 和非 shell 命令行（[Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)）：PowerShell 与 cmd.exe 包装（含退出码）、OSC 133 终端集成、适用于 RouterOS 等设备的原样（等待提示符）模式，以及用户模板。新增可选参数：`shell`、`promptPattern`、`idleMs`、`lineEnding`。
- 设置 → MCP → 命令执行：可按标签页/配置添加规则。
- shell 不认识包装命令时，返回 `wrapperRejected` 而不是超时，之后该提示符下的命令自动改用原样模式。
- 支持解析负数退出码（Windows NTSTATUS）。
- `get_session_environment` 能识别 PowerShell、cmd.exe 和 RouterOS 提示符，主动模式不再向它们输入 POSIX 探测命令。
- 设置页更新检查会向预发布版本用户提示对应的正式版。

### v1.8.0 (2026-11-20)

同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.8.0) 和 npm（`tabby-mcp-server@1.8.0`）。

> ⚠️ 监听 `0.0.0.0` 或其他非回环地址时，现在必须使用 API key。请在 设置 → MCP 中创建 key，并在客户端配置里加上 `Authorization: Bearer <key>`。

- MCP HTTP 传输支持 API key 鉴权（[PR #16](https://github.com/GentlemanHu/Tabby-MCP/pull/16)，[Issue #15](https://github.com/GentlemanHu/Tabby-MCP/issues/15)，感谢 [@wanxi50](https://github.com/wanxi50)）。Key 只显示一次，配置中只保存 SHA-256 哈希；撤销后立即失效。
- 确认对话框不再因点击遮罩或按 Escape 关闭；可选在弹出时播放系统提示音（[PR #17](https://github.com/GentlemanHu/Tabby-MCP/pull/17)，感谢 [@bytepoem](https://github.com/bytepoem)）。
- 旧实例端口交接可访问指定的监听 IP，而不再只探测 `127.0.0.1`。

### v1.7.3 (2026-11-05)

同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.3) 和 npm（`tabby-mcp-server@1.7.3`）。已在真实堡垒机长连接闲置环境下实机验证（Fixes #14）。

- **SFTP 闲置断线自动恢复** ([Issue #14](https://github.com/GentlemanHu/Tabby-MCP/issues/14))：遇到通道错误或健康检查异常时，同时失效 MCP 缓存和 Tabby 底层 `sshSession.sftp` 单例实例。在过夜闲置的堡垒机连接上，`sftp_*` 操作会自动通过新建子系统通道重试自愈，不再抛出 `SSH_FX_FAILURE`。
- **SSH 断线重连处理（“按任意键重新连接”）**：当 SSH 会话关闭时，调用 `send_input` 会主动触发 Tabby 原生 `reconnect()` 实现真实的按键重连；`exec_command` 在命令发送前自动尝试重连拉活会话。
- **`reconnect_session` 工具**：显式重连断开或已关闭的终端会话。工具总数增至 37 个。
- **会话状态感知**：`get_session_list` 现已支持报告 `isSessionClosed`、`reconnectOffered` 和 `canReconnect`。

### v1.7.2 (2026-10-10)

- 监听地址可在设置里配置，默认仍是 `127.0.0.1`。WSL 或其他网卡上的客户端需要连接时设为 `0.0.0.0`。非回环地址会提示该服务没有登录保护。
- 设置页会检查 npm 上是否有新版本，并通过 Tabby 自带插件安装器升级。
- 顶栏 GitHub / npm / Issues / 邮件改为真正的图标。
- 「查看日志」会在设置页展开日志，并在 macOS、Windows、Linux 上打开 Tabby 开发者工具。

### v1.7.1 (2026-09-15)

发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.1) 和 npm（`tabby-mcp-server@1.7.1`）。

- 修复 [Issue #10](https://github.com/GentlemanHu/Tabby-MCP/issues/10) / [Issue #11](https://github.com/GentlemanHu/Tabby-MCP/issues/11)：1.7.0 用非阻塞对话框替换原生 `confirm()` 后，后台审批不再提醒。现在 macOS 会弹跳 Dock 且不抢焦点；Windows/Linux 会闪烁任务栏并置顶窗口。#7 的键盘/输入法修复保持不变。

### v1.7.0 (2026-09-09)

1.6.3-rc.1 / 1.6.3-rc.2 线的正式版本，同时发布到 [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.0) 和 npm（`tabby-mcp-server@1.7.0`）。

- 新增 `submit_keyboard_interactive_response`，用于处理 MFA/TOTP 等 SSH 键盘交互式认证（[PR #8](https://github.com/GentlemanHu/Tabby-MCP/pull/8)，感谢 [@plane636](https://github.com/plane636)）。`send_input` 写入的是终端 PTY，无法触达 Tabby 的认证面板。结对编程确认只显示响应数量，不显示认证值。
- `get_session_list` 现在会报告 `sshConnected`、`keyboardInteractivePending` 以及不含机密的提示元数据。
- 修复 [Issue #9](https://github.com/GentlemanHu/Tabby-MCP/issues/9)：结对编程确认现在覆盖 `send_input`、键盘交互式认证响应和敏感 SFTP 操作；取消传输会真正终止底层传输。
- 修复 [Issue #7](https://github.com/GentlemanHu/Tabby-MCP/issues/7)：用非阻塞、可恢复焦点的对话框替代浏览器阻塞弹窗，并让命令聚焦行为遵循“自动聚焦终端”设置。
- 修复 [Issue #5](https://github.com/GentlemanHu/Tabby-MCP/issues/5)：仅监听回环地址、启动退避重试、旧实例识别，以及同一安装实例间经过认证的端口交接。
- 修复 Tabby 1.0.235 上的启动崩溃：Angular 服务构造阶段 `ConfigService.store` 尚不可用。
- 修复 SDK 1.25.2 下 Legacy SSE JSON 请求体处理、会话清理、失效 Streamable HTTP 会话、Origin 校验、fish 主动环境探测、SFTP 定位器一致性及 STDIO 重连/消息帧问题。
- 固定 `@modelcontextprotocol/sdk` 为 1.25.2，提交 `package-lock.json`，并新增类型检查、冒烟测试和构建质量门禁。
- 36 个 MCP 工具（通常可见 35 个；`get_session_environment` 为可选工具且默认关闭）。

完整版本历史请查看 [CHANGELOG.md](CHANGELOG.md)。

---

## 🤝 贡献

查看 [CONTRIBUTING.md](CONTRIBUTING.md) 了解贡献指南。

---

## 📄 许可证

MIT 许可证 - 见 [LICENSE](LICENSE)

---

<div align="center">

由 AI 和 [GentlemanHu](https://github.com/GentlemanHu) 用 ❤️ 制作

⭐ **如果觉得有用，请给个 Star！**

</div>
