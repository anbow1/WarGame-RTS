// Żelazna Kurtyna — modern RTS. Boot: menu → battlefield generation → renderer and scenery →
// opening forces → fixed-step simulation (SIM_HZ, ×1–×4 speed) with interpolated rendering.

import { type Faction, FACTION_NAME, factionSide, type Side, SIM_DT, SPEC, START_FORCE, type UnitKey } from './config';
import { GameMap } from './map/gameMap';
import { Effects } from './render/effects';
import { loadUnitModels } from './render/glbModels';
import { makeGroundCanvas } from './render/groundColor';
import { RTS_QUALITY, RtsScene } from './render/scene';
import { BattleSound } from './render/sound';
import { TerrainView } from './render/terrainView';
import { UnitView } from './render/unitView';
import { unitModel } from './render/unitModels';
import { WorldView } from './render/worldView';
import { AiCommander } from './sim/ai';
import { loadGame, readSave, type SaveData, saveGame, storeSave } from './sim/save';
import { Sim } from './sim/sim';
import { RtsCamera } from './ui/camera';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
import { Overlay, ScreenCache } from './ui/overlay';
import { TouchInput } from './ui/touch';

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

const SPEEDS = [1, 2, 3, 4];

const status = $('status');
const startBtn = $<HTMLButtonElement>('btn-start');
const loadBtn = $<HTMLButtonElement>('btn-load-start');
/** set before a reload that should open the saved game */
const LOAD_FLAG = 'zelazna-kurtyna-load';

// audio may only start inside a click: the start button, or the first click after a reload
const sound = new BattleSound();
window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

const factionSel = $<HTMLSelectElement>('set-faction');
const enemyFactionSel = $<HTMLSelectElement>('set-enemy-faction');
const enemyFactionWrap = $('wrap-enemy-faction');
const syncFactionMenu = () => {
  enemyFactionWrap.style.display = factionSel.value === 'ru' ? '' : 'none';
};
factionSel.onchange = syncFactionMenu;
syncFactionMenu();

function describeSave(d: SaveData): string {
  const t = Math.floor(Number(d.sim.time));
  const when = new Date(d.meta.savedAt).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
  const playerFaction = d.meta.factions[d.meta.side];
  return `${FACTION_NAME[playerFaction]}, ${Math.floor(t / 60)} min bitwy — zapisano ${when}`;
}

function launch(saved: SaveData | null): void {
  startBtn.disabled = true;
  loadBtn.disabled = true;
  sound.unlock();
  start(saved).catch((e: unknown) => {
    console.error(e);
    status.textContent = `Błąd: ${e instanceof Error ? e.message : String(e)}`;
    startBtn.disabled = false;
    loadBtn.disabled = false;
  });
}

startBtn.onclick = () => launch(null);
const existing = readSave();
if (existing) {
  loadBtn.style.display = '';
  loadBtn.title = describeSave(existing);
  loadBtn.textContent = `Wczytaj grę (${describeSave(existing)})`;
  loadBtn.onclick = () => launch(readSave());
}
if (sessionStorage.getItem(LOAD_FLAG)) {
  sessionStorage.removeItem(LOAD_FLAG);
  const save = readSave();
  if (save) launch(save);
}

async function start(saved: SaveData | null): Promise<void> {
  let side: Side;
  let factions: [Faction, Faction];
  if (saved) {
    side = saved.meta.side;
    factions = saved.meta.factions;
  } else {
    const playerFaction = factionSel.value as Faction;
    side = factionSide(playerFaction);
    factions = playerFaction === 'ru'
      ? [enemyFactionSel.value === 'nato' ? 'nato' : 'pl', 'ru']
      : [playerFaction, 'ru'];
  }
  const difficulty = saved ? saved.meta.difficulty : Number($<HTMLSelectElement>('set-diff').value);
  const quality = RTS_QUALITY[$<HTMLSelectElement>('set-quality').value === 'low' ? 'low' : 'high'];
  const seed = saved ? saved.meta.seed : Math.max(1, Math.floor(Number($<HTMLInputElement>('set-seed').value) || 2025));

  status.textContent = 'Generowanie pola walki…';
  await nextFrame();
  const map = new GameMap(seed);
  status.textContent = 'Malowanie terenu…';
  await nextFrame();
  const ground = makeGroundCanvas(map);
  status.textContent = 'Sadzenie lasów, budowa wsi…';
  await nextFrame();
  status.textContent = 'Wczytywanie modeli…';
  await nextFrame();
  const view = new RtsScene($<HTMLCanvasElement>('view'), quality);
  // glTF models from public/models/rts, fitted to the length of the box models; the renderer
  // picks the KTX2 texture format, so this runs once the scene exists and before units are drawn
  const keys = Object.keys(SPEC);
  const models = await loadUnitModels(view.renderer, (k) => {
    const g = unitModel(k as UnitKey, SPEC[k as UnitKey].side).hull;
    g.computeBoundingBox();
    return g.boundingBox!.max.z - g.boundingBox!.min.z;
  }, keys, view.scene);
  if (models > 0) console.info(`modele glTF: ${models}`);
  const terrain = new TerrainView(map, ground);
  const world = new WorldView(map, quality);
  const effects = new Effects(quality === RTS_QUALITY.high);
  const units = new UnitView(side, effects);
  view.scene.add(terrain.group, world.group, units.group, effects.group);

  const enemy = (1 - side) as Side;
  let sim: Sim;
  let ai: AiCommander;
  if (saved) {
    status.textContent = 'Wczytywanie zapisu…';
    await nextFrame();
    ({ sim, ai } = loadGame(saved, map));
  } else {
    sim = new Sim(map, seed * 31 + 7, factions);
    for (const s of [0, 1] as Side[]) START_FORCE[factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    ai = new AiCommander(enemy, difficulty);
  }

  const cam = new RtsCamera(map);
  if (saved) {
    const c = saved.meta.camera;
    cam.lookAt(c.tx, c.tz);
    cam.dist = c.dist;
    cam.yaw = c.yaw;
    cam.tilt = c.tilt;
  } else {
    // open on the player's first column, on its entry road
    const firstEntry = map.entries.filter((e) => e.side === side)[0]!;
    const opening = map.alongEntryRoad(firstEntry, 450);
    cam.lookAt(opening.x, opening.z);
    cam.yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2;
    cam.dist = 900;
  }

  const screen = new ScreenCache();
  const overlay = new Overlay($<HTMLCanvasElement>('overlay'), screen, side);
  const controls = new Controls(view.canvas, sim, cam, view.camera, screen, side);
  const hud = new Hud(sim, controls, cam, side, ground);
  new TouchInput(view.canvas, controls, cam);

  let paused = false;
  let menuOpen = false;
  let speedIdx = 0;
  controls.onPause = () => (paused = !paused);
  const igStatus = $('ig-status');
  const setMenu = (open: boolean) => {
    menuOpen = open;
    $('ingame').style.display = open ? '' : 'none';
    igStatus.textContent = '';
    const save = readSave();
    $('ingame-info').textContent = save ? `Zapis: ${describeSave(save)}` : 'Brak zapisu.';
    $<HTMLButtonElement>('ig-load').disabled = !save;
  };
  controls.onMenu = () => setMenu(!menuOpen);
  $('btn-menu').onclick = () => setMenu(!menuOpen);
  $('ig-resume').onclick = () => setMenu(false);
  $('ig-save').onclick = () => {
    const data = saveGame(sim, ai, {
      seed, side, factions, difficulty, savedAt: Date.now(),
      camera: { tx: cam.tx, tz: cam.tz, dist: cam.dist, yaw: cam.yaw, tilt: cam.tilt },
    });
    igStatus.textContent = storeSave(data) ? 'Zapisano' : 'Przeglądarka nie przyjęła zapisu';
    const save = readSave();
    $('ingame-info').textContent = save ? `Zapis: ${describeSave(save)}` : '';
    $<HTMLButtonElement>('ig-load').disabled = !save;
  };
  $('ig-load').onclick = () => {
    sessionStorage.setItem(LOAD_FLAG, '1');
    location.reload();
  };
  $('ig-restart').onclick = () => location.reload();
  $<HTMLSelectElement>('ig-volume').onchange = (e) => sound.setVolume(Number((e.target as HTMLSelectElement).value));
  controls.onSpeed = (d) => (speedIdx = Math.max(0, Math.min(SPEEDS.length - 1, speedIdx + d)));
  window.addEventListener('resize', () => {
    view.resize();
    overlay.resize();
    effects.setViewport(window.innerHeight, view.camera.fov);
  });
  effects.setViewport(window.innerHeight, view.camera.fov);

  // compile every material before the first frame of play
  cam.apply(view.camera);
  view.renderer.compile(view.scene, view.camera);
  $('menu').style.display = 'none';
  $('hud').style.display = '';
  hud.log(`Dowodzisz siłami: ${FACTION_NAME[factions[side]]}. Zdobądź i utrzymaj punkty kontrolne.`);

  let last = performance.now();
  let acc = 0;
  let ended = false;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    controls.update(dt);
    if (!paused && !menuOpen && sim.winner < 0) {
      acc += dt * SPEEDS[speedIdx]!;
      let steps = 0;
      while (acc >= SIM_DT && steps < 12) {
        sim.step();
        ai.update(sim);
        acc -= SIM_DT;
        steps++;
      }
      if (steps === 12) acc = 0;
    }
    const alpha = paused || menuOpen ? 1 : Math.min(1, acc / SIM_DT);
    for (const e of sim.events) if (e.t === 'message' && e.side === side) hud.log(e.text);
    effects.handle(sim, sim.events);
    sound.handle(sim.events, cam.tx, cam.tz, view.camera.position.y - cam.ty);
    sound.updateDroneBuzz(sim.drones, view.camera.position.x, view.camera.position.y, view.camera.position.z);
    sim.events.length = 0;

    cam.apply(view.camera);
    view.followTarget(cam.tx, cam.ty, cam.tz, cam.dist);
    terrain.update(view.camera.position);
    world.update(view.camera.position, cam.dist);
    units.update(sim, alpha, now / 1000, view.camera.position);
    effects.update(sim, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!, alpha);
    view.render();

    screen.update(sim, view.camera, alpha);
    overlay.draw(sim, view.camera, controls, cam.dist);
    hud.update(SPEEDS[speedIdx]!, paused || menuOpen);

    if (sim.winner >= 0 && !ended) {
      ended = true;
      const won = sim.winner === side;
      $('end-title').textContent = won ? 'Zwycięstwo' : 'Porażka';
      const me = sim.sides[side];
      const them = sim.sides[enemy];
      $('end-stats').innerHTML = `Czas bitwy: ${Math.floor(sim.time / 60)} min<br>Zniszczone jednostki wroga: <b>${me.kills}</b><br>Własne straty: <b>${me.losses}</b><br>Punkty zwycięstwa: ${Math.floor(me.victory)} : ${Math.floor(them.victory)}`;
      setTimeout(() => ($('end').style.display = ''), 2500);
    }
  };
  requestAnimationFrame(loop);
  (window as unknown as { __rts: unknown }).__rts = { sim, cam, controls, view, ai };
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
