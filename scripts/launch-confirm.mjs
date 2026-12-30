// The per-harness owner opt-out from agent-relay's launch confirmation, as stored
// in each harness's MCP config. Shared by the installer CLI and the setup TUI.
// Hermes is deliberately absent: the installer never turns confirmation off there.
import fs from 'node:fs';
import path from 'node:path';

export const SKIP_LAUNCH_CONFIRM = 'AGENT_RELAY_SKIP_LAUNCH_CONFIRM';
export const SKIP_HARNESSES = ['claude', 'codex', 'opencode', 'agy'];

// Codex config is TOML and we ship no parser, so split it into lines and record
// which ones start outside any multi-line string, array, or inline table. Only
// those can be table headers or new keys.
function tomlLines(content) {
  let quote = null, depth = 0;
  return content.split(/\r?\n/).map(text => {
    const top = !quote && depth === 0;
    let code = '';
    for (let i = 0; i < text.length; i++) {
      if (quote) {
        if (quote === '"""' && text[i] === '\\') i++;
        else if (text.startsWith(quote, i)) { i += 2; quote = null; }
      } else if (text[i] === '#') break;
      else if (text.startsWith('"""', i) || text.startsWith("'''", i)) { quote = text.slice(i, i + 3); i += 2; }
      else if (text[i] === '"' || text[i] === "'") {
        const mark = text[i];
        const start = i;
        for (i++; i < text.length && text[i] !== mark; i++) if (mark === '"' && text[i] === '\\') i++;
        code += text.slice(start, i + 1);
        continue;
      } else {
        if (text[i] === '[' || text[i] === '{') depth++;
        else if (text[i] === ']' || text[i] === '}') depth--;
        code += text[i];
        continue;
      }
    }
    return { text, top, code: top ? code.trim() : '', closed: !quote && depth === 0 };
  });
}

const RELAY_HEADER = /^\[\s*mcp_servers\s*\.\s*(["']?)(agent[_-]relay)\1\s*(\.[^\]]*)?\]$/;

// Every table, as [start, end) line ranges; relay tables carry name and sub-path.
function tomlTables(lines) {
  const starts = lines.flatMap((line, i) => (line.code.startsWith('[') ? [i] : []));
  return starts.map((start, n) => {
    const match = lines[start].code.match(RELAY_HEADER);
    return { start, end: starts[n + 1] ?? lines.length, name: match?.[2], sub: (match?.[3] || '').replace(/[.\s"']/g, '') };
  });
}

const KEY = `(?:["']?${SKIP_LAUNCH_CONFIRM}["']?)`;
const STRING = `(?:"(?:[^"\\\\]|\\\\.)*"|'[^']*')`;
const SCALAR = `(?:${STRING}|[^\\s,{}\\[\\]"'#]+)`;
const COMMENT = '(\\s*(?:#.*)?)';

const unsafe = reason => new Error(reason);

// Index of the last line in (start, end) that is not blank or a comment, so new
// keys go before any comment block that introduces the next table.
function lastContent(lines, start, end) {
  let last = start;
  for (let i = start + 1; i < end; i++) if (lines[i].code || !lines[i].top) last = i;
  return last;
}

// Set (on) or remove the variable for one [mcp_servers.<name>] server, or throw
// if the existing env cannot be edited without risking the file.
function editServer(lines, name, on) {
  const tables = tomlTables(lines).filter(table => table.name === name);
  const main = tables.find(table => !table.sub);
  const envTable = tables.find(table => table.sub === 'env');
  const body = [];
  for (let i = main.start + 1; i < main.end; i++) if (lines[i].code) body.push(i);
  const inline = body.filter(i => /^["']?env["']?\s*=/.test(lines[i].code));
  const dotted = body.filter(i => /^["']?env["']?\s*\./.test(lines[i].code));
  if ([envTable, inline.length, dotted.length].filter(Boolean).length > 1) throw unsafe('env is defined more than once');
  const present = [main, envTable].filter(Boolean)
    .some(table => lines.slice(table.start, table.end).some(line => line.text.includes(SKIP_LAUNCH_CONFIRM)));
  if (!on && !present) return;

  const newLine = text => ({ text, top: true, code: text, closed: true });
  // `key = "value"` lines, in an env table (prefix '') or as `env.key` (prefix 'env.').
  const editKeyLines = (indexes, prefix, insertAfter) => {
    const assignment = new RegExp(`^(\\s*${prefix.replace('.', '\\s*\\.\\s*')}${KEY}\\s*=\\s*)(${SCALAR})${COMMENT}$`);
    const found = indexes.find(i => new RegExp(`^\\s*${prefix.replace('.', '\\s*\\.\\s*')}${KEY}\\s*=`).test(lines[i].text));
    if (found === undefined) {
      if (on) lines.splice(insertAfter + 1, 0, newLine(`${prefix}${SKIP_LAUNCH_CONFIRM} = "1"`));
      return;
    }
    const match = lines[found].closed && lines[found].text.match(assignment);
    if (!match) throw unsafe(`${SKIP_LAUNCH_CONFIRM} has a value this installer cannot rewrite`);
    if (!on) lines.splice(found, 1);
    else if (!/^(["'])1\1$/.test(match[2])) lines[found] = newLine(`${match[1]}"1"${match[3]}`);
  };

  if (envTable) {
    const indexes = [];
    for (let i = envTable.start + 1; i < envTable.end; i++) if (lines[i].code) indexes.push(i);
    editKeyLines(indexes, '', lastContent(lines, envTable.start, envTable.end));
    // Drop a header that removal left with no keys and no comment of its own,
    // with the blank line above it. Later comments introduce the next table.
    const after = tomlTables(lines).find(table => table.name === name && table.sub === 'env');
    const own = lines[after.start + 1]?.text.trim();
    const empty = lines.slice(after.start + 1, after.end).every(line => !line.code);
    if (!on && empty && !own && !lines[after.start].text.includes('#')) {
      const from = after.start > 0 && !lines[after.start - 1].text.trim() ? after.start - 1 : after.start;
      lines.splice(from, after.start + 1 - from);
    }
  } else if (inline.length) {
    const line = lines[inline[0]];
    const match = line.closed && line.text.match(new RegExp(`^(\\s*["']?env["']?\\s*=\\s*)\\{(.*)\\}${COMMENT}$`));
    if (!match) throw unsafe('env is not a single-line inline table');
    const pair = new RegExp(`\\s*((?:[A-Za-z0-9_-]+|${STRING}))\\s*=\\s*(${SCALAR})\\s*(,|$)`, 'y');
    const pairs = [];
    const inner = match[2].trim();
    while (pair.lastIndex < inner.length) {
      const found = pair.exec(inner);
      if (!found) throw unsafe('env is an inline table this installer cannot parse');
      pairs.push({ key: found[1].replace(/^["']|["']$/g, ''), text: `${found[1]} = ${found[2]}` });
    }
    const index = pairs.findIndex(p => p.key === SKIP_LAUNCH_CONFIRM);
    const assignment = `${SKIP_LAUNCH_CONFIRM} = "1"`;
    if (on && /=\s*(["'])1\1$/.test(pairs[index]?.text)) return;
    if (on) pairs.splice(index < 0 ? pairs.length : index, 1, { text: assignment });
    else if (index >= 0) pairs.splice(index, 1);
    else return;
    if (pairs.length) lines[inline[0]] = newLine(`${match[1]}{ ${pairs.map(p => p.text).join(', ')} }${match[3]}`);
    else lines.splice(inline[0], 1);
  } else if (dotted.length) {
    editKeyLines(dotted, 'env.', dotted.at(-1));
  } else if (on) {
    const at = lastContent(lines, main.start, main.end) + 1;
    const table = ['', `[mcp_servers.${name}.env]`, `${SKIP_LAUNCH_CONFIRM} = "1"`];
    // Keep a blank line before whatever followed the section.
    if (at < lines.length && lines[at].text.trim()) table.push('');
    lines.splice(at, 0, ...table.map(newLine));
  }
}

export function hasCodexRelayServer(content) {
  return tomlTables(tomlLines(content)).some(table => table.name && !table.sub);
}

// True when the server is defined in a form without its own [table] header, so
// appending one would create a duplicate definition.
export function hasUneditableCodexRelayServer(content) {
  if (hasCodexRelayServer(content)) return false;
  let table = '';
  return tomlLines(content).some(line => {
    if (line.code.startsWith('[')) table = line.code.replace(/\s/g, '');
    const match = line.code.match(/^(mcp_servers\s*\.\s*)?["']?agent[_-]relay["']?\s*[.=]/);
    return Boolean(match) && (match[1] ? table === '' : table === '[mcp_servers]');
  });
}

// Return content with the variable set or removed; unchanged content is returned as is.
export function setCodexSkipLaunchConfirm(content, on) {
  const lines = tomlLines(content);
  const names = [...new Set(tomlTables(lines).filter(t => t.name && !t.sub).map(t => t.name))];
  for (const name of names) editServer(lines, name, on);
  return lines.map(line => line.text).join(content.includes('\r\n') ? '\r\n' : '\n');
}

// Remove the relay server's table and all of its sub-tables.
export function removeCodexRelayServer(content) {
  const lines = tomlLines(content);
  const drop = new Set();
  for (const table of tomlTables(lines)) {
    if (!table.name) continue;
    // Comments and blank lines before the next table belong to that table.
    const last = table.end === lines.length ? table.end - 1 : lastContent(lines, table.start, table.end);
    for (let i = table.start; i <= last; i++) drop.add(i);
  }
  if (!drop.size) return null;
  const updated = lines.filter((_, i) => !drop.has(i)).map(line => line.text)
    .join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd();
  return updated ? `${updated}\n` : '';
}

function codexSkips(content) {
  const lines = tomlLines(content);
  const value = new RegExp(`(?:^\\s*(?:env\\s*\\.\\s*)?|[{,]\\s*)${KEY}\\s*=\\s*(["'])1\\1`);
  return tomlTables(lines).some(table => (table.name && (!table.sub || table.sub === 'env')) &&
    lines.slice(table.start + 1, table.end).some(line => line.code && value.test(line.code)));
}

function relayEnv(file, rootKey, envKey) {
  try {
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'))[rootKey]['agent-relay'];
    return entry ? entry[envKey] || {} : undefined;
  } catch {
    return undefined;
  }
}

// Harnesses whose agent-relay MCP entry currently has confirmation turned off.
export function readLaunchConfirmSkips(home) {
  const agy = relayEnv(path.join(home, '.gemini', 'config', 'mcp_config.json'), 'mcpServers', 'env')
    ?? relayEnv(path.join(home, '.gemini', 'antigravity-cli', 'mcp_config.json'), 'mcpServers', 'env');
  let codex = false;
  try { codex = codexSkips(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8')); } catch {}
  const on = {
    claude: relayEnv(path.join(home, '.claude.json'), 'mcpServers', 'env')?.[SKIP_LAUNCH_CONFIRM] === '1',
    codex,
    opencode: relayEnv(path.join(home, '.config', 'opencode', 'opencode.json'), 'mcp', 'environment')?.[SKIP_LAUNCH_CONFIRM] === '1',
    agy: agy?.[SKIP_LAUNCH_CONFIRM] === '1',
  };
  return new Set(SKIP_HARNESSES.filter(harness => on[harness]));
}
