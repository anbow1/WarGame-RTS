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
  { index: 3, id: 'm3-konwoj', title: 'Misja 3: Konwój', available: true },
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
  {
    id: 'm3-konwoj',
    index: 3,
    title: 'Misja 3: Konwój',
    briefing: [
      'Kolumna zaopatrzeniowa z paliwem i amunicją musi przebić się z zachodniego wjazdu Z1 do naszego zgrupowania pod Grabowem. Trasa liczy około 6 kilometrów drogą przez Starą Wieś i okolice Borowej.',
      'Rozpoznanie sygnalizuje rosyjskie zasadzki przeciwpancerne w lasach za Starą Wsią oraz przy Borowej, a także aktywność wrogich dronów FPV. W rejonie przejazdu drogowego przed Grabowem nieprzyjaciel przygotował ogień artylerii.',
      'Prowadź eskortę i drony rozpoznawcze przed kolumną, wstrzymuj konwój przed zagrożeniem i osłaniaj ciężarówki zestawem przeciwlotniczym. Do Grabowa musi dotrzeć co najmniej pięć z ośmiu ciężarówek.',
    ],
    briefingHard: {
      1: 'Rozpoznanie sygnalizuje silne rosyjskie zasadzki z wyrzutniami Kornet i BWP w lasach za Starą Wsią oraz przy Borowej, częste ataki dronów FPV, a także zagrożenie amunicją krążącą Lancet wymierzoną w naszą obronę przeciwlotniczą.',
    },
    debriefWin: 'Konwój z paliwem i amunicją bezpiecznie dotarł pod Grabowo. Oddziały na wschodnim podejściu odzyskały pełną gotowość bojową.',
    debriefLose: 'Zbyt wiele ciężarówek zostało zniszczonych po drodze lub kolumna nie zdążyła na czas. Zgrupowanie pod Grabowem zostało bez zaopatrzenia.',
    playerSide: 0,
    area: { x0: -4096, x1: -100, z0: -3550, z1: -600 },
    convoy: {
      forces: [
        {
          unitsFor: {
            pl: ['jelcz', 'jelcz', 'jelcz', 'jelcz', 'jelcz', 'jelcz', 'jelcz', 'jelcz'],
            nato: ['fmtv', 'fmtv', 'fmtv', 'fmtv', 'fmtv', 'fmtv', 'fmtv', 'fmtv'],
          },
          at: { entry: 0 },
        },
      ],
      cargo: ['fuel', 'ammo', 'fuel', 'ammo', 'fuel', 'ammo', 'fuel', 'ammo'],
      spacing: 30,
      slowScale: 0.45,
      normalScale: 0.85,
      bonusPerExtra: 15,
      route: [
        { site: 'Stara Wieś', dx: -1516, dz: 2254 },
        { site: 'Stara Wieś', dx: -1419, dz: 2187 },
        { site: 'Stara Wieś', dx: -1212, dz: 2160 },
        { site: 'Stara Wieś', dx: -1021, dz: 1970 },
        { site: 'Stara Wieś', dx: -828, dz: 1756 },
        { site: 'Stara Wieś', dx: -648, dz: 1522 },
        { site: 'Stara Wieś', dx: -343, dz: 1239 },
        { site: 'Stara Wieś', dx: -82, dz: 922 },
        { site: 'Stara Wieś', dx: -92, dz: 487 },
        { site: 'Stara Wieś', dx: -100, dz: 110 },
        { site: 'Stara Wieś', dx: 208, dz: 60 },
        { site: 'Stara Wieś', dx: 503, dz: 291 },
        { site: 'Stara Wieś', dx: 810, dz: 371 },
        { site: 'Borowa', dx: -149, dz: -51 },
        { site: 'Borowa', dx: 159, dz: 228 },
        { site: 'Borowa', dx: 177, dz: 439 },
        { site: 'Borowa', dx: 115, dz: 717 },
        { site: 'Grabowo', dx: 320, dz: -399 },
        { site: 'Grabowo', dx: 227, dz: -144 },
        { site: 'Grabowo', dx: 0, dz: 0 },
      ],
      detourRoute: [
        { site: 'Stara Wieś', dx: -1200, dz: 2150 },
        { site: 'Stara Wieś', dx: -450, dz: 1750 },
        { site: 'Grabowo', dx: -950, dz: -450 },
        { site: 'Grabowo', dx: -450, dz: -350 },
        { site: 'Grabowo', dx: -50, dz: 0 },
      ],
      destination: { site: 'Grabowo', dx: 0, dz: 0, radius: 260 },
    },
    player: {
      forces: [
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Stara Wieś', dx: -1280, dz: 2195 }, heading: Math.PI * 0.7 },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Stara Wieś', dx: -1355, dz: 2225 }, heading: Math.PI * 0.7 },
        { role: 'aa', at: { site: 'Stara Wieś', dx: -1480, dz: 2295 }, heading: Math.PI * 0.7 },
      ],
      points: 0,
      income: false,
      roles: ['ifv', 'aa', 'aaTeam', 'supply'],
      minFloor: { ifv: 2, infantry: 2, aa: 1 },
      carryOverAt: { site: 'Stara Wieś', dx: -1360, dz: 2210 },
    },
    enemy: {
      faction: 'ru',
      posture: 'ambush',
      buy: false,
      points: 0,
      defendSites: [],
      forces: [
        // Ambush 1: forest east of Stara Wieś (Kornet ATGM team + RPG infantry squad)
        {
          units: ['ruAtgm'],
          at: { site: 'Stara Wieś', dx: 684, dz: 380 },
          heading: -Math.PI * 0.65,
          ambush: {
            triggerRange: 900,
            holdSeconds: 28,
            retreatStrength: 0.55,
            retreatTo: { site: 'Borowa', dx: 350, dz: -300 },
          },
        },
        {
          units: ['ruInf'],
          at: { site: 'Stara Wieś', dx: 544, dz: 380 },
          heading: -Math.PI * 0.75,
          ambush: {
            triggerRange: 350,
            holdSeconds: 25,
            retreatStrength: 0.6,
            retreatTo: { site: 'Borowa', dx: 350, dz: -300 },
          },
        },
        // Ambush 2: near Borowa (hidden BMP-2M + infantry squad)
        {
          units: ['bmp2m'],
          at: { site: 'Borowa', dx: -110, dz: 760 },
          heading: Math.PI * 0.85,
          ambush: {
            triggerRange: 900,
            holdSeconds: 30,
            retreatStrength: 0.65,
            retreatTo: { site: 'Borowa', dx: 420, dz: 120 },
          },
        },
        {
          units: ['ruInf'],
          at: { site: 'Borowa', dx: -40, dz: 30 },
          heading: -Math.PI * 0.5,
          ambush: {
            triggerRange: 350,
            holdSeconds: 25,
            retreatStrength: 0.6,
            retreatTo: { site: 'Borowa', dx: 420, dz: 120 },
          },
        },
      ],
    },
    objectives: [
      {
        id: 'escort-primary',
        kind: 'escort',
        site: 'Grabowo',
        dx: 0,
        dz: 0,
        radius: 260,
        required: 5,
        label: 'Doprowadź co najmniej 5 ciężarówek do Grabowa',
        primary: true,
      },
      {
        id: 'escort-all',
        kind: 'escort',
        site: 'Grabowo',
        dx: 0,
        dz: 0,
        radius: 260,
        required: 8,
        label: 'Doprowadź wszystkie 8 ciężarówek (premia za każdą ponad 5)',
        primary: false,
      },
    ],
    events: [
      {
        id: 'm3-fpv-4m',
        when: { kind: 'time', seconds: 240 },
        actions: [
          { kind: 'message', text: 'Uwaga! Fala wrogich dronów FPV nadlatuje ze wschodu na konwój!' },
          { kind: 'fpvWave', count: 3, hardCount: 4, from: { site: 'Grabowo', dx: 850, dz: -500 }, preferConvoy: true },
        ],
      },
      {
        id: 'm3-lancet-5m30',
        when: { kind: 'time', seconds: 330 },
        hardOnly: true,
        actions: [
          { kind: 'message', text: 'Ostrzeżenie! Amunicja krążąca Lancet namierza nasz zestaw przeciwlotniczy!' },
          { kind: 'fpvWave', count: 1, from: { site: 'Grabowo', dx: 950, dz: -300 }, lancet: true },
        ],
      },
      {
        id: 'm3-fpv-8m',
        when: { kind: 'time', seconds: 480 },
        actions: [
          { kind: 'message', text: 'Kolejna fala dronów FPV atakuje trasę konwoju!' },
          { kind: 'fpvWave', count: 3, hardCount: 4, from: { site: 'Grabowo', dx: 850, dz: -500 }, preferConvoy: true },
        ],
      },
      {
        id: 'm3-lancet-10m30',
        when: { kind: 'time', seconds: 630 },
        hardOnly: true,
        actions: [
          { kind: 'message', text: 'Kolejny Lancet nadlatuje z kierunku wschodniego!' },
          { kind: 'fpvWave', count: 1, from: { site: 'Grabowo', dx: 950, dz: -300 }, lancet: true },
        ],
      },
      {
        id: 'm3-fpv-12m',
        when: { kind: 'time', seconds: 720 },
        actions: [
          { kind: 'message', text: 'Fala dronów FPV w rejonie konwoju!' },
          { kind: 'fpvWave', count: 4, hardCount: 4, from: { site: 'Grabowo', dx: 850, dz: -500 }, preferConvoy: true },
        ],
      },
      {
        id: 'm3-fpv-16m',
        when: { kind: 'time', seconds: 960 },
        actions: [
          { kind: 'message', text: 'Fala dronów FPV nadciąga ze wschodu!' },
          { kind: 'fpvWave', count: 3, hardCount: 4, from: { site: 'Grabowo', dx: 850, dz: -500 }, preferConvoy: true },
        ],
      },
      {
        id: 'm3-fpv-20m',
        when: { kind: 'time', seconds: 1200 },
        actions: [
          { kind: 'message', text: 'Ostatnia fala dronów FPV na podejściu do Grabowa!' },
          { kind: 'fpvWave', count: 4, hardCount: 4, from: { site: 'Grabowo', dx: 850, dz: -500 }, preferConvoy: true },
        ],
      },
      {
        id: 'm3-bridge-artillery',
        when: { kind: 'distance', to: { site: 'Grabowo', dx: 270, dz: -250 }, maxDist: 420, who: 'convoy' },
        actions: [
          { kind: 'message', text: 'Uwaga! Ostrzał artyleryjski na przejazd drogowy przed Grabowem!' },
          { kind: 'bombardment', weapon: 'howitzer', at: { site: 'Grabowo', dx: 270, dz: -250 }, radius: 150, duration: 40 },
        ],
      },
    ],
    fail: { timeLimit: 1500 },
  },
];

export function missionById(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}
