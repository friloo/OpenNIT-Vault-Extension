/*
 * OpenNIT Vault – Popup: Sperrschirm.
 */
import { t } from '../lib/i18n.js';
import { S, standalone, closeDetailTimers } from './state.js';
import { $, setStatus, showView } from './ui.js';
import { reload } from './list.js';

// keepForm: Das Formular bleibt gefüllt und erscheint nach dem Entsperren wieder.
export function showLockScreen(keepForm) {
    S.resumeForm = !!keepForm;
    closeDetailTimers();
    S.detail = null;
    showView('lock');
    $('lockMsg').textContent = '';
    $('lockPin').value = '';
    // Wohin die PIN geht, steht aus der gespeicherten Adresse da – nicht aus dem Namen,
    // den der Server von sich nennt.
    chrome.storage.local.get(['serverUrl'], c => {
        let host = '';
        try { host = new URL(String(c.serverUrl || '')).host; } catch (e) { /* nicht eingerichtet */ }
        $('lockHost').textContent = host;
    });
    $('lockDevice').style.display = (S.deviceKeys > 0 && S.serverApi >= 3) ? '' : 'none';
    setStatus('locked', t('Gesperrt'));
    setTimeout(() => $('lockPin').focus(), 50);
}
export function submitPin() {
    const pin = $('lockPin').value;
    if ($('lockSubmit').disabled) return;   // Enter während der laufenden Prüfung
    if (!pin) { $('lockMsg').textContent = t('Bitte PIN eingeben.'); return; }
    $('lockSubmit').disabled = true;
    $('lockSubmit').textContent = '…';
    $('lockMsg').textContent = '';
    chrome.runtime.sendMessage({ type: 'DO_UNLOCK', pin }, resp => {
        $('lockSubmit').disabled = false;
        $('lockSubmit').textContent = t('Entsperren');
        if (resp?.ok) {
            $('lockPin').value = '';
            // Im eigenen Fenster war das Entsperren der einzige Zweck: Die Seite
            // zeigt danach von selbst ihre Vorschläge.
            if (standalone) { window.close(); return; }
            setStatus('ok', t('Entsperrt'));
            if (S.resumeForm) {
                S.resumeForm = false;
                showView('edit');
                $('newEntryMsg').textContent = t('Entsperrt. Bitte noch einmal speichern.');
                return;
            }
            reload(true);
        } else {
            const msg = resp?.error || t('PIN falsch.');
            $('lockMsg').textContent = resp?.lockSecs > 0 ? t('{msg} ({secs}s gesperrt)', { msg, secs: resp.lockSecs }) : msg;
            $('lockPin').value = '';
            $('lockPin').focus();
        }
    });
}
/**
 * Der Tresor wurde gesperrt, während dieses Popup offen ist (Frist abgelaufen, anderswo
 * gesperrt): Was geladen war, verschwindet. Nur ein angefangenes Formular bleibt stehen.
 */
export function lockedElsewhere() {
    if (S.locking || S.view === 'lock' || S.view === 'setup') return;
    S.allEntries = null; S.pageMatches = []; S.entryIndex = {}; S.healthMap = null; S.targets = null;
    if (S.view === 'edit' && S.formDirty) { showLockScreen(true); return; }
    location.reload();
}
export function lockNow() {
    S.locking = true;
    chrome.runtime.sendMessage({ type: 'LOCK_NOW' }, r => {
        void chrome.runtime.lastError;
        S.locking = false;
        showLockScreen();
        // Der Server führt die Entsperrung mit. War er nicht erreichbar, läuft sie dort noch.
        if (r && r.server === false) $('lockMsg').textContent = t('Hier gesperrt. Der Server war nicht erreichbar – die Sperre dort wird nachgeholt.');
    });
}
