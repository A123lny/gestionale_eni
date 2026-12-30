// Eseguire con: node test/test-fatturazione-scadenza.js
//
// Le date delle fatture create dall'import ENI. Fino al 30/12/2026 la scadenza
// usciva un giorno prima (RID al 14, le altre al 30): la mezzanotte italiana,
// scritta con l'ora di Greenwich, e' ancora il giorno precedente.
process.env.TZ = 'Europe/Rome';
const fs = require('fs'), path = require('path'), vm = require('vm');
const leggi = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let pass = 0, fail = 0;
function eq(nome, a, b) {
  if (a === b) { pass++; console.log('  ok   ' + nome); }
  else { fail++; console.log('  FAIL ' + nome + ': ' + a + ' invece di ' + b); }
}

const ctx = vm.createContext({ Date });
vm.runInContext(leggi('js/modules/fatturazione/scadenza.js'), ctx);
const S = vm.runInContext('ENI.Fatturazione.Scadenza', ctx);
const scad = (anno, mese, mod) => S.iso(S.calcola(new Date(anno, mese - 1, 1), mod));

eq('dicembre RID: 15 gennaio dell\'anno dopo', scad(2026, 12, 'RID_SDD'), '2027-01-15');
['RIBA', 'BONIFICO', 'CONTANTI', null].forEach(m => eq('dicembre ' + m + ': 31 gennaio', scad(2026, 12, m), '2027-01-31'));
eq('novembre RID', scad(2026, 11, 'RID_SDD'), '2026-12-15');
eq('novembre RIBA', scad(2026, 11, 'RIBA'), '2026-12-31');
eq('gennaio: fine febbraio', scad(2027, 1, 'RIBA'), '2027-02-28');
eq('gennaio bisestile', scad(2028, 1, 'RIBA'), '2028-02-29');
eq('febbraio: 31 marzo, con l\'ora legale', scad(2027, 2, 'BONIFICO'), '2027-03-31');
eq('settembre: 31 ottobre, fine ora legale', scad(2027, 9, 'BONIFICO'), '2027-10-31');
eq('maggio RID, ora legale', scad(2027, 5, 'RID_SDD'), '2027-06-15');
eq('mezzanotte e mezza resta il giorno giusto', S.iso(new Date(2027, 0, 1, 0, 30)), '2027-01-01');
eq('undici e mezza di sera', S.iso(new Date(2027, 0, 31, 23, 30)), '2027-01-31');

const imp = leggi('js/modules/fatturazione/import-eni.js');
eq('import: emissione con la data italiana', /data_emissione: ENI\.Fatturazione\.Scadenza\.iso\(dataEm\)/.test(imp), true);
eq('import: scadenza con la data italiana', /data_scadenza: ENI\.Fatturazione\.Scadenza\.iso\(dataScad\)/.test(imp), true);

console.log('\n' + pass + ' passati, ' + fail + ' falliti');
process.exit(fail ? 1 : 0);
