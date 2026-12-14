import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { Character as BoxCharacter, TEAM_COLORS } from './character-box.js';
import { loadRealModel, RealCharacter, hasRealModel } from './character-real.js';

export { TEAM_COLORS };

// Soldado animado (Quaternius "Toon Shooter", CC0) com AK na mão.
// Se o modelo não carregar, cai para o boneco de caixas antigo.
let TEMPLATE = null;
// fuzis do "Ultimate Gun Pack" (Quaternius, CC0): AK para o Laranja, M4 para o Azul
const GUN_FILES = { orange: 'AssaultRifle_3', blue: 'AssaultRifle2_1' };
const GUNS = {};

async function loadGun(name) {
  const base = './assets/models/guns/' + name;
  const [objText, mtlText] = await Promise.all([fetch(base + '.obj').then((r) => r.text()), fetch(base + '.mtl').then((r) => r.text())]);
  const kd = {};
  let cur = null;
  for (const line of mtlText.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'newmtl') cur = t[1];
    else if (t[0] === 'Kd' && cur) kd[cur] = [+t[1], +t[2], +t[3]];
  }
  const obj = new OBJLoader().parse(objText);
  const mats = {};
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const conv = (m) => {
      const n = m.name || 'Main';
      if (!mats[n]) {
        const c = kd[n] || [0.03, 0.03, 0.03];
        // Kd já está em linear; clareia um pouco (no Blender havia luz de estúdio)
        const col = new THREE.Color(c[0] * 2.2, c[1] * 2.2, c[2] * 2.2);
        const metal = /Metal|Main|Black/.test(n);
        mats[n] = new THREE.MeshStandardMaterial({ color: col, roughness: /Wood/.test(n) ? 0.7 : 0.42, metalness: metal ? 0.65 : 0.05 });
      }
      return mats[n];
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    o.castShadow = true;
    o.userData.part = 'gun';
  });
  const box = new THREE.Box3().setFromObject(obj);
  return { obj, box };
}
const HEIGHT = 1.75;          // altura final em metros
const KEEP_WEAPON = 'AK';
const WEAPONS = ['Revolver', 'Sniper', 'Revolver_Small', 'Pistol', 'SMG', 'GrenadeLauncher', 'ShortCannon',
  'Shotgun', 'Sniper_2', 'RocketLauncher', 'AK', 'Shovel', 'Knife_2', 'Knife_1'];

// Soldado realista (proporções humanas, animações de fuzil). "?toon" na URL força o antigo.
export async function loadCharacterModel() {
  const forceToon = typeof location !== 'undefined' && /[?&]toon\b/.test(location.search);
  if (!forceToon) {
    try {
      await loadRealModel();
      return true;
    } catch (e) {
      console.warn('Soldado realista não carregou, usando o cartoon.', e);
    }
  }
  return loadToonModel();
}

async function loadToonModel() {
  try {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync('./assets/models/soldier.glb');
    const scene = gltf.scene;
    for (const n of WEAPONS) if (n !== KEEP_WEAPON) { const o = scene.getObjectByName(n); if (o) o.parent.remove(o); }
    scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = false;
        o.frustumCulled = false; // skinned: bounding box não acompanha a animação
        const m = o.material;
        if (m && m.isMeshStandardMaterial) {
          m.roughness = Math.max(0.55, m.roughness ?? 0.8);
          m.metalness = /Grey|Black/.test(m.name) && o.name.startsWith('AK') ? 0.6 : 0.0;
          m.envMapIntensity = 0.8;
        }
      }
    });
    // ponta do cano, medida na pose de repouso
    scene.updateMatrixWorld(true);
    const ak = scene.getObjectByName(KEEP_WEAPON);
    const box = new THREE.Box3().setFromObject(ak);
    const tip = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y - (box.max.y - box.min.y) * 0.25, box.max.z);
    const fullBox = new THREE.Box3().setFromObject(scene.getObjectByName('Body_1'));
    TEMPLATE = { scene, clips: gltf.animations, tipLocal: ak.worldToLocal(tip.clone()), modelHeight: fullBox.max.y };

    // encaixa o fuzil novo exatamente onde estava a AK do modelo (mesmo comprimento e direção)
    try {
      const akQ = ak.getWorldQuaternion(new THREE.Quaternion());
      const akS = ak.getWorldScale(new THREE.Vector3());
      const invQ = akQ.clone().invert();
      const barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(invQ).normalize(); // modelo olha +Z
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(invQ).normalize();
      const side = new THREE.Vector3().crossVectors(up, barrel).normalize();
      up.crossVectors(barrel, side).normalize();
      // OBJ: cano em +X, cima em +Y, lado em +Z -> base (barrel, up, -side)
      const rot = new THREE.Matrix4().makeBasis(barrel, up, side.clone().negate());
      const gunQ = new THREE.Quaternion().setFromRotationMatrix(rot);
      const origLen = (box.max.z - box.min.z) / akS.z;   // comprimento da AK no espaço local dela
      const centerLocal = ak.worldToLocal(box.getCenter(new THREE.Vector3()));
      for (const team of ['orange', 'blue']) {
        const g = await loadGun(GUN_FILES[team]);
        const len = g.box.max.x - g.box.min.x;
        const sc = (origLen / len) * 1.05;
        const c = g.box.getCenter(new THREE.Vector3());
        const tipObj = new THREE.Vector3(g.box.max.x, c.y + (g.box.max.y - c.y) * 0.45, 0);
        const wrap = new THREE.Group();
        g.obj.position.copy(c).multiplyScalar(-1);
        wrap.add(g.obj);
        wrap.quaternion.copy(gunQ);
        wrap.scale.setScalar(sc);
        wrap.position.copy(centerLocal);
        wrap.updateMatrix();
        const tipLocal = tipObj.clone().sub(c).applyMatrix4(wrap.matrix);
        GUNS[team] = { wrap, tipLocal };
      }
    } catch (e) { console.warn('Fuzis não carregaram, usando a AK do modelo.', e); }
    return true;
  } catch (e) {
    console.warn('Modelo do soldado não carregou, usando boneco simples.', e);
    return false;
  }
}

const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _axis = new THREE.Vector3();

// gira um osso em torno de um eixo do MUNDO (pós-animação)
function rotateBoneWorld(bone, axisWorld, angle) {
  bone.parent.getWorldQuaternion(_qp);
  _q.setFromAxisAngle(axisWorld, angle);
  // local' = parent^-1 * q * parent * local
  const inv = _qp.clone().invert();
  bone.quaternion.premultiply(inv.multiply(_q).multiply(_qp));
}

class SoldierCharacter {
  constructor(team) {
    this.team = team;
    this.root = new THREE.Group();          // pés na origem, frente = -Z
    this.tilt = new THREE.Group();          // inclinação do slide/morte
    this.root.add(this.tilt);
    const model = cloneSkinned(TEMPLATE.scene);
    const s = HEIGHT / TEMPLATE.modelHeight;
    model.scale.setScalar(s);
    model.rotation.y = Math.PI;             // modelo olha para +Z
    this.model = model;
    this.yawOffset = 0;
    this.tilt.add(model);

    // material do uniforme na cor do time (cópia só deste boneco)
    this.teamMat = null;
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = [].concat(o.material).map((m) => {
        if (m.name === 'Character_Main' || m.name === 'Pants') {
          const c = m.clone();
          if (m.name === 'Character_Main') { c.color.setHex(TEAM_COLORS[team]); this.teamMat = c; }
          else c.color.setHex(team === 'orange' ? 0x4a3b2c : 0x2b3442);
          return c;
        }
        return m;
      });
      o.material = Array.isArray(o.material) ? mats : mats[0];
      o.userData.part = o.name.startsWith('Head') ? 'head' : o.name.startsWith('AK') ? 'gun' : 'body';
    });
    if (!this.teamMat) this.teamMat = new THREE.MeshStandardMaterial();

    this.ak = model.getObjectByName(KEEP_WEAPON);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.copy(TEMPLATE.tipLocal);
    const gun = GUNS[team];
    if (gun) {
      for (const ch of [...this.ak.children]) if (ch.isMesh) ch.visible = false;
      const w = gun.wrap.clone(true);
      w.traverse((o) => { if (o.isMesh) o.userData.part = 'gun'; });
      this.ak.add(w);
      this.muzzle.position.copy(gun.tipLocal);
    }
    this.ak.add(this.muzzle);
    this.spine = model.getObjectByName('Torso');
    this.spineBase = this.spine ? this.spine.quaternion.clone() : null; // osso pode não ter animação: resetar todo frame
    this.head = model.getObjectByName('Head');

    // animações
    this.mixer = new THREE.AnimationMixer(model);
    const get = (n) => {
      const clip = TEMPLATE.clips.find((c) => c.name.endsWith('|' + n) || c.name === n);
      return clip ? this.mixer.clipAction(clip) : null;
    };
    this.actions = {
      idle: get('Idle'), shootIdle: get('Idle_Shoot'), run: get('Run_Gun') || get('Run'),
      duck: get('Duck'), air: get('Jump_Idle'), land: get('Jump_Land'), death: get('Death'), hit: get('HitReact'),
    };
    for (const k of ['death', 'land', 'hit']) {
      const a = this.actions[k];
      if (a) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    }
    this.current = null;
    this.play('idle', 0);
    this.recoil = 0;
    this.dead = false;
    this.oneShot = 0;
  }

  play(name, fade = 0.18, timeScale = 1, at = null) {
    const a = this.actions[name];
    if (!a) return;
    a.timeScale = timeScale;
    if (this.current === a) { if (at !== null) a.time += (at - a.time) * 0.2; return; }
    a.reset().play();
    if (at !== null) a.time = at;
    if (this.current) a.crossFadeFrom(this.current, fade, false);
    this.current = a;
    this.currentName = name;
  }

  setVisible(v) { this.root.visible = v; }

  hitReact() {
    if (this.dead || !this.actions.hit) return;
    this.oneShot = 0.3;
    this.play('hit', 0.06);
  }

  // speed: m/s; pose: 'stand'|'crouch'|'slide'|'air'|'dead'
  // opts.move: {x, z} direção local do movimento (-1..1); opts.firing
  animate(dt, speed, pose, pitch = 0, opts = {}) {
    const k = (r) => 1 - Math.exp(-r * dt);
    const move = opts.move || { x: 0, z: speed > 0.3 ? 1 : 0 };

    if (pose === 'dead') {
      if (!this.dead) { this.dead = true; this.play('death', 0.1); }
    } else {
      this.dead = false;
      if (this.oneShot > 0) this.oneShot -= dt;
      // o clipe "Duck" abaixa até o chão e volta: usamos um quadro fixo do meio do movimento
      else if (pose === 'slide' || pose === 'crouch') this.play('duck', 0.15, 0, pose === 'slide' ? 0.3 : 0.24);
      else if (pose === 'air') this.play('air', 0.12);
      else if (speed > 0.6) {
        const back = move.z < -0.3 && Math.abs(move.z) >= Math.abs(move.x);
        this.play('run', 0.15, (back ? -1 : 1) * Math.max(0.55, Math.min(1.25, speed / 7.5)));
      } else this.play(opts.firing ? 'shootIdle' : 'idle', 0.15);
    }

    // corpo vira um pouco para o lado em que anda (pernas acompanham), tronco segue a mira
    let target = 0;
    if (speed > 0.6 && pose !== 'dead') {
      const side = Math.atan2(move.x, Math.abs(move.z) + 0.001);
      target = THREE.MathUtils.clamp(side * (move.z < -0.3 ? -1 : 1), -1.1, 1.1) * (opts.firing ? 0.5 : 0.9);
    }
    this.yawOffset += (target - this.yawOffset) * k(10);
    this.model.rotation.y = Math.PI - this.yawOffset;

    const tiltT = pose === 'slide' ? 0.45 : 0;
    this.tilt.rotation.x += (tiltT - this.tilt.rotation.x) * k(12);
    this.tilt.position.y += ((pose === 'slide' ? -0.25 : 0) - this.tilt.position.y) * k(12);

    if (this.spineBase) this.spine.quaternion.copy(this.spineBase);
    this.mixer.update(dt);

    // pós-animação: tronco desfaz a rotação das pernas e acompanha a mira vertical
    if (pose !== 'dead' && this.spine) {
      this.root.updateMatrixWorld(true);
      _axis.set(0, 1, 0);
      rotateBoneWorld(this.spine, _axis, this.yawOffset * 0.85);
      this.root.updateMatrixWorld(true);
      _axis.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(_qp));
      rotateBoneWorld(this.spine, _axis, pitch * 0.8 - 0.2);
    }
    this.recoil = Math.max(0, this.recoil - dt * 8);
    if (this.recoil > 0 && this.spine) {
      this.root.updateMatrixWorld(true);
      _axis.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(_qp));
      rotateBoneWorld(this.spine, _axis, this.recoil * 0.05);
    }
  }
}

export function Character(team) {
  if (hasRealModel()) return new RealCharacter(team);
  return TEMPLATE ? new SoldierCharacter(team) : new BoxCharacter(team);
}
