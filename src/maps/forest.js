import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { makeMaterials, boxUVs, forestRealMaterials } from '../materials.js';
import { buildTrees, buildProps, rockGeometry, rockMaterial, groundCover, coverMaterial, coverGeos, loadTile, loadTex } from './forestReal.js';

// "Floresta": clareira de 70x70 m cercada por penhascos e mata fechada.
// Simetria por rotação de 180° (cada peça em (x,z) tem gêmea em (-x,-z)).
// Laranja ao sul (+z), Azul ao norte (-z). Riacho raso cruza o meio (só visual: o chão continua em y=0).
// Marco central: ponte de madeira + duas torres de pedra em ruínas.

const HALF = 35;                       // meia-largura jogável (paredes invisíveis em ±35)
const MODEL_URL = './assets/models/forest/';
const STREAM_W = 3.0;                  // largura da água

// curva do riacho: função ímpar => a curva é igual a si mesma girada 180°
export const streamZ = (x) => 2.4 * Math.sin(0.11 * x) + 0.9 * Math.sin(0.23 * x);
const STREAM_GLSL = 'float streamZ(float x){ return 2.4*sin(0.11*x) + 0.9*sin(0.23*x); }';

export const SPAWNS = {
  orange: [[-3, 31, 0], [0, 31.5, 0], [3, 31, 0]],
  blue: [[3, -31, 0], [0, -31.5, 0], [-3, -31, 0]],
};

// alvos de treino (lado azul): x, z, amplitude, velocidade (amplitude é conferida contra as colisões)
const TARGETS = [
  [0, -8.5, 3, 2.2], [-2.5, -20.5, 2, 3], [12, -11, 2.5, 2.5], [25, -8.5, 0, 0],
  [-25, -17.5, 2, 2], [6, -25, 3, 3.2], [16, -27, 2, 2],
];

// modelos low-poly CC0 (Kayque Rotondo "Nature & Countryside" + Kenney via netforge)
const MODELS = {
  pine: 'pine_tree', pineTall: 'pine_tree_tall', broad: 'broadleaf_tree', broadL: 'broadleaf_tree_large',
  ipe: 'yellow_ipe_tree', tropical: 'tropical_tree', dead: 'dead_tree', bush: 'bush_green', bushDark: 'bush_dark',
  rock: 'rock', rockL: 'rock_large', reeds: 'reeds', tent: 'tent',
};
// árvores low-poly -> árvores procedurais realistas (EZ-Tree: carvalho, freixo, álamo, pinheiro)
const REAL_TREE = { broadL: 'oakL', broad: 'oakM', ipe: 'aspenM', tropical: 'ashL', dead: 'oakM', pine: 'pineM', pineTall: 'pineL' };
// quanto cada tipo balança com o vento
const SWAY = { pine: 0.45, pineTall: 0.55, broad: 1, broadL: 1, ipe: 1, tropical: 0.9, dead: 0.25, bush: 0.4, bushDark: 0.4, reeds: 1.4 };
// realce de cor (estilo cartoon vibrante): [saturação, brilho]
const BOOST = { rock: [1.0, 1.12], rockL: [1.0, 1.12], tent: [0.75, 0.8], dead: [1.1, 1.1], default: [1.45, 1.12] };

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _c = new THREE.Color();
const _hsl = {};
const _v2 = new THREE.Vector2();

// ruído simples (relevo de fora e variação da grama)
function hash(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// altura do terreno: plano na área jogável, morros subindo fora dela
export function terrainH(x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z)) - (HALF + 1.5);
  if (d <= 0) return 0;
  const k = Math.min(1, d / 30), sm = k * k * (3 - 2 * k);
  return sm * (6 + 10 * vnoise(x * 0.03, z * 0.03)) + Math.max(0, d - 30) * 0.3 + 1.5 * vnoise(x * 0.12, z * 0.12) * Math.min(1, d / 5);
}

const uTime = { value: 0 };
const tick = () => { uTime.value = performance.now() / 1000; };

export function buildForest(group, _tex, aniso = 4, quality = 'high') {
  const Q = { low: 0, medium: 1, high: 2 }[quality] ?? 1;
  const M = forestRealMaterials(makeMaterials(aniso, quality));
  const colliders = [];
  const real = { trees: [], props: [], rocks: [], reeds: [] };   // listas da versão realista
  const parts = new Map();
  const shadowSpots = [];
  const proxies = { ground: [], wood: [], rock: [] };   // caixas invisíveis para tiros/câmera
  const nature = [];          // modelos (assados em 2 malhas quando carregarem)
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const R = (a, b) => a + rnd() * (b - a);

  function put(geo, mat, { x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, solid = true, cast = true } = {}) {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(_m);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    const key = mat.uuid + (solid ? 's' : 'v') + (cast ? 'c' : 'n');
    if (!parts.has(key)) parts.set(key, { mat, solid, cast, geos: [] });
    parts.get(key).geos.push(g);
  }
  const collide = (x, y, z, w, h, d) => colliders.push({
    min: new THREE.Vector3(x - w / 2, y, z - d / 2), max: new THREE.Vector3(x + w / 2, y + h, z + d / 2),
  });
  const proxy = (kind, x, y, z, w, h, d) => proxies[kind].push(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z));
  function block(x, y, z, w, h, d, mat, tile = 2, opts = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    boxUVs(g, w, h, d, tile);
    put(g, mat, { x, y: y + h / 2, z, ...opts });
    if (opts.solid !== false && !opts.nocol) collide(x, y, z, w, h, d);
  }
  const deco = (x, y, z, w, h, d, mat, tile = 1, opts = {}) => block(x, y, z, w, h, d, mat, tile, { solid: false, cast: false, ...opts });
  const contact = (x, z, w, d, a = 0.5) => shadowSpots.push([x, z, w, d, a]);
  const noGrass = [];         // retângulos sem grama (além das colisões): [x, z, w, d]
  const prop = (k, x, z, o = {}) => {
    nature.push({ k, x, z, y: o.y ?? 0, ry: o.ry ?? 0, sx: o.sx ?? o.s ?? 1, sy: o.sy ?? o.s ?? 1, sz: o.sz ?? o.s ?? 1, far: !!o.far, fit: o.fit, sway: o.sway ?? (SWAY[k] || 0) });
    realProp(k, x, z, o);
  };
  // mesma peça na versão realista (árvores/pedras/troncos escaneados)
  function realProp(k, x, z, o) {
    const y = o.y ?? 0, ry = o.ry ?? 0, sx = o.sx ?? o.s ?? 1, sy = o.sy ?? o.s ?? 1, sz = o.sz ?? o.s ?? 1;
    const hr = hash(x * 1.31 + 0.5, z * 0.77 - 0.3);
    const seed = real.rocks.length + 1;
    switch (k) {
      case 'log': real.props.push({ k: 'log', x, z, y: y - sy * 0.12, ry: ry + (hr < 0.5 ? Math.PI : 0), fit: [sx * 1.05, sy * 2.15, sz * 2.15] }); break;
      case 'stump': real.props.push({ k: 'stump', x, z, y: -0.05, ry: hr * 6.28, fit: [sx * 2.5, 0.45, sz * 2.5] }); break;
      case 'rock': case 'rockL':
        if (o.fit) {
          const q = Math.abs(Math.round(ry / (Math.PI / 2))) % 2 === 1;
          const [w, h, d] = q ? [o.fit[2], o.fit[1], o.fit[0]] : o.fit;
          real.rocks.push({ x, z, w: w * 1.15, h: h * 1.06, d: d * 1.15, ry, seed, detail: k === 'rock' ? 2 : Q >= 2 ? 3 : 2 });
        } else if (k === 'rock') real.rocks.push({ x, z, y: -0.08, w: 1.4 * sx, h: 0.85 * sy, d: 1.15 * sz, ry, seed, detail: 1 });
        else real.rocks.push({ x, z, y: y - 0.4, w: 4.4 * sx, h: 2.6 * sy, d: 3.6 * sz, ry, seed, detail: Q >= 2 ? 3 : 2 });
        break;
      case 'bush': case 'bushDark': real.trees.push({ k: k === 'bushDark' ? 'bush3' : hr < 0.5 ? 'bush1' : 'bush2', x, z, y: -0.05, ry, s: sx * (0.85 + hr * 0.35) }); break;
      case 'reeds': real.reeds.push([x, z, sx]); break;
      case 'tent': break;
      default: {
        const fk = o.far ? ({ pine: hr < 0.6 ? 'pineM' : 'ashM', pineTall: hr < 0.6 ? 'pineL' : 'oakL', broadL: 'oakL', tropical: 'ashL', ipe: 'aspenL' }[k] || REAL_TREE[k])
          : k === 'broad' && hr < 0.45 ? 'ashM' : REAL_TREE[k];
        if (fk) real.trees.push({ k: fk, x, z, y: y - 0.3, ry, s: sx * (0.9 + hr * 0.2), bare: k === 'dead' });
      }
    }
  }

  // ---------- peças ----------
  // árvore do meio do mapa: tronco fino serve de cobertura
  function tree(k, x, z, s = 1, ry = 0) {
    prop(k, x, z, { s, ry });
    real.props.push({ k: 'roots', x, z, y: -0.08, ry: ry * 1.7 + 0.4, sx: 1.25 * s, sy: 1.1 * s, sz: 1.25 * s });
    collide(x, 0, z, 0.5, 7, 0.5);
    proxy('wood', x, 0, z, 0.34 * s, 4.5 * s, 0.34 * s);
    contact(x, z, 2.2 * s, 2.2 * s, 0.4);
  }
  // pedra com colisão: (w,h,d) da caixa; o modelo é esticado para caber
  function rock(x, z, w, h, d, { k = 'rockL', ry = 0 } = {}) {
    prop(k, x, z, { ry, fit: [w * 1.1, h, d * 1.1] });
    collide(x, 0, z, w, h, d);
    proxy('rock', x, 0, z, w * 0.96, h * 0.94, d * 0.96);
    contact(x, z, w + 0.6, d + 0.6, 0.55);
  }
  // tronco caído (cilindro): alongX ou ao longo de Z; y = base
  function log(x, z, len, r, alongX = true, y = 0, solid = true) {
    prop('log', x, z, { y, ry: alongX ? 0 : Math.PI / 2, sx: len, sy: r, sz: r, sway: 0 });
    if (!solid) return;
    alongX ? collide(x, y, z, len, 2 * r, 2 * r * 0.9) : collide(x, y, z, 2 * r * 0.9, 2 * r, len);
    alongX ? proxy('wood', x, y + 0.05, z, len, 2 * r * 0.85, 2 * r * 0.8) : proxy('wood', x, y + 0.05, z, 2 * r * 0.8, 2 * r * 0.85, len);
    if (y === 0) alongX ? contact(x, z, len + 0.2, 2 * r + 0.5, 0.5) : contact(x, z, 2 * r + 0.5, len + 0.2, 0.5);
  }
  // cerca de madeira (1 m: pula por cima)
  function fence(a, b, z) {
    const x0 = Math.min(a, b), x1 = Math.max(a, b);
    const len = x1 - x0, cx = (x0 + x1) / 2;
    const n = Math.ceil(len / 1.9);
    for (let i = 0; i <= n; i++) block(x0 + (len * i) / n, 0, z, 0.14, 1.1, 0.14, M.realDarkWood, 1);
    for (const yy of [0.42, 0.86]) deco(cx, yy, z, len + 0.2, 0.13, 0.06, M.realPlank, 2, { solid: true, cast: true });
    collide(cx, 0, z, len, 1.0, 0.3);
    contact(cx, z, len, 0.6, 0.3);
  }
  // muro baixo de pedra (1 m)
  function lowWall(x, z, len, alongX = true) {
    alongX ? block(x, 0, z, len, 1.0, 0.6, M.realStone, 1.5) : block(x, 0, z, 0.6, 1.0, len, M.realStone, 1.5);
    // pedras soltas no topo (quebra a linha reta)
    for (let i = 0; i < 3; i++) {
      const o = (i - 1) * len * 0.3;
      const g = new THREE.BoxGeometry(0.5, 0.18, 0.45); boxUVs(g, 0.5, 0.18, 0.45, 1.5);
      put(g, M.realStone, alongX ? { x: x + o, y: 1.05, z, ry: R(-0.3, 0.3), solid: false } : { x, y: 1.05, z: z + o, ry: R(-0.3, 0.3), solid: false });
    }
    alongX ? contact(x, z, len + 0.4, 1.2, 0.5) : contact(x, z, 1.2, len + 0.4, 0.5);
  }
  // pilha de toras (cobertura total ~2 m)
  function lumber(x, z, len) {
    const r = 0.38, dy = r * 1.73;
    for (const [oz, row] of [[-2, 0], [0, 0], [2, 0], [-1, 1], [1, 1], [0, 2]]) log(x, z + oz * r, len, r, true, row * dy, false);
    collide(x, 0, z, len, 2 * dy + 2 * r, 6 * r);
    proxy('wood', x, 0, z, len, 2 * dy + 1.7 * r, 5.2 * r);
    contact(x, z, len + 0.3, 6 * r + 0.4, 0.6);
  }
  // fogueira: pedras em volta, lenha e chama animada
  const flames = [];
  function campfire(x, z) {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      prop('rock', x + Math.cos(a) * 0.75, z + Math.sin(a) * 0.75, { s: 0.28, ry: a * 2, sway: 0 });
    }
    for (let i = 0; i < 3; i++) prop('log', x, z, { y: 0.02, ry: (i / 3) * Math.PI, sx: 1.0, sy: 0.08, sz: 0.08, sway: 0 });
    flames.push([x, z]);
    collide(x, 0, z, 1.5, 0.35, 1.5);
    contact(x, z, 1.8, 1.8, 0.6);
    // bancos de tronco
    log(x + 2.0, z, 1.8, 0.22, false);
    log(x - 2.0, z, 1.8, 0.22, false);
  }
  function tent(x, z, ry) {
    prop('tent', x, z, { ry, fit: [2.6, 1.7, 2.4], sway: 0 });
    collide(x, 0, z, 2.4, 1.7, 2.4);
    proxy('wood', x, 0, z, 2.0, 1.2, 2.0);
    contact(x, z, 3, 3, 0.5);
  }
  // parede com aberturas. eixo 'x' (parede ao longo de X em z=c) ou 'z'. aberturas: [centro, largura, base, topo]
  // pieces opcionais com alturas diferentes (ruína quebrada): [a0, a1, altura]
  function wall(L, axis, c, a0, a1, h, t, mat, openings = [], tile = 2) {
    const bx = (u0, u1, y0, y1) => {
      const mid = (u0 + u1) / 2, len = u1 - u0, hh = y1 - y0;
      if (len <= 0.01 || hh <= 0.01) return;
      const [x, z] = axis === 'x' ? L(mid, c) : L(c, mid);
      axis === 'x' ? block(x, y0, z, len, hh, t, mat, tile) : block(x, y0, z, t, hh, len, mat, tile);
    };
    const ops = openings.slice().sort((p, q) => p[0] - q[0]);
    let u = a0;
    for (const [oc, ow, y0, y1] of ops) {
      bx(u, oc - ow / 2, 0, h);
      if (y0 > 0) bx(oc - ow / 2, oc + ow / 2, 0, y0);
      if (y1 < h) bx(oc - ow / 2, oc + ow / 2, y1, h);
      u = oc + ow / 2;
    }
    bx(u, a1, 0, h);
  }

  // cabana de madeira oca: portas a leste (+x local) e ao sul (+z local), janelas ao norte
  function cabin(cx, cz, s, roofMat) {
    const L = (lx, lz) => [cx + s * lx, cz + s * lz];
    const w = 7, d = 5, h = 3, t = 0.2, W = w / 2, D = d / 2;
    // piso
    block(cx, 0, cz, w, 0.08, d, M.realPlank, 2);
    // oeste: cheia | leste: porta | sul: porta | norte: 2 janelas (peitoril 1 m, topo 2 m)
    // (coordenadas locais; em s=-1 tudo gira 180°)
    wall(L, 'z', -W + t / 2, -D, D, h, t, M.realPlank, [[0.6, 1.0, 1.0, 2.0]]);
    wall(L, 'z', W - t / 2, -D, D, h, t, M.realPlank, [[0.8, 1.3, 0, 2.2]]);
    wall(L, 'x', D - t / 2, -W + t, W - t, h, t, M.realPlank, [[-1.4, 1.3, 0, 2.2]]);
    wall(L, 'x', -D + t / 2, -W + t, W - t, h, t, M.realPlank, [[-1.8, 1.4, 1.0, 2.0], [1.6, 1.4, 1.0, 2.0]]);
    // vigas de canto
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const [x, z] = L(sx * (W - 0.05), sz * (D - 0.05));
      deco(x, 0, z, 0.26, h, 0.26, M.realDarkWood, 1, { cast: true });
    }
    // telhado de duas águas (cumeeira ao longo de X)
    const rise = 1.3, half = D + 0.45, slope = Math.hypot(half, rise), ang = Math.atan2(rise, half);
    for (const side of [-1, 1]) {
      const sg = side * s;
      const g = new THREE.BoxGeometry(w + 0.7, 0.14, slope); boxUVs(g, w + 0.7, 0.14, slope, 2);
      put(g, roofMat, { x: cx, y: h + rise / 2 - 0.02, z: cz + sg * half / 2, rx: sg * ang, solid: false });
    }
    // oitões (triângulos)
    const sh = new THREE.Shape();
    sh.moveTo(-D, 0); sh.lineTo(D, 0); sh.lineTo(0, rise); sh.closePath();
    for (const side of [-1, 1]) {
      const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
      g.translate(0, 0, -t / 2);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) / 2);
      put(g, M.realPlank, { x: cx + side * (W - t / 2), y: h, z: cz, ry: Math.PI / 2, solid: false });
    }
    collide(cx, h, cz, w, rise * 0.6, d);   // telhado não deixa ninguém subir
    // caixote dentro + batentes da janela
    const [bx, bz] = L(-2.2, 1.1);
    block(bx, 0, bz, 1, 1, 1, M.realPlank, 1);
    for (const lx of [-1.8, 1.6]) {
      const [x, z] = L(lx, -D + t / 2);
      deco(x, 0.92, z, 1.6, 0.1, t + 0.12, M.realDarkWood);
    }
    contact(cx, cz, w + 0.8, d + 0.8, 0.45);
  }

  // torre de vigia de pedra em ruínas (4,6 m): porta ao sul, muro baixo ao norte (espiar),
  // buraco desmoronado a leste (só passa agachado/escorregando), oeste alto
  function tower(cx, cz, s) {
    const L = (lx, lz) => [cx + s * lx, cz + s * lz];
    const O = 2.3, t = 0.55;
    const seg = (axis, c, list) => {
      for (const [a0, a1, y0, y1] of list) {
        const mid = (a0 + a1) / 2, len = a1 - a0;
        const [x, z] = axis === 'x' ? L(mid, c) : L(c, mid);
        axis === 'x' ? block(x, y0, z, len, y1 - y0, t, M.realStone, 1.5) : block(x, y0, z, t, y1 - y0, len, M.realStone, 1.5);
      }
    };
    seg('x', -O + t / 2, [[-O, -1.3, 0, 3.4], [-1.3, 1.1, 0, 1.25], [1.1, O, 0, 2.6]]);       // norte (inimigo)
    seg('x', O - t / 2, [[-O, -0.6, 0, 3.0], [0.6, O, 0, 3.9]]);                               // sul: porta sem verga
    seg('z', O - t / 2, [[-O + t, -0.6, 0, 3.2], [-0.6, 0.6, 1.15, 3.0], [0.6, O - t, 0, 2.4]]); // leste: buraco 1,15 m
    seg('z', -O + t / 2, [[-O + t, -0.3, 0, 4.3], [-0.3, O - t, 0, 3.3]]);                     // oeste
    deco(cx, 0, cz, 2 * O - 2 * t, 0.025, 2 * O - 2 * t, M.realStone, 1.5, { solid: true, nocol: true });   // piso (sem colisão: não atrapalha o buraco)
    noGrass.push([cx, cz, 2 * O, 2 * O]);
    // ameias quebradas no topo do lado oeste
    for (const lz of [-1.4, 0.2]) { const [x, z] = L(-O + t / 2, lz); deco(x, lz < 0 ? 4.3 : 3.3, z, t + 0.08, 0.45, 0.6, M.realStone, 1.5, { cast: true }); }
    // entulho em volta
    for (const [lx, lz, sc] of [[3.0, -0.5, 0.45], [2.9, 1.2, 0.3], [-1.0, -3.1, 0.35], [1.8, -3.0, 0.25], [-3.0, 1.5, 0.4]]) {
      const [x, z] = L(lx, lz);
      prop('rock', x, z, { s: sc, ry: lx * 3, sway: 0 });
    }
    contact(cx, cz, 2 * O + 0.8, 2 * O + 0.8, 0.5);
  }

  // ponte de madeira em arco sobre o riacho (centro do mapa, ao longo de Z)
  function bridge() {
    const W = 3.2;
    const steps = [[0, 1.2, 0.7], [1.2, 2.4, 0.5], [2.4, 3.5, 0.25]];   // |z| de, até, altura
    for (const [a, b, top] of steps) for (const sg of [-1, 1]) {
      if (a === 0 && sg < 0) continue;
      const z0 = a === 0 ? -b : sg * a, z1 = a === 0 ? b : sg * b;
      const zc = (z0 + z1) / 2, len = Math.abs(z1 - z0);
      collide(0, 0, zc, W, top, len);
      proxy('wood', 0, 0, zc, W, top, len);
      block(0, top - 0.12, zc, W, 0.12, len, M.realPlank, 2, { solid: true });   // tábuas
      for (const sx of [-1, 1]) {
        // vigas laterais (escondem o vão) + corrimão (1 m acima do piso)
        deco(sx * (W / 2 - 0.08), 0, zc, 0.16, top - 0.1, len, M.realDarkWood, 1, { cast: true });
        deco(sx * (W / 2 - 0.07), top + 0.92, zc, 0.12, 0.1, len + 0.05, M.realDarkWood, 1, { solid: true, cast: true });
        collide(sx * (W / 2 - 0.07), top, zc, 0.14, 1.0, len);
      }
    }
    // postes do corrimão
    for (const z of [-3.4, -2.3, -1.15, 0, 1.15, 2.3, 3.4]) {
      const top = Math.abs(z) < 1.2 ? 0.7 : Math.abs(z) < 2.4 ? 0.5 : 0.25;
      for (const sx of [-1, 1]) deco(sx * (W / 2 - 0.07), 0, z, 0.16, top + 1.02, 0.16, M.realDarkWood, 1, { solid: true, cast: true });
    }
    // estacas dentro d'água
    for (const z of [-1.2, 1.2]) for (const sx of [-1, 1]) deco(sx * (W / 2 + 0.15), -0.3, z, 0.22, 0.7, 0.22, M.realDarkWood);
    contact(0, 0, W + 0.6, 7.4, 0.35);
  }

  // pinguela simples (tábuas a 15 cm: sobe sozinho)
  function footbridge(x, z) {
    block(x, 0, z, 1.6, 0.15, 5.2, M.realPlank, 1.5);
    for (const sx of [-1, 1]) {
      for (const oz of [-2.4, 0, 2.4]) deco(x + sx * 0.75, 0, z + oz, 0.1, 1.0, 0.1, M.realDarkWood, 1, { cast: true });
      deco(x + sx * 0.75, 0.95, z, 0.07, 0.07, 4.9, M.realDarkWood);
    }
  }

  // ---------- montagem ----------
  // chão (colisão) + paredes invisíveis
  collide(0, -1, 0, 2 * HALF + 20, 1, 2 * HALF + 20);
  proxy('ground', 0, -1, 0, 2 * HALF + 20, 1, 2 * HALF + 20);
  for (const sg of [-1, 1]) {
    collide(0, -1, sg * (HALF + 0.5), 2 * HALF + 4, 14, 1);
    collide(sg * (HALF + 0.5), -1, 0, 1, 14, 2 * HALF + 4);
  }

  bridge();
  for (const s of [1, -1]) {
    const X = (v) => v * s, Z = (v) => v * s, RY = (r) => r + (s < 0 ? Math.PI : 0);
    // spawn: cercas com passagem no meio, fogueira e barracas
    fence(X(-9), X(-3), Z(26.5));
    fence(X(3), X(9), Z(26.5));
    campfire(X(-11.5), Z(29.5));
    tent(X(-17), Z(31.2), RY(0.5));
    tent(X(14.5), Z(31.5), RY(-0.4));
    lumber(X(9), Z(21.8), 4);
    rock(X(12), Z(27.2), 1.7, 1.0, 1.3, { k: 'rock' });
    rock(X(-21), Z(30), 3.2, 2.5, 2.6);
    // pista central: bloco de pedras (corta a visão longa)
    rock(X(-0.8), Z(14.2), 3.4, 2.8, 3.2);
    rock(X(1.6), Z(14.9), 2.6, 2.1, 2.4, { ry: Math.PI });
    lowWall(X(6), Z(10.5), 3.5);
    log(X(10), Z(9), 5, 0.45, true);
    // cabana (telhado na cor do time)
    cabin(X(-18), Z(17), s, s > 0 ? M.realRoofOrange : M.realRoofBlue);
    // torre em ruínas perto da ponte
    tower(X(-7), Z(5.5), s);
    // pista direita: árvore caída apoiada em pedras (vão de 1,15 m: só agachado/escorregando)
    rock(X(19.6), Z(12), 1.8, 2.3, 2.3);
    rock(X(25.0), Z(12), 2.6, 2.5, 2.6, { ry: Math.PI / 2 });
    rock(X(30.6), Z(12.2), 8.8, 3.2, 4.2);
    log(X(22.1), Z(12), 8.4, 0.36, true, 1.15, false);
    collide(X(22.1), 1.15, Z(12), 3.4, 0.72, 0.65);
    proxy('wood', X(22.1), 1.2, Z(12), 8.0, 0.62, 0.6);
    // pista esquerda
    rock(X(-27), Z(7), 3.0, 2.6, 3.4);
    lowWall(X(-24), Z(4.5), 5);
    rock(X(15), Z(-1.8), 2.6, 2.2, 2.0);
    log(X(-20.5), Z(22.5), 4.5, 0.42, false);
    log(X(-30.5), Z(18), 4, 0.4, false);
    log(X(25.5), Z(27), 4, 0.42, true);
    footbridge(X(20), Z(streamZ(20)));
    // tocos (sobe andando)
    for (const [x, z] of [[-6, 19.5], [17, 22], [-28, 28], [28.5, 7.5]]) {
      prop('stump', X(x), Z(z), { sx: 0.38, sy: 0.3, sz: 0.38, sway: 0 });
      collide(X(x), 0, Z(z), 0.7, 0.3, 0.7);
    }
    // árvores dentro do mapa (troncos = cobertura fina)
    for (const [k, x, z, sc, ry] of [
      ['broadL', -10, 19.5, 1.05, 0.3], ['broad', 5, 18.5, 1.0, 1.2], ['ipe', 14, 16, 1.0, 2.0], ['tropical', -26, 14, 0.85, 0.7],
      ['broad', -12.5, 9.5, 0.95, 2.6], ['broadL', 27.5, 19.5, 1.1, 4.0], ['broad', 20, 27.5, 1.0, 5.1], ['ipe', 17, 6.5, 0.9, 0.2],
      ['broadL', 29.5, 3.2, 1.0, 1.7], ['broad', -4, 23, 0.9, 3.3], ['ipe', -23.5, 25, 1.0, 4.4], ['tropical', -31.5, 6.5, 0.8, 2.2],
      ['broad', 31.5, 30.5, 1.0, 0.9], ['broadL', -31, 31.5, 1.0, 2.9], ['dead', 9.5, 3.8, 1.0, 1.0],
    ]) tree(k, X(x), Z(z), sc, RY(ry));
    // arbustos (escondem, mas não param tiro)
    for (const [x, z, sc, dk] of [
      [-5, 16.5, 1.0, 0], [7.5, 14, 0.9, 1], [-14.5, 12.5, 1.1, 0], [19, 19, 1.0, 1], [-24.5, 10.5, 1.2, 0], [24, 6, 1.0, 0],
      [3.5, 7, 0.8, 1], [-29, 22, 1.2, 1], [30.5, 24, 1.1, 0], [-8, 24.5, 0.9, 0], [16, 25, 1.0, 1], [-19.5, 6.5, 1.0, 1],
      [12.5, 5.5, 0.8, 0], [-2.5, 5.5, 0.7, 1], [33, 16, 1.3, 0], [-33, 14, 1.3, 1], [-15, 26, 0.9, 0], [8, 31, 1.0, 1],
      [-26.5, 1.0, 0.9, 0], [26, -2.8, 0.9, 1],
    ]) prop(dk ? 'bushDark' : 'bush', X(x), Z(z), { s: sc, ry: RY(x * 1.7) });
  }

  // juncos nas margens (visual)
  seed = 5;
  for (let x = -34; x <= 0; x += R(0.9, 2.4)) {
    if (Math.abs(x) < 3) continue;
    const side = rnd() < 0.5 ? -1 : 1;
    const z = streamZ(x) + side * (STREAM_W / 2 + R(0.0, 0.5));
    for (const s of [1, -1]) prop('reeds', s * x, s * z, { s: R(0.7, 1.1), ry: R(0, 6.28) });
  }

  // ---------- borda natural: penhascos + pinheiros (fora das paredes, sem colisão) ----------
  seed = 23;
  const edge = [];
  for (let i = 0; i < 4; i++) {
    for (let u = -HALF - 4; u <= HALF + 4; u += R(4.5, 7)) edge.push([i, u]);
  }
  for (const [side, u] of edge) {
    const big = R(1.6, 2.8);
    const off = HALF + 1.0 + 2.3 * big + R(0, 1.5);
    const [x, z] = side === 0 ? [u, off] : side === 1 ? [u, -off] : side === 2 ? [off, u] : [-off, u];
    prop('rockL', x, z, { y: terrainH(x, z) * 0.3 - 0.3, s: big, sy: big * R(0.9, 1.6), ry: R(0, 6.28), far: true, sway: 0 });
  }
  // pontas do riacho somem embaixo das pedras
  for (const s of [1, -1]) prop('rockL', s * (HALF + 2.6), s * streamZ(HALF + 2.6), { s: 2.0, sy: 1.3, ry: 0.4, far: true, sway: 0 });

  // mata em volta, subindo os morros (mais densa perto da borda)
  const nBack = [140, 240, 340][Q];
  for (let i = 0; i < nBack; i++) {
    const a = rnd() * Math.PI * 2;
    const t = Math.pow(rnd(), 1.6);
    const dist = HALF + 4 + t * 55;
    // quadrado arredondado
    let x = Math.cos(a), z = Math.sin(a);
    const m = Math.max(Math.abs(x), Math.abs(z)); x = (x / m) * dist + R(-3, 3); z = (z / m) * dist + R(-3, 3);
    if (Math.max(Math.abs(x), Math.abs(z)) < HALF + 3.5) continue;
    const r = rnd();
    const k = r < 0.42 ? 'pine' : r < 0.7 ? 'pineTall' : r < 0.82 ? 'broadL' : r < 0.92 ? 'tropical' : 'ipe';
    prop(k, x, z, { y: terrainH(x, z) - 0.2, s: R(0.8, 1.35), ry: R(0, 6.28), far: true });
  }

  // ---------- junta tudo por material ----------
  const meshes = [];
  for (const { mat, solid, cast, geos } of parts.values()) {
    const g = mergeGeometries(geos, false);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = cast; mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    if (solid) { mesh.userData.solid = true; meshes.push(mesh); }
  }
  // caixas invisíveis (tiros/câmera): chão, madeira e pedra (cor da poeira do impacto)
  const dust = { ground: 0x7a6a45, wood: 0x8a6a45, rock: 0x9a968a };
  for (const [k, list] of Object.entries(proxies)) {
    if (!list.length) continue;
    const mat = new THREE.MeshBasicMaterial();
    mat.userData.dust = new THREE.Color(dust[k]);
    const mesh = new THREE.Mesh(mergeGeometries(list.map((g) => g.toNonIndexed()), false), mat);
    mesh.visible = false; mesh.matrixAutoUpdate = false;
    group.add(mesh); meshes.push(mesh);
  }

  // ---------- chão, água, vida ----------
  const footprints = colliders.filter((c) => c.max.x - c.min.x < 30 && c.max.z - c.min.z < 30 && c.min.y < 0.2);
  const blocked = (x, z, pad = 0.15) => footprints.some((c) => x > c.min.x - pad && x < c.max.x + pad && z > c.min.z - pad && z < c.max.z + pad)
    || noGrass.some(([nx, nz, w, d]) => Math.abs(x - nx) < w / 2 && Math.abs(z - nz) < d / 2);
  // galhos secos espalhados pelo chão
  seed = 61;
  for (let i = 0, n = [40, 90, 150][Q]; i < n; i++) {
    const x = R(-HALF, HALF), z = R(-HALF, HALF);
    if (blocked(x, z, 0.4) || Math.abs(z - streamZ(x)) < STREAM_W / 2 + 0.3) continue;
    const sc = R(1.6, 3.2);
    real.props.push({ k: 'branches', x, z, y: -0.03, ry: R(0, 6.28), sx: sc, sy: sc, sz: sc });
  }
  const mask = paintMask(real, footprints, noGrass);
  const state = { trees: null, removed: false };
  group.add(ground(mask, Q, aniso, state));
  group.add(water(Q));
  group.add(contactShadows(shadowSpots));
  group.add(mountains());
  if (flames.length) group.add(fire(flames));
  group.add(leaves(Q));
  group.add(motes(Q));
  // pedras: icosaedros deformados com textura triplanar (1 malha)
  const rockMesh = new THREE.Mesh(rockGeometry(real.rocks), rockMaterial(Q, aniso));
  rockMesh.castShadow = true; rockMesh.receiveShadow = true; rockMesh.matrixAutoUpdate = false; rockMesh.name = 'forest-rocks';
  group.add(rockMesh);
  // névoa da mata (mais fria/esverdeada); devolve a do jogo quando o mapa sai
  group.addEventListener('removed', () => { state.removed = true; state.restoreFog?.(); });

  // ---------- vegetação realista (assíncrono); se falhar, volta aos modelos low-poly ----------
  loadReal(group, real, nature, mask, Q, aniso, state).catch((e) => {
    console.warn('Floresta realista não carregou, usando modelos simples:', e);
    if (group.parent) {
      loadNature(nature.filter((p) => p.k !== 'rock' && p.k !== 'rockL'), group, Q);
      group.add(grass(mask, blocked, Q));
    }
  });

  return { colliders, meshes, spawns: SPAWNS, targetSpots: checkTargets(TARGETS, colliders), bounds: HALF };
}

// confere que a patrulha dos alvos não atravessa nada (diminui a amplitude se precisar)
function checkTargets(spots, colliders) {
  const hits = (x0, x1, z) => colliders.some((c) => c.max.y > 0.05 && c.min.y < 1.8 && x1 + 0.45 > c.min.x && x0 - 0.45 < c.max.x && z + 0.45 > c.min.z && z - 0.45 < c.max.z);
  return spots.map(([x, z, amp, spd]) => {
    let a = amp;
    while (a > 0 && hits(x - a, x + a, z)) a = Math.max(0, a - 0.5);
    if (hits(x, x, z)) console.warn('alvo dentro de colisão', x, z);
    return [x, z, a, a > 0 ? spd : 0];
  });
}

// ---------- máscara do chão: R = trilha, G = leito do riacho, B = mata (perto de árvores/pedras), A = obstáculo ----------
const MASK_W = 80, MASK_N = 256;
function paintMask(real, footprints = [], noGrass = []) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = MASK_N;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, MASK_N, MASK_N);
  g.globalCompositeOperation = 'lighter';
  const k = MASK_N / MASK_W;
  const blob = (x, z, r, rgb, a, mirror = true) => {
    for (const s of mirror ? [1, -1] : [1]) {
      const cx = (s * x / MASK_W + 0.5) * MASK_N, cz = (s * z / MASK_W + 0.5) * MASK_N;
      const gr = g.createRadialGradient(cx, cz, 0, cx, cz, r * k);
      gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(0.6, `rgba(${rgb},${a * 0.6})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(cx - r * k, cz - r * k, 2 * r * k, 2 * r * k);
    }
  };
  const path = (pts, r, a) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.7);
      for (let j = 0; j <= n; j++) {
        const t = j / n, w = 0.85 + 0.3 * Math.sin((x0 + z0 + j) * 1.7);
        blob(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, r * w, '255,0,0', a);
      }
    }
  };
  // trilhas (cada uma é espelhada pelo blob)
  path([[0, 33], [0, 27], [4.5, 19], [4.5, 11], [1.5, 5], [0, 3.4], [0, 0]], 1.6, 0.18);
  path([[-3, 29], [-10, 24], [-14, 18.5], [-15, 12], [-20, 6], [-22.5, 1.5], [-21, -3]], 1.4, 0.16);
  path([[4, 29], [12, 24], [17, 18], [22, 13], [22, 5], [20, 1]], 1.4, 0.16);
  path([[-7, 9], [-7, 3.2], [-2, 1], [0, 0]], 1.1, 0.14);
  blob(0, 30.5, 6, '255,0,0', 0.25);
  blob(-11.5, 29.5, 3.6, '255,0,0', 0.4);
  blob(-7, 5.5, 4.0, '255,0,0', 0.3);
  blob(-18, 17, 5.0, '255,0,0', 0.25);
  // leito do riacho
  for (let x = -40; x <= 40; x += 0.5) blob(x, streamZ(x), 2.7, '0,255,0', 0.12);
  // chão de mata (folhas/agulhas) em volta das árvores e pedras
  for (const t of real?.trees || []) if (Math.max(Math.abs(t.x), Math.abs(t.z)) < 42) blob(t.x, t.z, t.k.startsWith('bush') ? 3 : 6.5, '0,0,255', t.k.startsWith('bush') ? 0.25 : 0.4, false);
  for (const r of real?.rocks || []) if (Math.max(Math.abs(r.x), Math.abs(r.z)) < 42) blob(r.x, r.z, Math.max(r.w, r.d) * 0.9 + 1, '0,0,255', 0.3, false);
  const data = g.getImageData(0, 0, MASK_N, MASK_N).data;
  // A: obstáculos (sem grama embaixo de cercas, cabanas, ponte...)
  const px = (x) => Math.floor((x / MASK_W + 0.5) * MASK_N);
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  const rect = (x0, z0, x1, z1) => {
    for (let j = Math.max(0, px(z0)); j <= Math.min(MASK_N - 1, px(z1)); j++)
      for (let i = Math.max(0, px(x0)); i <= Math.min(MASK_N - 1, px(x1)); i++) data[(j * MASK_N + i) * 4 + 3] = 255;
  };
  for (const c of footprints) if (c.max.y > 0.12) rect(c.min.x - 0.1, c.min.z - 0.1, c.max.x + 0.1, c.max.z + 0.1);
  for (const [x, z, w, d] of noGrass) rect(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
  const at = (x, z) => {
    const i = Math.min(MASK_N - 1, Math.max(0, Math.floor((x / MASK_W + 0.5) * MASK_N)));
    const j = Math.min(MASK_N - 1, Math.max(0, Math.floor((z / MASK_W + 0.5) * MASK_N)));
    const o = (j * MASK_N + i) * 4;
    return [data[o] / 255, data[o + 1] / 255];
  };
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer.slice(0)), MASK_N, MASK_N, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, at };
}

// chão fotográfico (Poly Haven): grama rala, folhas/agulhas de mata, terra e trilha de cascalho,
// misturados por máscara + ruído em coordenadas do mundo (sem repetição visível). 1 draw call.
function ground(mask, Q, aniso, state) {
  const SIZE = 250, SEG = [56, 72, 90][Q];
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, terrainH(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  geo.deleteAttribute('uv');
  const T = (f, srgb) => loadTile(f, srgb, Q, aniso);
  const U = {
    tMeadow: { value: T('meadow.webp', true) }, tLeaves: { value: T('floor_leaves.webp', true) },
    tSoil: { value: T('floor_ground.webp', true) }, tTrail: { value: T('floor_trail.webp', true) },
    tMeadowN: { value: T('meadow_n.webp', false) }, tLeavesN: { value: T('floor_leaves_n.webp', false) },
    tSoilN: { value: T('floor_ground_n.webp', false) }, tTrailN: { value: T('floor_trail_n.webp', false) },
    uMask: { value: mask.tex },
  };
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97, metalness: 0 });
  mat.userData.dust = new THREE.Color(0x6e5f45);
  const NORM = Q > 0;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW; varying vec3 vGN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz; vGN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGW; varying vec3 vGN;
uniform sampler2D tMeadow, tLeaves, tSoil, tTrail, tMeadowN, tLeavesN, tSoilN, tTrailN, uMask;
float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }
vec4 gW; vec2 gUV, gUV2; float gB1, gB2;`)
      .replace('#include <map_fragment>', `
{
  vec2 p = vGW.xz;
  vec4 mk = texture2D(uMask, p / ${MASK_W.toFixed(1)} + 0.5);
  float n1 = gn(p * 0.045), n2 = gn(p * 0.17 + 7.0), n3 = gn(p * 0.6 + 3.0);
  float ring = max(abs(p.x), abs(p.y));
  float edge = smoothstep(29.0, 38.0, ring);
  float forest = smoothstep(0.32, 0.72, clamp(mk.b * 1.5 + edge + (n1 - 0.5) * 0.7 + (n3 - 0.5) * 0.15, 0.0, 1.0));
  float trail = smoothstep(0.2, 0.72, mk.r + (n2 - 0.5) * 0.4 + (n3 - 0.5) * 0.12);
  float wet = smoothstep(0.16, 0.5, mk.g + (n3 - 0.5) * 0.06);
  float soil = smoothstep(0.58, 0.82, n2 * 0.75 + n3 * 0.25) * (1.0 - trail) * (1.0 - forest * 0.5);
  gUV = p; gUV2 = mat2(0.8, -0.6, 0.6, 0.8) * p;
  gB1 = smoothstep(0.25, 0.75, n3); gB2 = smoothstep(0.3, 0.7, n2);
  vec3 meadow = mix(texture2D(tMeadow, gUV / 2.4).rgb, texture2D(tMeadow, gUV2 / 3.3 + 0.37).rgb, gB1);
  meadow *= mix(vec3(0.82, 0.98, 0.62), vec3(1.05, 1.0, 0.78), n1);
  vec3 leaves = mix(texture2D(tLeaves, gUV / 3.0).rgb, texture2D(tLeaves, gUV2 / 4.2 + 0.61).rgb, gB2);
  vec3 soilC = texture2D(tSoil, gUV / 2.8).rgb;
  vec3 trailC = texture2D(tTrail, gUV / 2.6).rgb;
  gW = vec4(1.0 - forest, forest, 0.0, 0.0);
  vec3 col = mix(meadow, leaves, forest);
  col = mix(col, soilC, soil * 0.8);   gW = mix(gW, vec4(0, 0, 1, 0), soil * 0.8);
  col = mix(col, trailC, trail);       gW = mix(gW, vec4(0, 0, 0, 1), trail);
  col = mix(col, trailC * vec3(0.42, 0.42, 0.38), wet); gW = mix(gW, vec4(0, 0, 0, 1), wet);
  // morros: chão de mata mais escuro; variação grande de tom
  float far = smoothstep(38.0, 80.0, ring);
  col = mix(col, leaves * vec3(0.7, 0.75, 0.62), far * 0.5);
  col *= 0.86 + 0.26 * n1;
  diffuseColor.rgb *= col;
  roughnessFactor = mix(0.97, 0.55, wet * 0.8);
}`)
      .replace('#include <roughnessmap_fragment>', '')
      .replace('float roughnessFactor = roughness;', '')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
${NORM ? `{
  vec3 tn = (texture2D(tMeadowN, gUV / 2.4).xyz * 2.0 - 1.0) * gW.x + (texture2D(tLeavesN, gUV / 3.0).xyz * 2.0 - 1.0) * gW.y
          + (texture2D(tSoilN, gUV / 2.8).xyz * 2.0 - 1.0) * gW.z + (texture2D(tTrailN, gUV / 2.6).xyz * 2.0 - 1.0) * gW.w;
  vec3 wn = normalize(normalize(vGN) + vec3(tn.x, 0.0, tn.y) * 0.9);
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
}` : ''}`);
    // roughnessFactor é declarado antes do mapa
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'void main() {\n  float roughnessFactor = roughness;');
  };
  mat.customProgramCacheKey = () => 'forest-ground-real' + Q;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.name = 'forest-ground';
  // relógio do vento, LOD das árvores, névoa da mata
  const FOG = new THREE.Color(0x9fae9e);
  let saved = null;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    tick();
    if (state.removed) return;
    if (scene.fog && scene.fog.isFog) {
      if (!saved) {
        saved = { c: scene.fog.color.clone(), n: scene.fog.near, f: scene.fog.far, fog: scene.fog };
        state.restoreFog = () => { saved.fog.color.copy(saved.c); saved.fog.near = saved.n; saved.fog.far = saved.f; };
      }
      scene.fog.color.copy(FOG); scene.fog.near = 24; scene.fog.far = 185;
    }
    if (state.trees) {
      if (camera.isPerspectiveCamera) state.trees.update(camera);
      state.trees.bake(renderer, scene);
    }
  };
  return mesh;
}

// água do riacho: ondas por ruído (normal procedural), reflexo do céu com Fresnel, fundo visível no raso, espuma nas margens
function water(Q) {
  const pts = [], idx = [];
  const W = STREAM_W / 2 + 0.35;
  let n = 0;
  for (let x = -HALF - 3; x <= HALF + 3.01; x += 0.5) {
    const z = streamZ(x);
    pts.push(x, 0.06, z - W, x, 0.06, z + W);
    if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    n++;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0, transparent: true, depthWrite: false, envMapIntensity: 0.38 });
  mat.userData.dust = new THREE.Color(0xc8dde0);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWW; uniform float uTime;
${STREAM_GLSL}
float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float wn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(wh(i),wh(i+vec2(1,0)),f.x), mix(wh(i+vec2(0,1)),wh(i+vec2(1,1)),f.x), f.y); }
float wH(vec2 p){
  vec2 fl = vec2(-uTime * 0.55, 0.0);
  return wn(p * vec2(1.3, 2.2) + fl) * 0.55 + wn(p * vec2(3.1, 4.6) + fl * 1.9 + vec2(0.0, uTime * 0.2)) * 0.3
       + wn(p * 8.0 + fl * 3.1 + vec2(uTime * 0.3, 0.0)) * 0.15;
}
float wAcross, wEdge;`)
      .replace('#include <map_fragment>', `
wAcross = abs(vWW.z - streamZ(vWW.x)) / ${(STREAM_W / 2).toFixed(2)};
wEdge = smoothstep(0.55, 1.05, wAcross);
float foam = smoothstep(0.75, 1.0, wAcross) * smoothstep(0.42, 0.75, wn(vWW.xz * vec2(1.4, 3.0) + vec2(-uTime * 0.6, 0.0)) * 0.7 + wn(vWW.xz * 7.0 - uTime) * 0.3);
vec3 deep = vec3(0.02, 0.035, 0.03), shallow = vec3(0.09, 0.11, 0.08);
diffuseColor.rgb = mix(deep, shallow, wEdge) + foam * vec3(0.35);
diffuseColor.a = mix(0.78, 0.2, wEdge) + foam * 0.35;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float e = 0.06;
  vec2 p = vWW.xz;
  float h0 = wH(p), hx = wH(p + vec2(e, 0.0)), hz = wH(p + vec2(0.0, e));
  float k = mix(0.55, 0.25, wEdge);
  vec3 wN = normalize(vec3(-(hx - h0) / e * k, 1.0, -(hz - h0) / e * k));
  normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
}`)
      .replace('#include <opaque_fragment>', `
{
  float NdV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float fr = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  diffuseColor.a = mix(diffuseColor.a, 1.0, fr * 0.75);
  diffuseColor.a *= 1.0 - smoothstep(1.02, 1.22, wAcross);
}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'forest-water-real';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = Q > 0;
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.name = 'forest-water';
  return mesh;
}

// grama, samambaias, folhas/pinhas no chão e juncos (depois que os modelos carregam)
async function loadReal(group, real, nature, mask, Q, aniso, state) {
  // em paralelo: os modelos do chão carregam enquanto as árvores são geradas
  const propsP = buildProps(group, real.props, Q, aniso);
  const coverP = coverGeos();
  const trees = await buildTrees(group, real.trees, Q, aniso, uTime);
  if (!trees || !group.parent) return;
  state.trees = trees;
  const G = await coverP;
  await propsP;
  if (!group.parent) return;
  const ZONE = {
    grass: '(1.0 - smoothstep(0.12, 0.5, gMk.r)) * (1.0 - smoothstep(0.08, 0.3, gMk.g)) * (1.0 - gMk.a) * (1.0 - 0.8 * smoothstep(0.25, 0.85, gMk.b)) * 0.97',
    fern: '(smoothstep(0.12, 0.65, gMk.b) * 0.75 + smoothstep(28.0, 33.5, max(abs(gWp.x), abs(gWp.y))) * 0.7) * (1.0 - smoothstep(0.1, 0.4, gMk.r)) * (1.0 - smoothstep(0.05, 0.25, gMk.g)) * (1.0 - gMk.a)',
    litter: '(1.0 - smoothstep(0.05, 0.25, gMk.g)) * (1.0 - gMk.a) * (0.35 + 0.5 * gMk.b)',
  };
  const common = { mask: mask.tex, maskW: MASK_W, half: HALF + 1.2 };
  const grassM = groundCover('grass', {
    ...common, count: [600, 1600, 3200][Q], tile: [16, 22, 28][Q], fadeNear: [5, 7.5, 10][Q], fadeFar: [7.6, 10.6, 13.6][Q],
    geo: (Q >= 2 ? G.grassC : G.grassD).clone(), mat: coverMaterial(Q, aniso, uTime, 'grass'), seed: 77, sMin: 1.7, sMax: 2.7, zone: ZONE.grass,
  });
  const fernM = groundCover('fern', {
    ...common, count: [180, 420, 800][Q], tile: [30, 36, 44][Q], fadeNear: [10, 14, 18][Q], fadeFar: [14, 17.5, 21.5][Q],
    geo: G.fernA.clone(), mat: coverMaterial(Q, aniso, uTime, 'fern', 'ground_cover', 0.5), seed: 91, sMin: 2.2, sMax: 3.4, zone: ZONE.fern,
  });
  for (const m of [grassM, fernM]) { m.receiveShadow = Q > 0; group.add(m); }
  if (Q > 0) {
    const quad = new THREE.PlaneGeometry(0.75, 0.75).rotateX(-Math.PI / 2).translate(0, 0.02, 0);
    const lit = groundCover('litter', {
      ...common, count: [0, 500, 1100][Q], tile: 24, fadeNear: 8, fadeFar: 11.5,
      geo: quad, mat: coverMaterial(Q, aniso, uTime, 'litter', 'pine_cover', 0), seed: 5, sMin: 0.8, sMax: 1.4, zone: ZONE.litter,
    });
    lit.receiveShadow = true;
    group.add(lit);
  }
  // juncos/capim alto nas margens do riacho
  if (real.reeds.length) {
    const m = new THREE.InstancedMesh(G.grassB.clone(), coverMaterial(Q, aniso, uTime, 'reeds', 'ground_cover', 1.2), real.reeds.length * 2);
    let i = 0;
    for (const [x, z, s] of real.reeds) for (let j = 0; j < 2; j++) {
      _e.set(0, hash(x + j, z) * 6.28, 0); _q.setFromEuler(_e);
      const sc = (2.4 + hash(z, x + j) * 1.2) * s;
      _m.compose(_p.set(x + (j - 0.5) * 0.5, 0, z + hash(x, j) * 0.4 - 0.2), _q, _s.set(sc, sc * 1.9, sc));
      m.setMatrixAt(i++, _m);
    }
    m.receiveShadow = Q > 0; m.matrixAutoUpdate = false; m.name = 'forest-reeds';
    m.computeBoundingSphere();
    group.add(m);
  }
  // barracas: modelo simples com cores sóbrias
  loadNature(nature.filter((p) => p.k === 'tent'), group, Q);
}

// tufos de grama instanciados balançando ao vento
function grass(mask, blocked, Q) {
  // 3 lâminas por tufo, cada uma com 2 segmentos (curva)
  const P = [], C = [], N = [];
  const base = new THREE.Color(0x2a7d1e), mid = new THREE.Color(0x58b832), tip = new THREE.Color(0xc6ef62);
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI + 0.3, ca = Math.cos(a), sa = Math.sin(a);
    const lean = 0.12 * (b - 1), w = 0.06;
    const v = (u, y, bend) => [ca * u + lean * y * sa + bend, y, sa * u - lean * y * ca];
    const p0 = v(-w, 0, 0), p1 = v(w, 0, 0), p2 = v(-w * 0.6, 0.5, 0.05), p3 = v(w * 0.6, 0.5, 0.05), p4 = v(0, 1, 0.16);
    const tri = (a1, a2, a3, c1, c2, c3) => { P.push(...a1, ...a2, ...a3); for (const c of [c1, c2, c3]) C.push(c.r, c.g, c.b); };
    tri(p0, p1, p2, base, base, mid); tri(p1, p3, p2, base, mid, mid); tri(p2, p3, p4, mid, mid, tip);
  }
  for (let i = 0; i < P.length / 3; i++) N.push(0, 1, 0);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  const count = [1500, 3800, 9000][Q];
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  windPatch(mat, 'grass', `
vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
float wv = sin(uTime * 1.9 + ip.x * 0.35 + ip.z * 0.22) * 0.65 + sin(uTime * 3.4 + ip.x * 1.3 + ip.z * 0.7) * 0.35;
transformed.x += wv * 0.16 * position.y * position.y;
transformed.z += wv * 0.08 * position.y * position.y;`);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  let n = 0, tries = 0, seed = 77;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const col = new THREE.Color();
  while (n < count && tries++ < count * 6) {
    const x = (rnd() * 2 - 1) * (HALF + 0.8), z = (rnd() * 2 - 1) * (HALF + 0.8);
    const [dirt, wet] = mask.at(x, z);
    if (wet > 0.3) continue;
    const dens = vnoise(x * 0.18, z * 0.18);
    if (rnd() > (1 - dirt * 0.9) * (0.35 + dens)) continue;
    if (blocked(x, z)) continue;
    const h = (0.22 + rnd() * 0.22) * (0.75 + dens * 0.5) * (1 - dirt * 0.5);
    const w = 0.8 + rnd() * 0.6;
    _e.set(0, rnd() * 6.28, 0); _q.setFromEuler(_e);
    _m.compose(_p.set(x, 0, z), _q, _s.set(w, h, w));
    mesh.setMatrixAt(n, _m);
    const yel = vnoise(x * 0.07 + 3, z * 0.07);
    col.setRGB(1, 1, 1).lerp(_c.setRGB(1.25, 1.1, 0.55), yel * 0.7).multiplyScalar(0.85 + rnd() * 0.3);
    mesh.setColorAt(n, col);
    n++;
  }
  mesh.count = n;
  mesh.castShadow = false;
  mesh.receiveShadow = Q > 0;
  mesh.computeBoundingSphere();
  return mesh;
}

// flores em manchas (pétalas coloridas por instância, caule verde)
function flowers(mask, blocked, Q) {
  const P = [], C = [], T = [];
  const stem = new THREE.Color(0x3d8a2a), center = new THREE.Color(0xffd23a), white = new THREE.Color(0xffffff);
  const add = (p, c, t) => { P.push(...p); C.push(c.r, c.g, c.b); T.push(t); };
  for (const [ox, oz, hh] of [[0, 0, 0.32], [0.12, 0.07, 0.24], [-0.08, 0.1, 0.2]]) {
    add([ox - 0.012, 0, oz], stem, 0); add([ox + 0.012, 0, oz], stem, 0); add([ox, hh, oz], stem, 0);
    const r = 0.075;
    for (let i = 0; i < 5; i++) {
      const a0 = (i / 5) * Math.PI * 2, a1 = ((i + 1) / 5) * Math.PI * 2;
      add([ox, hh + 0.01, oz], center, 0);
      add([ox + Math.cos(a1) * r, hh, oz + Math.sin(a1) * r], white, 1);
      add([ox + Math.cos(a0) * r, hh, oz + Math.sin(a0) * r], white, 1);
    }
  }
  const N = new Array(P.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  geo.setAttribute('aTint', new THREE.Float32BufferAttribute(T, 1));
  const count = [160, 420, 900][Q];
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  windPatch(mat, 'flower', `
vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
float wv = sin(uTime * 2.1 + ip.x * 0.4 + ip.z * 0.3);
transformed.x += wv * 0.25 * position.y * position.y;`, true);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const PAL = [0xff3d6e, 0xffd23a, 0xb06bff, 0xffffff, 0xff8a2a, 0x4aa8ff, 0xff7ad0].map((h) => new THREE.Color(h));
  let seed = 991, n = 0;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const patches = [];
  for (let i = 0; i < 26; i++) patches.push([(rnd() * 2 - 1) * 33, (rnd() * 2 - 1) * 33, PAL[Math.floor(rnd() * PAL.length)], 1.5 + rnd() * 3]);
  let tries = 0;
  while (n < count && tries++ < count * 8) {
    const [px, pz, c, r] = patches[Math.floor(rnd() * patches.length)];
    const a = rnd() * 6.28, d = Math.sqrt(rnd()) * r;
    const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d;
    if (Math.abs(x) > HALF || Math.abs(z) > HALF) continue;
    const [dirt, wet] = mask.at(x, z);
    if (wet > 0.25 || dirt > 0.45 || blocked(x, z)) continue;
    _e.set(0, rnd() * 6.28, 0); _q.setFromEuler(_e);
    const s = 0.8 + rnd() * 0.7;
    _m.compose(_p.set(x, 0, z), _q, _s.set(s, s, s));
    mesh.setMatrixAt(n, _m);
    mesh.setColorAt(n, rnd() < 0.15 ? PAL[Math.floor(rnd() * PAL.length)] : c);
    n++;
  }
  mesh.count = n;
  mesh.receiveShadow = Q > 0;
  mesh.computeBoundingSphere();
  return mesh;
}

// remendo de vento para materiais (vertex shader). tint: pétalas recebem a cor da instância
function windPatch(mat, key, code, tint = false) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;${tint ? '\nattribute float aTint;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${code}`);
    if (tint) sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', 'vColor = color * mix(vec3(1.0), instanceColor, aTint);');
    // folhas finas: os dois lados recebem a mesma luz (normal para cima)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  mat.customProgramCacheKey = () => 'forest-' + key;
}

// folhas caindo (1 draw call)
function leaves(Q) {
  const count = [25, 60, 110][Q];
  const P = new Float32Array(count * 3), S = new Float32Array(count * 4);
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // folhas secas e agulhas (tons reais, apagados)
  const PAL = [[0.36, 0.24, 0.11], [0.5, 0.36, 0.16], [0.3, 0.32, 0.13], [0.44, 0.2, 0.09], [0.58, 0.46, 0.22]];
  const C = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    P[i * 3] = (rnd() * 2 - 1) * 34; P[i * 3 + 1] = 0; P[i * 3 + 2] = (rnd() * 2 - 1) * 34;
    S[i * 4] = rnd() * 100; S[i * 4 + 1] = 0.35 + rnd() * 0.5; S[i * 4 + 2] = 6 + rnd() * 5; S[i * 4 + 3] = rnd() * 6.28;
    const c = PAL[Math.floor(rnd() * PAL.length)];
    C.set(c, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(S, 4));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, 0), 60);
  const uScale = { value: 300 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime, uScale },
    vertexShader: `
attribute vec4 aSeed; attribute vec3 color; uniform float uTime; uniform float uScale;
varying vec3 vC; varying float vRot;
void main(){
  float t = uTime * aSeed.y + aSeed.x;
  float h = aSeed.z;
  vec3 p = position;
  p.y = h - mod(t, h);
  p.x += sin(t * 1.3 + aSeed.w) * 1.2;
  p.z += cos(t * 0.9 + aSeed.w) * 1.0;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(0.11 * uScale / -mv.z, 1.0, 22.0);
  vC = color; vRot = t * 3.0 + aSeed.w;
}`,
    fragmentShader: `
varying vec3 vC; varying float vRot;
void main(){
  vec2 q = gl_PointCoord - 0.5;
  float c = cos(vRot), s = sin(vRot);
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  q.x *= 1.9;
  if (dot(q, q) > 0.2) discard;
  gl_FragColor = vec4(vC * (0.75 + 0.5 * (0.5 - q.y)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.onBeforeRender = (renderer, _sc, cam) => {
    const h = renderer.getDrawingBufferSize(_v2).y;
    uScale.value = h * 0.5 / Math.tan(THREE.MathUtils.degToRad((cam.fov || 70) / 2));
  };
  return pts;
}

// poeira/pólen flutuando na luz (pontinhos claros, aditivos; 1 draw call)
function motes(Q) {
  const count = [0, 160, 320][Q];
  const P = new Float32Array(Math.max(1, count) * 3), S = new Float32Array(Math.max(1, count) * 4);
  let seed = 999;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    P[i * 3] = (rnd() * 2 - 1) * 34; P[i * 3 + 1] = 0.4 + rnd() * 5; P[i * 3 + 2] = (rnd() * 2 - 1) * 34;
    S[i * 4] = rnd() * 100; S[i * 4 + 1] = 0.1 + rnd() * 0.25; S[i * 4 + 2] = 0.5 + rnd(); S[i * 4 + 3] = rnd() * 6.28;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(S, 4));
  geo.setDrawRange(0, count);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 60);
  const uScale = { value: 300 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime, uScale },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
attribute vec4 aSeed; uniform float uTime; uniform float uScale; varying float vA;
void main(){
  float t = uTime * aSeed.y + aSeed.x;
  vec3 p = position;
  p.x += sin(t * 0.7 + aSeed.w) * 1.5; p.z += cos(t * 0.5 + aSeed.w) * 1.5; p.y += sin(t * 0.9) * 0.6;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  gl_PointSize = clamp(0.035 * aSeed.z * uScale / d, 1.0, 6.0);
  vA = (0.5 + 0.5 * sin(t * 3.0 + aSeed.w)) * smoothstep(22.0, 6.0, d) * smoothstep(0.5, 2.0, d);
}`,
    fragmentShader: `
varying float vA;
void main(){
  vec2 q = gl_PointCoord - 0.5;
  float a = smoothstep(0.25, 0.0, dot(q, q)) * vA * 0.55;
  gl_FragColor = vec4(vec3(1.0, 0.93, 0.75) * a, a);
}`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.visible = count > 0;
  pts.name = 'forest-motes';
  pts.onBeforeRender = (renderer, _sc, cam) => {
    const h = renderer.getDrawingBufferSize(_v2).y;
    uScale.value = h * 0.5 / Math.tan(THREE.MathUtils.degToRad((cam.fov || 70) / 2));
  };
  return pts;
}

// chama da fogueira (brilha e tremula pelo shader)
function fire(list) {
  const geos = [];
  for (const [x, z] of list) {
    for (const [r, h, col, oy] of [[0.32, 0.95, 0xff5a10, 0], [0.2, 0.7, 0xffb020, 0.02], [0.1, 0.45, 0xfff08a, 0.04]]) {
      for (let k = 0; k < 2; k++) {
        const g = new THREE.ConeGeometry(r, h, 6, 1, true).toNonIndexed();
        g.rotateY(k * 0.5).translate(x + (k ? 0.08 : -0.05), 0.12 + h / 2 + oy, z + (k ? -0.06 : 0.05));
        const c = new THREE.Color(col).multiplyScalar(2.2);
        const arr = new Float32Array(g.attributes.position.count * 3);
        for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        g.deleteAttribute('uv'); g.deleteAttribute('normal');
        geos.push(g);
      }
    }
  }
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false });
  windPatch(mat, 'fire', `
float hy = max(position.y - 0.12, 0.0);
float fl = 0.8 + 0.3 * sin(uTime * 13.0 + position.x * 9.0) + 0.15 * sin(uTime * 23.0 + position.z * 7.0);
transformed.y = 0.12 + hy * fl;
transformed.x += sin(uTime * 7.0 + position.z * 5.0) * hy * 0.12;`);
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// montanhas ao longe (silhueta, 1 draw call)
function mountains() {
  const geos = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // serras cobertas de mata, azuladas pela distância (sem neve, sombreamento suave)
  const low = new THREE.Color(0x26321f), high = new THREE.Color(0x3a4a3c), snow = new THREE.Color(0x3a4a3c);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + rnd() * 0.2;
    const r = 150 + rnd() * 40, h = 16 + rnd() * 22, rad = 55 + rnd() * 35;
    const g = new THREE.ConeGeometry(rad, h, 14, 5);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v) + h / 2, k = y / h;
      const jx = Math.sin(pos.getX(v) * 0.3 + i) * rad * 0.08 * (1 - k), jz = Math.cos(pos.getZ(v) * 0.3 + i) * rad * 0.08 * (1 - k);
      pos.setXYZ(v, pos.getX(v) + jx, y - 4, pos.getZ(v) + jz);
      const c = _c.copy(low).lerp(high, Math.min(1, k * 1.3));
      if (h > 62 && k > 0.8) c.copy(snow);
      col.set([c.r, c.g, c.b], v * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    g.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
    geos.push(g);
  }
  const g = mergeGeometries(geos);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function radialTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.55, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// sombras de contato no chão (1 draw call)
function contactShadows(spots) {
  const mat = new THREE.MeshBasicMaterial({ map: radialTex(), transparent: true, depthWrite: false, color: 0x0a1a05, fog: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAlpha; varying float vA;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = aAlpha;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;')
      .replace('#include <map_fragment>', 'diffuseColor.a *= texture2D(map, vMapUv).a * vA;');
  };
  mat.customProgramCacheKey = () => 'forest-contact';
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const alpha = new Float32Array(spots.length);
  spots.forEach(([x, z, w, d, a], i) => {
    _m.compose(_p.set(x, 0.015, z), _q.identity(), _s.set(w * 1.25, 1, d * 1.25));
    mesh.setMatrixAt(i, _m);
    alpha[i] = a;
  });
  geo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alpha, 1));
  mesh.renderOrder = 1;
  mesh.computeBoundingSphere();
  return mesh;
}

// ---------- modelos: carrega, "assa" cores nos vértices e junta tudo em 2 malhas ----------
let loader = null;
const MOSS = new THREE.Color(0x4f9a2a);
const baked = new Map();     // cache entre trocas de mapa: tipo -> {pos, nor, col, box, n}

function bakeObject(root, boost, moss = false) {
  root.updateMatrixWorld(true);
  const P = [], N = [], C = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ca = g.attributes.color;
    const mc = o.material?.color || new THREE.Color(1, 1, 1);
    _nm.getNormalMatrix(o.matrixWorld);
    const n = g.index ? g.index.count : pa.count;
    for (let i = 0; i < n; i++) {
      const j = g.index ? g.index.getX(i) : i;
      _v.fromBufferAttribute(pa, j).applyMatrix4(o.matrixWorld);
      P.push(_v.x, _v.y, _v.z);
      if (na) _n.fromBufferAttribute(na, j).applyMatrix3(_nm).normalize(); else _n.set(0, 1, 0);
      N.push(_n.x, _n.y, _n.z);
      _c.copy(mc);
      if (ca) _c.multiply(new THREE.Color(ca.getX(j), ca.getY(j), ca.getZ(j)));
      // musgo verde no topo das pedras
      if (moss && _n.y > 0.5) _c.lerp(MOSS, Math.min(1, (_n.y - 0.5) * 2.2) * 0.75);
      C.push(_c.r, _c.g, _c.b);
    }
  });
  return finishBake(new Float32Array(P), new Float32Array(N), new Float32Array(C), boost);
}

function finishBake(pos, nor, col, [sat, lum] = BOOST.default) {
  // realce cartoon (em sRGB)
  for (let i = 0; i < col.length; i += 3) {
    _c.setRGB(col[i], col[i + 1], col[i + 2]).convertLinearToSRGB();
    _c.getHSL(_hsl);
    _c.setHSL(_hsl.h, Math.min(1, _hsl.s * sat), Math.min(0.92, _hsl.l * lum)).convertSRGBToLinear();
    col[i] = _c.r; col[i + 1] = _c.g; col[i + 2] = _c.b;
  }
  const box = new THREE.Box3();
  for (let i = 0; i < pos.length; i += 3) box.expandByPoint(_v.set(pos[i], pos[i + 1], pos[i + 2]));
  return { pos, nor, col, box, n: pos.length / 3 };
}

// geometrias procedurais (troncos, tocos) e reservas se um modelo não carregar
function geoBake(geos, boost = [1, 1]) {
  const g = mergeGeometries(geos.map((x) => { const y = x.index ? x.toNonIndexed() : x; y.deleteAttribute('uv'); return y; }));
  return finishBake(g.attributes.position.array, g.attributes.normal.array, g.attributes.color.array, boost);
}
function colored(g, hex, hexCaps) {
  g = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex), c2 = new THREE.Color(hexCaps ?? hex);
  const arr = new Float32Array(g.attributes.position.count * 3);
  const capStart = g.groups?.[1]?.start ?? Infinity;
  for (let i = 0; i < g.attributes.position.count; i++) {
    const cc = i >= capStart ? c2 : c;
    arr[i * 3] = cc.r; arr[i * 3 + 1] = cc.g; arr[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function procedural(k) {
  switch (k) {
    case 'log': { // cilindro ao longo de X, comprimento 1, raio 1, base em y=0
      const g = colored(new THREE.CylinderGeometry(1, 1, 1, 9, 1), 0x8a5530, 0xf0c98a);
      g.rotateZ(Math.PI / 2).translate(0, 1, 0);
      return geoBake([g], [1.1, 1]);
    }
    case 'stump': return geoBake([colored(new THREE.CylinderGeometry(0.85, 1, 1, 9, 1), 0x8a5530, 0xf0c98a).translate(0, 0.5, 0)], [1.1, 1]);
    case 'pine': case 'pineTall':
      return geoBake([colored(new THREE.CylinderGeometry(0.2, 0.3, 2, 6), 0x7a4a2a).translate(0, 1, 0),
        colored(new THREE.ConeGeometry(2.6, 5, 7), 0x2f8f3a).translate(0, 4.5, 0), colored(new THREE.ConeGeometry(2, 4, 7), 0x3aa845).translate(0, 7, 0)]);
    case 'rock': case 'rockL': {
      const g = colored(new THREE.DodecahedronGeometry(1, 0), 0x9a978e); g.scale(k === 'rock' ? 0.9 : 2.2, k === 'rock' ? 0.7 : 1.4, k === 'rock' ? 0.7 : 1.8);
      return geoBake([g]);
    }
    case 'bush': case 'bushDark': return geoBake([colored(new THREE.IcosahedronGeometry(0.8, 0), k === 'bush' ? 0x4cae3a : 0x2f7d2e).scale(1.2, 0.8, 1).translate(0, 0.5, 0)]);
    case 'reeds': return geoBake([colored(new THREE.BoxGeometry(0.05, 1.6, 0.05), 0x5c9a32).translate(0, 0.8, 0), colored(new THREE.BoxGeometry(0.05, 1.3, 0.05), 0x5c9a32).translate(0.15, 0.65, 0.05)]);
    case 'tent': return geoBake([colored(new THREE.ConeGeometry(1.3, 1.6, 4), 0xe0484a).rotateY(Math.PI / 4).translate(0, 0.8, 0)]);
    case 'dead': return geoBake([colored(new THREE.CylinderGeometry(0.12, 0.25, 4.5, 6), 0x7a5a40).translate(0, 2.25, 0)]);
    default: // árvore de copa redonda
      return geoBake([colored(new THREE.CylinderGeometry(0.18, 0.28, 3.5, 6), 0x7a4a2a).translate(0, 1.75, 0),
        colored(new THREE.IcosahedronGeometry(2.2, 0), 0x46b03a).translate(0, 5, 0)]);
  }
}

async function getBaked(k) {
  if (baked.has(k)) return baked.get(k);
  let b;
  if (!MODELS[k]) b = procedural(k);
  else {
    try {
      if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder); }
      const gltf = await loader.loadAsync(MODEL_URL + MODELS[k] + '.glb');
      b = bakeObject(gltf.scene, BOOST[k] || BOOST.default, k === 'rock' || k === 'rockL');
    } catch (e) {
      console.warn('Modelo da floresta não carregou, usando reserva:', k, e);
      b = procedural(k);
    }
  }
  baked.set(k, b);
  return b;
}

// junta as instâncias numa geometria só (posição, normal, cor e "aSway" = quanto balança)
function assemble(list) {
  let total = 0;
  for (const p of list) total += baked.get(p.k).n;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3), sway = new Float32Array(total);
  let o = 0;
  for (const p of list) {
    const b = baked.get(p.k);
    let { sx, sy, sz, x, z } = p;
    const ry = p.ry;
    if (p.fit) {
      // estica o modelo para caber na caixa pedida (giros de 90°: troca largura/profundidade)
      const quarter = Math.abs(Math.round(ry / (Math.PI / 2))) % 2 === 1;
      const [fw, fh, fd] = quarter ? [p.fit[2], p.fit[1], p.fit[0]] : p.fit;
      const bw = b.box.max.x - b.box.min.x, bd = b.box.max.z - b.box.min.z;
      sx = fw / bw; sz = fd / bd; sy = fh / Math.max(0.1, b.box.max.y);
      const cx = (b.box.max.x + b.box.min.x) / 2 * sx, cz = (b.box.max.z + b.box.min.z) / 2 * sz;
      const c = Math.cos(ry), s = Math.sin(ry);
      x -= cx * c + cz * s; z -= -cx * s + cz * c;
    }
    _e.set(0, ry, 0); _q.setFromEuler(_e);
    _m.compose(_p.set(x, p.y, z), _q, _s.set(sx, sy, sz));
    _nm.getNormalMatrix(_m);
    const H = Math.max(0.5, b.box.max.y);
    for (let i = 0; i < b.n; i++, o++) {
      _v.set(b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]);
      const ly = _v.y;
      _v.applyMatrix4(_m);
      pos[o * 3] = _v.x; pos[o * 3 + 1] = _v.y; pos[o * 3 + 2] = _v.z;
      _n.set(b.nor[i * 3], b.nor[i * 3 + 1], b.nor[i * 3 + 2]).applyMatrix3(_nm).normalize();
      nor[o * 3] = _n.x; nor[o * 3 + 1] = _n.y; nor[o * 3 + 2] = _n.z;
      col[o * 3] = b.col[i * 3]; col[o * 3 + 1] = b.col[i * 3 + 1]; col[o * 3 + 2] = b.col[i * 3 + 2];
      const k = Math.max(0, (ly / H - 0.3) / 0.7);
      sway[o] = p.sway * k * k * Math.min(1.6, sy * H / 6 + 0.4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  g.computeBoundingSphere();
  return g;
}

const WIND_VS = `
float ph = position.x * 0.21 + position.z * 0.17;
transformed.x += (sin(uTime * 1.5 + ph) + 0.35 * sin(uTime * 3.7 + ph * 2.3)) * aSway * 0.16;
transformed.z += cos(uTime * 1.2 + ph * 1.3) * aSway * 0.10;`;
function natureMat(key, depth = false) {
  const m = depth ? new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; attribute float aSway;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + WIND_VS);
  };
  m.customProgramCacheKey = () => 'forest-nature-' + key;
  return m;
}

async function loadNature(list, group) {
  const kinds = [...new Set(list.map((p) => p.k))];
  await Promise.all(kinds.map(getBaked));
  if (!group.parent) return;      // mapa já foi trocado
  for (const far of [false, true]) {
    const sub = list.filter((p) => p.far === far);
    if (!sub.length) continue;
    const mesh = new THREE.Mesh(assemble(sub), natureMat(far ? 'far' : 'near'));
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = !far;
    mesh.receiveShadow = !far;
    if (!far) mesh.customDepthMaterial = natureMat('depth', true);
    mesh.name = far ? 'forest-far' : 'forest-near';
    group.add(mesh);
  }
}
