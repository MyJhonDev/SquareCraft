# Multiplayer relay

A Cloudflare Worker that keeps one Durable Object per room. The host and the players each open an outbound WebSocket to it; the world itself and all validation stay on the host's machine.

When the host's WebSocket drops, the players stay connected to the Durable Object. As soon as the host comes back, the relay re-introduces every player and asks for a fresh authentication on the same connection, so no ghost avatars appear and nobody has to leave the room.

## Deploy once

```bash
cd relay
npm install
npx wrangler login
npx wrangler secret put BROKER_SECRET
npm run deploy
```

Use a long random string for `BROKER_SECRET`. After the deploy, copy the `https://fronteira-relay....workers.dev` URL.

In Netlify, create these environment variables and deploy the site again:

```text
MULTIPLAYER_RELAY_URL=https://fronteira-relay....workers.dev
MULTIPLAYER_RELAY_SECRET=the-same-value-as-BROKER_SECRET
```

The Cloudflare account token is only used by Wrangler at deploy time. It must never end up in the site, the ZIP or the installer. The broker secret stays in the Cloudflare and Netlify environments only.

## Security and lifecycle

- Room codes are six letters with no ambiguous characters.
- The host token has 256 bits; only its hash is stored.
- Each IP can create up to eight rooms per hour.
- Each room accepts up to twelve players.
- Connections that exceed the message limit are closed.
- Rooms expire automatically after twelve hours.
- When the host goes down, players are disconnected and fall back to the game's reconnect flow.
