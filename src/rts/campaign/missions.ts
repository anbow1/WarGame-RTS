// Campaign mission definitions and campaign-level economy constants.

import type { CampaignCatalogEntry, MissionDef, PlayerRole } from './types';

export const CAMPAIGN_TOTAL_MISSIONS = 7;

export const CAMPAIGN_POINTS = {
  win: 60,
  secondaryObjective: 40,
  noVehicleLossesBonus: 20,
  rearmCost: 0,
  /** Cost to repair 100% missing HP (so 0.5 missing HP costs 30 points). */
  repairFullCost: 60,
  /** Minimum repair cost when HP is full but tracks/gun are damaged. */
  repairCriticalMinCost: 10,
  /** Cost per missing soldier in an infantry squad. */
  infantryPerManCost: 5,
} as const;

export const CAMPAIGN_ROLE_COST: Record<PlayerRole, number> = {
  aaTeam: 35,
  supply: 40,
  aa: 60,
  truck: 65,
  mortar: 90,
  ifv: 95,
  tank: 180,
};

export const CAMPAIGN_CATALOG: CampaignCatalogEntry[] = [
  { index: 1, id: 'm1-lipnik', title: 'Misja 1: Odbij Lipnik', available: true },
  { index: 2, id: 'm2-lipnik', title: 'Misja 2: Utrzymaj Lipnik', available: true },
  { index: 3, id: 'm3-konwoj', title: 'Misja 3: Konwój', available: false },
  { index: 4, id: 'm4-magazyny', title: 'Misja 4: Rajdy na magazyny', available: false },
  { index: 5, id: 'm5-okrazenie', title: 'Misja 5: Okrążenie', available: false },
  { index: 6, id: 'm6-kociol', title: 'Misja 6: Likwidacja kotła', available: false },
  { index: 7, id: 'm7-mostki', title: 'Misja 7: Mostki', available: false },
];

export const MISSIONS: MissionDef[] = [
  {
    id: 'm1-lipnik',
    index: 1,
    title: 'Misja 1: Odbij Lipnik',
    briefing: [
      'Pod osłoną nocy nieprzyjaciel sforsował rzekę i zajął miasteczko Lipnik na zachodnim brzegu.',
      'Rozpoznanie potwierdziło, że Lipnika broni osłabiony oddział strzelców zmotoryzowanych z dwoma bojowymi wozami BMP-2M, wspierany przez czołg oraz sekcję moździerzy na wschód od miasta. Podczas forsowania rzeki nieprzyjaciel poniósł straty.',
      'Nasza grupa bojowa musi jak najszybciej odbić Lipnik i oczyścić okolicę z pozostałości wroga, zanim nieprzyjaciel przerzuci posiłki przez most w Mostkach.',
    ],
    briefingHard: {
      1: 'Rozpoznanie potwierdziło obecność wzmocnionego plutonu strzelców zmotoryzowanych z bojowymi wozami BMP-2M, wspieranego przez czołg oraz baterię moździerzy na wschodnim podejściu. Na zachód od miasta nieprzyjaciel wysunął posterunek osłaniający podejście.',
    },
    debriefWin: 'Lipnik został odbity i zabezpieczony. Przyczółek nieprzyjaciela na zachodnim brzegu został zlikwidowany.',
    debriefLose: 'Nie udało się odbić Lipnika na czas lub straty uniemożliwiły dalsze natarcie. Wróg utrzymał zachodni brzeg.',
    playerSide: 0,
    area: { x0: -4096, x1: -1300, z0: -1600, z1: 2000 },
    player: {
      forces: [
        { role: 'tank', at: { entry: 0 } },
        { role: 'ifv', at: { entry: 1 } },
        { role: 'ifv', at: { entry: 1, offset: 120 } },
        { role: 'mortar', at: { entry: 0, offset: 150 } },
        { role: 'supply', at: { entry: 1, offset: 260 } },
        { role: 'aa', at: { entry: 0, offset: 200 } },
      ],
      points: 150,
      income: false,
      roles: ['ifv', 'truck', 'supply', 'aa', 'aaTeam'],
    },
    enemy: {
      faction: 'ru',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Lipnik'],
      forces: [
        { units: ['ruInf'], at: { site: 'Lipnik', dx: -80, dz: -80 }, heading: -Math.PI / 2 },
        { units: ['bmp2m'], at: { site: 'Lipnik', dx: 0, dz: -120 }, heading: -Math.PI / 2 },
        { units: ['bmp2m'], at: { site: 'Lipnik', dx: 100, dz: 60 }, heading: -Math.PI / 2 },
        { units: ['t72b3m'], at: { site: 'Lipnik', dx: -150, dz: 0 }, heading: -Math.PI / 2 },
        { units: ['chosta', 'chosta'], at: { site: 'Lipnik', dx: 500, dz: 0 }, heading: -Math.PI / 2 },
      ],
      hardForces: [
        { units: ['ruInf'], at: { site: 'Lipnik', dx: -80, dz: 80 }, heading: -Math.PI / 2 },
        { units: ['ruInf'], at: { site: 'Lipnik', dx: 60, dz: -60 }, heading: -Math.PI / 2 },
        { units: ['ruInf'], at: { site: 'Lipnik', dx: 60, dz: 90 }, heading: -Math.PI / 2 },
        { units: ['ruInf', 'bmp2m'], at: { site: 'Lipnik', dx: -380, dz: 0 }, heading: -Math.PI / 2 },
      ],
    },
    objectives: [
      { id: 'capture-lipnik', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true },
      { id: 'clear-lipnik', kind: 'clear', site: 'Lipnik', label: 'Oczyść Lipnik z wroga', primary: true },
      { id: 'preserve-vehicles', kind: 'preserve', maxVehicleLosses: 3, label: 'Strać mniej niż 3 pojazdy', primary: false },
    ],
    fail: { timeLimit: 1800, maxLossFraction: 0.6 },
  },
  {
    id: 'm2-lipnik',
    index: 2,
    title: 'Misja 2: Utrzymaj Lipnik',
    briefing: [
      'Lipnik jest w naszych rękach, ale nieprzyjaciel szykuje silne uderzenie od strony Kamionki, aby odzyskać miasteczko, zanim główne siły przekroczą okolicę.',
      'Rozpoznanie spodziewa się trzech fal natarcia ze wschodu: najpierw pododdziału piechoty zmotoryzowanej na BWP, potem grupy pancernej poprzedzonej ogniem moździerzy, a na koniec ciężkich czołgów z dronami FPV po salwie rakietowej na miasto.',
      'Obsadź wschodnie budynki i skraje lasów, wykorzystaj czas na okopanie stanowisk i utrzymaj Lipnik do nadejścia posiłków oraz przez pełne dwadzieścia minut obrony.',
    ],
    briefingHard: {
      1: 'Rozpoznanie spodziewa się trzech silnych fal natarcia ze wschodu wzmocnionych dodatkowymi czołgami i BWP: najpierw piechoty zmotoryzowanej, następnie grupy pancernej po ostrzale moździerzowym, a wreszcie ciężkiego rzutu z czołgami T-90M i dronami FPV po salwie Tornado.',
    },
    debriefWin: 'Lipnik został utrzymany mimo kolejnych fal natarcia. Droga dla dalszego uderzenia na wschód stoi otworem.',
    debriefLose: 'Nieprzyjaciel przełamał obronę Lipnika lub zadał zbyt ciężkie straty. Zachodni brzeg znów jest zagrożony.',
    playerSide: 0,
    area: { x0: -4096, x1: -700, z0: -1600, z1: 2000 },
    player: {
      forces: [
        { role: 'tank', at: { site: 'Lipnik', dx: 60, dz: 60 }, heading: Math.PI / 2, spacing: 35 },
        { role: 'ifv', at: { site: 'Lipnik', dx: 110, dz: -80 }, heading: Math.PI / 2 },
        { role: 'ifv', at: { site: 'Lipnik', dx: 110, dz: 140 }, heading: Math.PI / 2 },
        { unitsFor: { pl: ['rak'], nato: ['m1129'] }, at: { site: 'Lipnik', dx: -180, dz: -40 }, heading: Math.PI / 2 },
        { role: 'supply', at: { site: 'Lipnik', dx: -150, dz: 70 }, heading: Math.PI / 2 },
      ],
      points: 100,
      income: false,
      roles: ['ifv', 'truck', 'supply', 'aa', 'aaTeam'],
      minFloor: { tank: 2, ifv: 2, infantry: 2, mortar: 1, supply: 1 },
      carryOverAt: { site: 'Lipnik', dx: 0, dz: 0 },
    },
    enemy: {
      faction: 'ru',
      posture: 'waves',
      buy: false,
      points: 0,
      defendSites: [],
      forces: [],
    },
    objectives: [
      { id: 'hold-lipnik', kind: 'hold', site: 'Lipnik', seconds: 1200, label: 'Utrzymaj Lipnik przez 20 minut', primary: true },
      {
        id: 'buildings-east',
        kind: 'buildings',
        site: 'Lipnik',
        dx: 150,
        dz: 0,
        radius: 220,
        label: 'Chroń obsadzone budynki na wschodnim skraju',
        primary: false,
      },
    ],
    events: [
      {
        id: 'm2-wave1',
        when: { kind: 'time', seconds: 180 },
        actions: [
          { kind: 'message', text: 'Uwaga! Pierwsza fala wroga rusza od strony Kamionki!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { pkg: 'r-ifv', at: { site: 'Kamionka', dx: -60, dz: -40 }, heading: -Math.PI / 2 },
                { pkg: 'r-ifv', at: { site: 'Kamionka', dx: -60, dz: 40 }, heading: -Math.PI / 2 },
              ],
              hardForces: [
                { pkg: 'r-ifv', at: { site: 'Kamionka', dx: -20, dz: 0 }, heading: -Math.PI / 2 },
              ],
              route: [{ site: 'Lipnik', dx: 800, dz: 250 }],
              target: 'Lipnik',
            },
          },
        ],
      },
      {
        id: 'm2-mortar-prep',
        when: { kind: 'time', seconds: 420 },
        actions: [
          { kind: 'message', text: 'Ostrzał moździerzowy nieprzyjaciela na wschodni skraj Lipnika!' },
          { kind: 'bombardment', weapon: 'mortar', at: { site: 'Lipnik', dx: 200, dz: 0 }, radius: 220, duration: 120 },
        ],
      },
      {
        id: 'm2-wave2',
        when: { kind: 'time', seconds: 540 },
        actions: [
          { kind: 'message', text: 'Druga fala wroga naciera od wschodu z czołgiem T-72B3M!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { units: ['t72b3m'], at: { site: 'Kamionka', dx: -240, dz: -250 }, heading: -Math.PI / 2 },
                { pkg: 'r-ifv', at: { site: 'Kamionka', dx: -280, dz: -200 }, heading: -Math.PI / 2 },
                { pkg: 'r-ifv', at: { site: 'Kamionka', dx: -280, dz: -300 }, heading: -Math.PI / 2 },
              ],
              hardForces: [
                { units: ['t72b3m'], at: { site: 'Kamionka', dx: -200, dz: -250 }, heading: -Math.PI / 2 },
              ],
              route: [{ site: 'Lipnik', dx: 750, dz: 0 }],
              target: 'Lipnik',
            },
          },
        ],
      },
      {
        id: 'm2-reinforcements',
        when: { kind: 'time', seconds: 720 },
        actions: [
          { kind: 'message', text: 'Przybyły posiłki z wjazdu Z2!' },
          {
            kind: 'reinforce',
            forces: [
              { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { entry: 1, offset: 0 } },
              { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { entry: 1, offset: 50 } },
              { unitsFor: { pl: ['plInf'], nato: ['usInf'] }, at: { entry: 1, offset: 110 } },
            ],
            rally: { site: 'Lipnik', dx: -260, dz: 120 },
          },
        ],
      },
      {
        id: 'm2-tornado-prep',
        when: { kind: 'time', seconds: 880 },
        actions: [
          { kind: 'message', text: 'Uwaga! Salwa wyrzutni Tornado-S na centrum Lipnika!' },
          { kind: 'bombardment', weapon: 'mlrs', at: { site: 'Lipnik', dx: 0, dz: 0 }, radius: 240, duration: 12 },
        ],
      },
      {
        id: 'm2-wave3',
        when: { kind: 'time', seconds: 900 },
        actions: [
          { kind: 'message', text: 'Trzecia fala wroga — czołgi T-90M, BWP i drony FPV!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { units: ['t90m', 't90m'], at: { site: 'Kamionka', dx: -360, dz: -450 }, heading: -Math.PI / 2, spacing: 35 },
                { pkg: 'r-ifv3', at: { site: 'Kamionka', dx: -410, dz: -410 }, heading: -Math.PI / 2 },
                { pkg: 'r-ifv3', at: { site: 'Kamionka', dx: -410, dz: -490 }, heading: -Math.PI / 2 },
              ],
              hardForces: [
                { units: ['t90m'], at: { site: 'Kamionka', dx: -310, dz: -450 }, heading: -Math.PI / 2 },
                { pkg: 'r-ifv3', at: { site: 'Kamionka', dx: -450, dz: -450 }, heading: -Math.PI / 2 },
              ],
              route: [{ site: 'Lipnik', dx: 700, dz: -80 }],
              target: 'Lipnik',
              fpvDrones: 3,
            },
          },
        ],
      },
    ],
    fail: { maxLossFraction: 0.7 },
  },
];

export function missionById(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}
