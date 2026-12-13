import * as THREE from 'three';

// Partículas baratas: um único THREE.Points por tipo (1 draw call cada).
function dotTexture(soft) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(soft ? 0.35 : 0.5, soft ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.9)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Pool {
  constructor(scene, max, { additive, size, soft }) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.base = new Float32Array(max * 3);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.next = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mat = new THREE.PointsMaterial({
      size, map: dotTexture(soft), vertexColors: true, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true, fog: true,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -999;
    scene.add(this.points);
  }

  spawn(p, v, color, life, grav = 9.8, drag = 0) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.base.set([color.r, color.g, color.b], i * 3);
    this.life[i] = this.maxLife[i] = life;
    this.grav[i] = grav; this.drag[i] = drag;
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) { this.pos[k + 1] = -999; continue; }
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 2] *= d;
      this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const f = this.life[i] / this.maxLife[i];
      const c = i * 4;
      this.col[c] = this.base[k]; this.col[c + 1] = this.base[k + 1]; this.col[c + 2] = this.base[k + 2];
      this.col[c + 3] = f * f;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const SPARK = new THREE.Color(1.0, 0.75, 0.35);
const BLOOD = new THREE.Color(0.9, 0.12, 0.08);

export class FX {
  constructor(scene) {
    this.sparks = new Pool(scene, 160, { additive: true, size: 0.07, soft: false });
    this.dust = new Pool(scene, 220, { additive: false, size: 0.35, soft: true });
    this.shake = 0;
  }

  // impacto em superfície: faíscas + poeira na cor do material
  impact(point, normal, surfaceColor) {
    for (let i = 0; i < 7; i++) {
      _v.copy(normal).multiplyScalar(2 + Math.random() * 3)
        .add(_p.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(4));
      this.sparks.spawn(point, _v, SPARK, 0.18 + Math.random() * 0.2, 12, 1);
    }
    const c = surfaceColor || new THREE.Color(0.6, 0.58, 0.55);
    for (let i = 0; i < 4; i++) {
      _v.copy(normal).multiplyScalar(0.6 + Math.random() * 0.8)
        .add(_p.set(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(0.8));
      this.dust.spawn(point, _v, c, 0.5 + Math.random() * 0.4, -0.3, 3);
    }
  }

  // acerto em jogador
  blood(point, dir) {
    for (let i = 0; i < 8; i++) {
      _v.copy(dir).multiplyScalar(1 + Math.random() * 2)
        .add(_p.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).multiplyScalar(2.5));
      this.dust.spawn(point, _v, BLOOD, 0.35 + Math.random() * 0.2, 6, 2);
    }
  }

  // poeira do pé (slide/pouso)
  kick(pos, vel, amount = 3, color) {
    const c = color || new THREE.Color(0.72, 0.66, 0.58);
    for (let i = 0; i < amount; i++) {
      _v.set(-vel.x * 0.15 + (Math.random() - 0.5) * 1.2, 0.4 + Math.random() * 0.8, -vel.z * 0.15 + (Math.random() - 0.5) * 1.2);
      _p.set(pos.x + (Math.random() - 0.5) * 0.4, pos.y + 0.05, pos.z + (Math.random() - 0.5) * 0.4);
      this.dust.spawn(_p, _v, c, 0.6 + Math.random() * 0.5, -0.2, 2.5);
    }
  }

  addShake(a) { this.shake = Math.min(1, this.shake + a); }

  update(dt) {
    this.sparks.update(dt);
    this.dust.update(dt);
    this.shake = Math.max(0, this.shake - dt * 3.5);
  }
}
