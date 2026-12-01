#!/usr/bin/env sh
set -eu
SITE_URL=${1:-}
if [ -z "$SITE_URL" ]; then
  echo "Uso: curl -fsSL https://SEU-SITE/multiplayer-server/install.sh | sh -s -- https://SEU-SITE"
  exit 1
fi
if ! command -v curl >/dev/null 2>&1; then
  echo "curl não foi encontrado. No Termux: pkg install curl"
  exit 1
fi
if [ "${FRONTEIRA_INSTALL_ONLY:-0}" != "1" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "Node.js não foi encontrado. No Termux: pkg install nodejs"
    exit 1
  fi
fi
SITE_URL=${SITE_URL%/}
INSTALL_DIR=${FRONTEIRA_SERVER_DIR:-"$HOME/.fronteira-server"}
mkdir -p "$INSTALL_DIR/server"
for FILE in main.mjs protocol.mjs storage.mjs websocket.mjs relay.mjs host.sh; do
  curl -fsSL "$SITE_URL/multiplayer-server/$FILE" -o "$INSTALL_DIR/server/$FILE"
done
chmod +x "$INSTALL_DIR/server/host.sh"
echo "Servidor instalado em $INSTALL_DIR"
if [ "${FRONTEIRA_INSTALL_ONLY:-0}" = "1" ]; then exit 0; fi
cd "$INSTALL_DIR"
FRONTEIRA_GAME_URL="$SITE_URL" exec "$INSTALL_DIR/server/host.sh"
