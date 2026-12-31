// Log retention for the disposable layer only: raw log files age out (opt-in
// via AGENT_RELAY_LOG_RETENTION, e.g. 30d / 12h / 90m, or on demand from the
// dashboard), while the SQLite run history — summaries, session IDs,
// acceptance results — is kept indefinitely.
import fs from 'node:fs';
import path from 'node:path';
import { getDatabase, markRunLogMissing } from './db.js';

// e.g. '30d' -> 30*24h. Unset or malformed -> null (retention disabled).
export function parseRetention(value) {
  if (!value) return null;
  const match = String(value).trim().match(/^(\d+)([dhm])$/);
  if (!match) return null;
  return Number(match[1]) * { d: 86_400_000, h: 3_600_000, m: 60_000 }[match[2]];
}

function statIfPresent(file) {
  try {
    return fs.lstatSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// Negative on purpose: only finished runs get their logs reaped, and runs
// without a parseable start time are left alone. Returns one entry per run (or
// per orphan file) with the files that would be deleted.
function selectPrunable(logsDir, cutoff) {
  let entries;
  try {
    entries = fs.readdirSync(logsDir);
  } catch (err) {
    if (err.code === 'ENOENT') return { matches: [], runningKept: 0 };
    throw err;
  }
  // Every row, unpaginated: a run missing from this list would look orphaned.
  const rows = getDatabase().prepare('SELECT filename, status, start_time FROM runs').all();
  const seen = new Set(rows.map(row => row.filename));
  const matches = [];
  let runningKept = 0;

  const addMatch = (names, run = null) => {
    const files = [];
    for (const name of names) {
      const file = path.join(logsDir, name);
      const stat = statIfPresent(file);
      if (stat && !stat.isDirectory()) files.push({ file, size: stat.size });
    }
    if (files.length) matches.push({ run, files });
  };

  for (const { filename, status, start_time: startTime } of rows) {
    if (status === 'running') { runningKept++; continue; }
    const started = Date.parse(startTime || '') || 0;
    // A row without a usable start time is history we do not gamble with.
    if (!started || started > cutoff) continue;
    // A DB value must never steer deletion outside logsDir or at other files.
    if (!filename.endsWith('.log') || path.basename(filename) !== filename) continue;
    addMatch([filename, filename.replace(/\.log$/, '.done')], filename);
  }
  // Orphan logs whose run row is already gone: decide by the file's own mtime.
  // Only known sidecars — never foreign files. A .done twin of a traceable run
  // is never orphaned, so it is skipped too.
  for (const entry of entries) {
    if (!/\.(log|done)$/.test(entry)) continue;
    if (seen.has(entry) || seen.has(entry.replace(/\.done$/, '.log'))) continue;
    const stat = statIfPresent(path.join(logsDir, entry));
    if (stat && stat.mtimeMs < cutoff) addMatch([entry]);
  }
  return { matches, runningKept };
}

// Throws on real errors. A dry run reports exactly what a real run would delete.
export function pruneLogs({ retentionMs, logsDir, dryRun = false }) {
  if (!(retentionMs > 0) || !logsDir) throw new RangeError('pruneLogs needs a positive retentionMs and a logsDir');
  const { matches, runningKept } = selectPrunable(logsDir, Date.now() - retentionMs);
  let bytes = 0;
  for (const { run, files } of matches) {
    for (const { file, size } of files) {
      if (!dryRun) {
        try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
        // Marked per file, so a later failure cannot leave this run stale.
        if (run) markRunLogMissing(run);
      }
      bytes += size;
    }
  }
  return { removed: matches.length, bytes, runningKept };
}

// Startup sweep: never throws.
export function applyLogRetention({ retentionMs = null, logsDir = null, write = () => {} } = {}) {
  const ms = retentionMs ?? parseRetention(process.env.AGENT_RELAY_LOG_RETENTION);
  if (!ms || ms <= 0) return null;
  try {
    if (!logsDir || !fs.existsSync(logsDir)) return null;
    const { removed, runningKept } = pruneLogs({ retentionMs: ms, logsDir });
    if (removed) {
      const message = `agent-relay: log retention ${process.env.AGENT_RELAY_LOG_RETENTION}${retentionMs ? ' (explicit)' : ''} reaped ${removed} old log file(s)${runningKept ? `, kept ${runningKept} running` : ''}`;
      write(message);
    }
    return { removed, runningKept };
  } catch (err) {
    write(`agent-relay: log retention skipped (${err.message})`, 'WARN');
    return null;
  }
}
