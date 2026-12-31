// Sets up a battle: a skirmish or a mission, with its opponent and the first view of the field. The
// browser (main.ts) and the program of rules for Godot (most/battle.ts) start the same one.

import { CAMPAIGN_LAYOUT } from '../campaign/campaignMap';
import { splitLeftBehind } from '../campaign/campaignSave';
import { setupMission } from '../campaign/mission';
import { campaignAiDifficulty } from '../campaign/missionUi';
import { factionOnSide } from '../campaign/roles';
import type { MissionStart } from '../campaign/screens';
import type { CampaignDifficulty, CampaignSave, MissionDef } from '../campaign/types';
import { type Faction, type Side } from '../config';
import type { GameMap } from '../map/gameMap';
import { AiCommander } from './ai';
import { allyOf, resolveAlly, startForceOf } from './armies';
import { setupBases } from './base';
import type { SaveMeta } from './save';
import { type BattleKind, isDefender, setupSiege, SIEGE } from './siege';
import { Sim } from './sim';
import type { WeatherId } from './weatherRules';

export interface Fight {
  sim: Sim;
  ai: AiCommander;
  side: Side;
  /** the opponent's skill, kept for the save */
  difficulty: number;
}

export interface SkirmishStart {
  seed: number;
  side: Side;
  /** the western army and the eastern one */
  factions: [Faction, Faction];
  /** optional second western army on side 0 */
  ally?: Faction;
  difficulty: number;
  kind: BattleKind;
  bases: boolean;
  weather: WeatherId;
}

export function skirmish(map: GameMap, s: SkirmishStart): Fight {
  const foe = (1 - s.side) as Side;
  const sim = new Sim(map, s.seed * 31 + 7, s.factions);
  sim.ally = resolveAlly(s.factions[0], s.ally);
  sim.playerSide = s.side;
  if (s.kind === 'meeting') {
    for (const side of [0, 1] as Side[]) startForceOf(sim, side).forEach((pkg, i) => sim.spawnPackage(pkg, side, i, Math.floor(i / 2) * 100));
  } else setupSiege(sim, s.kind === 'attack' ? s.side : foe, s.kind === 'attack' ? 0 : SIEGE.prepS);
  if (s.bases) setupBases(sim);
  const ai = new AiCommander(foe, s.difficulty);
  sim.setWeather(s.weather);
  return { sim, ai, side: s.side, difficulty: s.difficulty };
}

/** `map` is the campaign's; `camp`: the campaign the mission belongs to, null for a single one. */
export function missionFight(map: GameMap, def: MissionDef, s: MissionStart, camp: CampaignSave | null): Fight {
  const side = def.playerSide;
  const difficulty = campaignAiDifficulty(s.difficulty);
  const sim = new Sim(map, CAMPAIGN_LAYOUT.seed * 31 + 7, [factionOnSide(0, s.faction), factionOnSide(1, s.faction)], def);
  sim.playerSide = side;
  const own = s.campaign ? camp : null;
  setupMission(sim, def, s.faction, s.difficulty, {
    campaign: Boolean(s.campaign),
    carriedUnits: own && def.index > 1 ? splitLeftBehind(def, own.survivors).taken : undefined,
    enemySupply: own?.enemySupply,
  });
  const { posture, buy, defendSites } = def.enemy;
  return { sim, ai: new AiCommander((1 - side) as Side, difficulty, { posture, buy, defendSites }), side, difficulty };
}

export interface OpeningView {
  x: number;
  z: number;
  dist: number;
  yaw: number;
}

/** Where the camera looks when a new battle begins: over the player's own units, towards the enemy. */
export function openingView(sim: Sim, side: Side): OpeningView {
  const yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2;
  if (sim.mission) {
    // the first force: the columns may come in on roads far apart
    const first = sim.unitList.find((u) => u.side === side && u.onMap);
    if (first) return { x: first.x, z: first.z, dist: 900, yaw };
  } else if (isDefender(sim, side)) {
    // the place nearest the enemy
    const front = sim.siege!.defended.map((i) => sim.objectives[i]!.site).sort((a, b) => (side === 0 ? b.x - a.x : a.x - b.x))[0]!;
    return { x: front.x, z: front.z, dist: 1000, yaw };
  }
  // the player's first column, on its entry road
  const entry = sim.map.entries.filter((e) => e.side === side)[0]!;
  const at = sim.map.alongEntryRoad(entry, 450);
  return { x: at.x, z: at.z, dist: 900, yaw };
}

/** What a save says about the battle besides the battle itself. */
export function saveMeta(sim: Sim, side: Side, seed: number, difficulty: number, level: CampaignDifficulty, def: MissionDef | undefined, camera: SaveMeta['camera'], savedAt: number): SaveMeta {
  const m = sim.mission;
  const limit = def?.fail.timeLimit;
  const ally = allyOf(sim, 0);
  return {
    seed, side, factions: sim.factions as SaveMeta['factions'], ...(ally ? { ally } : {}), difficulty, savedAt, camera,
    ...(m ? { mission: { id: m.defId, faction: m.playerFaction, difficulty: level, ...(m.campaign ? { campaign: true } : {}), ...(limit !== undefined ? { timeLimit: limit } : {}) } } : {}),
  };
}
