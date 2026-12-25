/*
 * OpenNIT Vault – Popup: Ersteinrichtung (noch nicht verbunden oder Anmeldung abgelaufen).
 */
import { t } from '../lib/i18n.js';
import { S } from './state.js';
import { $, setStatus, showView } from './ui.js';

export function showSetup() {
    showView('setup');
    setStatus('offline', t('Nicht verbunden'));
    $('hdUser').textContent = '';
    $('setupMsg').textContent = '';
    chrome.storage.local.get(['serverUrl'], cfg => {
        $('setupUrl').value = cfg.serverUrl || '';
        if (cfg.serverUrl) $('setupSub').textContent = t('Du bist nicht angemeldet, oder die Anmeldung ist abgelaufen. Melde dich an, dann stehen deine Zugangsdaten hier bereit.');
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
export function startSetupLogin() {
    const url = normalizeServerUrl($('setupUrl').value);
    if (!url) { $('setupMsg').textContent = t('Bitte die Adresse eintragen.'); $('setupUrl').focus(); return; }
    if (!isSecureServerUrl(url)) {
        $('setupMsg').textContent = t('Bitte eine https://-Adresse verwenden. Sonst würden Zugangsdaten unverschlüsselt übertragen.');
        return;
    }
    $('btnSetupLogin').disabled = true;
    // Eine Anmeldung gilt für genau einen Server: Eine andere Adresse ist eine eigene
    // Instanz, die Zugangsschlüssel der bisherigen gehen nie an den neuen Server.
    S.switching = true;
    chrome.runtime.sendMessage({ type: 'INSTANCE_SET_URL', serverUrl: url, replace: true }, r => {
        void chrome.runtime.lastError;
        if (!r || !r.ok) { $('btnSetupLogin').disabled = false; $('setupMsg').textContent = (r && r.error) || t('Speichern fehlgeschlagen.'); return; }
        // Die Anmeldung öffnet ein eigenes Fenster. Ein Popup schließt sich dabei und
        // verlöre die Antwort, deshalb führt die Einstellungsseite sie aus.
        chrome.tabs.create({ url: chrome.runtime.getURL('options.html?login=1') }, () => window.close());
    });
}
