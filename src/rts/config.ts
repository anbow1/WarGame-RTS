// Cold War RTS ("Żelazna Kurtyna"): every unit, weapon and map constant in one place.
// Units: metres, seconds, radians, mm RHA. Figures are period values (about 1985) rounded for play.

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
export const SIDE_NAME = ['NATO', 'Układ Warszawski'] as const;
export const SIDE_SHORT = ['NATO', 'UW'] as const;

export type UnitClass = 'tank' | 'ifv' | 'truck' | 'infantry' | 'aa' | 'heli' | 'mortar' | 'supply';
export type Mobility = 'tracked' | 'wheeled' | 'foot' | 'air';

/** A flying round: the Tanks AmmoSpec plus what the RTS needs to resolve it. */
export interface Round extends AmmoSpec {
  /** ke = kinetic penetrator, heat = shaped charge, he = blast/fragmentation */
  effect: 'ke' | 'heat' | 'he';
  /** wire/SACLOS guided missile: flies at `v0` towards the target while the gunner holds the sight on it */
  guided: boolean;
  /** radius (m) in which a soldier in the open is likely to be hit by the burst */
  lethalRadius: number;
}

export type WeaponKind = 'gun' | 'autocannon' | 'atgm' | 'rocket' | 'smallarms' | 'aagun' | 'mortar';

export interface WeaponSpec {
  name: string;
  kind: WeaponKind;
  /** maximum effective range against ground targets (m) */
  range: number;
  /** maximum range against aircraft (m); 0 = cannot engage aircraft */
  airRange: number;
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
  /** short label in the roster ("M1A1") */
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
  /** how easy the unit is to see: 1 = a tank in the open */
  signature: number;
  weapons: WeaponSpec[];
  /** infantry squads carried */
  capacity: number;
  /** flight height above terrain for helicopters (m) */
  flightAlt?: number;
  /** smoke grenade salvos carried */
  smoke?: number;
  /** supply vehicles: ammunition carried, in loadout-percent points (100 = one unit's full reload) */
  supply?: number;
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
// Muzzle velocities and penetrations from open period sources (Zaloga, Jane's 1985), rounded.
const M829 = round({ label: 'M829 APFSDS', v0: 1670, k: 3.4e-5, pen0: 540, penLossPerKm: 35, damage: 0.62, effect: 'ke' });
const M830 = round({ label: 'M830 HEAT', v0: 1140, k: 1.6e-4, pen0: 480, damage: 0.5, blastRadius: 4, lethalRadius: 9, effect: 'heat' });
const BM22 = round({ label: '3BM22 APFSDS', v0: 1700, k: 3.6e-5, pen0: 420, penLossPerKm: 40, damage: 0.6, effect: 'ke' });
const OF19 = round({ label: '3OF19 HE-FRAG', v0: 850, k: 2.4e-4, pen0: 60, damage: 0.3, blastRadius: 6, lethalRadius: 14, effect: 'he', tracer: [1, 0.4, 0.15] });
const M791 = round({ label: '25 mm APDS', v0: 1345, k: 6e-4, pen0: 66, penLossPerKm: 25, damage: 0.16, effect: 'ke', tracer: [1, 0.35, 0.15] });
const M792 = round({ label: '25 mm HEI', v0: 1100, k: 9e-4, pen0: 8, damage: 0.08, blastRadius: 1.5, lethalRadius: 4, effect: 'he', tracer: [1, 0.35, 0.15] });
const UBR6 = round({ label: '30 mm AP', v0: 970, k: 6.5e-4, pen0: 55, penLossPerKm: 25, damage: 0.15, effect: 'ke', tracer: [0.4, 1, 0.3] });
const UOF8 = round({ label: '30 mm HE', v0: 960, k: 9e-4, pen0: 8, damage: 0.08, blastRadius: 1.5, lethalRadius: 4.5, effect: 'he', tracer: [0.4, 1, 0.3] });
const TOW2 = round({ label: 'BGM-71 TOW-2', v0: 280, k: 0, pen0: 800, damage: 0.75, blastRadius: 2, lethalRadius: 6, effect: 'heat', guided: true });
const KONKURS = round({ label: '9M113 Konkurs', v0: 208, k: 0, pen0: 600, damage: 0.72, blastRadius: 2, lethalRadius: 6, effect: 'heat', guided: true });
const DRAGON = round({ label: 'M47 Dragon', v0: 100, k: 0, pen0: 450, damage: 0.65, blastRadius: 2, lethalRadius: 5, effect: 'heat', guided: true });
const PG7 = round({ label: 'PG-7VL', v0: 295, k: 3.5e-4, pen0: 500, damage: 0.55, blastRadius: 2, lethalRadius: 5, effect: 'heat' });
const SHTURM = round({ label: '9M114 Szturm', v0: 400, k: 0, pen0: 560, damage: 0.72, blastRadius: 2, lethalRadius: 6, effect: 'heat', guided: true });
const M50 = round({ label: '20 mm HEI', v0: 1030, k: 1.1e-3, pen0: 25, penLossPerKm: 15, damage: 0.07, blastRadius: 1.2, lethalRadius: 3.5, effect: 'he', tracer: [1, 0.4, 0.2] });
const M329 = round({ label: '107 mm M329 HE', v0: 300, k: 0, pen0: 30, damage: 0.45, blastRadius: 7, lethalRadius: 17, effect: 'he' });
const OF843 = round({ label: '120 mm OF-843 HE', v0: 320, k: 0, pen0: 35, damage: 0.5, blastRadius: 8, lethalRadius: 20, effect: 'he' });
/** off-map artillery shells */
export const ARTY_ROUND: [Round, Round] = [
  round({ label: '155 mm M107 HE', v0: 560, k: 0, pen0: 60, damage: 0.9, blastRadius: 13, lethalRadius: 30, effect: 'he' }),
  round({ label: '122 mm OF-462 HE', v0: 690, k: 0, pen0: 50, damage: 0.75, blastRadius: 11, lethalRadius: 25, effect: 'he' }),
];
const OFZ23 = round({ label: '23 mm OFZ', v0: 970, k: 1.1e-3, pen0: 25, penLossPerKm: 15, damage: 0.07, blastRadius: 1.2, lethalRadius: 3.5, effect: 'he', tracer: [0.5, 1, 0.3] });

// --- weapons --------------------------------------------------------------------------------
const smallArms = (name: string, range: number, firers: number, rps: number, hitAt100: number): WeaponSpec => ({
  name, kind: 'smallarms', range, airRange: 0, reload: 2.5, burst: 1, burstGap: 0, ammo: 9999,
  dispersionMil: 0, movingFactor: 2, hitAt100, roundsPerSec: rps, firers, vsArmour: false, vsSoft: true,
});

const W = {
  m256: { name: '120 mm M256', kind: 'gun', range: 3000, airRange: 0, reload: 6, burst: 1, burstGap: 0, ammo: 40, round: M829, roundSoft: M830, dispersionMil: 0.25, movingFactor: 2.5, vsArmour: true, vsSoft: true },
  d81: { name: '125 mm 2A46', kind: 'gun', range: 2800, airRange: 0, reload: 7.5, burst: 1, burstGap: 0, ammo: 39, round: BM22, roundSoft: OF19, dispersionMil: 0.35, movingFactor: 4, vsArmour: true, vsSoft: true },
  m242: { name: '25 mm M242', kind: 'autocannon', range: 2000, airRange: 1500, reload: 1.4, burst: 3, burstGap: 0.3, ammo: 300, round: M791, roundSoft: M792, dispersionMil: 0.9, movingFactor: 2, vsArmour: true, vsSoft: true },
  a42: { name: '30 mm 2A42', kind: 'autocannon', range: 2000, airRange: 1500, reload: 1.4, burst: 4, burstGap: 0.2, ammo: 500, round: UBR6, roundSoft: UOF8, dispersionMil: 1.0, movingFactor: 2.2, vsArmour: true, vsSoft: true },
  tow: { name: 'TOW-2', kind: 'atgm', range: 3750, airRange: 0, reload: 14, burst: 1, burstGap: 0, ammo: 7, round: TOW2, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  konkurs: { name: '9K113 Konkurs', kind: 'atgm', range: 4000, airRange: 0, reload: 15, burst: 1, burstGap: 0, ammo: 4, round: KONKURS, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  dragon: { name: 'M47 Dragon', kind: 'atgm', range: 1000, airRange: 0, reload: 18, burst: 1, burstGap: 0, ammo: 3, round: DRAGON, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  rpg7: { name: 'RPG-7', kind: 'rocket', range: 330, airRange: 0, reload: 8, burst: 1, burstGap: 0, ammo: 6, round: PG7, dispersionMil: 4, movingFactor: 0, vsArmour: true, vsSoft: false },
  towHeli: { name: 'TOW (8)', kind: 'atgm', range: 3750, airRange: 0, reload: 8, burst: 1, burstGap: 0, ammo: 8, round: TOW2, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  shturm: { name: '9M114 Szturm', kind: 'atgm', range: 5000, airRange: 0, reload: 8, burst: 1, burstGap: 0, ammo: 8, round: SHTURM, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: false },
  m197: { name: '20 mm M197', kind: 'autocannon', range: 1500, airRange: 800, reload: 2, burst: 6, burstGap: 0.08, ammo: 750, round: M50, dispersionMil: 3, movingFactor: 1, vsArmour: true, vsSoft: true },
  yakb: { name: '12,7 mm JakB', kind: 'autocannon', range: 1200, airRange: 800, reload: 2, burst: 6, burstGap: 0.08, ammo: 1400, round: OFZ23, dispersionMil: 3, movingFactor: 1, vsArmour: false, vsSoft: true },
  vulcan: { name: '20 mm M61 Vulcan', kind: 'aagun', range: 1200, airRange: 1600, reload: 1.6, burst: 8, burstGap: 0.05, ammo: 2100, round: M50, dispersionMil: 2, movingFactor: 2, vsArmour: true, vsSoft: true },
  shilka: { name: '4 × 23 mm AZP-23', kind: 'aagun', range: 2000, airRange: 2500, reload: 1.6, burst: 10, burstGap: 0.05, ammo: 2000, round: OFZ23, dispersionMil: 1.6, movingFactor: 1.5, vsArmour: true, vsSoft: true },
  m30: { name: '107 mm moździerz M30', kind: 'mortar', range: 4800, airRange: 0, reload: 16, burst: 4, burstGap: 2.5, ammo: 72, round: M329, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 400, sdPerKm: 11, shellSpeed: 260 },
  sani: { name: '120 mm moździerz 2B11', kind: 'mortar', range: 5400, airRange: 0, reload: 18, burst: 4, burstGap: 3, ammo: 60, round: OF843, dispersionMil: 0, movingFactor: 0, vsArmour: true, vsSoft: true, minRange: 450, sdPerKm: 13, shellSpeed: 270 },
  coax: smallArms('KM 7,62 mm', 900, 1, 6, 0.06),
  rifles: smallArms('karabinki', 450, 1, 0.6, 0.12),
  mg: smallArms('ręczny km', 800, 1, 4, 0.05),
} satisfies Record<string, WeaponSpec>;

const LIGHT = (f: number, s: number): Armour => ({ hullFront: f, hullSide: s, hullRear: s * 0.8, top: s * 0.6, turretFront: f, turretSide: s, turretRear: s });
const SOFT: Armour = LIGHT(4, 3);

// --- units ----------------------------------------------------------------------------------
export const UNITS = {
  m1: {
    key: 'm1', name: 'Czołg M1A1 Abrams', short: 'M1A1', side: 0, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 18.5, offSpeed: 12, turnRate: 34 * DEG, accel: 2.4, amphibious: false,
    armour: { hullFront: 560, hullSide: 70, hullRear: 40, top: 30, turretFront: 620, turretSide: 200, turretRear: 60 },
    size: { l: 7.9, w: 3.66, hullH: 1.45, h: 2.44 }, optics: 3000, signature: 1,
    weapons: [W.m256, W.coax], capacity: 0, smoke: 2,
  },
  bradley: {
    key: 'bradley', name: 'BWP M2A2 Bradley', short: 'M2A2', side: 0, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 17, offSpeed: 11, turnRate: 38 * DEG, accel: 2.2, amphibious: true,
    armour: LIGHT(45, 30), size: { l: 6.55, w: 3.6, hullH: 1.9, h: 2.98 }, optics: 2600, signature: 0.95,
    weapons: [W.tow, W.m242, W.coax], capacity: 1, smoke: 2,
  },
  m35: {
    key: 'm35', name: 'Ciężarówka M35A2', short: 'M35', side: 0, cls: 'truck', mobility: 'wheeled', hp: 1,
    roadSpeed: 15.5, offSpeed: 6, turnRate: 30 * DEG, accel: 1.5, amphibious: false,
    armour: SOFT, size: { l: 6.7, w: 2.4, hullH: 1.6, h: 2.9 }, optics: 1200, signature: 0.9,
    weapons: [], capacity: 2,
  },
  usInf: {
    key: 'usInf', name: 'Drużyna piechoty zmech.', short: 'Drużyna', side: 0, cls: 'infantry', mobility: 'foot', hp: 9,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1500, signature: 0.3,
    weapons: [W.dragon, W.mg, W.rifles], capacity: 0,
  },
  vulcan: {
    key: 'vulcan', name: 'Plot. M163 Vulcan', short: 'M163', side: 0, cls: 'aa', mobility: 'tracked', hp: 1,
    roadSpeed: 17, offSpeed: 10, turnRate: 40 * DEG, accel: 2, amphibious: true,
    armour: LIGHT(38, 38), size: { l: 4.9, w: 2.7, hullH: 1.85, h: 2.7 }, optics: 2500, signature: 0.9,
    weapons: [W.vulcan], capacity: 0,
  },
  m106: {
    key: 'm106', name: 'Moździerz samobieżny M106A2', short: 'M106', side: 0, cls: 'mortar', mobility: 'tracked', hp: 1,
    roadSpeed: 17, offSpeed: 10, turnRate: 40 * DEG, accel: 2, amphibious: true,
    armour: LIGHT(30, 30), size: { l: 4.9, w: 2.7, hullH: 1.85, h: 2.3 }, optics: 1200, signature: 0.85,
    weapons: [W.m30], capacity: 0,
  },
  m35s: {
    key: 'm35s', name: 'M35A2 z amunicją', short: 'M35 amun.', side: 0, cls: 'supply', mobility: 'wheeled', hp: 1,
    roadSpeed: 15.5, offSpeed: 6, turnRate: 30 * DEG, accel: 1.5, amphibious: false,
    armour: SOFT, size: { l: 6.7, w: 2.4, hullH: 1.6, h: 2.9 }, optics: 1200, signature: 0.9,
    weapons: [], capacity: 0, supply: 600,
  },
  cobra: {
    key: 'cobra', name: 'Śmigłowiec AH-1F Cobra', short: 'AH-1F', side: 0, cls: 'heli', mobility: 'air', hp: 1,
    roadSpeed: 62, offSpeed: 62, turnRate: 50 * DEG, accel: 8, amphibious: true,
    armour: LIGHT(12, 10), size: { l: 13.6, w: 3.3, hullH: 2.5, h: 4.1 }, optics: 4000, signature: 1.2,
    weapons: [W.towHeli, W.m197], capacity: 0, flightAlt: 35,
  },
  t72: {
    key: 't72', name: 'Czołg T-72A', short: 'T-72A', side: 1, cls: 'tank', mobility: 'tracked', hp: 1,
    roadSpeed: 16.7, offSpeed: 11, turnRate: 32 * DEG, accel: 2.0, amphibious: false,
    armour: { hullFront: 400, hullSide: 80, hullRear: 40, top: 30, turretFront: 420, turretSide: 220, turretRear: 70 },
    size: { l: 6.9, w: 3.6, hullH: 1.3, h: 2.23 }, optics: 2400, signature: 0.9,
    weapons: [W.d81, W.coax], capacity: 0, smoke: 2,
  },
  bmp2: {
    key: 'bmp2', name: 'BWP BMP-2', short: 'BMP-2', side: 1, cls: 'ifv', mobility: 'tracked', hp: 1,
    roadSpeed: 18, offSpeed: 12, turnRate: 40 * DEG, accel: 2.4, amphibious: true,
    armour: LIGHT(30, 18), size: { l: 6.7, w: 3.15, hullH: 1.45, h: 2.45 }, optics: 2200, signature: 0.85,
    weapons: [W.konkurs, W.a42, W.coax], capacity: 1, smoke: 1,
  },
  ural: {
    key: 'ural', name: 'Ciężarówka Ural-375D', short: 'Ural', side: 1, cls: 'truck', mobility: 'wheeled', hp: 1,
    roadSpeed: 16.5, offSpeed: 6.5, turnRate: 30 * DEG, accel: 1.5, amphibious: false,
    armour: SOFT, size: { l: 7.4, w: 2.7, hullH: 1.7, h: 2.98 }, optics: 1200, signature: 0.9,
    weapons: [], capacity: 2,
  },
  sovInf: {
    key: 'sovInf', name: 'Drużyna zmotoryzowana', short: 'Drużyna', side: 1, cls: 'infantry', mobility: 'foot', hp: 8,
    roadSpeed: 1.9, offSpeed: 1.6, turnRate: 3, accel: 1, amphibious: false,
    armour: SOFT, size: { l: 1, w: 1, hullH: 1.7, h: 1.8 }, optics: 1500, signature: 0.3,
    weapons: [W.rpg7, W.mg, W.rifles], capacity: 0,
  },
  shilka: {
    key: 'shilka', name: 'Plot. ZSU-23-4 Szyłka', short: 'ZSU-23-4', side: 1, cls: 'aa', mobility: 'tracked', hp: 1,
    roadSpeed: 14, offSpeed: 9, turnRate: 36 * DEG, accel: 1.8, amphibious: false,
    armour: LIGHT(15, 15), size: { l: 6.5, w: 3.1, hullH: 1.6, h: 3.8 }, optics: 2500, signature: 0.9,
    weapons: [W.shilka], capacity: 0,
  },
  sani: {
    key: 'sani', name: 'Moździerz 2S12 Sani (GAZ-66)', short: '2S12', side: 1, cls: 'mortar', mobility: 'wheeled', hp: 1,
    roadSpeed: 16, offSpeed: 7, turnRate: 32 * DEG, accel: 1.6, amphibious: false,
    armour: SOFT, size: { l: 5.8, w: 2.3, hullH: 1.5, h: 2.5 }, optics: 1200, signature: 0.85,
    weapons: [W.sani], capacity: 0,
  },
  urals: {
    key: 'urals', name: 'Ural-375D z amunicją', short: 'Ural amun.', side: 1, cls: 'supply', mobility: 'wheeled', hp: 1,
    roadSpeed: 16.5, offSpeed: 6.5, turnRate: 30 * DEG, accel: 1.5, amphibious: false,
    armour: SOFT, size: { l: 7.4, w: 2.7, hullH: 1.7, h: 2.98 }, optics: 1200, signature: 0.9,
    weapons: [], capacity: 0, supply: 600,
  },
  hind: {
    key: 'hind', name: 'Śmigłowiec Mi-24W', short: 'Mi-24W', side: 1, cls: 'heli', mobility: 'air', hp: 1.3,
    roadSpeed: 68, offSpeed: 68, turnRate: 40 * DEG, accel: 7, amphibious: true,
    armour: LIGHT(20, 14), size: { l: 17.5, w: 3, hullH: 3.5, h: 4.4 }, optics: 4000, signature: 1.4,
    weapons: [W.shturm, W.yakb], capacity: 0, flightAlt: 40,
  },
} satisfies Record<string, UnitSpec>;

export type UnitKey = keyof typeof UNITS;
export const SPEC: Record<UnitKey, UnitSpec> = UNITS;

// --- reinforcements and support -------------------------------------------------------------
export interface Package {
  id: string;
  label: string;
  cost: number;
  /** vehicles in the package; `passengers` squads ride in the first ones with room */
  units: UnitKey[];
  passengers: UnitKey[];
  /** the package arrives as one battle group */
  grouped: boolean;
}

export const PACKAGES: [Package[], Package[]] = [
  [
    { id: 'n-tank', label: 'Pluton czołgów 3× M1A1', cost: 480, units: ['m1', 'm1', 'm1'], passengers: [], grouped: true },
    { id: 'n-ifv', label: 'BWP M2A2 + drużyna', cost: 150, units: ['bradley'], passengers: ['usInf'], grouped: false },
    { id: 'n-truck', label: 'M35 + 2 drużyny', cost: 90, units: ['m35'], passengers: ['usInf', 'usInf'], grouped: false },
    { id: 'n-aa', label: 'M163 Vulcan', cost: 80, units: ['vulcan'], passengers: [], grouped: false },
    { id: 'n-heli', label: 'AH-1F Cobra', cost: 220, units: ['cobra'], passengers: [], grouped: false },
    { id: 'n-mortar', label: 'Moździerze 2× M106A2', cost: 140, units: ['m106', 'm106'], passengers: [], grouped: false },
    { id: 'n-supply', label: 'M35 z amunicją', cost: 60, units: ['m35s'], passengers: [], grouped: false },
  ],
  [
    { id: 'w-tank', label: 'Pluton czołgów 3× T-72A', cost: 330, units: ['t72', 't72', 't72'], passengers: [], grouped: true },
    { id: 'w-ifv', label: 'BMP-2 + drużyna', cost: 120, units: ['bmp2'], passengers: ['sovInf'], grouped: false },
    { id: 'w-truck', label: 'Ural + 2 drużyny', cost: 80, units: ['ural'], passengers: ['sovInf', 'sovInf'], grouped: false },
    { id: 'w-aa', label: 'ZSU-23-4 Szyłka', cost: 90, units: ['shilka'], passengers: [], grouped: false },
    { id: 'w-heli', label: 'Mi-24W', cost: 230, units: ['hind'], passengers: [], grouped: false },
    { id: 'w-mortar', label: 'Moździerze 2× 2S12 Sani', cost: 120, units: ['sani', 'sani'], passengers: [], grouped: false },
    { id: 'w-supply', label: 'Ural z amunicją', cost: 50, units: ['urals'], passengers: [], grouped: false },
  ],
];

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

export const AIRSTRIKE: [AirstrikeSpec, AirstrikeSpec] = [
  { label: 'Nalot A-10A', aircraft: 'A-10A', cost: 160, cooldown: 150, bombs: 6, spacing: 22, blastRadius: 14, lethalRadius: 28, pen: 190, speed: 190 },
  { label: 'Nalot Su-25', aircraft: 'Su-25', cost: 150, cooldown: 150, bombs: 6, spacing: 24, blastRadius: 14, lethalRadius: 28, pen: 170, speed: 210 },
];

export interface ArtillerySpec {
  label: string;
  /** the guns, for messages */
  guns: string;
  cost: number;
  /** smoke screen costs less */
  smokeCost: number;
  cooldown: number;
  /** seconds from the call to the first rounds */
  delay: number;
  rounds: number;
  smokeRounds: number;
  /** impact scatter (1 sd, m) about the aim point */
  sd: number;
  /** seconds over which the rounds of one fire mission land */
  duration: number;
}

export const ARTILLERY: [ArtillerySpec, ArtillerySpec] = [
  { label: 'Ostrzał 155 mm', guns: 'Bateria M109', cost: 120, smokeCost: 60, cooldown: 110, delay: 22, rounds: 18, smokeRounds: 8, sd: 45, duration: 14 },
  { label: 'Ostrzał 122 mm', guns: 'Dywizjon 2S1', cost: 110, smokeCost: 55, cooldown: 100, delay: 20, rounds: 24, smokeRounds: 10, sd: 55, duration: 12 },
];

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

export const SUPPLY = {
  /** units within this distance of a halted supply vehicle are rearmed */
  radius: 80,
  /** loadout percent restored per unit every second */
  ratePerSec: 2.5,
  /** supply vehicles refill near their own map edge */
  refillPerSec: 15,
  refillRange: 600,
};

/** Opening force of each side, laid out around its deployment zone. */
export const START_FORCE: [Package[], Package[]] = [
  [PACKAGES[0][0]!, PACKAGES[0][0]!, PACKAGES[0][1]!, PACKAGES[0][1]!, PACKAGES[0][1]!, PACKAGES[0][2]!, PACKAGES[0][2]!, PACKAGES[0][3]!, PACKAGES[0][4]!],
  [PACKAGES[1][0]!, PACKAGES[1][0]!, PACKAGES[1][0]!, PACKAGES[1][1]!, PACKAGES[1][1]!, PACKAGES[1][1]!, PACKAGES[1][2]!, PACKAGES[1][2]!, PACKAGES[1][3]!, PACKAGES[1][4]!],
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
