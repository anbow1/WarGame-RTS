// What the panels say about units, in words: one unit, a whole selection, and the small marks beside
// the unit bar's icons and the map symbols. Shared by the browser and the Godot version.

import { FIELD, type Side } from '../config';
import { RANK_NAME } from '../sim/experience';
import { usesFuel } from '../sim/fuel';
import { composition, FORMATION_LABEL } from '../sim/groups';
import { isJamming } from '../sim/jamming';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { unitOpticsLabel } from './rangeDisplay';

export interface Detail {
  title: string;
  /** the line under the title */
  small: string;
  /** weapons, fuel, sights and what else it carries */
  lines: string[];
}

export function jamState(sim: Sim, u: Unit): string {
  return isJamming(sim, u) ? 'zakłóca' : !u.jamOn ? 'zakłócanie wyłączone' : u.moving ? 'maszt złożony' : 'rozstawia maszt';
}

/** Everything the player may know of one unit; of an enemy only what can be seen. */
export function unitDetail(sim: Sim, u: Unit, own: boolean): Detail {
  const st: string[] = [];
  if (own && u.rank > 0) st.push(RANK_NAME[u.rank]);
  if (u.immobilized) st.push('unieruchomiony');
  if (u.gunDamaged) st.push('uszkodzone uzbrojenie');
  if (u.burning > 0) st.push('pożar');
  if (u.isInfantry && u.suppression > 0.7) st.push('przygwożdżona');
  if (u.garrison >= 0) st.push('W budynku');
  if (u.dugIn) st.push('okopany');
  if (u.holdFire) st.push('ogień wstrzymany');
  if (u.rearmLeft > 0) st.push(`uzbrajanie ${Math.ceil(u.rearmLeft)} s`);
  if (own && u.spec.smoke) st.push(`dym: ${u.smokeLeft}`);
  if (own && u.spec.supply) st.push(`zapas amunicji: ${Math.round((u.supplyLeft / u.spec.supply) * 100)}%`);
  if (own && u.cargo) st.push(`ładunek: ${u.cargo === 'fuel' ? 'paliwo' : 'amunicja'}`);
  const job = u.orders[0]?.kind;
  if (own && job === 'fire') st.push('ostrzał');
  if (own && (job === 'mine' || job === 'dig')) {
    const of = job === 'mine' ? FIELD.layS : FIELD.digS;
    st.push(`${job === 'mine' ? 'stawia miny' : 'buduje stanowisko'}${u.workT > 0 ? ` ${Math.min(99, Math.round((u.workT / of) * 100))}%` : ''}`);
  }
  if (own && u.spec.jammer) st.push(jamState(sim, u));
  const strength = u.isInfantry ? `${u.men}/${u.spec.hp} żołnierzy` : `${Math.round(u.strength() * 100)}%`;
  const g = u.groupId >= 0 ? sim.groups.get(u.groupId) : undefined;
  const speed = Math.round(Math.abs(u.speed) * 3.6);
  const lines: string[] = [];
  if (own) {
    for (const w of u.weapons) lines.push(`${w.spec.name}: ${w.spec.ammo >= 9999 ? '—' : w.ammo}`);
    if (u.pods) lines.push(`${u.pods.spec.name}: ${u.pods.ammo}`);
    if (usesFuel(u)) lines.push(`Paliwo: ${Math.round(u.fuel * 100)}%`);
    lines.push(unitOpticsLabel(u.spec, sim.wx));
    if (u.spec.aps) lines.push(`ASOP: ${u.apsLeft}`);
    if (u.spec.engineer) lines.push(`Pola minowe [Y]: ${u.minesLeft}`, `Stanowiska z worków [⇧Y]: ${u.worksLeft}`, `Naprawia stojące pojazdy do ${FIELD.repairM} m, zdejmuje miny`);
    else if (u.spec.jammer) lines.push(`Zakłóca drony do ${u.spec.jammer.radius} m (na postoju)`);
    else if (u.isInfantry) lines.push(`Dron rozpoznawczy [I]: ${u.reconDrones}`, `Dron FPV [L]: ${u.fpvDrones}`);
  }
  if (u.passengers.length) lines.push(`Desant: ${u.passengers.length} drużyn${u.passengers.length > 1 ? 'y' : 'a'}`);
  return {
    title: `${u.spec.name}${own ? '' : ' (nieprzyjaciel)'}`,
    small: `${strength} · ${speed} km/h${g ? ` · ${g.name}` : ''}${st.length ? ` · ${st.join(', ')}` : ''}`,
    lines,
  };
}

/** The selection as a whole: own units, or a single enemy looked at. */
export function selectionDetail(sim: Sim, side: Side, sel: readonly Unit[], enemy: Unit | undefined): Detail | null {
  if (sel.length === 0) return enemy ? unitDetail(sim, enemy, enemy.side === side) : null;
  if (sel.length === 1) return unitDetail(sim, sel[0]!, true);
  const groups = new Set(sel.map((u) => u.groupId));
  const g = groups.size === 1 ? sim.groups.get([...groups][0]!) : undefined;
  return g
    ? { title: `${g.name} — szyk: ${FORMATION_LABEL[g.formation]}`, small: composition(sim, g), lines: [] }
    : { title: `${sel.length} jednostek`, small: '', lines: [] };
}

/** Beside the icon in the unit bar: in a building, passengers, out of ammunition, firing, moving. */
export function barMark(u: Unit, time: number): string {
  let m = '';
  if (u.garrison >= 0) m += '⌂';
  if (u.passengers.length > 0) m += `+${u.passengers.length}`;
  const armed = u.weapons.filter((w) => w.spec.ammo < 9999);
  if (armed.length > 0 && armed.every((w) => w.ammo <= 0)) m += ' ∅';
  else if (time - u.firedAt < 2) m += ' ✸';
  else if (u.moving) m += ' ▶';
  return m.trim();
}

/** Beside an own unit's map symbol: passengers, fire held, tracks gone, rearming, pinned down. */
export function signMark(u: Unit): string {
  if (u.haul) return u.haul.points > 0 ? `+${Math.round(u.haul.points)} PD` : '';
  let tag = '';
  if (u.passengers.length > 0) tag += `+${u.passengers.length}`;
  if (u.holdFire) tag += ' ⏸';
  if (u.immobilized) tag += ' ⚙';
  if (u.isAir && u.rearmLeft > 0) tag += ' ⛽';
  if (u.isInfantry && u.suppression > 0.7) tag += ' ↓';
  return tag.trim();
}
