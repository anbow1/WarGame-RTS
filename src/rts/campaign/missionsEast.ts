// The Russian campaign: same map as the western one, attacked from the east. The opponent is Poland
// or NATO, so everything the enemy brings is given for both (`unitsFor`).

import type { CampaignCatalogEntry, MissionDef } from './types';

export const CAMPAIGN_CATALOG_EAST: CampaignCatalogEntry[] = [
  { index: 1, id: 'r1-olszyny', title: 'Misja 1: Punkt oporu Olszyny', available: true },
  { index: 2, id: 'r2-bateria', title: 'Misja 2: Bateria pod Zalesiem', available: false },
  { index: 3, id: 'r3-most', title: 'Misja 3: Most w Mostkach', available: false },
  { index: 4, id: 'r4-przyczolek', title: 'Misja 4: Przyczółek', available: false },
  { index: 5, id: 'r5-konwoj', title: 'Misja 5: Zasadzka na konwój', available: false },
  { index: 6, id: 'r6-lipnik', title: 'Misja 6: Lipnik', available: false },
];

/** Heading from Jodłówka towards Olszyny (rad). */
const TO_OLSZYNY = -2.45;
const EAST = Math.PI / 2;

const INF = { pl: ['plInf'], nato: ['usInf'] } as const;
const IFV = { pl: ['borsuk'], nato: ['m2a4'] } as const;

export const MISSIONS_EAST: MissionDef[] = [
  {
    id: 'r1-olszyny',
    index: 1,
    title: 'Misja 1: Punkt oporu Olszyny',
    briefing: [
      'Nasza grupa bojowa stoi w Jodłówce. Droga na zachód, do mostu w Mostkach, prowadzi obok Olszyn, a tam obrońca urządził pierwszy punkt oporu.',
      'W domach siedzą dwie drużyny piechoty z bojowym wozem. Drogę przez las przed miasteczkiem zamyka pole minowe pod okiem drużyny z przeciwpancernymi pociskami kierowanymi. Czołg czeka w odwodzie za miasteczkiem.',
      'Zacznij od rozpoznania dronem i ognia moździerzy. Saperzy rozbiorą miny na drodze, ale pole można też objechać otwartym terenem od wschodu. Czołgi wprowadź na końcu.',
    ],
    briefingHard: {
      1: 'W domach siedzą trzy drużyny piechoty z dwoma bojowymi wozami. Miny leżą na drodze przez las i na polach na wschód od miasteczka. Podejścia pilnuje okopana drużyna z przeciwpancernymi pociskami kierowanymi, a czołg czeka w odwodzie za miasteczkiem.',
    },
    debriefWin: 'Olszyny są nasze. Pierwszy punkt oporu na wschodnim brzegu upadł, droga do rzeki stoi otworem.',
    debriefLose: 'Natarcie na Olszyny się załamało. Obrońca utrzymał punkt oporu i nadal zamyka drogę do rzeki.',
    playerSide: 1,
    area: { x0: 700, x1: 4096, z0: -2400, z1: 1500 },
    player: {
      forces: [
        { role: 'tank', at: { site: 'Jodłówka', dx: -210, dz: -230 }, heading: TO_OLSZYNY, spacing: 35 },
        { role: 'ifv', at: { site: 'Jodłówka', dx: -90, dz: -290 }, heading: TO_OLSZYNY },
        { role: 'ifv', at: { site: 'Jodłówka', dx: -270, dz: -110 }, heading: TO_OLSZYNY },
        { role: 'engineers', at: { site: 'Jodłówka', dx: -110, dz: -130 }, heading: TO_OLSZYNY },
        { role: 'mortar', at: { site: 'Jodłówka', dx: -40, dz: -60 }, heading: TO_OLSZYNY, spacing: 40 },
        { role: 'supply', at: { site: 'Jodłówka', dx: 50, dz: -20 }, heading: TO_OLSZYNY },
        { role: 'aa', at: { site: 'Jodłówka', dx: -10, dz: -170 }, heading: TO_OLSZYNY },
      ],
      points: 300,
      income: false,
      roles: ['ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam'],
    },
    enemy: {
      faction: 'pl',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Olszyny'],
      forces: [
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Olszyny', dx: 80, dz: 70 }, heading: EAST },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Olszyny', dx: 60, dz: -90 }, heading: EAST },
        // the anti-tank squad at the edge of the wood, over the mined road
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Olszyny', dx: 205, dz: 305 }, heading: 0.8 },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Olszyny', dx: 130, dz: 0 }, heading: EAST },
        {
          unitsFor: { pl: ['k2'], nato: ['m1a2'] },
          at: { site: 'Olszyny', dx: -430, dz: 60 },
          heading: EAST,
          counterattack: { sites: ['Olszyny'], delay: 25, hardDelay: 10 },
        },
      ],
      hardForces: [
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Olszyny', dx: -40, dz: 20 }, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Olszyny', dx: 90, dz: 150 }, heading: EAST },
      ],
    },
    fieldWorks: {
      mines: [
        // across the road where it runs between two woods
        { at: { site: 'Olszyny', dx: 298, dz: 415 }, heading: 0.95 },
        { at: { site: 'Olszyny', dx: 560, dz: -30 }, heading: EAST, hardOnly: true },
      ],
      positions: [
        { at: { site: 'Olszyny', dx: 230, dz: -20 }, heading: EAST },
        { at: { site: 'Olszyny', dx: 205, dz: 305 }, heading: 0.8, hardOnly: true },
      ],
    },
    objectives: [
      { id: 'capture-olszyny', kind: 'capture', site: 'Olszyny', label: 'Zdobądź Olszyny', primary: true },
      // wide enough to take in the reserve tank behind the town
      { id: 'clear-olszyny', kind: 'clear', site: 'Olszyny', radius: 520, label: 'Oczyść Olszyny z wroga', primary: true },
      { id: 'preserve-vehicles', kind: 'preserve', maxVehicleLosses: 3, label: 'Strać mniej niż 3 pojazdy', primary: false },
    ],
    fail: { timeLimit: 1800, maxLossFraction: 0.6 },
  },
];
