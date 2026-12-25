// Puts the rifle into both hands. The soldier files carry the rifle on its own bone under the right
// hand; it is fitted well in the aiming clips, but in the resting and moving ones it hangs 30-50
// degrees off the left hand. While the clips are baked (infantryModels.ts) the rifle is therefore
// laid through the two palms, using the grip and fore-end points measured in the "aim" clip.

import * as THREE from 'three';
import type { ClipName } from './infantryAnim';

/** Clips in which both hands hold the rifle. The aiming and lying clips are right in the files. */
export const TWO_HANDED: ReadonlySet<ClipName> = new Set<ClipName>(['idle', 'walk', 'run', 'sprint', 'crouch_run', 'crouch_idle', 'turn']);
/** The left hand leaves the rifle in the middle: the hold of the first frame is kept. */
export const HOLD_FIRST: ReadonlySet<ClipName> = new Set<ClipName>(['reload']);

/** wrist to the middle of the palm (m) */
const PALM = 0.08;

export interface RifleGrip {
  /** right palm and left palm in the rifle bone's own space */
  grip: THREE.Vector3;
  foreEnd: THREE.Vector3;
}

export function palmOf(hand: THREE.Object3D, out = new THREE.Vector3()): THREE.Vector3 {
  const elbow = new THREE.Vector3().setFromMatrixPosition(hand.parent!.matrixWorld);
  out.setFromMatrixPosition(hand.matrixWorld);
  return out.addScaledVector(elbow.subVectors(out, elbow).normalize(), PALM);
}

export function measureGrip(rifle: THREE.Matrix4, right: THREE.Vector3, left: THREE.Vector3): RifleGrip {
  const inv = rifle.clone().invert();
  return { grip: right.clone().applyMatrix4(inv), foreEnd: left.clone().applyMatrix4(inv) };
}

/** Turns the rifle about the right palm until its fore-end points at the left palm, and seats the grip in the right one. */
export function holdRifle(rifle: THREE.Matrix4, g: RifleGrip, right: THREE.Vector3, left: THREE.Vector3): THREE.Matrix4 {
  const grip = g.grip.clone().applyMatrix4(rifle);
  const now = g.foreEnd.clone().applyMatrix4(rifle).sub(grip).normalize();
  const want = left.clone().sub(right).normalize();
  const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(now, want));
  return new THREE.Matrix4()
    .makeTranslation(right.x, right.y, right.z)
    .multiply(turn)
    .multiply(new THREE.Matrix4().makeTranslation(-grip.x, -grip.y, -grip.z))
    .multiply(rifle);
}
