// Static scenery: woods, lone trees and orchards (forestView.ts), the houses of the villages merged into one mesh, bridges
// and the river surface.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../core/rng';
import { MAP_HALF_M, MAP_SIZE_M, type Side, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { WRECKED_HEIGHT_SCALE } from '../sim/garrison';
import type { Sim } from '../sim/sim';
import { type BridgeState, BridgeView, loadBridgeTemplate } from './bridgeView';
import { buildGlbBuildings, buildingCell, type BuildingInstanceRef, gableRoof, paintGeometry } from './buildingModels';
import { BushView } from './bushView';
import { ForestView, type ForestQuality } from './forestView';
import { glbDepot } from './glbModels';
import type { RtsQuality } from './scene';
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
  private bridgePlaceholder: THREE.Group | null;
  private bridgeView: BridgeView | null = null;
  private readonly bridgeStates = new Map<number, BridgeState>();
  private shadows: boolean;
  private glbRefs: BuildingInstanceRef[][] | null = null;
  private readonly wreckedApplied = new Set<number>();
  private readonly depotViews = new Map<string, { root: THREE.Group; intact: THREE.Object3D | null; destroyed: THREE.Object3D | null }>();

  constructor(private readonly map: GameMap, quality: RtsQuality, budget?: TextureBudget) {
    this.shadows = quality.shadows;
    this.forest = new ForestView(map, forestQuality(quality));
    this.bushes = new BushView(map, { ...quality.bushes, shadows: quality.shadows });
    this.houseDistance = quality.houseDistance;
    ({ group: this.houses, cells: this.houseCells } = buildHouses(map, this.shadows));
    this.bridgePlaceholder = buildBridges(map);
    this.group.add(this.forest.group, this.bushes.group, this.houses, this.bridgePlaceholder, buildWater(), buildApron(map));
    const effectiveBudget = budget ?? computeTextureBudget(quality.ground === 'full' ? 'high' : quality.ground === 'lite' ? 'low' : 'minimal');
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

  /** Darkens and lowers any newly wrecked buildings on the loaded building instances. */
  syncBuildings(sim: Sim): void {
    if (!this.glbRefs) return; // loading: applied once the models are in
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const dark = new THREE.Color().setRGB(0.36, 0.33, 0.3); // multiplies the albedo: dusty, scorched, not black
    for (let bi = 0; bi < sim.buildings.length; bi++) {
      if (!sim.buildings[bi]?.wrecked || this.wreckedApplied.has(bi)) continue;
      this.wreckedApplied.add(bi);
      const b = this.map.buildings[bi]!;
      const cell = this.houseCells.get(buildingCell(b.x, b.z));
      if (cell) wreckHouse(cell, bi, dark);
      for (const ref of this.glbRefs[bi] ?? []) {
        pos.set(ref.x, ref.y, ref.z);
        q.setFromAxisAngle(UP, ref.yaw);
        sc.set(ref.sx, ref.sy * WRECKED_HEIGHT_SCALE, ref.sz);
        m.compose(pos, q, sc);
        ref.mesh.setMatrixAt(ref.index, m);
        ref.mesh.setColorAt(ref.index, dark);
        ref.mesh.instanceMatrix.needsUpdate = true;
        if (ref.mesh.instanceColor) ref.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Creates and updates mission supply depot meshes, visibility (fog of war) and intact/destroyed state. */
  syncDepots(sim: Sim, playerSide: Side): void {
    for (const d of sim.depots) {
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
      const glbBuildings = await buildGlbBuildings(map, this.shadows, budget, refs);
      setBuildingShadows(glbBuildings, this.shadows);
      for (const o of glbBuildings.children) {
        const cell = this.houseCells.get(o.userData.cell as string);
        if (!cell) continue; // churches: one mesh, always shown
        o.visible = false;
        cell.models.push(o);
      }
      this.glbRefs = refs;
      this.houses.add(glbBuildings);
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
  return { treeFull: q.treeFull, treeLite: q.treeLite, treeDistance: q.treeDistance, shadows: q.shadows };
}

const UP = new THREE.Vector3(0, 1, 0);

/** One map cell of simple houses: plastered or brick walls, tiled or sheet roofs, one draw call. */
interface HouseCell {
  mesh: THREE.Mesh;
  /** centre and reach of the houses in the cell (m) */
  x: number;
  z: number;
  r: number;
  /** vertex range [from, to) and ground height of each building in the cell */
  ranges: Map<number, { from: number; to: number; y: number }>;
  /** the full models of the same houses, once loaded */
  models: THREE.Object3D[];
}

/** Simple houses, shown until the models load and in place of them in the distance. */
export function buildHouses(map: GameMap, shadows: boolean): { group: THREE.Group; cells: Map<string, HouseCell> } {
  const walls = [0xd8cfb8, 0xcbbf9c, 0xa8563f, 0xe2dccb, 0x9a8f7c];
  const roofs = [0x8e3b2a, 0x6f3a2c, 0x4a4a4a, 0x7a6a5a];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const build = new Map<string, { parts: THREE.BufferGeometry[]; verts: number; ranges: HouseCell['ranges'] }>();
  map.buildings.forEach((b, k) => {
    // churches have a single far-visible model of their own
    if (b.kind === 5) return;
    const y = map.heightAt(b.x, b.z);
    const h = hash2(k, 7, map.seed);
    const wall = new THREE.Color(b.kind === 1 ? 0x7c6650 : walls[Math.floor(h * walls.length)]!);
    const roof = new THREE.Color(b.kind === 2 ? 0x5a5a58 : roofs[Math.floor(hash2(k, 9, map.seed) * roofs.length)]!);
    const wallH = b.kind === 2 ? b.h : b.h * 0.55;
    const body = new THREE.BoxGeometry(b.w, wallH + 2, b.d).translate(0, wallH / 2 - 1, 0).toNonIndexed();
    paintGeometry(body, wall);
    q.setFromAxisAngle(UP, b.rot);
    m.compose(new THREE.Vector3(b.x, y, b.z), q, new THREE.Vector3(1, 1, 1));
    body.applyMatrix4(m);
    const key = buildingCell(b.x, b.z);
    let c = build.get(key);
    if (!c) build.set(key, (c = { parts: [], verts: 0, ranges: new Map() }));
    const from = c.verts;
    c.parts.push(body);
    c.verts += body.getAttribute('position').count;
    if (b.kind !== 2) {
      const roofGeo = gableRoof(b.w + 0.8, b.d + 0.8, b.h - wallH).translate(0, wallH, 0);
      paintGeometry(roofGeo, roof);
      roofGeo.applyMatrix4(m);
      c.parts.push(roofGeo);
      c.verts += roofGeo.getAttribute('position').count;
    }
    c.ranges.set(k, { from, to: c.verts, y });
  });
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const group = new THREE.Group();
  const cells = new Map<string, HouseCell>();
  for (const [key, c] of build) {
    const geo = mergeGeometries(c.parts)!;
    for (const p of c.parts) p.dispose();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
    const s = geo.boundingSphere!;
    cells.set(key, { mesh, x: s.center.x, z: s.center.z, r: s.radius, ranges: c.ranges, models: [] });
  }
  return { group, cells };
}

/** Squashes and darkens a wrecked building in its cell's simple mesh, like its full model. */
function wreckHouse(c: HouseCell, bi: number, dark: THREE.Color): void {
  const r = c.ranges.get(bi);
  if (!r) return;
  const pos = c.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = c.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let i = r.from; i < r.to; i++) {
    pos.setY(i, r.y + (pos.getY(i) - r.y) * WRECKED_HEIGHT_SCALE);
    col.setXYZ(i, col.getX(i) * dark.r, col.getY(i) * dark.g, col.getZ(i) * dark.b);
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
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: 0x6f7a48, roughness: 1 }));
  mesh.position.y = sum / n - 3;
  return mesh;
}

function buildWater(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x24404a, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.86 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = WATER_LEVEL_M;
  mesh.receiveShadow = true;
  return mesh;
}
