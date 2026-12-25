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
    emit('unlocked');
}
/** Sperrt hier und beim Server. */
export async function lockNow() {
    await session.remove(['unlock', 'armedTotp', 'pendingCaptures']);
    emit('locked');
    try { await apiFetch('/api/vault/extension/lock', { method: 'POST' }); } catch (e) { /* ignore */ }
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
