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
    floor: pbr('floor', { orm: true, normal: 0.9, color: 0xc9c1b4, dust: 0x9b958a, grime: { height: 0.01, amount: 0, variation: 1.4 } }),
    bricks: pbr('bricks', { normal: 1.1, color: 0xcbbfa8, dust: 0xa89c88, grime: { height: 1.3, amount: 0.35 } }),
    concrete: pbr('concrete', { normal: 0.9, color: 0xc4bdb0, dust: 0xb0aaa0, grime: { height: 0.9, amount: 0.3 } }),
    wood: pbr('wood', { normal: 1, color: 0xb89470, dust: 0x8a6a45 }),
    metal: pbr('metal', { orm: true, normal: 1, color: 0x8d959e, metalness: 1, dust: 0x777777 }),
    sand: pbr('sand', { normal: 1, color: 0xd6c3a4, dust: 0xd0b890, grime: { height: 0.01, amount: 0, variation: 1.6 } }),
    dirt: pbr('dirt', { rough: false, normal: 1, roughness: 0.95, dust: 0xa08060 }),
  };
  // metal pintado — mesma textura de chapa, cores diferentes, com sujeira na base
  const painted = (hex, rough = 0.8, metal = 0.12) => {
    const m = M.metal.clone();
    m.color.setHex(hex); m.metalness = metal; m.roughness = rough;
    m.userData.dust = new THREE.Color(0x777777);
    addGrime(m, { height: 0.8, amount: 0.3 });
    return m;
  };
  M.yellow = painted(0xc8961e);
  M.containerRust = painted(0xa8582f);
  M.containerBlue = painted(0x3b6a92);
  M.containerGreen = painted(0x4d5f45);
  M.shed = painted(0x8a978e, 0.75, 0.15);
  M.darkMetal = painted(0x4a5058, 0.65, 0.35);
  M.barrelRed = painted(0x8a2e22, 0.75, 0.4);
  M.barrelBlue = painted(0x2a4a6e, 0.75, 0.4);
  M.tank = painted(0xb8b3a8, 0.7, 0.4);
  // saco de areia: textura de areia, mais escura e áspera
  M.sandbag = M.sand.clone();
  M.sandbag.color.setHex(0xa8946c);
  M.sandbag.roughness = 1;
  M.lamp = new THREE.MeshStandardMaterial({ color: 0xfff1c8, emissive: 0xffd48a, emissiveIntensity: 3 });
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
