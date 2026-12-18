# dastra installer for Windows PowerShell.
#   irm https://raw.githubusercontent.com/Junhan2/dastra/main/install.ps1 | iex
# Same steps as install.sh: put dastra in ~\.dastra, install the Claude Code plugin when `claude` is here,
# link the skill for other agents, run the doctor. Nothing in ChatGPT changes until `setup`, which asks first.
$ErrorActionPreference = "Stop"
$Repo = "https://github.com/Junhan2/dastra"
$Dir = if ($env:DASTRA_DIR) { $env:DASTRA_DIR } else { Join-Path $HOME ".dastra" }

function Say($m) { Write-Host "dastra: $m" }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Say "Node.js is not installed. Install the LTS version from https://nodejs.org/ and run this again."; return }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 18) { Say "Node.js is too old. Install the LTS version from https://nodejs.org/ and run this again."; return }
if ($major -lt 22) { Say "This Node.js works with Ego Lite only. For Chrome mode, install Node.js 22 or newer from https://nodejs.org/." }

if ((Test-Path (Join-Path $Dir ".git")) -and (Get-Command git -ErrorAction SilentlyContinue)) {
  Say "updating $Dir"; git -C $Dir pull --ff-only --quiet
} elseif (Get-Command git -ErrorAction SilentlyContinue) {
  Say "downloading to $Dir"; git clone --quiet --depth 1 $Repo $Dir
} else {
  Say "downloading to $Dir (no git found, using the zip)"
  $zip = Join-Path $env:TEMP "dastra.zip"
  Invoke-WebRequest "$Repo/archive/refs/heads/main.zip" -OutFile $zip
  $tmp = Join-Path $env:TEMP "dastra-unzip"
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive $zip $tmp
  if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force }
  Move-Item (Join-Path $tmp "dastra-main") $Dir
}

$Script = Join-Path $Dir "skills\astra\scripts\dastra.mjs"
if (Get-Command claude -ErrorAction SilentlyContinue) {
  Say "installing the Claude Code plugin"
  claude plugin marketplace add Junhan2/dastra *> $null
  claude plugin install dastra@dastra *> $null
}
node $Script link
node $Script doctor
Say "next step: node `"$Script`" setup"
Say "or tell your coding agent: `"set up dastra`""
