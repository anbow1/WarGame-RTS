import { describe, expect, it } from 'vitest';
import { impactCloud, isRocketRound, trailSpacing } from '../src/rts/render/effects';

describe('effects helpers', () => {
  it('small rounds leave no lingering cloud', () => {
    expect(impactCloud(0.6, true).puffs).toBe(0);
    expect(impactCloud(1.15, true).puffs).toBe(0);
  });
  it('heavy rounds leave a long cloud that scales and is halved on low quality', () => {
    const hi = impactCloud(5, true);
    const lo = impactCloud(5, false);
    expect(hi.life).toBeGreaterThanOrEqual(18);
    expect(hi.life).toBeLessThanOrEqual(28);
    expect(lo.puffs).toBeLessThan(hi.puffs);
    expect(impactCloud(8, true).radius).toBeGreaterThan(impactCloud(3, true).radius);
  });
  it('trail spacing is longer on low quality', () => {
    expect(trailSpacing(false)).toBeGreaterThan(trailSpacing(true));
  });
  it('recognises rockets', () => {
    expect(isRocketRound({ guided: true, label: 'x' })).toBe(true);
    expect(isRocketRound({ guided: false, label: '227 mm GMLRS HE' })).toBe(true);
    expect(isRocketRound({ guided: false, label: '120 mm DM11 HE' })).toBe(false);
  });
});
