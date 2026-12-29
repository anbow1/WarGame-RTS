import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/rts/campaign/training';
import { TRAINING } from '../src/rts/campaign/trainingMission';
import { SAVE_KEY } from '../src/rts/sim/save';
import { type Begin, type LessonCard, MSG, type Panel, type StartCommand } from '../src/rts/most/protocol';
import { Office } from '../src/rts/most/office';
import { Desk, finish, memory } from './officeDesk';

const START: StartCommand = { k: 'start', player: 'pl', enemy: 'ru', seed: 7, difficulty: 1.35, bases: true, weather: 'night' };
const CAM = { x: 0, z: 0, dist: 300, yaw: 0, tilt: 0 };

describe('headquarters', () => {
  it('teaches: a lesson is over when it is done or skipped, also in a pause, and the training is remembered', () => {
    const d = new Desk();
    d.send({ k: 'brief', id: TRAINING.id, west: 'pl', difficulty: 'hard' });
    const { brief, back } = d.screen('brief');
    expect(back).toBe('home');
    expect(brief).toMatchObject({ go: 'Zacznij', start: { difficulty: 'normal', campaign: false } });
    d.send({ k: 'mission', ...brief.start });
    expect(d.get<Begin>(MSG.BEGIN).training).toBe(true);
    d.send({ k: 'pause', on: true });
    d.run(0.5);
    expect(d.has(MSG.LESSON)).toBe(false); // nothing is known of the camera yet
    const look = (x: number, dist: number, yaw: number) => {
      d.send({ k: 'look', cam: { x, z: 0, dist, yaw, tilt: 0 }, groups: 0 });
      d.run(0.2);
    };
    look(0, 300, 0);
    const card = () => d.get<LessonCard | null>(MSG.LESSON)!;
    expect(card()).toMatchObject({ step: 1, total: LESSONS.length, title: 'Przesuń mapę', praise: false, skippable: true });
    look(200, 300, 0);
    expect(card().praise).toBe(true);
    d.run(2);
    expect(card()).toMatchObject({ step: 2, title: 'Przybliż i oddal', praise: false });
    d.send({ k: 'skip' });
    look(200, 300, 0);
    d.send({ k: 'skip' });
    look(200, 300, 0);
    // the tank to be chosen is marked
    const tank = d.sim.unitList.find((u) => u.side === 0 && u.spec.cls === 'tank')!;
    expect(card().title).toBe('Zaznacz czołg');
    expect(card().mark!.x).toBeCloseTo(tank.x, 0);
    d.send({ k: 'select', ids: [tank.id] });
    d.run(2);
    expect(card().title).toBe('Wyślij czołg');
    d.send({ k: 'pause', on: false });
    finish(d, TRAINING, true);
    expect(d.screen('end').end).toMatchObject({ title: 'Szkolenie ukończone', carry: null });
    d.send({ k: 'home' });
    expect(d.screen('home').trained).toBe(true);
  }, 60000);

  it('keeps a skirmish with its weather, its bases and its opponent', () => {
    const d = new Desk();
    d.send({ k: 'load' }); // nothing saved yet
    expect(d.screen('home')).toMatchObject({ save: '', trained: false });
    d.send(START);
    const begin = d.get<Begin>(MSG.BEGIN);
    expect(begin).toMatchObject({ weather: 'night', mission: null, area: null, factions: ['pl', 'ru'] });
    expect(begin.news).toHaveLength(2);
    d.run(3);
    d.send({ k: 'save', cam: CAM });
    expect(d.screen('saved').text).toMatch(/^Polska, 0 min bitwy/);
    const e = new Desk(d.disk);
    e.send({ k: 'load' });
    expect(e.get<Begin>(MSG.BEGIN)).toMatchObject({ weather: 'night', view: CAM });
    expect(e.office.battle!.fight.difficulty).toBe(1.35);
    expect(e.get<Panel>(MSG.PANEL).base).toEqual(d.get<Panel>(MSG.PANEL).base);
    e.sim.winner = 1;
    e.run(0.2);
    expect(e.screen('end')).toMatchObject({ end: { title: 'Porażka', next: '' }, mission: null });
  }, 60000);

  it('says what is wrong with a save from another version, and that nothing can be saved without a folder', () => {
    const disk = memory();
    disk.setItem(SAVE_KEY, JSON.stringify({ version: 5, meta: { seed: 7, side: 0, camera: CAM }, sim: {} }));
    const d = new Desk(disk);
    d.send({ k: 'load' });
    expect(d.screen('saved')).toMatchObject({ ok: false });
    const o = new Office(null);
    o.command({ k: 'home' });
    expect(new TextDecoder().decode(o.take()[0]![1])).toContain('"save":""');
  }, 60000);

  it('drives the convoy', () => {
    const d = new Desk();
    d.send({ k: 'mission', id: 'm3-konwoj', faction: 'pl', difficulty: 'normal' });
    const c = () => d.get<Panel>(MSG.PANEL).mission!.convoy!;
    d.send({ k: 'pause', on: true });
    d.send({ k: 'convoy', act: 'stop' });
    expect(c()).toMatchObject({ stopped: true, text: 'Zatrzymany' });
    d.send({ k: 'convoy', act: 'slow' });
    expect(c()).toMatchObject({ stopped: false, slow: true, text: 'Wolno' });
    d.send({ k: 'convoy', act: 'detour' });
    expect(c()).toMatchObject({ detour: true, text: 'Wolno · Objazd' });
    d.send({ k: 'convoy', act: 'go' });
    expect(c()).toMatchObject({ stopped: false, slow: false });
  }, 60000);
});
