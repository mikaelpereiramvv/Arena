import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { TEAM_COLORS } from './character-box.js';
import { loadGun, GUN_FILES } from './character-guns.js';

// Soldado com proporções reais (SWAT do "PSX characters" de elbolilloduro, CC0, no
// esqueleto humano do Mesh2Motion, CC0) com animações de fuzil do Mesh2Motion (CC0).
// Pernas e tronco tocam clipes diferentes ao mesmo tempo (andar de lado, agachar, pular
// e deslizar sem perder a pose de tiro), e depois da animação o tronco é girado para o
// cano apontar exatamente para a mira (yaw do corpo + pitch da câmera).

const HEIGHT = 1.8;
let T = null; // modelo-base carregado

// ossos das pernas (o resto é "tronco")
const LOWER = /^(root|pelvis|thigh_|calf_|foot_|ball_)/;
const boneOf = (track) => track.name.slice(0, track.name.lastIndexOf('.'));
function subClip(clip, name, lower) {
  return new THREE.AnimationClip(name, clip.duration, clip.tracks.filter((t) => LOWER.test(boneOf(t)) === lower));
}

// pega/apoio de cada fuzil em fração da caixa (x ao longo do cano, y de baixo para cima) — medidos no OBJ
const GUN_FIT = {
  // len: comprimento real (m); butt: ponto que encosta no ombro; gap: folga até o ombro (AK sem coronha)
  AssaultRifle_3: { grip: [0.085, 0.56], fore: [0.6, 0.73], tip: [1.0, 0.8], butt: [0.0, 0.8], len: 0.7, gap: 0.12, drop: -0.02 },
  AssaultRifle2_1: { grip: [0.3, 0.47], fore: [0.64, 0.76], tip: [1.0, 0.77], butt: [0.0, 0.7], len: 0.86, gap: 0.0, drop: -0.03 },
};

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _m = new THREE.Matrix4();

// gira um osso em torno de um eixo do MUNDO (pós-animação)
function rotateBoneWorld(bone, axisWorld, angle) {
  bone.parent.getWorldQuaternion(_qp);
  _q.setFromAxisAngle(axisWorld, angle);
  _qi.copy(_qp).invert();
  bone.quaternion.premultiply(_qi.multiply(_q).multiply(_qp));
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _d = new THREE.Vector3(), _e = new THREE.Vector3(), _f = new THREE.Vector3(), _ax = new THREE.Vector3();
const _pole = new THREE.Vector3(), _p2 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _qg = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

function setWorldQuat(bone, q) {
  bone.parent.getWorldQuaternion(_qi).invert();
  bone.quaternion.copy(_qi.multiply(q));
}

// IK analítico de dois ossos (ombro-cotovelo-punho) com vetor de polo para o cotovelo
function solveIK([up, lo, hd], target, pole) {
  up.getWorldPosition(_a); lo.getWorldPosition(_b); hd.getWorldPosition(_c);
  const lab = _a.distanceTo(_b), lcb = _b.distanceTo(_c);
  const lat = THREE.MathUtils.clamp(_a.distanceTo(target), 0.01 * lab, (lab + lcb) * 0.999);
  const ac = _d.subVectors(_c, _a).normalize(), ab = _e.subVectors(_b, _a).normalize(), bc = _f.subVectors(_c, _b).normalize();
  const ac_ab0 = Math.acos(clamp1(ac.dot(ab))), ba_bc0 = Math.acos(clamp1(-ab.dot(bc)));
  const ac_ab1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
  const ba_bc1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));
  _ax.crossVectors(ac, ab);
  if (_ax.lengthSq() < 1e-8) _ax.crossVectors(ac, pole);
  _ax.normalize();
  rotateBoneWorld(up, _ax, ac_ab1 - ac_ab0);
  rotateBoneWorld(lo, _ax, ba_bc1 - ba_bc0);
  hd.getWorldPosition(_c);
  const ac2 = _d.subVectors(_c, _a).normalize(), at = _e.subVectors(target, _a).normalize();
  _ax.crossVectors(ac2, at);
  if (_ax.lengthSq() > 1e-10) {
    rotateBoneWorld(up, _ax.normalize(), Math.acos(clamp1(ac2.dot(at))));
    }
  // gira o braço em torno do eixo ombro->alvo para o cotovelo apontar para o polo
  lo.getWorldPosition(_b);
  const axis = at; // ombro->alvo (normalizado)
  const e = _f.subVectors(_b, _a); e.addScaledVector(axis, -e.dot(axis));
  const pp = _c.copy(pole).addScaledVector(axis, -pole.dot(axis));
  if (e.lengthSq() > 1e-8 && pp.lengthSq() > 1e-8) {
    e.normalize(); pp.normalize();
    const ang = Math.atan2(_ax.crossVectors(e, pp).dot(axis), e.dot(pp));
    rotateBoneWorld(up, axis, ang);
    }
}

function palm(model, side, out) {
  // centro da palma: entre o punho e a base do dedo médio
  const h = model.getObjectByName('hand_' + side), m = model.getObjectByName('middle_01_' + side);
  h.getWorldPosition(out);
  m.getWorldPosition(_v3);
  return out.lerp(_v3, 0.6);
}

// cápsulas invisíveis presas aos ossos: o tiro (Raycaster) testa só estas, nunca a malha com skin
const PROXIES = [
  // [osso, filho (fim do segmento), raio, parte]
  ['pelvis', 'spine_01', 0.16, 'body', true],
  ['spine_01', 'neck_01', 0.17, 'body'],
  ['neck_01', 'head', 0.07, 'body'],
  ['upperarm_l', 'lowerarm_l', 0.065, 'body'], ['upperarm_r', 'lowerarm_r', 0.065, 'body'],
  ['lowerarm_l', 'hand_l', 0.055, 'body'], ['lowerarm_r', 'hand_r', 0.055, 'body'],
  ['thigh_l', 'calf_l', 0.095, 'body'], ['thigh_r', 'calf_r', 0.095, 'body'],
  ['calf_l', 'foot_l', 0.07, 'body'], ['calf_r', 'foot_r', 0.07, 'body'],
  ['foot_l', 'ball_l', 0.06, 'body'], ['foot_r', 'ball_r', 0.06, 'body'],
];
const proxyMat = new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true });

function addProxies(model, unit) {
  const r = (x) => x / unit; // metros -> unidade do osso
  for (const [bn, cn, rad, part, sphere] of PROXIES) {
    const b = model.getObjectByName(bn), c = model.getObjectByName(cn);
    if (!b || !c) continue;
    const end = c.position.clone();
    const len = end.length();
    let m;
    if (sphere) m = new THREE.Mesh(new THREE.SphereGeometry(r(rad), 8, 6), proxyMat);
    else {
      m = new THREE.Mesh(new THREE.CylinderGeometry(r(rad), r(rad), len + r(rad), 8, 1), proxyMat);
      m.quaternion.setFromUnitVectors(_v.set(0, 1, 0), end.clone().normalize());
    }
    m.position.copy(end).multiplyScalar(0.5);
    m.visible = false;
    m.userData.part = part;
    m.userData.proxy = true;
    b.add(m);
  }
  // cabeça: esfera no meio do crânio
  const head = model.getObjectByName('head'), leaf = model.getObjectByName('head_leaf');
  const hs = new THREE.Mesh(new THREE.SphereGeometry(r(0.13), 10, 8), proxyMat);
  // o osso "head" fica na base do crânio: centro ~11 cm acima, na direção do head_leaf
  hs.position.copy(leaf ? leaf.position : _v.set(0, 1, 0)).normalize().multiplyScalar(r(0.11));
  hs.visible = false;
  hs.userData.part = 'head';
  hs.userData.proxy = true;
  head.add(hs);
}

export async function loadRealModel(url = './assets/models/soldier-real.glb') {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const scene = gltf.scene;
  let body = null;
  scene.traverse((o) => { if (o.isSkinnedMesh && !body) body = o; });
  if (!body) throw new Error('sem malha com skin');
  scene.updateMatrixWorld(true);

  // altura na pose de repouso
  body.computeBoundingBox();
  const bb = body.boundingBox.clone().applyMatrix4(body.matrixWorld);
  const modelHeight = bb.max.y - bb.min.y;
  const scale = HEIGHT / modelHeight;
  const hips = scene.getObjectByName('pelvis');
  const unit = hips.getWorldScale(new THREE.Vector3()).x; // metros (modelo) por unidade do osso

  const clips = {};
  for (const c of gltf.animations) clips[c.name] = c;

  // pose de mira para medir onde o fuzil fica nas mãos
  const rest = [];
  scene.traverse((o) => { if (o.isBone) rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); });
  const mixer = new THREE.AnimationMixer(scene);
  const aimClip = clips.Rifle_Fire || clips.Rifle_Idle || gltf.animations[0];
  mixer.clipAction(aimClip).play();
  mixer.update(0);
  scene.updateMatrixWorld(true);
  const hand = scene.getObjectByName('hand_r');
  const grip = palm(scene, 'r', new THREE.Vector3());
  const fore = palm(scene, 'l', new THREE.Vector3());
  // orientação do tronco (spine_01) no espaço do modelo, na pose de mira: o tronco é travado
  // nela depois da animação das pernas (cada clipe inclina o quadril de um jeito)
  const spineRef = scene.getObjectByName('spine_01').getWorldQuaternion(new THREE.Quaternion());

  // fuzis: medidos com a pega na palma direita (pose de tiro), depois "encostados no ombro"
  // e presos ao peito (spine_03). As mãos vão até o fuzil por IK a cada quadro.
  const chest = scene.getObjectByName('spine_03');
  const chestInv = chest.matrixWorld.clone().invert();
  const shoulder = scene.getObjectByName('upperarm_r').getWorldPosition(new THREE.Vector3());
  const handL = scene.getObjectByName('hand_l');
  const hRp = hand.getWorldPosition(new THREE.Vector3()), hRq = hand.getWorldQuaternion(new THREE.Quaternion());
  const hLp = handL.getWorldPosition(new THREE.Vector3()), hLq = handL.getWorldQuaternion(new THREE.Quaternion());
  const guns = {};
  for (const team of ['orange', 'blue']) {
    try {
      const name = GUN_FILES[team];
      const g = await loadGun(name);
      const fit = GUN_FIT[name];
      const b = g.box, sz = b.getSize(new THREE.Vector3());
      const P = (f) => new THREE.Vector3(b.min.x + f[0] * sz.x, b.min.y + f[1] * sz.y, 0);
      const gG = P(fit.grip), gF = P(fit.fore), gT = P(fit.tip), gB = P(fit.butt);
      const s = (fit.len / scale) / sz.x;                    // tamanho real
      // cano na horizontal, no rumo da mão direita para a esquerda
      const barrel = fore.clone().sub(grip).setY(0).normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3().crossVectors(barrel, up).normalize(); // lado direito do boneco
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(barrel, up, side));
      const fitM = new THREE.Matrix4().compose(new THREE.Vector3(), q, new THREE.Vector3(s, s, s));
      fitM.setPosition(grip.clone().sub(gG.clone().applyMatrix4(fitM)));
      const fitInv = fitM.clone().invert();
      // mãos no espaço do fuzil (palma esquerda vai para o guarda-mão)
      const pR = hRp.clone().applyMatrix4(fitInv);
      const pL = hLp.clone().applyMatrix4(fitInv).add(gF.clone().sub(fore.clone().applyMatrix4(fitInv)));
      const qInv = q.clone().invert();
      const rR = qInv.clone().multiply(hRq), rL = qInv.clone().multiply(hLq);
      // encosta a coronha no ombro: um pouco à frente e para dentro da articulação
      const butt = gB.clone().applyMatrix4(fitM);
      const want = shoulder.clone().addScaledVector(barrel, (0.07 + fit.gap) / scale).addScaledVector(side, -0.07 / scale);
      want.y += fit.drop / scale;
      const shM = fitM.clone().setPosition(new THREE.Vector3().setFromMatrixPosition(fitM).add(want.sub(butt)));
      const local = chestInv.clone().multiply(shM);
      const wrap = new THREE.Group();
      local.decompose(wrap.position, wrap.quaternion, wrap.scale);
      wrap.add(g.mesh);
      guns[team] = { wrap, tip: gT, butt: gB, pR, pL, rR, rL };
    } catch (e) { console.warn('fuzil não carregou', team, e); }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  // volta à pose de repouso antes de clonar
  for (const [o, p, q, sc] of rest) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); }
  scene.updateMatrixWorld(true);

  addProxies(scene, unit);

  // clipes divididos em pernas/tronco
  const split = {};
  for (const [n, c] of Object.entries(clips)) { split[n + ':L'] = subClip(c, n + ':L', true); split[n + ':U'] = subClip(c, n + ':U', false); }
  // pose de mira parada = primeiro quadro do tiro (cópia, para ter uma ação separada)
  if (clips.Rifle_Fire) split['Aim:U'] = subClip(clips.Rifle_Fire, 'Aim:U', false);

  T = { scene, clips, split, scale, guns, unit, spineRef };
  return true;
}

export const hasRealModel = () => !!T;
export const realClips = () => (T ? T.clips : null);

// faixa do braço (cor do time) como malha com skin presa aos braços: 1 draw call, deforma junto
function makeArmbands(body, mat, unit) {
  const sk = body.skeleton;
  const geos = [];
  const bindInv = body.bindMatrixInverse;
  const idxs = [], wts = [];
  for (const side of ['l', 'r']) {
    const bi = sk.bones.findIndex((b) => b.name === 'upperarm_' + side);
    const child = sk.bones.find((b) => b.name === 'lowerarm_' + side);
    if (bi < 0 || !child) continue;
    const axis = child.position.clone();
    const len = axis.length();
    const g = new THREE.CylinderGeometry(0.079 / unit, 0.075 / unit, 0.09 / unit, 12, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize()));
    g.translate(...axis.clone().normalize().multiplyScalar(len * 0.42).toArray());
    // osso -> espaço de bind da malha
    const boneBind = sk.boneInverses[bi].clone().invert();
    g.applyMatrix4(_m.copy(bindInv).multiply(boneBind));
    const ng = g.toNonIndexed();
    for (let i = 0; i < ng.attributes.position.count; i++) { idxs.push(bi, 0, 0, 0); wts.push(1, 0, 0, 0); }
    geos.push(ng);
  }
  if (!geos.length) return null;
  const pos = [], nor = [];
  for (const g of geos) { pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idxs, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
  const m = new THREE.SkinnedMesh(geo, mat);
  m.bind(sk, body.bindMatrix);
  m.frustumCulled = false;
  return m;
}

// tinge o tecido (pixels sem saturação) com a cor do time, de leve; pele e detalhes ficam
function teamTint(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      #ifdef USE_MAP
        vec4 texel = texture2D( map, vMapUv );
        vec3 tc = texel.rgb;
        float mx = max(max(tc.r, tc.g), tc.b), mn = min(min(tc.r, tc.g), tc.b);
        float cloth = 1.0 - smoothstep(0.025, 0.07, mx - mn);
        vec3 team = diffuseColor.rgb;
        vec3 muted = mix(team, vec3(dot(team, vec3(0.3, 0.59, 0.11))), 0.6);
        float lum = dot(tc, vec3(0.3, 0.59, 0.11));
        vec3 dyed = muted * (0.02 + lum * 1.1);
        diffuseColor.rgb = mix(tc, dyed, cloth * 0.6);
      #endif
    `);
  };
  mat.customProgramCacheKey = () => 'teamTint1';
}

const RUN_SPEED = 5.2;   // m/s em que o clipe de correr fica natural
const WALK_SPEED = 2.2;

export class RealCharacter {
  constructor(team) {
    this.team = team;
    this.root = new THREE.Group();          // pés na origem, frente = -Z
    const model = cloneSkinned(T.scene);
    model.scale.setScalar(T.scale);
    model.rotation.y = Math.PI;             // o modelo olha para +Z
    this.model = model;
    this.root.add(model);

    this.teamMat = null;
    let body = null;
    model.traverse((o) => {
      if (o.userData.proxy) return;
      if (o.isSkinnedMesh) {
        body = body || o;
        // o glTF vem como MeshPhysicalMaterial (KHR_materials_specular): Standard é mais leve no celular
        const m = new THREE.MeshStandardMaterial({ map: o.material.map, roughness: 0.9, metalness: 0, envMapIntensity: 0.4 });
        m.name = 'SoldierTeam';
        m.color.setHex(TEAM_COLORS[team]);
        teamTint(m);
        o.material = m;
        this.teamMat = this.teamMat || m;
        o.castShadow = true;
        o.receiveShadow = false;
        o.frustumCulled = false;
        o.userData.part = 'body';
        o.raycast = () => {};               // tiros usam as cápsulas
      }
    });
    if (!this.teamMat) this.teamMat = new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team] });
    this.body = body;

    // faixas nos braços na cor viva do time (legibilidade de longe)
    this.bandMat = new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], roughness: 0.7, side: THREE.DoubleSide });
    if (body) {
      const bands = makeArmbands(body, this.bandMat, T.unit);
      if (bands) { bands.castShadow = false; bands.userData.part = 'body'; bands.raycast = () => {}; model.add(bands); }
    }

    // fuzil preso ao peito; as mãos seguem por IK (na morte ele passa para a mão direita)
    this.hand = model.getObjectByName('hand_r');
    this.chest = model.getObjectByName('spine_03');
    this.ikR = ['upperarm_r', 'lowerarm_r', 'hand_r'].map((n) => model.getObjectByName(n));
    this.ikL = ['upperarm_l', 'lowerarm_l', 'hand_l'].map((n) => model.getObjectByName(n));
    this.muzzle = new THREE.Object3D();
    const gun = T.guns[team] || T.guns.orange || T.guns.blue;
    this.gunFit = gun;
    if (gun) {
      const w = gun.wrap.clone(true);
      w.traverse((o) => { if (o.isMesh) { o.userData.part = 'gun'; o.castShadow = true; } });
      this.chest.add(w);
      this.gun = w;
      this.gunHome = [w.position.clone(), w.quaternion.clone(), w.scale.clone()];
      this.muzzle.position.copy(gun.tip);
      w.children[0].add(this.muzzle);
      this.gunGrip = new THREE.Object3D();       // referência para medir a direção do cano
      this.gunGrip.position.set(gun.tip.x - 1, gun.tip.y, 0);
      w.children[0].add(this.gunGrip);
    } else {
      this.hand.add(this.muzzle);
    }

    this.spine1 = model.getObjectByName('spine_01');
    this.spine2 = model.getObjectByName('spine_02');
    this.spine3 = model.getObjectByName('spine_03');
    this.neck = model.getObjectByName('neck_01');
    this.head = model.getObjectByName('head');
    this.spineRest = [this.spine1, this.spine2, this.spine3, this.neck].map((b) => b.quaternion.clone());

    // animações: duas camadas (pernas/tronco) + clipes de corpo inteiro
    this.mixer = new THREE.AnimationMixer(model);
    const A = (name, part) => {
      const c = part ? T.split[name + ':' + part] : T.clips[name];
      return c ? this.mixer.clipAction(c) : null;
    };
    this.lower = {
      idle: A('Rifle_Idle', 'L'), run: A('Rifle_Run', 'L'), walk: A('Rifle_Walk', 'L'), back: A('Walk_Back', 'L'),
      left: A('Strafe_Left', 'L'), right: A('Strafe_Right', 'L'), crouch: A('Crouch_Idle', 'L'),
      crouchWalk: A('Crouch_Walk', 'L'), air: A('Jump_Air', 'L'), slide: A('Slide', 'L'),
    };
    this.upper = { aim: A('Aim', 'U') || A('Rifle_Idle', 'U'), fire: A('Rifle_Fire', 'U') };
    this.full = { death: A('Death_D') || A('Death_B'), death2: A('Death_B'), hit: A('Hit_Chest'), hit2: A('Hit_Head') };
    for (const k of ['death', 'death2', 'hit', 'hit2']) {
      const a = this.full[k];
      if (a) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    }
    // remotos/alvos testam "c.actions" para saber que existe animação de morte
    this.actions = { ...this.lower, ...this.upper, ...this.full, idle: this.lower.idle, death: this.full.death };
    this.curL = null; this.curU = null; this.curF = null;
    this.setLayer('L', 'idle', 0);
    this.setLayer('U', 'aim', 0, 0);
    this.recoil = 0;
    this.dead = false;
    this.hitT = 0;
    this.aimYaw = 0;
    this.aimPitchCur = 0;
    this.slideT = 0;
  }

  setLayer(layer, name, fade = 0.2, timeScale = 1) {
    const set = layer === 'L' ? this.lower : this.upper;
    const a = set[name];
    if (!a) return;
    a.timeScale = timeScale;
    const key = layer === 'L' ? 'curL' : 'curU';
    const cur = this[key];
    if (cur === a) return;
    a.enabled = true;
    a.setEffectiveWeight(1);
    a.reset().play();
    if (cur) { a.crossFadeFrom(cur, fade, false); }
    else if (this.curF) { this.curF.fadeOut(fade); a.fadeIn(fade); }
    this[key] = a;
  }

  playFull(a, fade, at = 0) {
    if (!a) return;
    a.reset().play();
    a.time = at;
    a.setEffectiveWeight(1);
    a.fadeIn(fade);
    for (const k of ['curL', 'curU']) if (this[k]) { this[k].fadeOut(fade); this[k] = null; }
    if (this.curF && this.curF !== a) this.curF.fadeOut(fade);
    this.curF = a;
  }

  setVisible(v) { this.root.visible = v; }

  hitReact() {
    if (this.dead) return;
    this.hitT = 0.32;
    const a = Math.random() < 0.5 ? this.full.hit : this.full.hit2;
    if (!a) return;
    // reação por cima das camadas, com peso parcial (não perde a mira)
    a.reset().play();
    a.setEffectiveWeight(0.65);
    a.fadeIn(0.05);
    this.hitA = a;
  }

  // speed: m/s; pose: 'stand'|'crouch'|'slide'|'air'|'dead'
  // opts.move: {x, z} direção local do movimento (-1..1); opts.firing
  animate(dt, speed, pose, pitch = 0, opts = {}) {
    const k = (r) => 1 - Math.exp(-r * dt);
    const move = opts.move || { x: 0, z: speed > 0.3 ? 1 : 0 };

    if (pose === 'dead') {
      if (!this.dead) {
        this.dead = true;
        if (this.gun) { this.root.updateMatrixWorld(true); this.hand.attach(this.gun); }
        const alt = Math.random() < 0.4 && this.full.death2;
        this.playFull(alt ? this.full.death2 : this.full.death, 0.12, alt ? 0 : 0.3);
      }
    } else {
      if (this.dead) {
        this.dead = false;
        if (this.curF) { this.curF.fadeOut(0.1); this.curF = null; }
        this.curL = this.curU = null;
        if (this.gun) { this.chest.add(this.gun); const [p, q, sc] = this.gunHome; this.gun.position.copy(p); this.gun.quaternion.copy(q); this.gun.scale.copy(sc); }
      }
      // pernas
      const moving = speed > 0.6;
      const mx = move.x, mz = move.z;
      if (pose === 'slide') this.setLayer('L', 'slide', 0.12, 1);
      else if (pose === 'air') this.setLayer('L', 'air', 0.15, 1);
      else if (pose === 'crouch') {
        if (moving) this.setLayer('L', 'crouchWalk', 0.2, THREE.MathUtils.clamp(speed / 2.2, 0.5, 1.6) * (mz < -0.3 ? -1 : 1));
        else this.setLayer('L', 'crouch', 0.2);
      } else if (moving) {
        const side = Math.abs(mx) > Math.abs(mz) * 1.2;
        if (side) this.setLayer('L', mx > 0 ? 'right' : 'left', 0.2, THREE.MathUtils.clamp(speed / 4.2, 0.6, 1.6));
        else if (mz < -0.3) this.setLayer('L', 'back', 0.2, THREE.MathUtils.clamp(speed / 2.6, 0.6, 1.8));
        else if (speed < 3.2) this.setLayer('L', 'walk', 0.2, THREE.MathUtils.clamp(speed / WALK_SPEED, 0.6, 1.5));
        else this.setLayer('L', 'run', 0.2, THREE.MathUtils.clamp(speed / RUN_SPEED, 0.7, 1.5));
      } else this.setLayer('L', 'idle', 0.25);
      // tronco
      if (opts.firing) this.setLayer('U', 'fire', 0.1); else this.setLayer('U', 'aim', 0.2, 0);
    }
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0 && this.hitA) { this.hitA.fadeOut(0.15); this.hitA = null; }
    }

    // ângulo das pernas ao andar na diagonal: o quadril gira um pouco para o lado do movimento
    let legYaw = 0;
    if (pose === 'stand' && speed > 0.6 && Math.abs(move.z) > 0.3 && Math.abs(move.x) > 0.2) {
      legYaw = Math.atan2(move.x, Math.abs(move.z)) * (move.z < 0 ? -1 : 1) * 0.6;
    }
    this.aimYaw += (legYaw - this.aimYaw) * k(10);
    this.model.rotation.y = Math.PI - this.aimYaw;

    // os ossos do tronco têm faixas em todos os clipes, mas resetar evita acumular a correção
    this.spine1.quaternion.copy(this.spineRest[0]);
    this.spine2.quaternion.copy(this.spineRest[1]);
    this.spine3.quaternion.copy(this.spineRest[2]);
    this.mixer.update(dt);

    this.recoil = Math.max(0, this.recoil - dt * 8);
    if (pose !== 'dead' && !this.noAim) {
      this.lockTorso(pose === 'slide' ? 0.7 : 1);
      this.aimGun(pitch, pose);
      this.handsOnGun();
    }
  }

  // mãos no fuzil: IK de dois ossos + orientação da mão copiada da pose de referência
  handsOnGun() {
    if (!this.gun || !this.gunFit) return;
    const f = this.gunFit;
    this.gun.children[0].updateWorldMatrix(true, false);
    const gm = this.gun.children[0].matrixWorld;
    const gq = this.gun.getWorldQuaternion(_qg);
    this.root.getWorldQuaternion(_qp);
    const down = _pole.set(0, -1, 0);
    const right = _v4.set(1, 0, 0).applyQuaternion(_qp);
    // cotovelo: para baixo e para fora
    solveIK(this.ikR, _t.copy(f.pR).applyMatrix4(gm), _p2.copy(down).addScaledVector(right, 0.7).normalize());
    setWorldQuat(this.ikR[2], _q2.copy(gq).multiply(f.rR));
    solveIK(this.ikL, _t.copy(f.pL).applyMatrix4(gm), _p2.copy(down).addScaledVector(right, -0.5).normalize());
    setWorldQuat(this.ikL[2], _q2.copy(gq).multiply(f.rL));
  }

  // põe o spine_01 na orientação da pose de mira (relativa à frente do boneco, sem o giro das pernas)
  lockTorso(w) {
    this.root.getWorldQuaternion(_qp);
    _q.setFromAxisAngle(_v.set(0, 1, 0), Math.PI);
    _qp.multiply(_q).multiply(T.spineRef);                 // orientação desejada no mundo
    this.spine1.parent.getWorldQuaternion(_qi).invert();
    _qi.multiply(_qp);                                      // local desejado
    this.spine1.quaternion.slerp(_qi, w);
  }

  // gira o tronco (spine_01..03) para o cano apontar para a frente do personagem com o pitch da mira
  aimGun(pitch, pose) {
    if (!this.gun) return;
    const rootQ = this.root.getWorldQuaternion(_qp).clone();
    const fwd = _v2.set(0, 0, -1).applyQuaternion(rootQ);
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rootQ);
    const bones = [this.spine1, this.spine2, this.spine3];
    // parte do pitch vem do fuzil girando no ombro (os braços seguem pelo IK), o resto do tronco
    let want = pitch + this.recoil * 0.06;
    if (pose === 'slide') want = Math.max(want, -0.5);
    const [hp, hq] = this.gunHome;
    this.gun.position.copy(hp); this.gun.quaternion.copy(hq);
    if (this.recoil > 0) this.gun.position.addScaledVector(_v4.set(1, 0, 0).applyQuaternion(hq), -this.recoil * 0.035 / T.scale);
    const share = THREE.MathUtils.clamp(want * 0.45, -0.35, 0.4);
    if (Math.abs(share) > 1e-3) {
      this.gun.children[0].updateWorldMatrix(true, false);
      const pivot = this.gun.children[0].localToWorld(_t.copy(this.gunFit.butt));
      this.chest.worldToLocal(pivot);
      this.chest.getWorldQuaternion(_q2).invert();
      const axisL = _v4.copy(right).applyQuaternion(_q2);
      _q.setFromAxisAngle(axisL, share);
      this.gun.position.sub(pivot).applyQuaternion(_q).add(pivot);
      this.gun.quaternion.premultiply(_q);
    }
    for (let it = 0; it < 2; it++) {
      this.muzzle.getWorldPosition(_v);
      this.gunGrip.getWorldPosition(_v3);
      const d = _v.sub(_v3).normalize();
      // yaw: ângulo (em torno de +Y) da frente até o cano, no plano horizontal
      const yawErr = Math.atan2(fwd.z * d.x - fwd.x * d.z, d.x * fwd.x + d.z * fwd.z);
      // pitch: elevação atual vs desejada
      const curP = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      const pErr = want - curP;
      for (const b of bones) {
        rotateBoneWorld(b, up, -yawErr / 3);
      }
      for (const b of bones) {
        rotateBoneWorld(b, right, pErr / 3);
      }
    }
  }
}
