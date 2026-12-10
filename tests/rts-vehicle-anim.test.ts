import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  animKinds, bankTarget, directElevation, heliPitchTarget, indirectElevation, recoilFor, recoilOffset, ROTOR_IDLE,
  rotorSpunUp, stepRamp, stepRotor, stepToward, type RampState,
} from '../src/rts/render/vehicleAnim';

const DEG = Math.PI / 180;

describe('gun elevation', () => {
  it('follows the target height with a small lift and stays in -8..+20 degrees', () => {
    expect(directElevation(0, 1000)).toBeGreaterThan(0);
    expect(directElevation(0, 1000)).toBeLessThan(3 * DEG);
    expect(directElevation(500, 100)).toBeCloseTo(20 * DEG, 6);
    expect(directElevation(-500, 100)).toBeCloseTo(-8 * DEG, 6);
    expect(directElevation(500, 100, 60)).toBeGreaterThan(20 * DEG);
  });

  it('lays artillery high: 65 degrees close, 35 degrees far', () => {
    expect(indirectElevation(500)).toBeCloseTo(65 * DEG, 6);
    expect(indirectElevation(30000)).toBeCloseTo(35 * DEG, 6);
    expect(indirectElevation(8000)).toBeLessThan(indirectElevation(4000));
  });

  it('moves at a limited rate', () => {
    expect(stepToward(0, 1, 0.1)).toBeCloseTo(0.1, 9);
    expect(stepToward(0.95, 1, 0.1)).toBe(1);
    expect(stepToward(0, -1, 0.25)).toBeCloseTo(-0.25, 9);
  });
});

describe('recoil', () => {
  it('kicks back quickly and returns in about a quarter second', () => {
    expect(recoilOffset(-1, 0.35)).toBe(0);
    expect(recoilOffset(0, 0.35)).toBe(0);
    expect(recoilOffset(0.04, 0.35)).toBeCloseTo(0.35, 6);
    expect(recoilOffset(0.1, 0.35)).toBeLessThan(0.35);
    expect(recoilOffset(0.1, 0.35)).toBeGreaterThan(0.1);
    expect(recoilOffset(0.3, 0.35)).toBe(0);
  });

  it('is nothing for missiles and a kick for big guns', () => {
    expect(recoilFor('atgm')).toBeNull();
    expect(recoilFor('sam')).toBeNull();
    expect(recoilFor('mlrs')).toBeNull();
    expect(recoilFor('gun')?.slide).toBe(0.35);
    expect(recoilFor('gun')?.kick).toBeGreaterThan(0);
    expect(recoilFor('autocannon')?.slide).toBe(0.15);
    expect(recoilFor('autocannon')?.kick).toBe(0);
  });
});

describe('loading ramp', () => {
  it('opens in about 1.2 s, holds 3 s after the last trigger, then closes', () => {
    const s: RampState = { t: 0, hold: 0 };
    expect(stepRamp(s, 0.1, false)).toBe(0);
    let v = 0;
    for (let i = 0; i < 12; i++) v = stepRamp(s, 0.1, i === 0);
    expect(v).toBeCloseTo(1, 5);
    for (let i = 0; i < 15; i++) v = stepRamp(s, 0.1, false); // 2.7 s after the trigger: still held
    expect(v).toBeCloseTo(1, 5);
    for (let i = 0; i < 8; i++) v = stepRamp(s, 0.1, false); // hold ran out, closing
    expect(v).toBeLessThan(1);
    for (let i = 0; i < 20; i++) v = stepRamp(s, 0.1, false);
    expect(v).toBe(0);
  });

  it('stays open while the trigger lasts', () => {
    const s: RampState = { t: 0, hold: 0 };
    let v = 0;
    for (let i = 0; i < 100; i++) v = stepRamp(s, 0.1, true);
    expect(v).toBe(1);
  });
});

describe('helicopter', () => {
  it('spins the rotor down to 30 % in 4 s and back up', () => {
    let r = 1;
    for (let i = 0; i < 40; i++) r = stepRotor(r, false, 0.1);
    expect(r).toBeCloseTo(ROTOR_IDLE, 6);
    for (let i = 0; i < 20; i++) r = stepRotor(r, true, 0.1);
    expect(r).toBeGreaterThan(ROTOR_IDLE);
    expect(r).toBeLessThan(1);
  });

  it('is spun up only when airborne or moving and not rearming', () => {
    expect(rotorSpunUp(30, 0, 0)).toBe(true);
    expect(rotorSpunUp(0, 20, 0)).toBe(true);
    expect(rotorSpunUp(0, 0, 0)).toBe(false);
    expect(rotorSpunUp(30, 10, 5)).toBe(false);
  });

  it('banks into turns by at most 25 degrees and flares when braking', () => {
    expect(bankTarget(0, 50)).toBeCloseTo(0, 9);
    expect(bankTarget(1, 60)).toBeCloseTo(-25 * DEG, 6);
    expect(bankTarget(-1, 60)).toBeCloseTo(25 * DEG, 6);
    expect(heliPitchTarget(40, -10)).toBeLessThan(heliPitchTarget(40, 0));
    expect(heliPitchTarget(40, 10)).toBeGreaterThan(heliPitchTarget(40, 0));
  });
});

describe('_anim attribute', () => {
  it('reads the kinds present, and nothing when the attribute is missing', () => {
    const plain = new THREE.BufferGeometry();
    expect(animKinds(plain)).toBe(0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('_anim', new THREE.Uint8BufferAttribute([0, 0, 0, 0, 1, 1, 0, 0, 3, 0, 0, 0, 2, 0, 0, 0], 4));
    expect(animKinds(g)).toBe((1 << 1) | (1 << 2) | (1 << 3));
  });
});
