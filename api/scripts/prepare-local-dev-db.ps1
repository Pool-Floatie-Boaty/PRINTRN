# Clone local mainnet staking DB snapshot into printrn-dev.sqlite for isolated dev
# (npm run dev with api/.env.local). Does not touch the server.
$ErrorActionPreference = "Stop"
$ApiRoot = Split-Path $PSScriptRoot -Parent
$Data = Join-Path $ApiRoot "data"
New-Item -ItemType Directory -Force -Path $Data | Out-Null
$main = Join-Path $Data "printrn-mainnet.sqlite"
$dev = Join-Path $Data "printrn-dev.sqlite"
if (-not (Test-Path -LiteralPath $main)) {
  Write-Host '[prepare-local-dev-db] No file at:'
  Write-Host "  $main"
  Write-Host 'Copy server sqlite here as printrn-mainnet.sqlite, or run local backfill first.'
  exit 0
}
Copy-Item -LiteralPath $main -Destination $dev -Force
Write-Host '[prepare-local-dev-db] OK — snapshot at:'
Write-Host "  $dev"
Write-Host 'api/.env.local: DB_PATH=./data/printrn-dev.sqlite ; STAKING_INDEXER_ENABLED=false'
