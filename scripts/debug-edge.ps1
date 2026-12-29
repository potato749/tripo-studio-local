# Launch a dedicated debug Edge window for Tripo Studio.
# Edge/Chrome 136+ ignore --remote-debugging-port on the default profile, so this uses
# its own profile directory. Log in to studio.tripo3d.com inside the window once;
# the session is then captured by scripts/live-sync.mjs (or capture-session.mjs).
param(
  [int]$Port = 9333,
  [string]$ProfileDir = "",
  [string]$Url = "https://studio.tripo3d.com/"
)

if (-not $ProfileDir) {
  $dataDir = if ($env:TRIPO_DATA_DIR) { $env:TRIPO_DATA_DIR } else { Join-Path $HOME ".tripo-workflow" }
  $ProfileDir = Join-Path $dataDir "edge-profile"
}

$candidates = @(
  (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
  (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"),
  (Join-Path $env:LOCALAPPDATA "Microsoft\Edge\Application\msedge.exe")
)
$edge = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $edge) {
  $cmd = Get-Command msedge.exe -ErrorAction SilentlyContinue
  if ($cmd) { $edge = $cmd.Source }
}
if (-not $edge) {
  Write-Error "Microsoft Edge not found. Install Edge or start Chrome/Edge manually with --remote-debugging-port=$Port --user-data-dir=<dedicated profile>."
  exit 1
}

New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
Start-Process -FilePath $edge -ArgumentList "--remote-debugging-port=$Port", "--user-data-dir=$ProfileDir", $Url
Write-Host "Debug Edge started on port $Port (profile: $ProfileDir)."
Write-Host "Log in to studio.tripo3d.com in that window, then run: node scripts/live-sync.mjs --watch"
