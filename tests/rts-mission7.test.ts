import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { MissionState, resolveBridgeForObjective, resolvePlace, setupMission } from '../src/rts/campaign/mission';
import { CAMPAIGN_CATALOG, MISSIONS, missionById } from '../src/rts/campaign/missions';
import { buildMissionPanel } from '../src/rts/campaign/missionUi';
import { resolveForceSpec } from '../src/rts/campaign/roles';
import type { ForceDef, MissionDef, TriggerAction } from '../src/rts/campaign/types';
import { BRIDGE, type Faction, type Round, type Side, type UnitKey } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { applyBlastToBridges } from '../src/rts/sim/bridges';
import { launchLancetDrone } from '../src/rts/sim/drones';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const def = missionById('m7-mostki')!;
const FACTIONS = ['pl', 'nato'] as const;

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
    sim.events.length = 0;
  }
}

function newMission(faction: 'pl' | 'nato', difficulty: 'normal' | 'hard' = 'normal', d: MissionDef = def) {
  const sim = new Sim(map, 7, [faction, 'ru'] as [Faction, Faction], d);
  const state = setupMission(sim, d, faction, difficulty);
  return { sim, state };
}

function killEnemies(sim: Sim): void {
  for (const u of sim.unitList) if (u.side === 1 && u.alive) sim.destroy(u, false, 0);
}

function eventForces(actions: TriggerAction[]): ForceDef[] {
  const out: ForceDef[] = [];
  for (const a of actions) {
    if (a.kind === 'reinforce') out.push(...a.forces);
    else if (a.kind === 'wave') out.push(...a.wave.forces, ...(a.wave.hardForces ?? []));
  }
  return out;
}

describe('mission 7: Mostki', () => {
  it('is registered, available and structurally valid', () => {
    expect(def).toBeDefined();
    expect(MISSIONS.filter((m) => m.id === 'm7-mostki')).toHaveLength(1);
    expect(def.index).toBe(7);
    expect(CAMPAIGN_CATALOG.find((c) => c.id === 'm7-mostki')?.available).toBe(true);
    expect(def.briefing).toHaveLength(3);
    expect(def.briefingHard).toBeDefined();
    expect(def.debriefWin.length).toBeGreaterThan(0);
    expect(def.debriefLose.length).toBeGreaterThan(0);

    expect(def.phases?.map((p) => p.phase)).toEqual([1, 2]);
    expect(def.phases![0]!.timeLimit).toBe(1200);
    expect(def.phases![1]!.timeLimit).toBe(1500);
    expect(def.fail.timeLimit!).toBeGreaterThanOrEqual(2400);
    expect(def.bridges?.destructible).toBe(true);
    expect(def.support?.air).toMatchObject({ kind: 'jets', aircraft: [{ id: 'f16', uses: 2 }, { id: 'f35', uses: 1 }] });
    expect(def.player.points).toBe(0);
    expect(def.player.income).toBe(false);
    expect(def.player.carryOverAt).toBeDefined();
    expect(def.enemy.defendSites).toEqual(['Mostki']);

    // no em dashes in player-facing text
    const text = JSON.stringify([def.title, def.briefing, def.briefingHard, def.debriefWin, def.debriefLose, def.objectives, def.phases, def.events]);
    expect(text).not.toContain('—');

    const ids = def.objectives.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    const trigIds = (def.events ?? []).map((e) => e.id);
    expect(new Set(trigIds).size).toBe(trigIds.length);
    const phases = new Set((def.phases ?? []).map((p) => p.phase));
    for (const o of def.objectives) expect(phases.has(o.phase ?? 1)).toBe(true);
    for (const e of def.events ?? []) {
      expect(phases.has(e.phase ?? 1)).toBe(true);
      if (e.when.kind === 'phase') expect(e.when.delay ?? 0).toBeLessThan(1500);
    }

    // every site named in a place exists on the campaign map
    const names = new Set(CAMPAIGN_LAYOUT.settlements.map((s) => s.name));
    const json = JSON.stringify(def);
    for (const m of json.matchAll(/"site":"([^"]+)"/g)) expect(names.has(m[1]!)).toBe(true);
  });

  it('has three relief waves, a Lancet strike and an artillery strike every 5 minutes of phase 2', () => {
    const events = def.events ?? [];
    const waves = events.filter((e) => e.actions.some((a) => a.kind === 'wave'));
    expect(waves.map((e) => (e.when.kind === 'phase' ? e.when.delay : -1))).toEqual([120, 540, 960]);
    for (const e of waves) {
      for (const a of e.actions) {
        if (a.kind !== 'wave') continue;
        expect(a.wave.target).toEqual({ site: 'Mostki', dx: -14, dz: -13 });
        expect(a.wave.route!.length).toBeGreaterThan(0);
      }
    }
    const lancets = events.filter((e) => e.actions.some((a) => a.kind === 'fpvWave' && a.lancet));
    expect(lancets.length).toBeGreaterThan(0);

    const arty = events.filter((e) => e.actions.some((a) => a.kind === 'bombardment'));
    expect(arty.map((e) => (e.when.kind === 'phase' ? e.when.delay : -1))).toEqual([300, 600, 900, 1200]);
    const weapons = arty.map((e) => (e.actions[0] as Extract<TriggerAction, { kind: 'bombardment' }>).weapon);
    expect(weapons).toEqual(['howitzer', 'mlrs', 'howitzer', 'mlrs']);
    // each strike is announced by a message beforehand
    const warns = events.filter((e) => e.id.startsWith('m7-arty-warn'));
    expect(warns).toHaveLength(4);
  });

  it('resolves every force (start, reinforcements, waves) for both factions', () => {
    for (const faction of FACTIONS) {
      const all = [...def.player.forces, ...def.enemy.forces, ...(def.enemy.hardForces ?? [])];
      for (const e of def.events ?? []) all.push(...eventForces(e.actions));
      for (const f of all) {
        const spec = resolveForceSpec(f, faction);
        expect(spec.units.length).toBeGreaterThan(0);
      }
    }
  });

  for (const faction of FACTIONS) {
    it(`loads with setupMission for ${faction}: phase 1, garrison in Mostki, destructible bridges`, () => {
      const { sim, state } = newMission(faction);
      expect(state.phase).toBe(1);
      expect(state.result).toBe(-1);
      expect(sim.bridges.length).toBeGreaterThan(0);
      expect(sim.bridges.every((b) => b.state === 'intact' && b.hp === BRIDGE.hp)).toBe(true);

      const mostki = sim.map.settlements.find((s) => s.name === 'Mostki')!;
      const enemy = sim.unitList.filter((u) => u.side === 1 && u.alive);
      expect(enemy.length).toBeGreaterThanOrEqual(5);
      for (const u of enemy) expect(Math.hypot(u.x - mostki.x, u.z - mostki.z)).toBeLessThan(mostki.r + 150);
      expect(enemy.filter((u) => u.key === 'bmp2m')).toHaveLength(1);
      expect(enemy.filter((u) => u.key === 't72b3m')).toHaveLength(0);
      expect(enemy.filter((u) => u.key === 'ruAtgm')).toHaveLength(1);
      expect(enemy.filter((u) => u.key === 'ruInf').length).toBeGreaterThanOrEqual(3);
      // phase 1: the enemy holds the west-bank bridgehead only
      for (const u of enemy) expect(u.x).toBeLessThan(mostki.x);

      const own = sim.unitList.filter((u) => u.side === 0 && u.alive);
      expect(own.length).toBeGreaterThan(5);
      for (const u of own) expect(u.x).toBeLessThan(mostki.x - 500);
      expect(own.some((u) => u.spec.cls === 'tank')).toBe(true);
      expect(own.some((u) => u.spec.cls === 'supply')).toBe(true);
      expect(sim.mission!.airSupport?.kind).toBe('jets');

      const hard = newMission(faction, 'hard');
      expect(hard.sim.unitList.filter((u) => u.side === 1).length).toBeGreaterThan(sim.unitList.filter((u) => u.side === 1).length);
    });
  }

  it('shows phase 1 objectives and hides phase 2 objectives until phase 2', () => {
    const { sim, state } = newMission('pl');
    const p1 = buildMissionPanel(sim)!;
    expect(p1.title).toBe('Faza 1: Oczyść Mostki');
    expect(p1.objectives.map((o) => o.text)).toEqual([
      '☐ Oczyść Mostki z nieprzyjaciela',
      '☐ Zdobądź Mostki',
      expect.stringContaining('☐ Nie niszcz mostu (most 100%)'),
    ]);
    expect(p1.timeLeft).toBe('Pozostały czas: 20:00');
    // hidden phase 2 objectives stay active in the state
    expect(state.objectives.find((o) => o.id === 'hold-mostki')!.status).toBe('active');
    expect(p1.objectives.some((o) => o.text.includes('25 minut'))).toBe(false);
    expect(p1.objectives.some((o) => o.text.includes('zestrzeli'))).toBe(false);
  });

  it('points the bridge objectives at the real bridge nearest the middle of Mostki', () => {
    const { sim } = newMission('pl');
    const mostki = sim.map.settlements.find((s) => s.name === 'Mostki')!;
    const protects = def.objectives.filter((o) => o.kind === 'protect');
    expect(protects.map((o) => o.phase)).toEqual([1, 2]);
    const nearest = sim.bridges.reduce((best, b) =>
      Math.hypot(b.x - mostki.x, b.z - mostki.z) < Math.hypot(best.x - mostki.x, best.z - mostki.z) ? b : best,
    );
    for (const o of protects) {
      if (o.kind !== 'protect') continue;
      const br = resolveBridgeForObjective(sim, o.bridge, 0);
      expect(br).not.toBeNull();
      expect(br!.index).toBe(nearest.index);
      expect(Math.hypot(br!.x - mostki.x, br!.z - mostki.z)).toBeLessThan(40);
    }
    // the wave target is the same bridge position
    const target = resolvePlace(sim, { site: 'Mostki', dx: -14, dz: -13 }, 1);
    expect(Math.hypot(target.x - nearest.x, target.z - nearest.z)).toBeLessThan(5);
  });

  for (const faction of FACTIONS) {
    it(`advances to phase 2 once Mostki is cleared and taken (${faction}), then spawns the reinforcements`, () => {
      const { sim, state } = newMission(faction);
      stepSeconds(sim, 3);
      expect(state.phase).toBe(1);

      killEnemies(sim);
      const mostki = sim.objectives.find((o) => o.site.name === 'Mostki')!;
      expect(mostki.owner).toBe(1);
      stepSeconds(sim, 25);
      // cleared, but not yet owned by the player: still phase 1
      expect(state.phase).toBe(1);
      expect(state.objectives.find((o) => o.id === 'clear-mostki')!.status).toBe('done');

      const before = sim.unitList.filter((u) => u.side === 0 && u.alive);
      mostki.owner = 0;
      mostki.control = 1;
      stepSeconds(sim, 2);
      expect(state.phase).toBe(2);
      expect(state.result).toBe(-1);
      expect(state.objectives.find((o) => o.id === 'protect-bridge-1')!.status).toBe('done');
      const phaseStart = state.phaseStartedAt;

      const p2 = buildMissionPanel(sim)!;
      expect(p2.title).toBe('Faza 2: Utrzymaj most');
      expect(p2.objectives.map((o) => o.text.slice(0, 1))).toEqual(['☑', '☑', '☑', '☐', '☐', '☐']);
      expect(p2.objectives.some((o) => /Utrzymaj Mostki przez 25 minut \(2[45]:\d\d\)/.test(o.text))).toBe(true);
      expect(p2.objectives.some((o) => o.text.includes('zestrzeli co najmniej 3 drony albo samoloty (0/3)'))).toBe(true);
      expect(p2.objectives.find((o) => o.text.includes('zestrzeli'))!.secondary).toBe(true);

      // reinforcements on phase 2 start + 5 s
      expect(state.firedTriggers).not.toContain('m7-reinforcements');
      stepSeconds(sim, 6);
      expect(state.firedTriggers).toContain('m7-reinforcements');
      const after = sim.unitList.filter((u) => u.side === 0 && u.alive);
      const beforeIds = new Set(before.map((u) => u.id));
      const fresh = after.filter((u) => !beforeIds.has(u.id));
      const count = (k: UnitKey) => fresh.filter((u) => u.key === k).length;
      if (faction === 'pl') {
        expect(count('k2')).toBe(3);
        expect(count('poprad')).toBe(1);
        expect(count('narew')).toBe(1);
      } else {
        expect(count('m1a2')).toBe(3);
        expect(count('mshorad')).toBe(2);
      }
      // they enter from the west edge, well clear of the town
      for (const u of fresh) expect(u.x).toBeLessThan(-3000);
      expect(sim.time).toBeGreaterThanOrEqual(phaseStart + 5);

      // nothing else of phase 2 has fired yet
      expect(state.firedTriggers).toEqual(['m7-reinforcements']);
    }, 60000);
  }

  it('fails the mission when the bridge is destroyed in phase 2', () => {
    const { sim, state } = newMission('pl');
    killEnemies(sim);
    const mostki = sim.objectives.find((o) => o.site.name === 'Mostki')!;
    mostki.owner = 0;
    mostki.control = 1;
    stepSeconds(sim, 26);
    expect(state.phase).toBe(2);

    const br = resolveBridgeForObjective(sim, { site: 'Mostki', dx: -14, dz: -13 }, 0)!;
    const heavy: Round = {
      id: 'HE', label: 'test', v0: 0, k: 0, pen0: 0, penLossPerKm: 0, damage: 400, ricochetDeg: 90,
      blastRadius: 12, tracer: [1, 1, 1], effect: 'he', guided: false, lethalRadius: 12,
    } as Round;
    applyBlastToBridges(sim, br.x, br.z, heavy, 1);
    expect(br.state).toBe('destroyed');
    stepSeconds(sim, 2);
    expect(state.result).toBe(0);
    expect(state.failReason).toBe('Most został zniszczony.');
  });

  it('a relief wave marches on the bridge even though the enemy posture is "defend"', () => {
    const noGarrison: MissionDef = { ...def, enemy: { ...def.enemy, forces: [], hardForces: [] } };
    const { sim, state } = newMission('pl', 'normal', noGarrison);
    const ai = new AiCommander(1 as Side, 1, { posture: 'defend', buy: false, defendSites: ['Mostki'] });
    // jump straight to phase 2, 121 s in, so wave 1 fires
    state.phase = 2;
    state.phaseStartedAt = -121;
    const town = sim.objectives.find((o) => o.site.name === 'Mostki')!;
    town.owner = 0;
    town.control = 1;
    stepSeconds(sim, 3, ai);
    expect(state.firedTriggers).toContain('m7-wave1');
    const waveIds = state.pendingWaves.length > 0 ? state.pendingWaves.flatMap((w) => w.unitIds) : [];
    const units = sim.unitList.filter((u) => u.side === 1 && u.alive && !u.isInfantry);
    expect(units.length).toBe(3);
    expect(waveIds.length + units.length).toBeGreaterThan(0);
    // north vehicles come from the z = -1200 entry, the south one from z = +1200, all from the east edge
    for (const u of units) expect(u.x).toBeGreaterThan(3000);
    expect(units.filter((u) => u.z < 0)).toHaveLength(2);
    expect(units.filter((u) => u.z > 0)).toHaveLength(1);

    const bridge = sim.bridges[0]!;
    const dist = () => units.reduce((a, u) => a + Math.hypot(u.x - bridge.x, u.z - bridge.z), 0) / units.length;
    const d0 = dist();
    stepSeconds(sim, 40, ai);
    expect(state.pendingWaves).toHaveLength(0);
    expect(dist()).toBeLessThan(d0 - 200);
  }, 60000);

  describe('airKills objective', () => {
    it('is a secondary phase 2 objective counting Narew and M-SHORAD kills', () => {
      const o = def.objectives.find((x) => x.id === 'air-kills')!;
      expect(o.kind).toBe('airKills');
      expect(o.primary).toBe(false);
      expect(o.phase).toBe(2);
      if (o.kind === 'airKills') {
        expect(o.unitKeys).toEqual(['narew', 'mshorad']);
        expect(o.required).toBe(3);
      }
    });

    it('credits only player units whose key is listed, completes the objective and shows progress', () => {
      const { sim, state } = newMission('pl');
      const narew = sim.spawn('narew', 0, -1500, 400, 0);
      const poprad = sim.spawn('poprad', 0, -1500, 440, 0);
      const enemyAa = sim.spawn('pancyr', 1, 1500, 400, 0);
      state.phase = 2;
      state.phaseStartedAt = 0;
      const town = sim.objectives.find((o) => o.site.name === 'Mostki')!;
      town.owner = 0;
      town.control = 1;

      state.creditAirKill(poprad);
      state.creditAirKill(enemyAa);
      state.creditAirKill(undefined);
      expect(state.airKillCount(['narew', 'mshorad'])).toBe(0);
      expect(state.airKillCount(['poprad'])).toBe(1);

      state.creditAirKill(narew);
      state.creditAirKill(narew);
      expect(state.airKillCount(['narew', 'mshorad'])).toBe(2);
      stepSeconds(sim, 1);
      expect(buildMissionPanel(sim)!.objectives.find((l) => l.text.includes('zestrzeli'))!.text).toContain('(2/3)');
      expect(state.objectives.find((x) => x.id === 'air-kills')!.status).toBe('active');

      state.creditAirKill(narew);
      stepSeconds(sim, 1);
      expect(state.objectives.find((x) => x.id === 'air-kills')!.status).toBe('done');
      expect(buildMissionPanel(sim)!.objectives.find((l) => l.text.includes('zestrzeli'))!.text).toContain('(3/3)');
    });

    it('a Narew shooting down an enemy Lancet is credited', () => {
      const bare: MissionDef = { ...def, enemy: { ...def.enemy, forces: [], hardForces: [] } };
      const { sim, state } = newMission('pl', 'normal', bare);
      const mostki = sim.map.settlements.find((s) => s.name === 'Mostki')!;
      const x = mostki.x - 1300;
      const z = 700;
      const narew = sim.spawn('narew', 0, x, z, Math.PI / 2);
      narew.holdFire = false;
      const drone = launchLancetDrone(sim, 1, x + 1700, z, x, z, narew.id)!;
      expect(drone).not.toBeNull();
      let down = false;
      for (let i = 0; i < 30 * 60 && !down; i++) {
        sim.step();
        sim.events.length = 0;
        down = drone.shotDown;
      }
      expect(down).toBe(true);
      expect(state.airKillsByKey.narew).toBe(1);
      expect(state.airKillCount(['narew', 'mshorad'])).toBe(1);
    }, 60000);

    it('survives MissionState.toPlain/fromPlain and saveGame/loadGame', () => {
      const { sim, state } = newMission('pl');
      state.airKillsByKey = { narew: 2, mshorad: 1 };
      expect(MissionState.fromPlain(state.toPlain()).airKillsByKey).toEqual({ narew: 2, mshorad: 1 });
      expect(MissionState.fromPlain(JSON.parse(JSON.stringify(state.toPlain()))).airKillCount(['narew', 'mshorad'])).toBe(3);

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
      const loaded = loadGame(JSON.parse(JSON.stringify(saveGame(sim, ai, meta))), map);
      expect(loaded.sim.mission?.airKillsByKey).toEqual({ narew: 2, mshorad: 1 });
      expect(loaded.sim.bridges).toHaveLength(sim.bridges.length);

      // a fresh state serialises without the field and loads as empty
      const fresh = newMission('pl').state;
      expect(fresh.toPlain().airKillsByKey).toBeUndefined();
      expect(MissionState.fromPlain(fresh.toPlain()).airKillsByKey).toEqual({});
    });
  });
});
