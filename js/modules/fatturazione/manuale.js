// ============================================================
// FATTURAZIONE - Tab Nuovo Documento Manuale (Fattura o Ricevuta)
// Form completo con ricerca cliente (o intestatario occasionale),
// righe dinamiche, emissione PDF
// ============================================================

var ENI = ENI || {};
ENI.Fatturazione = ENI.Fatturazione || {};

ENI.Fatturazione.Manuale = (function() {
    'use strict';

    var _clienteSelezionato = null;
    var _righeCounter = 0;
    var _container = null;
    var _ibanLista = [];

    async function render(container) {
        _container = container;
        _clienteSelezionato = null;
        _righeCounter = 0;

        // Carica IBAN emittente
        try {
            var imp = await ENI.API.getImpostazioniFatturazione();
            _ibanLista = (imp && imp.iban_lista && Array.isArray(imp.iban_lista)) ? imp.iban_lista : [];
        } catch(e) { _ibanLista = []; }

        container.innerHTML =
            '<div class="card"><div class="card-body">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;">' +
                '<h3 id="fatt-m-titolo">Nuova fattura manuale</h3>' +
                '<button class="btn btn-secondary btn-sm" id="fatt-m-back">Torna all\'elenco</button>' +
            '</div>' +
            '<form id="fatt-m-form">' +
                // --- Sezione Cliente ---
                '<fieldset class="mb-3">' +
                    '<legend>Cliente</legend>' +
                    '<div class="form-group" style="display:flex;gap:1.5rem;align-items:center;">' +
                        '<label style="display:flex;align-items:center;gap:0.35rem;cursor:pointer;margin:0;">' +
                            '<input type="radio" name="fatt-m-modo" value="anagrafica" checked> Cliente in anagrafica</label>' +
                        '<label style="display:flex;align-items:center;gap:0.35rem;cursor:pointer;margin:0;">' +
                            '<input type="radio" name="fatt-m-modo" value="occasionale"> Cliente occasionale</label>' +
                    '</div>' +
                    '<div id="fatt-m-box-anagrafica">' +
                        '<div class="form-group" style="position:relative;">' +
                            '<input type="text" class="form-input" id="fatt-m-cerca" placeholder="Cerca cliente per nome, P.IVA/COE o targa...">' +
                            // pos-search-dropdown e' la classe vera, quella che usano
                            // Vendite e Buoni: sfondo bianco, bordo, ombra, z-index 1000
                            // e - la cosa che serviva qui - altezza massima con
                            // scorrimento. Prima c'era "pos-search-results", un nome
                            // senza nessuna regola nel CSS: il riquadro nasceva
                            // trasparente, senza bordo e alto quanto l'elenco, quindi
                            // copriva la pagina e i nomi si leggevano sopra il modulo.
                            // Posizione e larghezza le mette la classe: ripeterle qui
                            // inline le farebbe litigare.
                            '<div id="fatt-m-cerca-results" class="pos-search-dropdown" style="display:none;"></div>' +
                        '</div>' +
                        // Il campo di ricerca contiene testo sia che il
                        // cliente sia collegato sia che sia solo scritto a
                        // mano: senza questa spia le due cose sono
                        // indistinguibili, ed e' esattamente l'inciampo
                        // segnalato il 21/10/2026.
                        '<div id="fatt-m-cliente-spia" style="display:none;margin-top:4px;"></div>' +
                        '<div id="fatt-m-cliente-info" style="display:none;"></div>' +
                    '</div>' +
                    '<div id="fatt-m-box-occasionale" style="display:none;">' +
                        '<div class="form-row">' +
                            '<div class="form-group" style="flex:2;"><label class="form-label">Nominativo / Ragione sociale</label>' +
                                '<input type="text" class="form-input" id="fatt-m-occ-nome" placeholder="Es: Mario Rossi"></div>' +
                            '<div class="form-group" style="flex:2;"><label class="form-label">Indirizzo</label>' +
                                '<input type="text" class="form-input" id="fatt-m-occ-indirizzo" placeholder="Via, CAP, Comune"></div>' +
                            '<div class="form-group" style="flex:1;"><label class="form-label">C.F. / COE</label>' +
                                '<input type="text" class="form-input" id="fatt-m-occ-cf" placeholder="Facoltativo"></div>' +
                        '</div>' +
                        '<p class="text-xs text-muted">Il nominativo viene stampato sul documento ma non viene salvato in anagrafica.</p>' +
                    '</div>' +
                '</fieldset>' +
                // --- Sezione Documento ---
                '<fieldset class="mb-3">' +
                    '<legend>Documento</legend>' +
                    '<div class="form-row">' +
                        '<div class="form-group"><label class="form-label">Tipo documento</label>' +
                            '<select class="form-select" id="fatt-m-tipodoc">' +
                                '<option value="FATTURA">Fattura</option>' +
                                '<option value="RICEVUTA">Ricevuta</option>' +
                            '</select></div>' +
                        '<div class="form-group"><label class="form-label">Data emissione</label>' +
                            '<input type="date" class="form-input" id="fatt-m-data" value="' + _oggi() + '" required></div>' +
                        '<div class="form-group"><label class="form-label">Modalit\u00e0 pagamento</label>' +
                            '<select class="form-select" id="fatt-m-modpag">' +
                                '<option value="">Seleziona...</option>' +
                                '<option value="RIBA">RIBA</option>' +
                                '<option value="RID_SDD">RID / SDD</option>' +
                                '<option value="BONIFICO">Bonifico</option>' +
                                '<option value="CONTANTI">Contanti</option>' +
                                '<option value="FINE_MESE">Fine mese</option>' +
                            '</select></div>' +
                        '<div class="form-group"><label class="form-label">Data scadenza</label>' +
                            '<input type="date" class="form-input" id="fatt-m-scad-data">' +
                            '<span class="text-xs text-muted" id="fatt-m-scad-info">Auto: dipende dalla modalità pagamento</span></div>' +
                    '</div>' +
                    '<div class="form-group" id="fatt-m-iban-group" style="display:none;"><label class="form-label">IBAN beneficiario</label>' +
                        '<select class="form-select" id="fatt-m-iban"></select></div>' +
                    '<div class="form-group"><label class="form-label">Note</label>' +
                        '<textarea class="form-input" id="fatt-m-note" rows="2"></textarea></div>' +
                '</fieldset>' +
                // --- Monofase ---
                '<div id="fatt-m-monofase" style="display:none;">' +
                    '<fieldset class="mb-3"><legend>Coefficiente monofase</legend>' +
                        '<div class="form-row">' +
                            '<div class="form-group"><label class="form-label">Mese</label>' +
                                '<select class="form-select" id="fatt-m-mono-mese">' +
                                    ['Gen','Feb','Mar','Apr','Mag','Giu','Lug','Ago','Set','Ott','Nov','Dic'].map(function(n,i) {
                                        return '<option value="' + (i+1) + '">' + n + '</option>';
                                    }).join('') +
                                '</select></div>' +
                            '<div class="form-group"><label class="form-label">Anno</label>' +
                                '<input type="number" class="form-input" id="fatt-m-mono-anno" value="' + new Date().getFullYear() + '"></div>' +
                            '<div class="form-group"><label class="form-label">Coefficiente</label>' +
                                '<input type="text" class="form-input" id="fatt-m-mono-coeff" readonly></div>' +
                            '<button type="button" class="btn btn-outline btn-sm" id="fatt-m-mono-carica" style="margin-bottom:0.75rem;">Carica</button>' +
                        '</div>' +
                        '<p class="text-xs text-muted" id="fatt-m-mono-info"></p>' +
                    '</fieldset>' +
                '</div>' +
                // --- Righe ---
                '<fieldset class="mb-3">' +
                    '<legend>Righe documento</legend>' +
                    '<div id="fatt-m-righe"></div>' +
                    '<button type="button" class="btn btn-outline btn-sm mt-2" id="fatt-m-add-riga">+ Aggiungi riga</button>' +
                '</fieldset>' +
                // --- Totale ---
                '<div class="fatt-m-totale" style="text-align:right;font-size:1.3rem;font-weight:bold;margin:1rem 0;" id="fatt-m-totale">Totale: \u20AC 0,00</div>' +
                // --- Errore in chiaro, dentro il modulo ---
                // Il toast in alto a destra finisce sopra l'header e dura
                // pochi secondi: un errore di salvataggio va letto con
                // calma, accanto al pulsante che l'ha provocato. Questo
                // riquadro resta fino al tentativo successivo.
                '<div id="fatt-m-errore" class="stock-alert" style="display:none;background:#FEE2E2;border-left:4px solid #DC2626;color:#991B1B;margin:0 0 1rem;padding:0.75rem 1rem;"></div>' +
                // --- Azioni ---
                '<div style="display:flex;gap:0.5rem;justify-content:flex-end;">' +
                    '<button type="button" class="btn btn-secondary" id="fatt-m-bozza">Salva bozza</button>' +
                    '<button type="submit" class="btn btn-primary" id="fatt-m-emetti">Emetti fattura</button>' +
                '</div>' +
            '</form>' +
            '</div></div>';

        _attachHandlers();
        _aggiungiRiga();
    }

    function _oggi() {
        var d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    }

    function _attachHandlers() {
        // Torna all'elenco
        document.getElementById('fatt-m-back').addEventListener('click', function() {
            ENI.Fatturazione.Index.vaiA('elenco');
        });

        // Ricerca cliente
        ENI.Utils.setupClienteSearch(
            document.getElementById('fatt-m-cerca'),
            document.getElementById('fatt-m-cerca-results'),
            { clearOnSelect: false, onSelect: _onClienteSelezionato }
        );

        // Scrivere il nome NON seleziona il cliente: vale solo il clic
        // sull'elenco, che e' quello che riempie _clienteSelezionato. Due
        // conseguenze da gestire, perche' il campo "sembra" pieno in
        // entrambi i casi:
        //
        //  - se dopo aver scelto si cambia il testo, la scelta non vale
        //    piu'. Senza questo si salverebbe la fattura al cliente di
        //    prima, con un nome diverso sotto gli occhi;
        //  - al salvataggio, l'avviso deve dire cosa fare (vedi _salva).
        var cercaEl = document.getElementById('fatt-m-cerca');
        cercaEl.addEventListener('input', function() {
            if (_clienteSelezionato &&
                cercaEl.value.trim() !== _clienteSelezionato.nome_ragione_sociale) {
                _clienteSelezionato = null;
                var box = document.getElementById('fatt-m-cliente-info');
                if (box) box.style.display = 'none';
            }
            _aggiornaSpiaCliente();
        });

        // Modo intestatario: anagrafica / occasionale
        document.querySelectorAll('input[name="fatt-m-modo"]').forEach(function(radio) {
            radio.addEventListener('change', _onCambioModo);
        });

        // Tipo documento
        document.getElementById('fatt-m-tipodoc').addEventListener('change', _aggiornaLabelDoc);

        // Popola dropdown IBAN e mostra/nascondi in base a modalità pagamento
        _popolaDropdownIban();
        document.getElementById('fatt-m-modpag').addEventListener('change', function() {
            var val = document.getElementById('fatt-m-modpag').value;
            var show = (val === 'BONIFICO' || val === 'RIBA' || val === 'RID_SDD');
            document.getElementById('fatt-m-iban-group').style.display = show ? '' : 'none';
            _aggiornaScadenzaAuto();
        });
        document.getElementById('fatt-m-data').addEventListener('change', _aggiornaScadenzaAuto);
        _aggiornaScadenzaAuto();

        // Aggiungi riga
        document.getElementById('fatt-m-add-riga').addEventListener('click', _aggiungiRiga);

        // Carica coefficiente monofase
        document.getElementById('fatt-m-mono-carica').addEventListener('click', async function() {
            var mese = parseInt(document.getElementById('fatt-m-mono-mese').value, 10);
            var anno = parseInt(document.getElementById('fatt-m-mono-anno').value, 10);
            var meseRif = anno + '-' + String(mese).padStart(2, '0') + '-01';
            try {
                var rows = await ENI.API.getAll('coefficiente_monofase_mensile', {
                    filters: [{ op: 'eq', col: 'mese_riferimento', val: meseRif }]
                });
                if (rows && rows.length && rows[0].coefficiente_monofase) {
                    document.getElementById('fatt-m-mono-coeff').value = rows[0].coefficiente_monofase;
                    document.getElementById('fatt-m-mono-info').textContent = 'Coefficiente trovato: ' + rows[0].coefficiente_monofase + ' (stato: ' + rows[0].stato + ')';
                } else {
                    document.getElementById('fatt-m-mono-coeff').value = '';
                    document.getElementById('fatt-m-mono-info').textContent = 'Nessun coefficiente disponibile per questo mese. Verificare nel modulo Coeff. Monofase.';
                }
            } catch(e) {
                ENI.UI.toast('Errore caricamento coefficiente: ' + e.message, 'danger');
            }
        });

        // Bozza
        document.getElementById('fatt-m-bozza').addEventListener('click', function() {
            _salva('BOZZA');
        });

        // Emetti
        document.getElementById('fatt-m-form').addEventListener('submit', function(e) {
            e.preventDefault();
            _salva('EMESSA');
        });
    }

    // --- Tipo documento ---

    function _tipoDoc() {
        var sel = document.getElementById('fatt-m-tipodoc');
        return sel ? sel.value : 'FATTURA';
    }

    function _labelDoc() {
        return _tipoDoc() === 'RICEVUTA' ? 'ricevuta' : 'fattura';
    }

    function _aggiornaLabelDoc() {
        var label = _labelDoc();
        document.getElementById('fatt-m-titolo').textContent = 'Nuova ' + label + ' manuale';
        document.getElementById('fatt-m-emetti').textContent = 'Emetti ' + label;
    }

    // --- Modo intestatario ---

    function _isOccasionale() {
        var r = document.querySelector('input[name="fatt-m-modo"]:checked');
        return !!r && r.value === 'occasionale';
    }

    function _onCambioModo() {
        var occ = _isOccasionale();
        document.getElementById('fatt-m-box-anagrafica').style.display = occ ? 'none' : '';
        document.getElementById('fatt-m-box-occasionale').style.display = occ ? '' : 'none';

        if (occ) {
            // Nessuna anagrafica: niente monofase, niente rif. amministrazione
            _clienteSelezionato = null;
            document.getElementById('fatt-m-cerca').value = '';
            document.getElementById('fatt-m-cliente-info').style.display = 'none';
            var monoDiv = document.getElementById('fatt-m-monofase');
            if (monoDiv) monoDiv.style.display = 'none';
            // Proposte tipiche per un cliente di passaggio (restano modificabili)
            document.getElementById('fatt-m-tipodoc').value = 'RICEVUTA';
            document.getElementById('fatt-m-modpag').value = 'CONTANTI';
            document.getElementById('fatt-m-modpag').dispatchEvent(new Event('change'));
            _aggiornaLabelDoc();
        } else {
            // Tornando all'anagrafica il ramo di sopra non gira, e prima
            // restavano appese le proposte del cliente occasionale:
            // Ricevuta e CONTANTI. Dava l'impressione che un cliente
            // fosse collegato quando non lo era -- il campo "Modalita
            // pagamento" sembrava riempito dall'anagrafica.
            _clienteSelezionato = null;
            document.getElementById('fatt-m-cliente-info').style.display = 'none';
            document.getElementById('fatt-m-tipodoc').value = 'FATTURA';
            document.getElementById('fatt-m-modpag').value = '';
            document.getElementById('fatt-m-modpag').dispatchEvent(new Event('change'));
            _aggiornaLabelDoc();
        }
        _aggiornaSpiaCliente();
        _puliscErrore();
    }

    function _onClienteSelezionato(cliente) {
        _clienteSelezionato = cliente;
        document.getElementById('fatt-m-cerca').value = cliente.nome_ragione_sociale;
        _aggiornaSpiaCliente();
        _puliscErrore();

        // Proposta tipo documento in base all'anagrafica (sovrascrivibile)
        document.getElementById('fatt-m-tipodoc').value = cliente.tipo === 'Privato' ? 'RICEVUTA' : 'FATTURA';
        _aggiornaLabelDoc();

        // Precompila da anagrafica
        if (cliente.modalita_pagamento_fattura) {
            document.getElementById('fatt-m-modpag').value = cliente.modalita_pagamento_fattura;
            document.getElementById('fatt-m-modpag').dispatchEvent(new Event('change'));
        }
        _aggiornaScadenzaAuto();

        // Monofase
        var monoDiv = document.getElementById('fatt-m-monofase');
        if (monoDiv) monoDiv.style.display = cliente.applica_monofase ? 'block' : 'none';

        // Info box
        var box = document.getElementById('fatt-m-cliente-info');
        box.style.display = 'block';
        box.innerHTML =
            '<div class="card" style="background:var(--bg-secondary);padding:0.75rem;margin-top:0.5rem;">' +
                '<strong>' + ENI.UI.escapeHtml(cliente.nome_ragione_sociale) + '</strong>' +
                (cliente.p_iva_coe ? ' &mdash; COE/P.IVA: ' + ENI.UI.escapeHtml(cliente.p_iva_coe) : '') +
                (cliente.sede_legale_indirizzo ? '<br>' + ENI.UI.escapeHtml([cliente.sede_legale_indirizzo, cliente.sede_legale_cap, cliente.sede_legale_comune].filter(Boolean).join(', ')) : '') +
                (cliente.rif_amministrazione ? '<br>Rif. amm.: ' + ENI.UI.escapeHtml(cliente.rif_amministrazione) : '') +
                (cliente.modalita_pagamento_fattura ? '<br>Pagamento: ' + cliente.modalita_pagamento_fattura + ' &mdash; Scadenza: ' + ENI.Fatturazione.Scadenza.descrivi(cliente.modalita_pagamento_fattura) : '') +
                (cliente.prepagato ? '<br>Prepagato &mdash; credito rimasto: <strong id="fatt-m-credito">...</strong>' +
                    '<label class="form-check" style="margin-top:0.5rem;"><input type="checkbox" id="fatt-m-ricarica"> <strong>Ricarica prepagato</strong> (acconto gi\u00e0 pagato, aumenta il credito)</label>' : '') +
            '</div>';
        if (cliente.prepagato) _attachPrepagato(cliente);
    }

    function _isRicarica() {
        var cb = document.getElementById('fatt-m-ricarica');
        return !!(cb && cb.checked && _clienteSelezionato && _clienteSelezionato.prepagato);
    }

    function _attachPrepagato(cliente) {
        document.getElementById('fatt-m-ricarica').addEventListener('change', function() {
            _aggiornaScadenzaAuto();
            var riga = document.querySelector('.fatt-m-riga');
            var desc = riga && riga.querySelector('.r-desc');
            if (_isRicarica() && desc && !desc.value.trim()) {
                desc.value = 'Ricarica prepagato - acconto';
                riga.querySelector('.r-cat').value = 'ALTRO';
            }
        });
        ENI.API.getCreditiPrepagati([cliente]).then(function(crediti) {
            return ENI.UI.formatValuta(crediti[cliente.id].residuo / 100);
        }, function() { return 'non disponibile'; }).then(function(testo) {
            var el = document.getElementById('fatt-m-credito');
            if (el && _clienteSelezionato === cliente) el.textContent = testo;
        });
    }

    function _aggiornaScadenzaAuto() {
        var dataEm = document.getElementById('fatt-m-data').value;
        var modPag = document.getElementById('fatt-m-modpag').value;
        if (!dataEm) return;
        if (_isRicarica()) {
            document.getElementById('fatt-m-scad-data').value = dataEm;
            document.getElementById('fatt-m-scad-info').textContent = 'Ricarica: gi\u00e0 pagata';
            return;
        }
        var scad = ENI.Fatturazione.Scadenza.calcola(dataEm, modPag);
        var iso = scad.getFullYear() + '-' + String(scad.getMonth()+1).padStart(2,'0') + '-' + String(scad.getDate()).padStart(2,'0');
        document.getElementById('fatt-m-scad-data').value = iso;
        document.getElementById('fatt-m-scad-info').textContent = ENI.Fatturazione.Scadenza.descrivi(modPag);
    }

    function _popolaDropdownIban() {
        var sel = document.getElementById('fatt-m-iban');
        if (!sel) return;
        var opts = '<option value="">-- Nessuno --</option>';
        _ibanLista.forEach(function(item) {
            var label = (item.banca ? item.banca + ' \u2014 ' : '') + item.iban;
            opts += '<option value="' + ENI.UI.escapeHtml(item.iban) + '">' + ENI.UI.escapeHtml(label) + '</option>';
        });
        sel.innerHTML = opts;
    }

    function _aggiungiRiga() {
        _righeCounter++;
        var id = 'riga-' + _righeCounter;
        var html =
            '<div class="form-row fatt-m-riga" id="' + id + '" style="align-items:flex-end;gap:0.5rem;margin-bottom:0.5rem;">' +
                '<div class="form-group" style="flex:3;"><label class="form-label">Descrizione</label>' +
                    '<input type="text" class="form-input r-desc" placeholder="Es: Rifornimento gasolio" required></div>' +
                '<div class="form-group" style="flex:1;"><label class="form-label">Qt\u00e0</label>' +
                    '<input type="number" class="form-input r-qta" value="1" step="0.001" min="0"></div>' +
                '<div class="form-group" style="flex:1;"><label class="form-label">U.M.</label>' +
                    '<select class="form-select r-um"><option value="pz">pz</option><option value="L">L</option><option value="servizio">servizio</option></select></div>' +
                '<div class="form-group" style="flex:1;"><label class="form-label">Prezzo</label>' +
                    '<input type="number" class="form-input r-prezzo" value="0" step="0.0001" min="0"></div>' +
                '<div class="form-group" style="flex:1;"><label class="form-label">Categoria</label>' +
                    '<select class="form-select r-cat">' +
                        '<option value="CARBURANTE">Carburante</option>' +
                        '<option value="LAVAGGIO">Lavaggio</option>' +
                        '<option value="ACCESSORIO">Accessorio</option>' +
                        '<option value="ALTRO">Altro</option>' +
                    '</select></div>' +
                '<div class="form-group" style="flex:1;text-align:right;"><label class="form-label">Importo</label>' +
                    '<span class="r-importo" style="display:block;font-weight:bold;padding:0.5rem 0;">\u20AC 0,00</span></div>' +
                '<button type="button" class="btn btn-danger btn-sm r-rimuovi" style="margin-bottom:0.75rem;">&times;</button>' +
            '</div>';

        document.getElementById('fatt-m-righe').insertAdjacentHTML('beforeend', html);

        var row = document.getElementById(id);
        row.querySelector('.r-qta').addEventListener('input', function() { _aggiornaImportoRiga(row); });
        row.querySelector('.r-prezzo').addEventListener('input', function() { _aggiornaImportoRiga(row); });
        row.querySelector('.r-rimuovi').addEventListener('click', function() {
            row.remove();
            _aggiornaTotale();
        });
    }

    function _aggiornaImportoRiga(row) {
        var qta = parseFloat(row.querySelector('.r-qta').value) || 0;
        var prezzo = parseFloat(row.querySelector('.r-prezzo').value) || 0;
        var importo = Math.round(qta * prezzo * 100) / 100;
        // maximumFractionDigits va dichiarato: senza, toLocaleString
        // arriva a tre decimali da solo e l'importo di una riga a
        // prezzo lungo uscirebbe come "98,832" sotto il campo.
        // L'importo e' in euro: due decimali, sempre.
        row.querySelector('.r-importo').textContent = '\u20AC ' + importo.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        _aggiornaTotale();
    }

    function _aggiornaTotale() {
        var totale = 0;
        document.querySelectorAll('.fatt-m-riga').forEach(function(row) {
            var qta = parseFloat(row.querySelector('.r-qta').value) || 0;
            var prezzo = parseFloat(row.querySelector('.r-prezzo').value) || 0;
            totale += Math.round(qta * prezzo * 100) / 100;
        });
        document.getElementById('fatt-m-totale').textContent = 'Totale: \u20AC ' + totale.toLocaleString('it-IT', { minimumFractionDigits: 2 });
    }

    function _raccogliRighe() {
        var righe = [];
        document.querySelectorAll('.fatt-m-riga').forEach(function(row, i) {
            var qta = parseFloat(row.querySelector('.r-qta').value) || 0;
            var prezzo = parseFloat(row.querySelector('.r-prezzo').value) || 0;
            var importo = Math.round(qta * prezzo * 100) / 100;
            righe.push({
                ordine: i,
                descrizione: row.querySelector('.r-desc').value.trim(),
                quantita: qta,
                unita_misura: row.querySelector('.r-um').value,
                prezzo_unitario: prezzo,
                importo: importo,
                categoria: row.querySelector('.r-cat').value
            });
        });
        return righe;
    }

    // Mostra l'errore DENTRO il modulo e ci porta lo sguardo. Il toast
    // resta (serve a chi sta altrove nella pagina) ma non e' piu' l'unico
    // posto in cui leggere: finiva sopra l'header e dopo pochi secondi
    // spariva.
    function _mostraErrore(testo) {
        var box = document.getElementById('fatt-m-errore');
        if (box) {
            box.textContent = testo;
            box.style.display = 'block';
            box.scrollIntoView({ block: 'center' });
        }
        ENI.UI.toast(testo, 'danger');
    }

    function _puliscErrore() {
        var box = document.getElementById('fatt-m-errore');
        if (box) { box.textContent = ''; box.style.display = 'none'; }
    }

    // La spia sotto il campo di ricerca: dice se il cliente e' COLLEGATO
    // o se nel campo c'e' solo del testo. Senza questa, le due situazioni
    // si vedono uguali.
    function _aggiornaSpiaCliente() {
        var spia = document.getElementById('fatt-m-cliente-spia');
        if (!spia) return;
        var scritto = (document.getElementById('fatt-m-cerca') || {}).value || '';
        scritto = scritto.trim();
        if (_clienteSelezionato) {
            spia.style.display = 'block';
            spia.innerHTML = '<span class="text-xs" style="color:#166534;font-weight:600;">' +
                '✅ cliente collegato</span>';
        } else if (scritto) {
            spia.style.display = 'block';
            spia.innerHTML = '<span class="text-xs" style="color:#991B1B;font-weight:600;">' +
                '⚠️ nessun cliente collegato — clicca il nome nell’elenco</span>';
        } else {
            spia.style.display = 'none';
            spia.innerHTML = '';
        }
    }

    // Un doppio clic non deve creare due documenti
    var _inSalvataggio = false;
    async function _salva(stato) {
        if (_inSalvataggio) return;
        _inSalvataggio = true;
        try { await _salvaDocumento(stato); } finally { _inSalvataggio = false; }
    }

    async function _salvaDocumento(stato) {
        _puliscErrore();   // ogni tentativo riparte pulito
        var occasionale = _isOccasionale();
        var occNome = occasionale ? document.getElementById('fatt-m-occ-nome').value.trim() : '';

        if (occasionale) {
            if (!occNome) {
                _mostraErrore('Inserisci il nominativo dell\'intestatario');
                return;
            }
        } else if (!_clienteSelezionato) {
            // "Seleziona un cliente" mentre il nome e' scritto nel campo
            // sembra un errore del programma. Dire cosa manca davvero.
            var scritto = document.getElementById('fatt-m-cerca').value.trim();
            _mostraErrore(scritto
                ? "Scrivere il nome non basta: clicca “" + scritto + "” nell’elenco che compare sotto al campo"
                : "Cerca il cliente e scegli il suo nome dall’elenco");
            return;
        }

        var righe = _raccogliRighe();
        if (!righe.length) {
            _mostraErrore('Inserisci almeno una riga');
            return;
        }
        var totale = righe.reduce(function(s, r) { return s + r.importo; }, 0);
        if (totale <= 0) {
            _mostraErrore('Il totale deve essere maggiore di zero');
            return;
        }

        var dataEm = document.getElementById('fatt-m-data').value;
        var dataScadStr = document.getElementById('fatt-m-scad-data').value;
        if (!dataScadStr) {
            // Fallback: ricalcola al volo
            var modPag = document.getElementById('fatt-m-modpag').value;
            var scad = ENI.Fatturazione.Scadenza.calcola(dataEm, modPag);
            dataScadStr = scad.getFullYear() + '-' + String(scad.getMonth()+1).padStart(2,'0') + '-' + String(scad.getDate()).padStart(2,'0');
        }

        var modPagSel = document.getElementById('fatt-m-modpag').value;
        var fattura = {
            data_emissione: dataEm,
            data_scadenza: dataScadStr,
            cliente_id: occasionale ? null : _clienteSelezionato.id,
            tipo: 'MANUALE',
            tipo_documento: _tipoDoc(),
            totale: totale,
            modalita_pagamento: modPagSel || null,
            iban_beneficiario: null,
            stato: stato,
            note: document.getElementById('fatt-m-note').value.trim() || null,
            rif_amministrazione: occasionale ? null : (_clienteSelezionato.rif_amministrazione || null)
        };

        // Intestatario libero: valorizzato solo per i documenti senza anagrafica
        if (occasionale) {
            fattura.intestatario_nome = occNome;
            fattura.intestatario_indirizzo = document.getElementById('fatt-m-occ-indirizzo').value.trim() || null;
            fattura.intestatario_cf = document.getElementById('fatt-m-occ-cf').value.trim() || null;
        }

        if (_isRicarica()) fattura.acconto = true;

        // Monofase (solo per clienti in anagrafica)
        if (!occasionale && _clienteSelezionato.applica_monofase) {
            var coeff = parseFloat(document.getElementById('fatt-m-mono-coeff').value);
            if (coeff) {
                fattura.monofase_coefficiente = coeff;
                fattura.monofase_mese = parseInt(document.getElementById('fatt-m-mono-mese').value, 10);
                fattura.monofase_anno = parseInt(document.getElementById('fatt-m-mono-anno').value, 10);
            }
        }

        // IBAN dal dropdown: solo per le modalità che lo prevedono
        // (altrimenti finirebbe stampato anche su una ricevuta in contanti)
        if (modPagSel === 'BONIFICO' || modPagSel === 'RIBA' || modPagSel === 'RID_SDD') {
            var ibanSel = document.getElementById('fatt-m-iban').value;
            if (ibanSel) fattura.iban_beneficiario = ibanSel;
        }

        try {
            var etichetta = _labelDoc() === 'ricevuta' ? 'Ricevuta' : 'Fattura';
            var f = await ENI.API.salvaFattura(fattura, righe, null);
            ENI.UI.toast(etichetta + (f.numero ? ' ' + f.numero_formattato : '') + ' ' + (stato === 'BOZZA' ? 'salvata come bozza' : 'emessa'), 'success');

            // Se emessa, genera PDF
            if (stato === 'EMESSA') {
                try {
                    var full = await ENI.API.getFatturaCompleta(f.id);
                    var imp2 = await ENI.API.getImpostazioniFatturazione();
                    await ENI.Fatturazione.Pdf.generaPdf(full, imp2);
                } catch(e) {
                    ENI.UI.toast(etichetta + ' emessa ma errore PDF: ' + e.message, 'warning');
                }
            }

            ENI.Fatturazione.Index.vaiA('elenco');
        } catch(e) {
            _mostraErrore('Errore: ' + e.message);
        }
    }

    return { render: render };
})();
