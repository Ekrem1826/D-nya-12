/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { loadSettings, saveSettings, subscribeSettings } from './settings';

let audioCtx: AudioContext | null = null;
const initial = loadSettings();
let soundEnabled = initial.soundEnabled;
let musicEnabled = initial.musicEnabled;

let ambienceNodes: {
  source?: AudioBufferSourceNode;
  gain?: GainNode;
} | null = null;
let lastRollGrainTime = 0;
let lastStepSoundTime = 0;

subscribeSettings((s) => {
  soundEnabled = s.soundEnabled;
  musicEnabled = s.musicEnabled;
  if (!musicEnabled) {
    stopStadiumAmbience();
  }
});

function getCtx(): AudioContext | null {
  if (!soundEnabled && !musicEnabled) return null;
  if (!audioCtx && typeof window !== 'undefined') {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function setSoundEnabled(enabled: boolean): void {
  soundEnabled = enabled;
  saveSettings({ soundEnabled: enabled });
}

export function isSoundEnabled(): boolean {
  return soundEnabled;
}

export function setMusicEnabled(enabled: boolean): void {
  musicEnabled = enabled;
  saveSettings({ musicEnabled: enabled });
  if (!enabled) {
    stopStadiumAmbience();
  }
}

export function isMusicEnabled(): boolean {
  return musicEnabled;
}

/**
 * Starts subtle stadium crowd ambience when musicEnabled is true.
 */
export function startStadiumAmbience(): void {
  if (!musicEnabled) return;
  const ctx = getCtx();
  if (!ctx || ambienceNodes) return;

  try {
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.025;
      b1 = 0.985 * b1 + white * 0.04;
      b2 = 0.95 * b2 + white * 0.06;
      data[i] = (b0 + b1 + b2) * 0.35;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.032, ctx.currentTime + 1.2);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();

    ambienceNodes = { source: noise, gain };
  } catch {
    // Ignore autoplay errors
  }
}

/**
 * Unlocks Web Audio API on first user pointerdown/touch gesture in mobile WebViews and browsers,
 * resuming any suspended AudioContext and starting stadium ambience if music is enabled.
 */
export function unlockAudio(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx
      .resume()
      .then(() => {
        if (musicEnabled && !ambienceNodes) {
          startStadiumAmbience();
        }
      })
      .catch(() => {});
  } else if (musicEnabled && !ambienceNodes) {
    startStadiumAmbience();
  }
}

export function stopStadiumAmbience(): void {
  if (!ambienceNodes) return;
  try {
    ambienceNodes.source?.stop();
    ambienceNodes.source?.disconnect();
    ambienceNodes.gain?.disconnect();
  } catch {
    // Ignore
  }
  ambienceNodes = null;
}

/**
 * Plays a realistic football leather kick / collision thump.
 */
export function playKick(intensity = 0.6): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const clamped = Math.min(1, Math.max(0.15, intensity));

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(115 + clamped * 65, now);
  osc.frequency.exponentialRampToValueAtTime(34, now + 0.095);

  gain.gain.setValueAtTime(clamped * 0.28, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.1);

  const clickOsc = ctx.createOscillator();
  const clickGain = ctx.createGain();
  clickOsc.type = 'sine';
  clickOsc.frequency.setValueAtTime(420 + clamped * 260, now);
  clickOsc.frequency.exponentialRampToValueAtTime(90, now + 0.035);
  clickGain.gain.setValueAtTime(clamped * 0.12, now);
  clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
  clickOsc.connect(clickGain);
  clickGain.connect(ctx.destination);
  clickOsc.start(now);
  clickOsc.stop(now + 0.04);
}

/**
 * Plays a soft turf brushing grain as the ball rolls rapidly across the grass.
 */
export function playGrassRoll(speed: number): void {
  if (!soundEnabled || speed < 90) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  if (now - lastRollGrainTime < 0.09) return;
  lastRollGrainTime = now;

  try {
    const duration = 0.06;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100 + Math.min(800, speed * 1.1);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    const vol = Math.min(0.042, (speed / 650) * 0.042);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  } catch {
    // Ignore
  }
}

export function playPlayerStep(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  if (now - lastStepSoundTime < 0.16) return;
  lastStepSoundTime = now;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(95, now);
  osc.frequency.exponentialRampToValueAtTime(42, now + 0.045);
  gain.gain.setValueAtTime(0.05, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}

/**
 * Plays a metallic clang when the ball hits the goalpost or crossbar.
 */
export function playPostHit(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const freqs = [540, 810, 1240];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = idx === 0 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.86, now + 0.26);

    gain.gain.setValueAtTime(0.16 / (idx + 1), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);
  });
}

/**
 * Plays a realistic goal net swish when the ball ripples the net mesh.
 */
export function playNetSwish(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  try {
    const duration = 0.24;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.sin((i / bufferSize) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1850, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + duration);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  } catch {
    // Ignore
  }
}

/**
 * Plays a punchy goalkeeper glove save sound.
 */
export function playSave(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(190, now);
  osc.frequency.exponentialRampToValueAtTime(52, now + 0.12);
  gain.gain.setValueAtTime(0.24, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.13);
}

/**
 * Plays a rising stadium crowd chant / cheer wave.
 */
export function playCrowdChant(): void {
  if (!soundEnabled && !musicEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  try {
    const duration = 0.95;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let prev = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      prev = 0.93 * prev + 0.07 * white;
      const env = Math.sin((i / bufferSize) * Math.PI);
      data[i] = prev * env * 2.2;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(640, now);
    filter.frequency.linearRampToValueAtTime(920, now + duration * 0.6);
    filter.Q.value = 0.85;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.002, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  } catch {
    // Ignore
  }
}

/**
 * Plays a referee whistle sound.
 */
export function playWhistle(long = false): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const duration = long ? 0.55 : 0.22;

  const osc = ctx.createOscillator();
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  const mainGain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(2820, now);

  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(42, now);
  lfoGain.gain.setValueAtTime(120, now);

  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);

  mainGain.gain.setValueAtTime(0.01, now);
  mainGain.gain.linearRampToValueAtTime(0.14, now + 0.03);
  mainGain.gain.setValueAtTime(0.14, now + duration - 0.05);
  mainGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  osc.connect(mainGain);
  mainGain.connect(ctx.destination);

  osc.start(now);
  lfo.start(now);
  osc.stop(now + duration);
  lfo.stop(now + duration);
}

/**
 * Plays goal net swish + stadium goal fanfare + crowd roar when a goal is scored.
 */
export function playGoal(): void {
  if (!soundEnabled && !musicEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  playNetSwish();
  playCrowdChant();

  if (!musicEnabled) return;

  const now = ctx.currentTime;
  const notes = [261.63, 329.63, 392.0, 523.25, 659.25];

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now + idx * 0.06);

    gain.gain.setValueAtTime(0.001, now + idx * 0.06);
    gain.gain.linearRampToValueAtTime(0.075, now + idx * 0.06 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + idx * 0.06);
    osc.stop(now + 0.95);
  });
}

export function playPass(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const freqs = [523.25, 659.25];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, now + idx * 0.055);

    gain.gain.setValueAtTime(0.09, now + idx * 0.055);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.14);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.055);
    osc.stop(now + idx * 0.055 + 0.15);
  });
}

export function playSelect(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(620, now);
  osc.frequency.exponentialRampToValueAtTime(880, now + 0.04);

  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.05);
}

/**
 * Plays a short, soft chronometer tick warning when shot clock reaches 3, 2, 1 seconds.
 */
export function playTick(): void {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1050, now);
  osc.frequency.exponentialRampToValueAtTime(680, now + 0.032);

  gain.gain.setValueAtTime(0.075, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.036);
}

/**
 * Unified sound singleton used across PitchCanvas, App, and modals.
 */
export const sound = {
  get isMuted(): boolean {
    return !soundEnabled;
  },
  set isMuted(muted: boolean) {
    setSoundEnabled(!muted);
  },
  get isMusicMuted(): boolean {
    return !musicEnabled;
  },
  set isMusicMuted(muted: boolean) {
    setMusicEnabled(!muted);
  },
  playKick(intensity = 0.6) {
    playKick(intensity);
  },
  playCollision(impulse = 150) {
    playKick(Math.min(1, Math.max(0.2, impulse / 420)));
  },
  playPost() {
    playPostHit();
  },
  playNetSwish() {
    playNetSwish();
  },
  playSave() {
    playSave();
  },
  playGrassRoll(speed: number) {
    playGrassRoll(speed);
  },
  playPlayerStep() {
    playPlayerStep();
  },
  playCrowdChant() {
    playCrowdChant();
  },
  playGoal() {
    playGoal();
  },
  playWhistle(long = false) {
    playWhistle(long);
  },
  playPass() {
    playPass();
  },
  playSelection() {
    playSelect();
  },
  playTick() {
    playTick();
  },
  startAmbience() {
    startStadiumAmbience();
  },
  stopAmbience() {
    stopStadiumAmbience();
  },
  unlockAudio() {
    unlockAudio();
  },
};
