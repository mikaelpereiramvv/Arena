# Arena 3x3 — protótipo

Jogo para celular (funciona também no computador).

Tiro em terceira pessoa feito com Three.js, sem etapa de build. Funciona como PWA no GitHub Pages.

## Publicar no GitHub Pages
1. Crie um repositório (ex.: `arena`) e envie **todo o conteúdo desta pasta** para a raiz.
2. Vá em Settings → Pages → Source: *Deploy from a branch* → branch `main`, pasta `/ (root)`.
3. Depois de 1–2 minutos, o jogo fica em `https://SEU-USUARIO.github.io/arena/`.
4. No celular: Android/Chrome → menu ⋮ → "Instalar app". iPhone/Safari → Compartilhar → "Adicionar à Tela de Início" (instalado ele abre em tela cheia).

Ao publicar uma atualização, aumente `VERSION` em `sw.js` (ex.: `arena-v2`).

## Ligar o online (Supabase) — uma vez só
1. No Supabase: SQL Editor → New query → cole `supabase/setup.sql`, **troque os nomes e datas** dos jogadores no fim do arquivo e clique Run.
2. Em Realtime → Settings, deixe **desligado** "Private channels only" (o jogo usa canal público).
3. A URL e a chave pública já estão em `src/config.js`.

Para cadastrar mais alguém depois: Table Editor → jogadores → Insert row (nome + nascimento).

## Testar o online sem servidor
Abra duas abas com `?local` no fim do endereço (ex.: `http://localhost:8000/?local`). As abas jogam entre si.

## Testar no computador
Na pasta do projeto: `python3 -m http.server 8000` e abra `http://localhost:8000`.
(Abrir o index.html direto com duplo clique não funciona por causa dos módulos JS.)

## Controles
**Celular (deite o aparelho):** lado esquerdo da tela = joystick (empurrar até o fim para frente = correr) · arrastar no lado direito = câmera · ● atirar (arrastar o dedo no botão também mira) · ⤒ pular · ⤓ escorregar se estiver correndo, agachar se parado · ◎ mirar (liga/desliga) · R recarregar · ⇄ trocar ombro · ❚❚ pausar

**Computador:** WASD mover · Shift correr · Espaço pular · C agachar/escorregar (correndo) ·
clique esquerdo atirar · clique direito mirar · R recarregar · Q trocar ombro · Esc pausar

## Imagens (do ChatGPT)
Coloque os arquivos com estes nomes; o jogo usa automaticamente e,
se faltar algum, desenha um substituto em código:

- `assets/textures/floor.jpg`, `wall.jpg`, `crate.jpg`, `metal.jpg`
- `assets/fx/muzzle.png`
- `assets/ui/logo.png`, `menu-bg.jpg`, `emblem-orange.png`, `emblem-blue.png`
- Ícones: `icons/icon-192.png`, `icon-512.png`, `icon-512-maskable.png`

## Estrutura
- `src/player.js` — física e movimento (valores em `TUNING` no topo)
- `src/camera.js` — câmera sobre o ombro com colisão
- `src/character.js` — boneco low-poly e animações
- `src/weapon.js` — fuzil, dispersão, recuo, efeitos (valores em `RIFLE`)
- `src/map.js` — layout da arena (lista de caixas)
- `src/targets.js` — alvos de treino
- `src/auth.js` — nome + data de nascimento (confere no Supabase)
- `src/net.js` — Supabase Realtime (Broadcast + Presence)
- `src/match.js` — regras da partida 3x3 (rounds, placar, host)
- `src/remotes.js` — outros jogadores (interpolação)
- `src/config.js` — URL/chave do Supabase, rounds para vencer, envios por segundo
- `supabase/setup.sql` — tabela de jogadores e função de entrada
