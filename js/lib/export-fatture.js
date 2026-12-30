/**
 * File CSV per la fatturazione elettronica: calcoli puri, nessun DOM e nessuna
 * chiamata al database.
 *
 * Una riga del file per ogni consumo ENI, piu' le voci che nella fattura non
 * vengono dai consumi (ricorrenti, storni di acconto, rettifiche).
 * REGOLA: la somma delle righe di una fattura e' SEMPRE il suo totale. Se non
 * torna, la differenza finisce in una riga RETTIFICA e l'invio si blocca.
 *
 * I conti sono in centesimi interi, per non perdere centesimi nelle somme.
 */
(function(global) {
    'use strict';

    var ENI = global.ENI = global.ENI || {};

    // Da questo giorno la stazione emette in elettronico: le fatture con data di
    // emissione precedente non si inviano (risulterebbero due volte).
    var INIZIO = '2026-12-29';

    // Ordine delle colonne nel file: per cambiare il tracciato basta questo elenco.
    var COLONNE = [
        // fattura
        'fattura_id', 'numero', 'data_emissione', 'data_scadenza', 'mese_riferimento', 'anno_riferimento',
        'origine', 'stato', 'acconto', 'modalita_pagamento', 'iban_beneficiario', 'totale_fattura',
        // cliente
        'coe', 'ragione_sociale', 'indirizzo', 'cap', 'comune', 'provincia', 'nazione', 'email', 'pec', 'telefono',
        'codice_destinatario', 'rif_amministrazione', 'id_cliente_eni', 'prepagato',
        // riga
        'riga_n', 'tipo_riga', 'categoria', 'descrizione', 'data_movimento', 'ora_movimento', 'scontrino',
        'id_transazione', 'targa', 'autista', 'num_carta', 'tipo_servizio', 'quantita', 'unita_misura',
        'prezzo_unitario', 'importo'
    ];
    var DECIMALI = { totale_fattura: 2, importo: 2, quantita: 2, prezzo_unitario: 4 };

    // ---------- COE ----------

    function _compatto(v) {
        return String(v == null ? '' : v).toUpperCase().replace(/[\s.\-\/]/g, '');
    }

    // Partita IVA italiana: 11 cifre, con o senza IT e la lettera del vecchio gestionale (N/A).
    function pivaItaliana(v) {
        return /^[NA]?(IT)?\d{11}$/.test(_compatto(v));
    }

    // 'NSM12345', 'sm 12345', 'N12345' -> 'SM12345'. Solo lettere ('P', 'N') -> ''.
    // Quello che non si riconosce torna com'era: si corregge a mano, non si indovina.
    function normalizzaCoe(v) {
        var s = _compatto(v);
        var m = /^[NAP]?(?:SM)?(\d{4,5})$/.exec(s);
        if (m) return 'SM' + m[1];
        if (/^(P|N|A|SM|NSM|ASM)?$/.test(s)) return '';
        if (pivaItaliana(s)) return s.replace(/^[NA]/, '');
        return String(v).trim();
    }

    function coeValido(v) {
        return /^SM(?!0+$)\d{4,5}$/.test(normalizzaCoe(v));
    }

    // ---------- righe ----------

    function _cent(x) { return Math.round((Number(x) || 0) * 100); }

    var MESI = 'Gennaio|Febbraio|Marzo|Aprile|Maggio|Giugno|Luglio|Agosto|Settembre|Ottobre|Novembre|Dicembre';
    var NOMI_CAT = { CARBURANTE: 'Carburanti', LAVAGGIO: 'Lavaggi', ACCESSORIO: 'Accessori', ALTRO: 'Altro' };

    // La riga "Carburanti Dicembre 2026" riassume i consumi gia' scritti uno per uno:
    // metterla nel file li conterebbe due volte. Al massimo una per categoria.
    function _riepiloghi(righe, movimenti) {
        var totCat = {};
        movimenti.forEach(function(m) { totCat[m.categoria] = (totCat[m.categoria] || 0) + _cent(m.importo); });
        return Object.keys(totCat).map(function(cat) {
            var nome = (NOMI_CAT[cat] || cat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            var re = new RegExp('^' + nome + ' (' + MESI + ') \\d{4}$', 'i');
            var stessa = righe.filter(function(r) { return r.categoria === cat; });
            return stessa.filter(function(r) { return re.test(String(r.descrizione || '').trim()); })[0] ||
                   stessa.filter(function(r) { return _cent(r.importo) === totCat[cat]; })[0];
        });
    }

    function _tipoRiga(r) {
        if (r.categoria === 'ACCONTO' || /^Storno acconto/i.test(r.descrizione || '')) return 'ACCONTO';
        if (/^Rettifica importo/i.test(r.descrizione || '')) return 'RETTIFICA';
        return r.categoria === 'NOTA' ? 'NOTA' : 'VOCE';
    }

    // Importo ENI da fatturare a un cliente. Il saldo ENI ogni tanto differisce di
    // un centesimo dalla somma dei consumi: entro la tolleranza vale la somma dei
    // consumi, cosi' le righe fanno sempre il totale. Oltre la tolleranza resta il
    // saldo e l'import non va avanti finche' non si corregge a mano.
    function importoEni(saldo, consuntivi, tolleranza) {
        var s = _cent(saldo), c = _cent(consuntivi);
        return (Math.abs(s - c) <= _cent(tolleranza) ? c : s) / 100;
    }

    // Totale di una fattura generata dall'import: la somma delle sue righe.
    function totaleRighe(righe) {
        return (righe || []).reduce(function(s, r) { return s + _cent(r.importo); }, 0) / 100;
    }

    function righeFattura(f) {
        var movimenti = (f.movimenti || []).slice().sort(function(a, b) {
            return String(a.data_movimento || '').localeCompare(String(b.data_movimento || ''));
        });
        var righe = (f.righe || []).slice().sort(function(a, b) { return (a.ordine || 0) - (b.ordine || 0); });
        var riepiloghi = _riepiloghi(righe, movimenti);

        var out = movimenti.map(function(m) {
            var dt = _dataOra(m.data_movimento);
            return {
                tipo_riga: 'MOVIMENTO', categoria: m.categoria, descrizione: m.prodotto,
                data_movimento: dt.data, ora_movimento: dt.ora, scontrino: m.scontrino, id_transazione: m.id_transazione,
                targa: m.targa, autista: m.autista, num_carta: m.num_carta, tipo_servizio: m.tipo_servizio,
                quantita: m.volume, unita_misura: m.categoria === 'CARBURANTE' ? 'L' : 'pz',
                prezzo_unitario: m.prezzo_unitario, importo: _cent(m.importo) / 100
            };
        });
        righe.forEach(function(r) {
            if (riepiloghi.indexOf(r) >= 0) return;
            out.push({
                tipo_riga: _tipoRiga(r), categoria: r.categoria, descrizione: r.descrizione, quantita: r.quantita,
                unita_misura: r.unita_misura, prezzo_unitario: r.prezzo_unitario, importo: _cent(r.importo) / 100
            });
        });

        var diff = _cent(f.totale) - out.reduce(function(s, r) { return s + _cent(r.importo); }, 0);
        if (diff !== 0) {
            out.push({ tipo_riga: 'RETTIFICA', categoria: 'ALTRO', descrizione: 'Differenza tra righe e totale',
                quantita: 1, prezzo_unitario: diff / 100, importo: diff / 100, automatica: true });
        }
        out.forEach(function(r, i) { r.riga_n = i + 1; });
        return out;
    }

    // ---------- controlli ----------

    function _campiMancanti(c) {
        return [['nome_ragione_sociale', 'nome'], ['sede_legale_indirizzo', 'indirizzo'], ['sede_legale_cap', 'CAP'], ['sede_legale_comune', 'comune']]
            .filter(function(x) { return !String(c[x[0]] || '').trim(); })
            .map(function(x) { return x[1]; });
    }

    function _valida(f) { return f.stato === 'EMESSA' || f.stato === 'PAGATA'; }

    function _rifatta(f, tutte) {
        if (/riemissione|rifatta con/i.test(f.note || '')) return true;
        return tutte.some(function(x) {
            return x.id !== f.id && x.stato !== 'ANNULLATA' && x.tipo === f.tipo &&
                x.cliente && f.cliente && x.cliente.id === f.cliente.id;
        });
    }

    /**
     * Prepara il file a partire dalle fatture del mese (con cliente, righe e movimenti).
     *   righe     -> righe del file
     *   fatture   -> fatture che entrano nel file
     *   problemi  -> { fattura, codice, testo, blocca } da correggere prima dell'invio
     *   italiani  -> fatture escluse perche' il cliente ha partita IVA italiana
     *   privati   -> nelle prove dei mesi vecchi: fatture a clienti privati, fuori dal file
     *   prima     -> fatture escluse perche' emesse prima di "dal" (facoltativo)
     */
    function prepara(fatture, dal) {
        var tutte = (fatture || []).filter(function(f) { return f.tipo_documento === 'FATTURA'; });
        var res = { righe: [], fatture: [], problemi: [], italiani: [], prima: [], privati: [], totaleCent: 0, bloccanti: 0, avvisi: 0 };

        function problema(f, codice, testo, blocca) {
            res.problemi.push({ fattura: f, codice: codice, testo: testo, blocca: blocca });
            if (blocca) res.bloccanti++; else res.avvisi++;
        }
        if (dal) {
            tutte = tutte.filter(function(f) {
                if (f.data_emissione >= dal || !(_valida(f) || f.stato === 'ANNULLATA')) return true;
                if (_valida(f)) res.prima.push(f);
                return false;
            });
        }
        var usati = {};
        tutte.forEach(function(f) {
            if (_valida(f)) usati[f.anno + '/' + f.numero] = (usati[f.anno + '/' + f.numero] || 0) + 1;
        });

        tutte.forEach(function(f) {
            var c = f.cliente;
            if (c && pivaItaliana(c.p_iva_coe)) {
                if (_valida(f)) res.italiani.push(f);
                return;
            }
            if (f.stato === 'ANNULLATA') {
                if (!_rifatta(f, tutte)) problema(f, 'annullata', 'Annullata e non rifatta', false);
                return;
            }
            if (f.stato === 'BOZZA') { problema(f, 'bozza', 'È ancora una bozza: va emessa', true); return; }
            if (f.stato === 'IN_ATTESA') { problema(f, 'in_attesa', 'In attesa: manca la modalità di pagamento', true); return; }
            if (!_valida(f)) { problema(f, 'stato', 'Stato non riconosciuto: ' + f.stato, true); return; }
            if (!c) { problema(f, 'anagrafica', 'Il cliente non è in anagrafica', true); return; }
            if (c.tipo === 'Privato' && !coeValido(c.p_iva_coe)) {
                // La scheda e' giusta: e' il documento che doveva essere una ricevuta
                if (dal) problema(f, 'privato', 'Il cliente è un privato: cambia la fattura in ricevuta', true);
                else res.privati.push(f);
                return;
            }
            if (!coeValido(c.p_iva_coe)) {
                problema(f, 'coe', c.p_iva_coe ? 'COE non valido: ' + c.p_iva_coe : 'Manca il COE', true);
                return;
            }
            var righe = righeFattura(f);
            if (!(f.righe || []).length && !(f.movimenti || []).length) {
                problema(f, 'senza_righe', 'Fattura senza righe', true);
                return;
            }
            var mancano = _campiMancanti(c);
            if (mancano.length) problema(f, 'indirizzo', 'Nella scheda cliente manca: ' + mancano.join(', '), true);
            if (usati[f.anno + '/' + f.numero] > 1) problema(f, 'numero_doppio', 'Numero usato da due fatture', true);
            var ultima = righe[righe.length - 1];
            if (ultima.automatica) {
                problema(f, 'differenza', 'Le righe non fanno il totale: differenza di ' + _num(Math.abs(ultima.importo), 2) + ' €', true);
            }

            res.fatture.push(f);
            res.totaleCent += _cent(f.totale);
            var testa = _testata(f, c);
            righe.forEach(function(r) { res.righe.push(Object.assign({}, testa, r)); });
        });
        return res;
    }

    function _testata(f, c) {
        return {
            fattura_id: f.id, numero: f.numero_formattato, data_emissione: _data(f.data_emissione), data_scadenza: _data(f.data_scadenza),
            mese_riferimento: f.mese_riferimento, anno_riferimento: f.anno_riferimento,
            origine: f.tipo === 'RIEPILOGATIVA_ENI' ? 'ENI' : 'MANUALE', stato: f.stato, acconto: f.acconto ? 'S' : 'N',
            modalita_pagamento: f.modalita_pagamento, iban_beneficiario: f.iban_beneficiario, totale_fattura: f.totale,
            coe: normalizzaCoe(c.p_iva_coe), ragione_sociale: c.nome_ragione_sociale, indirizzo: c.sede_legale_indirizzo,
            cap: c.sede_legale_cap, comune: c.sede_legale_comune, provincia: c.sede_legale_provincia, nazione: c.sede_legale_nazione,
            email: c.email, pec: c.pec, telefono: c.telefono, codice_destinatario: c.codice_destinatario_sdi,
            rif_amministrazione: f.rif_amministrazione || c.rif_amministrazione, id_cliente_eni: c.id_cliente_eni,
            prepagato: c.prepagato ? 'S' : 'N'
        };
    }

    // ---------- formato ----------

    // Data senza ora ('2027-01-08'): si gira il testo, senza fusi orari di mezzo.
    function _data(d) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
        return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
    }

    var _fmtRoma = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

    // I consumi sono salvati con l'ora di Greenwich: nel file va l'ora della pompa.
    function _dataOra(ts) {
        var d = ts ? new Date(ts) : null;
        if (!d || isNaN(d.getTime())) return { data: '', ora: '' };
        var p = {};
        _fmtRoma.formatToParts(d).forEach(function(x) { p[x.type] = x.value; });
        return { data: p.day + '/' + p.month + '/' + p.year, ora: p.hour + ':' + p.minute };
    }

    function _num(x, dec) {
        if (x == null || x === '' || isNaN(Number(x))) return '';
        return Number(x).toFixed(dec).replace('.', ',');
    }

    function _campo(riga, col) {
        var v = riga[col];
        if (DECIMALI[col]) return _num(v, DECIMALI[col]);
        var s = String(v == null ? '' : v).replace(/\s*[\r\n]+\s*/g, ' ').trim();
        return /[";]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    // Separatore ; e virgola decimale, con BOM: si apre bene anche con Excel italiano.
    function csv(righe) {
        return '\uFEFF' + [COLONNE.join(';')].concat(righe.map(function(r) {
            return COLONNE.map(function(c) { return _campo(r, c); }).join(';');
        })).join('\r\n') + '\r\n';
    }

    function _mm(mese) { return (mese < 10 ? '0' : '') + mese; }

    function nomeFile(mese, anno, prova) {
        return (prova ? 'PROVA_' : '') + 'Fatture_elettroniche_' + anno + '-' + _mm(mese) + '.csv';
    }

    function mesePrecedente(anno, mese) {
        return mese === 1 ? { mese: 12, anno: anno - 1 } : { mese: mese - 1, anno: anno };
    }

    // Dal primo del mese (compreso) al primo del mese dopo (escluso).
    function periodo(mese, anno) {
        return {
            dal: anno + '-' + _mm(mese) + '-01',
            al: mese === 12 ? (anno + 1) + '-01-01' : anno + '-' + _mm(mese + 1) + '-01'
        };
    }

    // Mese finito prima dell'inizio: si puo' scaricare solo la prova.
    function soloProva(mese, anno) { return periodo(mese, anno).al <= INIZIO; }

    ENI.ExportFatture = {
        INIZIO: INIZIO,
        soloProva: soloProva,
        COLONNE: COLONNE,
        normalizzaCoe: normalizzaCoe,
        coeValido: coeValido,
        pivaItaliana: pivaItaliana,
        importoEni: importoEni,
        totaleRighe: totaleRighe,
        righeFattura: righeFattura,
        prepara: prepara,
        csv: csv,
        nomeFile: nomeFile,
        mesePrecedente: mesePrecedente,
        periodo: periodo
    };

})(typeof window !== 'undefined' ? window : this);
