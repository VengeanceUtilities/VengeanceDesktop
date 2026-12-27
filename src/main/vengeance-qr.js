'use strict';

// Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..8)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Level M specifications for Versions 1..8
const VERSION_M = [
  null,
  { total: 26,  ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0,  align: [] },
  { total: 44,  ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0,  align: [6, 18] },
  { total: 70,  ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0,  align: [6, 22] },
  { total: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0,  align: [6, 26] },
  { total: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0,  align: [6, 30] },
  { total: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0,  align: [6, 34] },
  { total: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0,  align: [6, 22, 38] },
  { total: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] }
];

function encodeCodewords(textBytes) {
  let ver = -1;
  for (let v = 1; v <= 8; v++) {
    const spec = VERSION_M[v];
    const dataCap = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
    const neededBits = 4 + 8 + textBytes.length * 8 + 4;
    if (Math.ceil(neededBits / 8) <= dataCap) {
      ver = v;
      break;
    }
  }
  if (ver === -1) return null;

  const spec = VERSION_M[ver];
  const dataCap = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(textBytes.length, 8); // Char count (8 bits for V1..V9)
  for (const b of textBytes) pushBits(b, 8);

  const maxBits = dataCap * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataCap);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b];
    codewords[idx++] = v;
  }
  const padBytes = [0xEC, 0x11];
  let padIdx = 0;
  while (idx < dataCap) {
    codewords[idx++] = padBytes[padIdx % 2];
    padIdx++;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const blk = codewords.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const blk = codewords.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, spec.ecPerBlock));
  }

  const out = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) if (i < ec.length) out.push(ec[i]);
  }

  return { ver, spec, bytes: out };
}

function createMatrix(size) {
  const mods = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));
  const setMod = (r, c, dark, isFunc) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mods[r][c] = dark ? 1 : 0;
    if (isFunc) reserved[r][c] = 1;
  };
  return { mods, reserved, setMod, size };
}

function placeFinder(ctx, top, left) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || cc < 0 || rr >= ctx.size || cc >= ctx.size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6);
      const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      ctx.setMod(rr, cc, inOuter || inInner, true);
    }
  }
}

function placeAlignment(ctx, cr, cc) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      ctx.setMod(cr + r, cc + c, dark, true);
    }
  }
}

function computeFormatBits(maskPattern) {
  // ECC Level M = 00 -> 5-bit data = (00 << 3) | maskPattern
  const data = (0 << 3) | (maskPattern & 7);
  let rem = data << 10;
  const gen = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= gen << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatInfo(ctx, maskPattern) {
  const fmt = computeFormatBits(maskPattern);
  const s = ctx.size;
  for (let i = 0; i < 15; i++) {
    const bit = ((fmt >> i) & 1) === 1;
    if (i < 6) ctx.setMod(i, 8, bit, true);
    else if (i < 8) ctx.setMod(i + 1, 8, bit, true);
    else ctx.setMod(s - 15 + i, 8, bit, true);

    if (i < 8) ctx.setMod(8, s - i - 1, bit, true);
    else if (i < 9) ctx.setMod(8, 15 - i, bit, true);
    else ctx.setMod(8, 14 - i, bit, true);
  }
  ctx.setMod(s - 8, 8, true, true); // Dark module
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
    default: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
  }
}

function penaltyScore(mods, size) {
  let score = 0;
  // Rule 1: runs of 5+
  for (let r = 0; r < size; r++) {
    let runColor = -1, runLen = 0;
    for (let c = 0; c < size; c++) {
      if (mods[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = mods[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = -1, runLen = 0;
    for (let r = 0; r < size; r++) {
      if (mods[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = mods[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mods[r][c];
      if (v === mods[r][c + 1] && v === mods[r + 1][c] && v === mods[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (mods[r][c] === 1) dark++;
  }
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

function encodeQrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const encoded = encodeCodewords(bytes);
  if (!encoded) return null;

  const { ver, spec, bytes: codewords } = encoded;
  const size = ver * 4 + 17;
  const base = createMatrix(size);

  placeFinder(base, 0, 0);
  placeFinder(base, size - 7, 0);
  placeFinder(base, 0, size - 7);

  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0;
    if (!base.reserved[6][i]) base.setMod(6, i, bit, true);
    if (!base.reserved[i][6]) base.setMod(i, 6, bit, true);
  }

  for (const r of spec.align) {
    for (const c of spec.align) {
      if (base.reserved[r][c]) continue;
      placeAlignment(base, r, c);
    }
  }

  // Reserve version & format areas before data placement
  writeFormatInfo(base, 0);
  if (ver >= 7) {
    // Version 7 & 8 format/version blocks (18-bit BCH)
    let rem = ver << 12;
    const gen = 0x1F25;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= gen << (i - 12);
    }
    const vBits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      base.setMod(a, b, bit, true);
      base.setMod(b, a, bit, true);
    }
  }

  // Place codeword bits in zigzag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let dir = -1;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = dir === -1 ? size - 1 - step : step;
      for (let colOff = 0; colOff < 2; colOff++) {
        const c = right - colOff;
        if (base.reserved[r][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          bit = ((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        base.mods[r][c] = bit ? 1 : 0;
      }
    }
    dir = -dir;
  }

  let bestScore = Infinity;
  let bestMods = null;
  for (let mask = 0; mask < 8; mask++) {
    const clone = createMatrix(size);
    for (let r = 0; r < size; r++) {
      clone.mods[r].set(base.mods[r]);
      clone.reserved[r].set(base.reserved[r]);
    }
    writeFormatInfo(clone, mask);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!clone.reserved[r][c] && maskCondition(mask, r, c)) {
          clone.mods[r][c] ^= 1;
        }
      }
    }
    const sc = penaltyScore(clone.mods, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMods = clone.mods.map(row => Array.from(row));
    }
  }

  return {
    version: ver,
    size,
    matrix: bestMods
  };
}

module.exports = { encodeQrMatrix };
