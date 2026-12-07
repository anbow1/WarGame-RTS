// Close-up infantry, posed as in the Tanks game: legs, arms, torso, head and helmet, a rifle or a
// launcher tube, every part one instanced mesh. Men walk, run, kneel, aim and lie down; far from
// the camera the plain one-box soldiers are drawn instead.

import * as THREE from 'three';
import type { Side } from '../config';

export const INFANTRY_DETAIL_RANGE = 260;
const CAP = 480;

export interface ManPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** walking or running speed, 0 when standing */
  gait: 0 | 1 | 2;
  phase: number;
  kneel: boolean;
  prone: boolean;
  aim: boolean;
  launcher: 0 | 1 | 2; // none, tube (Dragon), RPG with its warhead
  side: Side;
}

const UNIFORM: Record<Side, THREE.Color> = {
  0: new THREE.Color(0x4f5638),
  1: new THREE.Color(0x6a6c4a),
};
const HELMET: Record<Side, THREE.Color> = {
  0: new THREE.Color(0x48503a),
  1: new THREE.Color(0x56603c),
};

function limb(r0: number, r1: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, 1, 6, 1);
  g.translate(0, 0.5, 0);
  return g;
}

export class PosedInfantry {
  readonly group = new THREE.Group();
  private readonly parts: Record<string, THREE.InstancedMesh> = {};
  private counts: Record<string, number> = {};
  private men = 0;

  constructor() {
    const cloth = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
    const skin = new THREE.MeshStandardMaterial({ color: 0x9c7a62, roughness: 0.75 });
    const gun = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.6 });
    const tube = new THREE.MeshStandardMaterial({ color: 0x4b5340, roughness: 0.7 });
    const torso = new THREE.BoxGeometry(0.38, 0.56, 0.24).translate(0, 0.28, 0);
    const pack = new THREE.BoxGeometry(0.3, 0.32, 0.14).translate(0, 0.3, -0.18);
    const rifle = new THREE.BoxGeometry(0.05, 0.08, 0.95).translate(0, 0, 0.35);
    const rpg = new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8).rotateX(Math.PI / 2);
    const warhead = new THREE.ConeGeometry(0.08, 0.3, 8).rotateX(Math.PI / 2).translate(0, 0, 0.68);
    const defs: [string, THREE.BufferGeometry, THREE.Material, number][] = [
      ['thigh', limb(0.085, 0.075), cloth, 2],
      ['shin', limb(0.07, 0.06), cloth, 2],
      ['arm', limb(0.06, 0.05), cloth, 2],
      ['torso', torso, cloth, 1],
      ['pack', pack, cloth, 1],
      ['head', new THREE.SphereGeometry(0.105, 8, 6), skin, 1],
      ['helmet', new THREE.SphereGeometry(0.135, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.55), cloth, 1],
      ['rifle', rifle, gun, 1],
      ['rpg', rpg, tube, 1],
      ['warhead', warhead, gun, 1],
    ];
    for (const [name, g, m, per] of defs) {
      const im = new THREE.InstancedMesh(g, m, CAP * per);
      im.count = 0;
      im.castShadow = true;
      im.frustumCulled = false;
      this.parts[name] = im;
      this.group.add(im);
    }
  }

  get full(): boolean {
    return this.men >= CAP;
  }

  begin(): void {
    this.counts = {};
    this.men = 0;
  }

  end(): void {
    for (const [name, im] of Object.entries(this.parts)) {
      im.count = this.counts[name] ?? 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  private put(name: string, m: THREE.Matrix4, colour?: THREE.Color): void {
    const im = this.parts[name]!;
    const i = this.counts[name] ?? 0;
    if (i >= im.instanceMatrix.count) return;
    im.setMatrixAt(i, m);
    if (colour) im.setColorAt(i, colour);
    this.counts[name] = i + 1;
  }

  add(p: ManPose): void {
    if (this.full) return;
    this.men++;
    const cloth = UNIFORM[p.side];
    const root = _root.makeRotationY(p.yaw);
    if (p.prone) {
      // lying on the stomach, head towards the enemy
      root.multiply(_tr.makeRotationX(Math.PI / 2 - 0.08));
      root.setPosition(p.x, p.y + 0.16, p.z);
    } else root.setPosition(p.x, p.y, p.z);

    const kneel = p.kneel && !p.prone;
    const running = p.gait === 2;
    const swingAmp = p.prone ? 0 : p.gait === 2 ? 0.6 : p.gait === 1 ? 0.35 : 0;
    const hip = kneel ? 0.55 : 0.95;
    for (const s of [-1, 1]) {
      const hx = s * 0.1;
      _h.set(hx, hip, 0);
      if (kneel) {
        if (s < 0) {
          _k.set(hx, 0.1, -0.05);
          _f.set(hx, 0.06, -0.5);
        } else {
          _k.set(hx, 0.48, 0.42);
          _f.set(hx, 0.02, 0.45);
        }
      } else {
        const ph = p.phase + (s > 0 ? 0 : Math.PI);
        const swing = Math.sin(ph) * swingAmp;
        _k.set(hx, hip - 0.45 * Math.cos(swing), 0.45 * Math.sin(swing));
        _f.copy(_k);
        _f.y -= 0.47;
        if (swingAmp > 0) _f.z -= (running ? 0.2 : 0.1) * Math.max(0, -Math.sin(ph));
      }
      this.put('thigh', seg(root, _h, _k), cloth);
      this.put('shin', seg(root, _k, _f), cloth);
    }
    const lean = p.prone ? 0 : running ? 0.35 : p.aim ? 0.08 : p.gait === 1 ? 0.15 : 0.1;
    _m.makeRotationX(lean).setPosition(0, hip, 0);
    this.put('torso', _t.multiplyMatrices(root, _m), cloth);
    this.put('pack', _t.multiplyMatrices(root, _m), cloth);
    _n.set(0, 0.62, 0).applyMatrix4(_m);
    this.put('head', _t.multiplyMatrices(root, _m2.makeTranslation(_n.x, _n.y + 0.08, _n.z)));
    this.put('helmet', _t.multiplyMatrices(root, _m2.makeTranslation(_n.x, _n.y + 0.1, _n.z)), HELMET[p.side]);

    const shoulderY = _n.set(0, 0.5, 0).applyMatrix4(_m).y;
    const tubeUp = p.launcher > 0 && p.aim && !p.prone;
    if (p.prone) _g.set(0.05, shoulderY + 0.05, 0.3);
    else if (tubeUp) _g.set(0.12, shoulderY + 0.12, 0.05);
    else _g.set(0.05, shoulderY - 0.05, 0.25);
    for (const s of [-1, 1]) {
      _h.set(s * 0.21, shoulderY, Math.sin(lean) * 0.5);
      _k.set(_g.x + s * 0.05, _g.y - 0.05, _g.z + (s > 0 ? 0.05 : 0.35));
      this.put('arm', seg(root, _h, _k), cloth);
    }
    const gunTilt = p.prone ? 0 : tubeUp ? 0 : running ? 0.9 : p.aim ? 0 : 0.5;
    _m2.makeRotationX(gunTilt).setPosition(_g);
    const w = _t.multiplyMatrices(root, _m2);
    if (p.launcher > 0) {
      this.put('rpg', w);
      if (p.launcher === 2) this.put('warhead', w);
    } else this.put('rifle', w);
  }
}

function seg(root: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
  const d = _d.subVectors(b, a);
  const len = d.length();
  _q.setFromUnitVectors(_up, d.divideScalar(len || 1));
  _sc.set(1, len, 1);
  _m3.compose(a, _q, _sc);
  return _out.multiplyMatrices(root, _m3);
}

const _root = new THREE.Matrix4();
const _tr = new THREE.Matrix4();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _m3 = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _out = new THREE.Matrix4();
const _h = new THREE.Vector3();
const _k = new THREE.Vector3();
const _f = new THREE.Vector3();
const _n = new THREE.Vector3();
const _g = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
