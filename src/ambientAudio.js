// Feature 4: Web Audio API Ambient Soundscape + Custom Audio Tracks Engine
// Instant guaranteed stop (cancels scheduled ramps, disconnects all nodes, suspends context & pauses custom audio).

export const SOUNDSCAPE_MODES = Object.freeze(["off", "rain", "space", "lofi"]);

export class AmbientSoundscape {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.activeNodes = [];
    this.customAudio = null;
    this.customTracks = new Map(); // id -> { id, name, url, source }
    this.mode = "off";
    this.volume = 0.35;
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
    if (this.ctx.state === "suspended") {
      try { this.ctx.resume(); } catch {}
    }
    return true;
  }

  registerCustomTrack(track) {
    if (!track || !track.id || !track.url) return null;
    const rec = {
      id: String(track.id),
      name: String(track.name || "Custom Sound"),
      url: String(track.url),
      source: track.source || "local"
    };
    this.customTracks.set(rec.id, rec);
    return rec;
  }

  unregisterCustomTrack(id) {
    const key = String(id || "");
    if (this.mode === `custom:${key}`) {
      this.stop();
    }
    const existing = this.customTracks.get(key);
    if (existing && existing.url && existing.url.startsWith("blob:")) {
      try { URL.revokeObjectURL(existing.url); } catch {}
    }
    this.customTracks.delete(key);
  }

  listCustomTracks() {
    return [...this.customTracks.values()];
  }

  _stopCustomAudio() {
    if (!this.customAudio) return;
    try {
      this.customAudio.pause();
      this.customAudio.currentTime = 0;
      this.customAudio.removeAttribute("src");
      this.customAudio.load();
    } catch {}
    this.customAudio = null;
  }

  _stopWebAudioNodes() {
    const toStop = this.activeNodes.splice(0, this.activeNodes.length);
    for (const n of toStop) {
      try { n.stop?.(); } catch {}
      try { n.disconnect?.(); } catch {}
    }
    if (this.masterGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(0, now);
      } catch {}
    }
  }

  stop() {
    this.mode = "off";
    this._stopCustomAudio();
    this._stopWebAudioNodes();
    if (this.ctx && this.ctx.state === "running") {
      try { this.ctx.suspend(); } catch {}
    }
    return "off";
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.customAudio) {
      this.customAudio.volume = this.volume;
    }
    if (this.masterGain && this.ctx && this.mode !== "off" && !this.mode.startsWith("custom:")) {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(this.volume * 0.35, now, 0.05);
      } catch {}
    }
  }

  start(mode) {
    if (!mode || mode === "off") {
      return this.stop();
    }

    // Stop any previous synth or custom track cleanly and synchronously first
    this._stopCustomAudio();
    this._stopWebAudioNodes();

    // Custom audio track playback
    if (String(mode).startsWith("custom:")) {
      const id = String(mode).slice(7);
      const track = this.customTracks.get(id);
      if (!track || typeof Audio === "undefined") {
        this.mode = "off";
        return "off";
      }
      if (this.ctx && this.ctx.state === "running") {
        try { this.ctx.suspend(); } catch {}
      }
      const el = new Audio(track.url);
      el.loop = true;
      el.volume = this.volume;
      el.preload = "auto";
      this.customAudio = el;
      this.mode = `custom:${id}`;
      el.play().catch(() => {});
      return this.mode;
    }

    // Built-in Web Audio synth modes
    if (!SOUNDSCAPE_MODES.includes(mode) || !this._ensureCtx()) {
      this.mode = "off";
      return "off";
    }
    this.mode = mode;

    const ctx = this.ctx;
    if (mode === "rain") {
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

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0, now);
    this.masterGain.gain.linearRampToValueAtTime(this.volume * 0.35, now + 0.18);
    return this.mode;
  }
}
