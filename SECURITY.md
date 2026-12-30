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
   - Over MCP, agent-relay asks the user before each reduced-permission launch. The owner can turn this off per harness (`AGENT_RELAY_SKIP_LAUNCH_CONFIRM=1`, set by `relay install --skip-launch-confirm`; off by default). The tradeoff: a prompt injection or a mistaken agent in that harness can then launch delegates with their permission prompts disabled, without anyone being asked. It does not by itself allow unrestricted Codex, which still needs `AGENT_RELAY_ALLOW_UNSANDBOXED_CODEX=1`; with both set, unrestricted runs are not prompted either.
2. **Secrets & Logs**:
   - Run logs are saved locally under `~/agent-relay/logs/` (or the directory specified by `AGENT_RELAY_LOG_DIR`).
   - These logs may contain prompts, tool outputs, and repository snippets generated during agent execution. They are created with default user file permissions.
   - Automatic claude-mem ingestion is off unless `AGENT_RELAY_CLAUDE_MEM=1`. When enabled, it can send prompts, workspace paths and names, tool inputs and results, and run outputs to `http://127.0.0.1:37777`. `CLAUDE_MEM_WORKER_URL` changes the destination, which may be remote.
3. **Local Dashboard**:
   - The optional monitoring dashboard and sample Compose port bind to `127.0.0.1` by default.
   - Loopback binding is not access control: every dashboard start generates a fresh 256-bit random per-start token (printed at startup and written with `0600` permissions to `data/dashboard.token`, or configured via `AGENT_RELAY_DASHBOARD_TOKEN`). All private API reads, streams, and actions require either `Authorization: Bearer <token>` or an `HttpOnly; SameSite=Strict` session cookie issued by `POST /api/auth/login`. Only static UI assets, `/api/health`, and `/api/auth/*` are accessible without a session.
   - The server validates `Host` and `Origin` headers (blocking DNS rebinding and cross-origin requests) and does not emit wildcard CORS headers.
   - Before signaling any process (run cancellation or dangling cleanup), the dashboard verifies process ownership (wrapper identity/cgroup, UID when non-root, and start time to prevent PID reuse).
   - To deliberately bind elsewhere, set `HOST` for the standalone dashboard (and `AGENT_RELAY_DASHBOARD_ALLOWED_HOSTS` for custom hostnames) or change the host IP in the Compose port mapping (for example, to your Tailscale IP). Do not expose its port directly to untrusted public networks without TLS and an authenticated reverse proxy.
