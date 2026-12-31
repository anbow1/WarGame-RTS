// Attack and defence, the skirmish's other battles: one side holds three objectives with time to
// dig in, the other comes in waves and must take all three before the clock runs out. Every objective
// taken for the first time gives the attacker more time. The meeting battle has no Siege.

import { findFreeSpot } from '../campaign/placement';
import { FIELD, packagesFor, type Package, type Side, SPEC, type UnitKey } from '../config';
import { COVER } from '../map/gameMap';
import { allyOf, startForceOf } from './armies';
import { groundForWork } from './engineers';
import { createGroup } from './groups';
import type { Objective, Sim } from './sim';
import type { Unit } from './unit';

/** What the player chose in the menu. */
export type BattleKind = 'meeting' | 'defend' | 'attack';

export function parseBattleKind(v: string | null): BattleKind {
  return v === 'defend' || v === 'attack' ? v : 'meeting';
}

export const SIEGE = {
  /** time to prepare before the attacker drives in (s); an attacking player starts at once */
  prepS: 180,
  /** the attacker's time for the first objective, and what each one taken adds (s) */
  limitS: 1500,
  extendS: 420,
  /** the battle does not end on the clock while an objective is fought over, for so long (s) */
  overtimeS: 120,
  /** later waves of the attacker, after the start of the attack (s) */
  wavesS: [300, 600, 900],
  /** this many times stronger at an objective, a side takes it with the enemy still inside */
  majority: 2,
  /** command points every 10 s, whatever is held */
  attackerIncome: 34,
  defenderIncome: 14,
  /** the defender's with bases: his stores standing from the start bring the rest */
  defenderIncomeBases: 8,
  /** the attacker's time won with the defender's camp and lost with his own, once each, and the least that is left him (s) */
  campS: 300,
  campLeastS: 180,
};

/** What the menu says about each. */
export const BATTLE_KIND_INFO: Record<BattleKind, string> = {
  meeting: 'Bój spotkaniowy: obie strony wjeżdżają i walczą o pięć miejscowości.',
  defend: `Obrona: trzy miejscowości, ${SIEGE.prepS / 60} min na przygotowanie, potem natarcie wroga falami.`,
  attack: `Natarcie: zdobądź trzy umocnione miejscowości w ${SIEGE.limitS / 60} min. Każda dodaje ${SIEGE.extendS / 60} min.`,
};

/** What the menu adds when both sides have bases. */
export const BASES_INFO: Record<BattleKind, string> = {
  meeting: ' Każda ma bazę, którą rozbudowuje.',
  defend: ` Obie strony mają bazy. Utrata Twojej bazy głównej daje wrogowi ${SIEGE.campS / 60} min.`,
  attack: ` Obie strony mają bazy. Zniszczenie głównej bazy wroga daje ${SIEGE.campS / 60} min.`,
};

export interface Siege {
  attacker: Side;
  /** when the attacker drives in, and when his time is up */
  startsAt: number;
  endsAt: number;
  /** objectives (by index) the defender starts with, and those the attacker has taken at least once */
  defended: number[];
  taken: number[];
  /** the next wave of SIEGE.wavesS */
  wave: number;
  /** a defender that was warned the clock is held up by fighting */
  overtime: boolean;
  /** camps brought down so far (base.ts): the attacker's, the defender's */
  campsLost?: [boolean, boolean];
}

/** Whether objective `i` matters to `side`: a defender leaves the attacker's own places alone. */
export function wants(sim: Sim, side: Side, i: number): boolean {
  return !sim.siege || side === sim.siege.attacker || sim.siege.defended.includes(i);
}

export function isDefender(sim: Sim, side: Side): boolean {
  return sim.siege !== null && sim.siege.attacker !== side;
}

/** Objectives of the defence the attacker holds now. */
export function attackerHolds(sim: Sim): number {
  const s = sim.siege;
  return s ? s.defended.filter((i) => sim.objectives[i]!.owner === s.attacker).length : 0;
}

export function isAttacker(sim: Sim, side: Side): boolean {
  return sim.siege !== null && sim.siege.attacker === side;
}

/** A camp brought down for the first time moves the clock. */
export function onCampLost(sim: Sim, side: Side): void {
  const s = sim.siege!;
  const lost = (s.campsLost ??= [false, false]);
  const i = side === s.attacker ? 0 : 1;
  if (lost[i]) return;
  lost[i] = true;
  const before = s.endsAt;
  if (i === 1) s.endsAt += SIEGE.campS;
  else s.endsAt = Math.max(Math.min(s.endsAt, sim.time + SIEGE.campLeastS), s.endsAt - SIEGE.campS);
  const min = Math.round(Math.abs(s.endsAt - before) / 60);
  if (min === 0) return;
  for (const to of [0, 1] as const) sim.message(to, i === 1 ? `Baza obrońcy zniszczona: natarcie zyskuje ${min} min` : `Baza nacierających zniszczona: natarcie traci ${min} min`);
}

/** Seconds the attacker still has (before his start: the whole time). */
export function siegeTimeLeft(sim: Sim, s: Siege): number {
  return Math.max(0, s.endsAt - Math.max(sim.time, s.startsAt));
}

const toEnemy = (side: Side) => (side === 0 ? 1 : -1);

/** Sets up the battle: owners, the defender's troops and works in place, the attacker on the road. `prep`: time to prepare (s). */
export function setupSiege(sim: Sim, attacker: Side, prep: number): Siege {
  const defender = (1 - attacker) as Side;
  const defended = sim.objectives
    .map((o, i) => ({ i, x: o.site.x }))
    .sort((a, b) => (a.x - b.x) * toEnemy(defender))
    .slice(0, 3)
    .map((o) => o.i)
    .sort((a, b) => a - b);
  sim.objectives.forEach((o, i) => {
    const owner = defended.includes(i) ? defender : attacker;
    o.owner = owner;
    o.control = owner === 0 ? 1 : -1;
  });
  const siege: Siege = { attacker, startsAt: prep, endsAt: prep + SIEGE.limitS, defended, taken: [], wave: 0, overtime: false };
  sim.siege = siege;
  deployDefence(sim, defender, defended.map((i) => sim.objectives[i]!));
  const names = defended.map((i) => sim.objectives[i]!.site.name).join(', ');
  sim.message(defender, prep > 0 ? `Obrona: utrzymaj ${names}. Natarcie wroga za ${Math.round(prep / 60)} min` : `Obrona: utrzymaj ${names}`);
  sim.message(attacker, `Natarcie: zdobądź ${names}`);
  const attackerStart = startForceOf(sim, attacker);
  if (prep <= 0) attackerStart.forEach((pkg, i) => sim.spawnPackage(pkg, attacker, i, Math.floor(i / 2) * 100));
  else sendWave(sim, attacker, attackerStart, prep);
  return siege;
}

/** Packages driving in one after another on both roads, at no cost. */
function sendWave(sim: Sim, side: Side, pkgs: readonly Package[], at: number): void {
  // helicopters start from the pad and wait for the armour to be on its way
  const ground = pkgs.filter((p) => !p.units.every((u) => SPEC[u].cls === 'heli'));
  ground.forEach((pkg, i) => sim.sides[side].queue.push({ pkg, eta: at + Math.floor(i / 2) * 14, entry: i % 2 }));
  for (const pkg of pkgs) if (!ground.includes(pkg)) sim.sides[side].queue.push({ pkg, eta: at + 60, entry: 0 });
}

/** A later wave. */
function waveForce(sim: Sim, side: Side): Package[] {
  const ally = allyOf(sim, side);
  const main = packagesFor(sim.factions[side]);
  const of = (list: Package[], ...ends: string[]) => ends.map((e) => list.find((p) => p.id.endsWith(e))).filter((p): p is Package => p !== undefined);
  if (!ally) {
    // two armoured packages (their second kind differs between the armies), infantry in vehicles
    return [...of(main, '-tank'), ...of(main, '-tank2', '-mix').slice(0, 1), ...of(main, '-ifv', '-ifv', '-truck')];
  }
  const other = packagesFor(ally);
  const truckFrom = (sim.siege?.wave ?? 1) % 2 === 1 ? main : other;
  return [
    ...of(main, '-tank'),
    ...of(other, '-tank2', '-mix').slice(0, 1),
    ...of(main, '-ifv'),
    ...of(other, '-ifv'),
    ...of(truckFrom, '-truck'),
  ];
}

function deployDefence(sim: Sim, side: Side, held: Objective[]): void {
  const main = packagesFor(sim.factions[side]);
  const ally = allyOf(sim, side);
  const other = ally ? packagesFor(ally) : main;
  const mortar = main.find((p) => p.id.endsWith('-mortar'));
  const eng = other.find((p) => p.id.endsWith('-eng'));
  const pkgs = [...startForceOf(sim, side), ...(mortar ? [mortar] : []), ...(eng ? [eng] : [])];
  // the place nearest the enemy gets the most: every other package, the rest go round the others
  const front = [...held].sort((a, b) => (b.site.x - a.site.x) * toEnemy(side));
  const order = [0, 1, 0, 2];
  let k = 0;
  for (const pkg of pkgs) {
    if (pkg.units.every((u) => SPEC[u].cls === 'heli')) {
      sim.spawnPackage(pkg, side, 0);
      continue;
    }
    place(sim, side, pkg, front[order[k++ % order.length]!] ?? front[0]!);
  }
  for (const o of held) prepare(sim, side, o);
}

/** Direction from a place towards where the enemy comes in (rad, as a heading). */
function enemyHeading(sim: Sim, side: Side, x: number, z: number): number {
  const entries = sim.map.entries.filter((e) => e.side !== side);
  const ex = entries.reduce((a, e) => a + e.x, 0) / Math.max(1, entries.length);
  const ez = entries.reduce((a, e) => a + e.z, 0) / Math.max(1, entries.length);
  return Math.atan2(ex - x, ez - z);
}

/** A package in position at a place: armour on the enemy's side of it, guns and trucks behind, squads on foot in cover. */
function place(sim: Sim, side: Side, pkg: Package, o: Objective): void {
  const { x, z, r } = o.site;
  const h = enemyHeading(sim, side, x, z);
  const fx = Math.sin(h);
  const fz = Math.cos(h);
  const put = (key: UnitKey, ahead: number, aside: number): Unit => {
    const spec = SPEC[key];
    const spot = findFreeSpot(
      sim.map, x + fx * ahead + fz * aside, z + fz * ahead - fx * aside,
      sim.map.navClass(spec.mobility, spec.amphibious), sim.unitList.filter((u) => u.onMap), spec.cls === 'infantry',
    );
    return sim.spawn(key, side, spot.x, spot.z, h);
  };
  const there = sim.unitList.filter((u) => u.side === side && Math.hypot(u.x - x, u.z - z) < r + 250).length;
  const lane = ((there % 5) - 2) * Math.min(90, r * 0.35);
  const vehicles: Unit[] = [];
  pkg.units.forEach((key, i) => {
    const cls = SPEC[key].cls;
    const rear = cls === 'truck' || cls === 'supply' || cls === 'mortar' || cls === 'artillery' || cls === 'ew';
    const side1 = lane + (i - (pkg.units.length - 1) / 2) * 34;
    vehicles.push(put(key, cls === 'infantry' ? r * 0.35 : rear ? -Math.min(260, r * 0.8) : Math.min(230, r * 0.6), side1));
  });
  pkg.passengers.forEach((key, i) => put(key, Math.min(200, r * 0.45), lane + (i - (pkg.passengers.length - 1) / 2) * 60));
  if (pkg.grouped) createGroup(sim, vehicles, `${++sim.sides[side].platoons}. pluton czołgów`);
}

/** What the defender has had time to prepare: a minefield across the way in and a position with sandbags. */
function prepare(sim: Sim, side: Side, o: Objective): void {
  const { x, z, r } = o.site;
  const h = enemyHeading(sim, side, x, z);
  const spot = (kind: 'mine' | 'dig', near: number, far: number): { x: number; z: number; a: number } | null => {
    for (let d = near; d <= far; d += 24) {
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
        const a = h + k * 0.17;
        const px = x + Math.sin(a) * d;
        const pz = z + Math.cos(a) * d;
        const c = sim.map.coverAt(px, pz);
        if (c === COVER.WATER || c === COVER.SHALLOW || c === COVER.BRIDGE || c === COVER.FOREST || (kind === 'dig' && c === COVER.ROAD)) continue;
        if (!groundForWork(sim, kind, px, pz)) continue;
        if (sim.unitList.some((u) => u.onMap && !u.isInfantry && Math.hypot(u.x - px, u.z - pz) < (kind === 'mine' ? FIELD.mineFront * 0.7 : 12))) continue;
        return { x: px, z: pz, a };
      }
    }
    return null;
  };
  const m = spot('mine', Math.min(330, r + 110), Math.min(330, r + 110) + 260);
  if (m) sim.mineFields.push({ id: sim.nextId++, side, x: m.x, z: m.z, heading: m.a, mines: FIELD.mines, knownTo: [side === 0, side === 1] });
  const w = spot('dig', Math.min(110, r * 0.5), r + 90);
  if (w) sim.works.push({ id: sim.nextId++, side, x: w.x, z: w.z, heading: w.a });
}

/** Once a second: waves, time won by the attacker, and the end of the battle. */
export function updateSiege(sim: Sim): void {
  const s = sim.siege;
  if (!s) return;
  const defender = (1 - s.attacker) as Side;
  const both = (own: string, foe: string) => {
    sim.message(s.attacker, own);
    sim.message(defender, foe);
  };
  if (s.startsAt > 0 && sim.time >= s.startsAt && sim.time < s.startsAt + 1) both('Natarcie ruszyło', 'Uwaga: natarcie nieprzyjaciela ruszyło');
  if (s.wave < SIEGE.wavesS.length && sim.time >= s.startsAt + SIEGE.wavesS[s.wave]!) {
    s.wave++;
    sendWave(sim, s.attacker, waveForce(sim, s.attacker), sim.time + 5);
    both(`Nadchodzi ${s.wave + 1}. rzut natarcia`, `Uwaga: ${s.wave + 1}. rzut natarcia nieprzyjaciela`);
  }
  for (const i of s.defended) {
    if (sim.objectives[i]!.owner !== s.attacker || s.taken.includes(i)) continue;
    s.taken.push(i);
    if (s.taken.length >= s.defended.length) continue;
    s.endsAt += SIEGE.extendS;
    both(`Czas natarcia wydłużony o ${SIEGE.extendS / 60} min`, `Natarcie zyskało ${SIEGE.extendS / 60} min`);
  }
  if (s.defended.every((i) => sim.objectives[i]!.owner === s.attacker)) {
    sim.winner = s.attacker;
    return;
  }
  if (sim.time < s.endsAt) return;
  const fighting = s.defended.some((i) => sim.objectives[i]!.contested);
  if (fighting && sim.time < s.endsAt + SIEGE.overtimeS) {
    if (!s.overtime) both('Dogrywka: walka o punkt trwa', 'Dogrywka: walka o punkt trwa');
    s.overtime = true;
    return;
  }
  sim.winner = defender;
}
