// Bottom unit bar: one compact icon per own on-map unit (APP-6 style symbol, short name, health
// bar, state mark). Tap selects, Shift/Ctrl adds or removes, double tap selects the whole type,
// a second tap on the lone selected unit or a long press centres the camera. Elements are reused;
// only changed values touch the DOM.

import type { UnitClass } from '../config';
import { RANK_NAME, type Rank } from '../sim/experience';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { RtsCamera } from './camera';
import type { Controls } from './controls';

export const CLASS_ORDER: readonly UnitClass[] = ['tank', 'ifv', 'infantry', 'truck', 'supply', 'ew', 'aa', 'mortar', 'artillery', 'heli'];

export interface BarUnit {
  id: number;
  key: string;
  cls: UnitClass;
}

/** Sorted by class, then type, then id: units of one type sit next to each other. */
export function sortBarUnits<T extends BarUnit>(units: ReadonlyArray<T>): T[] {
  const rank = (c: UnitClass) => {
    const i = CLASS_ORDER.indexOf(c);
    return i < 0 ? CLASS_ORDER.length : i;
  };
  return [...units].sort((a, b) => rank(a.cls) - rank(b.cls) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || a.id - b.id);
}

/** Bar entries for the sorted units; `startsType` marks the first icon of each type (for a gap). */
export function barEntries<T extends BarUnit>(units: ReadonlyArray<T>): { unit: T; startsType: boolean }[] {
  return sortBarUnits(units).map((unit, i, arr) => ({ unit, startsType: i > 0 && arr[i - 1]!.key !== unit.key }));
}

/** Ids of every unit of the same type as `id` (double tap). */
export function sameTypeIds(units: ReadonlyArray<BarUnit>, id: number): number[] {
  const u = units.find((x) => x.id === id);
  return u ? units.filter((x) => x.key === u.key).map((x) => x.id) : [];
}

export type TapAction = { kind: 'select'; ids: number[] } | { kind: 'toggle'; id: number } | { kind: 'centre'; id: number };

/** What a tap on icon `id` does. `lastTap` is the previous tap (same icon within the window = double). */
export function resolveBarTap(
  units: ReadonlyArray<BarUnit>,
  selected: ReadonlySet<number>,
  id: number,
  mods: { add: boolean },
  lastTap: { id: number; time: number } | null,
  now: number,
  doubleMs = 350,
): TapAction {
  if (mods.add) return { kind: 'toggle', id };
  if (lastTap && lastTap.id === id && now - lastTap.time < doubleMs) return { kind: 'select', ids: sameTypeIds(units, id) };
  if (selected.size === 1 && selected.has(id)) return { kind: 'centre', id };
  return { kind: 'select', ids: [id] };
}

// APP-6-like symbols, drawn in a 26x18 box (same shapes as the map markers)
const SYMBOL: Record<UnitClass, string> = {
  tank: '<ellipse cx="13" cy="9" rx="5.2" ry="3.2"/>',
  ifv: '<ellipse cx="13" cy="9" rx="5.2" ry="3.2"/><path d="M8 5L18 13M18 5L8 13"/>',
  infantry: '<path d="M8 5L18 13M18 5L8 13"/>',
  truck: '<path d="M8 8.5H18"/><circle cx="10.5" cy="11.5" r="1.8"/><circle cx="15.5" cy="11.5" r="1.8"/>',
  aa: '<path d="M8 12A5 5 0 0 1 18 12"/>',
  mortar: '<path d="M13 13V4.5M11 7L13 4.5L15 7"/><circle cx="13" cy="12.5" r="1.8"/>',
  artillery: '<circle cx="13" cy="9" r="2.6" fill="#0c2a44"/>',
  ew: '<path d="M13 14V7M10 14H16"/><path d="M9.8 8.2A4.2 4.2 0 0 1 9.8 3.4M16.2 8.2A4.2 4.2 0 0 0 16.2 3.4M7.6 9.6A7 7 0 0 1 7.6 2M18.4 9.6A7 7 0 0 0 18.4 2"/>',
  supply: '<path d="M8 12.5H18M11.5 11V6.5L13 4.5L14.5 6.5V11Z"/>',
  heli: '<path d="M8 5L18 13V5L8 13Z"/>',
};

/** Gold chevrons of an experienced unit (one) or a veteran one (two); empty for a fresh one. */
export function rankSvg(rank: Rank): string {
  if (rank === 0) return '';
  const h = rank * 4 + 3;
  const paths = Array.from({ length: rank }, (_, i) => `<path d="M1.5 ${4.5 + i * 4}L6 ${1.5 + i * 4}L10.5 ${4.5 + i * 4}"/>`).join('');
  return `<svg viewBox="0 0 12 ${h}" width="12" height="${h}" role="img" aria-label="${RANK_NAME[rank]}" fill="none" stroke-linejoin="round"><g stroke="#1d1a12" stroke-width="3">${paths}</g><g stroke="#ffd24a" stroke-width="1.7">${paths}</g></svg>`;
}

function symbolSvg(cls: UnitClass): string {
  return `<svg viewBox="0 0 26 18" width="34" height="24" aria-hidden="true"><rect x="0.8" y="0.8" width="24.4" height="16.4" fill="rgba(128,200,255,0.9)" stroke="#0c2a44" stroke-width="1.4"/><g fill="none" stroke="#0c2a44" stroke-width="1.3">${SYMBOL[cls]}</g></svg>`;
}

interface Item {
  el: HTMLButtonElement;
  state: HTMLElement;
  fill: HTMLElement;
  sel: boolean;
  hp: number;
  stateText: string;
  gap: boolean;
}

const UPDATE_MS = 250;
const LONG_PRESS_MS = 500;

export class UnitBar {
  private readonly items = new Map<number, Item>();
  private order = '';
  private lastUpdate = -1e9;
  private lastTap: { id: number; time: number } | null = null;
  private press: { id: number; pointerId: number; x: number; y: number; fired: boolean; timer: number } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly sim: Sim,
    private readonly controls: Controls,
    private readonly cam: RtsCamera,
  ) {
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    root.addEventListener('pointerup', (e) => this.up(e));
    root.addEventListener('pointercancel', () => this.cancelPress());
  }

  private ownUnits(): Unit[] {
    const side = this.controls.side;
    return this.sim.unitList.filter((u) => u.onMap && u.side === side && !u.aiControlled);
  }

  /** Throttled to a few times a second; `force` after a selection change. */
  update(now: number, force = false): void {
    if (!force && now - this.lastUpdate < UPDATE_MS) return;
    this.lastUpdate = now;
    const units = this.ownUnits();
    const entries = barEntries(units.map((u) => ({ id: u.id, key: u.key as string, cls: u.spec.cls, u })));
    const orderKey = entries.map((e) => `${e.unit.id}${e.startsType ? 'g' : ''}`).join(',');
    const live = new Set<number>();
    for (const e of entries) live.add(e.unit.id);
    for (const [id, it] of this.items) {
      if (!live.has(id)) {
        it.el.remove();
        this.items.delete(id);
      }
    }
    for (const e of entries) if (!this.items.has(e.unit.id)) this.items.set(e.unit.id, this.makeItem(e.unit.u));
    if (orderKey !== this.order) {
      this.order = orderKey;
      this.root.replaceChildren(...entries.map((e) => this.items.get(e.unit.id)!.el));
    }
    const selected = this.controls.selected;
    const t = this.sim.time;
    for (const e of entries) {
      const u = e.unit.u;
      const it = this.items.get(u.id)!;
      const sel = selected.has(u.id);
      if (sel !== it.sel) {
        it.sel = sel;
        it.el.classList.toggle('sel', sel);
        it.el.setAttribute('aria-pressed', String(sel));
      }
      if (e.startsType !== it.gap) {
        it.gap = e.startsType;
        it.el.classList.toggle('gap', e.startsType);
      }
      const s = Math.round(u.strength() * 20) / 20;
      if (s !== it.hp) {
        it.hp = s;
        it.fill.style.width = `${s * 100}%`;
        it.fill.style.background = s > 0.6 ? '#7ee07e' : s > 0.3 ? '#e8c84a' : '#e85a4a';
      }
      const text = this.stateMark(u, t);
      if (text !== it.stateText) {
        it.stateText = text;
        it.state.textContent = text;
        it.el.title = u.garrison >= 0 ? `${u.spec.name} — W budynku` : u.spec.name;
      }
    }
  }

  /** A small mark: out of ammo, firing, moving, passengers, garrisoned. */
  private stateMark(u: Unit, t: number): string {
    let m = '';
    if (u.garrison >= 0) m += '⌂';
    if (u.passengers.length > 0) m += `+${u.passengers.length}`;
    const armed = u.weapons.filter((w) => w.spec.ammo < 9999);
    if (armed.length > 0 && armed.every((w) => w.ammo <= 0)) m += ' ∅';
    else if (t - u.firedAt < 2) m += ' ✸';
    else if (u.moving) m += ' ▶';
    return m.trim();
  }

  private makeItem(u: Unit): Item {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'ub-item';
    el.dataset.id = String(u.id);
    el.title = u.spec.name;
    const state = document.createElement('span');
    state.className = 'ub-state';
    const name = document.createElement('span');
    name.className = 'ub-name';
    name.textContent = u.spec.short;
    const bar = document.createElement('i');
    bar.className = 'ub-hp';
    const fill = document.createElement('b');
    bar.append(fill);
    el.insertAdjacentHTML('afterbegin', symbolSvg(u.spec.cls));
    el.append(state, name, bar);
    if (u.rank > 0) {
      const rank = document.createElement('span');
      rank.className = 'ub-rank';
      rank.innerHTML = rankSvg(u.rank);
      el.append(rank);
    }
    return { el, state, fill, sel: false, hp: -1, stateText: '', gap: false };
  }

  // --- input -------------------------------------------------------------------------------------

  private itemId(e: Event): number | null {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('.ub-item');
    return el ? Number(el.dataset.id) : null;
  }

  private cancelPress(): void {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const id = this.itemId(e);
    if (id === null) return;
    this.cancelPress();
    const press = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, fired: false, timer: 0 };
    if (e.pointerType !== 'mouse') {
      press.timer = window.setTimeout(() => {
        press.fired = true;
        navigator.vibrate?.(25);
        this.centre(id);
      }, LONG_PRESS_MS);
    }
    this.press = press;
  }

  private move(e: PointerEvent): void {
    const p = this.press;
    if (p && e.pointerId === p.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) this.cancelPress();
  }

  private up(e: PointerEvent): void {
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return;
    this.cancelPress();
    if (p.fired) return;
    const id = this.itemId(e);
    if (id !== p.id) return;
    const now = performance.now();
    const units = this.ownUnits().map((u) => ({ id: u.id, key: u.key as string, cls: u.spec.cls }));
    const action = resolveBarTap(units, this.controls.selected, id, { add: e.shiftKey || e.ctrlKey || e.metaKey }, this.lastTap, now);
    this.lastTap = action.kind === 'select' && action.ids.length > 1 ? null : { id, time: now };
    if (action.kind === 'select') this.controls.select(action.ids);
    else if (action.kind === 'toggle') {
      if (this.controls.selected.has(id)) this.controls.selected.delete(id);
      else this.controls.select([id], true);
    } else this.centre(id);
    this.update(now, true);
  }

  private centre(id: number): void {
    const u = this.sim.units.get(id);
    if (u && u.onMap) this.cam.lookAt(u.x, u.z);
  }
}
