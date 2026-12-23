# Provider CLI lookup shared by the *-agent wrappers. Sourced before
# wrapper-lib.sh. MCP hosts often start agent-relay with a narrower PATH than
# the user's login shell (no nvm, npm-global or bun bin dir), so after PATH
# check the usual per-user install locations.

# find_provider_bin NAME [EXTRA_DIR...]: print the first executable NAME.
find_provider_bin() {
  _fpb_name="$1"
  shift
  _fpb_found="$(command -v "$_fpb_name" 2>/dev/null || true)"
  case "$_fpb_found" in
    /*) printf '%s\n' "$_fpb_found"; return 0 ;;
  esac
  for _fpb_dir in "$@" "$HOME/.local/bin" "${NVM_BIN:-}" "$HOME/.npm-global/bin" \
    "$HOME/.bun/bin" "$HOME/.volta/bin" /usr/local/bin /opt/homebrew/bin; do
    if [ -n "$_fpb_dir" ] && [ -x "$_fpb_dir/$_fpb_name" ]; then
      printf '%s\n' "$_fpb_dir/$_fpb_name"
      return 0
    fi
  done
  # Newest nvm Node first.
  for _fpb_dir in $(ls -d "$HOME"/.nvm/versions/node/v*/bin 2>/dev/null | sort -rV 2>/dev/null); do
    if [ -x "$_fpb_dir/$_fpb_name" ]; then
      printf '%s\n' "$_fpb_dir/$_fpb_name"
      return 0
    fi
  done
  return 1
}

# provider_bin NAME [EXTRA_DIR...]: like find_provider_bin, but when the CLI is
# missing print the missing-provider stub so the run fails with an explanation
# (systemd-run otherwise reports only "Failed to find executable NAME").
provider_bin() {
  find_provider_bin "$@" || printf '%s\n' "$repo_dir/scripts/missing-provider"
}
