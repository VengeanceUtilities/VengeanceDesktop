'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function importedAudioId(filePath) {
  const normalizedPath = path.resolve(String(filePath));
  return 'local_' + crypto.createHash('sha256').update(normalizedPath).digest('hex').slice(0, 32);
}

function collectAudioFiles(selectedPaths, allowedExtensions) {
  const sources = new Set();
  const addAudioFile = (filePath) => {
    try {
      if (!allowedExtensions.has(path.extname(filePath).toLowerCase()) || !fs.statSync(filePath).isFile()) return;
      sources.add(fs.realpathSync(filePath));
    } catch (_) {}
  };
  const scanDirectory = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) scanDirectory(fullPath);
      else if (entry.isFile()) addAudioFile(fullPath);
    }
  };
  for (const selectedPath of selectedPaths || []) {
    try {
      if (fs.statSync(selectedPath).isDirectory()) scanDirectory(selectedPath);
      else addAudioFile(selectedPath);
    } catch (_) {}
  }
  return [...sources];
}

module.exports = { importedAudioId, collectAudioFiles };
