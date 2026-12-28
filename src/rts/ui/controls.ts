// Mouse and keyboard, laid out as in Marchland: left button selects (click, box, double-click,
// Shift adds, Ctrl removes), right click moves or attacks (twice: at full speed), right drag with a
// selection sets a front and its facing, right drag without one turns the camera, the middle
// button drags the map. Command modes (attack-move, unload at a point, air strike, rally point),
// control groups, saved camera views. The HUD's buttons call the same command methods.

import * as THREE from 'three';
import { callMissionAirSupport, callMissionJet } from '../campaign/mission';
import { getAirSupportPanelState, type JetSupportButtonState, supportName } from '../campaign/missionUi';
import { DRONE, isIndirectWeapon, MISSION_JETS, type Side } from '../config';
import { callAirstrike } from '../sim/air';
import { type BuildKind, buildLabel, canPlace, startBuilding, whyNot } from '../sim/base';
import { type DepotState, segmentVsDepot } from '../sim/depots';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../sim/drones';
import { type FieldOrder, groundForWork, orderFieldWork } from '../sim/engineers';
import { buildingCapacity, canGarrison, raycastBuildings } from '../sim/garrison';
import { type Formation } from '../sim/groups';
import { disbandSelection, formGroup, orderAttack, orderAttackDepot, orderEmbark, orderExitBuilding, orderFireMission, orderFront, orderGarrison, orderMove, orderRearm, orderStop, orderUnload } from '../sim/orders';
import { toggleJamming } from '../sim/jamming';
import { popSmoke } from '../sim/support';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { readViewportSize } from '../render/scene';
import type { RtsCamera } from './camera';
import { type PickCandidate, pickNearest } from './pick';
import type { ScreenCache } from './overlay';
import { availableOrders, type OrderId } from './orderAvailability';

export const DESELECT_AFTER_ORDER_TOUCH = true;

export interface SelectableUnit {
  id: number;
  key: string;
}

/**
 * Resolves which own units get selected on a tap/click:
 * 1 -> only the picked unit, 2 -> all on-screen own units of the same type, 3+ -> all on-screen own units.
 */
export function resolveOwnUnitSelection(
  picked: SelectableUnit,
  onScreenOwn: ReadonlyArray<SelectableUnit>,
  count: number,
): number[] {
  if (count <= 1) return [picked.id];
  if (count === 2) {
    const same = onScreenOwn.filter((u) => u.key === picked.key).map((u) => u.id);
    return same.includes(picked.id) ? same : [picked.id, ...same];
  }
  const all = onScreenOwn.map((u) => u.id);
  return all.includes(picked.id) ? all : [picked.id, ...all];
}

/** Touch has one kind of tap: with only squads on foot selected, a tap on an own vehicle with room is the order to get in. */
export function tapBoards(
  selection: ReadonlyArray<{ isInfantry: boolean }>,
  target: { spec: { capacity: number }; passengers: ReadonlyArray<unknown> },
): boolean {
  return selection.length > 0 && selection.every((u) => u.isInfantry) && target.passengers.length < target.spec.capacity;
}

export interface CommandGroupSummary {
  n: number;
  ids: number[];
  count: number;
}

/** Drops dead units from every command group and deletes groups with no living units left. */
export function pruneCommandGroups(groups: Map<number, number[]>, isAlive: (id: number) => boolean): void {
  for (const [n, ids] of [...groups.entries()]) {
    const alive = ids.filter(isAlive);
    if (alive.length === 0) groups.delete(n);
    else if (alive.length !== ids.length) groups.set(n, alive);
  }
}

/** Returns the lowest unused command group number in 1..9, or null when all are taken. */
export function nextFreeGroupNumber(groups: ReadonlyMap<number, number[]>): number | null {
  for (let n = 1; n <= 9; n++) {
    if (!groups.has(n)) return n;
  }
  return null;
}

/** Stores `unitIds` in the next free group 1..9 (after pruning dead units); returns the number or null. */
export function addCommandGroup(
  groups: Map<number, number[]>,
  unitIds: ReadonlyArray<number>,
  isAlive: (id: number) => boolean = () => true,
): number | null {
  pruneCommandGroups(groups, isAlive);
  const alive = [...new Set(unitIds)].filter(isAlive);
  if (alive.length === 0) return null;
  const n = nextFreeGroupNumber(groups);
  if (n === null) return null;
  groups.set(n, alive);
  return n;
}

/** Assigns `unitIds` to slot `n`, deleting the slot if empty. */
export function setCommandGroup(groups: Map<number, number[]>, n: number, unitIds: ReadonlyArray<number>): void {
  const unique = [...new Set(unitIds)];
  if (unique.length === 0) groups.delete(n);
  else groups.set(n, unique);
}

/** Removes command group `n`; returns true if it existed. */
export function removeCommandGroup(groups: Map<number, number[]>, n: number): boolean {
  return groups.delete(n);
}

/** Prunes dead units and returns surviving command groups sorted 1..9 (and 0 last if present). */
export function listCommandGroups(
  groups: Map<number, number[]>,
  isAlive: (id: number) => boolean,
): CommandGroupSummary[] {
  pruneCommandGroups(groups, isAlive);
  return [...groups.entries()]
    .sort(([a], [b]) => (a === 0 ? 10 : a) - (b === 0 ? 10 : b))
    .map(([n, ids]) => ({ n, ids, count: ids.length }));
}

export type Mode = 'none' | 'attackMove' | 'unloadAt' | 'airstrike' | 'airstrike2' | 'reconMission' | 'droneRecon' | 'droneFpv' | 'rally' | 'fireMission' | 'fireSmoke' | 'fireLight' | 'layMines' | 'digIn' | 'build';

export interface Marker {
  x: number;
  z: number;
  time: number;
  kind: 'move' | 'run' | 'attack' | 'strike' | 'rally' | 'smoke' | 'drone';
}

/** One gun is enough for one flare: the first of the selection that has a shell and the range. */
function lightGun(sel: Unit[], x: number, z: number): Unit[] {
  return sel.filter((u) =>
    u.weapons.some((w) => (w.spec.kind === 'mortar' || w.spec.kind === 'howitzer') && w.ammo > 0 && inReach(w.spec, Math.hypot(u.x - x, u.z - z))),
  ).slice(0, 1);
}

const inReach = (w: { range: number; minRange?: number }, d: number) => d <= w.range && d >= (w.minRange ?? 0);

export class Controls {
  selected = new Set<number>();
  mode: Mode = 'none';
  /** weapon ranges are shown until this time (performance.now ms), after the fire (Ogień) order */
  showRangesUntil = 0;
  drag: { x0: number; y0: number; x1: number; y1: number } | null = null;
  mouseX = -1;
  mouseY = -1;
  markers: Marker[] = [];
  /** the place the training mission points at */
  guide: { x: number; z: number; r: number } | null = null;
  /** pace of new move orders: false the march, true full speed ("bieg") */
  run = false;
  /** right-button drag in progress (screen), and the front it sets when there is a selection */
  rdrag: { x0: number; y0: number; x1: number; y1: number; lx: number; ly: number; moved: boolean; start: [number, number] | null } | null = null;
  front: { ax: number; az: number; bx: number; bz: number; heading: number } | null = null;
  onPause: () => void = () => {};
  /** Esc with nothing to cancel: the in-game menu */
  onMenu: () => void = () => {};
  onSpeed: (delta: number) => void = () => {};
  /** an order was given and marked on the map (the crew answers over the radio) */
  onOrderMark: ((kind: Marker['kind']) => void) | null = null;
  /** go and look at what the last radio report was about */
  onLastReport: (() => void) | null = null;
  private readonly keys = new Set<string>();
  private readonly hotkeys = new Map<number, number[]>();
  private lastHotkey = { n: -1, time: 0 };
  private lastRight = { x: 0, y: 0, time: 0 };
  private lastTouchMove: { ids: number[]; time: number } | null = null;
  private readonly views = new Map<number, { tx: number; tz: number; dist: number; yaw: number; tilt: number }>();
  private middle: { x: number; y: number } | null = null;
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private pointerInside = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly sim: Sim,
    private readonly cam: RtsCamera,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly screen: ScreenCache,
    readonly side: Side,
  ) {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => this.down(e));
    window.addEventListener('mouseup', (e) => this.up(e));
    window.addEventListener('mousemove', (e) => this.move(e));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.cam.zoom(Math.sign(e.deltaY), this.groundAt(e.clientX, e.clientY));
    }, { passive: false });
    canvas.addEventListener('mouseenter', () => (this.pointerInside = true));
    canvas.addEventListener('mouseleave', () => (this.pointerInside = false));
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Own selected units still on the map. */
  selection(): Unit[] {
    const out: Unit[] = [];
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      if (u && u.alive && u.side === this.side && u.carrierId < 0 && !u.aiControlled) out.push(u);
      else this.selected.delete(id);
    }
    return out;
  }

  /** True when at least one selected unit can carry out `order` (the HUD uses the same rules). */
  can(order: OrderId): boolean {
    return availableOrders(this.selection(), this.sim.wx.night).has(order);
  }

  /** Camera keys and screen-edge panning. */
  update(dt: number): void {
    const speed = this.cam.dist * 0.9 * dt;
    let along = 0;
    let right = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) along += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) along -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;
    if (this.pointerInside && !this.drag && !this.middle && !this.rdrag) {
      const edge = 6;
      const vp = readViewportSize();
      if (this.mouseX >= 0 && this.mouseX < edge) right -= 1;
      if (this.mouseX > vp.width - edge) right += 1;
      if (this.mouseY >= 0 && this.mouseY < edge) along += 1;
      if (this.mouseY > vp.height - edge) along -= 1;
    }
    if (along || right) this.cam.pan(along * speed, right * speed);
    if (this.keys.has('KeyQ')) this.cam.yaw -= 1.4 * dt;
    if (this.keys.has('KeyE')) this.cam.yaw += 1.4 * dt;
    this.markers = this.markers.filter((m) => performance.now() / 1000 - m.time < 1.5);
  }

  // --- commands (keyboard and HUD buttons) -----------------------------------------------------

  stop(): void {
    orderStop(this.sim, this.selection());
  }

  unload(): void {
    orderUnload(this.sim, this.selection());
  }

  exitBuilding(): void {
    orderExitBuilding(this.sim, this.selection());
  }

  group(): void {
    const g = formGroup(this.sim, this.selection());
    if (g) this.sim.message(this.side, `${g.name} utworzone`);
  }

  disband(): void {
    disbandSelection(this.sim, this.selection());
  }

  formation(f: Formation): void {
    for (const u of this.selection()) {
      const g = this.sim.groups.get(u.groupId);
      if (g) g.formation = f;
    }
  }

  toggleHoldFire(): void {
    const sel = this.selection();
    const hold = !sel.every((u) => u.holdFire);
    for (const u of sel) u.holdFire = hold;
    this.showRangesUntil = performance.now() + 5000;
  }

  /**
   * Which weapon range rings to draw, only while a fire order is being given (not on every selection):
   * 'indirect' for a fire mission (mortars, guns, rockets), 'direct' for attack-move or right after "Ogień".
   */
  showRanges(): 'direct' | 'indirect' | null {
    if (this.mode === 'fireMission' || this.mode === 'fireSmoke' || this.mode === 'fireLight') return 'indirect';
    if (this.mode === 'attackMove' || performance.now() < this.showRangesUntil) return 'direct';
    return null;
  }

  /** Automatic smoke on/off for the selected vehicles with grenades: any on -> all off, else all on. */
  toggleAutoSmoke(): void {
    const sel = this.selection().filter((u) => u.hasSmoke);
    if (sel.length === 0) return;
    const on = !sel.some((u) => u.autoSmoke);
    for (const u of sel) u.autoSmoke = on;
    this.sim.message(this.side, on ? 'Dym automatyczny: włączony' : 'Dym automatyczny: wyłączony');
  }

  /** Smoke grenades: every selected vehicle that has a salvo left. */
  smoke(): void {
    let n = 0;
    for (const u of this.selection()) if (popSmoke(this.sim, u)) n++;
    if (n === 0) this.sim.message(this.side, 'Brak granatów dymnych');
  }

  /** Indirect fire mission mode, if any mortar or artillery unit is selected. */
  fireMode(smoke: boolean): void {
    const sel = this.selection();
    if (!sel.some((u) => u.weapons.some((w) => isIndirectWeapon(w.spec.kind)))) {
      this.sim.message(this.side, 'Zaznacz moździerze lub artylerię');
      return;
    }
    if (smoke && !sel.some((u) => u.weapons.some((w) => w.spec.kind === 'mortar' || w.spec.kind === 'howitzer'))) {
      this.sim.message(this.side, 'Wyrzutnie rakietowe nie mają pocisków dymnych');
      return;
    }
    this.setMode(smoke ? 'fireSmoke' : 'fireMission');
  }

  /** Night: an illumination round over a point. */
  lightMode(): void {
    if (this.can('fire-light')) this.setMode('fireLight');
  }

  /** Engineers: mines or a prepared position at a point. */
  workMode(kind: FieldOrder): void {
    if (this.can(kind)) this.setMode(kind === 'mine' ? 'layMines' : 'digIn');
  }

  toggleJam(): void {
    const sel = this.selection().filter((u) => u.spec.jammer);
    if (sel.length === 0) return;
    this.sim.message(this.side, toggleJamming(sel) ? 'Zakłócanie: włączone (działa na postoju)' : 'Zakłócanie: wyłączone');
  }

  /** Where the mines or the position would go with the cursor at (x, y), facing away from the squad. */
  workPreview(x: number, y: number): { kind: FieldOrder; x: number; z: number; heading: number; ok: boolean } | null {
    if (this.mode !== 'layMines' && this.mode !== 'digIn') return null;
    const g = this.groundAt(x, y);
    if (!g) return null;
    const kind: FieldOrder = this.mode === 'layMines' ? 'mine' : 'dig';
    const squads = this.selection().filter((u) => (kind === 'mine' ? u.minesLeft : u.worksLeft) > 0);
    if (squads.length === 0) return null;
    const near = squads.reduce((a, b) => (Math.hypot(b.x - g[0], b.z - g[1]) < Math.hypot(a.x - g[0], a.z - g[1]) ? b : a));
    // close to the squad its direction says little: then face away from home
    const from = Math.hypot(g[0] - near.x, g[1] - near.z) > 40 ? near : this.sim.pads[this.side];
    return { kind, x: g[0], z: g[1], heading: Math.atan2(g[0] - from.x, g[1] - from.z), ok: groundForWork(this.sim, kind, g[0], g[1]) };
  }

  /** What a base's panel is about to place. */
  buildKind: BuildKind = 'supply';

  buildMode(kind: BuildKind): void {
    const why = whyNot(this.sim, this.side, kind);
    if (why !== '') {
      this.sim.message(this.side, `${buildLabel(kind)}: ${why === 'limit' ? 'więcej nie potrzeba' : why}`);
      return;
    }
    if (this.mode === 'build' && this.buildKind === kind) this.mode = 'none';
    else {
      this.buildKind = kind;
      this.mode = 'build';
    }
  }

  /** The building at the cursor, facing away from home; null unless one is being placed. */
  buildPreview(x: number, y: number): { kind: BuildKind; x: number; z: number; heading: number; ok: boolean } | null {
    if (this.mode !== 'build') return null;
    const g = this.groundAt(x, y);
    if (!g) return null;
    const heading = this.side === 0 ? Math.PI / 2 : -Math.PI / 2;
    return { kind: this.buildKind, x: g[0], z: g[1], heading, ok: canPlace(this.sim, this.side, this.buildKind, g[0], g[1]) };
  }

  /** A building dragged from the panel and let go over the ground. */
  dropBuild(x: number, y: number): void {
    if (this.mode === 'build') this.applyMode(x, y, false);
  }

  rearm(): void {
    for (const u of this.selection()) if (u.isAir) orderRearm(this.sim, u);
  }

  droneReconMode(): void {
    if (!this.selection().some((u) => u.isInfantry && u.onMap && u.reconDrones > 0)) {
      this.sim.message(this.side, 'Zaznacz drużynę piechoty z dronem rozpoznawczym');
      return;
    }
    this.setMode('droneRecon');
  }

  droneFpvMode(): void {
    if (!this.selection().some((u) => u.isInfantry && u.onMap && u.fpvDrones > 0)) {
      this.sim.message(this.side, 'Zaznacz drużynę piechoty z dronem FPV');
      return;
    }
    this.setMode('droneFpv');
  }

  airSupportMode(): void {
    const state = getAirSupportPanelState(this.sim, this.side);
    if (!state.offered) return;
    if ((state.kind === 'apache' || state.kind === 'lancet') && state.disabled) {
      const name = supportName(state.kind, this.side);
      this.sim.message(this.side, state.usesLeft <= 0 ? `${name}: brak` : `${name}: gotowe za ${Math.ceil(state.cooldownLeft)} s`);
      return;
    }
    if (state.kind === 'jets' && state.first.disabled) {
      this.jetUnavailable(state.first);
      return;
    }
    this.setMode('airstrike');
  }

  airSupportMode2(): void {
    const state = getAirSupportPanelState(this.sim, this.side);
    if (!state.offered || state.kind !== 'jets' || !state.second) return;
    if (state.second.disabled) {
      this.jetUnavailable(state.second);
      return;
    }
    this.setMode('airstrike2');
  }

  private jetUnavailable(jet: JetSupportButtonState): void {
    this.sim.message(this.side, jet.usesLeft <= 0 ? `${MISSION_JETS[jet.id].label}: brak` : `Lotnictwo gotowe za ${Math.ceil(jet.cooldownLeft)} s`);
  }

  /** Sends the first or second type of jet of the mission onto (x, z). */
  private callJet(slot: 0 | 1, x: number, z: number): void {
    const jet = this.sim.mission?.airSupport?.aircraft?.[slot];
    if (jet && callMissionJet(this.sim, this.side, jet.id, x, z)) this.marker(x, z, 'strike');
    else this.sim.message(this.side, 'Lotnictwo niedostępne');
  }

  reconMissionMode(): void {
    if (this.sim.sides[this.side].reconMissions <= 0) {
      this.sim.message(this.side, 'Brak misji rozpoznania dronem');
      return;
    }
    this.setMode('reconMission');
  }

  setMode(m: Mode): void {
    this.mode = this.mode === m ? 'none' : m;
  }

  centreOnSelection(): void {
    const sel = this.selection();
    if (sel.length === 0) return;
    this.cam.lookAt(sel.reduce((a, u) => a + u.x, 0) / sel.length, sel.reduce((a, u) => a + u.z, 0) / sel.length);
  }

  /** Selects units by id (HUD cards); `add` keeps the current selection. */
  select(ids: number[], add = false): void {
    if (!add) this.selected.clear();
    for (const id of ids) this.selected.add(id);
  }

  // --- mouse ------------------------------------------------------------------------------------

  /** Touch input sets this: browsers send mouse events after a tap, which must not count twice. */
  ignoreMouseUntil = 0;

  private down(e: MouseEvent): void {
    if (performance.now() < this.ignoreMouseUntil) return;
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    if (e.button === 1) {
      e.preventDefault();
      this.middle = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 2) {
      if (this.mode !== 'none') {
        this.mode = 'none';
        return;
      }
      this.rdrag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, start: this.groundAt(e.clientX, e.clientY) };
      return;
    }
    if (e.button !== 0) return;
    if (this.mode !== 'none') {
      this.applyMode(e.clientX, e.clientY, e.shiftKey);
      return;
    }
    this.drag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
  }

  private move(e: MouseEvent): void {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    if (this.drag) {
      this.drag.x1 = e.clientX;
      this.drag.y1 = e.clientY;
    }
    if (this.middle) {
      // drag the map: the ground follows the cursor
      const k = (this.cam.dist * 1.3) / readViewportSize().height;
      this.cam.pan((e.clientY - this.middle.y) * k, -(e.clientX - this.middle.x) * k);
      this.middle = { x: e.clientX, y: e.clientY };
    }
    const r = this.rdrag;
    if (r) {
      r.x1 = e.clientX;
      r.y1 = e.clientY;
      if (Math.abs(r.x1 - r.x0) + Math.abs(r.y1 - r.y0) > 10) r.moved = true;
      if (!r.moved) return;
      if (this.selection().length > 0 && r.start) {
        this.front = this.frontFrom(r.start, this.groundAt(e.clientX, e.clientY));
      } else {
        // no selection: turn and tilt the camera
        this.cam.yaw -= (e.clientX - r.lx) * 0.005;
        this.cam.tilt = Math.max(-0.5, Math.min(0.5, this.cam.tilt + (e.clientY - r.ly) * 0.003));
      }
      r.lx = e.clientX;
      r.ly = e.clientY;
    }
  }

  /** Front from the drag's ground points: the units face to the left of the drag direction. */
  private frontFrom(a: [number, number], b: [number, number] | null): Controls['front'] {
    if (!b) return this.front;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    if (Math.hypot(dx, dz) < 5) return null;
    return { ax: a[0], az: a[1], bx: b[0], bz: b[1], heading: Math.atan2(dz, -dx) };
  }

  private rightUp(e: MouseEvent): void {
    const r = this.rdrag!;
    this.rdrag = null;
    const front = this.front;
    this.front = null;
    if (r.moved) {
      const sel = this.selection();
      if (front && sel.length > 0) {
        orderFront(this.sim, sel, front.ax, front.az, front.bx, front.bz, front.heading, { queue: e.shiftKey, fast: this.run });
        this.marker((front.ax + front.bx) / 2, (front.az + front.bz) / 2, 'move');
      }
      return;
    }
    // a second right click in the same place soon after: the same order at full speed
    const now = performance.now();
    const twice = now - this.lastRight.time < 400 && Math.hypot(e.clientX - this.lastRight.x, e.clientY - this.lastRight.y) < 12;
    this.lastRight = { x: e.clientX, y: e.clientY, time: twice ? 0 : now };
    this.command(e.clientX, e.clientY, e.shiftKey, this.run || twice);
  }

  private up(e: MouseEvent): void {
    if (performance.now() < this.ignoreMouseUntil) return;
    if (e.button === 1) this.middle = null;
    if (e.button === 2 && this.rdrag) this.rightUp(e);
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    const remove = e.ctrlKey || e.metaKey;
    if (Math.abs(d.x1 - d.x0) + Math.abs(d.y1 - d.y0) > 8) this.boxSelect(d, e.shiftKey, e.altKey, remove);
    else this.clickSelect(e.clientX, e.clientY, e.shiftKey, remove, Math.max(1, Math.min(3, e.detail || 1)));
  }

  // --- touch (called by TouchInput) -------------------------------------------------------------

  /**
   * A tap: in a command mode it applies the mode; on an own unit 1× selects only that unit (or, with
   * squads selected, sends them into a vehicle with room),
   * 2× every unit of that type on screen, 3× all own units on screen; on an enemy it attacks with
   * the selection or shows the enemy; on open ground it sends the selection there (2× at full speed).
   */
  tap(x: number, y: number, tapCount = 1): void {
    if (this.mode !== 'none') {
      const applied = this.applyMode(x, y, false);
      if (applied && DESELECT_AFTER_ORDER_TOUCH) this.clearSelection();
      this.lastTouchMove = null;
      return;
    }
    const u = this.pick(x, y);
    const sel = this.selection();
    if (u && u.side === this.side) {
      this.lastTouchMove = null;
      if (tapCount === 1 && tapBoards(sel, u)) {
        this.command(x, y, false, this.run);
        if (DESELECT_AFTER_ORDER_TOUCH) this.clearSelection();
        return;
      }
      this.select(resolveOwnUnitSelection(u, this.onScreenOwnUnits(), tapCount));
      return;
    }
    if (u && sel.length === 0) {
      this.lastTouchMove = null;
      this.select([u.id]);
      return;
    }
    if (sel.length > 0) {
      const ordered = this.command(x, y, false, this.run || tapCount >= 2);
      if (ordered && DESELECT_AFTER_ORDER_TOUCH) {
        this.lastTouchMove = !u ? { ids: sel.map((s) => s.id), time: performance.now() } : null;
        this.clearSelection();
      }
      return;
    }
    if (!u && tapCount >= 2 && this.lastTouchMove && performance.now() - this.lastTouchMove.time < 500) {
      const units = this.lastTouchMove.ids
        .map((id) => this.sim.units.get(id))
        .filter((unit): unit is Unit => Boolean(unit && unit.alive && unit.side === this.side && unit.carrierId < 0));
      if (units.length > 0) this.commandUnits(units, x, y, false, true);
      this.lastTouchMove = null;
    }
  }

  /** Long press with a selection: start dragging a front from here. */
  frontStart(x: number, y: number): boolean {
    if (this.selection().length === 0) return false;
    const start = this.groundAt(x, y);
    if (!start) return false;
    this.rdrag = { x0: x, y0: y, x1: x, y1: y, lx: x, ly: y, moved: true, start };
    this.front = null;
    return true;
  }

  frontMove(x: number, y: number): void {
    const r = this.rdrag;
    if (!r || !r.start) return;
    r.x1 = x;
    r.y1 = y;
    this.front = this.frontFrom(r.start, this.groundAt(x, y));
  }

  frontEnd(): void {
    const front = this.front;
    this.rdrag = null;
    this.front = null;
    const sel = this.selection();
    if (front && sel.length > 0) {
      orderFront(this.sim, sel, front.ax, front.az, front.bx, front.bz, front.heading, { fast: this.run });
      this.marker((front.ax + front.bx) / 2, (front.az + front.bz) / 2, 'move');
      if (DESELECT_AFTER_ORDER_TOUCH) this.clearSelection();
    }
  }

  clearSelection(): void {
    this.selected.clear();
  }

  private onScreenOwnUnits(): Unit[] {
    return this.sim.unitList.filter((u) => u.onMap && u.side === this.side && !u.aiControlled && this.screen.onScreen(u.id));
  }

  private clickSelect(x: number, y: number, add: boolean, remove = false, clickCount = 1): void {
    const u = this.pick(x, y);
    if (remove) {
      if (u) this.selected.delete(u.id);
      return;
    }
    if (!u) {
      if (!add) this.selected.clear();
      return;
    }
    if (u.side !== this.side) {
      this.selected.clear();
      this.selected.add(u.id);
      return;
    }
    if (clickCount <= 1) {
      if (add) {
        if (this.selected.has(u.id)) this.selected.delete(u.id);
        else this.selected.add(u.id);
      } else {
        this.select([u.id]);
      }
      return;
    }
    this.select(resolveOwnUnitSelection(u, this.onScreenOwnUnits(), clickCount), add);
  }

  private boxSelect(d: { x0: number; y0: number; x1: number; y1: number }, add: boolean, single: boolean, remove = false): void {
    const minX = Math.min(d.x0, d.x1);
    const maxX = Math.max(d.x0, d.x1);
    const minY = Math.min(d.y0, d.y1);
    const maxY = Math.max(d.y0, d.y1);
    if (!add && !remove) this.selected.clear();
    for (const u of this.sim.unitList) {
      if (!u.onMap || u.side !== this.side || u.aiControlled) continue;
      const p = this.screen.get(u.id);
      if (!p || !p.visible) continue;
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
        if (remove) this.selected.delete(u.id);
        else if (!single && u.groupId >= 0) for (const id of this.sim.groups.get(u.groupId)?.members ?? []) this.selected.add(id);
        else this.selected.add(u.id);
      }
    }
  }

  /** Unit under the cursor (its body or its map symbol). */
  pick(x: number, y: number): Unit | null {
    // screen-space only: buildings, trees, drones and effects are not candidates
    const cands: PickCandidate<Unit>[] = [];
    for (const u of this.sim.unitList) {
      if (!u.onMap) continue;
      if (u.side === this.side && u.aiControlled) continue;
      if (u.side !== this.side && !u.visibleTo[this.side]) continue;
      const p = this.screen.get(u.id);
      if (!p || !p.visible) continue;
      cands.push({ item: u, x: p.x, y: p.y, r: p.r, ix: p.ix, iy: p.iy });
    }
    return pickNearest(cands, x, y);
  }

  /** Known intact enemy depot under screen position `(x, y)`, or null. */
  pickDepot(x: number, y: number): DepotState | null {
    if (this.sim.depots.length === 0) return null;
    const vp = readViewportSize();
    this.ndc.set((x / vp.width) * 2 - 1, -(y / vp.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const o = this.ray.ray.origin;
    const dir = this.ray.ray.direction;
    const maxDist = 40000;
    let bestT = 2;
    let bestRay: DepotState | null = null;
    let bestScreen: DepotState | null = null;
    let bestScreenD = 24;
    const v = new THREE.Vector3();
    for (const d of this.sim.depots) {
      if (d.destroyed || d.side === this.side || !d.knownTo[this.side]) continue;
      const t = segmentVsDepot(d, o.x, o.y, o.z, o.x + dir.x * maxDist, o.y + dir.y * maxDist, o.z + dir.z * maxDist);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestRay = d;
      }
      v.set(d.x, d.y + 2.5, d.z).project(this.camera);
      if (v.z < 1) {
        const sx = (v.x * 0.5 + 0.5) * vp.width;
        const sy = (-v.y * 0.5 + 0.5) * vp.height;
        const sd = Math.hypot(sx - x, sy - y);
        if (sd < bestScreenD) {
          bestScreenD = sd;
          bestScreen = d;
        }
      }
    }
    return bestRay ?? bestScreen;
  }

  /** Index of the intact building under screen position `(x, y)`, or -1. */
  pickBuilding(x: number, y: number): number {
    const vp = readViewportSize();
    this.ndc.set((x / vp.width) * 2 - 1, -(y / vp.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const o = this.ray.ray.origin;
    const d = this.ray.ray.direction;
    const hit = raycastBuildings(this.sim, o.x, o.y, o.z, d.x, d.y, d.z);
    if (hit) return hit.index;
    const g = this.sim.map.raycast(o.x, o.y, o.z, d.x, d.y, d.z);
    if (!g) return -1;
    const bi = this.sim.map.buildingAt(g[0], g[2], 1);
    return bi >= 0 && !this.sim.isBuildingWrecked(bi) ? bi : -1;
  }

  /** Garrison hover info when hovering a building with garrisonable infantry selected. */
  hoveredGarrison(): { bi: number; full: boolean; count: number; cap: number } | null {
    if (this.mode !== 'none' || this.drag || this.rdrag || this.mouseX < 0) return null;
    const sel = this.selection();
    if (!sel.some(canGarrison)) return null;
    const target = this.pick(this.mouseX, this.mouseY);
    if (target && (target.side !== this.side || target.spec.capacity > 0)) return null;
    const bi = this.pickBuilding(this.mouseX, this.mouseY);
    if (bi < 0) return null;
    const count = this.sim.buildingOccupants(bi).length;
    const cap = buildingCapacity(this.sim.map.buildings[bi]!.kind);
    return { bi, full: count >= cap, count, cap };
  }

  /** Ground point under a screen position. */
  groundAt(x: number, y: number): [number, number] | null {
    const vp = readViewportSize();
    this.ndc.set((x / vp.width) * 2 - 1, -(y / vp.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const o = this.ray.ray.origin;
    const d = this.ray.ray.direction;
    const hit = this.sim.map.raycast(o.x, o.y, o.z, d.x, d.y, d.z);
    return hit ? [hit[0], hit[2]] : null;
  }

  /** Right click / touch order: attack an enemy, board a friendly carrier, or move. */
  private command(x: number, y: number, queue: boolean, fast: boolean): boolean {
    const sel = this.selection();
    if (sel.length === 0) return false;
    return this.commandUnits(sel, x, y, queue, fast);
  }

  private commandUnits(sel: Unit[], x: number, y: number, queue: boolean, fast: boolean): boolean {
    const target = this.pick(x, y);
    if (target && target.side !== this.side) {
      orderAttack(this.sim, sel, target);
      this.marker(target.x, target.z, 'attack');
      return true;
    }
    if (target && target.spec.capacity > 0 && sel.some((u) => u.isInfantry)) {
      const squads = sel.filter((u) => u.isInfantry);
      orderEmbark(this.sim, squads, target);
      const rest = sel.filter((u) => !u.isInfantry && u !== target);
      if (rest.length > 0) orderMove(this.sim, rest, target.x, target.z, { queue, fast });
      return true;
    }
    const depot = this.pickDepot(x, y);
    if (depot) {
      orderAttackDepot(this.sim, sel, depot);
      this.marker(depot.x, depot.z, 'attack');
      return true;
    }
    const bi = this.pickBuilding(x, y);
    if (bi >= 0 && sel.some(canGarrison)) {
      const squads = sel.filter(canGarrison);
      orderGarrison(this.sim, squads, bi, queue, fast);
      const rest = sel.filter((u) => !canGarrison(u));
      const b = this.sim.map.buildings[bi]!;
      if (rest.length > 0) orderMove(this.sim, rest, b.x, b.z, { queue, fast });
      this.marker(b.x, b.z, fast ? 'run' : 'move');
      return true;
    }
    const g = this.groundAt(x, y);
    if (!g) return false;
    if (sel.every((u) => u.spec.cls === 'artillery')) {
      const gy = this.sim.map.heightAt(g[0], g[1]) + 1.5;
      const indirectShot = sel.some((u) => {
        const w = u.weapons.find((ws) => isIndirectWeapon(ws.spec.kind));
        if (!w || w.ammo < (w.spec.kind === 'mlrs' ? w.spec.burst : 1)) return false;
        const d = Math.hypot(g[0] - u.x, g[1] - u.z);
        if (d < (w.spec.minRange ?? 0) || d > w.spec.range) return false;
        return d > u.spec.optics || !this.sim.clearLine(u.x, u.y + u.eyeHeight, u.z, g[0], gy, g[1]);
      });
      if (indirectShot && orderFireMission(this.sim, sel, g[0], g[1], false, undefined, { scoot: true }) > 0) {
        this.marker(g[0], g[1], 'attack');
        return true;
      }
    }
    orderMove(this.sim, sel, g[0], g[1], { queue, fast });
    this.marker(g[0], g[1], fast ? 'run' : 'move');
    return true;
  }

  private applyMode(x: number, y: number, keep: boolean): boolean {
    const g = this.groundAt(x, y);
    if (!g) return false;
    const sel = this.selection();
    switch (this.mode) {
      case 'attackMove':
        orderMove(this.sim, sel, g[0], g[1], { aggressive: true, fast: this.run });
        this.marker(g[0], g[1], 'attack');
        break;
      case 'unloadAt':
        orderUnload(this.sim, sel.filter((u) => u.passengers.length > 0), { x: g[0], z: g[1] });
        this.marker(g[0], g[1], 'move');
        break;
      case 'airstrike':
        if (this.sim.mission) {
          if (this.sim.mission.airSupport?.kind === 'jets') {
            this.callJet(0, g[0], g[1]);
          } else {
            if (callMissionAirSupport(this.sim, this.side, g[0], g[1])) this.marker(g[0], g[1], 'strike');
            else this.sim.message(this.side, 'Wsparcie niedostępne');
          }
        } else {
          if (callAirstrike(this.sim, this.side, g[0], g[1])) this.marker(g[0], g[1], 'strike');
          else this.sim.message(this.side, 'Lotnictwo niedostępne');
        }
        break;
      case 'airstrike2':
        this.callJet(1, g[0], g[1]);
        break;
      case 'reconMission':
        if (callReconMission(this.sim, this.side, g[0], g[1])) this.marker(g[0], g[1], 'drone');
        else this.sim.message(this.side, 'Brak misji rozpoznania dronem');
        break;
      case 'droneRecon': {
        const squads = sel.filter((u) => u.isInfantry && u.onMap && u.reconDrones > 0);
        const inRange = squads
          .filter((u) => Math.hypot(g[0] - u.x, g[1] - u.z) <= DRONE.reconRange)
          .sort((a, b) => Math.hypot(g[0] - a.x, g[1] - a.z) - Math.hypot(g[0] - b.x, g[1] - b.z));
        if (inRange[0] && launchReconDrone(this.sim, inRange[0], g[0], g[1])) {
          this.marker(g[0], g[1], 'drone');
        } else {
          this.sim.message(this.side, squads.length > 0 ? 'Poza zasięgiem drona rozpoznawczego (3 km)' : 'Brak drona rozpoznawczego');
        }
        break;
      }
      case 'droneFpv': {
        const target = this.pick(x, y);
        const lock = target && target.side !== this.side && target.visibleTo[this.side] ? target : null;
        const depot = !lock ? this.pickDepot(x, y) : null;
        const tx = lock ? lock.x : depot ? depot.x : g[0];
        const tz = lock ? lock.z : depot ? depot.z : g[1];
        const squads = sel.filter((u) => u.isInfantry && u.onMap && u.fpvDrones > 0);
        const inRange = squads
          .filter((u) => Math.hypot(tx - u.x, tz - u.z) <= DRONE.fpvRange)
          .sort((a, b) => Math.hypot(tx - a.x, tz - a.z) - Math.hypot(tx - b.x, tz - b.z));
        if (inRange[0] && launchFpvDrone(this.sim, inRange[0], tx, tz, lock?.id ?? -1)) {
          this.marker(tx, tz, 'attack');
        } else {
          this.sim.message(this.side, squads.length > 0 ? 'Poza zasięgiem drona FPV (5 km)' : 'Brak drona FPV');
        }
        break;
      }
      case 'fireMission':
      case 'fireSmoke': {
        const smoke = this.mode === 'fireSmoke';
        if (orderFireMission(this.sim, sel, g[0], g[1], smoke, undefined, { scoot: true }) > 0) this.marker(g[0], g[1], smoke ? 'smoke' : 'attack');
        break;
      }
      case 'fireLight':
        if (orderFireMission(this.sim, lightGun(sel, g[0], g[1]), g[0], g[1], false, 1, { light: true }) > 0) this.marker(g[0], g[1], 'smoke');
        else this.sim.message(this.side, 'Cel poza zasięgiem pocisków oświetlających');
        break;
      case 'layMines':
      case 'digIn': {
        const p = this.workPreview(x, y);
        if (p && !p.ok) {
          this.sim.message(this.side, 'Tu nie da się pracować: woda, stromizna, dom albo inne pole');
          return false;
        }
        if (p && orderFieldWork(this.sim, sel, p.kind, p.x, p.z, p.heading, keep)) this.marker(p.x, p.z, 'move');
        break;
      }
      case 'build': {
        const p = this.buildPreview(x, y);
        if (!p?.ok) {
          this.sim.message(this.side, 'Tu nie można budować: wybierz podświetlony teren');
          return false;
        }
        if (!startBuilding(this.sim, this.side, p.kind, p.x, p.z, p.heading)) return false;
        this.marker(p.x, p.z, 'move');
        if (whyNot(this.sim, this.side, p.kind) !== '') keep = false;
        break;
      }
      case 'rally':
        this.sim.sides[this.side].rally = { x: g[0], z: g[1] };
        this.marker(g[0], g[1], 'rally');
        this.sim.message(this.side, 'Ustalono punkt zbiórki posiłków');
        break;
      default:
        break;
    }
    if (!keep) this.mode = 'none';
    return true;
  }

  private marker(x: number, z: number, kind: Marker['kind']): void {
    this.markers.push({ x, z, time: performance.now() / 1000, kind });
    this.onOrderMark?.(kind);
  }

  // --- keyboard ---------------------------------------------------------------------------------

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    this.keys.add(e.code);
    if (e.repeat) return;
    const digit = /^Digit([0-9])$/.exec(e.code);
    if (digit) {
      this.hotkey(Number(digit[1]), e.ctrlKey || e.metaKey);
      e.preventDefault();
      return;
    }
    const view = /^F([5-8])$/.exec(e.code);
    if (view) {
      e.preventDefault();
      this.cameraView(Number(view[1]), e.ctrlKey || e.metaKey);
      return;
    }
    if (e.code === 'KeyA' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.select(this.sim.unitList.filter((u) => u.alive && u.onMap && u.side === this.side && !u.aiControlled).map((u) => u.id));
      return;
    }
    switch (e.code) {
      case 'Escape':
        if (this.mode !== 'none') this.mode = 'none';
        else if (this.selected.size > 0) this.selected.clear();
        else this.onMenu();
        break;
      case 'KeyH': case 'KeyX': if (this.can('stop')) this.stop(); break;
      case 'KeyO':
        if (e.shiftKey) this.toggleJam();
        else if (this.can('hold')) this.toggleHoldFire();
        break;
      case 'KeyY': this.workMode(e.shiftKey ? 'dig' : 'mine'); break;
      case 'KeyB': this.togglePace(); break;
      case 'KeyN': this.airSupportMode(); break;
      case 'KeyP': this.airSupportMode2(); break;
      case 'KeyK': this.reconMissionMode(); break;
      case 'KeyI': if (this.can('drone-recon')) this.droneReconMode(); break;
      case 'KeyL':
        if (e.shiftKey) this.lightMode();
        else if (this.can('drone-fpv')) this.droneFpvMode();
        break;
      case 'KeyJ': if (this.can(e.shiftKey ? 'fire-smoke' : 'fire')) this.fireMode(e.shiftKey); break;
      case 'KeyM':
        if (e.shiftKey) {
          if (this.can('smoke-auto')) this.toggleAutoSmoke();
        } else if (this.can('smoke')) this.smoke();
        break;
      case 'KeyF': if (this.can('attack')) this.setMode('attackMove'); break;
      case 'KeyU':
        if (e.shiftKey) { if (this.can('unload-at')) this.setMode('unloadAt'); }
        else if (this.can('unload')) this.unload();
        else if (this.can('exit')) this.exitBuilding();
        break;
      case 'KeyG':
        if (e.shiftKey) { if (this.can('disband')) this.disband(); }
        else if (this.can('group')) this.group();
        break;
      case 'KeyZ': if (this.can('column')) this.formation('column'); break;
      case 'KeyC': if (this.can('line')) this.formation('line'); break;
      case 'KeyV': if (this.can('wedge')) this.formation('wedge'); break;
      case 'KeyR': if (this.can('rearm')) this.rearm(); break;
      case 'KeyT': this.setMode('rally'); break;
      case 'Home': this.centreOnSelection(); break;
      case 'Backspace': e.preventDefault(); this.onLastReport?.(); break;
      case 'Space': e.preventDefault(); this.onPause(); break;
      case 'Equal': case 'NumpadAdd': this.cam.zoom(-2, null); break;
      case 'Minus': case 'NumpadSubtract': this.cam.zoom(2, null); break;
      case 'BracketRight': case 'Period': this.onSpeed(1); break;
      case 'BracketLeft': case 'Comma': this.onSpeed(-1); break;
      default: break;
    }
  }

  /** B: march or full speed for new orders, and for the selection's moves under way. */
  togglePace(): void {
    this.run = !this.run;
    for (const u of this.selection()) {
      for (const o of u.orders) if (o.kind === 'move' || o.kind === 'garrison') o.fast = this.run;
      const g = this.sim.groups.get(u.groupId);
      if (g) g.fast = this.run;
    }
    this.sim.message(this.side, this.run ? 'Tempo: bieg (pełna prędkość)' : 'Tempo: marsz');
  }

  /** F5–F8 return to a saved camera view; with Ctrl they save it. */
  private cameraView(n: number, save: boolean): void {
    const c = this.cam;
    if (save) {
      this.views.set(n, { tx: c.tx, tz: c.tz, dist: c.dist, yaw: c.yaw, tilt: c.tilt });
      this.sim.message(this.side, `Widok F${n} zapamiętany`);
      return;
    }
    const v = this.views.get(n);
    if (!v) return;
    c.lookAt(v.tx, v.tz);
    c.dist = v.dist;
    c.yaw = v.yaw;
    c.tilt = v.tilt;
  }

  private readonly isUnitAlive = (id: number): boolean => Boolean(this.sim.units.get(id)?.alive);

  commandGroups(): CommandGroupSummary[] {
    return listCommandGroups(this.hotkeys, this.isUnitAlive);
  }

  saveNextCommandGroup(): number | null {
    const sel = this.selection();
    if (sel.length === 0) {
      this.sim.message(this.side, 'Brak zaznaczonych jednostek');
      return null;
    }
    const n = addCommandGroup(this.hotkeys, sel.map((u) => u.id), this.isUnitAlive);
    if (n === null) {
      this.sim.message(this.side, 'Wszystkie oddziały (1–9) są zajęte');
      return null;
    }
    this.sim.message(this.side, `Oddział ${n}: ${this.hotkeys.get(n)!.length} jedn.`);
    return n;
  }

  recallCommandGroup(n: number, now = performance.now()): void {
    pruneCommandGroups(this.hotkeys, this.isUnitAlive);
    const ids = this.hotkeys.get(n);
    if (!ids || ids.length === 0) return;
    this.select(ids);
    if (this.lastHotkey.n === n && now - this.lastHotkey.time < 350) this.centreOnSelection();
    this.lastHotkey = { n, time: now };
  }

  deleteCommandGroup(n: number): boolean {
    if (!removeCommandGroup(this.hotkeys, n)) return false;
    if (this.lastHotkey.n === n) this.lastHotkey = { n: -1, time: 0 };
    this.sim.message(this.side, `Usunięto oddział ${n}`);
    return true;
  }

  private hotkey(n: number, assign: boolean): void {
    if (assign) {
      const ids = this.selection().map((u) => u.id);
      setCommandGroup(this.hotkeys, n, ids);
      if (ids.length > 0) this.sim.message(this.side, `Oddział ${n}: ${ids.length} jedn.`);
      else this.sim.message(this.side, `Usunięto oddział ${n}`);
      return;
    }
    this.recallCommandGroup(n);
  }
}
