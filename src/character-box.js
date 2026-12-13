import * as THREE from 'three';

// Boneco low-poly feito de caixas. Usado pelo jogador e pelos alvos.
// Frente do personagem = -Z.
export const TEAM_COLORS = { orange: 0xff7a1a, blue: 0x2f7dff };

const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.8 });
const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a77c, roughness: 0.8 });
const visorMat = new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.2, metalness: 0.5 });
const gunMat = new THREE.MeshStandardMaterial({ color: 0x24272d, roughness: 0.5, metalness: 0.4 });

function box(w, h, d, mat, x = 0, y = 0, z = 0, part = 'body') {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.userData.part = part;
  return m;
}

export class Character {
  constructor(team) {
    this.team = team;
    const teamMat = new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], roughness: 0.7 });
    this.teamMat = teamMat;

    this.root = new THREE.Group();
    this.hips = new THREE.Group();
    this.hips.position.y = 0.9;
    this.root.add(this.hips);

    this.legL = new THREE.Group(); this.legL.position.x = -0.13;
    this.legR = new THREE.Group(); this.legR.position.x = 0.13;
    this.legL.add(box(0.19, 0.9, 0.22, darkMat, 0, -0.45, 0));
    this.legR.add(box(0.19, 0.9, 0.22, darkMat, 0, -0.45, 0));
    this.hips.add(this.legL, this.legR);

    this.torso = new THREE.Group();
    this.hips.add(this.torso);
    this.torso.add(box(0.52, 0.62, 0.3, teamMat, 0, 0.31, 0));
    this.torso.add(box(0.5, 0.12, 0.32, darkMat, 0, 0.02, 0)); // cinto
    this.head = box(0.3, 0.3, 0.3, skinMat, 0, 0.8, 0, 'head');
    this.torso.add(this.head);
    this.head.add(box(0.26, 0.09, 0.04, visorMat, 0, 0.03, -0.16, 'head'));
    this.head.add(box(0.33, 0.1, 0.33, teamMat, 0, 0.13, 0, 'head')); // capacete

    // braços segurando a arma
    this.armR = box(0.13, 0.13, 0.5, teamMat, 0.24, 0.45, -0.2);
    this.armL = box(0.13, 0.13, 0.5, teamMat, -0.12, 0.42, -0.3);
    this.armL.rotation.y = -0.6;
    this.torso.add(this.armR, this.armL);

    this.gun = new THREE.Group();
    this.gun.position.set(0.12, 0.45, -0.45);
    this.gun.add(box(0.08, 0.12, 0.7, gunMat, 0, 0, -0.1, 'gun'));
    this.gun.add(box(0.05, 0.05, 0.3, gunMat, 0, 0.02, -0.6, 'gun'));
    this.gun.add(box(0.06, 0.18, 0.08, gunMat, 0, -0.13, 0.05, 'gun'));
    this.gun.add(box(0.07, 0.15, 0.1, gunMat, 0, -0.12, -0.25, 'gun'));
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.02, -0.78);
    this.gun.add(this.muzzle);
    this.torso.add(this.gun);

    this.phase = 0;
    this.recoil = 0;
  }

  setVisible(v) { this.root.visible = v; }

  // speed: velocidade horizontal; pose: 'stand' | 'crouch' | 'slide' | 'air'
  animate(dt, speed, pose, pitch = 0) {
    const sm = (cur, tgt, k) => cur + (tgt - cur) * (1 - Math.exp(-k * dt));
    let hipY = 0.9, hipRot = 0, legA = 0, legB = 0, torsoLean = 0;

    if (pose === 'slide') {
      hipY = 0.4; hipRot = 1.05; legA = 0.15; legB = 0.45; torsoLean = 0.75; // tronco quase em pé, pernas à frente
    } else if (pose === 'air') {
      legA = 0.5; legB = -0.25;
    } else {
      const amt = Math.min(speed / 6, 1);
      this.phase += dt * (3 + speed * 1.5);
      const s = Math.sin(this.phase) * 0.75 * amt;
      legA = s; legB = -s;
      if (pose === 'crouch') { hipY = 0.58; legA += 0.7; legB += 0.7; torsoLean = 0.25; }
      else torsoLean = Math.min(speed / 8.5, 1) * 0.12;
    }

    this.hips.position.y = sm(this.hips.position.y, hipY, 14);
    this.hips.rotation.x = sm(this.hips.rotation.x, hipRot, 12);
    this.legL.rotation.x = sm(this.legL.rotation.x, legA, 18);
    this.legR.rotation.x = sm(this.legR.rotation.x, legB, 18);
    // o tronco segue a mira vertical (parcialmente) e inclina ao correr
    this.torso.rotation.x = sm(this.torso.rotation.x, -torsoLean + pitch * 0.55, 16);
    this.recoil = Math.max(0, this.recoil - dt * 8);
    this.gun.position.z = -0.45 + this.recoil * 0.08;
  }
}
