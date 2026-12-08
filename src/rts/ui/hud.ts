// DOM panels: victory and command points, clock and game speed, the reinforcement and air
// support panel, the selection panel with unit cards and command buttons, the message log and
// the minimap (click to look, right-click to send the selection).

import { missionPackages } from '../campaign/mission';
import { buildMissionPanel } from '../campaign/missionUi';
import { missionById } from '../campaign/missions';
import { AIRSTRIKE, ECONOMY, FACTION_SHORT, MAP_HALF_M, MAP_SIZE_M, type Package, type Side } from '../config';
import { airstrikeReadyIn } from '../sim/air';
import { buyPackage } from '../sim/battle';
import { composition, FORMATION_LABEL, type Formation } from '../sim/groups';
import { orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { RtsCamera } from './camera';
import type { Controls } from './controls';

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

const GROUP_LONG_PRESS_MS = 500;

interface Msg {
  text: string;
  time: number;
}

export function shopPackages(sim: Sim, side: Side): Package[] {
  return missionPackages(sim, side);
}

export class Hud {
  private readonly messages: Msg[] = [];
  private readonly minimap: HTMLCanvasElement;
  private readonly mmCtx: CanvasRenderingContext2D;
  private readonly mmBase: HTMLCanvasElement;
  private lastSelectionKey = '';
  private lastShopKey = '';
  private lastMissionKey = '';
  private lastGroupsStructKey = '';
  private groupAddBtn: HTMLButtonElement | null = null;
  private readonly groupButtons = new Map<number, HTMLButtonElement>();
  private groupPressTimer = 0;

  constructor(
    private readonly sim: Sim,
    private readonly controls: Controls,
    private readonly cam: RtsCamera,
    private readonly side: Side,
    groundCanvas: HTMLCanvasElement,
  ) {
    this.minimap = $<HTMLCanvasElement>('minimap');
    this.mmCtx = this.minimap.getContext('2d')!;
    this.mmBase = document.createElement('canvas');
    this.mmBase.width = this.minimap.width;
    this.mmBase.height = this.minimap.height;
    this.mmBase.getContext('2d')!.drawImage(groundCanvas, 0, 0, this.minimap.width, this.minimap.height);
    const isMission = Boolean(this.sim.mission);
    $('hud').classList.toggle('mission', isMission);
    document.querySelectorAll<HTMLElement>('#topbar .vp').forEach((el) => {
      el.style.display = isMission ? 'none' : '';
    });
    $('mission-panel').style.display = isMission ? '' : 'none';
    this.bindMinimap();
    this.bindButtons();
    this.buildShop();
    if (isMission) this.updateMissionPanel();
  }

  log(text: string): void {
    this.messages.push({ text, time: performance.now() / 1000 });
    if (this.messages.length > 7) this.messages.shift();
  }

  update(speed: number, paused: boolean): void {
    const sim = this.sim;
    const me = sim.sides[this.side];
    const them = sim.sides[(1 - this.side) as Side];
    if (sim.mission) {
      const def = missionById(sim.mission.defId);
      const inc = def?.player.income ? ECONOMY.baseIncome : 0;
      $('points').textContent = inc > 0 ? `${Math.floor(me.points)} PD  (+${inc}/10 s)` : `${Math.floor(me.points)} PD`;
      this.updateMissionPanel();
    } else {
      const vpMax = ECONOMY.victoryPoints;
      $('vp-own').style.width = `${(me.victory / vpMax) * 100}%`;
      $('vp-enemy').style.width = `${(them.victory / vpMax) * 100}%`;
      const enemySide = (1 - this.side) as Side;
      $('vp-own-txt').textContent = `${FACTION_SHORT[sim.factions[this.side]]} ${Math.floor(me.victory)}`;
      $('vp-enemy-txt').textContent = `${Math.floor(them.victory)} ${FACTION_SHORT[sim.factions[enemySide]]}`;
      const held = sim.objectives.filter((o) => o.owner === this.side).length;
      $('points').textContent = `${Math.floor(me.points)} PD  (+${ECONOMY.baseIncome + ECONOMY.perObjective * held}/10 s)`;
    }
    const t = Math.floor(sim.time);
    $('clock').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}  ${paused ? '⏸ PAUZA' : `×${speed}`}`;

    const air = airstrikeReadyIn(sim, this.side);
    const airBtn = $<HTMLButtonElement>('btn-air');
    const spec = AIRSTRIKE[sim.factions[this.side]];
    airBtn.disabled = air > 0 || me.points < spec.cost;
    airBtn.textContent = air > 0 ? `${spec.label} — ${Math.ceil(air)} s` : `${spec.label} (${spec.cost} PD) [N]`;
    airBtn.classList.toggle('active', this.controls.mode === 'airstrike');

    const reconBtn = $<HTMLButtonElement>('btn-recon-drone');
    reconBtn.disabled = me.reconMissions <= 0;
    reconBtn.textContent = `Rozpoznanie dronem (${me.reconMissions}) [K]`;
    reconBtn.classList.toggle('active', this.controls.mode === 'reconMission');

    const shopKey = `${Math.floor(me.points)}|${me.queue.map((q) => Math.ceil(q.eta - sim.time)).join(',')}`;
    if (shopKey !== this.lastShopKey) {
      this.lastShopKey = shopKey;
      const pkgs = shopPackages(sim, this.side);
      document.querySelectorAll<HTMLButtonElement>('#shop button[data-pkg]').forEach((b) => {
        const pkg = pkgs.find((p) => p.id === b.dataset.pkg);
        b.disabled = !pkg || me.points < pkg.cost;
      });
      $('queue').innerHTML = me.queue.map((q) => `<div>${q.pkg.label} — ${Math.max(0, Math.ceil(q.eta - sim.time))} s</div>`).join('');
    }

    const now = performance.now() / 1000;
    $('log').innerHTML = this.messages.filter((m) => now - m.time < 9).map((m) => `<div>${m.text}</div>`).join('');
    this.updateSelection();
    this.drawMinimap();
    for (const b of document.querySelectorAll<HTMLButtonElement>('#commands button[data-mode]')) b.classList.toggle('active', this.controls.mode === b.dataset.mode);
    const pace = $('cmd-pace');
    const paceText = this.controls.run ? 'Bieg' : 'Marsz';
    if (pace.firstChild?.textContent !== paceText + ' ') pace.innerHTML = `${paceText} <kbd>B</kbd>`;
    pace.classList.toggle('active', this.controls.run);
  }

  private updateMissionPanel(): void {
    const model = buildMissionPanel(this.sim);
    if (!model || model.key === this.lastMissionKey) return;
    this.lastMissionKey = model.key;
    const panel = $('mission-panel');
    panel.replaceChildren();
    const title = document.createElement('div');
    title.className = 'mp-title';
    title.textContent = model.title;
    panel.append(title);
    for (const obj of model.objectives) {
      const row = document.createElement('div');
      row.className = `mp-obj${obj.secondary ? ' secondary' : ''} ${obj.status}`;
      row.textContent = obj.text;
      panel.append(row);
    }
    if (model.timeLeft || model.losses) {
      const meta = document.createElement('div');
      meta.className = 'mp-meta';
      if (model.timeLeft) {
        const t = document.createElement('div');
        t.textContent = model.timeLeft;
        meta.append(t);
      }
      if (model.losses) {
        const l = document.createElement('div');
        l.textContent = model.losses;
        meta.append(l);
      }
      panel.append(meta);
    }
  }

  private buildShop(): void {
    const shop = $('shop-list');
    shop.innerHTML = '';
    for (const p of shopPackages(this.sim, this.side)) {
      const b = document.createElement('button');
      b.dataset.pkg = p.id;
      b.innerHTML = `<span>${p.label}</span><b>${p.cost}</b>`;
      b.onclick = () => {
        if (buyPackage(this.sim, this.side, p)) this.log(`Zamówiono: ${p.label}`);
      };
      shop.append(b);
    }
  }

  private bindButtons(): void {
    const c = this.controls;
    const on = (id: string, f: () => void) => {
      $(id).onclick = f;
    };
    on('cmd-deselect', () => c.clearSelection());
    on('cmd-stop', () => c.stop());
    on('cmd-attack', () => c.setMode('attackMove'));
    on('cmd-unload', () => c.unload());
    on('cmd-unload-at', () => c.setMode('unloadAt'));
    on('cmd-group', () => c.group());
    on('cmd-disband', () => c.disband());
    on('cmd-hold', () => c.toggleHoldFire());
    on('cmd-pace', () => c.togglePace());
    on('cmd-rearm', () => c.rearm());
    on('cmd-rally', () => c.setMode('rally'));
    for (const f of ['column', 'line', 'wedge'] as Formation[]) on(`cmd-${f}`, () => c.formation(f));
    on('btn-air', () => c.setMode('airstrike'));
    on('btn-recon-drone', () => c.reconMissionMode());
    on('cmd-smoke', () => c.smoke());
    on('cmd-fire', () => c.fireMode(false));
    on('cmd-fire-smoke', () => c.fireMode(true));
    on('cmd-drone-recon', () => c.droneReconMode());
    on('cmd-drone-fpv', () => c.droneFpvMode());
  }

  private updateSelection(): void {
    const sel = this.controls.selection();
    const enemy = [...this.controls.selected].map((id) => this.sim.units.get(id)).find((u) => u && u.side !== this.side && u.alive);
    const panel = $('selection');
    const key = sel.map((u) => `${u.id}:${this.sim.groups.get(u.groupId)?.formation ?? ''}:${Math.round(u.strength() * 20)}:${u.passengers.length}:${u.groupId}:${u.weapons.map((w) => w.ammo).join('.')}:${u.smokeLeft}:${u.reconDrones}:${u.fpvDrones}:${Math.round(u.supplyLeft / 10)}:${u.orders[0]?.kind ?? ''}`).join('|') + (enemy ? `e${enemy.id}` : '');
    $('commands').style.display = sel.length > 0 ? '' : 'none';
    $('selpanel').classList.toggle('empty', sel.length === 0 && !enemy);
    this.updateCommandGroups(sel);
    if (key === this.lastSelectionKey) return;
    this.lastSelectionKey = key;
    if (sel.length === 0) {
      panel.innerHTML = enemy ? this.unitDetail(enemy, false) : '<div class="hint">Zaznacz jednostki (LPM, ramka). PPM — marsz (2× — bieg) / atak / załadunek; przeciągnij PPM — front.</div>';
      return;
    }
    if (sel.length === 1) {
      panel.innerHTML = this.unitDetail(sel[0]!, true);
      return;
    }
    const groups = new Set(sel.map((u) => u.groupId).filter((g) => g >= 0));
    let head = `<div class="sel-head">${sel.length} jednostek</div>`;
    if (groups.size === 1) {
      const g = this.sim.groups.get([...groups][0]!);
      if (g) head = `<div class="sel-head">${g.name} — szyk: ${FORMATION_LABEL[g.formation]}<small>${composition(this.sim, g)}</small></div>`;
    }
    const cards = sel.map((u) => `<div class="card" data-id="${u.id}" title="${u.spec.name}"><span>${u.spec.short}${u.passengers.length ? ` +${u.passengers.length}` : ''}</span><i style="width:${u.strength() * 100}%"></i></div>`).join('');
    panel.innerHTML = `${head}<div class="cards">${cards}</div>`;
    panel.querySelectorAll<HTMLElement>('.card').forEach((el) => {
      el.onclick = (e) => this.controls.select([Number(el.dataset.id)], e.shiftKey);
    });
  }

  private updateCommandGroups(sel: Unit[]): void {
    const row = $('ctrl-groups');
    const groups = this.controls.commandGroups();
    const hasSel = sel.length > 0;
    const visible = groups.length > 0 || hasSel;
    row.style.display = visible ? '' : 'none';
    if (!visible) return;

    if (!this.groupAddBtn) {
      const add = document.createElement('button');
      add.id = 'cmd-group-add';
      add.textContent = '+ Oddział';
      add.title = 'Zapisz zaznaczenie jako nowy oddział (Ctrl+1…9)';
      add.addEventListener('contextmenu', (e) => e.preventDefault());
      add.onclick = () => this.controls.saveNextCommandGroup();
      this.groupAddBtn = add;
    }
    this.groupAddBtn.disabled = !hasSel;

    const structKey = groups.map((g) => g.n).join(',');
    if (structKey !== this.lastGroupsStructKey) {
      this.lastGroupsStructKey = structKey;
      clearTimeout(this.groupPressTimer);
      this.groupPressTimer = 0;
      this.groupButtons.clear();
      const frag = document.createDocumentFragment();
      frag.append(this.groupAddBtn);
      for (const g of groups) {
        const btn = this.makeGroupButton(g.n);
        this.groupButtons.set(g.n, btn);
        frag.append(btn);
      }
      row.replaceChildren(frag);
    }

    const selSet = this.controls.selected;
    for (const g of groups) {
      const btn = this.groupButtons.get(g.n);
      if (!btn) continue;
      const label = `${g.n} (${g.count})`;
      if (btn.textContent !== label) btn.textContent = label;
      const active = hasSel && g.ids.length === sel.length && g.ids.every((id) => selSet.has(id));
      btn.classList.toggle('active', active);
    }
  }

  private makeGroupButton(n: number): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.dataset.group = String(n);
    btn.title = `Oddział ${n}: kliknij/stuknij — zaznacz, 2× — wycentruj kamerę, przytrzymaj — usuń`;
    let press: { id: number; x: number; y: number; fired: boolean } | null = null;
    let handledPointer = false;
    const cancel = () => {
      clearTimeout(this.groupPressTimer);
      this.groupPressTimer = 0;
      press = null;
    };
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      handledPointer = false;
      cancel();
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, fired: false };
      this.groupPressTimer = window.setTimeout(() => {
        if (!press) return;
        press.fired = true;
        handledPointer = true;
        navigator.vibrate?.(25);
        this.controls.deleteCommandGroup(n);
      }, GROUP_LONG_PRESS_MS);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!press || e.pointerId !== press.id) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) cancel();
    });
    btn.addEventListener('pointerup', (e) => {
      if (!press || e.pointerId !== press.id) return;
      const fired = press.fired;
      cancel();
      if (fired) return;
      handledPointer = true;
      this.controls.recallCommandGroup(n);
    });
    btn.addEventListener('pointercancel', () => cancel());
    btn.addEventListener('click', () => {
      if (handledPointer) {
        handledPointer = false;
        return;
      }
      this.controls.recallCommandGroup(n);
    });
    return btn;
  }

  private unitDetail(u: Unit, own: boolean): string {
    const st: string[] = [];
    if (u.immobilized) st.push('unieruchomiony');
    if (u.gunDamaged) st.push('uszkodzone uzbrojenie');
    if (u.burning > 0) st.push('pożar');
    if (u.isInfantry && u.suppression > 0.7) st.push('przygwożdżona');
    if (u.holdFire) st.push('ogień wstrzymany');
    if (u.rearmLeft > 0) st.push(`uzbrajanie ${Math.ceil(u.rearmLeft)} s`);
    if (own && u.spec.smoke) st.push(`dym: ${u.smokeLeft}`);
    if (own && u.spec.supply) st.push(`zapas amunicji: ${Math.round((u.supplyLeft / u.spec.supply) * 100)}%`);
    if (own && u.orders[0]?.kind === 'fire') st.push('ostrzał');
    const strength = u.isInfantry ? `${u.men}/${u.spec.hp} żołnierzy` : `${Math.round(u.strength() * 100)}%`;
    const weapons = own ? u.weapons.map((w) => `<div>${w.spec.name}: ${w.spec.ammo >= 9999 ? '—' : w.ammo}</div>`).join('') : '';
    const drones = own && u.isInfantry ? `<div>Dron rozpoznawczy [I]: ${u.reconDrones}</div><div>Dron FPV [L]: ${u.fpvDrones}</div>` : '';
    const pax = u.passengers.length ? `<div>Desant: ${u.passengers.length} drużyn${u.passengers.length > 1 ? 'y' : 'a'}</div>` : '';
    const g = u.groupId >= 0 ? this.sim.groups.get(u.groupId) : undefined;
    const speed = Math.round(Math.abs(u.speed) * 3.6);
    return `<div class="sel-head">${u.spec.name}${own ? '' : ' (nieprzyjaciel)'}<small>${strength} · ${speed} km/h${g ? ` · ${g.name}` : ''}${st.length ? ` · ${st.join(', ')}` : ''}</small></div><div class="weapons">${weapons}${drones}${pax}</div>`;
  }

  private bindMinimap(): void {
    const toWorld = (e: MouseEvent): [number, number] => {
      const r = this.minimap.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * MAP_SIZE_M - MAP_HALF_M, ((e.clientY - r.top) / r.height) * MAP_SIZE_M - MAP_HALF_M];
    };
    let dragging = false;
    this.minimap.addEventListener('contextmenu', (e) => e.preventDefault());
    this.minimap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const [x, z] = toWorld(e);
      if (e.button === 2) {
        const sel = this.controls.selection();
        if (sel.length > 0) orderMove(this.sim, sel, x, z, { queue: e.shiftKey, fast: this.controls.run });
        return;
      }
      dragging = true;
      this.cam.lookAt(x, z);
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const [x, z] = toWorld(e);
      this.cam.lookAt(x, z);
    });
    window.addEventListener('mouseup', () => (dragging = false));
  }

  private drawMinimap(): void {
    const ctx = this.mmCtx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    const sx = (x: number) => ((x + MAP_HALF_M) / MAP_SIZE_M) * w;
    const sz = (z: number) => ((z + MAP_HALF_M) / MAP_SIZE_M) * h;
    ctx.drawImage(this.mmBase, 0, 0);
    for (const o of this.sim.objectives) {
      ctx.fillStyle = o.owner < 0 ? '#eee' : o.owner === this.side ? '#5ab4ff' : '#ff5a5a';
      ctx.strokeStyle = '#111';
      ctx.beginPath();
      ctx.arc(sx(o.site.x), sz(o.site.z), 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    const sel = this.controls.selected;
    for (const u of this.sim.unitList) {
      if (!u.onMap) continue;
      const own = u.side === this.side;
      if (!own && !u.visibleTo[this.side]) continue;
      ctx.fillStyle = sel.has(u.id) ? '#fff' : own ? '#6cc4ff' : '#ff5050';
      const s = u.isInfantry ? 2 : 3;
      ctx.fillRect(sx(u.x) - s / 2, sz(u.z) - s / 2, s, s);
    }
    for (const a of this.sim.airstrikes) {
      ctx.fillStyle = a.side === this.side ? '#bfe6ff' : '#ffb0a0';
      ctx.fillRect(sx(a.x) - 2, sz(a.z) - 2, 4, 4);
    }
    for (const d of this.sim.drones) {
      if (d.done || d.shotDown) continue;
      const own = d.side === this.side;
      if (!own && !d.visibleTo[this.side]) continue;
      const dx = sx(d.x);
      const dz = sz(d.z);
      if (own && d.visionRadius > 0) {
        ctx.strokeStyle = 'rgba(110, 235, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(dx, dz, (d.visionRadius / MAP_SIZE_M) * w, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = own ? '#7ff0ff' : '#ff9860';
      ctx.beginPath();
      ctx.moveTo(dx, dz - 3);
      ctx.lineTo(dx + 3, dz);
      ctx.lineTo(dx, dz + 3);
      ctx.lineTo(dx - 3, dz);
      ctx.closePath();
      ctx.fill();
    }
    // the camera's footprint
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1;
    const r = this.cam.dist * 0.6;
    const [fx, fz] = this.cam.forward();
    const [rx, rz] = this.cam.right();
    const corners: [number, number][] = [[-1, -0.6], [1, -0.6], [1.6, 1], [-1.6, 1]].map(([a, b]) => [this.cam.tx + (rx * a + fx * b) * r, this.cam.tz + (rz * a + fz * b) * r]);
    ctx.beginPath();
    corners.forEach(([x, z], k) => (k === 0 ? ctx.moveTo(sx(x), sz(z)) : ctx.lineTo(sx(x), sz(z))));
    ctx.closePath();
    ctx.stroke();
  }
}
