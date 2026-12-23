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

-- Fotos dos itens (bucket privado; só usuários logados veem, enviam e apagam)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do nothing;
create policy "fotos: ler" on storage.objects for select to authenticated using (bucket_id = 'fotos');
create policy "fotos: enviar" on storage.objects for insert to authenticated with check (bucket_id = 'fotos');
create policy "fotos: apagar" on storage.objects for delete to authenticated using (bucket_id = 'fotos');

-- Nota fiscal e documentos dos itens: o bucket "fotos" também aceita PDF
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','application/pdf'] where id = 'fotos';
