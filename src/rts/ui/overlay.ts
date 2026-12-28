// 2D layer over the 3D view: map symbols in the APP-6 style (blue rectangles for friends, red
// diamonds for enemies, with the branch sign inside), strength bars, selection, orders and paths,
// last known enemy positions, objectives with their capture state, the drag box and markers.

import * as THREE from 'three';
import { clipSegmentNearZ, sampleAreaPerimeter, type Vec3Plain } from '../campaign/missionUi';
import type { ConvoyState } from '../campaign/convoy';
import type { Area } from '../campaign/types';
import { BASE, ECONOMY, FIELD, type Side, type UnitClass } from '../config';
import { type BaseKind, buildLabel, buildProgress, buildTime, isBaseKind, STAGE_NAMES } from '../sim/base';
import type { DepotState } from '../sim/depots';
import { readViewportSize } from '../render/scene';
import { detectDeviceInfo, isIosDevice } from '../render/textureBudget';
import type { GameMap } from '../map/gameMap';
import { fieldCorners } from '../sim/engineers';
import { buildingCapacity } from '../sim/garrison';
import { isJamming } from '../sim/jamming';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { Controls } from './controls';
import { groundLineFade, type LabelBox, nameRange, placeLabels } from './labels';
import { aimAngle, unitRanges } from './rangeDisplay';

export interface ScreenPos {
  x: number;
  y: number;
  /** map symbol centre */
  ix: number;
  iy: number;
  /** projected body radius (px), for picking big hulls seen from close by */
  r: number;
  visible: boolean;
}

/** Screen positions of every unit this frame, shared by the overlay and mouse picking. */
export class ScreenCache {
  private readonly map = new Map<number, ScreenPos>();
  private readonly v = new THREE.Vector3();

  update(sim: Sim, camera: THREE.Camera, alpha: number): void {
    const { width: w, height: h } = readViewportSize();
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 50;
    const byBldg = new Map<number, Unit[]>();
    for (const u of sim.unitList) {
      if (u.onMap && u.garrison >= 0) {
        let list = byBldg.get(u.garrison);
        if (!list) {
          list = [];
          byBldg.set(u.garrison, list);
        }
        list.push(u);
      }
    }
    for (const u of sim.unitList) {
      let p = this.map.get(u.id);
      if (!p) {
        p = { x: 0, y: 0, ix: 0, iy: 0, r: 0, visible: false };
        this.map.set(u.id, p);
      }
      if (!u.onMap) {
        p.visible = false;
        continue;
      }
      const x = u.prevX + (u.x - u.prevX) * alpha;
      const y = u.prevY + (u.y - u.prevY) * alpha;
      const z = u.prevZ + (u.z - u.prevZ) * alpha;
      let projH = u.isInfantry ? 1 : u.spec.size.h * 0.5;
      let oxPx = 0;
      if (u.garrison >= 0) {
        const b = sim.map.buildings[u.garrison];
        if (b) projH = Math.max(b.h, b.tower ?? 0) + 1;
        const list = byBldg.get(u.garrison);
        if (list && list.length > 1) {
          const idx = list.indexOf(u);
          if (idx >= 0) oxPx = (idx - (list.length - 1) / 2) * 28;
        }
      }
      this.v.set(x, y + projH, z).project(camera);
      p.visible = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      p.x = (this.v.x * 0.5 + 0.5) * w + oxPx;
      p.y = (-this.v.y * 0.5 + 0.5) * h;
      p.ix = p.x;
      p.iy = p.y - 26;
      const depth = Math.max(1, camera.position.distanceTo(this.v.set(x, y, z)));
      p.r = Math.min(150, ((0.5 * Math.max(u.spec.size.l, u.spec.size.w)) * h) / (2 * Math.tan((fov * Math.PI) / 360) * depth));
    }
  }

  get(id: number): ScreenPos | undefined {
    return this.map.get(id);
  }

  onScreen(id: number): boolean {
    return this.map.get(id)?.visible ?? false;
  }
}

const MAX_RANGE_UNITS = 6;
const RING_SEGMENTS = 64;
const WEDGE_SEGMENTS = 14;
const WEDGE_ANGLE = Math.PI / 3;
const FRIEND = { fill: 'rgba(128, 200, 255, 0.85)', line: '#0c2a44' };
const HOSTILE = { fill: 'rgba(255, 128, 128, 0.85)', line: '#4a0b0b' };

export class Overlay {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly v = new THREE.Vector3();
  private cachedArea: Area | null = null;
  private areaPts3D: Vec3Plain[] = [];
  private viewW = 0;
  private viewH = 0;
  private readonly isIos = isIosDevice(detectDeviceInfo());

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly screen: ScreenCache,
    private readonly side: Side,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    const { width, height, dpr: rawDpr } = readViewportSize();
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const dpr = this.isIos ? 1 : Math.min(2, rawDpr);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.canvas.style.width = '';
    this.canvas.style.height = '';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(sim: Sim, camera: THREE.Camera, controls: Controls, camDist: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.viewW, this.viewH);
    if (sim.area) this.drawArea(sim, sim.area, camera);
    this.drawConvoyZone(sim, camera);
    this.drawObjectives(sim, camera);
    this.drawDepots(sim, camera, camDist);
    this.drawGarrisons(sim, camera);
    this.drawFields(sim, camera);
    this.drawGhosts(sim, camera);
    const sel = new Set(controls.selection().map((u) => u.id));
    for (const id of sel) this.drawOrders(sim, sim.units.get(id)!, camera);
    const rangeKind = controls.showRanges();
    if (rangeKind) this.drawRanges(sim, camera, sel, rangeKind);
    // symbols get smaller the closer the camera is, so they do not hide the vehicles
    const scale = camDist < 400 ? 0.75 : 1;
    for (const u of sim.unitList) {
      if (!u.onMap) continue;
      if (u.side !== this.side && !u.visibleTo[this.side]) continue;
      const p = this.screen.get(u.id);
      if (!p || !p.visible) continue;
      this.drawSymbol(u, p, sel.has(u.id), scale, sim.time);
    }
    this.drawDrones(sim, camera, scale);
    this.drawJammers(sim, camera, sel);
    if (controls.guide) this.drawGuide(sim, camera, controls.guide);
    for (const m of controls.markers) {
      const s = this.project(camera, m.x, sim.map.heightAt(m.x, m.z), m.z);
      if (!s) continue;
      const age = performance.now() / 1000 - m.time;
      const a = 1 - age / 1.5;
      ctx.strokeStyle = m.kind === 'attack' ? `rgba(255,90,70,${a})` : m.kind === 'strike' ? `rgba(255,180,40,${a})` : m.kind === 'drone' ? `rgba(90,230,255,${a})` : m.kind === 'run' ? `rgba(230,255,90,${a})` : m.kind === 'smoke' ? `rgba(235,235,235,${a})` : `rgba(120,255,140,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s[0], s[1], 6 + age * 14, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (controls.drag) {
      const d = controls.drag;
      ctx.strokeStyle = 'rgba(150, 255, 160, 0.9)';
      ctx.fillStyle = 'rgba(150, 255, 160, 0.08)';
      ctx.lineWidth = 1;
      ctx.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
      ctx.strokeRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
    }
    if (controls.front) this.drawFront(sim, camera, controls.front, sel.size, controls.run);
    if (controls.mode !== 'none' && controls.mouseX >= 0) {
      this.drawWorkPreview(sim, camera, controls);
      this.drawBuildPreview(sim, camera, controls);
      this.drawModeCursor(controls);
    }
    else {
      const hover = controls.hoveredGarrison();
      if (hover) this.drawGarrisonCursor(controls, hover);
    }
  }

  /** Training: a circle on the ground with an arrow above it, or an arrow at the screen edge towards it. */
  private drawGuide(sim: Sim, camera: THREE.Camera, g: { x: number; z: number; r: number }): void {
    const ctx = this.ctx;
    const beat = 0.5 + 0.5 * Math.sin(performance.now() / 260);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 210, 74, ${0.65 + 0.35 * beat})`;
    ctx.fillStyle = '#ffd24a';
    ctx.lineWidth = 3;
    const at = this.project(camera, g.x, Math.max(0, sim.map.heightAt(g.x, g.z)) + 1, g.z);
    const m = 46;
    if (at && at[0] > m && at[0] < this.viewW - m && at[1] > m && at[1] < this.viewH - m) {
      ctx.beginPath();
      let open = false;
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const x = g.x + Math.cos(a) * g.r;
        const z = g.z + Math.sin(a) * g.r;
        const p = this.project(camera, x, Math.max(0, sim.map.heightAt(x, z)) + 0.6, z);
        if (!p) open = false;
        else if (open) ctx.lineTo(p[0], p[1]);
        else {
          ctx.moveTo(p[0], p[1]);
          open = true;
        }
      }
      ctx.stroke();
      const tip = at[1] - 46 - beat * 10;
      ctx.beginPath();
      ctx.moveTo(at[0], tip + 14);
      ctx.lineTo(at[0] - 10, tip);
      ctx.lineTo(at[0] + 10, tip);
      ctx.closePath();
      ctx.fill();
    } else {
      // out of view: where to turn, from the camera's own axes (a point behind it does not project)
      this.v.set(g.x, sim.map.heightAt(g.x, g.z), g.z).applyMatrix4(camera.matrixWorldInverse);
      const a = Math.atan2(-this.v.y + (this.v.z > 0 ? this.v.z : 0), this.v.x);
      const cx = this.viewW / 2;
      const cy = this.viewH / 2;
      const k = Math.min((cx - 70) / Math.max(1e-3, Math.abs(Math.cos(a))), (cy - 70) / Math.max(1e-3, Math.abs(Math.sin(a))));
      ctx.translate(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(18 + beat * 6, 0);
      ctx.lineTo(-8 + beat * 6, -14);
      ctx.lineTo(-8 + beat * 6, 14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawDepots(sim: Sim, camera: THREE.Camera, camDist: number): void {
    if (sim.depots.length === 0) return;
    const ctx = this.ctx;
    const scale = camDist < 400 ? 0.8 : 1;
    for (const d of sim.depots) {
      if (!d.knownTo[this.side]) continue;
      const p = this.project(camera, d.x, d.y + (isBaseKind(d.kind) ? 6 : 3.2), d.z);
      if (!p) continue;
      if (isBaseKind(d.kind)) {
        this.drawBase(sim, d, d.kind, p[0], p[1], camDist);
        continue;
      }
      const [bx, by] = p;
      const x = bx;
      const y = by - 14 * scale;
      const r = 10 * scale;
      ctx.save();
      ctx.fillStyle = d.destroyed
        ? 'rgba(90, 86, 82, 0.72)'
        : d.kind === 'fuel'
          ? 'rgba(255, 150, 75, 0.88)'
          : 'rgba(255, 108, 96, 0.88)';
      ctx.strokeStyle = d.destroyed ? '#222' : '#4a0b0b';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 1.15, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r * 1.15, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1b0909';
      ctx.font = `700 ${Math.round(8.5 * scale)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(d.kind === 'fuel' ? 'PAL' : 'AM', x, y + 0.5);
      ctx.textBaseline = 'alphabetic';

      if (!d.destroyed) {
        const s = Math.max(0, Math.min(1, d.hp / Math.max(1, d.maxHp)));
        const bw = 26 * scale;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(x - bw / 2, y + r + 2, bw, 3.5);
        ctx.fillStyle = s > 0.6 ? '#f08a5d' : s > 0.3 ? '#e8c84a' : '#e84a4a';
        ctx.fillRect(x - bw / 2, y + r + 2, bw * s, 3.5);
      }

      if (camDist < 1200) {
        ctx.font = `600 ${Math.round(10 * scale)}px system-ui, sans-serif`;
        ctx.fillStyle = d.destroyed ? 'rgba(200,195,190,0.7)' : '#ffd6c4';
        ctx.fillText(d.label, x, y - r - 4);
      }
      ctx.restore();
    }
  }

  /** A round badge over a base building: green ours, red theirs, a ring for work in progress and a bar when hurt. */
  private drawBase(sim: Sim, d: DepotState, kind: BaseKind, x: number, by: number, camDist: number): void {
    const ctx = this.ctx;
    const own = d.side === this.side;
    if (d.destroyed && kind !== 'hq') return;
    const r = (kind === 'hq' ? 13 : 10) * (camDist < 400 ? 0.85 : 1);
    const y = by - r - 6;
    const colour = d.destroyed ? '#8b8780' : own ? '#6fe3b8' : '#ff7a6c';
    ctx.save();
    ctx.fillStyle = 'rgba(12, 20, 18, 0.82)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    const p = d.upgradeAt ? 1 - (d.upgradeAt - sim.time) / Math.max(1, d.upgradeAt - (d.startedAt ?? 0)) : buildProgress(sim, d);
    ctx.strokeStyle = p < 1 ? 'rgba(255,255,255,0.25)' : colour;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    if (p < 1) {
      ctx.strokeStyle = '#ffe38a';
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
    }
    const u = r / 13;
    ctx.fillStyle = colour;
    ctx.beginPath();
    if (kind === 'hq') {
      ctx.moveTo(x - 7 * u, y);
      ctx.lineTo(x, y - 7 * u);
      ctx.lineTo(x + 7 * u, y);
      ctx.lineTo(x + 4.5 * u, y);
      ctx.lineTo(x + 4.5 * u, y + 5.5 * u);
      ctx.lineTo(x - 4.5 * u, y + 5.5 * u);
      ctx.lineTo(x - 4.5 * u, y);
    } else if (kind === 'supply') {
      ctx.rect(x - 6 * u, y - 5 * u, 12 * u, 4.4 * u);
      ctx.rect(x - 6 * u, y + 0.8 * u, 5.4 * u, 4.6 * u);
      ctx.rect(x + 0.6 * u, y + 0.8 * u, 5.4 * u, 4.6 * u);
    } else if (kind === 'barracks') {
      ctx.moveTo(x - 7 * u, y + 5 * u);
      ctx.lineTo(x, y - 6 * u);
      ctx.lineTo(x + 7 * u, y + 5 * u);
    } else {
      ctx.rect(x - 5 * u, y - 7 * u, 10 * u, 5 * u);
      ctx.rect(x - 4 * u, y - 2 * u, 1.8 * u, 8.5 * u);
      ctx.rect(x + 2.2 * u, y - 2 * u, 1.8 * u, 8.5 * u);
    }
    ctx.fill();
    const s = Math.max(0, Math.min(1, d.hp / Math.max(1, d.maxHp)));
    if (!d.destroyed && s < 0.995 && p >= 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x - 14, y + r + 3, 28, 3.5);
      ctx.fillStyle = s > 0.6 ? '#8fdc8a' : s > 0.3 ? '#e8c84a' : '#e84a4a';
      ctx.fillRect(x - 14, y + r + 3, 28 * s, 3.5);
    }
    if (camDist < 1200) {
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = own ? '#d6f7ea' : '#ffd6c4';
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 3;
      ctx.fillText(kind === 'hq' && !d.destroyed ? `${d.label}: ${STAGE_NAMES[d.level ?? 1]}` : d.label, x, y - r - 4);
    }
    ctx.restore();
  }

  /** Side-coloured flag above the roof of each occupied building (enemy only when spotted). */
  private drawGarrisons(sim: Sim, camera: THREE.Camera): void {
    const occ = new Map<number, { side: number; count: number }>();
    for (const u of sim.unitList) {
      if (!u.onMap || u.garrison < 0) continue;
      if (u.side !== this.side && !u.visibleTo[this.side]) continue;
      const cur = occ.get(u.garrison);
      if (cur) cur.count++;
      else occ.set(u.garrison, { side: u.side, count: 1 });
    }
    if (occ.size === 0) return;
    const ctx = this.ctx;
    for (const [bi, info] of occ) {
      const b = sim.map.buildings[bi];
      if (!b) continue;
      const roofY = sim.map.heightAt(b.x, b.z) + Math.max(b.h, b.tower ?? 0);
      const p = this.project(camera, b.x, roofY, b.z);
      if (!p) continue;
      const own = info.side === this.side;
      const fill = own ? '#5ab4ff' : '#ff5a5a';
      const stroke = own ? '#0c2a44' : '#4a0b0b';
      const [bx, by] = p;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx, by - 17);
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(bx, by - 17);
      ctx.lineTo(bx + 15, by - 12.5);
      ctx.lineTo(bx, by - 8);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.stroke();
      const cap = buildingCapacity(b.kind);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${info.count}/${cap}`, bx + 17, by - 9.5);
    }
  }

  private drawGarrisonCursor(controls: Controls, hover: { full: boolean; count: number; cap: number }): void {
    const ctx = this.ctx;
    ctx.strokeStyle = hover.full ? '#ffb070' : '#96ffa0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(controls.mouseX, controls.mouseY, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = hover.full ? '#ffd0a8' : '#d0ffd6';
    ctx.font = '700 11px system-ui';
    ctx.textAlign = 'left';
    const label = hover.full ? `BUDYNEK PEŁNY (${hover.count}/${hover.cap})` : `OBSADŹ BUDYNEK (${hover.count}/${hover.cap})`;
    ctx.fillText(label, controls.mouseX + 16, controls.mouseY - 12);
  }

  /** The front being dragged: the line, a mark for each unit's place and the facing arrow. */
  private drawFront(sim: Sim, camera: THREE.Camera, f: NonNullable<Controls['front']>, n: number, run: boolean): void {
    const ctx = this.ctx;
    const at = (x: number, z: number) => this.project(camera, x, sim.map.heightAt(x, z) + 2, z);
    const a = at(f.ax, f.az);
    const b = at(f.bx, f.bz);
    if (!a || !b) return;
    const colour = run ? 'rgba(230, 255, 90, 0.95)' : 'rgba(150, 255, 160, 0.95)';
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : (i + 0.5) / n;
      const p = at(f.ax + (f.bx - f.ax) * t, f.az + (f.bz - f.az) * t);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p[0], p[1], 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    const mx = (f.ax + f.bx) / 2;
    const mz = (f.az + f.bz) / 2;
    const len = Math.max(30, Math.hypot(f.bx - f.ax, f.bz - f.az) * 0.25);
    const m = at(mx, mz);
    const tip = at(mx + Math.sin(f.heading) * len, mz + Math.cos(f.heading) * len);
    if (!m || !tip) return;
    ctx.beginPath();
    ctx.moveTo(m[0], m[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.stroke();
    const ang = Math.atan2(tip[1] - m[1], tip[0] - m[0]);
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(tip[0] - 11 * Math.cos(ang - 0.45), tip[1] - 11 * Math.sin(ang - 0.45));
    ctx.lineTo(tip[0] - 11 * Math.cos(ang + 0.45), tip[1] - 11 * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
  }

  private project(camera: THREE.Camera, x: number, y: number, z: number): [number, number] | null {
    this.v.set(x, y, z).project(camera);
    if (this.v.z > 1) return null;
    return [(this.v.x * 0.5 + 0.5) * this.viewW, (-this.v.y * 0.5 + 0.5) * this.viewH];
  }

  private projectView(camera: THREE.Camera, p: Vec3Plain): [number, number] {
    this.v.set(p.x, p.y, p.z).applyMatrix4(camera.projectionMatrix);
    return [(this.v.x * 0.5 + 0.5) * this.viewW, (-this.v.y * 0.5 + 0.5) * this.viewH];
  }

  /** Draws the mission area border as a dashed line (ground outside is darkened in TerrainView). */
  private drawArea(sim: Sim, area: Area, camera: THREE.Camera): void {
    if (this.cachedArea !== area) {
      this.cachedArea = area;
      this.areaPts3D = sampleAreaPerimeter(area, 100).map(([x, z]) => ({
        x,
        y: Math.max(0, sim.map.heightAt(x, z)) + 2,
        z,
      }));
    }
    if (this.areaPts3D.length < 3) return;

    camera.updateMatrixWorld();
    const inv = camera.matrixWorldInverse;
    const viewPts: Vec3Plain[] = this.areaPts3D.map((p) => {
      this.v.set(p.x, p.y, p.z).applyMatrix4(inv);
      return { x: this.v.x, y: this.v.y, z: this.v.z };
    });

    const near = Math.max(0.5, (camera as THREE.PerspectiveCamera).near ?? 1);
    const nearZ = -near;
    const ctx = this.ctx;

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 195, 90, 0.8)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 7]);
    ctx.beginPath();
    for (let i = 0; i < viewPts.length; i++) {
      const a = viewPts[i]!;
      const b = viewPts[(i + 1) % viewPts.length]!;
      const seg = clipSegmentNearZ(a, b, nearZ);
      if (!seg) continue;
      const [ax, ay] = this.projectView(camera, seg[0]);
      const [bx, by] = this.projectView(camera, seg[1]);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawConvoyZone(sim: Sim, camera: THREE.Camera): void {
    const own = sim.mission?.convoy;
    const foe = sim.mission?.enemyColumn;
    if (own) {
      this.drawColumnRoute(sim, camera, own, own.detour ? 'rgba(255, 200, 90, 0.45)' : 'rgba(120, 210, 255, 0.4)', '#80e0a8', '#9ae89a', `Strefa konwoju (${own.arrivedIds.length}/${own.truckIds.length})`);
    }
    if (foe) this.drawColumnRoute(sim, camera, foe.convoy, 'rgba(255, 130, 110, 0.55)', '#ff9080', '#ffb0a0', `Cel kolumny wroga (${foe.through}/${foe.trucks})`);
  }

  private drawColumnRoute(sim: Sim, camera: THREE.Camera, c: ConvoyState, line: string, ring: string, text: string, label: string): void {
    const ctx = this.ctx;
    const dest = c.destination;

    // Subtle guide along the route.
    const route = c.activeRoute();
    if (route.length >= 2) {
      ctx.save();
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      let started = false;
      for (const wp of route) {
        const p = this.project(camera, wp.x, Math.max(0, sim.map.heightAt(wp.x, wp.z)) + 2, wp.z);
        if (!p) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(p[0], p[1]);
          started = true;
        } else {
          ctx.lineTo(p[0], p[1]);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Ring around the destination.
    ctx.save();
    ctx.strokeStyle = ring;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      const x = dest.x + Math.cos(a) * dest.radius;
      const z = dest.z + Math.sin(a) * dest.radius;
      const p = this.project(camera, x, Math.max(0, sim.map.heightAt(x, z)) + 2, z);
      if (!p) continue;
      if (k === 0) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const labelPt = this.project(camera, dest.x, Math.max(0, sim.map.heightAt(dest.x, dest.z)) + 28, dest.z);
    if (labelPt) {
      ctx.fillStyle = 'rgba(10, 14, 12, 0.72)';
      ctx.fillRect(labelPt[0] - 76, labelPt[1] - 42, 152, 20);
      ctx.fillStyle = text;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, labelPt[0], labelPt[1] - 28);
    }
    ctx.restore();
  }

  private drawObjectives(sim: Sim, camera: THREE.Camera): void {
    const ctx = this.ctx;
    const cam = camera.position;
    const above = Math.max(1, cam.y - Math.max(0, sim.map.heightAt(cam.x, cam.z)));
    const reach = nameRange(above);
    for (const o of sim.objectives) {
      ctx.strokeStyle = o.owner < 0 ? '#e8e4d0' : o.owner === this.side ? '#80c8ff' : '#ff8080';
      this.captureRing(sim, camera, o.site.x, o.site.z);
    }
    // every town and village keeps a small name tag; objective sites get the full flag with the control bar
    const flagged = new Map(sim.objectives.map((o) => [o.site, o]));
    const tags: (LabelBox & { site: GameMap['settlements'][number]; k: number })[] = [];
    for (const site of sim.map.settlements) {
      const objective = flagged.has(site);
      const dist = Math.hypot(site.x - cam.x, site.h + 30 - cam.y, site.z - cam.z);
      if (!objective && dist > reach) continue;
      const s = this.project(camera, site.x, site.h + 30, site.z);
      if (!s || s[0] < -80 || s[0] > this.viewW + 80 || s[1] < -40 || s[1] > this.viewH + 60) continue;
      // smaller with distance when looking along the ground
      const k = above < 400 ? Math.max(0.78, Math.min(1, 1.15 - dist / 9000)) : 1;
      ctx.font = '600 11px system-ui, sans-serif';
      const w = objective ? 104 * k : (ctx.measureText(site.name).width + 12) * k;
      const h = (objective ? 26 : 16) * k;
      tags.push({ site, k, x: s[0], y: s[1] - (objective ? 30 : 15) * k, w, h, priority: objective ? 1 : 0, dist });
    }
    ctx.textAlign = 'center';
    for (const i of placeLabels(tags)) {
      const t = tags[i]!;
      const o = flagged.get(t.site);
      if (!o) {
        ctx.globalAlpha = Math.min(1, Math.max(0, (reach - t.dist) / (reach * 0.25)));
        ctx.font = `600 ${(11 * t.k).toFixed(1)}px system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(10, 14, 12, 0.5)';
        ctx.fillRect(t.x - t.w / 2, t.y, t.w, t.h);
        ctx.fillStyle = 'rgba(232, 228, 208, 0.85)';
        ctx.fillText(t.site.name, t.x, t.y + 12 * t.k);
        ctx.globalAlpha = 1;
        continue;
      }
      ctx.fillStyle = 'rgba(10, 14, 12, 0.7)';
      ctx.fillRect(t.x - t.w / 2, t.y, t.w, t.h);
      ctx.fillStyle = o.owner < 0 ? '#e8e4d0' : o.owner === this.side ? '#80c8ff' : '#ff8080';
      ctx.font = `600 ${(12 * t.k).toFixed(1)}px system-ui, sans-serif`;
      ctx.fillText(`${o.contested ? '⚔ ' : ''}${sim.siege?.defended.includes(sim.objectives.indexOf(o)) ? '★ ' : ''}${o.site.name}`, t.x, t.y + 14 * t.k);
      const c = this.side === 0 ? o.control : -o.control;
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(t.x - 46 * t.k, t.y + 19 * t.k, 92 * t.k, 4 * t.k);
      ctx.fillStyle = c >= 0 ? '#80c8ff' : '#ff8080';
      ctx.fillRect(t.x, t.y + 19 * t.k, c * 46 * t.k, 4 * t.k);
    }
  }

  /** Capture ring of an objective on the ground; its parts seen edge-on from a low camera fade out. */
  private captureRing(sim: Sim, camera: THREE.Camera, cx: number, cz: number): void {
    const ctx = this.ctx;
    const cam = camera.position;
    ctx.lineWidth = 1.5;
    let prev: [number, number] | null = null;
    let level = -1;
    ctx.beginPath();
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      const x = cx + Math.cos(a) * ECONOMY.captureRadius;
      const z = cz + Math.sin(a) * ECONOMY.captureRadius;
      const y = Math.max(0, sim.map.heightAt(x, z)) + 2;
      const p = this.project(camera, x, y, z);
      const fade = Math.round(groundLineFade(cam.y - y, Math.hypot(x - cam.x, z - cam.z)) * 5);
      if (prev && p && fade > 0) {
        // one path per run of equal opacity
        if (fade !== level) {
          if (level > 0) ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(prev[0], prev[1]);
          ctx.globalAlpha = 0.1 * fade;
          level = fade;
        }
        ctx.lineTo(p[0], p[1]);
      } else if (level > 0) {
        ctx.stroke();
        level = -1;
      }
      prev = p;
    }
    if (level > 0) ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** Outline of a minefield on the ground with a few mine signs in it. */
  private fieldShape(sim: Sim, camera: THREE.Camera, f: { x: number; z: number; heading: number }, rgb: string, alpha: number): void {
    const ctx = this.ctx;
    const px = (x: number, z: number) => this.project(camera, x, sim.map.groundY(x, z) + 0.8, z);
    const c = fieldCorners(f).map(([x, z]) => px(x, z));
    if (c.some((p) => !p)) return;
    const pts = c as [number, number][];
    ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
    ctx.fillStyle = `rgba(${rgb}, ${alpha * 0.12})`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    const wide = Math.hypot(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1]);
    if (wide < 26) return;
    const s = Math.sin(f.heading);
    const k = Math.cos(f.heading);
    const r = Math.min(5, wide / 22);
    ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
    for (const a of [-28, 0, 28]) {
      const p = px(f.x + a * k, f.z - a * s);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.moveTo(p[0] - r * 1.2, p[1] - r * 0.6);
      ctx.lineTo(p[0] - r * 1.7, p[1] - r * 2);
      ctx.moveTo(p[0] + r * 1.2, p[1] - r * 0.6);
      ctx.lineTo(p[0] + r * 1.7, p[1] - r * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawFields(sim: Sim, camera: THREE.Camera): void {
    for (const f of sim.mineFields) {
      if (f.mines <= 0 || !f.knownTo[this.side]) continue;
      this.fieldShape(sim, camera, f, f.side === this.side ? '143, 208, 255' : '255, 106, 90', 0.75);
    }
    // jobs ordered but not finished yet
    for (const u of sim.unitList) {
      if (!u.onMap || u.side !== this.side || !u.spec.engineer) continue;
      for (const o of u.orders) {
        if (o.kind === 'mine') this.fieldShape(sim, camera, { x: o.x, z: o.z, heading: o.facing ?? 0 }, '190, 255, 170', 0.5);
        else if (o.kind === 'dig') this.workShape(sim, camera, o.x, o.z, '190, 255, 170', 0.6);
      }
    }
  }

  private workShape(sim: Sim, camera: THREE.Camera, x: number, z: number, rgb: string, alpha: number): void {
    this.ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
    this.ctx.lineWidth = 1.4;
    this.ctx.setLineDash([5, 4]);
    this.ring(sim, camera, x, z, FIELD.workRadius);
    this.ctx.setLineDash([]);
  }

  private drawWorkPreview(sim: Sim, camera: THREE.Camera, controls: Controls): void {
    const p = controls.workPreview(controls.mouseX, controls.mouseY);
    if (!p) return;
    const rgb = p.ok ? '190, 255, 170' : '255, 110, 90';
    if (p.kind === 'mine') this.fieldShape(sim, camera, p, rgb, 0.9);
    else this.workShape(sim, camera, p.x, p.z, rgb, 0.9);
  }

  private drawBuildPreview(sim: Sim, camera: THREE.Camera, controls: Controls): void {
    const p = controls.buildPreview(controls.mouseX, controls.mouseY);
    if (!p) return;
    const ctx = this.ctx;
    const rgb = p.ok ? '157, 255, 216' : '255, 110, 90';
    ctx.strokeStyle = `rgba(${rgb}, 0.95)`;
    ctx.lineWidth = 1.8;
    this.ring(sim, camera, p.x, p.z, BASE.buildings[p.kind].radius);
    const line = p.ok ? `Budowa z dowozem: ${buildTime(sim, this.side, p.kind, p.x, p.z)} s` : 'Tu nie można budować';
    ctx.font = '600 11px system-ui';
    ctx.textAlign = 'left';
    ctx.fillStyle = `rgb(${rgb})`;
    ctx.fillText(line, controls.mouseX + 16, controls.mouseY + 4);
  }

  /** Reach of the selected jammers, and of an enemy one in sight that is transmitting. */
  private drawJammers(sim: Sim, camera: THREE.Camera, sel: Set<number>): void {
    for (const u of sim.unitList) {
      const j = u.spec.jammer;
      if (!j || !u.onMap) continue;
      const own = u.side === this.side;
      if (own ? !sel.has(u.id) : !u.visibleTo[this.side] || !isJamming(sim, u)) continue;
      this.ctx.strokeStyle = own ? `rgba(215, 170, 255, ${isJamming(sim, u) ? 0.75 : 0.3})` : 'rgba(255, 130, 200, 0.5)';
      this.ctx.lineWidth = 1.4;
      this.ctx.setLineDash([9, 6]);
      this.ring(sim, camera, u.x, u.z, j.radius);
      this.ctx.setLineDash([]);
    }
  }

  private drawGhosts(sim: Sim, camera: THREE.Camera): void {
    const ctx = this.ctx;
    for (const u of sim.unitList) {
      if (u.side === this.side || !u.alive || u.visibleTo[this.side]) continue;
      const g = u.ghost[this.side];
      if (!g || sim.time - g.time > 60) continue;
      const s = this.project(camera, g.x, sim.map.heightAt(g.x, g.z) + 3, g.z);
      if (!s) continue;
      ctx.globalAlpha = 0.45 * (1 - (sim.time - g.time) / 60);
      this.frame(s[0], s[1] - 18, 1, false, u.spec.cls, false);
      ctx.fillStyle = '#ffb0b0';
      ctx.font = '700 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('?', s[0] + 16, s[1] - 22);
      ctx.globalAlpha = 1;
    }
  }

  /**
   * Dashed range rings on the ground for the selected units that fit the order being given.
   * Direct fire: one ring and an aim wedge. Indirect fire: the max and min rings only, no wedge
   * (a 20 km wedge would cover the whole map). One unit per type, so a platoon draws one ring.
   */
  private drawRanges(sim: Sim, camera: THREE.Camera, sel: Set<number>, kind: 'direct' | 'indirect'): void {
    if (sel.size === 0) return;
    const seen = new Set<string>();
    for (const id of sel) {
      const u = sim.units.get(id);
      if (!u || !u.onMap || u.isAir) continue;
      if (seen.has(u.spec.key)) continue;
      const r = unitRanges(u);
      if (kind === 'direct' ? r.direct <= 0 : r.indirectMax <= 0) continue;
      seen.add(u.spec.key);
      if (seen.size > MAX_RANGE_UNITS) break;
      const own = u.side === this.side;
      const rgb = own ? '128, 200, 255' : '255, 128, 128';
      const ctx = this.ctx;
      ctx.lineWidth = 1;
      ctx.setLineDash([7, 6]);
      ctx.strokeStyle = `rgba(${rgb}, 0.28)`;
      if (kind === 'indirect') {
        this.ring(sim, camera, u.x, u.z, r.indirectMax);
        if (r.indirectMin > 0) this.ring(sim, camera, u.x, u.z, r.indirectMin);
        ctx.setLineDash([]);
        continue;
      }
      this.ring(sim, camera, u.x, u.z, r.direct);
      ctx.setLineDash([]);
      const a = aimAngle(u, sim);
      if (a !== null) this.wedge(sim, camera, u.x, u.z, r.direct, a, `rgba(${rgb}, 0.06)`);
    }
  }

  private ring(sim: Sim, camera: THREE.Camera, cx: number, cz: number, radius: number): void {
    const ctx = this.ctx;
    const n = RING_SEGMENTS;
    let pen = false;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.sin(a) * radius;
      const z = cz + Math.cos(a) * radius;
      this.v.set(x, sim.map.groundY(x, z) + 1.5, z).project(camera);
      if (this.v.z > 1) { pen = false; continue; }
      const sx = (this.v.x * 0.5 + 0.5) * this.viewW;
      const sy = (-this.v.y * 0.5 + 0.5) * this.viewH;
      if (pen) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
      pen = true;
    }
    ctx.stroke();
  }

  private wedge(sim: Sim, camera: THREE.Camera, cx: number, cz: number, radius: number, aim: number, fill: string): void {
    const ctx = this.ctx;
    const n = WEDGE_SEGMENTS;
    ctx.beginPath();
    let ok = true;
    for (let i = -1; i <= n; i++) {
      // i = -1 is the apex, then the arc across WEDGE_ANGLE
      const apex = i < 0;
      const a = aim + (apex ? 0 : (i / n - 0.5) * WEDGE_ANGLE);
      const rr = apex ? 0 : radius;
      const x = cx + Math.sin(a) * rr;
      const z = cz + Math.cos(a) * rr;
      this.v.set(x, sim.map.groundY(x, z) + 1.5, z).project(camera);
      if (this.v.z > 1) { ok = false; break; }
      const sx = (this.v.x * 0.5 + 0.5) * this.viewW;
      const sy = (-this.v.y * 0.5 + 0.5) * this.viewH;
      if (apex) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    if (!ok) return;
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  private drawOrders(sim: Sim, u: Unit | undefined, camera: THREE.Camera): void {
    if (!u || !u.onMap) return;
    const ctx = this.ctx;
    const pts: [number, number][] = [];
    if (u.groupId >= 0) {
      const g = sim.groups.get(u.groupId);
      if (g?.path) pts.push([g.ax, g.az], ...g.path.slice(g.pathIdx));
    } else if (u.path) {
      pts.push([u.x, u.z], ...u.path.slice(u.pathIdx));
    }
    const o = u.currentOrder;
    const attack = o?.kind === 'attack';
    if (pts.length > 1) {
      ctx.strokeStyle = attack || o?.aggressive ? 'rgba(255, 120, 90, 0.7)' : 'rgba(140, 255, 150, 0.55)';
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let first = true;
      for (const [x, z] of pts) {
        const p = this.project(camera, x, sim.map.groundY(x, z) + 2, z);
        if (!p) continue;
        if (first) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
        first = false;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (attack) {
      const a = this.screen.get(u.id);
      if (o.targetDepotId) {
        const d = sim.depots.find((dp) => dp.id === o.targetDepotId);
        const b = d ? this.project(camera, d.x, d.y + 2, d.z) : null;
        if (a && b && a.visible) {
          ctx.strokeStyle = 'rgba(255, 80, 60, 0.8)';
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
      } else {
        const t = sim.units.get(o.targetId ?? -1);
        const b = t ? this.screen.get(t.id) : undefined;
        if (a && b && a.visible && b.visible) {
          ctx.strokeStyle = 'rgba(255, 80, 60, 0.8)';
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
  }

  private drawSymbol(u: Unit, p: ScreenPos, selected: boolean, scale: number, time: number): void {
    const ctx = this.ctx;
    const friend = u.side === this.side;
    const x = p.ix;
    const y = p.iy;
    // leader line from the symbol to the unit
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 9 * scale);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (time - u.hitAt < 0.6 && friend) {
      ctx.fillStyle = 'rgba(255, 60, 40, 0.5)';
      ctx.fillRect(x - 16 * scale, y - 12 * scale, 32 * scale, 24 * scale);
    }
    this.frame(x, y, scale, friend, u.spec.cls, selected);
    // strength bar under friendly symbols and damaged enemies
    const s = u.strength();
    if (friend || s < 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - 13 * scale, y + 11 * scale, 26 * scale, 3);
      ctx.fillStyle = s > 0.6 ? '#7ee07e' : s > 0.3 ? '#e8c84a' : '#e85a4a';
      ctx.fillRect(x - 13 * scale, y + 11 * scale, 26 * scale * s, 3);
    }
    if (u.dugIn) {
      const ty = y + (friend || s < 1 ? 19 : 14) * scale;
      const tw = 9 * scale;
      ctx.beginPath();
      ctx.moveTo(x - tw, ty);
      ctx.lineTo(x - tw * 0.55, ty - 4 * scale);
      ctx.lineTo(x + tw * 0.55, ty - 4 * scale);
      ctx.lineTo(x + tw, ty);
      ctx.strokeStyle = '#1d1a12';
      ctx.lineWidth = 3 * scale;
      ctx.stroke();
      ctx.strokeStyle = '#d9be6c';
      ctx.lineWidth = 1.6 * scale;
      ctx.stroke();
    }
    if (friend) {
      // passengers, hold fire, damage marks
      ctx.font = `600 ${Math.round(10 * scale)}px system-ui`;
      ctx.textAlign = 'left';
      let tag = '';
      if (u.passengers.length > 0) tag += `+${u.passengers.length}`;
      if (u.holdFire) tag += ' ⏸';
      if (u.immobilized) tag += ' ⚙';
      if (u.isAir && u.rearmLeft > 0) tag += ' ⛽';
      if (u.isInfantry && u.suppression > 0.7) tag += ' ↓';
      if (tag) {
        ctx.fillStyle = '#e8f4ff';
        ctx.fillText(tag.trim(), x + 15 * scale, y + 4);
      }
      if (u.groupId >= 0) {
        ctx.fillStyle = '#ffe38a';
        ctx.fillRect(x - 2, y - 16 * scale, 4, 3);
      }
      if (u.rank > 0) this.chevrons(x - 21 * scale, y - 2 * scale, scale, u.rank);
    }
  }

  /** Rank of an experienced crew: one gold chevron, veterans two. */
  private chevrons(x: number, y: number, scale: number, rank: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < rank; i++) {
      const cy = y + (i - (rank - 1) / 2) * 5 * scale;
      ctx.moveTo(x - 4.5 * scale, cy + 3 * scale);
      ctx.lineTo(x, cy);
      ctx.lineTo(x + 4.5 * scale, cy + 3 * scale);
    }
    ctx.strokeStyle = '#1d1a12';
    ctx.lineWidth = 3.6 * scale;
    ctx.stroke();
    ctx.strokeStyle = '#ffd24a';
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }

  /** APP-6 frame and branch sign. */
  private frame(x: number, y: number, scale: number, friend: boolean, cls: UnitClass, selected: boolean): void {
    const ctx = this.ctx;
    const c = friend ? FRIEND : HOSTILE;
    const w = 26 * scale;
    const h = 18 * scale;
    ctx.lineWidth = selected ? 2.5 : 1.2;
    ctx.fillStyle = c.fill;
    ctx.strokeStyle = selected ? '#ffffff' : c.line;
    ctx.beginPath();
    if (friend) {
      ctx.rect(x - w / 2, y - h / 2, w, h);
    } else {
      const r = h * 0.78;
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 1.05, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r * 1.05, y);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1.2 * scale;
    const iw = friend ? w * 0.5 : w * 0.34;
    const ih = friend ? h * 0.5 : h * 0.36;
    ctx.beginPath();
    switch (cls) {
      case 'tank':
        ctx.ellipse(x, y, iw * 0.8, ih * 0.6, 0, 0, Math.PI * 2);
        break;
      case 'ifv':
        ctx.ellipse(x, y, iw * 0.8, ih * 0.6, 0, 0, Math.PI * 2);
        ctx.moveTo(x - iw, y - ih);
        ctx.lineTo(x + iw, y + ih);
        ctx.moveTo(x + iw, y - ih);
        ctx.lineTo(x - iw, y + ih);
        break;
      case 'infantry':
        ctx.moveTo(x - iw, y - ih);
        ctx.lineTo(x + iw, y + ih);
        ctx.moveTo(x + iw, y - ih);
        ctx.lineTo(x - iw, y + ih);
        break;
      case 'truck':
        ctx.moveTo(x - iw, y);
        ctx.lineTo(x + iw, y);
        ctx.moveTo(x - iw * 0.55 + 2.5, y + ih * 0.6);
        ctx.arc(x - iw * 0.55, y + ih * 0.6, 2.5 * scale, 0, Math.PI * 2);
        ctx.moveTo(x + iw * 0.55 + 2.5, y + ih * 0.6);
        ctx.arc(x + iw * 0.55, y + ih * 0.6, 2.5 * scale, 0, Math.PI * 2);
        break;
      case 'aa':
        ctx.arc(x, y + ih, iw * 0.9, Math.PI, 0);
        break;
      case 'mortar':
        // tube pointing up from its baseplate
        ctx.moveTo(x, y + ih * 0.55);
        ctx.lineTo(x, y - ih * 0.8);
        ctx.moveTo(x - iw * 0.3, y - ih * 0.45);
        ctx.lineTo(x, y - ih * 0.8);
        ctx.lineTo(x + iw * 0.3, y - ih * 0.45);
        ctx.moveTo(x + 2.5 * scale, y + ih * 0.7);
        ctx.arc(x, y + ih * 0.7, 2.5 * scale, 0, Math.PI * 2);
        break;
      case 'artillery':
        ctx.stroke();
        ctx.fillStyle = c.line;
        ctx.beginPath();
        ctx.arc(x, y, Math.min(iw, ih) * 0.55, 0, Math.PI * 2);
        ctx.fill();
        return;
      case 'ew':
        // a mast with waves to both sides
        ctx.moveTo(x, y + ih * 0.8);
        ctx.lineTo(x, y - ih * 0.2);
        for (const s of [-1, 1]) {
          for (const r of [0.42, 0.78]) {
            const a0 = s > 0 ? -0.8 : Math.PI - 0.8;
            ctx.moveTo(x + Math.cos(a0) * iw * r, y - ih * 0.2 + Math.sin(a0) * iw * r);
            ctx.arc(x, y - ih * 0.2, iw * r, a0, a0 + 1.6);
          }
        }
        break;
      case 'supply':
        // supply bar and an ammunition round
        ctx.moveTo(x - iw, y + ih * 0.55);
        ctx.lineTo(x + iw, y + ih * 0.55);
        ctx.moveTo(x - iw * 0.18, y + ih * 0.3);
        ctx.lineTo(x - iw * 0.18, y - ih * 0.35);
        ctx.lineTo(x, y - ih * 0.7);
        ctx.lineTo(x + iw * 0.18, y - ih * 0.35);
        ctx.lineTo(x + iw * 0.18, y + ih * 0.3);
        ctx.closePath();
        break;
      case 'heli':
        ctx.moveTo(x - iw, y - ih);
        ctx.lineTo(x + iw, y + ih);
        ctx.lineTo(x + iw, y - ih);
        ctx.lineTo(x - iw, y + ih);
        ctx.closePath();
        break;
    }
    ctx.stroke();
  }

  private drawDrones(sim: Sim, camera: THREE.Camera, scale: number): void {
    const ctx = this.ctx;
    for (const d of sim.drones) {
      if (d.done || d.shotDown) continue;
      const friend = d.side === this.side;
      if (!friend && !d.visibleTo[this.side]) continue;
      const gy = Math.max(0, sim.map.heightAt(d.x, d.z));
      // faint vision ring on the ground for friendly recon / mission drones
      if (friend && d.visionRadius > 0) {
        ctx.strokeStyle = 'rgba(110, 235, 255, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        let started = false;
        for (let k = 0; k <= 36; k++) {
          const a = (k / 36) * Math.PI * 2;
          const rx = d.x + Math.cos(a) * d.visionRadius;
          const rz = d.z + Math.sin(a) * d.visionRadius;
          const rp = this.project(camera, rx, Math.max(0, sim.map.heightAt(rx, rz)) + 2, rz);
          if (!rp) continue;
          if (!started) {
            ctx.moveTo(rp[0], rp[1]);
            started = true;
          } else {
            ctx.lineTo(rp[0], rp[1]);
          }
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const sp = this.project(camera, d.x, d.y, d.z);
      if (!sp) continue;
      const gp = this.project(camera, d.x, gy + 1, d.z);
      if (gp) {
        ctx.strokeStyle = friend ? 'rgba(120, 230, 255, 0.35)' : 'rgba(255, 130, 100, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sp[0], sp[1]);
        ctx.lineTo(gp[0], gp[1]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const ix = sp[0];
      const iy = sp[1] - 18 * scale;
      const r = 9 * scale;
      ctx.fillStyle = friend ? 'rgba(110, 225, 255, 0.85)' : 'rgba(255, 130, 100, 0.85)';
      ctx.strokeStyle = friend ? '#0c2a44' : '#4a0b0b';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      // small UAV delta/wing silhouette inside a diamond
      ctx.moveTo(ix, iy - r);
      ctx.lineTo(ix + r * 1.15, iy);
      ctx.lineTo(ix, iy + r);
      ctx.lineTo(ix - r * 1.15, iy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      if (d.kind === 'mission' || d.kind === 'lancet') {
        ctx.moveTo(ix - r * 0.65, iy + r * 0.15);
        ctx.lineTo(ix, iy - r * 0.45);
        ctx.lineTo(ix + r * 0.65, iy + r * 0.15);
      } else {
        ctx.moveTo(ix - r * 0.45, iy - r * 0.45);
        ctx.lineTo(ix + r * 0.45, iy + r * 0.45);
        ctx.moveTo(ix + r * 0.45, iy - r * 0.45);
        ctx.lineTo(ix - r * 0.45, iy + r * 0.45);
      }
      ctx.stroke();
      if (friend) {
        ctx.fillStyle = '#d8f6ff';
        ctx.font = `600 ${Math.round(9 * scale)}px system-ui`;
        ctx.textAlign = 'center';
        const tag = d.kind === 'fpv' ? 'FPV' : d.kind === 'lancet' ? 'LANCET' : d.kind === 'mission' ? 'UAV' : 'DRON';
        if (d.jammed) ctx.fillStyle = '#e0b8ff';
        ctx.fillText(d.jammed ? `${tag} ZAKŁÓCONY` : tag, ix, iy - r - 3);
      }
    }
  }

  private drawModeCursor(controls: Controls): void {
    const ctx = this.ctx;
    const LABEL: Record<string, string> = {
      attackMove: 'ATAK W RUCHU', unloadAt: 'WYSADŹ TUTAJ', airstrike: 'CEL NALOTU', airstrike2: 'CEL UDERZENIA F-35A',
      reconMission: 'ROZPOZNANIE DRONEM', droneRecon: 'DRON ROZPOZNAWCZY (3 km)', droneFpv: 'DRON FPV (5 km)',
      rally: 'PUNKT ZBIÓRKI', fireMission: 'OSTRZAŁ POŚREDNI', fireSmoke: 'ZASŁONA DYMNA',
      fireLight: 'POCISK OŚWIETLAJĄCY', layMines: 'POLE MINOWE', digIn: 'STANOWISKO Z WORKÓW',
    };
    const label = controls.mode === 'build' ? `${buildLabel(controls.buildKind).toUpperCase()}  ${BASE.buildings[controls.buildKind].cost} PD` : LABEL[controls.mode] ?? '';
    const support = controls.mode === 'airstrike' || controls.mode === 'airstrike2';
    const drone = controls.mode === 'reconMission' || controls.mode === 'droneRecon';
    const smoke = controls.mode === 'fireSmoke';
    ctx.strokeStyle = smoke ? '#e0e0e0' : drone ? '#70e8ff' : support ? '#ffb030' : '#ff7a5a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(controls.mouseX, controls.mouseY, support || drone ? 24 : controls.mode.startsWith('fire') ? 18 : 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = drone ? '#ccf6ff' : '#ffe0c0';
    ctx.font = '700 11px system-ui';
    ctx.textAlign = 'left';
    ctx.fillText(label, controls.mouseX + 16, controls.mouseY - 12);
  }
}
