// Dev-only paint lineup. Loads every vehicle model through the game's own loader (loadUnitModels ->
// normaliseMaterials) under the game's own scene lights, renders each from one fixed 3/4 view and
// measures the mean rendered colour. Driven by tools/paint/lineup.mjs (headless Chrome), which saves
// the sheets and the table. Serve with `npx vite --port 5199` and open /tools/paint/lineup.html.
import * as THREE from 'three';
import { RtsScene, RTS_QUALITY } from '../../src/rts/render/scene';
import { loadUnitModels, glbInstance, glbJet } from '../../src/rts/render/glbModels';
import { SPEC } from '../../src/rts/config';

const GROUPS: Record<string, string[]> = {
  US: ['m1a2', 'm2a4', 'fmtv', 'hemtt', 'mshorad', 'm1129', 'paladin', 'himars', 'ah64', 'jet_west'],
  PL: ['k2', 'm1a2pl', 'borsuk', 'rosomak', 'jelcz', 'jelczS', 'rak', 'krab', 'homar', 'poprad', 'narew'],
  RU: ['t90m', 't72b3m', 'bmp2m', 'bmp3', 'kamaz', 'kamazS', 'pancyr', 'chosta', 'msta', 'tornado', 'ka52', 'mi28', 'jet_east'],
};
const W = 420;
const H = 260;
const COLS = 3;
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

const canvas = document.getElementById('view') as HTMLCanvasElement;
const view = new RtsScene(canvas, RTS_QUALITY.low);
view.renderer.shadowMap.enabled = false;
view.sun.castShadow = false;
view.renderer.setPixelRatio(1);
view.renderer.setSize(W, H, false);
view.camera.aspect = W / H;
view.camera.updateProjectionMatrix();
view.scene.fog = null;
view.scene.background = new THREE.Color(0xff00ff);
view.sun.position.copy(view.sunDir).multiplyScalar(200);
view.sun.target.position.set(0, 0, 0);

const gainOf = (o: THREE.Object3D): number => {
  let g = 1;
  o.traverse((c) => { if (typeof c.userData.gain === 'number') g = c.userData.gain; });
  return g;
};
const keys = [...Object.keys(SPEC), 'jet_west', 'jet_east'];
await loadUnitModels(view.renderer, () => 8, keys, view.scene);

const read = document.createElement('canvas');
read.width = W;
read.height = H;
const rctx = read.getContext('2d', { willReadFrequently: true })!;

interface Row { gain: number; key: string; group: string; lum: number; r: number; g: number; b: number; srgb: string; px: number }
const rows: Row[] = [];
const sheets: Record<string, string> = {};

for (const [group, list] of Object.entries(GROUPS)) {
  const rowsN = Math.ceil(list.length / COLS);
  const sheet = document.createElement('canvas');
  sheet.width = W * COLS;
  sheet.height = (H + 4) * rowsN;
  const sctx = sheet.getContext('2d')!;
  sctx.fillStyle = '#556';
  sctx.fillRect(0, 0, sheet.width, sheet.height);
  list.forEach((key, i) => {
    let obj: THREE.Object3D | null = null;
    if (key.startsWith('jet_')) obj = glbJet(key === 'jet_west' ? 0 : 1);
    else obj = glbInstance(key)?.root ?? null;
    const x = (i % COLS) * W;
    const y = Math.floor(i / COLS) * (H + 4);
    if (!obj) {
      sctx.fillStyle = '#fff';
      sctx.fillText(`${key}: NO MODEL`, x + 8, y + 20);
      return;
    }
    view.scene.add(obj);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const sph = box.getBoundingSphere(new THREE.Sphere());
    const dir = new THREE.Vector3(-0.8, 0.55, 1).normalize();
    const dist = (sph.radius / Math.sin((view.camera.fov * Math.PI) / 360)) * 0.7;
    view.camera.position.copy(sph.center).addScaledVector(dir, dist);
    view.camera.lookAt(sph.center);
    view.camera.updateMatrixWorld(true);
    view.renderer.render(view.scene, view.camera);
    rctx.drawImage(canvas, 0, 0);
    view.scene.remove(obj);
    const d = rctx.getImageData(0, 0, W, H).data;
    let sr = 0, sg = 0, sb = 0, n = 0, qr = 0, qg = 0, qb = 0;
    for (let p = 0; p < d.length; p += 4) {
      if (Math.abs(d[p] - 255) + d[p + 1] + Math.abs(d[p + 2] - 255) < 90) continue; // background
      sr += lin(d[p] / 255); sg += lin(d[p + 1] / 255); sb += lin(d[p + 2] / 255);
      qr += d[p]; qg += d[p + 1]; qb += d[p + 2];
      n++;
    }
    const r = sr / n, g = sg / n, b = sb / n;
    rows.push({
      gain: gainOf(obj), key, group, r, g, b, lum: 0.2126 * r + 0.7152 * g + 0.0722 * b,
      srgb: [qr, qg, qb].map((v) => Math.round(v / n)).join(','), px: n,
    });
    sctx.drawImage(canvas, x, y);
    sctx.fillStyle = 'rgba(0,0,0,0.6)';
    sctx.fillRect(x, y, 230, 16);
    sctx.fillStyle = '#fff';
    sctx.font = '12px monospace';
    sctx.fillText(`${key} L=${rows[rows.length - 1].lum.toFixed(3)} k=${rows[rows.length - 1].gain.toFixed(2)}`, x + 4, y + 12);
  });
  sheets[group] = sheet.toDataURL('image/jpeg', 0.85);
}
(window as unknown as { LINEUP: unknown }).LINEUP = { rows, sheets };
document.getElementById('out')!.textContent = 'done ' + rows.length;
