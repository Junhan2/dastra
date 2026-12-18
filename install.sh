#!/bin/sh
# dastra installer for macOS (and Git Bash on Windows).
#   curl -fsSL https://raw.githubusercontent.com/Junhan2/dastra/main/install.sh | sh
# It puts dastra in ~/.dastra (DASTRA_DIR overrides), installs the Claude Code plugin when `claude` is here,
# makes the skill visible to Codex, Gemini CLI and other agents that read ~/.agents/skills, and runs the doctor.
# It changes nothing in ChatGPT: `setup` does that, and asks first.
set -eu

REPO="https://github.com/Junhan2/dastra"
DIR="${DASTRA_DIR:-$HOME/.dastra}"

say() { printf '%s\n' "dastra: $*"; }
fail() { printf '%s\n' "dastra: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install the LTS version from https://nodejs.org/ and run this again."
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 18 ] || fail "Node.js $(node --version) is too old. Install the LTS version from https://nodejs.org/ and run this again."
[ "$major" -ge 22 ] || say "Node.js $(node --version) works with Ego Lite only. For Chrome mode, install Node.js 22 or newer from https://nodejs.org/."

if [ -d "$DIR/.git" ] && command -v git >/dev/null 2>&1; then
  say "updating $DIR"
  git -C "$DIR" pull --ff-only --quiet || say "could not update $DIR; keeping the copy that is there"
elif command -v git >/dev/null 2>&1; then
  say "downloading to $DIR"
  git clone --quiet --depth 1 "$REPO" "$DIR"
else
  say "downloading to $DIR (no git found, using the zip)"
  tmp=$(mktemp -d)
  curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" | tar -xz -C "$tmp"
  rm -rf "$DIR"
  mv "$tmp"/dastra-main "$DIR"
  rm -rf "$tmp"
fi

SCRIPT="$DIR/skills/astra/scripts/dastra.mjs"

if command -v claude >/dev/null 2>&1; then
  say "installing the Claude Code plugin"
  claude plugin marketplace add Junhan2/dastra >/dev/null 2>&1 || true
  claude plugin install dastra@dastra >/dev/null 2>&1 && say "Claude Code plugin installed" || say "could not install the Claude Code plugin; inside Claude Code type: /plugin install dastra@dastra"
fi

node "$SCRIPT" link
echo
node "$SCRIPT" doctor || true
echo
say "next step: node \"$SCRIPT\" setup"
say "or tell your coding agent: \"set up dastra\""
