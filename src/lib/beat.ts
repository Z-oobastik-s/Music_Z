/**
 * Music-reactive motion + tempo-locked beat grid.
 * Visual punch uses onsets; samurai / pose FX should use onBeat (stable grid).
 */

export class BeatMotion {
  private ctx: AudioContext | null = null;
  private src: MediaElementAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freq: Uint8Array | null = null;
  private time: Uint8Array | null = null;
  private mediaEl: HTMLAudioElement | null = null;
  private raf = 0;
  private enabled = false;
  private sampleRate = 44100;

  private envBass = 0;
  private envMid = 0;
  private envVoice = 0;
  private envEnergy = 0;
  private kick = 0;
  private prevBass = 0;
  private prevSub = 0;
  private prevBins: Float32Array | null = null;

  /** Tempo lock */
  private bpm = 96;
  private beatPeriod = 60000 / 96;
  /** From track prompt `[bpm: N]` — seeds the grid instead of guessing */
  private tempoHint = 96;
  private nextBeatAt = 0;
  private gridLocked = false;
  private lastHitAt = 0;
  private lastFiredAt = 0;
  private iois: number[] = [];
  private beatIndex = 0;
  /** Fire pose slightly before the audible kick */
  private readonly lookAheadMs = 90;

  private readonly root: HTMLElement;
  /** Only these hosts get --kick/--beat vars (NOT #app — that janks the whole UI). */
  private readonly hosts: HTMLElement[];
  private isLiveFn: (() => boolean) | null = null;
  private onBeatFn: ((beatIndex: number, bpm: number) => void) | null = null;
  private lastApplied = "";
  private suspended = false;
  private lastApplyAt = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.hosts = [
      root.querySelector<HTMLElement>(".scene"),
      root.querySelector<HTMLElement>(".side"),
      root.querySelector<HTMLElement>(".deco-panel"),
      root.querySelector<HTMLElement>(".player"),
      root.querySelector<HTMLElement>("[data-hero]"),
    ].filter((el): el is HTMLElement => !!el);
  }

  /** Stable quarter-note grid (not raw noisy onsets). */
  setBeatHandler(fn: ((beatIndex: number, bpm: number) => void) | null): void {
    this.onBeatFn = fn;
  }

  /** Seed tempo from track metadata / prompt (e.g. 128). */
  setTempo(bpm: number): void {
    const n = Math.max(70, Math.min(180, bpm || 96));
    this.tempoHint = n;
    this.bpm = n;
    this.beatPeriod = 60000 / n;
  }

  /** Freeze CSS beat writes while scrolling lists. */
  setSuspended(on: boolean): void {
    this.suspended = on;
  }

  async attach(
    ctx: AudioContext,
    analyser: AnalyserNode,
    isLive: () => boolean,
  ): Promise<void> {
    this.ctx = ctx;
    this.analyser = analyser;
    this.isLiveFn = isLive;
    this.sampleRate = ctx.sampleRate;
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.time = new Uint8Array(this.analyser.fftSize);
    this.prevBins = new Float32Array(this.analyser.frequencyBinCount);
    await this.resume();
  }

  async connect(audio: HTMLAudioElement): Promise<void> {
    this.mediaEl = audio;
    if (this.isLiveFn) {
      await this.resume();
      return;
    }

    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    try {
      if (!this.ctx) this.ctx = new AC();
      this.sampleRate = this.ctx.sampleRate;
      await this.resume();

      this.src = this.ctx.createMediaElementSource(audio);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.08;
      this.analyser.minDecibels = -80;
      this.analyser.maxDecibels = -28;
      this.src.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.time = new Uint8Array(this.analyser.fftSize);
      this.prevBins = new Float32Array(this.analyser.frequencyBinCount);
    } catch {
      /* analyser unavailable */
    }
  }

  private async resume(): Promise<void> {
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        /* ignore */
      }
    }
  }

  start(): void {
    this.enabled = true;
    this.root.classList.add("is-alive");
    this.resetGrid();
    void this.resume();
    if (!this.raf) this.tick();
  }

  stop(): void {
    this.enabled = false;
    this.root.classList.remove("is-alive");
    this.envBass = 0;
    this.envMid = 0;
    this.envVoice = 0;
    this.envEnergy = 0;
    this.kick = 0;
    this.prevBass = 0;
    this.prevSub = 0;
    this.resetGrid();
    this.apply(0, 0, 0, 0, 0);
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private resetGrid(): void {
    this.gridLocked = false;
    this.nextBeatAt = 0;
    this.lastHitAt = 0;
    this.lastFiredAt = 0;
    this.iois = [];
    this.beatIndex = 0;
    this.bpm = this.tempoHint;
    this.beatPeriod = 60000 / this.bpm;
  }

  private hzToBin(hz: number): number {
    if (!this.analyser) return 0;
    const n = this.analyser.frequencyBinCount;
    return Math.max(0, Math.min(n - 1, Math.round((hz * this.analyser.fftSize) / this.sampleRate)));
  }

  private bandAvg(fromHz: number, toHz: number): number {
    if (!this.analyser || !this.freq) return 0;
    const a = this.hzToBin(fromHz);
    const b = Math.max(a + 1, this.hzToBin(toHz));
    let sum = 0;
    for (let i = a; i < b; i++) sum += this.freq[i] / 255;
    return sum / (b - a);
  }

  private bandFlux(fromHz: number, toHz: number): number {
    if (!this.analyser || !this.freq || !this.prevBins) return 0;
    const a = this.hzToBin(fromHz);
    const b = Math.max(a + 1, this.hzToBin(toHz));
    let up = 0;
    for (let i = a; i < b; i++) {
      const v = this.freq[i] / 255;
      const d = v - this.prevBins[i];
      if (d > 0) up += d;
      this.prevBins[i] = v;
    }
    return up / (b - a);
  }

  private rms(): number {
    if (!this.analyser || !this.time) return 0;
    this.analyser.getByteTimeDomainData(this.time as Uint8Array<ArrayBuffer>);
    let s = 0;
    for (let i = 0; i < this.time.length; i++) {
      const x = (this.time[i] - 128) / 128;
      s += x * x;
    }
    return Math.sqrt(s / this.time.length);
  }

  private read(): {
    sub: number;
    bass: number;
    mid: number;
    voice: number;
    energy: number;
    onset: number;
    bassHit: boolean;
    alive: boolean;
  } {
    if (!this.analyser || !this.freq) {
      return {
        sub: 0,
        bass: 0,
        mid: 0,
        voice: 0,
        energy: 0,
        onset: 0,
        bassHit: false,
        alive: false,
      };
    }

    this.analyser.getByteFrequencyData(this.freq as Uint8Array<ArrayBuffer>);

    const sub = this.bandAvg(25, 70);
    const bass = this.bandAvg(70, 160);
    const lowMid = this.bandAvg(160, 400);
    const mid = this.bandAvg(400, 1600);
    const voice = this.bandAvg(300, 3200);
    const high = this.bandAvg(4000, 10000);
    const level = this.rms();

    const bassMix = Math.min(1, sub * 1.35 + bass * 1.1);
    const midMix = Math.min(1, lowMid * 0.85 + mid * 0.9);
    const voiceMix = Math.min(1, voice * 1.15);
    const energy = Math.min(1, level * 3.2 + high * 0.45 + midMix * 0.25);

    const flux = this.bandFlux(30, 160);
    const bassJump = Math.max(0, bassMix - this.prevBass);
    const subJump = Math.max(0, sub - this.prevSub);
    this.prevBass = bassMix * 0.7 + this.prevBass * 0.3;
    this.prevSub = sub * 0.7 + this.prevSub * 0.3;

    const onset = Math.min(1, bassJump * 4.2 + flux * 5.5 + subJump * 3);

    const bassHit =
      sub > 0.16 &&
      subJump > 0.028 &&
      bassJump > 0.022 &&
      flux > 0.01 &&
      midMix < bassMix * 2.1;

    const alive = bassMix + midMix + voiceMix + energy > 0.035;
    return {
      sub,
      bass: bassMix,
      mid: midMix,
      voice: voiceMix,
      energy,
      onset,
      bassHit,
      alive,
    };
  }

  private fallback(): {
    sub: number;
    bass: number;
    mid: number;
    voice: number;
    energy: number;
    onset: number;
    bassHit: boolean;
    alive: boolean;
  } {
    const t = performance.now() / 1000;
    const phase = (t * (this.bpm / 60)) % 1;
    const kick = Math.pow(1 - phase, 8);
    return {
      sub: 0.3 + kick * 0.5,
      bass: 0.35 + kick * 0.55,
      mid: 0.22 + Math.sin(t * 2.1) * 0.08,
      voice: 0.18 + Math.sin(t * 3.4 + 1.2) * 0.1,
      energy: 0.3 + kick * 0.25,
      onset: kick > 0.55 ? kick : 0,
      bassHit: kick > 0.72,
      alive: true,
    };
  }

  private follow(current: number, target: number, attack: number, release: number): number {
    const k = target > current ? attack : release;
    return current + (target - current) * k;
  }

  private median(xs: number[]): number {
    if (!xs.length) return this.beatPeriod;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)]!;
  }

  /**
   * Hits only train tempo/phase.
   * Pose fires from a free-running clock (max 1 per frame) with look-ahead.
   */
  private updateGrid(now: number, bassHit: boolean): void {
    if (bassHit && now - this.lastHitAt > 140) {
      if (this.lastHitAt > 0) {
        const ioi = now - this.lastHitAt;
        if (ioi >= 280 && ioi <= 1050) {
          this.iois.push(ioi);
          if (this.iois.length > 8) this.iois.shift();

          let measuredPeriod = this.median(this.iois);
          while (measuredPeriod < 430 && measuredPeriod * 2 <= 900) measuredPeriod *= 2;
          while (measuredPeriod > 860) measuredPeriod *= 0.5;

          const measured = 60000 / measuredPeriod;
          const w = this.iois.length < 3 ? 0.55 : 0.2;
          this.bpm = this.bpm * (1 - w) + measured * w;
          this.bpm = Math.max(78, Math.min(136, this.bpm));
          this.beatPeriod = 60000 / this.bpm;
        }
      }
      this.lastHitAt = now;

      // Audible kick ≈ now (detection is a bit late). Schedule next fire
      // so it lands lookAhead before the following kick — never fire here.
      const period = this.beatPeriod;
      if (!this.gridLocked) {
        this.gridLocked = true;
        this.nextBeatAt = now + period - this.lookAheadMs;
      } else {
        const until = this.nextBeatAt - now;
        // Re-phase upcoming slot toward hit + period - lookAhead
        const target = now + period - this.lookAheadMs;
        if (until < period * 0.55) {
          this.nextBeatAt = target;
        } else {
          this.nextBeatAt = this.nextBeatAt * 0.45 + target * 0.55;
        }
      }
    }

    if (!this.nextBeatAt) {
      this.nextBeatAt = now + this.beatPeriod - this.lookAheadMs;
    }

    // Exactly one pose change — never catch up with a burst of frames
    if (now >= this.nextBeatAt && now - this.lastFiredAt >= this.beatPeriod * 0.55) {
      this.fireBeat(now);
      this.nextBeatAt = Math.max(this.nextBeatAt + this.beatPeriod, now + this.beatPeriod * 0.55);
    } else if (now >= this.nextBeatAt) {
      // Too soon after last fire — skip this slot, keep clock alive
      this.nextBeatAt += this.beatPeriod;
    }

    // keep bpm off #app — list scroll must not inherit beat vars
  }

  private fireBeat(now: number): void {
    this.beatIndex += 1;
    this.lastFiredAt = now;
    this.kick = Math.max(this.kick, 0.85);
    this.onBeatFn?.(this.beatIndex, this.bpm);
  }

  private apply(beat: number, bass: number, energy: number, voice: number, kick: number): void {
    const lift = -(kick * 5.5 + bass * 1.8 + voice * 0.6);
    const scale = kick * 0.028 + bass * 0.01 + energy * 0.006;
    const tilt = (voice - 0.35) * 1.1 + (energy - 0.3) * 0.35;

    const beatS = beat.toFixed(3);
    const bassS = bass.toFixed(3);
    const energyS = energy.toFixed(3);
    const voiceS = voice.toFixed(3);
    const kickS = kick.toFixed(3);
    const liftS = lift.toFixed(2);
    const scaleS = Math.min(0.05, scale).toFixed(4);
    const tiltS = Math.max(-1.2, Math.min(1.2, tilt)).toFixed(3);
    const key = `${beatS}|${bassS}|${energyS}|${kickS}|${liftS}`;
    if (key === this.lastApplied) return;
    this.lastApplied = key;

    for (const el of this.hosts) {
      el.style.setProperty("--beat", beatS);
      el.style.setProperty("--bass", bassS);
      el.style.setProperty("--energy", energyS);
      el.style.setProperty("--voice", voiceS);
      el.style.setProperty("--kick", kickS);
      el.style.setProperty("--beat-y", liftS);
      el.style.setProperty("--beat-scale", scaleS);
      el.style.setProperty("--beat-tilt", tiltS);
    }
  }

  private tick = (): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (document.hidden || this.suspended) return;
    if (!this.enabled) {
      this.apply(0, 0, 0, 0, 0);
      return;
    }

    // ~60fps while playing — side-viz stays smooth; scroll still freezes via setSuspended
    const nowFrame = performance.now();
    if (nowFrame - this.lastApplyAt < 16) return;
    this.lastApplyAt = nowFrame;

    let { bass, mid, voice, energy, onset, bassHit, alive } = this.read();

    const audioLive = this.isLiveFn
      ? this.isLiveFn()
      : !!this.mediaEl &&
        !this.mediaEl.paused &&
        !this.mediaEl.ended &&
        this.mediaEl.readyState >= 2;

    if (!audioLive) {
      this.envBass = this.follow(this.envBass, 0, 0.5, 0.2);
      this.envMid = this.follow(this.envMid, 0, 0.5, 0.2);
      this.envVoice = this.follow(this.envVoice, 0, 0.5, 0.2);
      this.envEnergy = this.follow(this.envEnergy, 0, 0.5, 0.2);
      this.kick *= 0.7;
      this.apply(0, 0, 0, 0, 0);
      return;
    }

    if (!alive) {
      ({ bass, mid, voice, energy, onset, bassHit } = this.fallback());
    }

    // Faster envelopes (~2x response) so viz doesn't sit on stepped frames
    this.envBass = this.follow(this.envBass, bass, 0.75, 0.22);
    this.envMid = this.follow(this.envMid, mid, 0.65, 0.18);
    this.envVoice = this.follow(this.envVoice, voice, 0.55, 0.16);
    this.envEnergy = this.follow(this.envEnergy, energy, 0.7, 0.24);

    if (onset > 0.1) {
      this.kick = Math.min(1, Math.max(this.kick, onset * 1.35));
    }
    this.kick *= 0.68;

    this.updateGrid(performance.now(), bassHit);

    const beat = Math.min(
      1,
      this.kick * 0.75 + this.envBass * 0.35 + this.envMid * 0.12 + this.envEnergy * 0.1,
    );

    this.apply(beat, this.envBass, this.envEnergy, this.envVoice, this.kick);
  };
}
