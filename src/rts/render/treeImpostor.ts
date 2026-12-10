// Far-LOD trees: a baked picture of the card trees (side and top view, conifer and broadleaf in
// one 512 px atlas) shown on two crossed vertical quads plus one flat quad through the crown.
// The atlas is rendered once with a private renderer so it does not touch the game's context.

import * as THREE from 'three';

export const TILE = 256;
export type TreeKind = 'conifer' | 'broad';

export interface BakeSource {
  trunk: THREE.BufferGeometry;
  crown: THREE.BufferGeometry;
  trunkMap: THREE.Texture;
  crownMap: THREE.Texture;
  height: number;
}

/** Atlas cell (column, row from the bottom) of a kind's side and top picture. */
const CELLS: Record<TreeKind, { side: [number, number]; top: [number, number] }> = {
  conifer: { side: [0, 1], top: [1, 1] },
  broad: { side: [0, 0], top: [1, 0] },
};

/** Side-view quad height relative to the tree height; the crown never leaves it. */
export const SIDE_SPAN = 1.08;
/** Top-view quad diameter relative to the tree height (also the side quads' width). */
export const TOP_SPAN: Record<TreeKind, number> = { conifer: 0.64, broad: 0.72 };
/** Height of the flat quad relative to the tree height. */
export const TOP_AT: Record<TreeKind, number> = { conifer: 0.5, broad: 0.66 };

export function bakeAtlas(sources: Record<TreeKind, BakeSource>): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
  renderer.setPixelRatio(1);
  const size = TILE * 2;
  const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x34452a, 0);
  renderer.clear();
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  const scene = new THREE.Scene();
  for (const kind of ['conifer', 'broad'] as const) {
    const src = sources[kind];
    const crown = new THREE.Mesh(src.crown, new THREE.MeshBasicMaterial({ map: src.crownMap, alphaTest: 0.42, vertexColors: true, side: THREE.DoubleSide }));
    const trunk = new THREE.Mesh(src.trunk, new THREE.MeshBasicMaterial({ map: src.trunkMap, vertexColors: true, side: THREE.DoubleSide }));
    scene.add(crown, trunk);
    const H = src.height;
    for (const view of ['side', 'top'] as const) {
      const [cx, cy] = CELLS[kind][view];
      renderer.setViewport(cx * TILE, cy * TILE, TILE, TILE);
      renderer.setScissor(cx * TILE, cy * TILE, TILE, TILE);
      let cam: THREE.OrthographicCamera;
      if (view === 'side') {
        const span = H * SIDE_SPAN;
        const wide = H * TOP_SPAN[kind];
        cam = new THREE.OrthographicCamera(-wide / 2, wide / 2, span - 0.03 * H, -0.03 * H, 0.1, 200);
        cam.position.set(0, 0, 60);
        cam.lookAt(0, 0, 0);
      } else {
        const span = H * TOP_SPAN[kind];
        cam = new THREE.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, 200);
        cam.position.set(0, 60, 0);
        cam.up.set(0, 0, -1);
        cam.lookAt(0, 0, 0);
      }
      renderer.render(scene, cam);
    }
    scene.remove(crown, trunk);
  }
  const data = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, size, size, data);
  rt.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  canvas.width = 0;
  canvas.height = 0;
  // transparent texels keep the leaf colour from the clear, so mipmaps do not darken the edges
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace; // the bake is linear already
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Two crossed vertical quads and a flat one; normals point out of the crown so it shades as a volume. */
export function impostorGeometry(kind: TreeKind, height: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const inset = 0.004;
  const cell = (c: [number, number]): [number, number, number, number] => [c[0] * 0.5 + inset, c[1] * 0.5 + inset, c[0] * 0.5 + 0.5 - inset, c[1] * 0.5 + 0.5 - inset];
  const span = height * SIDE_SPAN;
  const [su0, sv0, su1, sv1] = cell(CELLS[kind].side);
  for (const rot of [0, Math.PI / 2]) {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const base = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const lx = (u - 0.5) * height * TOP_SPAN[kind];
      const ly = -0.03 * height + v * span; // the bake frames y from -0.03 H up
      pos.push(lx * c, ly, lx * s);
      const ny = Math.min(1, 0.35 + (v - 0.45) * 0.9);
      const nx = (u - 0.5) * 1.4;
      nrm.push(...norm3(nx * c, ny, nx * s));
      uv.push(su0 + (su1 - su0) * u, sv0 + (sv1 - sv0) * v);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // flat quad
  const tspan = height * TOP_SPAN[kind];
  const ty = height * TOP_AT[kind];
  const [tu0, tv0, tu1, tv1] = cell(CELLS[kind].top);
  const base = pos.length / 3;
  // top bake: camera up = -z, so v grows towards -z
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
    pos.push((u - 0.5) * tspan, ty, (0.5 - v) * tspan);
    nrm.push(0, 1, 0);
    uv.push(tu0 + (tu1 - tu0) * u, tv0 + (tv1 - tv0) * v);
  }
  idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
