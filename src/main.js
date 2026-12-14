import * as THREE from 'three';
import { Input, IS_TOUCH } from './input.js';
import { makeTextures, setAnisotropy } from './textures.js';
import { loadMap, MAPS, DEFAULT_MAP } from './maps.js';
import { Player } from './player.js';
import { Character, loadCharacterModel } from './character.js';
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
import { Graphics, savedQuality, saveQuality } from './graphics.js';
import { FX } from './fx.js';
import { initAudio, play } from './audio.js';
import { AimAssist, savedAssist, saveAssist } from './aimassist.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');

// ---------- cena ----------
const gfx = new Graphics(canvas);
const { renderer, scene, camera } = gfx;
setAnisotropy(gfx.maxAniso);
const fx = new FX(scene);

const tex = makeTextures();
let mapName = (() => { try { return localStorage.getItem('arena_map') || DEFAULT_MAP; } catch { return DEFAULT_MAP; } })();
if (!MAPS[mapName]) mapName = DEFAULT_MAP;
let map = await loadMap(mapName, scene, tex, gfx);

// ---------- jogador ----------
const input = new Input(canvas);
const player = new Player();
await loadCharacterModel();
const me = new Character('orange');
scene.add(me.root);
const rig = new CameraRig(camera);
rig.colliders = map.colliders;
const weapon = new Weapon(scene, tex);
weapon.fx = fx;
const assist = new AimAssist(savedAssist(IS_TOUCH));
weapon.assist = assist;
const targets = new Targets(scene, map.targetSpots);

// troca de mapa (menu de treino ou início de partida online)
async function setMap(name) {
  if (!MAPS[name] || name === map.name) return;
  const next = await loadMap(name, scene, tex, gfx);
  map.dispose();
  map = next;
  rig.colliders = map.colliders;
  targets.setSpots(map.targetSpots);
  try { localStorage.setItem('arena_map', name); } catch {}
  const sel = document.getElementById('map-select'); if (sel) sel.value = name;
}
const hud = new Hud();

// dano recebido: tela vermelha + som + tremor
const _hudDamage = hud.damage.bind(hud);
hud.damage = () => { _hudDamage(); play('hurt'); fx.addShake(0.45); };

const remotes = new Remotes(scene, {
  tracer: (a, b) => weapon.addTracer(a, b),
  flash: (pos) => {
    weapon.showFlash(pos);
    const d = pos.distanceTo(camera.position);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    play('shot', { dist: d, pan: right.dot(pos.clone().sub(camera.position).normalize()) * 0.8, vol: 0.9 });
  },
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
  const s = map.spawns.orange[Math.floor(Math.random() * map.spawns.orange.length)];
  player.spawn(s[0], s[1], 0, s[2] || 0);
  player.dead = false; player.hp = 100;
  rig.yaw = 0; rig.pitch = -0.08;
  weapon.refill();
}
respawnTrain();

weapon.onHit = ({ target, head, killed }) => {
  hud.hitmarker(killed);
  play(killed ? 'kill' : 'hit', { vol: head ? 1 : 0.8 });
  if (killed && mode === 'train') hud.kill(profile?.name || 'Você', target.name, head);
};

// ---------- seletor de mapa (treino e anfitrião da partida online) ----------
{
  const sel = document.getElementById('map-select');
  for (const [k, v] of Object.entries(MAPS)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; sel.appendChild(o); }
  sel.value = map.name;
  sel.addEventListener('change', async () => { sel.disabled = true; await setMap(sel.value); sel.disabled = false; });
  const as = document.getElementById('assist-select');
  as.value = assist.level;
  as.addEventListener('change', () => { assist.setLevel(as.value); saveAssist(as.value); });
  const qs = document.getElementById('quality-select');
  qs.value = savedQuality();
  qs.addEventListener('change', () => { saveQuality(qs.value); location.reload(); });
}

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
    spawns: () => map.spawns,
    mapName: () => map.name,
    ui: {
      setMap,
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
    `${peers.length} na sala · anfitrião: ${host ? host.name : '—'}` + (net.isHost() ? ` · mapa: ${MAPS[map.name].label}` : '');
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

// áudio só pode começar depois de um toque/clique
addEventListener('pointerdown', () => initAudio(), { capture: true });
document.addEventListener('click', (e) => { if (e.target.closest('button')) play('click', { vol: 0.6 }); }, true);

if (profile) showMenu(); else show('login');

// ---------- loop ----------
function resize() { gfx.resize(); }
addEventListener('resize', resize);
resize();

const STEP = 1 / 120;
let acc = 0;
let wasGrounded = true, wasSliding = false, stepAcc = 0, frameN = 0, aimBlocked = false;
if (new URLSearchParams(location.search).has('debug')) document.body.classList.add('debug');

function tick(dt) {
  const online = mode === 'online' && match;
  const canMove = playing && !player.dead && (!online || match.canMove);
  const inp = canMove ? input : NO_INPUT;

  // auxílio de mira (antes de girar a câmera: o atrito muda a sensibilidade)
  if (canMove) {
    const enemies = [];
    if (online) { for (const r of remotes.map.values()) if (!r.dead && r.team !== match.myTeam && r.c.root.visible) enemies.push(r.c.root.position); }
    else for (const t of targets.list) if (t.dead <= 0 && t.c.root.visible) enemies.push(t.c.root.position);
    assist.update(dt, { rig, camera, enemies, solids: map.meshes, firing: input.fire, aiming: input.aim, moving: player.hSpeed() > 1 });
  } else rig.sensMul = 1;

  if (playing) {
    rig.look(input.mouseDX, input.mouseDY, input.sensitivity);
    if (input.hit('KeyQ')) rig.shoulder *= -1;
  }
  acc += dt;
  while (acc >= STEP) {
    if (!player.dead) player.update(STEP, inp, map.colliders, rig.yaw, inp.fire);
    acc -= STEP;
  }

  // personagem acompanha o corpo físico
  me.root.position.copy(player.pos);
  me.root.rotation.y += Math.atan2(Math.sin(rig.yaw - me.root.rotation.y), Math.cos(rig.yaw - me.root.rotation.y)) * (1 - Math.exp(-20 * dt));
  if (!me.actions) me.root.rotation.x += ((player.dead ? -Math.PI / 2 * 0.95 : 0) - me.root.rotation.x) * (1 - Math.exp(-8 * dt));
  const pose = player.dead ? 'dead' : player.sliding ? 'slide' : !player.grounded ? 'air' : player.crouching ? 'crouch' : 'stand';
  me.animate(dt, player.hSpeed(), pose, rig.aimPitch, { move: { x: player.moveInput.x, z: player.moveInput.y }, firing: canMove && input.fire });

  // sons de movimento + poeira
  if (player.grounded && !wasGrounded && !player.dead) {
    const imp = player.landImpact;
    if (imp > 0.15) { play('land', { vol: 0.4 + imp * 0.6 }); fx.kick(player.pos, player.vel, 6); fx.addShake(imp * 0.35); }
  }
  if (!player.grounded && wasGrounded && player.vel.y > 2) play('jump');
  if (player.sliding && !wasSliding) { play('slide', { vol: 0.9 }); }
  if (player.sliding && Math.random() < dt * 30) fx.kick(player.pos, player.vel, 1);
  if (player.grounded && !player.sliding) {
    stepAcc += player.hSpeed() * dt;
    const stride = player.running ? 2.6 : player.crouching ? 1.4 : 2.0;
    if (stepAcc > stride) { stepAcc = 0; if (!player.crouching) play('step', { vol: player.running ? 0.55 : 0.35 }); }
  }
  wasGrounded = player.grounded; wasSliding = player.sliding;

  rig.shake = fx.shake;
  const dist = rig.update(dt, player, inp.aim, map.meshes);
  fx.update(dt);
  me.setVisible(dist > 0.7);

  me.root.updateMatrixWorld(true);
  const ctx = { input: inp, rig, player, character: me, solids: map.meshes, targets: online ? remotes : targets, camera };
  weapon.update(dt, ctx);
  if (online) { match.update(dt); remotes.update(dt); }
  else targets.update(dt);
  if ((frameN = (frameN + 1) % 4) === 0) aimBlocked = canMove && weapon.blocked(ctx);
  hud.update(dt, { player, weapon, blocked: aimBlocked, spread: weapon.bloom + player.hSpeed() * 0.0025 + (player.grounded ? 0 : 0.035) + (1 - rig.aimT) * 0.008 });

  // sombra do sol acompanha o jogador (mapas grandes), em passos para não "tremer"
  const sx = Math.round(player.pos.x / 4) * 4, sz = Math.round(player.pos.z / 4) * 4;
  gfx.sun.target.position.set(sx, 0, sz);
  gfx.sun.position.set(sx, 0, sz).addScaledVector(gfx.sunDir, 60);

  input.endFrame();
  gfx.render();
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
