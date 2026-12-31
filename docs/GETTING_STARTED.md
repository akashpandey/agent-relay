# Install agent-relay and its dashboard

## Quickstart (2 minutes)

Run these two commands in any Linux, macOS, or WSL2 terminal with Node.js >= 22.5.0 (24+ recommended) and at least one authenticated AI CLI (`claude`, `codex`, `opencode`, or `agy`):

```bash
npm install -g @akashpandey/agent-relay
relay install
# or launch the full interactive setup wizard:
relay install --tui
```

### What happens automatically:

1. **`npm install -g @akashpandey/agent-relay`** — installs the unified `relay` CLI, MCP server, and provider wrappers.
2. **`relay install`** (or `relay install --tui`) — sets up your environment end-to-end:
   - **Interactive TUI Selection**: Beautiful terminal wizard with live PATH detection, keyboard navigation, and checkbox selection.
   - **Installs the Skill**: Automatically links the `agent-relay` skill into Claude Code, Codex, Antigravity, OpenCode, and Hermes Agent (when installed).
   - **Registers MCP Tools**: Wires the MCP server into all detected harnesses.
   - **Claude Code SessionStart Hook**: Prompts to add an opt-in reminder so Claude knows delegation is available.
   - **Starts the Dashboard**: Offers to run the local monitor at `http://localhost:4242` (Docker if available, or plain background process).

Example install summary output:
```text
claude: skill+bin ok, mcp registered
codex: skill+bin ok, mcp registered
opencode: not found on PATH, skipped
agy: not found on PATH, skipped
hooks (Claude Code): registered
```

---

## How to use it: Just talk to your assistant!

Setup is done. **Go to your normal AI chat tab (Claude Code, Codex, etc.) and talk to it in plain English.**

You do **not** need to open other terminals or type wrapper commands manually. Your assistant delegates through agent-relay for you:

### Try your first prompt:
> *"Use agent-relay to have Codex describe this repository in one sentence. Do not edit any files."*

### Everyday delegation scenarios:
- **Second opinion / code review:**
  > *"Ask Codex to review my recent changes in `src/auth.ts` for security edge cases."*
- **Parallel test writing (TDD):**
  > *"Use OpenCode with GLM to write comprehensive unit tests for `utils.js` while you work on `api.js`."*
- **Token exhaustion handoff:**
  > *"I am running low on Claude tokens. Use relay takeover so Codex can finish this refactoring task."*

Your assistant delegates the task, streams progress to `http://localhost:4242`, waits for the real verification result (pass, fail, or blocked), and reports back directly in your chat.

*(Prefer direct scripting or terminal usage? You can also run commands directly like `relay claude "task"`. See [Usage](./REFERENCE.md#usage) in the reference).*

---

### 1. Prerequisites

Use Linux, macOS, or Linux inside WSL2. Both Linux and macOS are covered by CI;
verify WSL2 on your machine. Native Windows is not a validated target — on
Windows, install Node and your provider inside WSL and run these commands in
that Linux terminal. On macOS, run the native Node dashboard (`agent-dashboard`)
rather than Docker (Docker Desktop on macOS cannot mount host `/proc`).

- [Node.js](https://nodejs.org/en/download) **24+** is recommended and used in
  CI. The declared minimum is 22.5.0; the Docker dashboard uses Node 22. Docker
  does not remove the host Node requirement.
- [Git](https://git-scm.com/downloads).
- [Docker Engine](https://docs.docker.com/engine/install/) and
  [Compose](https://docs.docker.com/compose/install/linux/), or
  [Docker Desktop with WSL integration](https://docs.docker.com/desktop/features/wsl/) —
  only needed for the persistent Docker dashboard. Skip Docker entirely if you
  use the foreground dashboard option instead (covered below), or no
  dashboard at all.
- Install and authenticate [Codex](https://github.com/openai/codex),
  [Claude Code](https://code.claude.com/docs/en/setup), or
  [OpenCode](https://opencode.ai/docs/) using its setup guide. Open it directly
  and confirm it can answer a prompt. Antigravity requires the
  [Antigravity CLI](https://antigravity.google/docs/cli/) executable `agy`;
  the editor or generic Gemini CLI alone is insufficient.

Check readiness (replace `codex` with your provider; omit Docker checks if
you're skipping Docker):

```bash
node --version
git --version
command -v codex
docker info
docker compose version
```

Provider charges and quotas apply; relay does not supply models or credentials.

### 2. Install

The quickstart above (`npm install -g @akashpandey/agent-relay` then
`relay install`) is the recommended path and covers most people. Use a
Git checkout instead if you want to track `main`, contribute, or run from
source:

```bash
git clone https://github.com/akashpandey/agent-relay.git "$HOME/agent-relay"
cd "$HOME/agent-relay"
./install-skill
export PATH="$HOME/.local/bin:$PATH"
relay --help
```

Add the PATH export once to `~/.bashrc` (Bash) or `~/.zshrc` (Zsh). Open a new
terminal and confirm `command -v relay` works. No sudo or npm install is needed.
Keep the checkout: commands and skills are symlinks into it. `./install-skill`
warns (but still proceeds) if it would replace an existing symlink pointing
somewhere else; pass `--force` to skip the warning. From a checkout, `relay
install` still handles MCP registration and the dashboard prompt the same way
it does after an npm install.

Wrappers find providers through PATH. For unusual executable locations, set
`AGENT_RELAY_CODEX_BIN`, `AGENT_RELAY_CLAUDE_BIN`, `AGENT_RELAY_OPENCODE_BIN`, or
`AGENT_RELAY_AGY_BIN` to its absolute path in your shell startup file.

### 3. Dashboard, manually

`relay install` offers to start the dashboard for you. To control it directly
instead:

**Persistent Docker dashboard** (survives closing the terminal, restarts with
Docker):

```bash
cd "$HOME/agent-relay"   # or wherever you cloned/installed it
cp docker-compose.sample.yml docker-compose.yml
mkdir -p data logs
```

The sample publishes `"127.0.0.1:4242:4242"` for local access. If you copied an
older sample, update the mapping in `docker-compose.yml`. To opt in to access
from another interface, replace the host IP in that mapping with the interface
IP (for example, your Tailscale IP) and add the browser-facing hostname or IP to
`AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS` in the service environment so `Host`
validation allows it. If you place the dashboard behind an HTTPS reverse proxy,
also set `AGENT_RELAY_DASHBOARD_ALLOWED_ORIGINS` (for example,
`https://dashboard.example.com`) so browser login and POST actions pass `Origin`
validation. Keep `HOST=0.0.0.0` inside the container so port forwarding works.
Uncomment only provider mounts you use, for example
`- ${HOME}/.codex:/codex_data:ro`. Confirm source directories exist. Mounts enable
session history and available token/cost details; basic relay logs work without
them.

Every dashboard start generates a fresh random per-start authentication token
for private reads and actions (printed in `docker compose logs agent-dashboard`
or foreground startup output as `http://127.0.0.1:4242/#token=<token>`, and
written with `0600` permissions to `data/dashboard.token`). If you prefer a
fixed private token across container restarts, generate a 64-hex-char secret
(`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
and set `AGENT_RELAY_DASHBOARD_TOKEN` in your local `docker-compose.yml` (set
`chmod 600 docker-compose.yml`). Open the printed URL or paste the token in the
browser prompt; direct API calls pass `Authorization: Bearer <token>`. Keep
sensitive logs and sessions local.

```bash
docker compose up -d --build
docker compose logs agent-dashboard | grep token
relay dashboard
```

Open the authenticated URL printed on startup (or **http://127.0.0.1:4242** and
paste the token from `data/dashboard.token`). `relay dashboard` checks
`/api/health` for HTTP availability; it does not launch the server.

**Foreground Node dashboard** (no Docker, stops when you close the terminal):

```bash
agent-dashboard
```

The foreground server also binds to `127.0.0.1` by default. Set `HOST` to the
interface IP to opt in to another bind address. If you change the dashboard
address, set `DASHBOARD_URL` when running `relay dashboard` to check it.

Open the same URL. Ctrl+C stops it; run the command again to restart. No
dependency installation needed. Don't run both options on the same port.

### 4. Workspaces and shared paths (optional)

Skip this unless you work across several repositories and want short aliases
instead of typing full paths.

```bash
relay init
relay workspaces
```

Init scans `~/Code` and asks before writing aliases to
`~/.config/agent-relay/workspaces.json`. For a different root, use
`AGENT_RELAY_CODE_ROOT="/absolute/path/to/repos" relay init`. Existing config is
not overwritten; edit it directly. Aliases are optional: relay uses your current
repository directory when none is supplied.

Wrappers and the Node dashboard default to this checkout's `logs/` and
`data/subagents.db`. Docker mounts those same directories. Back up both.
If overriding `AGENT_RELAY_LOG_DIR` or `AGENT_RELAY_DATA_DIR`, apply the same
host paths to all relay processes and the Node dashboard, and adjust Docker's
host mount paths too. Host exports alone do not change container mounts.

The dashboard's **Prune logs** button and log retention need a writable logs
mount. A `docker-compose.yml` copied from an older sample mounts it read-only:
remove `:ro` from the logs volume, add
`- ./dashboard/log-retention.js:/app/log-retention.js:ro` beside the other source
mounts, then run `docker compose up -d --build`. Keep `:ro` to disable pruning.

To share workspace aliases with Docker, mount the config file read-only and
set `AGENT_RELAY_WORKSPACES_CONFIG` to its container path. Keep repository paths
inside that file as host paths for grouping runs.

### 5. Confirm it's really working

Restart your AI assistant (Claude Code, Codex, OpenCode, Antigravity, or Hermes Agent) so it picks up the newly registered MCP server, then ask in plain English:

> *"Use agent-relay to have Codex describe this repository in one sentence. Do not edit any files."*

*(Replace `Codex` with whichever provider you have authenticated.)*

Refresh the dashboard at **http://localhost:4242** (if running): the delegated run should appear with the correct provider and workspace, and your assistant will report back the verified result (`accepted`, summary, verification, blockers, and incomplete work). Zero exit code alone does not prove acceptance. An empty dashboard before your first run is normal.

*(Optional direct CLI smoke test — for scripting or verifying wrappers outside an AI chat):*

```bash
cd "/absolute/path/to/your/repository"
relay codex "Describe this repository in one sentence. Do not edit files or run commands that modify it."
relay result --last
```

### 6. Optional harness integration

For task-based model selection, see [Task routing](./REFERENCE.md#task-routing).
`relay config init` creates a repository rules file; `relay config init --global`
creates a personal fallback if `relay install` has not already created one.
Edit the generated provider and model choices before using them.

`relay install` and `relay mcp install` already wire the MCP server into
detected harness configs. For native plugin packages instead (Claude Code,
Codex, Antigravity, OpenCode), follow the [plugin guide](PLUGINS.md). Restart
your harness after either path and confirm `run_agent` and `get_run_result`
appear. Shell usage does not require MCP. Avoid registering the same server
through both a plugin and manual configuration.

Agent Relay asks before each reduced-permission delegate launch. To turn that off
for a harness, see [Launch confirmation](./REFERENCE.md#launch-confirmation).

### 7. Maintenance and removal

Docker commands run from the install directory:

```bash
docker compose stop
docker compose up -d
docker compose logs --tail=50 agent-dashboard
```

### Updating

Check your installed version or update on demand (zero background phone-home):

```bash
relay --version         # print installed version
relay update --check    # check npm for a newer release without installing
relay update            # install latest npm release (or git pull on a git checkout)
```

Restart the dashboard and your AI harnesses after updating. You can also update
an npm install manually via `npm install -g @akashpandey/agent-relay@latest`, or
update a Git checkout directly:

```bash
cd "$HOME/agent-relay"
git pull --ff-only
./install-skill
docker compose build agent-dashboard
docker compose up -d --no-build --force-recreate agent-dashboard
relay dashboard
```

Resolve local changes if Git refuses the pull. Review sample Compose changes
without overwriting your customized file. Build completes before replacement.
Back up configuration, logs, and data before updating either way.

### Uninstalling

Run `relay uninstall` to stop the dashboard, remove skill and `~/.local/bin`
symlinks (restoring any `.pre-relay-backup` directories), remove `agent-relay`
MCP entries across detected harnesses without touching other servers, and remove
the optional Claude Code `SessionStart` hook:

```bash
relay uninstall --dry-run   # preview what will be removed
relay uninstall             # remove symlinks, MCP entries, and hooks
relay uninstall --purge     # also remove ~/.config/agent-relay
npm uninstall -g @akashpandey/agent-relay
```

If you installed native harness plugins separately, remove them via
`claude plugin uninstall agent-relay@agent-relay` or
`agy plugin uninstall agent-relay` (see [PLUGINS.md](PLUGINS.md)), then restart
your harnesses. Run logs and SQLite history are preserved unless you delete them
manually.

## Troubleshooting

| Symptom | Check |
|---|---|
| Command missing | Check PATH, reopen the terminal, and rerun `relay install` (or the installer) if links are missing. |
| Provider/login failure | Run it directly; check authentication, PATH, and executable overrides. |
| SQLite startup failure | Check host Node version; use Node 24+. |
| Docker permission/connection error | Make `docker info` succeed; check daemon and WSL integration. |
| Dashboard unavailable | Check Compose status/logs or the Node terminal; ensure port 4242 is free. |
| Task absent | Compare its printed log path with dashboard mounts and data overrides. |
| `... was not approved. No provider process was launched.` | The harness declined or could not show the launch prompt (Antigravity CLI cannot). To stop being asked there: `relay install --skip-launch-confirm=agy`, then restart it. Read [Launch confirmation](./REFERENCE.md#launch-confirmation) first. |
| Codex shell commands all `denied by sandbox`, or a run blocker saying the sandbox self-test failed, or a doctor `[FAIL] codex sandbox can start` | Common on Ubuntu 24.04+, where AppArmor blocks bubblewrap. Apply the fix printed with the message ([Codex sandboxing](https://developers.openai.com/codex/concepts/sandboxing)), then check that `codex sandbox -- true` succeeds. |
| Session details/costs absent | Check provider mounts; not every provider records every metric. |
| Empty summary/verification | Inspect logs and result; missing outcome contracts mean unverified work. |
| MCP tools absent | Restart the harness and check its configured executable path. |
| Doctor reports missing hooks | Doctor checks a specific Docker/post-commit-hook setup. Hooks are optional; use `relay dashboard` and the first-task check for this guide. |

More delegation and takeover examples are in the [README](../README.md).
