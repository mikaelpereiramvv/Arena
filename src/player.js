import * as THREE from 'three';

// Ajustes de movimento (mexa aqui para mudar a "sensação" do jogo)
export const TUNING = {
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.10,
  walkSpeed: 5.5,
  runSpeed: 8.5,
  crouchSpeed: 3.0,
  groundAccel: 14,      // quanto mais alto, mais "travado" no chão
  airAccel: 18,
  gravity: 21,
  jumpSpeed: 7.2,       // ~1,23 m de altura
  slideMinSpeed: 6.5,   // velocidade mínima para começar a escorregar
  slideBoost: 2.5,      // impulso ao começar (só se o último slide foi há mais de slideBoostGap s)
  slideBoostGap: 1.2,
  slideMaxSpeed: 13,
  slideFriction: 5.5,   // desaceleração durante o slide (m/s²)
  slideEndSpeed: 4.2,
  slideMaxTime: 1.1,
  slideCooldown: 0.8,
  stepUp: 0.3,          // sobe degraus de até 30 cm andando
  coyote: 0.1,          // ainda pode pular 0,1 s depois de sair da beirada
  jumpBuffer: 0.12,     // apertar pular um pouco antes de tocar o chão vale
};

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();

export class Player {
  constructor() {
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.height = TUNING.standHeight;   // visual (câmera), suave
    this.colH = TUNING.standHeight;     // colisão: abaixa na hora
    this.grounded = false;
    this.coyoteT = 0; this.jumpBufT = 0; this.lastSlide = -99; this.time = 0;
    this.crouching = false;
    this.sliding = false;
    this.running = false;
    this.slideTime = 0;
    this.slideCd = 0;
    this.slideDir = new THREE.Vector3();
    this.hp = 100;
    this.dead = false;
    this.moveInput = new THREE.Vector2();
    this.landImpact = 0;
  }

  spawn(x, z, yaw, y = 0.05) {
    this.pos.set(x, y + 0.05, z);
    this.vel.set(0, 0, 0);
    this.sliding = this.crouching = false;
    this.height = this.colH = TUNING.standHeight;
    this.spawnYaw = yaw;
  }

  get state() {
    if (this.sliding) return 'ESCORREGANDO';
    if (!this.grounded) return 'NO AR';
    if (this.crouching) return 'AGACHADO';
    if (this.running) return 'CORRENDO';
    return '';
  }

  hSpeed() { return Math.hypot(this.vel.x, this.vel.z); }

  // blockSprint: true quando atirando/mirando
  update(dt, input, colliders, yaw, blockSprint) {
    const T = TUNING;
    this.slideCd = Math.max(0, this.slideCd - dt);
    this.time += dt;
    this.coyoteT = this.grounded ? T.coyote : Math.max(0, this.coyoteT - dt);
    if (input.hit('Space')) this.jumpBufT = T.jumpBuffer; else this.jumpBufT = Math.max(0, this.jumpBufT - dt);

    // Direção desejada relativa à câmera
    const ax = input.axis();           // analógico (joystick) ou teclado
    const mx = ax.x, mz = ax.z;
    this.moveInput.set(mx, mz);
    _fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    _wish.set(0, 0, 0).addScaledVector(_fwd, mz).addScaledVector(_right, mx);
    if (_wish.lengthSq() > 1) _wish.normalize();

    const crouchKey = input.down('KeyC') || input.down('ControlLeft');
    const crouchHit = input.hit('KeyC') || input.hit('ControlLeft');
    const run = input.wantsRun() && mz > 0.3 && !blockSprint;
    this.running = run && (!this.grounded || !this.crouching);
    // no celular: empurrar o joystick para correr também levanta do agachamento
    if (run && this.crouching && !crouchKey && this.grounded && this.canStand(colliders)) this.crouching = false;

    // Início do slide
    const speed = this.hSpeed();
    if (crouchHit && this.grounded && !this.sliding && this.slideCd <= 0 && speed >= T.slideMinSpeed) {
      this.sliding = true;
      this.slideTime = 0;
      this.slideDir.set(this.vel.x, 0, this.vel.z).normalize();
      const boost = this.time - this.lastSlide > T.slideBoostGap ? T.slideBoost : 0;
      this.lastSlide = this.time;
      const s = Math.min(speed + boost, T.slideMaxSpeed);
      this.vel.x = this.slideDir.x * s;
      this.vel.z = this.slideDir.z * s;
    }

    // Pulo
    let jumped = false;
    if (this.jumpBufT > 0 && (this.grounded || this.coyoteT > 0) && this.vel.y <= 0.5 && this.canStand(colliders)) {
      this.vel.y = T.jumpSpeed;
      this.grounded = false;
      this.coyoteT = 0; this.jumpBufT = 0;
      jumped = true;
      if (this.sliding) this.endSlide(); // slide-jump: mantém o embalo
    }

    if (this.sliding) {
      this.slideTime += dt;
      const s = Math.max(0, this.hSpeed() - T.slideFriction * dt);
      // um pouco de controle lateral
      this.slideDir.addScaledVector(_right, mx * 1.2 * dt).normalize();
      this.vel.x = this.slideDir.x * s;
      this.vel.z = this.slideDir.z * s;
      if (s < T.slideEndSpeed || this.slideTime > T.slideMaxTime) this.endSlide(); // soltar o botão não corta o slide
    } else if (this.grounded && !jumped) {
      // agachar
      if (crouchKey) this.crouching = true;
      else if (this.crouching && this.canStand(colliders)) this.crouching = false;

      const target = this.crouching ? T.crouchSpeed : this.running ? T.runSpeed : T.walkSpeed;
      const k = 1 - Math.exp(-T.groundAccel * dt);
      this.vel.x += (_wish.x * target - this.vel.x) * k;
      this.vel.z += (_wish.z * target - this.vel.z) * k;
    } else {
      // no ar: controle limitado, não deixa ganhar velocidade além do que já tinha
      const before = Math.max(this.hSpeed(), T.walkSpeed);
      this.vel.x += _wish.x * T.airAccel * dt;
      this.vel.z += _wish.z * T.airAccel * dt;
      const after = this.hSpeed();
      if (after > before) { this.vel.x *= before / after; this.vel.z *= before / after; }
    }

    // altura do corpo
    const low = this.sliding || this.crouching;
    if (!low && !this.canStand(colliders)) this.crouching = true;
    const targetH = (this.sliding || this.crouching) ? T.crouchHeight : T.standHeight;
    this.colH = targetH;   // colisão muda na hora (passa sob a viga mesmo começando o slide perto)
    this.height += (targetH - this.height) * (1 - Math.exp(-14 * dt));

    // gravidade + colisão
    this.vel.y -= T.gravity * dt;
    const wasGrounded = this.grounded;
    const vyBefore = this.vel.y;
    this.grounded = false;
    this.moveAxis('x', dt, colliders);
    this.moveAxis('z', dt, colliders);
    this.moveAxis('y', dt, colliders);
    if (this.grounded && !wasGrounded && vyBefore < -4) this.landImpact = Math.min(1, -vyBefore / 14);

    if (this.pos.y < -20) this.spawn(0, 18, 0, 0.5);
  }

  endSlide() {
    this.sliding = false;
    this.slideCd = TUNING.slideCooldown;
    this.crouching = true; // levanta sozinho se o botão estiver solto e houver espaço
  }

  overlaps(c, h = this.colH) {
    const r = TUNING.radius, p = this.pos;
    return p.x + r > c.min.x && p.x - r < c.max.x &&
           p.z + r > c.min.z && p.z - r < c.max.z &&
           p.y + h > c.min.y && p.y < c.max.y;
  }

  canStand(colliders) {
    for (const c of colliders) if (this.overlaps(c, TUNING.standHeight)) return false;
    return true;
  }

  moveAxis(axis, dt, colliders) {
    const d = this.vel[axis] * dt;
    if (d === 0) return;
    this.pos[axis] += d;
    const r = TUNING.radius, eps = 1e-4;
    for (const c of colliders) {
      if (!this.overlaps(c)) continue;
      if (axis === 'y') {
        if (d < 0) { this.pos.y = c.max.y + eps; this.grounded = true; }
        else this.pos.y = c.min.y - this.colH - eps;
      } else {
        // degrau baixo: sobe em vez de parar
        const rise = c.max.y - this.pos.y;
        if (rise > 0 && rise <= TUNING.stepUp && this.coyoteT > 0) {
          const oldY = this.pos.y;
          this.pos.y = c.max.y + eps;
          if (colliders.every((o) => !this.overlaps(o))) continue;
          this.pos.y = oldY;
        }
        this.pos[axis] = d > 0 ? c.min[axis] - r - eps : c.max[axis] + r + eps;
      }
      this.vel[axis] = 0;
    }
  }
}
