'use strict';
/*
 * Gibt den Abschnitt einer Version aus CHANGELOG.md aus – als Text für die
 * Veröffentlichung auf GitHub.
 *
 *   node tools/release_notes.js 2.10.0
 *
 * Bricht mit Fehler ab, wenn die Version im Änderungsprotokoll fehlt oder nicht
 * zur Version im Manifest passt. So entsteht keine Veröffentlichung ohne Notizen.
 */
const fs = require('fs');
const path = require('path');

const version = String(process.argv[2] || '').replace(/^v/, '');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) { console.error('Aufruf: node tools/release_notes.js <Version>'); process.exit(2); }
if (manifest.version !== version) { console.error(`Version ${version} passt nicht zum Manifest (${manifest.version}).`); process.exit(1); }

const lines = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').split('\n');
const start = lines.findIndex(l => l.startsWith('## [' + version + ']'));
if (start < 0) { console.error(`CHANGELOG.md hat keinen Abschnitt für ${version}.`); process.exit(1); }
let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
if (end < 0) end = lines.findIndex((l, i) => i > start && /^\[[^\]]+\]:\s/.test(l));
if (end < 0) end = lines.length;
const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) { console.error(`Der Abschnitt für ${version} ist leer.`); process.exit(1); }
process.stdout.write(body + '\n');
