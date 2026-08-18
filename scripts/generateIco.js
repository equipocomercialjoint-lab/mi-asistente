// Genera assets/icon.ico a partir de assets/icon.png, sin dependencias.
// Un .ico es un contenedor: aqui empaquetamos varios PNG a distintos tamaños,
// que es el formato que Windows Vista+ y electron-builder aceptan.
// Ejecutar: node scripts/generateIco.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

// ---- Utilidades PNG (mismas que generateIcon.js) ----
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Dibuja el icono a un tamaño dado y devuelve un PNG completo.
function renderPng(size) {
  const BG = [99, 102, 241];
  const FG = [255, 255, 255];
  const R = size * 0.18;

  const inCorner = (x, y) => {
    const cx = x < R ? R : x >= size - R ? size - R - 1 : x;
    const cy = y < R ? R : y >= size - R ? size - R - 1 : y;
    return (x - cx) ** 2 + (y - cy) ** 2 > R * R;
  };

  const inLetter = (x, y) => {
    const top = size * 0.27, bottom = size * 0.74;
    const apexX = size / 2, halfW = size * 0.18, thick = Math.max(2, size * 0.06);
    if (y < top || y > bottom) return false;
    const t = (y - top) / (bottom - top);
    const leftX = apexX - halfW * t;
    const rightX = apexX + halfW * t;
    if (Math.abs(x - leftX) < thick / 2) return true;
    if (Math.abs(x - rightX) < thick / 2) return true;
    if (Math.abs(y - (top + (bottom - top) * 0.68)) < thick / 2 && x > leftX && x < rightX) return true;
    return false;
  };

  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(size * 4 + 1);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      const o = 1 + x * 4;
      if (inCorner(x, y)) {
        row[o] = row[o + 1] = row[o + 2] = row[o + 3] = 0;
      } else if (inLetter(x, y)) {
        [row[o], row[o + 1], row[o + 2]] = FG;
        row[o + 3] = 255;
      } else {
        [row[o], row[o + 1], row[o + 2]] = BG;
        row[o + 3] = 255;
      }
    }
    rows.push(row);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ---- Contenedor ICO ----
const images = SIZES.map((size) => ({ size, png: renderPng(size) }));

const HEADER_SIZE = 6;
const ENTRY_SIZE = 16;
let offset = HEADER_SIZE + ENTRY_SIZE * images.length;

const header = Buffer.alloc(HEADER_SIZE);
header.writeUInt16LE(0, 0); // reservado
header.writeUInt16LE(1, 2); // tipo 1 = icono
header.writeUInt16LE(images.length, 4);

const entries = [];
for (const img of images) {
  const e = Buffer.alloc(ENTRY_SIZE);
  e[0] = img.size >= 256 ? 0 : img.size; // 0 significa 256
  e[1] = img.size >= 256 ? 0 : img.size;
  e[2] = 0;  // colores de paleta
  e[3] = 0;  // reservado
  e.writeUInt16LE(1, 4);   // planos
  e.writeUInt16LE(32, 6);  // bits por pixel
  e.writeUInt32LE(img.png.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += img.png.length;
  entries.push(e);
}

const ico = Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);

const outPath = path.join(__dirname, '..', 'assets', 'icon.ico');
fs.writeFileSync(outPath, ico);
console.log(`Icono ICO generado: ${outPath} (${ico.length} bytes, ${SIZES.length} tamaños)`);
