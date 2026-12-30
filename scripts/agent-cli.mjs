#!/usr/bin/env node
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolveWorkspacePath, configuredWorkspaceEntries } from '../dashboard/workspaces.js';
import { knownWorkspaces, resolveWorkspace } from './runs-shared.mjs';
import { deleteRun, getFilteredRuns, getRun, getWorkspacesFromDb } from '../dashboard/db.js';
import { findLatestWorkspaceSession, buildRelayTakeoverPrompt } from './relay-handoff.mjs';
import { providerEnv } from './provider-env.mjs';
import { runInstallationTui } from './install-tui.mjs';
import { runProbeCommand } from './model-probe.mjs';
import {
  SKIP_HARNESSES,
  SKIP_LAUNCH_CONFIRM,
  hasCodexRelayServer,
  hasUneditableCodexRelayServer,
  readLaunchConfirmSkips,
  removeCodexRelayServer,
  setCodexSkipLaunchConfirm,
} from './launch-confirm.mjs';
import {
  GLOBAL_CONFIG_PATH,
  discoverHostModels,
  generateConfigFileContent,
  loadRoutingConfig,
  matchRoute,
} from './routing-config.mjs';

const __filename = fileURLToPath(import.meta.url);
const repoDir = path.resolve(path.dirname(__filename), '..');
const logsDir = process.env.AGENT_RELAY_LOG_DIR || process.env.SUBAGENT_LOG_DIR || path.join(repoDir, 'logs');
const providers = new Map([
  ['opencode', 'opencode-agent'],
  ['codex', 'codex-agent'],
  ['claude', 'claude-agent'],
  ['antigravity', 'antigravity-agent'],
  ['agy', 'antigravity-agent'],
]);

const cmdName = process.env.AGENT_RELAY_CLI_NAME || process.env.SUBAGENT_CLI_NAME || 'relay';

function usage() {
  console.log(`Usage:
  ${cmdName} <provider> [--model <model>] [wrapper-args...] "task"
  ${cmdName} <workspace> <provider> [--model <model>] [wrapper-args...] "task"
  ${cmdName} route [workspace] <route> "task"
  ${cmdName} takeover [workspace] <provider> [instructions...] [--model <model>]
  ${cmdName} init [--tui]
  ${cmdName} config init [--global]
  ${cmdName} install [--tui] [--dashboard|--no-dashboard] [--hooks|--no-hooks]
      [--skip-launch-confirm=claude,codex,opencode,agy|none]
  ${cmdName} update [--check]
  ${cmdName} uninstall [--dry-run] [--purge] [--yes]
  ${cmdName} --version
  ${cmdName} mcp install
  ${cmdName} workspaces
  ${cmdName} doctor
  ${cmdName} dashboard [restart]
  ${cmdName} attention [workspace]
  ${cmdName} prune [--confirm] [--older-than 30d] [--workspace name] [--outcome outcome]
  ${cmdName} result [--last | workspace | log-or-pid]
  ${cmdName} open [--browser] [--last | workspace | log]
  ${cmdName} last [workspace]
  ${cmdName} models [provider]
  ${cmdName} probe <provider> --model <model> [--timeout 30] [--json]
  ${cmdName} continue [workspace] "task" [--to <provider>]

Aliases: relay, agent (takeover alias: handoff)
Providers: ${[...providers.keys()].join(', ')}`);
}

function displayPath(value) {
  const home = os.homedir();
  return value === home || value.startsWith(`${home}/`) ? `~${value.slice(home.length)}` : value;
}

function discoverWorkspaces(codeRoot) {
  try {
    return fs.readdirSync(codeRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => ({ name: entry.name, path: path.join(codeRoot, entry.name) }))
      .filter(entry => fs.existsSync(path.join(entry.path, '.git')))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    console.error(`${cmdName}: cannot scan ${codeRoot}: ${err.message}`);
    process.exit(1);
  }
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => {
    rl.close();
    resolve(answer.trim());
  }));
}

async function initWorkspaces() {
  const configPath = process.env.AGENT_RELAY_WORKSPACES_CONFIG || process.env.SUBAGENT_WORKSPACES_CONFIG ||
    path.join(os.homedir(), '.config', 'agent-relay', 'workspaces.json');
  if (fs.existsSync(configPath)) {
    console.log(`${cmdName}: ${configPath} already exists`);
    return;
  }

  const codeRoot = path.resolve(process.env.CODE_ROOT || process.env.AGENT_RELAY_CODE_ROOT || process.env.SUBAGENT_CODE_ROOT || path.join(os.homedir(), 'Code'));
  console.log(`Scanning ${displayPath(codeRoot)} for git repositories...`);
  const workspaces = discoverWorkspaces(codeRoot);
  console.log(`Found ${workspaces.length} workspaces:`);
  const width = String(workspaces.length).length;
  const nameWidth = Math.max(1, ...workspaces.map(ws => ws.name.length));
  workspaces.forEach((ws, index) => {
    console.log(`  ${String(index + 1).padStart(width)}. ${ws.name.padEnd(nameWidth)}  ${ws.path}`);
  });

  const answer = await ask(`\nWrite these to ${configPath}? [Y/n] `);
  if (answer && !['y', 'yes'].includes(answer.toLowerCase())) {
    console.log('Cancelled');
    return;
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(Object.fromEntries(workspaces.map(ws => [ws.name, ws.path])), null, 2)}\n`);
  console.log(`✓ Wrote ${workspaces.length} workspaces to ${configPath}`);
}

// Keep only the owner's settings from an existing MCP entry and rebuild the
// transport, then apply --skip-launch-confirm (null leaves the env as it was).
function ownerSettings(entry, envKey, skip, flags = ['disabled']) {
  const kept = {};
  if (isPlainObject(entry)) {
    if (isPlainObject(entry[envKey])) kept[envKey] = { ...entry[envKey] };
    for (const flag of flags) if (typeof entry[flag] === 'boolean') kept[flag] = entry[flag];
  }
  if (skip === true) kept[envKey] = { ...kept[envKey], [SKIP_LAUNCH_CONFIRM]: '1' };
  else if (skip === false && kept[envKey] && SKIP_LAUNCH_CONFIRM in kept[envKey]) {
    delete kept[envKey][SKIP_LAUNCH_CONFIRM];
    if (!Object.keys(kept[envKey]).length) delete kept[envKey];
  }
  return kept;
}

async function installMcp(onlyProviders = null, skipConfirm = null) {
  const home = os.homedir();
  const mcpBin = path.join(home, '.local', 'bin', 'agent-relay-mcp');
  const fallbackBin = path.join(repoDir, 'agent-relay-mcp');
  const targetBin = fs.existsSync(mcpBin) ? mcpBin : fallbackBin;

  console.log(`Setting up agent-relay MCP server (${targetBin})...\n`);
  let configuredCount = 0;
  const results = new Map();
  const enabled = provider => !onlyProviders || onlyProviders.has(provider);
  const skip = harness => (skipConfirm ? skipConfirm.has(harness) : null);

  // 1. Claude Code (~/.claude.json)
  if (enabled('claude')) try {
    const claudePath = path.join(home, '.claude.json');
    let claudeConfig = {};
    if (fs.existsSync(claudePath)) {
      try { claudeConfig = JSON.parse(fs.readFileSync(claudePath, 'utf8')); }
      catch (err) {
        // Never overwrite an unreadable existing config; report and preserve it.
        throw new Error(`unreadable ${displayPath(claudePath)} (${err.message}); not overwriting`);
      }
      if (typeof claudeConfig !== 'object' || claudeConfig === null) throw new Error(`${displayPath(claudePath)} is not a JSON object; not overwriting`);
    }
    claudeConfig.mcpServers = claudeConfig.mcpServers || {};
    claudeConfig.mcpServers['agent-relay'] = { command: targetBin, ...ownerSettings(claudeConfig.mcpServers['agent-relay'], 'env', skip('claude')) };
    writeFileAtomic(claudePath, JSON.stringify(claudeConfig, null, 2) + '\n');
    console.log(`✓ Configured Claude Code (${displayPath(claudePath)})`);
    configuredCount++;
    results.set('claude', 'registered');
  } catch (err) {
    console.error(`✗ Claude Code: ${err.message}`);
    results.set('claude', `failed: ${err.message}`);
  }

  // 2. OpenCode (~/.config/opencode/opencode.json)
  if (enabled('opencode')) try {
    const opencodeDir = path.join(home, '.config', 'opencode');
    const opencodePath = path.join(opencodeDir, 'opencode.json');
    if (onlyProviders || fs.existsSync(opencodeDir) || fs.existsSync(opencodePath)) {
      let opencodeConfig = {};
      if (fs.existsSync(opencodePath)) {
        try { opencodeConfig = JSON.parse(fs.readFileSync(opencodePath, 'utf8')); }
        catch (err) {
          throw new Error(`unreadable ${displayPath(opencodePath)} (${err.message}); not overwriting`);
        }
        if (typeof opencodeConfig !== 'object' || opencodeConfig === null) throw new Error(`${displayPath(opencodePath)} is not a JSON object; not overwriting`);
      }
      opencodeConfig.mcp = opencodeConfig.mcp || {};
      opencodeConfig.mcp['agent-relay'] = {
        type: 'local',
        command: [targetBin],
        enabled: true,
        ...ownerSettings(opencodeConfig.mcp['agent-relay'], 'environment', skip('opencode'), ['enabled', 'disabled']),
      };
      fs.mkdirSync(opencodeDir, { recursive: true });
      writeFileAtomic(opencodePath, JSON.stringify(opencodeConfig, null, 2) + '\n');
      console.log(`✓ Configured OpenCode (${displayPath(opencodePath)})`);
      configuredCount++;
      results.set('opencode', 'registered');
    }
  } catch (err) {
    console.error(`✗ OpenCode: ${err.message}`);
    results.set('opencode', `failed: ${err.message}`);
  }

  // 3. Antigravity CLI (~/.gemini/config/mcp_config.json). Current agy reads MCP
  // servers only from this shared config; ~/.gemini/antigravity-cli/mcp_config.json
  // (used by older installs) is ignored, which left sessions without run_agent.
  if (enabled('agy')) try {
    const agyCliDir = path.join(home, '.gemini', 'config');
    const agyConfigPath = path.join(agyCliDir, 'mcp_config.json');
    if (onlyProviders || fs.existsSync(path.join(home, '.gemini'))) {
      let agyConfig = {};
      if (fs.existsSync(agyConfigPath)) {
        try { agyConfig = JSON.parse(fs.readFileSync(agyConfigPath, 'utf8')); }
        catch (err) {
          throw new Error(`unreadable ${displayPath(agyConfigPath)} (${err.message}); not overwriting`);
        }
        if (!isPlainObject(agyConfig)) throw new Error(`${displayPath(agyConfigPath)} is not a JSON object; not overwriting`);
      }
      if (!('mcpServers' in agyConfig)) agyConfig.mcpServers = {};
      if (!isPlainObject(agyConfig.mcpServers)) {
        throw new Error(`${displayPath(agyConfigPath)}: mcpServers is not a JSON object; not overwriting`);
      }
      // Keep only the owner's settings (env such as the Codex opt-in, disabled)
      // and rebuild the transport, so a stale url/headers/args never survives.
      // On first registration here, carry them over from the legacy file.
      let previousAgy = agyConfig.mcpServers['agent-relay'];
      if (previousAgy === undefined) previousAgy = readJsonMcpEntry(path.join(home, '.gemini', 'antigravity-cli', 'mcp_config.json'), 'mcpServers', 'agent-relay');
      agyConfig.mcpServers['agent-relay'] = { command: targetBin, ...ownerSettings(previousAgy, 'env', skip('agy')) };
      fs.mkdirSync(agyCliDir, { recursive: true });
      writeFileAtomic(agyConfigPath, JSON.stringify(agyConfig, null, 2) + '\n');
      console.log(`✓ Configured Antigravity CLI (${displayPath(agyConfigPath)})`);
      configuredCount++;
      results.set('agy', 'registered');
    }
  } catch (err) {
    console.error(`✗ Antigravity: ${err.message}`);
    results.set('agy', `failed: ${err.message}`);
  }

  // 4. OpenAI Codex CLI (~/.codex/config.toml)
  if (enabled('codex')) try {
    const codexDir = path.join(home, '.codex');
    const codexPath = path.join(codexDir, 'config.toml');
    if (onlyProviders || fs.existsSync(codexDir)) {
      fs.mkdirSync(codexDir, { recursive: true });
      const original = fs.existsSync(codexPath) ? fs.readFileSync(codexPath, 'utf8') : '';
      const manual = reason => new Error(`cannot safely edit ${displayPath(codexPath)} (${reason}); left unchanged. ` +
        `Add or remove ${SKIP_LAUNCH_CONFIRM} = "1" in the env of the agent-relay MCP server by hand`);
      let content = original;
      const registered = hasCodexRelayServer(content);
      if (!registered) {
        if (hasUneditableCodexRelayServer(content)) throw manual('agent-relay is defined without its own table header');
        content += `\n[mcp_servers.agent_relay]\ncommand = "${targetBin}"\nstartup_timeout_sec = 60\n`;
      }
      if (skipConfirm) {
        try { content = setCodexSkipLaunchConfirm(content, skip('codex')); }
        catch (err) { throw manual(err.message); }
      }
      if (content !== original) writeFileAtomic(codexPath, content);
      console.log(`✓ ${registered ? 'OpenAI Codex already configured' : 'Configured OpenAI Codex'} (${displayPath(codexPath)})`);
      configuredCount++;
      results.set('codex', 'registered');
    }
  } catch (err) {
    console.error(`✗ Codex: ${err.message}`);
    results.set('codex', `failed: ${err.message}`);
  }

  // 5. Hermes Agent (YAML config; register through its own CLI rather than editing YAML)
  // Like the other harnesses, `relay mcp install` (no explicit selection) only
  // configures Hermes when it is actually installed.
  if (enabled('hermes') && (onlyProviders || resolveCommand('hermes'))) try {
    const hermesBin = resolveCommand('hermes');
    if (!hermesBin) throw new Error('hermes CLI not found');
    if (hermesHasRelay(hermesBin)) {
      console.log('✓ Hermes Agent already configured (hermes mcp get agent-relay)');
    } else {
      // `hermes mcp add` probes the server, then asks "Enable all N tools? [Y/n/select]".
      // Without an answer it prints "Cancelled." yet exits 0, so answer "y" and verify.
      const add = spawnSync(hermesBin, ['mcp', 'add', 'agent-relay', '--command', targetBin], {
        input: 'y\n', encoding: 'utf8', timeout: 120000, env: process.env,
      });
      if (!hermesHasRelay(hermesBin)) {
        const detail = `${add.stderr || ''}${add.stdout || ''}`.trim().split('\n').filter(Boolean).pop() || `exit ${add.status}`;
        throw new Error(`hermes mcp add did not register agent-relay (${detail})`);
      }
      console.log('✓ Configured Hermes Agent (hermes mcp add agent-relay)');
    }
    configuredCount++;
    results.set('hermes', 'registered');
  } catch (err) {
    console.error(`✗ Hermes Agent: ${err.message}`);
    results.set('hermes', `failed: ${err.message}`);
  }

  console.log(`\nMCP setup complete across ${configuredCount} detected harness(es).`);
  return results;
}

function hermesHasRelay(hermesBin) {
  const get = spawnSync(hermesBin, ['mcp', 'get', 'agent-relay'], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 60000, env: process.env,
  });
  return get.status === 0;
}

function hermesSkillDir(home) {
  return path.join(process.env.HERMES_HOME || path.join(home, '.hermes'), 'skills', 'agent-relay');
}

function removeHermesMcpEntry(dryRun) {
  const hermesBin = resolveCommand('hermes');
  if (!hermesBin) return 'not found';
  if (!hermesHasRelay(hermesBin)) return 'not configured';
  if (dryRun) return 'would remove';
  spawnSync(hermesBin, ['mcp', 'remove', 'agent-relay'], { input: 'y\n', encoding: 'utf8', timeout: 60000, env: process.env });
  return hermesHasRelay(hermesBin) ? 'failed: still configured (run: hermes mcp remove agent-relay)' : 'removed';
}

const installHarnesses = [
  ['opencode', 'opencode'],
  ['agy', 'agy'],
  ['claude', 'claude'],
  ['codex', 'codex'],
  // Hermes is an MCP client harness only: it delegates through agent-relay but
  // is never a delegation target, so it has no provider wrapper.
  ['hermes', 'hermes'],
];

function resolveCommand(command) {
  const mode = fs.constants.X_OK;
  const home = process.env.HOME || os.homedir();
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.local', 'bin'),
  ];
  for (const dir of dirs) {
    if (!dir) continue;
    try {
      const candidate = path.join(dir, command);
      fs.accessSync(candidate, mode);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}

function commandOnPath(command) {
  return resolveCommand(command) !== null;
}

function printDashboardCommands() {
  console.log(`Dashboard (Docker, from ${repoDir}): docker compose up -d`);
  console.log(`Dashboard (foreground): ${path.join(repoDir, 'agent-dashboard')}`);
}

async function installDashboard(mode) {
  if (!process.stdout.isTTY || mode === 'no') {
    printDashboardCommands();
    return;
  }

  // The TUI records the user's explicit choice; mode 'yes' honors it instead of
  // defaulting to Docker whenever it is available.
  const composePath = path.join(repoDir, 'docker-compose.yml');
  const dockerEligible = process.platform === 'linux' && fs.existsSync(composePath);
  const requestedMode = mode === 'yes' ? (process.env.AGENT_RELAY_DASHBOARD_MODE || (dockerEligible ? 'docker' : 'background')) : null;

  if (requestedMode !== 'background' && dockerEligible) {
    const dockerReady = spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
    if (dockerReady) {
      const answer = requestedMode === 'docker' ? 'yes' : mode === 'yes' ? 'yes' : await ask('Start the dashboard with Docker? [y/N] ');
      if (['y', 'yes'].includes(answer.toLowerCase())) {
        const child = spawnSync('docker', ['compose', 'up', '-d'], { cwd: repoDir, stdio: 'inherit' });
        if (child.status === 0) return;
        console.error(`${cmdName}: docker compose failed`);
      }
    }
    if (requestedMode === 'docker') {
      printDashboardCommands();
      return;
    }
  }

  const answer = (requestedMode === 'background' || mode === 'yes') ? 'yes' : await ask('Launch the dashboard in the background instead? [y/N] ');
  if (['y', 'yes'].includes(answer.toLowerCase())) {
    const child = spawn(path.join(repoDir, 'agent-dashboard'), [], { cwd: repoDir, detached: true, stdio: 'ignore' });
    child.unref();
    console.log('Dashboard started: http://127.0.0.1:4242');
    return;
  }
  printDashboardCommands();
}

async function installHooks(mode) {
  const home = os.homedir();
  const claudeDir = path.join(home, '.claude');
  if (!fs.existsSync(claudeDir)) return 'skipped: claude not detected';

  const settingsPath = path.join(claudeDir, 'settings.json');
  let settings = {};
  if (fs.existsSync(settingsPath)) {
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch {}
  }
  const hookCommand = `node "${path.join(repoDir, 'plugins', 'agent-relay', 'hooks', 'agent-relay-activate.js')}"`;
  const existingEntries = settings.hooks?.SessionStart || [];
  const already = existingEntries.some(entry => (entry.hooks || []).some(h => h.command === hookCommand));
  if (already) return 'already installed';

  if (mode === 'no') return 'skipped';
  let confirmed = mode === 'yes';
  if (!confirmed) {
    if (!process.stdout.isTTY) return 'skipped (non-interactive)';
    const answer = await ask('Install a SessionStart hook so Claude Code reminds itself agent-relay is available? [y/N] ');
    confirmed = ['y', 'yes'].includes(answer.toLowerCase());
  }
  if (!confirmed) return 'skipped (not confirmed)';

  settings.hooks = settings.hooks || {};
  settings.hooks.SessionStart = existingEntries.concat([{
    matcher: 'startup|resume|clear|compact',
    hooks: [{ type: 'command', command: hookCommand, timeout: 5 }],
  }]);
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
  return 'registered';
}

function colorSummaryLine(line, useColor) {
  if (!useColor) return line;
  if (line.includes('failed')) return `\x1b[31m${line}\x1b[0m`;
  if (line.includes('skill+bin ok') && line.includes('mcp registered')) return `\x1b[32m${line}\x1b[0m`;
  if (line.includes('not found on PATH, skipped')) return `\x1b[33m${line}\x1b[0m`;
  return line;
}

// null when the flag is absent (keep what each harness has), else the harnesses to turn off.
function parseSkipLaunchConfirm(argv) {
  const prefix = '--skip-launch-confirm=';
  const values = argv.filter(arg => arg.startsWith(prefix)).map(arg => arg.slice(prefix.length));
  if (!values.length) return null;
  const fail = message => {
    console.error(`${cmdName}: ${message}`);
    process.exit(2);
  };
  if (values.length > 1) fail('--skip-launch-confirm may be given only once');
  if (argv.includes('--tui')) fail('--skip-launch-confirm cannot be combined with --tui (the wizard asks for it)');
  if (values[0] === 'none') return new Set();
  const names = values[0].split(',').map(name => name.trim()).filter(Boolean);
  if (!names.length) fail(`--skip-launch-confirm needs a value: ${SKIP_HARNESSES.join(',')} or none`);
  for (const name of names) {
    if (name === 'hermes') fail('launch confirmation is never turned off for Hermes by the installer (see docs/HERMES.md)');
    if (!SKIP_HARNESSES.includes(name)) fail(`unknown harness: ${name} (use ${SKIP_HARNESSES.join(',')} or none)`);
  }
  return new Set(names);
}

async function installRelay(argv) {
  const skipConfirm = parseSkipLaunchConfirm(argv);
  if (argv.includes('--tui') || (!argv.length && process.stdout.isTTY && !process.env.CI)) {
    return runInstallationTui();
  }

  const validFlags = ['--tui', '--dashboard', '--no-dashboard', '--hooks', '--no-hooks'];
  const invalid = argv.filter(arg => !validFlags.includes(arg) && !arg.startsWith('--skip-launch-confirm='));
  if (invalid.length || (argv.includes('--dashboard') && argv.includes('--no-dashboard')) ||
      (argv.includes('--hooks') && argv.includes('--no-hooks'))) {
    console.error(`Usage: ${cmdName} install [--tui] [--dashboard|--no-dashboard] [--hooks|--no-hooks] [--skip-launch-confirm=${SKIP_HARNESSES.join(',')}|none]`);
    process.exit(2);
  }

  const envSelected = process.env.AGENT_RELAY_SELECTED_PROVIDERS !== undefined
    ? new Set(process.env.AGENT_RELAY_SELECTED_PROVIDERS.split(',').map(s => s.trim()).filter(Boolean))
    : null;
  const detected = new Set(
    installHarnesses
      .filter(([provider, command]) => (!envSelected || envSelected.has(provider)) && commandOnPath(command))
      .map(([provider]) => provider)
  );
  const links = spawnSync(path.join(repoDir, 'install-skill'), [], { cwd: repoDir, stdio: 'inherit', env: process.env });
  const linksOk = links.status === 0;
  const mcp = await installMcp(detected, skipConfirm);

  const useColor = Boolean(process.stdout.isTTY) && !('NO_COLOR' in process.env && process.env.NO_COLOR !== '');

  console.log('\nInstall summary:');
  for (const [provider] of installHarnesses) {
    const line = !detected.has(provider)
      ? `${provider}: not found on PATH, skipped`
      : `${provider}: skill+bin ${linksOk ? 'ok' : 'failed'}, mcp ${mcp.get(provider) || 'failed'}`;
    console.log(colorSummaryLine(line, useColor));
  }
  for (const harness of readLaunchConfirmSkips(os.homedir())) {
    console.log(`${harness}: launch confirmation off (delegates start without asking)`);
  }
  for (const harness of skipConfirm || []) {
    if (!detected.has(harness)) console.log(`${harness}: not set up in this run, so --skip-launch-confirm did not apply to it`);
  }

  const hooksMode = argv.includes('--hooks') ? 'yes' : argv.includes('--no-hooks') ? 'no' : 'ask';
  const hooksResult = await installHooks(hooksMode);
  console.log(`hooks (Claude Code): ${hooksResult}`);

  console.log('\nAuto-discovering host models and setting up routing config...');
  const discovered = discoverHostModels(repoDir);
  const totalModels = Object.values(discovered).reduce((sum, list) => sum + list.length, 0);
  const providersWithModels = Object.keys(discovered).filter(k => discovered[k]?.length > 0);

  if (!fs.existsSync(GLOBAL_CONFIG_PATH)) {
    fs.mkdirSync(path.dirname(GLOBAL_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(GLOBAL_CONFIG_PATH, generateConfigFileContent(discovered));
    console.log(`✓ Discovered ${totalModels} model(s) across ${providersWithModels.join(', ') || 'installed harnesses'}`);
    console.log(`✓ Created global routing config: ${displayPath(GLOBAL_CONFIG_PATH)}`);
  } else {
    console.log(`✓ Routing config exists: ${displayPath(GLOBAL_CONFIG_PATH)} (${totalModels} host model(s) detected)`);
  }

  if (!linksOk || [...mcp.values()].some(result => result.startsWith('failed:'))) process.exitCode = 1;
  const dashboardMode = argv.includes('--dashboard') ? 'yes' : argv.includes('--no-dashboard') ? 'no' : 'ask';
  await installDashboard(dashboardMode);

  const harnessLabels = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', agy: 'Antigravity', hermes: 'Hermes Agent' };
  const readyProviders = installHarnesses
    .filter(([p]) => detected.has(p) && linksOk && mcp.get(p) === 'registered')
    .map(([p]) => p);
  // Hermes can drive delegation but cannot be delegated to.
  const delegateTargets = readyProviders.filter(p => p !== 'hermes');

  console.log('\nNext steps:');
  if (readyProviders.length && !delegateTargets.length) {
    console.log('  Hermes Agent is connected, but no provider CLI was found to delegate to.');
    console.log('  Install and log in to claude, codex, opencode, or agy, then rerun: relay install');
  } else if (readyProviders.length) {
    const primaryId = readyProviders[0];
    const targetId = delegateTargets.find(p => p !== primaryId) || delegateTargets[0];
    const primary = harnessLabels[primaryId] || primaryId;
    const target = harnessLabels[targetId] || targetId;
    console.log(`  Open ${primary} (restart it if already open) and ask:`);
    console.log(`    "Use agent-relay to have ${target} review this repository and summarize key features."`);
    console.log('  Dashboard: http://localhost:4242');
  } else {
    console.log('  See docs/GETTING_STARTED.md for provider setup and verification.');
  }
  console.log(`  Routing config: ${displayPath(GLOBAL_CONFIG_PATH)} (optional — auto-picks a provider/model when you don't name one)`);
}

// Replace a config file without ever leaving it truncated: write an
// exclusively created sibling temp file, then rename it over the target.
// A symlinked config is followed so the linked file is updated, an existing
// file keeps its mode, a new file gets the default umask-based mode, and a
// read-only file is refused rather than replaced.
function writeFileAtomic(filePath, content) {
  let target = filePath;
  let mode = null;
  try {
    target = fs.realpathSync(filePath);
    mode = fs.statSync(target).mode & 0o777;
    fs.accessSync(target, fs.constants.W_OK);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    let isLink = false;
    try { isLink = fs.lstatSync(filePath).isSymbolicLink(); } catch {}
    if (isLink) throw new Error(`${displayPath(filePath)} is a symlink to a missing file; not overwriting`);
  }
  const tmp = path.join(path.dirname(target), `.agent-relay-${crypto.randomBytes(6).toString('hex')}.tmp`);
  let created = false;
  try {
    const fd = fs.openSync(tmp, 'wx', mode ?? 0o666);
    created = true;
    try {
      fs.writeFileSync(fd, content);
      if (mode !== null) fs.fchmodSync(fd, mode);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } catch (err) {
    if (created) { try { fs.rmSync(tmp, { force: true }); } catch {} }
    throw err;
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Best-effort read of one MCP entry; undefined when absent or unreadable.
function readJsonMcpEntry(filePath, rootKey, serverKey) {
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return isPlainObject(data?.[rootKey]) ? data[rootKey][serverKey] : undefined;
  } catch {
    return undefined;
  }
}

// Report one status for a provider whose entry may live in several files:
// entries are { file, result }; a skipped file is named so it can be fixed.
function mergeRemovalResults(entries) {
  const results = entries.map(entry => entry.result);
  const skipped = entries
    .filter(entry => entry.result.startsWith('skipped'))
    .map(entry => `${displayPath(entry.file)} ${entry.result}`);
  for (const wanted of ['removed', 'would remove']) {
    if (results.includes(wanted)) return skipped.length ? `${wanted}; ${skipped.join('; ')}` : wanted;
  }
  if (skipped.length) return skipped.join('; ');
  return results.includes('not configured') ? 'not configured' : 'not found';
}

function removeJsonMcpEntry(filePath, rootKey, serverKey, dryRun) {
  if (!fs.existsSync(filePath)) return 'not found';
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return `skipped (unreadable JSON: ${err.message})`;
  }
  if (!isPlainObject(data)) return 'skipped (not a JSON object)';
  if (data[rootKey] === undefined) return 'not configured';
  if (!isPlainObject(data[rootKey])) return `skipped (${rootKey} is not a JSON object)`;
  if (!(serverKey in data[rootKey])) return 'not configured';
  if (!dryRun) {
    delete data[rootKey][serverKey];
    try {
      writeFileAtomic(filePath, JSON.stringify(data, null, 2) + '\n');
    } catch (err) {
      return `skipped (write failed: ${err.message})`;
    }
  }
  return dryRun ? 'would remove' : 'removed';
}

function removeCodexTomlEntry(filePath, dryRun) {
  if (!fs.existsSync(filePath)) return 'not found';
  const updated = removeCodexRelayServer(fs.readFileSync(filePath, 'utf8'));
  if (updated === null) return 'not configured';
  if (!dryRun) {
    try {
      writeFileAtomic(filePath, updated);
    } catch (err) {
      return `skipped (write failed: ${err.message})`;
    }
  }
  return dryRun ? 'would remove' : 'removed';
}

function removeClaudeHook(home, dryRun) {
  const settingsPath = path.join(home, '.claude', 'settings.json');
  if (!fs.existsSync(settingsPath)) return 'not found';
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  } catch (err) {
    return `skipped (unreadable JSON: ${err.message})`;
  }
  const entries = settings.hooks?.SessionStart;
  if (!Array.isArray(entries)) return 'not configured';
  const filtered = entries.filter(
    entry => !(entry.hooks || []).some(h => typeof h?.command === 'string' && h.command.includes('agent-relay-activate.js'))
  );
  if (filtered.length === entries.length) return 'not configured';
  if (!dryRun) {
    if (filtered.length) settings.hooks.SessionStart = filtered;
    else delete settings.hooks.SessionStart;
    if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
  }
  return dryRun ? 'would remove' : 'removed';
}

async function uninstallRelay(argv) {
  const validFlags = ['--dry-run', '--purge', '--yes', '-y'];
  const invalid = argv.filter(arg => !validFlags.includes(arg));
  if (invalid.length) {
    console.error(`Usage: ${cmdName} uninstall [--dry-run] [--purge] [--yes]`);
    process.exit(2);
  }
  const dryRun = argv.includes('--dry-run');
  const purge = argv.includes('--purge');
  const autoYes = argv.includes('--yes') || argv.includes('-y');

  if (!dryRun && !autoYes && process.stdout.isTTY && process.stdin.isTTY) {
    const answer = await ask(`Remove agent-relay symlinks, MCP entries, and hooks${purge ? ' (plus ~/.config/agent-relay)' : ''}? [y/N] `);
    if (!['y', 'yes'].includes(answer.toLowerCase())) {
      console.log('Uninstall cancelled.');
      return;
    }
  }

  const home = process.env.HOME || os.homedir();

  // 1. Stop dashboard (unless dry-run or disabled for tests)
  if (!dryRun && process.env.AGENT_RELAY_SKIP_STOP_DASHBOARD !== '1') {
    const composePath = path.join(repoDir, 'docker-compose.yml');
    if (fs.existsSync(composePath)) {
      const containers = spawnSync('docker', ['ps', '-q',
        '--filter', `label=com.docker.compose.project.config_files=${composePath}`,
        '--filter', 'label=com.docker.compose.service=agent-dashboard',
      ], { encoding: 'utf8' }).stdout?.trim();
      if (containers) spawnSync('docker', ['stop', ...containers.split(/\s+/)], { stdio: 'ignore' });
    }
    if (process.platform === 'linux') {
      const dashboard = path.join(repoDir, 'dashboard', 'server.js');
      for (const pid of fs.existsSync('/proc') ? fs.readdirSync('/proc') : []) {
        if (!/^\d+$/.test(pid)) continue;
        try {
          const [executable, script] = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
          if (path.basename(executable) === 'node' && script === dashboard) {
            process.kill(Number(pid), 'SIGTERM');
          }
        } catch {
          // Exited, inaccessible, or otherwise not identifiable as our dashboard.
        }
      }
    }
  }

  // 2. Remove skill symlinks (only symlinks; restore any .pre-relay-backup)
  const skillPaths = [
    path.join(home, '.agents', 'skills', 'agent-relay'),
    path.join(home, '.claude', 'skills', 'agent-relay'),
    path.join(home, '.gemini', 'skills', 'agent-relay'),
    path.join(home, '.gemini', 'antigravity', 'skills', 'agent-relay'),
    path.join(home, '.config', 'opencode', 'skills', 'agent-relay'),
    path.join(home, '.codex', 'skills', 'agent-relay'),
    hermesSkillDir(home),
  ];
  let removedSkills = 0;
  for (const target of skillPaths) {
    try {
      if (fs.lstatSync(target).isSymbolicLink()) {
        if (!dryRun) {
          fs.unlinkSync(target);
          const backup = `${target}.pre-relay-backup`;
          if (fs.existsSync(backup)) fs.renameSync(backup, target);
        }
        removedSkills++;
      }
    } catch {}
  }

  // 3. Remove CLI symlinks from ~/.local/bin (only symlinks)
  const cliBins = [
    'antigravity-agent', 'claude-agent', 'codex-agent', 'opencode-agent',
    'opencode-agent-fallback', 'agent-wait', 'agent-dashboard', 'agent-doctor',
    'agent-relay-mcp', 'agent', 'relay',
  ];
  let removedBins = 0;
  for (const bin of cliBins) {
    const target = path.join(home, '.local', 'bin', bin);
    try {
      if (fs.lstatSync(target).isSymbolicLink()) {
        if (!dryRun) fs.unlinkSync(target);
        removedBins++;
      }
    } catch {}
  }

  // 4. Remove MCP server entries & Claude SessionStart hook
  const mcpResults = {
    claude: removeJsonMcpEntry(path.join(home, '.claude.json'), 'mcpServers', 'agent-relay', dryRun),
    opencode: removeJsonMcpEntry(path.join(home, '.config', 'opencode', 'opencode.json'), 'mcp', 'agent-relay', dryRun),
    agy: mergeRemovalResults([
      path.join(home, '.gemini', 'config', 'mcp_config.json'),
      // Entry written by agent-relay before this fix.
      path.join(home, '.gemini', 'antigravity-cli', 'mcp_config.json'),
    ].map(file => ({ file, result: removeJsonMcpEntry(file, 'mcpServers', 'agent-relay', dryRun) }))),
    codex: removeCodexTomlEntry(path.join(home, '.codex', 'config.toml'), dryRun),
    hermes: removeHermesMcpEntry(dryRun),
  };
  const hookResult = removeClaudeHook(home, dryRun);

  // 5. Optional --purge of ~/.config/agent-relay
  const configDir = path.join(home, '.config', 'agent-relay');
  let configStatus = fs.existsSync(configDir) ? 'kept (pass --purge to remove)' : 'not found';
  if (purge && fs.existsSync(configDir)) {
    if (!dryRun) fs.rmSync(configDir, { recursive: true, force: true });
    configStatus = dryRun ? 'would remove' : 'removed';
  }

  const verb = dryRun ? 'Would remove' : 'Removed';
  console.log(`\nUninstall summary${dryRun ? ' (dry run)' : ''}:`);
  console.log(`  skill symlinks: ${verb.toLowerCase()} ${removedSkills}`);
  console.log(`  CLI symlinks (~/.local/bin): ${verb.toLowerCase()} ${removedBins}`);
  console.log(`  MCP (claude): ${mcpResults.claude}`);
  console.log(`  MCP (opencode): ${mcpResults.opencode}`);
  console.log(`  MCP (agy): ${mcpResults.agy}`);
  console.log(`  MCP (codex): ${mcpResults.codex}`);
  console.log(`  MCP (hermes): ${mcpResults.hermes}`);
  console.log(`  hooks (Claude Code): ${hookResult}`);
  console.log(`  config (${displayPath(configDir)}): ${configStatus}`);
  console.log('\nTo finish removing the global package, run:');
  console.log('  npm uninstall -g @akashpandey/agent-relay');
}

function readPackageMeta() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'));
    return { name: pkg.name || '@akashpandey/agent-relay', version: pkg.version || '0.0.0' };
  } catch {
    return { name: '@akashpandey/agent-relay', version: '0.0.0' };
  }
}

function compareSemver(a, b) {
  const pa = String(a).replace(/^v/, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function updateRelay(argv) {
  const validFlags = ['--check'];
  const invalid = argv.filter(arg => !validFlags.includes(arg));
  if (invalid.length) {
    console.error(`Usage: ${cmdName} update [--check]`);
    process.exit(2);
  }
  const checkOnly = argv.includes('--check');
  const { name, version: current } = readPackageMeta();
  const registryUrl = process.env.AGENT_RELAY_NPM_REGISTRY_URL || `https://registry.npmjs.org/${name}/latest`;

  let latest;
  try {
    const res = await fetch(registryUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    latest = data?.version;
    if (!latest) throw new Error('missing version field');
  } catch (err) {
    console.error(`${cmdName}: failed to check for updates (${err.message})`);
    process.exitCode = 1;
    return;
  }

  const isGitCheckout = fs.existsSync(path.join(repoDir, '.git'));
  if (compareSemver(current, latest) >= 0) {
    console.log(`agent-relay v${current} is up to date (latest: v${latest}).`);
    return;
  }

  console.log(`Update available: v${current} -> v${latest}`);
  if (checkOnly) {
    console.log(isGitCheckout
      ? `Run \`${cmdName} update\` (or \`git pull --ff-only\` in ${repoDir}) to update.`
      : `Run \`${cmdName} update\` (or \`npm install -g ${name}@latest\`) to update.`);
    return;
  }

  if (isGitCheckout) {
    console.log(`Updating git checkout in ${repoDir}...`);
    const pull = spawnSync('git', ['pull', '--ff-only'], { cwd: repoDir, stdio: 'inherit' });
    if (pull.status !== 0) {
      console.error(`${cmdName}: git pull failed`);
      process.exitCode = pull.status || 1;
      return;
    }
    spawnSync(path.join(repoDir, 'install-skill'), ['--quiet'], { cwd: repoDir, stdio: 'inherit' });
    console.log('✓ Updated. Restart your dashboard and AI harnesses to pick up changes.');
    return;
  }

  console.log(`Installing ${name}@latest...`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['install', '-g', `${name}@latest`], { stdio: 'inherit' });
  if (res.status !== 0) {
    console.error(`${cmdName}: npm install failed`);
    process.exitCode = res.status || 1;
    return;
  }
  console.log(`✓ Updated to v${latest}. Restart your dashboard and AI harnesses to pick up changes.`);
}

function latestRun(workspaceArg = null) {
  const workspace = resolveWorkspace(workspaceArg);
  if (workspaceArg && workspaceArg !== 'all' && !workspace) throw new Error('unknown workspace: ' + workspaceArg);
  return getFilteredRuns({ rawWorkspace: workspace, limit: 1, offset: 0 }).runs[0] || null;
}

function listAttention(workspaceArg = null) {
  const workspace = resolveWorkspace(workspaceArg);
  if (workspaceArg && workspaceArg !== 'all' && !workspace) throw new Error('unknown workspace: ' + workspaceArg);
  const result = getFilteredRuns({ rawWorkspace: workspace, attention: '1', limit: 200, offset: 0 });
  for (const run of result.runs) {
    const workspaceName = run.workspaceName || run.workspace || 'workspace';
    const continueCommand = run.sessionId && run.sessionId !== 'new'
      ? `\${cmdName} continue ${JSON.stringify(workspaceName)} "<follow-up task>"`
      : '';
    console.log([
      run.filename,
      run.provider,
      workspaceName,
      run.outcome || 'unknown',
      continueCommand,
    ].join('\t'));
  }
  if (result.total > result.runs.length) {
    console.error(`${cmdName}: showing ${result.runs.length} of ${result.total} attention runs`);
  }
}

function parseDurationMs(value) {
  const match = String(value || '').match(/^(\d+)([dhm])$/);
  if (!match) return null;
  const n = Number(match[1]);
  return n * ({ m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]]);
}

function pruneRuns(argv) {
  let confirm = false;
  let olderThan = null;
  let workspace = null;
  let outcome = 'all';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--confirm') {
      confirm = true;
    } else if (arg === '--dry-run') {
      confirm = false;
    } else if (arg === '--older-than') {
      olderThan = parseDurationMs(argv[++i]);
      if (olderThan === null) {
        console.error(`${cmdName}: --older-than expects value like 30d, 12h, or 90m`);
        process.exit(2);
      }
    } else if (arg === '--workspace') {
      workspace = resolveWorkspace(argv[++i]);
      if (!workspace) {
        console.error(`${cmdName}: unknown workspace`);
        process.exit(2);
      }
    } else if (arg === '--outcome') {
      outcome = argv[++i] || 'all';
    } else {
      console.error(`${cmdName}: unknown prune option: ${arg}`);
      process.exit(2);
    }
  }

  const result = getFilteredRuns({ rawWorkspace: workspace === 'all' ? null : workspace, outcome, limit: 5000, offset: 0 });
  const cutoff = olderThan ? Date.now() - olderThan : null;
  const targets = result.runs.filter(run => {
    if (run.status === 'running') return false;
    if (cutoff && new Date(run.startTime).getTime() >= cutoff) return false;
    return true;
  });

  for (const run of targets) {
    const logPath = path.join(logsDir, run.filename);
    const donePath = logPath.replace(/\.log$/, '.done');
    console.log(`${confirm ? 'delete' : 'would-delete'}\t${run.filename}\t${run.workspaceName}\t${run.outcome || 'unknown'}`);
    if (confirm) {
      for (const file of [logPath, donePath]) {
        try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      }
      deleteRun(run.filename);
    }
  }

  console.error(`${cmdName}: ${confirm ? 'deleted' : 'would delete'} ${targets.length} runs${confirm ? '' : ' (dry run; add --confirm)'}`);
}

function runProvider(provider, args, workspace = null, model = null) {
  const bin = providers.get(provider);
  if (!bin) {
    console.error(`${cmdName}: unknown provider: ${provider}`);
    process.exit(2);
  }
  const spec = providerEnv(provider);
  const env = { ...process.env };
  if (spec && model) env[spec.model] = model;
  else if (model && !spec) console.error(`${cmdName}: model is not supported for provider: ${provider}`);
  const child = spawnSync(path.join(repoDir, bin), args, { cwd: workspace || process.cwd(), stdio: 'inherit', env });
  process.exit(child.status ?? 1);
}

function runScript(script, args = []) {
  const child = spawnSync(path.join(repoDir, script), args, { cwd: repoDir, stdio: 'inherit', env: process.env });
  process.exit(child.status ?? 1);
}

function showResult(target = '--last') {
  if (target !== '--last') {
    const workspace = resolveWorkspace(target);
    if (workspace) {
      const run = latestRun(workspace);
      if (!run) {
        console.error(`${cmdName}: no matching runs found`);
        process.exit(1);
      }
      target = run.filename;
    }
  }
  runScript('agent-wait', [target]);
}

function resolveRunTarget(target = '--last') {
  if (target === '--last') return latestRun(null);
  const workspace = resolveWorkspace(target);
  if (workspace) return latestRun(workspace);
  const filename = path.basename(target);
  return getRun(filename) || null;
}

function openRun(argv) {
  const browser = argv[0] === '--browser';
  const target = browser ? (argv[1] || '--last') : (argv[0] || '--last');
  const run = resolveRunTarget(target);
  if (!run?.filename) {
    console.error(`${cmdName}: no matching runs found`);
    process.exit(1);
  }
  const baseUrl = (process.env.DASHBOARD_URL || 'http://localhost:4242').replace(/\/+$/, '');
  const url = `${baseUrl}/#run=${encodeURIComponent(run.filename)}`;
  console.log(url);
  if (browser) {
    const child = spawnSync('xdg-open', [url], { stdio: 'ignore' });
    if (child.status !== 0) console.error(`${cmdName}: xdg-open failed`);
  }
}

async function dashboardStatus() {
  const url = (process.env.DASHBOARD_URL || 'http://127.0.0.1:4242').replace(/\/+$/, '');
  try {
    const res = await fetch(`${url}/api/health`);
    console.log(`${res.ok ? 'OK' : 'FAIL'}\t${url}`);
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    console.log(`FAIL\t${url}`);
    process.exit(1);
  }
}

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
  usage();
  process.exit(0);
}

if (args[0] === 'workspaces') {
  for (const ws of knownWorkspaces()) {
    console.log(`${ws.name}\t${ws.path}\t${ws.totalRuns || 0} runs`);
  }
  process.exit(0);
}

if (args[0] === 'init') {
  if (args.includes('--tui')) {
    await runInstallationTui();
    process.exit(0);
  }
  await initWorkspaces();
  process.exit(0);
}

if (args[0] === '--version' || args[0] === '-v' || args[0] === 'version') {
  const { version } = readPackageMeta();
  console.log(`agent-relay v${version}`);
  process.exit(0);
}

if (args[0] === 'install') {
  await installRelay(args.slice(1));
  process.exit(process.exitCode || 0);
}

if (args[0] === 'update') {
  await updateRelay(args.slice(1));
  process.exit(process.exitCode || 0);
}

if (args[0] === 'uninstall') {
  await uninstallRelay(args.slice(1));
  process.exit(process.exitCode || 0);
}

if (args[0] === 'mcp') {
  if (args[1] === 'install' || !args[1]) {
    await installMcp();
    process.exit(0);
  }
  console.error(`${cmdName}: unknown mcp command: ${args[1]}`);
  process.exit(2);
}

if (args[0] === 'config') {
  if (args[1] === 'init') {
    const isGlobal = args.includes('--global');
    const targetPath = isGlobal ? GLOBAL_CONFIG_PATH : path.join(process.cwd(), '.agent-relay.json');
    if (fs.existsSync(targetPath)) {
      console.error(`${cmdName}: routing config already exists: ${displayPath(targetPath)}`);
      process.exit(2);
    }
    console.log('Auto-discovering host models...');
    const discovered = discoverHostModels(repoDir);
    const totalModels = Object.values(discovered).reduce((sum, list) => sum + list.length, 0);
    const providersWithModels = Object.keys(discovered).filter(k => discovered[k]?.length > 0);

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, generateConfigFileContent(discovered));
    console.log(`✓ Discovered ${totalModels} model(s) across ${providersWithModels.join(', ') || 'installed harnesses'}`);
    console.log(`✓ Wrote routing config to ${displayPath(targetPath)}`);
    process.exit(0);
  }
  console.error(`Usage: ${cmdName} config init [--global]`);
  process.exit(2);
}

if (args[0] === 'route') {
  const workspace = resolveWorkspace(args[1]);
  const routeName = args[workspace ? 2 : 1];
  const task = args.slice(workspace ? 3 : 2).join(' ');
  if (!routeName || !task) {
    console.error(`Usage: ${cmdName} route [workspace] <route> "task"`);
    process.exit(2);
  }
  const targetWorkspace = workspace || process.cwd();
  const loaded = loadRoutingConfig(targetWorkspace);
  if (!loaded || loaded.error) {
    console.error(`${cmdName}: ${loaded?.error || 'no routing config found'}`);
    process.exit(2);
  }
  const route = matchRoute(loaded.config, task, '', routeName);
  if (!route || !providers.has(route.provider)) {
    console.error(`${cmdName}: unknown or invalid route: ${routeName}`);
    process.exit(2);
  }
  runProvider(route.provider, [task], targetWorkspace, route.model);
}

if (args[0] === 'doctor') {
  runScript('agent-doctor', args.slice(1));
}

if (args[0] === 'dashboard') {
  if (args[1] === 'restart') runScript('scripts/restart-dashboard', args.slice(2));
  if (args.length > 1) {
    console.error(`${cmdName}: unknown dashboard command: ${args[1]}`);
    process.exit(2);
  }
  await dashboardStatus();
}

if (args[0] === 'last') {
  const run = latestRun(args[1]);
  if (!run) {
    console.error(`${cmdName}: no matching runs found`);
    process.exit(1);
  }
  console.log(`${run.filename}\t${run.provider}\t${run.workspaceName}\t${run.sessionId || 'new'}\t${run.outcome || 'unknown'}`);
  process.exit(0);
}

if (args[0] === 'result') {
  showResult(args[1] || '--last');
}

if (args[0] === 'open') {
  openRun(args.slice(1));
  process.exit(0);
}

if (args[0] === 'attention') {
  listAttention(args[1]);
  process.exit(0);
}

if (args[0] === 'prune') {
  pruneRuns(args.slice(1));
  process.exit(0);
}

if (args[0] === 'takeover' || args[0] === 'handoff') {
  const modelIndex = args.indexOf('--model');
  let model = null;
  if (modelIndex !== -1) {
    if (!args[modelIndex + 1]) {
      console.error(`${cmdName}: --model requires a value`);
      process.exit(2);
    }
    model = args[modelIndex + 1];
    args.splice(modelIndex, 2);
  }
  if (args.length < 2) {
    console.error(`Usage: ${cmdName} takeover [workspace] <provider> [instructions...] [--model <model>]`);
    process.exit(2);
  }

  let targetWorkspace = null;
  let targetProvider = null;
  let userInstructions = '';

  if (providers.has(args[1])) {
    targetProvider = args[1];
    targetWorkspace = process.cwd();
    userInstructions = args.slice(2).join(' ');
  } else {
    targetWorkspace = resolveWorkspace(args[1]);
    if (!targetWorkspace) {
      console.error(`${cmdName}: unknown workspace or provider: ${args[1]}`);
      process.exit(2);
    }
    if (!args[2] || !providers.has(args[2])) {
      console.error(`${cmdName}: takeover requires a valid target provider (${[...providers.keys()].join(', ')}). Received: ${args[2] || '(none)'}`);
      process.exit(2);
    }
    targetProvider = args[2];
    userInstructions = args.slice(3).join(' ');
  }

  const session = findLatestWorkspaceSession(targetWorkspace);
  if (!session) {
    console.error(`${cmdName}: no previous session found for workspace: ${targetWorkspace}`);
    process.exit(1);
  }

  const handoff = buildRelayTakeoverPrompt({
    sourceProvider: session.provider,
    goal: session.goal,
    lastAssistantMessage: session.lastAssistantMessage,
    touchedFiles: session.touchedFiles,
    workspace: targetWorkspace,
    userInstruction: userInstructions,
  });

  console.log(`[relay] transferring baton: ${session.provider.toUpperCase()} -> ${targetProvider.toUpperCase()}`);
  console.log(`[relay] workspace: ${targetWorkspace}`);
  console.log(`[relay] handoff reason: ${handoff.reason}`);
  if (session.touchedFiles?.length) {
    console.log(`[relay] files in flight: ${session.touchedFiles.length}`);
  }

  runProvider(targetProvider, [handoff.prompt], targetWorkspace, model);
}

if (args[0] === 'continue') {
  const toIndex = args.findIndex(a => a === '--to' || a === '--with');
  if (toIndex !== -1 && args[toIndex + 1]) {
    const targetProvider = args[toIndex + 1];
    if (!providers.has(targetProvider)) {
      console.error(`${cmdName}: unknown target provider for continue: ${targetProvider}`);
      process.exit(2);
    }
    const remainingArgs = args.filter((_, idx) => idx !== toIndex && idx !== toIndex + 1);
    const maybeWorkspace = resolveWorkspace(remainingArgs[1]);
    const userInstructions = (maybeWorkspace ? remainingArgs.slice(2) : remainingArgs.slice(1)).join(' ');
    const targetWorkspace = maybeWorkspace || process.cwd();

    const session = findLatestWorkspaceSession(targetWorkspace);
    if (!session) {
      console.error(`${cmdName}: no previous session found for workspace: ${targetWorkspace}`);
      process.exit(1);
    }

    const handoff = buildRelayTakeoverPrompt({
      sourceProvider: session.provider,
      goal: session.goal,
      lastAssistantMessage: session.lastAssistantMessage,
      touchedFiles: session.touchedFiles,
      workspace: targetWorkspace,
      userInstruction: userInstructions,
    });

    console.log(`[relay] transferring baton: ${session.provider.toUpperCase()} -> ${targetProvider.toUpperCase()}`);
    console.log(`[relay] workspace: ${targetWorkspace}`);
    console.log(`[relay] handoff reason: ${handoff.reason}`);
    runProvider(targetProvider, [handoff.prompt], targetWorkspace);
  }

  const maybeWorkspace = resolveWorkspace(args[1]);
  const taskArgs = maybeWorkspace ? args.slice(2) : args.slice(1);
  const task = taskArgs.join(' ');
  if (!task) {
    console.error(`${cmdName}: continue needs a follow-up task`);
    process.exit(2);
  }
  const run = latestRun(maybeWorkspace || null);
  if (!run?.sessionId || run.sessionId === 'new') {
    console.error(`${cmdName}: no resumable matching run found`);
    process.exit(1);
  }
  runProvider(run.provider, ['--resume', run.sessionId, task], maybeWorkspace || run.rawWorkspace || run.workspace);
}

if (args[0] === 'models') {
  const provider = args[1]?.toLowerCase();
  const script = path.join(repoDir, 'scripts/resolve-models.mjs');
  const res = spawnSync(process.execPath, [script, provider || 'all'], { stdio: 'inherit' });
  process.exit(res.status || 0);
}

if (args[0] === 'probe') process.exit(await runProbeCommand(args.slice(1)));

function extractModelArg(rawArgs) {
  const rest = [];
  let model = null;
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--') {
      rest.push(...rawArgs.slice(i));
      break;
    }
    if (arg === '--model') {
      if (i + 1 >= rawArgs.length || !rawArgs[i + 1]) {
        console.error(`${cmdName}: --model requires a value`);
        process.exit(2);
      }
      model = rawArgs[++i];
      continue;
    }
    if (arg.startsWith('--model=')) {
      const val = arg.slice('--model='.length);
      if (!val) {
        console.error(`${cmdName}: --model requires a value`);
        process.exit(2);
      }
      model = val;
      continue;
    }
    rest.push(arg);
  }
  return { args: rest, model };
}

if (providers.has(args[0])) {
  const parsed = extractModelArg(args.slice(1));
  runProvider(args[0], parsed.args, null, parsed.model);
}

const workspace = resolveWorkspace(args[0]);
if (workspace && providers.has(args[1])) {
  const parsed = extractModelArg(args.slice(2));
  runProvider(args[1], parsed.args, workspace, parsed.model);
}

console.error(`${cmdName}: unknown command, provider, or workspace: ${args[0]}`);
usage();
process.exit(2);
