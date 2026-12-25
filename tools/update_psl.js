'use strict';

/*
 * Schreibt extension/lib/psl-data.js aus der Public Suffix List.
 *
 * Quelle ist die Liste selbst, als Datei übergeben:
 *
 *   curl -o psl.dat https://publicsuffix.org/list/public_suffix_list.dat
 *   node tools/update_psl.js psl.dat
 *
 * Ohne Datei dient das npm-Paket `psl` (devDependency) als Quelle. Es erscheint nur
 * selten neu; die Liste selbst ändert sich laufend. Vor jeder Version lohnt der Abruf.
 * Namen mit Umlauten und anderen Schriften werden in die ASCII-Form (Punycode)
 * gebracht, denn so liefert der Browser die Hostnamen.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { domainToASCII } = require('url');

(async () => {
    let raw, source;
    const given = process.argv[2];
    if (given) {
        // Eine Regel je Zeile; Kommentare beginnen mit //, alles nach dem ersten Leerzeichen zählt nicht.
        const text = fs.readFileSync(given, 'utf8');
        raw = text.split('\n').map(l => l.trim().split(/\s/)[0]).filter(l => l && !l.startsWith('//'));
        if (raw.length < 5000 || !text.includes('===BEGIN ICANN DOMAINS===')) { console.error('Das ist nicht die Public Suffix List: ' + given); process.exit(1); }
        source = 'Stand ' + new Date().toISOString().slice(0, 10) + ', SHA-256 der Liste ' + crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
    } else {
        const mod = await import('psl/data/rules.js').catch(() => import(path.join(__dirname, '..', 'node_modules', 'psl', 'data', 'rules.js')));
        raw = mod.default;
        source = 'entnommen dem npm-Paket psl ' + require(path.join(__dirname, '..', 'node_modules', 'psl', 'package.json')).version;
    }
    const out = new Set();
    for (const rule of raw) {
        const m = /^(!|\*\.)?(.+)$/.exec(String(rule).trim().toLowerCase());
        if (!m) continue;
        const ascii = domainToASCII(m[2]);
        if (!ascii || /[^a-z0-9.-]/.test(ascii)) continue;
        out.add((m[1] || '') + ascii);
    }
    const list = Array.from(out).sort();
    const file = path.join(__dirname, '..', 'extension', 'lib', 'psl-data.js');
    fs.writeFileSync(file,
        '// Erzeugt von tools/update_psl.js aus der Public Suffix List (publicsuffix.org,\n'
        + '// Mozilla Public License 2.0), ' + source + '. Nicht von Hand ändern.\n'
        + '// ' + list.length + ' Regeln: "name" Endung, "*.name" alle Namen darunter, "!name" Ausnahme davon.\n'
        + 'export default ' + JSON.stringify(list.join('|')) + ';\n');
    console.log('Geschrieben: ' + path.relative(process.cwd(), file) + ' (' + list.length + ' Regeln, ' + source + ')');
})();
