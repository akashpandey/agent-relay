import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasCompletedRun, hasExplicitOutcome, extractOutputBody } from '../scripts/watchdog-check.mjs';

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const VALID_OUTCOME_JSON = JSON.stringify({
  outcome: 'done',
  summary: 'Implemented fix and verified.',
  changedFiles: ['scripts/wrapper-lib.sh'],
  verification: [{ command: 'npm test', status: 'passed', reason: 'All tests passed' }],
  blockers: [],
  incomplete: [],
  nextSteps: [],
});

test('hasExplicitOutcome: accepts valid structured outcome JSON and rejects casual mentions', () => {
  assert.equal(hasExplicitOutcome(`All done.\n\`\`\`json\n${VALID_OUTCOME_JSON}\n\`\`\``), true);
  assert.equal(hasExplicitOutcome('The file contains `"outcome": "done"` on line 12.'), false);
  assert.equal(hasExplicitOutcome('{"outcome":"done"}'), false);
});

test('opencode: ignores tool_use payloads containing outcome JSON or lifecycle strings', () => {
  const log = [
    JSON.stringify({ type: 'step_start', part: { type: 'step-start' } }),
    JSON.stringify({
      type: 'tool_use',
      part: {
        type: 'tool',
        tool: 'read',
        state: {
          status: 'completed',
          output: `file contents:\n${VALID_OUTCOME_JSON}\nmessage="exiting loop"\n`,
        },
      },
    }),
    JSON.stringify({ type: 'step_finish', part: { type: 'step-finish', reason: 'tool-calls' } }),
  ].join('\n');

  assert.equal(hasCompletedRun(log, 'opencode'), false);
});

test('opencode: ignores mid-run text quoting outcome and triggers on real final text or stop', () => {
  const midRun = JSON.stringify({
    type: 'text',
    part: { type: 'text', text: 'I read SKILL.md which mentions "outcome": "done". Next I will edit.' },
  });
  assert.equal(hasCompletedRun(midRun, 'opencode'), false);

  const finalText = JSON.stringify({
    type: 'text',
    part: { type: 'text', text: `Done.\n\`\`\`json\n${VALID_OUTCOME_JSON}\n\`\`\`` },
  });
  assert.equal(hasCompletedRun(finalText, 'opencode'), true);

  const stopStep = JSON.stringify({
    type: 'step_finish',
    part: { type: 'step-finish', reason: 'stop' },
  });
  assert.equal(hasCompletedRun(stopStep, 'opencode'), true);

  const lifecycle = 'INFO 2026-12-03T16:50:00 +1ms service=bus message="exiting loop"';
  assert.equal(hasCompletedRun(lifecycle, 'opencode'), true);
});

test('claude: ignores user tool_result and assistant tool_use inputs, triggers on assistant text or result', () => {
  const toolResult = JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', content: VALID_OUTCOME_JSON }],
    },
  });
  assert.equal(hasCompletedRun(toolResult, 'claude'), false);

  const toolUseInput = JSON.stringify({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', name: 'Write', input: { content: VALID_OUTCOME_JSON } }],
    },
  });
  assert.equal(hasCompletedRun(toolUseInput, 'claude'), false);

  const assistantText = JSON.stringify({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: `\`\`\`json\n${VALID_OUTCOME_JSON}\n\`\`\`` }],
    },
  });
  assert.equal(hasCompletedRun(assistantText, 'claude'), true);

  const resultEvent = JSON.stringify({ type: 'result', subtype: 'success', result: VALID_OUTCOME_JSON });
  assert.equal(hasCompletedRun(resultEvent, 'claude'), true);
});

test('codex: ignores command_execution stdout, triggers on agent_message or turn.completed', () => {
  const cmdExec = JSON.stringify({
    type: 'item.completed',
    item: {
      type: 'command_execution',
      aggregated_output: `${VALID_OUTCOME_JSON}\nhook: Stop Completed\n`,
    },
  });
  assert.equal(hasCompletedRun(cmdExec, 'codex'), false);

  const agentMsg = JSON.stringify({
    type: 'item.completed',
    item: { type: 'agent_message', text: VALID_OUTCOME_JSON },
  });
  assert.equal(hasCompletedRun(agentMsg, 'codex'), true);

  assert.equal(hasCompletedRun(JSON.stringify({ type: 'turn.completed' }), 'codex'), true);
  assert.equal(hasCompletedRun(JSON.stringify({ type: 'turn.failed' }), 'codex'), true);
  assert.equal(hasCompletedRun('hook: Stop Completed', 'codex'), true);
});

test('antigravity: ignores step_update tool payloads, triggers on text_delta outcome or result event', () => {
  const toolStep = JSON.stringify({
    event: 'step_update',
    step_update: { tool_output: VALID_OUTCOME_JSON },
  });
  assert.equal(hasCompletedRun(toolStep, 'antigravity'), false);

  const streamed = [
    JSON.stringify({ event: 'step_update', step_update: { text_delta: VALID_OUTCOME_JSON.slice(0, 40) } }),
    JSON.stringify({ event: 'step_update', step_update: { text_delta: VALID_OUTCOME_JSON.slice(40) } }),
  ].join('\n');
  assert.equal(hasCompletedRun(streamed, 'antigravity'), true);

  assert.equal(hasCompletedRun(JSON.stringify({ event: 'result', result: {} }), 'antigravity'), true);
});

test('extractOutputBody: ignores echoed Task prompt before agent-output-start', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-offset-'));
  try {
    const logPath = path.join(tmpDir, '20261203T230000-opencode-12345.log');
    const header = [
      'agent: provider=opencode workspace=/tmp model=default session=new',
      'agent-unit: ',
      'Task:',
      `Read a file containing ${VALID_OUTCOME_JSON} and message="exiting loop"`,
      '',
      '---',
      '',
      'agent-output-start: 12345',
      '',
    ].join('\n');
    const bodyLine = JSON.stringify({ type: 'step_start', part: { type: 'step-start' } }) + '\n';
    fs.writeFileSync(logPath, header + bodyLine, 'utf8');

    const body = extractOutputBody(logPath);
    assert.equal(hasCompletedRun(body, 'opencode'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('opencode-agent watchdog does not reap a live run when tool_use reads an outcome line', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-live-'));
  const binDir = path.join(tmpDir, 'bin');
  const logsDir = path.join(tmpDir, 'logs');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  try {
    const mockOpencode = path.join(binDir, 'opencode');
    const finalOutcome = JSON.stringify({
      outcome: 'done',
      summary: 'Survived tool_use outcome read',
      changedFiles: [],
      verification: [{ command: 'echo ok', status: 'passed' }],
      blockers: [],
      incomplete: [],
      nextSteps: [],
    });
    const fakeToolUse = JSON.stringify({
      type: 'tool_use',
      part: {
        type: 'tool',
        tool: 'read',
        state: { status: 'completed', output: VALID_OUTCOME_JSON },
      },
    });
    const finalTextEvent = JSON.stringify({
      type: 'text',
      part: { type: 'text', text: finalOutcome },
    });
    const stopEvent = JSON.stringify({
      type: 'step_finish',
      part: { type: 'step-finish', reason: 'stop' },
    });

    // Sleep 9s after tool_use (> 2s poll + 6s watchdog grace period) to prove the
    // watchdog does NOT kill the process when tool_use contains an outcome block.
    fs.writeFileSync(
      mockOpencode,
      `#!/usr/bin/env bash
printf '%s\\n' '${fakeToolUse}'
sleep 9
printf '%s\\n' '${finalTextEvent}'
printf '%s\\n' '${stopEvent}'
exit 0
`,
      { mode: 0o755 },
    );

    execFileSync(path.join(REPO_DIR, 'opencode-agent'), ['Inspect file with outcome line'], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        AGENT_RELAY_OPENCODE_BIN: mockOpencode,
        AGENT_RELAY_LOG_DIR: logsDir,
        AGENT_RELAY_DATA_DIR: dataDir,
        AGENT_RELAY_DB_PATH: path.join(dataDir, 'agents.db'),
        OPENCODE_LOGS: '0',
      },
      timeout: 30000,
    });

    const doneFiles = fs.readdirSync(logsDir).filter((f) => f.endsWith('.done'));
    assert.equal(doneFiles.length, 1);
    const done = JSON.parse(fs.readFileSync(path.join(logsDir, doneFiles[0]), 'utf8'));
    assert.equal(done.exitCode, 0);
    assert.equal(done.result.outcome, 'done');
    assert.equal(done.result.summary, 'Survived tool_use outcome read');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('opencode-agent watchdog still reaps a hanging process after genuine completion', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-reap-'));
  const binDir = path.join(tmpDir, 'bin');
  const logsDir = path.join(tmpDir, 'logs');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  try {
    const mockOpencode = path.join(binDir, 'opencode');
    const finalOutcome = JSON.stringify({
      outcome: 'done',
      summary: 'Reaped after genuine completion',
      changedFiles: [],
      verification: [{ command: 'echo ok', status: 'passed' }],
      blockers: [],
      incomplete: [],
      nextSteps: [],
    });
    const finalTextEvent = JSON.stringify({
      type: 'text',
      part: { type: 'text', text: finalOutcome },
    });
    const stopEvent = JSON.stringify({
      type: 'step_finish',
      part: { type: 'step-finish', reason: 'stop' },
    });

    fs.writeFileSync(
      mockOpencode,
      `#!/usr/bin/env bash
printf '%s\\n' '${finalTextEvent}'
printf '%s\\n' '${stopEvent}'
sleep 30
exit 0
`,
      { mode: 0o755 },
    );

    const startedAt = Date.now();
    execFileSync(path.join(REPO_DIR, 'opencode-agent'), ['Finish then hang'], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        AGENT_RELAY_OPENCODE_BIN: mockOpencode,
        AGENT_RELAY_LOG_DIR: logsDir,
        AGENT_RELAY_DATA_DIR: dataDir,
        AGENT_RELAY_DB_PATH: path.join(dataDir, 'agents.db'),
        OPENCODE_LOGS: '0',
      },
      timeout: 25000,
    });
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs < 20000, `Expected watchdog to reap hanging process well before 30s (took ${elapsedMs}ms)`);

    const doneFiles = fs.readdirSync(logsDir).filter((f) => f.endsWith('.done'));
    assert.equal(doneFiles.length, 1);
    const done = JSON.parse(fs.readFileSync(path.join(logsDir, doneFiles[0]), 'utf8'));
    assert.equal(done.exitCode, 0);
    assert.equal(done.result.outcome, 'done');
    assert.equal(done.result.summary, 'Reaped after genuine completion');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
