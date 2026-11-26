# PowerShell wrapper for apps/brewbox/scripts/setup-cloud.sh (Flagsmith Cloud E1 setup).
# Reads infra/flagsmith.cloud.env; never prints secrets; exits 3 on a Cloud 402/403.
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$bashExe = "C:\Program Files\Git\bin\bash.exe"
if (-not (Test-Path $bashExe)) { $bashExe = "bash" }
& $bashExe -lc "cd '$($scriptDir.Replace('\','/'))' && ./setup-cloud.sh"
if ($LASTEXITCODE -ne 0) { throw "setup-cloud.sh failed (exit $LASTEXITCODE)" }
