'use strict';

/*
 * Startet alle Prüfungen nacheinander: Syntax und Manifest, das Popup mit
 * Attrappen, dann die echte Erweiterung in Chromium.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..', 'extension');
let failed = false;
const step = (name, ok, detail) => {
    console.log((ok ? 'ok      ' : 'FEHLER  ') + name + (detail ? '\n' + detail : ''));
    if (!ok) failed = true;
};

// Jede Skriptdatei muss sich fehlerfrei einlesen lassen.
for (const f of fs.readdirSync(EXT).filter(f => f.endsWith('.js')).sort()) {
    const r = spawnSync(process.execPath, ['--check', path.join(EXT, f)], { encoding: 'utf8' });
    step('Syntax ' + f, r.status === 0, r.status === 0 ? '' : r.stderr);
}
try {
    const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
    step('Manifest lesbar, Version ' + m.version, /^\d+\.\d+\.\d+$/.test(m.version));
} catch (e) { step('Manifest lesbar', false, String(e)); }

for (const f of ['popup.test.js', 'extension.test.js']) {
    const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
    step(f, r.status === 0);
}
process.exit(failed ? 1 : 0);
