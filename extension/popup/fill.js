/*
 * OpenNIT Vault – Popup: Ausfüllen auf der aktiven Seite.
 */
import { t } from '../lib/i18n.js';
import { S } from './state.js';
import { activeTab, showToast } from './ui.js';
import { showLockScreen } from './lock.js';

/** Meldung zu einem Ergebnis von fillOnTab, das kein Erfolg und keine Warnung ist. */
export function fillErrorText(res) {
    const texts = {
        unavailable: t('Auf dieser Seite nicht möglich'),
        notready:    t('Seite nicht bereit – bitte neu laden'),
        nopass:      t('Passwort konnte nicht geladen werden'),
        nofield:     t('Kein Anmeldefeld auf dieser Seite gefunden'),
    };
    return texts[res] || t('Ausfüllen nicht möglich');
}

// Füllt den Eintrag auf der aktiven Seite aus. Das übernimmt der Hintergrunddienst:
// Er prüft die Adresse und schickt das Passwort nur an die Rahmen des Tabs, die es
// bekommen dürfen. Passt die Seite nicht zur hinterlegten Adresse oder ist sie
// unverschlüsselt, geschieht ohne force nichts.
// Ergebnis: 'ok' | 'mismatch' | 'insecure' | 'unavailable' | 'notready' | 'nopass' | 'nofield'.
// Das Popup nennt den Tab, dessen Treffer es zeigt, und – bei einer bestätigten Warnung –
// die Adresse, für die sie erschien. Lädt der Tab inzwischen etwas anderes, gilt die
// Bestätigung dort nicht.
const warnedFor = {};
/** @return {Promise<string>} */
export async function fillOnTab(id, force) {
    if (!S.entryIndex[String(id)]) return 'unavailable';
    const tab = await activeTab();
    const url = (tab && tab.url) || '';
    const msg = { type: 'FILL_TAB', id: String(id), force: !!force, tabId: tab ? tab.id : undefined, url: force ? (warnedFor[String(id)] || url) : url };
    return new Promise(resolve => {
        chrome.runtime.sendMessage(msg, r => {
            void chrome.runtime.lastError;
            const res = (r && r.result) || 'unavailable';
            if (res === 'mismatch' || res === 'insecure') warnedFor[String(id)] = url;
            resolve(res);
        });
    });
}

// Passwort nicht abrufbar: bei gesperrtem Tresor zur PIN, sonst ein Hinweis.
export function passwordUnavailable() {
    chrome.runtime.sendMessage({ type: 'GET_LOCK' }, l => {
        void chrome.runtime.lastError;
        if (l?.required && !l.unlocked) showLockScreen();
        else showToast(fillErrorText('nopass'), 3000);
    });
}
