import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const VALID_OUTCOMES = new Set(['done', 'partial', 'blocked', 'failed']);
const VALID_VERIFICATION_STATUSES = new Set(['passed', 'failed', 'skipped']);

/**
 * Returns true iff `text` ends with a valid structured agent-relay outcome JSON
 * object (same contract enforced by scripts/write-done.mjs).
 */
export function hasExplicitOutcome(text) {
  if (typeof text !== 'string' || !text.includes('"outcome"')) return false;
  const trimmed = text.trim().replace(/\s*```\s*$/, '').trim();
  for (let i = trimmed.lastIndexOf('{'); i >= 0; i = trimmed.lastIndexOf('{', i - 1)) {
    try {
      const candidate = JSON.parse(trimmed.slice(i));
      if (
        candidate &&
        typeof candidate === 'object' &&
        VALID_OUTCOMES.has(candidate.outcome) &&
        typeof candidate.summary === 'string' &&
        candidate.summary.trim() &&
        ['changedFiles', 'verification', 'blockers', 'incomplete', 'nextSteps'].every((key) =>
          Array.isArray(candidate[key]),
        ) &&
        ['changedFiles', 'blockers', 'incomplete', 'nextSteps'].every((key) =>
          candidate[key].every((item) => typeof item === 'string'),
        ) &&
        candidate.verification.every(
          (item) =>
            item &&
            typeof item.command === 'string' &&
            item.command.trim() &&
            VALID_VERIFICATION_STATUSES.has(item.status),
        )
      ) {
        return true;
      }
      break;
    } catch {}
    if (i === 0) break;
  }
  return false;
}

/**
 * Inspects provider output after `agent-output-start` and returns true only
 * when the provider emitted a genuine terminal event, a non-JSON provider
 * lifecycle completion line, or an assistant-authored text event ending with
 * the structured outcome JSON contract.
 *
 * Tool outputs (tool_use, user/tool_result, command_execution, file_change,
 * mcp_tool_call, step_update tool payloads) are never treated as completion.
 */
export function hasCompletedRun(body, provider = '') {
  if (typeof body !== 'string' || !body) return false;
  let runningStreamText = '';

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('{')) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        // Ignore truncated/in-flight JSON lines; never fall through to raw checks.
        continue;
      }
      if (!event || typeof event !== 'object') continue;

      // Terminal provider events
      if (event.type === 'result' || event.event === 'result') return true;
      if (event.type === 'turn.completed' || event.type === 'turn.failed') return true;
      if (event.type === 'step_finish' && event.part?.reason === 'stop') return true;

      // Model-authored assistant text events only
      if (event.type === 'text' && event.part?.type === 'text' && typeof event.part.text === 'string') {
        if (hasExplicitOutcome(event.part.text)) return true;
      }
      if (event.type === 'assistant') {
        const parts = Array.isArray(event.message?.content) ? event.message.content : [];
        const assistantText = parts
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('');
        if (hasExplicitOutcome(assistantText)) return true;
      }
      if (
        event.type === 'item.completed' &&
        event.item?.type === 'agent_message' &&
        typeof event.item.text === 'string'
      ) {
        if (hasExplicitOutcome(event.item.text)) return true;
      }
      if (event.event === 'step_update' && typeof event.step_update?.text_delta === 'string') {
        runningStreamText += event.step_update.text_delta;
      }
      continue;
    }

    // Non-JSON provider lifecycle log lines only
    if (provider === 'opencode' && /message="(disposing instance|exiting loop)"/.test(line)) {
      return true;
    }
    if (provider === 'codex' && /hook: Stop Completed/.test(line)) {
      return true;
    }
  }

  if (runningStreamText.trim() && hasExplicitOutcome(runningStreamText)) {
    return true;
  }

  return false;
}

export function extractOutputBody(logFile, offsetArg) {
  if (!fs.existsSync(logFile)) return '';
  const buffer = fs.readFileSync(logFile);
  if (offsetArg !== undefined && offsetArg !== '' && Number.isSafeInteger(Number(offsetArg)) && Number(offsetArg) >= 0) {
    return buffer.subarray(Number(offsetArg)).toString('utf8');
  }
  const text = buffer.toString('utf8');
  const pid = logFile.match(/-(\d+)\.log$/)?.[1];
  if (pid) {
    const marker = `agent-output-start: ${pid}\n`;
    const markerIndex = text.indexOf(marker);
    if (markerIndex >= 0) {
      return buffer.subarray(Buffer.byteLength(text.slice(0, markerIndex + marker.length))).toString('utf8');
    }
  }
  const sepIndex = text.indexOf('\n---\n');
  if (sepIndex >= 0) {
    return text.slice(sepIndex + '\n---\n'.length);
  }
  return text;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  const [logFile, provider = '', offsetArg] = process.argv.slice(2);
  if (!logFile) process.exit(2);
  try {
    const body = extractOutputBody(logFile, offsetArg);
    process.exit(hasCompletedRun(body, provider) ? 0 : 1);
  } catch {
    process.exit(1);
  }
}
