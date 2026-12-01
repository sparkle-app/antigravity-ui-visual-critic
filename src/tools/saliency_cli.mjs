#!/usr/bin/env node
/**
 * UI Visual Saliency Analyzer CLI (v7 — zero-dependency Node.js port of saliency.html)
 *
 * Usage:
 *   node saliency_cli.mjs <input.png> [output_overlay.png] [--no-prior] [--opacity=62] [--cutoff=36]
 *
 * Outputs:
 *   - Writes annotated heatmap + gaze path + numbered anchor overlay PNG to [output_overlay.png]
 *   - Prints the exact SALIENCY_REPORT text to stdout
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';

const ANCHOR_THRESHOLD = 0.48;
const SECONDARY_THRESHOLD = 0.36;
const STANDARD_CUTOFF = 0.36;
const HOT_THRESHOLD = 0.62;
const MAX_DRAWN_ANCHORS = 8;
const MAX_SECONDARY_ZONES = 4;

// ---------- Minimal Zero-Dependency PNG Decoder & Encoder ----------

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function decodePng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Input file is not a valid PNG image.');
  }
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idatChunks = [];
  let pos = 8;

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);
    pos = dataEnd + 4;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!width || !height || width > 16384 || height > 16384) {
    throw new Error(`Unsupported PNG dimensions: ${width}x${height}`);
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth} (expected 8-bit)`);
  }
  if (interlace !== 0) {
    throw new Error('Interlaced (Adam7) PNGs are not supported.');
  }

  const chMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = chMap[colorType];
  if (!bpp) throw new Error(`Unsupported PNG color type: ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) {
    throw new Error('Truncated PNG IDAT stream.');
  }

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstOff - stride + x - bpp] : 0;
      const v = raw[srcOff + x];
      let out = v;
      if (f === 1) out = (v + a) & 0xff;
      else if (f === 2) out = (v + b) & 0xff;
      else if (f === 3) out = (v + ((a + b) >>> 1)) & 0xff;
      else if (f === 4) out = (v + paeth(a, b, c)) & 0xff;
      recon[dstOff + x] = out;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  if (colorType === 6) {
    rgba.set(recon);
  } else if (colorType === 2) {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, j = 0; i < recon.length; i++, j += 4) {
      const g = recon[i];
      rgba[j] = g; rgba[j + 1] = g; rgba[j + 2] = g; rgba[j + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, j = 0; i < recon.length; i += 2, j += 4) {
      const g = recon[i];
      rgba[j] = g; rgba[j + 1] = g; rgba[j + 2] = g; rgba[j + 3] = recon[i + 1];
    }
  } else if (colorType === 3) {
    if (!palette) throw new Error('Indexed PNG missing PLTE chunk.');
    for (let i = 0, j = 0; i < recon.length; i++, j += 4) {
      const idx = recon[i];
      rgba[j] = palette[idx * 3] || 0;
      rgba[j + 1] = palette[idx * 3 + 1] || 0;
      rgba[j + 2] = palette[idx * 3 + 2] || 0;
      rgba[j + 3] = (trns && idx < trns.length) ? trns[idx] : 255;
    }
  }

  return { width, height, data: rgba };
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    const src = y * stride;
    raw[dst] = 1; // Sub filter for fast, compact PNGs
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[src + x - 4] : 0;
      raw[dst + 1 + x] = (rgba[src + x] - left) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

// Area-averaged (box filter) downscale — closely matches Chromium's high-quality drawImage downscale
function downscaleArea(srcRgba, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return Uint8ClampedArray.from(srcRgba);
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = Math.min(srcH, (dy + 1) * scaleY);
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcH - 1, Math.floor(sy1 - 1e-6));

    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = Math.min(srcW, (dx + 1) * scaleX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcW - 1, Math.floor(sx1 - 1e-6));

      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        const rowOff = sy * srcW * 4;
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const wt = wx * wy;
          const p = rowOff + sx * 4;
          r += srcRgba[p] * wt;
          g += srcRgba[p + 1] * wt;
          b += srcRgba[p + 2] * wt;
          a += srcRgba[p + 3] * wt;
          wSum += wt;
        }
      }
      const q = (dy * dstW + dx) * 4;
      if (wSum > 0) {
        dst[q] = Math.round(r / wSum);
        dst[q + 1] = Math.round(g / wSum);
        dst[q + 2] = Math.round(b / wSum);
        dst[q + 3] = Math.round(a / wSum);
      }
    }
  }
  return dst;
}

// ---------- Exact Saliency Math (1:1 port of saliency.html v7) ----------

function makeGaussianKernel(sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  const s2 = 2 * sigma * sigma;
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / s2);
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < size; i++) kernel[i] /= sum;
  return { kernel, radius };
}

function gaussianBlur(src, w, h, sigma) {
  const { kernel, radius } = makeGaussianKernel(sigma);
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx >= w) sx = w - 1;
        acc += src[row + sx] * kernel[k + radius];
      }
      tmp[row + x] = acc;
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sy = y + k;
        if (sy < 0) sy = 0;
        else if (sy >= h) sy = h - 1;
        acc += tmp[sy * w + x] * kernel[k + radius];
      }
      dst[y * w + x] = acc;
    }
  }
  return dst;
}

function percentile(arr, p) {
  const sorted = Float32Array.from(arr).sort();
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function normCompress(arr, pLo, pHi, gamma) {
  const mn = percentile(arr, pLo);
  const mx = percentile(arr, pHi);
  const span = mx - mn;
  const out = new Float32Array(arr.length);
  if (span < 1e-6) return out;
  for (let i = 0; i < arr.length; i++) {
    let v = (arr[i] - mn) / span;
    if (v < 0) v = 0;
    else if (v > 1) v = 1;
    out[i] = Math.pow(v, gamma);
  }
  return out;
}

function roundPercentTriple(bands, total) {
  if (!total || total <= 1e-9) return [0, 0, 0];
  const exact = bands.map((v) => (v / total) * 100);
  const floors = exact.map(Math.floor);
  const remainder = 100 - (floors[0] + floors[1] + floors[2]);
  const order = [0, 1, 2].sort((a, b) => (exact[b] - floors[b]) - (exact[a] - floors[a]));
  for (let i = 0; i < remainder; i++) floors[order[i]]++;
  return floors;
}

function zoneName(xPct, yPct) {
  const v = yPct < 33.3 ? 'верхняя' : (yPct < 66.6 ? 'средняя' : 'нижняя');
  const h = xPct < 33.3 ? 'левая' : (xPct < 66.6 ? 'центральная' : 'правая');
  if (v === 'средняя' && h === 'центральная') return 'центр экрана';
  return `${v} ${h} зона`;
}

function computeSaliency(img, usePrior = true) {
  const t0 = performance.now();
  const maxDim = 400;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round(img.width * scale));
  const h = Math.max(32, Math.round(img.height * scale));
  const n = w * h;

  const rgba = downscaleArea(img.data, img.width, img.height, w, h);

  const L = new Float32Array(n);
  const RG = new Float32Array(n);
  const BY = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    L[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    RG[i] = r - g;
    BY[i] = b - 0.5 * (r + g);
  }

  // 1. 2D Structure Tensor (lambda_min)
  const gxxRaw = new Float32Array(n);
  const gyyRaw = new Float32Array(n);
  const gxyRaw = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const gx =
        -L[idx - w - 1] + L[idx - w + 1]
        - 2 * L[idx - 1] + 2 * L[idx + 1]
        - L[idx + w - 1] + L[idx + w + 1];
      const gy =
        -L[idx - w - 1] - 2 * L[idx - w] - L[idx - w + 1]
        + L[idx + w - 1] + 2 * L[idx + w] + L[idx + w + 1];
      gxxRaw[idx] = gx * gx;
      gyyRaw[idx] = gy * gy;
      gxyRaw[idx] = gx * gy;
    }
  }
  const gxx = gaussianBlur(gxxRaw, w, h, 2.0);
  const gyy = gaussianBlur(gyyRaw, w, h, 2.0);
  const gxy = gaussianBlur(gxyRaw, w, h, 2.0);

  const lambdaSqrt = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const tr = gxx[i] + gyy[i];
    const det = Math.max(0, gxx[i] * gyy[i] - gxy[i] * gxy[i]);
    const disc = Math.sqrt(Math.max(0, tr * tr * 0.25 - det));
    lambdaSqrt[i] = Math.sqrt(Math.max(0, tr * 0.5 - disc));
  }
  const struct2D = gaussianBlur(lambdaSqrt, w, h, 2.0);

  // Chroma deviation from page median
  const medRG = percentile(RG, 0.5);
  const medBY = percentile(BY, 0.5);
  const chroma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dRG = RG[i] - medRG;
    const dBY = BY[i] - medBY;
    chroma[i] = Math.sqrt(dRG * dRG + dBY * dBY);
  }
  const chromaSm = gaussianBlur(chroma, w, h, 2.0);

  // Strict content gate
  const s2dP = percentile(struct2D, 0.985) + 1e-6;
  const colP = percentile(chromaSm, 0.99) + 1e-6;
  const contentGate = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sGate = Math.min(1.0, (struct2D[i] / s2dP) * 2.2);
    const cGate = Math.min(1.0, (chromaSm[i] / colP) * 1.9);
    const raw = sGate > cGate ? sGate : cGate;
    const g = (raw - 0.08) / 0.92;
    contentGate[i] = g < 0 ? 0 : (g > 1 ? 1 : g);
  }

  // 2. Multiscale UI luminance contrast
  const L1 = gaussianBlur(L, w, h, 1.2);
  const L2 = gaussianBlur(L, w, h, 3.6);
  const L3 = gaussianBlur(L, w, h, 8.5);
  const lumCS = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cs = Math.abs(L1[i] - L2[i]) * 0.50 + Math.abs(L2[i] - L3[i]) * 0.50;
    lumCS[i] = cs * contentGate[i];
  }

  // 3. Area-aware color contrast
  const RG1 = gaussianBlur(RG, w, h, 2.0);
  const RG2 = gaussianBlur(RG, w, h, 10.0);
  const BY1 = gaussianBlur(BY, w, h, 2.0);
  const BY2 = gaussianBlur(BY, w, h, 10.0);
  const chromaSized = gaussianBlur(chroma, w, h, 5.2);
  const colRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const localC = Math.abs(RG1[i] - RG2[i]) + Math.abs(BY1[i] - BY2[i]);
    colRaw[i] = localC * 0.28 + chromaSized[i] * 0.72;
  }
  const colMap = gaussianBlur(colRaw, w, h, 1.8);

  // 4. Balanced compression across channels
  const cLum = normCompress(lumCS, 0.05, 0.993, 0.72);
  const cCol = normCompress(colMap, 0.05, 0.995, 0.82);
  const c2D = normCompress(struct2D, 0.05, 0.993, 0.78);

  const baseE = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    baseE[i] = 0.42 * cLum[i] + 0.32 * cCol[i] + 0.26 * c2D[i];
  }
  const localE = gaussianBlur(baseE, w, h, 4.5);
  const surroundE = gaussianBlur(baseE, w, h, 18.0);
  const isoRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const diff = localE[i] - surroundE[i] * 0.68;
    isoRaw[i] = diff > 0 ? diff : 0;
  }
  const cIso = normCompress(isoRaw, 0.05, 0.993, 0.85);

  const combined = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    combined[i] = 0.36 * cLum[i] + 0.27 * cCol[i] + 0.21 * c2D[i] + 0.16 * cIso[i];
  }

  const foveaSigma = Math.max(2.8, Math.max(w, h) * 0.0145);
  const sal = gaussianBlur(combined, w, h, foveaSigma);

  if (usePrior) {
    for (let y = 0; y < h; y++) {
      const yn = y / h;
      for (let x = 0; x < w; x++) {
        const xn = x / w;
        const dx = (xn - 0.38) / 0.55;
        const dy = (yn - 0.32) / 0.48;
        const p = Math.exp(-0.5 * (dx * dx + dy * dy));
        sal[y * w + x] *= (0.78 + 0.22 * p);
      }
    }
  }

  const pLow = percentile(sal, 0.12);
  const pHigh = percentile(sal, 0.9985);
  const span = Math.max(1e-6, pHigh - pLow);
  for (let i = 0; i < n; i++) {
    let v = (sal[i] - pLow) / span;
    if (v < 0) v = 0;
    else if (v > 1) v = 1;
    sal[i] = v;
  }

  // Unified 2D Local Maxima + Elliptical & Ridge-Valley NMS
  const winR = 3;
  const candidates = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = sal[y * w + x];
      if (v < SECONDARY_THRESHOLD) continue;
      let isMax = true;
      const y0 = Math.max(0, y - winR);
      const y1 = Math.min(h - 1, y + winR);
      const x0 = Math.max(0, x - winR);
      const x1 = Math.min(w - 1, x + winR);
      for (let yy = y0; yy <= y1 && isMax; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (sal[row + xx] > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) candidates.push({ px: x, py: y, val: v });
    }
  }
  candidates.sort((a, b) => b.val - a.val);

  const rx = Math.max(12, w * 0.095);
  const ry = Math.max(10, h * 0.095);

  function isSuppressed(cand, list) {
    for (const hs of list) {
      const dx = (cand.px - hs.px) / rx;
      const dy = (cand.py - hs.py) / ry;
      const d2 = dx * dx + dy * dy;
      if (d2 < 1.0) return true;
      if (d2 < 4.5) {
        let minAlong = 1.0;
        for (let s = 1; s < 11; s++) {
          const t = s / 11;
          const sx = Math.round(cand.px + (hs.px - cand.px) * t);
          const sy = Math.round(cand.py + (hs.py - cand.py) * t);
          const sv = sal[sy * w + sx];
          if (sv < minAlong) minAlong = sv;
        }
        if (minAlong > cand.val * 0.82) return true;
      }
    }
    return false;
  }

  const anchors = [];
  const secondaryZones = [];
  for (const cand of candidates) {
    if (cand.val >= ANCHOR_THRESHOLD) {
      if (isSuppressed(cand, anchors)) continue;
      const xPct = Math.round((cand.px / w) * 100);
      const yPct = Math.round((cand.py / h) * 100);
      anchors.push({
        rank: anchors.length + 1,
        px: cand.px,
        py: cand.py,
        xNorm: cand.px / w,
        yNorm: cand.py / h,
        xPct,
        yPct,
        val: cand.val,
        intensityPct: Math.max(48, Math.round(cand.val * 100)),
        zone: zoneName(xPct, yPct)
      });
    } else {
      if (secondaryZones.length >= MAX_SECONDARY_ZONES) continue;
      if (isSuppressed(cand, anchors) || isSuppressed(cand, secondaryZones)) continue;
      const xPct = Math.round((cand.px / w) * 100);
      const yPct = Math.round((cand.py / h) * 100);
      secondaryZones.push({
        px: cand.px,
        py: cand.py,
        xNorm: cand.px / w,
        yNorm: cand.py / h,
        xPct,
        yPct,
        val: cand.val,
        intensityPct: Math.min(47, Math.max(36, Math.round(cand.val * 100))),
        zone: zoneName(xPct, yPct)
      });
    }
  }

  const displayedAnchors = anchors.slice(0, MAX_DRAWN_ANCHORS);

  let activePixels = 0;
  let hotPixels = 0;
  let massSum = 0;
  let activeMassSum = 0;
  const vBands = [0, 0, 0];
  const hBands = [0, 0, 0];

  for (let i = 0; i < n; i++) {
    const v = sal[i];
    if (v >= STANDARD_CUTOFF) activePixels++;
    if (v >= HOT_THRESHOLD) hotPixels++;
    if (v > 0.25) {
      const m = Math.pow(v - 0.25, 1.6);
      massSum += m;
      const y = (i / w) | 0;
      const x = i - y * w;
      const vb = Math.min(2, Math.floor((y / h) * 3));
      const hb = Math.min(2, Math.floor((x / w) * 3));
      vBands[vb] += m;
      hBands[hb] += m;
    }
    if (v > 0.30) {
      const a = v - 0.30;
      activeMassSum += a * a;
    }
  }

  let entropy = 0;
  if (activeMassSum > 1e-9) {
    for (let i = 0; i < n; i++) {
      if (sal[i] > 0.30) {
        const a = sal[i] - 0.30;
        const p = (a * a) / activeMassSum;
        entropy -= p * Math.log(p);
      }
    }
  }
  const effectiveAreaPct = +((Math.exp(entropy) / n) * 100).toFixed(1);

  let spread = 0;
  if (anchors.length >= 2) {
    let wSum = 0, mx = 0, my = 0;
    for (const a of anchors) {
      wSum += a.val;
      mx += (a.xPct / 100) * a.val;
      my += (a.yPct / 100) * a.val;
    }
    mx /= wSum;
    my /= wSum;
    let varSum = 0;
    for (const a of anchors) {
      const dx = (a.xPct / 100) - mx;
      const dy = (a.yPct / 100) - my;
      varSum += (dx * dx + dy * dy) * a.val;
    }
    spread = Math.sqrt(varSum / wSum);
  }

  const activeAreaPct = +(activePixels / n * 100).toFixed(1);
  const hotAreaPct = +(hotPixels / n * 100).toFixed(1);
  const isBlankFrame = massSum <= 1e-6 || (anchors.length === 0 && activeAreaPct < 0.5);

  let hierarchyScore = 0;
  let focusScore = 0;
  let focusLabel = 'Пустой или однотонный кадр';
  let hierarchyLabel = 'Нет выраженных элементов';

  if (!isBlankFrame) {
    const top2Mean = anchors.length >= 2
      ? (anchors[0].val + anchors[1].val) * 0.5
      : (anchors.length === 1 ? anchors[0].val : 0);
    let tailSum = 0;
    for (let i = 4; i < 9; i++) tailSum += i < anchors.length ? anchors[i].val : 0;
    const tailMean = tailSum / 5;
    hierarchyScore = anchors.length > 0
      ? Math.max(0, Math.min(100, Math.round(((top2Mean - tailMean) / Math.max(1e-6, top2Mean)) * 100)))
      : 0;

    const areaScore = Math.max(0, Math.min(100, 100 - effectiveAreaPct * 3.5));
    const spreadScore = Math.max(0, Math.min(100, 100 - Math.max(0, spread - 0.14) * 240));
    focusScore = Math.max(0, Math.min(100, Math.round(
      0.45 * hierarchyScore +
      0.30 * areaScore +
      0.25 * spreadScore -
      Math.max(0, anchors.length - 5) * 3.0
    )));

    focusLabel = 'Умеренная иерархия';
    if (focusScore >= 60) focusLabel = 'Собранный фокус, чёткие якоря';
    else if (focusScore < 42) focusLabel = 'Рассеянный, взгляд прыгает по экрану';

    hierarchyLabel = 'Умеренное разделение';
    if (hierarchyScore >= 60) hierarchyLabel = 'Явные лидеры внимания';
    else if (hierarchyScore < 50) hierarchyLabel = 'Плоская иерархия, много равных конкурентов';
  }

  const vPct = isBlankFrame ? [0, 0, 0] : roundPercentTriple(vBands, massSum);
  const hPct = isBlankFrame ? [0, 0, 0] : roundPercentTriple(hBands, massSum);
  const elapsedMs = Math.round(performance.now() - t0);

  const listHeader = anchors.length > MAX_DRAWN_ANCHORS
    ? `- Топ центров притяжения (показаны топ-${MAX_DRAWN_ANCHORS} из ${anchors.length}, порог >=48%):`
    : `- Центры притяжения (всего ${anchors.length}, порог >=48%):`;

  const secondaryLine = secondaryZones.length
    ? `- Вторичные зоны (36–47%, поздний просмотр): ` +
      secondaryZones.map((sz) => `(${sz.xPct}%, ${sz.yPct}%) — ${sz.zone} [${sz.intensityPct}%]`).join('; ')
    : '- Вторичные зоны (36–47%, поздний просмотр): не выделяются';

  const reportLines = [
    'SALIENCY_REPORT (алгоритмическая карта визуального веса):',
    `- Концентрация фокуса: ${focusScore}/100 — ${focusLabel}`,
    `- Иерархия доминирования: ${hierarchyScore}/100 — ${hierarchyLabel}`,
    `- Конкурирующих якорей (>=48%): ${anchors.length}`,
    `- Активная зона внимания (>=36%): ${activeAreaPct}% экрана | Пиковая зона (>=62%): ${hotAreaPct}%`,
    `- Распределение по вертикали: верх ${vPct[0]}% | центр ${vPct[1]}% | низ ${vPct[2]}%`,
    `- Распределение по горизонтали: лево ${hPct[0]}% | центр ${hPct[1]}% | право ${hPct[2]}%`,
    listHeader,
    ...(displayedAnchors.length
      ? displayedAnchors.map((hs) => `  #${hs.rank}: (${hs.xPct}%, ${hs.yPct}%) — ${hs.zone} [вес ${hs.intensityPct}%]`)
      : ['  выраженных центров притяжения (>=48%) не обнаружено']),
    secondaryLine
  ];

  return {
    w, h, sal,
    metrics: {
      width: img.width, height: img.height, isBlankFrame,
      focusScore, hierarchyScore, anchorsCount: anchors.length,
      activeAreaPct, hotAreaPct, vPct, hPct,
      hotspots: displayedAnchors, secondaryZones, elapsedMs
    },
    reportText: reportLines.join('\n')
  };
}

// ---------- Heatmap & Vector Overlay Compositor ----------

function heatmapColor(v, cutoff) {
  if (v < cutoff) return [0, 0, 0, 0];
  const t = Math.min(1, (v - cutoff) / Math.max(0.05, 1 - cutoff));
  const s = Math.pow(t, 1.15);
  const stops = [
    [0.00,  56, 189, 248, 0.00],
    [0.24,  56, 189, 248, 0.34],
    [0.48, 250, 204,  21, 0.68],
    [0.74, 249, 115,  22, 0.88],
    [1.00, 220,  38,  38, 1.00]
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (s >= a[0] && s <= b[0]) {
      const f = (s - a[0]) / (b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
        Math.round(a[3] + (b[3] - a[3]) * f),
        a[4] + (b[4] - a[4]) * f
      ];
    }
  }
  return [220, 38, 38, 1.0];
}

function blendPixel(buf, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const p = (y * w + x) * 4;
  const ia = 1 - a;
  buf[p] = Math.round(r * a + buf[p] * ia);
  buf[p + 1] = Math.round(g * a + buf[p + 1] * ia);
  buf[p + 2] = Math.round(b * a + buf[p + 2] * ia);
  buf[p + 3] = 255;
}

function drawCircleFilled(buf, w, h, cx, cy, rad, r, g, b, a) {
  const x0 = Math.max(0, Math.floor(cx - rad - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + rad + 1));
  const y0 = Math.max(0, Math.floor(cy - rad - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + rad + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= rad - 0.5) blendPixel(buf, w, h, x, y, r, g, b, a);
      else if (d <= rad + 0.5) blendPixel(buf, w, h, x, y, r, g, b, a * (rad + 0.5 - d));
    }
  }
}

function drawRing(buf, w, h, cx, cy, rad, thickness, r, g, b, a) {
  const half = thickness * 0.5;
  const x0 = Math.max(0, Math.floor(cx - rad - half - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + rad + half + 1));
  const y0 = Math.max(0, Math.floor(cy - rad - half - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + rad + half + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dist = Math.abs(Math.hypot(x - cx, y - cy) - rad);
      if (dist <= half - 0.5) blendPixel(buf, w, h, x, y, r, g, b, a);
      else if (dist <= half + 0.5) blendPixel(buf, w, h, x, y, r, g, b, a * (half + 0.5 - dist));
    }
  }
}

function drawDashedLine(buf, w, h, x1, y1, x2, y2, thickness, dashOn, dashOff, r, g, b, a) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 1) return;
  const period = dashOn + dashOff;
  const steps = Math.ceil(len * 1.5);
  const rad = thickness * 0.5;
  for (let i = 0; i <= steps; i++) {
    const dist = (i / steps) * len;
    if ((dist % period) > dashOn) continue;
    const px = x1 + (dx * i) / steps;
    const py = y1 + (dy * i) / steps;
    drawCircleFilled(buf, w, h, px, py, rad, r, g, b, a);
  }
}

// Crisp 5x7 bitmap glyphs for '#' and '0'-'9'
const GLYPHS = {
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110']
};

function drawBitmapText(buf, w, h, text, cx, cy, scale, r, g, b, a) {
  const charW = 5 * scale;
  const gap = Math.max(1, scale);
  const totalW = text.length * charW + (text.length - 1) * gap;
  const totalH = 7 * scale;
  let ox = Math.round(cx - totalW * 0.5);
  const oy = Math.round(cy - totalH * 0.5);
  for (const ch of text) {
    const bmp = GLYPHS[ch];
    if (bmp) {
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (bmp[row][col] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              blendPixel(buf, w, h, ox + col * scale + sx, oy + row * scale + sy, r, g, b, a);
            }
          }
        }
      }
    }
    ox += charW + gap;
  }
}

function renderOverlay(img, result, maxAlpha = 0.62, cutoff = 0.36) {
  const { w, h, sal, metrics } = result;
  const fullW = img.width;
  const fullH = img.height;
  const out = Uint8ClampedArray.from(img.data);

  // Bilinear upsample saliency map directly onto full-res screenshot
  for (let y = 0; y < fullH; y++) {
    const fy = (y / fullH) * (h - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const wy = fy - y0;
    const row0 = y0 * w, row1 = y1 * w;

    for (let x = 0; x < fullW; x++) {
      const fx = (x / fullW) * (w - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const wx = fx - x0;

      const v0 = sal[row0 + x0] * (1 - wx) + sal[row0 + x1] * wx;
      const v1 = sal[row1 + x0] * (1 - wx) + sal[row1 + x1] * wx;
      const v = v0 * (1 - wy) + v1 * wy;

      if (v >= cutoff) {
        const [r, g, b, a] = heatmapColor(v, cutoff);
        const alpha = a * maxAlpha;
        if (alpha > 0.002) {
          const p = (y * fullW + x) * 4;
          const ia = 1 - alpha;
          out[p] = Math.round(r * alpha + out[p] * ia);
          out[p + 1] = Math.round(g * alpha + out[p + 1] * ia);
          out[p + 2] = Math.round(b * alpha + out[p + 2] * ia);
          out[p + 3] = 255;
        }
      }
    }
  }

  const baseR = Math.max(13, Math.min(22, Math.round(Math.min(fullW, fullH) * 0.019)));
  const edgePad = Math.ceil(baseR * 1.65);

  const pts = metrics.hotspots.map((hs) => ({
    ...hs,
    cx: Math.max(edgePad, Math.min(fullW - edgePad, Math.round(hs.xNorm * fullW))),
    cy: Math.max(edgePad, Math.min(fullH - edgePad, Math.round(hs.yNorm * fullH)))
  }));

  // Dashed gaze path (#1 -> #N)
  if (pts.length > 1) {
    const dOn = Math.max(6, baseR * 0.45);
    const dOff = Math.max(5, baseR * 0.35);
    const wOuter = Math.max(3.5, baseR * 0.22);
    const wInner = Math.max(1.8, baseR * 0.11);
    for (let i = 1; i < pts.length; i++) {
      drawDashedLine(out, fullW, fullH, pts[i - 1].cx, pts[i - 1].cy, pts[i].cx, pts[i].cy, wOuter, dOn, dOff, 255, 255, 255, 0.88);
      drawDashedLine(out, fullW, fullH, pts[i - 1].cx, pts[i - 1].cy, pts[i].cx, pts[i].cy, wInner, dOn, dOff, 24, 24, 27, 0.72);
    }
  }

  // Numbered anchor markers
  const glyphScale = Math.max(1, Math.round(baseR / 9));
  for (const hs of pts) {
    drawRing(out, fullW, fullH, hs.cx, hs.cy, baseR * 1.38, Math.max(2, Math.round(baseR * 0.13)), 255, 255, 255, 0.88);
    if (hs.rank <= 2) {
      drawCircleFilled(out, fullW, fullH, hs.cx, hs.cy, baseR, 217, 56, 30, 0.92);
    } else {
      drawCircleFilled(out, fullW, fullH, hs.cx, hs.cy, baseR, 24, 24, 27, 0.88);
    }
    drawRing(out, fullW, fullH, hs.cx, hs.cy, baseR, Math.max(1.5, Math.round(baseR * 0.10)), 255, 255, 255, 1.0);
    drawBitmapText(out, fullW, fullH, `#${hs.rank}`, hs.cx, hs.cy, glyphScale, 255, 255, 255, 1.0);
  }

  return out;
}

// ---------- CLI Entrypoint ----------

function main() {
  const args = process.argv.slice(2);
  const posArgs = [];
  let usePrior = true;
  let opacity = 62;
  let cutoff = 36;

  for (const a of args) {
    if (a === '--no-prior') usePrior = false;
    else if (a.startsWith('--opacity=')) opacity = Math.max(30, Math.min(85, Number(a.slice(10)) || 62));
    else if (a.startsWith('--cutoff=')) cutoff = Math.max(20, Math.min(55, Number(a.slice(9)) || 36));
    else if (!a.startsWith('-')) posArgs.push(a);
  }

  if (!posArgs.length) {
    console.error('Usage: node saliency_cli.mjs <input.png> [output_overlay.png] [--no-prior] [--opacity=62] [--cutoff=36]');
    process.exit(1);
  }

  const inputPath = path.resolve(posArgs[0]);
  if (!fs.existsSync(inputPath)) {
    console.error(`Error: input file not found: ${inputPath}`);
    process.exit(1);
  }

  const outputPath = posArgs[1]
    ? path.resolve(posArgs[1])
    : path.join(path.dirname(inputPath), `${path.basename(inputPath, path.extname(inputPath))}_saliency_overlay.png`);

  const pngBuf = fs.readFileSync(inputPath);
  const img = decodePng(pngBuf);
  const result = computeSaliency(img, usePrior);
  const overlayRgba = renderOverlay(img, result, opacity / 100, cutoff / 100);
  const outPng = encodePng(img.width, img.height, overlayRgba);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, outPng);

  process.stdout.write(`${result.reportText}\n`);
}

main();
