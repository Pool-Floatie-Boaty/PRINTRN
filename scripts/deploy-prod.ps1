param(
  [string]$HostAlias = "printrn",
  [string]$StaticRoot = "/var/www/printrn.online",
  [string]$ApiRoot = "/opt/printrn-api"
)

$ErrorActionPreference = "Stop"

function Run($Command) {
  Write-Host "`n> $Command" -ForegroundColor Cyan
  Invoke-Expression $Command
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $Command"
  }
}

Push-Location (Resolve-Path "$PSScriptRoot\..")
try {
  Run "npm --prefix api run build"
  Run "ssh $HostAlias `"test -w '$ApiRoot' && test -w '$StaticRoot'`""
  Run "scp -r .\api\dist ${HostAlias}:$ApiRoot/"
  Run "scp -r .\api\config ${HostAlias}:$ApiRoot/"
  Run "scp -r .\printrn-site\* ${HostAlias}:$StaticRoot/"
  Run "ssh $HostAlias `"chmod -R a+rX '$StaticRoot'`""

  $restart = 'pid=$(pgrep -f /opt/printrn-api/dist/index.js | head -n1); if [ -n "$pid" ]; then kill -TERM "$pid"; fi; sleep 4; systemctl is-active printrn-api'
  Run "ssh $HostAlias '$restart'"
  Run "curl.exe -fsS https://printrn.online/api/health"
} finally {
  Pop-Location
}
