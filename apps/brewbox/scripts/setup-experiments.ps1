# PowerShell wrapper for apps/brewbox/scripts/setup-experiments.sh
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$bashExe = "C:\Program Files\Git\bin\bash.exe"
if (-not (Test-Path $bashExe)) { $bashExe = "bash" }
& $bashExe -lc "cd '$($scriptDir.Replace('\','/'))' && ./setup-experiments.sh"
if ($LASTEXITCODE -ne 0) { throw "setup-experiments.sh failed" }
