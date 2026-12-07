// Draws the simulation's units, interpolated between ticks: vehicle meshes that pitch and roll
// with the ground, turrets, spinning rotors, burnt-out wrecks, every soldier in one instanced
// mesh, and the jets of air strikes. Enemy units are drawn only while the player's side sees them.
// Near the camera tanks take the detailed Tanks models and soldiers are posed limb by limb; units
// with a glTF model of their own (see glbModels.ts) use it at every distance.

import * as THREE from 'three';
import type { Side } from '../config';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { TankModel, TankStyle } from '../../game/tankModel';
import { INFANTRY_DETAIL_RANGE, PosedInfantry } from './detailInfantry';
import { DETAIL_TANK, poseTank, TANK_DETAIL_RANGE, TankDetailPool, wreckTank } from './detailTanks';
import { burnGlb, type GlbInstance, glbInstance, glbJet, turnNode } from './glbModels';
import { jetGeometry, soldierGeometry, unitModel } from './unitModels';

interface View {
  root: THREE.Group;
  body: THREE.Mesh;
  turret: THREE.Mesh | null;
  rotor: THREE.Mesh | null;
  wreck: boolean;
  /** the unit's own glTF model, drawn instead of the box one */
  glb: GlbInstance | null;
  /** detailed Tanks model while near the camera */
  detail: { style: TankStyle; m: TankModel } | null;
  /** track travel, for the road wheels and track links of the detailed model */
  distL: number;
  distR: number;
  lastX: number;
  lastZ: number;
  lastH: number;
  blown: boolean;
}

const MAX_SOLDIERS = 3000;
const SOLDIER_COLOUR: Record<Side, THREE.Color> = {
  0: new THREE.Color(0x4f5638).convertSRGBToLinear(),
  1: new THREE.Color(0x66694a).convertSRGBToLinear(),
};

export class UnitView {
  readonly group = new THREE.Group();
  private readonly views = new Map<number, View>();
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.1 });
  private readonly wreckMaterial = new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.95 });
  private readonly soldiers: THREE.InstancedMesh;
  private readonly jets: THREE.Object3D[] = [];
  private readonly normal = { x: 0, y: 1, z: 0 };
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly tankPool = new TankDetailPool();
  private readonly posed = new PosedInfantry();
  private camPos = new THREE.Vector3(0, 1e9, 0);

  constructor(private readonly playerSide: Side) {
    this.soldiers = new THREE.InstancedMesh(soldierGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), MAX_SOLDIERS);
    this.soldiers.castShadow = true;
    this.soldiers.frustumCulled = false;
    this.soldiers.count = 0;
    this.group.add(this.soldiers);
    this.group.add(this.posed.group);
    for (const side of [0, 1] as Side[]) {
      for (let k = 0; k < 3; k++) {
        const jet = glbJet(side) ?? new THREE.Mesh(jetGeometry(side), this.material);
        jet.visible = false;
        jet.userData.side = side;
        this.jets.push(jet);
        this.group.add(jet);
      }
    }
  }

  /** `alpha` blends from the previous tick (0) to the current one (1). */
  update(sim: Sim, alpha: number, time: number, camPos?: THREE.Vector3): void {
    if (camPos) this.camPos.copy(camPos);
    this.posed.begin();
    let soldierCount = 0;
    for (const u of sim.unitList) {
      const seen = u.side === this.playerSide || u.visibleTo[this.playerSide] || !u.alive;
      if (u.isInfantry) {
        if (u.onMap && seen) soldierCount = this.placeSoldiers(sim, u, alpha, soldierCount, time);
        continue;
      }
      let view = this.views.get(u.id);
      if (!view) {
        view = this.create(u);
        this.views.set(u.id, view);
      }
      // wrecks stay visible: a burning hulk is seen from far away
      view.root.visible = u.carrierId < 0 && seen;
      if (!view.root.visible) {
        if (view.detail) this.dropDetail(view);
        continue;
      }
      if (!u.alive && !view.wreck) this.makeWreck(view, u);
      this.place(sim, u, view, alpha, time);
    }
    this.posed.end();
    this.soldiers.count = soldierCount;
    this.soldiers.instanceMatrix.needsUpdate = true;
    if (this.soldiers.instanceColor) this.soldiers.instanceColor.needsUpdate = true;
    this.updateJets(sim);
  }

  private create(u: Unit): View {
    const model = unitModel(u.key, u.side);
    const root = new THREE.Group();
    const body = new THREE.Mesh(model.hull, this.material);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);
    let turret: THREE.Mesh | null = null;
    if (model.turret) {
      turret = new THREE.Mesh(model.turret, this.material);
      turret.position.copy(model.turretAt);
      turret.castShadow = true;
      body.add(turret);
    }
    let rotor: THREE.Mesh | null = null;
    if (model.rotor) {
      rotor = new THREE.Mesh(model.rotor, this.material);
      rotor.position.copy(model.rotorAt);
      body.add(rotor);
    }
    const glb = glbInstance(u.key);
    if (glb) {
      body.visible = false;
      root.add(glb.root);
    }
    this.group.add(root);
    return { root, body, turret, rotor, wreck: false, glb, detail: null, distL: 0, distR: 0, lastX: u.x, lastZ: u.z, lastH: u.heading, blown: false };
  }

  private makeWreck(view: View, u: Unit): void {
    view.wreck = true;
    view.blown = u.spec.cls === 'tank' && u.hp < -0.2;
    if (view.glb) burnGlb(view.glb, this.wreckMaterial);
    if (view.detail) wreckTank(view.detail.m, view.blown);
    view.body.material = this.wreckMaterial;
    if (view.turret) {
      view.turret.material = this.wreckMaterial;
      // an ammunition fire lifts the turret off its ring
      if (view.blown) {
        view.turret.position.y += 0.6;
        view.turret.rotation.z = 0.35;
      }
    }
    if (view.rotor) view.rotor.visible = false;
  }

  private place(sim: Sim, u: Unit, view: View, alpha: number, time: number): void {
    const x = u.prevX + (u.x - u.prevX) * alpha;
    const z = u.prevZ + (u.z - u.prevZ) * alpha;
    const y = u.prevY + (u.y - u.prevY) * alpha;
    const heading = lerpAngle(u.prevHeading, u.heading, alpha);
    view.root.position.set(x, y, z);
    if (u.isAir && u.alive) {
      // nose down when flying fast, slight bank in turns
      const pitch = Math.min(0.25, u.speed / 260);
      view.root.rotation.set(0, 0, 0);
      view.root.quaternion.setFromEuler(new THREE.Euler(pitch, heading, 0, 'YXZ'));
      if (view.rotor) view.rotor.rotation.y = time * 28;
      if (view.glb?.rotor) turnNode(view.glb.rotor, 'y', time * 28);
      if (view.glb?.tailRotor) turnNode(view.glb.tailRotor, view.glb.tailAxis, time * 40);
      return;
    }
    if (u.isAir && !u.alive) {
      view.root.position.y = sim.map.heightAt(x, z);
    }
    // align to the ground under the hull
    sim.map.normalAt(x, z, this.normal);
    this.v.set(this.normal.x, this.normal.y, this.normal.z);
    this.q.setFromUnitVectors(UP, this.v);
    this.q2.setFromAxisAngle(UP, heading);
    view.root.quaternion.multiplyQuaternions(this.q, this.q2);
    const turretYaw = lerpAngle(u.prevTurretYaw, u.turretYaw, alpha);
    if (view.turret && !view.wreck) view.turret.rotation.y = turretYaw;
    if (view.glb?.turret && !view.wreck) turnNode(view.glb.turret, 'y', turretYaw);
    this.placeDetail(u, view, x, y, z, heading, turretYaw);
  }

  /** Swap the box tank for the detailed one near the camera, and back. */
  private placeDetail(u: Unit, view: View, x: number, y: number, z: number, heading: number, turretYaw: number): void {
    const style = view.glb ? undefined : DETAIL_TANK[u.key];
    if (!style) return;
    const d = this.camPos.distanceTo(this.v.set(x, y, z));
    if (!view.detail && d < TANK_DETAIL_RANGE) {
      const m = this.tankPool.acquire(style, u.id);
      if (m) {
        view.detail = { style, m };
        view.root.add(m.root);
        view.body.visible = false;
        if (view.wreck) wreckTank(m, view.blown);
      }
    } else if (view.detail && d > TANK_DETAIL_RANGE * 1.15) {
      this.dropDetail(view);
    }
    // track travel from the movement since the last frame
    let dh = heading - view.lastH;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const ds = (x - view.lastX) * Math.sin(heading) + (z - view.lastZ) * Math.cos(heading);
    view.lastX = x;
    view.lastZ = z;
    view.lastH = heading;
    if (Math.abs(ds) > 20) return; // a jump (load, teleport): no wheel spin
    const tx = view.detail?.m.trackX ?? 1.5;
    view.distL += ds + dh * tx;
    view.distR += ds - dh * tx;
    if (view.detail && !view.wreck) poseTank(view.detail.m, turretYaw, view.distL, view.distR);
  }

  private dropDetail(view: View): void {
    if (!view.detail) return;
    this.tankPool.release(view.detail.style, view.detail.m);
    view.detail = null;
    view.body.visible = !view.glb;
  }

  private placeSoldiers(sim: Sim, u: Unit, alpha: number, start: number, time: number): number {
    let k = start;
    const x = u.prevX + (u.x - u.prevX) * alpha;
    const z = u.prevZ + (u.z - u.prevZ) * alpha;
    const heading = lerpAngle(u.prevHeading, u.heading, alpha);
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    this.q.setFromAxisAngle(UP, heading);
    // men lie down when stopped under fire
    const prone = !u.moving && u.suppression > 0.35;
    const near = this.camPos.distanceTo(this.v.set(x, u.y, z)) < INFANTRY_DETAIL_RANGE;
    const aim = !u.moving && sim.time - u.firedAt < 3;
    const gait: 0 | 1 | 2 = !u.moving ? 0 : u.marching ? 1 : 2;
    const tube = u.weapons.find((w) => (w.spec.kind === 'atgm' || w.spec.kind === 'rocket') && w.ammo > 0);
    const launcher: 0 | 1 | 2 = !tube ? 0 : tube.spec.kind === 'rocket' ? 2 : 1;
    const turret = lerpAngle(u.prevTurretYaw, u.turretYaw, alpha);
    let i = -1;
    for (const man of u.soldiers) {
      i++;
      if (!man.alive || k >= MAX_SOLDIERS) continue;
      const mx = x + man.ox * c + man.oz * s;
      const mz = z - man.ox * s + man.oz * c;
      const my = sim.map.groundY(mx, mz);
      if (near && !this.posed.full) {
        const isTube = i === 1 && launcher > 0;
        this.posed.add({
          x: mx, y: my, z: mz,
          yaw: aim ? heading + turret : heading,
          gait,
          phase: time * (gait === 2 ? 9 : 5.5) + i * 1.7,
          kneel: !u.moving && !isTube && (aim || u.suppression > 0.1 || i % 3 === 2),
          prone,
          aim,
          launcher: isTube ? launcher : 0,
          side: u.side,
        });
        continue;
      }
      this.v.set(mx, my, mz);
      if (prone) {
        this.q2.setFromAxisAngle(SIDEWAYS, -Math.PI / 2);
        this.m4.compose(this.v, this.q.clone().multiply(this.q2), this.one);
      } else {
        this.m4.compose(this.v, this.q, this.one);
      }
      this.soldiers.setMatrixAt(k, this.m4);
      this.soldiers.setColorAt(k, SOLDIER_COLOUR[u.side as Side]);
      k++;
    }
    return k;
  }

  private updateJets(sim: Sim): void {
    for (const j of this.jets) j.visible = false;
    for (const s of sim.airstrikes) {
      if (s.y < -100) continue;
      const jet = this.jets.find((j) => !j.visible && j.userData.side === s.side);
      if (!jet) continue;
      jet.visible = true;
      jet.position.set(s.x, s.y, s.z);
      jet.rotation.set(s.shotDown ? 0.4 : 0, Math.atan2(s.dx, s.dz), s.shotDown ? 0.8 : 0, 'YXZ');
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const SIDEWAYS = new THREE.Vector3(1, 0, 0);

export function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
