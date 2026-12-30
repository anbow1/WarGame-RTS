// What the panel of the base shows: its stage, the next one, and what can be built. Shared by the
// browser and the Godot version.

import { BASE, type Side } from '../config';
import { BUILD_KINDS, buildLabel, type BuildKind, countOf, hqOf, limitOf, nextStage, STAGE_NAMES, whyNot } from '../sim/base';
import type { Sim } from '../sim/sim';

const USE: Record<BuildKind, string> = {
  supply: `+${BASE.supplyIncome} PD co 10 s (dowóz), amunicja, paliwo`,
  barracks: 'uzupełnia straty drużyn obok',
  outpost: 'przy zajętym punkcie, widzi daleko',
  nest: 'osłona dla piechoty',
};
export const BUILD_TIP: Record<BuildKind, string> = {
  supply: `Punkt zaopatrzenia: +${BASE.supplyIncome} PD co 10 s, amunicja i paliwo dla jednostek obok. Punkty wozi ciężarówka z krawędzi mapy: utracona przepada z ładunkiem. Kliknij i wskaż teren albo przeciągnij.`,
  barracks: 'Koszary: drużyny stojące obok uzupełniają straty. Kliknij i wskaż teren albo przeciągnij.',
  outpost: `Posterunek przy zajętej miejscowości: +${BASE.outpostIncome} PD co 10 s (wozi je ciężarówka), wieża widzi daleko, wokół można budować.`,
  nest: 'Stanowisko z worków: osłona dla piechoty, bez saperów. Kliknij i wskaż teren albo przeciągnij.',
};
const STAGE_TIP = ['', '', 'wieża, wał, więcej terenu, +3 PD', 'bunkier, warsztat, +6 PD'] as const;

export interface BasePanel {
  stage: string;
  /** the button for the next stage; without a cost there is nothing to order now */
  up: { title: string; note: string; cost: number | null; off: boolean };
  list: { kind: BuildKind; title: string; note: string; cost: number; off: boolean }[];
}

export function basePanel(sim: Sim, side: Side): BasePanel | null {
  if (!sim.bases) return null;
  const hq = hqOf(sim, side);
  const n = nextStage(sim, side);
  const working = hq && !hq.destroyed ? Math.max((hq.upgradeAt ?? 0) - sim.time, (hq.readyAt ?? 0) - sim.time) : 0;
  return {
    stage: !hq || hq.destroyed ? 'zniszczona' : STAGE_NAMES[hq.level ?? 1] ?? '',
    up: n
      ? { title: n.level === 1 ? 'Odbuduj bazę' : `Rozbuduj: ${STAGE_NAMES[n.level]}`, note: n.blocked || STAGE_TIP[n.level]!, cost: n.cost, off: n.blocked !== '' }
      : { title: working > 0 ? `Budowa trwa: ${Math.ceil(working)} s` : 'Baza w pełni rozbudowana', note: '', cost: null, off: true },
    list: BUILD_KINDS.map((kind) => {
      const why = whyNot(sim, side, kind);
      return {
        kind, title: `${buildLabel(kind)} ${countOf(sim, side, kind)}/${limitOf(sim, side, kind)}`,
        note: why === 'limit' ? 'komplet' : why || USE[kind], cost: BASE.buildings[kind].cost, off: why !== '',
      };
    }),
  };
}
