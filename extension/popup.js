/*
 * OpenNIT Vault – Popup
 *
 * Einstieg: verdrahtet die Knöpfe und startet. Die Teile liegen in popup/:
 *   state         gemeinsamer Zustand (S)
 *   ui            Helfer für die Oberfläche: Elemente, Ansichten, Meldungen, Kopieren
 *   boot          Start, Wahl der Instanz
 *   setup         Ersteinrichtung
 *   lock          Sperrschirm
 *   list          Liste, Suche, Tastatur-Auswahl
 *   detail        geöffneter Eintrag
 *   detail-extra  2FA-Code, Ablaufdatum, Zusatzfelder, Passkeys im Eintrag
 *   form          Eintrag anlegen und bearbeiten
 *   fill          Ausfüllen auf der aktiven Seite
 *
 * Sperrschirm, Liste und Eintrag rufen einander auf (entsperren → laden → gesperrt …);
 * die Module importieren sich deshalb gegenseitig. Das ist unbedenklich, weil keines
 * beim Laden etwas aus einem anderen aufruft.
 */
import { initI18n, t, translateDom } from './lib/i18n.js';
import { S, standalone } from './popup/state.js';
import { $, copySecret, openOptions, runToastAction, showToast } from './popup/ui.js';
import { boot, linkVault, switchInstance } from './popup/boot.js';
import { startSetupLogin } from './popup/setup.js';
import { lockNow, lockedElsewhere, submitPin } from './popup/lock.js';
import { onListKeydown, onSearch } from './popup/list.js';
import { closeDetail, copyDetailPassword, deleteCurrentEntry, fillFromDetail, saveMatchMode, toggleDetailFavorite, toggleRevealPass } from './popup/detail.js';
import { addEmptyField, closeNewPanel, generatePassword, loadEditFields, openEditPanel, openNewPanel, saveNewEntry, toggleRevealNewPw } from './popup/form.js';

// Wechselt die aktive Instanz von anderswo (Einstellungen, anderes Fenster), während
// dieses Popup offen ist, zeigt es Einträge der vorigen Instanz. Eine Nummer daraus
// würde bei der neuen einen anderen Eintrag treffen – deshalb lädt das Popup neu.
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || S.switching) return;
    const c = changes.activeInstance || changes.serverUrl;
    if (c && c.oldValue !== undefined && c.newValue !== c.oldValue) location.reload();
});

// Ein Popup, das offen bleibt (vor allem als eigenes Fenster), darf eine Sperre nicht
// überdauern: Verschwindet die Entsperrung oder läuft ihre Frist ab, wird alles verworfen.
let expiryTimer = null;
function watchUnlock(u) {
    clearTimeout(expiryTimer);
    if (u && u.until) expiryTimer = setTimeout(lockedElsewhere, Math.max(0, u.until - Date.now()) + 300);
}
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session' || !changes.unlock) return;
    watchUnlock(changes.unlock.newValue);
    if (changes.unlock.oldValue && !changes.unlock.newValue) lockedElsewhere();
});
chrome.storage.session.get(['unlock']).then(c => watchUnlock(c.unlock)).catch(() => {});

function init() {
    linkVault();

    $('search').addEventListener('input', onSearch);
    $('search').addEventListener('keydown', onListKeydown);
    $('btnOptions').addEventListener('click', openOptions);
    $('btnLockOptions').addEventListener('click', openOptions);
    $('btnSetupOptions').addEventListener('click', openOptions);
    $('btnSetupLogin').addEventListener('click', startSetupLogin);
    $('setupUrl').addEventListener('keydown', e => { if (e.key === 'Enter') startSetupLogin(); });
    $('toastAction').addEventListener('click', runToastAction);
    document.addEventListener('keydown', onGlobalKeydown);
    if (standalone) document.body.classList.add('standalone');

    // Anlegen / Bearbeiten
    $('btnNew').addEventListener('click', openNewPanel);
    $('btnCloseNew').addEventListener('click', closeNewPanel);
    $('btnSaveNew').addEventListener('click', saveNewEntry);
    $('btnGenPw').addEventListener('click', generatePassword);
    $('btnRevealNewPw').addEventListener('click', toggleRevealNewPw);
    $('btnAddField').addEventListener('click', addEmptyField);
    $('btnLoadEditFields').addEventListener('click', loadEditFields);
    $('newEntryPanel').addEventListener('input', () => { S.formDirty = true; });

    // Eintrag
    $('btnDetailBack').addEventListener('click', closeDetail);
    $('btnCopyUser').addEventListener('click', () => copySecret($('detailUser').dataset.value || '', t('Benutzername kopiert')));
    $('btnRevealPass').addEventListener('click', toggleRevealPass);
    $('btnCopyPass').addEventListener('click', copyDetailPassword);
    $('btnCopyTotp').addEventListener('click', () => { const c = $('detailTotp').dataset.code || ''; if (c) copySecret(c, t('TOTP kopiert')); });
    $('btnCopyNotes').addEventListener('click', () => copySecret($('detailNotes').dataset.value || '', t('Notiz kopiert')));
    $('btnDetailFill').addEventListener('click', fillFromDetail);
    $('btnDetailEdit').addEventListener('click', openEditPanel);
    $('btnDetailFav').addEventListener('click', toggleDetailFavorite);
    $('btnDetailDelete').addEventListener('click', deleteCurrentEntry);
    $('detailMatch').addEventListener('change', saveMatchMode);
    $('instSelect').addEventListener('change', switchInstance);

    // Sperrschirm
    $('lockSubmit').addEventListener('click', submitPin);
    $('lockPin').addEventListener('keydown', e => { if (e.key === 'Enter') submitPin(); });
    $('btnLock').addEventListener('click', lockNow);
    $('lockDevice').addEventListener('click', () => {
        // WebAuthn braucht ein eigenes Fenster; das Popup schließt sich dabei.
        chrome.runtime.sendMessage({ type: 'OPEN_UNLOCK_WINDOW' }, () => window.close());
    });

    boot();
}

// ── Tastatur ──────────────────────────────────────────────────────────────
// Esc geht eine Ebene zurück, statt das Popup zu schließen; im Eintrag kopieren
// U, P und T Benutzername, Passwort und 2FA-Code.
function onGlobalKeydown(e) {
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.key === 'Escape') {
        if (S.view === 'detail') { e.preventDefault(); closeDetail(); }
        else if (S.view === 'edit') {
            e.preventDefault();
            // Eingaben gehen nicht durch einen versehentlichen Tastendruck verloren.
            if (S.formDirty) showToast(t('Eingaben nicht gespeichert – „Abbrechen" verwirft sie'), 3000);
            else closeNewPanel();
        }
        else if (S.view === 'list' && $('search').value) { e.preventDefault(); $('search').value = ''; onSearch(); }
        return;
    }
    if (S.view !== 'detail' || !S.detail) return;
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); closeDetail(); return; }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'u') { if ($('detailUser').dataset.value) { e.preventDefault(); $('btnCopyUser').click(); } }
    else if (k === 'p') { e.preventDefault(); copyDetailPassword(); }
    else if (k === 't') { if ($('fieldTotp').style.display !== 'none') { e.preventDefault(); $('btnCopyTotp').click(); } }
}

await initI18n();
translateDom();
init();
