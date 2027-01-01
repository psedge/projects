// A pretend shop, so link previews can be tested without the internet.
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc = (b) => (b.reduce((c, x) => crcTable[(c ^ x) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
/** Draws a PNG from a function of x and y (0 to 1) returning [r, g, b]. */
export function png(width, height, paint) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    raw.set(paint(x / width, y / height), y * (width * 3 + 1) + 1 + x * 3);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A pretend mock-up: bookshelves on a wall. */
export const shelves = (wall, wood) => png(960, 640, (x, y) => {
  const shelf = [0.28, 0.5, 0.72].some((s) => Math.abs(y - s) < 0.014) && x > 0.16 && x < 0.84;
  const book = [0.28, 0.5, 0.72].some((s, row) => {
    const n = Math.floor((x - 0.18) / 0.028);
    const tall = 0.09 + ((n * 7 + row * 5) % 5) * 0.015;
    return x > 0.18 && x < 0.62 - row * 0.1 && y < s - 0.012 && y > s - tall;
  });
  const n = Math.floor((x - 0.18) / 0.028);
  if (shelf) return wood;
  if (book) return [[176, 88, 62], [64, 98, 92], [214, 178, 106], [92, 104, 138]][n % 4];
  return y > 0.88 ? [150, 118, 88] : wall;
});

const tap = png(640, 480, (x, y) => {
  const spout = Math.abs(Math.hypot(x - 0.52, (y - 0.42) * 0.8) - 0.17) < 0.028 && y < 0.42;
  const stem = Math.abs(x - 0.35) < 0.028 && y >= 0.42 && y < 0.82;
  const lip = Math.abs(x - 0.69) < 0.028 && y >= 0.42 && y < 0.52;
  const base = Math.abs(x - 0.35) < 0.08 && y >= 0.8 && y < 0.84;
  return spout || stem || lip || base ? [186, 142, 70] : y > 0.84 ? [214, 218, 212] : [232, 236, 231];
});

let hits = 0;
if (process.argv[1]?.endsWith("shop.mjs")) {
  createServer((req, res) => {
    if (req.url === "/tap.png") return res.writeHead(200, { "content-type": "image/png" }).end(tap);
    if (req.url === "/hits") return res.end(String(hits));
    if (!["/tap", "/basin"].includes(req.url)) return res.writeHead(404).end();
    if (req.url === "/tap") hits++; // Its price goes up after the first visit.
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><head><title>Tap</title>
      <meta property="og:title" content="Arc mixer tap, brushed brass"><meta property="og:site_name" content="Harbour Taps &amp; Basins">
      <meta property="og:description" content="Single lever, 210 mm reach, fits a standard 35 mm hole. Ten-year guarantee.">
      <meta property="og:image" content="/tap.png"><meta property="product:price:amount" content="${hits > 1 ? 999 : 164}"><meta property="product:price:currency" content="GBP"></head>`);
  }).listen(8798);
}
