/*
 * Sperre des Tresors. Der Server erzwingt sie; die Erweiterung spiegelt nur,
 * ob gerade entsperrt ist, und merkt sich das im Sitzungsspeicher.
 */
import { local, session, emit } from './store.js';
import { apiFetch, formBody, postOpts, ERR } from './api.js';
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
async function setUnlockedLocal(dur) {
    const unlock = (String(dur) === 'session') ? { sticky: true } : { until: Date.now() + durationSecs(dur) * 1000 };
    await session.set({ unlock });
    // Eine frische Entsperrung ersetzt eine Sperre, die noch nachzuholen war.
    const c = await local.get(['lockPending', 'serverUrl']);
    if (c.lockPending && c.lockPending === c.serverUrl) await local.remove(['lockPending']);
    // Läuft die Zeit ab, soll das überall ankommen (Zähler, Kontextmenü, Zwischenspeicher).
    if (unlock.until) chrome.alarms.create(EXPIRE_ALARM, { when: unlock.until + 500 });
    else chrome.alarms.clear(EXPIRE_ALARM);
    emit('unlocked');
}

export const EXPIRE_ALARM = 'lockExpire', RETRY_ALARM = 'lockRetry';

/**
 * Sperrt den Tresor beim Server. Der Server führt die Entsperrung selbst mit; ohne
 * diesen Aufruf bliebe sie dort bis zum Ablauf der Frist offen.
 *
 * Erreicht der Aufruf den Server nicht, bleibt ein Vermerk stehen und die Sperre
 * wird nachgeholt (beim nächsten Start, bei der nächsten Statusabfrage, per Wecker).
 * @return {Promise<boolean>} false: Server nicht erreicht, die Sperre steht noch aus
 */
async function serverLock() {
    const c = await local.get(['serverUrl', 'apiRefreshToken', 'lockPending']);
    if (!c.serverUrl || !c.apiRefreshToken) return true;   // nicht angemeldet: nichts offen
    let done = false;
    try {
        const res = await apiFetch('/api/vault/extension/lock', { method: 'POST' });
        // 401: Anmeldung gilt nicht mehr, 404: Server kennt keine Sperre – beides heißt „nichts offen".
        done = !!res && (res.ok || res.status === 401 || res.status === 404);
    } catch (e) { done = false; }
    if (done) {
        if (c.lockPending === c.serverUrl) await local.remove(['lockPending']);
    } else {
        await local.set({ lockPending: c.serverUrl });
        chrome.alarms.create(RETRY_ALARM, { delayInMinutes: 1 });
    }
    return done;
}
/** Holt eine Sperre nach, die den Server nicht erreicht hat. */
export async function retryPendingLock() {
    const c = await local.get(['lockPending', 'serverUrl']);
    if (!c.lockPending || c.lockPending !== c.serverUrl) return;   // andere Instanz aktiv: später
    if ((await session.get(['unlock'])).unlock) { await local.remove(['lockPending']); return; }
    await serverLock();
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
        const res = await apiFetch('/api/vault/extension/unlock', postOpts(body.toString()));
        if (!res) return ERR.notConfigured();
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur); return { ok: true }; }
        return { ok: false, error: data.error || t('PIN falsch.'), lockSecs: data.lock_secs || 0 };
    } catch (e) { return ERR.network(); }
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
        const res = await apiFetch('/api/vault/extension/unlock/device', postOpts(formBody(Object.assign({}, assertion || {}, { duration_secs: durationSecs(dur) }))));
        if (!res) return ERR.notConfigured();
        const data = await res.json().catch(() => ({}));
        if (data.ok) { await setUnlockedLocal(dur); emit('device-unlocked'); return { ok: true }; }
        return { ok: false, error: data.error || t('Entsperrung fehlgeschlagen.') };
    } catch (e) { return ERR.network(); }
}
