import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import {
  callMissionJet,
  MissionState,
  resolveBridgeForObjective,
  setupMission,
} from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import { buildMissionPanel, getAirSupportPanelState } from '../src/rts/campaign/missionUi';
import type { MissionDef } from '../src/rts/campaign/types';
import { type Faction, type Side, SPEC } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { applyBlast } from '../src/rts/sim/damage';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

function makeClonedMission(overrides?: Partial<MissionDef>): MissionDef {
  const base = MISSIONS[0]!;
  return {
    ...base,
    id: 'test-phases',
    index: 99,
    title: 'Test faz',
    area: { x0: -4096, x1: 4096, z0: -4096, z1: 4096 },
    player: { ...base.player, forces: [], points: 0, income: false, roles: [] },
    enemy: { ...base.enemy, forces: [], hardForces: [], buy: false, points: 0, defendSites: ['Lipnik'] },
    objectives: [],
    depots: undefined,
    events: undefined,
    phases: undefined,
    bridges: undefined,
    support: undefined,
    fail: {},
    ...overrides,
  };
}

function stepSeconds(sim: Sim, seconds: number): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('mission phases, bridge protect, and fixed-wing air support', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('(a) advances through phases, emits phase message, fires delayed phase trigger, and measures hold from phaseStartedAt', () => {
    const def = makeClonedMission({
      phases: [
        { phase: 1, title: 'Faza 1: Zdobądź Lipnik' },
        { phase: 2, title: 'Faza 2: Utrzymaj Lipnik', message: 'Utrzymaj miasteczko przed kontratakiem!' },
      ],
      objectives: [
        { id: 'p1-cap', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true, phase: 1 },
        { id: 'p2-hold', kind: 'hold', site: 'Lipnik', seconds: 30, label: 'Utrzymaj Lipnik 30 s', primary: true, phase: 2 },
      ],
      events: [
        {
          id: 'ev-phase2-msg',
          when: { kind: 'phase', phase: 2, delay: 5 },
          actions: [{ kind: 'message', text: 'Faza 2 trwa już 5 sekund!' }],
        },
      ],
    });

    const sim = new Sim(map, 101, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');

    expect(state.phase).toBe(1);
    expect(state.phaseStartedAt).toBe(0);

    // Phase 2 objective is hidden from panel and kept active during phase 1
    const panel1 = buildMissionPanel(sim)!;
    expect(panel1.title).toBe('Faza 1: Zdobądź Lipnik');
    expect(panel1.objectives).toHaveLength(1);
    expect(panel1.objectives[0]!.text).toBe('☐ Zdobądź Lipnik');
    expect(state.objectives[1]!.status).toBe('active');

    // Run 15.1 s (15 whole mission seconds) before capturing Lipnik
    stepSeconds(sim, 15.1);
    expect(state.phase).toBe(1);
    expect(state.result).toBe(-1);
    expect(state.firedTriggers).toEqual([]);

    // Capture Lipnik -> advances to phase 2 without winning
    const lipnik = sim.objectives.find((o) => o.site.name === 'Lipnik')!;
    lipnik.owner = 0;
    lipnik.control = 1;
    sim.events.length = 0;
    stepSeconds(sim, 1);

    expect(state.result).toBe(-1);
    expect(sim.winner).toBe(-1);
    expect(state.phase).toBe(2);
    expect(state.phaseStartedAt).toBeCloseTo(16, 0.2);
    expect(sim.events.some((e) => e.t === 'message' && e.text === 'Utrzymaj miasteczko przed kontratakiem!')).toBe(true);
    expect(state.firedTriggers).toEqual([]);

    const panel2 = buildMissionPanel(sim)!;
    expect(panel2.title).toBe('Faza 2: Utrzymaj Lipnik');
    expect(panel2.objectives).toHaveLength(2);
    expect(panel2.objectives[0]!.status).toBe('done');
    expect(panel2.objectives[1]!.text).toContain('☐ Utrzymaj Lipnik 30 s (00:30)');

    // After 4 s in phase 2, delay=5 trigger has not fired yet
    stepSeconds(sim, 4);
    expect(state.firedTriggers).toEqual([]);

    // After 2 more s (6 s in phase 2 >= 5 s delay), phase trigger fires
    sim.events.length = 0;
    stepSeconds(sim, 2);
    expect(state.firedTriggers).toContain('ev-phase2-msg');
    expect(sim.events.some((e) => e.t === 'message' && e.text === 'Faza 2 trwa już 5 sekund!')).toBe(true);

    // At sim.time ~ 35 s (> 30 s mission time, but only ~19 s into phase 2), hold must NOT complete yet
    stepSeconds(sim, 13);
    expect(state.result).toBe(-1);
    expect(state.objectives[1]!.status).toBe('active');
    const panelMid = buildMissionPanel(sim)!;
    expect(panelMid.objectives[1]!.text).toBe('☐ Utrzymaj Lipnik 30 s (00:11)');

    // After completing 30 s from phaseStartedAt, mission wins
    stepSeconds(sim, 12);
    expect(state.objectives[1]!.status).toBe('done');
    expect(state.result).toBe(1);
    expect(sim.winner).toBe(0);
  });

  it('(b) fails the mission when a phase timeLimit expires before its primaries are done', () => {
    const def = makeClonedMission({
      phases: [
        { phase: 1, title: 'Faza 1: Szybki atak', timeLimit: 20 },
        { phase: 2, title: 'Faza 2: Obrona' },
      ],
      objectives: [
        { id: 'p1-cap', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true, phase: 1 },
        { id: 'p2-hold', kind: 'hold', site: 'Lipnik', seconds: 30, label: 'Utrzymaj Lipnik', primary: true, phase: 2 },
      ],
    });

    const sim = new Sim(map, 102, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');

    expect(buildMissionPanel(sim)!.timeLeft).toBe('Pozostały czas: 00:20');

    stepSeconds(sim, 19);
    expect(state.result).toBe(-1);

    stepSeconds(sim, 3);
    expect(state.result).toBe(0);
    expect(sim.winner).toBe(1);
    expect(state.failReason).toBe('Nie zdążono wykonać zadań fazy.');
  });

  it('(c) protect objective tracks bridge health and fails immediately when the bridge is destroyed', () => {
    const bridgeIdx = 0;
    const b = map.bridges[bridgeIdx]!;
    const midX = (b.ax + b.bx) / 2;
    const midZ = (b.az + b.bz) / 2;
    const lipnikSite = map.settlements.find((s) => s.name === 'Lipnik')!;

    const def = makeClonedMission({
      bridges: { destructible: true },
      objectives: [
        { id: 'p1-cap', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true, phase: 1 },
        {
          id: 'p1-protect',
          kind: 'protect',
          bridge: { site: 'Lipnik', dx: midX - lipnikSite.x, dz: midZ - lipnikSite.z },
          label: 'Chroń most',
          primary: true,
          phase: 1,
        },
      ],
    });

    // Intact bridge completes with other primaries
    const simWin = new Sim(map, 103, ['pl', 'ru'], def);
    const stWin = setupMission(simWin, def, 'pl');
    expect(resolveBridgeForObjective(simWin, { site: 'Lipnik', dx: midX - lipnikSite.x, dz: midZ - lipnikSite.z }, 0)?.index).toBe(bridgeIdx);
    expect(buildMissionPanel(simWin)!.objectives[1]!.text).toBe('☐ Chroń most (most 100%)');

    const lipnikWin = simWin.objectives.find((o) => o.site.name === 'Lipnik')!;
    lipnikWin.owner = 0;
    lipnikWin.control = 1;
    stepSeconds(simWin, 2);
    expect(stWin.objectives[1]!.status).toBe('done');
    expect(stWin.result).toBe(1);

    // Damaging then destroying the bridge fails immediately
    const sim = new Sim(map, 104, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    const bs = sim.bridges[bridgeIdx]!;
    const he = SPEC.krab.weapons[0]!.round!;

    applyBlast(sim, midX, b.deckY, midZ, he, 1);
    stepSeconds(sim, 2);
    expect(state.result).toBe(-1);
    expect(bs.hp).toBeLessThan(bs.maxHp);
    const expectedPct = Math.round((bs.hp / bs.maxHp) * 100);
    expect(buildMissionPanel(sim)!.objectives[1]!.text).toBe(`☐ Chroń most (most ${expectedPct}%)`);

    for (let i = 0; i < 40 && bs.state !== 'destroyed'; i++) {
      applyBlast(sim, midX, b.deckY, midZ, he, 1);
    }
    expect(bs.state).toBe('destroyed');

    stepSeconds(sim, 2);
    expect(state.objectives[1]!.status).toBe('failed');
    expect(state.result).toBe(0);
    expect(sim.winner).toBe(1);
    expect(state.failReason).toBe('Most został zniszczony.');
  });

  it('(d) jets support handles F-16 and F-35 uses, shared cooldown, accuracy, and F-35 stealth before bomb release', () => {
    const def = makeClonedMission({
      enemy: { ...MISSIONS[0]!.enemy, forces: [], hardForces: [], buy: false, points: 0, defendSites: [] },
      objectives: [{ id: 'obj-hold', kind: 'hold', site: 'Lipnik', seconds: 9999, label: 'Test', primary: true }],
      support: {
        air: {
          kind: 'jets',
          cooldown: 60,
          aircraft: [
            { id: 'f16', uses: 2, hardUses: 1 },
            { id: 'f35', uses: 1 },
          ],
        },
      },
    });

    // Hard difficulty uses hardUses override for F-16
    const simHard = new Sim(map, 105, ['pl', 'ru'], def);
    const stHard = setupMission(simHard, def, 'pl', 'hard');
    expect(stHard.airSupport?.aircraft).toEqual([
      { id: 'f16', usesLeft: 1 },
      { id: 'f35', usesLeft: 1 },
    ]);

    // Find a flat open spot for bomb impacts
    let spot: [number, number] | null = null;
    for (let x = -2200; x < -800 && !spot; x += 100) {
      for (let z = -2200; z < 2200 && !spot; z += 100) {
        if (
          [[0, 0], [50, 0], [-50, 0], [0, 50], [0, -50]].every(
            ([dx, dz]) => map.coverAt(x + dx!, z + dz!) === COVER.OPEN,
          )
        ) {
          spot = [x, z];
        }
      }
    }
    const [tx, tz] = spot!;

    const sim = new Sim(map, 106, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl', 'normal');

    const panel0 = getAirSupportPanelState(sim, 0);
    expect(panel0.offered).toBe(true);
    expect(panel0.kind).toBe('jets');
    if (panel0.kind === 'jets') {
      expect(panel0.first).toMatchObject({ id: 'f16', usesLeft: 2, disabled: false, text: 'Nalot F-16C (2) [N]' });
      expect(panel0.second).toMatchObject({ id: 'f35', usesLeft: 1, disabled: false, text: 'Uderzenie F-35A (1) [P]' });
    }

    // Spawn enemy target truck and a Pancyr AA system near the target
    const target = sim.spawn('kamaz', 1, tx, tz, -Math.PI / 2);
    const pancyr = sim.spawn('pancyr', 1, tx - 300, tz, -Math.PI / 2);
    const pancyrInitialAmmo = pancyr.weapons.map((w) => w.ammo);

    // Call F-35A strike
    expect(callMissionJet(sim, 0, 'f35', tx, tz)).toBe(true);
    expect(sim.airstrikes).toHaveLength(1);
    expect(sim.airstrikes[0]!.aircraft).toBe('f35');
    expect(state.airSupport?.aircraft).toEqual([
      { id: 'f16', usesLeft: 2 },
      { id: 'f35', usesLeft: 0 },
    ]);

    // Shared cooldown blocks F-16C immediately
    expect(callMissionJet(sim, 0, 'f16', tx, tz)).toBe(false);
    const panelCd = getAirSupportPanelState(sim, 0);
    expect(panelCd.kind).toBe('jets');
    if (panelCd.kind === 'jets') {
      expect(panelCd.first.disabled).toBe(true);
      expect(panelCd.first.text).toContain('60 s');
      expect(panelCd.second!.disabled).toBe(true);
      expect(panelCd.second!.usesLeft).toBe(0);
    }

    // Step through the F-35 run: AA must NOT fire before bombs are released
    const f35Impacts: [number, number][] = [];
    for (let i = 0; i < 30 * 60 && sim.airstrikes.length > 0; i++) {
      const strike = sim.airstrikes[0];
      const preDrop = Boolean(strike && strike.bombsLeft > 0);
      sim.step();
      if (preDrop) {
        expect(pancyr.firedAt).toBeLessThan(0);
        expect(pancyr.weapons.map((w) => w.ammo)).toEqual(pancyrInitialAmmo);
      }
      for (const e of sim.events) if (e.t === 'bomb') f35Impacts.push([e.x, e.z]);
      sim.events.length = 0;
    }

    const nearTargetBombs = f35Impacts.filter(([bx, bz]) => Math.hypot(bx - tx, bz - tz) < 50);
    expect(nearTargetBombs).toHaveLength(2);
    const f35Miss = nearTargetBombs.map(([bx, bz]) => Math.hypot(bx - tx, bz - tz));
    expect(Math.min(...f35Miss)).toBeLessThan(25);
    expect(!target.alive || target.hp < target.spec.hp).toBe(true);

    // Advance past shared 60 s cooldown
    stepSeconds(sim, 61);
    expect(callMissionJet(sim, 0, 'f35', tx, tz)).toBe(false);
    expect(callMissionJet(sim, 0, 'f16', tx, tz)).toBe(true);
    expect(sim.airstrikes[0]!.aircraft).toBe('f16');
    expect(state.airSupport?.aircraft).toEqual([
      { id: 'f16', usesLeft: 1 },
      { id: 'f35', usesLeft: 0 },
    ]);

    const f16Impacts: [number, number][] = [];
    for (let i = 0; i < 30 * 60 && sim.airstrikes.length > 0; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'bomb') f16Impacts.push([e.x, e.z]);
      sim.events.length = 0;
    }
    expect(f16Impacts.length).toBeGreaterThan(0);
    expect(Math.min(...f16Impacts.map(([bx, bz]) => Math.hypot(bx - tx, bz - tz)))).toBeLessThan(40);
  }, 60000);

  it('(e) saveGame/loadGame and MissionState.fromPlain preserve phase, phaseStartedAt, and jet uses', () => {
    const def = makeClonedMission({
      phases: [
        { phase: 1, title: 'Faza 1' },
        { phase: 2, title: 'Faza 2' },
      ],
      objectives: [
        { id: 'p1-cap', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true, phase: 1 },
        { id: 'p2-hold', kind: 'hold', site: 'Lipnik', seconds: 40, label: 'Utrzymaj Lipnik', primary: true, phase: 2 },
      ],
      support: {
        air: {
          kind: 'jets',
          cooldown: 90,
          aircraft: [
            { id: 'f16', uses: 2 },
            { id: 'f35', uses: 1 },
          ],
        },
      },
    });

    MISSIONS.push(def);
    try {
      const sim = new Sim(map, 107, ['pl', 'ru'], def);
      const state = setupMission(sim, def, 'pl', 'normal');

      stepSeconds(sim, 10.1);
      const lipnik = sim.objectives.find((o) => o.site.name === 'Lipnik')!;
      lipnik.owner = 0;
      lipnik.control = 1;
      stepSeconds(sim, 1);

      expect(state.phase).toBe(2);
      expect(state.phaseStartedAt).toBeCloseTo(11, 0.2);

      expect(callMissionJet(sim, 0, 'f16', -1500, 0)).toBe(true);

      const rt = MissionState.fromPlain(state.toPlain());
      expect(rt.phase).toBe(state.phase);
      expect(rt.phaseStartedAt).toBe(state.phaseStartedAt);
      expect(rt.airSupport).toEqual(state.airSupport);

      const ai = new AiCommander(1 as Side, 1);
      const meta = {
        seed: CAMPAIGN_LAYOUT.seed,
        side: 0 as Side,
        factions: ['pl', 'ru'] as [Faction, Faction],
        difficulty: 1,
        savedAt: 0,
        camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
        mission: { id: def.id, faction: 'pl' as const },
      };

      const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
      const loaded = loadGame(saved, map);

      expect(loaded.sim.mission?.phase).toBe(2);
      expect(loaded.sim.mission?.phaseStartedAt).toBeCloseTo(state.phaseStartedAt, 5);
      expect(loaded.sim.mission?.airSupport).toEqual({
        kind: 'jets',
        cooldown: 90,
        readyAt: state.airSupport!.readyAt,
        aircraft: [
          { id: 'f16', usesLeft: 1 },
          { id: 'f35', usesLeft: 1 },
        ],
      });
      expect(loaded.sim.airstrikes[0]?.aircraft).toBe('f16');

      // Loaded mission continues hold timer from restored phaseStartedAt
      stepSeconds(loaded.sim, 25);
      expect(loaded.sim.mission?.result).toBe(-1);
      stepSeconds(loaded.sim, 16);
      expect(loaded.sim.mission?.result).toBe(1);
    } finally {
      const idx = MISSIONS.indexOf(def);
      if (idx >= 0) MISSIONS.splice(idx, 1);
    }
  });
});
