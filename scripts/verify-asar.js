'use strict';

// Prueft, ob der Inhalt der gebauten app.asar zu den Hashwerten im Header passt.
// Hintergrund: Wird waehrend `electron-builder` noch eine Datei im Quellbaum
// geaendert (Editor-Save, laufende App schreibt storage.json), verschiebt sich
// der Asar-Body und die installierte App startet mit SyntaxError im Main-Prozess.

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const asarPath = process.argv[2] || path.join(__dirname, '..', 'dist', 'win-unpacked', 'resources', 'app.asar');

if (!fs.existsSync(asarPath)) {
  console.error('app.asar nicht gefunden: ' + asarPath);
  process.exit(1);
}

const buf = fs.readFileSync(asarPath);
const headerSize = buf.readUInt32LE(12);
const headerBytes = buf.slice(16, 16 + headerSize);
let header;
try {
  header = JSON.parse(headerBytes.slice(0, headerBytes.lastIndexOf(0x7d) + 1).toString('utf8'));
} catch (e) {
  console.error('Asar-Header nicht lesbar: ' + e.message);
  process.exit(1);
}

// Der JSON-Header wird auf 4 Byte aufgefuellt, der Body beginnt danach.
// (+1 waere nur bei JSON-Laenge % 4 === 3 richtig und bricht auf anderen Builds.)
const bodyStart = 16 + Math.ceil(headerSize / 4) * 4;
const entries = [];
(function walk(node, prefix) {
  for (const [name, info] of Object.entries(node.files || {})) {
    const full = prefix ? prefix + '/' + name : name;
    if (info.files) walk(info, full);
    else if (!info.unpacked) entries.push({ path: full, size: info.size, offset: Number(info.offset || 0), hash: info.integrity && info.integrity.hash });
  }
})(header, '');

const broken = [];
for (const entry of entries) {
  if (!entry.hash) continue;
  const start = bodyStart + entry.offset;
  const actual = crypto.createHash('sha256').update(buf.slice(start, start + entry.size)).digest('hex');
  if (actual !== entry.hash) broken.push(entry.path);
}

if (broken.length) {
  console.error('Asar beschaedigt: ' + broken.length + '/' + entries.length + ' Dateien passen nicht zum Header.');
  broken.slice(0, 20).forEach((p) => console.error('  - ' + p));
  console.error('Build wiederholen, ohne waehrenddessen Dateien zu aendern oder die App laufen zu lassen.');
  process.exit(1);
}

console.log('Asar ok: ' + entries.length + ' Dateien, alle Hashes stimmen (' + path.basename(asarPath) + ').');