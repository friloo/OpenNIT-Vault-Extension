/*
 * Ausfüllen einer Seite.
 *
 * Das Passwort geht nur an die Rahmen eines Tabs, die es bekommen dürfen: an die
 * Hauptseite, wenn ihre Adresse zum Eintrag gehört (oder der Nutzer es im Popup
 * ausdrücklich bestätigt hat), und an eingebettete Rahmen, deren vom Browser
 * gemeldete Adresse zum Eintrag gehört. Dafür melden sich zuerst alle Rahmen mit
 * Anmeldefeldern (ohne Geheimnisse), dann wird gezielt gesendet.
 */
import { on } from './store.js';
import { isUnlocked } from './lock.js';
import { entryById, entryMatches, entryMatchesSender, fetchEntries, fetchPassword, getMatchMode, insecureFor, matching } from './entries.js';
import { armTotp } from './totp.js';
import * as VaultUrl from '../lib/urlmatch.js';

// ── Ausstehendes Ausfüllen (mehrstufiger Login) ─────────────────────────────
// Bei Logins, die Benutzername und Passwort auf zwei Schritte verteilen, muss das
// Passwort den Seitenwechsel überdauern. Es bleibt dafür ausschließlich im
// Speicher des Workers – niemals in `chrome.storage`. Je Rahmen ein Auftrag, mit
// harter Verfallszeit.
const PENDING_FILL_TTL = 30 * 1000;
const pendingFills = new Map(); // "tabId:frameId" -> { id, pw, user, host, ts }

export function setPendingFill(tabId, frameId, url, data) {
    if (tabId == null) return;
    pendingFills.set(tabId + ':' + (frameId || 0), Object.assign({ ts: Date.now(), host: VaultUrl.host(url || '') }, data));
}
// Ein Auftrag gehört dem Rahmen, für den er hinterlegt wurde, und nur solange dieser
// auf demselben Host geblieben ist. Die Hauptseite bekommt ihn außerdem auf einem
// anderen Host, wenn der Eintrag auch zu dessen Adresse gehört (zweiter Schritt bei
// einem Anmeldedienst). Führt der Tab woandershin, verfällt das Passwort.
export async function takePendingFill(sender) {
    if (!sender || !sender.tab || sender.tab.id == null) return null;
    const key = sender.tab.id + ':' + (sender.frameId || 0);
    const p = pendingFills.get(key);
    if (!p) return null;
    pendingFills.delete(key);
    if (Date.now() - p.ts > PENDING_FILL_TTL) return null;
    const sameHost = !!p.host && VaultUrl.host(sender.url || '') === p.host;
    if (!sameHost && (sender.frameId || !(await entryMatchesSender(p.id, sender, { ignoreNever: true })))) return null;
    return { id: p.id, pw: p.pw, user: p.user };
}
export function dropPendingFills(tabId) {
    for (const key of Array.from(pendingFills.keys())) if (tabId == null || key.startsWith(tabId + ':')) pendingFills.delete(key);
}
on('locked', () => dropPendingFills());
on('reset', () => dropPendingFills());

// ── Welche Rahmen haben Anmeldefelder? ──────────────────────────────────────
const probes = new Map(); // nonce -> { tabId, replies }
/** Antwort eines Rahmens auf die Rundfrage. Seine Adresse meldet der Browser. */
export function probeReply(msg, sender) {
    const p = probes.get(String(msg.nonce || ''));
    if (!p || !sender.tab || sender.tab.id !== p.tabId) return;
    p.replies.push({ frameId: sender.frameId || 0, documentId: sender.documentId || '', url: sender.url || '', user: !!msg.user, pass: !!msg.pass });
}
async function probeTab(tabId) {
    const a = new Uint8Array(8);
    crypto.getRandomValues(a);
    const nonce = Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
    const p = { tabId, replies: [] };
    probes.set(nonce, p);
    try {
        await chrome.tabs.sendMessage(tabId, { type: 'VAULT_PROBE', nonce });
        await new Promise(r => setTimeout(r, 200));
        return p.replies;
    } catch (e) {
        return null;   // kein Inhaltsskript in diesem Tab
    } finally {
        probes.delete(nonce);
    }
}
/**
 * @param {number} tabId
 * @param {{frameId: number, documentId?: string}} to  mit documentId geht die Nachricht nur an
 *        genau das Dokument, das geprüft wurde – nicht an eines, das inzwischen im Rahmen geladen ist
 */
function sendFill(tabId, to, msg) {
    return chrome.tabs.sendMessage(tabId, msg, to.documentId ? { documentId: to.documentId } : { frameId: to.frameId }).catch(() => null);
}
function sameOrigin(a, b) {
    try { return new URL(a).origin === new URL(b).origin; } catch (e) { return false; }
}

/**
 * Füllt einen Eintrag in einem Tab aus.
 * @param {{id?: number, url?: string}} tab
 * @param {string|number} entryId
 * @param {{force?: boolean, expectUrl?: string}} [opts]  force: der Nutzer hat eine Warnung ausdrücklich
 *        bestätigt; expectUrl: die Adresse, für die er das getan hat
 * @return {Promise<'ok'|'mismatch'|'insecure'|'unavailable'|'notready'|'nopass'|'nofield'>}
 */
export async function fillTab(tab, entryId, opts) {
    const url = (tab && tab.url) || '';
    if (!tab || tab.id == null || !/^https?:/i.test(url)) return 'unavailable';
    // Die Bestätigung einer Warnung gilt für die Seite, die dabei zu sehen war.
    if (opts && opts.force && opts.expectUrl && !sameOrigin(opts.expectUrl, url)) return 'mismatch';
    const e = await entryById(entryId);
    if (!e) return 'nopass';
    if (!(opts && opts.force)) {
        // „Nie vorschlagen" betrifft nur die Vorschläge; hier zählt die hinterlegte Adresse.
        let mode = await getMatchMode(e.id);
        if (mode === 'never') mode = 'sub';
        if (!VaultUrl.matchesOrUnset(e.url, url, mode)) return 'mismatch';
        if (await insecureFor(e, url)) return 'insecure';
    }
    const replies = await probeTab(tab.id);
    if (replies === null) return 'notready';
    // Geprüft wurde die Adresse des Tabs. Hat das Hauptfenster inzwischen eine andere Seite
    // geladen, bekommt sie nichts.
    const top = replies.find(r => r.frameId === 0);
    if (top && !sameOrigin(top.url, url)) return 'notready';
    const pw = await fetchPassword(e.id);
    if (pw === null) return 'nopass';

    const allowed = [];
    for (const r of replies) {
        if (r.frameId === 0 || await entryMatches(e, r.url, { ignoreNever: true })) allowed.push(r);
    }
    const withFields = allowed.filter(r => r.user || r.pass);
    const targets = withFields.length ? withFields : allowed.filter(r => r.frameId === 0);
    if (e.has_totp) await armTotp(tab.id, e.id, false);
    let filled = false;
    for (const r of targets) {
        const resp = await sendFill(tab.id, r, { type: 'VAULT_FILL', id: String(e.id), username: e.username || '', password: pw, has_totp: !!e.has_totp });
        if (resp && resp.filled) filled = true;
        if (resp && resp.pending) setPendingFill(tab.id, r.frameId, r.url, { id: String(e.id), pw, user: e.username || '' });
    }
    return filled ? 'ok' : 'nofield';
}

/**
 * Füllt aus der Vorschlagsliste heraus: in genau dem Rahmen und an dem Feld, an
 * dem die Liste hing.
 * @param {{tabId: number, frameId: number, url: string, token: string}} view
 * @param {any} entry
 * @return {Promise<{ok: boolean, error?: string}>}
 */
export async function fillAtField(view, entry) {
    const pw = await fetchPassword(entry.id);
    if (pw === null) return { ok: false };
    if (entry.has_totp) await armTotp(view.tabId, entry.id, !!view.frameId);
    const resp = await sendFill(view.tabId, { frameId: view.frameId }, {
        type: 'VAULT_FILL', token: view.token, id: String(entry.id), username: entry.username || '', password: pw, has_totp: !!entry.has_totp,
    });
    if (resp && resp.pending) setPendingFill(view.tabId, view.frameId, view.url, { id: String(entry.id), pw, user: entry.username || '' });
    return { ok: !!resp };
}

/**
 * Tastenkürzel: genau ein passender Eintrag wird sofort ausgefüllt.
 * @return {Promise<boolean>} false, wenn stattdessen das Popup gebraucht wird
 */
export async function fillFromShortcut() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !tab.url || !/^https?:/i.test(tab.url)) return true;
    if (!(await isUnlocked())) return false;
    const r = await fetchEntries();
    const found = await matching(r.entries || [], tab.url);
    if (found.length !== 1) return false;
    return (await fillTab(tab, found[0].id, {})) === 'ok';
}
