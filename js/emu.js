// GSNES Snes9x 2010 WebAssembly Runtime (Video, Web Audio, Save States, Rewind, Fast-Forward, Quick Resume)

import { db } from './db.js';

export class GsnesEmulator {
  constructor(canvas, onStats) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = 512;
    this.offscreen.height = 480;
    this.offCtx = this.offscreen.getContext('2d');
    this.imgData = null;

    this.core = null;
    this.romPtr = 0;
    this.running = false;
    this.paused = false;
    this.muted = false;
    this.fastForward = 1; // 1, 2, 3
    this.rewinding = false;
    this.filter = 'sharp'; // sharp | smooth | crt
    this.aspect = '4:3';   // 4:3 | wide | full

    this.profileId = null;
    this.gameId = null;
    this.playSecAcc = 0;
    this.sramDirtyTimer = 0;
    this.onStats = onStats;

    // Input bitmask
    this.inputMask = 0;

    // Rewind ring buffer (captures state every 12 frames, max 60 snapshots = ~12 seconds)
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

  async ensureCore() {
    if (this.core) return this.core;
    if (typeof window.createGsnesCore !== 'function') {
      throw new Error('Núcleo Snes9x WASM (gsnes_core.js) não carregado.');
    }
    this.core = await window.createGsnesCore({
      locateFile: (p) => `./core/${p}`
    });
    return this.core;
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
        if (this.muted || this.paused || !this.running) {
          outL.fill(0);
          outR.fill(0);
          return;
        }
        const ratio = this.srcSampleRate / this.audioCtx.sampleRate;
        const mask = this.ringL.length - 1;
        for (let i = 0; i < outL.length; i++) {
          const avail = (this.ringWrite - this.ringRead) & mask;
          if (avail > 2) {
            const idx = this.ringRead & mask;
            outL[i] = this.ringL[idx];
            outR[i] = this.ringR[idx];
            this.resamplePos += ratio;
            const adv = Math.floor(this.resamplePos);
            this.resamplePos -= adv;
            this.ringRead = (this.ringRead + Math.min(adv, avail - 1)) & mask;
          } else {
            outL[i] = 0;
            outR[i] = 0;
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

  async loadGame(profileId, gameId, romBytes, autoResume = true) {
    await this.ensureCore();
    this.stop();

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
    if (!ok) {
      throw new Error('Não foi possível carregar esta ROM no núcleo Snes9x.');
    }

    this.srcSampleRate = this.core._gsnes_get_sample_rate() || 32040.5;
    this.fps = this.core._gsnes_get_fps() || 60.0988;

    // Restore battery SRAM for this profile
    const savedSram = await db.getSram(profileId, gameId);
    const sramSize = this.core._gsnes_sram_size();
    const sramPtr = this.core._gsnes_sram_ptr();
    if (savedSram && sramPtr && sramSize > 0) {
      const len = Math.min(savedSram.length, sramSize);
      this.core.HEAPU8.set(savedSram.subarray(0, len), sramPtr);
    }

    // Quick Resume (Slot 0) if available
    if (autoResume) {
      const states = await db.getStates(profileId, gameId);
      if (states[0] && states[0].data) {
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

  setInput(mask) {
    this.inputMask = mask;
  }

  setPaused(p) {
    this.paused = p;
    if (!p) this.lastTime = performance.now();
  }

  setMuted(m) {
    this.muted = m;
  }

  setFilter(f) {
    this.filter = f;
    this.ctx.imageSmoothingEnabled = (f === 'smooth');
  }

  setAspect(a) {
    this.aspect = a;
  }

  reset() {
    if (this.core && this.running) {
      this.core._gsnes_reset();
      this.rewindBuf = [];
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
      const w = this.core._gsnes_get_video_w() || 256;
      const h = this.core._gsnes_get_video_h() || 224;
      const tmp = document.createElement('canvas');
      tmp.width = 256;
      tmp.height = 224;
      const tctx = tmp.getContext('2d');
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(this.offscreen, 0, 0, w, h, 0, 0, 256, 224);
      return tmp.toDataURL('image/jpeg', 0.78);
    } catch {
      return null;
    }
  }

  async saveStateSlot(slot) {
    const data = this.captureStateBytes();
    if (!data || !this.profileId || !this.gameId) return null;
    const thumb = this.captureThumbnail();
    return db.saveState(this.profileId, this.gameId, slot, data, thumb);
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
    await this.saveStateSlot(0); // Slot 0 = Quick Resume
  }

  renderFrame() {
    const w = this.core._gsnes_get_video_w();
    const h = this.core._gsnes_get_video_h();
    if (w <= 0 || h <= 0) return;
    const ptr = this.core._gsnes_get_video_ptr();
    if (!this.imgData || this.imgData.width !== w || this.imgData.height !== h) {
      this.imgData = this.offCtx.createImageData(w, h);
    }
    this.imgData.data.set(this.core.HEAPU8.subarray(ptr, ptr + w * h * 4));
    this.offCtx.putImageData(this.imgData, 0, 0);

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.imageSmoothingEnabled = (this.filter === 'smooth');
    this.ctx.drawImage(this.offscreen, 0, 0, w, h, 0, 0, this.canvas.width, this.canvas.height);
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
          this.core._gsnes_run_frame();
          this.renderFrame();
        }
      }
      return;
    }

    const maxSteps = this.fastForward > 1 ? this.fastForward * 2 : 2;
    const targetStep = stepMs / this.fastForward;

    while (this.accum >= targetStep && ran < maxSteps) {
      this.accum -= targetStep;
      this.core._gsnes_set_input(0, this.inputMask);
      this.core._gsnes_run_frame();
      if (ran === 0 || this.fastForward === 1) this.pushAudioFromCore();
      ran++;

      // Rewind snapshot capture every 12 frames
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
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.core) {
      this.core._gsnes_unload();
    }
  }
}
