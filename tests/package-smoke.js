// Run with npm run test:package; Docker isolates installer links and runtime data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--inside')) {
  const bin = path.join(os.homedir(), '.local/bin');
  execFileSync(path.join(bin, 'relay'), ['--help'], { stdio: 'ignore' });
  const response = execFileSync(path.join(bin, 'agent-relay-mcp'), [], {
    encoding: 'utf8', timeout: 5000,
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n',
  });
  assert.equal(JSON.parse(response.trim()).result.serverInfo.name, 'agent-relay');
  const env = { ...process.env, PORT: '0' };
  delete env.HOST;
  const server = spawn(path.join(bin, 'agent-dashboard'), [], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const url = output.match(/running with SQLite engine at: (http:\/\/127\.0\.0\.1:[1-9]\d*)/)?.[1];
        const token = output.match(/#token=([0-9a-f]{64})/)?.[1];
        if (url && token) {
          const health = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
          const unauth = await fetch(`${url}/api/stats`, { signal: AbortSignal.timeout(1000) });
          const authed = await fetch(`${url}/api/stats`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(1000),
          });
          if (health.ok && unauth.status === 401 && authed.ok) { ready = true; break; }
        }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'installed dashboard must serve HTTP');
    console.log('Archive and npm global install, relay commands, MCP handshake, and dashboard HTTP passed');
  } finally {
    server.kill('SIGTERM');
  }
} else {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-relay-package-'));
  try {
    execFileSync('npm', ['pack', '--silent', '--pack-destination', temporary], {
      cwd: root, stdio: 'ignore',
    });
    const archive = fs.readdirSync(temporary).find(file => file.endsWith('.tgz'));
    assert.ok(archive, 'npm pack must produce an archive');
    execFileSync('tar', ['-xzf', path.join(temporary, archive), '-C', temporary]);
    execFileSync('docker', [
      'run', '--rm', '--network', 'none',
      '--mount', `type=bind,source=${path.join(temporary, archive)},target=/package.tgz,readonly`,
      '--mount', `type=bind,source=${path.join(temporary, 'package')},target=/package,readonly`,
      '--mount', `type=bind,source=${fileURLToPath(import.meta.url)},target=/package-smoke.mjs,readonly`,
      '--entrypoint', 'sh', process.env.AGENT_RELAY_TEST_IMAGE || 'node:22-slim', '-c',
      'npm install -g /package.tgz --offline --ignore-scripts >/dev/null && relay --help >/dev/null && agent-relay --help >/dev/null && cp -a /package /root/agent-relay && cd /root/agent-relay && ./install-skill >/dev/null && node /package-smoke.mjs --inside',
    ], { stdio: 'inherit', timeout: 60000 });
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
