// Battle sounds with WebAudio: recordings from public/sounds (what is played when: soundBank.ts),
// placed left or right of the view, muffled and late with distance. Until the recordings are loaded,
// or where one is missing, the same sounds are synthesised from noise.

import type { Sim, SimEvent } from '../sim/sim';
import type { WeatherId } from '../sim/weatherRules';
import { AIRSTRIKE, MISSION_JETS } from '../config';
import { airCutoff, type Cue, cuesFor, gainAt, GROUPS, type Listener, LOOP_PAD_S, LOOPS, type LoopName, loopMix, passesIn, SHOTS } from './soundBank';

const SPEED_OF_SOUND = 343;
const BASE = `${import.meta.env.BASE_URL}sounds/`;
/** most recordings playing at once; the quieter kinds stop earlier (by rank) */
const MAX_VOICES = 30;
/** the loudest part of a jet's fly-by recording comes this long after its start (s) */
const JET_PEAK_S = 2.4;

export class BattleSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private volume = 0.7;
  private budget = 0;
  private voices = 0;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loops = new Map<LoopName, { src: AudioBufferSourceNode; gain: GainNode }>();
  private readonly lastPlayed = new Map<string, number>();
  private readonly jetsHeard = new Set<number>();
  private nextThunder = 0;
  private mixAt = 0;
  private buzzOsc: OscillatorNode | null = null;
  private buzzGain: GainNode | null = null;

  /** `extra`: more recordings to load, played by others (the radio) */
  constructor(private readonly extra: readonly string[] = []) {
    // a hidden page draws no frames, but its loops would play on
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
  }

  /** Browsers allow audio only after a user gesture: call from a click. */
  unlock(): void {
    if (this.ctx) {
      // iPadOS stops the sound after a call or when another app plays; the next touch brings it back
      if (this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    // the compressor lifts what it has squeezed: bring its peaks back under full scale
    const out = ctx.createGain();
    out.gain.value = 0.8;
    this.master.connect(comp).connect(out).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    void this.load();
  }

  /** the sound graph, for other sounds of the page (the radio) */
  get output(): { ctx: AudioContext; node: AudioNode } | null {
    return this.ctx && this.master ? { ctx: this.ctx, node: this.master } : null;
  }

  /** a loaded recording by file name */
  recording(name: string): AudioBuffer | undefined {
    return this.buffers.get(name);
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  /** Fetches the recordings, a few at a time; a failed one stays synthesised. */
  private async load(): Promise<void> {
    const names: string[] = [...Object.values(SHOTS).flat(), ...LOOPS, ...this.extra];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < names.length) {
        const name = names[next++]!;
        try {
          const res = await fetch(`${BASE}${name}.mp3`);
          if (!res.ok) throw new Error(String(res.status));
          this.buffers.set(name, await this.ctx!.decodeAudioData(await res.arrayBuffer()));
        } catch (e) {
          console.warn(`sound ${name}:`, e);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  /** Plays the events heard by the listener; `rightX, rightZ` is the direction of the right edge of the view. */
  handle(sim: Sim, me: Listener, rightX: number, rightZ: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    // cap voices per frame so a big fight does not overload the mixer
    this.budget = 14;
    for (const e of sim.events) {
      if (this.budget <= 0) break;
      if (e.t === 'incoming') this.whistle(e.x, e.z, me.x, me.z, me.h, e.size);
      const unitId = e.t === 'shot' || e.t === 'death' ? e.unitId : -1;
      for (const c of cuesFor(e, unitId >= 0 ? sim.units.get(unitId) : undefined)) this.play(c, me, rightX, rightZ, e);
    }
    this.jets(sim, me, rightX, rightZ);
  }

  /** A building coming down (seen by the drawing code, not a battle event). */
  collapse(x: number, z: number, me: Listener, rightX: number, rightZ: number): void {
    this.budget = Math.max(this.budget, 1);
    this.play({ group: 'collapse', x, z, gain: 1, rate: 1 }, me, rightX, rightZ, null);
  }

  /** Engines, rotors, fires and weather around the listener; `quiet` while the game stands still. */
  ambient(sim: Sim, side: number, me: Listener, weather: WeatherId, quiet: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || ctx.currentTime < this.mixAt) return;
    this.mixAt = ctx.currentTime + 0.12;
    const mix = loopMix(sim, side, me, weather);
    for (const name of LOOPS) {
      const want = quiet && name !== 'rain' && name !== 'wind' && name !== 'birds' && name !== 'crickets' ? 0 : mix[name].gain;
      let l = this.loops.get(name);
      if (!l) {
        const buf = this.buffers.get(name);
        if (!buf || want < 0.01) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.loopStart = LOOP_PAD_S;
        src.loopEnd = buf.duration - LOOP_PAD_S;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(this.master!);
        src.start(0, LOOP_PAD_S + Math.random() * (buf.duration - 2 * LOOP_PAD_S));
        l = { src, gain };
        this.loops.set(name, l);
      }
      l.gain.gain.setTargetAtTime(want, ctx.currentTime, 0.25);
      l.src.playbackRate.setTargetAtTime(mix[name].rate, ctx.currentTime, 0.5);
      // a silent loop costs work on a tablet: drop it once it has faded out
      if (want < 0.004 && l.gain.gain.value < 0.004) {
        l.src.stop();
        l.gain.disconnect();
        this.loops.delete(name);
      }
    }
    if (!quiet && (weather === 'rain' || weather === 'storm')) {
      if (this.nextThunder === 0) this.nextThunder = ctx.currentTime + 12 + Math.random() * 30;
      else if (ctx.currentTime > this.nextThunder) {
        this.nextThunder = ctx.currentTime + 35 + Math.random() * 70;
        this.start(SHOTS.thunder[Math.floor(Math.random() * SHOTS.thunder.length)]!, GROUPS.thunder.gain * (0.5 + Math.random() * 0.5), 0.85 + Math.random() * 0.2, 0, Math.random() * 1.6 - 0.8, 6000);
      }
    }
  }

  /** The roar of a strike jet, timed so that it is loudest as the jet passes the listener. */
  private jets(sim: Sim, me: Listener, rightX: number, rightZ: number): void {
    for (const s of sim.airstrikes) {
      if (this.jetsHeard.has(s.id) || s.shotDown) continue;
      const spec = s.aircraft ? MISSION_JETS[s.aircraft] : AIRSTRIKE[sim.factions[s.side]];
      const { t, d } = passesIn(s.x, s.z, s.dx, s.dz, spec.speed, me);
      if (t + d / SPEED_OF_SOUND > JET_PEAK_S) continue;
      this.jetsHeard.add(s.id);
      if (t > -2) this.play({ group: 'jet', x: me.x + (s.x - me.x) * 0.2 + s.dx * d * 0.5, z: me.z + (s.z - me.z) * 0.2 + s.dz * d * 0.5, gain: gainAt(d, 3000) / Math.max(0.05, gainAt(d * 0.5, 6000)), rate: 1 }, me, rightX, rightZ, null, 0);
    }
  }

  private play(c: Cue, me: Listener, rightX: number, rightZ: number, e: SimEvent | null, delay?: number): void {
    const ctx = this.ctx;
    if (!ctx || this.budget <= 0) return;
    const group = GROUPS[c.group];
    const dx = c.x - me.x;
    const dz = c.z - me.z;
    const d = Math.hypot(dx, dz, me.h);
    const gain = gainAt(d, group.carry) * group.gain * c.gain;
    if (gain < 0.012) return;
    const names = SHOTS[c.group].filter((n) => this.buffers.has(n));
    if (names.length === 0) {
      if (e) this.synth(e, me.x, me.z, me.h);
      return;
    }
    // small sounds give way when much is going on, and the same sound does not start twice at once
    if (this.voices >= MAX_VOICES - (4 - group.rank) * 4) return;
    const when = delay ?? Math.min(4, d / SPEED_OF_SOUND);
    let name = names[Math.floor(Math.random() * names.length)]!;
    const at = ctx.currentTime + when;
    if (Math.abs(at - (this.lastPlayed.get(name) ?? -9)) < 0.03) {
      name = names[(names.indexOf(name) + 1) % names.length]!;
      if (Math.abs(at - (this.lastPlayed.get(name) ?? -9)) < 0.03) return;
    }
    this.lastPlayed.set(name, at);
    this.budget--;
    const side = (dx * rightX + dz * rightZ) / Math.max(120, d);
    this.start(name, gain, c.rate * (1 + (Math.random() * 2 - 1) * group.vary), when, side * 0.8, airCutoff(d));
  }

  private start(name: string, gain: number, rate: number, delay: number, pan: number, cutoff: number): void {
    const buf = this.buffers.get(name);
    if (!buf || !this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.3;
    filter.frequency.value = Math.min(cutoff, ctx.sampleRate * 0.45);
    const env = ctx.createGain();
    env.gain.value = gain;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(filter).connect(env).connect(panner).connect(this.master!);
    this.voices++;
    src.onended = () => {
      this.voices--;
      panner.disconnect();
    };
    src.start(ctx.currentTime + delay);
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

  /** The sound of an event made from noise, for a recording that is not there. */
  private synth(e: SimEvent, lx: number, lz: number, lh: number): void {
    if (e.t === 'shot') {
      const kind = e.kind;
      if (kind === 'gun') this.boom(e.x, e.z, lx, lz, lh, 1.0, 90, 0.9);
      else if (kind === 'howitzer') this.boom(e.x, e.z, lx, lz, lh, 1.35, 70, 1.2);
      else if (kind === 'mlrs') {
        this.boom(e.x, e.z, lx, lz, lh, 1.1, 110, 0.8);
        this.hiss(e.x, e.z, lx, lz, lh);
      } else if (kind === 'mortar') this.boom(e.x, e.z, lx, lz, lh, 0.6, 140, 0.6);
      else if (kind === 'autocannon' || kind === 'aagun') this.burst(e.x, e.z, lx, lz, lh, 0.35, 900, kind === 'aagun' ? 6 : 3, 0.07);
      else if (kind === 'atgm' || kind === 'rocket' || kind === 'sam') this.hiss(e.x, e.z, lx, lz, lh);
      else this.burst(e.x, e.z, lx, lz, lh, 0.12, 2400, 5, 0.09);
    } else if (e.t === 'impact') {
      this.boom(e.x, e.z, lx, lz, lh, 0.5 * e.size, 70, 0.8);
    } else if (e.t === 'death') {
      this.boom(e.x, e.z, lx, lz, lh, e.catastrophic ? 1.4 : 0.8, 55, 1.6);
    } else if (e.t === 'bomb') {
      this.boom(e.x, e.z, lx, lz, lh, 2.0, 45, 2.0);
    } else if (e.t === 'smoke') {
      this.burst(e.x, e.z, lx, lz, lh, 0.3, 1200, 2, 0.15);
    } else if (e.t === 'hit') {
      this.burst(e.x, e.z, lx, lz, lh, 0.25, 3000, 1, 0);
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
