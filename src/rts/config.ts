// Modern RTS ("Żelazna Kurtyna"): every unit, weapon and map constant in one place.
// Units: metres, seconds, radians, mm RHA. Figures are modern values (about 2025) rounded for play.

import type { AmmoSpec } from '../config';

export const MAP_SIZE_M = 8192;
export const MAP_HALF_M = MAP_SIZE_M / 2;
/** Heightfield sample spacing. The LOD0 terrain mesh lands on these samples. */
export const CELL_M = 8;
export const GRID_N = MAP_SIZE_M / CELL_M + 1;
/** Navigation grid: 256 × 256 cells of 32 m. */
export const NAV_CELL_M = 32;
export const NAV_N = MAP_SIZE_M / NAV_CELL_M;
/** Units are kept this far inside the map edge. */
export const EDGE_MARGIN_M = 160;

export const SIM_HZ = 30;
export const SIM_DT = 1 / SIM_HZ;
export const WATER_LEVEL_M = 0;
/** Canopy height used by line-of-sight over forest. */
export const FOREST_HEIGHT_M = 17;

export type Side = 0 | 1;
export type Faction = 'nato' | 'pl' | 'ru';
export const FACTION_NAME: Record<Faction, string> = { nato: 'NATO', pl: 'Polska', ru: 'Rosja' };
export const FACTION_SHORT: Record<Faction, string> = { nato: 'NATO', pl: 'PL', ru: 'RU' };
export const SIDE_NAME = ['NATO', 'Rosja'] as const;
export const SIDE_SHORT = ['NATO', 'RU'] as const;

export function factionSide(faction: Faction): Side {
  return faction === 'ru' ? 1 : 0;
}

export type UnitClass = 'tank' | 'ifv' | 'truck' | 'infantry' | 'aa' | 'heli' | 'mortar' | 'artillery' | 'supply' | 'ew';
export type Mobility = 'tracked' | 'wheeled' | 'foot' | 'air';

/** A flying round: the Tanks AmmoSpec plus what the RTS needs to resolve it. */
export interface Round extends AmmoSpec {
  /** ke = kinetic penetrator, heat = shaped charge, he = blast/fragmentation */
  effect: 'ke' | 'heat' | 'he';
  /** wire/SACLOS guided missile: flies at `v0` towards the target while the gunner holds the sight on it */
  guided: boolean;
  /** fire-and-forget seeker: tracks the target without needing the launcher to hold still or keep sight */
  fireAndForget?: boolean;
  /** top-attack profile: arcs onto the target's roof armour */
  topAttack?: boolean;
  /** missile or rocket grenade that an active protection system (ASOP) can shoot down */
  apsKillable?: boolean;
  /** radius (m) in which a soldier in the open is likely to be hit by the burst */
  lethalRadius: number;
}

export type WeaponKind = 'gun' | 'autocannon' | 'atgm' | 'rocket' | 'smallarms' | 'aagun' | 'sam' | 'mortar' | 'howitzer' | 'mlrs';

export function isIndirectWeapon(kind: WeaponKind): boolean {
  return kind === 'mortar' || kind === 'howitzer' || kind === 'mlrs';
}

export interface WeaponSpec {
  name: string;
  kind: WeaponKind;
  /** maximum effective range against ground targets (m) */
  range: number;
  /** maximum range against aircraft (m); 0 = cannot engage aircraft */
  airRange: number;
  /** fire-control bonus against drones (autocannons): 1 = old sight (BMP), 1.25 Bradley, 1.5 ZSSW-30 */
  droneFcs?: number;
  /** seconds between bursts (or between single shots) */
  reload: number;
  /** rounds per burst */
  burst: number;
  /** seconds between rounds inside a burst */
  burstGap: number;
  ammo: number;
  /** round used against armour */
  round?: Round;
  /** round used against soft targets (falls back to `round`) */
  roundSoft?: Round;
  /** aiming dispersion (1 sd) in mil when the shooter stands still */
  dispersionMil: number;
  /** dispersion multiplier on the move; 0 = must stop to fire (missiles) */
  movingFactor: number;
  /** small arms: hit probability per round on a standing man at 100 m in the open */
  hitAt100?: number;
  /** small arms: rounds per second per firer */
  roundsPerSec?: number;
  /** small arms: number of firers (scaled by surviving men for infantry) */
  firers?: number;
  vsArmour: boolean;
  vsSoft: boolean;
  /** heavy machine gun (12.7 mm): also engages low drones out to ~800 m */
  hmg?: boolean;
  /** indirect fire (mortars): shortest range (m) */
  minRange?: number;
  /** indirect fire: impact scatter, 1 sd in metres per km of range (plus 8 m) */
  sdPerKm?: number;
  /** indirect fire: shell flight time = 6 s + range / this (m/s) */
  shellSpeed?: number;
}

export interface Armour {
  hullFront: number;
  hullSide: number;
  hullRear: number;
  top: number;
  turretFront: number;
  turretSide: number;
  turretRear: number;
}

export interface UnitSpec {
  key: string;
  name: string;
  /** short label in the roster ("M1A2") */
  short: string;
  side: Side;
  cls: UnitClass;
  mobility: Mobility;
  /** vehicles: 1 = intact; infantry: number of men */
  hp: number;
  roadSpeed: number;
  offSpeed: number;
  turnRate: number;
  accel: number;
  amphibious: boolean;
  armour: Armour;
  /** hull length, width, hull height, total height */
  size: { l: number; w: number; hullH: number; h: number };
  /** best spotting range in clear weather (m) */
  optics: number;
  /** thermal imaging sight: sees better through cover and spots warm vehicles */
  thermal?: boolean;
  /** how easy the unit is to see: 1 = a tank in the open */
  signature: number;
  weapons: WeaponSpec[];
  /** pods of unguided rockets: only a player at the controls fires them (hands.ts), the commanded ones leave them alone */
  pods?: WeaponSpec;
  /** infantry squads carried */
  capacity: number;
  /** flight height above terrain for helicopters (m) */
  flightAlt?: number;
  /** smoke grenade salvos carried */
  smoke?: number;
  /** active protection (ASOP, like Trophy): interceptions carried, arc covered (rad, 2π = all round; never top attack), chance per round */
  aps?: { charges: number; arc: number; chance: number };
  /** electronic warfare vehicle: radius (m) in which enemy drones lose their radio link */
  jammer?: { radius: number };
  /** engineer squad: minefields and prepared positions it can still make; it also mends vehicles and lifts mines */
  engineer?: { mines: number; works: number };
  /** supply vehicles: ammunition carried, in loadout-percent points (100 = one unit's full reload) */
  supply?: number;
  /** infantry squads: recon and FPV strike drone charges carried */
  reconDrones?: number;
  fpvDrones?: number;
}

const DEG = Math.PI / 180;

function round(r: Partial<Round> & Pick<Round, 'label' | 'v0' | 'k' | 'pen0' | 'effect'>): Round {
  return {
    id: r.effect === 'ke' ? 'APFSDS' : r.effect === 'heat' ? 'HEAT' : 'HE',
    penLossPerKm: 0,
    damage: 0.5,
    ricochetDeg: r.effect === 'ke' ? 78 : 72,
    blastRadius: 0,
    tracer: [1, 0.55, 0.25],
    guided: false,
    lethalRadius: 0,
    ...r,
  };
}

// --- rounds ---------------------------------------------------------------------------------
// Muzzle velocities and penetrations from open modern sources (c. 2025), rounded.
const M829A4 = round({ label: 'M829A4 APFSDS', v0: 1680, k: 3.2e-5, pen0: 780, penLossPerKm: 30, damage: 0.65, effect: 'ke' });
const M830A1 = round({ label: 'M830A1 MPAT', v0: 1410, k: 1.4e-4, pen0: 480, damage: 0.5, blastRadius: 4.5, lethalRadius: 10, effect: 'heat' });
const DM63 = round({ label: '120 mm DM63A1 APFSDS', v0: 1720, k: 3.2e-5, pen0: 740, penLossPerKm: 30, damage: 0.64, effect: 'ke' });
const DM53 = round({ label: '120 mm DM53 APFSDS', v0: 1650, k: 3.3e-5, pen0: 680, penLossPerKm: 32, damage: 0.62, effect: 'ke' });
const DM11 = round({ label: '120 mm DM11 HE', v0: 1100, k: 1.4e-4, pen0: 80, damage: 0.45, blastRadius: 5.5, lethalRadius: 12, effect: 'he' });
const BM60 = round({ label: '3BM60 APFSDS', v0: 1660, k: 3.4e-5, pen0: 660, penLossPerKm: 35, damage: 0.62, effect: 'ke' });
const OF26 = round({ label: '3OF26 HE-FRAG', v0: 850, k: 2.4e-4, pen0: 65, damage: 0.32, blastRadius: 6.5, lethalRadius: 15, effect: 'he', tracer: [1, 0.4, 0.15] });
const M919 = round({ label: '25 mm M919 APFSDS', v0: 1385, k: 5.5e-4, pen0: 95, penLossPerKm: 25, damage: 0.18, effect: 'ke', tracer: [1, 0.35, 0.15] });
const M792 = round({ label: '25 mm HEI', v0: 1100, k: 9e-4, pen0: 10, damage: 0.08, blastRadius: 1.5, lethalRadius: 4, effect: 'he', tracer: [1, 0.35, 0.15] });
const MK258 = round({ label: '30 mm MK258 APFSDS', v0: 1430, k: 5.0e-4, pen0: 115, penLossPerKm: 25, damage: 0.2, effect: 'ke', tracer: [1, 0.35, 0.15] });
const MK238 = round({ label: '30 mm MK238 HEI', v0: 1080, k: 8.5e-4, pen0: 12, damage: 0.09, blastRadius: 1.8, lethalRadius: 4.5, effect: 'he', tracer: [1, 0.35, 0.15] });
const UBR8 = round({ label: '30 mm 3UBR8 APDS', v0: 1120, k: 6e-4, pen0: 85, penLossPerKm: 25, damage: 0.17, effect: 'ke', tracer: [0.4, 1, 0.3] });
const UOF8 = round({ label: '30 mm 3UOF8 HE', v0: 960, k: 9e-4, pen0: 10, damage: 0.09, blastRadius: 1.5, lethalRadius: 4.5, effect: 'he', tracer: [0.4, 1, 0.3] });
const TOW2B = round({ label: 'BGM-71F TOW-2B', v0: 300, k: 0, pen0: 200, damage: 0.78, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, topAttack: true, apsKillable: true });
const KORNET = round({ label: '9M133 Kornet', v0: 300, k: 0, pen0: 1200, damage: 0.8, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, apsKillable: true });
const BASTION = round({ label: '9M117 Bastion', v0: 370, k: 0, pen0: 700, damage: 0.76, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, apsKillable: true });
const OF32 = round({ label: '100 mm 3OF32 HE', v0: 250, k: 2e-4, pen0: 25, damage: 0.3, blastRadius: 5.5, lethalRadius: 12, effect: 'he' });
const JAVELIN = round({ label: 'FGM-148 Javelin', v0: 180, k: 0, pen0: 750, damage: 0.8, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, fireAndForget: true, topAttack: true, apsKillable: true });
const SPIKE_LR = round({ label: 'Spike-LR', v0: 180, k: 0, pen0: 800, damage: 0.8, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, fireAndForget: true, topAttack: true, apsKillable: true });
const CG84 = round({ label: '84 mm Carl-Gustaf HEAT', v0: 290, k: 3.2e-4, pen0: 550, damage: 0.58, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', apsKillable: true });
const PG7VR = round({ label: 'PG-7VR', v0: 300, k: 3.5e-4, pen0: 650, damage: 0.6, blastRadius: 2, lethalRadius: 5, effect: 'heat', apsKillable: true });
const METIS = round({ label: '9M131 Metis-M1', v0: 220, k: 0, pen0: 900, damage: 0.72, blastRadius: 2, lethalRadius: 5, effect: 'heat', guided: true, apsKillable: true });
const JAGM = round({ label: 'AGM-179 JAGM', v0: 450, k: 0, pen0: 1100, damage: 0.85, blastRadius: 3, lethalRadius: 7, effect: 'heat', guided: true, fireAndForget: true, apsKillable: true });
const VIKHR = round({ label: '9M127 Wichr-1', v0: 600, k: 0, pen0: 1000, damage: 0.82, blastRadius: 2.5, lethalRadius: 6, effect: 'heat', guided: true, apsKillable: true });
const HYDRA = round({ label: 'Hydra 70 M151', v0: 640, k: 2.2e-4, pen0: 28, damage: 0.2, blastRadius: 4, lethalRadius: 17, effect: 'he' });
const S8 = round({ label: 'S-8OFP', v0: 600, k: 2.2e-4, pen0: 32, damage: 0.22, blastRadius: 4.4, lethalRadius: 18, effect: 'he' });
const M789 = round({ label: '30 mm M789 HEDP', v0: 805, k: 1.0e-3, pen0: 50, penLossPerKm: 10, damage: 0.12, blastRadius: 2.0, lethalRadius: 5, effect: 'heat', tracer: [1, 0.4, 0.2] });
const STINGER = round({ label: 'FIM-92 Stinger', v0: 750, k: 0, pen0: 40, damage: 0.75, blastRadius: 2, lethalRadius: 4, effect: 'he', guided: true, fireAndForget: true, tracer: [1, 0.85, 0.4] });
const PIORUN = round({ label: 'PPZR Piorun', v0: 780, k: 0, pen0: 45, damage: 0.8, blastRadius: 2.2, lethalRadius: 4.5, effect: 'he', guided: true, fireAndForget: true, tracer: [1, 0.85, 0.4] });
const RCAMM = round({ label: 'CAMM Narew', v0: 1000, k: 0, pen0: 50, damage: 0.85, blastRadius: 3, lethalRadius: 6, effect: 'he', guided: true, tracer: [0.5, 1, 0.4] });
const R57E6 = round({ label: '57E6 Pancyr', v0: 1050, k: 0, pen0: 50, damage: 0.85, blastRadius: 3, lethalRadius: 6, effect: 'he', guided: true, tracer: [0.5, 1, 0.4] });
const M933 = round({ label: '120 mm M933 HE', v0: 320, k: 0, pen0: 35, damage: 0.5, blastRadius: 8, lethalRadius: 20, effect: 'he' });
const OF843B = round({ label: '120 mm OF-843B HE', v0: 320, k: 0, pen0: 35, damage: 0.5, blastRadius: 8, lethalRadius: 20, effect: 'he' });
const M795 = round({ label: '155 mm M795 HE', v0: 560, k: 0, pen0: 65, damage: 0.9, blastRadius: 13, lethalRadius: 30, effect: 'he' });
const OF45 = round({ label: '152 mm 3OF45 HE', v0: 660, k: 0, pen0: 60, damage: 0.85, blastRadius: 12, lethalRadius: 28, effect: 'he' });
const GMLRS = round({ label: '227 mm GMLRS HE', v0: 850, k: 0, pen0: 80, damage: 1.1, blastRadius: 18, lethalRadius: 42, effect: 'he', tracer: [1, 0.7, 0.25] });
const CHUNMOO = round({ label: '239 mm Homar-K HE', v0: 850, k: 0, pen0: 85, damage: 1.15, blastRadius: 19, lethalRadius: 44, effect: 'he', tracer: [1, 0.7, 0.25] });
const TORNADO = round({ label: '300 mm 9M544 HE', v0: 850, k: 0, pen0: 90, damage: 1.2, blastRadius: 21, lethalRadius: 48, effect: 'he', tracer: [0.6, 1, 0.35] });

// --- weapons --------------------------------------------------------------------------------
const smallArms = (name: string, range: number, firers: number, rps: number, hitAt100: number): WeaponSpec => ({
  name, kind: 'smallarms', range, airRange: 0, reload: 2.5, burst: 1, burstGap: 0, ammo: 9999,
  dispersionMil: 0, movingFactor: 2, hitAt100, roundsPerSec: rps, firers, vsArmour: false, vsSoft: true,
});

const W = {
  m256: { name: '120 mm M256', kind: 'gun', range: 3400, airRange: 0, reload: 5.8, burst: 1, burstGap: 0, ammo: 40, round: M829A4, roundSoft: M830A1, dispersionMil: 0.2, movingFactor: 2.0, vsArmour: true, vsSoft: true },
  cn08: { name: '120 mm CN08 L/55', kind: 'gun', range: 3500, airRange: 0, reload: 5.2, burst: 1, burstGap: 0, ammo: 40, round: DM63, roundSoft: DM11, dispersionMil: 0.2, movingFactor: 1.9, vsArmour: true, vsSoft: true },
  rh120: { name: '120 mm Rh 120 L/44', kind: 'gun', range: 3300, airRange: 0, reload: 6.2, burst: 1, burstGap: 0, ammo: 42, round: DM53, roundSoft: DM11, dispersionMil: 0.22, movingFactor: 2.2, vsArmour: true, vsSoft: true },
  a46m5: { name: '125 mm 2A46M-5', kind: 'gun', range: 3200, airRange: 0, reload: 7.0, burst: 1, burstGap: 0, ammo: 42, round: BM60, roundSoft: OF26, dispersionMil: 0.25, movingFactor: 2.5, vsArmour: true, vsSoft: true },
  a46m5b: { name: '125 mm 2A46M-5', kind: 'gun', range: 3000, airRange: 0, reload: 7.4, burst: 1, burstGap: 0, ammo: 42, round: BM60, roundSoft: OF26, dispersionMil: 0.3, movingFactor: 3.0, vsArmour: true, vsSoft: true },
  m242: { name: '25 mm M242', kind: 'autocannon', range: 2200, airRange: 1500, droneFcs: 1.25, reload: 1.4, burst: 3, burstGap: 0.3, ammo: 300, round: M919, roundSoft: M792, dispersionMil: 0.8, movingFactor: 1.8, vsArmour: true, vsSoft: true },
  zssw30: { name: '30 mm ZSSW-30', kind: 'autocannon', range: 2400, airRange: 1600, droneFcs: 1.5, reload: 1.4, burst: 3, burstGap: 0.28, ammo: 300, round: MK258, roundSoft: MK238, dispersionMil: 0.75, movingFactor: 1.7, vsArmour: true, vsSoft: true },
  a42: { name: '30 mm 2A42', kind: 'autocannon', range: 2200, airRange: 1500, reload: 1.4, burst: 4, burstGap: 0.2, ammo: 500, round: UBR8, roundSoft: UOF8, dispersionMil: 0.9, movingFactor: 2.0, vsArmour: true, vsSoft: true },
  a72: { name: '30 mm 2A72', kind: 'autocannon', range: 2200, airRange: 1500, reload: 1.5, burst: 3, burstGap: 0.22, ammo: 500, round: UBR8, roundSoft: UOF8, dispersionMil: 1.0, movingFactor: 2.0, vsArmour: true, vsSoft: true },
  a70atgm: { name: '100 mm 2A70 (9M117)', kind: 'atgm', range: 4500, airRange: 0, reload: 11, burst: 1, burstGap: 0, ammo: 8, round: BASTION, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  a70he: { name: '100 mm 2A70 HE', kind: 'gun', range: 3600, airRange: 0, reload: 6.0, burst: 1, burstGap: 0, ammo: 22, round: OF32, dispersionMil: 0.45, movingFactor: 2.2, vsArmour: false, vsSoft: true },
  a42heli: { name: '30 mm 2A42', kind: 'autocannon', range: 2000, airRange: 1500, reload: 1.6, burst: 6, burstGap: 0.12, ammo: 460, round: UBR8, roundSoft: UOF8, dispersionMil: 1.6, movingFactor: 1.2, vsArmour: true, vsSoft: true },
  tow2b: { name: 'TOW-2B', kind: 'atgm', range: 3750, airRange: 0, reload: 13, burst: 1, burstGap: 0, ammo: 7, round: TOW2B, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  spikeVeh: { name: 'Spike-LR', kind: 'atgm', range: 4000, airRange: 0, reload: 14, burst: 1, burstGap: 0, ammo: 4, round: SPIKE_LR, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  kornet: { name: '9K135 Kornet (3)', kind: 'atgm', range: 5500, airRange: 0, reload: 12, burst: 1, burstGap: 0, ammo: 3, round: KORNET, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  kornetInf: { name: '9K135 Kornet (4)', kind: 'atgm', range: 5500, airRange: 0, reload: 12, burst: 1, burstGap: 0, ammo: 4, round: KORNET, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true },
  javelin: { name: 'FGM-148 Javelin', kind: 'atgm', range: 2500, airRange: 0, reload: 20, burst: 1, burstGap: 0, ammo: 3, round: JAVELIN, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  spikeInf: { name: 'Spike-LR', kind: 'atgm', range: 4000, airRange: 0, reload: 20, burst: 1, burstGap: 0, ammo: 2, round: SPIKE_LR, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  carlGustaf: { name: 'Carl-Gustaf 84 mm', kind: 'rocket', range: 700, airRange: 0, reload: 9, burst: 1, burstGap: 0, ammo: 5, round: CG84, dispersionMil: 3.0, movingFactor: 0, vsArmour: true, vsSoft: false },
  rpg7v2: { name: 'RPG-7V2', kind: 'rocket', range: 500, airRange: 0, reload: 8, burst: 1, burstGap: 0, ammo: 6, round: PG7VR, dispersionMil: 3.5, movingFactor: 0, vsArmour: true, vsSoft: true },
  metis: { name: '9K115-2 Metis-M1', kind: 'atgm', range: 2000, airRange: 0, reload: 18, burst: 1, burstGap: 0, ammo: 2, round: METIS, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  jagm: { name: 'AGM-179 JAGM (8)', kind: 'atgm', range: 8000, airRange: 0, reload: 6, burst: 1, burstGap: 0, ammo: 8, round: JAGM, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  vikhr: { name: '9M127 Wichr-1 (12)', kind: 'atgm', range: 10000, airRange: 0, reload: 6, burst: 1, burstGap: 0, ammo: 12, round: VIKHR, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  hydra: { name: 'Hydra 70, niekierowane', kind: 'rocket', range: 3000, airRange: 0, reload: 1.3, burst: 4, burstGap: 0.14, ammo: 38, round: HYDRA, dispersionMil: 3.5, movingFactor: 1.2, vsArmour: true, vsSoft: true },
  s8: { name: 'S-8, niekierowane', kind: 'rocket', range: 2800, airRange: 0, reload: 1.3, burst: 4, burstGap: 0.14, ammo: 40, round: S8, dispersionMil: 4, movingFactor: 1.2, vsArmour: true, vsSoft: true },
  m230: { name: '30 mm M230', kind: 'autocannon', range: 1800, airRange: 1000, reload: 1.8, burst: 6, burstGap: 0.1, ammo: 1200, round: M789, dispersionMil: 2.2, movingFactor: 1, vsArmour: true, vsSoft: true },
  xm914: { name: '30 mm XM914', kind: 'autocannon', range: 2000, airRange: 2500, reload: 1.5, burst: 4, burstGap: 0.25, ammo: 300, round: M789, dispersionMil: 1.2, movingFactor: 1.8, vsArmour: true, vsSoft: true },
  stinger: { name: 'FIM-92 Stinger', kind: 'sam', range: 0, airRange: 4800, reload: 6, burst: 1, burstGap: 0, ammo: 4, round: STINGER, dispersionMil: 0, movingFactor: 1, vsArmour: false, vsSoft: false },
  wierba: { name: '9K333 Wierba (4)', kind: 'sam', range: 0, airRange: 6000, reload: 5.5, burst: 1, burstGap: 0, ammo: 4, round: PIORUN, dispersionMil: 0, movingFactor: 1, vsArmour: false, vsSoft: false },
  piorun: { name: 'Piorun (4)', kind: 'sam', range: 0, airRange: 6500, reload: 5.5, burst: 1, burstGap: 0, ammo: 4, round: PIORUN, dispersionMil: 0, movingFactor: 1, vsArmour: false, vsSoft: false },
  piorunPoprad: { name: 'Piorun (8)', kind: 'sam', range: 0, airRange: 6500, reload: 2.5, burst: 1, burstGap: 0, ammo: 8, round: PIORUN, dispersionMil: 0, movingFactor: 1, vsArmour: false, vsSoft: false },
  a38m: { name: '2 × 30 mm 2A38M', kind: 'aagun', range: 2000, airRange: 4000, reload: 1.4, burst: 10, burstGap: 0.05, ammo: 1400, round: UBR8, roundSoft: UOF8, dispersionMil: 1.5, movingFactor: 1.5, vsArmour: true, vsSoft: true },
  sam57e6: { name: '57E6 (Pancyr-S1)', kind: 'sam', range: 0, airRange: 20000, reload: 6, burst: 1, burstGap: 0, ammo: 12, round: R57E6, dispersionMil: 0, movingFactor: 0, vsArmour: false, vsSoft: false },
  camm: { name: 'CAMM (Narew)', kind: 'sam', range: 0, airRange: 25000, reload: 6, burst: 1, burstGap: 0, ammo: 8, round: RCAMM, dispersionMil: 0, movingFactor: 0, vsArmour: false, vsSoft: false },
  m121: { name: '120 mm moździerz M121', kind: 'mortar', range: 6200, airRange: 0, reload: 15, burst: 4, burstGap: 2.5, ammo: 69, round: M933, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 400, sdPerKm: 9, shellSpeed: 270 },
  rak120: { name: '120 mm moździerz M120K Rak', kind: 'mortar', range: 6500, airRange: 0, reload: 12, burst: 4, burstGap: 2.0, ammo: 46, round: M933, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 500, sdPerKm: 8.5, shellSpeed: 280 },
  chosta: { name: '120 mm 2A80', kind: 'mortar', range: 6000, airRange: 0, reload: 15, burst: 4, burstGap: 2.8, ammo: 60, round: OF843B, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 450, sdPerKm: 10, shellSpeed: 270 },
  m284: { name: '155 mm haubica M284', kind: 'howitzer', range: 20000, airRange: 0, reload: 25, burst: 3, burstGap: 4, ammo: 30, round: M795, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 2000, sdPerKm: 6, shellSpeed: 450 },
  krab155: { name: '155 mm haubica Krab', kind: 'howitzer', range: 20000, airRange: 0, reload: 23, burst: 3, burstGap: 3.2, ammo: 30, round: M795, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 2000, sdPerKm: 5.8, shellSpeed: 450 },
  msta152: { name: '152 mm haubica 2A64', kind: 'howitzer', range: 20000, airRange: 0, reload: 25, burst: 3, burstGap: 4, ammo: 30, round: OF45, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 2000, sdPerKm: 8, shellSpeed: 440 },
  himars: { name: '227 mm GMLRS (6)', kind: 'mlrs', range: 30000, airRange: 0, reload: 20, burst: 6, burstGap: 0.4, ammo: 6, round: GMLRS, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 3000, sdPerKm: 1, shellSpeed: 650 },
  homar: { name: '239 mm Homar-K (12)', kind: 'mlrs', range: 30000, airRange: 0, reload: 22, burst: 6, burstGap: 0.4, ammo: 12, round: CHUNMOO, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 3000, sdPerKm: 1.2, shellSpeed: 650 },
  tornado: { name: '300 mm Tornado-S (12)', kind: 'mlrs', range: 30000, airRange: 0, reload: 25, burst: 12, burstGap: 0.4, ammo: 12, round: TORNADO, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 3000, sdPerKm: 4, shellSpeed: 620 },
  wkm: { ...smallArms('WKM-B 12,7 mm', 1500, 1, 3, 0.09), hmg: true },
  coax: smallArms('KM 7,62 mm', 900, 1, 6, 0.06),
  m4: smallArms('karabinki M4', 500, 1, 0.7, 0.13),
  m249: smallArms('ręczny km M249', 800, 1, 4.5, 0.055),
  grot: smallArms('karabinki MSBS Grot', 500, 1, 0.75, 0.13),
  ukm2000: smallArms('ręczny km UKM-2000', 850, 1, 4.5, 0.055),
  ak12: smallArms('karabinki AK-12', 500, 1, 0.7, 0.13),
  pkm: smallArms('ręczny km PKM', 850, 1, 4.5, 0.055),
} satisfies Record<string, WeaponSpec>;

const LIGHT = (f: number, s: number): Armour => ({ hullFront: f, hullSide: s, hullRear: s * 0.8, top: s * 0.6, turretFront: f, turretSide: s, turretRear: s });
const SOFT: Armour = LIGHT(4, 3);
const TANK_APS = { charges: 2, arc: Math.PI * 2, chance: 0.7 };

// --- units ----------------------------------------------------------------------------------
export const UNITS = {
  m1a2: {
    key: 'm1a2', name: 'Czołg M1A2 SEPv3', short: 'M1A2', side: 0, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 18.8, offSpeed: 12.5, turnRate: 35 * DEG, accel: 2.5, amphibious: false,
    armour: { hullFront: 680, hullSide: 85, hullRear: 45, top: 40, turretFront: 760, turretSide: 240, turretRear: 70 },
    size: { l: 7.93, w: 3.66, hullH: 1.45, h: 2.44 }, optics: 3800, thermal: true, signature: 1,
    weapons: [W.m256, W.coax], capacity: 0, smoke: 2, aps: TANK_APS,
  },
  m2a4: {
    key: 'm2a4', name: 'BWP M2A4 Bradley', short: 'M2A4', side: 0, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 17.5, offSpeed: 11.5, turnRate: 38 * DEG, accel: 2.3, amphibious: true,
    armour: LIGHT(55, 35), size: { l: 6.55, w: 3.6, hullH: 1.9, h: 2.98 }, optics: 3400, thermal: true, signature: 0.95,
    weapons: [W.tow2b, W.m242, W.coax], capacity: 1, smoke: 2,
  },
  fmtv: {
    key: 'fmtv', name: 'Ciężarówka M1083 FMTV', short: 'FMTV', side: 0, cls: 'truck', mobility: 'wheeled', hp: 1,
    roadSpeed: 18, offSpeed: 7.5, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 6.8, w: 2.45, hullH: 1.6, h: 2.9 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 2,
  },
  usInf: {
    key: 'usInf', name: 'Drużyna piechoty zmech.', short: 'Drużyna', side: 0, cls: 'infantry', mobility: 'foot', hp: 9,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, thermal: true, signature: 0.3,
    weapons: [W.javelin, W.m249, W.m4], capacity: 0, reconDrones: 1, fpvDrones: 1,
  },
  mshorad: {
    key: 'mshorad', name: 'Plot. M-SHORAD', short: 'M-SHORAD', side: 0, cls: 'aa', mobility: 'wheeled', hp: 1,
    roadSpeed: 22, offSpeed: 12, turnRate: 36 * DEG, accel: 2.0, amphibious: false,
    armour: LIGHT(20, 15), size: { l: 6.95, w: 2.72, hullH: 1.85, h: 3.1 }, optics: 4500, thermal: true, signature: 0.9,
    weapons: [W.stinger, W.xm914], capacity: 0, smoke: 2,
  },
  m1129: {
    key: 'm1129', name: 'Moździerz Stryker M1129 120 mm', short: 'M1129', side: 0, cls: 'mortar', mobility: 'wheeled', hp: 1,
    roadSpeed: 22, offSpeed: 10.5, turnRate: 36 * DEG, accel: 2.0, amphibious: false,
    armour: LIGHT(30, 30), size: { l: 6.95, w: 2.72, hullH: 1.85, h: 2.9 }, optics: 1500, signature: 0.85,
    weapons: [W.m121], capacity: 0,
  },
  paladin: {
    key: 'paladin', name: 'Haubica M109A7 Paladin', short: 'M109A7', side: 0, cls: 'artillery', mobility: 'tracked', hp: 1,
    roadSpeed: 15, offSpeed: 9.5, turnRate: 30 * DEG, accel: 1.8, amphibious: false,
    armour: LIGHT(28, 18), size: { l: 9.1, w: 3.15, hullH: 1.9, h: 3.25 }, optics: 1800, signature: 1.0,
    weapons: [W.m284], capacity: 0,
  },
  himars: {
    key: 'himars', name: 'Wyrzutnia M142 HIMARS', short: 'HIMARS', side: 0, cls: 'artillery', mobility: 'wheeled', hp: 1,
    roadSpeed: 19, offSpeed: 8, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: LIGHT(10, 6), size: { l: 7.0, w: 2.4, hullH: 1.6, h: 3.2 }, optics: 1600, signature: 0.95,
    weapons: [W.himars], capacity: 0,
  },
  hemtt: {
    key: 'hemtt', name: 'HEMTT z amunicją', short: 'HEMTT amun.', side: 0, cls: 'supply', mobility: 'wheeled', hp: 1,
    roadSpeed: 18, offSpeed: 7.5, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 6.8, w: 2.45, hullH: 1.6, h: 2.9 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 0, supply: 600,
  },
  ah64: {
    key: 'ah64', name: 'Śmigłowiec AH-64E Apache', short: 'AH-64E', side: 0, cls: 'heli', mobility: 'air', hp: 1.15,
    roadSpeed: 76, offSpeed: 76, turnRate: 52 * DEG, accel: 8.5, amphibious: true,
    armour: LIGHT(16, 12), size: { l: 15.0, w: 3.3, hullH: 2.5, h: 4.1 }, optics: 5200, thermal: true, signature: 1.15,
    weapons: [W.jagm, W.m230], pods: W.hydra, capacity: 0, flightAlt: 35,
  },
  k2: {
    key: 'k2', name: 'Czołg K2GF', short: 'K2GF', side: 0, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 19.5, offSpeed: 13.8, turnRate: 38 * DEG, accel: 2.8, amphibious: false,
    armour: { hullFront: 620, hullSide: 80, hullRear: 40, top: 38, turretFront: 700, turretSide: 220, turretRear: 65 },
    size: { l: 7.5, w: 3.6, hullH: 1.35, h: 2.24 }, optics: 3800, thermal: true, signature: 0.95,
    weapons: [W.cn08, W.coax], capacity: 0, smoke: 2, aps: TANK_APS,
  },
  m1a2pl: {
    key: 'm1a2pl', name: 'Czołg M1A2 SEPv3', short: 'M1A2 SEPv3', side: 0, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 18.8, offSpeed: 12.5, turnRate: 35 * DEG, accel: 2.5, amphibious: false,
    armour: { hullFront: 680, hullSide: 85, hullRear: 45, top: 40, turretFront: 760, turretSide: 240, turretRear: 70 },
    size: { l: 7.93, w: 3.66, hullH: 1.45, h: 2.44 }, optics: 3800, thermal: true, signature: 1,
    weapons: [W.m256, W.coax], capacity: 0, smoke: 2, aps: TANK_APS,
  },
  borsuk: {
    key: 'borsuk', name: 'BWP Borsuk', short: 'Borsuk', side: 0, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 18.0, offSpeed: 12.0, turnRate: 38 * DEG, accel: 2.4, amphibious: true,
    armour: LIGHT(50, 30), size: { l: 7.6, w: 3.4, hullH: 1.85, h: 2.85 }, optics: 3400, thermal: true, signature: 0.95,
    weapons: [W.spikeVeh, W.zssw30, W.coax], capacity: 1, smoke: 2,
  },
  rosomak: {
    key: 'rosomak', name: 'KTO Rosomak', short: 'Rosomak', side: 0, cls: 'ifv', mobility: 'wheeled', hp: 1,
    roadSpeed: 24, offSpeed: 11, turnRate: 36 * DEG, accel: 2.2, amphibious: true,
    armour: LIGHT(40, 22), size: { l: 7.77, w: 2.83, hullH: 1.9, h: 3.1 }, optics: 3300, thermal: true, signature: 0.95,
    weapons: [W.spikeVeh, W.zssw30, W.coax], capacity: 1, smoke: 2,
  },
  plInf: {
    key: 'plInf', name: 'Drużyna piechoty', short: 'Drużyna', side: 0, cls: 'infantry', mobility: 'foot', hp: 8,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, thermal: true, signature: 0.3,
    weapons: [W.spikeInf, W.carlGustaf, W.ukm2000, W.grot], capacity: 0, reconDrones: 1, fpvDrones: 1,
  },
  jelcz: {
    key: 'jelcz', name: 'Jelcz 442', short: 'Jelcz 442', side: 0, cls: 'truck', mobility: 'wheeled', hp: 1,
    roadSpeed: 18.5, offSpeed: 8, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 7.4, w: 2.55, hullH: 1.65, h: 3.0 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 2,
  },
  jelczS: {
    key: 'jelczS', name: 'Jelcz z amunicją', short: 'Jelcz amun.', side: 0, cls: 'supply', mobility: 'wheeled', hp: 1,
    roadSpeed: 18.5, offSpeed: 8, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 7.4, w: 2.55, hullH: 1.65, h: 3.0 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 0, supply: 600,
  },
  rak: {
    key: 'rak', name: 'Moździerz M120K Rak', short: 'M120K Rak', side: 0, cls: 'mortar', mobility: 'wheeled', hp: 1,
    roadSpeed: 22, offSpeed: 10.5, turnRate: 36 * DEG, accel: 2.0, amphibious: true,
    armour: LIGHT(30, 22), size: { l: 7.77, w: 2.83, hullH: 1.9, h: 3.0 }, optics: 1500, signature: 0.85,
    weapons: [W.rak120], capacity: 0,
  },
  krab: {
    key: 'krab', name: 'Armatohaubica Krab', short: 'Krab', side: 0, cls: 'artillery', mobility: 'tracked', hp: 1,
    roadSpeed: 16, offSpeed: 10, turnRate: 32 * DEG, accel: 1.9, amphibious: false,
    armour: LIGHT(30, 20), size: { l: 9.8, w: 3.6, hullH: 1.8, h: 3.1 }, optics: 1800, signature: 1.0,
    weapons: [W.krab155], capacity: 0,
  },
  homar: {
    key: 'homar', name: 'Wyrzutnia Homar-K', short: 'Homar-K', side: 0, cls: 'artillery', mobility: 'wheeled', hp: 1,
    roadSpeed: 18, offSpeed: 7.5, turnRate: 30 * DEG, accel: 1.6, amphibious: false,
    armour: LIGHT(10, 6), size: { l: 8.6, w: 2.55, hullH: 1.7, h: 3.4 }, optics: 1600, signature: 1.0,
    weapons: [W.homar], capacity: 0,
  },
  poprad: {
    key: 'poprad', name: 'Plot. Poprad', short: 'Poprad', side: 0, cls: 'aa', mobility: 'wheeled', hp: 1,
    roadSpeed: 23, offSpeed: 12, turnRate: 38 * DEG, accel: 2.2, amphibious: false,
    armour: LIGHT(18, 12), size: { l: 5.5, w: 2.45, hullH: 1.9, h: 2.9 }, optics: 4800, thermal: true, signature: 0.85,
    weapons: [W.piorunPoprad, W.wkm], capacity: 0, smoke: 2,
  },
  plAaInf: {
    key: 'plAaInf', name: 'Zespół Piorun + WKM', short: 'Piorun+WKM', side: 0, cls: 'infantry', mobility: 'foot', hp: 5,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, signature: 0.3,
    weapons: [W.piorun, W.wkm, W.grot], capacity: 0,
  },
  usAaInf: {
    key: 'usAaInf', name: 'Zespół Stinger', short: 'Stinger', side: 0, cls: 'infantry', mobility: 'foot', hp: 5,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, signature: 0.3,
    weapons: [W.stinger, W.m249, W.m4], capacity: 0,
  },
  ruAaInf: {
    key: 'ruAaInf', name: 'Zespół Wierba', short: 'Wierba', side: 1, cls: 'infantry', mobility: 'foot', hp: 5,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, signature: 0.3,
    weapons: [W.wierba, W.pkm, W.ak12], capacity: 0,
  },
  plSap: {
    key: 'plSap', name: 'Drużyna saperów', short: 'Saperzy', side: 0, cls: 'infantry', mobility: 'foot', hp: 6,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, thermal: true, signature: 0.3,
    weapons: [W.carlGustaf, W.ukm2000, W.grot], capacity: 0, engineer: { mines: 3, works: 2 },
  },
  usSap: {
    key: 'usSap', name: 'Drużyna saperów', short: 'Saperzy', side: 0, cls: 'infantry', mobility: 'foot', hp: 6,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, thermal: true, signature: 0.3,
    weapons: [W.carlGustaf, W.m249, W.m4], capacity: 0, engineer: { mines: 3, works: 2 },
  },
  ruSap: {
    key: 'ruSap', name: 'Drużyna saperów', short: 'Saperzy', side: 1, cls: 'infantry', mobility: 'foot', hp: 6,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, signature: 0.3,
    weapons: [W.rpg7v2, W.pkm, W.ak12], capacity: 0, engineer: { mines: 3, works: 2 },
  },
  plEw: {
    key: 'plEw', name: 'Stacja zakłóceń Przebiśnieg', short: 'Przebiśnieg', side: 0, cls: 'ew', mobility: 'tracked', hp: 1,
    roadSpeed: 16.5, offSpeed: 9.5, turnRate: 38 * DEG, accel: 1.9, amphibious: true,
    armour: LIGHT(14, 9), size: { l: 6.45, w: 2.85, hullH: 1.85, h: 2.4 }, optics: 1500, signature: 0.95,
    weapons: [], capacity: 0, jammer: { radius: 1500 },
  },
  usEw: {
    key: 'usEw', name: 'Wóz WRE na HMMWV', short: 'HMMWV WRE', side: 0, cls: 'ew', mobility: 'wheeled', hp: 1,
    roadSpeed: 25, offSpeed: 12, turnRate: 40 * DEG, accel: 2.4, amphibious: false,
    armour: SOFT, size: { l: 4.9, w: 2.2, hullH: 1.6, h: 1.95 }, optics: 1600, signature: 0.8,
    weapons: [], capacity: 0, jammer: { radius: 1400 },
  },
  ruEw: {
    key: 'ruEw', name: 'Stacja WRE Borysoglebsk-2', short: 'Borysoglebsk-2', side: 1, cls: 'ew', mobility: 'tracked', hp: 1,
    roadSpeed: 16.5, offSpeed: 9.5, turnRate: 38 * DEG, accel: 1.9, amphibious: true,
    armour: LIGHT(14, 9), size: { l: 6.45, w: 2.85, hullH: 1.85, h: 2.4 }, optics: 1500, signature: 0.95,
    weapons: [], capacity: 0, jammer: { radius: 1700 },
  },
  t90m: {
    key: 't90m', name: 'Czołg T-90M Proryw', short: 'T-90M', side: 1, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 18, offSpeed: 12, turnRate: 34 * DEG, accel: 2.3, amphibious: false,
    armour: { hullFront: 600, hullSide: 100, hullRear: 45, top: 40, turretFront: 660, turretSide: 260, turretRear: 80 },
    size: { l: 6.9, w: 3.6, hullH: 1.3, h: 2.23 }, optics: 3500, thermal: true, signature: 0.9,
    weapons: [W.a46m5, W.coax], capacity: 0, smoke: 2,
  },
  t72b3m: {
    key: 't72b3m', name: 'Czołg T-72B3M', short: 'T-72B3M', side: 1, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 17.5, offSpeed: 11.5, turnRate: 33 * DEG, accel: 2.2, amphibious: false,
    armour: { hullFront: 500, hullSide: 90, hullRear: 40, top: 35, turretFront: 540, turretSide: 230, turretRear: 70 },
    size: { l: 6.9, w: 3.6, hullH: 1.3, h: 2.23 }, optics: 3100, thermal: true, signature: 0.9,
    weapons: [W.a46m5b, W.coax], capacity: 0, smoke: 2,
  },
  bmp2m: {
    key: 'bmp2m', name: 'BWP BMP-2M Biereżok', short: 'BMP-2M', side: 1, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 18, offSpeed: 12, turnRate: 40 * DEG, accel: 2.4, amphibious: true,
    armour: LIGHT(35, 20), size: { l: 6.7, w: 3.15, hullH: 1.45, h: 2.45 }, optics: 3000, thermal: true, signature: 0.85,
    weapons: [W.kornet, W.a42, W.coax], capacity: 1, smoke: 2,
  },
  bmp3: {
    key: 'bmp3', name: 'BWP BMP-3', short: 'BMP-3', side: 1, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 19.4, offSpeed: 12.5, turnRate: 40 * DEG, accel: 2.5, amphibious: true,
    armour: LIGHT(42, 22), size: { l: 7.2, w: 3.3, hullH: 1.5, h: 2.45 }, optics: 3200, thermal: true, signature: 0.9,
    weapons: [W.a70atgm, W.a70he, W.a72, W.coax], capacity: 1, smoke: 2,
  },
  kamaz: {
    key: 'kamaz', name: 'Ciężarówka KAMAZ-5350', short: 'KAMAZ', side: 1, cls: 'truck', mobility: 'wheeled', hp: 1,
    roadSpeed: 18.5, offSpeed: 8, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 7.9, w: 2.55, hullH: 1.7, h: 3.1 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 2,
  },
  ruInf: {
    key: 'ruInf', name: 'Drużyna strzelców zmot.', short: 'Drużyna', side: 1, cls: 'infantry', mobility: 'foot', hp: 8,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1800, signature: 0.3,
    weapons: [W.rpg7v2, W.metis, W.pkm, W.ak12], capacity: 0, reconDrones: 1, fpvDrones: 1,
  },
  ruAtgm: {
    key: 'ruAtgm', name: 'Zespół ppk Kornet', short: 'Kornet', side: 1, cls: 'infantry', mobility: 'foot', hp: 4,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 2400, thermal: true, signature: 0.25,
    weapons: [W.kornetInf, W.ak12], capacity: 0,
  },
  pancyr: {
    key: 'pancyr', name: 'Plot. Pancyr-S1', short: 'Pancyr-S1', side: 1, cls: 'aa', mobility: 'wheeled', hp: 1,
    roadSpeed: 19, offSpeed: 10, turnRate: 30 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 10.2, w: 2.55, hullH: 2.4, h: 4.5 }, optics: 5500, thermal: true, signature: 1.1,
    weapons: [W.sam57e6, W.a38m], capacity: 0,
  },
  narew: {
    key: 'narew', name: 'Plot. Narew (CAMM)', short: 'Narew', side: 0, cls: 'aa', mobility: 'wheeled', hp: 1,
    roadSpeed: 18, offSpeed: 8, turnRate: 30 * DEG, accel: 1.6, amphibious: false,
    armour: LIGHT(10, 6), size: { l: 10.0, w: 2.55, hullH: 1.9, h: 3.6 }, optics: 6000, thermal: true, signature: 1.1,
    weapons: [W.camm], capacity: 0,
  },
  chosta: {
    key: 'chosta', name: 'Moździerz 2S34 Chosta', short: '2S34 Chosta', side: 1, cls: 'mortar', mobility: 'tracked', hp: 1,
    roadSpeed: 16.5, offSpeed: 10.5, turnRate: 38 * DEG, accel: 2.0, amphibious: true,
    armour: LIGHT(25, 18), size: { l: 7.57, w: 2.85, hullH: 1.85, h: 2.83 }, optics: 1500, signature: 0.85,
    weapons: [W.chosta], capacity: 0,
  },
  msta: {
    key: 'msta', name: 'Haubica 2S19 Msta-S', short: '2S19 Msta-S', side: 1, cls: 'artillery', mobility: 'tracked', hp: 1,
    roadSpeed: 15, offSpeed: 9.5, turnRate: 30 * DEG, accel: 1.8, amphibious: false,
    armour: LIGHT(25, 18), size: { l: 9.6, w: 3.58, hullH: 1.75, h: 2.98 }, optics: 1800, signature: 1.0,
    weapons: [W.msta152], capacity: 0,
  },
  tornado: {
    key: 'tornado', name: 'Wyrzutnia 9K515 Tornado-S', short: 'Tornado-S', side: 1, cls: 'artillery', mobility: 'wheeled', hp: 1,
    roadSpeed: 17, offSpeed: 7, turnRate: 28 * DEG, accel: 1.5, amphibious: false,
    armour: SOFT, size: { l: 11.2, w: 3.0, hullH: 1.8, h: 3.3 }, optics: 1600, signature: 1.05,
    weapons: [W.tornado], capacity: 0,
  },
  kamazS: {
    key: 'kamazS', name: 'KAMAZ-5350 z amunicją', short: 'KAMAZ amun.', side: 1, cls: 'supply', mobility: 'wheeled', hp: 1,
    roadSpeed: 18.5, offSpeed: 8, turnRate: 32 * DEG, accel: 1.7, amphibious: false,
    armour: SOFT, size: { l: 7.9, w: 2.55, hullH: 1.7, h: 3.1 }, optics: 1500, signature: 0.9,
    weapons: [], capacity: 0, supply: 600,
  },
  ka52: {
    key: 'ka52', name: 'Śmigłowiec Ka-52', short: 'Ka-52', side: 1, cls: 'heli', mobility: 'air', hp: 1.25,
    roadSpeed: 78, offSpeed: 78, turnRate: 50 * DEG, accel: 8.5, amphibious: true,
    armour: LIGHT(18, 14), size: { l: 16.0, w: 3.2, hullH: 2.8, h: 4.3 }, optics: 5000, thermal: true, signature: 1.2,
    weapons: [W.vikhr, W.a42heli], pods: W.s8, capacity: 0, flightAlt: 38,
  },
  // kept in reserve: no package or mission uses it (see tests/rts-reserve.test.ts)
  mi28: {
    key: 'mi28', name: 'Śmigłowiec Mi-28NM', short: 'Mi-28NM', side: 1, cls: 'heli', mobility: 'air', hp: 1.25,
    roadSpeed: 78, offSpeed: 78, turnRate: 50 * DEG, accel: 8.5, amphibious: true,
    armour: LIGHT(18, 14), size: { l: 16.0, w: 3.2, hullH: 2.8, h: 4.3 }, optics: 5000, thermal: true, signature: 1.2,
    weapons: [W.vikhr, W.a42heli], pods: W.s8, capacity: 0, flightAlt: 38,
  },
} satisfies Record<string, UnitSpec>;

export type UnitKey = keyof typeof UNITS;
export const SPEC: Record<UnitKey, UnitSpec> = UNITS;

// --- reinforcements and support -------------------------------------------------------------
export interface Package {
  id: string;
  faction: Faction;
  label: string;
  cost: number;
  /** vehicles in the package; `passengers` squads ride in the first ones with room */
  units: UnitKey[];
  passengers: UnitKey[];
  /** the package arrives as one battle group */
  grouped: boolean;
  /** engineers and jammers: bought on purpose, never as part of the AI's usual mix (and never by it in a mission) */
  special?: boolean;
}

export const PACKAGES: Package[] = [
  // NATO (US Army)
  { id: 'n-tank', faction: 'nato', label: 'Pluton czołgów 3× M1A2', cost: 520, units: ['m1a2', 'm1a2', 'm1a2'], passengers: [], grouped: true },
  { id: 'n-mix', faction: 'nato', label: 'Zespół M1A2 + M2A4', cost: 310, units: ['m1a2', 'm2a4'], passengers: ['usInf'], grouped: true },
  { id: 'n-ifv', faction: 'nato', label: 'BWP M2A4 + drużyna', cost: 160, units: ['m2a4'], passengers: ['usInf'], grouped: false },
  { id: 'n-truck', faction: 'nato', label: 'FMTV + 2 drużyny', cost: 100, units: ['fmtv'], passengers: ['usInf', 'usInf'], grouped: false },
  { id: 'n-aa', faction: 'nato', label: 'M-SHORAD', cost: 110, units: ['mshorad'], passengers: [], grouped: false },
  { id: 'n-aainf', faction: 'nato', label: 'Zespół Stinger', cost: 50, units: ['usAaInf'], passengers: [], grouped: false },
  { id: 'n-heli', faction: 'nato', label: 'AH-64E Apache', cost: 250, units: ['ah64'], passengers: [], grouped: false },
  { id: 'n-mortar', faction: 'nato', label: 'Moździerze 2× M1129', cost: 140, units: ['m1129', 'm1129'], passengers: [], grouped: false },
  { id: 'n-howitzer', faction: 'nato', label: 'Haubica M109A7 Paladin', cost: 420, units: ['paladin'], passengers: [], grouped: false },
  { id: 'n-mlrs', faction: 'nato', label: 'Wyrzutnia M142 HIMARS', cost: 500, units: ['himars'], passengers: [], grouped: false },
  { id: 'n-supply', faction: 'nato', label: 'HEMTT z amunicją', cost: 60, units: ['hemtt'], passengers: [], grouped: false },
  { id: 'n-eng', faction: 'nato', label: 'Saperzy (FMTV)', cost: 95, units: ['fmtv'], passengers: ['usSap'], grouped: false, special: true },
  { id: 'n-ew', faction: 'nato', label: 'Wóz WRE (HMMWV)', cost: 130, units: ['usEw'], passengers: [], grouped: false, special: true },
  // Polska
  { id: 'p-tank', faction: 'pl', label: 'Pluton czołgów 3× K2GF', cost: 495, units: ['k2', 'k2', 'k2'], passengers: [], grouped: true },
  { id: 'p-tank2', faction: 'pl', label: 'Pluton czołgów 3× M1A2 SEPv3', cost: 520, units: ['m1a2pl', 'm1a2pl', 'm1a2pl'], passengers: [], grouped: true },
  { id: 'p-mix', faction: 'pl', label: 'Zespół 2× M1A2 SEPv3 + Borsuk', cost: 410, units: ['m1a2pl', 'm1a2pl', 'borsuk'], passengers: ['plInf'], grouped: true },
  { id: 'p-ifv', faction: 'pl', label: 'BWP Borsuk + drużyna', cost: 165, units: ['borsuk'], passengers: ['plInf'], grouped: false },
  { id: 'p-apc', faction: 'pl', label: 'KTO Rosomak + drużyna', cost: 145, units: ['rosomak'], passengers: ['plInf'], grouped: false },
  { id: 'p-truck', faction: 'pl', label: 'Jelcz 442 + 2 drużyny', cost: 105, units: ['jelcz'], passengers: ['plInf', 'plInf'], grouped: false },
  { id: 'p-aa', faction: 'pl', label: 'Plot. Poprad', cost: 95, units: ['poprad'], passengers: [], grouped: false },
  { id: 'p-aainf', faction: 'pl', label: 'Zespół Piorun + WKM', cost: 50, units: ['plAaInf'], passengers: [], grouped: false },
  { id: 'p-aa2', faction: 'pl', label: 'Plot. Narew (CAMM)', cost: 185, units: ['narew'], passengers: [], grouped: false },
  { id: 'p-heli', faction: 'pl', label: 'AH-64E Apache', cost: 250, units: ['ah64'], passengers: [], grouped: false },
  { id: 'p-mortar', faction: 'pl', label: 'Moździerze 2× M120K Rak', cost: 145, units: ['rak', 'rak'], passengers: [], grouped: false },
  { id: 'p-howitzer', faction: 'pl', label: 'Armatohaubica Krab', cost: 430, units: ['krab'], passengers: [], grouped: false },
  { id: 'p-mlrs', faction: 'pl', label: 'Wyrzutnia Homar-K', cost: 540, units: ['homar'], passengers: [], grouped: false },
  { id: 'p-supply', faction: 'pl', label: 'Jelcz z amunicją', cost: 60, units: ['jelczS'], passengers: [], grouped: false },
  { id: 'p-eng', faction: 'pl', label: 'Saperzy (Jelcz)', cost: 95, units: ['jelcz'], passengers: ['plSap'], grouped: false, special: true },
  { id: 'p-ew', faction: 'pl', label: 'Zakłócanie: Przebiśnieg', cost: 135, units: ['plEw'], passengers: [], grouped: false, special: true },
  // Rosja
  { id: 'r-tank', faction: 'ru', label: 'Pluton czołgów 3× T-90M', cost: 450, units: ['t90m', 't90m', 't90m'], passengers: [], grouped: true },
  { id: 'r-tank2', faction: 'ru', label: 'Pluton czołgów 3× T-72B3M', cost: 340, units: ['t72b3m', 't72b3m', 't72b3m'], passengers: [], grouped: true },
  { id: 'r-ifv', faction: 'ru', label: 'BMP-2M + drużyna', cost: 140, units: ['bmp2m'], passengers: ['ruInf'], grouped: false },
  { id: 'r-ifv3', faction: 'ru', label: 'BMP-3 + drużyna', cost: 155, units: ['bmp3'], passengers: ['ruInf'], grouped: false },
  { id: 'r-truck', faction: 'ru', label: 'KAMAZ + 2 drużyny', cost: 95, units: ['kamaz'], passengers: ['ruInf', 'ruInf'], grouped: false },
  { id: 'r-aa', faction: 'ru', label: 'Pancyr-S1', cost: 125, units: ['pancyr'], passengers: [], grouped: false },
  { id: 'r-aainf', faction: 'ru', label: 'Zespół Wierba', cost: 50, units: ['ruAaInf'], passengers: [], grouped: false },
  { id: 'r-heli', faction: 'ru', label: 'Ka-52', cost: 250, units: ['ka52'], passengers: [], grouped: false },
  { id: 'r-mortar', faction: 'ru', label: 'Moździerze 2× 2S34 Chosta', cost: 120, units: ['chosta', 'chosta'], passengers: [], grouped: false },
  { id: 'r-howitzer', faction: 'ru', label: 'Haubica 2S19 Msta-S', cost: 400, units: ['msta'], passengers: [], grouped: false },
  { id: 'r-mlrs', faction: 'ru', label: 'Wyrzutnia 9K515 Tornado-S', cost: 490, units: ['tornado'], passengers: [], grouped: false },
  { id: 'r-supply', faction: 'ru', label: 'KAMAZ z amunicją', cost: 55, units: ['kamazS'], passengers: [], grouped: false },
  { id: 'r-eng', faction: 'ru', label: 'Saperzy (KAMAZ)', cost: 90, units: ['kamaz'], passengers: ['ruSap'], grouped: false, special: true },
  { id: 'r-ew', faction: 'ru', label: 'WRE Borysoglebsk-2', cost: 135, units: ['ruEw'], passengers: [], grouped: false, special: true },
];

export function packagesFor(faction: Faction): Package[] {
  return PACKAGES.filter((p) => p.faction === faction);
}

export interface AirstrikeSpec {
  label: string;
  aircraft: string;
  cost: number;
  cooldown: number;
  bombs: number;
  /** bomb spacing along the run (m) */
  spacing: number;
  blastRadius: number;
  lethalRadius: number;
  /** penetration from above for a near-direct hit (mm) */
  pen: number;
  speed: number;
}

export const AIRSTRIKE: Record<Faction, AirstrikeSpec> = {
  nato: { label: 'Nalot F-16C', aircraft: 'F-16C', cost: 170, cooldown: 150, bombs: 6, spacing: 22, blastRadius: 14, lethalRadius: 28, pen: 200, speed: 230 },
  pl: { label: 'Nalot F-16C', aircraft: 'F-16C', cost: 170, cooldown: 150, bombs: 6, spacing: 22, blastRadius: 14, lethalRadius: 28, pen: 200, speed: 230 },
  ru: { label: 'Nalot Su-25SM3', aircraft: 'Su-25SM3', cost: 160, cooldown: 150, bombs: 6, spacing: 24, blastRadius: 14, lethalRadius: 28, pen: 180, speed: 215 },
};

export type MissionJetId = 'f16' | 'f35' | 'su25';

export interface MissionJetSpec extends AirstrikeSpec {
  stealth?: boolean;
}

export const MISSION_JETS: Record<MissionJetId, MissionJetSpec> = {
  f16: { ...AIRSTRIKE.pl },
  f35: {
    label: 'Uderzenie F-35A',
    aircraft: 'F-35A',
    cost: 0,
    cooldown: 150,
    bombs: 2,
    spacing: 6,
    blastRadius: 12,
    lethalRadius: 22,
    pen: 300,
    speed: 230,
    stealth: true,
  },
  su25: { ...AIRSTRIKE.ru },
};

export interface DroneFactionNames {
  recon: string;
  fpv: string;
  mission: string;
  lancet?: string;
}

export const DRONE_NAMES: Record<Faction, DroneFactionNames> = {
  nato: { recon: 'Dron rozpoznawczy (Raven)', fpv: 'Dron FPV', mission: 'RQ-7 Shadow' },
  pl: { recon: 'Dron rozpoznawczy', fpv: 'Dron FPV', mission: 'Dron FlyEye' },
  ru: { recon: 'Dron rozpoznawczy', fpv: 'Dron FPV', mission: 'Orłan-10', lancet: 'Lancet' },
};

export const DRONE = {
  /** squad recon quadcopter */
  reconRange: 3000,
  reconAlt: 60,
  reconSpeed: 20,
  reconLoiter: 90,
  reconVision: 700,
  reconOrbitR: 35,
  reconThermal: false,
  /** squad FPV strike drone */
  fpvRange: 5000,
  fpvAlt: 30,
  fpvSpeed: 35,
  fpvDiveSpeed: 55,
  fpvDiveDist: 90,
  fpvPen: 150,
  /** high-band loitering munition (Lancet) */
  lancetAlt: 120,
  lancetSpeed: 42,
  lancetDiveSpeed: 68,
  lancetDiveDist: 140,
  lancetPen: 180,
  /** support-panel fixed-wing recon missions */
  missionCount: 4,
  missionAlt: 300,
  missionSpeed: 65,
  missionLoiter: 90,
  missionVision: 900,
  missionOrbitR: 160,
  missionThermal: true,
  /** drones below this height above ground (m) are low-band; at or above are high-band */
  lowBandAlt: 40,
  /** small-arms engagement envelope against low squad drones (m) */
  smallArmsRange: 300,
  /** 12.7 mm heavy machine guns engage low drones out to this range (m) */
  hmgRange: 800,
  /** reach of SAMs against high drones (recon missions, Lancets): radar systems and MANPADS-class launchers */
  radarSamRange: 5000,
  manpadsSamRange: 4000,
};

export const FPV_ROUND: Round = round({
  label: 'FPV HEAT', v0: 35, k: 0, pen0: DRONE.fpvPen, damage: 0.75,
  blastRadius: 3.5, lethalRadius: 6, effect: 'heat', topAttack: true,
});

export const LANCET_ROUND: Round = round({
  label: 'Lancet HEAT', v0: 42, k: 0, pen0: DRONE.lancetPen, damage: 0.9,
  blastRadius: 4.5, lethalRadius: 8, effect: 'heat', topAttack: true,
});

export const SMOKE = {
  /** a grenade salvo's cloud: distance ahead of the vehicle, radius, life (s) */
  salvoAhead: 32,
  salvoRadius: 22,
  salvoLife: 55,
  /** a smoke shell's cloud */
  shellRadius: 26,
  shellLife: 70,
  /** seconds a cloud takes to reach full size */
  bloom: 4,
};

export const JAM = {
  /** the mast is up this long after a halt (s) */
  setupS: 6,
  /** chance per second that a drone at the jammer loses its link; it falls to a tenth of it at the edge */
  fpvLoss: 0.5,
  reconLoss: 0.35,
  /** share of FPV drones flown over a fibre-optic cable: no radio link to jam */
  fibreShare: 0.2,
  /** a transmitter is taken a bearing on this often (s), and how far off the fix is (m) */
  fixEveryS: 40,
  fixErrorM: 120,
};

export const FIELD = {
  /** minefield: front and depth (m), mines laid, seconds of work */
  mineFront: 90,
  mineDepth: 26,
  mines: 14,
  layS: 30,
  /** chance per metre driven in a full field that a vehicle finds a mine */
  hitPerM: 0.026,
  /** a squad this close to an enemy field sees it: engineers, other infantry (m) */
  spotEngineerM: 80,
  spotInfantryM: 18,
  /** engineers lift one mine in this many seconds, from this far */
  liftS: 2.5,
  liftM: 60,
  /** prepared position: radius of the cover (m), seconds of work, exposure of a man in it (open ground 1) */
  workRadius: 16,
  digS: 45,
  workProt: 0.3,
  workSignature: 0.7,
  /** engineers mend halted vehicles this close (m): seconds for the running gear and the gun, strength per second up to a limit */
  repairM: 35,
  trackS: 25,
  gunS: 45,
  hpPerS: 0.008,
  hpMax: 0.75,
} as const;

export const FLARE = {
  /** ground lit by an illumination round (m), seconds it burns, and the height it opens at (m) */
  radius: 380,
  life: 45,
  height: 260,
  sinkPerS: 4,
};

export const SUPPLY = {
  /** units within this distance of a halted supply vehicle are rearmed */
  radius: 80,
  /** loadout percent restored per unit every second */
  ratePerSec: 2.5,
  /** supply vehicles refill near their own map edge */
  refillPerSec: 15,
  refillRange: 600,
};

export const DEPOT = {
  /** footprint radius (m) for blast hit detection */
  ammoRadius: 7.5,
  fuelRadius: 9.0,
  /** approximate collision/aim height (m) */
  height: 2.2,
  /** default HP for depots */
  defaultHp: 100,
  /** base multiplier converting HE round power into depot HP loss */
  damageScale: 15,
  /** fuel depots take extra damage from HE/incendiary blasts */
  fuelDamageMult: 1.45,
  /** spotting signature of a depot */
  signature: 1.3,
  /** secondary cook-off explosions when an ammo depot is destroyed */
  ammoSecondaryCount: 5,
  ammoSecondarySpanS: 4.0,
  ammoSecondaryRadius: 40,
  ammoSecondaryLethalRadius: 40,
  ammoSecondaryDamage: 0.55,
  ammoSecondaryArmourDmg: 0.1,
} as const;

/** Bases in a skirmish (sim/base.ts). Index of `stages` and `limit`: the camp's stage (0: in ruins). */
export const BASE = {
  stages: [
    { cost: 0, buildS: 0, hp: 0, income: 0, land: 0 },
    { cost: 0, buildS: 0, hp: 500, income: 0, land: 260 },
    { cost: 180, buildS: 50, hp: 900, income: 3, land: 340 },
    { cost: 300, buildS: 80, hp: 1500, income: 6, land: 430 },
  ],
  buildings: {
    hq: { radius: 17, hp: 500 },
    supply: { radius: 9, hp: 160, cost: 80, buildS: 25, limit: [0, 1, 2, 4] },
    barracks: { radius: 11, hp: 260, cost: 120, buildS: 35, limit: [0, 1, 1, 2] },
    outpost: { radius: 8, hp: 260, cost: 120, buildS: 40, limit: [0, 1, 2, 4] },
    nest: { radius: 11, cost: 40, buildS: 20, limit: [0, 3, 5, 8] },
  },
  /** strength of a building site, as a share of the finished building */
  siteHp: 0.25,
  rebuildCost: 120,
  rebuildS: 60,
  rebuildAfterS: 45,
  /** the enemy's victory points for a camp brought down (a siege moves its clock instead: siege.ts) */
  hqVictory: 150,
  /** command points every 10 s */
  supplyIncome: 4,
  outpostIncome: 2,
  /** trucks bringing in the two above (haul.ts): where they come on to the map (m along the road), the first and the least load (as so many tens of seconds of income), how much faster than others their drivers go over fields they know, time to unload, wait after a loss, shortest gap between haul-loss messages per side, and longest drive one way (s) */
  haul: { startM: 160, first: 8, least: 3, fieldPace: 1.7, reachM: 14, unloadS: 8, replaceS: 45, lostEveryS: 30, limitS: 900 },
  /** outposts: from the centre of a held place, from one another, and the land they open (m) */
  outpostLand: 340,
  outpostApart: 420,
  outpostBuildLand: 200,
  /** how far an outpost's lookout and a camp's tower see, against an average squad's eyes (m) */
  lookoutM: 1100,
  lookoutH: 7,
  supplyReach: 60,
  manReach: 70,
  /** seconds for one man in barracks (twice as long in the camp) */
  manS: 14,
  workshopReach: 60,
  maxSlope: 0.15,
  maxStep: 1.7,
  /** trucks bringing the building (m/s) and the longest way that counts (s) */
  truckMps: 14,
  maxWayS: 60,
  ruinS: 180,
  mendAfterS: 45,
  mendPerS: 0.004,
  /** the owner is told of enemies seen this close to a building (m), at most once in so many seconds */
  alarmM: 900,
  alarmEveryS: 90,
};

export const BRIDGE = {
  /** default HP for destructible bridges */
  hp: 1200,
  /** base multiplier converting HE round power into bridge HP loss */
  damageScale: 15,
  /** HP fraction at or below which a bridge enters the damaged state */
  damagedAt: 0.5,
} as const;

export const DEPOT_SECONDARY_ROUND: Round = round({
  label: 'Ammo Depot Blast',
  v0: 0,
  k: 0,
  pen0: 35,
  damage: DEPOT.ammoSecondaryDamage,
  blastRadius: DEPOT.ammoSecondaryRadius,
  lethalRadius: DEPOT.ammoSecondaryLethalRadius,
  effect: 'he',
});

const pkg = (faction: Faction, id: string) => packagesFor(faction).find((p) => p.id === id)!;

/** Opening force of each faction, laid out around its deployment zone. */
export const START_FORCE: Record<Faction, Package[]> = {
  nato: [
    pkg('nato', 'n-tank'), pkg('nato', 'n-tank'),
    pkg('nato', 'n-ifv'), pkg('nato', 'n-ifv'), pkg('nato', 'n-ifv'),
    pkg('nato', 'n-truck'), pkg('nato', 'n-truck'),
    pkg('nato', 'n-aa'), pkg('nato', 'n-aainf'), pkg('nato', 'n-heli'),
  ],
  pl: [
    pkg('pl', 'p-tank'), pkg('pl', 'p-mix'),
    pkg('pl', 'p-ifv'), pkg('pl', 'p-apc'), pkg('pl', 'p-apc'),
    pkg('pl', 'p-truck'), pkg('pl', 'p-truck'),
    pkg('pl', 'p-aa'), pkg('pl', 'p-aainf'), pkg('pl', 'p-heli'),
  ],
  ru: [
    pkg('ru', 'r-tank'), pkg('ru', 'r-tank'), pkg('ru', 'r-tank2'),
    pkg('ru', 'r-ifv'), pkg('ru', 'r-ifv'), pkg('ru', 'r-ifv'),
    pkg('ru', 'r-truck'), pkg('ru', 'r-truck'),
    pkg('ru', 'r-aa'), pkg('ru', 'r-aainf'), pkg('ru', 'r-heli'),
  ],
};

/** Opening force when both western armies fight together on side 0 (independent of who leads). */
export const ALLIED_START: Package[] = [
  pkg('pl', 'p-tank'), pkg('nato', 'n-mix'),
  pkg('nato', 'n-ifv'), pkg('pl', 'p-ifv'), pkg('pl', 'p-apc'), pkg('pl', 'p-apc'),
  pkg('nato', 'n-truck'), pkg('pl', 'p-truck'),
  pkg('nato', 'n-aa'), pkg('nato', 'n-aainf'), pkg('pl', 'p-heli'),
];

export const ECONOMY = {
  startPoints: 250,
  /** command points every 10 s, plus per objective held */
  baseIncome: 12,
  perObjective: 6,
  /** victory points needed to win; each objective held adds 1 per second */
  victoryPoints: 2400,
  captureRadius: 260,
  captureSeconds: 25,
  reinforceDelay: 12,
};
