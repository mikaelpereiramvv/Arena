import * as THREE from 'three';
import { worldUVs } from './textures.js';

// Arena 40x40 m, simétrica por rotação de 180° (justa para os dois times).
// Cada caixa: [centroX, baseY, centroZ, largura, altura, profundidade, material]
// Pulo alcança ~1,2 m: caixas de 1 m dão para subir, de 2 m precisam de degrau.
const CENTER = [
  [0, -1, 0, 44, 1, 44, 'floor'],
  [0, 0, 0, 6, 1, 1, 'metal'],          // mureta central
];
const MIRRORED = [
  [0, 0, 21, 44, 4, 2, 'wall'],          // paredes externas
  [21, 0, 0, 2, 4, 40, 'wall'],
  [7, 0, 0, 1.5, 3.5, 1.5, 'wall'],      // pilares centrais
  [12, 0, -3.5, 1, 3, 5, 'wall'],        // corredor lateral...
  [12, 0, 3.5, 1, 3, 5, 'wall'],
  [12, 1.15, 0, 1, 1.85, 2, 'metal'],    // ...com vão baixo: só passa escorregando/agachado
  [0, 0, 8, 4, 1, 2, 'metal'],           // plataforma em frente ao spawn
  [5, 0, 11, 3, 1, 1, 'metal'],          // mureta baixa
  [-5, 0, 12, 2, 2, 2, 'crate'],         // pilha de caixas
  [-3.5, 0, 12.5, 1, 1, 1, 'crate'],
  [-5, 2, 12, 1, 1, 1, 'crate'],
  [15, 0, 14, 2, 2, 2, 'crate'],
  [15, 0, 12.5, 1, 1, 1, 'crate'],
  [16.5, 0, 6, 1, 3, 4, 'wall'],
  [-16, 0, -2, 3, 1, 1, 'crate'],
  [-7, 0, 5, 2, 1, 2, 'crate'],
];

export const SPAWNS = {
  orange: [[-3, 16.5], [0, 17], [3, 16.5]],
  blue: [[3, -16.5], [0, -17], [-3, -16.5]],
};

export function buildMap(scene, tex) {
  const mats = {
    floor: new THREE.MeshStandardMaterial({ map: tex.floor, roughness: 0.95 }),
    wall: new THREE.MeshStandardMaterial({ map: tex.wall, roughness: 0.9 }),
    crate: new THREE.MeshStandardMaterial({ map: tex.crate, roughness: 0.85 }),
    metal: new THREE.MeshStandardMaterial({ map: tex.metal, roughness: 0.6, metalness: 0.3 }),
  };
  const defs = [...CENTER];
  for (const b of MIRRORED) {
    defs.push(b);
    defs.push([-b[0], b[1], -b[2], b[3], b[4], b[5], b[6]]);
  }

  const colliders = [];
  const meshes = [];
  for (const [x, y, z, w, h, d, m] of defs) {
    const geo = new THREE.BoxGeometry(w, h, d);
    worldUVs(geo, w, h, d, m === 'floor' ? 3 : m === 'crate' ? 1 : 2); // caixote: 1 desenho por metro
    const mesh = new THREE.Mesh(geo, mats[m]);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = m !== 'floor';
    mesh.receiveShadow = true;
    mesh.userData.solid = true;
    scene.add(mesh);
    meshes.push(mesh);
    colliders.push({
      min: new THREE.Vector3(x - w / 2, y, z - d / 2),
      max: new THREE.Vector3(x + w / 2, y + h, z + d / 2),
    });
  }

  // Marcas de spawn coloridas no chão
  for (const [team, color] of [['orange', 0xff7a1a], ['blue', 0x2f7dff]]) {
    const z = team === 'orange' ? 17 : -17;
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 4),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(0, 0.01, z);
    scene.add(pad);
  }

  return { colliders, meshes };
}
