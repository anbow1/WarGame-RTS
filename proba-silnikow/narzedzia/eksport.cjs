// Exports one village of the game map and a recorded battle for the engine trials (Godot, Unity).
//   npx vite --port 5202   (in the repository)
//   node proba-silnikow/narzedzia/eksport.cjs
// Coordinates are those of the game (three.js): metres, y up, right-handed, a unit's front is +z.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '..', 'dane');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } }); p.setDefaultTimeout(170000);
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  p.on('console', (m) => { if (/^EX|error/i.test(m.text()) || m.type() === 'error') console.log(m.text().slice(0, 300)); });
  await p.exposeFunction('saveFile', (n, b64) => { fs.mkdirSync(path.dirname(path.join(OUT, n)), { recursive: true }); fs.writeFileSync(path.join(OUT, n), Buffer.from(b64, 'base64')); });
  await p.goto('http://localhost:5202/'); await p.selectOption('#set-quality', 'ultra'); await p.click('#btn-training'); await p.click('#btn-briefing-start');
  await p.waitForFunction(() => window.__rts); await p.waitForTimeout(3000);
  const step = process.argv[2] || 'all';
  await p.evaluate(async (step) => {
    const say = (...a) => console.log('EX', ...a);
    const src = await (await fetch('/src/rts/render/infantryModels.ts')).text();
    const THREE = await import(src.match(/from "([^"]*three\.js[^"]*)"/)[1]);
    const r = __rts, map = r.sim.map; r.sim.paused = true; r.view.render = () => {};
    const b64 = (buf) => { const u = new Uint8Array(buf.buffer ?? buf, buf.byteOffset ?? 0, buf.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
    const save = (n, buf) => saveFile(n, b64(buf)); const json = (n, o) => save(n, new TextEncoder().encode(JSON.stringify(o)));
    const site = map.settlements.find((s) => s.name === 'Wólka'); const C = [Math.round(site.x), Math.round(site.z)], HALF = 768;
    const near = (x, z, pad = 0) => Math.abs(x - C[0]) < HALF + pad && Math.abs(z - C[1]) < HALF + pad;
    say('wieś', C, map.buildings.filter((q) => near(q.x, q.z)).length);

    if (step === 'all' || step === 'mapa' || step === 'dal') {
      if (step !== 'dal') await save('wysokosci.f32', map.heights);
      const cv = (await import('/src/rts/render/groundColor.ts')).makeGroundCanvas(map);
      const jpg = async (c, q, t = 'image/jpeg') => new Uint8Array(await (await new Promise((f) => c.toBlob(f, t, q))).arrayBuffer());
      if (step !== 'dal') await save('kolor_calosc.jpg', await jpg(cv, 0.92));
      // ground colour near the village: the game's own terrain shader photographed from above in even light
      const R = r.view.renderer, terr = []; let tgroup = null;
      r.view.scene.traverse((o) => { if (o.isMesh && o.material.userData?.__extraUniforms && o.material.roughness === 1) { terr.push(o); tgroup = o.parent; } });
      say('teren', terr.length);
      const sc = new THREE.Scene(); sc.add(new THREE.AmbientLight(0xffffff, Math.PI)); const par = tgroup.parent; sc.add(tgroup); const mat = terr[0].material; const env = mat.envMapIntensity; mat.envMapIntensity = 0;
      const vis = terr.map((m) => m.visible);
      const N = 2048, T = 4; const rt = new THREE.WebGLRenderTarget(N, N, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace }); const px = new Uint8Array(N * N * 4);
      const big = document.createElement('canvas'); big.width = big.height = N * 2;
      const tm = R.toneMapping; R.toneMapping = THREE.NoToneMapping; const sh = R.shadowMap.enabled; R.shadowMap.enabled = false;
      // the village at 0.19 m a pixel, then the whole map at 1 m a pixel
      for (const [nazwa, C0, H0] of [...(step === 'dal' ? [] : [['ziemia', C, HALF]]), ['dal', [0, 0], 4096]]) for (let q = 0; q < 4; q++) { const S = (H0 * 2) / T, g = big.getContext('2d');
        for (let k = 0; k < 4; k++) {
          const i = (q % 2) * 2 + (k % 2), j = (q >> 1) * 2 + (k >> 1); const x = C0[0] - H0 + (i + 0.5) * S, z = C0[1] - H0 + (j + 0.5) * S;
          const cam = new THREE.OrthographicCamera(-S / 2, S / 2, S / 2, -S / 2, 1, 900); cam.position.set(x, 260, z); cam.up.set(0, 0, -1); cam.lookAt(x, 0, z); cam.updateMatrixWorld();
          for (const m of terr) m.visible = true;
          R.setRenderTarget(rt); R.clear(); R.render(sc, cam); R.readRenderTargetPixels(rt, 0, 0, N, N, px);
          const im = new ImageData(N, N); for (let y = 0; y < N; y++) im.data.set(px.subarray((N - 1 - y) * N * 4, (N - y) * N * 4), y * N * 4); for (let a = 3; a < im.data.length; a += 4) im.data[a] = 255;
          g.putImageData(im, (k % 2) * N, (k >> 1) * N);
        }
        await save(`${nazwa}_${q}.jpg`, await jpg(big, 0.9));
      }
      R.setRenderTarget(null); R.toneMapping = tm; R.shadowMap.enabled = sh; mat.envMapIntensity = env; par.add(tgroup); terr.forEach((m, i) => (m.visible = vis[i]));
      if (step !== 'dal') await json('mapa.json', { srodek: C, pol: HALF, siatka: 1025, oczko: 8, bok: 8192, woda: 0, domy: map.buildings.filter((q) => near(q.x, q.z)).map((q) => ({ x: q.x, z: q.z, w: q.w, d: q.d, h: q.h, yaw: q.yaw ?? q.rot ?? 0, kind: q.kind })), sun: (await import('/src/rts/render/scene.ts')).SUN_DIR.toArray() });
    }

    if (step === 'all' || step === 'modele') {
      const { GLTFExporter } = await import(src.match(/from "([^"]*)GLTFLoader/)[1] + 'x').catch(() => ({})) ?? {};
      const X = GLTFExporter ?? (await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js')).GLTFExporter;
      const parts = new Map(), scene = new THREE.Scene(), inst = {}, clean = new Map();
      const cleanMat = (m) => { let c = clean.get(m.uuid); if (!c) { c = new THREE.MeshStandardMaterial({ color: m.color, map: m.map, normalMap: m.normalMap ?? null, roughness: m.roughness ?? 0.9, metalness: m.metalness ?? 0, roughnessMap: null, metalnessMap: null, alphaTest: m.alphaTest, transparent: false, side: m.side, vertexColors: m.vertexColors }); c.name = 'm' + clean.size; clean.set(m.uuid, c); } return c; };
      const add = (group, geo, mat, mats, cols) => {
        const key = geo.uuid + mat.uuid; let name = parts.get(key);
        if (!name) { name = `${group}_${parts.size}`; parts.set(key, name); const g = new THREE.BufferGeometry(); for (const a of ['position', 'normal', 'uv', 'color']) if (geo.attributes[a]) { let at = geo.attributes[a]; if (at.isInterleavedBufferAttribute || !(at.array instanceof Float32Array)) { const f = new Float32Array(at.count * at.itemSize); for (let i = 0; i < at.count; i++) for (let k = 0; k < at.itemSize; k++) f[i * at.itemSize + k] = at.getComponent(i, k); at = new THREE.BufferAttribute(f, at.itemSize); } g.setAttribute(a, at.clone()); } if (geo.index) g.setIndex(geo.index.clone());
          if (geo.drawRange.count !== Infinity && geo.index) g.setIndex(Array.from(geo.index.array.slice(geo.drawRange.start, geo.drawRange.start + geo.drawRange.count)));
          const me = new THREE.Mesh(g, cleanMat(mat)); me.name = name; scene.add(me); inst[name] = { grupa: group, m: [], c: [] }; }
        const q = inst[name]; for (const m of mats) q.m.push(...m.map((v) => +v.toFixed(4))); if (cols) q.c.push(...cols.map((v) => +v.toFixed(3)));
      };
      const collect = (group, root, filter) => root.traverse((o) => { if (!o.isInstancedMesh || !o.material || Array.isArray(o.material) || o.renderOrder === -1 || !filter(o)) return; const M = [], K = []; for (let i = 0; i < o.count; i++) { const a = Array.from(o.instanceMatrix.array.slice(i * 16, i * 16 + 16)); if (!near(a[12], a[14])) continue; if (Math.hypot(a[4], a[5], a[6]) < 0.01) continue; M.push(a); if (o.instanceColor) K.push(...o.instanceColor.array.slice(i * 3, i * 3 + 3)); } if (M.length) add(group, o.geometry, o.material, M, o.instanceColor ? K : null); });
      collect('plot', r.farm.group, () => true); collect('auto', r.cars.group, () => true);
      const skip = new Set(); for (const g of [r.farm.group, r.cars.group]) g.traverse((o) => skip.add(o));
      for (let i = 0; i < 60; i++) { let n = 0; r.view.scene.traverse((o) => { if (o.isInstancedMesh && o.userData.plinth) n++; }); if (n) break; await new Promise((f) => setTimeout(f, 1000)); }
      const dbg = {}; r.view.scene.traverse((o) => { if (o.isInstancedMesh && !skip.has(o)) { const k = [o.material.type, !!o.material.alphaTest, o.userData.plinth ? 'plinth' : '', o.count < 400, (o.material.customProgramCacheKey?.() ?? '').slice(0, 40).replace(/\s+/g, ' ')].join('|'); dbg[k] = (dbg[k] ?? 0) + 1; } }); say(JSON.stringify(dbg));
      collect('dom', r.view.scene, (o) => !skip.has(o) && !o.material.alphaTest && o.count < 400 && o.material.isMeshStandardMaterial && !o.material.userData?.__extraUniforms && !/^inf/.test(o.material.customProgramCacheKey?.() ?? '') && !o.geometry.attributes.aAnim && !/rtsWind|rtsLod/.test(o.material.customProgramCacheKey?.() ?? ''));
      // trees and bushes: every level of detail; all trees of the map as compact lists
      const { ForestView } = await import('/src/rts/render/forestView.ts'); const { BushView } = await import('/src/rts/render/bushView.ts');
      const F = new ForestView(map, { treeFull: 160, treeLite: 500, treeDistance: 6000, shadows: true, fill: 0.5 });
      const names = ['swierk1', 'swierk2', 'brzoza'];
      const one = [new THREE.Matrix4().toArray()];
      for (let l = 0; l < 3; l++) { const k = l < 2 ? 0 : 1; for (const lod of ['full', 'lite']) { add(`drzewo_${names[l]}_${lod}_korona`, F.geo[lod][l].crown, F.levels.full[k].crown, one); add(`drzewo_${names[l]}_${lod}_pien`, F.geo[lod][l].trunk, F.levels.full[k].trunk, one); }
        const im = F.far.flatMap((c) => c.meshes).find((m) => m.count && Math.abs(m.geometry.boundingBox?.max.y ?? 0) >= 0 && F.near.some((c) => c.lists[l] && c.lists[l].m[12] === m.instanceMatrix.array[12] && c.lists[l].m[14] === m.instanceMatrix.array[14])); if (im) add(`drzewo_${names[l]}_daleko`, im.geometry, F.farMat, one);
        const out = []; for (const c of F.near) { const d = c.lists[l]; if (!d) continue; for (let i = 0; i < d.n; i++) { const m = d.m.subarray(i * 16, i * 16 + 16); const sx = Math.hypot(m[0], m[1], m[2]), sy = m[5]; out.push(m[12], m[13], m[14], Math.atan2(m[8], m[10]), sx, sy, d.c[i * 3], d.c[i * 3 + 1], d.c[i * 3 + 2]); } }
        await save(`drzewa_${names[l]}.f32`, new Float32Array(out)); say(names[l], out.length / 9); }
      const B = new BushView(map, { distance: 2600, density: 1, shadows: true }); B.group.traverse((o) => { if (!o.isInstancedMesh) return; const lite = B.geos.indexOf(o.geometry) >= 4; const M = [], K = []; for (let i = 0; i < o.count; i++) { const a = Array.from(o.instanceMatrix.array.slice(i * 16, i * 16 + 16)); if (!near(a[12], a[14])) continue; M.push(a); K.push(...o.instanceColor.array.slice(i * 3, i * 3 + 3)); } if (M.length) add(lite ? 'krzak_lite' : 'krzak_full', o.geometry, o.material, M, K); });
      say('części', parts.size, 'domy', Object.values(inst).filter((q) => q.grupa === 'dom').length);
      const fixTex = async (m) => { for (const k of ['map', 'normalMap']) { const t = m[k]; if (!t || (!t.isCompressedTexture && !t.isDataTexture)) continue; const w = t.image.width, h = t.image.height; const rt = new THREE.WebGLRenderTarget(w, h, { colorSpace: t.colorSpace }); const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: t, toneMapped: false, transparent: false, blending: THREE.NoBlending })); const s = new THREE.Scene(); s.add(q); const R = r.view.renderer; R.setRenderTarget(rt); R.setClearColor(0, 0); R.clear(); R.render(s, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)); const px = new Uint8Array(w * h * 4); R.readRenderTargetPixels(rt, 0, 0, w, h, px); R.setRenderTarget(null); const c = document.createElement('canvas'); c.width = w; c.height = h; const im = new ImageData(w, h); im.data.set(px); c.getContext('2d').putImageData(im, 0, 0); const n = new THREE.CanvasTexture(c); n.colorSpace = t.colorSpace; n.wrapS = t.wrapS; n.wrapT = t.wrapT; n.flipY = t.flipY; m[k] = n; } };
      for (const m of clean.values()) await fixTex(m);
      const glb = await new X().parseAsync(scene, { binary: true, onlyVisible: false, maxTextureSize: 2048 }); await save('czesci.glb', new Uint8Array(glb)); await json('uklad.json', inst); say('glb MB', (glb.byteLength / 1e6).toFixed(1));
    }

    if (step === 'all' || step === 'bitwa') {
      const { Sim } = await import('/src/rts/sim/sim.ts'); const O = await import('/src/rts/sim/orders.ts'); const A = await import('/src/rts/render/infantryAnim.ts');
      const s = new Sim(map, 7); s.factions = ['pl', 'ru']; const at = (dx, dz) => [C[0] + dx, C[1] + dz];
      const put = (k, side, dx, dz, h) => s.spawn(k, side, ...at(dx, dz), h);
      const SW = Math.PI * 0.78, NE = -Math.PI * 0.22;
      const w = [put('k2', 0, -430, 400, SW), put('k2', 0, -370, 450, SW), put('k2', 0, -490, 350, SW), put('k2', 0, -310, 500, SW), put('borsuk', 0, -460, 480, SW), put('borsuk', 0, -390, 530, SW)];
      const inf = [put('plInf', 0, -250, 230, SW), put('plInf', 0, -190, 290, SW), put('plInf', 0, -300, 190, SW)];
      const e = [put('t90m', 1, 330, -330, NE), put('t90m', 1, 390, -270, NE), put('t72b3m', 1, 280, -390, NE), put('bmp3', 1, 340, -430, NE), put('bmp3', 1, 430, -350, NE)];
      const ei = [put('ruInf', 1, 60, -60, NE), put('ruInf', 1, 120, 0, NE), put('ruInf', 1, 10, -120, NE)];
      const guns = [put('msta', 1, 2600, -900, NE), put('krab', 0, -850, 1700, SW)];
      for (const u of [...w, ...e]) u.holdFire = true;
      O.orderMove(s, w, ...at(-40, 60), { fast: true }); O.orderMove(s, inf, ...at(-60, 40), { aggressive: true, fast: true });
      O.orderMove(s, e, ...at(70, -60), { fast: true }); O.orderMove(s, ei, ...at(20, 10), { aggressive: true, fast: true });
      const HZ = 10, SECS = 120, units = s.unitList.map((u) => ({ id: u.id, key: u.key, side: u.side, inf: u.isInfantry, men: u.soldiers.length, len: u.spec.size.l })), frames = [], events = [], clips = [];
      const M = await import('/src/rts/render/soldierMind.ts'), minds = new Map(), lying = new Map();
      const clip = (n) => { let i = clips.indexOf(n); if (i < 0) i = clips.push(n) - 1; return i; };
      const dt = (await import('/src/rts/config.ts')).SIM_DT, every = Math.round(1 / HZ / dt); let kills = 0;
      for (let f = 0; f < HZ * SECS; f++) {
        if (f === 260) { for (const u of [...w, ...e]) u.holdFire = false; O.orderMove(s, w.filter((u) => u.alive), ...at(20, 0), { aggressive: true, fast: false }); O.orderMove(s, e.filter((u) => u.alive), ...at(20, -10), { aggressive: true, fast: false }); }
        if (f === 60 || f === 420) { O.orderFireMission(s, [guns[0]], ...at(-120, 120), false); O.orderFireMission(s, [guns[1]], ...at(110, -90), false); }
        if (f === 600) O.orderFireMission(s, [guns[1]], ...at(60, -60), true);
        for (let k = 0; k < every; k++) { s.step(); for (const ev of s.events) { if (ev.t === 'message') continue; const o = { ...ev, at: +s.time.toFixed(2) }; for (const q in o) if (typeof o[q] === 'number') o[q] = +o[q].toFixed(2); if (ev.t === 'death') kills++; events.push(o); } s.events.length = 0; }
        frames.push(units.map((q) => { const u = s.units.get(q.id); if (!u) { const z = frames.at(-1)[units.indexOf(q)].slice(); z[5] = 0; z[6] = 0; return z; } const c = [+u.x.toFixed(2), +map.groundY(u.x, u.z).toFixed(2), +u.z.toFixed(2), +u.heading.toFixed(3), +u.turretYaw.toFixed(3), u.alive ? 1 : 0, +u.speed.toFixed(1)]; if (q.inf) {
          // every man with his own behaviour, as the game draws him; the direction he looks comes after all the men
          const sn = Math.sin(u.heading), cs = Math.cos(u.heading), look = [];
          u.soldiers.forEach((m, i) => {
            const h = ((q.id * 7919 + i * 104729) % 1009) / 1009, id = q.id * 100 + i, g = minds.get(id) ?? M.newMind(h, s.time); minds.set(id, g);
            const live = m.alive && u.alive, d = live ? M.think(g, { time: s.time, dt: 1 / HZ, seed: h, vx: sn * u.speed, vz: cs * u.speed, suppression: u.suppression, sinceFired: s.time - u.firedAt, inCover: true }) : { speed: 0, suppression: 0, sinceFired: 99, look: 0 };
            const a = A.pickInfantryAnim({ alive: live, speed: d.speed, marching: u.marching, suppression: d.suppression, wasProne: lying.get(id) ?? false, inCover: true, sinceFired: d.sinceFired, launcher: false, hash: h, pose: d.pose, kneels: d.kneels }); lying.set(id, a.prone);
            c.push(+(m.ox + g.lagX * cs - g.lagZ * sn).toFixed(2), +(m.oz + g.lagX * sn + g.lagZ * cs).toFixed(2), clip(a.clip), u.garrison >= 0 ? 1 : 0); look.push(+d.look.toFixed(2));
          });
          c.push(...look); } return c; }));
      }
      const kinds = {}; for (const ev of events) kinds[ev.t] = (kinds[ev.t] ?? 0) + 1; say('bitwa', JSON.stringify(kinds), 'straty', kills, JSON.stringify(events.filter((q) => q.t === 'death').map((q) => [q.at, units.find((u) => u.id === q.unitId)?.key])));
      await json('bitwa.json', { hz: HZ, units, clips, frames, events });
    }
  }, step);
  await b.close(); for (const f of fs.readdirSync(OUT)) console.log(f, (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2), 'MB');
})();
