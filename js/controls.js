// GSNES Pro Input Manager:
// - Theme-matched Multi-touch SNES + Layout Editor
// - Selectable Button Glyph Styles (Nintendo / Xbox / PlayStation)
// - Full Keyboard & Gamepad Remapping
// - 2-Player Local Multiplayer (Bluetooth Controllers P1 & P2)

export const BTN = {
  B: 0,
  Y: 1,
  SELECT: 2,
  START: 3,
  UP: 4,
  DOWN: 5,
  LEFT: 6,
  RIGHT: 7,
  A: 8,
  X: 9,
  L: 10,
  R: 11
};

export const BTN_META = [
  { bit: BTN.UP, name: 'Cima' },
  { bit: BTN.DOWN, name: 'Baixo' },
  { bit: BTN.LEFT, name: 'Esquerda' },
  { bit: BTN.RIGHT, name: 'Direita' },
  { bit: BTN.B, name: 'B (Pulo)' },
  { bit: BTN.A, name: 'A (Giro/Ação)' },
  { bit: BTN.Y, name: 'Y (Correr)' },
  { bit: BTN.X, name: 'X (Extra)' },
  { bit: BTN.L, name: 'L (Ombro Esq)' },
  { bit: BTN.R, name: 'R (Ombro Dir)' },
  { bit: BTN.START, name: 'Start' },
  { bit: BTN.SELECT, name: 'Select' }
];

export const DEFAULT_KB_MAP = {
  [BTN.UP]: 'ArrowUp',
  [BTN.DOWN]: 'ArrowDown',
  [BTN.LEFT]: 'ArrowLeft',
  [BTN.RIGHT]: 'ArrowRight',
  [BTN.B]: 'KeyZ',
  [BTN.A]: 'KeyX',
  [BTN.Y]: 'ShiftLeft',
  [BTN.X]: 'KeyA',
  [BTN.L]: 'KeyQ',
  [BTN.R]: 'KeyE',
  [BTN.START]: 'Enter',
  [BTN.SELECT]: 'ShiftRight'
};

export const DEFAULT_GP_MAP = {
  [BTN.B]: 0,
  [BTN.A]: 1,
  [BTN.Y]: 2,
  [BTN.X]: 3,
  [BTN.L]: 4,
  [BTN.R]: 5,
  [BTN.SELECT]: 8,
  [BTN.START]: 9,
  [BTN.UP]: 12,
  [BTN.DOWN]: 13,
  [BTN.LEFT]: 14,
  [BTN.RIGHT]: 15
};

export const BUTTON_STYLES = {
  nintendo: {
    label: 'Clássico',
    x: { txt: 'X', sub: '' },
    y: { txt: 'Y', sub: '' },
    a: { txt: 'A', sub: '' },
    b: { txt: 'B', sub: '' },
    l: 'L', r: 'R', combo: 'Y+B'
  },
  xbox: {
    label: 'Moderno',
    x: { txt: 'Y', sub: '' },
    y: { txt: 'X', sub: '' },
    a: { txt: 'B', sub: '' },
    b: { txt: 'A', sub: '' },
    l: 'LB', r: 'RB', combo: 'X+A'
  },
  playstation: {
    label: 'Símbolos',
    x: { txt: '△', sub: '' },
    y: { txt: '□', sub: '' },
    a: { txt: '○', sub: '' },
    b: { txt: '✕', sub: '' },
    l: 'L1', r: 'R1', combo: '□+✕'
  }
};

export class InputController {
  constructor({ onMaskChange, onNav, onGuide, onRewind, onFastForward, onPadCountChange }) {
    this.onMaskChange = onMaskChange;
    this.onNav = onNav;
    this.onGuide = onGuide;
    this.onRewind = onRewind;
    this.onFastForward = onFastForward;
    this.onPadCountChange = onPadCountChange;

    this.kbMask = 0;
    this.touchMask = 0;
    this.gpMasks = [0, 0];

    this.kbMap = { ...DEFAULT_KB_MAP };
    this.gpMap = { ...DEFAULT_GP_MAP };
    this.autoRun = false;
    this.inGame = false;
    this.editMode = false;
    this.hasPhysicalGamepad = false;
    this.connectedPads = 0;

    // Remapping capture callback
    this.remapListener = null; // { type: 'kb'|'gp', resolve }

    this.prevGpButtons = {};
    this.lastNavTime = 0;

    this.bindKeyboard();
    this.bindTouch();
    this.startGamepadPoll();
  }

  setMappings(kbMap, gpMap) {
    this.kbMap = { ...DEFAULT_KB_MAP, ...(kbMap || {}) };
    this.gpMap = { ...DEFAULT_GP_MAP, ...(gpMap || {}) };
  }

  applyButtonStyle(styleId = 'nintendo') {
    const st = BUTTON_STYLES[styleId] || BUTTON_STYLES.nintendo;
    document.body.dataset.btnStyle = styleId;
    const setEl = (sel, obj) => {
      const el = document.querySelector(sel);
      if (!el) return;
      el.innerHTML = obj.sub ? `${obj.txt}<small>${obj.sub}</small>` : obj.txt;
    };
    setEl('.snes-x', st.x);
    setEl('.snes-y', st.y);
    setEl('.snes-a', st.a);
    setEl('.snes-b', st.b);
    const lEl = document.querySelector('[data-cluster="l"]');
    const rEl = document.querySelector('[data-cluster="r"]');
    const cEl = document.getElementById('btnComboYB');
    if (lEl) lEl.textContent = st.l;
    if (rEl) rEl.textContent = st.r;
    if (cEl) cEl.textContent = st.combo;
  }

  captureNextInput(type) {
    return new Promise((resolve) => {
      this.remapListener = { type, resolve };
    });
  }

  cancelCapture() {
    if (this.remapListener) {
      this.remapListener.resolve(null);
      this.remapListener = null;
    }
  }

  emitMask(port = 0) {
    if (port === 0) {
      let m = this.kbMask | this.touchMask | this.gpMasks[0];
      if (this.autoRun && (m & ((1 << BTN.LEFT) | (1 << BTN.RIGHT)))) {
        m |= (1 << BTN.Y);
      }
      this.onMaskChange?.(0, m);
    } else {
      this.onMaskChange?.(1, this.gpMasks[1]);
    }
  }

  setBit(target, bit, pressed) {
    if (pressed) this[target] |= (1 << bit);
    else this[target] &= ~(1 << bit);
    this.emitMask(0);
  }

  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (this.remapListener && this.remapListener.type === 'kb') {
        e.preventDefault();
        const r = this.remapListener.resolve;
        this.remapListener = null;
        r(e.code === 'Escape' ? null : e.code);
        return;
      }

      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }

      if (!this.inGame) {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.onNav?.('left');
        else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.onNav?.('right');
        else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.onNav?.('up');
        else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.onNav?.('down');
        else if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyZ') this.onNav?.('ok');
        else if (e.code === 'Escape' || e.code === 'Backspace') this.onNav?.('back');
        return;
      }

      if (e.code === 'Escape') { this.onGuide?.(); return; }
      if (e.code === 'KeyR') { this.onRewind?.(true); return; }
      if (e.code === 'Tab') { e.preventDefault(); this.onFastForward?.(true); return; }

      // Check custom keyboard bindings (+ Space alias for B)
      for (const [bitStr, code] of Object.entries(this.kbMap)) {
        if (code === e.code || (e.code === 'Space' && Number(bitStr) === BTN.B)) {
          this.setBit('kbMask', Number(bitStr), true);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyR') { this.onRewind?.(false); return; }
      if (e.code === 'Tab') { this.onFastForward?.(false); return; }
      for (const [bitStr, code] of Object.entries(this.kbMap)) {
        if (code === e.code || (e.code === 'Space' && Number(bitStr) === BTN.B)) {
          this.setBit('kbMask', Number(bitStr), false);
        }
      }
    });
  }

  haptic() {
    if (this.hapticEnabled === false) return;
    if (navigator.vibrate) try { navigator.vibrate(9); } catch (_) {}
  }

  // True Pro Multi-Touch Engine:
  // Evaluates ALL active touches simultaneously on #touchOverlay so pressing 2, 3, or 4+
  // buttons at once (e.g., D-pad + hold Y to charge + tap B to jump + tap A to dash in Mega Man X)
  // and thumb-rolling across Y/B/A/X works with zero dropped inputs or stuck buttons!
  bindTouch() {
    const overlay = document.getElementById('touchOverlay');
    const dpad = document.getElementById('touchDpad');
    const btnEls = Array.from(document.querySelectorAll('[data-snes-bits]')).map((el) => ({
      el,
      bits: el.dataset.snesBits.split(',').map((n) => parseInt(n, 10))
    }));
    const ind = {
      u: document.getElementById('dIndU'),
      d: document.getElementById('dIndD'),
      l: document.getElementById('dIndL'),
      r: document.getElementById('dIndR')
    };

    const mousePointers = new Map(); // pointerId -> { x, y } for desktop mouse fallback
    let dpadTouchId = null;

    const recomputePoints = (points, isNewTouch = false) => {
      if (this.editMode) return;
      let mask = 0;
      let u = false, d = false, l = false, r = false;
      const pressedEls = new Set();

      const dpadRect = dpad ? dpad.getBoundingClientRect() : null;
      const btnRects = btnEls.map((b) => ({ ...b, rect: b.el.getBoundingClientRect() }));

      // Check if tracked dpad finger is still present
      if (dpadTouchId !== null && !points.some((p) => p.id === dpadTouchId)) {
        dpadTouchId = null;
      }

      for (const pt of points) {
        let handledByDpad = false;
        if (dpadRect && dpadRect.width > 0) {
          const cx = dpadRect.left + dpadRect.width / 2;
          const cy = dpadRect.top + dpadRect.height / 2;
          const dx = pt.x - cx;
          const dy = pt.y - cy;
          const dist = Math.hypot(dx, dy);
          const inDpadZone = (pt.id === dpadTouchId)
            ? dist < dpadRect.width * 1.15
            : (pt.x >= dpadRect.left - 18 && pt.x <= dpadRect.right + 18 &&
               pt.y >= dpadRect.top - 18 && pt.y <= dpadRect.bottom + 18);

          if (inDpadZone) {
            if (dpadTouchId === null) dpadTouchId = pt.id;
            handledByDpad = true;
            if (dist >= 10) {
              const ang = Math.atan2(dy, dx) * (180 / Math.PI);
              if (ang < -22.5 && ang > -157.5) u = true;
              if (ang > 22.5 && ang < 157.5) d = true;
              if (ang > 112.5 || ang < -112.5) l = true;
              if (ang > -67.5 && ang < 67.5) r = true;
            }
          }
        }
        if (handledByDpad) continue;

        // Check all face/shoulder/menu buttons with forgiving 10px margin (supports rolling thumb Y+B!)
        for (const b of btnRects) {
          if (b.rect.width === 0) continue;
          const pad = 10;
          if (
            pt.x >= b.rect.left - pad &&
            pt.x <= b.rect.right + pad &&
            pt.y >= b.rect.top - pad &&
            pt.y <= b.rect.bottom + pad
          ) {
            pressedEls.add(b.el);
            for (const bit of b.bits) mask |= (1 << bit);
          }
        }
      }

      if (u) mask |= (1 << BTN.UP);
      if (d) mask |= (1 << BTN.DOWN);
      if (l) mask |= (1 << BTN.LEFT);
      if (r) mask |= (1 << BTN.RIGHT);

      ind.u?.classList.toggle('active', u);
      ind.d?.classList.toggle('active', d);
      ind.l?.classList.toggle('active', l);
      ind.r?.classList.toggle('active', r);
      for (const b of btnEls) b.el.classList.toggle('pressed', pressedEls.has(b.el));

      const addedBits = mask & ~this.touchMask;
      if (mask !== this.touchMask) {
        this.touchMask = mask;
        this.emitMask(0);
        if (isNewTouch || addedBits) this.haptic();
      }
    };

    if (overlay) {
      const handleTouch = (e, isNew = false) => {
        if (this.editMode) return;
        if (e.cancelable) e.preventDefault();
        const pts = [];
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i];
          pts.push({ id: t.identifier, x: t.clientX, y: t.clientY });
        }
        recomputePoints(pts, isNew);
      };

      overlay.addEventListener('touchstart', (e) => handleTouch(e, true), { passive: false });
      overlay.addEventListener('touchmove', (e) => handleTouch(e, false), { passive: false });
      overlay.addEventListener('touchend', (e) => handleTouch(e, false), { passive: false });
      overlay.addEventListener('touchcancel', (e) => handleTouch(e, false), { passive: false });

      // Desktop mouse / stylus fallback (ignore touch pointers so they don't double-fire)
      const syncMouse = (isNew = false) => {
        const pts = Array.from(mousePointers.entries()).map(([id, p]) => ({ id, x: p.x, y: p.y }));
        recomputePoints(pts, isNew);
      };
      overlay.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || this.editMode) return;
        e.preventDefault();
        mousePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        syncMouse(true);
      });
      window.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch' || !mousePointers.has(e.pointerId)) return;
        mousePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        syncMouse(false);
      });
      const endMouse = (e) => {
        if (e.pointerType === 'touch' || !mousePointers.has(e.pointerId)) return;
        mousePointers.delete(e.pointerId);
        syncMouse(false);
      };
      window.addEventListener('pointerup', endMouse);
      window.addEventListener('pointercancel', endMouse);
    }
  }

  initLayoutEditor(onSave) {
    document.querySelectorAll('.touch-draggable').forEach((el) => {
      let pid = null, startX = 0, startY = 0, baseX = 0, baseY = 0;
      el.addEventListener('pointerdown', (e) => {
        if (!this.editMode) return;
        e.preventDefault();
        e.stopPropagation();
        pid = e.pointerId;
        el.setPointerCapture(e.pointerId);
        startX = e.clientX; startY = e.clientY;
        baseX = parseFloat(el.dataset.ox || '0');
        baseY = parseFloat(el.dataset.oy || '0');
      });
      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid || !this.editMode) return;
        e.preventDefault();
        const nx = Math.round(baseX + (e.clientX - startX));
        const ny = Math.round(baseY + (e.clientY - startY));
        el.dataset.ox = String(nx);
        el.dataset.oy = String(ny);
        const sc = parseFloat(el.dataset.scale || '1');
        el.style.transform = `translate(${nx}px, ${ny}px) scale(${sc})`;
      });
      const done = (e) => {
        if (e.pointerId !== pid) return;
        pid = null;
        onSave?.();
      };
      el.addEventListener('pointerup', done);
      el.addEventListener('pointercancel', done);
    });
  }

  applyTouchLayout(layout) {
    const scale = layout?.scale ?? 1;
    const opacity = layout?.opacity ?? 0.85;
    const deck = document.getElementById('touchOverlay');
    if (deck) deck.style.setProperty('--touch-opacity', String(opacity));

    document.querySelectorAll('.touch-draggable').forEach((el) => {
      const id = el.dataset.cluster;
      const pos = layout?.positions?.[id] || { x: 0, y: 0 };
      el.dataset.ox = String(pos.x);
      el.dataset.oy = String(pos.y);
      el.dataset.scale = String(scale);
      el.style.transform = `translate(${pos.x}px, ${pos.y}px) scale(${scale})`;
    });
  }

  readTouchLayout(scale, opacity) {
    const positions = {};
    document.querySelectorAll('.touch-draggable').forEach((el) => {
      positions[el.dataset.cluster] = {
        x: parseFloat(el.dataset.ox || '0'),
        y: parseFloat(el.dataset.oy || '0')
      };
    });
    return { scale, opacity, positions };
  }

  startGamepadPoll() {
    window.addEventListener('gamepadconnected', () => {
      this.hasPhysicalGamepad = true;
      document.body.classList.add('gamepad-active');
    });
    window.addEventListener('gamepaddisconnected', () => {
      const remaining = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      if (remaining.length === 0) {
        this.hasPhysicalGamepad = false;
        this.gpMasks = [0, 0];
        this.emitMask(0);
        this.emitMask(1);
        document.body.classList.remove('gamepad-active');
      }
    });

    const DEADZONE = 0.38;
    const poll = () => {
      requestAnimationFrame(poll);
      const rawPads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      if (rawPads.length !== this.connectedPads) {
        this.connectedPads = rawPads.length;
        if (rawPads.length === 0 && this.hasPhysicalGamepad) {
          this.hasPhysicalGamepad = false;
          document.body.classList.remove('gamepad-active');
        }
        this.onPadCountChange?.(rawPads.length);
      }
      if (rawPads.length === 0) return;

      // Capture gamepad button for remapper
      if (this.remapListener && this.remapListener.type === 'gp') {
        const gp0 = rawPads[0];
        for (let bi = 0; bi < gp0.buttons.length; bi++) {
          if (gp0.buttons[bi]?.pressed) {
            const r = this.remapListener.resolve;
            this.remapListener = null;
            r(bi);
            return;
          }
        }
        return;
      }

      // Process Player 1 (port 0) and Player 2 (port 1)
      for (let port = 0; port < Math.min(2, rawPads.length); port++) {
        const gp = rawPads[port];
        const pressed = (i) => !!(gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5));
        const axX = gp.axes[0] || 0;
        const axY = gp.axes[1] || 0;

        if (port === 0) {
          const anyBtn = gp.buttons.some((b) => b.pressed) || Math.abs(axX) > DEADZONE || Math.abs(axY) > DEADZONE;
          if (anyBtn && !this.hasPhysicalGamepad) {
            this.hasPhysicalGamepad = true;
            document.body.classList.add('gamepad-active');
          }

          const l2 = pressed(6);
          const r2 = pressed(7);
          const guideNow = pressed(16) || (l2 && r2);
          if (guideNow && !this.prevGpButtons.guide && this.inGame) this.onGuide?.();
          this.prevGpButtons.guide = guideNow;

          // L2 = Hold Rewind, R2 = Hold Fast-Forward (when not pressing both for Guide)
          if (this.inGame && !guideNow) {
            if (l2 !== !!this.prevGpButtons.rew) {
              this.prevGpButtons.rew = l2;
              this.onRewind?.(l2);
            }
            if (r2 !== !!this.prevGpButtons.ff) {
              this.prevGpButtons.ff = r2;
              this.onFastForward?.(r2);
            }
          }

          if (!this.inGame) {
            const now = performance.now();
            if (now - this.lastNavTime > 170) {
              if (axX < -DEADZONE || pressed(14)) { this.onNav?.('left'); this.lastNavTime = now; }
              else if (axX > DEADZONE || pressed(15)) { this.onNav?.('right'); this.lastNavTime = now; }
              else if (axY < -DEADZONE || pressed(12)) { this.onNav?.('up'); this.lastNavTime = now; }
              else if (axY > DEADZONE || pressed(13)) { this.onNav?.('down'); this.lastNavTime = now; }
            }
            if (pressed(0) && !this.prevGpButtons.a) this.onNav?.('ok');
            if (pressed(1) && !this.prevGpButtons.b) this.onNav?.('back');
            this.prevGpButtons.a = pressed(0);
            this.prevGpButtons.b = pressed(1);
            continue;
          }
        }

        let m = 0;
        for (const [bitStr, gpIdx] of Object.entries(this.gpMap)) {
          if (pressed(gpIdx)) m |= (1 << Number(bitStr));
        }
        if (axY < -DEADZONE) m |= (1 << BTN.UP);
        if (axY > DEADZONE) m |= (1 << BTN.DOWN);
        if (axX < -DEADZONE) m |= (1 << BTN.LEFT);
        if (axX > DEADZONE) m |= (1 << BTN.RIGHT);

        if (m !== this.gpMasks[port]) {
          this.gpMasks[port] = m;
          this.emitMask(port);
        }
      }
    };
    requestAnimationFrame(poll);
  }
}
