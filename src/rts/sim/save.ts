// Saving and loading a battle. The map is rebuilt from its seed; everything that changes in play is
// written as plain JSON: units (their specs, weapons and rounds as keys), battle groups, both
// sides, objectives, shots, shells and smoke in the air, air strikes, the random generator and
// the AI's plans. One save slot in the browser's local storage.

import { CAMPAIGN_LAYOUT } from '../campaign/campaignMap';
import { type MissionSaveData, MissionState } from '../campaign/mission';
import { campaignAiDifficulty } from '../campaign/missionUi';
import { missionById } from '../campaign/missions';
import type { Area, WestFaction } from '../campaign/types';
import { type Faction, type Round, type Side, SPEC, type UnitKey } from '../config';
import { GameMap } from '../map/gameMap';
import { AiCommander } from './ai';
import { packagesOf, resolveAlly } from './armies';
import type { BridgeSimState } from './bridges';
import type { DepotState } from './depots';
import { clampFuel } from './fuel';
import { BattleGroup } from './groups';
import { Projectile } from './projectiles';
import type { Siege } from './siege';
import type { StorageLike } from '../campaign/campaignSave';
import { Sim } from './sim';
import { Unit } from './unit';
import { parseWeather } from './weatherRules';

export const SAVE_KEY = 'zelazna-kurtyna-save';
const VERSION = 5;

export interface SaveMeta {
  seed: number;
  side: Side;
  factions: [Faction, Faction];
  /** Optional second western army on side 0; omitted when absent. */
  ally?: Faction;
  difficulty: number;
  /** wall-clock time of the save (ms) */
  savedAt: number;
  camera: { tx: number; tz: number; dist: number; yaw: number; tilt: number };
  mission?: { id: string; faction: WestFaction; difficulty?: 'normal' | 'hard'; timeLimit?: number; campaign?: boolean };
}

/** Builds the map matching a saved game (campaign layout for missions, else random seed). */
export function mapForSave(meta: SaveMeta): GameMap {
  return meta.mission ? new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT) : new GameMap(meta.seed);
}

export interface SaveData {
  version: number;
  meta: SaveMeta;
  sim: Record<string, unknown>;
  ai: ReturnType<AiCommander['saveState']>;
}

type Plain = Record<string, unknown>;

let rounds: Map<string, Round> | null = null;
/** Every round in the game by its label. */
function roundByLabel(label: string): Round {
  if (!rounds) {
    rounds = new Map();
    for (const spec of Object.values(SPEC)) for (const w of [...spec.weapons, ...(spec.pods ? [spec.pods] : [])]) for (const r of [w.round, w.roundSoft]) if (r) rounds.set(r.label, r);
  }
  const r = rounds.get(label);
  if (!r) throw new Error(`zapis: nieznany pocisk ${label}`);
  return r;
}

const UNIT_SKIP = new Set(['spec', 'key', 'id', 'side', 'weapons', 'pods', 'los']);

function saveUnit(u: Unit): Plain {
  const out: Plain = { id: u.id, key: u.key, side: u.side };
  for (const [k, v] of Object.entries(u)) if (!UNIT_SKIP.has(k)) out[k] = v;
  out.weapons = u.weapons.map((w) => ({ ...w, spec: undefined }));
  if (u.pods && u.pods.ammo < u.pods.spec.ammo) out.pods = u.pods.ammo;
  out.los = [...u.los];
  return out;
}

/** Unit keys renamed since older saves were written. */
const LEGACY_KEYS: Record<string, UnitKey> = { leo2pl: 'm1a2pl' };

function loadUnit(p: Plain): Unit {
  p = { ...p, key: LEGACY_KEYS[p.key as string] ?? p.key };
  const u = new Unit(p.id as number, p.key as UnitKey, p.side as Side, p.x as number, p.z as number, p.heading as number);
  for (const [k, v] of Object.entries(p)) if (!UNIT_SKIP.has(k)) (u as unknown as Plain)[k] = v;
  const ws = p.weapons as Plain[];
  u.weapons = u.spec.weapons.map((spec, i) => ({ spec, targetDepotId: '', ...(ws[i] as object) }) as Unit["weapons"][number]);
  if (u.pods && typeof p.pods === 'number') u.pods.ammo = Math.max(0, Math.min(u.pods.spec.ammo, p.pods));
  u.los = new Set(p.los as number[]);
  u.fuel = typeof p.fuel === 'number' && Number.isFinite(p.fuel) ? clampFuel(p.fuel) : 1;
  u.morale = typeof p.morale === 'number' && Number.isFinite(p.morale) ? Math.max(0, Math.min(1, p.morale)) : 1;
  u.surrendered = Boolean(p.surrendered);
  u.escaped = Boolean(p.escaped);
  return u;
}

export function saveGame(sim: Sim, ai: AiCommander, meta: SaveMeta): SaveData {
  const s: Plain = {
    time: sim.time, tick: sim.tick, nextId: sim.nextId, winner: sim.winner,
    secondAcc: sim.secondAcc, incomeAcc: sim.incomeAcc, rng: sim.rng.state,
    units: sim.unitList.map(saveUnit),
    groups: [...sim.groups.values()].map((g) => ({ ...g })),
    sides: sim.sides.map((st) => ({ ...st, queue: st.queue.map((q) => ({ pkg: q.pkg.id, eta: q.eta, entry: q.entry })) })),
    objectives: sim.objectives.map((o) => ({ owner: o.owner, control: o.control, contested: o.contested, ...(o.searchT ? { searchT: [...o.searchT] } : {}) })),
    projectiles: sim.projectiles.filter((p) => p.alive).map((p) => ({ ...p, round: p.round.label })),
    airstrikes: sim.airstrikes,
    drones: sim.drones,
    shells: sim.shells.map((sh) => ({ ...sh, round: sh.round ? sh.round.label : null })),
    smokes: sim.smokes,
    radarWarnAt: sim.radarWarnAt,
  };
  if (sim.weather !== 'storm') s.weather = sim.weather;
  if (sim.flares.length > 0) s.flares = sim.flares;
  if (sim.mineFields.length > 0) s.mineFields = sim.mineFields;
  if (sim.works.length > 0) s.works = sim.works;
  if (sim.bases) s.bases = { nests: sim.nests };
  if (sim.mission) s.mission = sim.mission.toPlain();
  if (sim.siege) s.siege = sim.siege;
  if (sim.area) s.area = sim.area;
  const buildings = sim.buildings
    .map((b, i) => (b.wrecked || b.hp < b.maxHp || b.garrisonMask ? { i, hp: b.hp, wrecked: b.wrecked, ...(b.garrisonMask ? { garrisonMask: b.garrisonMask } : {}) } : null))
    .filter(Boolean);
  if (buildings.length > 0) s.buildings = buildings;
  if (sim.depots.length > 0) {
    s.depots = sim.depots.map((d) => ({
      ...d,
      knownTo: [...d.knownTo],
      ...(d.secondaryTimes ? { secondaryTimes: [...d.secondaryTimes] } : {}),
    }));
  }
  if (sim.bridges.length > 0) {
    s.bridges = sim.bridges.map((b) => ({ ...b }));
  }
  return { version: VERSION, meta, sim: JSON.parse(JSON.stringify(s)) as Plain, ai: ai.saveState() };
}

/** Rebuilds the battle on `map` (made from the saved seed). */
export function loadGame(data: SaveData, map: GameMap): { sim: Sim; ai: AiCommander } {
  if (data.version !== VERSION && data.version !== 4) throw new Error('zapis z innej wersji gry');
  const factions = data.meta.factions;
  if (!Array.isArray(factions) || factions.length !== 2) throw new Error('zapis z innej wersji gry (brak frakcji)');
  const s = data.sim;
  const missionId = data.meta.mission?.id ?? (s.mission as MissionSaveData | undefined)?.defId;
  const missionDef = missionId ? missionById(missionId) : undefined;
  if (missionId && !missionDef) throw new Error(`zapis: nieznana misja ${missionId}`);
  const sim = new Sim(map, 1, factions, missionDef);
  if (s.mission) sim.mission = MissionState.fromPlain(s.mission as MissionSaveData);
  if (!sim.mission && data.meta.ally) sim.ally = resolveAlly(factions[0], data.meta.ally);
  if (s.area) sim.area = s.area as Area;
  else if (missionDef) sim.area = { ...missionDef.area };
  if (s.siege) sim.siege = structuredClone(s.siege) as Siege;
  sim.rng.state = s.rng as number;
  sim.time = s.time as number;
  sim.tick = s.tick as number;
  sim.nextId = s.nextId as number;
  sim.winner = s.winner as number;
  sim.secondAcc = s.secondAcc as number;
  sim.incomeAcc = s.incomeAcc as number;
  for (const p of s.units as Plain[]) {
    const u = loadUnit(p);
    sim.units.set(u.id, u);
    sim.unitList.push(u);
  }
  for (const p of s.groups as Plain[]) {
    const g = new BattleGroup(p.id as number, p.side as number, p.name as string);
    for (const [k, v] of Object.entries(p)) if (k !== 'id' && k !== 'side' && k !== 'name') (g as unknown as Plain)[k] = v;
    sim.groups.set(g.id, g);
  }
  (s.sides as Plain[]).forEach((p, i) => {
    const st = sim.sides[i]!;
    Object.assign(st, p);
    st.haulLost = typeof p.haulLost === 'number' && Number.isFinite(p.haulLost) ? p.haulLost : 0;
    st.haulLostReadyAt = typeof p.haulLostReadyAt === 'number' && Number.isFinite(p.haulLostReadyAt) ? p.haulLostReadyAt : 0;
    st.queue = (p.queue as { pkg: string; eta: number; entry: number }[]).map((q) => ({
      pkg: packagesOf(sim, i as Side).find((k) => k.id === q.pkg)!, eta: q.eta, entry: q.entry,
    })).filter((q) => q.pkg);
  });
  (s.objectives as Plain[]).forEach((p, i) => {
    const o = sim.objectives[i];
    if (o) Object.assign(o, p);
  });
  for (const p of s.projectiles as Plain[]) {
    const pr = new Projectile(p.id as number, roundByLabel(p.round as string), p.shooterId as number, p.side as number,
      p.x as number, p.y as number, p.z as number, p.vx as number, p.vy as number, p.vz as number,
      p.targetId as number, p.guided as boolean, p.maxRange as number);
    Object.assign(pr, { px: p.px, py: p.py, pz: p.pz, flown: p.flown, age: p.age, alive: true, targetDepotId: (p.targetDepotId as string | undefined) ?? '', spot: p.spot ?? null });
    sim.projectiles.push(pr);
  }
  sim.airstrikes = s.airstrikes as Sim['airstrikes'];
  sim.drones = (s.drones as Sim['drones'] | undefined) ?? [];
  sim.shells = (s.shells as Plain[]).map((p) => ({ ...p, round: p.round ? roundByLabel(p.round as string) : null }) as Sim['shells'][number]);
  sim.smokes = s.smokes as Sim['smokes'];
  sim.setWeather(parseWeather(s.weather as string | undefined));
  sim.flares = (s.flares as Sim['flares'] | undefined) ?? [];
  sim.mineFields = (s.mineFields as Sim['mineFields'] | undefined) ?? [];
  sim.works = (s.works as Sim['works'] | undefined) ?? [];
  const bases = s.bases as { nests?: Sim['nests'] } | undefined;
  sim.bases = bases !== undefined;
  sim.nests = bases?.nests ?? [];
  if (Array.isArray(s.radarWarnAt)) {
    sim.radarWarnAt = [Number(s.radarWarnAt[0] ?? -100), Number(s.radarWarnAt[1] ?? -100)];
  }
  if (Array.isArray(s.buildings)) {
    for (const entry of s.buildings as { i: number; hp: number; wrecked: boolean; garrisonMask?: number }[]) {
      const b = sim.buildings[entry.i];
      if (b) {
        b.hp = entry.hp;
        b.wrecked = Boolean(entry.wrecked);
        if (entry.garrisonMask) b.garrisonMask = entry.garrisonMask;
      }
    }
  }
  if (Array.isArray(s.depots)) {
    sim.depots = (s.depots as DepotState[]).map((d) => ({
      ...d,
      knownTo: [Boolean(d.knownTo?.[0]), Boolean(d.knownTo?.[1])],
      ...(d.secondaryTimes ? { secondaryTimes: [...d.secondaryTimes] } : {}),
    }));
  }
  if (Array.isArray(s.bridges)) {
    sim.bridges = (s.bridges as BridgeSimState[]).map((b) => ({ ...b }));
    sim.invalidateNavCache();
  } else {
    sim.bridges = [];
  }
  const aiDifficulty = data.meta.mission?.difficulty
    ? campaignAiDifficulty(data.meta.mission.difficulty)
    : data.meta.difficulty;
  const ai = new AiCommander((1 - data.meta.side) as Side, aiDifficulty);
  ai.loadState(data.ai);
  return { sim, ai };
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function storeSave(data: SaveData, storage = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function readSave(storage = browserStorage()): SaveData | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as SaveData;
    return d.version === VERSION || d.version === 4 ? d : null;
  } catch {
    return null;
  }
}
