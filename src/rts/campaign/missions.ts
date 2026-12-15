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
  { index: 4, id: 'm4-magazyny', title: 'Misja 4: Rajdy na magazyny', available: true },
  { index: 5, id: 'm5-okrazenie', title: 'Misja 5: Okrążenie', available: true },
  { index: 6, id: 'm6-kociol', title: 'Misja 6: Likwidacja kotła', available: true },
  { index: 7, id: 'm7-mostki', title: 'Misja 7: Mostki', available: true },
];

/** Mission 7: the road bridge (map bridge 0) nearest the centre of Mostki; also the target of the relief waves. */
const M7_BRIDGE = { site: 'Mostki', dx: -14, dz: -7 } as const;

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
  {
    id: 'm4-magazyny',
    index: 4,
    title: 'Misja 4: Rajdy na magazyny',
    briefing: [
      'Nieprzyjaciel zaopatruje swoje wojska na zachodnim brzegu z dwóch głównych magazynów: składu amunicji pod Rudnikiem na północy oraz składu paliwa pod Borową na południu. Przy moście w Mostkach znajduje się także mniejszy skład przyfrontowy.',
      'Oba główne składy są chronione przez piechotę, wozy BMP-2M oraz obronę przeciwlotniczą: zestaw Pancyr-S1 pod Rudnikiem i zespół MANPADS Wierba pod Borową. Między magazynami krąży patrol wroga, a po alarmie z głębi ruszy odwód pancerny z czołgiem T-72B3M.',
      'Najpierw przeprowadź rozpoznanie dronem, zniszcz obronę przeciwlotniczą i osłonę z bezpiecznego dystansu, a potem uderz na składy. Masz dwa przeloty śmigłowców AH-64E Apache na żądanie — użyj ich rozważnie i dopiero po uciszeniu obrony przeciwlotniczej. Każdy zniszczony główny magazyn trwale osłabi zapasy wroga w kolejnych misjach.',
    ],
    briefingHard: {
      1: 'Oba główne składy są chronione przez piechotę, wozy BMP-2M oraz obronę przeciwlotniczą: zestaw Pancyr-S1 pod Rudnikiem i zespół MANPADS Wierba pod Borową. Między magazynami krąży patrol wroga, a po alarmie ruszy silny odwód z dwoma czołgami T-72B3M i wozem BMP-2M.',
    },
    debriefWin: 'Magazyny zaopatrzenia wroga zostały zniszczone. Siły nieprzyjaciela na zachodnim brzegu straciły zaplecze amunicyjne i paliwowe przed dalszym natarciem.',
    debriefLose: 'Nie udało się zniszczyć żadnego głównego magazynu w wyznaczonym czasie lub grupa rajdowa poniosła zbyt ciężkie straty.',
    playerSide: 0,
    area: { x0: -4096, x1: 350, z0: -3400, z1: 3400 },
    player: {
      forces: [
        // Fast group 1 (north)
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Lipnik', dx: -650, dz: -180 }, heading: Math.PI / 2 },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Lipnik', dx: -650, dz: -230 }, heading: Math.PI / 2 },
        { role: 'aa', at: { site: 'Lipnik', dx: -600, dz: -205 }, heading: Math.PI / 2 },
        // Fast group 2 (south)
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Lipnik', dx: -650, dz: -370 }, heading: Math.PI / 2 },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Lipnik', dx: -650, dz: -420 }, heading: Math.PI / 2 },
        { role: 'aa', at: { site: 'Lipnik', dx: -600, dz: -395 }, heading: Math.PI / 2 },
        // Spike ATGM / Javelin team carried in light truck
        {
          unitsFor: { pl: ['jelcz'], nato: ['fmtv'] },
          passengersFor: { pl: ['plInf'], nato: ['usInf'] },
          at: { site: 'Lipnik', dx: -690, dz: -300 },
          heading: Math.PI / 2,
        },
      ],
      points: 0,
      income: false,
      roles: ['ifv', 'aa', 'aaTeam', 'supply', 'truck'],
      minFloor: { ifv: 4, infantry: 5, aa: 2, truck: 1 },
      carryOverAt: { site: 'Lipnik', dx: -650, dz: -300 },
    },
    support: {
      air: { kind: 'apache', uses: 2, hardUses: 2, cooldown: 120 },
    },
    depots: [
      {
        id: 'rudnik-ammo',
        kind: 'ammo',
        at: { site: 'Rudnik', dx: 850, dz: -300 },
        hp: 280,
        label: 'Magazyn amunicji pod Rudnikiem',
        campaignSupply: true,
      },
      {
        id: 'borowa-fuel',
        kind: 'fuel',
        at: { site: 'Borowa', dx: 100, dz: 350 },
        hp: 380,
        label: 'Skład paliwa pod Borową',
        campaignSupply: true,
      },
      {
        id: 'mostki-cache',
        kind: 'ammo',
        at: { site: 'Mostki', dx: -260, dz: 60 },
        hp: 50,
        label: 'Skład przy moście w Mostkach',
      },
    ],
    enemy: {
      faction: 'ru',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
      forces: [
        // Rudnik depot guards (screen the southern approach on flat open ground)
        { units: ['bmp2m'], at: { site: 'Rudnik', dx: 780, dz: -360 }, heading: Math.PI },
        { units: ['pancyr'], at: { site: 'Rudnik', dx: 850, dz: -240 }, heading: Math.PI },
        // Borowa depot guards (screen the northern approach)
        { units: ['bmp2m'], at: { site: 'Borowa', dx: 0, dz: 390 }, heading: 0 },
        { units: ['ruAaInf'], at: { site: 'Borowa', dx: 150, dz: 310 }, heading: 0 },
        // Mostki cache guard
        { units: ['ruInf'], at: { site: 'Mostki', dx: -300, dz: 30 }, heading: -Math.PI / 2 },
        // Patrol looping along road between Rudnik and Borowa
        {
          units: ['bmp2m'],
          at: { site: 'Kamionka', dx: 250, dz: 100 },
          heading: -Math.PI,
          spacing: 35,
          patrol: {
            route: [
              { site: 'Grabowo', dx: 100, dz: 0 },
              { site: 'Borowa', dx: 100, dz: 460 },
              { site: 'Grabowo', dx: 100, dz: 0 },
              { site: 'Kamionka', dx: 250, dz: 100 },
              { site: 'Rudnik', dx: 850, dz: -450 },
              { site: 'Kamionka', dx: 250, dz: 100 },
            ],
            divertOnAlarm: false,
          },
        },
        // Reserve stationed on west bank south of Mostki (clear of bridge bottlenecks and the Kamionka-Grabowo road)
        { units: ['t72b3m'], at: { site: 'Mostki', dx: -120, dz: -420 }, heading: -Math.PI / 2, reserve: { delay: 300 } },
      ],
      hardForces: [
        {
          units: ['bmp2m'],
          at: { site: 'Kamionka', dx: 300, dz: 140 },
          heading: -Math.PI,
          spacing: 35,
          patrol: {
            route: [
              { site: 'Grabowo', dx: 100, dz: 0 },
              { site: 'Borowa', dx: 100, dz: 460 },
              { site: 'Grabowo', dx: 100, dz: 0 },
              { site: 'Kamionka', dx: 250, dz: 100 },
              { site: 'Rudnik', dx: 850, dz: -450 },
              { site: 'Kamionka', dx: 250, dz: 100 },
            ],
            divertOnAlarm: false,
          },
        },
        { units: ['t72b3m'], at: { site: 'Mostki', dx: -160, dz: -400 }, heading: -Math.PI / 2, reserve: { delay: 300 } },
        { units: ['bmp2m'], at: { site: 'Mostki', dx: -160, dz: -480 }, heading: -Math.PI / 2, reserve: { delay: 300 } },
      ],
    },
    objectives: [
      {
        id: 'destroy-main',
        kind: 'destroy',
        depots: ['rudnik-ammo', 'borowa-fuel'],
        required: 1,
        winAtTimeout: true,
        label: 'Zniszcz magazyny pod Rudnikiem i Borową',
        primary: true,
      },
      {
        id: 'destroy-both',
        kind: 'destroy',
        depots: ['rudnik-ammo', 'borowa-fuel'],
        label: 'Zniszcz oba główne magazyny',
        primary: false,
      },
      {
        id: 'destroy-mostki',
        kind: 'destroy',
        depots: ['mostki-cache'],
        label: 'Zniszcz skład przy moście w Mostkach',
        primary: false,
      },
    ],
    fail: { timeLimit: 1500, maxLossFraction: 0.6 },
  },
  {
    id: 'm5-okrazenie',
    index: 5,
    title: 'Misja 5: Okrążenie',
    briefing: [
      'Główne siły nieprzyjaciela na zachodnim brzegu utrzymują się między Lipnikiem a Mostkami, korzystając z zaopatrzenia przez dwa węzły drogowe: Kamionkę na północy oraz Grabowo na południu.',
      'Zdobądź oba węzły i utrzymaj je jednocześnie przez 10 minut, aby zamknąć kocioł. Po utracie pierwszego z węzłów wróg wyprowadzi kontratak pancerno-zmechanizowany ze środka ugrupowania.',
      'Prowadź natarcie obiema grupami bojowymi równolegle z zachodnich wjazdów, przejdź do ciasnej obrony po zajęciu węzłów i nie pozwól na rozbicie żadnego z zgrupowań.',
    ],
    briefingHard: {
      1: 'Zdobądź oba węzły i utrzymaj je jednocześnie przez 10 minut, aby zamknąć kocioł. Oba węzły obsadzono dodatkowymi zespołami ppk Kornet, a po upadku pierwszego węzła ze środka ruszy silniejszy kontratak z dodatkowymi czołgami T-90M i wozami BMP-3.',
    },
    debriefWin: 'Kamionka i Grabowo pozostały w naszych rękach. Kocioł między Lipnikiem a Mostkami został zamknięty, a siły wroga straciły łączność z zapleczem.',
    debriefLose: 'Nie udało się zamknąć kotła w wyznaczonym czasie, nieprzyjaciel odbił jeden z węzłów lub któreś ze zgrupowań zostało rozbite.',
    playerSide: 0,
    area: { x0: -4096, x1: 250, z0: -2200, z1: 2200 },
    player: {
      forces: [
        // North battle group from entry Z2 (z = +1200)
        { pkgFor: { pl: 'p-tank', nato: 'n-tank' }, at: { entry: 1, offset: 0 }, group: 'north' },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { entry: 1, offset: 110 }, group: 'north' },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { entry: 1, offset: 160 }, group: 'north' },
        { role: 'aa', at: { entry: 1, offset: 210 }, group: 'north' },
        // South battle group from entry Z1 (z = -1200)
        { pkgFor: { pl: 'p-tank2', nato: 'n-tank' }, at: { entry: 0, offset: 0 }, group: 'south' },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { entry: 0, offset: 110 }, group: 'south' },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { entry: 0, offset: 160 }, group: 'south' },
        { pkgFor: { pl: 'p-mortar', nato: 'n-mortar' }, at: { entry: 0, offset: 210 }, group: 'south' },
      ],
      points: 0,
      income: true,
      incomeScale: 0.5,
      roles: ['tank', 'ifv', 'aa', 'aaTeam', 'mortar', 'supply', 'truck'],
      minFloor: { tank: 6, ifv: 4, infantry: 4, aa: 1, mortar: 2 },
      carryOverAt: { site: 'Lipnik', dx: -650, dz: -300 },
      groupAnchors: {
        north: { entry: 1 },
        south: { entry: 0 },
      },
      groupNames: {
        north: 'Północ',
        south: 'Południe',
      },
    },
    enemy: {
      faction: 'ru',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Kamionka', 'Grabowo'],
      matchStrength: 1.5,
      forces: [
        // Kamionka node defenders
        { units: ['ruInf'], at: { site: 'Kamionka', dx: 0, dz: 0 }, heading: -Math.PI / 2 },
        { units: ['bmp2m'], at: { site: 'Kamionka', dx: 40, dz: -50 }, heading: -Math.PI / 2 },
        { units: ['ruAtgm'], at: { site: 'Kamionka', dx: 10, dz: 60 }, heading: -Math.PI / 2 },
        // Grabowo node defenders
        { units: ['ruInf'], at: { site: 'Grabowo', dx: 0, dz: 0 }, heading: -Math.PI / 2 },
        { units: ['bmp2m'], at: { site: 'Grabowo', dx: -60, dz: 50 }, heading: -Math.PI / 2 },
        { units: ['ruAtgm'], at: { site: 'Grabowo', dx: 40, dz: -40 }, heading: -Math.PI / 2 },
        // Pocket centre: counter-attack group (triggered on first node capture)
        {
          units: ['t72b3m'],
          at: { site: 'Mostki', dx: -520, dz: -70 },
          heading: -Math.PI / 2,
          counterattack: { sites: ['Kamionka', 'Grabowo'], delay: 75, hardDelay: 45 },
        },
        {
          units: ['t90m'],
          at: { site: 'Mostki', dx: -520, dz: 70 },
          heading: -Math.PI / 2,
          counterattack: { sites: ['Kamionka', 'Grabowo'], delay: 75, hardDelay: 45 },
        },
        {
          units: ['bmp3'],
          at: { site: 'Mostki', dx: -580, dz: 110 },
          heading: -Math.PI / 2,
          counterattack: { sites: ['Kamionka', 'Grabowo'], delay: 75, hardDelay: 45 },
        },
        // Pocket centre: garrison staying inside the pocket
        { units: ['bmp2m'], at: { site: 'Mostki', dx: -580, dz: -110 }, heading: -Math.PI / 2 },
        { units: ['bmp2m'], at: { site: 'Mostki', dx: -400, dz: -160 }, heading: -Math.PI / 2 },
        { units: ['bmp3'], at: { site: 'Mostki', dx: -400, dz: 160 }, heading: -Math.PI / 2 },
        { units: ['msta'], at: { site: 'Mostki', dx: -320, dz: -120 }, heading: -Math.PI / 2 },
        { units: ['msta'], at: { site: 'Mostki', dx: -320, dz: 120 }, heading: -Math.PI / 2 },
      ],
      hardForces: [
        {
          units: ['t90m'],
          at: { site: 'Mostki', dx: -470, dz: 0 },
          heading: -Math.PI / 2,
          counterattack: { sites: ['Kamionka', 'Grabowo'], delay: 75, hardDelay: 45 },
        },
        {
          units: ['bmp3'],
          at: { site: 'Mostki', dx: -560, dz: 0 },
          heading: -Math.PI / 2,
          counterattack: { sites: ['Kamionka', 'Grabowo'], delay: 75, hardDelay: 45 },
        },
        { units: ['ruAtgm'], at: { site: 'Kamionka', dx: 60, dz: -50 }, heading: -Math.PI / 2 },
        { units: ['ruAtgm'], at: { site: 'Grabowo', dx: 60, dz: 50 }, heading: -Math.PI / 2 },
      ],
    },
    pocket: {
      at: { site: 'Mostki', dx: -450, dz: 0 },
      radius: 900,
      cutWhenHeld: ['Kamionka', 'Grabowo'],
    },
    objectives: [
      { id: 'capture-kamionka', kind: 'capture', site: 'Kamionka', label: 'Zdobądź Kamionkę', primary: true },
      { id: 'capture-grabowo', kind: 'capture', site: 'Grabowo', label: 'Zdobądź Grabowo', primary: true },
      {
        id: 'encircle-pocket',
        kind: 'encircle',
        sites: ['Kamionka', 'Grabowo'],
        seconds: 600,
        label: 'Utrzymaj oba węzły jednocześnie przez 10 minut',
        primary: true,
      },
      {
        id: 'group-losses',
        kind: 'groupLosses',
        maxFraction: 0.5,
        label: 'Żadne zgrupowanie nie traci więcej niż połowy sił',
        primary: false,
      },
    ],
    fail: {
      timeLimit: 2400,
      recaptureHold: { sites: ['Kamionka', 'Grabowo'], seconds: 180 },
      groupDestroyed: true,
    },
  },
  {
    id: 'm6-kociol',
    index: 6,
    title: 'Misja 6: Likwidacja kotła',
    briefing: [
      'Kocioł między Lipnikiem a Mostkami jest zamknięty. Wróg w środku ma mało paliwa i amunicji, a jego morale spada z każdą minutą odcięcia od zaplecza.',
      'Nieprzyjaciel spróbuje przebić się na wschód, w stronę Mostek: pierwszy raz około 4. minuty, drugi raz około 8. minuty, zawsze na najsłabszy odcinek naszego pierścienia.',
      'Utrzymaj pierścień wokół kotła, ustaw grupę wschodnią na drodze przebicia i prowadź ogień artylerii na rozpoznane cele. Nie pozwól wyrwać się więcej niż czterem jednostkom. Dodatkowo spróbuj wziąć 10 jeńców.',
    ],
    briefingHard: {
      1: 'Nieprzyjaciel w kotle ma więcej sprzętu i zacznie przebijać się wcześniej: około 3,5. i 7. minuty. Utrzymaj pierścień i nie pozwól wyrwać się więcej niż czterem jednostkom.',
    },
    debriefWin: 'Kocioł został zlikwidowany. Wrogie oddziały zostały zniszczone albo złożyły broń, a próby przebicia na wschód zostały powstrzymane.',
    debriefLose: 'Z kotła wyrwało się zbyt wielu nieprzyjaciół albo czas na jego likwidację minął.',
    playerSide: 0,
    area: { x0: -3800, x1: 1300, z0: -1800, z1: 1800 },
    player: {
      forces: [
        // North battle group at Kamionka
        { pkgFor: { pl: 'p-tank', nato: 'n-tank' }, at: { site: 'Kamionka', dx: 60, dz: -80 }, heading: -0.9, group: 'north' },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { site: 'Kamionka', dx: 0, dz: -50 }, heading: -0.9, group: 'north' },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { site: 'Kamionka', dx: -50, dz: -30 }, heading: -0.9, group: 'north' },
        // South battle group at Grabowo
        { pkgFor: { pl: 'p-tank2', nato: 'n-tank' }, at: { site: 'Grabowo', dx: 60, dz: 80 }, heading: -0.7, group: 'south' },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Grabowo', dx: 0, dz: 50 }, heading: -0.7, group: 'south' },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Grabowo', dx: -50, dz: 30 }, heading: -0.7, group: 'south' },
        // East blocking group between the pocket and Mostki (fixed reinforcement, also in campaign)
        {
          unitsFor: { pl: ['m1a2pl', 'm1a2pl'], nato: ['m1a2', 'm1a2'] },
          at: { site: 'Mostki', dx: 330, dz: 0 },
          heading: Math.PI / 2,
          spacing: 45,
          group: 'east',
          fixed: true,
        },
        {
          unitsFor: { pl: ['borsuk'], nato: ['m2a4'] },
          passengersFor: { pl: ['plInf'], nato: ['usInf'] },
          at: { site: 'Mostki', dx: 300, dz: 90 },
          heading: Math.PI / 2,
          group: 'east',
          fixed: true,
        },
        // Artillery behind the western line (fire held from the start)
        {
          unitsFor: { pl: ['krab'], nato: ['paladin'] },
          at: { site: 'Lipnik', dx: -300, dz: -100 },
          heading: Math.PI / 2,
          fixed: true,
        },
        {
          unitsFor: { pl: ['krab'], nato: ['paladin'] },
          at: { site: 'Lipnik', dx: -300, dz: 0 },
          heading: Math.PI / 2,
          fixed: true,
        },
        {
          unitsFor: { pl: ['homar'], nato: ['himars'] },
          at: { site: 'Lipnik', dx: -450, dz: -50 },
          heading: Math.PI / 2,
          fixed: true,
        },
      ],
      points: 0,
      income: false,
      roles: ['tank', 'ifv', 'aa', 'aaTeam', 'mortar', 'supply', 'truck'],
      minFloor: { tank: 4, ifv: 4, infantry: 4, aa: 1 },
      carryOverAt: { site: 'Kamionka', dx: -100, dz: 0 },
      groupAnchors: {
        north: { site: 'Kamionka', dx: -140, dz: -20 },
        south: { site: 'Grabowo', dx: -140, dz: 20 },
      },
      groupNames: {
        north: 'Północ',
        south: 'Południe',
        east: 'Wschód',
      },
    },
    enemy: {
      faction: 'ru',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
      matchStrength: 1.0,
      forces: [
        { units: ['t72b3m', 't72b3m'], at: { site: 'Mostki', dx: -420, dz: 30 }, heading: Math.PI / 2, spacing: 60, group: 'pocket', fuel: 0.25 },
        { units: ['t72b3m'], at: { site: 'Mostki', dx: -250, dz: -150 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -560, dz: -120 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -480, dz: 160 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -300, dz: -40 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -200, dz: 90 }, group: 'pocket' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -240, dz: -90 }, group: 'pocket' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -640, dz: 0 }, group: 'pocket' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -380, dz: 240 }, group: 'pocket' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -120, dz: 0 }, group: 'pocket' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -420, dz: -260 }, group: 'pocket' },
        { units: ['ruAtgm'], at: { site: 'Mostki', dx: -330, dz: 110 }, group: 'pocket' },
        { units: ['ruAtgm'], at: { site: 'Mostki', dx: -330, dz: -120 }, group: 'pocket' },
      ],
      hardForces: [
        { units: ['t72b3m'], at: { site: 'Mostki', dx: -380, dz: -200 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -520, dz: 30 }, heading: Math.PI / 2, group: 'pocket', fuel: 0.25 },
        { units: ['ruAtgm'], at: { site: 'Mostki', dx: -250, dz: 0 }, group: 'pocket' },
      ],
    },
    pocket: {
      at: { site: 'Mostki', dx: -450, dz: 0 },
      radius: 900,
      cutWhenHeld: ['Kamionka', 'Grabowo'],
      startHeld: true,
    },
    morale: { start: 0.85, cutOffScale: 0.7 },
    breakout: {
      group: 'pocket',
      times: [240, 480],
      hardTimes: [210, 420],
      exit: { site: 'Mostki', dx: 1200, dz: 0 },
      ringRadius: 1000,
      escapeRadius: 1300,
    },
    applyEnemySupply: true,
    objectives: [
      { id: 'eliminate-pocket', kind: 'eliminate', group: 'pocket', label: 'Zlikwiduj kocioł', primary: true },
      { id: 'prisoners', kind: 'prisoners', required: 10, label: 'Weź 10 jeńców', primary: false },
    ],
    fail: { maxEscaped: 4, timeLimit: 2400 },
  },
  {
    id: 'm7-mostki',
    index: 7,
    title: 'Misja 7: Mostki',
    briefing: [
      'Kocioł został zlikwidowany, a zachodni brzeg jest nasz. Zostały Mostki: miasto nad rzeką z jedynym mostem, który udźwignie ciężki sprzęt. Kto go trzyma, ten rozstrzygnie dalszy przebieg walk na wschodzie.',
      'Faza pierwsza: w ciągu dwudziestu minut oczyść miasto i zdobądź Mostki. Główne siły wroga, zmotoryzowani strzelcy z BMP-2M i zespół Kornet, bronią przyczółka na zachodnim brzegu. Wschodni brzeg jest na razie pusty. Nie niszcz mostu, bo będzie potrzebny.',
      'Faza druga: wróg rzuci odsiecz ze wschodu, przez Olszyny i Zalesie, w trzech falach (najpierw piechota na BWP, potem czołgi T-90M, na końcu najsilniejszy rzut z Pancyrem i dronami Lancet), a co pięć minut jego haubice Msta-S i wyrzutnie Tornado-S będą bić w most. Utrzymaj Mostki przez dwadzieścia pięć minut i nie pozwól zniszczyć mostu. Na początku fazy drugiej dołączy pluton czołgów K2, Poprad i Narew (u NATO czołgi M1A2 i dwa M-SHORAD), a na żądanie masz dwa przeloty F-16 i jedno uderzenie F-35A. Rzeka jest twoją fosą: broń się z domów zachodniego brzegu, a zestawy przeciwlotnicze ukryj za domami, bo wróg ma pociski Kornet.',
    ],
    briefingHard: {
      1: 'Faza pierwsza: w ciągu dwudziestu minut oczyść miasto i zdobądź Mostki. Rozpoznanie widzi wzmocnione zgrupowanie na zachodnim brzegu: strzelców zmotoryzowanych na dwóch BMP-2M, zespoły Kornet i czołg T-72B3M. Za rzeką wróg zostawił słabą osłonę w domach. Nie niszcz mostu, bo będzie potrzebny.',
      2: 'Faza druga: odsiecz ze wschodu przez Olszyny i Zalesie przyjdzie w trzech silniejszych falach (BWP, czołgi T-90M, a na końcu Pancyr i Lancety), a co pięć minut wróg będzie bił artylerią w most. Utrzymaj Mostki przez dwadzieścia pięć minut i nie daj zniszczyć mostu. Na początku fazy drugiej dołączy pluton czołgów K2, Poprad i Narew (u NATO czołgi M1A2 i dwa M-SHORAD), a na żądanie masz dwa przeloty F-16 i jedno uderzenie F-35A. Rzeka jest twoją fosą: broń się z domów zachodniego brzegu, a zestawy przeciwlotnicze ukryj za domami, bo wróg ma pociski Kornet.',
    },
    debriefWin: 'Mostki zostały utrzymane, a most przetrwał ostrzał i natarcie odsieczy. Nieprzyjaciel wycofał się na wschód, a przeprawa przez rzekę jest otwarta dla naszych wojsk.',
    debriefLose: 'Most został zniszczony, Mostki wpadły w ręce nieprzyjaciela albo czas na wykonanie zadań minął. Przeprawa przez rzekę jest stracona.',
    playerSide: 0,
    area: { x0: -4096, x1: 4096, z0: -2000, z1: 2000 },
    player: {
      forces: [
        { pkgFor: { pl: 'p-tank2', nato: 'n-tank' }, at: { site: 'Mostki', dx: -1450, dz: -40 }, heading: Math.PI / 2, spacing: 35 },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { site: 'Mostki', dx: -1510, dz: -110 }, heading: Math.PI / 2 },
        { pkgFor: { pl: 'p-ifv', nato: 'n-ifv' }, at: { site: 'Mostki', dx: -1510, dz: 30 }, heading: Math.PI / 2 },
        { pkgFor: { pl: 'p-apc', nato: 'n-ifv' }, at: { site: 'Mostki', dx: -1560, dz: -40 }, heading: Math.PI / 2 },
        { pkgFor: { pl: 'p-mortar', nato: 'n-mortar' }, at: { site: 'Mostki', dx: -1650, dz: 40 }, heading: Math.PI / 2 },
        { role: 'supply', at: { site: 'Mostki', dx: -1650, dz: -60 }, heading: Math.PI / 2 },
        // fire support from behind the line (fire held from the start, also in the campaign)
        { unitsFor: { pl: ['krab'], nato: ['paladin'] }, at: { site: 'Mostki', dx: -2600, dz: 0 }, heading: Math.PI / 2, fixed: true },
      ],
      points: 0,
      income: false,
      roles: ['tank', 'ifv', 'aa', 'aaTeam', 'mortar', 'supply', 'truck'],
      minFloor: { tank: 3, ifv: 3, infantry: 3, mortar: 1, supply: 1 },
      carryOverAt: { site: 'Mostki', dx: -1450, dz: 0 },
    },
    enemy: {
      faction: 'ru',
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: ['Mostki'],
      forces: [
        // west bank
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -300, dz: -120 }, heading: Math.PI / 2, group: 'garrison' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -150, dz: 80 }, group: 'garrison' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -350, dz: 140 }, group: 'garrison' },
        { units: ['ruAtgm'], at: { site: 'Mostki', dx: -200, dz: -60 }, group: 'garrison' },
      ],
      hardForces: [
        { units: ['bmp2m'], passengers: ['ruInf'], at: { site: 'Mostki', dx: -250, dz: 90 }, heading: -Math.PI / 2, group: 'garrison' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: -50, dz: -180 }, group: 'garrison' },
        { units: ['t72b3m'], at: { site: 'Mostki', dx: -380, dz: -40 }, heading: -Math.PI / 2, group: 'garrison' },
        // east bank: a rear guard only on the hard difficulty
        { units: ['ruInf'], at: { site: 'Mostki', dx: 130, dz: -100 }, group: 'garrison' },
        { units: ['ruInf'], at: { site: 'Mostki', dx: 180, dz: 190 }, group: 'garrison' },
      ],
    },
    phases: [
      { phase: 1, title: 'Faza 1: Oczyść Mostki', timeLimit: 1200 },
      {
        phase: 2,
        title: 'Faza 2: Utrzymaj most',
        message: 'Odsiecz nieprzyjaciela rusza ze wschodu! Utrzymaj Mostki i most przez 25 minut. Posiłki są w drodze.',
        timeLimit: 1500,
      },
    ],
    bridges: { destructible: true },
    support: {
      air: {
        kind: 'jets',
        cooldown: 150,
        aircraft: [
          { id: 'f16', uses: 2 },
          { id: 'f35', uses: 1 },
        ],
      },
    },
    objectives: [
      { id: 'clear-mostki', kind: 'clear', site: 'Mostki', label: 'Oczyść Mostki z nieprzyjaciela', primary: true, phase: 1 },
      { id: 'capture-mostki', kind: 'capture', site: 'Mostki', label: 'Zdobądź Mostki', primary: true, phase: 1 },
      { id: 'protect-bridge-1', kind: 'protect', bridge: M7_BRIDGE, label: 'Nie niszcz mostu', primary: true, phase: 1 },
      { id: 'hold-mostki', kind: 'hold', site: 'Mostki', seconds: 1500, label: 'Utrzymaj Mostki przez 25 minut', primary: true, phase: 2 },
      { id: 'protect-bridge', kind: 'protect', bridge: M7_BRIDGE, label: 'Most nie może zostać zniszczony', primary: true, phase: 2 },
      {
        id: 'air-kills',
        kind: 'airKills',
        unitKeys: ['narew', 'mshorad'],
        required: 3,
        label: 'Narew lub M-SHORAD zestrzeli co najmniej 3 drony albo samoloty',
        primary: false,
        phase: 2,
      },
    ],
    events: [
      {
        id: 'm7-reinforcements',
        when: { kind: 'phase', phase: 2, delay: 5 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Posiłki wjeżdżają od zachodu: czołgi, Poprad i Narew (NATO: czołgi i M-SHORAD).' },
          {
            kind: 'reinforce',
            forces: [{ pkgFor: { pl: 'p-tank', nato: 'n-tank' }, at: { entry: 0, offset: 0 } }],
            rally: { site: 'Mostki', dx: -420, dz: -70 },
          },
          {
            kind: 'reinforce',
            forces: [
              { pkgFor: { pl: 'p-aa', nato: 'n-aa' }, at: { entry: 1, offset: 0 } },
              { pkgFor: { pl: 'p-aa2', nato: 'n-aa' }, at: { entry: 1, offset: 50 } },
            ],
            rally: { site: 'Mostki', dx: -460, dz: 90 },
          },
        ],
      },
      // relief wave 1: three BMP-2M with infantry (north via Olszyny, south via Zalesie)
      {
        id: 'm7-wave1',
        when: { kind: 'phase', phase: 2, delay: 120 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Pierwsza fala odsieczy: BWP z piechotą wjeżdżają od wschodu, przez Olszyny i Zalesie!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { pkg: 'r-ifv', at: { entry: 0, offset: 0 } },
                { pkg: 'r-ifv', at: { entry: 0, offset: 50 } },
              ],
              route: [{ site: 'Olszyny', dx: -500, dz: 500 }],
              target: M7_BRIDGE,
            },
          },
          {
            kind: 'wave',
            wave: {
              forces: [{ pkg: 'r-ifv', at: { entry: 1, offset: 0 } }],
              hardForces: [{ pkg: 'r-ifv', at: { entry: 1, offset: 50 } }],
              route: [{ site: 'Zalesie', dx: -350, dz: -450 }],
              target: M7_BRIDGE,
            },
          },
        ],
      },
      // relief wave 2: T-90M platoon with BMP-3
      {
        id: 'm7-wave2',
        when: { kind: 'phase', phase: 2, delay: 540 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Druga fala odsieczy: czołgi T-90M z BMP-3 zmierzają do mostu!' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { units: ['t90m', 't90m'], at: { entry: 0, offset: 0 }, spacing: 35 },
                { pkg: 'r-ifv3', at: { entry: 0, offset: 120 } },
              ],
              hardForces: [{ units: ['t90m'], at: { entry: 0, offset: 220 } }],
              route: [{ site: 'Olszyny', dx: -500, dz: 500 }],
              target: M7_BRIDGE,
            },
          },
          {
            kind: 'wave',
            wave: {
              forces: [
                { pkg: 'r-ifv', at: { entry: 1, offset: 0 } },
              ],
              hardForces: [{ pkg: 'r-ifv3', at: { entry: 1, offset: 120 } }],
              route: [{ site: 'Zalesie', dx: -350, dz: -450 }],
              target: M7_BRIDGE,
            },
          },
        ],
      },
      // relief wave 3: the strongest, with Pancyr air defence, followed by Lancet drones
      {
        id: 'm7-wave3',
        when: { kind: 'phase', phase: 2, delay: 960 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Trzecia fala odsieczy: czołgi, BWP i Pancyr! Wróg rzuca wszystko na most.' },
          {
            kind: 'wave',
            wave: {
              forces: [
                { units: ['t90m', 't90m'], at: { entry: 0, offset: 0 }, spacing: 35 },
                { pkg: 'r-aa', at: { entry: 0, offset: 130 } },
                { pkg: 'r-ifv3', at: { entry: 0, offset: 190 } },
              ],
              hardForces: [{ units: ['t90m'], at: { entry: 0, offset: 260 } }],
              route: [{ site: 'Olszyny', dx: -500, dz: 500 }],
              target: M7_BRIDGE,
            },
          },
          {
            kind: 'wave',
            wave: {
              forces: [
                { units: ['t72b3m'], at: { entry: 1, offset: 0 } },
                { pkg: 'r-ifv3', at: { entry: 1, offset: 100 } },
              ],
              hardForces: [{ pkg: 'r-ifv3', at: { entry: 1, offset: 160 } }],
              route: [{ site: 'Zalesie', dx: -350, dz: -450 }],
              target: M7_BRIDGE,
            },
          },
        ],
      },
      {
        id: 'm7-lancet-warning',
        when: { kind: 'phase', phase: 2, delay: 1240 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Uwaga! Amunicja krążąca Lancet namierza nasze zestawy przeciwlotnicze!' },
          { kind: 'fpvWave', count: 2, hardCount: 4, from: { site: 'Mostki', dx: 1700, dz: 150 }, lancet: true },
        ],
      },
      {
        id: 'm7-lancet-2',
        when: { kind: 'phase', phase: 2, delay: 1360 },
        phase: 2,
        actions: [
          { kind: 'message', text: 'Kolejne Lancety nadlatują ze wschodu!' },
          { kind: 'fpvWave', count: 1, hardCount: 3, from: { site: 'Mostki', dx: 1700, dz: -250 }, lancet: true },
        ],
      },
      // artillery on the bridge every five minutes of phase 2 (howitzers, then rocket launchers)
      {
        id: 'm7-arty-warn-1',
        when: { kind: 'phase', phase: 2, delay: 280 },
        phase: 2,
        actions: [{ kind: 'message', text: 'Rozpoznanie: haubice Msta-S biorą most na cel. Ostrzał za 20 sekund, zejdźcie z mostu!' }],
      },
      {
        id: 'm7-arty-1',
        when: { kind: 'phase', phase: 2, delay: 300 },
        phase: 2,
        actions: [{ kind: 'bombardment', weapon: 'howitzer', at: M7_BRIDGE, radius: 80, duration: 100 }],
      },
      {
        id: 'm7-arty-warn-2',
        when: { kind: 'phase', phase: 2, delay: 580 },
        phase: 2,
        actions: [{ kind: 'message', text: 'Ostrzeżenie: wyrzutnie Tornado-S szykują salwę na most. Ostrzał za 20 sekund!' }],
      },
      {
        id: 'm7-arty-2',
        when: { kind: 'phase', phase: 2, delay: 600 },
        phase: 2,
        actions: [{ kind: 'bombardment', weapon: 'mlrs', at: M7_BRIDGE, radius: 120, duration: 30 }],
      },
      {
        id: 'm7-arty-warn-3',
        when: { kind: 'phase', phase: 2, delay: 880 },
        phase: 2,
        actions: [{ kind: 'message', text: 'Rozpoznanie: haubice Msta-S znów biorą most na cel. Ostrzał za 20 sekund!' }],
      },
      {
        id: 'm7-arty-3',
        when: { kind: 'phase', phase: 2, delay: 900 },
        phase: 2,
        actions: [{ kind: 'bombardment', weapon: 'howitzer', at: M7_BRIDGE, radius: 80, duration: 100 }],
      },
      {
        id: 'm7-arty-warn-4',
        when: { kind: 'phase', phase: 2, delay: 1180 },
        phase: 2,
        actions: [{ kind: 'message', text: 'Ostrzeżenie: Tornado-S szykują kolejną salwę na most. Ostrzał za 20 sekund!' }],
      },
      {
        id: 'm7-arty-4',
        when: { kind: 'phase', phase: 2, delay: 1200 },
        phase: 2,
        actions: [{ kind: 'bombardment', weapon: 'mlrs', at: M7_BRIDGE, radius: 120, duration: 30 }],
      },
    ],
    fail: { timeLimit: 2820 },
  },
];

export function missionById(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}
