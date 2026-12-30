// Eseguire con: node test/test-doppio-clic.js
// Il 30/12/2026 un doppio clic su "Salva modifiche" ha raddoppiato le righe di una fattura.
const fs = require('fs'), path = require('path'), vm = require('vm');
const leggi = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let pass = 0, fail = 0;
const eq = (n, a, b) => { if (a === b) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ': ' + a + ' invece di ' + b); } };
const attendi = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const src = leggi('js/ui.js');
  const f = vm.runInNewContext('(' + src.slice(src.indexOf('function unClicAllaVolta'), src.indexOf('function oggiISO')) + ')');
  let clic, n = 0, errore = false;
  const btn = { disabled: false, addEventListener: (e, h) => { clic = h; } };
  f(btn, async () => { n++; await attendi(10); if (errore) throw new Error('x'); });
  clic(); clic(); await attendi(30);
  eq('doppio clic: una sola volta', n, 1);
  await clic(); eq('dopo si puo\' salvare ancora', n, 2);
  errore = true; await clic().catch(() => {}); eq('dopo un errore il pulsante torna attivo', btn.disabled, false);

  const man = leggi('js/modules/fatturazione/manuale.js');
  const a = man.indexOf('var _inSalvataggio'), z = man.indexOf('async function _salvaDocumento');
  const c = { n: 0, attendi }; vm.createContext(c);
  vm.runInContext(man.slice(a, z) + '; async function _salvaDocumento() { n++; await attendi(10); }', c);
  c._salva('EMESSA'); c._salva('EMESSA'); await attendi(30);
  eq('Nuova manuale: un solo documento', c.n, 1);
  eq('Modifica fattura: pulsante protetto', /unClicAllaVolta\(modal\.querySelector\('#btn-salva-mod-fatt'\)/.test(leggi('js/modules/fatturazione/elenco.js')), true);
  console.log('\n' + pass + ' passati, ' + fail + ' falliti'); process.exit(fail ? 1 : 0);
})();
