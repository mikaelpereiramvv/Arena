// Configuração do Supabase (Settings → API no painel).
// A chave "publishable" é pública: pode ficar aqui sem problema.
export const SUPABASE_URL = 'https://fhvuupmgvmtdcvovedjv.supabase.co'; // ex.: 'https://abcdxyz.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_kCKEC5v2ngXprPJTp0Gglw_N3BapW_H';

// Sem URL (ou com ?local na barra de endereço) o online funciona só entre
// abas do mesmo navegador — útil para testar sem servidor.
export const LOCAL_MODE = !SUPABASE_URL || new URLSearchParams(location.search).has('local');

export const ROUNDS_TO_WIN = 5;
export const MAX_PER_TEAM = 3;
export const SEND_HZ = 12; // estados por segundo de cada jogador (6 jogadores x 12 = 72 msg/s, abaixo do limite grátis)
