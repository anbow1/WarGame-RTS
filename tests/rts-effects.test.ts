import { describe, expect, it } from 'vitest';
import { impactCloud, isRocketRound, particleDepthAlpha, smokeScreenAlphaFade, smokeSizeAlphaCap, trailSpacing } from '../src/rts/render/effects';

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
  it('fades big puffs at close camera depths while keeping small puffs and distant screens full', () => {
    // Small puffs (<= 6 m) keep full alpha beyond 1.2 * psize
    expect(particleDepthAlpha(6, 4)).toBe(1);
    expect(particleDepthAlpha(1, 4)).toBe(0);
    // Huge puffs (> 10 m) fade strongly when close (20-35 m) to avoid a grey veil
    expect(particleDepthAlpha(16, 20)).toBe(0);
    expect(particleDepthAlpha(25, 20)).toBeLessThan(0.25);
    // At normal RTS distance (e.g. 150 m), smoke screens stay at full alpha
    expect(particleDepthAlpha(150, 22)).toBe(1);
    expect(particleDepthAlpha(150, 30)).toBe(1);
  });
  it('caps per-particle alpha only for huge smoke puffs', () => {
    expect(smokeSizeAlphaCap(4)).toBe(1);
    expect(smokeSizeAlphaCap(6)).toBe(1);
    expect(smokeSizeAlphaCap(15)).toBeLessThan(0.6);
    expect(smokeSizeAlphaCap(24)).toBeCloseTo(0.3, 5);
  });
  it('fades smoke puffs whose screen-space size dominates the viewport while leaving distant smoke intact', () => {
    expect(smokeScreenAlphaFade(150, 22)).toBe(1);
    expect(smokeScreenAlphaFade(6, 4)).toBe(1);
    expect(smokeScreenAlphaFade(5, 5)).toBeLessThan(0.5);
    expect(smokeScreenAlphaFade(4, 8)).toBe(0);
    expect(smokeScreenAlphaFade(0, 4)).toBe(0);
  });
});
