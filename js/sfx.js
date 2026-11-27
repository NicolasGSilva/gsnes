// GSNES UI Sound Synthesizer — 5 Selectable Console Sound Packs
// Themes: aurora360 | switch | ps5 | steamdeck | xboxseries

class UISounds {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.theme = 'aurora360';
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const tone = (freq, endFreq, dur, type, vol, delay = 0) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + delay + dur);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.linearRampToValueAtTime(vol, now + delay + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.02);
    };

    const t = this.theme || 'aurora360';

    if (t === 'switch') {
      // Crisp, bright Nintendo Switch clicks & snaps
      switch (name) {
        case 'move': tone(1100, 1480, 0.028, 'sine', 0.06); break;
        case 'select': tone(980, 1560, 0.055, 'sine', 0.08); tone(1560, 1980, 0.055, 'triangle', 0.06, 0.03); break;
        case 'back': tone(920, 620, 0.05, 'sine', 0.07); break;
        case 'guide': tone(1200, 800, 0.04, 'triangle', 0.07); tone(800, 1200, 0.06, 'sine', 0.06, 0.045); break;
        case 'boot': tone(880, 880, 0.06, 'sine', 0.08, 0); tone(1320, 1320, 0.09, 'sine', 0.08, 0.08); break;
        case 'save': tone(1046, 1568, 0.09, 'sine', 0.07); break;
        case 'load': tone(1568, 1046, 0.09, 'sine', 0.07); break;
      }
      return;
    }

    if (t === 'ps5') {
      // Soft, airy, harmonic PlayStation 5 chimes
      switch (name) {
        case 'move': tone(440, 520, 0.07, 'sine', 0.045); tone(880, 880, 0.06, 'sine', 0.02); break;
        case 'select': tone(523, 659, 0.12, 'sine', 0.06); tone(784, 1046, 0.18, 'sine', 0.05, 0.04); break;
        case 'back': tone(494, 330, 0.12, 'sine', 0.055); break;
        case 'guide': tone(392, 587, 0.16, 'sine', 0.055); tone(784, 988, 0.22, 'sine', 0.04, 0.05); break;
        case 'boot': tone(261, 261, 0.35, 'sine', 0.05, 0); tone(392, 392, 0.35, 'sine', 0.05, 0.06); tone(523, 659, 0.45, 'sine', 0.05, 0.12); break;
        case 'save': tone(587, 880, 0.14, 'sine', 0.06); break;
        case 'load': tone(880, 587, 0.14, 'sine', 0.06); break;
      }
      return;
    }

    if (t === 'steamdeck') {
      // Tactile, low-mid Steam Deck Big Picture thocks & sweeps
      switch (name) {
        case 'move': tone(280, 340, 0.035, 'triangle', 0.07); break;
        case 'select': tone(320, 560, 0.065, 'triangle', 0.08); tone(640, 800, 0.08, 'sine', 0.05, 0.03); break;
        case 'back': tone(340, 210, 0.07, 'triangle', 0.07); break;
        case 'guide': tone(240, 480, 0.09, 'triangle', 0.075); tone(480, 720, 0.1, 'sine', 0.05, 0.05); break;
        case 'boot': tone(196, 294, 0.12, 'triangle', 0.07, 0); tone(392, 587, 0.22, 'sine', 0.065, 0.1); break;
        case 'save': tone(440, 660, 0.09, 'triangle', 0.07); break;
        case 'load': tone(660, 440, 0.09, 'triangle', 0.07); break;
      }
      return;
    }

    if (t === 'xboxseries') {
      // Warm, deep Xbox Series X|S subtle bass clicks
      switch (name) {
        case 'move': tone(220, 290, 0.04, 'sine', 0.065); break;
        case 'select': tone(260, 440, 0.08, 'sine', 0.075); tone(520, 660, 0.1, 'triangle', 0.045, 0.03); break;
        case 'back': tone(310, 175, 0.08, 'sine', 0.065); break;
        case 'guide': tone(220, 330, 0.11, 'sine', 0.075); tone(440, 554, 0.16, 'sine', 0.055, 0.05); break;
        case 'boot': tone(146, 146, 0.3, 'sine', 0.07, 0); tone(220, 220, 0.32, 'sine', 0.065, 0.07); tone(330, 440, 0.38, 'triangle', 0.06, 0.14); break;
        case 'save': tone(392, 587, 0.1, 'sine', 0.07); break;
        case 'load': tone(587, 392, 0.1, 'sine', 0.07); break;
      }
      return;
    }

    // Default: aurora360 (metallic/glassy Xbox 360 Aurora signature)
    switch (name) {
      case 'move':
        tone(520, 740, 0.045, 'triangle', 0.055);
        tone(1180, 960, 0.03, 'sine', 0.025);
        break;
      case 'select':
        tone(440, 660, 0.07, 'sine', 0.075);
        tone(880, 1175, 0.11, 'triangle', 0.06, 0.035);
        break;
      case 'back':
        tone(520, 290, 0.09, 'sine', 0.07);
        break;
      case 'guide':
        tone(330, 523, 0.12, 'sine', 0.07);
        tone(659, 784, 0.16, 'triangle', 0.055, 0.04);
        break;
      case 'boot':
        tone(220, 220, 0.25, 'sine', 0.06, 0);
        tone(330, 330, 0.28, 'sine', 0.06, 0.06);
        tone(440, 440, 0.32, 'triangle', 0.065, 0.12);
        tone(659, 659, 0.42, 'sine', 0.07, 0.18);
        break;
      case 'save':
        tone(587, 880, 0.08, 'sine', 0.07);
        tone(1174, 1174, 0.14, 'triangle', 0.06, 0.07);
        break;
      case 'load':
        tone(880, 587, 0.08, 'sine', 0.07);
        tone(784, 1046, 0.13, 'triangle', 0.06, 0.07);
        break;
    }
  }
}

export const sfx = new UISounds();
