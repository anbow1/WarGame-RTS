// Campaign persistence, survivor extraction, scoring, refit economy, and minimum-force floors.

import { type Faction, PACKAGES, type Package, type Side, SPEC, type UnitKey } from '../config';
import { dilutedXp, MISSION_XP, rankOf } from '../sim/experience';
import { clampFuel, specUsesFuel, usesFuel } from '../sim/fuel';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { CAMPAIGN_POINTS, CAMPAIGN_ROLE_COST, campaignMissions } from './missions';
import { PLAYER_PKG, factionOnSide } from './roles';
import type {
  CampaignDifficulty,
  CampaignId,
  CampaignPhase,
  CampaignPointsBreakdown,
  CampaignSave,
  CampaignSnapshot,
  CarriedUnit,
  DepotKind,
  EnemySupply,
  FloorRole,
  MissionDef,
  PlayerRole,
  WestFaction,
} from './types';

export const ENEMY_SUPPLY_DROP_FACTOR = 0.6;

function defaultEnemySupply(): EnemySupply {
  return { ammo: 1, fuel: 1 };
}

/** Lowers the matching enemy supply factor by 40% (multiplies by 0.6) for a destroyed depot. */
export function applyDestroyedDepotSupply(supply: EnemySupply, kind: DepotKind): EnemySupply {
  const next: EnemySupply = { ammo: supply.ammo, fuel: supply.fuel };
  if (kind === 'ammo') next.ammo = Number((next.ammo * ENEMY_SUPPLY_DROP_FACTOR).toFixed(6));
  else if (kind === 'fuel') next.fuel = Number((next.fuel * ENEMY_SUPPLY_DROP_FACTOR).toFixed(6));
  return next;
}

export const CAMPAIGN_SAVE_KEY = 'zelazna-kurtyna-campaign-save';
/** Each campaign keeps its own save, so starting one does not wipe out the other. */
export const CAMPAIGN_SAVE_KEYS: Record<CampaignId, string> = { west: CAMPAIGN_SAVE_KEY, east: 'zelazna-kurtyna-campaign-save-ru' };
export const CAMPAIGN_SAVE_VERSION = 2;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const LEGACY_KEYS: Record<string, UnitKey> = { leo2pl: 'm1a2pl' };

function normalizeUnitKey(raw: unknown): UnitKey | null {
  if (typeof raw !== 'string') return null;
  const mapped = (LEGACY_KEYS[raw] ?? raw) as UnitKey;
  return mapped in SPEC ? mapped : null;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function makeFreshCarriedUnit(id: string, key: UnitKey, carrierIndex?: number): CarriedUnit {
  const spec = SPEC[key];
  const isInf = spec.cls === 'infantry';
  const unit: CarriedUnit = {
    id,
    key,
    hp: spec.hp,
    men: isInf ? spec.hp : 1,
    ammo: spec.weapons.map((w) => w.ammo),
    fuel: null,
    xp: null,
  };
  if (!isInf) {
    unit.immobilized = false;
    unit.gunDamaged = false;
  }
  if (spec.smoke !== undefined) unit.smokeLeft = spec.smoke;
  if (spec.aps !== undefined) unit.apsLeft = spec.aps.charges;
  if (spec.supply !== undefined) unit.supplyLeft = spec.supply;
  if (spec.reconDrones !== undefined) unit.reconDrones = spec.reconDrones;
  if (spec.fpvDrones !== undefined) unit.fpvDrones = spec.fpvDrones;
  if (carrierIndex !== undefined) unit.carrierIndex = carrierIndex;
  return unit;
}

function cloneCarriedUnit(u: CarriedUnit): CarriedUnit {
  return {
    ...u,
    ammo: [...u.ammo],
  };
}

function cloneSnapshot(s: CampaignSnapshot): CampaignSnapshot {
  return {
    missionIndex: s.missionIndex,
    points: s.points,
    survivors: s.survivors.map(cloneCarriedUnit),
    effects: JSON.parse(JSON.stringify(s.effects ?? {})) as Record<string, unknown>,
    completedMissions: [...s.completedMissions],
    phase: s.phase,
    enemySupply: {
      ammo: s.enemySupply?.ammo ?? 1,
      fuel: s.enemySupply?.fuel ?? 1,
    },
  };
}

function nextSeqFromUnits(units: readonly CarriedUnit[]): number {
  let maxSeq = 0;
  for (const u of units) {
    const m = /^u(\d+)$/.exec(u.id);
    if (m) {
      const n = Number.parseInt(m[1]!, 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}

function migrateCarriedUnit(raw: unknown, fallbackId: string): CarriedUnit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const key = normalizeUnitKey(r.key);
  if (!key) return null;
  const spec = SPEC[key];
  const isInf = spec.cls === 'infantry';
  const rawHp = typeof r.hp === 'number' && Number.isFinite(r.hp) ? r.hp : spec.hp;
  const hp = isInf ? spec.hp : Math.max(0.05, Math.min(spec.hp, rawHp));
  const rawMen = typeof r.men === 'number' && Number.isFinite(r.men) ? Math.round(r.men) : spec.hp;
  const men = isInf ? Math.max(1, Math.min(spec.hp, rawMen)) : 1;
  const rawAmmo = Array.isArray(r.ammo) ? r.ammo : [];
  const ammo = spec.weapons.map((w, i) => {
    const v = rawAmmo[i];
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(w.ammo, v)) : w.ammo;
  });
  const out: CarriedUnit = {
    id: typeof r.id === 'string' && r.id.length > 0 ? r.id : fallbackId,
    key,
    hp,
    men,
    ammo,
    fuel: specUsesFuel(spec) && typeof r.fuel === 'number' && Number.isFinite(r.fuel) ? clampFuel(r.fuel) : null,
    xp: typeof r.xp === 'number' && Number.isFinite(r.xp) ? Math.max(0, r.xp) : null,
  };
  if (r.promoted === true) out.promoted = true;
  if (!isInf) {
    out.immobilized = Boolean(r.immobilized);
    out.gunDamaged = Boolean(r.gunDamaged);
  }
  if (spec.smoke !== undefined) {
    out.smokeLeft = typeof r.smokeLeft === 'number' && Number.isFinite(r.smokeLeft) ? r.smokeLeft : spec.smoke;
  }
  if (spec.aps !== undefined) {
    out.apsLeft = typeof r.apsLeft === 'number' && Number.isFinite(r.apsLeft) ? r.apsLeft : spec.aps.charges;
  }
  if (spec.supply !== undefined) {
    out.supplyLeft = typeof r.supplyLeft === 'number' && Number.isFinite(r.supplyLeft) ? r.supplyLeft : spec.supply;
  }
  if (spec.reconDrones !== undefined) {
    out.reconDrones = typeof r.reconDrones === 'number' && Number.isFinite(r.reconDrones) ? r.reconDrones : spec.reconDrones;
  }
  if (spec.fpvDrones !== undefined) {
    out.fpvDrones = typeof r.fpvDrones === 'number' && Number.isFinite(r.fpvDrones) ? r.fpvDrones : spec.fpvDrones;
  }
  if (typeof r.carrierIndex === 'number' && Number.isInteger(r.carrierIndex) && r.carrierIndex >= 0) {
    out.carrierIndex = r.carrierIndex;
  }
  return out;
}

function migrateSnapshot(raw: unknown, fallbackPhase: CampaignPhase): CampaignSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const missionIndex = typeof r.missionIndex === 'number' && Number.isInteger(r.missionIndex) && r.missionIndex >= 1 ? r.missionIndex : 1;
  const points = typeof r.points === 'number' && Number.isFinite(r.points) ? Math.max(0, Math.round(r.points)) : 0;
  const rawUnits = Array.isArray(r.survivors) ? r.survivors : [];
  const survivors: CarriedUnit[] = [];
  rawUnits.forEach((u, idx) => {
    const m = migrateCarriedUnit(u, `u${idx + 1}`);
    if (m) survivors.push(m);
  });
  const effects = r.effects && typeof r.effects === 'object' && !Array.isArray(r.effects)
    ? (JSON.parse(JSON.stringify(r.effects)) as Record<string, unknown>)
    : {};
  const completedMissions = Array.isArray(r.completedMissions)
    ? r.completedMissions.filter((id): id is string => typeof id === 'string')
    : [];
  const phase: CampaignPhase =
    r.phase === 'briefing' || r.phase === 'refit' || r.phase === 'complete' ? r.phase : fallbackPhase;
  const rawSupply = r.enemySupply && typeof r.enemySupply === 'object' ? (r.enemySupply as Record<string, unknown>) : null;
  const enemySupply: EnemySupply = {
    ammo: rawSupply && typeof rawSupply.ammo === 'number' && Number.isFinite(rawSupply.ammo) && rawSupply.ammo >= 0 ? rawSupply.ammo : 1,
    fuel: rawSupply && typeof rawSupply.fuel === 'number' && Number.isFinite(rawSupply.fuel) && rawSupply.fuel >= 0 ? rawSupply.fuel : 1,
  };
  return { missionIndex, points, survivors, effects, completedMissions, phase, enemySupply };
}

/** Upgrades a v1 or v2 campaign save object to the current CampaignSave format, or returns null if invalid. */
export function migrateCampaignSave(raw: unknown): CampaignSave | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 && r.version !== CAMPAIGN_SAVE_VERSION) return null;
  const faction = r.faction === 'pl' || r.faction === 'nato' ? r.faction : null;
  if (!faction) return null;
  const campaign: CampaignId = r.campaign === 'east' ? 'east' : 'west';
  const missions = campaignMissions(campaign);
  const difficulty: CampaignDifficulty = r.difficulty === 'hard' ? 'hard' : 'normal';
  const missionIndex = typeof r.missionIndex === 'number' && Number.isInteger(r.missionIndex) && r.missionIndex >= 1 ? r.missionIndex : 1;
  const fallbackPhase: CampaignPhase =
    missionIndex > missions.length ? 'complete' : missionIndex === 1 ? 'briefing' : 'refit';
  const snap = migrateSnapshot(r, fallbackPhase);
  if (!snap) return null;
  if (snap.phase === 'complete' && missions.some((m) => m.index === snap.missionIndex)) {
    snap.phase = 'refit';
  }
  const preSnap = migrateSnapshot(r.preMissionSnapshot, 'briefing') ?? cloneSnapshot(snap);
  const nextUnitSeq =
    typeof r.nextUnitSeq === 'number' && Number.isInteger(r.nextUnitSeq) && r.nextUnitSeq >= 1
      ? Math.max(r.nextUnitSeq, nextSeqFromUnits(snap.survivors), nextSeqFromUnits(preSnap.survivors))
      : Math.max(nextSeqFromUnits(snap.survivors), nextSeqFromUnits(preSnap.survivors));

  const save: CampaignSave = {
    version: CAMPAIGN_SAVE_VERSION,
    campaign,
    faction,
    difficulty,
    ...snap,
    nextUnitSeq,
    preMissionSnapshot: preSnap,
  };
  if (r.lastSummary && typeof r.lastSummary === 'object') {
    const ls = r.lastSummary as Record<string, unknown>;
    if (typeof ls.missionId === 'string' && ls.pointsEarned && typeof ls.pointsEarned === 'object') {
      const pe = ls.pointsEarned as Record<string, unknown>;
      save.lastSummary = {
        missionId: ls.missionId,
        pointsEarned: {
          win: Number(pe.win ?? 0),
          secondary: Number(pe.secondary ?? 0),
          secondaryDone: Number(pe.secondaryDone ?? 0),
          noVehicleLosses: Number(pe.noVehicleLosses ?? 0),
          ...(Number(pe.escortBonus ?? 0) > 0
            ? { escortBonus: Number(pe.escortBonus), escortExtraCount: Number(pe.escortExtraCount ?? 0) }
            : {}),
          total: Number(pe.total ?? 0),
        },
        carriedCount: Number(ls.carriedCount ?? snap.survivors.length),
        ...(ls.supplyChanged && typeof ls.supplyChanged === 'object'
          ? {
              supplyChanged: {
                ...(Boolean((ls.supplyChanged as Record<string, unknown>).ammo) ? { ammo: true } : {}),
                ...(Boolean((ls.supplyChanged as Record<string, unknown>).fuel) ? { fuel: true } : {}),
              },
            }
          : {}),
        ...(Number(ls.supplyDropPct ?? 0) > 0 ? { supplyDropPct: Number(ls.supplyDropPct) } : {}),
      };
    }
  }
  return save;
}

export function readCampaignSave(storage = defaultStorage(), id: CampaignId = 'west'): CampaignSave | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CAMPAIGN_SAVE_KEYS[id]);
    if (!raw) return null;
    const save = migrateCampaignSave(JSON.parse(raw));
    return save?.campaign === id ? save : null;
  } catch {
    return null;
  }
}

export function storeCampaignSave(save: CampaignSave, storage = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CAMPAIGN_SAVE_KEYS[save.campaign], JSON.stringify({ ...save, version: CAMPAIGN_SAVE_VERSION }));
    return true;
  } catch {
    return false;
  }
}

export function clearCampaignSave(storage = defaultStorage(), id: CampaignId = 'west'): void {
  if (!storage || !storage.removeItem) return;
  try {
    storage.removeItem(CAMPAIGN_SAVE_KEYS[id]);
  } catch {
    // ignore storage errors
  }
}

/** `faction` is the western side: the player's own in the west campaign, the opponent in the east one. */
export function createNewCampaign(faction: WestFaction, difficulty: CampaignDifficulty, campaign: CampaignId = 'west'): CampaignSave {
  const initial: CampaignSnapshot = {
    missionIndex: 1,
    points: 0,
    survivors: [],
    effects: {},
    completedMissions: [],
    phase: 'briefing',
    enemySupply: defaultEnemySupply(),
  };
  return {
    version: CAMPAIGN_SAVE_VERSION,
    campaign,
    faction,
    difficulty,
    ...cloneSnapshot(initial),
    nextUnitSeq: 1,
    preMissionSnapshot: cloneSnapshot(initial),
  };
}

/** Captures the current campaign state as the retry checkpoint before a mission starts. */
export function commitPreMissionSnapshot(save: CampaignSave): void {
  save.preMissionSnapshot = cloneSnapshot(save);
}

/** Restores the exact pre-mission snapshot (used when retrying a mission after defeat). */
export function restorePreMissionSnapshot(save: CampaignSave): CampaignSave {
  const snap = cloneSnapshot(save.preMissionSnapshot);
  save.missionIndex = snap.missionIndex;
  save.points = snap.points;
  save.survivors = snap.survivors;
  save.effects = snap.effects;
  save.completedMissions = snap.completedMissions;
  save.phase = snap.phase;
  save.enemySupply = snap.enemySupply;
  save.nextUnitSeq = Math.max(save.nextUnitSeq, nextSeqFromUnits(save.survivors));
  return save;
}

/** Extracts surviving player units from `sim`, preserving hp, ammo, men, carrier links and experience (`missionXp` added). */
export function extractSurvivors(
  sim: Sim,
  side: Side,
  startSeq = 1,
  excludeIds?: ReadonlySet<number>,
  missionXp = 0,
): { survivors: CarriedUnit[]; nextSeq: number } {
  const alive = sim.unitList.filter((u) => u.alive && u.side === side && !u.aiControlled && (!excludeIds || !excludeIds.has(u.id)));
  const indexByUnitId = new Map<number, number>();
  alive.forEach((u, idx) => indexByUnitId.set(u.id, idx));

  let seq = startSeq;
  const survivors: CarriedUnit[] = alive.map((u: Unit) => {
    const isInf = u.isInfantry;
    const xp = Number((u.xp + missionXp).toFixed(2));
    const cu: CarriedUnit = {
      id: `u${seq++}`,
      key: u.key,
      hp: isInf ? u.spec.hp : Math.max(0.05, Math.min(u.spec.hp, Number(u.hp.toFixed(4)))),
      men: isInf ? Math.max(1, u.men) : 1,
      ammo: u.weapons.map((w) => w.ammo),
      fuel: usesFuel(u) ? clampFuel(Number(u.fuel.toFixed(4))) : null,
      xp: xp > 0 ? xp : null,
      ...(rankOf(xp) > u.rank ? { promoted: true } : {}),
    };
    if (!isInf) {
      cu.immobilized = u.immobilized;
      cu.gunDamaged = u.gunDamaged;
    }
    if (u.spec.smoke !== undefined) cu.smokeLeft = u.smokeLeft;
    if (u.spec.aps !== undefined) cu.apsLeft = u.apsLeft;
    if (u.spec.supply !== undefined) cu.supplyLeft = Math.round(u.supplyLeft);
    if (u.spec.reconDrones !== undefined) cu.reconDrones = u.reconDrones;
    if (u.spec.fpvDrones !== undefined) cu.fpvDrones = u.fpvDrones;
    if (u.carrierId >= 0) {
      const ci = indexByUnitId.get(u.carrierId);
      if (ci !== undefined) cu.carrierIndex = ci;
    }
    return cu;
  });
  return { survivors, nextSeq: seq };
}

export function countPlayerVehicleLosses(sim: Sim, playerSide: Side, startVehicleIds: readonly number[]): number {
  const startVehSet = new Set(startVehicleIds);
  let deadVehicles = 0;
  for (const id of startVehicleIds) {
    const u = sim.units.get(id);
    if (!u || !u.alive) deadVehicles++;
  }
  for (const u of sim.unitList) {
    if (u.side === playerSide && !u.isInfantry && !u.alive && !startVehSet.has(u.id)) {
      deadVehicles++;
    }
  }
  return deadVehicles;
}

export function computeMissionPoints(
  def: MissionDef,
  objectives: readonly { id: string; status: string }[],
  result: -1 | 0 | 1,
  vehicleLosses: number,
  escortExtraCount = 0,
  bonusPerExtra = 0,
): CampaignPointsBreakdown {
  if (result !== 1) {
    return { win: 0, secondary: 0, secondaryDone: 0, noVehicleLosses: 0, total: 0 };
  }
  const win = CAMPAIGN_POINTS.win;
  let secondaryDone = 0;
  for (const objDef of def.objectives) {
    if (objDef.primary) continue;
    const prog = objectives.find((o) => o.id === objDef.id);
    if (prog?.status === 'done') secondaryDone++;
  }
  const secondary = secondaryDone * CAMPAIGN_POINTS.secondaryObjective;
  const hasPreserveDone = def.objectives.some(
    (o) => o.kind === 'preserve' && objectives.find((p) => p.id === o.id)?.status === 'done',
  );
  const noVehicleLosses = hasPreserveDone && vehicleLosses === 0 ? CAMPAIGN_POINTS.noVehicleLossesBonus : 0;
  const escortBonus = escortExtraCount > 0 && bonusPerExtra > 0 ? escortExtraCount * bonusPerExtra : 0;
  return {
    win,
    secondary,
    secondaryDone,
    noVehicleLosses,
    ...(escortBonus > 0 ? { escortBonus, escortExtraCount } : {}),
    total: win + secondary + noVehicleLosses + escortBonus,
  };
}

export function recordMissionVictory(
  save: CampaignSave,
  def: MissionDef,
  sim: Sim,
  objectives: readonly { id: string; status: string }[],
  startVehicleIds: readonly number[],
): { save: CampaignSave; pointsEarned: CampaignPointsBreakdown; survivors: CarriedUnit[]; supplyChanged: { ammo: boolean; fuel: boolean } } {
  const vehicleLosses = countPlayerVehicleLosses(sim, def.playerSide, startVehicleIds);
  const primaryEscort = def.objectives.find((o) => o.primary && o.kind === 'escort');
  const extraEscortCount =
    sim.mission?.convoy && primaryEscort && primaryEscort.kind === 'escort'
      ? Math.max(0, sim.mission.convoy.arrivedIds.length - primaryEscort.required)
      : 0;
  const bonusPerExtra = def.convoy?.bonusPerExtra ?? 0;
  const pointsEarned = computeMissionPoints(def, objectives, 1, vehicleLosses, extraEscortCount, bonusPerExtra);
  const convoyExclude = sim.mission?.convoy ? new Set(sim.mission.convoy.truckIds) : undefined;
  const { survivors, nextSeq } = extractSurvivors(sim, def.playerSide, save.nextUnitSeq, convoyExclude, MISSION_XP);
  save.nextUnitSeq = nextSeq;
  save.points += pointsEarned.total;
  // those who sat this one out come back (they carry nobody, and the places in the list before them stay the same)
  survivors.push(...splitLeftBehind(def, save.survivors).behind);
  save.survivors = survivors;
  if (!save.completedMissions.includes(def.id)) {
    save.completedMissions.push(def.id);
  }
  const prevSupply = save.enemySupply ?? defaultEnemySupply();
  let nextSupply: EnemySupply = { ammo: prevSupply.ammo, fuel: prevSupply.fuel };
  const supplyDefById = new Map((def.depots ?? []).map((d) => [d.id, d]));
  for (const d of sim.depots) {
    if (!d.destroyed) continue;
    if (!(d.campaignSupply || supplyDefById.get(d.id)?.campaignSupply)) continue;
    if (d.kind === 'ammo' || d.kind === 'fuel') nextSupply = applyDestroyedDepotSupply(nextSupply, d.kind);
  }
  // trucks that got through feed the enemy in the missions to come
  const column = sim.mission?.enemyColumn;
  const share = def.enemyColumn?.supply;
  let supplyDropPct: number | undefined;
  if (column && share) {
    const level = Math.min(1, share.none + ((1 - share.none) * column.through) / share.fullAt);
    nextSupply = { ammo: Number((prevSupply.ammo * level).toFixed(6)), fuel: Number((prevSupply.fuel * level).toFixed(6)) };
    supplyDropPct = Math.round((1 - level) * 100);
  }
  save.enemySupply = nextSupply;
  const ammoChanged = nextSupply.ammo < prevSupply.ammo;
  const fuelChanged = nextSupply.fuel < prevSupply.fuel;
  const supplyChanged = { ammo: ammoChanged, fuel: fuelChanged };
  save.missionIndex = def.index + 1;
  const hasNext = campaignMissions(save.campaign).some((m) => m.index === save.missionIndex);
  save.phase = hasNext ? 'refit' : 'complete';
  save.lastSummary = {
    missionId: def.id,
    pointsEarned,
    carriedCount: survivors.length,
    ...(ammoChanged || fuelChanged
      ? { supplyChanged: { ...(ammoChanged ? { ammo: true } : {}), ...(fuelChanged ? { fuel: true } : {}) } }
      : {}),
    ...(supplyDropPct ? { supplyDropPct } : {}),
  };
  return { save, pointsEarned, survivors, supplyChanged };
}

// --- Refit economy ----------------------------------------------------------------------------

export function vehicleRepairCost(u: CarriedUnit): number {
  const spec = SPEC[u.key];
  if (spec.cls === 'infantry') return 0;
  const missingRatio = Math.max(0, 1 - u.hp / spec.hp);
  const needsCrit = Boolean(u.immobilized || u.gunDamaged);
  if (missingRatio <= 1e-6 && !needsCrit) return 0;
  const cost = Math.ceil(missingRatio * CAMPAIGN_POINTS.repairFullCost);
  return needsCrit ? Math.max(CAMPAIGN_POINTS.repairCriticalMinCost, cost) : cost;
}

export function infantryRefillCost(u: CarriedUnit): number {
  const spec = SPEC[u.key];
  if (spec.cls !== 'infantry') return 0;
  const missing = Math.max(0, spec.hp - u.men);
  return missing * CAMPAIGN_POINTS.infantryPerManCost;
}

export function needsRearm(u: CarriedUnit): boolean {
  const spec = SPEC[u.key];
  for (let i = 0; i < spec.weapons.length; i++) {
    const w = spec.weapons[i]!;
    if (w.ammo < 9999 && (u.ammo[i] ?? w.ammo) < w.ammo) return true;
  }
  if (spec.smoke !== undefined && (u.smokeLeft ?? spec.smoke) < spec.smoke) return true;
  if (spec.aps !== undefined && (u.apsLeft ?? spec.aps.charges) < spec.aps.charges) return true;
  if (spec.supply !== undefined && (u.supplyLeft ?? spec.supply) < spec.supply) return true;
  if (spec.reconDrones !== undefined && (u.reconDrones ?? spec.reconDrones) < spec.reconDrones) return true;
  if (spec.fpvDrones !== undefined && (u.fpvDrones ?? spec.fpvDrones) < spec.fpvDrones) return true;
  return false;
}

export function unitRearmCost(u: CarriedUnit): number {
  return needsRearm(u) ? CAMPAIGN_POINTS.rearmCost : 0;
}

export function repairUnit(save: CampaignSave, unitId: string): { ok: boolean; cost: number } {
  const u = save.survivors.find((x) => x.id === unitId);
  if (!u) return { ok: false, cost: 0 };
  const cost = vehicleRepairCost(u);
  if (cost <= 0 || save.points < cost) return { ok: false, cost };
  save.points -= cost;
  u.hp = SPEC[u.key].hp;
  u.immobilized = false;
  u.gunDamaged = false;
  return { ok: true, cost };
}

export function refillUnit(save: CampaignSave, unitId: string): { ok: boolean; cost: number } {
  const u = save.survivors.find((x) => x.id === unitId);
  if (!u) return { ok: false, cost: 0 };
  const cost = infantryRefillCost(u);
  if (cost <= 0 || save.points < cost) return { ok: false, cost };
  save.points -= cost;
  u.xp = dilutedXp(u.xp, u.men, SPEC[u.key].hp);
  u.men = SPEC[u.key].hp;
  return { ok: true, cost };
}

export function rearmUnit(save: CampaignSave, unitId: string): { ok: boolean; cost: number } {
  const u = save.survivors.find((x) => x.id === unitId);
  if (!u || !needsRearm(u)) return { ok: false, cost: 0 };
  const cost = unitRearmCost(u);
  if (save.points < cost) return { ok: false, cost };
  save.points -= cost;
  const spec = SPEC[u.key];
  u.ammo = spec.weapons.map((w) => w.ammo);
  if (spec.smoke !== undefined) u.smokeLeft = spec.smoke;
  if (spec.aps !== undefined) u.apsLeft = spec.aps.charges;
  if (spec.supply !== undefined) u.supplyLeft = spec.supply;
  if (spec.reconDrones !== undefined) u.reconDrones = spec.reconDrones;
  if (spec.fpvDrones !== undefined) u.fpvDrones = spec.fpvDrones;
  return { ok: true, cost };
}

export function rearmAllUnits(save: CampaignSave): number {
  let count = 0;
  for (const u of save.survivors) {
    if (needsRearm(u) && rearmUnit(save, u.id).ok) count++;
  }
  return count;
}

export function refitPackagesForMission(
  def: MissionDef,
  west: WestFaction,
): { role: PlayerRole; pkg: Package; cost: number }[] {
  const out: { role: PlayerRole; pkg: Package; cost: number }[] = [];
  for (const role of def.player.roles) {
    const pkgId = PLAYER_PKG[role][factionOnSide(def.playerSide, west)];
    const pkg = PACKAGES.find((p) => p.id === pkgId);
    if (!pkg) continue;
    out.push({ role, pkg, cost: CAMPAIGN_ROLE_COST[role] });
  }
  return out;
}

export function buyRefitPackage(
  save: CampaignSave,
  def: MissionDef,
  role: PlayerRole,
): { ok: boolean; cost: number; added: CarriedUnit[] } {
  if (!def.player.roles.includes(role)) return { ok: false, cost: 0, added: [] };
  const pkgId = PLAYER_PKG[role][factionOnSide(def.playerSide, save.faction)];
  const pkg = PACKAGES.find((p) => p.id === pkgId);
  if (!pkg) return { ok: false, cost: 0, added: [] };
  const cost = CAMPAIGN_ROLE_COST[role];
  if (save.points < cost) return { ok: false, cost, added: [] };

  save.points -= cost;
  const added: CarriedUnit[] = [];
  const startIdx = save.survivors.length;
  for (const uKey of pkg.units) {
    const cu = makeFreshCarriedUnit(`u${save.nextUnitSeq++}`, uKey);
    save.survivors.push(cu);
    added.push(cu);
  }
  // Attach passengers to the first spawned vehicle in the package with remaining capacity.
  const capLeft = pkg.units.map((uKey) => SPEC[uKey].capacity);
  for (const pKey of pkg.passengers) {
    let carrierIdx: number | undefined;
    for (let i = 0; i < capLeft.length; i++) {
      if (capLeft[i]! > 0) {
        capLeft[i]!--;
        carrierIdx = startIdx + i;
        break;
      }
    }
    const cu = makeFreshCarriedUnit(`u${save.nextUnitSeq++}`, pKey, carrierIdx);
    save.survivors.push(cu);
    added.push(cu);
  }
  return { ok: true, cost, added };
}

// --- Minimum-force floor ----------------------------------------------------------------------

export function unitFloorRole(key: UnitKey): FloorRole | null {
  if (key === 'plAaInf' || key === 'usAaInf' || key === 'ruAaInf') return 'aaTeam';
  if (SPEC[key].engineer) return 'engineers';
  const cls = SPEC[key].cls;
  if (cls === 'tank' || cls === 'ifv' || cls === 'truck' || cls === 'mortar' || cls === 'supply' || cls === 'aa' || cls === 'infantry' || cls === 'artillery') {
    return cls;
  }
  return null;
}

function floorUnitKeyForRole(role: FloorRole, faction: Faction): UnitKey {
  if (role === 'infantry') return faction === 'pl' ? 'plInf' : faction === 'nato' ? 'usInf' : 'ruInf';
  if (role === 'engineers') return faction === 'pl' ? 'plSap' : faction === 'nato' ? 'usSap' : 'ruSap';
  if (role === 'artillery') return faction === 'pl' ? 'krab' : faction === 'nato' ? 'paladin' : 'msta';
  const pkgId = PLAYER_PKG[role][faction];
  const pkg = PACKAGES.find((p) => p.id === pkgId);
  if (!pkg || pkg.units.length === 0) throw new Error(`campaign: missing unit key for role ${role}/${faction}`);
  return pkg.units[0]!;
}

/** Survivors that take part in `def`, and those its `leaveBehind` keeps out of it. */
export function splitLeftBehind(def: MissionDef, units: readonly CarriedUnit[]): { taken: CarriedUnit[]; behind: CarriedUnit[] } {
  const classes = def.player.leaveBehind;
  if (!classes || classes.length === 0) return { taken: units.map(cloneCarriedUnit), behind: [] };
  const stays = units.map((u) => classes.includes(SPEC[u.key].cls));
  const place = new Map<number, number>();
  units.forEach((_, i) => {
    if (!stays[i]) place.set(i, place.size);
  });
  const taken: CarriedUnit[] = [];
  const behind: CarriedUnit[] = [];
  units.forEach((u, i) => {
    const { carrierIndex, ...rest } = cloneCarriedUnit(u);
    if (stays[i]) behind.push(rest);
    else {
      const carrier = carrierIndex !== undefined ? place.get(carrierIndex) : undefined;
      taken.push({ ...rest, ...(carrier !== undefined ? { carrierIndex: carrier } : {}) });
    }
  });
  return { taken, behind };
}

/** Below this share of its strength a unit no longer counts as one the mission can rely on. */
const FLOOR_FIT_RATIO = 0.4;

/** Whether a survivor can take the place of a fresh unit in the minimum force: not a wreck, not a handful of men. */
function countsForFloor(u: CarriedUnit): boolean {
  const spec = SPEC[u.key];
  if (spec.cls === 'infantry') return u.men >= spec.hp * FLOOR_FIT_RATIO;
  return u.hp >= spec.hp * FLOOR_FIT_RATIO && !u.immobilized && !u.gunDamaged;
}

/**
 * Ensures the player force entering `def` satisfies `def.player.minFloor` by topping up any
 * under-strength role with fresh units. Does not mutate the input array.
 */
export function applyMissionFloor(
  def: MissionDef,
  units: readonly CarriedUnit[],
  west: WestFaction,
  nextSeqStart = 1,
): { units: CarriedUnit[]; added: CarriedUnit[]; toppedUp: boolean; nextSeq: number } {
  const out = units.map(cloneCarriedUnit);
  const floor = def.player.minFloor;
  if (!floor) {
    return { units: out, added: [], toppedUp: false, nextSeq: nextSeqStart };
  }

  const counts = new Map<FloorRole, number>();
  for (const u of out) {
    const r = unitFloorRole(u.key);
    if (r && countsForFloor(u)) counts.set(r, (counts.get(r) ?? 0) + 1);
  }

  let seq = Math.max(nextSeqStart, nextSeqFromUnits(out));
  const added: CarriedUnit[] = [];
  for (const [role, minCount] of Object.entries(floor) as [FloorRole, number | undefined][]) {
    if (!minCount || minCount <= 0) continue;
    const have = counts.get(role) ?? 0;
    const need = minCount - have;
    if (need <= 0) continue;
    const unitKey = floorUnitKeyForRole(role, factionOnSide(def.playerSide, west));
    for (let i = 0; i < need; i++) {
      const cu = makeFreshCarriedUnit(`f${seq++}`, unitKey);
      out.push(cu);
      added.push(cu);
    }
    counts.set(role, minCount);
  }

  return {
    units: out,
    added,
    toppedUp: added.length > 0,
    nextSeq: seq,
  };
}
