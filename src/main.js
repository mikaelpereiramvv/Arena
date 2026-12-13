import * as THREE from 'three';
import { Input, IS_TOUCH } from './input.js';
import { makeTextures, setAnisotropy } from './textures.js';
import { buildMap, SPAWNS } from './map.js';
import { Player } from './player.js';
import { Character } from './character.js';
import { CameraRig } from './camera.js';
import { Weapon } from './weapon.js';
import { Targets } from './targets.js';
import { Hud } from './hud.js';
import { currentPlayer, verify, logout } from './auth.js';
import { Net } from './net.js';
import { Match } from './match.js';
import { Remotes } from './remotes.js';
import { TEAM_COLORS } from './character.js';
import { LOCAL_MODE, MAX_PER_TEAM } from './config.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');

// ---------- cena ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !IS_TOUCH || devicePixelRatio < 2, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, IS_TOUCH ? 1.25 : 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
setAnisotropy(renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const SKY = 0xa9c9e8;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 45, 110);

const camera = new THREE.PerspectiveCamera(76, 1, 0.05, 300);

scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b5f50, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(18, 30, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 80 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
scene.add(sun);

const tex = makeTextures();
const map = buildMap(scene, tex);

// ---------- jogador ----------
const input = new Input(canvas);
const player = new Player();
const me = new Character('orange');
scene.add(me.root);
const rig = new CameraRig(camera);
const weapon = new Weapon(scene, tex);
const targets = new Targets(scene);
const hud = new Hud();

const remotes = new Remotes(scene, {
  tracer: (a, b) => weapon.addTracer(a, b),
  flash: (pos) => weapon.showFlash(pos),
});

// entrada "vazia" (parado), usada quando o controle está bloqueado
const NO_INPUT = { axis: () => ({ x: 0, z: 0 }), wantsRun: () => false, down: () => false, hit: () => false, fire: false, aim: false };

let profile = currentPlayer();
let mode = null;        // 'train' | 'online'
let playing = false;    // controles ativos
let net = null, match = null;

function setTeamLook(team) {
  me.teamMat.color.setHex(TEAM_COLORS[team]);
  const em = document.querySelector('#hp .emblem');
  if (em) em.src = `./assets/ui/emblem-${team}.png`;
}

function respawnTrain() {
  const s = SPAWNS.orange[Math.floor(Math.random() * SPAWNS.orange.length)];
  player.spawn(s[0], s[1], 0);
  player.dead = false; player.hp = 100;
  rig.yaw = 0; rig.pitch = -0.08;
  weapon.refill();
}
respawnTrain();

weapon.onHit = ({ target, head, killed }) => {
  hud.hitmarker(killed);
  if (killed && mode === 'train') hud.kill(profile?.name || 'Você', target.name, head);
};

// ---------- telas ----------
const SCREENS = ['login', 'menu', 'lobby', 'pause'];
function show(name) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== name);
  if (name) hud.show(false);
}

function showMenu() {
  $('menu-name').textContent = profile.name;
  $('hud-name').textContent = profile.name;
  show('menu');
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-err').textContent = '';
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    profile = await verify($('in-name').value, $('in-birth').value);
    showMenu();
  } catch (err) { $('login-err').textContent = err.message; }
  if (btn) btn.disabled = false;
});
$('btn-logout').addEventListener('click', () => { logout(); profile = null; show('login'); });

$('btn-train').addEventListener('click', () => {
  mode = 'train';
  for (const t of targets.list) t.c.root.visible = true;
  setTeamLook('orange');
  hud.score(null); hud.banner(null);
  respawnTrain();
  input.start();
});

$('btn-play').addEventListener('click', () => input.start());
$('pause').addEventListener('click', (e) => { if (e.target === $('pause')) input.start(); });
$('btn-quit').addEventListener('click', () => {
  if (mode === 'online') {
    match.leave(true);
    net.updateMeta({ inGame: false, ready: false });
    mode = null;
    show('lobby');
    renderLobby();
  } else { mode = null; showMenu(); }
});

input.onLockChange = (locked) => {
  playing = locked;
  document.body.classList.toggle('playing', locked);
  if (locked) { show(null); hud.show(true); }
  else if (mode) {
    $('pause-title').textContent = mode === 'online' ? 'Partida em andamento' : 'Pausado';
    $('pause-sub').textContent = mode === 'online' ? 'O jogo continua enquanto você está aqui.' : '';
    $('btn-play').textContent = 'Continuar';
    show('pause');
  }
};

// ---------- online ----------
$('btn-online').addEventListener('click', async () => {
  show('lobby');
  $('lobby-err').textContent = '';
  $('lobby-status').textContent = 'Conectando…';
  if (net) { renderLobby(); return; }
  net = new Net(profile);
  match = new Match({
    net, player, rig, remotes, weapon, hud,
    ui: {
      enterGame() {
        mode = 'online';
        for (const t of targets.list) t.c.root.visible = false;
        setTeamLook(match.myTeam);
        $('pause-title').textContent = 'Partida começando!';
        $('pause-sub').textContent = `Você está no time ${match.myTeam === 'orange' ? 'Laranja' : 'Azul'}.`;
        $('btn-play').textContent = 'Entrar';
        if (!playing) show('pause'); else { show(null); hud.show(true); }
      },
      backToLobby() {
        mode = null;
        if (playing) input.stop();
        show('lobby');
        renderLobby();
      },
    },
  });
  net.onPeers = () => { renderLobby(); };
  net.onStatus = (st) => { if (st !== 'SUBSCRIBED') $('lobby-status').textContent = 'Conexão: ' + st; };
  try { await net.connect(); renderLobby(); }
  catch (err) { $('lobby-err').textContent = err.message; net.leave(); net = null; match = null; }
});

function renderLobby() {
  if (!net) return;
  const peers = [...net.peers.values()];
  const host = net.peers.get(net.hostId());
  $('lobby-status').textContent = (LOCAL_MODE ? 'Modo teste (abas deste navegador) · ' : 'Online · ') +
    `${peers.length} na sala · anfitrião: ${host ? host.name : '—'}`;
  for (const team of ['orange', 'blue']) {
    const ul = $('list-' + team);
    ul.innerHTML = '';
    const members = peers.filter((p) => p.team === team);
    for (const p of members) {
      const li = document.createElement('li');
      li.textContent = p.name + (p.inGame ? ' (jogando)' : '');
      if (p.ready) { const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = ' ✔'; li.appendChild(ok); }
      if (p.id === net.me.id) li.className = 'me';
      ul.appendChild(li);
    }
    const btn = document.querySelector(`.team.${team} button`);
    btn.disabled = net.meta.team === team || members.length >= MAX_PER_TEAM;
  }
  const none = peers.filter((p) => !p.team).map((p) => p.name);
  $('list-none').textContent = none.length ? 'Sem time: ' + none.join(', ') : '';
  const rb = $('btn-ready');
  rb.disabled = !net.meta.team;
  rb.classList.toggle('lit', !!net.meta.ready);
  rb.textContent = net.meta.ready ? 'Pronto ✔' : 'Estou pronto';
  const sb = $('btn-start');
  const isHost = net.isHost();
  sb.classList.toggle('hidden', !isHost);
  const cs = match.canStart();
  sb.disabled = !cs.ok;
  $('lobby-err').textContent = isHost && !cs.ok && peers.length > 1 ? cs.why : '';
}

for (const b of document.querySelectorAll('.team button')) {
  b.addEventListener('click', () => net && net.updateMeta({ team: b.dataset.team, ready: false }));
}
$('btn-ready').addEventListener('click', () => net && net.meta.team && net.updateMeta({ ready: !net.meta.ready }));
$('btn-start').addEventListener('click', () => match && match.hostStart());
$('btn-lobby-back').addEventListener('click', () => {
  if (net) { net.leave(); net = null; match = null; }
  remotes.clear();
  showMenu();
});

if (profile) showMenu(); else show('login');

// ---------- loop ----------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const STEP = 1 / 120;
let acc = 0;

function tick(dt) {
  const online = mode === 'online' && match;
  const canMove = playing && !player.dead && (!online || match.canMove);
  const inp = canMove ? input : NO_INPUT;

  if (playing) {
    rig.look(input.mouseDX, input.mouseDY, input.sensitivity);
    if (input.hit('KeyQ')) rig.shoulder *= -1;
  }
  acc += dt;
  while (acc >= STEP) {
    if (!player.dead) player.update(STEP, inp, map.colliders, rig.yaw, inp.fire || inp.aim);
    acc -= STEP;
  }

  // personagem acompanha o corpo físico
  me.root.position.copy(player.pos);
  me.root.rotation.y += Math.atan2(Math.sin(rig.yaw - me.root.rotation.y), Math.cos(rig.yaw - me.root.rotation.y)) * (1 - Math.exp(-20 * dt));
  me.root.rotation.x += ((player.dead ? -Math.PI / 2 * 0.95 : 0) - me.root.rotation.x) * (1 - Math.exp(-8 * dt));
  const pose = player.sliding ? 'slide' : !player.grounded ? 'air' : player.crouching ? 'crouch' : 'stand';
  me.animate(dt, player.hSpeed(), pose, rig.pitch);

  const dist = rig.update(dt, player, inp.aim, map.meshes);
  me.setVisible(dist > 0.7);

  me.root.updateMatrixWorld(true);
  const ctx = { input: inp, rig, player, character: me, solids: map.meshes, targets: online ? remotes : targets, camera };
  weapon.update(dt, ctx);
  if (online) { match.update(dt); remotes.update(dt); }
  else targets.update(dt);
  hud.update(dt, { player, weapon, spread: weapon.bloom + player.hSpeed() * 0.0025 + (player.grounded ? 0 : 0.035) });

  input.endFrame();
  renderer.render(scene, camera);
}

let last = performance.now();
let paused = false;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!paused) tick(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// gancho para testes automatizados
window.__game = {
  THREE, scene, player, rig, input, weapon, targets, remotes, renderer, camera,
  get net() { return net; }, get match() { return match; }, get mode() { return mode; },
  setPlaying(v) { if (v) { if (!mode) { mode = 'train'; } input.start(); } else input.stop(); playing = v; input.locked = v; if (v) { show(null); hud.show(true); } },
  stop() { paused = true; },
  step(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) tick(dt); },
};
