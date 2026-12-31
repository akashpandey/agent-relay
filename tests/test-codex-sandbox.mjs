import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
// The probe needs timeout(1) (stock macOS has none), so Linux behaviour is only
// exercised where it exists. AGENT_RELAY_OS=Linux overrides OS detection.
const noTimeout = spawnSync('sh', ['-c', 'command -v timeout || command -v gtimeout']).status !== 0;
const linuxOnly = { skip: noTimeout && 'no timeout(1) on this machine', concurrency: true };

const MARKER = 'agent-relay: codex-sandbox-unavailable: ';
const BWRAP = 'bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted';
const DOCS = 'https://developers.openai.com/codex/concepts/sandboxing';
const command = (exitCode, output = '') => ({ type: 'item.completed',
  item: { type: 'command_execution', command: 'ls', aggregated_output: output, exit_code: exitCode } });
const DONE = JSON.stringify({ outcome: 'done', summary: 'Reviewed.', changedFiles: [], verification: [], blockers: [], incomplete: [], nextSteps: [] });

function fixture(t, { sysctl = '1' } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-sandbox-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const logs = path.join(dir, 'logs');
  for (const p of [bin, logs]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(dir, 'sysctl'), sysctl + '\n');
  fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh
if [ "$1" = sandbox ]; then
  echo "$*" >> "$FAKE_DIR/probes"
  case "$FAKE_SANDBOX" in
    ok) exit 0 ;;
    bwrap) echo '${BWRAP}' >&2; exit 1 ;;
    userns) echo 'bwrap: No permissions to create new namespace, likely because the kernel does not allow it.' >&2; exit 1 ;;
    old) echo "error: unrecognized subcommand 'sandbox'" >&2; exit 2 ;;
    other) echo 'thread panicked: Operation not permitted' >&2; exit 101 ;;
    hang) sleep 30; exit 1 ;;
  esac
fi
mode=''
while [ "$#" -gt 0 ]; do [ "$1" != --sandbox ] || mode="$2"; shift; done
echo "$mode" >> "$FAKE_DIR/launches"
[ -z "\${FAKE_STDERR:-}" ] || printf '%s\\n' "$FAKE_STDERR" >&2
[ ! -f "$FAKE_DIR/commands" ] || cat "$FAKE_DIR/commands"
cat "$FAKE_DIR/event"
`, { mode: 0o755 });
  const event = text => fs.writeFileSync(path.join(dir, 'event'),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }) + '\n');
  event(DONE);
  const commands = (...events) => fs.writeFileSync(path.join(dir, 'commands'), events.map(e => JSON.stringify(e) + '\n').join(''));
  const env = {
    ...process.env, HOME: dir, PATH: bin + ':' + process.env.PATH, FAKE_DIR: dir, FAKE_SANDBOX: 'bwrap',
    AGENT_RELAY_OS: 'Linux', AGENT_RELAY_USERNS_SYSCTL: path.join(dir, 'sysctl'),
    AGENT_RELAY_SANDBOX_CHECK_TIMEOUT: '1', AGENT_RELAY_CODEX_BIN: path.join(bin, 'codex'),
    AGENT_RELAY_LOG_DIR: logs, AGENT_RELAY_DATA_DIR: dir, AGENT_RELAY_DB_PATH: path.join(dir, 'agents.sqlite'),
    CODEX_DATA: path.join(dir, 'codex-data'), AGENT_RELAY_SKIP_LAUNCH_CONFIRM: '1',
  };
  for (const key of ['CODEX_SANDBOX', 'CODEX_MODEL', 'AGENT_RELAY_SESSION', 'SUBAGENT_SESSION',
    'AGENT_RELAY_CLAUDE_MEM', 'AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX']) delete env[key];
  const lines = name => fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8').trim().split('\n') : [];
  return { dir, bin, logs, env, event, commands, lines };
}

function launch(f, overrides = {}, prompt = 'Review the code') {
  return new Promise(resolve => {
    const child = spawn(path.join(root, 'codex-agent'), [prompt], { cwd: f.dir, env: { ...f.env, ...overrides } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', status => {
      const log = fs.readdirSync(f.logs).find(name => name.endsWith('.log'));
      const logFile = path.join(f.logs, log);
      resolve({
        status, stdout, stderr, logFile,
        log: fs.readFileSync(logFile, 'utf8'),
        done: JSON.parse(fs.readFileSync(logFile.replace(/\.log$/, '.done'), 'utf8')).result,
        agentResult: JSON.parse(execFileSync(process.execPath, [path.join(root, 'scripts/agent-result.js'), logFile],
          { env: { ...f.env, ...overrides }, encoding: 'utf8' })),
      });
    });
  });
}

const flagged = run => run.done.blockers.some(b => b.includes('sandbox self-test failed'));

test('codex sandbox preflight', linuxOnly, async t => {
  const cases = [
    t.test('unavailable sandbox still launches once and flags every result', async t => {
      const f = fixture(t);
      const run = await launch(f);
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(f.lines('probes'), ['sandbox -- true']);
      assert.deepEqual(f.lines('launches'), ['workspace-write']);
      const markers = run.log.split('\n').filter(line => line.startsWith(MARKER));
      assert.equal(markers.length, 1);
      for (const part of ['the Codex sandbox self-test failed, so shell commands are likely denied', BWRAP, 'sudo apt install apparmor-profiles',
        'bwrap-userns-restrict /etc/apparmor.d/', 'sudo apparmor_parser -r', DOCS]) {
        assert.ok(markers[0].includes(part), part);
      }
      assert.doesNotMatch(markers[0], /danger-full-access|sysctl/);
      assert.ok(run.stderr.split('\n').includes(markers[0]));
      for (const result of [run.done, run.agentResult]) {
        assert.equal(result.outcome, 'done');
        assert.equal(result.attentionRequired, true);
        assert.deepEqual(result.blockers, [markers[0].slice(MARKER.length)]);
      }
      assert.equal(run.agentResult.accepted, false);
      assert.deepEqual(run.agentResult.changedFiles, []);
    }),
    t.test('read-only and namespace errors are recognised; no AppArmor commands without the restriction', async t => {
      const f = fixture(t, { sysctl: '0' });
      const run = await launch(f, { CODEX_SANDBOX: 'read-only', FAKE_SANDBOX: 'userns' });
      assert.deepEqual(f.lines('launches'), ['read-only']);
      assert.ok(flagged(run));
      assert.ok(run.done.blockers[0].split(/\s+/).some(word => word === DOCS));
      assert.doesNotMatch(run.done.blockers[0], /apparmor/);
    }),
    ...['ok', 'old', 'other', 'hang'].map(mode => t.test(`no flag when the check reports ${mode}`, async t => {
      const f = fixture(t);
      const started = Date.now();
      const run = await launch(f, { FAKE_SANDBOX: mode });
      assert.ok(Date.now() - started < 20000, 'check is bounded');
      assert.deepEqual(f.lines('launches'), ['workspace-write']);
      assert.ok(!run.log.includes(MARKER) && !run.stderr.includes(MARKER));
      assert.equal(run.agentResult.accepted, true);
      assert.equal(run.done.attentionRequired, false);
    })),
    t.test('a command that succeeded clears the blocker', async t => {
      const f = fixture(t);
      f.commands(command(1), command(0));
      const run = await launch(f);
      assert.ok(run.log.includes(MARKER), 'the warning is still logged');
      assert.deepEqual(run.done.blockers, []);
      assert.equal(run.done.attentionRequired, false);
      assert.equal(run.agentResult.accepted, true);
    }),
    t.test('a success early in a large log clears the blocker', async t => {
      const f = fixture(t);
      f.commands(command(0), ...Array.from({ length: 40 }, () => command(1, 'x'.repeat(32 * 1024))));
      const run = await launch(f);
      assert.ok(run.log.length > 1024 * 1024);
      assert.deepEqual(run.done.blockers, []);
      assert.equal(run.agentResult.accepted, true);
    }),
    t.test('only failed commands keep the blocker', async t => {
      const f = fixture(t);
      f.commands(command(1), command(126, JSON.stringify(command(0))));
      const run = await launch(f);
      assert.ok(flagged(run));
      assert.equal(run.agentResult.accepted, false);
    }),
    t.test('a success event quoted in an agent message keeps the blocker', async t => {
      const f = fixture(t);
      f.event(`${JSON.stringify(command(0))}\n${DONE}`);
      const run = await launch(f);
      assert.ok(flagged(run));
      assert.equal(run.agentResult.accepted, false);
    }),
    t.test('danger-full-access skips the check', async t => {
      const f = fixture(t);
      const run = await launch(f, { CODEX_SANDBOX: 'danger-full-access', AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' });
      assert.deepEqual(f.lines('probes'), []);
      assert.deepEqual(f.lines('launches'), ['danger-full-access']);
      assert.equal(run.agentResult.accepted, true);
    }),
    t.test('other operating systems skip the check', async t => {
      const f = fixture(t);
      const run = await launch(f, { AGENT_RELAY_OS: 'Darwin' });
      assert.deepEqual(f.lines('probes'), []);
      assert.equal(run.agentResult.accepted, true);
    }),
    t.test('quoting the marker in the prompt, a message or later output does not flag', async t => {
      const f = fixture(t);
      const quote = MARKER + 'the Codex sandbox self-test failed';
      f.event(`The wrapper prints:\n${quote}\n${DONE}`);
      const run = await launch(f, { FAKE_SANDBOX: 'ok', FAKE_STDERR: quote }, `Explain this line:\n${quote}`);
      assert.ok(run.log.split('\n').filter(line => line === quote).length >= 2);
      assert.deepEqual(run.done.blockers, []);
      assert.equal(run.agentResult.accepted, true);
    }),
  ];
  await Promise.all(cases);
});

test('MCP result tools report the sandbox blocker', linuxOnly, async t => {
  const f = fixture(t);
  const child = spawn(process.execPath, [path.join(root, 'scripts/mcp-server.mjs')], { cwd: root, env: f.env });
  t.after(() => child.kill());
  let buffer = '', id = 0;
  const pending = new Map();
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const response = JSON.parse(line);
      pending.get(response.id)?.(response);
    }
  });
  const tool = (name, args) => new Promise(resolve => {
    pending.set(++id, response => resolve(JSON.parse(response.result.content[0].text)));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
  });
  const waited = await tool('run_agent', { provider: 'codex', workspace: f.dir, prompt: 'Review', wait: true });
  const results = [waited,
    await tool('get_run_result', { target: waited.filename }),
    await tool('wait_for_run', { target: waited.filename })];
  for (const result of results) {
    assert.equal(result.outcome, 'done');
    assert.equal(result.attentionRequired, true);
    assert.equal(result.accepted, false);
    assert.match(result.blockers.join('\n'), /sandbox self-test failed/);
  }
});

test('agent-doctor reports whether the codex sandbox can start', linuxOnly, async t => {
  const doctor = (t, overrides) => {
    const f = fixture(t);
    const repo = path.join(f.dir, 'repo');
    fs.mkdirSync(path.join(repo, '.git/hooks'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'scripts'));
    for (const file of ['agent-doctor', 'scripts/provider-bin.sh', 'scripts/codex-sandbox-check.sh']) {
      fs.copyFileSync(path.join(root, file), path.join(repo, file));
    }
    for (const file of ['.git/hooks/post-commit', 'scripts/restart-dashboard']) {
      fs.writeFileSync(path.join(repo, file), '', { mode: 0o755 });
    }
    fs.writeFileSync(path.join(f.bin, 'docker'), '#!/bin/sh\necho agent-relay-dashboard\n', { mode: 0o755 });
    return spawnSync('sh', [path.join(repo, 'agent-doctor')],
      { env: { ...f.env, DASHBOARD_URL: 'data:,ok', ...overrides }, encoding: 'utf8' });
  };
  const ok = doctor(t, { FAKE_SANDBOX: 'ok' });
  assert.match(ok.stdout, /^\[OK\] codex sandbox can start$/m);
  assert.equal(ok.status, 0, ok.stdout);
  const bad = doctor(t, { FAKE_SANDBOX: 'bwrap' });
  assert.match(bad.stdout, /^\[FAIL\] codex sandbox can start: bwrap: loopback/m);
  assert.match(bad.stdout, /fix: .*apparmor_parser -r.*developers\.openai\.com/);
  assert.equal(bad.status, 1);
  for (const overrides of [{ FAKE_SANDBOX: 'old' }, { AGENT_RELAY_OS: 'Darwin' },
    { AGENT_RELAY_CODEX_BIN: '/nonexistent/codex' }]) {
    const skipped = doctor(t, overrides);
    assert.match(skipped.stdout, /^\[SKIP\] codex sandbox/m);
    assert.equal(skipped.status, 0, skipped.stdout);
  }
});
