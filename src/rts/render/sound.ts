// Battle sounds synthesised with WebAudio (no samples): tank guns, autocannon and AA bursts,
// missile launches, small-arms crackle, explosions and bombs. Loudness falls with distance from
// the point the camera looks at and with the camera's height, and with a delay of sound speed.

import type { SimEvent } from '../sim/sim';

const SPEED_OF_SOUND = 343;

export class BattleSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private budget = 0;
  private buzzOsc: OscillatorNode | null = null;
  private buzzGain: GainNode | null = null;

  /** Browsers allow audio only after a user gesture: call from a click. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  setVolume(v: number): void {
    if (this.master) this.master.gain.value = v;
  }

  /** Faint continuous buzzing when a live drone flies close to the camera. */
  updateDroneBuzz(drones: readonly { x: number; y: number; z: number; done: boolean; shotDown: boolean; kind: string }[], cx: number, cy: number, cz: number): void {
    if (!this.ctx || !this.master) return;
    let minD = 240;
    let closestKind = '';
    for (const d of drones) {
      if (d.done || d.shotDown) continue;
      const dist = Math.hypot(d.x - cx, d.y - cy, d.z - cz);
      if (dist < minD) {
        minD = dist;
        closestKind = d.kind;
      }
    }
    if (!closestKind) {
      if (this.buzzGain) this.buzzGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }
    if (!this.buzzOsc || !this.buzzGain) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 220;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 420;
      filter.Q.value = 2.5;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(filter).connect(gain).connect(this.master);
      osc.start();
      this.buzzOsc = osc;
      this.buzzGain = gain;
    }
    const f = closestKind === 'mission' ? 125 : closestKind === 'lancet' ? 170 : closestKind === 'fpv' ? 280 : 210;
    const g = 0.03 * (1 - minD / 240) ** 2;
    this.buzzOsc.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.08);
    this.buzzGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.08);
  }

  /** Plays the events heard from the listener's ground point (lx, lz) at camera height `lh`. */
  handle(events: SimEvent[], lx: number, lz: number, lh: number): void {
    if (!this.ctx) return;
    // cap voices per frame so a big fight does not overload the mixer
    this.budget = 14;
    for (const e of events) {
      if (this.budget <= 0) break;
      if (e.t === 'shot') {
        const kind = e.kind;
        if (kind === 'gun') this.boom(e.x, e.z, lx, lz, lh, 1.0, 90, 0.9);
        else if (kind === 'howitzer') this.boom(e.x, e.z, lx, lz, lh, 1.35, 70, 1.2);
        else if (kind === 'mlrs') {
          this.boom(e.x, e.z, lx, lz, lh, 1.1, 110, 0.8);
          this.hiss(e.x, e.z, lx, lz, lh);
        }
        else if (kind === 'mortar') this.boom(e.x, e.z, lx, lz, lh, 0.6, 140, 0.6);
        else if (kind === 'autocannon' || kind === 'aagun') this.burst(e.x, e.z, lx, lz, lh, 0.35, 900, kind === 'aagun' ? 6 : 3, 0.07);
        else if (kind === 'atgm' || kind === 'rocket' || kind === 'sam') this.hiss(e.x, e.z, lx, lz, lh);
        else this.burst(e.x, e.z, lx, lz, lh, 0.12, 2400, 5, 0.09);
      } else if (e.t === 'impact' && e.size > 0.5) {
        this.boom(e.x, e.z, lx, lz, lh, 0.5 * e.size, 70, 0.8);
      } else if (e.t === 'death') {
        this.boom(e.x, e.z, lx, lz, lh, e.catastrophic ? 1.4 : 0.8, 55, 1.6);
      } else if (e.t === 'bomb') {
        this.boom(e.x, e.z, lx, lz, lh, 2.0, 45, 2.0);
      } else if (e.t === 'incoming') {
        this.whistle(e.x, e.z, lx, lz, lh, e.size);
      } else if (e.t === 'smoke') {
        this.burst(e.x, e.z, lx, lz, lh, 0.3, 1200, 2, 0.15);
      } else if (e.t === 'hit') {
        this.burst(e.x, e.z, lx, lz, lh, 0.25, 3000, 1, 0);
      }
    }
  }

  private gainFor(x: number, z: number, lx: number, lz: number, lh: number): { g: number; delay: number } {
    const d = Math.hypot(x - lx, z - lz, lh);
    return { g: Math.min(1, 220 / Math.max(60, d)), delay: d / SPEED_OF_SOUND };
  }

  private source(gain: number, delay: number, cutoff: number, dur: number): { src: AudioBufferSourceNode; env: GainNode; t: number } | null {
    const ctx = this.ctx!;
    if (gain < 0.02) return null;
    this.budget--;
    const t = ctx.currentTime + Math.min(delay, 4);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    src.connect(filter).connect(env).connect(this.master!);
    src.start(t, Math.random());
    src.stop(t + dur + 0.1);
    return { src, env, t };
  }

  private boom(x: number, z: number, lx: number, lz: number, lh: number, size: number, cutoff: number, dur: number): void {
    const { g, delay } = this.gainFor(x, z, lx, lz, lh);
    this.boomAt(g * size, cutoff, dur, delay);
  }

  private boomAt(gain: number, cutoff: number, dur: number, delay = 0): void {
    const s = this.source(gain, delay, cutoff * 4, dur);
    if (!s) return;
    s.env.gain.linearRampToValueAtTime(Math.min(1.5, gain * 1.6), s.t + 0.01);
    s.env.gain.exponentialRampToValueAtTime(0.001, s.t + dur);
  }

  private burst(x: number, z: number, lx: number, lz: number, lh: number, size: number, cutoff: number, rounds: number, gap: number): void {
    const { g, delay } = this.gainFor(x, z, lx, lz, lh);
    const dur = rounds * gap + 0.12;
    const s = this.source(g * size, delay, cutoff, dur);
    if (!s) return;
    for (let k = 0; k < rounds; k++) {
      const t0 = s.t + k * gap * (0.8 + Math.random() * 0.4);
      s.env.gain.setValueAtTime(g * size, t0);
      s.env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.06);
    }
  }

  /** The falling whistle of a shell in its last two seconds. */
  private whistle(x: number, z: number, lx: number, lz: number, lh: number, size: number): void {
    const { g, delay } = this.gainFor(x, z, lx, lz, lh);
    const gain = g * 0.18 * size;
    if (gain < 0.02 || this.budget <= 0) return;
    this.budget--;
    const ctx = this.ctx!;
    const t = ctx.currentTime + Math.min(delay, 4);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1400 + Math.random() * 300, t);
    osc.frequency.exponentialRampToValueAtTime(380, t + 2.1);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + 1.2);
    env.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    osc.connect(env).connect(this.master!);
    osc.start(t);
    osc.stop(t + 2.3);
  }

  private hiss(x: number, z: number, lx: number, lz: number, lh: number): void {
    const { g, delay } = this.gainFor(x, z, lx, lz, lh);
    const s = this.source(g * 0.5, delay, 3500, 1.4);
    if (!s) return;
    s.env.gain.linearRampToValueAtTime(g * 0.6, s.t + 0.05);
    s.env.gain.exponentialRampToValueAtTime(0.001, s.t + 1.4);
  }
}
