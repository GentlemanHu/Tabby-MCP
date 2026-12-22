<div align="center">

# 🚀 Tabby-MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue.svg)](https://www.typescriptlang.org/)
[![Tabby Plugin](https://img.shields.io/badge/Tabby-Plugin-purple.svg)](https://tabby.sh/)
[![MCP Protocol](https://img.shields.io/badge/MCP-Protocol-orange.svg)](https://modelcontextprotocol.io/)
[![GitHub Release](https://img.shields.io/github/v/release/GentlemanHu/Tabby-MCP?color=green)](https://github.com/GentlemanHu/Tabby-MCP/releases)
[![npm version](https://img.shields.io/npm/v/tabby-mcp-server.svg?color=blue)](https://www.npmjs.com/package/tabby-mcp-server)
[![npm downloads](https://img.shields.io/npm/dm/tabby-mcp-server.svg?color=blue)](https://www.npmjs.com/package/tabby-mcp-server)
[![AI Generated](https://img.shields.io/badge/AI%20Generated-95%25-ff69b4.svg)](#-about-this-project)
[![Tested on](https://img.shields.io/badge/Tested%20on-macOS-lightgrey.svg)](#%EF%B8%8F-platform-support)

**A Comprehensive MCP Server Plugin for Tabby Terminal**

*Connect AI assistants to your terminal with full control — 37 MCP tools including SFTP support*

[English](README.md) | [中文](README_CN.md)

</div>

---

> 🚀 **Tabby-MCP** is a powerful plugin for [Tabby Terminal](https://github.com/eugeny/tabby), bridging the gap between AI agents and your terminal environment. It provides a standardized MCP interface for AI to execute commands, manage tabs, and handle file operations securely.
>
> *Give your AI hands to work with.*

<div align="center">
  <img src="assets/tabby-mcp-demo.webp" width="100%" alt="A Tabby window in which Claude builds and tests a project and uploads it over SFTP while Codex queries its API and database, each in tabs of its own color. The user blocks one terminal, rejects a delete command and changes the tab style. At the end, tabby-mcp-server is found on Tabby's plugin page.">
</div>

---

## ✨ Features

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top">
      <h3>🖥️ Terminal Control</h3>
      <ul align="left">
        <li>Execute commands with output capture</li>
        <li><b>Stable session IDs</b> (v1.1+)</li>
        <li>Send interactive input (vim, less, top)</li>
        <li>Read terminal buffer content</li>
        <li>Abort/monitor running commands</li>
      </ul>
    </td>
    <td width="50%" align="center" valign="top">
      <h3>📑 Tab Management</h3>
      <ul align="left">
        <li>Create/Close/Duplicate tabs</li>
        <li><b>Split panes</b> (horizontal/vertical)</li>
        <li>Navigate between tabs</li>
        <li>Move tabs left/right</li>
        <li>Reopen closed tabs</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <h3>🔗 Profile & SSH</h3>
      <ul align="left">
        <li>List all terminal profiles</li>
        <li>Open new tabs with profiles</li>
        <li>SSH quick connect</li>
        <li>Profile selector dialog</li>
      </ul>
    </td>
    <td width="50%" align="center" valign="top">
      <h3>📁 SFTP Operations (v1.1+)</h3>
      <ul align="left">
        <li>List/read/write remote files</li>
        <li>Create/delete directories</li>
        <li>Rename/move files</li>
        <li><i>(Requires tabby-ssh)</i></li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <h3>🔒 Security Features</h3>
  <p>Non-blocking confirmation dialogs for commands, raw input, and sensitive SFTP operations • Loopback by default • Comprehensive logging</p>
</div>


> **Safety model (v1.8.0):** Pair Programming Mode gates `exec_command`, `send_input`, keyboard-interactive authentication responses, and sensitive SFTP operations with a non-blocking approval dialog that automatically rejects after two minutes. Authentication response values are never shown in confirmation details. The dialog restores terminal focus to avoid Electron/xterm keyboard and IME issues. Read-only transfer-status tools and emergency `abort_command` remain available without approval. The server binds to `127.0.0.1` unless you change Listen address. Host and Origin checks reject DNS names that are not listed under Allowed hostnames. The direct tool API is disabled by default.

API key authentication is optional on `127.0.0.1` and is mandatory for `0.0.0.0` or another non-loopback bind address. Keys are generated once, displayed once, and stored as SHA-256 hashes. Configure clients with `Authorization: Bearer <key>`.

---

## 📦 Installation

### Method 1: Tabby Plugin Manager (Easiest)

1. Open Tabby → **Settings** → **Plugins** → **Available**
2. Search for `tabby-mcp-server`
3. Open **mcp-server** by **gentlemanhu** and click **Get**
4. Restart Tabby

<img src="assets/plugin-manager.png" width="640" alt="Tabby's plugin page after searching for tabby-mcp-server: the entry mcp-server, version 1.10.0, author gentlemanhu, with the buttons Get and Homepage">

Tabby leaves out the `tabby-` prefix in this list, and moves a plugin to the **Installed** tab once it is installed; it no longer shows up in the search then.

> [!IMPORTANT]
> Other plugins have very similar names. This project is:
>
> | | |
> |---|---|
> | GitHub | [GentlemanHu/Tabby-MCP](https://github.com/GentlemanHu/Tabby-MCP) |
> | npm | [`tabby-mcp-server`](https://www.npmjs.com/package/tabby-mcp-server), published from this repository |
> | In Tabby | **mcp-server**, author **gentlemanhu** |
>
> The npm package `tabby-mcp` (shown as **mcp** in Tabby) belongs to a different project, whose GitHub repository happens to be called `tabby-mcp-server`.

---

### Method 2: Quick Install Script

**No Node.js required!** Downloads pre-built release from GitHub.

<details open>
<summary><b>🍎 macOS / 🐧 Linux</b></summary>

```bash
curl -fsSL https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.sh | bash
```

Or download and run:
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

Or download and run:
```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/GentlemanHu/Tabby-MCP/main/scripts/install.ps1 -OutFile install.ps1
.\install.ps1
```

</details>

---

### Method 3: Build from Source

Requires **Node.js 18+**.

```bash
# Clone
git clone https://github.com/GentlemanHu/Tabby-MCP.git
cd Tabby-MCP

# Build & Install
bash scripts/build-and-install.sh
```

Or manually:
```bash
npm install --legacy-peer-deps
npm run build
# Then copy dist/ and package.json to Tabby plugins folder
```

---

### 🔄 After Installation

1. **Restart Tabby**
2. Go to **Settings → MCP**
3. Start the MCP server

---

## 🔌 Connecting AI Clients

Tabby MCP serves MCP over **Streamable HTTP** at `http://127.0.0.1:3001/mcp`. The endpoint speaks both protocol generations: **2026-07-28** (the current revision: stateless, version and client info on every request) through the official SDK v2, and **2024-11-05 – 2025-11-25** (`initialize` handshake with sessions) for older clients. Each request is routed by the SDK's own classifier, so a client gets the newest revision it supports. **Settings → MCP → Overview** shows the URL and a client configuration to copy. When an API key is required, send `Authorization: Bearer <key>`.

Several clients can be connected at the same time: each gets its own session, commands in one terminal run one at a time, and Tabby shows which client is using which terminal.

### Claude Code

```bash
claude mcp add --transport http tabby http://127.0.0.1:3001/mcp
# with an API key
claude mcp add --transport http tabby http://127.0.0.1:3001/mcp --header "Authorization: Bearer <key>"
```

### Codex CLI

`~/.codex/config.toml`:

```toml
[mcp_servers.tabby]
url = "http://127.0.0.1:3001/mcp"
# with an API key, read from an environment variable:
# bearer_token_env_var = "TABBY_MCP_API_KEY"
```

### Cursor / Windsurf / Cline

`~/.cursor/mcp.json` (Windsurf and Cline use the same `mcpServers` shape):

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

### VS Code (GitHub Copilot)

`.vscode/mcp.json`:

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

`~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "tabby": {
      "httpUrl": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

### STDIO bridge (Claude Desktop and other STDIO-only clients)

`scripts/stdio-bridge.js` (included in the npm package) relays STDIO to the server. It needs Node.js.

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "tabby-mcp-server": {
      "command": "node",
      "args": ["/path/to/tabby-mcp-server/scripts/stdio-bridge.js"],
      "env": { "TABBY_MCP_API_KEY": "<key, only when required>" }
    }
  }
}
```

Options: `--port 3001`, `--host 127.0.0.1`, `--api-key <key>` (or the `TABBY_MCP_API_KEY` environment variable).

> Client configuration formats change between client versions. If a client does not connect, compare with its current MCP documentation; the server side only needs the URL above.

### Endpoints

| Endpoint | URL | Protocol |
|----------|-----|----------|
| Streamable HTTP | `http://127.0.0.1:3001/mcp` | 2026-07-28 and 2024-11-05 – 2025-11-25 (recommended) |
| Legacy SSE | `http://127.0.0.1:3001/sse` | 2024-11-05 |
| Health | `http://127.0.0.1:3001/health` | - |
| Info | `http://127.0.0.1:3001/info` | - |

---

## 🛠️ Available Tools

### Terminal Control (10)

| Tool | Description |
|------|-------------|
| `get_session_list` | List all terminal sessions with **stable UUIDs** and metadata |
| `exec_command` | Execute a command and return output + exit code. Works with bash/zsh/fish, PowerShell, cmd.exe and other CLIs ([Shells & devices](#-shells--devices)) |
| `send_input` | Send interactive input (Ctrl+C, etc) |
| `submit_keyboard_interactive_response` | Submit MFA, password, or other SSH keyboard-interactive responses |
| `reconnect_session` | Reconnect a closed or disconnected terminal session |
| `get_terminal_buffer` | Read terminal buffer (defaults to active session) |
| `abort_command` | Abort running command |
| `get_command_status` | Monitor active commands |
| `focus_pane` | Focus a specific pane in split view |
| `get_session_environment` | Detect shell/REPL context (optional; disabled by default) |

> **New in v1.1**: All terminal tools now support flexible session targeting:
> - `sessionId` (stable UUID, recommended)
> - `tabIndex` (legacy, may change)
> - `title` (partial match)
> - `profileName` (partial match)
> - No parameters = use active session

### Tab Management (11)

| Tool | Description |
|------|-------------|
| `list_tabs` | List all open tabs with **stable IDs** |
| `select_tab` | Focus a specific tab (defaults to active) |
| `close_tab` | Close a tab |
| `close_all_tabs` | Close all tabs |
| `duplicate_tab` | Duplicate a tab |
| `next_tab` / `previous_tab` | Navigate tabs |
| `move_tab_left` / `move_tab_right` | Reorder tabs |
| `reopen_last_tab` | Reopen closed tab |
| `split_tab` | Split current tab (horizontal/vertical) |

### Profile Management (4)

| Tool | Description |
|------|-------------|
| `list_profiles` | List terminal profiles |
| `open_profile` | Open tab with profile |
| `show_profile_selector` | Show profile dialog |
| `quick_connect` | Smart quick connect (SSH/telnet/socket/serial) |

### SFTP Operations (12) 🆕

> Requires `tabby-ssh`. If it is not installed—or SFTP is disabled in Settings—all 12 SFTP tools are omitted for new MCP sessions. With Pair Programming confirmation enabled, directory listing, metadata reads, file reads/writes, transfers, deletes, renames, directory creation, and transfer cancellation require approval.

**Basic Operations:**

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `sftp_list_files` | List remote directory | `path` |
| `sftp_read_file` | Read remote file (text) | `path` |
| `sftp_write_file` | Write text to remote file | `path`, `content` |
| `sftp_mkdir` | Create remote directory | `path` |
| `sftp_delete` | Delete remote file/directory | `path` |
| `sftp_rename` | Rename/move remote file | `sourcePath`, `destPath` |
| `sftp_stat` | Get file/directory info | `path` |

**File Transfer (supports sync/async):**

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `sftp_upload` | Upload local file → remote | `localPath`, `remotePath`, `sync` |
| `sftp_download` | Download remote → local file | `remotePath`, `localPath`, `sync` |
| `sftp_get_transfer_status` | Query transfer progress | `transferId` |
| `sftp_list_transfers` | List all transfers | `status` (filter) |
| `sftp_cancel_transfer` | Cancel active transfer | `transferId` |

> **Transfer Modes**: `sync=true` (default) waits for completion. `sync=false` returns immediately with `transferId`.
> 
> **Size Limits**: Configurable in Settings → MCP → SFTP.

---

## ⚙️ Configuration

Settings → MCP has one tab per topic. Every option keeps the config key it had before 1.10, so upgrading never requires changes.

| Tab | Setting | Description | Default |
|-----|---------|-------------|---------|
| Overview | Server | Start, stop, restart; endpoints and a client configuration to copy; connection and SFTP transfer monitors | — |
| Connection | Port | MCP server port | 3001 |
| Connection | Listen address | `127.0.0.1`, `0.0.0.0` (every interface, e.g. WSL) or a specific IPv4 address | 127.0.0.1 |
| Connection | Allowed hostnames | Extra DNS names accepted in `Host` / `Origin` headers, e.g. behind a reverse proxy. Other DNS names stay rejected | empty |
| Connection | Start server on Tabby launch | Auto-start the server | true |
| Connection | API key authentication | Require `Authorization: Bearer <key>`. Always on when the listen address is not `127.0.0.1` | false |
| Approvals | Pair programming mode | Approval prompts for commands, raw input and keyboard-interactive answers | true |
| Approvals | Ask before sensitive SFTP operations | Apply the prompt to SFTP reads, writes, transfers, deletes, renames and new folders | true |
| Approvals | Play a sound with each request | System alert when a prompt appears in desktop Tabby | false |
| Approvals | Ask before AI closes a tab | When Tabby itself would ask (SSH with "Warn when closing active connections", Telnet, a running program): unless that AI client opened the tab, always, or never | Unless that AI opened it |
| Approvals | Terminal access | All terminals, or only those you allow (plus those AI opened); switches for open terminals and rules for profiles, groups and name / host patterns. Also in the right-click menu of tabs and terminals: **AI (MCP)** | All terminals |
| Approvals | Keep AI clients apart | An AI client cannot see or use terminals another one opened; share single ones from the right-click menu | false |
| Appearance | Show AI activity | Colors, groups, chip and frame below; off hides all of them | on |
| Appearance | Style | Tabs of an AI client: a ring around the tab, a filled background, a line, or only a colored number | Ring |
| Appearance | Group tabs by AI client | New tabs of an AI client open next to its other ones under a colored title; click the title to fold them, right-click it for more | on |
| Appearance | Pulse while a command runs | Animation of the tab | on |
| Appearance | Names and colors | Your own name and color for each client | automatic |
| Appearance | Show the client in the terminal | Status chip with Stop: always, while a command runs, or never | Always |
| Appearance | Mark recently used terminals for | How long the chip stays after an AI action (0 = off) | 30 s |
| Appearance | Frame the terminal while a command runs | Outline in the client's color | on |
| Appearance | Count busy terminals on the app icon | Dock badge on macOS, launcher badge on Linux desktops that support it | on |
| Execution | Ignore my typing while AI runs a command | Drop keystrokes and pastes in that terminal until the command ends | false |
| Execution | Run commands in the background | Run without switching tabs | false |
| Execution | Switch to the terminal that runs a command | Select the target tab when background execution is off | true |
| Execution | Start restored tabs in the background | Let `exec_command` / `send_input` start a tab restored at launch without switching to it | false |
| Execution | Abort on exec timeout | Send Ctrl+C to shell-like sessions when `exec_command`'s timeout elapses (raw mode excluded); also applies when the MCP client cancels | false |
| Execution | Rules per tab | `exec_command` mode, wrapper template, prompt regex, Enter key and idle time per tab title / profile | none (auto) |
| Execution | Environment detection | Expose `get_session_environment` | false |
| Execution | Stream capture (beta) | Capture the output stream instead of the screen buffer | false |
| SFTP | SFTP tools | Enable SFTP tools and their size limits and timeout | true |
| Advanced | Close idle client sessions after | Release sessions of clients that left without disconnecting; returning clients resume automatically (0 = never) | 10 min |
| Advanced | Session tracking, timing, logging | Stable UUIDs, session details, polling intervals, log level, log viewer/export | — |
| Release notes | — | Notes for the installed version, earlier versions and an available update | — |
| Release notes | Introduce new features after an update | A small card, shown once, with a three-step setup; **Show now** opens it again | on |
| (config file) | Direct Tool API | Compatibility endpoint `/api/tool/:name` (`mcp.directToolApi.enabled`) | false |

Colors and groups follow Tabby's own tab bar, whether it is at the top, bottom, left or right (Tabby's Settings → Window → **Tabs location**). For anything beyond the options, use Tabby's custom CSS: tabs of an AI client have the class `mcp-tab` and their color in `--mcp-client`.

**Terminal access** decides which terminals AI clients see and use through this server. A terminal's own setting comes first, then a rule for its profile, then rules for groups (subgroups included) and patterns, where blocked beats allowed, then the general mode. Terminals that are off limits are not listed, and tools that target them return `accessDenied`. It does not limit what a command can do in a terminal you allowed: a shell there can still open its own `ssh` connection. Keep approvals on for that.

| Pattern | Matches |
|---------|---------|
| `prod` | Any name or address containing `prod` (case-insensitive) |
| `*.example.com`, `root@*`, `*:2222` | A whole name or address; `*` = any text, `?` = one character |
| `/^(root\|admin)@/i` | JavaScript regular expression |
| `ssh`, `local`, `telnet`, `serial` | The connection type (and names containing the word) |

Patterns are compared with the profile name, its group names, the name you gave the tab, `host`, `user@host`, `host:port` and `user@host:port`. Titles set by programs are ignored.

Click **Approve** or **Reject** to resolve an approval prompt. Clicking the backdrop or pressing Escape keeps it open until you choose or the two-minute timeout expires.

---

## 🐚 Shells & devices

`exec_command` picks an execution mode per session. The result reports it as `mode` and `modeReason`.

| Mode | Used for | Exit code |
|------|----------|-----------|
| `bash` / `zsh` / `sh` / `fish` | POSIX shells (unchanged behavior) | ✅ |
| `powershell` | `PS C:\…>` prompts, local `powershell.exe` / `pwsh` profiles, Windows over SSH | ✅ |
| `cmd` | `C:\…>` prompts, local `cmd.exe` profiles, Windows OpenSSH default shell | ✅ (`ERRORLEVEL`) |
| `osc133` | Any shell that emits OSC 133/633 command-finished marks (shell integration) | ✅ when the shell reports it |
| `raw` | Routers, switches, REPLs and other CLIs: the command is sent as typed and the call returns when the prompt comes back | `null` |
| `template` | A wrapper you define in a rule, e.g. RouterOS `:put "{start}"; {command}; :put "{end} 0"` | from the template |

- **Auto** keeps the POSIX drivers unless the prompt or profile clearly shows PowerShell, cmd.exe or RouterOS. Non-POSIX shells that emit OSC 133 use those marks.
- If a shell prints none of the wrapper's start marker and its prompt comes back, the call returns `wrapperRejected: true` instead of waiting for the timeout, and later commands at that prompt use raw mode.
- Raw mode stops at pagers such as `--More--` and reports `pagerDetected: true`. Pass `promptPattern` for unusual prompts and `idleMs` for output that pauses.
- When the timeout elapses the result reports `timedOut: true` and, by default, the command keeps running (a package install or build is not cut off). Pass `onTimeout: "abort"`, or turn on **Abort on exec timeout**, to send Ctrl+C in shell-like modes (bash/zsh/sh/fish, PowerShell, cmd, templates, OSC 133); the result then also reports `abortedOnTimeout`. Raw mode is never interrupted. Ctrl+C stops the running program; in `a; b` the shell may still run `b`.
- When the MCP client cancels the request (`notifications/cancelled`), the wait stops at once; Ctrl+C follows the same choice.
- Override per call with `shell`, `promptPattern`, `idleMs`, `lineEnding` and `onTimeout`. Per-tab/profile mode, template, prompt regex, Enter key and idle time are in **Settings → MCP → Command execution**.
- With Stream Capture on, only the POSIX drivers read the stream; the other modes read the screen.

- If auto detection picks cmd.exe but PowerShell refuses the line while parsing it, nothing has run, so the command is sent again as PowerShell (`retried: true`) and the prompt is remembered. Results from auto detection include the `promptLine` they were based on.

> Tested by a user ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)) with CMD and PowerShell 5.1 over Tabby SSH profiles and RouterOS 7.25.1 in raw mode. OSC 133 and templates have not been tested on real systems yet.

---

## 🔄 Background Execution Mode

Enable this mode to allow MCP commands to run **without switching focus** to the terminal. This lets you continue working on other tabs while AI executes commands in the background.

**Settings → MCP → Background Execution**

> ⚠️ **Risks:**
> - You won't see commands executing in real-time
> - If you type in the target terminal while AI is running, input will conflict
> - For split panes, commands go to the `sessionId` target, not the focused pane
> - Dangerous commands could run without you noticing

> **Restored tabs:** Tabby starts a tab restored at launch (including its SSH connection) only when it is first shown. Until then `get_session_list` reports `terminalReady: false`, `get_terminal_buffer` returns `terminalNotReady`, and `exec_command` / `send_input` return `terminalNotReady` unless they switch to the tab anyway (Background Execution off with auto-focus on) or **Start restored tabs in the background** is enabled. That option starts the tab where it is, without showing it, and returns keyboard focus to where it was; if that does not work it shows the tab briefly and switches back.

> ✅ **Recommended:** Keep Pair Programming Mode, confirmation dialogs, and file-operation confirmation enabled. The server binds to `127.0.0.1` unless Listen address is changed; the direct `/api/tool/:name` compatibility API is disabled by default.

---

## ⚠️ Platform Support

| Platform | Status | Notes |
|----------|--------|-------|
| macOS | ✅ **Tested** | Fully functional |
| Windows | ⚠️ Untested | Should work — please report issues |
| Linux | ⚠️ Untested | Should work — please report issues |

> **Note**: This plugin has been developed and tested on macOS. Windows and Linux support should work but is unverified. Community testing and feedback welcome!

---

## 🤖 About This Project

<div align="center">

### 🎨 95%+ AI Generated

This project was created almost entirely by AI (Claude/Gemini) through pair programming.  
The human's role was primarily to provide requirements and test the results.

</div>

### Acknowledgments

This project builds upon the work of [tabby-mcp-server](https://github.com/thuanpham582002/tabby-mcp-server) by [@thuanpham582002](https://github.com/thuanpham582002).

**Improvements over the original:**

| Feature | Original | This Project |
|---------|----------|--------------|
| MCP Tools | 4 | **37** |
| Tab Management | ❌ | ✅ |
| Profile/SSH | ❌ | ✅ |
| SFTP Support | ❌ | ✅ |
| Stable Session IDs | ❌ | ✅ |
| Streamable HTTP | ❌ | ✅ |
| Init Bug | Has issue | ✅ Fixed |
| Install Script | Manual | ✅ One-liner |

---

## 📝 Changelog

### v1.11.0 (2026-12-22)

Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.11.0) and npm (`tabby-mcp-server@1.11.0`). No setting was renamed or removed; existing configurations keep working.

- Choose which terminals AI clients may use ([Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)): right-click a tab or terminal → **AI (MCP)**, or Settings → MCP → Approvals → **Terminal access**. Per terminal, or with rules for profiles, groups and name / host patterns (wildcards, regular expressions), or only the terminals you allow; kept across restarts.
- AI clients in the tab bar: tabs in the client's color, grouped per client under a title that folds them, with names set by the client (`tabTitle`).
- Settings → MCP → **Appearance**: ring, fill, line or number only; your own names and colors per client; chip, frame and animation can each be changed or turned off.
- After an update, a small card offers a short tour of new settings. Existing configurations work without changes.
- Approval prompts say which AI client asks and for which tab.
- Several AI clients: terminals can be kept private to the client that opened them (**Keep AI clients apart**), windows of the same program are numbered, and who opened a terminal survives a restart.
- Tabs an AI client opened itself close without Tabby's "Disconnect?" question (Settings → MCP → Approvals → **Ask before AI closes a tab**), and `close_tab` reports when the tab stayed open.
- `sftp_upload` reports success only when the server has the complete file; with slow servers it used to answer too early.
- Tools called without a target use the active terminal instead of the first tab.

### v1.10.0 (2026-12-17)

Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.10.0) and npm (`tabby-mcp-server@1.10.0`). No setting was renamed or removed; existing configurations keep working.

- Settings → MCP redesigned into tabs: Overview, Connection, Approvals, Execution, SFTP, Advanced and Release notes. Rows use Tabby's own layout and switches; dependent options are dimmed while their parent is off; warnings appear only in risky states.
- Release notes in settings, in Chinese when Tabby runs in Chinese, including everything between the installed version and an available update. **Check for updates** and **Switch version** (install any published version, e.g. to go back).
- **Allowed hostnames** for `Host` / `Origin` checks, and exact JSON-RPC ids above 2^53 ([PR #21](https://github.com/GentlemanHu/Tabby-MCP/pull/21), thanks [@Ox0400](https://github.com/Ox0400)). Cancellation and progress tokens with such ids work too, and responses carrying them are no longer truncated.
- MCP **2026-07-28** (stateless) next to the 2025-era protocol on the same endpoint: 2026-07-28 requests are served by the official SDK v2 (`@modelcontextprotocol/server` 2.5.0), `initialize`-based clients keep their sessions (`@modelcontextprotocol/sdk` 1.32.2). zod 4.
- Several AI clients can share Tabby ([Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)): one command at a time per terminal (others wait or get `busy`), a frame and status chip with **Stop** while an AI command runs, markers for terminals AI used or opened, `aiActivity` in `get_session_list`, an optional input lock and a Dock badge.
- Client sessions no longer pile up: idle sessions are released after 10 minutes and resumed transparently when the client returns, also after a Tabby restart.
- The overview lists the terminals AI clients are using; click one to switch to it.
- Client setup for Claude Code, Codex CLI, Cursor, VS Code and Gemini CLI; the STDIO bridge accepts an API key (`--api-key` or `TABBY_MCP_API_KEY`).

### v1.9.0 (2026-12-09)

Stable release of the 1.9.0-rc.1 / rc.2 line. Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.9.0) and npm (`tabby-mcp-server@1.9.0`).

- `exec_command` works with PowerShell, cmd.exe, OSC 133 shells and device CLIs such as RouterOS ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)); see [Shells & devices](#-shells--devices) and the rc entries below.
- Timeouts report `timedOut`. `onTimeout: "abort"` or the new **Abort on exec timeout** setting (off by default) sends Ctrl+C in shell-like modes; MCP client cancellation stops the wait ([PR #19](https://github.com/GentlemanHu/Tabby-MCP/pull/19), thanks [@MyLovePoppet](https://github.com/MyLovePoppet)).
- `abort_command` reports failure when Ctrl+C cannot be sent to a closed session.
- Restored tabs, Start restored tabs in the background, and serial `quick_connect` were checked in a running Tabby 1.0.238 on macOS.

### v1.9.0-rc.2 (2026-12-01) — prerelease

> ⚠️ **Prerelease, published to GitHub only (not on npm).**

- PowerShell prompts are recognized when other text precedes `PS ` on the row (seen with SSH started from a local shell). A cmd.exe wrapper that PowerShell rejects while parsing is re-sent as PowerShell, and the prompt is remembered ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)).
- Restored tabs that have not been shown yet are reported (`terminalReady`, `terminalNotReady`) instead of returning empty output or timing out. New option **Start restored tabs in the background** ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)).
- `quick_connect` finds serial and other quick-connect providers on current Tabby versions, which no longer set `supportsQuickConnect`.

### v1.9.0-rc.1 (2026-11-25) — prerelease

> ⚠️ **Prerelease, published to GitHub only (not on npm).** PowerShell, cmd.exe, OSC 133 and RouterOS paths are covered by unit tests but not yet verified on real systems.

- `exec_command` supports Windows shells and non-shell CLIs ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)): PowerShell and cmd.exe wrappers with exit codes, OSC 133 shell integration, raw prompt-return mode for RouterOS and other devices, and user templates. New optional parameters: `shell`, `promptPattern`, `idleMs`, `lineEnding`.
- Settings → MCP → Command execution: rules per tab/profile.
- A shell that ignores the wrapper now returns `wrapperRejected` instead of timing out, and later commands at that prompt use raw mode.
- Negative exit codes (Windows NTSTATUS values) are parsed.
- `get_session_environment` recognizes PowerShell, cmd.exe and RouterOS prompts, and active mode no longer types POSIX probes into them.
- The settings update check offers the stable release to prerelease installs.

### v1.8.0 (2026-11-20)

Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.8.0) and npm (`tabby-mcp-server@1.8.0`).

> ⚠️ Servers listening on `0.0.0.0` or another non-loopback address now require an API key. Create one in Settings → MCP and add `Authorization: Bearer <key>` to your client config.

- API key authentication for MCP HTTP transports ([PR #16](https://github.com/GentlemanHu/Tabby-MCP/pull/16), [Issue #15](https://github.com/GentlemanHu/Tabby-MCP/issues/15), thanks [@wanxi50](https://github.com/wanxi50)). Keys are shown once and stored as SHA-256 hashes; revoked keys stop working immediately.
- Confirmation prompts stay open on backdrop clicks and Escape; an optional system alert sound plays when a prompt appears ([PR #17](https://github.com/GentlemanHu/Tabby-MCP/pull/17), thanks [@bytepoem](https://github.com/bytepoem)).
- Instance handover reaches a specific bind address instead of only `127.0.0.1`.

### v1.7.3 (2026-11-05)

Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.3) and npm (`tabby-mcp-server@1.7.3`).

- **SFTP idle auto-recovery** ([Issue #14](https://github.com/GentlemanHu/Tabby-MCP/issues/14)): Invalidate both MCP cache and Tabby's underlying single-instance `sshSession.sftp` wrapper on channel errors or health-check timeouts. SFTP operations on long-idle bastion connections now auto-recover with a fresh channel retry instead of dying with `SSH_FX_FAILURE`.
- **SSH disconnected session handling ("Press any key to reconnect")**: When an SSH session closes, `send_input` triggers Tabby's native `reconnect()` to fulfill the reconnect prompt. `exec_command` attempts automatic reconnection before executing.
- **`reconnect_session` tool**: Explicitly reconnect disconnected terminal sessions. Total tools: 37 (Terminal 10 + TabManagement 15 + SFTP 12).
- **Session state reporting**: `get_session_list` now reports `isSessionClosed`, `reconnectOffered`, and `canReconnect`.

### v1.7.2 (2026-10-10)

- Listen address is configurable (default `127.0.0.1`). Set `0.0.0.0` when a WSL or other-interface client must connect. Non-loopback binds warn that the server has no login.
- The settings tab checks npm for a newer release and installs it through Tabby's built-in plugin installer.
- Header actions use real icons instead of emoji.
- View Logs shows the log in the settings page and opens Tabby's developer tools on macOS, Windows, and Linux.

### v1.7.1 (2026-09-15)

Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.1) and npm (`tabby-mcp-server@1.7.1`).

- Fixed [Issue #10](https://github.com/GentlemanHu/Tabby-MCP/issues/10) / [Issue #11](https://github.com/GentlemanHu/Tabby-MCP/issues/11): pending approvals attract OS attention again after 1.7.0 replaced native `confirm()`. macOS bounces the Dock without stealing focus; Windows/Linux flash the taskbar and bring the window forward. The non-blocking dialog and IME/keyboard fix from #7 are unchanged.

### v1.7.0 (2026-09-09)

Stable release of the 1.6.3-rc.1 / 1.6.3-rc.2 line. Published to [GitHub](https://github.com/GentlemanHu/Tabby-MCP/releases/tag/v1.7.0) and npm (`tabby-mcp-server@1.7.0`).

- Added `submit_keyboard_interactive_response` for SSH keyboard-interactive authentication, including MFA/TOTP prompts ([PR #8](https://github.com/GentlemanHu/Tabby-MCP/pull/8), thanks [@plane636](https://github.com/plane636)). `send_input` writes to the terminal PTY and cannot reach Tabby's authentication panel. Pair Programming confirmation shows only the response count, never credential values.
- `get_session_list` now reports `sshConnected`, `keyboardInteractivePending`, and non-secret prompt metadata.
- Fixed [Issue #9](https://github.com/GentlemanHu/Tabby-MCP/issues/9): Pair Programming approval now covers `send_input`, keyboard-interactive responses, and sensitive SFTP operations; transfer cancellation now stops the underlying transfer.
- Fixed [Issue #7](https://github.com/GentlemanHu/Tabby-MCP/issues/7): replaced blocking browser dialogs with a non-blocking focus-restoring dialog and made command focus honor the Auto-focus setting.
- Fixed [Issue #5](https://github.com/GentlemanHu/Tabby-MCP/issues/5): loopback-only bind, startup retry, stale-instance detection, and authenticated same-install port handover.
- Fixed a startup crash on Tabby 1.0.235 where `ConfigService.store` was not yet available during Angular service construction.
- Fixed Legacy SSE JSON body handling for SDK 1.25.2, session cleanup, stale Streamable HTTP session handling, Origin validation, fish active environment probes, SFTP locator consistency, and STDIO reconnect/framing behavior.
- Pinned `@modelcontextprotocol/sdk` to 1.25.2, committed `package-lock.json`, and added typecheck/smoke/build quality gates.
- 36 MCP tools (35 normally visible; `get_session_environment` is optional and disabled by default).

See [CHANGELOG.md](CHANGELOG.md) for the complete version history.

---

## 🤝 Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

---

## 📄 License

MIT License - see [LICENSE](LICENSE)

---

<div align="center">

Made with ❤️ by AI and [GentlemanHu](https://github.com/GentlemanHu)

⭐ **Star this repo if you find it useful!**

</div>
