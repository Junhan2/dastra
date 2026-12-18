# dastra installer for Windows PowerShell.
#   irm https://raw.githubusercontent.com/Junhan2/dastra/main/install.ps1 | iex
# Same steps as install.sh: put dastra in ~\.dastra, install the Claude Code plugin when `claude` is here,
# link the skill for other agents, run the doctor. Nothing in ChatGPT changes until `setup`, which asks first.
$ErrorActionPreference = "Stop"
$Repo = "https://github.com/Junhan2/dastra"
$Dir = if ($env:DASTRA_DIR) { $env:DASTRA_DIR } else { Join-Path $HOME ".dastra" }

function Say($m) { Write-Host "dastra: $m" }
function Run-Soft {
  param([scriptblock]$Block)
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $Block *> $null
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  } finally {
    $ErrorActionPreference = $prev
  }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Say "Node.js is not installed. Install the LTS version from https://nodejs.org/ and run this again."; return }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 18) { Say "Node.js is too old. Install the LTS version from https://nodejs.org/ and run this again."; return }
if ($major -lt 22) { Say "This Node.js works with Ego Lite only. For Chrome mode, install Node.js 22 or newer from https://nodejs.org/." }

$hasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
$exists = Test-Path $Dir
if ($exists -and -not (Test-Path $Dir -PathType Container)) {
  Say "$Dir already exists and is not a folder. Set DASTRA_DIR to another path."
  return
}
$isEmpty = $exists -and (@(Get-ChildItem -Force $Dir).Count -eq 0)
$isDastra = Test-Path (Join-Path $Dir "skills\astra\scripts\dastra.mjs")
if ($exists -and -not $isEmpty -and -not $isDastra) {
  Say "$Dir already exists and does not look like a dastra install. Set DASTRA_DIR to another path."
  return
}

if (Test-Path (Join-Path $Dir ".git")) {
  if (-not $hasGit) {
    Say "$Dir is a git checkout, and git is not installed. Install git or set DASTRA_DIR to another path."
    return
  }
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $remote = (git -C $Dir remote get-url origin 2>$null)
  } finally {
    $ErrorActionPreference = $prev
  }
  if ($remote -ne $Repo -and $remote -ne "$Repo.git" -and $remote -notmatch "Junhan2/dastra(\.git)?$") {
    Say "$Dir points to a different git remote ($remote). Set DASTRA_DIR to another path."
    return
  }
  Say "updating $Dir"
  if (-not (Run-Soft { git -C $Dir pull --ff-only --quiet })) {
    Say "could not update $Dir; keeping the copy that is there"
  }
} elseif ($hasGit) {
  Say "downloading to $Dir"
  if ($exists) {
    $tmp = Join-Path $env:TEMP ("dastra-clone-" + [guid]::NewGuid().ToString("N"))
    try {
      git clone --quiet --depth 1 $Repo $tmp
      if ($LASTEXITCODE -ne 0) { Say "git clone failed"; return }
      Remove-Item $Dir -Recurse -Force
      Move-Item $tmp $Dir
    } finally {
      if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
  } else {
    git clone --quiet --depth 1 $Repo $Dir
    if ($LASTEXITCODE -ne 0) { Say "git clone failed"; return }
  }
} else {
  Say "downloading to $Dir (no git found, using the zip)"
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $zip = Join-Path $env:TEMP ("dastra-" + [guid]::NewGuid().ToString("N") + ".zip")
  $tmp = Join-Path $env:TEMP ("dastra-unzip-" + [guid]::NewGuid().ToString("N"))
  try {
    Invoke-WebRequest "$Repo/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing
    Expand-Archive $zip $tmp -Force
    if ($exists) { Remove-Item $Dir -Recurse -Force }
    Move-Item (Join-Path $tmp "dastra-main") $Dir
  } finally {
    Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$Script = Join-Path $Dir "skills\astra\scripts\dastra.mjs"
if (Get-Command claude -ErrorAction SilentlyContinue) {
  Say "installing the Claude Code plugin"
  if (-not (Run-Soft { claude plugin marketplace add Junhan2/dastra })) {
    [void](Run-Soft { claude plugin marketplace update dastra })
  }
  if ((Run-Soft { claude plugin install dastra@dastra }) -or (Run-Soft { claude plugin update dastra@dastra })) {
    Say "Claude Code plugin installed"
  } else {
    Say "could not install the Claude Code plugin; inside Claude Code type: /plugin marketplace add Junhan2/dastra then /plugin install dastra@dastra"
  }
}

node $Script link
Write-Host ""
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
  node $Script doctor
} finally {
  $ErrorActionPreference = $prevPref
}
Write-Host ""
Say "next step: node `"$Script`" setup"
Say "or tell your coding agent: `"set up dastra`""
