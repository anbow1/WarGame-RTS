// Pure UI helpers for campaign briefing, mission HUD panel, and area overlay geometry.

import { ECONOMY, AIRSTRIKE, type Faction, FACTION_NAME, MISSION_JETS, type MissionJetId, type Side, SPEC, type UnitKey } from '../config';
import { dilutedXp, RANK_NAME, RANK_XP, rankOf } from '../sim/experience';
import { airstrikeReadyIn } from '../sim/air';
import type { Sim } from '../sim/sim';
import { isUnitLiving, type MissionState, type ObjectiveStatus, resolveBridgeForObjective, SUPPORT_HELI } from './mission';
import { demolitionLeft } from './demolition';
import { columnDepartsIn, columnTrucksLeft } from './enemyColumn';
import { missionById } from './missions';
import { factionOnSide, resolveForceSpec } from './roles';
import type { Area, CampaignDifficulty, CampaignId, CarriedUnit, ForceDef, MissionDef, WestFaction } from './types';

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
  faction: WestFaction;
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
  escaped: string | null;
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

/** The faction chosen for the campaign, and the western side of a battle, from a stored or menu value. */
export function parseCampFaction(v: unknown): Faction {
  return v === 'nato' || v === 'ru' ? v : 'pl';
}

export function parseWest(v: unknown): WestFaction {
  return v === 'nato' ? 'nato' : 'pl';
}

/** Who plays whom: "Polska", or "Rosja przeciw Polsce" in the Russian campaign. */
export function campaignSides(id: CampaignId, west: WestFaction): string {
  return id === 'east' ? `${FACTION_NAME.ru} przeciw ${west === 'pl' ? 'Polsce' : FACTION_NAME[west]}` : FACTION_NAME[west];
}

/** Lists the player's starting units in a mission for the briefing screen. */
export function describeMissionForces(def: MissionDef, west: WestFaction): string[] {
  return countForces(def, west, [...def.player.forces, ...(def.convoy?.forces ?? [])]);
}

/** Lists fresh convoy units from `def.convoy` (used alongside carried-over escort forces on the briefing screen). */
export function describeConvoyForces(def: MissionDef, west: WestFaction): string[] {
  return countForces(def, west, def.convoy?.forces ?? []);
}

/** Lists what waits on the spot in a campaign, whoever survived the last mission (`fixed` forces). */
export function describeFixedForces(def: MissionDef, west: WestFaction): string[] {
  return countForces(def, west, def.player.forces.filter((f) => f.fixed));
}

function countForces(def: MissionDef, west: WestFaction, forces: readonly ForceDef[]): string[] {
  const counts = new Map<UnitKey, number>();
  for (const force of forces) {
    const { units, passengers } = resolveForceSpec(force, west, factionOnSide(def.playerSide, west));
    for (const k of [...units, ...passengers]) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts].map(([key, count]) => (count > 1 ? `${count}× ${SPEC[key].name}` : SPEC[key].name));
}

/** Lists carried-over (and floor-topped-up) campaign forces grouped by unit name for the briefing screen. */
export function describeCarriedForces(units: readonly CarriedUnit[]): string[] {
  const counts = new Map<UnitKey, [number, number, number]>();
  for (const u of units) {
    const c = counts.get(u.key) ?? [0, 0, 0];
    c[rankOf(u.xp)]++;
    counts.set(u.key, c);
  }
  const out: string[] = [];
  for (const [key, c] of counts) {
    const count = c[0] + c[1] + c[2];
    const name = SPEC[key].name;
    const ranks = [2, 1].filter((r) => c[r]! > 0).map((r) => `${RANK_NAME[r]}: ${c[r]}`);
    out.push((count > 1 ? `${count}× ${name}` : name) + (ranks.length > 0 ? ` (${ranks.join(', ')})` : ''));
  }
  return out;
}

/** Rank and progress to the next one, e.g. "doświadczeni 5/10". */
export function experienceLabel(xp: number | null): string {
  const rank = rankOf(xp);
  return rank === 2 ? RANK_NAME[2] : `${RANK_NAME[rank]} ${Math.floor(xp ?? 0)}/${RANK_XP[rank + 1]}`;
}

/** What filling the squad up with new men does to its experience, or '' when nothing is lost. */
export function refillExperienceNote(u: CarriedUnit): string {
  const after = dilutedXp(u.xp, u.men, SPEC[u.key].hp);
  const from = Math.floor(u.xp ?? 0);
  const to = Math.floor(after ?? 0);
  return to < from ? `dośw. ${from} → ${to}` : '';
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
  const rank = rankOf(u.xp);
  const exp = u.promoted ? `, awans: ${RANK_NAME[rank]}` : rank > 0 ? `, ${RANK_NAME[rank]}` : '';
  if (spec.cls === 'infantry') {
    return `${spec.name} (${u.men}/${spec.hp} ludzi, amun. ${ammoPct}%${exp})`;
  }
  const hpPct = Math.round((u.hp / spec.hp) * 100);
  const dmgFlags: string[] = [];
  if (u.immobilized) dmgFlags.push('unieruch.');
  if (u.gunDamaged) dmgFlags.push('uszk. działo');
  const extra = dmgFlags.length > 0 ? `, ${dmgFlags.join(', ')}` : '';
  return `${spec.name} (stan ${hpPct}%, amun. ${ammoPct}%${extra}${exp})`;
}

/** Builds the mission HUD panel state and a cache key so the DOM only updates when text changes. */
export function buildMissionPanel(sim: Sim): MissionPanelModel | null {
  const state = sim.mission;
  if (!state) return null;
  const def = state.def ?? missionById(state.defId);
  if (!def) return null;

  const enemySide = (1 - def.playerSide) as Side;
  const phaseDef = def.phases?.find((p) => p.phase === state.phase);
  const title = phaseDef ? phaseDef.title : def.title;
  const visibleObjectives = def.objectives.filter((objDef) => (objDef.phase ?? 1) <= state.phase);
  const objectives: MissionPanelLine[] = visibleObjectives.map((objDef) => {
    const prog = state.objectives.find((o) => o.id === objDef.id);
    const status: ObjectiveStatus = prog?.status ?? 'active';
    const mark = objectiveStatusMark(status);
    let suffix = '';
    if (objDef.kind === 'clear' && status === 'active' && prog && prog.clearTimer > 0) {
      suffix = ` (${prog.clearTimer}/${objDef.holdSeconds ?? 20} s)`;
    } else if (objDef.kind === 'hold' && status === 'active') {
      const base = (objDef.phase ?? 1) > 1 ? state.phaseStartedAt : 0;
      const rem = Math.max(0, Math.ceil(base + objDef.seconds - sim.time));
      suffix = ` (${formatClock(rem)})`;
    } else if (objDef.kind === 'encircle' && status === 'active' && prog && prog.clearTimer > 0) {
      suffix = ` (${formatClock(prog.clearTimer)} / ${formatClock(objDef.seconds)})`;
    } else if (objDef.kind === 'escort' && state.convoy) {
      const arrived = state.convoy.arrivedIds.length;
      suffix = ` (${arrived}/${objDef.required})`;
    } else if (objDef.kind === 'destroy') {
      const targetIds = new Set(objDef.depots);
      const total = objDef.winAtTimeout ? objDef.depots.length : (objDef.required ?? objDef.depots.length);
      const destroyedCount = sim.depots.filter((d) => targetIds.has(d.id) && d.destroyed).length;
      suffix = ` (${Math.min(destroyedCount, total)}/${total})`;
    } else if (objDef.kind === 'eliminate') {
      const remaining = sim.unitList.filter(
        (u) => u.side === enemySide && isUnitLiving(u) && u.missionGroup === objDef.group,
      ).length;
      if (status === 'active') suffix = ` (pozostało ${remaining})`;
    } else if (objDef.kind === 'prisoners') {
      suffix = ` (${state.prisoners}/${objDef.required})`;
    } else if (objDef.kind === 'airKills') {
      suffix = ` (${Math.min(state.airKillCount(objDef.unitKeys), objDef.required)}/${objDef.required})`;
    } else if (objDef.kind === 'interdict' && state.enemyColumn) {
      const col = state.enemyColumn;
      const waits = columnDepartsIn(sim, col);
      if (waits > 0) suffix = objDef.primary ? ` (kolumna rusza za ${formatClock(Math.ceil(waits))})` : '';
      else if (objDef.primary) suffix = ` (przedarło się ${col.through}, w drodze ${columnTrucksLeft(sim, col)})`;
      else if (status === 'active') suffix = ` (zatrzymane ${col.trucks - col.through - columnTrucksLeft(sim, col)}/${col.trucks})`;
    } else if (objDef.kind === 'heliKills') {
      suffix = ` (${Math.min(state.heliKills, objDef.required)}/${objDef.required})`;
    } else if (objDef.kind === 'protect') {
      const br = resolveBridgeForObjective(sim, objDef.bridge, def.playerSide);
      if (br && br.maxHp > 0) {
        const pct = Math.max(0, Math.round((br.hp / br.maxHp) * 100));
        suffix = ` (most ${pct}%)`;
        const d = state.demolition;
        if (d && d.startedAt !== null && d.phase === state.phase && status === 'active') {
          suffix = d.working ? ` (wybuch za ${formatClock(demolitionLeft(d))})` : ` (ładunki przerwane, zostało ${formatClock(demolitionLeft(d))})`;
        }
      }
    }
    return {
      text: `${mark} ${objDef.label}${suffix}`,
      secondary: !objDef.primary,
      status,
    };
  });

  let timeLeft: string | null = null;
  const missionRem = def.fail.timeLimit !== undefined ? def.fail.timeLimit - sim.time : null;
  const phaseRem = phaseDef?.timeLimit !== undefined ? state.phaseStartedAt + phaseDef.timeLimit - sim.time : null;
  const remSec =
    missionRem !== null && phaseRem !== null
      ? Math.min(missionRem, phaseRem)
      : (phaseRem ?? missionRem);
  if (remSec !== null) {
    timeLeft = `Pozostały czas: ${formatClock(Math.max(0, Math.ceil(remSec)))}`;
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

  let escaped: string | null = null;
  if (def.fail.maxEscaped !== undefined) {
    escaped = `Wyrwało się: ${state.escaped} / ${def.fail.maxEscaped}`;
  }

  const key = [
    title,
    ...objectives.map((o) => `${o.secondary ? 's' : 'p'}:${o.text}`),
    timeLeft ?? '',
    losses ?? '',
    escaped ?? '',
  ].join('|');

  return { title, objectives, timeLeft, losses, escaped, key };
}

export interface JetSupportButtonState {
  id: MissionJetId;
  text: string;
  usesLeft: number;
  cooldownLeft: number;
  disabled: boolean;
}

export type AirSupportPanelState =
  | { offered: false; kind: 'none' }
  | { offered: true; kind: 'skirmish'; text: string; cooldownLeft: number; disabled: boolean }
  | { offered: true; kind: 'apache' | 'lancet'; text: string; usesLeft: number; cooldownLeft: number; disabled: boolean }
  | {
      offered: true;
      kind: 'jets';
      cooldownLeft: number;
      first: JetSupportButtonState;
      /** a second type of aircraft, where the mission has one */
      second: JetSupportButtonState | null;
    };

/** What the player calls for: helicopters or loitering munitions. */
export function supportName(kind: 'apache' | 'lancet', side: Side): string {
  return kind === 'lancet' ? 'Drony Lancet' : `Śmigłowce ${SUPPORT_HELI[side].name}`;
}

/**
 * Decides what the support panel's air-support button(s) show:
 * - skirmish: existing point-bought airstrike ("Nalot F-16C" / "Nalot Su-25SM3")
 * - campaign mission with `support.air`: AH-64E (Mi-28NM for Russia) or fixed-wing support (F-16C / F-35A, Su-25SM3) with uses and cooldown
 * - campaign mission without `support.air`: not offered
 */
export function getAirSupportPanelState(sim: Sim, side: Side): AirSupportPanelState {
  if (sim.mission) {
    const air = sim.mission.airSupport;
    if (!air) return { offered: false, kind: 'none' };
    const cooldownLeft = Math.max(0, air.readyAt - sim.time);
    if (air.kind === 'jets') {
      const makeJet = ({ id, usesLeft }: { id: MissionJetId; usesLeft: number }, keyHint: string): JetSupportButtonState => {
        const label = MISSION_JETS[id].label;
        const text =
          usesLeft > 0 && cooldownLeft > 0
            ? `${label} (${usesLeft}) — ${Math.ceil(cooldownLeft)} s`
            : `${label} (${usesLeft}) [${keyHint}]`;
        return {
          id,
          text,
          usesLeft,
          cooldownLeft,
          disabled: sim.winner >= 0 || usesLeft <= 0 || cooldownLeft > 0,
        };
      };
      const [first, second] = air.aircraft ?? [];
      if (!first) return { offered: false, kind: 'none' };
      return {
        offered: true,
        kind: 'jets',
        cooldownLeft,
        first: makeJet(first, 'N'),
        second: second ? makeJet(second, 'P') : null,
      };
    }
    const usesLeft = air.usesLeft ?? 0;
    const name = supportName(air.kind, side);
    const text = usesLeft > 0 && cooldownLeft > 0 ? `${name} (${usesLeft}) — ${Math.ceil(cooldownLeft)} s` : `${name} (${usesLeft}) [N]`;
    return {
      offered: true,
      kind: air.kind,
      text,
      usesLeft,
      cooldownLeft,
      disabled: sim.winner >= 0 || usesLeft <= 0 || cooldownLeft > 0,
    };
  }
  const me = sim.sides[side];
  const spec = AIRSTRIKE[sim.factions[side]];
  const cooldownLeft = airstrikeReadyIn(sim, side);
  const text = cooldownLeft > 0 ? `${spec.label} — ${Math.ceil(cooldownLeft)} s` : `${spec.label} (${spec.cost} PD) [N]`;
  return {
    offered: true,
    kind: 'skirmish',
    text,
    cooldownLeft,
    disabled: sim.winner >= 0 || cooldownLeft > 0 || me.points < spec.cost,
  };
}

/** Polish debrief lines describing enemy campaign supply reductions from destroyed depots. */
export function formatEnemySupplyChanges(ammoChanged: boolean, fuelChanged: boolean, dropPct = 40): string[] {
  const lines: string[] = [];
  if (ammoChanged) lines.push(`Zapasy amunicji wroga spadły o ${dropPct}%`);
  if (fuelChanged) lines.push(`Zapasy paliwa wroga spadły o ${dropPct}%`);
  return lines;
}

/** Polish debrief line reporting how many enemy units were cut off in the encirclement pocket. */
export function formatPocketCutOffLine(state: Pick<MissionState, 'pocketClosed' | 'cutOffEnemyCount'>): string | null {
  if (!state.pocketClosed && state.cutOffEnemyCount <= 0) return null;
  return `Odcięto ${state.cutOffEnemyCount} jednostek wroga.`;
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

/** How the player's convoy goes. */
export function convoyStatus(c: { stopped: boolean; slow: boolean; detour: boolean }): string {
  return `${c.stopped ? 'Zatrzymany' : c.slow ? 'Wolno' : 'Jazda'}${c.detour ? ' · Objazd' : ''}`;
}

/** Points the player gets every 10 s in the mission. */
export const missionIncome = (sim: Sim): number => (missionById(sim.mission?.defId ?? '')?.player.income ? ECONOMY.baseIncome : 0);
