// Żelazna Kurtyna — modern RTS. Boot: menu → battlefield generation → renderer and scenery →
// opening forces → fixed-step simulation (SIM_HZ, ×1–×4 speed) with interpolated rendering.

import * as THREE from 'three';
import { CAMPAIGN_LAYOUT } from './campaign/campaignMap';
import {
  applyMissionFloor,
  buyRefitPackage,
  commitPreMissionSnapshot,
  createNewCampaign,
  needsRearm,
  readCampaignSave,
  rearmAllUnits,
  rearmUnit,
  recordMissionVictory,
  splitLeftBehind,
  refillUnit,
  refitPackagesForMission,
  repairUnit,
  restorePreMissionSnapshot,
  storeCampaignSave,
  unitRearmCost,
  infantryRefillCost,
  vehicleRepairCost,
} from './campaign/campaignSave';
import { setupMission } from './campaign/mission';
import { describeCarriedForces, describeConvoyForces, describeFixedForces, describeMissionForces, decodeRetryFlag, encodeRetryFlag, experienceLabel, formatCarriedUnitSummary, formatClock, formatEnemySupplyChanges, formatPocketCutOffLine, missionBriefing, objectiveStatusMark, parseCampaignDifficulty, parseCampFaction, parseWest, refillExperienceNote, unitAmmoFraction, campaignAiDifficulty, campaignDifficultyLabel, campaignSides } from './campaign/missionUi';
import { campaignCatalog, campaignMissions, campaignOf, campaignTotal, missionById } from './campaign/missions';
import { factionOnSide } from './campaign/roles';
import { Training } from './campaign/training';
import { TRAINING } from './campaign/trainingMission';
import type { CampaignDifficulty, CampaignId, CampaignSave, MissionDef, WestFaction } from './campaign/types';
import { type Faction, FACTION_NAME, factionSide, type Side, SIM_DT, SPEC, START_FORCE, type UnitKey } from './config';
import { GameMap } from './map/gameMap';
import { Effects } from './render/effects';
import { Decals, decalBudget } from './render/decals';
import { FarmProps } from './render/farmProps';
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
import { rankOf } from './sim/experience';
import { WEATHER_RULES } from './sim/weatherRules';
import { computeTextureBudget, isRich, logTextureMemory, type QualityPreset } from './render/textureBudget';
import { parseRadioMode, polishVoice, RADIO_CLIP_NAMES, RadioSound } from './render/radioSound';
import { BattleSound } from './render/sound';
import { GrassField } from './render/grassView';
import { TerrainView } from './render/terrainView';
import { INFANTRY_LOD_DISTANCE_ULTRA } from './render/infantryView';
import { UnitView } from './render/unitView';
import { WaterMirror } from './render/waterMirror';
import { unitModel } from './render/unitModels';
import { WorldView } from './render/worldView';
import { nudgeViewport, ViewportGuard } from './ui/viewportGuard';
import { AiCommander } from './sim/ai';
import { setupBases } from './sim/base';
import { attackerHolds, type BattleKind, isDefender, parseBattleKind, setupSiege, SIEGE } from './sim/siege';
import { loadGame, mapForSave, readSave, type SaveData, saveGame, storeSave } from './sim/save';
import { Sim } from './sim/sim';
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
const KIND_INFO: Record<BattleKind, string> = {
  meeting: 'Bój spotkaniowy: obie strony wjeżdżają i walczą o pięć miejscowości.',
  defend: `Obrona: trzy miejscowości, ${SIEGE.prepS / 60} min na przygotowanie, potem natarcie wroga falami.`,
  attack: `Natarcie: zdobądź trzy umocnione miejscowości w ${SIEGE.limitS / 60} min. Każda dodaje ${SIEGE.extendS / 60} min.`,
};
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
/** Bases go with the meeting battle only: the other two have their own prepared positions. */
const showKind = () => {
  const kind = parseBattleKind(kindSel.value);
  $('wrap-bases').style.display = kind === 'meeting' ? '' : 'none';
  $('kind-info').textContent = KIND_INFO[kind] + (kind === 'meeting' && basesSel.value === '1' ? ' Każda ma bazę, którą rozbudowuje.' : '');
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

function renderCampaignMenu(): void {
  const id = menuCampaign();
  const total = campaignTotal(id);
  const camp = readCampaignSave(undefined, id);
  const progressEl = $('camp-progress');
  const continueBtn = $<HTMLButtonElement>('btn-camp-continue');
  const trackEl = $('camp-track');

  if (camp) {
    if (camp.phase === 'complete') {
      const more = camp.completedMissions.length < total ? 'Kolejne misje wkrótce' : 'Kampania ukończona';
      progressEl.textContent = `Ukończono ${camp.completedMissions.length} z ${total} misji (${campaignSides(id, camp.faction)}, ${campaignDifficultyLabel(camp.difficulty)}, ${camp.points} pkt) — ${more}`;
      continueBtn.style.display = '';
      continueBtn.disabled = true;
      continueBtn.textContent = camp.completedMissions.length < total ? 'Kontynuuj kampanię — kolejne misje wkrótce' : 'Kampania ukończona';
      continueBtn.onclick = null;
    } else {
      const mNum = Math.min(camp.missionIndex, total);
      progressEl.textContent = `Misja ${mNum} z ${total} (${campaignSides(id, camp.faction)}, ${campaignDifficultyLabel(camp.difficulty)}, ${camp.points} pkt)`;
      continueBtn.style.display = '';
      continueBtn.disabled = false;
      continueBtn.textContent =
        camp.phase === 'refit'
          ? `Kontynuuj kampanię (Uzupełnienia przed misją ${mNum})`
          : `Kontynuuj kampanię (Misja ${mNum} z ${total})`;
      continueBtn.onclick = () => {
        const fresh = readCampaignSave(undefined, id);
        if (!fresh || fresh.phase === 'complete') return;
        activeCampaign = fresh;
        if (fresh.phase === 'refit') {
          openRefit(fresh);
          return;
        }
        const def = campaignMissions(id).find((m) => m.index === fresh.missionIndex) ?? campaignMissions(id)[0]!;
        openBriefing(def, fresh.faction, fresh.difficulty, fresh, false);
      };
    }
  } else {
    progressEl.textContent = `Postęp: misja 1 z ${total}`;
    continueBtn.style.display = 'none';
    continueBtn.onclick = null;
  }

  trackEl.replaceChildren();
  for (const entry of campaignCatalog(id)) {
    const row = document.createElement('div');
    const done = Boolean(camp?.completedMissions.includes(entry.id));
    const current = Boolean(camp && camp.phase !== 'complete' && camp.missionIndex === entry.index);
    // a mission past the campaign's progress is not open yet, even when it is built
    const reachedIndex = camp ? camp.missionIndex : 1;
    const locked = !entry.available || (!done && !current && entry.index > reachedIndex);
    row.className = `camp-track-item${done ? ' done' : current ? ' current' : locked ? ' locked' : ''}`;
    const label = document.createElement('span');
    label.textContent = entry.title;
    const badge = document.createElement('small');
    badge.textContent = done ? '✓' : current ? '▶ Teraz' : locked ? '🔒 Zablokowana' : 'Dostępna';
    row.append(label, badge);
    trackEl.append(row);
  }

  $('campaign-list').replaceChildren(
    ...campaignMissions(id).map((def) => {
      const btn = document.createElement('button');
      btn.className = 'camp-btn';
      const idx = document.createElement('small');
      idx.textContent = `Misja ${def.index}`;
      const title = document.createElement('span');
      title.textContent = def.title;
      btn.append(idx, title);
      btn.onclick = () => openBriefing(def, menuWest(), parseCampaignDifficulty(campDiffSel.value), null);
      return btn;
    }),
  );
}

function openRefit(camp: CampaignSave): void {
  const nextDef = campaignMissions(camp.campaign).find((m) => m.index === camp.missionIndex);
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

  const render = () => {
    $('refit-sub').textContent = `Przed: ${nextDef.title} · Frakcja: ${campaignSides(camp.campaign, camp.faction)} · Poziom: ${campaignDifficultyLabel(camp.difficulty)}`;
    $('refit-points').textContent = `Punkty kampanii: ${camp.points} pkt`;

    const rearmAllBtn = $<HTMLButtonElement>('btn-refit-rearm-all');
    const anyNeedsRearm = camp.survivors.some(needsRearm);
    rearmAllBtn.style.display = anyNeedsRearm ? '' : 'none';
    rearmAllBtn.onclick = () => {
      rearmAllUnits(camp);
      storeCampaignSave(camp);
      render();
    };

    const unitsBox = $('refit-units');
    unitsBox.replaceChildren();
    if (camp.survivors.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'sub';
      empty.textContent = 'Brak ocalałych jednostek z poprzedniej misji. Dowództwo zapewni podstawowe siły przed walką.';
      unitsBox.append(empty);
    } else {
      for (const u of camp.survivors) {
        const spec = SPEC[u.key];
        const card = document.createElement('div');
        card.className = 'refit-unit';

        const top = document.createElement('div');
        top.className = 'refit-unit-top';
        const nameEl = document.createElement('span');
        nameEl.textContent = spec.name;
        const badgeEl = document.createElement('span');
        badgeEl.className = 'refit-badge';
        badgeEl.textContent = u.carrierIndex !== undefined ? 'desant w pojeździe' : '';
        const rankEl = document.createElement('span');
        rankEl.className = 'rank-mark';
        rankEl.innerHTML = rankSvg(rankOf(u.xp));
        nameEl.append(rankEl);
        top.append(nameEl, badgeEl);

        const stats = document.createElement('div');
        stats.className = 'refit-unit-stats';
        const ammoPct = Math.round(unitAmmoFraction(u) * 100);
        if (spec.cls === 'infantry') {
          const menSpan = document.createElement('span');
          menSpan.className = u.men < spec.hp ? 'warn' : '';
          menSpan.textContent = `Ludzie: ${u.men}/${spec.hp}`;
          stats.append(menSpan);
        } else {
          const hpPct = Math.round((u.hp / spec.hp) * 100);
          const hpSpan = document.createElement('span');
          hpSpan.className = hpPct < 100 || u.immobilized || u.gunDamaged ? 'warn' : '';
          const crits: string[] = [];
          if (u.immobilized) crits.push('unieruch.');
          if (u.gunDamaged) crits.push('uszk. działo');
          hpSpan.textContent = `Stan: ${hpPct}%${crits.length > 0 ? ` (${crits.join(', ')})` : ''}`;
          stats.append(hpSpan);
        }
        const ammoSpan = document.createElement('span');
        ammoSpan.className = ammoPct < 100 ? 'warn' : '';
        ammoSpan.textContent = `Amunicja: ${ammoPct}%`;
        stats.append(ammoSpan);
        const expSpan = document.createElement('span');
        expSpan.className = u.promoted ? 'good' : '';
        expSpan.textContent = `${u.promoted ? 'Awans' : 'Załoga'}: ${experienceLabel(u.xp)}`;
        if (spec.cls === 'infantry' && !u.promoted) expSpan.textContent = `Drużyna: ${experienceLabel(u.xp)}`;
        stats.append(expSpan);

        const btns = document.createElement('div');
        btns.className = 'refit-unit-btns';

        const repCost = vehicleRepairCost(u);
        if (repCost > 0) {
          const b = document.createElement('button');
          b.textContent = `Napraw (${repCost} pkt)`;
          b.disabled = camp.points < repCost;
          b.onclick = () => {
            if (repairUnit(camp, u.id).ok) {
              storeCampaignSave(camp);
              render();
            }
          };
          btns.append(b);
        }

        const refCost = infantryRefillCost(u);
        if (refCost > 0) {
          const b = document.createElement('button');
          const note = refillExperienceNote(u);
          b.textContent = `Uzupełnij ludzi (${refCost} pkt${note ? `, ${note}` : ''})`;
          b.disabled = camp.points < refCost;
          b.onclick = () => {
            if (refillUnit(camp, u.id).ok) {
              storeCampaignSave(camp);
              render();
            }
          };
          btns.append(b);
        }

        if (needsRearm(u)) {
          const rCost = unitRearmCost(u);
          const b = document.createElement('button');
          b.textContent = `Amunicja (${rCost} pkt)`;
          b.disabled = camp.points < rCost;
          b.onclick = () => {
            if (rearmUnit(camp, u.id).ok) {
              storeCampaignSave(camp);
              render();
            }
          };
          btns.append(b);
        }

        card.append(top, stats);
        if (btns.childElementCount > 0) card.append(btns);
        unitsBox.append(card);
      }
    }

    const shopBox = $('refit-shop');
    shopBox.replaceChildren();
    for (const item of refitPackagesForMission(nextDef, camp.faction)) {
      const row = document.createElement('div');
      row.className = 'refit-shop-item';
      const meta = document.createElement('div');
      meta.className = 'refit-shop-meta';
      const title = document.createElement('strong');
      title.textContent = item.pkg.label;
      const price = document.createElement('small');
      price.textContent = `${item.cost} pkt`;
      meta.append(title, price);
      const buyBtn = document.createElement('button');
      buyBtn.textContent = 'Kup';
      buyBtn.disabled = camp.points < item.cost;
      buyBtn.onclick = () => {
        if (buyRefitPackage(camp, nextDef, item.role).ok) {
          storeCampaignSave(camp);
          render();
        }
      };
      row.append(meta, buyBtn);
      shopBox.append(row);
    }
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
  $('briefing-title').textContent = def.title;
  const sides = campaignSides(campaignOf(def), faction);
  $('briefing-faction').textContent = def === TRAINING ? `Frakcja: ${sides}` : `Frakcja: ${sides} | Poziom: ${campaignDifficultyLabel(difficulty)}`;
  briefingStartBtn.textContent = def === TRAINING ? 'Zacznij' : 'Do boju';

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

  const noteEl = $('briefing-reinforce-note');
  const forcesList = $('briefing-forces');
  forcesList.replaceChildren();
  if (campaign && def.index > 1) {
    const split = splitLeftBehind(def, campaign.survivors);
    const floorRes = applyMissionFloor(def, split.taken, faction);
    if (floorRes.toppedUp) {
      noteEl.style.display = '';
      noteEl.textContent = 'Dowództwo przysłało uzupełnienia';
    } else {
      noteEl.style.display = 'none';
      noteEl.textContent = '';
    }
    for (const line of describeCarriedForces(floorRes.units)) {
      const li = document.createElement('li');
      li.textContent = line;
      forcesList.append(li);
    }
    for (const line of describeFixedForces(def, faction)) {
      const li = document.createElement('li');
      li.textContent = `${line} (dołączy na miejscu)`;
      forcesList.append(li);
    }
    for (const line of describeCarriedForces(split.behind)) {
      const li = document.createElement('li');
      li.textContent = `${line} (nie bierze udziału, wróci w następnej misji)`;
      forcesList.append(li);
    }
    for (const line of describeConvoyForces(def, faction)) {
      const li = document.createElement('li');
      li.textContent = `${line} (konwój)`;
      forcesList.append(li);
    }
  } else {
    noteEl.style.display = 'none';
    noteEl.textContent = '';
    for (const line of describeMissionForces(def, faction)) {
      const li = document.createElement('li');
      li.textContent = line;
      forcesList.append(li);
    }
  }

  const holdObj = def.objectives.find((o) => o.kind === 'hold');
  $('briefing-time').textContent = def.fail.timeLimit !== undefined
    ? `Limit czasu: ${Math.round(def.fail.timeLimit / 60)} min`
    : holdObj
      ? `Czas obrony: ${Math.round(holdObj.seconds / 60)} min`
      : '';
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
  /** the western side: the player's own, or Russia's opponent */
  faction: WestFaction;
  difficulty: CampaignDifficulty;
  campaign?: boolean;
}

function launch(saved: SaveData | null, missionOpt?: MissionLaunch): void {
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

async function start(saved: SaveData | null, missionOpt?: MissionLaunch): Promise<void> {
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
  if (saved) {
    side = saved.meta.side;
    factions = saved.meta.factions;
  } else if (missionOpt && missionDef) {
    side = missionDef.playerSide;
    factions = [factionOnSide(0, missionOpt.faction), factionOnSide(1, missionOpt.faction)];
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
  // every material and light below reads the weather, so it is fixed before the scene exists
  // battles with their own rules for night, rain or fog are skirmishes; a save keeps its weather
  let weatherId = parseWeather(weatherSel.value);
  if (saved?.sim.weather) weatherId = parseWeather(saved.sim.weather as string);
  else if ((saved || missionDef) && WEATHER_RULES[weatherId].on) weatherId = 'storm';
  setWeather(weatherId);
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
  const keys = missionDef ? missionUnitKeys(missionDef, missionFaction, extraKeys) : matchUnitKeys(factions, extraKeys);
  const models = await loadUnitModels(view.renderer, (k) => {
    const g = unitModel(k as UnitKey, SPEC[k as UnitKey].side).hull;
    g.computeBoundingBox();
    return g.boundingBox!.max.z - g.boundingBox!.min.z;
  }, keys, view.scene, budget);
  if (models > 0) console.info(`modele glTF: ${models}`);
  await loadInfantryModels(view.renderer, view.scene, isRich(preset), [...new Set(factions)], budget);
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
  const collapsed: [number, number][] = [];
  world.onCollapse = (x, y, z, w, d, h) => {
    effects.collapse(x, y, z, w, d, h);
    collapsed.push([x, z]);
  };
  const units = new UnitView(side, effects);
  if (preset === 'ultra') units.infantry.lodDistance = INFANTRY_LOD_DISTANCE_ULTRA;
  const cars = new ParkedCars(map, carDensity(preset), quality.shadows, carDistance(preset));
  const marks = new RoadMarks(map, preset === 'ultra' ? 900 : preset === 'high' ? 450 : 220);
  const farm = new FarmProps(map, preset, quality.shadows);
  const fieldWorks = new FieldWorksView(map, preset, quality.shadows, decals);
  view.scene.add(terrain.group, decals.group, world.group, cars.group, farm.group, fieldWorks.group, marks.group, units.group, effects.group);
  void cars.load(view.renderer, Boolean(view.scene.environment)).catch((e) => console.warn('auta', e));
  void farm.load(view.renderer, Boolean(view.scene.environment)).catch((e) => console.warn('wieś', e));
  if (!missionDef || missionDef.fieldWorks || keys.some((k) => SPEC[k as UnitKey]?.engineer)) void fieldWorks.load(Boolean(view.scene.environment)).catch((e) => console.warn('saperzy', e));
  if (grass) view.scene.add(grass.group);
  if (quality.mirror) view.mirror = new WaterMirror(map.heights, [world.water, marks.group, decals.group, ...(grass ? [grass.group] : []), ...(rain ? [rain.lines] : [])]);

  const enemy = (1 - side) as Side;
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
    sim = new Sim(map, CAMPAIGN_LAYOUT.seed * 31 + 7, factions, missionDef);
    sim.playerSide = side;
    activeDifficulty = missionOpt.difficulty;
    const isCampaign = Boolean(missionOpt.campaign);
    const camp = isCampaign ? currentCampaign(missionDef) : null;
    const carriedUnits = isCampaign && camp && missionDef.index > 1 ? splitLeftBehind(missionDef, camp.survivors).taken : undefined;
    setupMission(sim, missionDef, missionOpt.faction, missionOpt.difficulty, {
      campaign: isCampaign,
      carriedUnits,
      enemySupply: camp?.enemySupply,
    });
    ai = new AiCommander(enemy, campaignAiDifficulty(missionOpt.difficulty), {
      posture: missionDef.enemy.posture,
      buy: missionDef.enemy.buy,
      defendSites: missionDef.enemy.defendSites,
    });
  } else {
    sim = new Sim(map, seed * 31 + 7, factions);
    sim.playerSide = side;
    const kind = parseBattleKind(kindSel.value);
    if (kind === 'meeting') for (const s of [0, 1] as Side[]) START_FORCE[factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    if (kind === 'meeting' && basesSel.value === '1') setupBases(sim);
    if (kind !== 'meeting') setupSiege(sim, kind === 'attack' ? side : enemy, kind === 'attack' ? 0 : SIEGE.prepS);
    ai = new AiCommander(enemy, difficulty);
    sim.setWeather(weatherId);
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
  } else if (isDefender(sim, side)) {
    // open on the place nearest the enemy
    const front = sim.siege!.defended.map((i) => sim.objectives[i]!.site).sort((a, b) => (side === 0 ? b.x - a.x : a.x - b.x))[0]!;
    cam.lookAt(front.x, front.z);
    cam.yaw = side === 0 ? Math.PI / 2 : -Math.PI / 2;
    cam.dist = 1000;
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
  const training = missionDef === TRAINING && sim.mission ? new Training(sim, sim.mission) : null;
  const trainingPanel = training ? new TrainingPanel($('training-panel'), training) : null;
  $('hud').classList.toggle('training', Boolean(training));

  let paused = false;
  let menuOpen = false;
  let speedIdx = DEFAULT_SPEED_IDX;
  const pauseBtn = $('btn-pause');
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
    saveGame(sim, ai, {
      seed, side, factions, difficulty, savedAt: Date.now(),
      camera: { tx: cam.tx, tz: cam.tz, dist: cam.dist, yaw: cam.yaw, tilt: cam.tilt },
      ...(sim.mission
        ? {
            mission: {
              id: sim.mission.defId,
              faction: sim.mission.playerFaction,
              difficulty: activeDifficulty,
              ...(sim.mission.campaign ? { campaign: true } : {}),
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
    const a = acknowledge(mark, controls.selection()[0]?.spec.cls);
    if (a) radioSound.ack(a.kind, a.speech);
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
    hud.log(`Dowodzisz siłami: ${FACTION_NAME[factions[side]]}.${sim.siege ? '' : ' Zdobądź i utrzymaj punkty kontrolne.'}`);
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
    const report = radio.update(sim, now / 1000);
    if (report && radioSound.mode !== 'off') {
      if (report.text) hud.log(report.text, report);
      radioSound.report(report.kind, report.speech);
    }
    const ear = { x: cam.tx, z: cam.tz, h: view.camera.position.y - cam.ty };
    const [rightX, rightZ] = cam.right();
    sound.handle(sim, ear, rightX, rightZ);
    for (const [x, z] of collapsed) sound.collapse(x, z, ear, rightX, rightZ);
    collapsed.length = 0;
    sound.ambient(sim, side, ear, weather().id, paused || menuOpen || sim.winner >= 0);
    sound.updateDroneBuzz(sim.drones, view.camera.position.x, view.camera.position.y, view.camera.position.z);
    units.handleEvents(sim.events);
    sim.events.length = 0;

    cam.apply(view.camera);
    view.followTarget(cam.tx, cam.ty, cam.tz, cam.dist);
    terrain.update(view.camera.position);
    world.update(view.camera.position, cam.dist);
    cars.cull(view.camera.position);
    farm.cull(view.camera.position);
    fieldWorks.update(sim, side, view.camera.position, dt);
    bases?.update(sim, side, view.camera.position, controls.mouseX >= 0 ? controls.buildPreview(controls.mouseX, controls.mouseY) : null, controls.mode === 'build' ? controls.buildKind : null);
    marks.cull(view.camera.position);
    world.syncBuildings(sim);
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
      } else if (postWatch.add(frameMs)) view.dropPost();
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
      const me = sim.sides[side];
      if (sim.mission) {
        const mState = sim.mission;
        const def = missionById(mState.defId);
        const won = mState.result === 1;
        $('end-title').textContent = training ? 'Szkolenie ukończone' : won ? 'Misja wykonana' : 'Misja nieudana';
        if (training) remember(TRAINING_KEY, '1');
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
        const pocketLine = formatPocketCutOffLine(mState);
        const pocketStat = pocketLine ? `<br>${pocketLine}` : '';
        $('end-stats').innerHTML = `Czas misji: ${formatClock(sim.time)}<br>Zniszczone jednostki wroga: <b>${me.kills}</b><br>Własne straty: <b>${me.losses}</b>${pocketStat}`;
        $('btn-end-new').style.display = 'none';
        const ptsBox = $('end-campaign-points');
        const carryBox = $('end-carryover');
        const doneNote = $('end-campaign-done');
        const refitBtn = $<HTMLButtonElement>('btn-end-refit');
        const retryBtn = $<HTMLButtonElement>('btn-end-retry');
        ptsBox.style.display = 'none';
        carryBox.style.display = 'none';
        doneNote.style.display = 'none';
        refitBtn.style.display = 'none';
        retryBtn.style.display = 'none';

        if (mState.campaign && def) {
          if (won) {
            const camp = currentCampaign(def) ?? createNewCampaign(mState.playerFaction, activeDifficulty, campaignOf(def));
            let pointsEarned = camp.lastSummary?.missionId === def.id ? camp.lastSummary.pointsEarned : null;
            let supplyChanged = camp.lastSummary?.missionId === def.id ? camp.lastSummary.supplyChanged : undefined;
            let survivors = camp.survivors;
            if (!camp.completedMissions.includes(def.id) || camp.missionIndex === def.index) {
              const rec = recordMissionVictory(camp, def, sim, mState.objectives, mState.startVehicleIds);
              pointsEarned = rec.pointsEarned;
              supplyChanged = rec.supplyChanged;
              survivors = rec.survivors;
              storeCampaignSave(camp);
              activeCampaign = camp;
            }
            if (pointsEarned) {
              ptsBox.style.display = '';
              ptsBox.replaceChildren();
              const h = document.createElement('h3');
              h.textContent = 'Punkty kampanii';
              const list = document.createElement('ul');
              const addLine = (txt: string) => {
                const li = document.createElement('li');
                li.textContent = txt;
                list.append(li);
              };
              addLine(`Wykonanie misji: +${pointsEarned.win} pkt`);
              if (pointsEarned.secondaryDone > 0) {
                addLine(`Cele dodatkowe (${pointsEarned.secondaryDone}): +${pointsEarned.secondary} pkt`);
              }
              if (pointsEarned.noVehicleLosses > 0) {
                addLine(`Premia bez strat pojazdów: +${pointsEarned.noVehicleLosses} pkt`);
              }
              if (pointsEarned.escortBonus && pointsEarned.escortBonus > 0) {
                addLine(`Dodatkowe ciężarówki (${pointsEarned.escortExtraCount ?? 0}): +${pointsEarned.escortBonus} pkt`);
              }
              addLine(`Razem zdobyto: +${pointsEarned.total} pkt (saldo: ${camp.points} pkt)`);
              for (const line of formatEnemySupplyChanges(Boolean(supplyChanged?.ammo), Boolean(supplyChanged?.fuel), camp.lastSummary?.supplyDropPct)) {
                addLine(line);
              }
              ptsBox.append(h, list);
            }
            carryBox.style.display = '';
            carryBox.replaceChildren();
            const ch = document.createElement('h3');
            ch.textContent = `Ocalałe siły przechodzące dalej (${survivors.length})`;
            carryBox.append(ch);
            if (survivors.length === 0) {
              const p = document.createElement('p');
              p.textContent = 'Brak ocalałych jednostek.';
              carryBox.append(p);
            } else {
              const ul = document.createElement('ul');
              for (const cu of survivors) {
                const li = document.createElement('li');
                li.textContent = formatCarriedUnitSummary(cu);
                ul.append(li);
              }
              carryBox.append(ul);
            }
            if (camp.phase === 'refit') {
              refitBtn.style.display = '';
              refitBtn.onclick = () => openRefit(camp);
            } else {
              doneNote.style.display = '';
              doneNote.textContent = camp.completedMissions.length < campaignTotal(camp.campaign) ? 'Kolejne misje wkrótce' : 'Kampania ukończona';
            }
          } else {
            retryBtn.style.display = '';
            retryBtn.onclick = () => {
              const camp = currentCampaign(def);
              if (camp) {
                restorePreMissionSnapshot(camp);
                storeCampaignSave(camp);
              }
              sessionStorage.setItem(
                RETRY_FLAG,
                encodeRetryFlag({ missionId: mState.defId, faction: mState.playerFaction, difficulty: activeDifficulty, campaign: true }),
              );
              location.reload();
            };
          }
        } else {
          retryBtn.style.display = '';
          retryBtn.onclick = () => {
            sessionStorage.setItem(
              RETRY_FLAG,
              encodeRetryFlag({ missionId: mState.defId, faction: mState.playerFaction, difficulty: activeDifficulty, campaign: false }),
            );
            location.reload();
          };
        }
        $('btn-end-menu').style.display = '';
      } else {
        const won = sim.winner === side;
        $('end-title').textContent = won ? 'Zwycięstwo' : 'Porażka';
        const them = sim.sides[enemy];
        $('end-stats').innerHTML = `Czas bitwy: ${Math.floor(sim.time / 60)} min<br>Zniszczone jednostki wroga: <b>${me.kills}</b><br>Własne straty: <b>${me.losses}</b><br>${
          sim.siege
            ? `Miejscowości zdobyte przez nacierających: ${attackerHolds(sim)} z ${sim.siege.defended.length}`
            : `Punkty zwycięstwa: ${Math.floor(me.victory)} : ${Math.floor(them.victory)}`
        }`;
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
  (window as unknown as { __rts: unknown }).__rts = { sim, cam, controls, view, ai, units, effects, decals, cars, farm, mem };
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
