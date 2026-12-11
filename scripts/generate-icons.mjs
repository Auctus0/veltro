import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const APPS = [
  { name: "write", hex: "#185ABD" },
  { name: "grid", hex: "#107C41" },
  { name: "deck", hex: "#C43E1C" },
];

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

function parseHex(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

// Precompute CRC32 table for PNG chunks.
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function roundedBoxSdf(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const hw = (x1 - x0) * 0.5;
  const hh = (y1 - y0) * 0.5;
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / lenSq);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function polySdf(x, y, poly) {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSegment(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < minD) minD = d;
  }
  return pointInPoly(x, y, poly) ? -minD : minD;
}

function blendOver(dstR, dstG, dstB, dstA, srcR, srcG, srcB, srcA) {
  const a = clamp01(srcA);
  const invA = 1 - a;
  const outA = a + dstA * invA;
  if (outA <= 1e-6) return [0, 0, 0, 0];
  return [
    (srcR * a + dstR * dstA * invA) / outA,
    (srcG * a + dstG * dstA * invA) / outA,
    (srcB * a + dstB * dstA * invA) / outA,
    outA,
  ];
}

// Sharp geometric "W" built from 4 flat-capped parallelograms
const W_STROKE_W = 0.056;
const W_QUADS = [
  [
    [0.168, 0.365],
    [0.168 + W_STROKE_W, 0.365],
    [0.238 + W_STROKE_W * 0.5, 0.635],
    [0.238 - W_STROKE_W * 0.5, 0.635],
  ],
  [
    [0.238 - W_STROKE_W * 0.5, 0.635],
    [0.238 + W_STROKE_W * 0.5, 0.635],
    [0.310 + W_STROKE_W * 0.45, 0.440],
    [0.310 - W_STROKE_W * 0.45, 0.440],
  ],
  [
    [0.310 - W_STROKE_W * 0.45, 0.440],
    [0.310 + W_STROKE_W * 0.45, 0.440],
    [0.382 + W_STROKE_W * 0.5, 0.635],
    [0.382 - W_STROKE_W * 0.5, 0.635],
  ],
  [
    [0.382 - W_STROKE_W * 0.5, 0.635],
    [0.382 + W_STROKE_W * 0.5, 0.635],
    [0.452, 0.365],
    [0.452 - W_STROKE_W, 0.365],
  ],
];

function glyphWSdf(x, y) {
  let d = Infinity;
  for (const quad of W_QUADS) {
    d = Math.min(d, polySdf(x, y, quad));
  }
  return d;
}

function glyphGSdf(x, y) {
  const cx = 0.318;
  const cy = 0.50;
  const rOuter = 0.145;
  const rInner = 0.088;
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.hypot(dx, dy);
  const ringSdf = Math.max(dist - rOuter, rInner - dist);

  // Open the upper-right wedge cleanly (-39 deg to +2 deg) using continuous half-planes
  const halfPlaneTop = dx * Math.sin(-0.68) - dy * Math.cos(-0.68);
  const halfPlaneBot = dy * Math.cos(0.03) - dx * Math.sin(0.03);
  const gapSdf = Math.max(halfPlaneTop, halfPlaneBot);
  const cArcSdf = Math.max(ringSdf, -gapSdf);

  // Horizontal crossbar + right lower stem clipped cleanly to the outer circle contour
  const barSdf = roundedBoxSdf(x, y, 0.315, 0.486, 0.463, 0.538, 0.004);
  const stemSdf = roundedBoxSdf(x, y, 0.404, 0.486, 0.463, 0.630, 0.004);
  const barStemSdf = Math.max(Math.min(barSdf, stemSdf), dist - rOuter);

  return Math.min(cArcSdf, barStemSdf);
}

function dHalfStadiumSdf(x, y, leftX, joinX, cy, r, leftCornerR) {
  if (x >= joinX) {
    return Math.hypot(x - joinX, y - cy) - r;
  }
  return roundedBoxSdf(x, y, leftX, cy - r, joinX + r, cy + r, leftCornerR);
}

function glyphDSdf(x, y) {
  const joinX = 0.292;
  const cy = 0.50;
  const rOuter = 0.142;
  const rInner = 0.088;

  const outerShape = dHalfStadiumSdf(x, y, 0.212, joinX, cy, rOuter, 0.004);
  const innerShape = dHalfStadiumSdf(x, y, 0.270, joinX, cy, rInner, 0.001);

  return Math.max(outerShape, -innerShape);
}

function sampleWrite(x, y, rgb, aa) {
  const [tr, tg, tb] = rgb;
  let col = [0, 0, 0, 0];

  // Folded-corner document sheet on the right: (0.24..0.93, 0.09..0.91)
  const cardRect = roundedBoxSdf(x, y, 0.24, 0.09, 0.93, 0.91, 0.068);
  // Cut top-right diagonal fold: x + y > 0.93 + 0.09 - 0.19? No: fold corner at (0.74, 0.09) to (0.93, 0.28)
  // Line passing through (0.74, 0.09) and (0.93, 0.28): (x - 0.74) - (y - 0.09) = 0 => x - y = 0.65
  const foldDiag = (x - y - 0.65) * Math.SQRT1_2;
  const docSdf = Math.max(cardRect, foldDiag);

  // Subtle exterior card border + white sheet fill
  const cardOutline = clamp01(0.5 - (docSdf - 0.006) / aa);
  const cardFill = clamp01(0.5 - docSdf / aa);

  if (cardOutline > 0) {
    col = blendOver(col[0], col[1], col[2], col[3], 203, 213, 225, cardOutline * 0.95);
    col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, cardFill);

    // Horizontal corporate text bars inside the sheet (clipped to docSdf)
    const bars = [
      [0.36, 0.23, 0.67, 0.275, [147, 184, 234]],
      [0.36, 0.34, 0.84, 0.388, [74, 132, 214]],
      [0.36, 0.45, 0.84, 0.498, [24, 90, 189]],
      [0.36, 0.56, 0.84, 0.608, [74, 132, 214]],
      [0.36, 0.67, 0.76, 0.718, [147, 184, 234]],
      [0.36, 0.78, 0.68, 0.822, [191, 214, 245]],
    ];
    for (const [bx0, by0, bx1, by1, barRgb] of bars) {
      const bSdf = Math.max(roundedBoxSdf(x, y, bx0, by0, bx1, by1, 0.016), docSdf);
      const bAlpha = clamp01(0.5 - bSdf / aa);
      if (bAlpha > 0) {
        col = blendOver(col[0], col[1], col[2], col[3], barRgb[0], barRgb[1], barRgb[2], bAlpha);
      }
    }

    // Folded corner flap triangle: (0.74, 0.09), (0.74, 0.28), (0.93, 0.28)
    const flapPoly = [
      [0.74, 0.09],
      [0.74, 0.28],
      [0.93, 0.28],
    ];
    const flapSdf = Math.max(polySdf(x, y, flapPoly), cardRect);
    const flapAlpha = clamp01(0.5 - flapSdf / aa);
    if (flapAlpha > 0) {
      col = blendOver(col[0], col[1], col[2], col[3], 199, 219, 250, flapAlpha);
    }
  }

  // Soft shadow cast by the left tile ONLY onto the white card
  const tileSdf = roundedBoxSdf(x, y, 0.06, 0.25, 0.56, 0.75, 0.075);
  const shadowSdf = roundedBoxSdf(x - 0.022, y - 0.028, 0.06, 0.25, 0.56, 0.75, 0.075);
  if (cardFill > 0 && shadowSdf < 0.07) {
    const shadowAlpha = clamp01(1 - (shadowSdf + 0.01) / 0.07) * 0.20 * cardFill;
    col = blendOver(col[0], col[1], col[2], col[3], 15, 23, 42, shadowAlpha);
  }

  // Overlapping solid corporate navy tile + crisp "W"
  const tileAlpha = clamp01(0.5 - tileSdf / aa);
  if (tileAlpha > 0) {
    const sheen = clamp01(1 - (y - 0.25) / 0.50) * 0.12;
    const lr = Math.min(255, tr + (255 - tr) * sheen);
    const lg = Math.min(255, tg + (255 - tg) * sheen);
    const lb = Math.min(255, tb + (255 - tb) * sheen);
    col = blendOver(col[0], col[1], col[2], col[3], lr, lg, lb, tileAlpha);

    const wSdf = glyphWSdf(x, y);
    const wAlpha = clamp01(0.5 - wSdf / aa) * tileAlpha;
    if (wAlpha > 0) {
      col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, wAlpha);
    }
  }

  return col;
}

function sampleGrid(x, y, rgb, aa) {
  const [tr, tg, tb] = rgb;
  let col = [0, 0, 0, 0];

  // Spreadsheet card on the right: (0.24..0.93, 0.09..0.91)
  const docSdf = roundedBoxSdf(x, y, 0.24, 0.09, 0.93, 0.91, 0.068);
  const cardOutline = clamp01(0.5 - (docSdf - 0.006) / aa);
  const cardFill = clamp01(0.5 - docSdf / aa);

  if (cardOutline > 0) {
    col = blendOver(col[0], col[1], col[2], col[3], 203, 213, 225, cardOutline * 0.95);
    col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, cardFill);

    // 3 columns x 4 rows crisp green-tinted cell grid
    const colBounds = [
      [0.32, 0.49],
      [0.515, 0.685],
      [0.71, 0.88],
    ];
    const rowBounds = [
      [0.16, 0.305],
      [0.33, 0.475],
      [0.50, 0.645],
      [0.67, 0.815],
    ];
    const cellPalette = [
      [[33, 163, 102], [24, 140, 84], [16, 124, 65]],
      [[209, 237, 219], [168, 222, 189], [122, 201, 154]],
      [[230, 245, 235], [198, 232, 210], [156, 215, 179]],
      [[209, 237, 219], [230, 245, 235], [182, 226, 198]],
    ];

    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) {
        const [cx0, cx1] = colBounds[c];
        const [cy0, cy1] = rowBounds[r];
        const cellSdf = Math.max(roundedBoxSdf(x, y, cx0, cy0, cx1, cy1, 0.014), docSdf);
        const cellAlpha = clamp01(0.5 - cellSdf / aa);
        if (cellAlpha > 0) {
          const [cr, cg, cb] = cellPalette[r][c];
          col = blendOver(col[0], col[1], col[2], col[3], cr, cg, cb, cellAlpha);
        }
      }
    }
  }

  // Soft shadow cast by tile onto white card
  const tileSdf = roundedBoxSdf(x, y, 0.06, 0.25, 0.56, 0.75, 0.075);
  const shadowSdf = roundedBoxSdf(x - 0.022, y - 0.028, 0.06, 0.25, 0.56, 0.75, 0.075);
  if (cardFill > 0 && shadowSdf < 0.07) {
    const shadowAlpha = clamp01(1 - (shadowSdf + 0.01) / 0.07) * 0.20 * cardFill;
    col = blendOver(col[0], col[1], col[2], col[3], 15, 23, 42, shadowAlpha);
  }

  // Overlapping solid corporate dark-green tile + crisp "G"
  const tileAlpha = clamp01(0.5 - tileSdf / aa);
  if (tileAlpha > 0) {
    const sheen = clamp01(1 - (y - 0.25) / 0.50) * 0.12;
    const lr = Math.min(255, tr + (255 - tr) * sheen);
    const lg = Math.min(255, tg + (255 - tg) * sheen);
    const lb = Math.min(255, tb + (255 - tb) * sheen);
    col = blendOver(col[0], col[1], col[2], col[3], lr, lg, lb, tileAlpha);

    const gSdf = glyphGSdf(x, y);
    const gAlpha = clamp01(0.5 - gSdf / aa) * tileAlpha;
    if (gAlpha > 0) {
      col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, gAlpha);
    }
  }

  return col;
}

function sampleDeck(x, y, rgb, aa) {
  const [tr, tg, tb] = rgb;
  let col = [0, 0, 0, 0];

  // Presentation slide card on the right: (0.23..0.94, 0.13..0.87)
  const docSdf = roundedBoxSdf(x, y, 0.23, 0.13, 0.94, 0.87, 0.068);
  const cardOutline = clamp01(0.5 - (docSdf - 0.006) / aa);
  const cardFill = clamp01(0.5 - docSdf / aa);

  if (cardOutline > 0) {
    col = blendOver(col[0], col[1], col[2], col[3], 203, 213, 225, cardOutline * 0.95);
    col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, cardFill);

    // Top-right terracotta pie chart motif (centered at 0.725, 0.405, r = 0.145)
    const px = 0.725;
    const py = 0.405;
    const pr = 0.145;
    const dx = x - px;
    const dy = y - py;
    const pDist = Math.hypot(dx, dy);
    const pieSdf = pDist - pr;
    const pieAlpha = clamp01(0.5 - pieSdf / aa) * cardFill;
    if (pieAlpha > 0) {
      let wedgeRgb = [196, 62, 28]; // primary terracotta (bottom half)
      if (dx >= 0 && dy <= 0) {
        wedgeRgb = [235, 118, 86]; // bright coral (upper-right quarter)
      } else if (dx < 0 && dy <= 0) {
        wedgeRgb = [245, 178, 158]; // soft peach (upper-left quarter)
      }
      // Crisp white wedge seams meeting cleanly at center
      const seamV = Math.abs(dx) < 0.010 && dy <= 0.008;
      const seamH = Math.abs(dy) < 0.010;
      if (!seamV && !seamH) {
        col = blendOver(col[0], col[1], col[2], col[3], wedgeRgb[0], wedgeRgb[1], wedgeRgb[2], pieAlpha);
      }
    }

    // Crisp horizontal bar / slide caption motif beneath the pie chart
    const slideBars = [
      [0.59, 0.615, 0.87, 0.662, [217, 92, 59]],
      [0.59, 0.700, 0.81, 0.747, [242, 159, 136]],
      // Subtle top accent bar visible above the overlapping tile
      [0.34, 0.205, 0.56, 0.242, [245, 178, 158]],
    ];
    for (const [bx0, by0, bx1, by1, barRgb] of slideBars) {
      const bSdf = Math.max(roundedBoxSdf(x, y, bx0, by0, bx1, by1, 0.015), docSdf);
      const bAlpha = clamp01(0.5 - bSdf / aa);
      if (bAlpha > 0) {
        col = blendOver(col[0], col[1], col[2], col[3], barRgb[0], barRgb[1], barRgb[2], bAlpha);
      }
    }
  }

  // Soft shadow cast by tile onto white card
  const tileSdf = roundedBoxSdf(x, y, 0.06, 0.25, 0.56, 0.75, 0.075);
  const shadowSdf = roundedBoxSdf(x - 0.022, y - 0.028, 0.06, 0.25, 0.56, 0.75, 0.075);
  if (cardFill > 0 && shadowSdf < 0.07) {
    const shadowAlpha = clamp01(1 - (shadowSdf + 0.01) / 0.07) * 0.20 * cardFill;
    col = blendOver(col[0], col[1], col[2], col[3], 15, 23, 42, shadowAlpha);
  }

  // Overlapping solid corporate terracotta tile + crisp "D"
  const tileAlpha = clamp01(0.5 - tileSdf / aa);
  if (tileAlpha > 0) {
    const sheen = clamp01(1 - (y - 0.25) / 0.50) * 0.12;
    const lr = Math.min(255, tr + (255 - tr) * sheen);
    const lg = Math.min(255, tg + (255 - tg) * sheen);
    const lb = Math.min(255, tb + (255 - tb) * sheen);
    col = blendOver(col[0], col[1], col[2], col[3], lr, lg, lb, tileAlpha);

    const dSdf = glyphDSdf(x, y);
    const dAlpha = clamp01(0.5 - dSdf / aa) * tileAlpha;
    if (dAlpha > 0) {
      col = blendOver(col[0], col[1], col[2], col[3], 255, 255, 255, dAlpha);
    }
  }

  return col;
}

function renderIconRgba(appName, size, rgb) {
  const buf = Buffer.alloc(size * size * 4);
  const sampler =
    appName === "write" ? sampleWrite : appName === "grid" ? sampleGrid : sampleDeck;

  // 4x4 supersampling + analytic SDF edge smoothing for razor-sharp output at every resolution
  const ss = size <= 48 ? 4 : 3;
  const invSs = 1 / ss;
  const invTotal = 1 / (ss * ss);
  const aa = 1 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < ss; sy++) {
        const ny = (y + (sy + 0.5) * invSs) / size;
        for (let sx = 0; sx < ss; sx++) {
          const nx = (x + (sx + 0.5) * invSs) / size;
          const [sr, sg, sb, sa] = sampler(nx, ny, rgb, aa);
          accR += sr * sa;
          accG += sg * sa;
          accB += sb * sa;
          accA += sa;
        }
      }

      const avgA = accA * invTotal;
      const idx = (y * size + x) * 4;
      if (avgA > 1e-5) {
        buf[idx] = Math.round(Math.max(0, Math.min(255, accR / accA)));
        buf[idx + 1] = Math.round(Math.max(0, Math.min(255, accG / accA)));
        buf[idx + 2] = Math.round(Math.max(0, Math.min(255, accB / accA)));
        buf[idx + 3] = Math.round(clamp01(avgA) * 255);
      } else {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
      }
    }
  }
  return buf;
}

function encodeDibForIco(size, rgba) {
  const headerSize = 40;
  const pixelBytes = size * size * 4;
  const maskRowStride = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowStride * size;
  const out = Buffer.alloc(headerSize + pixelBytes + maskBytes);

  out.writeUInt32LE(headerSize, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8); // color + AND mask height
  out.writeUInt16LE(1, 12); // planes
  out.writeUInt16LE(32, 14); // bpp
  out.writeUInt32LE(0, 16); // BI_RGB
  out.writeUInt32LE(pixelBytes + maskBytes, 20);

  // Bottom-up BGRA pixels
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const srcIdx = (srcY * size + x) * 4;
      const dstIdx = headerSize + (y * size + x) * 4;
      out[dstIdx] = rgba[srcIdx + 2]; // B
      out[dstIdx + 1] = rgba[srcIdx + 1]; // G
      out[dstIdx + 2] = rgba[srcIdx]; // R
      out[dstIdx + 3] = rgba[srcIdx + 3]; // A
    }
  }
  return out;
}

function encodeIco(entries) {
  const count = entries.length;
  const dirHeader = Buffer.alloc(6 + count * 16);
  dirHeader.writeUInt16LE(0, 0); // reserved
  dirHeader.writeUInt16LE(1, 2); // type = 1 (ICO)
  dirHeader.writeUInt16LE(count, 4);

  let offset = dirHeader.length;
  const payloads = [];
  for (let i = 0; i < count; i++) {
    const { size, data } = entries[i];
    const entryOffset = 6 + i * 16;
    dirHeader[entryOffset] = size >= 256 ? 0 : size;
    dirHeader[entryOffset + 1] = size >= 256 ? 0 : size;
    dirHeader[entryOffset + 2] = 0;
    dirHeader[entryOffset + 3] = 0;
    dirHeader.writeUInt16LE(1, entryOffset + 4);
    dirHeader.writeUInt16LE(32, entryOffset + 6);
    dirHeader.writeUInt32LE(data.length, entryOffset + 8);
    dirHeader.writeUInt32LE(offset, entryOffset + 12);
    offset += data.length;
    payloads.push(data);
  }
  return Buffer.concat([dirHeader, ...payloads]);
}

const repoRoot = path.resolve(import.meta.dirname, "..");

for (const app of APPS) {
  const rgb = parseHex(app.hex);
  const iconDir = path.join(repoRoot, "apps", app.name, "src-tauri", "icons");
  fs.mkdirSync(iconDir, { recursive: true });

  const rgbaBySize = new Map();
  for (const size of ICO_SIZES) {
    rgbaBySize.set(size, renderIconRgba(app.name, size, rgb));
  }

  const png32 = encodePng(32, 32, rgbaBySize.get(32));
  const png128 = encodePng(128, 128, rgbaBySize.get(128));
  const png256 = encodePng(256, 256, rgbaBySize.get(256));

  fs.writeFileSync(path.join(iconDir, "32x32.png"), png32);
  fs.writeFileSync(path.join(iconDir, "128x128.png"), png128);
  fs.writeFileSync(path.join(iconDir, "128x128@2x.png"), png256);

  const icoEntries = ICO_SIZES.map((size) => ({
    size,
    data: size === 256 ? png256 : encodeDibForIco(size, rgbaBySize.get(size)),
  }));
  const ico = encodeIco(icoEntries);
  fs.writeFileSync(path.join(iconDir, "icon.ico"), ico);
  console.log(`Generated icons (${ICO_SIZES.join(",")}) for ${app.name} in ${iconDir}`);
}
