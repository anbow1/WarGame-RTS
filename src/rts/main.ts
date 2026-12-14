// Żelazna Kurtyna — modern RTS. Boot: menu → battlefield generation → renderer and scenery →
// opening forces → fixed-step simulation (SIM_HZ, ×1–×4 speed) with interpolated rendering.

import * as THREE from 'three';
import { CAMPAIGN_LAYOUT } from './campaign/campaignMap';
import { setupMission } from './campaign/mission';
import {
  campaignAiDifficulty,
  campaignDifficultyLabel,
  decodeRetryFlag,
  describeMissionForces,
  encodeRetryFlag,
  formatClock,
  missionBriefing,
  objectiveStatusMark,
  parseCampaignDifficulty,
} from './campaign/missionUi';
import { missionById, MISSIONS } from './campaign/missions';
import type { CampaignDifficulty, MissionDef } from './campaign/types';
import { type Faction, FACTION_NAME, factionSide, type Side, SIM_DT, SPEC, START_FORCE, type UnitKey } from './config';
import { GameMap } from './map/gameMap';
import { Effects } from './render/effects';
import { loadedUnitTemplateRoots, loadUnitModels, matchUnitKeys, missionUnitKeys } from './render/glbModels';
import { loadedInfantryMaterials, loadedInfantryTextures, loadInfantryModels } from './render/infantryModels';
import { GROUND_TEX, makeGroundCanvas } from './render/groundColor';
import { makeMinimapCanvas } from './render/groundRoads';
import { qualityForDevice, readViewportSize, resetIosPageZoom, resolveInitialQuality, RtsScene } from './render/scene';
import { computeTextureBudget, logTextureMemory } from './render/textureBudget';
import { BattleSound } from './render/sound';
import { GrassField } from './render/grassView';
import { TerrainView } from './render/terrainView';
import { UnitView } from './render/unitView';
import { unitModel } from './render/unitModels';
import { WorldView } from './render/worldView';
import { AiCommander } from './sim/ai';
import { loadGame, mapForSave, readSave, type SaveData, saveGame, storeSave } from './sim/save';
import { Sim } from './sim/sim';
import { RtsCamera } from './ui/camera';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
import { Overlay, ScreenCache } from './ui/overlay';
import { cycleSpeedIdx, DEFAULT_SPEED_IDX, drainSteps, SPEEDS, stepSpeedIdx } from './ui/speed';
import { startOffline } from './ui/offline';
import { TouchInput } from './ui/touch';

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};


const status = $('status');
const briefingStatus = $('briefing-status');
const startBtn = $<HTMLButtonElement>('btn-start');
const loadBtn = $<HTMLButtonElement>('btn-load-start');
const briefingStartBtn = $<HTMLButtonElement>('btn-briefing-start');
const briefingBackBtn = $<HTMLButtonElement>('btn-briefing-back');
/** set before a reload that should open the saved game */
const LOAD_FLAG = 'zelazna-kurtyna-load';
/** set before a reload that should immediately restart the same campaign mission */
const RETRY_FLAG = 'zelazna-kurtyna-retry';

const setStatus = (msg: string) => {
  status.textContent = msg;
  briefingStatus.textContent = msg;
};
const setLaunchDisabled = (disabled: boolean) => {
  startBtn.disabled = disabled;
  loadBtn.disabled = disabled;
  briefingStartBtn.disabled = disabled;
  briefingBackBtn.disabled = disabled;
};

// Prevent iOS Safari page pinch-zoom and double-tap zoom across the whole document, including HUD panels.
for (const type of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);
let lastTouchEndAt = 0;
document.addEventListener(
  'touchend',
  (e) => {
    if (e.touches.length > 0 || e.changedTouches.length !== 1) return;
    const now = performance.now();
    const target = e.target instanceof Element ? e.target : null;
    if (now - lastTouchEndAt < 350 && !target?.closest('button, a, select, input, #clock')) {
      e.preventDefault();
    }
    lastTouchEndAt = now;
  },
  { passive: false },
);

// audio may only start inside a click: the start button, or the first click after a reload
const sound = new BattleSound();
window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

startOffline();
const buildEl = document.getElementById('build-version');
if (buildEl) buildEl.textContent = `wersja ${typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'}`;

const factionSel = $<HTMLSelectElement>('set-faction');
const enemyFactionSel = $<HTMLSelectElement>('set-enemy-faction');
const enemyFactionWrap = $('wrap-enemy-faction');
const campFactionSel = $<HTMLSelectElement>('camp-faction');
const CAMP_FACTION_KEY = 'zelazna-kurtyna-camp-faction';
const QUALITY_KEY = 'zelazna-kurtyna-quality';
const GL_LOSSES_KEY = 'zelazna-kurtyna-gl-losses';

function readGlLosses(): number {
  try {
    const raw = localStorage.getItem(GL_LOSSES_KEY);
    const n = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function incrementGlLosses(): number {
  const next = readGlLosses() + 1;
  try {
    localStorage.setItem(GL_LOSSES_KEY, String(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function updateGlLossDisplay(): void {
  const el = document.getElementById('ig-gl-losses');
  if (el) el.textContent = `Utraty grafiki: ${readGlLosses()}`;
}
updateGlLossDisplay();
const syncFactionMenu = () => {
  enemyFactionWrap.style.display = factionSel.value === 'ru' ? '' : 'none';
};
factionSel.onchange = syncFactionMenu;
syncFactionMenu();

try {
  const storedCampFaction = localStorage.getItem(CAMP_FACTION_KEY);
  campFactionSel.value = storedCampFaction === 'nato' || storedCampFaction === 'pl' ? storedCampFaction : 'pl';
} catch {
  campFactionSel.value = 'pl';
}
campFactionSel.onchange = () => {
  try {
    localStorage.setItem(CAMP_FACTION_KEY, campFactionSel.value === 'nato' ? 'nato' : 'pl');
  } catch {
    // ignore
  }
};

const qualitySel = $<HTMLSelectElement>('set-quality');
let storedQuality: string | null = null;
try {
  storedQuality = localStorage.getItem(QUALITY_KEY);
} catch {
  // storage unavailable: keep the device default
}
qualitySel.value = resolveInitialQuality(storedQuality);
qualitySel.onchange = () => {
  try {
    localStorage.setItem(QUALITY_KEY, qualityKey(qualitySel.value));
  } catch {
    // ignore
  }
};

const DIFF_KEY = 'zelazna-kurtyna-camp-diff';
const campDiffSel = $<HTMLSelectElement>('camp-difficulty');
try {
  campDiffSel.value = parseCampaignDifficulty(localStorage.getItem(DIFF_KEY));
} catch {
  // storage unavailable: keep the default
}
campDiffSel.onchange = () => {
  try {
    localStorage.setItem(DIFF_KEY, parseCampaignDifficulty(campDiffSel.value));
  } catch {
    // ignore
  }
};
/** difficulty of the mission currently running (kept for the retry flag) */
let activeDifficulty: CampaignDifficulty = 'normal';

function openBriefing(def: MissionDef, faction: 'pl' | 'nato'): void {
  const difficulty = parseCampaignDifficulty(campDiffSel.value);
  $('briefing-title').textContent = def.title;
  $('briefing-faction').textContent = `Frakcja: ${FACTION_NAME[faction]} | Poziom: ${campaignDifficultyLabel(difficulty)}`;

  const textBox = $('briefing-text');
  textBox.replaceChildren();
  for (const para of missionBriefing(def, difficulty)) {
    const p = document.createElement('p');
    p.textContent = para;
    textBox.append(p);
  }

  const primaryList = $('briefing-primary');
  const secondaryList = $('briefing-secondary');
  primaryList.replaceChildren();
  secondaryList.replaceChildren();
  for (const obj of def.objectives) {
    const li = document.createElement('li');
    li.textContent = obj.label;
    (obj.primary ? primaryList : secondaryList).append(li);
  }
  $('briefing-secondary-wrap').style.display = secondaryList.childElementCount > 0 ? '' : 'none';

  const forcesList = $('briefing-forces');
  forcesList.replaceChildren();
  for (const line of describeMissionForces(def, faction)) {
    const li = document.createElement('li');
    li.textContent = line;
    forcesList.append(li);
  }

  const holdObj = def.objectives.find((o) => o.kind === 'hold');
  $('briefing-time').textContent = def.fail.timeLimit !== undefined
    ? `Limit czasu: ${Math.round(def.fail.timeLimit / 60)} min`
    : holdObj
      ? `Czas obrony: ${Math.round(holdObj.seconds / 60)} min`
      : '';
  briefingStatus.textContent = '';

  briefingStartBtn.onclick = () => launch(null, { id: def.id, faction, difficulty });
  briefingBackBtn.onclick = () => {
    $('briefing').style.display = 'none';
    $('menu').style.display = '';
  };

  $('menu').style.display = 'none';
  $('briefing').style.display = '';
}

const campaignList = $('campaign-list');
for (const def of MISSIONS) {
  const btn = document.createElement('button');
  btn.className = 'camp-btn';
  const idx = document.createElement('small');
  idx.textContent = `Misja ${def.index}`;
  const title = document.createElement('span');
  title.textContent = def.title;
  btn.append(idx, title);
  btn.onclick = () => openBriefing(def, campFactionSel.value === 'nato' ? 'nato' : 'pl');
  campaignList.append(btn);
}

function describeSave(d: SaveData): string {
  const t = Math.floor(Number(d.sim.time));
  const when = new Date(d.meta.savedAt).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
  const playerFaction = d.meta.factions[d.meta.side];
  if (d.meta.mission) {
    const def = missionById(d.meta.mission.id);
    const title = def ? def.title : d.meta.mission.id;
    return `${title} (${FACTION_NAME[playerFaction]}), ${Math.floor(t / 60)} min — zapisano ${when}`;
  }
  return `${FACTION_NAME[playerFaction]}, ${Math.floor(t / 60)} min bitwy — zapisano ${when}`;
}

interface MissionLaunch {
  id: string;
  faction: 'pl' | 'nato';
  difficulty: CampaignDifficulty;
}

function launch(saved: SaveData | null, missionOpt?: MissionLaunch): void {
  setLaunchDisabled(true);
  sound.unlock();
  start(saved, missionOpt).catch((e: unknown) => {
    console.error(e);
    setStatus(`Błąd: ${e instanceof Error ? e.message : String(e)}`);
    setLaunchDisabled(false);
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
} else if (sessionStorage.getItem(RETRY_FLAG)) {
  const raw = sessionStorage.getItem(RETRY_FLAG);
  sessionStorage.removeItem(RETRY_FLAG);
  const retry = decodeRetryFlag(raw);
  if (retry && missionById(retry.missionId)) {
    launch(null, { id: retry.missionId, faction: retry.faction, difficulty: retry.difficulty });
  }
}

function qualityKey(v: string): 'high' | 'low' | 'minimal' {
  return v === 'low' || v === 'minimal' ? v : 'high';
}

async function start(saved: SaveData | null, missionOpt?: MissionLaunch): Promise<void> {
  const savedMissionId = saved?.meta.mission?.id ?? (saved?.sim.mission as { defId?: string } | undefined)?.defId;
  const missionDef = savedMissionId
    ? missionById(savedMissionId)
    : missionOpt
      ? missionById(missionOpt.id)
      : undefined;
  if ((savedMissionId || missionOpt) && !missionDef) {
    throw new Error(`Nieznana misja: ${savedMissionId ?? missionOpt?.id}`);
  }

  let side: Side;
  let factions: [Faction, Faction];
  if (saved) {
    side = saved.meta.side;
    factions = saved.meta.factions;
  } else if (missionOpt && missionDef) {
    side = missionDef.playerSide;
    factions = side === 0 ? [missionOpt.faction, missionDef.enemy.faction] : [missionDef.enemy.faction, missionOpt.faction];
  } else {
    const playerFaction = factionSel.value as Faction;
    side = factionSide(playerFaction);
    factions = playerFaction === 'ru'
      ? [enemyFactionSel.value === 'nato' ? 'nato' : 'pl', 'ru']
      : [playerFaction, 'ru'];
  }
  const difficulty = saved
    ? saved.meta.difficulty
    : missionOpt
      ? campaignAiDifficulty(missionOpt.difficulty)
      : Number($<HTMLSelectElement>('set-diff').value);
  const preset = qualityKey($<HTMLSelectElement>('set-quality').value);
  const budget = computeTextureBudget(preset);
  const quality = qualityForDevice(preset);
  const seed = saved
    ? saved.meta.seed
    : missionOpt
      ? CAMPAIGN_LAYOUT.seed
      : Math.max(1, Math.floor(Number($<HTMLInputElement>('set-seed').value) || 2025));

  setStatus('Generowanie pola walki…');
  await nextFrame();
  const map = saved
    ? mapForSave(saved.meta)
    : missionOpt
      ? new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT)
      : new GameMap(seed);
  setStatus('Malowanie terenu…');
  await nextFrame();
  const field = new Uint8Array(GROUND_TEX * GROUND_TEX);
  const ground = makeGroundCanvas(map, field);
  const minimapCanvas = makeMinimapCanvas(map, ground);
  setStatus('Sadzenie lasów, budowa wsi…');
  await nextFrame();
  setStatus('Wczytywanie modeli…');
  await nextFrame();
  const view = new RtsScene($<HTMLCanvasElement>('view'), quality);
  // glTF models from public/models/rts, fitted to the length of the box models; the renderer
  // picks the KTX2 texture format, so this runs once the scene exists and before units are drawn
  const extraKeys = new Set<string>();
  if (saved && Array.isArray(saved.sim.units)) {
    for (const u of saved.sim.units as Array<{ key?: string }>) {
      if (typeof u?.key === 'string') extraKeys.add(u.key === 'leo2pl' ? 'm1a2pl' : u.key);
    }
  }
  const missionFaction: 'pl' | 'nato' =
    saved?.meta.mission?.faction ?? missionOpt?.faction ?? (factions[side] === 'nato' ? 'nato' : 'pl');
  const keys = missionDef ? missionUnitKeys(missionDef, missionFaction, extraKeys) : matchUnitKeys(factions, extraKeys);
  const models = await loadUnitModels(view.renderer, (k) => {
    const g = unitModel(k as UnitKey, SPEC[k as UnitKey].side).hull;
    g.computeBoundingBox();
    return g.boundingBox!.max.z - g.boundingBox!.min.z;
  }, keys, view.scene, budget);
  if (models > 0) console.info(`modele glTF: ${models}`);
  await loadInfantryModels(view.renderer, view.scene, preset === 'high', [...new Set(factions)], budget);
  const terrain = new TerrainView(map, ground, quality.ground, field);
  const world = new WorldView(map, quality, budget);
  // 3D grass needs the terrain's splat map, so it exists only on the photo-ground presets
  const grass = quality.grass && terrain.splatTexture ? new GrassField(map, terrain.splatTexture, terrain.colourTexture, quality.grass) : null;
  const effects = new Effects(preset === 'high');
  const units = new UnitView(side, effects);
  view.scene.add(terrain.group, world.group, units.group, effects.group);
  if (grass) view.scene.add(grass.group);

  const enemy = (1 - side) as Side;
  let sim: Sim;
  let ai: AiCommander;
  if (saved) {
    setStatus('Wczytywanie zapisu…');
    await nextFrame();
    ({ sim, ai } = loadGame(saved, map));
    sim.playerSide = side;
    activeDifficulty = parseCampaignDifficulty(saved.meta.mission?.difficulty);
  } else if (missionOpt && missionDef) {
    sim = new Sim(map, CAMPAIGN_LAYOUT.seed * 31 + 7, factions, missionDef);
    sim.playerSide = side;
    activeDifficulty = missionOpt.difficulty;
    setupMission(sim, missionDef, missionOpt.faction, missionOpt.difficulty);
    ai = new AiCommander(enemy, campaignAiDifficulty(missionOpt.difficulty), {
      posture: missionDef.enemy.posture,
      buy: missionDef.enemy.buy,
      defendSites: missionDef.enemy.defendSites,
    });
  } else {
    sim = new Sim(map, seed * 31 + 7, factions);
    sim.playerSide = side;
    for (const s of [0, 1] as Side[]) START_FORCE[factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    ai = new AiCommander(enemy, difficulty);
  }
  terrain.setMissionArea(sim.area);
  const cam = new RtsCamera(map, sim.area);
  if (saved) {
    const c = saved.meta.camera;
    cam.lookAt(c.tx, c.tz);
    cam.dist = c.dist;
    cam.yaw = c.yaw;
    cam.tilt = c.tilt;
  } else if (missionOpt) {
    const ownUnits = sim.unitList.filter((u) => u.side === side && u.onMap);
    if (ownUnits.length > 0) {
      // open on the first force (the columns may come in on roads far apart)
      cam.lookAt(ownUnits[0]!.x, ownUnits[0]!.z);
    } else {
      const firstEntry = map.entries.filter((e) => e.side === side)[0]!;
      const opening = map.alongEntryRoad(firstEntry, 450);
      cam.lookAt(opening.x, opening.z);
    }
    cam.yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2;
    cam.dist = 900;
  } else {
    // open on the player's first column, on its entry road
    const firstEntry = map.entries.filter((e) => e.side === side)[0]!;
    const opening = map.alongEntryRoad(firstEntry, 450);
    cam.lookAt(opening.x, opening.z);
    cam.yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2;
    cam.dist = 900;
  }
  cam.ty = Math.max(0, map.heightAt(cam.tx, cam.tz));

  const screen = new ScreenCache();
  const overlay = new Overlay($<HTMLCanvasElement>('overlay'), screen, side);
  const controls = new Controls(view.canvas, sim, cam, view.camera, screen, side);
  const hud = new Hud(sim, controls, cam, side, minimapCanvas);
  minimapCanvas.width = 0;
  minimapCanvas.height = 0;
  new TouchInput(view.canvas, controls, cam);

  let paused = false;
  let menuOpen = false;
  let speedIdx = DEFAULT_SPEED_IDX;
  $('clock').addEventListener('click', () => (speedIdx = cycleSpeedIdx(speedIdx)));
  controls.onPause = () => (paused = !paused);
  const igStatus = $('ig-status');
  const setMenu = (open: boolean) => {
    menuOpen = open;
    $('ingame').style.display = open ? '' : 'none';
    igStatus.textContent = '';
    const save = readSave();
    $('ingame-info').textContent = save ? `Zapis: ${describeSave(save)}` : 'Brak zapisu.';
    updateGlLossDisplay();
    $<HTMLButtonElement>('ig-load').disabled = !save;
  };
  controls.onMenu = () => setMenu(!menuOpen);
  $('btn-menu').onclick = () => setMenu(!menuOpen);
  $('ig-resume').onclick = () => setMenu(false);
  const buildSaveData = (): SaveData =>
    saveGame(sim, ai, {
      seed, side, factions, difficulty, savedAt: Date.now(),
      camera: { tx: cam.tx, tz: cam.tz, dist: cam.dist, yaw: cam.yaw, tilt: cam.tilt },
      ...(sim.mission
        ? {
            mission: {
              id: sim.mission.defId,
              faction: sim.mission.playerFaction,
              difficulty: activeDifficulty,
              ...(missionDef?.fail.timeLimit !== undefined ? { timeLimit: missionDef.fail.timeLimit } : {}),
            },
          }
        : {}),
    });
  $('ig-save').onclick = () => {
    const data = buildSaveData();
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
  controls.onSpeed = (d) => (speedIdx = stepSpeedIdx(speedIdx, d));
  const onResize = () => {
    view.resize();
    overlay.resize();
    effects.setViewport(readViewportSize().height, view.camera.fov);
  };
  let settleTimer = 0;
  const scheduleSettledResize = () => {
    onResize();
    requestAnimationFrame(onResize);
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(onResize, 150);
  };
  const onViewportSettle = () => {
    resetIosPageZoom();
    scheduleSettledResize();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onViewportSettle);
  window.addEventListener('pageshow', onViewportSettle);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onViewportSettle();
  });
  window.visualViewport?.addEventListener('resize', onViewportSettle);
  document.addEventListener('gestureend', onViewportSettle);
  onResize();

  // Recover reliably from iOS WebGL context loss: immediately save full game state,
  // display a recovery notice, and reload on restore (or after 3 s) to resume in place.
  let contextLossTimer = 0;
  let contextLostHandled = false;
  let reloading = false;
  const reloadToResume = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  view.onContextLost = () => {
    if (contextLostHandled) return;
    contextLostHandled = true;
    incrementGlLosses();
    updateGlLossDisplay();
    if (storeSave(buildSaveData())) {
      sessionStorage.setItem(LOAD_FLAG, '1');
    }
    $('gl-recover').style.display = '';
    clearTimeout(contextLossTimer);
    contextLossTimer = window.setTimeout(reloadToResume, 3000);
  };
  view.onContextRestored = () => {
    clearTimeout(contextLossTimer);
    reloadToResume();
  };

  // compile every material before the first frame of play
  cam.apply(view.camera);
  view.renderer.compile(view.scene, view.camera);
  $('menu').style.display = 'none';
  $('briefing').style.display = 'none';
  $('hud').style.display = '';
  if (missionDef) {
    hud.log(`${missionDef.title}. Wykonaj cele misji.`);
  } else {
    hud.log(`Dowodzisz siłami: ${FACTION_NAME[factions[side]]}. Zdobądź i utrzymaj punkty kontrolne.`);
  }

  let last = performance.now();
  let acc = 0;
  let ended = false;
  let firstFrameSettled = false;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    controls.update(dt);
    if (!paused && !menuOpen && sim.winner < 0) {
      acc += dt * SPEEDS[speedIdx]!;
      const { steps, rest } = drainSteps(acc, SIM_DT);
      for (let i = 0; i < steps; i++) {
        sim.step();
        ai.update(sim);
      }
      acc = rest;
    }
    const alpha = paused || menuOpen ? 1 : Math.min(1, acc / SIM_DT);
    for (const e of sim.events) if (e.t === 'message' && e.side === side) hud.log(e.text);
    effects.handle(sim, sim.events);
    sound.handle(sim.events, cam.tx, cam.tz, view.camera.position.y - cam.ty);
    sound.updateDroneBuzz(sim.drones, view.camera.position.x, view.camera.position.y, view.camera.position.z);
    units.handleEvents(sim.events);
    sim.events.length = 0;

    cam.apply(view.camera);
    view.followTarget(cam.tx, cam.ty, cam.tz, cam.dist);
    terrain.update(view.camera.position);
    world.update(view.camera.position, cam.dist);
    world.syncBuildings(sim);
    grass?.update(view.camera.position, cam.tx, cam.tz, cam.ty);
    units.update(sim, alpha, now / 1000, view.camera.position, view.camera, view.renderer.shadowMap.enabled);
    effects.update(sim, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!, alpha);
    view.render();

    screen.update(sim, view.camera, alpha);
    overlay.draw(sim, view.camera, controls, cam.dist);
    hud.update(SPEEDS[speedIdx]!, paused || menuOpen);
    if (!firstFrameSettled) {
      firstFrameSettled = true;
      scheduleSettledResize();
    }

    if (sim.winner >= 0 && !ended) {
      ended = true;
      const me = sim.sides[side];
      if (sim.mission) {
        const mState = sim.mission;
        const def = missionById(mState.defId);
        const won = mState.result === 1;
        $('end-title').textContent = won ? 'Misja wykonana' : 'Misja nieudana';
        const endText = $('end-text');
        endText.style.display = '';
        if (won) {
          endText.textContent = def?.debriefWin ?? '';
        } else {
          const reason = mState.failReason ? `${mState.failReason} ` : '';
          endText.textContent = `${reason}${def?.debriefLose ?? ''}`;
        }
        const endObjs = $('end-objectives');
        endObjs.style.display = '';
        endObjs.replaceChildren();
        if (def) {
          for (const objDef of def.objectives) {
            const prog = mState.objectives.find((o) => o.id === objDef.id);
            const st = prog?.status ?? 'active';
            const li = document.createElement('li');
            li.className = `${st}${objDef.primary ? '' : ' secondary'}`;
            li.textContent = `${objectiveStatusMark(st)} ${objDef.label}`;
            endObjs.append(li);
          }
        }
        $('end-stats').innerHTML = `Czas misji: ${formatClock(sim.time)}<br>Zniszczone jednostki wroga: <b>${me.kills}</b><br>Własne straty: <b>${me.losses}</b>`;
        $('btn-end-new').style.display = 'none';
        const retryBtn = $<HTMLButtonElement>('btn-end-retry');
        retryBtn.style.display = '';
        retryBtn.onclick = () => {
          sessionStorage.setItem(RETRY_FLAG, encodeRetryFlag({ missionId: mState.defId, faction: mState.playerFaction, difficulty: activeDifficulty }));
          location.reload();
        };
        $('btn-end-menu').style.display = '';
      } else {
        const won = sim.winner === side;
        $('end-title').textContent = won ? 'Zwycięstwo' : 'Porażka';
        const them = sim.sides[enemy];
        $('end-stats').innerHTML = `Czas bitwy: ${Math.floor(sim.time / 60)} min<br>Zniszczone jednostki wroga: <b>${me.kills}</b><br>Własne straty: <b>${me.losses}</b><br>Punkty zwycięstwa: ${Math.floor(me.victory)} : ${Math.floor(them.victory)}`;
      }
      setTimeout(() => ($('end').style.display = ''), 2500);
    }
  };
  const mem = () =>
    logTextureMemory({
      scene: view.scene,
      objectRoots: loadedUnitTemplateRoots(),
      materials: loadedInfantryMaterials(),
      textures: loadedInfantryTextures(),
    });
  void world.ready.finally(() => {
    THREE.Cache.clear();
    mem();
  });
  requestAnimationFrame(loop);
  (window as unknown as { __rts: unknown }).__rts = { sim, cam, controls, view, ai, units, effects, mem };
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
