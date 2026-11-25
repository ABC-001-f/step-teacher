# Step Teacher launcher.
#   .\start.ps1          -> builds the editor if needed, starts the backend, opens the app window
#   .\start.ps1 -Dev     -> backend + Vite dev server (hot reload) for development
#   .\start.ps1 -Rebuild -> force a fresh editor build
param([switch]$Dev, [switch]$Rebuild)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$python = Join-Path $root '.venv\Scripts\python.exe'
$studio = Join-Path $root 'studio'
$port = if ($env:STEP_TEACHER_PORT) { $env:STEP_TEACHER_PORT } else { '8765' }

if (-not (Test-Path $python)) {
    Write-Host 'Creating Python virtual environment...'
    python -m venv (Join-Path $root '.venv')
    & $python -m pip install -r (Join-Path $root 'backend\requirements.txt')
}
if (-not (Test-Path (Join-Path $studio 'node_modules'))) {
    Write-Host 'Installing studio packages (offline cache preferred)...'
    Push-Location $studio; npm install --prefer-offline --no-audit --no-fund; Pop-Location
}
if (-not $Dev -and ($Rebuild -or -not (Test-Path (Join-Path $studio 'dist\index.html')))) {
    Write-Host 'Building the editor...'
    Push-Location $studio; npm run build; Pop-Location
}

# Start the backend (skipped if one is already answering).
$healthUrl = "http://127.0.0.1:$port/api/health"
$running = $false
try { Invoke-RestMethod $healthUrl -TimeoutSec 2 | Out-Null; $running = $true } catch {}
if (-not $running) {
    Write-Host "Starting backend on port $port..."
    Start-Process -FilePath $python -ArgumentList '-m', 'app' -WorkingDirectory (Join-Path $root 'backend') -WindowStyle Minimized
    $deadline = (Get-Date).AddSeconds(40)
    while ((Get-Date) -lt $deadline) {
        try { Invoke-RestMethod $healthUrl -TimeoutSec 2 | Out-Null; $running = $true; break } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $running) { throw 'Backend did not start. Run: cd backend; ..\.venv\Scripts\python -m app   to see the error.' }
}

if ($Dev) {
    $url = 'http://localhost:5173'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm run dev' -WorkingDirectory $studio
    Start-Sleep -Seconds 3
} else {
    $url = "http://127.0.0.1:$port"
}

# Open as a standalone app window (Edge/Chrome app mode), else the default browser.
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) { Start-Process $edge "--app=$url --window-size=1600,950" }
elseif ($chrome) { Start-Process $chrome "--app=$url --window-size=1600,950" }
else { Start-Process $url }
Write-Host "Step Teacher is running at $url"
