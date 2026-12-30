import type { Rank } from './experience';
import { hash2 } from '../../core/rng';
import { isIndirectWeapon, type Side, type UnitKey, type UnitSpec, type WeaponSpec, SPEC } from '../config';

export type OrderKind = 'move' | 'attack' | 'embark' | 'unload' | 'rearm' | 'fire' | 'garrison' | 'mine' | 'dig';

export interface Order {
  kind: OrderKind;
  x: number;
  z: number;
  /** attack / embark target */
  targetId?: number;
  /** attack order targeting a depot id */
  targetDepotId?: string;
  /** move: engage what is met on the way (attack-move) instead of driving through */
  aggressive?: boolean;
  /** final facing (rad) at the end of a move, if set */
  facing?: number;
  /** fire mission (mortars and artillery): rounds still to fire, and smoke instead of high explosive */
  rounds?: number;
  smoke?: boolean;
  /** fire mission: an illumination round */
  light?: boolean;
  /** fire mission: once the last round is away, drive off to a new firing position ("strzel i zmień stanowisko") */
  scoot?: boolean;
  /** move: full speed ("bieg"); false is the march pace: slower, quieter, steadier */
  fast?: boolean;
  /** optional explicit speed multiplier (e.g. convoy slow vs normal speed) */
  speedScale?: number;
  /** attack, embark, fire: no new search for a way before this time (s) */
  retryAt?: number;
}

export interface WeaponState {
  spec: WeaponSpec;
  ammo: number;
  cooldown: number;
  burstLeft: number;
  burstTimer: number;
  targetId: number;
  /** id of targeted depot when firing at a depot, else '' */
  targetDepotId: string;
  /** id of the missile this launcher is guiding, -1 when none */
  guiding: number;
  retargetIn: number;
  /** indirect fire: the point the current salvo is laid on */
  aimX: number;
  aimZ: number;
  aimSmoke: boolean;
}

/** One soldier of an infantry squad: an offset from the squad's centre. */
export interface Soldier {
  ox: number;
  oz: number;
  alive: boolean;
}

export interface Ghost {
  x: number;
  z: number;
  time: number;
}

export class Unit {
  readonly spec: UnitSpec;
  readonly key: UnitKey;
  x: number;
  y = 0;
  z: number;
  /** heading: forward = (sin h, cos h) on x/z */
  heading: number;
  speed = 0;
  /** vertical speed / altitude bookkeeping for helicopters */
  altitude = 0;
  prevX: number;
  prevY = 0;
  prevZ: number;
  prevHeading: number;
  /** turret yaw relative to the hull */
  turretYaw = 0;
  prevTurretYaw = 0;
  hp: number;
  alive = true;
  /** time of death, for wreck effects */
  diedAt = -1;
  immobilized = false;
  gunDamaged = false;
  burning = 0;
  suppression = 0;

  orders: Order[] = [];
  path: [number, number][] | null = null;
  pathIdx = 0;
  /** set while the unit drives to a battle-group slot instead of its own path */
  formationTarget: { x: number; z: number; speed: number } | null = null;
  /** heading to pivot to once halted (end of a front order) */
  wantHeading: number | null = null;
  groupId = -1;
  /** infantry: running to a cover spot on its own (no order), and when it may look for cover again */
  seekingCover = false;
  coverCheckAt = 0;
  /** vehicles wedged among houses: a short exact route out (movement.ts), when it ends, and seconds pressed against a wall */
  detourPts: [number, number][] = [];
  detourIdx = 0;
  detourUntil = 0;
  detourStuck = 0;
  /** progress check and last-resort reverse backout when detouring around houses */
  detourRefX = 0;
  detourRefZ = 0;
  detourCheckT = 0;
  detourBackT = 0;
  detourFails = 0;
  /** on its way out from between houses until then, taking up this part of its usual room */
  squeezeUntil = 0;
  squeeze = 1;
  /** where the vehicle last found no way round the houses, and how many times in a row */
  wedgedX = 0;
  wedgedZ = 0;
  wedgedN = 0;
  /** vehicle far from its formation slot with a house in between: a path round the houses (groups.ts) */
  slotPath: [number, number][] | null = null;
  slotPathIdx = 0;
  slotPathAt = 0;
  /** vehicles: seconds spent held up behind a parked friendly vehicle */
  blockedT = 0;

  weapons: WeaponState[];
  /** rocket pods, fired only by a player at the controls (hands.ts) */
  pods: WeaponState | null;
  holdFire = false;
  /** last time this unit fired (raises its signature) */
  firedAt = -100;
  /** last time this unit moved (vehicles stay thermally warm for 30 s) */
  movedAt = -100;
  /** consecutive seconds stationary on open/cover ground; at 60 s the unit becomes dug-in */
  stillTime = 0;
  dugIn = false;
  /** last time it was shot at (for the AI and the HUD) */
  hitAt = -100;

  /** squads carried (ids), and the carrier this squad rides in (-1 = on foot) */
  passengers: number[] = [];
  carrierId = -1;
  /** index of the garrisoned building in sim.map.buildings (-1 = not inside a building) */
  garrison = -1;
  soldiers: Soldier[] = [];

  /** spotted by side [0, 1] this instant, and the enemy's last sight of it */
  visibleTo: [boolean, boolean] = [false, false];
  /** last time each side made this unit out */
  lastSpotted: [number, number] = [-100, -100];
  /** timed reveal until sim time (e.g. counter-battery reveal after artillery launch) */
  revealedUntil: [number, number] = [-100, -100];
  /** sim time when counter-battery AI may react to a radar-only reveal */
  counterBatteryReadyAt: [number, number] = [-100, -100];
  ghost: [Ghost | null, Ghost | null] = [null, null];
  /** enemy unit ids this unit has an unobstructed line of sight to (refreshed by spotting) */
  los = new Set<number>();

  /** helicopters: seconds left of a rearm on the pad */
  rearmLeft = 0;
  /** smoke grenade salvos left, and when the last went off */
  smokeLeft: number;
  smokeAt = -100;
  /** automatic smoke (ATGM launch seen, survived hit); the player can switch it off per unit */
  autoSmoke = true;
  /** where the latest enemy fire came from, and when (plain numbers so saves keep it) */
  threatX = 0;
  threatZ = 0;
  threatAt = -100;
  /** active protection (ASOP) interceptions left */
  apsLeft: number;
  /** supply vehicles: ammunition left (loadout-percent points) */
  supplyLeft: number;
  /** ground vehicles: remaining fuel fraction in 0..1 */
  fuel = 1;
  /** a truck on a supply run to a base building (haul.ts): the building, its load in command points, on the way back, since when, unloading until */
  haul: { to: string; points: number; back: boolean; since: number; unloadUntil: number } | null = null;
  /** convoy cargo tag (used by convoy missions) */
  cargo?: 'fuel' | 'ammo';
  /** infantry squads: squad-level recon and FPV strike drone charges */
  reconDrones: number;
  fpvDrones: number;
  /** electronic warfare vehicles: transmitter switched on, and when the enemy next gets a bearing on it (0 = silent) */
  jamOn = true;
  jamFixAt = 0;
  /** engineers: minefields and prepared positions left, and seconds put into the job at hand */
  minesLeft: number;
  worksLeft: number;
  workT = 0;
  /** seconds of repair done on this vehicle since its last fix */
  repairT = 0;
  /** temporary AI-controlled friendly unit (e.g. mission air support): not selectable/orderable by player */
  aiControlled = false;
  /** optional engagement zone constraint (units/depots outside radius are ignored) */
  engageZone: { x: number; z: number; radius: number } | null = null;
  /** campaign mission group tag (e.g. 'north', 'south'); null for untagged or reinforcements */
  missionGroup: string | null = null;
  /** true while inside an active encirclement pocket (blocks supply-vehicle resupply) */
  cutOff = false;
  /** morale fraction in 0..1 */
  morale = 1;
  /** experience.ts: points, and the rank they gave it when the mission started */
  xp = 0;
  rank: Rank = 0;
  /** who set it on fire (unit id, -1 = nobody), for the credit if it burns out */
  burnedBy = -1;
  /** true when this unit has surrendered (removed from combat without burning/wrecking) */
  surrendered = false;
  /** true when this unit has escaped the battlefield (removed without death/wreck/kill credit) */
  escaped = false;

  constructor(
    readonly id: number,
    key: UnitKey,
    readonly side: Side,
    x: number,
    z: number,
    heading: number,
  ) {
    this.key = key;
    this.spec = SPEC[key];
    this.x = this.prevX = x;
    this.z = this.prevZ = z;
    this.heading = this.prevHeading = heading;
    this.hp = this.spec.hp;
    this.smokeLeft = this.spec.smoke ?? 0;
    this.apsLeft = this.spec.aps?.charges ?? 0;
    this.supplyLeft = this.spec.supply ?? 0;
    this.reconDrones = this.spec.reconDrones ?? 0;
    this.fpvDrones = this.spec.fpvDrones ?? 0;
    this.minesLeft = this.spec.engineer?.mines ?? 0;
    this.worksLeft = this.spec.engineer?.works ?? 0;
    // per-unit scatter from the id, so a battle replays the same from the same start
    const rnd = (k: number) => hash2(id, k, 9173);
    const ready = (w: WeaponSpec, i: number): WeaponState => ({
      spec: w, ammo: w.ammo, cooldown: rnd(i) * 2, burstLeft: 0, burstTimer: 0, targetId: -1, targetDepotId: '', guiding: -1, retargetIn: rnd(i + 10), aimX: 0, aimZ: 0, aimSmoke: false,
    });
    this.weapons = this.spec.weapons.map(ready);
    this.pods = this.spec.pods ? ready(this.spec.pods, 9) : null;
    if (this.spec.cls === 'infantry') {
      // a loose wedge 5 m between men
      for (let i = 0; i < this.spec.hp; i++) {
        const row = Math.ceil(i / 2);
        const sideSign = i % 2 === 0 ? 1 : -1;
        this.soldiers.push({ ox: i === 0 ? 0 : sideSign * row * 4.5 + (rnd(20 + i) - 0.5) * 1.5, oz: -row * 3.5 + (rnd(40 + i) - 0.5) * 1.5, alive: true });
      }
    }
  }

  get isAir(): boolean {
    return this.spec.mobility === 'air';
  }

  get hasSmoke(): boolean {
    return (this.spec.smoke ?? 0) > 0;
  }

  get isInfantry(): boolean {
    return this.spec.cls === 'infantry';
  }

  /** True when every weapon on this unit is indirect-fire (mortars, howitzers, MLRS). */
  get isIndirectOnly(): boolean {
    return this.weapons.length > 0 && this.weapons.every((w) => isIndirectWeapon(w.spec.kind));
  }

  get onMap(): boolean {
    return this.alive && this.carrierId < 0;
  }

  /** Armoured = something small arms cannot hurt. */
  get armoured(): boolean {
    return this.spec.armour.hullSide >= 10;
  }

  /** Squads alive: men left; vehicles: 1. */
  get men(): number {
    let n = 0;
    for (const s of this.soldiers) if (s.alive) n++;
    return n;
  }

  get moving(): boolean {
    return Math.abs(this.speed) > 0.6;
  }

  /** Moving at the march pace (own order or its group's): slower, harder to spot. */
  marching = false;

  get currentOrder(): Order | undefined {
    return this.orders[0];
  }

  /** Eye height above ground for spotting and the muzzle height for firing. */
  get eyeHeight(): number {
    return this.isInfantry ? 1.6 : this.spec.size.h * 0.95;
  }

  savePrev(): void {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevHeading = this.heading;
    this.prevTurretYaw = this.turretYaw;
  }

  /** Remaining fraction of strength, 0..1, for bars and the AI. */
  strength(): number {
    return this.isInfantry ? this.men / this.spec.hp : Math.max(0, this.hp / this.spec.hp);
  }

  canFireAt(target: Unit): boolean {
    return this.weapons.some((w) => w.ammo > 0 && weaponCanEngage(w.spec, target));
  }

  canFireAtDepot(): boolean {
    return this.weapons.some((w) => w.ammo > 0 && weaponCanEngageDepot(w.spec));
  }
}

export function weaponCanEngage(w: WeaponSpec, target: Unit): boolean {
  if (target.isAir) return w.airRange > 0;
  if (w.range <= 0) return false;
  return target.armoured ? w.vsArmour : w.vsSoft;
}

/** Direct-fire weapons that carry HE/HEAT warheads can engage supply depots (small arms & SAMs cannot). */
export function weaponCanEngageDepot(w: WeaponSpec): boolean {
  if (w.kind === 'smallarms' || w.kind === 'sam' || w.range <= 0 || isIndirectWeapon(w.kind)) return false;
  const r = w.roundSoft ?? w.round;
  return Boolean(r && r.effect !== 'ke');
}
