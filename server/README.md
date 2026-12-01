# Hosting a multiplayer world

The machine that runs the server holds the world, the players and the backups. It has to stay on while people are playing.

## Start from the terminal

Local network only:

```bash
./server/start.sh
```

On the first run the server creates `server-config.json` with a random invite code and admin token. Neither of them goes into Git.

To create a public room through the relay:

```bash
./server/host.sh
```

On Termux, install the tools once and start:

```bash
pkg install nodejs curl -y
./server/host.sh
```

People who do not have the repository use the command shown in the in-game Multiplayer panel. It downloads only the server modules to `~/.fronteira-server` and connects to the relay over an outbound WebSocket. Each run updates those modules without touching `server-config.json` or `server-data`. No ports to open, no Cloudflared to install.

## VPS with a domain

Copy the example and pick your own secrets:

```bash
cp server/config.example.json server-config.json
```

Set the domain and start the containers:

```bash
export SERVER_DOMAIN=play.yourdomain.com
docker compose -f server/compose.yml up -d --build
```

Caddy requests and renews the HTTPS certificate. In `publicSocketUrl`, use:

```text
wss://play.yourdomain.com/play
```

## Important files

- `server-config.json`: name, player limit, whitelist and secrets.
- `server-data/world.json`: current world state.
- `server-data/backups/`: rotating backups.
- `server-data/logs/latest.log`: startup, relay and recent server events.

Never publish `adminToken`. In public rooms the temporary six-letter code doubles as the invite code and is set for that run only.

## Console

While the server is running, the terminal accepts:

```text
list
save
backup
help
any message, sent to everyone
stop
```

Operators can also use these in the in-game chat:

```text
/list
/seed
/save
/say message
/time set day
/tp 30 90 285
/dimension nether
/gamemode creative
/kick Name
/ban Name
/whitelist on
```
