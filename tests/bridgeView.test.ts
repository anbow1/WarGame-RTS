import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WATER_LEVEL_M } from '../src/rts/config';
import type { GameMap } from '../src/rts/map/gameMap';
import { BridgeView } from '../src/rts/render/bridgeView';

function makeBridgeTemplate(): THREE.Group {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(10, 1, 50);
  const mat = new THREE.MeshStandardMaterial({ color: 0x808080 });
  for (const name of ['intact', 'damaged', 'destroyed'] as const) {
    const child = new THREE.Group();
    child.name = name;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    child.add(mesh);
    root.add(child);
  }
  return root;
}

describe('BridgeView', () => {
  it('places one scaled holder per bridge and switches state visibility', () => {
    const template = makeBridgeTemplate();
    const b0 = { ax: -25, az: 0, bx: 25, bz: 0, deckY: WATER_LEVEL_M + 2.6 };
    const b1 = { ax: 100, az: -40, bx: 140, bz: 20, deckY: WATER_LEVEL_M + 2.6 };
    const fakeMap = { bridges: [b0, b1] } as unknown as GameMap;

    const view = new BridgeView(fakeMap, template);

    expect(view.group.children).toHaveLength(2);

    const h0 = view.group.children[0]!;
    expect(h0.position.x).toBeCloseTo(0, 5);
    expect(h0.position.y).toBeCloseTo(WATER_LEVEL_M + 2.6, 5);
    expect(h0.position.z).toBeCloseTo(0, 5);
    expect(h0.rotation.y).toBeCloseTo(Math.atan2(50, 0), 5);
    expect(h0.scale.x).toBe(1);
    expect(h0.scale.y).toBe(1);
    expect(h0.scale.z).toBeCloseTo(1, 5);

    const h1 = view.group.children[1]!;
    const len1 = Math.hypot(b1.bx - b1.ax, b1.bz - b1.az);
    expect(h1.position.x).toBeCloseTo(120, 5);
    expect(h1.position.y).toBeCloseTo(WATER_LEVEL_M + 2.6, 5);
    expect(h1.position.z).toBeCloseTo(-10, 5);
    expect(h1.rotation.y).toBeCloseTo(Math.atan2(b1.bx - b1.ax, b1.bz - b1.az), 5);
    expect(h1.scale.x).toBe(1);
    expect(h1.scale.y).toBe(1);
    expect(h1.scale.z).toBeCloseTo(len1 / 50, 5);

    // Only intact is visible initially
    for (const holder of view.group.children) {
      expect(holder.getObjectByName('intact')?.visible).toBe(true);
      expect(holder.getObjectByName('damaged')?.visible).toBe(false);
      expect(holder.getObjectByName('destroyed')?.visible).toBe(false);
    }

    // setState switches visibility on target bridge only
    view.setState(0, 'damaged');
    expect(h0.getObjectByName('intact')?.visible).toBe(false);
    expect(h0.getObjectByName('damaged')?.visible).toBe(true);
    expect(h0.getObjectByName('destroyed')?.visible).toBe(false);
    expect(h1.getObjectByName('intact')?.visible).toBe(true);

    view.setState(1, 'destroyed');
    expect(h1.getObjectByName('intact')?.visible).toBe(false);
    expect(h1.getObjectByName('damaged')?.visible).toBe(false);
    expect(h1.getObjectByName('destroyed')?.visible).toBe(true);

    // setShadows toggles castShadow on bridge meshes
    view.setShadows(false);
    view.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) expect(o.castShadow).toBe(false);
    });
    view.setShadows(true);
    view.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) expect(o.castShadow).toBe(true);
    });
  });
});
