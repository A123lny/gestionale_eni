// ============================================================
// GESTIONALE ENI - Modulo Cassa v3
// Chiusura giornaliera con POS tabs, banconote per taglio, storico
// ============================================================

var ENI = ENI || {};
ENI.Modules = ENI.Modules || {};

ENI.Modules.Cassa = (function() {
    'use strict';

    var _cassa = null;
    var _spese = [];
    var _posTotals = null;
    var _dataSelezionata = '';
    var _modalitaModifica = false;

    // Incasso lavaggi della giornata, letto dal modulo Lavaggi e non dalle
    // vendite: non tutti i lavaggi generano una vendita e i due totali
    // finivano per non coincidere. null = lettura non riuscita.
    var _totLavaggi = null;

    // Quadratura: prezzi al litro della giornata chiusa precedente, per capire
    // se il prezzo e' cambiato. Vedi js/lib/cassa-quadratura.js per il perche'.
    var _prezziPrec = {};

    // ============================================================
    // RENDER PRINCIPALE
    // ============================================================

    async function render(container) {
        _dataSelezionata = ENI.UI.oggiISO();

        container.innerHTML =
            '<div class="page-header" style="display:flex; align-items:center; gap:10px;">' +
                '<h1 class="page-title" style="margin:0;">\u{1F4B0} Cassa</h1>' +
                '<button type="button" id="btn-guida-cassa" title="Guida: cosa inserire in ogni campo" ' +
                    'style="background:none; border:1.5px solid var(--color-primary); color:var(--color-primary); ' +
                    'border-radius:50%; width:30px; height:30px; padding:0; font-weight:700; cursor:pointer; ' +
                    'font-size:1rem; line-height:1; flex:0 0 auto;">?</button>' +
            '</div>' +
            '<div class="cassa-tabs">' +
                '<button class="cassa-tab active" data-tab="chiusura">\u{1F4CB} Chiusura Giornaliera</button>' +
                '<button class="cassa-tab" data-tab="storico">\u{1F4CA} Storico Mensile</button>' +
            '</div>' +
            '<div id="cassa-tab-content">' +
                '<div class="flex justify-center" style="padding:2rem;"><div class="spinner"></div></div>' +
            '</div>';

        // Tab switching
        container.querySelectorAll('.cassa-tab').forEach(function(btn) {
            btn.addEventListener('click', function() {
                var tab = this.dataset.tab;
                container.querySelectorAll('.cassa-tab').forEach(function(b) {
                    b.classList.remove('active');
                });
                this.classList.add('active');
                if (tab === 'chiusura') {
                    _loadAndRenderCassa();
                } else {
                    _renderStorico();
                }
            });
        });

        // Guida: cosa inserire in ogni campo
        var btnGuida = container.querySelector('#btn-guida-cassa');
        if (btnGuida) btnGuida.addEventListener('click', _mostraGuidaCassa);

        await _loadAndRenderCassa();
    }

    // Guida contestuale: spiega ogni campo/sezione della chiusura
    function _mostraGuidaCassa() {
        var voce = function(titolo, testo) {
            return '<div style="margin-bottom:10px;">' +
                '<div style="font-weight:600; color:var(--color-secondary);">' + titolo + '</div>' +
                '<div class="text-sm text-muted">' + testo + '</div>' +
            '</div>';
        };
        var blocco = function(icona, titolo, contenuto) {
            return '<div style="margin-bottom:18px;">' +
                '<div style="font-weight:700; font-size:1.05rem; margin-bottom:8px; border-bottom:1px solid var(--border-color); padding-bottom:4px;">' + icona + ' ' + titolo + '</div>' +
                contenuto +
            '</div>';
        };

        var body =
            '<div style="max-height:65vh; overflow-y:auto; padding-right:6px;">' +
            '<div class="text-sm text-muted" style="margin-bottom:16px;">La <strong>Data conteggio</strong> è il <strong>giorno precedente</strong> (la chiusura si fa il giorno dopo).<br><br>' +
                '<strong>Come si controlla la cassa:</strong> quello che hai incassato (contanti, POS, buoni) più i crediti deve essere uguale a quello che hai venduto.<br>' +
                '• Se risulta di più, la cassa scrive <strong>"X € in più"</strong>.<br>' +
                '• Se risulta di meno, scrive <strong>"mancano X €"</strong>.<br><br>' +
                '<strong>Non torna mai al centesimo, ed è normale.</strong> Lo scontrino della sera conta tutti i litri del giorno a un solo prezzo, mentre gli incassi sono soldi veri. Quando il prezzo del carburante cambia durante il giorno, i due numeri non coincidono. In sei mesi queste differenze si sono compensate: <strong>i soldi non mancano.</strong><br><br>' +
                'Per questo la cassa ti dà un giudizio:<br>' +
                '• <strong style="color:#166534;">Cassa regolare</strong> → differenza fino a 300 € (600 € se il prezzo è cambiato). Non c\'è niente da cercare.<br>' +
                '• <strong style="color:#92400E;">Da controllare</strong> → un po\' oltre il limite. Probabilmente è tutto a posto, ma conviene ricontrollare chiusure POS e crediti.<br>' +
                '• <strong style="color:#991B1B;">Differenza anomala</strong> → molto oltre il limite. Quasi sempre c\'è un errore: una chiusura POS dimenticata o inserita due volte, litri battuti male, un rifornimento a credito non registrato.<br><br>' +
                'Se il prezzo è cambiato durante il giorno puoi scrivere, sotto il carburante, quanti litri erano già stati venduti al prezzo vecchio: il conto diventa più preciso. È facoltativo.' +
            '</div>' +

            blocco('⛽', 'Venduto Carburante',
                voce('Super SP / Diesel / Diesel+', 'Litri ed euro venduti nella <strong>giornata precedente</strong>, <strong>SENZA la notte</strong>. Il dato comprensivo della notte va sul portale PA e in Marginalità Carburante.')
            ) +

            blocco('\u{1F6D2}', 'Venduto Negozio',
                voce('Tutte le voci (Bar, AdBlue, Lavaggi, Altro/Varie…)', 'Compilate <strong>in automatico dal modulo Vendite</strong> del giorno: sono in sola lettura. Per correggere un importo, apri la vendita nel modulo Vendite. "Altro / Varie" raccoglie tutto ciò che non ha una categoria dedicata.')
            ) +

            blocco('\u{1F4B5}', 'Contanti',
                voce('Banconote', 'Inserisci il <strong>numero di pezzi</strong> per ogni taglio (non l\'importo).') +
                voce('Monete', 'Inserisci il <strong>totale in €</strong> delle monete.') +
                voce('Fondo Cassa Fisso', 'Solo informativo: <strong>non</strong> incide sul calcolo.')
            ) +

            blocco('\u{1F4B3}', 'POS',
                voce('BSI Carburante / Lavaggi / Accessori, Carisp, Carta Azzurra', 'Gli importi dei vari terminali/circuiti. Puoi aggiungere più righe per lo stesso terminale.')
            ) +

            blocco('\u{1F3AB}', 'Buoni Incassati (nostri)',
                voce('Buoni Cartacei / Wallet Digitale', 'Buoni emessi <strong>da noi</strong> e usati oggi dai clienti come pagamento.')
            ) +

            blocco('\u{1F4B8}', 'Spese in Contanti',
                voce('Spese del giorno', 'Soldi <strong>usciti dal cassetto</strong> per spese già pagate in contanti. Si registrano nel modulo Spese e vengono <strong>riaggiunte</strong> all\'incassato (perché quei contanti mancano fisicamente ma erano incasso).')
            ) +

            blocco('⏳', 'Crediti Generati Oggi',
                voce('Buoni ENI Carburante', 'I <strong>voucher carburante ENI</strong> usati dai clienti.') +
                voce('Bollette/Green Money', '<strong>Clienti che non pagano subito</strong> e vanno in credito (es. Lenny).') +
                voce('4TSCARD', 'Addebiti dei clienti con <strong>tessera fidelity</strong>.') +
                voce('Incasso Crediti (rientri)', 'Quando un cliente <strong>ti ripaga</strong> un credito passato, registralo nel modulo <strong>Vendite → 💰 Incasso Credito</strong>: compare qui in automatico e viene <strong>scalato dai crediti</strong> (non è una vendita). Conti comunque i contanti/POS nel cassetto come sempre.')
            ) +

            '<div style="background:var(--bg-secondary); border-radius:8px; padding:10px; font-size:0.85rem;">' +
                '💡 <strong>In breve:</strong> il carburante lo scrivi a mano, il negozio arriva da solo dalle Vendite. ' +
                'Nell\'incassato metti come hai preso i soldi (contanti + POS + buoni). Nei crediti solo ciò che <strong>non</strong> è stato incassato oggi.' +
            '</div>' +
            '</div>';

        ENI.UI.showModal({
            title: '❓ Guida alla Chiusura Cassa',
            body: body,
            size: 'lg',
            footer: '<button class="btn btn-primary" data-modal-close>Ho capito</button>'
        });
    }

    // ============================================================
    // CARICAMENTO DATI
    // ============================================================

    async function _loadAndRenderCassa() {
        _modalitaModifica = false;
        if (_bozzaTimer) { clearTimeout(_bozzaTimer); _bozzaTimer = null; } // evita bozze "a cavallo" fra date diverse
        var contentEl = document.getElementById('cassa-tab-content');
        if (contentEl) {
            contentEl.innerHTML = '<div class="flex justify-center" style="padding:2rem;"><div class="spinner"></div></div>';
        }
        try {
            _cassa = await ENI.API.getCassaPerData(_dataSelezionata);
            _spese = await ENI.API.getSpeseCassa(_dataSelezionata);
        } catch(e) {
            _cassa = null;
            _spese = [];
        }

        // Incasso lavaggi della giornata. Si legge sempre, anche a cassa chiusa:
        // serve a far vedere subito se il valore salvato non corrisponde piu' ai
        // lavaggi, con il pulsante "usa" per riallinearlo.
        try {
            _totLavaggi = await ENI.API.getTotaleLavaggiPerData(_dataSelezionata);
        } catch(e) {
            _totLavaggi = null;
        }

        await _caricaQuadratura();

        // Carica totali POS vendita (se cassa non chiusa)
        _posTotals = null;
        if (!_cassa || _cassa.stato !== 'chiusa') {
            try {
                _posTotals = await ENI.API.getVenditeTotaliPerData(_dataSelezionata);
            } catch(e) {
                _posTotals = null;
            }
        }

        _renderForm();
    }

    // Prezzi al litro della giornata chiusa precedente: servono a capire se il
    // prezzo e' cambiato. Se la lettura fallisce la cassa deve restare usabile,
    // quindi si va avanti senza avviso: meglio nessun avviso di uno sbagliato.
    async function _caricaQuadratura() {
        var Q = ENI.CassaQuadratura;
        _prezziPrec = {};
        if (!Q || !_dataSelezionata) return;

        try {
            var prec = await ENI.API.getCassaPrecedenteChiusa(_dataSelezionata);
            // Il confronto col prezzo di oggi lo fa _ricalcola sui campi vivi,
            // cosi' l'avviso compare mentre si digita e non solo al caricamento.
            if (prec) _prezziPrec = Q.prezziDaCassa(prec);
        } catch (e) { /* nessun avviso di cambio prezzo */ }
    }

    // ============================================================
    // RENDER FORM CHIUSURA
    // ============================================================

    function _renderForm() {
        var contentEl = document.getElementById('cassa-tab-content');
        if (!contentEl) return;

        var c = _cassa || {};
        var isChiusaReale = c.stato === 'chiusa';
        var isChiusa = isChiusaReale && !_modalitaModifica;
        var totSpese = _spese.reduce(function(s, sp) {
            return s + Number(sp.importo || 0);
        }, 0);

        // Memorizza l'eventuale tab POS attivo prima del re-render (preserva la posizione utente)
        var posTabAttivoEl = contentEl.querySelector('.pos-tab-btn.active');
        var posTabAttivo = posTabAttivoEl ? posTabAttivoEl.dataset.posTab : null;

        var badgeHtml;
        if (isChiusaReale && _modalitaModifica) {
            badgeHtml = '<span class="badge badge-warning">\u{1F513} In modifica</span>';
        } else if (isChiusa) {
            badgeHtml = '<span class="badge badge-danger">\uD83D\uDD12 Chiusa</span>';
        } else if (c.stato === 'aperta') {
            badgeHtml = '<span class="badge badge-gray">\u{1F4DD} Bozza</span>';
        } else {
            badgeHtml = '<span class="badge badge-success">\u2705 Aperta</span>';
        }
        // Indicatore autosalvataggio (solo quando la cassa \u00E8 editabile)
        var statusHtml = !isChiusa ? '<div id="cassa-bozza-status" class="text-xs text-muted" style="margin-top:2px;">' +
            (c.stato === 'aperta' ? '\uD83D\uDCDD Bozza salvata' : '') + '</div>' : '';

        var bannerHtml = '';
        if (isChiusaReale && _modalitaModifica) {
            bannerHtml = '<div class="stock-alert mb-4" style="background:#DBEAFE; border-left-color:#3B82F6;">' +
                '\u270F\uFE0F Modalit\u00E0 modifica attiva. Le modifiche verranno registrate nel log.' +
            '</div>';
        } else if (isChiusa) {
            bannerHtml = '<div class="stock-alert mb-4" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">' +
                '<span>\u{1F512} Cassa chiusa per questa data. Dati in sola lettura.</span>' +
                '<div style="display:flex; gap:8px;">' +
                    '<button type="button" class="btn btn-sm" id="btn-sblocca-cassa" ' +
                        'style="background:none; border:1px solid var(--color-primary); color:var(--color-primary);">' +
                        '\u270F\uFE0F Modifica' +
                    '</button>' +
                    '<button type="button" class="btn btn-sm" id="btn-sposta-data" ' +
                        'style="background:none; border:1px solid #D97706; color:#D97706;">' +
                        '\u{1F4C5} Sposta data' +
                    '</button>' +
                '</div>' +
              '</div>';
        }

        contentEl.innerHTML =
            // Header: data selezionata + stato
            '<div class="cassa-section cassa-header-section">' +
                '<div class="cassa-data-row">' +
                    '<div>' +
                        '<label class="form-label">Data conteggio</label>' +
                        '<input type="date" class="form-input" id="cassa-data" ' +
                            'value="' + _dataSelezionata + '" max="' + ENI.UI.oggiISO() + '">' +
                    '</div>' +
                    '<div>' + badgeHtml + statusHtml + '</div>' +
                '</div>' +
                _hint('ℹ️ <strong>Data conteggio:</strong> inserisci il <strong>giorno precedente</strong> (la chiusura si fa il giorno dopo).') +
            '</div>' +

            bannerHtml +

            '<form id="form-cassa" class="cassa-compact">' +

                // Fondo cassa (solo informativo)
                _section('\u{1F4C5} Informazioni Giornata',
                    '<div class="cassa-grid">' +
                        _cassaInput('Fondo Cassa Fisso', 'fondo_cassa', c.fondo_cassa || (ENI.Config.CONSTANTS.FONDO_CASSA_DEFAULT || 1500), 'number') +
                    '</div>' +
                    '<div class="text-sm text-muted mt-2">Importo fondo cassa fisso \u2014 solo informativo, <strong>non incide</strong> sul calcolo incassato</div>'
                ) +

                // ════════ LAYOUT 2 COLONNE (solo chiusa) ════════
                '<div class="' + (isChiusa ? 'cassa-two-col' : '') + '">' +

                    // ──── COLONNA SINISTRA: VENDUTO ────
                    '<div>' +

                        // Venduto Carburante
                        _section('\u26FD Venduto Carburante',
                            _hint('\u2139\uFE0F Inserisci solo il venduto della <strong>giornata precedente</strong> (NON comprensiva della notte).<br>' +
                                'Il dato <strong>comprensivo della notte</strong> va invece sul <strong>portale PA</strong> e in <strong>Marginalit\u00E0 Carburante \u2192 Registra vendita</strong>.') +
                            _renderCarburanteTable(c) +
                            '<div class="cassa-subtotal text-right mt-3">Totale Carburante: ' +
                                '<span id="tot-carburante-litri" style="font-weight:600;">0 L</span>' +
                                '<span style="opacity:.5; margin:0 6px;">\u00B7</span>' +
                                '<span id="tot-carburante">\u20AC 0,00</span>' +
                            '</div>'
                        ) +

                        // Venduto Negozio (fonte unica: modulo Vendite)
                        _section('\u{1F6D2} Venduto Negozio' +
                            (_posTotals && _posTotals.numVendite > 0
                                ? ' <span class="badge badge-success" style="font-size:0.75rem; margin-left:8px;">' +
                                    _posTotals.numVendite + ' vendite: ' + ENI.UI.formatValuta(_posTotals.totaleVendite) +
                                  '</span>'
                                : ''),
                            _hint('\u2139\uFE0F Importi presi <strong>automaticamente dal modulo Vendite</strong> del giorno (sola lettura). Per correggere una vendita, aprila nel modulo Vendite.') +
                            '<div class="cassa-grid">' +
                                _vendutoNegozio('Bar', 'venduto_bar', 'Bar', c) +
                                _vendutoNegozio('Oli e lubrificanti', 'venduto_olio', 'Oli e lubrificanti', c) +
                                _vendutoNegozio('Accessori', 'venduto_accessori', 'Accessori', c) +
                                _vendutoNegozio('AdBlue', 'venduto_adblue', 'AdBlue', c) +
                                _vendutoNegozio('Lavaggi', 'venduto_lavaggi', 'Lavaggi', c) +
                                _vendutoNegozio('Tergicristalli', 'venduto_tergicristalli', 'Tergicristalli', c) +
                                _vendutoNegozio('Catene', 'venduto_catene', 'Catene', c) +
                                _vendutoNegozio('Profumatori', 'venduto_profumatori', 'Profumatori', c) +
                                _vendutoNegozio('Detailing', 'venduto_detailing', 'Detailing', c) +
                                _vendutoNegozio('Uso interno', 'venduto_uso_interno', 'Uso interno', c) +
                                _vendutoNegozio('Altro / Varie', 'venduto_altro', '__ALTRO__', c) +
                            '</div>' +
                            '<div class="text-right mt-2"><a href="#/vendita" class="text-xs" style="color:var(--color-primary);">Vai alle Vendite \u2192</a></div>' +
                            '<div class="cassa-subtotal text-right mt-2">Totale Negozio: <span id="tot-altro">\u20AC 0,00</span></div>'
                        ) +

                        // TOTALE VENDUTO
                        '<div class="cassa-totale">' +
                            '<div class="cassa-totale-label">\u{1F4B0} TOTALE VENDUTO</div>' +
                            '<div class="cassa-totale-value" id="tot-venduto">\u20AC 0,00</div>' +
                        '</div>' +

                    '</div>' +

                    // ──── COLONNA DESTRA: INCASSATO ────
                    '<div>' +

                        // Contanti con banconote per taglio
                        _section('\u{1F4B5} Contanti',
                            _hint('\u2139\uFE0F <strong>Banconote:</strong> inserisci il <strong>numero di pezzi</strong> per ogni taglio. &nbsp;<strong>Monete:</strong> inserisci il <strong>totale in \u20AC</strong>.') +
                            '<div class="banconote-grid">' +
                                '<div class="banconote-header">Taglio</div>' +
                                '<div class="banconote-header">Qt\u00E0</div>' +
                                '<div class="banconote-header">Totale</div>' +
                                _banconotaRow('500', c) +
                                _banconotaRow('200', c) +
                                _banconotaRow('100', c) +
                                _banconotaRow('50', c) +
                                _banconotaRow('20', c) +
                                _banconotaRow('10', c) +
                                _banconotaRow('5', c) +
                            '</div>' +
                            '<div class="cassa-subtotal text-right mt-2">Totale Banconote: <span id="tot-banconote">\u20AC 0,00</span></div>' +
                            '<div class="cassa-grid mt-3">' +
                                _cassaInput('Monete', 'contanti_monete', c.contanti_monete, 'number') +
                            '</div>' +
                            '<div class="mt-3" style="display:flex; flex-direction:column; gap:4px; font-size:var(--font-size-sm);">' +
                                '<div class="cassa-subtotal text-right">Contanti lordi: <span id="tot-contanti-lordi">\u20AC 0,00</span></div>' +
                                '<div class="cassa-subtotal text-right" style="color:var(--color-danger);">(+) Spese: <span id="sub-spese">' + ENI.UI.formatValuta(totSpese) + '</span></div>' +
                                '<div class="cassa-subtotal text-right" style="font-weight:700; color:var(--color-secondary);">= Contanti netti: <span id="tot-contanti">\u20AC 0,00</span></div>' +
                                '<div class="cassa-subtotal text-right mt-2" style="color:var(--color-gray-500); font-style:italic;">Verifica fondo: Lordi &minus; Fondo = <span id="verifica-fondo">\u20AC 0,00</span></div>' +
                                (_posTotals && _posTotals.perMetodo && _posTotals.perMetodo.contanti > 0
                                    ? '<div class="cassa-subtotal text-right" style="color:var(--color-gray-500); font-style:italic;">Promemoria \u2014 vendite in contanti oggi: ' + ENI.UI.formatValuta(_posTotals.perMetodo.contanti) + '</div>'
                                    : '') +
                            '</div>'
                        ) +

                        // POS con tabs
                        _section('\u{1F4B3} POS',
                            _renderPosTabs(c, isChiusa) +
                            '<div class="cassa-subtotal text-right mt-3" style="font-weight:700;">Totale POS complessivo: <span id="tot-pos-all">\u20AC 0,00</span></div>'
                        ) +

                        // Buoni Incassati (nostri cartacei + wallet digitale)
                        _section('\u{1F3AB} Buoni Incassati (nostri)',
                            '<div class="text-sm text-muted mb-2">Buoni emessi da noi utilizzati come pagamento</div>' +
                            '<div class="cassa-grid">' +
                                _cassaInputBuoni('Buoni Cartacei (nostri)', 'incasso_buoni_cartacei', c.incasso_buoni_cartacei, 'buono') +
                                _cassaInputBuoni('Wallet Digitale (nostro)', 'incasso_wallet_digitale', c.incasso_wallet_digitale, 'wallet') +
                            '</div>' +
                            '<div class="cassa-subtotal text-right mt-2">Totale Buoni Incassati: <span id="tot-buoni-incassati">\u20AC 0,00</span></div>'
                        ) +

                        // TOTALE INCASSATO
                        '<div class="cassa-totale">' +
                            '<div class="cassa-totale-label">\u{1F4B5} TOTALE INCASSATO</div>' +
                            '<div class="cassa-totale-value" id="tot-incassato">\u20AC 0,00</div>' +
                        '</div>' +

                    '</div>' +

                '</div>' +
                // ════════ FINE 2 COLONNE ════════

                // Spese in contanti (caricate da modulo Spese)
                _renderSpeseSection(totSpese) +

                // Crediti Generati
                _section('\u23F3 Crediti Generati Oggi',
                    '<div class="cassa-grid">' +
                        _cassaInputHint('Buoni ENI Carburante', 'crediti_buoni_eni', c.crediti_buoni_eni, 'Inserisci qui i voucher carburante.') +
                        _cassaInputHint('Bollette/Green Money', 'crediti_bollette', c.crediti_bollette, 'Clienti che non pagano subito (es. Lenny).') +
                        _incassoCreditiRO(c) +
                    '</div>' +
                    '<div class="cassa-subtotal text-right mt-2">Totale Crediti (senza 4TSCARD): <span id="tot-crediti-base">\u20AC 0,00</span></div>'
                ) +

                // 4TSCARD — Addebiti Fidelity
                _section('\u{1F4B3} 4TSCARD \u2014 Addebiti Fidelity',
                    '<div class="text-sm text-muted mb-2">Addebiti clienti con tessere fidelity (vanno nei crediti)</div>' +
                    _renderPosDinamico('crediti-4tscard', c.crediti_4tscard, isChiusa) +
                    '<div class="cassa-subtotal text-right mt-2">Totale 4TSCARD: <span id="tot-4tscard">\u20AC 0,00</span></div>'
                ) +

                // Totale crediti complessivo
                '<div class="cassa-subtotal text-right mb-4" style="font-weight:700; color:var(--color-secondary); font-size:var(--font-size-base);">' +
                    'TOTALE CREDITI: <span id="tot-crediti">\u20AC 0,00</span>' +
                '</div>' +

                // DIFFERENZA (sticky)
                // Nelle giornate regolari NON si mostra il cifrone: la differenza
                // non e' un ammanco (vedi js/lib/cassa-quadratura.js) e gridare
                // "mancano soldi" ogni giorno rende invisibile il giorno che conta.
                '<div class="cassa-differenza ok cassa-totale-sticky" id="cassa-diff-box">' +
                    '<div style="font-size:1.25rem; font-weight:700;" id="diff-stato">\u2705 CASSA REGOLARE</div>' +
                    '<div style="font-size:2rem; font-weight:700; margin-top:2px;" id="tot-differenza" hidden>\u20AC 0,00</div>' +
                    '<div class="text-sm" style="margin-top:4px;" id="diff-formula"></div>' +
                    // Centrata come il resto del riquadro. L'elenco puntato del
                    // caso "anomala" si allinea a sinistra per conto suo: un
                    // elenco centrato e' illeggibile.
                    '<div class="text-sm" style="margin-top:8px; text-align:center;" id="diff-azioni" hidden></div>' +
                '</div>' +

                // Note
                _section('\u{1F4DD} Note Giornata',
                    '<textarea class="form-textarea" id="cassa-note" rows="3">' +
                        ENI.UI.escapeHtml(c.note || '') +
                    '</textarea>'
                ) +

                // Salva
                (!isChiusa
                    ? '<button type="button" class="btn btn-primary btn-block btn-lg mt-4" id="btn-salva-cassa">' +
                        '\u{1F4BE} Salva Chiusura Cassa' +
                      '</button>'
                    : '') +

            '</form>';

        // Listener cambio data
        var dataInput = document.getElementById('cassa-data');
        if (dataInput) {
            dataInput.addEventListener('change', function() {
                _dataSelezionata = this.value;
                _loadAndRenderCassa();
            });
        }

        // Disabilita campi se chiusa (tranne data)
        if (isChiusa) {
            contentEl.querySelectorAll(
                '.cassa-field, .pos-importo, .banconota-qty, #cassa-note, .btn-sync-venduto'
            ).forEach(function(el) {
                el.setAttribute('disabled', 'disabled');
            });
        }

        // Setup calcoli automatici
        _setupCalcoli(contentEl, totSpese);

        // Setup POS dinamici (solo se aperta)
        if (!isChiusa) {
            _setupPosDinamico(contentEl);
        }

        // Setup POS tabs
        _setupPosTabs(contentEl);

        // Ripristina il tab POS attivo dopo un eventuale re-render
        if (posTabAttivo) {
            var tabBtn = contentEl.querySelector('.pos-tab-btn[data-pos-tab="' + posTabAttivo + '"]');
            if (tabBtn) tabBtn.click();
        }

        // Setup salvataggio
        if (!isChiusa) {
            var btnSalva = contentEl.querySelector('#btn-salva-cassa');
            if (btnSalva) btnSalva.addEventListener('click', _salvaCassa);
        }

        // Sblocca cassa chiusa per modifica (re-render con isChiusa=false)
        var btnSblocca = contentEl.querySelector('#btn-sblocca-cassa');
        if (btnSblocca) {
            btnSblocca.addEventListener('click', async function() {
                _modalitaModifica = true;
                // Ricarica le vendite del giorno: così il Venduto Negozio si riallinea
                // al modulo Vendite anche su una cassa già chiusa (permette di correggerla).
                try { _posTotals = await ENI.API.getVenditeTotaliPerData(_dataSelezionata); }
                catch (e) { _posTotals = null; }
                _renderForm();
            });
        }

        // Sposta cassa a data diversa
        var btnSposta = contentEl.querySelector('#btn-sposta-data');
        if (btnSposta) {
            btnSposta.addEventListener('click', async function() {
                var nuovaData = prompt('Inserisci la nuova data (formato YYYY-MM-DD):', _dataSelezionata);
                if (!nuovaData || nuovaData === _dataSelezionata) return;

                if (!/^\d{4}-\d{2}-\d{2}$/.test(nuovaData)) {
                    ENI.UI.error('Formato data non valido. Usa YYYY-MM-DD (es. 2026-03-04)');
                    return;
                }

                try {
                    var esistente = await ENI.API.getCassaPerData(nuovaData);
                    if (esistente) {
                        ENI.UI.error('Esiste gi\u00E0 una chiusura cassa per il ' + ENI.UI.formatDataCompleta(nuovaData) + '. Elimina o modifica quella prima.');
                        return;
                    }
                } catch(e) { /* ok, non esiste */ }

                var ok = await ENI.UI.confirm({
                    title: '\u{1F4C5} Sposta Chiusura Cassa',
                    message: 'Vuoi spostare la cassa dal ' + ENI.UI.formatDataCompleta(_dataSelezionata) +
                        ' al ' + ENI.UI.formatDataCompleta(nuovaData) + '?',
                    confirmText: 'Sposta',
                    cancelText: 'Annulla'
                });
                if (!ok) return;

                try {
                    ENI.UI.showLoading();
                    var vecchiaData = _cassa.data;

                    // Spostamento ATOMICO: un solo UPDATE della data (niente elimina+ricrea)
                    await ENI.API.spostaCassa(_cassa.id, nuovaData);
                    await ENI.API.scriviLog('Spostamento_Cassa', 'Cassa',
                        'Spostata da ' + vecchiaData + ' a ' + nuovaData);

                    ENI.UI.hideLoading();
                    ENI.UI.success('Cassa spostata al ' + ENI.UI.formatDataCompleta(nuovaData));

                    _dataSelezionata = nuovaData;
                    await _loadAndRenderCassa();
                } catch(e) {
                    ENI.UI.hideLoading();
                    ENI.UI.error('Errore spostamento: ' + e.message);
                }
            });
        }
    }

    // ============================================================
    // HTML HELPERS
    // ============================================================

    function _section(title, content) {
        return '<div class="cassa-section">' +
            '<div class="cassa-section-title">' + title + '</div>' +
            content +
        '</div>';
    }

    // Box promemoria (nota informativa)
    function _hint(html) {
        return '<div class="cassa-hint" style="background:#EFF6FF; border-left:3px solid #3B82F6; ' +
            'border-radius:6px; padding:8px 10px; font-size:0.8rem; line-height:1.4; ' +
            'color:#1E3A5F; margin:6px 0;">' + html + '</div>';
    }

    function _cassaInput(label, name, value, type) {
        type = type || 'number';
        value = (value !== null && value !== undefined && value !== 0) ? value : '';
        return '<div class="cassa-row">' +
            '<span class="cassa-row-label">' + label + '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="' + type + '" step="0.01" min="0" class="form-input cassa-field" ' +
                    'data-field="' + name + '" value="' + value + '">' +
            '</div>' +
        '</div>';
    }

    // Cerchietto "i" di info con testo esplicativo sotto il campo (leggibile anche da tablet).
    function _cassaInputHint(label, name, value, hint) {
        value = (value !== null && value !== undefined && value !== 0) ? value : '';
        var iBadge = '<span title="' + hint.replace(/"/g, '&quot;') + '" style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:var(--color-primary);color:#fff;font-size:11px;font-weight:700;line-height:1;font-family:Georgia,\'Times New Roman\',serif;margin-left:6px;flex:0 0 auto;vertical-align:middle;cursor:help;">i</span>';
        return '<div class="cassa-row">' +
            '<span class="cassa-row-label">' + label + iBadge + '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="number" step="0.01" min="0" class="form-input cassa-field" ' +
                    'data-field="' + name + '" value="' + value + '">' +
            '</div>' +
            '<div class="text-xs text-muted" style="margin-top:2px;">' + hint + '</div>' +
        '</div>';
    }

    // Mappa campo cassa -> categoria del modulo Vendite (venduto negozio, sola lettura)
    var _VENDUTO_CAT = {
        'venduto_bar': 'Bar',
        'venduto_olio': 'Oli e lubrificanti',
        'venduto_accessori': 'Accessori',
        'venduto_adblue': 'AdBlue',
        'venduto_lavaggi': 'Lavaggi',
        'venduto_tergicristalli': 'Tergicristalli',
        'venduto_catene': 'Catene',
        'venduto_profumatori': 'Profumatori',
        'venduto_detailing': 'Detailing',
        'venduto_uso_interno': 'Uso interno'
    };

    // "Altro / Varie" = totale vendite del giorno − categorie mappate.
    // Cattura la categoria "Altro" e ogni categoria senza campo dedicato: nulla va perso.
    function _altroVarieValue() {
        if (!_posTotals || !_posTotals.perCategoria) return 0;
        var mapped = 0;
        for (var campo in _VENDUTO_CAT) {
            if (_VENDUTO_CAT.hasOwnProperty(campo)) {
                mapped += Number(_posTotals.perCategoria[_VENDUTO_CAT[campo]] || 0);
            }
        }
        var altro = Number(_posTotals.totaleVendite || 0) - mapped;
        return altro > 0 ? Math.round(altro * 100) / 100 : 0;
    }

    // Valore che il modulo Vendite calcola per una categoria del venduto negozio.
    // null se per quel giorno non ci sono vendite da cui ricavarlo.
    function _vendutoDaVendite(catKey) {
        // I lavaggi arrivano dal loro modulo, non dalle vendite: un lavaggio
        // completato conta anche se non ha generato una vendita (cliente ad
        // addebito mensile, inserimento walk-in gia' completato, ecc.).
        if (catKey === 'Lavaggi') return _totLavaggi;

        if (!_posTotals || !_posTotals.numVendite) return null;
        return (catKey === '__ALTRO__')
            ? _altroVarieValue()
            : Number((_posTotals.perCategoria && _posTotals.perCategoria[catKey]) || 0);
    }

    // Campo venduto negozio MODIFICABILE.
    // Regola: vince sempre il valore salvato in cassa. Quello del modulo Vendite
    // serve solo a precompilare un campo mai salvato, e resta visibile accanto
    // con un pulsante per riprenderlo. La cassa si compila il giorno dopo, quindi
    // se l'utente scrive un numero e' deliberato e non va sovrascritto.
    function _vendutoNegozio(label, name, catKey, c) {
        var salvato = (c && c[name] !== null && c[name] !== undefined && _cassa && _cassa.id)
            ? Number(c[name]) : null;
        var daVendite = _vendutoDaVendite(catKey);

        var v = (salvato !== null) ? salvato : (daVendite !== null ? daVendite : 0);
        var vStr = v ? v.toFixed(2) : '0';

        // Suggerimento solo quando il modulo di origine dice qualcosa di diverso
        var fonte = (catKey === 'Lavaggi') ? 'Lavaggi' : 'Vendite';
        var hint = '';
        if (daVendite !== null && Math.abs(daVendite - v) > 0.005) {
            hint = '<span class="text-xs" style="display:block;color:var(--color-gray-500);font-weight:400;">' +
                       fonte + ': ' + ENI.UI.formatValuta(daVendite) +
                       ' <button type="button" class="btn-sync-venduto" data-sync-venduto="' + name + '"' +
                       ' data-sync-valore="' + daVendite.toFixed(2) + '"' +
                       ' title="Riprendi il valore dal modulo ' + fonte + '"' +
                       ' style="background:none;border:none;color:var(--color-primary);cursor:pointer;padding:0 2px;font-size:12px;">↻ usa</button>' +
                   '</span>';
        }

        return '<div class="cassa-row">' +
            '<span class="cassa-row-label">' + label + hint + '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="number" step="0.01" class="form-input cassa-field" ' +
                    'data-field="' + name + '" value="' + vStr + '">' +
            '</div>' +
        '</div>';
    }

    // NB lavaggi dei clienti ad addebito differito: contano nel VENDUTO
    // (categoria Lavaggi) e basta. NON vanno aggiunti ai crediti: quei clienti
    // sono gia' riportati a mano fra i crediti nella sezione 4TSCARD, quindi
    // sommarli di nuovo li conterebbe due volte.

    // Incasso Crediti (rientri): dal modulo Vendite (categoria "Incasso Credito"),
    // ma modificabile come gli altri campi del venduto.
    // Viene SOTTRATTO dai crediti: è un credito pregresso che rientra, non una vendita.
    function _incassoCreditiRO(c) {
        var salvato = (c && c.incasso_crediti !== null && c.incasso_crediti !== undefined && _cassa && _cassa.id)
            ? Number(c.incasso_crediti) : null;
        var daVendite = (_posTotals && _posTotals.numVendite)
            ? Number(_posTotals.incassoCrediti || 0) : null;

        var v = (salvato !== null) ? salvato : (daVendite !== null ? daVendite : 0);
        var vStr = v ? v.toFixed(2) : '0';

        var hint = 'Dalle Vendite (categoria "Incasso Credito"): scalato dai crediti';
        if (daVendite !== null && Math.abs(daVendite - v) > 0.005) {
            hint = 'Vendite: ' + ENI.UI.formatValuta(daVendite) +
                   ' <button type="button" class="btn-sync-venduto" data-sync-venduto="incasso_crediti"' +
                   ' data-sync-valore="' + daVendite.toFixed(2) + '"' +
                   ' title="Riprendi il valore dal modulo Vendite"' +
                   ' style="background:none;border:none;color:var(--color-primary);cursor:pointer;padding:0 2px;font-size:12px;">↻ usa</button>';
        }

        return '<div class="cassa-row" style="grid-column: 1 / -1;">' +
            '<span class="cassa-row-label">Incasso Crediti (rientri) −' +
                '<span class="text-xs" style="display:block; color:var(--color-gray-500); font-weight:400;">' + hint + '</span>' +
            '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="number" step="0.01" class="form-input cassa-field" ' +
                    'data-field="incasso_crediti" value="' + vStr + '">' +
            '</div>' +
        '</div>';
    }

    // Input con auto-populate da totali POS vendita
    function _cassaInputPOS(label, name, value, posCategoria) {
        var posVal = (_posTotals && _posTotals.perCategoria && _posTotals.perCategoria[posCategoria])
            ? _posTotals.perCategoria[posCategoria] : 0;
        var displayVal = (value !== null && value !== undefined && value !== 0) ? value : (posVal > 0 ? posVal : '');
        var hint = posVal > 0 ? '<span class="text-xs" style="color: var(--color-success); margin-left: 4px;">(POS: ' + ENI.UI.formatValuta(posVal) + ')</span>' : '';

        return '<div class="cassa-row">' +
            '<span class="cassa-row-label">' + label + hint + '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="number" step="0.01" min="0" class="form-input cassa-field" ' +
                    'data-field="' + name + '" value="' + displayVal + '">' +
            '</div>' +
        '</div>';
    }

    // Input con auto-populate da totali buoni/wallet vendita
    function _cassaInputBuoni(label, name, value, metodoKey) {
        var posVal = (_posTotals && _posTotals.perMetodo && _posTotals.perMetodo[metodoKey])
            ? _posTotals.perMetodo[metodoKey] : 0;
        var displayVal = (value !== null && value !== undefined && value !== 0) ? value : (posVal > 0 ? posVal : '');
        var hint = posVal > 0 ? '<span class="text-xs" style="color: var(--color-success); margin-left: 4px;">(Vendite: ' + ENI.UI.formatValuta(posVal) + ')</span>' : '';

        return '<div class="cassa-row">' +
            '<span class="cassa-row-label">' + label + hint + '</span>' +
            '<div class="cassa-row-input">' +
                '<input type="number" step="0.01" min="0" class="form-input cassa-field" ' +
                    'data-field="' + name + '" value="' + displayVal + '">' +
            '</div>' +
        '</div>';
    }

    // --- Banconota per taglio ---

    function _banconotaRow(taglio, c) {
        var qty = c['banconote_' + taglio] || 0;
        var displayQty = qty > 0 ? qty : '';
        return '<div class="banconota-taglio">\u20AC ' + taglio + '</div>' +
            '<input type="number" min="0" step="1" class="form-input banconota-qty" ' +
                'data-field="banconote_' + taglio + '" data-taglio="' + taglio + '" value="' + displayQty + '">' +
            '<div class="banconota-totale" id="banconota-tot-' + taglio + '">' +
                (qty > 0 ? ENI.UI.formatValuta(qty * parseInt(taglio)) : '\u20AC 0,00') +
            '</div>';
    }

    // --- Tabella carburante ---

    function _renderCarburanteTable(c) {
        var fuels = [
            { label: 'Super senza Piombo', prefix: 'super_sp' },
            { label: 'Diesel',             prefix: 'diesel' },
            { label: 'Diesel Plus',        prefix: 'diesel_plus' }
        ];

        var html =
            '<div class="fuel-header">' +
                '<span>Tipo Carburante</span>' +
                '<span>Litri</span>' +
                '<span>Euro</span>' +
            '</div>';

        fuels.forEach(function(f) {
            var litri = (c[f.prefix + '_litri'] !== undefined && c[f.prefix + '_litri'] !== null && c[f.prefix + '_litri'] !== 0)
                ? c[f.prefix + '_litri'] : '';
            var euro = (c[f.prefix + '_euro'] !== undefined && c[f.prefix + '_euro'] !== null && c[f.prefix + '_euro'] !== 0)
                ? c[f.prefix + '_euro'] : '';

            var litriPrec = (c[f.prefix + '_litri_prezzo_prec'] !== undefined &&
                             c[f.prefix + '_litri_prezzo_prec'] !== null &&
                             Number(c[f.prefix + '_litri_prezzo_prec']) !== 0)
                ? c[f.prefix + '_litri_prezzo_prec'] : '';

            html += '<div class="fuel-row">' +
                '<span class="fuel-label">' + f.label + '</span>' +
                '<input type="number" step="0.01" min="0" ' +
                    'class="form-input cassa-field fuel-litri" ' +
                    'data-field="' + f.prefix + '_litri" ' +
                    'value="' + litri + '" placeholder="L">' +
                '<input type="number" step="0.01" min="0" ' +
                    'class="form-input cassa-field fuel-euro" ' +
                    'data-field="' + f.prefix + '_euro" ' +
                    'value="' + euro + '" placeholder="\u20AC">' +
            '</div>' +

            // Riga del cambio prezzo: resta nascosta e viene mostrata da
            // _ricalcola quando il prezzo di oggi non coincide con quello della
            // giornata chiusa precedente. E' generata sempre (non ri-renderizzata)
            // perche' ricostruire la tabella a ogni tasto farebbe perdere il fuoco.
            '<div class="fuel-prezzo-row" id="prezzo-avviso-' + f.prefix + '" hidden ' +
                 'style="margin:-2px 0 10px; padding:8px 10px; border-left:3px solid #D97706; ' +
                 'background:#FEF3C7; border-radius:4px; font-size:0.8125rem;">' +
                '<div style="margin-bottom:6px;">\u26A0\uFE0F Prezzo cambiato: ' +
                    '<strong id="prezzo-testo-' + f.prefix + '"></strong>' +
                '</div>' +
                '<label style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">' +
                    '<span id="prezzo-label-' + f.prefix + '">di cui litri gi\u00E0 venduti al prezzo vecchio</span>' +
                    '<input type="number" step="0.01" min="0" ' +
                        'class="form-input cassa-field" style="max-width:120px;" ' +
                        'data-field="' + f.prefix + '_litri_prezzo_prec" ' +
                        'value="' + litriPrec + '" placeholder="L">' +
                '</label>' +
                '<div class="text-xs text-muted" style="margin-top:4px;">' +
                    'Facoltativo. Se lo lasci vuoto la cassa si comporta come prima.' +
                '</div>' +
            '</div>';
        });

        return html;
    }

    // --- POS Tabs ---

    function _renderPosTabs(c, isChiusa) {
        var posGroups = [
            { id: 'pos-bsi-carburante', label: 'BSI Carb.',  data: c.pos_bsi_carburante, totId: 'tot-bsi-carburante' },
            { id: 'pos-bsi-lavaggi',    label: 'BSI Lav.',   data: c.pos_bsi_lavaggi,    totId: 'tot-bsi-lavaggi' },
            { id: 'pos-bsi-accessori',  label: 'BSI Acc.',   data: c.pos_bsi_accessori,  totId: 'tot-bsi-accessori' },
            { id: 'pos-carisp',         label: 'Carisp',     data: c.pos_carisp,         totId: 'tot-carisp' },
            { id: 'carta-azzurra',      label: 'C. Azzurra', data: c.carta_azzurra,       totId: 'tot-carta-azzurra' }
        ];

        var tabsHtml = '<div class="pos-tabs-bar">';
        posGroups.forEach(function(g, idx) {
            tabsHtml += '<button type="button" class="pos-tab-btn' + (idx === 0 ? ' active' : '') + '" data-pos-tab="' + g.id + '">' +
                g.label + '</button>';
        });
        tabsHtml += '</div>';

        var contentHtml = '';
        posGroups.forEach(function(g, idx) {
            contentHtml += '<div class="pos-tab-content' + (idx === 0 ? ' active' : '') + '" data-pos-panel="' + g.id + '">' +
                _renderPosDinamico(g.id, g.data, isChiusa) +
                '<div class="cassa-subtotal text-right mt-2">Totale: <span id="' + g.totId + '">\u20AC 0,00</span></div>' +
            '</div>';
        });

        return tabsHtml + contentHtml;
    }

    function _setupPosTabs(container) {
        container.querySelectorAll('.pos-tab-btn').forEach(function(btn) {
            btn.addEventListener('click', function() {
                var tabId = this.dataset.posTab;
                // Toggle active tab button
                container.querySelectorAll('.pos-tab-btn').forEach(function(b) {
                    b.classList.remove('active');
                });
                this.classList.add('active');
                // Toggle active panel
                container.querySelectorAll('.pos-tab-content').forEach(function(p) {
                    p.classList.remove('active');
                });
                var panel = container.querySelector('[data-pos-panel="' + tabId + '"]');
                if (panel) panel.classList.add('active');
            });
        });
    }

    // --- POS dinamico ---

    function _renderPosDinamico(groupId, items, isChiusa) {
        var html = '<div class="pos-group" id="' + groupId + '">';

        if (!items || !Array.isArray(items) || items.length === 0) {
            if (!isChiusa) {
                html += _posRowHtml('', isChiusa);
            }
        } else {
            items.forEach(function(item) {
                html += _posRowHtml(item.importo || '', isChiusa);
            });
        }

        html += '</div>';

        if (!isChiusa) {
            html += '<button type="button" class="pos-add-btn" data-group="' + groupId + '">' +
                '+ Aggiungi righe</button>';
        }

        return html;
    }

    function _posRowHtml(importo, isChiusa) {
        return '<div class="pos-row pos-row-simple">' +
            '<input type="number" step="0.01" min="0" class="form-input pos-importo" ' +
                'placeholder="Importo \u20AC" value="' + (importo || '') + '"' + (isChiusa ? ' disabled' : '') + '>' +
            (!isChiusa
                ? '<button type="button" class="pos-remove-btn" title="Rimuovi">\u00D7</button>'
                : '') +
        '</div>';
    }

    // --- Sezione spese (read-only nel form cassa) ---

    function _renderSpeseSection(totSpese) {
        var liHtml = '';

        if (_spese.length === 0) {
            liHtml = '<div class="text-sm text-muted" style="padding:4px 0;">Nessuna spesa registrata oggi.</div>';
        } else {
            _spese.forEach(function(sp) {
                liHtml += '<div class="spesa-row">' +
                    '<span class="badge badge-gray spesa-cat">' + ENI.UI.escapeHtml(sp.categoria || 'Varie') + '</span>' +
                    '<span class="spesa-desc">' + ENI.UI.escapeHtml(sp.descrizione) + '</span>' +
                    '<span class="spesa-importo">' + ENI.UI.formatValuta(sp.importo) + '</span>' +
                '</div>';
            });
        }

        return '<div class="cassa-spese-section">' +
            '<div class="cassa-section-title">\u{1F4B8} Spese in Contanti (del giorno)</div>' +
            liHtml +
            '<div class="cassa-spese-footer">' +
                '<span>Totale Spese:</span>' +
                '<span class="spesa-tot-value">' + ENI.UI.formatValuta(totSpese) + '</span>' +
            '</div>' +
            '<a href="#/spese" class="btn btn-sm mt-3" ' +
                'style="background:none; border:1px solid var(--color-primary); color:var(--color-primary);">' +
                'Gestisci Spese \u2192</a>' +
        '</div>';
    }

    // ============================================================
    // CALCOLI AUTOMATICI
    // ============================================================

    function _setupCalcoli(container, totSpese) {
        _ricalcola(totSpese);

        // "↻ usa": riprende nel campo il valore calcolato dal modulo Vendite
        container.addEventListener('click', function(e) {
            var btn = e.target.closest('.btn-sync-venduto');
            if (!btn || btn.disabled) return;
            e.preventDefault();
            var campo = container.querySelector('[data-field="' + btn.dataset.syncVenduto + '"]');
            if (!campo) return;
            campo.value = btn.dataset.syncValore;
            _ricalcola(totSpese);
            _scheduleBozza();
            var riga = btn.closest('.cassa-row-label');
            if (riga) {
                var hint = riga.querySelector('.text-xs');
                if (hint) hint.remove();
            }
        });

        container.addEventListener('input', function(e) {
            if (e.target.classList.contains('cassa-field') ||
                e.target.classList.contains('pos-importo') ||
                e.target.classList.contains('banconota-qty')) {
                _ricalcola(totSpese);
            }
            // Qualsiasi modifica programma un autosalvataggio bozza (anche la nota)
            _scheduleBozza();
        });
    }

    function _ricalcola(totSpese) {
        totSpese = totSpese || 0;
        var val = _getFieldValue;

        // Carburante (senza Self Notturno). Se il prezzo e' cambiato in giornata
        // e l'operatore ha indicato i litri venduti al prezzo vecchio, il totale
        // viene corretto: lo scontrino valorizza tutto a un prezzo solo.
        var campiCarb = _campiCarburante();
        var esitoPrezzo = _aggiornaAvvisiPrezzo(campiCarb);
        var totCarburante = ENI.CassaQuadratura.vendutoCarburante(campiCarb, _prezziPrec);

        // Litri venduti: stessi tre prodotti degli euro. Serve a colpo d'occhio
        // per accorgersi di una lettura battuta male, che sugli euro non si
        // nota perche' sono sempre litri x prezzo di listino.
        var totCarburanteLitri =
            val('super_sp_litri') + val('diesel_litri') + val('diesel_plus_litri');

        // Venduto negozio (dal modulo Vendite, incl. Altro/Varie)
        var totAltro =
            val('venduto_bar') + val('venduto_olio') + val('venduto_accessori') +
            val('venduto_adblue') + val('venduto_lavaggi') +
            val('venduto_tergicristalli') + val('venduto_catene') + val('venduto_profumatori') +
            val('venduto_detailing') + val('venduto_uso_interno') + val('venduto_altro');

        var totVenduto = totCarburante + totAltro;

        // Banconote per taglio
        var tagli = [5, 10, 20, 50, 100, 200, 500];
        var totBanconote = 0;
        tagli.forEach(function(t) {
            var qty = val('banconote_' + t);
            var totTaglio = qty * t;
            totBanconote += totTaglio;
            _setText('banconota-tot-' + t, ENI.UI.formatValuta(totTaglio));
        });

        // Contanti netti = lordi + spese (fondo cassa solo informativo, NON sottratto)
        var fondoCassa = val('fondo_cassa');
        var contantiBruti = totBanconote + val('contanti_monete');
        var contantiNetti = contantiBruti + totSpese;
        var verificaFondo = contantiBruti - fondoCassa;

        // POS tabs
        var totBsiCarb   = _getPosGroupTotal('pos-bsi-carburante');
        var totBsiLav    = _getPosGroupTotal('pos-bsi-lavaggi');
        var totBsiAcc    = _getPosGroupTotal('pos-bsi-accessori');
        var totCarisp    = _getPosGroupTotal('pos-carisp');
        var totCazz      = _getPosGroupTotal('carta-azzurra');

        var totPosAll = totBsiCarb + totBsiLav + totBsiAcc + totCarisp + totCazz;

        // Altro incassato (assegni + bonifici)
        var totAltroInc = val('assegni') + val('bonifici');

        // Buoni incassati (cartacei + wallet)
        var totBuoniInc = val('incasso_buoni_cartacei') + val('incasso_wallet_digitale');

        // Totale incassato
        var totIncassato = contantiNetti + totPosAll + totAltroInc + totBuoniInc;

        // Crediti (base − rientri + 4TSCARD). I rientri (Incasso Credito dalle Vendite) si sottraggono.
        var totCreditiBase =
            val('crediti_buoni_eni') + val('crediti_bollette') - val('incasso_crediti');
        var tot4tscard = _getPosGroupTotal('crediti-4tscard');
        var totCrediti = totCreditiBase + tot4tscard;

        var differenza = totVenduto - totIncassato - totCrediti;

        // Aggiorna UI
        _setText('tot-carburante',    ENI.UI.formatValuta(totCarburante));
        _setText('tot-carburante-litri', ENI.UI.formatNumero(totCarburanteLitri, 2) + ' L');
        _setText('tot-altro',         ENI.UI.formatValuta(totAltro));
        _setText('tot-venduto',       ENI.UI.formatValuta(totVenduto));
        _setText('tot-banconote',     ENI.UI.formatValuta(totBanconote));
        _setText('tot-contanti-lordi',ENI.UI.formatValuta(contantiBruti));
        _setText('sub-spese',         ENI.UI.formatValuta(totSpese));
        _setText('verifica-fondo',    ENI.UI.formatValuta(verificaFondo));
        _setText('tot-contanti',      ENI.UI.formatValuta(contantiNetti));
        _setText('tot-bsi-carburante',ENI.UI.formatValuta(totBsiCarb));
        _setText('tot-bsi-lavaggi',   ENI.UI.formatValuta(totBsiLav));
        _setText('tot-bsi-accessori', ENI.UI.formatValuta(totBsiAcc));
        _setText('tot-carisp',        ENI.UI.formatValuta(totCarisp));
        _setText('tot-carta-azzurra', ENI.UI.formatValuta(totCazz));
        _setText('tot-pos-all',       ENI.UI.formatValuta(totPosAll));
        _setText('tot-buoni-incassati',ENI.UI.formatValuta(totBuoniInc));
        _setText('tot-incassato',     ENI.UI.formatValuta(totIncassato));
        _setText('tot-crediti-base',  ENI.UI.formatValuta(totCreditiBase));
        _setText('tot-4tscard',       ENI.UI.formatValuta(tot4tscard));
        _setText('tot-crediti',       ENI.UI.formatValuta(totCrediti));
        _setText('tot-differenza', ENI.UI.formatValuta(differenza));

        _mostraGiudizioDifferenza(differenza, totVenduto, totIncassato, totCrediti, esitoPrezzo);
    }

    // Valori vivi dei campi carburante, compresi i litri al prezzo precedente.
    function _campiCarburante() {
        var val = _getFieldValue;
        var o = {};
        ENI.CassaQuadratura.PRODOTTI.forEach(function(p) {
            o[p.prefix + '_litri'] = val(p.prefix + '_litri');
            o[p.prefix + '_euro']  = val(p.prefix + '_euro');
            o[p.prefix + '_litri_prezzo_prec'] = val(p.prefix + '_litri_prezzo_prec');
        });
        return o;
    }

    /**
     * Mostra o nasconde, prodotto per prodotto, la riga del cambio prezzo.
     * Restituisce se almeno un prezzo e' cambiato e se la correzione e' stata
     * inserita per TUTTI i prodotti cambiati: solo allora la soglia torna stretta.
     */
    function _aggiornaAvvisiPrezzo(campi) {
        var Q = ENI.CassaQuadratura;
        var nCambiati = 0, nCorretti = 0;

        Q.PRODOTTI.forEach(function(p) {
            var box = document.getElementById('prezzo-avviso-' + p.prefix);
            if (!box) return;

            var prec = _prezziPrec[p.prefix];
            var oggi = Q.prezzoImplicito(campi[p.prefix + '_litri'], campi[p.prefix + '_euro']);
            var cambiato = (prec !== undefined && oggi !== null &&
                            Math.abs(oggi - prec) >= Q.TOLLERANZA_PREZZO);

            box.hidden = !cambiato;
            if (!cambiato) return;

            nCambiati++;
            if (campi[p.prefix + '_litri_prezzo_prec'] > 0) nCorretti++;

            _setText('prezzo-testo-' + p.prefix,
                ENI.UI.formatNumero(prec, 4) + ' → ' + ENI.UI.formatNumero(oggi, 4) + ' €/L');
            _setText('prezzo-label-' + p.prefix,
                'di cui litri già venduti a ' + ENI.UI.formatNumero(prec, 4) + ' €/L:');
        });

        return {
            cambio: nCambiati > 0,
            correzioneApplicata: nCambiati > 0 && nCorretti === nCambiati
        };
    }

    /**
     * Giudizio della giornata, al posto del vecchio "Ammanco / Eccedenza".
     * Nelle giornate regolari il cifrone resta nascosto: quella differenza non
     * e' denaro mancante (vedi js/lib/cassa-quadratura.js), e mostrarla come
     * allarme tutti i giorni ha reso invisibili le giornate con un problema
     * vero, tipo una chiusura POS dimenticata.
     */
    function _mostraGiudizioDifferenza(differenza, totVenduto, totIncassato, totCrediti, esitoPrezzo) {
        var Q = ENI.CassaQuadratura;
        esitoPrezzo = esitoPrezzo || { cambio: false, correzioneApplicata: false };

        var soglie = Q.soglie(esitoPrezzo.cambio, esitoPrezzo.correzioneApplicata);
        var stato  = Q.statoDifferenza(differenza, soglie);

        var box      = document.getElementById('cassa-diff-box');
        var numeroEl = document.getElementById('tot-differenza');
        var azioniEl = document.getElementById('diff-azioni');
        var statoEl  = document.getElementById('diff-stato');
        var formEl   = document.getElementById('diff-formula');

        // La differenza detta a parole: "ci sono X € in più" / "mancano X €".
        // Il vecchio "€ -302,00" faceva pensare a un ammanco quando invece
        // i soldi erano di piu'.
        var v      = Q.versoDifferenza(differenza);
        var euro   = ENI.UI.formatValuta(v.importo);
        var limite = ENI.UI.formatValuta(soglie.attenzione);
        var inPiu  = v.verso === 'in_piu';
        var notaPrezzo = (esitoPrezzo.cambio && !esitoPrezzo.correzioneApplicata)
            ? '<br><em>Quel giorno il prezzo del carburante è cambiato, per questo il limite normale sale a ' + limite + '.</em>'
            : '';

        var titolo, classe, azioni = '', numero = '';
        if (stato === 'regolare') {
            titolo = '✅ CASSA REGOLARE';
            classe = 'ok';
        } else if (stato === 'attenzione') {
            titolo = '⚠️ DA CONTROLLARE';
            classe = 'warning';
            numero = inPiu ? 'CI SONO ' + euro + ' IN PIÙ' : 'MANCANO ' + euro;
            azioni = inPiu
                ? 'Tra incassi e crediti hai <strong>' + euro + ' in più</strong> di quello che hai venduto. ' +
                  'Fino a ' + limite + ' è normale: sei di poco sopra, quindi probabilmente è tutto a posto. ' +
                  'Se vuoi controllare, guarda che nessuna chiusura POS e nessun credito sia stato inserito due volte.'
                : '<strong>Mancano ' + euro + '</strong> rispetto a quello che hai venduto (contando anche i crediti). ' +
                  'Fino a ' + limite + ' è normale: sei di poco sopra. ' +
                  'Controlla di aver inserito tutte le chiusure POS e tutti i crediti.';
            azioni += notaPrezzo;
        } else {
            titolo = '⛔ DIFFERENZA ANOMALA';
            classe = 'danger';
            numero = inPiu ? 'CI SONO ' + euro + ' IN PIÙ' : 'MANCANO ' + euro;
            // L'elenco resta allineato a sinistra dentro un blocco centrato:
            // centrare le voci di un elenco puntato le rende illeggibili.
            var voci = inPiu
                ? '<li>una chiusura POS è stata inserita <strong>due volte</strong> o con l\'importo sbagliato?</li>' +
                  '<li>un cliente segnato <strong>a credito</strong> che invece ha pagato subito?</li>' +
                  '<li>i litri corrispondono allo scontrino della sera?</li>'
                : '<li>sono state inserite <strong>tutte</strong> le chiusure POS?</li>' +
                  '<li>ci sono rifornimenti presi <strong>a credito</strong> e non registrati?</li>' +
                  '<li>i litri corrispondono allo scontrino della sera?</li>' +
                  '<li>i contanti sono stati contati bene?</li>';
            azioni = (inPiu
                    ? 'Tra incassi e crediti hai <strong>' + euro + ' in più</strong> di quello che hai venduto. '
                    : '<strong>Mancano ' + euro + '</strong> rispetto a quello che hai venduto (contando anche i crediti). ') +
                'È molto oltre il normale (fino a ' + limite + '). Controlla:' +
                '<ul style="display:inline-block; text-align:left; margin:6px 0 0 0; padding-left:18px;">' +
                    voci +
                '</ul>' + notaPrezzo;
        }

        if (box)     box.className = 'cassa-differenza cassa-totale-sticky ' + classe;
        if (statoEl) statoEl.textContent = titolo;

        // Il numero grande compare solo quando significa qualcosa.
        if (numeroEl) {
            numeroEl.textContent = numero;
            numeroEl.hidden = (stato === 'regolare');
        }
        if (azioniEl) {
            azioniEl.innerHTML = azioni;
            azioniEl.hidden = !azioni;
        }

        // Il conto scritto in colonna, come su un foglio: si legge dall'alto
        // in basso e l'ultima riga dice a parole come e' finita.
        // Solo importi formattati, nessun testo inserito dall'utente.
        if (formEl) {
            var fv = ENI.UI.formatValuta;
            var rigaConto = function(etichetta, valore, forte) {
                return '<tr' + (forte ? ' style="font-weight:700; border-top:1px solid currentColor;"' : '') + '>' +
                    '<td style="text-align:left; padding:1px 12px 1px 0;">' + etichetta + '</td>' +
                    '<td style="text-align:right; padding:1px 0; white-space:nowrap;">' + valore + '</td>' +
                '</tr>';
            };
            var esito = v.verso === 'pari' ? 'tutto torna'
                      : inPiu ? euro + ' in più' : 'mancano ' + euro;
            if (stato === 'regolare' && v.verso !== 'pari') esito += ' (normale fino a ' + limite + ')';
            formEl.innerHTML =
                '<table style="margin:6px auto 0; border-collapse:collapse;">' +
                    rigaConto('Hai venduto', fv(totVenduto)) +
                    rigaConto('Hai incassato (contanti, POS, carte, buoni)', fv(totIncassato)) +
                    (totCrediti ? rigaConto('Crediti (da incassare)', fv(totCrediti)) : '') +
                    (totCrediti ? rigaConto('Incassato + crediti', fv(totIncassato + totCrediti), true) : '') +
                    rigaConto('Differenza', esito, true) +
                '</table>';
        }
    }

    function _getPosGroupTotal(groupId) {
        var group = document.getElementById(groupId);
        if (!group) return 0;
        var total = 0;
        group.querySelectorAll('.pos-importo').forEach(function(input) {
            total += parseFloat(input.value) || 0;
        });
        return total;
    }

    function _getFieldValue(name) {
        var el = document.querySelector('[data-field="' + name + '"]');
        return el ? (parseFloat(el.value) || 0) : 0;
    }

    function _setText(id, text) {
        var el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    // ============================================================
    // POS DINAMICI — Add / Remove
    // ============================================================

    function _setupPosDinamico(container) {
        var _addingRow = false;

        container.addEventListener('click', function(e) {
            // Rimuovi riga
            if (e.target.classList.contains('pos-remove-btn')) {
                e.target.closest('.pos-row').remove();
                _ricalcola(_spese.reduce(function(s, sp) {
                    return s + Number(sp.importo || 0);
                }, 0));
                _scheduleBozza();
                return;
            }
            // Aggiungi 3 righe (con debounce)
            if (e.target.classList.contains('pos-add-btn')) {
                e.preventDefault();
                if (_addingRow) return;
                _addingRow = true;
                var groupId = e.target.dataset.group;
                var group = document.getElementById(groupId);
                if (group) {
                    for (var i = 0; i < 3; i++) {
                        group.insertAdjacentHTML('beforeend', _posRowHtml('', false));
                    }
                    var newRows = group.querySelectorAll('.pos-row');
                    var firstNew = newRows[newRows.length - 3];
                    if (firstNew) {
                        var importoInput = firstNew.querySelector('.pos-importo');
                        if (importoInput) importoInput.focus();
                    }
                }
                _ricalcola(_spese.reduce(function(s, sp) {
                    return s + Number(sp.importo || 0);
                }, 0));
                setTimeout(function() { _addingRow = false; }, 200);
            }
        });

        // Enter su pos-importo aggiunge nuove righe nello stesso gruppo
        container.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && e.target.classList.contains('pos-importo')) {
                e.preventDefault();
                var posRow = e.target.closest('.pos-row');
                var group = posRow ? posRow.closest('.pos-group') : null;
                if (group) {
                    for (var i = 0; i < 3; i++) {
                        group.insertAdjacentHTML('beforeend', _posRowHtml('', false));
                    }
                    var newRows = group.querySelectorAll('.pos-row');
                    var firstNew = newRows[newRows.length - 3];
                    if (firstNew) {
                        var importoInput = firstNew.querySelector('.pos-importo');
                        if (importoInput) importoInput.focus();
                    }
                }
            }
        });
    }

    // ============================================================
    // SALVATAGGIO
    // ============================================================

    // Raccoglie tutti i valori del form in un oggetto dati pronto per il DB.
    function _raccogliDati(stato) {
        var val = _getFieldValue;
        var totSpese = _spese.reduce(function(s, sp) { return s + Number(sp.importo || 0); }, 0);

        // Stesso calcolo di _ricalcola: se il prezzo e' cambiato in giornata e
        // i litri al prezzo vecchio sono stati indicati, il totale e' corretto.
        var campiCarb = _campiCarburante();
        var totCarburante = ENI.CassaQuadratura.vendutoCarburante(campiCarb, _prezziPrec);
        var totAltro =
            val('venduto_bar') + val('venduto_olio') + val('venduto_accessori') +
            val('venduto_adblue') + val('venduto_lavaggi') +
            val('venduto_tergicristalli') + val('venduto_catene') + val('venduto_profumatori') +
            val('venduto_detailing') + val('venduto_uso_interno') + val('venduto_altro');
        var totVenduto = totCarburante + totAltro;

        var tagli = [5, 10, 20, 50, 100, 200, 500];
        var totBanconote = 0;
        tagli.forEach(function(t) { totBanconote += val('banconote_' + t) * t; });

        var contantiBruti = totBanconote + val('contanti_monete');
        var contantiNetti = contantiBruti + totSpese;

        var totBsiCarb   = _getPosGroupTotal('pos-bsi-carburante');
        var totBsiLav    = _getPosGroupTotal('pos-bsi-lavaggi');
        var totBsiAcc    = _getPosGroupTotal('pos-bsi-accessori');
        var totCarisp    = _getPosGroupTotal('pos-carisp');
        var totCazz      = _getPosGroupTotal('carta-azzurra');
        var totAltroInc  = val('assegni') + val('bonifici');
        var totBuoniInc  = val('incasso_buoni_cartacei') + val('incasso_wallet_digitale');
        var totIncassato = contantiNetti + totBsiCarb + totBsiLav + totBsiAcc +
            totCarisp + totCazz + totAltroInc + totBuoniInc;

        var tot4tscard = _getPosGroupTotal('crediti-4tscard');
        var totCrediti =
            val('crediti_buoni_eni') + val('crediti_bollette') - val('incasso_crediti') +
            tot4tscard;

        function collectPosGroup(groupId) {
            var group = document.getElementById(groupId);
            if (!group) return [];
            var rows = [];
            group.querySelectorAll('.pos-row').forEach(function(row) {
                var importo = parseFloat((row.querySelector('.pos-importo') || {}).value) || 0;
                if (importo > 0) { rows.push({ importo: importo }); }
            });
            return rows;
        }

        return {
            data: _dataSelezionata,
            fondo_cassa: val('fondo_cassa'),
            super_sp_litri:    val('super_sp_litri'),    super_sp_euro:    val('super_sp_euro'),
            diesel_litri:      val('diesel_litri'),      diesel_euro:      val('diesel_euro'),
            diesel_plus_litri: val('diesel_plus_litri'), diesel_plus_euro: val('diesel_plus_euro'),
            // Litri gia' venduti al prezzo del giorno prima (facoltativi):
            // null quando non compilati, per non sporcare le giornate normali.
            super_sp_litri_prezzo_prec:    val('super_sp_litri_prezzo_prec')    || null,
            diesel_litri_prezzo_prec:      val('diesel_litri_prezzo_prec')      || null,
            diesel_plus_litri_prezzo_prec: val('diesel_plus_litri_prezzo_prec') || null,
            self_notturno_litri: val('self_notturno_litri'),
            self_notturno_euro: val('self_notturno_euro'),
            self_notturno_contanti: val('self_notturno_contanti'),
            venduto_bar:            val('venduto_bar'),
            venduto_olio:           val('venduto_olio'),
            venduto_accessori:      val('venduto_accessori'),
            venduto_adblue:         val('venduto_adblue'),
            venduto_lavaggi:        val('venduto_lavaggi'),
            venduto_buoni:          0,
            venduto_tergicristalli: val('venduto_tergicristalli'),
            venduto_catene:         val('venduto_catene'),
            venduto_profumatori:    val('venduto_profumatori'),
            venduto_detailing:      val('venduto_detailing'),
            venduto_uso_interno:    val('venduto_uso_interno'),
            venduto_altro:          val('venduto_altro'),
            banconote_5:   val('banconote_5'),
            banconote_10:  val('banconote_10'),
            banconote_20:  val('banconote_20'),
            banconote_50:  val('banconote_50'),
            banconote_100: val('banconote_100'),
            banconote_200: val('banconote_200'),
            banconote_500: val('banconote_500'),
            contanti_banconote: totBanconote,
            contanti_monete:    val('contanti_monete'),
            pos_bsi_carburante:    collectPosGroup('pos-bsi-carburante'),
            pos_bsi_lavaggi:       collectPosGroup('pos-bsi-lavaggi'),
            pos_bsi_accessori:     collectPosGroup('pos-bsi-accessori'),
            pos_carisp:            collectPosGroup('pos-carisp'),
            carta_azzurra:         collectPosGroup('carta-azzurra'),
            assegni:  val('assegni'),
            bonifici: val('bonifici'),
            incasso_buoni_cartacei:  val('incasso_buoni_cartacei'),
            incasso_wallet_digitale: val('incasso_wallet_digitale'),
            crediti_paghero:         val('crediti_paghero'),
            crediti_mobile_payment:  val('crediti_mobile_payment'),
            crediti_buoni_eni:       val('crediti_buoni_eni'),
            crediti_buoni_eni_desc:  (document.querySelector('[data-field="crediti_buoni_eni_desc"]') || {}).value || null,
            crediti_voucher:         val('crediti_voucher'),
            crediti_bollette:        val('crediti_bollette'),
            incasso_crediti:         val('incasso_crediti'),
            crediti_4tscard:         collectPosGroup('crediti-4tscard'),
            totale_venduto:   totVenduto,
            totale_incassato: totIncassato,
            totale_crediti:   totCrediti,
            totale_spese:     totSpese,
            differenza:       totVenduto - totIncassato - totCrediti,
            note:             (document.getElementById('cassa-note') || {}).value || null,
            stato:            stato,
            utente_chiusura:  ENI.State.getUserId(),
            formula_versione: 2
        };
    }

    // --- Autosalvataggio BOZZA ---
    var _bozzaTimer = null;
    var _bozzaInFlight = false;

    function _scheduleBozza() {
        // Non salvare bozze su una cassa già CHIUSA (anche se in modifica): quella si salva a mano.
        if (_cassa && _cassa.stato === 'chiusa') return;
        if (_bozzaTimer) clearTimeout(_bozzaTimer);
        _bozzaTimer = setTimeout(_autoSalvaBozza, 1500);
    }

    async function _autoSalvaBozza() {
        if (_bozzaInFlight) return;
        if (_cassa && _cassa.stato === 'chiusa') return;
        var dati;
        try { dati = _raccogliDati('bozza'); } catch (e) { return; }
        // Salva solo se l'utente ha inserito almeno un valore (escluso il fondo cassa, prefillato).
        var haQualcosa = !!dati.note;
        if (!haQualcosa) {
            var inputs = document.querySelectorAll('#form-cassa .cassa-field, #form-cassa .pos-importo, #form-cassa .banconota-qty');
            for (var i = 0; i < inputs.length; i++) {
                if (inputs[i].getAttribute('data-field') === 'fondo_cassa') continue;
                var v = String(inputs[i].value || '').trim();
                if (v !== '' && parseFloat(v) !== 0) { haQualcosa = true; break; }
            }
        }
        if (!haQualcosa) return;
        if (!ENI.API.salvaBozzaCassa) return;
        _bozzaInFlight = true;
        try {
            var rec = await ENI.API.salvaBozzaCassa(dati);
            if (rec && rec.stato === 'aperta') _cassa = rec; // così sappiamo che esiste una bozza
            _mostraStatoBozza('📝 Bozza salvata ' + ENI.UI.oraCorrente());
        } catch (e) { /* silenzioso: non disturbare chi sta compilando */ }
        finally { _bozzaInFlight = false; }
    }

    function _mostraStatoBozza(txt) {
        var el = document.getElementById('cassa-bozza-status');
        if (el) el.textContent = txt;
    }

    async function _salvaCassa() {
        // Ferma un eventuale autosalvataggio bozza in coda
        if (_bozzaTimer) { clearTimeout(_bozzaTimer); _bozzaTimer = null; }
        var ok = await ENI.UI.confirm({
            title: '\u{1F4BE} Conferma Chiusura Cassa',
            message: 'Vuoi salvare la chiusura cassa del ' + ENI.UI.formatDataCompleta(_dataSelezionata) + '?',
            confirmText: 'Salva',
            cancelText: 'Annulla'
        });

        if (!ok) return;

        var dati = _raccogliDati('chiusa');

        try {
            ENI.UI.showLoading();

            // Audit trail: se stiamo modificando un record gia chiuso, logga le differenze
            if (_cassa && _cassa.stato === 'chiusa') {
                var cambiamenti = [];
                var campiTracciati = ['totale_venduto', 'totale_incassato', 'totale_crediti', 'differenza'];
                campiTracciati.forEach(function(campo) {
                    var vecchio = Number(_cassa[campo] || 0);
                    var nuovo = Number(dati[campo] || 0);
                    if (Math.abs(vecchio - nuovo) > 0.01) {
                        cambiamenti.push(campo + ': ' + ENI.UI.formatValuta(vecchio) + ' \u2192 ' + ENI.UI.formatValuta(nuovo));
                    }
                });
                if (cambiamenti.length > 0) {
                    try {
                        await ENI.API.scriviLog('Modifica Cassa', 'Cassa',
                            'Data: ' + dati.data + ' | ' + cambiamenti.join(', '));
                    } catch(logErr) { /* non bloccare il salvataggio */ }
                }
            }

            await ENI.API.salvaCassa(dati);
            ENI.UI.hideLoading();
            ENI.UI.success('Chiusura cassa salvata con successo');
            await _loadAndRenderCassa();
        } catch(e) {
            ENI.UI.hideLoading();
            ENI.UI.error('Errore salvataggio: ' + e.message);
        }
    }

    // ============================================================
    // STORICO MENSILE
    // ============================================================

    async function _renderStorico() {
        var contentEl = document.getElementById('cassa-tab-content');
        if (!contentEl) return;

        var oggi = new Date(_dataSelezionata || ENI.UI.oggiISO());
        var annoSel = oggi.getFullYear();
        var meseSel = oggi.getMonth() + 1;

        contentEl.innerHTML =
            '<div class="cassa-storico-filters">' +
                '<div class="flex gap-3 items-center" style="flex-wrap:wrap;">' +
                    '<div>' +
                        '<label class="form-label">Mese</label>' +
                        '<select class="form-select" id="storico-mese">' + _mesiOptions(meseSel) + '</select>' +
                    '</div>' +
                    '<div>' +
                        '<label class="form-label">Anno</label>' +
                        '<select class="form-select" id="storico-anno">' + _anniOptions(annoSel) + '</select>' +
                    '</div>' +
                    '<div style="padding-top:1.5rem;">' +
                        '<button class="btn btn-primary btn-sm" id="btn-carica-storico">\u{1F50D} Carica</button>' +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div id="storico-lista"><div class="flex justify-center" style="padding:2rem;"><div class="spinner"></div></div></div>';

        var btnCarica = document.getElementById('btn-carica-storico');
        if (btnCarica) {
            btnCarica.addEventListener('click', function() {
                var m = parseInt(document.getElementById('storico-mese').value);
                var a = parseInt(document.getElementById('storico-anno').value);
                _caricaStorico(a, m);
            });
        }

        await _caricaStorico(annoSel, meseSel);
    }

    async function _caricaStorico(anno, mese) {
        var listaEl = document.getElementById('storico-lista');
        if (!listaEl) return;

        listaEl.innerHTML = '<div class="flex justify-center" style="padding:2rem;"><div class="spinner"></div></div>';

        try {
            var records = await ENI.API.getCassaMese(anno, mese);

            if (!records || records.length === 0) {
                listaEl.innerHTML =
                    '<div class="empty-state">' +
                        '<div class="empty-state-icon">\u{1F4CB}</div>' +
                        '<p class="empty-state-text">Nessuna chiusura per questo mese</p>' +
                    '</div>';
                return;
            }

            // I totali del mese sommano solo le casse CHIUSE (le bozze sono parziali)
            var totVendutoMese = 0, totIncassatoMese = 0, totDiffMese = 0, totSpeseMese = 0, nChiuse = 0;
            records.forEach(function(r) {
                if (r.stato !== 'chiusa') return;
                totVendutoMese   += Number(r.totale_venduto || 0);
                totIncassatoMese += Number(r.totale_incassato || 0);
                totDiffMese      += Number(r.differenza || 0);
                totSpeseMese     += Number(r.totale_spese || 0);
                nChiuse++;
            });

            var html =
                '<div class="table-wrapper"><table class="table">' +
                '<thead><tr>' +
                    '<th>Data</th>' +
                    '<th>Venduto</th>' +
                    '<th>Incassato</th>' +
                    '<th>Spese</th>' +
                    '<th>Differenza</th>' +
                    '<th>Stato</th>' +
                '</tr></thead><tbody>';

            records.forEach(function(r, idx) {
                var isBozza = r.stato !== 'chiusa';
                var diff = Number(r.differenza || 0);
                // Stesso giudizio della chiusura: verde = nella norma, arancio =
                // da guardare, rosso = anomala. I record sono ordinati per data
                // DESC, quindi la giornata precedente sta alla posizione idx+1:
                // serve a capire se il prezzo era cambiato e allargare la soglia.
                var statoDiff = _statoRigaStorico(r, records[idx + 1]);
                var diffStyle = statoDiff === 'regolare'   ? 'color:#166534;'
                              : statoDiff === 'attenzione' ? 'color:#92400E;'
                              :                              'color:#991B1B;';
                var badge = isBozza
                    ? '<span class="badge badge-gray">\u{1F4DD} Bozza</span>'
                    : '<span class="badge ' + (r.stato === 'chiusa' ? 'badge-scaduto' : 'badge-incassato') + '">' + r.stato + '</span>';
                var diffCell = isBozza
                    ? '<span class="text-muted">—</span>'
                    : '<span style="' + diffStyle + ' font-weight:600;">' + _diffAParole(r.differenza) + '</span>';

                html += '<tr class="storico-row" data-data="' + r.data + '" style="cursor:pointer;' + (isBozza ? 'opacity:0.7;' : '') + '" title="Clicca per aprire">' +
                    '<td>' + ENI.UI.formatDataCompleta(r.data) + '</td>' +
                    '<td>' + ENI.UI.formatValuta(r.totale_venduto) + '</td>' +
                    '<td>' + ENI.UI.formatValuta(r.totale_incassato) + '</td>' +
                    '<td style="color:var(--color-danger);">' + ENI.UI.formatValuta(r.totale_spese) + '</td>' +
                    '<td>' + diffCell + '</td>' +
                    '<td>' + badge + '</td>' +
                '</tr>';
            });

            html +=
                '</tbody><tfoot><tr>' +
                    '<td><strong>TOTALE MESE (' + nChiuse + ' chiuse)</strong></td>' +
                    '<td><strong>' + ENI.UI.formatValuta(totVendutoMese) + '</strong></td>' +
                    '<td><strong>' + ENI.UI.formatValuta(totIncassatoMese) + '</strong></td>' +
                    '<td style="color:var(--color-danger);"><strong>' + ENI.UI.formatValuta(totSpeseMese) + '</strong></td>' +
                    '<td><strong>' + _diffAParole(totDiffMese) + '</strong></td>' +
                    '<td></td>' +
                '</tr></tfoot>' +
                '</table></div>';

            listaEl.innerHTML = html;

            // Click su riga storico -> apri nel form chiusura
            listaEl.querySelectorAll('.storico-row').forEach(function(row) {
                row.addEventListener('click', function() {
                    var data = this.dataset.data;
                    _dataSelezionata = data;
                    // Switcha al tab chiusura
                    var tabs = document.querySelectorAll('.cassa-tab');
                    tabs.forEach(function(t) { t.classList.remove('active'); });
                    if (tabs[0]) tabs[0].classList.add('active');
                    _loadAndRenderCassa();
                });
            });

        } catch(e) {
            listaEl.innerHTML =
                '<div class="stock-alert">Errore caricamento storico: ' +
                ENI.UI.escapeHtml(e.message) + '</div>';
        }
    }

    /**
     * Giudizio di una riga dello storico, con le stesse soglie della chiusura.
     * `precedente` e' la cassa del giorno prima (puo' mancare: primo giorno del
     * mese). Quando manca si usa la soglia larga, per non colorare di rosso una
     * giornata che magari aveva solo avuto un cambio prezzo.
     */
    /** "€ 302,00 in più" / "mancano € 302,00" / "€ 0,00": niente segni da interpretare. */
    function _diffAParole(differenza) {
        var v = ENI.CassaQuadratura.versoDifferenza(differenza);
        var euro = ENI.UI.formatValuta(v.importo);
        if (v.verso === 'in_piu')  return euro + ' in più';
        if (v.verso === 'mancano') return 'mancano ' + euro;
        return euro;
    }

    function _statoRigaStorico(riga, precedente) {
        var Q = ENI.CassaQuadratura;
        var cambio = true, corretta = false;

        if (precedente && precedente.stato === 'chiusa') {
            var cambi = Q.cambiPrezzo(riga, precedente);
            cambio = cambi.length > 0;
            corretta = cambio && cambi.every(function(c) {
                return Number(riga[c.prefix + '_litri_prezzo_prec'] || 0) > 0;
            });
        }
        return Q.statoDifferenza(riga.differenza, Q.soglie(cambio, corretta));
    }

    // --- Helper opzioni mese/anno ---

    function _mesiOptions(sel) {
        var nomi = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno',
                     'Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
        var html = '';
        for (var i = 1; i <= 12; i++) {
            html += '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + nomi[i - 1] + '</option>';
        }
        return html;
    }

    function _anniOptions(sel) {
        var html = '';
        for (var a = 2024; a <= 2030; a++) {
            html += '<option value="' + a + '"' + (a === sel ? ' selected' : '') + '>' + a + '</option>';
        }
        return html;
    }

    return { render: render };
})();
