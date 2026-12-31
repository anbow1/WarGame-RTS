// Żelazna Kurtyna — modern RTS. Boot: menu → battlefield generation → renderer and scenery →
// opening forces → fixed-step simulation (SIM_HZ, ×1–×4 speed) with interpolated rendering.

import * as THREE from 'three';
import { CAMPAIGN_LAYOUT } from './campaign/campaignMap';
import { applyMissionFloor, commitPreMissionSnapshot, createNewCampaign, readCampaignSave, restorePreMissionSnapshot, storeCampaignSave } from './campaign/campaignSave';
import { campaignAiDifficulty, decodeRetryFlag, encodeRetryFlag, objectiveStatusMark, parseCampaignDifficulty, parseCampFaction, parseWest } from './campaign/missionUi';
import { campaignMissions, campaignOf, missionById } from './campaign/missions';
import { factionOnSide } from './campaign/roles';
import {
  type BattleEnd, briefingOf, campaignMenu, describeSave, type MissionStart, missionEnd, nextMission, type RefitAct, refitAct, refitOf, settleVictory, skirmishEnd,
} from './campaign/screens';
import { Training } from './campaign/training';
import { TRAINING } from './campaign/trainingMission';
import type { CampaignDifficulty, CampaignId, CampaignSave, MissionDef, WestFaction } from './campaign/types';
import { type Faction, type Side, SIM_DT, SPEC, type UnitKey } from './config';
import type { HouseStuff } from './map/housePlacement';
import { GameMap } from './map/gameMap';
import { Effects } from './render/effects';
import { Decals, decalBudget } from './render/decals';
import { FarmProps } from './render/farmProps';
import { RoadsideProps } from './render/roadsideView';
import { WET_DETAIL } from './render/wetLook';
import { WEAR_LEVEL } from './render/vehicleWear';
import { BaseView } from './render/baseView';
import { FieldWorksView } from './render/fieldWorksView';
import { FrameWatch } from './render/post';
import { RoadMarks } from './render/roadMarks';
import { carDensity, carDistance, ParkedCars } from './render/parkedCars';
import { loadedUnitTemplateRoots, loadUnitModels, matchUnitKeys, missionUnitKeys } from './render/glbModels';
import { loadedInfantryMaterials, loadedInfantryTextures, loadInfantryModels } from './render/infantryModels';
import { GROUND_TEX, makeGroundCanvas } from './render/groundColor';
import { makeMinimapCanvas } from './render/groundRoads';
import { qualityForDevice, readViewportSize, resetIosPageZoom, resolveInitialQuality, RtsScene, ultraAllowed } from './render/scene';
import { LightPools } from './render/lightPools';
import { Rain } from './render/rain';
import { parseWeather, setWeather, weather } from './render/weather';
import { rankSvg } from './ui/unitBar';
import type { Rank } from './sim/experience';
import { WEATHER_RULES } from './sim/weatherRules';
import { computeTextureBudget, isRich, logTextureMemory, type QualityPreset } from './render/textureBudget';
import { parseRadioMode, polishVoice, RADIO_CLIP_NAMES, RadioSound } from './render/radioSound';
import { BattleSound } from './render/sound';
import { GrassField } from './render/grassView';
import { TerrainView } from './render/terrainView';
import { INFANTRY_FULL_DISTANCE_ULTRA, INFANTRY_LOD_DISTANCE_ULTRA } from './render/infantryView';
import { UnitView } from './render/unitView';
import { WaterMirror } from './render/waterMirror';
import { unitModel } from './render/unitModels';
import { WorldView } from './render/worldView';
import { nudgeViewport, ViewportGuard } from './ui/viewportGuard';
import type { AiCommander } from './sim/ai';
import { allyOf, armyOf, parseWestChoice, resolveAlly, sideName } from './sim/armies';
import { missionFight, openingView, saveMeta, skirmish } from './sim/launch';
import { BASES_INFO, BATTLE_KIND_INFO, parseBattleKind } from './sim/siege';
import { loadGame, mapForSave, readSave, type SaveData, saveGame, storeSave } from './sim/save';
import type { Sim } from './sim/sim';
import { RtsCamera } from './ui/camera';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
import { Overlay, ScreenCache } from './ui/overlay';
import { acknowledge, RadioNet } from './ui/radio';
import { cycleSpeedIdx, DEFAULT_SPEED_IDX, drainSteps, SPEEDS, stepSpeedIdx } from './ui/speed';
import { bindDesktopButtons, desktopApi } from './ui/desktop';
import { startOffline } from './ui/offline';
import { TouchInput } from './ui/touch';
import { TrainingPanel } from './ui/trainingPanel';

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
/** set before a reload that launches the next campaign mission cleanly */
const CAMPAIGN_LAUNCH_FLAG = 'zelazna-kurtyna-camp-launch';
const VOLUME_KEY = 'zelazna-kurtyna-volume';
const RADIO_KEY = 'zelazna-kurtyna-radio';
/** Keeps a setting for the next battle, where the browser allows it. */
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private window: the setting lasts for this battle
  }
};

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
const sound = new BattleSound(RADIO_CLIP_NAMES);
window.addEventListener('pointerdown', () => sound.unlock());

// The Windows program has every file already.
if (!desktopApi()) startOffline();
bindDesktopButtons(document);
const buildEl = document.getElementById('build-version');
if (buildEl) buildEl.textContent = `wersja ${typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'}`;

const factionSel = $<HTMLSelectElement>('set-faction');
const enemyFactionSel = $<HTMLSelectElement>('set-enemy-faction');
const enemyFactionWrap = $('wrap-enemy-faction');
const campFactionSel = $<HTMLSelectElement>('camp-faction');
const CAMP_FACTION_KEY = 'zelazna-kurtyna-camp-faction';
const campEnemySel = $<HTMLSelectElement>('camp-enemy');
const CAMP_ENEMY_KEY = 'zelazna-kurtyna-camp-enemy';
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
  campFactionSel.value = parseCampFaction(localStorage.getItem(CAMP_FACTION_KEY));
  campEnemySel.value = parseWest(localStorage.getItem(CAMP_ENEMY_KEY));
} catch {
  campFactionSel.value = 'pl';
}
const syncCampFactionMenu = () => {
  $('wrap-camp-enemy').style.display = campFactionSel.value === 'ru' ? '' : 'none';
};
syncCampFactionMenu();
campFactionSel.onchange = () => {
  remember(CAMP_FACTION_KEY, parseCampFaction(campFactionSel.value));
  syncCampFactionMenu();
  renderCampaignMenu();
};
campEnemySel.onchange = () => remember(CAMP_ENEMY_KEY, parseWest(campEnemySel.value));
/** the campaign picked in the menu, and its western side (the player's own, or Russia's opponent) */
const menuCampaign = (): CampaignId => (campFactionSel.value === 'ru' ? 'east' : 'west');
const menuWest = (): WestFaction => parseWest(campFactionSel.value === 'ru' ? campEnemySel.value : campFactionSel.value);

const qualitySel = $<HTMLSelectElement>('set-quality');
let storedQuality: string | null = null;
try {
  storedQuality = localStorage.getItem(QUALITY_KEY);
} catch {
  // storage unavailable: keep the device default
}
if (!ultraAllowed()) qualitySel.querySelector('option[value="ultra"]')?.remove();
qualitySel.value = resolveInitialQuality(storedQuality);
qualitySel.onchange = () => {
  try {
    localStorage.setItem(QUALITY_KEY, qualityKey(qualitySel.value));
  } catch {
    // ignore
  }
};

const WEATHER_KEY = 'zelazna-kurtyna-weather';
const weatherSel = $<HTMLSelectElement>('set-weather');
try {
  weatherSel.value = parseWeather(localStorage.getItem(WEATHER_KEY));
} catch {
  weatherSel.value = parseWeather(null);
}
weatherSel.onchange = () => {
  try {
    localStorage.setItem(WEATHER_KEY, parseWeather(weatherSel.value));
  } catch {
    // ignore
  }
};

const KIND_KEY = 'zelazna-kurtyna-bitwa';
const kindSel = $<HTMLSelectElement>('set-kind');
const BASES_KEY = 'zelazna-kurtyna-bazy';
const basesSel = $<HTMLSelectElement>('set-bases');
try {
  basesSel.value = localStorage.getItem(BASES_KEY) === '0' ? '0' : '1';
} catch {
  // storage unavailable: keep the default
}
basesSel.onchange = () => {
  showKind();
  try {
    localStorage.setItem(BASES_KEY, basesSel.value);
  } catch {
    // ignore
  }
};
const showKind = () => {
  const kind = parseBattleKind(kindSel.value);
  $('kind-info').textContent = BATTLE_KIND_INFO[kind] + (basesSel.value === '1' ? BASES_INFO[kind] : '');
};
try {
  kindSel.value = parseBattleKind(localStorage.getItem(KIND_KEY));
} catch {
  kindSel.value = parseBattleKind(null);
}
showKind();
kindSel.onchange = () => {
  showKind();
  try {
    localStorage.setItem(KIND_KEY, parseBattleKind(kindSel.value));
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
let activeCampaign: CampaignSave | null = null;
let battleLaunched = false;

/** The save of the campaign `def` belongs to. */
function currentCampaign(def: MissionDef): CampaignSave | null {
  const id = campaignOf(def);
  return activeCampaign?.campaign === id ? activeCampaign : readCampaignSave(undefined, id);
}

function textEl(tag: string, text: string, cls = ''): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function renderCampaignMenu(): void {
  const id = menuCampaign();
  const menu = campaignMenu(id, readCampaignSave(undefined, id));
  $('camp-progress').textContent = menu.progress;
  const continueBtn = $<HTMLButtonElement>('btn-camp-continue');
  continueBtn.style.display = menu.go ? '' : 'none';
  continueBtn.disabled = menu.go?.off ?? true;
  continueBtn.textContent = menu.go?.text ?? '';
  continueBtn.onclick = () => {
    const fresh = readCampaignSave(undefined, id);
    if (!fresh || fresh.phase === 'complete') return;
    activeCampaign = fresh;
    if (fresh.phase === 'refit') openRefit(fresh);
    else openBriefing(nextMission(fresh) ?? campaignMissions(id)[0]!, fresh.faction, fresh.difficulty, fresh, false);
  };

  $('camp-track').replaceChildren(
    ...menu.track.map((entry) => {
      const row = document.createElement('div');
      row.className = `camp-track-item${entry.state === 'open' ? '' : ` ${entry.state}`}`;
      row.append(textEl('span', entry.title), textEl('small', entry.badge));
      return row;
    }),
  );

  $('campaign-list').replaceChildren(
    ...menu.missions.map((m) => {
      const btn = document.createElement('button');
      btn.className = 'camp-btn';
      btn.append(textEl('small', `Misja ${m.index}`), textEl('span', m.title));
      btn.onclick = () => openBriefing(missionById(m.id)!, menuWest(), parseCampaignDifficulty(campDiffSel.value), null);
      return btn;
    }),
  );
}

function openRefit(camp: CampaignSave): void {
  const nextDef = nextMission(camp);
  if (!nextDef) {
    $('refit').style.display = 'none';
    $('menu').style.display = '';
    renderCampaignMenu();
    return;
  }
  activeCampaign = camp;
  $('menu').style.display = 'none';
  $('briefing').style.display = 'none';
  $('end').style.display = 'none';
  $('hud').style.display = 'none';
  $('refit').style.display = '';

  const act = (what: RefitAct, id: string) => {
    if (!refitAct(camp, nextDef, what, id)) return;
    storeCampaignSave(camp);
    render();
  };
  const button = (text: string, off: boolean, what: RefitAct, id: string) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.disabled = off;
    b.onclick = () => act(what, id);
    return b;
  };
  const render = () => {
    const refit = refitOf(camp, nextDef);
    $('refit-sub').textContent = refit.sub;
    $('refit-points').textContent = refit.points;
    const rearmAllBtn = $<HTMLButtonElement>('btn-refit-rearm-all');
    rearmAllBtn.style.display = refit.rearmAll ? '' : 'none';
    rearmAllBtn.onclick = () => act('rearmAll', '');

    const unitsBox = $('refit-units');
    unitsBox.replaceChildren(
      ...refit.units.map((u) => {
        const card = document.createElement('div');
        card.className = 'refit-unit';
        const top = document.createElement('div');
        top.className = 'refit-unit-top';
        const nameEl = textEl('span', u.name);
        const rankEl = textEl('span', '', 'rank-mark');
        rankEl.innerHTML = rankSvg(u.rank as Rank);
        nameEl.append(rankEl);
        top.append(nameEl, textEl('span', u.carried ? 'desant w pojeździe' : '', 'refit-badge'));
        const stats = document.createElement('div');
        stats.className = 'refit-unit-stats';
        stats.append(...u.stats.map((q) => textEl('span', q.text, q.tone)));
        card.append(top, stats);
        if (u.acts.length > 0) {
          const btns = document.createElement('div');
          btns.className = 'refit-unit-btns';
          btns.append(...u.acts.map((a) => button(a.text, a.off, a.act, u.id)));
          card.append(btns);
        }
        return card;
      }),
    );
    if (refit.empty) unitsBox.append(textEl('p', refit.empty, 'sub'));

    $('refit-shop').replaceChildren(
      ...refit.shop.map((item) => {
        const row = document.createElement('div');
        row.className = 'refit-shop-item';
        const meta = document.createElement('div');
        meta.className = 'refit-shop-meta';
        meta.append(textEl('strong', item.label), textEl('small', item.price));
        row.append(meta, button('Kup', item.off, 'buy', item.role));
        return row;
      }),
    );
  };

  render();

  $('btn-refit-next').onclick = () => {
    camp.phase = 'briefing';
    commitPreMissionSnapshot(camp);
    storeCampaignSave(camp);
    $('refit').style.display = 'none';
    openBriefing(nextDef, camp.faction, camp.difficulty, camp, true);
  };
  $('btn-refit-menu').onclick = () => {
    storeCampaignSave(camp);
    if (battleLaunched) {
      location.reload();
      return;
    }
    $('refit').style.display = 'none';
    $('menu').style.display = '';
    renderCampaignMenu();
  };
}

function openBriefing(
  def: MissionDef,
  faction: WestFaction,
  difficulty: CampaignDifficulty = parseCampaignDifficulty(campDiffSel.value),
  campaign: CampaignSave | null = null,
  backToRefit = false,
): void {
  activeCampaign = campaign;
  const b = briefingOf(def, faction, difficulty, campaign);
  $('briefing-title').textContent = b.title;
  $('briefing-faction').textContent = b.sides;
  briefingStartBtn.textContent = b.go;
  const fill = (id: string, tag: string, lines: string[]) => $(id).replaceChildren(...lines.map((l) => textEl(tag, l)));
  fill('briefing-text', 'p', b.text);
  fill('briefing-primary', 'li', b.primary);
  fill('briefing-secondary', 'li', b.secondary);
  fill('briefing-forces', 'li', b.forces);
  $('briefing-secondary-wrap').style.display = b.secondary.length > 0 ? '' : 'none';
  $('briefing-reinforce-note').style.display = b.note ? '' : 'none';
  $('briefing-reinforce-note').textContent = b.note;
  $('briefing-time').textContent = b.time;
  briefingStatus.textContent = '';

  briefingStartBtn.onclick = () => {
    if (campaign) {
      campaign.phase = 'briefing';
      commitPreMissionSnapshot(campaign);
      storeCampaignSave(campaign);
      launch(null, { id: def.id, faction, difficulty, campaign: true });
    } else {
      launch(null, { id: def.id, faction, difficulty, campaign: false });
    }
  };
  briefingBackBtn.onclick = () => {
    if (backToRefit && campaign) {
      $('briefing').style.display = 'none';
      openRefit(campaign);
      return;
    }
    if (battleLaunched) {
      location.reload();
      return;
    }
    $('briefing').style.display = 'none';
    $('menu').style.display = '';
    renderCampaignMenu();
  };

  $('menu').style.display = 'none';
  $('briefing').style.display = '';
  setLaunchDisabled(false);
}

$('btn-camp-new').onclick = () => {
  const id = menuCampaign();
  const faction = menuWest();
  const difficulty = parseCampaignDifficulty(campDiffSel.value);
  const fresh = createNewCampaign(faction, difficulty, id);
  storeCampaignSave(fresh);
  activeCampaign = fresh;
  renderCampaignMenu();
  openBriefing(campaignMissions(id)[0]!, faction, difficulty, fresh, false);
};

const TRAINING_KEY = 'zelazna-kurtyna-szkolenie';
$('btn-training').onclick = () => openBriefing(TRAINING, campFactionSel.value === 'ru' ? 'pl' : menuWest(), 'normal');
try {
  if (localStorage.getItem(TRAINING_KEY)) $('training-note').textContent = 'Ukończone. Możesz je powtórzyć w każdej chwili.';
} catch {
  // no storage: the offer stays
}

renderCampaignMenu();

function launch(saved: SaveData | null, missionOpt?: MissionStart): void {
  if (battleLaunched && missionOpt?.campaign) {
    const def = missionById(missionOpt.id);
    sessionStorage.setItem(CAMPAIGN_LAUNCH_FLAG, def ? campaignOf(def) : 'west');
    location.reload();
    return;
  }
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
  const retryDef = retry ? missionById(retry.missionId) : undefined;
  if (retry && retryDef) {
    if (retry.campaign) {
      const camp = readCampaignSave(undefined, campaignOf(retryDef));
      if (camp) {
        restorePreMissionSnapshot(camp);
        storeCampaignSave(camp);
        activeCampaign = camp;
      }
    }
    launch(null, { id: retry.missionId, faction: retry.faction, difficulty: retry.difficulty, campaign: Boolean(retry.campaign) });
  }
} else if (sessionStorage.getItem(CAMPAIGN_LAUNCH_FLAG)) {
  const id: CampaignId = sessionStorage.getItem(CAMPAIGN_LAUNCH_FLAG) === 'east' ? 'east' : 'west';
  sessionStorage.removeItem(CAMPAIGN_LAUNCH_FLAG);
  const camp = readCampaignSave(undefined, id);
  const def = camp ? campaignMissions(id).find((m) => m.index === camp.missionIndex) : undefined;
  if (camp && def && camp.phase !== 'complete') {
    activeCampaign = camp;
    openBriefing(def, camp.faction, camp.difficulty, camp, false);
    launch(null, { id: def.id, faction: camp.faction, difficulty: camp.difficulty, campaign: true });
  }
}

function qualityKey(v: string): QualityPreset {
  return v === 'low' || v === 'minimal' || (v === 'ultra' && ultraAllowed()) ? v : 'high';
}

async function start(saved: SaveData | null, missionOpt?: MissionStart): Promise<void> {
  battleLaunched = true;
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
  let ally: Faction | null = null;
  if (saved) {
    side = saved.meta.side;
    factions = saved.meta.factions;
    ally = saved.meta.mission ? null : resolveAlly(factions[0], saved.meta.ally);
  } else if (missionOpt && missionDef) {
    side = missionDef.playerSide;
    factions = [factionOnSide(0, missionOpt.faction), factionOnSide(1, missionOpt.faction)];
  } else if (factionSel.value === 'ru') {
    const west = parseWestChoice(enemyFactionSel.value);
    side = 1;
    factions = [west.main, 'ru'];
    ally = west.ally;
  } else {
    const west = parseWestChoice(factionSel.value);
    side = 0;
    factions = [west.main, 'ru'];
    ally = west.ally;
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
  // every material and light below reads the weather, so it is fixed before the scene exists
  // battles with their own rules for night, rain or fog are skirmishes; a save keeps its weather
  let weatherId = parseWeather(weatherSel.value);
  if (saved?.sim.weather) weatherId = parseWeather(saved.sim.weather as string);
  else if ((saved || missionDef) && WEATHER_RULES[weatherId].on) weatherId = 'storm';
  setWeather(weatherId);
  WET_DETAIL.on = preset !== 'minimal';
  WEAR_LEVEL.level = preset === 'minimal' ? 0 : preset === 'low' ? 1 : 2;
  const view = new RtsScene($<HTMLCanvasElement>('view'), quality);
  // glTF models from public/models/rts, fitted to the length of the box models; the renderer
  // picks the KTX2 texture format, so this runs once the scene exists and before units are drawn
  const extraKeys = new Set<string>();
  if (saved && Array.isArray(saved.sim.units)) {
    for (const u of saved.sim.units as Array<{ key?: string }>) {
      if (typeof u?.key === 'string') extraKeys.add(u.key === 'leo2pl' ? 'm1a2pl' : u.key);
    }
  }
  const missionFaction: WestFaction = saved?.meta.mission?.faction ?? missionOpt?.faction ?? parseWest(factions[0]);
  const activeCamp = missionOpt?.campaign && missionDef ? currentCampaign(missionDef) : null;
  if (activeCamp && missionDef && missionDef.index > 1) {
    const floorRes = applyMissionFloor(missionDef, activeCamp.survivors, missionFaction);
    for (const cu of floorRes.units) extraKeys.add(cu.key);
  }
  const modelFactions = ally ? [...new Set([...factions, ally])] : [...new Set(factions)];
  const keys = missionDef ? missionUnitKeys(missionDef, missionFaction, extraKeys) : matchUnitKeys(modelFactions, extraKeys);
  const models = await loadUnitModels(view.renderer, (k) => {
    const g = unitModel(k as UnitKey, SPEC[k as UnitKey].side).hull;
    g.computeBoundingBox();
    return g.boundingBox!.max.z - g.boundingBox!.min.z;
  }, keys, view.scene, budget);
  if (models > 0) console.info(`modele glTF: ${models}`);
  await loadInfantryModels(view.renderer, view.scene, isRich(preset), modelFactions, budget);
  const terrain = new TerrainView(map, ground, quality.ground, field);
  const world = new WorldView(map, quality, budget);
  // 3D grass needs the terrain's splat map, so it exists only on the photo-ground presets
  const grass = quality.grass && terrain.splatTexture ? new GrassField(map, terrain.splatTexture, terrain.colourTexture, terrain.auxTexture, quality.grass) : null;
  const effects = new Effects(isRich(preset), preset === 'ultra');
  const decals = new Decals(map, decalBudget(preset));
  effects.decals = decals;
  if (view.poolSlots > 0) effects.pools = new LightPools(view.poolSlots);
  const rain = weather().rain ? new Rain(preset === 'ultra' ? 9000 : preset === 'high' ? 5000 : preset === 'low' ? 2800 : 1400, weather().smokeLight) : null;
  if (rain) view.scene.add(rain.lines);
  view.rain = rain?.lines ?? null;
  const collapsed: [number, number, HouseStuff][] = [];
  world.onCollapse = (x, z, stuff) => collapsed.push([x, z, stuff]);
  world.onRubble = (x, y, z, w, d, h, stuff) => effects.collapse(x, y, z, w, d, h, stuff);
  world.damage.fx = effects;
  const units = new UnitView(side, effects);
  if (preset === 'ultra') {
    units.infantry.fullDistance = INFANTRY_FULL_DISTANCE_ULTRA;
    units.infantry.lodDistance = INFANTRY_LOD_DISTANCE_ULTRA;
  }
  if (preset === 'minimal') units.infantry.kinds = 1;
  const cars = new ParkedCars(map, carDensity(preset), quality.shadows, carDistance(preset));
  const marks = new RoadMarks(map, preset === 'ultra' ? 900 : preset === 'high' ? 450 : 220);
  const farm = new FarmProps(map, preset, quality.shadows);
  const roadside = new RoadsideProps(map, preset, quality.shadows);
  const fieldWorks = new FieldWorksView(map, preset, quality.shadows, decals);
  view.scene.add(terrain.group, decals.group, world.group, cars.group, farm.group, roadside.group, roadside.wires, fieldWorks.group, marks.group, units.group, effects.group);
  void cars.load(view.renderer, Boolean(view.scene.environment)).catch((e) => console.warn('auta', e));
  void farm.load(view.renderer, Boolean(view.scene.environment)).catch((e) => console.warn('wieś', e));
  void roadside.load(view.renderer, Boolean(view.scene.environment)).catch((e) => console.warn('pobocza', e));
  if (!missionDef || missionDef.fieldWorks || keys.some((k) => SPEC[k as UnitKey]?.engineer)) void fieldWorks.load(Boolean(view.scene.environment)).catch((e) => console.warn('saperzy', e));
  if (grass) view.scene.add(grass.group);
  if (quality.mirror) view.mirror = new WaterMirror(map.heights, [world.water, marks.group, decals.group, roadside.wires, ...(grass ? [grass.group] : []), ...(rain ? [rain.lines] : [])]);

  let sim: Sim;
  let ai: AiCommander;
  if (saved) {
    setStatus('Wczytywanie zapisu…');
    await nextFrame();
    ({ sim, ai } = loadGame(saved, map));
    sim.playerSide = side;
    activeDifficulty = parseCampaignDifficulty(saved.meta.mission?.difficulty);
    if (sim.mission?.campaign || saved.meta.mission?.campaign) {
      if (sim.mission) sim.mission.campaign = true;
      activeCampaign = missionDef ? readCampaignSave(undefined, campaignOf(missionDef)) : null;
    }
  } else if (missionOpt && missionDef) {
    activeDifficulty = missionOpt.difficulty;
    ({ sim, ai } = missionFight(map, missionDef, missionOpt, missionOpt.campaign ? currentCampaign(missionDef) : null));
  } else {
    ({ sim, ai } = skirmish(map, { seed, side, factions, ...(ally ? { ally } : {}), difficulty, kind: parseBattleKind(kindSel.value), bases: basesSel.value === '1', weather: weatherId }));
  }
  const bases = sim.bases ? new BaseView(map, preset, quality.shadows, decals, [farm, cars]) : null;
  if (bases) {
    view.scene.add(bases.group);
    void bases.load(Boolean(view.scene.environment), preset === 'minimal').catch((e) => console.warn('bazy', e));
  }
  for (const b of sim.bridges) world.setBridgeState(b.index, b.state);
  terrain.setMissionArea(sim.area);
  const cam = new RtsCamera(map, sim.area);
  if (saved) {
    const c = saved.meta.camera;
    cam.lookAt(c.tx, c.tz);
    cam.dist = c.dist;
    cam.yaw = c.yaw;
    cam.tilt = c.tilt;
  } else {
    const v = openingView(sim, side);
    cam.lookAt(v.x, v.z);
    cam.yaw = v.yaw;
    cam.dist = v.dist;
  }
  cam.ty = Math.max(0, map.heightAt(cam.tx, cam.tz));

  const screen = new ScreenCache();
  const overlay = new Overlay($<HTMLCanvasElement>('overlay'), screen, side);
  const controls = new Controls(view.canvas, sim, cam, view.camera, screen, side);
  const hud = new Hud(sim, controls, cam, side, minimapCanvas);
  minimapCanvas.width = 0;
  minimapCanvas.height = 0;
  new TouchInput(view.canvas, controls, cam);
  const training = missionDef === TRAINING && sim.mission ? new Training(sim, sim.mission) : null;
  const trainingPanel = training ? new TrainingPanel($('training-panel'), training) : null;
  $('hud').classList.toggle('training', Boolean(training));

  let paused = false;
  let menuOpen = false;
  let speedIdx = DEFAULT_SPEED_IDX;
  const pauseBtn = $('btn-pause');
  const heatBtn = $('btn-heat');
  heatBtn.hidden = !view.postOn;
  heatBtn.classList.toggle('active', view.heatOn);
  const toggleHeat = () => {
    if (!view.postOn) return;
    const on = view.setHeat(!view.heatOn);
    heatBtn.classList.toggle('active', on);
  };
  heatBtn.onclick = toggleHeat;
  controls.onHeat = toggleHeat;
  const speedBtns = [...document.querySelectorAll<HTMLButtonElement>('#ingame .ig-speed button[data-speed]')];
  const setSpeed = (i: number) => {
    speedIdx = i;
    for (const b of speedBtns) b.classList.toggle('active', Number(b.dataset.speed) === speedIdx);
  };
  for (const b of speedBtns) b.onclick = () => setSpeed(Number(b.dataset.speed));
  setSpeed(speedIdx);
  const setPaused = (p: boolean) => {
    paused = p;
    pauseBtn.textContent = paused ? '▶' : '⏸';
    pauseBtn.title = paused ? 'Wznów [Spacja]' : 'Pauza [Spacja]';
    pauseBtn.classList.toggle('active', paused);
  };
  $('clock').addEventListener('click', () => setSpeed(cycleSpeedIdx(speedIdx)));
  controls.onPause = () => setPaused(!paused);
  pauseBtn.onclick = () => setPaused(!paused);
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
    saveGame(sim, ai, saveMeta(sim, side, seed, difficulty, activeDifficulty, missionDef, { tx: cam.tx, tz: cam.tz, dist: cam.dist, yaw: cam.yaw, tilt: cam.tilt }, Date.now()));
  $('ig-save').onclick = () => {
    const data = buildSaveData();
    igStatus.textContent = storeSave(data) ? 'Zapisano' : 'Przeglądarka nie przyjęła zapisu';
    const save = readSave();
    $('ingame-info').textContent = save ? `Zapis: ${describeSave(save)}` : '';
    $<HTMLButtonElement>('ig-load').disabled = !save;
  };
  $('ig-save-quit').onclick = () => {
    if (storeSave(buildSaveData())) desktopApi()?.quit();
    else igStatus.textContent = 'Nie udało się zapisać gry';
  };
  $('ig-load').onclick = () => {
    sessionStorage.setItem(LOAD_FLAG, '1');
    location.reload();
  };
  $('ig-restart').onclick = () => location.reload();
  const radio = new RadioNet(side);
  const radioSound = new RadioSound(sound, factions[side]);
  const volumeSel = $<HTMLSelectElement>('ig-volume');
  const radioSel = $<HTMLSelectElement>('ig-radio');
  const setVolume = () => {
    sound.setVolume(Number(volumeSel.value));
    radioSound.volume = Number(volumeSel.value);
  };
  try {
    const v = localStorage.getItem(VOLUME_KEY);
    if (v !== null && [...volumeSel.options].some((o) => o.value === v)) volumeSel.value = v;
    radioSel.value = parseRadioMode(localStorage.getItem(RADIO_KEY));
  } catch {
    // no storage: the defaults stay
  }
  setVolume();
  radioSound.mode = parseRadioMode(radioSel.value);
  volumeSel.onchange = () => {
    setVolume();
    remember(VOLUME_KEY, volumeSel.value);
  };
  radioSel.onchange = () => {
    radioSound.mode = parseRadioMode(radioSel.value);
    remember(RADIO_KEY, radioSel.value);
    igStatus.textContent = radioSound.mode === 'voice' && !polishVoice() ? 'To urządzenie nie ma polskiego głosu: będzie słychać sam dźwięk radia' : '';
    radioSound.report('ack', 'Radio działa, odbiór');
  };
  window.addEventListener('pointerdown', () => radioSound.prime(), { once: true });
  controls.onOrderMark = (mark) => {
    if (radioSound.mode === 'off') return;
    const first = controls.selection()[0];
    const a = acknowledge(mark, first?.spec.cls);
    if (a) radioSound.ack(a.kind, a.speech, first ? armyOf(sim, first.side, first.key) : undefined);
  };
  controls.onLastReport = () => hud.goToLastReport();
  controls.onSpeed = (d) => setSpeed(stepSpeedIdx(speedIdx, d));
  // only an app opened from the Home Screen gets such a window
  const guard = (navigator as { standalone?: boolean }).standalone
    ? new ViewportGuard(document.getElementById('rotate-hint')!, readViewportSize, nudgeViewport)
    : null;
  const onResize = () => {
    guard?.check();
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
  view.compile();
  $('menu').style.display = 'none';
  $('briefing').style.display = 'none';
  $('hud').style.display = '';
  if (missionDef) {
    if (!training) hud.log(`${missionDef.title}. Wykonaj cele misji.`);
  } else {
    hud.log(`Dowodzisz siłami: ${sideName(factions[side], allyOf(sim, side))}.${sim.siege ? '' : ' Zdobądź i utrzymaj punkty kontrolne.'}`);
    if (sim.wx.hint) hud.log(sim.wx.hint);
  }

  let last = performance.now();
  let acc = 0;
  let ended = false;
  let firstFrameSettled = false;
  const postWatch = new FrameWatch();
  // ultra sheds its dearest parts first, and earlier
  let ultraWatch = view.mirror ? new FrameWatch(33) : null;
  const autoPost = !new URLSearchParams(location.search).has('post');
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const frameMs = now - last;
    const dt = Math.min(0.1, frameMs / 1000);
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
    for (const e of sim.events) {
      if (e.t === 'message' && e.side === side) hud.log(e.text);
      else if (e.t === 'bridgeDamaged') world.setBridgeState(e.index, 'damaged');
      else if (e.t === 'bridgeDestroyed') world.setBridgeState(e.index, 'destroyed');
    }
    effects.handle(sim, sim.events);
    cars.update(sim, sim.events, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!);
    farm.update(sim, sim.events, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!);
    roadside.update(sim, sim.events, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!);
    const report = radio.update(sim, now / 1000);
    if (report && radioSound.mode !== 'off') {
      if (report.text) hud.log(report.text, report);
      radioSound.report(report.kind, report.speech, report.army);
    }
    const ear = { x: cam.tx, z: cam.tz, h: view.camera.position.y - cam.ty };
    const [rightX, rightZ] = cam.right();
    sound.handle(sim, ear, rightX, rightZ);
    for (const [x, z, stuff] of collapsed) sound.collapse(x, z, stuff, ear, rightX, rightZ);
    collapsed.length = 0;
    sound.ambient(sim, side, ear, weather().id, paused || menuOpen || sim.winner >= 0);
    sound.updateDroneBuzz(sim.drones, view.camera.position.x, view.camera.position.y, view.camera.position.z);
    units.handleEvents(sim.events);
    world.syncBuildings(sim, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!);
    sim.events.length = 0;

    cam.apply(view.camera);
    view.followTarget(cam.tx, cam.ty, cam.tz, cam.dist);
    terrain.update(view.camera.position);
    world.update(view.camera.position, cam.dist);
    cars.cull(view.camera.position);
    farm.cull(view.camera.position);
    roadside.cull(view.camera.position);
    fieldWorks.update(sim, side, view.camera.position, dt);
    bases?.update(sim, side, view.camera.position, controls.mouseX >= 0 ? controls.buildPreview(controls.mouseX, controls.mouseY) : null, controls.mode === 'build' ? controls.buildKind : null);
    marks.cull(view.camera.position);
    world.syncDepots(sim, side);
    grass?.update(view.camera.position, cam.tx, cam.tz, cam.ty, decals);
    decals.setFocus(cam.tx, cam.tz);
    units.update(sim, alpha, now / 1000, view.camera.position, view.camera, view.renderer.shadowMap.enabled);
    decals.update();
    effects.pools?.focus(cam.tx, cam.tz);
    effects.update(sim, paused || menuOpen ? 0 : dt * SPEEDS[speedIdx]!, alpha);
    rain?.update(paused || menuOpen ? 0 : dt);
    view.render();
    // too slow for the extra passes: go on without them rather than stutter
    if (view.postOn && !paused && !menuOpen && autoPost) {
      if (ultraWatch?.add(frameMs)) {
        view.easeUltra();
        ultraWatch = null;
        hud.log('Grafika ultra jest za ciężka dla tego komputera: gra wyłączyła odbicia i ostrzejszy obraz. W menu głównym możesz wybrać „wysoka”.');
      } else if (postWatch.add(frameMs)) {
        view.dropPost();
        heatBtn.hidden = true;
        heatBtn.classList.remove('active');
      }
    }

    screen.update(sim, view.camera, alpha);
    if (training && !menuOpen) {
      training.update(dt, { cam, selection: controls.selection(), paused, speed: speedIdx, groups: controls.commandGroups().length });
      controls.guide = training.mark();
      trainingPanel?.update();
    }
    overlay.draw(sim, view.camera, controls, cam.dist);
    hud.update(SPEEDS[speedIdx]!, paused || menuOpen);
    if (!firstFrameSettled) {
      firstFrameSettled = true;
      scheduleSettledResize();
    }

    if (sim.winner >= 0 && !ended) {
      ended = true;
      let camp: CampaignSave | null = null;
      if (sim.mission && missionDef) {
        if (training) remember(TRAINING_KEY, '1');
        camp = sim.mission.campaign ? currentCampaign(missionDef) : null;
        const settled = settleVictory(sim, missionDef, activeDifficulty, camp);
        if (settled) {
          storeCampaignSave(settled);
          camp = activeCampaign = settled;
        }
      }
      showEnd(sim.mission && missionDef ? missionEnd(sim, missionDef, camp) : skirmishEnd(sim, side));
      const retry = sim.mission;
      $('btn-end-refit').onclick = () => camp && openRefit(camp);
      $('btn-end-retry').onclick = () => {
        if (!retry || !missionDef) return;
        if (retry.campaign && camp) {
          restorePreMissionSnapshot(camp);
          storeCampaignSave(camp);
        }
        sessionStorage.setItem(RETRY_FLAG, encodeRetryFlag({ missionId: retry.defId, faction: retry.playerFaction, difficulty: activeDifficulty, campaign: Boolean(retry.campaign) }));
        location.reload();
      };
      if (sim.mission) {
        $('btn-end-new').style.display = 'none';
        $('btn-end-menu').style.display = '';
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
    // the first shell into a house must not stop the picture while its look is being built
    view.compile(world.damage.samples);
    THREE.Cache.clear();
    mem();
  });
  requestAnimationFrame(loop);
  (window as unknown as { __rts: unknown }).__rts = { sim, cam, controls, view, ai, units, effects, decals, cars, farm, roadside, world, mem };
}

function showEnd(end: BattleEnd): void {
  const list = (lines: string[]) => {
    const ul = document.createElement('ul');
    ul.append(...lines.map((l) => textEl('li', l)));
    return ul;
  };
  const show = (id: string, on: boolean) => ($(id).style.display = on ? '' : 'none');
  $('end-title').textContent = end.title;
  $('end-text').textContent = end.text;
  show('end-text', end.objectives.length > 0);
  $('end-objectives').replaceChildren(...end.objectives.map((o) => textEl('li', `${objectiveStatusMark(o.status)} ${o.text}`, `${o.status}${o.secondary ? ' secondary' : ''}`)));
  show('end-objectives', end.objectives.length > 0);
  $('end-stats').innerHTML = [...end.stats.map(([name, value]) => `${name}: <b>${value}</b>`), ...(end.more ? [end.more] : [])].join('<br>');
  $('end-campaign-points').replaceChildren(textEl('h3', 'Punkty kampanii'), list(end.points));
  show('end-campaign-points', end.points.length > 0);
  $('end-carryover').replaceChildren(textEl('h3', end.carry?.title ?? ''), list(end.carry?.lines ?? []));
  show('end-carryover', end.carry !== null);
  $('end-campaign-done').textContent = end.done;
  show('end-campaign-done', end.done !== '');
  show('btn-end-refit', end.next === 'refit');
  show('btn-end-retry', end.next === 'retry');
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
