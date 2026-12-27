'use strict';

/*
 * The PNG drawing step with a real Electron: a card whose picture is heavy
 * must still be drawn.   node test/raster.test.cjs
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const raster = require('../src/raster.cjs');
const cards = require('../src/cards.js');
const fx = require('./fixtures.cjs');

test('a card with a 3 MB picture is still drawn as PNG', { skip: !raster.available() && 'no Electron here', timeout: 90000 }, async () => {
  const big = fx.png(1600, 840, { pad: 3 * 1024 * 1024 });
  assert.ok(big.length > 2.5 * 1024 * 1024);
  const uri = `data:image/png;base64,${big.toString('base64')}`;
  const card = { key: 'x-light', platform: 'x', label: 'X', theme: 'light', layout: 'large', width: 506, height: 300, title: { lines: ['A title'], cut: false }, description: null, domain: 'x.test', siteName: 'X', image: { box: { w: 506, h: 253 } } };
  const out = cards.cardSvg(card, { image: uri, favicon: null });
  const [png] = await raster.rasteriseBatch([out]);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('a card is drawn at twice its size, and the cards that cannot be drawn do not stop the others', { skip: !raster.available() && 'no Electron here', timeout: 90000 }, async () => {
  const card = { key: 'x-light', platform: 'x', label: 'X', theme: 'light', layout: 'text', width: 506, height: 80, title: { lines: ['A title'], cut: false }, description: null, domain: 'x.test', siteName: 'X', image: null };
  const out = cards.cardSvg(card, {});
  const [png] = await raster.rasteriseBatch([out]);
  assert.equal(png.readUInt32BE(16), out.width * 2, 'twice as wide');
  assert.equal(png.readUInt32BE(20), out.height * 2, 'and twice as high');
  // A drawing that is not a picture leaves its place empty; the card beside it is still there.
  const [good, bad] = await raster.rasteriseBatch([out, { svg: 'not a drawing at all', width: 100, height: 40 }]).catch(() => [null, null]);
  assert.ok(good && good.readUInt32BE(0) === 0x89504e47, 'the good one came out');
  assert.ok(bad === null || bad.length > 8);
});

test('the sandbox stays on unless Linux has neither user namespaces nor a root-owned helper, or runs as root', () => {
  const on = (o) => raster.needsNoSandbox('/x/electron', { uid: 1000, ...o });
  assert.equal(on({ platform: 'linux', uid: 0, userns: () => true, helper: () => true }), true, 'root on Linux: Electron refuses the sandbox');
  assert.equal(on({ platform: 'darwin', uid: 0, userns: () => false, helper: () => false }), false, 'root elsewhere: no change');
  assert.equal(on({ platform: 'darwin', userns: () => false, helper: () => false }), false, 'not Linux: never');
  assert.equal(on({ platform: 'linux', userns: () => true, helper: () => false }), false, 'a desktop with namespaces keeps it');
  assert.equal(on({ platform: 'linux', userns: () => false, helper: () => true }), false, 'a setuid helper keeps it');
  assert.equal(on({ platform: 'linux', userns: () => false, helper: () => false }), true, 'a container or CI drops it');
});

/* --- Electron from the user's cache, downloaded once (npm leaves it out) --- */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const zlib = require('node:zlib');
const own = require('../src/kit/own-electron.cjs');

function tinyZip(name, body) {
  const n = Buffer.from(name); const raw = Buffer.from(body); const z = zlib.deflateRawSync(raw); const crc = zlib.crc32(raw);
  const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc, 14); l.writeUInt32LE(z.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE((0o100755 << 16) >>> 0, 38);
  const at = l.length + n.length + z.length;
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(c.length + n.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([l, n, z, c, n, e]);
}

test('Electron is downloaded once into the justpeek cache, then found without any network', { skip: process.platform !== 'linux' && 'the stand-in archive is a Linux one' }, async () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-obtain-')));
  const zip = tinyZip('electron', '#!/bin/sh\n');
  let hits = 0;
  const srv = http.createServer((req, res) => { hits++; res.writeHead(200, { 'content-length': zip.length }); res.end(zip); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const pins = { version: '9.9.9', sha256: { [`linux-${process.arch}`]: crypto.createHash('sha256').update(zip).digest('hex') } };
    const probe = { local: false, env: {}, home, pins };
    assert.equal(raster.findElectron(probe), null, 'nothing yet');
    const said = [];
    const baseUrl = `http://127.0.0.1:${srv.address().port}/dl`;
    const exe = await raster.obtain({ probe, baseUrl, onFetch: (f) => said.push(f) });
    assert.equal(hits, 1);
    assert.equal(said.length, 1);
    assert.ok(exe.startsWith(path.join(home, '.cache', 'justpeek', 'electron-9.9.9')), exe);
    assert.equal(raster.findElectron(probe), exe, 'found in the cache after');
    const again = await raster.obtain({ probe, baseUrl: 'http://127.0.0.1:1/none', onFetch: (f) => said.push(f) });
    assert.equal(again, exe);
    assert.equal(said.length, 1, 'no second download, nothing said');
  } finally { srv.close(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('a named Electron that is not there is told at once, and nothing is downloaded', async () => {
  const env = { JUSTPEEK_ELECTRON: '/no/such/electron' };
  assert.equal(raster.findElectron({ env }), null);
  await assert.rejects(raster.obtain({ probe: { env }, onFetch: () => assert.fail('no download') }), /JUSTPEEK_ELECTRON is set to \/no\/such\/electron/);
});

test('exporting PNGs with nothing to draw with asks for Electron once, and with the network off asks for nothing', async () => {
  const engine = require('../src/engine.cjs');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-exp-'));
  const keep = process.env.JUSTPEEK_ELECTRON;
  process.env.JUSTPEEK_ELECTRON = path.join(out, 'no-such-electron');
  try {
    const file = path.join(out, 'p.html');
    fs.writeFileSync(file, fx.page({}));
    const look = await engine.look(file, { keepImage: true, platforms: ['x'], dark: 'light' });
    let asked = 0;
    const e1 = await engine.exportCards(look, path.join(out, 'a'), { onFetch: () => { asked++; } });
    assert.ok(e1.skipped.some((s) => /JUSTPEEK_ELECTRON/.test(s.reason)), 'the reason is said');
    assert.ok(e1.files.every((f) => f.format === 'svg'));
    const e2 = await engine.exportCards(look, path.join(out, 'b'), { download: false });
    assert.ok(e2.skipped.every((s) => s.reason === 'no-rasteriser'), 'no attempt to get one');
    assert.equal(asked, 0);
  } finally { if (keep === undefined) delete process.env.JUSTPEEK_ELECTRON; else process.env.JUSTPEEK_ELECTRON = keep; fs.rmSync(out, { recursive: true, force: true }); }
});
