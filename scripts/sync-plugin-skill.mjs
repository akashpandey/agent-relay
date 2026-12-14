// skills/agent-relay is canonical; the plugin skill directories are generated copies.
// Both copies are committed: Git-sourced plugin installs (Claude/Codex marketplaces from
// GitHub, the Hermes plugin catalog at a pinned commit) read the repository, not the npm
// tarball. tests/test-plugins.mjs fails on any drift; prepack re-syncs before publish.
import fs from 'node:fs';

const source = new URL('../skills/agent-relay/', import.meta.url);
const destinations = [
  new URL('../plugins/agent-relay/skills/agent-relay/', import.meta.url),
  new URL('../plugins/hermes/skills/agent-relay/', import.meta.url),
];
for (const destination of destinations) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.cpSync(source, destination, { recursive: true });
}
console.log('Plugin skills synchronized from skills/agent-relay');
