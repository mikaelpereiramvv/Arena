// Identificação: nome + data de nascimento, conferidos na tabela "jogadores"
// do Supabase (função entrar). Em modo local aceita qualquer nome.
import { LOCAL_MODE } from './config.js';
import { supabase } from './net.js';

const KEY = 'arena_player';

export function currentPlayer() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    return p && p.id ? p : null;
  } catch { return null; }
}

export function logout() {
  try { localStorage.removeItem(KEY); } catch {}
}

function localId(name) {
  let h = 2166136261;
  for (const ch of name.toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return 'local-' + (h >>> 0).toString(16) + '-' + Math.random().toString(16).slice(2, 6);
}

export async function verify(name, birth) {
  name = (name || '').trim();
  if (name.length < 2) throw new Error('Nome muito curto.');
  if (!/^[\p{L}\p{N} _.-]+$/u.test(name)) throw new Error('Use só letras, números, espaço, _ . -');
  if (!birth || isNaN(new Date(birth + 'T12:00:00'))) throw new Error('Data inválida.');

  let player;
  if (LOCAL_MODE) {
    player = { id: localId(name), name, birth };
  } else {
    if (!navigator.onLine) throw new Error('Sem internet.');
    const { data, error } = await supabase().rpc('entrar', { p_nome: name, p_nascimento: birth });
    if (error) throw new Error('Erro no servidor: ' + error.message);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error('Nome ou data de nascimento não conferem.');
    player = { id: row.id, name: row.nome, birth };
  }
  try { localStorage.setItem(KEY, JSON.stringify(player)); } catch {}
  return player;
}
