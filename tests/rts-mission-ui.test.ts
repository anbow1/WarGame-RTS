import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import {
  buildMissionPanel,
  clipPolygonNearZ,
  clipSegmentNearZ,
  describeMissionForces,
  sampleAreaPerimeter,
} from '../src/rts/campaign/missionUi';
import { MAP_HALF_M } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { Sim } from '../src/rts/sim/sim';
import { clampCameraTarget } from '../src/rts/ui/camera';

const m1 = MISSIONS[0]!;
const m2 = MISSIONS[1]!;

describe('mission UI helpers', () => {
  it('clampCameraTarget clamps to map without bounds and to area + 150 m margin with bounds', () => {
    const lim = MAP_HALF_M - 50;
    expect(clampCameraTarget(-9000, 9000)).toEqual([-lim, lim]);

    const [xMin, zMin] = clampCameraTarget(-5000, -5000, m1.area);
    expect(xMin).toBe(-lim);
    expect(zMin).toBe(m1.area.z0 - 150);

    const [xMax, zMax] = clampCameraTarget(5000, 5000, m1.area);
    expect(xMax).toBe(m1.area.x1 + 150);
    expect(zMax).toBe(m1.area.z1 + 150);

    expect(clampCameraTarget(-2500, 300, m1.area)).toEqual([-2500, 300]);
  });

  it('describeMissionForces resolves starting unit names for pl and nato', () => {
    expect(describeMissionForces(m1, 'pl')).toEqual([
      '3× Czołg K2GF',
      '2× BWP Borsuk',
      '2× Drużyna piechoty',
      '2× Moździerz M120K Rak',
      'Jelcz z amunicją',
      'Plot. Poprad',
    ]);
    expect(describeMissionForces(m1, 'nato')).toEqual([
      '3× Czołg M1A2 SEPv3',
      '2× BWP M2A4 Bradley',
      '2× Drużyna piechoty zmech.',
      '2× Moździerz Stryker M1129 120 mm',
      'HEMTT z amunicją',
      'Plot. M-SHORAD',
    ]);
  });

  it('buildMissionPanel formats objectives, clear timer, time left, and losses', () => {
    const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const sim = new Sim(map, 1, ['pl', 'ru'], m1);
    expect(buildMissionPanel(sim)).toBeNull();

    const state = setupMission(sim, m1, 'pl');
    const initial = buildMissionPanel(sim)!;
    expect(initial.title).toBe(m1.title);
    expect(initial.objectives).toEqual([
      { text: '☐ Zdobądź Lipnik', secondary: false, status: 'active' },
      { text: '☐ Oczyść Lipnik z wroga', secondary: false, status: 'active' },
      { text: '☐ Strać mniej niż 3 pojazdy', secondary: true, status: 'active' },
    ]);
    expect(initial.timeLeft).toBe('Pozostały czas: 30:00');
    expect(initial.losses).toBe('Straty: 0 / 6');

    // Mutate timer, status, time, and losses
    state.objectives[0]!.status = 'done';
    state.objectives[1]!.clearTimer = 12;
    state.objectives[2]!.status = 'failed';
    sim.time = 65;
    sim.destroy(sim.units.get(state.startIds[0]!)!, false, 1);

    const updated = buildMissionPanel(sim)!;
    expect(updated.objectives).toEqual([
      { text: '☑ Zdobądź Lipnik', secondary: false, status: 'done' },
      { text: '☐ Oczyść Lipnik z wroga (12/20 s)', secondary: false, status: 'active' },
      { text: '☒ Strać mniej niż 3 pojazdy', secondary: true, status: 'failed' },
    ]);
    expect(updated.timeLeft).toBe('Pozostały czas: 28:55');
    expect(updated.losses).toBe('Straty: 1 / 6');
    expect(updated.key).not.toBe(initial.key);
  });

  it('samples area perimeter roughly every 100 m and clips view-space geometry to nearZ', () => {
    const pts = sampleAreaPerimeter(m1.area, 100);
    expect(pts.length).toBeGreaterThan(100);
    expect(pts[0]).toEqual([m1.area.x0, m1.area.z0]);

    const quad = [
      { x: -10, y: 0, z: -10 },
      { x: 10, y: 0, z: -10 },
      { x: 10, y: 0, z: 10 },
      { x: -10, y: 0, z: 10 },
    ];
    const clipped = clipPolygonNearZ(quad, -2);
    expect(clipped.length).toBe(4);
    expect(clipped.every((p) => p.z <= -2 + 1e-9)).toBe(true);

    expect(clipSegmentNearZ({ x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: 10 }, -2)).toBeNull();
    const seg = clipSegmentNearZ({ x: 0, y: 0, z: -10 }, { x: 0, y: 0, z: 10 }, -2);
    expect(seg).toEqual([
      { x: 0, y: 0, z: -10 },
      { x: 0, y: 0, z: -2 },
    ]);
  });

  it('describeMissionForces and buildMissionPanel handle Mission 2 forces and hold countdown', () => {
    expect(describeMissionForces(m2, 'pl')).toEqual([
      '3× Czołg K2GF',
      '2× BWP Borsuk',
      '2× Drużyna piechoty',
      'Moździerz M120K Rak',
      'Jelcz z amunicją',
    ]);
    expect(describeMissionForces(m2, 'nato')).toEqual([
      '3× Czołg M1A2 SEPv3',
      '2× BWP M2A4 Bradley',
      '2× Drużyna piechoty zmech.',
      'Moździerz Stryker M1129 120 mm',
      'HEMTT z amunicją',
    ]);

    const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const sim = new Sim(map, 2, ['pl', 'ru'], m2);
    setupMission(sim, m2, 'pl');
    const p0 = buildMissionPanel(sim)!;
    expect(p0.objectives[0]!.text).toBe('☐ Utrzymaj Lipnik przez 20 minut (20:00)');
    expect(p0.timeLeft).toBeNull();

    sim.time = 125;
    const p1 = buildMissionPanel(sim)!;
    expect(p1.objectives[0]!.text).toBe('☐ Utrzymaj Lipnik przez 20 minut (17:55)');
  });
});
