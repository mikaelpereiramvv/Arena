// Camada de rede: Supabase Realtime (Broadcast + Presence) ou, para testes,
// BroadcastChannel entre abas do mesmo navegador. Mesma interface nos dois.
import { SUPABASE_URL, SUPABASE_KEY, LOCAL_MODE } from './config.js';

export const EVENTS = ['st', 'hit', 'die', 'start', 'round', 'end', 'over', 'quit'];
const ROOM = 'arena-sala-1';

let client = null;
export function supabase() {
  if (!client && !LOCAL_MODE) client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false },
    realtime: { params: { eventsPerSecond: 40 } },
  });
  return client;
}

export class Net {
  constructor(me) {
    this.me = me;               // { id, name }
    this.meta = { id: me.id, name: me.name, team: null, ready: false, joined: Date.now(), inGame: false };
    this.peers = new Map();     // id -> meta (inclui eu)
    this.handlers = {};
    this.onPeers = () => {};
    this.onStatus = () => {};
    this.connected = false;
  }

  on(event, fn) { this.handlers[event] = fn; }
  emitLocal(event, payload) { this.handlers[event]?.(payload); }

  connect() { return LOCAL_MODE ? this.connectLocal() : this.connectSupabase(); }

  // ---------- Supabase ----------
  connectSupabase() {
    const ch = supabase().channel(ROOM, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.me.id } },
    });
    for (const ev of EVENTS) ch.on('broadcast', { event: ev }, ({ payload }) => this.emitLocal(ev, payload));
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState();
      this.peers.clear();
      for (const key in state) {
        const metas = state[key];
        if (metas.length) this.peers.set(key, metas[metas.length - 1]);
      }
      this.peers.set(this.me.id, this.meta);
      this.onPeers(this.peers);
    });
    this.ch = ch;
    return new Promise((resolve, reject) => {
      ch.subscribe((status) => {
        this.onStatus(status);
        if (status === 'SUBSCRIBED') {
          this.connected = true;
          ch.track(this.meta);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.connected = false;
          reject(new Error('Não foi possível conectar ao servidor.'));
        } else if (status === 'CLOSED') this.connected = false;
      });
    });
  }

  // ---------- local (abas) ----------
  connectLocal() {
    const bc = new BroadcastChannel(ROOM);
    const seen = new Map(); // id -> último sinal
    bc.onmessage = ({ data }) => {
      if (data.t === 'b') this.emitLocal(data.e, data.p);
      else if (data.t === 'p') { seen.set(data.m.id, Date.now()); this.peers.set(data.m.id, data.m); this.onPeers(this.peers); }
      else if (data.t === 'l') { this.peers.delete(data.id); seen.delete(data.id); this.onPeers(this.peers); }
      else if (data.t === 'q') bc.postMessage({ t: 'p', m: this.meta });
    };
    this.bc = bc;
    this.peers.set(this.me.id, this.meta);
    bc.postMessage({ t: 'p', m: this.meta });
    bc.postMessage({ t: 'q' });
    this.localTimer = setInterval(() => {
      bc.postMessage({ t: 'p', m: this.meta });
      const now = Date.now();
      let changed = false;
      for (const [id, t] of seen) if (now - t > 3500) { seen.delete(id); this.peers.delete(id); changed = true; }
      if (changed) this.onPeers(this.peers);
    }, 1000);
    addEventListener('pagehide', () => bc.postMessage({ t: 'l', id: this.me.id }));
    this.connected = true;
    this.onStatus('SUBSCRIBED');
    setTimeout(() => this.onPeers(this.peers), 0);
    return Promise.resolve();
  }

  // ---------- envio ----------
  send(event, payload) {
    if (!this.connected) return;
    if (this.bc) this.bc.postMessage({ t: 'b', e: event, p: payload });
    else this.ch.send({ type: 'broadcast', event, payload });
  }

  // envia para todos E aplica em mim (para eventos de controle da partida)
  sendAll(event, payload) { this.send(event, payload); this.emitLocal(event, payload); }

  updateMeta(patch) {
    Object.assign(this.meta, patch);
    this.peers.set(this.me.id, this.meta);
    if (this.bc) this.bc.postMessage({ t: 'p', m: this.meta });
    else if (this.connected) this.ch.track(this.meta);
    this.onPeers(this.peers);
  }

  // host = quem está há mais tempo na sala (troca sozinho se ele sair)
  hostId() {
    let best = null;
    for (const m of this.peers.values()) if (!best || m.joined < best.joined || (m.joined === best.joined && m.id < best.id)) best = m;
    return best?.id;
  }
  isHost() { return this.hostId() === this.me.id; }

  leave() {
    if (this.bc) { this.bc.postMessage({ t: 'l', id: this.me.id }); clearInterval(this.localTimer); this.bc.close(); this.bc = null; }
    if (this.ch) { supabase().removeChannel(this.ch); this.ch = null; }
    this.connected = false;
    this.peers.clear();
  }
}
