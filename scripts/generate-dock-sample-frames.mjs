import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const output = new URL("../public/sample-frames/", import.meta.url);
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(name, content) {
  const bytes = Buffer.alloc(12 + content.length);
  bytes.writeUInt32BE(content.length);
  bytes.write(name, 4, 4, "ascii");
  content.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

export function encodePng(width, height, color) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = 1 + width * 3;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      color(x, y, rows, y * stride + 1 + x * 3);
    }
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("sRGB", Buffer.of(0)),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function bands(x, y, rows, offset) {
  rows[offset] = Math.floor(x / 193) * 32 + 12;
  rows[offset + 1] = Math.floor(y / 120) * 31 + 10;
  rows[offset + 2] = 240 - Math.floor(x / 98) * 15;
}

function checker(x, y, rows, offset) {
  const value = (Math.floor(x / 24) + Math.floor(y / 24)) % 2 ? 230 : 25;
  rows[offset] = value;
  rows[offset + 1] = value;
  rows[offset + 2] = value;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(new URL("color-bands-1470x956.png", output), encodePng(1470, 956, bands)),
    writeFile(new URL("checkerboard-2940x1912.png", output), encodePng(2940, 1912, checker)),
  ]);
}
