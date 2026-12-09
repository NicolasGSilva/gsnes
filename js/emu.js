// GSNES Dual-Core SNES WebAssembly Runtime
// Supports: 'snes9x2010' (Leve / Turbo) AND 'snes9x163' (Snes9x 1.63 Precisão / HD)
// + 2-Player Multiplayer + Web Audio + Rewind + Fast-Forward + Save States w/ Thumbnails + Quick Resume

import { db } from './db.js';

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Falha ao carregar núcleo: ${src}`));
    document.head.appendChild(s);
  });
}

export class GsnesEmulator {
  constructor(canvas, onStats) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.imgData = null;

    this.cores = {};      // cached WASM instances by coreId
    this.coreId = 'snes9x2010';
    this.core = null;
    this.romPtr = 0;

    this.running = false;
    this.paused = false;
    this.muted = false;
    this.volume = 1.0;
    this.fastForward = 1;
    this.rewinding = false;
    this.filter = 'sharp';
    this.aspect = '4:3';

    this.profileId = null;
    this.gameId = null;
    this.playSecAcc = 0;
    this.sramDirtyTimer = 0;
    this.onStats = onStats;

    // 2-Player Joypad masks + Turbo autofire mask
    this.inputMasks = [0, 0];
    this.turboMask = 0;
    this.turboPhase = 0;

    // Rewind ring buffer
    this.rewindBuf = [];
    this.rewindFrameCtr = 0;
    this.maxRewindSnapshots = 60;

    // Web Audio Ring Buffer
    this.audioCtx = null;
    this.scriptNode = null;
    this.ringL = new Float32Array(16384);
    this.ringR = new Float32Array(16384);
    this.ringRead = 0;
    this.ringWrite = 0;
    this.srcSampleRate = 32040.5;
    this.resamplePos = 0;

    this.rafId = null;
    this.lastTime = 0;
    this.accum = 0;
    this.fps = 60.0988;
  }

  async ensureCore(coreId = 'snes9x2010') {
    if (this.cores[coreId]) {
      this.coreId = coreId;
      this.core = this.cores[coreId];
      return this.core;
    }

    if (coreId === 'snes9x163') {
      await loadScriptOnce('./core/gsnes_core_hd.js');
      if (typeof window.createGsnesCoreHD !== 'function') {
        throw new Error('Núcleo Snes9x 1.63 HD não disponível.');
      }
      const inst = await window.createGsnesCoreHD({ locateFile: (p) => `./core/${p}` });
      this.cores[coreId] = inst;
      this.coreId = coreId;
      this.core = inst;
      return inst;
    }

    await loadScriptOnce('./core/gsnes_core.js');
    if (typeof window.createGsnesCore !== 'function') {
      throw new Error('Núcleo Snes9x 2010 não disponível.');
    }
    const inst = await window.createGsnesCore({ locateFile: (p) => `./core/${p}` });
    this.cores[coreId] = inst;
    this.coreId = coreId;
    this.core = inst;
    return inst;
  }

  initAudio() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.audioCtx = new AC();
      this.scriptNode = this.audioCtx.createScriptProcessor(1024, 0, 2);
      this.scriptNode.onaudioprocess = (ev) => {
        const outL = ev.outputBuffer.getChannelData(0);
        const outR = ev.outputBuffer.getChannelData(1);
        if (this.muted || this.paused || !this.running || this.volume <= 0) {
          outL.fill(0); outR.fill(0); return;
        }
        const vol = this.volume;
        const ratio = (this.srcSampleRate * (this.fastForward < 1 ? this.fastForward : 1)) / this.audioCtx.sampleRate;
        const mask = this.ringL.length - 1;
        for (let i = 0; i < outL.length; i++) {
          const avail = (this.ringWrite - this.ringRead) & mask;
          if (avail > 2) {
            const idx = this.ringRead & mask;
            outL[i] = this.ringL[idx] * vol;
            outR[i] = this.ringR[idx] * vol;
            this.resamplePos += ratio;
            const adv = Math.floor(this.resamplePos);
            this.resamplePos -= adv;
            this.ringRead = (this.ringRead + Math.min(adv, avail - 1)) & mask;
          } else {
            outL[i] = 0; outR[i] = 0;
          }
        }
      };
      this.scriptNode.connect(this.audioCtx.destination);
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  pushAudioFromCore() {
    if (!this.audioCtx || this.muted) return;
    const frames = this.core._gsnes_get_audio_frames();
    if (frames <= 0) return;
    const ptr = this.core._gsnes_get_audio_ptr() >> 1;
    const heap16 = this.core.HEAP16;
    const mask = this.ringL.length - 1;
    for (let i = 0; i < frames; i++) {
      const next = (this.ringWrite + 1) & mask;
      if (next === this.ringRead) break;
      this.ringL[this.ringWrite] = heap16[ptr + i * 2] / 32768.0;
      this.ringR[this.ringWrite] = heap16[ptr + i * 2 + 1] / 32768.0;
      this.ringWrite = next;
    }
  }

  async loadGame(profileId, gameId, romBytes, autoResume = true, coreId = 'snes9x2010') {
    this.stop();
    await this.ensureCore(coreId);

    this.profileId = profileId;
    this.gameId = gameId;
    this.rewindBuf = [];
    this.rewindFrameCtr = 0;
    this.ringRead = this.ringWrite = 0;

    if (this.romPtr) {
      this.core._free(this.romPtr);
      this.romPtr = 0;
    }
    this.romPtr = this.core._malloc(romBytes.length);
    this.core.HEAPU8.set(romBytes, this.romPtr);

    const ok = this.core._gsnes_load_rom(this.romPtr, romBytes.length);
    if (!ok) throw new Error('Não foi possível carregar esta ROM no núcleo selecionado.');

    this.srcSampleRate = this.core._gsnes_get_sample_rate() || 32040.5;
    this.fps = this.core._gsnes_get_fps() || 60.0988;

    // Restore battery SRAM (compatible across both cores!)
    const savedSram = await db.getSram(profileId, gameId);
    const sramSize = this.core._gsnes_sram_size();
    const sramPtr = this.core._gsnes_sram_ptr();
    if (savedSram && sramPtr && sramSize > 0) {
      const len = Math.min(savedSram.length, sramSize);
      this.core.HEAPU8.set(savedSram.subarray(0, len), sramPtr);
    }

    // Quick Resume (Slot 0 — only if saved with same core)
    if (autoResume) {
      const states = await db.getStates(profileId, gameId);
      if (states[0] && states[0].data && (!states[0].coreId || states[0].coreId === coreId)) {
        this.loadStateBytes(states[0].data);
      }
    }

    this.initAudio();
    this.running = true;
    this.paused = false;
    this.lastTime = performance.now();
    this.accum = 0;
    this.loop(this.lastTime);
  }

  setInput(port, mask) {
    if (port === 0 || port === 1) this.inputMasks[port] = mask;
  }

  setPaused(p) {
    this.paused = p;
    if (!p) this.lastTime = performance.now();
  }

  setMuted(m) { this.muted = m; }
  setVolume(v) { this.volume = Math.max(0, Math.min(1, Number(v))); }
  setTurboMask(m) { this.turboMask = m | 0; }
  setFilter(f) { this.filter = f; this.ctx.imageSmoothingEnabled = (f === 'smooth'); }
  setAspect(a) { this.aspect = a; }

  captureScreenshot() {
    try {
      const tmp = document.createElement('canvas');
      tmp.width = (this.canvas.width || 256) * 2;
      tmp.height = (this.canvas.height || 224) * 2;
      const tctx = tmp.getContext('2d');
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(this.canvas, 0, 0, tmp.width, tmp.height);
      return tmp.toDataURL('image/png');
    } catch { return null; }
  }

  reset() {
    if (this.core && this.running) {
      this.core._gsnes_reset();
      this.rewindBuf = [];
    }
  }

  applyCheats(cheats = []) {
    if (!this.core || !this.running || !this.core._gsnes_cheat_reset) return;
    this.core._gsnes_cheat_reset();
    const enc = new TextEncoder();
    let idx = 0;
    for (const c of cheats) {
      if (!c || !c.code) continue;
      const parts = String(c.code).split(/[+\n,;]+/).map((s) => s.trim()).filter(Boolean);
      for (const code of parts) {
        const bytes = enc.encode(code);
        const ptr = this.core._malloc(bytes.length + 1);
        this.core.HEAPU8.set(bytes, ptr);
        this.core.HEAPU8[ptr + bytes.length] = 0;
        this.core._gsnes_cheat_set(idx++, c.enabled ? 1 : 0, ptr);
        this.core._free(ptr);
      }
    }
  }

  captureStateBytes() {
    if (!this.core || !this.running) return null;
    const sz = this.core._gsnes_state_size();
    if (sz <= 0) return null;
    const ptr = this.core._malloc(sz);
    const ok = this.core._gsnes_save_state(ptr, sz);
    let out = null;
    if (ok) out = new Uint8Array(this.core.HEAPU8.subarray(ptr, ptr + sz));
    this.core._free(ptr);
    return out;
  }

  loadStateBytes(bytes) {
    if (!this.core || !bytes || bytes.length === 0) return false;
    const ptr = this.core._malloc(bytes.length);
    this.core.HEAPU8.set(bytes, ptr);
    const ok = this.core._gsnes_load_state(ptr, bytes.length);
    this.core._free(ptr);
    return !!ok;
  }

  captureThumbnail() {
    try {
      const tmp = document.createElement('canvas');
      tmp.width = 256; tmp.height = 224;
      const tctx = tmp.getContext('2d');
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(this.canvas, 0, 0, this.canvas.width, this.canvas.height, 0, 0, 256, 224);
      return tmp.toDataURL('image/jpeg', 0.78);
    } catch { return null; }
  }

  async saveStateSlot(slot) {
    const data = this.captureStateBytes();
    if (!data || !this.profileId || !this.gameId) return null;
    const thumb = this.captureThumbnail();
    const rec = await db.saveState(this.profileId, this.gameId, slot, data, thumb);
    rec.coreId = this.coreId;
    return rec;
  }

  async loadStateSlot(slot) {
    if (!this.profileId || !this.gameId) return false;
    const states = await db.getStates(this.profileId, this.gameId);
    if (!states[slot] || !states[slot].data) return false;
    return this.loadStateBytes(states[slot].data);
  }

  async saveSram() {
    if (!this.core || !this.running || !this.profileId || !this.gameId) return;
    const sramSize = this.core._gsnes_sram_size();
    const sramPtr = this.core._gsnes_sram_ptr();
    if (sramPtr && sramSize > 0) {
      const copy = new Uint8Array(this.core.HEAPU8.subarray(sramPtr, sramPtr + sramSize));
      await db.saveSram(this.profileId, this.gameId, copy);
    }
  }

  async quickSaveAndPersist() {
    if (!this.running) return;
    await this.saveSram();
    await this.saveStateSlot(0);
  }

  renderFrame() {
    const w = this.core._gsnes_get_video_w();
    const h = this.core._gsnes_get_video_h();
    if (w <= 0 || h <= 0) return;
    const ptr = this.core._gsnes_get_video_ptr();
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.imgData = null;
    }
    if (!this.imgData || this.imgData.width !== w || this.imgData.height !== h) {
      this.imgData = this.ctx.createImageData(w, h);
    }
    this.imgData.data.set(this.core.HEAPU8.subarray(ptr, ptr + w * h * 4));
    this.ctx.putImageData(this.imgData, 0, 0);
  }

  loop(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
    if (this.paused) return;

    const dt = Math.min(100, now - this.lastTime);
    this.lastTime = now;
    this.accum += dt;

    const stepMs = 1000.0 / this.fps;
    let ran = 0;

    if (this.rewinding) {
      if (this.accum >= stepMs * 2) {
        this.accum = 0;
        const snap = this.rewindBuf.pop();
        if (snap) {
          this.loadStateBytes(snap);
          this.core._gsnes_set_input(0, 0);
          this.core._gsnes_set_input(1, 0);
          this.core._gsnes_run_frame();
          this.renderFrame();
        }
      }
      return;
    }

    const maxSteps = this.fastForward > 1 ? Math.ceil(this.fastForward) * 2 : 2;
    const targetStep = stepMs / Math.max(0.25, this.fastForward);

    while (this.accum >= targetStep && ran < maxSteps) {
      this.accum -= targetStep;
      let m0 = this.inputMasks[0];
      if (this.turboMask && (m0 & this.turboMask)) {
        this.turboPhase = (this.turboPhase + 1) & 3;
        if (this.turboPhase >= 2) m0 &= ~this.turboMask;
      }
      this.core._gsnes_set_input(0, m0);
      this.core._gsnes_set_input(1, this.inputMasks[1]);
      this.core._gsnes_run_frame();
      if (this.onFrame && this.core._gsnes_wram_ptr && this.core._gsnes_wram_size) {
        const wSz = this.core._gsnes_wram_size();
        const wPtr = this.core._gsnes_wram_ptr();
        if (wPtr && wSz > 0) this.onFrame(this.core.HEAPU8.subarray(wPtr, wPtr + wSz));
      }
      if (ran === 0 || this.fastForward <= 1) this.pushAudioFromCore();
      ran++;

      this.rewindFrameCtr++;
      if (this.rewindFrameCtr >= 12) {
        this.rewindFrameCtr = 0;
        const snap = this.captureStateBytes();
        if (snap) {
          this.rewindBuf.push(snap);
          if (this.rewindBuf.length > this.maxRewindSnapshots) this.rewindBuf.shift();
        }
      }
    }

    if (ran > 0) {
      this.renderFrame();
      this._fpsFrames = (this._fpsFrames || 0) + ran;
      this._fpsLast = this._fpsLast || now;
      if (now - this._fpsLast >= 500) {
        const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLast));
        this._fpsFrames = 0;
        this._fpsLast = now;
        this.onFps?.(fps);
      }
      this.playSecAcc += dt / 1000;
      this.sramDirtyTimer += dt / 1000;
      if (this.sramDirtyTimer >= 10) {
        this.sramDirtyTimer = 0;
        this.saveSram();
        if (this.onStats) {
          const secs = Math.floor(this.playSecAcc);
          this.playSecAcc -= secs;
          if (secs > 0) this.onStats(secs);
        }
      }
    }
  }

  stop() {
    this.running = false;
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    if (this.core) {
      this.core._gsnes_unload();
      if (this.romPtr) {
        this.core._free(this.romPtr);
        this.romPtr = 0;
      }
    }
  }
}
