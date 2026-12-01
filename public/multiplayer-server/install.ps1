$ErrorActionPreference = "Stop"
$site = [string]$env:FRONTEIRA_SITE
if (-not $site) { throw "Defina FRONTEIRA_SITE com o endereço do jogo." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js não foi encontrado." }
$site = $site.TrimEnd('/')
$installDir = Join-Path $env:LOCALAPPDATA "FronteiraServer"
$serverDir = Join-Path $installDir "server"
New-Item -ItemType Directory -Force $serverDir | Out-Null
foreach ($file in @("main.mjs","protocol.mjs","storage.mjs","websocket.mjs","relay.mjs","host.ps1")) {
  Invoke-WebRequest "$site/multiplayer-server/$file" -OutFile (Join-Path $serverDir $file)
}
$env:FRONTEIRA_GAME_URL = $site
& (Join-Path $serverDir "host.ps1")
