import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createDashboardServer,
  buildAllowedHosts,
  validateHostHeader,
  validateOrigin,
  isWrapperArgv,
  verifyOwnedRunProcess,
  findDanglingSubagentProcesses,
} from '../dashboard/server.js';

function rawRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function writeFakeProc(procDir, { pid, comm = 'bash', state = 'S', ppid = 1, pgrp = pid, session = pid, starttimeTicks = 1000, uid = 1000, argv = ['/bin/bash'], cgroup = '0::/user.slice\n' }) {
  const dir = path.join(procDir, String(pid));
  fs.mkdirSync(dir, { recursive: true });
  // Fields after `(comm) `: state(0) ppid(1) pgrp(2) session(3) ... starttime(19)
  const fields = [state, ppid, pgrp, session, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, starttimeTicks];
  fs.writeFileSync(path.join(dir, 'stat'), `${pid} (${comm}) ${fields.join(' ')}\n`);
  fs.writeFileSync(path.join(dir, 'status'), `Name:\t${comm}\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
  fs.writeFileSync(path.join(dir, 'cmdline'), argv.join('\0') + '\0');
  fs.writeFileSync(path.join(dir, 'cgroup'), cgroup);
}

test('createDashboardServer generates unique per-start random tokens by default', () => {
  const prev = process.env.AGENT_RELAY_DASHBOARD_TOKEN;
  delete process.env.AGENT_RELAY_DASHBOARD_TOKEN;
  try {
    const a = createDashboardServer();
    const b = createDashboardServer();
    assert.match(a.token, /^[0-9a-f]{64}$/);
    assert.match(b.token, /^[0-9a-f]{64}$/);
    assert.notEqual(a.token, b.token);
  } finally {
    if (prev !== undefined) process.env.AGENT_RELAY_DASHBOARD_TOKEN = prev;
  }
});

test('dashboard enforces per-start authentication, Host/Origin validation, and removes wildcard CORS', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-dash-sec-'));
  const logsDir = path.join(tmpDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'sample.log'), 'hello log\n');

  const { server, token } = createDashboardServer({
    host: '127.0.0.1',
    logsDir,
    procDir: path.join(tmpDir, 'proc'),
    getStatsFn: () => ({ activeCount: 0, totalCount: 1, todayCount: 1, byProvider: {}, activeRuns: [] }),
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const hostHeader = `127.0.0.1:${port}`;
  const sameOrigin = `http://${hostHeader}`;

  try {
    // 1. Public health endpoint works without auth and has no wildcard CORS
    const health = await rawRequest({ port, reqPath: '/api/health', headers: { Host: hostHeader } });
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true });
    assert.equal(health.headers['access-control-allow-origin'], undefined);

    // 2. Private reads and actions reject unauthenticated requests with 401
    for (const [method, reqPath] of [
      ['GET', '/api/stats'],
      ['GET', '/api/runs'],
      ['GET', '/api/analytics'],
      ['GET', '/api/workspaces'],
      ['GET', '/api/logs/sample.log'],
      ['POST', '/api/runs/sample.log/kill'],
      ['POST', '/api/dangling/kill-all'],
    ]) {
      const res = await rawRequest({ port, method, reqPath, headers: { Host: hostHeader } });
      assert.equal(res.status, 401, `${method} ${reqPath} must require auth`);
      assert.match(String(res.headers['www-authenticate'] || ''), /^Bearer /);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }

    // 3. Disallowed Host header (DNS rebinding) is blocked with 403
    const badHost = await rawRequest({ port, reqPath: '/api/health', headers: { Host: `evil.com:${port}` } });
    assert.equal(badHost.status, 403);
    const badHostSub = await rawRequest({ port, reqPath: '/api/stats', headers: { Host: `127.0.0.1.evil.com:${port}`, Authorization: `Bearer ${token}` } });
    assert.equal(badHostSub.status, 403);

    // 4. Cross-origin Origin header and Sec-Fetch-Site: cross-site are blocked with 403
    const badOrigin = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Origin: 'http://evil.com', Authorization: `Bearer ${token}` },
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.headers['access-control-allow-origin'], undefined);

    const nullOrigin = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Origin: 'null', Authorization: `Bearer ${token}` },
    });
    assert.equal(nullOrigin.status, 403);

    const crossSite = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, 'Sec-Fetch-Site': 'cross-site', Authorization: `Bearer ${token}` },
    });
    assert.equal(crossSite.status, 403);

    // 5. OPTIONS does not grant wildcard CORS
    const preflight = await rawRequest({
      port,
      method: 'OPTIONS',
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Origin: 'http://evil.com' },
    });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);

    // 6. Bearer token authentication works for private reads
    const authedBearer = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Authorization: `Bearer ${token}` },
    });
    assert.equal(authedBearer.status, 200);
    assert.equal(authedBearer.json.totalCount, 1);

    // 7. Login rejects invalid token and issues HttpOnly; SameSite=Strict cookie for valid token
    const badLogin = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/api/auth/login',
      headers: { Host: hostHeader, Origin: sameOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/api/auth/login',
      headers: { Host: hostHeader, Origin: sameOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = String(goodLogin.headers['set-cookie']?.[0] || '');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookiePair = setCookie.split(';')[0];

    // 8. Cookie-authenticated GET works; cookie-authenticated POST requires matching Origin
    const cookieGet = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Cookie: cookiePair },
    });
    assert.equal(cookieGet.status, 200);

    const cookiePostNoOrigin = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/api/dangling/kill-all',
      headers: { Host: hostHeader, Cookie: cookiePair },
    });
    assert.equal(cookiePostNoOrigin.status, 403);

    const cookiePostSameOrigin = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/api/dangling/kill-all',
      headers: { Host: hostHeader, Origin: sameOrigin, Cookie: cookiePair },
    });
    assert.equal(cookiePostSameOrigin.status, 200);

    // 9. Logout revokes the session cookie and closes open SSE streams for that session
    const unauthEvents = await rawRequest({
      port,
      reqPath: '/api/events',
      headers: { Host: hostHeader },
    });
    assert.equal(unauthEvents.status, 401);

    let sseEnded = false;
    await new Promise((resolve, reject) => {
      const sseReq = http.request({
        hostname: '127.0.0.1',
        port,
        method: 'GET',
        path: '/api/events',
        headers: { Host: hostHeader, Cookie: cookiePair },
      }, (sseRes) => {
        assert.equal(sseRes.statusCode, 200);
        sseRes.once('data', () => resolve());
        sseRes.on('end', () => { sseEnded = true; });
      });
      sseReq.on('error', reject);
      sseReq.end();
    });

    const logout = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/api/auth/logout',
      headers: { Host: hostHeader, Origin: sameOrigin, Cookie: cookiePair },
    });
    assert.equal(logout.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(sseEnded, true, 'logout must terminate active SSE streams for that session');

    const afterLogout = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Cookie: cookiePair },
    });
    assert.equal(afterLogout.status, 401);

    // 10. Scheme mismatch on Origin is rejected with 403 and malformed request target returns 400
    const httpsOrigin = await rawRequest({
      port,
      reqPath: '/api/stats',
      headers: { Host: hostHeader, Origin: `https://${hostHeader}`, Authorization: `Bearer ${token}` },
    });
    assert.equal(httpsOrigin.status, 403);

    const malformedTarget = await rawRequest({
      port,
      reqPath: '/api/runs/%E0%A4%A/kill',
      method: 'POST',
      headers: { Host: hostHeader, Authorization: `Bearer ${token}` },
    });
    assert.equal(malformedTarget.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('dashboard verifies process ownership (wrapper identity, UID, start time) before signaling', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-dash-proc-'));
  const procDir = path.join(tmpDir, 'proc');
  const logsDir = path.join(tmpDir, 'logs');
  fs.mkdirSync(procDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });

  // btime = 1_700_000_000s. starttimeTicks = 1000 => started at 1_700_000_010s.
  fs.writeFileSync(path.join(procDir, 'stat'), 'cpu 0 0 0 0\nbtime 1700000000\n');

  const logFile = '20261228T120000-claude-42420.log';
  const logPath = path.join(logsDir, logFile);
  fs.writeFileSync(logPath, 'run log\n');

  // Unrelated process (grep claude-agent) should NOT be treated as a wrapper or dangling
  writeFakeProc(procDir, {
    pid: 42421,
    comm: 'grep',
    uid: 1000,
    starttimeTicks: 1000,
    argv: ['grep', 'claude-agent', '/tmp/foo'],
  });

  // Another user's wrapper process should NOT be owned or signalled
  writeFakeProc(procDir, {
    pid: 42422,
    comm: 'bash',
    uid: 2000,
    starttimeTicks: 1000,
    argv: ['/bin/bash', '/usr/local/bin/claude-agent', 'prompt'],
  });

  // Reused PID: started far in the future relative to log creation
  const futureTicks = Math.floor((Date.now() / 1000 - 1700000000 + 3600) * 100);
  writeFakeProc(procDir, {
    pid: 42423,
    comm: 'bash',
    uid: 1000,
    starttimeTicks: futureTicks,
    argv: ['/bin/bash', '/usr/local/bin/claude-agent', 'reused'],
  });

  // Legitimate owned wrapper + its child process
  writeFakeProc(procDir, {
    pid: 42420,
    comm: 'bash',
    uid: 1000,
    starttimeTicks: 1000,
    argv: ['/bin/bash', '/home/user/.local/bin/claude-agent', 'task'],
  });
  writeFakeProc(procDir, {
    pid: 42429,
    comm: 'node',
    ppid: 42420,
    session: 42420,
    uid: 1000,
    starttimeTicks: 1050,
    argv: ['node', 'claude'],
  });

  // Legitimate owned dangling wrapper
  writeFakeProc(procDir, {
    pid: 42430,
    comm: 'bash',
    uid: 1000,
    starttimeTicks: 1000,
    argv: ['/bin/bash', '/home/user/.local/bin/codex-agent', 'orphan'],
  });

  const runsByFile = {
    'unrelated.log': { filename: 'unrelated.log', pid: 42421, provider: 'claude', status: 'running', startTime: new Date(1700000010000).toISOString() },
    'other-user.log': { filename: 'other-user.log', pid: 42422, provider: 'claude', status: 'running', startTime: new Date(1700000010000).toISOString() },
    'reused.log': { filename: 'reused.log', pid: 42423, provider: 'claude', status: 'running', startTime: new Date(1700000010000).toISOString() },
    'no-age.log': { filename: 'no-age.log', pid: 42420, provider: 'claude', status: 'running' },
    [logFile]: { filename: logFile, pid: 42420, provider: 'claude', status: 'running', startTime: new Date(1700000010000).toISOString() },
  };

  // Unreadable UID and unknown owner UID (e.g. root without non-zero owner) must fail closed
  const noUidOwnership = verifyOwnedRunProcess(runsByFile[logFile], {
    procDir,
    logsDir,
    expectedOwnerUid: null,
  });
  assert.equal(noUidOwnership.owned, false, 'null owner UID must fail closed');

  const noAgeOwnership = verifyOwnedRunProcess(runsByFile['no-age.log'], {
    procDir,
    logsDir,
    expectedOwnerUid: 1000,
  });
  assert.equal(noAgeOwnership.owned, false, 'missing run startTime and log file must fail closed');

  let completedCalled = 0;
  const signalled = [];
  const { server, token } = createDashboardServer({
    host: '127.0.0.1',
    logsDir,
    procDir,
    graceMs: 10,
    getCurrentUid: () => 1000,
    getRunFn: (name) => runsByFile[name] || null,
    getStatsFn: () => ({ activeCount: 1, totalCount: 1, todayCount: 1, byProvider: {}, activeRuns: [runsByFile[logFile]] }),
    registerRunCompleteFn: () => { completedCalled++; },
    stopSystemdUnit: async () => false,
    signalProcess: (pid, sig) => {
      signalled.push({ pid, sig });
      if (sig === 'SIGTERM') {
        // Simulate process exiting cleanly on SIGTERM
        fs.rmSync(path.join(procDir, String(pid)), { recursive: true, force: true });
      }
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const authHeaders = { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}` };

  try {
    // Unrelated, other-user, and reused PIDs must all be rejected with 409 and zero signals
    for (const badRun of ['unrelated.log', 'other-user.log', 'reused.log']) {
      const res = await rawRequest({
        port,
        method: 'POST',
        reqPath: `/api/runs/${badRun}/kill`,
        headers: authHeaders,
      });
      assert.equal(res.status, 409, `${badRun} must be refused`);
    }
    assert.deepEqual(signalled, []);

    // Dangling scan excludes grep (42421), other-user (42422), and active run (42420 + child 42429);
    // only owned dangling wrapper 42430 (and 42423 which is owned wrapper not in activeRuns) are returned.
    const dangling = findDanglingSubagentProcesses([runsByFile[logFile]], { procDir, getCurrentUid: () => 1000 });
    const danglingPids = dangling.map((d) => d.pid).sort((a, b) => a - b);
    assert.ok(!danglingPids.includes(42421), 'grep must not be flagged as dangling');
    assert.ok(!danglingPids.includes(42422), 'other user process must not be flagged as dangling');
    assert.ok(!danglingPids.includes(42420), 'active run must not be flagged as dangling');
    assert.ok(!danglingPids.includes(42429), 'active run child must not be flagged as dangling');
    assert.ok(danglingPids.includes(42430), 'owned dangling wrapper must be detected');

    // Owned run kill succeeds and signals only 42420 and its child 42429
    const killOwned = await rawRequest({
      port,
      method: 'POST',
      reqPath: `/api/runs/${logFile}/kill`,
      headers: authHeaders,
    });
    assert.equal(killOwned.status, 200);
    assert.equal(killOwned.json.success, true);
    assert.deepEqual(
      signalled.map((s) => s.pid).sort((a, b) => a - b),
      [42420, 42429]
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Host/Origin and wrapper argv helpers handle edge cases cleanly', () => {
  const allowed = buildAllowedHosts('127.0.0.1', 'my-tailscale-host.ts.net');
  assert.equal(validateHostHeader('127.0.0.1:4242', allowed).valid, true);
  assert.equal(validateHostHeader('localhost:4242', allowed).valid, true);
  assert.equal(validateHostHeader('[::1]:4242', allowed).valid, true);
  assert.equal(validateHostHeader('my-tailscale-host.ts.net:4242', allowed).valid, true);
  assert.equal(validateHostHeader('attacker.com:4242', allowed).valid, false);
  assert.equal(validateHostHeader('', allowed).valid, false);

  const validHost = validateHostHeader('localhost:4242', allowed);
  assert.equal(validateOrigin({ headers: { origin: 'http://localhost:4242' } }, validHost).valid, true);
  assert.equal(validateOrigin({ headers: { origin: 'http://localhost:9999' } }, validHost).valid, false);
  assert.equal(validateOrigin({ headers: { origin: 'http://evil.com' } }, validHost).valid, false);
  assert.equal(validateOrigin({ headers: {} }, validHost, { requireOriginForMutation: true }).valid, false);

  assert.equal(isWrapperArgv(['/bin/bash', '/home/u/.local/bin/claude-agent', 'hi'], 'claude'), true);
  assert.equal(isWrapperArgv(['/bin/bash', '/home/u/.local/bin/claude-agent', 'hi'], 'codex'), false);
  assert.equal(isWrapperArgv(['grep', 'claude-agent', 'file'], 'claude'), false);
  assert.equal(isWrapperArgv(['node', 'dashboard/server.js']), false);
});
