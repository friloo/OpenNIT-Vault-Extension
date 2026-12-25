/*
 * Zugang zum OpenNIT-Server: Zugangstoken, Aufrufe, Stand der Schnittstelle.
 */
import { local, session, on } from './store.js';
import { settleRefresh, noteInstanceName } from './instances.js';
import { t } from '../lib/i18n.js';

/** @type {{url: string, key: string, p: Promise<string|null>}|null} */
let refreshInFlight = null;   // nur eine Erneuerung gleichzeitig (der Schlüssel rotiert)
let serverApiVersion = null;
let labelRequest = null;
// Zählt die Wechsel der Instanz. Eine Antwort, die zu einem älteren Stand gehört,
// darf nicht mehr in den Zwischenspeicher der neuen Instanz gelangen.
let epoch = 0;
export function currentEpoch() { return epoch; }
on('reset', () => { epoch++; refreshInFlight = null; serverApiVersion = null; labelRequest = null; });

export async function getServerUrl() {
    const c = await local.get(['serverUrl']);
    return c.serverUrl || null;
}

/**
 * Adresse und der dazu ausgestellte Zugangstoken – immer als Paar, damit ein Token
 * nie an eine andere Adresse geht als die, für die er gilt. Der Token kommt aus der
 * Sitzung; ist er abgelaufen oder gehört er zu einer anderen Adresse, wird er über
 * den rotierenden Erneuerungsschlüssel neu geholt.
 * @return {Promise<{serverUrl: string, token: string}|null>}
 */
async function getAccess() {
    const cfg = await local.get(['serverUrl', 'apiRefreshToken', 'apiRefreshExpiresAt']);
    if (!cfg.serverUrl || !cfg.apiRefreshToken) return null;
    const sess = await session.get(['accessToken', 'accessExpiresAt', 'accessFor']);
    if (sess.accessToken && sess.accessFor === cfg.serverUrl && sess.accessExpiresAt && Date.now() < sess.accessExpiresAt - 30000) {
        return { serverUrl: cfg.serverUrl, token: sess.accessToken };
    }
    // Eine laufende Erneuerung gilt nur für dieselbe Adresse und denselben Schlüssel.
    if (!refreshInFlight || refreshInFlight.url !== cfg.serverUrl || refreshInFlight.key !== cfg.apiRefreshToken) {
        const flight = { url: cfg.serverUrl, key: cfg.apiRefreshToken, p: null };
        flight.p = refreshAccessToken(cfg).finally(() => { if (refreshInFlight === flight) refreshInFlight = null; });
        refreshInFlight = flight;
    }
    const token = await refreshInFlight.p;
    return token ? { serverUrl: cfg.serverUrl, token } : null;
}
export async function getAccessToken() {
    const a = await getAccess();
    return a ? a.token : null;
}

/**
 * Tauscht den Erneuerungsschlüssel gegen einen neuen Zugang.
 * @return {Promise<{data: any}|{refused: true}|null>} null: Server nicht erreicht oder Störung
 */
async function requestRefresh(cfg) {
    try {
        const body = new URLSearchParams();
        body.append('grant_type', 'refresh_token');
        body.append('refresh_token', cfg.apiRefreshToken);
        const res = await fetch(`${cfg.serverUrl}/api/vault/extension/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
        });
        if (res.ok) {
            const data = await res.json();
            return (data && data.access_token && data.refresh_token) ? { data } : null;
        }
        // Nur eine klare Absage (ungültig, abgelaufen, doppelt verwendet) meldet ab. Ein
        // Serverfehler oder eine Drosselung lässt die Anmeldung stehen.
        if (res.status === 400 || res.status === 401) return { refused: true };
        return null;
    } catch (e) { return null; }
}
async function refreshAccessToken(cfg) {
    const r = await requestRefresh(cfg);
    if (!r) return null;
    return settleRefresh(cfg, 'data' in r ? r.data : null);
}

/**
 * Sperrt eine Instanz, die gerade nicht aktiv ist, mit ihrem eigenen Schlüssel. Der
 * Zugang geht nur an die Adresse dieser Instanz und wird nirgends abgelegt; der
 * erneuerte Schlüssel landet wieder bei ihr.
 * @param {{serverUrl: string, refreshToken: string}} inst
 * @return {Promise<boolean>} true: dort ist nichts mehr offen
 */
export async function lockInactive(inst) {
    const cfg = { serverUrl: inst.serverUrl, apiRefreshToken: inst.refreshToken };
    const r = await requestRefresh(cfg);
    if (!r) return false;
    if (!('data' in r)) { await settleRefresh(cfg, null); return true; }   // Anmeldung gilt nicht mehr
    await settleRefresh(cfg, r.data);
    try {
        const res = await fetch(cfg.serverUrl + '/api/vault/extension/lock', { method: 'POST', headers: { 'Authorization': 'Bearer ' + r.data.access_token } });
        return res.ok || res.status === 401 || res.status === 404;
    } catch (e) { return false; }
}

/**
 * Aufruf mit Adresse und gültigem Zugang. null = nicht eingerichtet oder nicht angemeldet.
 * @param {string} path
 * @param {RequestInit} [opts]
 * @return {Promise<Response|null>}
 */
export async function apiFetch(path, opts = {}) {
    const access = await getAccess();
    if (!access) return null;
    // Inzwischen eine andere Instanz: Die Antwort würde niemandem mehr nützen.
    if ((await getServerUrl()) !== access.serverUrl) return null;
    const headers = Object.assign({}, opts.headers, { 'Authorization': 'Bearer ' + access.token });
    // Server ab Stand 5 binden die Entsperrung an ein Geheimnis, das nur im Sitzungsspeicher
    // liegt. Es geht ausschließlich an die Instanz, die es ausgestellt hat.
    const u = (await session.get(['unlock'])).unlock;
    if (u && u.secret && u.url === access.serverUrl) headers['X-Vault-Unlock'] = u.secret;
    return fetch(access.serverUrl + path, Object.assign({}, opts, { headers }));
}

export function formBody(obj) {
    const b = new URLSearchParams();
    Object.entries(obj || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') b.append(k, String(v)); });
    return b.toString();
}
export function postOpts(body) {
    return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body };
}

/** Statusabfrage; merkt sich PIN-Pflicht, Stand der Schnittstelle und Namen der Instanz. */
export async function checkStatus() {
    const at = epoch;
    let res;
    try { res = await apiFetch('/api/vault/extension/status'); } catch (e) { return { ok: false, reason: 'network_error' }; }
    if (!res) return { ok: false, reason: 'not_configured' };
    try {
        const data = await res.json();
        if (at !== epoch) return { ok: false, reason: 'network_error' };
        if (data && typeof data.pin_enabled !== 'undefined') await local.set({ lockEnabled: !!data.pin_enabled });
        if (data && data.ok) {
            serverApiVersion = Number(data.api_version || 0);
            await session.set({ apiVersion: serverApiVersion, appName: String(data.app_name || '').replace(/\s+/g, ' ').trim().slice(0, 40) });
            await noteInstanceName(data.app_name);
        }
        return data;
    } catch { return { ok: false, reason: 'network_error' }; }
}

// Der Server nennt in /status den Stand seiner Schnittstelle; Funktionen, die er
// noch nicht kennt, bleiben in Popup und Seite verborgen.
export async function apiVersion() {
    if (serverApiVersion !== null) return serverApiVersion;
    const sess = await session.get(['apiVersion']);
    if (typeof sess.apiVersion === 'number') return (serverApiVersion = sess.apiVersion);
    await checkStatus();
    return serverApiVersion ?? 0;
}

// Name der Instanz für die Elemente auf der Webseite – aus dem Sitzungsspeicher,
// und höchstens eine Anfrage an den Server je Lebensdauer des Workers.
export async function getLabel() {
    try {
        const sess = await session.get(['appName']);
        if (typeof sess.appName === 'string') return sess.appName;
    } catch (e) { /* ignore */ }
    if (!labelRequest) labelRequest = checkStatus().then(d => (d && d.ok && d.app_name) ? String(d.app_name) : '', () => '');
    return labelRequest;
}

export const ERR = {
    locked: () => ({ ok: false, locked: true, error: t('Tresor gesperrt.') }),
    notConfigured: () => ({ ok: false, error: t('Nicht konfiguriert.') }),
    network: () => ({ ok: false, error: t('Verbindungsfehler.') }),
    denied: () => ({ ok: false, error: t('Nicht erlaubt.') }),
    tooOld: () => ({ ok: false, error: t('Server zu alt.') }),
};
