import * as THREE from 'three';

// Auxílio de mira no estilo dos jogos de tiro de celular (Free Fire, CoD Mobile):
//  1) "atrito": a câmera fica mais lenta com a mira em cima do inimigo
//  2) "puxada": ao atirar/mirar, a mira é puxada aos poucos para o peito do inimigo
//  3) "ímã": tiros que passariam raspando são entortados um pouquinho para acertar
// Força ajustável: 'off' | 'normal' | 'strong'.
const KEY = 'arena_aim_assist';
const PRESETS = {
  off: null,
  normal: { cone: 7, friction: 0.45, frictionCone: 3.5, pullFire: 5, pullAim: 2.5, pullMove: 1.2, magnet: 1.2, range: 45 },
  strong: { cone: 10, friction: 0.6, frictionCone: 5, pullFire: 9, pullAim: 4.5, pullMove: 2.2, magnet: 2.2, range: 50 },
};

export function savedAssist(isTouch) {
  try { const v = localStorage.getItem(KEY); if (v && v in PRESETS) return v; } catch {}
  return isTouch ? 'normal' : 'off';
}
export function saveAssist(v) { try { localStorage.setItem(KEY, v); } catch {} }

const _dir = new THREE.Vector3();
const _to = new THREE.Vector3();
const _p = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const DEG = Math.PI / 180;

export class AimAssist {
  constructor(level = 'normal') {
    this.setLevel(level);
    this.target = null;       // ponto (peito) do inimigo escolhido
    this.angle = 999;
    this.checkT = 0;
    this.visible = false;
  }

  setLevel(level) { this.level = level; this.p = PRESETS[level] || null; }

  // enemies: array de Vector3 (posição dos pés) de inimigos vivos
  update(dt, { rig, camera, enemies, solids, firing, aiming, moving }) {
    rig.sensMul = 1;
    this.target = null;
    if (!this.p || !enemies.length) return;
    const P = this.p;
    rig.forward(_dir);

    // escolhe o inimigo mais perto do centro da mira, dentro do cone
    let best = null, bestA = P.cone * DEG;
    for (const e of enemies) {
      _to.set(e.x, e.y + 1.05, e.z).sub(camera.position);
      const d = _to.length();
      if (d > P.range || d < 0.5) continue;
      const a = _dir.angleTo(_to);
      // cone um pouco maior para alvos próximos (o corpo ocupa mais da tela)
      const lim = Math.max(bestA, Math.min(P.cone * 2.2 * DEG, Math.atan2(0.6, d)));
      if (a < lim && (!best || a < best.a)) best = { e, a, d };
    }
    if (!best) return;

    // linha de visão (checa poucas vezes por segundo)
    this.checkT -= dt;
    if (this.checkT <= 0 || this.lastE !== best.e) {
      this.checkT = 0.1; this.lastE = best.e;
      _p.set(best.e.x, best.e.y + 1.05, best.e.z);
      _to.copy(_p).sub(camera.position);
      _ray.set(camera.position, _to.clone().normalize());
      _ray.near = 0.3; _ray.far = best.d - 0.4;
      this.visible = _ray.intersectObjects(solids, false).length === 0;
    }
    if (!this.visible) return;

    this.target = _p.set(best.e.x, best.e.y + 1.05, best.e.z).clone();
    this.angle = best.a;

    // 1) atrito
    if (best.a < P.frictionCone * DEG || best.a < Math.atan2(0.35, best.d)) rig.sensMul = 1 - P.friction;

    // 2) puxada
    const k = firing ? P.pullFire : aiming ? P.pullAim : moving ? P.pullMove : 0;
    if (k > 0) {
      _to.copy(this.target).sub(camera.position);
      const wantYaw = Math.atan2(-_to.x, -_to.z);
      const wantPitch = Math.atan2(_to.y, Math.hypot(_to.x, _to.z)) - (rig.recoil || 0);
      let dy = wantYaw - rig.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const f = 1 - Math.exp(-k * dt);
      rig.yaw += dy * f;
      rig.pitch += (wantPitch - rig.pitch) * f * 0.7;
    }
  }

  // 3) ímã: entorta a direção do tiro em direção ao alvo se passou raspando
  bend(origin, dir) {
    if (!this.p || !this.target) return dir;
    _to.copy(this.target).sub(origin).normalize();
    const a = dir.angleTo(_to);
    if (a < this.p.magnet * DEG) dir.lerp(_to, 0.85).normalize();
    return dir;
  }
}
