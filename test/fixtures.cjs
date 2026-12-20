'use strict';

/*
 * Small generated inputs for the tests: pictures, pages and a local web
 * server on 127.0.0.1. Nothing here reaches the internet, and nothing reads
 * anything that is not made in the test.
 */

const zlib = require('node:zlib');
const http = require('node:http');

function crc32(buf) {
  let c; let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A real, decodable PNG of one flat colour. `pad` adds that many bytes of text chunk (to make a heavy file). */
function png(width, height, { rgb = [200, 80, 40], pad = 0 } = {}) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) { row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2]; }
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (pad) parts.push(chunk('tEXt', Buffer.concat([Buffer.from('pad\0'), Buffer.alloc(pad, 0x61)])));
  parts.push(chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/**
 * A real, decodable RGBA PNG. `alpha(x, y)` gives each pixel's alpha (0 to 255); the colour is one flat dark
 * grey, as a logo's would be. `pad` adds that many bytes of text chunk. Filter 0 on every row.
 */
function pngAlpha(width, height, alpha, { pad = 0 } = {}) {
  const row = 1 + width * 4;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) { const o = y * row + 1 + x * 4; raw[o] = 20; raw[o + 1] = 20; raw[o + 2] = 24; raw[o + 3] = alpha(x, y); }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (pad) parts.push(chunk('tEXt', Buffer.concat([Buffer.from('pad\0'), Buffer.alloc(pad, 0x61)])));
  parts.push(chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** An ICO with these sizes in its directory (the image data itself is not a real picture: enough to be read, not drawn). */
function ico(...sizes) {
  const head = Buffer.alloc(6 + sizes.length * 16);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  sizes.forEach((s, i) => { head[6 + i * 16] = s >= 256 ? 0 : s; head[7 + i * 16] = s >= 256 ? 0 : s; });
  return head;
}

/** A JPEG that has a real size header and nothing else: enough to be read, not drawn. */
function jpegHeader(width, height) {
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(17, 0); sof[2] = 8; sof.writeUInt16BE(height, 3); sof.writeUInt16BE(width, 5); sof[7] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0]), sof, Buffer.from([0xff, 0xd9])]);
}

function gif(width, height) {
  const b = Buffer.alloc(13); b.write('GIF89a', 0, 'latin1'); b.writeUInt16LE(width, 6); b.writeUInt16LE(height, 8);
  return b;
}

function webpLossy(width, height) {
  const b = Buffer.alloc(30); b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8 ', 12);
  b.writeUInt16LE(width, 26); b.writeUInt16LE(height, 28);
  return b;
}

function webpExtended(width, height) {
  const b = Buffer.alloc(30); b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8X', 12);
  b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(height - 1, 27, 3);
  return b;
}

function svg(width, height) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}"/></svg>`);
}

/** A page. Any tag can be dropped by leaving it out of `tags`; `extra` is raw head HTML. */
function page({ title = 'A very good page', description = 'It says what it is, plainly.', image = 'https://example.com/card.png', url = 'https://example.com/page', card = 'summary_large_image', canonical = 'https://example.com/page', icon = null, site = 'Example', extra = '', body = '<h1>Hello</h1>', skip = [] } = {}) {
  const tags = [];
  const add = (k, line) => { if (!skip.includes(k) && line) tags.push(line); };
  add('title', title && `<title>${title}</title>`);
  add('description', description && `<meta name="description" content="${description}">`);
  add('og:title', title && `<meta property="og:title" content="${title}">`);
  add('og:description', description && `<meta property="og:description" content="${description}">`);
  add('og:image', image && `<meta property="og:image" content="${image}">`);
  add('og:url', url && `<meta property="og:url" content="${url}">`);
  add('og:site_name', site && `<meta property="og:site_name" content="${site}">`);
  add('twitter:card', card && `<meta name="twitter:card" content="${card}">`);
  add('canonical', canonical && `<link rel="canonical" href="${canonical}">`);
  add('icon', icon && `<link rel="icon" href="${icon}">`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${tags.join('\n')}${extra}</head><body>${body}</body></html>`;
}

/** A local server. routes: { '/path': { status, type, body, headers, delayMs } | fn(req, res) }. */
function server(routes) {
  const hits = [];
  const s = http.createServer((req, res) => {
    hits.push({ url: req.url, headers: req.headers, method: req.method });
    const r = routes[req.url.split('?')[0]] || routes[req.url];
    if (typeof r === 'function') { r(req, res); return; }
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no'); return; }
    const send = () => { const body = r.body === undefined ? '' : r.body; const headers = { 'content-type': r.type || 'text/html; charset=utf-8', ...(r.headers || {}) }; if (!('content-length' in headers) && !('Content-Length' in headers)) headers['content-length'] = Buffer.byteLength(body); res.writeHead(r.status || 200, headers); res.end(body); };
    if (r.delayMs) setTimeout(send, r.delayMs); else send();
  });
  return new Promise((resolve) => {
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      resolve({ port, origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise((r) => { s.closeAllConnections && s.closeAllConnections(); s.close(r); }) });
    });
  });
}

module.exports = { png, pngAlpha, ico, jpegHeader, gif, webpLossy, webpExtended, svg, page, server };
