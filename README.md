# Fronteira

Fronteira is a voxel sandbox game that runs in the browser. Explore a procedurally generated world, mine, build, craft, survive the night, trade with villagers, light a portal to the Nether, or host a world for your friends.

It is written in TypeScript with Three.js and Vite, and needs a browser with WebGL 2.

## Getting started

You need Node.js 20.19 or newer (22 or newer if you also want to host multiplayer) and a WebGL 2 browser.

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. Single-player worlds are stored in the browser's IndexedDB; **Exportar mundo** in the world list saves a JSON backup.

Production build:

```bash
npm run build
npm run preview
```

### npm scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Copies the server bundle to `public/`, type-checks, and builds to `dist/` |
| `npm run preview` | Serves the production build locally |
| `npm run profile` | CPU benchmarks for terrain, lighting, meshing, block updates and furnaces |
| `npm run assets:audit` | Checks every file in `public/assets/original` against the catalog hashes |
| `npm run assets:build` | Rebuilds the texture arrays in `public/assets/derived` (Python 3 + Pillow) |
| `npm run content:build` | Regenerates `src/content/content.json` from `scripts/configure_content.py` |
| `npm run server` | Starts the dedicated multiplayer server on the local network |
| `npm run server:check` | Loads and validates `server-config.json` without starting the server |

## Controls

| Action | Input |
| --- | --- |
| Move | W, A, S, D |
| Look | Mouse (pointer lock) |
| Jump / swim up / fly up | Space |
| Sprint | Shift |
| Sneak / swim down / fly down | Left Ctrl |
| Break / place or use | Left / right click |
| Select hotbar slot | 1–9, scroll wheel, `[` and `]` |
| Inventory | E or I |
| Chat | T |
| Swap compatible item to the off-hand | F |
| Eat / drop item | R / Q |
| Pause menu / guide | Esc / H |
| Camera: first person → third person → front | F5 |
| Hide or show the HUD (the game keeps running) | F1 |
| Save world / debug overlay | F6 / F3 |

In Creative, double-tap Space to toggle flight.

Keyboard, mouse, gamepad and touch bindings can be remapped in the settings screen. On touch devices the HUD has a joystick, camera, action buttons, chat, off-hand and menu, and the layout can be edited under **Configurações → Toque → Personalizar HUD**.

## Game modes

- **Survival** – health, hunger, drowning, fall damage, tool tiers and durability. You start with an empty inventory.
- **Creative** – the full item catalogue, flight, instant block breaking, no damage.
- **Adventure** – exploration and interaction only; blocks cannot be placed or broken.
- **Spectator** – free flight through blocks, no interaction.

## Chat and commands

Press `T` to open chat. Enter sends, Esc closes, ↑/↓ browses the history. In single-player the commands run locally; in a multiplayer session they go through the server and some of them need operator rights.

```text
/gamemode survival|creative|adventure|spectator   (short forms: s, c, a, sp)
/time set day|noon|night|midnight
/weather clear|rain
/dimension nether|overworld
/tp <x> <y> <z>
/locate structure vila|torre|poço|cabana|ruína|qualquer
/seed
/position
/clear
/help
```

`/locate` also accepts the short form (`/locate vila`) and English names (`village`, `tower`, `cabin`, `well`, `ruin`, `any`). It reports the coordinates, the approximate distance and the structure's deterministic ID. `/tp` loads the destination chunks before moving the player and looks for a free spot nearby if the target is inside blocks.

Rain builds up and fades out gradually; natural weather changes are 5 to 15 minutes of in-game time apart.

## Features

**World**

- Chunked voxel terrain generated in web workers: biomes, rivers, caves, ores and connected cave systems.
- Villages with houses, a well, paths and farms; towers, cabins and ruins out in the wild; rare giant peaks that span several chunks.
- The Nether as a separate dimension with irregular caverns, lava, fortresses and five biomes (Nether Wastes, Crimson Forest, Warped Forest, Soul Sand Valley, Basalt Deltas), reached through an obsidian portal lit with flint and steel.
- Each dimension keeps its own block edits, containers, mobs and return position.

**Survival and building**

- 138 blocks and 86 items: several wood types, stone variants, stairs, slabs, fences, doors, trapdoors, ladders, stained glass, wool, crops (wheat, carrots, potatoes), coral, prismarine, TNT and more.
- Tools in wood, stone, iron, gold and diamond, each with its own durability; swords, hoes, shears, bow and arrows, shield, buckets and four armour sets.
- Crafting on a 2×2 personal grid or a 3×3 workbench, with a recipe book that fills the grid for you and a "craft all" action.
- Furnaces with real smelting times, chests and barrels that keep their contents, falling sand and gravel, flowing water and lava, fire that spreads to wood and leaves and goes out in water and rain.

**Mobs**

- Sheep, cows, pigs, chickens, cod, squid, zombies, skeletons, creepers and villagers, all loaded from GLB models and animated procedurally.
- Villagers belong to a village, walk back home when they stray, and trade for emeralds (farmer, smith, armorer, fletcher).
- Passive mobs wander and flee when hit; hostile ones hunt the player at night and in the dark, skeletons shoot arrows, creepers explode.
- Mobs are deterministic from the seed and saved with the world.

**Player**

- Articulated player model with idle, walk, run, jump, fall, crouch, swim and fly poses; first-person, third-person and front cameras.
- Swimming, sneaking, sprinting, walking up slabs and stairs without jumping, and skin import from the settings screen.
- Keyboard, mouse, gamepad and touch input.

**Rendering and audio**

- Voxel lighting with sunlight and block light, smooth lighting, emissive blocks and a torch in the off-hand.
- Day/night cycle with sun and moon phases, clouds, rain, fog, foliage wind, particles and water shaders.
- Spatial audio over Web Audio (HRTF, distance attenuation, occlusion) with 161 sounds and separate volume sliders for music, ambience, weather, blocks, player and UI.

**Interface**

- HUD built from the resource pack's own sprites; 3D block thumbnails in the hotbar and inventory.
- Settings for graphics, controls, touch HUD layout and audio, persisted in the browser.
- Debug overlay (F3) with frame time, FPS, chunk count, draw calls, triangles and tick cost.

## Multiplayer

Multiplayer is self-hosted. One player runs the dedicated server on their own machine (PC, Mac, Linux or Termux on Android) and shares a six-letter room code; everyone else joins from the in-game **Multiplayer** panel without installing anything.

How a room works:

1. `./server/host.sh` asks for the game URL (or reads `publicGameUrl` from `server-config.json`) and reserves a room through the site's `/api/rooms` endpoint.
2. The Netlify function forwards the request to the relay Worker, which creates a Durable Object for the room and returns a six-letter code and a host token.
3. The host server and every player open outbound WebSocket connections to the relay, so no ports have to be opened on the router. A room accepts up to 12 players and expires after 12 hours.
4. The server owns the authoritative state (positions, blocks, inventories, containers, chat, time, weather, dimensions, mobs), validates every message, and saves to `server-data/world.json` with rotating backups in `server-data/backups/`.

Host from a checkout:

```bash
./server/host.sh    # public room through the relay
./server/start.sh   # LAN only, plain WebSocket on port 8787
```

The in-game panel also shows a one-liner for people who do not have the repository:

```bash
pkg install nodejs curl -y
curl -fsSL https://YOUR-SITE.netlify.app/multiplayer-server/install.sh | sh -s -- https://YOUR-SITE.netlify.app
```

Server administration (invite code, operators, whitelist, kick/ban, console commands, Docker Compose + Caddy for a VPS) is covered in [server/README.md](server/README.md). Deploying the relay Worker is covered in [relay/README.md](relay/README.md).

## Deployment

The site is deployed on Netlify using `netlify.toml`: `npm run build`, publish directory `dist/`, functions in `netlify/functions/`. Set `MULTIPLAYER_RELAY_URL` and `MULTIPLAYER_RELAY_SECRET` in the Netlify environment so that `/api/rooms` can reach the relay.

## Project layout

```text
.
├── index.html               Vite entry page
├── netlify/
│   └── functions/room.mjs   /api/rooms: creates and resolves room codes via the relay
├── public/
│   ├── _redirects
│   ├── assets/
│   │   ├── original/        Source texture pack (3,276 files, read-only)
│   │   ├── derived/         Generated texture arrays (.bin), icons and manifest
│   │   ├── models/          Player and mob GLB models
│   │   └── sounds/          161 OGG files
│   └── multiplayer-server/  Server bundle for hosts (generated by `npm run build`)
├── relay/                   Cloudflare Worker that brokers room WebSockets (Durable Objects)
├── scripts/                 Asset pipeline, content generator, server publisher, benchmarks
├── server/                  Dedicated multiplayer server (plain Node.js, no dependencies)
└── src/
    ├── audio/               Web Audio playback, spatialization, volume groups
    ├── blocks/              Block and item registry, texture lookup, special shapes
    ├── chat/                Chat commands
    ├── containers/          Chests, barrels and furnaces
    ├── content/             JSON data: blocks, items, recipes, audio map, texture manifest
    ├── core/                Game loop and wiring between systems
    ├── crafting/            Recipe matching
    ├── diagnostics/         Opt-in in-browser integration check (?qa=1)
    ├── entities/            Mobs, drops, projectiles, villager trades
    ├── inventory/           Inventory, creative catalogue, stack transfers
    ├── multiplayer/         Client-side networking and the Multiplayer panel
    ├── persistence/         IndexedDB saves, settings and skins
    ├── physics/             AABB collision, swimming and water
    ├── player/              Movement, input, camera, touch layout, gamemodes
    ├── rendering/           Renderer, materials, sky, weather, particles, mob and player rigs
    ├── terrain/             Overworld and Nether generators, caves, structures, villages
    ├── ui/                  Screens, HUD, touch controls, settings
    ├── weather/             Weather state machine
    ├── workers/             Terrain generation and meshing workers
    └── world/               Chunks, lighting, mesher, raycasting, block and fluid updates
```

## Assets and content pipeline

Textures, GUI sprites and sounds come from the Minecraft resource and sound packs supplied for this project. `public/assets/original` holds the untouched source files and is read-only; `scripts/assets/catalog.json` records each file's hash and animation metadata.

`npm run assets:build` packs the selected textures into texture arrays (`public/assets/derived/textures-*.bin`), extracts the icons and writes the manifest the renderer loads at runtime. The generated files are committed, so day-to-day development does not need Python.

Block, item and recipe definitions live in `scripts/configure_content.py`, which emits `src/content/content.json`. `scripts/import_sounds.py` regenerates the audio map in `src/content/audio.json` from the source archive.

## Diagnostics

- `F3` toggles the debug overlay.
- Appending `?qa=1` to the URL runs the in-browser integration check against the current build. It creates a verification world, so avoid using it on a save you care about.
- Dev builds expose the game instance as `window.__FRONTEIRA__` for inspecting from the console.

## Credits

Player and mob models are published under CC BY 4.0 on Sketchfab:

| Model | Author | Source |
| --- | --- | --- |
| Steve, sheep, cow, pig, chicken, skeleton, squid | Vincent Yanez | [Sketchfab profile](https://sketchfab.com/vinceyanez) |
| Zombie | JoohnElkes | [minecraft zombie](https://sketchfab.com/3d-models/minecraft-zombie-45037ec52b6a4444a0981f916d0dbd43) |
| Villager | Mr. Snark | [Minecraft Villager](https://sketchfab.com/3d-models/minecraft-villager-1b8e8e0e831e4d4bb2324d63d0b2b4eb) |
| Creeper | keithandmarchant | [Minecraft Creeper](https://sketchfab.com/3d-models/minecraft-creeper-c986450b4d884c2c94c0d3168671c543) |

The cod model is generated from the vanilla fish texture by `scripts/build-cod-glb.mjs`.
