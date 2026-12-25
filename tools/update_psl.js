'use strict';

/*
 * Schreibt extension/lib/psl-data.js aus der Public Suffix List.
 *
 * Quelle ist das npm-Paket `psl` (devDependency), das die Liste von
 * publicsuffix.org mitbringt. Aktualisieren: `npm update psl && npm run psl`.
 * Namen mit Umlauten und anderen Schriften werden in die ASCII-Form (Punycode)
 * gebracht, denn so liefert der Browser die Hostnamen.
 */
const fs = require('fs');
const path = require('path');
const { domainToASCII } = require('url');

(async () => {
    const mod = await import('psl/data/rules.js').catch(() => import(path.join(__dirname, '..', 'node_modules', 'psl', 'data', 'rules.js')));
    const raw = mod.default;
    const out = new Set();
    for (const rule of raw) {
        const m = /^(!|\*\.)?(.+)$/.exec(String(rule).trim().toLowerCase());
        if (!m) continue;
        const ascii = domainToASCII(m[2]);
        if (!ascii || /[^a-z0-9.-]/.test(ascii)) continue;
        out.add((m[1] || '') + ascii);
    }
    const list = Array.from(out).sort();
    const version = require(path.join(__dirname, '..', 'node_modules', 'psl', 'package.json')).version;
    const file = path.join(__dirname, '..', 'extension', 'lib', 'psl-data.js');
    fs.writeFileSync(file,
        '// Erzeugt von tools/update_psl.js aus der Public Suffix List (publicsuffix.org,\n'
        + '// Mozilla Public License 2.0), entnommen dem npm-Paket psl ' + version + '. Nicht von Hand ändern.\n'
        + '// ' + list.length + ' Regeln: "name" Endung, "*.name" alle Namen darunter, "!name" Ausnahme davon.\n'
        + 'export default ' + JSON.stringify(list.join('|')) + ';\n');
    console.log('Geschrieben: ' + path.relative(process.cwd(), file) + ' (' + list.length + ' Regeln, psl ' + version + ')');
})();
