/**
 * Clienti prepagati: quanto credito resta e come si scala. Calcoli puri, nessun
 * DOM e nessuna chiamata al database.
 *
 * Alla ricarica si fa un documento di acconto per tutto l'importo; a fine mese il
 * documento dei consumi contiene lo storno dell'acconto e di solito fa 0 euro.
 *
 *   credito = credito di partenza + acconti emessi - storni
 *
 * Gli storni contano anche sulle bozze (altrimenti lo stesso credito si potrebbe
 * usare due volte); gli acconti solo da emessi. Conti in centesimi interi.
 */
(function(global) {
    'use strict';

    var ENI = global.ENI = global.ENI || {};

    function _cent(x) { return Math.round((Number(x) || 0) * 100); }

    function _data(d) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
        return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
    }

    // documenti: tutti quelli del cliente, con le righe.
    // Ritorna { acconti: [{ testo, resto }] dal piu' vecchio, residuo } in centesimi.
    function credito(cliente, documenti) {
        var acconti = [];
        var iniziale = _cent(cliente.prepagato_saldo_iniziale);
        if (iniziale > 0) {
            acconti.push({ testo: 'credito precedente' + (cliente.prepagato_saldo_data ? ' al ' + _data(cliente.prepagato_saldo_data) : ''), resto: iniziale });
        }
        (documenti || []).filter(function(f) { return f.acconto && (f.stato === 'EMESSA' || f.stato === 'PAGATA'); })
            .sort(function(a, b) { return String(a.data_emissione).localeCompare(String(b.data_emissione)) || (a.numero || 0) - (b.numero || 0); })
            .forEach(function(f) {
                acconti.push({ testo: 'N. ' + f.numero_formattato + ' del ' + _data(f.data_emissione), resto: _cent(f.totale) });
            });

        var usato = 0;
        (documenti || []).forEach(function(f) {
            if (f.stato === 'ANNULLATA') return;
            (f.righe || []).forEach(function(r) { if (r.categoria === 'ACCONTO') usato -= _cent(r.importo); });
        });

        var residuo = acconti.reduce(function(s, a) { return s + a.resto; }, 0) - usato;
        acconti.forEach(function(a) {
            var x = Math.min(a.resto, Math.max(usato, 0));
            a.resto -= x; usato -= x;
        });
        return { acconti: acconti, residuo: residuo };
    }

    function copia(c) {
        return { residuo: c.residuo, acconti: c.acconti.map(function(a) { return { testo: a.testo, resto: a.resto }; }) };
    }

    // Scala l'importo dal credito (MODIFICANDOLO), partendo dall'acconto piu' vecchio.
    // Ritorna le righe di storno e, in euro: stornato, scoperto (consumi oltre il
    // credito), prima e dopo.
    function storna(c, importo) {
        var chiesto = Math.max(_cent(importo), 0);
        var daFare = Math.min(chiesto, Math.max(c.residuo, 0));
        var prima = c.residuo, stornato = daFare, righe = [];
        c.acconti.forEach(function(a) {
            var x = Math.min(a.resto, daFare);
            if (x <= 0) return;
            a.resto -= x; daFare -= x;
            righe.push({ descrizione: 'Storno acconto ' + a.testo, quantita: 1, unita_misura: '', prezzo_unitario: -x / 100, importo: -x / 100, categoria: 'ACCONTO' });
        });
        c.residuo -= stornato;
        return { righe: righe, stornato: stornato / 100, scoperto: (chiesto - stornato) / 100, prima: prima / 100, dopo: c.residuo / 100 };
    }

    ENI.Prepagati = { credito: credito, copia: copia, storna: storna };

})(typeof window !== 'undefined' ? window : this);
