import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { HouseHits } from '../src/rts/map/houseHits';
import { MSG, type StartCommand, type ToldEvent } from '../src/rts/most/protocol';
import { RemoteBattle } from '../src/rts/most/battle';
import { damageBuilding } from '../src/rts/sim/garrison';
import { SIM_DT } from '../src/rts/config';

const map = new GameMap(42);
const START: StartCommand = { k: 'start', player: 'pl', enemy: 'ru', seed: 42, difficulty: 1, bases: false };

describe('where houses are struck', () => {
  const b = map.buildings[5]!;
  const states = () => map.buildings.map((_, i) => ({ hp: i === 5 ? 4 : 10, maxHp: 10, wrecked: false }));

  it('tells once of a loss, with the blasts that reached the house', () => {
    const h = new HouseHits();
    const s = states();
    const events = [
      { t: 'impact', x: b.x, y: 4, z: b.z + 1, size: 1.2, water: false },
      { t: 'impact', x: b.x + 400, y: 4, z: b.z, size: 3, water: false },
      { t: 'bomb', x: b.x + 1, y: 2, z: b.z },
    ];
    expect(h.take(map.buildings, s, events)).toEqual([{ index: 5, hp: 0.4, hits: [[b.x, 4, b.z + 1, 1.2], [b.x + 1, 2, b.z, 8]] }]);
    expect(h.take(map.buildings, s, events)).toEqual([]);
  });

  it('leaves out the burst of the house itself coming down', () => {
    const s = states();
    s[5] = { hp: 0, maxHp: 10, wrecked: true };
    const [hurt] = new HouseHits().take(map.buildings, s, [{ t: 'impact', x: b.x, y: 2, z: b.z, size: 3, water: false }]);
    expect(hurt).toEqual({ index: 5, hp: 0, hits: [] });
  });

  it('reaches Godot: first the wounds, then the fall with the last blow', () => {
    const r = new RemoteBattle(START, map);
    r.take();
    const told: ToldEvent[] = [];
    const strike = (dmg: number) => {
      r.sim.emit({ t: 'impact', x: b.x, y: 5, z: b.z + 0.5, size: 1, water: false });
      damageBuilding(r.sim, 5, dmg, 1);
      for (let i = 0; i < 4; i++) {
        r.advance(SIM_DT);
        for (const [k, body] of r.take()) if (k === MSG.EVENTS) told.push(...(JSON.parse(new TextDecoder().decode(body)) as ToldEvent[]).filter((e) => e.t === 'houseHurt' || e.t === 'houseDown'));
      }
    };
    strike(1);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ t: 'houseHurt', index: 5 });
    expect((told[0] as { hits: unknown[] }).hits).toHaveLength(1);
    strike(1000);
    expect(told).toHaveLength(2);
    expect(told[1]).toMatchObject({ t: 'houseDown', index: 5, hit: [Math.round(b.x * 100) / 100, 5, Math.round((b.z + 0.5) * 100) / 100, 1] });
  });
});
