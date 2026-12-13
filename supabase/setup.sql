-- Arena 3x3 — rode este arquivo inteiro no Supabase: SQL Editor → New query → Run.
-- Pode rodar de novo sem problema.

-- 1) Lista de jogadores liberados
create table if not exists public.jogadores (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  nascimento  date not null,
  criado_em   timestamptz not null default now()
);
create unique index if not exists jogadores_nome_unico on public.jogadores (lower(nome));

-- Ninguém lê a tabela direto pela internet (protege as datas de nascimento).
alter table public.jogadores enable row level security;

-- 2) Função de entrada: só devolve id e nome se nome + nascimento baterem
create or replace function public.entrar(p_nome text, p_nascimento date)
returns table (id uuid, nome text)
language sql
security definer
set search_path = public
as $$
  select j.id, j.nome
  from public.jogadores j
  where lower(j.nome) = lower(trim(p_nome))
    and j.nascimento = p_nascimento
  limit 1;
$$;

revoke all on function public.entrar(text, date) from public;
grant execute on function public.entrar(text, date) to anon, authenticated;

-- 3) Cadastre os jogadores (até 10). Troque pelos nomes e datas reais (ano-mês-dia).
insert into public.jogadores (nome, nascimento) values
  ('Mikael', '2000-01-31')
  -- ,('Fulano', '1999-05-20')
  -- ,('Ciclano', '2001-11-02')
on conflict do nothing;
