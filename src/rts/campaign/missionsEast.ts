// The Russian campaign: same map as the western one, attacked from the east. The opponent is Poland
// or NATO, so everything the enemy brings is given for both (`unitsFor`).

import type { UnitKey } from '../config';
import type { CampaignCatalogEntry, MissionDef, WestFaction } from './types';

export const CAMPAIGN_CATALOG_EAST: CampaignCatalogEntry[] = [
  { index: 1, id: 'r1-olszyny', title: 'Misja 1: Punkt oporu Olszyny', available: true },
  { index: 2, id: 'r2-bateria', title: 'Misja 2: Bateria pod Zalesiem', available: true },
  { index: 3, id: 'r3-most', title: 'Misja 3: Most w Mostkach', available: true },
  { index: 4, id: 'r4-przyczolek', title: 'Misja 4: Przyczółek', available: true },
  { index: 5, id: 'r5-konwoj', title: 'Misja 5: Zasadzka na konwój', available: true },
  { index: 6, id: 'r6-lipnik', title: 'Misja 6: Lipnik', available: true },
];

/** Heading from Jodłówka towards Olszyny (rad). */
const TO_OLSZYNY = -2.45;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

const INF = { pl: ['plInf'], nato: ['usInf'] } as const;
const IFV = { pl: ['borsuk'], nato: ['m2a4'] } as const;
const TRUCK: Record<WestFaction, UnitKey[]> = { pl: ['jelcz'], nato: ['fmtv'] };

/** Mission 2: heading from Olszyny up the road to Zalesie, and what its howitzers have in common. */
const TO_ZALESIE = -0.2;
const R2_BATTERY = { interval: 80, hardInterval: 55, watch: { at: { x: 1250, z: 50 }, radius: 1050 }, haltSeconds: 25 };

/** Mission 3: the road bridge of Mostki, and the part of the town on our side of the river. */
const R3_BRIDGE = { site: 'Mostki', dx: -14, dz: -13 } as const;
/** where the engineers lay the charges: the east end of the bridge */
const R3_CHARGES = { x: -148, z: -6 };
const EAST_TOWN = { dx: 233, dz: 50 } as const;

/** Mission 6: the top of the bare hill north of Lipnik. The tanks held back to the west drive into the town as soon as we are in it. */
const R6_HILL = { x: -2660, z: -170 };
const R6_COUNTER = { sites: ['Lipnik'], within: 240, delay: 40, hardDelay: 20 };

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
  {
    id: 'r2-bateria',
    index: 2,
    title: 'Misja 2: Bateria pod Zalesiem',
    briefing: [
      'Olszyny są nasze, ale drogi na północ pilnują dwie haubice ukryte za Zalesiem. Ostrzeliwują każdego, kto się na niej zatrzyma. Dopóki strzelają, nie ruszymy na most.',
      'Haubice zmieniają stanowisko po każdej salwie. Osłania je zestaw przeciwlotniczy, w Zalesiu siedzi piechota, a po drodze krąży patrol bojowych wozów.',
      'Nie stój w otwartym polu. Każda salwa zdradza haubicę na 40 sekund. Bliżej niż dwa kilometry haubice nie sięgają. Masz dwa naloty śmigłowca Mi-28NM, ale najpierw zniszcz obronę przeciwlotniczą, bo inaczej go stracisz.',
    ],
    briefingHard: {
      1: 'Haubice zmieniają stanowisko po każdej salwie i strzelają częściej. Osłaniają je dwa zestawy przeciwlotnicze i czołg, w Zalesiu siedzi wzmocniona piechota, a po drodze krąży patrol bojowych wozów.',
    },
    debriefWin: 'Bateria pod Zalesiem zamilkła. Droga do Mostek jest wolna od ostrzału.',
    debriefLose: 'Haubice pod Zalesiem dalej ostrzeliwują drogę. Natarcie na most trzeba było odłożyć.',
    playerSide: 1,
    area: { x0: 200, x1: 4096, z0: -2200, z1: 3300 },
    player: {
      forces: [
        { role: 'tank', at: { site: 'Olszyny', dx: 40, dz: 420 }, heading: TO_ZALESIE, spacing: 35 },
        { role: 'ifv', at: { site: 'Olszyny', dx: -80, dz: 360 }, heading: TO_ZALESIE },
        { role: 'mortar', at: { site: 'Olszyny', dx: 40, dz: 200 }, heading: TO_ZALESIE, spacing: 40 },
        { role: 'supply', at: { site: 'Olszyny', dx: 0, dz: 120 }, heading: TO_ZALESIE },
        { role: 'aa', at: { site: 'Olszyny', dx: 120, dz: 260 }, heading: TO_ZALESIE },
        // fresh from the second echelon, also in the campaign
        { pkg: 'r-ifv3', at: { site: 'Olszyny', dx: 200, dz: 330 }, heading: TO_ZALESIE, fixed: true },
        { pkg: 'r-ifv3', at: { site: 'Olszyny', dx: 260, dz: 280 }, heading: TO_ZALESIE, fixed: true },
      ],
      points: 100,
      income: false,
      roles: ['ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam', 'mortar'],
      minFloor: { tank: 2, ifv: 1, infantry: 2, mortar: 1, supply: 1, aa: 1 },
      carryOverAt: { site: 'Olszyny', dx: 0, dz: 340 },
    },
    enemy: {
      faction: 'pl',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Zalesie'],
      forces: [
        {
          unitsFor: { pl: ['krab'], nato: ['paladin'] },
          at: { x: 620, z: 2450 },
          heading: Math.PI,
          group: 'battery',
          battery: { ...R2_BATTERY, positions: [{ x: 620, z: 2450 }, { x: 400, z: 2880 }, { x: 450, z: 2650 }, { x: 630, z: 2850 }] },
        },
        {
          unitsFor: { pl: ['krab'], nato: ['paladin'] },
          at: { x: 1500, z: 2560 },
          heading: Math.PI,
          group: 'battery',
          battery: { ...R2_BATTERY, positions: [{ x: 1500, z: 2560 }, { x: 1750, z: 2850 }, { x: 1580, z: 2320 }, { x: 1440, z: 2920 }] },
        },
        { unitsFor: { pl: ['poprad'], nato: ['mshorad'] }, at: { x: 760, z: 2250 }, heading: Math.PI, group: 'aa', hold: true },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Zalesie', dx: 60, dz: -80 }, heading: Math.PI },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Zalesie', dx: -120, dz: -60 }, heading: Math.PI },
        {
          unitsFor: { pl: ['rosomak', 'rosomak'], nato: ['m2a4', 'm2a4'] },
          at: { x: 1300, z: 900 },
          heading: Math.PI,
          patrol: { route: [{ x: 1250, z: 950 }, { x: 1450, z: -250 }, { x: 900, z: 250 }] },
        },
      ],
      hardForces: [
        { unitsFor: { pl: ['poprad'], nato: ['mshorad'] }, at: { x: 1400, z: 2400 }, heading: Math.PI, group: 'aa', hold: true },
        { unitsFor: { pl: ['k2'], nato: ['m1a2'] }, at: { x: 1620, z: 2470 }, heading: EAST, hold: true },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Zalesie', dx: 20, dz: 40 }, heading: Math.PI },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Zalesie', dx: 100, dz: 20 }, heading: Math.PI },
      ],
    },
    support: { air: { kind: 'apache', uses: 2, cooldown: 180 } },
    objectives: [
      { id: 'kill-battery', kind: 'eliminate', group: 'battery', label: 'Zniszcz obie haubice', primary: true },
      { id: 'kill-aa', kind: 'eliminate', group: 'aa', label: 'Zniszcz obronę przeciwlotniczą', primary: false },
    ],
    fail: { timeLimit: 1800, maxLossFraction: 0.6 },
  },
  {
    id: 'r3-most',
    index: 3,
    title: 'Misja 3: Most w Mostkach',
    briefing: [
      'Przed nami Mostki i jedyny most, który udźwignie czołgi. Obrońca wie, że go nie utrzyma, więc jego saperzy szykują się do wysadzenia mostu.',
      'Faza pierwsza: zajmij wschodnią część miasta. Saperzy zaczną zakładać ładunki, gdy tylko padnie pierwszy strzał w mieście, i skończą po dziesięciu minutach. Kryją się przy wschodnim końcu mostu. Pod ostrzałem przerywają pracę, a gdy zginą, zastąpi ich druga drużyna zza rzeki. Domów bronią dwie drużyny piechoty z bojowym wozem.',
      'Podejdź po cichu z dwóch stron: lasem od północy i zza wzgórza od południowego wschodu. Uderz całością naraz. Nie strzelaj moździerzami blisko mostu.',
      'Faza druga: w lesie na wschód od miasta stanie kompania czołgów T-90M. Przejdź przez most i zdobądź resztę Mostek. Wróg rzuci nad rzekę odwód: dwa czołgi i bojowy wóz z piechotą. Drogę od wschodu widać zza rzeki, bezpieczniej jest objechać ją od południa.',
    ],
    briefingHard: {
      1: 'Faza pierwsza: zajmij wschodnią część miasta. Saperzy zaczną zakładać ładunki, gdy tylko padnie pierwszy strzał w mieście, i skończą po dziewięciu minutach. Kryją się przy wschodnim końcu mostu. Pod ostrzałem przerywają pracę, a gdy zginą, zastąpi ich kolejna drużyna. Domów bronią dwie drużyny piechoty z dwoma bojowymi wozami.',
      3: 'Faza druga: w lesie na wschód od miasta stanie kompania czołgów T-90M. Przejdź przez most i zdobądź resztę Mostek. Wróg rzuci nad rzekę odwód: trzy czołgi i bojowy wóz z piechotą. Drogę od wschodu widać zza rzeki, bezpieczniej jest objechać ją od południa.',
    },
    debriefWin: 'Most stoi, a całe Mostki są nasze. Czołgi przechodzą na zachodni brzeg.',
    debriefLose: 'Nie udało się zająć Mostek z całym mostem. Rzeka znów dzieli nas od Lipnika.',
    playerSide: 1,
    area: { x0: -1100, x1: 4096, z0: -1700, z1: 1900 },
    player: {
      forces: [
        { role: 'tank', at: { x: 1330, z: 900 }, heading: WEST, spacing: 35, group: 'north' },
        { role: 'ifv', at: { x: 1400, z: 960 }, heading: WEST, group: 'north' },
        { role: 'ifv', at: { x: 1400, z: 830 }, heading: WEST, group: 'north' },
        { role: 'aa', at: { x: 1480, z: 900 }, heading: WEST, group: 'north' },
        { pkg: 'r-ifv3', at: { x: 1300, z: -420 }, heading: WEST, group: 'south' },
        { pkg: 'r-ifv3', at: { x: 1300, z: -520 }, heading: WEST, group: 'south' },
        { role: 'mortar', at: { x: 1500, z: -480 }, heading: WEST, spacing: 40, group: 'south' },
        { role: 'supply', at: { x: 1540, z: -480 }, heading: WEST, group: 'south' },
        // infantry for the houses, also in the campaign
        { role: 'truck', at: { x: 1420, z: -540 }, heading: WEST, group: 'south', fixed: true },
      ],
      points: 200,
      income: false,
      roles: ['tank', 'ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam', 'mortar'],
      minFloor: { tank: 3, ifv: 3, infantry: 3, mortar: 1, supply: 1, aa: 1 },
      groupAnchors: { north: { x: 1380, z: 900 }, south: { x: 1380, z: -470 } },
      groupNames: { north: 'Północ', south: 'Południe' },
    },
    enemy: {
      faction: 'pl',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Mostki'],
      forces: [
        // east bank
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: 150, z: 40 }, heading: EAST },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: 60, z: 210 }, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { x: 110, z: -10 }, heading: EAST },
        { unitsFor: { pl: ['plSap'], nato: ['usSap'] }, at: R3_CHARGES, heading: EAST, group: 'sappers', hold: true },
        // west bank
        { unitsFor: { pl: ['plSap'], nato: ['usSap'] }, at: { x: -330, z: -40 }, heading: EAST, group: 'sappers', hold: true },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -360, z: -80 }, heading: EAST },
      ],
      hardForces: [
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -340, z: 60 }, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { x: 40, z: 130 }, heading: EAST },
      ],
    },
    phases: [
      { phase: 1, title: 'Faza 1: Ocal most', timeLimit: 1500 },
      {
        phase: 2,
        title: 'Faza 2: Na zachodni brzeg',
        message: 'Ładunki rozbrojone, most jest nasz! Kompania czołgów T-90M zbiera się w lesie na wschód od miasta, a za rzeką zbliża się odwód wroga.',
        timeLimit: 1500,
      },
    ],
    bridges: { destructible: true },
    demolition: {
      bridge: R3_BRIDGE,
      group: 'sappers',
      at: R3_CHARGES,
      town: { at: { site: 'Mostki', ...EAST_TOWN }, radius: 330 },
      seconds: 600,
      hardSeconds: 540,
    },
    objectives: [
      {
        id: 'take-east',
        kind: 'clear',
        site: 'Mostki',
        ...EAST_TOWN,
        radius: 240,
        occupy: true,
        holdSeconds: 15,
        label: 'Zajmij wschodnią część Mostek',
        primary: true,
      },
      { id: 'protect-bridge-1', kind: 'protect', bridge: R3_BRIDGE, label: 'Nie daj wysadzić mostu', primary: true },
      { id: 'clear-mostki', kind: 'clear', site: 'Mostki', label: 'Oczyść Mostki z wroga', primary: true, phase: 2 },
      { id: 'capture-mostki', kind: 'capture', site: 'Mostki', label: 'Zdobądź Mostki', primary: true, phase: 2 },
      { id: 'protect-bridge', kind: 'protect', bridge: R3_BRIDGE, label: 'Most musi stać', primary: true, phase: 2 },
      { id: 'preserve-vehicles', kind: 'preserve', maxVehicleLosses: 5, label: 'Strać mniej niż 5 pojazdów', primary: false },
    ],
    events: [
      {
        id: 'r3-company',
        when: { kind: 'phase', phase: 2, delay: 5 },
        phase: 2,
        actions: [
          {
            kind: 'reinforce',
            forces: [
              { pkg: 'r-tank', at: { site: 'Jodłówka', dx: -160, dz: -40 }, heading: WEST, spacing: 35 },
              { pkg: 'r-ifv3', at: { site: 'Jodłówka', dx: -60, dz: 0 }, heading: WEST },
              { pkg: 'r-ifv3', at: { site: 'Jodłówka', dx: -60, dz: -90 }, heading: WEST },
            ],
            // in the wood, out of sight of the west bank
            rally: { x: 1120, z: 0 },
          },
          {
            kind: 'wave',
            wave: {
              forces: [
                { unitsFor: { pl: ['k2', 'k2'], nato: ['m1a2', 'm1a2'] }, at: { x: -1040, z: 60 }, heading: EAST, spacing: 40 },
                {
                  unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] },
                  passengersFor: { pl: [...INF.pl], nato: [...INF.nato] },
                  at: { x: -1080, z: -60 },
                  heading: EAST,
                },
              ],
              hardForces: [{ unitsFor: { pl: ['k2'], nato: ['m1a2'] }, at: { x: -1060, z: 150 }, heading: EAST }],
              target: { x: -400, z: 20 },
            },
          },
        ],
      },
    ],
    fail: { timeLimit: 3000, maxLossFraction: 0.7 },
  },
  {
    id: 'r4-przyczolek',
    index: 4,
    title: 'Misja 4: Przyczółek',
    briefing: [
      'Trzymamy zachodni brzeg i cały most. Obrońca ściąga odwody, żeby zepchnąć nas do rzeki, zanim przeprawią się główne siły.',
      'Rozpoznanie zapowiada trzy uderzenia: najpierw bojowe wozy z piechotą od strony Kamionki, potem czołgi od strony Lipnika, na końcu najsilniejsza grupa od Grabowa. Od połowy walki nadlatują śmigłowce AH-64E.',
      'Pierwsza fala rusza po czterech minutach. Obsadź piechotą zachodnie domy, okop saperami stanowiska, postaw czołgi tak, by strzelały zza budynków. Pancyra trzymaj z tyłu, ale nie za rzeką.',
      'Za rzeką stoi haubica Msta-S. Nie strzela sama: wskaż jej cel. Utrzymaj Mostki przez 18 minut.',
    ],
    briefingHard: {
      1: 'Rozpoznanie zapowiada trzy silne uderzenia: najpierw bojowe wozy z piechotą od strony Kamionki, potem czołgi od strony Lipnika, na końcu najsilniejsza grupa od Grabowa. Każda fala ma dodatkowe wozy. Od połowy walki nadlatują śmigłowce AH-64E.',
    },
    debriefWin: 'Przyczółek stoi. Główne siły przechodzą przez most, a obrońca stracił odwody.',
    debriefLose: 'Przeciwnik zepchnął nas za rzekę. Cała droga od Olszyn poszła na marne.',
    playerSide: 1,
    area: { x0: -2700, x1: 1900, z0: -1700, z1: 1900 },
    player: {
      forces: [
        { role: 'tank', at: { x: -470, z: 190 }, heading: WEST, spacing: 35 },
        { role: 'ifv', at: { x: -440, z: -170 }, heading: WEST },
        { role: 'ifv', at: { x: -420, z: 290 }, heading: WEST },
        { role: 'truck', at: { x: -290, z: 30 }, heading: WEST },
        { role: 'mortar', at: { x: -60, z: 60 }, heading: WEST, spacing: 40 },
        { role: 'supply', at: { x: -20, z: 90 }, heading: WEST },
        { role: 'aa', at: { x: -290, z: -60 }, heading: WEST },
        // behind the river, and time to dig in: also in the campaign
        { units: ['msta'], at: { x: 1450, z: 160 }, heading: WEST, fixed: true },
        { role: 'supply', at: { x: 1490, z: 200 }, heading: WEST, fixed: true },
        { role: 'engineers', at: { x: -300, z: -120 }, heading: WEST, fixed: true },
      ],
      points: 200,
      income: false,
      roles: ['tank', 'ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam', 'mortar'],
      minFloor: { tank: 3, ifv: 2, infantry: 4, mortar: 1, supply: 1, aa: 1 },
      carryOverAt: { x: -330, z: 30 },
    },
    enemy: {
      faction: 'pl',
      posture: 'waves',
      buy: false,
      points: 0,
      defendSites: [],
      forces: [],
    },
    objectives: [
      { id: 'hold-mostki', kind: 'hold', site: 'Mostki', seconds: 1080, label: 'Utrzymaj Mostki przez 18 minut', primary: true },
      { id: 'heli-kills', kind: 'heliKills', required: 2, label: 'Strąć 2 śmigłowce', primary: false },
    ],
    events: [
      {
        id: 'r4-wave1',
        when: { kind: 'time', seconds: 240 },
        actions: [
          { kind: 'message', text: 'Pierwsza fala rusza od strony Kamionki: bojowe wozy z piechotą!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1650, z: 1120 }, heading: EAST },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1690, z: 1040 }, heading: EAST },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1730, z: 1160 }, heading: EAST },
              ],
              hardForces: [
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1770, z: 1080 }, heading: EAST },
              ],
              route: [{ x: -1050, z: 420 }],
              target: { x: -340, z: 60 },
            },
          },
        ],
      },
      {
        id: 'r4-mortars',
        when: { kind: 'time', seconds: 450 },
        actions: [
          { kind: 'message', text: 'Moździerze wroga ostrzeliwują zachodni skraj Mostek!' },
          { kind: 'bombardment', weapon: 'mortar', at: { x: -470, z: 60 }, radius: 230, duration: 90 },
        ],
      },
      {
        id: 'r4-wave2',
        when: { kind: 'time', seconds: 510 },
        actions: [
          { kind: 'message', text: 'Druga fala naciera od strony Lipnika. Na czele czołgi!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { unitsFor: { pl: ['k2', 'k2'], nato: ['m1a2', 'm1a2'] }, at: { x: -2150, z: 170 }, heading: EAST, spacing: 40 },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -2230, z: 230 }, heading: EAST },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -2230, z: 120 }, heading: EAST },
              ],
              hardForces: [{ unitsFor: { pl: ['k2'], nato: ['m1a2'] }, at: { x: -2190, z: 280 }, heading: EAST }],
              route: [{ x: -1150, z: 150 }],
              target: { x: -340, z: 60 },
            },
          },
        ],
      },
      {
        id: 'r4-raid1',
        when: { kind: 'time', seconds: 600 },
        actions: [
          { kind: 'message', text: 'AH-64E od zachodu! Osłoń Pancyra i trzymaj wozy przy domach.' },
          { kind: 'heliRaid', at: { x: -560, z: 60 }, count: 1, hardCount: 2 },
        ],
      },
      {
        id: 'r4-wave3',
        when: { kind: 'time', seconds: 780 },
        actions: [
          { kind: 'message', text: 'Trzecia fala od strony Grabowa. To ich główne siły!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { unitsFor: { pl: ['k2', 'k2', 'k2'], nato: ['m1a2', 'm1a2', 'm1a2'] }, at: { x: -1480, z: -1080 }, heading: EAST, spacing: 40 },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1560, z: -1020 }, heading: EAST },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1560, z: -1140 }, heading: EAST },
              ],
              hardForces: [
                { unitsFor: { pl: ['k2'], nato: ['m1a2'] }, at: { x: -1620, z: -1080 }, heading: EAST },
                { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { x: -1640, z: -980 }, heading: EAST },
              ],
              route: [{ x: -900, z: -520 }],
              target: { x: -340, z: 0 },
            },
          },
        ],
      },
      {
        id: 'r4-raid2',
        when: { kind: 'time', seconds: 850 },
        actions: [
          { kind: 'message', text: 'Klucz śmigłowców AH-64E od zachodu!' },
          { kind: 'heliRaid', at: { x: -560, z: 0 }, count: 2, hardCount: 3 },
        ],
      },
    ],
    fail: { maxLossFraction: 0.7 },
  },
  {
    id: 'r5-konwoj',
    index: 5,
    title: 'Misja 5: Zasadzka na konwój',
    briefing: [
      'Ze Starej Wsi do Lipnika jedzie kolumna: osiem ciężarówek z amunicją i paliwem. Każda, która dojedzie, wzmocni obronę w ostatniej bitwie.',
      'Kolumna wyjedzie po czterech minutach. Na czele jedzie zwiad, około 400 metrów przed resztą. Dalej ciężarówki na zmianę z bojowymi wozami i pojazdem przeciwlotniczym. Trasa jest zaznaczona na mapie.',
      'Ukryj drużyny na skraju lasu przy drodze (z głębi lasu nic nie widać) i wstrzymaj im ogień. Przepuść zwiad: jeśli wykryje zasadzkę, kolumna stanie, a na las spadną pociski z moździerzy. Zniszczony wóz zatrzyma na chwilę ciężarówki, które jadą tuż za nim.',
      'Masz cztery drony Lancet, drony FPV w drużynach i saperów z minami. Czołgi zostają w Mostkach. Nie przepuść więcej niż trzech ciężarówek.',
    ],
    debriefWin: 'Kolumna nie dotarła w całości. Obrońcy Lipnika będą liczyć każdy pocisk.',
    debriefLose: 'Za dużo ciężarówek dojechało do Lipnika. Obrońca ma pełne składy i czeka na nas.',
    playerSide: 1,
    area: { x0: -3800, x1: -900, z0: -2750, z1: 900 },
    player: {
      forces: [
        { role: 'ifv', at: { x: -1700, z: -1860 }, heading: WEST },
        { role: 'ifv', at: { x: -1690, z: -1920 }, heading: WEST },
        { role: 'ifv', at: { x: -1680, z: -1800 }, heading: WEST },
        { role: 'supply', at: { x: -1610, z: -1850 }, heading: WEST },
        { units: ['kamaz'], passengers: ['ruAtgm', 'ruAtgm'], at: { x: -1730, z: -1900 }, heading: WEST, fixed: true },
        { role: 'engineers', at: { x: -1740, z: -1860 }, heading: WEST, fixed: true },
      ],
      points: 150,
      income: false,
      roles: ['ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam'],
      minFloor: { ifv: 3, infantry: 3, supply: 1 },
      leaveBehind: ['tank', 'artillery'],
      carryOverAt: { x: -1680, z: -1860 },
    },
    enemy: {
      faction: 'pl',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Lipnik'],
      forces: [
        { unitsFor: { pl: ['plSap'], nato: ['usSap'] }, at: { site: 'Lipnik', dx: -40, dz: -160 }, heading: Math.PI },
        { unitsFor: { pl: ['plSap'], nato: ['usSap'] }, at: { site: 'Lipnik', dx: 90, dz: -110 }, heading: Math.PI },
      ],
    },
    enemyColumn: {
      departAt: 240,
      cruise: 9,
      haltSeconds: 25,
      hardHaltSeconds: 14,
      heading: 0,
      route: [
        { x: -2244, z: -3090 },
        { x: -2236, z: -2713 },
        { x: -2226, z: -2278 },
        { x: -2487, z: -1961 },
        { x: -2790, z: -1690 },
        { x: -2972, z: -1444 },
        { x: -3165, z: -1230 },
        { x: -3300, z: -1120 },
        { x: -3420, z: -1060 },
        { x: -3600, z: -1000 },
        { x: -3600, z: -900 },
        { x: -3480, z: -800 },
        { x: -3400, z: -680 },
        { x: -3350, z: -560 },
        { x: -3300, z: -320 },
        { x: -3190, z: -120 },
        { x: -3120, z: 30 },
        { site: 'Lipnik', dx: 0, dz: 0 },
      ],
      destination: { site: 'Lipnik', radius: 260 },
      vehicles: [
        { role: 'scout', unitsFor: { pl: ['rosomak'], nato: ['m2a4'] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] }, gap: 400 },
        { role: 'escort', unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] } },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'escort', unitsFor: { pl: ['poprad'], nato: ['mshorad'] } },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'escort', unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] } },
        { role: 'escort', unitsFor: { pl: ['k2'], nato: ['m1a2'] }, hardOnly: true },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'truck', unitsFor: TRUCK },
        { role: 'escort', unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, passengersFor: { pl: [...INF.pl], nato: [...INF.nato] } },
      ],
      supply: { none: 0.55, fullAt: 3 },
    },
    support: { air: { kind: 'lancet', uses: 4, hardUses: 3, cooldown: 45 } },
    objectives: [
      { id: 'stop-column', kind: 'interdict', maxThrough: 3, label: 'Nie przepuść więcej niż 3 ciężarówek', primary: true },
      { id: 'whole-column', kind: 'interdict', maxThrough: 0, label: 'Zatrzymaj wszystkie 8 ciężarówek', primary: false },
    ],
    events: [
      {
        id: 'r5-ready',
        when: { kind: 'time', seconds: 190 },
        actions: [{ kind: 'message', text: 'Kolumna rusza za chwilę. Drużyny do lasu i wstrzymać ogień!' }],
      },
    ],
    fail: { timeLimit: 1500, maxLossFraction: 0.85 },
  },
  {
    id: 'r6-lipnik',
    index: 6,
    title: 'Misja 6: Lipnik',
    briefing: [
      'Lipnik to ostatni punkt oporu. Kto trzyma to miasteczko, ten trzyma drogi na zachód. Obrońca wie, że nie ma już dokąd się cofnąć.',
      'W domach siedzą dwie drużyny piechoty z dwoma bojowymi wozami. Na polach za domami stoi wóz przeciwlotniczy. Na wzgórzu na północ od miasteczka jest okopany posterunek. Pola na wschodzie i droga z południowego wschodu są zaminowane. Czołgi czekają w odwodzie za miasteczkiem i ruszą, gdy tylko wejdziemy między domy.',
      'Zacznij od wzgórza: podejście osłania las, a ze szczytu widać całe miasteczko. Stamtąd wskaż cele moździerzom i haubicy, dopiero potem wprowadź piechotę.',
      'Masz dwa naloty Su-25. Wóz przeciwlotniczy może je zestrzelić, więc najpierw go zniszcz. Zapasy obrońcy zależą od tego, ile ciężarówek dojechało w poprzedniej misji. Masz 45 minut.',
    ],
    briefingHard: {
      1: 'W domach siedzą trzy drużyny piechoty z trzema bojowymi wozami. Na polach za domami stoi wóz przeciwlotniczy. Na wzgórzu na północ od miasteczka jest okopany posterunek. Pola na wschodzie i droga z południowego wschodu są zaminowane. Trzy czołgi czekają w odwodzie za miasteczkiem i ruszą, gdy tylko wejdziemy między domy.',
    },
    debriefWin: 'Lipnik jest nasz. Obrona nad rzeką przestała istnieć, a drogi na zachód stoją otworem.',
    debriefLose: 'Natarcie na Lipnik się załamało. Obrońca utrzymał ostatni punkt oporu, a nasza grupa nie ma już sił na kolejne.',
    playerSide: 1,
    area: { x0: -3900, x1: 300, z0: -1300, z1: 1500 },
    player: {
      forces: [
        { role: 'tank', at: { x: -1720, z: 210 }, heading: WEST, spacing: 35 },
        { role: 'ifv', at: { x: -1660, z: 90 }, heading: WEST },
        { role: 'ifv', at: { x: -1660, z: 330 }, heading: WEST },
        { role: 'ifv', at: { x: -1620, z: 30 }, heading: WEST },
        { role: 'truck', at: { x: -1580, z: 260 }, heading: WEST },
        { role: 'engineers', at: { x: -1570, z: 150 }, heading: WEST },
        { role: 'mortar', at: { x: -1500, z: 200 }, heading: WEST, spacing: 40 },
        { role: 'supply', at: { x: -1470, z: 235 }, heading: WEST },
        { role: 'aa', at: { x: -1600, z: 200 }, heading: WEST },
        { units: ['msta'], at: { x: -560, z: 130 }, heading: WEST },
        { role: 'supply', at: { x: -520, z: 170 }, heading: WEST, fixed: true },
      ],
      points: 480,
      income: false,
      roles: ['tank', 'ifv', 'truck', 'engineers', 'supply', 'aa', 'aaTeam', 'mortar'],
      minFloor: { tank: 3, ifv: 3, infantry: 5, mortar: 1, supply: 1, aa: 1, engineers: 1, artillery: 1 },
      carryOverAt: { x: -1640, z: 180 },
      artilleryAt: { x: -560, z: 130 },
    },
    enemy: {
      faction: 'pl',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Lipnik'],
      forces: [
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Lipnik', dx: 130, dz: -70 }, heading: EAST },
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Lipnik', dx: 150, dz: 80 }, heading: EAST },
        // the outpost on the hill, outside the town and clear of the wood
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: R6_HILL, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Lipnik', dx: 170, dz: 0 }, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Lipnik', dx: 50, dz: -190 }, heading: Math.PI },
        // in the fields west of the houses, in view of the hill
        { unitsFor: { pl: ['poprad'], nato: ['mshorad'] }, at: { x: -3050, z: 160 }, heading: EAST, hold: true },
        { unitsFor: { pl: ['rak'], nato: ['m1129'] }, at: { x: -3325, z: 500 }, heading: EAST },
        { unitsFor: { pl: ['k2', 'k2'], nato: ['m1a2', 'm1a2'] }, at: { x: -3575, z: 300 }, heading: EAST, spacing: 40, counterattack: R6_COUNTER },
      ],
      hardForces: [
        { unitsFor: { pl: [...INF.pl], nato: [...INF.nato] }, at: { site: 'Lipnik', dx: 60, dz: 120 }, heading: EAST },
        { unitsFor: { pl: [...IFV.pl], nato: [...IFV.nato] }, at: { site: 'Lipnik', dx: 170, dz: 130 }, heading: Math.PI / 4 },
        { unitsFor: { pl: ['k2'], nato: ['m1a2'] }, at: { x: -3560, z: 370 }, heading: EAST, counterattack: R6_COUNTER },
      ],
    },
    applyEnemySupply: true,
    fieldWorks: {
      mines: [
        { at: { x: -2430, z: 200 }, heading: EAST },
        { at: { x: -2430, z: 310 }, heading: EAST },
        // the road from the south-east
        { at: { x: -2560, z: 650 }, heading: Math.PI / 4 },
        { at: { x: -2450, z: 90 }, heading: EAST, hardOnly: true },
      ],
      positions: [
        { at: R6_HILL, heading: EAST },
        { at: { site: 'Lipnik', dx: 215, dz: 20 }, heading: EAST },
      ],
    },
    support: { air: { kind: 'jets', cooldown: 150, aircraft: [{ id: 'su25', uses: 2 }] } },
    objectives: [
      { id: 'capture-lipnik', kind: 'capture', site: 'Lipnik', label: 'Zdobądź Lipnik', primary: true },
      // wide enough to take in the outpost on the hill and the tanks behind the town
      { id: 'clear-lipnik', kind: 'clear', site: 'Lipnik', radius: 620, label: 'Oczyść Lipnik i wzgórze z wroga', primary: true },
      { id: 'preserve-vehicles', kind: 'preserve', maxVehicleLosses: 5, label: 'Strać mniej niż 5 pojazdów', primary: false },
    ],
    fail: { timeLimit: 2700, maxLossFraction: 0.6 },
  },
];
