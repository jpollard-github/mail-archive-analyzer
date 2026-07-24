import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { writePhase47Closeout } from '../lib/phase47-closeout.js';

const packetDirectory = resolve('working/review-packets'); const packets = (await readdir(packetDirectory)).filter((name) => /^mail-analysis-private-phase4-.*\.zip$/u.test(name)); if (!packets.length) throw new Error('No bounded Phase 4 packet is available for closeout.'); const ranked = await Promise.all(packets.map(async (name) => ({ path: join(packetDirectory, name), modified: (await stat(join(packetDirectory, name))).mtimeMs }))); ranked.sort((a, b) => b.modified - a.modified); const packet = ranked[0]; if (!packet) throw new Error('No bounded Phase 4 packet is available for closeout.');
console.log(JSON.stringify(await writePhase47Closeout({ packetPath: packet.path })));
