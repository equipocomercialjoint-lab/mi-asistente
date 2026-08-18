// Genera assets/icon.png (256x256) sin dependencias externas.
// Ejecutar una sola vez: node scripts/generateIcon.js
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 256;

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

// Dibuja un cuadrado redondeado indigo con una "A" blanca simple.
function buildPixels() {
  const rows = [];
  const R = 46; // radio de esquina
  const BG = [99, 102, 241]; // #6366f1
  const FG = [255, 255, 255];

  const inCorner = (x, y) => {
    const cx = x < R ? R : x >= SIZE - R ? SIZE - R - 1 : x;
    const cy = y < R ? R : y >= SIZE - R ? SIZE - R - 1 : y;
    return (x - cx) ** 2 + (y - cy) ** 2 > R * R;
  };

  // Trazos de la letra A
  const inLetter = (x, y) => {
    const top = 70, bottom = 190, apexX = SIZE / 2, halfW = 46, thick = 15;
    if (y < top || y > bottom) return false;
    const t = (y - top) / (bottom - top);
    const leftX = apexX - halfW * t;
    const rightX = apexX + halfW * t;
    if (Math.abs(x - leftX) < thick / 2) return true;
    if (Math.abs(x - rightX) < thick / 2) return true;
    // barra horizontal
    if (Math.abs(y - (top + (bottom - top) * 0.68)) < thick / 2 && x > leftX && x < rightX) return true;
    return false;
  };

  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(SIZE * 4 + 1);
    row[0] = 0; // filtro None
    for (let x = 0; x < SIZE; x++) {
      const o = 1 + x * 4;
      if (inCorner(x, y)) {
        row[o] = row[o + 1] = row[o + 2] = row[o + 3] = 0; // transparente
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
  return Buffer.concat(rows);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 6;  // RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(buildPixels(), { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

const outDir = path.join(__dirname, '..', 'assets');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'icon.png');
fs.writeFileSync(outPath, png);
console.log(`Icono generado: ${outPath} (${png.length} bytes)`);
