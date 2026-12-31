import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLogFilename, isProcessRunning, parseLogMetadata, parseLogProgress } from './parser.js';
import { buildRunCommands } from './commands.js';
import {
  DB_DIR,
  getDatabase,
  getStatsFromDb,
  getFilteredRuns,
  getAnalyticsFromDb,
  getWorkspacesFromDb,
  getRun,
  getRunSyncState,
  markRunLogMissing,
  updateRunProgress,
  upsertRun,
  registerRunComplete
} from './db.js';
import { applyLogRetention, parseRetention, pruneLogs } from './log-retention.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isMainModule = Boolean(process.argv[1] && path.resolve(process.argv[1]) === __filename);

const PORT = parseInt(process.env.PORT || '4242', 10);
const HOST = process.env.HOST || '127.0.0.1';
const LOGS_DIR = process.env.LOGS_DIR || path.resolve(__dirname, '../logs');
const PROC_DIR = process.env.PROC_DIR || '/proc';
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const TOKEN_FILE = process.env.AGENT_RELAY_DASHBOARD_TOKEN_FILE || path.join(DB_DIR, 'dashboard.token');
const SESSION_COOKIE_NAME = 'agent_relay_dashboard_session';
const MAX_AUTH_BODY_BYTES = 4096;
const LOG_STREAM_CHUNK_BYTES = 256 * 1024;
const LOG_SEARCH_MAX_RESULTS = 200;
const detailRefreshTimes = new Map();

const KNOWN_PROVIDERS = new Set(['codex', 'claude', 'opencode', 'antigravity']);
const WRAPPER_NAMES_BY_PROVIDER = {
  codex: new Set(['codex-agent']),
  claude: new Set(['claude-agent']),
  opencode: new Set(['opencode-agent', 'opencode-agent-fallback']),
  antigravity: new Set(['antigravity-agent']),
};
const ALL_WRAPPER_NAMES = new Set([
  'codex-agent',
  'claude-agent',
  'opencode-agent',
  'opencode-agent-fallback',
  'antigravity-agent',
]);
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'dash', 'zsh', 'env']);

export function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

export function buildAllowedHosts(configuredHost = '127.0.0.1', extraHostsEnv = '') {
  const allowed = new Set(['127.0.0.1', 'localhost', '::1']);
  const normalizedConfigured = String(configuredHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (normalizedConfigured && normalizedConfigured !== '0.0.0.0' && normalizedConfigured !== '::') {
    allowed.add(normalizedConfigured);
  }
  if (extraHostsEnv) {
    for (const raw of String(extraHostsEnv).split(',')) {
      const h = raw.trim().toLowerCase().replace(/^\[|\]$/g, '');
      if (h) allowed.add(h);
    }
  }
  return allowed;
}

export function validateHostHeader(hostHeader, allowedHosts) {
  if (typeof hostHeader !== 'string') return { valid: false, reason: 'Missing Host header' };
  const trimmed = hostHeader.trim();
  if (!trimmed || /[\s/@?#\\]/.test(trimmed)) {
    return { valid: false, reason: 'Malformed Host header' };
  }
  let parsed;
  try {
    parsed = new URL(`http://${trimmed}`);
  } catch {
    return { valid: false, reason: 'Unparseable Host header' };
  }
  if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return { valid: false, reason: 'Invalid Host header components' };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowedHosts.has(hostname)) {
    return { valid: false, reason: `Disallowed host: ${hostname}` };
  }
  return { valid: true, host: parsed.host.toLowerCase(), hostname, port: parsed.port || '80' };
}

export function validateOrigin(req, validatedHost, {
  requireOriginForMutation = false,
  expectedProtocol = 'http:',
  allowedOrigins = null,
} = {}) {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return { valid: false, reason: 'Cross-site request blocked' };
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (typeof origin !== 'string' || !origin.trim() || origin.trim().toLowerCase() === 'null') {
      return { valid: false, reason: 'Forbidden null or empty Origin' };
    }
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin.trim());
    } catch {
      return { valid: false, reason: 'Malformed Origin header' };
    }
    if (allowedOrigins && allowedOrigins.has(parsedOrigin.origin.toLowerCase())) {
      return { valid: true };
    }
    if (parsedOrigin.protocol !== expectedProtocol) {
      return { valid: false, reason: `Origin protocol mismatch: ${parsedOrigin.protocol}` };
    }
    if (parsedOrigin.host.toLowerCase() !== validatedHost.host) {
      return { valid: false, reason: `Origin host mismatch: ${parsedOrigin.host}` };
    }
    return { valid: true };
  }
  if (requireOriginForMutation) {
    return { valid: false, reason: 'Missing Origin header for cookie-authenticated mutation' };
  }
  return { valid: true };
}

// No regex over the whole header: /^Bearer\s+(.+)$/ backtracks polynomially.
export function parseBearerToken(header) {
  if (typeof header !== 'string' || header.slice(0, 6).toLowerCase() !== 'bearer' || !/\s/.test(header.charAt(6))) return null;
  return header.slice(7).trim() || null;
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function resolveExpectedOwnerUid({
  logsDir = LOGS_DIR,
  getCurrentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
  ownerUidEnv = process.env.AGENT_RELAY_DASHBOARD_OWNER_UID,
} = {}) {
  if (ownerUidEnv !== undefined && String(ownerUidEnv).trim() !== '') {
    const parsed = parseInt(String(ownerUidEnv).trim(), 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  const currentUid = getCurrentUid();
  if (Number.isInteger(currentUid) && currentUid > 0) {
    return currentUid;
  }
  // When running as root (e.g. inside Docker with pid: "host"), derive the host owner UID
  // from the mounted logs or data directory instead of failing open.
  for (const candidateDir of [logsDir, DB_DIR]) {
    try {
      const uid = fs.statSync(candidateDir).uid;
      if (Number.isInteger(uid) && uid > 0) return uid;
    } catch {}
  }
  return null;
}

export function isWrapperArgv(argv, expectedProvider = null) {
  if (!Array.isArray(argv) || argv.length === 0) return false;
  const allowedNames = expectedProvider ? WRAPPER_NAMES_BY_PROVIDER[expectedProvider] : ALL_WRAPPER_NAMES;
  if (!allowedNames) return false;
  const firstBase = path.basename(argv[0] || '');
  if (allowedNames.has(firstBase)) return true;
  if (SHELL_INTERPRETERS.has(firstBase)) {
    for (let i = 1; i < Math.min(argv.length, 4); i++) {
      const arg = argv[i] || '';
      if (arg.startsWith('-')) continue;
      const base = path.basename(arg);
      if (SHELL_INTERPRETERS.has(base)) continue;
      return allowedNames.has(base);
    }
  }
  return false;
}

export function readProcInfo(pid, procDir = PROC_DIR) {
  const numPid = Number(pid);
  if (!Number.isInteger(numPid) || numPid <= 0) return null;
  const pidDir = path.join(procDir, String(numPid));
  let stat;
  try {
    stat = fs.readFileSync(path.join(pidDir, 'stat'), 'utf8');
  } catch {
    return null;
  }
  const closeParen = stat.lastIndexOf(')');
  if (closeParen < 0) return null;
  const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
  if (fields.length < 20) return null;

  let uid = null;
  try {
    const status = fs.readFileSync(path.join(pidDir, 'status'), 'utf8');
    const uidMatch = status.match(/^Uid:\s+(\d+)/m);
    if (uidMatch) uid = parseInt(uidMatch[1], 10);
  } catch {}

  let argv = [];
  let cmd = '';
  try {
    const raw = fs.readFileSync(path.join(pidDir, 'cmdline'), 'utf8');
    argv = raw.split('\0').filter(Boolean);
    cmd = argv.join(' ').trim();
  } catch {}

  let cgroup = '';
  try {
    cgroup = fs.readFileSync(path.join(pidDir, 'cgroup'), 'utf8');
  } catch {}

  return {
    pid: numPid,
    state: fields[0],
    ppid: parseInt(fields[1], 10),
    pgrp: parseInt(fields[2], 10),
    session: parseInt(fields[3], 10),
    starttimeTicks: fields[19],
    uid,
    argv,
    cmd,
    cgroup,
  };
}

function readBootTimeSeconds(procDir = PROC_DIR) {
  try {
    const stat = fs.readFileSync(path.join(procDir, 'stat'), 'utf8');
    const match = stat.match(/^btime\s+(\d+)/m);
    return match ? parseInt(match[1], 10) : null;
  } catch {
    return null;
  }
}

export function verifyOwnedRunProcess(run, {
  procDir = PROC_DIR,
  logsDir = LOGS_DIR,
  getCurrentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
  expectedOwnerUid = undefined,
} = {}) {
  const pid = Number(run?.pid);
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) {
    return { owned: false, reason: 'Invalid or protected PID' };
  }
  if (!run?.provider || !KNOWN_PROVIDERS.has(run.provider)) {
    return { owned: false, reason: 'Unknown or invalid run provider' };
  }
  const proc = readProcInfo(pid, procDir);
  if (!proc || proc.state === 'Z') {
    return { owned: false, reason: 'Process is not running' };
  }
  const ownerUid = expectedOwnerUid !== undefined
    ? expectedOwnerUid
    : resolveExpectedOwnerUid({ logsDir, getCurrentUid });
  if (ownerUid === null || proc.uid === null || proc.uid !== ownerUid) {
    return { owned: false, reason: 'Process UID ownership could not be verified' };
  }
  if (proc.cmd.includes('server.js') || proc.cmd.includes('agent-relay-dashboard')) {
    return { owned: false, reason: 'Refusing to signal dashboard process' };
  }

  const expectedUnit = `local-agent-${run.provider}-${pid}`;
  const expectedLegacyUnit = `local-subagent-${run.provider}-${pid}`;
  const matchesCgroup = proc.cgroup.includes(expectedUnit) || proc.cgroup.includes(expectedLegacyUnit);
  const matchesWrapper = isWrapperArgv(proc.argv, run.provider);
  if (!matchesCgroup && !matchesWrapper) {
    return { owned: false, reason: 'PID does not identify the recorded agent-relay wrapper' };
  }

  const btime = readBootTimeSeconds(procDir);
  if (btime === null || !/^\d+$/.test(proc.starttimeTicks)) {
    return { owned: false, reason: 'Process start time could not be verified' };
  }
  const procStartMs = (btime + Number(proc.starttimeTicks) / 100) * 1000;
  let logStartMs = NaN;
  if (run.filename) {
    const logPath = path.join(logsDir, path.basename(run.filename));
    try {
      const st = fs.statSync(logPath);
      logStartMs = st.birthtimeMs || st.ctimeMs || st.mtimeMs;
    } catch {}
  }
  if (!Number.isFinite(logStartMs) && (run.startTime || run.timestamp)) {
    logStartMs = Date.parse(run.startTime || run.timestamp);
  }
  if (!Number.isFinite(logStartMs)) {
    return { owned: false, reason: 'Run start time is unavailable to verify PID reuse' };
  }
  if (procStartMs > logStartMs + 5000) {
    return { owned: false, reason: 'PID started after this run (possible PID reuse)' };
  }

  return {
    owned: true,
    proc,
    systemdUnit: proc.cgroup.includes(expectedUnit) ? expectedUnit : null,
  };
}

if (isMainModule) {
  // Ensure logs directory exists
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }

  console.log(`[Dashboard] Initializing SQLite-backed agent visualizer...`);
  console.log(`[Dashboard] Logs Directory: ${LOGS_DIR}`);
  console.log(`[Dashboard] Proc Directory: ${PROC_DIR}`);

  // Keep DB history even when raw logs are pruned; mark only the byte stream unavailable.
  try {
    const db = getDatabase();
    const rows = db.prepare('SELECT filename FROM runs').all();
    let missing = 0;
    for (const r of rows) {
      if (!fs.existsSync(path.join(LOGS_DIR, r.filename))) {
        markRunLogMissing(r.filename);
        missing++;
      }
    }
    if (missing > 0) {
      console.log(`[Dashboard] Marked ${missing} runs with missing raw log files.`);
    }
  } catch (err) {
    console.warn('[Dashboard] Could not verify raw log availability:', err.message);
  }
}

/**
 * Reconcile active runs with real process table to catch dead / completed jobs
 */
function reconcileActiveRuns(activeRuns) {
  if (!activeRuns || activeRuns.length === 0) return;
  for (const r of activeRuns) {
    if (r.pid) {
      const proc = isProcessRunning(r.pid, PROC_DIR);
      if (!proc.isAlive) {
        // Process is dead, parse full log to finalize tokens, diffs, and summary
        const filePath = path.join(LOGS_DIR, r.filename);
        const doneFile = filePath.replace(/\.log$/, '.done');
        let exitCode = 0;
        let finalStatus = 'completed';
        let hasDone = false;

        if (fs.existsSync(doneFile)) {
          try {
            const doneData = JSON.parse(fs.readFileSync(doneFile, 'utf8'));
            if (doneData.exitCode !== undefined) exitCode = doneData.exitCode;
            if (doneData.status) finalStatus = doneData.status;
            hasDone = true;
          } catch {}
        } else {
          exitCode = 1;
          finalStatus = 'failed';
        }

        if (fs.existsSync(filePath)) {
          try {
            const meta = parseLogMetadata(r.filename, filePath, PROC_DIR);
            if (meta) {
              meta.status = finalStatus;
              meta.exitCode = exitCode;
              if (!hasDone) {
                meta.outcome = 'unknown';
                meta.attentionRequired = true;
                meta.result = {
                  outcome: 'unknown',
                  summary: 'Process exited before writing a .done sentinel.',
                  changedFiles: [],
                  verification: [],
                  blockers: ['Missing .done sentinel; task completion could not be verified.'],
                  incomplete: [],
                  nextSteps: [],
                  attentionRequired: true,
                };
              }
              upsertRun(meta);
              continue;
            }
          } catch {}
        }
        registerRunComplete({ filename: r.filename, exitCode, status: finalStatus });
      }
    }
  }
}

/**
 * Build a process-tree snapshot from /proc in a single pass.
 * Returns ppidOf (pid→ppid) and childrenOf (ppid→Set<pid>).
 */
function buildProcessTree(procDir) {
  const ppidOf = new Map();
  const childrenOf = new Map();
  try {
    for (const entry of fs.readdirSync(procDir)) {
      if (!/^\d+$/.test(entry)) continue;
      const info = readProcInfo(parseInt(entry, 10), procDir);
      if (!info) continue;
      ppidOf.set(info.pid, info.ppid);
      if (!childrenOf.has(info.ppid)) childrenOf.set(info.ppid, new Set());
      childrenOf.get(info.ppid).add(info.pid);
    }
  } catch {}
  return { ppidOf, childrenOf };
}

/**
 * Find all dangling (orphaned) agent processes owned by the verified owner UID.
 */
export function findDanglingSubagentProcesses(activeRuns = [], {
  procDir = PROC_DIR,
  logsDir = LOGS_DIR,
  getCurrentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
  expectedOwnerUid = undefined,
} = {}) {
  const dangling = [];
  if (!fs.existsSync(procDir)) return dangling;

  const ownerUid = expectedOwnerUid !== undefined
    ? expectedOwnerUid
    : resolveExpectedOwnerUid({ logsDir, getCurrentUid });
  if (ownerUid === null) return dangling;

  const activePids = new Set();
  const activeUnits = new Set();

  for (const r of activeRuns) {
    if (r.pid) {
      activePids.add(r.pid);
      activeUnits.add(`local-agent-${r.provider}-${r.pid}`);
      activeUnits.add(`local-agent-${r.pid}`);
      activeUnits.add(`local-subagent-${r.provider}-${r.pid}`);
      activeUnits.add(`local-subagent-${r.pid}`);
    }
  }

  // Expand activePids to cover the full process tree so that child/grandchild
  // processes and wrapper parent processes are not falsely flagged as dangling.
  const { ppidOf, childrenOf } = buildProcessTree(procDir);

  // BFS downward: add all descendants of every known active PID
  const queue = [...activePids];
  while (queue.length) {
    const pid = queue.shift();
    for (const child of (childrenOf.get(pid) || [])) {
      if (!activePids.has(child)) {
        activePids.add(child);
        queue.push(child);
      }
    }
  }

  // One level upward: protect the direct parent (wrapper script) of each active PID
  for (const pid of [...activePids]) {
    const ppid = ppidOf.get(pid);
    if (ppid && ppid > 1) activePids.add(ppid);
  }

  try {
    const entries = fs.readdirSync(procDir);
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = parseInt(entry, 10);
      if (pid <= 1 || pid === process.pid) continue;
      const info = readProcInfo(pid, procDir);
      if (!info || info.state === 'Z') continue;
      if (info.uid === null || info.uid !== ownerUid) {
        continue;
      }
      if (info.cmd.includes('server.js') || info.cmd.includes('agent-relay-dashboard')) {
        continue;
      }

      let isSubagent = false;
      let isPartOfActiveRun = false;

      if (info.cgroup.includes('local-agent-') || info.cgroup.includes('local-subagent-')) {
        isSubagent = true;
        for (const unit of activeUnits) {
          if (info.cgroup.includes(unit)) {
            isPartOfActiveRun = true;
            break;
          }
        }
      }

      if (isWrapperArgv(info.argv)) {
        isSubagent = true;
        if (activePids.has(pid)) {
          isPartOfActiveRun = true;
        }
      }

      if (isSubagent && !isPartOfActiveRun) {
        dangling.push({
          pid,
          started: info.starttimeTicks,
          cmd: info.cmd.slice(0, 140) || 'orphaned agent process',
        });
      }
    }
  } catch (err) {
    console.error('Error scanning proc:', err);
  }
  return dangling;
}

/**
 * Safely terminate a verified owned process and its owned descendants without shell exec.
 * Re-checks start times and verified owner UID before every signal so reused PIDs are never signalled.
 */
export async function terminateOwnedProcessTree(rootPid, expectedStartTicks, {
  procDir = PROC_DIR,
  logsDir = LOGS_DIR,
  graceMs = 800,
  signalProcess = (pid, sig) => process.kill(pid, sig),
  getCurrentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
  expectedOwnerUid = undefined,
} = {}) {
  const numRoot = Number(rootPid);
  if (!Number.isInteger(numRoot) || numRoot <= 1 || numRoot === process.pid || !expectedStartTicks) {
    return { success: false, signalledPids: [], error: 'Invalid root process identity' };
  }

  const ownerUid = expectedOwnerUid !== undefined
    ? expectedOwnerUid
    : resolveExpectedOwnerUid({ logsDir, getCurrentUid });
  if (ownerUid === null) {
    return { success: false, signalledPids: [], error: 'Owner UID could not be verified' };
  }
  const isAllowedUid = (uid) => uid !== null && uid === ownerUid;
  const owned = new Map();

  const collectAndSignal = (signal) => {
    const rootInfo = readProcInfo(numRoot, procDir);
    const rootMatches = Boolean(
      rootInfo &&
      rootInfo.state !== 'Z' &&
      rootInfo.starttimeTicks === expectedStartTicks &&
      isAllowedUid(rootInfo.uid)
    );
    if (!rootMatches && owned.size === 0) return [];

    const children = new Map();
    const queue = [];
    const rootSession = rootMatches && rootInfo.session === numRoot ? numRoot : null;

    let entries = [];
    try {
      entries = fs.readdirSync(procDir);
    } catch {
      entries = [];
    }

    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = parseInt(entry, 10);
      if (pid <= 1 || pid === process.pid) continue;
      const info = readProcInfo(pid, procDir);
      if (!info || info.state === 'Z' || !isAllowedUid(info.uid)) continue;

      if (
        (rootMatches && pid === numRoot) ||
        (rootSession !== null && info.session === rootSession && Number(info.starttimeTicks) >= Number(expectedStartTicks)) ||
        owned.get(pid) === info.starttimeTicks
      ) {
        queue.push(info);
      }

      if (!children.has(info.ppid)) children.set(info.ppid, []);
      children.get(info.ppid).push(info);
    }

    const seen = new Set();
    const signalled = [];
    for (const info of queue) {
      if (seen.has(info.pid)) continue;
      seen.add(info.pid);
      owned.set(info.pid, info.starttimeTicks);
      for (const child of children.get(info.pid) || []) {
        if (Number(child.starttimeTicks) >= Number(info.starttimeTicks)) {
          queue.push(child);
        }
      }
      // Re-verify start time immediately before signalling to prevent PID reuse races.
      const fresh = readProcInfo(info.pid, procDir);
      if (!fresh || fresh.state === 'Z' || fresh.starttimeTicks !== info.starttimeTicks || !isAllowedUid(fresh.uid)) {
        continue;
      }
      try {
        signalProcess(info.pid, signal);
        signalled.push(info.pid);
      } catch {
        // Process already exited.
      }
    }
    return signalled;
  };

  const termSignalled = collectAndSignal('SIGTERM');
  if (termSignalled.length === 0) {
    return { success: false, signalledPids: [], error: 'Owned process is no longer running' };
  }

  if (graceMs > 0) {
    const deadline = Date.now() + graceMs;
    while (Date.now() < deadline) {
      const stillAlive = [...owned.entries()].some(([pid, started]) => {
        const info = readProcInfo(pid, procDir);
        return info && info.state !== 'Z' && info.starttimeTicks === started;
      });
      if (!stillAlive) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(10, deadline - Date.now()))));
    }
  }

  const killSignalled = collectAndSignal('SIGKILL');
  const signalledPids = [...new Set([...termSignalled, ...killSignalled])];
  return { success: true, signalledPids };
}

function defaultStopSystemdUnit(unit) {
  return new Promise((resolve) => {
    if (!/^local-agent-(?:codex|claude|opencode|antigravity)-\d+$/.test(unit)) {
      resolve(false);
      return;
    }
    try {
      const child = spawn('systemctl', ['--user', 'stop', unit], { stdio: 'ignore' });
      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
  };
  return map[ext] || 'application/octet-stream';
}

/**
 * SSE Clients for dashboard global updates
 */
const sseClients = new Set();

function getSafeLogPath(filename) {
  const safeFile = path.basename(filename);
  return { safeFile, filePath: path.join(LOGS_DIR, safeFile) };
}

function syncLogFile(filename, { force = false } = {}) {
  const { safeFile, filePath } = getSafeLogPath(filename);
  if (!safeFile.endsWith('.log') || !fs.existsSync(filePath)) return false;

  const stat = fs.statSync(filePath);
  const cached = getRunSyncState(safeFile);
  const doneFile = filePath.replace(/\.log$/, '.done');
  if (!force && cached && cached.log_size === stat.size && cached.log_mtime === Math.floor(stat.mtimeMs)) {
    if (!(cached.status === 'running' && fs.existsSync(doneFile))) return false;
  }

  if (!force && cached?.status === 'running' && !fs.existsSync(doneFile)) {
    const progress = parseLogProgress(safeFile, filePath, PROC_DIR);
    if (progress) {
      updateRunProgress(progress);
      return true;
    }
  }

  const meta = parseLogMetadata(safeFile, filePath, PROC_DIR);
  if (meta) {
    upsertRun(meta);
    return true;
  }
  return false;
}

function searchLogFile(filePath, query, limit = LOG_SEARCH_MAX_RESULTS) {
  return new Promise((resolve, reject) => {
    const needle = query.toLowerCase();
    const matches = [];
    let carry = '';
    let lineNo = 0;
    let byteOffset = 0;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(matches);
    };

    const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
    stream.on('data', (chunk) => {
      const lines = (carry + chunk).split('\n');
      carry = lines.pop() || '';

      for (const line of lines) {
        lineNo++;
        if (line.toLowerCase().includes(needle)) {
          matches.push({ line: lineNo, offset: byteOffset, text: line.slice(0, 1000) });
          if (matches.length >= limit) {
            stream.destroy();
            break;
          }
        }
        byteOffset += Buffer.byteLength(line + '\n');
      }
    });
    stream.on('close', finish);
    stream.on('error', reject);
    stream.on('end', () => {
      if (carry) {
        lineNo++;
        if (carry.toLowerCase().includes(needle) && matches.length < limit) {
          matches.push({ line: lineNo, offset: byteOffset, text: carry.slice(0, 1000) });
        }
      }
      finish();
    });
  });
}

function broadcastDashboardUpdate() {
  if (sseClients.size === 0) return;
  let stats = getStatsFromDb();
  reconcileActiveRuns(stats.activeRuns);
  stats = getStatsFromDb();
  const analytics = getAnalyticsFromDb();

  const payload = JSON.stringify({
    type: 'stats_update',
    activeCount: stats.activeCount,
    totalCount: stats.totalCount,
    todayCount: stats.todayCount,
    byProvider: stats.byProvider,
    activeRuns: stats.activeRuns,
    analytics: {
      totalTokens: analytics.totalTokens,
      avgDurationSec: analytics.avgDurationSec,
      successRate: analytics.successRate,
      totalCost: analytics.totalCost,
      attentionCount: analytics.attentionCount,
    },
    timestamp: new Date().toISOString(),
  });

  for (const res of sseClients) {
    res.write(`data: ${payload}\n\n`);
  }
}

function startBackgroundSync() {
// Watch directory for changes and update SQLite
let debounceTimer = null;
const pendingLogFiles = new Set();
try {
  fs.watch(LOGS_DIR, (eventType, filename) => {
    if (!filename || (!filename.endsWith('.log') && !filename.endsWith('.done'))) return;
    const logFilename = filename.endsWith('.done') ? filename.replace(/\.done$/, '.log') : filename;
    pendingLogFiles.add(logFilename);
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      for (const pendingFilename of pendingLogFiles) {
        try { syncLogFile(pendingFilename); } catch {}
      }
      pendingLogFiles.clear();
      broadcastDashboardUpdate();
    }, 200);
  });
} catch (e) {
  console.warn('[Dashboard] Could not attach fs.watch to logs dir:', e.message);
}

// Keep idle SSE connections alive and include runs updated directly in SQLite.
setInterval(broadcastDashboardUpdate, 15000);

setTimeout(() => {
  try {
    let changed = false;
    for (const filename of fs.readdirSync(LOGS_DIR)) {
      if (filename.endsWith('.log')) {
        changed = syncLogFile(filename) || changed;
      }
    }
    if (changed) broadcastDashboardUpdate();
  } catch (err) {
    console.warn('[Dashboard] Initial log sync failed:', err.message);
  }
}, 100);
}

function readJsonBody(req, maxBytes = MAX_AUTH_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function createDashboardServer({
  host = HOST,
  logsDir = LOGS_DIR,
  procDir = PROC_DIR,
  publicDir = PUBLIC_DIR,
  token = (process.env.AGENT_RELAY_DASHBOARD_TOKEN || '').trim() || crypto.randomBytes(32).toString('hex'),
  allowedHosts = buildAllowedHosts(host, process.env.AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS),
  allowedOrigins = new Set(
    String(process.env.AGENT_RELAY_DASHBOARD_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  ),
  signalProcess = (pid, sig) => process.kill(pid, sig),
  stopSystemdUnit = defaultStopSystemdUnit,
  getCurrentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null),
  expectedOwnerUid = undefined,
  getRunFn = getRun,
  getStatsFn = getStatsFromDb,
  registerRunCompleteFn = registerRunComplete,
  graceMs = 800,
} = {}) {
  const activeSessions = new Set();
  const sessionStreamClosers = new Map();

  function registerSessionStream(sessionId, closeFn) {
    if (!sessionId) return () => {};
    if (!sessionStreamClosers.has(sessionId)) {
      sessionStreamClosers.set(sessionId, new Set());
    }
    const set = sessionStreamClosers.get(sessionId);
    set.add(closeFn);
    return () => {
      set.delete(closeFn);
      if (set.size === 0) sessionStreamClosers.delete(sessionId);
    };
  }

  function revokeSessionStreams(sessionId) {
    const set = sessionStreamClosers.get(sessionId);
    if (!set) return;
    for (const closeFn of [...set]) {
      try { closeFn(); } catch {}
    }
    sessionStreamClosers.delete(sessionId);
  }

  function getSessionCookieName(port) {
    return port ? `${SESSION_COOKIE_NAME}_${port}` : SESSION_COOKIE_NAME;
  }

  function getAuthContext(req, port) {
    const bearer = parseBearerToken(req.headers.authorization);
    if (bearer && timingSafeEqualString(bearer, token)) {
      return { authenticated: true, method: 'bearer', sessionId: null };
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieVal = cookies[getSessionCookieName(port)] || cookies[SESSION_COOKIE_NAME];
    if (cookieVal) {
      for (const sessionId of activeSessions) {
        if (timingSafeEqualString(cookieVal, sessionId)) {
          return { authenticated: true, method: 'cookie', sessionId };
        }
      }
    }
    return { authenticated: false, method: null, sessionId: null };
  }

  function sendJson(res, statusCode, payload, extraHeaders = {}) {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(JSON.stringify(payload));
  }

  const server = http.createServer(async (req, res) => {
    // Baseline security headers (no wildcard CORS).
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const hostCheck = validateHostHeader(req.headers.host, allowedHosts);
    if (!hostCheck.valid) {
      sendJson(res, 403, { error: 'Forbidden host', reason: hostCheck.reason });
      return;
    }

    const cookieName = getSessionCookieName(hostCheck.port);
    const auth = getAuthContext(req, hostCheck.port);
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const originCheck = validateOrigin(req, hostCheck, {
      requireOriginForMutation: isMutation && auth.method === 'cookie',
      expectedProtocol: 'http:',
      allowedOrigins,
    });
    if (!originCheck.valid) {
      sendJson(res, 403, { error: 'Forbidden origin', reason: originCheck.reason });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(405, { 'Allow': 'GET, POST, HEAD' });
      res.end();
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${hostCheck.host}`);
    } catch {
      sendJson(res, 400, { error: 'Malformed request target' });
      return;
    }
    const pathname = parsedUrl.pathname;

    // --- Public Health & Auth Endpoints (no private data) ---

    if (pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(JSON.stringify({ ok: true }));
      }
      return;
    }

    if (pathname === '/api/auth/status' && req.method === 'GET') {
      sendJson(res, 200, { authenticated: auth.authenticated });
      return;
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      let candidate = parseBearerToken(req.headers.authorization) || '';
      if (!candidate) {
        try {
          const body = await readJsonBody(req);
          if (typeof body?.token === 'string') candidate = body.token.trim();
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
      }
      if (!timingSafeEqualString(candidate, token)) {
        sendJson(res, 401, { error: 'Invalid dashboard token' });
        return;
      }
      const sessionId = crypto.randomBytes(32).toString('hex');
      activeSessions.add(sessionId);
      sendJson(res, 200, { authenticated: true }, {
        'Set-Cookie': `${cookieName}=${sessionId}; HttpOnly; SameSite=Strict; Path=/`,
      });
      return;
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      if (auth.sessionId) {
        activeSessions.delete(auth.sessionId);
        revokeSessionStreams(auth.sessionId);
      }
      sendJson(res, 200, { authenticated: false }, {
        'Set-Cookie': `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
      });
      return;
    }

    // --- Protected API Routes (require per-start token or session cookie) ---
    if (pathname.startsWith('/api/')) {
      if (!auth.authenticated) {
        sendJson(res, 401, { error: 'Authentication required' }, {
          'WWW-Authenticate': 'Bearer realm="agent-relay-dashboard"',
        });
        return;
      }
    }

    // GET /api/stats
    if (pathname === '/api/stats' && req.method === 'GET') {
      let stats = getStatsFn();
      reconcileActiveRuns(stats.activeRuns);
      stats = getStatsFn();
      const dangling = findDanglingSubagentProcesses(stats.activeRuns, { procDir, logsDir, getCurrentUid, expectedOwnerUid });

      sendJson(res, 200, {
        ...stats,
        danglingCount: dangling.length,
        danglingProcesses: dangling,
      });
      return;
    }

    // GET /api/workspaces
    if (pathname === '/api/workspaces' && req.method === 'GET') {
      const workspaces = getWorkspacesFromDb();
      sendJson(res, 200, { workspaces });
      return;
    }

    // GET /api/analytics
    if (pathname === '/api/analytics' && req.method === 'GET') {
      const analytics = getAnalyticsFromDb();
      sendJson(res, 200, analytics);
      return;
    }

    // GET /api/runs
    if (pathname === '/api/runs' && req.method === 'GET') {
      const provider = parsedUrl.searchParams.get('provider');
      const status = parsedUrl.searchParams.get('status');
      const outcome = parsedUrl.searchParams.get('outcome');
      const workspace = parsedUrl.searchParams.get('workspace');
      const attention = parsedUrl.searchParams.get('attention');
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '50', 10);
      const offset = parseInt(parsedUrl.searchParams.get('offset') || '0', 10);

      const result = getFilteredRuns({ provider, status, outcome, workspace, attention, q, limit, offset });
      const runs = (result.runs || []).map(({ fullTask, ...rest }) => rest);

      sendJson(res, 200, { ...result, runs });
      return;
    }

    // GET /api/runs/:filename/result
    if (pathname.startsWith('/api/runs/') && pathname.endsWith('/result') && req.method === 'GET') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/runs/', '').replace('/result', ''));
      if (filename === null) { sendJson(res, 400, { error: 'Malformed filename' }); return; }
      const safeFile = path.basename(filename);
      syncLogFile(safeFile, { force: true });
      const run = getRunFn(safeFile);

      if (!run) {
        sendJson(res, 404, { error: 'Log file not found' });
        return;
      }

      const result = run.result || null;
      const sessionId = run.sessionId || run.session || null;
      const outcome = run.outcome || result?.outcome || 'unknown';
      const attentionRequired = Boolean(run.attentionRequired || result?.attentionRequired);
      const { runAgainCommand, continuation } = buildRunCommands(run, sessionId);
      sendJson(res, 200, {
        filename: run.filename,
        processStatus: run.status,
        exitCode: run.exitCode,
        outcome,
        attentionRequired,
        accepted: outcome === 'done' && !attentionRequired,
        blockers: result?.blockers || [],
        incomplete: result?.incomplete || [],
        verification: result?.verification || [],
        changedFiles: result?.changedFiles?.length ? result.changedFiles : (run.filesModified || []),
        nextSteps: result?.nextSteps || [],
        summary: result?.summary || run.markdownSummary || '',
        logFile: path.join(logsDir, safeFile),
        sessionId,
        continuation,
        runAgainCommand,
        provider: run.provider,
        model: run.model,
      });
      return;
    }

    // GET /api/runs/:filename
    if (pathname.startsWith('/api/runs/') && !pathname.endsWith('/kill') && req.method === 'GET') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/runs/', ''));
      if (filename === null) { sendJson(res, 400, { error: 'Malformed filename' }); return; }
      const safeFile = path.basename(filename);
      const filePath = path.join(logsDir, safeFile);

      // Try SQLite first
      let meta = getRunFn(safeFile);
      if (!meta && fs.existsSync(filePath)) {
        meta = parseLogMetadata(safeFile, filePath, procDir);
        if (meta) upsertRun(meta);
      } else if (meta && (!meta.fullTask || (meta.fullTask === meta.task && meta.task.endsWith('...'))) && fs.existsSync(filePath)) {
        const freshMeta = parseLogMetadata(safeFile, filePath, procDir);
        if (freshMeta?.fullTask && freshMeta.fullTask !== meta.fullTask) {
          meta.fullTask = freshMeta.fullTask;
          upsertRun({ ...meta, fullTask: freshMeta.fullTask });
        }
      }
      if (meta && !meta.isAlive && fs.existsSync(filePath.replace(/\.log$/, '.done')) &&
          (meta.status === 'completed' || meta.provider === 'opencode') &&
          (!meta.markdownSummary || !meta.tokens || !meta.toolCalls?.length) &&
          Date.now() - (detailRefreshTimes.get(safeFile) || 0) > 60000) {
        detailRefreshTimes.set(safeFile, Date.now());
        const fresh = parseLogMetadata(safeFile, filePath, procDir);
        if (fresh) {
          upsertRun({ ...fresh, fullTask: fresh.fullTask || meta.fullTask,
            markdownSummary: fresh.markdownSummary || meta.markdownSummary,
            tokens: fresh.tokens || meta.tokens,
            toolCalls: fresh.toolCalls.length ? fresh.toolCalls : meta.toolCalls,
            filesModified: fresh.filesModified.length ? fresh.filesModified : meta.filesModified,
            diffs: fresh.diffs || meta.diffs });
          meta = getRunFn(safeFile);
        }
      }

      if (!meta) {
        sendJson(res, 404, { error: 'Log file not found' });
        return;
      }

      const sessionId = meta.sessionId || meta.session || null;
      const { runAgainCommand, continuation } = buildRunCommands(meta, sessionId);
      sendJson(res, 200, { ...meta, continuation, runAgainCommand });
      return;
    }

    // POST /api/runs/:filename/kill
    if (pathname.startsWith('/api/runs/') && pathname.endsWith('/kill') && req.method === 'POST') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/runs/', '').replace('/kill', ''));
      if (filename === null) {
        sendJson(res, 400, { error: 'Malformed run filename' });
        return;
      }
      const safeFile = path.basename(filename);
      const run = getRunFn(safeFile);

      if (!run || !run.pid) {
        sendJson(res, 400, { error: 'No active PID associated with this run' });
        return;
      }

      const ownership = verifyOwnedRunProcess(run, { procDir, logsDir, getCurrentUid, expectedOwnerUid });
      if (!ownership.owned) {
        sendJson(res, 409, {
          success: false,
          error: `Refusing to signal PID ${run.pid}: ${ownership.reason}`,
          reason: ownership.reason,
        });
        return;
      }

      let stoppedUnit = false;
      if (ownership.systemdUnit) {
        stoppedUnit = await stopSystemdUnit(ownership.systemdUnit);
      }
      const result = await terminateOwnedProcessTree(run.pid, ownership.proc.starttimeTicks, {
        procDir,
        logsDir,
        graceMs,
        signalProcess,
        getCurrentUid,
        expectedOwnerUid,
      });
      if (!stoppedUnit && !result.success) {
        sendJson(res, 409, {
          success: false,
          error: result.error || `Failed to stop PID ${run.pid}`,
          details: result,
        });
        return;
      }
      registerRunCompleteFn({ filename: safeFile, exitCode: 143, status: 'failed' });
      setTimeout(broadcastDashboardUpdate, 300);

      sendJson(res, 200, {
        success: true,
        message: `Subagent run ${safeFile} (PID ${run.pid}) stopped`,
        details: result,
      });
      return;
    }

    // POST /api/logs/prune — deletes raw *.log/*.done files; run history stays.
    // Anything but `confirm: true` is a preview.
    if (pathname === '/api/logs/prune' && req.method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      const olderThan = body?.olderThan;
      const retentionMs = typeof olderThan === 'string' ? parseRetention(olderThan) : null;
      if (!(retentionMs > 0 && Number.isFinite(retentionMs))) {
        sendJson(res, 400, { error: 'olderThan must be a positive duration such as "30d", "12h" or "90m"' });
        return;
      }
      const dryRun = body.confirm !== true;
      const readOnlyError = 'The logs directory is read-only. Make the Docker logs mount writable (drop ":ro") and recreate the container.';
      let writable = true;
      try { fs.accessSync(logsDir, fs.constants.W_OK); } catch { writable = false; }
      if (!dryRun && !writable) {
        sendJson(res, 409, { error: readOnlyError });
        return;
      }
      try {
        const result = pruneLogs({ retentionMs, logsDir, dryRun });
        if (!dryRun) {
          console.log(`[Dashboard] Pruned ${result.removed} log(s) older than ${olderThan.trim()}, ${result.bytes} bytes`);
          broadcastDashboardUpdate();
        }
        sendJson(res, 200, { dryRun, ...result, writable });
      } catch (err) {
        console.warn('[Dashboard] Log prune failed:', err.message);
        if (!dryRun && ['EROFS', 'EACCES', 'EPERM'].includes(err.code)) {
          sendJson(res, 409, { error: readOnlyError });
        } else {
          sendJson(res, 500, { error: 'Log prune failed; see the dashboard server log' });
        }
      }
      return;
    }

    // GET /api/logs/:filename/search
    if (pathname.startsWith('/api/logs/') && pathname.endsWith('/search') && req.method === 'GET') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/logs/', '').replace('/search', ''));
      if (filename === null) { sendJson(res, 400, { error: 'Malformed filename' }); return; }
      const safeFile = path.basename(filename);
      const filePath = path.join(logsDir, safeFile);
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const limit = Math.min(parseInt(parsedUrl.searchParams.get('limit') || String(LOG_SEARCH_MAX_RESULTS), 10) || LOG_SEARCH_MAX_RESULTS, LOG_SEARCH_MAX_RESULTS);

      if (!q) {
        sendJson(res, 400, { error: 'Missing q search parameter' });
        return;
      }
      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { error: 'Log file not found' });
        return;
      }

      try {
        const stat = fs.statSync(filePath);
        const matches = await searchLogFile(filePath, q, limit);
        sendJson(res, 200, { filename: safeFile, q, count: matches.length, limit, logSize: stat.size, matches });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    // GET /api/logs/:filename
    if (pathname.startsWith('/api/logs/') && !pathname.endsWith('/stream') && req.method === 'GET') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/logs/', ''));
      if (filename === null) { sendJson(res, 400, { error: 'Malformed filename' }); return; }
      const filePath = path.join(logsDir, path.basename(filename));

      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { error: 'Log file not found' });
        return;
      }

      try {
        const stat = fs.statSync(filePath);
        const requestedOffset = parseInt(parsedUrl.searchParams.get('offset') || '', 10);
        const requestedLimit = parseInt(parsedUrl.searchParams.get('limit') || '', 10);
        const tailBytes = parseInt(parsedUrl.searchParams.get('tailBytes') || '0', 10);
        const start = Number.isFinite(requestedOffset) && requestedOffset >= 0
          ? Math.min(requestedOffset, stat.size)
          : Number.isFinite(tailBytes) && tailBytes > 0
          ? Math.max(0, stat.size - tailBytes)
          : 0;
        const streamOptions = { start };
        if (Number.isFinite(requestedLimit) && requestedLimit > 0) {
          streamOptions.end = Math.min(stat.size - 1, start + requestedLimit - 1);
        }

        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Log-Offset': String(start),
          'X-Log-Size': String(stat.size),
        });
        if (start >= stat.size) {
          res.end('');
          return;
        }
        fs.createReadStream(filePath, streamOptions).pipe(res);
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    // GET /api/logs/:filename/stream
    if (pathname.startsWith('/api/logs/') && pathname.endsWith('/stream') && req.method === 'GET') {
      const filename = safeDecodeURIComponent(pathname.replace('/api/logs/', '').replace('/stream', ''));
      if (filename === null) { sendJson(res, 400, { error: 'Malformed filename' }); return; }
      const safeFile = path.basename(filename);
      const filePath = path.join(logsDir, safeFile);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-store',
        'Connection': 'keep-alive',
      });

      if (!fs.existsSync(filePath)) {
        res.write(`data: ${JSON.stringify({ type: 'error', error: 'File does not exist' })}\n\n`);
        res.end();
        return;
      }

      const donePath = filePath.replace(/\.log$/, '.done');
      const initialSize = fs.statSync(filePath).size;
      const requestedOffset = parseInt(parsedUrl.searchParams.get('offset') || '0', 10);
      let currentPos = Number.isFinite(requestedOffset) && requestedOffset > 0
        ? Math.min(requestedOffset, initialSize)
        : 0;
      let watcher = null;
      let fallbackInterval = null;
      let keepAliveInterval = null;
      let closed = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unregisterSessionStream();
        if (watcher) {
          watcher.close();
          watcher = null;
        }
        if (fallbackInterval) {
          clearInterval(fallbackInterval);
          fallbackInterval = null;
        }
        if (keepAliveInterval) {
          clearInterval(keepAliveInterval);
          keepAliveInterval = null;
        }
      };
      const unregisterSessionStream = registerSessionStream(auth.sessionId, () => {
        cleanup();
        try { res.end(); } catch {}
      });

      const isRunFinished = () => {
        if (!fs.existsSync(donePath)) return false;
        const syncState = getRunSyncState(safeFile);
        if (syncState && syncState.status === 'running' && syncState.pid) {
          return !isProcessRunning(syncState.pid, procDir).isAlive;
        }
        return true;
      };

      const sendNewData = () => {
        if (closed) return;
        try {
          if (!fs.existsSync(filePath)) return;
          const stat = fs.statSync(filePath);
          if (stat.size > currentPos) {
            const toRead = Math.min(stat.size - currentPos, LOG_STREAM_CHUNK_BYTES);
            const buf = Buffer.alloc(toRead);
            const fd = fs.openSync(filePath, 'r');
            fs.readSync(fd, buf, 0, buf.length, currentPos);
            fs.closeSync(fd);
            currentPos += toRead;

            const chunk = buf.toString('utf8');
            res.write(`data: ${JSON.stringify({ type: 'data', chunk, size: stat.size })}\n\n`);
            if (stat.size > currentPos) {
              setImmediate(sendNewData);
              return;
            }
          }
          if (currentPos >= stat.size && isRunFinished()) {
            res.write(`data: ${JSON.stringify({ type: 'eof', size: stat.size })}\n\n`);
            cleanup();
            res.end();
          }
        } catch (err) {}
      };

      sendNewData();
      if (closed) return;

      try {
        watcher = fs.watch(filePath, sendNewData);
      } catch {}

      fallbackInterval = watcher ? null : setInterval(sendNewData, 2000);
      keepAliveInterval = setInterval(() => {
        if (closed) return;
        if (isRunFinished()) {
          sendNewData();
          return;
        }
        res.write(`data: ${JSON.stringify({ type: 'ping' })}\n\n`);
      }, 15000);

      req.on('close', cleanup);
      return;
    }

    // GET /api/events
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-store',
        'Connection': 'keep-alive',
      });

      sseClients.add(res);
      res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

      let closed = false;
      const closeStream = () => {
        if (closed) return;
        closed = true;
        sseClients.delete(res);
        unregisterSessionStream();
        try { res.end(); } catch {}
      };
      const unregisterSessionStream = registerSessionStream(auth.sessionId, closeStream);

      req.on('close', closeStream);
      return;
    }

    // POST /api/dangling/:pid/kill
    const singleDanglingMatch = pathname.match(/^\/api\/dangling\/(\d+)\/kill$/);
    if (singleDanglingMatch && req.method === 'POST') {
      const targetPid = parseInt(singleDanglingMatch[1], 10);
      let expectedStarted = parsedUrl.searchParams.get('started') || '';
      if (!expectedStarted) {
        try {
          const body = await readJsonBody(req);
          if (body?.started !== undefined) expectedStarted = String(body.started);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
      }
      const stats = getStatsFn();
      const dangling = findDanglingSubagentProcesses(stats.activeRuns, { procDir, logsDir, getCurrentUid, expectedOwnerUid });
      const match = dangling.find((p) => p.pid === targetPid && (!expectedStarted || p.started === expectedStarted));
      if (!match) {
        sendJson(res, 409, {
          success: false,
          error: `Refusing to signal PID ${targetPid}: not a verified owned dangling agent process`,
        });
        return;
      }
      const result = await terminateOwnedProcessTree(match.pid, match.started, {
        procDir,
        logsDir,
        graceMs,
        signalProcess,
        getCurrentUid,
        expectedOwnerUid,
      });
      setTimeout(broadcastDashboardUpdate, 300);
      sendJson(res, result.success ? 200 : 409, {
        success: result.success,
        killedPids: result.signalledPids,
        ...(result.error ? { error: result.error } : {}),
      });
      return;
    }

    // POST /api/dangling/kill-all
    if ((pathname === '/api/dangling/kill-all' || pathname === '/api/kill-dangling') && req.method === 'POST') {
      const stats = getStatsFn();
      const dangling = findDanglingSubagentProcesses(stats.activeRuns, { procDir, logsDir, getCurrentUid, expectedOwnerUid });
      const results = [];
      for (const proc of dangling) {
        const resKill = await terminateOwnedProcessTree(proc.pid, proc.started, {
          procDir,
          logsDir,
          graceMs,
          signalProcess,
          getCurrentUid,
          expectedOwnerUid,
        });
        if (resKill.success) results.push(proc.pid);
      }

      setTimeout(broadcastDashboardUpdate, 500);

      sendJson(res, 200, {
        success: true,
        killedCount: results.length,
        killedPids: results,
      });
      return;
    }

    // 404 for unmatched API
    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API endpoint not found', path: pathname });
      return;
    }

    // --- Static Files Serving ---
    let reqPath = pathname === '/' ? '/index.html' : pathname;
    const staticFilePath = path.join(publicDir, reqPath);

    if (!staticFilePath.startsWith(publicDir)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    if (fs.existsSync(staticFilePath) && fs.statSync(staticFilePath).isFile()) {
      const contentType = getMimeType(staticFilePath);
      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(staticFilePath).pipe(res);
      return;
    }

    const fallbackIndex = path.join(publicDir, 'index.html');
    if (fs.existsSync(fallbackIndex)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(fallbackIndex).pipe(res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  return { server, token, activeSessions };
}

if (isMainModule) {
  startBackgroundSync();
  const { server, token } = createDashboardServer();

  // Write the per-start token with owner-only permissions (0600) so local CLI helpers can read it.
  let wroteTokenFile = false;
  try {
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
    fs.writeFileSync(TOKEN_FILE, `${token}\n`, { mode: 0o600 });
    fs.chmodSync(TOKEN_FILE, 0o600);
    wroteTokenFile = true;
  } catch (err) {
    console.warn(`[Dashboard] Could not write token file ${TOKEN_FILE}:`, err.message);
  }

  const cleanupTokenFile = () => {
    if (!wroteTokenFile) return;
    try {
      const current = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
      if (timingSafeEqualString(current, token)) {
        fs.unlinkSync(TOKEN_FILE);
      }
    } catch {}
  };
  process.on('SIGINT', () => { cleanupTokenFile(); process.exit(0); });
  process.on('SIGTERM', () => { cleanupTokenFile(); process.exit(0); });

  server.listen(PORT, HOST, () => {
    // Opt-in raw-log reaper: never destroys the run history in SQLite, only
    // the disposable *.log/*.done files when AGENT_RELAY_LOG_RETENTION is set.
    applyLogRetention({
      logsDir: LOGS_DIR,
      write: (message, level) => console[level === 'WARN' ? 'warn' : 'log'](`[Dashboard] ${message}`),
    });
    const { address, family, port } = server.address();
    const displayHost = address === '0.0.0.0' || address === '::'
      ? '127.0.0.1'
      : family === 'IPv6' ? `[${address}]` : address;
    const baseUrl = `http://${displayHost}:${port}`;
    console.log(`[Dashboard] Agent Relay Visualizer running with SQLite engine at: ${baseUrl}`);
    console.log(`[Dashboard] Authenticated URL (per-start token): ${baseUrl}/#token=${token}`);
    if (wroteTokenFile) {
      console.log(`[Dashboard] Token file (0600): ${TOKEN_FILE}`);
    }
  });
}
