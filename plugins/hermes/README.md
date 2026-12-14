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

The MCP server runs as `npx -y -p @akashpandey/agent-relay@<pinned version> agent-relay-mcp`.

For the dashboard, the `relay` CLI, and shared run history, also install the
host package (`npm install -g @akashpandey/agent-relay && relay install`).
`relay install` registers its own `agent-relay` entry in `config.yaml`, which
takes precedence over this package's server (same name), so both use one
log directory and database.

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
  commands under their own permission settings, outside Hermes' command
  approvals. This package marks the server `trust: untrusted`, so Hermes asks
  you before every agent-relay tool call; use trusted repositories or git
  worktrees.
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
- **Network.** `npx` downloads the pinned npm package on first use. The
  delegated provider CLIs talk to their own vendors. agent-relay itself sends no
  telemetry, and the MCP server never updates itself.

## Links

- Source and full documentation: <https://github.com/akashpandey/agent-relay>
- Hermes guide: <https://github.com/akashpandey/agent-relay/blob/main/docs/HERMES.md>
- License: MIT
