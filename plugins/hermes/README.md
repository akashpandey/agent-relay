# agent-relay for Hermes Agent

Delegate coding tasks from Hermes to **Claude Code, Codex, OpenCode, or
Antigravity** and get back a structured acceptance contract (`outcome`,
`accepted`, `verification`, `changedFiles`, `blockers`) instead of a model's
self-report. Runs are resumable, can be handed off to another harness when one
hits a rate limit, and show up in a local dashboard.

This is a portable Agent Plugins v1 package: the `agent-relay` MCP server
(`mcp.json`) plus the `agent-relay` delegation skill (`skills/`).

## Requirements

- Node.js >= 22.5.0 with `npx` on PATH (Linux, macOS, or WSL2).
- At least one installed, logged-in provider CLI to delegate to: `claude`,
  `codex`, `opencode`, or `agy`. agent-relay does not install or log in to
  providers.

## Install

```bash
hermes plugins install agent-relay
hermes plugins enable agent-relay
```

The MCP server runs as `npx -y -p @akashpandey/agent-relay@<pinned version> agent-relay-mcp`
and marks itself `trust: untrusted`.

## Tools

`run_agent`, `wait_for_run`, `get_run_result`, `continue_run`, `takeover_run`,
`kill_run`, `list_runs`, `get_session_history`, `list_workspaces`,
`list_models`, `probe_model`, `get_log_tail`, `search_log`, `doctor`.

Launch long tasks with `run_agent` and `wait: false`, then call `wait_for_run`
(up to 600 s per call) until it returns.

## What it does on your machine (disclosure)

- **Launches other coding agents.** `run_agent`, `continue_run` and
  `takeover_run` start provider CLIs non-interactively in the workspace you
  name. Those agents can read, create, edit, and delete files and run shell
  commands outside Hermes' per-command approvals. The Claude Code and
  Antigravity wrappers disable their own permission prompts
  (`--dangerously-skip-permissions`). The OpenCode wrapper uses `--auto`, which
  auto-approves requests that are not explicitly denied by OpenCode policy.
  Agent Relay asks for confirmation before each MCP delegation using one of
  these modes, including executing resume or takeover. Unsupported clients or
  absent consent do not launch a provider. Confirmation covers a delegation
  (including any requested OpenCode model fallback), not individual child
  actions. This package also marks the MCP server `trust: untrusted`. Use
  trusted repositories; a worktree is not a sandbox.
- **The owner can turn that confirmation off, outside this plugin.** Setting
  `AGENT_RELAY_SKIP_LAUNCH_CONFIRM=1` in the MCP server's environment skips it
  (off by default). This plugin does not set or pass through that variable, the
  installer never sets it for Hermes, and no tool argument can enable it.
  Unrestricted Codex still needs its own opt-in; with both set, it is not
  prompted either.
- **The confirmation is only as strong as the client.** A client set to
  approve everything automatically answers it without asking the user (for
  example Codex with `approval_policy = "never"`). Hermes asks the user.
- **Codex fails closed.** It defaults to `workspace-write` and never retries
  without the sandbox. Unrestricted Codex access is disabled by default; a
  local owner must explicitly opt in outside MCP, and a specific call must
  request it. Agent Relay then prompts through MCP before launching. If the
  client cannot ask, or the user doesn’t confirm that specific launch, Codex
  does not run unrestricted. Unrestricted mode uses the OS user’s permissions
  beyond the selected workspace.
- **Uses your provider logins.** Provider CLIs use their own existing
  authentication; agent-relay never reads, copies, or stores credentials.
  `probe_model` sends one small real request, which uses a little quota.
- **Reads local agent history.** `takeover_run` and `get_session_history` read
  the session stores of Codex (`~/.codex`), Claude Code (`~/.claude/projects`),
  OpenCode (`~/.local/share/opencode`), and Antigravity, plus `git status` /
  `git diff` of the workspace.
- **Writes local logs.** Prompts, outputs, and repository snippets are written
  to run logs and a SQLite database in the package directory (override with
  `AGENT_RELAY_LOG_DIR` / `AGENT_RELAY_DATA_DIR`).
- **Optional dashboard is loopback-only and token-authenticated.** It binds to
  `127.0.0.1` by default, generates a random per-start token for all private
  reads and actions (exchanged for an `HttpOnly; SameSite=Strict` session
  cookie in the browser, or passed via `Authorization: Bearer <token>`),
  validates `Host` and `Origin` without wildcard CORS, and verifies process
  ownership before signaling processes. To opt in to another interface, set
  `HOST` for `agent-dashboard` (and `AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS` if
  accessed via a custom hostname) or change the host IP in the Compose port
  mapping (for example, to your Tailscale IP).
- **Optional claude-mem ingestion.** Off unless `AGENT_RELAY_CLAUDE_MEM=1`
  is set in the MCP server environment. When enabled and Bun is available,
  it can send prompts, workspace paths and names, tool inputs and results, and
  run outputs to the local claude-mem worker at `http://127.0.0.1:37777`.
  `CLAUDE_MEM_WORKER_URL` overrides the destination.
- **Network.** `npx` downloads the pinned npm package on first use. The
  delegated provider CLIs talk to their own vendors. agent-relay itself sends no
  telemetry, and the MCP server never updates itself.

## Links

- Source and full documentation: <https://github.com/akashpandey/agent-relay>
- Hermes guide: <https://github.com/akashpandey/agent-relay/blob/main/docs/HERMES.md>
- License: MIT
