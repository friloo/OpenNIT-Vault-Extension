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
export const SESSION_KEYS = ['accessToken', 'accessExpiresAt', 'unlock', 'apiVersion', 'appName', 'knownHosts', 'armedTotp', 'pendingCaptures', 'inpageViews'];

function newId() {
    const a = new Uint8Array(8);
    crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}
export function cleanUrl(raw) { return String(raw || '').trim().replace(/\/+$/, ''); }

/**
 * Liste und aktive Instanz. Die Werte der aktiven Instanz kommen von den
 * Schlüsseln oben und werden in die Liste gespiegelt.
 * @return {Promise<{list: any[], active: any}>}
 */
export async function loadInstances() {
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

async function setTop(inst) {
    if (!inst) { await local.remove(TOP); return; }
    await local.set({ serverUrl: inst.serverUrl });
    if (inst.refreshToken) await local.set({ apiRefreshToken: inst.refreshToken, apiRefreshExpiresAt: inst.refreshExpiresAt || 0 });
    else await local.remove(['apiRefreshToken', 'apiRefreshExpiresAt']);
}

/**
 * Macht eine andere Instanz zur aktiven.
 * @param {string} id
 * @param {() => Promise<void>} [beforeLeave]  läuft noch gegen die alte Instanz (dort sperren)
 */
export async function switchInstance(id, beforeLeave) {
    const { list, active } = await loadInstances();
    const target = list.find(i => i.id === id);
    if (!target) return { ok: false, error: t('Instanz nicht gefunden.') };
    if (active && active.id === id) return { ok: true };
    if (beforeLeave) { try { await beforeLeave(); } catch (e) { /* die alte Instanz ist nicht erreichbar */ } }
    await local.set({ instances: list, activeInstance: id });
    await setTop(target);
    await resetSession();
    return { ok: true };
}

/**
 * Trägt eine Adresse ein. Gibt es sie schon, wird diese Instanz aktiv; sonst kommt
 * eine neue dazu. `replace` ändert stattdessen die Adresse der aktiven Instanz –
 * ihre Anmeldung gilt dann nicht mehr, denn sie gehört zum alten Server.
 * @param {string} rawUrl
 * @param {{replace?: boolean}} [opts]
 */
export async function setInstanceUrl(rawUrl, opts) {
    const url = cleanUrl(rawUrl);
    if (!url) return { ok: false, error: t('Adresse fehlt.') };
    const { list, active } = await loadInstances();
    if (active && active.serverUrl === url) return { ok: true, changed: false, id: active.id };
    let target = list.find(i => i.serverUrl === url) || null;
    if (!target && opts && opts.replace && active) {
        target = active;
        target.serverUrl = url; target.name = ''; target.refreshToken = ''; target.refreshExpiresAt = 0;
    }
    if (!target) { target = { id: newId(), serverUrl: url, name: '' }; list.push(target); }
    await local.set({ instances: list, activeInstance: target.id });
    await setTop(target);
    await resetSession();
    return { ok: true, changed: true, id: target.id };
}

/** Legt die Schlüssel einer frischen Anmeldung ab und macht ihre Instanz aktiv. */
export async function storeLogin(rawUrl, tok) {
    const url = cleanUrl(rawUrl);
    if (!url || !tok || !tok.refresh_token || !tok.access_token) return { ok: false, error: t('Anmeldung unvollständig.') };
    const { list } = await loadInstances();
    let target = list.find(i => i.serverUrl === url);
    if (!target) { target = { id: newId(), serverUrl: url, name: '' }; list.push(target); }
    target.refreshToken = tok.refresh_token;
    target.refreshExpiresAt = Date.now() + (tok.refresh_expires_in || 0) * 1000;
    await local.set({ instances: list, activeInstance: target.id });
    await setTop(target);
    await resetSession();
    await session.set({ accessToken: tok.access_token, accessExpiresAt: Date.now() + (tok.expires_in || 0) * 1000 });
    return { ok: true, id: target.id };
}

async function revoke(inst) {
    if (!inst || !inst.refreshToken || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(inst.serverUrl)) return;
    try {
        await fetch(inst.serverUrl + '/api/vault/extension/oauth/revoke', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: inst.refreshToken }).toString(),
        });
    } catch (e) { /* nicht erreichbar: lokal wird trotzdem abgemeldet */ }
}

/** Meldet eine Instanz ab: Schlüssel beim Server widerrufen und hier verwerfen. */
export async function logoutInstance(id) {
    const { list, active } = await loadInstances();
    const inst = list.find(i => i.id === (id || (active && active.id)));
    if (!inst) return { ok: true };
    await revoke(inst);
    inst.refreshToken = ''; inst.refreshExpiresAt = 0;
    await local.set({ instances: list });
    if (active && active.id === inst.id) {
        await local.remove(['apiRefreshToken', 'apiRefreshExpiresAt']);
        await resetSession();
    }
    return { ok: true };
}

/** Entfernt eine Instanz samt Anmeldung und ihren Einstellungen je Eintrag. */
export async function removeInstance(id) {
    const { list, active } = await loadInstances();
    const inst = list.find(i => i.id === id);
    if (!inst) return { ok: true };
    await revoke(inst);
    const rest = list.filter(i => i.id !== id);
    const c = await local.get(['matchModes']);
    const modes = (c.matchModes && typeof c.matchModes === 'object') ? c.matchModes : {};
    delete modes[id];
    if (active && active.id === id) {
        const next = rest[0] || null;
        await local.set({ instances: rest, activeInstance: next ? next.id : '', matchModes: modes });
        await setTop(next);
        await resetSession();
    } else {
        await local.set({ instances: rest, matchModes: modes });
    }
    return { ok: true };
}

/** Merkt sich den Namen, den die aktive Instanz von sich nennt. */
export async function noteInstanceName(name) {
    name = String(name || '');
    if (!name) return;
    const { list, active } = await loadInstances();
    if (!active || active.name === name) return;
    active.name = name;
    await local.set({ instances: list });
}

/**
 * Eine Erneuerung kam zurück, nachdem die Instanz gewechselt wurde: Der neue
 * Schlüssel gehört der alten Instanz und wird dort abgelegt, nicht bei der aktiven.
 * @param {{serverUrl: string, apiRefreshToken: string}} cfg  Stand beim Absenden
 * @param {any} data  Antwort des Servers, oder null wenn er ablehnte
 */
export async function parkTokens(cfg, data) {
    const c = await local.get(['instances']);
    const list = Array.isArray(c.instances) ? c.instances : [];
    const inst = list.find(i => i.serverUrl === cfg.serverUrl && i.refreshToken === cfg.apiRefreshToken);
    if (!inst) return;
    inst.refreshToken = data ? data.refresh_token : '';
    inst.refreshExpiresAt = data ? Date.now() + (data.refresh_expires_in || 0) * 1000 : 0;
    await local.set({ instances: list });
}
