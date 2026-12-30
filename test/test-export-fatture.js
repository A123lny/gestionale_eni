// Eseguire con: node test/test-export-fatture.js
//
// File CSV per la fatturazione elettronica: COE, righe, controlli, formato.
// Dati inventati, casi presi dalla realta'. La regola che conta di piu':
// per ogni fattura la somma delle righe deve fare il totale, al centesimo.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
function check(nome, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + nome); }
  else { fail++; console.log('  FAIL ' + nome + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
function eq(nome, a, b) { check(nome, a === b, { ottenuto: a, atteso: b }); }

const sandbox = { console, Intl };
sandbox.window = sandbox;
vm.createContext(sandbox);
const file = path.join(__dirname, '..', 'js', 'lib', 'export-fatture.js');
vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: 'export-fatture.js' });
const X = sandbox.ENI.ExportFatture;

// ---------- dati di prova ----------
let seq = 0;
function cliente(extra) {
  return Object.assign({ id: 'c' + (++seq), nome_ragione_sociale: 'Ditta Prova Srl', p_iva_coe: 'SM12345', tipo: 'Corporate',
    sede_legale_indirizzo: 'Via Finta 1', sede_legale_cap: '47890', sede_legale_comune: 'San Marino', sede_legale_nazione: 'SM' }, extra);
}
function fattura(extra) {
  const n = ++seq;
  return Object.assign({ id: 'f' + n, numero: n, anno: 2027, numero_formattato: n + '/2027', data_emissione: '2027-01-08',
    data_scadenza: '2027-01-31', tipo: 'RIEPILOGATIVA_ENI', tipo_documento: 'FATTURA', stato: 'EMESSA', mese_riferimento: 12,
    anno_riferimento: 2026, totale: '0.00', cliente: cliente(), righe: [], movimenti: [] }, extra);
}
const mov = (importo, extra) => Object.assign({ data_movimento: '2026-12-10T09:15:00+00:00', prodotto: 'GASOLIO',
  tipo_servizio: 'FAIDATE', prezzo_unitario: '1.7190', volume: '10.00', importo: importo, categoria: 'CARBURANTE' }, extra);
const riga = (descrizione, importo, categoria, extra) => Object.assign({ descrizione, quantita: 1, unita_misura: 'pz',
  prezzo_unitario: importo, importo, categoria: categoria || 'CARBURANTE', ordine: ++seq }, extra);
const somma = rr => rr.reduce((s, r) => s + Math.round(r.importo * 100), 0);
const tipi = rr => rr.map(r => r.tipo_riga).join(',');
const prep = (ff) => X.prepara([].concat(ff));
const codici = p => p.problemi.map(x => x.codice).join(',');

console.log('\n--- fatture emesse prima dell\'obbligo ---');
{
  const m = (data, extra) => fattura(Object.assign({ tipo: 'MANUALE', data_emissione: data, totale: '10.00', righe: [riga('x', '10.00', 'ALTRO')] }, extra));
  const senzaIndirizzo = cliente({ sede_legale_cap: null });
  const q = X.prepara([m('2026-12-09', { cliente: senzaIndirizzo }), m('2026-12-28'), m('2026-12-29'), m('2026-12-02', { stato: 'ANNULLATA' }),
    fattura({ totale: '10.00', righe: [riga('Carburanti Dicembre 2026', '10.00')], movimenti: [mov('10.00')] })], X.INIZIO);
  eq('entrano dal 29 in poi, piu\' le ENI emesse a gennaio', q.fatture.length, 2);
  eq('quelle prima restano in elenco', q.prima.length, 2);
  eq('non bloccano e non avvisano', q.problemi.length, 0);
  eq('totale solo di quelle inviate', q.totaleCent, 2000);
  eq('una bozza vecchia resta da sistemare', X.prepara([m('2026-12-09', { stato: 'BOZZA' })], X.INIZIO).bloccanti, 1);
  eq('senza data di inizio entrano tutte', X.prepara([m('2026-11-09')]).fatture.length, 1);
  eq('novembre: solo prova', X.soloProva(11, 2026), true);
  eq('dicembre: file vero', X.soloProva(12, 2026), false);
  eq('gennaio 2027: file vero', X.soloProva(1, 2027), false);
}

console.log('\n--- fattura a un cliente privato ---');
{
  const g = () => fattura({ totale: '5.00', righe: [riga('x', '5.00', 'ALTRO')], cliente: cliente({ tipo: 'Privato', p_iva_coe: 'P', sede_legale_cap: null }) });
  let q = X.prepara([g()]);
  eq('mese vecchio: niente da sistemare', q.problemi.length, 0); eq('mese vecchio: in elenco a parte', q.privati.length, 1); eq('mese vecchio: fuori dal file', q.fatture.length, 0);
  q = X.prepara([g()], X.INIZIO);
  eq('mese vero: si corregge il documento, non la scheda', codici(q), 'privato'); eq('mese vero: blocca', q.bloccanti, 1);
  eq('privato con COE valido entra', X.prepara([fattura({ totale: '5.00', righe: [riga('x', '5.00', 'ALTRO')], cliente: cliente({ tipo: 'Privato' }) })], X.INIZIO).fatture.length, 1);
}

console.log('\n--- COE ---');
[['NSM12345', 'SM12345'], ['ASM12345', 'SM12345'], ['sm12345', 'SM12345'], [' SM 12345 ', 'SM12345'], ['N12121', 'SM12121'],
 ['SM.1234', 'SM1234'], ['SM1234', 'SM1234'], ['1234', 'SM1234'], ['SM00123', 'SM00123'], ['P', ''], ['N', ''], ['NSM', ''],
 ['', ''], [null, ''], ['IT01111111116', 'IT01111111116'], ['NIT00222222226', 'IT00222222226'], ['03333333338', '03333333338'],
 ['abcd1ef', 'abcd1ef'], ['0', '0'], ['001', '001']
].forEach(([a, b]) => eq('normalizza ' + JSON.stringify(a), X.normalizzaCoe(a), b));
['SM12345', 'NSM1234', 'SM00123'].forEach(v => check('valido ' + v, X.coeValido(v)));
['', null, 'P', '0', '001', 'SM0000', 'SM00000', 'SM123', 'SM123456', 'abcd1ef', '03333333338'].forEach(v => check('non valido ' + v, !X.coeValido(v)));
['IT01111111116', 'NIT00222222226', 'AIT11444444449', '03333333338'].forEach(v => check('italiano ' + v, X.pivaItaliana(v)));
check('un COE non e\' una partita IVA', !X.pivaItaliana('SM12345'));

console.log('\n--- righe: somma sempre uguale al totale ---');
let f = fattura({ totale: '30.30', movimenti: [mov('10.10'), mov('20.20')], righe: [riga('Carburanti Dicembre 2026', '30.30')] });
let r = X.righeFattura(f);
eq('solo consumi: il riepilogo non si ripete', tipi(r), 'MOVIMENTO,MOVIMENTO');
eq('somma', somma(r), 3030);

f = fattura({ totale: '1030.30', movimenti: [mov('10.10'), mov('20.20')],
  righe: [riga('Carburanti Dicembre 2026', '30.30'), riga('Carburante Self', '450', 'ACCESSORIO'), riga('Forfait Lavaggi', '300', 'ACCESSORIO'), riga('Accessori', '150', 'ACCESSORIO'), riga('Adblue', '100', 'ACCESSORIO')] });
r = X.righeFattura(f);
eq('voci ricorrenti in aggiunta', tipi(r), 'MOVIMENTO,MOVIMENTO,VOCE,VOCE,VOCE,VOCE');
eq('somma con ricorrenti', somma(r), 103030);

f = fattura({ totale: '200.00', movimenti: [mov('100', { categoria: 'ACCESSORIO' })],
  righe: [riga('Accessori', '100', 'ACCESSORIO', { ordine: 1 }), riga('Accessori Dicembre 2026', '100', 'ACCESSORIO', { ordine: 2 })] });
r = X.righeFattura(f);
eq('ricorrente con lo stesso importo dei consumi: resta', tipi(r), 'MOVIMENTO,VOCE');
eq('somma', somma(r), 20000);

f = fattura({ totale: '30.30', movimenti: [mov('30.30')], righe: [riga('Gasolio del mese', '30.30')] });
eq('descrizione riscritta a mano ma stesso importo: e\' il riepilogo', tipi(X.righeFattura(f)), 'MOVIMENTO');

f = fattura({ totale: '55.00', tipo: 'MANUALE', righe: [riga('Lavaggio', '30', 'LAVAGGIO'), riga('Olio', '25', 'ALTRO')] });
eq('manuale: tutte voci', tipi(X.righeFattura(f)), 'VOCE,VOCE');

f = fattura({ totale: '0.00', movimenti: [mov('851.44')], righe: [riga('Carburanti Dicembre 2026', '851.44'), riga('Rettifica importo Dicembre 2026', '-851.44', 'ALTRO')] });
r = X.righeFattura(f);
eq('prepagato con rettifica di oggi', tipi(r), 'MOVIMENTO,RETTIFICA'); eq('somma zero', somma(r), 0);
f = fattura({ totale: '0.00', movimenti: [mov('300')], righe: [riga('Carburanti Dicembre 2026', '300'), riga('Storno acconto fatt. N. 5/2027 del 03/01/2027', '-200', 'ALTRO'), riga('Storno acconto fatt. N. 9/2027 del 05/01/2027', '-100', 'ALTRO')] });
r = X.righeFattura(f);
eq('storno su due acconti', tipi(r), 'MOVIMENTO,ACCONTO,ACCONTO'); eq('somma zero', somma(r), 0);
let p = prep(f);
eq('la fattura a zero del prepagato entra', p.fatture.length, 1); eq('e non ha problemi', codici(p), '');

f = fattura({ totale: '10.08', movimenti: [mov('10.00')], righe: [riga('Carburanti Dicembre 2026', '10.08')] });
r = X.righeFattura(f);
eq('differenza residua in una riga a parte', tipi(r), 'MOVIMENTO,RETTIFICA'); eq('di 8 centesimi', r[1].importo, 0.08);
eq('somma', somma(r), 1008);
eq('e blocca l\'invio', codici(prep(f)), 'differenza'); check('blocca', prep(f).bloccanti === 1);
f = fattura({ totale: '0.30', movimenti: [mov('0.10'), mov('0.20')], righe: [riga('Carburanti Dicembre 2026', '0.30')] });
eq('0,10 + 0,20 = 0,30 senza rettifiche', tipi(X.righeFattura(f)), 'MOVIMENTO,MOVIMENTO');
f = fattura({ totale: '10', movimenti: [mov('10')], righe: [riga('Carburanti Dicembre 2026', '10'), riga('Monofase Dicembre €106,67', '0', 'NOTA')] });
eq('nota monofase', tipi(X.righeFattura(f)), 'MOVIMENTO,NOTA');
eq('righe numerate da 1', X.righeFattura(f).map(x => x.riga_n).join(), '1,2');

console.log('\n--- import ENI: il totale nasce dai consumi ---');
eq('un centesimo in meno nel saldo: valgono i consumi', X.importoEni(501.99, 502.00, 0.05), 502);
eq('un centesimo in piu\': valgono i consumi', X.importoEni(242.17, 242.16, 0.05), 242.16);
eq('5 centesimi: ancora in tolleranza', X.importoEni(10.05, 10, 0.05), 10);
eq('8 centesimi: resta il saldo, da correggere', X.importoEni(265.08, 265, 0.05), 265.08);
eq('somme sporche', X.importoEni(0.3, 0.1 + 0.2, 0.05), 0.3);
eq('saldo e consumi vuoti', X.importoEni(undefined, undefined, 0.05), 0);
eq('totale = somma righe, ricorrenti comprese', X.totaleRighe([{ importo: 502 }, { importo: '100' }, { importo: 0 }]), 602);
f = fattura({ movimenti: [mov('251.00'), mov('251.00')], righe: [riga('Carburanti Dicembre 2026', '502.00'), riga('Accessori', '100', 'ACCESSORIO')] });
f.totale = X.totaleRighe(f.righe);
eq('fattura generata cosi\': nessuna differenza nel file', codici(prep(f)), '');

console.log('\n--- controlli prima dell\'invio ---');
const ok = (extra) => fattura(Object.assign({ totale: '10', movimenti: [mov('10')], righe: [riga('Carburanti Dicembre 2026', '10')] }, extra));
eq('fattura a posto', codici(prep(ok())), '');
eq('PAGATA entra', prep(ok({ stato: 'PAGATA' })).fatture.length, 1);
p = prep(ok({ stato: 'BOZZA' })); eq('bozza', codici(p), 'bozza'); eq('bozza fuori dal file', p.fatture.length, 0); eq('bozza blocca', p.bloccanti, 1);
eq('in attesa', codici(prep(ok({ stato: 'IN_ATTESA' }))), 'in_attesa');
p = prep(ok({ cliente: cliente({ p_iva_coe: 'P' }) })); eq('COE mancante', codici(p), 'coe'); eq('fuori dal file', p.fatture.length, 0); eq('blocca', p.bloccanti, 1);
eq('COE a tre cifre', codici(prep(ok({ cliente: cliente({ p_iva_coe: '001' }) }))), 'coe');
eq('senza cliente in anagrafica', codici(prep(ok({ cliente: null, intestatario_nome: 'Tizio' }))), 'anagrafica');
p = prep(ok({ cliente: cliente({ sede_legale_cap: '', sede_legale_comune: null }) }));
eq('indirizzo incompleto', codici(p), 'indirizzo'); check('dice cosa manca', /CAP, comune/.test(p.problemi[0].testo), p.problemi[0].testo);
eq('nella prova si vede lo stesso', p.fatture.length, 1);
eq('senza righe', codici(prep(fattura({}))), 'senza_righe');
p = prep(ok({ cliente: cliente({ p_iva_coe: 'NIT00222222226', sede_legale_cap: null }) }));
eq('italiano: nessun blocco', p.bloccanti, 0); eq('italiano: in elenco a parte', p.italiani.length, 1); eq('italiano: fuori dal file', p.fatture.length, 0);
eq('bozza di un italiano: non blocca', prep(ok({ stato: 'BOZZA', cliente: cliente({ p_iva_coe: '03333333338' }) })).bloccanti, 0);
eq('ricevute ignorate', prep(ok({ tipo_documento: 'RICEVUTA', stato: 'BOZZA' })).problemi.length, 0);

const cl = cliente();
p = prep(ok({ stato: 'ANNULLATA', cliente: cl }));
eq('annullata non rifatta: avviso', codici(p), 'annullata'); eq('ma non blocca', p.bloccanti, 0); eq('conta come avviso', p.avvisi, 1);
eq('annullata e rifatta: niente', codici(prep([ok({ stato: 'ANNULLATA', cliente: cl }), ok({ cliente: cl })])), '');
eq('annullata per riemissione: niente', codici(prep(ok({ stato: 'ANNULLATA', note: 'Annullata per riemissione come RICEVUTA' }))), '');
eq('una manuale non copre l\'annullata ENI', codici(prep([ok({ stato: 'ANNULLATA', cliente: cl }), fattura({ tipo: 'MANUALE', totale: '5', righe: [riga('x', '5')], cliente: cl })])), 'annullata');
p = prep([ok({ numero: 7 }), ok({ numero: 7 })]);
eq('stesso numero due volte: blocca entrambe', codici(p), 'numero_doppio,numero_doppio');
eq('stesso numero ma anni diversi: va bene', codici(prep([ok({ numero: 7, anno: 2026 }), ok({ numero: 7 })])), '');

console.log('\n--- totali ---');
p = prep([ok({ totale: '0.10', movimenti: [mov('0.10')], righe: [riga('Carburanti Dicembre 2026', '0.10')] }), ok({ totale: '0.20', movimenti: [mov('0.20')], righe: [riga('Carburanti Dicembre 2026', '0.20')] })]);
eq('totale in centesimi', p.totaleCent, 30);

console.log('\n--- CSV ---');
f = ok({ totale: '1234.50', cliente: cliente({ nome_ragione_sociale: 'Bar "Da Pino"; Srl', p_iva_coe: 'NSM00123', sede_legale_cap: '00100', note: 'x' }),
  movimenti: [mov('1234.50', { data_movimento: '2026-12-31T23:30:00+00:00', targa: 'AB123', autista: 'Mario\nRossi' })], righe: [riga('Carburanti Dicembre 2026', '1234.50')] });
let csv = X.csv(prep(f).righe);
check('inizia con il BOM', csv.charCodeAt(0) === 0xFEFF);
let linee = csv.slice(1).split('\r\n');
eq('intestazione + 1 riga + fine', linee.length, 3); eq('ultima vuota', linee[2], '');
eq('intestazione', linee[0], X.COLONNE.join(';'));
check('virgolette e punto e virgola', linee[1].includes('"Bar ""Da Pino""; Srl"'), linee[1]);
check('a capo tolto', linee[1].includes('Mario Rossi'));
const campi = {}; const val = linee[1].replace('"Bar ""Da Pino""; Srl"', 'BAR').split(';'); X.COLONNE.forEach((c, i) => { campi[c] = val[i]; });
eq('tante colonne quante intestazioni', val.length, X.COLONNE.length);
eq('COE pulito', campi.coe, 'SM00123'); eq('CAP con gli zeri', campi.cap, '00100');
eq('virgola decimale, niente migliaia', campi.importo, '1234,50'); eq('totale fattura', campi.totale_fattura, '1234,50');
eq('prezzo con 4 decimali', campi.prezzo_unitario, '1,7190'); eq('data emissione', campi.data_emissione, '08/01/2027');
eq('mezzanotte: ora italiana, giorno dopo', campi.data_movimento + ' ' + campi.ora_movimento, '01/01/2027 00:30');
eq('dicembre emesso a gennaio: mese dei consumi', campi.mese_riferimento + '/' + campi.anno_riferimento, '12/2026');
eq('origine', campi.origine, 'ENI'); eq('unita\' di misura', campi.unita_misura, 'L');
f = fattura({ tipo: 'MANUALE', mese_riferimento: null, anno_riferimento: null, totale: '-5', righe: [riga('Sconto', '-5')] });
csv = X.csv(prep(f).righe);
check('importo negativo', csv.includes(';-5,00\r\n'), csv);
eq('ora estiva', X.csv(prep(ok({ movimenti: [mov('10', { data_movimento: '2026-07-10T09:15:00+00:00' })] })).righe).includes('10/07/2026;11:15'), true);

console.log('\n--- nomi e periodo ---');
eq('nome file', X.nomeFile(12, 2026, false), 'Fatture_elettroniche_2026-12.csv');
eq('nome prova', X.nomeFile(2, 2026, true), 'PROVA_Fatture_elettroniche_2026-02.csv');
eq('mese proposto a gennaio', JSON.stringify(X.mesePrecedente(2027, 1)), '{"mese":12,"anno":2026}');
eq('mese proposto a marzo', JSON.stringify(X.mesePrecedente(2027, 3)), '{"mese":2,"anno":2027}');
eq('periodo dicembre', JSON.stringify(X.periodo(12, 2026)), '{"dal":"2026-12-01","al":"2027-01-01"}');

console.log('\n' + pass + ' passati, ' + fail + ' falliti');
process.exit(fail ? 1 : 0);
