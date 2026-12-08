import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneTrackMaterials, fitModel, glbDrone, normaliseMaterials } from '../src/rts/render/glbModels';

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

  it('clamps metalness without an environment map and keeps metalnessMap', () => {
    const tex = new THREE.Texture();
    const std = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, metalnessMap: tex });
    const phys = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.8 });
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(), std), new THREE.Mesh(new THREE.BoxGeometry(), phys));

    normaliseMaterials(g, { albedo: 0.3, hasEnv: false });
    const m0 = (g.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const m1 = (g.children[1] as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(m0).not.toBe(std);
    expect(m0.metalness).toBeCloseTo(0.2, 5);
    expect(m0.metalnessMap).toBe(tex);
    expect(m1.metalness).toBeCloseTo(0.2, 5);
    expect(std.metalness).toBeCloseTo(0.9, 5);

    const gEnv = new THREE.Group();
    gEnv.add(new THREE.Mesh(new THREE.BoxGeometry(), std));
    normaliseMaterials(gEnv, { albedo: 0.3, hasEnv: true });
    expect(((gEnv.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.9, 5);
  });

  it('brightens dark models towards 0.22 albedo once per shared material and supports bright override', () => {
    const shared = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.5, 0.5, 0.5) });
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(), shared), new THREE.Mesh(new THREE.BoxGeometry(), shared));

    const k = normaliseMaterials(g, { albedo: 0.055, hasEnv: true });
    expect(k).toBeCloseTo(2.5, 5);
    const matA = (g.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const matB = (g.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(matA).toBe(matB);
    expect(matA).not.toBe(shared);
    expect(matA.color.r).toBeCloseTo(1.25, 5);
    expect(shared.color.r).toBeCloseTo(0.5, 5);

    // never darkens bright models
    const brightMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.8, 0.8, 0.8) });
    const gBright = new THREE.Group();
    gBright.add(new THREE.Mesh(new THREE.BoxGeometry(), brightMat));
    expect(normaliseMaterials(gBright, { albedo: 0.5, hasEnv: true })).toBe(1);
    expect(((gBright.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.r).toBeCloseTo(0.8, 5);

    // estimates albedo with unreadable texture (assumed 0.25) and respects bright override
    const ktxMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.4, 0.4, 0.4), map: new THREE.CompressedTexture([], 4, 4) });
    const gKtx = new THREE.Group();
    gKtx.add(new THREE.Mesh(new THREE.BoxGeometry(), ktxMat));
    // estimated albedo = 0.4 * 0.25 = 0.10 -> k = 0.22 / 0.10 = 2.2
    expect(normaliseMaterials(gKtx, { hasEnv: true })).toBeCloseTo(2.2, 5);

    const gOverride = new THREE.Group();
    gOverride.add(new THREE.Mesh(new THREE.BoxGeometry(), ktxMat));
    expect(normaliseMaterials(gOverride, { hasEnv: true, bright: 3.0 })).toBe(3.0);
    expect(((gOverride.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.r).toBeCloseTo(1.2, 5);

    // the override is not limited to the automatic 2.5 ceiling
    const gHigh = new THREE.Group();
    gHigh.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.1, 0.1, 0.1) })));
    expect(normaliseMaterials(gHigh, { albedo: 0.03, hasEnv: true, bright: 5.7 })).toBe(5.7);
    expect(((gHigh.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.r).toBeCloseTo(0.57, 5);
  });

  it('clones matching track materials and textures per instance with RepeatWrapping', () => {
    const tex = new THREE.Texture();
    const trackMat = new THREE.MeshStandardMaterial({ name: 'TrackR1Mtl', map: tex });
    const hullMat = new THREE.MeshStandardMaterial({ name: 'Base1Mtl', map: tex });
    const template = new THREE.Group();
    template.add(new THREE.Mesh(new THREE.BoxGeometry(), [hullMat, trackMat]));

    const instA = template.clone(true);
    const instB = template.clone(true);
    const tracksA = cloneTrackMaterials(instA);
    const tracksB = cloneTrackMaterials(instB);

    expect(tracksA).toHaveLength(1);
    expect(tracksB).toHaveLength(1);
    expect(tracksA[0]).not.toBe(tex);
    expect(tracksA[0]).not.toBe(tracksB[0]);
    expect(tracksA[0]!.wrapS).toBe(THREE.RepeatWrapping);
    expect(tracksA[0]!.wrapT).toBe(THREE.RepeatWrapping);

    const matsA = (instA.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial[];
    const matsB = (instB.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial[];
    expect(matsA[0]).toBe(hullMat);
    expect(matsA[1]).not.toBe(trackMat);
    expect(matsA[1]).not.toBe(matsB[1]);
    expect(matsA[1]!.map).toBe(tracksA[0]);
  });

  it('ships drone GLBs within triangle budgets and lists them in models.json', () => {
    const modelsDir = new URL('../public/models/rts/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('models.json', modelsDir), 'utf8')) as Record<
      string,
      { file?: string; rotY?: number; length?: number; scale?: number }
    >;

    const expected: Array<{ key: 'drone_orlan' | 'drone_fpv' | 'drone_lancet'; file: string; maxTris: number }> = [
      { key: 'drone_orlan', file: 'drone_orlan.glb', maxTris: 3000 },
      { key: 'drone_fpv', file: 'drone_fpv.glb', maxTris: 2000 },
      { key: 'drone_lancet', file: 'drone_lancet.glb', maxTris: 3000 },
    ];

    for (const { key, file, maxTris } of expected) {
      expect(manifest[key]?.file).toBe(file);
      expect(existsSync(new URL(file, modelsDir))).toBe(true);

      const sidecarUrl = new URL(file.replace(/\.glb$/, '.json'), modelsDir);
      expect(existsSync(sidecarUrl)).toBe(true);
      const sidecar = JSON.parse(readFileSync(sidecarUrl, 'utf8')) as {
        source: string;
        size: [number, number, number];
        triangles: number;
      };
      expect(sidecar.source).toBeTruthy();
      expect(sidecar.size).toHaveLength(3);
      expect(sidecar.triangles).toBeGreaterThan(0);
      expect(sidecar.triangles).toBeLessThanOrEqual(maxTris);
      expect(glbDrone(key)).toBeNull();
    }
  });
});
