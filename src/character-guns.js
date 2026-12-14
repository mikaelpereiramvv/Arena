import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Fuzis do "Ultimate Gun Pack" (Quaternius, CC0): AK para o Laranja, M4 para o Azul.
// Cada fuzil vira UMA malha (1 draw call): as partes (metal, madeira, polímero) apontam
// para colunas de uma textura-paleta pequena, com mapa de rugosidade/metal e um pouco de
// ruído para não ficar com cara de plástico.
export const GUN_FILES = { orange: 'AssaultRifle_3', blue: 'AssaultRifle2_1' };

// cor (sRGB), rugosidade, metalicidade
const LOOK = {
  Black: [0x1b1c1e, 0.55, 0.35],      // polímero / peças pretas
  DarkMetal: [0x2a2b2d, 0.38, 0.85],  // aço oxidado (bluing)
  Metal: [0x45474a, 0.32, 0.9],
  DarkWood: [0x4a2a17, 0.62, 0.0],
  Wood: [0x6e3f22, 0.55, 0.0],
  Main: [0x26282b, 0.45, 0.6],        // M4: receptor de alumínio anodizado
  MainDark: [0x18191b, 0.5, 0.5],
  MainLight: [0x3a3c3f, 0.4, 0.75],
};
const SLOTS = Object.keys(LOOK);
const TW = 16 * SLOTS.length, TH = 16;
let PALETTE = null;

function makePalette() {
  if (PALETTE) return PALETTE;
  const col = new Uint8Array(TW * TH * 4), orm = new Uint8Array(TW * TH * 4);
  const c = new THREE.Color();
  SLOTS.forEach((name, s) => {
    const [hex, rough, metal] = LOOK[name];
    c.setHex(hex);
    for (let y = 0; y < TH; y++) for (let x = 0; x < 16; x++) {
      const i = (y * TW + s * 16 + x) * 4;
      const n = (Math.sin((x * 12.9898 + y * 78.233 + s * 3.1) * 43758.5453) % 1 + 1) % 1; // ruído fixo
      const v = 0.9 + n * 0.2;
      col[i] = Math.min(255, c.r * 255 * v); col[i + 1] = Math.min(255, c.g * 255 * v); col[i + 2] = Math.min(255, c.b * 255 * v); col[i + 3] = 255;
      orm[i] = 255; orm[i + 1] = Math.min(255, (rough + (n - 0.5) * 0.16) * 255); orm[i + 2] = metal * 255; orm[i + 3] = 255;
    }
  });
  const map = new THREE.DataTexture(col, TW, TH); map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true;
  const rm = new THREE.DataTexture(orm, TW, TH); rm.needsUpdate = true;
  for (const t of [map, rm]) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; }
  PALETTE = new THREE.MeshStandardMaterial({ map, roughnessMap: rm, metalnessMap: rm, roughness: 1, metalness: 1, envMapIntensity: 1.0 });
  PALETTE.name = 'GunPalette';
  return PALETTE;
}

// devolve { mesh, box } — malha única, eixo do cano em +X, cima em +Y (como no OBJ)
export async function loadGun(name) {
  const text = await fetch('./assets/models/guns/' + name + '.obj').then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
  const obj = new OBJLoader().parse(text);
  const parts = [];
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const mats = [].concat(o.material);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
    const nonIdx = g.index ? g.toNonIndexed() : g;
    for (const gr of groups) {
      const slot = Math.max(0, SLOTS.indexOf(mats[gr.materialIndex]?.name || 'Black'));
      const pg = new THREE.BufferGeometry();
      const pos = nonIdx.attributes.position.array.slice(gr.start * 3, (gr.start + gr.count) * 3);
      pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      if (nonIdx.attributes.normal) pg.setAttribute('normal', new THREE.BufferAttribute(nonIdx.attributes.normal.array.slice(gr.start * 3, (gr.start + gr.count) * 3), 3));
      const n = gr.count, uv = new Float32Array(n * 2);
      // UV dentro da coluna do material; varia com a posição para pegar o ruído
      for (let i = 0; i < n; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        const fx = ((x * 7.3 + z * 3.1) % 1 + 1) % 1, fy = ((y * 9.7 + z * 5.3) % 1 + 1) % 1;
        uv[i * 2] = (slot * 16 + 1 + fx * 14) / TW; uv[i * 2 + 1] = (1 + fy * 14) / TH;
      }
      pg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      parts.push(pg);
    }
  });
  const geo = mergeGeometries(parts, false);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, makePalette());
  mesh.castShadow = true;
  mesh.userData.part = 'gun';
  geo.computeBoundingBox();
  return { mesh, box: geo.boundingBox.clone() };
}
