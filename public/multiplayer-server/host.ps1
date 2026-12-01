$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
Clear-Host
function Write-Relay([string]$Level, [string]$Message) { Write-Host ("[{0}] [Relay thread/{1}]: {2}" -f (Get-Date -Format "HH:mm:ss"), $Level, $Message) }
Write-Relay "INFO" "Starting Fronteira server launcher"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js não foi encontrado." }
if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { throw "curl não foi encontrado." }
$major = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($major -lt 22) { throw "Atualize o Node.js para a versão 22 ou mais recente." }
$config = if (Test-Path "server-config.json") { Get-Content "server-config.json" -Raw | ConvertFrom-Json } else { $null }
$gameUrl = if ($env:FRONTEIRA_GAME_URL) { $env:FRONTEIRA_GAME_URL.TrimEnd('/') } elseif ($config -and $config.publicGameUrl -and $config.publicGameUrl -notmatch "seu-jogo\.netlify\.app") { ([string]$config.publicGameUrl).TrimEnd('/') } else { (Read-Host "Cole a URL do seu jogo no Netlify").TrimEnd('/') }
if (([uri]$gameUrl).Scheme -ne "https") { throw "A URL precisa começar com https://" }
Write-Relay "INFO" "Reserving a room on the stable relay"
$room = Invoke-RestMethod -Method Post -Uri ($gameUrl + "/api/rooms") -ContentType "application/json" -Body "{}"
if (-not $room.code -or ([string]$room.code).Length -ne 6 -or -not $room.lease -or -not $room.host) { throw "O relay retornou uma sala inválida." }
$env:FRONTEIRA_GAME_URL = $gameUrl
$env:FRONTEIRA_RELAY_HOST_URL = [string]$room.host
$env:FRONTEIRA_ROOM_CODE = [string]$room.code
New-Item -ItemType Directory -Force "server-data/logs" | Out-Null
Write-Relay "INFO" "Starting the authoritative world server"
$server = Start-Process node -ArgumentList "server/main.mjs" -PassThru -NoNewWindow
try {
  for ($i=0; $i -lt 30 -and -not (Test-Path "server-config.json"); $i++) { Start-Sleep -Seconds 1 }
  if (Test-Path "server-config.json") { $savedConfig=Get-Content "server-config.json" -Raw|ConvertFrom-Json;$savedConfig.publicGameUrl=$gameUrl;$savedConfig|ConvertTo-Json -Depth 8|Set-Content "server-config.json" -Encoding UTF8 }
  $ready = $false
  for ($i=0; $i -lt 30; $i++) { try { $status=Invoke-RestMethod ($gameUrl+"/api/rooms?code="+$room.code); if($status.server){$ready=$true;break} } catch {} Start-Sleep -Seconds 1 }
  if (-not $ready) { throw "O servidor não conseguiu entrar no relay. Veja server-data/logs/latest.log" }
  Write-Relay "INFO" "Stable WebSocket relay is ready"
  Write-Relay "INFO" ("Room code: " + $room.code)
  Write-Host "`nCompartilhe somente estas 6 letras: $($room.code)`nDeixe o terminal aberto. Ctrl+C encerra a sala.`n"
  Wait-Process -Id $server.Id
} finally {
  try { Invoke-RestMethod -Method Delete -Uri ($gameUrl+"/api/rooms") -ContentType "application/json" -Body (@{code=$room.code;lease=$room.lease}|ConvertTo-Json -Compress) | Out-Null } catch {}
  Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
}
