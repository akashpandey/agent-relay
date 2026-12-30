---
name: agent-relay
description: Delegate coding, investigation, review, or parallel implementation tasks to local CLI agents (OpenCode, Antigravity, Claude Code, Codex). Supports cross-harness relay takeover, model fallback chains, and dashboard tracking.
---

# Agent Relay

Delegate tasks across four providers: OpenCode, Antigravity, Claude Code, and Codex. Five wrappers include OpenCode's optional fallback runner. Runs execute non-interactively in the target workspace and save logs and structured results for the local dashboard at `http://localhost:4242`.

## Installation and plugins

Requires the host agent-relay installation, Node.js 24+ (recommended), and at least one authenticated provider CLI. Run `relay --help` to check installation. Native plugins are available for Claude Code, Codex, Antigravity CLI, and OpenCode; see `docs/PLUGINS.md` in the host checkout. Plugins connect to the installed host MCP server; they do not install providers or start the dashboard. Hermes Agent connects through the same MCP server (registered by `relay install`); it can delegate but is not a delegation target.

`relay dashboard` checks HTTP availability via `/api/health`. Start the server separately using Docker or `HOST=127.0.0.1 agent-dashboard`, following `docs/GETTING_STARTED.md`. Every dashboard start generates a random per-start authentication token (printed in the startup URL `#token=<token>` and written with `0600` permissions to `data/dashboard.token`, or set via `AGENT_RELAY_DASHBOARD_TOKEN`). Private API reads, streams, and actions require either an `HttpOnly; SameSite=Strict` browser session cookie (from `POST /api/auth/login`) or `Authorization: Bearer <token>`, plus a valid same-origin `Host`/`Origin` (no wildcard CORS). `relay doctor` checks a specific Docker/hook setup; missing optional hooks do not invalidate a working Node dashboard. Logs and data default to the installed checkout's `logs/` and `data/subagents.db`; apply overrides consistently across wrappers, MCP, and dashboard.

Discover MCP tool identifiers from the harness. Antigravity uses the plugin-prefixed server `agent-relay_agent-relay`, although its interactive menu displays `agent-relay`. Avoid duplicate manual and plugin MCP registrations. Verify actual tool results: model summaries and successful harness exits can misreport counts or hide failed tool calls.

## Available Harnesses & Invocation

Prefer the unified `relay` (or `agent`) front door when using canonical workspace names, finding recent sessions, continuing prior work, or passing the baton between harnesses:

```sh
relay workspaces
relay doctor
relay models codex
relay probe claude --model sonnet
relay probe opencode --model zai-coding-plan/glm-5.2 --timeout 30 --json
relay dashboard
relay my-app opencode "Task prompt..."
relay opencode --model openai/gpt-6.2-sol "Task prompt..."
relay codex "Task prompt in the current directory..."
relay route my-app ui "Update the settings layout"
relay attention my-app
relay prune --dry-run --older-than 30d
relay result my-app
relay open my-app
relay last my-app
relay continue my-app "Follow-up prompt..."
relay continue my-app --to opencode "Continue using another provider..."
relay takeover my-app codex "Take over where previous harness left off..."
```

Run provider wrappers directly from the target repository/workspace directory when you need full wrapper-specific flags:

```sh
cd /path/to/workspace

# OpenCode (GLM / multi-provider) — supports OPENCODE_MODEL='openai/latest', 'glm/latest', etc.
OPENCODE_MODEL='glm/latest' opencode-agent "Task prompt..."

# OpenCode with Automatic Model Fallback Chain (Quota/Rate-Limit Failover)
OPENCODE_MODEL_CHAIN='zai-coding-plan/glm-5.3,openai/gpt-5.4-mini' opencode-agent-fallback "Task prompt..."

# Antigravity (Gemini / AGY) — supports AGY_MODEL='gemini-flash', 'gemini-pro', etc.
AGY_MODEL='gemini-flash' antigravity-agent "Task prompt..."

# Claude Code (Sonnet / Opus / Haiku)
CLAUDE_MODEL='opus' claude-agent "Task prompt..."

# OpenAI Codex (GPT-5.6 family) — supports CODEX_MODEL='latest', 'terra', etc.
CODEX_MODEL='latest' codex-agent "Task prompt..."
```

Multi-line prompts can be piped via stdin:
```sh
printf '%s\n' "$DETAILED_TASK" | opencode-agent
```

### Dynamic Model Family Aliases
All wrappers dynamically resolve to the latest available model version for a given family:
- **Antigravity**: `AGY_MODEL='gemini-flash'` (resolves latest Gemini Flash High), `AGY_MODEL='gemini-pro'` (resolves latest Gemini Pro High).
- **OpenCode**: `OPENCODE_MODEL='openai/latest'` or `'openai/sol'`, `OPENCODE_MODEL='glm/latest'` (resolves latest Z.AI GLM), `OPENCODE_MODEL='opencode-go/qwen-latest'`.
- **Codex**: `CODEX_MODEL='latest'` (resolves latest GPT Sol).
- **Claude Code**: `CLAUDE_MODEL='opus'`, `CLAUDE_MODEL='sonnet'`.

## Model Responsiveness and Quota Probes

Before delegating tasks to a model via agent relay, the calling LLM should check if the target model is available and not quota-exhausted using `relay probe <provider> --model <model> [--timeout 30] [--json]` (or the `probe_model` MCP tool).

Supported providers: `codex`, `claude`, `opencode`, `antigravity` (`agy` alias). Discover model IDs with `relay models <provider>`. Pass an explicit model ID; probes do not use routing, wrapper alias expansion, fallback chains, or resume existing sessions.

The command sends a small real request using the provider CLI's existing authentication. It consumes a minimal amount of usage. It creates no relay run log, `.done` sentinel, or dashboard record. The workspace is temporary and the timeout defaults to 30 seconds (1–300 seconds allowed); child processes and temporary files are cleaned up.

Statuses: `ready`, `quota_exhausted`, `rate_limited`, `auth_failed`, `model_unavailable`, `timeout`, `network_error`, `unknown_error`. Require an actual assistant response for `ready`. Only explicit provider quota/credit exhaustion supports `quota_exhausted`; generic 429s and `RESOURCE_EXHAUSTED` are classified as throttling. Never infer remaining quota or reset times from a timeout. `resolvedModel` is null when the CLI does not report it; `retryAfter` appears only for explicit provider retry hints. Exit codes: 0 ready, 1 failed probe, 2 invalid arguments. `--json` returns one object without raw provider diagnostics or credentials.

### Orchestrator Pre-flight Rule
1. **Probe before dispatch**: Prior to calling `relay <workspace> <provider> "<prompt>"`, running wrappers, or executing `run_agent`, probe the target model with `relay probe <provider> --model <model> --json` (or MCP `probe_model`).
2. **Handle quota and rate limits proactively**:
   - If `status === 'ready'`: Proceed with delegation.
   - If `status === 'quota_exhausted'` or `model_unavailable`: Do NOT call the model. Fall back to an alternate model discovered via `relay models <provider>` or switch providers.
   - If `status === 'rate_limited'`: Respect `retryAfter` if provided, or switch to an alternate provider/model immediately.

Codex/Claude disable session persistence; OpenCode/Antigravity may retain native CLI history. Claude disables tools; Codex uses read-only mode with shell tools, hooks, web search and user config disabled while retaining login; custom Codex endpoint/provider settings are therefore not tested. OpenCode denies tools. Antigravity lacks an all-tools-off switch: it uses plan mode and sandboxing without permission bypasses, with a no-tools prompt. Do not describe that as a guarantee of zero tool execution.

## Session Reuse & Continuation (Save Context)

Avoid spawning a fresh session when a task is a continuation or follow-up. Reusing sessions preserves the conversation context, loaded files, and reasoning history:

Use the same provider session when the previous agent created an issue, returned `partial`/`blocked`, or the follow-up depends on files, reasoning, or decisions from that run. Prefer a fresh session for unrelated tasks, parallel workers, or when prior context could bias the answer.

### 1. Continue the Most Recent Session in Workspace
Use the `--continue` (or `-c`) flag:
```sh
# OpenCode
opencode-agent --continue "Fix the type error reported in the last step"

# Antigravity
antigravity-agent --continue "Run tests on the modified component"

# Claude Code
claude-agent --continue "Proceed with step 2"

# OpenAI Codex
codex-agent --continue "Add edge case unit tests"
```

### 2. Resume a Specific Session ID
Pass `--resume <session-id>` or `AGENT_RELAY_SESSION`:
```sh
opencode-agent --resume "session-abc-123" "Next step prompt..."
# or
AGENT_RELAY_SESSION="session-abc-123" antigravity-agent "Next step prompt..."
```
Successful session capture records a provider `sessionId` in `logs/<log>.done`. If no resumable ID was captured, use a fresh session instead of assuming continuation is available.

> [!TIP]
> **Always use wrappers for continuation, not raw CLIs:** Always execute continuation through the wrapper binaries (`*-agent --continue` or `--resume <id>`) rather than raw provider CLIs (`claude -c`, `opencode attach`, etc.). Raw CLIs default to interactive REPL mode on resume, which stalls headless automation. Subagent wrappers enforce non-interactive batch flags and run an automatic completion watchdog that reaps lingering event-loop handles or background MCP connections after task completion, ensuring prompt exit and accurate `.done` recording.

### 3. Cross-Harness Relay Takeover (Token / Quota Exhaustion Handoff)

When an interactive session (in Claude Code, Codex, Antigravity, or OpenCode) or a agent run runs out of tokens, hits rate limits, or context window limits, transfer the baton to another harness without starting from scratch:

```sh
# Take over in the current workspace with Codex
relay takeover codex

# Take over a specific workspace with OpenCode
relay takeover my-app opencode

# Take over with an explicit goal/instruction
relay takeover my-app claude "Complete the remaining tests and verify build"

# Take over with a specific model on the target provider
relay takeover my-app codex --model gpt-5.6-codex "Finish the implementation"

# Continue a previous agent run while switching providers
relay continue my-app --to codex "Finish the implementation"
```

The handoff engine inspects:
- The last recorded session across all 4 harnesses (from Codex SQLite `~/.codex/state_5.sqlite`, OpenCode SQLite `~/.local/share/opencode/opencode.db`, Claude Code `~/.claude/projects/`, and Antigravity transcript logs).
- Initial prompt and task goal.
- Touched files in flight.
- Last assistant message / reasoning and detected exhaustion errors (e.g. rate limit reached).
- Uncommitted git changes via `git status -s` and `git diff --stat`.

It packages a comprehensive baton-pass prompt and launches the target harness directly.

---

## Recommended Orchestration: Wait for Structured Results

Prefer one blocking wait over repeatedly requesting status. The CLI and MCP server handle their own waiting; do not assume every wait is implemented without polling.

Completeness rule: Never tail or manually read run logs to decide whether delegated work is complete. Use `agent-wait <log-filename>` or `GET /api/runs/<log-filename>/result`. Logs are for debugging only after the structured result says `attentionRequired=true` or the result API is unavailable.
With the unified CLI, prefer `agent result --last`, `agent result <workspace>`, or `agent result <log-filename>` for this structured result lookup.

### Pattern A: Harness completion notification
When your harness supports background-process completion notifications:
1. Launch the command directly (or as a background task):
   ```sh
   opencode-agent "Implement auth token refresh"
   ```
2. Wait for the harness's completion notification, then retrieve the structured result. Notification support and timing depend on the harness; agent-relay does not guarantee automatic wake-up in every runtime. Without notifications, use `wait_for_run` or `agent-wait`.

### Pattern B: Wait for specific CLI runs
When orchestrating multi-agent parallel pipelines:
```sh
# Launch multiple agents in parallel
opencode-agent --workspace /path/to/worktree-a "Refactor service A" &
antigravity-agent --workspace /path/to/worktree-b "Refactor service B" &

# Use both filenames printed in the startup banners
agent-wait "<first-run-log>" "<second-run-log>"
```
`--last` selects only the latest log; it does not wait for all parallel runs. The CLI waits using `tail --pid` with a polling fallback, then returns each structured result. MCP `wait_for_run` checks status internally every 500 ms until completion or its wait limit.

### Pattern C: Structured API Result Retrieval
Once notified of completion:
```sh
agent-wait <log-filename>
```

`agent-wait` returns the caller contract as JSON and exits nonzero when any result has `accepted=false`. Treat `processStatus=completed` as wrapper success only. Treat the delegated task as accepted only when `accepted=true`. Always surface `blockers`, `incomplete`, and failed/skipped `verification` to the user instead of hiding them in a summary.

Caller contract:
```json
{
  "processStatus": "running|completed|failed|empty",
  "outcome": "done|partial|blocked|failed|unknown",
  "attentionRequired": true,
  "accepted": false,
  "blockers": [],
  "incomplete": [],
  "verification": [
    { "command": "pnpm test", "status": "passed|failed|skipped", "reason": "" }
  ],
  "changedFiles": [],
  "nextSteps": [],
  "summary": "",
  "logFile": "",
  "sessionId": "",
  "continuation": {
    "sessionId": "",
    "sameSessionCommand": "opencode-agent --resume <session> \"<follow-up task>\"",
    "continueLastCommand": "opencode-agent --continue \"<follow-up task>\"",
    "agentContinueCommand": "relay continue my-app \"<follow-up task>\"",
    "relayCommands": {
      "codex": "relay takeover my-app codex",
      "claude": "relay takeover my-app claude",
      "opencode": "relay takeover my-app opencode",
      "antigravity": "relay takeover my-app antigravity"
    },
    "env": { "AGENT_RELAY_SESSION": "" }
  }
}
```

If `accepted=false` or `outcome` is `partial`, `blocked`, `failed`, or `unknown`, do not mark the parent task complete. Continue with a follow-up agent prompt, fix the issue directly, or report the blocker to the user. `outcome=unknown` means the process exited without writing a valid structured `.done` sentinel — the task completion could not be verified and attention is required.

If the original agent caused a defect and the compact result includes `continuation`, prefer `continuation.sameSessionCommand` so the same agent can repair its own work with full context. Include the exact issue, failing check, and acceptance condition in the follow-up prompt.

The dashboard run modal exposes copy-only `Continue` and `Run Again` actions. Prefer the copied `agent continue <workspace> "<follow-up task>"` form when a run is partial, blocked, failed, or needs a same-context repair. The browser does not execute commands directly.

Use `agent attention [workspace]`, the dashboard `Needs Attention` filter, or `/api/runs?attention=1` to find failed, blocked, partial, unknown, or attention-required runs before declaring delegated work complete.

Use `agent prune` only for log/dashboard cleanup. It is dry-run by default; require `--confirm` before it deletes `.log`/`.done` files and DB rows. Never prune running runs.

For direct dashboard API access, include `Authorization: Bearer <token>` (using the per-start token printed at startup or stored in `data/dashboard.token`) and use `GET /api/runs/<log-filename>/result` for the compact result contract or `GET /api/runs/<log-filename>` for full metadata. The dashboard history has an Outcome filter for `done`, `partial`, `blocked`, and `unknown` task results.

Dashboard note: Live Terminal is optimized for large logs. It initially shows the latest log tail and keeps a bounded rendered window while continuing to stream new output; use `Load Older`, full-log search, the log download, or `/api/logs/<log-filename>` when more history or the exact full raw log is required. Rebuild the derived SQLite cache with `npm --prefix dashboard run rebuild` if it gets stale.

Do not use `/api/logs/<log-filename>`, `tail`, or the Live Terminal as the normal completion check. They are diagnostic surfaces, not the task result contract.

### MCP Tool Surface

When the host supports MCP, prefer the local `agent-relay-mcp` server over ad-hoc shell parsing. It exposes structured tools: `run_agent`, `probe_model`, `list_workspaces`, `list_runs`, `get_session_history`, `get_run_result`, `wait_for_run`, `get_log_tail`, `search_log`, `continue_run`, `takeover_run`, `doctor`, `list_models`, and `kill_run`.

- Use `probe_model` before `run_agent` to verify model availability, responsiveness, and quota status.
- Use `run_agent` to delegate tasks directly without shell syntax (`provider`, `route`, `prompt`, `workspace`, `model`, `effort`, `sessionId`, `continueLatest`, `sandbox`, `fallbackChain`, `wait`). When a workspace has routing rules, pass a named `route` and omit `provider`, or omit both to match keywords and the configured default. An explicit `provider` bypasses routing.
- Use `list_runs` with keyword search `q` and date filters `since` / `until` (e.g. `since: "2026-09-16"`) to find past tasks across any provider or workspace.
- Use `get_session_history` to inspect the full conversational context, original goals, touched files, tokens, and assistant reasoning from past sessions.
- Use `takeover_run` with `execute: false` (default) to synthesize a complete cross-harness baton handoff prompt (original goal, touched files in flight, uncommitted git diffs, previous reasoning), or `execute: true` to immediately run the takeover on another harness.
- Use `list_models` to inspect available model selectors and family aliases for each provider.
- Use `kill_run` to safely terminate an agent process tree.
- Use `get_run_result` / `wait_for_run` for acceptance contracts. Use `get_log_tail` / `search_log` only for diagnostics.

### Orchestrating from an MCP host (Hermes Agent, Claude Code, ...)

- **Treat a Codex sandbox failure as a blocker.** `workspace-write` is the default. Never automatically retry with broader access. On some Linux hosts the sandbox cannot start at all (`bwrap: ... Permission denied` or `Operation not permitted` in the run's blockers); that is a host limitation, not a fault in the task, and every Codex run there that needs a shell will be blocked until the user decides otherwise. Report it and stop.
- **`Codex sandbox self-test failed` in `blockers`: stop.** Show the user the fix from that blocker. Do not request `danger-full-access`, and do not say files were reviewed or commands run: no shell command in that run succeeded, whatever its `outcome` says. (A run with a succeeded command does not get this blocker.)
- **Unrestricted Codex is the user's decision, made outside the conversation.** Request `sandbox: danger-full-access` only when the user has asked for it. If `run_agent` answers `Unrestricted Codex access is disabled`, the server owner has not opted in: stop and tell the user they can enable it by adding `AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX=1` to the `env` of the agent-relay MCP server in this harness's MCP config and restarting the harness. Do not set that variable or `CODEX_SANDBOX` yourself, and do not switch to the `relay`/`codex-agent` CLI to get around the error; an agent setting the opt-in for itself is exactly what the opt-in exists to prevent. When the server is opted in it asks for a one-launch confirmation before spawning; on denial, timeout, or an unsupported client, stop. Unrestricted access is not confined to the selected workspace.
- **Know which approvals apply.** The Claude Code and Antigravity delegation wrappers disable their own permission prompts, and the OpenCode wrapper auto-approves requests that aren’t explicitly denied by OpenCode policy. Agent Relay asks separately before launching these modes over MCP, including an executing resume or takeover. Approval is not inherited and does not cover individual shell commands or file operations. Never use the standalone CLI to bypass a rejected or unavailable MCP confirmation. A read-only prompt or a worktree is not a security sandbox. The confirmation is only as good as the calling client: a client configured to approve everything automatically (for example Codex with `approval_policy = "never"`) accepts it without asking the user, so when you are such a client, ask the user in the conversation before any reduced-permission launch.
- **When confirmation fails, stop.** If `run_agent` says the launch `was not approved` or the client `cannot ask for confirmation`, report the reason to the user and tell them they can turn confirmation off for this harness by rerunning `relay install` (then restarting it). Never set `AGENT_RELAY_SKIP_LAUNCH_CONFIRM` or edit MCP config to get around it. When the owner has turned confirmation off, launches start without a prompt: launch only what the user asked for.
- **If a provider CLI is not found,** the run log says `cannot find the <cli> CLI`. The MCP server's PATH can be narrower than the user's shell; tell the user to set `AGENT_RELAY_<PROVIDER>_BIN` in the MCP server env rather than retrying.
- **Stop what the delegate starts.** When a run ends, Agent Relay stops only that run's own process tree. A dev server, watcher, or other process the delegate detaches (for example with `nohup`, `setsid`, or `&` followed by the parent exiting) keeps running. Tell the delegate to shut down anything it starts before reporting, or stop it yourself; other processes in the workspace are never touched.
- **claude-mem ingestion is opt-in.** Completed runs are sent to a local claude-mem worker only when `AGENT_RELAY_CLAUDE_MEM=1` is set in the MCP server or shell environment (and Bun is installed). It sends prompts, workspace paths and names, tool inputs and results, and run outputs to `http://127.0.0.1:37777`, or to `CLAUDE_MEM_WORKER_URL`. Do not enable it on the user's behalf.

- **Do not block a host tool call on a long run.** Host tool calls time out long before most delegated tasks finish; a call that times out mid-run can leave the run orphaned or recorded as failed. Launch with `run_agent` and `wait: false`, then call `wait_for_run` repeatedly (`timeoutMs` up to 600000 per call) until it returns a result. From a shell, launch `relay ...` as a background process with its output redirected to a file.
- **Delegated runs are one-shot and see nothing of your conversation.** Put everything in `prompt`: the workspace background, exact files, the deliverable path (have it write artifacts to a file in the repo, e.g. `docs/specs/<topic>.md`), and the acceptance check. Say "do not modify files" explicitly for review or spec tasks; delegated agents edit eagerly by default.
- **Spec → implement → review in one session.** Have one session write a spec (read-only), implement it yourself, then resume the *same* session (`sessionId` from the result, or `continueLatest`) with "review the actual changes (git diff ...) against your spec; REVIEW ONLY — do not modify files". The reviewer knows the spec's intent, so deviations surface as concrete file:line findings.
- **Use model aliases.** Pass aliases from `list_models` (`opus`, `sonnet`, `haiku`, `latest`), not marketing names; an unknown model fails the run.
- **Confirm before declaring a provider broken.** A probe can report `unknown_error` while the provider CLI itself works; check with a direct minimal call to that CLI (for example `claude -p "Reply with exactly: PONG"`) before concluding that auth or the wrapper is at fault.
- **Dashboard health is independent of delegation.** A `doctor` failure on "dashboard HTTP reachable" does not block `run_agent`.

---

## Model Selection

Inspect available models for each harness:
```sh
opencode-agent --models
antigravity-agent --models
claude-agent --models
codex-agent --models
agent-doctor
```

Use `agent-doctor` when agent-relay behavior looks stale, Docker restart automation seems broken, or the dashboard/API is unreachable.

Specify a non-default model via environment variables:
- `OPENCODE_MODEL='zai-coding-plan/glm-5.3' opencode-agent "..."`
- `AGY_MODEL='Gemini 3.7 Flash (High)' antigravity-agent "..."`
- `CLAUDE_MODEL='opus' claude-agent "..."`
- `CODEX_MODEL='gpt-5.5' codex-agent "..."`

### Automatic Model Failover Chains (opencode-agent-fallback)
To prevent jobs from failing when a model hits monthly quota exhaustion or rate limits, define an `OPENCODE_MODEL_CHAIN`:
```sh
OPENCODE_MODEL_CHAIN='zai-coding-plan/glm-5.3,openai/gpt-5.4-mini,opencode-go/qwen3.7-plus' \
  opencode-agent-fallback "Implement feature X..."
```
*Sends a cheap pre-flight probe to verify provider quota before committing the full task prompt.*

---

## Emergency Process Control

If an agent is runaway, stuck, or orphaned:
```sh
# Kill through the authenticated dashboard UI or POST these local API endpoints
# with Authorization: Bearer <per-start-token> (from startup output or data/dashboard.token):
curl -X POST -H "Authorization: Bearer $DASHBOARD_TOKEN" \
  http://127.0.0.1:4242/api/runs/<log-filename>/kill
curl -X POST -H "Authorization: Bearer $DASHBOARD_TOKEN" \
  http://127.0.0.1:4242/api/dangling/kill-all
```

Before signaling any process, the dashboard verifies process ownership (wrapper identity or agent-relay cgroup, UID when non-root, and start time to prevent PID reuse) and refuses with `409 Conflict` if ownership cannot be confirmed. The dashboard's **Dangling** chip shows owned processes whose wrapper argv or agent-relay cgroup matches an agent runner that is not tracked as an active run. Detection excludes child/grandchild processes spawned by active agents and wrapper parent processes, so only genuinely orphaned processes appear. Use `kill-all` only when you are confident the listed PIDs are not part of an active run.

---

## Rules & Best Practices

1. **Always anchor to target workspace**: Use `cd /path/to/target/repo` or an explicit workspace. Provider session visibility and process isolation depend on the provider and host; wrappers are not a security sandbox.
2. **Reuse sessions for multi-step tasks**: Use `--continue` (or `-c`) / `--resume <id>` for follow-up prompts to save context, cache, and token budget.
3. **Prefer blocking waits**: Use supported harness notifications, MCP `wait_for_run`, or `agent-wait` with explicit run filenames instead of repeated status tool calls.
4. **Keep tasks bounded**: One bug trace, one refactor, one test implementation, or one code review per turn.
5. **Parallel execution safety**: When running multiple write-capable agents simultaneously, execute them in separate `git worktree` directories to prevent file write collisions.
6. **Verify deliverables**: Inspect the generated git diff or test results locally after a agent reports completion before accepting changes.
7. **Never trust process status alone**: `status` / `processStatus` says whether the wrapper exited. `accepted` says whether the task result is safe to accept.
8. **Never tail logs for acceptance**: Call `agent-wait` or `/api/runs/<log>/result`; only inspect logs when debugging a failed, blocked, partial, or unknown outcome.
9. **Reuse sessions deliberately**: Use `continuation.sameSessionCommand` for fixes to the same task or closely related follow-ups. Do not reuse one session across unrelated tasks or parallel workers. Always invoke continuation through agent wrappers rather than raw CLIs to benefit from non-interactive enforcement and lingering process reaping.
10. **Use relay takeover on quota or token exhaustion**: When a harness or agent hits rate limits or token exhaustion midway through a task, use `relay takeover <provider>` or `relay continue --to <provider>` to transfer the goal, touched files, and uncommitted git state to another model without starting over.
11. **Probe models before dispatching**: Before delegating tasks to a model via agent relay, always verify the target model is available and not quota-exhausted using `relay probe <provider> --model <model> --json` (or the `probe_model` MCP tool) to avoid doomed runs and wasted context.
