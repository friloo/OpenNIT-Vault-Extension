/*
 * Beim Anmelden erfasste Zugangsdaten („Passwort speichern?").
 *
 * Das Passwort bleibt bis zur Entscheidung im Sitzungsspeicher der Erweiterung: nur
 * Arbeitsspeicher, je Tab, mit kurzer Verfallszeit. Dort übersteht es, dass der
 * Browser den Worker nach 30 Sekunden Ruhe beendet, während der Hinweis noch offen
 * ist. Der Hinweis selbst liegt in einem Rahmen der Erweiterung; die Webseite
 * erfährt weder, was angeboten wird, noch kann sie darüber entscheiden.
 */
import { local, session } from './store.js';
import { apiVersion, formBody, postOpts } from './api.js';
import { isUnlocked } from './lock.js';
import { fetchEntries, matching, apiCall, getTargets, createEntry, updatePassword, wasUsed } from './entries.js';
import * as VaultUrl from '../lib/urlmatch.js';
import { t } from '../lib/i18n.js';

const CAPTURE_TTL = 90 * 1000;

async function neverSaveHosts() {
    const c = await local.get(['neverSaveHosts']);
    return Array.isArray(c.neverSaveHosts) ? c.neverSaveHosts : [];
}
async function captures() {
    const sess = await session.get(['pendingCaptures']);
    const all = (sess.pendingCaptures && typeof sess.pendingCaptures === 'object') ? sess.pendingCaptures : {};
    Object.keys(all).forEach(k => { if (Date.now() - all[k].ts > CAPTURE_TTL) delete all[k]; });
    return all;
}
async function putCapture(tabId, c) {
    const all = await captures();
    if (c) all[tabId] = c; else delete all[tabId];
    await session.set({ pendingCaptures: all });
}
export function dropCapture(tabId) { return putCapture(tabId, null); }

// Nur die Hauptseite erfasst Anmeldungen. Host und Adresse kommen vom Browser
// (`sender.url`), nicht aus der Nachricht.
function captureSender(sender) {
    if (!sender || !sender.tab || sender.tab.id == null || sender.frameId) return null;
    try {
        const u = new URL(sender.url || '');
        if (!/^https?:$/.test(u.protocol)) return null;
        return { tabId: sender.tab.id, host: VaultUrl.host(u.href), origin: u.origin, url: u.href };
    } catch (e) { return null; }
}
// Eine Seite könnte mit erfundenen Anmeldungen ausprobieren, welche Benutzernamen im
// Tresor stehen: Der Hinweis erscheint nur bei bekanntem Benutzernamen und anderem
// Passwort. Deshalb zählt der Hintergrunddienst mit, wie oft er je Host eine neue
// Anmeldung bewertet. Echte Anmeldungen sind selten; mehr wird nicht bewertet.
const CAPTURE_WINDOW = 10 * 60 * 1000, CAPTURE_MAX = 8;
async function captureAllowed(host) {
    const now = Date.now();
    const sess = await session.get(['captureTimes']);
    const all = (sess.captureTimes && typeof sess.captureTimes === 'object') ? sess.captureTimes : {};
    Object.keys(all).forEach(h => {
        all[h] = (Array.isArray(all[h]) ? all[h] : []).filter(ts => now - ts < CAPTURE_WINDOW);
        if (!all[h].length) delete all[h];
    });
    const times = all[host] || [];
    const ok = times.length < CAPTURE_MAX;
    if (ok) { times.push(now); all[host] = times; }
    await session.set({ captureTimes: all });
    return ok;
}
// Länger ist kein Passwort; die Grenze hält den Sitzungsspeicher frei.
const PW_MAX = 1024;
export async function setPendingCapture(sender, data) {
    const from = captureSender(sender);
    if (!from || !data || !data.pw) return;
    await putCapture(from.tabId, { ts: Date.now(), host: from.host, origin: from.origin, url: from.url, user: String(data.user || '').slice(0, 300), pw: String(data.pw).slice(0, PW_MAX) });
}

/**
 * Bewertet den Auftrag eines Tabs: nichts zu tun, speichern oder aktualisieren.
 * Das Ergebnis wird am Auftrag vermerkt; die spätere Entscheidung kann nur dieses
 * Angebot annehmen, nicht ein anderes wählen.
 * @return {Promise<null|{kind: string, host: string, user: string, entry?: any, targets?: any}>}
 */
export async function evaluateCapture(sender) {
    const from = captureSender(sender);
    if (!from) return null;
    const tabId = from.tabId;
    const c = (await captures())[tabId];
    if (!c) return null;
    const drop = async () => { await putCapture(tabId, null); return null; };
    if ((await neverSaveHosts()).includes(c.host)) return drop();
    if (!(await isUnlocked())) return drop();
    const r = await fetchEntries();
    if (!r.entries) return drop();
    // Eine neue Anmeldung wird nur begrenzt oft bewertet (siehe captureAllowed).
    if (!c.offer && !(await captureAllowed(c.host))) return drop();

    // Mit dem ersten Angebot steht der Hinweis (60 s). Die Frist läuft dann einmal neu,
    // egal wie lange die Seite geladen hat; spätere Abfragen verlängern sie nicht.
    const shownAt = c.offer ? c.ts : Date.now();
    const found = await matching(r.entries, c.url, { ignoreNever: true });
    if (found.length) {
        // Für diese Seite gibt es bereits einen Zugang im Tresor – „Speichern" wird
        // dann nie vorgeschlagen. Einzig ein geändertes Passwort zum selben
        // Benutzernamen führt zu „Aktualisieren"; das ist nur mit Server ≥ 2 prüfbar.
        const user = String(c.user || '').trim().toLowerCase();
        const known = user ? found.filter(e => String(e.username || '').trim().toLowerCase() === user) : [];
        // Zum Vergleich geht das getippte Passwort an den Server. Das geschieht nur für
        // Einträge, deren Passwort in diesem Browser schon benutzt wurde (siehe markUsed).
        const sameUser = [];
        for (const e of known) { if (await wasUsed(e.id, c.host)) sameUser.push(e); }
        if (!sameUser.length || (await apiVersion()) < 2) return drop();
        for (const e of sameUser) {
            const chk = await apiCall(`/api/vault/extension/entries/${e.id}/password/check`, postOpts(formBody({ password: c.pw })));
            if (!chk.ok || chk.match) return drop();
        }
        const target = sameUser.find(e => e.can_write !== false);
        if (!target) return drop();
        await putCapture(tabId, Object.assign({}, c, { ts: shownAt, offer: { kind: 'update', entryId: target.id } }));
        return { kind: 'update', host: c.host, user: c.user, entry: { id: target.id, title: target.title } };
    }
    const targets = (await apiVersion()) >= 2 ? await getTargets() : null;
    await putCapture(tabId, Object.assign({}, c, { ts: shownAt, offer: { kind: 'save' } }));
    return { kind: 'save', host: c.host, user: c.user, targets: targets && targets.ok ? targets : null };
}

/**
 * Entscheidung aus dem Hinweis. Beim Speichern dürfen Titel und Benutzername
 * angepasst sein; Passwort und Adresse stammen immer aus der erfassten Anmeldung.
 * @param {number} tabId
 * @param {any} d  action: save | update | never | dismiss
 * @param {string} [host]  Seite der Anmeldung, falls der Auftrag schon verfallen ist
 */
export async function decideCapture(tabId, d, host) {
    const c = (await captures())[tabId];
    await putCapture(tabId, null);
    if (!d || d.action === 'dismiss') return { ok: true };
    if (d.action === 'never') {
        const hosts = await neverSaveHosts();
        const h = c ? c.host : host;
        if (h && !hosts.includes(h)) hosts.push(h);
        await local.set({ neverSaveHosts: hosts });
        return { ok: true };
    }
    if (!c || !c.offer) return { ok: false, error: t('Abgelaufen – bitte erneut anmelden.') };
    if (d.action === 'save' && c.offer.kind === 'save') {
        const title = String(d.title || '').trim().slice(0, 200) || c.host;
        const user = typeof d.user === 'string' ? d.user.trim().slice(0, 300) : c.user;
        return createEntry({ title, username: user, password: c.pw, url: c.origin, notes: '', team_id: d.team_id || '', folder_id: d.folder_id || '' });
    }
    if (d.action === 'update' && c.offer.kind === 'update') return updatePassword(c.offer.entryId, c.pw);
    return { ok: false, error: t('Unbekannte Aktion.') };
}
