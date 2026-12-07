import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitModel } from '../src/rts/render/glbModels';

describe('glTF unit models', () => {
  it('fit to the unit length, face +z and stand on the ground', () => {
    // a 400 × 150 × 200 cm box, long along x, floating 1 m up
    const scene = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(400, 150, 200));
    mesh.position.set(30, 175, -20);
    scene.add(mesh);
    const holder = fitModel(scene, { file: 'x.glb', rotY: 90 }, 6.5);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(6.5, 3);
    expect(size.x).toBeCloseTo(3.25, 3);
    expect(box.min.y).toBeCloseTo(0, 3);
    expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 3);
    expect((box.min.z + box.max.z) / 2).toBeCloseTo(0, 3);
  });

  it('keeps an explicit scale and lift', () => {
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1, 5)));
    const holder = fitModel(scene, { file: 'x.glb', scale: 2, y: 0.5 }, 99);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    expect(box.getSize(new THREE.Vector3()).z).toBeCloseTo(10, 3);
    expect(box.min.y).toBeCloseTo(0.5, 3);
  });
});
