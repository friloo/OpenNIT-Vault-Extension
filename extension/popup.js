/*
 * OpenNIT Vault – Popup
 */
import { initI18n, t, translateDom, locale } from './lib/i18n.js';

let allEntries  = null;
let pageMatches = [];
let entryIndex  = {};      // id -> entry
let detailState = null;    // aktiver Eintrag im Detail-Panel
let selIndex    = -1;      // Tastatur-Auswahl in der Liste
let editingId   = null;    // gesetzt, solange das Panel einen bestehenden Eintrag bearbeitet
let serverApi   = 0;       // Stand der Server-Schnittstelle (aus /status); neue Funktionen ab 2
let healthMap   = null;    // id -> { weak, reused } aus /entries/health
let targets     = null;    // Ziele (Ordner/Teams) für das Anlegen
let editFolder  = null;    // Ordner des bearbeiteten Eintrags beim Öffnen (Änderung erkennen)
let deviceKeys  = 0;       // registrierte Geräteschlüssel (Entsperren ohne PIN)
let currentView = 'list';  // sichtbare Ansicht, siehe showView
let formDirty   = false;   // im Formular wurde etwas eingegeben (Esc verwirft dann nicht)
let editExpires = '';      // Ablaufdatum beim Öffnen des Formulars (Änderung erkennen)
let fieldsTouched = false; // Zusatzfelder wurden geladen oder bearbeitet
let fieldsBase  = '[]';    // Zusatzfelder beim Laden – gesendet wird nur eine Änderung
let resumeForm  = false;   // nach dem Entsperren zurück ins Formular statt in die Liste
let matchStale  = false;   // der Abgleich eines Eintrags wurde geändert
let listStale   = false;   // im Eintrag hat sich etwas geändert, das die Liste zeigt
const API_FEATURES = 2;
const API_EXTRAS   = 4;    // Löschen rückgängig, Ablaufdatum und Zusatzfelder bearbeiten
// Als eigenes Fenster geöffnet (Rückfall, wenn der Browser das Popup nicht öffnen lässt).
const standalone = new URLSearchParams(location.search).get('window') === '1';

function $(id) { return document.getElementById(id); }

async function init() {
    chrome.storage.local.get(['serverUrl'], cfg => {
        if (cfg.serverUrl) $('btnOpen').href = cfg.serverUrl + '/vault';
    });

    $('search').addEventListener('input', onSearch);
    $('search').addEventListener('keydown', onListKeydown);
    $('btnOptions').addEventListener('click', openOptions);
    $('btnLockOptions').addEventListener('click', openOptions);
    $('btnSetupOptions').addEventListener('click', openOptions);
    $('btnSetupLogin').addEventListener('click', startSetupLogin);
    $('setupUrl').addEventListener('keydown', e => { if (e.key === 'Enter') startSetupLogin(); });
    $('btnAddField').addEventListener('click', () => { addFieldRow().querySelector('.cf-name').focus(); fieldsTouched = true; formDirty = true; });
    $('btnLoadEditFields').addEventListener('click', loadEditFields);
    $('newEntryPanel').addEventListener('input', () => { formDirty = true; });
    $('toastAction').addEventListener('click', () => { const fn = toastActionFn; hideToast(); if (fn) fn(); });
    document.addEventListener('keydown', onGlobalKeydown);
    if (standalone) document.body.classList.add('standalone');
    $('btnNew').addEventListener('click', openNewPanel);
    $('btnCloseNew').addEventListener('click', closeNewPanel);
    $('btnSaveNew').addEventListener('click', saveNewEntry);
    $('btnGenPw').addEventListener('click', generatePassword);
    $('btnRevealNewPw').addEventListener('click', () => {
        const f = $('nePassword');
        f.type = f.type === 'password' ? 'text' : 'password';
        $('btnRevealNewPw').textContent = f.type === 'password' ? 'Zeigen' : 'Verbergen';
    });

    // Detail-Panel
    $('btnDetailBack').addEventListener('click', closeDetail);
    $('btnCopyUser').addEventListener('click', () => copySecret($('detailUser').dataset.value || '', 'Benutzername kopiert'));
    $('btnRevealPass').addEventListener('click', toggleRevealPass);
    $('btnCopyPass').addEventListener('click', copyDetailPassword);
    $('btnCopyTotp').addEventListener('click', () => { const c = $('detailTotp').dataset.code || ''; if (c) copySecret(c, 'TOTP kopiert'); });
    $('btnCopyNotes').addEventListener('click', () => copySecret($('detailNotes').dataset.value || '', 'Notiz kopiert'));
    $('btnDetailFill').addEventListener('click', fillFromDetail);
    $('btnDetailEdit').addEventListener('click', openEditPanel);
    $('btnDetailFav').addEventListener('click', toggleDetailFavorite);
    $('lockDevice').addEventListener('click', () => {
        // WebAuthn braucht ein eigenes Fenster; das Popup schließt sich dabei.
        chrome.runtime.sendMessage({ type: 'OPEN_UNLOCK_WINDOW' }, () => window.close());
    });
    $('btnDetailDelete').addEventListener('click', deleteCurrentEntry);
    $('detailMatch').addEventListener('change', saveMatchMode);
    $('instSelect').addEventListener('change', switchInstance);

    // Lock-Screen
    $('lockSubmit').addEventListener('click', submitPin);
    $('lockPin').addEventListener('keydown', e => { if (e.key === 'Enter') submitPin(); });
    $('btnLock').addEventListener('click', lockNow);

    boot();
}

// Mehrere Instanzen: Auswahl unter dem Kopf. Beim Wechsel sperrt der Hintergrunddienst
// die bisherige und verwirft alles, was zu ihr gehört.
function loadInstances() {
    chrome.runtime.sendMessage({ type: 'INSTANCES' }, r => {
        void chrome.runtime.lastError;
        const list = (r && r.ok && r.list) || [];
        const sel = $('instSelect');
        $('instBar').style.display = list.length > 1 ? '' : 'none';
        sel.innerHTML = '';
        list.forEach(i => {
            const o = document.createElement('option');
            o.value = i.id;
            o.textContent = (i.name ? i.name + ' · ' : '') + hostOf(i.serverUrl) + (i.loggedIn ? '' : ' (' + t('nicht angemeldet') + ')');
            o.selected = i.id === r.active;
            sel.appendChild(o);
        });
    });
}
function switchInstance() {
    chrome.runtime.sendMessage({ type: 'INSTANCE_SWITCH', id: $('instSelect').value }, () => {
        void chrome.runtime.lastError;
        allEntries = null; pageMatches = []; entryIndex = {}; healthMap = null; targets = null;
        $('hdUser').textContent = '';
        setStatus('offline', t('Nicht verbunden'));
        chrome.storage.local.get(['serverUrl'], cfg => { if (cfg.serverUrl) $('btnOpen').href = cfg.serverUrl + '/vault'; });
        boot();
    });
}

// Reihenfolge: Status (App/User/PIN) → Lock prüfen → Liste oder PIN-Schirm.
function boot() {
    loadInstances();
    chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, resp => {
        void chrome.runtime.lastError;
        // Ohne Adresse oder ohne gültige Anmeldung: Einrichtung direkt hier.
        if (resp?.reason === 'not_configured') { showSetup(); return; }
        if (resp?.ok) {
            serverApi = Number(resp.api_version || 0);
            deviceKeys = Number(resp.device_keys || 0);
            setStatus('ok', 'Verbunden');
            // Unter dem Status: angemeldeter Nutzer und – zur Orientierung – die Instanz.
            const parts = [];
            if (resp.user) parts.push(resp.user);
            if (resp.app_name) parts.push(resp.app_name);
            $('hdUser').textContent = parts.join(' · ');
        }
        chrome.runtime.sendMessage({ type: 'GET_LOCK' }, lock => {
            $('btnLock').style.display = lock?.required ? '' : 'none';
            pinActive = !!lock?.required;
            if (lock?.required && !lock.unlocked) {
                showLockScreen();
            } else {
                if (resp?.ok) setStatus('ok', pinActive ? 'Entsperrt' : 'Verbunden');
                reload(true);
            }
        });
    });
}

// Zustand rechts im Kopf: verbunden/entsperrt (grün), gesperrt (grau), nicht verbunden (rot).
let pinActive = false;
function setStatus(kind, text) {
    $('hdStatus').className = 'hd-status' + (kind === 'ok' ? '' : ' ' + kind);
    $('hdStatusText').textContent = text;
}

// ── Ansichten ──────────────────────────────────────────────────────────────
// Genau eine Ansicht ist sichtbar. Suche und Fußzeile gehören nur zur Liste:
// auf dem Sperrschirm, im Formular und im Eintrag stünden sie nur im Weg.
const VIEWS = { list: 'listWrap', edit: 'newEntryPanel', detail: 'detailPanel', lock: 'lockScreen', setup: 'setupPanel' };
function showView(name) {
    currentView = name;
    Object.entries(VIEWS).forEach(([k, id]) => { $(id).style.display = k === name ? 'block' : 'none'; });
    $('searchWrap').style.display = name === 'list' ? '' : 'none';
    $('footer').style.display = name === 'list' ? '' : 'none';
    hideToast();
}
function openOptions() { chrome.runtime.openOptionsPage(); }

// ── Ersteinrichtung ────────────────────────────────────────────────────────
function showSetup() {
    showView('setup');
    setStatus('offline', 'Nicht verbunden');
    $('hdUser').textContent = '';
    $('setupMsg').textContent = '';
    chrome.storage.local.get(['serverUrl'], cfg => {
        $('setupUrl').value = cfg.serverUrl || '';
        if (cfg.serverUrl) $('setupSub').textContent = 'Du bist nicht angemeldet, oder die Anmeldung ist abgelaufen. Melde dich an, dann stehen deine Zugangsdaten hier bereit.';
        setTimeout(() => $('setupUrl').focus(), 50);
    });
}
function normalizeServerUrl(raw) {
    let u = String(raw || '').trim().replace(/\/+$/, '');
    if (u && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'https://' + u;
    return u;
}
// HTTPS ist Pflicht (außer localhost) – sonst gingen Zugangsdaten im Klartext über die Leitung.
function isSecureServerUrl(url) {
    try {
        const u = new URL(url);
        if (u.protocol === 'https:') return true;
        return u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    } catch { return false; }
}
function startSetupLogin() {
    const url = normalizeServerUrl($('setupUrl').value);
    if (!url) { $('setupMsg').textContent = 'Bitte die Adresse eintragen.'; $('setupUrl').focus(); return; }
    if (!isSecureServerUrl(url)) {
        $('setupMsg').textContent = 'Bitte eine https://-Adresse verwenden. Sonst würden Zugangsdaten unverschlüsselt übertragen.';
        return;
    }
    $('btnSetupLogin').disabled = true;
    // Eine Anmeldung gilt für genau einen Server: Eine andere Adresse ist eine eigene
    // Instanz, die Zugangsschlüssel der bisherigen gehen nie an den neuen Server.
    chrome.runtime.sendMessage({ type: 'INSTANCE_SET_URL', serverUrl: url, replace: true }, r => {
        void chrome.runtime.lastError;
        if (!r || !r.ok) { $('btnSetupLogin').disabled = false; $('setupMsg').textContent = (r && r.error) || t('Speichern fehlgeschlagen.'); return; }
        // Die Anmeldung öffnet ein eigenes Fenster. Ein Popup schließt sich dabei und
        // verlöre die Antwort, deshalb führt die Einstellungsseite sie aus.
        chrome.tabs.create({ url: chrome.runtime.getURL('options.html?login=1') }, () => window.close());
    });
}

// ── Lock-Screen ────────────────────────────────────────────────────────────
// keepForm: Das Formular bleibt gefüllt und erscheint nach dem Entsperren wieder.
function showLockScreen(keepForm) {
    resumeForm = !!keepForm;
    closeDetailTimers();
    detailState = null;
    showView('lock');
    $('lockMsg').textContent = '';
    $('lockPin').value = '';
    $('lockDevice').style.display = (deviceKeys > 0 && serverApi >= 3) ? '' : 'none';
    setStatus('locked', 'Gesperrt');
    setTimeout(() => $('lockPin').focus(), 50);
}
function submitPin() {
    const pin = $('lockPin').value;
    if ($('lockSubmit').disabled) return;   // Enter während der laufenden Prüfung
    if (!pin) { $('lockMsg').textContent = 'Bitte PIN eingeben.'; return; }
    $('lockSubmit').disabled = true;
    $('lockSubmit').textContent = '…';
    $('lockMsg').textContent = '';
    chrome.runtime.sendMessage({ type: 'DO_UNLOCK', pin }, resp => {
        $('lockSubmit').disabled = false;
        $('lockSubmit').textContent = 'Entsperren';
        if (resp?.ok) {
            // Im eigenen Fenster war das Entsperren der einzige Zweck: Die Seite
            // zeigt danach von selbst ihre Vorschläge.
            if (standalone) { window.close(); return; }
            setStatus('ok', 'Entsperrt');
            if (resumeForm) {
                resumeForm = false;
                showView('edit');
                $('newEntryMsg').textContent = 'Entsperrt. Bitte noch einmal speichern.';
                return;
            }
            reload(true);
        } else {
            let m = resp?.error || 'PIN falsch.';
            if (resp?.lockSecs > 0) m += ' (' + resp.lockSecs + 's gesperrt)';
            $('lockMsg').textContent = m;
            $('lockPin').value = '';
            $('lockPin').focus();
        }
    });
}
function lockNow() {
    chrome.runtime.sendMessage({ type: 'LOCK_NOW' }, () => showLockScreen());
}

function reload(force, afterLoad) {
    closeDetailTimers();
    detailState = null;
    selIndex = -1;
    $('search').value = '';
    $('listWrap').innerHTML = '<div class="loading"><div class="spin"></div></div>';
    showView('list');

    chrome.runtime.sendMessage({ type: 'GET_ENTRIES', force }, resp => {
        // Serverseitig gesperrt (Token-Härtung) → PIN-Schirm zeigen.
        if (resp?.locked) { showLockScreen(); return; }
        allEntries = resp?.entries ?? null;
        entryIndex = {};
        if (allEntries === null) {
            setStatus('offline', 'Nicht verbunden');
            $('listWrap').innerHTML = '<div class="error">Keine Verbindung zum Server.'
                + '<div class="error-actions"><button class="field-btn" id="btnRetry">Erneut versuchen</button>'
                + '<button class="field-btn plain" id="btnErrOptions">Einstellungen</button></div></div>';
            $('btnRetry').addEventListener('click', boot);
            $('btnErrOptions').addEventListener('click', openOptions);
            $('searchWrap').style.display = 'none';
            $('footer').style.display = 'none';
            return;
        }
        indexEntries(allEntries);
        loadHealth();
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const url = tabs[0]?.url;
            if (url && !url.startsWith('chrome://') && !url.startsWith('chrome-extension://')) {
                chrome.runtime.sendMessage({ type: 'GET_MATCHING_ENTRIES', url }, r2 => {
                    pageMatches = r2?.entries || [];
                    indexEntries(pageMatches);
                    onSearch();   // berücksichtigt, was während des Ladens getippt wurde
                    if (afterLoad) afterLoad();
                });
            } else {
                pageMatches = [];
                onSearch();
                if (afterLoad) afterLoad();
            }
        });
    });
}

// Passwort-Gesundheit (schwach / mehrfach) kommt vom Server ohne Passwörter;
// die Marker werden nachträglich in die bereits gezeichnete Liste gesetzt.
function loadHealth() {
    if (serverApi < API_FEATURES) return;
    chrome.runtime.sendMessage({ type: 'GET_HEALTH' }, r => {
        if (!r?.ok) return;
        healthMap = r.entries || {};
        document.querySelectorAll('#eList .entry').forEach(row => {
            const t = row.querySelector('.entry-tags');
            if (t && !t.querySelector('.entry-warn')) t.insertAdjacentHTML('beforeend', healthBadges(row.dataset.id));
        });
    });
}
function healthBadges(id) {
    const h = healthMap && healthMap[String(id)];
    if (!h) return '';
    return (h.weak ? '<span class="entry-warn" title="Schwaches Passwort">schwach</span>' : '')
         + (h.reused > 1 ? '<span class="entry-warn reused" title="Passwort wird ' + h.reused + '-mal verwendet">mehrfach</span>' : '');
}

// Ziele (persönlich/Ordner/Team) für das Anlegen; Wert: p:<folder> oder t:<team>:<folder>.
function loadTargets(cb) {
    if (serverApi < API_FEATURES) { targets = null; cb(); return; }
    if (targets) { cb(); return; }
    chrome.runtime.sendMessage({ type: 'GET_TARGETS' }, r => { targets = r?.ok ? r : null; cb(); });
}
function fillTargetSelect(mode, entry) {
    const sel = $('neTarget');
    const box = $('neTargetBox');
    sel.innerHTML = '';
    box.style.display = 'none';
    if (!targets) return;
    const opt = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); };
    if (mode === 'new') {
        $('neTargetLbl').textContent = 'Ablegen in';
        opt('p:0', 'Persönlich');
        (targets.personal?.folders || []).forEach(f => opt('p:' + f.id, 'Persönlich / ' + f.name));
        (targets.teams || []).forEach(t => {
            if (!t.can_write) return;
            opt('t:' + t.id + ':0', 'Team ' + t.name);
            (t.folders || []).forEach(f => opt('t:' + t.id + ':' + f.id, 'Team ' + t.name + ' / ' + f.name));
        });
        sel.value = 'p:0';
        box.style.display = '';
        return;
    }
    // Bearbeiten: nur der Ordner innerhalb des bestehenden Kontexts ist wählbar.
    const team = entry.team_id ? (targets.teams || []).find(t => String(t.id) === String(entry.team_id)) : null;
    const folders = entry.team_id ? (team?.folders || []) : (targets.personal?.folders || []);
    if (!folders.length) return;
    const base = entry.team_id ? 'Team ' + (team?.name || entry.team_name || '') : 'Persönlich';
    $('neTargetLbl').textContent = 'Ordner';
    opt('0', 'Kein Ordner (' + base + ')');
    folders.forEach(f => opt(String(f.id), base + ' / ' + f.name));
    sel.value = entry.folder_id ? String(entry.folder_id) : '0';
    if (sel.value !== (entry.folder_id ? String(entry.folder_id) : '0')) sel.value = '0';
    // Maßstab für „geändert" ist, was die Auswahl zeigt: Fehlt der Ordner des Eintrags
    // in der Liste, darf ein unberührtes Speichern ihn nicht entfernen.
    editFolder = sel.value;
    box.style.display = '';
}

function indexEntries(list) {
    (list || []).forEach(e => { entryIndex[String(e.id)] = e; });
}

function renderDefault() {
    selIndex = -1;
    const group = (label, list, cls) => '<div class="section-lbl">' + label + '</div>' +
        '<div class="group' + (cls ? ' ' + cls : '') + '">' + list.map(e => entryHtml(e, cls === 'match')).join('') + '</div>';
    // Favoriten und zuletzt verwendete Einträge vor der Gesamtliste (eine Liste für
    // die Tastaturnavigation). Gibt es Treffer für die Seite, stehen sie ganz oben:
    // Ein Klick füllt direkt aus, die Einzelheiten öffnet der Pfeil. Der übrige
    // Tresor folgt darunter, damit ein anderer Eintrag ohne Suche erreichbar bleibt.
    const matchIds = new Set(pageMatches.map(e => String(e.id)));
    const all    = allEntries || [];
    const rest   = all.filter(e => !matchIds.has(String(e.id)));
    const favs   = rest.filter(e => e.favorite);
    const recent = rest.filter(e => e.last_used_at && !e.favorite)
        .sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at))).slice(0, 5);
    let html = '';
    if (pageMatches.length) html += group('<span>F&uuml;r diese Seite</span><span class="section-hint">Klick f&uuml;llt aus</span>', pageMatches, 'match');
    if (favs.length)   html += group('Favoriten', favs);
    if (recent.length) html += group('Zuletzt verwendet', recent);
    if (pageMatches.length) {
        if (rest.length) html += group('Weitere Eintr&auml;ge (' + rest.length + ')', rest);
    } else {
        html += all.length ? group('Alle Eintr&auml;ge (' + all.length + ')', all)
                                  : '<div class="empty">Noch keine Eintr&auml;ge vorhanden.</div>';
    }
    $('listWrap').innerHTML = '<div class="entries scrollable" id="eList">' + html + '</div>';
    const el = document.getElementById('eList');
    if (el) attachHandlers(el);
}

function onSearch() {
    selIndex = -1;
    const q = ($('search').value || '').trim().toLowerCase();
    if (!q) { renderDefault(); return; }
    if (!allEntries) return;

    const filtered = allEntries.filter(e =>
        (e.title    ||'').toLowerCase().includes(q) ||
        (e.username ||'').toLowerCase().includes(q) ||
        (e.url      ||'').toLowerCase().includes(q) ||
        (e.notes    ||'').toLowerCase().includes(q) ||
        (e.team_name||'').toLowerCase().includes(q)
    );

    $('listWrap').innerHTML = '<div class="entries scrollable" id="eList">' +
        (filtered.length
            ? '<div class="section-lbl">Suche (' + filtered.length + ')</div><div class="group">' + filtered.map(e => entryHtml(e)).join('') + '</div>'
            : '<div class="empty">Keine Eintr&auml;ge gefunden.</div>') +
        '</div>';

    const el = document.getElementById('eList');
    if (el) attachHandlers(el);
}

// Tastatur-Navigation aus dem Suchfeld heraus: ↑↓ wählt, Enter führt die Hauptaktion
// der Zeile aus (ausfüllen oder öffnen), Umschalt+Enter öffnet immer die Einzelheiten.
function onListKeydown(e) {
    if (currentView !== 'list') return;
    const items = [...document.querySelectorAll('#eList .entry')];
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(items, selIndex + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(items, selIndex - 1); }
    else if (e.key === 'Enter') {
        e.preventDefault();
        const target = selIndex >= 0 ? items[selIndex] : items[0];
        if (!target) return;
        if (e.shiftKey) openDetail(target.dataset.id); else activateRow(target);
    }
}
function setSel(items, idx) {
    items.forEach(i => i.classList.remove('kbd-sel'));
    selIndex = Math.max(0, Math.min(idx, items.length - 1));
    const el = items[selIndex];
    if (el) { el.classList.add('kbd-sel'); el.scrollIntoView({ block: 'nearest' }); }
}

// ── New Entry ─────────────────────────────────────────────────────────────
function openNewPanel() {
    editingId = null;
    $('panelTitle').textContent = 'Neuen Eintrag anlegen';
    $('nePasswordHint').style.display = 'none';
    showView('edit');
    $('neTitle').value = '';
    $('neUsername').value = '';
    $('nePassword').value = '';
    $('nePassword').type = 'password';
    $('btnRevealNewPw').textContent = 'Zeigen';
    $('neUrl').value = '';
    $('neNotes').value = '';
    $('newEntryMsg').textContent = '';
    resetTotpFields(false);
    resetExtras(null);
    editFolder = null;
    loadTargets(() => fillTargetSelect('new'));
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        const url = tabs[0]?.url;
        if (url && !url.startsWith('chrome://') && !url.startsWith('chrome-extension://')) {
            $('neUrl').value = url;
        }
    });
    formDirty = false;
    $('neTitle').focus();
}

function closeNewPanel() {
    editingId = null;
    formDirty = false;
    showView('list');
}

// Ablaufdatum und Zusatzfelder im Formular (Server ≥ 4). Beim Bearbeiten bleiben
// vorhandene Zusatzfelder zunächst ungeladen: Ihr Abruf wird bei geheimen Feldern
// protokolliert und soll nur geschehen, wenn sie wirklich bearbeitet werden.
function resetExtras(entry) {
    const on = serverApi >= API_EXTRAS;
    $('neExpiresBox').style.display = on ? '' : 'none';
    $('neFieldsBox').style.display = on ? '' : 'none';
    editExpires = entry && entry.expires_at ? String(entry.expires_at).slice(0, 10) : '';
    $('neExpires').value = editExpires;
    editExpires = $('neExpires').value;   // ein Datum, das das Feld nicht annimmt, gilt nicht als Änderung
    $('neFieldsList').innerHTML = '';
    fieldsTouched = false;
    fieldsBase = '[]';
    const n = entry ? Number(entry.field_count || 0) : 0;
    const load = $('btnLoadEditFields');
    load.style.display = n > 0 ? '' : 'none';
    load.disabled = false;
    load.textContent = n + ' Zusatzfeld' + (n > 1 ? 'er' : '') + ' bearbeiten';
    $('btnAddField').style.display = n > 0 ? 'none' : '';
}
function addFieldRow(f) {
    const row = document.createElement('div');
    row.className = 'cf-row';
    const secret = !!(f && f.is_secret);
    row.innerHTML = '<div class="cf-inputs">'
        + '<input class="panel-input cf-name" type="text" placeholder="Name" aria-label="Name des Zusatzfelds" autocomplete="off" maxlength="100">'
        + '<input class="panel-input cf-val" type="' + (secret ? 'password' : 'text') + '" placeholder="Wert" aria-label="Wert des Zusatzfelds" autocomplete="off" spellcheck="false">'
        + '</div><div class="cf-opts"><label><input type="checkbox" class="cf-secret"' + (secret ? ' checked' : '') + '> Geheim</label>'
        + '<button class="link-btn danger cf-del" type="button">Entfernen</button></div>';
    row.querySelector('.cf-name').value = f ? f.name : '';
    row.querySelector('.cf-val').value = f ? f.value : '';
    row.querySelector('.cf-secret').addEventListener('change', ev => { row.querySelector('.cf-val').type = ev.target.checked ? 'password' : 'text'; });
    row.querySelector('.cf-del').addEventListener('click', () => { row.remove(); fieldsTouched = true; formDirty = true; });
    $('neFieldsList').appendChild(row);
    return row;
}
function loadEditFields() {
    if (!editingId) return;
    const id = editingId;
    const btn = $('btnLoadEditFields');
    btn.disabled = true;
    chrome.runtime.sendMessage({ type: 'GET_FIELDS', id }, r => {
        if (editingId !== id) return;
        btn.disabled = false;
        if (r?.locked) { showLockScreen(true); return; }
        if (!r?.ok) { $('newEntryMsg').textContent = r?.error || 'Zusatzfelder nicht abrufbar.'; return; }
        (r.fields || []).forEach(addFieldRow);
        fieldsTouched = true;
        fieldsBase = JSON.stringify(collectFields());
        btn.style.display = 'none';
        $('btnAddField').style.display = '';
    });
}
function collectFields() {
    return [...document.querySelectorAll('#neFieldsList .cf-row')].map(row => ({
        name: row.querySelector('.cf-name').value.trim(),
        value: row.querySelector('.cf-val').value,
        is_secret: row.querySelector('.cf-secret').checked,
    })).filter(f => f.name !== '' || f.value !== '');   // ganz leere Zeilen zählen nicht
}

// 2FA-Felder des Panels: Beim Bearbeiten eines Eintrags mit hinterlegtem Secret
// bleibt das Feld leer (leer = unverändert) und die Entfernen-Option erscheint.
function resetTotpFields(hasTotp) {
    const f = $('neTotp');
    f.value = '';
    f.placeholder = hasTotp ? '2FA-Secret (leer = unverändert)' : '2FA-Secret (Base32 oder otpauth://-Link)';
    $('neTotpClear').checked = false;
    $('neTotpClearRow').style.display = hasTotp ? 'flex' : 'none';
}

// Bringt die Eingabe in die Form, die der Server ablegt: Base32 in Großbuchstaben,
// ohne Leerzeichen/Bindestriche/Padding. Aus einem otpauth://totp/-Link zählt nur
// der Secret-Parameter; abweichende Parameter (Algorithmus, Stellen, Periode)
// werden abgewiesen, weil daraus nur falsche Codes entstünden.
// Rückgabe: '' bei leerer Eingabe, Secret bei gültiger, null bei unbrauchbarer.
function normalizeTotpSecret(input) {
    let s = String(input || '').trim();
    if (!s) return '';
    if (/^otpauth:\/\//i.test(s)) {
        let u;
        try { u = new URL(s); } catch { return null; }
        if (u.protocol.toLowerCase() !== 'otpauth:' || u.host.toLowerCase() !== 'totp') return null;
        const p = u.searchParams;
        if ((p.get('algorithm') || 'SHA1').toUpperCase() !== 'SHA1') return null;
        if ((p.get('digits') || '6') !== '6' || (p.get('period') || '30') !== '30') return null;
        s = p.get('secret') || '';
    }
    s = s.replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '');
    return /^[A-Z2-7]+$/.test(s) ? s : null;
}

// Generator aus generator.js (gemeinsam mit der Vorschlagsliste auf der Seite).
function generatePassword() {
    $('nePassword').value = VaultGen.generate(parseInt($('genLen').value, 10) || VaultGen.DEFAULT_LENGTH, $('genSymbols').checked);
    $('nePassword').type = 'text';
    formDirty = true;
}

// Bestehenden Eintrag im selben Panel bearbeiten. Das Passwortfeld bleibt leer –
// leer bedeutet serverseitig „unverändert", sodass das Passwort das Popup nie verlässt.
function openEditPanel() {
    if (!detailState) return;
    const e = entryIndex[detailState.id];
    if (!e) return;

    editingId = detailState.id;
    closeDetailTimers();
    detailState = null;

    $('panelTitle').textContent = 'Eintrag bearbeiten';
    $('neTitle').value    = e.title || '';
    $('neUsername').value = e.username || '';
    $('nePassword').value = '';
    $('nePassword').type  = 'password';
    $('btnRevealNewPw').textContent = 'Zeigen';
    $('nePasswordHint').style.display = '';
    $('neUrl').value      = e.url || '';
    $('neNotes').value    = e.notes || '';
    $('newEntryMsg').textContent = '';
    resetTotpFields(!!e.has_totp);
    resetExtras(e);
    editFolder = e.folder_id ? String(e.folder_id) : '0';
    loadTargets(() => fillTargetSelect('edit', e));

    showView('edit');
    formDirty = false;
    $('neTitle').focus();
}

// Löschen legt den Eintrag in den Papierkorb. Mit Server ≥ 4 geschieht das sofort
// und lässt sich in der Meldung rückgängig machen; ältere Server können das nicht,
// dort fragt der Knopf vorher nach (zweiter Klick bestätigt).
function deleteCurrentEntry() {
    if (!detailState) return;
    const e = entryIndex[detailState.id];
    if (!e) return;
    const btn = $('btnDetailDelete');
    if (serverApi < API_EXTRAS && !confirmStep(btn, 'Wirklich löschen?')) return;

    const id = detailState.id;
    const title = e.title || 'Eintrag';
    btn.disabled = true;
    chrome.runtime.sendMessage({ type: 'DELETE_ENTRY', id }, resp => {
        btn.disabled = false;
        if (resp?.locked) { showLockScreen(); return; }
        if (!resp?.ok) { showToast(resp?.error || 'Löschen fehlgeschlagen'); return; }
        reload(true);
        if (serverApi >= API_EXTRAS) {
            showToast('„' + title + '" gelöscht', 8000, { label: 'Rückgängig', fn: () => restoreEntry(id, title) });
        } else {
            showToast('Eintrag gelöscht');
        }
    });
}
function restoreEntry(id, title) {
    chrome.runtime.sendMessage({ type: 'RESTORE_ENTRY', id }, resp => {
        if (resp?.locked) { showLockScreen(); return; }
        if (!resp?.ok) { showToast(resp?.error || 'Wiederherstellen fehlgeschlagen', 4000); return; }
        reload(true);
        showToast('„' + title + '" wiederhergestellt');
    });
}

// Zweistufige Bestätigung direkt am Knopf: Der erste Klick ändert die Beschriftung,
// erst ein zweiter innerhalb weniger Sekunden gilt als Ja. Liefert true beim Ja.
function confirmStep(btn, question) {
    if (btn.dataset.confirm === '1') { resetConfirm(btn); return true; }
    btn.dataset.confirm = '1';
    btn.dataset.label = btn.textContent;
    btn.textContent = question;
    btn.classList.add('confirm');
    btn._confirmTimer = setTimeout(() => resetConfirm(btn), 4000);
    return false;
}
function resetConfirm(btn) {
    if (btn.dataset.confirm !== '1') return;
    clearTimeout(btn._confirmTimer);
    btn.dataset.confirm = '';
    btn.classList.remove('confirm');
    btn.textContent = btn.dataset.label;
}

// Speichern läuft – wie alle anderen Aufrufe – über den Background-Service-Worker,
// der den gültigen Zugang beisteuert.
function saveNewEntry() {
    const title = $('neTitle').value.trim();
    if (!title) { $('newEntryMsg').textContent = 'Titel ist erforderlich.'; return; }
    const totp = normalizeTotpSecret($('neTotp').value);
    if (totp === null) {
        $('newEntryMsg').textContent = 'Ungültiges 2FA-Secret: Base32 oder otpauth://-Link (Standard-TOTP) erwartet.';
        return;
    }

    const fields = serverApi >= API_EXTRAS && fieldsTouched ? collectFields() : null;
    if (fields && fields.some(f => f.name === '')) {
        $('newEntryMsg').textContent = 'Jedes Zusatzfeld braucht einen Namen.';
        return;
    }

    $('btnSaveNew').disabled = true;
    $('btnSaveNew').textContent = '...';
    $('newEntryMsg').textContent = '';

    const entry = {
        title:    title,
        username: $('neUsername').value.trim(),
        password: $('nePassword').value,
        url:      $('neUrl').value.trim(),
        notes:    $('neNotes').value.trim(),
        totp:     totp,
        totp_clear: !!(editingId && $('neTotpClear').checked),
    };
    if (serverApi >= API_EXTRAS) {
        // Ablaufdatum nur senden, wenn es sich geändert hat (leer entfernt es);
        // Zusatzfelder nur, wenn sie sich gegenüber dem geladenen Stand geändert haben.
        const exp = $('neExpires').value;
        if (exp !== editExpires) entry.expires_at = exp;
        if (fields && JSON.stringify(fields) !== fieldsBase) entry.fields = fields;
    }
    const sel = $('neTarget');
    if ($('neTargetBox').style.display !== 'none' && sel.value) {
        if (editingId) {
            if (sel.value !== editFolder) entry.folder_id = sel.value === '0' ? '' : sel.value;
        } else {
            const tv = sel.value.split(':');
            if (tv[0] === 't') { entry.team_id = tv[1]; entry.folder_id = tv[2] !== '0' ? tv[2] : ''; }
            else entry.folder_id = tv[1] !== '0' ? tv[1] : '';
        }
    }
    const msg = editingId
        ? { type: 'UPDATE_ENTRY', id: editingId, entry }
        : { type: 'CREATE_ENTRY', entry };
    const wasEditing = !!editingId;
    const sentTotp = !!totp;

    chrome.runtime.sendMessage(msg, resp => {
        $('btnSaveNew').disabled = false;
        $('btnSaveNew').textContent = 'Speichern';
        if (resp?.ok) {
            const savedId = String(wasEditing ? editingId : (resp.id ?? ''));
            closeNewPanel();
            reload(true, () => {
                // Ein älterer Server verwirft ein gesendetes 2FA-Secret stillschweigend –
                // das sieht man nur daran, dass der Eintrag danach kein 2FA trägt.
                const saved = entryIndex[savedId];
                if (sentTotp && saved && !saved.has_totp) {
                    showToast('Gespeichert – aber der Server hat das 2FA-Secret nicht übernommen (Server-Update nötig)', 6000);
                }
            });
            showToast(wasEditing ? 'Eintrag aktualisiert' : 'Eintrag gespeichert');
            return;
        }
        // Gesperrt: Das Formular bleibt erhalten und kommt nach der PIN zurück.
        if (resp?.locked) { showLockScreen(true); return; }
        $('newEntryMsg').textContent = resp?.error || 'Fehler beim Speichern.';
    });
}

// ── Liste (Klick öffnet Detailansicht) ─────────────────────────────────────
// Anfangsbuchstabe für die Kachel eines Eintrags ohne Favicon.
function monogram(title) {
    return String(title || '?').charAt(0).toUpperCase().replace(/[&<>]/g, '');
}

// fill: Zeile eines Treffers für die Seite – ein Klick füllt aus, der Pfeil öffnet den Eintrag.
function entryHtml(e, fill) {
    const user = e.username
        ? '<div class="entry-user">' + esc(e.username) + '</div>'
        : '<div class="entry-user none">Kein Benutzername</div>';
    const tags = (e.has_totp ? '<span class="entry-2fa">2FA</span>' : '')
        + (e.team_name ? '<span class="team-badge" title="' + escAttr(e.team_name) + '">' + esc(e.team_name) + '</span>' : '')
        + healthBadges(e.id);
    const firstUrl = String(e.url || '').split('\n')[0];
    const label = (fill ? 'Ausfüllen: ' : 'Öffnen: ') + (e.title || 'Eintrag') + (e.username ? ', ' + e.username : '');
    const more = fill
        ? '<button class="entry-more" type="button" title="Eintrag ansehen" aria-label="Eintrag ' + escAttr(e.title) + ' ansehen">'
          + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg></button>'
        : '';
    return `
        <div class="entry" role="button" tabindex="0" data-id="${e.id}" data-act="${fill ? 'fill' : 'open'}" data-domain="${escAttr(e.favicon_domain)}" title="${escAttr(fill ? 'Auf dieser Seite ausfüllen' : firstUrl)}" aria-label="${escAttr(label)}">
            <div class="entry-icon">${monogram(e.title)}</div>
            <div class="entry-info">
                <div class="entry-title">${e.favorite ? '<span class="entry-fav" title="Favorit">&#9733;</span>' : ''}${esc(e.title)}</div>
                ${user}
            </div>
            <div class="entry-tags">${tags}</div>
            ${more}
        </div>
    `;
}

function attachHandlers(container) {
    container.querySelectorAll('.entry').forEach(row => {
        row.addEventListener('click', ev => {
            if (ev.target.closest('.entry-more')) { openDetail(row.dataset.id); return; }
            activateRow(row);
        });
        row.addEventListener('keydown', ev => {
            if (ev.target !== row) return;   // der Pfeil-Knopf behält sein eigenes Verhalten
            if (ev.key !== 'Enter' && ev.key !== ' ') return;
            ev.preventDefault();
            if (ev.shiftKey) openDetail(row.dataset.id); else activateRow(row);
        });
    });
    loadFavicons(container);
}
function activateRow(row) {
    if (row.dataset.act === 'fill') quickFill(row); else openDetail(row.dataset.id);
}
async function quickFill(row) {
    if (row.classList.contains('busy')) return;
    row.classList.add('busy');
    const res = await fillOnTab(row.dataset.id, false);
    row.classList.remove('busy');
    if (res === 'ok') { showToast('Ausgefüllt'); setTimeout(() => window.close(), 350); return; }
    // Die Seite hat inzwischen gewechselt: im Eintrag entscheidet der Nutzer selbst.
    if (res === 'mismatch' || res === 'insecure') { openDetail(row.dataset.id); return; }
    if (res === 'nopass') { passwordUnavailable(); return; }
    showToast(FILL_ERRORS[res] || 'Ausfüllen nicht möglich', 3000);
}

function loadFavicons(container) {
    container.querySelectorAll('.entry[data-domain]').forEach(row => {
        if (!row.dataset.domain) return;
        const id = row.dataset.id;
        chrome.runtime.sendMessage({ type: 'GET_FAVICON', id }, resp => {
            if (resp?.dataUrl) {
                const ic = row.querySelector('.entry-icon');
                if (ic) ic.innerHTML = '<img src="' + resp.dataUrl + '" alt="">';
            }
        });
    });
}

// ── Detailansicht ─────────────────────────────────────────────────────────
function closeDetailTimers() {
    if (detailState && detailState.totpInterval) {
        clearInterval(detailState.totpInterval);
        detailState.totpInterval = null;
    }
}

function openDetail(id) {
    const e = entryIndex[String(id)];
    if (!e) return;
    closeDetailTimers();
    detailState = { id: String(id), password: null, revealPass: false, totpInterval: null };

    showView('detail');
    resetFillWarning();
    resetConfirm($('btnDetailDelete'));
    $('detailKeysTotp').style.display = e.has_totp ? '' : 'none';

    $('detailHdTitle').textContent = e.title || 'Eintrag';
    $('detailName').textContent    = e.title || '';

    // Icon: Favicon (gecacht) oder Monogramm
    const icon = $('detailIcon');
    icon.textContent = monogram(e.title);
    if (e.favicon_domain) {
        chrome.runtime.sendMessage({ type: 'GET_FAVICON', id }, resp => {
            if (resp?.dataUrl && detailState && detailState.id === String(id)) {
                icon.innerHTML = '<img src="' + resp.dataUrl + '" alt="">';
            }
        });
    }

    // URL
    const urlLink = $('detailUrlLink');
    const firstUrl = String(e.url || '').split('\n')[0].trim();
    if (firstUrl) {
        urlLink.textContent = firstUrl;
        urlLink.href = /^https?:\/\//i.test(firstUrl) ? firstUrl : 'https://' + firstUrl;
        urlLink.style.display = '';
    } else {
        urlLink.style.display = 'none';
    }

    loadMatchMode(e);

    // Benutzername – kein Geheimnis, daher immer im Klartext.
    const uval = e.username || '';
    const uEl  = $('detailUser');
    uEl.dataset.value = uval;
    if (uval) {
        uEl.classList.remove('empty');
        uEl.textContent = uval;
        $('btnCopyUser').style.display = '';
    } else {
        uEl.classList.add('empty');
        uEl.textContent = 'Kein Benutzername';
        $('btnCopyUser').style.display = 'none';
    }

    // Passwort (standardmäßig maskiert)
    detailState.revealPass = false;
    $('detailPass').textContent = '••••••••••';
    $('btnRevealPass').textContent = 'Zeigen';

    // Notizen
    const notes = (e.notes || '').trim();
    if (notes) {
        $('detailNotes').textContent = notes;
        $('detailNotes').dataset.value = notes;
        $('fieldNotes').style.display = '';
    } else {
        $('fieldNotes').style.display = 'none';
    }

    // TOTP
    if (e.has_totp) {
        $('fieldTotp').style.display = '';
        loadDetailTotp(String(id));
    } else {
        $('fieldTotp').style.display = 'none';
    }

    // Favorit (Server ≥ 3)
    const favBtn = $('btnDetailFav');
    favBtn.style.display = serverApi >= 3 ? '' : 'none';
    $('detailFavLbl').style.display = serverApi >= 3 ? '' : 'none';
    setFavButton(!!e.favorite);

    // Gesundheit
    const h = healthMap && healthMap[String(id)];
    const hParts = [];
    if (h?.weak) hParts.push('Schwaches Passwort');
    if (h?.reused > 1) hParts.push('Passwort wird ' + h.reused + '-mal verwendet');
    $('detailHealth').textContent = hParts.join(' · ');
    $('detailHealth').style.display = hParts.length ? '' : 'none';

    // Ablaufdatum
    renderExpires(e.expires_at);

    // Zusatzfelder (Inhalte erst auf Abruf – geheime Felder werden protokolliert)
    const ff = $('fieldFields');
    if (serverApi >= API_FEATURES && e.field_count > 0) {
        ff.style.display = '';
        $('detailFields').innerHTML = '<button class="link-btn" id="btnLoadFields">' + e.field_count + ' Zusatzfeld' + (e.field_count > 1 ? 'er' : '') + ' anzeigen</button>';
        $('btnLoadFields').addEventListener('click', () => loadDetailFields(String(id)));
    } else {
        ff.style.display = 'none';
    }

    // Passkeys
    const fp = $('fieldPasskeys');
    if (serverApi >= API_FEATURES && e.passkey_count > 0) {
        fp.style.display = '';
        $('detailPasskeys').innerHTML = '<span class="pk-meta">…</span>';
        loadDetailPasskeys(String(id), e.can_write !== false);
    } else {
        fp.style.display = 'none';
    }

    // Bearbeiten/Löschen nur mit Schreibrecht (Team-Rolle „Betrachter" liest nur).
    // Ältere Server liefern kein can_write – dann bleiben die Aktionen sichtbar.
    const writable = e.can_write !== false;
    $('detailActions').style.display  = writable ? '' : 'none';
    $('detailReadonly').style.display = writable ? 'none' : 'block';
}

// Auf welchen Seiten der Eintrag vorgeschlagen wird. Die Einstellung liegt nur in
// diesem Browser; der Server kennt sie nicht.
function loadMatchMode(e) {
    const id = String(e.id);
    $('fieldMatch').style.display = String(e.url || '').trim() ? '' : 'none';
    $('detailMatch').value = 'sub';
    chrome.runtime.sendMessage({ type: 'GET_MATCH_MODE', id }, r => {
        void chrome.runtime.lastError;
        if (r && r.ok && detailState && detailState.id === id) $('detailMatch').value = r.mode;
    });
}
function saveMatchMode() {
    if (!detailState) return;
    chrome.runtime.sendMessage({ type: 'SET_MATCH_MODE', id: detailState.id, mode: $('detailMatch').value }, r => {
        void chrome.runtime.lastError;
        if (r && r.ok) { matchStale = true; showToast(t('Gespeichert')); }
        else showToast((r && r.error) || t('Fehler'), 3000);
    });
}

function closeDetail() {
    closeDetailTimers();
    detailState = null;
    // Der Abgleich hat sich geändert: Was zur Seite passt, weiß der Hintergrunddienst.
    if (matchStale) { matchStale = false; listStale = false; reload(false); return; }
    showView('list');
    if (listStale) { listStale = false; onSearch(); }
    $('search').focus();   // Pfeiltasten und Suche gehen von hier aus weiter
}

function setFavButton(on) {
    const b = $('btnDetailFav');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? 'Favorit entfernen' : 'Als Favorit markieren';
}
function toggleDetailFavorite() {
    if (!detailState) return;
    const id = detailState.id;
    chrome.runtime.sendMessage({ type: 'TOGGLE_FAVORITE', id }, r => {
        if (!detailState || detailState.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { showToast(r?.error || 'Nicht möglich'); return; }
        const e = entryIndex[id];
        if (e) e.favorite = !!r.favorite;
        (allEntries || []).forEach(x => { if (String(x.id) === id) x.favorite = !!r.favorite; });
        (pageMatches || []).forEach(x => { if (String(x.id) === id) x.favorite = !!r.favorite; });
        listStale = true;
        setFavButton(!!r.favorite);
        showToast(r.favorite ? 'Als Favorit markiert' : 'Favorit entfernt');
    });
}

function renderExpires(raw) {
    const box = $('fieldExpires');
    const el  = $('detailExpires');
    if (!raw) { box.style.display = 'none'; return; }
    const d = new Date(String(raw).replace(' ', 'T'));
    if (isNaN(d.getTime())) { box.style.display = 'none'; return; }
    const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
    el.className = 'detail-expires' + (days < 0 ? ' over' : days <= 14 ? ' soon' : '');
    el.textContent = d.toLocaleDateString('de-DE') + (days < 0 ? ' – abgelaufen' : days === 0 ? ' – heute' : days <= 14 ? ' – in ' + days + ' Tag' + (days > 1 ? 'en' : '') : '');
    box.style.display = '';
}

function loadDetailFields(id) {
    const host = $('detailFields');
    host.innerHTML = '<span class="pk-meta">…</span>';
    chrome.runtime.sendMessage({ type: 'GET_FIELDS', id }, r => {
        if (!detailState || detailState.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { host.innerHTML = '<span class="pk-meta">' + esc(r?.error || 'Nicht verfügbar') + '</span>'; return; }
        host.innerHTML = '';
        (r.fields || []).forEach((f, i) => {
            const row = document.createElement('div');
            row.className = 'fl-row';
            const shown = f.is_secret ? '•'.repeat(Math.min(String(f.value).length || 6, 12)) : f.value;
            row.innerHTML = '<span class="fl-name" title="' + escAttr(f.name) + '">' + esc(f.name) + '</span>'
                + '<span class="fl-val' + (f.is_secret ? ' mono' : '') + '" id="flv' + i + '">' + esc(shown) + '</span>'
                + (f.is_secret ? '<button class="field-btn plain" data-act="reveal">Zeigen</button>' : '')
                + '<button class="field-btn" data-act="copy">Kopieren</button>';
            let revealed = false;
            row.querySelector('[data-act="reveal"]')?.addEventListener('click', () => {
                revealed = !revealed;
                row.querySelector('#flv' + i).textContent = revealed ? f.value : shown;
                row.querySelector('[data-act="reveal"]').textContent = revealed ? 'Verbergen' : 'Zeigen';
            });
            row.querySelector('[data-act="copy"]').addEventListener('click', () => {
                copySecret(f.value, 'Kopiert');
            });
            host.appendChild(row);
        });
        if (!host.children.length) host.innerHTML = '<span class="pk-meta">Keine Zusatzfelder.</span>';
    });
}

function loadDetailPasskeys(id, writable) {
    const host = $('detailPasskeys');
    chrome.runtime.sendMessage({ type: 'GET_ENTRY_PASSKEYS', id }, r => {
        if (!detailState || detailState.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { host.innerHTML = '<span class="pk-meta">' + esc(r?.error || 'Nicht verfügbar') + '</span>'; return; }
        host.innerHTML = '';
        (r.passkeys || []).forEach(k => {
            const row = document.createElement('div');
            row.className = 'pk-row';
            const who = k.user_display || k.user_name || '';
            const usedAt = k.last_used_at ? new Date(String(k.last_used_at).replace(' ', 'T')) : null;
            const used = usedAt && !isNaN(usedAt.getTime()) ? 'zuletzt ' + usedAt.toLocaleDateString('de-DE') : 'noch nicht verwendet';
            row.innerHTML = '<span class="pk-info" title="' + escAttr(k.rp_id + (who ? ' · ' + who : '')) + '">' + esc(k.rp_id) + (who ? ' <span class="pk-meta">' + esc(who) + '</span>' : '') + '</span>'
                + '<span class="pk-meta">' + esc(used) + '</span>'
                + (writable ? '<button class="field-btn danger" data-act="del">Entfernen</button>' : '');
            row.querySelector('[data-act="del"]')?.addEventListener('click', ev => {
                // Ohne Passkey ist die Anmeldung damit nicht mehr möglich – deshalb zweistufig.
                if (!confirmStep(ev.currentTarget, 'Wirklich?')) return;
                chrome.runtime.sendMessage({ type: 'PASSKEY_DELETE', id: k.id }, d => {
                    if (d?.ok) { row.remove(); showToast('Passkey gelöscht'); const pe = entryIndex[String(id)]; if (pe && pe.passkey_count > 0) pe.passkey_count--; if (!host.children.length) host.innerHTML = '<span class="pk-meta">Keine Passkeys.</span>'; }
                    else showToast(d?.error || 'Löschen fehlgeschlagen');
                });
            });
            host.appendChild(row);
        });
        if (!host.children.length) host.innerHTML = '<span class="pk-meta">Keine Passkeys.</span>';
    });
}

// Liefert das Passwort des geöffneten Eintrags, oder null, wenn es sich nicht abrufen
// ließ (Tresor inzwischen gesperrt, Verbindung weg). Ein Fehlschlag wird nicht gemerkt:
// Sonst gälte der Eintrag danach als „ohne Passwort" und würde leer ausgefüllt.
async function ensurePassword(id) {
    id = String(id);
    if (detailState && detailState.id === id && detailState.password !== null) return detailState.password;
    const pw = await new Promise(resolve => {
        chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id }, resp => resolve(resp?.password ?? null));
    });
    if (pw !== null && detailState && detailState.id === id) detailState.password = pw;
    return pw;
}
// Passwort nicht abrufbar: bei gesperrtem Tresor zur PIN, sonst ein Hinweis.
function passwordUnavailable() {
    chrome.runtime.sendMessage({ type: 'GET_LOCK' }, l => {
        void chrome.runtime.lastError;
        if (l?.required && !l.unlocked) showLockScreen();
        else showToast(FILL_ERRORS.nopass, 3000);
    });
}

async function toggleRevealPass() {
    if (!detailState) return;
    const pEl = $('detailPass');
    if (detailState.revealPass) {
        detailState.revealPass = false;
        pEl.textContent = '••••••••••';
        $('btnRevealPass').textContent = 'Zeigen';
        return;
    }
    const id = detailState.id;
    pEl.textContent = '…';
    const pw = await ensurePassword(id);
    // Inzwischen ein anderer Eintrag offen: dessen Feld bleibt unberührt.
    if (!detailState || detailState.id !== id) return;
    if (pw === null) { pEl.textContent = '••••••••••'; passwordUnavailable(); return; }
    detailState.revealPass = true;
    pEl.textContent = pw || '(leer)';
    $('btnRevealPass').textContent = 'Verbergen';
}

async function copyDetailPassword() {
    if (!detailState) return;
    const id = detailState.id;
    const pw = await ensurePassword(id);
    if (!detailState || detailState.id !== id) return;
    if (pw === null) passwordUnavailable();
    else if (pw) copySecret(pw, 'Passwort kopiert');
    else showToast('Kein Passwort');
}

const TOTP_PERIOD = 30; // Sekunden pro Code (RFC 6238, Serverseite nutzt denselben Wert)

// Restlaufzeit des 2FA-Codes. Die Anzeige rechnet gegen einen festen Ablaufzeitpunkt
// statt blind herunterzuzählen – so bleibt sie korrekt, wenn der Timer gedrosselt wird
// oder ein Tick ausfällt. Nachgeladen wird erst, wenn der Code abgelaufen ist, und pro
// Ablauf nur einmal.
function loadDetailTotp(id) {
    const codeEl = $('detailTotp');
    const secsEl = $('detailTotpSecs');
    const barEl  = $('detailTotpBar');
    codeEl.textContent = '…';
    codeEl.dataset.code = '';
    secsEl.textContent = '';

    let deadline  = 0;
    let refetching = false;

    const stillOpen = () => detailState && detailState.id === String(id);

    const render = () => {
        const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        secsEl.textContent = secs + 's';
        if (barEl) {
            barEl.style.width = Math.min(100, Math.round(secs / TOTP_PERIOD * 100)) + '%';
            barEl.classList.toggle('low', secs <= 10);
        }
        return secs;
    };

    const apply = (code, remaining) => {
        codeEl.textContent = code.slice(0, 3) + ' ' + code.slice(3);
        codeEl.dataset.code = code;
        // Der Server liefert die Restsekunden des laufenden Zeitfensters; daraus wird
        // ein Ablaufzeitpunkt, gegen den die Anzeige lokal rechnet.
        deadline = Date.now() + (Number(remaining) > 0 ? Number(remaining) : TOTP_PERIOD) * 1000;
        render();
    };

    const refetch = () => {
        if (refetching) return;
        refetching = true;
        chrome.runtime.sendMessage({ type: 'GET_TOTP', id }, r => {
            refetching = false;
            if (!stillOpen()) return;
            if (r?.code) { apply(r.code, r.remaining); return; }
            // Kein Code mehr (gesperrt oder Verbindung weg) – Anzeige zurücksetzen
            // statt weiter auf einem abgelaufenen Wert stehen zu bleiben.
            closeDetailTimers();
            codeEl.textContent = '—';
            codeEl.dataset.code = '';
            secsEl.textContent = '';
            if (barEl) barEl.style.width = '0%';
        });
    };

    chrome.runtime.sendMessage({ type: 'GET_TOTP', id }, resp => {
        if (!stillOpen()) return;
        if (!resp?.code) { codeEl.textContent = '—'; return; }
        apply(resp.code, resp.remaining);

        if (detailState.totpInterval) clearInterval(detailState.totpInterval);
        detailState.totpInterval = setInterval(() => {
            if (!stillOpen()) return;
            if (render() === 0) refetch();
        }, 1000);
    });
}

// ── Ausfüllen auf der aktiven Seite ───────────────────────────────────────
const FILL_ERRORS = {
    unavailable: 'Auf dieser Seite nicht möglich',
    notready:    'Seite nicht bereit – bitte neu laden',
    nopass:      'Passwort konnte nicht geladen werden',
    nofield:     'Kein Anmeldefeld auf dieser Seite gefunden',
};
function activeTab() {
    return new Promise(r => chrome.tabs.query({ active: true, currentWindow: true }, tabs => r((tabs && tabs[0]) || null)));
}
// Füllt den Eintrag auf der aktiven Seite aus. Das übernimmt der Hintergrunddienst:
// Er prüft die Adresse und schickt das Passwort nur an die Rahmen des Tabs, die es
// bekommen dürfen. Passt die Seite nicht zur hinterlegten Adresse oder ist sie
// unverschlüsselt, geschieht ohne force nichts.
// Ergebnis: 'ok' | 'mismatch' | 'insecure' | 'unavailable' | 'notready' | 'nopass' | 'nofield'.
function fillOnTab(id, force) {
    if (!entryIndex[String(id)]) return Promise.resolve('unavailable');
    return new Promise(resolve => {
        chrome.runtime.sendMessage({ type: 'FILL_TAB', id: String(id), force: !!force }, r => {
            void chrome.runtime.lastError;
            resolve((r && r.result) || 'unavailable');
        });
    });
}
// Knopf im Eintrag. Bei fremder Domain oder unverschlüsselter Seite erscheint eine
// Warnung, und der Knopf verlangt einen zweiten, ausdrücklichen Klick.
let fillForce = false;
function resetFillWarning() {
    fillForce = false;
    $('detailFillWarn').style.display = 'none';
    $('btnDetailFill').classList.remove('warn');
    $('btnDetailFill').textContent = 'Auf dieser Seite ausfüllen';
    $('btnDetailFill').disabled = false;
}
async function fillFromDetail() {
    if (!detailState) return;
    const id = detailState.id;
    const btn = $('btnDetailFill');
    btn.disabled = true;
    const res = await fillOnTab(id, fillForce);
    if (!detailState || detailState.id !== id) return;
    btn.disabled = false;
    if (res === 'ok') { showToast('Ausgefüllt'); setTimeout(() => window.close(), 350); return; }
    if (res === 'mismatch' || res === 'insecure') {
        const tab = await activeTab();
        $('detailFillWarn').textContent = res === 'insecure'
            ? t('Diese Seite ({host}) ist nicht verschlüsselt. Der Eintrag ist für eine https-Adresse hinterlegt; das Passwort ginge im Klartext über die Leitung.', { host: hostOf(tab?.url || '') })
            : t('Diese Seite ({host}) passt nicht zur hinterlegten Adresse des Eintrags.', { host: hostOf(tab?.url || '') });
        $('detailFillWarn').style.display = 'block';
        btn.classList.add('warn');
        btn.textContent = 'Trotzdem hier ausfüllen';
        fillForce = true;
        return;
    }
    if (res === 'nopass') { passwordUnavailable(); return; }
    showToast(FILL_ERRORS[res] || 'Ausfüllen nicht möglich', 3000);
}

// ── Tastatur ──────────────────────────────────────────────────────────────
// Esc geht eine Ebene zurück, statt das Popup zu schließen; im Eintrag kopieren
// U, P und T Benutzername, Passwort und 2FA-Code.
function onGlobalKeydown(e) {
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.key === 'Escape') {
        if (currentView === 'detail') { e.preventDefault(); closeDetail(); }
        else if (currentView === 'edit') {
            e.preventDefault();
            // Eingaben gehen nicht durch einen versehentlichen Tastendruck verloren.
            if (formDirty) showToast('Eingaben nicht gespeichert – „Abbrechen" verwirft sie', 3000);
            else closeNewPanel();
        }
        else if (currentView === 'list' && $('search').value) { e.preventDefault(); $('search').value = ''; onSearch(); }
        return;
    }
    if (currentView !== 'detail' || !detailState) return;
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); closeDetail(); return; }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'u') { if ($('detailUser').dataset.value) { e.preventDefault(); $('btnCopyUser').click(); } }
    else if (k === 'p') { e.preventDefault(); copyDetailPassword(); }
    else if (k === 't') { if ($('fieldTotp').style.display !== 'none') { e.preventDefault(); $('btnCopyTotp').click(); } }
}

// ── Helfer ────────────────────────────────────────────────────────────────
function hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}
// Alles, was aus einem Eintrag kommt, gilt als Geheimnis – Notizen enthalten in
// der Praxis ebenso oft Wiederherstellungscodes wie das Passwortfeld selbst.
function copySecret(text, msg) {
    navigator.clipboard.writeText(text).then(() => {
        showToast(msg);
        chrome.runtime.sendMessage({ type: 'SCHEDULE_CLIP_CLEAR', text });
    }).catch(() => showToast('Fehler'));
}
// Kurze Meldung am unteren Rand; action = { label, fn } ergänzt einen Knopf (z. B. „Rückgängig").
let toastTimer = null;
let toastActionFn = null;
function showToast(msg, ms, action) {
    const t = $('toast');
    $('toastText').textContent = msg;
    toastActionFn = action ? action.fn : null;
    $('toastAction').style.display = action ? '' : 'none';
    $('toastAction').textContent = action ? action.label : '';
    t.classList.toggle('has-action', !!action);
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 1800);
}
function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastActionFn = null;
    $('toast').classList.remove('show', 'has-action');
}
function esc(s)     { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function escAttr(s) { return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

await initI18n();
translateDom();
init();
