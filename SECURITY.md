# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability within `agent-relay`, please report it directly by email to Akash Pandey at `pandeyak12@outlook.com` instead of opening a public issue.

Please include:
- A description of the issue and potential impact
- Reproduction steps or a minimal test case
- Any suggested mitigations

We will review reports promptly and publish patches with proper credit.

## Security Considerations

1. **Subagent Execution & Sandboxing**:
   - `agent-relay` wrappers execute backing CLIs in non-interactive mode. By design, agents may create, edit, or delete files in the working directory from which they are launched.
   - Always run agents in trusted repositories or disposable git worktrees (`git worktree add ...`).
2. **Secrets & Logs**:
   - Run logs are saved locally under `~/agent-relay/logs/` (or the directory specified by `AGENT_RELAY_LOG_DIR`).
   - These logs may contain prompts, tool outputs, and repository snippets generated during agent execution. They are created with default user file permissions.
   - Automatic claude-mem ingestion is off unless `AGENT_RELAY_CLAUDE_MEM=1`. When enabled, it can send prompts, workspace paths and names, tool inputs and results, and run outputs to `http://127.0.0.1:37777`. `CLAUDE_MEM_WORKER_URL` changes the destination, which may be remote.
3. **Local Dashboard**:
   - The monitoring dashboard and sample Compose port bind to `127.0.0.1` by default. To deliberately bind elsewhere, set `HOST` for the standalone dashboard or change the host IP in the Compose port mapping (for example, to your Tailscale IP). Do not expose its port directly to untrusted public networks without an authenticated reverse proxy.
