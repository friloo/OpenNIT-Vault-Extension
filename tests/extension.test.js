'use strict';

/*
 * Echte Erweiterung in Chromium gegen einen nachgestellten OpenNIT-Server
 * (Schnittstelle 4).
 *
 * Geprüft wird, was nur mit Worker und Inhaltsskripten zusammen stimmt:
 * Vorschlagsliste und ihr Schutz gegen die Seite, Ausfüllen in eingebetteten
 * Rahmen, Sperrhinweis, Zähler am Symbol, Rückgängig, Einstellungen.
 *
 * Hostnamen: portal.test (zwei Einträge), sso.test (ein Eintrag, als Rahmen
 * eingebettet), fremd.test (kein Eintrag). Alle zeigen auf den Testserver.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EXT_DIR, sleep, until, checks, launchExtension, contentWorld, stopWorker } = require('./helpers');

const t = checks('Erweiterung');
const ok = t.ok;
const calls = [];
let unlocked = false, port = 0;
const deleted = new Set();

const FORM_LOGIN = '<!doctype html><title>Anmeldung</title><form><input id="user" name="username" autocomplete="username"><input id="pw" type="password" name="password" autocomplete="current-password"><button type="button">Anmelden</button></form>';
const FORM_NEW   = '<!doctype html><title>Registrierung</title><form><input id="user" autocomplete="username"><input id="pw" type="password" autocomplete="new-password"><input type="password" id="pw2"></form>';
const FORM_OTP   = '<!doctype html><title>Zweiter Schritt</title><form><input id="code" autocomplete="one-time-code" inputmode="numeric"></form>';
const pageFrame  = () => `<!doctype html><title>Portal</title><h1>Portal</h1><iframe id="f" src="http://sso.test:${port}/login" width="420" height="220"></iframe>`;

const site = host => `http://${host}:${port}`;
function entries() {
    return [
        { id: 1, title: 'Testportal Admin', username: 'admin@firma.de', notes: 'nur für den Tresor', url: site('portal.test'), has_totp: false, can_write: true, favorite: false, field_count: 1, passkey_count: 0, expires_at: '2027-03-31 00:00:00', has_favicon: false },
        { id: 2, title: 'Testportal Benutzer', username: 'max@firma.de', url: site('portal.test'), has_totp: true, can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
        { id: 3, title: 'Anderes System', username: 'root', url: 'https://example.org', can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
        { id: 4, title: 'Anmeldedienst', username: 'sso@firma.de', url: site('sso.test'), can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
    ].filter(e => !deleted.has(e.id));
}

const server = http.createServer((q, r) => {
    let body = '';
    q.on('data', d => { body += d; });
    q.on('end', () => {
        const u = new URL(q.url, 'http://x');
        const json = (o, s) => {
            r.writeHead(s || 200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' });
            r.end(JSON.stringify(o));
        };
        if (q.method === 'OPTIONS') return json({});
        if (!u.pathname.startsWith('/api/')) {
            r.setHeader('content-type', 'text/html; charset=utf-8');
            if (u.pathname === '/neu') return r.end(FORM_NEW);
            if (u.pathname === '/rahmen') return r.end(pageFrame());
            if (u.pathname === '/otp') return r.end(FORM_OTP);
            return r.end(FORM_LOGIN);
        }
        const p = u.pathname.replace('/api/vault/extension', '');
        calls.push({ m: q.method, p, body });
        if (p === '/oauth/token') return json({ access_token: 'acc', refresh_token: 'ref2', expires_in: 600, refresh_expires_in: 86400 });
        if (p === '/status') return json({ ok: true, user: 'Max Mustermann', app_name: 'Testinstanz', api_version: 4, device_keys: 0, pin_enabled: true });
        if (p === '/unlock') { unlocked = true; return json({ ok: true }); }
        if (p === '/lock') { unlocked = false; return json({ ok: true }); }
        if (!unlocked) return json({ error: 'locked' }, 423);
        if (p === '/entries' && q.method === 'GET') return json({ ok: true, entries: entries() });
        if (p === '/entries/health') return json({ ok: true, entries: {} });
        if (p === '/targets') return json({ ok: true, personal: { folders: [] }, teams: [] });
        if (p === '/entries' && q.method === 'POST') return json({ ok: true, id: 99 });
        if (p === '/passkeys') {
            const rp = u.searchParams.get('rp_id');
            return json({ ok: true, passkeys: rp === 'portal.test' ? [{ id: 5, credential_id: 'A', title: 'Testportal Admin', user_name: 'admin@firma.de' }]
                : rp === '127.0.0.1' ? [{ id: 7, credential_id: 'QUJD', title: 'Lokaler Dienst', user_name: 'lokal@firma.de' }] : [] });
        }
        if (/^\/passkeys\/[567]\/assert$/.test(p)) return json({ ok: true, credential_id: 'QUJD', auth_data: 'YXV0aA', signature: 'c2ln', user_handle: 'dXNlcg' });
        let m;
        if ((m = /^\/entries\/(\d+)\/password$/.exec(p))) return json({ ok: true, password: 'pw-' + m[1] });
        if ((m = /^\/entries\/(\d+)\/totp$/.exec(p))) return json({ ok: true, code: '123456', remaining: 20 });
        if ((m = /^\/entries\/(\d+)\/fields$/.exec(p))) return json({ ok: true, fields: [{ name: 'Kundennummer', value: '4711', is_secret: false }] });
        if ((m = /^\/entries\/(\d+)\/delete$/.exec(p))) { deleted.add(+m[1]); return json({ ok: true }); }
        if ((m = /^\/entries\/(\d+)\/restore$/.exec(p))) { deleted.delete(+m[1]); return json({ ok: true }); }
        if ((m = /^\/entries\/(\d+)$/.exec(p))) return json({ ok: true });
        return json({ error: 'nf' }, 404);
    });
});

// Ausdrücke für die Welt der Inhaltsskripte. Nur dort öffnet `chrome.dom` die
// geschlossene Wurzel der Vorschlagsliste.
const ROOT       = `(() => { const h = document.getElementById('__vault_dropdown__'); return h ? chrome.dom.openOrClosedShadowRoot(h) : null; })()`;
const DROP_TEXT  = `(r => r ? r.textContent : null)(${ROOT})`;
const DROP_SHOWN = `!!document.getElementById('__vault_dropdown__')`;
const itemPoint  = i => `(() => { const r = ${ROOT}.querySelectorAll('.vi')[${i}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
// Die Liste nimmt Klicks erst kurz nach dem Erscheinen an.
const ARM_MS = 400;

(async () => {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    const api = `http://127.0.0.1:${port}`;
    const b = await launchExtension();
    const { ctx, EXT } = b;
    const errs = [];
    const watch = p => { p.on('pageerror', e => errs.push(p.url().split('/').pop() + ': ' + e.message)); return p; };
    const statusCalls = () => calls.filter(c => c.p === '/status').length;

    // Echter Mausklick auf einen Vorschlag – erst, wenn die Liste Klicks annimmt.
    async function clickItem(page, world, i, offset) {
        await until(() => world.eval(DROP_SHOWN));
        await sleep(ARM_MS);
        const pt = await world.eval(itemPoint(i));
        await page.mouse.click(pt.x + (offset ? offset.x : 0), pt.y + (offset ? offset.y : 0));
    }
    const fields = target => target.evaluate(() => ({ user: document.getElementById('user').value, pw: document.getElementById('pw').value }));
    const filled = (target, user, pw) => until(async () => { const f = await fields(target); return f.user === user && f.pw === pw; });

    // ── 1. Ohne Verbindung: Erweiterung lädt, Liste ist vor der Seite geschützt ──
    const reg = watch(await ctx.newPage());
    await reg.goto(site('portal.test') + '/neu');
    const regWorld = await contentWorld(ctx, reg);
    await reg.click('#pw');
    ok('Vorschlag für ein neues Passwort erscheint', await until(async () => /Starkes Passwort erzeugen/.test(await regWorld.eval(DROP_TEXT) || '')));
    ok('Logo in der Liste geladen', await regWorld.eval(`!!${ROOT}.querySelector('img[alt="OpenNIT"]')`));
    const seen = await reg.evaluate(() => { const d = document.getElementById('__vault_dropdown__'); return { there: !!d, root: d ? d.shadowRoot : 0, text: d ? d.textContent : null, kids: d ? d.children.length : -1 }; });
    ok('Seite sieht nur eine leere Hülle der Liste', seen.there && seen.root === null && seen.text === '' && seen.kids === 0, seen);
    // Nachgemachte Klicks – aus der Seite und selbst direkt auf dem Vorschlag – bewirken nichts
    await sleep(ARM_MS);
    await reg.evaluate(() => { const d = document.getElementById('__vault_dropdown__'); ['mousedown', 'mouseup', 'click'].forEach(n => d.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true, composed: true }))); });
    await regWorld.eval(`${ROOT}.querySelector('.vi').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); true`);
    await sleep(300);
    ok('Nachgemachter Klick füllt nichts aus', (await reg.inputValue('#pw')) === '' && await regWorld.eval(DROP_SHOWN));
    // Ein Klick direkt nach dem Erscheinen zählt nicht (Schutz vor untergeschobenen
    // Klicks). Dafür hält der Test die Uhr des Inhaltsskripts an, statt auf Tempo zu wetten.
    await regWorld.eval(`(() => { const real = Performance.prototype.now; Performance.prototype.now = function () { return window.__clock != null ? window.__clock : real.call(this); }; window.__clock = 5000; })(); true`);
    await reg.click('#pw');
    await sleep(500);
    const point = await regWorld.eval(itemPoint(0));
    await reg.mouse.click(point.x, point.y);
    await sleep(300);
    ok('Klick unmittelbar nach dem Erscheinen zählt nicht', (await reg.inputValue('#pw')) === '' && await regWorld.eval(DROP_SHOWN));
    await regWorld.eval('window.__clock = 5300; true');
    // Eine von der Seite unsichtbar gemachte Liste nimmt keinen Klick an
    await reg.addStyleTag({ content: '#__vault_dropdown__ { opacity: 0 !important; top: 0 !important; }' });
    const shown = await reg.evaluate(() => { const d = document.getElementById('__vault_dropdown__'); const cs = getComputedStyle(d); return { opacity: cs.opacity, top: cs.top }; });
    ok('Stylesheet der Seite kann die Liste nicht verstecken oder verschieben', shown.opacity === '1' && shown.top !== '0px', shown);
    await reg.evaluate(() => document.getElementById('__vault_dropdown__').style.setProperty('opacity', '0', 'important'));
    await reg.mouse.click(point.x, point.y);
    await sleep(300);
    ok('Per Skript versteckte Liste nimmt keinen Klick an', (await reg.inputValue('#pw')) === '');
    await reg.evaluate(() => document.getElementById('__vault_dropdown__').style.setProperty('opacity', '1', 'important'));
    await reg.mouse.click(point.x, point.y);
    ok('Echter Klick erzeugt das Passwort in beiden Feldern', await until(async () => { const v = await reg.inputValue('#pw'); return v.length === 20 && v === await reg.inputValue('#pw2'); }));
    // Passkeys gibt es nur in sicherem Kontext – der eigene Rechner zählt dazu.
    const secure = watch(await ctx.newPage());
    await secure.goto(`http://127.0.0.1:${port}/neu`);
    ok('Passkey-Anbindung aktiv', await until(() => secure.evaluate(() => window.__onvPasskeyPatched === true)));
    await secure.close();
    for (const f of ['popup.html', 'options.html', 'unlock.html']) {
        const p = watch(await ctx.newPage());
        await p.goto(EXT + f);
        ok(f + ' lädt mit Logo und Farben', await until(() => p.evaluate(() => { const img = document.querySelector('img[alt="OpenNIT"]'); return !!img && img.naturalWidth > 0 && getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() !== ''; })));
        await p.close();
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
    const shipped = ['logo.png', 'theme.css', 'offscreen.html', manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page]
        .concat(Object.values(manifest.icons), ...manifest.content_scripts.map(c => c.js));
    ok('Alle Dateien aus dem Manifest vorhanden', shipped.every(f => fs.existsSync(path.join(EXT_DIR, f))), shipped.filter(f => !fs.existsSync(path.join(EXT_DIR, f))));
    await reg.close();

    // ── 2. Verbindung einrichten (wie nach der Anmeldung) ──
    const ext = watch(await ctx.newPage());
    await ext.goto(EXT + 'options.html');
    await ext.evaluate(u => new Promise(r => chrome.storage.local.set({ serverUrl: u, apiRefreshToken: 'ref1', apiRefreshExpiresAt: Date.now() + 864e5 }, r)), api);
    await ext.evaluate(() => new Promise(r => chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, r)));
    const send = msg => ext.evaluate(m => new Promise(r => chrome.runtime.sendMessage(m, r)), msg);
    const badge = () => ext.evaluate(async u => { const [tab] = await chrome.tabs.query({ url: u + '/*' }); return tab ? await chrome.action.getBadgeText({ tabId: tab.id }) : 'kein Tab'; }, site('portal.test'));
    const badgeIs = v => until(async () => (await badge()) === v);

    // ── 3. Gesperrt, noch nie gelesen: Hinweis am Anmeldeformular, kein Zähler ──
    const before = statusCalls();
    const portal = watch(await ctx.newPage());
    await portal.goto(site('portal.test') + '/login');
    const world = await contentWorld(ctx, portal);
    await portal.bringToFront();
    await portal.click('#user');
    ok('Gesperrt: Hinweis mit Entsperren', await until(async () => { const s = await world.eval(DROP_TEXT) || ''; return /Tresor gesperrt/.test(s) && /Hier entsperren/.test(s); }));
    ok('Kopf der Liste nennt die Instanz', /Testinstanz/.test(await world.eval(DROP_TEXT) || ''));
    ok('Seiten lösen keine Statusabfrage am Server aus', statusCalls() === before, { before, after: statusCalls() });
    ok('Gesperrt: kein Zähler am Symbol', (await badge()) === '');

    // Klick auf den Hinweis öffnet das Popup der Erweiterung mit dem Sperrschirm
    await clickItem(portal, world, 0);
    const popupTarget = async () => (await (await fetch(`http://127.0.0.1:${b.debugPort}/json/list`)).json()).find(x => x.url === EXT + 'popup.html');
    const target = await until(popupTarget);
    ok('Hinweis öffnet das Popup', !!target);
    if (target) {
        const sock = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise(r => sock.addEventListener('open', r));
        let n = 0; const wait = {};
        sock.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && wait[m.id]) { wait[m.id](m.result); delete wait[m.id]; } });
        const evalIn = expr => new Promise(r => { const id = ++n; wait[id] = x => r(x && x.result ? x.result.value : undefined); sock.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
        ok('Popup zeigt den Sperrschirm', await until(() => evalIn("currentView === 'lock' && getComputedStyle(document.getElementById('footer')).display === 'none'")));
        await evalIn("document.getElementById('lockPin').value = '1234'; document.getElementById('lockSubmit').click(); true");
        ok('Nach dem Entsperren: zwei Treffer', await until(() => evalIn("document.querySelectorAll('.group.match .entry[data-act=\"fill\"]').length === 2")));
        ok('Darunter der übrige Tresor', await evalIn("[...document.querySelectorAll('#eList .section-lbl')].some(l => l.textContent.trim() === 'Weitere Einträge (2)')"));
        await evalIn("document.querySelector('.group.match .entry').click(); true");
        ok('Ein Klick im Popup füllt die Seite', await filled(portal, 'admin@firma.de', 'pw-1'));
        ok('Popup schließt sich', await until(async () => !(await popupTarget())));
        try { sock.close(); } catch (e) { /* ignore */ }
    }

    // ── 4. Entsperrt: Vorschläge, Tastatur, 2FA-Hinweis ──
    await portal.bringToFront();
    ok('Zähler zeigt zwei Einträge', await badgeIs('2'));
    await portal.evaluate(() => { document.getElementById('user').value = ''; document.getElementById('pw').value = ''; document.getElementById('pw').focus(); });
    await portal.focus('#user');
    ok('Vorschläge nach dem Entsperren', await until(async () => { const s = await world.eval(DROP_TEXT) || ''; return /Testportal Admin/.test(s) && /Testportal Benutzer/.test(s) && !/Tresor gesperrt/.test(s) && !/Anmeldedienst/.test(s); }));
    // Nachgemachte Tastendrücke aus der Seite wählen nichts aus
    await portal.evaluate(() => { const u = document.getElementById('user'); ['ArrowDown', 'Enter'].forEach(k => u.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))); });
    await sleep(300);
    ok('Nachgemachte Eingabetaste füllt nichts aus', (await fields(portal)).pw === '');
    await portal.keyboard.press('ArrowDown'); await portal.keyboard.press('ArrowDown'); await portal.keyboard.press('Enter');
    ok('Eingabetaste füllt den markierten Vorschlag', await filled(portal, 'max@firma.de', 'pw-2'));
    await sleep(400);
    ok('Liste bleibt nach dem Ausfüllen geschlossen', (await world.eval(DROP_SHOWN)) === false);
    const NOTE = `(() => { const h = document.getElementById('__vault_totp_notif__'); return h ? chrome.dom.openOrClosedShadowRoot(h).textContent : null; })()`;
    ok('2FA-Hinweis erscheint', await until(async () => /123 456/.test(await world.eval(NOTE) || '')));
    const note = await portal.evaluate(() => { const h = document.getElementById('__vault_totp_notif__'); return h ? { root: h.shadowRoot, text: h.textContent } : null; });
    ok('Seite kann den 2FA-Code nicht lesen', !!note && note.root === null && note.text === '', note);
    // Der Worker gibt einer Seite nur Passwörter ihrer eigenen Einträge
    ok('Worker verweigert fremdes Passwort', (await world.eval(`chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id: 3 }).then(r => r.password)`)) === null);
    ok('Worker liefert eigenes Passwort', (await world.eval(`chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id: 1 }).then(r => r.password)`)) === 'pw-1');

    // ── 4b. Der Worker prüft, von welcher Seite eine Anfrage kommt ──
    // Die Welt der Inhaltsskripte steht hier für eine Seite, die sich als Inhaltsskript ausgibt.
    const ask = (w, msg) => w.eval(`chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
    const callsTo = re => calls.filter(c => re.test(c.p)).length;
    const all = await ask(world, { type: 'GET_ENTRIES' });
    ok('Seite bekommt nicht die ganze Liste', !!all && all.ok === false && !all.entries, all);
    const extras = await ask(world, { type: 'GET_FIELDS', id: 1 });
    ok('Seite bekommt keine Zusatzfelder', !!extras && extras.ok === false && !extras.fields, extras);
    const delBefore = callsTo(/\/delete$/);
    await ask(world, { type: 'DELETE_ENTRY', id: 1 });
    await ask(world, { type: 'UPDATE_ENTRY', id: 1, entry: { title: 'x', password: 'y' } });
    ok('Seite kann nichts löschen oder ändern', callsTo(/\/delete$/) === delBefore && !calls.some(c => c.m === 'POST' && c.p === '/entries/1'));
    const mine = await ask(world, { type: 'GET_MATCHING_ENTRIES', url: 'https://example.org/' });
    ok('Vorschläge richten sich nach der echten Adresse, nicht nach der genannten', !!mine && mine.entries.length === 2 && mine.entries.every(e => /^Testportal/.test(e.title)), mine);
    ok('Seite erfährt keine Notizen', !!mine && mine.entries.every(e => !('notes' in e)) && mine.entries.every(e => !('expires_at' in e)));
    ok('2FA-Code eines fremden Eintrags verweigert', (await ask(world, { type: 'GET_TOTP', id: 4 })) === null);
    const ownCode = await ask(world, { type: 'GET_TOTP', id: 2 });
    ok('2FA-Code des eigenen Eintrags geliefert', !!ownCode && ownCode.code === '123456', ownCode);
    // Passkeys: nur für die eigene Adresse, und nur Schlüssel dieser Adresse
    const pkBefore = callsTo(/^\/passkeys/);
    const foreignRp = await ask(world, { type: 'PASSKEYS_FOR_RP', rpId: 'example.org' });
    const foreignSig = await ask(world, { type: 'PASSKEY_ASSERT', id: 5, rpId: 'example.org', challenge: 'AQID' });
    ok('Passkeys einer fremden Adresse verweigert', foreignRp.ok === false && foreignSig.ok === false && callsTo(/^\/passkeys/) === pkBefore, { foreignRp, foreignSig });
    const wrongKey = await ask(world, { type: 'PASSKEY_ASSERT', id: 6, rpId: 'portal.test', challenge: 'AQID' });
    ok('Signatur mit einem Passkey einer anderen Adresse verweigert', wrongKey.ok === false && callsTo(/\/assert$/) === 0, wrongKey);
    const ownHash = await ask(world, { type: 'PASSKEY_ASSERT', id: 5, rpId: 'portal.test', clientDataHash: 'h' });
    ok('Signatur über selbst gebaute Client-Daten verweigert', ownHash.ok === false && callsTo(/\/assert$/) === 0, ownHash);
    const sig = await ask(world, { type: 'PASSKEY_ASSERT', id: 5, rpId: 'portal.test', challenge: 'AQID' });
    const sigData = sig && sig.client_data_json ? JSON.parse(Buffer.from(sig.client_data_json, 'base64url').toString()) : {};
    ok('Signatur mit dem eigenen Passkey nennt die echte Herkunft', !!sig && sig.ok === true && callsTo(/^\/passkeys\/5\/assert$/) === 1 && sigData.origin === site('portal.test') && sigData.challenge === 'AQID' && sigData.type === 'webauthn.get', { sig, sigData });
    ok('Passkey nicht bei fremdem Eintrag ablegbar', (await ask(world, { type: 'PASSKEY_CREATE', rpId: 'portal.test', challenge: 'AQID', entryId: 3, userHandle: 'dQ', userName: 'x' })).ok === false && !calls.some(c => c.m === 'POST' && c.p === '/passkeys'));

    // Ganzer Weg einer Passkey-Anmeldung: Seite fragt, Dialog erscheint, echter Klick wählt
    const local = `http://127.0.0.1:${port}`;
    const pk = watch(await ctx.newPage());
    await pk.goto(local + '/login');
    await pk.bringToFront();
    ok('Seite sieht den Tresor als Passkey-Gerät', await until(() => pk.evaluate(() => window.__onvPasskeyPatched === true && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())));
    await pk.evaluate(() => {
        window.__pk = navigator.credentials.get({ publicKey: { challenge: new Uint8Array([1, 2, 3, 4]), rpId: '127.0.0.1' } }).then(c => ({
            id: c.id, inst: c instanceof PublicKeyCredential, data: new TextDecoder().decode(c.response.clientDataJSON),
            sig: new TextDecoder().decode(c.response.signature), json: c.toJSON().response.clientDataJSON,
        }), e => ({ err: String(e) }));
    });
    const pkWorld = await contentWorld(ctx, pk);
    const PK_ITEM = `(() => { const h = document.getElementById('__onv_passkey_ui__'); const it = h && chrome.dom.openOrClosedShadowRoot(h).querySelector('.it'); if (!it) return null; const r = it.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: it.textContent }; })()`;
    const item = await until(() => pkWorld.eval(PK_ITEM));
    ok('Passkey-Dialog zeigt den Passkey der Seite', !!item && /Lokaler Dienst/.test(item.text), item);
    if (item) await pk.mouse.click(item.x, item.y);
    const got = await pk.evaluate(() => Promise.race([window.__pk, new Promise(r => setTimeout(() => r({ err: 'keine Antwort' }), 5000))]));
    const gotData = got && got.data ? JSON.parse(got.data) : {};
    const signed = calls.find(c => c.p === '/passkeys/7/assert');
    const wantHash = got && got.data ? crypto.createHash('sha256').update(got.data).digest('base64url') : '';
    ok('Passkey-Anmeldung liefert die Signatur an die Seite', !!got && !got.err && got.inst === true && got.id === 'QUJD' && got.sig === 'sig', got);
    ok('Client-Daten nennen Herkunft und Aufgabe der Seite', gotData.type === 'webauthn.get' && gotData.challenge === 'AQIDBA' && gotData.origin === local && gotData.crossOrigin === false, gotData);
    ok('Server signiert genau diese Client-Daten', !!signed && new URLSearchParams(signed.body).get('client_data_hash') === wantHash && wantHash !== '', signed);
    await pk.close();

    // ── 4c. 2FA-Code für den zweiten Schritt: nur im Tab der Anmeldung ──
    // Im Tab „portal" wurde eben ein Eintrag mit 2FA ausgefüllt.
    const strange = watch(await ctx.newPage());
    await strange.goto(site('fremd.test') + '/otp');
    const sworld = await contentWorld(ctx, strange);
    await strange.bringToFront();
    await strange.click('#code');
    await sleep(900);
    ok('Anderer Tab: kein 2FA-Hinweis', (await strange.evaluate(() => !!document.getElementById('__vault_totp_notif__'))) === false);
    ok('Anderer Tab: kein vorgemerkter Code', (await ask(sworld, { type: 'GET_ARMED_TOTP' })) === null && (await ask(sworld, { type: 'GET_TOTP', id: 2 })) === null);
    const step = watch(await ctx.newPage());
    await step.goto(site('portal.test') + '/login');
    const stepWorld = await contentWorld(ctx, step);
    await step.bringToFront();
    await step.click('#user');
    await until(async () => /Testportal Benutzer/.test(await stepWorld.eval(DROP_TEXT) || ''));
    await clickItem(step, stepWorld, 1);
    ok('Klick auf einen Vorschlag füllt aus', await filled(step, 'max@firma.de', 'pw-2'));
    await step.goto(site('sso.test') + '/otp');
    const NOTE2 = `(() => { const h = document.getElementById('__vault_totp_notif__'); return h ? chrome.dom.openOrClosedShadowRoot(h).textContent : null; })()`;
    ok('Folgeseite im selben Tab: 2FA-Code liegt bereit, auch auf anderem Host', await until(async () => /123 456/.test(await (await contentWorld(ctx, step)).eval(NOTE2) || '')));
    await step.close();

    // ── 4d. „Passwort speichern?" ──
    await strange.goto(site('fremd.test') + '/login');
    // Eine Seite kann weder den Host fälschen noch das Angebot auf einen anderen Eintrag lenken
    await ask(sworld, { type: 'SET_PENDING_CAPTURE', data: { host: 'bank.de', origin: 'https://bank.de', url: 'https://bank.de/', user: 'x', pw: 'y' } });
    const forged = await ask(sworld, { type: 'TAKE_PENDING_CAPTURE' });
    ok('Speichern-Hinweis nennt den echten Host', !!forged && !!forged.capture && forged.capture.host === 'fremd.test' && forged.capture.kind === 'save', forged);
    const hijack = await ask(sworld, { type: 'CAPTURE_DECISION', decision: { action: 'update', entryId: 1 } });
    ok('Seite kann kein fremdes Passwort überschreiben', !!hijack && hijack.ok === false && !calls.some(c => c.m === 'POST' && c.p === '/entries/1'), hijack);
    // Echte Anmeldung: Hinweis erscheint, und Speichern klappt auch, wenn der Browser
    // den Worker inzwischen beendet hat.
    await strange.fill('#user', 'neu@firma.de');
    await strange.fill('#pw', 'geheim-123');
    await strange.press('#pw', 'Enter');
    const BANNER = `(() => { const h = document.getElementById('__vault_capture_banner__'); return h ? chrome.dom.openOrClosedShadowRoot(h) : null; })()`;
    let bworld = null;
    ok('Speichern-Hinweis erscheint nach dem Anmelden', await until(async () => { bworld = await contentWorld(ctx, strange); return /Passwort speichern\?/.test(await bworld.eval(`(r => r ? r.textContent : '')(${BANNER})`)); }, 8000, 300));
    ok('Worker wird beendet', await stopWorker(b, ext));
    const okBtn = await bworld.eval(`(() => { const r = ${BANNER}.querySelector('.ok').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await strange.mouse.click(okBtn.x, okBtn.y);
    const saved = await until(() => calls.find(c => c.m === 'POST' && c.p === '/entries'));
    const savedForm = saved ? new URLSearchParams(saved.body) : null;
    ok('Speichern nach beendetem Worker legt den Eintrag an', !!savedForm && savedForm.get('title') === 'fremd.test' && savedForm.get('username') === 'neu@firma.de' && savedForm.get('password') === 'geheim-123' && savedForm.get('url') === site('fremd.test'), saved);
    ok('Hinweis verschwindet nach dem Speichern', await until(() => strange.evaluate(() => !document.getElementById('__vault_capture_banner__'))));
    await strange.close();

    // ── 5. Eingebetteter Rahmen eines anderen Hosts ──
    const beforeFrames = statusCalls();
    const host = watch(await ctx.newPage());
    await host.goto(site('portal.test') + '/rahmen');
    await host.bringToFront();
    const frame = await until(() => host.frames().find(f => f.url().includes('sso.test')));
    ok('Rahmen geladen', !!frame);
    const fworld = await contentWorld(ctx, frame);
    await frame.click('#user');
    ok('Rahmen: nur Einträge seiner eigenen Adresse', await until(async () => { const s = await fworld.eval(DROP_TEXT) || ''; return /Anmeldedienst/.test(s) && !/Testportal/.test(s); }));
    const box = await (await frame.frameElement()).boundingBox();
    await clickItem(host, fworld, 0, box);
    ok('Rahmen: Klick füllt aus', await filled(frame, 'sso@firma.de', 'pw-4'));
    ok('Rahmen: fremdes Passwort verweigert', (await fworld.eval(`chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id: 1 }).then(r => r.password)`)) === null);
    ok('Rahmen: fremder 2FA-Code verweigert', (await fworld.eval(`chrome.runtime.sendMessage({ type: 'GET_TOTP', id: 2 })`)) === null);
    // Merkt der Rahmen seinen Eintrag für den zweiten Schritt vor, bekommt die umgebende Seite den Code nicht
    await ask(fworld, { type: 'ARM_TOTP', id: 4 });
    const hworld = await contentWorld(ctx, host);
    const outer = [await ask(hworld, { type: 'GET_ARMED_TOTP' }), await ask(hworld, { type: 'GET_TOTP', id: 4 })];
    const inner = await ask(fworld, { type: 'GET_ARMED_TOTP' });
    ok('Rahmen: sein 2FA-Code geht nicht an die umgebende Seite', outer[0] === null && outer[1] === null && !!inner && inner.code === '123456', { outer, inner });
    const framePk = await ask(fworld, { type: 'PASSKEYS_FOR_RP', rpId: 'sso.test' });
    const frameCap = await ask(fworld, { type: 'CAPTURE_DECISION', decision: { action: 'save' } });
    ok('Rahmen: keine Passkeys, kein Speichern-Hinweis', framePk.ok === false && frameCap.ok === false, { framePk, frameCap });
    // Ausfüllen aus dem Popup für einen Eintrag der Hauptseite: Der Rahmen bleibt leer
    const clearFrame = () => frame.evaluate(() => { document.getElementById('user').value = ''; document.getElementById('pw').value = ''; });
    const fillTab = msg => ext.evaluate(async ([u, m]) => { const [tab] = await chrome.tabs.query({ url: u + '/rahmen' }); return chrome.tabs.sendMessage(tab.id, m).then(r => r || null, () => null); }, [site('portal.test'), msg]);
    await clearFrame();
    await fillTab({ type: 'VAULT_FILL', id: '1', username: 'admin@firma.de', password: 'pw-1', has_totp: false, urls: site('portal.test') });
    await sleep(500);
    const afterForeign = await fields(frame);
    ok('Rahmen erhält kein Passwort der Hauptseite', afterForeign.user === '' && afterForeign.pw === '', afterForeign);
    ok('Rahmen kann den Auftrag der Hauptseite nicht abholen', (await fworld.eval(`chrome.runtime.sendMessage({ type: 'TAKE_PENDING_FILL' }).then(r => r.fill)`)) === null);
    await fillTab({ type: 'VAULT_FILL', id: '4', username: 'sso@firma.de', password: 'pw-4', has_totp: false, urls: site('sso.test') });
    ok('Rahmen wird für seinen eigenen Eintrag ausgefüllt', await filled(frame, 'sso@firma.de', 'pw-4'));
    ok('Rahmen lösen keine Statusabfrage am Server aus', statusCalls() === beforeFrames, { beforeFrames, after: statusCalls() });
    await host.close();

    // ── 6. Popup als Seite: Ablaufdatum, Zusatzfelder, Löschen mit Rückgängig ──
    const pop = watch(await ctx.newPage());
    await pop.goto(EXT + 'popup.html');
    await pop.waitForSelector('#eList .entry', { timeout: 8000 });
    await pop.click('#eList .entry >> nth=0');
    await pop.click('#btnDetailEdit');
    ok('Formular: Ablaufdatum vorbelegt', await until(async () => (await pop.inputValue('#neExpires')) === '2027-03-31'));
    await pop.click('#btnLoadEditFields');
    await pop.waitForSelector('#neFieldsList .cf-row');
    await pop.click('#btnAddField');
    await pop.fill('#neFieldsList .cf-row >> nth=1 >> .cf-name', 'PIN');
    await pop.fill('#neFieldsList .cf-row >> nth=1 >> .cf-val', '0815');
    await pop.check('#neFieldsList .cf-row >> nth=1 >> .cf-secret');
    await pop.fill('#neExpires', '');
    await pop.click('#btnSaveNew');
    await pop.waitForSelector('#eList .entry', { timeout: 8000 });
    const upd = calls.filter(c => c.m === 'POST' && c.p === '/entries/1').pop();
    const form = upd ? new URLSearchParams(upd.body) : null;
    const sent = form && form.get('fields') ? JSON.parse(form.get('fields')) : null;
    ok('Server erhält das geleerte Ablaufdatum', !!form && form.has('expires_at') && form.get('expires_at') === '');
    ok('Server erhält die Zusatzfelder', !!sent && sent.length === 2 && sent[0].name === 'Kundennummer' && sent[1].is_secret === true && sent[1].value === '0815', sent);

    await pop.click('#eList .entry >> nth=1');
    await until(async () => (await pop.textContent('#detailName') || '').trim() !== '');
    const title = await pop.textContent('#detailName');
    await pop.click('#btnDetailDelete');
    await pop.waitForSelector('#toastAction', { state: 'visible', timeout: 8000 });
    ok('Gelöschter Eintrag verschwindet aus der Liste', await until(async () => !(await pop.textContent('#eList')).includes(title)));
    ok('Zähler sinkt nach dem Löschen', await badgeIs('1'));
    await pop.click('#toastAction');
    ok('Rückgängig stellt den Eintrag wieder her', await until(async () => calls.some(c => /^\/entries\/\d+\/restore$/.test(c.p)) && (await pop.textContent('#eList')).includes(title)));
    ok('Zähler steigt nach dem Rückgängig', await badgeIs('2'));
    await pop.close();

    // ── 7. Einstellungen: wirken sofort ──
    await ext.bringToFront();
    await ext.reload();
    await ext.waitForSelector('#showBadge');
    ok('Serverstand wird gemeldet', await until(async () => /Stand 4 – alle Funktionen/.test(await ext.textContent('#serverCompat'))));
    await ext.uncheck('#showBadge');
    ok('Zähler abschaltbar', await badgeIs(''));
    await ext.check('#showBadge');
    ok('Zähler wieder an', await badgeIs('2'));
    ok('Kein Speichern-Knopf für die Sicherheit', (await ext.locator('#btnSaveSec').count()) === 0);
    await ext.uncheck('#clipClear');
    ok('Schalter speichert sofort', await until(() => ext.evaluate(() => new Promise(r => chrome.storage.local.get(['clipClear'], c => r(c.clipClear === false))))));
    ok('Schalter sperrt den Tresor nicht', (await send({ type: 'GET_LOCK' })).unlocked === true);
    ok('Hinweis „Gespeichert"', /Gespeichert/.test(await ext.textContent('#savedSecMsg')));
    await ext.check('#clipClear');
    await ext.selectOption('#lockDuration', '60');
    ok('Neue Sperrdauer gespeichert', await until(() => ext.evaluate(() => new Promise(r => chrome.storage.local.get(['lockDuration'], c => r(c.lockDuration === '60'))))));
    ok('Neue Sperrdauer sperrt den Tresor', await until(async () => (await send({ type: 'GET_LOCK' })).unlocked === false));
    ok('Sperren leert den Zähler', await badgeIs(''));

    // ── 8. Gesperrt, Tresor in dieser Sitzung schon gelesen: Hinweis nur bei bekannten Adressen ──
    const other = watch(await ctx.newPage());
    await other.goto(site('fremd.test') + '/login');
    const oworld = await contentWorld(ctx, other);
    await other.bringToFront();
    await other.click('#user');
    await sleep(900);
    await other.click('#pw');
    await sleep(900);
    ok('Gesperrt: kein Hinweis auf Seiten ohne Eintrag', (await oworld.eval(DROP_SHOWN)) === false);
    await other.close();
    await portal.bringToFront();
    await portal.evaluate(() => { document.getElementById('user').value = ''; document.getElementById('pw').value = ''; document.getElementById('pw').focus(); });
    await portal.focus('#user');
    ok('Gesperrt: Hinweis auf Seiten mit Eintrag', await until(async () => /Tresor gesperrt/.test(await world.eval(DROP_TEXT) || '')));

    // ── 9. Ersteinrichtung: Einstellungen mit ?login=1 starten die Anmeldung von selbst ──
    const opt = watch(await ctx.newPage());
    await opt.goto(EXT + 'options.html?login=1');
    ok('Anmeldung startet von selbst', await until(async () => /Anmeldung/.test(await opt.textContent('#ssoMsg')) && !opt.url().includes('login=1')));

    await opt.close();

    // ── 10. Die Anmeldung gehört zu genau einem Server ──
    const set = watch(await ctx.newPage());
    const login = () => set.evaluate(u => new Promise(r => chrome.storage.local.set({ serverUrl: u, apiRefreshToken: 'refX', apiRefreshExpiresAt: Date.now() + 864e5 }, r)), api);
    const stored = () => set.evaluate(() => new Promise(r => chrome.storage.local.get(['serverUrl', 'apiRefreshToken'], r)));
    await set.goto(EXT + 'options.html');
    await login();
    await set.reload();
    await until(() => set.isVisible('#btnLogout'));
    // Abmelden widerruft beim Server der Anmeldung, nicht bei der Adresse im Feld
    await set.fill('#serverUrl', 'http://127.0.0.1:9/woanders');
    await set.click('#btnLogout');
    const revoke = await until(() => calls.find(c => c.p === '/oauth/revoke'));
    const loggedOut = await until(async () => !(await stored()).apiRefreshToken && /Abgemeldet/.test(await set.textContent('#ssoMsg')));
    ok('Abmelden widerruft beim eigenen Server', !!revoke && new URLSearchParams(revoke.body).get('token') === 'refX' && !!loggedOut, revoke);
    // Dieselbe Adresse speichern behält die Anmeldung, eine andere verwirft sie
    await login();
    await set.reload();
    await set.fill('#serverUrl', api);
    await set.click('#btnSave');
    await sleep(300);
    // (der Worker darf den Schlüssel inzwischen erneuert haben)
    const kept = await stored();
    ok('Gleiche Adresse: Anmeldung bleibt', !!kept.apiRefreshToken && kept.serverUrl === api, kept);
    await set.fill('#serverUrl', 'https://anderer-server.test');
    await set.click('#btnSave');
    ok('Andere Adresse: Anmeldung verworfen', await until(async () => { const c = await stored(); return c.serverUrl === 'https://anderer-server.test' && !c.apiRefreshToken; }), await stored());
    ok('Andere Adresse: Hinweis auf neue Anmeldung', /neu anmelden/.test(await set.textContent('#savedMsg')));

    ok('Keine Seitenfehler', errs.length === 0, errs.slice(0, 5));
    await b.close();
    server.close();
    process.exit(t.finish() ? 0 : 1);
})().catch(e => { console.error('ABBRUCH', e.stack || e); process.exit(1); });
