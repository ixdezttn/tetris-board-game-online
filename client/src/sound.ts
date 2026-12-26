class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'triangle', volume = 0.08, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  public click() {
    this.tone(520, 0.045, 'triangle', 0.05);
  }

  public rotate() {
    this.tone(660, 0.055, 'sine', 0.06);
  }

  public drop() {
    // Crisp acrylic plastic clack
    this.tone(240, 0.09, 'triangle', 0.12, 0);
    this.tone(420, 0.05, 'sine', 0.07, 0.02);
  }

  public starTrigger() {
    this.tone(587, 0.1, 'sine', 0.1, 0);
    this.tone(880, 0.14, 'sine', 0.11, 0.08);
    this.tone(1174, 0.2, 'triangle', 0.1, 0.16);
  }

  public ojamaHit() {
    this.tone(150, 0.16, 'sawtooth', 0.1, 0);
    this.tone(105, 0.22, 'square', 0.08, 0.07);
  }

  public win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, 0.22, 'triangle', 0.1, i * 0.1);
    });
  }
}

export const sound = new SoundEngine();
