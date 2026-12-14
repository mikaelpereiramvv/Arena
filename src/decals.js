import * as THREE from 'three';

// Grafites e logos desenhados em canvas (sem arquivos de imagem).
// Cada estilo de grafite é diferente: wildstyle colorido, bolha, tag (pichação) e estêncil.

const rnd = (() => { let s = 12345; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

function sprayNoise(g, w, h, n = 1400) {
  // falhas de tinta: o muro aparece por baixo
  g.save();
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(0,0,0,${0.15 + rnd() * 0.5})`;
    const r = 0.5 + rnd() * 2.2;
    g.beginPath(); g.arc(rnd() * w, rnd() * h, r, 0, 7); g.fill();
  }
  g.restore();
}

function overspray(g, x, y, r, color) {
  for (let i = 0; i < 260; i++) {
    const a = rnd() * 7, d = Math.pow(rnd(), 0.6) * r;
    g.fillStyle = color;
    g.globalAlpha = 0.25 + rnd() * 0.5;
    g.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, 2, 2);
  }
  g.globalAlpha = 1;
}

function drips(g, x0, x1, y, color, n = 8, maxLen = 90) {
  g.strokeStyle = color; g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = x0 + rnd() * (x1 - x0), len = 20 + rnd() * maxLen;
    g.lineWidth = 3 + rnd() * 5;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y + len); g.stroke();
    g.fillStyle = color; g.beginPath(); g.arc(x, y + len, g.lineWidth * 0.9, 0, 7); g.fill();
  }
}

function fitFont(g, text, family, weight, maxW, maxH) {
  let size = maxH;
  do { g.font = `${weight} ${size}px ${family}`; size -= 4; } while (g.measureText(text).width > maxW && size > 20);
  return size + 4;
}

const STYLES = {
  // 1) wildstyle colorido: gradiente, contorno grosso, sombra 3D, brilhos e "nuvem" de fundo
  wild(g, W, H, text) {
    const cx = W / 2, cy = H / 2 + 10;
    for (const [x, y, r, c] of [[W * 0.3, H * 0.5, 170, '#7b3cff'], [W * 0.7, H * 0.45, 190, '#ff3c8e'], [W * 0.5, H * 0.6, 150, '#2ad1c4']]) {
      const gr = g.createRadialGradient(x, y, 10, x, y, r);
      gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.globalAlpha = 0.55; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    }
    const size = fitFont(g, text, '"Teko", Impact, sans-serif', 600, W * 0.86, H * 0.95);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(cx, cy); g.rotate(-0.06); g.transform(1, 0, -0.18, 1, 0, 0);
    for (let i = 14; i > 0; i -= 2) { g.fillStyle = '#2a0a4a'; g.fillText(text, i, i); }   // sombra 3D
    g.lineJoin = 'round'; g.lineWidth = size * 0.16; g.strokeStyle = '#111'; g.strokeText(text, 0, 0);
    const gr = g.createLinearGradient(0, -size / 2, 0, size / 2);
    gr.addColorStop(0, '#ffe14a'); gr.addColorStop(0.5, '#ff8a1e'); gr.addColorStop(1, '#ff2f6d');
    g.fillStyle = gr; g.fillText(text, 0, 0);
    g.lineWidth = size * 0.035; g.strokeStyle = '#fff'; g.globalAlpha = 0.85; g.strokeText(text, -size * 0.02, -size * 0.03); g.globalAlpha = 1;
    g.restore();
    for (let i = 0; i < 4; i++) {   // estrelinhas
      const x = rnd() * W, y = rnd() * H * 0.3 + 10;
      g.fillStyle = '#fff'; g.save(); g.translate(x, y); g.rotate(rnd());
      g.beginPath(); for (let k = 0; k < 8; k++) { const r = k % 2 ? 6 : 18; g.lineTo(Math.cos(k * Math.PI / 4) * r, Math.sin(k * Math.PI / 4) * r); } g.fill(); g.restore();
    }
    sprayNoise(g, W, H, 900);
  },

  // 2) bomb / bolha: letras gordas arredondadas, encostadas, com brilho e respingos
  bubble(g, W, H, text) {
    const size = fitFont(g, text, '"Arial Rounded MT Bold", "Rajdhani", "Trebuchet MS", sans-serif', 700, W * 0.7, H * 0.8);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const cx = W / 2, cy = H / 2;
    g.lineJoin = 'round';
    g.save(); g.translate(cx, cy); g.rotate(0.04);
    g.lineWidth = size * 0.55; g.strokeStyle = '#151515'; g.strokeText(text, 6, 8);
    g.lineWidth = size * 0.42; g.strokeStyle = '#19c3ff'; g.strokeText(text, 0, 0);
    g.fillStyle = '#8ef0ff'; g.fillText(text, 0, 0);
    g.lineWidth = size * 0.06; g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeText(text, -size * 0.06, -size * 0.08);
    g.restore();
    drips(g, W * 0.2, W * 0.8, cy + size * 0.55, '#19c3ff', 7, 70);
    overspray(g, W * 0.12, H * 0.2, 60, '#ff3c8e');
    sprayNoise(g, W, H, 900);
  },

  // 3) tag / pichação: traço fino rápido, inclinado, com escorridos e sublinhado
  tag(g, W, H, text) {
    const size = fitFont(g, text, '"Brush Script MT", "Segoe Script", cursive', 'italic 700', W * 0.8, H * 0.8);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(W / 2, H / 2 - 10); g.rotate(-0.12); g.transform(1, 0, -0.35, 1, 0, 0);
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 6;
    g.lineWidth = size * 0.05; g.strokeStyle = '#0b0b0b'; g.strokeText(text, 0, 0);
    g.fillStyle = '#d61b2a'; g.fillText(text, 0, 0);
    g.shadowBlur = 0;
    // sublinhado em "swoosh"
    g.strokeStyle = '#0b0b0b'; g.lineWidth = 7; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-size * 1.4, size * 0.48); g.quadraticCurveTo(0, size * 0.75, size * 1.6, size * 0.35); g.stroke();
    g.restore();
    drips(g, W * 0.25, W * 0.75, H * 0.62, '#d61b2a', 6, 110);
    sprayNoise(g, W, H, 600);
  },

  // 4) estêncil militar: letras com pontes, borda borrifada, marcas de spray
  stencil(g, W, H, text) {
    const size = fitFont(g, text, '"Teko", Impact, sans-serif', 600, W * 0.8, H * 0.95);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = '#ffcf1a'; g.shadowBlur = 10;
    g.fillStyle = '#ffcf1a'; g.fillText(text, W / 2, H / 2 + 8);
    g.shadowBlur = 0;
    // pontes do estêncil (faixas cortando as letras)
    g.globalCompositeOperation = 'destination-out';
    for (const y of [H / 2 - size * 0.12, H / 2 + size * 0.2]) g.fillRect(0, y, W, size * 0.045);
    const step = size * 0.52;
    for (let x = W / 2 - text.length * step / 2; x < W; x += step) g.fillRect(x, 0, size * 0.035, H);
    g.globalCompositeOperation = 'source-over';
    // estrela do "batalhão"
    g.fillStyle = '#ffcf1a'; g.save(); g.translate(W * 0.1, H * 0.25);
    g.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 14 : 34; g.lineTo(Math.cos(k * Math.PI / 5 - Math.PI / 2) * r, Math.sin(k * Math.PI / 5 - Math.PI / 2) * r); } g.fill(); g.restore();
    sprayNoise(g, W, H, 1600);
  },
};

function canvasTexture(W, H, draw) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  draw(g, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const LOGOS = [
  { name: 'NOVACARGO', icon: 'star' }, { name: 'ORCA LINE', icon: 'wave' },
  { name: 'PETROLUZ', icon: 'drop' }, { name: 'ZAP LOG', icon: 'bolt' },
  { name: 'TUCANO', icon: 'circle' }, { name: 'MARAJÓ', icon: 'tri' },
];

function drawIcon(g, kind, x, y, r) {
  g.beginPath();
  if (kind === 'star') for (let k = 0; k < 10; k++) { const rr = k % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(k * Math.PI / 5 - Math.PI / 2) * rr, y + Math.sin(k * Math.PI / 5 - Math.PI / 2) * rr); }
  else if (kind === 'wave') { g.lineWidth = r * 0.28; g.moveTo(x - r, y); for (let i = 0; i <= 20; i++) g.lineTo(x - r + i * r / 10, y + Math.sin(i / 20 * Math.PI * 3) * r * 0.4); g.stroke(); return; }
  else if (kind === 'drop') { g.moveTo(x, y - r); g.quadraticCurveTo(x + r, y + r * 0.2, x, y + r); g.quadraticCurveTo(x - r, y + r * 0.2, x, y - r); }
  else if (kind === 'bolt') { g.moveTo(x + r * 0.2, y - r); g.lineTo(x - r * 0.5, y + r * 0.1); g.lineTo(x, y + r * 0.1); g.lineTo(x - r * 0.2, y + r); g.lineTo(x + r * 0.5, y - r * 0.1); g.lineTo(x, y - r * 0.1); }
  else if (kind === 'tri') { g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.8); g.lineTo(x - r, y + r * 0.8); }
  else { g.arc(x, y, r, 0, 7); g.moveTo(x + r * 0.5, y); g.arc(x, y, r * 0.5, 0, 7, true); }
  g.closePath(); g.fill('evenodd');
}

export function logoTexture(i, code) {
  const L = LOGOS[i % LOGOS.length];
  return canvasTexture(1024, 384, (g, W, H) => {
    g.fillStyle = '#fff'; g.strokeStyle = '#fff';
    drawIcon(g, L.icon, 130, H / 2, 95);
    g.font = '600 190px "Teko", Impact, sans-serif'; g.textBaseline = 'middle';
    g.fillText(L.name, 260, H / 2 + 12);
    g.font = '600 46px "Rajdhani", sans-serif';
    g.globalAlpha = 0.85; g.fillText(code, 270, H - 40); g.globalAlpha = 1;
    sprayNoise(g, W, H, 500);
  });
}

export function graffitiTexture(style, text) {
  return canvasTexture(1024, 400, (g, W, H) => STYLES[style](g, W, H, text));
}

// plano pintado numa parede: x,y,z = centro; ry = para onde a face olha
export function decalMesh(tex, w, h, x, y, z, ry, opacity = 0.95) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity, roughness: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
  );
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.receiveShadow = true;
  m.renderOrder = 2;
  return m;
}

// espera as fontes do jogo antes de desenhar (senão o canvas usa a fonte padrão)
export async function fontsReady() {
  try {
    await Promise.all([document.fonts.load('600 100px "Teko"'), document.fonts.load('700 100px "Rajdhani"')]);
  } catch {}
}
