/*
 * Nachrichten an den Hintergrunddienst.
 *
 * Jede Nachricht steht in der Tabelle unten – mit der Angabe, wer sie senden darf:
 *   page   Inhaltsskripte. Sie laufen im Prozess der Webseite und gelten als nicht
 *          vertrauenswürdig; verlassen kann man sich nur auf `sender.url`,
 *          `sender.tab` und `sender.frameId`, die der Browser setzt.
 *   frame  der Rahmen der Erweiterung auf einer Webseite (inpage.html). Eigener
 *          Code, aber auf einer fremden Seite: Er darf nur, was seine Ansicht braucht.
 *   Popup, Einstellungen und das Entsperr-Fenster dürfen alles.
 * Eine neue Nachricht ohne diese Angabe gibt es nicht: Der Test prüft die Tabelle.
 */
import { checkStatus, apiVersion, postOpts, formBody, ERR } from './api.js';
import { listInstances, switchInstance, setInstanceUrl, storeLogin, logoutInstance, removeInstance } from './instances.js';
import { lockState, doUnlock, lockNow, retryPendingLock, unlockDeviceBegin, unlockDevice } from './lock.js';
import {
    fetchEntries, matching, hostKnown, createEntry, updateEntry, deleteEntry, restoreEntry, fetchPassword, fetchTotp, fetchFavicon,
    apiCall, getTargets, getHealth, toggleFavorite, deletePasskey, getMatchMode, setMatchMode, entryById, insecureFor,
} from './entries.js';
import { armTotp, totpGrant, armedTotpCode } from './totp.js';
import { setPendingCapture } from './captures.js';
import { fillTab, takePendingFill, probeReply } from './fill.js';
import { scheduleClipClear } from './clipboard.js';
import { openFromPage, openCapture, closeFromPage, hello, sizeFromFrame, faviconForFrame, actFromFrame, copyAndShowTotp } from './inpage.js';
import { emit, session } from './store.js';
import { t } from '../lib/i18n.js';

const OWN = 'chrome-extension://' + chrome.runtime.id + '/';

/**
 * Wer sendet? Entschieden wird nach dem, was der Browser über den Absender meldet.
 * @param {chrome.runtime.MessageSender} sender
 * @return {'ext'|'frame'|'page'|'none'}
 */
export function senderKind(sender) {
    if (!sender || sender.id !== chrome.runtime.id) return 'none';
    const url = String(sender.url || '');
    if (url.startsWith(OWN)) {
        // inpage.html ist für Webseiten ladbar und zählt deshalb nie als Popup.
        if (url.slice(OWN.length).split(/[?#]/)[0] === 'inpage.html') return sender.tab ? 'frame' : 'none';
        return 'ext';
    }
    return sender.tab ? 'page' : 'none';
}

const ext = run => ({ page: false, frame: false, run });

/** @type {Object<string, {page: boolean, frame: boolean, run: (msg: any, sender: chrome.runtime.MessageSender) => any}>} */
export const MESSAGES = {
    // ── Popup, Einstellungen, Entsperr-Fenster ──
    GET_ENTRIES: ext(async msg => { const r = await fetchEntries(msg.force); return { entries: r.entries, locked: r.locked }; }),
    GET_MATCHING_ENTRIES: ext(async msg => {
        const r = await fetchEntries();
        return { entries: await matching(r.entries || [], msg.url), locked: r.locked, known: r.locked ? await hostKnown(msg.url) : null };
    }),
    CREATE_ENTRY: ext(msg => createEntry(msg.entry || {})),
    UPDATE_ENTRY: ext(msg => updateEntry(msg.id, msg.entry || {})),
    DELETE_ENTRY: ext(msg => deleteEntry(msg.id)),
    RESTORE_ENTRY: ext(msg => restoreEntry(msg.id)),
    GET_PASSWORD: ext(async msg => ({ password: await fetchPassword(msg.id) })),
    GET_TOTP: ext(msg => fetchTotp(msg.id)),
    ARM_TOTP: ext(async msg => { await armTotp(msg.tabId, msg.id); return { ok: true }; }),
    GET_FAVICON: { page: false, frame: true, run: async (msg, sender) => (senderKind(sender) === 'frame' ? faviconForFrame(msg, sender) : { dataUrl: await fetchFavicon(msg.id) }) },
    GET_LOCK: ext(() => lockState()),
    DO_UNLOCK: ext(msg => doUnlock(msg.pin || '')),
    LOCK_NOW: ext(async () => ({ ok: true, server: await lockNow() })),
    SCHEDULE_CLIP_CLEAR: ext(async () => { await scheduleClipClear(); return { ok: true }; }),
    CHECK_STATUS: ext(async () => { await retryPendingLock().catch(() => {}); return checkStatus(); }),
    GET_TARGETS: ext(() => getTargets()),
    GET_FIELDS: ext(msg => apiCall(`/api/vault/extension/entries/${msg.id}/fields`)),
    GET_HEALTH: ext(() => getHealth()),
    GET_ENTRY_PASSKEYS: ext(msg => apiCall(`/api/vault/extension/entries/${msg.id}/passkeys`)),
    PASSKEY_DELETE: ext(msg => deletePasskey(msg.id)),
    TOGGLE_FAVORITE: ext(msg => toggleFavorite(msg.id)),
    GET_MATCH_MODE: ext(async msg => ({ ok: true, mode: await getMatchMode(msg.id) })),
    SET_MATCH_MODE: ext(msg => setMatchMode(msg.id, msg.mode)),
    FILL_TAB: ext(async msg => {
        // Das Popup nennt den Tab, dessen Treffer es zeigt. Ausgefüllt wird nur dort, und nur
        // solange er im Vordergrund ist.
        let tab = null;
        if (Number.isInteger(msg.tabId)) {
            tab = await chrome.tabs.get(msg.tabId).catch(() => null);
            if (tab && !tab.active) tab = null;
        } else {
            [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        }
        return { result: await fillTab(tab, msg.id, { force: !!msg.force, expectUrl: typeof msg.url === 'string' ? msg.url : '' }) };
    }),
    // Passt der Eintrag zur Seite im Vordergrund – und ist sie verschlüsselt?
    CHECK_FILL: ext(async msg => {
        const e = await entryById(msg.id);
        return { insecure: !!e && await insecureFor(e, msg.url || '') };
    }),
    DEVICE_KEYS: ext(() => apiCall('/api/vault/extension/device-keys')),
    // Server ab Stand 5 verlangen hier die PIN: Ein entsperrter Browser allein soll kein Gerät hinterlegen können.
    DEVICE_KEY_BEGIN: ext(msg => apiCall('/api/vault/extension/device-keys/register/begin', postOpts(formBody({ pin: String(msg.pin || '').slice(0, 64) })))),
    DEVICE_KEY_COMPLETE: ext(msg => apiCall('/api/vault/extension/device-keys/register/complete', postOpts(formBody(msg.data || {})))),
    DEVICE_KEY_DELETE: ext(msg => apiCall(`/api/vault/extension/device-keys/${msg.id}/delete`, postOpts(''))),
    UNLOCK_DEVICE_BEGIN: ext(() => unlockDeviceBegin()),
    UNLOCK_DEVICE: ext(msg => unlockDevice(msg.assertion)),
    OPEN_UNLOCK_WINDOW: ext(async () => {
        await chrome.windows.create({ url: chrome.runtime.getURL('unlock.html'), type: 'popup', width: 400, height: 360 }).catch(() => {});
        return { ok: true };
    }),
    CLEAR_CACHE: ext(async () => {
        await session.remove(['apiVersion', 'appName', 'knownHosts', 'armedTotp', 'pendingCaptures', 'inpageViews']);
        emit('reset');
        return { ok: true };
    }),
    INSTANCES: ext(() => listInstances()),
    INSTANCE_SWITCH: ext(msg => switchInstance(msg.id, lockNow)),
    INSTANCE_SET_URL: ext(msg => setInstanceUrl(msg.serverUrl, { replace: !!msg.replace }, lockNow)),
    INSTANCE_LOGIN: ext(msg => storeLogin(msg.serverUrl, msg.tokens, lockNow)),
    INSTANCE_LOGOUT: ext(msg => logoutInstance(msg.id)),
    INSTANCE_REMOVE: ext(msg => removeInstance(msg.id)),

    // ── Inhaltsskripte der Webseite ──
    GET_API_VERSION: { page: true, frame: true, run: async () => ({ apiVersion: await apiVersion() }) },
    INPAGE_OPEN: { page: true, frame: false, run: (msg, sender) => openFromPage(msg, sender) },
    INPAGE_CLOSE: { page: true, frame: false, run: (msg, sender) => closeFromPage(msg, sender) },
    PROBE_REPLY: { page: true, frame: false, run: (msg, sender) => { probeReply(msg, sender); return { ok: true }; } },
    TAKE_PENDING_FILL: { page: true, frame: false, run: async (msg, sender) => ({ fill: await takePendingFill(sender) }) },
    SET_PENDING_CAPTURE: { page: true, frame: false, run: async (msg, sender) => { await setPendingCapture(sender, msg.data); return { ok: true }; } },
    TAKE_PENDING_CAPTURE: { page: true, frame: false, run: (msg, sender) => openCapture(sender) },
    // Nach dem Ausfüllen: 2FA-Code kopieren und anzeigen. In die Seite kommt er nur,
    // wenn dort ein 2FA-Feld steht, in das er geschrieben wird.
    TOTP_AFTER_FILL: { page: true, frame: false, run: async (msg, sender) => {
        const grant = await totpGrant(msg.id, sender);
        if (!grant) return { ok: false };
        const code = await fetchTotp(msg.id);
        if (!code) return { ok: false };
        await copyAndShowTotp(sender.tab.id, code);
        // Ins Feld darf der Code nur auf einer Seite, zu deren Adresse der Eintrag gehört.
        return (msg.fill && grant === 'match') ? { ok: true, code: code.code } : { ok: true };
    } },
    // Ein 2FA-Feld ist aufgetaucht: den Code des vorgemerkten Eintrags bereitlegen.
    TOTP_FOR_FIELD: { page: true, frame: false, run: async (msg, sender) => {
        if (!sender.tab) return { ok: false };
        const code = await armedTotpCode(sender);
        if (!code) return { ok: false };
        await copyAndShowTotp(sender.tab.id, code);
        return { ok: true };
    } },

    // ── Rahmen der Erweiterung auf der Webseite ──
    INPAGE_HELLO: { page: false, frame: true, run: (msg, sender) => hello(msg, sender) },
    INPAGE_SIZE: { page: false, frame: true, run: (msg, sender) => sizeFromFrame(msg, sender) },
    INPAGE_ACT: { page: false, frame: true, run: (msg, sender) => actFromFrame(msg, sender) },
};

/**
 * @param {Promise<any>} ready  läuft, bis die Sprache geladen ist
 */
export function listen(ready) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || msg.target === 'offscreen' || typeof msg.type !== 'string') return;
        const h = Object.prototype.hasOwnProperty.call(MESSAGES, msg.type) ? MESSAGES[msg.type] : null;
        const who = senderKind(sender);
        if (who !== 'ext') {
            if (who === 'none' || !h || !h[who]) { sendResponse(ERR.denied()); return; }
        }
        if (!h) return;
        Promise.resolve(ready).then(() => h.run(msg, sender)).then(sendResponse, () => sendResponse({ ok: false, error: t('Interner Fehler.') }));
        return true;
    });
}
