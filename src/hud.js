const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = $('hud');
    this.hp = $('hp-val');
    this.ammo = $('ammo-val');
    this.res = $('ammo-res');
    this.state = $('hud-state');
    this.speed = $('hud-speed');
    this.fps = $('hud-fps');
    this.name = $('hud-name');
    this.reload = $('reload');
    this.hit = $('hitmarker');
    this.feed = $('killfeed');
    this.cross = $('crosshair');
    this.hitT = 0;
    this.frames = 0; this.fpsT = 0;
    this.last = {};
    this.scoreEl = $('score');
    this.bannerEl = $('banner');
    this.dmgEl = $('dmg');
  }

  score(sc, myTeam) {
    if (!sc) { this.scoreEl.classList.add('hidden'); return; }
    this.scoreEl.classList.remove('hidden');
    this.scoreEl.querySelector('.so').textContent = sc.orange;
    this.scoreEl.querySelector('.sb').textContent = sc.blue;
    this.scoreEl.dataset.team = myTeam || '';
  }

  clock(t) {
    t = Math.max(0, Math.ceil(t));
    this.set('clk', this.scoreEl.querySelector('.clk'), Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'));
  }

  banner(title, sub = '', team = '') {
    if (!title) { this.bannerEl.classList.add('hidden'); this.last.bn = null; return; }
    const key = title + '|' + sub + '|' + team;
    if (this.last.bn === key) return;
    this.last.bn = key;
    this.bannerEl.classList.remove('hidden');
    this.bannerEl.dataset.team = team;
    this.bannerEl.querySelector('b').textContent = title;
    this.bannerEl.querySelector('small').textContent = sub;
  }

  damage() {
    this.dmgEl.classList.remove('show');
    void this.dmgEl.offsetWidth;
    this.dmgEl.classList.add('show');
    clearTimeout(this.dmgT);
    this.dmgT = setTimeout(() => this.dmgEl.classList.remove('show'), 80);
  }

  show(v) { this.el.classList.toggle('hidden', !v); }

  set(key, el, val) { if (this.last[key] !== val) { this.last[key] = val; el.textContent = val; } }

  hitmarker(kill) {
    this.hit.classList.remove('show', 'kill');
    void this.hit.offsetWidth;
    this.hit.classList.add('show');
    if (kill) this.hit.classList.add('kill');
    this.hitT = kill ? 0.25 : 0.1;
  }

  kill(killer, victim, head, kTeam = 'orange', vTeam = 'blue') {
    const d = document.createElement('div');
    const c = (t) => (t === 'blue' ? 'b' : 'o');
    d.innerHTML = `<span class="${c(kTeam)}"></span> ➜ <span class="${c(vTeam)}"></span>${head ? ' 🎯' : ''}`;
    d.children[0].textContent = killer;
    d.children[1].textContent = victim;
    this.feed.prepend(d);
    while (this.feed.children.length > 5) this.feed.lastChild.remove();
    setTimeout(() => d.remove(), 5000);
  }

  update(dt, { player, weapon, spread, blocked }) {
    this.cross.classList.toggle('blocked', !!blocked);
    // anel de munição em volta do botão de tiro (celular)
    const off = Math.round(289 * (1 - weapon.ammo / 30));
    if (this.last.ring !== off) { this.last.ring = off; document.getElementById('t-fire')?.style.setProperty('--ammo-off', off); }
    this.set('hp', this.hp, player.hp);
    this.set('ammo', this.ammo, weapon.ammo);
    this.set('res', this.res, '/ ' + weapon.reserve);
    this.set('st', this.state, player.state);
    this.set('sp', this.speed, player.hSpeed().toFixed(1) + ' m/s');
    this.reload.classList.toggle('hidden', !(weapon.reloading > 0));
    this.cross.style.setProperty('--gap', (5 + spread * 500).toFixed(1) + 'px');

    if (this.hitT > 0) { this.hitT -= dt; if (this.hitT <= 0) this.hit.classList.remove('show'); }

    this.frames++; this.fpsT += dt;
    if (this.fpsT >= 0.5) { this.set('fps', this.fps, Math.round(this.frames / this.fpsT) + ' fps'); this.frames = 0; this.fpsT = 0; }
  }
}
