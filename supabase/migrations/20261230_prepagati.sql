-- Clienti prepagati (dal 2027)
--
-- Ricarica = documento di acconto per tutto l'importo; a fine mese il documento
-- dei consumi contiene lo storno (righe di categoria ACCONTO) e di solito fa 0.
-- Il credito rimasto si calcola in js/lib/prepagati.js.
--
-- Aggiunge solo colonne con un valore di partenza neutro: nessun cliente e
-- nessun documento esistente cambia. salva_fattura e' quella del 12/08/2026 con
-- in piu' il solo campo "acconto". Si puo' rilanciare.
-- Annullamento: 20261230_prepagati_ROLLBACK.sql

begin;

alter table public.clienti
  add column if not exists prepagato boolean not null default false,
  add column if not exists prepagato_saldo_iniziale numeric(12,2) not null default 0,
  add column if not exists prepagato_saldo_data date;

alter table public.fatture
  add column if not exists acconto boolean not null default false;

alter table public.fatture_righe drop constraint if exists fatture_righe_categoria_check;
alter table public.fatture_righe add constraint fatture_righe_categoria_check
  check (categoria in ('CARBURANTE', 'LAVAGGIO', 'ACCESSORIO', 'ALTRO', 'NOTA', 'ACCONTO'));

create or replace function public.salva_fattura(p_fattura jsonb, p_righe jsonb, p_movimenti jsonb)
  returns jsonb
  language plpgsql
  security invoker
  set search_path = public
as $$
declare
  v_anno    int;
  v_tipo    text;
  v_numero  int;
  v_prefisso text;
  v_payload jsonb;
  v_fattura public.fatture%rowtype;
begin
  v_payload := p_fattura;

  -- 1) Numero progressivo (solo se non gia' fornito), dentro la transazione
  if (p_fattura->>'numero') is null then
    v_anno := coalesce((p_fattura->>'anno')::int,
                       extract(year from (p_fattura->>'data_emissione')::date)::int);
    v_tipo := coalesce(p_fattura->>'tipo_documento', 'FATTURA');
    v_numero := public.get_prossimo_numero_documento(v_anno, v_tipo);
    v_prefisso := case when v_tipo = 'RICEVUTA' then 'R' else '' end;
    v_payload := v_payload || jsonb_build_object(
      'numero', v_numero,
      'anno', v_anno,
      'tipo_documento', v_tipo,
      'numero_formattato', v_prefisso || v_numero::text || '/' || v_anno::text
    );
  end if;

  -- 2) Testata (id/created_at/updated_at usano i default; tipi coerciti)
  insert into public.fatture (
    numero, anno, numero_formattato, data_emissione, data_scadenza, cliente_id, tipo,
    mese_riferimento, anno_riferimento, totale, monofase_coefficiente, monofase_importo,
    monofase_mese, monofase_anno, modalita_pagamento, iban_beneficiario, stato, pdf_url,
    note, rif_amministrazione, import_eni_log_id, utente_creazione, tipo_documento,
    email_inviata_at, email_message_id, intestatario_nome, intestatario_indirizzo, intestatario_cf, acconto
  )
  select numero, anno, numero_formattato, data_emissione, data_scadenza, cliente_id, tipo,
         mese_riferimento, anno_riferimento, totale, monofase_coefficiente, monofase_importo,
         monofase_mese, monofase_anno, modalita_pagamento, iban_beneficiario, stato, pdf_url,
         note, rif_amministrazione, import_eni_log_id, utente_creazione, tipo_documento,
         email_inviata_at, email_message_id, intestatario_nome, intestatario_indirizzo, intestatario_cf, coalesce(acconto, false)
  from jsonb_populate_record(null::public.fatture, v_payload)
  returning * into v_fattura;

  -- 3) Righe (ordine = valore fornito o indice, come il client)
  if p_righe is not null and jsonb_typeof(p_righe) = 'array' and jsonb_array_length(p_righe) > 0 then
    insert into public.fatture_righe (
      fattura_id, ordine, descrizione, quantita, unita_misura, prezzo_unitario, importo, categoria
    )
    select v_fattura.id,
           coalesce((r.elem->>'ordine')::int, (r.idx - 1)::int),
           pr.descrizione, pr.quantita, pr.unita_misura, pr.prezzo_unitario, pr.importo, pr.categoria
    from jsonb_array_elements(p_righe) with ordinality as r(elem, idx),
         lateral jsonb_populate_record(null::public.fatture_righe, r.elem) as pr;
  end if;

  -- 4) Movimenti
  if p_movimenti is not null and jsonb_typeof(p_movimenti) = 'array' and jsonb_array_length(p_movimenti) > 0 then
    insert into public.fatture_movimenti (
      fattura_id, data_movimento, scontrino, id_transazione, targa, autista, num_carta,
      prodotto, tipo_servizio, prezzo_unitario, volume, importo, categoria
    )
    select v_fattura.id, pm.data_movimento, pm.scontrino, pm.id_transazione, pm.targa, pm.autista,
           pm.num_carta, pm.prodotto, pm.tipo_servizio, pm.prezzo_unitario, pm.volume, pm.importo, pm.categoria
    from jsonb_populate_recordset(null::public.fatture_movimenti, p_movimenti) pm;
  end if;

  return to_jsonb(v_fattura);
end;
$$;

commit;

notify pgrst, 'reload schema';

-- Controllo finale: deve dire tutto 'OK'
select 'Dati prepagato sui clienti' as controllo,
       case when count(*) = 3 then 'OK' else 'MANCA' end as esito
  from information_schema.columns
 where table_schema = 'public' and table_name = 'clienti'
   and column_name in ('prepagato', 'prepagato_saldo_iniziale', 'prepagato_saldo_data')
union all
select 'Ricariche riconoscibili',
       case when pg_get_functiondef('public.salva_fattura(jsonb,jsonb,jsonb)'::regprocedure) like '%acconto%' then 'OK' else 'MANCA' end
union all
select 'Documenti esistenti: ' || count(*) || ', nessuno cambiato',
       case when count(*) filter (where acconto) = 0 then 'OK' else 'CONTROLLARE' end
  from public.fatture;
