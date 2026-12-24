// Draws the simulation's units, interpolated between ticks: vehicle meshes that pitch and roll
// with the ground, turrets, spinning rotors, burnt-out wrecks, every soldier in one instanced
// mesh, and the jets of air strikes. Enemy units are drawn only while the player's side sees them.
// Soldiers are animated glTF men (infantryView.ts); vehicles use the glTF model of their own (see
// glbModels.ts) or the box model when it is missing. Vehicle parts move (gun elevation, recoil, wheels,
// ramp, tracks, rotor spin, helicopter bank: see vehicleAnim.ts) only near the camera and in view.

import * as THREE from 'three';
import { WATER_LEVEL_M, type Faction, type Side } from '../config';
import { COVER } from '../map/gameMap';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { isIndirectWeapon } from '../config';
import type { Effects } from './effects';
import { TRACK_MARK_STEP_M } from './decals';
import { createWreckMaterial } from './wreckMaterial';
import { burnGlb, type GlbInstance, glbDrone, glbInstance, glbJet, hasGlbF35, poseTurret, turnNode } from './glbModels';
import {
  ANIM_RANGE_M, bankTarget, directElevation, ELEV_RATE, heliPitchTarget, indirectElevation, KIND_RAMP, MISSION_HOLD_S,
  recoilFor, recoilOffset, type RampState, rotorSpunUp, stepRamp, stepRotor, stepToward, trackShiftUv, wheelUniformTravel,
} from './vehicleAnim';
import type { SimEvent } from '../sim/sim';
import {
  expSmooth, type SpringState, stanceFromHeights, stanceSamplePoints, stepSpring, suspensionBob, suspensionTargets,
} from './stance';
import { ContactShadows } from './contactShadow';
import { InfantryView } from './infantryView';
import { jetGeometry, missionDroneModel, quadDroneModel, unitModel } from './unitModels';
import type { Drone } from '../sim/drones';

/** Seconds between two dust bursts behind a moving ground vehicle. */
const DUST_INTERVAL_S = 0.2;

/** Seconds a jammer's telescopic mast takes to rise, and the share of its height it loses when down. */
const MAST_S = 6;
const MAST_DOWN = 0.74;

interface View {
  root: THREE.Group;
  body: THREE.Mesh;
  turret: THREE.Mesh | null;
  rotor: THREE.Mesh | null;
  wreck: boolean;
  /** the unit's own glTF model, drawn instead of the box one */
  glb: GlbInstance | null;
  isAir: boolean;
  /** travel for bob, GLB track scrolling and wheels; each track's own travel for differential belts */
  dist: number;
  distL: number;
  distR: number;
  lastX: number;
  lastZ: number;
  lastH: number;
  lastSpeed: number;
  lastSimH: number;
  accel: number;
  yawRate: number;
  stanceInit: boolean;
  pitch: number;
  roll: number;
  suspPitch: SpringState;
  suspRoll: SpringState;
  dustTimer: number;
  /** metres driven since the last track imprint */
  trackAcc: number;
  wasHidden: boolean;
  blown: boolean;
  /** gun or launcher elevation now (rad) */
  elev: number;
  /** render time of the latest fire mission activity, and its range */
  missionAt: number;
  missionRange: number;
  /** seconds since the last shot that recoils, and the slide it makes (m) */
  recoilT: number;
  recoilPeak: number;
  ramp: RampState;
  lastPassengers: number;
  /** jammer antenna: 0 up, 1 down */
  mast: number;
  /** rotor speed as a fraction of full, and its angle */
  rotorRate: number;
  rotorAngle: number;
}

interface DroneView {
  root: THREE.Group;
  rotors: THREE.Mesh[];
  prop: THREE.Mesh | null;
}

export class UnitView {
  readonly group = new THREE.Group();
  private readonly views = new Map<number, View>();
  private readonly droneViews = new Map<number, DroneView>();
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.1 });
  private readonly wreckMaterial = createWreckMaterial();
  private readonly jets: THREE.Object3D[] = [];
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly frustum = new THREE.Frustum();
  private hasFrustum = false;
  private readonly pv = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  /** carriers a squad is boarding (this frame being built, and the last one) */
  private boarding = new Set<number>();
  private boardingPrev = new Set<number>();
  readonly infantry = new InfantryView();
  /** dark patches under vehicles, only while shadow maps are off */
  private readonly blobs = new ContactShadows();
  private camPos = new THREE.Vector3(0, 1e9, 0);
  private lastTime = -1;
  private lastSimTime = -1;
  private lastSimTickWall = -1;

  constructor(private readonly playerSide: Side, private readonly effects?: Effects) {
    this.group.add(this.infantry.group, this.blobs.mesh);
    for (const side of [0, 1] as Side[]) {
      for (let k = 0; k < 3; k++) {
        const jet = glbJet(side) ?? new THREE.Mesh(jetGeometry(side), this.material);
        jet.visible = false;
        jet.userData.side = side;
        this.jets.push(jet);
        this.group.add(jet);
      }
      if (hasGlbF35()) {
        for (let k = 0; k < 3; k++) {
          const f35 = glbJet(side, 'f35');
          if (!f35) continue;
          f35.visible = false;
          f35.userData.side = side;
          f35.userData.aircraft = 'f35';
          this.jets.push(f35);
          this.group.add(f35);
        }
      }
    }
  }

  /** `alpha` blends from the previous tick (0) to the current one (1). */
  update(sim: Sim, alpha: number, time: number, camPos?: THREE.Vector3, camera?: THREE.Camera, shadows = false): void {
    if (camPos) this.camPos.copy(camPos);
    if (camera) {
      camera.updateMatrixWorld();
      this.pv.multiplyMatrices(camera.projectionMatrix, this.pv.copy(camera.matrixWorld).invert());
      this.frustum.setFromProjectionMatrix(this.pv);
      this.hasFrustum = true;
    }
    [this.boarding, this.boardingPrev] = [this.boardingPrev, this.boarding];
    this.boarding.clear();
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    let simDt = 0;
    if (this.lastSimTime < 0) {
      this.lastSimTime = sim.time;
      this.lastSimTickWall = time;
    } else if (sim.time > this.lastSimTime) {
      simDt = sim.time - this.lastSimTime;
      if (simDt > 0.5) simDt = 0;
      this.lastSimTime = sim.time;
      this.lastSimTickWall = time;
    }
    const simStalled = time - this.lastSimTickWall > 0.12;
    this.infantry.begin(camera, shadows);
    this.blobs.begin();
    for (const u of sim.unitList) {
      const seen = u.side === this.playerSide || u.visibleTo[this.playerSide] || !u.alive;
      if (u.isInfantry) {
        if (u.surrendered || u.escaped) {
          this.infantry.clearSquad(u.id);
          continue;
        }
        const o = u.orders[0];
        if (o && o.kind === 'embark' && o.targetId !== undefined) this.boarding.add(o.targetId);
        if (u.carrierId < 0 && u.garrison < 0 && seen && (u.onMap || this.infantry.hasCorpses(u, time))) {
          const heading = lerpAngle(u.prevHeading, u.heading, alpha);
          const turret = lerpAngle(u.prevTurretYaw, u.turretYaw, alpha);
          this.infantry.addSquad(sim, u, alpha, dt, time, this.camPos, heading, turret);
        } else if (u.garrison >= 0) {
          this.infantry.clearSquad(u.id);
        }
        continue;
      }
      let view = this.views.get(u.id);
      if (!view) {
        view = this.create(u);
        this.views.set(u.id, view);
      }
      // wrecks stay visible: a burning hulk is seen from far away
      view.root.visible = u.carrierId < 0 && seen && !u.escaped;
      if (!view.root.visible) {
        view.wasHidden = true;
        continue;
      }
      if (!u.alive && !u.surrendered && !u.escaped && !view.wreck) this.makeWreck(view, u);
      this.place(sim, u, view, alpha, time, dt, simDt, simStalled);
      if (!shadows && !u.isAir && view.root.position.distanceToSquared(this.camPos) < 1.44e6) this.blobs.add(view.root, u.spec.size.w, u.spec.size.l);
    }
    this.infantry.end(sim);
    this.blobs.end();
    this.updateJets(sim);
    this.updateDrones(sim, alpha, time);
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
    return {
      root, body, turret, rotor, wreck: false, glb, isAir: u.isAir,
      dist: 0, distL: 0, distR: 0, lastX: u.x, lastZ: u.z, lastH: u.heading,
      lastSpeed: u.speed, lastSimH: u.heading, accel: 0, yawRate: 0,
      stanceInit: false, pitch: 0, roll: 0,
      suspPitch: { pos: 0, vel: 0 }, suspRoll: { pos: 0, vel: 0 },
      dustTimer: (u.id % 5) * 0.05, trackAcc: 0, wasHidden: false, blown: false,
      elev: 0, missionAt: -100, missionRange: 3000, recoilT: 1, recoilPeak: 0, mast: 1,
      ramp: { t: 0, hold: 0 }, lastPassengers: u.passengers.length,
      rotorRate: u.altitude > 0.5 || u.speed > 0.5 ? 1 : 0.3, rotorAngle: (u.id * 1.7) % 6.28,
    };
  }

  private makeWreck(view: View, u: Unit): void {
    view.wreck = true;
    view.blown = u.spec.cls === 'tank' && u.hp < -0.2;
    if (view.glb) burnGlb(view.glb, this.wreckMaterial);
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

  private place(sim: Sim, u: Unit, view: View, alpha: number, time: number, dt: number, simDt: number, simStalled: boolean): void {
    const x = u.prevX + (u.x - u.prevX) * alpha;
    const z = u.prevZ + (u.z - u.prevZ) * alpha;
    const y = u.prevY + (u.y - u.prevY) * alpha;
    const heading = lerpAngle(u.prevHeading, u.heading, alpha);
    view.root.position.set(x, y, z);
    if (u.isAir && u.alive) {
      this.placeHeli(u, view, heading, dt, simDt, simStalled);
      return;
    }
    if (u.isAir && !u.alive) {
      view.root.position.y = sim.map.heightAt(x, z);
    }
    if (view.wasHidden) {
      view.wasHidden = false;
      view.lastX = x;
      view.lastZ = z;
      view.lastH = heading;
      view.lastSpeed = u.speed;
      view.lastSimH = u.heading;
      view.accel = 0;
      view.yawRate = 0;
      view.stanceInit = false;
      view.suspPitch.pos = 0;
      view.suspPitch.vel = 0;
      view.suspRoll.pos = 0;
      view.suspRoll.vel = 0;
    }

    // 4-point terrain-following stance with exponential smoothing
    const pts = stanceSamplePoints(x, z, heading, u.spec.size.l, u.spec.size.w);
    const minSurface = u.spec.amphibious && !u.isAir ? WATER_LEVEL_M - u.spec.size.hullH * 0.55 : -Infinity;
    const sampleY = (sx: number, sz: number) => Math.max(minSurface, sim.map.groundY(sx, sz));
    const stance = stanceFromHeights(
      sampleY(pts.frontX, pts.frontZ),
      sampleY(pts.rearX, pts.rearZ),
      sampleY(pts.leftX, pts.leftZ),
      sampleY(pts.rightX, pts.rightZ),
      u.spec.size.l,
      u.spec.size.w,
    );
    if (!view.stanceInit) {
      view.pitch = stance.pitch;
      view.roll = stance.roll;
      view.stanceInit = true;
    } else {
      view.pitch = expSmooth(view.pitch, stance.pitch, dt, 0.15);
      view.roll = expSmooth(view.roll, stance.roll, dt, 0.15);
    }

    let dh = heading - view.lastH;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const ds = (x - view.lastX) * Math.sin(heading) + (z - view.lastZ) * Math.cos(heading);
    view.lastX = x;
    view.lastZ = z;
    view.lastH = heading;
    const jumped = Math.abs(ds) > 20;

    if (simStalled || !u.alive || u.isAir) {
      view.accel = 0;
      view.yawRate = 0;
      view.lastSpeed = u.speed;
      view.lastSimH = u.heading;
    } else if (simDt > 0) {
      if (jumped) {
        view.accel = 0;
        view.yawRate = 0;
      } else {
        let simDh = u.heading - view.lastSimH;
        if (simDh > Math.PI) simDh -= Math.PI * 2;
        if (simDh < -Math.PI) simDh += Math.PI * 2;
        view.accel = (u.speed - view.lastSpeed) / simDt;
        view.yawRate = simDh / simDt;
      }
      view.lastSpeed = u.speed;
      view.lastSimH = u.heading;
    }

    if (!u.isAir) {
      const susp = u.alive ? suspensionTargets(view.accel, view.yawRate, u.speed) : { pitch: 0, roll: 0 };
      stepSpring(view.suspPitch, susp.pitch, dt);
      stepSpring(view.suspRoll, susp.roll, dt);
      if (!jumped) {
        view.dist += ds;
        const hw = u.spec.size.w * 0.4;
        view.distL += ds - dh * hw;
        view.distR += ds + dh * hw;
        if (u.alive && ds !== 0 && view.glb && view.glb.tracks.length > 0 && !view.glb.anim) {
          const axis = view.glb.trackAxis === 'u' ? 'x' : 'y';
          const delta = ds * view.glb.trackScroll;
          for (const tex of view.glb.tracks) {
            tex.offset[axis] = (tex.offset[axis] + delta) % 1;
          }
        }
      }
      if (u.alive) {
        view.root.position.y += suspensionBob(view.dist, u.speed, u.spec.mobility === 'tracked');
      }
    }

    this.euler.set(view.pitch + view.suspPitch.pos, heading, view.roll + view.suspRoll.pos, 'YXZ');
    view.root.quaternion.setFromEuler(this.euler);

    const decals = this.effects?.decals;
    if (decals?.tracksOn && !u.isAir && u.alive && simDt > 0 && u.speed > 0.5 && !u.isInfantry && decals.nearFocus(x, z)) {
      view.trackAcc += u.speed * simDt;
      if (view.trackAcc >= TRACK_MARK_STEP_M) {
        view.trackAcc %= TRACK_MARK_STEP_M;
        const cover = sim.map.coverAt(x, z);
        if (cover === COVER.OPEN || cover === COVER.ROAD || cover === COVER.FOREST) {
          const tracked = u.spec.mobility === 'tracked';
          const tw = tracked ? Math.min(0.75, u.spec.size.w * 0.2) : 0.35;
          const off = u.spec.size.w * 0.5 - tw * 0.5 - 0.05;
          const rx = Math.cos(heading);
          const rz = -Math.sin(heading);
          decals.addTrack(x + rx * off, z + rz * off, heading, tw);
          decals.addTrack(x - rx * off, z - rz * off, heading, tw);
        }
      }
    }
    const dustCover = this.effects && !u.isAir && u.alive && simDt > 0 && u.speed > 3 ? sim.map.coverAt(x, z) : -1;
    if (dustCover === COVER.OPEN || dustCover === COVER.ROAD) {
      view.dustTimer += simDt;
      const every = DUST_INTERVAL_S;
      if (view.dustTimer >= every) {
        view.dustTimer %= every;
        const back = u.spec.size.l * 0.5;
        const fx = Math.sin(heading);
        const fz = Math.cos(heading);
        this.effects!.dustPuff(x - fx * back, y, z - fz * back, -fx * 1.5, -fz * 1.5, u.speed, u.spec.size.w, dustCover === COVER.ROAD);
      }
    } else {
      view.dustTimer = Math.min(view.dustTimer, 0.2);
    }

    const turretYaw = lerpAngle(u.prevTurretYaw, u.turretYaw, alpha);
    if (view.turret && !view.wreck) view.turret.rotation.y = turretYaw;
    if (view.glb && !view.wreck) this.animateVehicle(sim, u, view, x, y, z, turretYaw, dt, time);
  }

  /** Is this spot close to the camera and inside the view (with a margin)? */
  private animVisible(x: number, y: number, z: number, length: number): boolean {
    const dx = x - this.camPos.x;
    const dy = y - this.camPos.y;
    const dz = z - this.camPos.z;
    if (dx * dx + dy * dy + dz * dz > ANIM_RANGE_M * ANIM_RANGE_M) return false;
    if (!this.hasFrustum) return true;
    this.sphere.center.set(x, y + 2, z);
    this.sphere.radius = length * 0.7 + 10;
    return this.frustum.intersectsSphere(this.sphere);
  }

  /** Gun elevation and recoil, wheels, belts, ramp: only for vehicles in view and near; others keep their last pose. */
  private animateVehicle(sim: Sim, u: Unit, view: View, x: number, y: number, z: number, turretYaw: number, dt: number, time: number): void {
    const glb = view.glb!;
    const inView = this.animVisible(x, y, z, u.spec.size.l);
    if (!inView) {
      // the pose stays; turret yaw (cheap) still follows the sim
      if (glb.turret) turnNode(glb.turret, 'y', turretYaw);
      view.recoilT = 1;
      return;
    }
    // what is the barrel laid on?
    const target = this.elevationTarget(sim, u, view, time);
    view.elev = stepToward(view.elev, target, ELEV_RATE * dt);
    if (glb.elevPivot) {
      glb.elevPivot.rotation.x = view.elev;
      if (glb.gun) {
        view.recoilT += dt;
        glb.gun.position.z = glb.gunRestZ + recoilOffset(view.recoilT, view.recoilPeak);
      }
      if (glb.turret) turnNode(glb.turret, 'y', turretYaw);
    } else if (glb.turret) {
      if (this.launcherRaises(u, glb) && view.elev !== 0) poseTurret(glb.turret, turretYaw, view.elev);
      else turnNode(glb.turret, 'y', turretYaw);
    }
    if (glb.mast) {
      // the telescopic antenna goes up while the vehicle sets up and is down on the move
      view.mast = stepToward(view.mast, u.spec.jammer && u.jamOn && !u.moving ? 0 : 1, dt / MAST_S);
      glb.mast.scale.y = 1 - view.mast * MAST_DOWN;
    }
    const a = glb.anim;
    if (!a) return;
    a.uni.uWheelAngle.value = wheelUniformTravel(view.dist);
    const sc = glb.trackScroll;
    a.uni.uTrackShift.value.set(trackShiftUv(view.distL, sc), trackShiftUv(view.distR, sc));
    if (u.spec.capacity > 0 && a.kinds & (1 << KIND_RAMP)) {
      const n = u.passengers.length;
      const trigger = n !== view.lastPassengers || this.boardingPrev.has(u.id) || this.boarding.has(u.id)
        || u.orders.some((o) => o.kind === 'unload' || o.kind === 'embark');
      view.lastPassengers = n;
      a.uni.uRampOpen.value = stepRamp(view.ramp, dt, trigger);
    }
  }

  /** A launcher box without a gun pivot (HIMARS, Homar, Tornado) raises as a whole. */
  private launcherRaises(u: Unit, glb: GlbInstance): boolean {
    return !glb.elevPivot && u.weapons.some((w) => isIndirectWeapon(w.spec.kind));
  }

  /** Target elevation of the gun (or launcher box) in radians. */
  private elevationTarget(sim: Sim, u: Unit, view: View, time: number): number {
    const glb = view.glb!;
    if (!glb.elevPivot && !(glb.turret && this.launcherRaises(u, glb))) return 0;
    let indirect = false;
    for (const w of u.weapons) {
      if (!isIndirectWeapon(w.spec.kind)) continue;
      indirect = true;
      const fire = u.orders.length > 0 && u.orders[0]!.kind === 'fire' ? u.orders[0]! : null;
      if (u.speed < 1 && (fire || w.burstLeft > 0)) {
        view.missionAt = time;
        const ax = fire ? fire.x : w.aimX;
        const az = fire ? fire.z : w.aimZ;
        if (ax !== 0 || az !== 0) view.missionRange = Math.hypot(ax - u.x, az - u.z);
      }
    }
    if (indirect) return time - view.missionAt < MISSION_HOLD_S ? indirectElevation(view.missionRange) : 0;
    for (const w of u.weapons) {
      const k = w.spec.kind;
      if ((k !== 'gun' && k !== 'autocannon' && k !== 'aagun') || w.targetId < 0) continue;
      const t = sim.units.get(w.targetId);
      if (!t || !t.alive) continue;
      const dist = Math.hypot(t.x - u.x, t.z - u.z);
      const tgtY = t.isAir ? t.y : t.y + t.spec.size.hullH * 0.6;
      return directElevation(tgtY - (u.y + u.spec.size.hullH), dist, k === 'aagun' ? 60 : 20);
    }
    return 0;
  }

  /** Called with the tick's events before they are cleared: shots recoil the shooter's gun and hull. */
  handleEvents(events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.t !== 'shot') continue;
      const v = this.views.get(e.unitId);
      if (!v || v.isAir || v.wreck) continue;
      if (e.kind === 'mortar' || e.kind === 'howitzer' || e.kind === 'mlrs') v.missionAt = Math.max(this.lastTime, 0);
      const r = recoilFor(e.kind);
      if (!r) continue;
      v.recoilT = 0;
      v.recoilPeak = r.slide;
      v.suspPitch.vel -= r.kick;
    }
  }

  /** Helicopter: rotor spin-up and spin-down, bank into turns, pitch from speed and acceleration. */
  private placeHeli(u: Unit, view: View, heading: number, dt: number, simDt: number, simStalled: boolean): void {
    if (view.wasHidden) {
      view.wasHidden = false;
      view.lastSpeed = u.speed;
      view.lastSimH = u.heading;
      view.accel = 0;
      view.yawRate = 0;
      view.stanceInit = false;
    }
    if (simStalled) {
      view.accel = 0;
      view.yawRate = 0;
    } else if (simDt > 0) {
      let simDh = u.heading - view.lastSimH;
      if (simDh > Math.PI) simDh -= Math.PI * 2;
      if (simDh < -Math.PI) simDh += Math.PI * 2;
      view.yawRate = simDh / simDt;
      view.accel = (u.speed - view.lastSpeed) / simDt;
      view.lastSpeed = u.speed;
      view.lastSimH = u.heading;
    }
    const pitchT = heliPitchTarget(u.speed, view.accel);
    const rollT = bankTarget(view.yawRate, u.speed);
    if (!view.stanceInit) {
      view.pitch = pitchT;
      view.roll = rollT;
      view.stanceInit = true;
    } else {
      view.pitch = expSmooth(view.pitch, pitchT, dt, 0.5);
      view.roll = expSmooth(view.roll, rollT, dt, 0.5);
    }
    view.root.rotation.set(0, 0, 0);
    this.euler.set(view.pitch, heading, view.roll, 'YXZ');
    view.root.quaternion.setFromEuler(this.euler);
    view.rotorRate = stepRotor(view.rotorRate, rotorSpunUp(u.altitude, u.speed, u.rearmLeft), dt);
    view.rotorAngle = (view.rotorAngle + view.rotorRate * 28 * dt) % (Math.PI * 2000);
    if (!this.animVisible(view.root.position.x, view.root.position.y, view.root.position.z, u.spec.size.l)) return;
    if (view.rotor) view.rotor.rotation.y = view.rotorAngle;
    if (view.glb?.rotor) turnNode(view.glb.rotor, 'y', view.rotorAngle);
    if (view.glb?.tailRotor) turnNode(view.glb.tailRotor, view.glb.tailAxis, view.rotorAngle * (40 / 28));
  }

  private updateJets(sim: Sim): void {
    for (const j of this.jets) j.visible = false;
    for (const s of sim.airstrikes) {
      if (s.y < -100) continue;
      const wantF35 = s.aircraft === 'f35';
      const jet =
        (wantF35 ? this.jets.find((j) => !j.visible && j.userData.side === s.side && j.userData.aircraft === 'f35') : undefined) ??
        this.jets.find((j) => !j.visible && j.userData.side === s.side && !j.userData.aircraft);
      if (!jet) continue;
      jet.visible = true;
      jet.position.set(s.x, s.y, s.z);
      jet.rotation.set(s.shotDown ? 0.4 : 0, Math.atan2(s.dx, s.dz), s.shotDown ? 0.8 : 0, 'YXZ');
    }
  }

  private updateDrones(sim: Sim, alpha: number, time: number): void {
    const aliveIds = new Set<number>();
    for (const d of sim.drones) {
      if (d.done) continue;
      aliveIds.add(d.id);
      let dv = this.droneViews.get(d.id);
      if (!dv) {
        dv = this.createDroneView(d, sim.factions[d.side]);
        this.droneViews.set(d.id, dv);
      }
      const seen = d.side === this.playerSide || d.visibleTo[this.playerSide] || d.shotDown;
      dv.root.visible = seen;
      if (!seen) continue;
      const x = d.prevX + (d.x - d.prevX) * alpha;
      const y = d.prevY + (d.y - d.prevY) * alpha;
      const z = d.prevZ + (d.z - d.prevZ) * alpha;
      const heading = lerpAngle(d.prevHeading, d.heading, alpha);
      dv.root.position.set(x, y, z);
      if (d.shotDown) {
        dv.root.rotation.set(time * 5.5, heading, time * 7.2, 'YXZ');
      } else {
        const pitch =
          (d.kind === 'fpv' || d.kind === 'lancet') && d.phase === 'dive'
            ? 0.65
            : d.kind === 'mission'
              ? 0
              : d.kind === 'lancet'
                ? 0.05
                : 0.16;
        const roll = d.kind === 'mission' && d.phase === 'loiter' ? -0.25 : 0;
        dv.root.rotation.set(pitch, heading, roll, 'YXZ');
        for (let i = 0; i < dv.rotors.length; i++) dv.rotors[i]!.rotation.y = (i % 2 === 0 ? 1 : -1) * time * 58;
        if (dv.prop) dv.prop.rotation.z = time * 65;
      }
    }
    for (const [id, dv] of this.droneViews) {
      if (!aliveIds.has(id)) {
        this.group.remove(dv.root);
        this.droneViews.delete(id);
      }
    }
  }

  private createDroneView(d: Drone, faction: Faction): DroneView {
    const root = new THREE.Group();
    const rotors: THREE.Mesh[] = [];
    let prop: THREE.Mesh | null = null;
    const glb =
      d.kind === 'fpv'
        ? glbDrone('drone_fpv')
        : d.kind === 'lancet'
          ? glbDrone('drone_lancet')
          : d.kind === 'mission' && faction === 'ru'
            ? glbDrone('drone_orlan')
            : null;
    if (glb) {
      root.add(glb);
    } else if (d.kind === 'mission' || d.kind === 'lancet') {
      const m = missionDroneModel(d.side);
      const body = new THREE.Mesh(m.body, this.material);
      root.add(body);
      prop = new THREE.Mesh(m.prop, this.material);
      prop.position.set(...m.propAt);
      body.add(prop);
    } else {
      const m = quadDroneModel(d.side, d.kind === 'fpv');
      const body = new THREE.Mesh(m.body, this.material);
      root.add(body);
      for (const off of m.rotorOffsets) {
        const r = new THREE.Mesh(m.rotor, this.material);
        r.position.set(...off);
        body.add(r);
        rotors.push(r);
      }
    }
    this.group.add(root);
    return { root, rotors, prop };
  }
}


export function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
