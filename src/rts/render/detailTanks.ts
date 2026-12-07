// Close-up tanks: the detailed West and East tank models of the Tanks game (tracks, road wheels, camouflage
// and a burnt look for wrecks) stand in for the box models near the camera. Built models are kept
// in a pool per style and handed from one unit to another as the camera moves.

import * as THREE from 'three';
import { buildTank, type TankModel, type TankStyle, updateWheels } from '../../game/tankModel';
import type { UnitKey } from '../config';

/** Unit keys drawn with a Tanks model up close, and its style. */
export const DETAIL_TANK: Partial<Record<UnitKey, TankStyle>> = { m1a2: 'west', k2: 'west', m1a2pl: 'west', t90m: 'east', t72b3m: 'east' };

/** Range in metres from the camera within which the detailed model is shown (out at 1.15×). */
export const TANK_DETAIL_RANGE = 330;
const MAX_BUILT = 18;

interface Rest {
  turret: THREE.Vector3;
}

export class TankDetailPool {
  private readonly free: Record<TankStyle, TankModel[]> = { west: [], east: [] };
  private built = 0;

  /** A model for a unit, or null once the pool is spent. */
  acquire(style: TankStyle, seed: number): TankModel | null {
    let m = this.free[style].pop();
    if (!m) {
      if (this.built >= MAX_BUILT) return null;
      m = buildTank(style, seed);
      m.root.userData.rest = { turret: m.turret.position.clone() } satisfies Rest;
      m.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      this.built++;
    }
    m.uniforms.uSeed.value = (seed % 97) / 97;
    m.uniforms.uBurnt.value = 0;
    m.uniforms.uDust.value = 0.35;
    return m;
  }

  release(style: TankStyle, m: TankModel): void {
    m.root.removeFromParent();
    const rest = m.root.userData.rest as Rest;
    m.turret.position.copy(rest.turret);
    m.turret.rotation.set(0, 0, 0);
    this.free[style].push(m);
  }
}

/** Turret, gun and running gear of a detailed tank for this frame. */
export function poseTank(m: TankModel, turretYaw: number, distL: number, distR: number): void {
  m.turret.rotation.y = turretYaw;
  m.gun.rotation.x = -0.03;
  updateWheels(m, distL, distR);
}

/** A burnt-out hulk; after an ammunition fire the turret sits askew on the ring. */
export function wreckTank(m: TankModel, blownTurret: boolean): void {
  m.uniforms.uBurnt.value = 1;
  m.uniforms.uDust.value = 0;
  if (blownTurret) {
    m.turret.position.y += 0.6;
    m.turret.rotation.z = 0.35;
  }
}
