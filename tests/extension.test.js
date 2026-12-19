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
const fs = require('fs');
const path = require('path');
const { EXT_DIR, sleep, until, checks, launchExtension, contentWorld } = require('./helpers');

const t = checks('Erweiterung');
const ok = t.ok;
const calls = [];
let unlocked = false, port = 0;
const deleted = new Set();

const FORM_LOGIN = '<!doctype html><title>Anmeldung</title><form><input id="user" name="username" autocomplete="username"><input id="pw" type="password" name="password" autocomplete="current-password"><button type="button">Anmelden</button></form>';
const FORM_NEW   = '<!doctype html><title>Registrierung</title><form><input id="user" autocomplete="username"><input id="pw" type="password" autocomplete="new-password"><input type="password" id="pw2"></form>';
const pageFrame  = () => `<!doctype html><title>Portal</title><h1>Portal</h1><iframe id="f" src="http://sso.test:${port}/login" width="420" height="220"></iframe>`;

const site = host => `http://${host}:${port}`;
function entries() {
    return [
        { id: 1, title: 'Testportal Admin', username: 'admin@firma.de', url: site('portal.test'), has_totp: false, can_write: true, favorite: false, field_count: 1, passkey_count: 0, expires_at: '2027-03-31 00:00:00', has_favicon: false },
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

    ok('Keine Seitenfehler', errs.length === 0, errs.slice(0, 5));
    await b.close();
    server.close();
    process.exit(t.finish() ? 0 : 1);
})().catch(e => { console.error('ABBRUCH', e.stack || e); process.exit(1); });
