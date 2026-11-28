#!/usr/bin/env bash
# Best-effort guard: ask before any Bash command that runs git push, including global
# options before the subcommand (git -C <path> push) and commands chained after && or ;.
# Commits go through: they stay local and can be undone, and only a push reaches the remote.
# The reason names the branch of the session's folder, from the hook input's cwd.
input=$(cat)

ask() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"%s"}}\n' "$1"
  exit 0
}

if ! command -v jq >/dev/null 2>&1; then
  ask "jq is not installed, so the git push guard cannot inspect this call. Install jq; approve only if this does not run git push."
fi

# Join backslash-continued lines so options split across lines still match.
command=$(jq -r '.tool_input.command // "" | gsub("\\\\\n"; " ")' <<<"$input")

word='([^[:space:];&|()"'"'"']|"[^"]*"|'"'"'[^'"'"']*'"'"')+'
option="(-C|-c|--git-dir|--work-tree|--namespace)[[:space:]]+${word}|-${word}"
pattern="(^|[[:space:];&|(\`/\"'])git([[:space:]]+(${option}))*[[:space:]]+push([[:space:];&|)\`\"']|$)"

if grep -qE "$pattern" <<<"$command"; then
  cwd=$(jq -r '.cwd // empty' <<<"$input")
  branch=$(git -C "${cwd:-.}" branch --show-current 2>/dev/null)
  ask "This runs git push, and this session's folder is on branch ${branch:-(none)}. Approve only if the advisor is pushing main after the user's spot check passed: workers never push."
fi
exit 0
