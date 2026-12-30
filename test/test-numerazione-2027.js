// Collaudo di supabase/migrations/20261230_numerazione_2027.sql su un Postgres
// di prova in memoria: NON si collega mai al database vero.
//   npm i @electric-sql/pglite   (in una cartella qualsiasi)
//   PGLITE=<cartella>/node_modules/@electric-sql/pglite node test/test-numerazione-2027.js
const fs = require('fs'), path = require('path');
if (!process.env.PGLITE) { console.log('SALTATO: serve PGLITE (vedi intestazione)'); process.exit(0); }
const { PGlite } = require(process.env.PGLITE);
const sql = f => fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations', f), 'utf8');

let pass = 0, fail = 0;
const eq = (n, a, b) => { a = JSON.stringify(a); b = JSON.stringify(b);
  if (a === b) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ': ' + a + ' invece di ' + b); } };

(async () => {
  const db = new PGlite();
  const q = async (s, p) => (await db.query(s, p)).rows;
  const rifiuta = async (n, s, re) => { try { await db.query(s); eq(n, 'accettato', 'rifiutato'); } catch (e) { eq(n + ' (' + e.message + ')', re.test(e.message), true); } };
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table fatturazione_progressivo (anno int, tipo_documento varchar default 'FATTURA', ultimo_numero int, updated_at timestamptz default now(), primary key (anno, tipo_documento));
    create table fatture (id uuid primary key default gen_random_uuid(), numero int not null, anno int not null, numero_formattato varchar not null,
      data_emissione date not null, data_scadenza date, cliente_id uuid, tipo varchar not null, mese_riferimento int, anno_riferimento int,
      totale numeric not null default 0, monofase_coefficiente numeric, monofase_importo numeric, monofase_mese int, monofase_anno int,
      modalita_pagamento varchar, iban_beneficiario varchar, stato varchar default 'BOZZA', pdf_url text, note text, rif_amministrazione varchar,
      import_eni_log_id uuid, utente_creazione uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
      tipo_documento varchar default 'FATTURA', email_inviata_at timestamptz, email_message_id text, intestatario_nome varchar,
      intestatario_indirizzo text, intestatario_cf varchar);
    create table fatture_righe (id uuid primary key default gen_random_uuid(), fattura_id uuid references fatture(id) on delete cascade, ordine int,
      descrizione text, quantita numeric, unita_misura varchar, prezzo_unitario numeric, importo numeric, categoria varchar);
    create table fatture_movimenti (id uuid primary key default gen_random_uuid(), fattura_id uuid references fatture(id) on delete cascade,
      data_movimento timestamptz, scontrino varchar, id_transazione varchar, targa varchar, autista varchar, num_carta varchar, prodotto varchar,
      tipo_servizio varchar, prezzo_unitario numeric, volume numeric, importo numeric, categoria varchar);
    create function get_prossimo_numero_documento(p_anno int, p_tipo varchar default 'FATTURA') returns int language plpgsql as $$
      declare v int; begin insert into fatturazione_progressivo(anno, tipo_documento, ultimo_numero) values (p_anno, p_tipo, 1)
      on conflict (anno, tipo_documento) do update set ultimo_numero = fatturazione_progressivo.ultimo_numero + 1 returning ultimo_numero into v; return v; end $$;
    insert into fatturazione_progressivo values (2026, 'FATTURA', 448), (2026, 'RICEVUTA', 92);
    insert into fatture (numero, anno, numero_formattato, data_emissione, tipo, stato, tipo_documento) values
      (448, 2026, '448/2026', '2026-12-15', 'MANUALE', 'EMESSA', 'FATTURA'), (244, 2026, '244/2026', '2026-06-30', 'RIEPILOGATIVA_ENI', 'IN_ATTESA', 'FATTURA'),
      (440, 2026, '440/2026', '2026-12-15', 'MANUALE', 'BOZZA', 'FATTURA'),
      (7, 2026, 'R7/2026', '2026-02-01', 'MANUALE', 'EMESSA', 'RICEVUTA'), (7, 2026, 'R7/2026', '2026-02-01', 'MANUALE', 'EMESSA', 'RICEVUTA');`);
  await db.exec(sql('20260812_a4_salva_fattura.sql'));
  const foto = () => q("select numero, anno, numero_formattato, stato, updated_at from fatture where anno = 2026 order by id");
  const prima = await foto();
  const esito = await db.exec(sql('20261230_numerazione_2027.sql'));
  eq('controllo finale tutto OK', esito[esito.length - 1].rows.map(r => r.esito), ['OK', 'OK', 'OK']);
  await db.exec(sql('20261230_numerazione_2027.sql'));
  eq('i documenti 2026 non cambiano, anche lanciandola due volte', await foto(), prima);

  // Come dall'app: utente collegato, tabelle protette
  await db.exec(`grant usage on schema public to authenticated; grant select, insert, update, delete on all tables in schema public to authenticated;
    alter table fatture enable row level security; create policy p on fatture to authenticated using (true) with check (true); set role authenticated;`);
  const salva = async (data, stato, tipo) => (await q('select salva_fattura($1, $2, $3) f', [
    { data_emissione: data, stato, tipo_documento: tipo || 'FATTURA', tipo: 'MANUALE', totale: 10 }, [{ descrizione: 'x', importo: 10, quantita: 1 }], []]))[0].f;
  const upd = async (id, set) => (await q(`update fatture set ${set} where id = '${id}' returning *`))[0];

  let f = await salva('2026-12-31', 'BOZZA');
  eq('bozza 2026: numero subito, come prima', [f.numero, f.numero_formattato], [449, '449/2026']);
  eq('emissione 2026: stesso numero', (await upd(f.id, "stato='EMESSA'")).numero, 449);

  const a = await salva('2027-01-05', 'BOZZA'), b = await salva('2027-01-05', 'BOZZA'), c = await salva('2027-01-05', 'IN_ATTESA');
  eq('bozze 2027 senza numero', [a, b, c].map(x => [x.numero, x.numero_formattato, x.anno]), Array(3).fill([null, 'Bozza', 2027]));
  eq('righe salvate', (await q('select count(*)::int n from fatture_righe where fattura_id=$1', [a.id]))[0].n, 1);
  await q(`delete from fatture where id='${a.id}'`);
  eq('eliminata una bozza, la prima emessa e\' la numero 1', (await upd(b.id, "stato='EMESSA'")).numero_formattato, '1/2027');
  eq('numero scritto a mano ignorato', (await upd(c.id, "numero=50, numero_formattato='50/2027', stato='BOZZA'")).numero, null);
  eq('seconda emessa', (await upd(c.id, "stato='EMESSA'")).numero_formattato, '2/2027');
  eq('emessa direttamente', (await salva('2027-01-06', 'EMESSA')).numero_formattato, '3/2027');
  eq('ricevute con la loro serie', (await salva('2027-01-06', 'EMESSA', 'RICEVUTA')).numero_formattato, 'R1/2027');
  let r = await salva('2027-01-06', 'BOZZA');
  eq('bozza cambiata in ricevuta', (await upd(r.id, "tipo_documento='RICEVUTA', stato='EMESSA'")).numero_formattato, 'R2/2027');

  await rifiuta('numero emesso non si cambia', `update fatture set numero=9 where id='${b.id}'`, /definitivo/);
  await rifiuta('anno della data non si cambia', `update fatture set data_emissione='2026-12-31' where id='${b.id}'`, /definitivo/);
  await rifiuta('tipo emesso non si cambia', `update fatture set tipo_documento='RICEVUTA' where id='${b.id}'`, /definitivo/);
  await rifiuta('non torna bozza', `update fatture set stato='BOZZA' where id='${b.id}'`, /bozza/);
  await rifiuta('emessa non si elimina', `delete from fatture where id='${b.id}'`, /annullare/);
  eq('si puo\' pagare', (await upd(b.id, "stato='PAGATA'")).numero, 1);
  eq('annullata: tiene il numero', (await upd(c.id, "stato='ANNULLATA', note='x'")).numero_formattato, '2/2027');
  eq('dopo un\'annullata si va avanti', (await salva('2027-01-07', 'EMESSA')).numero, 4);
  r = await salva('2027-01-07', 'BOZZA');
  eq('bozza annullata: nessun numero', (await upd(r.id, "stato='ANNULLATA'")).numero, null);

  await db.exec('begin'); await salva('2027-01-07', 'EMESSA'); await db.exec('rollback');
  eq('salvataggio fallito: nessun buco', (await salva('2027-01-07', 'EMESSA')).numero, 5);

  r = await salva('2027-01-02', 'BOZZA');
  r = await upd(r.id, "data_emissione='2026-12-31'");
  eq('bozza riportata al 2026', [r.anno, r.numero], [2026, null]);
  eq('emessa: continua il 2026', (await upd(r.id, "stato='EMESSA'")).numero_formattato, '450/2026');
  const b26 = (await q("select id from fatture where numero=440 and anno=2026"))[0].id;
  eq('bozza 2026 spostata al 2027: torna senza numero', (await upd(b26, "data_emissione='2027-01-08'")).numero_formattato, 'Bozza');
  const x = (await q("select id from fatture where numero=244 and anno=2026"))[0].id;
  eq('244: resta 244 anche se cambia cliente e scadenza', (await upd(x, "stato='BOZZA', data_scadenza='2027-01-31'")).numero_formattato, '244/2026');
  eq('244 emessa', (await upd(x, "stato='EMESSA'")).numero_formattato, '244/2026');
  eq('2028 riparte da 1', (await salva('2028-01-02', 'EMESSA')).numero_formattato, '1/2028');

  await db.exec("reset role; alter table fatture disable trigger fatture_numerazione");
  await rifiuta('doppione impossibile anche senza la regola', "insert into fatture(numero,anno,numero_formattato,data_emissione,tipo) values (1,2027,'1/2027','2027-01-01','MANUALE')", /unico_dal_2027/);
  await db.exec("alter table fatture enable trigger fatture_numerazione");

  await db.exec("insert into fatture(anno,numero_formattato,data_emissione,tipo) values (2027,'','2027-01-09','MANUALE')");
  await db.exec(sql('20261230_numerazione_2027_ROLLBACK.sql'));
  const doppi = await q("select anno, tipo_documento, numero from fatture where anno>=2027 group by 1,2,3 having count(*)>1");
  eq('annullamento: tutti numerati, nessun doppio', [(await q('select count(*)::int n from fatture where numero is null'))[0].n, doppi.length], [0, 0]);

  console.log('\n' + pass + ' passati, ' + fail + ' falliti');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
