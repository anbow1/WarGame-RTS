// What stands along the roads (map/roadsidePlacement.ts) and the wires between the poles. The things
// are downloaded models (authors in public/models/rts/CREDITS.md), only the wires are drawn here: bands
// turned to the eye, far away never thinner than a point of the picture, only paler. A pole that falls
// tears its wires, which then hang from the next one.

import * as THREE from 'three';
import type { GameMap } from '../map/gameMap';
import { placeRoadside, ROADSIDE_MODELS, type Roadside, type RoadsideModel } from '../map/roadsidePlacement';
import { PropField, type PropModel } from './propField';
import type { QualityPreset } from './textureBudget';

/** how near (m) a vehicle has to come to push it over (0: it stands), and from how far (m) it is seen on ultra */
const LOOKS: Record<RoadsideModel, { crush: number; far: number; blob?: [number, number] }> = {
  pole: { crush: 1.7, far: 1800 },
  pole_end: { crush: 1.7, far: 1800 },
  pylon: { crush: 0, far: 4400 },
  lamp: { crush: 1.6, far: 1100 },
  stop: { crush: 3, far: 900, blob: [1.6, 3.4] },
  logs: { crush: 3.2, far: 800, blob: [3.6, 2] },
  rail: { crush: 2, far: 700 },
  well: { crush: 2.4, far: 700, blob: [1.5, 1.5] },
  cross: { crush: 1.7, far: 700 },
  cabinet: { crush: 1.8, far: 450 },
  sign_city: { crush: 1.6, far: 450 },
  sign_main: { crush: 1.6, far: 450 },
  sign_yield: { crush: 1.6, far: 450 },
  sign_stop: { crush: 1.6, far: 450 },
  sign_turn: { crush: 1.6, far: 450 },
  sign_tons: { crush: 1.6, far: 450 },
};

/** where the wires hang on a model (m) */
const HOOKS: Partial<Record<RoadsideModel, readonly (readonly [number, number, number])[]>> = {
  pole: [[-1.05, 9.2, 0], [-0.65, 9.2, 0], [0.65, 9.2, 0], [1.05, 9.2, 0], [-1.05, 8.2, 0], [1.05, 8.2, 0]],
  pole_end: [[-0.35, 8.45, 1.35], [-0.15, 8.75, 1.35], [0.15, 8.75, 1.35], [0.35, 8.45, 1.35], [-0.35, 7.9, 1.35], [0.35, 7.9, 1.35]],
  pylon: [[-8.2, 28.1, 0], [8.2, 28.1, 0], [-8.2, 33.6, 0], [8.2, 33.6, 0], [-8.2, 39.7, 0], [8.2, 39.7, 0], [-8.2, 46.5, 0], [8.2, 46.5, 0]],
};

/** the weakest preset leaves out the small things */
const SMALL = new Set<RoadsideModel>(['logs', 'rail', 'well', 'cross', 'cabinet', 'sign_city', 'sign_main', 'sign_yield', 'sign_stop', 'sign_turn', 'sign_tons']);

/** Share of the full draw distance, per preset. */
export function roadsideReach(preset: QualityPreset): number {
  return preset === 'ultra' ? 1 : preset === 'high' ? 0.65 : preset === 'low' ? 0.45 : 0.3;
}

const CELL_M = 700;

interface WireCell {
  mesh: THREE.Mesh;
  spans: number[];
  high: boolean;
}

export class RoadsideProps extends PropField {
  readonly wires = new THREE.Group();
  private readonly cells2: WireCell[] = [];
  private readonly spansOf = new Map<number, number[]>();
  private readonly cellOf: WireCell[] = [];
  private readonly stale = new Set<WireCell>();
  private readonly spans: Roadside['spans'];
  private readonly reach2: number;

  constructor(map: GameMap, preset: QualityPreset, shadows: boolean) {
    const k = roadsideReach(preset);
    const side = placeRoadside(map);
    // the wires know their poles by number: with the small things left out the numbers move
    const kept: number[] = [];
    const now = new Map<number, number>();
    side.things.forEach((t, i) => {
      if (preset === 'minimal' && SMALL.has(ROADSIDE_MODELS[t.model]!)) return;
      now.set(i, kept.length);
      kept.push(i);
    });
    const models: PropModel[] = ROADSIDE_MODELS.map((m) => ({
      url: `road/${m}.glb`, crushRadius: LOOKS[m].crush, blob: LOOKS[m].blob, wreck: 'flat', distance: LOOKS[m].far * k,
      // they have their foot in the ground already; the lamp stands under its arm
      own: true, shift: m === 'lamp' ? -0.9 : 0, upright: m !== 'logs' && m !== 'rail',
    }));
    super(map, kept.map((i) => side.things[i]!), models, shadows);
    this.reach2 = k;
    this.spans = side.spans.map((s) => ({ a: now.get(s.a)!, b: now.get(s.b)!, high: s.high }));
    this.hang();
  }

  private name(i: number): RoadsideModel {
    return ROADSIDE_MODELS[this.items[i]!.model]!;
  }

  private hang(): void {
    const mat = wireMaterial();
    const cells = new Map<string, WireCell>();
    this.spans.forEach((s, i) => {
      const a = this.items[s.a]!;
      const b = this.items[s.b]!;
      const key = `${Math.floor((a.x + b.x) / 2 / CELL_M)},${Math.floor((a.z + b.z) / 2 / CELL_M)},${s.high}`;
      let c = cells.get(key);
      if (!c) {
        c = { mesh: new THREE.Mesh(new THREE.BufferGeometry(), mat), spans: [], high: s.high };
        c.mesh.matrixAutoUpdate = false;
        c.mesh.onBeforeRender = (r) => {
          PIXELS.value = r.getDrawingBufferSize(size).y;
        };
        cells.set(key, c);
        this.cells2.push(c);
        this.wires.add(c.mesh);
      }
      c.spans.push(i);
      this.cellOf.push(c);
      for (const t of [s.a, s.b]) {
        const l = this.spansOf.get(t);
        if (l) l.push(i);
        else this.spansOf.set(t, [i]);
      }
    });
    for (const c of this.cells2) this.draw(c);
  }

  private hook(i: number, h: readonly [number, number, number], flip = false): THREE.Vector3 {
    const t = this.items[i]!;
    const x = flip ? -h[0] : h[0];
    const c = Math.cos(t.yaw);
    const s = Math.sin(t.yaw);
    return new THREE.Vector3(t.x + x * c + h[2] * s, Math.max(0, this.map.heightAt(t.x, t.z)) + h[1], t.z - x * s + h[2] * c);
  }

  private draw(cell: WireCell): void {
    const b: Bands = { pos: [], dir: [], uv: [], idx: [] };
    for (const si of cell.spans) {
      const s = this.spans[si]!;
      const downA = this.isWrecked(s.a);
      const downB = this.isWrecked(s.b);
      if (downA && downB) continue;
      const ha = HOOKS[this.name(s.a)]!;
      const hb = HOOKS[this.name(s.b)]!;
      // the poles may look opposite ways: a wire goes to the nearer end of the arm
      const armA = this.hook(s.a, ha[0]!).sub(this.hook(s.a, ha[1]!));
      const flip = armA.dot(this.hook(s.b, hb[0]!).sub(this.hook(s.b, hb[1]!))) < 0;
      for (let w = 0; w < ha.length; w++) {
        let p = this.hook(s.a, ha[w]!);
        let q = this.hook(s.b, hb[w]!, flip);
        const thick = s.high ? (w >= 6 ? 0.01 : 0.016) : 0.009;
        if (downA || downB) {
          // torn off: it hangs from the pole that still stands and lies in the grass
          if (downA) [p, q] = [q, p];
          const l = Math.hypot(q.x - p.x, q.z - p.z);
          const go = Math.min(l * 0.5, 9 + w * 1.7) / l;
          const x = p.x + (q.x - p.x) * go;
          const z = p.z + (q.z - p.z) * go;
          strand(b, p, new THREE.Vector3(x, Math.max(0, this.map.heightAt(x, z)) + 0.05, z), 1.4, thick, 8);
        } else strand(b, p, q, p.distanceTo(q) * (s.high ? 0.026 : 0.018) + (w % 3) * 0.06, thick, s.high ? 14 : 6);
        // the string of insulators under an arm
        if (s.high && w < 6) for (const e of [p, q]) strand(b, e, new THREE.Vector3(e.x, e.y + 2.5, e.z), 0, 0.11, 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.dir, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.idx);
    if (b.pos.length) g.computeBoundingSphere();
    else g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0);
    cell.mesh.geometry.dispose();
    cell.mesh.geometry = g;
  }

  override wreck(i: number): boolean {
    if (!super.wreck(i)) return false;
    for (const s of this.spansOf.get(i) ?? []) this.stale.add(this.cellOf[s]!);
    return true;
  }

  override cull(cam: THREE.Vector3): void {
    super.cull(cam);
    for (const c of this.stale) this.draw(c);
    this.stale.clear();
    for (const c of this.cells2) {
      const s = c.mesh.geometry.boundingSphere!;
      c.mesh.visible = s.radius > 0 && s.center.distanceTo(cam) - s.radius < (c.high ? 3600 : 1000) * this.reach2;
    }
  }
}

interface Bands {
  pos: number[];
  dir: number[];
  uv: number[];
  idx: number[];
}

/** A band the shader turns to the eye: its direction as the normal, uv = side and half its width (m). */
function strand(o: Bands, a: THREE.Vector3, b: THREE.Vector3, sag: number, thick: number, n: number): void {
  const first = o.pos.length / 3;
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    const dx = b.x - a.x;
    const dy = b.y - a.y - sag * 4 * (1 - 2 * k);
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    for (const side of [-1, 1]) {
      o.pos.push(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k - sag * 4 * k * (1 - k), a.z + (b.z - a.z) * k);
      o.dir.push(dx / l, dy / l, dz / l);
      o.uv.push(side, thick);
    }
    const j = first + i * 2;
    if (i < n) o.idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
  }
}

const PIXELS = { value: 1080 };
const size = new THREE.Vector2();

function wireMaterial(): THREE.Material {
  const m = new THREE.MeshBasicMaterial({ color: 0x0a0a0b, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uPixels = PIXELS;
    shader.vertexShader = `uniform float uPixels;\nvarying float vFaint;\n${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
  vec3 transformed = position;
  {
    vec3 to = cameraPosition - position;
    float d = length(to);
    float point = 2.0 * d / (projectionMatrix[1][1] * uPixels);
    float wide = max(uv.y, point * 0.95);
    vFaint = pow(clamp(uv.y / wide, 0.0, 1.0), 0.7) * 0.95;
    transformed += normalize(cross(normal, to / d) + vec3(1e-5)) * uv.x * wide;
  }`);
    shader.fragmentShader = `varying float vFaint;\n${shader.fragmentShader}`.replace('#include <map_fragment>', 'diffuseColor.a *= vFaint;');
  };
  m.customProgramCacheKey = () => 'wire';
  return m;
}
