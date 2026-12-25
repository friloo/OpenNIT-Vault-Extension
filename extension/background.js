/*
 * OpenNIT Vault – Hintergrunddienst (Service Worker).
 *
 * Hier laufen alle Aufrufe an den OpenNIT-Server zusammen. Die Teile liegen in bg/:
 *   api        Zugang zum Server, Stand der Schnittstelle
 *   instances  mehrere OpenNIT-Instanzen
 *   lock       Sperre des Tresors
 *   entries    Einträge, Zuordnung zur Seite, Lesen und Schreiben
 *   fill       Ausfüllen einer Seite
 *   totp       2FA-Code für den nächsten Schritt
 *   passkeys   Passkeys
 *   captures   „Passwort speichern?"
 *   inpage     Elemente auf der Webseite (Rahmen der Erweiterung)
 *   ui         Zähler am Symbol, Kontextmenü
 *   messages   Tabelle der Nachrichten und wer sie senden darf
 */
import { initI18n, onLangChange } from './lib/i18n.js';
import { listen } from './bg/messages.js';
import { initUi, openVault } from './bg/ui.js';
import { expireCaches } from './bg/entries.js';
import { clearClipboard } from './bg/clipboard.js';
import { dropPendingFills, fillFromShortcut } from './bg/fill.js';
import { dropCapture } from './bg/captures.js';
import { dropArmedTotp } from './bg/totp.js';
import { EXPIRE_ALARM, RETRY_ALARM, onUnlockExpired, retryPendingLock, syncLockAtStart, lockIfSticky } from './bg/lock.js';
import { closeViewsOfTab } from './bg/inpage.js';

const ready = initI18n().catch(() => {});
onLangChange(() => {});
listen(ready);
initUi(ready);
// Nach einem Neustart des Browsers: beim Server sperren, was dort noch offen ist.
syncLockAtStart().catch(() => {});

chrome.tabs.onRemoved.addListener(tabId => {
    dropPendingFills(tabId);
    dropCapture(tabId).catch(() => {});
    dropArmedTotp(tabId).catch(() => {});
    closeViewsOfTab(tabId).catch(() => {});
});

chrome.windows.onRemoved.addListener(async () => {
    const left = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => null);
    if (left && !left.length) await lockIfSticky().catch(() => {});
});

if (chrome.commands && chrome.commands.onCommand) {
    chrome.commands.onCommand.addListener(async cmd => {
        if (cmd !== 'fill-login') return;
        // Genau ein passender Eintrag → sofort ausfüllen; sonst (oder gesperrt) das Popup.
        if (!(await fillFromShortcut())) await openVault();
    });
}

// Reste früherer Versionen entfernen: den von Hand eingetragenen API-Token und
// Aufträge, die damals auf der Platte lagen.
chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.remove(['apiToken', '__pendingFill', '__armedTotp']);
});

// Zwischenspeicher alle fünf Minuten leeren; Zwischenablage nach Ablauf der Frist.
chrome.alarms.create('clearCache', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener(async alarm => {
    if (alarm.name === EXPIRE_ALARM) await onUnlockExpired();
    if (alarm.name === RETRY_ALARM) await retryPendingLock();
    if (alarm.name === 'clearCache') expireCaches();
    if (alarm.name === 'clipClear') await clearClipboard();
});
