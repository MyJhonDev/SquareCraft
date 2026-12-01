// Copies the dedicated server modules into public/multiplayer-server so the
// in-game Multiplayer panel can hand out a one-line installer that downloads
// only the files the server needs. Runs as the first step of `npm run build`.
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const target = path.join(root, 'public', 'multiplayer-server');
const files = ['main.mjs', 'protocol.mjs', 'storage.mjs', 'websocket.mjs', 'relay.mjs', 'host.sh', 'host.ps1'];

await mkdir(target, { recursive: true });
for (const file of files) {
  await copyFile(path.join(root, 'server', file), path.join(target, file));
}
console.log('Public server bundle ready at public/multiplayer-server');
