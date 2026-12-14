// Partida online 3x3 por rounds de eliminação.
// Cada jogador manda o próprio estado; quem atira decide o acerto; quem
// morre avisa todos; o host (mais antigo na sala) controla rounds e placar.
import { ROUNDS_TO_WIN, SEND_HZ, MAX_PER_TEAM } from './config.js';
import { poseCode } from './remotes.js';

const COUNTDOWN = 3;
const ROUND_TIME = 120;
const BETWEEN = 4;
const r2 = (v) => Math.round(v * 100) / 100;

export class Match {
  constructor({ net, player, rig, remotes, weapon, hud, ui, spawns, mapName }) {
    Object.assign(this, { net, player, rig, remotes, weapon, hud, ui, spawns, mapName });
    this.state = 'lobby';
    this.roster = [];
    this.scores = { orange: 0, blue: 0 };
    this.round = 0;
    this.dead = new Set();
    this.quit = new Set();
    this.mapReady = Promise.resolve();
    this.timer = 0;
    this.sendT = 0;
    this.shots = [];
    this.myTeam = null;

    remotes.sendHit = (victim, d, head) => net.send('hit', { s: net.me.id, v: victim, d, h: head ? 1 : 0, r: this.round });
    weapon.onShot = (end) => { if (this.active) this.shots.push([r2(end.x), r2(end.y), r2(end.z)]); };

    net.on('st', (m) => this.active && remotes.onState(m));
    net.on('start', (m) => this.onStart(m));
    net.on('round', (m) => this.onRound(m));
    net.on('hit', (m) => this.onHit(m));
    net.on('die', (m) => this.onDie(m));
    net.on('end', (m) => this.onEnd(m));
    net.on('over', (m) => this.onOver(m));
    net.on('quit', ({ id }) => {
      if (!this.active) return;
      this.quit.add(id);
      this.dead.add(id);
      this.remotes.remove(id);
      this.checkRoundEnd();
    });
    // alguém fechou o app no meio da partida
    
  }

  get active() { return this.state !== 'lobby'; }
  get canMove() { return this.state === 'live' && !this.player.dead; }
  name(id) { return this.roster.find((p) => p.id === id)?.name || '?'; }
  team(id) { return this.roster.find((p) => p.id === id)?.team; }

  // ---------- lobby ----------
  canStart() {
    const peers = [...this.net.peers.values()];
    const o = peers.filter((p) => p.team === 'orange'), b = peers.filter((p) => p.team === 'blue');
    if (!o.length || !b.length) return { ok: false, why: 'Precisa de pelo menos 1 jogador em cada time.' };
    if (o.length > MAX_PER_TEAM || b.length > MAX_PER_TEAM) return { ok: false, why: 'Máximo de 3 por time.' };
    if (![...o, ...b].every((p) => p.ready)) return { ok: false, why: 'Esperando todos ficarem prontos.' };
    if (peers.some((p) => p.inGame)) return { ok: false, why: 'Há uma partida em andamento.' };
    return { ok: true };
  }

  hostStart() {
    if (!this.net.isHost() || !this.canStart().ok) return;
    const roster = [...this.net.peers.values()]
      .filter((p) => p.team)
      .sort((a, b) => a.joined - b.joined)
      .map((p) => ({ id: p.id, name: p.name, team: p.team }));
    this.net.sendAll('start', { roster, map: this.mapName() });
    this.net.sendAll('round', { n: 1, scores: { orange: 0, blue: 0 } });
  }

  async onStart({ roster, map }) {
    if (!roster.some((p) => p.id === this.net.me.id)) return; // não estou nessa partida
    this.roster = roster;
    this.mapReady = map ? this.ui.setMap(map) : Promise.resolve();   // todos jogam no mapa escolhido pelo anfitrião
    this.myTeam = this.team(this.net.me.id);
    this.remotes.clear();
    this.remotes.myTeam = this.myTeam;
    for (const p of roster) if (p.id !== this.net.me.id) this.remotes.ensure(p.id, p.name, p.team);
    this.scores = { orange: 0, blue: 0 };
    this.quit.clear();
    this.net.updateMeta({ inGame: true, ready: false });
    this.ui.enterGame();
  }

  async onRound({ n, scores }) {
    if (!this.roster.length) return;
    await this.mapReady;
    this.round = n;
    this.scores = scores;
    this.dead.clear();
    for (const q of this.quit) this.dead.add(q);
    // spawn pela ordem dentro do time
    const mates = this.roster.filter((p) => p.team === this.myTeam);
    const idx = Math.max(0, mates.findIndex((p) => p.id === this.net.me.id));
    const sp = this.spawns()[this.myTeam];
    const s = sp[idx % sp.length];
    this.player.spawn(s[0], s[1], 0, s[2] || 0);
    this.player.dead = false;
    this.player.hp = 100;
    this.rig.yaw = this.myTeam === 'orange' ? 0 : Math.PI;
    this.rig.pitch = -0.08;
    this.weapon.refill();
    this.remotes.resetRound();
    this.state = 'countdown';
    this.timer = COUNTDOWN;
    this.hud.score(this.scores, this.myTeam);
  }

  onHit({ s, v, d, h, r }) {
    if (v !== this.net.me.id || r !== this.round || this.player.dead || this.state !== 'live') return;
    if (this.team(s) === this.myTeam || this.dead.has(s)) return;  // tiro de quem já morreu não conta
    this.player.hp = Math.max(0, this.player.hp - Math.min(d, 60));
    this.hud.damage();
    if (this.player.hp <= 0) this.net.sendAll('die', { v, k: s, h, r });
  }

  onDie({ v, k, h, r }) {
    if (r !== this.round || this.dead.has(v)) return;
    this.dead.add(v);
    if (v === this.net.me.id) { this.player.dead = true; this.player.hp = 0; }
    else this.remotes.setDead(v);
    this.hud.kill(this.name(k), this.name(v), h, this.team(k), this.team(v));
    if (k === this.net.me.id) this.hud.hitmarker(true);
    this.graceT = 0.25;   // espera um pouco: se for troca de tiros, as duas mortes contam (empate)
  }

  // só o host decide o fim do round
  checkRoundEnd(timeUp = false) {
    if (!this.net.isHost() || this.state !== 'live') return;
    const alive = { orange: 0, blue: 0 };
    for (const p of this.roster) {
      const here = this.net.peers.has(p.id) && !this.quit.has(p.id);
      if (here && !this.dead.has(p.id)) alive[p.team]++;
    }
    let w = null;
    if (!alive.orange && !alive.blue) w = 'draw';
    else if (!alive.orange) w = 'blue';
    else if (!alive.blue) w = 'orange';
    else if (timeUp) w = alive.orange > alive.blue ? 'orange' : alive.blue > alive.orange ? 'blue' : 'draw';
    if (!w) return;
    const scores = { ...this.scores };
    if (w !== 'draw') scores[w]++;
    this.net.sendAll('end', { w, scores, r: this.round });
  }

  onEnd({ w, scores, r }) {
    if (r !== this.round) return;
    this.scores = scores;
    this.state = 'roundEnd';
    this.timer = BETWEEN;
    this.hud.score(scores, this.myTeam);
    const txt = w === 'draw' ? 'EMPATE' : w === this.myTeam ? 'ROUND GANHO' : 'ROUND PERDIDO';
    this.hud.banner(txt, `${scores.orange} × ${scores.blue}`, w === 'draw' ? '' : w);
  }

  onOver({ w, scores }) {
    this.state = 'over';
    this.timer = 6;
    this.hud.score(scores, this.myTeam);
    this.hud.banner(w === this.myTeam ? 'VITÓRIA!' : 'DERROTA', `${scores.orange} × ${scores.blue}`, w);
  }

  leave(announce = false) {
    if (announce && this.active) this.net.send('quit', { id: this.net.me.id });
    this.state = 'lobby';
    this.roster = [];
    this.remotes.clear();
    this.player.dead = false;
    this.hud.banner(null);
    this.hud.score(null);
  }

  // ---------- por frame ----------
  update(dt) {
    if (!this.active) return;
    const host = this.net.isHost();

    if (this.state === 'countdown') {
      this.timer -= dt;
      this.hud.banner(Math.ceil(this.timer).toString(), `Round ${this.round}`, this.myTeam);
      if (this.timer <= 0) { this.state = 'live'; this.timer = ROUND_TIME; this.hud.banner(null); }
    } else if (this.state === 'live') {
      this.timer -= dt;
      this.hud.clock(this.timer);
      if (host) {
        // quem saiu da sala conta como morto
        if (this.graceT > 0) this.graceT -= dt;
        else this.checkRoundEnd(this.timer <= 0);
      }
      if (this.player.dead) this.hud.banner('VOCÊ MORREU', 'aguardando o fim do round', '');
    } else if (this.state === 'roundEnd') {
      this.timer -= dt;
      if (this.timer <= 0 && host) {
        this.timer = 99; // evita mandar de novo (antes do envio: o envio já muda o estado)
        const s = this.scores;
        const present = (t) => this.roster.some((p) => p.team === t && this.net.peers.has(p.id) && !this.quit.has(p.id));
        if (!present('orange') || !present('blue')) {
          // um time inteiro saiu: fim de jogo
          this.net.sendAll('over', { w: present('orange') ? 'orange' : 'blue', scores: s });
        } else if (s.orange >= ROUNDS_TO_WIN || s.blue >= ROUNDS_TO_WIN) {
          this.net.sendAll('over', { w: s.orange > s.blue ? 'orange' : 'blue', scores: s });
        } else {
          this.net.sendAll('round', { n: this.round + 1, scores: s });
        }
      }
    } else if (this.state === 'over') {
      this.timer -= dt;
      if (this.timer <= 0) { this.leave(); this.net.updateMeta({ inGame: false, ready: false }); this.ui.backToLobby(); return; }
    }

    // meu estado para os outros
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = Math.max(0, this.sendT + 1 / SEND_HZ);   // ritmo fixo (não acumula atraso)
      const p = this.player;
      this.net.send('st', {
        id: this.net.me.id, t: Math.round(performance.now()),
        p: [r2(p.pos.x), r2(p.pos.y), r2(p.pos.z)],
        y: r2(this.rig.yaw), pi: r2(this.rig.aimPitch),
        po: poseCode(p), s: r2(p.hSpeed()), hp: p.hp,
        f: this.shots.length ? this.shots.splice(0) : undefined,
      });
    }
  }
}
