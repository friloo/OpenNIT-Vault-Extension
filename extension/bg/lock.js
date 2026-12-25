/*
 * Sperre des Tresors. Der Server erzwingt sie; die Erweiterung spiegelt nur,
 * ob gerade entsperrt ist, und merkt sich das im Sitzungsspeicher.
 */
import { local, session, emit } from './store.js';
import { apiFetch, formBody, postOpts, lockInactive, ERR } from './api.js';
import { t } from '../lib/i18n.js';

export async function lockSettings() {
    return local.get(['lockDuration', 'lockEnabled']);
}
export function lockRequired(s) { return !!s.lockEnabled; }
function durationSecs(dur) {
    switch (String(dur)) {
        case '5':  return 300;
        case '60': return 3600;
        case 'session': return 43200;
        default:   return 900;
    }
}
export async function isUnlocked() {
    const s = await lockSettings();
    if (!lockRequired(s)) return true;
    const sess = await session.get(['unlock']);
    const u = sess.unlock;
    if (!u) return false;
    if (u.sticky) return true;
    return !!u.until && Date.now() < u.until;
}
export async function lockState() {
    const [s, unlocked] = await Promise.all([lockSettings(), isUnlocked()]);
    return { required: lockRequired(s), unlocked };
}
/** Das Geheimnis, das der Server zur Entsperrung ausgibt: nur Zeichen, die in eine Kopfzeile dürfen. */
function unlockSecret(v) {
    return typeof v === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(v) ? v : '';
}
async function setUnlockedLocal(dur, secret) {
    /** @type {{sticky?: boolean, until?: number, secret?: string, url?: string}} */
    const unlock = (String(dur) === 'session') ? { sticky: true } : { until: Date.now() + durationSecs(dur) * 1000 };
    const c = await local.get(['serverUrl']);
    // Ab Server-Stand 5: Ohne dieses Geheimnis gilt die Entsperrung am Server nicht. Es liegt nur
    // im Sitzungsspeicher und ist mit dem Schließen des Browsers weg.
    if (unlockSecret(secret) && c.serverUrl) { unlock.secret = unlockSecret(secret); unlock.url = String(c.serverUrl); }
    await session.set({ unlock });
    // Eine frische Entsperrung ersetzt eine Sperre, die noch nachzuholen war.
    if (c.serverUrl) await setPending(c.serverUrl, false);
    // Läuft die Zeit ab, soll das überall ankommen (Zähler, Kontextmenü, Zwischenspeicher).
    if (unlock.until) chrome.alarms.create(EXPIRE_ALARM, { when: unlock.until + 500 });
    else chrome.alarms.clear(EXPIRE_ALARM);
    emit('unlocked');
}

export const EXPIRE_ALARM = 'lockExpire', RETRY_ALARM = 'lockRetry';

// Sperren, die den Server noch nicht erreicht haben: je Adresse der Zeitpunkt des ersten
// Versuchs. Länger als das längste Fenster des Servers muss niemand nachhaken.
const PENDING_MAX_MS = 43200 * 1000;
async function pendingLocks() {
    const p = (await local.get(['lockPending'])).lockPending;
    if (typeof p === 'string' && p) return { [p]: Date.now() };   // Stand vor 2.10.1
    const out = {};
    if (p && typeof p === 'object') {
        for (const url of Object.keys(p)) { if (typeof p[url] === 'number' && Date.now() - p[url] < PENDING_MAX_MS) out[url] = p[url]; }
    }
    return out;
}
let pendingQueue = Promise.resolve();
function setPending(url, open) {
    pendingQueue = pendingQueue.then(async () => {
        const p = await pendingLocks();
        if (open) { if (!p[url]) p[url] = Date.now(); } else delete p[url];
        if (Object.keys(p).length) await local.set({ lockPending: p }); else await local.remove(['lockPending']);
    }).catch(() => {});
    return pendingQueue;
}
function retryLater(since) {
    // Erst jede Minute, nach zehn Minuten alle fünf.
    chrome.alarms.create(RETRY_ALARM, { delayInMinutes: Date.now() - (since || Date.now()) < 600000 ? 1 : 5 });
}
/** Der Server könnte offen sein, ohne dass die Erweiterung es weiß (Antwort ging verloren). */
async function maybeOpenAtServer() {
    const c = await local.get(['serverUrl']);
    if (!c.serverUrl) return;
    await setPending(c.serverUrl, true);
    retryLater();
}

/**
 * Sperrt den Tresor beim Server. Der Server führt die Entsperrung selbst mit; ohne
 * diesen Aufruf bliebe sie dort bis zum Ablauf der Frist offen.
 *
 * Erreicht der Aufruf den Server nicht, bleibt ein Vermerk stehen und die Sperre
 * wird nachgeholt (beim nächsten Start, bei der nächsten Statusabfrage, per Wecker).
 * @return {Promise<boolean>} false: Server nicht erreicht, die Sperre steht noch aus
 */
async function serverLock() {
    const c = await local.get(['serverUrl', 'apiRefreshToken']);
    if (!c.serverUrl || !c.apiRefreshToken) return true;   // nicht angemeldet: nichts offen
    // Der Vermerk steht vor dem Aufruf: Endet der Hintergrunddienst mittendrin, wird nachgeholt.
    await setPending(c.serverUrl, true);
    let done = false;
    try {
        const res = await apiFetch('/api/vault/extension/lock', { method: 'POST' });
        // 401: Anmeldung gilt nicht mehr, 404: Server kennt keine Sperre – beides heißt „nichts offen".
        done = !!res && (res.ok || res.status === 401 || res.status === 404);
    } catch (e) { done = false; }
    if (done) await setPending(c.serverUrl, false);
    else retryLater((await pendingLocks())[c.serverUrl]);
    return done;
}
/**
 * Holt Sperren nach, die den Server nicht erreicht haben – auch für Instanzen, die gerade
 * nicht aktiv sind. Jede wird mit ihrem eigenen Schlüssel bei ihrer eigenen Adresse gesperrt.
 */
export async function retryPendingLock() {
    const pending = await pendingLocks();
    const urls = Object.keys(pending);
    if (!urls.length) { await setPending('', false); return; }   // räumt abgelaufene Vermerke weg
    const c = await local.get(['serverUrl', 'instances']);
    const list = Array.isArray(c.instances) ? c.instances : [];
    let oldest = 0;
    for (const url of urls) {
        if (url === c.serverUrl) {
            // Inzwischen wieder entsperrt: Die Sperre ist überholt.
            if ((await session.get(['unlock'])).unlock) { await setPending(url, false); continue; }
            if (!(await serverLock())) oldest = Math.min(oldest || pending[url], pending[url]);
            continue;
        }
        const inst = list.find(i => i && i.serverUrl === url && i.refreshToken);
        // Abgemeldet oder entfernt: Die Anmeldung wurde dabei widerrufen, dort ist nichts offen.
        if (!inst || await lockInactive(inst)) await setPending(url, false);
        else oldest = Math.min(oldest || pending[url], pending[url]);
    }
    if (oldest) retryLater(oldest);
}
/**
 * Einmal je Browsersitzung: Wurde der Browser geschlossen, weiß die Erweiterung nichts
 * mehr von einer Entsperrung – der Server aber schon. Deshalb wird dort gesperrt.
 */
export async function syncLockAtStart() {
    const s = await session.get(['lockSynced', 'unlock']);
    if (s.lockSynced) return retryPendingLock();
    await session.set({ lockSynced: true });
    if (!s.unlock && lockRequired(await lockSettings())) await serverLock();
}
/** Wecker zum Ablauf der Entsperrung: den Stand überall nachziehen. */
export async function onUnlockExpired() {
    if (!(await session.get(['unlock'])).unlock || (await isUnlocked())) return;
    await onServerLocked();
}
/**
 * Sperrt hier und beim Server.
 * @return {Promise<boolean>} false: hier gesperrt, der Server war aber nicht erreichbar
 */
export async function lockNow() {
    await session.remove(['unlock', 'armedTotp', 'pendingCaptures']);
    chrome.alarms.clear(EXPIRE_ALARM);
    emit('locked');
    return serverLock();
}
/**
 * „Bis der Browser geschlossen wird": Läuft der Browser ohne Fenster weiter (macOS,
 * Apps im Hintergrund), endet die Entsperrung mit dem letzten Fenster.
 */
export async function lockIfSticky() {
    const u = (await session.get(['unlock'])).unlock;
    if (u && u.sticky) await lockNow();
}
/** Der Server meldet „gesperrt" (423): den eigenen Stand nachziehen. */
export async function onServerLocked() {
    await session.remove(['unlock', 'armedTotp', 'pendingCaptures']);
    emit('locked');
}
export async function doUnlock(pin) {
    const s = await lockSettings();
    const dur = s.lockDuration || '15';
    try {
        const body = new URLSearchParams();
        body.append('pin', pin);
        body.append('duration_secs', String(durationSecs(dur)));
        body.append('session_bound', '1');
        const res = await apiFetch('/api/vault/extension/unlock', postOpts(body.toString()));
        if (!res) return ERR.notConfigured();
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur, data.unlock_secret); return { ok: true }; }
        return { ok: false, error: data.error || t('PIN falsch.'), lockSecs: data.lock_secs || 0 };
    } catch (e) {
        // Die Anfrage kann angekommen sein, obwohl die Antwort fehlt: beim Server sperren.
        await maybeOpenAtServer();
        return ERR.network();
    }
}

// Geräte-Entsperrung (WebAuthn in unlock.html): Challenge holen, Antwort einreichen.
export async function unlockDeviceBegin() {
    try {
        const res = await apiFetch('/api/vault/extension/unlock/device/begin', postOpts(''));
        if (!res) return ERR.notConfigured();
        return await res.json().catch(() => ({ ok: false, error: t('Antwort unlesbar.') }));
    } catch (e) { return ERR.network(); }
}
export async function unlockDevice(assertion) {
    const s = await lockSettings();
    const dur = s.lockDuration || '15';
    try {
        const res = await apiFetch('/api/vault/extension/unlock/device', postOpts(formBody(Object.assign({}, assertion || {}, { duration_secs: durationSecs(dur), session_bound: 1 }))));
        if (!res) return ERR.notConfigured();
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur, data.unlock_secret); emit('device-unlocked'); return { ok: true }; }
        return { ok: false, error: data.error || t('Entsperrung fehlgeschlagen.') };
    } catch (e) {
        await maybeOpenAtServer();
        return ERR.network();
    }
}
