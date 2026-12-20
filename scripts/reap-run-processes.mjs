import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const [runPid, wrapperPid] = process.argv.slice(2);
const owned = new Map();

function readProcess(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // The command name is parenthesized and can itself contain spaces and ')'s.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { pid, state: fields[0], parent: fields[1], session: fields[3], started: fields[19] };
  } catch {
    return null; // The process exited or is not visible to this user.
  }
}

function signalOwned(signal) {
  const leader = readProcess(runPid);
  const ownsSession = !leader || (leader.parent === wrapperPid && leader.session === runPid);
  const children = new Map();
  const queue = [];
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    const entry = readProcess(pid);
    if (!entry || entry.state === 'Z') continue;
    if ((ownsSession && entry.session === runPid) ||
        (pid === runPid && entry.parent === wrapperPid) ||
        owned.get(pid) === entry.started) {
      queue.push(entry);
    }
    const siblings = children.get(entry.parent) ?? [];
    siblings.push(entry);
    children.set(entry.parent, siblings);
  }

  let signalled = false;
  const seen = new Set();
  for (const entry of queue) {
    if (seen.has(entry.pid)) continue;
    seen.add(entry.pid);
    owned.set(entry.pid, entry.started);
    for (const child of children.get(entry.pid) ?? []) {
      if (Number(child.started) >= Number(entry.started)) queue.push(child);
    }
    if (readProcess(entry.pid)?.started !== entry.started) continue;
    try {
      process.kill(Number(entry.pid), signal);
      signalled = true;
    } catch {
      // It exited between reading /proc and sending the signal.
    }
  }
  return signalled;
}

if (signalOwned('SIGTERM')) {
  await setTimeout(1000);
  signalOwned('SIGKILL');
}
