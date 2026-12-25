/*
 * Mehrere OpenNIT-Instanzen.
 *
 * Aktiv ist immer genau eine. Ihre Adresse und ihr Erneuerungsschlüssel stehen
 * unter `serverUrl`, `apiRefreshToken` und `apiRefreshExpiresAt` – dort lesen alle
 * Aufrufe. Die Liste `instances` kennt alle Instanzen samt der Schlüssel der
 * gerade nicht aktiven. Beim Wechsel wandern die Werte um, und alles, was zur
 * alten Instanz gehört (Zugangstoken, Entsperrung, Zwischenspeicher), wird verworfen.
 */
import { local, session, emit } from './store.js';
import { t } from '../lib/i18n.js';

const TOP = ['serverUrl', 'apiRefreshToken', 'apiRefreshExpiresAt'];
/** Schlüssel im Sitzungsspeicher, die zu einer Instanz gehören. */
export const SESSION_KEYS = ['accessToken', 'accessExpiresAt', 'accessFor', 'unlock', 'apiVersion', 'appName', 'knownHosts', 'armedTotp', 'pendingCaptures', 'inpageViews'];

function newId() {
    const a = new Uint8Array(8);
    crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}
export function cleanUrl(raw) { return String(raw || '').trim().replace(/\/+$/, ''); }
/**
 * Eine Adresse, an die die Erweiterung Anmeldung und Schlüssel schicken darf: https,
 * oder http nur für den eigenen Rechner; ohne Zugangsdaten, Abfrage oder Anker.
 */
export function validServerUrl(url) {
    try {
        const u = new URL(String(url || ''));
        if (u.username || u.password || u.search || u.hash) return false;
        if (u.protocol === 'https:') return !!u.hostname;
        return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    } catch (e) { return false; }
}
/** Einstellungen je Eintrag, die zu einer Instanz gehören: ohne die genannte. */
async function perEntryWithout(id) {
    const c = await local.get(['matchModes', 'usedEntries']);
    const out = {};
    ['matchModes', 'usedEntries'].forEach(k => {
        const all = (c[k] && typeof c[k] === 'object') ? c[k] : {};
        delete all[id];
        out[k] = all;
    });
    return out;
}

// Alles, was die Liste liest und danach schreibt, läuft nacheinander. Sonst schreibt
// eine Stelle einen Stand zurück, den eine andere inzwischen geändert hat.
let queue = Promise.resolve();
/**
 * @template T
 * @param {() => Promise<T>} fn
 * @return {Promise<T>}
 */
function serial(fn) {
    const p = queue.then(fn, fn);
    queue = p.then(() => {}, () => {});
    return p;
}

/**
 * Liste und aktive Instanz. Die Werte der aktiven Instanz kommen von den
 * Schlüsseln oben und werden in die Liste gespiegelt.
 * @return {Promise<{list: any[], active: any}>}
 */
export function loadInstances() { return serial(load); }

/** Wie loadInstances, für Stellen, die schon in der Reihe stehen. */
async function load() {
    const c = await local.get(['instances', 'activeInstance'].concat(TOP));
    const list = Array.isArray(c.instances) ? c.instances.map(i => Object.assign({}, i)) : [];
    let active = list.find(i => i.id === c.activeInstance) || null;
    let changed = false;
    if (c.serverUrl) {
        if (!active || active.serverUrl !== c.serverUrl) {
            active = list.find(i => i.serverUrl === c.serverUrl) || null;
            if (!active) { active = { id: newId(), serverUrl: c.serverUrl, name: '' }; list.push(active); }
            changed = true;
        }
        const tok = c.apiRefreshToken || '';
        if ((active.refreshToken || '') !== tok) { active.refreshToken = tok; active.refreshExpiresAt = c.apiRefreshExpiresAt || 0; changed = true; }
    } else if (active) {
        active = null;
    }
    if (changed) await local.set({ instances: list, activeInstance: active ? active.id : '' });
    return { list, active };
}

/** Kennung der aktiven Instanz, oder '' ohne Verbindung. */
export async function activeInstanceId() {
    const { active } = await loadInstances();
    return active ? active.id : '';
}

export async function listInstances() {
    const { list, active } = await loadInstances();
    return {
        ok: true,
        active: active ? active.id : '',
        list: list.map(i => ({ id: i.id, serverUrl: i.serverUrl, name: i.name || '', loggedIn: !!i.refreshToken })),
    };
}

/** Verwirft alles Kurzlebige der aktiven Instanz. */
async function resetSession() {
    await session.remove(SESSION_KEYS);
    emit('reset');
}

/**
 * Legt Liste, aktive Instanz und deren Adresse und Schlüssel in EINEM Schritt ab.
 * In mehreren Schritten gäbe es einen Moment, in dem die Adresse oben noch zur alten
 * Instanz gehört – wer dann liest, hielte sie für eine neue Instanz und legte sie an.
 * @param {any[]} list
 * @param {any} inst   die künftig aktive Instanz, oder null
 * @param {object} [extra]  weitere Schlüssel für denselben Schritt
 */
async function commit(list, inst, extra) {
    await local.set(Object.assign({
        instances: list,
        activeInstance: inst ? inst.id : '',
        serverUrl: inst ? inst.serverUrl : '',
        apiRefreshToken: (inst && inst.refreshToken) || '',
        apiRefreshExpiresAt: (inst && inst.refreshToken && inst.refreshExpiresAt) || 0,
    }, extra || {}));
    // Leere Werte gelten überall wie fehlende; aufgeräumt wird trotzdem.
    const empty = [];
    if (!inst) empty.push('serverUrl');
    if (!inst || !inst.refreshToken) empty.push('apiRefreshToken', 'apiRefreshExpiresAt');
    if (empty.length) await local.remove(empty);
}

/**
 * Macht eine andere Instanz zur aktiven.
 * @param {string} id
 * @param {() => Promise<any>} [beforeLeave]  läuft noch gegen die alte Instanz (dort sperren)
 */
export async function switchInstance(id, beforeLeave) {
    const before = await loadInstances();
    if (!before.list.some(i => i.id === id)) return { ok: false, error: t('Instanz nicht gefunden.') };
    if (before.active && before.active.id === id) return { ok: true };
    // Der Aufruf beim Server läuft außerhalb der Reihe; danach wird neu gelesen.
    if (beforeLeave) { try { await beforeLeave(); } catch (e) { /* die alte Instanz ist nicht erreichbar */ } }
    return serial(async () => {
        const { list, active } = await load();
        const target = list.find(i => i.id === id);
        if (!target) return { ok: false, error: t('Instanz nicht gefunden.') };
        if (active && active.id === id) return { ok: true };
        await commit(list, target);
        await resetSession();
        return { ok: true };
    });
}

/**
 * Trägt eine Adresse ein. Gibt es sie schon, wird diese Instanz aktiv; sonst kommt
 * eine neue dazu. `replace` ändert stattdessen die Adresse der aktiven Instanz –
 * ihre Anmeldung gilt dann nicht mehr, denn sie gehört zum alten Server.
 * @param {string} rawUrl
 * @param {{replace?: boolean}} [opts]
 * @param {() => Promise<any>} [beforeLeave]  läuft noch gegen die bisher aktive Instanz (dort sperren)
 */
export async function setInstanceUrl(rawUrl, opts, beforeLeave) {
    const url = cleanUrl(rawUrl);
    if (!url) return { ok: false, error: t('Adresse fehlt.') };
    if (!validServerUrl(url)) return { ok: false, error: t('Adresse ungültig.') };
    // Die bisher aktive Instanz wird verlassen: dort sperren, solange ihr Zugang noch gilt.
    const before = await loadInstances();
    if (before.active && before.active.serverUrl !== url && beforeLeave) {
        try { await beforeLeave(); } catch (e) { /* die alte Instanz ist nicht erreichbar */ }
    }
    let dropped = null;
    const r = await serial(async () => {
        const { list, active } = await load();
        if (active && active.serverUrl === url) return { ok: true, changed: false, id: active.id };
        let target = list.find(i => i.serverUrl === url) || null;
        let extra;
        if (!target && opts && opts.replace && active) {
            // Die Anmeldung gehört zum alten Server und wird dort widerrufen; was je
            // Eintrag eingestellt war, gilt für den neuen Server nicht.
            dropped = { serverUrl: active.serverUrl, refreshToken: active.refreshToken || '' };
            target = active;
            target.serverUrl = url; target.name = ''; target.refreshToken = ''; target.refreshExpiresAt = 0;
            extra = await perEntryWithout(active.id);
            // Neue Kennung: Was noch unter der alten vermerkt wird, hängt nicht am neuen Server.
            target.id = newId();
        }
        if (!target) { target = { id: newId(), serverUrl: url, name: '' }; list.push(target); }
        await commit(list, target, extra);
        await resetSession();
        return { ok: true, changed: true, id: target.id };
    });
    if (dropped) await revoke(dropped);
    return r;
}

/**
 * Legt die Schlüssel einer frischen Anmeldung ab und macht ihre Instanz aktiv.
 * @param {string} rawUrl
 * @param {any} tok
 * @param {() => Promise<any>} [beforeLeave]  läuft noch gegen die bisher aktive Instanz (dort sperren)
 */
export async function storeLogin(rawUrl, tok, beforeLeave) {
    const url = cleanUrl(rawUrl);
    if (!url || !tok || !tok.refresh_token || !tok.access_token) return { ok: false, error: t('Anmeldung unvollständig.') };
    if (!validServerUrl(url)) return { ok: false, error: t('Adresse ungültig.') };
    const before = await loadInstances();
    if (before.active && before.active.serverUrl !== url && beforeLeave) {
        try { await beforeLeave(); } catch (e) { /* die alte Instanz ist nicht erreichbar */ }
    }
    let replaced = null;
    const r = await serial(async () => {
        const { list } = await load();
        let target = list.find(i => i.serverUrl === url);
        if (!target) { target = { id: newId(), serverUrl: url, name: '' }; list.push(target); }
        // Eine frühere Anmeldung bei derselben Adresse wird beim Server widerrufen.
        if (target.refreshToken && target.refreshToken !== tok.refresh_token) replaced = { serverUrl: url, refreshToken: target.refreshToken };
        target.refreshToken = tok.refresh_token;
        target.refreshExpiresAt = Date.now() + (tok.refresh_expires_in || 0) * 1000;
        await commit(list, target);
        await resetSession();
        await session.set({ accessToken: tok.access_token, accessExpiresAt: Date.now() + (tok.expires_in || 0) * 1000, accessFor: url });
        return { ok: true, id: target.id };
    });
    if (replaced) await revoke(replaced);
    return r;
}

async function revoke(inst) {
    if (!inst || !inst.refreshToken || !validServerUrl(inst.serverUrl)) return;
    try {
        await fetch(inst.serverUrl + '/api/vault/extension/oauth/revoke', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: inst.refreshToken }).toString(),
        });
    } catch (e) { /* nicht erreichbar: lokal wird trotzdem abgemeldet */ }
}

/** Meldet eine Instanz ab: Schlüssel beim Server widerrufen und hier verwerfen. */
export async function logoutInstance(id) {
    const before = await loadInstances();
    const which = id || (before.active && before.active.id);
    const known = before.list.find(i => i.id === which);
    if (!known) return { ok: true };
    await revoke(known);    // außerhalb der Reihe; danach wird neu gelesen
    let later = null;
    const r = await serial(async () => {
        const { list, active } = await load();
        const inst = list.find(i => i.id === which);
        if (!inst) return { ok: true };
        // Wurde der Schlüssel inzwischen erneuert, gilt beim Server der neue: auch ihn widerrufen.
        if (inst.refreshToken && inst.refreshToken !== known.refreshToken) later = { serverUrl: inst.serverUrl, refreshToken: inst.refreshToken };
        inst.refreshToken = ''; inst.refreshExpiresAt = 0;
        if (active && active.id === inst.id) {
            await commit(list, inst);
            await resetSession();
        } else {
            await local.set({ instances: list });
        }
        return { ok: true };
    });
    if (later) await revoke(later);
    return r;
}

/** Entfernt eine Instanz samt Anmeldung und ihren Einstellungen je Eintrag. */
export async function removeInstance(id) {
    const before = await loadInstances();
    const known = before.list.find(i => i.id === id);
    if (!known) return { ok: true };
    await revoke(known);    // außerhalb der Reihe; danach wird neu gelesen
    let later = null;
    const r = await serial(async () => {
        const { list, active } = await load();
        const gone = list.find(i => i.id === id);
        if (!gone) return { ok: true };
        // Wurde der Schlüssel inzwischen erneuert, gilt beim Server der neue: auch ihn widerrufen.
        if (gone.refreshToken && gone.refreshToken !== known.refreshToken) later = { serverUrl: gone.serverUrl, refreshToken: gone.refreshToken };
        const rest = list.filter(i => i.id !== id);
        const extra = await perEntryWithout(id);
        if (active && active.id === id) {
            await commit(rest, rest[0] || null, extra);
            await resetSession();
        } else {
            await local.set(Object.assign({ instances: rest }, extra));
        }
        return { ok: true };
    });
    if (later) await revoke(later);
    return r;
}

/** Merkt sich den Namen, den die aktive Instanz von sich nennt. */
export async function noteInstanceName(name) {
    // Den Namen nennt der Server selbst; er steht neben der Adresse und darf sie nicht verdrängen.
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return;
    await serial(async () => {
        const { list, active } = await load();
        if (!active || active.name === name) return;
        active.name = name;
        await local.set({ instances: list });
    });
}

/**
 * Legt das Ergebnis einer Erneuerung ab. Prüfen und Schreiben stehen in der Reihe:
 * Zwischen beidem kann die Instanz nicht wechseln, ein Schlüssel landet also nie bei
 * einer fremden Adresse.
 *
 * Gehört die Antwort nicht mehr zur aktiven Instanz (inzwischen gewechselt oder neu
 * angemeldet), wird der neue Schlüssel bei der alten Instanz abgelegt.
 * @param {{serverUrl: string, apiRefreshToken: string}} cfg  Stand beim Absenden
 * @param {any} data  Antwort des Servers, oder null wenn er ablehnte
 * @return {Promise<string|null>}  Zugangstoken für cfg.serverUrl, oder null
 */
export async function settleRefresh(cfg, data) {
    let orphan = null;
    const token = await serial(async () => {
        const now = await local.get(['serverUrl', 'apiRefreshToken', 'instances']);
        if (now.serverUrl !== cfg.serverUrl || now.apiRefreshToken !== cfg.apiRefreshToken) {
            const list = Array.isArray(now.instances) ? now.instances : [];
            const inst = list.find(i => i.serverUrl === cfg.serverUrl && i.refreshToken === cfg.apiRefreshToken);
            if (inst) {
                inst.refreshToken = data ? data.refresh_token : '';
                inst.refreshExpiresAt = data ? Date.now() + (data.refresh_expires_in || 0) * 1000 : 0;
                await local.set({ instances: list });
            } else if (data && data.refresh_token) {
                // Inzwischen abgemeldet oder entfernt: Der frische Schlüssel gehört niemandem
                // mehr und wird beim Server widerrufen, statt dort gültig liegen zu bleiben.
                orphan = { serverUrl: cfg.serverUrl, refreshToken: data.refresh_token };
            }
            return null;
        }
        if (!data) {
            // ungültig, abgelaufen oder doppelt verwendet: neu anmelden
            await local.remove(['apiRefreshToken', 'apiRefreshExpiresAt']);
            await session.remove(['accessToken', 'accessExpiresAt', 'accessFor']);
            return null;
        }
        await local.set({
            apiRefreshToken: data.refresh_token,
            apiRefreshExpiresAt: Date.now() + (data.refresh_expires_in || 0) * 1000,
        });
        await session.set({
            accessToken: data.access_token,
            accessExpiresAt: Date.now() + (data.expires_in || 0) * 1000,
            accessFor: cfg.serverUrl,
        });
        return data.access_token;
    });
    if (orphan) await revoke(orphan);
    return token;
}
