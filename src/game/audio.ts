type SfxKey =
  | 'swoosh'
  | 'metal_crash'
  | 'metal_thud'
  | 'steel_clang'
  | 'parry_ring'
  | 'stone_clack'
  | 'debris_hit'
  | 'boss_slam'
  | 'blade_cut'
  | 'queen_beam'
  | 'parry_chime'
  | 'ambience_hum';

interface LoadedSample {
  buffer: AudioBuffer;
  onset: number;
}

const SFX_FILES: Record<SfxKey, string> = {
  swoosh: '/sfx/swoosh.ogg',
  metal_crash: '/sfx/metal_crash.ogg',
  metal_thud: '/sfx/metal_thud.ogg',
  steel_clang: '/sfx/steel_clang.ogg',
  parry_ring: '/sfx/parry_ring.ogg',
  stone_clack: '/sfx/stone_clack.ogg',
  debris_hit: '/sfx/debris_hit.ogg',
  boss_slam: '/sfx/boss_slam.ogg',
  blade_cut: '/sfx/blade_cut.ogg',
  queen_beam: '/sfx/queen_beam.ogg',
  parry_chime: '/sfx/parry_chime.ogg',
  ambience_hum: '/sfx/ambience_hum.ogg',
};

function findOnsetOffset(buffer: AudioBuffer, threshold = 0.014): number {
  const ch = buffer.getChannelData(0);
  for (let i = 0; i < ch.length; i++) {
    if (Math.abs(ch[i]) >= threshold) {
      return Math.max(0, (i - 120) / buffer.sampleRate);
    }
  }
  return 0;
}

function createCathedralImpulse(ctx: AudioContext, duration = 1.45, decay = 3.1): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const white = Math.random() * 2 - 1;
      // Dark stone cathedral tail: early reflections + rolled-off high frequencies
      lp = lp * 0.72 + white * 0.28;
      data[i] = lp * Math.pow(1 - t, decay);
    }
  }
  return impulse;
}

function createSaturationCurve(amount = 18): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbBus: ConvolverNode | null = null;
  private droneGain: GainNode | null = null;
  private droneSource: AudioBufferSourceNode | null = null;

  private samples = new Map<SfxKey, LoadedSample>();
  private loadingStarted = false;
  private droneStarted = false;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.92, this.ctx.currentTime, 0.06);
    }
    if (this.droneGain && this.ctx) {
      this.droneGain.gain.setTargetAtTime(m ? 0 : 0.14, this.ctx.currentTime, 0.18);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.18;

      const shaper = ctx.createWaveShaper();
      shaper.curve = createSaturationCurve(10);
      shaper.oversample = '2x';

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.92;

      const dry = ctx.createGain();
      dry.gain.value = 1.0;

      const convolver = ctx.createConvolver();
      convolver.buffer = createCathedralImpulse(ctx);

      const wet = ctx.createGain();
      wet.gain.value = 0.34;

      dry.connect(shaper);
      shaper.connect(compressor);
      convolver.connect(wet);
      wet.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.masterGain = master;
      this.dryBus = dry;
      this.reverbBus = convolver;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadAllSamples();
    }
    return this.ctx;
  }

  private async preloadAllSamples(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const entries = Object.entries(SFX_FILES) as Array<[SfxKey, string]>;
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buffer = await ctx.decodeAudioData(arr);
          this.samples.set(key, {
            buffer,
            onset: key === 'ambience_hum' ? 0 : findOnsetOffset(buffer),
          });
        } catch {
          // Graceful fallback handled per cue
        }
      })
    );
    if (this.droneStarted && !this.droneSource) {
      this.startAmbienceLoopIfReady();
    }
  }

  private playBuffer(
    key: SfxKey,
    opts: {
      gain?: number;
      rate?: number;
      jitter?: number;
      reverb?: number;
      lowpass?: number;
      highpass?: number;
      maxDuration?: number;
      delay?: number;
    } = {}
  ): boolean {
    if (this.muted) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.dryBus || !this.reverbBus) return false;
    const sample = this.samples.get(key);
    if (!sample) return false;

    const now = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = sample.buffer;
    const jitter = opts.jitter ?? 0.05;
    const rate = (opts.rate ?? 1.0) * (1 + (Math.random() * 2 - 1) * jitter);
    src.playbackRate.setValueAtTime(Math.max(0.35, rate), now);

    let tail: AudioNode = src;

    if (opts.highpass) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(opts.highpass, now);
      tail.connect(hp);
      tail = hp;
    }
    if (opts.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(opts.lowpass, now);
      tail.connect(lp);
      tail = lp;
    }

    const gainNode = ctx.createGain();
    const vol = opts.gain ?? 0.7;
    gainNode.gain.setValueAtTime(vol, now);
    if (opts.maxDuration) {
      const fadeStart = now + Math.max(0.04, opts.maxDuration * 0.65);
      gainNode.gain.setValueAtTime(vol, fadeStart);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + opts.maxDuration);
    }

    tail.connect(gainNode);
    gainNode.connect(this.dryBus);

    if ((opts.reverb ?? 0.35) > 0) {
      const send = ctx.createGain();
      send.gain.value = opts.reverb ?? 0.35;
      gainNode.connect(send);
      send.connect(this.reverbBus);
    }

    const available = Math.max(0.05, sample.buffer.duration - sample.onset);
    const dur = opts.maxDuration ? Math.min(available, opts.maxDuration * rate + 0.05) : available;
    src.start(now, sample.onset, dur);
    return true;
  }

  private playSubPunch(startFreq: number, endFreq: number, duration: number, gainVal: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.dryBus || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private startAmbienceLoopIfReady(): void {
    if (!this.ctx || !this.masterGain || this.droneSource) return;
    const hum = this.samples.get('ambience_hum');
    if (!hum) return;

    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = hum.buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 280;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.14;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(0);

    this.droneSource = src;
    this.droneGain = gain;
  }

  public startAmbience(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.droneStarted) {
      this.droneStarted = true;
      this.startAmbienceLoopIfReady();
    }
  }

  public playSwing(heavy = false): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const played = this.playBuffer('swoosh', {
      gain: heavy ? 0.92 : 0.65,
      rate: heavy ? 0.72 : 1.08,
      lowpass: heavy ? 1600 : 2800,
      reverb: 0.25,
      maxDuration: heavy ? 0.42 : 0.26,
    });

    if (heavy) {
      this.playSubPunch(110, 42, 0.16, 0.24);
    }

    if (!played && this.dryBus) {
      // Short air-slash fallback while buffer decodes
      const now = ctx.currentTime;
      const len = Math.floor(ctx.sampleRate * 0.16);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
      const n = ctx.createBufferSource();
      n.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(heavy ? 320 : 580, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      n.connect(f);
      f.connect(g);
      g.connect(this.dryBus);
      n.start(now);
    }
  }

  public playHit(heavy = false): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const cutPlayed = this.playBuffer('blade_cut', {
      gain: heavy ? 0.78 : 0.58,
      rate: heavy ? 0.85 : 1.15,
      lowpass: 3400,
      reverb: 0.35,
      maxDuration: heavy ? 0.34 : 0.22,
    });
    const metalPlayed = this.playBuffer(heavy ? 'steel_clang' : 'metal_crash', {
      gain: heavy ? 0.75 : 0.52,
      rate: heavy ? 0.78 : 1.02,
      lowpass: 3200,
      reverb: 0.45,
      maxDuration: heavy ? 0.5 : 0.28,
    });
    this.playSubPunch(heavy ? 135 : 165, 32, heavy ? 0.28 : 0.17, heavy ? 0.55 : 0.38);

    if (!cutPlayed && !metalPlayed) {
      this.playSubPunch(190, 42, 0.2, 0.42);
    }
  }

  public playParry(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Iconic Souls heavy metallic parry deflection + resonant chime + bass shock
    this.playBuffer('steel_clang', {
      gain: 0.95,
      rate: 1.06,
      highpass: 240,
      reverb: 0.68,
      maxDuration: 0.85,
    });
    this.playBuffer('parry_ring', {
      gain: 0.85,
      rate: 1.15,
      highpass: 420,
      reverb: 0.75,
      maxDuration: 0.95,
    });
    this.playBuffer('parry_chime', {
      gain: 0.42,
      rate: 1.38,
      highpass: 900,
      reverb: 0.85,
      maxDuration: 0.7,
    });
    this.playSubPunch(160, 36, 0.28, 0.52);
  }

  public playParryReady(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Crisp subtle steel-draw glint when opening Parry window
    this.playBuffer('parry_ring', {
      gain: 0.32,
      rate: 1.65,
      highpass: 1100,
      reverb: 0.38,
      maxDuration: 0.24,
    });
  }

  public playBlock(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Heavy dull shield impact + iron thud
    this.playBuffer('metal_thud', {
      gain: 0.92,
      rate: 0.86,
      lowpass: 2100,
      reverb: 0.4,
      maxDuration: 0.38,
    });
    this.playBuffer('debris_hit', {
      gain: 0.48,
      rate: 0.9,
      lowpass: 1400,
      reverb: 0.35,
      maxDuration: 0.25,
    });
    this.playSubPunch(130, 38, 0.22, 0.46);
  }

  public playRoll(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playBuffer('swoosh', {
      gain: 0.52,
      rate: 1.25,
      lowpass: 1450,
      reverb: 0.22,
      maxDuration: 0.24,
    });
  }

  public playHeal(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playBuffer('parry_chime', {
      gain: 0.38,
      rate: 0.92,
      lowpass: 2600,
      reverb: 0.78,
      maxDuration: 0.65,
    });
    this.playSubPunch(220, 440, 0.25, 0.14);
  }

  public playBossCue(type: 'awaken' | 'beam' | 'slam' | 'stagger'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (type === 'awaken') {
      this.playBuffer('boss_slam', {
        gain: 0.95,
        rate: 0.62,
        lowpass: 1800,
        reverb: 0.8,
        maxDuration: 1.2,
      });
      this.playBuffer('steel_clang', {
        gain: 0.6,
        rate: 0.65,
        reverb: 0.75,
        maxDuration: 1.0,
        delay: 0.05,
      });
      this.playSubPunch(95, 26, 0.75, 0.62);
    } else if (type === 'beam') {
      this.playBuffer('queen_beam', {
        gain: 0.72,
        rate: 1.15,
        lowpass: 3400,
        reverb: 0.62,
        maxDuration: 0.45,
      });
      this.playBuffer('metal_crash', {
        gain: 0.45,
        rate: 0.82,
        reverb: 0.5,
        maxDuration: 0.32,
      });
      this.playSubPunch(150, 38, 0.32, 0.42);
    } else if (type === 'slam') {
      this.playBuffer('boss_slam', {
        gain: 1.0,
        rate: 0.78,
        lowpass: 2400,
        reverb: 0.72,
        maxDuration: 0.95,
      });
      this.playBuffer('debris_hit', {
        gain: 0.72,
        rate: 0.76,
        reverb: 0.58,
        maxDuration: 0.55,
      });
      this.playSubPunch(115, 24, 0.55, 0.72);
    } else {
      // Poise break stagger
      this.playBuffer('steel_clang', {
        gain: 0.88,
        rate: 0.72,
        reverb: 0.72,
        maxDuration: 0.7,
      });
      this.playBuffer('parry_chime', {
        gain: 0.45,
        rate: 0.78,
        reverb: 0.75,
        maxDuration: 0.6,
      });
      this.playSubPunch(145, 32, 0.36, 0.52);
    }
  }

  public playMoveClack(heavy = false): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playBuffer('stone_clack', {
      gain: heavy ? 0.92 : 0.64,
      rate: heavy ? 0.74 : 1.08,
      lowpass: heavy ? 1900 : 3200,
      reverb: 0.32,
      maxDuration: heavy ? 0.32 : 0.2,
    });
    if (heavy) {
      this.playBuffer('debris_hit', {
        gain: 0.35,
        rate: 0.85,
        lowpass: 1400,
        reverb: 0.35,
        maxDuration: 0.24,
      });
      this.playSubPunch(115, 36, 0.16, 0.36);
    } else {
      this.playSubPunch(155, 55, 0.08, 0.16);
    }
  }
}

export const soundEngine = new SoundEngine();
