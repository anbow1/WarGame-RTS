import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';

/** The soldier without its pictures, which cannot be decoded outside a browser. */
async function soldier(file: string): Promise<GLTF> {
  const src = Uint8Array.from(atob(readFileSync(`public/models/rts/${file}.glb`, 'base64')), (c) => c.charCodeAt(0));
  const len = new DataView(src.buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(src.subarray(20, 20 + len)));
  for (const k of ['images', 'textures', 'samplers', 'materials']) delete json[k];
  for (const m of json.meshes) for (const p of m.primitives) delete p.material;
  // the text only gets shorter, so it is put back into the same place, filled up with spaces
  src.fill(0x20, 20, 20 + len);
  src.set(new TextEncoder().encode(JSON.stringify(json)), 20);
  return new GLTFLoader().parseAsync(src.buffer, '');
}

const BOTH_HANDS = ['aim', 'idle', 'walk', 'run', 'sprint', 'crouch_run', 'crouch_idle', 'turn', 'fire', 'run_fire', 'fire_kneel', 'fire_prone', 'prone_idle', 'crawl'];

describe.each(['inf_pl', 'inf_ru', 'inf_us'])('hands on the rifle: %s', (file) => {
  it('stay in the same place on the rifle in every clip', async () => {
    const gltf = await soldier(file);
    const bone = (n: string) => gltf.scene.getObjectByName(n)!;
    const rifle = bone('Rifle');
    const hands = [bone('mixamorigRightHand'), bone('mixamorigLeftHand')];
    const mixer = new THREE.AnimationMixer(gltf.scene);
    const inRifle = (clip: string, share: number) => {
      const c = gltf.animations.find((a) => a.name === clip)!;
      mixer.stopAllAction();
      mixer.clipAction(c).play();
      mixer.setTime(c.duration * share);
      gltf.scene.updateMatrixWorld(true);
      const inv = rifle.matrixWorld.clone().invert();
      return hands.map((h) => new THREE.Vector3().setFromMatrixPosition(h.matrixWorld).applyMatrix4(inv));
    };
    const [, left] = inRifle('aim', 0.4);
    for (const clip of BOTH_HANDS)
      for (const share of [0, 0.23, 0.5, 0.81]) {
        const [r, l] = inRifle(clip, share);
        expect(l!.distanceTo(left!), `${clip} ${share}`).toBeLessThan(0.012);
        // a hand's length apart from the hand guard, both behind the muzzle and not on the magazine
        expect(l!.distanceTo(r!)).toBeGreaterThan(0.2);
      }
  });
});
