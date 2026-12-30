-- Numerazione fatture e ricevute dal 2027
--
-- Prima: la bozza prendeva subito il numero (eliminandola restava un buco) e
-- niente impediva due documenti con lo stesso numero (ricevuta R7/2026).
-- Dal 2027 (anno di data_emissione), per fatture e ricevute:
--   - bozza e "in attesa": numero NULL, numero_formattato 'Bozza';
--   - il numero lo assegna SOLO il database quando lo stato diventa EMESSA o
--     PAGATA: ultimo usato + 1, una emissione alla volta;
--   - un numero assegnato non cambia, il documento non torna bozza e non si
--     elimina: si annulla, e il numero resta suo;
--   - indice univoco come ultima difesa.
--
-- I documenti 2026 NON vengono toccati e continuano come prima. Eccezione: una
-- bozza 2026 a cui si cambia la data di emissione in una del 2027 diventa una
-- bozza 2027, senza numero.
--
-- salva_fattura non cambia: il numero che propone per il 2027 viene ignorato.
-- Compatibile col JS vecchio ancora in cache. Si puo' rilanciare.
-- Annullamento: 20261230_numerazione_2027_ROLLBACK.sql

begin;

alter table public.fatture alter column numero drop not null;

create unique index if not exists fatture_numero_unico_dal_2027
  on public.fatture (anno, tipo_documento, numero)
  where anno >= 2027;

create or replace function public._fatture_numerazione()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
as $$
declare
  c_primo_anno constant int := 2027;
  v_emesso boolean;
begin
  if tg_op = 'DELETE' then
    if old.anno >= c_primo_anno and old.numero is not null then
      raise exception 'Il documento % ha già un numero: si può annullare, non eliminare.', old.numero_formattato;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    -- Documento 2026 gia' numerato: come prima, salvo bozza spostata al 2027
    if old.anno < c_primo_anno and old.numero is not null
       and not (old.stato in ('BOZZA', 'IN_ATTESA')
                and new.data_emissione is distinct from old.data_emissione
                and extract(year from new.data_emissione) >= c_primo_anno) then
      return new;
    end if;

    -- Documento 2027 gia' numerato: il numero e' definitivo
    if old.anno >= c_primo_anno and old.numero is not null then
      if new.numero is distinct from old.numero
         or new.anno is distinct from old.anno
         or new.numero_formattato is distinct from old.numero_formattato
         or new.tipo_documento is distinct from old.tipo_documento
         or extract(year from new.data_emissione)::int <> old.anno then
        raise exception 'Il numero del documento % è definitivo e non si può cambiare.', old.numero_formattato;
      end if;
      if coalesce(new.stato, 'BOZZA') in ('BOZZA', 'IN_ATTESA') then
        raise exception 'Il documento % è già emesso: non può tornare bozza.', old.numero_formattato;
      end if;
      return new;
    end if;
  elsif extract(year from new.data_emissione) < c_primo_anno then
    return new;  -- nuovo documento 2026: come prima
  end if;

  -- Da qui: documento ancora senza numero
  new.anno := extract(year from new.data_emissione)::int;
  new.tipo_documento := coalesce(new.tipo_documento, 'FATTURA');
  v_emesso := coalesce(new.stato, 'BOZZA') in ('EMESSA', 'PAGATA');

  if not v_emesso then
    new.numero := null;
    new.numero_formattato := 'Bozza';
    return new;
  end if;

  if new.anno < c_primo_anno then
    -- Bozza 2027 riportata a una data del 2026: contatore del 2026
    new.numero := public.get_prossimo_numero_documento(new.anno, new.tipo_documento);
  else
    -- Una emissione alla volta: la seconda aspetta e vede il numero della prima
    perform pg_advisory_xact_lock(hashtext('fatture_numero_' || new.tipo_documento), new.anno);
    select coalesce(max(f.numero), 0) + 1 into new.numero
      from public.fatture f
     where f.anno = new.anno and f.tipo_documento = new.tipo_documento;
  end if;
  new.numero_formattato := case when new.tipo_documento = 'RICEVUTA' then 'R' else '' end
                           || new.numero || '/' || new.anno;
  return new;
end;
$$;

revoke all on function public._fatture_numerazione() from public, anon, authenticated;

drop trigger if exists fatture_numerazione on public.fatture;
create trigger fatture_numerazione
  before insert or update or delete on public.fatture
  for each row execute function public._fatture_numerazione();

commit;

-- Controllo finale: deve dire tutto 'OK'
select 'Regola attiva' as controllo,
       case when exists (select 1 from pg_trigger where tgrelid = 'public.fatture'::regclass
                          and tgname = 'fatture_numerazione' and tgenabled = 'O') then 'OK' else 'MANCA' end as esito
union all
select 'Numeri doppi impossibili',
       case when to_regclass('public.fatture_numero_unico_dal_2027') is not null then 'OK' else 'MANCA' end
union all
select 'Documenti 2026: ' || count(*) || ', tutti con il numero',
       case when count(*) = count(numero) then 'OK' else 'CONTROLLARE' end
  from public.fatture where anno = 2026;
