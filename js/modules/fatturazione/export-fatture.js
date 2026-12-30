// ============================================================
// FATTURAZIONE - Export fatture (CSV per la fatturazione elettronica)
// Sceglie il mese, mostra cosa va sistemato, scarica il file.
// SOLO lettura: da qui non si modifica nessuna fattura.
// I calcoli stanno in js/lib/export-fatture.js
// ============================================================

var ENI = ENI || {};
ENI.Fatturazione = ENI.Fatturazione || {};

ENI.Fatturazione.ExportFatture = (function() {
    'use strict';

    var MESI = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
    var _sel = null;        // { mese, anno }
    var _prep = null;       // risultato di ENI.ExportFatture.prepara
    var _caricamento = 0;   // se cambi mese in fretta vale solo l'ultima risposta

    async function render(container) {
        if (!_sel) {
            var oggi = new Date();
            _sel = ENI.ExportFatture.mesePrecedente(oggi.getFullYear(), oggi.getMonth() + 1);
        }
        container.innerHTML =
            '<div class="card"><div class="card-body">' +
            '<h3 class="mb-2">Fatture elettroniche</h3>' +
            '<p class="text-sm text-muted mb-3">Fatture del mese ai clienti con COE. Per ENI conta il mese dei consumi, ' +
                'per le manuali la data di emissione.</p>' +
            '<div class="form-row" style="align-items:flex-end;gap:0.5rem;margin-bottom:1rem;">' +
                '<div class="form-group"><label class="form-label" for="ef-mese">Mese</label>' +
                    '<select class="form-select" id="ef-mese">' + MESI.map(function(n, i) {
                        return '<option value="' + (i + 1) + '"' + (i + 1 === _sel.mese ? ' selected' : '') + '>' + n + '</option>';
                    }).join('') + '</select></div>' +
                '<div class="form-group"><label class="form-label" for="ef-anno">Anno</label>' +
                    '<input type="number" class="form-input" id="ef-anno" value="' + _sel.anno + '" min="2026" max="2040"></div>' +
            '</div>' +
            '<div id="ef-content"></div>' +
            '</div></div>';

        ['ef-mese', 'ef-anno'].forEach(function(id) {
            document.getElementById(id).addEventListener('change', function() {
                var anno = parseInt(document.getElementById('ef-anno').value, 10);
                if (!(anno >= 2024 && anno <= 2040)) return;
                _sel = { mese: parseInt(document.getElementById('ef-mese').value, 10), anno: anno };
                _carica();
            });
        });
        await _carica();
    }

    async function _carica() {
        var box = document.getElementById('ef-content');
        if (!box) return;
        var giro = ++_caricamento;
        _prep = null;
        box.innerHTML = '<div class="flex justify-center" style="padding:2rem;"><div class="spinner"></div></div>';
        try {
            var ris = await Promise.all([
                ENI.API.getFatturePerExport(_sel.mese, _sel.anno),
                ENI.API.getFattureApertePrima(_sel.mese, _sel.anno)
            ]);
            if (giro !== _caricamento || !document.body.contains(box)) return;
            // Nei mesi prima dell'inizio il file serve solo per le prove: ci sono tutte
            _prep = ENI.ExportFatture.prepara(ris[0], ENI.ExportFatture.soloProva(_sel.mese, _sel.anno) ? null : ENI.ExportFatture.INIZIO);
            box.innerHTML = _html(_prep, ris[1]);
            _attach(box);
        } catch(e) {
            if (giro !== _caricamento) return;
            box.innerHTML = '<p class="text-danger">Non riesco a leggere le fatture: ' + ENI.UI.escapeHtml(e.message) + '</p>';
        }
    }

    // ---------- disegno ----------

    function _euro(n) {
        return Number(n || 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    function _html(p, aperte) {
        var periodo = MESI[_sel.mese - 1] + ' ' + _sel.anno;
        var soloProva = ENI.ExportFatture.soloProva(_sel.mese, _sel.anno);
        var bloccato = soloProva || p.bloccanti > 0 || !p.fatture.length;
        var stato;
        if (soloProva) {
            stato = 'Mese prima della fatturazione elettronica (dal 29/12/2026): si scarica solo la prova.';
        } else if (p.bloccanti) {
            stato = '<strong class="text-danger">' + p.bloccanti +
                (p.bloccanti === 1 ? ' cosa da correggere' : ' cose da correggere') + ' prima di poter scaricare il file.</strong>';
        } else if (!p.fatture.length) {
            stato = 'Nessuna fattura da inviare per ' + periodo + '.';
        } else {
            stato = '<strong class="text-success">Tutto a posto, il file è pronto.</strong>';
        }

        return '<div class="card" style="margin-bottom:1rem;"><div class="card-body">' +
                '<div style="font-size:1.1rem;font-weight:600;">' + periodo + ': ' + p.fatture.length +
                    (p.fatture.length === 1 ? ' fattura' : ' fatture') + ', ' + _euro(p.totaleCent / 100) + '</div>' +
                '<div class="mt-2">' + stato + '</div>' +
                '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.75rem;">' +
                    '<button class="btn btn-primary" id="ef-scarica"' + (bloccato ? ' disabled' : '') + '>Scarica CSV</button>' +
                    '<button class="btn btn-outline" id="ef-prova"' + (p.fatture.length ? '' : ' disabled') + '>Scarica prova</button>' +
                '</div>' +
                '<div class="text-xs text-muted mt-2">La prova si scarica anche se ci sono cose da correggere: serve solo per i test, non per l\'invio.</div>' +
            '</div></div>' +
            _tabella('Da sistemare', p.problemi) +
            _tabella('Rimaste aperte nei mesi prima', (aperte || []).map(function(f) {
                return { fattura: f, codice: 'aperta', blocca: false,
                    testo: f.stato === 'BOZZA' ? 'Mai emessa: è ancora una bozza' : 'In attesa: manca la modalità di pagamento' };
            })) +
            _fuori('Emesse prima del 29/12/2026, fuori dal file', p.prima) +
            _fuori('Clienti privati, fuori dal file', p.privati) +
            _fuori('Clienti italiani, fuori dal file', p.italiani);
    }

    function _tabella(titolo, voci) {
        if (!voci.length) return '';
        var ordinate = voci.slice().sort(function(a, b) { return (b.blocca ? 1 : 0) - (a.blocca ? 1 : 0); });
        return '<h4 class="mb-2">' + titolo + ' (' + voci.length + ')</h4>' +
            '<div class="table-wrapper mb-3"><table class="table table-sm">' +
            '<thead><tr><th>Fattura</th><th>Cliente</th><th class="text-right">Totale</th><th>Cosa non va</th><th></th></tr></thead><tbody>' +
            ordinate.map(function(x) {
                var f = x.fattura;
                return '<tr>' +
                    '<td>' + ENI.UI.escapeHtml(f.numero_formattato || 'Bozza') + '</td>' +
                    '<td>' + ENI.UI.escapeHtml(ENI.Utils.intestatario(f).nome) + '</td>' +
                    '<td class="text-right">' + _euro(f.totale) + '</td>' +
                    '<td class="' + (x.blocca ? 'text-danger' : 'text-muted') + '">' + ENI.UI.escapeHtml(x.testo) + '</td>' +
                    '<td>' + _azione(x) + '</td></tr>';
            }).join('') + '</tbody></table></div>';
    }

    function _azione(x) {
        var f = x.fattura;
        if ((x.codice === 'coe' || x.codice === 'indirizzo') && f.cliente && ENI.State.canWrite('clienti')) {
            return '<button class="btn btn-outline btn-sm" data-ef-cliente="' + ENI.UI.escapeHtml(f.cliente.id) + '">Apri cliente</button>';
        }
        return '<button class="btn btn-outline btn-sm" data-ef-fattura="' + ENI.UI.escapeHtml(f.numero_formattato || '') +
            '" data-ef-anno="' + ENI.UI.escapeHtml(f.anno) + '">Apri fattura</button>';
    }

    function _fuori(titolo, lista) {
        if (!lista.length) return '';
        return '<details class="mb-3"><summary style="cursor:pointer;">' + titolo + ' (' + lista.length + ')</summary>' +
            '<ul class="text-sm mt-2">' + lista.map(function(f) {
                return '<li>' + ENI.UI.escapeHtml(f.numero_formattato + ' · ' + ENI.Utils.intestatario(f).nome) + ' · ' + _euro(f.totale) + '</li>';
            }).join('') + '</ul></details>';
    }

    // ---------- azioni ----------

    function _attach(box) {
        box.querySelector('#ef-scarica').addEventListener('click', function() { _scarica(false); });
        box.querySelector('#ef-prova').addEventListener('click', function() { _scarica(true); });
        box.querySelectorAll('[data-ef-fattura]').forEach(function(b) {
            b.addEventListener('click', function() {
                ENI.Fatturazione.Elenco.mostra(parseInt(b.dataset.efAnno, 10), b.dataset.efFattura);
            });
        });
        box.querySelectorAll('[data-ef-cliente]').forEach(function(b) {
            b.addEventListener('click', async function() {
                try { await ENI.Modules.Clienti.apriModifica(b.dataset.efCliente, _carica); }
                catch(e) { ENI.UI.toast('Errore: ' + e.message, 'danger'); }
            });
        });
    }

    async function _scarica(prova) {
        var p = _prep, sel = _sel;
        if (!p || !p.fatture.length) return;
        if (!prova) {
            if (p.bloccanti || ENI.ExportFatture.soloProva(sel.mese, sel.anno)) return;
            if (p.avvisi && !await ENI.UI.confirm(
                (p.avvisi === 1 ? 'C\'è una fattura annullata e non rifatta' : 'Ci sono ' + p.avvisi + ' fatture annullate e non rifatte') +
                ': non saranno nel file.\n\nScarico lo stesso?')) return;
        }
        var blob = new Blob([ENI.ExportFatture.csv(p.righe)], { type: 'text/csv;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = ENI.ExportFatture.nomeFile(sel.mese, sel.anno, prova);
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        ENI.UI.toast('File scaricato: ' + p.fatture.length + ' fatture, ' + _euro(p.totaleCent / 100), 'success');
    }

    return { render: render };
})();
