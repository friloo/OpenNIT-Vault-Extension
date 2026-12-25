/*
 * Zugang zum OpenNIT-Server: Zugangstoken, Aufrufe, Stand der Schnittstelle.
 */
import { local, session, on } from './store.js';
import { parkTokens, noteInstanceName } from './instances.js';
import { t } from '../lib/i18n.js';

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

// Kurzlebiger Access-Token aus der Sitzung; ist er abgelaufen, wird er über den
// rotierenden Refresh-Token erneuert.
export async function getAccessToken() {
    const cfg = await local.get(['serverUrl', 'apiRefreshToken', 'apiRefreshExpiresAt']);
    if (!cfg.serverUrl || !cfg.apiRefreshToken) return null;
    const sess = await session.get(['accessToken', 'accessExpiresAt']);
    if (sess.accessToken && sess.accessExpiresAt && Date.now() < sess.accessExpiresAt - 30000) return sess.accessToken;
    if (!refreshInFlight) {
        const p = refreshAccessToken(cfg).finally(() => { if (refreshInFlight === p) refreshInFlight = null; });
        refreshInFlight = p;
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
        const data = res.ok ? await res.json() : null;
        // Inzwischen eine andere Instanz oder eine neue Anmeldung? Dann gehört die
        // Antwort nicht mehr zu dem, was jetzt aktiv ist.
        const now = await local.get(['serverUrl', 'apiRefreshToken']);
        if (now.serverUrl !== cfg.serverUrl || now.apiRefreshToken !== cfg.apiRefreshToken) {
            await parkTokens(cfg, data);
            return null;
        }
        if (!data) {
            // ungültig, abgelaufen oder doppelt verwendet: neu anmelden
            await local.remove(['apiRefreshToken', 'apiRefreshExpiresAt']);
            await session.remove(['accessToken', 'accessExpiresAt']);
            return null;
        }
        await local.set({
            apiRefreshToken: data.refresh_token,
            apiRefreshExpiresAt: Date.now() + (data.refresh_expires_in || 0) * 1000,
        });
        await session.set({
            accessToken: data.access_token,
            accessExpiresAt: Date.now() + (data.expires_in || 0) * 1000,
        });
        return data.access_token;
    } catch (e) { return null; }
}

/**
 * Aufruf mit Adresse und gültigem Zugang. null = nicht eingerichtet oder nicht angemeldet.
 * @param {string} path
 * @param {RequestInit} [opts]
 * @return {Promise<Response|null>}
 */
export async function apiFetch(path, opts = {}) {
    const serverUrl = await getServerUrl();
    const token = await getAccessToken();
    if (!serverUrl || !token) return null;
    // Zwischen Adresse und Token kann die Instanz gewechselt haben.
    if ((await getServerUrl()) !== serverUrl) return null;
    const headers = Object.assign({}, opts.headers, { 'Authorization': 'Bearer ' + token });
    return fetch(serverUrl + path, Object.assign({}, opts, { headers }));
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
            await session.set({ apiVersion: serverApiVersion, appName: String(data.app_name || '') });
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
