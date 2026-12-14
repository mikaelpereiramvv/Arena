import * as THREE from 'three';

// Câmera de terceira pessoa sobre o ombro, com colisão nas paredes.
const NORMAL = { side: 1.0, up: 0.5, back: 2.8, fov: 88 };   // fov horizontal
const AIM = { side: 0.75, up: 0.3, back: 1.5, fov: 62 };

const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _pivot = new THREE.Vector3();
const _shoulder = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.pitch = -0.08;
    this.shoulder = 1;       // 1 = direito, -1 = esquerdo
    this.sideNow = NORMAL.side;
    this.aimT = 0;           // 0 normal → 1 mirando
    this.dist = NORMAL.back;
    this.roll = 0;
    this.dip = 0;
    this.pivot = new THREE.Vector3();
    this.hfov = NORMAL.fov;
    this.recoil = 0;
    this.colliders = null;
  }

  look(dx, dy, sens) {
    const s = sens * (1 - this.aimT * 0.45) * (this.sensMul ?? 1);   // sensMul: atrito do auxílio de mira
    this.yaw -= dx * s;
    this.pitch -= dy * s;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch));
  }

  // recuo: desvio separado que volta sozinho (máx. ~7°)
  kick(pitch, yaw) { this.recoil = Math.min(0.12, (this.recoil || 0) + pitch); this.lastKick = performance.now(); this.yaw += yaw; }

  get aimPitch() { return Math.max(-1.3, Math.min(1.3, this.pitch + (this.recoil || 0))); }

  forward(out) {
    const p = this.aimPitch;
    return out.set(-Math.sin(this.yaw) * Math.cos(p), Math.sin(p), -Math.cos(this.yaw) * Math.cos(p));
  }

  update(dt, player, aiming, solids) {
    const k = (r) => 1 - Math.exp(-r * dt);
    if (this.recoil) {
      const firing = performance.now() - (this.lastKick || 0) < 130;
      this.recoil -= this.recoil * k(firing ? 1.2 : 9);
      if (this.recoil < 1e-4) this.recoil = 0;
    }
    this.aimT += ((aiming ? 1 : 0) - this.aimT) * k(14);
    const lerp = (a, b) => a + (b - a) * this.aimT;
    const side = lerp(NORMAL.side, AIM.side) * this.shoulder;
    this.sideNow += (side - this.sideNow) * k(10);
    const up = lerp(NORMAL.up, AIM.up);
    const back = lerp(NORMAL.back, AIM.back);

    // pivô = altura dos olhos do personagem (abaixa ao agachar/escorregar)
    this.dip += (player.landImpact * 0.25 - this.dip) * k(20);
    player.landImpact = Math.max(0, player.landImpact - dt * 5);
    _pivot.set(player.pos.x, player.pos.y + player.height * 0.92 - this.dip, player.pos.z);
    this.pivot.copy(_pivot);

    this.forward(_dir);
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // ombro: vai do centro até o lado, sem atravessar parede
    _shoulder.copy(_pivot).addScaledVector(_right, this.sideNow);
    _shoulder.y += up;
    const sideLen = Math.hypot(this.sideNow, up);
    _ray.set(_pivot, _shoulder.clone().sub(_pivot).normalize());
    _ray.far = sideLen + 0.2;
    let hit = _ray.intersectObjects(solids, false)[0];
    if (hit) _shoulder.copy(_pivot).addScaledVector(_ray.ray.direction, Math.max(0, hit.distance - 0.2));

    // distância para trás, encolhe na hora e volta suave
    _ray.set(_shoulder, _dir.clone().negate());
    _ray.far = back + 0.3;
    hit = _ray.intersectObjects(solids, false)[0];
    const allowed = hit ? Math.max(0.2, hit.distance - 0.25) : back;
    this.dist = allowed < this.dist ? allowed : this.dist + (allowed - this.dist) * k(6);

    _desired.copy(_shoulder).addScaledVector(_dir, -this.dist);
    // nunca deixa a câmera dentro de parede/caixa (margem de 22 cm)
    if (this.colliders) {
      const m = 0.22, c = _desired;
      for (const b of this.colliders) {
        if (c.x > b.min.x - m && c.x < b.max.x + m && c.y > b.min.y - m && c.y < b.max.y + m && c.z > b.min.z - m && c.z < b.max.z + m) {
          const pen = [
            [c.x - (b.min.x - m), 'x', b.min.x - m], [(b.max.x + m) - c.x, 'x', b.max.x + m],
            [c.y - (b.min.y - m), 'y', b.min.y - m], [(b.max.y + m) - c.y, 'y', b.max.y + m],
            [c.z - (b.min.z - m), 'z', b.min.z - m], [(b.max.z + m) - c.z, 'z', b.max.z + m],
          ].sort((a, b2) => a[0] - b2[0])[0];
          c[pen[1]] = pen[2];
        }
      }
    }
    this.camera.position.copy(_desired);

    // inclinação ao escorregar
    const rollT = player.sliding ? -0.06 * this.shoulder : 0;
    this.roll += (rollT - this.roll) * k(8);
    // tremor (tiro, pouso, dano)
    const sh = (this.shake || 0) ** 2;
    if (sh > 0) {
      const t = performance.now() * 0.05;
      this.camera.position.x += Math.sin(t * 1.7) * 0.05 * sh;
      this.camera.position.y += Math.sin(t * 2.3) * 0.05 * sh;
    }
    _euler.set(this.aimPitch + (sh ? Math.sin(performance.now() * 0.09) * 0.012 * sh : 0), this.yaw, this.roll);
    this.camera.quaternion.setFromEuler(_euler);

    // FOV: abre ao correr/escorregar, fecha ao mirar
    let fov = lerp(NORMAL.fov, AIM.fov);
    if (player.sliding) fov += 8; else if (player.running) fov += 5;
    // FOV horizontal → vertical (não fica gigante em tela larga de celular)
    this.hfov += (fov - this.hfov) * k(10);
    const a = Math.min(this.camera.aspect, 2.4);
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.hfov) / 2) / a));
    this.camera.updateProjectionMatrix();

    return this.dist;
  }
}
