#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
printf '\033[2J\033[H'
portal_log(){ printf '[%s] [Relay thread/%s]: %s\n' "$(date '+%H:%M:%S')" "$1" "$2"; }
portal_log INFO "Starting Fronteira server launcher"
if ! command -v node >/dev/null 2>&1; then echo "Node.js não foi encontrado. No Termux: pkg install nodejs"; exit 1; fi
if ! command -v curl >/dev/null 2>&1; then echo "curl não foi encontrado. No Termux: pkg install curl"; exit 1; fi
NODE_MAJOR=$(node -p "Number(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 22 ]; then echo "Atualize o Node.js para a versão 22 ou mais recente."; exit 1; fi

CONFIGURED_GAME_URL=""
if [ -f server-config.json ]; then CONFIGURED_GAME_URL=$(node -e "const c=require('./server-config.json');process.stdout.write(String(c.publicGameUrl||''))"); fi
GAME_URL=${FRONTEIRA_GAME_URL:-$CONFIGURED_GAME_URL}
case "$GAME_URL" in
  ""|*seu-jogo.netlify.app*) printf 'Cole a URL do seu jogo no Netlify: '; read -r GAME_URL ;;
esac
GAME_URL=${GAME_URL%/}
node -e "const u=new URL(process.argv[1]);if(u.protocol!=='https:')throw Error('A URL precisa começar com https://')" "$GAME_URL"

portal_log INFO "Reserving a room on the stable relay"
if ! ROOM_RESPONSE=$(curl -fsS -X POST -H 'content-type: application/json' --data '{}' "$GAME_URL/api/rooms"); then echo "Não foi possível criar a sala. Confira a configuração do relay no Netlify."; exit 1; fi
ROOM_CODE=$(printf '%s' "$ROOM_RESPONSE" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s).code||'')))")
ROOM_LEASE=$(printf '%s' "$ROOM_RESPONSE" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s).lease||'')))")
HOST_URL=$(printf '%s' "$ROOM_RESPONSE" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s).host||'')))")
if [ ${#ROOM_CODE} -ne 6 ] || [ -z "$ROOM_LEASE" ] || [ -z "$HOST_URL" ]; then echo "O relay retornou uma sala inválida."; exit 1; fi

mkdir -p server-data/logs
CONSOLE_PIPE="server-data/.console-${$}.pipe"
mkfifo "$CONSOLE_PIPE"
exec 3<>"$CONSOLE_PIPE"
SERVER_PID=0
INPUT_PID=0
cleanup(){
  if [ -n "$ROOM_CODE" ] && [ -n "$ROOM_LEASE" ]; then DELETE_PAYLOAD=$(node -e "process.stdout.write(JSON.stringify({code:process.argv[1],lease:process.argv[2]}))" "$ROOM_CODE" "$ROOM_LEASE"); curl -fsS -X DELETE -H 'content-type: application/json' --data "$DELETE_PAYLOAD" "$GAME_URL/api/rooms" >/dev/null 2>&1 || true; fi
  if [ "$SERVER_PID" -gt 0 ]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  if [ "$INPUT_PID" -gt 0 ]; then kill "$INPUT_PID" 2>/dev/null || true; fi
  exec 3>&- || true
  rm -f "$CONSOLE_PIPE"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

portal_log INFO "Starting the authoritative world server"
FRONTEIRA_GAME_URL="$GAME_URL" FRONTEIRA_RELAY_HOST_URL="$HOST_URL" FRONTEIRA_ROOM_CODE="$ROOM_CODE" node server/main.mjs <"$CONSOLE_PIPE" &
SERVER_PID=$!
i=0
until [ -f server-config.json ]; do i=$((i+1)); if [ "$i" -gt 30 ]; then echo "A configuração não foi criada. Veja server-data/logs/latest.log"; exit 1; fi; sleep 1; done
node -e "const fs=require('fs'),file='./server-config.json',c=require(file);c.publicGameUrl=process.argv[1];fs.writeFileSync(file,JSON.stringify(c,null,2)+'\n')" "$GAME_URL"
PORT=$(node -e "const c=require('./server-config.json');process.stdout.write(String(c.port||8787))")
i=0
until curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; do i=$((i+1)); if [ "$i" -gt 30 ]; then echo "O servidor não iniciou. Veja server-data/logs/latest.log"; exit 1; fi; sleep 1; done
i=0
until curl -fsS "$GAME_URL/api/rooms?code=$ROOM_CODE" >/dev/null 2>&1; do i=$((i+1)); if [ "$i" -gt 30 ]; then echo "O servidor não conseguiu entrar no relay. Veja server-data/logs/latest.log"; exit 1; fi; sleep 1; done
portal_log INFO "Stable WebSocket relay is ready"
portal_log INFO "Room code: $ROOM_CODE"
echo ""
echo "Compartilhe somente estas 6 letras: $ROOM_CODE"
echo "Deixe o terminal aberto. Digite help para ver os comandos. Ctrl+C encerra a sala."
echo ""
if [ -r /dev/tty ]; then (while IFS= read -r COMMAND; do printf '%s\n' "$COMMAND" >&3; done) </dev/tty & INPUT_PID=$!; fi
while kill -0 "$SERVER_PID" 2>/dev/null; do sleep 1; done
wait "$SERVER_PID" 2>/dev/null || true
