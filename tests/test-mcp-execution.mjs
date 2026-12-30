import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');

async function fixture(fn, overrides = {}, onElicitation) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-mcp-')));
  const logs = path.join(dir, 'logs');
  const bin = path.join(dir, 'bin');
  const workspace = path.join(dir, 'fitschool-worktrees', 'feature');
  const codexData = path.join(dir, 'codex');
  for (const p of [logs, bin, workspace, codexData, path.join(dir, 'claude'), path.join(dir, 'gemini')]) fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'unshare'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'provider'), `#!/usr/bin/env node
const fs = require('fs');
if (process.argv[2] === 'sandbox') process.exit(0); // codex-agent's preflight
const mode = process.argv[process.argv.indexOf('--sandbox') + 1];
fs.appendFileSync(process.env.AGENT_RELAY_DATA_DIR + '/skip-env', (process.env.AGENT_RELAY_SKIP_LAUNCH_CONFIRM ?? 'unset') + '\\n');
fs.appendFileSync(process.env.AGENT_RELAY_DATA_DIR + '/sandbox-modes', mode + '\\n');
const prompt = process.argv.at(-1);
if (prompt.includes('simulate sandbox failure') && mode === 'workspace-write') {
  console.error('sandbox unavailable');
  process.exit(1);
}
console.log('ready');
console.log('session id: session-' + process.pid);
if (prompt.includes('large')) console.log('x'.repeat(1200000));
setTimeout(() => console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({outcome:'done',summary:process.cwd() + ':' + prompt,
 changedFiles:[], verification:[{command:'mock-check',status:'passed'}], blockers:[], incomplete:[], nextSteps:[]})}})),
 prompt.includes('hang task') ? 60000 : prompt.includes('slow') ? 3000 : 100);
`, { mode: 0o755 });
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH,
      AGENT_RELAY_CODEX_BIN: path.join(bin, 'provider'), AGENT_RELAY_LOG_DIR: logs,
      AGENT_RELAY_CLAUDE_BIN: path.join(bin, 'provider'), AGENT_RELAY_AGY_BIN: path.join(bin, 'provider'),
      AGENT_RELAY_OPENCODE_BIN: path.join(bin, 'provider'),
      CODEX_DATA: codexData, CLAUDE_DATA: path.join(dir, 'claude'),
       OPENCODE_DB: path.join(dir, 'opencode.sqlite'), GEMINI_BRAIN: path.join(dir, 'gemini'),
       AGENT_RELAY_DB_PATH: path.join(dir, 'agents.sqlite'), AGENT_RELAY_DATA_DIR: dir,
       AGENT_RELAY_ROUTING_CONFIG: path.join(dir, 'routing.json') };
  delete env.CODEX_SANDBOX;
  delete env.AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX;
  delete env.AGENT_RELAY_SKIP_LAUNCH_CONFIRM;
  Object.assign(env, overrides);
  const child = spawn(process.execPath, [root + '/scripts/mcp-server.mjs'], {
    cwd: root, env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let id = 0, buffer = '', stderr = '';
  const pending = new Map();
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const response = JSON.parse(line);
      if (response.method === 'elicitation/create') {
        const answer = onElicitation?.(response, { logs, workspace });
        // A string answers with that action; an object is sent as the response body (e.g. { error }).
        const body = typeof answer === 'string' ? { result: { action: answer } } : answer;
        if (body !== undefined) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: response.id, ...body }) + '\n');
        continue;
      }
      pending.get(response.id)?.(response);
      pending.delete(response.id);
    }
  });
  function request(method, params) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('MCP timeout: ' + stderr)); }, 15000);
      pending.set(requestId, response => { clearTimeout(timer); resolve(response); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n');
    });
  }
  async function tool(name, args) {
    const response = await request('tools/call', { name, arguments: args });
    if (response.result?.isError) throw new Error(response.result.content[0].text);
    assert.ok(response.result, JSON.stringify(response));
    return JSON.parse(response.result.content[0].text);
  }
  async function ready() {
    for (let i = 0; i < 100; i++) {
      const file = fs.readdirSync(logs).find(f => f.endsWith('.log') && fs.readFileSync(path.join(logs, f), 'utf8').includes('\nready\n'));
      if (file) return file;
      await delay(50);
    }
    throw new Error('provider did not launch: ' + stderr);
  }
  try { await fn({ dir, logs, workspace, env, tool, request, ready }); }
  finally {
    child.stdin.end();
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('an MCP request cannot authorize unrestricted Codex access', async () => {
  await fixture(async ({ tool, workspace, logs }) => {
    await assert.rejects(tool('run_agent', {
      provider: 'codex', workspace, prompt: 'test', sandbox: 'danger-full-access',
    }), /local server owner.*opt in/);
    assert.deepEqual(fs.readdirSync(logs), []);
  });
});

test('standalone Codex does not retry without the sandbox', async () => {
  await fixture(async ({ dir, workspace, env }) => {
    assert.throws(() => execFileSync(root + '/codex-agent', ['simulate sandbox failure'], { cwd: workspace, env, stdio: 'pipe' }));
    assert.equal(fs.readFileSync(path.join(dir, 'sandbox-modes'), 'utf8'), 'workspace-write\n');
  });
});

test('a failing MCP workspace sandbox never retries unrestricted even with owner opt-in', async () => {
  await fixture(async ({ dir, workspace, tool }) => {
    const result = await tool('run_agent', { provider: 'codex', workspace, prompt: 'simulate sandbox failure' });
    assert.equal(result.accepted, false);
    assert.equal(result.exitCode, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'sandbox-modes'), 'utf8'), 'workspace-write\n');
  }, { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' });
});

test('local owner opt-in permits only explicitly requested unrestricted MCP runs', async () => {
  await fixture(async ({ dir, workspace, tool, request }) => {
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } } });
    const args = { provider: 'codex', workspace, prompt: 'test' };
    assert.equal((await tool('run_agent', args)).accepted, true);
    assert.equal((await tool('run_agent', { ...args, sandbox: 'danger-full-access' })).accepted, true);
    assert.equal(fs.readFileSync(path.join(dir, 'sandbox-modes'), 'utf8'), 'workspace-write\ndanger-full-access\n');
  }, { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1', CODEX_SANDBOX: 'danger-full-access' }, (message, { workspace }) => {
    assert.ok(message.params.message.includes(workspace));
    assert.match(message.params.message, /outside/i);
    return 'accept';
  });
});

test('unrestricted MCP runs never launch when the client cannot ask or the user declines', async () => {
  let prompts = 0;
  await fixture(async ({ logs, workspace, tool, request }) => {
    const args = { provider: 'codex', workspace, prompt: 'test', sandbox: 'danger-full-access', wait: false };
    await assert.rejects(tool('run_agent', args), /cannot ask for confirmation/);
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } } });
    await assert.rejects(tool('run_agent', args), /not approved/);
    assert.equal(prompts, 1);
    assert.deepEqual(fs.readdirSync(logs), []);
  }, { AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' }, () => { prompts++; return 'decline'; });
});

for (const [provider, disclosure] of [
  ['claude', /Claude Code.*disable/i], ['antigravity', /Antigravity.*disable/i], ['opencode', /OpenCode.*auto-approve/i],
]) {
  test(`${provider} headless approval mode requires fresh user confirmation`, { timeout: 20000 }, async () => {
    let answer = 'decline';
    const prompts = [];
    await fixture(async ({ dir, workspace, logs, request, tool }) => {
      const args = { provider, workspace, prompt: 'test' };
      await assert.rejects(tool('run_agent', args), /cannot ask for confirmation/);
      await request('initialize', { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } } });
      await assert.rejects(tool('run_agent', { ...args, wait: false }), /not approved/);
      assert.deepEqual(fs.readdirSync(logs), []);
      answer = 'accept';
      await tool('run_agent', args);
      assert.equal(fs.readFileSync(path.join(dir, 'sandbox-modes'), 'utf8').trim().split('\n').length, 1);
      assert.equal(prompts.length, 2);
      assert.notEqual(prompts[0], prompts[1], 'same-workspace approvals must not be coalesced by older hosts');
    }, {}, message => {
      assert.match(message.params.message, disclosure);
      prompts.push(message.params.message);
      return answer;
    });
  });
}

test('routing uses repository rules, then global rules, while explicit provider wins', { timeout: 20000 }, async () => {
  await fixture(async ({ dir, workspace, env, tool }) => {
    const repoConfig = path.join(workspace, '.agent-relay.json');
    fs.writeFileSync(env.AGENT_RELAY_ROUTING_CONFIG, JSON.stringify({ default: { provider: 'codex', model: 'global-model' } }));
    fs.writeFileSync(repoConfig, JSON.stringify({ routing: { backend: { provider: 'codex', model: 'gpt-5.5', keywords: ['api'] } } }));

    const routed = await tool('run_agent', { workspace, route: 'backend', prompt: 'Check the API' });
    assert.equal(routed.provider, 'codex');
    assert.equal(routed.model, 'gpt-5.5');
    const automatic = await tool('run_agent', { workspace, prompt: 'Check the API' });
    assert.equal(automatic.provider, 'codex');
    const explicit = await tool('run_agent', { workspace, provider: 'codex', model: 'manual', route: 'missing', prompt: 'Check the API' });
    assert.equal(explicit.model, 'manual');
    await assert.rejects(tool('run_agent', { workspace, route: 'missing', prompt: 'Check the API' }), /unknown route/);

    const cli = execFileSync(root + '/relay', ['route', 'backend', 'Check the API'], { cwd: workspace, env, encoding: 'utf8' });
    assert.match(cli, /workspace/);
    fs.rmSync(repoConfig);
    const global = await tool('run_agent', { workspace, prompt: 'Check the API' });
    assert.equal(global.provider, 'codex');
    assert.equal(global.model, 'global-model');
  });
});

test('MCP preserves worktree paths, drains verbose output and remains responsive', { timeout: 20000 }, async () => {
  await fixture(async ({ dir, workspace, env, tool, request, ready }) => {
    const queried = path.join(dir, 'history-queried');
    fs.writeFileSync(path.join(dir, 'codex', 'state_5.sqlite'), '');
    fs.writeFileSync(path.join(dir, 'bin', 'sqlite3'), `#!/bin/sh\nprintf called >> '${queried}'\n`, { mode: 0o755 });
    const running = tool('run_agent', { provider: 'codex', workspace, prompt: 'large slow' });
    await ready();
    const ping = await Promise.race([request('ping'), delay(1000).then(() => { throw new Error('ping blocked'); })]);
    assert.deepEqual(ping.result, {});
    const result = await running;
    assert.equal(result.accepted, true);
    assert.equal(result.exitCode, 0);
    assert.ok(result.summary.startsWith(workspace + ':'));
    assert.equal(result.verification[0].command, 'mock-check');
    assert.ok(result.runAgainCommand.startsWith(`cd '${workspace}' && codex-agent`));
    const db = new DatabaseSync(path.join(dir, 'agents.sqlite'));
    try {
      db.prepare("UPDATE runs SET status='running',exit_code=NULL,result_json=NULL,outcome='unknown',tokens_total=900,cost=1.25,tool_calls='[{\"tool\":\"saved-history\"}]' WHERE filename=?").run(result.filename);
      const recovered = await tool('get_run_result', { target: result.filename });
      assert.equal(recovered.accepted, true);
      assert.equal(recovered.summary, result.summary);
      assert.equal(recovered.exitCode, 0);
      const savedHistory = db.prepare('SELECT tokens_total,cost,tool_calls FROM runs WHERE filename=?').get(result.filename);
      assert.equal(savedHistory.tokens_total, 900);
      assert.equal(savedHistory.cost, 1.25);
      assert.equal(JSON.parse(savedHistory.tool_calls)[0].tool, 'saved-history');
      assert.equal(fs.existsSync(queried), false);
      db.prepare('INSERT INTO runs(filename,provider,workspace,status,start_time) VALUES (?,?,?,?,?)')
        .run('newest-no-session.log', 'codex', workspace, 'running', new Date(Date.now() + 1000).toISOString());
      const newest = await tool('get_run_result', { target: '--last' });
      assert.equal(newest.filename, 'newest-no-session.log');
      assert.equal(newest.accepted, false);
      const cli = execFileSync(root + '/relay', ['last', workspace], { env, encoding: 'utf8' });
      assert.ok(cli.startsWith('newest-no-session.log\t'));
      assert.throws(() => execFileSync(root + '/relay', ['continue', workspace, 'follow-up'], { env, stdio: 'pipe' }), /Command failed/);
      db.prepare('DELETE FROM runs WHERE filename=?').run('newest-no-session.log');
      db.prepare('INSERT INTO runs(filename,provider,workspace,status,start_time) VALUES (?,?,?,?,?)')
        .run('sibling.log', 'codex', path.join(dir, 'fitschool-worktrees', 'sibling'), 'completed', new Date().toISOString());
      const listed = await tool('list_runs', { workspace });
      assert.deepEqual(listed.runs.map(r => r.filename), [result.filename]);
    } finally { db.close(); }
    const continuation = await tool('continue_run', { workspace, prompt: 'follow-up' });
    assert.equal(continuation.workspace, workspace);
    assert.equal(continuation.command[1], '--resume');
    const cliRun = execFileSync(root + '/relay', [workspace, 'codex', 'CLI task'], { env, encoding: 'utf8' });
    assert.ok(cliRun.includes(workspace));
    await assert.rejects(tool('continue_run', { workspace: 'unknown-alias', prompt: 'follow-up' }), /unknown workspace/);
    await assert.rejects(tool('get_session_history', { sessionId: 'missing-session', provider: 'codex' }), /not found/);
    assert.equal(fs.existsSync(queried), true);
    await assert.rejects(tool('get_session_history', { sessionId: 'missing-session', provider: 'claude' }), /not found/);
    await assert.rejects(tool('get_session_history', { provider: 'claude' }), /not found|is required/);
    await assert.rejects(tool('get_session_history', { target: 'missing.log', provider: 'codex' }), /not found/);
    await assert.rejects(tool('get_log_tail', { bytes: -1 }), /allowed range/);
    await assert.rejects(tool('get_session_history', { sessionId: 'invalid session id', provider: 'codex' }), /invalid sessionId/);
    const searched = await tool('search_log', { target: result.filename, q: 'mock-check', limit: 1 });
    assert.equal(searched.matches.length, 1);
  });
});

test('MCP background identity and cancellation preserve finalization payload', { timeout: 20000 }, async () => {
  await fixture(async ({ workspace, tool, logs, ready }) => {
    const launched = await tool('run_agent', { provider: 'codex', workspace, prompt: 'slow', wait: false });
    assert.ok(launched.filename.endsWith(`-codex-${launched.pid}.log`));
    await ready();
    const newest = await tool('get_run_result', { target: '--last' });
    assert.equal(newest.filename, launched.filename);
    assert.equal(newest.accepted, false);
    const cancelled = await tool('kill_run', { target: launched.filename });
    assert.equal(cancelled.killed, true);
    assert.equal(cancelled.forced, false);
    const done = JSON.parse(fs.readFileSync(path.join(logs, launched.filename.replace('.log', '.done'))));
    assert.equal(done.exitCode, 143);
    assert.equal(done.result.outcome, 'failed');
    const final = await tool('wait_for_run', { target: launched.filename, timeoutMs: 1000 });
    assert.equal(final.exitCode, 143);
    assert.equal(final.accepted, false);
    assert.equal(final.timedOut, false);
  });
});

test('MCP associates concurrent runs and enforces timeouts asynchronously', { timeout: 20000 }, async () => {
  await fixture(async ({ workspace, tool, request, ready }) => {
    const first = tool('run_agent', { provider: 'codex', workspace, prompt: 'slow first' });
    await ready();
    const second = tool('run_agent', { provider: 'codex', workspace, prompt: 'second' });
    const [a, b] = await Promise.all([first, second]);
    assert.notEqual(a.filename, b.filename);
    assert.match(a.summary, /Task:\s*slow first/);
    assert.match(b.summary, /Task:\s*second/);
    const timed = tool('run_agent', { provider: 'codex', workspace, prompt: 'slow timeout', timeoutSeconds: 1 });
    assert.deepEqual((await request('ping')).result, {});
    const cancelled = await timed;
    assert.equal(cancelled.timedOut, true);
    assert.equal(cancelled.accepted, false);
    assert.equal(cancelled.exitCode, 143);
  });
});

test('MCP takeover selects the exact checkout rather than a newer sibling session', async () => {
  await fixture(async ({ dir, workspace, tool }) => {
    const data = path.join(dir, 'codex');
    const db = new DatabaseSync(path.join(data, 'state_5.sqlite'));
    try {
      db.exec('CREATE TABLE threads(id TEXT, cwd TEXT, model TEXT, tokens_used INTEGER, first_user_message TEXT, rollout_path TEXT, created_at INTEGER)');
      const insert = db.prepare('INSERT INTO threads VALUES (?,?,?,0,?,NULL,?)');
      insert.run('correct-session', workspace, 'mock', 'correct goal', 1);
      insert.run('sibling-session', path.join(dir, 'fitschool-worktrees', 'sibling'), 'mock', 'wrong goal', 2);
    } finally { db.close(); }
    const handoff = await tool('takeover_run', { workspace, provider: 'claude', execute: false });
    assert.equal(handoff.workspace, workspace);
    assert.equal(handoff.goal, 'correct goal');
    assert.equal(handoff.executed, false);
    const continuation = await tool('continue_run', { workspace, provider: 'claude', prompt: 'follow-up' });
    assert.equal(continuation.goal, 'correct goal');
    assert.equal(continuation.executed, false);
  });
});

test('MCP persists a failed result after forced cancellation interrupts finalization', { timeout: 20000 }, async () => {
  await fixture(async ({ dir, workspace, tool, logs, ready }) => {
    const node = process.execPath.replace(/'/g, "'\\''");
    fs.writeFileSync(path.join(dir, 'bin', 'node'), `#!/bin/sh
case "$1" in */write-done.mjs) sleep 9 ;; esac
exec '${node}' "$@"
`, { mode: 0o755 });
    const launched = await tool('run_agent', { provider: 'codex', workspace, prompt: 'slow', wait: false });
    await ready();
    const cancelled = await tool('kill_run', { target: launched.filename });
    assert.equal(cancelled.killed, true);
    assert.equal(cancelled.forced, true);
    const done = JSON.parse(fs.readFileSync(path.join(logs, launched.filename.replace('.log', '.done'))));
    assert.equal(done.exitCode, 137);
    assert.equal(done.result.outcome, 'failed');
    assert.equal(done.result.attentionRequired, true);
  });
});

test('forced cancellation stops a recorded unit whose worker escaped the wrapper group', { timeout: 20000 }, async () => {
  await fixture(async ({ dir, workspace, tool, logs, ready }) => {
    const node = process.execPath.replace(/'/g, "'\\''");
    fs.writeFileSync(path.join(dir, 'bin', 'node'), `#!/bin/sh
case "$1" in */write-done.mjs) sleep 9 ;; esac
exec '${node}' "$@"
`, { mode: 0o755 });
    const launched = await tool('run_agent', { provider: 'codex', workspace, prompt: 'hang task', wait: false });
    await ready();
    const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    const workerExited = once(worker, 'exit');
    const stopped = path.join(dir, 'unit-stopped');
    try {
      const unit = `local-agent-codex-${launched.pid}`;
      const log = path.join(logs, launched.filename);
      fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace('agent-output-start:', `agent-unit: ${unit}\nagent-output-start:`));
      fs.writeFileSync(path.join(dir, 'bin', 'systemctl'), `#!/usr/bin/env node
const fs=require('fs');
if (process.argv[3] === 'stop') {
  fs.writeFileSync(${JSON.stringify(stopped)}, process.argv[4]);
  process.kill(${worker.pid}, 'SIGTERM');
} else if (process.argv[3] === 'show') {
  console.log('LoadState=loaded');
  console.log('ActiveState=' + (fs.existsSync(${JSON.stringify(stopped)}) ? 'inactive' : 'active'));
} else process.exit(1);
`, { mode: 0o755 });
      const cancelled = await tool('kill_run', { target: launched.filename });
      assert.equal(cancelled.killed, true);
      assert.equal(cancelled.forced, true);
      assert.equal(fs.readFileSync(stopped, 'utf8'), unit);
      await workerExited;
      assert.equal(worker.signalCode, 'SIGTERM');
    } finally {
      if (worker.exitCode === null && worker.signalCode === null) { worker.kill('SIGKILL'); await workerExited; }
    }
  });
});

const HINT = /relay install.*AGENT_RELAY_SKIP_LAUNCH_CONFIRM=1.*restart.*must not/s;
const capable = { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } } };
const lines = file => fs.readFileSync(file, 'utf8').trim().split('\n');

for (const provider of ['claude', 'antigravity', 'opencode']) {
  test(`owner opt-out launches ${provider} without any confirmation prompt`, { timeout: 20000 }, async () => {
    let prompts = 0;
    await fixture(async ({ dir, workspace, tool, request }) => {
      // No elicitation capability at all, then a capable client: neither is asked.
      await tool('run_agent', { provider, workspace, prompt: 'test' });
      await request('initialize', capable);
      await tool('run_agent', { provider, workspace, prompt: 'test' });
      assert.equal(prompts, 0);
      assert.deepEqual(lines(path.join(dir, 'skip-env')), ['unset', 'unset']);
    }, { AGENT_RELAY_SKIP_LAUNCH_CONFIRM: '1' }, () => { prompts++; return 'decline'; });
  });
}

test('only the exact value 1 turns confirmation off', { timeout: 30000 }, async () => {
  for (const value of ['0', 'true', '', ' 1']) {
    let prompts = 0;
    await fixture(async ({ workspace, logs, tool, request }) => {
      const args = { provider: 'claude', workspace, prompt: 'test' };
      await assert.rejects(tool('run_agent', args), /cannot ask for confirmation/);
      await request('initialize', capable);
      await assert.rejects(tool('run_agent', args), /not approved/);
      assert.equal(prompts, 1, `value ${JSON.stringify(value)}`);
      assert.deepEqual(fs.readdirSync(logs), []);
    }, { AGENT_RELAY_SKIP_LAUNCH_CONFIRM: value }, () => { prompts++; return 'decline'; });
  }
});

test('a tool argument cannot turn confirmation off', async () => {
  await fixture(async ({ workspace, logs, tool }) => {
    for (const key of ['skipLaunchConfirm', 'AGENT_RELAY_SKIP_LAUNCH_CONFIRM']) {
      await assert.rejects(tool('run_agent', { provider: 'claude', workspace, prompt: 'test', [key]: '1' }), /unknown argument/);
    }
    assert.deepEqual(fs.readdirSync(logs), []);
  });
});

test('owner opt-out does not enable unrestricted Codex by itself', async () => {
  await fixture(async ({ workspace, logs, tool }) => {
    await assert.rejects(tool('run_agent', { provider: 'codex', workspace, prompt: 'test', sandbox: 'danger-full-access' }),
      /local server owner.*opt in/);
    assert.deepEqual(fs.readdirSync(logs), []);
  }, { AGENT_RELAY_SKIP_LAUNCH_CONFIRM: '1' });
});

test('with both owner settings unrestricted Codex still needs an explicit sandbox and is not prompted', { timeout: 20000 }, async () => {
  await fixture(async ({ dir, workspace, tool }) => {
    const args = { provider: 'codex', workspace, prompt: 'test' };
    await tool('run_agent', args);
    await tool('run_agent', { ...args, sandbox: 'danger-full-access' });
    assert.deepEqual(lines(path.join(dir, 'sandbox-modes')), ['workspace-write', 'danger-full-access']);
  }, { AGENT_RELAY_SKIP_LAUNCH_CONFIRM: '1', AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX: '1' });
});

test('owner opt-out never reaches takeover, continuation, or probe processes', { timeout: 30000 }, async () => {
  await fixture(async ({ dir, workspace, tool }) => {
    const db = new DatabaseSync(path.join(dir, 'codex', 'state_5.sqlite'));
    try {
      db.exec('CREATE TABLE threads(id TEXT, cwd TEXT, model TEXT, tokens_used INTEGER, first_user_message TEXT, rollout_path TEXT, created_at INTEGER)');
      db.prepare('INSERT INTO threads VALUES (?,?,?,0,?,NULL,?)').run('s1', workspace, 'mock', 'goal', 1);
    } finally { db.close(); }
    await tool('takeover_run', { workspace, provider: 'claude', execute: true });
    await tool('continue_run', { workspace, provider: 'antigravity', prompt: 'follow-up', execute: true });
    await tool('run_agent', { workspace, provider: 'codex', prompt: 'test' });
    await tool('continue_run', { workspace, prompt: 'follow-up', execute: true });
    await tool('probe_model', { provider: 'codex', model: 'mock' });
    const seen = lines(path.join(dir, 'skip-env'));
    assert.equal(seen.length, 5);
    assert.deepEqual([...new Set(seen)], ['unset']);
  }, { AGENT_RELAY_SKIP_LAUNCH_CONFIRM: '1' });
});

test('confirmation failures say why and how the owner can change it', { timeout: 20000 }, async () => {
  let answer = 'decline';
  await fixture(async ({ workspace, logs, tool, request }) => {
    const launch = () => tool('run_agent', { provider: 'opencode', workspace, prompt: 'test' })
      .then(() => assert.fail('launched'), error => error.message);
    let message = await launch();
    assert.match(message, /cannot ask for confirmation/);
    assert.match(message, HINT);
    await request('initialize', capable);
    for (const [response, reason] of [
      ['decline', /declined/], ['cancel', /cancelled/],
      [{ error: { code: -32603, message: 'no interactive UI' } }, /client error: no interactive UI/],
    ]) {
      answer = response;
      message = await launch();
      assert.match(message, /OpenCode was not approved\. No provider process was launched\./);
      assert.match(message, reason);
      assert.match(message, HINT);
    }
    assert.deepEqual(fs.readdirSync(logs), []);
  }, {}, () => answer);
});
