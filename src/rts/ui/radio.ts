// Radio reports of the player's units: contacts, losses, fire, ammunition. They are read from the
// battle and shown and heard only by the player; nothing here changes the battle itself.

import type { Faction, Side, UnitClass } from '../config';
import { armyOf } from '../sim/armies';
import { usesFuel } from '../sim/fuel';
import type { Sim, SimEvent } from '../sim/sim';
import type { Unit } from '../sim/unit';

export type RadioKind =
  | 'contact' | 'airContact' | 'underFire' | 'artillery' | 'kill' | 'loss' | 'ammo' | 'fuel' | 'immobile' | 'casualties'
  | 'taken' | 'lost' | 'air' | 'reinforcements' | 'ackMove' | 'ackAttack' | 'ackFire' | 'ack';

export interface RadioReport {
  kind: RadioKind;
  /** shown in the message list; empty for a report that is only heard */
  text: string;
  /** what a voice reads out */
  speech: string;
  x: number;
  z: number;
  /** army of the speaking unit; omitted when no unit speaks */
  army?: Faction;
}

interface Pending extends RadioReport {
  rank: number;
  at: number;
}

/** shortest time between two reports, and how long one may wait its turn (s, real time) */
const GAP_S = 3.5;
const STALE_S = 9;
/** an enemy unit out of sight this long is a new contact again (s, battle time) */
const FORGET_S = 75;
/** contacts are gathered this long into one report (battle s) */
const GATHER_S = 1.2;

/** seconds of real time before the same kind may be reported again */
const COOLDOWN: Partial<Record<RadioKind, number>> = {
  contact: 9, airContact: 14, underFire: 16, artillery: 20, kill: 7, ammo: 12, fuel: 20, immobile: 5, casualties: 15,
};
const RANK: Partial<Record<RadioKind, number>> = { airContact: 5, artillery: 4, contact: 4, immobile: 3, casualties: 3, ammo: 3, fuel: 2, kill: 2, underFire: 2 };

/** 1 czołg, 2 czołgi, 5 czołgów, 22 czołgi */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

const NOUN: Record<UnitClass, [string, string, string]> = {
  tank: ['czołg', 'czołgi', 'czołgów'],
  ifv: ['BWP', 'BWP', 'BWP'],
  infantry: ['drużyna piechoty', 'drużyny piechoty', 'drużyn piechoty'],
  aa: ['wóz przeciwlotniczy', 'wozy przeciwlotnicze', 'wozów przeciwlotniczych'],
  mortar: ['moździerz', 'moździerze', 'moździerzy'],
  artillery: ['działo', 'działa', 'dział'],
  heli: ['śmigłowiec', 'śmigłowce', 'śmigłowców'],
  truck: ['ciężarówka', 'ciężarówki', 'ciężarówek'],
  supply: ['wóz z zaopatrzeniem', 'wozy z zaopatrzeniem', 'wozów z zaopatrzeniem'],
  ew: ['wóz zakłócający', 'wozy zakłócające', 'wozów zakłócających'],
};
const ORDER: UnitClass[] = ['heli', 'tank', 'ifv', 'aa', 'artillery', 'mortar', 'infantry', 'ew', 'truck', 'supply'];

/** "2 czołgi, BWP, 3 drużyny piechoty": at most three kinds. */
export function describeUnits(classes: readonly UnitClass[]): string {
  const parts: string[] = [];
  for (const c of ORDER) {
    const n = classes.filter((k) => k === c).length;
    if (n === 0) continue;
    const [one, few, many] = NOUN[c];
    parts.push(n === 1 ? one : `${n} ${plural(n, one, few, many)}`);
  }
  return parts.length > 3 ? `${parts.slice(0, 3).join(', ')} i inne` : parts.join(', ');
}

const COMPASS = ['północ', 'północny wschód', 'wschód', 'południowy wschód', 'południe', 'południowy zachód', 'zachód', 'północny zachód'];

/** The compass direction of (dx, dz); the top of the map (-z) is north. */
export function compass(dx: number, dz: number): string {
  return COMPASS[(Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8]!;
}

/** "300 m", "1,8 km" */
export function distanceText(m: number): string {
  return m < 950 ? `${Math.max(100, Math.round(m / 100) * 100)} m` : `${(m / 1000).toFixed(1).replace('.', ',').replace(',0', '')} km`;
}

function ammoLeft(u: Unit): number {
  let cur = 0;
  let max = 0;
  for (const w of u.weapons) {
    if (w.spec.ammo >= 9999) continue;
    max = Math.max(max, w.spec.ammo);
    cur = Math.max(cur, w.ammo / w.spec.ammo);
  }
  return max > 0 ? cur : 1;
}

interface Watch {
  hitAt: number;
  ammoLow: boolean;
  fuelLow: boolean;
  immobile: boolean;
  weak: boolean;
}

export class RadioNet {
  private readonly seen = new Map<number, number>();
  private readonly watch = new Map<number, Watch>();
  private readonly queue: Pending[] = [];
  private readonly quietUntil = new Map<RadioKind, number>();
  private contacts: Unit[] = [];
  private contactsSince = 0;
  private lastAt = -100;
  private scanAt = -1;
  private started = false;

  constructor(private readonly side: Side) {}

  /** Looks at the battle and returns the report that goes out now, if any. `now` is real time in seconds. */
  update(sim: Sim, now: number): RadioReport | null {
    if (sim.time >= this.scanAt || sim.time < this.scanAt - 2) {
      this.scanAt = sim.time + 0.25;
      this.scan(sim, now);
    }
    this.readEvents(sim, now);
    while (this.queue.length > 0 && now - this.queue[0]!.at > STALE_S) this.queue.shift();
    if (now - this.lastAt < GAP_S || this.queue.length === 0) return null;
    let best = 0;
    for (let i = 1; i < this.queue.length; i++) if (this.queue[i]!.rank > this.queue[best]!.rank) best = i;
    const [r] = this.queue.splice(best, 1);
    this.lastAt = now;
    return r!;
  }

  private push(now: number, kind: RadioKind, speaker: string, text: string, x: number, z: number, army?: Faction): void {
    if (now < (this.quietUntil.get(kind) ?? -1)) return;
    this.quietUntil.set(kind, now + (COOLDOWN[kind] ?? 5));
    this.queue.push({ kind, text: `${speaker}: ${text}`, speech: text, x, z, ...(army ? { army } : {}), rank: RANK[kind] ?? 1, at: now });
    if (this.queue.length > 6) this.queue.shift();
  }

  private scan(sim: Sim, now: number): void {
    for (const u of sim.units.values()) {
      if (!u.alive || !u.onMap) continue;
      if (u.side !== this.side) {
        if (!u.visibleTo[this.side]) continue;
        const last = this.seen.get(u.id);
        this.seen.set(u.id, sim.time);
        if (!this.started || (last !== undefined && sim.time - last < FORGET_S)) continue;
        if (this.contacts.length === 0) this.contactsSince = sim.time;
        this.contacts.push(u);
        continue;
      }
      const was = this.watch.get(u.id);
      const is: Watch = {
        hitAt: u.hitAt,
        ammoLow: ammoLeft(u) < 0.2,
        fuelLow: usesFuel(u) && u.fuel < 0.15,
        immobile: u.immobilized,
        weak: u.isInfantry && u.men > 0 && u.men <= Math.ceil(u.spec.hp * 0.4),
      };
      this.watch.set(u.id, is);
      if (!this.started || !was) continue;
      const say = (kind: RadioKind, text: string): void => this.push(now, kind, u.spec.short, text, u.x, u.z, armyOf(sim, u.side, u.key));
      if (is.immobile && !was.immobile) say('immobile', 'dostaliśmy, nie możemy jechać');
      else if (is.weak && !was.weak) say('casualties', 'mamy duże straty, potrzebujemy wsparcia');
      else if (is.ammoLow && !was.ammoLow) say('ammo', 'kończy się amunicja');
      else if (is.fuelLow && !was.fuelLow) say('fuel', 'kończy się paliwo');
      else if (is.hitAt > was.hitAt && was.hitAt < sim.time - 25) say('underFire', 'jesteśmy pod ostrzałem');
    }
    this.started = true;
    if (this.contacts.length > 0 && sim.time - this.contactsSince >= GATHER_S) this.reportContacts(sim, now);
  }

  private reportContacts(sim: Sim, now: number): void {
    const all = this.contacts.filter((u) => u.alive && u.onMap);
    this.contacts = [];
    if (all.length === 0) return;
    // what stands together is one contact: take the biggest cluster
    let group: Unit[] = [];
    for (const a of all) {
      const g = all.filter((b) => b.isAir === a.isAir && Math.hypot(a.x - b.x, a.z - b.z) < 500);
      if (g.length > group.length || (g.length === group.length && a.isAir && !group[0]!.isAir)) group = g;
    }
    const x = group.reduce((s, u) => s + u.x, 0) / group.length;
    const z = group.reduce((s, u) => s + u.z, 0) / group.length;
    const own = this.nearest(sim, x, z);
    const kind: RadioKind = group[0]!.isAir ? 'airContact' : 'contact';
    const near = sim.objectives.find((o) => Math.hypot(o.site.x - x, o.site.z - z) < 600);
    const d = own ? Math.hypot(own.x - x, own.z - z) : Infinity;
    const close = own && d < 3500;
    const place = near ? `rejon ${near.site.name}` : close ? `${compass(x - own.x, z - own.z)}, ${distanceText(d)}` : '';
    this.push(now, kind, close ? own.spec.short : 'Rozpoznanie', `kontakt! ${describeUnits(group.map((u) => u.spec.cls))}${place ? `, ${place}` : ''}`, x, z, close ? armyOf(sim, own.side, own.key) : undefined);
  }

  private nearest(sim: Sim, x: number, z: number): Unit | null {
    let best: Unit | null = null;
    let bd = Infinity;
    for (const u of sim.units.values()) {
      if (u.side !== this.side || !u.alive || !u.onMap) continue;
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    return best;
  }

  private readEvents(sim: Sim, now: number): void {
    for (const e of sim.events) {
      if (e.t === 'death') this.readDeath(sim, now, e);
      else if (e.t === 'impact' && e.size > 1.6 && now >= (this.quietUntil.get('artillery') ?? -1)) {
        const u = this.nearest(sim, e.x, e.z);
        if (u && !u.isAir && Math.hypot(u.x - e.x, u.z - e.z) < 120) this.push(now, 'artillery', u.spec.short, 'ostrzał artyleryjski!', u.x, u.z, armyOf(sim, u.side, u.key));
      } else if (e.t === 'message' && e.side === this.side) {
        const kind = messageKind(e.text);
        // the text is already in the message list: this one is only heard
        if (kind) {
          this.queue.push({ kind, text: '', speech: e.text, x: 0, z: 0, rank: 6, at: now });
        }
      }
    }
  }

  private readDeath(sim: Sim, now: number, e: Extract<SimEvent, { t: 'death' }>): void {
    const u = sim.units.get(e.unitId);
    if (!u || u.side === this.side || !u.visibleTo[this.side]) return;
    const own = this.nearest(sim, e.x, e.z);
    if (!own) return;
    const close = Math.hypot(own.x - e.x, own.z - e.z) < 3500;
    this.push(now, 'kill', close ? own.spec.short : 'Rozpoznanie', `cel zniszczony, ${NOUN[u.spec.cls][0]}`, e.x, e.z, close ? armyOf(sim, own.side, own.key) : undefined);
  }
}

/** Which of the battle's own messages also comes over the radio. */
export function messageKind(text: string): RadioKind | null {
  if (text.startsWith('Stracono')) return 'loss';
  if (text.startsWith('Zdobyto')) return 'taken';
  if (text.startsWith('Utracono:')) return 'lost';
  if (text.startsWith('Uwaga: lotnictwo')) return 'air';
  if (text.startsWith('Przybyły posiłki')) return 'reinforcements';
  if (text.endsWith('brak amunicji')) return 'ammo';
  return null;
}

/** What a unit answers to an order, by the mark the order leaves on the map. */
export function acknowledge(mark: string, cls: UnitClass | undefined): { kind: RadioKind; speech: string } | null {
  if (mark === 'move' || mark === 'run') return { kind: 'ackMove', speech: 'Przyjąłem, ruszamy' };
  if (mark === 'attack') return cls === 'artillery' || cls === 'mortar' ? { kind: 'ackFire', speech: 'Przyjąłem, ognia' } : { kind: 'ackAttack', speech: 'Przyjąłem, atakujemy' };
  if (mark === 'strike' || mark === 'drone' || mark === 'smoke') return { kind: 'ack', speech: 'Przyjąłem' };
  return null;
}
