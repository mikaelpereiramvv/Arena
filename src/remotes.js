import * as THREE from 'three';
import { Character } from './character.js';

// Outros jogadores na partida online: recebem estados ~10x/s e são
// desenhados 120 ms "no passado", interpolando entre dois estados.
const DELAY = 150;      // ms de atraso de desenho (absorve variação da rede)
const EXTRAP = 100;     // ms máximos de previsão quando um pacote atrasa
const POSES = ['stand', 'crouch', 'slide', 'air'];
const _a = new THREE.Vector3();

function nameTag(text, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(text, 128, 32);
  g.fillStyle = color; g.fillText(text, 128, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.4, 1);
  s.position.y = 2.25;
  s.renderOrder = 10;
  return s;
}

export class Remotes {
  constructor(scene, fx) {
    this.scene = scene;
    this.fx = fx;               // { tracer(a, b), flash(pos) }
    this.map = new Map();
    this.hitMeshes = [];
    this.myTeam = null;
    this.sendHit = () => {};
  }

  ensure(id, name, team) {
    let r = this.map.get(id);
    if (r) return r;
    const c = new Character(team);
    this.scene.add(c.root);
    r = { id, name, team, c, buf: [], hp: 100, dead: false, fall: 0, pose: 'stand', speed: 0, pitch: 0 };
    c.root.traverse((o) => { if (o.isMesh) { o.userData.target = r; this.hitMeshes.push(o); } });
    if (team === this.myTeam) { r.tag = nameTag(name, team === 'orange' ? '#ffb070' : '#8fb8ff'); c.root.add(r.tag); }
    c.root.visible = false;
    this.map.set(id, r);
    return r;
  }

  remove(id) {
    const r = this.map.get(id);
    if (!r) return;
    this.scene.remove(r.c.root);
    this.hitMeshes = this.hitMeshes.filter((m) => m.userData.target !== r);
    this.map.delete(id);
  }

  clear() { for (const id of [...this.map.keys()]) this.remove(id); }

  resetRound() {
    for (const r of this.map.values()) {
      r.dead = false; r.hp = 100; r.fall = 0; r.buf.length = 0;
      r.c.root.rotation.x = 0; r.c.root.visible = false;
    }
  }

  setDead(id) {
    const r = this.map.get(id);
    if (r) { r.dead = true; r.hp = 0; }
  }

  onState(m) {
    const r = this.map.get(m.id);
    if (!r) return;
    const now = performance.now();
    // relógio do remetente → relógio local (menor atraso visto, relaxando devagar)
    let t = now;
    if (typeof m.t === 'number') {
      const off = now - m.t;
      r.off = r.off == null ? off : Math.min(off, r.off + 0.5);
      t = m.t + r.off;
      if (r.buf.length && t <= r.buf[r.buf.length - 1].t) return; // fora de ordem
    }
    r.buf.push({ t, x: m.p[0], y: m.p[1], z: m.p[2], yaw: m.y, pitch: m.pi, pose: POSES[m.po] || 'stand', sp: m.s });
    if (r.buf.length > 20) r.buf.shift();
    if (!r.dead && typeof m.hp === 'number') r.hp = m.hp;
    // tiros que ele deu desde o último envio
    if (m.f && m.f.length) {
      r.c.root.updateMatrixWorld(true);
      r.c.muzzle.getWorldPosition(_a);
      for (const e of m.f) { this.fx.tracer(_a, new THREE.Vector3(e[0], e[1], e[2])); }
      this.fx.flash(_a);
      r.c.recoil = 1;
      r.firingT = 0.3;
    }
  }

  // chamado pela arma quando acerto alguém
  damage(r, amount, head) {
    if (r.dead || r.team === this.myTeam) return { ignored: true };
    r.hp -= amount;
    this.sendHit(r.id, amount, head);
    r.c.teamMat.emissive.setHex(0xffffff);
    r.flash = 0.06;
    return { killed: r.hp <= 0 };
  }

  update(dt) {
    const rt = performance.now() - DELAY;
    for (const r of this.map.values()) {
      const c = r.c;
      if (r.flash > 0) { r.flash -= dt; if (r.flash <= 0) c.teamMat.emissive.setHex(0); }
      const b = r.buf;
      if (!b.length) continue;
      c.root.visible = true;

      // acha o par de estados em volta do tempo de render
      let s0 = b[0], s1 = b[0];
      for (let i = 0; i < b.length; i++) {
        if (b[i].t <= rt) s0 = b[i];
        if (b[i].t >= rt) { s1 = b[i]; break; }
        s1 = b[i];
      }
      let span = s1.t - s0.t;
      let k = span > 0 ? Math.min(1, Math.max(0, (rt - s0.t) / span)) : 1;
      // pacote atrasado: continua o movimento um pouco (até EXTRAP ms) em vez de congelar
      const last = b[b.length - 1];
      if (rt > last.t && b.length >= 2) {
        const prev = b[b.length - 2];
        s0 = prev; s1 = last; span = last.t - prev.t;
        k = span > 0 ? 1 + Math.min(EXTRAP, rt - last.t) / span : 1;
      }
      c.root.position.set(s0.x + (s1.x - s0.x) * k, s0.y + (s1.y - s0.y) * k, s0.z + (s1.z - s0.z) * k);
      let dy = s1.yaw - s0.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      c.root.rotation.y = s0.yaw + dy * k;
      const pose = k < 0.5 ? s0.pose : s1.pose;
      const pitch = s0.pitch + (s1.pitch - s0.pitch) * k;

      if (r.dead) {
        r.fall = Math.min(1, r.fall + dt * 4);
        if (c.actions) c.animate(dt, 0, 'dead', 0);
        else c.root.rotation.x = -r.fall * Math.PI / 2 * 0.95;
        if (r.tag) r.tag.visible = false;
        continue;
      }
      if (r.tag) r.tag.visible = true;
      c.root.rotation.x = 0;
      // direção do movimento no referencial do boneco
      let mx = 0, mz = 0;
      if (span > 0) {
        const vx = (s1.x - s0.x) / span * 1000, vz = (s1.z - s0.z) / span * 1000;
        const yaw = c.root.rotation.y, cs = Math.cos(yaw), sn = Math.sin(yaw);
        mx = vx * cs - vz * sn; mz = -(vx * sn + vz * cs);
        const l = Math.hypot(mx, mz); if (l > 0.1) { mx /= l; mz /= l; } else { mx = 0; mz = 0; }
      }
      c.animate(dt, s1.sp || 0, pose, pitch, { move: { x: mx, z: mz }, firing: r.firingT > 0 });
      r.firingT = (r.firingT || 0) - dt;
    }
  }
}

export function poseCode(player) {
  return player.sliding ? 2 : !player.grounded ? 3 : player.crouching ? 1 : 0;
}
