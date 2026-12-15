// Pure UI helpers for campaign briefing, mission HUD panel, and area overlay geometry.

import { SPEC, type UnitKey } from '../config';
import type { Sim } from '../sim/sim';
import { type ObjectiveStatus } from './mission';
import { missionById } from './missions';
import { resolveForceSpec } from './roles';
import type { Area, CampaignDifficulty, CarriedUnit, MissionDef } from './types';

/** Normalises a stored value (select, localStorage, old save) to a campaign difficulty. */
export function parseCampaignDifficulty(v: unknown): CampaignDifficulty {
  return v === 'hard' ? 'hard' : 'normal';
}

export function campaignDifficultyLabel(d: CampaignDifficulty): string {
  return d === 'hard' ? 'trudny' : 'normalny';
}

/** AI commander difficulty multiplier used for a campaign mission. */
export function campaignAiDifficulty(d: CampaignDifficulty): number {
  return d === 'hard' ? 1.35 : 1;
}

/** Briefing paragraphs for the chosen difficulty (hard overrides selected paragraphs). */
export function missionBriefing(def: MissionDef, d: CampaignDifficulty): string[] {
  return def.briefing.map((p, i) => (d === 'hard' ? def.briefingHard?.[i] : undefined) ?? p);
}

export interface RetryInfo {
  missionId: string;
  faction: 'pl' | 'nato';
  difficulty: CampaignDifficulty;
  campaign?: boolean;
}

export function encodeRetryFlag(info: RetryInfo): string {
  return JSON.stringify(info);
}

/** Parses the retry flag; returns null when malformed. A missing difficulty means normal. */
export function decodeRetryFlag(raw: string | null): RetryInfo | null {
  try {
    const p = JSON.parse(raw ?? '') as { missionId?: unknown; faction?: unknown; difficulty?: unknown; campaign?: unknown };
    if (typeof p.missionId !== 'string' || (p.faction !== 'pl' && p.faction !== 'nato')) return null;
    const out: RetryInfo = {
      missionId: p.missionId,
      faction: p.faction,
      difficulty: parseCampaignDifficulty(p.difficulty),
    };
    if (p.campaign === true) out.campaign = true;
    return out;
  } catch {
    return null;
  }
}

export interface MissionPanelLine {
  text: string;
  secondary: boolean;
  status: ObjectiveStatus;
}

export interface MissionPanelModel {
  title: string;
  objectives: MissionPanelLine[];
  timeLeft: string | null;
  losses: string | null;
  key: string;
}

export interface Vec3Plain {
  x: number;
  y: number;
  z: number;
}

/** Formats whole seconds as mm:ss. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/** Status glyph used in the mission panel and debriefing list. */
export function objectiveStatusMark(status: ObjectiveStatus): string {
  if (status === 'done') return '☑';
  if (status === 'failed') return '☒';
  return '☐';
}

/** Lists the player's starting units in a mission for the briefing screen. */
export function describeMissionForces(def: MissionDef, faction: 'pl' | 'nato'): string[] {
  const counts = new Map<UnitKey, number>();
  const add = (key: UnitKey) => counts.set(key, (counts.get(key) ?? 0) + 1);

  for (const force of [...def.player.forces, ...(def.convoy?.forces ?? [])]) {
    const { units, passengers } = resolveForceSpec(force, faction);
    for (const k of units) add(k);
    for (const k of passengers) add(k);
  }

  const out: string[] = [];
  for (const [key, count] of counts) {
    const name = SPEC[key].name;
    out.push(count > 1 ? `${count}× ${name}` : name);
  }
  return out;
}

/** Lists fresh convoy units from `def.convoy` (used alongside carried-over escort forces on the briefing screen). */
export function describeConvoyForces(def: MissionDef, faction: 'pl' | 'nato'): string[] {
  if (!def.convoy) return [];
  const counts = new Map<UnitKey, number>();
  const add = (key: UnitKey) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const force of def.convoy.forces) {
    const { units, passengers } = resolveForceSpec(force, faction);
    for (const k of units) add(k);
    for (const k of passengers) add(k);
  }
  const out: string[] = [];
  for (const [key, count] of counts) {
    const name = SPEC[key].name;
    out.push(count > 1 ? `${count}× ${name}` : name);
  }
  return out;
}

/** Lists carried-over (and floor-topped-up) campaign forces grouped by unit name for the briefing screen. */
export function describeCarriedForces(units: readonly CarriedUnit[]): string[] {
  const counts = new Map<UnitKey, number>();
  for (const u of units) counts.set(u.key, (counts.get(u.key) ?? 0) + 1);
  const out: string[] = [];
  for (const [key, count] of counts) {
    const name = SPEC[key].name;
    out.push(count > 1 ? `${count}× ${name}` : name);
  }
  return out;
}

/** Overall ammo fraction (0..1) across a carried unit's finite-ammo weapons. */
export function unitAmmoFraction(u: CarriedUnit): number {
  const spec = SPEC[u.key];
  let cur = 0;
  let max = 0;
  for (let i = 0; i < spec.weapons.length; i++) {
    const w = spec.weapons[i]!;
    if (w.ammo >= 9999) continue;
    max += w.ammo;
    cur += Math.min(w.ammo, u.ammo[i] ?? w.ammo);
  }
  if (max === 0 && spec.supply !== undefined) {
    return Math.max(0, Math.min(1, (u.supplyLeft ?? spec.supply) / spec.supply));
  }
  return max > 0 ? Math.max(0, Math.min(1, cur / max)) : 1;
}

/** Concise Polish status summary of a carried unit for the debrief screen. */
export function formatCarriedUnitSummary(u: CarriedUnit): string {
  const spec = SPEC[u.key];
  const ammoPct = Math.round(unitAmmoFraction(u) * 100);
  if (spec.cls === 'infantry') {
    return `${spec.name} (${u.men}/${spec.hp} ludzi, amun. ${ammoPct}%)`;
  }
  const hpPct = Math.round((u.hp / spec.hp) * 100);
  const dmgFlags: string[] = [];
  if (u.immobilized) dmgFlags.push('unieruch.');
  if (u.gunDamaged) dmgFlags.push('uszk. działo');
  const extra = dmgFlags.length > 0 ? `, ${dmgFlags.join(', ')}` : '';
  return `${spec.name} (stan ${hpPct}%, amun. ${ammoPct}%${extra})`;
}

/** Builds the mission HUD panel state and a cache key so the DOM only updates when text changes. */
export function buildMissionPanel(sim: Sim): MissionPanelModel | null {
  const state = sim.mission;
  if (!state) return null;
  const def = state.def ?? missionById(state.defId);
  if (!def) return null;

  const objectives: MissionPanelLine[] = def.objectives.map((objDef) => {
    const prog = state.objectives.find((o) => o.id === objDef.id);
    const status: ObjectiveStatus = prog?.status ?? 'active';
    const mark = objectiveStatusMark(status);
    let suffix = '';
    if (objDef.kind === 'clear' && status === 'active' && prog && prog.clearTimer > 0) {
      suffix = ` (${prog.clearTimer}/${objDef.holdSeconds ?? 20} s)`;
    } else if (objDef.kind === 'hold' && status === 'active') {
      const rem = Math.max(0, Math.ceil(objDef.seconds - sim.time));
      suffix = ` (${formatClock(rem)})`;
    } else if (objDef.kind === 'escort' && state.convoy) {
      const arrived = state.convoy.arrivedIds.length;
      suffix = ` (${arrived}/${objDef.required})`;
    }
    return {
      text: `${mark} ${objDef.label}${suffix}`,
      secondary: !objDef.primary,
      status,
    };
  });

  let timeLeft: string | null = null;
  if (def.fail.timeLimit !== undefined) {
    const rem = Math.max(0, Math.ceil(def.fail.timeLimit - sim.time));
    timeLeft = `Pozostały czas: ${formatClock(rem)}`;
  }

  let losses: string | null = null;
  if (def.fail.maxLossFraction !== undefined) {
    let deadStart = 0;
    for (const id of state.startIds) {
      const u = sim.units.get(id);
      if (!u || !u.alive) deadStart++;
    }
    const maxLosses = Math.floor(state.startIds.length * def.fail.maxLossFraction);
    losses = `Straty: ${deadStart} / ${maxLosses}`;
  }

  const key = [
    def.title,
    ...objectives.map((o) => `${o.secondary ? 's' : 'p'}:${o.text}`),
    timeLeft ?? '',
    losses ?? '',
  ].join('|');

  return { title: def.title, objectives, timeLeft, losses, key };
}

/** Samples the perimeter of `area` roughly every `stepM` metres in clockwise order. */
export function sampleAreaPerimeter(area: Area, stepM = 100): [number, number][] {
  const corners: [number, number][] = [
    [area.x0, area.z0],
    [area.x1, area.z0],
    [area.x1, area.z1],
    [area.x0, area.z1],
  ];
  const pts: [number, number][] = [];
  for (let e = 0; e < 4; e++) {
    const [ax, az] = corners[e]!;
    const [bx, bz] = corners[(e + 1) % 4]!;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / stepM));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  return pts;
}

/** Sutherland-Hodgman clip of a view-space polygon against the near plane `z <= nearZ`. */
export function clipPolygonNearZ(pts: Vec3Plain[], nearZ: number): Vec3Plain[] {
  if (pts.length < 3) return [];
  const out: Vec3Plain[] = [];
  let prev = pts[pts.length - 1]!;
  let prevIn = prev.z <= nearZ;
  for (const curr of pts) {
    const currIn = curr.z <= nearZ;
    if (currIn !== prevIn) {
      const t = (nearZ - prev.z) / (curr.z - prev.z);
      out.push({
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
        z: nearZ,
      });
    }
    if (currIn) out.push(curr);
    prev = curr;
    prevIn = currIn;
  }
  return out;
}

/** Clips a view-space line segment to `z <= nearZ`, or returns null if entirely behind. */
export function clipSegmentNearZ(a: Vec3Plain, b: Vec3Plain, nearZ: number): [Vec3Plain, Vec3Plain] | null {
  const aIn = a.z <= nearZ;
  const bIn = b.z <= nearZ;
  if (!aIn && !bIn) return null;
  if (aIn && bIn) return [a, b];
  const t = (nearZ - a.z) / (b.z - a.z);
  const mid: Vec3Plain = {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: nearZ,
  };
  return aIn ? [a, mid] : [mid, b];
}
