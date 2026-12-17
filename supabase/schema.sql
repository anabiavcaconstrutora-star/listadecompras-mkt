-- Lista de compras · marketing VCA
-- Tabela única: cada registro é um documento JSON de uma coleção
-- (obras, itens, clientes, devolucoes, cotacoes, buscas).

create table if not exists public.registros (
  colecao       text        not null,
  id            text        not null,
  dados         jsonb       not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid       default auth.uid(),
  primary key (colecao, id)
);

alter table public.registros enable row level security;

-- Libera a tabela para a API só para usuários logados
revoke all on public.registros from anon;
grant select, insert, update, delete on public.registros to authenticated;

-- Só quem está logado (usuários cadastrados por você) lê e altera.
drop policy if exists "logados leem" on public.registros;
create policy "logados leem" on public.registros
  for select to authenticated using (true);

drop policy if exists "logados inserem" on public.registros;
create policy "logados inserem" on public.registros
  for insert to authenticated with check (true);

drop policy if exists "logados alteram" on public.registros;
create policy "logados alteram" on public.registros
  for update to authenticated using (true) with check (true);

drop policy if exists "logados apagam" on public.registros;
create policy "logados apagam" on public.registros
  for delete to authenticated using (true);

-- Atualiza a data e quem mexeu a cada alteração
create or replace function public.registros_tocar()
returns trigger language plpgsql as $$
begin
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;

drop trigger if exists registros_tocar on public.registros;
create trigger registros_tocar before insert or update on public.registros
  for each row execute function public.registros_tocar();

-- Atualização em tempo real entre quem está com o app aberto
alter table public.registros replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.registros;
exception when duplicate_object then null;
end $$;
