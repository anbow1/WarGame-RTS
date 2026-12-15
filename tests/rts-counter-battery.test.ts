import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import { type Faction, PACKAGES, type Side } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { buyPackage } from '../src/rts/sim/battle';
import { orderFireMission } from '../src/rts/sim/orders';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

function openSpot(): [number, number] {
  for (let x = -1500; x <= 1500; x += 100) {
    for (let z = -2000; z <= 2000; z += 100) {
      if (
        map.coverAt(x, z) === COVER.OPEN &&
        map.coverAt(x - 250, z) === COVER.OPEN &&
        map.coverAt(x + 250, z) === COVER.OPEN &&
        map.lineOfSight(x - 250, map.heightAt(x - 250, z) + 2, z, x + 250, map.heightAt(x + 250, z) + 1.5, z) &&
        map.lineOfSight(x - 500, map.heightAt(x - 500, z) + 2, z + 300, x, map.heightAt(x, z + 300) + 2, z + 300) &&
        map.lineOfSight(x - 200, map.heightAt(x - 200, z) + 2, z, x + 200, map.heightAt(x + 200, z) + 2, z)
      ) {
        return [x, z];
      }
    }
  }
  throw new Error('no open ground');
}

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander, messages: { side: number; text: string }[] = []): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
    for (const e of sim.events) if (e.t === 'message') messages.push({ side: e.side, text: e.text });
    sim.events.length = 0;
  }
}

describe('hold fire and counter-battery', () => {
  it('player indirect-fire units spawn with holdFire = true, while tanks, infantry, AA and AI artillery do not', () => {
    const sim = new Sim(map, 1, ['pl', 'ru']);
    sim.playerSide = 0;

    const rak = sim.spawn('rak', 0, -2500, 0, Math.PI / 2);
    const krab = sim.spawn('krab', 0, -2600, 0, Math.PI / 2);
    const homar = sim.spawn('homar', 0, -2700, 0, Math.PI / 2);
    const tank = sim.spawn('k2', 0, -2400, 0, Math.PI / 2);
    const inf = sim.spawn('plInf', 0, -2300, 0, Math.PI / 2);
    const aa = sim.spawn('poprad', 0, -2450, 0, Math.PI / 2);
    const aaTeam = sim.spawn('plAaInf', 0, -2450, 40, Math.PI / 2);
    const supply = sim.spawn('jelczS', 0, -2550, 40, Math.PI / 2);

    expect(rak.holdFire).toBe(true);
    expect(krab.holdFire).toBe(true);
    expect(homar.holdFire).toBe(true);
    expect(tank.holdFire).toBe(false);
    expect(inf.holdFire).toBe(false);
    expect(aa.holdFire).toBe(false);
    expect(aaTeam.holdFire).toBe(false);
    expect(supply.holdFire).toBe(false);

    // AI-side indirect units keep fire at will
    const aiMortar = sim.spawn('chosta', 1, 2500, 0, -Math.PI / 2);
    const aiArty = sim.spawn('msta', 1, 2600, 0, -Math.PI / 2);
    expect(aiMortar.holdFire).toBe(false);
    expect(aiArty.holdFire).toBe(false);

    // Purchased reinforcements also inherit holdFire = true for player indirect units
    sim.sides[0].points = 2000;
    const mortarPkg = PACKAGES.find((p) => p.id === 'p-mortar')!;
    expect(buyPackage(sim, 0, mortarPkg, 0)).toBe(true);
    stepSeconds(sim, 15);
    const boughtRaks = sim.unitList.filter((u) => u.side === 0 && u.key === 'rak' && u !== rak);
    expect(boughtRaks.length).toBe(2);
    expect(boughtRaks.every((u) => u.holdFire)).toBe(true);

    // Campaign starting units also follow playerSide holdFire rules
    const cMap = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const m1 = MISSIONS[0]!;
    const cSim = new Sim(cMap, 2, ['pl', 'ru'], m1);
    setupMission(cSim, m1, 'pl');
    const cRak = cSim.unitList.find((u) => u.side === 0 && u.key === 'rak')!;
    const cTank = cSim.unitList.find((u) => u.side === 0 && u.spec.cls === 'tank')!;
    const cChosta = cSim.unitList.find((u) => u.side === 1 && u.key === 'chosta')!;
    expect(cRak.holdFire).toBe(true);
    expect(cTank.holdFire).toBe(false);
    expect(cChosta.holdFire).toBe(false);
  });

  it('a held-fire mortar does not auto-fire on spotted targets, but executes an ordered fire mission', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 2, ['pl', 'ru']);
    sim.playerSide = 0;

    const rak = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    const spotter = sim.spawn('k2', 0, x - 250, z, Math.PI / 2);
    spotter.holdFire = true;
    const enemy = sim.spawn('ruInf', 1, x + 250, z, 0);
    enemy.holdFire = true;

    expect(rak.holdFire).toBe(true);
    const startAmmo = rak.weapons[0]!.ammo;
    stepSeconds(sim, 15);
    expect(enemy.visibleTo[0]).toBe(true);
    expect(rak.weapons[0]!.ammo).toBe(startAmmo);

    // Ordered fire mission fires even while holdFire is true
    expect(orderFireMission(sim, [rak], enemy.x, enemy.z, false, 1)).toBe(1);
    stepSeconds(sim, 10);
    expect(rak.weapons[0]!.ammo).toBe(startAmmo - 4);
    expect(rak.holdFire).toBe(true);
  });

  it('indirect shots reveal mortars for 25 s and howitzers for 40 s, refresh on new shots, emit a throttled radar warning, and expire', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 3, ['pl', 'ru']);
    sim.playerSide = 0;

    const rak = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    const krab = sim.spawn('krab', 0, x - 3500, z + 200, Math.PI / 2);
    const enemyObs = sim.spawn('t90m', 1, x + 2500, z, -Math.PI / 2);
    enemyObs.holdFire = true;

    const msgs: { side: number; text: string }[] = [];
    stepSeconds(sim, 1, undefined, msgs);
    expect(rak.visibleTo[1]).toBe(false);

    // Mortar 1-round salvo (4 shots over ~6 s after initial 0..2 s cooldown) -> last shot refreshes 25 s reveal
    orderFireMission(sim, [rak], x, z, false, 1);
    stepSeconds(sim, 2.5, undefined, msgs);
    expect(rak.visibleTo[1]).toBe(true);
    expect(msgs.filter((m) => m.side === 0 && m.text === 'Nasza artyleria namierzona przez radar wroga')).toHaveLength(1);

    // Finish the 4-round burst (~6 s), reveal refreshes on each shot and stays active for 25 s after last shot
    stepSeconds(sim, 8, undefined, msgs);
    expect(rak.visibleTo[1]).toBe(true);
    // Message is throttled to once per 30 s
    expect(msgs.filter((m) => m.side === 0 && m.text === 'Nasza artyleria namierzona przez radar wroga')).toHaveLength(1);

    // 10 s after burst: still revealed
    stepSeconds(sim, 10, undefined, msgs);
    expect(rak.visibleTo[1]).toBe(true);

    // Past 25 s after last shot: reveal expires
    stepSeconds(sim, 17, undefined, msgs);
    expect(rak.visibleTo[1]).toBe(false);

    // After 30 s throttle, howitzer firing emits warning again and reveals for 40 s
    orderFireMission(sim, [krab], x, z, false, 1);
    stepSeconds(sim, 9, undefined, msgs);
    expect(krab.visibleTo[1]).toBe(true);
    expect(msgs.filter((m) => m.side === 0 && m.text === 'Nasza artyleria namierzona przez radar wroga')).toHaveLength(2);
    stepSeconds(sim, 28, undefined, msgs);
    expect(krab.visibleTo[1]).toBe(true);
    stepSeconds(sim, 15, undefined, msgs);
    expect(krab.visibleTo[1]).toBe(false);
  });

  it('enemy artillery targets a revealed battery after the 8-15 s reaction delay and prioritises it over infantry', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 4, ['pl', 'ru']);
    sim.playerSide = 0;

    const rak = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    // Closer infantry squad spotted by enemy, to test that revealed artillery wins priority
    const decoys = sim.spawn('plInf', 0, x - 250, z, Math.PI / 2);
    decoys.holdFire = true;
    const spotter = sim.spawn('t90m', 1, x + 250, z, -Math.PI / 2);
    spotter.holdFire = true;
    const enemyMortar = sim.spawn('chosta', 1, x + 2200, z, -Math.PI / 2);
    const startChostaAmmo = enemyMortar.weapons[0]!.ammo;

    // Make sure enemy mortar stays quiet until rak fires
    enemyMortar.holdFire = true;
    stepSeconds(sim, 1);
    expect(decoys.visibleTo[1]).toBe(true);
    enemyMortar.holdFire = false;

    // Fire rak once; during the first 7 s of reveal, counter-battery reaction delay holds enemy fire back from rak
    orderFireMission(sim, [rak], x + 200, z, false, 1);
    stepSeconds(sim, 2.5);
    expect(rak.visibleTo[1]).toBe(true);
    expect(rak.counterBatteryReadyAt[1]).toBeGreaterThanOrEqual(sim.time + 5.5);
    expect(rak.counterBatteryReadyAt[1]).toBeLessThanOrEqual(sim.time + 15.5);

    // Step past 16 s so the 8-15 s reaction delay is guaranteed to have elapsed
    stepSeconds(sim, 16);
    expect(enemyMortar.weapons[0]!.ammo).toBeLessThan(startChostaAmmo);
    expect(enemyMortar.weapons[0]!.targetId).toBe(rak.id);
  });

  it('enemy drones prefer revealed artillery on launch', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 5, ['pl', 'ru']);
    sim.playerSide = 0;
    const ai = new AiCommander(1, 1, { posture: 'defend', buy: false, defendSites: [] });

    const rak = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    const closerIfv = sim.spawn('borsuk', 0, x - 200, z, Math.PI / 2);
    closerIfv.holdFire = true;
    const spotter = sim.spawn('t90m', 1, x + 200, z, -Math.PI / 2);
    spotter.holdFire = true;
    const enemyInf = sim.spawn('ruInf', 1, x + 500, z, -Math.PI / 2);
    enemyInf.holdFire = true;
    enemyInf.reconDrones = 0; // isolate FPV launch check first

    stepSeconds(sim, 1, ai);
    expect(closerIfv.visibleTo[1]).toBe(true);

    // Fire rak so it is revealed to side 1
    orderFireMission(sim, [rak], x + 200, z, false, 1);
    stepSeconds(sim, 16, ai);

    const fpv = sim.drones.find((d) => d.side === 1 && d.kind === 'fpv');
    expect(fpv).toBeDefined();
    expect(fpv!.targetId).toBe(rak.id);

    // Also verify recon drone prefers revealed artillery over unheld objectives
    const sim2 = new Sim(map, 6, ['pl', 'ru']);
    sim2.playerSide = 0;
    const ai2 = new AiCommander(1, 1, { posture: 'defend', buy: false, defendSites: [] });
    const krab = sim2.spawn('krab', 0, x - 1800, z, Math.PI / 2);
    const enemyInf2 = sim2.spawn('ruInf', 1, x + 400, z, -Math.PI / 2);
    enemyInf2.holdFire = true;
    enemyInf2.fpvDrones = 0;
    orderFireMission(sim2, [krab], x + 300, z, false, 1);
    stepSeconds(sim2, 16, ai2);

    const recon = sim2.drones.find((d) => d.side === 1 && d.kind === 'recon');
    expect(recon).toBeDefined();
    expect(Math.hypot(recon!.tx - krab.x, recon!.tz - krab.z)).toBeLessThan(20);
  });

  it('save and load preserve reveal timers, reaction delay, holdFire, and keep old saves loadable', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 7, ['pl', 'ru']);
    sim.playerSide = 0;
    const rak = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    const enemy = sim.spawn('t90m', 1, x + 2000, z, -Math.PI / 2);
    enemy.holdFire = true;

    orderFireMission(sim, [rak], x, z, false, 1);
    stepSeconds(sim, 2.5);
    expect(rak.visibleTo[1]).toBe(true);

    const ai = new AiCommander(1, 1);
    const meta: SaveMeta = {
      seed: 2025,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 1,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, new GameMap(2025));
    const lRak = loaded.sim.units.get(rak.id)!;
    expect(lRak.holdFire).toBe(true);
    expect(lRak.revealedUntil[1]).toBeCloseTo(rak.revealedUntil[1], 4);
    expect(lRak.counterBatteryReadyAt[1]).toBeCloseTo(rak.counterBatteryReadyAt[1], 4);
    expect(lRak.visibleTo[1]).toBe(true);
    expect(loaded.sim.radarWarnAt[0]).toBeCloseTo(sim.radarWarnAt[0], 4);

    // Expires at the same time after load
    stepSeconds(loaded.sim, 35);
    expect(lRak.visibleTo[1]).toBe(false);

    // Old save without revealedUntil, counterBatteryReadyAt, or radarWarnAt still loads cleanly
    const legacy = JSON.parse(JSON.stringify(raw));
    delete legacy.sim.radarWarnAt;
    for (const u of legacy.sim.units) {
      delete u.revealedUntil;
      delete u.counterBatteryReadyAt;
    }
    const loadedLegacy = loadGame(legacy, new GameMap(2025));
    const legRak = loadedLegacy.sim.units.get(rak.id)!;
    expect(legRak.revealedUntil).toEqual([-100, -100]);
    expect(legRak.counterBatteryReadyAt).toEqual([-100, -100]);
  }, 30000);

  it('shoot and scoot: a fire mission with scoot drives the mortar about 220 m off once every round is away; without scoot it stays', () => {
    const [x, z] = openSpot();
    const sim = new Sim(map, 5, ['pl', 'ru']);
    sim.playerSide = 0;
    const scooter = sim.spawn('rak', 0, x - 2000, z, Math.PI / 2);
    const stayer = sim.spawn('rak', 0, x - 2000, z + 400, Math.PI / 2);
    const start = { x: scooter.x, z: scooter.z };
    const startStay = { x: stayer.x, z: stayer.z };
    const ammo = scooter.weapons[0]!.ammo;

    expect(orderFireMission(sim, [scooter], x, z, false, 1, { scoot: true })).toBe(1);
    expect(orderFireMission(sim, [stayer], x, z + 400, false, 1)).toBe(1);
    stepSeconds(sim, 10);
    // every round of the salvo was fired before moving off
    expect(scooter.weapons[0]!.ammo).toBe(ammo - scooter.weapons[0]!.spec.burst);
    expect(scooter.orders[0]?.kind).toBe('move');
    stepSeconds(sim, 60);
    const moved = Math.hypot(scooter.x - start.x, scooter.z - start.z);
    expect(moved).toBeGreaterThan(150);
    // sideways: the range to the target hardly changes
    expect(Math.abs(Math.hypot(x - scooter.x, z - scooter.z) - Math.hypot(x - start.x, z - start.z))).toBeLessThan(60);
    expect(scooter.orders.length).toBe(0);
    expect(Math.hypot(stayer.x - startStay.x, stayer.z - startStay.z)).toBeLessThan(5);
  });
});
