// Which orders make sense for a selection. Pure logic: the order buttons, the keyboard shortcuts
// and the command modes all ask the same function, so a hidden button and a dead key agree.

import { isIndirectWeapon, type WeaponKind } from '../config';

/** Order ids; the HUD button of order `x` has the DOM id `cmd-x`. */
export type OrderId =
  | 'deselect'
  | 'stop'
  | 'pace'
  | 'attack'
  | 'unload'
  | 'unload-at'
  | 'exit'
  | 'group'
  | 'disband'
  | 'column'
  | 'line'
  | 'wedge'
  | 'hold'
  | 'rearm'
  | 'smoke'
  | 'smoke-auto'
  | 'fire'
  | 'fire-smoke'
  | 'fire-light'
  | 'mine'
  | 'dig'
  | 'jam'
  | 'drone-recon'
  | 'drone-fpv';

export const ALL_ORDERS: readonly OrderId[] = [
  'deselect', 'stop', 'pace', 'attack', 'unload', 'unload-at', 'exit', 'group', 'disband',
  'column', 'line', 'wedge', 'hold', 'rearm', 'smoke', 'smoke-auto', 'fire', 'fire-smoke', 'fire-light',
  'mine', 'dig', 'jam', 'drone-recon', 'drone-fpv',
];

/** The parts of a Unit the rules read (so tests can pass plain objects). */
export interface OrderUnit {
  isAir: boolean;
  isInfantry: boolean;
  onMap: boolean;
  groupId: number;
  passengers: ReadonlyArray<unknown>;
  garrison?: number;
  smokeLeft: number;
  /** vehicles with smoke grenades (spec.smoke > 0) */
  hasSmoke?: boolean;
  autoSmoke?: boolean;
  reconDrones: number;
  fpvDrones: number;
  /** engineers: minefields and prepared positions left to make */
  minesLeft?: number;
  worksLeft?: number;
  spec?: { jammer?: unknown };
  weapons: ReadonlyArray<{ spec: { kind: WeaponKind }; ammo: number }>;
}

const hasAmmoWeapon = (u: OrderUnit, pred: (k: WeaponKind) => boolean) => u.weapons.some((w) => w.ammo > 0 && pred(w.spec.kind));

/** Orders that at least one of the (own, on-map) selected units can carry out. */
export function availableOrders(units: ReadonlyArray<OrderUnit>, night = false): Set<OrderId> {
  const out = new Set<OrderId>();
  const sel = units.filter((u) => u.onMap);
  if (sel.length === 0) return out;
  out.add('deselect');
  out.add('stop');
  out.add('pace');
  if (sel.some((u) => u.weapons.some((w) => !isIndirectWeapon(w.spec.kind)))) out.add('attack');
  if (sel.some((u) => u.passengers.length > 0)) {
    out.add('unload');
    out.add('unload-at');
  }
  if (sel.some((u) => (u.garrison ?? -1) >= 0)) out.add('exit');
  const ground = sel.filter((u) => !u.isAir);
  // merging needs 2+ ground units that are not already one whole group
  const sameGroup = ground.length > 0 && ground[0]!.groupId >= 0 && ground.every((u) => u.groupId === ground[0]!.groupId);
  if (ground.length >= 2 && !sameGroup) out.add('group');
  const grouped = sel.some((u) => u.groupId >= 0);
  if (grouped) out.add('disband');
  if (sel.length >= 2 && grouped) {
    out.add('column');
    out.add('line');
    out.add('wedge');
  }
  if (sel.some((u) => u.weapons.length > 0)) out.add('hold');
  if (sel.some((u) => u.isAir)) out.add('rearm');
  if (sel.some((u) => u.smokeLeft > 0)) out.add('smoke');
  if (sel.some((u) => u.hasSmoke ?? u.smokeLeft > 0)) out.add('smoke-auto');
  if (sel.some((u) => hasAmmoWeapon(u, isIndirectWeapon))) out.add('fire');
  if (sel.some((u) => hasAmmoWeapon(u, (k) => k === 'mortar' || k === 'howitzer'))) {
    out.add('fire-smoke');
    if (night) out.add('fire-light');
  }
  if (sel.some((u) => (u.minesLeft ?? 0) > 0)) out.add('mine');
  if (sel.some((u) => (u.worksLeft ?? 0) > 0)) out.add('dig');
  if (sel.some((u) => u.spec?.jammer)) out.add('jam');
  if (sel.some((u) => u.isInfantry && u.reconDrones > 0)) out.add('drone-recon');
  if (sel.some((u) => u.isInfantry && u.fpvDrones > 0)) out.add('drone-fpv');
  return out;
}

/** The order a command mode belongs to (a mode whose order vanished is cancelled). */
export const MODE_ORDER: Readonly<Record<string, OrderId | undefined>> = {
  attackMove: 'attack',
  unloadAt: 'unload-at',
  fireMission: 'fire',
  fireSmoke: 'fire-smoke',
  fireLight: 'fire-light',
  layMines: 'mine',
  digIn: 'dig',
  droneRecon: 'drone-recon',
  droneFpv: 'drone-fpv',
};
