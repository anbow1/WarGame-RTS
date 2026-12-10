import { describe, expect, it } from 'vitest';
import {
  gaitRate, hasLauncherWeapon, type InfantryInput, isLauncherMan, isThrower, pickInfantryAction, pickInfantryAnim,
  pickInfantryMesh, reloadsAfterBurst,
} from '../src/rts/render/infantryAnim';

const base: InfantryInput = {
  alive: true, speed: 0, marching: false, suppression: 0, wasProne: false, inCover: false, sinceFired: 99, launcher: false, hash: 0.3,
};
const pick = (o: Partial<InfantryInput>) => pickInfantryAnim({ ...base, ...o });

describe('pickInfantryAnim', () => {
  it('dead men play the death clip', () => {
    expect(pick({ alive: false, speed: 2 }).clip).toBe('die');
  });
  it('walks when marching and runs otherwise', () => {
    expect(pick({ speed: 1.1, marching: true }).clip).toBe('walk');
    expect(pick({ speed: 1.9 }).clip).toBe('run');
    expect(pick({ speed: 4.5 }).clip).toBe('sprint');
  });
  it('scales the playback speed with the ground speed, within limits', () => {
    expect(pick({ speed: 0.8, marching: true }).rate).toBeGreaterThanOrEqual(0.5);
    expect(pick({ speed: 1.5, marching: true }).rate).toBeGreaterThan(pick({ speed: 0.8, marching: true }).rate);
    expect(pick({ speed: 1.5, marching: true }).rate).toBeLessThanOrEqual(1.6);
  });
  it('rate is sim speed over the clip speed, clamped to 0.5..1.6', () => {
    expect(gaitRate('walk', 1.3, { walk: 1.3 })).toBeCloseTo(1, 5);
    expect(gaitRate('walk', 0.1, { walk: 1.3 })).toBe(0.5);
    expect(gaitRate('run', 20, { run: 3 })).toBe(1.6);
    expect(pick({ speed: 2, clipSpeeds: { run: 2 } }).rate).toBeCloseTo(1, 5);
  });
  it('fires on the move and standing', () => {
    expect(pick({ speed: 1, marching: true, sinceFired: 0.3 }).clip).toBe('fire_move');
    expect(pick({ speed: 2, sinceFired: 0.3 }).clip).toBe('run_fire');
    expect(pick({ sinceFired: 0.3 }).clip).toBe('fire');
    expect(pick({ sinceFired: 0.3, inCover: true, hash: 0.9 }).clip).toBe('fire_kneel');
    expect(pick({ sinceFired: 0.3, inCover: true, hash: 0.1 }).clip).toBe('fire');
    expect(pick({ sinceFired: 0.3, launcher: true }).clip).toBe('fire_launcher');
  });
  it('keeps aiming for a few seconds after a shot', () => {
    expect(pick({ sinceFired: 2.5 }).clip).toBe('aim');
    expect(pick({ sinceFired: 9 }).clip).toBe('idle');
  });
  it('lies down under suppression, crawls when moving, and gets up with hysteresis', () => {
    const p = pick({ suppression: 0.6 });
    expect(p.prone).toBe(true);
    expect(p.clip).toBe('prone_idle');
    expect(pick({ suppression: 0.6, speed: 1 }).clip).toBe('crawl');
    expect(pick({ suppression: 0.6, sinceFired: 0.2 }).clip).toBe('fire_prone');
    expect(pick({ suppression: 0.2, wasProne: true }).prone).toBe(true);
    expect(pick({ suppression: 0.2, wasProne: false }).prone).toBe(false);
    expect(pick({ suppression: 0.05, wasProne: true }).prone).toBe(false);
  });
  it('varies idle poses per man', () => {
    const clips = new Set([0.1, 0.5, 0.95].map((h) => pick({ hash: h }).clip));
    expect(clips.size).toBeGreaterThan(1);
  });

  it('reload and throw only for stationary men on their feet, one at a time', () => {
    const base = { stationary: true, prone: false, busy: false, reloadDue: false, throwDue: false };
    expect(pickInfantryAction(base)).toBeNull();
    expect(pickInfantryAction({ ...base, reloadDue: true })).toBe('reload');
    expect(pickInfantryAction({ ...base, throwDue: true, reloadDue: true })).toBe('throw');
    expect(pickInfantryAction({ ...base, reloadDue: true, stationary: false })).toBeNull();
    expect(pickInfantryAction({ ...base, reloadDue: true, prone: true })).toBeNull();
    expect(pickInfantryAction({ ...base, throwDue: true, busy: true })).toBeNull();
  });
  it('a squad never reloads together, and one man throws', () => {
    const reloaders = Array.from({ length: 9 }, (_, i) => reloadsAfterBurst(i / 9 + 0.05, 1)).filter(Boolean).length;
    expect(reloaders).toBeGreaterThan(0);
    expect(reloaders).toBeLessThan(9);
    expect(reloadsAfterBurst(0.3, 4)).toBe(reloadsAfterBurst(0.3, 4));
    const throwers = Array.from({ length: 8 }, (_, i) => isThrower(i, 8)).filter(Boolean).length;
    expect(throwers).toBe(1);
    expect(isThrower(1, 2)).toBe(true);
  });
  it('selects the launcher man and AT mesh only for man index 1 in AT-capable squads at near range', () => {
    expect(hasLauncherWeapon([{ spec: { kind: 'smallarms' } }])).toBe(false);
    expect(hasLauncherWeapon([{ spec: { kind: 'smallarms' } }, { spec: { kind: 'atgm' } }])).toBe(true);
    expect(hasLauncherWeapon([{ spec: { kind: 'smallarms' } }, { spec: { kind: 'rocket' } }])).toBe(true);
    expect(isLauncherMan(0, true)).toBe(false);
    expect(isLauncherMan(1, true)).toBe(true);
    expect(isLauncherMan(1, false)).toBe(false);
    expect(pickInfantryMesh(1, true, false, true, true)).toBe('at');
    expect(pickInfantryMesh(0, true, false, true, true)).toBe('near');
    expect(pickInfantryMesh(1, false, false, true, true)).toBe('near');
    expect(pickInfantryMesh(1, true, false, false, true)).toBe('near');
    expect(pickInfantryMesh(1, true, true, true, true)).toBe('lod');
    expect(pickInfantryMesh(1, true, true, true, false)).toBe('at');
  });
});
