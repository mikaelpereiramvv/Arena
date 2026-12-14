import * as THREE from 'three';
import { Character } from './character.js';

// Bonecos de treino do time azul. Alguns andam de um lado para o outro.
export class Targets {
  constructor(scene, spots) {
    this.list = [];
    this.hitMeshes = [];
    spots.forEach(([x, z, amp, spd], i) => {
      const c = new Character('blue');
      c.root.position.set(x, 0, z);
      c.root.rotation.y = 0; // olhando para +z (lado laranja)
      c.root.rotation.y = Math.PI;
      scene.add(c.root);
      const t = { c, name: `Alvo ${i + 1}`, home: new THREE.Vector3(x, 0, z), amp, spd, t: Math.random() * 6, hp: 100, dead: 0, fall: 0 };
      // bonecos de treino não projetam sombra (economiza muitos draw calls no celular)
      c.root.traverse((o) => { if (o.isMesh) { o.userData.target = t; o.castShadow = false; this.hitMeshes.push(o); } });
      this.list.push(t);
    });
  }

  // troca de mapa: reposiciona os bonecos existentes
  setSpots(spots) {
    this.list.forEach((t, i) => {
      const [x, z, amp, spd] = spots[i % spots.length];
      t.home.set(x, 0, z); t.amp = amp; t.spd = spd; t.t = 0;
      t.c.root.position.set(x, t.c.root.position.y, z);
      t.c.root.visible = i < spots.length;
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
