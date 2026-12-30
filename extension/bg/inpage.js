/*
 * Elemente auf der Webseite: Vorschlagsliste, Speichern-Hinweis, Passkey-Dialoge
 * und kurze Meldungen.
 *
 * Sie liegen in einem Rahmen der Erweiterung (inpage.html), nicht im Dokument der
 * Webseite. Das Inhaltsskript der Seite bestellt hier eine Ansicht und bekommt
 * dafür nur eine Marke; damit lädt es den Rahmen. Was die Ansicht zeigt (Titel,
 * Benutzernamen, Codes), holt sich der Rahmen selbst – es kommt nie in den Prozess
 * der Webseite. Klicks prüft der Rahmen, bevor er sie hierher meldet.
 *
 * Eine Ansicht gehört dem Rahmen der Seite, der sie bestellt hat (Tab, Rahmen und
 * die vom Browser gemeldete Adresse). Nur Einträge dieser Adresse sind erreichbar.
 */
import { session, on } from './store.js';
import { apiVersion, getLabel } from './api.js';
import { lockState } from './lock.js';
import { fetchEntries, matching, hostKnown, insecureFor, fetchTotp, fetchFavicon, getTargets } from './entries.js';
import { passkeysForRp, passkeyAssert, passkeyCreate, rpAllowedFor } from './passkeys.js';
import { evaluateCapture, decideCapture } from './captures.js';
import { fillAtField } from './fill.js';
import { copySecret } from './clipboard.js';
import { openVault } from './ui.js';
import { currentLang, t } from '../lib/i18n.js';

const VIEW_TTL = 10 * 60 * 1000;
// Ansichten, die einander ersetzen: je Rahmen der Seite höchstens eine Liste,
// ein Hinweis, ein Dialog und eine Meldung.
const SLOT = { list: 'list', save: 'save', 'passkey-get': 'modal', 'passkey-create': 'modal', 'passkey-locked': 'modal', toast: 'toast' };

/** @type {Map<string, any>|null} */
let views = null;
async function all() {
    if (!views) {
        const s = await session.get(['inpageViews']);
        views = new Map(Object.entries((s.inpageViews && typeof s.inpageViews === 'object') ? s.inpageViews : {}));
    }
    for (const [k, v] of views) if (Date.now() - v.ts > VIEW_TTL) views.delete(k);
    return views;
}
async function persist() {
    if (views) await session.set({ inpageViews: Object.fromEntries(views) });
}
on('reset', () => { views = new Map(); });

function newToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}
function toOwner(v, msg) {
    return chrome.tabs.sendMessage(v.tabId, Object.assign({ type: 'INPAGE_EVENT', token: v.token }, msg), { frameId: v.frameId }).catch(() => null);
}

/**
 * @param {number} tabId
 * @param {number} frameId  Rahmen der Seite, dem die Ansicht gehört
 * @param {string} url      seine Adresse, wie der Browser sie meldet
 * @param {string} kind
 * @param {any} render      was der Rahmen der Erweiterung anzeigt
 * @param {any} [priv]      was nur der Worker braucht
 */
async function openView(tabId, frameId, url, kind, render, priv) {
    const m = await all();
    for (const [k, v] of m) {
        if (v.tabId === tabId && v.frameId === frameId && SLOT[v.kind] === SLOT[kind]) m.delete(k);
    }
    const token = newToken();
    m.set(token, { token, kind, tabId, frameId, url, ts: Date.now(), claim: null, render, priv: priv || {} });
    await persist();
    return token;
}
async function dropView(token) {
    const m = await all();
    if (m.delete(token)) await persist();
}
async function closeView(v) {
    await dropView(v.token);
    await toOwner(v, { ev: 'close' });
}
async function ownedView(token, sender) {
    const v = (await all()).get(String(token || ''));
    if (!v || !sender.tab || v.tabId !== sender.tab.id || v.frameId !== (sender.frameId || 0)) return null;
    return v;
}
async function viewOfFrame(sender) {
    if (!sender.tab) return null;
    for (const v of (await all()).values()) {
        if (v.tabId !== sender.tab.id || !v.claim || v.claim.frameId !== sender.frameId) continue;
        // derselbe Rahmen, aber inzwischen ein anderes Dokument: gilt nicht mehr
        if (v.claim.documentId && sender.documentId && v.claim.documentId !== sender.documentId) continue;
        return v;
    }
    return null;
}
export async function closeViewsOfTab(tabId) {
    const m = await all();
    let n = 0;
    for (const [k, v] of m) if (v.tabId === tabId) { m.delete(k); n++; }
    if (n) await persist();
}
// Gesperrt: Listen und Dialoge zeigen Einträge, die es jetzt nicht mehr zu sehen gibt.
on('locked', async () => {
    const m = await all();
    for (const v of Array.from(m.values())) if (v.kind !== 'toast' && v.kind !== 'passkey-locked') closeView(v);
});

// ── Kurze Meldung unten rechts (immer in der Hauptseite) ────────────────────
/**
 * @param {number} tabId
 * @param {{text?: string, totp?: {code: string, remaining: number, copied?: boolean}}} payload
 *        text: Kennung einer festen Meldung; totp: Code mit Restlaufzeit, copied: liegt in der Zwischenablage
 */
export async function showToast(tabId, payload) {
    const token = await openView(tabId, 0, '', 'toast', payload);
    const v = (await all()).get(token);
    await chrome.tabs.sendMessage(tabId, { type: 'VAULT_TOAST', token }, { frameId: 0 }).catch(() => dropView(v.token));
}
/** Code kopieren und anzeigen – ohne dass er den Prozess der Webseite erreicht. */
export async function copyAndShowTotp(tabId, code) {
    const copied = await copySecret(code.code);
    await showToast(tabId, { totp: { code: code.code, remaining: code.remaining, copied } });
}

// ── Bestellen (aus dem Inhaltsskript der Seite) ─────────────────────────────
function pageRow(e, insecure) {
    return { id: e.id, title: e.title || '', username: e.username || '', has_totp: !!e.has_totp, has_favicon: !!e.has_favicon, team_name: e.team_name || '', insecure: !!insecure };
}
function passkeyRow(k) {
    return { id: k.id, title: k.title || '', who: k.user_display || k.user_name || '', team_name: k.team_name || '' };
}
function allowedPasskeys(list, allow) {
    if (Array.isArray(allow) && allow.length) return list.filter(k => allow.includes(k.credential_id));
    return list;
}

async function openList(msg, sender) {
    const tabId = sender.tab.id, frameId = sender.frameId || 0, url = sender.url || '';
    const mode = msg.mode === 'otp' ? 'otp' : 'login';
    const r = await fetchEntries();
    let entries = await matching(r.entries || [], url);
    if (mode === 'otp') entries = entries.filter(e => e.has_totp);
    // Neue Passwörter nur auf der Hauptseite anbieten: Das Speichern danach gibt es nur dort.
    const offerGen = !frameId && mode === 'login' && !!msg.newPassword;
    // Wartet die Seite auf einen Passkey (Autofill-Variante), stehen die Passkeys
    // des Tresors für diese Domain mit in der Liste.
    let passkeys = [];
    const cond = msg.cond;
    if (!frameId && mode === 'login' && cond && !r.locked && rpAllowedFor(cond.rpId, url)) {
        const pk = await passkeysForRp(cond.rpId);
        if (pk.ok) passkeys = allowedPasskeys(pk.passkeys || [], cond.allow);
    }
    // Gesperrt kennt die Erweiterung keine Einträge. Hat sie den Tresor in dieser
    // Browsersitzung schon gelesen, weiß sie aber, für welche Adressen es welche gibt;
    // sonst entscheidet das Inhaltsskript am Feld, ob es sicher zu einer Anmeldung gehört.
    let locked = false;
    if (r.locked) {
        const known = await hostKnown(url);
        locked = known === true || (known === null && !!msg.sure);
    }
    if (!entries.length && !offerGen && !locked && !passkeys.length) return { none: true };
    const rows = [];
    for (const e of entries) rows.push(pageRow(e, await insecureFor(e, url)));
    const token = await openView(tabId, frameId, url, 'list',
        { mode, offerGen, locked, entries: rows, passkeys: passkeys.map(passkeyRow) },
        { entryIds: rows.map(e => String(e.id)), passkeyIds: passkeys.map(k => String(k.id)), rpId: cond ? cond.rpId : '', challenge: cond ? cond.challenge : '' });
    return { token };
}

async function lockedView(sender, what) {
    return { token: await openView(sender.tab.id, 0, sender.url || '', 'passkey-locked', { what }) };
}

// Was eine Seite zu einem Passkey mitgibt, liegt bis zur Entscheidung im Sitzungsspeicher.
// Übergroße Angaben gehen an den Browser, damit eine Seite den Speicher nicht füllen kann.
const fits = (v, max) => v == null || (typeof v === 'string' && v.length <= max);
const passkeyMsgFits = msg => fits(msg.challenge, 2048) && fits(msg.userHandle, 512) && fits(msg.userName, 512)
    && fits(msg.userDisplay, 512) && fits(msg.rpName, 512) && fits(msg.rpId, 255);

async function openPasskeyGet(msg, sender) {
    const url = sender.url || '';
    if (sender.frameId || !passkeyMsgFits(msg) || !rpAllowedFor(msg.rpId, url) || (await apiVersion()) < 2) return { fallback: true };
    const conditional = msg.mediation === 'conditional';
    const lock = await lockState();
    if (lock.required && !lock.unlocked) return conditional ? { fallback: true } : lockedView(sender, 'get');
    const r = await passkeysForRp(msg.rpId);
    if (!r.ok) return { fallback: true };
    const list = allowedPasskeys(r.passkeys || [], msg.allow);
    if (!list.length) return { fallback: true };
    // Autofill-Variante: Die Passkeys erscheinen in der Vorschlagsliste am Feld.
    if (conditional) return { conditional: true };
    let host = '';
    try { host = new URL(url).hostname; } catch (e) { /* ignore */ }
    const token = await openView(sender.tab.id, 0, url, 'passkey-get',
        { host, passkeys: list.map(passkeyRow) },
        { rpId: msg.rpId, challenge: msg.challenge, passkeyIds: list.map(k => String(k.id)) });
    return { token };
}

async function openPasskeyCreate(msg, sender) {
    const url = sender.url || '';
    if (sender.frameId || !passkeyMsgFits(msg) || !rpAllowedFor(msg.rpId, url) || (await apiVersion()) < 2) return { fallback: true };
    const lock = await lockState();
    if (lock.required && !lock.unlocked) return lockedView(sender, 'create');
    const [own, list, targets] = await Promise.all([passkeysForRp(msg.rpId), fetchEntries(), getTargets()]);
    let host = '';
    try { host = new URL(url).hostname; } catch (e) { /* ignore */ }
    const exclude = Array.isArray(msg.exclude) ? msg.exclude : [];
    if (own.ok && exclude.some(c => (own.passkeys || []).some(k => k.credential_id === c))) {
        // Dass es den Passkey schon gibt, erfährt die Seite erst, wenn der Nutzer das
        // bestätigt hat. Sonst könnte sie still prüfen, wer vor ihr sitzt.
        return { token: await openView(sender.tab.id, 0, url, 'passkey-create', { exists: true, host }, { exists: true }) };
    }
    const entries = (await matching(list.entries || [], url, { ignoreNever: true })).filter(e => e.can_write !== false);
    const rpName = String(msg.rpName || msg.rpId || '').slice(0, 200);
    const token = await openView(sender.tab.id, 0, url, 'passkey-create',
        {
            host, rpName, suggested: String(msg.userDisplay || msg.userName || '').slice(0, 200),
            entries: entries.map(e => ({ id: e.id, title: e.title || '', username: e.username || '', team_name: e.team_name || '' })),
            targets: targets && targets.ok ? { personal: targets.personal, teams: targets.teams } : null,
        },
        {
            rpId: msg.rpId, rpName, challenge: msg.challenge, userHandle: msg.userHandle,
            userName: String(msg.userName || ''), userDisplay: String(msg.userDisplay || ''), entryIds: entries.map(e => String(e.id)),
        });
    return { token };
}

/** INPAGE_OPEN: Das Inhaltsskript bestellt eine Ansicht. */
export async function openFromPage(msg, sender) {
    if (!sender.tab || sender.tab.id == null) return { none: true };
    if (msg.kind === 'list') return openList(msg, sender);
    if (msg.kind === 'passkey-get') return openPasskeyGet(msg, sender);
    if (msg.kind === 'passkey-create') return openPasskeyCreate(msg, sender);
    return { none: true };
}

/** TAKE_PENDING_CAPTURE: Gibt es für die Anmeldung etwas anzubieten? */
export async function openCapture(sender) {
    const offer = await evaluateCapture(sender);
    if (!offer) return { none: true };
    const token = await openView(sender.tab.id, 0, sender.url || '', 'save',
        { kind: offer.kind, host: offer.host, user: offer.user || '', entryTitle: offer.entry ? offer.entry.title : '', targets: offer.targets ? { personal: offer.targets.personal, teams: offer.targets.teams } : null },
        { host: offer.host });
    return { token };
}

/** INPAGE_CLOSE: Das Inhaltsskript hat den Rahmen entfernt. */
export async function closeFromPage(msg, sender) {
    const v = await ownedView(msg.token, sender);
    if (v) await dropView(v.token);
    return { ok: true };
}

// ── Aus dem Rahmen der Erweiterung ──────────────────────────────────────────
/** INPAGE_HELLO: Der Rahmen löst seine Marke ein und bekommt, was er zeigen soll. */
export async function hello(msg, sender) {
    const v = (await all()).get(String(msg.token || ''));
    if (!v || !sender.tab || v.tabId !== sender.tab.id) return { ok: false };
    // Eine Marke gilt für genau einen Rahmen.
    if (v.claim && v.claim.frameId !== sender.frameId) return { ok: false };
    v.claim = { frameId: sender.frameId, documentId: sender.documentId || '' };
    await persist();
    return { ok: true, kind: v.kind, lang: currentLang(), label: await getLabel(), view: v.render, zoom: await tabZoom(sender.tab.id) };
}
/**
 * Maßstab des Tabs: Bildpunkte je CSS-Pixel im Hauptfenster. Der Rahmen vergleicht
 * seinen eigenen Wert damit und erkennt so, ob die Seite ihn per CSS verkleinert hat.
 * Den Wert nennt das Inhaltsskript des Hauptfensters; die Seite kann ihn dort nicht
 * verstellen. Antwortet es nicht, bleibt der Zoom des Tabs als untere Grenze.
 */
async function tabZoom(tabId) {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'VAULT_SCALE' }, { frameId: 0 }).catch(() => null);
    const dpr = r && Number(r.dpr);
    if (dpr > 0) return dpr;
    try { return Number(await chrome.tabs.getZoom(tabId)) || 0; } catch (e) { return 0; }
}
/** INPAGE_SIZE: Der Rahmen nennt seine Größe; das Inhaltsskript passt die Hülle an. */
export async function sizeFromFrame(msg, sender) {
    const v = await viewOfFrame(sender);
    if (!v) return { ok: false };
    const n = x => Math.max(0, Math.min(2000, Math.round(Number(x) || 0)));
    // keep: Der Rahmen fragt nur den Zoom neu ab.
    if (!msg.keep) await toOwner(v, { ev: 'size', w: n(msg.w), h: n(msg.h) });
    return { ok: true, zoom: await tabZoom(v.tabId) };
}
/** GET_FAVICON aus dem Rahmen: nur für Einträge seiner Ansicht. */
export async function faviconForFrame(msg, sender) {
    const v = await viewOfFrame(sender);
    if (!v || !(v.priv.entryIds || []).includes(String(msg.id))) return { dataUrl: null };
    return { dataUrl: await fetchFavicon(msg.id) };
}

function assertResult(a) {
    return (a && a.ok && a.client_data_json)
        ? { ok: true, credentialId: a.credential_id, authenticatorData: a.auth_data, signature: a.signature, userHandle: a.user_handle, clientDataJSON: a.client_data_json }
        : { ok: false, name: 'NotAllowedError', error: (a && a.error) || t('Signatur fehlgeschlagen') };
}
const CANCELLED = () => ({ ok: false, name: 'NotAllowedError', error: t('Abgebrochen') });

async function actList(v, msg) {
    const id = String(msg.id == null ? '' : msg.id);
    const own = (v.priv.entryIds || []).includes(id);
    const entry = own ? ((await fetchEntries()).entries || []).find(e => String(e.id) === id) : null;
    switch (msg.act) {
        case 'fill': {
            if (!entry || v.render.mode !== 'login') return { ok: false };
            // Eine unverschlüsselte Seite braucht eine ausdrückliche Bestätigung.
            if ((await insecureFor(entry, v.url)) && !msg.confirm) return { ok: false, insecure: true };
            const r = await fillAtField(v, entry);
            if (r.ok) await closeView(v);
            return r;
        }
        case 'otp': {
            if (!entry || !entry.has_totp) return { ok: false };
            const code = await fetchTotp(id);
            if (!code) return { ok: false };
            await toOwner(v, { ev: 'otp', code: code.code });
            await closeView(v);
            await copyAndShowTotp(v.tabId, code);
            return { ok: true };
        }
        case 'totp-copy': {
            if (!entry || !entry.has_totp) return { ok: false };
            const code = await fetchTotp(id);
            if (!code) return { ok: false };
            await copyAndShowTotp(v.tabId, code);
            return { ok: true };
        }
        case 'generate':
            if (!v.render.offerGen) return { ok: false };
            await toOwner(v, { ev: 'generate' });
            await closeView(v);
            await showToast(v.tabId, { text: 'gen_filled' });
            return { ok: true };
        case 'unlock':
            await openVault();
            return { ok: true };
        // Die Liste hält sich für verdeckt: Die Auswahl geht im Fenster der Erweiterung weiter.
        case 'vault':
            await closeView(v);
            await openVault();
            return { ok: true };
        case 'passkey': {
            if (!(v.priv.passkeyIds || []).includes(id)) return { ok: false };
            await dropView(v.token);
            const a = await passkeyAssert({ rpId: v.priv.rpId, challenge: v.priv.challenge, id, pageUrl: v.url });
            await toOwner(v, { ev: 'passkey', result: assertResult(a) });
            await toOwner(v, { ev: 'close' });
            return { ok: true };
        }
    }
    return { ok: false };
}

async function actSave(v, msg) {
    const d = msg.decision || {};
    if (!['save', 'update', 'never', 'dismiss'].includes(d.action)) return { ok: false };
    const r = await decideCapture(v.tabId, d, v.priv.host);
    if (!r.ok) return r;
    await closeView(v);
    if (d.action === 'save') await showToast(v.tabId, { text: 'saved' });
    if (d.action === 'update') await showToast(v.tabId, { text: 'updated' });
    return { ok: true };
}

async function finish(v, result) {
    await dropView(v.token);
    await toOwner(v, { ev: 'result', result });
    await toOwner(v, { ev: 'close' });
    return { ok: true };
}
async function actModal(v, msg) {
    if (msg.act === 'cancel') return finish(v, CANCELLED());
    if (msg.act === 'fallback') return finish(v, { fallback: true });
    if (v.kind === 'passkey-locked' && msg.act === 'unlock') { await openVault(); return { ok: true }; }
    if (v.kind === 'passkey-get' && msg.act === 'pick') {
        const id = String(msg.id == null ? '' : msg.id);
        if (!(v.priv.passkeyIds || []).includes(id)) return { ok: false };
        const a = await passkeyAssert({ rpId: v.priv.rpId, challenge: v.priv.challenge, id, pageUrl: v.url });
        return finish(v, assertResult(a));
    }
    if (v.kind === 'passkey-create' && v.priv.exists) {
        return msg.act === 'exists'
            ? finish(v, { ok: false, name: 'InvalidStateError', error: t('Für diese Seite ist bereits ein Passkey aus dem Tresor registriert.') })
            : { ok: false };
    }
    if (v.kind === 'passkey-create' && msg.act === 'create') {
        const p = v.priv;
        const m = { rpId: p.rpId, rpName: p.rpName, challenge: p.challenge, userHandle: p.userHandle, userName: p.userName, userDisplay: p.userDisplay };
        const entryId = String(msg.entryId == null ? '' : msg.entryId);
        if (entryId) {
            if (!(p.entryIds || []).includes(entryId)) return { ok: false };
            m.entryId = entryId;
        } else {
            m.title = String(msg.title || '').trim().slice(0, 200) || p.rpId;
            if (msg.teamId) m.teamId = String(msg.teamId);
            if (msg.folderId) m.folderId = String(msg.folderId);
        }
        const r = await passkeyCreate(m, v.url);
        return finish(v, (r && r.ok && r.client_data_json)
            ? { ok: true, credentialId: r.credential_id, attestationObject: r.attestation_object, authData: r.auth_data, clientDataJSON: r.client_data_json }
            : { ok: false, name: 'NotAllowedError', error: (r && r.error) || t('Passkey konnte nicht angelegt werden') });
    }
    return { ok: false };
}

/** INPAGE_ACT: eine vom Rahmen geprüfte Handlung des Nutzers. */
export async function actFromFrame(msg, sender) {
    const v = await viewOfFrame(sender);
    if (!v) return { ok: false, gone: true };
    if (msg.act === 'close') {
        if (SLOT[v.kind] === 'modal') return finish(v, CANCELLED());
        if (v.kind === 'save') return actSave(v, { decision: { action: 'dismiss' } });
        await closeView(v);
        return { ok: true };
    }
    if (v.kind === 'list' && msg.act === 'blur') {
        // Der Nutzer tippt weiter: Der Fokus gehört zurück ins Feld der Seite.
        await toOwner(v, { ev: 'refocus' });
        return { ok: true };
    }
    if (v.kind === 'list') return actList(v, msg);
    if (v.kind === 'save') return actSave(v, msg);
    if (SLOT[v.kind] === 'modal') return actModal(v, msg);
    return { ok: false };
}
