'use strict';

/*
 * Echte Erweiterung in Chromium gegen einen nachgestellten OpenNIT-Server
 * (Schnittstelle 4).
 *
 * Geprüft wird, was nur mit Hintergrunddienst, Inhaltsskripten und dem Rahmen
 * der Erweiterung zusammen stimmt: Vorschlagsliste und ihr Schutz gegen die Seite,
 * Ausfüllen in eingebetteten Rahmen, Sperrhinweis, Zähler am Symbol, Rückgängig,
 * Einstellungen, mehrere Instanzen.
 *
 * Hostnamen: portal.test (zwei Einträge), sso.test (ein Eintrag, als Rahmen
 * eingebettet), sicher.test (Eintrag mit https-Adresse), fremd.test (kein
 * Eintrag). Alle zeigen auf den Testserver.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EXT_DIR, sleep, until, checks, launchExtension, contentWorld, stopWorker, vaultFrame } = require('./helpers');

const t = checks('Erweiterung');
const ok = t.ok;
const calls = [];
let unlocked = false, port = 0;
const deleted = new Set();

const FORM_LOGIN = '<!doctype html><title>Anmeldung</title><form><input id="user" name="username" autocomplete="username"><input id="pw" type="password" name="password" autocomplete="current-password"><button type="button">Anmelden</button></form>';
const FORM_NEW   = '<!doctype html><title>Registrierung</title><form><input id="user" autocomplete="username"><input id="pw" type="password" autocomplete="new-password"><input type="password" id="pw2"></form>';
const FORM_OTP   = '<!doctype html><title>Zweiter Schritt</title><form><input id="code" autocomplete="one-time-code" inputmode="numeric"></form>';
const FORM_USER  = '<!doctype html><title>Erster Schritt</title><form><input id="user" name="username" autocomplete="username"></form>';
// Schalter, mit denen der Testserver ausfällt
const fail = { lock: false, token: false, unlockDrop: false, oldApi: false };
// Server ab Stand 5: Die Entsperrung gilt nur mit dem Geheimnis, das er dabei ausgibt.
let secret = '', secretNo = 0;
const issued = {};
const pageFrame  = () => `<!doctype html><title>Portal</title><h1>Portal</h1><iframe id="f" src="http://sso.test:${port}/login" width="420" height="220"></iframe>`;

const site = host => `http://${host}:${port}`;
function entries() {
    return [
        { id: 1, title: 'Testportal Admin', username: 'admin@firma.de', notes: 'nur für den Tresor', url: site('portal.test'), has_totp: false, can_write: true, favorite: false, field_count: 1, passkey_count: 1, expires_at: '2027-03-31 00:00:00', has_favicon: false },
        { id: 2, title: 'Testportal Benutzer', username: 'max@firma.de', url: site('portal.test'), has_totp: true, can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
        { id: 3, title: 'Anderes System', username: 'root', url: 'https://example.org', can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
        { id: 4, title: 'Anmeldedienst', username: 'sso@firma.de', url: site('sso.test'), has_totp: true, can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
        { id: 5, title: 'Sicheres Portal', username: 'sicher@firma.de', url: 'https://sicher.test', can_write: true, field_count: 0, passkey_count: 0, has_favicon: false },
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
            if (u.pathname === '/nurname') return r.end(FORM_USER);
            return r.end(FORM_LOGIN);
        }
        const p = u.pathname.replace('/api/vault/extension', '');
        calls.push({ m: q.method, p, body, h: q.headers.host, u: q.headers['x-vault-unlock'] || '' });
        if (p === '/oauth/revoke') return json({ ok: true });
        if (p === '/oauth/token') return fail.token ? json({ error: 'bad gateway' }, 502) : json({ access_token: 'acc', refresh_token: 'ref2', expires_in: 600, refresh_expires_in: 86400 });
        if (p === '/status') return json({ ok: true, user: 'Max Mustermann', app_name: 'Testinstanz', api_version: fail.oldApi ? 4 : 5, device_keys: 0, pin_enabled: true });
        // unlockDrop: Die Anfrage kommt an, die Antwort geht verloren.
        if (p === '/unlock') {
            unlocked = true;
            secret = !fail.oldApi && new URLSearchParams(body).get('session_bound') === '1' ? 'geheim-' + (++secretNo) + '-abcdefghijklmnopqrstuvwxyz' : '';
            if (secret) issued[secret] = q.headers.host;
            if (fail.unlockDrop) return q.socket.destroy();
            return json(secret ? { ok: true, unlock_secret: secret } : { ok: true });
        }
        if (p === '/lock') { if (fail.lock) return json({ error: 'nicht erreichbar' }, 503); unlocked = false; secret = ''; return json({ ok: true }); }
        if (!unlocked || (secret && q.headers['x-vault-unlock'] !== secret)) return json({ error: 'locked' }, 423);
        if (p === '/device-keys') return json({ ok: true, keys: [] });
        if (p === '/device-keys/register/begin') {
            const pin = new URLSearchParams(body).get('pin') || '';
            if (!pin) return json({ ok: false, pin_required: true, error: 'PIN erforderlich.' }, 400);
            return json({ ok: false, error: 'PIN falsch.', lock_secs: 0 }, 401);
        }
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
        if ((m = /^\/entries\/(\d+)\/password\/check$/.exec(p))) return json({ ok: true, match: new URLSearchParams(body).get('password') === 'pw-' + m[1] });
        if ((m = /^\/entries\/(\d+)\/totp$/.exec(p))) return json({ ok: true, code: '123456', remaining: 20 });
        if ((m = /^\/entries\/(\d+)\/fields$/.exec(p))) return json({ ok: true, fields: [{ name: 'Kundennummer', value: '4711', is_secret: false }] });
        if ((m = /^\/entries\/(\d+)\/delete$/.exec(p))) { deleted.add(+m[1]); return json({ ok: true }); }
        if ((m = /^\/entries\/(\d+)\/restore$/.exec(p))) { deleted.delete(+m[1]); return json({ ok: true }); }
        if ((m = /^\/entries\/(\d+)$/.exec(p))) return json({ ok: true });
        return json({ error: 'nf' }, 404);
    });
});

// Die Liste nimmt Klicks erst an, wenn sie eine Weile unverdeckt zu sehen war.
const ARM_MS = 600;
// Von der Seite aus sind die Elemente der Erweiterung leere Hüllen am Ende des Dokuments.
const SHELLS = () => [...document.documentElement.children].filter(e => e.tagName === 'DIV' && e.style.position === 'fixed')
    .map(e => ({ root: e.shadowRoot, text: e.textContent, kids: e.children.length }));
// Alles, was eine Seite über ihr Inhaltsskript erreichen darf. Wer hier etwas ergänzt,
// gibt Webseiten eine neue Möglichkeit – das soll auffallen.
const PAGE_MESSAGES = ['GET_API_VERSION', 'INPAGE_CLOSE', 'INPAGE_OPEN', 'PROBE_REPLY', 'SET_PENDING_CAPTURE', 'TAKE_PENDING_CAPTURE', 'TAKE_PENDING_FILL', 'TOTP_AFTER_FILL', 'TOTP_FOR_FIELD'];
const FRAME_MESSAGES = ['GET_API_VERSION', 'GET_FAVICON', 'INPAGE_ACT', 'INPAGE_HELLO', 'INPAGE_SIZE'];

(async () => {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    const api = `http://127.0.0.1:${port}`;
    const b = await launchExtension();
    const { ctx, EXT } = b;
    const errs = [];
    const watch = p => { p.on('pageerror', e => errs.push(p.url().split('/').pop() + ': ' + e.message)); return p; };
    const statusCalls = () => calls.filter(c => c.p === '/status').length;

    const rootText = f => f.evaluate(() => document.getElementById('root').textContent).catch(() => null);
    const listText = async (page, parent) => { const f = await vaultFrame(page, 'list', parent); return f ? rootText(f) : null; };
    const listShown = async (page, parent) => !!(await vaultFrame(page, 'list', parent));
    const toastText = async page => { const f = await vaultFrame(page, 'toast'); return f ? rootText(f) : null; };
    // Echter Mausklick wie von einem Menschen: Der Zeiger liegt schon einen Moment auf
    // dem Element, bevor er drückt. Ein Klick im selben Augenblick zählt nicht sofort.
    async function calmClick(loc) {
        await loc.hover();
        await sleep(260);
        await loc.click();
    }
    // Klick auf einen Vorschlag – erst, wenn die Liste Klicks annimmt.
    async function clickItem(page, i, parent) {
        const f = await until(() => vaultFrame(page, 'list', parent));
        await sleep(ARM_MS);
        await calmClick(f.locator('.vi').nth(i));
        return f;
    }
    // Das Fenster der Erweiterung (Popup am Symbol), das sie selbst geöffnet hat
    // Aufrufe am Browser selbst haben keine eigene Frist: Keiner darf den Lauf aufhalten.
    const soon = (p, ms = 5000) => Promise.race([Promise.resolve(p).catch(() => undefined), sleep(ms).then(() => undefined)]);
    const bcdp = await b.browser.newBrowserCDPSession();
    const vaultWindows = async () => ((await soon(bcdp.send('Target.getTargets'))) || { targetInfos: [] }).targetInfos.filter(x => x.url.startsWith(EXT + 'popup.html')).map(x => x.targetId);
    const openedSince = async before => (await vaultWindows()).filter(id => !before.includes(id));
    const closeOpenedSince = async before => { for (const id of await openedSince(before)) await soon(bcdp.send('Target.closeTarget', { targetId: id })); };
    // Etwas, das die Seite wirklich über die Elemente der Erweiterung legen kann: ein eigenes
    // Element in der obersten Ebene – fast durchsichtig und klickdurchlässig.
    const COVER = () => { const o = document.createElement('div'); o.id = 'falle'; o.setAttribute('popover', 'manual'); o.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;margin:0;border:0;padding:0;background:#fff;opacity:.02;pointer-events:none'; document.documentElement.appendChild(o); o.showPopover(); };
    // Die echte Zwischenablage des Browsers: mit Strg+C füllen und mit Strg+V auslesen, wie ein Nutzer.
    const clipPage = async fn => { const p = await ctx.newPage(); await p.setContent('<textarea id="z"></textarea>'); await p.bringToFront(); try { return await fn(p); } finally { await p.close(); } };
    const clipSet = text => clipPage(async p => { await p.evaluate(v => { const z = /** @type {HTMLTextAreaElement} */ (document.getElementById('z')); z.value = v; z.focus(); z.select(); }, text); await p.keyboard.press('Control+C'); await sleep(150); });
    const clipGet = () => clipPage(async p => { await p.focus('#z'); await p.keyboard.press('Control+V'); await sleep(200); return p.inputValue('#z'); });
    const fields = target => target.evaluate(() => ({ user: document.getElementById('user').value, pw: document.getElementById('pw').value }));
    const filled = (target, user, pw) => until(async () => { const f = await fields(target); return f.user === user && f.pw === pw; });
    const clearFields = target => target.evaluate(() => { document.getElementById('user').value = ''; document.getElementById('pw').value = ''; });

    // ── 1. Ohne Verbindung: Erweiterung lädt, Liste ist vor der Seite geschützt ──
    const reg = watch(await ctx.newPage());
    await reg.goto(site('portal.test') + '/neu');
    await reg.click('#pw');
    let lf = await until(() => vaultFrame(reg, 'list'));
    ok('Vorschlag für ein neues Passwort erscheint', !!lf && /Starkes Passwort erzeugen/.test(await rootText(lf) || ''));
    ok('Logo in der Liste geladen', await until(() => lf.evaluate(() => { const i = document.querySelector('img[alt="OpenNIT"]'); return !!i && i.naturalWidth > 0; })));
    ok('Liste ist für Bildschirmleser ausgezeichnet', await lf.evaluate(() => !!document.querySelector('[role="listbox"] [role="option"]') && document.getElementById('live').getAttribute('aria-live') === 'polite'));
    const seen = await reg.evaluate(`({ shells: (${SHELLS})(), frames: window.length, iframes: document.querySelectorAll('iframe').length })`);
    ok('Seite sieht nur eine leere Hülle der Liste', seen.shells.length === 1 && seen.shells[0].root === null && seen.shells[0].text === '' && seen.shells[0].kids === 0 && seen.frames === 0 && seen.iframes === 0, seen);
    const direct = await reg.evaluate(id => new Promise(r => { const f = document.createElement('iframe'); f.onload = () => r('geladen'); f.onerror = () => r('gesperrt'); f.src = 'chrome-extension://' + id + '/inpage.html#x'; document.body.appendChild(f); setTimeout(() => { let same = null; try { same = f.contentDocument && f.contentDocument.body ? f.contentDocument.body.childElementCount : 'fremd'; } catch (e) { same = 'fremd'; } f.remove(); r('zeit:' + same); }, 1200); }), b.extId);
    const selfLoaded = reg.frames().some(f => /inpage\.html#x/.test(f.url()));
    ok('Seite kann den Rahmen nicht über die feste Adresse der Erweiterung laden', !selfLoaded, direct);
    // Nachgemachte Klicks – aus der Seite auf die Hülle und selbst direkt auf dem Vorschlag – bewirken nichts
    await sleep(ARM_MS);
    await reg.evaluate(() => { const d = document.documentElement.lastElementChild; ['mousedown', 'mouseup', 'click'].forEach(n => d.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true, composed: true }))); });
    await lf.evaluate(() => { document.querySelector('.vi').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); });
    await sleep(300);
    ok('Nachgemachter Klick füllt nichts aus', (await reg.inputValue('#pw')) === '' && await listShown(reg));
    // Ein Klick direkt nach dem Erscheinen zählt nicht (Schutz vor untergeschobenen
    // Klicks). Dafür hält der Test die Uhr des Rahmens an, statt auf Tempo zu wetten.
    await lf.evaluate(() => { const real = Performance.prototype.now; Performance.prototype.now = function () { return window.__clock != null ? window.__clock : real.call(this); }; window.__clock = 0; });
    await lf.locator('.vi').first().click();
    await sleep(300);
    // Wer sehr schnell klickt, wird um einen zweiten Klick gebeten – nicht vor einer verdeckten Liste gewarnt.
    ok('Klick unmittelbar nach dem Erscheinen zählt nicht und bittet um einen zweiten', (await reg.inputValue('#pw')) === '' && await listShown(reg)
        && /Erneut klicken/.test(await rootText(lf)) && !/Nicht sicher/.test(await rootText(lf)), await rootText(lf));
    await lf.evaluate(() => { window.__clock = null; });
    // Ein Stylesheet der Seite kommt an die Hülle nicht heran
    const pageCss = await reg.addStyleTag({ content: 'html > div { opacity: 0 !important; top: 0 !important; }' });
    const shown = await reg.evaluate(() => { const cs = getComputedStyle(document.documentElement.lastElementChild); return { opacity: cs.opacity, top: cs.top }; });
    await pageCss.evaluate(el => el.remove());
    ok('Stylesheet der Seite kann die Liste nicht verstecken oder verschieben', shown.opacity === '1' && shown.top !== '0px', shown);
    // Ein Klick im selben Augenblick, in dem der Zeiger die Liste erreicht, fragt nach
    await reg.mouse.move(5, 5);
    await sleep(ARM_MS);
    await lf.locator('.vi').first().click();
    await sleep(300);
    ok('Klick ohne Verweilen füllt nichts aus und fragt nach', (await reg.inputValue('#pw')) === '' && /Erneut klicken/.test(await rootText(lf) || ''), await rootText(lf));
    // Ein fremdes Attribut an der Hülle (wie es andere Erweiterungen setzen) stört nicht
    await reg.evaluate(() => document.documentElement.lastElementChild.setAttribute('data-fremd', '1'));
    await sleep(200);
    ok('Fremdes Attribut an der Hülle: die Liste bleibt', await listShown(reg));
    // Fasst ein Skript der Seite die Hülle an, verschwindet die Liste
    await reg.evaluate(() => document.documentElement.lastElementChild.style.setProperty('opacity', '0', 'important'));
    ok('Von der Seite veränderte Hülle: die Liste verschwindet', await until(async () => !(await listShown(reg))));
    await reg.click('#user'); await reg.click('#pw');
    lf = await until(() => vaultFrame(reg, 'list'));
    await reg.evaluate(() => document.body.appendChild(document.documentElement.lastElementChild));
    ok('Von der Seite umgehängte Hülle: die Liste verschwindet', await until(async () => !(await listShown(reg))));
    // Verkleinert die Seite alles per CSS, zählt kein Klick
    await reg.click('#user'); await reg.click('#pw');
    lf = await until(() => vaultFrame(reg, 'list'));
    await reg.evaluate(() => { document.documentElement.style.zoom = '0.4'; });
    await sleep(ARM_MS);
    // Unter dem Zoom der Seite stimmen die Koordinaten des Testwerkzeugs nicht mehr:
    // den Zeiger tastend auf den ersten Vorschlag führen.
    await lf.evaluate(() => { document.addEventListener('mousemove', e => { window.__hit = !!e.target.closest('.vi'); }, true); });
    const box = await reg.evaluate(() => { const r = document.documentElement.lastElementChild.getBoundingClientRect(); return { x: r.left, y: r.top }; });
    let onRow = false;
    for (const sc of [0.4, 1]) {
        for (let dy = 6; dy < 160 && !onRow; dy += 5) {
            await reg.mouse.move(box.x * sc + 50 * sc, box.y * sc + dy * sc);
            onRow = await lf.evaluate(() => window.__hit === true);
        }
        if (onRow) break;
    }
    await sleep(260);
    // Wirklich verkleinert: Der Klick füllt nichts aus. Die Auswahl geht im Fenster der
    // Erweiterung weiter, das die Seite nicht anfassen kann.
    let winBefore = await vaultWindows();
    await reg.mouse.down(); await reg.mouse.up();
    ok('Verkleinerte Liste: Der Klick füllt nichts aus, die Liste schließt, das Fenster der Erweiterung öffnet sich', onRow && await until(async () => !(await listShown(reg)))
        && (await reg.inputValue('#pw')) === '' && await until(async () => (await openedSince(winBefore)).length > 0), { onRow });
    await closeOpenedSince(winBefore);
    await reg.evaluate(() => { document.documentElement.style.zoom = ''; });
    await reg.mouse.move(5, 5);
    await soon(reg.bringToFront());
    await reg.click('#user'); await reg.click('#pw');
    lf = await until(() => vaultFrame(reg, 'list'));
    await reg.keyboard.press('Escape');
    ok('Esc schließt die Liste', !!lf && await until(async () => !(await listShown(reg))));
    // Dasselbe, wenn die Seite etwas über die Liste legt – auch fast durchsichtig und klickdurchlässig
    await reg.click('#pw');
    lf = await until(() => vaultFrame(reg, 'list'));
    await reg.evaluate(COVER);
    await sleep(ARM_MS);
    winBefore = await vaultWindows();
    await calmClick(lf.locator('.vi').first());
    ok('Überdeckte Liste: Der Klick füllt nichts aus, die Liste schließt, das Fenster der Erweiterung öffnet sich', await until(async () => !(await listShown(reg)))
        && (await reg.inputValue('#pw')) === '' && await until(async () => (await openedSince(winBefore)).length > 0));
    await closeOpenedSince(winBefore);
    await reg.evaluate(() => { document.getElementById('falle').remove(); });
    await soon(reg.bringToFront());
    // Was die Seite nur auf ihren eigenen Inhalt legt, erreicht die Liste nicht: ein Filter
    // oder eine Transparenz auf dem ganzen Dokument (Dunkelmodus) und Elemente ganz oben in
    // ihrer Stapelreihenfolge. Die Liste liegt darüber, ein Klick genügt.
    await reg.evaluate(() => {
        document.documentElement.style.filter = 'invert(1) hue-rotate(180deg)';
        document.documentElement.style.opacity = '0.98';
        const o = document.createElement('div'); o.id = 'decke'; o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'; document.documentElement.appendChild(o);
    });
    await reg.click('#user'); await reg.click('#pw');
    lf = await until(() => vaultFrame(reg, 'list'));
    await sleep(ARM_MS);
    await calmClick(lf.locator('.vi').first());
    ok('Filter und Transparenz auf der ganzen Seite: Ein Klick erzeugt das Passwort in beiden Feldern', await until(async () => { const v = await reg.inputValue('#pw'); return v.length === 20 && v === await reg.inputValue('#pw2'); }), await rootText(lf));
    await reg.evaluate(() => { document.documentElement.style.filter = ''; document.documentElement.style.opacity = ''; document.getElementById('decke').remove(); });
    ok('Meldung nach dem Erzeugen', await until(async () => /Starkes Passwort eingesetzt/.test(await toastText(reg) || '')));
    // Lage: Fehlt unter dem Feld der Platz, steht die Liste darüber; seitlich bleibt sie im Fenster.
    const geo = watch(await ctx.newPage());
    await geo.goto(site('portal.test') + '/neu');
    await geo.evaluate(() => { document.body.style.cssText = 'margin:0;height:100vh;display:flex;align-items:flex-end;justify-content:flex-end;padding:0 12px 24px;box-sizing:border-box'; });
    await geo.click('#pw');
    let gf = await until(() => vaultFrame(geo, 'list'));
    const lay = await until(async () => {
        const r = await geo.evaluate(() => { const h = document.documentElement.lastElementChild.getBoundingClientRect(), f = document.getElementById('pw').getBoundingClientRect(); return { top: h.top, bottom: h.bottom, left: h.left, right: h.right, height: h.height, fieldTop: f.top, vw: document.documentElement.clientWidth }; });
        return r.height < 300 && r.bottom <= r.fieldTop ? r : null;
    });
    ok('Feld am unteren Rand: Die Liste steht über dem Feld und ganz im Fenster', !!lay && lay.top >= 0 && lay.left >= 0 && lay.right <= lay.vw, lay);
    await sleep(ARM_MS);
    if (gf) await calmClick(gf.locator('.vi').first());
    ok('Feld am unteren Rand: Die Liste nimmt den Klick an', await until(async () => (await geo.inputValue('#pw')).length === 20));
    // Ein Dialog der Seite, der alles Übrige sperrt: Die Liste kommt hinein und bleibt erreichbar.
    await geo.goto(site('portal.test') + '/neu');
    await geo.evaluate(() => { const d = document.createElement('dialog'); d.id = 'dlg'; d.style.padding = '40px'; d.appendChild(document.querySelector('form')); document.body.appendChild(d); d.showModal(); });
    await geo.click('#pw');
    gf = await until(() => vaultFrame(geo, 'list'));
    const inDialog = await geo.evaluate(() => { const h = document.getElementById('dlg').lastElementChild; return !!h && h.tagName === 'DIV' && h.hasAttribute('popover'); });
    await sleep(ARM_MS);
    if (gf) await calmClick(gf.locator('.vi').first());
    ok('Feld in einem sperrenden Dialog der Seite: Die Liste ist erreichbar und füllt aus', !!gf && inDialog && await until(async () => (await geo.inputValue('#pw')).length === 20), { inDialog });
    await geo.close();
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
    const shipped = ['logo.png', 'mark.png', 'theme.css', 'inpage.css', 'inpage.js', 'offscreen.html', '_locales/de/messages.json', '_locales/en/messages.json', manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page]
        .concat(Object.values(manifest.icons), ...manifest.content_scripts.map(c => c.js), ...manifest.web_accessible_resources.map(w => w.resources));
    ok('Alle Dateien aus dem Manifest vorhanden', shipped.every(f => fs.existsSync(path.join(EXT_DIR, f))), shipped.filter(f => !fs.existsSync(path.join(EXT_DIR, f))));
    ok('Nur der Rahmen ist für Webseiten ladbar, und nur über eine wechselnde Adresse', manifest.web_accessible_resources.length === 1 && manifest.web_accessible_resources[0].resources.join() === 'inpage.html' && manifest.web_accessible_resources[0].use_dynamic_url === true);
    await reg.close();

    // ── 2. Verbindung einrichten (wie nach der Anmeldung) ──
    const ext = watch(await ctx.newPage());
    await ext.goto(EXT + 'options.html');
    await ext.evaluate(u => new Promise(r => chrome.storage.local.set({ serverUrl: u, apiRefreshToken: 'ref1', apiRefreshExpiresAt: Date.now() + 864e5 }, r)), api);
    await ext.evaluate(() => new Promise(r => chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, r)));
    const send = msg => ext.evaluate(m => new Promise(r => chrome.runtime.sendMessage(m, r)), msg);
    const badge = () => ext.evaluate(async u => { const [tab] = await chrome.tabs.query({ url: u + '/*' }); return tab ? await chrome.action.getBadgeText({ tabId: tab.id }) : 'kein Tab'; }, site('portal.test'));
    const badgeIs = v => until(async () => (await badge()) === v);
    const table = await ext.evaluate(async () => { const m = await import('./bg/messages.js'); const pick = k => Object.keys(m.MESSAGES).filter(n => m.MESSAGES[n][k] === true).sort(); return { page: pick('page'), frame: pick('frame'), bad: Object.keys(m.MESSAGES).filter(n => typeof m.MESSAGES[n].page !== 'boolean' || typeof m.MESSAGES[n].frame !== 'boolean' || typeof m.MESSAGES[n].run !== 'function') }; });
    ok('Nachrichtentabelle: jede Nachricht nennt, wer sie senden darf', table.bad.length === 0, table.bad);
    ok('Nachrichtentabelle: Webseiten erreichen nur die bekannten Nachrichten', table.page.join() === PAGE_MESSAGES.join() && table.frame.join() === FRAME_MESSAGES.join(), table);

    // ── 3. Gesperrt, noch nie gelesen: Hinweis am Anmeldeformular, kein Zähler ──
    const before = statusCalls();
    const portal = watch(await ctx.newPage());
    await portal.goto(site('portal.test') + '/login');
    const world = await contentWorld(ctx, portal);
    await portal.bringToFront();
    await portal.click('#user');
    ok('Gesperrt: Hinweis mit Entsperren', await until(async () => { const s = await listText(portal) || ''; return /Tresor gesperrt/.test(s) && /Hier entsperren/.test(s); }));
    ok('Kopf der Liste nennt die Instanz', /Testinstanz/.test(await listText(portal) || ''));
    ok('Seiten lösen keine Statusabfrage am Server aus', statusCalls() === before, { before, after: statusCalls() });
    ok('Gesperrt: kein Zähler am Symbol', (await badge()) === '');

    // Klick auf den Hinweis öffnet das Popup der Erweiterung mit dem Sperrschirm
    await clickItem(portal, 0);
    const popupTarget = async () => (await (await fetch(`http://127.0.0.1:${b.debugPort}/json/list`)).json()).find(x => x.url === EXT + 'popup.html');
    const target = await until(popupTarget);
    ok('Hinweis öffnet das Popup', !!target);
    if (target) {
        const sock = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise(r => sock.addEventListener('open', r));
        let n = 0; const wait = {};
        sock.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && wait[m.id]) { wait[m.id](m.result); delete wait[m.id]; } });
        const evalIn = expr => new Promise(r => { const id = ++n; wait[id] = x => r(x && x.result ? x.result.value : undefined); sock.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
        ok('Popup zeigt den Sperrschirm', await until(() => evalIn("getComputedStyle(document.getElementById('lockScreen')).display !== 'none' && getComputedStyle(document.getElementById('footer')).display === 'none'")));
        await evalIn("document.getElementById('lockPin').value = '1234'; document.getElementById('lockSubmit').click(); true");
        ok('Nach dem Entsperren: zwei Treffer', await until(() => evalIn("document.querySelectorAll('.group.match .entry[data-act=\"fill\"]').length === 2")));
        ok('Darunter der übrige Tresor', await evalIn("[...document.querySelectorAll('#eList .section-lbl')].some(l => l.textContent.trim() === 'Weitere Einträge (3)')"));
        // In den ersten Augenblicken nach dem Öffnen nimmt das Popup keinen Mausklick auf einen Eintrag an.
        await until(() => evalIn('performance.now() >= 620'));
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
    ok('Vorschläge nach dem Entsperren', await until(async () => { const s = await listText(portal) || ''; return /Testportal Admin/.test(s) && /Testportal Benutzer/.test(s) && !/Tresor gesperrt/.test(s) && !/Anmeldedienst/.test(s); }));
    await sleep(ARM_MS);
    // Nachgemachte Tastendrücke aus der Seite wählen nichts aus
    await portal.evaluate(() => { const u = document.getElementById('user'); ['ArrowDown', 'Enter'].forEach(k => u.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))); });
    await sleep(300);
    ok('Nachgemachte Eingabetaste füllt nichts aus', (await fields(portal)).pw === '');
    // Tasten wie von einem Menschen: gedrückt, kurz gehalten, losgelassen
    const tap = async key => { await portal.keyboard.down(key); await sleep(70); await portal.keyboard.up(key); await sleep(70); };
    await tap('ArrowDown');
    lf = await vaultFrame(portal, 'list');
    ok('Erste Pfeiltaste gibt der Liste die Tastatur und markiert den ersten Vorschlag', await until(() => lf.evaluate(() => document.hasFocus() && /Testportal Admin/.test((document.querySelector('.vi.selected') || {}).textContent || ''))));
    await tap('ArrowDown');
    ok('Pfeiltasten markieren und sagen den Vorschlag an', await until(() => lf.evaluate(() => { const s = document.querySelector('.vi.selected'); return !!s && s.getAttribute('aria-selected') === 'true' && /Testportal Benutzer/.test(s.textContent) && /Testportal Benutzer/.test(document.getElementById('live').textContent); })));
    await tap('Enter');
    ok('Eingabetaste füllt den markierten Vorschlag', await filled(portal, 'max@firma.de', 'pw-2'));
    ok('Nach dem Ausfüllen liegt die Tastatur wieder auf der Seite', await until(() => portal.evaluate(() => document.hasFocus() && ['INPUT', 'BODY'].includes(document.activeElement.tagName))));
    await sleep(400);
    ok('Liste bleibt nach dem Ausfüllen geschlossen', (await listShown(portal)) === false);
    ok('2FA-Hinweis erscheint', await until(async () => /123 456/.test(await toastText(portal) || '')));
    const note = await portal.evaluate(`(${SHELLS})()`);
    ok('Seite kann den 2FA-Code nicht lesen', note.length >= 1 && note.every(s => s.root === null && s.text === '' && s.kids === 0), note);

    // ── 4b. Der Hintergrunddienst prüft, von wem eine Nachricht kommt ──
    // Die Welt der Inhaltsskripte steht hier für eine Seite, die sich als Inhaltsskript ausgibt.
    const ask = (w, msg) => w.eval(`chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
    const callsTo = re => calls.filter(c => re.test(c.p)).length;
    const denied = r => !!r && r.ok === false && Object.keys(r).every(k => k === 'ok' || k === 'error');
    const pwBefore = callsTo(/\/password$/);
    ok('Seite bekommt kein Passwort, auch nicht das eigener Einträge', denied(await ask(world, { type: 'GET_PASSWORD', id: 1 })) && denied(await ask(world, { type: 'GET_PASSWORD', id: 3 })) && callsTo(/\/password$/) === pwBefore);
    ok('Seite bekommt nicht die ganze Liste', denied(await ask(world, { type: 'GET_ENTRIES' })));
    ok('Seite bekommt keine Zusatzfelder', denied(await ask(world, { type: 'GET_FIELDS', id: 1 })));
    const delBefore = callsTo(/\/delete$/);
    await ask(world, { type: 'DELETE_ENTRY', id: 1 });
    await ask(world, { type: 'UPDATE_ENTRY', id: 1, entry: { title: 'x', password: 'y' } });
    ok('Seite kann nichts löschen oder ändern', callsTo(/\/delete$/) === delBefore && !calls.some(c => c.m === 'POST' && c.p === '/entries/1'));
    ok('Seite erfährt weder Titel noch Benutzernamen der Einträge', denied(await ask(world, { type: 'GET_MATCHING_ENTRIES', url: site('portal.test') })));
    const order = await ask(world, { type: 'INPAGE_OPEN', kind: 'list', mode: 'login' });
    ok('Bestellt die Seite eine Liste, bekommt sie nur eine Marke', !!order && typeof order.token === 'string' && Object.keys(order).join() === 'token', order);
    ok('Seite kann die Marke nicht selbst einlösen oder darüber auswählen', denied(await ask(world, { type: 'INPAGE_HELLO', token: order.token })) && denied(await ask(world, { type: 'INPAGE_ACT', act: 'fill', id: 1 })) && (await fields(portal)).pw === 'pw-2');
    ok('Unbekannte Nachricht wird abgelehnt', denied(await ask(world, { type: 'GIBT_ES_NICHT' })) && denied(await ask(world, { type: 'constructor' })));
    ok('Seite kann die Zwischenablage nicht beschreiben und nichts vormerken', denied(await ask(world, { type: 'CLIP_WRITE', text: 'x' })) && denied(await ask(world, { type: 'ARM_TOTP', id: 2, tabId: 1 })) && denied(await ask(world, { type: 'SET_MATCH_MODE', id: 1, mode: 'domain' })));
    ok('Seite kann keine Instanz wechseln oder anlegen', denied(await ask(world, { type: 'INSTANCE_SWITCH', id: 'x' })) && denied(await ask(world, { type: 'INSTANCE_LOGIN', serverUrl: 'https://boese.test', tokens: { access_token: 'a', refresh_token: 'b' } })) && denied(await ask(world, { type: 'INSTANCES' })));
    ok('2FA-Code direkt abfragen: verweigert', denied(await ask(world, { type: 'GET_TOTP', id: 2 })));
    ok('2FA-Code eines fremden Eintrags verweigert', (await ask(world, { type: 'TOTP_AFTER_FILL', id: 4, fill: true })).ok === false);
    const shownOnly = await ask(world, { type: 'TOTP_AFTER_FILL', id: 2, fill: false });
    const typed = await ask(world, { type: 'TOTP_AFTER_FILL', id: 2, fill: true });
    ok('2FA-Code des eigenen Eintrags kommt nur in die Seite, wenn er in ein Feld gehört', !!shownOnly && shownOnly.ok === true && !('code' in shownOnly) && !!typed && typed.code === '123456', { shownOnly, typed });
    // Passkeys: nur für die eigene Adresse, und nur Schlüssel dieser Adresse
    const pkBefore = callsTo(/^\/passkeys/);
    ok('Passkeys und Signaturen lassen sich nicht direkt abrufen', denied(await ask(world, { type: 'PASSKEYS_FOR_RP', rpId: 'portal.test' })) && denied(await ask(world, { type: 'PASSKEY_ASSERT', id: 5, rpId: 'portal.test', challenge: 'AQID' })) && denied(await ask(world, { type: 'PASSKEY_CREATE', rpId: 'portal.test', challenge: 'AQID', entryId: 3, userHandle: 'dQ', userName: 'x' })) && callsTo(/^\/passkeys/) === pkBefore);
    const foreignRp = await ask(world, { type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: 'example.org', challenge: 'AQID', allow: [] });
    const suffixRp = await ask(world, { type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: 'test', challenge: 'AQID', allow: [] });
    ok('Passkey-Anfrage für eine fremde Adresse oder eine öffentliche Endung geht an den Browser', foreignRp.fallback === true && suffixRp.fallback === true && callsTo(/^\/passkeys/) === pkBefore, { foreignRp, suffixRp });
    // Wie im Browser: Passkeys nur über https oder auf dem eigenen Rechner
    const plainRp = await ask(world, { type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: 'portal.test', challenge: 'AQID', allow: [] });
    ok('Passkey-Anfrage von einer unverschlüsselten Seite geht an den Browser', !!plainRp && plainRp.fallback === true && callsTo(/^\/passkeys/) === pkBefore, plainRp);

    // Ganzer Weg einer Passkey-Anmeldung: Seite fragt, Dialog erscheint, echter Klick wählt
    const local = `http://127.0.0.1:${port}`;
    const pk = watch(await ctx.newPage());
    await pk.goto(local + '/login');
    await pk.bringToFront();
    const pkWorld = await contentWorld(ctx, pk);
    const ownRp = await ask(pkWorld, { type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: '127.0.0.1', challenge: 'AQID', allow: [] });
    ok('Passkey-Anfrage für die eigene Adresse: nur eine Marke, noch keine Signatur', !!ownRp && typeof ownRp.token === 'string' && Object.keys(ownRp).join() === 'token' && callsTo(/\/assert$/) === 0, ownRp);
    ok('Seite kann den Passkey-Dialog nicht selbst bestätigen', denied(await ask(pkWorld, { type: 'INPAGE_ACT', act: 'pick', id: 7 })) && callsTo(/\/assert$/) === 0);
    await ask(pkWorld, { type: 'INPAGE_CLOSE', token: ownRp.token });
    ok('Seite sieht den Tresor als Passkey-Gerät', await until(() => pk.evaluate(() => window.__onvPasskeyPatched === true && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())));
    await pk.evaluate(() => {
        window.__pk = navigator.credentials.get({ publicKey: { challenge: new Uint8Array([1, 2, 3, 4]), rpId: '127.0.0.1' } }).then(c => ({
            id: c.id, inst: c instanceof PublicKeyCredential, data: new TextDecoder().decode(c.response.clientDataJSON),
            sig: new TextDecoder().decode(c.response.signature), json: c.toJSON().response.clientDataJSON,
        }), e => ({ err: String(e) }));
    });
    const pkFrame = await until(() => vaultFrame(pk, 'passkey-get'));
    ok('Passkey-Dialog zeigt den Passkey der Seite', !!pkFrame && /Lokaler Dienst/.test(await rootText(pkFrame) || '') && await pkFrame.evaluate(() => !!document.querySelector('[role="dialog"][aria-modal="true"]')));
    const pkSeen = await pk.evaluate(`(${SHELLS})()`);
    ok('Seite sieht vom Passkey-Dialog nur die Hülle', pkSeen.length === 1 && pkSeen[0].root === null && pkSeen[0].text === '', pkSeen);
    if (pkFrame) { await sleep(ARM_MS); await calmClick(pkFrame.locator('.it').first()); }
    const got = await pk.evaluate(() => Promise.race([window.__pk, new Promise(r => setTimeout(() => r({ err: 'keine Antwort' }), 5000))]));
    const gotData = got && got.data ? JSON.parse(got.data) : {};
    const signed = calls.find(c => c.p === '/passkeys/7/assert');
    const wantHash = got && got.data ? crypto.createHash('sha256').update(got.data).digest('base64url') : '';
    ok('Passkey-Anmeldung liefert die Signatur an die Seite', !!got && !got.err && got.inst === true && got.id === 'QUJD' && got.sig === 'sig', got);
    ok('Client-Daten nennen Herkunft und Aufgabe der Seite', gotData.type === 'webauthn.get' && gotData.challenge === 'AQIDBA' && gotData.origin === local && gotData.crossOrigin === false, gotData);
    ok('Server signiert genau diese Client-Daten', !!signed && new URLSearchParams(signed.body).get('client_data_hash') === wantHash && wantHash !== '', signed);
    ok('Passkey-Dialog schließt sich', await until(async () => !(await vaultFrame(pk, 'passkey-get'))));
    await pk.close();

    // ── 4c. 2FA-Code für den zweiten Schritt: nur im Tab der Anmeldung ──
    // Im Tab „portal" wurde eben ein Eintrag mit 2FA ausgefüllt.
    const strange = watch(await ctx.newPage());
    await strange.goto(site('fremd.test') + '/otp');
    const sworld = await contentWorld(ctx, strange);
    await strange.bringToFront();
    await strange.click('#code');
    await sleep(900);
    ok('Anderer Tab: kein 2FA-Hinweis', (await vaultFrame(strange, 'toast')) === null);
    ok('Anderer Tab: kein vorgemerkter Code', (await ask(sworld, { type: 'TOTP_FOR_FIELD' })).ok === false && (await ask(sworld, { type: 'TOTP_AFTER_FILL', id: 2, fill: true })).ok === false);
    const step = watch(await ctx.newPage());
    await step.goto(site('portal.test') + '/login');
    await step.bringToFront();
    await step.click('#user');
    await until(async () => /Testportal Benutzer/.test(await listText(step) || ''));
    await clickItem(step, 1);
    ok('Klick auf einen Vorschlag füllt aus', await filled(step, 'max@firma.de', 'pw-2'));
    await clipSet('vorher');
    ok('Die Zwischenablage lässt sich im Test auslesen', (await clipGet()) === 'vorher');
    await step.bringToFront();
    await step.goto(site('sso.test') + '/otp');
    ok('Folgeseite im selben Tab: 2FA-Code liegt bereit, auch auf anderem Host', await until(async () => /123 456/.test(await toastText(step) || '')));
    ok('Der Hinweis nennt den Code als kopiert', /kopiert/.test(await toastText(step) || ''), await toastText(step));
    // Der Code liegt wirklich in der Zwischenablage – nicht nur im Hinweis.
    ok('2FA-Code liegt in der Zwischenablage', await until(async () => (await clipGet()) === '123456', 3000, 300), await clipGet());
    // Das vorgemerkte Leeren entfernt ihn wieder (im Test sofort statt nach 30 Sekunden).
    ok('Das Leeren ist vorgemerkt', await ext.evaluate(() => chrome.alarms.get('clipClear').then(a => !!a)));
    await ext.evaluate(() => chrome.alarms.create('clipClear', { when: Date.now() + 100 }));
    ok('Nach dem Leeren ist der Code aus der Zwischenablage verschwunden', await until(async () => (await clipGet()).trim() === '', 5000, 400), await clipGet());
    await step.close();

    // ── 4d. „Passwort speichern?" ──
    await strange.goto(site('fremd.test') + '/login');
    // Eine Seite kann weder den Host fälschen noch das Angebot auf einen anderen Eintrag lenken
    await ask(sworld, { type: 'SET_PENDING_CAPTURE', data: { host: 'bank.de', origin: 'https://bank.de', url: 'https://bank.de/', user: 'x', pw: 'y' } });
    const forged = await ask(sworld, { type: 'TAKE_PENDING_CAPTURE' });
    ok('Seite erfährt vom Speichern-Angebot nur eine Marke', !!forged && typeof forged.token === 'string' && Object.keys(forged).join() === 'token', forged);
    ok('Seite kann nicht über das Angebot entscheiden', denied(await ask(sworld, { type: 'CAPTURE_DECISION', decision: { action: 'update', entryId: 1 } })) && denied(await ask(sworld, { type: 'INPAGE_ACT', act: 'decide', decision: { action: 'save' } })) && !calls.some(c => c.m === 'POST' && (c.p === '/entries/1' || c.p === '/entries')));
    // Echte Anmeldung: Hinweis erscheint, und Speichern klappt auch, wenn der Browser
    // den Hintergrunddienst inzwischen beendet hat.
    await strange.fill('#user', 'neu@firma.de');
    await strange.fill('#pw', 'geheim-123');
    await strange.press('#pw', 'Enter');
    const banner = await until(() => vaultFrame(strange, 'save'), 8000, 300);
    ok('Speichern-Hinweis erscheint nach dem Anmelden', !!banner && /Passwort speichern\?/.test(await rootText(banner) || ''));
    ok('Speichern-Hinweis nennt den echten Host', !!banner && /fremd\.test/.test(await rootText(banner) || '') && !/bank\.de/.test(await rootText(banner) || '') && (await banner.inputValue('#sv-title')) === 'fremd.test' && (await banner.inputValue('#sv-user')) === 'neu@firma.de');
    ok('Hintergrunddienst wird beendet', await stopWorker(b, ext));
    // Titel und Benutzername lassen sich vor dem Speichern anpassen
    await banner.fill('#sv-title', 'Fremdportal');
    await banner.fill('#sv-user', 'neu2@firma.de');
    await sleep(ARM_MS);   // auch der Hinweis nimmt Klicks erst kurz nach dem Erscheinen an
    await calmClick(banner.locator('.ok'));
    const saved = await until(() => calls.find(c => c.m === 'POST' && c.p === '/entries'));
    const savedForm = saved ? new URLSearchParams(saved.body) : null;
    ok('Speichern nach beendetem Hintergrunddienst legt den Eintrag mit den angepassten Angaben an', !!savedForm && savedForm.get('title') === 'Fremdportal' && savedForm.get('username') === 'neu2@firma.de' && savedForm.get('password') === 'geheim-123' && savedForm.get('url') === site('fremd.test'), saved);
    ok('Hinweis verschwindet nach dem Speichern', await until(async () => !(await vaultFrame(strange, 'save'))));
    ok('Meldung „Eintrag gespeichert"', await until(async () => /Eintrag gespeichert/.test(await toastText(strange) || '')));
    await strange.close();

    // ── 4e. https-Eintrag auf einer unverschlüsselten Seite ──
    const plain = watch(await ctx.newPage());
    await plain.goto(site('sicher.test') + '/login');
    await plain.bringToFront();
    await plain.click('#user');
    ok('Unverschlüsselt: Vorschlag trägt eine Warnung', await until(async () => { const s = await listText(plain) || ''; return /Sicheres Portal/.test(s) && /nicht verschlüsselt/.test(s); }));
    lf = await clickItem(plain, 0);
    await sleep(450);
    ok('Unverschlüsselt: ein Klick füllt nichts aus', (await fields(plain)).pw === '' && /erneut klicken/i.test(await rootText(lf) || ''), await rootText(lf));
    ok('Unverschlüsselt: Popup und Tastenkürzel füllen nicht ohne Bestätigung', (await send({ type: 'FILL_TAB', id: '5' })).result === 'insecure' && (await fields(plain)).pw === '');
    await lf.locator('.vi').first().click();
    ok('Unverschlüsselt: der zweite Klick füllt aus', await filled(plain, 'sicher@firma.de', 'pw-5'));
    await plain.close();

    // ── 4f. Abgleich je Eintrag ──
    await portal.bringToFront();
    ok('Abgleich „nie": Einstellung gespeichert', (await send({ type: 'SET_MATCH_MODE', id: 1, mode: 'never' })).ok === true && (await send({ type: 'GET_MATCH_MODE', id: 1 })).mode === 'never');
    ok('Abgleich „nie": Zähler sinkt', await badgeIs('1'));
    await clearFields(portal);
    await portal.evaluate(() => document.getElementById('pw').focus());
    await portal.focus('#user');
    ok('Abgleich „nie": Eintrag wird nicht mehr vorgeschlagen', await until(async () => { const s = await listText(portal) || ''; return /Testportal Benutzer/.test(s) && !/Testportal Admin/.test(s); }));
    ok('Abgleich „nie": im Popup bleibt das Ausfüllen möglich', (await send({ type: 'FILL_TAB', id: '1' })).result === 'ok' && await filled(portal, 'admin@firma.de', 'pw-1'));
    ok('Unbekannter Abgleich wird abgelehnt', (await send({ type: 'SET_MATCH_MODE', id: 1, mode: 'alles' })).ok === false);
    await send({ type: 'SET_MATCH_MODE', id: 1, mode: 'sub' });
    ok('Abgleich zurückgesetzt: Zähler wieder zwei', await badgeIs('2'));
    ok('Vorgabe wird nicht gespeichert', await ext.evaluate(async () => { const c = await chrome.storage.local.get(['matchModes']); return Object.values(c.matchModes || {}).every(m => Object.keys(m).length === 0); }));

    // ── 5. Eingebetteter Rahmen eines anderen Hosts ──
    const beforeFrames = statusCalls();
    const host = watch(await ctx.newPage());
    await host.goto(site('portal.test') + '/rahmen');
    await host.bringToFront();
    const frame = await until(() => host.frames().find(f => f.url().includes('sso.test')));
    ok('Rahmen geladen', !!frame);
    const fworld = await contentWorld(ctx, frame);
    const hworld = await contentWorld(ctx, host);
    await frame.click('#user');
    ok('Rahmen: nur Einträge seiner eigenen Adresse', await until(async () => { const s = await listText(host, frame) || ''; return /Anmeldedienst/.test(s) && !/Testportal/.test(s); }));
    await clickItem(host, 0, frame);
    ok('Rahmen: Klick füllt aus', await filled(frame, 'sso@firma.de', 'pw-4'));
    ok('Rahmen: 2FA-Hinweis erscheint in der Hauptseite', await until(async () => /123 456/.test(await toastText(host) || '')));
    ok('Rahmen: kein Passwort auf Anfrage', denied(await ask(fworld, { type: 'GET_PASSWORD', id: 4 })));
    ok('Rahmen: fremder 2FA-Code verweigert', (await ask(fworld, { type: 'TOTP_AFTER_FILL', id: 2, fill: true })).ok === false);
    // Wurde im Rahmen ausgefüllt, bekommt die umgebende Seite den Code für den zweiten Schritt nicht
    const outer = [await ask(hworld, { type: 'TOTP_FOR_FIELD' }), await ask(hworld, { type: 'TOTP_AFTER_FILL', id: 4, fill: true })];
    const inner = await ask(fworld, { type: 'TOTP_AFTER_FILL', id: 4, fill: true });
    ok('Rahmen: sein 2FA-Code geht nicht an die umgebende Seite', outer[0].ok === false && outer[1].ok === false && !!inner && inner.code === '123456', { outer, inner });
    const framePk = await ask(fworld, { type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: 'sso.test', challenge: 'AQID', allow: [] });
    await ask(fworld, { type: 'SET_PENDING_CAPTURE', data: { user: 'x', pw: 'y' } });
    const frameCap = await ask(fworld, { type: 'TAKE_PENDING_CAPTURE' });
    ok('Rahmen: keine Passkeys, kein Speichern-Hinweis', framePk.fallback === true && frameCap.none === true, { framePk, frameCap });
    // Ausfüllen aus dem Popup für einen Eintrag der Hauptseite: Der Rahmen bleibt leer
    await clearFields(frame);
    const mainFill = await send({ type: 'FILL_TAB', id: '1' });
    await sleep(500);
    const afterForeign = await fields(frame);
    ok('Rahmen erhält kein Passwort der Hauptseite', mainFill.result === 'nofield' && afterForeign.user === '' && afterForeign.pw === '', { mainFill, afterForeign });
    ok('Rahmen kann den Auftrag der Hauptseite nicht abholen', (await fworld.eval(`chrome.runtime.sendMessage({ type: 'TAKE_PENDING_FILL' }).then(r => r.fill)`)) === null);
    ok('Eintrag des Rahmens: ohne Bestätigung nicht auf der fremden Hauptseite', (await send({ type: 'FILL_TAB', id: '4' })).result === 'mismatch' && (await fields(frame)).pw === '');
    ok('Eintrag des Rahmens: mit Bestätigung füllt der Rahmen', (await send({ type: 'FILL_TAB', id: '4', force: true })).result === 'ok' && await filled(frame, 'sso@firma.de', 'pw-4'));
    ok('Rahmen lösen keine Statusabfrage am Server aus', statusCalls() === beforeFrames, { beforeFrames, after: statusCalls() });
    await host.close();

    // ── 6. Popup als Seite: Ablaufdatum, Zusatzfelder, Löschen mit Rückgängig ──
    const pop = watch(await ctx.newPage());
    await pop.goto(EXT + 'popup.html');
    await pop.waitForSelector('#eList .entry', { timeout: 8000 });
    // In den ersten Augenblicken nach dem Öffnen nimmt das Popup keinen Mausklick auf einen Eintrag an.
    await pop.waitForFunction(() => performance.now() >= 620);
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
    // Abgleich im Eintrag: Auswahl wirkt sofort und nur in diesem Browser
    await pop.selectOption('#detailMatch', 'host');
    ok('Popup: Abgleich wird gespeichert', await until(async () => (await send({ type: 'GET_MATCH_MODE', id: 2 })).mode === 'host'));
    await pop.selectOption('#detailMatch', 'sub');
    await until(async () => (await send({ type: 'GET_MATCH_MODE', id: 2 })).mode === 'sub');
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
    ok('Serverstand wird gemeldet', await until(async () => /Stand 5 – alle Funktionen/.test(await ext.textContent('#serverCompat'))));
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
    await other.bringToFront();
    await other.click('#user');
    await sleep(900);
    await other.click('#pw');
    await sleep(900);
    ok('Gesperrt: kein Hinweis auf Seiten ohne Eintrag', (await listShown(other)) === false);
    await other.close();
    await portal.bringToFront();
    await portal.evaluate(() => { document.getElementById('user').value = ''; document.getElementById('pw').value = ''; document.getElementById('pw').focus(); });
    await portal.focus('#user');
    ok('Gesperrt: Hinweis auf Seiten mit Eintrag', await until(async () => /Tresor gesperrt/.test(await listText(portal) || '')));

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
    // (der Hintergrunddienst darf den Schlüssel inzwischen erneuert haben)
    const kept = await stored();
    ok('Gleiche Adresse: Anmeldung bleibt', !!kept.apiRefreshToken && kept.serverUrl === api, kept);
    await set.fill('#serverUrl', 'https://anderer-server.test');
    await set.click('#btnSave');
    ok('Andere Adresse: Anmeldung verworfen', await until(async () => { const c = await stored(); return c.serverUrl === 'https://anderer-server.test' && !c.apiRefreshToken; }), await stored());
    ok('Andere Adresse: Hinweis auf neue Anmeldung', /neu anmelden/.test(await set.textContent('#savedMsg')));
    await set.close();

    // ── 11. Mehrere Instanzen ──
    // Derselbe Testserver unter zwei Adressen steht für zwei OpenNIT-Installationen.
    const apiB = `http://localhost:${port}`;
    const tokens = n => ({ access_token: 'acc' + n, refresh_token: 'ref' + n, expires_in: 600, refresh_expires_in: 86400 });
    await ext.bringToFront();
    for (const i of (await send({ type: 'INSTANCES' })).list) await send({ type: 'INSTANCE_REMOVE', id: i.id });
    ok('Alle Instanzen entfernt: keine Verbindung mehr', (await send({ type: 'INSTANCES' })).list.length === 0 && !(await ext.evaluate(() => chrome.storage.local.get(['serverUrl', 'apiRefreshToken']))).serverUrl);
    const a = await send({ type: 'INSTANCE_LOGIN', serverUrl: api, tokens: tokens('A') });
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    ok('Instanz A: angemeldet und entsperrt', a.ok === true && (await send({ type: 'GET_LOCK' })).unlocked === true && (await send({ type: 'GET_ENTRIES' })).entries.length === 5);
    await send({ type: 'SET_MATCH_MODE', id: 1, mode: 'host' });
    const locksBefore = calls.filter(c => c.p === '/lock').length;
    const bInst = await send({ type: 'INSTANCE_LOGIN', serverUrl: apiB + '/', tokens: tokens('B') });
    const inst = await send({ type: 'INSTANCES' });
    ok('Instanz B kommt dazu und ist aktiv', bInst.ok === true && inst.list.length === 2 && inst.active === bInst.id && inst.list.every(i => i.loggedIn) && inst.list.find(i => i.id === bInst.id).serverUrl === apiB, inst);
    ok('Liste der Instanzen enthält keine Zugangsschlüssel', inst.list.every(i => !('refreshToken' in i) && Object.keys(i).sort().join() === 'id,loggedIn,name,serverUrl'));
    ok('Abgleich je Eintrag gilt je Instanz', (await send({ type: 'GET_MATCH_MODE', id: 1 })).mode === 'sub');
    const sw = await send({ type: 'INSTANCE_SWITCH', id: a.id });
    const afterSwitch = await ext.evaluate(() => Promise.all([chrome.storage.local.get(['serverUrl', 'apiRefreshToken']), chrome.storage.session.get(['accessToken', 'unlock'])]));
    ok('Wechsel zurück zu A: Adresse und Anmeldung von A, Sitzung verworfen', sw.ok === true && afterSwitch[0].serverUrl === api && afterSwitch[0].apiRefreshToken === 'refA' && !afterSwitch[1].unlock, afterSwitch);
    ok('Wechsel sperrt die verlassene Instanz', calls.filter(c => c.p === '/lock').length > locksBefore);
    ok('Nach dem Wechsel gilt wieder der Abgleich von A', (await send({ type: 'GET_MATCH_MODE', id: 1 })).mode === 'host');
    ok('Unbekannte Instanz: Wechsel abgelehnt', (await send({ type: 'INSTANCE_SWITCH', id: 'gibt-es-nicht' })).ok === false);
    // Einstellungen zeigen beide, Wechsel und Entfernen per Knopf
    await ext.reload();
    await ext.waitForSelector('#instanceList .device-row');
    ok('Einstellungen listen beide Instanzen', await until(async () => (await ext.locator('#instanceList .device-row').count()) === 2 && /Aktiv/.test(await ext.textContent(`#instanceList .device-row[data-id="${a.id}"]`))));
    await ext.click(`#instanceList .device-row[data-id="${bInst.id}"] [data-act="switch"]`);
    ok('Einstellungen: Wechseln macht B aktiv', await until(async () => (await send({ type: 'INSTANCES' })).active === bInst.id && (await ext.inputValue('#serverUrl')) === apiB));
    ext.once('dialog', d => d.accept());
    const revBefore = calls.filter(c => c.p === '/oauth/revoke').length;
    // Nach dem Wechsel erneuert der Hintergrunddienst den Schlüssel von B. Erst wenn das
    // erledigt ist, steht fest, welcher Schlüssel widerrufen werden muss.
    await until(async () => (await ext.evaluate(() => chrome.storage.session.get(['accessFor']))).accessFor === apiB);
    const tokenB = (await ext.evaluate(() => chrome.storage.local.get(['apiRefreshToken']))).apiRefreshToken;
    await ext.click(`#instanceList .device-row[data-id="${bInst.id}"] [data-act="remove"]`);
    ok('Einstellungen: Entfernen widerruft die Anmeldung und macht A aktiv', await until(async () => { const s = await send({ type: 'INSTANCES' }); return s.list.length === 1 && s.active === a.id && calls.filter(c => c.p === '/oauth/revoke').length === revBefore + 1 && new URLSearchParams(calls.filter(c => c.p === '/oauth/revoke').pop().body).get('token') === tokenB; }), await send({ type: 'INSTANCES' }));
    ok('Instanz hinzufügen: Feld wird frei, Abbrechen stellt die Adresse wieder her', await (async () => { await ext.click('#btnAddInstance'); const empty = (await ext.inputValue('#serverUrl')) === '' && await ext.isVisible('#btnCancelAdd'); await ext.click('#btnCancelAdd'); return empty && await until(async () => (await ext.inputValue('#serverUrl')) === api); })());

    // Wechseln und Entfernen, während andere Stellen die Liste lesen: Die Adresse oben und die
    // aktive Instanz ändern sich in einem Schritt. Sonst hielte ein Leser dazwischen die alte
    // Adresse für eine neue Instanz und legte sie wieder an.
    const race = await ext.evaluate(async ([urlA, urlB, idA]) => {
        const send = m => new Promise(r => chrome.runtime.sendMessage(m, r));
        const bad = [];
        for (let i = 0; i < 24; i++) {
            const b = await send({ type: 'INSTANCE_LOGIN', serverUrl: urlB, tokens: { access_token: 'accR' + i, refresh_token: 'refR' + i, expires_in: 600, refresh_expires_in: 86400 } });
            let stop = false;
            const readers = [0, 1, 2, 3].map(async () => { while (!stop) await send({ type: 'INSTANCES' }); });
            await new Promise(r => setTimeout(r, 4 + (i % 7)));
            if (i % 2) await send({ type: 'INSTANCE_REMOVE', id: b.id });
            else { await send({ type: 'INSTANCE_SWITCH', id: idA }); await send({ type: 'INSTANCE_REMOVE', id: b.id }); }
            stop = true; await Promise.all(readers);
            const st = await send({ type: 'INSTANCES' });
            const top = await chrome.storage.local.get(['serverUrl']);
            if (st.list.length !== 1 || st.active !== idA || top.serverUrl !== urlA) bad.push({ i, list: st.list.map(x => x.serverUrl), active: st.active, top: top.serverUrl });
            for (const x of st.list) if (x.id !== idA) await send({ type: 'INSTANCE_REMOVE', id: x.id });
            if (st.active !== idA) await send({ type: 'INSTANCE_SWITCH', id: idA });
        }
        return bad;
    }, [api, apiB, a.id]);
    ok('Wechseln und Entfernen unter gleichzeitigem Lesen: keine Instanz taucht wieder auf', race.length === 0, race);
    // Nach den Wechseln ist die Sitzung leer; der nächste Aufruf holt einen neuen Zugangstoken.
    const st11 = await send({ type: 'CHECK_STATUS' });
    const pair = await ext.evaluate(() => chrome.storage.session.get(['accessToken', 'accessFor']));
    ok('Zugangstoken ist an die Adresse gebunden, für die er gilt', st11.ok === true && !!pair.accessToken && pair.accessFor === api, { st11, pair: { has: !!pair.accessToken, accessFor: pair.accessFor } });
    await ext.reload();
    await ext.waitForSelector('#instanceList .device-row');

    // ── 11b. Aus der Sicherheitsprüfung ──
    await ext.bringToFront();
    for (const i of (await send({ type: 'INSTANCES' })).list) await send({ type: 'INSTANCE_REMOVE', id: i.id });
    const sa = await send({ type: 'INSTANCE_LOGIN', serverUrl: api, tokens: tokens('S1') });
    await send({ type: 'CHECK_STATUS' });
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    const localGet = keys => ext.evaluate(k => chrome.storage.local.get(k), keys);
    const lockCalls = () => calls.filter(c => c.p === '/lock').length;
    const revoked = () => calls.filter(c => c.p === '/oauth/revoke').map(c => new URLSearchParams(c.body).get('token'));
    // Adressen, an die keine Anmeldung gehen darf
    const badUrls = [];
    for (const u of ['https://nutzer:pw@server.test', 'http://boese.test', 'https://server.test/?x=1', 'javascript:alert(1)']) {
        badUrls.push((await send({ type: 'INSTANCE_SET_URL', serverUrl: u })).ok, (await send({ type: 'INSTANCE_LOGIN', serverUrl: u, tokens: tokens('X') })).ok);
    }
    ok('Hintergrunddienst lehnt unzulässige Serveradressen ab', badUrls.every(x => x === false) && (await send({ type: 'INSTANCES' })).list.length === 1, badUrls);
    // Erneute Anmeldung bei derselben Adresse widerruft die alte
    await send({ type: 'INSTANCE_LOGIN', serverUrl: api, tokens: tokens('S2') });
    ok('Neue Anmeldung bei derselben Adresse widerruft die alte', await until(() => revoked().includes('refS1')), revoked());
    // Ein Serverfehler beim Erneuern meldet nicht ab
    await ext.evaluate(() => chrome.storage.session.remove(['accessToken', 'accessExpiresAt', 'accessFor']));
    fail.token = true;
    const stFail = await send({ type: 'CHECK_STATUS' });
    const keptTok = await localGet(['apiRefreshToken']);
    fail.token = false;
    ok('Serverfehler beim Erneuern lässt die Anmeldung stehen', keptTok.apiRefreshToken === 'refS2' && stFail.ok !== true, { stFail, keptTok });
    ok('Danach klappt das Erneuern wieder', (await send({ type: 'CHECK_STATUS' })).ok === true && (await localGet(['apiRefreshToken'])).apiRefreshToken === 'ref2');
    // Sperren, wenn der Server nicht erreichbar ist: Vermerk bleibt, die Sperre wird nachgeholt
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    fail.lock = true;
    const lockTry = await send({ type: 'LOCK_NOW' });
    const pendMark = await localGet(['lockPending']);
    ok('Sperren ohne erreichbaren Server: hier gesperrt, Vermerk für später', lockTry.server === false && typeof (pendMark.lockPending || {})[api] === 'number' && (await send({ type: 'GET_LOCK' })).unlocked === false, { lockTry, pendMark });
    fail.lock = false;
    const locks1 = lockCalls();
    await send({ type: 'CHECK_STATUS' });
    ok('Die Sperre wird nachgeholt', await until(async () => lockCalls() > locks1 && !(await localGet(['lockPending'])).lockPending));
    // Neustart des Browsers: Die Erweiterung weiß nichts mehr von der Entsperrung, der Server schon
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    await ext.evaluate(() => chrome.storage.session.remove(['unlock', 'lockSynced']));
    const locks2 = lockCalls();
    await stopWorker(b, ext);
    await send({ type: 'GET_LOCK' });
    ok('Nach einem Neustart wird beim Server gesperrt', await until(() => lockCalls() > locks2));
    // Adresse der aktiven Instanz ersetzen: alte Anmeldung widerrufen, Einstellungen je Eintrag verworfen
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    await send({ type: 'SET_MATCH_MODE', id: 1, mode: 'host' });
    const tokNow = (await localGet(['apiRefreshToken'])).apiRefreshToken;
    const locks3 = lockCalls();
    const repl = await send({ type: 'INSTANCE_SET_URL', serverUrl: apiB, replace: true });
    const afterRep = await localGet(['matchModes', 'serverUrl', 'apiRefreshToken']);
    ok('Adresse ersetzt: alte Instanz gesperrt, Anmeldung widerrufen, Abgleich je Eintrag verworfen', repl.ok === true && afterRep.serverUrl === apiB && !afterRep.apiRefreshToken && !(afterRep.matchModes || {})[sa.id]
        && lockCalls() > locks3 && await until(() => revoked().includes(tokNow)), { repl, afterRep, tokNow, rev: revoked() });
    await send({ type: 'INSTANCE_SET_URL', serverUrl: api, replace: true });
    await send({ type: 'INSTANCE_LOGIN', serverUrl: api, tokens: tokens('S3') });
    await send({ type: 'CHECK_STATUS' });
    await send({ type: 'DO_UNLOCK', pin: '1234' });

    // 2FA-Code nur nach einem Ausfüllen, das der Nutzer in diesem Tab gewählt hat
    const p2 = watch(await ctx.newPage());
    await p2.goto(site('portal.test') + '/login');
    await p2.bringToFront();
    const w2 = await contentWorld(ctx, p2);
    ok('2FA-Code ohne vorheriges Ausfüllen in diesem Tab: verweigert', (await ask(w2, { type: 'TOTP_AFTER_FILL', id: 2, fill: true })).ok === false && (await ask(w2, { type: 'TOTP_AFTER_FILL', id: 2, fill: false })).ok === false);
    // Die Seite erreicht den Rahmen nicht: Er steht in keiner ihrer Fensterlisten, sie kann
    // ihm also weder den Fokus geben noch Nachrichten schicken.
    await p2.click('#user');
    const sf = await until(() => vaultFrame(p2, 'list'));
    await sleep(ARM_MS);
    const reach = await p2.evaluate(() => { for (let i = 0; i < window.length; i++) window[i].focus(); return window.length; });
    await p2.keyboard.down('Enter'); await sleep(70); await p2.keyboard.up('Enter');
    await sleep(400);
    ok('Seite erreicht den Rahmen der Liste nicht und kann ihm den Fokus nicht geben', !!sf && reach === 0 && !(await sf.evaluate(() => document.hasFocus()).catch(() => false)), { reach });
    await p2.close();

    // Mehrstufige Anmeldung: Das vorgemerkte Passwort folgt nicht auf eine fremde Adresse
    const ms = watch(await ctx.newPage());
    await ms.goto(site('portal.test') + '/nurname');
    await ms.bringToFront();
    await sleep(400);
    // Erster Schritt: nur der Benutzername; das Passwort wird für den zweiten vorgemerkt.
    const firstStep = async () => {
        await ms.click('#user');
        const f = await until(() => vaultFrame(ms, 'list'));
        await sleep(ARM_MS);
        await calmClick(f.locator('.vi', { hasText: 'Testportal Benutzer' }).first());
        return until(async () => (await ms.inputValue('#user')) === 'max@firma.de');
    };
    const stepOne = await firstStep();
    await ms.goto(site('fremd.test') + '/login');
    await sleep(1200);
    ok('Vorgemerktes Passwort geht nicht an eine fremde Adresse', !!stepOne && (await ms.inputValue('#pw')) === '', { stepOne });
    await ms.goto(site('portal.test') + '/nurname');
    await sleep(400);
    await firstStep();
    await ms.goto(site('portal.test') + '/login');
    ok('Vorgemerktes Passwort folgt auf der eigenen Adresse', await until(async () => (await ms.inputValue('#pw')) === 'pw-2'));
    await ms.close();

    // Speichern-Angebot: nur nach echtem Absenden, und nur wenn der Hinweis sicher zu sehen ist
    const cap = watch(await ctx.newPage());
    await cap.goto(site('neu.test') + '/login');
    await cap.bringToFront();
    await cap.fill('#user', 'kunde@firma.de');
    await cap.fill('#pw', 'geheim-9');
    await cap.evaluate(() => { const pw = document.getElementById('pw'); pw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); pw.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await sleep(1800);
    ok('Nachgemachtes Absenden löst kein Speichern-Angebot aus', !(await vaultFrame(cap, 'save')));
    await cap.press('#pw', 'Enter');
    const bn = await until(() => vaultFrame(cap, 'save'), 8000, 300);
    await cap.evaluate(COVER);
    await sleep(ARM_MS);
    const entryPosts = () => calls.filter(c => c.m === 'POST' && c.p === '/entries').length;
    const postsBefore = entryPosts();
    if (bn) await calmClick(bn.locator('.ok'));
    await sleep(500);
    ok('Überdeckter Speichern-Hinweis speichert nichts', !!bn && entryPosts() === postsBefore && /Nicht sicher sichtbar/.test(await rootText(bn) || ''), bn ? await rootText(bn) : null);
    await cap.evaluate(() => document.getElementById('falle').remove());
    await sleep(ARM_MS);
    if (bn) await calmClick(bn.locator('.ok'));
    ok('Unverdeckt speichert ein Klick', await until(() => entryPosts() > postsBefore));
    await cap.close();

    // Das getippte Passwort geht nur für Einträge an den Server, die hier schon benutzt wurden
    const updS = watch(await ctx.newPage());
    await updS.goto(site('portal.test') + '/login');
    await updS.bringToFront();
    const wasCompared = id => calls.some(c => c.p === `/entries/${id}/password/check`);
    await updS.fill('#user', 'admin@firma.de');
    await updS.fill('#pw', 'ganz-neu-1');
    await updS.press('#pw', 'Enter');
    await sleep(2500);
    ok('Getipptes Passwort geht für einen nie benutzten Eintrag nicht an den Server', !wasCompared(1) && !(await vaultFrame(updS, 'save')));
    await updS.fill('#user', 'max@firma.de');
    await updS.fill('#pw', 'ganz-neu-2');
    await updS.press('#pw', 'Enter');
    const ub = await until(() => vaultFrame(updS, 'save'), 8000, 300);
    ok('Für einen hier benutzten Eintrag wird verglichen und das Aktualisieren angeboten', wasCompared(2) && !!ub && /aktualisieren/i.test(await rootText(ub) || ''), ub ? await rootText(ub) : null);
    await updS.close();

    // Der Vermerk „hier benutzt" gilt für die Domain, die der Eintrag beim Benutzen nannte
    const usedNow = await localGet(['usedEntries', 'activeInstance']);
    const usedMine = (usedNow.usedEntries || {})[usedNow.activeInstance] || {};
    ok('Der Benutzt-Vermerk nennt die Domain des Eintrags', Array.isArray(usedMine['2']) && usedMine['2'].includes('portal.test'), usedMine);
    // Hängt später jemand eine andere Adresse an den Eintrag, zählt er dort nicht als benutzt
    await ext.evaluate(inst => chrome.storage.local.get(['usedEntries']).then(c => { c.usedEntries[inst]['2'] = ['woanders.test']; return chrome.storage.local.set({ usedEntries: c.usedEntries }); }), usedNow.activeInstance);
    await ext.evaluate(() => chrome.storage.session.remove(['captureTimes']));
    const checks2 = () => calls.filter(c => c.p === '/entries/2/password/check').length;
    const checksBefore = checks2();
    const updT = watch(await ctx.newPage());
    await updT.goto(site('portal.test') + '/login');
    await updT.bringToFront();
    await updT.fill('#user', 'max@firma.de');
    await updT.fill('#pw', 'ganz-neu-3');
    await updT.press('#pw', 'Enter');
    await sleep(2500);
    ok('Für eine andere Domain als beim Benutzen wird nicht verglichen', checks2() === checksBefore && !(await vaultFrame(updT, 'save')));
    await updT.close();

    // Kontextmenü: Eingefügt wird nur, wo der Eintrag zur Adresse des Rahmens passt – auch
    // wenn das Menü noch von der Seite davor stammt.
    const workerOfExt = async () => { await send({ type: 'GET_LOCK' }); return until(() => ctx.serviceWorkers().find(w => w.url() === EXT + 'background.js')); };
    const tabIdOf = async page => (await workerOfExt()).evaluate(url => chrome.tabs.query({}).then(ts => (ts.find(x => x.url === url && x.active) || {}).id), page.url());
    const menuClick = async (page, itemId, extra) => (await workerOfExt()).evaluate(async a => {
        const tab = (await chrome.tabs.query({})).find(x => x.url === a.url && x.active);
        /** @type {any} */ (chrome.contextMenus.onClicked).dispatch(Object.assign({ menuItemId: a.itemId, frameId: 0, pageUrl: a.url, editable: true }, a.extra || {}), tab);
        return !!tab;
    }, { url: page.url(), itemId, extra });
    const pwCalls = id => calls.filter(c => c.p === `/entries/${id}/password`).length;
    const cm = watch(await ctx.newPage());
    await cm.goto(site('portal.test') + '/login');
    await cm.bringToFront();
    await cm.focus('#pw');
    const mc1 = await menuClick(cm, 'onv-e-1-pass');
    ok('Kontextmenü fügt auf der passenden Seite ein', mc1 && await until(async () => (await cm.inputValue('#pw')) === 'pw-1'), await cm.inputValue('#pw'));
    await cm.goto(site('fremd.test') + '/login');
    await cm.focus('#pw');
    const pwBefore1 = pwCalls(1);
    await menuClick(cm, 'onv-e-1-pass');
    await sleep(800);
    ok('Kontextmenü fügt auf einer fremden Seite nichts ein', (await cm.inputValue('#pw')) === '' && pwCalls(1) === pwBefore1);
    await cm.goto(site('portal.test') + '/rahmen');
    await menuClick(cm, 'onv-e-1-pass', { frameId: 7, frameUrl: site('sso.test') + '/login' });
    await sleep(800);
    ok('Kontextmenü fügt in einen fremden Rahmen nichts ein', pwCalls(1) === pwBefore1);
    await cm.goto(site('sicher.test') + '/login');
    await cm.focus('#pw');
    const pwBefore5 = pwCalls(5);
    await menuClick(cm, 'onv-e-5-pass');
    await sleep(800);
    ok('Kontextmenü fügt auf einer unverschlüsselten Seite zu einem https-Eintrag nichts ein', (await cm.inputValue('#pw')) === '' && pwCalls(5) === pwBefore5);
    for (const pg of ctx.pages()) { if (pg.url().startsWith(EXT + 'popup.html')) await pg.close().catch(() => {}); }

    // Ausfüllen aus dem Popup: nur in den Tab, den das Popup nennt, und nur solange er vorn ist
    await cm.goto(site('portal.test') + '/login');
    await cm.bringToFront();
    const cmId = await tabIdOf(cm);
    const fillA = await send({ type: 'FILL_TAB', id: 1, tabId: cmId });
    ok('Popup füllt in den Tab, den es nennt', fillA.result === 'ok' && (await cm.inputValue('#pw')) === 'pw-1', fillA);
    const fillB = await send({ type: 'FILL_TAB', id: 3, tabId: cmId, force: true, url: 'https://example.org/' });
    ok('Eine bestätigte Warnung gilt nicht für eine andere Seite', fillB.result === 'mismatch', fillB);
    await ext.bringToFront();
    const fillC = await send({ type: 'FILL_TAB', id: 1, tabId: cmId });
    ok('In einen Tab im Hintergrund wird nicht ausgefüllt', fillC.result === 'unavailable', fillC);
    await cm.close();

    // Geht die Antwort beim Entsperren verloren, ist der Server offen und hier steht „gesperrt":
    // Es wird beim Server nachgesperrt.
    await send({ type: 'LOCK_NOW' });
    fail.unlockDrop = true;
    const lost = await send({ type: 'DO_UNLOCK', pin: '1234' });
    fail.unlockDrop = false;
    const lostMark = (await localGet(['lockPending'])).lockPending || {};
    const locks5 = lockCalls();
    await send({ type: 'CHECK_STATUS' });
    ok('Verlorene Antwort beim Entsperren: beim Server wird nachgesperrt', lost.ok === false && typeof lostMark[api] === 'number'
        && await until(async () => lockCalls() > locks5 && !(await localGet(['lockPending'])).lockPending), { lost, lostMark });

    // Scheitert die Sperre beim Verlassen einer Instanz, wird sie nachgeholt, auch während eine
    // andere aktiv ist – mit dem Schlüssel der verlassenen Instanz und nur bei ihrer Adresse.
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    const hostA = new URL(api).host;
    fail.lock = true;
    const addB = await send({ type: 'INSTANCE_SET_URL', serverUrl: apiB });
    fail.lock = false;
    const pendA = (await localGet(['lockPending'])).lockPending || {};
    const keyA = (((await localGet(['instances'])).instances || []).find(i => i.serverUrl === api) || {}).refreshToken;
    const mark5 = calls.length;
    await send({ type: 'CHECK_STATUS' });
    const lockedA = await until(async () => calls.slice(mark5).some(c => c.p === '/lock' && c.h === hostA) && !(await localGet(['lockPending'])).lockPending);
    const since5 = calls.slice(mark5);
    ok('Sperre einer verlassenen Instanz wird nachgeholt, während eine andere aktiv ist', addB.ok === true && typeof pendA[api] === 'number' && !!lockedA
        && since5.some(c => c.p === '/oauth/token' && c.h === hostA && !!keyA && new URLSearchParams(c.body).get('refresh_token') === keyA)
        && !since5.some(c => c.h !== hostA && (c.p === '/lock' || c.p === '/oauth/token')), { addB, pendA, keyA, since5 });
    await send({ type: 'INSTANCE_REMOVE', id: addB.id });
    await send({ type: 'CHECK_STATUS' });
    await send({ type: 'DO_UNLOCK', pin: '1234' });

    // Server ab Stand 5: Die Entsperrung gilt nur zusammen mit einem Geheimnis, das allein im
    // Sitzungsspeicher liegt. Kopierte Schlüssel von der Festplatte öffnen den Tresor dann nicht.
    const sessGet = keys => ext.evaluate(k => chrome.storage.session.get(k), keys);
    const un = (await sessGet(['unlock'])).unlock || {};
    const mark6 = calls.length;
    await send({ type: 'CLEAR_CACHE' });
    const bound = await send({ type: 'GET_ENTRIES' });
    const since6 = calls.slice(mark6);
    ok('Entsperrung an die Sitzung gebunden: Jeder Aufruf trägt das Geheimnis', /^[A-Za-z0-9_-]{20,}$/.test(un.secret || '') && un.url === api
        && Array.isArray(bound.entries) && bound.entries.length > 0 && since6.some(c => c.p === '/entries') && since6.every(c => c.u === un.secret), { un, since6 });
    await ext.evaluate(() => chrome.storage.session.get(['unlock']).then(x => { const u = Object.assign({}, x.unlock); delete u.secret; return chrome.storage.session.set({ unlock: u }); }));
    await send({ type: 'CLEAR_CACHE' });
    await send({ type: 'GET_ENTRIES' });
    ok('Ohne das Geheimnis gilt die Entsperrung am Server nicht: Die Erweiterung zeigt gesperrt', await until(async () => (await send({ type: 'GET_LOCK' })).unlocked === false));
    ok('Das Geheimnis geht nur an die Instanz, die es ausgestellt hat', Object.keys(issued).length > 2 && calls.some(c => c.h !== hostA && c.p === '/status')
        && calls.every(c => !c.u || issued[c.u] === c.h), calls.filter(c => c.u && issued[c.u] !== c.h));

    // Gerät registrieren: Die PIN gehört dazu. Ein entsperrter Browser allein reicht nicht.
    await send({ type: 'LOCK_NOW' });
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    await ext.bringToFront();
    await ext.reload();
    await ext.waitForSelector('#btnDeviceRegister', { state: 'visible' });
    const pinRowShown = await until(() => ext.isVisible('#deviceKeyPinRow'));
    const beginCalls = () => calls.filter(c => c.p === '/device-keys/register/begin');
    const begin0 = beginCalls().length;
    await ext.click('#btnDeviceRegister');
    ok('Gerät registrieren: Ohne PIN geht keine Anfrage an den Server', pinRowShown && await until(async () => /PIN eingeben/.test(await ext.textContent('#deviceKeyMsg'))) && beginCalls().length === begin0);
    await ext.fill('#deviceKeyPin', '0000');
    await ext.click('#btnDeviceRegister');
    ok('Gerät registrieren: Die PIN geht mit, eine falsche wird abgelehnt und das Feld geleert', await until(async () => /PIN falsch/.test(await ext.textContent('#deviceKeyMsg')))
        && new URLSearchParams((beginCalls().pop() || {}).body).get('pin') === '0000' && (await ext.inputValue('#deviceKeyPin')) === '', beginCalls().slice(-1));

    // Älterer Server (Stand 4): kein Geheimnis, keine PIN-Abfrage, alles Übrige wie bisher.
    await send({ type: 'LOCK_NOW' });
    fail.oldApi = true;
    await send({ type: 'CHECK_STATUS' });
    await send({ type: 'DO_UNLOCK', pin: '1234' });
    const unOld = (await sessGet(['unlock'])).unlock || {};
    const mark7 = calls.length;
    await send({ type: 'CLEAR_CACHE' });
    const oldEntries = await send({ type: 'GET_ENTRIES' });
    ok('Älterer Server: Entsperren und Abrufen ohne Geheimnis wie bisher', !unOld.secret && Array.isArray(oldEntries.entries) && oldEntries.entries.length > 0
        && calls.slice(mark7).every(c => !c.u), { unOld });
    await ext.reload();
    await ext.waitForSelector('#btnDeviceRegister', { state: 'visible' });
    ok('Älterer Server: Die Einstellungen nennen, was ohne Update fehlt, und fragen keine PIN ab', await until(async () => /Stand 4, benötigt 5/.test(await ext.textContent('#serverCompat')))
        && !(await ext.isVisible('#deviceKeyPinRow')), await ext.textContent('#serverCompat'));
    await send({ type: 'LOCK_NOW' });
    fail.oldApi = false;
    await send({ type: 'CHECK_STATUS' });
    await ext.reload();
    await ext.waitForSelector('#showBadge');
    await send({ type: 'DO_UNLOCK', pin: '1234' });

    await ext.bringToFront();
    await send({ type: 'LOCK_NOW' });

    // ── 12. Sprache ──
    await ext.selectOption('#lang', 'en');
    ok('Sprache wird gespeichert', await until(() => ext.evaluate(() => chrome.storage.local.get(['lang']).then(c => c.lang === 'en'))));
    await ext.waitForLoadState('load');
    ok('Einstellungen erscheinen auf Englisch', await until(async () => (await ext.evaluate(() => document.documentElement.lang)) === 'en' && /Language/.test(await ext.textContent('body')) && !/Sprache/.test(await ext.textContent('body'))));
    const popEn = watch(await ctx.newPage());
    await popEn.goto(EXT + 'popup.html');
    ok('Popup erscheint auf Englisch', await until(async () => /Vault locked|Unlock/.test(await popEn.textContent('body')) && !/Tresor gesperrt/.test(await popEn.textContent('body'))), (await popEn.textContent('body')).replace(/\s+/g, ' ').slice(0, 200));
    await popEn.close();
    await portal.bringToFront();
    await portal.evaluate(() => { document.getElementById('pw').focus(); });
    await portal.focus('#user');
    ok('Liste auf der Webseite erscheint auf Englisch', await until(async () => /Vault locked/.test(await listText(portal) || '')), await listText(portal));
    await ext.bringToFront();
    await ext.selectOption('#lang', 'de');
    await until(() => ext.evaluate(() => chrome.storage.local.get(['lang']).then(c => c.lang === 'de')));

    ok('Keine Seitenfehler', errs.length === 0, errs.slice(0, 5));
    await b.close();
    server.close();
    process.exit(t.finish() ? 0 : 1);
})().catch(e => { console.error('ABBRUCH', e.stack || e); process.exit(1); });
