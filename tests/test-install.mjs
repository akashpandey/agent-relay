import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { readLaunchConfirmSkips } from '../scripts/launch-confirm.mjs';

const execFileAsync = promisify(execFile);

const root = path.resolve(import.meta.dirname, '..');
const cli = path.join(root, 'scripts', 'agent-cli.mjs');

function testEnv(providers = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-install-'));
  const home = path.join(dir, 'home');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  for (const command of ['sh', 'dirname', 'mkdir', 'ln', 'readlink', 'realpath', 'rm', 'mv']) {
    const found = spawnSync('sh', ['-c', `command -v ${command}`], { encoding: 'utf8' }).stdout.trim();
    if (found) fs.symlinkSync(found, path.join(bin, command));
  }
  for (const provider of providers) {
    const script = provider === 'hermes' ? FAKE_HERMES : '#!/bin/sh\nexit 0\n';
    fs.writeFileSync(path.join(bin, provider), script, { mode: 0o755 });
  }
  // Never let a developer's real HERMES_HOME leak into fixtures: install-skill
  // and uninstall would otherwise touch the real Hermes skills directory.
  const env = { ...process.env, HOME: home, PATH: bin };
  delete env.HERMES_HOME;
  return { dir, home, bin, env };
}

// Stateful stand-in for the `hermes mcp get|add|remove` CLI. Like the real CLI,
// add/remove only persist when stdin answers the confirmation prompt with "y";
// FAKE_HERMES_ADD_NOOP=1 simulates an add that never saves (cancelled prompt).
const FAKE_HERMES = `#!/bin/sh
state="$HOME/.fake-hermes-mcp"
echo "$*" >> "$HOME/.fake-hermes-calls"
[ "$1" = mcp ] || exit 0
action="$2"; name="$3"
has() {
  [ -f "$state" ] && while IFS= read -r line; do [ "$line" = "$name" ] && return 0; done < "$state"
  return 1
}
case "$action" in
  get) has && exit 0; echo "Server '$name' not found in config."; exit 1 ;;
  add)
    IFS= read -r answer || answer=
    if [ "$answer" != y ] || [ "\${FAKE_HERMES_ADD_NOOP:-0}" = 1 ]; then echo Cancelled.; exit 0; fi
    has || echo "$name" >> "$state"; exit 0 ;;
  remove)
    IFS= read -r answer || answer=
    [ "$answer" = y ] || exit 0
    : > "$state.tmp"
    while IFS= read -r line; do [ "$line" = "$name" ] || echo "$line" >> "$state.tmp"; done < "$state"
    mv "$state.tmp" "$state"; exit 0 ;;
esac
exit 0
`;

function hermesCalls(home) {
  const file = path.join(home, '.fake-hermes-calls');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
}

function hermesHasRelay(home) {
  const file = path.join(home, '.fake-hermes-mcp');
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8').split('\n').includes('agent-relay');
}

function runInstall(env, extraArgs = []) {
  return spawnSync(process.execPath, [cli, 'install', '--no-dashboard', ...extraArgs], { env, encoding: 'utf8' });
}

test('relay install skips MCP setup when no provider CLIs are present', () => {
  const fixture = testEnv();
  try {
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    for (const provider of ['opencode', 'agy', 'claude', 'codex', 'hermes']) assert.match(result.stdout, new RegExp(`${provider}: not found on PATH, skipped`));
    assert.doesNotMatch(result.stdout, /\x1b/);
    assert.match(result.stdout, /Next steps:\n\s*See docs\/GETTING_STARTED\.md/);
    // Hermes is absent (no CLI, no ~/.hermes): never create its skills directory.
    assert.equal(fs.existsSync(path.join(fixture.home, '.hermes')), false);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.local', 'bin', 'relay')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.codex', 'skills', 'agent-relay')).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude.json')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.codex', 'config.toml')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay uninstall only stops the dashboard from this install', { skip: process.platform !== 'linux' }, () => {
  const fixture = testEnv();
  const calls = path.join(fixture.dir, 'stop-calls');
  const preload = path.join(fixture.dir, 'fake-proc.cjs');
  const dashboard = path.join(root, 'dashboard', 'server.js');
  try {
    // Stub process enumeration and signals; even the old broad pkill is a fake.
    fs.writeFileSync(path.join(fixture.bin, 'pkill'),
      `#!/bin/sh\nprintf 'pkill %s\\n' "$*" >> '${calls}'\n`, { mode: 0o755 });
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const { readdirSync, readFileSync } = fs;
      fs.readdirSync = (dir, ...args) => dir === '/proc' ? ['100', '200', '300'] : readdirSync(dir, ...args);
      const files = {
        '/proc/100/cmdline': ['node', ${JSON.stringify(dashboard)}],
        '/proc/200/cmdline': ['node', '/other/dashboard/server.js'],
        '/proc/300/cmdline': ['node', '/other/server.js', ${JSON.stringify(dashboard)}],
      };
      fs.readFileSync = (file, ...args) => files[file] ? files[file].join('\\0') + '\\0' : readFileSync(file, ...args);
      process.kill = (pid, signal) => fs.appendFileSync(${JSON.stringify(calls)}, pid + ' ' + signal + '\\n');
    `);
    const env = { ...fixture.env, NODE_OPTIONS: `--require=${preload}` };
    delete env.AGENT_RELAY_SKIP_STOP_DASHBOARD;
    const result = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(calls, 'utf8'), '100 SIGTERM\n');
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install configures all detected providers idempotently', () => {
  const fixture = testEnv(['opencode', 'agy', 'claude', 'codex', 'hermes']);
  try {
    const first = runInstall(fixture.env);
    const second = runInstall(fixture.env);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(second.status, 0, second.stderr);
    for (const provider of ['opencode', 'agy', 'claude', 'codex', 'hermes']) assert.match(second.stdout, new RegExp(`${provider}: skill\\+bin ok, mcp registered`));
    assert.doesNotMatch(second.stdout, /\x1b/);
    assert.match(second.stdout, /Next steps:\n\s*Open OpenCode \(restart it if already open\) and ask:\n\s*"Use agent-relay to have Antigravity review this repository and summarize key features\."/);

    const claude = JSON.parse(fs.readFileSync(path.join(fixture.home, '.claude.json')));
    const opencode = JSON.parse(fs.readFileSync(path.join(fixture.home, '.config', 'opencode', 'opencode.json')));
    const agy = JSON.parse(fs.readFileSync(path.join(fixture.home, '.gemini', 'config', 'mcp_config.json')));
    const codex = fs.readFileSync(path.join(fixture.home, '.codex', 'config.toml'), 'utf8');
    assert.equal(Object.keys(claude.mcpServers).filter(key => key === 'agent-relay').length, 1);
    assert.equal(Object.keys(opencode.mcp).filter(key => key === 'agent-relay').length, 1);
    assert.equal(Object.keys(agy.mcpServers).filter(key => key === 'agent-relay').length, 1);
    assert.equal((codex.match(/\[mcp_servers\.agent_relay\]/g) || []).length, 1);
    // Hermes: registered once via `hermes mcp add` with the stable ~/.local/bin path; re-install only checks.
    assert.equal(hermesHasRelay(fixture.home), true);
    const adds = hermesCalls(fixture.home).filter(call => call.startsWith('mcp add'));
    assert.deepEqual(adds, [`mcp add agent-relay --command ${path.join(fixture.home, '.local', 'bin', 'agent-relay-mcp')}`]);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.hermes', 'skills', 'agent-relay')).isSymbolicLink(), true);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('install-skill is quiet, succeeds without providers, and does not touch MCP or dashboard', () => {
  const fixture = testEnv();
  const dashboardMarker = path.join(fixture.dir, 'dashboard-ran');
  fs.writeFileSync(path.join(fixture.bin, 'docker'), `#!/bin/sh\ntouch "${dashboardMarker}"\n`, { mode: 0o755 });
  try {
    const result = spawnSync(path.join(root, 'install-skill'), ['--quiet'], {
      env: fixture.env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    assert.equal(fs.lstatSync(path.join(fixture.home, '.local', 'bin', 'relay')).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude.json')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.codex', 'config.toml')), false);
    assert.equal(fs.existsSync(dashboardMarker), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install skips the SessionStart hook non-interactively by default', () => {
  const fixture = testEnv(['claude']);
  try {
    fs.mkdirSync(path.join(fixture.home, '.claude'), { recursive: true });
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /hooks \(Claude Code\): skipped \(non-interactive\)/);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'settings.json')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install --hooks registers the SessionStart hook idempotently', () => {
  const fixture = testEnv(['claude']);
  try {
    fs.mkdirSync(path.join(fixture.home, '.claude'), { recursive: true });
    const first = runInstall(fixture.env, ['--hooks']);
    const second = runInstall(fixture.env, ['--hooks']);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /hooks \(Claude Code\): registered/);
    assert.match(second.stdout, /hooks \(Claude Code\): already installed/);

    const settings = JSON.parse(fs.readFileSync(path.join(fixture.home, '.claude', 'settings.json')));
    assert.equal(settings.hooks.SessionStart.length, 1);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install --no-hooks never writes settings.json', () => {
  const fixture = testEnv(['claude']);
  try {
    fs.mkdirSync(path.join(fixture.home, '.claude'), { recursive: true });
    const result = runInstall(fixture.env, ['--no-hooks']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /hooks \(Claude Code\): skipped$/m);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'settings.json')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});



test('unreadable existing config is reported, not overwritten', () => {
  const fixture = testEnv(['claude']);
  try {
    fs.writeFileSync(path.join(fixture.home, '.claude.json'), '{not valid json');
    const result = runInstall(fixture.env);
    // Install exits 1: config could not be updated safely (process.exitCode set).
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stderr, /✗ Claude Code: .*not overwriting/);
    // The user's file is preserved byte-for-byte.
    assert.equal(fs.readFileSync(path.join(fixture.home, '.claude.json'), 'utf8'), '{not valid json');
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('AGENT_RELAY_SELECTED_PROVIDERS restricts MCP registration and skill symlinks to the selected harnesses', () => {
  const fixture = testEnv(['opencode', 'claude']);
  const env = { ...fixture.env, AGENT_RELAY_SELECTED_PROVIDERS: 'opencode' };
  try {
    const result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /opencode: skill\+bin ok, mcp registered/);
    // Providers excluded by the harness selection are treated as not detected.
    assert.match(result.stdout, /claude: not found on PATH, skipped/);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude.json')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'skills', 'agent-relay')), false);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.config', 'opencode', 'skills', 'agent-relay')).isSymbolicLink(), true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.home, '.config', 'opencode', 'opencode.json'))).mcp['agent-relay'].enabled, true);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('empty AGENT_RELAY_SELECTED_PROVIDERS skips all providers and skill symlinks', () => {
  const fixture = testEnv(['opencode', 'claude']);
  const env = { ...fixture.env, AGENT_RELAY_SELECTED_PROVIDERS: '' };
  try {
    const result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /opencode: not found on PATH, skipped/);
    assert.match(result.stdout, /claude: not found on PATH, skipped/);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude.json')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'skills', 'agent-relay')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.config', 'opencode', 'skills', 'agent-relay')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('install-skill backs up a real (non-symlink) directory instead of deleting it', () => {
  const fixture = testEnv();
  const target = path.join(fixture.home, '.codex', 'skills', 'agent-relay');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'custom-notes.md'), 'user content', 'utf8');
  try {
    const result = spawnSync(path.join(root, 'install-skill'), [], { env: fixture.env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout || '', /Backed up non-symlink directory/);
    assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(target + '.pre-relay-backup', 'custom-notes.md'), 'utf8'), 'user content');
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install detects opencode in ~/.opencode/bin even when not on PATH', () => {
  const fixture = testEnv();
  const opencodeBinDir = path.join(fixture.home, '.opencode', 'bin');
  fs.mkdirSync(opencodeBinDir, { recursive: true });
  fs.writeFileSync(path.join(opencodeBinDir, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  try {
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /opencode: skill\+bin ok, mcp registered/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.home, '.config', 'opencode', 'opencode.json'))).mcp['agent-relay'].enabled, true);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install registers Antigravity where agy reads MCP servers and keeps the owner env', () => {
  const fixture = testEnv(['agy']);
  try {
    // Current Antigravity CLI reads only ~/.gemini/config/mcp_config.json.
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, 'mcp_config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ mcpServers: {
      keepme: { command: '/bin/keep' },
      'agent-relay': { command: '/old/agent-relay-mcp', args: ['--stale'], url: 'https://example.invalid/mcp', headers: { Authorization: 'x' }, env: { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' } },
    } }));
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Configured Antigravity CLI \(~\/\.gemini\/config\/mcp_config\.json\)/);
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.mcpServers['agent-relay'].command, path.join(fixture.home, '.local', 'bin', 'agent-relay-mcp'));
    assert.deepEqual(cfg.mcpServers['agent-relay'].env, { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' }, 'reinstall must not drop the owner opt-in');
    assert.deepEqual(Object.keys(cfg.mcpServers['agent-relay']).sort(), ['command', 'env'], 'transport fields are rebuilt, not copied');
    assert.equal(cfg.mcpServers.keepme.command, '/bin/keep');
    assert.equal(fs.existsSync(path.join(fixture.home, '.gemini', 'antigravity-cli', 'mcp_config.json')), false, 'no new entry in the file agy ignores');
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install carries Antigravity env and disabled over from the legacy file', () => {
  const fixture = testEnv(['agy']);
  try {
    const legacyDir = path.join(fixture.home, '.gemini', 'antigravity-cli');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'mcp_config.json'), JSON.stringify({ mcpServers: {
      'agent-relay': { command: '/old/agent-relay-mcp', env: { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' }, disabled: true },
    } }));
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    const cfg = JSON.parse(fs.readFileSync(path.join(fixture.home, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.deepEqual(cfg.mcpServers['agent-relay'], {
      command: path.join(fixture.home, '.local', 'bin', 'agent-relay-mcp'),
      env: { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' },
      disabled: true,
    });
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install refuses an Antigravity config whose server map is not an object', () => {
  const fixture = testEnv(['agy']);
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, 'mcp_config.json');
    const original = JSON.stringify({ mcpServers: [{ command: '/bin/keep' }] });
    fs.writeFileSync(cfgPath, original);
    const result = runInstall(fixture.env);
    assert.match(result.stdout + result.stderr, /mcpServers is not a JSON object; not overwriting/);
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), original);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay uninstall reports both Antigravity files and survives a malformed one', () => {
  const fixture = testEnv(['agy']);
  const env = { ...fixture.env, AGENT_RELAY_SKIP_STOP_DASHBOARD: '1' };
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    const legacyDir = path.join(fixture.home, '.gemini', 'antigravity-cli');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { 'agent-relay': { command: '/x' } } }));
    fs.writeFileSync(path.join(legacyDir, 'mcp_config.json'), JSON.stringify({ mcpServers: null }));
    fs.chmodSync(path.join(cfgDir, 'mcp_config.json'), 0o600);
    const removed = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env, encoding: 'utf8' });
    assert.equal(removed.status, 0, removed.stderr);
    assert.match(removed.stdout, /MCP \(agy\): removed; .*antigravity-cli\/mcp_config\.json skipped \(mcpServers is not a JSON object\)/);
    const cfg = JSON.parse(fs.readFileSync(path.join(cfgDir, 'mcp_config.json'), 'utf8'));
    assert.equal('agent-relay' in cfg.mcpServers, false);
    assert.equal(fs.statSync(path.join(cfgDir, 'mcp_config.json')).mode & 0o777, 0o600, 'rewrite keeps the file mode');
    assert.deepEqual(fs.readdirSync(cfgDir).filter(name => name.includes('.tmp')), []);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install prefers the current Antigravity entry over the legacy one', () => {
  const fixture = testEnv(['agy']);
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    const legacyDir = path.join(fixture.home, '.gemini', 'antigravity-cli');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { 'agent-relay': { command: '/cur', env: { A: '1' }, disabled: false } } }));
    fs.writeFileSync(path.join(legacyDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { 'agent-relay': { command: '/old', env: { B: '1' }, disabled: true } } }));
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    const cfg = JSON.parse(fs.readFileSync(path.join(cfgDir, 'mcp_config.json'), 'utf8'));
    assert.deepEqual(cfg.mcpServers['agent-relay'], { command: path.join(fixture.home, '.local', 'bin', 'agent-relay-mcp'), env: { A: '1' }, disabled: false });
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install refuses an Antigravity config with mcpServers set to null', () => {
  const fixture = testEnv(['agy']);
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, 'mcp_config.json');
    fs.writeFileSync(cfgPath, '{"mcpServers":null}');
    const result = runInstall(fixture.env);
    assert.match(result.stdout + result.stderr, /mcpServers is not a JSON object; not overwriting/);
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), '{"mcpServers":null}');
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay uninstall still cleans the legacy Antigravity file when the current one cannot be written', { skip: process.getuid?.() === 0 }, () => {
  const fixture = testEnv(['agy']);
  const env = { ...fixture.env, AGENT_RELAY_SKIP_STOP_DASHBOARD: '1' };
  const cfgDir = path.join(fixture.home, '.gemini', 'config');
  try {
    const legacyDir = path.join(fixture.home, '.gemini', 'antigravity-cli');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(legacyDir, { recursive: true });
    const cfgPath = path.join(cfgDir, 'mcp_config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ mcpServers: { 'agent-relay': { command: '/x' } } }));
    fs.chmodSync(cfgPath, 0o444);
    fs.writeFileSync(path.join(legacyDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { 'agent-relay': { command: '/old' } } }));
    const removed = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env, encoding: 'utf8' });
    assert.equal(removed.status, 0, removed.stderr);
    assert.match(removed.stdout, /MCP \(agy\): removed; .*config\/mcp_config\.json skipped \(write failed/);
    const legacy = JSON.parse(fs.readFileSync(path.join(legacyDir, 'mcp_config.json'), 'utf8'));
    assert.equal('agent-relay' in legacy.mcpServers, false);
  } finally {
    try { fs.chmodSync(path.join(cfgDir, 'mcp_config.json'), 0o644); } catch {}
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install updates a symlinked Antigravity config through the link', () => {
  const fixture = testEnv(['agy']);
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    const dotfiles = path.join(fixture.home, 'dotfiles');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(dotfiles, { recursive: true });
    const real = path.join(dotfiles, 'agy-mcp.json');
    fs.writeFileSync(real, JSON.stringify({ mcpServers: { keepme: { command: '/bin/keep' } } }));
    fs.chmodSync(real, 0o600);
    fs.symlinkSync(real, path.join(cfgDir, 'mcp_config.json'));
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.lstatSync(path.join(cfgDir, 'mcp_config.json')).isSymbolicLink(), true, 'the link is kept');
    const cfg = JSON.parse(fs.readFileSync(real, 'utf8'));
    assert.ok(cfg.mcpServers['agent-relay']);
    assert.ok(cfg.mcpServers.keepme);
    assert.equal(fs.statSync(real).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dotfiles).filter(name => name.includes('.tmp')), []);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install leaves a dangling Antigravity config symlink alone', () => {
  const fixture = testEnv(['agy']);
  try {
    const cfgDir = path.join(fixture.home, '.gemini', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    const link = path.join(cfgDir, 'mcp_config.json');
    fs.symlinkSync(path.join(fixture.home, 'missing', 'agy-mcp.json'), link);
    const result = runInstall(fixture.env);
    assert.match(result.stdout + result.stderr, /symlink to a missing file; not overwriting/);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install creates a new Antigravity config with the umask mode', () => {
  const fixture = testEnv(['agy']);
  try {
    fs.mkdirSync(path.join(fixture.home, '.gemini'), { recursive: true });
    const result = spawnSync('/bin/sh', ['-c', `umask 077; exec "${process.execPath}" "${cli}" install --no-dashboard`], { env: fixture.env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const cfgPath = path.join(fixture.home, '.gemini', 'config', 'mcp_config.json');
    assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay uninstall removes symlinks, MCP entries, and hooks while preserving unrelated config', () => {
  const fixture = testEnv(['opencode', 'agy', 'claude', 'codex', 'hermes']);
  const env = { ...fixture.env, AGENT_RELAY_SKIP_STOP_DASHBOARD: '1' };
  try {
    fs.mkdirSync(path.join(fixture.home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(fixture.home, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(fixture.home, '.config', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(fixture.home, '.gemini', 'antigravity-cli'), { recursive: true });
    // Pre-populate unrelated MCP servers & hooks to ensure uninstall preserves them
    fs.writeFileSync(path.join(fixture.home, '.claude.json'), JSON.stringify({ mcpServers: { keepme: { command: '/bin/keep' } } }));
    fs.writeFileSync(path.join(fixture.home, '.claude', 'settings.json'), JSON.stringify({
      hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo keep' }] }] },
    }));
    fs.writeFileSync(path.join(fixture.home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ mcp: { keepme: { type: 'local' } } }));
    fs.writeFileSync(path.join(fixture.home, '.gemini', 'antigravity-cli', 'mcp_config.json'), JSON.stringify({ mcpServers: { keepme: { command: '/bin/keep' } } }));
    // An entry left in the legacy file by an older agent-relay install must be removed too.
    fs.writeFileSync(path.join(fixture.home, '.gemini', 'antigravity-cli', 'mcp_config.json'), JSON.stringify({ mcpServers: { keepme: { command: '/bin/keep' }, 'agent-relay': { command: '/old/agent-relay-mcp' } } }));
    fs.mkdirSync(path.join(fixture.home, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(path.join(fixture.home, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { keepcurrent: { command: '/bin/keep' } } }));
    fs.writeFileSync(path.join(fixture.home, '.codex', 'config.toml'), '[mcp_servers.keepme]\ncommand = "/bin/keep"\n');
    // Also create a real skill dir that install-skill will back up and uninstall should restore
    const codexSkill = path.join(fixture.home, '.codex', 'skills', 'agent-relay');
    fs.mkdirSync(codexSkill, { recursive: true });
    fs.writeFileSync(path.join(codexSkill, 'mine.md'), 'keep', 'utf8');

    const installed = runInstall(env, ['--hooks']);
    assert.equal(installed.status, 0, installed.stderr);

    // Dry run should not modify anything
    const dry = spawnSync(process.execPath, [cli, 'uninstall', '--dry-run'], { env, encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Uninstall summary \(dry run\)/);
    assert.match(dry.stdout, /MCP \(hermes\): would remove/);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.local', 'bin', 'relay')).isSymbolicLink(), true);
    assert.equal(hermesHasRelay(fixture.home), true);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.hermes', 'skills', 'agent-relay')).isSymbolicLink(), true);

    // Real uninstall (without --purge keeps ~/.config/agent-relay)
    const removed = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env, encoding: 'utf8' });
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(path.join(fixture.home, '.local', 'bin', 'relay')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'skills', 'agent-relay')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.hermes', 'skills', 'agent-relay')), false);
    assert.equal(hermesHasRelay(fixture.home), false);
    assert.match(removed.stdout, /MCP \(hermes\): removed/);
    // Backup restored for codex skill dir
    assert.equal(fs.lstatSync(codexSkill).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(path.join(codexSkill, 'mine.md'), 'utf8'), 'keep');
    // Unrelated MCP entries & hooks preserved; agent-relay entries removed
    const claudeCfg = JSON.parse(fs.readFileSync(path.join(fixture.home, '.claude.json'), 'utf8'));
    assert.equal('agent-relay' in claudeCfg.mcpServers, false);
    assert.equal(claudeCfg.mcpServers.keepme.command, '/bin/keep');
    const claudeSettings = JSON.parse(fs.readFileSync(path.join(fixture.home, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeSettings.hooks.SessionStart.length, 1);
    assert.equal(claudeSettings.hooks.SessionStart[0].hooks[0].command, 'echo keep');
    const opencodeCfg = JSON.parse(fs.readFileSync(path.join(fixture.home, '.config', 'opencode', 'opencode.json'), 'utf8'));
    assert.equal('agent-relay' in opencodeCfg.mcp, false);
    assert.ok(opencodeCfg.mcp.keepme);
    const agyCfg = JSON.parse(fs.readFileSync(path.join(fixture.home, '.gemini', 'antigravity-cli', 'mcp_config.json'), 'utf8'));
    assert.equal('agent-relay' in agyCfg.mcpServers, false);
    assert.ok(agyCfg.mcpServers.keepme);
    const agyCurrent = JSON.parse(fs.readFileSync(path.join(fixture.home, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.equal('agent-relay' in agyCurrent.mcpServers, false);
    assert.ok(agyCurrent.mcpServers.keepcurrent);
    assert.match(removed.stdout, /MCP \(agy\): removed/);
    const codexToml = fs.readFileSync(path.join(fixture.home, '.codex', 'config.toml'), 'utf8');
    assert.doesNotMatch(codexToml, /mcp_servers\.agent_relay/);
    assert.match(codexToml, /\[mcp_servers\.keepme\]/);
    // Config dir kept without --purge
    assert.equal(fs.existsSync(path.join(fixture.home, '.config', 'agent-relay')), true);

    // --purge removes ~/.config/agent-relay
    const purged = spawnSync(process.execPath, [cli, 'uninstall', '--purge', '--yes'], { env, encoding: 'utf8' });
    assert.equal(purged.status, 0, purged.stderr);
    assert.equal(fs.existsSync(path.join(fixture.home, '.config', 'agent-relay')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install reports a Hermes registration that did not persist as failed', () => {
  const fixture = testEnv(['claude', 'hermes']);
  const env = { ...fixture.env, FAKE_HERMES_ADD_NOOP: '1' };
  try {
    const result = runInstall(env);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /hermes: skill\+bin ok, mcp failed: /);
    assert.match(result.stdout, /claude: skill\+bin ok, mcp registered/);
    assert.equal(hermesHasRelay(fixture.home), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay install links the Hermes skill under HERMES_HOME when set', () => {
  const fixture = testEnv(['hermes']);
  const hermesHome = path.join(fixture.dir, 'custom-hermes');
  const env = { ...fixture.env, HERMES_HOME: hermesHome };
  try {
    const result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.lstatSync(path.join(hermesHome, 'skills', 'agent-relay')).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(fixture.home, '.hermes')), false);

    const removed = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env: { ...env, AGENT_RELAY_SKIP_STOP_DASHBOARD: '1' }, encoding: 'utf8' });
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(path.join(hermesHome, 'skills', 'agent-relay')), false);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('Hermes alone is registered but next steps ask for a provider CLI to delegate to', () => {
  const fixture = testEnv(['hermes']);
  try {
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /hermes: skill\+bin ok, mcp registered/);
    assert.match(result.stdout, /Next steps:\n\s*Hermes Agent is connected, but no provider CLI was found/);
    assert.doesNotMatch(result.stdout, /to have Hermes Agent review/);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('Hermes is never suggested as the delegation target', () => {
  const fixture = testEnv(['claude', 'hermes']);
  try {
    const result = runInstall(fixture.env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Open Claude Code \(restart it if already open\) and ask:\n\s*"Use agent-relay to have Claude Code review/);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('AGENT_RELAY_SELECTED_PROVIDERS=hermes registers only Hermes', () => {
  const fixture = testEnv(['claude', 'hermes']);
  const env = { ...fixture.env, AGENT_RELAY_SELECTED_PROVIDERS: 'hermes' };
  try {
    const result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /hermes: skill\+bin ok, mcp registered/);
    assert.match(result.stdout, /claude: not found on PATH, skipped/);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude.json')), false);
    assert.equal(fs.existsSync(path.join(fixture.home, '.claude', 'skills', 'agent-relay')), false);
    assert.equal(fs.lstatSync(path.join(fixture.home, '.hermes', 'skills', 'agent-relay')).isSymbolicLink(), true);
  } finally {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('relay --version prints package version and relay update --check compares against registry', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ver = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.equal(ver.status, 0, ver.stderr);
  assert.equal(ver.stdout.trim(), `agent-relay v${pkg.version}`);

  const shortVer = spawnSync(process.execPath, [cli, '-v'], { encoding: 'utf8' });
  assert.equal(shortVer.status, 0, shortVer.stderr);
  assert.equal(shortVer.stdout.trim(), `agent-relay v${pkg.version}`);

  let servedVersion = pkg.version;
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ version: servedVersion }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const registryUrl = `http://127.0.0.1:${port}/latest`;
  try {
    const upToDate = await execFileAsync(process.execPath, [cli, 'update', '--check'], {
      env: { ...process.env, AGENT_RELAY_NPM_REGISTRY_URL: registryUrl },
      encoding: 'utf8',
    });
    assert.match(upToDate.stdout, /is up to date/);

    servedVersion = '99.0.0';
    const outdated = await execFileAsync(process.execPath, [cli, 'update', '--check'], {
      env: { ...process.env, AGENT_RELAY_NPM_REGISTRY_URL: registryUrl },
      encoding: 'utf8',
    });
    assert.ok(outdated.stdout.includes(`Update available: v${pkg.version} -> v99.0.0`), outdated.stdout);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

const SKIP = 'AGENT_RELAY_SKIP_LAUNCH_CONFIRM';
const ALL = ['opencode', 'agy', 'claude', 'codex', 'hermes'];
const configPaths = home => ({
  claude: path.join(home, '.claude.json'),
  opencode: path.join(home, '.config', 'opencode', 'opencode.json'),
  agy: path.join(home, '.gemini', 'config', 'mcp_config.json'),
  codex: path.join(home, '.codex', 'config.toml'),
});
const readText = file => fs.readFileSync(file, 'utf8');
const readJson = file => JSON.parse(readText(file));
function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
}
function withFixture(providers, fn) {
  const fixture = testEnv(providers);
  fixture.paths = configPaths(fixture.home);
  try { return fn(fixture); } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
}
const relayEntry = paths => ({
  claude: readJson(paths.claude).mcpServers['agent-relay'],
  opencode: readJson(paths.opencode).mcp['agent-relay'],
  agy: readJson(paths.agy).mcpServers['agent-relay'],
});
const skipsOn = paths => {
  const entry = relayEntry(paths);
  return [
    entry.claude.env?.[SKIP] === '1' && 'claude',
    readText(paths.codex).includes(SKIP) && 'codex',
    entry.opencode.environment?.[SKIP] === '1' && 'opencode',
    entry.agy.env?.[SKIP] === '1' && 'agy',
  ].filter(Boolean);
};

test('--skip-launch-confirm sets, preserves, narrows, and removes the setting per harness', () => {
  withFixture(ALL, ({ env, home, paths }) => {
    let result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(skipsOn(paths), []);
    assert.doesNotMatch(result.stdout, /launch confirmation off/);

    result = runInstall(env, ['--skip-launch-confirm=claude,codex,opencode,agy']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(skipsOn(paths), ['claude', 'codex', 'opencode', 'agy']);
    for (const harness of ['claude', 'codex', 'opencode', 'agy']) assert.match(result.stdout, new RegExp(`${harness}: launch confirmation off`));
    assert.doesNotMatch(result.stdout, /hermes: launch confirmation off/);

    result = runInstall(env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(skipsOn(paths), ['claude', 'codex', 'opencode', 'agy']);
    assert.match(result.stdout, /agy: launch confirmation off/);

    result = runInstall(env, ['--skip-launch-confirm=agy']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(skipsOn(paths), ['agy']);
    assert.doesNotMatch(result.stdout, /claude: launch confirmation off/);

    result = runInstall(env, ['--skip-launch-confirm=none']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(skipsOn(paths), []);
    assert.equal(relayEntry(paths).claude.env, undefined);
    // Hermes is registered through its own CLI and never receives the setting.
    assert.equal(hermesCalls(home).some(call => call.includes(SKIP)), false);
  });
});

test('--skip-launch-confirm keeps unrelated env, settings, and servers', () => {
  withFixture(ALL, ({ env, paths }) => {
    writeFile(paths.claude, { numStartups: 3, mcpServers: { keep: { command: '/bin/keep' }, 'agent-relay': { command: '/old', env: { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' } } } });
    writeFile(paths.opencode, { model: 'x', mcp: { keep: { type: 'local', command: ['k'] }, 'agent-relay': { type: 'local', command: ['/old'], enabled: false, environment: { FOO: 'bar' } } } });
    writeFile(paths.agy, { mcpServers: { keep: { command: '/bin/keep' }, 'agent-relay': { command: '/old', disabled: true, env: { FOO: 'bar' } } } });
    writeFile(paths.codex, 'model = "m"\n\n[mcp_servers.agent-relay]\ncommand = "/old"\n\n[mcp_servers.agent-relay.env]\nFOO = "bar"\n\n[mcp_servers.keep]\ncommand = "/bin/keep"\n');
    for (const args of [['--skip-launch-confirm=claude,codex,opencode,agy'], [], ['--skip-launch-confirm=none']]) {
      const result = runInstall(env, args);
      assert.equal(result.status, 0, result.stderr);
      const entry = relayEntry(paths);
      assert.equal(entry.claude.env.AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX, '1');
      assert.equal(entry.opencode.environment.FOO, 'bar');
      assert.equal(entry.opencode.enabled, false);
      assert.equal(entry.agy.env.FOO, 'bar');
      assert.equal(entry.agy.disabled, true);
      assert.equal(readJson(paths.claude).numStartups, 3);
      assert.equal(readJson(paths.claude).mcpServers.keep.command, '/bin/keep');
      assert.ok(readJson(paths.opencode).mcp.keep);
      assert.ok(readJson(paths.agy).mcpServers.keep);
      const toml = readText(paths.codex);
      assert.match(toml, /FOO = "bar"/);
      assert.match(toml, /\[mcp_servers\.keep\]\ncommand = "\/bin\/keep"/);
      assert.match(toml, /^model = "m"/);
      assert.equal(toml.includes(SKIP), args[0] !== '--skip-launch-confirm=none');
    }
  });
});

const head = '[mcp_servers.agent_relay]\ncommand = "/r"\n';
const tail = '\n# about keep\n[mcp_servers.keep]\ncommand = "/bin/keep"\n';
const set = `${SKIP} = "1"`;
// [name, before, after enabling, after disabling again]
const codexShapes = [
  ['no env', head + tail, `${head}\n[mcp_servers.agent_relay.env]\n${set}\n${tail}`, head + tail],
  ['env subtable', `${head}\n[mcp_servers.agent_relay.env]\n# mine\nFOO = "bar" # why\n${tail}`,
    `${head}\n[mcp_servers.agent_relay.env]\n# mine\nFOO = "bar" # why\n${set}\n${tail}`],
  ['inline env', `${head}env = { FOO = "a, }b", BAR = 'c' } # why\n${tail}`,
    `${head}env = { FOO = "a, }b", BAR = 'c', ${set} } # why\n${tail}`],
  ['empty inline env', `${head}env = {}\n${tail}`, `${head}env = { ${set} }\n${tail}`, head + tail],
  ['dotted env', `${head}env.FOO = "bar"\n${tail}`, `${head}env.FOO = "bar"\nenv.${set}\n${tail}`],
  ['env array elsewhere in section', `${head}args = [\n  "[x]",\n]\n${tail}`,
    `${head}args = [\n  "[x]",\n]\n\n[mcp_servers.agent_relay.env]\n${set}\n${tail}`, `${head}args = [\n  "[x]",\n]\n${tail}`],
  ['header inside a multi-line string', `note = """\n[mcp_servers.agent_relay]\n"""\n${head}${tail}`,
    `note = """\n[mcp_servers.agent_relay]\n"""\n${head}\n[mcp_servers.agent_relay.env]\n${set}\n${tail}`, `note = """\n[mcp_servers.agent_relay]\n"""\n${head}${tail}`],
  ['CRLF', head.replace(/\n/g, '\r\n'), `${head}\n[mcp_servers.agent_relay.env]\n${set}\n`.replace(/\n/g, '\r\n'), head.replace(/\n/g, '\r\n')],
];

for (const [name, before, enabled, disabled = before] of codexShapes) {
  test(`codex config with ${name} is edited in place`, () => {
    withFixture(['codex'], ({ env, paths }) => {
      writeFile(paths.codex, before);
      for (const [args, expected] of [
        [['--skip-launch-confirm=codex'], enabled], [['--skip-launch-confirm=codex'], enabled],
        [[], enabled], [['--skip-launch-confirm=none'], disabled],
      ]) {
        const result = runInstall(env, args);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(readText(paths.codex), expected, args.join(' '));
      }
    });
  });
}

test('a new codex config gets the section and env table together', () => {
  withFixture(['codex'], ({ env, paths }) => {
    assert.equal(runInstall(env, ['--skip-launch-confirm=codex']).status, 0);
    assert.match(readText(paths.codex), /^\n\[mcp_servers\.agent_relay\]\ncommand = ".*"\nstartup_timeout_sec = 60\n\n\[mcp_servers\.agent_relay\.env\]\nAGENT_RELAY_SKIP_LAUNCH_CONFIRM = "1"\n$/);
  });
});

for (const [name, before] of [
  ['multi-line inline env', `${head}env = {\n  FOO = "bar"\n}\n`],
  ['env that is not a table', `${head}env = "FOO=bar"\n`],
  ['multi-line value in the env table', `${head}[mcp_servers.agent_relay.env]\n${SKIP} = """\n0"""\n`],
  ['server defined as an inline table', '[mcp_servers]\nagent_relay = { command = "/r" }\n'],
  ['server defined with dotted keys', 'mcp_servers.agent_relay.command = "/r"\n'],
]) {
  test(`codex ${name} is refused and left untouched`, () => {
    withFixture(['codex'], ({ env, paths }) => {
      writeFile(paths.codex, before);
      const result = runInstall(env, ['--skip-launch-confirm=codex']);
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stdout, /codex: skill\+bin ok, mcp failed: .*by hand/);
      assert.equal(readText(paths.codex), before);
    });
  });
}

test('an invalid --skip-launch-confirm changes nothing', () => {
  withFixture(ALL, ({ env, home }) => {
    for (const [args, message] of [
      [['--skip-launch-confirm=hermes'], /never turned off for Hermes/],
      [['--skip-launch-confirm=claude,hermes'], /never turned off for Hermes/],
      [['--skip-launch-confirm=vim'], /unknown harness: vim/],
      [['--skip-launch-confirm=claude,none'], /unknown harness: none/],
      [['--skip-launch-confirm='], /needs a value/],
      [['--skip-launch-confirm'], /Usage:/],
      [['--skip-launch-confirm=claude', '--skip-launch-confirm=none'], /only once/],
      [['--tui', '--skip-launch-confirm=claude'], /--tui/],
    ]) {
      const result = runInstall(env, args);
      assert.equal(result.status, 2, `${args}: ${result.stdout}`);
      assert.match(result.stderr, message);
      assert.deepEqual(fs.readdirSync(home), []);
    }
  });
});

test('uninstall removes the codex env table with its section and nothing else', () => {
  withFixture(['codex'], ({ env, paths }) => {
    const before = `model = "m"\n\n[mcp_servers.agent-relay]\ncommand = "/r"\nargs = [\n  "[x]",\n]\n\n[mcp_servers.agent-relay.env]\n${set}\n\n[mcp_servers.agent-relay.tools.run_agent]\napproval_mode = "auto"\n${tail}`;
    writeFile(paths.codex, before);
    const result = spawnSync(process.execPath, [cli, 'uninstall', '--yes'], { env: { ...env, AGENT_RELAY_SKIP_STOP_DASHBOARD: '1' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /MCP \(codex\): removed/);
    assert.equal(readText(paths.codex), `model = "m"\n${tail}`);
  });
});

test('the launch confirmation reader reports only settings that are on', () => {
  withFixture([], ({ home, paths }) => {
    assert.deepEqual([...readLaunchConfirmSkips(home)], []);
    writeFile(paths.claude, { mcpServers: { 'agent-relay': { env: { [SKIP]: 'true' } } } });
    writeFile(paths.opencode, { mcp: { 'agent-relay': { environment: { [SKIP]: '1' } } } });
    writeFile(path.join(home, '.gemini', 'antigravity-cli', 'mcp_config.json'), { mcpServers: { 'agent-relay': { env: { [SKIP]: '1' } } } });
    writeFile(paths.codex, `${head}env = { ${set} }\n`);
    assert.deepEqual([...readLaunchConfirmSkips(home)].sort(), ['agy', 'codex', 'opencode']);
    writeFile(paths.agy, { mcpServers: { 'agent-relay': {} } });
    writeFile(paths.codex, `${head}[mcp_servers.agent_relay.env]\n# ${set}\n`);
    assert.deepEqual([...readLaunchConfirmSkips(home)], ['opencode']);
  });
});
