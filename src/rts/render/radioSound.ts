// The sound of the radio: the click of the key, hiss behind the voice and the tail when it is
// released. American crews answer with recorded voices; reports may be read out by the Polish voice
// of the device, if it has one.

import type { Faction } from '../config';
import type { RadioKind } from '../ui/radio';
import type { BattleSound } from './sound';

/** voice: hiss and the device's voice; noise: hiss only; text: silent list; off: no reports */
export type RadioMode = 'voice' | 'noise' | 'text' | 'off';

export function parseRadioMode(v: string | null): RadioMode {
  return v === 'voice' || v === 'text' || v === 'off' ? v : 'noise';
}

/** Recorded voices by army and report (public/sounds). Recordings of other armies go here. */
export const RADIO_CLIPS: Partial<Record<Faction, Partial<Record<RadioKind, readonly string[]>>>> = {
  nato: {
    ackMove: ['us_roger1', 'us_roger2', 'us_roger3', 'us_positive1'],
    ackAttack: ['us_engaging1', 'us_roger3'],
    ackFire: ['us_roger1', 'us_standby1'],
    ack: ['us_roger2', 'us_roger3', 'us_positive1'],
    casualties: ['us_wounded1'],
  },
};
export const RADIO_CLIP_NAMES = [...new Set(Object.values(RADIO_CLIPS).flatMap((c) => Object.values(c).flat()))];

/** answers to orders do not come more often than this (s) */
const ACK_GAP_S = 1.6;

export class RadioSound {
  mode: RadioMode = 'noise';
  volume = 0.7;
  private busyUntil = 0;
  private ackAt = -10;
  private noise: AudioBuffer | null = null;

  constructor(private readonly sound: BattleSound, private readonly faction: Faction) {}

  /** Lets the device speak later: iPadOS allows it only after a first word inside a touch. */
  prime(): void {
    if (this.mode !== 'voice' || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  ack(kind: RadioKind, speech: string, army?: Faction): void {
    const now = performance.now() / 1000;
    if (now - this.ackAt < ACK_GAP_S) return;
    this.ackAt = now;
    this.play(kind, speech, 0.6, army);
  }

  report(kind: RadioKind, speech: string, army?: Faction): void {
    this.play(kind, speech, 1, army);
  }

  private play(kind: RadioKind, speech: string, loud: number, army?: Faction): void {
    if (this.mode === 'off' || this.mode === 'text' || this.volume === 0) return;
    const out = this.sound.output;
    if (!out || out.ctx.state !== 'running') return;
    const { ctx, node } = out;
    const t = Math.max(ctx.currentTime + 0.02, this.busyUntil);
    // several at once: only the first is heard
    if (t > ctx.currentTime + 0.6) return;
    const clips = RADIO_CLIPS[army ?? this.faction]?.[kind]?.map((n) => this.sound.recording(n)).filter((b) => b !== undefined) ?? [];
    const clip = clips.length > 0 ? clips[Math.floor(Math.random() * clips.length)]! : null;
    const voice = !clip && this.mode === 'voice' ? polishVoice() : null;
    const dur = clip ? clip.duration + 0.12 : voice ? 0.6 + speech.length * 0.062 : loud < 1 ? 0.18 : 0.5;
    this.hiss(ctx, node, t, dur, loud);
    if (clip) {
      const src = ctx.createBufferSource();
      src.buffer = clip;
      const g = ctx.createGain();
      g.gain.value = 0.55 * loud;
      src.connect(g).connect(node);
      src.start(t + 0.07);
    } else if (voice) {
      const u = new SpeechSynthesisUtterance(speech);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 1.15;
      u.pitch = 0.85;
      u.volume = Math.min(1, this.volume * 1.2);
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    }
    this.busyUntil = t + dur + 0.12;
  }

  /** Key click, narrow hiss for `dur` seconds, and the squelch tail. */
  private hiss(ctx: AudioContext, node: AudioNode, t: number, dur: number, loud: number): void {
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1700;
    band.Q.value = 0.9;
    const g = ctx.createGain();
    const v = 0.16 * loud;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v * 1.8, t + 0.004);
    g.gain.exponentialRampToValueAtTime(v * 0.25, t + 0.05);
    g.gain.setValueAtTime(v * 0.25, t + dur);
    g.gain.linearRampToValueAtTime(v, t + dur + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.11);
    src.connect(band).connect(g).connect(node);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.14);
  }
}

/** The device's Polish voice, or null. */
export function polishVoice(): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null;
  const pl = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith('pl'));
  return pl.find((v) => v.localService) ?? pl[0] ?? null;
}
