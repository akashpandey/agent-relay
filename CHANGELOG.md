# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### Added

- **Prune logs from the dashboard.** A **Prune logs** button (and `POST /api/logs/prune`) previews, then deletes, the raw `.log`/`.done` files of finished runs older than 1, 7, 30 or 90 days. Run history stays and running runs are not touched. The Docker sample now mounts `logs/` writable; an existing `docker-compose.yml` needs `:ro` removed from that mount, the `dashboard/log-retention.js` mount added, and a rebuild.

### Fixed

- **Log retention now works in Docker.** The retention module lived outside `dashboard/`, so it was missing from the image and `AGENT_RELAY_LOG_RETENTION` silently did nothing. The startup sweep also now cleans the directory the dashboard serves (`LOGS_DIR`), and logs its failures.
- Replaced the backtracking-prone regular expression that parsed `Authorization: Bearer` headers.

## [1.16.0] - 2026-12-31

### Added

- **Codex sandbox check.** On Linux, `codex-agent` checks that the Codex sandbox can start before a `read-only` or `workspace-write` run. When the self-test hits a bubblewrap error (for example AppArmor on Ubuntu 24.04), the run still launches unchanged and warns that shell commands are likely denied. Unless a shell command in the run succeeds, its result carries the reason and fix in `blockers` and is not `accepted`. `agent-doctor` reports the same check.

## [1.15.0] - 2026-12-30

### Added

- **Per-harness opt-out from launch confirmation.** Some harnesses (Antigravity CLI) advertise MCP elicitation but cannot show it, so every launch failed as not approved. `relay install --skip-launch-confirm=claude,codex,opencode,agy|none`, or the new step in the setup wizard, sets `AGENT_RELAY_SKIP_LAUNCH_CONFIRM=1` in the chosen harnesses' MCP entries. It is off by default, never set for Hermes, skips only the prompt (unrestricted Codex keeps its separate opt-in), and is not passed on to delegates.
- Confirmation failures now say why (declined, cancelled, client error, timeout) and how the owner can change the setting.

### Changed

- `relay install` now keeps the owner's env on the Claude Code and OpenCode entries (and OpenCode's `enabled`) instead of replacing the entry, and writes those files and the Codex config atomically. `relay uninstall` also removes Codex sub-tables such as `[mcp_servers.agent_relay.env]`.

### Fixed

- **Antigravity sessions now get the agent-relay MCP tools.** `relay install` registered the server in `~/.gemini/antigravity-cli/mcp_config.json`, which current Antigravity CLI ignores; it reads only `~/.gemini/config/mcp_config.json`. Sessions therefore had no `run_agent`, fell back to the `relay` CLI at the default Codex sandbox, and Codex reported `Command denied by sandbox` on hosts where that sandbox cannot start. The installer now writes the shared config. Re-installing keeps only the owner's settings on an existing entry (`env`, for example with `AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX`, and `disabled`) and rebuilds the rest, so a stale `url`, `headers` or `args` never survives; on first registration there, those settings are carried over from the legacy entry. A config whose `mcpServers` is not an object is left untouched with an error. `relay uninstall` removes the entry from both the current and the legacy file and names any file it had to skip. Restart Antigravity after upgrading.

- **Prompts keep `${...}` text.** Under systemd, the wrappers start the provider with `systemd-run`, which expands `${VAR}` (and standalone `$VAR` words) in the command line, so a prompt quoting code such as `${wanted}` reached the provider with that text deleted. The wrappers now pass `--expand-environment=no` (systemd 254+) or escape `$` as `$$` on older systemd. This affected every provider whenever systemd user sessions were available.
- `relay uninstall` rewrites MCP configs atomically (keeping their file mode), keeps going when one cannot be written, reporting that file as skipped, and treats a non-object server map as skipped instead of throwing. `relay install` also refuses an Antigravity config with `mcpServers: null`.

## [1.14.5] - 2026-12-29

### Security

- **Per-start authentication for the optional dashboard.** Every dashboard start now generates a fresh 256-bit random token (printed at startup as `#token=<token>` and written with `0600` permissions to `data/dashboard.token`, or configured via `AGENT_RELAY_DASHBOARD_TOKEN`). All private reads, SSE streams, and actions require `Authorization: Bearer <token>` or a port-scoped `HttpOnly; SameSite=Strict` session cookie from `POST /api/auth/login`. `POST /api/auth/logout` revokes the session and closes active SSE streams immediately. `/api/health` provides an unauthenticated liveness check without leaking private data.
- **Host/Origin validation and no wildcard CORS.** Removed `Access-Control-Allow-Origin: *` and CORS preflight grants. The dashboard validates `Host` (loopback plus configured `HOST` / `AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS`) and `Origin` (scheme, host, and port, plus `AGENT_RELAY_DASHBOARD_ALLOWED_ORIGINS`), blocks `Sec-Fetch-Site: cross-site`, requires matching `Origin` on cookie-authenticated mutations, and returns `400` on malformed request targets.
- **Process ownership verification before signaling.** Replaced shell `pkill`/`exec` in the dashboard with `/proc`-based ownership verification (wrapper argv / agent-relay cgroup, fail-closed owner UID, and process start time vs run start time to prevent PID reuse), re-verifying before every `SIGTERM`/`SIGKILL` and refusing unverified PIDs with `409 Conflict`.
- **Hermes plugin & manual setup hardening.** Removed the unpinned alternate global installation from `plugins/hermes/README.md`, pinned the package version in `docs/HERMES.md`, and preserved `trust: untrusted` in the manual MCP setup instructions.

### Fixed

- `relay [workspace] <provider>` now accepts `--model <model>` / `--model=<model>` and forwards it to the provider's model environment variable instead of passing `--model` into the task prompt.

### Changed

- Updated `skills/agent-relay/SKILL.md` (and synced plugin copies), `docs/GETTING_STARTED.md`, `docs/HERMES.md`, and `SECURITY.md` for authenticated dashboard usage, `/api/health` checks, process ownership verification, and `relay <provider> --model`.

## [1.14.4] - 2026-12-23

### Fixed

- Wrappers find provider CLIs outside the MCP server's `PATH` (`~/.local/bin`, nvm, npm-global, bun, Volta, `/usr/local/bin`, Homebrew, and `~/.opencode/bin` for OpenCode). When a CLI is truly missing, the run fails with exit 127 and a `cannot find the <cli> CLI` message naming the `AGENT_RELAY_<PROVIDER>_BIN` override, instead of systemd-run's bare `Failed to find executable`.

### Changed

- The bundled skill tells orchestrators that unrestricted Codex is enabled only by the server owner in the harness's MCP config. On `Unrestricted Codex access is disabled` they must stop and explain how to opt in, never set `AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX` or `CODEX_SANDBOX` themselves or switch to the CLI. It also explains host sandbox failures (`bwrap ... Permission denied`) and the missing-CLI message.

### Security

- Documented that the per-launch MCP confirmation is answered by the client: a client configured to approve everything automatically (for example Codex with `approval_policy = "never"`) accepts it without asking the user.

## [1.14.3] - 2026-12-20

### Changed

- The bundled agent-relay skill tells orchestrators to stop processes their delegates detach (end-of-run cleanup no longer touches them) and that claude-mem ingestion is opt-in with `AGENT_RELAY_CLAUDE_MEM=1`.

## [1.14.2] - 2026-12-20

### Security

- Wrapper cleanup signals only processes owned by the run (its session and process descendants). Processes the delegate deliberately detaches from the run, such as a dev server started with `nohup` or `setsid` whose parent then exits, are no longer killed when the run ends; stop them yourself. Uninstall stops only dashboards identified as belonging to this installation.
- The standalone dashboard and sample Compose port now bind to loopback by default. Update older Compose port mappings to `127.0.0.1:4242:4242`; deliberately set `HOST` for standalone or the host-side Compose IP if you need another interface.
- Automatic claude-mem ingestion now requires `AGENT_RELAY_CLAUDE_MEM=1`. The manual ingestion script remains available.

## [1.14.1] - 2026-12-17

### Security

- Removed Codex’s automatic unrestricted fallback. A failed sandbox stays a failed run. Local owners must explicitly opt in to unrestricted Codex. Over MCP, each unrestricted launch also requires explicit mode selection and affirmative user confirmation through elicitation; unsupported clients fail closed.
- Claude Code, Antigravity, and OpenCode MCP delegation now request provider-specific consent before starting in their existing bypass or auto-approval modes. This applies to executing resume and takeover as well as direct runs. Standalone CLI runs of these three providers are unchanged.
- Each MCP confirmation shows a unique confirmation ID, so a host that groups identical-looking prompts cannot apply one answer to several launches.

## [1.14.0] - 2026-12-14

### Added

- Hermes Agent support as an MCP client harness: `relay install` / `relay install --tui` detect `hermes`, register the MCP server through `hermes mcp add agent-relay` (answering its confirmation prompt and verifying with `hermes mcp get`, since a cancelled add exits 0), and link the skill into `$HERMES_HOME/skills/agent-relay` (default `~/.hermes`). `relay uninstall` removes both. Hermes is never suggested as a delegation target; a Hermes-only install tells you to add a provider CLI. Documented in `docs/HERMES.md`, covered in `tests/test-install.mjs` with a stateful fake `hermes` CLI.
- Hermes portable plugin package (`plugins/hermes/`: Agent Plugins v1 `plugin.json`, `mcp.json`, and a committed copy of the skill) for the Hermes plugin catalog. The MCP server is pinned to this release via `npx -y -p @akashpandey/agent-relay@<version> agent-relay-mcp`, declared `trust: untrusted` so Hermes asks before each tool call, and given a 660 s tool timeout. `npm run sync:skills` now refreshes both plugin skill copies; tests enforce the version pin and skill parity.
- Skill guidance for orchestrating from an MCP host: launch long runs with `wait: false` and poll `wait_for_run`, self-contained one-shot prompts, the spec → implement → same-session review workflow, model aliases, and not trusting a single failed probe.

### Fixed

- The Claude Code / Codex / Antigravity plugin MCP fallback (used when `~/.local/bin/agent-relay-mcp` is absent) ran `npx -y @akashpandey/agent-relay agent-relay-mcp`, which starts the package's default `agent-relay` CLI with `agent-relay-mcp` as an argument and exits with "unknown command". It now runs `npx -y -p @akashpandey/agent-relay agent-relay-mcp`; a test executes the fallback against a fake `npx`.
- The MCP server reported a hard-coded `serverInfo.version` of `1.0.1`; it now reports the package version.
- The Claude marketplace entry version (`1.4.1`) is aligned with the package version.
- `plugins/agent-relay/skills/` is now committed instead of gitignored. Claude Code and Codex marketplaces installed from GitHub read the repository, so they previously received the plugin without its skill.

## [1.13.0] - 2026-12-04

### Added

- `relay --version` (`-v`) to print the installed version locally (zero network).
- `relay update [--check]` to check npm on demand (no background phone-home) and update npm global installs via `npm install -g @akashpandey/agent-relay@latest` or git checkouts via `git pull --ff-only && ./install-skill --quiet`. Documented in `docs/GETTING_STARTED.md` and covered in `tests/test-install.mjs`.

## [1.12.0] - 2026-12-04

### Added

- `relay uninstall [--dry-run] [--purge] [--yes]` command (`scripts/agent-cli.mjs`) to stop the dashboard, remove skill and `~/.local/bin` symlinks (restoring any `.pre-relay-backup` directories), cleanly remove only `agent-relay` MCP entries and the optional Claude Code `SessionStart` hook without touching unrelated configs, and optionally remove `~/.config/agent-relay` with `--purge`. Documented in `docs/GETTING_STARTED.md` and covered in `tests/test-install.mjs`.

## [1.11.1] - 2026-12-04

### Fixed

- Installer `Next steps:` (`scripts/agent-cli.mjs`) now recommends prompting your AI assistant in plain English instead of running `relay <provider>` manually, removes the duplicate completion prompt in `scripts/install-tui.mjs`, and clarifies that `~/.config/agent-relay/routing.json` is optional.
- Updated `docs/GETTING_STARTED.md` and `docs/REFERENCE.md` to match the in-chat workflow and optional routing explanation.

## [1.11.0] - 2026-12-04

### Added

- Native **macOS** support validated in CI (`macos-latest` alongside `ubuntu-latest`):
  - Portable session/process-group launch (`setsid` → `perl` `POSIX::setsid()` fallback), `timeout`/`gtimeout` detection, portable process-group cleanup, and `/proc` guards in `scripts/wrapper-lib.sh`.
  - Portable `ln -sfn` skill symlinking in `install-skill` (replacing GNU-only `ln -sfnT`).

### Fixed

- Installer TUI (`scripts/install-tui.mjs`) and `relay install` (`scripts/agent-cli.mjs`) for npm global installs and macOS:
  - Only offers Docker dashboard on Linux when `docker-compose.yml` exists; defaults to native `Background Node Process (Recommended)` on npm installs and macOS.
  - Harness auto-detection now checks `~/.opencode/bin` and `~/.local/bin` in addition to `PATH`.
  - Removed duplicate `install-skill` execution during TUI setup, scoped skill symlinks to `AGENT_RELAY_SELECTED_PROVIDERS` when set by the TUI, and fixed empty selection handling.
- Resolved `os.tmpdir()` symlinks in `tests/test-mcp-execution.mjs` for macOS compatibility and replaced regex tag-stripping in `tests/test-terminal-format.mjs` (resolving CodeQL alert #3).

### Changed

- Refreshed `README.md` with `demo.gif` above the fold, npm badges, and concise quickstart; moved deep CLI/MCP/wrapper reference into `docs/REFERENCE.md` and updated `package.json` description.

## [1.10.2] - 2026-12-03

### Fixed

- Wrapper completion watchdog no longer reaps live runs when tool outputs or echoed prompts contain `"outcome":` lines (e.g. reading `SKILL.md`, `wrapper-lib.sh`, test fixtures, or prior logs):
  - Added `scripts/watchdog-check.mjs` to parse provider JSONL events after `agent-output-start` and trigger only on genuine terminal events (`result`, `turn.completed`/`turn.failed`, OpenCode `step_finish` with `reason="stop"`), model-authored assistant text ending with the structured outcome JSON contract, or non-JSON provider lifecycle lines.
  - Updated `scripts/wrapper-lib.sh` and `antigravity-agent` to pre-filter post-header output and validate via `watchdog-check.mjs`, preventing false-positive kills across OpenCode, Claude, Codex, and Antigravity.

## [1.10.1] - 2026-11-19

### Fixed

- Dashboard browser memory usage & tab crash prevention:
  - Terminal viewer tail fetch reduced from 1 MB to 256 KB, buffered visible lines capped at 2,000, raw line lengths capped, broken mid-line leading tail slices discarded, hidden noise lines skipped before buffering, and formatted HTML cached once per line instead of re-parsing JSON on every render/search.
  - Completed runs no longer open log SSE streams or pollers; `/api/logs/:filename/stream` emits `eof` and closes cleanly once finished logs drain, and `EventSource` closes on completion/error instead of reconnecting in a loop.
  - Closing the run workspace modal clears in-memory log buffers, timers, active streams, and modal tab DOM subtrees.
  - Hidden modal tabs (`Tools & Commands`, `Output Summary`, `Changed Files & Diffs`) lazy-render on tab switch using a heavy-field fingerprint, cap rendered tool cards (`250`) and diff output (`120 KB` / `1,500` lines), and use delegated click handlers instead of per-button closures.
  - `GET /api/runs` omits `fullTask` from list rows (still served by `/api/runs/:filename`), `stats_update` skips redundant history/workspace rebuilds on identical idle heartbeats, and background tabs (`document.hidden`) defer refreshes and clock ticks until visible.

## [1.10.0] - 2026-11-18

### Fixed

- Dashboard browser tab freezing/crashing while an agent run streams logs: per-chunk terminal re-renders (up to 5,000 lines of `innerHTML` per SSE chunk) now coalesce through a 250 ms debounce.
- Dashboard API payloads trimmed: `/api/stats` no longer embeds the 50-run `recentRuns` list (1.5 MB → 2 KB); `/api/runs` list responses strip `diffs`, `toolCalls`, `result`, `filesModified`, `markdownSummary` (1.5 MB → 116 KB). Full metadata is still served per run by `/api/runs/:filename`.

## [1.9.0] - 2026-11-08

### Changed

- Dashboard run-details modal header trimmed to `Details | Stop Process | Copy Log | Raw Log` (`Copy CLI`/`Continue`/`Run Again`/`Copy Prompt` removed as duplicates of the sidebar copy buttons and CLI card).
- npm package excludes `docs/assets/` (README media gifs/mp4); unpacked size 1.5 MB → 627 KB.

## [1.8.0] - 2026-11-08

### Added

- `relay takeover [workspace] <provider> [instructions...] [--model <model>]` now accepts `--model <name>`; the model is resolved via the provider's model env var (`runProvider`), matching `relay <provider> --model`. Usage text and the agent-relay skill updated.

## [1.7.0] - 2026-11-07

### Added

- Opt-in raw-log retention: set `AGENT_RELAY_LOG_RETENTION` (e.g. `30d`) and the dashboard startup sweep deletes `*.log`/`.done` sidecars of completed/failed runs past the horizon (in-progress runs are never touched); SQLite run history stays intact by design. Orphaned sidecars with no run row are reaped by file mtime. `relay prune --confirm` remains the explicit path for removing history rows as well as logs.

## [1.6.0] - 2026-11-07

### Fixed

- `relay <provider> --model` with the `agy` alias silently wrote an env var named `undefined` and dropped the model; the shared `scripts/provider-env.mjs` map now serves both the CLI and MCP server, including per-provider timeout formats.
- Codex runs no longer occasionally exit `stdin is not a terminal`: wrapper runtime moved into shared `scripts/wrapper-lib.sh`, and provider arguments are passed through explicitly (`run_agent_runtime "$@"`).
- Background `run_agent` resolves the target run deterministically from the wrapper's `run_log=` stderr marker instead of diff-scanning `logs/` (races with concurrent launches and recycled PIDs could bind the result to the wrong run log).
- Looking up a run by PID no longer matches stale logs from a recycled PID (`/proc` start-time guard).
- `kill_run` process-identity check no longer depends on locale-specific `ps -o lstart=` parsing.
- `relay install` no longer overwrites an unreadable/corrupt `~/.claude.json`, `opencode.json`, or Antigravity `mcp_config.json`; the failing provider is reported and left untouched. Non-object JSON is rejected the same way.
- `install-skill` archives an existing real (non-symlink) `agent-relay` skill directory to `<target>.pre-relay-backup` instead of deleting it.
- The installation TUI no longer crashes when stdin is not a terminal (arrow menus fall back to defaults), and its explicit dashboard choice (`docker` vs `background`) is now honored by `relay install` via `AGENT_RELAY_DASHBOARD_MODE` instead of always defaulting to Docker.

### Changed

- Dashboard live-terminal pane is now readable for `--json` runs: codex `item.completed`/`mcp_tool_call`/`command_execution`, Claude Code `assistant`/`user`/`system`, and OpenCode JSONL (`tool_use`/`text`/`step_*`) render as styled blocks (prose cards, EXEC lines with exit codes, dimmed compacted payloads with "(+N chars)" markers instead of raw JSON walls). OpenCode logfmt INFO event noise is hidden, WARN+ kept; ANSI rendering handles composed SGR sequences (`1;31m`, dim, resets) and drops non-color sequences; internal `agent-output-*` markers are hidden and wrapper banners are visually distinct. Regression coverage in `tests/test-terminal-format.mjs`.
- The four provider wrappers share one runtime skeleton (`wrapper-lib.sh`): prompt scaffold, exec/watchdog/cleanup, and completion wrap-up. Provider specifics (args, model aliases, completion markers, session-id parsing, prompt rules) stay per wrapper; `.done` now records the resolved model id rather than the raw alias.
- `relay`/`subagent` CLI error messages consistently use the configured CLI name instead of the legacy literal `subagent:`.
- Session-details lookup failures in `get_session_history` are logged instead of silently swallowed.

## [1.5.1] - 2026-10-21

### Fixed

- Dashboard run details now recover summaries, tools, commands, token usage, and changed files from OpenCode 2.x sessions and JSON logs.
- Opening an incomplete run refreshes its cached details while preserving existing data.

## [1.5.0] - 2026-10-21

### Fixed

- OpenCode 2.x compatibility: `opencode-agent` now runs `opencode run --standalone` and passes variants as `--model <model>#<variant>` (`--dir` and `--variant` were removed upstream).
- Model discovery (`relay models`, `opencode-agent --models`) works again: `opencode models` no longer accepts a provider argument, so output is filtered by provider prefix. `--models --refresh` is accepted as a no-op.
- `probe_model` / `relay probe` for OpenCode no longer fails on the removed `--pure` flag.

### Changed

- The native OpenCode plugin uses the v2 `{ id, setup }` default-export shape and injects guidance through the `context` session hook. It no longer loads on OpenCode 1.x and no longer registers the MCP server (`relay install` does).

## [1.4.1] - 2026-10-20

### Added

- Added `probe_model` MCP tool to `scripts/mcp-server.mjs` enabling calling LLMs and orchestrators to check model responsiveness, availability, and quota status directly over MCP prior to dispatching tasks.
- Updated skill instructions in `skills/agent-relay/SKILL.md` (and plugin copies) with pre-flight guidelines requiring calling LLMs to probe target models before delegating work.

## [1.4.0] - 2026-10-15

### Added

- `relay probe <provider> --model <model> [--timeout 30] [--json]` checks a model through the authenticated provider CLI using a tiny request in a temporary workspace, without relay run records or wrapper fallback chains.
- Probe results distinguish ready, explicit quota exhaustion, rate limiting, authentication failure, unavailable models, timeouts, network errors, and unknown failures. Model identity and retry hints are included when reported by the provider.
- Probes bound output and execution time, clean up child processes, and return script-friendly exit codes. Antigravity uses plan mode and sandboxing because its CLI lacks a switch to disable all tools.

## [1.3.3] - 2026-10-15

### Fixed

- Dashboard updates now batch all changed logs every 200 ms, preventing continuous output from postponing refreshes and simultaneous runs from losing updates.
- Dashboard event streams send updates every 15 seconds to keep idle connections alive and include changes written directly to SQLite.
- Reconnecting dashboards fetch current data immediately and poll every 15 seconds while disconnected.
- Synchronized the Claude marketplace plugin version with the package release.

## [1.3.2] - 2026-09-30

### Fixed

- Fixed modal "Copy" and "Copy Prompt" buttons copying only truncated 300-character task previews:
  - Added `full_task TEXT` column to SQLite `runs` table schema with automatic migration.
  - Persisted `fullTask` in `upsertRun` and `registerRunStart`, returning complete prompt strings via `rowToRunMeta`.
  - Added self-healing in `GET /api/runs/:filename` to re-extract complete `fullTask` from on-disk log files for legacy database records.
  - Extended dashboard search query filtering to match keywords in `full_task`.
  - Updated `scripts/subagent-tracker.js` to pass both short preview and full prompt on run start.
  - Added unit test suite in `tests/test-runs-task.mjs`.

## [1.3.1] - 2026-09-28

### Fixed

- Fixed non-functional copy buttons in the dashboard modal window:
  - Made `copyToClipboard` resilient across all environments with a 3-tier fallback: modern async `navigator.clipboard.writeText` in secure contexts, universal `document.execCommand('copy')` via offscreen textarea for non-secure HTTP / LAN / iframes, and prompt fallback.
  - Added CLI reproduction command fallback (`meta.runAgainCommand`) when `meta.cliCommand` is empty so "Copy CLI" and reproduction cards copy executable agent commands.
  - Added temporary in-button visual confirmation (`flashButtonCopied`) flashing "Copied!" or checkmark on click.
  - Added user feedback toasts when copying empty or still-loading task prompts, CLI commands, or logs instead of failing silently.
  - Added placeholder click handlers when opening run modals to handle early clicks gracefully during metadata loading.

## [1.3.0] - 2026-09-26

### Added

- Zero-API-key dynamic model resolution across all providers (`scripts/resolve-models.mjs`):
  - **Codex:** Dynamically extracts models from local client cache (`~/.codex/models_cache.json`).
  - **Claude Code:** Dynamically extracts configured models and tiers from `~/.claude.json` and `~/.claude/settings.json`.
  - **Antigravity:** Live query via `agy models`.
  - **OpenCode:** Live query of supported providers (`opencode-go`, `openai`, `zai-coding-plan`).
  - Supports custom model additions via `.agent-relay.json` or `~/.agent-relay/models.json`.
- New CLI command: `relay models [provider]` to inspect available models directly from the terminal.
- Updated `codex-agent --models` and `claude-agent --models` to use dynamic resolution with graceful fallback.
- Added test coverage in `tests/test-models.mjs` and `tests/test-wrappers.sh`.

## [1.2.1] - 2026-09-26

### Fixed

- Eliminated `/proc/$pid/cmdline` missing file stderr noise across all 4 agent wrappers (`antigravity-agent`, `claude-agent`, `codex-agent`, `opencode-agent`) by silently verifying file existence before reading.
- Fixed GitHub Actions CI failure on clean checkouts by adding `pretest` npm script to auto-generate derived plugin skills and updating CI workflow to run `npm run sync:skills` before testing.
- Added `scripts/install-tui.mjs` to CI Node.js syntax check step.

## [1.2.0] - 2026-09-26

### Added

- Interactive Terminal User Interface (TUI) for installation and environment setup (`scripts/install-tui.mjs`):
  - Accessible via `relay install --tui` or `relay init --tui` (and automatically invoked when `relay install` runs interactively in a TTY).
  - Automatically scans `$PATH` for installed AI harnesses (`claude`, `codex`, `opencode`, `agy`) and shows live detection status.
  - Interactive keyboard-driven checkbox multi-select menu (arrows/hjkl, space to toggle, enter to confirm, 'A' to toggle all).
  - Prompts for optional Claude Code `SessionStart` reminder hook.
  - Interactive selection of dashboard deployment method (Docker container, native background process, or skip).
  - Zero external dependencies: pure Node.js standard library with ANSI terminal escape sequences.

## [1.1.6] - 2026-09-26

### Fixed

- Dashboard **Tokens / Size** column now displays the real log file size (e.g. `512 KB`)
  when a run does not have token metrics, instead of incorrectly showing `0 B`:
  1. `rowToRunMeta` in `dashboard/db.js` now exports `fileSizeHuman` formatted via `formatBytes(size)`.
  2. `dashboard/public/app.js` now includes a `formatBytes()` fallback utility for `run.size`.
  3. `scripts/subagent-tracker.js` now enriches finished runs with `parseLogMetadata({ enrich: true })`
     on completion so token metrics, tool calls, and diffs are immediately saved into SQLite.

## [1.1.5] - 2026-09-26

### Fixed

- `antigravity-agent` watchdog no longer prematurely kills `agy` mid-response,
  causing the recurring "response loop" where the agent produced only an opening
  line before exiting. Two bugs in the completion-detection condition:
  1. The event key was `"event":"result"` but agy stream-json emits
     `"type":"result"` — so the primary check **never fired**.
  2. The fallback grep matched `"outcome":"done"` anywhere in raw log text,
     which false-positives the moment Gemini mentions the output format in its
     introductory text (before doing any actual work).
  Fix: correct the event key to `"type":"result"` and tighten the fallback to
  require `"outcome"` AND `"changedFiles"` on the same line — only satisfiable
  by the real complete JSON block, not a casual inline mention.

## [1.1.4] - 2026-09-26

### Changed

- `plugins/agent-relay/skills/` is now a derived artifact: gitignored and
  regenerated from the canonical `skills/agent-relay/` source by the `prepack`
  script before every npm publish. Previously both copies were tracked in git,
  causing them to drift whenever a commit touched `skills/` outside of a
  publish cycle.

## [1.1.3] - 2026-09-25

### Fixed

- Completed agent runs no longer show `outcome=unknown` in the dashboard and
  API. `registerRunComplete` (called by `subagent-tracker.js` at the end of
  every wrapper run) now reads the `.done` sentinel file and persists
  `outcome`, `attention_required`, and `result_json` to the DB row directly.
  Previously those columns were left at their schema defaults (`'unknown'`,
  `0`, `NULL`) because `reconcileActiveRuns` only processes rows still in
  `status='running'`, which these rows are not by the time reconcile runs.
- Existing stale rows in the database are backfilled from on-disk `.done`
  files on startup.

## [1.1.2] - 2026-09-25

### Fixed

- MCP `run_agent` (synchronous mode) no longer returns `outcome='unknown'` /
  `accepted=false` when the run completed successfully. After the child process
  closes, the server now waits up to 2 s (20 × 100 ms polls) for the `.done`
  sentinel file written by `write-done.mjs` before reading the structured
  result, eliminating the race between the wrapper shell exiting and the
  final node child finishing disk I/O.

## [1.1.1] - 2026-09-25

### Fixed

- Dashboard dangling process detection no longer produces false positives for
  child/grandchild processes spawned by active agent runs or for wrapper parent
  processes whose PIDs were not directly tracked in the database. A single-pass
  `/proc` tree snapshot is built upfront; `activePids` is expanded via BFS to
  all descendants and one level upward to direct parents before the cmdline scan.

## [1.1.0] - 2026-09-24

### Added

- Route delegated tasks by named rule, prompt keyword, or target file path using repository or global routing config.
- Select providers and models through `relay route` and MCP `run_agent`, with explicit choices taking precedence.

### Changed

- Document routing configuration, selection order, and repository/global precedence.

## [1.0.4] - 2026-09-22

### Added

- Task routing configuration module with host model discovery (`relay config init [--global]`, `relay install`).
- Auto-population of global routing config (`~/.config/agent-relay/routing.json`) during `relay install`.

### Changed

- Dashboard landing page mobile optimization:
  - Header padding and subtitle responsive scaling to prevent layout clutter.
  - Horizontally swipeable metrics chips and segmented filters with smooth touch scrolling.
  - 2x2 executive KPI summary grid on mobile viewports.
  - Run history table converted to responsive native-like cards on viewports <= 768px with prompt preview, status, tokens, and direct CLI / Inspect action buttons.
- Fullscreen workspace inspection modal mobile optimization:
  - Header reorganized with dedicated touch-friendly close button pinned to top-right.
  - Horizontally scrollable actions toolbar (Details, Stop, Copy CLI, Continue, Run Again, Copy Prompt, Raw Log).
  - Collapsible task description, token cost, and modified files drawer, giving 90%+ vertical space to terminal/diff viewers by default.
  - Smooth horizontal scrolling for multi-tabs and tool filter pills.
