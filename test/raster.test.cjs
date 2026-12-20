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

test('the sandbox stays on unless Linux has neither user namespaces nor a root-owned helper', () => {
  const on = (o) => raster.needsNoSandbox('/x/electron', o);
  assert.equal(on({ platform: 'darwin', userns: () => false, helper: () => false }), false, 'not Linux: never');
  assert.equal(on({ platform: 'linux', userns: () => true, helper: () => false }), false, 'a desktop with namespaces keeps it');
  assert.equal(on({ platform: 'linux', userns: () => false, helper: () => true }), false, 'a setuid helper keeps it');
  assert.equal(on({ platform: 'linux', userns: () => false, helper: () => false }), true, 'a container or CI drops it');
});
