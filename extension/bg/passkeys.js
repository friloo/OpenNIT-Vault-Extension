/*
 * Passkeys aus dem Tresor. Der Server hält den privaten Schlüssel und signiert;
 * hier wird geprüft, ob die anfragende Seite das darf.
 */
import { apiVersion, formBody, postOpts, ERR } from './api.js';
import { apiCall, dropEntryCache, entryMatches, entryById, fetchEntries } from './entries.js';
import * as VaultUrl from '../lib/urlmatch.js';

/**
 * Passkeys gibt es nur in der Hauptseite und nur für eine Relying Party, die zu
 * ihrer Adresse gehört: der eigene Host oder eine übergeordnete Domain, die keine
 * öffentliche Endung ist.
 * @param {string} rpId
 * @param {string} pageUrl  Adresse, wie sie der Browser meldet
 * @param {number} [frameId]
 */
export function rpAllowedFor(rpId, pageUrl, frameId) {
    if (frameId) return false;
    let hostname = '';
    try {
        const u = new URL(pageUrl || '');
        hostname = u.hostname;
        // Wie im Browser: Passkeys nur über https oder auf dem eigenen Rechner. Auf einer
        // unverschlüsselten Seite könnte sonst jemand in der Leitung die Anfrage stellen.
        if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname) && !hostname.endsWith('.localhost')) return false;
    } catch (e) { return false; }
    return VaultUrl.rpAllowed(rpId, hostname);
}
function b64urlOf(bytes) {
    let s = '';
    new Uint8Array(bytes).forEach(b => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Die Client-Daten einer WebAuthn-Anfrage entstehen hier und nicht in der Webseite:
// Die Herkunft darin stammt vom Browser. So kann eine Seite keine Signatur anfordern,
// die eine andere Herkunft nennt – etwa die der Hauptdomain von einer Unterdomain aus.
function clientDataFor(type, challenge, pageUrl) {
    if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(challenge)) return null;
    let origin = '';
    try { origin = new URL(pageUrl || '').origin; } catch (e) { return null; }
    if (!/^https?:\/\//.test(origin)) return null;
    return new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

/** Passkeys des Tresors für eine Relying Party. */
export async function passkeysForRp(rpId) {
    if ((await apiVersion()) < 2) return ERR.tooOld();
    // Liegt im Tresor kein einziger Passkey, gibt es nichts zu fragen – und der Server erfährt
    // nicht, welche Seite gerade nach einem Passkey fragt. Die Liste der Einträge nennt die Zahl.
    const r = await fetchEntries();
    if (r.entries && r.entries.every(e => e.passkey_count !== undefined) && !r.entries.some(e => Number(e.passkey_count) > 0)) {
        return { ok: true, passkeys: [] };
    }
    return apiCall('/api/vault/extension/passkeys?rp_id=' + encodeURIComponent(rpId || ''));
}

/**
 * Lässt den Server eine Anmeldung signieren.
 * @param {{rpId: string, challenge: string, id: string|number, pageUrl: string}} p
 */
export async function passkeyAssert(p) {
    if (!rpAllowedFor(p.rpId, p.pageUrl)) return ERR.denied();
    const cdj = clientDataFor('webauthn.get', p.challenge, p.pageUrl);
    if (!cdj) return ERR.denied();
    // Der Passkey muss zu dieser Relying Party gehören, sonst ließe sich über eine
    // fremde Seite eine Signatur für einen anderen Dienst anfordern.
    const own = await passkeysForRp(p.rpId);
    if (!own.ok || !(own.passkeys || []).some(k => String(k.id) === String(p.id))) return ERR.denied();
    const hash = await crypto.subtle.digest('SHA-256', cdj);
    const r = await apiCall(`/api/vault/extension/passkeys/${p.id}/assert`, postOpts(formBody({ client_data_hash: b64urlOf(hash) })));
    if (r && r.ok) r.client_data_json = b64urlOf(cdj);
    return r;
}

/**
 * Legt einen Passkey an – bei einem Eintrag, der zur Seite gehört, oder als neuen Eintrag.
 * @param {any} m  rpId, rpName, challenge, userHandle, userName, userDisplay, entryId | title, teamId, folderId
 * @param {string} pageUrl
 */
export async function passkeyCreate(m, pageUrl) {
    if (!rpAllowedFor(m.rpId, pageUrl)) return ERR.denied();
    const cdj = clientDataFor('webauthn.create', m.challenge, pageUrl);
    if (!cdj) return ERR.denied();
    if (m.entryId && !(await entryMatches(await entryById(m.entryId), pageUrl, { ignoreNever: true }))) return ERR.denied();
    if ((await apiVersion()) < 2) return ERR.tooOld();
    const r = await apiCall('/api/vault/extension/passkeys', postOpts(formBody({
        rp_id: m.rpId, rp_name: m.rpName, user_handle: m.userHandle, user_name: m.userName, user_display: m.userDisplay,
        entry_id: m.entryId, title: m.title, team_id: m.teamId, folder_id: m.folderId,
    })));
    if (r.ok) { dropEntryCache(); r.client_data_json = b64urlOf(cdj); }
    return r;
}
