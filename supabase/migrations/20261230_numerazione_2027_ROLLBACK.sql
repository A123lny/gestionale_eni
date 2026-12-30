-- Toglie la numerazione 2027. Le bozze senza numero lo ricevono dal contatore,
-- riallineato all'ultimo numero emesso.
begin;
drop trigger if exists fatture_numerazione on public.fatture;
drop function if exists public._fatture_numerazione();

insert into public.fatturazione_progressivo (anno, tipo_documento, ultimo_numero)
select anno, tipo_documento, coalesce(max(numero), 0) from public.fatture
 where anno >= 2027 group by anno, tipo_documento
on conflict (anno, tipo_documento) do update set ultimo_numero = excluded.ultimo_numero;

do $$
declare r record; n int;
begin
  for r in select id, anno, tipo_documento from public.fatture where numero is null order by created_at, id loop
    n := public.get_prossimo_numero_documento(r.anno, r.tipo_documento);
    update public.fatture set numero = n,
      numero_formattato = case when r.tipo_documento = 'RICEVUTA' then 'R' else '' end || n || '/' || r.anno
     where id = r.id;
  end loop;
end $$;

drop index if exists public.fatture_numero_unico_dal_2027;
alter table public.fatture alter column numero set not null;
commit;
