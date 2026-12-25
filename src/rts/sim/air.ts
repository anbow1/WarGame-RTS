// Occasional close air support: a ground-attack jet runs in from its own side of the map, lays a
// stick of bombs across the target point and leaves. Enemy AA guns in range shoot at it.

import { AIRSTRIKE, type AirstrikeSpec, type Faction, MISSION_JETS, type MissionJetId, type MissionJetSpec, type Round, type Side } from '../config';
import { PINNED } from './cover';
import { applyBlast } from './damage';
import { garrisonWindow } from './garrison';
import { JET_XP } from './experience';
import type { Sim } from './sim';

export interface Airstrike {
  id: number;
  side: Side;
  tx: number;
  tz: number;
  /** unit direction of the run */
  dx: number;
  dz: number;
  x: number;
  y: number;
  z: number;
  /** distance flown since the start of the run */
  flown: number;
  bombsLeft: number;
  /** bombs falling: position, velocity */
  falling: { x: number; y: number; z: number; vx: number; vy: number; vz: number }[];
  hp: number;
  shotDown: boolean;
  done: boolean;
  /** optional mission jet identifier for custom specs & rendering */
  aircraft?: MissionJetId;
}

const RUN_IN_M = 6000;
const ALT_M = 160;

/** Spawns an airstrike run onto `(x, z)` using the given spec (shared by skirmish and mission jets). */
export function spawnAirstrike(
  sim: Sim,
  side: Side,
  x: number,
  z: number,
  spec: AirstrikeSpec,
  aircraft?: MissionJetId,
): void {
  // run in from the friendly side, slightly angled so a line of vehicles on a road is crossed
  const base = side === 0 ? 0 : Math.PI;
  const a = base + (sim.rng.next() - 0.5) * 0.9;
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  sim.airstrikes.push({
    id: sim.nextId++, side, tx: x, tz: z, dx, dz,
    x: x - dx * RUN_IN_M, y: 0, z: z - dz * RUN_IN_M, flown: 0,
    bombsLeft: spec.bombs, falling: [], hp: 1, shotDown: false, done: false,
    ...(aircraft ? { aircraft } : {}),
  });
  sim.message(side, `${spec.aircraft}: w drodze`);
  sim.message(1 - side, 'Uwaga: lotnictwo nieprzyjaciela');
}

/** Requests a strike on (x, z) if the side can pay for it and the aircraft are ready. */
export function callAirstrike(sim: Sim, side: Side, x: number, z: number): boolean {
  const spec = AIRSTRIKE[sim.factions[side]];
  const st = sim.sides[side];
  if (st.points < spec.cost || sim.time < st.airReadyAt || sim.winner >= 0) return false;
  st.points -= spec.cost;
  st.airReadyAt = sim.time + spec.cooldown;
  spawnAirstrike(sim, side, x, z, spec);
  return true;
}

export function airstrikeReadyIn(sim: Sim, side: Side): number {
  return Math.max(0, sim.sides[side].airReadyAt - sim.time);
}

export function updateAirstrikes(sim: Sim, dt: number): void {
  for (const s of sim.airstrikes) updateStrike(sim, s, dt);
  sim.airstrikes = sim.airstrikes.filter((s) => !s.done);
}

function strikeSpec(sim: Sim, s: Airstrike): MissionJetSpec {
  return s.aircraft ? MISSION_JETS[s.aircraft] : AIRSTRIKE[sim.factions[s.side]];
}

function updateStrike(sim: Sim, s: Airstrike, dt: number): void {
  const spec = strikeSpec(sim, s);
  const v = spec.speed;
  if (!s.shotDown) {
    s.x += s.dx * v * dt;
    s.z += s.dz * v * dt;
    s.flown += v * dt;
    s.y = Math.max(sim.map.heightAt(s.x, s.z), 0) + ALT_M;
  } else {
    // going down in a shallow dive
    s.x += s.dx * v * 0.8 * dt;
    s.z += s.dz * v * 0.8 * dt;
    s.y -= 45 * dt;
    if (s.y <= sim.map.heightAt(s.x, s.z)) {
      sim.emit({ t: 'bomb', x: s.x, y: sim.map.heightAt(s.x, s.z), z: s.z });
      s.y = -1000;
    }
  }

  // bomb k is aimed at the target plus its place in the stick, so the middle of the stick lands on
  // the target; it is released when the throw over the actual drop height reaches its aim point
  if (!s.shotDown && s.bombsLeft > 0) {
    const k = spec.bombs - s.bombsLeft;
    const off = (k - (spec.bombs - 1) / 2) * spec.spacing;
    const ax = s.tx + s.dx * off;
    const az = s.tz + s.dz * off;
    const drop = Math.max(10, s.y - 2 - sim.map.heightAt(ax, az));
    const vh = v * 0.93;
    const throwM = vh * Math.sqrt((2 * drop) / 9.81);
    const ahead = (ax - s.x) * s.dx + (az - s.z) * s.dz;
    if (ahead <= throwM) {
      s.bombsLeft--;
      s.falling.push({ x: s.x, y: s.y - 2, z: s.z, vx: s.dx * vh, vy: 0, vz: s.dz * vh });
    }
  }

  for (const b of s.falling) {
    b.vy -= 9.81 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    const g = sim.map.heightAt(b.x, b.z);
    if (b.y <= g) {
      b.y = -1e9;
      sim.emit({ t: 'bomb', x: b.x, y: g, z: b.z });
      applyBlast(sim, b.x, g, b.z, strikeBombRound(sim, s), s.side, spec.pen);
    }
  }
  s.falling = s.falling.filter((b) => b.y > -1e8);

  if (!s.shotDown && !(spec.stealth && s.bombsLeft > 0)) groundFire(sim, s, dt, spec);
  if (s.flown > RUN_IN_M * 2 && s.falling.length === 0) s.done = true;
  if (s.shotDown && s.y < -500 && s.falling.length === 0) s.done = true;
}

/** Enemy AA guns and SAMs that can see the jet engage it; enough hits bring it down. */
function groundFire(sim: Sim, s: Airstrike, dt: number, spec: MissionJetSpec): void {
  for (const u of sim.unitList) {
    if (!u.onMap || u.side === s.side) continue;
    if (u.garrison >= 0 && u.suppression >= PINNED) continue;
    for (const w of u.weapons) {
      if ((w.spec.kind !== 'aagun' && w.spec.kind !== 'sam') || w.ammo <= 0) continue;
      const d = Math.hypot(s.x - u.x, s.y - u.y, s.z - u.z);
      if (d > w.spec.airRange) continue;
      const origin = u.garrison >= 0 ? garrisonWindow(sim, u.garrison, s.x, s.z, 0.6) : { x: u.x, y: u.y + 3, z: u.z };
      if (!sim.clearLine(origin.x, origin.y, origin.z, s.x, s.y, s.z, u.garrison)) continue;
      u.firedAt = sim.time;
      if (w.spec.kind === 'sam') {
        if (w.cooldown > 0) continue;
        w.ammo--;
        w.cooldown = w.spec.reload;
        sim.emit({ t: 'shot', x: origin.x, y: origin.y, z: origin.z, kind: 'sam', side: u.side, unitId: u.id });
        sim.emit({ t: 'tracer', x: origin.x, y: origin.y, z: origin.z, tx: s.x, ty: s.y, tz: s.z, delay: 0, side: u.side });
        const hitP = 0.65 * (1 - 0.45 * (d / w.spec.airRange));
        if (sim.rng.next() < hitP) s.hp -= 0.55;
      } else {
        if (sim.tick % 10 === 0) {
          w.ammo = Math.max(0, w.ammo - w.spec.burst);
          for (let i = 0; i < 3; i++) {
            sim.emit({ t: 'tracer', x: origin.x, y: origin.y, z: origin.z, tx: s.x + (sim.rng.next() - 0.5) * 60, ty: s.y + (sim.rng.next() - 0.5) * 30, tz: s.z + (sim.rng.next() - 0.5) * 60, delay: sim.rng.next() * 0.3, side: u.side });
          }
        }
        // AA guns wear down a low-flying jet crossing their envelope
        s.hp -= dt * 0.11 * (1 - d / w.spec.airRange);
      }
      if (s.hp <= 0) {
        s.shotDown = true;
        sim.mission?.creditAirKill(u);
        u.xp += JET_XP;
        sim.message(u.side, `Zestrzelono ${spec.aircraft}!`);
        sim.message(s.side, `${spec.aircraft} zestrzelony`);
        return;
      }
    }
  }
}

const makeBomb = (spec: AirstrikeSpec, label: string): Round => ({
  id: 'HE', label, v0: 0, k: 0, pen0: 120, penLossPerKm: 0,
  damage: 0.9, ricochetDeg: 90, blastRadius: spec.blastRadius, tracer: [1, 0.5, 0.2],
  effect: 'he', guided: false, lethalRadius: spec.lethalRadius,
});

const FACTION_BOMBS: Record<Faction, Round> = {
  nato: makeBomb(AIRSTRIKE.nato, 'Mk 82'),
  pl: makeBomb(AIRSTRIKE.pl, 'Mk 82'),
  ru: makeBomb(AIRSTRIKE.ru, 'OFAB-250'),
};

const JET_BOMBS: Record<MissionJetId, Round> = {
  f16: makeBomb(MISSION_JETS.f16, 'Mk 82'),
  f35: makeBomb(MISSION_JETS.f35, 'GBU-32'),
  su25: makeBomb(MISSION_JETS.su25, 'OFAB-250'),
};

function strikeBombRound(sim: Sim, s: Airstrike): Round {
  return s.aircraft ? JET_BOMBS[s.aircraft] : FACTION_BOMBS[sim.factions[s.side]];
}
