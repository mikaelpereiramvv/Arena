// Entrada unificada: toque (celular) e teclado+mouse (computador).
// O resto do jogo só usa: axis(), wantsRun(), down(), hit(), fire, aim, mouseDX/DY.
export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const STICK_R = 60;          // raio do joystick em px
const TOUCH_LOOK = 2.4;      // multiplicador de sensibilidade do arrasto

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.touch = IS_TOUCH;
    this.keys = new Set();
    this.vkeys = new Set();      // "teclas" seguradas por botões de toque
    this.pressed = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.fire = false;
    this.aim = false;
    this.locked = false;         // true = jogando (pointer lock no PC, tela de jogo no celular)
    this.sensitivity = 0.0022;
    this.stick = { x: 0, y: 0, id: null };
    this.onLockChange = () => {};

    this.initKeyboardMouse();
    if (this.touch) this.initTouch();
  }

  // ---------- teclado + mouse ----------
  initKeyboardMouse() {
    addEventListener('keydown', (e) => {
      if (!this.locked) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'KeyC'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.releaseAll());

    addEventListener('mousemove', (e) => {
      if (!this.locked || this.touch) return;
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    });
    addEventListener('mousedown', (e) => {
      if (!this.locked || this.touch) return;
      if (e.button === 0) this.fire = true;
      if (e.button === 2) this.aim = true;
    });
    addEventListener('mouseup', (e) => {
      if (this.touch) return;
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.aim = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      if (this.touch) return;
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.releaseAll();
      this.onLockChange(this.locked);
    });
  }

  // ---------- toque ----------
  initTouch() {
    document.body.classList.add('touch');
    const ui = document.createElement('div');
    ui.id = 'touch';
    ui.className = 'hidden';
    ui.innerHTML = `
      <div id="t-stick"><div id="t-knob"></div></div>
      <button class="tb" id="t-pause" aria-label="Pausar"><svg viewBox="0 0 24 24" class="i"><path d="M9 5v14M15 5v14"/></svg></button>
      <button class="tb" id="t-swap" aria-label="Trocar ombro"><svg viewBox="0 0 24 24" class="i"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg></button>
      <button class="tb" id="t-reload" aria-label="Recarregar"><svg viewBox="0 0 24 24" class="i"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg></button>
      <button class="tb" id="t-aim" aria-label="Mirar"><svg viewBox="0 0 24 24" class="i"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg></button>
      <button class="tb" id="t-slide" aria-label="Escorregar"><svg viewBox="0 0 24 24" class="i"><circle cx="17" cy="6" r="2"/><path d="M15 9l-4 4-5 1M11 13l3 4h6M3 20h18"/></svg></button>
      <button class="tb" id="t-jump" aria-label="Pular"><svg viewBox="0 0 24 24" class="i"><path d="M6 14l6-6 6 6M6 19l6-6 6 6"/></svg></button>
      <button class="tb big" id="t-fire" aria-label="Atirar"><svg viewBox="0 0 24 24" class="i"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg><svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46"/></svg></button>
      <button class="tb" id="t-fire2" aria-label="Atirar"><svg viewBox="0 0 24 24" class="i"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg></button>`;
    document.body.appendChild(ui);
    this.touchUI = ui;
    const stickEl = ui.querySelector('#t-stick');
    const knob = ui.querySelector('#t-knob');

    const looks = new Map();     // pointerId -> último x,y (arrastos de câmera)
    let stickOrigin = null;

    const btn = (id, onDown, onUp, alsoLook = false) => {
      const el = ui.querySelector(id);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        el.classList.add('on');
        onDown();
        if (alsoLook) looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
      });
      const up = (e) => {
        el.classList.remove('on');
        onUp && onUp();
        looks.delete(e.pointerId);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      if (alsoLook) el.addEventListener('pointermove', (e) => this.lookMove(looks, e));
      return el;
    };

    // atirar também gira a câmera enquanto o dedo arrasta
    btn('#t-fire', () => { this.fire = true; }, () => { this.fire = false; }, true);
    btn('#t-fire2', () => { this.fire = true; }, () => { this.fire = false; }, true);
    btn('#t-jump', () => this.tap('Space'));
    btn('#t-slide', () => this.hold('KeyC'), () => this.vkeys.delete('KeyC'));
    btn('#t-reload', () => this.tap('KeyR'));
    btn('#t-swap', () => this.tap('KeyQ'));
    const aimEl = btn('#t-aim', () => { this.aim = !this.aim; aimEl.classList.toggle('lit', this.aim); });
    btn('#t-pause', () => this.stop());

    // área livre: metade esquerda = joystick, metade direita = câmera
    ui.addEventListener('pointerdown', (e) => {
      if (e.target !== ui) return;
      e.preventDefault();
      ui.setPointerCapture(e.pointerId);
      if (e.clientX < innerWidth * 0.42 && this.stick.id === null) {
        this.stick.id = e.pointerId;
        stickOrigin = { x: e.clientX, y: e.clientY };
        stickEl.style.left = e.clientX + 'px';
        stickEl.style.top = e.clientY + 'px';
        stickEl.classList.add('on');
      } else {
        looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
    });
    ui.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stick.id) {
        let dx = e.clientX - stickOrigin.x, dy = e.clientY - stickOrigin.y;
        const len = Math.hypot(dx, dy);
        if (len > STICK_R) { dx *= STICK_R / len; dy *= STICK_R / len; }
        this.stick.x = dx / STICK_R;
        this.stick.y = -dy / STICK_R;
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
      } else this.lookMove(looks, e);
    });
    const end = (e) => {
      if (e.pointerId === this.stick.id) {
        this.stick.id = null; this.stick.x = this.stick.y = 0;
        knob.style.transform = '';
        stickEl.classList.remove('on');
      }
      looks.delete(e.pointerId);
    };
    ui.addEventListener('pointerup', end);
    ui.addEventListener('pointercancel', end);

    document.addEventListener('visibilitychange', () => { if (document.hidden && this.locked) this.stop(); });
    this.resetTouch = () => {
      looks.clear();
      this.stick.id = null; this.stick.x = this.stick.y = 0;
      knob.style.transform = ''; stickEl.classList.remove('on');
      aimEl.classList.remove('lit');
      ui.querySelectorAll('.on').forEach((b) => b.classList.remove('on'));
    };
  }

  lookMove(looks, e) {
    const last = looks.get(e.pointerId);
    if (!last) return;
    this.mouseDX += (e.clientX - last.x) * TOUCH_LOOK;
    this.mouseDY += (e.clientY - last.y) * TOUCH_LOOK;
    last.x = e.clientX; last.y = e.clientY;
  }

  tap(code) { this.pressed.add(code); }
  hold(code) { if (!this.vkeys.has(code)) this.pressed.add(code); this.vkeys.add(code); }

  // ---------- começar / pausar ----------
  start() {
    if (!this.touch) {
      const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => this.canvas.requestPointerLock());
      return;
    }
    const de = document.documentElement;
    if (!document.fullscreenElement && de.requestFullscreen) {
      de.requestFullscreen({ navigationUI: 'hide' })
        .then(() => screen.orientation?.lock?.('landscape'))
        .catch(() => {});
    }
    this.locked = true;
    this.touchUI.classList.remove('hidden');
    this.onLockChange(true);
  }

  stop() {
    if (!this.touch) { document.exitPointerLock?.(); return; }
    this.locked = false;
    this.releaseAll();
    this.touchUI.classList.add('hidden');
    this.onLockChange(false);
  }

  releaseAll() {
    this.keys.clear(); this.vkeys.clear();
    this.fire = false; this.aim = false;
    this.resetTouch?.();
  }

  // ---------- leitura ----------
  axis() {
    const kx = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const kz = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    let x = kx + this.stick.x, z = kz + this.stick.y;
    const len = Math.hypot(x, z);
    if (len < 0.15) return { x: 0, z: 0 };          // zona morta
    if (len > 1) { x /= len; z /= len; }
    return { x, z };
  }

  // corre com Shift, ou empurrando o joystick até o fim para frente
  // trava de corrida no celular: empurrou até 80% para frente, continua correndo
  // até soltar o joystick ou puxar para trás
  wantsRun() {
    if (this.keys.has('ShiftLeft')) return true;
    const m = Math.hypot(this.stick.x, this.stick.y);
    if (this.stick.id === null || this.stick.y < 0.2) this.runLock = false;
    else if (m > 0.8 && this.stick.y > 0.55) this.runLock = true;
    return !!this.runLock;
  }

  down(code) { return this.keys.has(code) || this.vkeys.has(code); }
  hit(code) { return this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
