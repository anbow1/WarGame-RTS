// Campaign mission definitions.

import type { MissionDef } from './types';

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
];

export function missionById(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}
