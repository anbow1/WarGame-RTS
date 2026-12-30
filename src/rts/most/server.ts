// The game's rules as a program without a window. Godot starts it (godot/rules.gd) and talks to it
// through its standard input and output, so nothing listens on the network. It ends with Godot:
// when told to, and also when its input closes because Godot crashed.
// Its only argument is the folder for saved games. Built by tools/godot/zasady.sh.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import type { StorageLike } from '../campaign/campaignSave';
import { type Faction, packagesFor, SIM_HZ } from '../config';
import { BURNS, FILES, LAYOUT } from '../map/baseLayout';
import { bagWall } from '../map/fieldSpots';
import { GROUPS, LOOP_PAD_S, LOOPS, SHOTS } from '../render/soundBank';
import { BASES_INFO, BATTLE_KIND_INFO } from '../sim/siege';
import { BUILD_TIP } from '../ui/basePanel';
import { SYMBOL } from '../ui/unitBar';
import { WEATHERS } from '../render/weather';
import { WEATHER_RULES } from '../sim/weatherRules';
import type { Message } from './battle';
import { Office } from './office';
import { CLIPS, type Command, type Hello, MSG, PROTOCOL } from './protocol';

const TICK_MS = 1000 / SIM_HZ / 2;
const nap = new Int32Array(new SharedArrayBuffer(4));

function send(messages: Message[]): void {
  for (const [kind, body] of messages) {
    const frame = new Uint8Array(5 + body.length);
    new DataView(frame.buffer).setUint32(0, body.length, true);
    frame[4] = kind;
    frame.set(body, 5);
    let at = 0;
    while (at < frame.length) {
      try {
        at += writeSync(1, frame, at);
      } catch (e) {
        // the pipe is full: Godot is busy; anything else means that it is gone
        if ((e as { code?: string }).code !== 'EAGAIN') process.exit(0);
        Atomics.wait(nap, 0, 0, 2);
      }
    }
  }
}

function fail(e: unknown): never {
  send([[MSG.ERROR, new TextEncoder().encode(JSON.stringify({ text: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) }))]]);
  process.exit(1);
}

/** Saved games as files, written whole before the old one goes. */
function files(folder: string | undefined): StorageLike | null {
  if (!folder) return null;
  const path = (key: string) => `${folder}/${key}.json`;
  return {
    getItem(key) {
      try {
        return readFileSync(path(key), 'utf8');
      } catch {
        return null; // not saved yet
      }
    },
    setItem(key, value) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(`${path(key)}.new`, value);
      renameSync(`${path(key)}.new`, path(key));
    },
    removeItem: (key) => rmSync(path(key), { force: true }),
  };
}

const office = new Office(files(process.argv[2]));

function obey(line: string): void {
  if (line.trim() === '') return;
  const c = JSON.parse(line) as Command;
  if (c.k === 'quit') process.exit(0);
  office.command(c);
}

const shop = (f: Faction) => packagesFor(f).map(({ id, label, cost }) => ({ id, label, cost }));
const hello: Hello = {
  protocol: PROTOCOL, hz: SIM_HZ, clips: CLIPS, sounds: { shots: SHOTS, groups: GROUPS, loops: LOOPS, pad: LOOP_PAD_S }, shop: { pl: shop('pl'), nato: shop('nato'), ru: shop('ru') },
  symbols: SYMBOL, bases: LAYOUT, parts: FILES, burns: [...BURNS], bags: bagWall(4), tips: BUILD_TIP, kinds: BATTLE_KIND_INFO, basesInfo: BASES_INFO,
  weathers: Object.values(WEATHERS).map((w) => ({ ...w, name: WEATHER_RULES[w.id].name, hint: WEATHER_RULES[w.id].hint })),
};
send([[MSG.HELLO, new TextEncoder().encode(JSON.stringify(hello))]]);

let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  text += chunk;
  const lines = text.split('\n');
  text = lines.pop()!;
  try {
    for (const l of lines) obey(l);
    send(office.take());
  } catch (e) {
    fail(e);
  }
});
process.stdin.on('end', () => process.exit(0));
process.stdin.on('error', () => process.exit(0));

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  try {
    office.advance(dt);
    send(office.take());
  } catch (e) {
    fail(e);
  }
}, TICK_MS);
