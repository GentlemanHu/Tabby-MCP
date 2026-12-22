# Changelog

All notable changes to Tabby-MCP will be documented in this file.

## [1.11.0] - 2026-12-22

Published to GitHub and npm. No setting was renamed or removed: existing configurations keep working without changes.

In short: decide which terminals AI clients may use, see at a glance which AI works in which tab, change how that looks, and rely on SFTP transfers that report success only when the file is there.

### 🎨 Changed
- Settings → MCP has a new page, **Appearance**. The options for AI activity (indicators, tab groups, the "recently used" marker, Dock badge) moved there from Execution; their values are kept.
- Without `sessionId`, `tabIndex`, `title` or `profileName`, terminal tools use the active terminal, as documented, instead of the first tab; SFTP tools prefer the active SSH terminal.

### ✨ Added
- **Choose which terminals AI clients may use** ([Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)):
  - Right-click a tab or a terminal → **AI (MCP)**: allow or block this terminal (every pane when used on the header of a split), or all terminals of its profile.
  - Settings → MCP → Approvals → **Terminal access**: *All terminals* (default, as before) or *Only terminals I allow*; in the second mode AI clients can also use the terminals they open. The page lists the open terminals and the rules.
  - Rules cover a profile, a profile group with its subgroups, or a pattern for names and hosts: text (`prod`), wildcards (`*.example.com`, `root@*`), a regular expression (`/^root@/i`) or a connection type (`ssh`). Patterns see the profile name, its groups, the name you gave the tab, `host`, `user@host` and `user@host:port`, and the page shows which profiles match. Titles set by programs are ignored, since a program could rename itself past a rule.
  - Order: the terminal's own setting, then a rule for that single profile, then the other rules (blocked beats allowed), then the mode. A "block" rule with an invalid expression blocks everything until it is corrected.
  - A terminal's own setting is kept when Tabby restores the tab after a restart, and when a tab is duplicated, split or reopened.
  - Terminals that are off limits are left out of `get_session_list` and `list_tabs` (which say how many are hidden). Terminal, tab and SFTP tools that target one return `accessDenied: true`; an exact `sessionId` or `tabIndex` never falls through to another terminal. `close_all_tabs` leaves them open and `next_tab` / `previous_tab` pass over them. Blocked profiles are left out of `list_profiles` and refused by `open_profile`; `quick_connect` refuses their hosts and hosts that match a blocking pattern.
  - Withdrawing access while an AI command runs ends the call at once without its output; the command itself keeps running. Blocked terminals show a small no-entry marker.
- **AI clients in the tab bar.** A tab opened by an AI client gets a ring and a number in that client's color (Claude, Codex and others differ, and so do several windows of one program); it pulses while a command runs, the number is outlined when AI works in a tab of yours and ringed red when the tab is blocked. New tabs of a client open next to its other ones under a title; click the title to fold the group, right-click it to close or share its tabs or to bring scattered ones together. Tabs you move stay where you put them. Titles get shorter when the tab bar is crowded. **Group tabs by AI client** is on by default. Your own tab colors, icons and names are not changed.
- **Settings → MCP → Appearance** decides how all of this looks, with a live sample: ring, fill, line or number only; your own name and color for every AI client; the pulse; the chip in the terminal (always, while a command runs, never); the frame. For more, Tabby's custom CSS can use the class `mcp-tab` and the variable `--mcp-client`.
- **New features are introduced once after an update**: a small card in the corner that does not take the focus, and three short steps for the tab style, terminal access and approvals. Existing configurations need no changes, and nothing is switched on or off by it. Settings → MCP → Release notes shows it again or turns it off.
- Approval prompts for commands and SFTP name the AI client and the tab, e.g. `Codex · database`.
- The chip in the terminal shows the client's name and color instead of just `AI`; the context menu shows who opened a terminal and what runs in it, with **Stop**.
- `open_profile` and `quick_connect` accept `tabTitle`, a short name for the tab. It does not count as a name given by you in access rules.
- **Several AI clients, told apart** ([Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)):
  - **Keep AI clients apart** (Settings → MCP → Approvals → Terminal access, off by default): an AI client cannot see or use terminals that another one opened; yours stay available to all of them as set above. Right-click a terminal → AI (MCP) → **Share with all AI clients** makes an exception.
  - Several windows of the same program are different clients and get numbers (`claude-code`, `claude-code #2`). When a program has quit, a new instance of it takes over its terminals. Clients using MCP 2026-07-28 have no session, so windows of the same program count as one there.
  - `get_session_list` reports `openedByYou`, and who opened a terminal is kept when Tabby restarts.
- **Ask before AI closes a tab** (Settings → MCP → Approvals). Tabby asks before closing an SSH tab (with "Warn when closing active connections"), a connected Telnet tab or a terminal with a running program. When an AI client closes a tab, this question now appears *unless that AI client opened the tab* (default; a tab another client opened still asks), *always* (`force` cannot skip it) or *never*.

### 🐛 Fixed
- Tabs opened, selected or closed by an AI client could take many seconds to show up, and `open_profile` waited as long for the terminal: tool calls run outside Angular, so Tabby redrew only when something else happened. It now redraws at once.
- `close_tab` reported success when the user declined or the tab was pinned, and hung until Tabby's question was answered. It now reports the outcome, and `awaitingUser: true` after 45 seconds without an answer.
- `close_all_tabs` closes tabs one by one; Tabby's own function for this is meant for closing the window.
- **SFTP transfers were reported as finished too early** when the server took more than half a second to answer:
  - `sftp_upload` returned success before the file was in place, even when the server then refused it. It now waits until the server has the complete file, and fails with the reason otherwise.
  - `sftp_download` of a file that was still growing, such as a log, could lose the beginning of the file.
  - `sftp_download` of an empty file reported success without creating it.
- `sftp_upload` and `sftp_download` report why a transfer failed (e.g. permission denied); on current Tabby versions the reason was replaced by `transfer.setStatus is not a function`.
- The status chip no longer covers the buttons of Tabby's SSH toolbar (Reconnect, SFTP, Ports); it moves below while the toolbar is shown.
- Execution rules: an invalid `/regex/` in the title / profile field is reported instead of silently never matching, and a template whose `{command}` lacks the quotes its escaping needs is pointed out.

### 📝 Docs
- New demo at the top of the README (English and Chinese), recorded in Tabby: build and tests, SSH and SFTP, several AI clients, access and approvals, tab styles, installation.
- Installation: a current screenshot of Tabby's plugin page, why an installed plugin no longer shows up in its search, and how to tell this package (`tabby-mcp-server` by `gentlemanhu`) from similarly named ones.

### 🧪 Tests
- `scripts/tab-access-test.js` runs the terminal, tab and SFTP tools against allowed and blocked terminals, and covers client identity, tab groups and closing.
- SFTP transfers are tested against slow, refusing and silent servers, growing and empty files, cancellation and a lost connection.

## [1.10.0] - 2026-12-17

Published to GitHub and npm. No setting was renamed or removed: existing configurations keep working without changes.

Protocol: the `/mcp` endpoint is dual-era. **MCP 2026-07-28** (stateless; protocol version and client info travel with every request, `server/discover`) is served by the official SDK v2 (`@modelcontextprotocol/server` 2.5.0 with `@modelcontextprotocol/node` 2.1.2); `initialize`-based clients (2024-11-05 – 2025-11-25) keep their sessions on `@modelcontextprotocol/sdk` 1.32.2. The SDK's `isLegacyRequest` decides per request, so 2026-only, 2025-only and dual-era clients all connect. Legacy SSE (`/sse`) is unchanged.

### 🎨 Changed
- **Settings → MCP redesigned.** One tab per topic instead of a single long page: **Overview** (server state, start/stop, endpoints with copy buttons, client configuration, connection and transfer monitors), **Connection** (port, listen address, allowed hostnames, start on launch, API keys with creation date and last use), **Approvals**, **Execution** (background execution, terminal focus, restored tabs, timeout abort, rules per tab, environment detection, stream capture), **SFTP**, **Advanced** (session tracking, timing, logging) and **Release notes**. Rows use Tabby's own layout and switches. Options that depend on another one stay visible and are dimmed while it is off. Warnings appear only in risky states. The last opened tab is remembered.
- **Switch to the terminal that runs a command** moved from Pair Programming to Execution: it applies whether or not approvals are on, and only while background execution is off.
- **Listen address** offers `127.0.0.1`, `0.0.0.0` or a specific address.
- zod 3 → 4 (bundled; SDK v2 needs zod ≥ 4.2 to keep parameter descriptions).
- `@modelcontextprotocol/sdk` 1.25.2 → 1.32.2. The SDK still allows one transport per server instance (it now throws on a second `connect()`), so every MCP session keeps its own server. SDK issue #1459, which the per-session servers originally worked around, is fixed upstream.

### ✨ Added
- **Several AI clients can share Tabby safely** ([Issue #22](https://github.com/GentlemanHu/Tabby-MCP/issues/22)):
  - One command at a time per terminal. A second `exec_command` in a terminal that is running one (from the same or another client) waits for it instead of interleaving keystrokes and output; if it cannot start within its timeout it returns `busy: true` with `heldBy` (client, tool, running time). `send_input` from another client waits up to 15 s; `abort_command` never waits.
  - While an AI command runs, the terminal gets a frame, a status chip (client name, tool, elapsed time, **Stop**) and the tab progress bar. Afterwards a quiet marker shows which client used the terminal (30 s by default), and terminals opened by an AI client keep a small `AI` tag. Client names come from the MCP `initialize` request (e.g. Claude Code, Codex).
  - `get_session_list` reports `aiActivity` (busy, last used by, opened by) so clients can pick a free terminal.
  - Optional: ignore your own typing and pastes in a terminal while an AI command runs there (**Let me type** on the chip unlocks it at once). Off by default.
  - The number of busy terminals on the Dock icon (macOS) or launcher icon (Linux, where supported).
  - All of it in Settings → MCP → Execution → AI activity; the overview lists the terminals AI clients are using.
- **Check for updates** and **Switch version** in Settings → MCP → Release notes: install any version published on npm (for example to go back to an earlier one) through Tabby's plugin installer.
- Release notes are shown in Chinese when Tabby runs in Chinese (from `README_CN.md`; English for versions without Chinese notes).
- The overview's activity list switches to a terminal when clicked.
- README: setup for Claude Code, Codex CLI, Cursor/Windsurf/Cline, VS Code and Gemini CLI. The STDIO bridge accepts an API key (`--api-key` or `TABBY_MCP_API_KEY`).
- **Release notes** in settings: the notes of the installed version and earlier versions, and, when an update is available, everything between the installed and the new version, read from the release's `CHANGELOG.md` on GitHub. Links open in the system browser.
- **Allowed hostnames** ([PR #21](https://github.com/GentlemanHu/Tabby-MCP/pull/21), thanks [@Ox0400](https://github.com/Ox0400)): extra DNS names accepted in `Host` and `Origin` headers, for example behind a reverse proxy (Settings → MCP → Connection, empty by default). Loopback and IP literals are accepted as before. Settings warn when names are listed and no API key is required.

### 🐛 Fixed
- **Client sessions piled up** (hundreds of "connections" after a few days): many clients exit without closing their MCP session (the SDK client's `close()` sends no DELETE; killed processes, restarts and sleep never do), so each one stayed in memory with its own server. Sessions with no open stream and no request for 10 minutes are now released (Settings → MCP → Advanced, 0 = never). A client that comes back with the same session id, including after Tabby restarts, gets its session resumed transparently instead of a "Session not found" error that some clients only recover from by restarting.
- **JSON-RPC ids above 2^53** ([PR #21](https://github.com/GentlemanHu/Tabby-MCP/pull/21), thanks [@Ox0400](https://github.com/Ox0400)): clients that use nanosecond timestamps as ids get the exact id back instead of a validation error. Such ids are also understood in `notifications/cancelled` and as progress tokens, so cancelling those requests reaches the tool. Responses with a restored id are no longer cut short by a stale `Content-Length`.

### 🧪 Tests
- `scripts/transport-test.js` runs the real MCP service over Streamable HTTP and legacy SSE: concurrent sessions, client cancellation, ids above 2^53, the Host allow-list and API keys.
- The transport test also connects SDK v2 clients pinned to 2026-07-28, in auto mode and pinned to the 2025 era, and checks cancellation, exact ids above 2^53, `server/discover`, API keys and Host checks on the 2026-07-28 path.
- `scripts/activity-test.js` covers waiting for a busy terminal, cancellation, the input lock and Stop; the transport test covers releasing idle sessions, resuming them and an SDK client surviving a server restart.
- `scripts/changelog-test.js` checks that every release has a changelog entry and that release notes render safely.
- The smoke test fails if a setting that existed before the redesign can no longer be edited.

## [1.9.0] - 2026-12-09

Stable release of the 1.9.0-rc.1 / rc.2 line ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)). Published to GitHub and npm.

Checked in a running Tabby 1.0.238 on macOS: timeout leave/abort, MCP client cancellation, restored tabs (`terminalReady`, `terminalNotReady`), Start restored tabs in the background, and `quick_connect` for telnet and serial. Windows shells and RouterOS were tested by the Issue #18 reporter on rc.1.

### ✨ Added
- **Interrupt on timeout and client cancellation** ([PR #19](https://github.com/GentlemanHu/Tabby-MCP/pull/19), thanks [@MyLovePoppet](https://github.com/MyLovePoppet)): every `exec_command` timeout reports `timedOut`. With `onTimeout: "abort"` or the new **Abort on exec timeout** setting (Settings → MCP → Command execution), Ctrl+C is sent in shell-like modes (bash/zsh/sh/fish, PowerShell, cmd, templates, OSC 133) and the result reports `abortedOnTimeout`; raw mode is never interrupted. MCP client cancellation (`notifications/cancelled`) stops the wait at once and follows the same choice. `abort_command` reports failure when Ctrl+C cannot be sent.

### 🎨 Changed
- **Abort on exec timeout is off by default.** PR #19 proposed on by default; a command that outlives a short timeout (package install, build) keeps running unless the call or the setting asks for Ctrl+C.

## [1.9.0-rc.2] - 2026-12-01

> ⚠️ **Prerelease.** Published to GitHub only, not to npm. User testing of rc.1 ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)): CMD and PowerShell 5.1 over Tabby SSH profiles and RouterOS 7.25.1 work; the fixes below address the problems found.

### 🐛 Fixed
- **PowerShell detected as cmd.exe when SSH was started from a local shell** ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)): `PS ` is recognized after other text on the row, as long as a location follows (`C:\`, `HKLM:\`, `\\server`, `/`, `~`, `Provider::`), so `C:\Program Files\PS tools>` stays cmd. When the cmd.exe wrapper is rejected by the PowerShell parser (`ParserError` / `AmpersandNotAllowed`), nothing has run, so the command is re-sent once as PowerShell (`retried: true`) and the prompt is remembered. If PowerShell rejects it too, the prompt falls back to raw mode. Auto-detected results include `promptLine`.
- **Restored tabs returned empty buffers and timed out** ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)): Tabby starts a restored tab, including its SSH connection, only when it is first shown. `get_session_list` reports `terminalReady`; `get_terminal_buffer` returns `terminalNotReady` instead of empty content and never starts a session; `exec_command` waits for the tab it switched to, and otherwise returns `terminalNotReady` with a hint. `send_input` no longer drops input into an unstarted tab.
- **`quick_connect` on current Tabby**: providers are found by `supportsQuickConnect` (older Tabby) or by implementing `quickConnect()` (current Tabby, which dropped the flag on serial and SSH). Serial quick connect is checked against the Tabby source only; no serial device was available.

### ✨ Added
- **Start restored tabs in the background** (Settings → MCP → Background Execution, off by default): `exec_command` and `send_input` start an unstarted restored tab where it is, without showing it, then wait for the session to open and the prompt to settle. Keyboard focus is returned to where it was. If that does not start the tab, it is shown briefly and the previous tab is selected again. SSH authentication prompts are reported for `submit_keyboard_interactive_response`.

## [1.9.0-rc.1] - 2026-11-25

> ⚠️ **Prerelease.** Published to GitHub only, not to npm. PowerShell, cmd.exe, OSC 133 and RouterOS paths are covered by unit tests but not yet verified on real Windows or RouterOS systems.

### ✨ Added
- **Windows shells and non-shell CLIs in `exec_command`** ([Issue #18](https://github.com/GentlemanHu/Tabby-MCP/issues/18)). Execution is layered so new environments do not need code changes:
  - Built-in drivers: bash/zsh/sh/fish (unchanged), PowerShell (`Invoke-Expression` keeps parse errors inside the line; multi-line input is base64-encoded; all PowerShell single-quote forms are escaped), cmd.exe (`(call )` resets and `call echo %^errorlevel%` reads `ERRORLEVEL` after the command).
  - `osc133`: shells that emit OSC 133/633 command-finished marks report output and exit code without a wrapper.
  - `raw`: the command is sent as typed and the call returns when the prompt comes back after a quiet period (RouterOS, switches, REPLs). `exitCode` is `null`; pagers such as `--More--` return `pagerDetected`.
  - `template`: user-defined wrapper lines with `{start}`, `{end}`, `{command}` placeholders.
- New optional `exec_command` parameters `shell`, `promptPattern`, `idleMs`, `lineEnding`; results include `mode` and `modeReason`.
- **Settings → MCP → Command execution**: rules per tab title / profile (substring, `/regex/` or `*`) selecting the mode, template, escaping, Enter key, prompt regex and idle time.

### 🐛 Fixed
- Auto detection recognizes `PS …>`, `C:\…>` (including `user@HOST C:\…>` from Windows OpenSSH) and RouterOS prompts, local PowerShell/cmd profiles, and Windows/RouterOS banners. POSIX prompts keep the existing drivers.
- A shell that never prints the wrapper's start marker while its prompt returns is reported as `wrapperRejected` after a quiet period instead of a timeout; later commands at that prompt use raw mode.
- Negative exit codes are parsed.
- `get_session_environment` reports `powershell`, `cmd` and `routeros`; active mode no longer sends POSIX probes into those sessions.
- The settings update check offers a stable release to installs of the same version's prerelease.

## [1.8.0] - 2026-11-20

Published to GitHub and npm.

> ⚠️ **Upgrade note:** a server listening on `0.0.0.0` or another non-loopback address now rejects MCP requests without a valid API key. After upgrading, create a key under **Settings → MCP → API key authentication** and add `Authorization: Bearer <key>` to the client config. `127.0.0.1` keeps working without a key unless you turn authentication on.

### ✨ Added
- **API key authentication for MCP HTTP transports** ([PR #16](https://github.com/GentlemanHu/Tabby-MCP/pull/16), [Issue #15](https://github.com/GentlemanHu/Tabby-MCP/issues/15), thanks [@wanxi50](https://github.com/wanxi50)): multiple keys, one-time key display, SHA-256 hashes only in the config, revocation, `Authorization: Bearer <key>`. Optional on `127.0.0.1`, mandatory for `0.0.0.0` and other non-loopback binds. `/health` and the token-protected handover endpoint stay open. The connection info and copied client config use a reachable LAN IPv4 address when listening on `0.0.0.0`.
- **Optional confirmation sound** ([PR #17](https://github.com/GentlemanHu/Tabby-MCP/pull/17), thanks [@bytepoem](https://github.com/bytepoem)): plays the system alert once per desktop confirmation prompt. Settings → MCP → Pair Programming Mode, off by default.

### 🐛 Fixed
- **Confirmation prompts no longer close on backdrop clicks or Escape** ([PR #17](https://github.com/GentlemanHu/Tabby-MCP/pull/17)). Approve, Reject, or the two-minute timeout resolve the prompt. Terminal focus is restored before the next queued prompt opens.
- Previous-instance probing and port handover reach a specific bind address (for example `192.168.1.5`) instead of only `127.0.0.1`.
- Authentication stays required while the running server is still bound to a non-loopback address, even if the setting was switched back to `127.0.0.1` without restarting.

## [1.7.3] - 2026-11-05

Stable release. Verified in real-world bastion environments ([Issue #14](https://github.com/GentlemanHu/Tabby-MCP/issues/14)). Published to GitHub and npm.

### 🐛 Fixed
- **SFTP idle session auto-recovery** ([Issue #14](https://github.com/GentlemanHu/Tabby-MCP/issues/14)): Invalidate both MCP cache and Tabby's internal `sshSession.sftp` wrapper when an SFTP channel drops or fails health checks. When long-idle bastions return `SSH_FX_FAILURE` (General failure), all SFTP operations now automatically self-heal by opening a fresh channel and retrying once. If auto-recovery fails, actionable guidance is returned.
- **SSH disconnected session handling ("Press any key to reconnect")**: When an SSH session closes, `send_input` now triggers Tabby's native `reconnect()`, honoring the "Press any key to reconnect" prompt. `exec_command` attempts automatic reconnection before executing.

### ✨ Added
- **`reconnect_session` tool**: Explicitly reconnect disconnected or closed terminal sessions (especially SSH tabs offering reconnect). Total MCP tools increased to 37.
- **Session state reporting in `get_session_list`**: Sessions now report `isSessionClosed`, `reconnectOffered`, and `canReconnect`.

## [1.7.2] - 2026-10-10

### ✨ Added
- **Configurable listen address**: Settings → MCP → Listen address. Default stays `127.0.0.1`. `0.0.0.0` or a specific IPv4 address is opt-in for WSL and other interfaces. DNS hostnames are still rejected, so a wider bind does not reopen DNS rebinding. Changing the port or address offers a server restart.
- **In-settings update**: on open, the tab checks npm for a newer `tabby-mcp-server` and installs it through `PlatformService.installPlugin`, the same call Tabby's plugin manager uses, then asks Tabby to restart.

### 🎨 Changed
- Settings header actions use GitHub, npm, issues, and mail icons instead of emoji.

### 🐛 Fixed
- **View Logs**: the button now shows the log in the settings page and opens Tabby's developer tools on macOS, Windows, and Linux. The web build shows the in-page log only.

## [1.7.1] - 2026-09-15

Published to GitHub and npm.

### 🐛 Fixed
- **Missed approvals while Tabby is in the background** ([Issue #10](https://github.com/GentlemanHu/Tabby-MCP/issues/10), [Issue #11](https://github.com/GentlemanHu/Tabby-MCP/issues/11)): replacing native `confirm()` in 1.7.0 kept the keyboard/IME fix but dropped OS attention. Pending approvals now bounce the macOS Dock until Tabby is focused (without stealing focus), and on Windows/Linux flash the taskbar and bring the window forward. Attention is cleared when the user focuses Tabby, approves, rejects, or the dialog times out.

## [1.7.0] - 2026-09-09

Stable release of the 1.6.3-rc.1 / 1.6.3-rc.2 line. Published to GitHub and npm.

Keyboard-interactive authentication was exercised end to end in a real Tabby session (MFA through to the Jumpserver asset menu, Tabby 1.0.229 and 1.0.235 on macOS). The rest of this release is covered by typecheck, smoke regression checks, and a production build.

### ✨ Added
- **SSH keyboard-interactive authentication** ([#8](https://github.com/GentlemanHu/Tabby-MCP/pull/8), thanks [@plane636](https://github.com/plane636)): `submit_keyboard_interactive_response` answers MFA/TOTP and password prompts rendered by Tabby's authentication panel. `send_input` writes to the terminal PTY and cannot reach that panel. Prompt metadata supports both current string prompts and object-shaped prompts from older Tabby releases.
- **Authentication state in `get_session_list`**: sessions now report `sshConnected`, `keyboardInteractivePending`, and non-secret prompt metadata so a client can tell that a session is waiting on MFA.

### 🔒 Security
- **Pair Programming approval coverage** ([Issue #9](https://github.com/GentlemanHu/Tabby-MCP/issues/9)): `send_input` follows command-confirmation settings after escape decoding; sensitive SFTP operations are independently controlled by the SFTP confirmation setting; keyboard-interactive responses follow command confirmation. Credential values are never shown in confirmation details or logs.
- **Complete approval payloads**: confirmation dialogs show the complete decoded terminal input or SFTP write content rather than a truncated preview.
- **Loopback hardening**: the service binds only to `127.0.0.1`; Host and Origin validation reject non-loopback and wrong-port requests across MCP endpoints.
- **Direct tool API disabled by default**: the compatibility-only `/api/tool/:name` endpoint requires explicit configuration.

### 🐛 Fixed
- **Issue #5 — restart after an unclean shutdown**: single-flight, cancellable startup with retry/backoff, stale-instance detection, and authenticated same-install port handover.
- **Issue #7 — terminal focus and IME disruption**: blocking `confirm()`/`alert()` replaced with a queued non-blocking dialog that restores the previously focused element; `exec_command` honors Auto-focus Terminal.
- **Tabby 1.0.235 startup compatibility** ([#8](https://github.com/GentlemanHu/Tabby-MCP/pull/8)): tolerate `ConfigService.store` being unavailable during early Angular service construction instead of forcing Tabby into third-party-plugin safe mode.
- **Streamable HTTP conformance**: GET and DELETE are delegated to the MCP SDK so session, protocol, Accept-header, standalone SSE, and one-stream validation apply consistently.
- **Legacy SSE compatibility**: pass the Express-parsed JSON body to SDK message handling; clear per-session servers on every transport close path.
- **SFTP cancellation**: cancellation persists through session setup, cancels only the transfer stream instead of the shared SFTP session, and preserves `cancelled` state.
- **SFTP session targeting**: `profileName` matching is consistent with terminal tools.
- **Environment probing**: fish active-probe control-flow syntax is closed exactly once.
- **Logging**: error-level entries are retained even when ordinary logging is disabled.

### 🧰 Changed
- Pinned `@modelcontextprotocol/sdk` to `1.25.2` and committed `package-lock.json` for reproducible installs.
- Added `typecheck`, smoke-test, and `check` quality gates.
- Included the STDIO bridge in published npm files and GitHub release archives.
- 36 MCP tools (35 normally visible; `get_session_environment` remains optional and disabled by default).
- Updated English and Simplified Chinese documentation, translations, and contribution workflow.

## [1.6.3-rc.2] - 2026-07-29

> ⚠️ **Prerelease.** Published to GitHub only, not to npm.
>
> **Exercised in a real Tabby session:** keyboard-interactive authentication end to end — MFA submission through to the Jumpserver asset menu, on Tabby 1.0.229 and 1.0.235 for macOS.
>
> **Not yet exercised in a real Tabby session:** dialog focus restoration, live SFTP transfer cancellation, and multi-instance port handover, all carried over from rc.1. These still need hands-on testing before a stable 1.6.3.

### ✨ Added
- **SSH keyboard-interactive authentication** ([#8](https://github.com/GentlemanHu/Tabby-MCP/pull/8), thanks [@plane636](https://github.com/plane636)): added `submit_keyboard_interactive_response` for MFA/TOTP and password prompts rendered by Tabby's authentication panel rather than the terminal PTY. `send_input` writes to the terminal PTY and cannot reach that panel. Prompt metadata supports both current string prompts and object-shaped prompts from older Tabby releases.
- **Authentication state in `get_session_list`**: sessions now report `sshConnected`, `keyboardInteractivePending`, and non-secret prompt metadata so a client can tell that a session is waiting on MFA.

### 🔒 Security
- **Authentication response approval**: keyboard-interactive responses follow Pair Programming confirmation, while credential values remain excluded from confirmation details and logs.

### 🐛 Fixed
- **Tabby 1.0.235 startup compatibility** ([#8](https://github.com/GentlemanHu/Tabby-MCP/pull/8)): tolerate `ConfigService.store` being unavailable during early Angular service construction instead of forcing Tabby into third-party-plugin safe mode.

## [1.6.3-rc.1] - 2026-07-27

> ⚠️ **Prerelease.** Published to GitHub only, not to npm. Verified by typecheck, smoke regression checks, and a production build; **not verified by a manual run inside a real Tabby/Electron session**. Dialog focus restoration, live SFTP transfer cancellation, and multi-instance port handover still need hands-on testing before a stable 1.6.3.

### 🔒 Security
- **Pair Programming approval coverage** (Issue #9): `send_input` now always follows command-confirmation settings after escape decoding; sensitive SFTP operations are independently controlled by the SFTP confirmation setting.
- **Complete approval payloads**: confirmation dialogs show the complete decoded terminal input or SFTP write content rather than a truncated preview.
- **Loopback hardening**: the service binds and publishes only `127.0.0.1`; Host and Origin validation now reject non-loopback and wrong-port requests across MCP endpoints.
- **Direct tool API disabled by default**: the compatibility-only `/api/tool/:name` endpoint requires explicit configuration.

### 🐛 Fixed
- **Issue #5 — restart after an unclean shutdown**: added single-flight server startup, stop-aware startup cancellation, retry/backoff, stale-instance detection, and authenticated same-install port handover.
- **Issue #7 — terminal focus and IME disruption**: replaced blocking browser dialogs with queued non-blocking dialogs that restore the previous focus after resolving.
- **Streamable HTTP conformance**: delegated GET and DELETE handling to the MCP SDK so session, protocol, Accept-header, standalone SSE, and one-stream validation are enforced consistently.
- **Legacy SSE compatibility**: pass the JSON body already consumed by Express to SDK message handling; clear per-session servers for all transport close paths.
- **SFTP cancellation**: cancellation persists through session setup, cancels only the transfer stream instead of the shared SFTP session, preserves `cancelled` state, and stops stale progress updates.
- **SFTP session targeting**: added `profileName` matching consistent with terminal tools.
- **Environment probing**: corrected the fish active-probe control-flow syntax.
- **Logging**: error-level entries are retained even when ordinary logging is disabled.

### 🧰 Changed
- Pinned `@modelcontextprotocol/sdk` to `1.25.2` and committed `package-lock.json` for reproducible installs.
- Added `typecheck`, smoke-test, and full-check quality gates.
- Included the STDIO bridge in published package files.
- Updated English and Simplified Chinese documentation, translations, contribution workflow, and project file guide.

## [1.6.2] - 2026-06-06

### ✨ Added
- **`get_session_environment` tool**: Added robust environment detection tool to intelligently probe if a session is currently running a shell, python, mysql, sqlite, etc. 
  - Dual modes included: `heuristic` (passive ANSI-cleaned buffer scan) and `active` (low-risk active probing).
  - Defaults to **disabled** and is fully configurable via Tabby Settings. When disabled, the tool is strictly omitted from registration to prevent AI hallucination.
- **Environment Detection Config UI**: Full settings tab integration with i18n support (zh-CN, en-US) and risk warnings.

### 🔧 Fixed
- **NPM Publish Workflow**: Stabilized GitHub Action publish workflow using pure Node 24 and NPM token mode, bypassing persistent OIDC trusted publisher 404 blockages.
- **Config-Ready Lifecycle Crash**: Fixed a critical crash on boot (`TypeError: Cannot read properties of undefined (reading 'mcp')`) caused by eager configuration evaluation during early tool registration.

## [1.6.1] - 2026-06-06

### 🔧 Fixed
- **`quick_connect` false success / wrong protocol selection** (refs #3, #5, #6)
  - `quick_connect` now reuses the same tab/session/ready response chain as `open_profile`
  - Fixed top-level `tabId` / `tabIndex` reporting for tabs wrapped by `SplitTabComponent`
  - `protocol="auto"` now prefers SSH for `user@host` targets instead of depending on provider registration order
  - Added explicit protocol selection support for `ssh`, `telnet`, `socket`, and `serial`
  - Removed stale SSH-only validation that incorrectly rejected non-SSH URI forms
- **Plugin shutdown cleanup** (refs #5)
  - Added best-effort MCP server stop during plugin/window unload to reduce restart-time port conflicts

## [1.3.0] - 2026-02-04

### 🔧 Fixed
- **Session disconnect detection**: Fixed false positive disconnection errors caused by incorrect type checking
  - `tab.destroyed` is a `Subject<void>` (RxJS Observable), NOT a boolean
  - Now correctly detecting disconnection via `session.open === false` only
  - Affects `exec_command`, `send_input`, and stream capture modes

### 🗑️ Removed
- **SFTP Advanced Tuning**: Removed non-functional "Chunk Size" and "Concurrency" settings
  - These settings had no effect with Tabby's `russh`-based SFTP implementation
  - Cleaned up UI, type definitions, and translations (zh-CN, en-US)
- **fastPut/fastGet detection code**: Removed obsolete detection logic for non-existent methods
  - Tabby's SFTP uses `russh` which doesn't support these optimizations

### ✏️ Changed
- **SFTP size descriptions**: Corrected default values in translations
  - Changed from "default: 10 MB" to "default: 10 GB" to match actual configuration
- **SFTP cancellation**: Added `cancelCallback` binding for proper transfer cancellation

### 🌐 i18n
- Updated both `zh-CN.json` and `en-US.json` with correct SFTP descriptions
- Removed 6 obsolete translation entries for Advanced Tuning section

---

## [1.2.0] - 2026-01-22

### Added
- i18n support (Chinese and English)
- `open_profile` now returns `sessionId` directly
- Enhanced SSH connection readiness detection

### Fixed
- SFTP upload/download schema validation
- MCP tool parameter passing issues

---

## [1.1.5] - 2026-01-20

### Added
- Comprehensive logging for all MCP operations
- SFTP file transfer tools (upload, download, list, read, write, etc.)

### Fixed
- Command output truncation issues
- Session tracking improvements

---

## [1.1.0] - Initial SFTP Release

### Added
- SFTP tool category (13 tools)
- Stable session IDs (UUID-based)
- Stream capture mode for long outputs
