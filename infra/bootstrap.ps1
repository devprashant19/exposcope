# PowerShell equivalent for infra/bootstrap.sh
# Runs bootstrap via Python/REST and loads infra/flagsmith.env into the current PowerShell session.
$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$bashExe = "C:\Program Files\Git\bin\bash.exe"
if (-not (Test-Path $bashExe)) { $bashExe = "bash" }

& $bashExe -lc "cd '$($scriptDir.Replace('\','/'))' && ./bootstrap.sh"
if ($LASTEXITCODE -ne 0) { throw "bootstrap.sh failed" }

$envFile = Join-Path $scriptDir "flagsmith.env"
Get-Content $envFile | ForEach-Object {
  if ($_ -match '^export\s+([A-Za-z0-9_]+)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
  }
}
Write-Host "Loaded infra/flagsmith.env into current PowerShell session."
