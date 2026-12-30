// Eseguire con: node test/test-prepagati.js   (dati inventati, nessun database)
const path = require('path');
global.window = {};
require(path.join(__dirname, '../js/lib/export-fatture.js')); require(path.join(__dirname, '../js/lib/prepagati.js'));
const P = window.ENI.Prepagati, X = window.ENI.ExportFatture;
let pass = 0, fail = 0;
const eq = (n, a, b) => { a = JSON.stringify(a); b = JSON.stringify(b);
  if (a === b) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ': ' + a + ' invece di ' + b); } };

const cli = { prepagato: true, prepagato_saldo_iniziale: '642.15', prepagato_saldo_data: '2026-12-31' };
const acc = (n, data, tot, stato) => ({ acconto: true, numero: n, numero_formattato: n + '/2027', data_emissione: data, totale: tot, stato: stato || 'EMESSA', righe: [{ categoria: 'ALTRO', importo: tot }] });
const mens = (storno, stato) => ({ stato: stato || 'EMESSA', totale: 0, righe: [{ categoria: 'CARBURANTE', importo: storno }, { categoria: 'ACCONTO', importo: -storno }] });
const res = (c, d) => P.credito(c, d).residuo / 100;

eq('solo credito di partenza', res(cli, []), 642.15);
eq('cliente nuovo senza niente', res({}, []), 0);
eq('esempio: gennaio, febbraio, ricarica', res(cli, [mens(150), mens(200), acc(9, '2027-03-02', '500.00')]), 792.15);
eq('ricarica in bozza non conta', res(cli, [acc(null, '2027-01-02', 500, 'BOZZA')]), 642.15);
eq('ricarica pagata conta', res(cli, [acc(1, '2027-01-02', 500, 'PAGATA')]), 1142.15);
eq('ricarica annullata non conta', res(cli, [acc(1, '2027-01-02', 500, 'ANNULLATA')]), 642.15);
eq('storno in bozza gia\' scalato', res(cli, [mens(100, 'BOZZA')]), 542.15);
eq('storno annullato torna disponibile', res(cli, [mens(100, 'ANNULLATA')]), 642.15);
eq('acconto annullato dopo l\'uso: credito negativo', res({}, [acc(1, '2027-01-02', 500, 'ANNULLATA'), mens(100)]), -100);

let c = P.credito(cli, []), s = P.storna(c, 150);
eq('storno di un mese', [s.righe[0].descrizione, s.righe[0].importo, s.prima, s.dopo, s.scoperto], ['Storno acconto credito precedente al 31/12/2026', -150, 642.15, 492.15, 0]);
c = P.credito(cli, [acc(12, '2027-02-05', 500)]); s = P.storna(c, 700);
eq('su due acconti, prima il vecchio', s.righe.map(r => [r.descrizione, r.importo]), [['Storno acconto credito precedente al 31/12/2026', -642.15], ['Storno acconto N. 12/2027 del 05/02/2027', -57.85]]);
eq('acconti in ordine di data', P.credito({}, [acc(9, '2027-03-01', 1), acc(2, '2027-01-01', 1)]).acconti.map(a => a.testo.slice(3, 9)), ['9/2027', '2/2027'].reverse());
c = P.credito({}, [acc(1, '2027-01-02', 100), mens(100), acc(5, '2027-02-02', 50)]); s = P.storna(c, 30);
eq('acconto finito: si passa al successivo', s.righe.map(r => r.descrizione), ['Storno acconto N. 5/2027 del 02/02/2027']);
s = P.storna(P.credito(cli, []), 700);
eq('oltre il credito', [s.stornato, s.scoperto, s.dopo], [642.15, 57.85, 0]);
s = P.storna(P.credito({}, []), 40);
eq('senza credito', [s.righe, s.scoperto], [[], 40]);
s = P.storna(P.credito({}, [mens(100)]), 40);
eq('credito negativo: niente storno', [s.righe.length, s.scoperto, s.dopo], [0, 40, -100]);
eq('nessun consumo', P.storna(P.credito(cli, []), 0).righe, []);
c = P.credito(cli, []); const k = P.copia(c); P.storna(k, 100);
eq('la copia non tocca l\'originale', [c.residuo, c.acconti[0].resto, k.residuo], [64215, 64215, 54215]);
P.storna(k, 500); eq('due nomi ENI, un solo credito', P.storna(k, 50).scoperto, 7.85);
c = P.credito({ prepagato_saldo_iniziale: 0.3 }, []); P.storna(c, 0.1); P.storna(c, 0.2);
eq('centesimi precisi', c.residuo, 0);

// Il documento di fine mese nel file della fattura elettronica
s = P.storna(P.credito(cli, []), 150);
const righe = [{ ordine: 0, descrizione: 'Carburanti Gennaio 2027', categoria: 'CARBURANTE', importo: 150 }].concat(s.righe);
const f = { id: 'x', tipo_documento: 'FATTURA', tipo: 'RIEPILOGATIVA_ENI', stato: 'EMESSA', anno: 2027, numero: 3, numero_formattato: '3/2027', totale: X.totaleRighe(righe), righe,
  movimenti: [{ categoria: 'CARBURANTE', importo: 150, data_movimento: '2027-01-10T10:00:00Z' }],
  cliente: { id: 'c', p_iva_coe: 'SM12345', nome_ragione_sociale: 'Prova', sede_legale_indirizzo: 'a', sede_legale_cap: 'b', sede_legale_comune: 'c', prepagato: true } };
const p = X.prepara([f]);
eq('CSV: totale 0, nessun problema', [f.totale, p.bloccanti, p.fatture.length], [0, 0, 1]);
eq('CSV: consumo e storno', p.righe.map(r => [r.tipo_riga, r.importo, r.prepagato]), [['MOVIMENTO', 150, 'S'], ['ACCONTO', -150, 'S']]);

console.log('\n' + pass + ' passati, ' + fail + ' falliti'); process.exit(fail ? 1 : 0);
