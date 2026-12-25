/*
 * OpenNIT Vault – Einstellungen
 */
import { initI18n, locale, t, translateDom, onLangChange } from './lib/i18n.js';

// Diese Seite handelt beim Laden (Anmeldung, Entsperren). In einem Rahmen hat sie nichts verloren.
if (window.top !== window) throw new Error('framed');

/** @return {any} */
function $(id) { return document.getElementById(id); }
function send(msg) { return new Promise(r => chrome.runtime.sendMessage(msg, x => r(chrome.runtime.lastError ? null : x))); }

await initI18n();
translateDom();
onLangChange(() => location.reload());

{
    const a = $('shortcutLink');
    if (a) a.addEventListener('click', e => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); });
    if (navigator.platform && /mac/i.test(navigator.platform) && $('shortcutKey')) $('shortcutKey').textContent = t('⌘ + Umschalt + L');
}

// Vom Popup zur Anmeldung hierher geschickt (Ersteinrichtung)?
const autoLogin = new URLSearchParams(location.search).get('login') === '1';
if (autoLogin) history.replaceState(null, '', location.pathname);

// Gespeicherte Werte laden (überschreibt das vorausgefüllte Feld nur wenn bereits gespeichert)
chrome.storage.local.get(['serverUrl'], cfg => {
    if (cfg.serverUrl) $('serverUrl').value = cfg.serverUrl;
    // Aus dem Popup heraus geöffnet (Ersteinrichtung): Die Adresse steht schon da,
    // die Anmeldung beginnt ohne weiteren Klick.
    if (autoLogin && cfg.serverUrl) loginWithSso();
});

// Schalter und Auswahlfelder wirken sofort, ohne Speichern-Knopf. Nur die
// Serveradresse hat einen eigenen Knopf, weil sie getippt wird.
function flashSaved(id) {
    const el = $(id);
    el.innerHTML = '<span class="save-ok">' + esc(t('Gespeichert')) + '</span>';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.textContent = ''; }, 2000);
}
chrome.storage.local.get(['showBadge', 'lang'], cfg => {
    $('showBadge').checked = cfg.showBadge !== false;
    $('lang').value = cfg.lang === 'de' || cfg.lang === 'en' ? cfg.lang : 'auto';
});
$('showBadge').addEventListener('change', () => {
    chrome.storage.local.set({ showBadge: $('showBadge').checked }, () => flashSaved('savedViewMsg'));
});
// Die Sprache gilt sofort: Diese Seite lädt neu, Popup und Hinweise beim nächsten Öffnen.
$('lang').addEventListener('change', () => { chrome.storage.local.set({ lang: $('lang').value }); });

chrome.storage.local.get(['lockDuration', 'clipClear', 'totpAutoCopy'], cfg => {
    $('lockDuration').value     = (cfg.lockDuration && cfg.lockDuration !== 'off') ? cfg.lockDuration : '15';
    $('clipClear').checked      = cfg.clipClear !== false;    // Standard: an
    $('totpAutoCopy').checked   = cfg.totpAutoCopy !== false; // Standard: an
});
// Eine neue Sperrdauer gilt ab der nächsten Entsperrung – deshalb wird sofort gesperrt.
$('lockDuration').addEventListener('change', () => {
    chrome.storage.local.set({ lockDuration: $('lockDuration').value }, () => {
        chrome.runtime.sendMessage({ type: 'LOCK_NOW' }, () => { void chrome.runtime.lastError; });
        flashSaved('savedSecMsg');
    });
});
$('clipClear').addEventListener('change', () => {
    chrome.storage.local.set({ clipClear: $('clipClear').checked }, () => flashSaved('savedSecMsg'));
});
$('totpAutoCopy').addEventListener('change', () => {
    chrome.storage.local.set({ totpAutoCopy: $('totpAutoCopy').checked }, () => flashSaved('savedSecMsg'));
});

// HTTPS erzwingen (außer localhost) – sonst gingen Zugangsdaten und Passwörter
// im Klartext über die Leitung.
function isSecureServerUrl(url) {
    try {
        const u = new URL(url);
        if (u.protocol === 'https:') return true;
        if (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return true;
        return false;
    } catch { return false; }
}

$('btnSave').addEventListener('click', () => {
    const url = $('serverUrl').value.trim().replace(/\/$/, '');
    if (!url) { showStatus(esc(t('Server-URL darf nicht leer sein.')), false); return; }
    if (!isSecureServerUrl(url)) {
        showStatus(t('Bitte eine <strong>https://</strong>-Adresse verwenden (nur localhost darf http:// sein). Sonst würden Zugangsdaten und Passwörter unverschlüsselt übertragen.'), false);
        return;
    }

    // Die Anmeldung gilt für genau einen Server. Eine andere Adresse ist eine andere
    // Instanz mit eigener Anmeldung; die Zugangsschlüssel der bisherigen gehen nie dorthin.
    // Beim Hinzufügen kommt eine Instanz dazu, sonst ändert sich die Adresse der aktiven.
    send({ type: 'INSTANCE_SET_URL', serverUrl: url, replace: !addingInstance }).then(async r => {
        if (!r || !r.ok) { showStatus(esc((r && r.error) || t('Speichern fehlgeschlagen.')), false); return; }
        const st = await send({ type: 'INSTANCES' });
        const inst = st && st.ok ? st.list.find(i => i.id === st.active) : null;
        const needLogin = !inst || !inst.loggedIn;
        setAdding(false);
        $('savedMsg').innerHTML = '<span class="save-ok">' + esc(r.changed && needLogin ? t('Gespeichert. Bitte neu anmelden.') : t('Gespeichert')) + '</span>';
        setTimeout(() => { $('savedMsg').textContent = ''; }, r.changed ? 5000 : 2000);
        if (r.changed) refreshConnection();
    });
});

// ── SSO-Anmeldung (OAuth 2.0 + PKCE via chrome.identity) ────────────────────
function randB64(len) { const a = new Uint8Array(len); crypto.getRandomValues(a); return b64url(a); }
async function pkceChallenge(verifier) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return b64url(d);
}
function ssoMsg(msg, ok) {
    const el = $('ssoMsg');
    if (ok === null) { el.innerHTML = msg ? ('<span class="note">' + esc(msg) + '</span>') : ''; return; }
    el.innerHTML = ok ? ('<span class="save-ok">' + esc(msg) + '</span>')
                      : ('<span class="note bad">' + esc(msg) + '</span>');
    if (ok) setTimeout(() => { el.innerHTML = ''; }, 3000);
}

const hostOfUrl = raw => { try { return new URL(raw).host; } catch { return String(raw).slice(0, 80); } };
function sameServer(a, b) {
    try {
        const x = new URL(a), y = new URL(b);
        return x.origin === y.origin && x.pathname.replace(/\/+$/, '') === y.pathname.replace(/\/+$/, '');
    } catch { return false; }
}

async function loginWithSso() {
    const url = $('serverUrl').value.trim().replace(/\/$/, '');
    if (!url) { ssoMsg(t('Bitte zuerst die Server-URL eingeben.'), false); return; }
    if (!isSecureServerUrl(url)) { ssoMsg(t('Bitte eine https://-Adresse verwenden.'), false); return; }
    if (!chrome.identity || !chrome.identity.launchWebAuthFlow) { ssoMsg(t('Anmeldung wird von diesem Browser nicht unterstützt.'), false); return; }

    const verifier    = randB64(48);
    const challenge   = await pkceChallenge(verifier);
    const state       = randB64(16);
    const redirectUri = chrome.identity.getRedirectURL();
    const authUrl = url + '/vault/extension/authorize?' + new URLSearchParams({
        client_id: 'opennit-vault-extension', redirect_uri: redirectUri, response_type: 'code',
        code_challenge: challenge, code_challenge_method: 'S256', state: state, scope: 'vault',
    }).toString();

    $('btnSso').disabled = true;
    ssoMsg(t('Anmeldung läuft…'), null);
    chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, async (redirect) => {
        $('btnSso').disabled = false;
        const le = chrome.runtime.lastError ? (chrome.runtime.lastError.message || t('unbekannt')) : null;
        if (le || !redirect) {
            ssoMsg(le ? t('Anmeldung abgebrochen – {reason}.', { reason: le }) : t('Anmeldung abgebrochen (keine Rückmeldung).'), false);
            return;
        }
        let params;
        try { params = new URL(redirect).searchParams; } catch { ssoMsg(t('Ungültige Antwort.'), false); return; }
        if (params.get('error')) { ssoMsg(t('Abgelehnt ({reason}).', { reason: params.get('error') }), false); return; }
        if (params.get('state') !== state) { ssoMsg(t('Sicherheitsprüfung fehlgeschlagen (state).'), false); return; }
        // Nennt die Antwort ihren Aussteller (RFC 9207), muss es der Server sein, bei dem die
        // Anmeldung begann. Sonst könnte eine Instanz die Zustimmung auf eine andere umlenken
        // und deren Autorisierungscode hier einsammeln.
        const iss = params.get('iss');
        if (iss && !sameServer(iss, url)) { ssoMsg(t('Die Antwort kam von einem anderen Server ({host}). Die Anmeldung wurde abgebrochen.', { host: hostOfUrl(iss) }), false); return; }
        const code = params.get('code');
        if (!code) { ssoMsg(t('Kein Autorisierungscode erhalten.'), false); return; }
        try {
            const body = new URLSearchParams({ grant_type: 'authorization_code', code: code, code_verifier: verifier, redirect_uri: redirectUri });
            const res = await fetch(url + '/api/vault/extension/oauth/token', {
                method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.access_token) { ssoMsg(t('Token konnte nicht ausgestellt werden.'), false); return; }
            // Der Hintergrunddienst legt die Schlüssel ab und macht diese Instanz zur aktiven.
            const stored = await send({ type: 'INSTANCE_LOGIN', serverUrl: url, tokens: data });
            if (!stored || !stored.ok) { ssoMsg((stored && stored.error) || t('Anmeldung konnte nicht gespeichert werden.'), false); return; }
            setAdding(false);
            ssoMsg(t('Angemeldet.'), true);
            if (autoLogin) $('loginDone').style.display = 'block';
            refreshConnection();
        } catch (e) { ssoMsg(t('Verbindungsfehler: {msg}', { msg: e.message }), false); }
    });
}

async function logoutSso() {
    // Widerrufen wird beim Server der Anmeldung – nicht bei dem, was gerade im Feld steht.
    await send({ type: 'INSTANCE_LOGOUT' });
    ssoMsg(t('Abgemeldet.'), true);
    refreshConnection();
}

function reflectAuthState() {
    chrome.storage.local.get(['apiRefreshToken'], cfg => {
        const sso = !!cfg.apiRefreshToken && !addingInstance;
        $('btnLogout').style.display = sso ? '' : 'none';
        $('btnSso').textContent = sso ? t('Neu anmelden') : t('Mit OpenNIT anmelden');
    });
}

// ── Mehrere Instanzen ───────────────────────────────────────────────────────
// Aktiv ist immer genau eine; ihre Adresse steht im Feld oben. Jede Instanz hat ihre
// eigene Anmeldung. Beim Wechsel wird die bisherige gesperrt.
let addingInstance = false;
function setAdding(on) {
    addingInstance = on;
    $('btnSave').textContent = on ? t('Instanz hinzufügen') : t('Adresse speichern');
    $('btnCancelAdd').style.display = on ? '' : 'none';
    $('btnAddInstance').style.display = on ? 'none' : '';
    reflectAuthState();
}
async function renderInstances() {
    const st = await send({ type: 'INSTANCES' });
    const host = $('instanceList');
    host.innerHTML = '';
    const list = st && st.ok ? st.list : [];
    $('instanceGroup').style.display = list.length ? '' : 'none';
    list.forEach(i => {
        const row = document.createElement('div');
        row.className = 'device-row';
        row.dataset.id = i.id;
        const active = i.id === st.active;
        row.innerHTML = '<span class="d-name">' + esc(i.name || i.serverUrl) + (i.name ? ' <span class="d-used">' + esc(i.serverUrl) + '</span>' : '') + '</span>'
            + '<span class="d-used">' + esc(active ? t('Aktiv') : i.loggedIn ? t('Angemeldet') : t('Nicht angemeldet')) + '</span>';
        if (!active) {
            const sw = document.createElement('button');
            sw.className = 'btn btn-xs'; sw.type = 'button'; sw.dataset.act = 'switch';
            sw.textContent = t('Wechseln');
            sw.addEventListener('click', async () => { await send({ type: 'INSTANCE_SWITCH', id: i.id }); setAdding(false); refreshConnection(); });
            row.appendChild(sw);
        }
        const rm = document.createElement('button');
        rm.className = 'btn btn-xs'; rm.type = 'button'; rm.dataset.act = 'remove';
        rm.textContent = t('Entfernen');
        rm.addEventListener('click', async () => {
            if (!confirm(t('Instanz „{name}" entfernen? Die Anmeldung dort wird widerrufen.', { name: i.name || i.serverUrl }))) return;
            await send({ type: 'INSTANCE_REMOVE', id: i.id });
            refreshConnection();
        });
        row.appendChild(rm);
        host.appendChild(row);
    });
}
// Nach jeder Änderung an Adresse, Anmeldung oder aktiver Instanz: alles neu lesen.
async function refreshConnection() {
    const cfg = await chrome.storage.local.get(['serverUrl']);
    if (!addingInstance) $('serverUrl').value = cfg.serverUrl || '';
    $('headerStatus').style.display = 'none';
    $('serverCompat').style.display = 'none';
    $('deviceKeyGroup').style.display = 'none';
    reflectAuthState();
    loadConnStatus();
    renderInstances();
}
$('btnAddInstance').addEventListener('click', () => { setAdding(true); $('serverUrl').value = ''; $('serverUrl').focus(); });
$('btnCancelAdd').addEventListener('click', () => { setAdding(false); refreshConnection(); });

// Verbindungsstatus über den Background (nutzt den SSO-Access-Token)
function loadConnStatus() {
    chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, data => {
        if (data && data.ok) {
            if (data.app_name) { $('optTitle').textContent = 'Vault'; }
            if (data.user) { $('headerUser').textContent = data.app_name ? (data.user + ' · ' + data.app_name) : data.user; $('headerStatus').style.display = ''; }
            showServerCompat(Number(data.api_version || 0));
            initDeviceKeys(Number(data.api_version || 0) >= 3, !!data.pin_enabled, Number(data.api_version || 0));
        }
    });
}

// ── Entsperren mit dem Gerät (WebAuthn) ─────────────────────────────────────
function b64url(buf) {
    let s = '';
    new Uint8Array(buf).forEach(b => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
    s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}
function deviceLabel() {
    const ua = navigator.userAgent;
    const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : t('Gerät');
    const br = /Edg\//.test(ua) ? 'Edge' : /Vivaldi/.test(ua) ? 'Vivaldi' : /Brave/.test(ua) ? 'Brave' : 'Chrome';
    return os + ' · ' + br;
}
function initDeviceKeys(available, pinEnabled, api) {
    const grp = $('deviceKeyGroup');
    if (!grp) return;
    if (!available || !window.PublicKeyCredential) { grp.style.display = 'none'; return; }
    grp.style.display = '';
    // Ab Server-Stand 5 gehört die PIN zum Registrieren dazu.
    $('deviceKeyPinRow').style.display = api >= 5 && pinEnabled ? '' : 'none';
    $('deviceKeyPin').value = '';
    const msg = $('deviceKeyMsg');
    if (!pinEnabled) {
        msg.className = 'note warn';
        msg.textContent = t('Es ist kein Tresor-PIN aktiv – ohne PIN gibt es keine Sperre, die ein Gerät aufheben könnte.');
    }
    loadDeviceKeys();
    $('btnDeviceRegister').onclick = registerDeviceKey;
}
async function loadDeviceKeys() {
    const host = $('deviceKeyList');
    const r = await send({ type: 'DEVICE_KEYS' });
    if (!r || !r.ok) { host.textContent = r && r.error ? r.error : ''; return; }
    host.innerHTML = '';
    (r.keys || []).forEach(k => {
        const row = document.createElement('div');
        row.className = 'device-row';
        const usedAt = k.last_used_at ? new Date(String(k.last_used_at).replace(' ', 'T')) : null;
        const used = usedAt && !isNaN(usedAt.getTime()) ? t('zuletzt {date}', { date: usedAt.toLocaleDateString(locale()) }) : t('noch nicht verwendet');
        row.innerHTML = '<span class="d-name">' + esc(k.label) + '</span><span class="d-used">' + esc(used) + '</span>'
            + '<button class="btn btn-xs" type="button">' + esc(t('Entfernen')) + '</button>';
        row.querySelector('button').addEventListener('click', async () => {
            if (!confirm(t('Gerät „{name}" entfernen?', { name: k.label }))) return;
            const d = await send({ type: 'DEVICE_KEY_DELETE', id: k.id });
            if (d && d.ok) loadDeviceKeys(); else $('deviceKeyMsg').textContent = (d && d.error) || t('Entfernen fehlgeschlagen.');
        });
        host.appendChild(row);
    });
    if (!host.children.length) host.innerHTML = '<div class="device-row"><span class="d-used">' + esc(t('Noch kein Gerät registriert.')) + '</span></div>';
}
async function registerDeviceKey() {
    const msg = $('deviceKeyMsg');
    const btn = $('btnDeviceRegister');
    const pinRow = $('deviceKeyPinRow'), pinEl = $('deviceKeyPin');
    const pin = pinRow.style.display === 'none' ? '' : pinEl.value;
    if (pinRow.style.display !== 'none' && !pin) {
        msg.className = 'note warn';
        msg.textContent = t('Bitte zuerst den Tresor-PIN eingeben.');
        pinEl.focus();
        return;
    }
    btn.disabled = true;
    msg.className = 'note';
    msg.textContent = '…';
    const begin = await send({ type: 'DEVICE_KEY_BEGIN', pin });
    pinEl.value = '';
    if (begin && begin.pinRequired) {
        pinRow.style.display = '';
        msg.className = 'note warn';
        msg.textContent = t('Bitte zuerst den Tresor-PIN eingeben.');
        btn.disabled = false;
        pinEl.focus();
        return;
    }
    if (!begin || !begin.ok) {
        msg.className = 'note warn';
        msg.textContent = begin && begin.locked ? t('Tresor gesperrt – bitte zuerst im Popup mit dem PIN entsperren.') : ((begin && begin.error) || t('Keine Verbindung zum Server.'));
        btn.disabled = false;
        return;
    }
    let cred;
    try {
        cred = await navigator.credentials.create({ publicKey: {
            rp: { name: begin.rp_name || 'OpenNIT Vault' },
            user: { id: fromB64url(begin.user.id), name: begin.user.name, displayName: begin.user.display || begin.user.name },
            challenge: fromB64url(begin.challenge),
            pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
            authenticatorSelection: { userVerification: 'required', residentKey: 'discouraged' },
            excludeCredentials: (begin.exclude || []).map(id => ({ type: 'public-key', id: fromB64url(id) })),
            attestation: 'none', timeout: 60000,
        } });
    } catch (e) {
        msg.className = 'note warn';
        msg.textContent = e && e.name === 'InvalidStateError' ? t('Dieses Gerät ist bereits registriert.')
            : e && e.name === 'NotAllowedError' ? t('Abgebrochen oder nicht bestätigt.') : t('Fehler: {msg}', { msg: String(e && e.message || e) });
        btn.disabled = false;
        return;
    }
    const r = await send({ type: 'DEVICE_KEY_COMPLETE', data: {
        origin: location.origin,
        client_data_json: b64url(cred.response.clientDataJSON),
        attestation_object: b64url(cred.response.attestationObject),
        label: deviceLabel(),
    } });
    btn.disabled = false;
    if (r && r.ok) { msg.className = 'note ok'; msg.textContent = t('Gerät registriert.'); loadDeviceKeys(); }
    else { msg.className = 'note warn'; msg.textContent = (r && r.error) || t('Registrierung fehlgeschlagen.'); }
}

// Der Server nennt den Stand seiner Schnittstelle. Fehlt er oder ist er zu
// alt, sagt die Seite, welche Funktionen deshalb verborgen bleiben.
const REQUIRED_API = 5;
function showServerCompat(v) {
    const el = $('serverCompat');
    if (!el) return;
    el.style.display = 'block';
    if (v >= REQUIRED_API) {
        el.className = 'note ok';
        el.textContent = t('Server-Schnittstelle Stand {v} – alle Funktionen verfügbar.', { v });
        return;
    }
    el.className = 'note warn';
    const list = v >= 4 ? t('Schutz der Entsperrung: Bindung an diese Browser-Sitzung und PIN-Abfrage beim Registrieren eines Geräts.')
        : v >= 3 ? t('Löschen rückgängig machen sowie Ablaufdatum und Zusatzfelder bearbeiten.')
        : v >= 2 ? t('Favoriten, „zuletzt verwendet", das Entsperren mit dem Gerät, Löschen rückgängig machen sowie Ablaufdatum und Zusatzfelder bearbeiten.')
        : t('Team-/Ordnerwahl beim Anlegen, Zusatzfelder, Passwort-Gesundheit, „Passwort aktualisieren?", Passkeys, Favoriten, das Entsperren mit dem Gerät und Löschen rückgängig machen. Ein eingetragenes 2FA-Secret wird von älteren Servern verworfen.');
    el.textContent = t('Server-Schnittstelle zu alt (Stand {v}, benötigt {need}). Ohne Server-Update fehlen: {list}', { v, need: REQUIRED_API, list });
}

$('btnSso').addEventListener('click', loginWithSso);
$('btnLogout').addEventListener('click', logoutSso);
reflectAuthState();
loadConnStatus();
renderInstances();

function showStatus(msg, ok) {
    const el = $('statusMsg');
    el.innerHTML = `<div class="alert ${ok ? 'alert-success' : 'alert-danger'}">${msg}</div>`;
    setTimeout(() => { el.innerHTML = ''; }, 5000);
}

function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }