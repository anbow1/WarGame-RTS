import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { parseRadioMode, RADIO_CLIP_NAMES } from '../src/rts/render/radioSound';
import { Sim } from '../src/rts/sim/sim';
import { acknowledge, compass, describeUnits, distanceText, messageKind, plural, RadioNet, type RadioReport } from '../src/rts/ui/radio';

const map = new GameMap(2025);

/** Runs the radio for `seconds` of quiet real time and collects what it says. */
function listen(net: RadioNet, sim: Sim, from: number, seconds: number): RadioReport[] {
  const out: RadioReport[] = [];
  for (let t = 0; t < seconds; t += 0.25) {
    sim.time += 0.25;
    const r = net.update(sim, from + t);
    if (r) out.push(r);
    sim.events.length = 0;
  }
  return out;
}

describe('radio wording', () => {
  it('declines Polish numbers', () => {
    const f = (n: number) => plural(n, 'czołg', 'czołgi', 'czołgów');
    expect([1, 2, 4, 5, 12, 14, 21, 22, 25].map(f)).toEqual(['czołg', 'czołgi', 'czołgi', 'czołgów', 'czołgów', 'czołgów', 'czołgów', 'czołgi', 'czołgów']);
  });

  it('counts units by kind', () => {
    expect(describeUnits(['ifv', 'tank', 'tank', 'infantry'])).toBe('2 czołgi, BWP, drużyna piechoty');
    expect(describeUnits(['ifv', 'tank', 'aa', 'infantry', 'infantry'])).toBe('czołg, BWP, wóz przeciwlotniczy i inne');
  });

  it('gives directions as on the map: up is north, right is east', () => {
    expect(compass(0, -100)).toBe('północ');
    expect(compass(100, 0)).toBe('wschód');
    expect(compass(-100, 100)).toBe('południowy zachód');
    expect(compass(0, 100)).toBe('południe');
    expect(distanceText(320)).toBe('300 m');
    expect(distanceText(1840)).toBe('1,8 km');
    expect(distanceText(2010)).toBe('2 km');
  });

  it('knows which battle messages come over the radio', () => {
    expect(messageKind('Stracono: K2')).toBe('loss');
    expect(messageKind('Zdobyto: Piaski')).toBe('taken');
    expect(messageKind('Zamówiono: Pluton')).toBeNull();
  });
});

describe('radio reports', () => {
  it('reports a new contact once, with what, where and how far', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    const own = sim.spawn('k2', 0, -4000, 3000, 0);
    const net = new RadioNet(0);
    expect(listen(net, sim, 0, 3)).toEqual([]);
    const foes = [0, 1].map((k) => sim.spawn('t72b3m', 1, own.x + 1500 + k * 40, own.z, 0));
    for (const f of foes) f.visibleTo = [true, true];
    const said = listen(net, sim, 10, 12);
    expect(said.map((r) => r.kind)).toEqual(['contact']);
    expect(said[0]!.text).toMatch(/kontakt! 2 czołgi/);
    expect(said[0]!.x).toBeCloseTo(own.x + 1520, 0);
    // still in sight: nothing new
    expect(listen(net, sim, 40, 10)).toEqual([]);
  });

  it('says nothing about an enemy the player does not see', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    sim.spawn('k2', 0, -4000, 3000, 0);
    const net = new RadioNet(0);
    listen(net, sim, 0, 1);
    const foe = sim.spawn('t72b3m', 1, -3000, 3000, 0);
    foe.visibleTo = [false, true];
    expect(listen(net, sim, 10, 6)).toEqual([]);
    sim.emit({ t: 'death', unitId: foe.id, catastrophic: true, x: foe.x, z: foe.z });
    expect(listen(net, sim, 20, 6)).toEqual([]);
  });

  it('reports trouble of own units, spaced out', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    const a = sim.spawn('k2', 0, -4000, 3000, 0);
    const b = sim.spawn('borsuk', 0, -4100, 3000, 0);
    const net = new RadioNet(0);
    listen(net, sim, 0, 1);
    a.immobilized = true;
    for (const w of b.weapons) w.ammo = 0;
    const said: { t: number; r: RadioReport }[] = [];
    for (let t = 0; t < 12; t += 0.25) {
      sim.time += 0.25;
      const r = net.update(sim, 10 + t);
      if (r) said.push({ t, r });
    }
    expect(said.map((s) => s.r.kind).sort()).toEqual(['ammo', 'immobile']);
    expect(Math.abs(said[1]!.t - said[0]!.t)).toBeGreaterThanOrEqual(3.5);
  });

  it('does not touch the battle', () => {
    const run = (radio: boolean) => {
      const sim = new Sim(map, 9, ['pl', 'ru']);
      sim.spawn('k2', 0, -300, 0, Math.PI / 2);
      sim.spawn('t72b3m', 1, 900, 0, -Math.PI / 2);
      const net = new RadioNet(0);
      for (let i = 0; i < 900; i++) {
        sim.step();
        if (radio) net.update(sim, i / 30);
        sim.events.length = 0;
      }
      return [...sim.units.values()].map((u) => [u.x, u.z, u.hp, u.alive]);
    };
    expect(run(true)).toEqual(run(false));
  });
});

describe('radio sound', () => {
  it('has the recorded voices and a sane default', () => {
    for (const n of RADIO_CLIP_NAMES) expect(existsSync(`public/sounds/${n}.mp3`), n).toBe(true);
    expect(parseRadioMode(null)).toBe('noise');
    expect(parseRadioMode('voice')).toBe('voice');
  });

  it('answers orders', () => {
    expect(acknowledge('move', 'tank')?.kind).toBe('ackMove');
    expect(acknowledge('attack', 'artillery')?.kind).toBe('ackFire');
    expect(acknowledge('rally', 'tank')).toBeNull();
  });

  it('tags radio reports with the speaking unit army in a coalition and omits it for sim messages or Rozpoznanie', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    sim.ally = 'nato';
    const us = sim.spawn('usInf', 0, -4000, 3000, 0);
    const pl = sim.spawn('plInf', 0, -4000, 3400, 0);
    const net = new RadioNet(0);
    listen(net, sim, 0, 1);

    // US squad reports a nearby contact
    const foe = sim.spawn('t72b3m', 1, us.x + 200, us.z, 0);
    foe.visibleTo = [true, true];
    const contact = listen(net, sim, 10, 6);
    expect(contact[0]?.kind).toBe('contact');
    expect(contact[0]?.army).toBe('nato');

    // Polish squad reports its own casualties/ammo
    for (const w of pl.weapons) w.ammo = 0;
    const ammo = listen(net, sim, 20, 6);
    expect(ammo[0]?.kind).toBe('ammo');
    expect(ammo[0]?.army).toBe('pl');

    // Sim message has no speaking unit
    sim.emit({ t: 'message', side: 0, text: 'Stracono: K2' });
    const msg = listen(net, sim, 30, 5);
    expect(msg[0]?.kind).toBe('loss');
    expect(msg[0]?.army).toBeUndefined();

    // Far contact (> 3500 m) is reported by Rozpoznanie with no army
    const farFoe = sim.spawn('t72b3m', 1, us.x + 5000, us.z, 0);
    farFoe.visibleTo = [true, true];
    const far = listen(net, sim, 40, 6);
    expect(far[0]?.text.startsWith('Rozpoznanie:')).toBe(true);
    expect(far[0]?.army).toBeUndefined();
  });
});
