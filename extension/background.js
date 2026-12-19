'use strict';

importScripts('urlmatch.js');

// ── Cache ──────────────────────────────────────────────────────────────────
let cachedEntries = null;
let cacheTime     = 0;
const CACHE_TTL   = 5 * 60 * 1000; // 5 Minuten
const faviconCache = new Map();
let pendingClip = null;
let healthCache = null, healthTime = 0;   // Passwort-Gesundheit, verfällt mit dem Eintrags-Cache
let refreshInFlight = null;   // Single-Flight: verhindert parallele Refresh-Aufrufe (Rotation-Race)

async function getServerUrl() {
    const c = await new Promise(r => chrome.storage.local.get(['serverUrl'], r));
    return c.serverUrl || null;
}

// ── Zugangstoken beschaffen (SSO) ──────────────────────────────────────────
// Kurzlebiger Access-Token aus der Session; ist er abgelaufen, wird er über den
// rotierenden Refresh-Token erneuert.
async function getAccessToken() {
    const cfg = await new Promise(r => chrome.storage.local.get(
        ['serverUrl', 'apiRefreshToken', 'apiRefreshExpiresAt'], r));
    if (!cfg.serverUrl) return null;
    if (!cfg.apiRefreshToken) return null;               // nicht angemeldet
    const sess = await chrome.storage.session.get(['accessToken', 'accessExpiresAt']);
    if (sess.accessToken && sess.accessExpiresAt && Date.now() < sess.accessExpiresAt - 30000) {
        return sess.accessToken;
    }
    // Nur EINEN Refresh gleichzeitig ausführen; parallele Aufrufer warten mit.
    if (!refreshInFlight) {
        refreshInFlight = refreshAccessToken(cfg).finally(() => { refreshInFlight = null; });
    }
    return await refreshInFlight;
}

async function refreshAccessToken(cfg) {
    try {
        const body = new URLSearchParams();
        body.append('grant_type', 'refresh_token');
        body.append('refresh_token', cfg.apiRefreshToken);
        const res = await fetch(`${cfg.serverUrl}/api/vault/extension/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
        });
        if (!res.ok) {
            // ungültig / abgelaufen / Reuse-Detection → SSO-Tokens verwerfen (Re-Login nötig)
            await chrome.storage.local.remove(['apiRefreshToken', 'apiRefreshExpiresAt']);
            await chrome.storage.session.remove(['accessToken', 'accessExpiresAt']);
            return null;
        }
        const data = await res.json();
        // Rotation: den NEUEN Refresh-Token speichern.
        await chrome.storage.local.set({
            apiRefreshToken: data.refresh_token,
            apiRefreshExpiresAt: Date.now() + (data.refresh_expires_in || 0) * 1000,
        });
        await chrome.storage.session.set({
            accessToken: data.access_token,
            accessExpiresAt: Date.now() + (data.expires_in || 0) * 1000,
        });
        return data.access_token;
    } catch (e) { return null; }
}

// Zentraler API-Aufruf: hängt Server-URL + gültigen Bearer an. null = nicht verfügbar.
async function apiFetch(path, opts = {}) {
    const serverUrl = await getServerUrl();
    const token = await getAccessToken();
    if (!serverUrl || !token) return null;
    const headers = Object.assign({}, opts.headers, { 'Authorization': 'Bearer ' + token });
    return fetch(serverUrl + path, Object.assign({}, opts, { headers }));
}

// ── Lock-Gate (serverseitig erzwungen; Client spiegelt nur) ─────────────────
async function lockSettings() {
    return new Promise(resolve => chrome.storage.local.get(['lockDuration', 'lockEnabled'], resolve));
}
function lockRequired(s) { return !!s.lockEnabled; }
function durationSecs(dur) {
    switch (String(dur)) {
        case '5':  return 300;
        case '60': return 3600;
        case 'session': return 43200;
        case 'off': return 900;
        default:   return 900;
    }
}
async function isUnlocked() {
    const s = await lockSettings();
    if (!lockRequired(s)) return true;
    const sess = await chrome.storage.session.get(['unlock']);
    const u = sess.unlock;
    if (!u) return false;
    if (u.sticky) return true;
    return !!u.until && Date.now() < u.until;
}
async function setUnlockedLocal(dur) {
    const unlock = (String(dur) === 'session') ? { sticky: true } : { until: Date.now() + durationSecs(dur) * 1000 };
    await chrome.storage.session.set({ unlock });
    setTimeout(refreshTabUi, 50);
    notifyUnlocked();
}
// Seiten, die gerade den Hinweis „Tresor gesperrt" zeigen, laden ihre Vorschläge neu.
async function notifyUnlocked() {
    try {
        const tabs = await chrome.tabs.query({ active: true });
        tabs.forEach(t => {
            if (!t.id || !/^https?:/i.test(t.url || '')) return;
            try { chrome.tabs.sendMessage(t.id, { type: 'VAULT_UNLOCKED' }, () => { void chrome.runtime.lastError; }); } catch (e) { /* ignore */ }
        });
    } catch (e) { /* ignore */ }
}
async function clearUnlocked() {
    setTimeout(refreshTabUi, 50);
    await chrome.storage.session.remove(['unlock', 'armedTotp', 'pendingCaptures']);
    clearPendingFills();
    cachedEntries = null; cacheTime = 0; faviconCache.clear();
    try { await apiFetch('/api/vault/extension/lock', { method: 'POST' }); } catch (e) { /* ignore */ }
}
async function onServerLocked() {
    await chrome.storage.session.remove(['unlock', 'armedTotp', 'pendingCaptures']);
    clearPendingFills();
    cachedEntries = null; cacheTime = 0;
    setTimeout(refreshTabUi, 50);
}
async function doUnlock(pin) {
    const s = await lockSettings();
    const dur = s.lockDuration || '15';
    try {
        const body = new URLSearchParams();
        body.append('pin', pin);
        body.append('duration_secs', String(durationSecs(dur)));
        const res = await apiFetch('/api/vault/extension/unlock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
        });
        if (!res) return { ok: false, error: 'Nicht konfiguriert.' };
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur); return { ok: true }; }
        return { ok: false, error: data.error || 'PIN falsch.', lockSecs: data.lock_secs || 0 };
    } catch (e) { return { ok: false, error: 'Verbindungsfehler.' }; }
}

// Geräte-Entsperrung (WebAuthn in unlock.html): Challenge holen, Antwort einreichen.
async function unlockDeviceBegin() {
    try {
        const res = await apiFetch('/api/vault/extension/unlock/device/begin', postOpts(''));
        if (!res) return { ok: false, error: 'Nicht konfiguriert.' };
        return await res.json().catch(() => ({ ok: false, error: 'Antwort unlesbar.' }));
    } catch (e) { return { ok: false, error: 'Verbindungsfehler.' }; }
}
async function unlockDevice(assertion) {
    const s = await lockSettings();
    const dur = s.lockDuration || '15';
    try {
        const res = await apiFetch('/api/vault/extension/unlock/device', postOpts(formBody(Object.assign({}, assertion || {}, { duration_secs: durationSecs(dur) }))));
        if (!res) return { ok: false, error: 'Nicht konfiguriert.' };
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur); openPopupSafe(); return { ok: true }; }
        return { ok: false, error: data.error || 'Entsperrung fehlgeschlagen.' };
    } catch (e) { return { ok: false, error: 'Verbindungsfehler.' }; }
}

// ── Daten ───────────────────────────────────────────────────────────────────
async function fetchEntries(force = false) {
    if (!(await isUnlocked())) return { entries: null, locked: true };
    const now = Date.now();
    if (!force && cachedEntries && (now - cacheTime) < CACHE_TTL) {
        return { entries: cachedEntries, locked: false };
    }
    try {
        const res = await apiFetch('/api/vault/extension/entries');
        if (!res) return { entries: null, locked: false };
        if (res.status === 423) { await onServerLocked(); return { entries: null, locked: true }; }
        if (!res.ok) { cachedEntries = null; return { entries: null, locked: false }; }
        const data = await res.json();
        if (data.ok) {
            cachedEntries = data.entries; cacheTime = Date.now();
            rememberKnownHosts(cachedEntries);
            return { entries: cachedEntries, locked: false };
        }
    } catch (e) { /* ignore */ }
    return { entries: null, locked: false };
}

// Adressen, für die es Einträge gibt – damit der Hinweis „Tresor gesperrt" nur dort
// erscheint, wo auch etwas zu holen ist. Die Liste enthält ausschließlich Hosts,
// liegt im Sitzungsspeicher (nur Arbeitsspeicher) und endet mit dem Browser.
function rememberKnownHosts(entries) {
    const hosts = new Set();
    (entries || []).forEach(e => VaultUrl.list(e.url).forEach(u => {
        const h = VaultUrl.host(u).replace(/^\*\./, '');
        if (h) hosts.add(h);
    }));
    chrome.storage.session.set({ knownHosts: Array.from(hosts) }).catch(() => {});
}
/** @return {Promise<boolean|null>} true/false, oder null ohne Wissen aus dieser Sitzung */
async function hostKnown(url) {
    try {
        const sess = await chrome.storage.session.get(['knownHosts']);
        if (!Array.isArray(sess.knownHosts)) return null;
        return VaultUrl.matches(sess.knownHosts, url);
    } catch (e) { return null; }
}

// Anfragen aus Webseiten kommen von Content-Scripts; `sender.url` setzt der Browser
// und ist die Adresse des anfragenden Rahmens. Eigene Seiten der Erweiterung
// (Popup, Einstellungen) sind davon ausgenommen.
function fromWebPage(sender) {
    if (!sender || !sender.tab) return false;
    return !String(sender.url || '').startsWith(chrome.runtime.getURL(''));
}
async function entryMatchesSender(entryId, sender) {
    const r = await fetchEntries();
    const e = (r.entries || []).find(x => String(x.id) === String(entryId));
    return !!e && VaultUrl.matches(e.url, sender.url || '');
}
// Inhaltsskripte laufen im Prozess der Webseite. Der Worker nimmt von dort nur die
// Nachrichten an, die sie brauchen, und prüft jede gegen die Adresse des Absenders.
// Alles Übrige – ganze Liste, Zusatzfelder, Anlegen, Ändern, Löschen, Geräteschlüssel –
// bleibt Popup und Einstellungen vorbehalten.
const PAGE_MESSAGES = new Set([
    'GET_MATCHING_ENTRIES', 'GET_PASSWORD', 'GET_TOTP', 'ARM_TOTP', 'GET_ARMED_TOTP', 'GET_FAVICON', 'GET_LABEL',
    'GET_API_VERSION', 'GET_LOCK', 'GET_TARGETS', 'OPEN_POPUP', 'SET_PENDING_FILL', 'TAKE_PENDING_FILL',
    'CLIP_WRITE', 'SCHEDULE_CLIP_CLEAR', 'SET_PENDING_CAPTURE', 'TAKE_PENDING_CAPTURE', 'CAPTURE_DECISION',
    'PASSKEYS_FOR_RP', 'PASSKEY_CREATE', 'PASSKEY_ASSERT',
]);
// Was eine Seite von einem Eintrag erfährt: nur, was Vorschlagsliste und Dialoge zeigen.
function entryForPage(e) {
    return {
        id: e.id, title: e.title, username: e.username, url: e.url, has_totp: !!e.has_totp,
        has_favicon: !!e.has_favicon, team_name: e.team_name || '', can_write: e.can_write,
    };
}
// Passkeys gibt es nur in der Hauptseite und nur für eine Relying Party, die zu ihrer
// Adresse gehört (gleicher Host oder übergeordnete Domain) – dieselbe Regel wie in der Brücke.
function rpAllowedFor(rpId, sender) {
    if (sender.frameId) return false;
    let host = '';
    try { host = new URL(sender.url || '').hostname.toLowerCase(); } catch (e) { return false; }
    rpId = String(rpId || '').toLowerCase();
    // Eine übergeordnete Domain braucht mindestens einen Punkt – „com" allein gilt nicht.
    return !!rpId && /^[a-z0-9.-]+$/.test(rpId) && (host === rpId || (rpId.includes('.') && host.endsWith('.' + rpId)));
}
function b64urlOf(bytes) {
    let s = '';
    new Uint8Array(bytes).forEach(b => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Die Client-Daten einer WebAuthn-Anfrage entstehen hier und nicht in der Webseite:
// Die Herkunft darin stammt vom Browser (`sender.url`). So kann eine Seite keine
// Signatur anfordern, die eine andere Herkunft nennt – etwa die der Hauptdomain von
// einer Unterdomain aus.
function clientDataFor(type, challenge, sender) {
    if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(challenge)) return null;
    let origin = '';
    try { origin = new URL(sender.url || '').origin; } catch (e) { return null; }
    if (!/^https?:\/\//.test(origin)) return null;
    return new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}
async function passkeyAssert(msg, sender) {
    if (!fromWebPage(sender) || !rpAllowedFor(msg.rpId, sender)) return { ok: false, error: 'Nicht erlaubt.' };
    const cdj = clientDataFor('webauthn.get', msg.challenge, sender);
    if (!cdj) return { ok: false, error: 'Nicht erlaubt.' };
    // Der Passkey muss zu dieser Relying Party gehören, sonst ließe sich über eine
    // fremde Seite eine Signatur für einen anderen Dienst anfordern.
    const own = await apiCall('/api/vault/extension/passkeys?rp_id=' + encodeURIComponent(msg.rpId));
    if (!own.ok || !(own.passkeys || []).some(k => String(k.id) === String(msg.id))) return { ok: false, error: 'Nicht erlaubt.' };
    const hash = await crypto.subtle.digest('SHA-256', cdj);
    const r = await apiCall(`/api/vault/extension/passkeys/${msg.id}/assert`, postOpts(formBody({ client_data_hash: b64urlOf(hash) })));
    if (r && r.ok) r.client_data_json = b64urlOf(cdj);
    return r;
}

// ── 2FA-Code für den nächsten Schritt ───────────────────────────────────────
// Nach dem Ausfüllen eines Eintrags mit 2FA bleibt er für diesen Tab kurz vorgemerkt:
// Taucht dort ein 2FA-Feld auf, auch auf einer Folgeseite, liegt ein frischer Code
// bereit. Die Vormerkung gilt nur für den Tab der Anmeldung und liegt im
// Sitzungsspeicher (nur Arbeitsspeicher).
const TOTP_ARM_TTL = 5 * 60 * 1000;
async function armedTotps() {
    const sess = await chrome.storage.session.get(['armedTotp']);
    const all = (sess.armedTotp && typeof sess.armedTotp === 'object') ? sess.armedTotp : {};
    Object.keys(all).forEach(k => { if (Date.now() - all[k].ts > TOTP_ARM_TTL) delete all[k]; });
    return all;
}
async function armTotp(tabId, entryId, ownOnly) {
    if (tabId == null || entryId == null) return;
    const all = await armedTotps();
    all[tabId] = { id: String(entryId), ts: Date.now(), ownOnly: !!ownOnly };
    await chrome.storage.session.set({ armedTotp: all });
}
// Wurde in einem eingebetteten Rahmen ausgefüllt (ownOnly), bekommt die umgebende
// Seite den Code nicht: Sie könnte den Rahmen nur eingebunden haben, um ihn abzugreifen.
async function armedTotpFor(tabId, forOtherHost) {
    if (tabId == null) return null;
    const a = (await armedTotps())[tabId];
    if (!a || (forOtherHost && a.ownOnly)) return null;
    return a.id;
}
// Darf diese Seite den 2FA-Code des Eintrags bekommen? Ja, wenn der Eintrag zu ihrer
// Adresse gehört. Die Hauptseite außerdem, wenn er für ihren Tab vorgemerkt ist – der
// zweite Schritt liegt oft auf einem anderen Host als der erste.
async function totpAllowed(entryId, sender) {
    if (await entryMatchesSender(entryId, sender)) return true;
    if (sender.frameId) return false;
    return (await armedTotpFor(sender.tab.id, true)) === String(entryId);
}
async function armedTotpCode(sender) {
    const cfg = await new Promise(r => chrome.storage.local.get(['totpAutoCopy'], r));
    if (cfg.totpAutoCopy === false) return null;
    const id = await armedTotpFor(sender.tab && sender.tab.id);
    if (!id) return null;
    if (!(await totpAllowed(id, sender))) return null;
    return fetchTotp(id);
}

/**
 * Legt einen persönlichen Eintrag im Tresor an.
 *
 * Läuft bewusst über `apiFetch`, damit derselbe Zugang wie für alle übrigen
 * Aufrufe gilt, inklusive automatischer Erneuerung des Access-Tokens.
 *
 * @param {{title?:string,username?:string,password?:string,url?:string,notes?:string,totp?:string}} fields
 * @return {Promise<{ok:boolean,id?:number,locked?:boolean,error?:string}>}
 */
async function createEntry(fields) {
    if (!(await isUnlocked())) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    const body = new URLSearchParams();
    ['title', 'username', 'password', 'url', 'notes'].forEach(k => body.append(k, fields?.[k] ?? ''));
    if (fields?.totp) body.append('totp', fields.totp);
    if (fields?.team_id) body.append('team_id', String(fields.team_id));
    if (fields?.folder_id) body.append('folder_id', String(fields.folder_id));
    appendExtras(body, fields);
    return writeEntry('/api/vault/extension/entries', body.toString());
}

// Ablaufdatum und Zusatzfelder (Server ≥ 4). Beide werden nur gesendet, wenn das
// Popup sie mitgibt: ein fehlender Wert lässt den Stand auf dem Server unberührt,
// ein leeres Ablaufdatum entfernt es, eine Feldliste ersetzt die bisherigen Felder.
function appendExtras(body, fields) {
    if (typeof fields?.expires_at === 'string') body.append('expires_at', fields.expires_at);
    if (Array.isArray(fields?.fields)) {
        body.append('fields', JSON.stringify(fields.fields.map(f => ({
            name: String(f.name || ''), value: String(f.value || ''), is_secret: !!f.is_secret,
        }))));
    }
}

/**
 * Ändert einen bestehenden Eintrag. Ein leeres Passwortfeld lässt das gespeicherte
 * Passwort unangetastet; Ordner, Ablaufdatum und Zusatzfelder bleiben erhalten,
 * solange sie nicht mitgesendet werden.
 * Das 2FA-Secret wird neu gesetzt (`totp`), entfernt (`totp_clear`) oder behalten.
 *
 * @param {number|string} entryId
 * @param {{title?:string,username?:string,password?:string,url?:string,notes?:string,totp?:string,totp_clear?:boolean,expires_at?:string,fields?:Array}} fields
 * @return {Promise<{ok:boolean,locked?:boolean,error?:string}>}
 */
async function updateEntry(entryId, fields) {
    if (!(await isUnlocked())) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    const body = new URLSearchParams();
    ['title', 'username', 'password', 'url', 'notes'].forEach(k => body.append(k, fields?.[k] ?? ''));
    // 2FA-Secret: nur senden, wenn es sich ändern soll (neu setzen oder entfernen);
    // ohne beides lässt der Server das gespeicherte Secret unangetastet.
    if (fields?.totp) body.append('totp', fields.totp);
    else if (fields?.totp_clear) body.append('totp_clear', '1');
    // Ordner nur senden, wenn er sich ändern soll ('' = kein Ordner).
    if (fields?.folder_id !== undefined && fields?.folder_id !== null) body.append('folder_id', String(fields.folder_id));
    appendExtras(body, fields);
    return writeEntry(`/api/vault/extension/entries/${entryId}`, body.toString());
}

// Nur das Passwort eines Eintrags ersetzen; die übrigen Felder kommen aus der Liste.
async function updatePassword(entryId, password) {
    const r = await fetchEntries();
    if (r.locked) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    const e = (r.entries || []).find(x => String(x.id) === String(entryId));
    if (!e) return { ok: false, error: 'Eintrag nicht gefunden.' };
    return updateEntry(entryId, { title: e.title, username: e.username || '', password, url: e.url || '', notes: e.notes || '' });
}

/**
 * Löscht einen Eintrag (persönlich oder Team, sofern Schreibrecht besteht). Der
 * Server legt ihn in den Papierkorb; `restoreEntry` holt ihn von dort zurück.
 *
 * @param {number|string} entryId
 * @return {Promise<{ok:boolean,locked?:boolean,error?:string}>}
 */
async function deleteEntry(entryId) {
    if (!(await isUnlocked())) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    return writeEntry(`/api/vault/extension/entries/${entryId}/delete`, '');
}
// Holt einen eben gelöschten Eintrag aus dem Papierkorb zurück (Server ≥ 4).
async function restoreEntry(entryId) {
    if (!(await isUnlocked())) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    if ((await apiVersion()) < 4) return { ok: false, error: 'Server zu alt.' };
    return writeEntry(`/api/vault/extension/entries/${entryId}/restore`, '');
}

// Gemeinsame Auswertung der schreibenden Endpunkte.
async function writeEntry(path, body) {
    try {
        const res = await apiFetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body,
        });
        if (!res) return { ok: false, error: 'Nicht konfiguriert.' };
        if (res.status === 423) { await onServerLocked(); return { ok: false, locked: true, error: 'Tresor gesperrt.' }; }
        const data = await res.json().catch(() => ({}));
        if (data.ok) {
            cachedEntries = null; cacheTime = 0; healthCache = null;
            setTimeout(refreshTabUi, 50);
            return { ok: true, id: data.id };
        }
        return { ok: false, error: data.error || 'Fehler beim Speichern.' };
    } catch (e) { return { ok: false, error: 'Verbindungsfehler.' }; }
}

// ── Generischer Aufruf der neueren Endpunkte ────────────────────────────────
// Liefert die JSON-Antwort des Servers oder {ok:false, locked|error}.
async function apiCall(path, opts = {}) {
    if (!(await isUnlocked())) return { ok: false, locked: true, error: 'Tresor gesperrt.' };
    try {
        const res = await apiFetch(path, opts);
        if (!res) return { ok: false, error: 'Nicht konfiguriert.' };
        if (res.status === 423) { await onServerLocked(); return { ok: false, locked: true, error: 'Tresor gesperrt.' }; }
        const data = await res.json().catch(() => ({}));
        if (data && data.ok) return data;
        return { ok: false, error: (data && data.error) || ('HTTP ' + res.status) };
    } catch (e) { return { ok: false, error: 'Verbindungsfehler.' }; }
}
function formBody(obj) {
    const b = new URLSearchParams();
    Object.entries(obj || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') b.append(k, String(v)); });
    return b.toString();
}
function postOpts(body) {
    return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body };
}

// ── Serverstand ─────────────────────────────────────────────────────────────
// Der Server nennt in /status den Stand seiner Schnittstelle; Funktionen, die
// er noch nicht kennt, bleiben in Popup und Seite verborgen.
let serverApiVersion = null;
async function apiVersion() {
    if (serverApiVersion !== null) return serverApiVersion;
    const sess = await chrome.storage.session.get(['apiVersion']);
    if (typeof sess.apiVersion === 'number') return (serverApiVersion = sess.apiVersion);
    await checkStatus();
    return serverApiVersion ?? 0;
}

// ── Ziele, Zusatzfelder, Gesundheit, Passkeys ───────────────────────────────
let targetsCache = null, targetsTime = 0;
async function getTargets() {
    if (targetsCache && Date.now() - targetsTime < 60 * 1000) return targetsCache;
    if ((await apiVersion()) < 2) return { ok: false, error: 'Server zu alt.' };
    const r = await apiCall('/api/vault/extension/targets');
    if (r.ok) { targetsCache = r; targetsTime = Date.now(); }
    return r;
}
async function getHealth() {
    if (healthCache && Date.now() - healthTime < CACHE_TTL) return healthCache;
    if ((await apiVersion()) < 2) return { ok: false, error: 'Server zu alt.' };
    const r = await apiCall('/api/vault/extension/entries/health');
    if (r.ok) { healthCache = r; healthTime = Date.now(); }
    return r;
}
async function passkeyCreate(m, sender) {
    if (!fromWebPage(sender)) return { ok: false, error: 'Nicht erlaubt.' };
    const cdj = clientDataFor('webauthn.create', m.challenge, sender);
    if (!cdj) return { ok: false, error: 'Nicht erlaubt.' };
    // Ablegen nur bei einem Eintrag, der zu dieser Seite gehört (oder als neuer Eintrag).
    if (m.entryId && !(await entryMatchesSender(m.entryId, sender))) return { ok: false, error: 'Nicht erlaubt.' };
    if ((await apiVersion()) < 2) return { ok: false, error: 'Server zu alt.' };
    const r = await apiCall('/api/vault/extension/passkeys', postOpts(formBody({
        rp_id: m.rpId, rp_name: m.rpName, user_handle: m.userHandle, user_name: m.userName, user_display: m.userDisplay,
        entry_id: m.entryId, title: m.title, team_id: m.teamId, folder_id: m.folderId,
    })));
    if (r.ok) { cachedEntries = null; cacheTime = 0; r.client_data_json = b64urlOf(cdj); }
    return r;
}

// ── Beim Anmelden erfasste Zugangsdaten („Passwort speichern?") ─────────────
// Das Passwort bleibt bis zur Entscheidung im Sitzungsspeicher der Erweiterung: nur
// Arbeitsspeicher, je Tab, mit kurzer Verfallszeit. Dort übersteht es, dass der
// Browser den Worker nach 30 Sekunden Ruhe beendet, während der Hinweis noch offen
// ist. Die Seite bekommt nur Anzeigedaten zurück.
const CAPTURE_TTL = 90 * 1000;

async function neverSaveHosts() {
    const c = await new Promise(r => chrome.storage.local.get(['neverSaveHosts'], r));
    return Array.isArray(c.neverSaveHosts) ? c.neverSaveHosts : [];
}
async function captures() {
    const sess = await chrome.storage.session.get(['pendingCaptures']);
    const all = (sess.pendingCaptures && typeof sess.pendingCaptures === 'object') ? sess.pendingCaptures : {};
    Object.keys(all).forEach(k => { if (Date.now() - all[k].ts > CAPTURE_TTL) delete all[k]; });
    return all;
}
async function putCapture(tabId, c) {
    const all = await captures();
    if (c) all[tabId] = c; else delete all[tabId];
    await chrome.storage.session.set({ pendingCaptures: all });
}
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
async function setPendingCapture(sender, data) {
    const from = captureSender(sender);
    if (!from || !data || !data.pw) return;
    await putCapture(from.tabId, { ts: Date.now(), host: from.host, origin: from.origin, url: from.url, user: String(data.user || ''), pw: String(data.pw) });
}
// Bewertet den Auftrag eines Tabs: nichts zu tun, speichern oder aktualisieren.
// Das Ergebnis wird am Auftrag vermerkt; die spätere Entscheidung der Seite kann
// nur dieses Angebot annehmen, nicht ein anderes wählen.
async function evaluateCapture(sender) {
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

    // Mit dem ersten Angebot steht der Hinweis (60 s). Die Frist läuft dann einmal neu,
    // egal wie lange die Seite geladen hat; spätere Abfragen verlängern sie nicht.
    const shownAt = c.offer ? c.ts : Date.now();
    const matches = r.entries.filter(e => VaultUrl.matches(e.url, c.url));
    if (matches.length) {
        // Für diese Seite gibt es bereits einen Zugang im Tresor – „Speichern" wird
        // dann nie vorgeschlagen. Einzig ein geändertes Passwort zum selben
        // Benutzernamen führt zu „Aktualisieren"; das ist nur mit Server ≥ 2 prüfbar.
        const user = String(c.user || '').trim().toLowerCase();
        const sameUser = user ? matches.filter(e => String(e.username || '').trim().toLowerCase() === user) : [];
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
async function decideCapture(sender, d) {
    const from = captureSender(sender);
    if (!from) return { ok: false, error: 'Nicht erlaubt.' };
    const c = (await captures())[from.tabId];
    await putCapture(from.tabId, null);
    if (!d || d.action === 'dismiss') return { ok: true };
    if (d.action === 'never') {
        const hosts = await neverSaveHosts();
        // Gemeint ist die Seite der Anmeldung; der Hinweis kann schon auf der Folgeseite stehen.
        const host = c ? c.host : from.host;
        if (host && !hosts.includes(host)) hosts.push(host);
        await new Promise(r => chrome.storage.local.set({ neverSaveHosts: hosts }, r));
        return { ok: true };
    }
    if (!c || !c.offer) return { ok: false, error: 'Abgelaufen – bitte erneut anmelden.' };
    if (d.action === 'save' && c.offer.kind === 'save') {
        return createEntry({ title: c.host, username: c.user, password: c.pw, url: c.origin, notes: '', team_id: d.team_id || '', folder_id: d.folder_id || '' });
    }
    if (d.action === 'update' && c.offer.kind === 'update') return updatePassword(c.offer.entryId, c.pw);
    return { ok: false, error: 'Unbekannte Aktion.' };
}
chrome.tabs.onRemoved.addListener(tabId => {
    putCapture(tabId, null).catch(() => {});
    armedTotps().then(all => { if (all[tabId]) { delete all[tabId]; return chrome.storage.session.set({ armedTotp: all }); } }).catch(() => {});
});

// ── Kontextmenü: Benutzername / Passwort / 2FA-Code in das Feld einfügen ──────
// Die Untermenüs folgen dem aktiven Tab: je passendem Eintrag ein Zweig.
const MENU_ROOT = 'onv-root';
let menuTabUrl = null;
function menuRemoveAll() {
    return new Promise(r => { try { chrome.contextMenus.removeAll(() => { void chrome.runtime.lastError; r(); }); } catch (e) { r(); } });
}
function menuCreate(props) {
    try { chrome.contextMenus.create(props, () => { void chrome.runtime.lastError; }); } catch (e) { /* ignore */ }
}
async function rebuildContextMenu(tabUrl) {
    if (!chrome.contextMenus) return;
    menuTabUrl = tabUrl || null;
    await menuRemoveAll();
    menuCreate({ id: MENU_ROOT, title: 'OpenNIT Vault', contexts: ['editable'] });
    if (!tabUrl || !/^https?:/i.test(tabUrl)) {
        menuCreate({ id: 'onv-none', parentId: MENU_ROOT, title: 'Auf dieser Seite nicht verfügbar', enabled: false, contexts: ['editable'] });
        return;
    }
    if (!(await isUnlocked())) {
        menuCreate({ id: 'onv-locked', parentId: MENU_ROOT, title: 'Tresor gesperrt – Popup öffnen', contexts: ['editable'] });
        return;
    }
    const r = await fetchEntries();
    const matches = (r.entries || []).filter(e => VaultUrl.matches(e.url, tabUrl)).slice(0, 8);
    if (!matches.length) {
        menuCreate({ id: 'onv-none', parentId: MENU_ROOT, title: 'Kein Eintrag für diese Seite', enabled: false, contexts: ['editable'] });
        return;
    }
    matches.forEach(e => {
        const pid = 'onv-e-' + e.id;
        const label = (e.title || 'Eintrag') + (e.username ? ' (' + e.username + ')' : '');
        menuCreate({ id: pid, parentId: MENU_ROOT, title: label.slice(0, 60), contexts: ['editable'] });
        menuCreate({ id: pid + '-user', parentId: pid, title: 'Benutzername einfügen', contexts: ['editable'], enabled: !!e.username });
        menuCreate({ id: pid + '-pass', parentId: pid, title: 'Passwort einfügen', contexts: ['editable'] });
        if (e.has_totp) menuCreate({ id: pid + '-totp', parentId: pid, title: '2FA-Code einfügen', contexts: ['editable'] });
    });
}

// ── Zähler am Symbol: Anzahl der Einträge für die Seite des Tabs ─────────────
// Gesperrt oder ohne Treffer bleibt das Symbol leer. Abschaltbar in den Einstellungen.
async function badgeEnabled() {
    const c = await new Promise(r => chrome.storage.local.get(['showBadge'], r));
    return c.showBadge !== false;
}
// Passende Einträge einmal ermitteln, damit viele Tabs nur eine Abfrage auslösen.
async function badgeEntries() {
    if (!(await badgeEnabled()) || !(await isUnlocked())) return null;
    return (await fetchEntries()).entries || null;
}
async function updateBadge(tab, entries) {
    if (!tab || !tab.id || !chrome.action || !chrome.action.setBadgeText) return;
    let text = '';
    try {
        if (entries === undefined) entries = await badgeEntries();
        if (entries && /^https?:/i.test(tab.url || '')) {
            const n = entries.filter(e => VaultUrl.matches(e.url, tab.url)).length;
            if (n > 0) text = n > 99 ? '99+' : String(n);
        }
        await chrome.action.setBadgeText({ tabId: tab.id, text });
    } catch (e) { /* Tab inzwischen geschlossen */ }
}
function initBadgeColors() {
    try {
        chrome.action.setBadgeBackgroundColor({ color: '#1f5f86' });
        if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#ffffff' });
    } catch (e) { /* ignore */ }
}

// Menü (für den Tab im Vordergrund) und Zähler nachziehen. Die Zähler gelten je Tab
// und werden für alle Tabs erneuert, damit beim Wechseln kein alter Stand aufblitzt.
async function refreshTabUi() {
    try {
        const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
        await rebuildContextMenu(front && front.url);
        const entries = await badgeEntries();
        const tabs = await chrome.tabs.query({});
        await Promise.all(tabs.map(t => updateBadge(t, entries)));
    } catch (e) { /* ignore */ }
}
// Tab- oder Fensterwechsel betrifft nur den Tab im Vordergrund.
async function refreshFrontTab() {
    try {
        const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
        await rebuildContextMenu(front && front.url);
        await updateBadge(front);
    } catch (e) { /* ignore */ }
}
chrome.tabs.onActivated.addListener(() => refreshFrontTab());
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== 'complete') return;
    if (tab.active) rebuildContextMenu(tab.url);
    updateBadge(tab);
});
chrome.windows.onFocusChanged.addListener(() => refreshFrontTab());
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.showBadge) refreshTabUi(); });
initBadgeColors();
refreshTabUi();

if (chrome.contextMenus) {
    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
        if (!tab || !tab.id) return;
        if (info.menuItemId === 'onv-locked') { await openVault(); return; }
        const m = /^onv-e-(\d+)-(user|pass|totp)$/.exec(String(info.menuItemId));
        if (!m) return;
        const r = await fetchEntries();
        const e = (r.entries || []).find(x => String(x.id) === m[1]);
        if (!e) return;
        let value = '';
        if (m[2] === 'user') value = e.username || '';
        else if (m[2] === 'pass') value = (await fetchPassword(e.id)) || '';
        else { const t = await fetchTotp(e.id); value = t && t.code || ''; }
        if (!value) return;
        try {
            await chrome.tabs.sendMessage(tab.id, { type: 'VAULT_INSERT', value, kind: m[2], frameId: info.frameId }, { frameId: info.frameId || 0 });
        } catch (err) {
            // Seite ohne Content-Script (z. B. noch nicht geladen): in die Zwischenablage legen.
            await writeClipboard(value);
            if (m[2] !== 'user') scheduleClipClear(value);
        }
    });
}

// ── Favoriten ───────────────────────────────────────────────────────────────
async function toggleFavorite(entryId) {
    if ((await apiVersion()) < 3) return { ok: false, error: 'Server zu alt.' };
    const r = await apiCall(`/api/vault/extension/entries/${entryId}/favorite`, postOpts(''));
    if (r.ok) {
        // Nur das Flag im Cache drehen – keine Neuladung nötig.
        (cachedEntries || []).forEach(e => { if (String(e.id) === String(entryId)) e.favorite = !!r.favorite; });
    }
    return r;
}

// ── Tastenkürzel: Anmeldung ausfüllen ───────────────────────────────────────
// Genau ein passender Eintrag → sofort ausfüllen; sonst (oder gesperrt) das Popup.
async function openPopupSafe() {
    try { await chrome.action.openPopup(); return true; } catch (e) { return false; }
}
// Öffnet das Popup; wo der Browser das nicht zulässt (ältere Versionen, Fenster
// ohne Symbolleiste), erscheint dieselbe Oberfläche als kleines Fenster.
async function openVault() {
    if (await openPopupSafe()) return;
    try {
        await chrome.windows.create({ url: chrome.runtime.getURL('popup.html?window=1'), type: 'popup', width: 380, height: 600 });
    } catch (e) { /* ignore */ }
}
async function fillFromShortcut() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !tab.url || !/^https?:/i.test(tab.url)) return;
    if (!(await isUnlocked())) { await openVault(); return; }
    const r = await fetchEntries();
    const matches = (r.entries || []).filter(e => VaultUrl.matches(e.url, tab.url));
    if (matches.length !== 1) { await openVault(); return; }
    const e = matches[0];
    const pw = await fetchPassword(e.id);
    if (e.has_totp) await armTotp(tab.id, e.id);
    try {
        await chrome.tabs.sendMessage(tab.id, { type: 'VAULT_FILL', id: e.id, username: e.username || '', password: pw || '', has_totp: !!e.has_totp, urls: e.url || '' });
    } catch (err) { await openVault(); }
}
if (chrome.commands && chrome.commands.onCommand) {
    chrome.commands.onCommand.addListener(cmd => { if (cmd === 'fill-login') fillFromShortcut(); });
}

async function fetchPassword(entryId) {
    if (!(await isUnlocked())) return null;
    try {
        const res = await apiFetch(`/api/vault/extension/entries/${entryId}/password`);
        if (!res) return null;
        if (res.status === 423) { await onServerLocked(); return null; }
        if (!res.ok) return null;
        const data = await res.json();
        return data.ok ? data.password : null;
    } catch (e) { return null; }
}

async function fetchTotp(entryId) {
    if (!(await isUnlocked())) return null;
    try {
        const res = await apiFetch(`/api/vault/extension/entries/${entryId}/totp`);
        if (!res) return null;
        if (res.status === 423) { await onServerLocked(); return null; }
        if (!res.ok) return null;
        const data = await res.json();
        return data.ok ? { code: data.code, remaining: data.remaining } : null;
    } catch (e) { return null; }
}

async function fetchFavicon(entryId) {
    if (faviconCache.has(entryId)) return faviconCache.get(entryId);
    try {
        const res = await apiFetch(`/api/vault/extension/entries/${entryId}/favicon?fetch=1`);
        if (!res || !res.ok) { faviconCache.set(entryId, null); return null; }
        const blob = await res.blob();
        const dataUrl = await new Promise(resolve => {
            const fr = new FileReader();
            fr.onload = () => resolve(fr.result);
            fr.onerror = () => resolve(null);
            fr.readAsDataURL(blob);
        });
        faviconCache.set(entryId, dataUrl);
        return dataUrl;
    } catch (e) { return null; }
}


// ── Ausstehendes Ausfüllen (mehrstufiger Login) ─────────────────────────────
// Bei Logins, die Benutzername und Passwort auf zwei Schritte verteilen, muss das
// Passwort den Seitenwechsel überdauern. Es bleibt dafür ausschließlich im
// Speicher des Service Workers – niemals in `chrome.storage`, das auf die
// Festplatte geschrieben wird. Je Tab ein Auftrag, mit harter Verfallszeit.
const PENDING_FILL_TTL = 30 * 1000;
const pendingFills = new Map(); // "tabId:frameId" -> { id, pw, user, host, ts }

function fillKey(sender) {
    if (!sender || !sender.tab || sender.tab.id == null) return null;
    return sender.tab.id + ':' + (sender.frameId || 0);
}
function setPendingFill(sender, data) {
    const key = fillKey(sender);
    if (!key) return;
    pendingFills.set(key, Object.assign({ ts: Date.now(), host: VaultUrl.host(sender.url || '') }, data));
}
// Ein Auftrag gehört dem Rahmen, der ihn hinterlegt hat. Ein eingebetteter Rahmen
// bekommt ihn nur zurück, solange er auf demselben Host geblieben ist.
function takePendingFill(sender) {
    const key = fillKey(sender);
    if (!key) return null;
    const p = pendingFills.get(key);
    if (!p) return null;
    pendingFills.delete(key);
    if (Date.now() - p.ts > PENDING_FILL_TTL) return null;
    if (sender.frameId && VaultUrl.host(sender.url || '') !== p.host) return null;
    return { id: p.id, pw: p.pw, user: p.user };
}
function clearPendingFills() { pendingFills.clear(); }
chrome.tabs.onRemoved.addListener(tabId => {
    for (const key of Array.from(pendingFills.keys())) if (key.startsWith(tabId + ':')) pendingFills.delete(key);
});

// ── Zwischenablage automatisch leeren (Offscreen) ───────────────────────────
async function scheduleClipClear(text) {
    const cfg = await new Promise(r => chrome.storage.local.get(['clipClear'], r));
    if (cfg.clipClear === false) return;
    pendingClip = text || '';
    chrome.alarms.create('clipClear', { delayInMinutes: 0.5 });
}
// Schreibt über das Offscreen-Dokument. Dieser Weg funktioniert auch dann, wenn
// die Seite selbst keinen Zugriff bekommt – etwa ohne frische Nutzerinteraktion.
async function writeClipboard(text) {
    try {
        if (!chrome.offscreen) return;
        const has = chrome.offscreen.hasDocument ? await chrome.offscreen.hasDocument() : false;
        if (!has) {
            await chrome.offscreen.createDocument({
                url: 'offscreen.html', reasons: ['CLIPBOARD'],
                justification: 'Zugangsdaten in die Zwischenablage legen und nach kurzer Zeit wieder entfernen.',
            });
        }
        await chrome.runtime.sendMessage({ target: 'offscreen', type: 'CLIP_WRITE', text: text || '' });
    } catch (e) { /* ignore */ }
}
async function clearClipboard() { await writeClipboard(''); }

// ── Status prüfen (Bearer) ──────────────────────────────────────────────────
async function checkStatus() {
    let res;
    try { res = await apiFetch('/api/vault/extension/status'); } catch (e) { return { ok: false, reason: 'network_error' }; }
    if (!res) return { ok: false, reason: 'not_configured' };
    try {
        const data = await res.json();
        if (data && typeof data.pin_enabled !== 'undefined') {
            await new Promise(r => chrome.storage.local.set({ lockEnabled: !!data.pin_enabled }, r));
        }
        if (data && data.ok) {
            serverApiVersion = Number(data.api_version || 0);
            await chrome.storage.session.set({ apiVersion: serverApiVersion, appName: String(data.app_name || '') });
        }
        return data;
    } catch { return { ok: false, reason: 'network_error' }; }
}

// Name der Instanz für die Vorschlagsliste. Jede Seite und jeder Rahmen fragt
// danach – deshalb aus dem Sitzungsspeicher, und höchstens eine Anfrage an den
// Server je Lebensdauer des Workers.
let labelRequest = null;
async function getLabel() {
    try {
        const sess = await chrome.storage.session.get(['appName']);
        if (typeof sess.appName === 'string') return sess.appName;
    } catch (e) { /* ignore */ }
    if (!labelRequest) labelRequest = checkStatus().then(d => (d && d.ok && d.app_name) ? String(d.app_name) : '', () => '');
    return labelRequest;
}

// ── Message Handler ──────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target === 'offscreen') return;
    const page = fromWebPage(sender);
    if (page && !PAGE_MESSAGES.has(msg.type)) { sendResponse({ ok: false, error: 'Nicht erlaubt.' }); return; }
    if (msg.type === 'GET_ENTRIES') {
        fetchEntries(msg.force).then(r => sendResponse({ entries: r.entries, locked: r.locked }));
        return true;
    }
    if (msg.type === 'GET_MATCHING_ENTRIES') {
        // Für Anfragen aus Seiten zählt die vom Browser gemeldete Adresse des Rahmens.
        const pageUrl = page ? (sender.url || '') : msg.url;
        fetchEntries().then(async r => {
            const matched = (r.entries || []).filter(e => VaultUrl.matches(e.url, pageUrl));
            sendResponse({ entries: page ? matched.map(entryForPage) : matched, locked: r.locked, known: r.locked ? await hostKnown(pageUrl) : null });
        });
        return true;
    }
    if (msg.type === 'CREATE_ENTRY') { createEntry(msg.entry || {}).then(sendResponse); return true; }
    if (msg.type === 'UPDATE_ENTRY') { updateEntry(msg.id, msg.entry || {}).then(sendResponse); return true; }
    if (msg.type === 'DELETE_ENTRY') { deleteEntry(msg.id).then(sendResponse); return true; }
    if (msg.type === 'RESTORE_ENTRY') { restoreEntry(msg.id).then(sendResponse); return true; }
    if (msg.type === 'OPEN_POPUP') { openVault().then(() => sendResponse({ ok: true })); return true; }
    if (msg.type === 'GET_PASSWORD') {
        // Eine Webseite erhält nur Passwörter von Einträgen, die zu ihrer Adresse gehören.
        (async () => {
            if (page && !(await entryMatchesSender(msg.id, sender))) return null;
            return fetchPassword(msg.id);
        })().then(password => sendResponse({ password }));
        return true;
    }
    if (msg.type === 'GET_TOTP') {
        (async () => {
            if (page && !(await totpAllowed(msg.id, sender))) return null;
            return fetchTotp(msg.id);
        })().then(result => sendResponse(result));
        return true;
    }
    if (msg.type === 'ARM_TOTP') {
        // Die Seite merkt nur eigene Einträge für ihren Tab vor; das Popup nennt den Tab.
        (async () => {
            if (page) { if (await entryMatchesSender(msg.id, sender)) await armTotp(sender.tab.id, msg.id, !!sender.frameId); }
            else await armTotp(msg.tabId, msg.id);
        })().then(() => sendResponse({ ok: true }));
        return true;
    }
    if (msg.type === 'GET_ARMED_TOTP') { armedTotpCode(sender).then(sendResponse); return true; }
    if (msg.type === 'GET_LABEL') { getLabel().then(app_name => sendResponse({ app_name })); return true; }
    if (msg.type === 'GET_FAVICON') {
        (async () => (page && !(await entryMatchesSender(msg.id, sender))) ? null : fetchFavicon(msg.id))().then(dataUrl => sendResponse({ dataUrl }));
        return true;
    }
    if (msg.type === 'GET_LOCK') {
        Promise.all([lockSettings(), isUnlocked()]).then(([s, unlocked]) => sendResponse({ required: lockRequired(s), unlocked }));
        return true;
    }
    if (msg.type === 'DO_UNLOCK') { doUnlock(msg.pin || '').then(sendResponse); return true; }
    if (msg.type === 'LOCK_NOW') { clearUnlocked().then(() => sendResponse({ ok: true })); return true; }
    if (msg.type === 'SET_PENDING_FILL') {
        setPendingFill(sender, { id: msg.id, pw: msg.pw || '', user: msg.user || '' });
        sendResponse({ ok: true });
        return true;
    }
    if (msg.type === 'TAKE_PENDING_FILL') { sendResponse({ fill: takePendingFill(sender) }); return true; }
    if (msg.type === 'CLIP_WRITE') { writeClipboard(msg.text || '').then(() => sendResponse({ ok: true })); return true; }
    if (msg.type === 'SCHEDULE_CLIP_CLEAR') { scheduleClipClear(msg.text || ''); sendResponse({ ok: true }); return true; }
    if (msg.type === 'CHECK_STATUS') { checkStatus().then(sendResponse); return true; }
    if (msg.type === 'GET_API_VERSION') { apiVersion().then(v => sendResponse({ apiVersion: v })); return true; }
    if (msg.type === 'GET_TARGETS') { getTargets().then(sendResponse); return true; }
    if (msg.type === 'GET_FIELDS') { apiCall(`/api/vault/extension/entries/${msg.id}/fields`).then(sendResponse); return true; }
    if (msg.type === 'GET_HEALTH') { getHealth().then(sendResponse); return true; }
    if (msg.type === 'GET_ENTRY_PASSKEYS') { apiCall(`/api/vault/extension/entries/${msg.id}/passkeys`).then(sendResponse); return true; }
    if (msg.type === 'PASSKEYS_FOR_RP' || msg.type === 'PASSKEY_CREATE') {
        if (page && !rpAllowedFor(msg.rpId, sender)) { sendResponse({ ok: false, error: 'Nicht erlaubt.' }); return; }
        if (msg.type === 'PASSKEY_CREATE') passkeyCreate(msg, sender).then(sendResponse);
        else apiCall('/api/vault/extension/passkeys?rp_id=' + encodeURIComponent(msg.rpId || '')).then(sendResponse);
        return true;
    }
    if (msg.type === 'PASSKEY_ASSERT') { passkeyAssert(msg, sender).then(sendResponse); return true; }
    if (msg.type === 'PASSKEY_DELETE') {
        apiCall(`/api/vault/extension/passkeys/${msg.id}/delete`, postOpts('')).then(r => { if (r.ok) { cachedEntries = null; cacheTime = 0; } sendResponse(r); });
        return true;
    }
    if (msg.type === 'TOGGLE_FAVORITE') { toggleFavorite(msg.id).then(sendResponse); return true; }
    if (msg.type === 'DEVICE_KEYS') { apiCall('/api/vault/extension/device-keys').then(sendResponse); return true; }
    if (msg.type === 'DEVICE_KEY_BEGIN') { apiCall('/api/vault/extension/device-keys/register/begin', postOpts('')).then(sendResponse); return true; }
    if (msg.type === 'DEVICE_KEY_COMPLETE') { apiCall('/api/vault/extension/device-keys/register/complete', postOpts(formBody(msg.data || {}))).then(sendResponse); return true; }
    if (msg.type === 'DEVICE_KEY_DELETE') { apiCall(`/api/vault/extension/device-keys/${msg.id}/delete`, postOpts('')).then(sendResponse); return true; }
    if (msg.type === 'UNLOCK_DEVICE_BEGIN') { unlockDeviceBegin().then(sendResponse); return true; }
    if (msg.type === 'UNLOCK_DEVICE') { unlockDevice(msg.assertion).then(sendResponse); return true; }
    if (msg.type === 'OPEN_UNLOCK_WINDOW') {
        chrome.windows.create({ url: chrome.runtime.getURL('unlock.html'), type: 'popup', width: 400, height: 360 }, () => { void chrome.runtime.lastError; sendResponse({ ok: true }); });
        return true;
    }
    if (msg.type === 'SET_PENDING_CAPTURE') { setPendingCapture(sender, msg.data).then(() => sendResponse({ ok: true })); return true; }
    if (msg.type === 'TAKE_PENDING_CAPTURE') { evaluateCapture(sender).then(r => sendResponse({ capture: r })); return true; }
    if (msg.type === 'CAPTURE_DECISION') { decideCapture(sender, msg.decision).then(sendResponse); return true; }
    if (msg.type === 'CLEAR_CACHE') {
        cachedEntries = null; cacheTime = 0; faviconCache.clear(); serverApiVersion = null; labelRequest = null;
        chrome.storage.session.remove(['apiVersion', 'appName', 'knownHosts', 'armedTotp', 'pendingCaptures'], () => { void chrome.runtime.lastError; refreshTabUi(); });
        sendResponse({ ok: true });
        return true;
    }
});

// Der manuell eingetragene API-Token wird nicht mehr unterstützt; ein aus einer
// früheren Version übernommener Wert wird beim Update aus dem Speicher entfernt.
// Der manuelle API-Token entfaellt, und ein ausstehender Fuellauftrag liegt nicht
// mehr im Speicher auf der Platte – Reste frueherer Versionen hier entfernen.
chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.remove(['apiToken', '__pendingFill', '__armedTotp']);
});

// Cache alle 5 Minuten leeren; Zwischenablage-Clear nach Timeout.
chrome.alarms.create('clearCache', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'clearCache') { cachedEntries = null; cacheTime = 0; faviconCache.clear(); return; }
    if (alarm.name === 'clipClear') { await clearClipboard(); pendingClip = null; }
});