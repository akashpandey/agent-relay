import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import openCodePlugin from '../plugins/opencode/agent-relay.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));

test('packaged plugin skills exactly match the canonical skill directory', () => {
  const source = path.join(root, 'skills/agent-relay');
  const files = directory => fs.readdirSync(directory, { recursive: true })
    .filter(file => fs.statSync(path.join(directory, file)).isFile()).sort();
  const expected = files(source);
  for (const plugin of ['plugins/agent-relay', 'plugins/hermes']) {
    const destination = path.join(root, plugin, 'skills/agent-relay');
    assert.ok(fs.existsSync(destination), `${plugin} skill directory missing. Run npm run sync:skills`);
    assert.deepEqual(files(destination), expected, 'Run npm run sync:skills');
    for (const file of expected) {
      assert.equal(fs.readFileSync(path.join(destination, file), 'utf8'),
        fs.readFileSync(path.join(source, file), 'utf8'), `Skill drift in ${plugin}/${file}; run npm run sync:skills`);
    }
  }
});

test('Hermes portable package pins the MCP server to the package version', () => {
  const version = json('package.json').version;
  const plugin = json('plugins/hermes/plugin.json');
  const server = json('plugins/hermes/mcp.json').mcpServers['agent-relay'];
  assert.equal(plugin.name, 'agent-relay');
  assert.equal(plugin.version, version);
  assert.equal(server.type, 'stdio');
  assert.equal(server.command, 'npx');
  assert.deepEqual(server.args, ['-y', '-p', `@akashpandey/agent-relay@${version}`, 'agent-relay-mcp']);
  // The launch-confirmation opt-out belongs to the machine owner; the Hermes package never sets it.
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'plugins/hermes/mcp.json'), 'utf8'), /AGENT_RELAY_SKIP_LAUNCH_CONFIRM/);
  // Env entries may only forward the user's own variables; never hard-code values or secrets.
  for (const [key, value] of Object.entries(server.env || {})) assert.equal(value, `\${${key}}`);
  assert.equal(plugin.extensions['com.nousresearch.hermes'].servers['agent-relay'].trust, 'untrusted');

  // Hermes plugin README must not recommend an unpinned global install.
  const hermesReadme = fs.readFileSync(path.join(root, 'plugins/hermes/README.md'), 'utf8');
  assert.doesNotMatch(hermesReadme, /npm install -g @akashpandey\/agent-relay(?!@)/);

  // Hermes docs must pin the package version and preserve trust: untrusted in manual MCP setup.
  const hermesDoc = fs.readFileSync(path.join(root, 'docs/HERMES.md'), 'utf8');
  assert.doesNotMatch(hermesDoc, /npm install -g @akashpandey\/agent-relay(?!@)/);
  assert.match(hermesDoc, new RegExp(`@akashpandey/agent-relay@${version.replace(/\./g, '\\.')}`));
  assert.match(hermesDoc, /trust:\s*untrusted/);
});

test('native plugin bundles point to real skills and the installed host server', () => {
  for (const marketplace of ['.claude-plugin/marketplace.json', '.agents/plugins/marketplace.json']) {
    const entry = json(marketplace).plugins[0];
    const source = typeof entry.source === 'string' ? entry.source : entry.source.path;
    assert.ok(fs.existsSync(path.join(root, source, 'skills/agent-relay/SKILL.md')));
  }
  for (const manifest of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'plugin.json']) {
    assert.equal(json(`plugins/agent-relay/${manifest}`).name, 'agent-relay');
  }
  const claude = json('plugins/agent-relay/.claude-plugin/plugin.json');
  const codex = json('plugins/agent-relay/.codex-plugin/plugin.json');
  assert.equal(claude.version, json('package.json').version);
  assert.equal(codex.version, claude.version);
  const mcp = json('plugins/agent-relay/.mcp.json');
  assert.deepEqual(json('plugins/agent-relay/mcp_config.json'), mcp);
  assert.equal(mcp.mcpServers['agent-relay'].command, 'sh');
  assert.deepEqual(mcp.mcpServers['agent-relay'].args,
    ['-c', 'if [ -x "$HOME/.local/bin/agent-relay-mcp" ]; then exec "$HOME/.local/bin/agent-relay-mcp"; else exec npx -y -p @akashpandey/agent-relay agent-relay-mcp; fi']);
  assert.ok(fs.existsSync(path.join(root, codex.mcpServers.replace('./', 'plugins/agent-relay/'))));
  assert.ok(fs.existsSync(path.join(root, claude.hooks.replace('./', 'plugins/agent-relay/'))));
  assert.ok(fs.existsSync(path.join(root, codex.hooks.replace('./', 'plugins/agent-relay/'))));
});

test('plugin MCP fallback runs the agent-relay-mcp bin via npx when no host install exists', () => {
  // `npx -y <pkg> agent-relay-mcp` runs the package's default bin (the relay
  // CLI) with "agent-relay-mcp" as an argument; `-p <pkg> agent-relay-mcp` runs the MCP bin.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-plugin-fallback-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/npx-args"\n', { mode: 0o755 });
    const { command, args } = json('plugins/agent-relay/.mcp.json').mcpServers['agent-relay'];
    const result = spawnSync(command, args, { env: { HOME: dir, PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'npx-args'), 'utf8').trim().split('\n'),
      ['-y', '-p', '@akashpandey/agent-relay', 'agent-relay-mcp']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OpenCode v2 plugin exposes an id and appends acceptance guidance to the system prompt', async () => {
  assert.equal(openCodePlugin.id, 'agent-relay');
  const hooks = {};
  await openCodePlugin.setup({ session: { hook: async (name, fn) => { hooks[name] = fn; } } });
  const event = { system: [{ type: 'text', text: 'existing instructions' }] };
  await hooks.context(event);
  assert.equal(event.system[0].text, 'existing instructions');
  assert.match(event.system[1].text, /Check accepted, blockers, incomplete work/);
});
