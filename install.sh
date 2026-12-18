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

TMP=""
cleanup() { [ -n "$TMP" ] && rm -rf "$TMP" || true; }
trap cleanup EXIT

is_empty_dir() { [ -d "$1" ] && [ -z "$(ls -A "$1" 2>/dev/null)" ]; }
is_dastra_dir() { [ -f "$1/skills/astra/scripts/dastra.mjs" ]; }

if [ -e "$DIR" ] && [ ! -d "$DIR" ]; then
  fail "$DIR already exists and is not a folder. Set DASTRA_DIR to another path."
fi
if [ -d "$DIR" ] && ! is_empty_dir "$DIR" && ! is_dastra_dir "$DIR"; then
  fail "$DIR already exists and does not look like a dastra install. Set DASTRA_DIR to another path."
fi

if [ -d "$DIR/.git" ]; then
  command -v git >/dev/null 2>&1 || fail "$DIR is a git checkout, and git is not installed. Install git or set DASTRA_DIR to another path."
  remote=$(git -C "$DIR" remote get-url origin 2>/dev/null || true)
  case "$remote" in
    "$REPO"|"$REPO.git"|*Junhan2/dastra|*Junhan2/dastra.git) ;;
    *) fail "$DIR points to a different git remote ($remote). Set DASTRA_DIR to another path." ;;
  esac
  say "updating $DIR"
  git -C "$DIR" pull --ff-only --quiet || say "could not update $DIR; keeping the copy that is there"
elif command -v git >/dev/null 2>&1; then
  say "downloading to $DIR"
  if [ -e "$DIR" ]; then
    TMP=$(mktemp -d)
    git clone --quiet --depth 1 "$REPO" "$TMP/dastra"
    rm -rf "$DIR"
    mv "$TMP/dastra" "$DIR"
  else
    git clone --quiet --depth 1 "$REPO" "$DIR"
  fi
else
  say "downloading to $DIR (no git found, using the archive)"
  TMP=$(mktemp -d)
  curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" | tar -xz -C "$TMP"
  rm -rf "$DIR"
  mv "$TMP"/dastra-main "$DIR"
fi

SCRIPT="$DIR/skills/astra/scripts/dastra.mjs"

if command -v claude >/dev/null 2>&1; then
  say "installing the Claude Code plugin"
  claude plugin marketplace add Junhan2/dastra >/dev/null 2>&1 || claude plugin marketplace update dastra >/dev/null 2>&1 || true
  if claude plugin install dastra@dastra >/dev/null 2>&1 || claude plugin update dastra@dastra >/dev/null 2>&1; then
    say "Claude Code plugin installed"
  else
    say "could not install the Claude Code plugin; inside Claude Code type: /plugin marketplace add Junhan2/dastra then /plugin install dastra@dastra"
  fi
fi

node "$SCRIPT" link
echo
node "$SCRIPT" doctor || true
echo
say "next step: node \"$SCRIPT\" setup"
say "or tell your coding agent: \"set up dastra\""
