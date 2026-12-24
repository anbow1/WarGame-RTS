// What the range display shows for a selected unit (pure logic, tested).

import { isIndirectWeapon, type UnitSpec } from '../config';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { WeatherRules } from '../sim/weatherRules';

export interface UnitRanges {
  /** longest direct-fire weapon range against ground (m), 0 = none */
  direct: number;
  /** indirect weapon (mortar, howitzer, rocket artillery) max and min range, 0 = none */
  indirectMax: number;
  indirectMin: number;
}

export function unitRanges(u: Unit): UnitRanges {
  let direct = 0;
  let indirectMax = 0;
  let indirectMin = 0;
  for (const w of u.weapons) {
    const s = w.spec;
    if (s.range <= 0) continue;
    if (isIndirectWeapon(s.kind)) {
      if (s.range > indirectMax) {
        indirectMax = s.range;
        indirectMin = s.minRange ?? 0;
      }
    } else if (s.range > direct) {
      direct = s.range;
    }
  }
  return { direct, indirectMax, indirectMin };
}

/** Unit card optics line, noting thermal sights when fitted and what the weather leaves of the range. */
export function unitOpticsLabel(spec: Pick<UnitSpec, 'optics' | 'thermal'>, wx?: WeatherRules): string {
  let left = '';
  if (wx?.on) {
    const m = spec.thermal ? Math.min(spec.optics * wx.thermal, wx.thermalCap) : Math.min(spec.optics * wx.optic, wx.opticCap);
    left = ` (${wx.name.toLowerCase()}: ${Math.round(m / 50) * 50} m)`;
  }
  return `Optyka: ${spec.optics} m${left}${spec.thermal ? ' · Termowizja' : ''}`;
}

/** Direction (heading convention: forward = (sin a, cos a)) the unit is aiming or about to face, or null. */
export function aimAngle(u: Unit, sim: Sim): number | null {
  const order = u.currentOrder;
  let tid = order?.kind === 'attack' ? (order.targetId ?? -1) : -1;
  if (tid < 0) for (const w of u.weapons) if (w.targetId >= 0) { tid = w.targetId; break; }
  const t = tid >= 0 ? sim.units.get(tid) : undefined;
  if (t && t.onMap) return Math.atan2(t.x - u.x, t.z - u.z);
  if (u.wantHeading !== null) return u.wantHeading;
  if (u.turretYaw !== 0 || u.speed > 0.1) return u.heading + u.turretYaw;
  return null;
}
