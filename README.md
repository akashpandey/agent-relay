# agent-relay

[![npm version](https://img.shields.io/npm/v/%40akashpandey%2Fagent-relay?color=cb3837&logo=npm)](https://www.npmjs.com/package/@akashpandey/agent-relay)
[![npm downloads](https://img.shields.io/npm/dm/%40akashpandey%2Fagent-relay?color=blue)](https://www.npmjs.com/package/@akashpandey/agent-relay)
[![CI](https://github.com/akashpandey/agent-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/akashpandey/agent-relay/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/akashpandey/agent-relay/blob/main/LICENSE)
[![skills.sh](https://img.shields.io/badge/skills.sh-akashpandey%2Fagent--relay-black?logo=vercel)](https://skills.sh/akashpandey/agent-relay)

> **Let Claude Code, Codex, OpenCode, and Antigravity delegate tasks, review each other's diffs, and hand off sessions on rate limits — locally, from a single tab.**

![agent-relay demo](https://raw.githubusercontent.com/akashpandey/agent-relay/main/docs/assets/demo.gif)

---

## Quickstart (30 seconds)

```bash
npm install -g @akashpandey/agent-relay
relay install
```

`relay install` auto-detects whichever provider CLIs you already have installed and logged in (even just one), links the agent skill, registers the local MCP server, and starts the dashboard at **`http://localhost:4242`**.

Then stay in the AI chat you're already using and prompt naturally:

- **Second-opinion code review:** *"Use agent-relay to have Codex review `src/auth.ts` for security bugs and run the test suite."*
- **Rate-limit / token handoff:** *"Claude is near its limit — hand this workspace off to OpenCode to finish the migration."*
- **Parallel delegation:** *"Spin up Codex on the backend tests and OpenCode on the frontend refactor, and summarize both verified results."*

---

## Why agent-relay?

| Today | With agent-relay |
|---|---|
| Juggling 3 terminal tabs for Claude Code, Codex, and OpenCode. | **One tab.** Your primary assistant delegates via MCP and reports back. |
| Copy-pasting diffs, logs, and file paths between CLIs. | **Structured handoffs** with workspace context and verified pass/fail results. |
| Guessing whether a subagent actually finished or just exited `0`. | **Strict acceptance contracts** — `done` requires structured verification, not just exit code `0`. |
| Losing momentum when a provider hits rate limits or context caps. | **Cross-harness failover** via `relay takeover` and model fallback chains. |
| Cloud dashboards and third-party telemetry. | **100% local.** SQLite + local HTTP dashboard on your machine. Zero telemetry. |

![Subagents Monitor dashboard](https://raw.githubusercontent.com/akashpandey/agent-relay/main/docs/assets/dashboard.gif)

---

## What's included

- **MCP Server (`agent-relay-mcp`) + Skill (`SKILL.md`):** Lets Claude Code, Codex, OpenCode, and Antigravity launch, monitor, wait on, cancel, and resume each other natively.
- **Unified CLI (`relay`):** Run any provider directly (`relay codex "..."`, `relay claude "..."`, `relay opencode "..."`, `relay antigravity "..."`) or hand off mid-task (`relay takeover . codex`).
- **Live Local Dashboard (`http://127.0.0.1:4242`):** Real-time log streaming, tool-call breakdown, diffs, session history, and one-click stop/resume backed by local SQLite. The dashboard binds to loopback by default. To deliberately use another interface, set `HOST` for `agent-dashboard` or change the host IP in the Compose port mapping (for example, to your Tailscale IP).
- **Optional claude-mem ingestion:** Off by default. Set `AGENT_RELAY_CLAUDE_MEM=1` in the wrapper or MCP server environment to send prompts, workspace paths and names, tool inputs and results, and run outputs to the local claude-mem worker at `http://127.0.0.1:37777` (override with `CLAUDE_MEM_WORKER_URL`).
- **Reliable Process & Watchdog Management:** Non-interactive execution, completion watchdog that only trusts genuine provider events (never tool output), and orphan/systemd cleanup.
- **Dynamic Model Aliases & Routing:** Use stable aliases (`latest`, `glm`, `sol`, `flash`) and repo/global routing rules instead of hardcoding model IDs.

---

## Supported CLIs

Install and log in to **at least one** of the following (**Linux, macOS, or WSL2**, Node.js `>= 22.5.0`, 24+ recommended):

| Provider | CLI | Wrapper | Best for |
|---|---|---|---|
| **Claude Code** | `claude` | `claude-agent` | Deep multi-file edits, architecture, nuanced reviews |
| **Codex CLI** | `codex` | `codex-agent` | Tight scoped patches, debugging, verification |
| **OpenCode** | `opencode` | `opencode-agent` | Multi-provider models (`openai`, `glm`, `qwen`, `deepseek`) & fallback chains |
| **Antigravity** | `agy` | `antigravity-agent` | Gemini Flash/Pro workflows & rapid exploration |

**Hermes Agent** can also drive delegation: it is an MCP client only (never a delegation target), and `relay install` registers it automatically when `hermes` is installed. See [Hermes Agent](https://github.com/akashpandey/agent-relay/blob/main/docs/HERMES.md).

> **Package name note:** Install via `@akashpandey/agent-relay` (the unscoped `agent-relay` package on npm is a separate project).

---

## Documentation

- [**Getting Started Guide**](https://github.com/akashpandey/agent-relay/blob/main/docs/GETTING_STARTED.md) — Step-by-step setup, first verified task, dashboard controls, and updates.
- [**Full CLI, MCP & Wrapper Reference**](https://github.com/akashpandey/agent-relay/blob/main/docs/REFERENCE.md) — All CLI flags, MCP tools, `relay takeover`, session reuse, task routing, model aliases, and per-provider wrappers.
- [**Harness Plugins**](https://github.com/akashpandey/agent-relay/blob/main/docs/PLUGINS.md) — Native plugin bundles for Claude Code, Codex, and OpenCode.
- [**Hermes Agent**](https://github.com/akashpandey/agent-relay/blob/main/docs/HERMES.md) — Delegate from Hermes Agent through the MCP server.
- [**Architecture**](https://github.com/akashpandey/agent-relay/blob/main/docs/ARCHITECTURE.md) — How skills, MCP, wrappers, and the local dashboard fit together.
- [**Release Guide**](https://github.com/akashpandey/agent-relay/blob/main/docs/RELEASES.md) — Automated tag-based releases and npm publishing.

---

## License

[MIT](https://github.com/akashpandey/agent-relay/blob/main/LICENSE)
