'use strict';

/*
 * Echte Erweiterung gegen ein echtes OpenNIT.
 *
 * Die übrigen Tests arbeiten gegen einen nachgestellten Server. Dieser Lauf prüft,
 * ob Erweiterung und Server tatsächlich zusammenpassen: Anmeldung, Sperre, Einträge,
 * Passwort, 2FA-Code, Ausfüllen auf einer Seite, Löschen und Wiederherstellen.
 *
 *   OPENNIT_URL=https://test.example  OPENNIT_EMAIL=…  OPENNIT_PASSWORD=…  [OPENNIT_PIN=…]  npm run test:live
 *
 * Nur gegen eine Testinstanz mit einem Testkonto: Der Lauf legt einen Eintrag an
 * und verschiebt ihn am Ende in den Papierkorb. Ohne OPENNIT_URL wird er übersprungen.
 *
 * Der Server muss die Rücksprungadresse der entpackten Erweiterung erlauben
 * (Administration → Vault-Erweiterung). Der Lauf nennt sie, falls die Anmeldung
 * daran scheitert. Konten mit zweitem Faktor bei der Anmeldung gehen hier nicht.
 */
const http = require('http');
const crypto = require('crypto');
const { sleep, until, checks, launchExtension, vaultFrame } = require('./helpers');

const BASE = String(process.env.OPENNIT_URL || '').replace(/\/+$/, '');
const EMAIL = process.env.OPENNIT_EMAIL || '';
const PASSWORD = process.env.OPENNIT_PASSWORD || '';
const PIN = process.env.OPENNIT_PIN || '';
if (!BASE) { console.log('Echtes OpenNIT: übersprungen (OPENNIT_URL nicht gesetzt)'); process.exit(0); }

const t = checks('Echtes OpenNIT');
const ok = t.ok;
const b64url = buf => Buffer.from(buf).toString('base64url');
const FORM = '<!doctype html><title>Anmeldung</title><form><input id="user" name="username" autocomplete="username"><input id="pw" type="password" name="password" autocomplete="current-password"></form>';
const OTP = '<!doctype html><title>Zweiter Schritt</title><form><input id="code" autocomplete="one-time-code" inputmode="numeric"></form>';

(async () => {
    // Eine eigene kleine Anmeldeseite, zu der der Testeintrag gehört.
    const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(q.url.startsWith('/otp') ? OTP : FORM); });
    await new Promise(r => site.listen(0, '127.0.0.1', r));
    const siteUrl = `http://livetest.test:${site.address().port}`;
    const b = await launchExtension();
    const { ctx, EXT, extId } = b;
    let entryId = null;
    let send = async () => null;
    try {
        // ── 1. Anmeldung: derselbe Ablauf wie in den Einstellungen (OAuth mit PKCE) ──
        const redirect = `https://${extId}.chromiumapp.org/`;
        const verifier = b64url(crypto.randomBytes(48));
        const state = crypto.randomBytes(16).toString('hex');
        const auth = BASE + '/vault/extension/authorize?' + new URLSearchParams({
            client_id: 'opennit-vault-extension', redirect_uri: redirect, response_type: 'code',
            code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state, scope: 'vault',
        });
        const web = await ctx.newPage();
        let back = '';
        await web.route(redirect + '**', route => { back = route.request().url(); route.fulfill({ contentType: 'text/plain', body: 'ok' }); });
        await web.goto(auth);
        if (await web.locator('input[name="email"]').count()) {
            await web.fill('input[name="email"]', EMAIL);
            await web.fill('input[name="password"]', PASSWORD);
            await Promise.all([web.waitForLoadState('load'), web.press('input[name="password"]', 'Enter')]);
            if (!(await web.locator('[name="decision"]').count())) await web.goto(auth);
        }
        const consent = (await web.locator('button[name="decision"][value="approve"]').count()) > 0;
        ok('Zustimmungsseite erscheint', consent, consent ? undefined : { adresse: web.url(), hinweis: 'Ist die Rücksprungadresse ' + redirect + ' am Server erlaubt?' });
        if (!consent) throw new Error('Ohne Zustimmungsseite geht es nicht weiter.');
        if (await web.locator('input[name="pin"]').isVisible().catch(() => false)) await web.fill('input[name="pin"]', PIN);
        if (await web.locator('input[name="password"]').isVisible().catch(() => false)) await web.fill('input[name="password"]', PASSWORD);
        await web.click('button[name="decision"][value="approve"]');
        await until(() => back);
        const q = back ? new URL(back).searchParams : new URLSearchParams();
        ok('Server leitet mit einem Code zur Erweiterung zurück', !!q.get('code') && q.get('state') === state, { back: back.replace(/code=[^&]+/, 'code=…') });
        await web.close();
        const tokRes = await fetch(BASE + '/api/vault/extension/oauth/token', {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code') || '', code_verifier: verifier, redirect_uri: redirect }),
        });
        const tokens = await tokRes.json().catch(() => ({}));
        ok('Code wird gegen Zugangsschlüssel getauscht', tokRes.ok && !!tokens.access_token && !!tokens.refresh_token, { status: tokRes.status, felder: Object.keys(tokens) });

        const ext = await ctx.newPage();
        await ext.goto(EXT + 'options.html');
        send = msg => ext.evaluate(m => new Promise(r => chrome.runtime.sendMessage(m, r)), msg);
        const login = await send({ type: 'INSTANCE_LOGIN', serverUrl: BASE, tokens });
        ok('Erweiterung übernimmt die Anmeldung', !!login && login.ok === true, login);

        // ── 2. Status und Sperre ──
        const status = await send({ type: 'CHECK_STATUS' });
        ok('Status: verbunden, Schnittstelle mindestens Stand 3', !!status && status.ok === true && Number(status.api_version) >= 3 && !!status.user, status);
        console.log('  Server: ' + (status && status.app_name) + ', Schnittstelle Stand ' + (status && status.api_version));
        let lock = await send({ type: 'GET_LOCK' });
        if (lock && !lock.unlocked) {
            const un = await send({ type: 'DO_UNLOCK', pin: PIN });
            ok('Entsperren mit PIN', !!un && un.ok === true, un);
            lock = await send({ type: 'GET_LOCK' });
        }
        ok('Tresor ist entsperrt', !!lock && lock.unlocked === true, lock);

        // ── 3. Eintrag anlegen, lesen ──
        const secret = 'Live-' + crypto.randomBytes(9).toString('base64url');
        const title = 'Erweiterungstest ' + new Date().toISOString().slice(0, 19);
        const made = await send({ type: 'CREATE_ENTRY', entry: { title, username: 'live@test.invalid', password: secret, url: siteUrl, notes: 'Automatischer Test der Browser-Erweiterung', totp: 'JBSWY3DPEHPK3PXP' } });
        ok('Eintrag anlegen', !!made && made.ok === true && !!made.id, made);
        entryId = made && made.id;
        const list = await send({ type: 'GET_ENTRIES' });
        const mine = list && Array.isArray(list.entries) ? list.entries.find(e => String(e.id) === String(entryId)) : null;
        ok('Eintrag steht in der Liste, mit 2FA und Schreibrecht', !!mine && mine.title === title && mine.username === 'live@test.invalid' && !!mine.has_totp && mine.can_write !== false, mine);
        ok('Liste enthält keine Passwörter', !!list && list.entries.every(e => !('password' in e)));
        ok('Passwort abrufen', (await send({ type: 'GET_PASSWORD', id: entryId })).password === secret);
        const totp = await send({ type: 'GET_TOTP', id: entryId });
        ok('2FA-Code abrufen', !!totp && /^\d{6}$/.test(String(totp.code)) && Number(totp.remaining) > 0, totp);
        const targets = await send({ type: 'GET_TARGETS' });
        ok('Ablageorte abrufen', !!targets && targets.ok === true && !!targets.personal, targets && Object.keys(targets));
        const health = await send({ type: 'GET_HEALTH' });
        ok('Passwortprüfung abrufen', !!health && health.ok === true && typeof health.entries === 'object', health && Object.keys(health));

        // ── 4. Auf der Seite: Vorschlag, Ausfüllen, 2FA-Code ──
        const page = await ctx.newPage();
        await page.goto(siteUrl + '/login');
        await page.bringToFront();
        await page.click('#user');
        const frame = await until(() => vaultFrame(page, 'list'));
        const text = frame ? await frame.evaluate(() => document.getElementById('root').textContent) : '';
        ok('Vorschlagsliste zeigt den Eintrag', !!frame && text.includes(title), text);
        if (frame) { await sleep(600); const row = frame.locator('.vi', { hasText: title }).first(); await row.hover(); await sleep(260); await row.click(); }
        ok('Klick füllt Benutzername und echtes Passwort aus', await until(() => page.evaluate(s => document.getElementById('user').value === 'live@test.invalid' && document.getElementById('pw').value === s, secret)));
        ok('2FA-Code erscheint als Meldung', !!(await until(async () => { const f = await vaultFrame(page, 'toast'); return f && /\d{3} \d{3}/.test(await f.evaluate(() => document.getElementById('root').textContent)); })));
        await page.goto(siteUrl + '/otp');
        await page.click('#code');
        ok('Folgeseite: 2FA-Code liegt für das Code-Feld bereit', !!(await until(async () => (await vaultFrame(page, 'list')) || (await vaultFrame(page, 'toast')))));
        await page.close();

        // ── 5. Sperren, Schlüssel erneuern ──
        if (PIN) {
            await send({ type: 'LOCK_NOW' });
            ok('Sperren wirkt am Server', (await send({ type: 'GET_LOCK' })).unlocked === false && (await send({ type: 'GET_PASSWORD', id: entryId })).password === null);
            ok('Erneut entsperren', (await send({ type: 'DO_UNLOCK', pin: PIN })).ok === true);
        }
        await ext.evaluate(() => chrome.storage.session.remove(['accessToken', 'accessExpiresAt', 'accessFor']));
        const again = await send({ type: 'CHECK_STATUS' });
        const rotated = await ext.evaluate(() => chrome.storage.local.get(['apiRefreshToken']));
        ok('Zugang wird mit dem Erneuerungsschlüssel verlängert', !!again && again.ok === true && !!rotated.apiRefreshToken && rotated.apiRefreshToken !== tokens.refresh_token, again);

        // ── 6. Löschen und Wiederherstellen ──
        if ((await send({ type: 'GET_LOCK' })).unlocked !== true && PIN) await send({ type: 'DO_UNLOCK', pin: PIN });
        ok('Eintrag löschen', (await send({ type: 'DELETE_ENTRY', id: entryId })).ok === true && !(await send({ type: 'GET_ENTRIES' })).entries.some(e => String(e.id) === String(entryId)));
        // Wiederherstellen kennt der Server erst ab Schnittstelle 4; davor lehnt die Erweiterung sauber ab.
        const restored = await send({ type: 'RESTORE_ENTRY', id: entryId });
        const present = (await send({ type: 'GET_ENTRIES' })).entries.some(e => String(e.id) === String(entryId));
        if (Number(status.api_version) >= 4) ok('Eintrag wiederherstellen', !!restored && restored.ok === true && present, restored);
        else { ok('Wiederherstellen: älterer Server, saubere Absage', !!restored && restored.ok === false && !present, restored); entryId = null; }
    } finally {
        // Aufräumen: Testeintrag in den Papierkorb, Anmeldung am Server widerrufen.
        try { if (entryId) await send({ type: 'DELETE_ENTRY', id: entryId }); } catch (e) { /* ignore */ }
        try { await send({ type: 'INSTANCE_LOGOUT' }); } catch (e) { /* ignore */ }
        await b.close();
        site.close();
    }
    process.exit(t.finish() ? 0 : 1);
})().catch(e => { console.error('ABBRUCH', e.stack || e); process.exit(1); });
