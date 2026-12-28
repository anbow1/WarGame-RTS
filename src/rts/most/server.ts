// The game's rules as a program without a window. Godot starts it (godot/rules.gd) and talks to it
// through its standard input and output, so nothing listens on the network. It ends with Godot:
// when told to, and also when its input closes because Godot crashed.
// Built by tools/godot/zasady.sh.

import { writeSync } from 'node:fs';
import { type Faction, packagesFor, SIM_HZ } from '../config';
import { BURNS, FILES, LAYOUT } from '../map/baseLayout';
import { bagWall } from '../map/fieldSpots';
import { GROUPS, LOOP_PAD_S, LOOPS, SHOTS } from '../render/soundBank';
import { BATTLE_KIND_INFO } from '../sim/siege';
import { BUILD_TIP } from '../ui/basePanel';
import { SYMBOL } from '../ui/unitBar';
import { type Message, RemoteBattle } from './battle';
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

let battle: RemoteBattle | null = null;

function obey(line: string): void {
  if (line.trim() === '') return;
  const c = JSON.parse(line) as Command;
  if (c.k === 'quit') process.exit(0);
  if (c.k === 'start') battle = new RemoteBattle(c);
  else battle?.command(c);
}

const shop = (f: Faction) => packagesFor(f).map(({ id, label, cost }) => ({ id, label, cost }));
const hello: Hello = {
  protocol: PROTOCOL, hz: SIM_HZ, clips: CLIPS, sounds: { shots: SHOTS, groups: GROUPS, loops: LOOPS, pad: LOOP_PAD_S }, shop: { pl: shop('pl'), nato: shop('nato'), ru: shop('ru') },
  symbols: SYMBOL, bases: LAYOUT, parts: FILES, burns: [...BURNS], bags: bagWall(4), tips: BUILD_TIP, kinds: BATTLE_KIND_INFO,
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
    if (battle) send(battle.take());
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
    if (!battle) return;
    battle.advance(dt);
    send(battle.take());
  } catch (e) {
    fail(e);
  }
}, TICK_MS);
