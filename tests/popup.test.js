'use strict';

/*
 * Popup gegen nachgestellte Erweiterungs-Schnittstellen.
 *
 * Lädt popup.html über einen lokalen Webserver und ersetzt `chrome.*` durch Attrappen. So lassen
 * sich Abläufe prüfen, die sonst einen Server bräuchten: ältere Serverstände,
 * fehlende Verbindung, Ersteinrichtung. Läuft hell und dunkel.
 *
 * Mit SHOTS_DIR=<Ordner> legt der Lauf Bildschirmfotos der Ansichten ab.
 */
const path = require('path');
const { chromium, checks, serveDir } = require('./helpers');

const OUT = process.env.SHOTS_DIR || '';
const t = checks('Popup');
const ok = t.ok;

// Attrappen für chrome.* – laufen in der Seite, vor deren eigenen Skripten.
function stubs() {
    const entries = [
        { id: 1, title: 'Microsoft 365 Admin', username: 'admin@firma.de', url: 'https://login.microsoftonline.com', has_totp: true, can_write: true, favorite: true, last_used_at: '2026-12-18 09:00:00', field_count: 2, passkey_count: 1, expires_at: '2027-03-31 00:00:00' },
        { id: 2, title: 'Hetzner Robot', username: 'K0123456789', url: 'https://robot.hetzner.com', has_totp: true, can_write: true, favorite: true },
        { id: 3, title: 'Sophos Central', username: 'it-admin@firma.de', url: 'https://central.sophos.com', team_id: 2, team_name: 'Team IT', can_write: true, favorite: true },
        { id: 4, title: 'DATEV Unternehmen online', username: 'buchhaltung@firma.de', url: 'https://duo.datev.de', can_write: true, last_used_at: '2026-12-17 10:00:00' },
        { id: 5, title: 'UniFi Controller', username: '', url: 'https://unifi.firma.de', team_id: 2, team_name: 'Team IT', can_write: false, last_used_at: '2026-12-16 10:00:00' },
        { id: 6, title: 'Proxmox Cluster', username: 'root@pam', url: 'https://pve.firma.de', has_totp: true, team_id: 2, team_name: 'Team IT', can_write: true },
        { id: 7, title: 'Microsoft 365 Benutzer', username: 'max@firma.de', url: 'https://login.microsoftonline.com', can_write: true },
    ];
    let cfg = {}; try { cfg = JSON.parse(sessionStorage.getItem('__cfg') || '{}'); } catch (e) { return; }
    if (cfg.ghostFolder) entries[3].folder_id = 77;   // Ordner, den die Zielliste nicht kennt
    // Ein Server, der Markup unterschieben will: in der Nummer eines Eintrags und im Bildtyp
    if (cfg.hostile) { entries[1].id = '2"><img id="pwn-id" src="x">'; entries.forEach(e => { e.favicon_domain = 'x.test'; }); }
    window.__log = [];
    window.__clip = [];
    window.__closed = 0;
    window.close = () => { window.__closed++; };
    try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__clip.push(t); return Promise.resolve(); } }, configurable: true }); } catch (e) {}
    const match = cfg.match ? entries.filter(e => e.url.includes('microsoftonline')) : [];
    window.__stub = {
        CHECK_STATUS: cfg.status || { ok: true, user: 'Max Mustermann', app_name: 'vault.firma.de', api_version: cfg.api || 4, device_keys: 1, pin_enabled: true },
        GET_LOCK: { required: true, unlocked: !cfg.locked },
        GET_ENTRIES: { entries: cfg.offline ? null : entries, locked: false },
        GET_MATCHING_ENTRIES: { entries: match },
        GET_HEALTH: { ok: true, entries: { 1: { weak: false, reused: 2 }, 4: { weak: true, reused: 0 }, 2: { weak: false, reused: 2 } } },
        GET_TARGETS: { ok: true, personal: { folders: [{ id: 3, name: 'Web' }] }, teams: [{ id: 2, name: 'IT', can_write: true, folders: [{ id: 8, name: 'Lieferanten' }] }] },
        GET_FIELDS: { ok: true, fields: [{ name: 'Kundennummer', value: '4711-0815', is_secret: false }, { name: 'PIN', value: '4711', is_secret: true }] },
        GET_ENTRY_PASSKEYS: { ok: true, passkeys: [{ id: 5, rp_id: 'login.microsoftonline.com', user_name: 'admin@firma.de', user_display: '', last_used_at: '2026-12-12 08:00:00' }] },
        GET_FAVICON: { dataUrl: null }, GET_TOTP: { code: '482913', remaining: 18 }, GET_PASSWORD: { password: 'geheim' },
        DELETE_ENTRY: { ok: true }, RESTORE_ENTRY: { ok: true }, UPDATE_ENTRY: { ok: true }, CREATE_ENTRY: { ok: true, id: 99 },
        DO_UNLOCK: { ok: true }, LOCK_NOW: { ok: true }, CLEAR_CACHE: { ok: true }, SCHEDULE_CLIP_CLEAR: { ok: true }, PASSKEY_DELETE: { ok: true },
        GET_MATCH_MODE: { ok: true, mode: cfg.matchMode || 'sub' }, SET_MATCH_MODE: { ok: true },
        INSTANCES: { ok: true, active: 'a', list: cfg.instances || [{ id: 'a', serverUrl: 'https://vault.firma.de', name: 'vault.firma.de', loggedIn: true }] },
        INSTANCE_SET_URL: { ok: true, changed: true }, INSTANCE_SWITCH: { ok: true },
        // Das Ausfüllen übernimmt der Hintergrunddienst; die Attrappe antwortet wie er.
        FILL_TAB(msg) {
            const e = entries.find(x => String(x.id) === String(msg.id));
            const host = u => { try { return new URL(u).hostname; } catch (err) { return ''; } };
            let result = 'ok';
            if (!msg.force && e && host(e.url) !== host(cfg.tabUrl || 'https://login.microsoftonline.com/')) result = 'mismatch';
            else if (!msg.force && cfg.insecure) result = 'insecure';
            else if (window.__stub.GET_PASSWORD.password === null) result = 'nopass';
            else if (cfg.nofield) result = 'nofield';
            if (result === 'ok') window.__log.push({ type: '__FILLED', id: String(msg.id), force: !!msg.force });
            return { result };
        },
    };
    if (cfg.hostile) window.__stub.GET_FAVICON = m => ({ dataUrl: String(m.id) === '1' ? 'data:image/png;base64,iVBORw0KGgo=' : 'data:image/gif"><img id="pwn-fav" src="x"><i x="' });
    window.chrome = {
        runtime: { id: 'x', lastError: undefined, getURL: p => 'chrome-extension://x/' + p,
            sendMessage(msg, cb) { window.__log.push(msg); const r = window.__stub[msg.type]; if (cb) setTimeout(() => cb(typeof r === 'function' ? r(msg) : r), cfg.slow && msg.type === 'GET_ENTRIES' ? 700 : 0); },
            openOptionsPage() { window.__log.push({ type: '__OPTIONS' }); } },
        i18n: { getUILanguage: () => cfg.uiLang || 'de' },
        storage: { onChanged: { addListener(fn) { (window.__changed = window.__changed || []).push(fn); } },
                   local: { get(k, cb) { const v = Object.assign(cfg.noServer ? {} : { serverUrl: 'https://vault.firma.de' }, cfg.lang ? { lang: cfg.lang } : {}); if (!cb) return Promise.resolve(v); cb(v); }, set(o, cb) { window.__log.push({ type: '__SET', o }); cb && cb(); },
                            remove(k, cb) { window.__log.push({ type: '__REMOVE', area: 'local', k }); cb && cb(); } },
                   session: { get() { return Promise.resolve(cfg.unlock ? { unlock: cfg.unlock } : {}); }, remove(k, cb) { window.__log.push({ type: '__REMOVE', area: 'session', k }); cb && cb(); } } },
        tabs: { query(q, cb) { cb([{ id: 1, url: cfg.tabUrl || 'https://login.microsoftonline.com/' }]); },
            sendMessage(id, m, cb) { window.__log.push(Object.assign({ __tab: id }, m)); cb && cb(cfg.nofield ? { ok: true, filled: false } : { ok: true, filled: true }); },
            create(o, cb) { window.__log.push({ type: '__TAB', url: o.url }); cb && cb(); } },
    };
}
(async () => {
    const web = await serveDir(path.join(__dirname, '..', 'extension'));
    const POPUP = web.url + 'popup.html';
    const launch = { args: ['--no-sandbox'] };
    if (process.env.CHROMIUM_PATH) launch.executablePath = process.env.CHROMIUM_PATH;
    const browser = await chromium.launch(launch);
    for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 360, height: 600 }, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const errs = [];
        page.on('pageerror', e => { errs.push(e.message); console.log('PAGEERROR', e.message); });
        await page.addInitScript(stubs);
        // Das Popup nimmt in den ersten Augenblicken nach dem Öffnen keinen Mausklick auf einen
        // Eintrag an. Der Test klickt schneller als ein Mensch: Seine Uhr läuft dem Popup voraus,
        // außer wo `early` genau diese Sperre prüft.
        await page.addInitScript(() => {
            let early = false;
            try { early = !!JSON.parse(sessionStorage.getItem('__cfg') || '{}').early; } catch (e) { /* ignore */ }
            if (early) return;
            const real = Performance.prototype.now;
            Performance.prototype.now = function () { return real.call(this) + 1000; };
        });
        const URL = POPUP;
        const open = async (cfg, q, settle) => { await page.goto('about:blank'); await page.goto(URL); await page.evaluate(c => sessionStorage.setItem('__cfg', JSON.stringify(c)), cfg); await page.goto(URL + (q || '')); await page.waitForTimeout(settle === undefined ? 350 : settle); };
        const shot = async name => { if (!OUT) return; const h = await page.evaluate(() => document.body.scrollHeight); await page.setViewportSize({ width: 360, height: Math.min(Math.max(h, 200), 900) }); await page.screenshot({ path: `${OUT}/${scheme}-${name}.png` }); await page.setViewportSize({ width: 360, height: 600 }); };
        const log = t => page.evaluate(t => window.__log.filter(m => m.type === t), t);
        const vis = sel => page.evaluate(s => { const el = document.querySelector(s); return !!el && getComputedStyle(el).display !== 'none' && el.offsetParent !== null; }, sel);
        const T = n => scheme + ' ' + n;

        // 1 Liste ohne Treffer
        await open({});
        ok(T('Liste: Fußzeile sichtbar'), await vis('#footer'));
        ok(T('Liste: Zeilen per Tab erreichbar'), await page.evaluate(() => document.querySelector('#eList .entry').tabIndex === 0));
        await page.focus('#search'); await page.keyboard.press('Tab');
        ok(T('Tab springt in die Liste'), await page.evaluate(() => document.activeElement.classList.contains('entry')));
        await page.keyboard.press('Enter'); await page.waitForTimeout(200);
        ok(T('Enter auf Zeile öffnet Eintrag'), await vis('#detailPanel'));
        ok(T('Eintrag: Fußzeile verborgen'), !(await vis('#footer')));
        await page.keyboard.press('Escape'); await page.waitForTimeout(100);
        ok(T('Esc geht zurück zur Liste'), (await vis('#listWrap')) && !(await vis('#detailPanel')));
        await shot('1-liste');

        // 2 Treffer: Ein-Klick-Ausfüllen
        await open({ match: true });
        ok(T('Treffergruppe vorhanden'), await page.evaluate(() => document.querySelectorAll('.group.match .entry[data-act="fill"]').length === 2));
        const groups = await page.evaluate(() => [...document.querySelectorAll('#eList .section-lbl')].map(l => l.textContent.trim()));
        ok(T('Unter den Treffern folgt der übrige Tresor'), groups.length === 4 && /^Für diese Seite/.test(groups[0]) && groups[1] === 'Favoriten' && groups[2] === 'Zuletzt verwendet' && groups[3] === 'Weitere Einträge (5)', groups);
        ok(T('Treffer stehen nicht doppelt in der Liste'), await page.evaluate(() => document.querySelectorAll('#eList .entry[data-id="1"]').length === 1 && document.querySelectorAll('#eList .entry[data-id="7"]').length === 1));
        await shot('2-treffer');
        // Ein Mausklick in den ersten Augenblicken nach dem Öffnen zählt nicht: Hat ein Klick auf
        // der Webseite das Fenster erst geöffnet, darf der zweite eines Doppelklicks nichts auslösen.
        await open({ match: true, early: true }, '', 0);
        await page.waitForSelector('.group.match .entry[data-act="fill"]');
        const early = await page.evaluate(() => { const t = performance.now(); document.querySelector('.group.match .entry').click(); return t; });
        await page.waitForTimeout(150);
        ok(T('Früher Mausklick nach dem Öffnen füllt nichts aus'), early < 600 && (await log('FILL_TAB')).length === 0 && !(await vis('#detailPanel')), early);
        await page.focus('.group.match .entry >> nth=0');
        await page.keyboard.press('Enter'); await page.waitForTimeout(300);
        ok(T('Die Tastatur ist davon nicht betroffen'), (await log('FILL_TAB')).length === 1);
        await open({ match: true });
        await page.click('.group.match .entry >> nth=0'); await page.waitForTimeout(500);
        const fills = await log('FILL_TAB');
        ok(T('Klick füllt direkt aus'), fills.length === 1 && fills[0].id === '1' && fills[0].force === false && (await log('__FILLED')).length === 1, fills);
        ok(T('Popup holt kein Passwort und spricht nicht selbst mit der Seite'), (await log('GET_PASSWORD')).length === 0 && await page.evaluate(() => !window.__log.some(m => '__tab' in m)));
        ok(T('Popup schließt nach dem Ausfüllen'), await page.evaluate(() => window.__closed === 1));
        ok(T('Kein Eintrag geöffnet'), !(await vis('#detailPanel')));
        // Pfeil öffnet Details
        await open({ match: true });
        await page.click('.group.match .entry >> nth=0 >> .entry-more'); await page.waitForTimeout(250);
        ok(T('Pfeil öffnet Eintrag ohne Ausfüllen'), (await vis('#detailPanel')) && (await log('__FILLED')).length === 0);
        await page.click('#btnLoadFields'); await page.waitForTimeout(150);
        await shot('3-eintrag');
        // Langer Eintrag: der Inhalt rollt, „Ausfüllen" bleibt im Blick
        const foot = await page.evaluate(() => {
            const b = document.getElementById('btnDetailFill').getBoundingClientRect();
            const body = document.querySelector('.detail-body');
            return { inFoot: !!document.querySelector('.detail-ft #btnDetailFill'), bottom: b.bottom, scrolls: body.scrollHeight > body.clientHeight, page: document.documentElement.scrollHeight };
        });
        ok(T('Eintrag: Ausfüllen steht fest im Fuß'), foot.inFoot && foot.scrolls && foot.bottom <= 600 && foot.page <= 600, foot);
        // Tasten U / P / T
        await page.keyboard.press('u'); await page.waitForTimeout(80);
        await page.keyboard.press('p'); await page.waitForTimeout(120);
        await page.keyboard.press('t'); await page.waitForTimeout(80);
        ok(T('U, P, T kopieren'), JSON.stringify(await page.evaluate(() => window.__clip)) === JSON.stringify(['admin@firma.de', 'geheim', '482913']), await page.evaluate(() => window.__clip));
        // Zusatzfeld ohne Geheimnis kopieren (früher Fehler)
        await page.click('#detailFields .fl-row >> nth=0 >> [data-act="copy"]'); await page.waitForTimeout(80);
        ok(T('Zusatzfeld kopieren'), (await page.evaluate(() => window.__clip)).includes('4711-0815'));
        // Passkey entfernen zweistufig
        await page.click('#detailPasskeys [data-act="del"]'); await page.waitForTimeout(50);
        ok(T('Passkey: erster Klick fragt nach'), (await log('PASSKEY_DELETE')).length === 0 && await page.evaluate(() => document.querySelector('#detailPasskeys [data-act="del"]').textContent === 'Wirklich?'));
        await page.click('#detailPasskeys [data-act="del"]'); await page.waitForTimeout(80);
        ok(T('Passkey: zweiter Klick löscht'), (await log('PASSKEY_DELETE')).length === 1);

        // 4 Bearbeiten mit Ablaufdatum und Zusatzfeldern
        await page.click('#btnDetailEdit'); await page.waitForTimeout(250);
        ok(T('Formular: Beschriftungen'), await page.evaluate(() => [...document.querySelectorAll('#newEntryPanel label.f-lbl')].map(l => l.textContent).join('|')) === 'Titel|Ordner|Benutzername|Passwort|Adressen|2FA-Secret|Ablaufdatum|Notizen', await page.evaluate(() => [...document.querySelectorAll('#newEntryPanel label.f-lbl')].map(l => l.textContent).join('|')));
        ok(T('Formular: Ordnerwahl sichtbar'), await vis('#neTarget'));
        ok(T('Formular: Ablaufdatum vorbelegt'), await page.inputValue('#neExpires') === '2027-03-31');
        ok(T('Formular: Fußzeile verborgen'), !(await vis('#footer')));
        ok(T('Formular: Felder noch nicht geladen'), (await log('GET_FIELDS')).length === 1 && await vis('#btnLoadEditFields'));
        await page.click('#btnLoadEditFields'); await page.waitForTimeout(150);
        ok(T('Formular: zwei Feldzeilen'), await page.evaluate(() => document.querySelectorAll('#neFieldsList .cf-row').length === 2));
        await page.click('#btnAddField');
        await page.fill('#neFieldsList .cf-row >> nth=2 >> .cf-name', 'Vertrag');
        await page.fill('#neFieldsList .cf-row >> nth=2 >> .cf-val', 'V-2026-17');
        await page.fill('#neExpires', '2027-06-30');
        await page.evaluate(() => document.querySelector('.panel-body').scrollTo(0, 9999));
        await shot('4-bearbeiten');
        // Esc mit Eingaben schließt nicht
        await page.keyboard.press('Escape'); await page.waitForTimeout(80);
        ok(T('Esc verwirft Eingaben nicht'), await vis('#newEntryPanel'));
        await page.click('#btnSaveNew'); await page.waitForTimeout(250);
        const upd = await log('UPDATE_ENTRY');
        ok(T('Speichern sendet Ablaufdatum und Felder'), upd.length === 1 && upd[0].entry.expires_at === '2027-06-30' && upd[0].entry.fields.length === 3 && upd[0].entry.fields[1].is_secret === true && upd[0].entry.fields[2].name === 'Vertrag', upd);

        // Bearbeiten ohne Änderung: nichts davon senden
        await open({ match: true });
        await page.click('.group.match .entry >> nth=0 >> .entry-more'); await page.waitForTimeout(200);
        await page.click('#btnDetailEdit'); await page.waitForTimeout(200);
        await page.click('#btnSaveNew'); await page.waitForTimeout(200);
        const upd2 = await log('UPDATE_ENTRY');
        ok(T('Unverändert: weder Ablaufdatum noch Felder'), upd2.length === 1 && !('expires_at' in upd2[0].entry) && !('fields' in upd2[0].entry), upd2);

        // 5 Neu
        await open({});
        await page.click('#btnNew'); await page.waitForTimeout(250);
        ok(T('Neu: Ablage wählbar'), (await vis('#neTarget')) && await page.evaluate(() => document.getElementById('neTargetLbl').textContent === 'Ablegen in' && document.getElementById('neTarget').options.length === 4));
        ok(T('Neu: Feld hinzufügen sichtbar'), await vis('#btnAddField'));
        await shot('5-neu');
        await page.keyboard.press('Escape'); await page.waitForTimeout(80);
        ok(T('Esc ohne Eingaben schließt Formular'), !(await vis('#newEntryPanel')) && await vis('#footer'));

        // 6 Löschen mit Rückgängig (Server 4)
        await page.click('#eList .entry >> nth=3'); await page.waitForTimeout(200);
        await page.click('#btnDetailDelete'); await page.waitForTimeout(300);
        ok(T('Löschen ohne Rückfrage'), (await log('DELETE_ENTRY')).length === 1);
        ok(T('Meldung mit Rückgängig'), await vis('#toastAction'));
        await shot('6-rueckgaengig');
        await page.click('#toastAction'); await page.waitForTimeout(250);
        ok(T('Rückgängig stellt wieder her'), (await log('RESTORE_ENTRY')).length === 1);

        // 7 Löschen mit älterem Server: zweistufig
        await open({ api: 3 });
        await page.click('#eList .entry >> nth=3'); await page.waitForTimeout(200);
        await page.click('#btnDetailDelete'); await page.waitForTimeout(80);
        ok(T('Alt: erster Klick fragt nach'), (await log('DELETE_ENTRY')).length === 0 && await page.evaluate(() => document.getElementById('btnDetailDelete').textContent === 'Wirklich löschen?'));
        await page.click('#btnDetailDelete'); await page.waitForTimeout(250);
        ok(T('Alt: zweiter Klick löscht, kein Rückgängig'), (await log('DELETE_ENTRY')).length === 1 && !(await vis('#toastAction')));
        await page.click('#eList .entry >> nth=0'); await page.waitForTimeout(200);
        await page.click('#btnDetailEdit'); await page.waitForTimeout(200);
        ok(T('Alt: kein Ablaufdatum, keine Zusatzfelder im Formular'), !(await vis('#neExpiresBox')) && !(await vis('#neFieldsBox')));

        // 8 Fremde Domain: Warnung, zweiter Klick füllt
        await open({ tabUrl: 'https://example.org/login' });
        await page.click('#eList .entry >> nth=0'); await page.waitForTimeout(200);
        await page.click('#btnDetailFill'); await page.waitForTimeout(250);
        ok(T('Fremde Domain: Warnung statt Ausfüllen'), (await vis('#detailFillWarn')) && (await log('__FILLED')).length === 0);
        await shot('7-fremde-domain');
        await page.click('#btnDetailFill'); await page.waitForTimeout(250);
        ok(T('Fremde Domain: zweiter Klick füllt'), (await log('__FILLED')).length === 1 && (await log('__FILLED'))[0].force === true);

        // 8b Unverschlüsselte Seite bei einem https-Eintrag: Warnung, zweiter Klick füllt
        await open({ match: true, insecure: true });
        await page.click('.group.match .entry >> nth=0'); await page.waitForTimeout(350);
        ok(T('Unverschlüsselt: Klick in der Liste öffnet den Eintrag statt auszufüllen'), (await vis('#detailPanel')) && (await log('__FILLED')).length === 0);
        await page.click('#btnDetailFill'); await page.waitForTimeout(250);
        ok(T('Unverschlüsselt: Warnung nennt den Grund'), (await vis('#detailFillWarn')) && /nicht verschlüsselt/.test(await page.textContent('#detailFillWarn')), await page.textContent('#detailFillWarn'));
        await page.click('#btnDetailFill'); await page.waitForTimeout(250);
        ok(T('Unverschlüsselt: zweiter Klick füllt'), (await log('__FILLED')).length === 1 && (await log('__FILLED'))[0].force === true);

        // 8c Abgleich je Eintrag
        await open({ matchMode: 'host' });
        await page.click('#eList .entry >> nth=0'); await page.waitForTimeout(250);
        ok(T('Abgleich: gespeicherte Einstellung wird gezeigt'), (await vis('#fieldMatch')) && (await page.inputValue('#detailMatch')) === 'host');
        await page.selectOption('#detailMatch', 'never'); await page.waitForTimeout(150);
        const modeSet = await log('SET_MATCH_MODE');
        ok(T('Abgleich: Änderung geht an den Hintergrunddienst'), modeSet.length === 1 && modeSet[0].id === '1' && modeSet[0].mode === 'never', modeSet);
        await shot('7b-abgleich');

        // 8d Mehrere Instanzen: Auswahl unter dem Kopf
        await open({});
        ok(T('Eine Instanz: keine Auswahl'), !(await vis('#instBar')));
        await open({ instances: [{ id: 'a', serverUrl: 'https://vault.firma.de', name: 'Firma', loggedIn: true }, { id: 'b', serverUrl: 'https://vault.kunde.de', name: '', loggedIn: false }] });
        ok(T('Zwei Instanzen: Auswahl sichtbar, aktive gewählt'), (await vis('#instBar')) && (await page.inputValue('#instSelect')) === 'a' && /nicht angemeldet/.test(await page.textContent('#instSelect')));
        await shot('7c-instanzen');
        await page.selectOption('#instSelect', 'b'); await page.waitForTimeout(200);
        const sw = await log('INSTANCE_SWITCH');
        ok(T('Instanzwechsel geht an den Hintergrunddienst, danach lädt das Popup neu'), sw.length === 1 && sw[0].id === 'b' && (await log('CHECK_STATUS')).length === 2, sw);

        // 9 Sperrschirm
        await open({ locked: true });
        ok(T('Gesperrt: Sperrschirm ohne Fußzeile'), (await vis('#lockScreen')) && !(await vis('#footer')) && !(await vis('#searchWrap')));
        await shot('8-gesperrt');
        await page.click('#btnLockOptions');
        ok(T('Gesperrt: Einstellungen erreichbar'), (await log('__OPTIONS')).length === 1);
        ok(T('Gesperrt: Der Sperrschirm nennt den Server, an den die PIN geht'), (await page.textContent('#lockHost')) === 'vault.firma.de');

        // 9b Sperre von anderswo, während das Popup offen ist: Geladenes verschwindet
        const lockElsewhere = () => page.evaluate(() => {
            sessionStorage.setItem('__cfg', JSON.stringify({ locked: true }));
            (window.__changed || []).forEach(fn => fn({ unlock: { oldValue: { until: 1 } } }, 'session'));
        });
        await open({});
        const rowsOpen = await page.evaluate(() => document.querySelectorAll('#eList .entry').length);
        await lockElsewhere();
        await page.waitForTimeout(500);
        ok(T('Sperre von anderswo: Liste verschwindet, Sperrschirm erscheint'), rowsOpen > 0 && (await vis('#lockScreen')) && (await page.evaluate(() => document.querySelectorAll('#eList .entry').length)) === 0, rowsOpen);
        await open({});
        await page.click('#btnNew'); await page.waitForTimeout(250);
        await page.fill('#neTitle', 'Angefangen');
        await lockElsewhere();
        await page.waitForTimeout(400);
        ok(T('Sperre von anderswo: Ein angefangenes Formular bleibt hinter dem Sperrschirm erhalten'), (await vis('#lockScreen')) && (await page.inputValue('#neTitle')) === 'Angefangen');
        // Die Frist läuft ab, während das Popup offen ist
        await open({ unlock: { until: Date.now() + 1200 } });
        await page.evaluate(() => sessionStorage.setItem('__cfg', JSON.stringify({ locked: true })));
        await page.waitForTimeout(2200);
        ok(T('Abgelaufene Frist: Das offene Popup zeigt den Sperrschirm'), await vis('#lockScreen'));

        // 10 Ersteinrichtung
        await open({ status: { ok: false, reason: 'not_configured' }, noServer: true });
        ok(T('Einrichtung sichtbar'), (await vis('#setupPanel')) && !(await vis('#footer')));
        await shot('9-einrichtung');
        await page.fill('#setupUrl', 'http://opennit.firma.de'); await page.click('#btnSetupLogin'); await page.waitForTimeout(80);
        ok(T('Einrichtung: http abgelehnt'), (await log('INSTANCE_SET_URL')).length === 0 && await page.evaluate(() => document.getElementById('setupMsg').textContent.includes('https://')));
        await page.fill('#setupUrl', 'opennit.firma.de/'); await page.keyboard.press('Enter'); await page.waitForTimeout(120);
        const set = await log('INSTANCE_SET_URL'); const tab = await log('__TAB');
        ok(T('Einrichtung: Adresse gespeichert, Anmeldung geöffnet'), set.length === 1 && set[0].serverUrl === 'https://opennit.firma.de' && tab.length === 1 && tab[0].url.endsWith('options.html?login=1'), { set, tab });

        // 11 Keine Verbindung
        await open({ status: { ok: false, reason: 'network_error' }, offline: true });
        ok(T('Offline: Hinweis mit erneutem Versuch'), (await vis('#btnRetry')) && !(await vis('#footer')));
        await shot('10-offline');

        // 12 Eigenes Fenster: nach dem Entsperren schließen
        await open({ locked: true }, '?window=1');
        await page.fill('#lockPin', '1234'); await page.click('#lockSubmit'); await page.waitForTimeout(150);
        ok(T('Fenster schließt nach dem Entsperren'), await page.evaluate(() => window.__closed === 1));

        // 13 Passwort nicht abrufbar: nichts wird leer ausgefüllt
        const stub = o => page.evaluate(o => Object.assign(window.__stub, o), o);
        const toast = () => page.evaluate(() => document.getElementById('toastText').textContent);
        await open({ match: true });
        await stub({ GET_PASSWORD: { password: null }, GET_LOCK: { required: true, unlocked: false } });
        await page.click('.group.match .entry >> nth=0'); await page.waitForTimeout(300);
        ok(T('Gesperrt beim Ausfüllen: PIN statt leerem Passwort'), (await log('__FILLED')).length === 0 && (await vis('#lockScreen')) && await page.evaluate(() => window.__closed === 0));
        await open({ match: true });
        await stub({ GET_PASSWORD: { password: null } });
        await page.click('.group.match .entry >> nth=0 >> .entry-more'); await page.waitForTimeout(250);
        await page.click('#btnRevealPass'); await page.waitForTimeout(200);
        ok(T('Passwort nicht abrufbar: Hinweis statt „(leer)"'), (await page.evaluate(() => document.getElementById('detailPass').textContent)) !== '(leer)' && /nicht geladen/.test(await toast()), await toast());
        await page.click('#btnDetailFill'); await page.waitForTimeout(300);
        ok(T('Passwort nicht abrufbar: kein Ausfüllen'), (await log('__FILLED')).length === 0 && await page.evaluate(() => window.__closed === 0));
        await stub({ GET_PASSWORD: { password: 'geheim' } });
        await page.click('#btnDetailFill'); await page.waitForTimeout(300);
        ok(T('Danach klappt das Ausfüllen wieder'), (await log('__FILLED')).length === 1 && (await log('__FILLED'))[0].id === '1');

        // 14 Seite ohne Anmeldefeld
        await open({ match: true, nofield: true });
        await page.click('.group.match .entry >> nth=0'); await page.waitForTimeout(500);
        ok(T('Kein Anmeldefeld: Hinweis, Popup bleibt offen'), /Kein Anmeldefeld/.test(await toast()) && await page.evaluate(() => window.__closed === 0), await toast());

        // 15 Speichern bei gesperrtem Tresor: Eingaben bleiben erhalten
        await open({});
        await page.click('#btnNew'); await page.waitForTimeout(200);
        await page.click('#btnGenPw');
        await page.keyboard.press('Escape'); await page.waitForTimeout(80);
        ok(T('Erzeugtes Passwort zählt als Eingabe'), await vis('#newEntryPanel'));
        await page.fill('#neTitle', 'Neues Portal');
        const genPw = await page.inputValue('#nePassword');
        await stub({ CREATE_ENTRY: { ok: false, locked: true } });
        await page.click('#btnSaveNew'); await page.waitForTimeout(200);
        ok(T('Speichern gesperrt: PIN-Schirm'), await vis('#lockScreen'));
        await stub({ CREATE_ENTRY: { ok: true, id: 99 } });
        await page.fill('#lockPin', '1234'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.waitForTimeout(250);
        ok(T('Nach der PIN: Formular mit Eingaben zurück'), (await vis('#newEntryPanel')) && (await page.inputValue('#neTitle')) === 'Neues Portal' && genPw.length === 20 && (await page.inputValue('#nePassword')) === genPw);
        ok(T('PIN nur einmal gesendet'), (await log('DO_UNLOCK')).length === 1);
        await page.click('#btnSaveNew'); await page.waitForTimeout(250);
        const created = await log('CREATE_ENTRY');
        ok(T('Zweites Speichern legt den Eintrag an'), created.length === 2 && created[1].entry.password === genPw && await vis('#listWrap'));

        // 16 Bearbeiten ohne Änderung sendet weder Ordner noch Zusatzfelder
        await open({ ghostFolder: true });
        await page.fill('#search', 'DATEV'); await page.waitForTimeout(150);
        await page.click('#eList .entry >> nth=0'); await page.waitForTimeout(200);
        await page.click('#btnDetailEdit'); await page.waitForTimeout(250);
        await page.click('#btnSaveNew'); await page.waitForTimeout(200);
        const keptFolder = (await log('UPDATE_ENTRY'))[0];
        ok(T('Unbekannter Ordner bleibt beim Speichern erhalten'), !!keptFolder && keptFolder.id === '4' && !('folder_id' in keptFolder.entry), keptFolder);
        await open({ match: true });
        await page.click('.group.match .entry >> nth=0 >> .entry-more'); await page.waitForTimeout(250);
        await page.click('#btnDetailEdit'); await page.waitForTimeout(250);
        await page.click('#btnLoadEditFields'); await page.waitForTimeout(150);
        await page.click('#btnSaveNew'); await page.waitForTimeout(200);
        const keptFields = (await log('UPDATE_ENTRY'))[0];
        ok(T('Nur angesehene Zusatzfelder werden nicht gesendet'), !!keptFields && !('fields' in keptFields.entry) && !('expires_at' in keptFields.entry), keptFields);

        // 17 Suche, die während des Ladens getippt wurde
        await open({ slow: true });
        await page.fill('#search', 'Hetzner'); await page.waitForTimeout(900);
        ok(T('Während des Ladens getippte Suche gilt'), await page.evaluate(() => { const r = [...document.querySelectorAll('#eList .entry')]; return r.length === 1 && /Hetzner/.test(r[0].textContent); }));

        // 18 Andere Serveradresse verwirft die alte Anmeldung
        await open({ status: { ok: false, reason: 'not_configured' } });
        await page.fill('#setupUrl', 'https://anderer.firma.de'); await page.click('#btnSetupLogin'); await page.waitForTimeout(150);
        const moved = await log('INSTANCE_SET_URL');
        ok(T('Neue Adresse: geht an den Hintergrunddienst, das Popup fasst keine Zugangsschlüssel an'), moved.length === 1 && moved[0].serverUrl === 'https://anderer.firma.de' && moved[0].replace === true && (await log('__REMOVE')).length === 0 && (await log('__SET')).length === 0, moved);

        // 19 Englisch: gewählte Sprache, Sprache des Browsers, Datum, fehlende Übersetzungen
        // Jede Seite sammelt, wozu ihr die englische Fassung fehlte.
        const untranslated = [];
        const collect = async () => untranslated.push(...await page.evaluate(() => import('./lib/i18n.js').then(m => [...m.missing])));
        await open({ lang: 'en', match: true });
        const enList = await page.evaluate(() => ({ lang: document.documentElement.lang, body: document.body.textContent, search: document.getElementById('search').placeholder,
            groups: [...document.querySelectorAll('#eList .section-lbl')].map(l => l.textContent.trim()), row: document.querySelector('.group.match .entry').getAttribute('aria-label') }));
        ok(T('Englisch: Liste und Gerüst übersetzt'), enList.lang === 'en' && enList.search === 'Search' && /^For this page/.test(enList.groups[0]) && enList.groups[3] === 'Other entries (5)'
            && enList.row === 'Fill: Microsoft 365 Admin, admin@firma.de' && /New entry/.test(enList.body) && !/Einstellungen|Einträge|Neuer Eintrag/.test(enList.body), enList);
        await page.click('.group.match .entry >> nth=0 >> .entry-more'); await page.waitForTimeout(250);
        await page.click('#btnLoadFields'); await page.waitForTimeout(150);
        const enDetail = await page.evaluate(() => ({ text: document.getElementById('detailPanel').textContent.replace(/\s+/g, ' '), expires: document.getElementById('detailExpires').textContent, fav: document.getElementById('btnDetailFav').title }));
        ok(T('Englisch: Eintrag übersetzt, Datum in englischer Schreibweise'), /Fill on this page/.test(enDetail.text) && /Password is used 2 times/.test(enDetail.text) && /last used 12\/12\/2026/.test(enDetail.text)
            && /^31\/03\/2027/.test(enDetail.expires) && enDetail.fav === 'Remove favorite' && !/Kopieren|Zeigen|Ausfüllen|zuletzt/.test(enDetail.text), enDetail);
        await page.click('#btnDetailEdit'); await page.waitForTimeout(250);
        ok(T('Englisch: Formular übersetzt'), await page.evaluate(() => [...document.querySelectorAll('#newEntryPanel label.f-lbl')].map(l => l.textContent).join('|')) === 'Title|Folder|Username|Password|Addresses|2FA secret|Expiry date|Notes'
            && (await page.textContent('#btnLoadEditFields')) === 'Edit 2 custom fields' && (await page.textContent('#panelTitle')) === 'Edit entry');
        await page.click('#btnSaveNew'); await page.waitForTimeout(250);
        ok(T('Englisch: Meldung übersetzt'), (await toast()) === 'Entry updated', await toast());
        await collect();
        await open({ lang: 'en', locked: true });
        await page.click('#lockSubmit'); await page.waitForTimeout(80);
        ok(T('Englisch: Sperrschirm'), /Vault locked/.test(await page.textContent('#lockScreen')) && (await page.textContent('#lockMsg')) === 'Please enter your PIN.' && (await page.textContent('#hdStatusText')) === 'Locked');
        await collect();
        await open({ lang: 'en', status: { ok: false, reason: 'not_configured' }, noServer: true });
        ok(T('Englisch: Einrichtung'), /Connect to OpenNIT/.test(await page.textContent('#setupPanel')) && !/Adresse/.test(await page.textContent('#setupPanel')));
        await collect();
        await open({ lang: 'en', status: { ok: false, reason: 'network_error' }, offline: true });
        ok(T('Englisch: keine Verbindung'), /No connection to the server\./.test(await page.textContent('#listWrap')) && (await page.textContent('#btnRetry')) === 'Try again');
        await collect();
        ok(T('Englisch: kein Text ohne Übersetzung'), untranslated.length === 0, untranslated);
        await open({ uiLang: 'en-US', locked: true });
        ok(T('Englischer Browser ohne Einstellung: englisch'), /Vault locked/.test(await page.textContent('#lockScreen')) && await page.evaluate(() => document.documentElement.lang === 'en'));
        await open({ uiLang: 'en-US', lang: 'de', locked: true });
        ok(T('Englischer Browser, Einstellung Deutsch: deutsch'), /Tresor gesperrt/.test(await page.textContent('#lockScreen')) && await page.evaluate(() => document.documentElement.lang === 'de'));

        // 20 Gerüst der Seiten: Jeder feste Text trägt seinen Schlüssel, und der Schlüssel ist der deutsche Text.
        if (scheme === 'light') {
            const loose = await page.evaluate(async () => {
                const KEEP = ['OpenNIT', 'Vault', 'OpenNIT Vault', '2FA', 'Esc', 'PIN', 'Deutsch', 'English', 'https://opennit.example.de', 'chrome://extensions/shortcuts'];
                const norm = s => s.replace(/\s+/g, ' ').trim();
                const out = [];
                for (const f of ['popup.html', 'options.html', 'unlock.html', 'inpage.html']) {
                    const doc = new DOMParser().parseFromString(await (await fetch(f)).text(), 'text/html');
                    doc.querySelectorAll('[data-i18n]').forEach(el => {
                        const tmp = doc.createElement('div');
                        tmp.innerHTML = el.getAttribute('data-i18n');
                        if (!el.getAttribute('data-i18n') || norm(tmp.innerHTML) !== norm(el.innerHTML)) out.push(f + ': Schlüssel weicht vom Text ab: ' + norm(el.innerHTML));
                    });
                    for (const a of ['placeholder', 'title', 'aria-label', 'alt']) {
                        doc.querySelectorAll('[' + a + ']').forEach(el => {
                            const key = el.getAttribute('data-i18n-' + a);
                            if (key === null ? !KEEP.includes(el.getAttribute(a)) : key !== el.getAttribute(a)) out.push(f + ': ' + a + ' ohne passenden Schlüssel: ' + el.getAttribute(a));
                        });
                    }
                    const walker = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_TEXT);
                    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                        if (!n.parentElement || n.parentElement.closest('script,style,[data-i18n]')) continue;
                        if (/\p{L}{2,}/u.test(n.nodeValue) && !KEEP.includes(norm(n.nodeValue))) out.push(f + ': Text ohne Schlüssel: ' + norm(n.nodeValue));
                    }
                }
                return out;
            });
            ok('Seiten: jeder feste Text trägt seinen Schlüssel', loose.length === 0, loose);
        }

        // Daten vom Server werden nie zu Markup im Popup
        await open({ hostile: true });
        await page.waitForTimeout(300);
        const hostile = await page.evaluate(() => ({ rows: document.querySelectorAll('#eList .entry').length, injected: document.querySelectorAll('#pwn-id, #pwn-fav').length, icon: !!document.querySelector('#eList .entry[data-id="1"] .entry-icon img'), ones: document.querySelectorAll('#eList .entry[data-id="1"]').length, imgs: document.querySelectorAll('#eList img').length }));
        // Nur der Eintrag mit echtem Bild bekommt eines (er steht auch unter den Favoriten).
        ok(T('Serverdaten werden nicht zu Markup: Nummer und Bildtyp'), hostile.rows >= 7 && hostile.injected === 0 && hostile.icon && hostile.imgs === hostile.ones, hostile);

        ok(T('keine Seitenfehler'), errs.length === 0, errs);
        await ctx.close();
    }
    await browser.close();
    web.close();
    process.exit(t.finish() ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
