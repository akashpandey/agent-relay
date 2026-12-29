#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
TMP_DIR="$(mktemp -d "$REPO_DIR/.wrapper-test.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT
cd "$TMP_DIR"

TEST_BIN="$TMP_DIR/bin"
TEST_LOGS="$TMP_DIR/logs"
TEST_DATA="$TMP_DIR/data"
mkdir -p "$TEST_BIN" "$TEST_LOGS" "$TEST_DATA"

# 1. Create fake/mock provider binaries
cat << 'EOF' > "$TEST_BIN/claude"
#!/usr/bin/env bash
if [[ -n "${CLEANUP_FIXTURE:-}" ]]; then
  # Put the child in a separate group within this run's session, outside the workspace.
  set -m
  (
    set +m
    cd /
    setsid sleep 30 &
    echo "$!" > "$CLEANUP_FIXTURE/descendant"
    wait
  ) &
  echo "$!" > "$CLEANUP_FIXTURE/owned"
  for ((i = 0; i < 100; i++)); do
    if [[ -f "$CLEANUP_FIXTURE/unrelated" ]]; then exit 0; fi
    sleep 0.05
  done
  exit 1
fi
sleep 0.1
echo "Mock Claude executed: $@"
echo '{"type":"result","result":"{\"outcome\":\"done\",\"summary\":\"Mock claude done\",\"changedFiles\":[],\"verification\":[{\"command\":\"test\",\"status\":\"passed\"}],\"blockers\":[],\"incomplete\":[],\"nextSteps\":[]}"}'
exit 0
EOF

cat << 'EOF' > "$TEST_BIN/agy"
#!/usr/bin/env bash
if [ "${1:-}" = "models" ]; then
  echo "gemini-3.8-flash-high     Gemini 3.8 Flash (High)"
  echo "gemini-3.1-pro-high       Gemini 3.1 Pro (High)"
  exit 0
fi
sleep 0.1
echo "Mock Antigravity executed: $@"
echo '{"type":"result","result":"{\"outcome\":\"done\",\"summary\":\"Mock agy done\",\"changedFiles\":[],\"verification\":[],\"blockers\":[],\"incomplete\":[],\"nextSteps\":[]}"}'
exit 0
EOF

cat << 'EOF' > "$TEST_BIN/codex"
#!/usr/bin/env bash
sleep 0.1
echo "Mock Codex executed: $@"
echo '{"type":"result","result":"{\"outcome\":\"done\",\"summary\":\"Mock codex done\",\"changedFiles\":[],\"verification\":[],\"blockers\":[],\"incomplete\":[],\"nextSteps\":[]}"}'
exit 0
EOF

cat << 'EOF' > "$TEST_BIN/opencode"
#!/usr/bin/env bash
if [ "${1:-}" = "models" ]; then
  echo "openai/gpt-5.6-sol"
  echo "zai-coding-plan/glm-5.3"
  echo "opencode-go/qwen3.8-max"
  exit 0
fi
sleep 0.1
echo "Mock OpenCode executed: $@"
echo '{"type":"result","result":"{\"outcome\":\"done\",\"summary\":\"Mock opencode done\",\"changedFiles\":[],\"verification\":[],\"blockers\":[],\"incomplete\":[],\"nextSteps\":[]}"}'
exit 0
EOF

chmod +x "$TEST_BIN"/*

cat << 'EOF' > "$TEST_BIN/bun"
#!/bin/sh
printf '%s\n' "$1" >> "$BUN_CALLS"
EOF
cat << 'EOF' > "$TEST_BIN/systemctl"
#!/bin/sh
exit 1
EOF
chmod +x "$TEST_BIN/bun" "$TEST_BIN/systemctl"
export BUN_CALLS="$TMP_DIR/bun-calls"
unset AGENT_RELAY_CLAUDE_MEM

export PATH="$TEST_BIN:$PATH"
export AGENT_RELAY_CLAUDE_BIN="$TEST_BIN/claude"
export AGENT_RELAY_AGY_BIN="$TEST_BIN/agy"
export AGENT_RELAY_CODEX_BIN="$TEST_BIN/codex"
export AGENT_RELAY_OPENCODE_BIN="$TEST_BIN/opencode"
export AGENT_RELAY_LOG_DIR="$TEST_LOGS"
export AGENT_RELAY_DATA_DIR="$TEST_DATA"
export AGENT_RELAY_DB_PATH="$TEST_DATA/agents.db"

PASSED=0
FAILED=0

assert_success() {
  local desc="$1"
  shift
  echo -n "Running: $desc ... "
  if "$@" >/dev/null 2>&1; then
    echo "PASS"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL"
    FAILED=$((FAILED + 1))
  fi
}

assert_output_contains() {
  local desc="$1"
  local pattern="$2"
  shift 2
  echo -n "Running: $desc ... "
  local out
  touch "$TMP_DIR/output-marker"
  out="$("$@" 2>&1 || true)"
  if { printf '%s\n' "$out"; find "$TEST_LOGS" -maxdepth 1 -type f -name '*.log' -newer "$TMP_DIR/output-marker" -exec cat {} +; } | grep -E "$pattern" >/dev/null; then
    echo "PASS"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL (expected pattern: $pattern)"
    echo "Actual output:"
    echo "$out"
    FAILED=$((FAILED + 1))
  fi
}

echo "=== Running agent-relay mock tests ==="

# Test help flags
assert_output_contains "antigravity-agent --help" "Usage:" "$REPO_DIR/antigravity-agent" --help
assert_output_contains "claude-agent --help" "Usage:" "$REPO_DIR/claude-agent" --help
assert_output_contains "codex-agent --help" "Usage:" "$REPO_DIR/codex-agent" --help
assert_output_contains "opencode-agent --help" "Usage:" "$REPO_DIR/opencode-agent" --help

# Test models commands
assert_output_contains "antigravity-agent --models" "Gemini 3.8 Flash" "$REPO_DIR/antigravity-agent" --models
assert_output_contains "opencode-agent --models" "openai/gpt-5.6-sol" "$REPO_DIR/opencode-agent" --models
assert_output_contains "codex-agent --models" "gpt" "$REPO_DIR/codex-agent" --models
assert_output_contains "claude-agent --models" "opus" "$REPO_DIR/claude-agent" --models
assert_output_contains "relay models" "codex" "$REPO_DIR/relay" models

# Test argument invocation
assert_output_contains "claude-agent argument task" "Mock claude done" "$REPO_DIR/claude-agent" "Test task"
assert_output_contains "antigravity-agent argument task" "Mock agy done" "$REPO_DIR/antigravity-agent" "Test task"
assert_output_contains "codex-agent argument task" "Mock codex done" "$REPO_DIR/codex-agent" "Test task"
assert_output_contains "opencode-agent argument task" "Mock opencode done" "$REPO_DIR/opencode-agent" "Test task"

# Test stdin invocation
assert_output_contains "claude-agent stdin task" "Mock claude done" bash -c "printf '%s\n' 'Stdin test' | '$REPO_DIR/claude-agent'"

# Test relay CLI and takeover command
assert_output_contains "relay help" "takeover" "$REPO_DIR/relay"
assert_output_contains "relay takeover help" "Usage: relay takeover" "$REPO_DIR/relay" takeover
assert_output_contains "relay opencode task" "Mock opencode done" "$REPO_DIR/relay" opencode "Complete testing"

cleanup_owns_processes() (
  mkdir "$TMP_DIR/cleanup"
  cd "$TMP_DIR/cleanup"
  export CLEANUP_FIXTURE="$PWD"
  local unrelated_pid='' owned_pid='' descendant_pid=''
  trap '[[ -z "$unrelated_pid" ]] || kill "$unrelated_pid" 2>/dev/null || true
        [[ -z "$descendant_pid" ]] || kill "$descendant_pid" 2>/dev/null || true
        [[ -z "$owned_pid" ]] || kill "$owned_pid" 2>/dev/null || true' EXIT
  "$REPO_DIR/claude-agent" "Test process ownership" > /dev/null 2>&1 &
  local wrapper_pid=$!
  for ((i = 0; i < 100; i++)); do
    [[ -s owned && -s descendant ]] && break
    sleep 0.05
  done
  read -r owned_pid < owned || return 1
  read -r descendant_pid < descendant || return 1
  kill -0 "$owned_pid" "$descendant_pid" || return 1
  sleep 30 &
  unrelated_pid=$!
  touch unrelated
  wait "$wrapper_pid" || return 1
  kill -0 "$unrelated_pid" && ! ps -o stat= -p "$owned_pid,$descendant_pid" | grep -q '^[^Z]'
)

if [[ -d /proc && $(command -v setsid) ]]; then
  # Keep the ownership fixture's result out of the normal mock payload assertions.
  mkdir "$TMP_DIR/cleanup-logs"
  AGENT_RELAY_LOG_DIR="$TMP_DIR/cleanup-logs" assert_success \
    "cleanup reaps the run child and preserves an unrelated workspace process" cleanup_owns_processes
fi

assert_success "claude-mem ingestion is off by default" test ! -e "$BUN_CALLS"
rm -f "$BUN_CALLS"
assert_output_contains "run with claude-mem enabled" "Mock claude done" \
  env AGENT_RELAY_CLAUDE_MEM=1 "$REPO_DIR/claude-agent" "Test claude-mem opt-in"
assert_success "claude-mem opt-in invokes the ingestion script" \
  grep -Fx "$REPO_DIR/scripts/ingest-to-claude-mem.js" "$BUN_CALLS"

# MCP hosts can start agent-relay with a PATH that lacks the provider's install
# dir (for example nvm's bin). Resolve common locations, and when the CLI is
# truly missing, fail with a clear message instead of systemd-run's
# "Failed to find executable".
provider_path_fixture() (
  local home="$TMP_DIR/home-$1" bin="$TMP_DIR/minbin-$1"
  mkdir -p "$home" "$bin" "$TMP_DIR/resolve-logs-$1"
  for tool in "$TEST_BIN"/*; do
    case "$(basename "$tool")" in codex|claude|opencode|agy) ;; *) ln -s "$tool" "$bin/" ;; esac
  done
  ln -s "$(command -v node)" "$bin/node"
  if [ "$1" = nvm ]; then
    mkdir -p "$home/.nvm/versions/node/v99.0.0/bin"
    cp "$TEST_BIN/codex" "$home/.nvm/versions/node/v99.0.0/bin/codex"
  fi
  cd "$TMP_DIR/cleanup" 2>/dev/null || cd "$TMP_DIR"
  env -u AGENT_RELAY_CODEX_BIN -u SUBAGENT_CODEX_BIN -u NVM_BIN HOME="$home" \
    PATH="$bin:/usr/bin:/bin" AGENT_RELAY_LOG_DIR="$TMP_DIR/resolve-logs-$1" \
    "$REPO_DIR/codex-agent" "Test provider resolution" 2>&1
  echo "exit=$?"
  cat "$TMP_DIR/resolve-logs-$1"/*.log 2>/dev/null
)
assert_output_contains "codex-agent finds codex in nvm when PATH lacks it" "Mock codex done" \
  provider_path_fixture nvm
assert_output_contains "codex-agent explains a missing codex CLI" \
  "cannot find the codex CLI.*AGENT_RELAY_CODEX_BIN" provider_path_fixture missing
assert_output_contains "a missing codex CLI fails the run with exit 127" "exit=127" \
  provider_path_fixture missing2

assert_output_contains "relay opencode --model sets OPENCODE_MODEL instead of leaking into prompt" \
  "model=openai/gpt-6.2-sol" "$REPO_DIR/relay" opencode --model openai/gpt-6.2-sol "Test model flag"

# systemd-run expands ${VAR} (and standalone $VAR words) in the command line,
# so a prompt quoting code such as `${wanted}` reached the provider as ``.
# Fake systemd units that behave like systemd 255 and like an older systemd
# without --expand-environment, and check the provider sees the prompt intact.
systemd_expand_fixture() (
  supports="$1"
  bin="$TMP_DIR/sdbin-$supports"
  mkdir -p "$bin" "$TMP_DIR/sd-logs-$supports"
  printf '#!/bin/sh\nexit 0\n' > "$bin/systemctl"
  cat > "$bin/systemd-run" <<'EOF'
#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
if (args[0] === '--help') {
  if (process.env.FAKE_SD_EXPAND === '1') console.log('     --expand-environment=BOOL    Control expansion of environment variables');
  process.exit(0);
}
let expand = true; const rest = [];
for (const a of args) {
  if (a === '--expand-environment=no') expand = false;
  else if (rest.length || !a.startsWith('-')) rest.push(a);
}
const out = expand ? rest.map(a => a.replace(/\$\$|\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, m => m === '$$' ? '$' : (process.env[m.slice(2, -1)] || ''))) : rest;
const r = spawnSync(out[0], out.slice(1), { stdio: 'inherit' });
process.exit(r.status ?? 1);
EOF
  cat > "$bin/codex" <<'EOF'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in *'Quote <<'*)
  printf 'SEEN:%s\n' "$(printf '%s\n' "$a" | grep 'Quote <<')"
  printf '%s\n' "$a" | grep -q '^-dash line \${y}$' && echo 'SEEN-DASH'
  printf '%s\n' "$a" | grep -q '^Tail \$\$ \${z}$' && echo 'SEEN-TAIL'
  ;;
esac; done
echo '{"type":"result","result":"{\"outcome\":\"done\",\"summary\":\"ok\",\"changedFiles\":[],\"verification\":[],\"blockers\":[],\"incomplete\":[],\"nextSteps\":[]}"}'
EOF
  chmod +x "$bin/systemctl" "$bin/systemd-run" "$bin/codex"
  cd "$TMP_DIR/cleanup" 2>/dev/null || cd "$TMP_DIR"
  FAKE_SD_EXPAND="$supports" PATH="$bin:$PATH" AGENT_RELAY_CODEX_BIN="$bin/codex" AGENT_RELAY_LOG_DIR="$TMP_DIR/sd-logs-$supports" \
    "$REPO_DIR/codex-agent" 'Quote <<A ${wanted} B `${x}` C $HOME D $$E>>
-dash line ${y}
Tail $$ ${z}

' 2>&1
)
assert_output_contains "systemd-run keeps \${...} in prompts (systemd with --expand-environment)" \
  'SEEN:Quote <<A \${wanted} B `\${x}` C \$HOME D \$\$E>>' systemd_expand_fixture 1
assert_output_contains "systemd-run keeps \${...} in prompts (older systemd, escaped)" \
  'SEEN:Quote <<A \${wanted} B `\${x}` C \$HOME D \$\$E>>' systemd_expand_fixture 0
for sd_mode in 1 0; do
  # Trailing newlines are trimmed earlier, by agent_prompt's command substitution.
  for sd_mark in SEEN-DASH SEEN-TAIL; do
    assert_output_contains "systemd-run keeps multi-line prompts intact ($sd_mark, mode $sd_mode)" "$sd_mark" systemd_expand_fixture "$sd_mode"
  done
done

# Test log file creation
assert_success "all runs persist result payloads" node --input-type=module -e '
  import fs from "node:fs";
  import assert from "node:assert/strict";
  const dir = process.env.AGENT_RELAY_LOG_DIR;
  const logs = fs.readdirSync(dir).filter(f => f.endsWith(".log"));
  assert.ok(logs.length >= 4);
  for (const log of logs) {
    const done = JSON.parse(fs.readFileSync(`${dir}/${log.replace(/\.log$/, ".done")}`, "utf8"));
    assert.equal(done.exitCode, 0);
    assert.equal(done.result.outcome, "done");
    assert.match(done.result.summary, /^Mock /);
    assert.ok(Array.isArray(done.result.verification));
  }
'
log_count=$(find "$TEST_LOGS" -type f -name "*.log" | wc -l)
echo -n "Verifying run logs were written ($log_count found) ... "
if [ "$log_count" -ge 4 ]; then
  echo "PASS"
  PASSED=$((PASSED + 1))
else
  echo "FAIL"
  FAILED=$((FAILED + 1))
fi

echo ""
echo "=== Test Summary ==="
echo "Passed: $PASSED"
echo "Failed: $FAILED"

if [ "$FAILED" -gt 0 ]; then
  exit 1
fi
