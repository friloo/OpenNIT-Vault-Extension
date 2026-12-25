/*
 * Einträge des Tresors: Zwischenspeicher, Zuordnung zur Seite, Lesen und Schreiben.
 */
import { local, session, on, emit } from './store.js';
import { apiFetch, apiVersion, formBody, postOpts, currentEpoch, ERR } from './api.js';
import { isUnlocked, onServerLocked } from './lock.js';
import { activeInstanceId } from './instances.js';
import * as VaultUrl from '../lib/urlmatch.js';
import { t } from '../lib/i18n.js';

const CACHE_TTL = 5 * 60 * 1000;
let cachedEntries = null;
let cacheTime = 0;
const faviconCache = new Map();
let healthCache = null, healthTime = 0;
let targetsCache = null, targetsTime = 0;
let modesCache = null;   // { [entryId]: mode } der aktiven Instanz

export function dropEntryCache() { cachedEntries = null; cacheTime = 0; healthCache = null; targetsCache = null; }
function dropAll() { dropEntryCache(); faviconCache.clear(); targetsCache = null; modesCache = null; }
on('reset', dropAll);
on('locked', () => { dropEntryCache(); faviconCache.clear(); });
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.matchModes || changes.activeInstance || changes.serverUrl)) modesCache = null;
});
/** Alle fünf Minuten: Einträge und Symbole neu vom Server holen. */
export function expireCaches() { cachedEntries = null; cacheTime = 0; faviconCache.clear(); }

/** @return {Promise<{entries: any[]|null, locked: boolean}>} */
export async function fetchEntries(force = false) {
    if (!(await isUnlocked())) return { entries: null, locked: true };
    if (!force && cachedEntries && (Date.now() - cacheTime) < CACHE_TTL) return { entries: cachedEntries, locked: false };
    const at = currentEpoch();
    try {
        const res = await apiFetch('/api/vault/extension/entries');
        if (!res) return { entries: null, locked: false };
        if (res.status === 423) { await onServerLocked(); return { entries: null, locked: true }; }
        if (!res.ok) { cachedEntries = null; return { entries: null, locked: false }; }
        const data = await res.json();
        if (at !== currentEpoch()) return { entries: null, locked: false };
        if (data.ok) {
            cachedEntries = data.entries; cacheTime = Date.now();
            rememberKnownHosts(cachedEntries);
            return { entries: cachedEntries, locked: false };
        }
    } catch (e) { /* ignore */ }
    return { entries: null, locked: false };
}
export async function entryById(id) {
    const r = await fetchEntries();
    return (r.entries || []).find(x => String(x.id) === String(id)) || null;
}

// ── Abgleich je Eintrag ────────────────────────────────────────────────────
// Der Server kennt diese Einstellung nicht; sie liegt in diesem Browser, je Instanz.
async function matchModes() {
    if (modesCache) return modesCache;
    const [c, inst] = await Promise.all([local.get(['matchModes']), activeInstanceId()]);
    const all = (c.matchModes && typeof c.matchModes === 'object') ? c.matchModes : {};
    modesCache = (inst && all[inst]) || {};
    return modesCache;
}
export async function getMatchMode(entryId) {
    return (await matchModes())[String(entryId)] || 'sub';
}
export async function setMatchMode(entryId, mode) {
    if (!VaultUrl.MATCH_MODES.includes(mode)) return { ok: false, error: t('Unbekannte Einstellung.') };
    const inst = await activeInstanceId();
    if (!inst) return ERR.notConfigured();
    const c = await local.get(['matchModes']);
    const all = (c.matchModes && typeof c.matchModes === 'object') ? c.matchModes : {};
    const mine = all[inst] || {};
    if (mode === 'sub') delete mine[String(entryId)]; else mine[String(entryId)] = mode;
    all[inst] = mine;
    await local.set({ matchModes: all });
    modesCache = mine;
    if (cachedEntries) rememberKnownHosts(cachedEntries);
    emit('entries-changed');
    return { ok: true, mode };
}

/**
 * Einträge, die zu einer Adresse gehören.
 * @param {any[]} entries
 * @param {string} url
 * @param {{ignoreNever?: boolean}} [opts]  'nie vorschlagen' wie die Grundregel werten
 */
export async function matching(entries, url, opts) {
    const modes = await matchModes();
    return (entries || []).filter(e => {
        let m = modes[String(e.id)] || 'sub';
        if (m === 'never' && opts && opts.ignoreNever) m = 'sub';
        return VaultUrl.matches(e.url, url, m);
    });
}
export async function entryMatches(entry, url, opts) {
    return !!entry && (await matching([entry], url, opts)).length === 1;
}
/** Gehört der Eintrag zur Adresse des Absenders? `sender.url` setzt der Browser. */
export async function entryMatchesSender(entryId, sender, opts) {
    return entryMatches(await entryById(entryId), sender.url || '', opts);
}
/** https-Eintrag auf einer unverschlüsselten Seite? */
export async function insecureFor(entry, url) {
    return VaultUrl.schemeDowngrade(entry.url, url, await getMatchMode(entry.id));
}

// Adressen, für die es Einträge gibt – damit der Hinweis „Tresor gesperrt" nur dort
// erscheint, wo auch etwas zu holen ist. Die Liste enthält ausschließlich Hosts,
// liegt im Sitzungsspeicher (nur Arbeitsspeicher) und endet mit dem Browser.
async function rememberKnownHosts(entries) {
    const modes = await matchModes();
    const known = [];
    (entries || []).forEach(e => {
        const mode = modes[String(e.id)] || 'sub';
        if (mode === 'never') return;
        VaultUrl.list(e.url).forEach(u => {
            const h = VaultUrl.host(u).replace(/^\*\./, '');
            if (h) known.push([h, mode]);
        });
    });
    session.set({ knownHosts: known }).catch(() => {});
}
/** @return {Promise<boolean|null>} true/false, oder null ohne Wissen aus dieser Sitzung */
export async function hostKnown(url) {
    try {
        const sess = await session.get(['knownHosts']);
        if (!Array.isArray(sess.knownHosts)) return null;
        return sess.knownHosts.some(k => Array.isArray(k) && VaultUrl.matches(k[0], url, k[1]));
    } catch (e) { return null; }
}

// ── Lesen ──────────────────────────────────────────────────────────────────
async function getJson(path) {
    if (!(await isUnlocked())) return null;
    try {
        const res = await apiFetch(path);
        if (!res) return null;
        if (res.status === 423) { await onServerLocked(); return null; }
        if (!res.ok) return null;
        const data = await res.json();
        return data.ok ? data : null;
    } catch (e) { return null; }
}
/** @return {Promise<string|null>} */
export async function fetchPassword(entryId) {
    const d = await getJson(`/api/vault/extension/entries/${entryId}/password`);
    if (d && typeof d.password === 'string') await markUsed(entryId);
    return d ? d.password : null;
}

// ── Selbst benutzte Einträge ─────────────────────────────────────────────
// Meldet sich jemand von Hand an, fragt die Erweiterung den Server, ob das getippte
// Passwort noch dem gespeicherten entspricht (um „Aktualisieren?" anzubieten). Dabei
// geht das getippte Passwort an den Server. Das geschieht nur für Einträge, deren
// Passwort in diesem Browser schon einmal benutzt wurde – ausgefüllt, kopiert,
// angesehen oder hier gespeichert. Ein Eintrag, den jemand anderes in einen geteilten
// Ordner gelegt hat, bringt die Erweiterung so nicht dazu, Passwörter herauszugeben.
// Der Vermerk gilt für die Domains, die der Eintrag beim Benutzen nannte. Hängt später
// jemand eine andere Adresse an einen geteilten Eintrag, zählt er dort nicht als benutzt.
const USED_MAX = 5000;
let usedQueue = Promise.resolve();
const usedDomains = url => Array.from(new Set(VaultUrl.list(url)
    .map(u => VaultUrl.host(u).replace(/^\*\./, '')).filter(Boolean).map(h => VaultUrl.registrable(h) || h)));
/** Vermerke der aktiven Instanz: Eintragsnummer → Domains. Der Stand vor 2.10.1 (Liste ohne Domains) zählt nicht mehr. */
function usedOf(all, inst) {
    const mine = all[inst];
    return (mine && typeof mine === 'object' && !Array.isArray(mine)) ? mine : {};
}
/**
 * @param {number|string} entryId
 * @param {string} [url]  Adresse des Eintrags, wenn sie der Aufrufer schon kennt
 */
export function markUsed(entryId, url) {
    const id = String(entryId);
    usedQueue = usedQueue.then(async () => {
        const inst = await activeInstanceId();
        if (!inst || !/^\d+$/.test(id)) return;
        if (url === undefined) { const e = await entryById(id); url = e ? e.url : ''; }
        const c = await local.get(['usedEntries']);
        const all = (c.usedEntries && typeof c.usedEntries === 'object') ? c.usedEntries : {};
        const mine = usedOf(all, inst);
        const before = Array.isArray(mine[id]) ? mine[id] : [];
        const domains = Array.from(new Set(before.concat(usedDomains(url)))).slice(-20);
        if (mine[id] && domains.length === before.length) return;
        delete mine[id];            // rückt ans Ende: die ältesten fallen zuerst heraus
        mine[id] = domains;
        const ids = Object.keys(mine);
        ids.slice(0, Math.max(0, ids.length - USED_MAX)).forEach(k => { delete mine[k]; });
        all[inst] = mine;
        await local.set({ usedEntries: all });
    }).catch(() => {});
    return usedQueue;
}
/**
 * Wurde das Passwort des Eintrags in diesem Browser schon benutzt – und zwar für die
 * Domain dieser Seite?
 * @param {number|string} entryId
 * @param {string} [pageHost]  ohne Angabe: für irgendeine Domain
 * @return {Promise<boolean>}
 */
export async function wasUsed(entryId, pageHost) {
    await usedQueue;
    const [c, inst] = await Promise.all([local.get(['usedEntries']), activeInstanceId()]);
    const all = (c.usedEntries && typeof c.usedEntries === 'object') ? c.usedEntries : {};
    const domains = inst ? usedOf(all, inst)[String(entryId)] : null;
    if (!Array.isArray(domains)) return false;
    if (pageHost === undefined) return true;
    const h = VaultUrl.host(pageHost);
    return !!h && domains.includes(VaultUrl.registrable(h) || h);
}
/** @return {Promise<{code: string, remaining: number}|null>} */
export async function fetchTotp(entryId) {
    const d = await getJson(`/api/vault/extension/entries/${entryId}/totp`);
    return d ? { code: d.code, remaining: d.remaining } : null;
}
const FAVICON_TYPES = ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/gif', 'image/jpeg', 'image/webp'];
export async function fetchFavicon(entryId) {
    entryId = String(entryId);
    if (!/^\d+$/.test(entryId) || !(await isUnlocked())) return null;
    if (faviconCache.has(entryId)) return faviconCache.get(entryId);
    const at = currentEpoch();
    try {
        const res = await apiFetch(`/api/vault/extension/entries/${entryId}/favicon?fetch=1`);
        if (at !== currentEpoch()) return null;
        if (!res || !res.ok) { faviconCache.set(entryId, null); return null; }
        // Der Bildtyp kommt aus einer festen Liste: Was der Server als Typ nennt, landet
        // sonst wörtlich in der Adresse des Bildes.
        const raw = await res.blob();
        const type = String(raw.type || '').split(';')[0].trim().toLowerCase();
        if (!FAVICON_TYPES.includes(type) || raw.size > 512 * 1024) { faviconCache.set(entryId, null); return null; }
        const blob = new Blob([raw], { type });
        const dataUrl = await new Promise(resolve => {
            const fr = new FileReader();
            fr.onload = () => resolve(fr.result);
            fr.onerror = () => resolve(null);
            fr.readAsDataURL(blob);
        });
        if (at === currentEpoch()) faviconCache.set(entryId, dataUrl);
        return dataUrl;
    } catch (e) { return null; }
}

/** Aufruf der neueren Endpunkte: liefert die Antwort des Servers oder {ok:false, locked|error}. */
export async function apiCall(path, opts = {}) {
    if (!(await isUnlocked())) return ERR.locked();
    try {
        const res = await apiFetch(path, opts);
        if (!res) return ERR.notConfigured();
        if (res.status === 423) { await onServerLocked(); return ERR.locked(); }
        const data = await res.json().catch(() => ({}));
        if (data && data.ok) return data;
        const out = { ok: false, error: (data && data.error) || ('HTTP ' + res.status) };
        if (data && data.pin_required) out.pinRequired = true;
        return out;
    } catch (e) { return ERR.network(); }
}

export async function getTargets() {
    if (!(await isUnlocked())) return ERR.locked();
    if (targetsCache && Date.now() - targetsTime < 60 * 1000) return targetsCache;
    if ((await apiVersion()) < 2) return ERR.tooOld();
    const at = currentEpoch();
    const r = await apiCall('/api/vault/extension/targets');
    if (r.ok && at === currentEpoch()) { targetsCache = r; targetsTime = Date.now(); }
    return r;
}
export async function getHealth() {
    if (!(await isUnlocked())) return ERR.locked();
    if (healthCache && Date.now() - healthTime < CACHE_TTL) return healthCache;
    if ((await apiVersion()) < 2) return ERR.tooOld();
    const at = currentEpoch();
    const r = await apiCall('/api/vault/extension/entries/health');
    if (r.ok && at === currentEpoch()) { healthCache = r; healthTime = Date.now(); }
    return r;
}

// ── Schreiben ──────────────────────────────────────────────────────────────
async function writeEntry(path, body) {
    try {
        const res = await apiFetch(path, postOpts(body));
        if (!res) return ERR.notConfigured();
        if (res.status === 423) { await onServerLocked(); return ERR.locked(); }
        const data = await res.json().catch(() => ({}));
        if (data.ok) {
            dropEntryCache();
            emit('entries-changed');
            return { ok: true, id: data.id };
        }
        return { ok: false, error: data.error || t('Fehler beim Speichern.') };
    } catch (e) { return ERR.network(); }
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
 * Legt einen Eintrag an.
 * @param {{title?:string,username?:string,password?:string,url?:string,notes?:string,totp?:string,team_id?:any,folder_id?:any,expires_at?:string,fields?:any[]}} fields
 * @return {Promise<{ok:boolean,id?:number,locked?:boolean,error?:string}>}
 */
export async function createEntry(fields) {
    if (!(await isUnlocked())) return ERR.locked();
    const body = new URLSearchParams();
    ['title', 'username', 'password', 'url', 'notes'].forEach(k => body.append(k, fields?.[k] ?? ''));
    if (fields?.totp) body.append('totp', fields.totp);
    if (fields?.team_id) body.append('team_id', String(fields.team_id));
    if (fields?.folder_id) body.append('folder_id', String(fields.folder_id));
    appendExtras(body, fields);
    const r = await writeEntry('/api/vault/extension/entries', body.toString());
    // Hier angelegt: Das Passwort kam aus diesem Browser.
    if (r.ok && r.id != null) await markUsed(r.id, String(fields?.url ?? ''));
    return r;
}

/**
 * Ändert einen bestehenden Eintrag. Ein leeres Passwortfeld lässt das gespeicherte
 * Passwort unangetastet; Ordner, Ablaufdatum und Zusatzfelder bleiben erhalten,
 * solange sie nicht mitgesendet werden. Das 2FA-Secret wird neu gesetzt (`totp`),
 * entfernt (`totp_clear`) oder behalten.
 * @param {number|string} entryId
 * @param {any} fields
 * @return {Promise<{ok:boolean,locked?:boolean,error?:string}>}
 */
export async function updateEntry(entryId, fields) {
    if (!(await isUnlocked())) return ERR.locked();
    const body = new URLSearchParams();
    ['title', 'username', 'password', 'url', 'notes'].forEach(k => body.append(k, fields?.[k] ?? ''));
    if (fields?.totp) body.append('totp', fields.totp);
    else if (fields?.totp_clear) body.append('totp_clear', '1');
    // Ordner nur senden, wenn er sich ändern soll ('' = kein Ordner).
    if (fields?.folder_id !== undefined && fields?.folder_id !== null) body.append('folder_id', String(fields.folder_id));
    appendExtras(body, fields);
    const r = await writeEntry(`/api/vault/extension/entries/${entryId}`, body.toString());
    // Hier gesetzt oder schon hier benutzt: Die Adresse, die dieser Browser gerade schrieb, zählt mit.
    if (r.ok && (fields?.password || await wasUsed(entryId))) await markUsed(entryId, String(fields?.url ?? ''));
    return r;
}

/** Nur das Passwort eines Eintrags ersetzen; die übrigen Felder kommen aus der Liste. */
export async function updatePassword(entryId, password) {
    const r = await fetchEntries();
    if (r.locked) return ERR.locked();
    const e = (r.entries || []).find(x => String(x.id) === String(entryId));
    if (!e) return { ok: false, error: t('Eintrag nicht gefunden.') };
    return updateEntry(entryId, { title: e.title, username: e.username || '', password, url: e.url || '', notes: e.notes || '' });
}

/** Löscht einen Eintrag; der Server legt ihn in den Papierkorb. */
export async function deleteEntry(entryId) {
    if (!(await isUnlocked())) return ERR.locked();
    return writeEntry(`/api/vault/extension/entries/${entryId}/delete`, '');
}
/** Holt einen eben gelöschten Eintrag aus dem Papierkorb zurück (Server ≥ 4). */
export async function restoreEntry(entryId) {
    if (!(await isUnlocked())) return ERR.locked();
    if ((await apiVersion()) < 4) return ERR.tooOld();
    return writeEntry(`/api/vault/extension/entries/${entryId}/restore`, '');
}

export async function toggleFavorite(entryId) {
    if ((await apiVersion()) < 3) return ERR.tooOld();
    const r = await apiCall(`/api/vault/extension/entries/${entryId}/favorite`, postOpts(''));
    if (r.ok) (cachedEntries || []).forEach(e => { if (String(e.id) === String(entryId)) e.favorite = !!r.favorite; });
    return r;
}
export async function deletePasskey(id) {
    const r = await apiCall(`/api/vault/extension/passkeys/${id}/delete`, postOpts(''));
    if (r.ok) dropEntryCache();
    return r;
}
export { formBody };
