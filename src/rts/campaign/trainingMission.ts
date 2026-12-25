// The training mission: a quiet corner of the campaign map, no clock and no way to lose.
// What the player is taught there, step by step, is in training.ts.

import type { MissionDef } from './types';

/** where the player's units stand at the start, in the fields south-west of Wólka */
export const TRAINING_START = { x: -3620, z: 2260 } as const;

export const TRAINING: MissionDef = {
  id: 'szkolenie',
  index: 0,
  title: 'Szkolenie: poligon pod Wólką',
  briefing: [
    'Krok po kroku poznasz sterowanie: kamerę, zaznaczanie, ruch, piechotę, drony, moździerze i zamawianie posiłków.',
    'Na końcu zdobędziesz małą wieś. Nie ma limitu czasu i nie można przegrać. Każdy krok możesz pominąć.',
  ],
  debriefWin: 'Znasz już podstawy. Teraz czas na kampanię albo potyczkę.',
  debriefLose: '',
  playerSide: 0,
  area: { x0: -4096, x1: -2300, z0: 1000, z1: 2900 },
  player: {
    forces: [
      { unitsFor: { pl: ['k2', 'k2'], nato: ['m1a2', 'm1a2'] }, at: TRAINING_START, spacing: 40 },
      { role: 'ifv', at: { x: TRAINING_START.x - 50, z: TRAINING_START.z + 10 } },
      { unitsFor: { pl: ['rak'], nato: ['m1129'] }, at: { x: TRAINING_START.x - 90, z: TRAINING_START.z - 20 } },
    ],
    points: 200,
    income: false,
    roles: ['ifv', 'supply'],
  },
  enemy: {
    faction: 'ru',
    posture: 'defend',
    buy: false,
    points: 0,
    defendSites: ['Wólka'],
    // in the open behind the village: out of sight from the start, easy to hit from its edge
    forces: [
      { units: ['kamaz'], at: { site: 'Wólka', dx: 200, dz: -140 }, heading: -Math.PI / 2, hold: true },
      { units: ['bmp2m'], at: { site: 'Wólka', dx: 235, dz: -190 }, heading: -Math.PI / 2, hold: true },
    ],
  },
  objectives: [
    { id: 'lessons', kind: 'lessons', label: 'Wykonaj ćwiczenia', primary: true },
    { id: 'capture-wolka', kind: 'capture', site: 'Wólka', label: 'Zdobądź Wólkę', primary: true },
  ],
  fail: {},
};
