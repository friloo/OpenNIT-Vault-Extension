'use strict';

/*
 * Gemeinsame Werkzeuge der Tests.
 *
 * Der Browser kommt von Playwright (`npx playwright install chromium`). Mit
 * CHROMIUM_PATH lässt sich ein anderes Chromium vorgeben.
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EXT_DIR = path.join(__dirname, '..', 'extension');
const EXT_NAME = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')).name;

function chromiumPath() {
    return process.env.CHROMIUM_PATH || chromium.executablePath();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Fragt `fn` ab, bis es etwas Wahres liefert oder die Zeit um ist. */
async function until(fn, ms = 6000, step = 100) {
    const end = Date.now() + ms;
    let last;
    for (;;) {
        try { last = await fn(); } catch (e) { last = undefined; }
        if (last || Date.now() > end) return last;
        await sleep(step);
    }
}

/** Sammelt benannte Prüfungen und beendet den Lauf mit passendem Status. */
function checks(title) {
    const list = [];
    return {
        ok(name, cond, extra) {
            list.push([name, !!cond]);
            // CHECKS_VERBOSE=1 nennt jede Prüfung – so zeigt sich, wo ein Lauf hängt.
            if (cond && process.env.CHECKS_VERBOSE) console.log('  ok      ' + name);
            if (!cond) console.log('  FEHLER  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
        },
        finish() {
            const failed = list.filter(r => !r[1]).length;
            console.log(`${title}: ${list.length - failed}/${list.length} Prüfungen ok`);
            return failed === 0;
        },
    };
}

/**
 * Startet Chromium mit der entpackten Erweiterung.
 *
 * `--host-resolver-rules` legt alle Namen unter `.test` auf den eigenen Rechner,
 * damit die Tests mit mehreren echten Hostnamen arbeiten können.
 *
 * Die Oberfläche des Browsers ist Deutsch, damit die Erweiterung mit der Einstellung
 * „Wie der Browser" deutsch erscheint – unabhängig davon, wie der Rechner eingestellt
 * ist. Unter Linux bestimmt das die Umgebung (LANGUAGE), sonst der Schalter --lang.
 *
 * @param {{args?: string[], lang?: string}} [opts]  weitere Schalter für Chromium, Sprache des Browsers
 * @return {Promise<{browser, ctx, extId:string, EXT:string, debugPort:string, close:Function}>}
 */
async function launchExtension(opts) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'onv-test-'));
    const lang = (opts && opts.lang) || 'de';
    const proc = spawn(chromiumPath(), [
        '--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
        '--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1', '--no-first-run', `--lang=${lang}`,
    ].concat((opts && opts.args) || [], ['about:blank']), { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { LANGUAGE: lang }) });
    const ws = await new Promise((res, rej) => {
        let buf = '';
        proc.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
        proc.on('exit', code => rej(new Error('Chromium beendet (' + code + '): ' + buf.slice(-600))));
        setTimeout(() => rej(new Error('Chromium meldet keinen DevTools-Endpunkt: ' + buf.slice(-600))), 30000);
    });
    const browser = await chromium.connectOverCDP(ws);
    const ctx = browser.contexts()[0];
    const bcdp = await browser.newBrowserCDPSession();
    // Chromium bringt eigene Erweiterungen mit: unsere ist die, die unlock.html ausliefert.
    const extId = await until(async () => {
        const { targetInfos } = await bcdp.send('Target.getTargets');
        const ids = targetInfos.filter(x => x.url.startsWith('chrome-extension://') && x.url.endsWith('/background.js')).map(x => new URL(x.url).host);
        for (const id of ids) {
            const p = await ctx.newPage();
            const ok = await p.goto(`chrome-extension://${id}/unlock.html`).then(r => !!r && r.ok(), () => false);
            await p.close();
            if (ok) return id;
        }
        return null;
    }, 20000, 300);
    if (!extId) { proc.kill(); throw new Error('Die Erweiterung wurde nicht geladen.'); }
    return {
        browser, ctx, extId, EXT: `chrome-extension://${extId}/`, debugPort: new URL(ws).port,
        async close() {
            try { await browser.close(); } catch (e) { /* ignore */ }
            proc.kill();
            try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
        },
    };
}

/**
 * Zugang zur Welt der Inhaltsskripte einer Seite oder eines Rahmens.
 *
 * Die Vorschlagsliste liegt in einem geschlossenen Shadow-DOM. Die Seite selbst
 * kommt nicht hinein – genau das wird geprüft. Die Tests lesen sie deshalb dort,
 * wo auch das Inhaltsskript läuft.
 *
 * @param ctx     Browser-Kontext
 * @param target  Seite oder Rahmen (Playwright)
 * @return {Promise<{eval:(expr:string)=>Promise<any>}>}
 */
async function contentWorld(ctx, target) {
    const session = await ctx.newCDPSession(target);
    const contexts = new Map();
    session.on('Runtime.executionContextCreated', e => contexts.set(e.context.id, e.context));
    session.on('Runtime.executionContextDestroyed', e => contexts.delete(e.executionContextId));
    session.on('Runtime.executionContextsCleared', () => contexts.clear());
    await session.send('Runtime.enable');
    await session.send('Page.enable');
    return {
        async eval(expression) {
            const { frameTree } = await session.send('Page.getFrameTree');
            const c = await until(() => [...contexts.values()].reverse().find(x =>
                x.name === EXT_NAME && x.auxData && x.auxData.frameId === frameTree.frame.id), 5000, 50);
            if (!c) throw new Error('Kein Inhaltsskript in ' + frameTree.frame.url);
            const r = await session.send('Runtime.evaluate', { expression, contextId: c.id, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
            return r.result.value;
        },
    };
}

/**
 * Beendet den Hintergrund-Worker, wie es der Browser nach 30 Sekunden Ruhe tut.
 * Er startet mit der nächsten Nachricht neu – ohne seine Variablen.
 *
 * @param b        Ergebnis von launchExtension()
 * @param extPage  eine geöffnete Seite der Erweiterung
 * @return {Promise<boolean>} true, wenn der Worker danach nicht mehr läuft
 */
async function stopWorker(b, extPage) {
    const s = await b.ctx.newCDPSession(extPage);
    await s.send('ServiceWorker.enable');
    await s.send('ServiceWorker.stopAllWorkers');
    await s.detach();
    const bcdp = await b.browser.newBrowserCDPSession();
    const gone = await until(async () => {
        const { targetInfos } = await bcdp.send('Target.getTargets');
        return !targetInfos.some(x => x.type === 'service_worker' && x.url === b.EXT + 'background.js');
    }, 5000, 100);
    await bcdp.detach();
    return !!gone;
}

/**
 * Liefert einen Ordner über einen lokalen Webserver aus. Die Seiten der Erweiterung
 * laden ihre Skripte als Module; das geht nicht von einer Datei-Adresse aus.
 * @param {string} dir
 * @return {Promise<{url: string, close: () => void}>}
 */
function serveDir(dir) {
    const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };
    const server = http.createServer((q, r) => {
        const rel = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/+/, '');
        const file = path.join(dir, rel);
        if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { r.writeHead(404); r.end(); return; }
        r.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
        r.end(fs.readFileSync(file));
    });
    return new Promise(res => server.listen(0, '127.0.0.1', () => res({ url: 'http://127.0.0.1:' + server.address().port + '/', close: () => server.close() })));
}

/**
 * Rahmen der Erweiterung auf einer Seite (Vorschlagsliste, Hinweis, Dialog, Meldung).
 * Die Seite selbst kommt nicht hinein – genau das wird geprüft. Die Tests lesen und
 * klicken deshalb im Rahmen, wie es ein Mensch mit Augen und Maus täte.
 * @param page  Seite (Playwright)
 * @param {string} kind  list | save | passkey-get | passkey-create | passkey-locked | toast
 * @param [parent]  nur Rahmen direkt unter diesem Rahmen
 */
async function vaultFrame(page, kind, parent) {
    for (const f of page.frames()) {
        if (!/^chrome-extension:\/\/[^/]+\/inpage\.html/.test(f.url())) continue;
        if (parent && f.parentFrame() !== parent) continue;
        const k = await f.evaluate(() => document.body && document.body.dataset.kind).catch(() => null);
        if (k === kind) return f;
    }
    return null;
}

module.exports = { chromium, chromiumPath, EXT_DIR, sleep, until, checks, launchExtension, contentWorld, stopWorker, serveDir, vaultFrame };
