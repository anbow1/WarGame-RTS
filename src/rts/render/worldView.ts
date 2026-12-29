// Static scenery: woods, lone trees and orchards (forestView.ts), the houses of the villages merged into one mesh, bridges
// and the river surface.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../core/rng';
import { MAP_HALF_M, MAP_SIZE_M, type Side, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { type HouseHit, HouseHits } from '../map/houseHits';
import { WRECKED_HEIGHT_SCALE } from '../sim/garrison';
import type { Sim } from '../sim/sim';
import { type BridgeState, BridgeView, loadBridgeTemplate } from './bridgeView';
import type { HouseStuff } from '../map/housePlacement';
import { buildGlbBuildings, buildingCell, type BuildingInstanceRef, type BuildingLook, gableRoof, paintGeometry } from './buildingModels';
import { BushView } from './bushView';
import { FOLIAGE } from './foliageShader';
import { ForestView, type ForestQuality } from './forestView';
import { glbDepot } from './glbModels';
import { HouseDamage, houseDetail } from './houseDamage';
import { type RuinSite, RuinView, ruinHeaps } from './ruinView';
import type { RtsQuality } from './scene';
import { buildWater } from './waterView';
import { computeTextureBudget, type TextureBudget } from './textureBudget';

export class WorldView {
  readonly group = new THREE.Group();
  readonly forest: ForestView;
  readonly bushes: BushView;
  readonly ready: Promise<void>;
  private readonly houses: THREE.Group;
  private readonly houseCells: Map<string, HouseCell>;
  /** beyond this distance (m) a village is drawn as one simple mesh per cell */
  private houseDistance: number;
  /** the river's surface */
  readonly water: THREE.Mesh;
  private bridgePlaceholder: THREE.Group | null;
  private bridgeView: BridgeView | null = null;
  private readonly bridgeStates = new Map<number, BridgeState>();
  private shadows: boolean;
  private glbRefs: BuildingInstanceRef[][] | null = null;
  private readonly wreckedApplied = new Set<number>();
  private readonly ruins: RuinView;
  /** houses that were struck or are falling */
  readonly damage: HouseDamage;
  private readonly hits = new HouseHits();
  private readonly lastBlow = new Map<number, HouseHit>();
  private readonly sites = new Map<number, RuinSite>();
  /** called when a building gives way during play (not for ruins of a loaded save) */
  onCollapse: ((x: number, z: number, stuff: HouseStuff) => void) | null = null;
  /** called when its mass comes down: at once for a house that is not seen falling */
  onRubble: ((x: number, y: number, z: number, w: number, d: number, h: number, stuff: HouseStuff) => void) | null = null;
  private ruinsSynced = false;
  private readonly depotViews = new Map<string, { root: THREE.Group; intact: THREE.Object3D | null; destroyed: THREE.Object3D | null }>();

  constructor(private readonly map: GameMap, quality: RtsQuality, budget?: TextureBudget) {
    this.shadows = quality.shadows;
    FOLIAGE.hardLod.value = quality.pixelRatioCap <= 1 ? 1 : 0;
    this.forest = new ForestView(map, forestQuality(quality));
    this.bushes = new BushView(map, { ...quality.bushes, shadows: quality.shadows });
    this.houseDistance = quality.houseDistance;
    ({ group: this.houses, cells: this.houseCells } = buildHouses(map, this.shadows));
    this.bridgePlaceholder = buildBridges(map);
    this.water = buildWater(map, quality.mirror);
    this.group.add(this.forest.group, this.bushes.group, this.houses, this.bridgePlaceholder, this.water, buildApron(map));
    const preset = quality.farShadows ? 'ultra' : quality.ground === 'full' ? 'high' : quality.ground === 'lite' ? 'low' : 'minimal';
    const effectiveBudget = budget ?? computeTextureBudget(preset);
    this.ruins = new RuinView((x, z) => map.heightAt(x, z), ruinHeaps(preset), quality.shadows);
    this.damage = new HouseDamage((x, z) => map.heightAt(x, z), this.ruins, houseDetail(preset));
    this.group.add(this.damage.group, this.damage.samples);
    this.ready = Promise.all([
      this.loadBuildingModels(map, effectiveBudget),
      this.loadBridgeModels(map, effectiveBudget),
    ]).then(() => undefined);
  }

  setQuality(q: RtsQuality): void {
    this.shadows = q.shadows;
    this.houseDistance = q.houseDistance;
    this.forest.setQuality(forestQuality(q));
    setBuildingShadows(this.houses, q.shadows);
    this.ruins.setShadows(q.shadows);
    if (this.bridgePlaceholder) setBuildingShadows(this.bridgePlaceholder, q.shadows);
    this.bridgeView?.setShadows(q.shadows);
  }

  /** Sets the rendered state (`intact`, `damaged`, `destroyed`) of bridge `index`. */
  setBridgeState(index: number, state: BridgeState): void {
    this.bridgeStates.set(index, state);
    this.bridgeView?.setState(index, state);
  }

  /** Streams the woods' levels of detail around the camera; `distance` is the camera's view distance. */
  update(cam: THREE.Vector3, viewDist: number): void {
    this.forest.update(cam, viewDist);
    this.bushes.update(cam);
    // a low camera sees to the horizon: full models only for the villages near it
    for (const c of this.houseCells.values()) {
      if (c.models.length === 0) continue;
      const near = Math.hypot(cam.x - c.x, cam.y, cam.z - c.z) - c.r < this.houseDistance;
      if (c.mesh.visible !== near) continue;
      c.mesh.visible = !near;
      for (const m of c.models) m.visible = near;
    }
  }

  /** Shows what the last blasts did to the houses: call it while the events are still there. `dt`: battle time (s). */
  syncBuildings(sim: Sim, dt: number): void {
    if (!this.glbRefs) return; // loading: applied once the models are in
    if (this.ruins.ready) {
      for (const hurt of this.hits.take(this.map.buildings, sim.buildings, sim.events)) {
        if (hurt.hp <= 0) {
          const blow = hurt.hits.at(-1);
          if (blow) this.lastBlow.set(hurt.index, blow);
        } else if (this.damage.mayWound(hurt.index)) {
          const site = this.lift(hurt.index);
          if (site) this.damage.wound(site, this.cellGroup(hurt.index), hurt, !this.ruinsSynced);
        }
      }
    }
    for (let bi = 0; bi < sim.buildings.length; bi++) {
      if (!sim.buildings[bi]?.wrecked || this.wreckedApplied.has(bi)) continue;
      this.wreckedApplied.add(bi);
      const b = this.map.buildings[bi]!;
      const cell = this.houseCells.get(buildingCell(b.x, b.z));
      if (cell) wreckHouse(cell, bi);
      const site = this.ruins.ready ? this.lift(bi) : null;
      const stuff = site?.stuff ?? 'brick';
      const rubble = () => this.onRubble?.(b.x, this.map.heightAt(b.x, b.z), b.z, b.w, b.d, b.h, stuff);
      let falls = false;
      if (site) {
        const key = this.ruinKey(bi);
        const group = this.cellGroup(bi);
        this.ruins.addWalls(key, site);
        falls = this.ruinsSynced && this.damage.fall(site, group, this.lastBlow.get(bi), () => {
          this.ruins.addRubble(key, site);
          rubble();
        });
        if (!falls) this.ruins.addRubble(key, site);
      } else for (const ref of this.glbRefs[bi] ?? []) flatten(ref, WRECKED_HEIGHT_SCALE);
      if (!this.ruinsSynced) continue;
      this.onCollapse?.(b.x, b.z, stuff);
      if (!falls) rubble();
    }
    this.ruinsSynced = true;
    this.damage.update(dt);
  }

  private ruinKey(bi: number): string {
    const b = this.map.buildings[bi]!;
    return b.kind === 5 ? 'churches' : buildingCell(b.x, b.z);
  }

  /** Group of the struck houses and ruins near building `bi`, shown and hidden with the models around it. */
  private cellGroup(bi: number): THREE.Group {
    const b = this.map.buildings[bi]!;
    const { group, fresh } = this.ruins.cell(this.ruinKey(bi));
    if (!fresh) return group;
    this.houses.add(group);
    const cell = this.houseCells.get(buildingCell(b.x, b.z));
    if (!cell || b.kind === 5) return group; // churches: always shown
    group.visible = !cell.mesh.visible;
    cell.models.push(group);
    return group;
  }

  /** Takes a building's model out of the instanced crowd, to be drawn on its own from now on. */
  private lift(bi: number): RuinSite | null {
    const old = this.sites.get(bi);
    if (old) return old;
    const refs = (this.glbRefs?.[bi] ?? []).filter((ref) => !ref.mesh.userData.plinth); // the foundation stays
    const first = refs[0];
    if (!first) return null;
    const box = new THREE.Box3();
    const parts = refs.map((ref) => {
      const matrix = new THREE.Matrix4();
      ref.mesh.getMatrixAt(ref.index, matrix);
      const geometry = ref.mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      box.union(geometry.boundingBox!);
      flatten(ref, 0);
      return { geometry, material: ref.mesh.material as THREE.Material, matrix };
    });
    const scale = new THREE.Vector3(first.sx, first.sy, first.sz);
    box.min.multiply(scale);
    box.max.multiply(scale);
    const site: RuinSite = {
      index: bi, building: this.map.buildings[bi]!, x: first.x, y: first.y, z: first.z, yaw: first.yaw, scale, parts, height: box.max.y, stuff: parts[0]!.material.userData.stuff ?? 'brick',
      box: { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, tall: Math.max(2.5, box.max.y) },
    };
    this.sites.set(bi, site);
    return site;
  }

  /** Creates and updates mission supply depot meshes, visibility (fog of war) and intact/destroyed state. */
  syncDepots(sim: Sim, playerSide: Side): void {
    for (const d of sim.depots) {
      if (d.kind !== 'ammo' && d.kind !== 'fuel') continue; // base buildings: baseView.ts
      let view = this.depotViews.get(d.id);
      if (!view) {
        const model = glbDepot(d.kind);
        if (!model) continue;
        const root = new THREE.Group();
        root.position.set(d.x, d.y, d.z);
        root.rotation.y = d.rotation;
        root.add(model);
        setBuildingShadows(root, this.shadows);
        this.group.add(root);
        view = {
          root,
          intact: model.getObjectByName('intact') ?? null,
          destroyed: model.getObjectByName('destroyed') ?? null,
        };
        this.depotViews.set(d.id, view);
      }
      view.root.visible = d.knownTo[playerSide];
      if (view.intact) view.intact.visible = !d.destroyed;
      if (view.destroyed) view.destroyed.visible = d.destroyed;
    }
  }

  private async loadBridgeModels(map: GameMap, budget: TextureBudget): Promise<void> {
    const template = await loadBridgeTemplate(budget);
    if (!template) return;
    const view = new BridgeView(map, template);
    view.setShadows(this.shadows);
    for (const [index, state] of this.bridgeStates) {
      view.setState(index, state);
    }
    this.bridgeView = view;
    this.group.add(view.group);
    if (this.bridgePlaceholder) {
      this.group.remove(this.bridgePlaceholder);
      disposeGroup(this.bridgePlaceholder);
      this.bridgePlaceholder = null;
    }
  }

  private async loadBuildingModels(map: GameMap, budget: TextureBudget): Promise<void> {
    try {
      const refs: BuildingInstanceRef[][] = Array.from({ length: map.buildings.length }, () => []);
      const looks: (BuildingLook | undefined)[] = [];
      const [glbBuildings] = await Promise.all([
        buildGlbBuildings(map, this.shadows, budget, refs, looks),
        this.ruins.load(budget).catch((err) => console.warn('Ruin models unavailable:', err)),
      ]);
      // repaint and resize the simple houses after the models they stand in for
      for (const [key, next] of houseCells(map, looks)) {
        const cell = this.houseCells.get(key);
        if (!cell) continue;
        cell.mesh.geometry.dispose();
        cell.mesh.geometry = next.geometry;
        cell.ranges = next.ranges;
      }
      setBuildingShadows(glbBuildings, this.shadows);
      for (const o of glbBuildings.children) {
        const cell = this.houseCells.get(o.userData.cell as string);
        if (!cell) continue; // churches: one mesh, always shown
        o.visible = false;
        cell.models.push(o);
      }
      this.glbRefs = refs;
      this.houses.add(glbBuildings);
      if (this.ruins.ready) {
        const parts = new Map<THREE.BufferGeometry, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
        for (const ref of refs.flat()) if (!ref.mesh.userData.plinth) parts.set(ref.mesh.geometry, { geometry: ref.mesh.geometry, material: ref.mesh.material as THREE.Material });
        this.damage.prepare(parts.values());
      }
    } catch (err) {
      console.warn('Building glTF models unavailable, keeping procedural buildings:', err);
    }
  }
}

function disposeGroup(obj: THREE.Object3D): void {
  const mats = new Set<THREE.Material>();
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      if (m) mats.add(m);
    }
  });
  for (const m of mats) m.dispose();
}

function setBuildingShadows(obj: THREE.Object3D, shadows: boolean): void {
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = shadows;
      o.receiveShadow = shadows;
    }
  });
}

function forestQuality(q: RtsQuality): ForestQuality {
  return { treeFull: q.treeFull, treeLite: q.treeLite, treeDistance: q.treeDistance, shadows: q.shadows, fill: q.treeFill, farShadows: q.farShadows };
}

const UP = new THREE.Vector3(0, 1, 0);

/** One map cell of simple houses: plastered or brick walls, tiled or sheet roofs, one draw call. */
interface HouseCell {
  mesh: THREE.Mesh<THREE.BufferGeometry>;
  /** centre and reach of the houses in the cell (m) */
  x: number;
  z: number;
  r: number;
  /** vertex range [from, to) and ground height of each building in the cell */
  ranges: Map<number, { from: number; to: number; y: number }>;
  /** the full models of the same houses, once loaded */
  models: THREE.Object3D[];
}

/** Merged geometry of the simple houses of each map cell; `looks` gives the models they stand in for. */
function houseCells(map: GameMap, looks: readonly (BuildingLook | undefined)[] = []): Map<string, { geometry: THREE.BufferGeometry; ranges: HouseCell['ranges'] }> {
  const walls = [0xd8cfb8, 0xcbbf9c, 0xa8563f, 0xe2dccb, 0x9a8f7c];
  const roofs = [0x846450, 0x737f7c, 0x6b6355, 0x7a6a5a];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const build = new Map<string, { parts: THREE.BufferGeometry[]; verts: number; ranges: HouseCell['ranges'] }>();
  map.buildings.forEach((b, k) => {
    // churches have a single far-visible model of their own
    if (b.kind === 5) return;
    const y = map.heightAt(b.x, b.z);
    const h = hash2(k, 7, map.seed);
    const look = looks[k];
    const wall = look?.wall ?? new THREE.Color(b.kind === 1 ? 0x7c6650 : walls[Math.floor(h * walls.length)]!);
    const roof = look?.roof ?? new THREE.Color(b.kind === 2 ? 0x5a5a58 : roofs[Math.floor(hash2(k, 9, map.seed) * roofs.length)]!);
    const flat = look ? look.flat : b.kind === 2;
    const w = look?.w ?? b.w;
    const d = look?.d ?? b.d;
    const full = look?.h ?? b.h;
    const wallH = flat ? full : full * (look?.eave ?? 0.55);
    q.setFromAxisAngle(UP, look?.yaw ?? b.rot);
    m.compose(new THREE.Vector3(b.x, y, b.z), q, new THREE.Vector3(1, 1, 1));
    const key = buildingCell(b.x, b.z);
    let c = build.get(key);
    if (!c) build.set(key, (c = { parts: [], verts: 0, ranges: new Map() }));
    const from = c.verts;
    const add = (g: THREE.BufferGeometry, colour: THREE.Color): void => {
      paintGeometry(g, colour);
      g.applyMatrix4(m);
      c.parts.push(g);
      c.verts += g.getAttribute('position').count;
    };
    const body = new THREE.BoxGeometry(w, wallH + 2, d).translate(0, wallH / 2 - 1, 0).toNonIndexed();
    if (flat) {
      // the top face in the colour of the roof
      paintGeometry(body, wall);
      const col = body.getAttribute('color') as THREE.BufferAttribute;
      const nor = body.getAttribute('normal');
      for (let i = 0; i < col.count; i++) if (nor.getY(i) > 0.5) col.setXYZ(i, roof.r, roof.g, roof.b);
      body.applyMatrix4(m);
      c.parts.push(body);
      c.verts += body.getAttribute('position').count;
    } else {
      add(body, wall);
      add(gableRoof(w + 0.8, d + 0.8, full - wallH).translate(0, wallH, 0), roof);
    }
    c.ranges.set(k, { from, to: c.verts, y });
  });
  const out = new Map<string, { geometry: THREE.BufferGeometry; ranges: HouseCell['ranges'] }>();
  for (const [key, c] of build) {
    const geometry = mergeGeometries(c.parts)!;
    for (const p of c.parts) p.dispose();
    geometry.computeBoundingSphere();
    out.set(key, { geometry, ranges: c.ranges });
  }
  return out;
}

/** Simple houses, shown until the models load and in place of them in the distance. */
export function buildHouses(map: GameMap, shadows: boolean): { group: THREE.Group; cells: Map<string, HouseCell> } {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const group = new THREE.Group();
  const cells = new Map<string, HouseCell>();
  for (const [key, c] of houseCells(map)) {
    const mesh = new THREE.Mesh(c.geometry, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
    const s = c.geometry.boundingSphere!;
    cells.set(key, { mesh, x: s.center.x, z: s.center.z, r: s.radius, ranges: c.ranges, models: [] });
  }
  return { group, cells };
}

/** Scales an instance's height; 0 hides it. */
function flatten(ref: BuildingInstanceRef, k: number): void {
  const m = new THREE.Matrix4();
  if (k > 0) m.compose(new THREE.Vector3(ref.x, ref.y, ref.z), new THREE.Quaternion().setFromAxisAngle(UP, ref.yaw), new THREE.Vector3(ref.sx, ref.sy * k, ref.sz));
  else m.makeScale(0, 0, 0).setPosition(ref.x, ref.y, ref.z);
  ref.mesh.setMatrixAt(ref.index, m);
  ref.mesh.instanceMatrix.needsUpdate = true;
}

/**
 * Turns a building of its cell's simple mesh into a burnt-out shell: ragged, sooty walls and gables
 * around a black hollow where the roof fell in.
 */
function wreckHouse(c: HouseCell, bi: number): void {
  const r = c.ranges.get(bi);
  if (!r) return;
  const pos = c.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = c.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
  const nor = c.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  let top = 0;
  for (let i = r.from; i < r.to; i++) top = Math.max(top, pos.getY(i) - r.y);
  for (let i = r.from; i < r.to; i++) {
    const up = pos.getY(i) - r.y;
    const n = hash2(Math.round(pos.getX(i) * 4), Math.round(pos.getZ(i) * 4), 5);
    const roof = nor.getY(i) > 0.3;
    // the ridge drops into the house; every corner of the walls stands at its own height
    if (roof && up > top * 0.85 && up > 0) pos.setY(i, r.y + 0.3 + n * 0.5);
    else if (up > 0) pos.setY(i, r.y + up * (0.35 + 0.6 * n));
    if (roof) {
      const ash = 0.045 + 0.09 * n;
      col.setXYZ(i, ash * 1.15, ash, ash * 0.9);
    } else {
      const soot = up > 0 ? 0.28 : 0.6;
      col.setXYZ(i, col.getX(i) * soot + 0.02, col.getY(i) * soot + 0.018, col.getZ(i) * soot + 0.015);
    }
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
}

function buildBridges(map: GameMap): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x8d8a82, roughness: 0.8 });
  for (const b of map.bridges) {
    const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(9, 1.2, len), mat);
    deck.position.set((b.ax + b.bx) / 2, WATER_LEVEL_M + 2.0, (b.az + b.bz) / 2);
    deck.rotation.y = Math.atan2(b.bx - b.ax, b.bz - b.az);
    deck.castShadow = true;
    deck.receiveShadow = true;
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, len), mat);
      rail.position.set(side * 4.3, 1.1, 0);
      deck.add(rail);
    }
    for (let k = 1; k < Math.max(2, Math.round(len / 18)); k++) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 1.6), mat);
      pier.position.set(0, -3, -len / 2 + (k * len) / Math.max(2, Math.round(len / 18)));
      deck.add(pier);
    }
    group.add(deck);
  }
  return group;
}

/** Farmland beyond the battlefield's edge, so a zoomed-out view does not end in a cliff. */
function buildApron(map: GameMap): THREE.Mesh {
  let sum = 0;
  let n = 0;
  for (let k = -MAP_HALF_M; k <= MAP_HALF_M; k += 256) {
    for (const [x, z] of [[k, -MAP_HALF_M], [k, MAP_HALF_M], [-MAP_HALF_M, k], [MAP_HALF_M, k]] as const) {
      sum += map.heightAt(x, z);
      n++;
    }
  }
  // four slabs around the map, none over it
  const far = MAP_SIZE_M * 4;
  const parts = [
    new THREE.PlaneGeometry(far * 2, far - MAP_HALF_M).rotateX(-Math.PI / 2).translate(0, 0, -(far + MAP_HALF_M) / 2),
    new THREE.PlaneGeometry(far * 2, far - MAP_HALF_M).rotateX(-Math.PI / 2).translate(0, 0, (far + MAP_HALF_M) / 2),
    new THREE.PlaneGeometry(far - MAP_HALF_M, MAP_SIZE_M).rotateX(-Math.PI / 2).translate(-(far + MAP_HALF_M) / 2, 0, 0),
    new THREE.PlaneGeometry(far - MAP_HALF_M, MAP_SIZE_M).rotateX(-Math.PI / 2).translate((far + MAP_HALF_M) / 2, 0, 0),
  ];
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: 0x5f6a42, roughness: 1 }));
  mesh.position.y = sum / n - 3;
  return mesh;
}
