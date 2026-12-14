import * as THREE from 'three';
import { play } from './audio.js';

export const RIFLE = {
  mag: 30,
  reserve: 90,
  interval: 0.105,    // ~570 tiros/min
  reload: 1.8,
  damage: 20,         // corpo: 5 tiros (~0,42 s)
  headDamage: 40,     // cabeça: 3 tiros (~0,21 s)
  range: 150,
  spreadBase: 0.010,  // sem mirar
  spreadAim: 0.0025,  // mirando
  spreadMove: 0.0025, // por m/s
  spreadAir: 0.035,
  bloomPerShot: 0.006,
  bloomMax: 0.03,
  kickPitch: 0.008,   // recuo vira um desvio que volta sozinho (camera.js)
  kickYaw: 0.004,
};

const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _aimPoint = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _ray = new THREE.Raycaster();

export class Weapon {
  constructor(scene, tex) {
    this.scene = scene;
    this.ammo = RIFLE.mag;
    this.reserve = RIFLE.reserve;
    this.cd = 0;
    this.reloading = 0;
    this.bloom = 0;
    this.onHit = () => {};
    this.onShot = null;

    // clarão
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.muzzle, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.flash.scale.setScalar(0.45);
    this.flash.visible = false;
    scene.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffaa55, 0, 6, 2);
    scene.add(this.flashLight);
    this.flashT = 0;

    // rastros (pool fixo: nada é criado por tiro)
    this.tracers = [];
    for (let i = 0; i < 14; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0 }));
      line.frustumCulled = false; line.visible = false;
      scene.add(line);
      this.tracers.push({ line, life: 0 });
    }
    this.tracerIdx = 0;

    // marcas de tiro (pool)
    this.decals = [];
    this.decalMax = 60;
    this.decalGeo = new THREE.PlaneGeometry(0.16, 0.16);
    const holeTex = new THREE.TextureLoader().load('./assets/fx/bullet-hole.png');
    holeTex.colorSpace = THREE.SRGBColorSpace;
    this.decalMat = new THREE.MeshStandardMaterial({ map: holeTex, color: 0xffffff, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  }

  get spreadInfo() { return this.bloom; }

  refill() { this.ammo = RIFLE.mag; this.reserve = RIFLE.reserve; this.reloading = 0; this.bloom = 0; }

  showFlash(pos) {
    this.flash.position.copy(pos); this.flash.visible = true;
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashLight.position.copy(pos); this.flashLight.intensity = 4;
    this.flashT = 0.045; this.flashFollow = false;
  }

  startReload() {
    if (this.reloading > 0 || this.ammo === RIFLE.mag || this.reserve === 0) return;
    this.reloading = RIFLE.reload;
    play('reload', { vol: 0.8 });
  }

  // ctx: { input, rig, player, character, solids, targets, camera }
  update(dt, ctx) {
    const { input, rig, player, character } = ctx;
    this.cd = Math.max(0, this.cd - dt);
    this.bloom = Math.max(0, this.bloom - dt * 0.08);

    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const need = RIFLE.mag - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take; this.reserve -= take;
        this.reloading = 0;
      }
    }
    if (input.hit('KeyR')) this.startReload();

    if (input.fire && this.cd <= 0 && this.reloading <= 0) {
      if (this.ammo > 0) { this.shoot(ctx); this.cd = RIFLE.interval; }
      else { play('empty'); this.cd = 0.25; this.startReload(); }
    }

    // efeitos
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashFollow) {
        character.muzzle.getWorldPosition(this.flash.position);
        this.flashLight.position.copy(this.flash.position);
      }
      if (this.flashT <= 0) { this.flash.visible = false; this.flashLight.intensity = 0; }
    }
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / 0.06) * 0.8;
      if (t.life <= 0) t.line.visible = false;
    }
  }

  shoot({ rig, player, character, solids, targets, camera }) {
    this.ammo--;

    // 1) raio da câmera pelo centro da tela, com dispersão
    let spread = RIFLE.spreadBase + (RIFLE.spreadAim - RIFLE.spreadBase) * rig.aimT + player.hSpeed() * RIFLE.spreadMove + this.bloom;
    if (!player.grounded) spread += RIFLE.spreadAir;
    rig.forward(_dir);
    const r = Math.sqrt(Math.random()) * spread, a = Math.random() * Math.PI * 2;
    const right = new THREE.Vector3(Math.cos(rig.yaw), 0, -Math.sin(rig.yaw));
    const up = new THREE.Vector3().crossVectors(right, _dir);
    _dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

    if (this.assist) this.assist.bend(camera.position, _dir);   // ímã do auxílio de mira
    const all = solids.concat(targets.hitMeshes);
    // começa na altura do personagem para não acertar coisas atrás dele
    const near = Math.max(0, _tmp.copy(rig.pivot).sub(camera.position).dot(_dir));
    _ray.set(camera.position, _dir);
    _ray.near = near;
    _ray.far = RIFLE.range;
    const first = _ray.intersectObjects(all, false)[0];
    _aimPoint.copy(first ? first.point : _tmp.copy(camera.position).addScaledVector(_dir, RIFLE.range));

    // 2) raio da altura da arma (no ombro) até o ponto mirado (cobertura na frente dele bloqueia)
    this.originPoint(rig, _origin);
    const toAim = _tmp.copy(_aimPoint).sub(_origin);
    const dist = toAim.length();
    _ray.set(_origin, toAim.normalize());
    _ray.near = 0;
    _ray.far = dist + 0.05;
    const hit = _ray.intersectObjects(all, false)[0];

    character.muzzle.getWorldPosition(_muzzle);
    const end = hit ? hit.point : _aimPoint;
    this.addTracer(_muzzle, end);
    this.onShot?.(end);

    if (hit) {
      const t = hit.object.userData.target;
      if (t) {
        const head = hit.object.userData.part === 'head';
        const res = targets.damage(t, head ? RIFLE.headDamage : RIFLE.damage, head);
        if (!res.ignored) this.onHit({ target: t, head, killed: res.killed });
        this.fx?.blood(hit.point, _ray.ray.direction);
      } else if (hit.face) {
        this.addDecal(hit.point, hit.face.normal, hit.object);
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        this.fx?.impact(hit.point, n, hit.object.material?.userData?.dust);
      }
    }

    // efeitos e recuo
    this.flash.visible = true;
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashLight.intensity = 6;
    this.flashT = 0.045;
    this.flashFollow = true;
    character.muzzle.getWorldPosition(this.flash.position);
    character.recoil = 1;
    this.bloom = Math.min(RIFLE.bloomMax, this.bloom + RIFLE.bloomPerShot);
    play('shot', { vol: 0.9 });
    this.fx?.addShake(0.12);
    rig.kick(RIFLE.kickPitch * (1 - rig.aimT * 0.4), (Math.random() - 0.5) * RIFLE.kickYaw * 2);
  }

  addTracer(a, b) {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % this.tracers.length;
    const pos = t.line.geometry.attributes.position;
    pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z); pos.needsUpdate = true;
    t.line.visible = true; t.life = 0.06;
  }

  originPoint(rig, out) {
    out.copy(rig.pivot);
    out.y += 0.05;
    out.x += Math.cos(rig.yaw) * rig.sideNow * 0.35;
    out.z += -Math.sin(rig.yaw) * rig.sideNow * 0.35;
    return out;
  }

  // a mira está bloqueada por algo bem na frente do personagem? (cruz fica vermelha)
  blocked({ rig, solids, camera }) {
    rig.forward(_dir);
    const near = Math.max(0, _tmp.copy(rig.pivot).sub(camera.position).dot(_dir));
    _ray.set(camera.position, _dir); _ray.near = near; _ray.far = RIFLE.range;
    const first = _ray.intersectObjects(solids, false)[0];
    if (!first) return false;
    this.originPoint(rig, _origin);
    const toAim = _tmp.copy(first.point).sub(_origin);
    const dist = toAim.length();
    _ray.set(_origin, toAim.normalize()); _ray.near = 0; _ray.far = dist;
    const h = _ray.intersectObjects(solids, false)[0];
    return !!h && dist - h.distance > 1.0;
  }

  addDecal(point, normal, obj) {
    const n = normal.clone().transformDirection(obj.matrixWorld);
    let d;
    if (this.decals.length >= this.decalMax) d = this.decals.shift();
    else { d = new THREE.Mesh(this.decalGeo, this.decalMat); this.scene.add(d); }
    d.position.copy(point).addScaledVector(n, 0.005);
    d.lookAt(_tmp.copy(d.position).add(n));
    d.rotateZ(Math.random() * Math.PI);
    this.decals.push(d);
  }
}
