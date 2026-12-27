'use strict';

/*
 * Just Peek's work: read a page (an address or a local file), read the
 * picture and icon it names, hand the pieces to plan.js to decide the cards and
 * the warnings, and write cards out as pictures. Plain node, no Electron, no
 * dependencies. Everything that touches the network is in net.cjs; this file
 * decides what may be asked of it (CONTRACT.md sections 1 and 6).
 */

const fs = require('node:fs');
const path = require('node:path');

const plan = require('./plan.js');
const cards = require('./cards.js');
const net = require('./net.cjs');
const switches = require('./switches.js');
const { hideSecrets } = require('./kit/secrets.cjs');

const VERSION = require('../package.json').version;
const WHOLE_LOOK_MS = 30000;
const LOCAL_PAGE_MAX = 2 * 1024 * 1024;
const LOCAL_IMAGE_MAX = 12 * 1024 * 1024;

// What this file says to a person goes through plan's words (plan.useWords):
// English for the command line, the window's language once main hands its
// words over. The words of the operating system and of the network are
// passed on as they came.
const say = () => plan.words();

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code }, extra);
}

/* --------------------------------------------------- failures in plain words */

/** Why something could not be read, in words, without its path. */
function whyUnreadable(err) {
  const code = err && err.code;
  if (code === 'EACCES' || code === 'EPERM') return say().t('you do not have permission to read it');
  if (code === 'EBUSY') return say().t('another program has it open');
  if (code === 'ENOENT') return say().t('nothing is there any more');
  if (code === 'EISDIR') return say().t('it is a folder');
  if (code === 'ENOTDIR') return say().t('something that is not a folder is in the way');
  if (code === 'ENAMETOOLONG') return say().t('the name is too long for this disk');
  return code ? say().t('it could not be opened ({code})', { code }) : say().t('it could not be opened');
}

/** Why something could not be written, in words, without its path. */
function whyUnwritable(err) {
  const code = err && err.code;
  if (code === 'EACCES' || code === 'EPERM') return say().t('you do not have permission to write there');
  if (code === 'ENOSPC' || code === 'EDQUOT') return say().t('the disk is full');
  if (code === 'EROFS') return say().t('that place is read only');
  if (code === 'ENOTDIR') return say().t('something that is not a folder is in the way');
  if (code === 'ENAMETOOLONG') return say().t('the name is too long for this disk');
  if (code === 'EBUSY') return say().t('another program has it open');
  if (code === 'ENOENT') return say().t('the folder is gone');
  return code ? say().t('it could not be written ({code})', { code }) : say().t('it could not be written');
}

/** An error from the operating system (EACCES, ENOSPC, ...) and not one of this tool's own. */
function isSystemError(err) {
  return !!(err && typeof err.code === 'string' && /^E[A-Z0-9]+$/.test(err.code));
}

/**
 * One plain sentence for a failure of the operating system: the name of the folder or file
 * (never the whole path), the reason in words. `doing` is 'read' or 'write'. Anything that is
 * not an operating system error is passed on as it is.
 */
function plainError(err, { name = null, doing = 'read' } = {}) {
  if (!isSystemError(err)) return String((err && err.message) || err || say().t('Something went wrong.'));
  const shown = name || (err.path ? path.basename(String(err.path)) : null);
  if (doing === 'write') {
    const why = whyUnwritable(err);
    return shown ? say().t('{name} could not be saved: {why}.', { name: shown, why }) : say().t('The file could not be saved: {why}.', { why });
  }
  const why = whyUnreadable(err);
  return shown ? say().t('{name} cannot be read: {why}.', { name: shown, why }) : say().t('The file cannot be read: {why}.', { why });
}

/* ----------------------------------------------------------------- control */

function control() {
  const listeners = new Set();
  const ctl = {
    cancelled: false,
    cancel() { if (ctl.cancelled) return; ctl.cancelled = true; for (const fn of [...listeners]) fn(); },
    on(fn) { listeners.add(fn); },
    off(fn) { listeners.delete(fn); },
  };
  return ctl;
}

function stopped() { return fail('cancelled', say().t('Stopped.'), { cancelled: true }); }

/* ------------------------------------------------------------------ secrets */

/** An address as it may be shown: no password or token in it. Decided on the text alone, no file is asked about. */
const shownAddress = (s) => (/^\/\//.test(s) ? hideSecrets(`https:${s}`).slice(6) : hideSecrets(s));
/** The same for what a person typed, which may be a file's path (something on disk): that is left alone. */
const hidden = (s) => (!s || fs.existsSync(s) ? s : shownAddress(s));

// The names a look keeps addresses under.
const ADDRESS_KEYS = /^(input|url|finalUrl|redirects|declared|href|canonical|image|favicon|faviconDeclared|manifest|base|ogImage|twImage)$/;

/**
 * For what leaves a look: finds each address in `raw` that has something to hide, and returns a function
 * that copies a result with those replaced wherever they are said, messages included.
 */
function scrubber(raw, pageUrl) {
  const pairs = new Map();
  const find = (v, key) => {
    if (typeof v === 'string') { if (ADDRESS_KEYS.test(key) && shownAddress(v) !== v) pairs.set(v, shownAddress(v)); }
    else if (v && !Buffer.isBuffer(v)) for (const [k, x] of Object.entries(v)) find(x, Array.isArray(v) ? key : k);
  };
  find(raw, '');
  // A warning quotes the page address's own parameters without the rest of it.
  if (pageUrl) for (const [k, v] of new URL(pageUrl).searchParams) if (hideSecrets(`?${k}=${v}`) !== `?${k}=${v}`) pairs.set(`${k}=${v}`, hideSecrets(`?${k}=${v}`).slice(1));
  const list = [...pairs].sort((a, b) => b[0].length - a[0].length);
  const copy = (v) => {
    if (typeof v === 'string') return list.reduce((s, [from, to]) => s.split(from).join(to), v);
    if (!v || typeof v !== 'object' || Buffer.isBuffer(v)) return v;
    return Array.isArray(v) ? v.map(copy) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)]));
  };
  return list.length ? copy : (v) => v;
}

/* ------------------------------------------------------------- picture headers */

/** Does an Exif block (from its TIFF header on) say the picture is shown on its side: orientation 5 to 8? */
function onItsSide(t) {
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (at) => (at + 2 > t.length ? 0 : le ? t.readUInt16LE(at) : t.readUInt16BE(at));
  if (t.length < 8) return false;
  const ifd = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
  for (let i = 0; i < u16(ifd); i++) if (u16(ifd + 2 + i * 12) === 0x112) return u16(ifd + 10 + i * 12) >= 5 && u16(ifd + 10 + i * 12) <= 8;
  return false;
}

/**
 * Format and size from the first bytes of a picture, without decoding it.
 * Returns null when the bytes are not a picture this knows. JPEG and AVIF sizes
 * are as shown, after any turn the camera or the file asked for.
 */
function readImageInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.length >= 24) {
    return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // ICO: a directory of sizes at the start; the largest is the one that counts.
  if (buf.readUInt32BE(0) === 0x00000100 && buf.readUInt16LE(4) >= 1 && buf.readUInt16LE(4) <= 64) {
    const count = buf.readUInt16LE(4);
    if (buf.length >= 6 + count * 16) {
      let width = 0; let height = 0;
      for (let i = 0; i < count; i++) {
        const w = buf[6 + i * 16] || 256; const h = buf[7 + i * 16] || 256;
        if (w * h > width * height) { width = w; height = h; }
      }
      return { format: 'ico', width, height };
    }
  }
  // GIF
  if (buf.toString('latin1', 0, 4) === 'GIF8' && buf.length >= 10) {
    return { format: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    let side = false;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const a = buf.readUInt16BE(i + 7); const b = buf.readUInt16BE(i + 5);
        return { format: 'jpeg', width: side ? b : a, height: side ? a : b };
      }
      if (marker === 0xe1 && buf.toString('latin1', i + 4, i + 10) === 'Exif\0\0') side = onItsSide(buf.subarray(i + 10, i + 2 + len));
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  // WebP
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' && buf.length >= 30) {
    const kind = buf.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { format: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { format: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { format: 'webp', width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  // AVIF (an ISO box file whose ispe box holds the size)
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /avif|avis/.test(buf.toString('latin1', 8, 32))) {
    const at = buf.indexOf('ispe');
    // An irot box (9 bytes) turns the picture a number of quarter turns.
    const turn = buf.indexOf('irot');
    const side = turn >= 4 && turn + 4 < buf.length && buf.readUInt32BE(turn - 4) === 9 && (buf[turn + 4] & 1) === 1;
    if (at > 0 && at + 16 <= buf.length) { const w = buf.readUInt32BE(at + 8); const h = buf.readUInt32BE(at + 12); return { format: 'avif', width: side ? h : w, height: side ? w : h }; }
    return { format: 'avif', width: 0, height: 0 };
  }
  // SVG: text, and only the root tag matters.
  const head = buf.toString('utf8', 0, Math.min(buf.length, 4096));
  const svg = /<svg\b[^>]*>/i.exec(head);
  if (svg && !/^\s*<!doctype html/i.test(head)) {
    const num = (name) => { const m = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([\\d.]+)`, 'i').exec(svg[0]); return m ? Math.round(parseFloat(m[1])) : 0; };
    let width = num('width'); let height = num('height');
    if (!width || !height) {
      const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg[0]);
      if (vb) { width = Math.round(parseFloat(vb[1])); height = Math.round(parseFloat(vb[2])); }
    }
    return { format: 'svg', width, height };
  }
  return null;
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml' };

/**
 * How much of a PNG is see-through: { share } from 0 to 1, or null when it cannot be told (another
 * format, an interlaced or very large file, bytes that do not decode). Decodes the pixels' alpha
 * only, in memory, from the bytes already fetched.
 */
function pngTransparency(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
    const width = buf.readUInt32BE(16); const height = buf.readUInt32BE(20);
    const depth = buf[24]; const colour = buf[25]; const interlace = buf[28];
    if (interlace !== 0 || !width || !height) return null;
    let trns = null; const idat = [];
    for (let i = 8; i + 8 <= buf.length;) {
      const len = buf.readUInt32BE(i); const type = buf.toString('latin1', i + 4, i + 8);
      if (i + 12 + len > buf.length) return null;
      if (type === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len));
      else if (type === 'tRNS') trns = buf.subarray(i + 8, i + 8 + len);
      else if (type === 'IEND') break;
      i += 12 + len;
    }
    if (colour === 3) {
      if (!trns || ![1, 2, 4, 8].includes(depth)) return trns ? null : { share: 0 };
    } else if (colour === 2 || colour === 0) {
      return { share: 0 };
    } else if (colour !== 4 && colour !== 6) return null;
    const channels = colour === 6 ? 4 : colour === 4 ? 2 : 1;
    const bits = channels * depth;
    const rowBytes = Math.ceil((width * bits) / 8);
    const bpp = Math.max(1, bits >> 3);
    if (rowBytes * height > 96 * 1024 * 1024) return null;
    const raw = require('node:zlib').inflateSync(Buffer.concat(idat), { maxOutputLength: (rowBytes + 1) * height + 16 });
    if (raw.length < (rowBytes + 1) * height) return null;
    const rows = Buffer.alloc(rowBytes * height);
    for (let y = 0; y < height; y++) {
      const f = raw[y * (rowBytes + 1)];
      const src = y * (rowBytes + 1) + 1; const dst = y * rowBytes; const up = dst - rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        const cur = raw[src + x];
        const left = x >= bpp ? rows[dst + x - bpp] : 0;
        const above = y ? rows[up + x] : 0;
        const upLeft = y && x >= bpp ? rows[up + x - bpp] : 0;
        let v;
        if (f === 0) v = cur;
        else if (f === 1) v = cur + left;
        else if (f === 2) v = cur + above;
        else if (f === 3) v = cur + ((left + above) >> 1);
        else if (f === 4) {
          const pp = left + above - upLeft; const pa = Math.abs(pp - left); const pb = Math.abs(pp - above); const pc = Math.abs(pp - upLeft);
          v = cur + (pa <= pb && pa <= pc ? left : pb <= pc ? above : upLeft);
        } else return null;
        rows[dst + x] = v & 255;
      }
    }
    let clear = 0;
    if (colour === 3) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const bit = x * depth; const byte = rows[y * rowBytes + (bit >> 3)];
          const idx = (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
          if (idx < trns.length && trns[idx] < 250) clear++;
        }
      }
    } else {
      const step = depth === 16 ? 2 : 1; const per = channels * step; const at = (channels - 1) * step;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) if (rows[y * rowBytes + x * per + at] < 250) clear++;
      }
    }
    return { share: clear / (width * height) };
  } catch (e) {
    return null;
  }
}

/* ----------------------------------------------------------------- the page */

function decodePage(body, contentType, headerCharset) {
  let label = headerCharset || null;
  if (!label) {
    const sniff = body.subarray(0, 2048).toString('latin1');
    const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(sniff);
    if (m) label = m[1];
  }
  try {
    return new TextDecoder(label || 'utf-8').decode(body);
  } catch (e) {
    return body.toString('utf8');
  }
}

function inside(root, file) {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * A reference that does not point inside the page's own folder by its shape alone: a network
 * share (//server/x, \\server\x), a root path (/x, \x) or a drive path (C:\x, C:x). Decided
 * on the text, on any system, before any file is asked about: on Windows even looking a
 * share up opens a connection to the server it names.
 */
function isOutsideReference(ref) {
  return /^[\\/]/.test(ref) || /^[a-zA-Z]:/.test(ref) || path.isAbsolute(ref);
}

/** A picture or icon named by a local page: found beside it, never elsewhere. */
function readLocalPicture(pageFile, declared, maxBytes) {
  let ref = String(declared || '').trim().split(/[?#]/)[0];
  const outsideHit = { error: say().t("That file is outside the page's own folder."), outside: true };
  if (isOutsideReference(ref)) return outsideHit;
  let root;
  try { root = fs.realpathSync(path.dirname(pageFile)); } catch (e) { return { error: plainError(e, { name: path.basename(path.dirname(pageFile)), doing: 'read' }) }; }
  if (/^file:\/\//i.test(ref)) { try { ref = decodeURIComponent(new URL(ref).pathname); } catch (e) { return { error: say().t('That address is not one I can read.'), outside: true }; } }
  else { try { ref = decodeURIComponent(ref); } catch (e) { /* keep as written */ } }
  if (isOutsideReference(ref)) return outsideHit;
  const target = path.resolve(root, ref);
  let real;
  try { real = fs.realpathSync(target); } catch (e) { return { error: say().t('No file there.'), missing: true, outside: !inside(root, path.resolve(target)) }; }
  if (!inside(root, real)) return { error: say().t("That file is outside the page's own folder."), outside: true };
  try {
    const stat = fs.statSync(real);
    if (!stat.isFile()) return { error: say().t('That is not a file.') };
    const bytes = stat.size;
    const fd = fs.openSync(real, 'r');
    try {
      const want = Math.min(bytes, maxBytes);
      const buf = Buffer.alloc(want);
      fs.readSync(fd, buf, 0, want, 0);
      return { body: buf, bytes };
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    return { error: plainError(e, { name: path.basename(real), doing: 'read' }) };
  }
}

function pictureFrom(body, bytes, keep, role, { complete = true, contentType = null } = {}) {
  const info = readImageInfo(body);
  if (!info) {
    // A picture format that is named but not read is said so, rather than that the picture "did not load".
    const error = contentType && /^image\//.test(contentType) && !/png|jpe?g|gif|webp|avif|svg|icon|ico/.test(contentType)
      ? say().t('{type} is a picture format this tool cannot read.', { type: contentType })
      : say().t('That is not a picture I can read.');
    return { loaded: false, format: null, width: null, height: null, bytes, error, data: null };
  }
  const out = { loaded: true, format: info.format, width: info.width || null, height: info.height || null, bytes, error: null, data: keep ? body : null };
  if (role === 'image' && complete && info.format === 'png') out.transparent = pngTransparency(body);
  return out;
}

/**
 * Read a page and everything about how it will be shared. See CONTRACT.md
 * section 3. Rejects only when the page itself cannot be read.
 */
async function look(input, opts = {}) {
  const { platforms = null, dark = 'both', keepImage = false, fetch: allowFetch = true } = opts;
  // A local page's own path is the one name here that is a file.
  const onProgress = opts.onProgress ? (p) => opts.onProgress({ ...p, name: p.stage === 'page' ? hidden(p.name) : p.name && shownAddress(p.name) }) : () => {};
  // The switches (SWITCHES.md): what a look may do beyond the default.
  const solidOnly = opts.solidOnly !== undefined ? !!opts.solidOnly : switches.SOLID_ONLY;
  const twitterImage = opts.twitterImage !== undefined ? !!opts.twitterImage : switches.TWITTER_IMAGE;
  const ctl = opts.ctl || control();
  const kind = classify(input);
  if (kind.type === 'usage') throw fail('usage', kind.message);

  // The whole look has a time limit, on top of each request's own.
  let timedOut = false;
  const limit = setTimeout(() => { timedOut = true; ctl.cancel(); }, opts.wholeMs || WHOLE_LOOK_MS);
  try {
    const result = await lookInner(kind, { platforms, dark, solidOnly, twitterImage, keepImage, onProgress, allowFetch, ctl, classify: opts.classify || null, privateOk: opts.privateOk, requestMs: opts.requestMs, maxImage: opts.maxImage, maxPage: opts.maxPage, as: opts.as, site: opts.site, input });
    return result;
  } catch (err) {
    if (timedOut && err.cancelled) throw fail('fetch-failed', say().t('It took too long, so I stopped.'));
    throw err;
  } finally {
    clearTimeout(limit);
  }
}

/** A folder (a built site) is looked at through its index.html; anything else comes back as it was given. */
function pageIn(input) {
  try {
    if (fs.statSync(input).isDirectory()) return ['index.html', 'index.htm'].map((n) => path.join(input, n)).find((f) => fs.existsSync(f)) || input;
  } catch (e) { /* not there: the look says so */ }
  return input;
}

function classify(input) {
  const s = pageIn(String(input == null ? '' : input).trim());
  if (!s) return { type: 'usage', message: say().t('Give me a web address or an HTML file.') };
  // An existing file always wins over a guess about what the name might be.
  let stat = null;
  try { stat = fs.statSync(s); } catch (e) { stat = null; }
  if (stat) {
    if (stat.isDirectory()) return { type: 'usage', message: say().t('There is no index.html in that folder. Choose the page itself.') };
    return { type: 'file', file: path.resolve(s) };
  }
  const read = plan.readAddress(s, false);
  if (read.kind === 'url') return { type: 'url', url: read.url };
  if (read.kind === 'other-scheme') return { type: 'usage', message: say().t('Only http and https addresses and local HTML files can be previewed.') };
  const err = { type: 'missing', file: path.resolve(s) };
  return err;
}

/** The sites a person has said are really a folder or a local server, as { origin, folder | server, label }. */
function readSites(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.from !== 'string' || typeof item.to !== 'string') throw fail('usage', say().t('A site address needs a folder or a local address to stand for it.'));
    let origin;
    try { const u = new URL(item.from.trim()); if (!/^https?:$/.test(u.protocol)) throw new Error('scheme'); origin = u.origin; } catch (e) { throw fail('usage', say().t('{address} is not an address I can read.', { address: hidden(item.from) })); }
    const to = item.to.trim();
    if (/^https?:\/\//i.test(to)) {
      let server;
      try { server = new URL(to).origin; } catch (e) { throw fail('usage', say().t('{address} is not an address I can read.', { address: hidden(to) })); }
      out.push({ origin, server, label: server });
    } else {
      const folder = path.resolve(to);
      let real;
      try { real = fs.realpathSync(folder); if (!fs.statSync(real).isDirectory()) throw new Error('not a folder'); } catch (e) { throw fail('usage', say().t('{name} is not a folder I can read.', { name: path.basename(folder) })); }
      out.push({ origin, folder: real, label: path.basename(real) });
    }
  }
  return out;
}

/** Who to fetch as: a list of { agent: a place's id, or null for Just Peek itself; platforms }. */
function askersFor(as, wanted) {
  if (as === 'each') {
    const order = wanted.includes('facebook') ? ['facebook', ...wanted.filter((id) => id !== 'facebook')] : wanted;
    return order.map((id) => ({ agent: id, platforms: [id] }));
  }
  if (as === 'plain') return [{ agent: null, platforms: wanted }];
  return [{ agent: as, platforms: wanted }];
}

const hasShareTags = (meta) => meta.tagsFound.some((k) => /^og:(title|image|description)$/.test(k));

/**
 * One page, asked for as one agent. The read stops at the end of the head; a page whose head holds
 * no share tags (a framework that streams them into the body for an ordinary visitor) is read whole.
 */
async function fetchPageAs(url, agent, o, privateOk) {
  const base = { role: 'page', ctl: o.ctl, privateOk, classify: o.classify, version: VERSION, agent: agent ? plan.CRAWLERS[agent] : null, timeoutMs: o.requestMs, maxBytes: o.maxPage };
  let res = await net.get(url, { ...base, stopAt: '</head>' });
  if (res.status >= 200 && res.status < 300 && (!res.contentType || /html|xml|text\/plain/.test(res.contentType))) {
    const html = decodePage(res.body, res.contentType, res.charset);
    if (!/<body[\s>]/i.test(html) && !res.truncated && !hasShareTags(plan.parseHead(html, { base: res.finalUrl }))) {
      if (o.ctl.cancelled) throw stopped();
      res = await net.get(url, base);
    }
  }
  return res;
}

const refusal = (res) => (res.status === 404 ? say().t('The page answered {status} (not found).', { status: res.status }) : res.status === 403 ? say().t('The page answered {status} (not allowed).', { status: res.status }) : say().t('The page answered {status}.', { status: res.status }));

async function lookInner(kind, o) {
  const { ctl, onProgress } = o;
  const fetched = [];
  let wanted = o.platforms && o.platforms.length ? o.platforms : plan.PLATFORM_IDS;
  for (const id of wanted) if (!plan.platformById(id)) throw fail('usage', say().t('{id} is not a platform I draw. Choose from {list}.', { id, list: plan.PLATFORM_IDS.join(', ') }));
  if (o.solidOnly) {
    const kept = wanted.filter((id) => switches.SOLID_PLACES.includes(id));
    if (!kept.length) throw fail('usage', say().t('None of those places has solid documentation. Choose from {list}, or leave that option off.', { list: switches.SOLID_PLACES.join(', ') }));
    wanted = kept;
  }
  const as = o.as || switches.FETCH_AS;
  if (!plan.FETCH_AS_IDS.includes(as)) throw fail('usage', say().t('{id} is not a way to fetch a page. Choose from {list}.', { id: as, list: plan.FETCH_AS_IDS.join(', ') }));
  const sites = readSites(o.site);
  if (kind.type === 'missing') throw fail('missing', say().t('There is nothing at {name}.', { name: path.basename(hidden(String(o.input).trim())) }));
  if (kind.type === 'url' && !o.allowFetch) throw fail('offline', say().t('That is a web address, and fetching is switched off. Open a local HTML file instead.'));
  if (ctl.cancelled) throw stopped();

  const source = { kind: kind.type, input: o.input, url: null, finalUrl: null, file: null, status: null, contentType: null, bytes: 0, truncated: false, as: null };
  let html;
  let pageUrl = null;
  let privateOk = false;
  let agentsSeen = [];
  let primaryAgent = null;
  // Each of these is one page as one (or several) places were given it: its tags, and the places that read them.
  let views = [];

  onProgress({ stage: 'page', fraction: 0, name: kind.url || kind.file });
  if (kind.type === 'file') {
    let stat;
    let buf;
    try {
      stat = fs.statSync(kind.file);
      fs.accessSync(kind.file, fs.constants.R_OK);
      const fd = fs.openSync(kind.file, 'r');
      try { buf = Buffer.alloc(Math.min(stat.size, LOCAL_PAGE_MAX)); fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    } catch (e) { throw fail('unreadable', plainError(e, { name: path.basename(kind.file), doing: 'read' })); }
    if (buf.subarray(0, 2048).includes(0)) throw fail('not-html', say().t('{name} is not a web page (it looks like a binary file).', { name: path.basename(kind.file) }));
    html = decodePage(buf, null, null);
    source.file = kind.file; source.bytes = stat.size; source.truncated = stat.size > LOCAL_PAGE_MAX;
    if (!/<\s*(html|head|meta|title|body)\b/i.test(html)) throw fail('not-html', say().t('{name} does not look like a web page.', { name: path.basename(kind.file) }));
    views = [{ platforms: wanted, meta: plan.parseHead(html, { base: null }) }];
  } else {
    source.url = kind.url;
    privateOk = o.privateOk !== undefined ? o.privateOk : net.policyFor(kind.url);
    if (ctl.cancelled) throw stopped();
    const askers = askersFor(as, wanted);
    const results = [];
    const ask = async (asker) => {
      try {
        const res = await fetchPageAs(kind.url, asker.agent, o, privateOk);
        fetched.push({ url: kind.url, role: 'page', as: asker.agent || 'plain', status: res.status, bytes: res.bytes, redirects: res.redirects, error: null });
        const bad = res.status < 200 || res.status >= 300 ? { message: refusal(res), status: res.status } : (res.contentType && !/html|xml|text\/plain/.test(res.contentType)) ? { message: say().t('That address gave back {type}, not a web page.', { type: res.contentType }), code: 'not-html' } : null;
        return { asker, res, bad };
      } catch (err) {
        if (err.cancelled || err.code === 'blocked' || err.code === 'usage') throw err;
        fetched.push({ url: kind.url, role: 'page', as: asker.agent || 'plain', status: null, bytes: 0, redirects: [], error: err.message });
        return { asker, res: null, bad: { message: err.message, code: err.code || 'fetch-failed' } };
      }
    };
    // The first place is asked alone, so a page that is not there is said once, not eight times. A refusal that
    // looks like a crawler being turned away passes the question on to the next, up to three.
    let primary = null; let first = null;
    for (let i = 0; i < askers.length && i < 3 && !primary; i++) {
      const r = await ask(askers[i]);
      first = first || r;
      if (!r.bad) { primary = r; break; }
      results.push(r);
      const turnedAway = [401, 403, 406, 429].includes(r.bad.status) || (!r.res && /closed before/.test(r.bad.message));
      if (!turnedAway || askers.length === 1) break;
    }
    if (!primary) {
      const err = first.bad;
      throw fail(err.code || 'fetch-failed', err.message);
    }
    const rest = askers.filter((a) => a !== primary.asker && !results.some((r) => r.asker === a));
    onProgress({ stage: 'page', fraction: 0.5, name: kind.url });
    const others = await Promise.all(rest.map(ask));
    const all = [primary, ...results, ...others];
    if (ctl.cancelled) throw stopped();

    const res = primary.res;
    primaryAgent = primary.asker.agent;
    pageUrl = res.finalUrl;
    source.finalUrl = res.finalUrl; source.status = res.status; source.contentType = res.contentType; source.bytes = res.bytes; source.truncated = res.truncated;
    source.as = primaryAgent || 'plain';
    if (res.redirects.length) source.redirected = true;
    const parse = (r) => plan.parseHead(decodePage(r.res.body, r.res.contentType, r.res.charset), { base: r.res.finalUrl });
    const primaryMeta = parse(primary);
    const sig = (m) => JSON.stringify([m.title, m.description, m.og, m.twitter, m.canonical, m.themeColor, m.favicon]);
    views = [{ platforms: [...primary.asker.platforms], meta: primaryMeta, sig: sig(primaryMeta) }];
    for (const r of all.slice(1)) {
      if (r.bad || !r.res) { views[0].platforms.push(...r.asker.platforms); agentsSeen.push({ asker: r.asker, bad: r.bad }); continue; }
      const m = parse(r);
      const same = views.find((v) => v.sig === sig(m));
      if (same) same.platforms.push(...r.asker.platforms); else views.push({ platforms: [...r.asker.platforms], meta: m, sig: sig(m) });
    }
    // The places keep their own order.
    for (const v of views) v.platforms.sort((x, y) => wanted.indexOf(x) - wanted.indexOf(y));
  }
  onProgress({ stage: 'page', fraction: 1, name: pageUrl || kind.file });
  if (ctl.cancelled) throw stopped();

  const meta = views[0].meta;
  const agentString = primaryAgent ? plan.CRAWLERS[primaryAgent] : null;
  const ref = plan.imageRef(meta, pageUrl, 'og');
  const extra = { imageLocal: false, imageOutside: false };
  const mappedUsed = new Set();

  // A site that is really a folder or a local server (--site): an address on it is read from there.
  const mapSite = (url) => {
    if (!url) return null;
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const hit = sites.find((s) => s.origin === u.origin);
    if (!hit) return null;
    mappedUsed.add(hit.label);
    if (hit.server) return { server: `${hit.server}${u.pathname}${u.search}` };
    let rel = u.pathname.replace(/^\/+/, '');
    try { rel = decodeURIComponent(rel); } catch (e) { /* as written */ }
    return { folder: hit.folder, rel };
  };
  const readMapped = (m, role, keep, max) => {
    const got = readLocalPicture(path.join(m.folder, '_'), m.rel, max);
    if (got.body) return { ...pictureFrom(got.body, got.bytes, keep, role, { complete: got.body.length >= got.bytes }), mapped: true };
    return { loaded: false, error: got.error, format: null, width: null, height: null, bytes: null, data: null, mapped: true };
  };
  // A picture or icon step is said only when something is asked for: one read from this computer, or not read at all, is not fetched.
  let step = null;
  const fetchIt = (url, role, mapped, name) => {
    const target = mapped && mapped.server ? mapped.server : url;
    if (!step && /^https?:/i.test(target)) { step = { stage: role, name }; onProgress({ ...step, fraction: 0 }); }
    return fetchPicture(target, role, { ctl, privateOk: mapped && mapped.server ? true : privateOk, classify: mapped && mapped.server ? () => false : o.classify, keep: o.keepImage, fetched, timeoutMs: o.requestMs, maxBytes: o.maxImage, agent: agentString });
  };
  const stepDone = () => { if (step) onProgress({ ...step, fraction: 1 }); step = null; };

  // The picture.
  let image = null;
  if (ref) {
    const mapped = ref.url ? mapSite(ref.url) : null;
    if (mapped && mapped.folder) {
      image = readMapped(mapped, 'image', o.keepImage, LOCAL_IMAGE_MAX);
    } else if (kind.type === 'file') {
      if (!plan.isAbsoluteHttp(ref.declared) && !/^\/\//.test(ref.declared)) {
        const got = readLocalPicture(kind.file, ref.declared, LOCAL_IMAGE_MAX);
        if (got.outside) { extra.imageOutside = true; }
        else if (got.error) { image = { loaded: false, error: got.error, format: null, width: null, height: null, bytes: null, data: null }; }
        else { extra.imageLocal = true; image = pictureFrom(got.body, got.bytes, o.keepImage, 'image', { complete: got.body.length >= got.bytes }); }
      } else if (mapped && mapped.server && o.allowFetch) {
        image = await fetchIt(ref.url, 'image', mapped, ref.declared);
      }
    } else if (ref.url) {
      image = await fetchIt(ref.url, 'image', mapped, ref.declared);
    } else {
      image = { loaded: false, error: say().t('The address could not be worked out.'), format: null, width: null, height: null, bytes: null, data: null };
    }
    if (image) image = { declared: ref.declared, url: ref.url, relative: ref.relative, source: ref.source, status: null, ...image };
    stepDone();
  }
  if (ctl.cancelled) throw stopped();

  // Option 4 (switches.js): X reads twitter:image first. When it differs from og:image and
  // the person asked for it, fetch that one too, so the X card is drawn from the right picture.
  let xImage = null;
  const xRef = plan.imageRef(meta, pageUrl, 'twitter');
  if (o.twitterImage && wanted.includes('x') && meta.twitter.image && meta.og.image && meta.twitter.image !== meta.og.image && xRef) {
    const mapped = xRef.url ? mapSite(xRef.url) : null;
    if (mapped && mapped.folder) {
      xImage = readMapped(mapped, 'image', o.keepImage, LOCAL_IMAGE_MAX);
    } else if (kind.type === 'file') {
      if (!plan.isAbsoluteHttp(xRef.declared) && !/^\/\//.test(xRef.declared)) {
        const got = readLocalPicture(kind.file, xRef.declared, LOCAL_IMAGE_MAX);
        xImage = got.body ? pictureFrom(got.body, got.bytes, o.keepImage, 'image', { complete: got.body.length >= got.bytes }) : { loaded: false, error: got.error, format: null, width: null, height: null, bytes: null, data: null };
      } else if (mapped && mapped.server && o.allowFetch) {
        xImage = await fetchIt(xRef.url, 'image', mapped, xRef.declared);
      }
    } else if (xRef.url) {
      xImage = await fetchIt(xRef.url, 'image', mapped, xRef.declared);
    }
    if (xImage) xImage = { declared: xRef.declared, url: xRef.url, relative: xRef.relative, source: 'twitter:image', status: null, ...xImage };
    stepDone();
  }
  if (ctl.cancelled) throw stopped();

  // The icon the page names (never /favicon.ico by guess: that is not named). When it names several,
  // the first that can be read is the one used, at most three tried.
  let favicon = null;
  if (meta.favicon) {
    // A touch icon never stands in for the icon: it is tried only when it is all the page names.
    const plainIcons = meta.icons.filter((i) => !/apple/.test(i.rel));
    const named = (plainIcons.length ? plainIcons : meta.icons).slice(0, 3);
    let firstFailure = null;
    for (const icon of named) {
      let got = null;
      const mapped = mapSite(icon.href);
      if (mapped && mapped.folder) {
        got = { attempted: true, ...readMapped(mapped, 'icon', o.keepImage, 1024 * 1024) };
      } else if (kind.type === 'file') {
        if (!plan.isAbsoluteHttp(icon.href)) {
          const read = readLocalPicture(kind.file, icon.declared || icon.href, 1024 * 1024);
          got = read.body ? { attempted: true, ...pictureFrom(read.body, read.bytes, o.keepImage, 'icon') } : { attempted: true, loaded: false, error: read.error, outside: !!read.outside };
        } else if (mapped && mapped.server && o.allowFetch) {
          got = { attempted: true, ...(await fetchIt(icon.href, 'icon', mapped, meta.favicon)) };
        }
      } else {
        got = { attempted: true, ...(await fetchIt(icon.href, 'icon', mapped, meta.favicon)) };
      }
      if (!got) continue;
      got.url = icon.href;
      if (got.loaded) { favicon = got; meta.favicon = icon.href; meta.faviconDeclared = icon.declared; break; }
      firstFailure = firstFailure || got;
      if (ctl.cancelled) throw stopped();
    }
    if (!favicon) favicon = firstFailure;
    stepDone();
  }
  if (ctl.cancelled) throw stopped();

  onProgress({ stage: 'cards', fraction: 0, name: '' });
  const scrub = scrubber({ source: kind.type === 'file' ? null : source, meta, views: views.map((v) => v.meta), image, xImage, favicon, fetched }, pageUrl);
  // The cards and the warnings are words as well as facts, so they are made by a function that can be run again in
  // another language, from the same page and pictures, with nothing fetched again (see reword).
  const compose = () => {
    const baseUrl = pageUrl || null;
    const cardList = [];
    const warnings = [];
    for (const [i, v] of views.entries()) {
      const ctx = { image, xImage, favicon, url: baseUrl || v.meta.canonical || v.meta.og.url || '', pageUrl, platforms: v.platforms, dark: o.dark };
      const built = plan.buildCards(v.meta, ctx);
      cardList.push(...built);
      const found = plan.findWarnings(v.meta, { ...ctx, ...extra, imageRef: i === 0 ? ref : plan.imageRef(v.meta, pageUrl, 'og'), source: kind.type, cards: built });
      // The page's own faults are said once, from the first view; the others add only what is about their own places.
      warnings.push(...(i === 0 ? found : found.filter((w) => w.platform && v.platforms.includes(w.platform))));
    }
    cardList.sort((a, b) => wanted.indexOf(a.platform) - wanted.indexOf(b.platform));
    const label = (id) => plan.platformLabel(plan.platformById(id));
    if (views.length > 1) {
      const watched = ['title', 'description'];
      const flat = (m) => ({ title: m.title, description: m.description, 'og:title': m.og.title, 'og:description': m.og.description, 'og:image': m.og.image, 'og:url': m.og.url, 'twitter:card': m.twitter.card, 'twitter:title': m.twitter.title, 'twitter:image': m.twitter.image, canonical: m.canonical });
      void watched;
      const base = flat(meta);
      for (const v of views.slice(1)) {
        const other = flat(v.meta);
        const tags = Object.keys(base).filter((k) => base[k] !== other[k]);
        warnings.push({ id: 'agents-differ', severity: 'warn', platform: null, message: say().t('The page answers {places} with other tags than it gives {first} ({tags}). Each card is drawn from what its own crawler is given, but the picture is the one {first} was given.', { places: v.platforms.map(label).join(', '), first: views[0].platforms.map(label).join(', '), tags: tags.join(', ') }), fix: say().t('Check what the site sends to each crawler.') });
      }
    }
    for (const seen of agentsSeen) {
      warnings.push({ id: 'crawler-refused', severity: 'warn', platform: null, message: say().t('Fetched as {places}, the page was refused: {reason} So those cards are drawn from the page as {first} was given it.', { places: seen.asker.platforms.map(label).join(', '), reason: /[.!?]$/.test(seen.bad.message) ? seen.bad.message : `${seen.bad.message}.`, first: views[0].platforms.map(label).join(', ') }), fix: say().t('A site that turns crawlers away will not give a share card either.') });
    }
    if (mappedUsed.size) warnings.push({ id: 'site-mapped', severity: 'info', platform: null, message: say().t('Pictures this page names on {sites} were read from {where}, not from online.', { sites: sites.map((x) => x.origin).join(', '), where: [...mappedUsed].join(', ') }) });
    if (source.redirected) warnings.push({ id: 'redirected', severity: 'info', platform: null, message: say().t('The address redirected to {address}. Platforms follow redirects, but the card is made from the page they end up on.', { address: pageUrl }) });
    if (source.truncated) warnings.push({ id: 'page-truncated', severity: 'info', platform: null, message: say().t('The page is very large; only the start of it was read. Tags that come late would be missed here and by some platforms too.') });
    const order = { problem: 0, warn: 1, info: 2 };
    warnings.sort((a, b) => order[a.severity] - order[b.severity]);
    return scrub({ cards: cardList, warnings });
  };
  const { cards: cardList0, warnings: warnings0 } = compose();
  onProgress({ stage: 'cards', fraction: 1, name: '' });

  const made = { schema: 'justpeek.look/1', ...scrub({ source, meta, image, xImage, favicon, fetched }), cards: cardList0, warnings: warnings0, agents: views.map((v) => ({ platforms: v.platforms, as: v === views[0] ? source.as : null })), options: { solidOnly: !!o.solidOnly, twitterImage: !!o.twitterImage, as } };
  Object.defineProperty(made, 'compose', { value: compose, enumerable: false });
  // The picture's address as asked for, to tell two pictures apart; never shown.
  Object.defineProperty(made, 'imageKey', { value: image && image.url, enumerable: false });
  return made;
}

/**
 * A look again in the words now in use: the same page, pictures and choices, the cards and warnings said again.
 * Nothing is fetched or read. A look that cannot be reworded comes back as it is.
 */
function reword(lookResult) {
  if (!lookResult || typeof lookResult.compose !== 'function') return lookResult;
  const { cards: c, warnings: w } = lookResult.compose();
  const again = { ...lookResult, cards: c, warnings: w };
  Object.defineProperty(again, 'compose', { value: lookResult.compose, enumerable: false });
  return again;
}

async function fetchPicture(url, role, { ctl, privateOk, classify: cl, keep, fetched, timeoutMs, maxBytes, agent = null }) {
  try {
    const res = await net.get(url, { role, ctl, privateOk, classify: cl, version: VERSION, timeoutMs, maxBytes, agent });
    fetched.push({ url, role, status: res.status, bytes: res.bytes, redirects: res.redirects, error: null });
    if (res.status < 200 || res.status >= 300) return { loaded: false, status: res.status, error: say().t('The server answered {status}.', { status: res.status }), format: null, width: null, height: null, bytes: null, data: null };
    // Over the cap the body is dropped, not kept: the size is still read and the weight reported.
    const pic = pictureFrom(res.body, res.bytes, keep && !res.truncated, role, { complete: !res.truncated, contentType: res.contentType });
    return { ...pic, status: res.status, overCap: !!res.truncated };
  } catch (err) {
    if (err.cancelled) throw err;
    fetched.push({ url, role, status: null, bytes: 0, redirects: [], error: err.message });
    return { loaded: false, status: null, error: err.message, format: null, width: null, height: null, bytes: null, data: null };
  }
}

/* ----------------------------------------------------------------- exporting */

// A card's picture is never an SVG (no place draws one); the icon beside the site name may be.
function uriOf(pic, { svg = false } = {}) {
  if (!pic || !pic.data || !pic.format || (pic.format === 'svg' && !svg)) return null;
  return `data:${MIME[pic.format]};base64,${pic.data.toString('base64')}`;
}

function freeName(folder, base, ext) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${base}.${ext}` : `${base} ${n}.${ext}`;
    if (!fs.existsSync(path.join(folder, name))) return name;
  }
}

function writeNew(folder, base, ext, data) {
  // 'wx' refuses a file that exists, so two runs at once cannot overwrite each other.
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? `${base}.${ext}` : `${base} ${n}.${ext}`;
    const final = path.join(folder, name);
    const part = path.join(folder, `.${name}.part-${process.pid.toString(36)}`);
    try {
      fs.writeFileSync(part, data, { flag: 'wx' });
      try {
        fs.linkSync(part, final);
      } catch (e) {
        if (e.code === 'EEXIST') { fs.rmSync(part, { force: true }); continue; }
        // A disk with no hard links (FAT, exFAT, some network shares) answers with a code that says nothing
        // about permission. A plain exclusive create keeps the promise: a file that is there is never replaced.
        let fd;
        try { fd = fs.openSync(final, 'wx'); } catch (e2) { if (e2.code === 'EEXIST') { fs.rmSync(part, { force: true }); continue; } throw e2; }
        try { fs.writeFileSync(fd, data); fs.closeSync(fd); fd = null; } catch (e3) {
          try { if (fd !== null) fs.closeSync(fd); } catch (e4) { /* the write error is the one to report */ }
          try { fs.rmSync(final, { force: true }); } catch (e4) { /* a half file we made, if it can go */ }
          throw e3;
        }
      }
      fs.rmSync(part, { force: true });
      return final;
    } catch (e) {
      try { fs.rmSync(part, { force: true }); } catch (e2) { /* the write error is the one to report */ }
      if (e.code === 'EEXIST') continue;
      throw fail('export-failed', plainError(e, { name: `${base}.${ext}`, doing: 'write' }), { cause: e });
    }
  }
  throw fail('export-failed', say().t('No free name for that picture.'));
}

// The strip above a saved card, in the words in use (light and dark are two sentences, never glued).
function captionOf(c) {
  const label = c.label;
  return c.theme === 'dark'
    ? say().t('{label}, dark: a preview, drawn by Just Peek', { label })
    : say().t('{label}, light: a preview, drawn by Just Peek', { label });
}

/**
 * Write cards as pictures. `look` should have been made with keepImage. The
 * cards come out as PNG when a rasteriser is available, else as SVG with each
 * PNG listed in `skipped`. Nothing already in the folder is overwritten.
 */
async function exportCards(lookResult, folder, opts = {}) {
  const { format = 'png', only = null, onProgress = () => {} } = opts;
  const ctl = opts.ctl || control();
  if (!folder) throw fail('usage', say().t('Name a folder to export into.'));
  const dest = path.resolve(folder);
  if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) throw fail('usage', say().t('{name} is a file, not a folder.', { name: path.basename(dest) }));
  const wanted = (lookResult.cards || []).filter((c) => !only || only.includes(c.key) || only.includes(c.platform));
  if (!wanted.length) throw fail('usage', say().t('There are no cards to export for that choice.'));
  try { fs.mkdirSync(dest, { recursive: true }); } catch (e) { throw fail('export-failed', plainError(e, { name: path.basename(dest), doing: 'write' }), { cause: e }); }

  const images = { image: uriOf(lookResult.image), x: uriOf(lookResult.xImage), favicon: uriOf(lookResult.favicon, { svg: true }) };
  let rasterise = opts.rasterise || null;
  let batch = null;
  let getFailure = null;
  if (format === 'png' && !rasterise) {
    const raster = require('./raster.cjs');
    if (raster.available()) batch = raster;
    else if (opts.download !== false) {
      // npm leaves Electron out, so the first run gets it once (checksummed, kept in the user's cache folder).
      try { await raster.obtain({ onFetch: opts.onFetch || null }); batch = raster; } catch (e) { if (e.cancelled) throw e; getFailure = e; }
    }
  }

  const files = [];
  const skipped = [];
  const written = [];
  try {
    const drawn = wanted.map((c) => ({ card: c, ...cards.cardSvg(c, { ...images, caption: captionOf(c) }) }));
    let pngs = null;
    if (format === 'png' && batch) {
      const isPng = (b) => Buffer.isBuffer(b) && b.length > 8 && b.readUInt32BE(0) === 0x89504e47;
      const items = drawn.map((d) => ({ svg: d.svg, width: d.width, height: d.height }));
      let why = null;
      try {
        pngs = await batch.rasteriseBatch(items, { ctl });
        if (pngs.failure) why = pngs.failure;
      } catch (e) { if (e.cancelled) throw e; pngs = null; why = e; }
      // A machine that was busy can make the drawing too slow once: the cards that did not come out are
      // drawn again, with longer allowed, before any of them is written as an SVG instead.
      for (let attempt = 0; attempt < 1; attempt++) {
        const missing = items.map((_it, i) => i).filter((i) => !pngs || !isPng(pngs[i]));
        if (!missing.length) break;
        if (ctl.cancelled) throw stopped();
        try {
          const again = await batch.rasteriseBatch(missing.map((i) => items[i]), { ctl, timeoutMs: 180000 });
          pngs = pngs || items.map(() => null);
          missing.forEach((i, k) => { pngs[i] = again[k]; });
          why = again.failure || (missing.some((_i, k) => !isPng(again[k])) ? why : null);
        } catch (e) { if (e.cancelled) throw e; why = e; }
      }
      if (why && pngs && drawn.some((_d, i) => !isPng(pngs[i]))) skipped.push({ platform: null, theme: null, reason: `rasteriser: ${why.message}` });
      else if (why && !pngs) skipped.push({ platform: null, theme: null, reason: `rasteriser: ${why.message}` });
    }
    if (getFailure) skipped.push({ platform: null, theme: null, reason: `rasteriser: ${getFailure.message}` });
    for (let i = 0; i < drawn.length; i++) {
      if (ctl.cancelled) throw stopped();
      const d = drawn[i];
      const c = d.card;
      onProgress({ stage: 'export', fraction: i / drawn.length, name: c.key });
      let data = null;
      let ext = 'svg';
      if (format === 'png') {
        try {
          const png = rasterise ? await rasterise(d.svg, { width: d.width, height: d.height }) : pngs ? pngs[i] : null;
          if (png && Buffer.isBuffer(png) && png.length > 8 && png.readUInt32BE(0) === 0x89504e47) { data = png; ext = 'png'; }
        } catch (e) { if (e.cancelled) throw e; }
        if (!data) skipped.push({ platform: c.platform, theme: c.theme, reason: 'no-rasteriser' });
      }
      if (!data) data = Buffer.from(d.svg, 'utf8');
      const file = writeNew(dest, c.key, ext, data);
      written.push(file);
      files.push({ file, platform: c.platform, theme: c.theme, format: ext, bytes: data.length });
    }
  } catch (err) {
    // A stopped export leaves nothing half written: the pictures already
    // finished stay, a part file never does (writeNew removes its own).
    throw err;
  }
  onProgress({ stage: 'export', fraction: 1, name: '' });
  return { folder: dest, files, skipped };
}

/** A folder name for a page: its host and path, or its file name without the extension. */
function nameFor(input) {
  const s = String(input || '').trim();
  const read = plan.readAddress(s, fs.existsSync(s));
  if (read.kind === 'url') {
    // The host, then the page's own path (and the part after a question mark that is more than tracking), so
    // the pages of one site are told apart: "example.com gift-certificates".
    try {
      const u = new URL(hidden(read.url));
      const host = u.host.replace(/^www\./, '') || 'page';
      const decode = (x) => { try { return decodeURIComponent(x); } catch (e) { return x; } };
      const parts = u.pathname.split('/').filter(Boolean).map(decode);
      for (const [k, v] of u.searchParams.entries()) if (!plan.isTrackingParam(k)) parts.push(v ? `${k}-${v}` : k);
      const tail = parts.join('-').replace(/[^\p{L}\p{N}._~-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '');
      return tail ? `${host} ${tail}` : host;
    } catch (e) { return 'page'; }
  }
  // A site's front page is index.html, which says nothing: its folder's name does.
  const base = path.basename(s).replace(/\.[^.]*$/, '');
  const dir = path.basename(path.dirname(path.resolve(s)));
  return (/^index$/i.test(base) ? dir : base) || dir || 'page';
}

const safeName = (n) => String(n).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 80) || 'page';

/** "name (share cards)": the folder a page's pictures go in. */
function folderNameFor(input, word = switches.FOLDER_WORD) {
  return `${safeName(nameFor(input))} (${word})`;
}

/**
 * Where a page's pictures go when nobody said: a new folder beside a local page, or in the
 * current folder for an address. A name already taken becomes "name 2".
 */
function defaultFolder(input, { parent = null, word = switches.FOLDER_WORD } = {}) {
  const s = String(input || '').trim();
  const home = parent || (fs.existsSync(s) ? path.dirname(path.resolve(s)) : process.cwd());
  return freeFolder(home, folderNameFor(s, word));
}

/** The first "name", "name 2", ... not on disk and not in `taken` (which the pick is added to). */
function freeFolder(parent, name, taken = null) {
  for (let n = 1; ; n++) {
    const candidate = path.join(parent, n === 1 ? name : `${name} ${n}`);
    const key = candidate.toLowerCase();
    if (!fs.existsSync(candidate) && !(taken && taken.has(key))) {
      if (taken) taken.add(key);
      return candidate;
    }
  }
}

/** One free folder in `parent` for each page of a list, claimed together before anything is written. */
function planFolders(parent, entries) {
  const taken = new Set();
  return entries.map((entry) => freeFolder(parent, folderNameFor(entry), taken));
}

/** What exportCards would write, without writing anything. */
function planExport(lookResult, folder, opts = {}) {
  const { format = 'png', only = null } = opts;
  const dest = path.resolve(folder);
  const wanted = (lookResult.cards || []).filter((c) => !only || only.includes(c.key) || only.includes(c.platform));
  const taken = new Set();
  const files = wanted.map((c) => {
    let n = 1; let name;
    do { name = n === 1 ? `${c.key}.${format}` : `${c.key} ${n}.${format}`; n++; } while (fs.existsSync(path.join(dest, name)) || taken.has(name));
    taken.add(name);
    return { file: path.join(dest, name), platform: c.platform, theme: c.theme, format, bytes: null };
  });
  return { folder: dest, files, skipped: [] };
}

function describeSources() {
  return { platforms: plan.PLATFORMS, rules: { network: 'the address given, and the images and icons that page names' } };
}

module.exports = { pageIn, control, look, reword, readImageInfo, exportCards, planExport, defaultFolder, freeFolder, planFolders, folderNameFor, nameFor, describeSources, classify, freeName, plainError, whyUnreadable, whyUnwritable, hidden, VERSION };
