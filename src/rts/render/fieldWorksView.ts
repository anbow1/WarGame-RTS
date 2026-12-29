// What the engineers leave on the ground: mines the player knows about and sandbag positions, from
// downloaded models (authors in public/models/rts/CREDITS.md). One instanced mesh for all mines and
// one for all breastworks; both are refilled only when a field, a position or the camera's
// surroundings change. Visual only.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FIELD, type Side } from '../config';
import { bagWall, mineSpots, NESTS, nestSpots, seesWork, type Spot } from '../map/fieldSpots';
import type { GameMap } from '../map/gameMap';
import type { Sim } from '../sim/sim';
import type { Decals } from './decals';
import { normaliseMaterials } from './glbModels';
import { isRich, type QualityPreset } from './textureBudget';

export { mineSpots, NESTS, nestSpots, type Spot };

/** A real mine is 33 cm across; drawn a little larger so that it can be seen at all. */
const MINE_SCALE = 1.7;
const MAX_NESTS = NESTS * 24;
const REFILL_S = 0.4;

/** A curved wall of bags about 4.5 m long, its outside towards +z. */
export function breastwork(bag: THREE.BufferGeometry, rows: number): THREE.BufferGeometry {
  const pos = bag.getAttribute('position');
  const nor = bag.getAttribute('normal');
  const uv = bag.getAttribute('uv');
  const idx = bag.getIndex();
  const src = idx ? Array.from(idx.array as ArrayLike<number>) : Array.from({ length: pos.count }, (_, i) => i);
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  const C: number[] = [];
  const I: number[] = [];
  const m = new THREE.Matrix4();
  const n3 = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (const [x, y, z, yaw, shade] of bagWall(rows)) {
    m.makeRotationY(yaw).setPosition(x, y, z);
    n3.getNormalMatrix(m);
    const base = P.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      P.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, i).applyMatrix3(n3).normalize();
      N.push(v.x, v.y, v.z);
      U.push(uv.getX(i), uv.getY(i));
      C.push(shade, shade, shade);
    }
    for (const i of src) I.push(base + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

export class FieldWorksView {
  readonly group = new THREE.Group();
  private mines: THREE.InstancedMesh | null = null;
  private nests: THREE.InstancedMesh | null = null;
  private wait = 0;
  private key = '';
  private readonly known = new Set<number>();
  /** fields and positions whose ground has been dug up already */
  private readonly dug = new Set<number>();
  private readonly maxMines: number;
  private readonly mineRange: number;
  private readonly workRange: number;

  constructor(
    private readonly map: GameMap,
    private readonly preset: QualityPreset,
    private readonly shadows: boolean,
    private readonly decals: Decals,
  ) {
    this.maxMines = FIELD.mines * (isRich(preset) ? 24 : preset === 'low' ? 14 : 8);
    this.mineRange = preset === 'ultra' ? 700 : preset === 'high' ? 420 : preset === 'low' ? 300 : 220;
    this.workRange = preset === 'ultra' ? 2600 : preset === 'high' ? 1500 : preset === 'low' ? 1000 : 700;
  }

  async load(hasEnv: boolean): Promise<void> {
    const loader = new GLTFLoader();
    const base = `${import.meta.env.BASE_URL}models/rts/field/`;
    const read = async (file: string) => {
      const gltf = await loader.loadAsync(base + file);
      normaliseMaterials(gltf.scene, { hasEnv });
      gltf.scene.updateMatrixWorld(true);
      let mesh: THREE.Mesh | null = null;
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) mesh ??= o as THREE.Mesh;
      });
      const m = mesh as THREE.Mesh | null;
      if (!m) throw new Error(file);
      return { geometry: m.geometry.clone().applyMatrix4(m.matrixWorld), material: m.material as THREE.MeshStandardMaterial };
    };
    const [mine, bag] = await Promise.all([read('mine.glb'), read('sandbag.glb')]);
    this.mines = new THREE.InstancedMesh(mine.geometry, mine.material, this.maxMines);
    bag.material.vertexColors = true;
    this.nests = new THREE.InstancedMesh(breastwork(bag.geometry, this.preset === 'minimal' ? 3 : 4), bag.material, MAX_NESTS);
    for (const inst of [this.mines, this.nests]) {
      inst.count = 0;
      inst.visible = false;
      inst.receiveShadow = this.shadows;
      this.group.add(inst);
    }
    this.nests.castShadow = this.shadows;
    this.key = '';
  }

  update(sim: Sim, side: Side, cam: THREE.Vector3, dt: number): void {
    if (!this.mines || !this.nests) return;
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = REFILL_S;
    const near = (o: { x: number; z: number }, r: number) => Math.hypot(cam.x - o.x, cam.y - this.map.heightAt(o.x, o.z), cam.z - o.z) < r;
    const fields = sim.mineFields.filter((f) => f.mines > 0 && f.knownTo[side] && near(f, this.mineRange));
    const works = sim.works.filter((w) => near(w, this.workRange) && (w.side === side || seesWork(sim, side, w, this.known)));
    const key = `${fields.map((f) => `${f.id}:${f.mines}`).join()}|${works.map((w) => w.id).join()}`;
    if (key === this.key) return;
    this.key = key;
    for (const f of fields) this.dig(f.id, mineSpots(f), 1.3, 0.75);
    for (const w of works) this.dig(w.id, nestSpots(w), 4.2, 2.3);
    this.fill(this.mines, fields.flatMap(mineSpots), MINE_SCALE, -0.02);
    this.fill(this.nests, works.flatMap(nestSpots), 1, 0);
  }

  /** Turned soil instead of grass where the engineers have dug. */
  private dig(id: number, spots: Spot[], width: number, bare: number): void {
    if (this.dug.has(id)) return;
    this.dug.add(id);
    for (const p of spots) {
      this.decals.clearGrass(p.x, p.z, bare);
      for (const back of width > 2 ? [-0.6, 0.6, 1.8] : [0]) {
        this.decals.addTrack(p.x - Math.sin(p.yaw) * back, p.z - Math.cos(p.yaw) * back, p.yaw, width);
      }
    }
  }

  private fill(inst: THREE.InstancedMesh, spots: Spot[], scale: number, lift: number): void {
    const n = { x: 0, y: 1, z: 0 };
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    const s = new THREE.Vector3(scale, scale, scale);
    const count = Math.min(spots.length, inst.instanceMatrix.count);
    for (let i = 0; i < count; i++) {
      const p = spots[i]!;
      this.map.normalAt(p.x, p.z, n);
      q.setFromUnitVectors(up, new THREE.Vector3(n.x, n.y, n.z)).multiply(new THREE.Quaternion().setFromAxisAngle(up, p.yaw));
      m.compose(new THREE.Vector3(p.x, Math.max(0, this.map.heightAt(p.x, p.z)) + lift, p.z), q, s);
      inst.setMatrixAt(i, m);
    }
    inst.count = count;
    inst.visible = count > 0;
    inst.instanceMatrix.needsUpdate = true;
    if (count > 0) inst.computeBoundingSphere();
  }
}
