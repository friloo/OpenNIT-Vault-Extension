'use strict';
/*
 * Erzeugt die Bilder für den Chrome Web Store aus der echten Erweiterung.
 *
 *   node tools/make_store_images.js
 *
 * Braucht Playwright mit seinem Chromium (`npm ci`, dann
 * `npx playwright install chromium`); CHROMIUM_PATH gibt ein anderes Chromium
 * vor. Die Seiten der Erweiterung werden mit
 * nachgebildeten Antworten des Hintergrund-Workers gerendert – es wird kein
 * Server kontaktiert und es erscheinen nur Beispieldaten.
 *
 * Ergebnis: store/screenshots/01…05-*.png (1280×800), store/promo-440x280.png,
 * store/marquee-1400x560.png.
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const CHROMIUM = process.env.CHROMIUM_PATH || undefined;
const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'extension') + '/';
const OUT = path.join(ROOT, 'store');
const FONT = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,"Helvetica Neue",Arial,sans-serif';
const dataUrl = file => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
const LOGO = dataUrl(EXT + 'logo.png');

// ── Beispieldaten und nachgebildeter Worker ─────────────────────────────────
function stub() {
    const entries = [
        { id: 1, title: 'Microsoft 365 Admin', username: 'admin@firma.de', url: 'https://login.microsoftonline.com', has_totp: true, can_write: true, favorite: true, last_used_at: '2026-12-18 09:00:00', field_count: 2, passkey_count: 1, expires_at: '2027-03-31' },
        { id: 2, title: 'Hetzner Robot', username: 'K0123456789', url: 'https://robot.hetzner.com', has_totp: true, can_write: true, favorite: true },
        { id: 3, title: 'Firewall Zentrale', username: 'it-admin', url: 'https://fw.firma.de', team_id: 2, team_name: 'Team IT', can_write: true, favorite: true },
        { id: 4, title: 'Buchhaltung online', username: 'buchhaltung@firma.de', url: 'https://buchhaltung.example', can_write: true, last_used_at: '2026-12-17 10:00:00' },
        { id: 5, title: 'Proxmox Cluster', username: 'root@pam', url: 'https://pve.firma.de', has_totp: true, team_id: 2, team_name: 'Team IT', can_write: true, last_used_at: '2026-12-16 10:00:00' },
        { id: 6, title: 'Telefonanlage', username: 'verwaltung', url: 'https://pbx.firma.de', team_id: 2, team_name: 'Team IT', can_write: true },
    ];
    window.__stub = {
        CHECK_STATUS: { ok: true, user: 'Max Mustermann', app_name: 'IT-Doku', api_version: 3, device_keys: 1, pin_enabled: true },
        GET_LOCK: { required: true, unlocked: true },
        GET_API_VERSION: { apiVersion: 3 }, GET_LABEL: { app_name: 'IT-Doku' },
        GET_ENTRIES: { entries, locked: false },
        // Auf der Beispielseite passen zwei Einträge; im Popup (file:) keiner, damit Favoriten erscheinen.
        GET_MATCHING_ENTRIES: { entries: location.protocol === 'file:' ? [] : [
            { id: 7, title: 'Lieferantenportal', username: 'einkauf@firma.de', url: 'https://portal.example.test', has_totp: true },
            { id: 8, title: 'Lieferantenportal Team', username: 'vertretung@firma.de', url: 'https://portal.example.test', team_name: 'Team Einkauf' },
        ] },
        GET_HEALTH: { ok: true, entries: { 4: { weak: true, reused: 0 } } },
        GET_TARGETS: { ok: true, personal: { folders: [{ id: 3, name: 'Web' }] }, teams: [{ id: 2, name: 'IT', can_write: true, folders: [{ id: 8, name: 'Lieferanten' }] }] },
        GET_FIELDS: { ok: true, fields: [{ name: 'Mandant', value: 'firma.onmicrosoft.com', is_secret: false }, { name: 'Notfall-PIN', value: '4711', is_secret: true }] },
        GET_ENTRY_PASSKEYS: { ok: true, passkeys: [{ id: 5, rp_id: 'login.microsoftonline.com', user_name: 'admin@firma.de', last_used_at: '2026-12-12 08:00:00' }] },
        GET_FAVICON: { dataUrl: null }, GET_TOTP: { code: '482913', remaining: 18 }, GET_PASSWORD: { password: 'geheim' },
        TAKE_PENDING_CAPTURE: { capture: null }, TAKE_PENDING_FILL: { fill: null }, SET_PENDING_CAPTURE: { ok: true },
        PASSKEYS_FOR_RP: { ok: true, passkeys: [{ id: 11, title: 'Lieferantenportal', user_name: 'einkauf@firma.de', credential_id: 'A', team_name: '' }, { id: 12, title: 'Lieferantenportal Team', user_name: 'vertretung@firma.de', credential_id: 'B', team_name: 'Team Einkauf' }] },
    };
    const send = (msg, cb) => { const r = window.__stub[msg.type]; if (cb) setTimeout(() => cb(r), 0); return Promise.resolve(r); };
    window.chrome = {
        runtime: { lastError: undefined, id: 'x', sendMessage: send, onMessage: { addListener() {} }, openOptionsPage() {} },
        storage: { local: { get(k, cb) { cb({ serverUrl: 'https://doku.firma.de' }); } } },
        tabs: { query(q, cb) { cb([{ id: 1, url: 'https://example.org/' }]); }, sendMessage(id, m, cb) { cb && cb(); } },
    };
}

const SITE = scheme => '<html><body style="margin:0;font-family:' + FONT.replace(/"/g, "'") + ';background:' + (scheme === 'dark' ? '#0f1115' : '#f3f4f6') + '">'
    + '<div style="padding:14px 22px;font-weight:600;color:' + (scheme === 'dark' ? '#e8eaed' : '#111827') + '">Kundenportal</div>'
    + '<form id="f" style="margin:6px auto 0;width:320px;padding:22px 26px 26px;background:' + (scheme === 'dark' ? '#17191e' : '#fff') + ';border-radius:10px;box-shadow:0 1px 3px rgba(0,0,0,.12)">'
    + '<h2 style="margin:0 0 14px;font-size:20px;color:' + (scheme === 'dark' ? '#e8eaed' : '#111827') + '">Anmelden</h2>'
    + '<input id="user" autocomplete="username webauthn" placeholder="E-Mail-Adresse" style="display:block;width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:12px;border:1px solid #c9ced6;border-radius:6px;font:inherit">'
    + '<input id="pw" type="password" autocomplete="current-password" placeholder="Passwort" style="display:block;width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #c9ced6;border-radius:6px;font:inherit">'
    + '</form></body></html>';

// ── Einzelaufnahmen ─────────────────────────────────────────────────────────
async function shots(browser) {
    const S = {};
    for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 360, height: 600 }, deviceScaleFactor: 2 });
        const fit = async page => { const h = await page.evaluate(() => document.body.scrollHeight); await page.setViewportSize({ width: 360, height: Math.min(h, 900) }); };
        let page = await ctx.newPage();
        page.on('pageerror', e => { throw new Error('Seitenfehler: ' + e.message); });
        await page.addInitScript(stub);
        await page.goto('file://' + EXT + 'popup.html'); await page.waitForTimeout(400); await fit(page);
        S[scheme + '-liste'] = await page.screenshot();
        await page.click('#eList .entry'); await page.waitForTimeout(300);
        await page.click('#btnLoadFields'); await page.waitForTimeout(200); await fit(page);
        S[scheme + '-eintrag'] = await page.screenshot();
        await page.click('#btnDetailBack');
        await page.evaluate(() => { window.__stub.GET_LOCK = { required: true, unlocked: false }; });
        await page.click('#btnLock'); await page.waitForTimeout(200); await fit(page);
        S[scheme + '-gesperrt'] = await page.screenshot();
        await ctx.close();

        const web = await browser.newContext({ colorScheme: scheme, viewport: { width: 600, height: 420 }, deviceScaleFactor: 2 });
        await web.route('https://portal.example.test/**', r => r.fulfill({ contentType: 'text/html', body: SITE(scheme) }));
        const open = async () => {
            const p = await web.newPage();
            await p.addInitScript(stub);
            for (const f of ['brand.js', 'theme.js', 'passkey-bridge.js', 'urlmatch.js', 'generator.js', 'content.js']) await p.addInitScript(fs.readFileSync(EXT + f, 'utf8'));
            await p.goto('https://portal.example.test/'); await p.waitForTimeout(300);
            return p;
        };
        page = await open();
        await page.evaluate(() => { window.__onvConditionalPasskey = { rpId: 'example.test', passkeys: [{ id: 7, title: 'Lieferantenportal', user_name: 'einkauf@firma.de' }], choose() {} }; });
        await page.focus('#user'); await page.waitForTimeout(350);
        S[scheme + '-vorschlag'] = await page.screenshot();
        page = await open();
        await page.evaluate(() => window.postMessage({ __onv_passkey_req__: true, id: 1, kind: 'get', payload: { rpId: 'example.test', allowCredentials: [], clientDataHash: 'h', mediation: 'optional' } }, '*'));
        await page.waitForTimeout(450);
        S[scheme + '-passkey'] = await page.screenshot();
        await web.close();
    }
    return S;
}

// ── Kompositionen ───────────────────────────────────────────────────────────
const img = buf => 'data:image/png;base64,' + buf.toString('base64');
const brand = (h, dark) => '<div style="display:flex;align-items:center;gap:' + Math.round(h * 0.4) + 'px">'
    + '<span style="display:inline-flex;' + (dark ? 'background:#fff;padding:' + Math.round(h * 0.14) + 'px ' + Math.round(h * 0.26) + 'px;border-radius:' + Math.round(h * 0.24) + 'px' : '') + '"><img src="' + LOGO + '" style="height:' + h + 'px;display:block"></span>'
    + '<span style="font-size:' + Math.round(h * 0.6) + 'px;font-weight:600;color:' + (dark ? '#8cc4e6' : '#1f5f86') + ';border-left:1px solid ' + (dark ? '#434852' : '#c3cad3') + ';padding-left:' + Math.round(h * 0.4) + 'px">Vault</span></div>';

function sheet({ w = 1280, h = 800, dark = false, title, text, right, textWidth = 470 }) {
    const ink = dark ? '#e8eaed' : '#111827', muted = dark ? '#aab0ba' : '#4b5563';
    return '<html><body style="margin:0;width:' + w + 'px;height:' + h + 'px;overflow:hidden;background:' + (dark ? '#101216' : '#eef2f6') + ';font-family:' + FONT.replace(/"/g, "'") + ';display:flex;align-items:center">'
        + '<div style="width:' + textWidth + 'px;flex-shrink:0;padding-left:88px;box-sizing:content-box">' + brand(34, dark)
        + '<h1 style="margin:34px 0 18px;font-size:46px;line-height:1.12;font-weight:600;letter-spacing:-.01em;color:' + ink + '">' + title + '</h1>'
        + '<p style="margin:0;font-size:20px;line-height:1.5;color:' + muted + '">' + text + '</p></div>'
        + '<div style="flex:1;min-width:0;height:100%;display:flex;align-items:center;justify-content:center;gap:28px;padding:0 56px 0 40px;box-sizing:border-box">' + right + '</div>'
        + '</body></html>';
}
const shadow = dark => dark ? '0 2px 4px rgba(0,0,0,.5),0 24px 60px rgba(0,0,0,.6)' : '0 2px 4px rgba(17,24,39,.08),0 24px 60px rgba(17,24,39,.16)';
const popup = (buf, width, dark, maxH) => '<img src="' + img(buf) + '" style="width:' + width + 'px;max-height:' + (maxH || 700) + 'px;object-fit:cover;object-position:top;border-radius:12px;box-shadow:' + shadow(dark) + '">';
const windowFrame = (buf, width, dark) => '<div style="width:' + width + 'px;border-radius:12px;overflow:hidden;box-shadow:' + shadow(dark) + ';background:' + (dark ? '#23262d' : '#fff') + '">'
    + '<div style="display:flex;align-items:center;padding:10px 14px;background:' + (dark ? '#23262d' : '#e5e9ee') + '">'
    + '<span style="flex:1;background:' + (dark ? '#17191e' : '#fff') + ';border-radius:14px;padding:6px 14px;font-size:13px;color:' + (dark ? '#aab0ba' : '#4b5563') + '">portal.example.test</span></div>'
    + '<img src="' + img(buf) + '" style="width:100%;display:block"></div>';

async function render(browser, html, w, h, file) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.setContent(html); await page.waitForTimeout(250);
    await page.screenshot({ path: file });
    await ctx.close();
    console.log(path.relative(ROOT, file));
}

(async () => {
    const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox', '--allow-file-access-from-files'] });
    const S = await shots(browser);
    const dir = path.join(OUT, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (/^\d\d-.*\.png$/.test(f)) fs.unlinkSync(path.join(dir, f));

    await render(browser, sheet({ title: 'Alle Zugänge an einem Ort', text: 'Persönliche und Team-Tresore, Favoriten und Suche. Direkt im Browser, aus deiner eigenen OpenNIT-Instanz.', right: popup(S['light-liste'], 430) }), 1280, 800, path.join(dir, '01-uebersicht.png'));
    await render(browser, sheet({ title: 'Kopieren, zeigen, ausfüllen', text: 'Benutzername, Passwort und 2FA-Code mit einem Klick. Passkeys, Zusatzfelder und Ablaufdatum inklusive.', right: popup(S['light-eintrag'], 344, false, 728) }), 1280, 800, path.join(dir, '02-eintrag.png'));
    await render(browser, sheet({ textWidth: 400, title: 'Vorschläge im Anmeldefeld', text: 'Passende Einträge erscheinen dort, wo du sie brauchst: mit Passkey oder mit Benutzername und Passwort.', right: windowFrame(S['light-vorschlag'], 640) }), 1280, 800, path.join(dir, '03-vorschlaege.png'));
    await render(browser, sheet({ textWidth: 400, title: 'Passkeys aus dem Tresor', text: 'Anmelden ohne Passwort, auch im Team. Der private Schlüssel bleibt auf deinem Server.', right: windowFrame(S['light-passkey'], 640) }), 1280, 800, path.join(dir, '04-passkeys.png'));
    await render(browser, sheet({ dark: true, textWidth: 400, title: 'Hell oder dunkel, sicher gesperrt', text: 'PIN-Sperre wie im Web-Tresor. Auf Wunsch entsperrst du mit Windows Hello oder Touch ID.', right: popup(S['dark-liste'], 330, true) + popup(S['dark-gesperrt'], 300, true) }), 1280, 800, path.join(dir, '05-dunkel-und-sperre.png'));

    // Kleine Werbekachel und Laufband
    await render(browser, '<html><body style="margin:0;width:440px;height:280px;background:#eef2f6;font-family:' + FONT.replace(/"/g, "'") + ';display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px">'
        + brand(52, false) + '<div style="font-size:19px;color:#4b5563">Passwort-Tresor für OpenNIT</div></body></html>', 440, 280, path.join(OUT, 'promo-440x280.png'));
    await render(browser, '<html><body style="margin:0;width:1400px;height:560px;overflow:hidden;background:#eef2f6;font-family:' + FONT.replace(/"/g, "'") + ';display:flex;align-items:center">'
        + '<div style="padding-left:110px;width:640px;flex-shrink:0">' + brand(56, false)
        + '<h1 style="margin:36px 0 16px;font-size:50px;line-height:1.12;font-weight:600;letter-spacing:-.01em;color:#111827">Passwörter, 2FA und Passkeys aus deiner eigenen Instanz</h1>'
        + '<p style="margin:0;font-size:21px;line-height:1.5;color:#4b5563">Die Browser-Erweiterung zum Tresor von OpenNIT.</p></div>'
        + '<div style="flex:1;height:100%;position:relative"><div style="position:absolute;left:10px;top:60px">' + popup(S['light-liste'], 400, false, 9999) + '</div>'
        + '<div style="position:absolute;left:290px;top:150px">' + popup(S['light-eintrag'], 330, false, 9999) + '</div></div></body></html>', 1400, 560, path.join(OUT, 'marquee-1400x560.png'));
    await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
