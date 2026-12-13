import * as THREE from 'three';
import { Character } from './character.js';

// Bonecos de treino do time azul. Alguns andam de um lado para o outro.
const SPOTS = [
  // x, z, amplitude do patrulhamento (0 = parado), velocidade
  [0, -8, 0, 0],
  [-6, -11, 3, 2.2],
  [6, -12, 0, 0],
  [-14, -7, 0, 0],
  [15, -3.5, 3, 3.5],
  [0, -12, 4, 4],
  [-9, 1, 2.5, 3],
];

export class Targets {
  constructor(scene) {
    this.list = [];
    this.hitMeshes = [];
    SPOTS.forEach(([x, z, amp, spd], i) => {
      const c = new Character('blue');
      c.root.position.set(x, 0, z);
      c.root.rotation.y = 0; // olhando para +z (lado laranja)
      c.root.rotation.y = Math.PI;
      scene.add(c.root);
      const t = { c, name: `Alvo ${i + 1}`, home: new THREE.Vector3(x, 0, z), amp, spd, t: Math.random() * 6, hp: 100, dead: 0, fall: 0 };
      c.root.traverse((o) => { if (o.isMesh) { o.userData.target = t; this.hitMeshes.push(o); } });
      this.list.push(t);
    });
  }

  damage(t, amount, head) {
    if (t.dead > 0) return { killed: false, ignored: true };
    t.hp -= amount;
    // pisca branco
    t.c.teamMat.emissive.setHex(0xffffff);
    t.flash = 0.06;
    if (t.hp <= 0) { t.dead = 3; t.hp = 0; return { killed: true }; }
    return { killed: false };
  }

  update(dt) {
    for (const t of this.list) {
      const c = t.c;
      if (t.flash > 0) { t.flash -= dt; if (t.flash <= 0) c.teamMat.emissive.setHex(0x000000); }
      if (t.dead > 0) {
        t.dead -= dt;
        t.fall = Math.min(1, t.fall + dt * 4);
        if (c.actions) c.animate(dt, 0, 'dead', 0);
        else c.root.rotation.x = -t.fall * Math.PI / 2 * 0.95; // cai para trás
        if (t.dead <= 0) { t.hp = 100; t.fall = 0; c.root.rotation.x = 0; t.t = 0; }
        continue;
      }
      let speed = 0, dir = 1;
      if (t.amp > 0) {
        t.t += dt;
        const w = t.spd / t.amp;
        c.root.position.x = t.home.x + Math.sin(t.t * w) * t.amp;
        const v = Math.cos(t.t * w) * t.spd;
        speed = Math.abs(v); dir = Math.sign(v) || 1;
      }
      // alvo olha para +Z; andar em +X é andar para a esquerda dele
      c.animate(dt, speed, 'stand', 0, { move: { x: -dir, z: 0 } });
    }
  }
}
