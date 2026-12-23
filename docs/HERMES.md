# Use agent-relay from Hermes Agent

[Hermes Agent](https://hermes-agent.nousresearch.com/docs) can drive agent-relay
through its MCP server. Hermes then delegates coding tasks to Claude Code, Codex,
OpenCode, or Antigravity and gets back a structured, verified result. Hermes' own
`delegate_task` spawns Hermes subagents; agent-relay adds cross-harness
delegation, run tracking, resumable sessions, and rate-limit takeover.

Hermes is an MCP *client* harness only: it delegates through agent-relay, but
agent-relay never delegates to Hermes.

## Quickstart

Requirements: Linux, macOS, or WSL2; Node.js >= 22.5.0; the `hermes` CLI; and at
least one logged-in provider CLI (`claude`, `codex`, `opencode`, or `agy`) to
delegate to.

```bash
npm install -g @akashpandey/agent-relay
relay install            # or: relay install --tui (Hermes Agent appears in the harness list)
```

When `hermes` is installed, `relay install`:

- registers the MCP server with `hermes mcp add agent-relay --command ~/.local/bin/agent-relay-mcp`
  (skipped if `hermes mcp get agent-relay` already finds it), and
- links the skill to `$HERMES_HOME/skills/agent-relay` (default `~/.hermes`).

`relay uninstall` removes both (`relay uninstall --dry-run` previews).

### As a Hermes plugin

`plugins/hermes/` is a portable Agent Plugins v1 package (MCP server + skill)
that runs the server pinned to the release with
`npx -y -p @akashpandey/agent-relay@<version> agent-relay-mcp`. It marks the
server `trust: untrusted`, so Hermes asks before each agent-relay tool call.
Once it is listed in the Hermes plugin catalog:

```bash
hermes plugins install agent-relay
hermes plugins enable agent-relay
```

If you also ran `relay install`, its `config.yaml` entry (same server name)
replaces the package's command, so Hermes, the `relay` CLI, and the dashboard
share one run history; the package's `untrusted` setting still applies unless
that entry sets `trust: full`. The package skill appears as
`agent-relay:agent-relay`, next to the `agent-relay` skill linked by `relay install`.

### Manual registration

```bash
hermes mcp add agent-relay --command ~/.local/bin/agent-relay-mcp
```

or in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  agent-relay:
    command: /home/you/.local/bin/agent-relay-mcp   # bare `agent-relay-mcp` works if it is on Hermes' PATH
```

If the tools do not appear in an already-open chat, start a new Hermes session.

## Dashboard and optional claude-mem ingestion

The dashboard listens on `127.0.0.1` by default. To opt in to another
interface, set `HOST` for `agent-dashboard` or change the host IP in the
Compose port mapping (for example, to your Tailscale IP).

Automatic claude-mem ingestion is off by default. To enable it with Bun
installed, set `AGENT_RELAY_CLAUDE_MEM=1` in the MCP server environment. It can
send prompts, workspace paths and names, tool inputs and results, and run
outputs to the local worker at `http://127.0.0.1:37777`. Set
`CLAUDE_MEM_WORKER_URL` to choose a different destination.

## Delegation permissions

Codex uses `workspace-write` by default. If the sandbox cannot start, the run
fails without retrying unrestricted. Fix the host sandbox when possible. A
local owner who intentionally allows unrestricted Codex can set
`AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX=1` in their **local MCP server environment**
and restart the server. Do not set it in a shared configuration. Even with
that setting, the ordinary default is unchanged: a specific `run_agent` call
must explicitly request `sandbox: danger-full-access`. Agent Relay then asks
the user through the MCP client, before starting Codex. The prompt identifies
the workspace and explains that Codex receives your OS user’s permissions
beyond it. A rejection, cancellation, timeout, or client without MCP form
elicitation prevents launch. Consent is for one launch, even for `wait: false`;
resume and takeover don’t inherit it. The opt-in is not shipped enabled.

The Claude Code and Antigravity delegation wrappers disable their provider
permission prompts (`--dangerously-skip-permissions`). The OpenCode wrapper
uses `--auto`, which auto-approves requests that OpenCode policy has not
explicitly denied. Agent Relay asks before every MCP launch using these modes,
including executions of continue and takeover. The confirmation covers the
delegation, not each individual action. For OpenCode, that includes any
requested model fallback attempts. If the MCP client cannot display a form, or
the user declines or does not respond, no provider is launched. Standalone
CLI permission behavior is unchanged. A git worktree is not a sandbox.

The confirmation is answered by the MCP client. A client configured to
approve everything automatically answers it without asking you: Codex with
`approval_policy = "never"` accepts it immediately. Use an asking approval
policy in any harness you let launch these modes, or keep the Codex opt-in off
for that harness.

## First task

> *"Use agent-relay to have Claude (haiku, low effort) read `calc.py` in
> `~/scratch/relay-demo` and describe any bug. Do not modify files."*

Hermes calls `run_agent` and receives an acceptance contract like this (real
output, trimmed):

```json
{
  "outcome": "done",
  "exitCode": 0,
  "changedFiles": [],
  "summary": "Read calc.py without modifying it. Found one bug: add() returns a - b instead of a + b.",
  "sessionId": "10b84336-…",
  "continuation": { "relayCommands": { "codex": "… relay takeover codex" } }
}
```

## Tools Hermes gets

| Tool | Use |
|---|---|
| `run_agent` | Delegate a task (provider, model, effort, workspace, `wait`) |
| `wait_for_run` / `get_run_result` | Block on / fetch the structured result |
| `continue_run` | Follow up in the same provider session |
| `takeover_run` | Hand the workspace to another harness (rate limits, second opinion) |
| `kill_run` | Stop a run and its process tree |
| `list_runs`, `get_session_history`, `list_workspaces` | Inspect history |
| `list_models`, `probe_model` | Pick a model / check quota before delegating |
| `get_log_tail`, `search_log`, `doctor` | Diagnostics |

## Tips for Hermes

- **Long runs:** pass `"wait": false`, then call `wait_for_run` in chunks
  (`timeoutMs` up to 600000 per call) so runs outlive Hermes' tool timeouts.
- **Read-only intent:** say "do not modify files" in the prompt; delegated
  agents edit eagerly by default. Use a git worktree for untrusted tasks (see
  [SECURITY.md](../SECURITY.md)).
- **Model names:** use aliases from `list_models` (`opus`, `sonnet`, `haiku`,
  `latest`) instead of product names.
