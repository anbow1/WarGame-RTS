// The program of rules round a battle: campaigns, briefings, refit, saves and training as the Godot
// version sees them; used by the tests rts-office*. Every mission is begun, saved, loaded, ended and tried again.

import { afterEach, describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import type { StorageLike } from '../src/rts/campaign/campaignSave';
import { campaignMissions } from '../src/rts/campaign/missions';
import type { CampaignId, MissionDef } from '../src/rts/campaign/types';
import { type Side, SIM_DT } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { type Begin, type Command, type HouseDown, MSG, type Panel, type Screen, STATE } from '../src/rts/most/protocol';
import { Office } from '../src/rts/most/office';

// the tests here run long without a pause: let vitest get its messages through in between
const breath = () => new Promise<void>((done) => setTimeout(done, 20));
afterEach(breath);

export const memory = (): StorageLike & { all: Map<string, string> } => {
  const all = new Map<string, string>();
  return { all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) };
};

const campaignMap = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

/** Godot's end of the pipe: keeps the newest message of each kind. */
export class Desk {
  readonly office: Office;
  private readonly last = new Map<number, Uint8Array>();
  screens: Screen[] = [];
  events: { t: string; text?: string; old?: boolean }[] = [];
  constructor(readonly disk = memory()) {
    this.office = new Office(disk, () => campaignMap);
  }
  send(c: Command): void {
    this.office.command(c);
    this.read();
  }
  run(seconds: number): void {
    for (let t = 0; t < seconds; t += SIM_DT * 4) this.office.advance(SIM_DT * 4);
    this.read();
  }
  private read(): void {
    for (const [kind, body] of this.office.take()) {
      this.last.set(kind, body);
      if (kind === MSG.SCREEN) this.screens.push(this.get<Screen>(kind));
      if (kind === MSG.EVENTS) this.events.push(...this.get<{ t: string }[]>(kind));
    }
  }
  get<T>(kind: number): T {
    return JSON.parse(new TextDecoder().decode(this.last.get(kind))) as T;
  }
  has = (kind: number) => this.last.has(kind);
  screen<S extends Screen['s']>(s: S): Extract<Screen, { s: S }> {
    const got = this.screens.at(-1);
    expect(got?.s).toBe(s);
    return got as Extract<Screen, { s: S }>;
  }
  units(): Map<number, number[]> {
    const a = new Float32Array(this.last.get(MSG.STATE)!.slice().buffer);
    return new Map(Array.from({ length: a[4]! }, (_, i) => [a[STATE.HEAD + i * STATE.UNIT]!, [...a.slice(STATE.HEAD + i * STATE.UNIT, STATE.HEAD + (i + 1) * STATE.UNIT)]]));
  }
  get sim() {
    return this.office.battle!.sim;
  }
}

const CAM = { x: 100, z: -200, dist: 700, yaw: 1, tilt: 0.1 };

/** What the player does not do here: the mission's own rules decide it at the next check. */
export function finish(d: Desk, def: MissionDef, won: boolean): void {
  const m = d.sim.mission!;
  if (won) for (const o of m.objectives) o.status = 'done';
  m.result = won ? 1 : 0;
  d.sim.winner = won ? def.playerSide : ((1 - def.playerSide) as Side);
  d.run(0.3);
}

export const wholeCampaign = (id: CampaignId) => describe(`the campaign of the ${id}`, () => {
  const west = id === 'west' ? 'pl' : 'nato';
  it('goes from the first mission to the last: briefing, battle, save, load, defeat, another try, victory, refit', async () => {
    const d = new Desk();
    d.send({ k: 'home' });
    expect(d.screen('home')[id].go).toBeNull();
    d.send({ k: 'campaign', id, act: 'new', west, difficulty: 'hard' });
    const all = campaignMissions(id);
    for (const def of all) {
      await breath();
      const { brief } = d.screen('brief');
      expect(brief.title).toBe(def.title);
      expect(brief.primary.length * brief.text.length * brief.forces.length).toBeGreaterThan(0);
      expect(brief.start).toEqual({ id: def.id, faction: west, difficulty: 'hard', campaign: true });

      d.send({ k: 'mission', ...brief.start });
      const begin = d.get<Begin>(MSG.BEGIN);
      expect(begin).toMatchObject({ side: def.playerSide, mission: brief.start, weather: 'storm', training: false });
      expect(begin.area).toEqual(d.sim.area);
      expect(begin.shop.length > 0).toBe(def.player.roles.length > 0);
      const first = d.sim.unitList.find((u) => u.side === def.playerSide && u.onMap)!;
      expect(begin.view).toMatchObject({ x: first.x, z: first.z });
      const panel = d.get<Panel>(MSG.PANEL);
      expect(panel.mission!.objectives.map((o) => o.status)).toContain('active');
      expect(panel.own.length).toBeGreaterThan(2);
      expect(panel.mission!.convoy !== null).toBe(def.convoy !== undefined);

      // a house and a bridge lie in ruins when the battle is saved
      d.run(5);
      const house = d.sim.map.buildings.findIndex((b) => b.kind !== 0);
      d.sim.buildings[house]!.wrecked = true;
      const bridge = d.sim.bridges[0];
      if (bridge) bridge.state = 'destroyed';
      d.run(0.2);
      const foe = d.sim.unitList.find((u) => u.side !== def.playerSide && u.onMap && !u.isAir);
      if (foe) foe.alive = false;
      d.send({ k: 'save', cam: CAM });
      expect(d.screen('saved').ok).toBe(true);
      const time = d.sim.time;
      const seen = d.units();

      const again = new Desk(d.disk);
      again.send({ k: 'home' });
      expect(again.screen('home').save).toContain(def.title);
      again.send({ k: 'load' });
      expect(again.sim.time).toBeCloseTo(time, 5);
      const back = again.get<Begin>(MSG.BEGIN);
      expect(back).toMatchObject({ mission: brief.start, area: begin.area, shop: begin.shop });
      for (const k of ['x', 'z', 'dist', 'yaw', 'tilt'] as const) expect(back.view[k]).toBeCloseTo(CAM[k], 5);
      expect(again.events.filter((e) => e.t === 'houseDown' && e.old).map((e) => (e as unknown as HouseDown).index)).toContain(house);
      if (bridge) expect(again.events.filter((e) => e.t === 'bridgeDestroyed' && e.old)).toHaveLength(1);
      // everybody seen before is where it was, and the wreck of an enemy lies in the field
      const now = again.units();
      if (foe) expect(now.has(foe.id)).toBe(true);
      for (const [uid, u] of seen) expect(Math.hypot(now.get(uid)![1]! - u[1]!, now.get(uid)![3]! - u[3]!)).toBeLessThan(1);
      const mine = (p: Panel) => p.own.map((u) => u.id).sort();
      expect(mine(again.get<Panel>(MSG.PANEL))).toEqual(mine(d.get<Panel>(MSG.PANEL)));
      again.run(2);

      // lost: the campaign stays where it was
      const points = d.sim.mission!.campaign && JSON.stringify(d.office['campaign'](id)!.survivors);
      finish(again, def, false);
      const lost = again.screen('end');
      expect(lost.end).toMatchObject({ won: false, title: 'Misja nieudana', next: 'retry' });
      const retry = new Desk(d.disk);
      retry.send({ k: 'mission', retry: true, ...lost.mission! });
      expect(JSON.stringify(retry.office['campaign'](id)!.survivors)).toBe(points);
      expect(retry.sim.time).toBeLessThan(1);

      finish(retry, def, true);
      const won = retry.screen('end');
      expect(won.end.won).toBe(true);
      expect(won.end.points.at(-1)).toMatch(/^Razem zdobyto|^Zapasy|^Wróg|paliw|amunic/);
      expect(won.end.carry!.lines.length).toBeGreaterThan(0);
      expect(retry.office['campaign'](id)!.missionIndex).toBe(def.index + 1);
      d.screens = [];
      d.send({ k: 'campaign', id, act: 'go' });
      if (def === all.at(-1)) {
        expect(won.end.next).toBe('');
        expect(d.screen('home')[id].go).toMatchObject({ off: true });
        break;
      }
      expect(won.end.next).toBe('refit');
      // everything on offer can be bought while the points last
      let { refit } = d.screen('refit');
      expect(refit.units.length).toBeGreaterThan(0);
      const offer = refit.shop.find((s) => !s.off);
      if (offer) {
        d.send({ k: 'refit', id, act: 'buy', what: offer.role });
        const more = d.screen('refit').refit;
        expect(more.units.length).toBeGreaterThan(refit.units.length);
        expect(more.points).not.toBe(refit.points);
        refit = more;
      }
      const wish = refit.units.flatMap((u) => u.acts.map((a) => ({ ...a, id: u.id }))).find((a) => !a.off);
      if (wish) {
        d.send({ k: 'refit', id, act: wish.act, what: wish.id });
        expect(d.screen('refit').refit.points).not.toBe(refit.points);
      }
      // on to the briefing, back to the refit, on again: nothing is lost
      const left = d.office['campaign'](id)!.survivors.length;
      d.send({ k: 'campaign', id, act: 'brief' });
      expect(d.screen('brief').back).toBe('refit');
      d.send({ k: 'campaign', id, act: 'refit' });
      expect(d.screen('refit').refit.units).toHaveLength(left);
      d.send({ k: 'campaign', id, act: 'brief' });
    }
  }, 600000);
});
