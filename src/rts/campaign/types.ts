// Data definitions for scripted campaign missions and fixed map layouts.

import type { Faction, MissionJetId, Side, UnitClass, UnitKey } from '../config';

/** The side that comes from the west: Poland or NATO. The other one is always Russia. */
export type WestFaction = 'pl' | 'nato';

/** The two campaigns: `west` is played as Poland or NATO, `east` as Russia against one of them. */
export type CampaignId = 'west' | 'east';

export interface SiteDef {
  name: string;
  z: number;
  dxRiver: number;
  r: number;
  kind: 'village' | 'smallTown' | 'town';
}

export interface MapLayout {
  seed: number;
  settlements: SiteDef[];
  /** Entry x = ±(MAP_HALF_M - 40), side 0 west (-x), side 1 east. */
  entries: { side: Side; z: number }[];
  /**
   * Extra country roads added after everything else is generated (so the towns, houses and other
   * missions are untouched): from an entry (index into `entries`) to the edge of a settlement.
   */
  extraRoads?: { fromEntry: number; toSite: string }[];
}

export type CampaignDifficulty = 'normal' | 'hard';

export interface Area {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type Place =
  | { entry: number; offset?: number }
  | { site: string; dx: number; dz: number }
  | { x: number; z: number };

export type PlayerRole = 'tank' | 'ifv' | 'truck' | 'mortar' | 'supply' | 'aa' | 'aaTeam' | 'engineers';

export type FloorRole = PlayerRole | 'infantry' | 'artillery';

export interface CarriedUnit {
  id: string;
  key: UnitKey;
  /** vehicles: current hp (0..spec.hp); infantry: spec.hp */
  hp: number;
  /** infantry: surviving soldiers (1..spec.hp); vehicles: 1 */
  men: number;
  /** remaining ammo per weapon slot (matches SPEC[key].weapons order) */
  ammo: number[];
  immobilized?: boolean;
  gunDamaged?: boolean;
  smokeLeft?: number;
  apsLeft?: number;
  supplyLeft?: number;
  reconDrones?: number;
  fpvDrones?: number;
  /** index in survivors array when embarked in a carried-over carrier */
  carrierIndex?: number;
  /** reserved for fuel mechanic (later stage) */
  fuel: number | null;
  /** experience points (sim/experience.ts); null: fresh from the reserve */
  xp: number | null;
  /** gained a rank in the last mission (for the debriefing) */
  promoted?: boolean;
}

export interface CampaignCatalogEntry {
  index: number;
  id: string;
  title: string;
  available: boolean;
}

export interface CampaignPointsBreakdown {
  win: number;
  secondary: number;
  secondaryDone: number;
  noVehicleLosses: number;
  escortBonus?: number;
  escortExtraCount?: number;
  total: number;
}

export type CampaignPhase = 'briefing' | 'refit' | 'complete';

export interface EnemySupply {
  ammo: number;
  fuel: number;
}

export interface CampaignSnapshot {
  missionIndex: number;
  points: number;
  survivors: CarriedUnit[];
  effects: Record<string, unknown>;
  completedMissions: string[];
  phase: CampaignPhase;
  enemySupply: EnemySupply;
}

export interface CampaignSave extends CampaignSnapshot {
  version: number;
  campaign: CampaignId;
  /** the western side: the player in the west campaign, the opponent in the east one */
  faction: WestFaction;
  difficulty: CampaignDifficulty;
  nextUnitSeq: number;
  lastSummary?: {
    missionId: string;
    pointsEarned: CampaignPointsBreakdown;
    carriedCount: number;
    supplyChanged?: { ammo?: boolean; fuel?: boolean };
    /** by how many percent the enemy's supplies fell, when it was not a depot that was destroyed */
    supplyDropPct?: number;
  };
  preMissionSnapshot: CampaignSnapshot;
}

export interface AmbushDef {
  /** Hold fire until a hostile ground unit is within this range (m), or unit is spotted/fired on. */
  triggerRange: number;
  /** Seconds after opening fire before withdrawing. */
  holdSeconds: number;
  /** Withdraw early if unit strength falls to or below this fraction (0..1, default 0.65). */
  retreatStrength?: number;
  /** Destination to withdraw toward. */
  retreatTo: Place;
}

export interface ReserveDef {
  /** Seconds after first alarm before the reserve sets off. */
  delay: number;
  /** Optional override on 'hard' campaign difficulty. */
  hardDelay?: number;
}

export interface PatrolDef {
  /** Waypoints visited in order and looped (last back to first). */
  route: Place[];
  /** When true, after an alarm the patrol diverts to the alarmed depot and defends it. */
  divertOnAlarm?: boolean;
}

export interface CounterattackDef {
  /** Sites whose first capture by the player triggers this counter-attack. */
  sites: string[];
  /** also triggered by a player's ground unit this close (m) to the centre of one of the sites */
  within?: number;
  /** Seconds after that before counter-attacking (default 30). */
  delay?: number;
  /** Optional override on 'hard' campaign difficulty. */
  hardDelay?: number;
}

/** A howitzer that shells halted units in the watched area and changes position after every salvo. */
export interface BatteryDef {
  positions: Place[];
  /** seconds between salvos */
  interval: number;
  hardInterval?: number;
  /** the stretch its observers watch */
  watch: { at: Place; radius: number };
  /** seconds a unit has to stand still there before it draws fire (default 25) */
  haltSeconds?: number;
}

/** Enemy engineers blow up a bridge if they get to work long enough (needs `bridges.destructible`). */
export interface DemolitionDef {
  bridge: BridgeRef;
  /** `ForceDef.group` of the engineers; squads away from the bridge take over from fallen ones */
  group: string;
  /** where they work */
  at: Place;
  /** the clock starts when the player enters this circle or hits anyone in it */
  town: { at: Place; radius: number };
  seconds: number;
  hardSeconds?: number;
  /** it ends with this phase (default 1) */
  phase?: number;
}

export type BridgeRef = { site: string; dx?: number; dz?: number } | number;

export interface ForceDef {
  pkg?: string;
  pkgFor?: Record<WestFaction, string>;
  role?: PlayerRole;
  units?: UnitKey[];
  unitsFor?: Record<WestFaction, UnitKey[]>;
  passengers?: UnitKey[];
  passengersFor?: Record<WestFaction, UnitKey[]>;
  at: Place;
  heading?: number;
  spacing?: number;
  /** Starting fuel fraction (0..1, default 1) for fuel-using units in this force. */
  fuel?: number;
  /** Starting morale (0..1) override for enemy ground units in this force when mission morale is enabled. */
  morale?: number;
  /** Optional force group tag (e.g. 'north', 'south', or an enemy group for 'eliminate' objectives). */
  group?: string;
  /** Player forces only: also spawned when the mission starts with carried-over campaign survivors. */
  fixed?: boolean;
  ambush?: AmbushDef;
  reserve?: ReserveDef;
  patrol?: PatrolDef;
  counterattack?: CounterattackDef;
  battery?: BatteryDef;
  /** Enemy forces only: stays where it is put, whatever the enemy commander would like. */
  hold?: boolean;
}

export interface ConvoyDef {
  forces: ForceDef[];
  cargo?: ('fuel' | 'ammo')[];
  route: Place[];
  detourRoute: Place[];
  destination: { site: string; dx?: number; dz?: number; radius: number };
  spacing?: number;
  slowScale?: number;
  normalScale?: number;
  bonusPerExtra?: number;
}

export type ColumnRole = 'scout' | 'escort' | 'truck';

/** The enemy's own supply column: it sets out on its own and tries to get to `destination`. */
export interface EnemyColumnDef {
  /** seconds from the start of the mission until the first vehicle leaves */
  departAt: number;
  /** in the order they drive in; `gap`: metres to the one behind (default 45) */
  vehicles: { role: ColumnRole; unitsFor: Record<WestFaction, UnitKey[]>; passengersFor?: Record<WestFaction, UnitKey[]>; gap?: number; hardOnly?: boolean }[];
  /** vehicles appear at the first point */
  route: Place[];
  heading: number;
  destination: { site: string; dx?: number; dz?: number; radius: number };
  /** m/s on the road before it is fired at */
  cruise: number;
  /** how long trucks stand behind a vehicle that has just been knocked out (default 25 s) */
  haltSeconds?: number;
  hardHaltSeconds?: number;
  /** what is left of the enemy's supplies in the campaign if no truck gets through; each one adds a share, `fullAt` trucks make it whole */
  supply?: { none: number; fullAt: number };
}

export type DepotKind = 'ammo' | 'fuel';

export interface DepotDef {
  id: string;
  kind: DepotKind;
  at: Place;
  rotation?: number;
  hp: number;
  label: string;
  /** When true, destroying this depot reduces the campaign enemy supply factor for its kind. */
  campaignSupply?: boolean;
}

export interface MissionJetSlotDef {
  id: MissionJetId;
  uses: number;
  hardUses?: number;
}

export type MissionAirSupportDef =
  | {
      kind: 'apache' | 'lancet';
      uses: number;
      hardUses?: number;
      cooldown: number;
    }
  | {
      kind: 'jets';
      cooldown: number;
      aircraft: MissionJetSlotDef[];
    };

export interface MissionSupportDef {
  air?: MissionAirSupportDef;
}

export interface PocketDef {
  at: Place;
  radius: number;
  cutWhenHeld: string[];
  /** When true, the `cutWhenHeld` sites that the enemy does not defend start under player control (pocket closed from the start). */
  startHeld?: boolean;
}

export interface BreakoutDef {
  group: string;
  times: number[];
  hardTimes?: number[];
  exit: Place;
  ringRadius: number;
  escapeRadius: number;
  sectors?: number;
}

/** Minefields and prepared positions the enemy has had time to make. */
export interface FieldWorksDef {
  /** `heading`: the way the field or the position faces (rad), towards the attacker */
  mines?: { at: Place; heading: number; hardOnly?: boolean }[];
  positions?: { at: Place; heading: number; hardOnly?: boolean }[];
}

export interface MissionPhaseDef {
  phase: number;
  title: string;
  message?: string;
  timeLimit?: number;
}

export type ObjectiveDef =
  | { id: string; kind: 'capture'; site: string; label: string; primary: boolean; phase?: number }
  | {
      id: string;
      kind: 'clear';
      site: string;
      /** offset of the cleared circle from the centre of the site */
      dx?: number;
      dz?: number;
      radius?: number;
      holdSeconds?: number;
      /** own ground units have to be inside as well */
      occupy?: boolean;
      label: string;
      primary: boolean;
      phase?: number;
    }
  | { id: string; kind: 'hold'; site: string; seconds: number; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'encircle'; sites: string[]; seconds: number; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'buildings'; site: string; dx: number; dz: number; radius: number; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'preserve'; maxVehicleLosses: number; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'groupLosses'; maxFraction: number; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'escort'; site: string; dx?: number; dz?: number; radius: number; required: number; label: string; primary: boolean; phase?: number }
  | {
      id: string;
      kind: 'destroy';
      depots: string[];
      required?: number;
      /** When true, meeting `required` wins at `fail.timeLimit` while still letting the player destroy the remaining depots for an immediate win. */
      winAtTimeout?: boolean;
      label: string;
      primary: boolean;
      phase?: number;
    }
  | { id: string; kind: 'eliminate'; group: string; label: string; primary: boolean; phase?: number }
  | { id: string; kind: 'prisoners'; required: number; label: string; primary: boolean; phase?: number }
  | {
      id: string;
      kind: 'airKills';
      /** Counts enemy aircraft and drones brought down by player units with one of these keys. */
      unitKeys: UnitKey[];
      required: number;
      label: string;
      primary: boolean;
      phase?: number;
    }
  /** the training mission: every lesson done (campaign/training.ts) */
  | { id: string; kind: 'lessons'; label: string; primary: boolean; phase?: number }
  /** at most `maxThrough` trucks of the enemy column may reach their destination */
  | { id: string; kind: 'interdict'; maxThrough: number; label: string; primary: boolean; phase?: number }
  /** enemy helicopters shot down by any of the player's units */
  | { id: string; kind: 'heliKills'; required: number; label: string; primary: boolean; phase?: number }
  | {
      id: string;
      kind: 'protect';
      bridge: BridgeRef;
      label: string;
      primary: boolean;
      phase?: number;
    };

export type TriggerWhen =
  | { kind: 'time'; seconds: number }
  | { kind: 'phase'; phase: number; delay?: number }
  | { kind: 'objective'; id: string }
  | { kind: 'distance'; to: Place; maxDist: number; who?: 'convoy' | 'player' };

export interface WaveDef {
  forces: ForceDef[];
  hardForces?: ForceDef[];
  route?: Place[];
  target?: string | Place;
  fpvDrones?: number;
}

export type TriggerAction =
  | { kind: 'message'; text: string }
  | { kind: 'reinforce'; forces: ForceDef[]; rally?: Place }
  | { kind: 'wave'; wave: WaveDef }
  | { kind: 'fpvWave'; count: number; hardCount?: number; from: Place; target?: Place; preferConvoy?: boolean; lancet?: boolean }
  /** enemy helicopters fly in from their map edge, attack around `at` for a while and go home */
  | { kind: 'heliRaid'; at: Place; count: number; hardCount?: number; spacing?: number }
  | { kind: 'bombardment'; weapon: 'mortar' | 'howitzer' | 'mlrs'; at: Place; radius: number; duration: number };

export interface TriggerDef {
  id: string;
  when: TriggerWhen;
  actions: TriggerAction[];
  /** Optional mission phase (default 1) required before this trigger can fire. */
  phase?: number;
  /** When true, fires only on 'hard' difficulty. */
  hardOnly?: boolean;
}

export interface MissionDef {
  id: string;
  index: number;
  title: string;
  briefing: string[];
  /** replaces briefing[i] on the 'hard' difficulty (index -> text) */
  briefingHard?: Record<number, string>;
  debriefWin: string;
  debriefLose: string;
  playerSide: Side;
  area: Area;
  convoy?: ConvoyDef;
  enemyColumn?: EnemyColumnDef;
  /** roles = buyable package roles for the player */
  player: {
    forces: ForceDef[];
    points: number;
    income: boolean;
    /** multiplier for periodic income when `income: true` (default 1) */
    incomeScale?: number;
    roles: PlayerRole[];
    /** minimum starting force per role in campaign mode (topped up with fresh units if below) */
    minFloor?: Partial<Record<FloorRole, number>>;
    /** campaign: survivors of these classes sit this mission out and are back for the next one */
    leaveBehind?: UnitClass[];
    /** deployment anchor when starting with carried-over campaign survivors */
    carryOverAt?: Place;
    /** where howitzers and rocket launchers among the survivors stand: they cannot fire at anything near */
    artilleryAt?: Place;
    /** per-group deployment anchors when starting with carried-over campaign survivors */
    groupAnchors?: Record<string, Place>;
    /** optional Polish display names for player groups (used in defeat messages) */
    groupNames?: Record<string, string>;
  };
  enemy: {
    /** in the east campaign only a default: the player picks Poland or NATO as the opponent */
    faction: Faction;
    forces: ForceDef[];
    /** extra enemy forces spawned only on the 'hard' campaign difficulty */
    hardForces?: ForceDef[];
    /**
     * In campaign mode with carried-over units, if the player's starting strength is at least this
     * many times the mission's default player force, the enemy uses its hard-difficulty content.
     */
    matchStrength?: number;
    posture: 'defend' | 'attack' | 'waves' | 'ambush';
    buy: boolean;
    points: number;
    defendSites: string[];
  };
  objectives: ObjectiveDef[];
  phases?: MissionPhaseDef[];
  depots?: DepotDef[];
  fieldWorks?: FieldWorksDef;
  bridges?: { destructible: boolean; hp?: number };
  demolition?: DemolitionDef;
  pocket?: PocketDef;
  breakout?: BreakoutDef;
  /** enemy morale: `start` value, and `cutOffScale` to slow (below 1) or speed up the loss while cut off */
  morale?: { start?: number; cutOffScale?: number };
  support?: MissionSupportDef;
  applyEnemySupply?: boolean;
  events?: TriggerDef[];
  fail: {
    timeLimit?: number;
    maxLossFraction?: number;
    recaptureHold?: { sites: string[]; seconds: number };
    groupDestroyed?: boolean;
    maxEscaped?: number;
  };
}
