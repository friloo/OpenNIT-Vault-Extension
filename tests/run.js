'use strict';

/*
 * Startet alle Prüfungen nacheinander: Syntax und Manifest, Regeln und Typen,
 * Prüfungen ohne Browser, das Popup mit Attrappen, dann die echte Erweiterung
 * in Chromium.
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

// Jede Skriptdatei muss sich fehlerfrei einlesen lassen – auch in den Unterordnern.
// Module (mit import/export) prüft Node nur, wenn es sie als Modul liest.
function scripts(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? scripts(p) : (e.name.endsWith('.js') ? [p] : []);
    }).sort();
}
for (const f of scripts(EXT)) {
    const src = fs.readFileSync(f, 'utf8');
    const isModule = /^(import|export)\s/m.test(src);
    const r = isModule
        ? spawnSync(process.execPath, ['--check', '--input-type=module'], { input: src, encoding: 'utf8' })
        : spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    step('Syntax ' + path.relative(EXT, f), r.status === 0, r.status === 0 ? '' : r.stderr);
}
try {
    const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
    step('Manifest lesbar, Version ' + m.version, /^\d+\.\d+\.\d+$/.test(m.version));
} catch (e) { step('Manifest lesbar', false, String(e)); }

// Prüfungen des Quelltexts: Regeln (ESLint) und Typen (TypeScript über JSDoc).
const bin = name => path.join(__dirname, '..', 'node_modules', '.bin', name);
for (const [name, cmd, args] of [['ESLint', bin('eslint'), ['.']], ['Typprüfung', bin('tsc'), ['-p', 'jsconfig.json']]]) {
    const r = spawnSync(cmd, args, { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
    step(name, r.status === 0, r.status === 0 ? '' : (r.stdout + r.stderr).trim().split('\n').slice(0, 40).join('\n'));
}

for (const f of ['unit.test.mjs', 'popup.test.js', 'extension.test.js']) {
    const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
    step(f, r.status === 0);
}
process.exit(failed ? 1 : 0);
