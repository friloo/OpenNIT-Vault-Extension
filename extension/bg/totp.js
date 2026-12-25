/*
 * 2FA-Code für den nächsten Schritt.
 *
 * Nach dem Ausfüllen eines Eintrags mit 2FA bleibt er für diesen Tab kurz
 * vorgemerkt: Taucht dort ein 2FA-Feld auf, auch auf einer Folgeseite, liegt ein
 * frischer Code bereit. Die Vormerkung gilt nur für den Tab der Anmeldung und
 * liegt im Sitzungsspeicher (nur Arbeitsspeicher).
 */
import { local, session } from './store.js';
import { entryMatchesSender, fetchTotp } from './entries.js';

const TOTP_ARM_TTL = 5 * 60 * 1000;

async function armedTotps() {
    const sess = await session.get(['armedTotp']);
    const all = (sess.armedTotp && typeof sess.armedTotp === 'object') ? sess.armedTotp : {};
    Object.keys(all).forEach(k => { if (Date.now() - all[k].ts > TOTP_ARM_TTL) delete all[k]; });
    return all;
}
/** @param {number} tabId @param {string|number} entryId @param {boolean} [ownOnly] aus einem eingebetteten Rahmen heraus */
export async function armTotp(tabId, entryId, ownOnly) {
    if (tabId == null || entryId == null) return;
    const all = await armedTotps();
    all[tabId] = { id: String(entryId), ts: Date.now(), ownOnly: !!ownOnly };
    await session.set({ armedTotp: all });
}
// Wurde in einem eingebetteten Rahmen ausgefüllt (ownOnly), bekommt die umgebende
// Seite den Code nicht: Sie könnte den Rahmen nur eingebunden haben, um ihn abzugreifen.
async function armedTotpFor(tabId, forOtherHost) {
    if (tabId == null) return null;
    const a = (await armedTotps())[tabId];
    if (!a || (forOtherHost && a.ownOnly)) return null;
    return a.id;
}
/**
 * Darf diese Seite etwas mit dem 2FA-Code des Eintrags anfangen?
 *
 * Voraussetzung ist immer, dass der Nutzer den Eintrag in diesem Tab gerade selbst
 * ausgefüllt hat (Vormerkung). Ohne das gibt es nichts – auch nicht für eine Seite,
 * zu deren Adresse der Eintrag gehört.
 *   'match'  die Adresse der Seite gehört zum Eintrag: Der Code darf ins Feld.
 *   'tab'    Hauptseite auf einem anderen Host (der zweite Schritt liegt oft woanders):
 *            Der Code kommt nur in die Zwischenablage, nie an die Seite.
 *   null     nichts.
 * @return {Promise<'match'|'tab'|null>}
 */
export async function totpGrant(entryId, sender) {
    if (!sender.tab) return null;
    const id = String(entryId);
    if ((await armedTotpFor(sender.tab.id, false)) !== id) return null;
    // „Nie vorschlagen" betrifft nur die Vorschläge, nicht, was der Nutzer selbst ausgefüllt hat.
    if (await entryMatchesSender(id, sender, { ignoreNever: true })) return 'match';
    if (sender.frameId) return null;
    return (await armedTotpFor(sender.tab.id, true)) === id ? 'tab' : null;
}
/** Code des für diesen Tab vorgemerkten Eintrags, wenn das Bereitlegen eingeschaltet ist. */
export async function armedTotpCode(sender) {
    const cfg = await local.get(['totpAutoCopy']);
    if (cfg.totpAutoCopy === false) return null;
    const id = await armedTotpFor(sender.tab && sender.tab.id, false);
    if (!id) return null;
    if (!(await totpGrant(id, sender))) return null;
    return fetchTotp(id);
}
export async function dropArmedTotp(tabId) {
    const all = await armedTotps();
    if (all[tabId]) { delete all[tabId]; await session.set({ armedTotp: all }); }
}
