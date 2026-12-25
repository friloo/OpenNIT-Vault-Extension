/*
 * Prüfungen ohne Browser: Zuordnung von Einträgen zu Seiten, Übersetzungen.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as U from '../extension/lib/urlmatch.js';
import en from '../extension/lang/en.js';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension');
let pass = 0, fail = 0;
function ok(name, cond, detail) {
    if (cond) { pass++; return; }
    fail++;
    console.log('  FEHLER  ' + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
}
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

// ── Öffentliche Endungen und registrierbare Domain ──
eq('Endung co.uk', U.publicSuffix('a.b.co.uk'), 'co.uk');
eq('Domain unter co.uk', U.registrable('a.b.co.uk'), 'b.co.uk');
eq('Domain unter github.io', U.registrable('foo.github.io'), 'foo.github.io');
eq('github.io selbst ist keine Domain', U.registrable('github.io'), '');
eq('Domain unter .de', U.registrable('login.firma.de'), 'firma.de');
eq('Platzhalter-Regel (*.ck)', U.registrable('a.b.c.ck'), 'b.c.ck');
eq('Ausnahme-Regel (!www.ck)', U.registrable('www.ck'), 'www.ck');
eq('Unbekannte Endung', U.registrable('portal.test'), 'portal.test');
eq('Einzelner Name', U.registrable('intranet'), '');
eq('IP-Adresse', U.registrable('127.0.0.1'), '127.0.0.1');

// ── Abgleich ──
eq('Eintrag der Domain passt auf Unterseiten', U.matches('https://firma.de', 'https://app.firma.de/x'), true);
eq('Eintrag einer Unterseite passt nicht auf die Domain', U.matches('https://vpn.firma.de', 'https://firma.de/'), false);
eq('Öffentliche Endung als Eintrag passt nirgends (github.io)', U.matches('github.io', 'https://evil.github.io/'), false);
eq('Öffentliche Endung als Eintrag passt nirgends (co.uk)', U.matches('co.uk', 'https://bank.co.uk/'), false);
eq('Genauer Host: keine Unterseiten', U.matches('https://firma.de', 'https://app.firma.de/', 'host'), false);
eq('Genauer Host: derselbe Host', U.matches('https://firma.de', 'https://firma.de/x', 'host'), true);
eq('Ganze Domain: Geschwister passen', U.matches('https://login.firma.de', 'https://app.firma.de/', 'domain'), true);
eq('Ganze Domain: nicht über eine öffentliche Endung hinweg', U.matches('https://a.github.io', 'https://b.github.io/', 'domain'), false);
eq('Nie: passt nie', U.matches('https://firma.de', 'https://firma.de/', 'never'), false);
eq('IP-Adresse: Port spielt keine Rolle', U.matches('http://10.0.0.1:8080', 'http://10.0.0.1/'), true);
eq('www zählt nicht', U.matches('https://www.firma.de', 'https://firma.de/'), true);
eq('Mehrere Adressen im Eintrag', U.matches('https://a.de\nhttps://b.de', 'https://b.de/'), true);
eq('Ähnlicher Name ist kein Treffer', U.matches('https://firma.de', 'https://boesefirma.de/'), false);
eq('Keine Seite, kein Treffer', U.matches('https://firma.de', 'chrome://newtab/'), false);

// ── Unverschlüsselte Seite bei verschlüsseltem Eintrag ──
eq('https-Eintrag auf http-Seite', U.schemeDowngrade('https://firma.de', 'http://firma.de/'), true);
eq('Eintrag ohne Schema im Internet: https gilt als gemeint', U.schemeDowngrade('firma.de', 'http://firma.de/'), true);
eq('Eintrag ohne Schema im eigenen Netz: keine Warnung', [U.schemeDowngrade('192.168.1.1', 'http://192.168.1.1/'), U.schemeDowngrade('nas', 'http://nas/'), U.schemeDowngrade('drucker.lan', 'http://drucker.lan/'), U.schemeDowngrade('fritz.box', 'http://fritz.box/')], [false, false, false, false]);
eq('https-Eintrag im eigenen Netz warnt weiterhin', U.schemeDowngrade('https://nas.lan', 'http://nas.lan/'), true);
eq('Private IPv6-Adressen: nur die echten Bereiche', ['[fe80::1]', '[fd12:3456::1]', '[fe8::1]', '[fc::1]', '[2001:db8::1]'].map(h => U.isPrivateHost(h)), [true, true, false, false, false]);
// Kundenbereiche unter der Domain eines Anbieters gehören nicht zu dessen Eintrag
eq('Unterdomain jenseits einer öffentlichen Endung passt nicht', [U.matches('linode.com', 'https://evil.members.linode.com/'), U.matches('windows.net', 'https://evil.blob.core.windows.net/'), U.matches('linode.com', 'https://login.linode.com/')], [false, false, true]);
eq('Passkey: Relying Party jenseits einer öffentlichen Endung', [U.rpAllowed('linode.com', 'evil.members.linode.com'), U.rpAllowed('linode.com', 'login.linode.com')], [false, true]);
eq('Passkey: IP-Adresse steht nur für sich', [U.rpAllowed('0.0.1', '10.0.0.1'), U.rpAllowed('10.0.0.1', '10.0.0.1')], [false, true]);
eq('Punkt am Ende meint denselben Host', [U.host('https://firma.de./x'), U.matches('co.uk.', 'https://bank.co.uk./'), U.rpAllowed('firma.de.', 'app.firma.de')], ['firma.de', false, true]);
eq('Eintrag nennt auch http', U.schemeDowngrade('https://firma.de\nhttp://firma.de', 'http://firma.de/'), false);
eq('Eigener Rechner', U.schemeDowngrade('https://localhost', 'http://localhost:3000/'), false);
eq('https bleibt https', U.schemeDowngrade('https://firma.de', 'https://firma.de/'), false);

// ── Passkeys: für welche Adresse darf eine Seite fragen ──
eq('Passkey: eigene Domain', U.rpAllowed('firma.de', 'login.firma.de'), true);
eq('Passkey: öffentliche Endung co.uk', U.rpAllowed('co.uk', 'bank.co.uk'), false);
eq('Passkey: öffentliche Endung github.io', U.rpAllowed('github.io', 'x.github.io'), false);
eq('Passkey: eigener Host unter github.io', U.rpAllowed('x.github.io', 'x.github.io'), true);
eq('Passkey: Endung com', U.rpAllowed('com', 'firma.com'), false);
eq('Passkey: IP-Adresse', U.rpAllowed('127.0.0.1', '127.0.0.1'), true);
eq('Passkey: fremde Domain', U.rpAllowed('bank.de', 'firma.de'), false);

// ── Übersetzungen: Jeder Text, den der Code übersetzt, hat eine englische Fassung ──
function files(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? files(p) : [p];
    });
}
const used = new Map();
const note = (key, file) => { if (!used.has(key)) used.set(key, path.relative(EXT, file)); };
const unquote = s => s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');
for (const f of files(EXT)) {
    if (f.includes(path.sep + 'lang' + path.sep) || f.endsWith('psl-data.js')) continue;
    const src = fs.readFileSync(f, 'utf8');
    if (f.endsWith('.js')) {
        for (const m of src.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) note(unquote(m[1]), f);
        for (const m of src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) note(unquote(m[1]), f);
        for (const m of src.matchAll(/\bt\(\s*`((?:[^`\\$]|\\.)*)`/g)) note(unquote(m[1]), f);
    } else if (f.endsWith('.html')) {
        for (const m of src.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]*)"/g)) note(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), f);
    }
}
const missing = [...used.keys()].filter(k => typeof en[k] !== 'string' || !en[k]);
ok('Englisch: alle ' + used.size + ' Texte übersetzt', missing.length === 0, missing.slice(0, 12).map(k => k + '  [' + used.get(k) + ']'));
const unused = Object.keys(en).filter(k => !used.has(k));
ok('Englisch: keine verwaisten Einträge', unused.length === 0, unused.slice(0, 12));
const vars = s => (s.match(/\{[a-zA-Z]+\}/g) || []).sort().join();
const badVars = Object.keys(en).filter(k => vars(k) !== vars(en[k]));
ok('Englisch: Platzhalter stimmen überein', badVars.length === 0, badVars.slice(0, 12));
for (const lang of ['de', 'en']) {
    const m = JSON.parse(fs.readFileSync(path.join(EXT, '_locales', lang, 'messages.json'), 'utf8'));
    ok('Manifest-Texte ' + lang, ['description', 'cmdFill'].every(k => m[k] && typeof m[k].message === 'string' && m[k].message.length > 0), Object.keys(m));
}

console.log('Ohne Browser: ' + pass + '/' + (pass + fail) + ' Prüfungen ok');
process.exit(fail ? 1 : 0);
