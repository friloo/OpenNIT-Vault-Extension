/*
 * Zwischenablage. Geschrieben wird über ein Offscreen-Dokument: Das geht auch
 * dann, wenn die Webseite selbst keinen Zugriff hat (kein HTTPS, keine frische
 * Nutzereingabe). Nach kurzer Zeit wird der Inhalt wieder entfernt.
 */
import { local } from './store.js';
import { t } from '../lib/i18n.js';

/** @return {Promise<boolean>} ob der Text wirklich in der Zwischenablage liegt */
export async function writeClipboard(text) {
    try {
        if (!chrome.offscreen) return false;
        const has = chrome.offscreen.hasDocument ? await chrome.offscreen.hasDocument() : false;
        if (!has) {
            await chrome.offscreen.createDocument({
                url: 'offscreen.html', reasons: [/** @type {any} */ ('CLIPBOARD')],
                justification: t('Zugangsdaten in die Zwischenablage legen und nach kurzer Zeit wieder entfernen.'),
            });
        }
        const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'CLIP_WRITE', text: text || '' });
        return !!(r && r.ok);
    } catch (e) { return false; }
}
export async function scheduleClipClear() {
    const cfg = await local.get(['clipClear']);
    if (cfg.clipClear === false) return;
    chrome.alarms.create('clipClear', { delayInMinutes: 0.5 });
}
/** Legt ein Geheimnis in die Zwischenablage und merkt das Leeren vor. @return {Promise<boolean>} */
export async function copySecret(text) {
    const ok = await writeClipboard(text);
    if (ok) await scheduleClipClear();
    return ok;
}
export async function clearClipboard() { await writeClipboard(''); }
