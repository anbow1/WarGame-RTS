// Bases on the map (sim/base.ts), put together from downloaded models (authors in
// public/models/rts/CREDITS.md): tents, watchtowers, sandbag bunkers, earth-filled walls. What is not
// yet built stands as a white shape and turns real piece by piece; what was brought down lies burnt.
// Also the land open for building and the shape under the cursor. Visual only.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hash2 } from '../../core/rng';
import { BASE, type Side } from '../config';
import type { GameMap } from '../map/gameMap';
import { type BaseKind, type BuildKind, baseOf, buildProgress, canPlace, hqOf, isBaseKind } from '../sim/base';
import type { DepotState } from '../sim/depots';
import type { Sim } from '../sim/sim';
import type { Decals } from './decals';
import { breastwork } from './fieldWorksView';
import { normaliseMaterials } from './glbModels';
import type { PropField } from './propField';
import type { QualityPreset } from './textureBudget';

const FILES = {
  tent: 'base/tent.glb', barrack: 'base/barrack.glb', tarp: 'base/tarp.glb', tower: 'base/tower.glb', pillbox: 'base/pillbox.glb',
  nest: 'base/nest.glb', hesco: 'base/hesco.glb', crates: 'depot_ammo.glb', bags: 'field/sandbag.glb',
} as const;
export type PartModel = keyof typeof FILES;

/** One model of a building: place (m, +z towards the enemy), turn, size, the stages it stands in. */
export interface Part {
  model: PartModel;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  from: number;
  to: number;
}

const part = (model: PartModel, x: number, z: number, yaw = 0, scale = 1, from = 1, to = 3): Part => ({ model, x, z, yaw, scale, from, to });

/** Earth-filled boxes along a line; every box touches the next. */
function wall(ax: number, az: number, bx: number, bz: number, from: number): Part[] {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.round(len / 1.5));
  const yaw = Math.atan2(bx - ax, bz - az);
  return Array.from({ length: n }, (_, i) => part('hesco', ax + ((bx - ax) * (i + 0.5)) / n, az + ((bz - az) * (i + 0.5)) / n, yaw, 1, from));
}

export const LAYOUT: Record<BaseKind | 'nest', Part[]> = {
  hq: [
    part('pillbox', 3.5, -2.5, 0, 1.25, 3),
    part('tent', 3, -2.5, Math.PI / 2, 0.8, 1, 2),
    part('crates', -8.5, -5, 0.3, 0.55),
    part('bags', -7, 9.5, -0.35),
    part('bags', 0.5, 10.5, 0.05),
    part('bags', 8.5, 8.5, 0.5),
    part('tower', -10.2, 4.5, Math.PI, 1, 2),
    part('tarp', -3.5, 5.2, 0.2, 1, 2),
    ...wall(-12.5, -11, 12.5, -11, 2),
    ...wall(12.5, -11, 12.5, 3.5, 2),
    ...wall(-12.5, -11, -12.5, -1, 2),
    part('tower', 9.8, 5.2, Math.PI, 1, 3),
    ...wall(12.5, 3.5, 12.5, 12, 3),
    ...wall(-12.5, -1, -12.5, 12, 3),
    ...wall(-12.5, 12.4, -3, 12.4, 3),
    ...wall(3, 12.4, 12.5, 12.4, 3),
  ],
  supply: [part('crates', 0, -1, 0, 0.95), part('tarp', 0.5, -5.2, Math.PI / 2, 0.9), part('bags', -4, 6, -0.3), part('bags', 4, 6, 0.3)],
  barracks: [part('barrack', -4.3, 0, 0, 0.95), part('barrack', 4.3, 0, 0, 0.95), part('bags', 0, 9, 0), part('crates', 0, -9, 0, 0.35)],
  outpost: [part('nest', 0.8, 0.5, 0), part('tower', -4.6, -2, Math.PI, 0.9), part('bags', -4.5, 5.6, -0.6), part('bags', 1, 6.6, 0), part('bags', 6, 4.2, 0.8)],
  nest: [part('bags', -5.5, 6, -0.7), part('bags', 0, 8.5, 0), part('bags', 5.5, 6, 0.7), part('bags', 0, -8.5, Math.PI)],
};

/** Soft things that burn down to a heap; bags and earth only turn black. */
const BURNS: ReadonlySet<PartModel> = new Set(['tent', 'barrack', 'tarp', 'tower', 'crates']);

type State = 'real' | 'ghost' | 'burnt' | 'hidden';

/** What each part of a building looks like now. */
export function partStates(parts: readonly Part[], d: { destroyed: boolean; level?: number; upgradeAt?: number }, progress: number): State[] {
  const level = d.level ?? 1;
  const raising = !d.destroyed && (d.upgradeAt ?? 0) > 0;
  const fresh = parts.map((p) => (raising ? p.from === level + 1 : p.from <= level && p.to >= level));
  const total = fresh.filter(Boolean).length;
  let k = 0;
  const begun = Math.floor(progress * total + 1e-6) > 0;
  return parts.map((p, i) => {
    const stands = p.from <= level && p.to >= level;
    if (d.destroyed) return stands ? 'burnt' : 'hidden';
    // what the next stage replaces goes as soon as its first piece is up
    if (!fresh[i]) return stands && !(raising && begun && p.to === level) ? 'real' : 'hidden';
    k++;
    return k <= Math.floor(progress * total + 1e-6) ? 'real' : 'ghost';
  });
}

interface Piece {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  burnt: THREE.Material;
}

interface View {
  root: THREE.Group;
  /** where each part stands, whole and burnt down */
  whole: THREE.Matrix4[];
  fallen: THREE.Matrix4[];
  key: string;
}

const CELL = 9;

export class BaseView {
  readonly group = new THREE.Group();
  private readonly models = new Map<PartModel, Piece[]>();
  private readonly views = new Map<string, View>();
  private readonly ghost = new THREE.MeshLambertMaterial({ color: 0xe9f1ee, transparent: true, opacity: 0.82 });
  private readonly bad = new THREE.MeshLambertMaterial({ color: 0xff6a55, transparent: true, opacity: 0.6 });
  private readonly range: number;
  private readonly dug = new Set<string>();
  private land: THREE.Group | null = null;
  private landKey = '';
  private cursor: { kind: BuildKind; root: THREE.Group } | null = null;

  constructor(
    private readonly map: GameMap,
    preset: QualityPreset,
    private readonly shadows: boolean,
    private readonly decals: Decals,
    /** fences, bales and cars a building site clears away */
    private readonly props: readonly PropField[],
  ) {
    this.range = preset === 'ultra' ? 4200 : preset === 'high' ? 2800 : preset === 'low' ? 1900 : 1300;
  }

  async load(hasEnv: boolean, simple: boolean): Promise<void> {
    const loader = new GLTFLoader();
    await Promise.all(
      (Object.keys(FILES) as PartModel[]).map(async (key) => {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/rts/${FILES[key]}`);
        normaliseMaterials(gltf.scene, { hasEnv });
        gltf.scene.updateMatrixWorld(true);
        const from = key === 'crates' ? (gltf.scene.getObjectByName('intact') ?? gltf.scene) : gltf.scene;
        const out: Piece[] = [];
        from.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          let geometry = m.geometry.clone().applyMatrix4(m.matrixWorld);
          const material = m.material as THREE.MeshStandardMaterial;
          if (key === 'bags') {
            geometry = breastwork(geometry, simple ? 3 : 4);
            material.vertexColors = true;
          }
          const burnt = material.clone();
          burnt.color?.multiplyScalar(0.13);
          out.push({ geometry, material, burnt });
        });
        this.models.set(key, out);
      }),
    );
  }

  /** `building`: what the player is about to place, where the cursor points, and whether it can stand there. */
  update(sim: Sim, side: Side, cam: THREE.Vector3, building: { kind: BuildKind; x: number; z: number; heading: number; ok: boolean } | null, kind: BuildKind | null): void {
    if (this.models.size < Object.keys(FILES).length) return;
    const alive = new Set<string>();
    for (const d of sim.depots) {
      if (!isBaseKind(d.kind)) continue;
      alive.add(d.id);
      this.show(d.id, d.kind, d, d.knownTo[side], this.progressOf(sim, d), cam);
    }
    for (const n of sim.nests) {
      if (n.workId >= 0) continue; // from here on fieldWorksView shows it
      const id = `n${n.id}`;
      alive.add(id);
      const p = Math.min(1, (sim.time - n.startedAt) / Math.max(1, n.readyAt - n.startedAt));
      this.show(id, 'nest', { x: n.x, z: n.z, rotation: n.heading, destroyed: false }, n.side === side, p, cam);
    }
    for (const [id, v] of this.views) {
      if (alive.has(id)) continue;
      this.group.remove(v.root);
      this.empty(v);
      this.views.delete(id);
    }
    this.showLand(sim, side, kind);
    this.showCursor(building);
  }

  private progressOf(sim: Sim, d: DepotState): number {
    if (d.upgradeAt) return Math.max(0, 1 - (d.upgradeAt - sim.time) / Math.max(1, d.upgradeAt - (d.startedAt ?? 0)));
    return buildProgress(sim, d);
  }

  private show(id: string, kind: BaseKind | 'nest', d: { x: number; z: number; rotation: number; destroyed: boolean; level?: number; upgradeAt?: number }, known: boolean, progress: number, cam: THREE.Vector3): void {
    let v = this.views.get(id);
    if (!v) {
      if (!known) return;
      v = this.make(kind, d.x, d.z, d.rotation, hash2(d.x | 0, d.z | 0, 3));
      this.views.set(id, v);
      this.group.add(v.root);
      this.clear(id, kind, d.x, d.z);
    }
    const y = this.map.heightAt(d.x, d.z);
    v.root.visible = known && Math.hypot(cam.x - d.x, cam.y - y, cam.z - d.z) < this.range;
    if (!v.root.visible) return;
    const states = partStates(LAYOUT[kind], d, progress);
    const key = states.join();
    if (key === v.key) return;
    v.key = key;
    this.fill(v, LAYOUT[kind], states);
  }

  /** One instanced mesh per model and state: a wall of forty boxes is one draw. */
  private fill(v: View, parts: readonly Part[], states: readonly State[]): void {
    this.empty(v);
    const sets = new Map<string, { model: PartModel; state: State; at: THREE.Matrix4[] }>();
    parts.forEach((p, i) => {
      const state = states[i]!;
      if (state === 'hidden') return;
      const k = `${p.model}|${state}`;
      let set = sets.get(k);
      if (!set) sets.set(k, (set = { model: p.model, state, at: [] }));
      set.at.push(state === 'burnt' ? v.fallen[i]! : v.whole[i]!);
    });
    for (const { model, state, at } of sets.values()) {
      for (const piece of this.models.get(model)!) {
        const inst = new THREE.InstancedMesh(piece.geometry, state === 'real' ? piece.material : state === 'ghost' ? this.ghost : piece.burnt, at.length);
        at.forEach((m, i) => inst.setMatrixAt(i, m));
        inst.computeBoundingSphere();
        inst.castShadow = this.shadows && state !== 'ghost';
        inst.receiveShadow = this.shadows;
        v.root.add(inst);
      }
    }
  }

  private empty(v: View): void {
    for (const c of [...v.root.children]) {
      v.root.remove(c);
      (c as THREE.InstancedMesh).dispose();
    }
  }

  /** Bare, trodden ground, and no fence or bale left standing in the middle. */
  private clear(id: string, kind: BaseKind | 'nest', x: number, z: number): void {
    if (this.dug.has(id)) return;
    this.dug.add(id);
    const r = kind === 'nest' ? 9 : BASE.buildings[kind].radius;
    this.decals.clearGrass(x, z, r * 0.92);
    for (const f of this.props) for (const i of f.near(x, z, r + 1)) f.wreck(i);
  }

  private make(kind: BaseKind | 'nest', x: number, z: number, heading: number, seed: number): View {
    const root = new THREE.Group();
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const up = new THREE.Vector3(0, 1, 0);
    const n = { x: 0, y: 1, z: 0 };
    const whole: THREE.Matrix4[] = [];
    const fallen: THREE.Matrix4[] = [];
    LAYOUT[kind].forEach((p, i) => {
      const px = x + p.x * cos + p.z * sin;
      const pz = z - p.x * sin + p.z * cos;
      this.map.normalAt(px, pz, n);
      const upright = p.model === 'tower' || p.model === 'pillbox' || p.model === 'nest';
      const turn = new THREE.Quaternion();
      if (!upright) turn.setFromUnitVectors(up, new THREE.Vector3(n.x, n.y, n.z));
      turn.multiply(new THREE.Quaternion().setFromAxisAngle(up, heading + p.yaw));
      // upright things stand on their lowest corner
      let y = this.map.heightAt(px, pz);
      if (upright) for (const [dx, dz] of [[2, 2], [-2, 2], [2, -2], [-2, -2]] as const) y = Math.min(y, this.map.heightAt(px + dx, pz + dz));
      const at = new THREE.Vector3(px, y - 0.04, pz);
      whole.push(new THREE.Matrix4().compose(at, turn, new THREE.Vector3(p.scale, p.scale, p.scale)));
      if (!BURNS.has(p.model)) fallen.push(whole[i]!);
      else {
        const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (hash2(i, seed * 97, 5) - 0.5) * 0.3);
        fallen.push(new THREE.Matrix4().compose(at, turn.clone().multiply(lean), new THREE.Vector3(p.scale * 1.05, p.scale * (p.model === 'tower' ? 0.3 : 0.22), p.scale * 1.05)));
      }
    });
    return { root, whole, fallen, key: '' };
  }

  /** The white shape under the cursor; red where it cannot stand. */
  private showCursor(b: { kind: BuildKind; x: number; z: number; heading: number; ok: boolean } | null): void {
    if (this.cursor && (!b || b.kind !== this.cursor.kind)) {
      this.group.remove(this.cursor.root);
      this.cursor = null;
    }
    if (!b) return;
    if (!this.cursor) {
      const root = new THREE.Group();
      const parts = LAYOUT[b.kind].filter((p) => p.from === 1);
      for (const p of parts) {
        const g = new THREE.Group();
        g.position.set(p.x, 0, p.z);
        g.rotation.y = p.yaw;
        g.scale.setScalar(p.scale);
        for (const piece of this.models.get(p.model)!) g.add(new THREE.Mesh(piece.geometry, this.ghost));
        root.add(g);
      }
      this.cursor = { kind: b.kind, root };
      this.group.add(root);
    }
    const root = this.cursor.root;
    root.position.set(b.x, Math.max(0, this.map.heightAt(b.x, b.z)) + 0.1, b.z);
    root.rotation.y = b.heading;
    const mat = b.ok ? this.ghost : this.bad;
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mat;
    });
  }

  /** The land where `kind` can stand, as a light sheet over the ground with a bright edge. */
  private showLand(sim: Sim, side: Side, kind: BuildKind | null): void {
    const key = kind === null ? '' : `${kind}|${sim.depots.map((d) => `${d.id}${d.destroyed ? 'x' : ''}${d.level ?? ''}${sim.time >= (d.readyAt ?? 0) ? 'r' : ''}`).join()}|${sim.objectives.map((o) => `${o.owner}${o.contested ? 'c' : ''}`).join()}|${sim.nests.length}|${sim.works.length}`;
    if (key === this.landKey) return;
    this.landKey = key;
    if (this.land) {
      this.group.remove(this.land);
      this.land.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      this.land = null;
    }
    if (kind === null) return;
    this.land = this.sheet(landCells(sim, side, kind));
    if (this.land) this.group.add(this.land);
  }

  private sheet(cells: Set<string>): THREE.Group | null {
    if (cells.size === 0) return null;
    const fill: number[] = [];
    const edge: number[] = [];
    const at = (x: number, z: number, lift: number): [number, number, number] => [x, Math.max(0, this.map.heightAt(x, z)) + lift, z];
    const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...c, ...b, ...a, ...d, ...c);
    for (const k of cells) {
      const [i, j] = k.split(',').map(Number) as [number, number];
      const x0 = i * CELL;
      const z0 = j * CELL;
      const x1 = x0 + CELL;
      const z1 = z0 + CELL;
      quad(fill, at(x0, z0, 0.35), at(x1, z0, 0.35), at(x1, z1, 0.35), at(x0, z1, 0.35));
      const w = 0.9;
      const has = (di: number, dj: number) => cells.has(`${i + di},${j + dj}`);
      if (!has(-1, 0)) quad(edge, at(x0, z0, 0.5), at(x0 + w, z0, 0.5), at(x0 + w, z1, 0.5), at(x0, z1, 0.5));
      if (!has(1, 0)) quad(edge, at(x1 - w, z0, 0.5), at(x1, z0, 0.5), at(x1, z1, 0.5), at(x1 - w, z1, 0.5));
      if (!has(0, -1)) quad(edge, at(x0, z0, 0.5), at(x1, z0, 0.5), at(x1, z0 + w, 0.5), at(x0, z0 + w, 0.5));
      if (!has(0, 1)) quad(edge, at(x0, z1 - w, 0.5), at(x1, z1 - w, 0.5), at(x1, z1, 0.5), at(x0, z1, 0.5));
    }
    const mesh = (p: number[], opacity: number, order: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x9dffd8, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.renderOrder = order;
      return m;
    };
    const out = new THREE.Group();
    out.add(mesh(fill, 0.2, 5), mesh(edge, 0.85, 6));
    return out;
  }
}

/** Grid cells (`i,j` of CELL metres) whose middle can take `kind`. */
export function landCells(sim: Sim, side: Side, kind: BuildKind): Set<string> {
  const out = new Set<string>();
  const discs: { x: number; z: number; r: number }[] = [];
  if (kind === 'outpost') for (const o of sim.objectives) discs.push({ x: o.site.x, z: o.site.z, r: o.owner === side ? BASE.outpostLand : 0 });
  else {
    const hq = hqOf(sim, side);
    if (hq && !hq.destroyed) discs.push({ x: hq.x, z: hq.z, r: BASE.stages[hq.level ?? 1]!.land });
    for (const d of baseOf(sim, side, 'outpost')) discs.push({ x: d.x, z: d.z, r: BASE.outpostBuildLand });
  }
  for (const d of discs) {
    for (let i = Math.floor((d.x - d.r) / CELL); i * CELL < d.x + d.r; i++) {
      for (let j = Math.floor((d.z - d.r) / CELL); j * CELL < d.z + d.r; j++) {
        const x = (i + 0.5) * CELL;
        const z = (j + 0.5) * CELL;
        const k = `${i},${j}`;
        if (Math.hypot(x - d.x, z - d.z) < d.r && !out.has(k) && canPlace(sim, side, kind, x, z)) out.add(k);
      }
    }
  }
  return out;
}
