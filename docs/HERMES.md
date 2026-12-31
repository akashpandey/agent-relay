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

### Recommended: Hermes plugin (pinned, untrusted)

`plugins/hermes/` is a portable Agent Plugins v1 package (MCP server + skill)
that runs the server pinned to the release with
`npx -y -p @akashpandey/agent-relay@<version> agent-relay-mcp`. It marks the
server `trust: untrusted`, so Hermes asks before each agent-relay tool call.

```bash
hermes plugins install agent-relay
hermes plugins enable agent-relay
```

### Manual registration (preserving untrusted mode)

If you register the MCP server manually in `~/.hermes/config.yaml` (using a
pinned `npx` command or a local checkout), preserve `trust: untrusted`:

```yaml
mcp_servers:
  agent-relay:
    command: npx
    args: ["-y", "-p", "@akashpandey/agent-relay@1.16.0", "agent-relay-mcp"]
    trust: untrusted
```

If you register with `hermes mcp add` against a local binary, add
`trust: untrusted` under `mcp_servers.agent-relay` in `~/.hermes/config.yaml`
so Hermes continues to require approval before each tool call.

If the tools do not appear in an already-open chat, start a new Hermes session.

## Dashboard and optional claude-mem ingestion

The optional dashboard listens on `127.0.0.1` by default and requires per-start
authentication for all private reads and actions. On startup it generates a
random token (printed in the startup URL `#token=<token>` and written with
`0600` permissions to `data/dashboard.token`, or configured via
`AGENT_RELAY_DASHBOARD_TOKEN`). Browser access exchanges the token via
`POST /api/auth/login` for an `HttpOnly; SameSite=Strict` session cookie;
direct API calls pass `Authorization: Bearer <token>`. The server validates
`Host` and `Origin` headers without wildcard CORS, exposes `/api/health` for
unauthenticated liveness checks, and verifies process ownership before
signaling processes. To opt in to another interface, set `HOST` for
`agent-dashboard` (and `AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS` for custom
hostnames) or change the host IP in the Compose port mapping (for example, to
your Tailscale IP).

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

The Hermes plugin does not expose a way to turn this confirmation off, and
`relay install` never does so for Hermes. If you register the server manually,
you can set `AGENT_RELAY_SKIP_LAUNCH_CONFIRM: "1"` in that entry's `env` at your
own risk: Hermes can then launch reduced-permission delegates without asking
you. See [Launch confirmation](./REFERENCE.md#launch-confirmation).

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
