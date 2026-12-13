import * as THREE from 'three';

// Cada textura nasce desenhada em código (funciona sem nenhuma imagem).
// Se existir o arquivo em assets/, ele substitui automaticamente.
const imgLoader = new THREE.ImageLoader();
let maxAniso = 4;
export function setAnisotropy(n) { maxAniso = n; }

function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function overridable(tex, url, repeat = true) {
  if (repeat) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
  tex.anisotropy = maxAniso;
  // dispose() libera a textura antiga na GPU: a imagem nova tem outro tamanho
  imgLoader.load(url, (img) => { tex.dispose(); tex.image = img; tex.needsUpdate = true; }, undefined, () => {});
  return tex;
}

function noise(g, s, n, alpha, light = false) {
  for (let i = 0; i < n; i++) {
    const v = light ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${Math.random() * alpha})`;
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

export function makeTextures() {
  const floor = overridable(canvasTex(256, (g, s) => {
    g.fillStyle = '#8d9096'; g.fillRect(0, 0, s, s);
    noise(g, s, 3000, 0.12); noise(g, s, 1500, 0.08, true);
    g.strokeStyle = 'rgba(40,42,48,.55)'; g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, s - 3, s - 3);
    g.strokeStyle = 'rgba(40,42,48,.25)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(s / 2, 0); g.lineTo(s / 2, s); g.moveTo(0, s / 2); g.lineTo(s, s / 2); g.stroke();
  }), './assets/textures/floor.jpg');

  const wall = overridable(canvasTex(256, (g, s) => {
    g.fillStyle = '#c9b99a'; g.fillRect(0, 0, s, s);
    noise(g, s, 2500, 0.1);
    g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, s * 0.82, s, s * 0.18);
    g.strokeStyle = 'rgba(70,60,45,.45)'; g.lineWidth = 2;
    g.strokeRect(1, 1, s - 2, s - 2);
  }), './assets/textures/wall.jpg');

  const crate = overridable(canvasTex(256, (g, s) => {
    g.fillStyle = '#9a6a3a'; g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += s / 6) {
      g.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.08})`; g.fillRect(0, y, s, s / 6 - 3);
      g.fillStyle = 'rgba(40,25,10,.6)'; g.fillRect(0, y + s / 6 - 3, s, 3);
    }
    g.strokeStyle = '#5a3c1e'; g.lineWidth = 18; g.strokeRect(9, 9, s - 18, s - 18);
    g.beginPath(); g.moveTo(18, 18); g.lineTo(s - 18, s - 18); g.stroke();
    g.fillStyle = '#6d7178';
    for (const [x, y] of [[0, 0], [s - 26, 0], [0, s - 26], [s - 26, s - 26]]) g.fillRect(x, y, 26, 26);
  }), './assets/textures/crate.jpg');

  const metal = overridable(canvasTex(256, (g, s) => {
    g.fillStyle = '#5d6672'; g.fillRect(0, 0, s, s);
    noise(g, s, 2000, 0.12); noise(g, s, 800, 0.06, true);
    g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, 0, s, 6);
    g.fillStyle = '#3b4149';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      g.beginPath(); g.arc(16 + i * 74.5, 16 + j * 74.5, 4, 0, 7); g.fill();
    }
  }), './assets/textures/metal.jpg');

  const muzzle = overridable(canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,230,1)'); r.addColorStop(0.25, 'rgba(255,200,80,.95)');
    r.addColorStop(0.6, 'rgba(255,120,20,.35)'); r.addColorStop(1, 'rgba(255,90,0,0)');
    g.fillStyle = r; g.translate(s / 2, s / 2);
    for (let i = 0; i < 6; i++) { g.rotate(Math.PI / 3); g.beginPath(); g.moveTo(0, -5); g.lineTo(s * 0.5, 0); g.lineTo(0, 5); g.fill(); }
    g.beginPath(); g.arc(0, 0, s * 0.3, 0, 7); g.fill();
  }), './assets/fx/muzzle.png', false);

  return { floor, wall, crate, metal, muzzle };
}

// Ajusta as UVs de uma caixa para a textura repetir a cada `tile` metros
// (sem esticar em caixas grandes).
export function worldUVs(geo, w, h, d, tile = 2) {
  const uv = geo.attributes.uv;
  // ordem das faces na BoxGeometry: +x, -x, +y, -y, +z, -z (4 vértices cada)
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f];
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * su / tile, uv.getY(i) * sv / tile);
    }
  }
  uv.needsUpdate = true;
}
