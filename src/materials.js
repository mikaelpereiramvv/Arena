import * as THREE from 'three';

// Materiais PBR (cor + relevo + aspereza) com texturas CC0 / CC-BY.
// Celular usa as versões 512 px (4x menos memória de vídeo).
const loader = new THREE.TextureLoader();
let P = './assets/textures/pbr/';
let ANISO = 4;

function tex(file, srgb) {
  const t = loader.load(P + file);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Sujeira subindo do chão + variação de cor em escala grande (quebra a repetição).
// Patch de shader em coordenadas do mundo (ideia e código do revisor de arte).
function addGrime(mat, { height = 1.2, amount = 0.35, variation = 1 } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{ float n = vnoise(vWPos.xz*0.15 + vWPos.y*0.1) * 0.6 + vnoise(vWPos.xz*0.6 + vWPos.y*0.5) * 0.4;
  float g = (1.0 - smoothstep(0.0, ${height.toFixed(2)}, vWPos.y + (n-0.5)*0.6)) * ${amount.toFixed(2)};
  diffuseColor.rgb *= mix(1.0 - 0.15 * ${variation.toFixed(2)}, 1.0 + 0.12 * ${variation.toFixed(2)}, n) * (1.0 - g); }`);
  };
  mat.customProgramCacheKey = () => `grime${height}${amount}${variation}`;
  return mat;
}

function pbr(name, { orm = false, rough = true, normal = 1, color = 0xffffff, roughness = 1, metalness = 0, dust, grime } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  m.map = tex(`${name}_color.jpg`, true);
  m.normalMap = tex(`${name}_normal.jpg`);
  m.normalScale.set(normal, normal);
  if (orm) {
    const o = tex(`${name}_orm.jpg`);
    m.aoMap = o; m.roughnessMap = o; m.metalnessMap = o;
    m.aoMapIntensity = 0.8;
  } else if (rough) {
    m.roughnessMap = tex(`${name}_rough.jpg`);
  }
  m.userData.dust = new THREE.Color(dust ?? 0x9a9184);
  if (grime) addGrime(m, grime);
  return m;
}

export function makeMaterials(aniso = 4, quality = 'high') {
  ANISO = aniso;
  P = quality === 'high' ? './assets/textures/pbr/' : './assets/textures/pbr/512/';
  // cores calibradas: concreto/reboco ~sRGB 110–150, nada acima de ~200
  const M = {
    floor: pbr('floor', { orm: true, normal: 0.8, color: 0xe2dccf, dust: 0x9b958a, grime: { height: 0.01, amount: 0, variation: 1.4 } }),
    bricks: pbr('bricks', { normal: 1.0, color: 0xffd2b0, dust: 0xa89c88, grime: { height: 1.3, amount: 0.35 } }),
    concrete: pbr('concrete', { normal: 0.8, color: 0xe6e0d4, dust: 0xb0aaa0, grime: { height: 0.9, amount: 0.3 } }),
    wood: pbr('wood', { normal: 1, color: 0xe0a86a, dust: 0x8a6a45 }),
    metal: pbr('metal', { orm: true, normal: 1, color: 0x8d959e, metalness: 1, dust: 0x777777 }),
    sand: pbr('sand', { normal: 1, color: 0xf2d3a0, dust: 0xd0b890, grime: { height: 0.01, amount: 0, variation: 1.6 } }),
    dirt: pbr('dirt', { rough: false, normal: 1, roughness: 0.95, dust: 0xa08060 }),
  };
  // metal pintado — mesma textura de chapa, cores diferentes, com sujeira na base
  const painted = (hex, rough = 0.8, metal = 0.12) => {
    const m = M.metal.clone();
    m.color.setHex(hex); m.metalness = metal; m.roughness = rough;
    m.map = null;            // cor pura e viva (o relevo da chapa continua no normalMap)
    m.aoMap = null;
    m.userData.dust = new THREE.Color(0x777777);
    addGrime(m, { height: 0.8, amount: 0.3 });
    return m;
  };
  // paleta "vibrante cartoon": cores fortes sobre base clara
  M.yellow = painted(0xffc81e);
  M.containerRust = painted(0xff5a3c);     // vermelho-laranja
  M.containerBlue = painted(0x3d9cff);
  M.containerGreen = painted(0x5fd16a);
  M.containerTeal = painted(0x2ad1c4);
  M.containerPurple = painted(0xa070ff);
  M.containerYellow = painted(0xffd23a);
  M.containerPink = painted(0xff6fa8);
  M.shed = painted(0x56c7b8, 0.7, 0.1);
  M.darkMetal = painted(0x55606e, 0.6, 0.3);
  M.barrelRed = painted(0xff4a3a, 0.6, 0.2);
  M.barrelBlue = painted(0x3d8bff, 0.6, 0.2);
  M.barrelYellow = painted(0xffc81e, 0.6, 0.2);
  M.tank = painted(0xff6a4a, 0.6, 0.2);
  M.tankWhite = painted(0xf4f1e8, 0.6, 0.1);
  M.white = painted(0xf4f1e8, 0.6, 0.1);
  M.black = painted(0x2a2e35, 0.5, 0.2);
  M.glass = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.1, metalness: 0.6, envMapIntensity: 1.5 });
  M.tire = new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.9 });
  // saco de areia: textura de areia, mais escura e áspera
  M.sandbag = M.sand.clone();
  M.sandbag.color.setHex(0xd8b878);
  M.sandbag.roughness = 1;
  M.lamp = new THREE.MeshStandardMaterial({ color: 0xfff1c8, emissive: 0xffd48a, emissiveIntensity: 3 });
  // ---- mapa Floresta: criados só quando usados (o mapa da refinaria não baixa estas texturas) ----
  const lazy = (k, make) => { let v; Object.defineProperty(M, k, { get: () => (v ??= make()), enumerable: false }); };
  lazy('grass', () => pbr('grass', { rough: false, roughness: 1, normal: 0.7, color: 0xffffff, dust: 0x6f8a3a }));   // ambientCG Grass001
  lazy('stone', () => pbr('bricks', { normal: 1.2, color: 0xc9c6bb, dust: 0x9a968a, grime: { height: 1.0, amount: 0.3, variation: 1.3 } }));
  lazy('plank', () => pbr('wood', { normal: 1, color: 0xf0b070, dust: 0x8a6a45 }));
  lazy('darkWood', () => pbr('wood', { normal: 1, color: 0x9a6a48, dust: 0x6a4a35 }));
  return M;
}

// UVs em metros: a textura repete a cada `tile` metros em qualquer tamanho de caixa
export function boxUVs(geo, w, h, d, tile = 2, offset = 0) {
  const uv = geo.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f];
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * su / tile + offset, uv.getY(i) * sv / tile);
    }
  }
  uv.needsUpdate = true;
}

// ---- mapa Floresta (versão realista): madeira envelhecida, pedra com limo, telhados em cores sóbrias ----
// Usa as mesmas texturas PBR do jogo com tons naturais (sem a saturação do estilo cartoon).
// Chamar depois de makeMaterials (usa a mesma pasta de texturas da qualidade escolhida).
export function forestRealMaterials(M) {
  if (M.realPlank) return M;
  M.realPlank = pbr('wood', { normal: 1.2, color: 0xa89480, dust: 0x7a6a55, grime: { height: 0.9, amount: 0.35, variation: 1.6 } });
  M.realPlank.roughness = 1;
  M.realDarkWood = pbr('wood', { normal: 1.2, color: 0x6a5646, dust: 0x5a4a3a, grime: { height: 0.7, amount: 0.3, variation: 1.4 } });
  M.realStone = pbr('bricks', { normal: 1.4, color: 0xa9a69c, dust: 0x9a968a, grime: { height: 1.6, amount: 0.45, variation: 1.6 } });
  const roof = (hex) => {
    const m = M.metal.clone();
    m.color.setHex(hex); m.metalness = 0.25; m.roughness = 0.75;
    m.map = null; m.aoMap = null;
    m.userData.dust = new THREE.Color(0x777777);
    addGrime(m, { height: 4.6, amount: 0.25, variation: 1.5 });
    return m;
  };
  M.realRoofOrange = roof(0x9c4a30);
  M.realRoofBlue = roof(0x35587e);
  return M;
}
