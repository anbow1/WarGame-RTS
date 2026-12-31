// One battle played from outside: takes the player's commands, steps the rules and the opponent, and
// writes what the player may know as messages. No input or output of its own, so tests drive it directly.

import { sendConvoyDetour, setConvoySlow, setConvoyStopped } from '../campaign/convoy';
import { missionPackages } from '../campaign/mission';
import { Training } from '../campaign/training';
import { TRAINING } from '../campaign/trainingMission';
import type { CampaignDifficulty, MissionDef } from '../campaign/types';
import { type Faction, factionSide, FLARE, type Side, SIM_DT, SMOKE } from '../config';
import { GameMap } from '../map/gameMap';
import { type HouseHit, HouseHits } from '../map/houseHits';
import { CHURCH_H, type HousePlacement, houseStuff, placeHouses } from '../map/housePlacement';
import { ruinLayout } from '../map/ruinLayout';
import { CLIP_SECONDS, type ClipName, DEFAULT_CLIP_SPEED, hasLauncherWeapon, MORE_SECONDS, MORE_SPEED } from '../render/infantryAnim';
import { RADIO_CLIPS } from '../render/radioSound';
import { cuesFor, jetCue, type Cue, type Listener, loopMix } from '../render/soundBank';
import { type Clips, type ManState, newMan, SquadNow } from '../render/squadMen';
import { rotorSpunUp, VehiclePose } from '../render/vehicleMotion';
import { isRocketRound } from '../render/rocketRound';
import type { AiCommander } from '../sim/ai';
import { allyOf, armyOf, sideName } from '../sim/armies';
import { startStage } from '../sim/base';
import { buyPackage } from '../sim/battle';
import { type ClickTarget, contextOrder } from '../sim/contextOrder';
import { type DepotState, segmentVsDepot } from '../sim/depots';
import { canGarrison, raycastBuildings } from '../sim/garrison';
import { FORMATION_LABEL } from '../sim/groups';
import { callFire, canTake, releaseControls, setControls, takeControls } from '../sim/hands';
import { disbandSelection, formGroup, orderExitBuilding, orderFront, orderRearm, orderStop, orderUnload } from '../sim/orders';
import { type Fight, type OpeningView, openingView, skirmish } from '../sim/launch';
import type { Sim, SimEvent } from '../sim/sim';
import type { SmokeCloud } from '../sim/support';
import type { Unit } from '../sim/unit';
import type { Flare } from '../sim/weatherRules';
import { frontHeading, POINT_MODES, pointOrder, type PointTarget, setPace, smokeGrenades, switchAutoSmoke, switchJamming } from '../ui/playerOrders';
import { acknowledge, type RadioKind, RadioNet } from '../ui/radio';
import { encodeMap, HOUSE_CATALOG } from './map';
import { aimOf, chosenOf, crewOf, landKey, landOf, panelOf, worksKey, worksOf } from './panels';
import { type Ack, type Begin, CLIPS, type Command, DRONE_KINDS, type EventCue, type HouseDown, type LessonCard, MSG, type StartCommand, STATE, type ToldEvent, UNIT_FLAG, type UnitCard } from './protocol';

export type Message = [kind: number, body: Uint8Array];

export const MAX_SPEED = 4;
/** most steps made in one go; a computer that cannot keep up slows the battle down instead of stalling */
const MAX_STEPS = 12;
const PANEL_EVERY_S = 0.2;
const RAY_M = 40000;
/** the steady sounds are mixed anew this often (s, real time) */
const MIX_EVERY_S = 0.15;
/** loose brick heaps around a ruin */
const RUIN_HEAPS = 5;
const cm = (h: HouseHit): HouseHit => h.map((v) => Math.round(v * 100) / 100) as HouseHit;
/** the fallen lie on the ground this long */
const BODY_S = 120;
const ALL_SECONDS: Record<ClipName, number> = { ...CLIP_SECONDS, ...MORE_SECONDS };
/** the soldier models' clips; the ground speeds are those the browser version measures from their feet */
const SOLDIER_CLIPS: Clips = { length: (c) => ALL_SECONDS[c], speeds: { ...DEFAULT_CLIP_SPEED, ...MORE_SPEED, walk: 1.1, run: 2.64, sprint: 3.48 } };

const json = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));

type Ray = Pick<Extract<Command, { k: 'click' }>, 'unit' | 'o' | 'd'>;
const onRay = (c: Ray) => [...c.o, ...c.d].every(Number.isFinite);

/** A man of a squad and where he stands. */
interface Placed {
  st: ManState;
  x: number;
  z: number;
}

/** A battle ready to be fought, new or loaded, and what its save has to remember. */
export interface BattleJob {
  fight: Fight;
  seed: number;
  level: CampaignDifficulty;
  /** the mission, if it is one */
  def?: MissionDef;
  /** first look at the field, in the browser's angles */
  camera: OpeningView & { tilt?: number };
  loaded: boolean;
}

function skirmishJob(s: StartCommand, map: GameMap): BattleJob {
  // the same battle as in the browser (main.ts): the west is always side 0
  const west = s.player === 'ru' ? (s.enemy === 'nato' ? 'nato' : 'pl') : s.player;
  const fight = skirmish(map, { seed: s.seed, side: factionSide(s.player), factions: [west, 'ru'], ally: s.ally, difficulty: s.difficulty, kind: s.kind ?? 'meeting', bases: s.bases, weather: s.weather ?? 'fair' });
  return { fight, seed: s.seed, level: 'normal', camera: openingView(fight.sim, fight.side), loaded: false };
}

export class RemoteBattle {
  readonly job: BattleJob;
  readonly fight: Fight;
  readonly sim: Sim;
  readonly ai: AiCommander;
  readonly side: Side;
  speed = 1;
  paused = false;
  private crewed = false;
  private acc = 0;
  private lastCommand = 0;
  private panelAt = -Infinity;
  private readonly carded = new Set<number>();
  private readonly houses: HousePlacement[];
  private readonly hits = new HouseHits();
  /** houses the player has been told are down */
  private readonly down = new Set<number>();
  private readonly out: Message[] = [];
  /** what is drawn of the units seen, stepped along with the battle: men, guns, ramps */
  private readonly men = new Map<number, (Placed | undefined)[]>();
  private readonly poses = new Map<number, VehiclePose>();
  private boarding = new Set<number>();
  /** seconds the program has run, for what goes by the player's clock: the radio and the mix of sounds */
  private real = 0;
  private mixAt = -Infinity;
  private ear: Listener | null = null;
  private readonly radio: RadioNet;
  /** the lessons, in the training mission; they go on while the battle is paused */
  private readonly training: Training | null;
  private look: Extract<Command, { k: 'look' }> | null = null;
  private lessonKey = '';
  /** enemies that lay dead before a saved game was loaded */
  private readonly fallen = new Set<number>();
  private readonly jetsHeard = new Set<number>();
  private readonly toldOf = new WeakSet<SmokeCloud | Flare>();
  /** the units whose panel the player looks at */
  private chosen: number[] = [];
  private chosenKey = '';
  /** enemy positions seen, and what was last told of mines and positions and of the land for building */
  private readonly posts = new Set<number>();
  private worksKey = '';
  private landKey = '';

  constructor(start: StartCommand | BattleJob, map?: GameMap) {
    const job = 'fight' in start ? start : skirmishJob(start, map ?? new GameMap(start.seed));
    const { sim, ai, side } = job.fight;
    this.job = job;
    this.fight = job.fight;
    this.sim = sim;
    this.ai = ai;
    this.side = side;
    this.radio = new RadioNet(side);
    this.training = job.def === TRAINING && sim.mission ? new Training(sim, sim.mission) : null;
    this.houses = placeHouses(sim.map, HOUSE_CATALOG);
    // wrecks and ruins of a loaded battle are there from the start
    if (job.loaded) for (const u of sim.unitList) if (!u.alive) this.fallen.add(u.id);
    this.out.push([MSG.BEGIN, json(this.beginning())]);
    this.out.push([MSG.MAP, encodeMap(sim.map, this.houses)]);
    if (job.loaded) this.out.push([MSG.EVENTS, json([...this.struck([]).map((h) => ({ ...h, old: true, cues: [] })), ...this.brokenBridges()])]);
    this.move();
    this.report();
  }

  private beginning(): Begin {
    const { sim, side, job } = this;
    const { def, camera: c } = job;
    const news = def ? (this.training ? [] : [`${def.title}. Wykonaj cele misji.`])
      : [`Dowodzisz siłami: ${sideName(sim.factions[side], allyOf(sim, side))}.${sim.siege ? '' : ' Zdobądź i utrzymaj punkty kontrolne.'}`, ...(sim.wx.hint ? [sim.wx.hint] : [])];
    const ally = allyOf(sim, 0);
    const myAlly = allyOf(sim, side);
    return {
      side, factions: [sim.factions[0], sim.factions[1]], ...(ally ? { ally } : {}), weather: sim.weather, news, area: sim.area,
      shop: missionPackages(sim, side).map(({ id, label, cost, faction }) => (myAlly ? { id, label, cost, army: faction } : { id, label, cost })),
      // Godot counts the angle from where the camera stands, the browser from where it looks
      view: { x: c.x, z: c.z, dist: c.dist, yaw: c.yaw + Math.PI, tilt: c.tilt ?? 0 },
      mission: sim.mission && def ? { id: def.id, faction: sim.mission.playerFaction, difficulty: job.level, campaign: sim.mission.campaign === true } : null,
      training: this.training !== null, loaded: job.loaded,
    };
  }

  private brokenBridges(): object[] {
    return this.sim.bridges.flatMap((b) => {
      const m = this.sim.map.bridges[b.index]!;
      return b.state === 'intact' ? [] : [{ t: b.state === 'destroyed' ? 'bridgeDestroyed' : 'bridgeDamaged', index: b.index, x: (m.ax + m.bx) / 2, z: (m.az + m.bz) / 2, old: true }];
    });
  }

  /** Messages written since the last call. */
  take(): Message[] {
    return this.out.splice(0);
  }

  /** Lets `seconds` of real time pass. */
  advance(seconds: number): void {
    this.real += seconds;
    if (this.ear && this.real - this.mixAt >= MIX_EVERY_S) {
      this.mixAt = this.real;
      this.out.push([MSG.MIX, json(loopMix(this.sim, this.side, this.ear, this.sim.weather))]);
    }
    this.teach(seconds);
    if (this.paused || this.sim.winner >= 0) return;
    this.acc = Math.min(this.acc + seconds * this.speed, MAX_STEPS * SIM_DT);
    while (this.acc >= SIM_DT && this.sim.winner < 0) {
      this.acc -= SIM_DT;
      this.sim.step();
      this.ai.update(this.sim);
      this.move();
      this.report();
    }
  }

  private teach(seconds: number): void {
    const { training: t, look } = this;
    if (!t || !look) return;
    const { x, z, dist, yaw } = look.cam;
    t.update(Math.min(0.1, seconds), { cam: { tx: x, tz: z, dist, yaw }, selection: this.own(this.chosen), paused: this.paused, speed: this.speed, groups: look.groups });
    const card = t.card();
    const mark = t.mark();
    const r = (v: number) => Math.round(v * 10) / 10;
    const text = JSON.stringify(card && {
      step: card.step, total: card.total, title: card.lesson.title, text: card.lesson.desk ?? card.lesson.mouse, praise: card.praise, skippable: card.skippable,
      hud: card.lesson.hud ?? [], mark: mark && { x: r(mark.x), z: r(mark.z), r: mark.r },
    } satisfies LessonCard | null);
    if (text === this.lessonKey) return;
    this.lessonKey = text;
    this.out.push([MSG.LESSON, new TextEncoder().encode(text)]);
  }

  command(c: Command): void {
    if (typeof c.n === 'number') this.lastCommand = c.n;
    const { sim, side } = this;
    switch (c.k) {
      case 'speed':
        if (Number.isFinite(c.v)) this.speed = Math.max(0.25, Math.min(MAX_SPEED, c.v));
        break;
      case 'pause':
        this.paused = c.on === true;
        break;
      case 'click': {
        if (!onRay(c)) break;
        const mark = contextOrder(sim, side, this.own(c.ids), this.under(c), c.queue === true, c.fast === true);
        if (mark) this.mark(mark, c.ids);
        break;
      }
      case 'point': {
        const at = this.place(c);
        if (!at || !POINT_MODES.includes(c.mode)) break;
        const mark = pointOrder(sim, side, this.own(c.ids), c.mode, at, { fast: c.fast === true, queue: c.queue === true, build: c.build });
        if (mark) this.mark(mark, c.ids);
        break;
      }
      case 'aim': {
        const at = this.place(c);
        if (!at) return;
        const [ox, oy, oz] = c.o;
        const [dx, dy, dz] = c.d;
        const sel = this.own(c.ids);
        const aim = aimOf(sim, side, sel, c.q, c.mode, c.build, at.x, at.z, c.mode === '' && sel.some(canGarrison) ? this.buildingOnRay(ox, oy, oz, dx, dy, dz) : -1);
        const key = c.mode === 'build' && c.build ? landKey(sim, c.build) : '';
        if (key !== this.landKey && key !== '') aim.land = landOf(sim, side, c.build!);
        this.landKey = key;
        this.out.push([MSG.AIM, json(aim)]);
        return;
      }
      case 'front': {
        if (![...c.a, ...c.b].every(Number.isFinite)) break;
        const heading = frontHeading(c.a[0], c.a[1], c.b[0], c.b[1]);
        const sel = this.own(c.ids);
        if (heading === null || sel.length === 0) break;
        orderFront(sim, sel, c.a[0], c.a[1], c.b[0], c.b[1], heading, { queue: c.queue === true, fast: c.fast === true });
        this.mark({ x: (c.a[0] + c.b[0]) / 2, z: (c.a[1] + c.b[1]) / 2, kind: 'move' }, c.ids);
        break;
      }
      case 'select':
        this.chosen = c.ids;
        this.chosenKey = '';
        this.tellChosen();
        return;
      case 'shape':
        for (const u of this.own(c.ids)) {
          const g = sim.groups.get(u.groupId);
          if (g && c.shape in FORMATION_LABEL) g.formation = c.shape;
        }
        break;
      case 'group': {
        const g = formGroup(sim, this.own(c.ids));
        if (g) sim.message(side, `${g.name} utworzone`);
        break;
      }
      case 'disband':
        disbandSelection(sim, this.own(c.ids));
        break;
      case 'rearm':
        for (const u of this.own(c.ids)) if (u.isAir) orderRearm(sim, u);
        break;
      case 'autoSmoke':
        switchAutoSmoke(sim, side, this.own(c.ids));
        break;
      case 'jam':
        switchJamming(sim, side, this.own(c.ids));
        break;
      case 'pace':
        setPace(sim, side, this.own(c.ids), c.run === true);
        break;
      case 'stage':
        startStage(sim, side);
        break;
      case 'stop':
        orderStop(sim, this.own(c.ids));
        break;
      case 'holdFire':
        for (const u of this.own(c.ids)) u.holdFire = c.on === true;
        break;
      case 'unload':
        orderUnload(sim, this.own(c.ids));
        break;
      case 'leave':
        orderExitBuilding(sim, this.own(c.ids));
        break;
      case 'smoke':
        smokeGrenades(sim, side, this.own(c.ids));
        break;
      case 'buy': {
        const pkg = missionPackages(sim, side).find((p) => p.id === c.pkg);
        if (pkg && buyPackage(sim, side, pkg)) sim.message(side, `Zamówiono: ${pkg.label}`);
        break;
      }
      case 'ear':
        if ([c.x, c.z, c.h].every(Number.isFinite)) this.ear = { x: c.x, z: c.z, h: Math.max(0, c.h) };
        return;
      case 'convoy':
        if (c.act === 'detour') sendConvoyDetour(sim, !sim.mission?.convoy?.detour);
        else if (c.act === 'slow') setConvoySlow(sim, true);
        else {
          if (c.act === 'go') setConvoySlow(sim, false);
          setConvoyStopped(sim, c.act === 'stop');
        }
        break;
      case 'look':
        if ([c.cam.x, c.cam.z, c.cam.dist, c.cam.yaw].every(Number.isFinite)) this.look = c;
        return;
      case 'skip':
        this.training?.skip();
        return;
      case 'steer':
        if (sim.hands?.id === c.id) setControls(sim.hands, c);
        return;
      case 'take': {
        const own = this.own(c.ids);
        const u = own.find((k) => canTake(sim, k, c.drone)) ?? own[0];
        if (u && !this.training && takeControls(sim, side, u, c.drone)) this.speed = 1;
        this.tellCrew();
        break;
      }
      case 'callFire':
        if (callFire(sim) > 0) this.mark({ x: sim.hands!.at[0], z: sim.hands!.at[2], kind: 'attack' }, []);
        break;
      case 'release':
        releaseControls(sim);
        this.tellCrew();
        break;
      default:
        return;
    }
    // while paused no step would show the new speed, orders or purchase
    if (this.paused) this.report(true);
    // the panel shows at once what the order changed
    else this.tellChosen();
  }

  private mark(m: { x: number; z: number; kind: string }, ids: number[]): void {
    this.out.push([MSG.MARK, json({ ...m, ack: this.ack(m.kind, ids) })]);
  }

  /** What lies under the cursor. */
  private under({ unit: id, o: [ox, oy, oz], d: [dx, dy, dz] }: Ray): ClickTarget {
    const { sim, side } = this;
    const unit = sim.units.get(id);
    return {
      // an enemy may have gone out of sight while the command was on its way
      unit: unit?.onMap && (unit.side === side || unit.visibleTo[side]) ? unit : null,
      depot: () => this.depotOnRay(ox, oy, oz, dx, dy, dz),
      building: () => this.buildingOnRay(ox, oy, oz, dx, dy, dz),
      ground: () => {
        const g = sim.map.raycast(ox, oy, oz, dx, dy, dz);
        return g ? [g[0], g[2]] : null;
      },
    };
  }

  /** The place on the ground under the cursor; null for the sky. */
  private place(ray: Ray): PointTarget | null {
    if (!onRay(ray)) return null;
    const at = this.under(ray);
    const g = at.ground();
    return g && { x: g[0], z: g[1], unit: () => at.unit, depot: at.depot };
  }

  /** Sends the panel of the chosen units when it says something new. */
  private tellChosen(): void {
    const { sim, side } = this;
    const enemy = this.chosen.length === 1 ? sim.units.get(this.chosen[0]!) : undefined;
    const looked = enemy?.alive && enemy.side !== side && enemy.visibleTo[side] ? enemy : undefined;
    const text = JSON.stringify(chosenOf(sim, side, this.own(this.chosen).filter((u) => u.carrierId < 0), looked, this.training !== null));
    if (text === this.chosenKey) return;
    this.chosenKey = text;
    this.out.push([MSG.CHOSEN, new TextEncoder().encode(text)]);
  }

  /** What the crew sees of its machine, after every tick with one in the player's hands. */
  private tellCrew(): void {
    const c = crewOf(this.sim);
    if (!c && !this.crewed) return;
    this.crewed = c !== null;
    this.out.push([MSG.CREW, json(c)]);
  }

  private tellWorks(): void {
    const key = worksKey(this.sim, this.side, this.posts);
    if (key === this.worksKey) return;
    this.worksKey = key;
    this.out.push([MSG.WORKS, json(worksOf(this.sim, this.side, this.posts))]);
  }

  /** What the first of the units answers to an order; null when it says nothing. */
  private ack(mark: string, ids: number[]): Ack | null {
    const first = this.own(ids)[0];
    const a = acknowledge(mark, first?.spec.cls);
    return a && { speech: a.speech, clips: this.voices(a.kind, first ? armyOf(this.sim, first.side, first.key) : undefined) };
  }

  /** The player's living units among the ids: nobody else's can be ordered about. */
  private own(ids: number[]): Unit[] {
    const out: Unit[] = [];
    for (const id of new Set(ids)) {
      const u = this.sim.units.get(id);
      if (u && u.alive && u.side === this.side && !u.aiControlled) out.push(u);
    }
    return out;
  }

  private buildingOnRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
    const hit = raycastBuildings(this.sim, ox, oy, oz, dx, dy, dz);
    if (hit) return hit.index;
    const g = this.sim.map.raycast(ox, oy, oz, dx, dy, dz);
    const bi = g ? this.sim.map.buildingAt(g[0], g[2], 1) : -1;
    return bi >= 0 && !this.sim.isBuildingWrecked(bi) ? bi : -1;
  }

  private depotOnRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): DepotState | null {
    let bestT = 2;
    let best: DepotState | null = null;
    for (const d of this.sim.depots) {
      if (d.destroyed || d.side === this.side || !d.knownTo[this.side]) continue;
      const t = segmentVsDepot(d, ox, oy, oz, ox + dx * RAY_M, oy + dy * RAY_M, oz + dz * RAY_M);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = d;
      }
    }
    return best;
  }

  /** What the player sees of a unit: own ones, enemies in sight, and wrecks of enemies once seen. */
  private shown(u: Unit): boolean {
    if (u.escaped || u.carrierId >= 0) return false;
    if (u.side === this.side) return true;
    return u.alive ? u.visibleTo[this.side] : this.carded.has(u.id) || this.fallen.has(u.id);
  }

  /** On foot in the open, with men to draw. */
  private afoot(u: Unit): boolean {
    return u.isInfantry && u.garrison < 0 && !u.surrendered;
  }

  /** One tick of what is only drawn: every man of the squads in sight, and the guns, ramps and antennas. */
  private move(): void {
    const { sim } = this;
    const before = this.boarding;
    this.boarding = new Set();
    for (const u of sim.unitList) {
      const o = u.orders[0];
      if (u.isInfantry && o?.kind === 'embark' && o.targetId !== undefined) this.boarding.add(o.targetId);
    }
    for (const u of sim.unitList) {
      if (u.isInfantry && (!this.afoot(u) || u.carrierId >= 0)) this.men.delete(u.id);
      if (!this.shown(u)) continue;
      if (this.afoot(u)) this.moveSquad(u);
      else if (!u.isInfantry && u.alive) {
        let p = this.poses.get(u.id);
        if (!p) this.poses.set(u.id, (p = new VehiclePose(u)));
        p.lay(sim, u, SIM_DT, sim.time);
        if (u.spec.jammer) p.raiseMast(u, SIM_DT);
        else if (u.spec.capacity > 0) p.moveRamp(u, SIM_DT, this.boarding.has(u.id) || before.has(u.id));
      }
    }
  }

  private moveSquad(u: Unit): void {
    const { sim } = this;
    let list = this.men.get(u.id);
    if (!list) this.men.set(u.id, (list = []));
    const now = new SquadNow(sim, u, 1, u.heading, u.turretYaw);
    for (let i = 0; i < u.soldiers.length; i++) {
      const alive = u.alive && u.soldiers[i]!.alive;
      const man = list[i] ?? (alive ? (list[i] = { st: newMan(sim, u, i, u.heading), x: u.x, z: u.z }) : null);
      if (!man) continue; // fell before the player saw him
      const { st } = man;
      const [x, z, step] = now.place(i, st, alive, SIM_DT);
      man.x = x;
      man.z = z;
      now.live(i, st, x, z, step, alive, SIM_DT, sim.time, SOLDIER_CLIPS, (clip: ClipName, t) => {
        st.clip = clip;
        st.t = t;
      });
    }
  }

  private report(panel = false): void {
    const { sim } = this;
    const units = sim.unitList.filter((u) => this.shown(u));
    const cards: UnitCard[] = [];
    // of those carried in vehicles the unit bar tells, so they need a card before they step out
    for (const u of [...units, ...sim.unitList.filter((o) => o.side === this.side && o.alive && !o.onMap)]) {
      if (this.carded.has(u.id)) continue;
      this.carded.add(u.id);
      const { l, w, h } = u.spec.size;
      const army = u.isInfantry && allyOf(sim, u.side) ? armyOf(sim, u.side, u.key) : undefined;
      cards.push({ id: u.id, key: u.key, name: u.spec.name, short: u.spec.short, cls: u.spec.cls, side: u.side, ...(army ? { army } : {}), size: [l, w, h], tracked: u.spec.mobility === 'tracked', amphibious: !!u.spec.amphibious, launcher: u.isInfantry && hasLauncherWeapon(u.weapons) });
    }
    if (cards.length > 0) this.out.push([MSG.CARDS, json(cards)]);
    this.out.push([MSG.STATE, this.state(units)]);
    this.tellCrew();
    const events = this.events();
    if (events.length > 0) this.out.push([MSG.EVENTS, json(events)]);
    if (panel || sim.winner >= 0 || sim.time - this.panelAt >= PANEL_EVERY_S * this.speed) {
      this.panelAt = sim.time;
      this.out.push([MSG.PANEL, json(panelOf(sim, this.side))]);
      if (this.chosen.length > 0) this.tellChosen();
      this.tellWorks();
    }
  }

  /** All that is seen, heard or reported since the last call. */
  private events(): object[] {
    const { sim } = this;
    const cues = (list: Cue[]): EventCue[] => list.map((c) => [c.group, Math.round(c.gain * 100) / 100, Math.round(c.rate * 100) / 100]);
    const out: object[] = [];
    for (const e of sim.events) {
      if (!this.told(e)) continue;
      const heard = cuesFor(e, e.t === 'shot' || e.t === 'death' ? sim.units.get(e.unitId) : undefined);
      out.push(heard.length > 0 ? { ...e, cues: cues(heard) } : e);
    }
    const more: ToldEvent[] = this.struck(sim.events);
    for (const c of sim.smokes) {
      if (this.toldOf.has(c)) continue;
      this.toldOf.add(c);
      more.push({ t: 'cloud', x: c.x, y: c.y, z: c.z, r: c.radius, life: c.until - sim.time, bloom: SMOKE.bloom });
    }
    for (const f of sim.flares) {
      if (this.toldOf.has(f)) continue;
      this.toldOf.add(f);
      more.push({ t: 'flare', x: f.x, y: f.y, z: f.z, life: f.until - sim.time, height: FLARE.height, sink: FLARE.sinkPerS });
    }
    for (const s of this.ear ? sim.airstrikes : []) {
      const heard = this.jetsHeard.has(s.id) || s.shotDown ? null : jetCue(sim, s, this.ear!);
      if (!heard) continue;
      this.jetsHeard.add(s.id);
      if (heard.cue) more.push({ t: 'jet', x: heard.cue.x, z: heard.cue.z, cues: cues([heard.cue]) });
    }
    const r = this.radio.update(sim, this.real);
    if (r) more.push({ t: 'radio', text: r.text, speech: r.speech, clips: this.voices(r.kind, r.army), x: r.x, z: r.z });
    sim.events.length = 0;
    return [...out, ...more];
  }

  /** Recorded voices of the speaking unit's army (or the player's main army) for a report. */
  private voices(kind: RadioKind, army?: Faction): readonly string[] {
    return RADIO_CLIPS[army ?? this.sim.factions[this.side]]?.[kind] ?? [];
  }

  /** Houses struck since the last call, and those that came down. */
  private struck(events: readonly SimEvent[]): ToldEvent[] {
    const { sim } = this;
    const hurt = this.hits.take(sim.map.buildings, sim.buildings, events);
    const blow = new Map(hurt.map((h) => [h.index, h.hits.at(-1)]));
    const down = this.collapsed().map((h): HouseDown => (blow.get(h.index) ? { ...h, hit: cm(blow.get(h.index)!) } : h));
    const standing = hurt.filter((h) => !sim.buildings[h.index]!.wrecked);
    return [
      ...standing.map((h): ToldEvent => {
        const b = sim.map.buildings[h.index]!;
        const [x, y, z] = cm([b.x, sim.map.heightAt(b.x, b.z), b.z, 0]);
        return { t: 'houseHurt', index: h.index, hp: Math.round(h.hp * 100) / 100, hits: h.hits.map(cm), x, y, z };
      }),
      ...down,
    ];
  }

  /** Houses that came down since the last call, with their rubble laid out as in the browser version. */
  private collapsed(): HouseDown[] {
    const { sim } = this;
    const out: HouseDown[] = [];
    sim.buildings.forEach((state, index) => {
      if (!state?.wrecked || this.down.has(index)) return;
      this.down.add(index);
      const h = this.houses.find((p) => p.bi === index);
      if (!h) return;
      const b = sim.map.buildings[index]!;
      const r = (v: number) => Math.round(v * 1000) / 1000;
      const height = (h.variant?.h ?? CHURCH_H) * h.sy;
      const stuff = houseStuff(h.variant?.name);
      const cos = Math.cos(b.rot);
      const sin = Math.sin(b.rot);
      const pieces = ruinLayout(b, height, index, RUIN_HEAPS, stuff).map((p): HouseDown['pieces'][number] => {
        const x = b.x + cos * p.x + sin * p.z;
        const z = b.z - sin * p.x + cos * p.z;
        const y = p.outside ? sim.map.heightAt(x, z) - 0.12 : h.y + 0.2;
        return [p.kind, r(x), r(y), r(z), r(b.rot + p.yaw), r(p.tilt), r(p.sx), r(p.sy), r(p.sz), r(p.shade)];
      });
      out.push({ t: 'houseDown', index, height: r(height), x: r(b.x), y: r(h.y), z: r(b.z), pieces, cues: stuff === 'fuel' ? [['wreck', 1.2, 0.85], ['bomb', 0.9, 1.1]] : [['collapse', 1, 1]] });
    });
    return out;
  }

  /** Events that give away nothing the player does not see. Shells and tracers in the air are seen by all. */
  private told(e: SimEvent): boolean {
    switch (e.t) {
      case 'message':
        return e.side === this.side;
      case 'shot':
      case 'aps':
      case 'death':
      case 'surrender': {
        const u = this.sim.units.get(e.unitId);
        return !!u && (u.side === this.side || u.visibleTo[this.side] || (!u.alive && this.carded.has(u.id)));
      }
      case 'depotDestroyed':
        return this.sim.depots.some((d) => d.id === e.depotId && (d.side === this.side || d.knownTo[this.side]));
      default:
        return true;
    }
  }

  private state(units: Unit[]): Uint8Array {
    const { sim, side } = this;
    const squads = units.filter((u) => this.afoot(u));
    const shells = sim.projectiles;
    const drones = sim.drones.filter((d) => !d.done && (d.side === side || d.visibleTo[side] || d.shotDown));
    const jets = sim.airstrikes.filter((j) => !j.done);
    let n = STATE.HEAD + units.length * STATE.UNIT + shells.length * STATE.SHELL + drones.length * STATE.DRONE + jets.length * STATE.JET;
    for (const u of squads) n += STATE.SQUAD + u.soldiers.length * STATE.MAN;
    const a = new Float32Array(n);
    a.set([sim.time, this.lastCommand, sim.winner, this.paused ? 0 : this.speed, units.length, squads.length, shells.length, drones.length, jets.length]);
    let o: number = STATE.HEAD;
    const put = (...v: number[]) => {
      a.set(v, o);
      o += v.length;
    };
    for (const u of units) {
      const mine = u.side === side;
      const F = UNIT_FLAG;
      const flags = (u.alive ? F.ALIVE : 0) | (u.garrison >= 0 ? F.INSIDE : 0) | (mine && u.holdFire ? F.HOLD_FIRE : 0) | (u.suppression > 0.5 ? F.SUPPRESSED : 0)
        | (sim.time - u.firedAt < 1.5 ? F.FIRING : 0) | (u.burning > 0 ? F.BURNING : 0) | (u.dugIn ? F.DUG_IN : 0)
        | (u.isAir && rotorSpunUp(u.altitude, u.speed, u.rearmLeft) ? F.AIRBORNE : 0) | (!u.alive && u.spec.cls === 'tank' && u.hp < -0.2 ? F.BLOWN : 0) | (u.surrendered ? F.SURRENDERED : 0);
      const pose = this.poses.get(u.id);
      put(u.id, u.x, u.y, u.z, u.heading, u.turretYaw, u.speed, u.strength(), flags, pose?.elev ?? 0, pose ? (u.spec.jammer ? 1 - pose.mast : pose.ramp) : 0);
    }
    for (const u of squads) {
      put(u.id, u.soldiers.length);
      const list = this.men.get(u.id);
      for (let i = 0; i < u.soldiers.length; i++) {
        const m = list?.[i];
        if (!m || (m.st.diedAt >= 0 && sim.time - m.st.diedAt > BODY_S)) put(0, 0, 0, -1, 0);
        else put(m.x - u.x, m.z - u.z, m.st.yaw, CLIPS.indexOf(m.st.clip), m.st.t);
      }
    }
    for (const p of shells) put(p.id, p.x, p.y, p.z, p.vx, p.vy, p.vz, isRocketRound(p.round) ? 1 : 0, ...p.round.tracer);
    for (const d of drones) put(d.id, d.x, d.y, d.z, d.heading, DRONE_KINDS.indexOf(d.kind), d.side, d.shotDown ? 1 : 0);
    for (const j of jets) put(j.id, j.x, j.y, j.z, j.dx, j.dz, j.side, j.aircraft === 'f35' ? 1 : 0, j.shotDown ? 1 : 0);
    return new Uint8Array(a.buffer);
  }
}
