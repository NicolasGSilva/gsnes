// GSNES Pro Input Manager: Multi-touch SNES + Layout Editor + Auto-Run/Combo + Keyboard + Bluetooth Gamepad

// Libretro SNES Joypad bit positions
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

export class InputController {
  constructor({ onMaskChange, onNav, onGuide, onRewind, onFastForward }) {
    this.onMaskChange = onMaskChange;
    this.onNav = onNav;
    this.onGuide = onGuide;
    this.onRewind = onRewind;
    this.onFastForward = onFastForward;

    this.kbMask = 0;
    this.touchMask = 0;
    this.gpMask = 0;
    this.autoRun = false;
    this.inGame = false;
    this.editMode = false;
    this.hasPhysicalGamepad = false;

    this.prevGpButtons = {};
    this.lastNavTime = 0;

    this.bindKeyboard();
    this.bindTouch();
    this.startGamepadPoll();
  }

  emitMask() {
    let m = this.kbMask | this.touchMask | this.gpMask;
    // Optional Auto-Run: automatically holds Y when pressing Left or Right
    if (this.autoRun && (m & ((1 << BTN.LEFT) | (1 << BTN.RIGHT)))) {
      m |= (1 << BTN.Y);
    }
    if (this.onMaskChange) this.onMaskChange(m);
  }

  setBit(target, bit, pressed) {
    if (pressed) this[target] |= (1 << bit);
    else this[target] &= ~(1 << bit);
    this.emitMask();
  }

  bindKeyboard() {
    const map = {
      ArrowUp: BTN.UP, KeyW: BTN.UP,
      ArrowDown: BTN.DOWN, KeyS: BTN.DOWN,
      ArrowLeft: BTN.LEFT, KeyA: BTN.LEFT,
      ArrowRight: BTN.RIGHT, KeyD: BTN.RIGHT,
      KeyZ: BTN.B, Space: BTN.B,
      KeyX: BTN.A,
      ShiftLeft: BTN.Y, KeyJ: BTN.Y,
      KeyK: BTN.X, KeyC: BTN.L, KeyV: BTN.R,
      Enter: BTN.START, ShiftRight: BTN.SELECT
    };

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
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

      const bit = map[e.code];
      if (bit !== undefined) this.setBit('kbMask', bit, true);
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyR') { this.onRewind?.(false); return; }
      if (e.code === 'Tab') { this.onFastForward?.(false); return; }
      const bit = map[e.code];
      if (bit !== undefined) this.setBit('kbMask', bit, false);
    });
  }

  haptic() {
    if (navigator.vibrate) try { navigator.vibrate(7); } catch (_) {}
  }

  bindTouch() {
    // Individual SNES buttons + Combo (Y+B) button
    document.querySelectorAll('[data-snes-bits]').forEach((el) => {
      const bits = el.dataset.snesBits.split(',').map((n) => parseInt(n, 10));
      const pointers = new Set();

      el.addEventListener('pointerdown', (e) => {
        if (this.editMode) return;
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        pointers.add(e.pointerId);
        el.classList.add('pressed');
        bits.forEach((b) => this.setBit('touchMask', b, true));
        this.haptic();
      });

      const release = (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (pointers.size === 0) {
          el.classList.remove('pressed');
          bits.forEach((b) => this.setBit('touchMask', b, false));
        }
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    });

    // 8-way sliding D-pad
    const dpad = document.getElementById('touchDpad');
    if (!dpad) return;
    const ind = {
      u: document.getElementById('dIndU'),
      d: document.getElementById('dIndD'),
      l: document.getElementById('dIndL'),
      r: document.getElementById('dIndR')
    };
    let pid = null;
    let cur = { u: false, d: false, l: false, r: false };

    const apply = (u, d, l, r) => {
      if (u !== cur.u) { this.setBit('touchMask', BTN.UP, u); ind.u?.classList.toggle('active', u); }
      if (d !== cur.d) { this.setBit('touchMask', BTN.DOWN, d); ind.d?.classList.toggle('active', d); }
      if (l !== cur.l) { this.setBit('touchMask', BTN.LEFT, l); ind.l?.classList.toggle('active', l); }
      if (r !== cur.r) { this.setBit('touchMask', BTN.RIGHT, r); ind.r?.classList.toggle('active', r); }
      cur = { u, d, l, r };
    };

    const evalPoint = (x, y) => {
      const rect = dpad.getBoundingClientRect();
      const dx = x - (rect.left + rect.width / 2);
      const dy = y - (rect.top + rect.height / 2);
      if (Math.hypot(dx, dy) < 12) { apply(false, false, false, false); return; }
      const ang = Math.atan2(dy, dx) * (180 / Math.PI);
      apply(
        ang < -22.5 && ang > -157.5,
        ang > 22.5 && ang < 157.5,
        ang > 112.5 || ang < -112.5,
        ang > -67.5 && ang < 67.5
      );
    };

    dpad.addEventListener('pointerdown', (e) => {
      if (this.editMode) return;
      e.preventDefault();
      pid = e.pointerId;
      dpad.setPointerCapture(e.pointerId);
      evalPoint(e.clientX, e.clientY);
      this.haptic();
    });
    dpad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid || this.editMode) return;
      e.preventDefault();
      evalPoint(e.clientX, e.clientY);
    });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      apply(false, false, false, false);
    };
    dpad.addEventListener('pointerup', end);
    dpad.addEventListener('pointercancel', end);
  }

  // Visual Touch Layout Editor (drag clusters, scale & opacity saved per orientation)
  initLayoutEditor(onSave) {
    document.querySelectorAll('.touch-draggable').forEach((el) => {
      let pid = null, startX = 0, startY = 0, baseX = 0, baseY = 0;
      el.addEventListener('pointerdown', (e) => {
        if (!this.editMode) return;
        e.preventDefault();
        e.stopPropagation();
        pid = e.pointerId;
        el.setPointerCapture(e.pointerId);
        startX = e.clientX;
        startY = e.clientY;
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
    const opacity = layout?.opacity ?? 0.82;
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
    const poll = () => {
      requestAnimationFrame(poll);
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const gp = pads[0];
      if (!gp) return;

      const pressed = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
      const axX = gp.axes[0] || 0;
      const axY = gp.axes[1] || 0;

      const anyBtn = gp.buttons.some((b) => b.pressed) || Math.abs(axX) > 0.4 || Math.abs(axY) > 0.4;
      if (anyBtn && !this.hasPhysicalGamepad) {
        this.hasPhysicalGamepad = true;
        document.body.classList.add('gamepad-active');
      }

      // Guide button (Home / 16 or L2+R2)
      const guideNow = pressed(16) || (pressed(6) && pressed(7));
      if (guideNow && !this.prevGpButtons.guide) {
        if (this.inGame) this.onGuide?.();
      }
      this.prevGpButtons.guide = guideNow;

      if (!this.inGame) {
        const now = performance.now();
        if (now - this.lastNavTime > 170) {
          if (axX < -0.5 || pressed(14)) { this.onNav?.('left'); this.lastNavTime = now; }
          else if (axX > 0.5 || pressed(15)) { this.onNav?.('right'); this.lastNavTime = now; }
          else if (axY < -0.5 || pressed(12)) { this.onNav?.('up'); this.lastNavTime = now; }
          else if (axY > 0.5 || pressed(13)) { this.onNav?.('down'); this.lastNavTime = now; }
        }
        if (pressed(0) && !this.prevGpButtons.a) this.onNav?.('ok');
        if (pressed(1) && !this.prevGpButtons.b) this.onNav?.('back');
        this.prevGpButtons.a = pressed(0);
        this.prevGpButtons.b = pressed(1);
        return;
      }

      let m = 0;
      if (pressed(0)) m |= (1 << BTN.B);
      if (pressed(1)) m |= (1 << BTN.A);
      if (pressed(2)) m |= (1 << BTN.Y);
      if (pressed(3)) m |= (1 << BTN.X);
      if (pressed(4)) m |= (1 << BTN.L);
      if (pressed(5)) m |= (1 << BTN.R);
      if (pressed(8)) m |= (1 << BTN.SELECT);
      if (pressed(9)) m |= (1 << BTN.START);
      if (pressed(12) || axY < -0.4) m |= (1 << BTN.UP);
      if (pressed(13) || axY > 0.4) m |= (1 << BTN.DOWN);
      if (pressed(14) || axX < -0.4) m |= (1 << BTN.LEFT);
      if (pressed(15) || axX > 0.4) m |= (1 << BTN.RIGHT);

      if (m !== this.gpMask) {
        this.gpMask = m;
        this.emitMask();
      }
    };
    requestAnimationFrame(poll);
  }
}
