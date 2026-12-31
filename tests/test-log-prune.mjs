import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// dashboard/db.js reads its location at import time: point it at a temp dir first.
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-prune-db-'));
process.env.AGENT_RELAY_DATA_DIR = dbDir;
process.env.AGENT_RELAY_DB_PATH = path.join(dbDir, 'agents.sqlite');
const { createDashboardServer, parseBearerToken } = await import('../dashboard/server.js');
const { upsertRun, getRun, resetRuns } = await import('../dashboard/db.js');
test.after(() => fs.rmSync(dbDir, { recursive: true, force: true }));

const DAY = 86_400_000;
const root = path.resolve(import.meta.dirname, '..');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-prune-'));
  const logsDir = path.join(dir, 'logs');
  fs.mkdirSync(logsDir);
  resetRuns();
  const old = new Date(Date.now() - 40 * DAY);
  const write = (name, size, mtime) => {
    fs.writeFileSync(path.join(logsDir, name), 'x'.repeat(size));
    if (mtime) fs.utimesSync(path.join(logsDir, name), mtime, mtime);
  };
  const run = (filename, status, startTime) =>
    upsertRun({ filename, provider: 'codex', status, startTime: startTime.toISOString(), workspace: '/x' });
  write('old.log', 10);
  write('old.done', 5);
  write('failed.log', 7);
  write('recent.log', 3);
  write('busy.log', 4);
  write('orphan.log', 2, old);
  write('notes.md', 1, old);
  run('old.log', 'completed', old);
  run('failed.log', 'failed', old);
  run('recent.log', 'completed', new Date());
  run('busy.log', 'running', old);
  // A hostile filename in the DB must not reach outside logsDir.
  fs.writeFileSync(path.join(dir, 'outside.log'), 'keep');
  run('../outside.log', 'completed', old);

  const { server, token } = createDashboardServer({
    host: '127.0.0.1', logsDir, procDir: path.join(dir, 'proc'), token: 'test-token',
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => {
    server.close();
    fs.chmodSync(logsDir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = (body, headers = { Authorization: `Bearer ${token}` }, reqPath = '/api/logs/prune') =>
    new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port, method: 'POST', path: reqPath, headers }, res => {
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: JSON.parse(text) }));
      });
      req.on('error', reject);
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  return { dir, logsDir, post, token, port, files: () => fs.readdirSync(logsDir).sort() };
}

test('preview deletes nothing; confirm deletes exactly what was previewed', async t => {
  const f = await fixture(t);
  const before = f.files();
  const preview = await f.post({ olderThan: '30d' });
  assert.equal(preview.status, 200);
  // old (.log + .done), failed, orphan
  assert.deepEqual(preview.json, { dryRun: true, removed: 3, bytes: 24, runningKept: 1, writable: true });
  assert.deepEqual(f.files(), before);

  for (const confirm of ['true', 1, false]) {
    const res = await f.post({ olderThan: '30d', confirm });
    assert.equal(res.json.dryRun, true);
    assert.deepEqual(f.files(), before);
  }

  const done = await f.post({ olderThan: '30d', confirm: true });
  assert.equal(done.status, 200);
  assert.deepEqual(done.json, { ...preview.json, dryRun: false });
  assert.deepEqual(f.files(), ['busy.log', 'notes.md', 'recent.log']);
  assert.ok(fs.existsSync(path.join(f.dir, 'outside.log')));
  for (const name of ['old.log', 'failed.log']) assert.equal(getRun(name).logAvailable, false);
  for (const name of ['busy.log', 'recent.log']) assert.equal(getRun(name).logAvailable, true);
});

test('a known run past the history page size is not treated as an orphan', async t => {
  const f = await fixture(t);
  fs.utimesSync(path.join(f.logsDir, 'busy.log'), 0, 0);
  for (let i = 0; i < 5000; i++) {
    upsertRun({ filename: `newer-${i}.log`, provider: 'codex', status: 'completed', startTime: new Date().toISOString(), workspace: '/x' });
  }
  await f.post({ olderThan: '30d', confirm: true });
  assert.ok(f.files().includes('busy.log'));
});

test('bad olderThan is rejected', async t => {
  const f = await fixture(t);
  const before = f.files();
  const bad = [undefined, '', '0d', '30', 'abc', 30, ['30d'], `${'9'.repeat(400)}d`];
  for (const olderThan of bad) {
    assert.equal((await f.post({ olderThan, confirm: true })).status, 400, String(olderThan));
  }
  for (const body of ['not json', 'null']) assert.equal((await f.post(body)).status, 400, body);
  assert.deepEqual(f.files(), before);
});

test('pruning requires authentication and, for cookies, a same-origin request', async t => {
  const f = await fixture(t);
  const before = f.files();
  const body = { olderThan: '30d', confirm: true };
  assert.equal((await f.post(body, {})).status, 401);

  const login = await f.post({ token: f.token }, {}, '/api/auth/login');
  const Cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.equal((await f.post(body, { Cookie })).status, 403);
  assert.equal((await f.post(body, { Cookie, Origin: 'http://evil.example' })).status, 403);
  assert.deepEqual(f.files(), before);

  const ok = await f.post({ olderThan: '30d' }, { Cookie, Origin: `http://127.0.0.1:${f.port}` });
  assert.equal(ok.status, 200);
});

test('a read-only logs directory previews but refuses to delete', { skip: process.getuid?.() === 0 }, async t => {
  const f = await fixture(t);
  fs.chmodSync(f.logsDir, 0o500);
  const preview = await f.post({ olderThan: '30d' });
  assert.equal(preview.json.writable, false);
  assert.equal(preview.json.removed, 3);
  const res = await f.post({ olderThan: '30d', confirm: true });
  assert.equal(res.status, 409);
  assert.match(res.json.error, /read-only.*:ro/);
  assert.ok(!res.json.error.includes(f.dir));
});

test('parseBearerToken', () => {
  assert.equal(parseBearerToken('Bearer abc'), 'abc');
  assert.equal(parseBearerToken('bEaReR\t  abc  '), 'abc');
  for (const header of [undefined, '', 'Bearer', 'Bearer ', 'Bearer   \t', 'Bearerabc', 'Basic abc', ' Bearer abc']) {
    assert.equal(parseBearerToken(header), null, String(header));
  }
});

test('the Docker image copies every local module server.js imports', () => {
  const dashboard = path.join(root, 'dashboard');
  const dockerfile = fs.readFileSync(path.join(dashboard, 'Dockerfile'), 'utf8');
  const copied = new Set(dockerfile.match(/^COPY .*$/gm).flatMap(line => line.split(/\s+/).slice(1, -1)));
  const sample = fs.readFileSync(path.join(root, 'docker-compose.sample.yml'), 'utf8');
  const pending = ['server.js'];
  const seen = new Set();
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(copied.has(file), `Dockerfile does not COPY ${file}`);
    assert.ok(sample.includes(`./dashboard/${file}:/app/${file}:ro`), `compose sample does not mount ${file}`);
    const source = fs.readFileSync(path.join(dashboard, file), 'utf8');
    for (const [, spec] of source.matchAll(/(?:from\s+|import\s*\(\s*|^import\s+)['"](\.[^'"]+)['"]/gm)) {
      const target = path.relative(dashboard, path.resolve(dashboard, path.dirname(file), spec));
      assert.ok(!target.startsWith('..'), `${file} imports outside dashboard/: ${spec}`);
      pending.push(target);
    }
  }
  assert.ok(seen.has('log-retention.js'));
});
