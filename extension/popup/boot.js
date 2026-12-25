/*
 * OpenNIT Vault – Popup: Start und Wahl der Instanz.
 */
import { t } from '../lib/i18n.js';
import { S } from './state.js';
import { $, hostOf, setStatus } from './ui.js';
import { showSetup } from './setup.js';
import { showLockScreen } from './lock.js';
import { reload } from './list.js';

/** Trägt die Adresse des Web-Tresors in den Knopf der Fußzeile ein. */
export function linkVault() {
    chrome.storage.local.get(['serverUrl'], cfg => {
        if (cfg.serverUrl) $('btnOpen').href = cfg.serverUrl + '/vault';
    });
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
            const name = (i.name ? i.name + ' · ' : '') + hostOf(i.serverUrl);
            o.value = i.id;
            o.textContent = i.loggedIn ? name : t('{name} (nicht angemeldet)', { name });
            o.selected = i.id === r.active;
            sel.appendChild(o);
        });
    });
}
export function switchInstance() {
    S.switching = true;
    chrome.runtime.sendMessage({ type: 'INSTANCE_SWITCH', id: $('instSelect').value }, () => {
        void chrome.runtime.lastError;
        setTimeout(() => { S.switching = false; }, 500);
        S.allEntries = null; S.pageMatches = []; S.entryIndex = {}; S.healthMap = null; S.targets = null;
        $('hdUser').textContent = '';
        setStatus('offline', t('Nicht verbunden'));
        linkVault();
        boot();
    });
}

// Reihenfolge: Status (App/User/PIN) → Lock prüfen → Liste oder PIN-Schirm.
export function boot() {
    loadInstances();
    chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, resp => {
        void chrome.runtime.lastError;
        // Ohne Adresse oder ohne gültige Anmeldung: Einrichtung direkt hier.
        if (resp?.reason === 'not_configured') { showSetup(); return; }
        if (resp?.ok) {
            S.serverApi = Number(resp.api_version || 0);
            S.deviceKeys = Number(resp.device_keys || 0);
            setStatus('ok', t('Verbunden'));
            // Unter dem Status: angemeldeter Nutzer und – zur Orientierung – die Instanz.
            const parts = [];
            if (resp.user) parts.push(resp.user);
            if (resp.app_name) parts.push(resp.app_name);
            $('hdUser').textContent = parts.join(' · ');
        }
        chrome.runtime.sendMessage({ type: 'GET_LOCK' }, lock => {
            $('btnLock').style.display = lock?.required ? '' : 'none';
            S.pinActive = !!lock?.required;
            if (lock?.required && !lock.unlocked) {
                showLockScreen();
            } else {
                if (resp?.ok) setStatus('ok', S.pinActive ? t('Entsperrt') : t('Verbunden'));
                reload(true);
            }
        });
    });
}
