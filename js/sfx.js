// GSNES Rich Console UI Sound Engine — 5 Console Signatures + Custom User Audio Clips

class UISounds {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.theme = 'aurora360';
    this.customClips = {}; // { move, select, back, guide, boot } -> AudioBuffer or dataURL
    this.decodedCache = {};
    if (typeof window !== 'undefined') {
      const wake = () => this.unlock();
      window.addEventListener('pointerdown', wake, { passive: true });
      window.addEventListener('touchstart', wake, { passive: true });
      window.addEventListener('keydown', wake, { passive: true });
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      return this.ctx.resume().catch(() => {});
    }
    return Promise.resolve();
  }

  setCustomClips(clips) {
    this.customClips = clips || {};
    this.decodedCache = {};
  }

  async playCustom(name) {
    const dataUrl = this.customClips?.[name];
    if (!dataUrl || !this.ctx) return false;
    try {
      let buf = this.decodedCache[name];
      if (!buf) {
        const resp = await fetch(dataUrl);
        const ab = await resp.arrayBuffer();
        buf = await this.ctx.decodeAudioData(ab);
        this.decodedCache[name] = buf;
      }
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      gain.gain.value = 0.7;
      src.buffer = buf;
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
      return true;
    } catch {
      return false;
    }
  }

  play(name) {
    if (!this.enabled) return;
    const p = this.unlock();
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') {
      p.then(() => {
        if (this.ctx && this.ctx.state === 'running') this._playNow(name);
      });
      return;
    }
    this._playNow(name);
  }

  _playNow(name) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;

    if (this.customClips?.[name]) {
      this.playCustom(name);
      return;
    }

    const now = this.ctx.currentTime;

    const voice = (freq, endFreq, dur, type, vol, delay = 0, filterFreq = 4200) => {
      const osc = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      const boosted = Math.min(0.32, vol * 1.9);
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + delay + dur);
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(filterFreq, now + delay);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.linearRampToValueAtTime(boosted, now + delay + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(flt);
      flt.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.025);
    };

    if (name === 'achievement') {
      // Iconic console achievement unlock chime
      voice(659.25, 659.25, 0.14, 'sine', 0.09, 0, 4800);
      voice(1318.5, 1318.5, 0.28, 'triangle', 0.08, 0.11, 5200);
      voice(987.77, 1318.5, 0.35, 'sine', 0.05, 0.14, 4800);
      return;
    }

    const t = this.theme || 'aurora360';

    if (t === 'switch') {
      // Crisp, iconic bright Nintendo Switch wooden/glassy snap
      switch (name) {
        case 'move':
          voice(1180, 1620, 0.026, 'sine', 0.065, 0, 5000);
          voice(2360, 1800, 0.018, 'triangle', 0.025, 0, 6000);
          break;
        case 'select':
          voice(987, 1480, 0.05, 'sine', 0.08, 0, 5500);
          voice(1480, 1975, 0.065, 'triangle', 0.06, 0.028, 6000);
          break;
        case 'back':
          voice(920, 560, 0.055, 'sine', 0.075, 0, 4000);
          break;
        case 'guide':
          voice(1320, 880, 0.04, 'triangle', 0.075, 0, 5000);
          voice(880, 1320, 0.065, 'sine', 0.07, 0.045, 5000);
          break;
        case 'boot':
          voice(880, 880, 0.055, 'sine', 0.085, 0, 5500);
          voice(1318, 1318, 0.11, 'sine', 0.09, 0.075, 6000);
          break;
        case 'save': voice(1046, 1568, 0.09, 'sine', 0.075); break;
        case 'load': voice(1568, 1046, 0.09, 'sine', 0.075); break;
      }
      return;
    }

    if (t === 'ps5') {
      // Airy, crystalline, harmonic PlayStation 5 ambient chimes
      switch (name) {
        case 'move':
          voice(440, 523, 0.085, 'sine', 0.045, 0, 2600);
          voice(880, 1046, 0.09, 'sine', 0.022, 0.01, 3200);
          break;
        case 'select':
          voice(523, 659, 0.14, 'sine', 0.06, 0, 3200);
          voice(784, 1046, 0.22, 'sine', 0.048, 0.035, 3800);
          voice(1568, 1568, 0.24, 'sine', 0.018, 0.06, 4000);
          break;
        case 'back':
          voice(494, 330, 0.14, 'sine', 0.055, 0, 2200);
          break;
        case 'guide':
          voice(392, 587, 0.18, 'sine', 0.055, 0, 2600);
          voice(784, 1175, 0.26, 'sine', 0.04, 0.05, 3500);
          break;
        case 'boot':
          voice(261.6, 261.6, 0.45, 'sine', 0.05, 0, 2000);
          voice(392.0, 392.0, 0.48, 'sine', 0.048, 0.05, 2500);
          voice(523.2, 659.2, 0.55, 'sine', 0.045, 0.12, 3200);
          voice(1046.5, 1046.5, 0.6, 'sine', 0.022, 0.18, 3800);
          break;
        case 'save': voice(587, 880, 0.16, 'sine', 0.06, 0, 3200); break;
        case 'load': voice(880, 587, 0.16, 'sine', 0.06, 0, 3200); break;
      }
      return;
    }

    if (t === 'steamdeck') {
      // Soft, futuristic, tactile SteamOS Big Picture thocks & sweeps
      switch (name) {
        case 'move':
          voice(260, 340, 0.036, 'triangle', 0.075, 0, 1400);
          break;
        case 'select':
          voice(320, 540, 0.07, 'triangle', 0.08, 0, 2000);
          voice(640, 860, 0.09, 'sine', 0.05, 0.03, 2800);
          break;
        case 'back':
          voice(340, 195, 0.075, 'triangle', 0.075, 0, 1300);
          break;
        case 'guide':
          voice(220, 440, 0.095, 'triangle', 0.08, 0, 1800);
          voice(440, 660, 0.12, 'sine', 0.055, 0.05, 2600);
          break;
        case 'boot':
          voice(196, 294, 0.14, 'triangle', 0.075, 0, 1600);
          voice(392, 587, 0.25, 'sine', 0.065, 0.1, 2800);
          break;
        case 'save': voice(440, 660, 0.09, 'triangle', 0.07, 0, 2000); break;
        case 'load': voice(660, 440, 0.09, 'triangle', 0.07, 0, 2000); break;
      }
      return;
    }

    if (t === 'xboxseries') {
      // Deep, warm, modern Xbox Series X|S bass clicks & airy swell
      switch (name) {
        case 'move':
          voice(185, 250, 0.042, 'sine', 0.075, 0, 900);
          break;
        case 'select':
          voice(240, 420, 0.085, 'sine', 0.08, 0, 1600);
          voice(480, 640, 0.11, 'triangle', 0.045, 0.03, 2200);
          break;
        case 'back':
          voice(280, 155, 0.085, 'sine', 0.07, 0, 1000);
          break;
        case 'guide':
          voice(196, 330, 0.12, 'sine', 0.08, 0, 1400);
          voice(392, 523, 0.18, 'sine', 0.055, 0.05, 2200);
          break;
        case 'boot':
          voice(130.8, 130.8, 0.38, 'sine', 0.075, 0, 800);
          voice(196.0, 196.0, 0.42, 'sine', 0.065, 0.07, 1400);
          voice(329.6, 440.0, 0.48, 'triangle', 0.055, 0.14, 2400);
          break;
        case 'save': voice(392, 587, 0.1, 'sine', 0.07, 0, 2000); break;
        case 'load': voice(587, 392, 0.1, 'sine', 0.07, 0, 2000); break;
      }
      return;
    }

    // Default: aurora360 (metallic glassy Xbox 360 NXE/Aurora whoosh + chime)
    switch (name) {
      case 'move':
        voice(480, 760, 0.048, 'triangle', 0.06, 0, 2600);
        voice(1120, 880, 0.032, 'sine', 0.028, 0, 3800);
        break;
      case 'select':
        voice(440, 660, 0.075, 'sine', 0.08, 0, 3200);
        voice(880, 1175, 0.12, 'triangle', 0.06, 0.035, 3800);
        break;
      case 'back':
        voice(540, 270, 0.095, 'sine', 0.075, 0, 2200);
        break;
      case 'guide':
        voice(330, 523, 0.13, 'sine', 0.075, 0, 2800);
        voice(659, 880, 0.18, 'triangle', 0.055, 0.04, 3400);
        break;
      case 'boot':
        voice(220, 220, 0.28, 'sine', 0.065, 0, 1800);
        voice(330, 330, 0.32, 'sine', 0.065, 0.06, 2400);
        voice(440, 440, 0.36, 'triangle', 0.065, 0.12, 3000);
        voice(659, 659, 0.45, 'sine', 0.07, 0.18, 3600);
        break;
      case 'save': voice(587, 880, 0.08, 'sine', 0.07); voice(1174, 1174, 0.14, 'triangle', 0.06, 0.07); break;
      case 'load': voice(880, 587, 0.08, 'sine', 0.07); voice(784, 1046, 0.13, 'triangle', 0.06, 0.07); break;
    }
  }
}

export const sfx = new UISounds();
