// A soft dark patch under a vehicle for the presets without shadow maps, so it does not look as if
// it floats. One texture, one material; vehicles share a single instanced mesh.

import * as THREE from 'three';
import { isHeatInstalled } from './heat';

let material: THREE.MeshBasicMaterial | null = null;

export function blobMaterial(): THREE.MeshBasicMaterial {
  if (material) return material;
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // rounded rectangle: solid in the middle, fading out towards the rim
      const u = Math.max(0, Math.abs((x + 0.5) / S - 0.5) * 2 - 0.45) / 0.55;
      const v = Math.max(0, Math.abs((y + 0.5) / S - 0.5) * 2 - 0.45) / 0.55;
      const d = Math.max(0, 1 - Math.hypot(u, v));
      data[(y * S + x) * 4 + 3] = Math.round(255 * d * d * (3 - 2 * d));
    }
  }
  const map = new THREE.DataTexture(data, S, S);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  material = new THREE.MeshBasicMaterial({
    color: 0x000000, map, transparent: true, opacity: 0.62, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  });
  if (isHeatInstalled()) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        '#include <fog_fragment>\n  if (tkHeat.x > 0.5) discard;',
      );
    };
    material.customProgramCacheKey = () => 'blob-heat';
  }
  return material;
}

/** Flat patch for a model `w` x `l` metres (x, z), in the model's own space. */
export function blobGeometry(w: number, l: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(w * 1.5, l * 1.3).rotateX(-Math.PI / 2).translate(0, 0.07, 0);
}

const CAPACITY = 256;

/** The patches of all moving vehicles, rebuilt every frame. */
export class ContactShadows {
  readonly mesh = new THREE.InstancedMesh(blobGeometry(1, 1), blobMaterial(), CAPACITY);
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();
  private n = 0;

  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = -1;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  begin(): void {
    this.n = 0;
  }

  add(root: THREE.Object3D, w: number, l: number): void {
    if (this.n >= CAPACITY) return;
    this.mesh.setMatrixAt(this.n++, this.m.compose(root.position, root.quaternion, this.s.set(w, 1, l)));
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
