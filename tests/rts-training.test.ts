// The training mission: every lesson can be finished the way it says, in order, and nothing blocks it.
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { missionPackages, setupMission } from '../src/rts/campaign/mission';
import { campaignMissions, missionById } from '../src/rts/campaign/missions';
import { LESSONS, Training, type TrainingView } from '../src/rts/campaign/training';
import { TRAINING } from '../src/rts/campaign/trainingMission';
import type { WestFaction } from '../src/rts/campaign/types';
import { SIM_DT } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { buyPackage } from '../src/rts/sim/battle';
import { launchReconDrone } from '../src/rts/sim/drones';
import { orderEmbark, orderFireMission, orderFront, orderGarrison, orderMove, orderUnload } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const newAi = () => new AiCommander(1, 1, { posture: 'defend', buy: false, defendSites: ['Wólka'] });

function begin(west: WestFaction, seed = 5) {
  const sim = new Sim(map, seed, [west, 'ru'], TRAINING);
  const state = setupMission(sim, TRAINING, west);
  const v: TrainingView = { cam: { tx: -3620, tz: 2260, dist: 900, yaw: 1 }, selection: [], paused: false, speed: 1, groups: 0 };
  return { sim, state, v: v as { -readonly [K in keyof TrainingView]: TrainingView[K] }, training: new Training(sim, state), ai: newAi() };
}
type Run = ReturnType<typeof begin>;

function play(r: Run, seconds: number, until: () => boolean = () => false): void {
  for (let t = 0; t < seconds && !until(); t += SIM_DT) {
    if (!r.v.paused) {
      r.sim.step();
      r.ai.update(r.sim);
      r.sim.events.length = 0;
    }
    r.training.update(SIM_DT, r.v);
  }
}

const own = (r: Run, f: (u: Unit) => boolean) => r.sim.unitList.filter((u) => u.side === 0 && u.alive && f(u));
const tanks = (r: Run) => own(r, (u) => u.spec.cls === 'tank');
const ifv = (r: Run) => own(r, (u) => u.spec.cls === 'ifv')[0]!;
const squad = (r: Run) => own(r, (u) => u.isInfantry)[0]!;
const id = (r: Run) => r.training.card()?.lesson.id;

/** Does what each lesson asks, at the place it points to. */
const DO: Record<string, (r: Run) => void> = {
  pan: (r) => (r.v.cam = { ...r.v.cam, tx: r.v.cam.tx + 200 }),
  zoom: (r) => (r.v.cam = { ...r.v.cam, dist: 400 }),
  turn: (r) => (r.v.cam = { ...r.v.cam, yaw: 2 }),
  select: (r) => (r.v.selection = [tanks(r)[0]!]),
  move: (r) => orderMove(r.sim, [tanks(r)[0]!], r.training.mark()!.x, r.training.mark()!.z),
  pause: (r) => {
    r.v.paused = true;
    play(r, 1);
    expect(id(r)).toBe('pause');
    r.v.paused = false;
  },
  speed: (r) => (r.v.speed = 2),
  many: (r) => (r.v.selection = own(r, (u) => u.onMap)),
  group: (r) => (r.v.groups = 1),
  front: (r) => orderFront(r.sim, tanks(r), -3450, 2150, -3450, 2250, Math.PI / 2),
  unload: (r) => orderUnload(r.sim, [ifv(r)]),
  drone: (r) => expect(launchReconDrone(r.sim, squad(r), r.training.mark()!.x, r.training.mark()!.z)).not.toBeNull(),
  mortar: (r) => {
    const foe = r.sim.unitList.find((u) => u.side === 1 && u.alive && u.visibleTo[0])!;
    expect(orderFireMission(r.sim, own(r, (u) => u.spec.cls === 'mortar'), foe.x, foe.z, false)).toBeGreaterThan(0);
  },
  attack: (r) => orderMove(r.sim, tanks(r), r.training.mark()!.x, r.training.mark()!.z, { aggressive: true }),
  shop: (r) => expect(buyPackage(r.sim, 0, missionPackages(r.sim, 0)[0]!)).toBe(true),
  board: (r) => orderEmbark(r.sim, [squad(r)], ifv(r)),
  unloadAt: (r) => orderUnload(r.sim, own(r, (u) => u.passengers.length > 0), r.training.mark()!),
  house: (r) => orderGarrison(r.sim, own(r, (u) => u.isInfantry && u.onMap), map.buildingAt(r.training.mark()!.x, r.training.mark()!.z, 1)),
  capture: () => undefined,
};

describe('training mission', () => {
  it('is outside the campaigns, and has both wordings of every lesson', () => {
    expect(missionById(TRAINING.id)).toBe(TRAINING);
    expect(campaignMissions('west')).not.toContain(TRAINING);
    for (const l of LESSONS) {
      expect(l.mouse.length > 10 && l.touch.length > 10, l.id).toBe(true);
      expect(l.touch, l.id).not.toMatch(/przyciskiem|Naciśnij|naciśnij|klawisz/i);
      expect(DO[l.id], l.id).toBeTypeOf('function');
    }
    for (const k of ['k2', 'borsuk', 'plInf', 'rak', 'kamaz', 'bmp2m']) expect(missionUnitKeys(TRAINING, 'pl')).toContain(k);
    for (const k of ['m1a2', 'm2a4', 'usInf', 'm1129']) expect(missionUnitKeys(TRAINING, 'nato')).toContain(k);
  });

  for (const west of ['pl', 'nato'] as const) {
    for (const seed of [5, 6]) {
      it(`is won by doing what it says (${west}, ${seed})`, () => {
        const r = begin(west, seed);
        const took: string[] = [];
        for (const l of LESSONS) {
          play(r, 0.2);
          expect(id(r)).toBe(l.id);
          const t0 = r.sim.time;
          DO[l.id]!(r);
          play(r, 300, () => id(r) !== l.id);
          expect(id(r), `${l.id} (${west})`).not.toBe(l.id);
          took.push(`${l.id} ${Math.round(r.sim.time - t0)}`);
        }
        play(r, 3);
        void took;
        expect(r.sim.winner).toBe(0);
        expect(r.state.result).toBe(1);
      }, 120_000);
    }
  }

  it('leaves the enemy unseen and quiet until the lessons about it', () => {
    const r = begin('pl');
    play(r, 120);
    expect(r.sim.unitList.filter((u) => u.side === 1).every((u) => u.alive && u.holdFire && !u.visibleTo[0])).toBe(true);
    expect(own(r, () => true).length).toBe(5);
  });

  it('replaces lost units and a lost drone, and skipping never gets stuck', () => {
    const r = begin('pl');
    for (const u of r.sim.unitList) if (u.side === 0) u.alive = false;
    play(r, 2);
    expect([tanks(r).length, own(r, (u) => u.spec.cls === 'ifv').length, own(r, (u) => u.isInfantry).length, own(r, (u) => u.spec.cls === 'mortar').length]).toEqual([1, 1, 1, 1]);
    while (id(r) !== 'drone') {
      r.training.skip();
      play(r, 0.2);
    }
    squad(r).reconDrones = 0;
    play(r, 2);
    expect(squad(r).reconDrones).toBe(1);
    while (r.training.card()?.skippable) {
      r.training.skip();
      play(r, 0.2);
    }
    expect(id(r)).toBe('capture');
    orderMove(r.sim, own(r, (u) => u.onMap && u.spec.cls !== 'mortar'), map.settlements.find((s) => s.name === 'Wólka')!.x + 215, 1740, { aggressive: true });
    play(r, 600, () => r.sim.winner >= 0);
    expect(r.sim.winner).toBe(0);
  }, 120_000);

  it('always leaves a target for the tanks', () => {
    const r = begin('pl');
    while (id(r) !== 'attack') {
      if (id(r) === 'mortar') for (const u of r.sim.unitList) if (u.side === 1) u.alive = false;
      play(r, 0.2);
      r.training.skip();
    }
    play(r, 2);
    expect(id(r)).toBe('attack');
    const foes = r.sim.unitList.filter((u) => u.side === 1 && u.alive);
    expect(foes.map((u) => u.key)).toEqual(['bmp2m']);
    expect(r.state.isManagedEnemyUnit(foes[0]!.id)).toBe(true);
  });

  it('does not take a bought squad for the one that should get in', () => {
    const r = begin('pl');
    while (id(r) !== 'shop') {
      if (id(r) === 'unload') DO.unload!(r);
      play(r, 2);
      r.training.skip();
    }
    play(r, 0.2);
    DO.shop!(r);
    play(r, 90);
    expect(own(r, (u) => u.isInfantry && u.carrierId >= 0).length).toBe(1);
    expect(id(r)).toBe('board');
    DO.board!(r);
    play(r, 60, () => id(r) !== 'board');
    expect(id(r)).toBe('unloadAt');
  });

  it('goes on from the same lesson after a save', () => {
    const r = begin('nato');
    for (let i = 0; i < 6; i++) {
      play(r, 0.2);
      r.training.skip();
    }
    const saved = saveGame(r.sim, r.ai, {
      seed: CAMPAIGN_LAYOUT.seed, side: 0, factions: ['nato', 'ru'], difficulty: 1, savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
      mission: { id: TRAINING.id, faction: 'nato' },
    });
    const { sim } = loadGame(JSON.parse(JSON.stringify(saved)), map);
    expect(new Training(sim, sim.mission!).card()!.lesson.id).toBe(LESSONS[6]!.id);
  });
});
