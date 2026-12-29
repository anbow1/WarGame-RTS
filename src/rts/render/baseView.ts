// Bases on the map (sim/base.ts), put together from downloaded models (authors in
// public/models/rts/CREDITS.md): tents, watchtowers, sandbag bunkers, earth-filled walls. What is not
// yet built stands as a white shape and turns real piece by piece; what was brought down lies burnt.
// Also the land open for building and the shape under the cursor. Visual only.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hash2 } from '../../core/rng';
import { BASE, type Side } from '../config';
import { BURNS, CELL, FILES, landCells, LAYOUT, type Part, type PartModel, partStates, progressOf, type State } from '../map/baseLayout';
import type { GameMap } from '../map/gameMap';
import { type BaseKind, type BuildKind, isBaseKind } from '../sim/base';
import type { Sim } from '../sim/sim';
import type { Decals } from './decals';
import { breastwork } from './fieldWorksView';
import { normaliseMaterials } from './glbModels';
import type { PropField } from './propField';
import type { QualityPreset } from './textureBudget';

export { LAYOUT, partStates };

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
      this.show(d.id, d.kind, d, d.knownTo[side], progressOf(sim, d), cam);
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
