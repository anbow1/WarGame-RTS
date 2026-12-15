import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { SIM_HZ } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

describe('wheeled vehicle stuck against house', () => {
  it('clears the house along the campaign road and keeps driving east', () => {
    const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const sim = new Sim(map, CAMPAIGN_LAYOUT.seed, ['pl', 'ru']);
    const u = sim.spawn('rosomak', 0, -2930, 303, Math.PI / 2);
    orderMove(sim, [u], -1666, 515, { fast: true, aggressive: true });

    for (let i = 0; i < 90 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }

    expect(u.x).toBeGreaterThan(-2600);
  }, 20000);
});
