// Bitwy próbne komputer kontra komputer, do mierzenia równowagi.
// Uruchomienie: bun tools/balans/bitwy.ts 2025,pl,meeting,1 42,nato,attack,0 7,pl+nato,meeting,1 ...
//   ziarno mapy, strona zachodnia (pl | nato | pl+nato | nato+pl), rodzaj, bazy (1 | 0), a na końcu może być ziarno losowania
//   strona zachodnia z plusem (pl+nato, nato+pl): obie armie zachodnie razem, pierwsza jest główną
//   strona zachodnia z ukośnikiem (ru/pl) to próba lustrzana: pierwsza armia stoi na zachodzie mapy, druga na wschodzie
//   rodzaj: meeting (spotkanie), attack (Zachód naciera), defend (Zachód się broni)
// Jedna bitwa trwa około 0,5-1,5 minuty. Najwyżej dwie naraz, np.: ... | xargs -P 2 -n 1 bun tools/balans/bitwy.ts
import { GameMap } from '../../src/rts/map/gameMap';
import { type Faction, type Side } from '../../src/rts/config';
import { AiCommander } from '../../src/rts/sim/ai';
import { allyOf, resolveAlly, startForceOf } from '../../src/rts/sim/armies';
import { baseOf, setupBases } from '../../src/rts/sim/base';
import { setupSiege } from '../../src/rts/sim/siege';
import { Sim } from '../../src/rts/sim/sim';

const PREP_S = 180;
const LIMIT_S = 5400;

for (const job of process.argv.slice(2)) {
  const [seed = '42', west = 'pl', kind = 'meeting', bases = '1', roll] = job.split(',');
  const pair = west.includes('/') ? west.split('/') : west.includes('+') ? [west.split('+')[0]!, 'ru'] : [west, 'ru'];
  const allyArg = west.includes('+') ? (west.split('+')[1] as Faction) : undefined;
  const armies = pair as [Faction, Faction];
  const sim = new Sim(new GameMap(+seed), roll ? +roll : +seed * 31 + 7, armies);
  sim.ally = resolveAlly(armies[0], allyArg);
  if (kind !== 'meeting') setupSiege(sim, kind === 'attack' ? 0 : 1, PREP_S);
  // the same start as in the game (skirmish in launch.ts)
  else for (const side of [0, 1] as Side[]) startForceOf(sim, side).forEach((pkg, i) => sim.spawnPackage(pkg, side, i, Math.floor(i / 2) * 100));
  if (bases === '1') setupBases(sim);
  const ai = [new AiCommander(0, 1), new AiCommander(1, 1)];
  const sent = new Set<number>();
  const lost: [number, number] = [0, 0];
  const raids: [number, number] = [0, 0];
  const razed: [number, number] = [0, 0];
  const away: unknown[] = [null, null];
  while (sim.winner < 0 && sim.time < LIMIT_S) {
    for (const a of ai) a.update(sim);
    sim.step();
    for (const e of sim.events) {
      if (e.t !== 'death') continue;
      const u = sim.units.get(e.unitId);
      if (u?.haul) lost[u.side]++;
    }
    sim.events.length = 0;
    if (sim.tick % 30 !== 0) continue;
    for (const u of sim.unitList) if (u.haul) sent.add(u.id);
    for (const s of [0, 1] as const) {
      const raid = ai[s]!.raids.raid;
      if (raid && raid !== away[s]) raids[s]++;
      if (raid) razed[s] = Math.max(razed[s], raid.razed);
      away[s] = raid;
    }
  }
  const alive = (s: number) => sim.unitList.filter((u) => u.side === s && u.alive && !u.haul).length;
  const ally = allyOf(sim, 0);
  const westLabel = ally ? `${armies[0]}+${ally}` : armies[0];
  const who = sim.winner < 0 ? 'nikt' : sim.winner === 0 ? westLabel : armies[1];
  console.log(`${job} -> wygrywa ${who} po ${Math.floor(sim.time / 60)} min | jednostki ${alive(0)}:${alive(1)} | budynki ${baseOf(sim, 0).length}:${baseOf(sim, 1).length} | wypady ${raids.join(':')}, najwięcej zniszczonych ${razed.join(':')} | ciężarówki z dowozem ${sent.size}, stracone ${lost.join(':')}`);
}
