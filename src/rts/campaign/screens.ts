// What the screens round a campaign say and offer: the list of missions, the briefing, the refit between
// missions and the end of a battle. Plain data without any drawing, so that the browser (main.ts) and the
// Godot version (most/office.ts) show the same.

import { type Faction, type Side, SPEC } from '../config';
import { sideName } from '../sim/armies';
import { rankOf } from '../sim/experience';
import type { SaveData } from '../sim/save';
import type { Sim } from '../sim/sim';
import { attackerHolds } from '../sim/siege';
import {
  applyMissionFloor, buyRefitPackage, createNewCampaign, infantryRefillCost, needsRearm, rearmAllUnits, rearmUnit, recordMissionVictory,
  refillUnit, refitPackagesForMission, repairUnit, splitLeftBehind, unitRearmCost, vehicleRepairCost,
} from './campaignSave';
import type { ObjectiveStatus } from './mission';
import {
  campaignDifficultyLabel, campaignSides, describeCarriedForces, describeConvoyForces, describeFixedForces, describeMissionForces, experienceLabel,
  formatCarriedUnitSummary, formatClock, formatEnemySupplyChanges, formatPocketCutOffLine, missionBriefing, refillExperienceNote, unitAmmoFraction,
} from './missionUi';
import { campaignCatalog, campaignMissions, campaignOf, campaignTotal, missionById } from './missions';
import { TRAINING } from './trainingMission';
import type { CampaignDifficulty, CampaignId, CampaignSave, CarriedUnit, MissionDef, PlayerRole, WestFaction } from './types';

/** A mission as it is about to be fought. `faction` is the western side: the player's own, or Russia's opponent. */
export interface MissionStart {
  id: string;
  faction: WestFaction;
  difficulty: CampaignDifficulty;
  /** part of a campaign, not a single mission */
  campaign?: boolean;
}

export interface CampaignMenu {
  campaign: CampaignId;
  progress: string;
  /** the button that goes on with the campaign; null before it has begun */
  go: { text: string; off: boolean } | null;
  track: { title: string; badge: string; state: 'done' | 'current' | 'locked' | 'open' }[];
  /** missions that can be played one at a time */
  missions: { id: string; index: number; title: string }[];
}

export function campaignMenu(id: CampaignId, camp: CampaignSave | null): CampaignMenu {
  const total = campaignTotal(id);
  let progress = `Postęp: misja 1 z ${total}`;
  let go: CampaignMenu['go'] = null;
  if (camp) {
    const about = `${campaignSides(id, camp.faction)}, ${campaignDifficultyLabel(camp.difficulty)}, ${camp.points} pkt`;
    const done = camp.completedMissions.length;
    const n = Math.min(camp.missionIndex, total);
    if (camp.phase === 'complete') {
      progress = `Ukończono ${done} z ${total} misji (${about}) — ${done < total ? 'Kolejne misje wkrótce' : 'Kampania ukończona'}`;
      go = { text: done < total ? 'Kontynuuj kampanię — kolejne misje wkrótce' : 'Kampania ukończona', off: true };
    } else {
      progress = `Misja ${n} z ${total} (${about})`;
      go = { text: camp.phase === 'refit' ? `Kontynuuj kampanię (Uzupełnienia przed misją ${n})` : `Kontynuuj kampanię (Misja ${n} z ${total})`, off: false };
    }
  }
  // a mission past the campaign's progress is not open yet, even when it is built
  const reached = camp ? camp.missionIndex : 1;
  const track = campaignCatalog(id).map((e): CampaignMenu['track'][number] => {
    if (camp?.completedMissions.includes(e.id)) return { title: e.title, badge: '✓', state: 'done' };
    if (camp && camp.phase !== 'complete' && camp.missionIndex === e.index) return { title: e.title, badge: '▶ Teraz', state: 'current' };
    if (!e.available || e.index > reached) return { title: e.title, badge: '🔒 Zablokowana', state: 'locked' };
    return { title: e.title, badge: 'Dostępna', state: 'open' };
  });
  return { campaign: id, progress, go, track, missions: campaignMissions(id).map((m) => ({ id: m.id, index: m.index, title: m.title })) };
}

/** The mission the campaign has come to; undefined when it is over. */
export const nextMission = (camp: CampaignSave): MissionDef | undefined => campaignMissions(camp.campaign).find((m) => m.index === camp.missionIndex);

export interface Briefing {
  start: MissionStart;
  title: string;
  sides: string;
  text: string[];
  primary: string[];
  secondary: string[];
  /** told when headquarters fills up the ranks */
  note: string;
  forces: string[];
  time: string;
  go: string;
}

/** `camp`: the campaign the mission is fought in; null for a single mission. */
export function briefingOf(def: MissionDef, faction: WestFaction, difficulty: CampaignDifficulty, camp: CampaignSave | null): Briefing {
  const sides = campaignSides(campaignOf(def), faction);
  let note = '';
  let forces: string[];
  if (camp && def.index > 1) {
    const split = splitLeftBehind(def, camp.survivors);
    const floor = applyMissionFloor(def, split.taken, faction);
    if (floor.toppedUp) note = 'Dowództwo przysłało uzupełnienia';
    forces = [
      ...describeCarriedForces(floor.units),
      ...describeFixedForces(def, faction).map((l) => `${l} (dołączy na miejscu)`),
      ...describeCarriedForces(split.behind).map((l) => `${l} (nie bierze udziału, wróci w następnej misji)`),
      ...describeConvoyForces(def, faction).map((l) => `${l} (konwój)`),
    ];
  } else forces = describeMissionForces(def, faction);
  const hold = def.objectives.find((o) => o.kind === 'hold');
  const limit = def.fail.timeLimit;
  return {
    start: { id: def.id, faction, difficulty, campaign: camp !== null },
    title: def.title,
    sides: def === TRAINING ? `Frakcja: ${sides}` : `Frakcja: ${sides} | Poziom: ${campaignDifficultyLabel(difficulty)}`,
    text: missionBriefing(def, difficulty),
    primary: def.objectives.filter((o) => o.primary).map((o) => o.label),
    secondary: def.objectives.filter((o) => !o.primary).map((o) => o.label),
    note, forces,
    time: limit !== undefined ? `Limit czasu: ${Math.round(limit / 60)} min` : hold ? `Czas obrony: ${Math.round(hold.seconds / 60)} min` : '',
    go: def === TRAINING ? 'Zacznij' : 'Do boju',
  };
}

export type RefitAct = 'repair' | 'refill' | 'rearm' | 'rearmAll' | 'buy';

export interface RefitUnit {
  id: string;
  name: string;
  /** rides in a vehicle */
  carried: boolean;
  rank: number;
  stats: { text: string; tone: '' | 'warn' | 'good' }[];
  acts: { act: RefitAct; text: string; off: boolean }[];
}

export interface Refit {
  sub: string;
  points: string;
  /** somebody is short of ammunition */
  rearmAll: boolean;
  units: RefitUnit[];
  /** said instead of the units when nobody came through */
  empty: string;
  shop: { role: PlayerRole; label: string; price: string; off: boolean }[];
}

function refitUnit(camp: CampaignSave, u: CarriedUnit): RefitUnit {
  const spec = SPEC[u.key];
  const foot = spec.cls === 'infantry';
  const ammo = Math.round(unitAmmoFraction(u) * 100);
  const stats: RefitUnit['stats'] = [];
  if (foot) stats.push({ text: `Ludzie: ${u.men}/${spec.hp}`, tone: u.men < spec.hp ? 'warn' : '' });
  else {
    const hp = Math.round((u.hp / spec.hp) * 100);
    const crits = [...(u.immobilized ? ['unieruch.'] : []), ...(u.gunDamaged ? ['uszk. działo'] : [])];
    stats.push({ text: `Stan: ${hp}%${crits.length > 0 ? ` (${crits.join(', ')})` : ''}`, tone: hp < 100 || crits.length > 0 ? 'warn' : '' });
  }
  stats.push({ text: `Amunicja: ${ammo}%`, tone: ammo < 100 ? 'warn' : '' });
  stats.push({ text: `${u.promoted ? 'Awans' : foot ? 'Drużyna' : 'Załoga'}: ${experienceLabel(u.xp)}`, tone: u.promoted ? 'good' : '' });
  const acts: RefitUnit['acts'] = [];
  const offer = (act: RefitAct, cost: number, text: string) => acts.push({ act, text, off: camp.points < cost });
  const repair = vehicleRepairCost(u);
  if (repair > 0) offer('repair', repair, `Napraw (${repair} pkt)`);
  const refill = infantryRefillCost(u);
  const note = refillExperienceNote(u);
  if (refill > 0) offer('refill', refill, `Uzupełnij ludzi (${refill} pkt${note ? `, ${note}` : ''})`);
  if (needsRearm(u)) offer('rearm', unitRearmCost(u), `Amunicja (${unitRearmCost(u)} pkt)`);
  return { id: u.id, name: spec.name, carried: u.carrierIndex !== undefined, rank: rankOf(u.xp), stats, acts };
}

export function refitOf(camp: CampaignSave, next: MissionDef): Refit {
  return {
    sub: `Przed: ${next.title} · Frakcja: ${campaignSides(camp.campaign, camp.faction)} · Poziom: ${campaignDifficultyLabel(camp.difficulty)}`,
    points: `Punkty kampanii: ${camp.points} pkt`,
    rearmAll: camp.survivors.some(needsRearm),
    units: camp.survivors.map((u) => refitUnit(camp, u)),
    empty: camp.survivors.length === 0 ? 'Brak ocalałych jednostek z poprzedniej misji. Dowództwo zapewni podstawowe siły przed walką.' : '',
    shop: refitPackagesForMission(next, camp.faction).map((p) => ({ role: p.role, label: p.pkg.label, price: `${p.cost} pkt`, off: camp.points < p.cost })),
  };
}

/** Carries out a purchase on the refit screen (`what`: the unit's id or the role bought); true when the campaign changed. */
export function refitAct(camp: CampaignSave, next: MissionDef, act: RefitAct, what: string): boolean {
  switch (act) {
    case 'repair':
      return repairUnit(camp, what).ok;
    case 'refill':
      return refillUnit(camp, what).ok;
    case 'rearm':
      return rearmUnit(camp, what).ok;
    case 'rearmAll':
      return rearmAllUnits(camp) > 0;
    case 'buy':
      return buyRefitPackage(camp, next, what as PlayerRole).ok;
    default:
      return false;
  }
}

export interface BattleEnd {
  title: string;
  won: boolean;
  text: string;
  objectives: { text: string; status: ObjectiveStatus; secondary: boolean }[];
  stats: [name: string, value: string][];
  /** a sentence below the numbers */
  more: string;
  /** campaign points earned, line by line */
  points: string[];
  /** those who go on to the next mission; null outside a campaign */
  carry: { title: string; lines: string[] } | null;
  /** the campaign has nothing more to offer */
  done: string;
  next: 'refit' | 'retry' | '';
}

/**
 * Writes a won mission into its campaign, once: a battle saved after the victory may be loaded again.
 * `camp`: the campaign as it stands, null when its save is gone. Returns the campaign to store, or null when nothing changed.
 */
export function settleVictory(sim: Sim, def: MissionDef, difficulty: CampaignDifficulty, camp: CampaignSave | null): CampaignSave | null {
  const m = sim.mission!;
  if (!m.campaign || m.result !== 1) return null;
  const c = camp ?? createNewCampaign(m.playerFaction, difficulty, campaignOf(def));
  if (c.completedMissions.includes(def.id) && c.missionIndex !== def.index) return null;
  recordMissionVictory(c, def, sim, m.objectives, m.startVehicleIds);
  return c;
}

/** The end of a mission; `camp`: its campaign, with the victory already settled. */
export function missionEnd(sim: Sim, def: MissionDef, camp: CampaignSave | null): BattleEnd {
  const m = sim.mission!;
  const me = sim.sides[def.playerSide];
  const won = m.result === 1;
  const end: BattleEnd = {
    title: def === TRAINING ? 'Szkolenie ukończone' : won ? 'Misja wykonana' : 'Misja nieudana', won,
    text: won ? def.debriefWin : `${m.failReason ? `${m.failReason} ` : ''}${def.debriefLose}`,
    objectives: def.objectives.map((o) => ({ text: o.label, status: m.objectives.find((p) => p.id === o.id)?.status ?? 'active', secondary: !o.primary })),
    stats: [['Czas misji', formatClock(sim.time)], ['Zniszczone jednostki wroga', `${me.kills}`], ['Własne straty', `${me.losses}`]],
    more: formatPocketCutOffLine(m) ?? '', points: [], carry: null, done: '', next: 'retry',
  };
  if (!m.campaign || !won || !camp) return end;
  const sum = camp.lastSummary?.missionId === def.id ? camp.lastSummary : undefined;
  const p = sum?.pointsEarned;
  if (p) {
    end.points.push(`Wykonanie misji: +${p.win} pkt`);
    if (p.secondaryDone > 0) end.points.push(`Cele dodatkowe (${p.secondaryDone}): +${p.secondary} pkt`);
    if (p.noVehicleLosses > 0) end.points.push(`Premia bez strat pojazdów: +${p.noVehicleLosses} pkt`);
    if (p.escortBonus && p.escortBonus > 0) end.points.push(`Dodatkowe ciężarówki (${p.escortExtraCount ?? 0}): +${p.escortBonus} pkt`);
    end.points.push(`Razem zdobyto: +${p.total} pkt (saldo: ${camp.points} pkt)`);
    end.points.push(...formatEnemySupplyChanges(Boolean(sum?.supplyChanged?.ammo), Boolean(sum?.supplyChanged?.fuel), sum?.supplyDropPct));
  }
  end.carry = {
    title: `Ocalałe siły przechodzące dalej (${camp.survivors.length})`,
    lines: camp.survivors.length === 0 ? ['Brak ocalałych jednostek.'] : camp.survivors.map(formatCarriedUnitSummary),
  };
  end.next = camp.phase === 'refit' ? 'refit' : '';
  if (camp.phase !== 'refit') end.done = camp.completedMissions.length < campaignTotal(camp.campaign) ? 'Kolejne misje wkrótce' : 'Kampania ukończona';
  return end;
}

/** The end of a skirmish. */
export function skirmishEnd(sim: Sim, side: Side): BattleEnd {
  const me = sim.sides[side];
  const won = sim.winner === side;
  return {
    title: won ? 'Zwycięstwo' : 'Porażka', won, text: '', objectives: [],
    stats: [
      ['Czas bitwy', `${Math.floor(sim.time / 60)} min`], ['Zniszczone jednostki wroga', `${me.kills}`], ['Własne straty', `${me.losses}`],
      sim.siege ? ['Miejscowości zdobyte przez nacierających', `${attackerHolds(sim)} z ${sim.siege.defended.length}`]
        : ['Punkty zwycięstwa', `${Math.floor(me.victory)} : ${Math.floor(sim.sides[(1 - side) as Side].victory)}`],
    ],
    more: '', points: [], carry: null, done: '', next: '',
  };
}

export function describeSave(d: SaveData): string {
  const min = `${Math.floor(Math.floor(Number(d.sim.time)) / 60)} min`;
  const when = new Date(d.meta.savedAt).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
  const own = sideName(d.meta.factions[d.meta.side] as Faction, d.meta.side === 0 && !d.meta.mission ? d.meta.ally : null);
  const m = d.meta.mission;
  if (m) return `${missionById(m.id)?.title ?? m.id} (${own}), ${min} — zapisano ${when}`;
  return `${own}, ${min} bitwy — zapisano ${when}`;
}
