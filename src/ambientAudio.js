// Feature 4: Zero-Asset Web Audio API Ambient Soundscape Generator (Rain, Space Drone, Lo-Fi Vinyl)

export const SOUNDSCAPE_MODES = Object.freeze(["off", "rain", "space", "lofi"]);

export class AmbientSoundscape {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.activeNodes = [];
    this.mode = "off";
    this.volume = 0.25;
  }

  _ensureCtx() {
    const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return false;
    if (!this.ctx) {
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    return true;
  }

  stop() {
    this.mode = "off";
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.12);
      } catch {}
    }
    const toStop = this.activeNodes.splice(0, this.activeNodes.length);
    setTimeout(() => {
      for (const n of toStop) {
        try { n.stop?.(); } catch {}
        try { n.disconnect?.(); } catch {}
      }
    }, 350);
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.masterGain && this.ctx && this.mode !== "off") {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.35, this.ctx.currentTime, 0.08);
    }
  }

  start(mode) {
    if (!mode || mode === "off") { this.stop(); return "off"; }
    if (!this._ensureCtx()) return "off";
    this.stop();
    this.mode = mode;

    const ctx = this.ctx;
    if (mode === "rain") {
      // Filtered pink-ish noise for gentle warm rain
      const bufSize = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufSize; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.08) * 0.4;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1150;
      src.connect(lp);
      lp.connect(this.masterGain);
      src.start();
      this.activeNodes.push(src, lp);
    } else if (mode === "space") {
      // Soft detuned harmonic fifth ambient pad (C2 + G2 + D3)
      const freqs = [65.41, 98.0, 146.83];
      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.16;
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start();
        this.activeNodes.push(osc, g);
      }
    } else if (mode === "lofi") {
      // Soft vinyl warmth + faint crackle pops
      const bufSize = ctx.sampleRate * 4;
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        const hiss = (Math.random() * 2 - 1) * 0.035;
        const pop = Math.random() < 0.00035 ? (Math.random() * 2 - 1) * 0.55 : 0;
        data[i] = hiss + pop;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1800;
      bp.Q.value = 0.7;
      src.connect(bp);
      bp.connect(this.masterGain);
      src.start();
      this.activeNodes.push(src, bp);
    }

    this.masterGain.gain.setTargetAtTime(this.volume * 0.35, ctx.currentTime, 0.25);
    return this.mode;
  }
}
