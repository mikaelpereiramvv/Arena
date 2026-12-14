import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeMaterials, boxUVs } from './materials.js';
import { graffitiTexture, logoTexture, decalMesh, fontsReady } from './decals.js';

// "Pátio da Refinaria": pátio de serviço abandonado, 40x40 m jogáveis.
// Simetria por rotação de 180° (cada peça em (x,z) tem gêmea em (-x,-z)).
// Coberturas de 1 m (pula/agacha) e 2 m+ (cobertura total). Laranja ao sul (+z), Azul ao norte (-z).
// Layout baseado no plano do revisor de arte.

// alvos de treino (time azul): x, z, amplitude do patrulhamento (0 = parado), velocidade
export const TARGET_SPOTS = [
  [0, -8, 0, 0], [-6, -11, 3, 2.2], [6, -12, 0, 0], [-14, -7, 0, 0],
  [15, -3.5, 3, 3.5], [0, -12, 4, 4], [-9, 1, 2.5, 3],
];

export const SPAWNS = {
  orange: [[-3, 18, 0.5], [0, 18.5, 0.5], [3, 18, 0.5]],
  blue: [[3, -18, 0.5], [0, -18.5, 0.5], [-3, -18, 0.5]],
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

export function buildMap(scene, _tex, aniso = 4, quality = 'high') {
  const M = makeMaterials(aniso, quality);
  // estilo realista: cores de contêineres e tintas como no mundo real (desbotadas pelo sol)
  const REAL = {
    containerRust: 0xc0563a, containerBlue: 0x3a82b8, containerGreen: 0x4f845a, containerTeal: 0x5a9aa0,
    containerPurple: 0x7d6a92, containerYellow: 0xd9ae38, containerPink: 0xcf9a8c, shed: 0x97a8a0,
    barrelRed: 0x9a3428, barrelBlue: 0x2c5a8a, barrelYellow: 0xb8902a, tank: 0xb24a34, yellow: 0xd4a12a,
  };
  for (const [k, hex] of Object.entries(REAL)) if (M[k]) {
    M[k].color.setHex(hex);
    M[k].roughness = 0.7;
  }
  M.floor.color.setHex(0xc9c3b8); M.bricks.color.setHex(0xd8c0a8); M.concrete.color.setHex(0xd2ccc0);
  M.wood.color.setHex(0xc8a27a); M.sand.color.setHex(0xe0c8a0);
  const colliders = [];
  const parts = new Map();     // chave material+sólido -> geometrias (juntadas no fim: poucos draw calls)
  const shadowSpots = [];      // sombras de contato no chão

  // adiciona geometria já posicionada no mundo
  function put(geo, mat, { x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, solid = true, cast = true, hidden = false } = {}) {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(_m);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    const key = mat.uuid + (solid ? 's' : 'v') + (cast ? 'c' : 'n') + (hidden ? 'h' : '');
    if (!parts.has(key)) parts.set(key, { mat, solid, cast, hidden, geos: [] });
    parts.get(key).geos.push(g);
  }
  const collide = (x, y, z, w, h, d) => colliders.push({
    min: new THREE.Vector3(x - w / 2, y, z - d / 2), max: new THREE.Vector3(x + w / 2, y + h, z + d / 2),
  });
  // caixa sólida com colisão (base em y)
  function block(x, y, z, w, h, d, mat, tile = 2, opts = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    boxUVs(g, w, h, d, tile);
    put(g, mat, { x, y: y + h / 2, z, ...opts });
    if (opts.solid !== false) collide(x, y, z, w, h, d);
  }
  const contact = (x, z, w, d, a = 0.55) => shadowSpots.push([x, z, w, d, a]);
  const decals = [];           // logos e grafites (desenhados depois que as fontes carregam)
  let logoN = 0;

  // ---------- peças de cenário ----------
  function crate(x, z, size = 1, y = 0) {
    block(x, y, z, size, size, size, M.wood, size);
    const e = 0.07;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const g = new THREE.BoxGeometry(e, size, e);
      put(g, M.darkMetal, { x: x + sx * (size / 2 - e / 2 + 0.01), y: y + size / 2, z: z + sz * (size / 2 - e / 2 + 0.01), solid: false });
    }
    if (y === 0) contact(x, z, size, size);
  }

  function jersey(x, z, len, alongX = true, h = 1, d = 0.6) {
    const s = new THREE.Shape();
    const b = d / 2, t = d * 0.22;
    s.moveTo(-b, 0); s.lineTo(b, 0); s.lineTo(b, h * 0.12); s.lineTo(t * 1.4, h * 0.3);
    s.lineTo(t, h); s.lineTo(-t, h); s.lineTo(-t * 1.4, h * 0.3); s.lineTo(-b, h * 0.12); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
    g.translate(0, 0, -len / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) / 2);
    g.computeVertexNormals();
    put(g, M.concrete, { x, z, ry: alongX ? Math.PI / 2 : 0 });
    alongX ? collide(x, 0, z, len, h, d) : collide(x, 0, z, d, h, len);
    alongX ? contact(x, z, len, d + 0.3) : contact(x, z, d + 0.3, len);
  }

  // contêiner de 2,6 m: chapa pintada + nervuras + porta com trancas numa ponta
  function container(x, y, z, w, d, mat, { solid = true, logo = true, ry = 0 } = {}) {
    const h = 2.6;
    block(x, y, z, w, h, d, mat, 2, solid ? {} : { solid: false });
    // logo da empresa nas duas laterais compridas
    if (logo) {
      const i = logoN++;
      const code = ['NCX', 'ORL', 'PTZ', 'ZAP', 'TUC', 'MRJ'][i % 6] + ' ' + (4100 + i * 37) + ' ' + (i % 9);
      const along = Math.max(w, d), lw = Math.min(along * 0.72, 4.6), lh = lw * 0.375;
      for (const side of [-1, 1]) {
        if (w > d) decals.push({ kind: 'logo', i, code, w: lw, h: lh, x, y: y + h * 0.55, z: z + side * (d / 2 + 0.075), ry: side > 0 ? 0 : Math.PI });
        else decals.push({ kind: 'logo', i, code, w: lw, h: lh, x: x + side * (w / 2 + 0.075), y: y + h * 0.55, z, ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
      }
    }
    void ry;
    const long = Math.max(w, d), alongX = w > d;
    // nervuras verticais (relevo de chapa corrugada)
    const n = Math.floor(long / 0.6);
    for (let i = 1; i < n; i++) {
      const o = -long / 2 + i * (long / n);
      for (const side of [-1, 1]) {
        const g = new THREE.BoxGeometry(alongX ? 0.06 : 0.05, h - 0.3, alongX ? 0.05 : 0.06);
        const px = alongX ? x + o : x + side * (w / 2 + 0.02);
        const pz = alongX ? z + side * (d / 2 + 0.02) : z + o;
        put(g, mat, { x: px, y: y + h / 2, z: pz, solid: false, cast: false });
      }
    }
    // moldura escura em cima e embaixo
    for (const yy of [y + 0.08, y + h - 0.08]) {
      const g = new THREE.BoxGeometry(w + 0.06, 0.16, d + 0.06);
      put(g, M.darkMetal, { x, y: yy, z, solid: false, cast: false });
    }
    // trancas da porta na ponta +x / +z
    for (const k of [-0.35, 0.35]) {
      const g = new THREE.BoxGeometry(alongX ? 0.05 : 0.06, h - 0.4, alongX ? 0.06 : 0.05);
      const px = alongX ? x + w / 2 + 0.03 : x + k * (w / 2);
      const pz = alongX ? z + k * (d / 2) : z + d / 2 + 0.03;
      put(g, M.darkMetal, { x: px, y: y + h / 2, z: pz, solid: false, cast: false });
    }
    if (y === 0) contact(x, z, w + 0.4, d + 0.4, 0.6);
  }

  function sandbags(x, z, len, alongX = true) {
    const bagL = 0.62, rows = 4;
    const per = Math.max(1, Math.round(len / bagL));
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? bagL / 2 : 0;
      const cnt = r % 2 ? per - 1 : per;
      for (let i = 0; i < cnt; i++) {
        const o = -len / 2 + bagL / 2 + i * (len / per) + off;
        const g = new THREE.CapsuleGeometry(0.13, bagL - 0.3, 3, 8);
        g.rotateZ(Math.PI / 2);
        g.scale(1, 0.95, 1.9);
        const rot = (Math.random() - 0.5) * 0.12;
        put(g, M.sandbag, alongX
          ? { x: x + o, y: 0.13 + r * 0.24, z, ry: rot, solid: false }
          : { x, y: 0.13 + r * 0.24, z: z + o, ry: Math.PI / 2 + rot, solid: false });
      }
    }
    alongX ? collide(x, 0, z, len, 1, 0.8) : collide(x, 0, z, 0.8, 1, len);
    // malha invisível para tiros/câmera
    const hit = new THREE.BoxGeometry(alongX ? len : 0.7, 0.95, alongX ? 0.7 : len);
    put(hit, M.sandbag, { x, y: 0.47, z, cast: false, hidden: true });
    alongX ? contact(x, z, len + 0.3, 1.2) : contact(x, z, 1.2, len + 0.3);
  }

  function barrel(x, z, mat, tipped = false) {
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.95, 16, 1);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.9, uv.getY(i) * 0.95);
    if (tipped) put(g, mat, { x, y: 0.3, z, rz: Math.PI / 2, ry: 0.6 });
    else put(g, mat, { x, y: 0.475, z });
    for (const yy of [0.25, 0.7]) if (!tipped) put(new THREE.TorusGeometry(0.305, 0.02, 4, 16), M.darkMetal, { x, y: yy, z, rx: Math.PI / 2, solid: false, cast: false });
    contact(x, z, 0.8, 0.8, 0.5);
  }

  // galpão de bomba oco: portas a norte (-z) e leste (+x), janela ao sul
  function shed(cx, cz, w, d, h, flip) {
    const t = 0.2, s = flip ? -1 : 1;
    const door = 1.2, doorH = 2.2;
    const wall = (x, z, ww, dd, y0 = 0, hh = h) => block(x, y0, z, ww, hh, dd, M.shed, 2);
    // parede oeste (cheia)
    wall(cx - s * (w / 2 - t / 2), cz, t, d);
    // parede leste com porta no meio
    const ex = cx + s * (w / 2 - t / 2), seg = (d - door) / 2;
    wall(ex, cz - (door / 2 + seg / 2), t, seg); wall(ex, cz + (door / 2 + seg / 2), t, seg);
    wall(ex, cz, t, door, doorH, h - doorH);
    // parede norte com porta
    const nz = cz - s * (d / 2 - t / 2), segw = (w - door) / 2;
    wall(cx - (door / 2 + segw / 2), nz, segw, t); wall(cx + (door / 2 + segw / 2), nz, segw, t);
    wall(cx, nz, door, t, doorH, h - doorH);
    // parede sul com janela (peitoril 1 m, topo 2 m)
    const sz = cz + s * (d / 2 - t / 2);
    wall(cx - (door / 2 + segw / 2), sz, segw, t); wall(cx + (door / 2 + segw / 2), sz, segw, t);
    wall(cx, sz, door, t, 0, 1.0); wall(cx, sz, door, t, 2.0, h - 2.0);
    // telhado
    block(cx, h, cz, w + 0.5, 0.15, d + 0.5, M.darkMetal, 2);
    // caixote dentro
    crate(cx - s * 1, cz + s * 1.5, 1);
    contact(cx, cz, w + 0.6, d + 0.6, 0.45);
  }

  // caixa d'água: 4 pernas (cobertura fina), travas e tanque a 9 m
  function waterTower(cx, cz) {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      block(cx + sx * 1.4, 0, cz + sz * 1.4, 0.3, 9, 0.3, M.darkMetal, 1);
    }
    for (const yy of [3, 6]) {
      for (const [w, d, ox, oz] of [[2.8, 0.1, 0, -1.4], [2.8, 0.1, 0, 1.4], [0.1, 2.8, -1.4, 0], [0.1, 2.8, 1.4, 0]]) {
        put(new THREE.BoxGeometry(w, 0.12, d), M.darkMetal, { x: cx + ox, y: yy, z: cz + oz, solid: false });
      }
    }
    const tank = new THREE.CylinderGeometry(2.2, 2.2, 3.2, 20, 1);
    const uv = tank.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 7, uv.getY(i) * 1.6);
    put(tank, M.tank, { x: cx, y: 9 + 1.6, z: cz, solid: false });
    put(new THREE.ConeGeometry(2.35, 1.1, 20), M.darkMetal, { x: cx, y: 9 + 3.2 + 0.55, z: cz, solid: false });
    contact(cx, cz, 3.6, 3.6, 0.35);
  }

  function pipeRack(cx, cz, len, gapY = 1.15) {
    // postes nas pontas + 3 tubos por cima: passa por baixo escorregando/agachado
    for (const sx of [-1, 1]) block(cx + sx * (len / 2 - 0.15), 0, cz, 0.3, gapY + 0.8, 1.2, M.yellow, 1);
    block(cx, gapY, cz, len, 0.12, 1.2, M.darkMetal, 1);
    for (const oz of [-0.38, 0, 0.38]) {
      const g = new THREE.CylinderGeometry(0.2, 0.2, len, 12, 1);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) * len / 2);
      put(g, oz === 0 ? M.containerRust : M.tank, { x: cx, y: gapY + 0.12 + 0.2, z: cz + oz, rz: Math.PI / 2 });
    }
    collide(cx, gapY, cz, len, 0.55, 1.2);
    contact(cx, cz, len, 1.6, 0.3);
  }

  function lamp(x, z) {
    block(x, 0, z, 0.2, 6, 0.2, M.darkMetal, 1);
    put(new THREE.BoxGeometry(0.9, 0.1, 0.2), M.darkMetal, { x: x - Math.sign(x) * 0.35, y: 6, z, solid: false });
    put(new THREE.BoxGeometry(0.4, 0.08, 0.25), M.lamp, { x: x - Math.sign(x) * 0.65, y: 5.93, z, solid: false, cast: false });
  }

  // caminhonete abandonada (cobertura grande); alongZ = comprida no eixo Z
  function pickup(cx, cz, alongZ, flip, paint) {
    const L = 4.8, W = 1.9, f = flip ? -1 : 1;
    const P = (along, side, y) => alongZ ? { x: cx + side, y, z: cz + along * f } : { x: cx + along * f, y, z: cz + side };
    const B = (along, side, y, l, w, h, mat, solid = true) => {
      const g = alongZ ? new THREE.BoxGeometry(w, h, l) : new THREE.BoxGeometry(l, h, w);
      alongZ ? boxUVs(g, w, h, l, 2) : boxUVs(g, l, h, w, 2);
      put(g, mat, { ...P(along, side, y + h / 2), solid });
    };
    B(0, 0, 0.35, L, W, 0.6, paint);                 // carroceria baixa
    B(0.75, 0, 0.95, 1.9, W - 0.05, 0.75, paint);     // cabine
    B(1.45, 0, 1.1, 0.06, W - 0.25, 0.5, M.glass, false);   // para-brisa
    for (const sd of [-1, 1]) B(0.75, sd * (W / 2 - 0.01), 1.15, 1.4, 0.04, 0.45, M.glass, false); // janelas
    for (const sd of [-1, 1]) B(-1.3, sd * (W / 2 - 0.06), 0.95, 2.1, 0.12, 0.4, paint);           // laterais da caçamba
    B(-2.35, 0, 0.95, 0.12, W, 0.4, paint);           // tampa traseira
    B(2.42, 0, 0.45, 0.08, W - 0.2, 0.3, M.darkMetal, false); // para-choque
    for (const sd of [-1, 1]) for (const al of [-1.55, 1.5]) {   // rodas (uma meio murcha)
      const g = new THREE.CylinderGeometry(0.38, 0.38, 0.3, 14);
      const pos = P(al, sd * (W / 2 - 0.05), 0.36);
      put(g, M.tire, { ...pos, ...(alongZ ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 }), solid: false });
    }
    const c = P(0, 0, 0);
    alongZ ? collide(c.x, 0, c.z, W, 0.95, L) : collide(c.x, 0, c.z, L, 0.95, W);
    const cab = P(0.75, 0, 0);
    alongZ ? collide(cab.x, 0.95, cab.z, W, 0.75, 1.9) : collide(cab.x, 0.95, cab.z, 1.9, 0.75, W);
    alongZ ? contact(cx, cz, W + 0.6, L + 0.6, 0.6) : contact(cx, cz, L + 0.6, W + 0.6, 0.6);
  }

  // empilhadeira amarela (cobertura média)
  function forklift(cx, cz, flip) {
    const f = flip ? -1 : 1;
    const B = (x, y, z, w, h, d, mat, solid = true) => {
      const g = new THREE.BoxGeometry(w, h, d); boxUVs(g, w, h, d, 1);
      put(g, mat, { x: cx + x * f, y: y + h / 2, z: cz + z * f, solid });
    };
    B(0, 0.25, 0, 1.2, 0.9, 2.0, M.yellow);                    // corpo
    B(0, 0.25, 1.05, 1.2, 1.0, 0.35, M.black);                  // contrapeso
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B(sx * 0.55, 1.15, sz * 0.75 - 0.1, 0.08, 1.1, 0.08, M.black, false); // gaiola
    B(0, 2.25, -0.1, 1.2, 0.08, 1.6, M.black, false);           // teto
    B(0, 1.15, 0.2, 0.6, 0.15, 0.5, M.black, false);            // banco
    for (const sx of [-1, 1]) B(sx * 0.45, 0, -1.15, 0.12, 2.5, 0.12, M.darkMetal, false);   // torre
    for (const sx of [-1, 1]) B(sx * 0.3, 0.05, -1.75, 0.15, 0.06, 1.1, M.darkMetal, false); // garfos
    B(0, 0.12, -1.75, 1.1, 0.12, 1.1, M.wood, false);           // palete nos garfos
    for (const sx of [-1, 1]) for (const sz of [-0.65, 0.65]) {
      const g = new THREE.CylinderGeometry(0.28, 0.28, 0.25, 12);
      put(g, M.tire, { x: cx + sx * 0.62 * f, y: 0.28, z: cz + sz * f, rz: Math.PI / 2, solid: false });
    }
    collide(cx, 0, cz - 0.15 * f, 1.3, 1.25, 2.6);
    contact(cx, cz, 1.8, 3.2, 0.55);
  }

  // pilhas de contêineres FORA dos muros: dão cor e "vida" ao horizonte (sem colisão)
  const PALETTE = [M.containerRust, M.containerBlue, M.containerGreen, M.containerTeal, M.containerPurple, M.containerYellow, M.containerPink];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  function outerStacks(s) {
    const rows = [[-17, 25.5], [-10, 25.5], [-3, 25.5], [4, 25.5], [11, 25.5], [18, 25.5]];
    for (const [x, z] of rows) {
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        const ox = (rnd() - 0.5) * 0.8;
        container(x * s + ox, k * 2.6, z * s, 6, 2.5, PALETTE[Math.floor(rnd() * PALETTE.length)], { solid: false, logo: k === n - 1 || rnd() < 0.4 });
      }
    }
    for (const z of [-12, -4, 6, 14]) {
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) container(25.5 * s, k * 2.6, z * s, 2.5, 6, PALETTE[Math.floor(rnd() * PALETTE.length)], { solid: false, logo: k === n - 1 });
    }
  }

  // grafites com os nomes (cada um num estilo)
  const graffiti = (text, style, w, h, x, y, z, ry) => decals.push({ kind: 'graffiti', text, style, w, h, x, y, z, ry });

  // ---------- montagem: meia arena + espelho ----------
  // chão e muros
  block(0, -1, 0, 44, 1, 44, M.floor, 4, { cast: false });
  for (const sg of [1, -1]) {
    block(0, 0, sg * 21, 44, 4, 2, M.bricks, 2.5);
    block(sg * 21, 0, 0, 2, 4, 40, M.bricks, 2.5);
    put(new THREE.BoxGeometry(44.2, 0.25, 2.2), M.concrete, { x: 0, y: 4.12, z: sg * 21, solid: false });
    put(new THREE.BoxGeometry(2.2, 0.25, 40.2), M.concrete, { x: sg * 21, y: 4.12, z: 0, solid: false });
  }

  for (const s of [1, -1]) {
    const X = (v) => v * s, Z = (v) => v * s;
    const team = s > 0 ? 'orange' : 'blue';
    // doca de spawn (laje de 0,5 m) com degraus nas pontas
    block(0, 0, Z(18), 12, 0.5, 4, M.concrete, 2);
    block(X(6.5), 0, Z(18), 1, 0.25, 4, M.concrete, 1);
    block(X(-6.5), 0, Z(18), 1, 0.25, 4, M.concrete, 1);
    for (const px of [-5.5, 5.5]) block(X(px), 0.5, Z(18.8), 0.3, 3.4, 0.3, M.darkMetal, 1);
    put(new THREE.BoxGeometry(12.4, 0.12, 2.6), M.containerGreen, { x: 0, y: 3.95, z: Z(19), solid: false });
    contact(0, Z(18), 12.4, 4.4, 0.35);
    // barris perto da doca
    barrel(X(-9.4), Z(18), s > 0 ? M.barrelRed : M.barrelBlue);
    barrel(X(-8.7), Z(18.3), M.barrelRed);
    barrel(X(-8.9), Z(17.4), M.barrelBlue, true);
    collide(X(-9), 0, Z(18), 2, 1, 1.4);
    // caixa d'água (marco do mapa)
    waterTower(X(-17), Z(18));
    // contêiner a oeste do spawn
    container(X(-12), 0, Z(14.5), 6, 2.5, s > 0 ? M.containerRust : M.containerBlue);
    // sacos de areia na frente da doca
    sandbags(X(-4), Z(14), 2.5); sandbags(X(4), Z(14), 2.5);
    // contêineres do flanco leste (o de cima é inalcançável: só bloqueia visão)
    container(X(17), 0, Z(12), 2.5, 8, s > 0 ? M.containerBlue : M.containerRust);
    container(X(17), 2.6, Z(13.5), 2.5, 3, M.containerGreen);
    // tubulação: passa por baixo escorregando
    pipeRack(X(12), Z(10), 6);
    // corredor leste
    block(X(10.5), 0, Z(3), 1, 3, 6, M.concrete, 2);
    block(X(13.5), 0, Z(3), 1, 3, 6, M.concrete, 2);
    contact(X(10.5), Z(3), 1.4, 6.4, 0.5); contact(X(13.5), Z(3), 1.4, 6.4, 0.5);
    // galpão no meio-campo
    shed(X(-7.5), Z(6), 5, 6, 3.5, s < 0);
    // caixotes (1 m ao lado de pilha de 2 m = dá para subir)
    crate(X(-13), Z(9), 1);
    crate(X(-13), Z(10.1), 1); crate(X(-13), Z(10.1), 1, 1);
    // muretas baixas no flanco oeste
    block(X(-16), 0, Z(2.5), 4, 1, 0.4, M.bricks, 2); block(X(-16), 0, Z(4.5), 4, 1, 0.4, M.bricks, 2);
    contact(X(-16), Z(2.5), 4.4, 0.9, 0.45); contact(X(-16), Z(4.5), 4.4, 0.9, 0.45);
    // barreira na saída do corredor leste
    jersey(X(17), Z(6), 3, true);
    // bloco do centro
    block(X(4), 0, 0, 2, 1, 1, M.concrete, 2);
    contact(X(4), 0, 2.4, 1.4, 0.5);
    // poste
    lamp(X(18), Z(18));
    // veículos abandonados
    forklift(X(5.5), Z(7.5), s < 0);
    pickup(X(-17.3), Z(9), true, s < 0, s > 0 ? M.containerTeal : M.containerPink);
    outerStacks(s);
    void team;
  }

  // nomes grafitados: um grande em cada muro + uma versão menor no lado oposto
  graffiti('MIKAEL', 'wild', 6.4, 2.5, 10, 2.0, 19.98, Math.PI);
  graffiti('ERICK', 'bubble', 5.6, 2.2, -10, 2.0, -19.98, 0);
  graffiti('DANIEL', 'tag', 5.6, 2.2, 19.98, 2.1, -1, -Math.PI / 2);
  graffiti('DAVI', 'stencil', 4.8, 1.9, -19.98, 2.1, 1, Math.PI / 2);
  graffiti('ERICK', 'tag', 2.8, 1.1, -10.12, 1.9, 6, -Math.PI / 2);       // galpão laranja (lado de fora)
  graffiti('MIKAEL', 'bubble', 2.8, 1.1, 10.12, 1.9, -6, Math.PI / 2);   // galpão azul
  graffiti('DAVI', 'wild', 3.2, 1.25, -10, 2.0, 19.98, Math.PI);
  graffiti('DANIEL', 'stencil', 3.2, 1.25, 10, 2.0, -19.98, 0);

  // ---------- junta tudo por material (poucos draw calls) ----------
  const meshes = [];
  for (const { mat, solid, cast, hidden, geos } of parts.values()) {
    const g = mergeGeometries(geos, false);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    if (hidden) mesh.visible = false;   // só para tiros/câmera
    mesh.castShadow = cast; mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    if (solid) { mesh.userData.solid = true; meshes.push(mesh); }
  }

  // chão de areia fora dos muros
  const sandGeo = new THREE.PlaneGeometry(500, 500);
  const suv = sandGeo.attributes.uv;
  for (let i = 0; i < suv.count; i++) suv.setXY(i, suv.getX(i) * 500 / 7, suv.getY(i) * 500 / 7);
  const sand = new THREE.Mesh(sandGeo, M.sand);
  sand.rotation.x = -Math.PI / 2; sand.position.y = -0.03; sand.receiveShadow = true;
  scene.add(sand);

  // sombras de contato (1 draw call)
  scene.add(contactShadows(shadowSpots));
  // pintura no chão
  scene.add(floorPaint());
  // silhuetas da refinaria no horizonte (1 draw call)
  scene.add(skyline());

  // logos e grafites: desenhados quando as fontes do jogo terminam de carregar
  // logos iguais viram uma malha só (6 empresas = 6 draw calls)
  fontsReady().then(() => {
    const groups = new Map();
    for (const d of decals) {
      const key = d.kind === 'logo' ? 'logo' + (d.i % 6) : 'g' + d.text + d.style;
      if (!groups.has(key)) groups.set(key, { d, list: [] });
      groups.get(key).list.push(d);
    }
    for (const { d, list } of groups.values()) {
      const tex = d.kind === 'logo' ? logoTexture(d.i % 6, ['NCX', 'ORL', 'PTZ', 'ZAP', 'TUC', 'MRJ'][d.i % 6] + ' ' + (4100 + (d.i % 6) * 37) + ' 7') : graffitiTexture(d.style, d.text);
      const geos = list.map((e) => {
        const g = new THREE.PlaneGeometry(e.w, e.h);
        g.rotateY(e.ry); g.translate(e.x, e.y, e.z);
        return g;
      });
      const mesh = decalMesh(tex, 1, 1, 0, 0, 0, 0, d.kind === 'logo' ? 0.9 : 0.95);
      mesh.geometry.dispose();
      mesh.geometry = mergeGeometries(geos);
      scene.add(mesh);
    }
  });

  return { colliders, meshes, materials: M, spawns: SPAWNS, targetSpots: TARGET_SPOTS, bounds: 20 };
}

function radialTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.55, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function contactShadows(spots) {
  const mat = new THREE.MeshBasicMaterial({ map: radialTex(), transparent: true, depthWrite: false, opacity: 1, color: 0x000000, fog: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAlpha; varying float vA;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = aAlpha;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;')
      .replace('#include <map_fragment>', 'diffuseColor.a *= texture2D(map, vMapUv).a * vA;');
  };
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const alpha = new Float32Array(spots.length);
  spots.forEach(([x, z, w, d, a], i) => {
    _m.compose(_p.set(x, 0.012, z), _q.identity(), _s.set(w * 1.25, 1, d * 1.25));
    mesh.setMatrixAt(i, _m);
    alpha[i] = a;
  });
  geo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alpha, 1));
  mesh.renderOrder = 1;
  return mesh;
}

function floorPaint() {
  const geos = [], cols = [];
  const quad = (w, d, x, z, color) => {
    const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.008, z);
    const c = new THREE.Color(color);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    g.deleteAttribute('uv');
    geos.push(g);
  };
  const Y = 0xd8b23a;
  quad(40, 0.15, 0, 0, Y);                                   // linha central
  for (let a = 0; a < 24; a++) {                             // círculo do centro
    const t = a / 24 * Math.PI * 2;
    const g = new THREE.PlaneGeometry(0.5, 0.12).rotateX(-Math.PI / 2).rotateY(-t + Math.PI / 2).translate(Math.cos(t) * 2.2, 0.009, Math.sin(t) * 2.2);
    const arr = new Float32Array(g.attributes.position.count * 3).fill(0);
    const c = new THREE.Color(Y);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); g.deleteAttribute('uv');
    geos.push(g);
  }
  for (const [s, c] of [[1, 0xe2651c], [-1, 0x2f6fd6]]) {
    quad(12, 0.2, 0, s * 15.9, c);                            // borda da doca na cor do time
    for (const lx of [-15, -9, 9, 15]) quad(0.12, 8, lx, s * 8, 0xcfc8b8); // faixas das pistas
  }
  const g = mergeGeometries(geos);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true;
  return m;
}

function skyline() {
  const geos = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const add = (g, x, y, z) => { g.translate(x, y, z); for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k); geos.push(g.index ? g.toNonIndexed() : g); };
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + rnd(-0.08, 0.08);
    const r = rnd(70, 130);
    const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
    const kind = i % 4;
    if (kind === 0) { const h = rnd(18, 34); add(new THREE.CylinderGeometry(rnd(1, 1.8), rnd(1.4, 2.2), h, 8), x, h / 2, z); }   // torre
    else if (kind === 1) { const h = rnd(7, 11); add(new THREE.CylinderGeometry(rnd(6, 9), rnd(6, 9), h, 14), x, h / 2, z); }    // tanque
    else if (kind === 2) { add(new THREE.BoxGeometry(rnd(10, 22), rnd(6, 12), rnd(8, 14)), x, 4, z); }                         // galpão
    else { const h = rnd(25, 40); add(new THREE.CylinderGeometry(0.4, 0.9, h, 6), x, h / 2, z); }                             // chaminé
  }
  const g = mergeGeometries(geos);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x7d776b, fog: true }));
  return m;
}
