'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function importedAudioId(filePath) {
  const normalizedPath = path.resolve(String(filePath));
  return 'local_' + crypto.createHash('sha256').update(normalizedPath).digest('hex').slice(0, 32);
}

async function collectAudioFiles(selectedPaths, allowedExtensions) {
  const sources = new Set();
  const addAudioFile = async (filePath) => {
    try {
      if (!allowedExtensions.has(path.extname(filePath).toLowerCase())) return;
      const st = await fs.promises.stat(filePath);
      if (!st.isFile()) return;
      sources.add(await fs.promises.realpath(filePath));
    } catch (_) {}
  };
  const scanDirectory = async (dir) => {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanDirectory(fullPath);
      } else if (entry.isFile()) {
        await addAudioFile(fullPath);
      } else if (entry.isSymbolicLink()) {
        try {
          const st = await fs.promises.stat(fullPath);
          if (st.isDirectory()) await scanDirectory(fullPath);
          else if (st.isFile()) await addAudioFile(fullPath);
        } catch (_) {}
      }
    }
  };
  for (const selectedPath of selectedPaths || []) {
    try {
      const st = await fs.promises.stat(selectedPath);
      if (st.isDirectory()) await scanDirectory(selectedPath);
      else await addAudioFile(selectedPath);
    } catch (_) {}
  }
  return [...sources];
}

module.exports = { importedAudioId, collectAudioFiles };
