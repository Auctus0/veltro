import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const APPS = [
  { name: "write", hex: "#2563EB" },
  { name: "grid", hex: "#059669" },
  { name: "deck", hex: "#EA580C" },
];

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

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectSdf(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function renderIconRgba(size, rgb) {
  const buf = Buffer.alloc(size * size * 4);
  const [r0, g0, b0] = rgb;
  const half = size * 0.44;
  const radius = size * 0.2;
  const center = size / 2;
  const strokeHalf = size * 0.068;

  // Geometric "V" coordinates normalized to icon size
  const topY = size * 0.29;
  const botY = size * 0.73;
  const leftX = size * 0.28;
  const rightX = size * 0.72;
  const midX = size * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const bgSdf = roundedRectSdf(px, py, center, center, half, half, radius);
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgSdf));

      let r = r0;
      let g = g0;
      let b = b0;

      // Subtle vertical highlight gradient on the badge
      const grad = (1 - py / size) * 0.14;
      r = Math.min(255, Math.round(r + (255 - r) * grad));
      g = Math.min(255, Math.round(g + (255 - g) * grad));
      b = Math.min(255, Math.round(b + (255 - b) * grad));

      const dLeft = distToSegment(px, py, leftX, topY, midX, botY);
      const dRight = distToSegment(px, py, rightX, topY, midX, botY);
      const vDist = Math.min(dLeft, dRight) - strokeHalf;
      const vAlpha = Math.max(0, Math.min(1, 0.5 - vDist));

      const outR = Math.round(r * (1 - vAlpha) + 255 * vAlpha);
      const outG = Math.round(g * (1 - vAlpha) + 255 * vAlpha);
      const outB = Math.round(b * (1 - vAlpha) + 255 * vAlpha);
      const outA = Math.round(bgAlpha * 255);

      const idx = (y * size + x) * 4;
      buf[idx] = outR;
      buf[idx + 1] = outG;
      buf[idx + 2] = outB;
      buf[idx + 3] = outA;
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

  const rgba32 = renderIconRgba(32, rgb);
  const rgba48 = renderIconRgba(48, rgb);
  const rgba128 = renderIconRgba(128, rgb);
  const rgba256 = renderIconRgba(256, rgb);

  const png32 = encodePng(32, 32, rgba32);
  const png128 = encodePng(128, 128, rgba128);
  const png256 = encodePng(256, 256, rgba256);

  fs.writeFileSync(path.join(iconDir, "32x32.png"), png32);
  fs.writeFileSync(path.join(iconDir, "128x128.png"), png128);
  fs.writeFileSync(path.join(iconDir, "128x128@2x.png"), png256);

  const ico = encodeIco([
    { size: 32, data: encodeDibForIco(32, rgba32) },
    { size: 48, data: encodeDibForIco(48, rgba48) },
    { size: 256, data: png256 },
  ]);
  fs.writeFileSync(path.join(iconDir, "icon.ico"), ico);
  console.log(`Generated icons for ${app.name} in ${iconDir}`);
}
