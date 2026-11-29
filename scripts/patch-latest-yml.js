#!/usr/bin/env node
/**
 * Berechnet sha512 + size in dist/latest.yml neu.
 *
 * Noetig, wenn der Installer NACH dem Build veraendert wird - z. B. weil er
 * bei SignPath/anderen Diensten nachtraeglich signiert wurde. Ohne diesen
 * Schritt verweigert electron-updater den Download (Hash-Mismatch).
 *
 * Aufruf: node scripts/patch-latest-yml.js [pfad/zu/dist]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const distDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist'));
const ymlPath = path.join(distDir, 'latest.yml');

if (!fs.existsSync(ymlPath)) {
  console.error('latest.yml nicht gefunden: ' + ymlPath);
  process.exit(1);
}

let yml = fs.readFileSync(ymlPath, 'utf8');
const pathMatch = yml.match(/^path:\s*(.+)$/m);
if (!pathMatch) {
  console.error('Kein path:-Eintrag in latest.yml.');
  process.exit(1);
}

const installerName = pathMatch[1].trim();
const installerPath = path.join(distDir, installerName);
if (!fs.existsSync(installerPath)) {
  console.error('Installer fehlt: ' + installerPath);
  process.exit(1);
}

const data = fs.readFileSync(installerPath);
const sha512 = crypto.createHash('sha512').update(data).digest('base64');
const size = data.length;

const declared = (yml.match(/^sha512:\s*(.+)$/m) || [])[1];
const declaredSize = parseInt((yml.match(/^\s*size:\s*(\d+)$/m) || [])[1] || '0', 10);

if (declared && declared.trim() === sha512 && declaredSize === size) {
  console.log('latest.yml ist bereits aktuell (' + size + ' Bytes).');
  process.exit(0);
}

fs.writeFileSync(ymlPath + '.bak', yml);
yml = yml.replace(/^sha512:\s*.+$/gm, 'sha512: ' + sha512);
yml = yml.replace(/^(\s+sha512:\s*).+$/gm, '$1' + sha512);
yml = yml.replace(/^(\s*size:\s*)\d+$/gm, '$1' + size);
fs.writeFileSync(ymlPath, yml);

console.log('latest.yml aktualisiert: ' + installerName);
console.log('  size  : ' + size);
console.log('  sha512: ' + sha512.slice(0, 24) + '...');
console.log('Backup : latest.yml.bak');
console.log('Hinweis: die .blockmap passt nach dem Signieren nicht mehr - Updates laden dann voll statt differenziell.');