# Can Codex's sandbox start on this machine? Sourced by codex-agent and
# agent-doctor. On Ubuntu 24.04+ AppArmor can stop bubblewrap, after which every
# shell command in a read-only or workspace-write run is denied.

# codex_sandbox_check CODEX_BIN: sets
#   sandbox_state   ok | unavailable (recognised start error) | unknown | skipped
#   sandbox_reason  first error line, or why nothing was checked
#   sandbox_hint    how to fix it (unavailable only)
codex_sandbox_check() {
  sandbox_state=skipped
  sandbox_reason=''
  sandbox_hint=''
  if [ "${AGENT_RELAY_OS:-$(uname -s)}" != Linux ]; then
    sandbox_reason='not Linux'
    return 0
  fi
  if [ ! -x "$1" ] || [ "${1##*/}" = missing-provider ]; then
    sandbox_reason='codex CLI not found'
    return 0
  fi
  sandbox_state=unknown
  # Never probe without a bound: a hanging CLI would stall every run.
  _csc_timeout="$(command -v timeout || command -v gtimeout || true)"
  if [ -z "$_csc_timeout" ]; then
    sandbox_reason='no timeout command'
    return 0
  fi
  _csc_status=0
  _csc_output="$("$_csc_timeout" -k 2 "${AGENT_RELAY_SANDBOX_CHECK_TIMEOUT:-10}" "$1" sandbox -- true </dev/null 2>&1)" || _csc_status=$?
  if [ "$_csc_status" -eq 0 ]; then
    sandbox_state=ok
    return 0
  fi
  sandbox_reason="$(printf '%s\n' "$_csc_output" \
    | grep -E '^bwrap: .*(Operation not permitted|Permission denied|No permissions to create (a )?new namespace)' \
    | head -n 1 | tr -d '\r' | cut -c1-200)"
  if [ -z "$sandbox_reason" ]; then
    sandbox_reason="'codex sandbox' exited $_csc_status without a recognised sandbox error"
    return 0
  fi
  sandbox_state=unavailable
  sandbox_hint='See https://developers.openai.com/codex/concepts/sandboxing'
  if [ "$(cat "${AGENT_RELAY_USERNS_SYSCTL:-/proc/sys/kernel/apparmor_restrict_unprivileged_userns}" 2>/dev/null)" = 1 ]; then
    sandbox_hint="sudo apt install apparmor-profiles && sudo cp /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ && sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict - $sandbox_hint"
  fi
}
