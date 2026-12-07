// Low-polygon vehicle models built from boxes and cylinders, one vertex-coloured geometry per part
// (hull, turret, rotor). Forward is +z, the origin is on the ground under the hull's centre.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Side, UnitKey } from '../config';

export interface UnitModel {
  hull: THREE.BufferGeometry;
  turret: THREE.BufferGeometry | null;
  /** turret ring position on the hull */
  turretAt: THREE.Vector3;
  rotor: THREE.BufferGeometry | null;
  rotorAt: THREE.Vector3;
}

const CAMO: Record<Side, number> = { 0: 0x5f6644, 1: 0x6a7a48 };
const TRACK = 0x2b2a27;
const DARK = 0x33352d;
const GLASS = 0x1d262c;
const CANVAS: Record<Side, number> = { 0: 0x5f5c3f, 1: 0x68694a };

type Part = THREE.BufferGeometry;

function coloured(g: THREE.BufferGeometry, hex: number): Part {
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k);
  const c = new THREE.Color(hex).convertSRGBToLinear();
  const n = geo.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rx = 0): Part => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  return coloured(g.translate(x, y, z), hex);
};

/** Cylinder along +z (barrels) starting at z0. */
const barrel = (r: number, len: number, x: number, y: number, z0: number, hex: number): Part =>
  coloured(new THREE.CylinderGeometry(r * 0.85, r, len, 8).rotateX(Math.PI / 2).translate(x, y, z0 + len / 2), hex);

/** Wheel: cylinder along x. */
const wheel = (r: number, w: number, x: number, y: number, z: number): Part =>
  coloured(new THREE.CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2).translate(x, y, z), TRACK);

const merge = (parts: Part[]): THREE.BufferGeometry => {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('unit model merge failed');
  g.computeBoundingSphere();
  return g;
};

function tracks(l: number, w: number, h: number): Part[] {
  return [box(0.65, h, l, -w / 2 + 0.33, h / 2, 0, TRACK), box(0.65, h, l, w / 2 - 0.33, h / 2, 0, TRACK)];
}

function tank(side: Side): UnitModel {
  const c = CAMO[side];
  if (side === 0) {
    // M1A1: long flat hull, angular slab-sided turret, long 120 mm gun
    const hull = merge([
      ...tracks(7.6, 3.66, 1.0),
      box(3.0, 0.75, 7.4, 0, 1.1, 0, c),
      box(3.66, 0.12, 6.4, 0, 1.0, 0.2, c),
      box(3.0, 0.45, 1.2, 0, 0.85, 3.9, c, -0.5),
    ]);
    const turret = merge([
      box(3.4, 0.82, 3.6, 0, 0.41, -0.3, c),
      box(2.6, 0.6, 1.4, 0, 0.5, 1.9, c),
      box(2.6, 0.5, 1.3, 0, 0.45, -2.6, c),
      box(0.5, 0.4, 0.6, 0.9, 1.0, -0.6, DARK),
      barrel(0.13, 5.4, 0, 0.45, 2.4, DARK),
    ]);
    return { hull, turret, turretAt: new THREE.Vector3(0, 1.47, -0.2), rotor: null, rotorAt: new THREE.Vector3() };
  }
  // T-72A: low hull, rounded cast turret, 125 mm gun
  const hull = merge([
    ...tracks(6.9, 3.6, 0.95),
    box(2.9, 0.6, 6.8, 0, 1.0, 0, c),
    box(3.6, 0.1, 6.2, 0, 0.95, 0, c),
    box(2.9, 0.5, 1.0, 0, 0.8, 3.5, c, -0.6),
    box(0.5, 0.5, 1.6, -1.4, 1.3, -2.8, DARK),
  ]);
  const dome = coloured(new THREE.SphereGeometry(1.45, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.05, 0.6, 1.15), c);
  const turret = merge([dome, box(0.6, 0.35, 0.6, -0.55, 0.85, -0.3, DARK), barrel(0.14, 5.6, 0, 0.42, 1.2, DARK)]);
  return { hull, turret, turretAt: new THREE.Vector3(0, 1.3, 0.2), rotor: null, rotorAt: new THREE.Vector3() };
}

function ifv(side: Side): UnitModel {
  const c = CAMO[side];
  if (side === 0) {
    // M2 Bradley: tall box, sloped front, turret offset right, TOW box on its left
    const hull = merge([...tracks(6.4, 3.6, 0.9), box(3.0, 1.35, 5.6, 0, 1.45, -0.3, c), box(3.0, 0.9, 1.2, 0, 1.2, 2.7, c, -0.55)]);
    const turret = merge([box(1.9, 0.7, 2.0, 0, 0.35, 0, c), box(0.5, 0.5, 1.2, -1.1, 0.5, -0.1, DARK), barrel(0.06, 2.3, 0.3, 0.4, 0.9, DARK)]);
    return { hull, turret, turretAt: new THREE.Vector3(0.35, 2.12, 0.2), rotor: null, rotorAt: new THREE.Vector3() };
  }
  // BMP-2: low hull with a sharp ribbed nose, turret in the middle, Konkurs launcher on top
  const hull = merge([...tracks(6.6, 3.15, 0.85), box(2.9, 0.85, 4.8, 0, 1.15, -0.8, c), box(2.9, 0.6, 2.0, 0, 0.95, 2.3, c, -0.4)]);
  const turret = merge([
    coloured(new THREE.CylinderGeometry(0.9, 1.05, 0.6, 10).translate(0, 0.3, 0), c),
    barrel(0.06, 2.9, 0, 0.35, 0.8, DARK),
    box(0.25, 0.25, 1.2, 0, 0.8, -0.2, DARK),
  ]);
  return { hull, turret, turretAt: new THREE.Vector3(0, 1.57, 0.4), rotor: null, rotorAt: new THREE.Vector3() };
}

/** Cargo truck; `load` replaces the canvas tilt (ammunition crates, the mortar). */
function truck(side: Side, load: 'canvas' | 'crates' | 'mortar' = 'canvas'): UnitModel {
  const c = CAMO[side];
  const short = load === 'mortar';
  const l = short ? 5.8 : side === 0 ? 6.7 : 7.4;
  const w = short ? 2.3 : side === 0 ? 2.4 : 2.6;
  const cargo: Part[] = [];
  if (load === 'canvas') cargo.push(box(w, 1.3, l * 0.58, 0, 2.4, -l * 0.17, CANVAS[side]));
  else if (load === 'crates') {
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) cargo.push(box(w * 0.42, 0.6, l * 0.16, s * w * 0.23, 2.05 + (i % 2) * 0.62, -l * 0.42 + i * l * 0.18, 0x4d4a30));
    cargo.push(box(w * 0.42, 0.6, l * 0.16, 0, 2.67, -l * 0.24, 0x4d4a30));
  } else {
    // 2S12: the 120 mm tube on its baseplate on the bed, pointing up and back
    cargo.push(coloured(new THREE.CylinderGeometry(0.12, 0.14, 1.9, 8).rotateX(-0.9).translate(0, 2.5, -l * 0.3), DARK));
    cargo.push(coloured(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 10).translate(0, 1.8, -l * 0.42), DARK));
    cargo.push(box(w * 0.9, 0.5, 0.6, 0, 2.0, -l * 0.05, 0x4d4a30));
  }
  const hull = merge([
    ...cargo,
    box(w * 0.92, 0.35, l, 0, 0.95, 0, DARK),
    box(w, 1.5, 1.8, 0, 1.75, l / 2 - 1.6, c),
    box(w * 0.85, 0.5, 1.0, 0, 1.35, l / 2 - 0.3, c),
    box(w * 0.8, 0.35, 0.05, 0, 2.15, l / 2 - 0.69, GLASS),
    box(w, 0.6, l * 0.58, 0, 1.45, -l * 0.17, c),
    wheel(0.55, 0.4, -w / 2 + 0.15, 0.55, l / 2 - 1.4),
    wheel(0.55, 0.4, w / 2 - 0.15, 0.55, l / 2 - 1.4),
    wheel(0.55, 0.4, -w / 2 + 0.15, 0.55, -l * 0.15),
    wheel(0.55, 0.4, w / 2 - 0.15, 0.55, -l * 0.15),
    wheel(0.55, 0.4, -w / 2 + 0.15, 0.55, -l * 0.35),
    wheel(0.55, 0.4, w / 2 - 0.15, 0.55, -l * 0.35),
  ]);
  return { hull, turret: null, turretAt: new THREE.Vector3(), rotor: null, rotorAt: new THREE.Vector3() };
}

/** M106A2: an M113 with a large roof hatch and the 107 mm mortar inside. */
function mortarCarrier(side: Side): UnitModel {
  const c = CAMO[side];
  const hull = merge([
    ...tracks(4.8, 2.7, 0.8),
    box(2.5, 1.2, 4.6, 0, 1.3, 0, c),
    box(2.5, 0.6, 0.9, 0, 1.05, 2.5, c, -0.7),
    box(1.6, 0.08, 1.8, 0, 1.94, -0.9, DARK),
    coloured(new THREE.CylinderGeometry(0.1, 0.12, 1.6, 8).rotateX(0.5).translate(0, 2.3, -0.8), DARK),
    box(0.5, 0.5, 0.15, 0.95, 2.0, 1.2, DARK),
  ]);
  return { hull, turret: null, turretAt: new THREE.Vector3(), rotor: null, rotorAt: new THREE.Vector3() };
}

function aa(side: Side): UnitModel {
  const c = CAMO[side];
  if (side === 0) {
    // M163: M113 box with the Vulcan turret and its range-only radar
    const hull = merge([...tracks(4.8, 2.7, 0.8), box(2.5, 1.2, 4.6, 0, 1.3, 0, c), box(2.5, 0.6, 0.9, 0, 1.05, 2.5, c, -0.7)]);
    const turret = merge([
      coloured(new THREE.CylinderGeometry(0.8, 0.9, 0.6, 10).translate(0, 0.3, 0), c),
      barrel(0.12, 1.9, 0.5, 0.5, 0.3, DARK),
      box(0.6, 0.5, 0.15, -0.6, 0.9, 0, DARK),
    ]);
    return { hull, turret, turretAt: new THREE.Vector3(0, 1.9, -0.3), rotor: null, rotorAt: new THREE.Vector3() };
  }
  // ZSU-23-4: wide flat turret, four barrels, the dish at the back
  const hull = merge([...tracks(6.3, 3.1, 0.8), box(2.9, 0.7, 6.2, 0, 1.1, 0, c)]);
  const turret = merge([
    box(2.9, 0.95, 3.4, 0, 0.48, 0, c),
    barrel(0.06, 2.2, -0.45, 0.6, 1.6, DARK),
    barrel(0.06, 2.2, 0.45, 0.6, 1.6, DARK),
    barrel(0.06, 2.2, -0.45, 0.35, 1.6, DARK),
    barrel(0.06, 2.2, 0.45, 0.35, 1.6, DARK),
    coloured(new THREE.CylinderGeometry(0.75, 0.75, 0.12, 12).rotateX(Math.PI / 2.4).translate(0, 1.6, -1.4), DARK),
  ]);
  return { hull, turret, turretAt: new THREE.Vector3(0, 1.45, -0.2), rotor: null, rotorAt: new THREE.Vector3() };
}

function heli(side: Side): UnitModel {
  const c = side === 0 ? 0x454a36 : 0x7a7a5e;
  if (side === 0) {
    // AH-1 Cobra: slim tandem fuselage, stub wings with TOW pods, long tail boom
    const hull = merge([
      box(1.0, 1.6, 5.2, 0, 1.6, 1.4, c),
      box(0.9, 0.7, 2.2, 0, 2.6, 2.1, GLASS),
      box(0.6, 0.7, 6.5, 0, 1.9, -4.3, c),
      box(0.15, 1.6, 1.0, 0, 2.6, -7.4, c),
      box(3.2, 0.15, 0.9, 0, 1.5, 0.6, c),
      box(0.35, 0.35, 1.4, -1.4, 1.25, 0.6, DARK),
      box(0.35, 0.35, 1.4, 1.4, 1.25, 0.6, DARK),
      box(0.15, 0.15, 3.0, -0.5, 0.25, 0.8, DARK),
      box(0.15, 0.15, 3.0, 0.5, 0.25, 0.8, DARK),
    ]);
    const rotor = merge([box(14.6, 0.08, 0.6, 0, 0, 0, 0x1c1c1c), box(0.4, 0.5, 0.4, 0, -0.25, 0, DARK)]);
    return { hull, turret: null, turretAt: new THREE.Vector3(), rotor, rotorAt: new THREE.Vector3(0, 3.1, 0.9) };
  }
  // Mi-24: bulky fuselage, stepped canopies, wide stub wings, five-blade rotor
  const hull = merge([
    box(1.9, 2.1, 7.0, 0, 1.9, 0.8, c),
    box(1.2, 1.0, 2.4, 0, 2.0, 5.2, GLASS),
    box(0.8, 0.9, 7.5, 0, 2.3, -6.5, c),
    box(0.18, 2.2, 1.4, 0, 3.2, -10, c),
    box(6.5, 0.2, 1.3, 0, 2.0, 0.6, c),
    box(0.4, 0.4, 1.6, -2.9, 1.7, 0.6, DARK),
    box(0.4, 0.4, 1.6, 2.9, 1.7, 0.6, DARK),
    box(0.25, 0.25, 0.9, 0, 0.9, 6.4, DARK),
  ]);
  const blades: Part[] = [];
  for (let k = 0; k < 5; k++) blades.push(coloured(new THREE.BoxGeometry(0.55, 0.08, 8.6).translate(0, 0, 4.3).rotateY((k * Math.PI * 2) / 5), 0x1c1c1c));
  const rotor = merge(blades);
  return { hull, turret: null, turretAt: new THREE.Vector3(), rotor, rotorAt: new THREE.Vector3(0, 3.5, 0.6) };
}

const cache = new Map<string, UnitModel>();

export function unitModel(key: UnitKey, side: Side): UnitModel {
  const id = `${key}:${side}`;
  let m = cache.get(id);
  if (m) return m;
  switch (key) {
    case 'm1':
    case 't72':
      m = tank(side);
      break;
    case 'bradley':
    case 'bmp2':
      m = ifv(side);
      break;
    case 'm35':
    case 'ural':
      m = truck(side);
      break;
    case 'm35s':
    case 'urals':
      m = truck(side, 'crates');
      break;
    case 'm106':
      m = mortarCarrier(side);
      break;
    case 'sani':
      m = truck(side, 'mortar');
      break;
    case 'vulcan':
    case 'shilka':
      m = aa(side);
      break;
    case 'cobra':
    case 'hind':
      m = heli(side);
      break;
    default:
      throw new Error(`no model for unit '${key}'`);
  }
  cache.set(id, m);
  return m;
}

/** A soldier, 1.75 m: one instanced mesh carries every man on the map. */
export function soldierGeometry(): THREE.BufferGeometry {
  return merge([
    box(0.42, 0.8, 0.28, 0, 0.4, 0, 0xffffff),
    box(0.48, 0.7, 0.3, 0, 1.12, 0, 0xffffff),
    coloured(new THREE.SphereGeometry(0.17, 6, 4).translate(0, 1.6, 0), 0xffffff),
  ]);
}

/** Ground-attack jet, about 16 m. */
export function jetGeometry(side: Side): THREE.BufferGeometry {
  const c = side === 0 ? 0x5b6058 : 0x6a7058;
  return merge([
    box(1.4, 1.4, 15, 0, 0, 0, c),
    box(17, 0.25, 2.8, 0, 0, 0.5, c),
    box(5.5, 0.2, 1.5, 0, 0.4, -6.5, c),
    box(0.2, 2.4, 1.8, 0, 1.4, -6.5, c),
    box(0.8, 0.6, 2.2, 0, 0.8, 4.6, GLASS),
  ]);
}
