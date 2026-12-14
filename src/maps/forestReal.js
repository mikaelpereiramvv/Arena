import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Floresta "realista": árvores, samambaias, grama e troncos escaneados da cena "Pine Forest" do Poly Haven (CC0,
// via BabylonJS/Assets), recortados e comprimidos offline (meshopt) em assets/models/forest-real.
// Texturas em atlas (webp) em assets/textures/forest-real. Tudo instanciado (BatchedMesh / InstancedMesh).

const MODEL = './assets/models/forest-real/';
const TEX = './assets/textures/forest-real/';

const PROP_TILE = { log: [0, 0], stump: [0.5, 0], roots: [0, 0.5], branches: [0.5, 0.5] };
const COVER_TILE = { grass: [0, 0], fern: [0.5, 0] };                            // atlas 2x1

export const uWind = { value: 1 };
// agulhas finas somem nos mipmaps com alphaTest: aumenta o alfa conforme o nível de mip (truque do Ben Golus)
const ALPHA_MIP = `
#ifdef USE_MAP
{ vec2 dx = dFdx(vMapUv * MAP_SIZE), dy = dFdy(vMapUv * MAP_SIZE);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  diffuseColor.a *= 1.0 + lod * ALPHA_MIP_K; }
#endif`;
function alphaMip(sh, size, k = 0.5) {
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\n#define MAP_SIZE vec2(${size[0].toFixed(1)}, ${size[1].toFixed(1)})\n#define ALPHA_MIP_K ${k.toFixed(2)}`)
    .replace('#include <alphatest_fragment>', ALPHA_MIP + '\n#include <alphatest_fragment>');
}


const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
const _nm = new THREE.Matrix3();
const _c = new THREE.Color(), _c2 = new THREE.Color(), _w = new THREE.Color(1, 1, 1);

// ---------- carga ----------
let gltfLoader = null;
const geoCache = new Map();     // arquivo -> { [materialName]: BufferGeometry (float, mundo do modelo) }
const texCache = new Map();
const texLoader = new THREE.TextureLoader();

function loadTex(file, srgb = true, aniso = 4) {
  const key = file + aniso;
  if (texCache.has(key)) return texCache.get(key);
  const t = texLoader.load(TEX + file);
  t.flipY = false;                       // UVs no padrão glTF
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}
// texturas de chão/rocha (repetem; v invertido não importa)
function loadTile(file, srgb, Q, aniso) {
  return loadTex((Q >= 2 ? '1024/' : '') + file, srgb, aniso);
}

async function loadModel(file) {
  if (geoCache.has(file)) return geoCache.get(file);
  if (!gltfLoader) { gltfLoader = new GLTFLoader(); gltfLoader.setMeshoptDecoder(MeshoptDecoder); }
  const gltf = await gltfLoader.loadAsync(MODEL + file + '.glb');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const out = {};
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
    const n = pa.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
    _nm.getNormalMatrix(o.matrixWorld);
    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld);
      P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
      _n.fromBufferAttribute(na, i).applyMatrix3(_nm).normalize();
      N[i * 3] = _n.x; N[i * 3 + 1] = _n.y; N[i * 3 + 2] = _n.z;
      if (ua) { U[i * 2] = ua.getX(i); U[i * 2 + 1] = ua.getY(i); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    geo.setIndex(Array.from(g.index.array));
    out[o.material.name] = compact(geo);
  });
  geoCache.set(file, out);
  return out;
}

// remove vértices não usados pelo índice
function compact(geo, tris = Infinity) {
  const idx = geo.index.array;
  const cnt = Number.isFinite(tris) ? Math.min(idx.length, Math.floor(tris) * 3) : idx.length;
  const map = new Int32Array(geo.attributes.position.count).fill(-1);
  const order = [];
  const ni = new Uint32Array(cnt);
  for (let i = 0; i < cnt; i++) {
    const v = idx[i];
    if (map[v] < 0) { map[v] = order.length; order.push(v); }
    ni[i] = map[v];
  }
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(geo.attributes)) {
    const s = a.itemSize, arr = new Float32Array(order.length * s);
    for (let i = 0; i < order.length; i++) for (let c = 0; c < s; c++) arr[i * s + c] = a.array[order[i] * s + c];
    g.setAttribute(k, new THREE.BufferAttribute(arr, s));
  }
  g.setIndex(new THREE.BufferAttribute(order.length > 65535 ? ni : new Uint16Array(ni), 1));
  return g;
}

// joga as UVs para um quadrante do atlas
function toAtlas(geo, [ox, oy], sx = 0.5, sy = 0.5) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = Math.min(0.995, Math.max(0.005, uv.getX(i))), v = Math.min(0.995, Math.max(0.005, uv.getY(i)));
    uv.setXY(i, ox + u * sx, oy + v * sy);
  }
  return geo;
}
// madeira: a casca repete (UV > 1), então o quadrante do atlas vai num atributo e o shader faz fract()
function woodTile(geo, [ox, oy]) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = ox; a[i * 2 + 1] = oy; }
  geo.setAttribute('aTile', new THREE.BufferAttribute(a, 2));
  return geo;
}
const tileFor = (list, name) => (list.find(([re]) => re.test(name)) || [null, null])[1];

// atributo aSway: quanto o vértice balança (0 no pé, 1 no topo). flutter: folhas tremem mais
function addSway(geo, H, flutter) {
  const p = geo.attributes.position, n = p.count, a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = Math.max(0, p.getY(i) / H - 0.15) / 0.85;
    const r = Math.hypot(p.getX(i), p.getZ(i));
    a[i] = h * h * (1 + (flutter ? 0.35 * Math.min(1, r / 2.5) : 0)) + (flutter ? 0.02 : 0);
  }
  geo.setAttribute('aSway', new THREE.BufferAttribute(a, 1));
  return geo;
}

// LOD distante: só parte dos galhos com agulhas (já embaralhados offline), cada um aumentado para manter o volume
function thinFoliage(geo, frac, grow) {
  const tris = Math.max(1, Math.floor(geo.index.count / 3 * frac));
  const g = compact(geo, tris);
  if (grow === 1) return g;
  const idx = g.index.array, pos = g.attributes.position, n = pos.count;
  const par = new Int32Array(n); for (let i = 0; i < n; i++) par[i] = i;
  const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < idx.length; t += 3) { const a = f(idx[t]); par[f(idx[t + 1])] = a; par[f(idx[t + 2])] = a; }
  const sum = new Map();
  for (let i = 0; i < n; i++) {
    const r = f(i); let s = sum.get(r); if (!s) sum.set(r, (s = [0, 0, 0, 0]));
    s[0] += pos.getX(i); s[1] += pos.getY(i); s[2] += pos.getZ(i); s[3]++;
  }
  for (let i = 0; i < n; i++) {
    const s = sum.get(f(i)), cx = s[0] / s[3], cy = s[1] / s[3], cz = s[2] / s[3];
    pos.setXYZ(i, cx + (pos.getX(i) - cx) * grow, cy + (pos.getY(i) - cy) * grow, cz + (pos.getZ(i) - cz) * grow);
  }
  return g;
}

// ---------- materiais ----------
const WIND_VS = `
vec3 wInst = vec3(0.0);
#ifdef USE_BATCHING
  wInst = batchingMatrix[3].xyz;
#endif
#ifdef USE_INSTANCING
  wInst = instanceMatrix[3].xyz;
#endif
float wPh = wInst.x * 0.13 + wInst.z * 0.11;
float wG = sin(uTime * 0.8 + wPh) * 0.65 + sin(uTime * 1.9 + wPh * 1.7) * 0.25 + sin(uTime * 0.31 + wPh * 0.5) * 0.4;
transformed.x += wG * aSway * 0.35 * uWind;
transformed.z += (cos(uTime * 0.67 + wPh * 1.3) * 0.6) * aSway * 0.22 * uWind;
#ifdef FOLIAGE
  transformed += normal * sin(uTime * 5.3 + position.x * 2.7 + position.y * 1.9 + position.z * 2.3) * aSway * 0.035 * uWind;
#endif`;

function windPatch(m, key, { foliage = false, extraFrag = null } = {}, uTime) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.uniforms.uWind = uWind;
    if (foliage) sh.defines = Object.assign(sh.defines || {}, { FOLIAGE: '' });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; attribute float aSway;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + WIND_VS);
    if (foliage && sh.vertexShader.includes('#include <beginnormal_vertex>')) {
      // normal "de copa": mistura a normal do card com a direção para fora do tronco (luz mais suave e volumosa)
      sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
objectNormal = normalize(mix(objectNormal, normalize(vec3(position.x, 0.45 * length(position.xz) + 0.25, position.z)), 0.6));`);
    }
    if (extraFrag) extraFrag(sh);
  };
  m.customProgramCacheKey = () => 'freal-' + key;
  return m;
}

export function makeTreeMaterials(Q, aniso, uTime) {
  const lo = Q === 0 ? '_lo' : '';
  const fol = loadTex(`ez_leaves${lo}.webp`, true, aniso);
  const wood = loadTex(`ez_bark${lo}.webp`, true, aniso);
  const woodN = loadTex(`ez_bark_n${lo}.webp`, false, aniso);
  const foliage = windPatch(new THREE.MeshStandardMaterial({
    map: fol, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.78, metalness: 0, color: 0xffffff,
  }), 'fol', {
    foliage: true,
    extraFrag: (sh) => {
      alphaMip(sh, Q === 0 ? [512, 512] : [1024, 1024], 0.3);
      // luz atravessando as agulhas (translucidez barata) + sombra interna da copa
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
outgoingLight += diffuseColor.rgb * vec3(0.10, 0.12, 0.05);
#include <opaque_fragment>`);
    },
  }, uTime);
  const bark = windPatch(new THREE.MeshStandardMaterial({
    map: wood, normalMap: Q > 0 ? woodN : null, roughness: 0.92, metalness: 0, color: 0xe8e2d8,
  }), 'bark', {
    extraFrag: (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aTile; varying vec2 vTile;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTile = aTile;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vTile;')
        .replace('#include <map_fragment>', `
vec4 sampledDiffuseColor = textureGrad(map, vTile + fract(vMapUv) * 0.5, dFdx(vMapUv) * 0.5, dFdy(vMapUv) * 0.5);
diffuseColor *= sampledDiffuseColor;`)
        .replace('#include <normal_fragment_maps>', `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 mapN = textureGrad(normalMap, vTile + fract(vNormalMapUv) * 0.5, dFdx(vNormalMapUv) * 0.5, dFdy(vNormalMapUv) * 0.5).xyz * 2.0 - 1.0;
  mapN.xy *= normalScale;
  normal = normalize(tbn * mapN);
#endif`);
    },
  }, uTime);
  const depthF = windPatch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: fol, alphaTest: 0.5, side: THREE.DoubleSide }), 'fol-depth', { foliage: true, extraFrag: (sh) => alphaMip(sh, Q === 0 ? [512, 512] : [1024, 1024], 0.3) }, uTime);
  const depthB = windPatch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'bark-depth', {}, uTime);
  return { foliage, bark, depthF, depthB };
}

// ---------- árvores (EZ-Tree procedural: casca e folhas fotográficas em atlas) ----------
// tipo -> [preset, altura final em metros]
export const TREE_KINDS = {
  oakM: ['oak_medium', 13.5], oakL: ['oak_large', 16.5], ashM: ['ash_medium', 15], ashL: ['ash_large', 17.5],
  aspenM: ['aspen_medium', 15.5], aspenL: ['aspen_large', 19], pineM: ['pine_medium', 15], pineL: ['pine_large', 20],
  bush1: ['bush_1', 1.7], bush2: ['bush_2', 1.5], bush3: ['bush_3', 1.9],
};
const BARK_TILE = { oak: [0, 0], pine: [0.5, 0], birch: [0, 0.5], willow: [0.5, 0.5] };
const LEAF_TILE = { oak: [0, 0], ash: [0.5, 0], aspen: [0, 0.5], pine: [0.5, 0.5] };
export const isBush = (k) => k.startsWith('bush');

function arraysToGeo(A) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(A.uv, 2));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(A.idx), 1));
  return g;
}
const treeCache = new Map();
async function treeKind(k, Q) {
  const key = k + Q;
  if (treeCache.has(key)) return treeCache.get(key);
  const { generateTree, EZ_PRESETS } = await import('./eztree.js');
  const [pname, targetH] = TREE_KINDS[k];
  const pre = EZ_PRESETS[pname];
  await new Promise((r) => setTimeout(r, 0));       // não trava a tela: um tipo por vez
  const bushK = isBush(k);
  const withSeg = (f) => { const o = structuredClone(pre); for (const l of [0, 1, 2, 3]) if (o.branch.segments[l]) o.branch.segments[l] = Math.max(3, Math.round(pre.branch.segments[l] * f)); return o; };
  const t0 = generateTree(withSeg(bushK ? 0.5 : [0.5, 0.7, 1][Q]), undefined, { sectionStep: bushK ? [1, 2, 2, 2] : [[1, 2, 2, 3], [1, 2, 2, 2], [1, 1, 2, 2]][Q] });
  const t1 = generateTree(withSeg(0.5), undefined, { sectionStep: [2, 3, 3, 3] });
  // LOD1: sem os galhos mais finos (ficam escondidos pelas folhas de longe)
  if (t1.levels >= 2) {
    const B = t1.branches, keep = [];
    for (let t = 0; t < B.lvl.length; t++) if (B.lvl[t] < t1.levels) keep.push(B.idx[t * 3], B.idx[t * 3 + 1], B.idx[t * 3 + 2]);
    B.idx = keep;
  }
  const w0 = arraysToGeo(t0.branches), w1 = compact(arraysToGeo(t1.branches)), lv = arraysToGeo(t0.leaves);
  w0.computeBoundingBox(); lv.computeBoundingBox();
  const H = Math.max(w0.boundingBox.max.y, lv.boundingBox.isEmpty() ? 0 : lv.boundingBox.max.y);
  const sc = targetH / H;
  for (const g of [w0, w1, lv]) g.scale(sc, sc, sc);
  woodTile(w0, BARK_TILE[t0.barkType] || [0, 0]); woodTile(w1, BARK_TILE[t0.barkType] || [0, 0]);
  // folhas: v invertido (texturas sem flipY) e quadrante do atlas
  const [ox, oy] = LEAF_TILE[t0.leafType] || [0, 0];
  const uv = lv.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + (0.004 + uv.getX(i) * 0.992) * 0.5, oy + (0.004 + (1 - uv.getY(i)) * 0.992) * 0.5);
  // embaralha as folhas (cada folha = 6 ou 12 índices) para que um prefixo seja uma amostra uniforme;
  // árvores: tira as folhas baixas (copa acima de ~3 m, como antes: não esconde ninguém no chão)
  const grp = pre.leaves.billboard === 'double' ? 12 : 6;
  if (!isBush(k)) {
    const src = lv.index.array, keep = [], P = lv.attributes.position;
    for (let gi = 0; gi < src.length; gi += grp) {
      let lowY = Infinity;
      for (let j = 0; j < grp; j++) lowY = Math.min(lowY, P.getY(src[gi + j]));
      if (lowY > 3.1) for (let j = 0; j < grp; j++) keep.push(src[gi + j]);
    }
    lv.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
  }
  const idx = lv.index.array, nG = idx.length / grp;
  let sd = 1234; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const order = Array.from({ length: nG }, (_, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]);
  const sh = new Uint32Array(idx.length);
  order.forEach(([, gi], j) => sh.set(idx.subarray(gi * grp, gi * grp + grp), j * grp));
  lv.setIndex(new THREE.BufferAttribute(sh, 1));
  const bush = isBush(k);
  const f0 = addSway(thinFoliage(lv, [0.5, 0.62, 0.9][Q], [1.25, 1.15, 1.04][Q]), targetH, true);
  const f1 = addSway(thinFoliage(lv, bush ? 0.5 : [0.25, 0.3, 0.4][Q], bush ? 1.25 : [1.6, 1.5, 1.4][Q]), targetH, true);
  const out = { H: targetH, f0, f1, w0: addSway(w0, targetH, false), w1: addSway(w1, targetH, false), leafTint: t0.leafTint, leafType: t0.leafType };
  treeCache.set(key, out);
  return out;
}

// LOD por distância (câmera) para árvores no BatchedMesh; impostores ao longe
export async function buildTrees(group, placements, Q, aniso, uTime, onReady) {
  const kinds = [...new Set(placements.map((p) => p.k))];
  const data = {};
  for (const k of kinds) data[k] = await treeKind(k, Q);
  if (!group.parent) return null;
  const M = makeTreeMaterials(Q, aniso, uTime);
  const cnt = (key) => { let v = 0, i = 0; for (const k of kinds) { const g = data[k][key]; if (g) { v += g.attributes.position.count; i += g.index.count; } } return [v, i]; };
  const [fv0, fi0] = cnt('f0'), [fv1, fi1] = cnt('f1'), [wv0, wi0] = cnt('w0'), [wv1, wi1] = cnt('w1');
  const n = placements.length;
  const folBM = new THREE.BatchedMesh(n, fv0 + fv1, fi0 + fi1, M.foliage);
  const woodBM = new THREE.BatchedMesh(n, wv0 + wv1, wi0 + wi1, M.bark);
  const gid = {};
  for (const k of kinds) {
    const d = data[k];
    gid[k] = {
      f0: d.f0 ? folBM.addGeometry(d.f0) : -1, f1: d.f1 ? folBM.addGeometry(d.f1) : -1,
      w0: d.w0 ? woodBM.addGeometry(d.w0) : -1, w1: d.w1 ? woodBM.addGeometry(d.w1) : -1,
    };
  }
    const inst = placements.map((p) => {
    const g = gid[p.k];
    _e.set(p.tilt || 0, p.ry, (p.tilt || 0) * 0.6); _q.setFromEuler(_e);
    _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(p.s, p.s * (p.sy || 1), p.s));
    const fi = g.f0 >= 0 && !p.bare ? folBM.addInstance(g.f0) : -1;
    const wi = g.w0 >= 0 ? woodBM.addInstance(g.w0) : -1;
    if (fi >= 0) {
      folBM.setMatrixAt(fi, _m);
      // tom de cada copa: tinta do preset (suavizada) com variação
      const d = data[p.k], h = Math.abs(Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453) % 1;
      _c.set(d.leafTint ?? 0xffffff).lerp(_w, 0.55).multiplyScalar(0.82 + h * 0.3);
      if (d.leafType === 'aspen') _c.lerp(_c2.setRGB(0.75, 0.95, 0.45), h * 0.6);
      folBM.setColorAt(fi, _c);
      p.tint = _c.getHex();
    }
    if (wi >= 0) woodBM.setMatrixAt(wi, _m);
    return { p, g, fi, wi, lod: 0, small: isBush(p.k) };
  });
  for (const bm of [folBM, woodBM]) {
    bm.castShadow = true; bm.receiveShadow = Q > 0;
    bm.matrixAutoUpdate = false;
    bm.computeBoundingBox(); bm.computeBoundingSphere();
  }
  folBM.customDepthMaterial = M.depthF;
  woodBM.customDepthMaterial = M.depthB;
  folBM.name = 'forest-foliage'; woodBM.name = 'forest-wood';
  group.add(woodBM, folBM);

  const L0 = [10, 14, 22][Q], L1 = [24, 34, 50][Q];
  const imp = buildImpostors(group, inst, data, M, L1, uTime);
  const update = (cam) => {
    const cx = cam.position.x, cz = cam.position.z;
    for (const t of inst) {
      const d = Math.hypot(t.p.x - cx, t.p.z - cz) - (t.small ? 0 : 2);
      // arbustos (escondem jogadores) e árvores secas nunca somem: no máximo LOD1
      const lod = d < L0 ? 0 : d < L1 || t.small || t.p.bare ? 1 : 2;
      if (lod === t.lod) continue;
      t.lod = lod;
      if (t.fi >= 0) {
        folBM.setVisibleAt(t.fi, lod < 2);
        if (lod < 2) folBM.setGeometryIdAt(t.fi, lod ? t.g.f1 : t.g.f0);
      }
      if (t.wi >= 0) {
        woodBM.setVisibleAt(t.wi, lod < 2);
        if (lod < 2 && t.g.w1 >= 0) woodBM.setGeometryIdAt(t.wi, lod ? t.g.w1 : t.g.w0);
      }
    }
  };
  onReady?.();
  return { update, bake: imp.bake, folBM, woodBM };
}

// ---------- impostores: cada tipo vira um cartaz (renderizado uma vez numa textura) ----------
function buildImpostors(group, inst, data, M, near, uTime) {
  const kinds = Object.keys(data).filter((k) => !isBush(k));
  const TW = 256, TH = 512, N = Math.max(1, kinds.length);
  const rt = new THREE.WebGLRenderTarget(TW * N, TH, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 0 });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const tiles = {};
  kinds.forEach((k, i) => {
    const d = data[k];
    const box = new THREE.Box3();
    for (const g of [d.f0, d.w0]) if (g) { g.computeBoundingBox(); box.union(g.boundingBox); }
    const half = Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * 1.02;
    const h = box.max.y * 1.01;
    // largura do cartaz em metros e ajuste: o tile tem proporção 1:2
    const w = Math.max(half * 2, h / 2);
    tiles[k] = { i, w, h: w * 2, box };
  });
  const list = inst.filter((t) => tiles[t.p.k] && !t.p.bare);
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const aTile = new Float32Array(list.length * 4), aCol = new Float32Array(list.length * 3);
  const mesh = new THREE.InstancedMesh(geo, null, list.length);
  list.forEach((t, j) => {
    const T = tiles[t.p.k], s = t.p.s;
    aTile[j * 4] = T.i / N; aTile[j * 4 + 1] = 1 / N; aTile[j * 4 + 2] = T.w * s; aTile[j * 4 + 3] = T.h * s * (t.p.sy || 1);
    _m.makeTranslation(t.p.x, t.p.y, t.p.z);
    mesh.setMatrixAt(j, _m);
    _c.set(t.p.tint ?? 0xffffff);
    aCol[j * 3] = _c.r; aCol[j * 3 + 1] = _c.g; aCol[j * 3 + 2] = _c.b;
  });
  geo.setAttribute('aTile', new THREE.InstancedBufferAttribute(aTile, 4));
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(aCol, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uNear: { value: near }, uLight: { value: new THREE.Color(1, 1, 1) } }]),
    fog: true,
    vertexShader: `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aTile; attribute vec3 aCol; uniform float uNear; uniform float uTime; varying vec2 vUv; varying float vH; varying vec3 vCol;
void main(){
  vec3 c = vec3(instanceMatrix[3]);
  vec3 tc = cameraPosition - c; tc.y = 0.0;
  float d = length(tc);
  float vis = step(uNear, d + 2.0);
  vec3 right = normalize(vec3(tc.z, 0.0, -tc.x));
  vec3 wp = c + right * position.x * aTile.z * vis + vec3(0.0, position.y * aTile.w * vis, 0.0);
  wp.x += sin(uTime * 0.8 + c.x * 0.13 + c.z * 0.11) * position.y * position.y * 0.25 * vis;
  vUv = vec2(aTile.x + (position.x + 0.5) * aTile.y, position.y);
  vH = position.y; vCol = aCol;
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uMap; uniform vec3 uLight; varying vec2 vUv; varying float vH; varying vec3 vCol;
void main(){
  vec4 t = texture2D(uMap, vUv);
  if (t.a < 0.5) discard;
  // folhas (verde/amarelo) recebem a tinta da copa; casca (cinza/marrom) quase não muda
  float leafy = smoothstep(0.02, 0.12, t.g - t.b);
  gl_FragColor = vec4(t.rgb * mix(vec3(1.0), vCol, leafy) * uLight * (0.8 + 0.25 * vH), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
  });
  mat.uniforms.uTime = uTime;
  mat.uniforms.uMap.value = rt.texture;
  mesh.material = mat;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.visible = false;     // até a textura ficar pronta
  mesh.name = 'forest-impostors';
  mesh.userData.rt = rt;
  group.add(mesh);

  let baked = false;
  const bake = (renderer, scene) => {
    if (baked) return;
    // espera as texturas (folhas e casca) chegarem; senão o cartaz sai preto
    for (const t of [M.foliage.map, M.bark.map]) if (!t?.image || (t.image.complete === false)) return;
    baked = true;
    const bs = new THREE.Scene();
    bs.environment = scene.environment;
    bs.environmentRotation.copy(scene.environmentRotation || new THREE.Euler());
    bs.add(new THREE.HemisphereLight(0xcfe0ff, 0x4a4030, 0.9));
    const dl = new THREE.DirectionalLight(0xfff0d8, 2.6); dl.position.set(0.4, 1, 1); bs.add(dl);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.shadowMap.autoUpdate, prevXr = renderer.xr.enabled;
    const prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    renderer.shadowMap.autoUpdate = false; renderer.xr.enabled = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x3a4030, 0); renderer.clear();
    rt.scissorTest = true;
    for (const k of kinds) {
      const T = tiles[k], d = data[k];
      const objs = [];
      if (d.f0) objs.push(new THREE.Mesh(d.f0, M.foliage));
      if (d.w0) objs.push(new THREE.Mesh(d.w0, M.bark));
      for (const o of objs) bs.add(o);
      cam.left = -T.w / 2; cam.right = T.w / 2; cam.bottom = 0; cam.top = T.h;
      cam.position.set(0, 0, 50); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix();
      rt.viewport.set(T.i * TW, 0, TW, TH); rt.scissor.set(T.i * TW, 0, TW, TH);
      renderer.setRenderTarget(rt);          // aplica viewport/scissor do tile
      renderer.render(bs, cam);
      for (const o of objs) bs.remove(o);
    }
    rt.scissorTest = false;
    renderer.setRenderTarget(prevRT);
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.shadowMap.autoUpdate = prevAuto; renderer.xr.enabled = prevXr;
    mesh.visible = true;
  };
  return { bake, mesh };
}

// ---------- cobertura do chão que segue a câmera (grama, samambaia, folhas secas) ----------
// cada instância tem um lugar fixo num ladrilho de T metros; o shader "embrulha" o ladrilho em volta da câmera
// e consulta a máscara (trilha, riacho, mata, obstáculos) para decidir se aparece.
export function groundCover(kind, { count, tile, fadeNear, fadeFar, geo, mat, mask, maskW, half, seed = 1, sMin, sMax, zone }) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  let sd = seed;
  const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const rnd4 = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const s = sMin + rnd() * (sMax - sMin);
    _e.set((rnd() - 0.5) * 0.25, rnd() * 6.283, (rnd() - 0.5) * 0.25); _q.setFromEuler(_e);
    _m.compose(_p.set(rnd() * tile, 0, rnd() * tile), _q, _s.set(s, s * (0.8 + rnd() * 0.45), s));
    mesh.setMatrixAt(i, _m);
    rnd4[i * 2] = rnd(); rnd4[i * 2 + 1] = rnd();
  }
  geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd4, 2));
  const uCenter = { value: new THREE.Vector2() };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.(sh, r);
    sh.uniforms.uCenter = uCenter;
    sh.uniforms.uMaskC = { value: mask };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform vec2 uCenter; uniform sampler2D uMaskC; attribute vec2 aRnd; varying float vShade; float gK; vec2 gDelta, gWp;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec2 gIp = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
gWp = uCenter + mod(gIp - uCenter + ${(tile / 2).toFixed(2)}, ${tile.toFixed(2)}) - ${(tile / 2).toFixed(2)};
gDelta = gWp - gIp;
vec4 gMk = texture2D(uMaskC, gWp / ${maskW.toFixed(1)} + 0.5);
float gDens = ${zone};
float gD = distance(gWp, cameraPosition.xz);
gK = step(aRnd.x, gDens) * smoothstep(${fadeFar.toFixed(1)}, ${fadeNear.toFixed(1)}, gD);
gK *= step(abs(gWp.x), ${half.toFixed(1)}) * step(abs(gWp.y), ${half.toFixed(1)});
gK = min(1.0, gK * 1.15);
vShade = 0.82 + 0.3 * aRnd.y;`)
      .replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed * gK, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition.xz += gDelta;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`)
      .replace('#include <worldpos_vertex>', `vec4 worldPosition = vec4( transformed * gK, 1.0 );
#ifdef USE_INSTANCING
  worldPosition = instanceMatrix * worldPosition;
#endif
worldPosition.xz += gDelta;
worldPosition = modelMatrix * worldPosition;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vShade;');
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '-cover-' + kind;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.name = 'forest-' + kind;
  const fwd = new THREE.Vector3();
  mesh.onBeforeRender = (_r, _s2, cam) => {
    cam.getWorldDirection(fwd);
    fwd.y = 0; fwd.normalize();
    uCenter.value.set(cam.position.x + fwd.x * tile * 0.3, cam.position.z + fwd.z * tile * 0.3);
  };
  return mesh;
}

// material das plantas rasteiras (atlas grama | samambaia)
export function coverMaterial(Q, aniso, uTime, key, file = 'ground_cover', sway = 1) {
  const m = new THREE.MeshLambertMaterial({ map: loadTex(file + (Q === 0 && file === 'ground_cover' ? '_lo' : '') + '.webp', true, aniso), alphaTest: 0.5, side: THREE.DoubleSide });
  if (file === 'ground_cover') m.color.setRGB(1.35, 1.45, 1.05);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), 0.75));')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  float h = max(position.y, 0.0);
  float wv = sin(uTime * 1.7 + ip.x * 0.37 + ip.y * 0.23) * 0.6 + sin(uTime * 3.1 + ip.x * 1.1 + ip.y * 0.9) * 0.3;
  transformed.x += wv * h * h * ${(1.4 * sway).toFixed(2)};
  transformed.z += wv * h * h * ${(0.6 * sway).toFixed(2)}; }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    alphaMip(sh, file === 'pine_cover' ? [512, 512] : Q === 0 ? [512, 256] : [1024, 512], 0.35);
  };
  m.customProgramCacheKey = () => 'freal-cover-' + key;
  return m;
}

// geometrias das plantas rasteiras (com UV no atlas)
export async function coverGeos() {
  const out = {};
  await Promise.all([['grassB', 'grass_b', 'grass'], ['grassC', 'grass_c', 'grass'], ['grassD', 'grass_d', 'grass'], ['fernA', 'fern_a', 'fern']].map(async ([k, file, tile]) => {
    const parts = await loadModel(file);
    const g = Object.values(parts)[0].clone();
    out[k] = toAtlas(g, COVER_TILE[tile], 0.5, 1);
  }));
  return out;
}

// ---------- troncos caídos, tocos, raízes, galhos secos (1 malha estática) ----------
export async function buildProps(group, list, Q, aniso) {
  const files = { log: 'log', stump: 'stump', roots: 'roots', branches: 'branches' };
  const base = {};
  for (const [k, f] of Object.entries(files)) {
    const parts = await loadModel(f);
    const g = toAtlas(Object.values(parts)[0].clone(), PROP_TILE[k]);
    g.computeBoundingBox();
    base[k] = g;
  }
  if (!group.parent) return;
  const geos = [];
  for (const p of list) {
    const b = base[p.k]; if (!b) continue;
    const bb = b.boundingBox;
    let sx = p.sx, sy = p.sy, sz = p.sz;
    if (p.fit) { sx = p.fit[0] / (bb.max.x - bb.min.x); sy = p.fit[1] / Math.max(0.05, bb.max.y); sz = p.fit[2] / (bb.max.z - bb.min.z); }
    const g = b.clone();
    g.translate(-(bb.max.x + bb.min.x) / 2, 0, -(bb.max.z + bb.min.z) / 2);
    _e.set(p.rx || 0, p.ry || 0, p.rz || 0); _q.setFromEuler(_e);
    _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    geos.push(g);
  }
  if (!geos.length) return;
  const lo = Q === 0 ? '_lo' : '';
  const mat = new THREE.MeshStandardMaterial({ map: loadTex(`props${lo}.webp`, true, aniso), normalMap: Q > 0 ? loadTex(`props_n${lo}.webp`, false, aniso) : null, roughness: 0.95, metalness: 0, color: 0xd8d0c4 });
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.name = 'forest-props';
  group.add(mesh);
}

// ---------- pedras: icosaedro deformado com textura triplanar (rocha + musgo por cima) ----------
function h3(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
function n3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), L(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u), v),
    L(L(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), L(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u), v), w);
}
const rockBase = new Map();
function boulderGeo(detail) {
  if (rockBase.has(detail)) return rockBase.get(detail);
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  // junta vértices repetidos (icosaedro do three não é indexado)
  const pos = g.attributes.position, map = new Map(), P = [], I = [];
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    let j = map.get(k);
    if (j === undefined) { j = P.length / 3; map.set(k, j); P.push(pos.getX(i), pos.getY(i), pos.getZ(i)); }
    I.push(j);
  }
  g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  rockBase.set(detail, g);
  return g;
}
export function rockGeometry(list) {
  const geos = [];
  for (const r of list) {
    const g = boulderGeo(r.detail ?? 3).clone();
    const pos = g.attributes.position;
    const sd = r.seed * 7.31;
    // planos de fratura: faces chatas e quinas (pedra partida), depois ruído fino
    const planes = [];
    for (let k = 0; k < 9; k++) {
      const a = h3(sd, k, 1) * 6.283, b = Math.acos(1 - 2 * h3(k, sd, 2));
      const n = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
      planes.push([n, 0.62 + h3(k, 3, sd) * 0.3]);
    }
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const n = n3(x * 0.9 + sd, y * 0.9, z * 0.9) * 0.35 + n3(x * 2.3 + sd, y * 2.3 + 3, z * 2.3) * 0.16;
      let k = 0.86 + n;
      x *= k; y *= k; z *= k;
      for (const [pn, d] of planes) {
        const dd = x * pn[0] + y * pn[1] + z * pn[2];
        if (dd > d) { x -= pn[0] * (dd - d); y -= pn[1] * (dd - d); z -= pn[2] * (dd - d); }
      }
      const f = 1 + (n3(x * 7 + sd, y * 7, z * 7) - 0.5) * 0.05;
      x *= f; y *= f; z *= f;
      if (y < -0.3) y = -0.3 + (y + 0.3) * 0.2;   // base assentada
      pos.setXYZ(i, x, y, z);
    }
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const sx = r.w / (bb.max.x - bb.min.x), sy = r.h / (bb.max.y - bb.min.y), sz = r.d / (bb.max.z - bb.min.z);
    g.translate(-(bb.max.x + bb.min.x) / 2, -bb.min.y, -(bb.max.z + bb.min.z) / 2);
    _e.set(0, r.ry || 0, 0); _q.setFromEuler(_e);
    _m.compose(_p.set(r.x, r.y ?? -0.12, r.z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    geos.push(g);
  }
  const m = mergeGeometries(geos, false);
  m.computeVertexNormals();
  return m;
}
// material triplanar das pedras (coordenadas do mundo: sem costura e sem UV)
export function rockMaterial(Q, aniso, M) {
  const col = loadTile('rock.webp', true, Q, aniso), nor = loadTile('rock_n.webp', false, Q, aniso), moss = loadTile('moss_rock.webp', true, Q, aniso);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tRock = { value: col }; sh.uniforms.tRockN = { value: nor }; sh.uniforms.tMoss = { value: moss };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW; varying vec3 vRN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRW = (modelMatrix * vec4(transformed, 1.0)).xyz; vRN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vRW; varying vec3 vRN; uniform sampler2D tRock; uniform sampler2D tRockN; uniform sampler2D tMoss;
float rh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float rn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(rh(i),rh(i+vec2(1,0)),f.x), mix(rh(i+vec2(0,1)),rh(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <map_fragment>', `
vec3 rN = normalize(vRN);
vec3 bw = pow(abs(rN), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
vec3 rp = vRW * 0.32;
vec3 cX = texture2D(tRock, rp.zy).rgb, cY = texture2D(tRock, rp.xz).rgb, cZ = texture2D(tRock, rp.xy).rgb;
vec3 rc = cX * bw.x + cY * bw.y + cZ * bw.z;
float mn = rn(vRW.xz * 0.9) * 0.6 + rn(vRW.xz * 3.1 + 5.0) * 0.4;
float mossW = smoothstep(0.45, 0.85, rN.y + (mn - 0.5) * 0.7) * smoothstep(-0.4, 0.6, vRW.y);
vec3 mc = texture2D(tMoss, vRW.xz * 0.28).rgb * vec3(0.85, 0.95, 0.7);
// escurece a base (terra e umidade)
float baseD = 1.0 - smoothstep(0.0, 0.7, vRW.y) * 1.0;
rc *= mix(1.0, 0.55, baseD * 0.6) * vec3(0.92, 0.92, 0.88);
diffuseColor.rgb *= mix(rc, mc, mossW);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
${Q > 0 ? `{
  vec3 nX = texture2D(tRockN, rp.zy).xyz * 2.0 - 1.0, nY = texture2D(tRockN, rp.xz).xyz * 2.0 - 1.0, nZ = texture2D(tRockN, rp.xy).xyz * 2.0 - 1.0;
  // whiteout: normais de cada plano para o mundo
  vec3 tX = normalize(vec3(nX.z * sign(rN.x), nX.y, nX.x));
  vec3 tY = normalize(vec3(nY.x, nY.z * sign(rN.y), nY.y));
  vec3 tZ = normalize(vec3(nZ.x, nZ.y, nZ.z * sign(rN.z)));
  vec3 wn = normalize(rN + (tX - vec3(sign(rN.x),0.,0.) * tX.x) * bw.x * 0.9 + (tY - vec3(0.,sign(rN.y),0.) * tY.y) * bw.y * 0.9 + (tZ - vec3(0.,0.,sign(rN.z)) * tZ.z) * bw.z * 0.9);
  normal = normalize((viewMatrix * vec4(mix(wn, rN, mossW * 0.6), 0.0)).xyz);
}` : ''}`);
  };
  mat.customProgramCacheKey = () => 'freal-rock' + Q;
  mat.userData.dust = new THREE.Color(0x8a877c);
  return mat;
}

export { loadTex, loadTile };
