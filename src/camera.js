import * as THREE from 'three';

// Câmera de terceira pessoa sobre o ombro, com colisão nas paredes.
const NORMAL = { side: 0.85, up: 0.3, back: 3.1, fov: 76 };
const AIM = { side: 0.62, up: 0.2, back: 1.45, fov: 52 };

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
  }

  look(dx, dy, sens) {
    const s = sens * (1 - this.aimT * 0.45);
    this.yaw -= dx * s;
    this.pitch -= dy * s;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch));
  }

  kick(pitch, yaw) { this.pitch = Math.min(1.25, this.pitch + pitch); this.yaw += yaw; }

  forward(out) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  update(dt, player, aiming, solids) {
    const k = (r) => 1 - Math.exp(-r * dt);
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
    this.camera.position.copy(_desired);

    // inclinação ao escorregar
    const rollT = player.sliding ? -0.06 * this.shoulder : 0;
    this.roll += (rollT - this.roll) * k(8);
    _euler.set(this.pitch, this.yaw, this.roll);
    this.camera.quaternion.setFromEuler(_euler);

    // FOV: abre ao correr/escorregar, fecha ao mirar
    let fov = lerp(NORMAL.fov, AIM.fov);
    if (player.sliding) fov += 8; else if (player.running) fov += 5;
    this.camera.fov += (fov - this.camera.fov) * k(10);
    this.camera.updateProjectionMatrix();

    return this.dist;
  }
}
